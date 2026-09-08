import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as filesystem from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { isDeepStrictEqual } from 'node:util';
import { createLiveHooks } from './live-hooks.mjs';
import { createRetainedOrchestrator, preregisterRetainedAttempts } from './orchestration.mjs';
import { verifyArtifactFile, verifyRunArtifacts, createServerGuard } from './preflight.mjs';
import { parseInstalledBaseApk } from './installed-apk.mjs';

const PACKAGE = 'nitrofileviewer.example.performance';
const directory = path.dirname(fileURLToPath(import.meta.url));
const FLOOR = 20n * 1024n ** 3n;
const SOURCE_NAMES = Object.freeze(['run-cli.mjs', 'live-hooks.mjs', 'orchestration.mjs',
  'bounded-executor.mjs', 'live-readonly-preflight.mjs', 'launch-host.mjs', 'adb-client.mjs',
  'collector.mjs', 'evidence-writer.mjs', 'run-group.mjs', 'preflight.mjs', 'installed-apk.mjs',
  'device-conditions.mjs', 'hierarchy.mjs', 'process-scope.mjs', 'budgets.mjs']);
const check = (ok, message) => { if (!ok) throw new Error(message); };
const plain = value => value && typeof value === 'object' && !Array.isArray(value);
const identity = value => plain(value) && /^[a-f0-9]{64}$/u.test(value.sha256) &&
  Number.isSafeInteger(value.bytes) && value.bytes > 0 && value.bytes <= 4 * 1024 ** 3;
const absolute = value => typeof value === 'string' && path.isAbsolute(value) && path.normalize(value) === value;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
function freeze(value) { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; }
function canonicalJson(value) {
  if (Array.isArray(value)) return value.map(canonicalJson);
  if (plain(value)) return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonicalJson(value[key])]));
  return value;
}
export function computeDeviceScopeSha256(policy, processScopeSha256) {
  check(/^[a-f0-9]{64}$/u.test(processScopeSha256) && plain(policy), 'invalid device scope binding input');
  return digest(JSON.stringify(canonicalJson({schemaVersion: 1, policy, processScopeSha256})) + '\n');
}

export function requiredRuntimeSources(repositoryRoot) {
  check(absolute(repositoryRoot) && directory.startsWith(repositoryRoot + path.sep), 'runtime must be inside registered repository');
  return [...SOURCE_NAMES.map(name => path.relative(repositoryRoot, path.join(directory, name))),
    'scripts/repository/android/retained-memory-protocol.mjs'].sort();
}

export function validateRunConfig(input) {
  const config = structuredClone(input);
  check(config?.schemaVersion === 1 && absolute(config.repositoryRoot) && absolute(config.evidenceRoot) &&
    config.evidenceRoot.startsWith(config.repositoryRoot + path.sep + '.artifacts' + path.sep), 'invalid private run roots');
  check(absolute(config.adbPath) && identity(config.adbIdentity) && identity(config.nodeIdentity), 'registered executable identities required');
  check(typeof config.serial === 'string' && /^[A-Za-z0-9._:-]{1,128}$/u.test(config.serial) &&
    Number.isInteger(config.port) && config.port >= 1024 && config.port <= 65535, 'explicit transport required');
  check(Number.isSafeInteger(config.server?.pid) && config.server.pid > 0 &&
    typeof config.server.start === 'string' && config.server.start.trim() === config.server.start && config.server.start.length > 0 &&
    config.server.start.length <= 128, 'registered existing server identity required');
  check(identity(config.artifactManifest) && typeof config.artifactManifest.path === 'string' &&
    !path.isAbsolute(config.artifactManifest.path), 'pinned artifact manifest required');
  preregisterRetainedAttempts(config.registration);
  const policy = config.policy;
  check(policy?.model === 'Pixel 7a' && policy.sdk === 36 &&
    typeof policy.expectedFingerprint === 'string' && policy.expectedFingerprint.trim().length > 0 &&
    policy.expectedFingerprint.length <= 1024 &&
    Number.isInteger(policy.minimumBatteryPercent) && policy.minimumBatteryPercent >= 20 && policy.minimumBatteryPercent <= 100 &&
    Number.isInteger(policy.maximumBatteryTemperatureTenthsC) && policy.maximumBatteryTemperatureTenthsC >= 200 && policy.maximumBatteryTemperatureTenthsC <= 450 &&
    Number.isInteger(policy.maximumThermalStatus) && policy.maximumThermalStatus >= 0 && policy.maximumThermalStatus <= 1 &&
    Number.isSafeInteger(policy.minimumUptimeSeconds) && policy.minimumUptimeSeconds >= 0, 'invalid preregistered device policy');
  requiredRuntimeSources(config.repositoryRoot);
  return freeze(config);
}

