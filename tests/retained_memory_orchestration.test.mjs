import assert from 'node:assert/strict';
import test from 'node:test';
import { createRetainedOrchestrator, preregisterRetainedAttempts, RETAINED_FIXTURES } from '../scripts/repository/android/retained-memory/orchestration.mjs';
import { evaluateRetainedRunGroup } from '../scripts/repository/android/retained-memory/run-group.mjs';
import { evaluateRetainedBudget } from '../scripts/repository/android/retained-memory/budgets.mjs';
import { evaluateRetainedMemoryTrend } from '../scripts/repository/android/retained-memory-protocol.mjs';

const families = ['text', 'delimited', 'pdf', 'writer', 'calc', 'impress'];
function registration() {
  return {groupId: 'synthetic_group', fixtureOrder: [...RETAINED_FIXTURES],
    bindings: Object.fromEntries(['packageSha256', 'hostSha256', 'protocolSha256', 'collectorSha256', 'deviceScopeSha256']
      .map(key => [key, 'a'.repeat(64)])), maxDurationMs: 10_000, attemptTimeoutMs: 5_000};
}

function collectorRecords(fixture, retained = 100) {
  const family = families[RETAINED_FIXTURES.indexOf(fixture)];
  const trend = evaluateRetainedMemoryTrend(Array(50).fill(retained));
  const memory = {pssKiB: retained, rssKiB: retained,
    nativeHeap: {pssKiB: retained, rssKiB: retained, sizeKiB: retained, allocatedKiB: retained}};
  const result = {claim: 'SINGLE_RUN_KNOWN_PROCESS_SCOPE_TIMING_AND_TREND_ONLY',
    releaseAcceptance: false, warmupSamples: 5, measuredSamples: 50, pss: trend, rss: trend,
    nativeHeapTrends: Object.fromEntries(['pssKiB', 'rssKiB', 'sizeKiB', 'allocatedKiB'].map(key => [key, trend])),
    familyBudgets: Object.fromEntries(['pssKiB', 'rssKiB'].map(key => [key,
      evaluateRetainedBudget({family, baselineKiB: 100, samplesKiB: Array(55).fill(retained)})]))};
  return [['baseline', {memory: {pssKiB: 100, rssKiB: 100}, raw: 'synthetic baseline'}],
    ...Array.from({length: 55}, (_, i) => ['sample-' + String(i + 1).padStart(2, '0'),
      {cycle: i + 1, phase: i < 5 ? 'warmup' : 'measured', memory, raw: 'synthetic ' + (i + 1)}]),
    ['final', {result, raw: 'synthetic final'}]];
}

