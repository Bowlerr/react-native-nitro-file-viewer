#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadVerifiedCrashSnapshot, sha256 } from './crash-snapshot.mjs';

const scriptPath = fileURLToPath(import.meta.url);
const projectRoot = dirname(dirname(dirname(scriptPath)));
const defaultOutput = join(
  projectRoot,
  '.artifacts',
  'ios-runtime-security',
  'ios-runtime-security-evidence.md'
);
const MAXIMUM_INSTALLED_APP_JSON_BYTES = 16 * 1024 * 1024;
const MAXIMUM_DEVICE_LOG_BYTES = 64 * 1024 * 1024;
const MAXIMUM_PCAP_BYTES = 256 * 1024 * 1024;
const MAXIMUM_SECRET_FILE_BYTES = 1024 * 1024;
const MAXIMUM_SECRET_VALUE_COUNT = 64;
const MAXIMUM_REPORT_COUNT = 4_096;
const MAXIMUM_REPORT_BYTES = 32 * 1024 * 1024;
const MAXIMUM_TOTAL_REPORT_BYTES = 256 * 1024 * 1024;

function safeCode(value) {
  return String(value).replaceAll('`', "'");
}

function checkLabel(passed) {
  return passed ? 'PASS' : 'FAIL';
}

function normalizedRelativePath(root, path) {
  const value = relative(root, path).split(sep).join('/');
  if (
    value.length === 0 ||
    isAbsolute(value) ||
    value.includes('\\') ||
    value.split('/').some((segment) => segment === '' || segment === '..')
  ) {
    throw new Error('iOS app bundle contains an unsafe path.');
  }
  return value;
}

function visitAppTree(root, directory, entries) {
  for (const item of readdirSync(directory, { withFileTypes: true }).sort(
    (left, right) => left.name.localeCompare(right.name, 'en')
  )) {
    const path = join(directory, item.name);
    const relativePath = normalizedRelativePath(root, path);
    const metadata = lstatSync(path);
    if (metadata.isDirectory()) {
      visitAppTree(root, path, entries);
      continue;
    }
    if (metadata.isSymbolicLink()) {
      const target = readlinkSync(path);
      if (
        isAbsolute(target) ||
        target.split('/').some((segment) => segment === '..')
      ) {
        throw new Error('iOS app bundle contains an unsafe symbolic link.');
      }
      entries.push({
        bytes: Buffer.byteLength(target),
        path: relativePath,
        sha256: sha256(`symlink\0${target}`),
        type: 'symlink',
      });
      continue;
    }
    if (!metadata.isFile()) {
      throw new Error(
        'iOS app bundle contains an unsupported filesystem entry.'
      );
    }
    const bytes = readFileSync(path);
    entries.push({
      bytes: bytes.length,
      path: relativePath,
      sha256: sha256(bytes),
      type: 'file',
    });
  }
}

function plistValue(infoPlist, key) {
  const result = spawnSync(
    'plutil',
    ['-extract', key, 'raw', '-o', '-', infoPlist],
    { encoding: 'utf8' }
  );
  if (result.error) throw result.error;
  if (result.status !== 0 || result.stdout.trim().length === 0) {
    throw new Error(`built iOS app Info.plist is missing ${key}`);
  }
  return result.stdout.trim();
}

export function collectAppBundleEvidence(appRoot) {
  const metadata = lstatSync(appRoot);
  if (
    !metadata.isDirectory() ||
    metadata.isSymbolicLink() ||
    !appRoot.endsWith('.app')
  ) {
    throw new Error('iOS evidence requires a real built .app directory.');
  }
  const infoPlist = join(appRoot, 'Info.plist');
  const bundleId = plistValue(infoPlist, 'CFBundleIdentifier');
  const executable = plistValue(infoPlist, 'CFBundleExecutable');
  const version = plistValue(infoPlist, 'CFBundleShortVersionString');
  const buildVersion = plistValue(infoPlist, 'CFBundleVersion');
  if (
    !/^[A-Za-z0-9.-]+$/u.test(bundleId) ||
    !/^[A-Za-z0-9_.+-]+$/u.test(executable)
  ) {
    throw new Error('built iOS app identity is malformed.');
  }
  const entries = [];
  visitAppTree(appRoot, appRoot, entries);
  entries.sort((left, right) => left.path.localeCompare(right.path, 'en'));
  const digest = createHash('sha256');
  for (const entry of entries) {
    digest.update(
      `${entry.type}\0${entry.path}\0${String(entry.bytes)}\0${entry.sha256}\n`
    );
  }
  const executableEntry = entries.find(
    (entry) => entry.type === 'file' && entry.path === executable
  );
  if (!executableEntry) throw new Error('built iOS app executable is missing.');
  return {
    buildVersion,
    bundleId,
    bytes: entries.reduce((total, entry) => total + entry.bytes, 0),
    executable,
    executableSha256: executableEntry.sha256,
    fileCount: entries.length,
    treeSha256: digest.digest('hex'),
    version,
  };
}

