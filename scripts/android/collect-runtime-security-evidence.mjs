#!/usr/bin/env node

import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  accessSync,
  constants,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { open } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptPath = fileURLToPath(import.meta.url);
const projectRoot = dirname(dirname(dirname(scriptPath)));
const defaultOutput = join(
  projectRoot,
  '.artifacts',
  'runtime-network',
  'android-runtime-security-evidence.md'
);
const defaultApk = join(
  projectRoot,
  'example',
  'android',
  'app',
  'build',
  'outputs',
  'apk',
  'release',
  'app-release.apk'
);
const defaultStreamTimeoutMs = 15 * 60 * 1000;
const maxStreamStderrBytes = 1024 * 1024;

function requirePositiveInteger(value, label) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${label} must be a positive integer`);
  }
  return value;
}

function metadataIdentity(metadata) {
  return [
    metadata.dev,
    metadata.ino,
    metadata.mode,
    metadata.size,
    metadata.mtimeNs,
    metadata.ctimeNs,
  ].join(':');
}

export async function hashFileSnapshot(path) {
  const handle = await open(path, 'r');
  try {
    const before = await handle.stat({ bigint: true });
    if (!before.isFile()) throw new Error(`expected a regular file: ${path}`);
    if (before.size > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new Error(`file is too large to measure safely: ${path}`);
    }

    const hash = createHash('sha256');
    let bytes = 0;
    const stream = handle.createReadStream({
      autoClose: false,
      highWaterMark: 1024 * 1024,
      start: 0,
    });
    for await (const chunk of stream) {
      bytes += chunk.length;
      if (!Number.isSafeInteger(bytes)) {
        throw new Error(
          `streamed byte count exceeded the safe integer range: ${path}`
        );
      }
      hash.update(chunk);
    }

    const after = await handle.stat({ bigint: true });
    if (
      metadataIdentity(before) !== metadataIdentity(after) ||
      BigInt(bytes) !== before.size
    ) {
      throw new Error(`file changed while it was being hashed: ${path}`);
    }
    return { bytes, sha256: hash.digest('hex') };
  } finally {
    await handle.close();
  }
}

export function streamCommandSha256(
  command,
  arguments_,
  {
    expectedBytes,
    stderrLimit = maxStreamStderrBytes,
    terminationGraceMs = 1000,
    timeoutMs = defaultStreamTimeoutMs,
  }
) {
  if (typeof command !== 'string' || command.length === 0) {
    throw new Error('stream command must be a non-empty string');
  }
  if (
    !Array.isArray(arguments_) ||
    arguments_.some((value) => typeof value !== 'string')
  ) {
    throw new Error('stream command arguments must be strings');
  }
  requireNonNegativeInteger(expectedBytes, 'expected stream bytes');
  requirePositiveInteger(stderrLimit, 'stderr limit');
  requirePositiveInteger(terminationGraceMs, 'termination grace');
  requirePositiveInteger(timeoutMs, 'stream timeout');

  return new Promise((resolvePromise, rejectPromise) => {
    const hash = createHash('sha256');
    const stderrChunks = [];
    let stderrBytes = 0;
    let bytes = 0;
    let abortReason = null;
    let forceKillTimer = null;
    let hardSettleTimer = null;
    let settled = false;
    let spawnError = null;

    const child = spawn(command, arguments_, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const abort = (error) => {
      if (abortReason !== null) return;
      abortReason = error;
      child.stdout.destroy();
      child.stderr.destroy();
      child.kill('SIGTERM');
      forceKillTimer = setTimeout(
        () => child.kill('SIGKILL'),
        terminationGraceMs
      );
      hardSettleTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        child.unref();
        rejectPromise(abortReason);
      }, terminationGraceMs * 2);
    };

    const timer = setTimeout(() => {
      abort(new Error(`stream command exceeded ${String(timeoutMs)} ms`));
    }, timeoutMs);

    child.on('error', (error) => {
      spawnError = error;
    });
    child.stdout.on('error', (error) => {
      abort(new Error(`stream command stdout failed: ${error.message}`));
    });
    child.stderr.on('error', (error) => {
      abort(new Error(`stream command stderr failed: ${error.message}`));
    });
    child.stdout.on('data', (chunk) => {
      if (abortReason !== null) return;
      bytes += chunk.length;
      if (!Number.isSafeInteger(bytes)) {
        abort(
          new Error('stream command byte count exceeded the safe integer range')
        );
        return;
      }
      if (bytes > expectedBytes) {
        abort(
          new Error(
            `stream command exceeded the exact ${String(expectedBytes)}-byte boundary`
          )
        );
        return;
      }
      hash.update(chunk);
    });
    child.stderr.on('data', (chunk) => {
      if (abortReason !== null) return;
      stderrBytes += chunk.length;
      if (stderrBytes > stderrLimit) {
        abort(
          new Error('stream command stderr exceeded its bounded capture limit')
        );
        return;
      }
      stderrChunks.push(chunk);
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (forceKillTimer !== null) clearTimeout(forceKillTimer);
      if (hardSettleTimer !== null) clearTimeout(hardSettleTimer);
      if (settled) return;
      settled = true;
      if (spawnError !== null) {
        rejectPromise(spawnError);
        return;
      }
      if (abortReason !== null) {
        rejectPromise(abortReason);
        return;
      }
      const stderr = Buffer.concat(stderrChunks).toString('utf8').trim();
      if (code !== 0 || signal !== null) {
        rejectPromise(
          new Error(
            `stream command failed with code ${String(code)} signal ${String(signal)}${
              stderr.length === 0 ? '' : `: ${stderr}`
            }`
          )
        );
        return;
      }
      if (bytes !== expectedBytes) {
        rejectPromise(
          new Error(
            `stream command produced ${String(bytes)} bytes; expected exactly ${String(expectedBytes)}`
          )
        );
        return;
      }
      resolvePromise({ bytes, sha256: hash.digest('hex') });
    });
  });
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function safeCode(value) {
  return String(value).replaceAll('`', "'");
}

