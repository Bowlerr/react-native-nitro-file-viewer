import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { ROOT, WORK, SOURCE, BUILD, BUILDER, SELF, LIMITS, floorReason, profile,
  validateGrant, validateSourceMetadata, registrationSpec, invocation, runRegisteredBuild, limitsForMode }
  from '../.artifacts/ios-simulator-native-20261015-next/controls/simulator-admission.mjs';
import { APPLE_TEMP_POLICY } from '../.artifacts/ios-device-native-20261007-w/assembly-controls-20261013/entry.mjs';

const builder = fs.readFileSync(BUILDER, 'utf8');
const block = builder.slice(builder.indexOf('# NFV_SIMULATOR_POLICY_BEGIN'), builder.indexOf('# NFV_SIMULATOR_POLICY_END'));
const bash = (env = {}, action = 'nfv_simulator_validate_policy', values = {}) => spawnSync('/bin/bash', ['-euo', 'pipefail', '-c',
  `jobs=${values.jobs ?? 4};minimum_free_gib=${values.floor ?? 20};safety_reserve_gib=${values.reserve ?? 8};
   checkout_dir='/synthetic/source with spaces';build_dir='/synthetic/build with spaces';
   if [[ "\${SYNTHETIC_CONTEXT:-}" == yes ]]; then
     export NFV_SIMULATOR_OWNED_ROOT_PID=$$ NFV_SIMULATOR_VERIFIED_SOURCE_ROOT="$checkout_dir" NFV_SIMULATOR_EXPECTED_BUILD_ROOT="$build_dir";
   fi
   ${block}
   ${action}`], { env: { PATH: '/usr/bin:/bin', LC_ALL: 'C', ...env }, encoding: 'utf8', timeout: 3000, maxBuffer: 8192 });
const observed = { NITRO_FILE_VIEWER_SIMULATOR_RESOURCE_POLICY: 'observed-both-10gib-v1',
  NITRO_FILE_VIEWER_SIMULATOR_SOURCE_MODE: 'verify-only', NITRO_FILE_VIEWER_STORAGE_POLICY: 'observed-10gib-v1',
  NFV_SIMULATOR_GUARD_PROTOCOL: 'owned-observed-both-v1', SYNTHETIC_CONTEXT: 'yes',
  NFV_SSD_GUARD_REGISTRATION_HOOK: '/synthetic/closed-hook', NFV_NATIVE_REGISTRATION_INTENT: '/synthetic/intent.json' };
const capacity = { externalFree: 30 * 1024 ** 3, internalFree: 30 * 1024 ** 3, externalDevice: 42, internalDevice: 43 };
const now = Date.parse('2026-10-15T12:00:00Z');
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
function fixture() {
  const pin = { path: SELF, bytes: 1, sha256: 'a'.repeat(64) };
  const g = { kind: 'NFV_IOS_SIMULATOR_BUILD_ADMISSION', buildMode: 'fresh-v1', executionApproved: true,
    ownerThreadId: '019feb2e-7da2-7682-a58c-b11bd3af02af', coordinatorThreadId: '01a1082e-bdd4-74f0-9bd5-6c6cdf9bba39',
    issuedAtUtc: new Date(now).toISOString(), expiresAtUtc: new Date(now + 120000).toISOString(), leaseId: 'simulator-synthetic-only',
    maximumInvocations: 1, exclusiveHeavySlot: true, exclusiveIsolatedSourceAndBuild: true,
    entrypointPin: structuredClone(pin), limits: limitsForMode({ buildMode: 'fresh-v1' }), sourceRoot: SOURCE, buildRoot: BUILD,
    builderPin: { path: BUILDER }, policy: 'observed-both-10gib-v1', sourceMode: 'verify-only', jobs: 4,
    logPath: WORK + '/logs/simulator-synthetic-only.log', proofPath: WORK + '/proof/simulator-synthetic-only.json',
    simulatorSpecificApprovalPin: { path: ROOT + '/.artifacts/team-coordination-20261004/coordinator/new-simulator-synthetic.json', sha256: 'b'.repeat(64) },
    expectedOwnerUid: 502, appleTemporaryPolicy: structuredClone(APPLE_TEMP_POLICY), actualCapacity: structuredClone(capacity) };
  for (const k of ['networkAllowed', 'acceptedDeviceSourceWritesAllowed', 'retainedEngineCacheWritesAllowed', 'sourceConstructionAllowed',
    'devicesAllowed', 'vmAllowed', 'packagingAllowed', 'publicationAllowed', 'automaticFollowOnAllowed']) g[k] = false;
  g.sandboxProfileSha256 = sha(profile(g));
  const meta = p => ({ path: p, realpath: p, uid: 502, isDirectory: true, isSymbolicLink: false });
  const spec = registrationSpec(g);
  const context = { pinsAndOneUseMarkerVerifiedByBoundedCaller: true, selfPin: pin,
    sourceAcceptance: { sourceRoot: SOURCE, actualTree: '41a00d289b3ec2546867b3bda027eb140654ca9c',
      engineRevision: '4fc9205507bc015076ef729ea33bde5fefff8c22', acceptedByCoordinator: true, nativeArtifactAccepted: false },
    metadata: { source: meta(SOURCE), engine: meta(SOURCE + '/engine'), buildParent: meta(WORK), buildAbsent: true, registrationAbsent: true },
    registration: { path: spec.intentPath, intent: { buildDir: BUILD, payloads: spec.payloads, groups: spec.dir + '/groups', token: 'synthetic-not-authority' } } };
  return { g, context };
}
function goodTerminal() {
  return { childPid: 900, ownedPgid: 900, outerExitCode: 0, childExitCode: 0, childSignal: null, stopReason: null, schedulingHold: false,
    exitObserved: true, closeObserved: true, quiescence: 'ABSENT', groupAbsenceLatched: true, signalAuthorityRevoked: true,
    unresolvedReadOperations: [], unresolvedWriteOperations: [], logWriter: { ioDrainState: 'DRAINED', descriptorClosed: true,
      acceptedBytes: 10, acknowledgedBytes: 10, unacknowledgedBytes: 0, pendingChunks: 0, queuedBytes: 0,
      failed: false, failureCount: 0, writeTimeouts: 0, lateFatalErrors: 0, outstandingOperations: [] } };
}
async function synthetic(f = fixture(), change = {}) {
  let samples = 0, runs = 0, finishMonitors = 0;
  const registry = { records: [{ absenceLatched: false }, { absenceLatched: false }], failure: null, stopReason: null,
    stop(reason) { this.stopReason ??= reason; }, async pulse() {}, async finish(monitor) {
      finishMonitors++; const reason = await monitor(); if (reason) this.stop(reason);
      const records = [{ phase: 0, absenceLatched: true, signalAuthorityRevoked: true }, { phase: 1, absenceLatched: true, signalAuthorityRevoked: true }];
      return { allAbsent: true, records, failure: null, stopReason: this.stopReason, processQueryFailure: null, unresolvedIO: [],
        ioSettlement: { pendingOperations: [], failedOrTimedOutOperations: [] }, unknownOrSurvivingGroups: [], ...change.nested };
    } };
  const result = await runRegisteredBuild(f.g, f.context, { now: change.now ?? (() => now), createRegistry: (_i, root) => { registry.root = root; return registry; },
    sample: async () => { samples++; return change.sample ? change.sample(samples) : structuredClone(capacity); },
    runOwned: async (argv, options) => {
      runs++; assert.equal(argv[0], '/usr/bin/sandbox-exec'); assert.equal(options.cwd, BUILD);
      assert.equal(options.env.NFV_NATIVE_REGISTRATION_INTENT, registrationSpec(f.g).intentPath);
      assert.equal(options.env.NITRO_FILE_VIEWER_STORAGE_POLICY, 'observed-10gib-v1');
      options.onOwnedGroup(900); assert.equal(registry.root(), 900);
      assert.equal(options.continueFloorMonitoring(), true); const reason = await options.check();
      options.onChildExit(0, null);
      if (reason) return { ...goodTerminal(), outerExitCode: 75, childExitCode: null, childSignal: 'SIGTERM', stopReason: reason };
      return { ...goodTerminal(), ...change.terminal };
    } });
  return { result, samples, runs, finishMonitors, registry };
}

