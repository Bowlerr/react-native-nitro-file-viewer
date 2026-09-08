import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {validateRunConfig, requiredRuntimeSources, computeDeviceScopeSha256, verifyLocalRegistration,
  verifyInstalledIdentity, runConfigured, parseCliArguments, readPrivateConfig} from '../scripts/repository/android/retained-memory/run-cli.mjs';
import {RETAINED_FIXTURES} from '../scripts/repository/android/retained-memory/orchestration.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const hash = value => createHash('sha256').update(value).digest('hex');
const id = {sha256: 'a'.repeat(64), bytes: 123};
const basePath = '/data/app/~~synthetic/package-example/base.apk';
function config() {
  const policy = {model: 'Pixel 7a', sdk: 36, expectedFingerprint: 'synthetic/fingerprint', minimumBatteryPercent: 50,
    maximumBatteryTemperatureTenthsC: 350, maximumThermalStatus: 0, minimumUptimeSeconds: 300};
  return {schemaVersion: 1, repositoryRoot: root, evidenceRoot: root + '/.artifacts/synthetic-cli-evidence',
    adbPath: '/synthetic/adb', adbIdentity: {...id}, nodeIdentity: {...id},
    serial: 'synthetic-private', port: 5038, server: {pid: 10, start: 'synthetic-start'}, policy,
    artifactManifest: {path: '.artifacts/synthetic-registration.json', ...id},
    registration: {groupId: 'synthetic_cli', fixtureOrder: [...RETAINED_FIXTURES], maxDurationMs: 10_000, attemptTimeoutMs: 1000,
      bindings: {packageSha256: id.sha256, hostSha256: id.sha256, protocolSha256: id.sha256,
        collectorSha256: id.sha256, deviceScopeSha256: computeDeviceScopeSha256(policy, id.sha256)}}};
}

function localFixture() {
  const c = config();
  const sources = requiredRuntimeSources(root).map(sourcePath => ({path: sourcePath, ...id}));
  const inventoryBytes = Buffer.from(JSON.stringify({schemaVersion: 1, sources}) + '\n');
  const inventoryIdentity = {path: '.artifacts/synthetic-collector.json', bytes: inventoryBytes.length, sha256: hash(inventoryBytes)};
  const artifacts = Object.fromEntries(['npm', 'sbom', 'libreofficeAar', 'pdfiumAar', 'hostApk', 'fixtureManifest']
    .map(name => [name, {path: '.artifacts/synthetic-' + name, ...id}]));
  artifacts.collectorManifest = inventoryIdentity;
  const verified = Object.fromEntries(Object.entries(artifacts).map(([name, value]) => [name, {sha256: value.sha256, bytes: value.bytes}]));
  const manifestBytes = Buffer.from(JSON.stringify({schemaVersion: 1, artifacts, verified,
    claim: 'LOCAL_ARTIFACT_IDENTITY_ONLY', releaseAcceptance: false}));
  c.artifactManifest = {...c.artifactManifest, sha256: hash(manifestBytes), bytes: manifestBytes.length};
  c.registration.bindings.collectorSha256 = inventoryIdentity.sha256;
  const files = new Map([[path.join(root, c.artifactManifest.path), manifestBytes],
    [path.join(root, inventoryIdentity.path), inventoryBytes]]);
  const calls = [];
  const fs = {
    async realpath(file) {return file;},
    async lstat(file) {return {isDirectory: () => [root, c.evidenceRoot].includes(file),
      isFile: () => ![root, c.evidenceRoot].includes(file), isSymbolicLink: () => false, mode: 0o700};},
    async statfs() {return {bavail: 30n * 1024n ** 3n, bsize: 1n};},
    async readFile(file) {assert.ok(files.has(file)); return files.get(file);},
  };
  return {c, fs, files, sources, artifacts, verified, calls, deps: {fs,
    async verifyFile(file, expected) {calls.push(file); return {sha256: expected.sha256, bytes: expected.bytes};},
    async verifyArtifacts(receivedRoot, received) {assert.equal(receivedRoot, root); assert.deepEqual(received, artifacts); return verified;}}};
}

test('CLI requires an explicit private config path; validate-only never supplies a device default', () => {
  assert.throws(() => parseCliArguments([], {}));
  assert.throws(() => parseCliArguments(['--config', 'relative'], {}));
  assert.throws(() => parseCliArguments(['--config', '/first', '--config', '/second'], {}));
  assert.throws(() => parseCliArguments(['--install'], {}));
  assert.deepEqual(parseCliArguments(['--validate-only'], {NFV_RETAINED_CONFIG: '/private/config.json'}),
    {configPath: '/private/config.json', validateOnly: true});
});