function harness(overrides = {}) {
  const events = [], writers = new Map(), collectors = [];
  const r = registration();
  let clock = 0;
  const createWriter = async ({runId}) => {
    assert.equal(writers.has(runId), false, 'exclusive destination');
    events.push(['writer', runId]);
    const records = new Map();
    const writer = {records, status: null, sealCalls: [],
      async persist(name, value) {
        assert.equal(this.status, null);
        assert.equal(records.has(name), false, 'exclusive record');
        events.push(['persist', runId, name]);
        records.set(name, structuredClone(value));
      },
      async seal({status}) {
        assert.equal(this.status, null);
        this.sealCalls.push(status);
        assert.ok(status === 'failed' || records.has('final'));
        this.status = status;
        events.push(['seal', runId, status]);
        return {directory: '/synthetic/' + runId, status, recordCount: records.size};
      }};
    writers.set(runId, writer);
    return writer;
  };
  const hooks = {
    async preflight({attempt, registration: frozen, signal, deadlineAtMs}) {
      assert.equal(signal.aborted, false);
      assert.ok(deadlineAtMs > clock);
      assert.ok(writers.get(r.groupId).records.has('preregistration'));
      assert.ok(writers.get(attempt.runId).records.has('attempt-registration'));
      if (attempt.sequence > 1) assert.equal(writers.get(r.groupId + '_a' + String(attempt.sequence - 1).padStart(2, '0')).status, 'complete');
      events.push(['preflight', attempt.runId]);
      return {bindings: frozen.bindings, raw: 'synthetic device conditions'};
    },
    async launch({attempt, preflight, signal}) {
      assert.equal(signal.aborted, false);
      assert.deepEqual(writers.get(attempt.runId).records.get('preflight'), preflight);
      events.push(['launch', attempt.runId]);
      return {expectedPid: attempt.sequence + 100, expectedStartTicks: attempt.sequence * 100,
        expectedUid: 10001, raw: 'synthetic launch identity'};
    },
    async createClient({attempt, launch, signal}) {
      assert.equal(signal.aborted, false);
      assert.deepEqual(writers.get(attempt.runId).records.get('launch'), launch);
      return {async text(args, context) {
        assert.equal(context.signal.aborted, false);
        events.push(['command', attempt.runId, args]);
        return 'synthetic';
      }};
    },
  };
  const collect = async options => {
    collectors.push(options);
    const index = Number(options.runId.slice(-2));
    assert.equal(options.expectedPid, index + 100);
    assert.equal(options.expectedStartTicks, index * 100);
    assert.equal(options.expectedUid, 10001);
    await options.client.text(['synthetic', 'read']);
    const records = collectorRecords(options.fixture, 100 + index);
    for (const [name, value] of records) await options.persist(name, value);
    return records.at(-1)[1].result;
  };
  const options = {registration: r, root: '/synthetic', hooks, createWriter, collect,
    now: () => clock, sleep: async ms => {clock += ms;}, ...overrides};
  return {options, writers, events, collectors, hooks,
    advance: ms => {clock += ms;}, runner: () => createRetainedOrchestrator(options)};
}

test('preregisters exactly18 ordered attempts across3runs and6fixtures as an immutable snapshot', () => {
  const input = registration(), plan = preregisterRetainedAttempts(input);
  input.fixtureOrder.reverse();
  input.bindings.hostSha256 = 'b'.repeat(64);
  assert.equal(plan.attempts.length, 18);
  assert.equal(new Set(plan.attempts.map(a => a.runId)).size, 18);
  assert.equal(plan.attempts[6].run, 2);
  assert.equal(plan.attempts[17].run, 3);
  assert.equal(plan.attempts[0].fixture, RETAINED_FIXTURES[0]);
  assert.equal(plan.registration.bindings.hostSha256, 'a'.repeat(64));
  assert.throws(() => {plan.attempts[0].sequence = 99;});
});

for (const [name, mutate] of [
  ['duplicate fixture', r => {r.fixtureOrder[1] = r.fixtureOrder[0];}],
  ['sparse fixture order', r => {delete r.fixtureOrder[1];}],
  ['foreign fixture', r => {r.fixtureOrder[1] = 'foreign';}],
  ['extra fixture', r => {r.fixtureOrder.push(RETAINED_FIXTURES[0]);}],
  ['unsafe group identity', r => {r.groupId = '../escape';}],
  ['malformed binding', r => {r.bindings.hostSha256 = 'bad';}],
  ['unbounded duration', r => {r.maxDurationMs = Infinity;}],
  ['attempt exceeds overall bound', r => {r.attemptTimeoutMs = r.maxDurationMs + 1;}],
]) test('rejects ' + name + ' before creating evidence or invoking hooks', () => {
  const h = harness(); mutate(h.options.registration);
  assert.throws(() => h.runner());
  assert.equal(h.events.length, 0);
});

test('all18 attempts use persisted identity and observations; real grouping recomputes only numerical claim', async () => {
  const h = harness();
  let evaluated;
  h.options.evaluateGroup = input => {evaluated = input; return evaluateRetainedRunGroup(input);};
  const output = await h.runner().execute();
  assert.equal(output.status, 'complete');
  assert.equal(output.result.passed, true);
  assert.equal(output.releaseAcceptance, false);
  assert.equal(output.result.releaseAcceptance, false);
  assert.equal(h.collectors.length, 18);
  assert.equal(h.writers.size, 19);
  assert.equal(evaluated.attempts.length, 18);
  for (const attempt of evaluated.attempts) {
    const persisted = h.writers.get(attempt.runId).records;
    assert.deepEqual(attempt.baselineMemory, persisted.get('baseline').memory);
    assert.deepEqual(attempt.samples[17], persisted.get('sample-18'));
    assert.deepEqual(attempt.result, persisted.get('final').result);
  }
  assert.ok([...h.writers.values()].every(w => w.status === 'complete' && w.sealCalls.length === 1));
  assert.equal(h.events[0][0], 'writer');
  assert.deepEqual(h.events[1], ['persist', 'synthetic_group', 'preregistration']);
});

