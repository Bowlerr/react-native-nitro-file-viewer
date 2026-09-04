import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

import { createRuntimeBom } from '../scripts/libreoffice/generate-runtime-sbom.mjs';
import {
  writeIosSourceLinkFixture,
  writeSourceLinkFixture,
} from './helpers/write-source-link-fixture.mjs';

const projectRoot = resolve(import.meta.dirname, '..');

function pinnedMetadata() {
  return Object.fromEntries(
    readFileSync(
      join(projectRoot, 'third_party/libreoffice/revision.env'),
      'utf8'
    )
      .split(/\r?\n/u)
      .filter((line) => line && !line.startsWith('#'))
      .map((line) => {
        const separator = line.indexOf('=');
        return [line.slice(0, separator), line.slice(separator + 1)];
      })
  );
}

function pinnedAndroidNdkMetadataLines(overrides = {}) {
  return readFileSync(
    join(projectRoot, 'third_party/libreoffice/revision.env'),
    'utf8'
  )
    .trimEnd()
    .split(/\r?\n/u)
    .filter((line) => line.startsWith('ANDROID_NDK_'))
    .map((line) => {
      const separator = line.indexOf('=');
      const key = line.slice(0, separator);
      return Object.hasOwn(overrides, key) ? `${key}=${overrides[key]}` : line;
    });
}

function pinnedAndroidPackagingMetadataLines(overrides = {}) {
  const pin = pinnedMetadata();
  return [
    'ANDROID_PACKAGING_PATCH_SET_SHA256',
    'ANDROID_PACKAGING_NDK_REVISION',
  ].map(
    (key) =>
      `${key}=${Object.hasOwn(overrides, key) ? overrides[key] : pin[key]}`
  );
}

function write(path, contents = 'fixture') {
  mkdirSync(resolve(path, '..'), { recursive: true });
  writeFileSync(path, contents);
}

function writeCommonRuntime(root, extraMetadata = '') {
  const pin = pinnedMetadata();
  write(
    join(root, 'engine-metadata.env'),
    [
      `ENGINE_REPOSITORY=${pin.ENGINE_REPOSITORY}`,
      `ENGINE_REVISION=${pin.ENGINE_REVISION}`,
      `CURL_VERSION=${pin.CURL_VERSION}`,
      `SECURITY_PATCH_SHA256=${pin.SECURITY_PATCH_SHA256}`,
      extraMetadata,
      '',
    ].join('\n')
  );
  for (const name of [
    'COPYING.txt',
    'LICENSE.txt',
    'NOTICE.txt',
    'LICENSE.html',
  ]) {
    write(join(root, 'notices', `LibreOffice-${name}`), name);
  }
}

test('runtime SBOM inventories and hashes every iOS file deterministically', async (context) => {
  const root = mkdtempSync(join(tmpdir(), 'nitro-runtime-sbom-ios-'));
  context.after(() => rmSync(root, { force: true, recursive: true }));
  writeCommonRuntime(
    root,
    [
      `IOS_COMPAT_PATCH_SHA256=${pinnedMetadata().IOS_COMPAT_PATCH_SHA256}`,
      'ENGINE_DEBUG_SYMBOLS=stripped',
      'PLATFORM=ios-arm64',
    ].join('\n')
  );
  const library = join(root, 'libraries', 'lib00001-fixture.a');
  write(library, 'archive');
  write(join(root, 'resources', 'share', 'registry', 'main.xcd'), 'registry');
  write(join(root, 'resources', 'share', 'fonts', 'fixture.ttf'), 'font');
  write(
    join(root, 'ios-all-static-libs.list'),
    'libraries/lib00001-fixture.a\n'
  );
  writeIosSourceLinkFixture(root);

  const first = await createRuntimeBom({
    platform: 'ios',
    runtimeDirectory: root,
    timestamp: '2026-08-11T00:00:00.000Z',
  });
  const second = await createRuntimeBom({
    platform: 'ios',
    runtimeDirectory: root,
    timestamp: '2026-08-11T00:00:00.000Z',
  });
  assert.deepEqual(second, first);
  assert.equal(first.fileCount, 10);
  assert.match(first.treeDigest, /^[a-f0-9]{64}$/u);
  assert.equal(first.bom.specVersion, '1.6');
  assert.equal(
    first.bom.metadata.component.properties.find(
      (property) =>
        property.name === 'nitro-file-viewer:file-inventory-completeness'
    ).value,
    'complete'
  );
  assert.equal(
    first.bom.metadata.component.properties.find(
      (property) =>
        property.name === 'nitro-file-viewer:ios-compatibility-patch-sha256'
    ).value,
    pinnedMetadata().IOS_COMPAT_PATCH_SHA256
  );
  const categories = new Map(
    first.bom.components.map((component) => [
      component.name,
      component.properties.find(
        (property) => property.name === 'nitro-file-viewer:artifact-category'
      ).value,
    ])
  );
  assert.equal(categories.get('libraries/lib00001-fixture.a'), 'native-binary');
  assert.equal(categories.get('resources/share/fonts/fixture.ttf'), 'font');
  assert.equal(
    categories.get('resources/share/registry/main.xcd'),
    'filter-or-service-registry'
  );
  assert.equal(
    categories.get('source-link/ios-arm64.cdx.json'),
    'source-link-sbom'
  );
});

