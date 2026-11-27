import assert from 'node:assert/strict';
import test from 'node:test';
import {
  OWNER_ATTEMPT_LIMIT_MS, OWNER_COUNTER_NAMES, OWNER_FIXTURE,
  decodeOwnerReadout, makeHeldOwnerBoundary, nextOwnerPhaseAfterAck,
  parseOwnerRunId, refreshHeldOwnerBoundary,
} from '../scripts/repository/android/retained-memory/diagnostic-host/owner-phase-protocol.mjs';

function readout({ pid = 11, started = 5000, wrapper = 0 } = {}) {
  const counts = OWNER_COUNTER_NAMES.map(name =>
    name === 'WrapperBegin' ? wrapper : 0);
  return {
    processId: pid,
    processStartedAtElapsedRealtimeMs: started,
    nativeSnapshot: JSON.stringify({
      attempts: 1, counts, invalid: false, revision: wrapper,
      stable: true, version: 1,
    }),
  };
}
function held(cycle, phase, timestamp, source = readout()) {
  return makeHeldOwnerBoundary({
    runId: 'fresh_owner_pair', arm: 'public-wrapper', cycle, phase,
    readout: source, capturedAtMonotonicMs: timestamp,
    unmountedAtMonotonicMs: phase === 'closed' ? timestamp - 10_000 : null,
  });
}

test('owner run and fixture identity match the fixed native diagnostic contract', () => {
  const startedAt = 1_779_000_000_000;
  const runId = `ownerpair_a1_${startedAt}_ABCDEFGH`;
  assert.deepEqual(parseOwnerRunId(runId, startedAt + 100),
    { startedAtEpochMs: startedAt });
  assert.equal(OWNER_FIXTURE.bytes, 5_242_908);
  assert.equal(OWNER_FIXTURE.sha256,
    'c16d0e5b00dcea85cd5a299928105d6528b0bf98ecc4723e51fe3e6816a86972');
  assert.throws(() => parseOwnerRunId(runId, startedAt + OWNER_ATTEMPT_LIMIT_MS),
    /expired/u);
  assert.throws(() => parseOwnerRunId(runId, startedAt - 5_001), /future/u);
  assert.throws(() => parseOwnerRunId('ownerpair_a2_wrong', startedAt), /invalid/u);
});

test('held owner protocol follows exactly baseline plus six ready/closed ACKs', () => {
  let phase = { cycle: 0, phase: 'baseline' };
  let count = 0;
  while (phase !== null) {
    const timestamp = 20_000 + count * 20_000;
    const boundary = held(phase.cycle, phase.phase, timestamp);
    assert.deepEqual(Object.keys(boundary).sort(), ['control', 'snapshot']);
    assert.equal(boundary.control.awaitingAck, true);
    assert.equal(boundary.snapshot.processId, boundary.control.processId);
    phase = nextOwnerPhaseAfterAck(boundary);
    count += 1;
  }
  assert.equal(count, 13);
});

test('host-requested refresh keeps the phase and process but advances counter time', () => {
  const before = held(1, 'ready', 20_000);
  const after = refreshHeldOwnerBoundary(before, readout({ wrapper: 1 }), 20_500);
  assert.deepEqual(after.control, before.control);
  assert.equal(after.snapshot.capturedAtMonotonicMs, 20_500);
  assert.equal(after.snapshot.counters.WrapperBegin, 1);
  assert.equal(before.snapshot.counters.WrapperBegin, 0);
  assert.deepEqual(nextOwnerPhaseAfterAck(after), { cycle: 1, phase: 'closed' });
});

test('closed phase cannot become visible before the ten-second unmount barrier', () => {
  assert.throws(() => makeHeldOwnerBoundary({
    runId: 'fresh_owner_pair', arm: 'direct-host', cycle: 1,
    phase: 'closed', readout: readout(), capturedAtMonotonicMs: 10_000,
    unmountedAtMonotonicMs: 1,
  }), /ten-second barrier/u);
});

test('refresh rejects stale time, changed process generation, and regressed counters', () => {
  const before = held(1, 'ready', 20_000, readout({ wrapper: 1 }));
  assert.throws(() => refreshHeldOwnerBoundary(before,
    readout({ wrapper: 1 }), 20_000), /newer held phase/u);
  assert.throws(() => refreshHeldOwnerBoundary(before,
    readout({ pid: 12, wrapper: 1 }), 20_001), /process or counters/u);
  assert.throws(() => refreshHeldOwnerBoundary(before,
    readout({ started: 5001, wrapper: 1 }), 20_001), /process or counters/u);
  assert.throws(() => refreshHeldOwnerBoundary(before,
    readout({ wrapper: 0 }), 20_001), /process or counters/u);
});

test('native owner readout rejects malformed and unbalanced counters', () => {
  const valid = readout();
  assert.deepEqual(Object.keys(decodeOwnerReadout(valid)).sort(),
    ['counters', 'processId', 'processStartedAtElapsedRealtimeMs']);
  assert.throws(() => decodeOwnerReadout({ ...valid, processId: 0 }),
    /invalid native owner readout/u);
  const malformed = JSON.parse(valid.nativeSnapshot);
  malformed.counts[OWNER_COUNTER_NAMES.indexOf('WrapperEnd')] = 1;
  malformed.revision = 1;
  assert.throws(() => decodeOwnerReadout({
    ...valid, nativeSnapshot: JSON.stringify(malformed),
  }), /exceeds/u);
});
