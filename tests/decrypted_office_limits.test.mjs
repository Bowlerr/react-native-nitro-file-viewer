import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

// Two tests below read the patched engine sources from the local engine
// checkout (.engine/, not tracked: it is fetched and patched by
// scripts/libreoffice/). Without that checkout they are skipped, with the
// reason shown, so a fresh clone can run the unit tests.
const hasEngineCheckout = existsSync(
  '.engine/collabora-ios/engine/include/COKit/COKitImportBudget.h'
);
const ENGINE_CHECKOUT_SKIP =
  'needs the patched engine checkout under .engine/collabora-ios';

function source(path) {
  return readFileSync(path, 'utf8');
}

function budgetPatchFile(path) {
  const patch = source('third_party/libreoffice/patches/0016-document-import-budget-and-viewer-hardening.patch');
  const section = patch.split(`diff --git a/engine/${path} b/engine/${path}\n`)[1]
    ?.split('\ndiff --git ')[0];
  assert.ok(section, `missing budget patch source: ${path}`);
  return section;
}

test('CFB single-allocation admission bounds the native-size product before reserve', () => {
  const expectedGuards = new Map([
    ['sot/source/sdstor/stg.cxx', 2],
    ['sot/source/sdstor/stgcache.cxx', 1],
    ['sot/source/sdstor/stgdir.cxx', 4],
  ]);
  for (const [path, count] of expectedGuards) {
    const added = budgetPatchFile(path).split('\n')
      .filter((line) => /^[+ ]/u.test(line) && !line.startsWith('+++'))
      .map((line) => line.slice(1)).join('\n');
    const guards = [...added.matchAll(/if \((?:nNew|nCapacity|maDirtyPages\.size\(\)) > std::numeric_limits<std::size_t>::max\(\)\s*\/ sizeof\(/gu)];
    assert.equal(guards.length, count, path);
    assert.doesNotMatch(added, /(?:nNew|nCapacity|maDirtyPages\.size\(\)) > std::numeric_limits<std::uint64_t>::max\(\)\s*\/ sizeof\(/u);
    for (const guard of guards) {
      const admission = added.indexOf('AdmitImportIndexBytes(', guard.index);
      const reserve = added.indexOf('.reserve(', guard.index);
      assert.ok(admission > guard.index && reserve > admission, path);
      assert.ok(added.slice(guard.index, reserve).includes('return false;'), path);
    }
  }
});

test('CFB paired allocations retain wide cumulative accounting on both native widths', () => {
  const section = budgetPatchFile('sot/source/sdstor/stgstrms.cxx');
  const capacity = section.split('+bool StgStrm::EnsurePageChainCapacity(')[1]
    ?.split('\n StgStrm::~StgStrm()')[0];
  assert.ok(capacity);
  assert.match(capacity, /if \(static_cast<std::uint64_t>\(nCapacity\)\s*\n\+\s*> std::numeric_limits<std::uint64_t>::max\(\) \/ nBytesPerPairedEntry\)/u);
  assert.match(capacity, /const auto nBytes = static_cast<std::uint64_t>\(nCapacity\)\s*\n\+\s*\* nBytesPerPairedEntry/u);
  assert.ok(capacity.indexOf('AdmitImportIndexBytes(nBytes)') < capacity.indexOf('m_aPagesCache.reserve(nCapacity)'));
  assert.ok(capacity.indexOf('AdmitImportIndexBytes(nBytes)') < capacity.indexOf('m_aUsedPageNumbers.reserve(nCapacity)'));
  assert.match(capacity, /CheckImportBudget\(\)/u);
});

test('CFB allocation arithmetic admits the exact 32/64-bit boundary without product wrap', () => {
  for (const bits of [32n, 64n]) {
    const maximum = (1n << bits) - 1n;
    for (const elementBytes of [4n, 8n, 12n, 16n, 36n]) {
      const lastCount = maximum / elementBytes;
      const reject = (count) => count > maximum / elementBytes;
      assert.equal(reject(lastCount), false);
      assert.ok(lastCount * elementBytes <= maximum);
      assert.equal(reject(lastCount + 1n), true);
      assert.ok((lastCount + 1n) * elementBytes > maximum);
    }
  }
  const paired32BitCharge = ((1n << 32n) - 1n) * 8n;
  assert.ok(paired32BitCharge > (1n << 32n) - 1n);
  assert.ok(paired32BitCharge <= (1n << 64n) - 1n);
});

test('package password services retain the original explicit owned import budget', () => {
  const decryption = budgetPatchFile('oox/source/crypto/DocumentDecryption.cxx');
  assert.match(decryption, /beans::NamedValue\{/u);
  assert.match(decryption, /makeDocumentImportBudgetCarrier\(mxImportBudget\)/u);
  const service = budgetPatchFile('oox/source/crypto/StrongEncryptionDataSpace.cxx');
  assert.match(service, /aArgument\.Name != u"NfvDocumentImportBudget"/u);
  assert.match(service, /if \(xBudget\)\s*\n\+\s*throw IOException/u);
  assert.match(service, /getDocumentImportBudgetFromCarrier\(aArgument\.Value\)/u);
  assert.match(service, /mxImportBudget\(std::move\(xImportBudget\)\)/u);
  assert.match(service, /pAgile->generateEncryptionKey\(rPassword, mxImportBudget\)/u);
  assert.match(service, /pStandard->generateEncryptionKey\(rPassword, mxImportBudget\)/u);
  assert.match(service, /getImportBudgetFromArguments\(rSeq\)/u);
});

test('both Agile derivations and Standard password spins check the same budget', () => {
  const agile = budgetPatchFile('oox/source/crypto/AgileEngine.cxx');
  assert.match(agile, /decryptAndCheckVerifierHash\(rPassword, xImportBudget\)/u);
  assert.match(agile, /decryptEncryptionKey\(rPassword, xImportBudget\)/u);
  assert.match(agile, /calculateHashFinal\(rPassword, hashFinal, xImportBudget\)/u);
  assert.match(agile, /calculateHashFinal\(rPassword, aPasswordHash, xImportBudget\)/u);
  const standard = budgetPatchFile('oox/source/crypto/Standard2007Engine.cxx');
  assert.match(standard, /for \(sal_Int32 i = 0; i < 50000; \+\+i\)\s*\n\s*\{\s*\n\+\s*checkImportBudget\(xImportBudget\)/u);
  const hash = budgetPatchFile('comphelper/source/misc/hash.cxx');
  assert.match(hash, /for \(sal_uInt32 i = 0; i < nSpinCount; \+\+i\)[\s\S]*?\+\s*checkImportBudget\(\);/u);
  assert.match(hash, /throw css::io::IOException\(u"Document import limit exceeded\."_ustr\)/u);
  assert.doesNotMatch([agile, standard, hash].join('\n'), /iterationObserver|thread_local/u);
});

test('KDF regressions use a real service, known vectors and honest cancellation scope', () => {
  const declaration = budgetPatchFile('oox/CppunitTest_oox_crypto.mk');
  assert.match(declaration, /^\+\s*oox\/util\/oox \\$/mu);
  const crypto = budgetPatchFile('oox/qa/unit/CryptoTest.cxx');
  for (const name of ['testImportBudgetServiceCarrier', 'testImportBudgetServiceArguments',
                      'testBudgetedAgilePasswordCompatibility', 'testBudgetedStandardPasswordCompatibility']) {
    assert.ok(crypto.includes(name));
  }
  assert.match(crypto, /std::weak_ptr<ImportBudget> aOriginalBudget/u);
  assert.match(crypto, /aOriginalBudget\.lock\(\)/u);
  assert.match(crypto, /aDuplicate/u);
  assert.match(crypto, /aEncryptedInfo\.hmacKey\.clear\(\)/u);
  assert.match(crypto, /aEncryptedInfo\.hmacHash\.clear\(\)/u);
  assert.match(crypto, /oox::crypto::AgileEngine aLegacyEngine/u);
  assert.match(crypto, /oox::crypto::AgileEngine aBudgetedEngine/u);
  assert.match(crypto, /usePaddedAES192TestKey/u);
  assert.match(crypto, /aHmacKey == aBudgetedEngine\.getInfo\(\)\.hmacKey/u);
  const hash = budgetPatchFile('comphelper/qa/unit/test_hash.cxx');
  assert.match(hash, /aExpectedBytes == comphelper::DocPasswordHelper::GetOoxHashAsVector/u);
  assert.match(hash, /not deterministic mid-loop\/latency proof/u);
  assert.match(hash, /std::async\(std::launch::async/u);
});

test('the ODF budget regression reads a real member before asserting expanded work', () => {
  const patch = source(
    'third_party/libreoffice/patches/0016-document-import-budget-and-viewer-hardening.patch'
  );
  const regression = patch
    .split('+CPPUNIT_TEST_FIXTURE(Test, testMediumImportBudgetODFStorage)')[1]
    ?.split('+CPPUNIT_TEST_FIXTURE(')[0];
  assert.ok(regression, 'the engine patch must carry the real ODF storage test');
  assert.match(regression, /openStreamElement\(u"content\.xml"_ustr/u);
  assert.match(regression, /readBytes\(aContent, 64\)/u);
  assert.ok(regression.indexOf('readBytes(aContent, 64)') <
    regression.indexOf('Budget::Resource::ExpandedBytes'));
  assert.match(regression, /xRejected->status\(\) == Budget::Failure::ExpandedBytes/u);
  assert.match(regression, /aRejectedLimits\.amounts\[static_cast<std::size_t>\(Budget::Resource::ExpandedBytes\)\] = 1/u);
  assert.match(regression, /CPPUNIT_ASSERT_THROW\(aRejected\.GetStorage\(false\), io::IOException\)/u);
});

test('the storage factory preserves the private budget before lazy package reads', () => {
  const patch = source(
    'third_party/libreoffice/patches/0016-document-import-budget-and-viewer-hardening.patch'
  );
  const factory = patch
    .split('diff --git a/engine/package/source/xstor/xfactory.cxx ')[1]
    ?.split('\ndiff --git ')[0];
  assert.ok(factory, 'the engine patch must carry the storage-factory transport fix');
  assert.match(factory, /^\+\s+\|\| rProp\.Name == "NfvDocumentImportBudget"/mu);
});

test('cached ODF storage authenticates the original policy and exact weak package identity', () => {
  const medium = budgetPatchFile('sfx2/source/doc/docfile.cxx');
  assert.match(medium, /WeakReference<embed::XStorage> m_wImportBudgetStorage/u);
  assert.match(medium, /shared_ptr<comphelper::DocumentImportBudget> m_xStorageImportBudget/u);
  assert.match(medium, /xAuthenticated != xStorage/u);
  assert.match(medium, /m_xStorageImportBudget != xBudget/u);
  assert.match(medium, /xDescriptorBudget != m_xStorageImportBudget/u);
  assert.match(medium, /m_xStorageImportBudget->check\(\)/u);
  assert.match(medium, /GetErrorIgnoreWarning\(\)/u);
  assert.match(medium, /GetDocumentImportBudget\(\)/u);
  assert.match(medium, /return IsStorage\(pImpl->m_xStorageImportBudget\)/u);
  assert.match(medium, /pImpl->checkStorageImportBudget\(\*this, xBudget\)/u);
  assert.match(medium, /pImpl->m_xStorageImportBudget = xImportBudget/u);
  assert.match(medium, /pImpl->m_wImportBudgetStorage = pImpl->xStorage/u);
  assert.match(medium, /pImpl->m_wImportBudgetStorage = xRet/u);
  assert.match(medium, /void SfxMedium::CloseStorage\(\)[\s\S]*?pImpl->clearStorageImportBudget\(\)/u);
  for (const close of ['Close', 'CloseAndRelease']) {
    assert.match(medium, new RegExp(`void SfxMedium::${close}\\([^\\n]*\\n[\\s\\S]*?xStorage\\.is\\(\\) \\|\\| pImpl->m_xStorageImportBudget`));
  }
  for (const setter of ['SetStorage_Impl', 'SetInnerStorage_Impl']) {
    assert.match(medium, new RegExp(`void SfxMedium::${setter}[^\\n]*\\n[\\s\\S]*?m_wImportBudgetStorage\\.clear\\(\\)`));
  }
  assert.doesNotMatch(medium, /thread_local|unordered_map|uintptr_t/u);
});

test('genuine cached ODF regressions preserve reads, counters, terminal outcomes and cleanup', () => {
  const regression = budgetPatchFile('sfx2/qa/cppunit/doc.cxx');
  for (const name of ['CachedStorageProvenance', 'CachedStorageDescriptor',
                     'CachedStorageTerminal', 'CachedStorageLifetime', 'VersionStorageRejected']) {
    assert.ok(regression.includes(`testMediumImportBudget${name}`));
  }
  assert.match(regression, /aUsedBeforeCacheCheck == xBudget->used\(\)/u);
  assert.match(regression, /aUsedAfterRead == xBudget->used\(\)/u);
  assert.match(regression, /SfxMedium aExternal\(xStorage/u);
  assert.match(regression, /aMedium\.IsStorage\(xDifferent\)/u);
  assert.match(regression, /xOriginal->status\(\) == Budget::Failure::None/u);
  assert.match(regression, /ClearItem\(SID_COMPONENTDATA\)/u);
  assert.match(regression, /aMedium\.IsStorage\(nullptr\)/u);
  assert.match(regression, /Budget::Clock::time_point::max\(\)/u);
  assert.match(regression, /xBudget->status\(\) == eFailure/u);
  assert.match(regression, /!wStorage\.get\(\)\.is\(\)/u);
  assert.match(regression, /wBudget\.expired\(\)/u);
  assert.match(regression, /SfxInt16Item\(SID_VERSION, 1\)/u);
  assert.match(regression, /for \(const int nEntry : \{ 0, 1, 2, 3 \}\)/u);
  assert.match(regression, /for \(const bool bCombinedFailure : \{ false, true \}\)/u);
  assert.match(regression, /aExternal\.GetOutputStorage\(\)/u);
});

test('teardown peeks at cached storage without creating it or authenticating the policy', () => {
  const header = budgetPatchFile('include/sfx2/docfile.hxx');
  assert.match(header, /SAL_DLLPRIVATE const css::uno::Reference<css::embed::XStorage>&\s*\n\+\s*GetStorageForCleanup_Impl\(\) const noexcept/u);
  const medium = budgetPatchFile('sfx2/source/doc/docfile.cxx');
  assert.match(medium, /GetStorageForCleanup_Impl\(\) const noexcept\s*\n\+\{\s*\n\+\s*return pImpl->xStorage;\s*\n\+\}/u);
  const cleanup = budgetPatchFile('sfx2/source/doc/objxtor.cxx');
  assert.match(cleanup, /pMedium->HasStorage_Impl\(\)[\s\S]*?pMedium->GetStorageForCleanup_Impl\(\) == pImpl->m_xDocStorage/u);
  assert.match(cleanup, /pMedium->CanDisposeStorage_Impl\( false \)/u);
  const regression = budgetPatchFile('sfx2/qa/cppunit/doc.cxx');
  assert.match(regression, /testMediumImportBudgetModelTeardown/u);
  for (const condition of ['Healthy', 'Cancelled', 'InputOutput', 'Deadline', 'RemovedDescriptor']) {
    assert.ok(regression.includes(`Condition::${condition}`));
  }
  assert.match(regression, /sal_uInt32\(1\), xListener->m_nDisposals/u);
  assert.match(regression, /xBudget->status\(\) == eFirstOutcome/u);
  assert.match(regression, /aUsed == xBudget->used\(\)/u);
});

test('the full ODS load holds one original owner until component import and postprocessing finish', () => {
  const shell = budgetPatchFile('sc/source/ui/docshell/docsh.cxx');
  assert.match(shell, /std::unique_ptr<ScDocumentImport> xImportBudgetOwner/u);
  assert.match(shell, /pLoadMedium->GetDocumentImportBudget\(\)/u);
  assert.match(shell, /std::make_unique<ScDocumentImport>\(\s*\n\+\s*\*m_pDocument, std::move\(xBudget\)\)/u);
  const regression = budgetPatchFile('sc/qa/unit/subsequent_filters_test.cxx');
  assert.match(regression, /testBudgetedODSComponentImportLifetime/u);
  assert.match(regression, /ods\/basic-cell-content\.ods/u);
  for (const stream of ['meta.xml', 'settings.xml', 'styles.xml', 'content.xml']) {
    assert.ok(regression.includes(stream));
  }
  assert.match(regression, /std::uint64_t\(11\), xBudget->used\(\)\[nLive\]/u);
  assert.match(regression, /aImportedUsage == xBudget->used\(\)/u);
  assert.match(regression, /xSecondBudget->status\(\) == Budget::Failure::InvalidConfiguration/u);
  assert.match(regression, /xRejected->status\(\) == Budget::Failure::LiveCells/u);
});

test('shared Writer readers restore every original input owner on all exits', () => {
  const shell = budgetPatchFile('sw/source/filter/basflt/shellio.cxx');
  assert.match(shell, /comphelper::ScopeGuard aRestoreInput/u);
  for (const capture of ['pStream = po->m_pStream', 'xSotStorage = po->m_pStorage',
                         'xStorage = po->m_xStorage', 'pMedium = po->m_pMedium',
                         'xImportBudget = po->m_xImportBudget']) {
    assert.ok(shell.includes(capture), `missing original owner capture: ${capture}`);
  }
  assert.match(shell, /po->m_pStream = pStream/u);
  assert.match(shell, /po->m_pMedium = pMedium/u);
  for (const [field, capture] of [['m_pStorage', 'xSotStorage'],
                                ['m_xStorage', 'xStorage'],
                                ['m_xImportBudget', 'xImportBudget']]) {
    assert.ok(shell.includes(`std::swap(po->${field}, ${capture})`));
  }
  assert.ok(shell.indexOf('comphelper::ScopeGuard aRestoreInput') <
    shell.indexOf('po->m_xImportBudget.reset()'));
  assert.doesNotMatch(shell, /thread_local|\.resetCounters\(|\.clearFailure\(/u);
});

test('Writer owner regressions cover real orchestration without overriding input transport', () => {
  const regression = budgetPatchFile('sw/qa/extras/ww8export/ww8export4.cxx');
  for (const name of ['Nested', 'Independent', 'Direct', 'SetupFailure', 'ReadException']) {
    assert.ok(regression.includes(`testReaderInputState${name}`));
  }
  assert.ok(regression.includes('testDocRc4ImportBudget'));
  assert.ok(regression.includes('tdf70838.odt'));
  assert.ok(regression.includes('tdf134570.doc'));
  assert.match(regression, /class InputStateReader final : public Reader/u);
  assert.doesNotMatch(regression, /bool SetStrmStgPtr\(\) override/u);
  assert.match(regression, /assertReaderInputState\(aOriginal\.inputState\(\), aReader\.inputState\(\)\)/u);
  assert.match(regression, /maUsed == mxBudget->used\(\)/u);
  assert.match(regression, /mxBudget->status\(\) == meFailure/u);
  assert.match(regression, /mxBudget->limit\(static_cast<ReaderBudget::Resource>\(n\)\)/u);
  assert.match(regression, /CPPUNIT_ASSERT_THROW\(aRead\.Read\(aReader\), io::IOException\)/u);
  assert.doesNotMatch(regression, /ProcessEventsToIdle|Application::Yield|new SotStorage/u);
  const setup = budgetPatchFile('sw/ww8export_setup.mk');
  assert.match(setup, /gb_CppunitTest_use_components,sw_ww8export\$\(1\)/u);
  assert.match(setup, /^\+\s*xmloff\/util\/xo \\$/mu);
});

test('the linked ZIP spool regression registers its real TempFile service', () => {
  const patch = source(
    'third_party/libreoffice/patches/0016-document-import-budget-and-viewer-hardening.patch'
  );
  const declaration = patch
    .split('diff --git a/engine/package/CppunitTest_package2_test.mk ')[1]
    ?.split('\ndiff --git ')[0];
  assert.ok(declaration, 'the engine patch must carry the ZIP test context');
  assert.match(declaration, /gb_CppunitTest_use_components,package2_test/u);
  assert.match(declaration, /^\+\s+unotools\/util\/utl \\$/mu);
  assert.match(patch, /testImportBudgetNonSeekableSpool/u);
});

test('focused Calc regressions link the real private core and filter objects', () => {
  const patch = source(
    'third_party/libreoffice/patches/0016-document-import-budget-and-viewer-hardening.patch'
  );
  const declaration = patch
    .split('diff --git a/engine/sc/CppunitTest_sc_filters_test.mk ')[1]
    ?.split('\ndiff --git ')[0];
  assert.ok(declaration, 'the engine patch must carry the focused Calc link closure');
  assert.match(
    declaration,
    /gb_CppunitTest_use_library_objects,sc_filters_test,sc scfilt/u
  );
  assert.match(declaration, /icu_headers icui18n icuuc libxml2 md4c/u);
  assert.match(declaration, /chart2api dbtools fwk i18nutil textconversiondlgs/u);
  assert.match(declaration, /gb_CppunitTest_use_more_fonts,sc_filters_test/u);
  assert.match(declaration, /not shared-ABI\/singleton identity coverage/u);
});

test('XLS previews capacity while the canonical cell store charges live cells once', () => {
  const patch = source(
    'third_party/libreoffice/patches/0016-document-import-budget-and-viewer-hardening.patch'
  );
  const importer = patch
    .split('diff --git a/engine/sc/source/filter/excel/impop.cxx ')[1]
    ?.split('\ndiff --git ')[0];
  assert.ok(importer, 'the engine patch must carry the XLS capacity preflight');
  const added = importer.split('\n')
    .filter((line) => line.startsWith('+') && !line.startsWith('+++'))
    .join('\n');
  assert.match(added, /xBudget->used\(\).*eLive/u);
  assert.match(added, /ScDocumentImport owns whole-range charging before its first mutation/u);
  assert.match(added, /Failure::LiveCells/u);
  assert.doesNotMatch(added, /consume\([^)]*Resource::LiveCells/u);
  assert.match(patch, /mrDoc\.AdmitNfvLiveCells\(1\)/u);
  assert.match(patch, /admitLiveRange\(rRange\)/u);
  assert.match(patch, /admitLiveRange\(ScRange\(nCol1, nRow1, nTab, nCol2, nRow2, nTab\)\)/u);
});

test('COKit bounds every decrypted Calc sheet before exposing a handle', () => {
  const bridge = source('cpp/libreoffice/NitroLibreOfficeKitBridge.cpp');
  const header = source('cpp/libreoffice/NitroLibreOfficeKitBridge.hpp');
  const cApi = source('cpp/libreoffice/NitroLibreOfficeKitC.h');
  const cBridge = source('cpp/libreoffice/NitroLibreOfficeKitC.cpp');

  assert.match(header, /maxWorksheetCount = UINT32_MAX/u);
  assert.match(header, /maxRowCount = UINT32_MAX/u);
  assert.match(header, /maxColumnCount = UINT32_MAX/u);
  assert.match(header, /maxPopulatedCells = UINT64_MAX/u);
  assert.match(header, /maxDecompressedSizeBytes = UINT64_MAX/u);
  assert.match(header, /maxRelationshipCount = UINT32_MAX/u);
  assert.match(header, /maxProcessingTimeMilliseconds = UINT32_MAX/u);
  assert.match(cApi, /NFV_LOK_ERROR_DECRYPTED_CELL_LIMIT = 15/u);
  assert.match(cApi, /typedef struct NFVLOOpenLimits/u);
  assert.match(cApi, /uint64_t max_populated_cell_count;/u);
  assert.match(cApi, /uint64_t max_decompressed_size_bytes;/u);
  assert.match(cApi, /uint32_t max_relationship_count;/u);
  assert.match(cApi, /uint32_t max_processing_time_milliseconds;/u);
  assert.match(
    bridge,
    /rawDocument->getDataArea\(part, &lastColumn, &lastRow\)/u
  );
  assert.match(bridge, /validateSpreadsheetDataArea\(/u);
  assert.match(bridge, /request\.maxWorksheetCount/u);
  assert.match(bridge, /request\.maxPopulatedCells == 0/u);
  assert.match(cBridge, /limits->max_populated_cell_count == 0/u);
  assert.match(cBridge, /\.maxPopulatedCells = limits->max_populated_cell_count/u);
  assert.match(cBridge, /\.maxDecompressedSizeBytes = limits->max_decompressed_size_bytes/u);
  assert.match(cBridge, /\.maxRelationshipCount = limits->max_relationship_count/u);
  assert.match(cBridge, /\.maxProcessingTimeMilliseconds = limits->max_processing_time_milliseconds/u);
  // The bridge reaches the tagged, budgeted load only through the import
  // table; the table is the one place that names the engine export.
  const importApi = source('cpp/libreoffice/NitroCOKitImportApi.hpp');
  assert.match(
    bridge,
    /return importApi\.loadDocument\(\s*office, url, options, &limits, openId, &failure\);/u
  );
  assert.match(
    importApi,
    /loadDocument\(&cokit_document_load_with_import_budget_for_open\)/u
  );
  assert.match(
    importApi,
    /dlsym\(\s*runtime\.get\(\), "cokit_document_load_with_import_budget_for_open"\)/u
  );
  assert.doesNotMatch(bridge, /cokit_document_load_with_import_budget(?:_for_open)?\(/u);
  assert.match(bridge, /importFailure != COKitDocumentImportFailure::None/u);
  assert.ok(
    bridge.indexOf('importFailure != COKitDocumentImportFailure::None') <
      bridge.indexOf('if (rawDocument == nullptr) {')
  );
  assert.ok(
    bridge.indexOf('rawDocument->getDataArea(part, &lastColumn, &lastRow)') <
      bridge.indexOf(
        'rawDocument->registerCallback(&Document::Impl::callback, documentImpl.get())'
      )
  );
});

test('viewer password callbacks are scoped to their own open and handler', (t) => {
  if (!hasEngineCheckout) {
    t.skip(ENGINE_CHECKOUT_SKIP);
    return;
  }
  const api = source('.engine/collabora-ios/engine/include/COKit/COKitImportBudget.h');
  const handler = source('.engine/collabora-ios/engine/desktop/source/lib/kitinteractionhandler.cxx');
  const engine = source('.engine/collabora-ios/engine/desktop/source/lib/init.cxx');
  const bridge = source('cpp/libreoffice/NitroLibreOfficeKitBridge.cpp');
  const linkedRegression = source('tests/libreoffice_bridge_integration_test.cpp');

  assert.match(api, /cokit_document_load_with_import_budget_for_open\(/u);
  assert.match(api, /cokit_current_password_request_open_id\(/u);
  assert.match(api, /cokit_reply_current_password_request\(/u);
  assert.match(handler, /thread_local KitInteractionHandler\* gCurrentPasswordRequest/u);
  assert.match(handler, /m_openId != nExpectedOpenId/u);
  assert.match(engine, /if \(nOpenId == 0\)\s+g\.dismiss\(\);/u);
  assert.match(bridge, /attempt->openId != callbackOpenId/u);
  const importApi = source('cpp/libreoffice/NitroCOKitImportApi.hpp');
  assert.match(
    bridge,
    /state->importApi\.replyPassword\(state->office, attempt->openId/u
  );
  assert.match(
    bridge,
    /callbackOpenId = state->importApi\.currentPasswordOpenId\(state->office\)/u
  );
  assert.match(importApi, /replyPassword\(&cokit_reply_current_password_request\)/u);
  assert.match(
    importApi,
    /currentPasswordOpenId\(&cokit_current_password_request_open_id\)/u
  );
  assert.match(importApi, /dlsym\(runtime\.get\(\), "cokit_reply_current_password_request"\)/u);
  assert.match(importApi, /dlsym\(runtime\.get\(\), "cokit_current_password_request_open_id"\)/u);
  assert.doesNotMatch(
    bridge,
    /cokit_(?:reply_current_password_request|current_password_request_open_id)\(/u
  );
  assert.match(linkedRegression, /requirePasswordAttemptIsolation\(/u);
  assert.match(linkedRegression, /same-URL replacement/u);
  assert.match(linkedRegression, /different-URL document/u);
});

test('late Calc live-cell rejection is surfaced instead of returning a partial tile', (t) => {
  if (!hasEngineCheckout) {
    t.skip(ENGINE_CHECKOUT_SKIP);
    return;
  }
  const budgetHeader = source(
    '.engine/collabora-ios/engine/include/COKit/COKitImportBudget.h'
  );
  const calc = source(
    '.engine/collabora-ios/engine/sc/source/ui/unoobj/docuno.cxx'
  );
  const cokit = source(
    '.engine/collabora-ios/engine/desktop/source/lib/init.cxx'
  );
  const bridge = source('cpp/libreoffice/NitroLibreOfficeKitBridge.cpp');

  assert.match(budgetHeader, /COKIT_POST_IMPORT_LIVE_CELL_LIMIT_ERROR/u);
  assert.match(budgetHeader, /NFV_POST_IMPORT_LIVE_CELL_LIMIT/u);
  assert.equal((calc.match(/NfvPostImportLiveCellLimitExceeded\(\)/gu) ?? []).length, 2);
  assert.match(calc, /throw io::IOException\([\s\S]*?COKIT_POST_IMPORT_LIVE_CELL_LIMIT_ERROR/u);
  assert.match(cokit, /const auto paintContained = [\s\S]*?catch \(const cpo::uno::Exception& rException\)/u);
  assert.match(cokit, /SetLastExceptionMsg\(rException\.Message\.isEmpty\(\)/u);
  assert.match(cokit, /if \(!paintContained\(\*pDevice, aCanvasSize\.Width\(\), aCanvasSize\.Height\(\)\)\)\s*\{\s*CGContextRelease\(pCGContext\);\s*return;/u);
  assert.match(bridge, /const std::string nativeError = impl_->state->lastError\(\);/u);
  assert.match(bridge, /nativeError == COKIT_POST_IMPORT_LIVE_CELL_LIMIT_ERROR[\s\S]*?ErrorCode::decryptedCellLimitExceeded/u);
  assert.match(bridge, /return \{ErrorCode::renderFailed, "LibreOfficeKit tile rendering failed\."\};/u);
});

test('Android carries decrypted Calc limits through its private worker and JNI', () => {
  const provider = source(
    'android/src/main/java/com/margelo/nitro/nitrofileviewer/LibreOfficeRendererProvider.kt'
  );
  const remote = source(
    'android/src/main/java/com/margelo/nitro/nitrofileviewer/RemoteLibreOfficeDocumentBackend.kt'
  );
  const worker = source(
    'android/src/main/java/com/margelo/nitro/nitrofileviewer/LibreOfficeWorkerService.kt'
  );
  const jni = source('cpp/libreoffice/NitroLibreOfficeKitJni.cpp');
  const native = source(
    'android/src/main/java/com/margelo/nitro/nitrofileviewer/LibreOfficeNative.kt'
  );

  for (const limit of [
    'request.maxWorksheetCount',
    'request.maxRowCount',
    'request.maxColumnCount',
    'request.maxPopulatedCells',
    'request.maxDecompressedSizeBytes',
    'request.maxRelationshipCount',
  ]) {
    assert.match(provider, new RegExp(limit.replace('.', '\\.'), 'u'));
  }
  for (const key of [
    'MAX_WORKSHEET_COUNT',
    'MAX_ROW_COUNT',
    'MAX_COLUMN_COUNT',
    'MAX_POPULATED_CELLS',
    'MAX_DECOMPRESSED_SIZE_BYTES',
    'MAX_RELATIONSHIP_COUNT',
    'MAX_PROCESSING_TIME_MILLISECONDS',
  ]) {
    const method = key.includes('BYTES') || key.includes('MILLISECONDS')
      ? 'Long'
      : 'Int';
    assert.match(remote, new RegExp(`put${method}\\(LibreOfficeWorkerProtocol\\.${key}`, 'u'));
    assert.match(worker, new RegExp(`get${method}\\(LibreOfficeWorkerProtocol\\.${key}\\)`, 'u'));
  }
  assert.match(jni, /\(JLjava\/lang\/String;\[BZIIIIJIJ\)J/u);
  assert.match(jni, /static_cast<std::uint64_t>\(std::max\(0, maxPopulatedCells\)\)/u);
  assert.match(jni, /maxDecompressedSizeBytes <= 0/u);
  assert.match(jni, /maxProcessingTimeMilliseconds <= 0/u);
  assert.match(native, /maxPopulatedCells: Int/u);
  assert.match(native, /maxColumnCount,\s*maxPopulatedCells,\s*maxDecompressedSizeBytes/u);
  assert.match(provider, /LibreOfficeWorkerCellLimitException/u);
});

test('iOS passes decrypted Calc limits into the same C bridge', () => {
  const provider = source('ios/NitroLibreOfficeRendererProvider.swift');
  const adapter = source('ios/NitroLibreOfficeKitAdapter.mm');

  assert.match(
    provider,
    /maxWorksheetCount: UInt32\(request\.maxWorksheetCount\)/u
  );
  assert.match(provider, /maxRowCount: UInt32\(request\.maxRowCount\)/u);
  assert.match(provider, /maxColumnCount: UInt32\(request\.maxColumnCount\)/u);
  assert.match(
    provider,
    /maxPopulatedCellCount: UInt64\(request\.maxPopulatedCells\)/u
  );
  assert.match(
    provider,
    /maxDecompressedSizeBytes: UInt64\(request\.maxDecompressedSizeBytes\)/u
  );
  assert.match(provider, /maxRelationshipCount: UInt32\(request\.maxRelationshipCount\)/u);
  assert.match(provider, /maxProcessingTimeMilliseconds: UInt32\(request\.maxProcessingTimeMilliseconds\)/u);
  assert.match(adapter, /const NFVLOOpenLimits limits/u);
  assert.match(adapter, /maxPopulatedCellCount,/u);
  assert.match(provider, /case \.decryptedCellLimit/u);
});

test('iOS owns engine configuration strings through the native create call', () => {
  const adapter = source('ios/NitroLibreOfficeKitAdapter.mm');

  for (const storage of [
    'installPathStorage',
    'userProfileURLStorage',
    'temporaryDirectoryPathStorage',
  ]) {
    assert.match(adapter, new RegExp(`const std::string ${storage}\\(`, 'u'));
    assert.match(adapter, new RegExp(`${storage}\\.c_str\\(\\)`, 'u'));
  }
  assert.doesNotMatch(
    adapter,
    /\.user_profile_url\s*=\s*userProfileURL\.absoluteString\.UTF8String/u
  );
  assert.doesNotMatch(
    adapter,
    /\.temporary_directory_path\s*=\s*userProfileURL\.URLByDeletingLastPathComponent/u
  );
});

test('iOS engine creation avoids Swift NSError initializer bridging', () => {
  const header = source('ios/NitroLibreOfficeKitAdapter.h');
  const adapter = source('ios/NitroLibreOfficeKitAdapter.mm');
  const provider = source('ios/NitroLibreOfficeRendererProvider.swift');

  assert.match(header, /@interface NFVLibreOfficeEngineCreationResult/u);
  assert.match(header, /createWithInstallPath:/u);
  assert.match(header, /NFVLibreOfficeErrorCode errorCode/u);
  assert.match(header, /NSString \*errorMessage/u);
  assert.match(adapter, /NSError \*error = nil;/u);
  assert.match(adapter, /error:&error/u);
  assert.match(provider, /NFVLibreOfficeEngine\.create\(\s*withInstallPath:/u);
  assert.match(provider, /guard let engine = creation\.engine else/u);
  assert.match(
    provider,
    /private func engine\(isCurrent: \(\) -> Bool\) -> Result</u
  );
  assert.doesNotMatch(provider, /try NFVLibreOfficeEngine\(/u);
  assert.doesNotMatch(provider, /creation\.error\b/u);
});

test('iOS isolates one-time LibreOffice bootstrap from Swift worker stacks', () => {
  const adapter = source('ios/NitroLibreOfficeKitAdapter.mm');

  assert.match(adapter, /#include <pthread\.h>/u);
  assert.match(
    adapter,
    /kEngineBootstrapStackSizeBytes = 8U \* 1024U \* 1024U/u
  );
  assert.match(adapter, /struct EngineBootstrapContext/u);
  assert.match(adapter, /std::make_unique<EngineBootstrapContext>\(\)/u);
  assert.match(adapter, /pthread_attr_setstacksize\(/u);
  assert.match(adapter, /pthread_create\(/u);
  assert.match(adapter, /pthread_join\(/u);
  assert.match(adapter, /context\.release\(\)/u);
});

test('iOS relocates LibreOffice bootstrap into the namespaced resource bundle', () => {
  const adapter = source('ios/NitroLibreOfficeKitAdapter.mm');

  assert.match(adapter, /configureBootstrapEnvironment/u);
  assert.match(adapter, /nitro-file-viewer-fundamentalrc/u);
  assert.match(adapter, /BRAND_BASE_DIR=%@/u);
  assert.match(adapter, /UNO_TYPES=%@ {2}%@/u);
  assert.match(adapter, /UNO_SERVICES=%@ {2}%@/u);
  assert.match(adapter, /NSFilePosixPermissions\s*:\s*@0600/u);
  assert.match(adapter, /setenv\("URE_BOOTSTRAP"/u);
  assert.match(adapter, /setenv\("URE_UNO_INI_URI"/u);
  assert.match(adapter, /setenv\("LIBREOFFICE_ICU_DATA"/u);
});

test('LibreOffice bootstrap exceptions fail closed at the C++ engine boundary', () => {
  const bridge = source('cpp/libreoffice/NitroLibreOfficeKitBridge.cpp');

  assert.match(
    bridge,
    /try\s*\{\s*state->office\s*=\s*initializeOffice[\s\S]*?catch\s*\(\.\.\.\)/u
  );
  assert.match(
    bridge,
    /LibreOfficeKit initialization raised an internal exception\./u
  );
});

test('legacy encrypted PPT preprocessing is bounded and uses private temporary storage', () => {
  const bridge = source('cpp/libreoffice/NitroLibreOfficeKitBridge.cpp');
  const bridgeHeader = source('cpp/libreoffice/NitroLibreOfficeKitBridge.hpp');
  const crypto = source('cpp/libreoffice/NitroLegacyPptCrypto.cpp');
  const cApi = source('cpp/libreoffice/NitroLibreOfficeKitC.h');
  const jni = source('cpp/libreoffice/NitroLibreOfficeKitJni.cpp');
  const androidNative = source(
    'android/src/main/java/com/margelo/nitro/nitrofileviewer/LibreOfficeNative.kt'
  );
  const androidWorker = source(
    'android/src/main/java/com/margelo/nitro/nitrofileviewer/LibreOfficeWorkerService.kt'
  );
  const iosAdapter = source('ios/NitroLibreOfficeKitAdapter.mm');

  assert.match(bridgeHeader, /temporaryDirectoryPath/u);
  assert.match(bridgeHeader, /maxSourceBytes/u);
  assert.match(bridgeHeader, /maxDecryptionTimeMilliseconds/u);
  assert.match(cApi, /temporary_directory_path/u);
  assert.match(cApi, /max_source_bytes/u);
  assert.match(cApi, /max_decryption_time_milliseconds/u);
  assert.match(bridge, /decryptLegacyPptForRendering\(/u);
  assert.match(bridge, /temporarySourcePath/u);
  assert.match(bridge, /std::filesystem::remove\(temporarySourcePath/u);
  assert.match(crypto, /mkstemps\(mutableTemplate\.data\(\), 4\)/u);
  assert.match(crypto, /fchmod\(outputFile\.get\(\), S_IRUSR \| S_IWUSR\)/u);
  assert.match(crypto, /O_RDONLY \| O_CLOEXEC/u);
  assert.match(crypto, /class WipeOnExit final/u);
  assert.match(crypto, /CompoundFile stagedCompound\(outputPath/u);
  assert.match(crypto, /encryptedPptLayout\(stagedCompound\)/u);
  assert.match(crypto, /normalizedOffsets/u);
  assert.match(crypto, /normalizedUserEdit/u);
  assert.match(crypto, /resizeMainStream\(/u);
  assert.match(crypto, /zeroStreamRange\(/u);
  assert.match(crypto, /renameStreamPreservingOrder\(/u);
  assert.match(
    jni,
    /"nativeCreateEngine"\), const_cast<char\*>\("\(Ljava\/nio\/ByteBuffer;Ljava\/lang\/String;Ljava\/lang\/String;Ljava\/lang\/String;Ljava\/lang\/String;JJJ\)J"\)/u
  );
  assert.match(androidNative, /initializedRuntimeLibraryPath: String,\s+installPath: String,/u);
  assert.match(androidNative, /temporaryDirectoryPath: String/u);
  assert.match(androidWorker, /DECRYPTED_SOURCE_DIRECTORY_NAME/u);
  assert.match(androidWorker, /temporaryDirectory\.deleteRecursively\(\)/u);
  assert.match(iosAdapter, /\.temporary_directory_path\s*=/u);
});