function requireNonNegativeInteger(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${label} must be a non-negative integer`);
  }
  return value;
}

export function extractUidStats(netstats) {
  const lines = netstats.replaceAll('\r\n', '\n').split('\n');
  const start = lines.findIndex((line) => line.trim() === 'UID stats:');
  if (start < 0)
    throw new Error('netstats report is missing the UID stats section');
  const end = lines.findIndex(
    (line, index) => index > start && line.trim() === 'UID tag stats:'
  );
  if (end < 0)
    throw new Error('netstats report is missing the UID tag stats boundary');
  return lines.slice(start + 1, end).join('\n');
}

export function uidNetworkEntries(netstats, uids) {
  const section = extractUidStats(netstats);
  const uniqueUids = [
    ...new Set(uids.map((uid) => requireNonNegativeInteger(uid, 'uid'))),
  ].sort((left, right) => left - right);
  return uniqueUids.flatMap((uid) => {
    const pattern = new RegExp(`\\buid=${String(uid)}\\b`, 'u');
    return section
      .split('\n')
      .filter((line) => pattern.test(line))
      .map((line) => ({ uid, line }));
  });
}

export function secretMatchCount(text, secrets) {
  return secrets.reduce((count, secret) => {
    if (typeof secret !== 'string' || secret.length === 0) {
      throw new Error('secret values must be non-empty strings');
    }
    return count + (text.includes(secret) ? 1 : 0);
  }, 0);
}

export function packageCrashEvidence(logcat, packageName) {
  const lines = logcat.replaceAll('\r\n', '\n').split('\n');
  const matches = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (line.includes('ANR in ')) {
      if (line.includes(`ANR in ${packageName}`)) matches.push(index + 1);
      continue;
    }
    if (/Fatal signal \d+/u.test(line)) {
      if (
        lines
          .slice(index, index + 4)
          .some((candidate) => candidate.includes(packageName))
      ) {
        matches.push(index + 1);
      }
      continue;
    }
    if (!line.includes('FATAL EXCEPTION')) continue;
    let end = Math.min(lines.length, index + 13);
    for (let candidate = index + 1; candidate < end; candidate += 1) {
      if (
        /(?:FATAL EXCEPTION|Fatal signal \d+|ANR in )/u.test(lines[candidate])
      ) {
        end = candidate;
        break;
      }
    }
    if (
      lines
        .slice(index, end)
        .some(
          (candidate) =>
            candidate.includes(`Process: ${packageName},`) ||
            candidate.includes(`>>> ${packageName} <<<`)
        )
    ) {
      matches.push(index + 1);
    }
  }
  return matches;
}

export function classicPcapPacketCount(pcap) {
  if (!Buffer.isBuffer(pcap) || pcap.length < 24) return null;
  const magic = pcap.readUInt32BE(0);
  let readLength;
  if (magic === 0xa1b2c3d4 || magic === 0xa1b23c4d) {
    readLength = (offset) => pcap.readUInt32BE(offset);
  } else if (magic === 0xd4c3b2a1 || magic === 0x4d3cb2a1) {
    readLength = (offset) => pcap.readUInt32LE(offset);
  } else {
    return null;
  }

  let packets = 0;
  let offset = 24;
  while (offset < pcap.length) {
    if (pcap.length - offset < 16) return null;
    const includedLength = readLength(offset + 8);
    if (includedLength > pcap.length - offset - 16) return null;
    offset += 16 + includedLength;
    packets += 1;
  }
  return packets;
}

export function analyzeRuntimeSecurityEvidence({
  apk,
  airplaneMode,
  apiLevel,
  buildFingerprint,
  deviceModel,
  dropbox,
  logcat,
  netstats,
  observedUids,
  packageName,
  pcap = null,
  secretValues,
  serial,
  timestamp,
}) {
  if (!/^[A-Za-z0-9_.]+$/u.test(packageName)) {
    throw new Error('package name contains unsupported characters');
  }
  if (!Array.isArray(observedUids) || observedUids.length === 0) {
    throw new Error('at least one observed UID is required');
  }
  if (!Array.isArray(secretValues) || secretValues.length === 0) {
    throw new Error(
      'at least one secret value is required for the runtime scan'
    );
  }

  const uids = [
    ...new Set(
      observedUids.map((uid) => requireNonNegativeInteger(uid, 'uid'))
    ),
  ].sort((left, right) => left - right);
  const networkEntries = uidNetworkEntries(netstats, uids);
  const secretMatches = secretMatchCount(logcat, secretValues);
  const dropboxSecretMatches = secretMatchCount(dropbox, secretValues);
  const crashLines = packageCrashEvidence(logcat, packageName);
  const dropboxPackageMatches = dropbox.includes(packageName) ? 1 : 0;
  const pcapSummary =
    pcap === null
      ? null
      : {
          bytes: pcap.length,
          packetCount: classicPcapPacketCount(pcap),
          sha256: sha256(pcap),
        };
  const checks = {
    airplaneMode: airplaneMode === true,
    installedApkMatchesLocal: apk.localSha256 === apk.installedSha256,
    noKnownSecretsInDropbox: dropboxSecretMatches === 0,
    noObservedUidNetworkHistory: networkEntries.length === 0,
    noKnownSecretsInLogcat: secretMatches === 0,
    noPackageCrashOrAnrInDropbox: dropboxPackageMatches === 0,
    noPackageCrashOrAnrInLogcat: crashLines.length === 0,
  };

  return {
    apiLevel,
    apk,
    buildFingerprint,
    checks,
    crashEvidenceCount: crashLines.length,
    deviceModel,
    dropboxBytes: Buffer.byteLength(dropbox),
    dropboxPackageMatchCount: dropboxPackageMatches,
    dropboxSha256: sha256(dropbox),
    logcatBytes: Buffer.byteLength(logcat),
    logcatSha256: sha256(logcat),
    networkEntryCount: networkEntries.length,
    netstatsBytes: Buffer.byteLength(netstats),
    netstatsSha256: sha256(netstats),
    observedUids: uids,
    packageName,
    passed: Object.values(checks).every(Boolean),
    pcap: pcapSummary,
    secretValueCount: secretValues.length,
    serial,
    timestamp,
  };
}

function checkLabel(passed) {
  return passed ? 'PASS' : 'FAIL';
}

export function renderRuntimeSecurityReport(evidence) {
  const packetDescription =
    evidence.pcap === null
      ? 'not supplied'
      : evidence.pcap.packetCount === null
        ? 'unknown (not a complete classic PCAP file)'
        : String(evidence.pcap.packetCount);
  const pcapLines =
    evidence.pcap === null
      ? ['- Device-wide packet capture: not supplied']
      : [
          `- Device-wide packet capture bytes: ${String(evidence.pcap.bytes)}`,
          `- Device-wide packet count: ${packetDescription}`,
          `- Device-wide packet capture SHA-256: \`${evidence.pcap.sha256}\``,
        ];
  return `# Android runtime security evidence

Generated at ${evidence.timestamp} by the repository evidence collector.

## Verdict

**${evidence.passed ? 'PASS' : 'FAIL'}** for this observed Release-app run.

- Airplane mode enabled: **${checkLabel(evidence.checks.airplaneMode)}**
- Installed APK matches the local Release artifact: **${checkLabel(evidence.checks.installedApkMatchesLocal)}**
- No network history for observed app/process UIDs: **${checkLabel(evidence.checks.noObservedUidNetworkHistory)}** (${String(evidence.networkEntryCount)} matching UID-stat entries)
- Supplied secret values absent from Logcat: **${checkLabel(evidence.checks.noKnownSecretsInLogcat)}** (${String(evidence.secretValueCount)} values scanned)
- No package-attributed fatal exception, native fatal signal, or ANR in Logcat: **${checkLabel(evidence.checks.noPackageCrashOrAnrInLogcat)}** (${String(evidence.crashEvidenceCount)} markers)
- Supplied secret values absent from Android crash/ANR DropBox entries: **${checkLabel(evidence.checks.noKnownSecretsInDropbox)}** (${String(evidence.secretValueCount)} values scanned)
- Package absent from retained Android crash/ANR DropBox entries: **${checkLabel(evidence.checks.noPackageCrashOrAnrInDropbox)}** (${String(evidence.dropboxPackageMatchCount)} matches)

## Run identity

- Package: \`${safeCode(evidence.packageName)}\`
- Package version: \`${safeCode(evidence.apk.versionName)}\` (code \`${safeCode(evidence.apk.versionCode)}\`)
- Device serial: \`${safeCode(evidence.serial)}\`
- Device model: \`${safeCode(evidence.deviceModel)}\`
- Android API: ${safeCode(evidence.apiLevel)}
- Build fingerprint: \`${safeCode(evidence.buildFingerprint)}\`
- Observed package/process UIDs: ${evidence.observedUids.map((uid) => `\`${String(uid)}\``).join(', ')}

