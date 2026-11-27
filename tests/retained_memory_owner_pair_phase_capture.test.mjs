import assert from 'node:assert/strict';
import test from 'node:test';
import {
  captureOwnerPairPhase,
  validateOwnerPairPhaseSeries,
} from '../scripts/repository/android/retained-memory/owner-pair-phase-capture.mjs';

const packageName = 'nitrofileviewer.example.ownershippaired';
const bindings = Object.freeze({
  hostApkSha256: 'a'.repeat(64), packageSha256: 'b'.repeat(64),
  fixtureSha256: 'c'.repeat(64), sourceManifestSha256: 'd'.repeat(64),
});
const counters = Object.freeze({
  InvocationBegin: 1, InvocationEnd: 1, InvocationSucceeded: 1,
  InvocationThrew: 0, JobEnvelopeBegin: 2, JobEnvelopeEnd: 2,
  PropsBegin: 4, PropsEnd: 2, StateBegin: 4, StateEnd: 3,
  SubmissionBegin: 1, SubmissionReturned: 1, SubmissionThrew: 0,
  WrapperBegin: 1, WrapperEnd: 0,
});
const stat = startTicks => '11 (synthetic) S ' +
  Array(18).fill('0').join(' ') + ' ' + startTicks;
const status = uid => `Pid:\t11\nUid:\t${uid}\t${uid}\t${uid}\t${uid}\n`;
const meminfo = '** MEMINFO in pid 11 [' + packageName + '] **\n' +
  ' Pss Private Private SwapPss Rss Heap Heap Heap\n' +
  ' Total Dirty Clean Dirty Total Size Alloc Free\n' +
  ' Native Heap 8813 8788 4 19 9844 20340 14374 1912\n' +
  'TOTAL PSS: 101680 TOTAL RSS: 206136\n';

function harness({
  phase = 'closed', beforeChange = x => x, afterChange = x => x,
  restart = false, uid = 10001, badMemory = false,
  slow = false, persistError = false,
} = {}) {
  const cycle = phase === 'baseline' ? 0 : 1;
  const expected = {
    runId: 'fresh_owner_pair', arm: 'public-wrapper', cycle, phase,
    packageName, bindings,
    process: {
      pid: 11, uid: 10001, startTicks: 123,
      moduleInitializedAtElapsedRealtimeMs: 5000,
    },
  };
  const commands = [];
  const records = [];
  let boundaryReads = 0;
  let statReads = 0;
  let clockReads = 0;
  const readBoundary = async () => {
    boundaryReads += 1;
    const value = {
      control: {
        runId: expected.runId, arm: expected.arm, cycle, phase,
        awaitingAck: true, processId: 11,
        processStartedAtElapsedRealtimeMs: 5000,
      },
      snapshot: {
        arm: expected.arm, cycle, phase, processId: 11,
        processStartedAtElapsedRealtimeMs: 5000,
        capturedAtMonotonicMs: boundaryReads === 1 ? 20_001 : 20_101,
        unmountedAtMonotonicMs: phase === 'closed' ? 10_000 : null,
        stable: true, invalid: false, counters: { ...counters },
      },
    };
    return (boundaryReads === 1 ? beforeChange : afterChange)(value);
  };
  const client = { text: async args => {
    commands.push(args);
    if (args[1] === 'cat' && args[2].endsWith('/stat')) {
      statReads += 1;
      return stat(restart && statReads === 2 ? 124 : 123);
    }
    if (args[1] === 'cat' && args[2].endsWith('/status')) return status(uid);
    if (args[1] === 'dumpsys' && args[2] === 'meminfo')
      return badMemory ? meminfo.replace('TOTAL RSS:', 'RSS:') : meminfo;
    throw new Error('unexpected device command');
  } };
  const persist = async (name, record) => {
    records.push({ name, record });
    if (persistError) throw new Error('synthetic storage failure');
  };
  const now = () => slow ? (clockReads++ === 0 ? 0 : 30_001) : clockReads++;
  return { expected, commands, records, readBoundary, client, persist, now };
}

