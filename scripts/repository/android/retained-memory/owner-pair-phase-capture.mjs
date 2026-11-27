import { performance } from 'node:perf_hooks';
import { isDeepStrictEqual } from 'node:util';
import { parseMemory } from './collector.mjs';
import { parseProcessIdentity } from './process-scope.mjs';

const COUNTER_NAMES = Object.freeze([
  'InvocationBegin', 'InvocationEnd', 'InvocationSucceeded', 'InvocationThrew',
  'JobEnvelopeBegin', 'JobEnvelopeEnd', 'PropsBegin', 'PropsEnd', 'StateBegin',
  'StateEnd', 'SubmissionBegin', 'SubmissionReturned', 'SubmissionThrew',
  'WrapperBegin', 'WrapperEnd',
]);
const BINDING_KEYS = Object.freeze([
  'hostApkSha256', 'packageSha256', 'fixtureSha256',
  'sourceManifestSha256',
]);
const CLAIM = 'PHASE_BOUND_OWNER_MEMORY_DIAGNOSTIC_ONLY';
const MAX_CAPTURE_MS = 30_000;
function check(ok, message) { if (!ok) throw new Error(message); }
function integer(value, minimum = 0) {
  return Number.isSafeInteger(value) && value >= minimum;
}
function finiteTime(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}
function exactKeys(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    isDeepStrictEqual(Object.keys(value).sort(), [...keys].sort());
}

function validateCounterRelations(counters) {
  for (const [begin, end] of [
    ['WrapperBegin', 'WrapperEnd'], ['PropsBegin', 'PropsEnd'],
    ['StateBegin', 'StateEnd'], ['JobEnvelopeBegin', 'JobEnvelopeEnd'],
    ['InvocationBegin', 'InvocationEnd'],
  ]) check(counters[end] <= counters[begin], `${end} exceeds ${begin}`);
  check(counters.SubmissionReturned + counters.SubmissionThrew <=
    counters.SubmissionBegin, 'submission outcomes exceed submissions');
  check(counters.InvocationSucceeded + counters.InvocationThrew <=
    counters.InvocationBegin, 'invocation outcomes exceed invocation begins');
  check(counters.InvocationEnd <=
    counters.InvocationSucceeded + counters.InvocationThrew,
  'invocation ends exceed recorded outcomes');
}

export function validateOwnerPairExpected(value) {
  check(exactKeys(value, ['runId', 'arm', 'cycle', 'phase', 'packageName',
    'process', 'bindings']), 'invalid owner phase identity');
  check(typeof value.runId === 'string' && /^[A-Za-z0-9_-]{1,64}$/u.test(value.runId),
    'invalid owner run ID');
  check(['public-wrapper', 'direct-host'].includes(value.arm), 'invalid owner arm');
  check((value.phase === 'baseline' && value.cycle === 0) ||
    (['ready', 'closed'].includes(value.phase) && integer(value.cycle, 1) && value.cycle <= 6),
  'invalid owner phase or cycle');
  check(typeof value.packageName === 'string' &&
    /^[A-Za-z][A-Za-z0-9_.]{2,127}$/u.test(value.packageName), 'invalid owner package');
  check(exactKeys(value.bindings, BINDING_KEYS) &&
    BINDING_KEYS.every(name => typeof value.bindings[name] === 'string' &&
      /^[0-9a-f]{64}$/u.test(value.bindings[name])),
  'invalid owner artifact binding');
  const process = value.process;
  check(exactKeys(process, ['pid', 'uid', 'startTicks',
    'moduleInitializedAtElapsedRealtimeMs']) &&
    integer(process.pid, 1) && integer(process.uid) &&
    integer(process.startTicks, 1) &&
    integer(process.moduleInitializedAtElapsedRealtimeMs, 1),
  'invalid owner process identity');
  return structuredClone(value);
}

