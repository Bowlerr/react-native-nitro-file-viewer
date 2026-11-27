import { performance } from 'node:perf_hooks';
import { isDeepStrictEqual } from 'node:util';
import { validateOwnerPairExpected } from './owner-pair-phase-capture.mjs';
import { parseOwnerPairPhaseUi } from './owner-pair-phase-ui.mjs';

const HIERARCHY_COMMAND = Object.freeze(['exec-out', 'uiautomator', 'dump', '/dev/tty']);
const WAIT_MS = Object.freeze({ baseline: 30_000, ready: 190_000, closed: 30_000 });
function check(ok, message) { if (!ok) throw new Error(message); }
function key(expected) {
  return `${expected.runId}:${expected.arm}:${expected.cycle}:${expected.phase}`;
}
function sameProcessAndRun(boundary, expected) {
  const c = boundary?.control;
  return c?.runId === expected.runId && c.arm === expected.arm &&
    c.processId === expected.process.pid &&
    c.processStartedAtElapsedRealtimeMs ===
      expected.process.moduleInitializedAtElapsedRealtimeMs;
}
function samePhase(boundary, expected) {
  return sameProcessAndRun(boundary, expected) &&
    boundary.control.cycle === expected.cycle &&
    boundary.control.phase === expected.phase &&
    boundary.control.awaitingAck === true;
}
function terminalMatches(marker, expected, lastCapturedAt) {
  return marker !== null && typeof marker === 'object' &&
    isDeepStrictEqual(Object.keys(marker).sort(), [
      'arm', 'completedAtMonotonicMs', 'diagnosticOnly',
      'processId', 'processStartedAtElapsedRealtimeMs', 'releaseAcceptance',
      'runId', 'schemaVersion', 'status',
    ].sort()) &&
    marker.schemaVersion === 1 && marker.status === 'complete' &&
    marker.diagnosticOnly === true && marker.releaseAcceptance === false &&
    marker.runId === expected.runId && marker.arm === expected.arm &&
    marker.processId === expected.process.pid &&
    marker.processStartedAtElapsedRealtimeMs ===
      expected.process.moduleInitializedAtElapsedRealtimeMs &&
    Number.isFinite(marker.completedAtMonotonicMs) &&
    marker.completedAtMonotonicMs > lastCapturedAt;
}

// Selected-device, registered-identity hooks only. This adapter does not
// launch, install, configure ADB, create a run, or grant release acceptance.
export function createOwnerPairPhaseLiveHooks({
  client,
  now = () => performance.now(),
  pause = ms => new Promise(resolve => setTimeout(resolve, ms)),
}) {
  check(client && typeof client.text === 'function' &&
    typeof now === 'function' && typeof pause === 'function',
  'missing owner phase UI dependencies');
  const acked = new Set();
  let terminalMarker = null;
  const inspect = async () =>
    parseOwnerPairPhaseUi(await client.text(HIERARCHY_COMMAND));
  const tap = async target => {
    check(target && Number.isSafeInteger(target.x) &&
      Number.isSafeInteger(target.y), 'invalid owner tap target');
    await client.text(['shell', 'input', 'tap', String(target.x), String(target.y)]);
  };
  const until = async (durationMs, operation) => {
    const started = now();
    check(Number.isFinite(started), 'invalid owner host clock');
    while (true) {
      const result = await operation();
      if (result !== null) return result;
      const elapsed = now() - started;
      check(Number.isFinite(elapsed) && elapsed >= 0 && elapsed < durationMs,
        'owner UI phase wait expired');
      await pause(Math.min(100, durationMs - elapsed));
    }
  };
  return Object.freeze({
    async awaitHeldPhase(rawExpected) {
      const expected = validateOwnerPairExpected(rawExpected);
      check(!acked.has(key(expected)), 'owner phase already acknowledged');
      await until(WAIT_MS[expected.phase], async () => {
        const ui = await inspect();
        check(ui.terminal === null, 'owner app ended before expected phase');
        if (ui.boundary === null) return null;
        check(sameProcessAndRun(ui.boundary, expected),
          'foreign owner run or process in UI');
        return samePhase(ui.boundary, expected) ? true : null;
      });
    },
    async readBoundary(rawExpected) {
      const expected = validateOwnerPairExpected(rawExpected);
      check(!acked.has(key(expected)), 'owner phase already acknowledged');
      const before = await inspect();
      check(samePhase(before.boundary, expected) && before.controls !== null,
        'owner phase not held for refresh');
      const previousTime = before.boundary.snapshot?.capturedAtMonotonicMs;
      check(typeof previousTime === 'number' && Number.isFinite(previousTime),
        'invalid previous owner counter time');
      await tap(before.controls.refresh);
      const refreshed = await until(15_000, async () => {
        const ui = await inspect();
        check(ui.terminal === null && samePhase(ui.boundary, expected),
          'owner phase changed during refresh');
        const observed = ui.boundary.snapshot?.capturedAtMonotonicMs;
        return typeof observed === 'number' && observed > previousTime
          ? ui.boundary : null;
      });
      return refreshed;
    },
    async acknowledge(rawExpected, record) {
      const expected = validateOwnerPairExpected(rawExpected);
      check(!acked.has(key(expected)) && record?.boundary?.after,
        'owner phase already acknowledged or unrecorded');
      const ui = await inspect();
      check(samePhase(ui.boundary, expected) && ui.controls !== null &&
        isDeepStrictEqual(ui.boundary, record.boundary.after),
      'owner phase changed after memory record');
      await tap(ui.controls.acknowledge);
      acked.add(key(expected));
      if (expected.phase === 'closed' && expected.cycle === 6) {
        terminalMarker = await until(15_000, async () => {
          const state = await inspect();
          if (state.terminal === null) return null;
          check(terminalMatches(state.terminal, expected,
            record.boundary.after.snapshot.capturedAtMonotonicMs),
          'foreign or malformed owner terminal boundary');
          return state.terminal;
        });
      }
      return true;
    },
    terminalMarker() {
      return terminalMarker === null ? null : structuredClone(terminalMarker);
    },
  });
}