test('closed phase binds stable barrier, counters, process generation and PSS/RSS before one persist', async () => {
  const f = harness();
  const result = await captureOwnerPairPhase(f);
  assert.equal(result.claim, 'PHASE_BOUND_OWNER_MEMORY_DIAGNOSTIC_ONLY');
  assert.equal(result.releaseAcceptance, false);
  assert.deepEqual(result.bindings, bindings);
  assert.deepEqual(result.processIdentity, { pid: 11, uid: 10001, startTicks: 123 });
  assert.equal(result.memory.pssKiB, 101680);
  assert.equal(result.memory.rssKiB, 206136);
  assert.equal(result.memory.nativeHeap.allocatedKiB, 14374);
  assert.deepEqual(f.commands.map(args => args[1]), ['cat', 'cat', 'dumpsys', 'cat', 'cat']);
  assert.equal(f.records.length, 1);
  assert.equal(f.records[0].name, 'owner-memory-public-wrapper-01-closed');
  assert.deepEqual(f.records[0].record, result);
});

for (const phase of ['baseline', 'ready'])
  test(`${phase} phase accepts a held barrier without an unmount timestamp`, async () => {
    const f = harness({ phase });
    const result = await captureOwnerPairPhase(f);
    assert.equal(result.phase, phase);
    assert.equal(result.cycle, phase === 'baseline' ? 0 : 1);
    assert.equal(f.records.length, 1);
  });

for (const [name, change, message] of [
  ['early closed sample', x => { x.snapshot.capturedAtMonotonicMs = 19_999; return x; }, /ten-second/u],
  ['wrong arm', x => { x.control.arm = 'direct-host'; return x; }, /holding/u],
  ['ACK already released', x => { x.control.awaitingAck = false; return x; }, /holding/u],
  ['foreign process', x => { x.snapshot.processId = 12; return x; }, /snapshot/u],
  ['unexpected private field', x => { x.snapshot.documentUrl = 'file:///private'; return x; }, /snapshot/u],
]) test(`${name} is rejected before any process or memory query`, async () => {
  const f = harness({ beforeChange: change });
  await assert.rejects(captureOwnerPairPhase(f), message);
  assert.equal(f.commands.length, 0);
  assert.equal(f.records.length, 0);
});

for (const [name, change] of [
  ['phase change', x => { x.control.phase = 'ready'; return x; }],
  ['counter drift', x => { x.snapshot.counters.WrapperEnd = 1; return x; }],
  ['unmount identity change', x => { x.snapshot.unmountedAtMonotonicMs = 9_999; return x; }],
  ['stale post-memory counter read', x => { x.snapshot.capturedAtMonotonicMs = 20_001; return x; }],
]) test(`${name} after memory query prevents persistence`, async () => {
  const f = harness({ afterChange: change });
  await assert.rejects(captureOwnerPairPhase(f));
  assert.equal(f.commands.length, 5);
  assert.equal(f.records.length, 0);
});

for (const [name, options] of [
  ['PID reuse', { restart: true }],
  ['UID change', { uid: 10002 }],
  ['malformed memory', { badMemory: true }],
  ['over-budget capture', { slow: true }],
]) test(`${name} fails closed without a phase record`, async () => {
  const f = harness(options);
  await assert.rejects(captureOwnerPairPhase(f));
  assert.equal(f.records.length, 0);
});

test('storage failure is propagated after one persist without an ACK or retry', async () => {
  const f = harness({ persistError: true });
  await assert.rejects(captureOwnerPairPhase(f), /storage failure/u);
  assert.equal(f.records.length, 1);
  assert.equal(f.commands.length, 5);
});

test('caller mutation after capture starts cannot rebind the persisted phase', async () => {
  const f = harness();
  f.expected.bindings = { ...bindings };
  const readBoundary = f.readBoundary;
  f.readBoundary = async () => {
    f.expected.bindings.hostApkSha256 = 'e'.repeat(64);
    return readBoundary();
  };
  const result = await captureOwnerPairPhase(f);
  assert.deepEqual(result.bindings, bindings);
  assert.deepEqual(f.records[0].record.bindings, bindings);
});

for (const [name, mutate] of [
  ['missing source inventory', expected => { delete expected.bindings.sourceManifestSha256; }],
  ['non-hash fixture', expected => { expected.bindings.fixtureSha256 = 'not-a-hash'; }],
  ['unexpected binding', expected => { expected.bindings.deviceSerial = 'private'; }],
]) test(`${name} binding is rejected before any device command`, async () => {
  const f = harness();
  f.expected.bindings = { ...bindings };
  mutate(f.expected);
  await assert.rejects(captureOwnerPairPhase(f), /binding/u);
  assert.equal(f.commands.length, 0);
  assert.equal(f.records.length, 0);
});