## Evidence integrity

- Local Release APK bytes: ${String(evidence.apk.bytes)}
- Local Release APK SHA-256: \`${evidence.apk.localSha256}\`
- Installed base APK SHA-256: \`${evidence.apk.installedSha256}\`
- Android netstats report bytes: ${String(evidence.netstatsBytes)}
- Android netstats report SHA-256: \`${evidence.netstatsSha256}\`
- Logcat bytes: ${String(evidence.logcatBytes)}
- Logcat SHA-256: \`${evidence.logcatSha256}\`
- Android crash/ANR DropBox bytes: ${String(evidence.dropboxBytes)}
- Android crash/ANR DropBox SHA-256: \`${evidence.dropboxSha256}\`
${pcapLines.join('\n')}

The raw netstats, Logcat, and DropBox contents are intentionally not copied into
this report because they can contain unrelated device metadata. The collector
scans them in memory and records content hashes. Supplied secret values are
never written to this report.

## Scope and limitations

- Android netstats is the app-specific evidence: the collector examines only
  the \`UID stats:\` section and fails if any observed host or currently running
  isolated-process UID has recorded traffic.
- A packet capture is device-wide. Background Android/Google traffic can be
  present and cannot be attributed to this package from the PCAP alone.
- The UID check covers the package UID plus package processes that are still
  running when evidence is collected. A previously terminated isolated UID
  cannot be rediscovered from \`ps\`; collect while the tested renderer remains
  open when isolated-process coverage is required.
- Netstats may include history from before the exercised scenario. Clear the
  app's data or reinstall it before a release evidence run, then exercise only
  the intended local viewer flow.
- The DropBox check covers retained \`data_app_crash\`, \`data_app_anr\`, and
  \`SYSTEM_TOMBSTONE\` entries. It can include history predating the scenario and
  is not a substitute for an iOS crash-report audit or physical-device review.
- This report proves only the exact device, package build, formats, and actions
  exercised during the run. It does not establish offline behavior for an
  unexercised renderer or optional engine.
`;
}

