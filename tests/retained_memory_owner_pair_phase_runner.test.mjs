import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { createOwnerPairPhaseRunner } from
  '../scripts/repository/android/retained-memory/owner-pair-phase-runner.mjs';
import { createOwnerPairArtifactFixture } from
  './helpers/owner_pair_artifact_fixture.mjs';

const packageName = 'nitrofileviewer.example.ownershippaired';
const phases = [{ cycle: 0, phase: 'baseline' }];
for (let cycle = 1; cycle <= 6; cycle += 1)
  phases.push({ cycle, phase: 'ready' }, { cycle, phase: 'closed' });
const stat = '11 (synthetic) S ' + Array(18).fill('0').join(' ') + ' 123';
const status = 'Pid:\t11\nUid:\t10001\t10001\t10001\t10001\n';
const meminfo = '** MEMINFO in pid 11 [' + packageName + '] **\n' +
  ' Pss Private Private SwapPss Rss Heap Heap Heap\n' +
  ' Total Dirty Clean Dirty Total Size Alloc Free\n' +
  ' Native Heap 8813 8788 4 19 9844 20340 14374 1912\n' +
  'TOTAL PSS: 101680 TOTAL RSS: 206136\n';

async function harness(t, { failPersistAt = -1, regressAt = -1,
  tamperFinal = false, failAckAt = -1, failHeldAt = -1,
  timeJumpAt = -1 } = {}) {
  const artifactRegistration = await createOwnerPairArtifactFixture(t);
  const expected = Object.freeze({
    runId: 'fresh_owner_pair', arm: 'public-wrapper', packageName,
    bindings: artifactRegistration.bindings,
    process: {
      pid: 11, uid: 10001, startTicks: 123,
      moduleInitializedAtElapsedRealtimeMs: 5000,
    },
  });
  const events = [];
  const records = [];
  let active = -1;
  let boundaryReads = 0;
  let next = 0;
  let hostTime = 0;
  const client = { text: async args => {
    events.push(`command:${active}:${args[1]}`);
    if (args[1] === 'cat' && args[2].endsWith('/stat')) return stat;
    if (args[1] === 'cat' && args[2].endsWith('/status')) return status;
    if (args[1] === 'dumpsys' && args[2] === 'meminfo') return meminfo;
    throw Error('unexpected synthetic command');
  } };
  const awaitHeldPhase = async selected => {
    active = next++;
    boundaryReads = 0;
    assert.deepEqual({ cycle: selected.cycle, phase: selected.phase }, phases[active]);
    events.push(`held:${active}`);
    if (active === failHeldAt) throw Error('synthetic held-barrier failure');
  };
  const readBoundary = async selected => {
    const phase = phases[active];
    assert.deepEqual({ cycle: selected.cycle, phase: selected.phase }, phase);
    boundaryReads += 1;
    const capturedAt = (active + 1) * 20_000 + boundaryReads;
    events.push(`boundary:${active}:${boundaryReads}`);
    return {
      control: {
        runId: expected.runId, arm: expected.arm, cycle: phase.cycle,
        phase: phase.phase, awaitingAck: true, processId: 11,
        processStartedAtElapsedRealtimeMs: 5000,
      },
      snapshot: {
        arm: expected.arm, cycle: phase.cycle, phase: phase.phase,
        processId: 11, processStartedAtElapsedRealtimeMs: 5000,
        capturedAtMonotonicMs: capturedAt,
        unmountedAtMonotonicMs: phase.phase === 'closed'
          ? (active + 1) * 20_000 - 10_000 : null,
        stable: true, invalid: false,
        counters: {
          InvocationBegin: 0, InvocationEnd: 0, InvocationSucceeded: 0,
          InvocationThrew: 0, JobEnvelopeBegin: 0, JobEnvelopeEnd: 0,
          PropsBegin: 0, PropsEnd: 0, StateBegin: 0, StateEnd: 0,
          SubmissionBegin: 0, SubmissionReturned: 0, SubmissionThrew: 0,
          WrapperBegin: active === regressAt ? 0 : active,
          WrapperEnd: 0,
        },
      },
    };
  };
  const persist = async (_name, record) => {
    events.push(`persist:${active}`);
    records.push(structuredClone(record));
    if (active === failPersistAt) throw Error('synthetic persistence failure');
    if (tamperFinal && active === 12) record.releaseAcceptance = true;
  };
  const acknowledge = async (selected, record) => {
    assert.deepEqual({ cycle: selected.cycle, phase: selected.phase }, phases[active]);
    assert.equal(record.releaseAcceptance, false);
    assert.equal(records.length, active + 1);
    events.push(`ack:${active}`);
    return active !== failAckAt;
  };
  const runner = createOwnerPairPhaseRunner({
    client, expected, artifactRegistration,
    awaitHeldPhase, readBoundary, persist, acknowledge,
    now: () => (active >= timeJumpAt && timeJumpAt >= 0
      ? 1_300_000 : 0) + hostTime++,
  });
  return { runner, events, records, expected, artifactRegistration };
}

