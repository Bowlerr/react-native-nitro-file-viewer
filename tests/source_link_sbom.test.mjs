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

import {
  createSourceLinkBom,
  readObjectDependencySources,
} from '../scripts/libreoffice/generate-source-link-sbom.mjs';
import { createVulnerabilityScanBom } from '../scripts/libreoffice/create-vulnerability-scan-sbom.mjs';
import { verifySourceLinkBom } from '../scripts/libreoffice/verify-source-link-sbom.mjs';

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

function pinnedAndroidNdkMetadataLines() {
  return readFileSync(
    join(projectRoot, 'third_party/libreoffice/revision.env'),
    'utf8'
  )
    .trimEnd()
    .split(/\r?\n/u)
    .filter((line) => line.startsWith('ANDROID_NDK_'));
}

function pinnedAndroidPackagingMetadataLines() {
  const pin = pinnedMetadata();
  return [
    `ANDROID_PACKAGING_PATCH_SET_SHA256=${pin.ANDROID_PACKAGING_PATCH_SET_SHA256}`,
    `ANDROID_PACKAGING_NDK_REVISION=${pin.ANDROID_PACKAGING_NDK_REVISION}`,
    `ANDROID_SOURCE_PROJECTION_PATCH_SET_SHA256=${pin.ANDROID_SOURCE_PROJECTION_PATCH_SET_SHA256}`,
    `ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256=${pin.ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256}`,
  ];
}

function write(path, contents = 'fixture') {
  mkdirSync(resolve(path, '..'), { recursive: true });
  writeFileSync(path, contents);
}

function writeRuntimeMetadata(root, platform, abi = 'arm64-v8a') {
  const pin = pinnedMetadata();
  write(
    join(root, 'engine-metadata.env'),
    [
      `ENGINE_REPOSITORY=${pin.ENGINE_REPOSITORY}`,
      `ENGINE_REVISION=${pin.ENGINE_REVISION}`,
      `CURL_VERSION=${pin.CURL_VERSION}`,
      `SECURITY_PATCH_SHA256=${pin.SECURITY_PATCH_SHA256}`,
      ...(platform === 'android'
        ? [
            `ANDROID_COMPAT_PATCH_SHA256=${pin.ANDROID_COMPAT_PATCH_SHA256}`,
            ...pinnedAndroidPackagingMetadataLines(),
          ]
        : [
            `IOS_COMPAT_PATCH_SHA256=${pin.IOS_COMPAT_PATCH_SHA256}`,
            'PLATFORM=ios-arm64',
          ]),
      '',
    ].join('\n')
  );
  if (platform === 'android') {
    write(
      join(root, 'abis', `${abi}.env`),
      [
        `ENGINE_REVISION=${pin.ENGINE_REVISION}`,
        `CURL_VERSION=${pin.CURL_VERSION}`,
        `SECURITY_PATCH_SHA256=${pin.SECURITY_PATCH_SHA256}`,
        `ANDROID_COMPAT_PATCH_SHA256=${pin.ANDROID_COMPAT_PATCH_SHA256}`,
        ...pinnedAndroidPackagingMetadataLines(),
        `ANDROID_ABI=${abi}`,
        ...pinnedAndroidNdkMetadataLines(),
        '',
      ].join('\n')
    );
  }
}

function writeObservedSource(engine, name, archiveName) {
  write(
    join(engine, 'config_host', 'config_version.h'),
    [
      '#define LIBO_VERSION_MAJOR 26',
      '#define LIBO_VERSION_MINOR 04',
      '#define LIBO_VERSION_MICRO 4',
      '#define LIBO_VERSION_PATCH 0',
      '',
    ].join('\n')
  );
  const archive = join(engine, 'external', 'tarballs', archiveName);
  write(archive, `${name} source archive`);
  write(
    join(engine, 'workdir', 'UnpackedTarball', `${name}.version`),
    `${archive}\n`
  );
  write(join(engine, 'workdir', 'UnpackedTarball', `${name}.done`), 'done');
  if (name === 'nss') {
    write(
      join(
        engine,
        'workdir',
        'UnpackedTarball',
        'nss',
        'nspr',
        'pr',
        'include',
        'prinit.h'
      ),
      '#define PR_VERSION "4.39"\n'
    );
    write(
      join(
        engine,
        'workdir',
        'UnpackedTarball',
        'nss',
        'nss',
        'lib',
        'sqlite',
        'sqlite3.h'
      ),
      '#define SQLITE_VERSION "3.53.0"\n'
    );
  }
}