function findAdb() {
  const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT;
  const candidates = [
    process.env.ADB,
    sdk
      ? join(
          sdk,
          'platform-tools',
          process.platform === 'win32' ? 'adb.exe' : 'adb'
        )
      : null,
    process.platform === 'win32' ? 'adb.exe' : 'adb',
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (candidate === 'adb' || candidate === 'adb.exe') return candidate;
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Try the next configured location.
    }
  }
  throw new Error(
    'adb was not found; set ADB, ANDROID_HOME, or ANDROID_SDK_ROOT'
  );
}

function run(adb, serial, arguments_, { allowFailure = false } = {}) {
  const result = spawnSync(
    adb,
    serial ? ['-s', serial, ...arguments_] : arguments_,
    {
      encoding: 'utf8',
      maxBuffer: 128 * 1024 * 1024,
    }
  );
  if (result.error) throw result.error;
  if (result.status !== 0 && !allowFailure) {
    throw new Error(
      `adb ${arguments_.join(' ')} failed with status ${String(result.status)}: ${result.stderr.trim()}`
    );
  }
  return result.status === 0 ? result.stdout : '';
}

function selectDevice(adb, requestedSerial) {
  const output = run(adb, null, ['devices']);
  const devices = output
    .split(/\r?\n/u)
    .map((line) => line.split(/\s+/u))
    .filter((columns) => columns.length >= 2 && columns[1] === 'device')
    .map(([serial]) => serial);
  if (requestedSerial) {
    if (!devices.includes(requestedSerial)) {
      throw new Error(
        `requested Android device is not connected: ${requestedSerial}`
      );
    }
    return requestedSerial;
  }
  if (devices.length !== 1) {
    throw new Error(
      `expected exactly one connected Android device, found ${String(devices.length)}; pass --serial`
    );
  }
  return devices[0];
}

