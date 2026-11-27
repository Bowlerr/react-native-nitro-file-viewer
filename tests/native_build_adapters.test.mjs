import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_LIMITS,
  Supervisor,
} from '../tools/native-build/owned-process.mjs';
import { createNativePolicy } from '../tools/native-build/native-policy.mjs';
import {
  createNativeHelpers,
  createTrackedIo,
} from '../tools/native-build/native-helpers.mjs';
import { createNativeContinuation } from '../tools/native-build/native-continuation.mjs';
import {
  CASES,
  classifyCase,
  validateSuiteGrant,
} from '../tools/native-build/integration-suite.mjs';
import fixture from '../tools/native-build/integration-child.cjs';
import {
  readContext,
  readContextWithReceipt,
} from '../tools/native-build/context.mjs';
const digest = (b) => crypto.createHash('sha256').update(b).digest('hex'),
  H = 'a'.repeat(64);
function config() {
  const runtime = '/fixture/runtime';
  const value = {
    OWNER_UID: 502,
    OWNER_THREAD_ID: 'fixture-owner',
    STORAGE: {
      external: { path: '/fixture/external', device: '1' },
      internal: { path: '/fixture/internal', device: '2' },
      stopBytesEach: 1000000000,
    },
    C: {
      project: '/fixture',
      prefix: '/fixture/controls',
      run: '/fixture/run',
      runtime,
      archive: runtime + '/libraries/lib00106-libsofficeapp.a',
      sourceLink: runtime + '/source-link/ios-arm64.cdx.json',
      environment: runtime + '/engine-metadata.env',
      targetRelative: 'libraries/lib00106-libsofficeapp.a',
      controlFiles: ['/fixture/context.json'],
      configPath: '/fixture/context.json',
      validateEntrypoint: '/fixture/validator.mjs',
      node: '/fixture/node',
      nm: '/fixture/nm',
      ar: '/fixture/ar',
      bash: '/fixture/bash',
      rg: '/fixture/rg',
      platformScript: '/fixture/platform.sh',
      runtimeGenerator: '/fixture/generator.mjs',
      runtimeVerifier: '/fixture/verifier.mjs',
      runtimeBom: '/fixture/runtime.cdx.json',
    },
    BINDINGS: {
      sourcePins: [],
      helper: {
        controlPins: [{ path: '/fixture/helper.mjs', bytes: 1, sha256: H }],
      },
      beforeArchivePin: { path: '/fixture/base.a', bytes: 1, sha256: H },
      mappedObjectPin: { path: '/fixture/mapped.o', bytes: 1, sha256: H },
      privacyPatterns: {
        artifactLeakPattern: 'private',
        privateKeyBlockPattern: 'secret',
      },
      engineSourceDateEpoch: '1786358179',
      additionalEvidence: [],
    },
    LIMITS: DEFAULT_LIMITS,
    PHASE_LIMITS: {
      copyMs: 180000,
      arMs: 30000,
      platformMs: 90000,
      nmMs: 30000,
      privacyMs: 15000,
      metadataMs: 120000,
      metadataBytes: 4194304,
      archiveBytes: 4194304,
      smallMetadataBytes: 8192,
      ownedMaxDepth: 12,
      ownedEntryCount: 4096,
      ownedTotalBytes: 1073741824,
      tmpBytes: 134217728,
    },
    AR_TEMP_SCOPE: {
      filenamePrefix: runtime + '/libraries/lib00106-libsofficeapp.a.',
      maximumBytes: 4194304,
      maximumCount: 1,
      pattern: 'fixed',
    },
  };
  value.PHASE_LIMITS.stopBytesEach = 1000000000;
  value.C.configPath = value.C.prefix + '/context.json';
  const shared = [
    'owned-process.mjs',
    'native-policy.mjs',
    'native-helpers.mjs',
    'native-continuation.mjs',
    'context.mjs',
    'validate-retained.mjs',
  ].map((n) =>
    fileURLToPath(new URL('../tools/native-build/' + n, import.meta.url))
  );
  value.C.validateEntrypoint = shared.at(-1);
  value.C.controlFiles = [
    value.C.configPath,
    value.C.prefix + '/native-adapter.mjs',
    ...shared,
  ];
  value.AR_TEMP_SCOPE = {
    allowedPhase: 'replace-init',
    filenamePrefix: value.C.archive + '.',
    maximumBytes: 4194304,
    maximumCount: 1,
    pattern:
      '^' +
      value.C.archive.replace(/\./g, '[.]') +
      '[.]' +
      '[A-Za-z0-9]'.repeat(6) +
      '$',
    requireAbsence: ['before-dispatch', 'after-child-settled', 'final-success'],
    preserveOnFailure: true,
  };
  return value;
}
test('native factory construction performs no material I/O and retains closed source control pins', () => {
  const c = config(),
    x = createNativeContinuation(c);
  assert.equal(typeof x.run, 'function');
  assert.deepEqual(x.controlPaths(), [
    ...c.C.controlFiles,
    '/fixture/helper.mjs',
  ]);
  assert.throws(() =>
    x.closedControlPin('/safe', { path: '/wrong', bytes: 1, sha256: H })
  );
});
test('native validator request binds the shared entry and exact context identity', () => {
  const c = config(),
    p = createNativePolicy(c),
    h = createNativeHelpers(p),
    pin = { path: c.C.configPath, bytes: 123, sha256: H };
  const r = h.requestFor('validate-retained', H, pin);
  assert.deepEqual(r.argv, [
    c.C.node,
    c.C.validateEntrypoint,
    pin.path,
    '123',
    H,
    'NFV_ADMITTED_RETAINED_CANDIDATE_VALIDATION',
  ]);
  assert.equal(r.workMs, 180000);
  assert.equal(h.requestFor('privacy-archive', H, pin).expectedExit, 1);
  assert.equal(typeof h.openWriteDescriptorCount, 'function');
  assert.equal(h.openWriteDescriptorCount(), 0);
});
test('manifest parser keeps exact hashes, counts and path protection after factoring', () => {
  const h = createNativeHelpers(createNativePolicy(config())),
    body = Buffer.from('x'),
    file = { name: 'entry.bin', bytes: 1, sha256: digest(body) },
    tree = digest(
      Buffer.from(file.name + '\0' + file.bytes + '\0' + file.sha256 + '\n')
    ),
    bom = {
      metadata: { component: { hashes: [{ alg: 'SHA-256', content: tree }] } },
      components: [
        {
          type: 'file',
          name: file.name,
          hashes: [{ alg: 'SHA-256', content: file.sha256 }],
          properties: [{ name: 'nitro-file-viewer:size-bytes', value: '1' }],
        },
      ],
    },
    expected = {
      fileCount: 1,
      directoryCount: 0,
      totalBytes: 1,
      maxFileBytes: 1,
      maxPathComponents: 1,
      treeSha256: tree,
    };
  assert.equal(
    h.parseRuntimeManifest(Buffer.from(JSON.stringify(bom)), expected)
      .treeSha256,
    tree
  );
  bom.components[0].name = '../entry.bin';
  assert.throws(() =>
    h.parseRuntimeManifest(Buffer.from(JSON.stringify(bom)), expected)
  );
});
test('shared capacity check rejects equality and preserves declared device identities', async () => {
  const c = config(),
    p = createNativePolicy(c),
    { capacitySample } = createTrackedIo(p),
    sup = new Supervisor({
      now: () => 0,
      probeGroup: () => false,
      signal: () => {},
    }),
    fs = {
      statfs: async () => ({ bavail: 1000000001n, bsize: 1n }),
      stat: async (path) => ({
        dev: path === c.STORAGE.external.path ? 1n : 2n,
      }),
    };
  assert.equal((await capacitySample(sup, fs)).externalFree, 1000000001);
  fs.statfs = async () => ({ bavail: 1000000000n, bsize: 1n });
  await assert.rejects(() => capacitySample(sup, fs));
  assert(sup.failures.includes('CAPACITY_FLOOR_OR_DEVICE'));
});
test('native inventory comparison requires exactly three changed and 2591 identical components', () => {
  const c = config(),
    x = createNativeContinuation(c),
    names = [
      c.C.targetRelative,
      'source-link/ios-arm64.cdx.json',
      'engine-metadata.env',
      ...Array.from({ length: 2591 }, (_, i) => 'unchanged-' + i),
    ],
    component = (name) => ({
      name,
      hashes: [{ alg: 'SHA-256', content: H }],
      properties: [{ name: 'nitro-file-viewer:size-bytes', value: '1' }],
    }),
    old = { components: names.map(component) },
    fresh = {
      components: names.map(component),
      metadata: {
        timestamp: new Date(1786358179 * 1000).toISOString(),
        component: {
          'bom-ref': 'fixture',
          'properties': [
            {
              name: 'nitro-file-viewer:platform',
              value: 'ios-simulator-arm64',
            },
          ],
        },
      },
      serialNumber: 'fixture',
    },
    pin = (path) => ({ path, bytes: 2, sha256: 'b'.repeat(64) }),
    pins = {
      archivePin: pin(c.C.archive),
      sourceLinkPin: pin(c.C.sourceLink),
      environmentPin: pin(c.C.environment),
    };
  for (let i = 0; i < 3; i++) {
    fresh.components[i].hashes[0].content = 'b'.repeat(64);
    fresh.components[i].properties[0].value = '2';
  }
  assert.equal(
    x.compareRuntimeInventory(
      Buffer.from(JSON.stringify(old)),
      Buffer.from(JSON.stringify(fresh)),
      pins
    ).unchangedFileComponents,
    2591
  );
  fresh.components[100].name = 'drift';
  assert.throws(() =>
    x.compareRuntimeInventory(
      Buffer.from(JSON.stringify(old)),
      Buffer.from(JSON.stringify(fresh)),
      pins
    )
  );
});
const fake = (failures = [], within = true) => ({
  childSettled: () => true,
  ops: new Map(),
  failures,
  signals: failures.length ? [{ signal: 'SIGTERM' }] : [],
  lifecycleOverflow: false,
  firstPhysicalSettlement: { withinWorkDeadline: within },
});
const zero = { outBytes: 0, errBytes: 0 },
  raw = (code = 0, signal = null) => ({
    exitEventSeen: true,
    actualExitCode: code,
    actualExitSignal: signal,
  });