test('collector failure retains partial observations, seals both failures and stops without retry', async () => {
  const h = harness(), good = h.options.collect;
  h.options.collect = async options => {
    if (!options.runId.endsWith('02')) return good(options);
    await options.persist('sample-01', {cycle: 1, phase: 'warmup', raw: 'retained failed evidence'});
    await options.persist('failure', {message: 'synthetic collector failure'});
    throw new Error('synthetic collector failure');
  };
  const output = await h.runner().execute();
  assert.equal(output.status, 'failed');
  assert.equal(output.attempts.length, 2);
  assert.equal(output.attempts[0].status, 'complete');
  assert.equal(output.attempts[1].status, 'failed');
  assert.equal(output.attempts[1].persistedCollectorRecords[0].value.raw, 'retained failed evidence');
  assert.equal(h.writers.get('synthetic_group_a02').status, 'failed');
  assert.equal(h.writers.get('synthetic_group').status, 'failed');
  assert.equal(h.writers.get('synthetic_group').records.get('failure').unattempted.length, 16);
  assert.equal(h.writers.has('synthetic_group_a03'), false);
});

for (const hook of ['preflight', 'launch']) test(hook + ' raw observations persist before validation failure', async () => {
  const h = harness();
  h.hooks[hook] = async ({persist}) => {
    await persist(hook + '-raw', {raw: 'synthetic rejected ' + hook + ' observation'});
    throw new Error('synthetic ' + hook + ' validation failure');
  };
  const output = await h.runner().execute();
  assert.equal(output.status, 'failed');
  const record = h.writers.get('synthetic_group_a01').records.get(hook + '-raw');
  assert.equal(record.raw, 'synthetic rejected ' + hook + ' observation');
  assert.equal(h.writers.get('synthetic_group_a01').status, 'failed');
  assert.equal(output.attempts[0].persistedCollectorRecords[0].name, hook + '-raw');
  assert.equal(h.collectors.length, 0);
});

for (const mode of ['changed-binding', 'invalid-identity', 'missing-sample', 'out-of-order', 'duplicate', 'different-return', 'numeric-failure', 'persisted-failure', 'forged-summary']) {
  test(mode + ' is retained as failed evidence and prevents the second attempt', async () => {
    const h = harness();
    if (mode === 'changed-binding') h.hooks.preflight = async () => ({bindings: {...h.options.registration.bindings, hostSha256: 'b'.repeat(64)}});
    if (mode === 'invalid-identity') h.hooks.launch = async () => ({expectedPid: 0, expectedStartTicks: 1, expectedUid: 10001});
    h.options.collect = async options => {
      const records = collectorRecords(options.fixture, mode === 'numeric-failure' ? 100_000 : 100);
      if (mode === 'missing-sample') records.splice(2, 1);
      if (mode === 'out-of-order') [records[1], records[2]] = [records[2], records[1]];
      if (mode === 'duplicate') records.splice(2, 0, records[1]);
      if (mode === 'forged-summary') records[55][1].memory = {
        ...records[55][1].memory, pssKiB: 100_000,
      };
      for (const [name, value] of records) await options.persist(name, value);
      if (mode === 'persisted-failure') await options.persist('failure', {message: 'cannot hide this'});
      return mode === 'different-return' ? {passed: true} : records.at(-1)[1].result;
    };
    const output = await h.runner().execute();
    assert.equal(output.status, 'failed');
    assert.equal(output.attempts.length, 1);
    assert.equal(output.attempts[0].status, 'failed');
    assert.equal(h.writers.get('synthetic_group_a01').status, 'failed');
    assert.equal(h.writers.has('synthetic_group_a02'), false);
  });
}