function validateBoundary(value, expected) {
  check(exactKeys(value, ['control', 'snapshot']), 'invalid owner boundary envelope');
  const control = value.control;
  check(exactKeys(control, ['runId', 'arm', 'cycle', 'phase', 'awaitingAck',
    'processId', 'processStartedAtElapsedRealtimeMs']) &&
    control.runId === expected.runId && control.arm === expected.arm &&
    control.cycle === expected.cycle && control.phase === expected.phase &&
    control.awaitingAck === true && control.processId === expected.process.pid &&
    control.processStartedAtElapsedRealtimeMs ===
      expected.process.moduleInitializedAtElapsedRealtimeMs,
  'host is not holding the expected owner phase');
  const snapshot = value.snapshot;
  check(exactKeys(snapshot, ['arm', 'cycle', 'phase', 'processId',
    'processStartedAtElapsedRealtimeMs', 'capturedAtMonotonicMs',
    'unmountedAtMonotonicMs', 'stable', 'invalid', 'counters']) &&
    snapshot.arm === expected.arm && snapshot.cycle === expected.cycle &&
    snapshot.phase === expected.phase && snapshot.processId === expected.process.pid &&
    snapshot.processStartedAtElapsedRealtimeMs ===
      expected.process.moduleInitializedAtElapsedRealtimeMs &&
    snapshot.stable === true && snapshot.invalid === false &&
    finiteTime(snapshot.capturedAtMonotonicMs),
  'invalid owner counter snapshot');
  if (expected.phase === 'closed') {
    check(finiteTime(snapshot.unmountedAtMonotonicMs) &&
      snapshot.capturedAtMonotonicMs - snapshot.unmountedAtMonotonicMs >= 10_000,
    'post-close ten-second barrier not reached');
  } else {
    check(snapshot.unmountedAtMonotonicMs === null,
      'unexpected unmount timestamp before close');
  }
  check(exactKeys(snapshot.counters, COUNTER_NAMES) &&
    COUNTER_NAMES.every(name => integer(snapshot.counters[name])),
  'invalid or incomplete owner counters');
  validateCounterRelations(snapshot.counters);
  return structuredClone(value);
}

// Test-host adapter only. The caller owns selected/approved ADB transport,
// immutable registration, exact APK/fixture binding, host barrier acquisition,
// terminal sealing, per-command timeouts, and all ACKs. This function issues
// five read-only device commands and saves one phase record; it never advances
// a workload. Its post-capture duration check does not cancel a hung command.
export async function captureOwnerPairPhase({
  client, expected, readBoundary, persist,
  now = () => performance.now(),
}) {
  expected = validateOwnerPairExpected(expected);
  check(client && typeof client.text === 'function' &&
    typeof readBoundary === 'function' && typeof persist === 'function' &&
    typeof now === 'function', 'missing owner capture dependency');
  let previousTime = -1;
  const clock = () => {
    const value = now();
    check(finiteTime(value) && value >= previousTime, 'invalid host monotonic clock');
    previousTime = value;
    return value;
  };
  const startedAtMs = clock();
  const before = validateBoundary(await readBoundary(), expected);
  const readProcess = async () => {
    const stat = await client.text(['shell', 'cat', `/proc/${expected.process.pid}/stat`]);
    const status = await client.text(['shell', 'cat', `/proc/${expected.process.pid}/status`]);
    const identity = parseProcessIdentity(stat, status, expected.process.pid);
    check(isDeepStrictEqual(identity, {
      pid: expected.process.pid, uid: expected.process.uid,
      startTicks: expected.process.startTicks,
    }), 'owner process generation or UID changed');
    return { identity, raw: { stat, status } };
  };
  const beforeProcess = await readProcess();
  const meminfo = await client.text(['shell', 'dumpsys', 'meminfo',
    String(expected.process.pid)]);
  const memory = parseMemory(meminfo, expected.process.pid, expected.packageName);
  const afterProcess = await readProcess();
  const after = validateBoundary(await readBoundary(), expected);
  check(isDeepStrictEqual(before.control, after.control) &&
    isDeepStrictEqual(before.snapshot.counters, after.snapshot.counters) &&
    before.snapshot.unmountedAtMonotonicMs === after.snapshot.unmountedAtMonotonicMs &&
    after.snapshot.capturedAtMonotonicMs > before.snapshot.capturedAtMonotonicMs,
  'owner phase, counters, or fresh read changed during memory capture');
  const completedAtMs = clock();
  check(completedAtMs - startedAtMs <= MAX_CAPTURE_MS,
    'owner memory capture exceeded thirty seconds');
  const record = {
    schemaVersion: 1, claim: CLAIM, releaseAcceptance: false,
    runId: expected.runId, arm: expected.arm, cycle: expected.cycle,
    phase: expected.phase, bindings: expected.bindings,
    processIdentity: beforeProcess.identity,
    startedAtMs, completedAtMs, boundary: { before, after }, memory,
    raw: { meminfo, beforeProcess: beforeProcess.raw,
      afterProcess: afterProcess.raw },
  };
  const name = 'owner-memory-' + expected.arm + '-' +
    String(expected.cycle).padStart(2, '0') + '-' + expected.phase;
  await persist(name, record);
  return record;
}