test('integration matching is explicit and never waives probe, signal or I/O errors', () => {
  assert(classifyCase('normal', fake(), raw(), zero, 0).matched);
  assert(classifyCase('nonzero', fake(), raw(1), zero, 0).matched);
  assert(
    classifyCase(
      'timeout',
      fake(['PHASE_WORK_TIMEOUT', 'CHILD_EXIT'], false),
      raw(null, 'SIGTERM'),
      zero,
      0
    ).matched
  );
  assert(
    classifyCase(
      'cancel',
      fake(['OWNER_INTERRUPT', 'CHILD_EXIT']),
      raw(null, 'SIGTERM'),
      zero,
      0
    ).matched
  );
  assert(
    classifyCase('residual', fake(['RESIDUAL_GROUP']), raw(), zero, 0).matched
  );
  assert(
    classifyCase(
      'held-pipe',
      fake(['PHASE_WORK_TIMEOUT'], false),
      raw(),
      zero,
      0
    ).matched
  );
  for (const error of [
    'GROUP_PROBE_ERROR',
    'SIGNAL_ERROR',
    'PRIVATE_WRITE_ERROR',
  ])
    assert.throws(() =>
      classifyCase(
        'timeout',
        fake(['PHASE_WORK_TIMEOUT', error], false),
        raw(null, 'SIGTERM'),
        zero,
        0
      )
    );
  assert.throws(() =>
    classifyCase('normal', fake(), raw(), { outBytes: 1, errBytes: 0 }, 0)
  );
  assert.throws(() => classifyCase('normal', fake(), raw(), zero, 1));
});
test('integration suite is disabled until exact six-case one-use contract is granted', () => {
  const C = {
      run: '/fixture/run',
      controlFiles: ['/fixture/code'],
      node: '/fixture/node',
      sandbox: '/fixture/sandbox',
    },
    c = { C, ownerThreadId: 'owner', storage: {} },
    g = {
      kind: 'NFV_OWNED_LIFECYCLE_SUITE_ONE_USE_GRANT',
      executionApproved: false,
      scopeAccepted: false,
      ownerThreadId: 'owner',
      runRoot: C.run,
      maximumInvocations: 1,
      maximumTopLevelChildren: 6,
      maximumFixtureDescendants: 2,
      maximumPayloadBytes: 0,
      cases: CASES,
      limits: DEFAULT_LIMITS,
      storage: {},
      controlPins: { '/fixture/code': {} },
      toolPins: { [C.node]: {}, [C.sandbox]: {} },
    };
  assert.throws(() => validateSuiteGrant(g, c));
  g.executionApproved = g.scopeAccepted = true;
  assert.equal(validateSuiteGrant(g, c), g);
  g.maximumTopLevelChildren = 7;
  assert.throws(() => validateSuiteGrant(g, c));
});
test('sealed fixture plan has only two controlled descendants and no arbitrary role', () => {
  assert.deepEqual(fixture.plan('normal'), {
    exitCode: 0,
    hold: false,
    helper: null,
  });
  assert.equal(fixture.plan('nonzero').exitCode, 1);
  assert.equal(fixture.plan('residual').helper, 'helper-residual');
  assert.equal(fixture.plan('held-pipe').helper, 'helper-held');
  assert(fixture.plan('helper-held').hold);
  assert.throws(() => fixture.plan('arbitrary'));
  assert.equal(CASES.filter((c) => fixture.plan(c.id).helper).length, 2);
});
test('context reads are byte-bounded and close their descriptor on a late or changed input', async () => {
  const body = Buffer.from('{"fixed":true}'),
    pin = {
      path: '/fixture/context.json',
      bytes: body.length,
      sha256: digest(body),
    };
  function mocked({ late = false, grow = false } = {}) {
    let time = 0,
      offset = 0,
      closed = false;
    const data = grow ? Buffer.concat([body, Buffer.from('x')]) : body;
    const stat = {
      isFile: () => true,
      isSymbolicLink: () => false,
      uid: 502,
      mode: 384,
      nlink: 1,
      size: body.length,
      dev: 1,
      ino: 2,
      mtimeMs: 3,
      ctimeMs: 4,
    };
    const handle = {
      stat: async () => stat,
      read: async (buffer, at, count) => {
        if (late) time = 10000;
        const n = Math.min(count, data.length - offset);
        data.copy(buffer, at, offset, offset + n);
        offset += n;
        return { bytesRead: n };
      },
      close: async () => {
        closed = true;
      },
    };
    return {
      options: {
        ownerUid: 502,
        now: () => time,
        fsImpl: { open: async () => handle, lstat: async () => stat },
      },
      closed: () => closed,
    };
  }
  const normal = mocked();
  assert.deepEqual(await readContext(pin, normal.options), { fixed: true });
  assert(normal.closed());
  for (const options of [{ late: true }, { grow: true }]) {
    const m = mocked(options);
    await assert.rejects(() => readContext(pin, m.options));
    assert(m.closed());
  }
});
test('pending bootstrap reads and closes block dispatch and timeout never implies closure', async () => {
  const body = Buffer.from('{"ready":true}'),
    pin = {
      path: '/fixture/context.json',
      bytes: body.length,
      sha256: digest(body),
    };
  for (const delayed of ['READ', 'CLOSE']) {
    let time = 0,
      offset = 0,
      closed = false,
      dispatches = 0,
      latest,
      release,
      started;
    const gate = new Promise((r) => (release = r)),
      ready = new Promise((r) => (started = r)),
      stat = {
        isFile: () => true,
        isSymbolicLink: () => false,
        uid: 502,
        mode: 384,
        nlink: 1,
        size: body.length,
        dev: 1,
        ino: 2,
        mtimeMs: 3,
        ctimeMs: 4,
      };
    const handle = {
      stat: async () => stat,
      read: async (buffer, at, count) => {
        if (delayed === 'READ' && offset === 0) {
          started();
          await gate;
        }
        const n = Math.min(count, body.length - offset);
        body.copy(buffer, at, offset, offset + n);
        offset += n;
        return { bytesRead: n };
      },
      close: async () => {
        if (delayed === 'CLOSE') {
          started();
          await gate;
        }
        closed = true;
      },
    };
    const result = readContextWithReceipt(pin, {
      ownerUid: 502,
      now: () => time,
      onState: (s) => (latest = s),
      fsImpl: { open: async () => handle, lstat: async () => stat },
    }).then(
      (value) => {
        dispatches++;
        return { value };
      },
      (error) => ({ error })
    );
    await ready;
    assert.equal(latest.ownedReadDescriptors, 1);
    assert.equal(latest.pendingOperations[0].kind, delayed);
    assert.equal(latest.released, false);
    assert.equal(closed, false);
    assert.equal(dispatches, 0);
    time = 10000;
    release();
    const outcome = await result;
    assert(outcome.error);
    assert.equal(closed, true);
    assert.equal(dispatches, 0);
    assert.equal(outcome.error.contextReceipt.ownedReadDescriptors, 0);
    assert.equal(outcome.error.contextReceipt.pendingOperations.length, 0);
    assert(
      outcome.error.contextReceipt.failures.includes('CONTEXT_IO_DEADLINE')
    );
  }
});
test('real owner interruption cannot dispatch a later case; planned cancellation stays matched', async () => {
  const { dispatchWhileOwned } =
    await import('../tools/native-build/integration-suite.mjs');
  let dispatches = 0;
  const dispatch = () => ++dispatches;
  assert.equal(dispatchWhileOwned(false, dispatch), 1);
  assert.throws(
    () => dispatchWhileOwned(true, dispatch),
    (error) => error.safeCode === 'SUITE_OWNER_INTERRUPTED'
  );
  assert.equal(dispatches, 1);
  assert(
    classifyCase(
      'cancel',
      fake(['OWNER_INTERRUPT', 'CHILD_EXIT']),
      raw(null, 'SIGTERM'),
      zero,
      0
    ).matched
  );
  assert.equal(dispatchWhileOwned(false, dispatch), 2);
  assert.throws(() => dispatchWhileOwned(true, dispatch));
  assert.equal(dispatches, 2);
});
test('native safety constants and shared import closure cannot drift through data', () => {
  const mutations = [
    (c) => c.LIMITS.stopBytesEach--,
    (c) => c.PHASE_LIMITS.stopBytesEach--,
    (c) => c.STORAGE.stopBytesEach--,
    (c) => c.PHASE_LIMITS.ownedTotalBytes++,
    (c) => (c.AR_TEMP_SCOPE.maximumCount = 2),
    (c) => c.AR_TEMP_SCOPE.maximumBytes++,
    (c) => c.AR_TEMP_SCOPE.requireAbsence.pop(),
    (c) => (c.AR_TEMP_SCOPE.pattern = '.*'),
    (c) => (c.AR_TEMP_SCOPE.filenamePrefix = 'wrong'),
    (c) => (c.C.validateEntrypoint = '/wrong'),
    (c) => (c.C.configPath = '/outside/context.json'),
    (c) =>
      (c.C.controlFiles = c.C.controlFiles.filter(
        (p) => !p.endsWith('/owned-process.mjs')
      )),
  ];
  for (const mutate of mutations) {
    const c = JSON.parse(JSON.stringify(config()));
    mutate(c);
    assert.throws(() => createNativePolicy(c));
  }
});