test('input mutation after a successful persistence cannot rewrite grouping memory', async () => {
  const h = harness();
  h.options.collect = async options => {
    const records = collectorRecords(options.fixture);
    for (const [name, value] of records) {
      await options.persist(name, value);
      if (name === 'baseline') value.memory.pssKiB = 999_999;
    }
    return records.at(-1)[1].result;
  };
  const output = await h.runner().execute();
  assert.equal(output.status, 'complete');
  assert.equal(output.attempts[0].baselineMemory.pssKiB, 100);
});

test('one-shot runner rejects concurrent and subsequent executions without a second writer', async () => {
  const h = harness();
  const runner = h.runner();
  const first = runner.execute();
  await assert.rejects(runner.execute(), /one-shot/);
  assert.equal((await first).status, 'complete');
  await assert.rejects(runner.execute(), /one-shot/);
  assert.equal(h.writers.size, 19);
});

test('overlapping client calls poison the attempt before dispatching the second command', async () => {
  const h = harness();
  h.options.collect = async ({client}) => {
    const results = await Promise.allSettled([client.text(['one']), client.text(['two'])]);
    throw results.find(r => r.status === 'rejected').reason;
  };
  const output = await h.runner().execute();
  assert.equal(output.status, 'failed');
  assert.equal(h.events.filter(e => e[0] === 'command').length, 0);
  assert.match(output.attempts[0].failure.message, /overlapping|aborted/);
});

test('overlapping persistence is drained before failure seal with no late successful records', async () => {
  const h = harness();
  h.options.collect = async ({persist}) => {
    const results = await Promise.allSettled([persist('sample-01', {cycle: 1}), persist('sample-02', {cycle: 2})]);
    throw results.find(r => r.status === 'rejected').reason;
  };
  const output = await h.runner().execute();
  assert.equal(output.status, 'failed');
  const writer = h.writers.get('synthetic_group_a01');
  assert.equal(writer.status, 'failed');
  assert.equal(writer.records.has('sample-01'), true);
  assert.equal(writer.records.has('sample-02'), false);
});

test('elapsed deadline after preflight stops before launch and retains deadline failure', async () => {
  const h = harness();
  h.hooks.preflight = async () => {
    h.advance(5_000);
    return {bindings: h.options.registration.bindings, raw: 'late observation'};
  };
  const output = await h.runner().execute();
  assert.equal(output.status, 'failed');
  assert.equal(h.events.some(e => e[0] === 'launch'), false);
  assert.match(output.attempts[0].failure.message, /deadline/);
});

test('timed-out hook receives abort and cannot cause subsequent launch or attempt through this runner', async () => {
  const h = harness();
  h.options.registration.maxDurationMs = 100;
  h.options.registration.attemptTimeoutMs = 10;
  let release, signal;
  h.hooks.preflight = context => {
    signal = context.signal;
    return new Promise(resolve => {release = resolve;});
  };
  const output = await h.runner().execute();
  assert.equal(output.status, 'failed');
  assert.equal(signal.aborted, true);
  release({bindings: h.options.registration.bindings});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.events.some(e => e[0] === 'launch'), false);
  assert.equal(h.writers.size, 2);
});

test('late collector callbacks are quarantined after timeout and failed seal', async () => {
  const h = harness();
  h.options.registration.maxDurationMs = 100;
  h.options.registration.attemptTimeoutMs = 10;
  let callbacks;
  h.options.collect = options => {callbacks = options; return new Promise(() => {});};
  const output = await h.runner().execute();
  assert.equal(output.status, 'failed');
  await assert.rejects(callbacks.persist('late', {raw: 'must not be written'}), /inactive|aborted/);
  await assert.rejects(callbacks.client.text(['late']), /inactive|aborted/);
  assert.equal(h.writers.get('synthetic_group_a01').records.has('late'), false);
  assert.equal(h.events.some(e => e[0] === 'command'), false);
});

