import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createRetainedMemoryBarrier,
  createOwnershipDiagnosticBarrier,
  evaluateRetainedMemoryTrend,
} from '../scripts/repository/android/retained-memory-protocol.mjs';

const identity = {
  runId: 'synthetic-run',
  processIdentity: 'synthetic-process-generation',
};
const input = (cycle, atMs, extra = {}) => ({
  ...identity,
  cycle,
  atMs,
  ...extra,
});

test('ownership barrier completes exactly six diagnostic cycles without changing acceptance defaults', () => {
  const short = createOwnershipDiagnosticBarrier(identity);
  const full = createRetainedMemoryBarrier({ ...identity, cycles: 6, ownershipDiagnostic: true });
  for (let cycle = 1; cycle <= 6; cycle++) {
    for (const barrier of [short, full]) {
      const time = cycle * 20_000;
      barrier.close(input(cycle, time, { cleanupComplete: true }));
      barrier.beginSample(input(cycle, time + 10_000, { hostStillClosed: true }));
      barrier.completeSample(input(cycle, time + 10_050, { hostStillClosed: true, coverageComplete: true }));
      barrier.acknowledge(input(cycle, time + 10_100, { hostStillClosed: true }));
    }
  }
  assert.equal(short.snapshot().phase, 'complete');
  assert.equal(full.snapshot().phase, 'open');
  assert.equal(short.snapshot().records.length, 6);
  assert(short.snapshot().records.every(r => r.phase === 'diagnostic'));
  assert.equal(full.snapshot().records.filter(r => r.phase === 'measured').length, 1);
  assert.throws(() => short.close(input(7, 140_000, { cleanupComplete: true })));
  assert.throws(() => evaluateRetainedMemoryTrend(Array(6).fill(0)), /50 measurements/u);
});

test('ownership diagnostic retains ten-second delay and irreversible abort', () => {
  const barrier = createOwnershipDiagnosticBarrier(identity);
  barrier.close(input(1, 0, { cleanupComplete: true }));
  assert.throws(() => barrier.beginSample(input(1, 9999, { hostStillClosed: true })), /ten-second/u);
  assert.equal(barrier.snapshot().phase, 'failed');
  assert.throws(() => barrier.beginSample(input(1, 10_000, { hostStillClosed: true })));
});

test('55 complete cycles retain five warmups and fifty measured barriers', () => {
  const barrier = createRetainedMemoryBarrier(identity);
  for (let cycle = 1; cycle <= 55; cycle += 1) {
    const time = cycle * 20_000;
    barrier.close(input(cycle, time, { cleanupComplete: true }));
    barrier.beginSample(input(cycle, time + 10_000, { hostStillClosed: true }));
    barrier.completeSample(
      input(cycle, time + 10_050, {
        hostStillClosed: true,
        coverageComplete: true,
      })
    );
    barrier.acknowledge(input(cycle, time + 10_100, { hostStillClosed: true }));
  }
  const state = barrier.snapshot();
  assert.equal(state.phase, 'complete');
  assert.equal(
    state.records.filter((record) => record.phase === 'warmup').length,
    5
  );
  assert.equal(
    state.records.filter((record) => record.phase === 'measured').length,
    50
  );
  assert.equal(
    state.records[0].sampleStartedAtMs - state.records[0].closedAtMs,
    10_000
  );
  assert.throws(() =>
    barrier.close(input(56, 2_000_000, { cleanupComplete: true }))
  );
});

test('early sampling irreversibly fails the barrier', () => {
  const barrier = createRetainedMemoryBarrier(identity);
  barrier.close(input(1, 100, { cleanupComplete: true }));
  assert.throws(
    () => barrier.beginSample(input(1, 10_099, { hostStillClosed: true })),
    /ten-second/
  );
  assert.equal(barrier.snapshot().phase, 'failed');
  assert.throws(() =>
    barrier.beginSample(input(1, 20_000, { hostStillClosed: true }))
  );
});

test('late sampling records actual time without backdating', () => {
  const barrier = createRetainedMemoryBarrier(identity);
  barrier.close(input(1, 100, { cleanupComplete: true }));
  barrier.beginSample(input(1, 15_000, { hostStillClosed: true }));
  barrier.completeSample(
    input(1, 15_100, { hostStillClosed: true, coverageComplete: true })
  );
  assert.equal(
    barrier.acknowledge(input(1, 15_200, { hostStillClosed: true }))
      .sampleStartedAtMs,
    15_000
  );
});