test('unexpected private phase identity is rejected before any device command', async () => {
  const f = harness();
  f.expected.deviceSerial = 'private';
  await assert.rejects(captureOwnerPairPhase(f), /identity/u);
  assert.equal(f.commands.length, 0);
  assert.equal(f.records.length, 0);
});

async function completeSeries() {
  const f = harness();
  const template = await captureOwnerPairPhase(f);
  const records = [];
  const phases = [{ cycle: 0, phase: 'baseline' }];
  for (let cycle = 1; cycle <= 6; cycle += 1)
    phases.push({ cycle, phase: 'ready' }, { cycle, phase: 'closed' });
  for (const [index, identity] of phases.entries()) {
    const record = structuredClone(template);
    record.cycle = identity.cycle;
    record.phase = identity.phase;
    record.startedAtMs = index * 100;
    record.completedAtMs = index * 100 + 1;
    for (const [side, offset] of [['before', 0], ['after', 1]]) {
      const bound = record.boundary[side];
      bound.control.cycle = identity.cycle;
      bound.control.phase = identity.phase;
      bound.snapshot.cycle = identity.cycle;
      bound.snapshot.phase = identity.phase;
      bound.snapshot.capturedAtMonotonicMs = (index + 1) * 20_000 + offset;
      bound.snapshot.unmountedAtMonotonicMs = identity.phase === 'closed'
        ? (index + 1) * 20_000 - 10_000 : null;
    }
    records.push(record);
  }
  return { records, expected: f.expected };
}

test('complete phase series replays 13 ordered raw-bound snapshots but grants no release or cause verdict', async () => {
  const f = await completeSeries();
  const result = validateOwnerPairPhaseSeries(f.records, f.expected);
  assert.equal(result.snapshots, 13);
  assert.equal(result.cycles, 6);
  assert.equal(result.closedPssKiB.length, 6);
  assert.equal(result.closedRssKiB.length, 6);
  assert.deepEqual(result.bindings, bindings);
  assert.equal(result.releaseAcceptance, false);
  assert.equal(result.causeEstablished, false);
});

test('a counter regression between held phases cannot complete the paired diagnostic', async () => {
  const f = await completeSeries();
  for (const side of ['before', 'after'])
    f.records[4].boundary[side].snapshot.counters.WrapperBegin = 0;
  assert.throws(() => validateOwnerPairPhaseSeries(f.records, f.expected), /regressed/u);
});

test('an impossible native begin/end relation is rejected before memory sampling', async () => {
  const f = harness({
    beforeChange: value => {
      value.snapshot.counters.WrapperEnd = 2;
      return value;
    },
  });
  await assert.rejects(captureOwnerPairPhase(f), /exceeds/u);
  assert.equal(f.commands.length, 0);
  assert.equal(f.records.length, 0);
});

for (const [name, mutate] of [
  ['submission outcomes', value => { value.SubmissionThrew = 1; }],
  ['invocation outcomes', value => { value.InvocationThrew = 1; }],
  ['invocation completion', value => { value.InvocationSucceeded = 0; }],
]) test(`impossible ${name} are rejected before memory sampling`, async () => {
  const f = harness({
    beforeChange: value => {
      mutate(value.snapshot.counters);
      return value;
    },
  });
  await assert.rejects(captureOwnerPairPhase(f), /exceed/u);
  assert.equal(f.commands.length, 0);
  assert.equal(f.records.length, 0);
});

for (const [name, mutate] of [
  ['missing last close', records => { records.pop(); }],
  ['wrong cycle', records => { records[3].cycle = 1; }],
  ['changed PID', records => { records[5].processIdentity.pid = 12; }],
  ['counter drift', records => { records[4].boundary.after.snapshot.counters.WrapperEnd = 99; }],
  ['device clock reversal', records => { records[6].boundary.before.snapshot.capturedAtMonotonicMs = 1; }],
  ['missing raw memory', records => { records[7].raw.meminfo = ''; }],
  ['parsed memory substitution', records => { records[8].memory.pssKiB += 1; }],
  ['false release claim', records => { records[12].releaseAcceptance = true; }],
  ['changed APK binding', records => { records[4].bindings.hostApkSha256 = 'e'.repeat(64); }],
]) test(`incomplete or forged ${name} cannot complete the paired diagnostic`, async () => {
  const f = await completeSeries();
  mutate(f.records);
  assert.throws(() => validateOwnerPairPhaseSeries(f.records, f.expected));
});
