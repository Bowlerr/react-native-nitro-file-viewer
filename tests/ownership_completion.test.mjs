import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, realpath, readFile, readdir, chmod, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createEvidenceWriter } from '../scripts/repository/android/retained-memory/evidence-writer.mjs';
import { completeOwnershipDiagnostic } from '../scripts/repository/android/retained-memory/ownership-completion.mjs';

const result = () => ({
  claim: 'SIX_CYCLE_OWNERSHIP_DIAGNOSTIC_ONLY', diagnosticCycles: 6,
  completedSamples: 6, releaseAcceptance: false, limitations: 'Synthetic workload only.',
});
const record = async (writer, name) => JSON.parse(await readFile(path.join(writer.directory, name + '.json'), 'utf8'));
async function setup(t, { persistFailure, sealFailure, lateSealFailure } = {}) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'nfv-ownership-completion-')));
  const realWriter = await createEvidenceWriter({ root, runId: 'synthetic' });
  t.after(async () => {
    await chmod(realWriter.directory, 0o700);
    for (const name of await readdir(realWriter.directory)) await chmod(path.join(realWriter.directory, name), 0o600);
    await rm(root, { recursive: true });
  });
  const events = [];
  const reports = [];
  const seals = [];
  const writer = {
    directory: realWriter.directory,
    async persist(name, value) {
      events.push('persist:' + name);
      if (persistFailure?.name === name) throw persistFailure.error;
      await realWriter.persist(name, value);
    },
    async seal(value) {
      events.push('seal:' + value.status);
      seals.push(value.status);
      if (sealFailure) throw sealFailure;
      const sealed = await realWriter.seal(value);
      if (lateSealFailure) throw lateSealFailure;
      return sealed;
    },
  };
  return { writer, realWriter, events, reports, seals, options: {
    writer,
    workload: fakeWorkload({ events }),
    async verifyJournal() { events.push('journal'); return { verified: true, claim: 'SYNTHETIC_JOURNAL_ONLY', records: 31 }; },
    async verifyPostIdentity() { events.push('identity'); return { verified: true, claim: 'SYNTHETIC_IDENTITY_ONLY', pid: 11 }; },
    async report(value) { events.push('report'); reports.push(value); },
  } };
}

function fakeWorkload({ events = [], omit, malformedAck = false, mismatch = false, returned = result(), final = true, failAfterCycle, failure } = {}) {
  return async ({ persist }) => {
    events.push('workload');
    for (let cycle = 1; cycle <= 6; cycle += 1) {
      const suffix = String(cycle).padStart(2, '0');
      if (omit !== 'sample-' + suffix) await persist('sample-' + suffix, { cycle, phase: 'diagnostic' });
      if (omit !== 'ack-' + suffix) await persist('ack-' + suffix, {
        collectorRelease: { cycle: malformedAck && cycle === 6 ? 5 : cycle, phase: 'diagnostic' },
      });
      if (cycle === failAfterCycle) throw failure;
    }
    if (final) await persist('final', { result: mismatch ? { ...returned, limitations: 'Different snapshot.' } : returned, raw: 'synthetic final' });
    return returned;
  };
}

async function assertFailed(f, expectedError) {
  await assert.rejects(completeOwnershipDiagnostic(f.options), error => {
    if (expectedError) assert.equal(error, expectedError);
    return true;
  });
  assert.equal(f.reports.length, 1);
  assert.equal(f.reports[0].status, 'failed');
  assert.equal(f.reports[0].releaseAcceptance, false);
  assert.equal(f.reports[0].heapCaptureEligible, false);
  assert.equal(f.seals.length, 1);
}

test('complete retains six cycles, explicit verification records and summary before its sole seal', async t => {
  const f = await setup(t);
  const completed = await completeOwnershipDiagnostic(f.options);
  assert.equal(completed.status, 'complete');
  assert.equal(completed.releaseAcceptance, false);
  assert.equal(completed.heapCaptureEligible, false);
  assert.deepEqual(f.seals, ['complete']);
  assert.equal(f.events.filter(event => event === 'workload').length, 1);
  assert.deepEqual(f.events.slice(-7), [
    'journal', 'persist:diagnostic-journal-verification', 'identity',
    'persist:diagnostic-post-identity-verification', 'persist:diagnostic-summary', 'seal:complete', 'report',
  ]);
  const summary = await record(f.writer, 'diagnostic-summary');
  assert.equal(summary.completedSamples, 6);
  assert.equal(summary.journalVerification.verified, true);
  assert.equal(summary.postIdentityVerification.verified, true);
  assert.equal(summary.releaseAcceptance, false);
  assert.equal(summary.heapCaptureEligible, false);
  assert.equal(summary.causeEstablished, false);
  assert.match(summary.limitations, /do not establish/u);
  assert.equal((await record(f.writer, 'seal')).status, 'complete');
  assert.equal((await record(f.writer, 'ledger')).records.length, 16);
});