export async function readPrivateConfig(configPath, fs = filesystem) {
  check(absolute(configPath), 'absolute private config path required');
  const before = await fs.lstat(configPath);
  check(before.isFile() && !before.isSymbolicLink() && before.size > 0 && before.size <= 1024 * 1024 &&
    before.uid === process.getuid() && (before.mode & 0o077) === 0 && await fs.realpath(configPath) === configPath,
    'config must be a private current-user canonical regular file');
  const bytes = await fs.readFile(configPath);
  const after = await fs.lstat(configPath);
  check(before.ino === after.ino && before.dev === after.dev && before.size === after.size && before.mtimeMs === after.mtimeMs,
    'private config changed while reading');
  return validateRunConfig(JSON.parse(bytes.toString('utf8')));
}

async function canonicalFile(root, relativePath, fs) {
  check(typeof relativePath === 'string' && !path.isAbsolute(relativePath), 'relative registered file required');
  const result = path.resolve(root, relativePath);
  check(result.startsWith(root + path.sep) && await fs.realpath(result) === result, 'registered path escape or symlink');
  return result;
}

async function readPinnedJson(file, expected, fs, verifyFile) {
  await verifyFile(file, expected);
  check(expected.bytes <= 2 * 1024 * 1024, 'oversized registration JSON');
  const bytes = await fs.readFile(file);
  check(bytes.length === expected.bytes && digest(bytes) === expected.sha256, 'registration changed before read');
  return JSON.parse(bytes.toString('utf8'));
}

// Local verification only. No command execution, file writes, implicit source
// registration or reconstruction of caller bindings happens here.
export async function verifyLocalRegistration(config, {
  fs = filesystem, verifyFile = verifyArtifactFile, verifyArtifacts = verifyRunArtifacts,
} = {}) {
  const root = config.repositoryRoot;
  for (const target of [root, config.evidenceRoot]) {
    const info = await fs.lstat(target);
    check(info.isDirectory() && !info.isSymbolicLink() && await fs.realpath(target) === target, 'noncanonical run directory');
  }
  const storage = [];
  for (const target of [root, config.evidenceRoot]) {
    const stat = await fs.statfs(target, {bigint: true});
    const availableBytes = BigInt(stat.bavail) * BigInt(stat.bsize);
    check(availableBytes >= FLOOR, '20 GiB free-space floor not met');
    storage.push({scope: target === root ? 'repository' : 'evidence', availableBytes: availableBytes.toString()});
  }
  const adb = await fs.lstat(config.adbPath);
  check(adb.isFile() && !adb.isSymbolicLink() && (adb.mode & 0o111) !== 0 && await fs.realpath(config.adbPath) === config.adbPath,
    'ADB executable is not canonical');
  const nodePath = await fs.realpath(process.execPath);
  const tools = {adb: await verifyFile(config.adbPath, config.adbIdentity),
    node: await verifyFile(nodePath, config.nodeIdentity)};
  const manifestPath = await canonicalFile(root, config.artifactManifest.path, fs);
  const manifest = await readPinnedJson(manifestPath, config.artifactManifest, fs, verifyFile);
  check(manifest.schemaVersion === 1 && manifest.claim === 'LOCAL_ARTIFACT_IDENTITY_ONLY' &&
    manifest.releaseAcceptance === false && plain(manifest.artifacts), 'invalid artifact registration');
  const artifacts = await verifyArtifacts(root, manifest.artifacts);
  check(isDeepStrictEqual(artifacts, manifest.verified), 'registered artifact verification differs');
  const inventoryEntry = manifest.artifacts.collectorManifest;
  const inventoryPath = await canonicalFile(root, inventoryEntry.path, fs);
  const inventory = await readPinnedJson(inventoryPath, inventoryEntry, fs, verifyFile);
  check(inventory.schemaVersion === 1 && Array.isArray(inventory.sources) && inventory.sources.length > 0 &&
    inventory.sources.length <= 256, 'invalid registered source inventory');
  const sources = new Map();
  for (const source of inventory.sources) {
    check(identity(source) && typeof source.path === 'string' && !sources.has(source.path), 'invalid or duplicate source identity');
    const file = await canonicalFile(root, source.path, fs);
    check(path.relative(root, file) === source.path, 'noncanonical source inventory path');
    const actual = await verifyFile(file, source);
    sources.set(source.path, actual);
  }
  check(requiredRuntimeSources(root).every(file => sources.has(file)), 'runtime dependency missing from frozen source inventory');
  const bindings = {packageSha256: artifacts.npm.sha256, hostSha256: artifacts.hostApk.sha256,
    collectorSha256: artifacts.collectorManifest.sha256,
    protocolSha256: sources.get('scripts/repository/android/retained-memory-protocol.mjs').sha256,
    deviceScopeSha256: computeDeviceScopeSha256(config.policy,
      sources.get(path.relative(root, path.join(directory, 'process-scope.mjs'))).sha256)};
  check(isDeepStrictEqual(bindings, config.registration.bindings), 'configured bindings differ from verified bytes');
  return {bindings, artifacts, tools, storage, sourceCount: sources.size,
    manifestSha256: config.artifactManifest.sha256, claim: 'LOCAL_REGISTERED_IDENTITY_ONLY', releaseAcceptance: false};
}

