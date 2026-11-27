import assert from 'node:assert/strict';
import test from 'node:test';
import { createOwnerPairPhaseRunner } from
  '../scripts/repository/android/retained-memory/owner-pair-phase-runner.mjs';
import { createOwnerPairPhaseLiveHooks } from
  '../scripts/repository/android/retained-memory/owner-pair-phase-live-hooks.mjs';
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
const escape = value => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
const node = (label, attrs = '') =>
  `<node text="" content-desc="${escape(label)}" ${attrs}/>`;
const button = (label, bounds) => node(label,
  `clickable="true" enabled="true" bounds="${bounds}"`);

test('registered producer, live UI hooks, capture and one-shot replay agree on all 13 phases', async t => {
  const artifactRegistration = await createOwnerPairArtifactFixture(t);
  const expected = {
    runId: 'fresh_owner_pair', arm: 'public-wrapper', packageName,
    bindings: artifactRegistration.bindings,
    process: { pid: 11, uid: 10001, startTicks: 123,
      moduleInitializedAtElapsedRealtimeMs: 5000 },
  };
  let index = 0;
  let capturedAt = 20_000;
  let ackCount = 0;
  let refreshCount = 0;
  let hostTime = 0;
  let terminal = null;
  const records = [];
  const currentBoundary = () => {
    const { cycle, phase } = phases[index];
    const counters = {
      InvocationBegin: 0, InvocationEnd: 0, InvocationSucceeded: 0,
      InvocationThrew: 0, JobEnvelopeBegin: 0, JobEnvelopeEnd: 0,
      PropsBegin: 0, PropsEnd: 0, StateBegin: 0, StateEnd: 0,
      SubmissionBegin: 0, SubmissionReturned: 0, SubmissionThrew: 0,
      WrapperBegin: index, WrapperEnd: 0,
    };
    return {
      control: { runId: expected.runId, arm: expected.arm, cycle, phase,
        awaitingAck: true, processId: 11,
        processStartedAtElapsedRealtimeMs: 5000 },
      snapshot: { arm: expected.arm, cycle, phase, processId: 11,
        processStartedAtElapsedRealtimeMs: 5000, capturedAtMonotonicMs: capturedAt,
        unmountedAtMonotonicMs: phase === 'closed'
          ? (index + 1) * 20_000 - 10_000 : null,
        stable: true, invalid: false, counters },
    };
  };
  const hierarchy = () => `<hierarchy>${terminal === null
    ? [node(`NFV_OWNER_PHASE ${JSON.stringify(currentBoundary())}`),
      button('Refresh owner counters', '[10,20][50,60]'),
      button('Acknowledge owner phase', '[60,20][100,60]')].join('')
    : node(`NFV_OWNER_TERMINAL ${JSON.stringify(terminal)}`)
  }</hierarchy>`;
  const client = { text: async args => {
    if (args.join(' ') === 'exec-out uiautomator dump /dev/tty') return hierarchy();
    if (args.join(' ') === 'shell input tap 30 40') {
      capturedAt += 1;
      refreshCount += 1;
      return '';
    }
    if (args.join(' ') === 'shell input tap 80 40') {
      ackCount += 1;
      if (index === phases.length - 1) {
        terminal = {
          schemaVersion: 1, status: 'complete', diagnosticOnly: true,
          releaseAcceptance: false, runId: expected.runId, arm: expected.arm,
          processId: 11, processStartedAtElapsedRealtimeMs: 5000,
          completedAtMonotonicMs: capturedAt + 1,
        };
      } else {
        index += 1;
        capturedAt = (index + 1) * 20_000;
      }
      return '';
    }
    if (args[1] === 'cat' && args[2].endsWith('/stat')) return stat;
    if (args[1] === 'cat' && args[2].endsWith('/status')) return status;
    if (args[1] === 'dumpsys' && args[2] === 'meminfo') return meminfo;
    throw new Error('unexpected synthetic command');
  } };
  const ui = createOwnerPairPhaseLiveHooks({ client,
    now: () => hostTime++, pause: async () => {} });
  const runner = createOwnerPairPhaseRunner({
    client, expected, artifactRegistration,
    awaitHeldPhase: ui.awaitHeldPhase,
    readBoundary: ui.readBoundary,
    acknowledge: ui.acknowledge,
    persist: async (_name, record) => { records.push(record); },
    now: () => hostTime++,
  });
  const result = await runner.execute();
  assert.equal(result.releaseAcceptance, false);
  assert.equal(result.snapshots, 13);
  assert.equal(records.length, 13);
  assert.equal(refreshCount, 26);
  assert.equal(ackCount, 13);
  assert.equal(ui.terminalMarker().status, 'complete');
  await assert.rejects(runner.execute(), /spent/u);
});