function stringProperty(record, names) {
  for (const name of names) {
    const value = record[name];
    if (typeof value === 'string' || typeof value === 'number') {
      return String(value);
    }
  }
  return null;
}

export function findInstalledAppRecord(value, bundleId) {
  const pending = [value];
  let visited = 0;
  while (pending.length > 0) {
    const candidate = pending.pop();
    visited += 1;
    if (visited > 100_000) {
      throw new Error(
        'installed-app JSON exceeds the supported structure limit.'
      );
    }
    if (Array.isArray(candidate)) {
      for (const item of candidate) pending.push(item);
      continue;
    }
    if (!candidate || typeof candidate !== 'object') continue;
    const identifier = stringProperty(candidate, [
      'bundleIdentifier',
      'bundleID',
      'CFBundleIdentifier',
      'identifier',
    ]);
    const version = stringProperty(candidate, [
      'version',
      'shortVersionString',
      'CFBundleShortVersionString',
    ]);
    const buildVersion = stringProperty(candidate, [
      'bundleVersion',
      'buildVersion',
      'CFBundleVersion',
    ]);
    if (identifier === bundleId && version !== null && buildVersion !== null) {
      return candidate;
    }
    for (const item of Object.values(candidate)) pending.push(item);
  }
  return null;
}

export function installedAppEvidence(installedAppJson, localApp) {
  const record = findInstalledAppRecord(installedAppJson, localApp.bundleId);
  if (!record) {
    throw new Error('devicectl did not report the expected installed iOS app.');
  }
  return {
    buildVersion: stringProperty(record, [
      'bundleVersion',
      'buildVersion',
      'CFBundleVersion',
    ]),
    bundleId: localApp.bundleId,
    version: stringProperty(record, [
      'version',
      'shortVersionString',
      'CFBundleShortVersionString',
    ]),
  };
}

export function changedSnapshotEntries(beforeManifest, afterManifest) {
  const before = new Map(
    beforeManifest.export.entries.map((entry) => [entry.path, entry])
  );
  return afterManifest.export.entries.filter((entry) => {
    const previous = before.get(entry.path);
    return (
      !previous ||
      previous.bytes !== entry.bytes ||
      previous.sha256 !== entry.sha256
    );
  });
}

function snapshotCaptureMode(manifest) {
  return manifest.export.entries.some(
    (entry) => entry.path === 'crash-export-fallback.json'
  )
    ? 'recent-top-level-crash-reports'
    : 'whole-system-crash-logs-domain';
}

function deviceLogLabel(kind) {
  if (kind === 'device-syslog') return 'device log';
  if (kind === 'xcodebuild-test-transcript') {
    return 'Xcode UI-test transcript';
  }
  throw new Error('unsupported iOS runtime log kind.');
}

function executableNames(executable) {
  return executable.length > 15
    ? [executable, executable.slice(0, 15)]
    : [executable];
}