test('runtime SBOM validates Android ABI metadata and packaged attestation', async (context) => {
  const root = mkdtempSync(join(tmpdir(), 'nitro-runtime-sbom-android-'));
  context.after(() => rmSync(root, { force: true, recursive: true }));
  writeCommonRuntime(root);
  writeFileSync(
    join(root, 'engine-metadata.env'),
    `${readFileSync(join(root, 'engine-metadata.env'), 'utf8').trimEnd()}\nANDROID_COMPAT_PATCH_SHA256=${pinnedMetadata().ANDROID_COMPAT_PATCH_SHA256}\n${pinnedAndroidPackagingMetadataLines().join('\n')}\n`
  );
  const metadata = readFileSync(join(root, 'engine-metadata.env'));
  write(join(root, 'assets/nitro-file-viewer/engine-metadata.env'), metadata);
  write(join(root, 'assets/share/registry/main.xcd'), 'registry');
  write(join(root, 'jniLibs/arm64-v8a/liblo-native-code.so'), 'elf');
  write(
    join(root, 'abis/arm64-v8a.env'),
    [
      `ENGINE_REVISION=${pinnedMetadata().ENGINE_REVISION}`,
      `CURL_VERSION=${pinnedMetadata().CURL_VERSION}`,
      `SECURITY_PATCH_SHA256=${pinnedMetadata().SECURITY_PATCH_SHA256}`,
      `ANDROID_COMPAT_PATCH_SHA256=${pinnedMetadata().ANDROID_COMPAT_PATCH_SHA256}`,
      ...pinnedAndroidPackagingMetadataLines(),
      'ANDROID_ABI=arm64-v8a',
      ...pinnedAndroidNdkMetadataLines(),
      '',
    ].join('\n')
  );
  writeSourceLinkFixture(root, 'arm64-v8a');

  const result = await createRuntimeBom({
    platform: 'android',
    runtimeDirectory: root,
    timestamp: '2026-08-11T00:00:00.000Z',
  });
  assert.equal(result.platformIdentity, 'android-arm64-v8a');
  assert.equal(
    result.bom.metadata.component.properties.find(
      (property) => property.name === 'nitro-file-viewer:android-ndk-revision'
    ).value,
    '27.1.12297006'
  );
  assert.equal(
    result.bom.metadata.component.properties.find(
      (property) =>
        property.name === 'nitro-file-viewer:android-ndk-archive-sha256'
    ).value,
    '33e16af1a6bbabe12cad54b2117085c07eab7e4fa67cdd831805f0e94fd826c1'
  );
  assert.equal(
    result.bom.metadata.component.properties.find(
      (property) =>
        property.name === 'nitro-file-viewer:android-compat-patch-sha256'
    ).value,
    pinnedMetadata().ANDROID_COMPAT_PATCH_SHA256
  );
  assert.equal(
    result.bom.metadata.component.properties.find(
      (property) =>
        property.name === 'nitro-file-viewer:android-packaging-patch-set-sha256'
    ).value,
    pinnedMetadata().ANDROID_PACKAGING_PATCH_SET_SHA256
  );
  assert.equal(
    result.bom.metadata.component.properties.find(
      (property) =>
        property.name === 'nitro-file-viewer:android-packaging-ndk-revision'
    ).value,
    pinnedMetadata().ANDROID_NDK_REVISION
  );
  assert.ok(
    result.bom.components.some(
      (component) =>
        component.name === 'jniLibs/arm64-v8a/liblo-native-code.so' &&
        component.properties.some(
          (property) =>
            property.name === 'nitro-file-viewer:artifact-category' &&
            property.value === 'native-binary'
        )
    )
  );

  const metadataPath = join(root, 'engine-metadata.env');
  const validMetadata = readFileSync(metadataPath, 'utf8');
  const missingPackagingPatch = validMetadata.replace(
    /^ANDROID_PACKAGING_PATCH_SET_SHA256=.*\n/mu,
    ''
  );
  writeFileSync(metadataPath, missingPackagingPatch);
  write(
    join(root, 'assets/nitro-file-viewer/engine-metadata.env'),
    missingPackagingPatch
  );
  await assert.rejects(
    createRuntimeBom({
      platform: 'android',
      runtimeDirectory: root,
      timestamp: '2026-08-11T00:00:00.000Z',
    }),
    /ANDROID_PACKAGING_PATCH_SET_SHA256 does not match revision\.env/u
  );
  writeFileSync(metadataPath, validMetadata);
  write(
    join(root, 'assets/nitro-file-viewer/engine-metadata.env'),
    validMetadata
  );
  const abiPath = join(root, 'abis/arm64-v8a.env');
  writeFileSync(
    abiPath,
    readFileSync(abiPath, 'utf8').replace(
      /^ANDROID_PACKAGING_NDK_REVISION=.*$/mu,
      'ANDROID_PACKAGING_NDK_REVISION=29.0.14206865'
    )
  );
  await assert.rejects(
    createRuntimeBom({
      platform: 'android',
      runtimeDirectory: root,
      timestamp: '2026-08-11T00:00:00.000Z',
    }),
    /ANDROID_PACKAGING_NDK_REVISION does not match revision\.env/u
  );
});