test('source-link SBOM attributes Android link inputs to exact observed sources', async (context) => {
  const root = mkdtempSync(join(tmpdir(), 'nitro-source-link-android-'));
  context.after(() => rmSync(root, { force: true, recursive: true }));
  const engine = join(root, 'engine');
  const runtime = join(root, 'runtime');
  writeObservedSource(engine, 'boost', 'boost_1_91_0.tar.xz');
  writeObservedSource(engine, 'fast_float', 'fast_float-8.2.2.tar.gz');
  writeObservedSource(engine, 'font_demo', 'Demo-1.0.zip');
  writeObservedSource(
    engine,
    'font_carlito',
    'crosextrafonts-carlito-20130920.tar.gz'
  );
  writeObservedSource(engine, 'font_gentium', 'GentiumBasic_1102.zip');
  writeObservedSource(engine, 'icu', 'icu4c-78_2-sources.tgz');
  writeObservedSource(engine, 'nss', 'nss-3.126-with-nspr-4.39.tar.gz');
  writeObservedSource(engine, 'pdfium', 'pdfium-7988.tar.bz2');
  writeObservedSource(engine, 'poco', 'poco-1.15.3-all.tar.gz');
  writeRuntimeMetadata(runtime, 'android');
  write(
    join(runtime, 'jniLibs', 'arm64-v8a', 'liblo-native-code.so'),
    'android binary'
  );
  write(join(runtime, 'jniLibs', 'arm64-v8a', 'libnss3.so'), 'nss binary');
  write(join(runtime, 'jniLibs', 'arm64-v8a', 'libnspr4.so'), 'nspr binary');
  write(
    join(runtime, 'jniLibs', 'arm64-v8a', 'libsqlite3.so'),
    'sqlite binary'
  );
  write(
    join(runtime, 'jniLibs', 'arm64-v8a', 'libc++_shared.so'),
    'ndk runtime'
  );
  write(
    join(engine, 'workdir', 'UnpackedTarball', 'font_demo', 'Demo.ttf'),
    'font payload'
  );
  write(join(runtime, 'assets', 'share', 'fonts', 'Demo.ttf'), 'font payload');
  write(
    join(engine, 'extras', 'source', 'truetype', 'symbol', 'OpenSymbol.sfd'),
    'font source'
  );
  write(
    join(engine, 'extras', 'source', 'truetype', 'symbol', 'README'),
    'generation instructions'
  );
  write(
    join(runtime, 'assets', 'share', 'fonts', 'opens___.ttf'),
    'generated font'
  );

  const boostLibrary = join(
    engine,
    'workdir',
    'LinkTarget',
    'StaticLibrary',
    'libboost_filesystem.a'
  );
  write(boostLibrary, 'boost archive');
  write(
    `${boostLibrary}.objectlist`,
    `${engine}/workdir/GenCxxObject/UnpackedTarball/boost/file.o\n`
  );
  const coreLibrary = join(engine, 'instdir', 'program', 'libooxlo.a');
  write(coreLibrary, 'core archive');
  write(
    join(engine, 'workdir', 'LinkTarget', 'Library', 'libooxlo.a.objectlist'),
    [
      `${engine}/workdir/GenCxxObject/UnpackedTarball/pdfium/file.o`,
      `${engine}/workdir/CxxObject/oox/file.o`,
      '',
    ].join('\n')
  );
  write(
    join(engine, 'workdir', 'Dep', 'CxxObject', 'oox', 'file.d'),
    `${engine}/workdir/CxxObject/oox/file.o: ${engine}/workdir/UnpackedTarball/fast_float/include/fast_float.h\n`
  );
  assert.deepEqual(readObjectDependencySources(engine, coreLibrary), [
    'fast_float',
  ]);

  const first = await createSourceLinkBom({
    abi: 'arm64-v8a',
    engineDirectory: engine,
    linkInputPaths: [coreLibrary, boostLibrary],
    platform: 'android',
    runtimeDirectory: runtime,
    timestamp: '2026-08-17T00:00:00.000Z',
  });
  const second = await createSourceLinkBom({
    abi: 'arm64-v8a',
    engineDirectory: engine,
    linkInputPaths: [coreLibrary, boostLibrary],
    platform: 'android',
    runtimeDirectory: runtime,
    timestamp: '2026-08-17T00:00:00.000Z',
  });
  assert.deepEqual(second, first);
  const sbom = join(runtime, 'source-link', 'arm64-v8a.cdx.json');
  write(sbom, `${JSON.stringify(first.bom, null, 2)}\n`);
  await assert.doesNotReject(
    verifySourceLinkBom({
      abi: 'arm64-v8a',
      abiMetadataPath: join(runtime, 'abis', 'arm64-v8a.env'),
      engineMetadataPath: join(runtime, 'engine-metadata.env'),
      nativeDirectory: join(runtime, 'jniLibs', 'arm64-v8a'),
      platform: 'android',
      runtimeDirectory: runtime,
      sbomPath: sbom,
    })
  );
  assert.equal(
    first.bom.metadata.component.properties.find(
      (property) =>
        property.name === 'nitro-file-viewer:android-packaging-patch-set-sha256'
    ).value,
    pinnedMetadata().ANDROID_PACKAGING_PATCH_SET_SHA256
  );
  assert.equal(
    first.bom.metadata.component.properties.find(
      (property) =>
        property.name === 'nitro-file-viewer:android-packaging-ndk-revision'
    ).value,
    pinnedMetadata().ANDROID_NDK_REVISION
  );
  assert.equal(first.linkInputCount, 2);
  assert.equal(first.observedSourceCount, 9);
  assert.equal(
    first.bom.components.some((component) => component.name === 'curl'),
    false
  );
  assert.deepEqual(
    first.bom.components
      .filter((component) =>
        component.properties?.some(
          (property) =>
            property.name === 'nitro-file-viewer:link-status' &&
            property.value === 'linked'
        )
      )
      .map((component) => component.name)
      .sort(),
    [
      'android-ndk',
      'boost',
      'collabora-online',
      'fast_float',
      'nspr',
      'nss',
      'pdfium',
      'sqlite',
    ]
  );
  assert.equal(first.linkedSourceCount, 8);
  assert.equal(
    first.bom.components.find(
      (component) => component.name === 'collabora-online'
    ).version,
    '26.4.4.0'
  );
  assert.equal(
    first.bom.metadata.component.properties.find(
      (property) =>
        property.name === 'nitro-file-viewer:unmapped-link-input-count'
    ).value,
    '0'
  );
  assert.equal(
    first.bom.metadata.component.properties.find(
      (property) => property.name === 'nitro-file-viewer:packaged-font-count'
    ).value,
    '2'
  );
  assert.equal(
    first.bom.components
      .find((component) => component.name === 'font_demo')
      .properties.find(
        (property) => property.name === 'nitro-file-viewer:distribution-status'
      ).value,
    'packaged-resource'
  );
  const boostComponent = first.bom.components.find(
    (component) => component.name === 'boost'
  );
  assert.equal(
    boostComponent.properties.find(
      (property) => property.name === 'nitro-file-viewer:source-archive'
    ).value,
    'boost_1_91_0.tar.xz'
  );
  assert.equal(boostComponent.version, '1.91.0');
  assert.equal(
    boostComponent.properties.find(
      (property) => property.name === 'nitro-file-viewer:link-status'
    ).value,
    'linked'
  );
  const boostLink = first.bom.components.find((component) =>
    component.name.endsWith('/libboost_filesystem.a')
  );
  assert.equal(
    boostLink.properties.find(
      (property) => property.name === 'nitro-file-viewer:source-components'
    ).value,
    'boost'
  );
  const nssRuntime = first.bom.components.find((component) =>
    component.name.endsWith('/libnss3.so')
  );
  assert.equal(
    nssRuntime.properties.find(
      (property) => property.name === 'nitro-file-viewer:source-components'
    ).value,
    'nss'
  );
  const ndkRuntime = first.bom.components.find((component) =>
    component.name.endsWith('/libc++_shared.so')
  );
  assert.equal(
    ndkRuntime.properties.find(
      (property) => property.name === 'nitro-file-viewer:source-components'
    ).value,
    'android-ndk'
  );
  const ndkComponent = first.bom.components.find(
    (component) => component.name === 'android-ndk'
  );
  assert.equal(
    ndkComponent.hashes.find((hash) => hash.alg === 'SHA-256').content,
    '33e16af1a6bbabe12cad54b2117085c07eab7e4fa67cdd831805f0e94fd826c1'
  );
  assert.equal(
    first.bom.components
      .find((component) => component.name === 'fast_float')
      .properties.find(
        (property) => property.name === 'nitro-file-viewer:link-status'
      ).value,
    'linked'
  );
  assert.equal(
    first.bom.components.find((component) => component.name === 'icu').version,
    '78.2'
  );
  assert.equal(
    first.bom.components.find((component) => component.name === 'poco').version,
    '1.15.3'
  );
  assert.equal(
    first.bom.components.find((component) => component.name === 'font_carlito')
      .version,
    '20130920'
  );
  assert.equal(
    first.bom.components.find((component) => component.name === 'font_gentium')
      .version,
    '1.102'
  );
  const scanBom = createVulnerabilityScanBom({
    sourceLinkBom: first.bom,
    sourceLinkSha256: 'a'.repeat(64),
  });
  assert.equal(scanBom.specVersion, '1.5');
  assert.ok(
    scanBom.components.some(
      (component) =>
        component.name === 'libreoffice' && component.version === '26.4.4.0'
    )
  );
  assert.ok(
    scanBom.components.some((component) => component.name === 'font_demo')
  );
  assert.ok(!scanBom.components.some((component) => component.name === 'icu'));
  assert.ok(!scanBom.components.some((component) => component.name === 'poco'));
  const opaqueVersionBom = structuredClone(first.bom);
  opaqueVersionBom.components.find(
    (component) => component.name === 'font_demo'
  ).version = 'Open_Sans';
  const opaqueVersionScanBom = createVulnerabilityScanBom({
    sourceLinkBom: opaqueVersionBom,
    sourceLinkSha256: 'b'.repeat(64),
  });
  assert.ok(
    opaqueVersionScanBom.components.some(
      (component) =>
        component.name === 'font_demo' && component.version === 'Open_Sans'
    )
  );
  opaqueVersionBom.components.find(
    (component) => component.name === 'font_demo'
  ).version = 'unsafe version';
  assert.throws(
    () =>
      createVulnerabilityScanBom({
        sourceLinkBom: opaqueVersionBom,
        sourceLinkSha256: 'c'.repeat(64),
      }),
    /scanner-compatible version/u
  );

  const tamperedNdkBom = structuredClone(first.bom);
  tamperedNdkBom.components
    .find((component) => component.name === 'android-ndk')
    .hashes.find((hash) => hash.alg === 'SHA-256').content = '0'.repeat(64);
  write(sbom, `${JSON.stringify(tamperedNdkBom, null, 2)}\n`);
  await assert.rejects(
    verifySourceLinkBom({
      abi: 'arm64-v8a',
      abiMetadataPath: join(runtime, 'abis', 'arm64-v8a.env'),
      engineMetadataPath: join(runtime, 'engine-metadata.env'),
      nativeDirectory: join(runtime, 'jniLibs', 'arm64-v8a'),
      platform: 'android',
      runtimeDirectory: runtime,
      sbomPath: sbom,
    }),
    /Android NDK/u
  );
  write(sbom, `${JSON.stringify(first.bom, null, 2)}\n`);

  const missingPackagingProperty = structuredClone(first.bom);
  missingPackagingProperty.metadata.component.properties =
    missingPackagingProperty.metadata.component.properties.filter(
      (property) =>
        property.name !== 'nitro-file-viewer:android-packaging-patch-set-sha256'
    );
  write(sbom, `${JSON.stringify(missingPackagingProperty, null, 2)}\n`);
  await assert.rejects(
    verifySourceLinkBom({
      abi: 'arm64-v8a',
      abiMetadataPath: join(runtime, 'abis', 'arm64-v8a.env'),
      engineMetadataPath: join(runtime, 'engine-metadata.env'),
      nativeDirectory: join(runtime, 'jniLibs', 'arm64-v8a'),
      platform: 'android',
      runtimeDirectory: runtime,
      sbomPath: sbom,
    }),
    /android-packaging-patch-set-sha256 property/u
  );
  write(sbom, `${JSON.stringify(first.bom, null, 2)}\n`);

  const metadataPath = join(runtime, 'engine-metadata.env');
  const validMetadata = readFileSync(metadataPath, 'utf8');
  writeFileSync(
    metadataPath,
    validMetadata.replace(
      /^ANDROID_PACKAGING_NDK_REVISION=.*$/mu,
      'ANDROID_PACKAGING_NDK_REVISION=29.0.14206865'
    )
  );
  await assert.rejects(
    verifySourceLinkBom({
      abi: 'arm64-v8a',
      abiMetadataPath: join(runtime, 'abis', 'arm64-v8a.env'),
      engineMetadataPath: metadataPath,
      nativeDirectory: join(runtime, 'jniLibs', 'arm64-v8a'),
      platform: 'android',
      runtimeDirectory: runtime,
      sbomPath: sbom,
    }),
    /ANDROID_PACKAGING_NDK_REVISION does not match revision\.env/u
  );
  writeFileSync(metadataPath, validMetadata);

  write(
    join(runtime, 'jniLibs', 'arm64-v8a', 'liblo-native-code.so'),
    'tampered android binary'
  );
  await assert.rejects(
    verifySourceLinkBom({
      abi: 'arm64-v8a',
      abiMetadataPath: join(runtime, 'abis', 'arm64-v8a.env'),
      engineMetadataPath: join(runtime, 'engine-metadata.env'),
      nativeDirectory: join(runtime, 'jniLibs', 'arm64-v8a'),
      platform: 'android',
      runtimeDirectory: runtime,
      sbomPath: sbom,
    }),
    /native file does not match/u
  );
});