function reportAttributedToApp(text, bundleId, executable) {
  if (text.includes(bundleId)) return true;
  const executablePattern = executableNames(executable)
    .map((value) => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'))
    .join('|');
  return new RegExp(
    `(?:procName|Process|Command|Executable|Path)[^\\n]{0,160}(?:^|[/" ])(?:${executablePattern})(?:[" ,\\n]|$)`,
    'imu'
  ).test(text);
}

function deviceLogCrashMarkers(text, bundleId, executable) {
  const lines = text.replaceAll('\r\n', '\n').split('\n');
  const markers = [];
  const crashPattern =
    /(?:8badf00d|EXC_(?:BAD_ACCESS|CRASH|RESOURCE)|Jetsam|watchdog|crash(?:ed)?|terminated due to signal|hang detected)/iu;
  for (let index = 0; index < lines.length; index += 1) {
    if (!crashPattern.test(lines[index])) continue;
    const context = lines
      .slice(Math.max(0, index - 2), Math.min(lines.length, index + 3))
      .join('\n');
    if (
      context.includes(bundleId) ||
      executableNames(executable).some((name) => context.includes(name))
    ) {
      markers.push(index + 1);
    }
  }
  return markers;
}

function secretBufferMatchCount(values, secrets) {
  if (secrets.length > MAXIMUM_SECRET_VALUE_COUNT) {
    throw new Error('too many secret values were supplied.');
  }
  for (const secret of secrets) {
    if (typeof secret !== 'string' || secret.length === 0) {
      throw new Error('secret values must be non-empty strings.');
    }
  }
  return values.reduce(
    (count, value) =>
      count +
      secrets.reduce((matches, secret) => {
        const utf8 = Buffer.from(secret, 'utf8');
        const utf16LittleEndian = Buffer.from(secret, 'utf16le');
        const utf16BigEndian = Buffer.from(utf16LittleEndian);
        utf16BigEndian.swap16();
        return (
          matches +
          (value.includes(utf8) ||
          value.includes(utf16LittleEndian) ||
          value.includes(utf16BigEndian)
            ? 1
            : 0)
        );
      }, 0),
    0
  );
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

export function analyzeIosRuntimeSecurityEvidence({
  afterManifest,
  app,
  beforeManifest,
  deviceLog,
  deviceLogKind = 'device-syslog',
  installedApp,
  pcap = null,
  reports,
  secretValues,
  timestamp,
}) {
  deviceLogLabel(deviceLogKind);
  if (
    !Buffer.isBuffer(deviceLog) ||
    deviceLog.length > MAXIMUM_DEVICE_LOG_BYTES
  ) {
    throw new Error('iOS device log is not a bounded byte buffer.');
  }
  if (
    pcap !== null &&
    (!Buffer.isBuffer(pcap) || pcap.length > MAXIMUM_PCAP_BYTES)
  ) {
    throw new Error('iOS packet capture is not a bounded byte buffer.');
  }
  if (!Array.isArray(reports) || reports.length > MAXIMUM_REPORT_COUNT) {
    throw new Error('iOS crash report count exceeds the supported limit.');
  }
  let reportBytes = 0;
  for (const report of reports) {
    if (
      !Buffer.isBuffer(report.bytes) ||
      report.bytes.length > MAXIMUM_REPORT_BYTES
    ) {
      throw new Error('an iOS crash report exceeds the supported size limit.');
    }
    reportBytes += report.bytes.length;
  }
  if (reportBytes > MAXIMUM_TOTAL_REPORT_BYTES) {
    throw new Error('iOS crash reports exceed the aggregate size limit.');
  }
  if (!Array.isArray(secretValues) || secretValues.length === 0) {
    throw new Error(
      'at least one secret value is required for the iOS runtime scan.'
    );
  }

  const reportTexts = reports.map((report) => report.bytes.toString('utf8'));
  const attributedReports = reportTexts.filter((text) =>
    reportAttributedToApp(text, app.bundleId, app.executable)
  );
  const deviceLogText = deviceLog.toString('utf8');
  const deviceCrashMarkers = deviceLogCrashMarkers(
    deviceLogText,
    app.bundleId,
    app.executable
  );
  const pcapSummary = pcap
    ? {
        bytes: pcap.length,
        packetCount: classicPcapPacketCount(pcap),
        sha256: sha256(pcap),
      }
    : null;
  const checks = {
    afterSnapshotFollowsBefore:
      Date.parse(afterManifest.capturedAt) >
      Date.parse(beforeManifest.capturedAt),
    installedIdentityMatchesLocal:
      installedApp.bundleId === app.bundleId &&
      installedApp.version === app.version &&
      installedApp.buildVersion === app.buildVersion,
    noAppCrashMarkersInDeviceLog: deviceCrashMarkers.length === 0,
    noAttributedCrashReports: attributedReports.length === 0,
    noKnownSecretsInDeviceLog:
      secretBufferMatchCount([deviceLog], secretValues) === 0,
    noKnownSecretsInNewCrashReports:
      secretBufferMatchCount(
        reports.map((report) => report.bytes),
        secretValues
      ) === 0,
    suppliedPcapIsComplete:
      pcapSummary === null || pcapSummary.packetCount !== null,
    sameBundleCapture:
      beforeManifest.bundleId === app.bundleId &&
      afterManifest.bundleId === app.bundleId,
    sameDeviceCapture:
      beforeManifest.deviceIdSha256 === afterManifest.deviceIdSha256,
  };
  return {
    afterSnapshot: {
      captureMode: snapshotCaptureMode(afterManifest),
      capturedAt: afterManifest.capturedAt,
      fileCount: afterManifest.export.fileCount,
      sha256: afterManifest.export.sha256,
    },
    app,
    attributedCrashReportCount: attributedReports.length,
    beforeSnapshot: {
      captureMode: snapshotCaptureMode(beforeManifest),
      capturedAt: beforeManifest.capturedAt,
      fileCount: beforeManifest.export.fileCount,
      sha256: beforeManifest.export.sha256,
    },
    checks,
    deviceCrashMarkerCount: deviceCrashMarkers.length,
    deviceIdSha256: afterManifest.deviceIdSha256,
    deviceLogBytes: deviceLog.length,
    deviceLogKind,
    deviceLogSha256: sha256(deviceLog),
    installedApp,
    passed: Object.values(checks).every(Boolean),
    pcap: pcapSummary,
    scannedCrashReportBytes: reportBytes,
    scannedCrashReportCount: reports.length,
    secretValueCount: secretValues.length,
    timestamp,
  };
}

export function renderIosRuntimeSecurityReport(evidence) {
  const logLabel = deviceLogLabel(evidence.deviceLogKind);
  const crashSnapshotScope =
    evidence.beforeSnapshot.captureMode === 'whole-system-crash-logs-domain' &&
    evidence.afterSnapshot.captureMode === 'whole-system-crash-logs-domain'
      ? 'two complete `devicectl systemCrashLogs` domain exports'
      : 'two snapshots containing bounded recent top-level crash reports selected from `devicectl systemCrashLogs` inventories after whole-domain export failure';
  const pcapLines = evidence.pcap
    ? [
        `- Device-wide packet capture bytes: ${String(evidence.pcap.bytes)}`,
        `- Device-wide packet count: ${evidence.pcap.packetCount === null ? 'unknown (invalid or incomplete classic PCAP)' : String(evidence.pcap.packetCount)}`,
        `- Device-wide packet capture SHA-256: \`${evidence.pcap.sha256}\``,
      ]
    : ['- Device-wide packet capture: not supplied'];
  const pcapCheck = evidence.pcap
    ? checkLabel(evidence.checks.suppliedPcapIsComplete)
    : 'NOT SUPPLIED';
  return `# iOS runtime security evidence

Generated at ${evidence.timestamp} by the repository evidence collector.

## Verdict

**${evidence.passed ? 'PASS' : 'FAIL'}** for this observed Release-app run.

- Before/after snapshots belong to the same physical device: **${checkLabel(evidence.checks.sameDeviceCapture)}**
- Before/after snapshots target the built app bundle: **${checkLabel(evidence.checks.sameBundleCapture)}**
- After snapshot follows the before snapshot: **${checkLabel(evidence.checks.afterSnapshotFollowsBefore)}**
- Installed bundle/version/build match the local app: **${checkLabel(evidence.checks.installedIdentityMatchesLocal)}**
- Supplied secret values absent from the ${logLabel}: **${checkLabel(evidence.checks.noKnownSecretsInDeviceLog)}** (${String(evidence.secretValueCount)} values scanned)
- Supplied secret values absent from new/changed crash reports: **${checkLabel(evidence.checks.noKnownSecretsInNewCrashReports)}** (${String(evidence.scannedCrashReportCount)} reports scanned)
- No new/changed app-attributed crash, hang, watchdog, or Jetsam report: **${checkLabel(evidence.checks.noAttributedCrashReports)}** (${String(evidence.attributedCrashReportCount)} matches)
- No app-attributed crash/watchdog marker in the ${logLabel}: **${checkLabel(evidence.checks.noAppCrashMarkersInDeviceLog)}** (${String(evidence.deviceCrashMarkerCount)} markers)
- Supplied classic PCAP is complete and parseable: **${pcapCheck}**

## Run identity

- Bundle identifier: \`${safeCode(evidence.app.bundleId)}\`
- Version: \`${safeCode(evidence.app.version)}\` (build \`${safeCode(evidence.app.buildVersion)}\`)
- Executable: \`${safeCode(evidence.app.executable)}\`
- Physical-device identifier SHA-256: \`${evidence.deviceIdSha256}\`

## Artifact and evidence integrity

- Local app tree files: ${String(evidence.app.fileCount)}
- Local app tree bytes: ${String(evidence.app.bytes)}
- Local app tree SHA-256: \`${evidence.app.treeSha256}\`
- Local executable SHA-256: \`${evidence.app.executableSha256}\`
- Before crash snapshot: ${String(evidence.beforeSnapshot.fileCount)} files at ${evidence.beforeSnapshot.capturedAt}; mode \`${evidence.beforeSnapshot.captureMode}\`; SHA-256 \`${evidence.beforeSnapshot.sha256}\`
- After crash snapshot: ${String(evidence.afterSnapshot.fileCount)} files at ${evidence.afterSnapshot.capturedAt}; mode \`${evidence.afterSnapshot.captureMode}\`; SHA-256 \`${evidence.afterSnapshot.sha256}\`
- Scanned new/changed crash-report bytes: ${String(evidence.scannedCrashReportBytes)}
- ${logLabel} bytes: ${String(evidence.deviceLogBytes)}
- ${logLabel} SHA-256: \`${evidence.deviceLogSha256}\`
- Installed-app JSON bytes: ${String(evidence.installedAppJsonBytes ?? 0)}
- Installed-app JSON SHA-256: \`${evidence.installedAppJsonSha256 ?? 'not recorded'}\`
${pcapLines.join('\n')}

Raw crash reports, device logs, and supplied secret values are never copied into
this report. Snapshot files remain mode 0600 beneath a mode-0700 evidence
directory and are represented here only by counts and cryptographic hashes.

## Scope and limitations

- This report compares ${crashSnapshotScope} from one explicitly selected
  physical device and scans only new or changed crash reports in that scope.
- ${logLabel} attribution is conservative and bounded to crash/watchdog markers
  near the app bundle identifier or executable name.
- Xcode does not expose installed app bytes for direct hashing. The collector
  binds the local app tree/executable hashes and requires the installed
  bundle/version/build reported by \`devicectl\` to match; retain the successful
  installation JSON/log alongside this report for exact-artifact provenance.
- A supplied PCAP is device-wide and cannot by itself attribute background
  traffic to this app. Network proof remains a separate physical review.
- A passing report covers only the exact app, device, time window, formats, and
  interactions exercised. It does not prove an unexercised renderer or replace
  symbolicated crash review, Instruments leak analysis, or the 50-cycle gate.
`;
}

function readSecretFile(path) {
  const metadata = lstatSync(path);
  if (!metadata.isFile() || metadata.isSymbolicLink()) {
    throw new Error('secret file must be a regular file, not a symbolic link');
  }
  if ((metadata.mode & 0o077) !== 0) {
    throw new Error(
      'secret file must not be readable or writable by group/other users (mode 0600 recommended)'
    );
  }
  const secrets = readBoundedFile(
    path,
    MAXIMUM_SECRET_FILE_BYTES,
    'secret file'
  )
    .toString('utf8')
    .split(/\r?\n/u)
    .filter((value) => value.length > 0);
  if (secrets.length === 0) throw new Error('secret file contains no values');
  if (secrets.length > MAXIMUM_SECRET_VALUE_COUNT) {
    throw new Error('secret file contains too many values');
  }
  return secrets;
}

function parseArguments(arguments_) {
  const options = {
    after: null,
    app: null,
    before: null,
    deviceLog: null,
    deviceLogKind: 'device-syslog',
    output: defaultOutput,
    pcap: null,
    secretFile: null,
  };
  for (let index = 0; index < arguments_.length; index += 1) {
    const argument = arguments_[index];
    if (argument === '--help') return { help: true };
    const value = arguments_[index + 1];
    if (!value) throw new Error(`missing value for ${argument}`);
    if (argument === '--before') options.before = resolve(value);
    else if (argument === '--after') options.after = resolve(value);
    else if (argument === '--app') options.app = resolve(value);
    else if (argument === '--device-log') options.deviceLog = resolve(value);
    else if (argument === '--device-log-kind') options.deviceLogKind = value;
    else if (argument === '--secret-file') options.secretFile = resolve(value);
    else if (argument === '--pcap') options.pcap = resolve(value);
    else if (argument === '--output') options.output = resolve(value);
    else throw new Error(`unknown argument: ${argument}`);
    index += 1;
  }
  for (const [name, value] of Object.entries({
    '--after': options.after,
    '--app': options.app,
    '--before': options.before,
    '--device-log': options.deviceLog,
    '--secret-file': options.secretFile,
  })) {
    if (!value) throw new Error(`${name} is required`);
  }
  deviceLogLabel(options.deviceLogKind);
  return options;
}

function usage() {
  return `usage: node scripts/ios/collect-runtime-security-evidence.mjs \\
  --before <snapshot-directory> --after <snapshot-directory> \\
  --app <built-release.app> --device-log <bounded-log.txt> \\
  [--device-log-kind <device-syslog|xcodebuild-test-transcript>] \\
  --secret-file <mode-0600-file> [--pcap <capture.pcap>] \\
  [--output <report.md>]`;
}

function readBoundedFile(path, maximumBytes, label) {
  const metadata = lstatSync(path);
  if (
    !metadata.isFile() ||
    metadata.isSymbolicLink() ||
    metadata.size > maximumBytes
  ) {
    throw new Error(`${label} is not a bounded regular file.`);
  }
  const bytes = readFileSync(path);
  if (bytes.length > maximumBytes) {
    throw new Error(`${label} exceeds the supported size limit.`);
  }
  return bytes;
}

function readBoundedJson(path) {
  const bytes = readBoundedFile(
    path,
    MAXIMUM_INSTALLED_APP_JSON_BYTES,
    'installed-app JSON'
  );
  return { bytes, value: JSON.parse(bytes.toString('utf8')) };
}

export function collectFromIosEvidence(options) {
  const before = loadVerifiedCrashSnapshot(options.before);
  const after = loadVerifiedCrashSnapshot(options.after);
  const app = collectAppBundleEvidence(options.app);
  const installedJson = readBoundedJson(
    join(options.after, 'installed-app.json')
  );
  const installedApp = installedAppEvidence(installedJson.value, app);
  const changed = changedSnapshotEntries(before.manifest, after.manifest);
  const reports = changed
    .filter((entry) => entry.path.startsWith('system-crash-logs/'))
    .map((entry) => ({
      bytes: readFileSync(join(options.after, ...entry.path.split('/'))),
      pathSha256: sha256(entry.path),
      sha256: entry.sha256,
    }));
  const evidence = analyzeIosRuntimeSecurityEvidence({
    afterManifest: after.manifest,
    app,
    beforeManifest: before.manifest,
    deviceLog: readBoundedFile(
      options.deviceLog,
      MAXIMUM_DEVICE_LOG_BYTES,
      'iOS device log'
    ),
    deviceLogKind: options.deviceLogKind,
    installedApp,
    pcap: options.pcap
      ? readBoundedFile(options.pcap, MAXIMUM_PCAP_BYTES, 'iOS packet capture')
      : null,
    reports,
    secretValues: readSecretFile(options.secretFile),
    timestamp: new Date().toISOString(),
  });
  return {
    ...evidence,
    installedAppJsonBytes: installedJson.bytes.length,
    installedAppJsonSha256: sha256(installedJson.bytes),
  };
}

function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(`${usage()}\n`);
    return;
  }
  const evidence = collectFromIosEvidence(options);
  const report = renderIosRuntimeSecurityReport(evidence);
  mkdirSync(dirname(options.output), { recursive: true });
  writeFileSync(options.output, report, { mode: 0o600 });
  process.stdout.write(`Wrote ${options.output}\n`);
  process.stdout.write(
    `${evidence.passed ? 'PASS' : 'FAIL'}: iOS runtime security evidence\n`
  );
  if (!evidence.passed) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === scriptPath) {
  try {
    main();
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`
    );
    process.stderr.write(`${usage()}\n`);
    process.exitCode = 1;
  }
}