test('timeout while persistence is outstanding waits for that write before failed seal', async () => {
  const h = harness(), original = h.options.createWriter;
  h.options.registration.maxDurationMs = 100;
  h.options.registration.attemptTimeoutMs = 10;
  let releaseWrite, writeStarted;
  const started = new Promise(resolve => {writeStarted = resolve;});
  h.options.createWriter = async options => {
    const writer = await original(options), persist = writer.persist.bind(writer);
    writer.persist = async (name, value) => {
      if (name === 'baseline') {
        writeStarted();
        await new Promise(resolve => {releaseWrite = resolve;});
      }
      return persist(name, value);
    };
    return writer;
  };
  const execution = h.runner().execute();
  await started;
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(h.writers.get('synthetic_group_a01').status, null);
  releaseWrite();
  const output = await execution;
  assert.equal(output.status, 'failed');
  assert.equal(h.writers.get('synthetic_group_a01').status, 'failed');
  assert.equal(h.writers.get('synthetic_group_a01').records.has('baseline'), true);
  const events = h.events.filter(e => e[1] === 'synthetic_group_a01');
  assert.ok(events.findIndex(e => e[2] === 'baseline') < events.findIndex(e => e[0] === 'seal'));
  assert.equal(h.writers.has('synthetic_group_a02'), false);
});

test('a rejected persistence is not used as grouping input and failed sealing is still attempted', async () => {
  const h = harness(), original = h.options.createWriter;
  h.options.createWriter = async options => {
    const writer = await original(options), persist = writer.persist.bind(writer);
    writer.persist = async (name, value) => {
      if (name === 'sample-02') throw new Error('synthetic disk failure');
      return persist(name, value);
    };
    return writer;
  };
  const output = await h.runner().execute();
  assert.equal(output.status, 'failed');
  assert.equal(output.attempts[0].persistedCollectorRecords.some(r => r.name === 'sample-02'), false);
  assert.equal(h.writers.get('synthetic_group_a01').status, 'failed');
});

test('failed complete seal is retained and never retried or followed by another attempt', async () => {
  const h = harness(), original = h.options.createWriter;
  h.options.createWriter = async options => {
    const writer = await original(options);
    if (options.runId.endsWith('a01')) writer.seal = async ({status}) => {
      writer.sealCalls.push(status);
      throw new Error('synthetic partial seal failure');
    };
    return writer;
  };
  const output = await h.runner().execute();
  assert.equal(output.status, 'failed');
  assert.deepEqual(h.writers.get('synthetic_group_a01').sealCalls, ['complete']);
  assert.match(output.attempts[0].failure.sealError, /no seal retry/);
  assert.equal(h.writers.has('synthetic_group_a02'), false);
});

test('group evaluation rejection never creates group final or complete acceptance', async () => {
  const h = harness();
  h.options.evaluateGroup = () => {throw new Error('synthetic group inconsistency');};
  const output = await h.runner().execute();
  assert.equal(output.status, 'failed');
  assert.equal(output.attempts.length, 18);
  assert.equal(h.writers.get('synthetic_group').records.has('final'), false);
  assert.equal(h.writers.get('synthetic_group').status, 'failed');
  assert.equal(output.result, undefined);
});

test('asynchronous group evaluator cannot hang past the remaining deadline', async () => {
  const h = harness();
  h.options.registration.maxDurationMs = 30;
  h.options.registration.attemptTimeoutMs = 20;
  let signal;
  h.options.evaluateGroup = (_, context) => {signal = context.signal; return new Promise(() => {});};
  const output = await h.runner().execute();
  assert.equal(output.status, 'failed');
  assert.equal(signal.aborted, true);
  assert.equal(output.failure.stage, 'group-evaluation');
  assert.equal(h.writers.get('synthetic_group').records.has('final'), false);
});

test('group evaluation completed after the monotonic deadline is rejected', async () => {
  const h = harness();
  h.options.evaluateGroup = input => {h.advance(10_000); return evaluateRetainedRunGroup(input);};
  const output = await h.runner().execute();
  assert.equal(output.status, 'failed');
  assert.match(output.failure.message, /after deadline/);
  assert.equal(h.writers.get('synthetic_group').records.has('final'), false);
});
