import { performance } from 'node:perf_hooks';
import { isDeepStrictEqual } from 'node:util';
import { collectRetainedRun } from './collector.mjs';
import { createEvidenceWriter } from './evidence-writer.mjs';
import { evaluateRetainedRunGroup } from './run-group.mjs';
import { evaluateRetainedBudget } from './budgets.mjs';
import { evaluateRetainedMemoryTrend } from '../retained-memory-protocol.mjs';

export const RETAINED_FIXTURES = Object.freeze([
  'benchmark-text-5mb.txt', 'benchmark-csv-100k.csv',
  'benchmark-pdf-10mb.pdf', 'benchmark-document-50-pages.docx',
  'benchmark-spreadsheet-100k-cells.xlsx',
  'benchmark-presentation-100-slides.pptx',
]);
const bindingKeys = ['packageSha256', 'hostSha256', 'protocolSha256', 'collectorSha256', 'deviceScopeSha256'];
const heapKeys = ['pssKiB', 'rssKiB', 'sizeKiB', 'allocatedKiB'];
const families = ['text', 'delimited', 'pdf', 'writer', 'calc', 'impress'];
const check = (ok, message) => { if (!ok) throw new Error(message); };
const message = error => String(error instanceof Error ? error.message : error).slice(0, 1024);

// Snapshot the same JSON data offered to persistence, without silently dropping
// undefined, sparse elements, accessors or nonfinite numbers. Freeze it before
// the first await so caller mutation cannot change a registered/persisted fact.
function snapshot(value, seen = new Set()) {
  if (value === null || ['string', 'boolean'].includes(typeof value)) return value;
  if (typeof value === 'number') { check(Number.isFinite(value), 'nonfinite record'); return value; }
  check(value && typeof value === 'object' && !seen.has(value), 'invalid record');
  check(Array.isArray(value) || [Object.prototype, null].includes(Object.getPrototypeOf(value)), 'nonplain record');
  seen.add(value);
  const result = Array.isArray(value) ? [] : {};
  const keys = Array.isArray(value) ? Array.from({length: value.length}, (_, i) => String(i)) : Object.keys(value);
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    check(descriptor && 'value' in descriptor, 'sparse record or accessor');
    Object.defineProperty(result, key, {value: snapshot(descriptor.value, seen), enumerable: true});
  }
  seen.delete(value);
  return Object.freeze(result);
}

export function preregisterRetainedAttempts(registration) {
  const r = snapshot(registration);
  check(typeof r.groupId === 'string' && /^[A-Za-z0-9_-]{1,60}$/u.test(r.groupId), 'invalid group identity');
  check(Array.isArray(r.fixtureOrder) && r.fixtureOrder.length === 6 && new Set(r.fixtureOrder).size === 6 &&
    r.fixtureOrder.every(f => RETAINED_FIXTURES.includes(f)), 'invalid preregistered fixture order');
  check(r.bindings && Object.keys(r.bindings).length === bindingKeys.length &&
    bindingKeys.every(k => typeof r.bindings[k] === 'string' && /^[0-9a-f]{64}$/u.test(r.bindings[k])), 'invalid frozen bindings');
  check(Number.isSafeInteger(r.maxDurationMs) && r.maxDurationMs > 0 && r.maxDurationMs <= 86_400_000 &&
    Number.isSafeInteger(r.attemptTimeoutMs) && r.attemptTimeoutMs > 0 && r.attemptTimeoutMs <= r.maxDurationMs,
    'invalid bounded durations');
  const attempts = Array.from({length: 18}, (_, index) => ({
    sequence: index + 1, run: Math.floor(index / 6) + 1,
    runId: r.groupId + '_a' + String(index + 1).padStart(2, '0'),
    fixture: r.fixtureOrder[index % 6], bindings: r.bindings,
  }));
  return snapshot({registration: r, attempts});
}

