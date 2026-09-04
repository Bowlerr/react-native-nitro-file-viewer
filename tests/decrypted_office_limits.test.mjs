import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

function source(path) {
  return readFileSync(path, 'utf8');
}

test('COKit bounds every decrypted Calc sheet before exposing a handle', () => {
  const bridge = source('cpp/libreoffice/NitroLibreOfficeKitBridge.cpp');
  const header = source('cpp/libreoffice/NitroLibreOfficeKitBridge.hpp');
  const cApi = source('cpp/libreoffice/NitroLibreOfficeKitC.h');

  assert.match(header, /maxWorksheetCount = UINT32_MAX/u);
  assert.match(header, /maxRowCount = UINT32_MAX/u);
  assert.match(header, /maxColumnCount = UINT32_MAX/u);
  assert.match(cApi, /NFV_LOK_ERROR_DECRYPTED_CELL_LIMIT = 15/u);
  assert.match(cApi, /typedef struct NFVLOOpenLimits/u);
  assert.match(
    bridge,
    /rawDocument->getDataArea\(part, &lastColumn, &lastRow\)/u
  );
  assert.match(bridge, /validateSpreadsheetDataArea\(/u);
  assert.match(bridge, /request\.maxWorksheetCount/u);
  assert.ok(
    bridge.indexOf('rawDocument->getDataArea(part, &lastColumn, &lastRow)') <
      bridge.indexOf(
        'rawDocument->registerCallback(&Document::Impl::callback, documentImpl.get())'
      )
  );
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

  for (const limit of [
    'request.maxWorksheetCount',
    'request.maxRowCount',
    'request.maxColumnCount',
  ]) {
    assert.match(provider, new RegExp(limit.replace('.', '\\.'), 'u'));
  }
  for (const key of [
    'MAX_WORKSHEET_COUNT',
    'MAX_ROW_COUNT',
    'MAX_COLUMN_COUNT',
  ]) {
    assert.match(
      remote,
      new RegExp(`putInt\\(LibreOfficeWorkerProtocol\\.${key}`, 'u')
    );
    assert.match(
      worker,
      new RegExp(`getInt\\(LibreOfficeWorkerProtocol\\.${key}\\)`, 'u')
    );
  }
  assert.match(jni, /\(JLjava\/lang\/String;\[BZIII\)J/u);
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
  assert.match(adapter, /const NFVLOOpenLimits limits/u);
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
  assert.match(provider, /private func engine\(\) -> Result</u);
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
    /\(Ljava\/nio\/ByteBuffer;Ljava\/lang\/String;Ljava\/lang\/String;Ljava\/lang\/String;JJJ\)J/u
  );
  assert.match(androidNative, /temporaryDirectoryPath: String/u);
  assert.match(androidWorker, /DECRYPTED_SOURCE_DIRECTORY_NAME/u);
  assert.match(androidWorker, /temporaryDirectory\.deleteRecursively\(\)/u);
  assert.match(iosAdapter, /\.temporary_directory_path\s*=/u);
});
