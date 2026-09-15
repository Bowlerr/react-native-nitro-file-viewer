import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

const CLAIM = 'SIX_CYCLE_OWNERSHIP_DIAGNOSTIC_ONLY';
const ownedWriters = new WeakSet();
const limitations = 'Local terminal orchestration only. Caller-supplied journal and identity checks do not establish device/artifact binding, complete ownership attribution, heap-capture eligibility, or release acceptance.';
function check(ok, message) { if (!ok) throw new Error(message); }
function messageOf(error) {
  try { return (error instanceof Error ? error.message : String(error)).slice(0, 4096); }
  catch { return 'Unprintable primary failure'; }
}

// This helper owns exactly one invocation and terminal seal attempt per writer
// object. Ownership is never released, including after a failed seal. Callers
// must not alias one writer through multiple wrapper objects.
// The workload and hooks must await all their writes. In particular, a canceled
// workload must cancel AND drain its operations before rejecting; this helper
// cannot safely race a deadline against live work. The caller owns cancellation,
// device/process binding, launch, installed-APK checks and the complete journal
// audit. No device command, build, capture, retry or release gate occurs here.
//
// workload({persist}) must invoke the six-cycle collector once and return its
// result. Both verification hooks must return canonical JSON records containing
// verified:true, or throw; they are scoped caller assertions, not release proof.
export async function completeOwnershipDiagnostic({
  writer, workload, verifyJournal, verifyPostIdentity, report,
}) {
  check(writer && typeof writer.persist === 'function' &&
    typeof writer.seal === 'function' && typeof writer.directory === 'string' &&
    path.isAbsolute(writer.directory), 'existing exclusive evidence writer required');
  // Refuse repeats outside terminal handling: the original invocation alone
  // may run its workload, write its failure record, report, or attempt a seal.
  check(!ownedWriters.has(writer), 'ownership completion already started for this writer');
  ownedWriters.add(writer);
  const names = new Set();
  const persist = async (name, value) => {
    await writer.persist(name, value);
    names.add(name);
  };
  // Read the writer's actual canonical snapshot, not a mutable caller object.
  // The writer's seal remains responsible for replaying all recorded hashes.
  const saved = async name => JSON.parse(await readFile(path.join(writer.directory, name + '.json'), 'utf8'));
  const verification = async (name, hook, context) => {
    const value = await hook(context);
    check(value?.verified === true, name + ' must explicitly return verified:true');
    await persist(name, value); // Also enforces the writer's canonical JSON rules.
    return saved(name);
  };
  let stage = 'setup';
  let sealAttempted = false;
  let primaryError;
  let failed = false;
  let outcome;
  try {
    check(typeof workload === 'function', 'one async workload required');
    check(typeof verifyJournal === 'function', 'verifyJournal hook required');
    check(typeof verifyPostIdentity === 'function', 'verifyPostIdentity hook required');
    check(report === undefined || typeof report === 'function', 'report must be a function');
    stage = 'collect';
    const returned = await workload({ persist });
    stage = 'collector-completion';
    check(returned?.claim === CLAIM && returned.diagnosticCycles === 6 &&
      returned.completedSamples === 6 && returned.releaseAcceptance === false &&
      Object.keys(returned).every(key => ['claim', 'diagnosticCycles', 'completedSamples', 'releaseAcceptance', 'limitations'].includes(key)),
    'unexpected six-cycle diagnostic result');
    check(!names.has('failure') && !names.has('diagnostic-failure'), 'collector retained a failure');
    check(names.has('final') && [...names].filter(name => name.startsWith('sample-')).length === 6 &&
      [...names].filter(name => name.startsWith('ack-')).length === 6,
    'six saved samples and acknowledgements plus collector final required');
    for (let cycle = 1; cycle <= 6; cycle += 1) {
      const suffix = String(cycle).padStart(2, '0');
      check(names.has('sample-' + suffix) && names.has('ack-' + suffix), 'missing diagnostic cycle record');
      const sample = await saved('sample-' + suffix);
      const ack = await saved('ack-' + suffix);
      check(sample.cycle === cycle && sample.phase === 'diagnostic' &&
        ack.collectorRelease?.cycle === cycle && ack.collectorRelease.phase === 'diagnostic',
      'sample and acknowledgement cycle mismatch');
    }
    const final = await saved('final');
    check(isDeepStrictEqual(final.result, returned), 'collector final/result mismatch');
    const result = final.result;
    stage = 'journal';
    const journalVerification = await verification('diagnostic-journal-verification', verifyJournal,
      { result: structuredClone(result), persist });
    stage = 'post-identity';
    const postIdentityVerification = await verification('diagnostic-post-identity-verification', verifyPostIdentity,
      { result: structuredClone(result), journalVerification: structuredClone(journalVerification), persist });
    stage = 'summary';
    await persist('diagnostic-summary', {
      claim: CLAIM, diagnosticCycles: 6, completedSamples: 6,
      collectorResult: result, journalVerification, postIdentityVerification,
      releaseAcceptance: false, heapCaptureEligible: false, causeEstablished: false,
      noRetry: true, limitations,
    });
    stage = 'seal';
    sealAttempted = true; // Set before awaiting: even a late throw is terminal.
    const seal = await writer.seal({ status: 'complete' });
    check(seal?.status === 'complete', 'complete seal was not confirmed');
    outcome = { status: 'complete', result, seal, releaseAcceptance: false, heapCaptureEligible: false };
  } catch (error) {
    failed = true;
    primaryError = error;
    outcome = {
      status: 'failed', stage, message: messageOf(error), noRetry: true,
      releaseAcceptance: false, heapCaptureEligible: false,
      failureRecordSaved: false, sealConfirmed: false,
    };
    if (!sealAttempted) {
      try {
        await persist('diagnostic-failure', outcome);
        outcome.failureRecordSaved = true;
      } catch { /* Preserve the collection/check/storage error. */ }
      sealAttempted = true;
      try { outcome.sealConfirmed = (await writer.seal({ status: 'failed' }))?.status === 'failed'; }
      catch { /* A failed seal is never retried and cannot replace the primary error. */ }
    }
  }
  // Reporting runs after classification and the sole seal attempt. Await both
  // synchronous throws and rejected promises without reopening terminal state.
  if (typeof report === 'function') {
    try { await report(structuredClone(outcome)); }
    catch { /* Best effort only: neither success nor the primary failure changes. */ }
  }
  if (failed) throw primaryError;
  return outcome;
}