test('one-shot runner verifies bytes, persists, and replays all 13 phases before ACKs', async t => {
  const f = await harness(t);
  const result = await f.runner.execute();
  assert.equal(result.snapshots, 13);
  assert.equal(result.cycles, 6);
  assert.deepEqual(result.bindings, f.expected.bindings);
  assert.equal(result.releaseAcceptance, false);
  assert.equal(result.causeEstablished, false);
  assert.equal(f.records.length, 13);
  assert.equal(f.events.filter(x => x.startsWith('command:')).length, 65);
  assert.equal(f.events.filter(x => x.startsWith('ack:')).length, 13);
  for (let index = 0; index < 13; index += 1) {
    assert(f.events.indexOf(`persist:${index}`) < f.events.indexOf(`ack:${index}`));
    if (index < 12)
      assert(f.events.indexOf(`ack:${index}`) < f.events.indexOf(`held:${index + 1}`));
  }
  await assert.rejects(f.runner.execute(), /spent/u);
});

test('persistence failure leaves the current phase unacknowledged and registration spent', async t => {
  const f = await harness(t, { failPersistAt: 2 });
  await assert.rejects(f.runner.execute(), /persistence failure/u);
  assert.equal(f.records.length, 3);
  assert.deepEqual(f.events.filter(x => x.startsWith('ack:')), ['ack:0', 'ack:1']);
  await assert.rejects(f.runner.execute(), /spent/u);
});

test('counter regression stops before ACK even when the current record was saved', async t => {
  const f = await harness(t, { regressAt: 4 });
  await assert.rejects(f.runner.execute(), /regressed/u);
  assert.equal(f.records.length, 5);
  assert.equal(f.events.filter(x => x.startsWith('ack:')).length, 4);
});

test('complete replay failure cannot issue the final ACK', async t => {
  const f = await harness(t, { tamperFinal: true });
  await assert.rejects(f.runner.execute(), /foreign or missing/u);
  assert.equal(f.records.length, 13);
  assert.equal(f.events.filter(x => x.startsWith('ack:')).length, 12);
});

test('failed ACK stops the one-shot sequence without beginning a later phase', async t => {
  const f = await harness(t, { failAckAt: 3 });
  await assert.rejects(f.runner.execute(), /acknowledgement rejected/u);
  assert.equal(f.records.length, 4);
  assert.equal(f.events.filter(x => x.startsWith('held:')).length, 4);
});

test('held-barrier failure cannot sample or ACK that phase', async t => {
  const f = await harness(t, { failHeldAt: 2 });
  await assert.rejects(f.runner.execute(), /held-barrier failure/u);
  assert.equal(f.records.length, 2);
  assert.deepEqual(f.events.filter(x => x.startsWith('ack:')), ['ack:0', 'ack:1']);
  assert(!f.events.some(x => x.startsWith('command:2:')));
});

test('overall deadline stops before a late phase can sample or ACK', async t => {
  const f = await harness(t, { timeJumpAt: 0 });
  await assert.rejects(f.runner.execute(), /twenty minutes/u);
  assert.equal(f.records.length, 0);
  assert(!f.events.some(x => x.startsWith('command:')));
  assert(!f.events.some(x => x.startsWith('ack:')));
});

test('a changed APK spends the run before acquiring or ACKing its first phase', async t => {
  const f = await harness(t);
  const file = path.join(f.artifactRegistration.repositoryRoot,
    f.artifactRegistration.artifacts.hostApk.path);
  const bytes = await readFile(file);
  bytes[0] ^= 1;
  await writeFile(file, bytes);
  await assert.rejects(f.runner.execute(), /hash mismatch/u);
  assert.deepEqual(f.events, []);
  await assert.rejects(f.runner.execute(), /spent/u);
});
