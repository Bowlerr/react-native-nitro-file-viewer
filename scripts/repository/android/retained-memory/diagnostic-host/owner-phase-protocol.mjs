// Pure React Native/host test contract. No Node or device APIs are imported.
// The app holds each phase until the host issues one explicit UI ACK.
export const OWNER_PHASE_CYCLES = 6;
export const OWNER_CLOSED_DELAY_MS = 10_000;
export const OWNER_READY_TIMEOUT_MS = 180_000;
export const OWNER_ATTEMPT_LIMIT_MS = 20 * 60 * 1000;
export const OWNER_FIXTURE = Object.freeze({
  name: 'benchmark-text-5mb.txt',
  bytes: 5_242_908,
  sha256: 'c16d0e5b00dcea85cd5a299928105d6528b0bf98ecc4723e51fe3e6816a86972',
});
export const OWNER_COUNTER_NAMES = Object.freeze([
  'WrapperBegin', 'WrapperEnd', 'PropsBegin', 'PropsEnd',
  'StateBegin', 'StateEnd', 'JobEnvelopeBegin', 'JobEnvelopeEnd',
  'SubmissionBegin', 'SubmissionReturned', 'SubmissionThrew',
  'InvocationBegin', 'InvocationEnd', 'InvocationSucceeded',
  'InvocationThrew',
]);

function check(ok, message) { if (!ok) throw new Error(message); }
function exactKeys(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every(key => Object.hasOwn(value, key));
}
function integer(value, minimum = 0) {
  return Number.isSafeInteger(value) && value >= minimum;
}
function finiteTime(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}
export function parseOwnerRunId(runId, nowEpochMs = Date.now()) {
  check(typeof runId === 'string' && integer(nowEpochMs),
    'invalid owner run ID or clock');
  const match = /^ownerpair_a1_(\d{13})_([A-Za-z0-9]{8,24})$/u.exec(runId);
  check(match !== null, 'invalid owner run ID');
  const startedAtEpochMs = Number(match[1]);
  check(integer(startedAtEpochMs) &&
    startedAtEpochMs <= nowEpochMs + 5_000 &&
    nowEpochMs - startedAtEpochMs < OWNER_ATTEMPT_LIMIT_MS,
  'owner run ID expired or future-dated');
  return { startedAtEpochMs };
}
function validPhase(cycle, phase) {
  return (cycle === 0 && phase === 'baseline') ||
    (integer(cycle, 1) && cycle <= OWNER_PHASE_CYCLES &&
      (phase === 'ready' || phase === 'closed'));
}
function counterRelations(counters) {
  for (const [begin, end] of [
    ['WrapperBegin', 'WrapperEnd'], ['PropsBegin', 'PropsEnd'],
    ['StateBegin', 'StateEnd'], ['JobEnvelopeBegin', 'JobEnvelopeEnd'],
    ['InvocationBegin', 'InvocationEnd'],
  ]) check(counters[end] <= counters[begin], `${end} exceeds ${begin}`);
  check(counters.SubmissionReturned + counters.SubmissionThrew <=
    counters.SubmissionBegin, 'submission outcomes exceed submissions');
  check(counters.InvocationSucceeded + counters.InvocationThrew <=
    counters.InvocationBegin, 'invocation outcomes exceed begins');
  check(counters.InvocationEnd <=
    counters.InvocationSucceeded + counters.InvocationThrew,
  'invocation ends exceed outcomes');
}

