import { fileURLToPath } from 'node:url';
export function createNativePolicy(config) {
  const {
    C,
    BINDINGS,
    LIMITS,
    PHASE_LIMITS,
    AR_TEMP_SCOPE,
    OWNER_UID,
    OWNER_THREAD_ID,
    STORAGE,
  } = config;
  const continuationMode = config.continuationMode ?? 'replace-init';
  if (!['replace-init', 'verify-only'].includes(continuationMode))
    throw Error('NATIVE_CONTINUATION_MODE');
  const verifyOnly = continuationMode === 'verify-only';
  const STEP_IDS = Object.freeze([
    'validate-retained',
    ...(verifyOnly ? [] : ['nm-before', 'replace-init']),
    'platform-archive',
    'nm-after',
    'privacy-archive',
    'runtime-sbom',
    'verify-runtime-sbom',
  ]);
  function need(value, code) {
    if (!value) {
      const e = Error(code);
      e.safeCode = code;
      throw e;
    }
  }
  const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  function modeRoot(mode) {
    need(STEP_IDS.includes(mode), 'FIXED_MODE');
    return C.run;
  }
  function childEnvironment() {
    return {
      PATH: '/usr/bin:/bin',
      LC_ALL: 'C',
      LANG: 'C',
      TMPDIR: C.tmp,
      ZERO_AR_DATE: '1',
      SOURCE_DATE_EPOCH: BINDINGS.engineSourceDateEpoch,
    };
  }
  function expectedExitResult(actualExit, signal, expectedExit) {
    need([0, 1].includes(expectedExit), 'EXPECTED_EXIT_DOMAIN');
    const accepted = signal === null && actualExit === expectedExit;
    return {
      actualExitCode: actualExit,
      actualExitSignal: signal,
      expectedExitCode: expectedExit,
      accepted,
      logicalSupervisorExitCode: accepted
        ? 0
        : Number.isInteger(actualExit) && actualExit !== 0
          ? actualExit
          : 75,
    };
  }
  function assertSequence(history, id) {
    need(
      STEP_IDS[history.length] === id &&
        history.every(
          (x, i) =>
            x.id === STEP_IDS[i] &&
            x.accepted === true &&
            x.ownership === 'RELEASEABLE' &&
            x.pendingOperations === 0
        ),
      'SEQUENCE_OR_PRIOR_FAILURE'
    );
  }
  function proposedGrantShape(g) {
    need(
      g?.kind ===
        (verifyOnly
          ? 'NFV_IOS_RETAINED_VERIFY_ONLY_ONE_USE_GRANT'
          : 'NFV_IOS_RETAINED_CANDIDATE_CONTINUATION_ONE_USE_GRANT') &&
        g.executionApproved === true &&
        g.copyExecutionApproved === false &&
        g.retainedCandidateOwnershipApproved === true &&
        g.ranlibTemporaryNeighborApproved === !verifyOnly &&
        g.archiveMutationApproved === !verifyOnly &&
        g.runtimeVerificationApproved === true &&
        g.confinementProofAccepted === true,
      'DISABLED_OR_UNREVIEWED'
    );
    need(
      g.maximumInvocations === 1 &&
        g.maximumRuntimeCopies === 0 &&
        g.maximumArchiveMutations === (verifyOnly ? 0 : 1) &&
        g.maximumCompilerProcesses === 0 &&
        g.maximumTopLevelChildren === STEP_IDS.length,
      'EXECUTION_COUNTS'
    );
    need(
      g.ownerThreadId === OWNER_THREAD_ID &&
        g.runRoot === C.run &&
        equal(g.allowedSequence, STEP_IDS) &&
        equal(g.limits, LIMITS) &&
        equal(g.phaseLimits, PHASE_LIMITS),
      'OWNER_NAMESPACE_GUARDS'
    );
    need(BINDINGS.helper !== null, 'HELPER_UNBOUND');
    need(equal(g.inputPins, executionInputPins()), 'DERIVATIVE_INPUT_BINDING');
    need(
      BINDINGS.partialCandidate.archive.path === C.archive &&
        BINDINGS.partialCandidate.archive.beforeBytes ===
          BINDINGS.beforeArchivePin.bytes &&
        BINDINGS.partialCandidate.archive.beforeSha256 ===
          BINDINGS.beforeArchivePin.sha256,
      'PARTIAL_EXPECTATION_SCOPE'
    );
    need(equal(g.ranlibTemporaryScope, AR_TEMP_SCOPE), 'AR_TEMP_GRANT_SCOPE');
    if (verifyOnly) {
      need(
        g.continuationMode === continuationMode &&
          g.resumeProvenanceApproved === true,
        'VERIFY_ONLY_GRANT_MODE'
      );
      const r = BINDINGS.resume;
      need(
        r &&
          r.priorRunRoot !== C.run &&
          r.currentArchive.path === C.archive &&
          r.currentArchive.name === C.targetRelative &&
          r.currentArchive.beforeBytes === BINDINGS.beforeArchivePin.bytes &&
          r.currentArchive.beforeSha256 === BINDINGS.beforeArchivePin.sha256,
        'VERIFY_ONLY_INPUT_SCOPE'
      );
    }
    validateOwnershipTransfer(g.ownershipTransfer);
  }
  function currentCandidateArchive() {
    return verifyOnly
      ? BINDINGS.resume.currentArchive
      : BINDINGS.partialCandidate.archive;
  }
  function assertImmediateDispatch({
    at,
    epoch,
    issuedAt,
    firstChild,
    horizon,
    failures,
    pendingOperations,
    parentReadDescriptors,
  }) {
    need(
      Number.isFinite(at) &&
        Number.isFinite(horizon) &&
        at + LIMITS.termGraceMs + LIMITS.closeGraceMs + LIMITS.ioMs < horizon,
      'REMAINING_TIME'
    );
    need(
      Array.isArray(failures) &&
        failures.length === 0 &&
        pendingOperations === 0 &&
        parentReadDescriptors === 0,
      'FINAL_SPAWN_GATE'
    );
    if (firstChild)
      need(
        Number.isFinite(epoch) &&
          Number.isFinite(issuedAt) &&
          issuedAt <= epoch &&
          epoch < issuedAt + 120000,
        'DISPATCH_EXPIRED'
      );
  }

  function executionInputPins() {
    return {
      additionalEvidence: BINDINGS.additionalEvidence ?? [],
      sourceRuntimeBom: BINDINGS.sourceRuntime.runtimeSbom,
      sourceLinkBom: BINDINGS.sourceRuntime.sourceLinkSbom,
      sourceAcceptance: BINDINGS.sourceRuntime.acceptancePin,
      beforeArchive: BINDINGS.beforeArchivePin,
      mappedObject: BINDINGS.mappedObjectPin,
      mappedObjectAcceptance: BINDINGS.mappedObjectAcceptancePin,
      mappedRecipe: BINDINGS.mappedRecipePin,
      helperAcceptance: BINDINGS.helper?.acceptancePin ?? null,
      retainedCopyStdout: BINDINGS.retainedCandidate.copyStdoutPin,
      retainedParentResult: BINDINGS.retainedCandidate.parentResultPin,
      retainedDisposition: BINDINGS.retainedCandidate.dispositionPin,
      previousConsumedGrant: BINDINGS.retainedCandidate.previousGrantPin,
      failedArGrant: BINDINGS.partialCandidate.failedGrantPin,
      failedArDisposition: BINDINGS.partialCandidate.failurePin,
      postArSnapshot: BINDINGS.partialCandidate.snapshotPin,
      partialArchiveStart: {
        path: BINDINGS.partialCandidate.archive.path,
        bytes: BINDINGS.partialCandidate.archive.bytes,
        sha256: BINDINGS.partialCandidate.archive.sha256,
      },
      ...(verifyOnly ? { verifyOnlyResume: BINDINGS.resume } : {}),
    };
  }
  function validateOwnershipTransfer(t) {
    const expected = [
      'approved',
      'candidateRoot',
      'previousGrantSha256',
      'dispositionSha256',
      'allowedMutablePaths',
      'candidateRootIdentity',
      'runtimeCopies',
      'previousAttemptEnded',
    ].sort();
    need(t && equal(Object.keys(t).sort(), expected), 'TRANSFER_FIELDS');
    need(
      t.approved === true &&
        t.previousAttemptEnded === true &&
        t.runtimeCopies === 0 &&
        t.candidateRoot === C.runtime,
      'TRANSFER_APPROVAL'
    );
    need(
      t.previousGrantSha256 ===
        (verifyOnly
          ? BINDINGS.resume.previousGrant.sha256
          : BINDINGS.partialCandidate.failedGrantPin.sha256) &&
        t.dispositionSha256 ===
          (verifyOnly
            ? BINDINGS.resume.acceptance.sha256
            : BINDINGS.partialCandidate.failurePin.sha256),
      'TRANSFER_PROVENANCE'
    );
    need(
      equal(
        t.allowedMutablePaths,
        verifyOnly
          ? [C.sourceLink, C.environment]
          : [C.archive, C.sourceLink, C.environment]
      ),
      'TRANSFER_WRITE_SCOPE'
    );
    const r = t.candidateRootIdentity,
      keys = ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs', 'uid'];
    need(
      r &&
        equal(Object.keys(r).sort(), keys.slice().sort()) &&
        keys.every((k) => typeof r[k] === 'string' && /^[0-9]+$/.test(r[k])) &&
        r.uid === String(OWNER_UID),
      'TRANSFER_ROOT_IDENTITY'
    );
    return t;
  }

  need(
    C &&
      BINDINGS &&
      LIMITS &&
      PHASE_LIMITS &&
      AR_TEMP_SCOPE &&
      Number.isSafeInteger(OWNER_UID) &&
      typeof OWNER_THREAD_ID === 'string' &&
      STORAGE,
    'NATIVE_POLICY_CONFIG'
  );
  need(
    Array.isArray(C.controlFiles) &&
      C.controlFiles.length > 0 &&
      new Set(C.controlFiles).size === C.controlFiles.length,
    'CANONICAL_CONTROL_CLOSURE'
  );
  need(
    LIMITS.stopBytesEach === 1000000000 &&
      PHASE_LIMITS.stopBytesEach === 1000000000 &&
      STORAGE.stopBytesEach === 1000000000,
    'FIXED_DECIMAL_FLOOR'
  );
  need(PHASE_LIMITS.ownedTotalBytes === 1073741824, 'FIXED_SHARED_OWNED_CAP');
  const exactTemporaryPattern =
    '^' +
    C.archive.replace(/\./g, '[.]') +
    '[.]' +
    '[A-Za-z0-9]'.repeat(6) +
    '$';
  need(
    AR_TEMP_SCOPE.allowedPhase === 'replace-init' &&
      AR_TEMP_SCOPE.filenamePrefix === C.archive + '.' &&
      AR_TEMP_SCOPE.pattern === exactTemporaryPattern &&
      AR_TEMP_SCOPE.maximumCount === 1 &&
      AR_TEMP_SCOPE.maximumBytes === 4194304 &&
      equal(AR_TEMP_SCOPE.requireAbsence, [
        'before-dispatch',
        'after-child-settled',
        'final-success',
      ]) &&
      AR_TEMP_SCOPE.preserveOnFailure === true,
    'FIXED_AR_TEMPORARY_SCOPE'
  );
  const sharedModules = [
    'owned-process.mjs',
    'native-policy.mjs',
    'native-helpers.mjs',
    'native-continuation.mjs',
    'context.mjs',
    'validate-retained.mjs',
  ].map((name) => fileURLToPath(new URL(name, import.meta.url)));
  need(
    C.configPath === C.prefix + '/context.json' &&
      C.validateEntrypoint === sharedModules.at(-1),
    'NATIVE_ENTRY_CONTEXT_IDENTITY'
  );
  need(
    [
      C.configPath,
      C.validateEntrypoint,
      C.prefix + '/native-adapter.mjs',
      ...sharedModules,
    ].every((path) => C.controlFiles.includes(path)),
    'SHARED_IMPORT_CLOSURE'
  );
  return {
    C,
    BINDINGS,
    LIMITS,
    PHASE_LIMITS,
    AR_TEMP_SCOPE,
    OWNER_UID,
    OWNER_THREAD_ID,
    STORAGE,
    STEP_IDS,
    continuationMode,
    verifyOnly,
    currentCandidateArchive,
    need,
    equal,
    modeRoot,
    expectedExitResult,
    assertSequence,
    assertImmediateDispatch,
    proposedGrantShape,
    childEnvironment,
    executionInputPins,
    validateOwnershipTransfer,
  };
}