function packageUid(adb, serial, packageName) {
  const packageList = run(
    adb,
    serial,
    ['shell', 'cmd', 'package', 'list', 'packages', '-U', packageName],
    { allowFailure: true }
  );
  for (const line of packageList.split(/\r?\n/u)) {
    const match = line.match(/^package:([^ ]+)\s+uid:(\d+)$/u);
    if (match?.[1] === packageName) return Number(match[2]);
  }
  const packageDump = run(adb, serial, [
    'shell',
    'dumpsys',
    'package',
    packageName,
  ]);
  const fallback = packageDump.match(/^\s*userId=(\d+)\s*$/mu);
  if (!fallback)
    throw new Error(`could not resolve Android UID for ${packageName}`);
  return Number(fallback[1]);
}

function observedProcessUids(adb, serial, packageName, baseUid) {
  const processList = run(
    adb,
    serial,
    ['shell', 'ps', '-A', '-o', 'UID,PID,NAME'],
    { allowFailure: true }
  );
  const uids = new Set([baseUid]);
  for (const line of processList.split(/\r?\n/u)) {
    const columns = line.trim().split(/\s+/u);
    if (columns.length < 3) continue;
    const pid = columns[1];
    const name = columns.slice(2).join(' ');
    if (name !== packageName && !name.startsWith(`${packageName}:`)) continue;
    if (!/^\d+$/u.test(pid)) continue;
    const status = run(adb, serial, ['shell', 'cat', `/proc/${pid}/status`], {
      allowFailure: true,
    });
    const match = status.match(/^Uid:\s+(\d+)\s+/mu);
    if (match) uids.add(Number(match[1]));
  }
  return [...uids].sort((left, right) => left - right);
}

function readSecretFile(path) {
  const metadata = statSync(path);
  if ((metadata.mode & 0o077) !== 0) {
    throw new Error(
      'secret file must not be readable or writable by group/other users (mode 0600 recommended)'
    );
  }
  const secrets = readFileSync(path, 'utf8')
    .split(/\r?\n/u)
    .filter((value) => value.length > 0);
  if (secrets.length === 0) throw new Error('secret file contains no values');
  return secrets;
}

function parseArguments(arguments_) {
  const options = {
    apk: defaultApk,
    output: defaultOutput,
    packageName: 'nitrofileviewer.example',
    pcap: null,
    secretFile: null,
    serial: null,
  };
  for (let index = 0; index < arguments_.length; index += 1) {
    const argument = arguments_[index];
    if (argument === '--help') return { help: true };
    const value = arguments_[index + 1];
    if (!value) throw new Error(`missing value for ${argument}`);
    if (argument === '--output') options.output = resolve(value);
    else if (argument === '--apk') options.apk = resolve(value);
    else if (argument === '--package') options.packageName = value;
    else if (argument === '--pcap') options.pcap = resolve(value);
    else if (argument === '--secret-file') options.secretFile = resolve(value);
    else if (argument === '--serial') options.serial = value;
    else throw new Error(`unknown argument: ${argument}`);
    index += 1;
  }
  if (!options.secretFile) throw new Error('--secret-file is required');
  return options;
}

function usage() {
  return `usage: node scripts/android/collect-runtime-security-evidence.mjs \\
  --secret-file <mode-0600-file> [--serial <adb-serial>] \\
  [--package <application-id>] [--apk <release.apk>] \\
  [--pcap <capture.pcap>] [--output <report.md>]`;
}