for (const [name, mutate] of [
  ['missing explicit serial', c => {delete c.serial;}],
  ['unsafe serial', c => {c.serial = 'private;mutation';}],
  ['default-server port', c => {c.port = 0;}],
  ['missing server generation', c => {delete c.server.start;}],
  ['unregistered tool', c => {delete c.nodeIdentity;}],
  ['unregistered manifest', c => {delete c.artifactManifest.sha256;}],
  ['public evidence destination', c => {c.evidenceRoot = root + '/dist';}],
  ['unbounded attempt', c => {c.registration.attemptTimeoutMs = Infinity;}],
  ['foreign policy', c => {c.policy.model = 'foreign';}],
]) test('configuration rejects ' + name + ' without external work', () => {
  const c = config(); mutate(c); assert.throws(() => validateRunConfig(c));
});

test('private config reader rejects broad permissions before reading its contents', async () => {
  let read = false;
  await assert.rejects(readPrivateConfig('/private/config.json', {
    async lstat() {return {isFile: () => true, isSymbolicLink: () => false, size: 10, uid: process.getuid(), mode: 0o644};},
    async readFile() {read = true;}, async realpath(file) {return file;},
  }), /private current-user/);
  assert.equal(read, false);
});

test('fixed source inventory contains CLI and complete runtime imports, with policy-sensitive device scope', () => {
  const sources = requiredRuntimeSources(root);
  for (const suffix of ['run-cli.mjs', 'orchestration.mjs', 'live-hooks.mjs', 'installed-apk.mjs', 'retained-memory-protocol.mjs'])
    assert.ok(sources.some(source => source.endsWith(suffix)));
  assert.notEqual(computeDeviceScopeSha256(config().policy, id.sha256),
    computeDeviceScopeSha256({...config().policy, minimumBatteryPercent: 51}, id.sha256));
});

test('local verification checks pinned JSON bytes, each source/tool and actual artifact bindings', async () => {
  const f = localFixture();
  const result = await verifyLocalRegistration(validateRunConfig(f.c), f.deps);
  assert.deepEqual(result.bindings, f.c.registration.bindings);
  assert.equal(result.sourceCount, f.sources.length);
  assert.ok(f.calls.includes('/synthetic/adb'));
  assert.ok(f.calls.includes(process.execPath));
  assert.equal(result.storage.length, 2);
});

test('20GiB floor fails before hashing, commands or evidence writes', async () => {
  const f = localFixture();
  f.fs.statfs = async () => ({bavail: 20n * 1024n ** 3n - 1n, bsize: 1n});
  await assert.rejects(verifyLocalRegistration(f.c, f.deps), /20 GiB/);
  assert.equal(f.calls.length, 0);
});

test('changed pinned manifest bytes are rejected even if an injected hash adapter echoes identities', async () => {
  const f = localFixture();
  f.files.set(path.join(root, f.c.artifactManifest.path), Buffer.from('{}'));
  await assert.rejects(verifyLocalRegistration(f.c, f.deps), /changed before read/);
});

test('configured bindings cannot merely echo a different artifact identity', async () => {
  const f = localFixture();
  f.c.registration.bindings.hostSha256 = 'b'.repeat(64);
  await assert.rejects(verifyLocalRegistration(f.c, f.deps), /differ from verified bytes/);
});

test('source verification fails closed on changed runtime bytes', async () => {
  const f = localFixture(), verify = f.deps.verifyFile;
  f.deps.verifyFile = async (file, expected) => {
    if (file.endsWith('/run-cli.mjs')) throw Error('synthetic changed CLI');
    return verify(file, expected);
  };
  await assert.rejects(verifyLocalRegistration(f.c, f.deps), /changed CLI/);
});

function installedFixture() {
  const c = config(), records = [], calls = [];
  const controller = new AbortController();
  const context = {signal: controller.signal, deadlineAtMs: 1000,
    async persist(name, value) {records.push({name, value});}};
  let guards = 0;
  const run = async (file, args, options) => {
    calls.push(args);
    assert.equal(file, c.adbPath);
    assert.deepEqual(args.slice(0, 4), ['-P', String(c.port), '-s', c.serial]);
    assert.equal(options.signal, controller.signal);
    assert.equal(options.shell, false);
    assert.equal(options.killSignal, 'SIGKILL');
    assert.ok(options.timeout > 0 && options.timeout <= 1000);
    const command = args.slice(4);
    if (command[1] === 'pm') return 'package:' + basePath + '\n';
    if (command[1] === 'readlink') return basePath + '\n';
    if (command[1] === 'stat') return '123\n';
    if (command[1] === 'sha256sum') return id.sha256 + '  ' + basePath + '\n';
    throw Error('unexpected synthetic command');
  };
  return {c, records, calls, controller, options: {config: c, expected: id, context,
    guard: async () => {guards++;}, run, now: () => 0}, guards: () => guards};
}