function assembleAttempt(attempt, records, returned) {
  check(!records.has('failure'), 'collector persisted a failed attempt');
  const baseline = records.get('baseline');
  const final = records.get('final');
  check(baseline?.memory && final?.result && isDeepStrictEqual(final.result, returned),
    'missing or inconsistent persisted collector result');
  const samples = [];
  for (const [name, value] of records) {
    if (!name.startsWith('sample-')) continue;
    check(name === 'sample-' + String(samples.length + 1).padStart(2, '0') &&
      value.cycle === samples.length + 1 && value.phase === (samples.length < 5 ? 'warmup' : 'measured'),
      'out-of-order persisted samples');
    samples.push(value);
  }
  check(samples.length === 55, 'missing persisted samples');
  const r = final.result;
  check(r.claim === 'SINGLE_RUN_KNOWN_PROCESS_SCOPE_TIMING_AND_TREND_ONLY' &&
    r.releaseAcceptance === false && r.warmupSamples === 5 && r.measuredSamples === 50 &&
    r.pss?.passed === true && r.rss?.passed === true &&
    heapKeys.every(k => r.nativeHeapTrends?.[k]?.passed === true) &&
    ['pssKiB', 'rssKiB'].every(k => r.familyBudgets?.[k]?.passed === true),
    'collector numerical result failed');
  // Reject a failed/inconsistent attempt now, before any later device launch.
  // Final group evaluation independently repeats the numerical validation.
  const validMemory = value => value && ['pssKiB', 'rssKiB'].every(key =>
    Number.isSafeInteger(value[key]) && value[key] >= 0 && value[key] <= 2 ** 40);
  check(validMemory(baseline.memory) && samples.every(s => validMemory(s.memory) &&
    s.memory.nativeHeap && heapKeys.every(key => Number.isSafeInteger(s.memory.nativeHeap[key]) &&
      s.memory.nativeHeap[key] >= 0 && s.memory.nativeHeap[key] <= 2 ** 40)), 'invalid persisted memory');
  for (const [key, resultKey] of [['pssKiB', 'pss'], ['rssKiB', 'rss']]) {
    const trend = evaluateRetainedMemoryTrend(samples.slice(5).map(s => s.memory[key]));
    const budget = evaluateRetainedBudget({family: families[RETAINED_FIXTURES.indexOf(attempt.fixture)],
      baselineKiB: baseline.memory[key], samplesKiB: samples.map(s => s.memory[key])});
    check(trend.passed && budget.passed && isDeepStrictEqual(r[resultKey], trend) &&
      isDeepStrictEqual(r.familyBudgets[key], budget), 'inconsistent persisted memory result');
  }
  check(Object.keys(r.nativeHeapTrends).length === heapKeys.length, 'invalid persisted native heap trends');
  for (const key of heapKeys) {
    const trend = evaluateRetainedMemoryTrend(samples.slice(5).map(s => s.memory.nativeHeap[key]));
    check(trend.passed && isDeepStrictEqual(r.nativeHeapTrends[key], trend), 'inconsistent persisted native heap result');
  }
  return snapshot({...attempt, status: 'complete', baselineMemory: baseline.memory, samples, result: r});
}