test('collector failure after partial samples is rethrown unchanged and never capture eligible', async t => {
  const f = await setup(t);
  const primary = new Error('collector failed');
  f.options.workload = fakeWorkload({ failAfterCycle: 2, failure: primary });
  await assertFailed(f, primary);
  assert.deepEqual(f.seals, ['failed']);
  assert.ok(!f.events.includes('journal'));
  assert.ok(!f.events.includes('persist:diagnostic-summary'));
  assert.equal((await record(f.writer, 'seal')).status, 'failed');
});

for (const omit of ['sample-06', 'ack-06']) test('missing ' + omit + ' cannot be accepted despite claimed completion', async t => {
  const f = await setup(t);
  f.options.workload = fakeWorkload({ omit });
  await assertFailed(f);
  assert.ok(!f.events.includes('journal'));
});

for (const mutation of [{ malformedAck: true }, { mismatch: true }, { final: false },
  { returned: { ...result(), diagnosticCycles: 55 } },
  { returned: { ...result(), releaseAcceptance: true } },
  { returned: { ...result(), pss: { passed: true } } },
]) test('collector proof rejects ' + JSON.stringify(mutation), async t => {
  const f = await setup(t);
  f.options.workload = fakeWorkload(mutation);
  await assertFailed(f);
  assert.ok(!f.events.includes('journal'));
  assert.ok(!f.events.includes('persist:diagnostic-summary'));
});

for (const hook of ['verifyJournal', 'verifyPostIdentity']) {
  test(hook + ' is required before workload starts', async t => {
    const f = await setup(t);
    delete f.options[hook];
    await assertFailed(f);
    assert.ok(!f.events.includes('workload'));
  });
  test(hook + ' failure retains primary error, not collector completion', async t => {
    const f = await setup(t);
    const primary = new Error(hook + ' failed');
    f.options[hook] = async () => { throw primary; };
    await assertFailed(f, primary);
    assert.ok(!f.events.includes('persist:diagnostic-summary'));
    assert.equal((await record(f.writer, 'seal')).status, 'failed');
  });
  for (const value of [undefined, { verified: false }, { verified: true, invalid: undefined }])
    test(hook + ' requires explicit serializable proof ' + JSON.stringify(value), async t => {
      const f = await setup(t);
      f.options[hook] = async () => value;
      await assertFailed(f);
      assert.ok(!f.events.includes('persist:diagnostic-summary'));
    });
}

test('summary persistence failure stays primary and leads to one failed seal', async t => {
  const primary = new Error('summary persist failed');
  const f = await setup(t, { persistFailure: { name: 'diagnostic-summary', error: primary } });
  await assertFailed(f, primary);
  assert.deepEqual(f.seals, ['failed']);
  assert.equal((await record(f.writer, 'seal')).status, 'failed');
});

test('actual poisoned writer still retains the original collection/storage failure', async t => {
  const f = await setup(t);
  let primary;
  f.options.workload = async ({ persist }) => {
    try { await persist('sample-01', { impossible: undefined }); }
    catch (error) { primary = error; throw error; }
  };
  await assert.rejects(completeOwnershipDiagnostic(f.options), error => error === primary);
  assert.deepEqual(f.seals, ['failed']);
  assert.equal(f.reports[0].failureRecordSaved, false);
  assert.equal((await record(f.writer, 'seal')).status, 'failed');
});

for (const late of [false, true]) test((late ? 'late ' : '') + 'complete-seal failure is never retried as failed or returned as success', async t => {
  const primary = new Error('seal failed');
  const f = await setup(t, late ? { lateSealFailure: primary } : { sealFailure: primary });
  await assertFailed(f, primary);
  assert.deepEqual(f.seals, ['complete']);
  assert.equal(f.reports[0].stage, 'seal');
  assert.equal(f.reports[0].sealConfirmed, false);
  assert.ok(!f.events.includes('persist:diagnostic-failure'));
  if (late) assert.equal((await record(f.writer, 'seal')).status, 'complete');
});