test('source-link SBOM rejects curl sources in Android no-curl builds', async (context) => {
  const root = mkdtempSync(join(tmpdir(), 'nitro-source-link-android-curl-'));
  context.after(() => rmSync(root, { force: true, recursive: true }));
  const engine = join(root, 'engine');
  const runtime = join(root, 'runtime');
  writeObservedSource(engine, 'curl', 'curl-8.21.0.tar.xz');
  writeRuntimeMetadata(runtime, 'android');

  await assert.rejects(
    createSourceLinkBom({
      abi: 'arm64-v8a',
      engineDirectory: engine,
      linkInputPaths: [],
      platform: 'android',
      runtimeDirectory: runtime,
      timestamp: '2026-08-17T00:00:00.000Z',
    }),
    /Android no-curl build unexpectedly observed curl source/u
  );
});

test('source-link SBOM preserves iOS source-to-stripped-archive ordering', async (context) => {
  const root = mkdtempSync(join(tmpdir(), 'nitro-source-link-ios-'));
  context.after(() => rmSync(root, { force: true, recursive: true }));
  const engine = join(root, 'engine');
  const runtime = join(root, 'runtime');
  writeObservedSource(engine, 'curl', 'curl-8.21.0.tar.xz');
  writeObservedSource(engine, 'nss', 'nss-3.126-with-nspr-4.39.tar.gz');
  writeRuntimeMetadata(runtime, 'ios');

  const sourceLibrary = join(
    engine,
    'workdir',
    'UnpackedTarball',
    'nss',
    'libnss.a'
  );
  write(sourceLibrary, 'unstripped nss archive');
  const runtimeLibrary = join(runtime, 'libraries', 'lib00001-libnss.a');
  write(runtimeLibrary, 'stripped nss archive');
  write(
    join(runtime, 'ios-all-static-libs.list'),
    'libraries/lib00001-libnss.a\n'
  );

  const result = await createSourceLinkBom({
    engineDirectory: engine,
    linkInputPaths: [sourceLibrary],
    platform: 'ios',
    runtimeDirectory: runtime,
    timestamp: '2026-08-17T00:00:00.000Z',
  });
  assert.equal(result.platformIdentity, 'ios-arm64');
  const sbom = join(runtime, 'source-link', 'ios-arm64.cdx.json');
  write(sbom, `${JSON.stringify(result.bom, null, 2)}\n`);
  await assert.doesNotReject(
    verifySourceLinkBom({
      engineMetadataPath: join(runtime, 'engine-metadata.env'),
      platform: 'ios',
      runtimeDirectory: runtime,
      sbomPath: sbom,
    })
  );
  assert.equal(result.linkInputCount, 1);
  const link = result.bom.components.find((component) =>
    component.name.endsWith('/libnss.a')
  );
  assert.equal(
    link.properties.find(
      (property) => property.name === 'nitro-file-viewer:assembled-runtime-path'
    ).value,
    'libraries/lib00001-libnss.a'
  );
  assert.match(
    link.properties.find(
      (property) =>
        property.name === 'nitro-file-viewer:assembled-runtime-sha256'
    ).value,
    /^[a-f0-9]{64}$/u
  );
});

