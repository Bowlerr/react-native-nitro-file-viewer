import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import nodeTest from 'node:test';
import { registrationSpec, invocation, validateSourceMetadata, LIMITS, limitsForMode, validateGrant } from '../.artifacts/ios-simulator-native-20261015-next/controls/simulator-admission.mjs';
import { SOURCE, BUILD, WORK, RETAINED_BUILD, registrationPayloads, CONTROL_BUDGETS, controlBudgets } from '../.artifacts/ios-simulator-native-20261015-next/controls/simulator-actual-io-worker.mjs';

const fourHourOnly = process.env.NFV_SIMULATOR_FOUR_HOUR_ONLY === '1';
const test = fourHourOnly || process.env.NFV_SIMULATOR_CONTINUATION_ONLY === '1' ? nodeTest.skip : nodeTest;
const continuationTest = fourHourOnly ? nodeTest.skip : nodeTest;

const source = (path) => readFileSync(path, 'utf8');

test('native iOS document work coordinates tiles, search, and close', () => {
  const tiles = source('ios/NitroLibreOfficeTiledDocumentView.swift');
  const thumbnails = source('ios/NitroLibreOfficePresentationView.swift');
  const session = source('ios/NitroLibreOfficeRendererProvider.swift');
  const bridge = source('cpp/libreoffice/NitroLibreOfficeKitBridge.cpp');
  const adapter = source('ios/NitroLibreOfficeKitAdapter.mm');

  assert.match(
    tiles,
    /final class NitroLibreOfficeDocumentOperationCoordinator/u
  );
  assert.match(tiles, /interactiveWaiters > 0/u);
  assert.match(tiles, /operationCoordinator\.performTile/u);
  assert.match(thumbnails, /operationCoordinator\.performTile/u);
  assert.match(
    session,
    /documentOperations\.performCurrentInteractive\(operation\)/u
  );
  assert.match(session, /documentOperations\.cancelTiles\(\)/u);
  assert.match(session, /for attempt in 0\.\.<2/u);
  // One ten-second deadline now bounds the whole search across worksheets.
  assert.match(
    bridge,
    /const auto deadline = std::chrono::steady_clock::now\(\) \+ std::chrono::seconds\(10\);/u
  );
  assert.match(
    bridge,
    /wait_until\(\s*callbackLock, deadline, \[this\] \{ return impl_->searchCallbackReceived; \}\)/u
  );
  assert.match(adapter, /@try \{\s*_handle = nfv_lok_engine_create/u);
  assert.match(adapter, /@catch \(NSException \*exception\)/u);
});

test('example and UI tests retain exact immediate input and lifecycle coverage', () => {
  const example = source('example/src/App.tsx');
  const uiTests = source(
    'example/ios/NitroFileViewerExampleUITests/OfficeDocumentRenderingUITests.swift'
  );

  assert.match(example, /draftUriRef\.current\.trim\(\)/u);
  assert.match(example, /searchQueryRef\.current, scope/u);
  assert.match(example, /onChangeText=\{handleDraftUriChange\}/u);
  assert.match(example, /onChangeText=\{handleSearchQueryChange\}/u);
  assert.match(uiTests, /func testRepeatedSourceReplacementAndClose\(\)/u);
  assert.match(uiTests, /for _ in 0\.\.<3/u);
  assert.match(uiTests, /enterVerifiedFixtureURI/u);
});

test('combined artifact path requires real arm64 identities and preserves x86_64 stub', () => {
  const packager = source(
    'scripts/libreoffice/package-ios-runtime-xcframework.sh'
  );
  const verifier = source(
    'scripts/libreoffice/verify-ios-runtime-xcframework.sh'
  );
  const bootstrap = source(
    'scripts/libreoffice/write-relocatable-ios-bootstrap.sh'
  );

  assert.match(packager, /simulator_runtime_dir=\$\{4:-\}/u);
  assert.match(packager, /cokit_document_load_with_import_budget/u);
  assert.match(packager, /cokit_document_load_with_import_budget_for_open/u);
  assert.match(packager, /cokit_reply_current_password_request/u);
  assert.match(
    packager,
    /simulator_support=arm64-real-x86_64-unavailable-stub/u
  );
  assert.match(verifier, /verify_platform device .*arm64 IOS/u);
  assert.match(verifier, /arm64_simulator_library.*arm64 IOSSIMULATOR 15\.0/u);
  assert.match(
    verifier,
    /x86_64_simulator_library.*x86_64 IOSSIMULATOR 15\.1/u
  );
  assert.match(verifier, /arm64-real-x86_64-unavailable-stub/u);
  assert.match(bootstrap, /BRAND_BASE_DIR=\$\{ORIGIN\}/u);
});

continuationTest('new build-mode integration aligns exact one/two payloads, private make and shell mode without fresh relaxation', () => {
  for (const mode of ['fresh-v1', 'continue-guarded-v1']) {
    const g = { leaseId: 'synthetic-mode-test', buildMode: mode, proofPath: WORK + '/proof/synthetic.json',
      issuedAtUtc: new Date(1000).toISOString(), expiresAtUtc: new Date(121000).toISOString() };
    const spec = registrationSpec(g), intent = { buildDir: BUILD, payloads: spec.payloads };
    assert.equal(spec.payloads.length, mode === 'fresh-v1' ? 2 : 1);
    assert.deepEqual(spec.payloads, registrationPayloads(g));
    assert.deepEqual(spec.payloads.at(-1), ['make', '-j', '4', '-l', '4',
      "gb_MKTEMP=/usr/bin/mktemp '" + BUILD + "/tmp/gbuild.XXXXXXXXXX'"]);
    if (mode !== 'fresh-v1') assert.equal(spec.payloads.some(argv => argv[0].endsWith('autogen.sh')), false);
    const call = invocation(g, { path: spec.intentPath, intent });
    assert.equal(call.env.NITRO_FILE_VIEWER_SIMULATOR_BUILD_MODE, mode);
    assert.equal(call.env.NITRO_FILE_VIEWER_MIN_FREE_GIB, '10');
    assert.equal(call.env.NITRO_FILE_VIEWER_FREE_SPACE_RESERVE_GIB, '0');
  }
  const metadata = Object.fromEntries(Object.entries({ source: SOURCE, engine: SOURCE + '/engine', buildParent: WORK })
    .map(([k, path]) => [k, { path, realpath: path, uid: 502, isDirectory: true, isSymbolicLink: false }]));
  metadata.registrationAbsent = true; metadata.buildAbsent = true;
  validateSourceMetadata(metadata);
  metadata.buildAbsent = false; metadata.retainedBuild = { ...RETAINED_BUILD };
  assert.throws(() => validateSourceMetadata(metadata), /fresh build/);
  validateSourceMetadata(metadata, { buildMode: 'continue-guarded-v1' });
  metadata.retainedBuild.inode++;
  assert.throws(() => validateSourceMetadata(metadata, { buildMode: 'continue-guarded-v1' }), /retained build/);
});

nodeTest('four-hour integration keeps exact successor limits and rejects stale budget bindings', () => {
  assert.equal(LIMITS.workMs, 14400000);
  for (const buildMode of ['fresh-v1', 'continue-guarded-v1']) {
    const expected = buildMode === 'fresh-v1' ? 7200000 : 14400000;
    const limits = limitsForMode({ buildMode });
    assert.equal(limits.workMs, expected); assert.equal(controlBudgets({ buildMode }).workMs, expected);
    assert.equal(limits.shutdownMs, 60000); assert.equal(limits.receiptMs, 120000);
    assert.equal(limits.logBytes, 16777216); assert.equal(limits.extraReserveBytes, 0);
    assert.equal(limits.externalObservedStopBytes, 10737418240); assert.equal(limits.internalObservedStopBytes, 10737418240);
    assert.equal(registrationSpec({ buildMode, leaseId: 'synthetic-successor' }).payloads.length,
      buildMode === 'fresh-v1' ? 2 : 1);
    const self = { path: 'synthetic-only', bytes: 1, sha256: 'a'.repeat(64) };
    const g = { kind: 'NFV_IOS_SIMULATOR_BUILD_ADMISSION', buildMode, executionApproved: true,
      ownerThreadId: '019feb2e-7da2-7682-a58c-b11bd3af02af', coordinatorThreadId: '01a1082e-bdd4-74f0-9bd5-6c6cdf9bba39',
      issuedAtUtc: new Date(1000).toISOString(), expiresAtUtc: new Date(121000).toISOString(),
      leaseId: 'synthetic-successor', maximumInvocations: 1, exclusiveHeavySlot: true, exclusiveIsolatedSourceAndBuild: true,
      entrypointPin: self, limits: { ...limits, workMs: expected === 14400000 ? 7200000 : 14400000 } };
    assert.throws(() => validateGrant(g, self, null, 1001), /entrypoint\/limits drift/);
  }
});
