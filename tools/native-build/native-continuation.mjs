import fs from 'node:fs';
import fsp from 'node:fs/promises';
import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
import {
  Supervisor,
  attachChild as attachOwnedChild,
} from './owned-process.mjs';
import { createNativePolicy } from './native-policy.mjs';
import { createNativeHelpers } from './native-helpers.mjs';
export function createNativeContinuation(config) {
  const policy = createNativePolicy(config),
    {
      C,
      BINDINGS,
      LIMITS,
      PHASE_LIMITS,
      STEP_IDS,
      continuationMode,
      verifyOnly,
      currentCandidateArchive,
      OWNER_UID,
      need,
      equal,
      modeRoot,
      expectedExitResult,
      assertSequence,
      assertImmediateDispatch,
      proposedGrantShape,
    } = policy;
  const {
    tracked,
    capacitySample,
    PrivateStore,
    acknowledgedOutput,
    readBounded,
    readPin,
    openReadDescriptorCount,
    waitForReadDescriptorClosure,
    writeGenerated,
    openWriteDescriptorCount,
    waitForWriteDescriptorClosure,
    auditOwnedTree,
    assertArTemporaryAbsent,
    parseRuntimeManifest,
    normalizedNmRecords,
    withPinnedPartialArchive,
    COPY_IO_KINDS,
    requestFor,
  } = createNativeHelpers(policy);
  const hash = (b) => crypto.createHash('sha256').update(b).digest('hex'),
    now = () => performance.now();
  const tuple = async (p) => {
    const s = await fsp.lstat(p, { bigint: true });
    return Object.fromEntries(
      ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs', 'uid'].map((k) => [
        k,
        String(s[k]),
      ])
    );
  };
  const code = (e) => {
    try {
      return typeof e?.safeCode === 'string' &&
        /^[A-Z0-9_]{1,80}$/.test(e.safeCode)
        ? e.safeCode
        : 'DERIVATIVE_OR_IO_FAILURE';
    } catch {
      return 'DERIVATIVE_OR_IO_FAILURE';
    }
  };
  const descriptors = () =>
    openReadDescriptorCount() + openWriteDescriptorCount();
  function closedControlPin(key, pin) {
    need(
      pin &&
        typeof pin === 'object' &&
        equal(Object.keys(pin).sort(), ['bytes', 'sha256']),
      'CONTROL_PIN_FIELDS'
    );
    return { path: key, bytes: pin.bytes, sha256: pin.sha256 };
  }
  function controlPaths() {
    need(BINDINGS.helper?.controlPins?.length > 0, 'HELPER_UNBOUND');
    return C.controlFiles.concat(
      BINDINGS.sourcePins.map((p) => p.path),
      BINDINGS.helper.controlPins.map((p) => p.path)
    );
  }

  function attachChild(sup, request, options = {}) {
    return attachOwnedChild(sup, request, {
      ...options,
      sandbox: C.sandbox,
      runRoot: modeRoot(request.mode),
    });
  }

  function tickOwned(supervisors, active, request, at = now()) {
    if (
      active &&
      request &&
      active.childStart !== null &&
      !active.childSettled() &&
      at - active.childStart >= request.workMs
    )
      active.fail('PHASE_WORK_TIMEOUT');
    for (const s of supervisors) s.tick();
    if (active && supervisors.some((s) => s !== active && s.failures.length))
      active.fail('PRIOR_PHASE_FAILURE');
  }
  function acceptCopyReport(body) {
    need(body.length <= LIMITS.stdoutBytes, 'COPY_REPORT_BOUND');
    const r = JSON.parse(body.toString('utf8')),
      x = r.result;
    need(
      r.kind === 'COPY_CHILD_PRE_FINAL' &&
        r.successClaim === false &&
        r.errorCode === null &&
        r.outputAcknowledgmentStillRequired === true &&
        x?.kind === 'FRESH_MANIFEST_COPY',
      'COPY_REPORT_SCOPE'
    );
    need(
      x.fileCount === BINDINGS.expectedManifest.fileCount &&
        x.directoryCount === BINDINGS.expectedManifest.directoryCount &&
        x.totalBytes === BINDINGS.expectedManifest.totalBytes &&
        x.sourceTreeSha256 === BINDINGS.expectedManifest.treeSha256 &&
        x.noHardlinksOrSourceWrites === true,
      'COPY_MANIFEST_RESULT'
    );
    need(
      r.pendingOperations === 0 &&
        r.readDescriptors === 0 &&
        r.writeDescriptors === 0 &&
        r.allRecordedTimely === true &&
        equal(r.failures, []) &&
        Array.isArray(r.operationLedger) &&
        r.operations === r.operationLedger.length &&
        r.operations <= 16384,
      'COPY_IO_CLOSURE'
    );
    need(
      equal(r.kindCodes, COPY_IO_KINDS) &&
        r.operations ===
          5 +
            4 * BINDINGS.expectedManifest.fileCount +
            2 * BINDINGS.expectedManifest.directoryCount,
      'COPY_IO_EXPECTED_ACCOUNTING'
    );
    need(
      r.operationLedger.every(
        (a, i) =>
          Array.isArray(a) &&
          a.length === 8 &&
          a[0] === i + 1 &&
          Number.isInteger(a[1]) &&
          a[1] >= 0 &&
          a[1] < r.kindCodes.length &&
          Number.isFinite(a[2]) &&
          Number.isFinite(a[3]) &&
          Number.isFinite(a[4]) &&
          a[4] >= a[2] &&
          a[4] < a[3] &&
          Math.abs(a[3] - a[2] - LIMITS.ioMs) < 0.001 &&
          a[5] === true &&
          a[6] === false &&
          a[7] === false
      ),
      'COPY_IO_LEDGER'
    );
    return {
      ...x,
      actualChildExitRequired: true,
      recordedPreOutputOperations: r.operations,
      allRecordedTimely: true,
      descriptors: 0,
      rawLedgerStdoutSha256: hash(body),
      rawLedgerRetainedInPhaseStdout: true,
    };
  }

  function acceptRetainedReport(body, expected) {
    need(body.length <= LIMITS.stdoutBytes, 'CANDIDATE_REPORT_BOUND');
    const r = JSON.parse(body.toString('utf8')),
      x = r.result;
    need(
      r.kind === 'RETAINED_VALIDATION_CHILD_PRE_FINAL' &&
        r.successClaim === false &&
        r.errorCode === null &&
        r.outputAcknowledgmentStillRequired === true &&
        x?.kind === 'PINNED_PARTIAL_CANDIDATE_CURRENT_VALIDATION',
      'CANDIDATE_REPORT_SCOPE'
    );
    need(
      r.bootstrapContext?.kind === 'BOUNDED_CONTEXT_BOOTSTRAP' &&
        r.bootstrapContext.released === true &&
        r.bootstrapContext.ownedReadDescriptors === 0 &&
        equal(r.bootstrapContext.pendingOperations, []) &&
        equal(r.bootstrapContext.failures, []),
      'CANDIDATE_BOOTSTRAP_CLOSURE'
    );
    need(
      x.fileCount === expected.fileCount &&
        x.directoryCount === expected.directoryCount &&
        x.totalBytes === expected.totalBytes &&
        x.currentTreeSha256 === expected.treeSha256 &&
        x.originalSourceTreeSha256 === BINDINGS.expectedManifest.treeSha256 &&
        x.validationBasis ===
          'PINNED_PARTIAL_ARCHIVE_AND_ORIGINAL_OTHER_2593_FILES' &&
        x.readOnly === true &&
        x.strictEntryInventory === true &&
        x.privateSingleLinkFiles === true &&
        x.runtimeCopies === 0,
      'CANDIDATE_MANIFEST_RESULT'
    );
    need(
      r.pendingOperations === 0 &&
        r.readDescriptors === 0 &&
        r.writeDescriptors === 0 &&
        r.allRecordedTimely === true &&
        equal(r.failures, []) &&
        Array.isArray(r.operationLedger) &&
        r.operations === r.operationLedger.length &&
        r.operations <= 16384,
      'CANDIDATE_IO_CLOSURE'
    );
    need(
      equal(r.kindCodes, COPY_IO_KINDS) &&
        r.operations ===
          3 +
            BINDINGS.expectedManifest.directoryCount +
            2 * BINDINGS.expectedManifest.fileCount,
      'CANDIDATE_IO_EXPECTED_ACCOUNTING'
    );
    need(
      r.operationLedger.every(
        (a, i) =>
          Array.isArray(a) &&
          a.length === 8 &&
          a[0] === i + 1 &&
          Number.isInteger(a[1]) &&
          a[1] >= 0 &&
          a[1] < r.kindCodes.length &&
          Number.isFinite(a[2]) &&
          Number.isFinite(a[3]) &&
          Number.isFinite(a[4]) &&
          a[4] >= a[2] &&
          a[4] < a[3] &&
          Math.abs(a[3] - a[2] - LIMITS.ioMs) < 0.001 &&
          a[5] === true &&
          a[6] === false &&
          a[7] === false
      ),
      'CANDIDATE_IO_LEDGER'
    );
    return {
      ...x,
      actualChildExitRequired: true,
      recordedPreOutputOperations: r.operations,
      allRecordedTimely: true,
      descriptors: 0,
      rawLedgerStdoutSha256: hash(body),
    };
  }
  function acceptRetainedProvenance(copyBody, parentBody, dispositionBody) {
    const copy = acceptCopyReport(copyBody),
      p = JSON.parse(parentBody),
      d = JSON.parse(dispositionBody),
      r = p.rawState,
      s = p.snapshot;
    need(
      p.kind === 'INIT_DERIVATIVE_PHASE_PRE_FINAL' &&
        p.id === 'copy-runtime' &&
        p.proofPassed === false &&
        p.parentDescriptors === 0 &&
        p.logicalSupervisorExitCode === 0 &&
        r?.actualExitCode === 0 &&
        r.actualCloseCode === 0 &&
        r.actualExitSignal === null &&
        r.exitEventSeen === true,
      'RETAINED_PARENT_RECEIPT'
    );
    need(
      s?.ownership === 'RELEASEABLE' &&
        s.closed === true &&
        s.childSettled === true &&
        s.stdoutClosed === true &&
        s.stderrClosed === true &&
        s.groupAbsent === true &&
        equal(s.pendingOperations, []) &&
        equal(s.failures, ['INDEX_SYMBOL_NAME']),
      'RETAINED_OLD_CLOSURE'
    );
    need(
      d.kind ===
        'NFV_DERIVATIVE_ACTUAL_COPY_COMPLETE_INDEX_SOURCE_PREFLIGHT_FAILURE' &&
        d.original?.noLiveHandle === true &&
        d.original.appCommand?.exitCode === 75 &&
        d.grant?.consumed === true &&
        d.grant.replayPermitted === false &&
        d.grant.sha256 === BINDINGS.retainedCandidate.previousGrantPin.sha256,
      'RETAINED_DISPOSITION'
    );
    need(
      d.retainedCandidate?.path === C.runtime &&
        d.retainedCandidate.reuseOrContinuationAutomaticallyPermitted ===
          false &&
        d.actualCopy?.actualChildExitZeroAlsoBound === true &&
        d.actualCopy.sourceTreeSha256 === copy.sourceTreeSha256 &&
        d.actualParent?.parentDescriptors === 0 &&
        d.actualParent.groupAbsent === true &&
        d.actualParent.ownership === 'RELEASEABLE' &&
        d.notPerformed?.archiveMutation === 0 &&
        d.notPerformed.compiler === 0,
      'RETAINED_IDENTITY_AND_HISTORY'
    );
    return {
      kind: 'PREVIOUS_COPY_AND_ENDED_ATTEMPT_BOUND',
      copy,
      previousGrant: BINDINGS.retainedCandidate.previousGrantPin,
      disposition: BINDINGS.retainedCandidate.dispositionPin,
      previousOuterExit: 75,
      previousCopyChildExit: 0,
      previousFailure: 'INDEX_SYMBOL_NAME',
      automaticallyReusable: false,
    };
  }

  function acceptPartialProvenance(failureBody, snapshotBody) {
    const f = JSON.parse(failureBody),
      s = JSON.parse(snapshotBody),
      x = s.observed,
      g = BINDINGS.partialCandidate.failedGrantPin;
    need(
      f.kind === 'NFV_REVIEWED_RANLIB_TEMP_PROFILE_ACTUAL_FAILURE_PRESERVED' &&
        f.grant?.path === g.path &&
        f.grant.bytes === g.bytes &&
        f.grant.sha256 === g.sha256 &&
        f.actualOriginal?.exit === 75 &&
        f.actualOriginal.commandExact === true &&
        f.actualOriginal.cwdExact === true &&
        f.actualOriginal.untruncated === true,
      'PARTIAL_FAILED_GRANT'
    );
    const a = f.archiveAttempt,
      c = f.finalClosure,
      d = f.disposition,
      errors = [
        'GROUP_PROBE_ERROR',
        'SIGNAL_ERROR',
        'CHILD_EXIT',
        'ACTUAL_CHILD_EXIT_REJECTED',
      ];
    need(
      a?.rawState?.actualExitCode === 1 &&
        a.rawState.actualCloseCode === 1 &&
        a.rawState.actualExitSignal === null &&
        a.rawState.exitEventSeen === true &&
        a.logicalExit === 1 &&
        equal(a.failures, errors),
      'PARTIAL_FAILED_AR'
    );
    need(
      c?.actualChildSettled === true &&
        c.childClosed === true &&
        c.stdoutClosed === true &&
        c.stderrClosed === true &&
        c.groupAbsent === true &&
        equal(c.pendingOperations, []) &&
        c.parentDescriptors === 0 &&
        c.allCompletedIoTimely === true &&
        c.priorErrorsNotWaived === true,
      'PARTIAL_FAILED_CLOSURE'
    );
    need(
      d?.totalFailedArAttempts === 3 &&
        d.allHandlesEnded === true &&
        d.grantConsumed === true &&
        d.replayApproved === false &&
        d.copy === 0 &&
        d.compiler === 0 &&
        d.downstreamProofs === 0,
      'PARTIAL_FAILED_DISPOSITION'
    );
    need(
      s.kind === 'NFV_RANLIB_TEMP_CURRENT_STATE_RECEIPT' &&
        s.originalReceipt?.exit_code === 0 &&
        x?.kind === 'EXACT_RANLIB_NEIGHBOR_STATE_OBSERVATION' &&
        x.materialWrites === 0 &&
        x.otherMaterialReads === 0 &&
        x.recursiveTraversal === false &&
        x.files?.length === 3 &&
        x.stopForDisposition === false &&
        x.directoryObservation?.matchingNeighborCount === 0,
      'PARTIAL_STATE_RECEIPT'
    );
    const archive = x.files.find((p) => p.path === C.archive),
      l = x.files.find((p) => p.path === C.sourceLink),
      e = x.files.find((p) => p.path === C.environment);
    need(
      archive?.bytes === BINDINGS.partialCandidate.archive.bytes &&
        archive.sha256 === BINDINGS.partialCandidate.archive.sha256 &&
        archive.stableNoFollowFdRead === true,
      'PARTIAL_ARCHIVE_STATE'
    );
    const oldEnv = BINDINGS.sourceRuntime.metadataPins.find((p) =>
      p.path.endsWith('/engine-metadata.env')
    );
    need(
      l?.bytes === BINDINGS.sourceRuntime.sourceLinkSbom.bytes &&
        l.sha256 === BINDINGS.sourceRuntime.sourceLinkSbom.sha256 &&
        l.matchesPrior === true &&
        e?.bytes === oldEnv.bytes &&
        e.sha256 === oldEnv.sha256 &&
        e.matchesPrior === true,
      'PARTIAL_METADATA_STATE'
    );
    return {
      kind: 'PINNED_PARTIAL_ARCHIVE_AFTER_FAILED_AR',
      failedGrant: g,
      stateReceipt: BINDINGS.partialCandidate.snapshotPin,
      failedDisposition: BINDINGS.partialCandidate.failurePin,
      archive: BINDINGS.partialCandidate.archive,
      priorArRawExit: 1,
      priorFailedArAttempts: 3,
      priorSupervisorFailures: a.failures,
      errorsWaived: false,
      originalComparisonBaseline: BINDINGS.beforeArchivePin,
    };
  }

  function assertPriorPhase(result, recipe, id, previousGrant, expectedArgv) {
    const raw = result?.rawState,
      s = result?.snapshot;
    need(
      result?.kind === 'INIT_DERIVATIVE_PHASE_PRE_FINAL' &&
        result.successClaim === false &&
        result.actualCallerExitRequired === true &&
        result.id === id &&
        result.proofPassed === true &&
        result.logicalSupervisorExitCode === 0 &&
        result.parentDescriptors === 0 &&
        raw?.actualExitCode === 0 &&
        raw.actualCloseCode === 0 &&
        raw.actualExitSignal === null &&
        raw.exitEventSeen === true &&
        raw.expectedExitCode === 0,
      'RESUME_PHASE_RESULT'
    );
    need(
      s?.ownership === 'RELEASEABLE' &&
        s.childSettled === true &&
        s.closed === true &&
        s.stdoutClosed === true &&
        s.stderrClosed === true &&
        s.groupAbsent === true &&
        equal(s.pendingOperations, []) &&
        equal(s.failures, []) &&
        equal(s.errorDetails, []) &&
        s.errorDetailOverflow === false &&
        s.lifecycleTrace?.overflow === false &&
        s.firstPhysicalSettlement?.withinWorkDeadline === true &&
        s.horizonPassed === false &&
        Array.isArray(s.completedOperations) &&
        s.completedOperations.length > 0 &&
        s.completedOperations.every(
          (o) => o.timely === true && o.error === false
        ),
      'RESUME_PHASE_CLOSURE'
    );
    const q = recipe?.request;
    need(
      recipe?.id === id &&
        recipe.proof &&
        q?.id === id &&
        q.mode === id &&
        q.cwd === previousGrant.runRoot &&
        q.expectedExit === 0 &&
        q.env?.NFV_DERIVATIVE_GRANT_SHA256 ===
          BINDINGS.resume.previousGrant.sha256 &&
        equal(q.argv, expectedArgv) &&
        q.program === expectedArgv[0] &&
        q.profile ===
          previousGrant.runRoot.slice(0, -4) +
            (id === 'replace-init' ? '/derivative-ar.sb' : '/derivative.sb'),
      'RESUME_PHASE_REQUEST'
    );
    return recipe.proof;
  }
  function acceptVerifyOnlyResume(
    e,
    { comparison, preflight, historicalManifest, currentToolPins }
  ) {
    need(verifyOnly && BINDINGS.resume, 'VERIFY_ONLY_MODE_REQUIRED');
    const r = BINDINGS.resume,
      g = e.previousGrant,
      caller = e.caller;
    const acceptance = e.acceptance;
    const current = currentCandidateArchive();
    need(
      acceptance?.kind ===
        'NFV_CANONICAL_ARCHIVE_OPERATION_ACCEPTED_PLATFORM_HELPER_STOP' &&
        acceptance.archiveOperationAccepted === true &&
        acceptance.nativeComponentAccepted === false &&
        acceptance.overallExitCode === 75 &&
        acceptance.previousGrantSha256 === r.previousGrant.sha256 &&
        acceptance.previousGrant?.consumed === true &&
        acceptance.previousGrant.replayPermitted === false &&
        acceptance.priorRunRoot === r.priorRunRoot &&
        acceptance.subsequentPlatformDispatched === true &&
        acceptance.priorPostOutputAcceptanceSourceEnforced === true &&
        equal(acceptance.acceptedPhases, [
          'validate-retained',
          'nm-before',
          'replace-init',
        ]) &&
        acceptance.failedPhase === 'platform-archive' &&
        equal(acceptance.currentArchive, {
          path: current.path,
          bytes: current.bytes,
          sha256: current.sha256,
        }) &&
        acceptance.postArObservation?.path === r.currentState.path &&
        acceptance.postArObservation.sha256 === r.currentState.sha256 &&
        acceptance.actualOriginal?.commandCwdExitAndCompleteOutputBound ===
          true &&
        acceptance.actualOriginal.liveHandle === false &&
        acceptance.archiveOperation?.actualArRsExit === 0 &&
        acceptance.archiveOperation.preservationPassed === true &&
        equal(
          acceptance.archiveOperation.afterArchive,
          comparison.afterArchive
        ) &&
        equal(
          acceptance.archiveOperation.beforeArchive,
          comparison.beforeArchive
        ) &&
        equal(
          acceptance.archiveOperation.replacementObject,
          comparison.replacementObject
        ),
      'RESUME_ACCEPTED_OPERATION_DISPOSITION'
    );
    const acceptedPins = acceptance.priorActualPins;
    need(
      Array.isArray(acceptedPins) &&
        [
          r.previousCaller,
          ...Object.values(r.phases).flatMap((p) => [p.result, p.recipe]),
        ].every((p) =>
          acceptedPins.some(
            (a) =>
              a.path === p.path && a.bytes === p.bytes && a.sha256 === p.sha256
          )
        ),
      'RESUME_ACCEPTED_RECEIPT_PINS'
    );
    need(
      g?.kind === 'NFV_IOS_RETAINED_CANDIDATE_CONTINUATION_ONE_USE_GRANT' &&
        g.runRoot === r.priorRunRoot &&
        g.runRoot !== C.run &&
        g.ownerThreadId === config.OWNER_THREAD_ID &&
        g.executionApproved === true &&
        g.archiveMutationApproved === true &&
        g.maximumArchiveMutations === 1 &&
        g.maximumInvocations === 1 &&
        g.maximumRuntimeCopies === 0 &&
        g.maximumCompilerProcesses === 0 &&
        equal(g.allowedSequence, [
          'validate-retained',
          'nm-before',
          'replace-init',
          'platform-archive',
          'nm-after',
          'privacy-archive',
          'runtime-sbom',
          'verify-runtime-sbom',
        ]),
      'RESUME_PREVIOUS_GRANT'
    );
    need(
      caller?.kind === 'NFV_CANONICAL_RETAINED_NATIVE_EXACT_ACTUAL' &&
        caller.finalExitCode === 75 &&
        caller.liveHandle === false &&
        caller.redispatchAuthorized === false &&
        caller.cwd === C.project &&
        ['path', 'bytes', 'sha256'].every(
          (k) => caller.grant?.[k] === r.previousGrant[k]
        ) &&
        Array.isArray(caller.chunks) &&
        caller.chunks.at(-1)?.exit_code === 75 &&
        caller.chunks.every((c) => typeof c.output === 'string'),
      'RESUME_PREVIOUS_CALLER'
    );
    const quote = (s) => "'" + String(s).replaceAll("'", "'\\''") + "'";
    const expectedCommand = [
      C.node,
      r.priorRunRoot.slice(0, -4) + '/native-adapter.mjs',
      r.previousGrant.path,
      r.previousGrant.bytes,
      r.previousGrant.sha256,
    ]
      .map(quote)
      .join(' ');
    need(
      caller.command === expectedCommand &&
        acceptance.actualOriginal.appCommand?.exitCode === 75 &&
        acceptance.actualOriginal.appCommand.cwd === C.project &&
        acceptance.actualOriginal.appCommand.output?.truncated === false &&
        acceptance.actualOriginal.appCommand.output.text ===
          caller.chunks.map((c) => c.output).join(''),
      'RESUME_ACCEPTED_RAW_CALLER'
    );
    const lines = caller.chunks
      .flatMap((c) => c.output.split('\n').filter(Boolean))
      .map((s) => JSON.parse(s));
    need(
      lines.length === 4 &&
        lines.every(
          (l, i) =>
            l.kind === 'INIT_DERIVATIVE_PHASE_CALLER_PRE_FINAL' &&
            l.successClaim === false &&
            l.id === g.allowedSequence[i] &&
            l.ownership === 'RELEASEABLE' &&
            l.parentDescriptors === 0
        ) &&
        lines
          .slice(0, 3)
          .every(
            (l) =>
              l.rawExit === 0 &&
              l.rawSignal === null &&
              l.expectedExit === 0 &&
              l.logicalExit === 0 &&
              l.proofPassed === true &&
              equal(l.failures, [])
          ) &&
        lines[3].rawExit === 65 &&
        lines[3].logicalExit === 65 &&
        lines[3].proofPassed === false &&
        equal(lines[3].failures, ['CHILD_EXIT', 'ACTUAL_CHILD_EXIT_REJECTED']),
      'RESUME_PREVIOUS_PHASE_SEQUENCE'
    );
    const failed = e.platform?.result,
      failedRecipe = e.platform?.recipe,
      fs = failed?.snapshot,
      fq = failedRecipe?.request;
    need(
      failed?.kind === 'INIT_DERIVATIVE_PHASE_PRE_FINAL' &&
        failed.id === 'platform-archive' &&
        failed.proofPassed === false &&
        failed.parentDescriptors === 0 &&
        failed.logicalSupervisorExitCode === 65 &&
        failed.rawState?.actualExitCode === 65 &&
        failed.rawState.actualCloseCode === 65 &&
        failed.rawState.actualExitSignal === null &&
        failed.rawState.exitEventSeen === true &&
        Number.isSafeInteger(fs?.pid) &&
        fs.pid > 0 &&
        fs.closed === true &&
        fs.stdoutClosed === true &&
        fs.stderrClosed === true &&
        fs.groupAbsent === true &&
        fs.childSettled === true &&
        fs.ownership === 'RELEASEABLE' &&
        equal(fs.pendingOperations, []) &&
        equal(fs.failures, ['CHILD_EXIT', 'ACTUAL_CHILD_EXIT_REJECTED']) &&
        fs.lifecycleTrace?.overflow === false &&
        fs.lifecycleTrace.records.some(
          (x) => x.event === 'ARM' && x.ownedPid === fs.pid
        ) &&
        failedRecipe.id === 'platform-archive' &&
        failedRecipe.proof === null &&
        fq?.cwd === g.runRoot &&
        fq.program === C.bash &&
        fq.expectedExit === 0 &&
        fq.env?.NFV_DERIVATIVE_GRANT_SHA256 === r.previousGrant.sha256 &&
        equal(fq.argv, [
          C.bash,
          C.platformScript,
          C.archive,
          'arm64',
          'IOSSIMULATOR',
          '14.5',
          '26.0',
        ]) &&
        e.platform.stderr.toString('utf8') ===
          'fatal error: ' +
            C.otool +
            ": can't find or exec: " +
            C.otoolClassic +
            ' (Operation not permitted)\n',
      'RESUME_SUBSEQUENT_PLATFORM_DISPATCH'
    );
    const previousPrefix = r.priorRunRoot.slice(0, -4),
      previousContext = previousPrefix + '/context.json',
      previousContextPin = g.controlPins?.[previousContext];
    need(
      previousContextPin && r.priorRunRoot.endsWith('/run'),
      'RESUME_PREVIOUS_CONTEXT'
    );
    const vp = assertPriorPhase(
      e.validation.result,
      e.validation.recipe,
      'validate-retained',
      g,
      [
        C.node,
        C.validateEntrypoint,
        previousContext,
        String(previousContextPin.bytes),
        previousContextPin.sha256,
        'NFV_ADMITTED_RETAINED_CANDIDATE_VALIDATION',
      ]
    );
    const validated = acceptRetainedReport(
      e.validation.stdout,
      historicalManifest
    );
    need(
      equal(vp.currentValidation, validated) &&
        equal(vp.sourcePreflight, preflight),
      'RESUME_VALIDATION_PROOF'
    );
    const np = assertPriorPhase(e.nm.result, e.nm.recipe, 'nm-before', g, [
      C.nm,
      '-gU',
      '-m',
      BINDINGS.beforeArchivePin.path,
    ]);
    need(
      equal(g.toolPins?.[C.nm], currentToolPins[C.nm]) &&
        equal(np.inputArchive, BINDINGS.beforeArchivePin) &&
        e.nm.result.outputBytes.stdout === e.nm.stdout.length &&
        e.nm.result.outputBytes.stderr === 0,
      'RESUME_BASELINE_NM_BINDING'
    );
    const beforeNm = normalizedNmRecords(e.nm.stdout);
    need(
      np.kind === 'BASE_ARCHIVE_DEFINED_NM_RECORDS' &&
        np.count === beforeNm.length &&
        np.identitySha256 === hash(Buffer.from(JSON.stringify(beforeNm))) &&
        np.ordinarySectionAddressesExcluded === true &&
        np.commonAndAbsoluteValuesPreserved === true &&
        np.bindingAndWeakAttributesPreserved === true,
      'RESUME_BASELINE_NM_PROOF'
    );
    const ap = assertPriorPhase(e.ar.result, e.ar.recipe, 'replace-init', g, [
      C.ar,
      '-rs',
      C.archive,
      BINDINGS.mappedObjectPin.path,
    ]);
    need(
      ap.actualArRsExit === 0 &&
        ap.indexRegenerationExecuted === true &&
        ap.zeroArDate === '1' &&
        equal(ap.comparison, comparison) &&
        ['arTemporaryAbsenceBefore', 'arTemporaryAbsenceAfter'].every(
          (k) =>
            ap[k]?.kind === 'AR_TEMP_ABSENT' &&
            ap[k].matchingNames === 0 &&
            ap[k].exactPattern === config.AR_TEMP_SCOPE.pattern
        ),
      'RESUME_COMPLETED_ARCHIVE_PROOF'
    );
    const state = e.currentState;
    need(
      comparison.preservationPassed === true &&
        comparison.afterArchive.bytes === current.bytes &&
        comparison.afterArchive.sha256 === current.sha256 &&
        equal(comparison.beforeArchive, {
          bytes: BINDINGS.beforeArchivePin.bytes,
          sha256: BINDINGS.beforeArchivePin.sha256,
        }) &&
        equal(comparison.replacementObject, {
          bytes: BINDINGS.mappedObjectPin.bytes,
          sha256: BINDINGS.mappedObjectPin.sha256,
        }),
      'RESUME_LIVE_ARCHIVE_COMPARISON'
    );
    const expected = [
      current,
      BINDINGS.sourceRuntime.sourceLinkSbom,
      BINDINGS.sourceRuntime.metadataPins.find((p) =>
        p.path.endsWith('/engine-metadata.env')
      ),
    ];
    need(
      state?.kind === 'CANONICAL_POST_AR_THREE_FILES_AND_HELPER_ONLY' &&
        state.candidateRoot?.path === C.runtime &&
        state.candidateMaterialFilesRead === 3 &&
        state.fullTreeWalks === 0 &&
        state.helperExecutions === 0 &&
        state.archiveMutations === 0 &&
        state.parent?.temporaryNeighborCount === 0 &&
        state.files?.length === 3 &&
        expected.every(
          (p, i) =>
            state.files[i]?.bytes === p.bytes &&
            state.files[i].sha256 === p.sha256 &&
            state.files[i].path ===
              (i === 0 ? C.archive : i === 1 ? C.sourceLink : C.environment)
        ) &&
        state.helper?.path === C.otoolClassic &&
        state.helper.sha256 === currentToolPins[C.otoolClassic]?.sha256,
      'RESUME_POST_AR_OBSERVATION'
    );
    return {
      beforeNm,
      provenance: {
        kind: 'ACCEPTED_COMPLETED_ARCHIVE_REPLACEMENT_REUSED_WITH_LIVE_COMPARISON',
        previousGrant: r.previousGrant,
        previousCaller: r.previousCaller,
        acceptance: r.acceptance,
        phasePins: r.phases,
        currentState: r.currentState,
        priorValidation: validated,
        baselineNmIdentitySha256: np.identitySha256,
        liveComparison: comparison,
        archiveMutationThisInvocation: 0,
        historicalPlatformFailure:
          'MISSING_OTOOL_CLASSIC_EXECUTABLE_PERMISSION',
        historicalFailureWaived: false,
      },
    };
  }
  function assertMetadataPrerequisites(
    platform,
    symbolProof,
    privacyPassed,
    comparison
  ) {
    need(
      platform?.kind === 'ALL_CHANGED_ARCHIVE_MEMBERS_PLATFORM_PASS' &&
        symbolProof?.kind === 'ARCHIVE_DEFINED_NM_RECORDS_EQUAL' &&
        privacyPassed === true &&
        comparison?.preservationPassed === true,
      'METADATA_BEFORE_NATIVE_PROOFS'
    );
  }

  function acceptPlatformLine(body, physicalMembers) {
    const text = body.toString('utf8').trim(),
      m =
        /^members=(\d+) build_versions=(\d+) platforms=(\d+) minimums=(\d+) sdks=(\d+) legacy=0 wrong_platform=0 wrong_minimum=0 wrong_sdk=0$/.exec(
          text
        );
    need(
      m && m.slice(1).every((x) => Number(x) === physicalMembers - 1),
      'ARCHIVE_PLATFORM_REPORT'
    );
    return {
      kind: 'ALL_CHANGED_ARCHIVE_MEMBERS_PLATFORM_PASS',
      members: physicalMembers - 1,
      architecture: 'arm64',
      platform: 'IOSSIMULATOR',
      minimum: '14.5',
      sdkPolicy: '26.0_OR_EXPLICIT_NA_PER_EXISTING_VERIFIER',
      stdoutSha256: hash(body),
    };
  }
  function compareRuntimeInventory(
    originalBody,
    derivedBody,
    { archivePin, sourceLinkPin, environmentPin }
  ) {
    const old = JSON.parse(originalBody),
      fresh = JSON.parse(derivedBody),
      a = old.components,
      b = fresh.components;
    need(
      Array.isArray(a) &&
        Array.isArray(b) &&
        a.length === 2594 &&
        b.length === a.length,
      'DERIVATIVE_RUNTIME_FILE_COUNT'
    );
    const allowed = new Map([
        [C.targetRelative, archivePin],
        ['source-link/ios-arm64.cdx.json', sourceLinkPin],
        ['engine-metadata.env', environmentPin],
      ]),
      changed = [];
    let unchanged = 0;
    for (let i = 0; i < a.length; i++) {
      need(a[i].name === b[i].name, 'DERIVATIVE_RUNTIME_FILE_ORDER');
      if (!allowed.has(a[i].name)) {
        need(equal(a[i], b[i]), 'OTHER_RUNTIME_COMPONENT_CHANGED');
        unchanged++;
        continue;
      }
      const pin = allowed.get(a[i].name),
        hs = b[i].hashes,
        sz = b[i].properties?.find(
          (x) => x.name === 'nitro-file-viewer:size-bytes'
        )?.value;
      need(
        hs?.length === 1 &&
          hs[0].alg === 'SHA-256' &&
          hs[0].content === pin.sha256 &&
          Number(sz) === pin.bytes,
        'DERIVATIVE_RUNTIME_CHANGED_PIN'
      );
      changed.push(a[i].name);
    }
    need(
      changed.length === 3 &&
        fresh.metadata?.timestamp ===
          new Date(Number(BINDINGS.engineSourceDateEpoch) * 1000).toISOString(),
      'DERIVATIVE_RUNTIME_TIMESTAMP_OR_SCOPE'
    );
    const p = fresh.metadata.component.properties;
    need(
      p.find((x) => x.name === 'nitro-file-viewer:platform')?.value ===
        'ios-simulator-arm64',
      'DERIVATIVE_PLATFORM_IDENTITY'
    );
    return {
      kind: 'EXACT_DERIVATIVE_RUNTIME_INVENTORY_DIFF',
      fileCount: b.length,
      unchangedFileComponents: unchanged,
      changedPaths: changed,
      root: fresh.metadata.component['bom-ref'],
      serialNumber: fresh.serialNumber,
      runtimeBomPin: {
        path: C.runtimeBom,
        bytes: derivedBody.length,
        sha256: hash(derivedBody),
      },
      allOtherRuntimeFileContentIdentitiesPreserved: true,
    };
  }
  async function run(grantPath, bytes, sha) {
    const start = now(),
      startedAtUtc = new Date().toISOString(),
      absoluteDeadlineEpochMs = Date.now() + LIMITS.absoluteMs;
    const supervisors = [],
      history = [],
      receipts = [];
    let active = null,
      request = null,
      grant = null,
      issued = null,
      manifest = null,
      rootPins = null,
      helper = null,
      setup = false,
      sampling = null,
      scratchAt = -Infinity,
      interrupted = false;
    let sourceBom = null,
      sourceLink = null,
      sourceEnvironment = null,
      mapped = null,
      before = null,
      comparison = null,
      preflight = null,
      beforeNm = null,
      archivePin = null,
      platform = null,
      sourceLinkPin = null,
      environmentPin = null,
      metadataProof = null,
      inventoryProof = null,
      retainedProvenance = null,
      currentValidation = null,
      partialProvenance = null,
      resumeProvenance = null,
      symbolProof = null,
      finalArTempAbsence = null;
    const make = () => {
      const s = new Supervisor({
        limits: LIMITS,
        startAt: start,
        now,
        probeGroup: (id) => {
          try {
            process.kill(id, 0);
            return true;
          } catch (e) {
            if (e.code === 'ESRCH') return false;
            throw e;
          }
        },
        signal: (id, signal) => process.kill(id, signal),
      });
      supervisors.push(s);
      return s;
    };
    const signalOwner = () => {
      interrupted = true;
      for (const s of supervisors) s.fail('OWNER_INTERRUPT');
    };
    process.on('SIGINT', signalOwner);
    process.on('SIGTERM', signalOwner);
    const timer = setInterval(
      () => tickOwned(supervisors, active, request),
      PHASE_LIMITS.tickerMs
    );
    const op = (s, kind, start) => {
      const abort = new AbortController();
      return tracked(
        s,
        kind,
        LIMITS.ioMs,
        () => start(abort.signal),
        () => abort.abort()
      );
    };
    const sample = (s) => capacitySample(s, fsp),
      audit = (s) =>
        op(s, 'OWNED_SCRATCH', (signal) =>
          auditOwnedTree({
            signal,
            manifest,
            allowArTemp:
              request?.id === 'replace-init' &&
              s === active &&
              !s.childSettled(),
          })
        );
    const stopSampling = async () => {
      if (sampling) await sampling;
      sampling = null;
    };
    const periodic = setInterval(() => {
      if (
        active &&
        !active.childSettled() &&
        active.failures.length === 0 &&
        !sampling
      ) {
        const s = active,
          due = now() - scratchAt >= PHASE_LIMITS.scratchPeriodMs;
        if (due) scratchAt = now();
        sampling = (async () => {
          await sample(s);
          if (due && setup) await audit(s);
        })()
          .catch((e) => s.fail(code(e)))
          .finally(() => {
            sampling = null;
          });
      }
    }, PHASE_LIMITS.capacityPeriodMs);
    const generated = async (s, path, body, replace = false) => {
      await sample(s);
      need(s.storageHealthy(), 'WRITE_LATCHED');
      return op(s, 'PRIVATE_WRITE', (signal) =>
        writeGenerated(path, body, { replace, signal })
      );
    };
    const checkRoots = (s) =>
      op(s, 'INPUT_RECHECK', async (signal) => {
        for (const [p, t] of Object.entries(rootPins)) {
          signal.throwIfAborted();
          need(equal(await tuple(p), t), 'PROTECTED_ROOT_DRIFT');
        }
        signal.throwIfAborted();
        need(
          equal(
            await tuple(C.runtime),
            grant.ownershipTransfer.candidateRootIdentity
          ),
          'RETAINED_ROOT_DRIFT'
        );
      });
    let exit = 75;
    try {
      const first = make();
      active = first;
      need(
        config.bootstrapContext?.kind === 'BOUNDED_CONTEXT_BOOTSTRAP' &&
          config.bootstrapContext.released === true &&
          config.bootstrapContext.ownedReadDescriptors === 0 &&
          equal(config.bootstrapContext.pendingOperations, []) &&
          equal(config.bootstrapContext.failures, []),
        'PARENT_CONTEXT_UNSETTLED'
      );
      const raw = await op(first, 'SETUP_IO', (signal) =>
        readBounded(grantPath, 65536, { signal })
      );
      need(
        raw.body.length === Number(bytes) && hash(raw.body) === sha,
        'GRANT_PIN'
      );
      grant = JSON.parse(raw.body);
      proposedGrantShape(grant);
      issued = Date.parse(grant.issuedAtUtc);
      need(
        Number.isFinite(issued) &&
          issued <= Date.now() &&
          Date.now() < issued + 120000,
        'DISPATCH_EXPIRED'
      );
      const paths = controlPaths();
      need(
        new Set(paths).size === paths.length &&
          equal(Object.keys(grant.controlPins).sort(), [...paths].sort()),
        'CONTROL_CLOSURE'
      );
      await op(first, 'SETUP_IO', async (signal) => {
        for (const p of paths)
          await readPin(closedControlPin(p, grant.controlPins[p]), {
            signal,
            noFollow: true,
          });
        for (const p of [
          ...BINDINGS.sourcePins,
          ...BINDINGS.helper.controlPins,
        ])
          need(
            equal(grant.controlPins[p.path], {
              bytes: p.bytes,
              sha256: p.sha256,
            }),
            'PINNED_SOURCE_CONTROL'
          );
        for (const p of [
          BINDINGS.scopePin,
          BINDINGS.reuseHandoff,
          BINDINGS.sourceRuntime.acceptancePin,
          BINDINGS.mappedObjectAcceptancePin,
          BINDINGS.mappedRecipePin,
          BINDINGS.helper.acceptancePin,
          ...BINDINGS.sourceRuntime.metadataPins,
          ...BINDINGS.toolMetadataPins,
          ...(BINDINGS.additionalEvidence ?? []),
          BINDINGS.retainedCandidate.previousGrantPin,
          BINDINGS.partialCandidate.failedGrantPin,
        ])
          await readPin(p, { signal });
      });
      const required = BINDINGS.toolRequirements.map((p) => p.path);
      need(
        equal(Object.keys(grant.toolPins).sort(), [...required].sort()),
        'TOOL_CLOSURE'
      );
      await op(first, 'SETUP_IO', async (signal) => {
        for (const r of BINDINGS.toolRequirements) {
          const p = grant.toolPins[r.path];
          need(p.path === r.path && p.canonical === r.canonical, 'TOOL_ROLE');
          const real = await fsp.realpath(r.path),
            s = await fsp.stat(r.path);
          need(
            real === p.canonical &&
              s.isFile() &&
              s.size === p.bytes &&
              s.dev === p.device &&
              s.ino === p.inode &&
              s.mtimeMs === p.mtimeMs &&
              s.uid === p.uid &&
              (s.mode & 511) === p.mode,
            'TOOL_METADATA'
          );
          await readPin(p, { signal });
        }
      });
      sourceBom = (
        await op(first, 'SETUP_IO', (signal) =>
          readPin(BINDINGS.sourceRuntime.runtimeSbom, { signal })
        )
      ).body;
      manifest = withPinnedPartialArchive(
        parseRuntimeManifest(sourceBom, BINDINGS.expectedManifest),
        currentCandidateArchive()
      );
      const priorCopy = (
        await op(first, 'SETUP_IO', (signal) =>
          readPin(BINDINGS.retainedCandidate.copyStdoutPin, {
            signal,
            noFollow: true,
          })
        )
      ).body;
      const priorParent = (
        await op(first, 'SETUP_IO', (signal) =>
          readPin(BINDINGS.retainedCandidate.parentResultPin, {
            signal,
            noFollow: true,
          })
        )
      ).body;
      const priorDisposition = (
        await op(first, 'SETUP_IO', (signal) =>
          readPin(BINDINGS.retainedCandidate.dispositionPin, {
            signal,
            noFollow: true,
          })
        )
      ).body;
      retainedProvenance = acceptRetainedProvenance(
        priorCopy,
        priorParent,
        priorDisposition
      );
      priorCopy.fill(0);
      priorParent.fill(0);
      priorDisposition.fill(0);
      const failedAr = (
          await op(first, 'SETUP_IO', (signal) =>
            readPin(BINDINGS.partialCandidate.failurePin, {
              signal,
              noFollow: true,
            })
          )
        ).body,
        postAr = (
          await op(first, 'SETUP_IO', (signal) =>
            readPin(BINDINGS.partialCandidate.snapshotPin, {
              signal,
              noFollow: true,
            })
          )
        ).body;
      partialProvenance = acceptPartialProvenance(failedAr, postAr);
      failedAr.fill(0);
      postAr.fill(0);
      need(
        Object.keys(BINDINGS.ranlibToolPin).every(
          (k) => grant.toolPins[C.ranlib]?.[k] === BINDINGS.ranlibToolPin[k]
        ),
        'RANLIB_PIN'
      );
      sourceLink = (
        await op(first, 'SETUP_IO', (signal) =>
          readPin(BINDINGS.sourceRuntime.sourceLinkSbom, { signal })
        )
      ).body;
      sourceEnvironment = (
        await op(first, 'SETUP_IO', (signal) =>
          readPin(
            BINDINGS.sourceRuntime.metadataPins.find((p) =>
              p.path.endsWith('/engine-metadata.env')
            ),
            { signal }
          )
        )
      ).body;
      mapped = (
        await op(first, 'SETUP_IO', (signal) =>
          readPin(BINDINGS.mappedObjectPin, { signal })
        )
      ).body;
      helper = await op(
        first,
        'SETUP_IO',
        () => import(BINDINGS.helper.modulePath)
      );
      for (const name of [
        'assertInitMemberSource',
        'compareInitMemberDerivative',
        'deriveSourceLinkSbom',
      ])
        need(typeof helper[name] === 'function', 'HELPER_INTERFACE');
      await op(first, 'SETUP_IO', async (signal) => {
        need(
          equal(
            Object.keys(grant.rootIdentities).sort(),
            [...C.protectedRoots].sort()
          ),
          'PROTECTED_ROOT_CLOSURE'
        );
        rootPins = {};
        for (const p of C.protectedRoots) {
          signal.throwIfAborted();
          const s = await fsp.lstat(p);
          need(
            s.isDirectory() &&
              !s.isSymbolicLink() &&
              s.uid === OWNER_UID &&
              (await fsp.realpath(p)) === p,
            'PROTECTED_ROOT_OWNER'
          );
          rootPins[p] = await tuple(p);
          need(
            equal(rootPins[p], grant.rootIdentities[p]),
            'PROTECTED_ROOT_IDENTITY'
          );
        }
        need(
          (await fsp.realpath(C.prefix)) === C.prefix &&
            (await fsp.lstat(C.prefix)).uid === OWNER_UID,
          'OWNED_PREFIX'
        );
        const candidate = await fsp.lstat(C.runtime);
        need(
          candidate.isDirectory() &&
            !candidate.isSymbolicLink() &&
            candidate.uid === OWNER_UID &&
            (candidate.mode & 511) === 448 &&
            (await fsp.realpath(C.runtime)) === C.runtime &&
            equal(
              await tuple(C.runtime),
              grant.ownershipTransfer.candidateRootIdentity
            ),
          'RETAINED_ROOT_ADMISSION'
        );
      });
      if (verifyOnly) {
        const r = BINDINGS.resume;
        const loadBody = (pin) =>
          op(
            first,
            'SETUP_IO',
            async (signal) =>
              (await readPin(pin, { signal, noFollow: true })).body
          );
        const loadJson = async (pin) => JSON.parse(await loadBody(pin));
        const evidence = {
          acceptance: await loadJson(r.acceptance),
          previousGrant: await loadJson(r.previousGrant),
          caller: await loadJson(r.previousCaller),
          currentState: await loadJson(r.currentState),
        };
        for (const [name, id] of [
          ['validation', 'validate-retained'],
          ['nm', 'nm-before'],
          ['ar', 'replace-init'],
          ['platform', 'platform-archive'],
        ]) {
          const pins = r.phases[id];
          evidence[name] = {
            result: await loadJson(pins.result),
            recipe: await loadJson(pins.recipe),
            ...(pins.stdout ? { stdout: await loadBody(pins.stdout) } : {}),
            ...(pins.stderr ? { stderr: await loadBody(pins.stderr) } : {}),
          };
        }
        before = await loadBody(BINDINGS.beforeArchivePin);
        preflight = helper.assertInitMemberSource(before, {
          beforeArchivePin: BINDINGS.beforeArchivePin,
        });
        const after = await loadBody(currentCandidateArchive());
        try {
          comparison = helper.compareInitMemberDerivative(
            before,
            after,
            mapped,
            {
              beforeArchivePin: BINDINGS.beforeArchivePin,
              replacementObjectPin: BINDINGS.mappedObjectPin,
            }
          );
          const accepted = acceptVerifyOnlyResume(evidence, {
            comparison,
            preflight,
            historicalManifest: withPinnedPartialArchive(
              parseRuntimeManifest(sourceBom, BINDINGS.expectedManifest),
              BINDINGS.partialCandidate.archive
            ),
            currentToolPins: grant.toolPins,
          });
          resumeProvenance = accepted.provenance;
          beforeNm = accepted.beforeNm;
          archivePin = { path: C.archive, ...comparison.afterArchive };
        } finally {
          before.fill(0);
          after.fill(0);
          mapped.fill(0);
          before = null;
          mapped = null;
          evidence.validation.stdout?.fill(0);
          evidence.nm.stdout?.fill(0);
        }
      }
      need(!fs.existsSync(C.run), 'CONSUMED_NAMESPACE');
      await sample(first);
      process.umask(0o077);
      await op(first, 'SETUP_IO', async () => {
        for (const p of [
          C.run,
          C.proof,
          C.tmp,
          C.run + '/logs',
          ...STEP_IDS.map((id) => C.run + '/logs/' + id),
        ])
          await fsp.mkdir(p, { mode: 0o700 });
      });
      setup = true;
      for (let i = 0; i < STEP_IDS.length; i++) {
        const id = STEP_IDS[i],
          sup = i === 0 ? first : make();
        active = sup;
        request = requestFor(id, sha, {
          path: C.configPath,
          ...grant.controlPins[C.configPath],
        });
        const store = new PrivateStore(sup, {
          root: C.run + '/logs/' + id,
          fs: fsp,
          sample: () => sample(sup),
        });
        let attached = null,
          rawState = null,
          buffers = {
            stdout: Buffer.alloc(0),
            stderr: Buffer.alloc(0),
            outBytes: 0,
            errBytes: 0,
          },
          proof = null,
          arTempBefore = null,
          arTempAfter = null;
        try {
          assertSequence(history, id);
          need(
            !interrupted && supervisors.every((s) => s.failures.length === 0),
            'LATCHED_FAILURE'
          );
          need(descriptors() === 0, 'PARENT_DESCRIPTOR_HOLD');
          if (id === 'replace-init') {
            need(
              preflight?.sourcePreflightPassed === true && before !== null,
              'BEFORE_AR_PREFLIGHT_REQUIRED'
            );
            await op(sup, 'INPUT_RECHECK', (signal) =>
              readPin(BINDINGS.mappedObjectPin, { signal })
            );
          }
          await sample(sup);
          await audit(sup);
          if (id === 'replace-init')
            arTempBefore = await op(sup, 'INPUT_RECHECK', (signal) =>
              assertArTemporaryAbsent({ signal })
            );
          sup.tick();
          assertImmediateDispatch({
            at: now(),
            epoch: Date.now(),
            issuedAt: issued,
            firstChild: i === 0,
            horizon: sup.horizon,
            failures: supervisors.flatMap((s) => s.failures),
            pendingOperations: supervisors.reduce((n, s) => n + s.ops.size, 0),
            parentReadDescriptors: descriptors(),
          });
          attached = attachChild(sup, request);
          await sup.wait(() => sup.childSettled());
          await stopSampling();
          await sup.wait(() => sup.ops.size === 0);
          rawState = attached.state();
          buffers = attached.buffers();
          if (id === 'replace-init')
            arTempAfter = await op(sup, 'INPUT_RECHECK', (signal) =>
              assertArTemporaryAbsent({ signal })
            );
          need(
            rawState.exitEventSeen &&
              expectedExitResult(
                rawState.actualExitCode,
                rawState.actualExitSignal,
                request.expectedExit
              ).accepted,
            'ACTUAL_CHILD_EXIT_REJECTED'
          );
          need(
            sup.failures.length === 0 &&
              buffers.outBytes === buffers.stdout.length &&
              buffers.errBytes === buffers.stderr.length,
            'CHILD_OR_PIPE_FAILURE'
          );
          await checkRoots(sup);
          await audit(sup);
          if (id === 'validate-retained') {
            currentValidation = acceptRetainedReport(buffers.stdout, manifest);
            proof = {
              currentValidation,
              retainedProvenance,
              partialProvenance,
              ownershipTransfer: grant.ownershipTransfer,
              ...(verifyOnly ? { resumeProvenance } : {}),
            };
            if (!verifyOnly) {
              before = (
                await op(sup, 'OUTPUT_READ', (signal) =>
                  readPin(BINDINGS.beforeArchivePin, { signal, noFollow: true })
                )
              ).body;
              preflight = helper.assertInitMemberSource(before, {
                beforeArchivePin: BINDINGS.beforeArchivePin,
              });
            }
            need(
              preflight.sourcePreflightPassed === true &&
                preflight.memberOrdinal === 16 &&
                preflight.memberName === 'init.o',
              'BEFORE_AR_PREFLIGHT'
            );
            proof = { ...proof, sourcePreflight: preflight };
          } else if (id === 'nm-before') {
            beforeNm = normalizedNmRecords(buffers.stdout);
            proof = {
              kind: 'BASE_ARCHIVE_DEFINED_NM_RECORDS',
              inputArchive: BINDINGS.beforeArchivePin,
              count: beforeNm.length,
              identitySha256: hash(Buffer.from(JSON.stringify(beforeNm))),
              ordinarySectionAddressesExcluded: true,
              commonAndAbsoluteValuesPreserved: true,
              bindingAndWeakAttributesPreserved: true,
            };
          } else if (id === 'replace-init') {
            const after = (
              await op(sup, 'OUTPUT_READ', (signal) =>
                readBounded(C.archive, PHASE_LIMITS.archiveBytes, { signal })
              )
            ).body;
            comparison = helper.compareInitMemberDerivative(
              before,
              after,
              mapped,
              {
                beforeArchivePin: BINDINGS.beforeArchivePin,
                replacementObjectPin: BINDINGS.mappedObjectPin,
              }
            );
            need(
              comparison.preservationPassed === true,
              'ARCHIVE_PRESERVATION'
            );
            archivePin = { path: C.archive, ...comparison.afterArchive };
            proof = {
              comparison,
              actualArRsExit: 0,
              zeroArDate: '1',
              indexRegenerationExecuted: true,
              arTemporaryAbsenceBefore: arTempBefore,
              arTemporaryAbsenceAfter: arTempAfter,
            };
            before.fill(0);
            mapped.fill(0);
            after.fill(0);
            before = null;
            mapped = null;
          } else if (id === 'platform-archive') {
            platform = acceptPlatformLine(
              buffers.stdout,
              comparison.physicalMemberCount
            );
            await op(sup, 'INPUT_RECHECK', (signal) =>
              readPin(archivePin, { signal })
            );
            proof = platform;
          } else if (id === 'nm-after') {
            const after = normalizedNmRecords(buffers.stdout);
            need(equal(beforeNm, after), 'ARCHIVE_DEFINED_SYMBOLS_CHANGED');
            proof = {
              kind: 'ARCHIVE_DEFINED_NM_RECORDS_EQUAL',
              count: after.length,
              identitySha256: hash(Buffer.from(JSON.stringify(after))),
              ordinarySectionAddressesExcluded: true,
              commonAndAbsoluteValuesPreserved: true,
              bindingAndWeakAttributesPreserved: true,
              baseAndDerivativeSamePinnedNm: true,
            };
            symbolProof = proof;
          } else if (id === 'privacy-archive') {
            assertMetadataPrerequisites(
              platform,
              symbolProof,
              rawState.actualExitCode === 1 &&
                rawState.actualExitSignal === null,
              comparison
            );
            proof = {
              kind: 'UNCHANGED_NATIVE_RUST_MATCHER_NO_MATCH',
              expectedRawExit: 1,
              wholeTargetArchive: true,
              noPatternRelaxation: true,
            };
            await op(sup, 'INPUT_RECHECK', (signal) =>
              readPin(archivePin, { signal })
            );
            const platformDocument = {
              kind: 'INIT_ARCHIVE_PLATFORM_DERIVATION',
              changedArchive: archivePin,
              changedArchiveAllMemberProof: platform,
              ancestorStaticInputPlatformReportSha256:
                BINDINGS.ancestralPlatformReportSha256,
              unchangedArchives: 354,
              unchangedArchiveBasis:
                'ANCESTRAL_PLATFORM_PLUS_BOUND_PREVIOUS_COPY_AND_CURRENT_VALIDATION; REQUIRES_FINAL_EXACT_RUNTIME_BOM_DIFF',
              sourceRuntimeBom: BINDINGS.sourceRuntime.runtimeSbom,
              sourceComponentAcceptance: BINDINGS.sourceRuntime.acceptancePin,
              nonTargetArchiveMemberPreservation: comparison,
              ...(verifyOnly
                ? {
                    priorArRsExit: 0,
                    archiveMutationThisInvocation: 0,
                    resumeProvenance,
                  }
                : { actualArRsExit: 0 }),
              actualCallerExitStillRequired: true,
              all355Rescanned: false,
            };
            const platformBytes = Buffer.from(
              JSON.stringify(platformDocument, null, 2) + '\n'
            );
            await generated(sup, C.platformReport, platformBytes);
            const platformSha = hash(platformBytes),
              environmentText = sourceEnvironment.toString('utf8'),
              oldLine =
                'STATIC_INPUT_PLATFORM_REPORT_SHA256=' +
                BINDINGS.ancestralPlatformReportSha256;
            need(
              environmentText.split(oldLine).length === 2,
              'ANCESTRAL_PLATFORM_METADATA'
            );
            const nextEnvironment = Buffer.from(
              environmentText.replace(
                oldLine,
                'STATIC_INPUT_PLATFORM_REPORT_SHA256=' + platformSha
              )
            );
            need(
              nextEnvironment.length <= PHASE_LIMITS.smallMetadataBytes,
              'ENVIRONMENT_BODY_BOUND'
            );
            const derived = helper.deriveSourceLinkSbom(
              sourceLink,
              comparison,
              {
                sourceLinkPin: BINDINGS.sourceRuntime.sourceLinkSbom,
                timestamp: new Date(
                  Number(BINDINGS.engineSourceDateEpoch) * 1000
                ).toISOString(),
                derivationEvidence: {
                  objectAcceptanceSha256:
                    BINDINGS.mappedObjectAcceptancePin.sha256,
                  recipeSha256: BINDINGS.mappedRecipePin.sha256,
                },
              }
            );
            need(
              typeof derived.jsonText === 'string' &&
                derived.report?.otherSourceLinkDataUnchanged === true &&
                derived.report.evidenceAcceptanceVerifiedByHelper === false,
              'SOURCE_LINK_DERIVATION_CONTRACT'
            );
            const nextLink = Buffer.from(derived.jsonText);
            need(
              nextLink.length === derived.report.sourceLinkAfter.bytes &&
                hash(nextLink) === derived.report.sourceLinkAfter.sha256,
              'SOURCE_LINK_DERIVED_PIN'
            );
            await generated(sup, C.sourceLink, nextLink, true);
            await generated(sup, C.environment, nextEnvironment, true);
            sourceLinkPin = {
              path: C.sourceLink,
              ...derived.report.sourceLinkAfter,
            };
            environmentPin = {
              path: C.environment,
              bytes: nextEnvironment.length,
              sha256: hash(nextEnvironment),
            };
            await op(sup, 'INPUT_RECHECK', (signal) =>
              readPin(sourceLinkPin, { signal })
            );
            await op(sup, 'INPUT_RECHECK', (signal) =>
              readPin(environmentPin, { signal })
            );
            metadataProof = {
              sourceLink: derived.report,
              environmentPin,
              platformReportPin: {
                path: C.platformReport,
                bytes: platformBytes.length,
                sha256: platformSha,
              },
              timestampMeaning:
                'PINNED_ENGINE_SOURCE_EPOCH_NOT_ACTUAL_EXECUTION_TIME',
              actualStartedAtUtc: startedAtUtc,
            };
            proof = { ...proof, metadata: metadataProof };
          } else if (id === 'runtime-sbom') {
            const b = await op(sup, 'OUTPUT_READ', (signal) =>
              readBounded(C.runtimeBom, PHASE_LIMITS.metadataBytes, { signal })
            );
            inventoryProof = compareRuntimeInventory(sourceBom, b.body, {
              archivePin,
              sourceLinkPin,
              environmentPin,
            });
            proof = inventoryProof;
          } else if (id === 'verify-runtime-sbom') {
            const b = await op(sup, 'OUTPUT_READ', (signal) =>
              readBounded(C.runtimeBom, PHASE_LIMITS.metadataBytes, { signal })
            );
            const repeated = compareRuntimeInventory(sourceBom, b.body, {
              archivePin,
              sourceLinkPin,
              environmentPin,
            });
            need(equal(repeated, inventoryProof), 'FINAL_RUNTIME_BOM_DRIFT');
            proof = {
              kind: 'EXACT_EXISTING_RUNTIME_VERIFIER_PASS',
              actualVerifierExit: 0,
              inventory: inventoryProof,
            };
            finalArTempAbsence = await op(sup, 'INPUT_RECHECK', (signal) =>
              assertArTemporaryAbsent({ signal })
            );
            const finalDocument = {
              kind: 'EXACT_RETAINED_INIT_MEMBER_ONLY_SIMULATOR_DERIVATIVE',
              bootstrapContext: config.bootstrapContext,
              finalArTempAbsence,
              retainedProvenance,
              currentValidation,
              partialProvenance,
              ...(verifyOnly
                ? {
                    continuationMode,
                    resumeProvenance,
                    archiveMutationThisInvocation: 0,
                  }
                : {}),
              priorFailedArAttempts: 3,
              ownershipTransfer: grant.ownershipTransfer,
              archive: archivePin,
              sourceArchive: BINDINGS.beforeArchivePin,
              preflight,
              comparison,
              metadata: metadataProof,
              inventory: inventoryProof,
              sourceComponent: BINDINGS.sourceRuntime.acceptancePin,
              mappedObjectAcceptance: BINDINGS.mappedObjectAcceptancePin,
              mappedRecipe: BINDINGS.mappedRecipePin,
              actualStartedAtUtc: startedAtUtc,
              actualGrantIssuedAtUtc: grant.issuedAtUtc,
              sourceDateEpoch: BINDINGS.engineSourceDateEpoch,
              allExpectedChildProofsBeforeFinalOutput: true,
              actualCallerExitRequired: true,
              all42GatesUnchanged: true,
              productionRuntimeOverwritten: false,
            };
            await generated(
              sup,
              C.derivationReport,
              JSON.stringify(finalDocument, null, 2) + '\n'
            );
          }
        } catch (e) {
          sup.fail(code(e));
        } finally {
          await sup.wait(() => sup.childSettled());
          await stopSampling();
          await sup.wait(() => sup.ops.size === 0);
        }
        try {
          if (attached) {
            rawState = attached.state();
            buffers = attached.buffers();
          }
          if (setup && sup.storageHealthy() && sup.now() < sup.horizon) {
            await store.write('stdout.private.txt', buffers.stdout);
            await store.write('stderr.private.txt', buffers.stderr);
            await store.write(
              'recipe.private.json',
              JSON.stringify({ id, request, proof }, null, 2) + '\n'
            );
            await store.write(
              'RESULT.json',
              JSON.stringify(
                {
                  kind: 'INIT_DERIVATIVE_PHASE_PRE_FINAL',
                  successClaim: false,
                  actualCallerExitRequired: true,
                  id,
                  rawState,
                  logicalSupervisorExitCode: sup.exit,
                  proofPassed: !!proof && sup.failures.length === 0,
                  parentDescriptors: descriptors(),
                  snapshot: sup.snapshot(),
                  outputBytes: {
                    stdout: buffers.outBytes,
                    stderr: buffers.errBytes,
                  },
                },
                null,
                2
              ) + '\n'
            );
            await audit(sup);
          }
          await acknowledgedOutput(
            sup,
            process.stdout,
            JSON.stringify({
              kind: 'INIT_DERIVATIVE_PHASE_CALLER_PRE_FINAL',
              successClaim: false,
              id,
              rawExit: rawState?.actualExitCode ?? null,
              rawSignal: rawState?.actualExitSignal ?? null,
              expectedExit: request.expectedExit,
              logicalExit: sup.exit,
              proofPassed: !!proof && sup.failures.length === 0,
              failures: sup.failures,
              ownership:
                descriptors() === 0 ? sup.snapshot().ownership : 'HOLD',
              parentDescriptors: descriptors(),
              absoluteDeadlineEpochMs,
            }) + '\n',
            async () => {
              try {
                return await sample(sup);
              } catch {
                return false;
              }
            }
          );
        } catch (e) {
          sup.fail(code(e));
        }
        await sup.wait(() => sup.released());
        const accepted = sup.canSucceed() && !!proof && descriptors() === 0,
          entry = {
            id,
            accepted,
            ownership: sup.snapshot().ownership,
            pendingOperations: sup.ops.size,
            rawState,
            logicalExit: sup.exit,
            failures: [...sup.failures],
            reservedPrivateBytes: sup.reservedBytes,
          };
        history.push(entry);
        receipts.push({ entry, proof, snapshot: sup.snapshot() });
        if (!accepted) break;
      }
      if (
        history.length === STEP_IDS.length &&
        history.every((x) => x.accepted) &&
        supervisors.every((s) => s.canSucceed())
      ) {
        const s = supervisors.at(-1),
          store = new PrivateStore(s, {
            root: C.run,
            fs: fsp,
            sample: () => sample(s),
          });
        await store.write(
          'RESULT.json',
          JSON.stringify(
            {
              kind: 'INIT_DERIVATIVE_COMPLETE_PRE_FINAL',
              successClaim: false,
              actualCallerExitRequired: true,
              history,
              archivePin,
              metadataProof,
              inventoryProof,
              runtimeCopies: 0,
              retainedProvenance,
              currentValidation,
              partialProvenance,
              ...(verifyOnly
                ? {
                    continuationMode,
                    resumeProvenance,
                    archiveMutationThisInvocation: 0,
                  }
                : {}),
              priorFailedArAttempts: 3,
              ownershipTransfer: grant.ownershipTransfer,
              oneArRsReplacement: !verifyOnly,
              ...(verifyOnly ? { previousArRsReplacementReused: true } : {}),
              compilerProcesses: 0,
              productionRuntimeOverwritten: false,
              packagingPerformed: false,
              all42GatesUnchanged: true,
            },
            null,
            2
          ) + '\n'
        );
        await audit(s);
        await acknowledgedOutput(
          s,
          process.stdout,
          JSON.stringify({
            kind: 'INIT_DERIVATIVE_CALLER_PRE_FINAL',
            successClaim: false,
            phaseCount: history.length,
            phaseProofsPassed: true,
            ownership: s.snapshot().ownership,
            parentDescriptors: descriptors(),
            absoluteDeadlineEpochMs,
            productionRuntimeOverwritten: false,
            packagingPerformed: false,
            all42GatesUnchanged: true,
          }) + '\n',
          async () => {
            try {
              return await sample(s);
            } catch {
              return false;
            }
          }
        );
        await s.wait(() => s.released());
        exit =
          supervisors.every((s) => s.canSucceed()) && descriptors() === 0
            ? 0
            : 75;
      }
    } catch (e) {
      if (active) {
        active.fail(code(e));
        try {
          await acknowledgedOutput(
            active,
            process.stdout,
            JSON.stringify({
              kind: 'INIT_DERIVATIVE_FAILURE_PRE_FINAL',
              successClaim: false,
              failures: active.failures,
              completedPhases: history.length,
              parentDescriptors: descriptors(),
              ownership:
                descriptors() === 0 ? active.snapshot().ownership : 'HOLD',
              absoluteDeadlineEpochMs,
            }) + '\n',
            async () => {
              try {
                return await sample(active);
              } catch {
                return false;
              }
            }
          );
        } catch {
          active.fail('FINAL_OUTPUT_FAILURE');
        }
      }
    } finally {
      clearInterval(periodic);
      await stopSampling();
      for (const s of supervisors) await s.wait(() => s.released());
      await waitForReadDescriptorClosure();
      await waitForWriteDescriptorClosure();
      clearInterval(timer);
      process.removeListener('SIGINT', signalOwner);
      process.removeListener('SIGTERM', signalOwner);
      before?.fill(0);
      mapped?.fill(0);
    }
    return exit === 0 &&
      supervisors.every((s) => s.canSucceed()) &&
      descriptors() === 0
      ? 0
      : 75;
  }

  return {
    run,
    closedControlPin,
    controlPaths,
    acceptCopyReport,
    acceptRetainedReport,
    acceptRetainedProvenance,
    acceptPartialProvenance,
    assertPriorPhase,
    acceptVerifyOnlyResume,
    assertMetadataPrerequisites,
    acceptPlatformLine,
    compareRuntimeInventory,
    tickOwned,
  };
}