test('installed APK identity uses only seven fixed-package readonly commands and retains raw identity', async () => {
  const f = installedFixture();
  const result = await verifyInstalledIdentity(f.options);
  assert.equal(result.installedApkSha256, id.sha256);
  assert.equal(f.calls.length, 7);
  assert.equal(f.guards(), 14);
  assert.equal(f.records.length, 7);
  assert.ok(f.records.every(record => !JSON.stringify(record).includes(f.c.serial)));
  assert.equal(result.releaseAcceptance, false);
});

for (const [name, response] of [
  ['split APKs', command => command[1] === 'pm' ? 'package:' + basePath + '\npackage:/data/app/other/base.apk\n' : undefined],
  ['foreign canonical path', command => command[1] === 'readlink' ? '/data/app/other/base.apk\n' : undefined],
  ['wrong size', command => command[1] === 'stat' ? '124\n' : undefined],
  ['wrong hash', command => command[1] === 'sha256sum' ? 'b'.repeat(64) + '  ' + basePath + '\n' : undefined],
]) test('installed identity retains observations and stops on ' + name, async () => {
  const f = installedFixture(), run = f.options.run;
  f.options.run = (file, args, options) => response(args.slice(4)) ?? run(file, args, options);
  await assert.rejects(verifyInstalledIdentity(f.options));
  assert.ok(f.records.length > 0);
  assert.ok(f.records.length < 7);
});

test('installed identity honors pre-aborted signal without a command or guard', async () => {
  const f = installedFixture(); f.controller.abort();
  await assert.rejects(verifyInstalledIdentity(f.options));
  assert.equal(f.calls.length, 0);
  assert.equal(f.guards(), 0);
});

test('identity command errors retain bounded stdout but never reconstructed private errors', async () => {
  const f = installedFixture();
  f.options.run = async () => {const error = Error('private-serial-secret command details'); error.stdout = 'partial identity'; throw error;};
  await assert.rejects(verifyInstalledIdentity(f.options), error => !error.message.includes('private-serial-secret'));
  assert.equal(f.records[0].value.raw, 'partial identity');
  assert.equal(f.records[0].value.commandSucceeded, false);
});

test('validate-only performs local verification but cannot instantiate live hooks or run commands', async () => {
  const c = config(); let local = 0;
  const result = await runConfigured(c, {validateOnly: true,
    verifyLocal: async () => {local++; return {bindings: c.registration.bindings};},
    run: () => {throw Error('must not execute');}, makeHooks: () => {throw Error('must not instantiate live hooks');},
    makeRunner: () => {throw Error('must not create evidence');}});
  assert.equal(local, 1);
  assert.equal(result.status, 'validated-local-only');
  assert.equal(result.deviceChecked, false);
});

test('run wiring preregisters device policy/config hash and rechecks artifact/storage identity before each launch', async () => {
  const c = config(), records = [];
  let identityCalls = 0, passedRegistration;
  const run = async (file, args, options) => {
    assert.ok(options.signal);
    if (file === '/usr/sbin/lsof' && args[0] === '-nP') return `p10\ncadb\nu${process.getuid()}\nn127.0.0.1:5038\n`;
    if (file === '/bin/ps') return 'synthetic-start\n';
    if (file === '/usr/sbin/lsof') return 'n/synthetic/adb\n';
    const command = args.slice(4);
    if (command[1] === 'pm') return 'package:' + basePath + '\n';
    if (command[1] === 'readlink') return basePath + '\n';
    if (command[1] === 'stat') return '123\n';
    if (command[1] === 'sha256sum') return id.sha256 + '  ' + basePath + '\n';
    throw Error('unexpected command');
  };
  const result = await runConfigured(c, {now: () => 0, run,
    verifyLocal: async () => {identityCalls++; return {bindings: c.registration.bindings, artifacts: {hostApk: id}};},
    makeHooks: ({verifyIdentity, serverGuard}) => ({
      async preflight(context) {await serverGuard(); return verifyIdentity(context);},
      async launch() {throw Error('fake harness does not launch');}, createClient() {throw Error('not reached');},
    }),
    makeRunner: ({registration, hooks}) => ({async execute() {
      passedRegistration = registration;
      for (let i = 0; i < 2; i++) {
        const controller = new AbortController();
        const result = await hooks.preflight({attempt: {runId: 'synthetic_' + i}, signal: controller.signal,
          deadlineAtMs: 1000, async persist(name, value) {records.push({name, value});}});
        assert.equal(result.verified, true);
        controller.abort();
      }
      return {status: 'synthetic-composition-only'};
    }}),
  });
  assert.equal(result.status, 'synthetic-composition-only');
  assert.equal(identityCalls, 3);
  assert.deepEqual(passedRegistration.devicePolicy, c.policy);
  assert.match(passedRegistration.privateConfigSha256, /^[a-f0-9]{64}$/u);
  assert.equal(records.filter(record => record.name === 'local-registered-identity').length, 2);
});