test('source-link SBOM leaves CppUnit and the freebl facade out of the iOS link inputs, as assembly does', async (context) => {
  const root = mkdtempSync(join(tmpdir(), 'nitro-source-link-ios-excluded-'));
  context.after(() => rmSync(root, { force: true, recursive: true }));
  const engine = join(root, 'engine');
  const runtime = join(root, 'runtime');
  writeObservedSource(engine, 'curl', 'curl-8.21.0.tar.xz');
  writeObservedSource(engine, 'nss', 'nss-3.126-with-nspr-4.39.tar.gz');
  writeRuntimeMetadata(runtime, 'ios');

  const tarballs = join(engine, 'workdir', 'UnpackedTarball');
  const nssLibrary = join(tarballs, 'nss', 'libnss.a');
  const freeblFacade = join(tarballs, 'nss', 'nss', 'lib', 'freebl', 'out', 'libfreebl.a');
  const cppunitLibrary = join(tarballs, 'cppunit', 'src', 'cppunit', '.libs', 'libcppunit.a');
  write(nssLibrary, 'unstripped nss archive');
  write(freeblFacade, 'nss dynamic-loader facade');
  write(cppunitLibrary, 'unit-test framework');
  write(
    join(engine, 'workdir', 'CustomTarget', 'ios', 'ios-all-static-libs.list'),
    `${[cppunitLibrary, nssLibrary, freeblFacade].join('\n')}\n`
  );
  write(join(runtime, 'libraries', 'lib00001-libnss.a'), 'stripped nss archive');
  write(
    join(runtime, 'ios-all-static-libs.list'),
    'libraries/lib00001-libnss.a\n'
  );

  const result = await createSourceLinkBom({
    engineDirectory: engine,
    platform: 'ios',
    runtimeDirectory: runtime,
    timestamp: '2026-08-17T00:00:00.000Z',
  });
  assert.equal(result.linkInputCount, 1);
  assert.ok(
    !result.bom.components.some((component) =>
      /libcppunit\.a$|\/freebl\/out\/libfreebl\.a$/u.test(component.name)
    )
  );
});

test('source-link SBOM fails closed for unattributed link inputs', async (context) => {
  const root = mkdtempSync(join(tmpdir(), 'nitro-source-link-unmapped-'));
  context.after(() => rmSync(root, { force: true, recursive: true }));
  const engine = join(root, 'engine');
  const runtime = join(root, 'runtime');
  writeObservedSource(engine, 'boost', 'boost_1_91_0.tar.xz');
  writeRuntimeMetadata(runtime, 'android', 'x86');
  write(
    join(runtime, 'jniLibs', 'x86', 'liblo-native-code.so'),
    'android binary'
  );
  const unknown = join(engine, 'other', 'libunknown.a');
  write(unknown, 'unknown archive');

  await assert.rejects(
    createSourceLinkBom({
      abi: 'x86',
      engineDirectory: engine,
      linkInputPaths: [unknown],
      platform: 'android',
      runtimeDirectory: runtime,
      timestamp: '2026-08-17T00:00:00.000Z',
    }),
    /cannot attribute link input to source/u
  );
});