// This helper contains no ADB selection, launch implementation, install,
// restoration, cleanup, build or network path. Device authority is exclusively
// in explicit hooks. Hooks/client must honor signal and deadlineAtMs: JavaScript
// cannot forcibly cancel an arbitrary injected promise or undo its side effects.
// After a timeout the one-shot runner quarantines all callbacks and commands,
// seals failure, and never starts another attempt. It is never safe to resume it.
// Deadlines bound device/collector work; filesystem persistence/sealing is
// awaited to quiescence (not raced) so an outstanding write never overlaps seal.
// Hook errors are retained in private evidence. Live hooks must sanitize errors
// containing reconstructed commands, private serials/addresses or credentials.
export function createRetainedOrchestrator({
  registration, root, hooks, createWriter = createEvidenceWriter,
  collect = collectRetainedRun, evaluateGroup = evaluateRetainedRunGroup,
  now = () => Math.floor(performance.now()),
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
}) {
  const plan = preregisterRetainedAttempts(registration);
  check(hooks && ['preflight', 'launch', 'createClient'].every(k => typeof hooks[k] === 'function'), 'explicit device hooks required');
  check([createWriter, collect, evaluateGroup, now, sleep].every(f => typeof f === 'function'), 'invalid orchestration dependency');
  let started = false, lastClock = -1;
  const clock = () => {
    const value = now();
    check(Number.isSafeInteger(value) && value >= 0 && value >= lastClock, 'invalid orchestration monotonic clock');
    lastClock = value;
    return value;
  };

  return Object.freeze({plan, async execute() {
    check(!started, 'orchestration is one-shot; overlapping or repeated execution rejected');
    started = true;
    const startedAtMs = clock();
    const deadlineAtMs = startedAtMs + plan.registration.maxDurationMs;
    check(Number.isSafeInteger(deadlineAtMs), 'deadline overflow');
    const attempts = [];
    let groupWriter, stage = 'group-writer', groupSeal;
    try {
      groupWriter = await createWriter({root, runId: plan.registration.groupId});
      stage = 'preregistration';
      await groupWriter.persist('preregistration', {...plan, startedAtMs, deadlineAtMs,
        claim: 'LOCAL_ORDER_REGISTRATION_ONLY', releaseAcceptance: false});
      for (const attempt of plan.attempts) {
        let writer, active = true, fault, activity, pendingWrite;
        const records = new Map();
        const controller = new AbortController();
        let attemptDeadlineAtMs = Math.min(deadlineAtMs, clock() + plan.registration.attemptTimeoutMs);
        const requireActive = () => {
          check(active && !controller.signal.aborted, 'attempt inactive or aborted');
          if (fault) throw fault;
          check(clock() < attemptDeadlineAtMs, 'attempt or group deadline exceeded');
        };
        const context = () => ({attempt, registration: plan.registration,
          deadlineAtMs: attemptDeadlineAtMs, remainingMs: Math.max(0, attemptDeadlineAtMs - clock()),
          signal: controller.signal, persist});
        const bounded = async (label, action) => {
          requireActive();
          let timer;
          try {
            const timeout = new Promise((_, reject) => {
              timer = setTimeout(() => {
                fault = new Error(label + ' deadline exceeded');
                controller.abort(fault);
                reject(fault);
              }, attemptDeadlineAtMs - clock());
            });
            const value = await Promise.race([Promise.resolve().then(() => {
              requireActive(); // Another concurrent callback may have poisoned us.
              return action();
            }), timeout]);
            requireActive();
            return value;
          } finally { clearTimeout(timer); }
        };
        const enterActivity = label => {
          requireActive();
          if (activity) {
            fault = new Error('overlapping attempt operations');
            controller.abort(fault);
            throw fault;
          }
          activity = label;
        };
        const persist = async (name, value) => {
          enterActivity('persist');
          try {
            check(!records.has(name), 'duplicate collector evidence');
            const record = snapshot(value);
            pendingWrite = writer.persist(name, record);
            await pendingWrite;
            records.set(name, record); // Only successfully persisted callbacks.
            requireActive();
          } catch (error) { fault ??= error; throw error; }
          finally { pendingWrite = undefined; activity = undefined; }
        };
        let attemptResult, attemptSeal, failure, sealingStarted = false;
        try {
          stage = 'attempt-writer';
          writer = await createWriter({root, runId: attempt.runId});
          await writer.persist('attempt-registration', {...attempt, deadlineAtMs: attemptDeadlineAtMs});
          stage = 'preflight';
          const preflight = snapshot(await bounded(stage, () => hooks.preflight(context())));
          await writer.persist('preflight', preflight);
          check(isDeepStrictEqual(preflight.bindings, plan.registration.bindings), 'preflight frozen bindings changed');
          requireActive();
          stage = 'launch';
          const launch = snapshot(await bounded(stage, () => hooks.launch({...context(), preflight})));
          await writer.persist('launch', launch);
          check(Number.isSafeInteger(launch.expectedPid) && launch.expectedPid > 0 &&
            Number.isSafeInteger(launch.expectedStartTicks) && launch.expectedStartTicks > 0 &&
            Number.isSafeInteger(launch.expectedUid) && launch.expectedUid >= 0, 'invalid launch process identity');
          stage = 'client';
          const client = await bounded(stage, () => hooks.createClient({...context(), preflight, launch}));
          check(client && typeof client.text === 'function', 'invalid injected collector client');
          const guardedClient = Object.freeze({text: async args => {
            enterActivity('command');
            try { return await bounded('collector command', () => client.text(args, context())); }
            catch (error) { fault ??= error; throw error; }
            finally { activity = undefined; }
          }});
          stage = 'collect';
          const returned = await bounded(stage, () => collect({
            client: guardedClient, runId: attempt.runId, fixture: attempt.fixture,
            expectedPid: launch.expectedPid, expectedStartTicks: launch.expectedStartTicks,
            expectedUid: launch.expectedUid, persist, now: clock,
            sleep: ms => bounded('collector sleep', () => {
              check(Number.isSafeInteger(ms) && ms >= 0, 'invalid collector sleep');
              return sleep(Math.min(ms, Math.max(0, attemptDeadlineAtMs - clock())));
            }),
          }));
          check(!activity && !pendingWrite, 'collector returned with outstanding operations');
          requireActive();
          stage = 'assemble';
          attemptResult = assembleAttempt(attempt, records, returned);
          active = false;
          stage = 'attempt-seal';
          sealingStarted = true;
          attemptSeal = await writer.seal({status: 'complete'});
          check(attemptSeal?.status === 'complete', 'invalid complete attempt seal');
        } catch (error) {
          active = false;
          controller.abort(error);
          // Let an already-started exclusive write finish before sealing. No
          // late callback is allowed to start another write or device command.
          if (pendingWrite) { try { await pendingWrite; } catch {} }
          failure = {stage, message: message(error)};
          if (writer && !sealingStarted) {
            try { await writer.persist('orchestration-failure', failure); }
            catch (writeError) { failure.persistenceError = message(writeError); }
            try { attemptSeal = await writer.seal({status: 'failed'}); }
            catch (sealError) { failure.sealError = message(sealError); }
          } else if (sealingStarted) {
            // A partially written seal is not safely replayable. Preserve it.
            failure.sealError = 'attempt seal failed; no seal retry authorized';
          }
          attemptResult = snapshot({...attempt, status: 'failed', failure,
            persistedCollectorRecords: [...records].map(([name, value]) => ({name, value}))});
        } finally { active = false; controller.abort(); }
        attempts.push(attemptResult);
        stage = 'attempt-ledger';
        await groupWriter.persist('attempt-' + String(attempt.sequence).padStart(2, '0'), {
          attempt: attemptResult, evidence: attemptSeal ?? null,
        });
        if (failure) throw new Error('attempt ' + attempt.sequence + ' failed at ' + failure.stage + ': ' + failure.message);
      }
      stage = 'group-evaluation';
      check(clock() < deadlineAtMs, 'group deadline exceeded');
      const evaluationController = new AbortController();
      let evaluationTimer, groupResult;
      try {
        const timeout = new Promise((_, reject) => {
          evaluationTimer = setTimeout(() => {
            const error = new Error('group evaluation deadline exceeded');
            evaluationController.abort(error);
            reject(error);
          }, deadlineAtMs - clock());
        });
        groupResult = snapshot(await Promise.race([
          Promise.resolve().then(() => evaluateGroup({fixtureOrder: plan.registration.fixtureOrder,
            bindings: plan.registration.bindings, attempts: Object.freeze([...attempts])},
          {signal: evaluationController.signal, deadlineAtMs})), timeout,
        ]));
        check(clock() < deadlineAtMs, 'group evaluation arrived after deadline');
      } finally { clearTimeout(evaluationTimer); evaluationController.abort(); }
      check(groupResult.passed === true && groupResult.releaseAcceptance === false &&
        groupResult.claim === 'THREE_RUN_SIX_FAMILY_NUMERICAL_GROUP_ONLY', 'invalid numerical group result');
      stage = 'group-final';
      await groupWriter.persist('final', {result: groupResult, completedAtMs: clock()});
      stage = 'group-seal';
      groupSeal = await groupWriter.seal({status: 'complete'});
      check(groupSeal?.status === 'complete', 'invalid complete group seal');
      return snapshot({status: 'complete', releaseAcceptance: false, attempts, result: groupResult, evidence: groupSeal});
    } catch (error) {
      const failure = {stage, message: message(error)};
      if (groupWriter && stage !== 'group-seal') {
        try { await groupWriter.persist('failure', {failure, attempted: attempts.length,
          unattempted: plan.attempts.slice(attempts.length), releaseAcceptance: false}); }
        catch (writeError) { failure.persistenceError = message(writeError); }
        try { groupSeal = await groupWriter.seal({status: 'failed'}); }
        catch (sealError) { failure.sealError = message(sealError); }
      } else if (stage === 'group-seal') failure.sealError = 'group seal failed; no seal retry authorized';
      return snapshot({status: 'failed', releaseAcceptance: false, attempts, failure, evidence: groupSeal ?? null});
    }
  }});
}