test('changed Simulator builder parses under system Bash without executing its body', () => {
  execFileSync('/bin/bash', ['-n', BUILDER], { timeout: 3000, maxBuffer: 8192 }); assert.ok(block.startsWith('# NFV_SIMULATOR_POLICY_BEGIN'));
});
test('legacy20+8 remains valid and explicit observed10+0 needs the complete new guarded source context', () => {
  assert.equal(bash().status, 0); assert.notEqual(bash({}, undefined, { floor: 10, reserve: 0 }).status, 0);
  for (const values of [{ floor: 19 }, { reserve: 7 }, { jobs: 5 }]) assert.notEqual(bash({}, undefined, values).status, 0);
  assert.equal(bash(observed, undefined, { floor: 10, reserve: 0 }).status, 0);
  for (const key of Object.keys(observed)) { const env = { ...observed }; delete env[key]; assert.notEqual(bash(env, undefined, { floor: 10, reserve: 0 }).status, 0, key); }
  for (const env of [{ ...observed, NITRO_FILE_VIEWER_SIMULATOR_RESOURCE_POLICY: 'other' },
    { ...observed, NITRO_FILE_VIEWER_SIMULATOR_SOURCE_MODE: 'apply' }]) assert.notEqual(bash(env, undefined, { floor: 10, reserve: 0 }).status, 0);
});
test('new observed final floor rejects equality and unknown while legacy equality remains unchanged', () => {
  const floor = 10 * 1024 * 1024;
  for (const [n, pass] of [[floor - 1, false], [floor, false], [floor + 1, true], ['unknown', false]]) {
    assert.equal(bash(observed, 'nfv_simulator_validate_policy; nfv_simulator_final_floor_allows ' + n, { floor: 10, reserve: 0 }).status === 0, pass);
  }
  assert.equal(bash({}, 'nfv_simulator_final_floor_allows ' + 20 * 1024 * 1024).status, 0);
});
test('verify-only source helper routing quotes paths and preserves default apply routing', () => {
  const b = block.replaceAll('"$script_dir/apply-security-patches.sh"', 'security_fixture').replaceAll('"$script_dir/apply-ios-compatibility-patches.sh"', 'compat_fixture')
    .replaceAll('node "$repository_root/tools/libreoffice/ios-simulator-build-path-map.mjs"', 'path_map_fixture');
  const script = `set -euo pipefail; checkout_dir='/synthetic/source with spaces';
    security_fixture(){ printf 'security'; printf '<%s>' "$@"; printf '\\n'; }
    compat_fixture(){ printf 'compat'; printf '<%s>' "$@"; printf '\\n'; }
    path_map_fixture(){ printf 'map'; printf '<%s>' "$@"; printf '\\n'; }
    ${b}
    nfv_simulator_source_policy`;
  const run = env => execFileSync('/bin/bash', ['-c', script], { env: { PATH: '/usr/bin:/bin', ...env }, timeout: 3000, encoding: 'utf8' });
  assert.match(run(observed), /security<--verify-only><\/synthetic\/source with spaces><ios-arm64>/);
  assert.match(run({}), /security<\/synthetic\/source with spaces>/);
  assert.match(run(observed), /map<--verify-only><\/synthetic\/source with spaces>/);
  assert.match(run({}), /map<--apply><\/synthetic\/source with spaces>/);
  assert.doesNotMatch(run({}), /--verify-only/);
});
test('existing nested SSD guard calls remain and new invocation binds registration and separate cwd', () => {
  // The graph-input-v1 phase guards its own gbuildtojson make and exits; the build phase keeps its two calls.
  const guardCalls = text => (text.match(/bash "\$script_dir\/run-with-ssd-floor\.sh"/g) ?? []).length;
  const graphPhase = builder.indexOf('if [[ "$producer_phase" == graph-input-v1 ]]; then');
  const buildPhase = builder.indexOf('\n  exit 0\nfi\n', graphPhase);
  assert.ok(graphPhase > 0 && buildPhase > graphPhase);
  assert.equal(guardCalls(builder.slice(graphPhase, buildPhase)), 1);
  assert.equal(guardCalls(builder), 3);
  assert.equal(guardCalls(builder.slice(buildPhase)), 2);
  assert.equal(builder.includes('nfv_simulator_run_phase'), false);
  const { g, context } = fixture(), call = invocation(g, context.registration);
  assert.equal(call.cwd, BUILD); assert.equal(call.env.NFV_SSD_GUARD_REGISTRATION_HOOK.endsWith('/register-group.mjs'), true);
  assert.deepEqual(registrationSpec(g).payloads, [[SOURCE + '/engine/autogen.sh'], ['make', '-j', '4', '-l', '4',
    "gb_MKTEMP=/usr/bin/mktemp '" + BUILD + "/tmp/gbuild.XXXXXXXXXX'"]]);
  assert.throws(() => invocation(g, { ...context.registration, path: '/unowned/intent.json' }), /registration intent/);
});
test('new both-volume integration rejects below and equal floors, missing fields and identity drift', () => {
  assert.equal(floorReason(capacity, capacity), null);
  for (const key of ['externalFree', 'internalFree']) {
    for (const n of [10737418239, 10737418240]) assert.ok(floorReason({ ...capacity, [key]: n }, capacity));
    assert.equal(floorReason({ ...capacity, [key]: 10737418241 }, capacity), null);
  }
  assert.throws(() => floorReason({ externalFree: 100 }, capacity), /unknown actual/);
  assert.throws(() => floorReason({ ...capacity, internalDevice: 999 }, capacity), /identity drift/);
});
test('unsafe protected-source aliases, metadata and changed admission are rejected before any actual-tool integration', async () => {
  const edits = [f => { f.g.sourceRoot = ROOT + '/.artifacts/ios-current-source-20261007-w/source'; },
    f => { f.g.sourceRoot += '/../source'; }, f => { f.g.buildRoot = SOURCE + '/build'; },
    f => { f.context.metadata.source.isSymbolicLink = true; }, f => { f.context.metadata.source.uid = 1; },
    f => { f.context.metadata.engine.realpath = '/protected'; }, f => { f.context.metadata.buildAbsent = false; },
    f => { f.context.sourceAcceptance.actualTree = 'HEAD-only'; }, f => { f.g.expiresAtUtc = f.g.issuedAtUtc; },
    f => { f.g.networkAllowed = true; }, f => { f.g.limits.extraReserveBytes = 1; },
    f => { f.context.pinsAndOneUseMarkerVerifiedByBoundedCaller = false; }];
  for (const change of edits) { const f = fixture(); change(f); const r = await synthetic(f); assert.equal(r.result.outerExitCode, 75); assert.equal(r.runs, 0); assert.equal(r.samples, 0); }
  const f = fixture(); validateGrant(f.g, f.context.selfPin, f.context.sourceAcceptance, now); validateSourceMetadata(f.context.metadata);
});
test('new integration includes registered groups, shutdown-floor monitoring and log closure before synthetic success', async () => {
  const r = await synthetic(); assert.equal(r.result.outerExitCode, 0, r.result.failure);
  assert.equal(r.runs, 1); assert.equal(r.finishMonitors, 1); assert.ok(r.samples >= 4);
  assert.equal(r.result.callerActualToolExitCode, null); assert.equal(r.result.nativeArtifactAccepted, false);
  for (const nested of [{ allAbsent: false }, { records: [] }, { unresolvedIO: ['unknown'] },
    { ioSettlement: { pendingOperations: ['pending'], failedOrTimedOutOperations: [] } }]) {
    assert.equal((await synthetic(fixture(), { nested })).result.outerExitCode, 75);
  }
  assert.equal((await synthetic(fixture(), { terminal: { logWriter: { ioDrainState: 'UNKNOWN' } } })).result.outerExitCode, 75);
});
test('internal floor and identity checks cover live and registered shutdown periods, not just external start', async () => {
  const live = await synthetic(fixture(), { sample: n => ({ ...capacity, internalFree: n >= 2 ? 10737418240 : capacity.internalFree }) });
  assert.equal(live.result.outerExitCode, 75); assert.match(live.registry.stopReason, /internal observed/);
  const shutdown = await synthetic(fixture(), { sample: n => ({ ...capacity, internalFree: n >= 3 ? 10737418240 : capacity.internalFree }) });
  assert.equal(shutdown.result.outerExitCode, 75); assert.match(shutdown.registry.stopReason, /internal observed/);
  const drift = await synthetic(fixture(), { sample: n => ({ ...capacity, internalDevice: n >= 2 ? 999 : capacity.internalDevice }) });
  assert.equal(drift.result.outerExitCode, 75); assert.match(drift.registry.stopReason, /identity drift/);
});