function execute(file, args, options) {
  return new Promise((resolve, reject) => execFile(file, args, options, (error, stdout) => {
    if (!error) {resolve(stdout); return;}
    const safe = new Error('bounded identity command failed');
    if (typeof stdout === 'string' && Buffer.byteLength(stdout) <= options.maxBuffer) safe.stdout = stdout;
    reject(safe);
  }));
}
function bounds(context, timeout, now) {
  context.signal.throwIfAborted();
  const remaining = context.deadlineAtMs - now();
  check(Number.isFinite(remaining) && remaining > 0, 'identity deadline exceeded');
  return {timeout: Math.max(1, Math.min(timeout, Math.floor(remaining))), maxBuffer: 65536,
    signal: context.signal, shell: false, encoding: 'utf8', killSignal: 'SIGKILL'};
}

// This server inspector deliberately reuses the established guard's identity
// comparison while replacing its exec implementation with signal-bound calls.
async function inspectOwnedServer({config, context, run, now}) {
  async function command(file, args) {
    try {
      const raw = await run(file, args, bounds(context, 5000, now));
      context.signal.throwIfAborted();
      check(typeof raw === 'string' && Buffer.byteLength(raw) <= 65536, 'invalid server output');
      return raw;
    } catch {throw new Error('registered server inspection failed');}
  }
  const raw = await command('/usr/sbin/lsof', ['-nP', `-iTCP:${config.port}`, '-sTCP:LISTEN', '-Fpcun']);
  const records = []; let current;
  for (const line of raw.split('\n')) {
    if (line.startsWith('p')) {current = {pid: Number(line.slice(1)), addresses: []}; records.push(current);}
    else if (current && line.startsWith('c')) current.command = line.slice(1);
    else if (current && line.startsWith('u')) current.uid = Number(line.slice(1));
    else if (current && line.startsWith('n')) current.addresses.push(line.slice(1));
  }
  check(records.length === 1 && records[0].command === 'adb' && records[0].uid === process.getuid() &&
    records[0].pid === config.server.pid && records[0].addresses.length > 0 &&
    records[0].addresses.every(address => ['127.0.0.1:' + config.port, '[::1]:' + config.port].includes(address)),
    'registered server is not a unique current-user loopback listener');
  const start = await command('/bin/ps', ['-p', String(config.server.pid), '-o', 'lstart=']);
  const executable = await command('/usr/sbin/lsof', ['-a', '-p', String(config.server.pid), '-d', 'txt', '-Fn']);
  return {...records[0], start: start.trim(), executablePaths: executable.split('\n').filter(line => line.startsWith('n')).map(line => line.slice(1))};
}

