// Prospective test-tooling primitives only. These do not establish physical
// process coverage, artifact identity, cleanup, or release acceptance by themselves.
export const RETAINED_MEMORY_PROTOCOL = Object.freeze({
  warmupCycles: 5,
  measuredCycles: 50,
  closedDelayMs: 10_000,
  consecutiveRuns: 3,
});

function requireValue(condition, message) {
  if (!condition) throw new Error(message);
}

function timestamp(value) {
  requireValue(
    Number.isSafeInteger(value) && value >= 0,
    'invalid monotonic time'
  );
}

// The adapter must call every transition from actual host acknowledgements and
// an injected monotonic clock. A timer alone must never authorize reopening.
export function createRetainedMemoryBarrier({ runId, processIdentity }) {
  return createBarrier({ runId, processIdentity }, false);
}

// Fixed, diagnostic-only ownership workload. Never a shorter acceptance run.
export function createOwnershipDiagnosticBarrier({ runId, processIdentity }) {
  return createBarrier({ runId, processIdentity }, true);
}

function createBarrier({ runId, processIdentity }, ownershipDiagnostic) {
  requireValue(
    typeof runId === 'string' && /^[A-Za-z0-9_-]{1,64}$/u.test(runId),
    'invalid run identity'
  );
  requireValue(
    typeof processIdentity === 'string' && processIdentity.length > 0,
    'invalid process identity'
  );
  let phase = 'open';
  let cycle = 1;
  let lastTime = 0;
  let closedAt;
  let sampleStartedAt;
  let sampleCompletedAt;
  const records = [];

  function event(input, expectedPhase) {
    try {
      requireValue(phase === expectedPhase, 'invalid barrier phase');
      requireValue(input.runId === runId, 'foreign run acknowledgement');
      requireValue(
        input.cycle === cycle,
        'stale or foreign cycle acknowledgement'
      );
      requireValue(
        input.processIdentity === processIdentity,
        'process identity changed'
      );
      timestamp(input.atMs);
      requireValue(input.atMs >= lastTime, 'monotonic clock moved backwards');
      lastTime = input.atMs;
    } catch (error) {
      phase = 'failed';
      throw error;
    }
  }

  function transition(input, expectedPhase, action) {
    event(input, expectedPhase);
    try {
      return action();
    } catch (error) {
      phase = 'failed';
      throw error;
    }
  }

  return Object.freeze({
    close(input) {
      transition(input, 'open', () => {
        requireValue(
          input.cleanupComplete === true,
          'cleanup not acknowledged'
        );
        closedAt = input.atMs;
        phase = 'closed';
      });
    },
    beginSample(input) {
      transition(input, 'closed', () => {
        requireValue(
          input.atMs - closedAt >= RETAINED_MEMORY_PROTOCOL.closedDelayMs,
          'ten-second closed barrier not reached'
        );
        requireValue(
          input.hostStillClosed === true,
          'host reopened before sample'
        );
        sampleStartedAt = input.atMs;
        phase = 'sampling';
      });
    },
    completeSample(input) {
      transition(input, 'sampling', () => {
        requireValue(
          input.hostStillClosed === true,
          'host reopened during sample'
        );
        requireValue(
          input.coverageComplete === true,
          'incomplete process coverage'
        );
        sampleCompletedAt = input.atMs;
        phase = 'sampled';
      });
    },
    acknowledge(input) {
      return transition(input, 'sampled', () => {
        requireValue(
          input.hostStillClosed === true,
          'host reopened before acknowledgement'
        );
        const record = Object.freeze({
          cycle,
          phase:
            ownershipDiagnostic ? 'diagnostic' :
            cycle <= RETAINED_MEMORY_PROTOCOL.warmupCycles
              ? 'warmup'
              : 'measured',
          closedAtMs: closedAt,
          sampleStartedAtMs: sampleStartedAt,
          sampleCompletedAtMs: sampleCompletedAt,
          acknowledgedAtMs: input.atMs,
        });
        records.push(record);
        cycle += 1;
        phase = cycle > (ownershipDiagnostic ? 6 : 55) ? 'complete' : 'open';
        return record;
      });
    },
    abort() {
      phase = 'failed';
    },
    snapshot() {
      return { phase, cycle, records: [...records] };
    },
  });
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return (sorted[4] + sorted[5]) / 2;
}

// One complete measured series, after separately retained five-cycle warm-up.
// The caller must supply the correct family budget and separately verify the
// 10-second post-close delta against its preregistered pre-run baseline.
export function evaluateRetainedMemoryTrend(values) {
  requireValue(
    Array.isArray(values) && values.length === 50,
    'expected 50 measurements'
  );
  requireValue(
    Array.from({ length: 50 }, (_, index) => index).every(
      (index) =>
        Object.hasOwn(values, index) &&
        Number.isSafeInteger(values[index]) &&
        values[index] >= 0 &&
        values[index] <= 2 ** 40
    ),
    'invalid memory measurement'
  );
  let numerator = 0;
  let denominator = 0;
  for (let index = 0; index < 50; index += 1) {
    // Integer centered weights avoid subtracting a rounded mean at the strict
    // zero-slope boundary. The bounded 50-value input keeps sums exactly safe.
    const weight = 2 * index - 49;
    numerator += weight * values[index];
    denominator += weight * weight;
  }
  const slope = (2 * numerator) / denominator;
  const firstMedian = median(values.slice(0, 10));
  const finalMedian = median(values.slice(-10));
  return Object.freeze({
    claim: 'SINGLE_SERIES_TREND_ONLY_NOT_RELEASE_ACCEPTANCE',
    passed: slope <= 0 && finalMedian <= firstMedian,
    slopePerCycle: slope,
    firstTenMedian: firstMedian,
    finalTenMedian: finalMedian,
  });
}