test('start-window crossing rejects capacity-delay before dispatch', async () => {
  let clock = now;
  const r = await synthetic(fixture(), { now: () => clock, sample: n => {
    if (n === 1) clock = now + 120000;
    return structuredClone(capacity);
  } });
  assert.equal(r.result.outerExitCode, 75, 'expiry crossed during initial sample must HOLD');
  assert.equal(r.runs, 0, 'no runner dispatch after the deadline');
  assert.match(r.result.failure, /expired\/future admission/);
});

test('start-window child check rejects delayed startup before even a synthetic payload', () => {
  for (const expired of [true, false]) {
    const f = fixture(), issued = Date.now() - (expired ? 120001 : 0);
    f.g.issuedAtUtc = new Date(issued).toISOString();
    f.g.expiresAtUtc = new Date(issued + 120000).toISOString();
    const shell = invocation(f.g, f.context.registration).argv.at(-1);
    assert.ok(shell.indexOf('--check-start-window') >= 0);
    assert.ok(shell.indexOf('--check-start-window') < shell.indexOf('exec '));
    const boundary = shell.indexOf('\nexport NFV_SIMULATOR_OWNED_ROOT_PID=');
    assert.ok(boundary > shell.indexOf('--check-start-window'));
    // Execute only the new pure check prefix and a harmless printf marker.
    // The builder/export/exec suffix is not passed to the shell at all.
    const prefix = shell.slice(0, boundary) + "\nprintf 'SYNTHETIC_PAYLOAD_ONLY\\n'\n";
    const r = spawnSync('/bin/bash', ['-c', prefix], { timeout: 5000, maxBuffer: 8192,
      encoding: 'utf8', env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' } });
    assert.equal(r.status, expired ? 75 : 0, r.stderr);
    if (expired) assert.equal(r.stdout.includes('SYNTHETIC_PAYLOAD_ONLY'), false);
    else assert.match(r.stdout, /SYNTHETIC_PAYLOAD_ONLY/);
  }
});

test('invocation tool PATH includes approved Homebrew bin without widening isolated environment', () => {
  const { g, context } = fixture(), call = invocation(g, context.registration);
  const nodeBin = process.execPath.slice(0, process.execPath.lastIndexOf('/'));
  assert.deepEqual(call.env.PATH.split(':'), [nodeBin, '/opt/homebrew/opt/make/libexec/gnubin',
    '/opt/homebrew/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin']);
  for (const key of ['HOME', 'TMPDIR', 'CFFIXED_USER_HOME', 'XDG_CACHE_HOME']) assert.equal(call.env[key], BUILD);
  assert.equal(call.cwd, BUILD);
  assert.equal(call.env.TARFILE_LOCATION, ROOT + '/.artifacts/collabora-online-4fc92055/engine/external/tarballs');
  assert.equal(call.env.enable_fetch_external, 'no');
  assert.equal(call.env.NFV_SIMULATOR_VERIFIED_SOURCE_ROOT, SOURCE);
  assert.equal(call.env.NITRO_FILE_VIEWER_SIMULATOR_SOURCE_MODE, 'verify-only');
  assert.equal(LIMITS.workMs, 14400000, 'the retained continuation base remains four hours');
  assert.deepEqual(limitsForMode(g), { workMs: 7200000, shutdownMs: 60000, receiptMs: 120000,
    logBytes: 16777216, externalObservedStopBytes: 10737418240, internalObservedStopBytes: 10737418240,
    extraReserveBytes: 0, snapshots: 0, maxConcurrentHeavyWorkloads: 1, noDiscretionaryCpuOrSwapHold: true });
});

const syntheticAutogenInput = ['--with-distro=CPiOS', '--enable-ios-simulator', '--disable-symbols',
  '--disable-scripting', '--enable-werror', '--with-myspell-dicts', '--with-parallelism=4', '--with-load-limit=4'].join('\n');
// These two builder tests mock the cache helper, not its attestation implementation.
// The separate cache-epoch suite exercises that implementation. Here an explicit
// synthetic completed witness is required for retained input; a nonempty tree is
// never silently promoted to fresh, and begin/complete must share one identity.
const cacheEpochNodeMock = String.raw`
nfv_test_cache_record(){
  printf '%s\n' "$1" "$NFV_TEST_SOURCE" "$NFV_TEST_BUILD" "$NFV_TEST_CACHE_MODE" \
    "$NFV_TEST_CACHE_ORIGIN" "$NFV_TEST_CACHE_TOKEN" "$(<"$NFV_TEST_CACHE_INPUT")" SYNTHETIC_NOT_NATIVE_ACCEPTANCE
}
nfv_test_cache_config_valid(){
  [[ -f "$NFV_TEST_BUILD/autogen.input" && ! -L "$NFV_TEST_BUILD/autogen.input" &&
     "$(<"$NFV_TEST_BUILD/autogen.input")" == "$(<"$NFV_TEST_CACHE_INPUT")" &&
     -f "$NFV_TEST_BUILD/config_host.mk" && ! -L "$NFV_TEST_BUILD/config_host.mk" &&
     ! -L "$NFV_TEST_BUILD/tmp" ]] || return 73
  local config
  config=$(<"$NFV_TEST_BUILD/config_host.mk")
  [[ "$config" == *iPhoneSimulator.platform/Developer/SDKs/iPhoneSimulator* &&
     "$config" == *-mios-simulator-version-min=15.0* && "$config" != *iPhoneOS.platform/Developer/SDKs/iPhoneOS* ]] || return 73
}
node(){
  [[ $# -ge 2 && "$1" == "$NFV_TEST_REPO/tools/libreoffice/ios-simulator-build-path-map.mjs" ]] || return 99
  case "$2" in
    --verify-only|--apply)
      [[ $# == 3 && "$3" == "$NFV_TEST_SOURCE" ]] || return 99
      printf 'helper:ios-simulator-build-path-map\n' >> "$NFV_TEST_EVENTS"
      ;;
    --begin-cache-epoch)
      [[ $# == 6 && "$3" == "$NFV_TEST_SOURCE" && "$4" == "$NFV_TEST_BUILD" &&
         "$5" == "$NFV_TEST_CACHE_MODE" && ( "$5" == fresh-v1 || "$5" == continue-guarded-v1 ) &&
         "$6" == "$(<"$NFV_TEST_CACHE_INPUT")" ]] || return 99
      [[ -d "$4" && ! -L "$4" && ! -L "$NFV_TEST_CACHE_STATE" ]] || return 73
      case "$NFV_TEST_CACHE_ORIGIN" in
        fresh)
          [[ "$5" == fresh-v1 && ! -e "$NFV_TEST_CACHE_STATE" && -z "$(ls -A "$4")" ]] || return 73
          ;;
        retained)
          [[ -f "$NFV_TEST_CACHE_STATE" && "$(<"$NFV_TEST_CACHE_STATE")" == "$(nfv_test_cache_record complete)" ]] || return 73
          nfv_test_cache_config_valid || return 73
          ;;
        *) return 99 ;;
      esac
      nfv_test_cache_record pending > "$NFV_TEST_CACHE_STATE" || return 99
      printf '%s:%s\n' "$NFV_TEST_CACHE_ORIGIN" "$NFV_TEST_CACHE_TOKEN"
      ;;
    --complete-cache-epoch)
      [[ $# == 5 && "$3" == "$NFV_TEST_SOURCE" && "$4" == "$NFV_TEST_BUILD" &&
         "$5" == "$NFV_TEST_CACHE_TOKEN" && -f "$NFV_TEST_CACHE_STATE" &&
         ! -L "$NFV_TEST_CACHE_STATE" && "$(<"$NFV_TEST_CACHE_STATE")" == "$(nfv_test_cache_record pending)" ]] || return 99
      nfv_test_cache_config_valid || return 73
      nfv_test_cache_record complete > "$NFV_TEST_CACHE_STATE" || return 99
      ;;
    *) return 99 ;;
  esac
}
`;
function syntheticCacheEpoch(root, repo, source, build, mode = 'fresh-v1', retained = false) {
  const input = root + '/cache-input.expected', state = root + '/cache-state.mock';
  const token = 'synthetic-epoch-' + root.slice(root.lastIndexOf('/') + 1), origin = retained ? 'retained' : 'fresh';
  fs.writeFileSync(input, syntheticAutogenInput + '\n', { mode: 0o600 });
  const complete = ['complete', source, build, mode, origin, token, syntheticAutogenInput,
    'SYNTHETIC_NOT_NATIVE_ACCEPTANCE'].join('\n') + '\n';
  if (retained) fs.writeFileSync(state, complete, { mode: 0o600 });
  const values = { NFV_TEST_REPO: repo, NFV_TEST_CACHE_INPUT: input, NFV_TEST_CACHE_STATE: state,
    NFV_TEST_CACHE_TOKEN: token, NFV_TEST_CACHE_MODE: mode, NFV_TEST_CACHE_ORIGIN: origin };
  return { state, complete, origin, shell: Object.entries(values).map(([k, v]) => 'export ' + k + '=' + JSON.stringify(v)).join('\n') + '\n' + cacheEpochNodeMock };
}
function syntheticCacheProbe(probe) {
  const helper = 'node "$NFV_TEST_REPO/tools/libreoffice/ios-simulator-build-path-map.mjs"';
  const begin = helper + ' --begin-cache-epoch "$NFV_TEST_SOURCE" "$NFV_TEST_BUILD" "$NFV_TEST_CACHE_MODE" "$(<"$NFV_TEST_CACHE_INPUT")"';
  switch (probe) {
    case undefined: return '';
    case 'wrong-root': return helper + ' --begin-cache-epoch "$NFV_TEST_SOURCE/wrong" "$NFV_TEST_BUILD" "$NFV_TEST_CACHE_MODE" "$(<"$NFV_TEST_CACHE_INPUT")"\nexit 98';
    case 'wrong-mode': return helper + ' --begin-cache-epoch "$NFV_TEST_SOURCE" "$NFV_TEST_BUILD" wrong-mode "$(<"$NFV_TEST_CACHE_INPUT")"\nexit 98';
    case 'unknown-verb': return helper + ' --unknown-cache-verb "$NFV_TEST_SOURCE"\nexit 98';
    case 'wrong-token': return begin + ' >/dev/null\n' + helper + ' --complete-cache-epoch "$NFV_TEST_SOURCE" "$NFV_TEST_BUILD" wrong-token\nexit 98';
    default: throw new Error('unknown synthetic probe');
  }
}

const bootstrapOrderEvidence = ROOT + '/.artifacts/ios-simulator-native-20261015-next/controls/bootstrap-order-fix-20261015T1336Z';
let bootstrapOrderScratchBytes = 0;
function bootstrapOrderHarness(text, options = {}) {
  const root = fs.mkdtempSync(bootstrapOrderEvidence + '/synthetic-');
  const repo = root + '/repo', scripts = repo + '/scripts/libreoffice', source = root + '/source';
  const build = root + '/build', eventsPath = root + '/events.log', makePrefix = root + '/mock-make';
  for (const p of [scripts, repo + '/third_party/libreoffice', source + '/engine', build, makePrefix + '/libexec/gnubin'])
    fs.mkdirSync(p, { recursive: true });
  const script = scripts + '/build-ios-simulator-engine.sh';
  fs.writeFileSync(script, text, { mode: 0o755 });
  fs.writeFileSync(source + '/engine/autogen.sh', '#!/bin/sh\nexit 99\n', { mode: 0o755 });
  fs.writeFileSync(repo + '/third_party/libreoffice/revision.env', 'ENGINE_REVISION=4fc9205507bc015076ef729ea33bde5fefff8c22\n');
  for (const name of ['apply-security-patches.sh', 'apply-ios-compatibility-patches.sh', 'apply-ios-resource-patches.sh',
    'verify-ios-simulator-static-inputs.sh', 'write-security-build-metadata.sh']) {
    const body = '#!/bin/bash\nset -eu\nprintf "%s\\n" "helper:' + name + '" >> "$NFV_TEST_EVENTS"\n' +
      (name === 'apply-security-patches.sh' ? 'if [[ "$NFV_TEST_SOURCE_FAIL" == yes ]]; then exit 65; fi\n' : '');
    fs.writeFileSync(scripts + '/' + name, body, { mode: 0o755 });
  }
  if (options.dirty === 'file') fs.writeFileSync(build + '/preexisting', 'preserve\n');
  if (options.dirty === 'Library') fs.mkdirSync(build + '/Library/Caches/Homebrew', { recursive: true });
  if (options.mismatch) fs.writeFileSync(build + '/autogen.input', 'not the approved configuration\n');
  const epoch = syntheticCacheEpoch(root, repo, source, build);
  const shell = `
set -euo pipefail
export NFV_TEST_EVENTS=${JSON.stringify(eventsPath)}
export NFV_TEST_BUILD=${JSON.stringify(build)}
export NFV_TEST_SOURCE=${JSON.stringify(source)}
export NFV_TEST_MAKE_PREFIX=${JSON.stringify(makePrefix)}
export NFV_TEST_SOURCE_FAIL=${JSON.stringify(options.sourceFail ? 'yes' : 'no')}
export HOME="$NFV_TEST_BUILD" TMPDIR="$NFV_TEST_BUILD"
export NITRO_BUILD_JOBS=4 NITRO_FILE_VIEWER_MIN_FREE_GIB=10 NITRO_FILE_VIEWER_FREE_SPACE_RESERVE_GIB=0
export NITRO_FILE_VIEWER_SIMULATOR_RESOURCE_POLICY=observed-both-10gib-v1
export NITRO_FILE_VIEWER_SIMULATOR_SOURCE_MODE=verify-only NITRO_FILE_VIEWER_STORAGE_POLICY=observed-10gib-v1
export NFV_SIMULATOR_GUARD_PROTOCOL=owned-observed-both-v1 NFV_SIMULATOR_OWNED_ROOT_PID=$$
export NFV_SIMULATOR_VERIFIED_SOURCE_ROOT="$NFV_TEST_SOURCE" NFV_SIMULATOR_EXPECTED_BUILD_ROOT="$NFV_TEST_BUILD"
export NFV_SSD_GUARD_REGISTRATION_HOOK=/synthetic/unused-hook NFV_NATIVE_REGISTRATION_INTENT=/synthetic/unused-intent
${epoch.shell}
uname(){ if [[ "$1" == -s ]]; then printf 'Darwin\n'; else printf 'arm64\n'; fi; }
df(){ printf 'Filesystem 1024-blocks Used Available Capacity Mounted\nsynthetic-ssd 200000000 1 90000000 1%% /synthetic\n'; }
xcodebuild(){ printf 'unexpected xcodebuild invocation\n' >&2; return 99; }
brew(){
  if [[ -f "$NFV_TEST_BUILD/autogen.input" ]]; then printf 'tool:brew:checkpoint-present\n'; else printf 'tool:brew:checkpoint-absent\n'; fi >> "$NFV_TEST_EVENTS"
  mkdir -p "$HOME/Library/Caches/Homebrew/api" "$HOME/Library/Caches/Homebrew/bootsnap"
  printf '%s\n' "$NFV_TEST_MAKE_PREFIX"
}
make(){ [[ "$1" == --version ]] || return 99; printf 'tool:make-version\n' >> "$NFV_TEST_EVENTS"; printf 'GNU Make 4.4.1\n'; }
xcrun(){ printf 'tool:xcrun\n' >> "$NFV_TEST_EVENTS"; printf '%s\n' ${JSON.stringify(options.sdk ?? (options.sdkFail ? '25.0' : '27.2'))}; }
git(){ printf 'tool:git\n' >> "$NFV_TEST_EVENTS"; printf '%s\n' ${JSON.stringify(options.revisionFail ? '0000000000000000000000000000000000000000' : '4fc9205507bc015076ef729ea33bde5fefff8c22')}; }
rg(){ case "$*" in *iPhoneOS.platform*) return 1 ;; *) return 0 ;; esac; }
bash(){
  [[ "$1" == */run-with-ssd-floor.sh && "$5" == -- ]] || return 99
  if [[ "$6" == "$NFV_TEST_SOURCE/engine/autogen.sh" ]]; then
    printf 'payload:autogen\n' >> "$NFV_TEST_EVENTS"
  elif [[ "$6" == make ]]; then
    printf 'payload:make\n' >> "$NFV_TEST_EVENTS"
    mkdir -p "$NFV_TEST_BUILD/workdir/CustomTarget/ios"
    printf '%s\n' 'iPhoneSimulator.platform/Developer/SDKs/iPhoneSimulator' '-mios-simulator-version-min=15.0' > "$NFV_TEST_BUILD/config_host.mk"
    printf 'synthetic placeholder only\n' > "$NFV_TEST_BUILD/workdir/CustomTarget/ios/ios-all-static-libs.list"
  else return 99; fi
}
${syntheticCacheProbe(options.cacheProbe)}
source "$0" "$NFV_TEST_SOURCE" "$NFV_TEST_BUILD"
`;
  const r = spawnSync('/bin/bash', ['-c', shell, script], {
    env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' }, encoding: 'utf8', timeout: 10000, maxBuffer: 65536 });
  assert.equal(r.error, undefined, r.error?.message);
  const events = fs.existsSync(eventsPath) ? fs.readFileSync(eventsPath, 'utf8').trim().split('\n') : [];
  const stack = [root]; let entries = 0, allocated = 0;
  while (stack.length) {
    const p = stack.pop(), s = fs.lstatSync(p); assert.ok(++entries <= 256);
    allocated += Math.max(s.size, s.blocks * 512);
    if (s.isDirectory() && !s.isSymbolicLink()) for (const name of fs.readdirSync(p)) stack.push(p + '/' + name);
  }
  bootstrapOrderScratchBytes += allocated; assert.ok(bootstrapOrderScratchBytes <= 16777216, 'all new synthetic scratch <=16MiB');
  console.info(JSON.stringify({ scope: 'BOOTSTRAP_ORDER_PURE_MOCKS_NO_REAL_ENGINE_OR_SDK', root,
    status: r.status, events, scratchAllocatedBytes: allocated, aggregateScratchAllocatedBytes: bootstrapOrderScratchBytes }));
  return { ...r, events, build, root, epoch };
}
test('bootstrap order reproduces old false dirty rejection and fixed accepts only later Homebrew bootstrap', () => {
  const old = fs.readFileSync(bootstrapOrderEvidence + '/before-build-ios-simulator-engine.sh', 'utf8');
  const failed = bootstrapOrderHarness(old, { sdk: '26.0' }); // historical script pinned the 26.0 SDK
  assert.equal(failed.status, 73); assert.match(failed.stderr, /nonempty Simulator build has no guarded autogen.input/);
  assert.ok(failed.events.includes('tool:brew:checkpoint-absent'));
  assert.equal(failed.events.some(e => e.startsWith('payload:')), false);
  const fixed = bootstrapOrderHarness(builder);
  assert.equal(fixed.status, 0, fixed.stderr); assert.equal(fixed.events[0], 'tool:brew:checkpoint-present');
  assert.ok(fs.existsSync(fixed.build + '/Library/Caches/Homebrew/bootsnap'));
  assert.ok(fs.existsSync(fixed.build + '/autogen.input'));
  assert.ok(fixed.events.indexOf('helper:apply-ios-compatibility-patches.sh') < fixed.events.indexOf('payload:autogen'));
  assert.ok(fixed.events.indexOf('payload:autogen') < fixed.events.indexOf('payload:make'));
  assert.equal(fs.readFileSync(fixed.epoch.state, 'utf8'), fixed.epoch.complete);
  assert.equal(fixed.epoch.origin, 'fresh');
  for (const cacheProbe of ['wrong-root', 'wrong-mode', 'unknown-verb', 'wrong-token']) {
    const rejected = bootstrapOrderHarness(builder, { cacheProbe });
    assert.equal(rejected.status, 99); assert.deepEqual(rejected.events, []);
  }
});
test('bootstrap order still rejects initially dirty builds and mismatched config before any tool bootstrap', () => {
  for (const options of [{ dirty: 'file' }, { dirty: 'Library' }, { mismatch: true }]) {
    const r = bootstrapOrderHarness(builder, options);
    assert.equal(r.status, 73, r.stderr); assert.deepEqual(r.events, []);
    if (options.mismatch) assert.equal(fs.readFileSync(r.build + '/autogen.input', 'utf8'), 'not the approved configuration\n');
    if (options.dirty === 'file') assert.equal(fs.readFileSync(r.build + '/preexisting', 'utf8'), 'preserve\n');
  }
});
test('bootstrap order preserves SDK revision and source checks before any mocked engine payload', () => {
  for (const [options, status] of [[{ sdkFail: true }, 69], [{ revisionFail: true }, 65], [{ sourceFail: true }, 65]]) {
    const r = bootstrapOrderHarness(builder, options);
    assert.equal(r.status, status, r.stderr); assert.equal(r.events[0], 'tool:brew:checkpoint-present');
    assert.equal(r.events.some(e => e.startsWith('payload:')), false);
  }
});

const privateTempEvidence = ROOT + '/.artifacts/ios-simulator-native-20261015-next/controls/private-temp-builder-fix-20261015T1445Z';
const privateTempExpectedInput = syntheticAutogenInput + '\n';
let privateTempScratchBytes = 0;
function privateTempScratchSize(root) {
  const stack = [root]; let entries = 0, allocated = 0;
  while (stack.length) {
    const p = stack.pop(), s = fs.lstatSync(p); assert.ok(++entries <= 256);
    allocated += Math.max(s.size, s.blocks * 512);
    if (s.isDirectory() && !s.isSymbolicLink()) for (const n of fs.readdirSync(p)) stack.push(p + '/' + n);
  }
  privateTempScratchBytes += allocated;
  assert.ok(privateTempScratchBytes <= 16777216, 'new private-temp synthetic scratch <=16MiB');
  return allocated;
}
function privateTempBuilderHarness(options = {}) {
  const root = fs.mkdtempSync(privateTempEvidence + '/synthetic-');
  const repo = root + '/repo', scripts = repo + '/scripts/libreoffice', source = root + '/source';
  const build = root + (options.quotePath ? "/build with ' quote" : '/build with spaces');
  const eventsPath = root + '/events.log', argvPath = root + '/make-argv.log', prefix = root + '/mock-make';
  for (const p of [scripts, repo + '/third_party/libreoffice', source + '/engine', prefix + '/libexec/gnubin'])
    fs.mkdirSync(p, { recursive: true });
  if (!options.noBuild) fs.mkdirSync(build);
  const script = scripts + '/build-ios-simulator-engine.sh';
  fs.writeFileSync(script, builder, { mode: 0o755 });
  fs.writeFileSync(source + '/engine/autogen.sh', '#!/bin/sh\nexit 99\n', { mode: 0o755 });
  fs.writeFileSync(repo + '/third_party/libreoffice/revision.env', 'ENGINE_REVISION=4fc9205507bc015076ef729ea33bde5fefff8c22\n');
  for (const name of ['apply-security-patches.sh', 'apply-ios-compatibility-patches.sh', 'apply-ios-resource-patches.sh',
    'verify-ios-simulator-static-inputs.sh', 'write-security-build-metadata.sh']) {
    fs.writeFileSync(scripts + '/' + name, '#!/bin/bash\nset -eu\nprintf "%s\\n" "helper:' + name + '" >> "$NFV_TEST_EVENTS"\n' +
      (name === 'apply-security-patches.sh' ? 'if [[ "$NFV_TEST_SOURCE_FAIL" == yes ]]; then exit 65; fi\n' : ''), { mode: 0o755 });
  }
  const mode = options.mode ?? 'fresh-v1', retained = mode === 'continue-guarded-v1' && !options.noBuild;
  const config = options.deviceConfig ? 'iPhoneOS.platform/Developer/SDKs/iPhoneOS\n-mios-simulator-version-min=15.0\n' :
    'iPhoneSimulator.platform/Developer/SDKs/iPhoneSimulator\n-mios-simulator-version-min=15.0\n';
  if (retained) {
    fs.writeFileSync(build + '/retained.o', 'SYNTHETIC_PARTIAL_MARKER_NOT_AN_OBJECT\n');
    if (!options.noInput) fs.writeFileSync(build + '/autogen.input', options.mismatch ? 'wrong configuration\n' : privateTempExpectedInput);
    if (!options.noConfig) fs.writeFileSync(build + '/config_host.mk', config);
    if (options.symlinkConfig) {
      fs.renameSync(build + '/config_host.mk', root + '/config-target');
      fs.symlinkSync(root + '/config-target', build + '/config_host.mk');
    }
    if (options.symlinkTmp) {
      fs.mkdirSync(root + '/tmp-target'); fs.symlinkSync(root + '/tmp-target', build + '/tmp');
    }
  } else if (options.dirty && !options.noBuild) fs.mkdirSync(build + '/Library');
  const epoch = syntheticCacheEpoch(root, repo, source, build, mode, retained);
  const shell = `
set -euo pipefail
export NFV_TEST_EVENTS=${JSON.stringify(eventsPath)} NFV_TEST_ARGV=${JSON.stringify(argvPath)}
export NFV_TEST_SOURCE=${JSON.stringify(source)} NFV_TEST_BUILD=${JSON.stringify(build)}
export NFV_TEST_MAKE_PREFIX=${JSON.stringify(prefix)}
export NFV_TEST_SOURCE_FAIL=${JSON.stringify(options.sourceFail ? 'yes' : 'no')}
export HOME="$NFV_TEST_BUILD" TMPDIR="$NFV_TEST_BUILD"
export NITRO_BUILD_JOBS=4 NITRO_FILE_VIEWER_MIN_FREE_GIB=${options.legacy ? 20 : 10} NITRO_FILE_VIEWER_FREE_SPACE_RESERVE_GIB=${options.legacy ? 8 : 0}
export NITRO_FILE_VIEWER_SIMULATOR_RESOURCE_POLICY=${JSON.stringify(options.legacy ? 'legacy-20-plus-8' : 'observed-both-10gib-v1')}
export NITRO_FILE_VIEWER_SIMULATOR_SOURCE_MODE=${JSON.stringify(options.legacy ? 'apply' : 'verify-only')}
export NITRO_FILE_VIEWER_STORAGE_POLICY=observed-10gib-v1 NFV_SIMULATOR_GUARD_PROTOCOL=owned-observed-both-v1
export NFV_SIMULATOR_OWNED_ROOT_PID=$$ NFV_SIMULATOR_VERIFIED_SOURCE_ROOT="$NFV_TEST_SOURCE" NFV_SIMULATOR_EXPECTED_BUILD_ROOT="$NFV_TEST_BUILD"
export NFV_SSD_GUARD_REGISTRATION_HOOK=/synthetic/unused-hook NFV_NATIVE_REGISTRATION_INTENT=/synthetic/unused-intent
${options.omitMode ? 'unset NITRO_FILE_VIEWER_SIMULATOR_BUILD_MODE' : 'export NITRO_FILE_VIEWER_SIMULATOR_BUILD_MODE=' + JSON.stringify(mode)}
${options.noContext ? 'unset NFV_SIMULATOR_GUARD_PROTOCOL' : ':'}
${epoch.shell}
uname(){ if [[ "$1" == -s ]]; then printf 'Darwin\n'; else printf 'arm64\n'; fi; }
df(){ printf 'Filesystem 1024-blocks Used Available Capacity Mounted\nsynthetic-ssd 200000000 1 90000000 1%% /synthetic\n'; }
xcodebuild(){ return 99; }
brew(){ [[ -f "$NFV_TEST_BUILD/autogen.input" ]] || return 99; printf 'tool:brew-after-checkpoint\n' >> "$NFV_TEST_EVENTS"; mkdir -p "$HOME/Library/Caches/Homebrew"; printf '%s\n' "$NFV_TEST_MAKE_PREFIX"; }
make(){ [[ "$1" == --version ]] || return 99; printf 'GNU Make 4.4.1\n'; }
xcrun(){ printf 'tool:xcrun\n' >> "$NFV_TEST_EVENTS"; printf '%s\n' ${JSON.stringify(options.sdkFail ? '25.0' : '27.2')}; }
git(){ printf 'tool:git\n' >> "$NFV_TEST_EVENTS"; printf '%s\n' ${JSON.stringify(options.revisionFail ? '0000000000000000000000000000000000000000' : '4fc9205507bc015076ef729ea33bde5fefff8c22')}; }
rg(){ case "$*" in *iPhoneOS.platform*) return 1 ;; *) return 0 ;; esac; }
bash(){
  [[ "$1" == */run-with-ssd-floor.sh && "$5" == -- ]] || return 99
  if [[ "$6" == "$NFV_TEST_SOURCE/engine/autogen.sh" ]]; then
    printf 'payload:autogen\n' >> "$NFV_TEST_EVENTS"
  elif [[ "$6" == make ]]; then
    shift 5; printf '%s\n' "$@" > "$NFV_TEST_ARGV"
    printf 'payload:make\n' >> "$NFV_TEST_EVENTS"
    mkdir -p "$NFV_TEST_BUILD/workdir/CustomTarget/ios"
    if [[ ! -f "$NFV_TEST_BUILD/config_host.mk" ]]; then
      printf '%s\n' 'iPhoneSimulator.platform/Developer/SDKs/iPhoneSimulator' '-mios-simulator-version-min=15.0' > "$NFV_TEST_BUILD/config_host.mk"
    fi
    printf 'SYNTHETIC_MANIFEST_NOT_NATIVE_OUTPUT\n' > "$NFV_TEST_BUILD/workdir/CustomTarget/ios/ios-all-static-libs.list"
  else return 99; fi
}
${syntheticCacheProbe(options.cacheProbe)}
source "$0" "$NFV_TEST_SOURCE" "$NFV_TEST_BUILD"
`;
  const r = spawnSync('/bin/bash', ['-c', shell, script], { encoding: 'utf8',
    env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' }, timeout: 10000, maxBuffer: 65536 });
  assert.equal(r.error, undefined, r.error?.message);
  const events = fs.existsSync(eventsPath) ? fs.readFileSync(eventsPath, 'utf8').trim().split('\n') : [];
  const argv = fs.existsSync(argvPath) ? fs.readFileSync(argvPath, 'utf8').trimEnd().split('\n') : [];
  const allocated = privateTempScratchSize(root);
  console.info(JSON.stringify({ scope: 'PRIVATE_TEMP_BUILDER_PURE_MOCKS', root, mode, status: r.status,
    events, makeArgv: argv, scratchAllocatedBytes: allocated, aggregateScratchAllocatedBytes: privateTempScratchBytes }));
  return { ...r, root, build, events, argv, config, epoch };
}
test('private temp builder fresh mode routes exact quoted positional make override and preserves legacy/default guards', () => {
  const fresh = privateTempBuilderHarness({ omitMode: true });
  assert.equal(fresh.status, 0, fresh.stderr);
  assert.deepEqual(fresh.argv, ['make', '-j', '4', '-l', '4',
    "gb_MKTEMP=/usr/bin/mktemp '" + fresh.build + "/tmp/gbuild.XXXXXXXXXX'"]);
  assert.equal(fresh.events.filter(e => e === 'payload:autogen').length, 1);
  assert.equal(fresh.events.filter(e => e === 'payload:make').length, 1);
  assert.equal(fresh.events[0], 'tool:brew-after-checkpoint');
  assert.equal(fs.readFileSync(fresh.epoch.state, 'utf8'), fresh.epoch.complete);
  assert.equal(fresh.epoch.origin, 'fresh');
  for (const cacheProbe of ['wrong-root', 'wrong-mode', 'unknown-verb', 'wrong-token']) {
    const rejected = privateTempBuilderHarness({ cacheProbe });
    assert.equal(rejected.status, 99); assert.deepEqual(rejected.events, []);
  }
  const legacy = privateTempBuilderHarness({ legacy: true, omitMode: true });
  assert.equal(legacy.status, 0, legacy.stderr);
  assert.deepEqual(legacy.argv, ['make', '-j', '4', '-l', '4']);
  const modeEnv = { ...observed, NITRO_FILE_VIEWER_SIMULATOR_BUILD_MODE: 'continue-guarded-v1' };
  assert.equal(bash(modeEnv, undefined, { floor: 10, reserve: 0 }).status, 0);
  assert.notEqual(bash({ NITRO_FILE_VIEWER_SIMULATOR_BUILD_MODE: 'continue-guarded-v1' }).status, 0);
  assert.notEqual(bash({ ...modeEnv, NFV_SIMULATOR_GUARD_PROTOCOL: '' }, undefined, { floor: 10, reserve: 0 }).status, 0);
  assert.notEqual(bash({ ...observed, NITRO_FILE_VIEWER_SIMULATOR_BUILD_MODE: 'arbitrary' }, undefined, { floor: 10, reserve: 0 }).status, 0);
});
test('private temp builder continuation skips autogen preserves retained input and rejects missing mismatch or alias guards', () => {
  const continued = privateTempBuilderHarness({ mode: 'continue-guarded-v1', quotePath: true });
  assert.equal(continued.status, 0, continued.stderr);
  assert.equal(continued.events.includes('payload:autogen'), false);
  assert.equal(continued.events.filter(e => e === 'payload:make').length, 1);
  const quoted = (continued.build + '/tmp/gbuild.XXXXXXXXXX').replaceAll("'", "'\\''");
  assert.deepEqual(continued.argv, ['make', '-j', '4', '-l', '4', "gb_MKTEMP=/usr/bin/mktemp '" + quoted + "'"]);
  assert.equal(fs.readFileSync(continued.build + '/autogen.input', 'utf8'), privateTempExpectedInput);
  assert.equal(fs.readFileSync(continued.build + '/config_host.mk', 'utf8'), continued.config);
  assert.equal(fs.readFileSync(continued.build + '/retained.o', 'utf8'), 'SYNTHETIC_PARTIAL_MARKER_NOT_AN_OBJECT\n');
  assert.equal(fs.readFileSync(continued.epoch.state, 'utf8'), continued.epoch.complete);
  assert.equal(continued.epoch.origin, 'retained');
  const wrongToken = privateTempBuilderHarness({ mode: 'continue-guarded-v1', cacheProbe: 'wrong-token' });
  assert.equal(wrongToken.status, 99); assert.deepEqual(wrongToken.events, []);
  for (const option of [{ noBuild: true }, { noInput: true }, { mismatch: true }, { noConfig: true },
    { deviceConfig: true }, { symlinkConfig: true }, { symlinkTmp: true }]) {
    const rejected = privateTempBuilderHarness({ mode: 'continue-guarded-v1', ...option });
    assert.equal(rejected.status, 73, rejected.stderr); assert.deepEqual(rejected.events, []);
    if (option.noBuild) assert.equal(fs.existsSync(rejected.build), false);
    if (option.mismatch) assert.equal(fs.readFileSync(rejected.build + '/autogen.input', 'utf8'), 'wrong configuration\n');
  }
});
test('private temp builder keeps prereq and freshness failures before payload and optional real positional tempfile inside scratch', () => {
  const dirty = privateTempBuilderHarness({ dirty: true });
  assert.equal(dirty.status, 73); assert.deepEqual(dirty.events, []);
  const noContext = privateTempBuilderHarness({ mode: 'continue-guarded-v1', noContext: true });
  assert.equal(noContext.status, 64); assert.deepEqual(noContext.events, []);
  for (const [option, status] of [[{ sdkFail: true }, 69], [{ revisionFail: true }, 65], [{ sourceFail: true }, 65]]) {
    const r = privateTempBuilderHarness({ mode: 'continue-guarded-v1', ...option });
    assert.equal(r.status, status, r.stderr); assert.equal(r.events.some(e => e.startsWith('payload:')), false);
  }
  const root = fs.mkdtempSync(privateTempEvidence + '/positional-mktemp-'), tmp = root + '/private tmp';
  fs.mkdirSync(tmp);
  const template = tmp + '/gbuild.XXXXXXXXXX';
  const r = spawnSync('/usr/bin/mktemp', [template], { encoding: 'utf8',
    env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' }, timeout: 3000, maxBuffer: 4096 });
  assert.equal(r.error, undefined); assert.equal(r.status, 0, r.stderr);
  const output = r.stdout.trimEnd(); assert.ok(output.startsWith(tmp + '/gbuild.'));
  assert.match(output.slice((tmp + '/gbuild.').length), /^[A-Za-z0-9]{10}$/);
  const s = fs.lstatSync(output); assert.ok(s.isFile() && !s.isSymbolicLink() && s.uid === process.getuid() && s.size <= 4096);
  const allocated = privateTempScratchSize(root);
  console.info(JSON.stringify({ scope: 'ONE_AUTHORISED_REAL_POSITIONAL_MKTEMP_PRIVATE_SCRATCH_ONLY', root,
    template, output, fileBytes: s.size, scratchAllocatedBytes: allocated, aggregateScratchAllocatedBytes: privateTempScratchBytes }));
  // Retain all synthetic fixtures and the tiny tempfile. No cleanup/system-temp call.
});