export function decodeOwnerReadout(readout) {
  check(exactKeys(readout, ['nativeSnapshot', 'processId',
    'processStartedAtElapsedRealtimeMs']) &&
    integer(readout.processId, 1) &&
    integer(readout.processStartedAtElapsedRealtimeMs, 1) &&
    typeof readout.nativeSnapshot === 'string' &&
    readout.nativeSnapshot.length <= 4096,
  'invalid native owner readout');
  const native = JSON.parse(readout.nativeSnapshot);
  check(exactKeys(native, ['attempts', 'counts', 'invalid', 'revision',
    'stable', 'version']) && native.version === 1 &&
    native.stable === true && native.invalid === false &&
    integer(native.attempts, 1) && native.attempts <= 8 &&
    integer(native.revision) && native.revision < 10_000_000 &&
    Array.isArray(native.counts) &&
    native.counts.length === OWNER_COUNTER_NAMES.length &&
    native.counts.every(count => integer(count) && count < 10_000_000) &&
    native.counts.reduce((sum, count) => sum + count, 0) === native.revision,
  'invalid native owner counters');
  const counters = Object.fromEntries(
    OWNER_COUNTER_NAMES.map((name, index) => [name, native.counts[index]]));
  counterRelations(counters);
  return {
    processId: readout.processId,
    processStartedAtElapsedRealtimeMs:
      readout.processStartedAtElapsedRealtimeMs,
    counters,
  };
}

export function makeHeldOwnerBoundary({
  runId, arm, cycle, phase, readout, capturedAtMonotonicMs,
  unmountedAtMonotonicMs,
}) {
  check(typeof runId === 'string' && /^[A-Za-z0-9_-]{1,64}$/u.test(runId) &&
    (arm === 'public-wrapper' || arm === 'direct-host') &&
    validPhase(cycle, phase) && finiteTime(capturedAtMonotonicMs),
  'invalid owner held-phase identity');
  if (phase === 'closed') {
    check(finiteTime(unmountedAtMonotonicMs) &&
      capturedAtMonotonicMs - unmountedAtMonotonicMs >= OWNER_CLOSED_DELAY_MS,
    'closed phase was exposed before its ten-second barrier');
  } else check(unmountedAtMonotonicMs === null,
    'non-closed phase has an unmount timestamp');
  const decoded = decodeOwnerReadout(readout);
  const process = {
    processId: decoded.processId,
    processStartedAtElapsedRealtimeMs:
      decoded.processStartedAtElapsedRealtimeMs,
  };
  return {
    control: {
      runId, arm, cycle, phase, awaitingAck: true, ...process,
    },
    snapshot: {
      arm, cycle, phase, ...process, capturedAtMonotonicMs,
      unmountedAtMonotonicMs, stable: true, invalid: false,
      counters: decoded.counters,
    },
  };
}

// A host-requested refresh takes a fresh native counter reading while keeping
// the same phase held. No automatic polling is used during memory samples.
export function refreshHeldOwnerBoundary(previous, readout,
  capturedAtMonotonicMs) {
  check(exactKeys(previous, ['control', 'snapshot']) &&
    previous.control?.awaitingAck === true &&
    finiteTime(capturedAtMonotonicMs) &&
    capturedAtMonotonicMs > previous.snapshot?.capturedAtMonotonicMs,
  'owner refresh requires a newer held phase');
  const next = makeHeldOwnerBoundary({
    runId: previous.control.runId, arm: previous.control.arm,
    cycle: previous.control.cycle, phase: previous.control.phase,
    readout, capturedAtMonotonicMs,
    unmountedAtMonotonicMs: previous.snapshot.unmountedAtMonotonicMs,
  });
  check(next.control.processId === previous.control.processId &&
    next.control.processStartedAtElapsedRealtimeMs ===
      previous.control.processStartedAtElapsedRealtimeMs &&
    OWNER_COUNTER_NAMES.every(name =>
      next.snapshot.counters[name] >= previous.snapshot.counters[name]),
  'owner process or counters changed inconsistently during held phase');
  return next;
}

export function nextOwnerPhaseAfterAck(boundary) {
  check(exactKeys(boundary, ['control', 'snapshot']) &&
    boundary.control?.awaitingAck === true &&
    validPhase(boundary.control.cycle, boundary.control.phase),
  'ACK requires one held owner phase');
  const { cycle, phase } = boundary.control;
  if (phase === 'baseline') return { cycle: 1, phase: 'ready' };
  if (phase === 'ready') return { cycle, phase: 'closed' };
  return cycle === OWNER_PHASE_CYCLES
    ? null : { cycle: cycle + 1, phase: 'ready' };
}
