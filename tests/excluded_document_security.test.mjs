import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const android = 'android/src/main/java/com/margelo/nitro/nitrofileviewer/';

function source(path) {
  return readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
}

function capture(text, pattern) {
  const match = text.match(pattern);
  assert.ok(match, `Missing source contract: ${pattern}`);
  return match[1];
}

test('surplus compound FAT remains compatible without unbounded table retention', () => {
  const crypto = source('cpp/libreoffice/NitroLegacyPptCrypto.cpp');
  const fat = crypto.slice(crypto.indexOf('std::set<std::uint32_t> uniqueFatSectors;'),
                          crypto.indexOf('directoryChain_ = chain('));
  assert.match(fat, /fatSectorCount >=/u);
  assert.doesNotMatch(fat, /fatSectorCount <=/u);
  assert.match(fat, /sectorCount_ <= fat_\.max_size\(\)/u);
  assert.match(fat, /fat_\.reserve\(static_cast<std::size_t>\(sectorCount_\)\)/u);
  assert.match(fat, /sector < sectorCount_ && uniqueFatSectors\.insert\(sector\)\.second/u);
  assert.match(fat, /if \(fat_\.size\(\) < sectorCount_\)\s*\{\s*fat_\.push_back\(entry\);\s*\} else \{/u);
  assert.match(fat, /requireContainer\(entry == kFreeSector\)/u);
  assert.match(fat, /requireContainer\(fat_\.size\(\) == sectorCount_\)/u);
  const regressions = source('tests/excluded_document_security_tests.hpp');
  for (const fixture of ['duplicateFat', 'outsideFat', 'overlappingFat',
                         'badFirstPadding', 'badExtraPadding', 'missingCoverage']) {
    assert.ok(regressions.includes(`check(${fixture}, Code::corruptedContainer)`));
  }
  assert.match(regressions, /check\(compound\(descriptor\(\), 2\), Code::unsupportedDocumentSecurity\)/u);
  assert.match(regressions, /assert\(cases == 35\)/u);
});

test('excluded-document errors append without changing existing native identities', () => {
  const bridgeEnum = capture(
    source('cpp/libreoffice/NitroLibreOfficeKitBridge.hpp'),
    /enum class ErrorCode \{([\s\S]*?)\n\};/u
  );
  assert.deepEqual(
    bridgeEnum.split(',').map((entry) => entry.trim()).filter(Boolean),
    [
      'none',
      'engineUnavailable',
      'invalidConfiguration',
      'invalidSource',
      'passwordRequired',
      'passwordRejected',
      'unsupportedEncryption',
      'loadFailed',
      'securityLimitExceeded',
      'processingTimeout',
      'decryptedCellLimitExceeded',
      'invalidTile',
      'tileLimitExceeded',
      'renderFailed',
      'unsupportedEncryptedDocument',
    ]
  );

  const cEnum = capture(
    source('cpp/libreoffice/NitroLibreOfficeKitC.h'),
    /typedef enum NFVLOErrorCode \{([\s\S]*?)\n\} NFVLOErrorCode;/u
  );
  const objcEnum = capture(
    source('ios/NitroLibreOfficeKitAdapter.h'),
    /typedef NS_ENUM\(NSInteger, NFVLibreOfficeErrorCode\) \{([\s\S]*?)\n\};/u
  );
  const cNames = [
    'NONE', 'ENGINE_UNAVAILABLE', 'INVALID_CONFIGURATION', 'INVALID_SOURCE',
    'PASSWORD_REQUIRED', 'PASSWORD_REJECTED', 'UNSUPPORTED_ENCRYPTION',
    'LOAD_FAILED', 'INVALID_TILE', 'TILE_LIMIT_EXCEEDED', 'RENDER_FAILED',
    'PREFLIGHT_CORRUPTED', 'PREFLIGHT_SECURITY_LIMIT', 'PREFLIGHT_TIMEOUT',
    'PREFLIGHT_CELL_LIMIT', 'DECRYPTED_CELL_LIMIT', 'ENCRYPTED_DOCUMENT_UNSUPPORTED',
  ];
  const objcNames = [
    'None', 'EngineUnavailable', 'InvalidConfiguration', 'InvalidSource',
    'PasswordRequired', 'PasswordRejected', 'UnsupportedEncryption', 'LoadFailed',
    'InvalidTile', 'TileLimitExceeded', 'RenderFailed', 'PreflightCorrupted',
    'PreflightSecurityLimit', 'PreflightTimeout', 'PreflightCellLimit',
    'DecryptedCellLimit', 'EncryptedDocumentUnsupported',
  ];
  assert.deepEqual(
    [...cEnum.matchAll(/NFV_LOK_ERROR_(\w+)\s*=\s*(\d+)/gu)]
      .map(([, name, value]) => [name, Number(value)]),
    cNames.map((name, value) => [name, value])
  );
  assert.deepEqual(
    [...objcEnum.matchAll(/NFVLibreOfficeErrorCode(\w+)\s*=\s*(\d+)/gu)]
      .map(([, name, value]) => [name, Number(value)]),
    objcNames.map((name, value) => [name, value])
  );
});

test('excluded security stops before engine load and preserves the typed C result', () => {
  const bridge = source('cpp/libreoffice/NitroLibreOfficeKitBridge.cpp');
  const branch = capture(
    bridge,
    /case detail::LegacyPptDecryptCode::unsupportedDocumentSecurity:([\s\S]*?)(?=\n    case )/u
  );
  assert.match(
    branch,
    /erasePassword\(request\.password\);\s*return\s*\{\s*nullptr,\s*\{ErrorCode::unsupportedEncryptedDocument,\s*"The document uses unsupported document encryption or rights management\."\}\};/u
  );
  assert.doesNotMatch(branch, /fileUrl|lastError|legacyPptDecryptMessage/u);
  const open = bridge.slice(bridge.indexOf('OpenResult Engine::open('));
  assert.ok(open.indexOf('unsupportedDocumentSecurity:') < open.indexOf('PasswordAttempt attempt'));
  assert.ok(open.indexOf('unsupportedDocumentSecurity:') < open.indexOf('loadDocument('));

  const cApi = source('cpp/libreoffice/NitroLibreOfficeKitC.cpp');
  assert.match(
    cApi,
    /case bridge::ErrorCode::unsupportedEncryptedDocument:\s*return NFV_LOK_ERROR_ENCRYPTED_DOCUMENT_UNSUPPORTED;/u
  );
  assert.match(
    cApi,
    /case bridge::ErrorCode::unsupportedEncryption:\s*return NFV_LOK_ERROR_UNSUPPORTED_ENCRYPTION;/u
  );
  assert.match(
    source('cpp/libreoffice/NitroLibreOfficeKitJni.cpp'),
    /exceptionClass, constructor, static_cast<jint>\(error\.code\), message/u
  );
  assert.match(
    source('ios/NitroLibreOfficeKitAdapter.mm'),
    /code:static_cast<NSInteger>\(error\.code\)/u
  );
});

test('iOS maps excluded documents separately at load and runtime boundaries', () => {
  const errors = source('ios/NitroDocumentRendererProvider.swift');
  const provider = source('ios/NitroLibreOfficeRendererProvider.swift');
  const viewer = source('ios/NitroFileViewer.swift');
  assert.match(errors, /case unsupportedEncryptedDocument\(String\)/u);
  assert.match(
    provider,
    /case \.encryptedDocumentUnsupported:\s*return \.unsupportedEncryptedDocument\(\s*"The document uses unsupported document encryption or rights management\."/u
  );
  assert.match(
    viewer,
    /case \.failure\(\.unsupportedEncryptedDocument\(let message\)\):\s*fail\(context\.sessionId, context\.generation, \.encryptedDocumentUnsupported, message\)/u
  );
  assert.match(
    viewer,
    /case \.unsupportedEncryptedDocument\(let detail\):\s*code = \.encryptedDocumentUnsupported\s*message = detail/u
  );
  assert.match(
    provider,
    /case \.unsupportedEncryption:\s*return \.unsupportedEncryption\(/u
  );
  assert.match(
    viewer,
    /case \.failure\(\.unsupportedEncryption\(let message\)\):\s*fail\(context\.sessionId, context\.generation, \.unsupportedEncryptionAlgorithm, message\)/u
  );
  assert.match(
    viewer,
    /case \.unsupportedEncryption\(let detail\):\s*code = \.unsupportedEncryptionAlgorithm/u
  );
});

test('Android carries excluded security across its worker without changing algorithm errors', () => {
  const protocol = source(`${android}LibreOfficeWorkerProtocol.kt`);
  const worker = source(`${android}LibreOfficeWorkerService.kt`);
  const remote = source(`${android}RemoteLibreOfficeDocumentBackend.kt`);
  const errors = source(`${android}NitroDocumentRendererProvider.kt`);
  const provider = source(`${android}LibreOfficeRendererProvider.kt`);
  const viewer = source(`${android}NitroFileViewer.kt`);
  assert.match(
    protocol,
    /ERROR_ENCRYPTED_DOCUMENT_UNSUPPORTED = "encryptedDocumentUnsupported"/u
  );
  assert.match(protocol, /16 -> ERROR_ENCRYPTED_DOCUMENT_UNSUPPORTED/u);
  assert.match(worker, /val code = LibreOfficeWorkerProtocol\.nativeErrorCode\(error\.nativeCode\)/u);
  assert.match(
    worker,
    /LibreOfficeWorkerProtocol\.ERROR_ENCRYPTED_DOCUMENT_UNSUPPORTED ->\s*"The document uses unsupported document encryption or rights management\."/u
  );
  assert.match(
    remote,
    /LibreOfficeWorkerProtocol\.ERROR_ENCRYPTED_DOCUMENT_UNSUPPORTED ->\s*LibreOfficeWorkerUnsupportedEncryptedDocumentException\(message\)/u
  );
  assert.match(
    remote,
    /class LibreOfficeWorkerUnsupportedEncryptedDocumentException\(message: String\)\s*:\s*LibreOfficeWorkerException\(message\)/u
  );
  assert.match(errors, /data class UnsupportedEncryptedDocument\(override val detail: String\) : NitroRendererError\(detail\)/u);
  assert.match(
    provider,
    /is LibreOfficeWorkerUnsupportedEncryptedDocumentException ->\s*NitroRendererError\.UnsupportedEncryptedDocument\(\s*"The document uses unsupported document encryption or rights management\."/u
  );
  assert.match(
    viewer,
    /is NitroRendererError\.UnsupportedEncryptedDocument -> fail\(\s*pending\.session,\s*pending\.expectedGeneration,\s*ViewerErrorCode\.ENCRYPTED_DOCUMENT_UNSUPPORTED,\s*error\.detail/u
  );
  assert.match(
    viewer,
    /is NitroRendererError\.UnsupportedEncryptedDocument ->\s*ViewerErrorCode\.ENCRYPTED_DOCUMENT_UNSUPPORTED to error\.detail/u
  );
  assert.match(protocol, /6 -> ERROR_UNSUPPORTED_ENCRYPTION/u);
  assert.match(
    remote,
    /LibreOfficeWorkerProtocol\.ERROR_UNSUPPORTED_ENCRYPTION ->\s*LibreOfficeWorkerUnsupportedEncryptionException\(message\)/u
  );
  assert.match(
    provider,
    /is LibreOfficeWorkerUnsupportedEncryptionException ->\s*NitroRendererError\.UnsupportedEncryption\(/u
  );
  assert.match(
    viewer,
    /is NitroRendererError\.UnsupportedEncryption -> fail\(\s*pending\.session,\s*pending\.expectedGeneration,\s*ViewerErrorCode\.UNSUPPORTED_ENCRYPTION_ALGORITHM,\s*error\.detail/u
  );
  assert.match(
    viewer,
    /is NitroRendererError\.UnsupportedEncryption ->\s*ViewerErrorCode\.UNSUPPORTED_ENCRYPTION_ALGORITHM to error\.detail/u
  );
  const api = source('src/NitroFileViewer.nitro.ts');
  assert.match(api, /\| 'ENCRYPTED_DOCUMENT_UNSUPPORTED'/u);
  assert.match(api, /\| 'UNSUPPORTED_ENCRYPTION_ALGORITHM'/u);
});