// The only Android operations here read the fixed package's single installed
// base APK. Paths are bound from pm path, canonicalized, and checked before/after
// hashing. There is no general command interface or installation path.
export async function verifyInstalledIdentity({config, expected, context, guard, run = execute,
  now = () => Math.floor(performance.now())}) {
  let sequence = 0;
  async function command(args) {
    context.signal.throwIfAborted();
    await guard();
    let raw, commandSucceeded = false, postGuardSucceeded = false;
    try {
      raw = await run(config.adbPath, ['-P', String(config.port), '-s', config.serial, ...args], bounds(context, 15000, now));
      commandSucceeded = typeof raw === 'string' && Buffer.byteLength(raw) <= 65536;
    } catch (error) {
      if (typeof error?.stdout === 'string' && Buffer.byteLength(error.stdout) <= 65536) raw = error.stdout;
    }
    try { await guard(); postGuardSucceeded = true; } catch {}
    if (typeof raw === 'string' && Buffer.byteLength(raw) <= 65536)
      await context.persist('installed-observation-' + String(++sequence).padStart(2, '0'), {args, raw, commandSucceeded, postGuardSucceeded});
    check(commandSucceeded && postGuardSucceeded, 'installed APK identity command failed');
    context.signal.throwIfAborted();
    return raw;
  }
  const basePath = parseInstalledBaseApk(await command(['shell', 'pm', 'path', PACKAGE]));
  check(path.posix.normalize(basePath) === basePath, 'noncanonical installed APK path');
  check((await command(['shell', 'readlink', '-f', basePath])).trim() === basePath, 'installed APK resolves elsewhere');
  const sizeBefore = (await command(['shell', 'stat', '-c', '%s', basePath])).trim();
  check(/^[1-9][0-9]*$/u.test(sizeBefore) && Number.isSafeInteger(Number(sizeBefore)) && Number(sizeBefore) === expected.bytes,
    'installed APK size differs');
  const hashRaw = (await command(['shell', 'sha256sum', basePath])).trim();
  const match = /^([0-9a-f]{64})[ \t]+\*?(\/[^\r\n]+)$/u.exec(hashRaw);
  check(match && match[2] === basePath && match[1] === expected.sha256, 'installed APK hash differs');
  check((await command(['shell', 'stat', '-c', '%s', basePath])).trim() === sizeBefore, 'installed APK size changed');
  check(parseInstalledBaseApk(await command(['shell', 'pm', 'path', PACKAGE])) === basePath, 'installed APK package path changed');
  check((await command(['shell', 'readlink', '-f', basePath])).trim() === basePath, 'installed APK canonical identity changed');
  return {installedApkSha256: match[1], installedApkBytes: Number(sizeBefore), baseApkPath: basePath,
    claim: 'POINT_IN_TIME_INSTALLED_APK_IDENTITY_ONLY', releaseAcceptance: false};
}

export async function runConfigured(input, {validateOnly = false, verifyLocal = verifyLocalRegistration,
  run = execute, makeHooks = createLiveHooks, makeRunner = createRetainedOrchestrator,
  now = () => Math.floor(performance.now())} = {}) {
  const config = validateRunConfig(input);
  const initialIdentity = await verifyLocal(config);
  check(isDeepStrictEqual(initialIdentity.bindings, config.registration.bindings), 'initial identity did not verify registered bindings');
  if (validateOnly) return {status: 'validated-local-only', deviceChecked: false, releaseAcceptance: false};
  let activeContext;
  const serverGuard = createServerGuard({port: config.port, expectedPid: config.server.pid,
    expectedStart: config.server.start, adbPath: config.adbPath,
    inspect: () => {check(activeContext, 'no active registered attempt'); return inspectOwnedServer({config, context: activeContext, run, now});}});
  const liveHooks = makeHooks({adbPath: config.adbPath, serial: config.serial, port: config.port,
    serverGuard, policy: config.policy, bindings: config.registration.bindings,
    verifyIdentity: async context => {
      context.signal.throwIfAborted();
      const local = await verifyLocal(config);
      await context.persist('local-registered-identity', local);
      context.signal.throwIfAborted();
      const installed = await verifyInstalledIdentity({config, expected: local.artifacts.hostApk,
        context, guard: serverGuard, run, now});
      return {...local, ...installed, verified: true};
    }});
  const hooks = {async preflight(context) {activeContext = context; return liveHooks.preflight(context);},
    launch: context => liveHooks.launch(context), createClient: context => liveHooks.createClient(context)};
  return makeRunner({registration: {...config.registration, devicePolicy: config.policy,
    privateConfigSha256: digest(JSON.stringify(canonicalJson(config)) + '\n')},
  root: config.evidenceRoot, hooks, now}).execute();
}

export function parseCliArguments(argv, environment = process.env) {
  let configPath = environment.NFV_RETAINED_CONFIG, validateOnly = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--validate-only' && !validateOnly) validateOnly = true;
    else if (argv[i] === '--config' && i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
      check(!argv.slice(0, i).includes('--config'), 'duplicate config argument'); configPath = argv[++i];
    } else throw new Error('expected --config PATH and optional --validate-only');
  }
  check(absolute(configPath), 'explicit absolute config path required');
  return {configPath, validateOnly};
}

// Importing this module does not inspect a server, select a device or write any
// evidence. CLI errors and summaries never expose transport IDs or raw commands.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = parseCliArguments(process.argv.slice(2));
    const result = await runConfigured(await readPrivateConfig(args.configPath), {validateOnly: args.validateOnly});
    process.stdout.write(JSON.stringify({status: result.status, attempts: result.attempts?.length ?? 0,
      ...(result.status === 'validated-local-only' ? {deviceChecked: false} : {}), releaseAcceptance: false}) + '\n');
    process.exitCode = result.status === 'failed' ? 1 : 0;
  } catch {
    process.stderr.write('Retained-memory runner failed closed; inspect private configuration or retained evidence.\n');
    process.exitCode = 1;
  }
}
