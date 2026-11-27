import { performance } from 'node:perf_hooks';
import {
  captureOwnerPairPhase,
  validateOwnerPairExpected,
  validateOwnerPairPhaseSeries,
} from './owner-pair-phase-capture.mjs';
import { verifyOwnerPairArtifactBindings } from './owner-pair-artifact-preflight.mjs';

const MAX_SERIES_MS = 20 * 60 * 1000;
const PHASES = Object.freeze([
  { cycle: 0, phase: 'baseline' },
  ...Array.from({ length: 6 }, (_, index) => [
    { cycle: index + 1, phase: 'ready' },
    { cycle: index + 1, phase: 'closed' },
  ]).flat(),
]);
function check(ok, message) { if (!ok) throw new Error(message); }

// One arm and one process generation per fresh registration. All callbacks
// must be selected-device, command-bounded hooks supplied by the caller.
// A failure leaves already persisted records in place and never auto-resumes.
export function createOwnerPairPhaseRunner({
  client, expected, awaitHeldPhase, readBoundary, persist, acknowledge,
  artifactRegistration,
  now = () => performance.now(),
}) {
  check(expected && typeof expected === 'object' &&
    !Object.hasOwn(expected, 'cycle') && !Object.hasOwn(expected, 'phase'),
  'expected one owner arm, without a preselected phase');
  const base = validateOwnerPairExpected({ ...expected, cycle: 0, phase: 'baseline' });
  check(client && typeof client.text === 'function' &&
    artifactRegistration && typeof artifactRegistration === 'object' &&
    [awaitHeldPhase, readBoundary, persist, acknowledge, now]
      .every(value => typeof value === 'function'),
  'missing bounded owner phase dependency');
  let started = false;
  return Object.freeze({
    async execute() {
      check(!started, 'owner phase registration already spent');
      started = true;
      let previousHostMs = -1;
      const clock = () => {
        const value = now();
        check(typeof value === 'number' && Number.isFinite(value) &&
          value >= 0 && value >= previousHostMs, 'invalid owner host clock');
        previousHostMs = value;
        return value;
      };
      const start = clock();
      const onTime = () => check(clock() - start <= MAX_SERIES_MS,
        'owner phase registration exceeded twenty minutes');
      await verifyOwnerPairArtifactBindings({
        ...artifactRegistration, bindings: base.bindings,
      });
      onTime();
      const records = [];
      let previousCounters;
      let previousDeviceMs = -1;
      let previousCompletedMs = -1;
      let result;
      for (const [index, identity] of PHASES.entries()) {
        onTime();
        const selected = { ...base, ...identity };
        await awaitHeldPhase(structuredClone(selected));
        onTime();
        const record = await captureOwnerPairPhase({
          client, expected: selected,
          readBoundary: () => readBoundary(structuredClone(selected)),
          persist, now: clock,
        });
        onTime();
        check(record.startedAtMs >= previousCompletedMs,
          'owner phase host time regressed');
        const before = record.boundary.before.snapshot;
        const after = record.boundary.after.snapshot;
        check(before.capturedAtMonotonicMs >= previousDeviceMs,
          'owner phase device time regressed');
        if (previousCounters !== undefined) {
          check(Object.keys(previousCounters).every(name =>
            before.counters[name] >= previousCounters[name]),
          'owner counters regressed between phases');
        }
        previousHostMs = Math.max(previousHostMs, record.completedAtMs);
        previousCompletedMs = record.completedAtMs;
        previousDeviceMs = after.capturedAtMonotonicMs;
        previousCounters = before.counters;
        records.push(record);
        // Validate the complete record set while the last phase is still
        // held. A failed replay cannot issue the final ACK.
        if (index === PHASES.length - 1)
          result = validateOwnerPairPhaseSeries(records, base);
        onTime();
        check(await acknowledge(structuredClone(selected), structuredClone(record)) === true,
          'owner phase acknowledgement rejected');
        onTime();
      }
      return result;
    },
  });
}