// Replay a new, complete arm only. Historical counter-only E1 records cannot
// satisfy this contract, and a completed six-cycle diagnostic is never a
// retained-memory budget or causal ownership verdict.
export function validateOwnerPairPhaseSeries(records, expected) {
  expected = validateOwnerPairExpected({ ...expected, cycle: 0, phase: 'baseline' });
  check(Array.isArray(records) && records.length === 13,
    'expected baseline and six ready/closed memory pairs');
  const phases = [{ cycle: 0, phase: 'baseline' }];
  for (let cycle = 1; cycle <= 6; cycle += 1) {
    phases.push({ cycle, phase: 'ready' }, { cycle, phase: 'closed' });
  }
  let lastHostTime = -1;
  let lastDeviceTime = -1;
  let lastCounters;
  const closedPssKiB = [];
  const closedRssKiB = [];
  for (let index = 0; index < phases.length; index += 1) {
    const record = records[index];
    const phaseExpected = { ...expected, ...phases[index] };
    check(exactKeys(record, ['schemaVersion', 'claim', 'releaseAcceptance',
      'runId', 'arm', 'cycle', 'phase', 'bindings', 'processIdentity', 'startedAtMs',
      'completedAtMs', 'boundary', 'memory', 'raw']) &&
      record.schemaVersion === 1 && record.claim === CLAIM &&
      record.releaseAcceptance === false &&
      record.runId === expected.runId && record.arm === expected.arm &&
      record.cycle === phaseExpected.cycle && record.phase === phaseExpected.phase &&
      isDeepStrictEqual(record.bindings, expected.bindings) &&
      isDeepStrictEqual(record.processIdentity, {
        pid: expected.process.pid, uid: expected.process.uid,
        startTicks: expected.process.startTicks,
      }), 'foreign or missing owner phase record');
    check(finiteTime(record.startedAtMs) && finiteTime(record.completedAtMs) &&
      record.startedAtMs >= lastHostTime &&
      record.completedAtMs >= record.startedAtMs &&
      record.completedAtMs - record.startedAtMs <= MAX_CAPTURE_MS,
    'owner phase host time changed or exceeded budget');
    lastHostTime = record.completedAtMs;
    check(exactKeys(record.boundary, ['before', 'after']),
      'missing owner boundary bracket');
    const before = validateBoundary(record.boundary.before, phaseExpected);
    const after = validateBoundary(record.boundary.after, phaseExpected);
    check(isDeepStrictEqual(before.control, after.control) &&
      isDeepStrictEqual(before.snapshot.counters, after.snapshot.counters) &&
      before.snapshot.unmountedAtMonotonicMs === after.snapshot.unmountedAtMonotonicMs &&
      before.snapshot.capturedAtMonotonicMs >= lastDeviceTime &&
      after.snapshot.capturedAtMonotonicMs > before.snapshot.capturedAtMonotonicMs,
    'owner phase boundary changed or device clock reversed');
    lastDeviceTime = after.snapshot.capturedAtMonotonicMs;
    if (lastCounters !== undefined)
      check(COUNTER_NAMES.every(name => before.snapshot.counters[name] >=
        lastCounters[name]), 'owner counters regressed between phases');
    lastCounters = before.snapshot.counters;
    check(exactKeys(record.raw, ['meminfo', 'beforeProcess', 'afterProcess']),
      'missing owner raw memory evidence');
    for (const phase of ['beforeProcess', 'afterProcess']) {
      check(exactKeys(record.raw[phase], ['stat', 'status']) &&
        isDeepStrictEqual(parseProcessIdentity(record.raw[phase].stat,
          record.raw[phase].status, expected.process.pid), record.processIdentity),
      'owner raw process generation changed');
    }
    check(isDeepStrictEqual(parseMemory(record.raw.meminfo,
      expected.process.pid, expected.packageName), record.memory),
    'owner raw and parsed memory disagree');
    if (record.phase === 'closed') {
      closedPssKiB.push(record.memory.pssKiB);
      closedRssKiB.push(record.memory.rssKiB);
    }
  }
  return {
    claim: 'COMPLETE_SIX_CYCLE_PHASE_BOUND_OWNER_MEMORY_DIAGNOSTIC_ONLY',
    snapshots: 13, cycles: 6, arm: expected.arm,
    bindings: structuredClone(expected.bindings),
    closedPssKiB, closedRssKiB,
    releaseAcceptance: false, causeEstablished: false,
  };
}