export async function installedApkEvidence(
  adb,
  serial,
  packageName,
  localApkPath
) {
  const localBefore = await hashFileSnapshot(localApkPath);
  const packagePaths = run(adb, serial, ['shell', 'pm', 'path', packageName])
    .split(/\r?\n/u)
    .filter((line) => line.startsWith('package:'))
    .map((line) => line.slice('package:'.length));
  const basePath =
    packagePaths.find((path) => path.endsWith('/base.apk')) ?? packagePaths[0];
  if (!basePath)
    throw new Error(
      `Android returned no installed APK path for ${packageName}`
    );
  if (
    !basePath.endsWith('/base.apk') ||
    !/^\/[A-Za-z0-9._/+%=@~-]+$/u.test(basePath) ||
    basePath.split('/').includes('..')
  ) {
    throw new Error('Android returned an unsafe installed base APK path');
  }
  const installed = await streamCommandSha256(
    adb,
    ['-s', serial, 'exec-out', 'cat', basePath],
    { expectedBytes: localBefore.bytes }
  );
  const localAfter = await hashFileSnapshot(localApkPath);
  if (
    localAfter.bytes !== localBefore.bytes ||
    localAfter.sha256 !== localBefore.sha256
  ) {
    throw new Error(
      'local APK identity changed during installed APK collection'
    );
  }
  const packageDump = run(adb, serial, [
    'shell',
    'dumpsys',
    'package',
    packageName,
  ]);
  const versionCode =
    packageDump.match(/^\s*versionCode=(\d+)/mu)?.[1] ?? 'unknown';
  const versionName =
    packageDump.match(/^\s*versionName=(\S+)/mu)?.[1] ?? 'unknown';
  return {
    bytes: localBefore.bytes,
    installedBytes: installed.bytes,
    installedSha256: installed.sha256,
    localSha256: localBefore.sha256,
    transport: 'adb-exec-out-streamed-sha256',
    versionCode,
    versionName,
  };
}

function androidCrashDropbox(adb, serial) {
  return ['data_app_crash', 'data_app_anr', 'SYSTEM_TOMBSTONE']
    .map(
      (tag) =>
        `${tag}\n${run(adb, serial, ['shell', 'dumpsys', 'dropbox', '--print', tag])}`
    )
    .join('\n');
}

export async function collectFromAndroidDevice(options) {
  const adb = findAdb();
  const serial = selectDevice(adb, options.serial);
  const packageName = options.packageName;
  const baseUid = packageUid(adb, serial, packageName);
  const observedUids = observedProcessUids(adb, serial, packageName, baseUid);
  const airplaneMode =
    run(adb, serial, [
      'shell',
      'settings',
      'get',
      'global',
      'airplane_mode_on',
    ]).trim() === '1';

  run(adb, serial, ['shell', 'dumpsys', 'netstats', '--poll']);
  const netstats = run(adb, serial, ['shell', 'dumpsys', 'netstats', 'detail']);
  const logcat = run(adb, serial, ['logcat', '-d', '-v', 'threadtime']);
  const pcap = options.pcap === null ? null : readFileSync(options.pcap);
  const secretValues = readSecretFile(options.secretFile);
  return analyzeRuntimeSecurityEvidence({
    apk: await installedApkEvidence(adb, serial, packageName, options.apk),
    airplaneMode,
    apiLevel: run(adb, serial, [
      'shell',
      'getprop',
      'ro.build.version.sdk',
    ]).trim(),
    buildFingerprint: run(adb, serial, [
      'shell',
      'getprop',
      'ro.build.fingerprint',
    ]).trim(),
    deviceModel: run(adb, serial, [
      'shell',
      'getprop',
      'ro.product.model',
    ]).trim(),
    dropbox: androidCrashDropbox(adb, serial),
    logcat,
    netstats,
    observedUids,
    packageName,
    pcap,
    secretValues,
    serial,
    timestamp: new Date().toISOString(),
  });
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(`${usage()}\n`);
    return;
  }
  const evidence = await collectFromAndroidDevice(options);
  const report = renderRuntimeSecurityReport(evidence);
  mkdirSync(dirname(options.output), { recursive: true });
  writeFileSync(options.output, report, { mode: 0o600 });
  process.stdout.write(`Wrote ${options.output}\n`);
  process.stdout.write(
    `${evidence.passed ? 'PASS' : 'FAIL'}: Android runtime security evidence\n`
  );
  if (!evidence.passed) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === scriptPath) {
  main().catch((error) => {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`
    );
    process.stderr.write(`${usage()}\n`);
    process.exitCode = 1;
  });
}