test('runtime SBOM rejects stale or mixed Android NDK provenance', async (context) => {
  const root = mkdtempSync(join(tmpdir(), 'nitro-runtime-sbom-android-ndk-'));
  context.after(() => rmSync(root, { force: true, recursive: true }));
  writeCommonRuntime(root);
  writeFileSync(
    join(root, 'engine-metadata.env'),
    `${readFileSync(join(root, 'engine-metadata.env'), 'utf8').trimEnd()}\nANDROID_COMPAT_PATCH_SHA256=${pinnedMetadata().ANDROID_COMPAT_PATCH_SHA256}\n${pinnedAndroidPackagingMetadataLines().join('\n')}\n`
  );
  const metadata = readFileSync(join(root, 'engine-metadata.env'));
  write(join(root, 'assets/nitro-file-viewer/engine-metadata.env'), metadata);
  write(join(root, 'jniLibs/arm64-v8a/liblo-native-code.so'), 'elf');
  write(
    join(root, 'abis/arm64-v8a.env'),
    [
      `ENGINE_REVISION=${pinnedMetadata().ENGINE_REVISION}`,
      `CURL_VERSION=${pinnedMetadata().CURL_VERSION}`,
      `SECURITY_PATCH_SHA256=${pinnedMetadata().SECURITY_PATCH_SHA256}`,
      `ANDROID_COMPAT_PATCH_SHA256=${pinnedMetadata().ANDROID_COMPAT_PATCH_SHA256}`,
      ...pinnedAndroidPackagingMetadataLines(),
      'ANDROID_ABI=arm64-v8a',
      ...pinnedAndroidNdkMetadataLines({
        ANDROID_NDK_REVISION: '29.0.14206865',
      }),
      '',
    ].join('\n')
  );

  await assert.rejects(
    createRuntimeBom({
      platform: 'android',
      runtimeDirectory: root,
      timestamp: '2026-08-11T00:00:00.000Z',
    }),
    /ANDROID_NDK_REVISION does not match/u
  );

  write(
    join(root, 'abis/arm64-v8a.env'),
    [
      `ENGINE_REVISION=${pinnedMetadata().ENGINE_REVISION}`,
      `CURL_VERSION=${pinnedMetadata().CURL_VERSION}`,
      `SECURITY_PATCH_SHA256=${pinnedMetadata().SECURITY_PATCH_SHA256}`,
      `ANDROID_COMPAT_PATCH_SHA256=${pinnedMetadata().ANDROID_COMPAT_PATCH_SHA256}`,
      ...pinnedAndroidPackagingMetadataLines(),
      'ANDROID_ABI=arm64-v8a',
      ...pinnedAndroidNdkMetadataLines({
        ANDROID_NDK_ARCHIVE_SHA256: '0'.repeat(64),
      }),
      '',
    ].join('\n')
  );
  await assert.rejects(
    createRuntimeBom({
      platform: 'android',
      runtimeDirectory: root,
      timestamp: '2026-08-11T00:00:00.000Z',
    }),
    /ANDROID_NDK_ARCHIVE_SHA256 does not match/u
  );
});

test('runtime SBOM rejects stale engine metadata', async (context) => {
  const root = mkdtempSync(join(tmpdir(), 'nitro-runtime-sbom-stale-'));
  context.after(() => rmSync(root, { force: true, recursive: true }));
  writeCommonRuntime(root, 'ENGINE_DEBUG_SYMBOLS=stripped\nPLATFORM=ios-arm64');
  const metadataPath = join(root, 'engine-metadata.env');
  writeFileSync(
    metadataPath,
    readFileSync(metadataPath, 'utf8').replace(
      /^ENGINE_REVISION=.*$/mu,
      'ENGINE_REVISION=0000000000000000000000000000000000000000'
    )
  );
  await assert.rejects(
    createRuntimeBom({
      platform: 'ios',
      runtimeDirectory: root,
      timestamp: '2026-08-11T00:00:00.000Z',
    }),
    /does not match revision\.env/u
  );
});