function resumeFixture() {
  const c = config(),
    pin = (path) => ({ path, bytes: 1, sha256: H });
  c.continuationMode = 'verify-only';
  c.C.otoolClassic = '/fixture/otool-classic';
  c.C.otool = '/fixture/otool';
  const b = c.BINDINGS;
  b.expectedManifest = {
    fileCount: 1,
    directoryCount: 0,
    totalBytes: 1,
    treeSha256: H,
  };
  b.sourceRuntime = {
    runtimeSbom: pin('/fixture/runtime-bom'),
    sourceLinkSbom: pin('/fixture/original-link'),
    acceptancePin: pin('/fixture/source-accepted'),
    metadataPins: [pin('/fixture/engine-metadata.env')],
  };
  b.retainedCandidate = {
    copyStdoutPin: pin('/fixture/copy'),
    parentResultPin: pin('/fixture/parent'),
    dispositionPin: pin('/fixture/disposition'),
    previousGrantPin: pin('/fixture/old-grant'),
  };
  b.partialCandidate = {
    archive: {
      name: c.C.targetRelative,
      path: c.C.archive,
      bytes: 1,
      sha256: H,
      beforeBytes: 1,
      beforeSha256: H,
    },
    failedGrantPin: pin('/fixture/failed-grant'),
    failurePin: pin('/fixture/failure'),
    snapshotPin: pin('/fixture/old-state'),
  };
  b.resume = {
    priorRunRoot: '/fixture/prior/run',
    previousGrant: pin('/fixture/prior-grant'),
    previousCaller: pin('/fixture/prior-caller'),
    acceptance: pin('/fixture/resume-accepted'),
    currentState: pin('/fixture/current-state'),
    phases: {},
    currentArchive: {
      ...b.partialCandidate.archive,
      bytes: 2,
      sha256: 'b'.repeat(64),
    },
  };
  for (const id of [
    'validate-retained',
    'nm-before',
    'replace-init',
    'platform-archive',
  ])
    b.resume.phases[id] = {
      result: pin('/fixture/prior/' + id + '/RESULT.json'),
      recipe: pin('/fixture/prior/' + id + '/recipe.private.json'),
    };
  const policy = createNativePolicy(c),
    factory = createNativeContinuation(c);
  const currentToolPins = {
    [c.C.nm]: pin(c.C.nm),
    [c.C.otoolClassic]: pin(c.C.otoolClassic),
  };
  const oldSequence = [
    'validate-retained',
    'nm-before',
    'replace-init',
    'platform-archive',
    'nm-after',
    'privacy-archive',
    'runtime-sbom',
    'verify-runtime-sbom',
  ];
  const previousGrant = {
    kind: 'NFV_IOS_RETAINED_CANDIDATE_CONTINUATION_ONE_USE_GRANT',
    runRoot: b.resume.priorRunRoot,
    ownerThreadId: c.OWNER_THREAD_ID,
    executionApproved: true,
    archiveMutationApproved: true,
    maximumArchiveMutations: 1,
    maximumInvocations: 1,
    maximumRuntimeCopies: 0,
    maximumCompilerProcesses: 0,
    allowedSequence: oldSequence,
    controlPins: { '/fixture/prior/context.json': { bytes: 1, sha256: H } },
    toolPins: JSON.parse(JSON.stringify(currentToolPins)),
  };
  const closure = () => ({
    ownership: 'RELEASEABLE',
    childSettled: true,
    closed: true,
    stdoutClosed: true,
    stderrClosed: true,
    groupAbsent: true,
    pendingOperations: [],
    failures: [],
    errorDetails: [],
    errorDetailOverflow: false,
    lifecycleTrace: { overflow: false },
    firstPhysicalSettlement: { withinWorkDeadline: true },
    horizonPassed: false,
    completedOperations: [{ timely: true, error: false }],
  });
  const phase = (id, argv, proof) => ({
    result: {
      kind: 'INIT_DERIVATIVE_PHASE_PRE_FINAL',
      successClaim: false,
      actualCallerExitRequired: true,
      id,
      proofPassed: true,
      logicalSupervisorExitCode: 0,
      parentDescriptors: 0,
      rawState: {
        actualExitCode: 0,
        actualCloseCode: 0,
        actualExitSignal: null,
        exitEventSeen: true,
        expectedExitCode: 0,
      },
      snapshot: closure(),
      outputBytes: { stdout: 0, stderr: 0 },
    },
    recipe: {
      id,
      request: {
        id,
        mode: id,
        cwd: previousGrant.runRoot,
        expectedExit: 0,
        env: { NFV_DERIVATIVE_GRANT_SHA256: H },
        argv,
        program: argv[0],
        profile:
          '/fixture/prior/' +
          (id === 'replace-init' ? 'derivative-ar.sb' : 'derivative.sb'),
      },
      proof,
    },
  });
  const historicalManifest = b.expectedManifest,
    preflight = { sourcePreflightPassed: true };
  const validationBody = Buffer.from(
    JSON.stringify({
      kind: 'RETAINED_VALIDATION_CHILD_PRE_FINAL',
      successClaim: false,
      errorCode: null,
      outputAcknowledgmentStillRequired: true,
      bootstrapContext: {
        kind: 'BOUNDED_CONTEXT_BOOTSTRAP',
        released: true,
        ownedReadDescriptors: 0,
        pendingOperations: [],
        failures: [],
      },
      result: {
        kind: 'PINNED_PARTIAL_CANDIDATE_CURRENT_VALIDATION',
        fileCount: 1,
        directoryCount: 0,
        totalBytes: 1,
        currentTreeSha256: H,
        originalSourceTreeSha256: H,
        validationBasis: 'PINNED_PARTIAL_ARCHIVE_AND_ORIGINAL_OTHER_2593_FILES',
        readOnly: true,
        strictEntryInventory: true,
        privateSingleLinkFiles: true,
        runtimeCopies: 0,
      },
      pendingOperations: 0,
      readDescriptors: 0,
      writeDescriptors: 0,
      allRecordedTimely: true,
      failures: [],
      kindCodes: createNativeHelpers(policy).COPY_IO_KINDS,
      operations: 5,
      operationLedger: Array.from({ length: 5 }, (_, i) => [
        i + 1,
        0,
        0,
        10000,
        1,
        true,
        false,
        false,
      ]),
    })
  );
  const comparison = {
    preservationPassed: true,
    beforeArchive: { bytes: b.beforeArchivePin.bytes, sha256: H },
    replacementObject: { bytes: b.mappedObjectPin.bytes, sha256: H },
    afterArchive: { bytes: 2, sha256: 'b'.repeat(64) },
  };
  const validation = phase(
    'validate-retained',
    [
      c.C.node,
      c.C.validateEntrypoint,
      '/fixture/prior/context.json',
      '1',
      H,
      'NFV_ADMITTED_RETAINED_CANDIDATE_VALIDATION',
    ],
    {
      currentValidation: factory.acceptRetainedReport(
        validationBody,
        historicalManifest
      ),
      sourcePreflight: preflight,
    }
  );
  validation.stdout = validationBody;
  const nmBody = Buffer.from(
    'archive(init.o):\n0000 (__TEXT,__text) external _sample\n'
  );
  const records = createNativeHelpers(policy).normalizedNmRecords(nmBody);
  const nm = phase(
    'nm-before',
    [c.C.nm, '-gU', '-m', b.beforeArchivePin.path],
    {
      kind: 'BASE_ARCHIVE_DEFINED_NM_RECORDS',
      inputArchive: b.beforeArchivePin,
      count: records.length,
      identitySha256: digest(Buffer.from(JSON.stringify(records))),
      ordinarySectionAddressesExcluded: true,
      commonAndAbsoluteValuesPreserved: true,
      bindingAndWeakAttributesPreserved: true,
    }
  );
  nm.stdout = nmBody;
  nm.result.outputBytes.stdout = nmBody.length;
  const ar = phase(
    'replace-init',
    [c.C.ar, '-rs', c.C.archive, b.mappedObjectPin.path],
    {
      comparison,
      actualArRsExit: 0,
      indexRegenerationExecuted: true,
      zeroArDate: '1',
      arTemporaryAbsenceBefore: {
        kind: 'AR_TEMP_ABSENT',
        matchingNames: 0,
        exactPattern: c.AR_TEMP_SCOPE.pattern,
      },
      arTemporaryAbsenceAfter: {
        kind: 'AR_TEMP_ABSENT',
        matchingNames: 0,
        exactPattern: c.AR_TEMP_SCOPE.pattern,
      },
    }
  );
  const caller = {
    kind: 'NFV_CANONICAL_RETAINED_NATIVE_EXACT_ACTUAL',
    finalExitCode: 75,
    liveHandle: false,
    redispatchAuthorized: false,
    cwd: c.C.project,
    grant: b.resume.previousGrant,
    chunks: [
      {
        exit_code: 75,
        output: oldSequence
          .slice(0, 4)
          .map((id, i) =>
            JSON.stringify({
              kind: 'INIT_DERIVATIVE_PHASE_CALLER_PRE_FINAL',
              successClaim: false,
              id,
              ownership: 'RELEASEABLE',
              parentDescriptors: 0,
              rawExit: i < 3 ? 0 : 65,
              rawSignal: null,
              expectedExit: 0,
              logicalExit: i < 3 ? 0 : 65,
              proofPassed: i < 3,
              failures:
                i < 3 ? [] : ['CHILD_EXIT', 'ACTUAL_CHILD_EXIT_REJECTED'],
            })
          )
          .join('\n'),
      },
    ],
  };
  caller.command = [
    c.C.node,
    '/fixture/prior/native-adapter.mjs',
    b.resume.previousGrant.path,
    b.resume.previousGrant.bytes,
    b.resume.previousGrant.sha256,
  ]
    .map((s) => "'" + s + "'")
    .join(' ');
  const currentState = {
    kind: 'CANONICAL_POST_AR_THREE_FILES_AND_HELPER_ONLY',
    candidateRoot: { path: c.C.runtime },
    candidateMaterialFilesRead: 3,
    fullTreeWalks: 0,
    helperExecutions: 0,
    archiveMutations: 0,
    parent: { temporaryNeighborCount: 0 },
    files: [
      b.resume.currentArchive,
      { ...b.sourceRuntime.sourceLinkSbom, path: c.C.sourceLink },
      { ...b.sourceRuntime.metadataPins[0], path: c.C.environment },
    ],
    helper: { path: c.C.otoolClassic, sha256: H },
  };
  const platform = phase(
    'platform-archive',
    [
      c.C.bash,
      c.C.platformScript,
      c.C.archive,
      'arm64',
      'IOSSIMULATOR',
      '14.5',
      '26.0',
    ],
    null
  );
  Object.assign(platform.result, {
    proofPassed: false,
    logicalSupervisorExitCode: 65,
  });
  Object.assign(platform.result.rawState, {
    actualExitCode: 65,
    actualCloseCode: 65,
  });
  Object.assign(platform.result.snapshot, {
    pid: 123,
    failures: ['CHILD_EXIT', 'ACTUAL_CHILD_EXIT_REJECTED'],
    lifecycleTrace: {
      overflow: false,
      records: [{ event: 'ARM', ownedPid: 123 }],
    },
  });
  platform.stderr = Buffer.from(
    "fatal error: /fixture/otool: can't find or exec: /fixture/otool-classic (Operation not permitted)\n"
  );
  const acceptance = {
    kind: 'NFV_CANONICAL_ARCHIVE_OPERATION_ACCEPTED_PLATFORM_HELPER_STOP',
    archiveOperationAccepted: true,
    nativeComponentAccepted: false,
    overallExitCode: 75,
    previousGrantSha256: H,
    previousGrant: { consumed: true, replayPermitted: false },
    priorRunRoot: b.resume.priorRunRoot,
    subsequentPlatformDispatched: true,
    priorPostOutputAcceptanceSourceEnforced: true,
    acceptedPhases: ['validate-retained', 'nm-before', 'replace-init'],
    failedPhase: 'platform-archive',
    currentArchive: { path: c.C.archive, bytes: 2, sha256: 'b'.repeat(64) },
    postArObservation: b.resume.currentState,
    actualOriginal: {
      commandCwdExitAndCompleteOutputBound: true,
      liveHandle: false,
      appCommand: {
        exitCode: 75,
        cwd: c.C.project,
        output: {
          truncated: false,
          text: caller.chunks.map((c) => c.output).join(''),
        },
      },
    },
    archiveOperation: {
      actualArRsExit: 0,
      preservationPassed: true,
      ...comparison,
    },
    priorActualPins: [
      b.resume.previousCaller,
      ...Object.values(b.resume.phases).flatMap((p) => [p.result, p.recipe]),
    ],
  };
  return {
    c,
    policy,
    factory,
    evidence: {
      previousGrant,
      caller,
      currentState,
      validation,
      nm,
      ar,
      platform,
      acceptance,
    },
    proof: { comparison, preflight, historicalManifest, currentToolPins },
  };
}
test('verify-only has six fixed requests and no archive-mutation request', () => {
  const { c, policy } = resumeFixture(),
    h = createNativeHelpers(policy);
  assert.deepEqual(policy.STEP_IDS, [
    'validate-retained',
    'platform-archive',
    'nm-after',
    'privacy-archive',
    'runtime-sbom',
    'verify-runtime-sbom',
  ]);
  assert.equal(
    policy.currentCandidateArchive(),
    c.BINDINGS.resume.currentArchive
  );
  assert.throws(() =>
    h.requestFor('replace-init', H, {
      path: c.C.configPath,
      bytes: 1,
      sha256: H,
    })
  );
  assert.throws(() => policy.modeRoot('replace-init'));
  const t = {
    approved: true,
    candidateRoot: c.C.runtime,
    previousGrantSha256: H,
    dispositionSha256: H,
    allowedMutablePaths: [c.C.sourceLink, c.C.environment],
    candidateRootIdentity: Object.fromEntries(
      ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs', 'uid'].map((k) => [
        k,
        k === 'uid' ? '502' : '1',
      ])
    ),
    runtimeCopies: 0,
    previousAttemptEnded: true,
  };
  const grant = {
    kind: 'NFV_IOS_RETAINED_VERIFY_ONLY_ONE_USE_GRANT',
    continuationMode: 'verify-only',
    executionApproved: true,
    copyExecutionApproved: false,
    retainedCandidateOwnershipApproved: true,
    ranlibTemporaryNeighborApproved: false,
    archiveMutationApproved: false,
    runtimeVerificationApproved: true,
    confinementProofAccepted: true,
    resumeProvenanceApproved: true,
    maximumInvocations: 1,
    maximumRuntimeCopies: 0,
    maximumArchiveMutations: 0,
    maximumCompilerProcesses: 0,
    maximumTopLevelChildren: 6,
    ownerThreadId: c.OWNER_THREAD_ID,
    runRoot: c.C.run,
    allowedSequence: policy.STEP_IDS,
    limits: c.LIMITS,
    phaseLimits: c.PHASE_LIMITS,
    inputPins: policy.executionInputPins(),
    ranlibTemporaryScope: c.AR_TEMP_SCOPE,
    ownershipTransfer: t,
  };
  policy.proposedGrantShape(grant);
  for (const mutate of [
    (g) => {
      g.kind = 'NFV_IOS_RETAINED_CANDIDATE_CONTINUATION_ONE_USE_GRANT';
    },
    (g) => {
      g.maximumArchiveMutations = 1;
    },
    (g) => {
      g.archiveMutationApproved = true;
    },
    (g) => {
      g.ranlibTemporaryNeighborApproved = true;
    },
    (g) => {
      g.maximumTopLevelChildren = 8;
    },
    (g) => {
      g.resumeProvenanceApproved = false;
    },
    (g) => {
      g.ownershipTransfer.allowedMutablePaths.unshift(c.C.archive);
    },
    (g) => {
      g.allowedSequence = ['replace-init', ...g.allowedSequence];
    },
  ]) {
    const g = JSON.parse(JSON.stringify(grant));
    mutate(g);
    assert.throws(() => policy.proposedGrantShape(g));
  }
  c.BINDINGS.resume.priorRunRoot = c.C.run;
  grant.inputPins = policy.executionInputPins();
  assert.throws(() => policy.proposedGrantShape(grant));
  assert.equal(createNativePolicy(config()).STEP_IDS.length, 8);
});
test('verify-only binds actual prior proofs and normalized NM bytes, not counts alone', () => {
  const { factory, evidence, proof } = resumeFixture();
  const result = factory.acceptVerifyOnlyResume(evidence, proof);
  assert.equal(result.beforeNm.length, 1);
  assert.equal(result.provenance.archiveMutationThisInvocation, 0);
  for (const change of [
    (e) => {
      e.validation.result.parentDescriptors = 1;
    },
    (e) => {
      e.validation.result.snapshot.closed = false;
    },
    (e) => {
      e.nm.result.rawState.actualExitCode = 1;
    },
    (e) => {
      e.nm.result.snapshot.lifecycleTrace.overflow = true;
    },
    (e) => {
      e.nm.recipe.proof.identitySha256 = 'b'.repeat(64);
    },
    (e) => {
      e.nm.stdout = Buffer.from(
        'archive(init.o):\n0000 (__TEXT,__text) external _wrong\n'
      );
    },
    (e) => {
      e.ar.recipe.proof.comparison = {};
    },
    (e) => {
      e.ar.recipe.proof.arTemporaryAbsenceAfter.matchingNames = 1;
    },
    (e) => {
      e.currentState.files[0].sha256 = H;
    },
    (e) => {
      e.previousGrant.toolPins['/fixture/nm'].sha256 = 'c'.repeat(64);
    },
    (e) => {
      e.caller.finalExitCode = 0;
    },
    (e) => {
      e.caller.liveHandle = true;
    },
    (e) => {
      e.caller.redispatchAuthorized = true;
    },
    (e) => {
      e.caller.chunks[0].output = '';
    },
    (e) => {
      e.platform.result.snapshot.pid = null;
    },
    (e) => {
      e.platform.result.snapshot.lifecycleTrace.records = [];
    },
    (e) => {
      e.platform.stderr = Buffer.from('different failure');
    },
    (e) => {
      e.acceptance.archiveOperationAccepted = false;
    },
    (e) => {
      e.acceptance.nativeComponentAccepted = true;
    },
    (e) => {
      e.acceptance.priorPostOutputAcceptanceSourceEnforced = false;
    },
    (e) => {
      e.acceptance.priorActualPins = [];
    },
    (e) => {
      e.caller.command = 'unbound command';
    },
    (e) => {
      delete e.ar;
    },
    (e) => {
      e.ar.result.snapshot.pendingOperations.push({ id: 1 });
    },
  ]) {
    const fixture = resumeFixture();
    change(fixture.evidence);
    assert.throws(() =>
      fixture.factory.acceptVerifyOnlyResume(fixture.evidence, fixture.proof)
    );
  }
  const stale = resumeFixture();
  stale.proof.comparison.beforeArchive.sha256 = 'c'.repeat(64);
  assert.throws(() =>
    stale.factory.acceptVerifyOnlyResume(stale.evidence, stale.proof)
  );
});
test('metadata writes require platform, NM, privacy and live preservation proofs', () => {
  const { factory } = resumeFixture(),
    platform = { kind: 'ALL_CHANGED_ARCHIVE_MEMBERS_PLATFORM_PASS' },
    nm = { kind: 'ARCHIVE_DEFINED_NM_RECORDS_EQUAL' },
    comparison = { preservationPassed: true };
  factory.assertMetadataPrerequisites(platform, nm, true, comparison);
  for (const args of [
    [null, nm, true, comparison],
    [platform, null, true, comparison],
    [platform, nm, false, comparison],
    [platform, nm, true, { preservationPassed: false }],
  ])
    assert.throws(() => factory.assertMetadataPrerequisites(...args));
});