test('failure persistence, failed sealing and rejected reporting cannot replace primary failure', async t => {
  const primary = new Error('original collection error');
  const f = await setup(t, {
    persistFailure: { name: 'diagnostic-failure', error: new Error('failure persist error') },
    sealFailure: new Error('failed seal error'),
  });
  f.options.workload = async () => { throw primary; };
  f.options.report = async () => { f.events.push('report'); throw new Error('report error'); };
  await assert.rejects(completeOwnershipDiagnostic(f.options), error => error === primary);
  assert.deepEqual(f.seals, ['failed']);
  assert.deepEqual(f.events, ['persist:diagnostic-failure', 'seal:failed', 'report']);
});

for (const asynchronous of [false, true]) test((asynchronous ? 'rejected' : 'throwing') + ' reporter cannot reclassify completed seal', async t => {
  const f = await setup(t);
  const report = () => { f.events.push('report'); throw new Error('report failed'); };
  f.options.report = asynchronous ? async () => report() : report;
  const completed = await completeOwnershipDiagnostic(f.options);
  assert.equal(completed.status, 'complete');
  assert.deepEqual(f.seals, ['complete']);
  assert.equal((await record(f.writer, 'seal')).status, 'complete');
  assert.ok(!f.events.includes('persist:diagnostic-failure'));
});

test('reporter mutations cannot change returned completion classification', async t => {
  const f = await setup(t);
  f.options.report = async value => { value.status = 'failed'; value.result.releaseAcceptance = true; value.seal.status = 'failed'; };
  const completed = await completeOwnershipDiagnostic(f.options);
  assert.equal(completed.status, 'complete');
  assert.equal(completed.result.releaseAcceptance, false);
  assert.equal(completed.seal.status, 'complete');
});

test('even a non-Error primary rejection is preserved exactly', async t => {
  const f = await setup(t);
  f.options.workload = async () => { throw undefined; };
  let rejected = false;
  try { await completeOwnershipDiagnostic(f.options); }
  catch (error) { rejected = true; assert.equal(error, undefined); }
  assert.equal(rejected, true);
  assert.deepEqual(f.seals, ['failed']);
  assert.equal(f.reports[0].heapCaptureEligible, false);
});

for (const failed of [false, true]) test('repeat after ' + (failed ? 'failure' : 'completion') + ' cannot run or reseal the writer', async t => {
  const f = await setup(t);
  const primary = new Error('original workload failure');
  if (failed) f.options.workload = async () => { throw primary; };
  let completed;
  if (failed) await assert.rejects(completeOwnershipDiagnostic(f.options), error => error === primary);
  else completed = await completeOwnershipDiagnostic(f.options);
  const eventsBeforeRepeat = [...f.events];
  const sealBeforeRepeat = await record(f.writer, 'seal');
  await assert.rejects(completeOwnershipDiagnostic({
    ...f.options,
    workload: async () => { assert.fail('repeat workload must not run'); },
    verifyJournal: async () => { assert.fail('repeat journal hook must not run'); },
    verifyPostIdentity: async () => { assert.fail('repeat identity hook must not run'); },
    report: async () => { assert.fail('repeat reporter must not run'); },
  }), /ownership completion already started for this writer/u);
  assert.deepEqual(f.events, eventsBeforeRepeat);
  assert.deepEqual(f.seals, [failed ? 'failed' : 'complete']);
  assert.deepEqual(await record(f.writer, 'seal'), sealBeforeRepeat);
  assert.equal(f.reports.length, 1);
  assert.equal(f.reports[0].status, failed ? 'failed' : 'complete');
  if (!failed) assert.equal(completed.status, 'complete');
});

test('overlapping invocation cannot start a second workload or disturb the original completion', async t => {
  const f = await setup(t);
  const { promise: held, resolve: release } = Promise.withResolvers();
  const workload = f.options.workload;
  f.options.workload = async context => {
    f.events.push('held-workload');
    await held;
    return workload(context);
  };
  const original = completeOwnershipDiagnostic(f.options);
  try {
    assert.deepEqual(f.events, ['held-workload']);
    await assert.rejects(completeOwnershipDiagnostic({
      ...f.options,
      workload: async () => { assert.fail('overlapping workload must not run'); },
      report: async () => { assert.fail('overlapping reporter must not run'); },
    }), /ownership completion already started for this writer/u);
    assert.deepEqual(f.events, ['held-workload']);
    assert.deepEqual(f.seals, []);
  } finally {
    release();
  }
  const completed = await original;
  assert.equal(completed.status, 'complete');
  assert.equal(completed.releaseAcceptance, false);
  assert.equal(completed.heapCaptureEligible, false);
  assert.deepEqual(f.seals, ['complete']);
  assert.equal(f.events.filter(event => event === 'workload').length, 1);
  assert.equal(f.reports.length, 1);
  assert.equal((await record(f.writer, 'seal')).status, 'complete');
});