for (const [label, override] of [
  ['foreign run', { runId: 'other' }],
  ['stale cycle', { cycle: 0 }],
  ['changed process', { processIdentity: 'other' }],
  ['bad clock', { atMs: NaN }],
  ['cleanup missing', { cleanupComplete: false }],
]) {
  test(`${label} fails closed`, () => {
    const barrier = createRetainedMemoryBarrier(identity);
    assert.throws(() =>
      barrier.close(input(1, 100, { cleanupComplete: true, ...override }))
    );
    assert.equal(barrier.snapshot().phase, 'failed');
  });
}

test('reopening, missing coverage and premature acknowledgement are rejected', () => {
  for (const failure of ['reopen', 'coverage', 'ack']) {
    const barrier = createRetainedMemoryBarrier(identity);
    barrier.close(input(1, 100, { cleanupComplete: true }));
    barrier.beginSample(input(1, 10_100, { hostStillClosed: true }));
    if (failure === 'ack') {
      assert.throws(() =>
        barrier.acknowledge(input(1, 10_200, { hostStillClosed: true }))
      );
    } else {
      assert.throws(() =>
        barrier.completeSample(
          input(1, 10_200, {
            hostStillClosed: failure !== 'reopen',
            coverageComplete: failure !== 'coverage',
          })
        )
      );
    }
    assert.equal(barrier.snapshot().phase, 'failed');
  }
});

test('timeout adapter abort cannot later produce a completed barrier', () => {
  const barrier = createRetainedMemoryBarrier(identity);
  barrier.abort();
  assert.throws(() => barrier.close(input(1, 100, { cleanupComplete: true })));
});

test('flat and decreasing trends pass only the scoped trend rule', () => {
  for (const values of [
    Array(50).fill(100),
    Array.from({ length: 50 }, (_, i) => 100 - i),
  ]) {
    const result = evaluateRetainedMemoryTrend(values);
    assert.equal(result.passed, true);
    assert.match(result.claim, /NOT_RELEASE_ACCEPTANCE/);
  }
});

test('increasing trend fails even far below historical slope budget', () => {
  assert.equal(
    evaluateRetainedMemoryTrend(Array.from({ length: 50 }, (_, i) => 100 + i))
      .passed,
    false
  );
});

test('incomplete, nonnumeric and unbounded measurements cannot pass', () => {
  for (const values of [
    [],
    Array(49).fill(1),
    Array(51).fill(1),
    Array(50).fill(NaN),
    Array(50).fill(-1),
    Array(50).fill('1'),
    Array(50).fill(2 ** 41),
  ]) {
    assert.throws(() => evaluateRetainedMemoryTrend(values));
  }
});

test('sparse samples are rejected rather than returning NaN metrics', () => {
  assert.throws(() => evaluateRetainedMemoryTrend(Array(50)), /invalid memory/);
  const values = Array(50).fill(1);
  delete values[20];
  assert.throws(() => evaluateRetainedMemoryTrend(values), /invalid memory/);
});

test('backwards clock and malformed events irreversibly fail', () => {
  for (const event of [
    null,
    undefined,
    input(1, 99, { hostStillClosed: true }),
  ]) {
    const barrier = createRetainedMemoryBarrier(identity);
    barrier.close(input(1, 100, { cleanupComplete: true }));
    assert.throws(() => barrier.beginSample(event));
    assert.equal(barrier.snapshot().phase, 'failed');
  }
  assert.throws(() => createRetainedMemoryBarrier(null));
  assert.throws(() => createRetainedMemoryBarrier(undefined));
});

test('median growth independently fails despite a negative whole-series slope', () => {
  const values = [
    ...Array(10).fill(100),
    ...Array(10).fill(1000),
    ...Array(20).fill(0),
    ...Array(10).fill(101),
  ];
  const result = evaluateRetainedMemoryTrend(values);
  assert.ok(result.slopePerCycle < 0);
  assert.ok(result.finalTenMedian > result.firstTenMedian);
  assert.equal(result.passed, false);
});

test('positive whole-series slope fails despite flat endpoint medians', () => {
  const values = [
    ...Array(20).fill(100),
    ...Array(20).fill(1000),
    ...Array(10).fill(100),
  ];
  const result = evaluateRetainedMemoryTrend(values);
  assert.equal(result.firstTenMedian, result.finalTenMedian);
  assert.ok(result.slopePerCycle > 0);
  assert.equal(result.passed, false);
});

test('symmetric noisy samples have an exact zero slope without a tolerance', () => {
  const half = Array.from({ length: 25 }, (_, index) => 2 ** 39 + (index % 3));
  const result = evaluateRetainedMemoryTrend([...half, ...half.toReversed()]);
  assert.equal(result.slopePerCycle, 0);
  assert.equal(result.passed, true);
});
