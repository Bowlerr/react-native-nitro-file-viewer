import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { createCoreBom } from '../scripts/generate-sbom.mjs';

const archiveSha256 = 'a'.repeat(64);
const enginePin = {
  ENGINE_REPOSITORY: 'https://gerrit.collaboraoffice.com/online',
  ENGINE_REVISION: '4fc9205507bc015076ef729ea33bde5fefff8c22',
  CURL_VERSION: '8.21.0',
  SECURITY_PATCH_SHA256:
    '4f9b066a1ade9adb48a63b8685255f7dcd7e9e6cb0bf47746362ebc97a3d0387',
  ANDROID_COMPAT_PATCH_SHA256:
    '2dfb255c110f2ed21b40e7c82750555752cc996f39d89154776f7bb700693da1',
  ANDROID_PACKAGING_PATCH_SET_SHA256:
    '5b7d223a6e7b66402c108d5780c52019a8fe03e28711d3e8698859f6724e6d68',
  ANDROID_PACKAGING_NDK_REVISION: '27.1.12297006',
  ANDROID_NDK_REVISION: '27.1.12297006',
  IOS_COMPAT_PATCH_SHA256:
    '2b4b1633271f5a1063a222b17f6f03402484d1d5f2636112dbffbf864afd6a8d',
};
const pdfiumPin = {
  ARTIFACT_GROUP: 'io.github.bowlerr',
  ARTIFACT_NAME: 'nitro-file-viewer-pdfium-runtime',
  ARTIFACT_VERSION: '1.0.0-rc.1',
  ARTIFACT_SHA256:
    '24539184a898162e50f0f2b5f433b1a5ba43ad4f2a0c76924d01a0571356f625',
  SOURCE_REPOSITORY: 'https://pdfium.googlesource.com/pdfium',
  SOURCE_REVISION: '784a524ddaa26d86c0f499625b97902095c26dfe',
  LICENSE_EXPRESSION: 'MIT AND BSD-3-Clause AND Apache-2.0',
};
const packageManifest = {
  name: 'react-native-nitro-file-viewer',
  version: '1.0.0-rc.1',
  homepage: 'https://example.invalid/viewer',
  repository: { url: 'git+https://example.invalid/viewer.git' },
  peerDependencies: {
    'react': '*',
    'react-native': '*',
    'react-native-nitro-modules': '^0.36.5',
  },
};
const runtimeArtifactPin = {
  RUNTIME_VERSION: '1.0.0-rc.1',
  IOS_ARCHIVE_SHA256: 'b'.repeat(64),
  IOS_PODSPEC_SHA256: 'c'.repeat(64),
  IOS_SBOM_SHA256: 'd'.repeat(64),
  IOS_PROVENANCE_SHA256: 'e'.repeat(64),
  ANDROID_AAR_SHA256: 'f'.repeat(64),
  ANDROID_SBOM_SHA256: '1'.repeat(64),
  ANDROID_PROVENANCE_SHA256: '2'.repeat(64),
};
const runtimeDistribution = {
  ANDROID_RUNTIME_GROUP: 'io.github.bowlerr',
  ANDROID_RUNTIME_ARTIFACT: 'nitro-file-viewer-libreoffice-runtime',
  IOS_RUNTIME_POD: 'NitroFileViewerLibreOfficeRuntime',
  ANDROID_MIN_API: '24',
};

test('split SBOM maps each component to its licence evidence and notices', () => {
  const manifest = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8')
  );
  const bom = createCoreBom({
    archiveSha256,
    enginePin,
    pdfiumPin,
    packageManifest: manifest,
    runtimeArtifactPin: {
      ...runtimeArtifactPin,
      RUNTIME_VERSION: manifest.version,
    },
    runtimeDistribution,
    timestamp: '2026-12-23T00:00:00.000Z',
  });
  const components = new Map(bom.components.map((c) => [c.name, c]));
  const values = (component, key) =>
    component.properties
      .filter((property) => property.name === 'nitro-file-viewer:' + key)
      .map((property) => property.value);

  for (const peer of Object.keys(manifest.peerDependencies)) {
    const component = components.get(peer);
    assert.equal(component.licenses[0].license.id, 'MIT');
    assert.equal(component.version, manifest.peerDependencies[peer]);
    assert.deepEqual(values(component, 'license-checked-version'), [
      manifest.devDependencies[peer],
    ]);
  }
  assert.deepEqual(values(bom.metadata.component, 'license-scope'), [
    'package-core',
  ]);
  assert.deepEqual(
    values(components.get('react-native-nitro-modules'), 'npm-notice'),
    ['third_party/notices/Nitro-0.37.1-LICENSE.txt']
  );
  for (const component of [bom.metadata.component, ...bom.components]) {
    for (const path of values(component, 'npm-notice')) {
      assert.ok(
        readFileSync(new URL('../' + path, import.meta.url)).length,
        path
      );
    }
  }
  const pdfium = components.get(pdfiumPin.ARTIFACT_NAME);
  assert.deepEqual(values(pdfium, 'license-scope'), [
    'pdfium-and-binary-distribution-summary',
  ]);
  const pdfiumNotices = new Set(values(pdfium, 'archive-notice'));
  assert.equal(pdfiumNotices.size, 18);
  for (const file of [
    'freetype.txt',
    'libjpeg_turbo.ijg',
    'libpng.txt',
    'zlib.txt',
  ]) {
    assert.ok(
      pdfiumNotices.has('assets/nitro-file-viewer/pdfium/notices/' + file)
    );
  }
  const android = components.get(runtimeDistribution.ANDROID_RUNTIME_ARTIFACT);
  const ios = components.get(runtimeDistribution.IOS_RUNTIME_POD);
  for (const component of [components.get('online'), android, ios]) {
    assert.equal(component.licenses[0].license.id, 'MPL-2.0');
    assert.deepEqual(values(component, 'license-scope'), ['engine-core']);
  }
  const androidNotices = new Set(values(android, 'archive-notice'));
  const iosNotices = new Set(values(ios, 'archive-notice'));
  assert.equal(androidNotices.size, 13);
  assert.equal(iosNotices.size, 12);
  const androidRoot = 'assets/nitro-file-viewer/notices/';
  const iosRoot = 'NitroFileViewerLibreOfficeResources.bundle/notices/';
  assert.ok(androidNotices.has(androidRoot + 'SOURCE-AVAILABILITY.txt'));
  assert.ok(iosNotices.has(iosRoot + 'SOURCE-AVAILABILITY.txt'));
  assert.ok(
    androidNotices.has(
      androidRoot + 'supplemental/Android-NDK-r27b-libcxx-LICENSE.txt'
    )
  );
  assert.ok(iosNotices.has(iosRoot + 'ios-explicit-hidden-worksheet.patch'));
});

test('core SBOM does not infer peer licences from unreviewed versions', () => {
  const bom = createCoreBom({
    archiveSha256,
    enginePin,
    pdfiumPin,
    packageManifest: {
      ...packageManifest,
      devDependencies: { react: '18.0.0' },
    },
    runtimeArtifactPin,
    runtimeDistribution,
    timestamp: '2026-12-23T00:00:00.000Z',
  });
  for (const peer of Object.keys(packageManifest.peerDependencies)) {
    assert.equal(
      bom.components.find((c) => c.name === peer).licenses,
      undefined
    );
  }
});

test('core SBOM binds the npm artifact and every runtime integration', () => {
  const bom = createCoreBom({
    archiveSha256,
    enginePin,
    pdfiumPin,
    packageManifest,
    runtimeArtifactPin,
    runtimeDistribution,
    timestamp: '2026-08-11T00:00:00.000Z',
  });

  assert.equal(bom.bomFormat, 'CycloneDX');
  assert.equal(bom.specVersion, '1.6');
  assert.equal(bom.metadata.component.hashes[0].content, archiveSha256);
  assert.match(bom.serialNumber, /^urn:uuid:[a-f0-9-]{36}$/u);
  assert.deepEqual(bom.components.map((component) => component.name).sort(), [
    'NitroFileViewerLibreOfficeRuntime',
    'commonmark',
    'commonmark-ext-gfm-tables',
    'nitro-file-viewer-libreoffice-runtime',
    'nitro-file-viewer-pdfium-runtime',
    'online',
    'react',
    'react-native',
    'react-native-nitro-modules',
  ]);
  const commonmark = bom.components.find(
    (component) => component.name === 'commonmark'
  );
  assert.equal(commonmark.purl, 'pkg:maven/org.commonmark/commonmark@0.29.0');
  assert.equal(commonmark.licenses[0].license.id, 'BSD-2-Clause');
  const commonmarkTables = bom.components.find(
    (component) => component.name === 'commonmark-ext-gfm-tables'
  );
  assert.equal(
    commonmarkTables.purl,
    'pkg:maven/org.commonmark/commonmark-ext-gfm-tables@0.29.0'
  );
  assert.equal(commonmarkTables.licenses[0].license.id, 'BSD-2-Clause');
  const pdfium = bom.components.find(
    (component) => component.name === 'nitro-file-viewer-pdfium-runtime'
  );
  assert.equal(
    pdfium.purl,
    'pkg:maven/io.github.bowlerr/nitro-file-viewer-pdfium-runtime@1.0.0-rc.1'
  );
  assert.equal(pdfium.hashes[0].content, pdfiumPin.ARTIFACT_SHA256);
  assert.equal(
    pdfium.licenses[0].expression,
    'MIT AND BSD-3-Clause AND Apache-2.0'
  );
  const engine = bom.components.find(
    (component) => component.name === 'online'
  );
  assert.equal(engine.version, enginePin.ENGINE_REVISION);
  assert.ok(
    engine.properties.some(
      (property) => property.value === enginePin.SECURITY_PATCH_SHA256
    )
  );
  assert.ok(
    engine.properties.some(
      (property) => property.value === enginePin.CURL_VERSION
    )
  );
  assert.ok(
    engine.properties.some(
      (property) => property.value === enginePin.ANDROID_COMPAT_PATCH_SHA256
    )
  );
  assert.equal(
    engine.properties.find(
      (property) =>
        property.name === 'nitro-file-viewer:android-packaging-patch-set-sha256'
    ).value,
    enginePin.ANDROID_PACKAGING_PATCH_SET_SHA256
  );
  assert.equal(
    engine.properties.find(
      (property) =>
        property.name === 'nitro-file-viewer:android-packaging-ndk-revision'
    ).value,
    enginePin.ANDROID_PACKAGING_NDK_REVISION
  );
  assert.ok(
    engine.properties.some(
      (property) => property.value === enginePin.IOS_COMPAT_PATCH_SHA256
    )
  );
  const androidRuntime = bom.components.find(
    (component) =>
      component.name === runtimeDistribution.ANDROID_RUNTIME_ARTIFACT
  );
  assert.equal(
    androidRuntime.hashes[0].content,
    runtimeArtifactPin.ANDROID_AAR_SHA256
  );
  assert.ok(
    androidRuntime.properties.some(
      (property) => property.value === runtimeArtifactPin.ANDROID_SBOM_SHA256
    )
  );
  assert.equal(
    androidRuntime.properties.find(
      (property) =>
        property.name === 'nitro-file-viewer:android-packaging-patch-set-sha256'
    ).value,
    enginePin.ANDROID_PACKAGING_PATCH_SET_SHA256
  );
  assert.equal(
    androidRuntime.properties.find(
      (property) =>
        property.name === 'nitro-file-viewer:android-packaging-ndk-revision'
    ).value,
    enginePin.ANDROID_PACKAGING_NDK_REVISION
  );
  const iosRuntime = bom.components.find(
    (component) => component.name === runtimeDistribution.IOS_RUNTIME_POD
  );
  assert.equal(
    iosRuntime.hashes[0].content,
    runtimeArtifactPin.IOS_ARCHIVE_SHA256
  );
  assert.ok(
    iosRuntime.properties.some(
      (property) => property.value === runtimeArtifactPin.IOS_PROVENANCE_SHA256
    )
  );
  assert.equal(bom.dependencies[0].dependsOn.length, 9);
});

test('core SBOM rejects an unbound artifact digest or incomplete engine pin', () => {
  assert.throws(
    () =>
      createCoreBom({
        archiveSha256: 'nope',
        enginePin,
        pdfiumPin,
        packageManifest,
        runtimeArtifactPin,
        runtimeDistribution,
        timestamp: '',
      }),
    /SHA-256/u
  );
  assert.throws(
    () =>
      createCoreBom({
        archiveSha256,
        enginePin: { ...enginePin, ENGINE_REVISION: '' },
        pdfiumPin,
        packageManifest,
        runtimeArtifactPin,
        runtimeDistribution,
        timestamp: '',
      }),
    /ENGINE_REVISION/u
  );
  assert.throws(
    () =>
      createCoreBom({
        archiveSha256,
        enginePin,
        pdfiumPin: { ...pdfiumPin, ARTIFACT_SHA256: '' },
        packageManifest,
        runtimeArtifactPin,
        runtimeDistribution,
        timestamp: '',
      }),
    /ARTIFACT_SHA256/u
  );
  assert.throws(
    () =>
      createCoreBom({
        archiveSha256,
        enginePin,
        pdfiumPin,
        packageManifest,
        runtimeArtifactPin: {
          ...runtimeArtifactPin,
          RUNTIME_VERSION: '1.0.0-rc.2',
        },
        runtimeDistribution,
        timestamp: '',
      }),
    /exactly match/u
  );
  assert.throws(
    () =>
      createCoreBom({
        archiveSha256,
        enginePin,
        pdfiumPin,
        packageManifest,
        runtimeArtifactPin: {
          ...runtimeArtifactPin,
          ANDROID_AAR_SHA256: 'UNBUILT',
        },
        runtimeDistribution,
        timestamp: '',
      }),
    /ANDROID_AAR_SHA256/u
  );
});

test('core SBOM requires exact Android packaging pins', () => {
  for (const key of [
    'ANDROID_PACKAGING_PATCH_SET_SHA256',
    'ANDROID_PACKAGING_NDK_REVISION',
    'ANDROID_NDK_REVISION',
  ]) {
    assert.throws(
      () =>
        createCoreBom({
          archiveSha256,
          enginePin: { ...enginePin, [key]: '' },
          pdfiumPin,
          packageManifest,
          runtimeArtifactPin,
          runtimeDistribution,
          timestamp: '',
        }),
      new RegExp(`LibreOffice pin is missing ${key}`, 'u')
    );
  }

  assert.throws(
    () =>
      createCoreBom({
        archiveSha256,
        enginePin: {
          ...enginePin,
          ANDROID_PACKAGING_PATCH_SET_SHA256: 'not-a-digest',
        },
        pdfiumPin,
        packageManifest,
        runtimeArtifactPin,
        runtimeDistribution,
        timestamp: '',
      }),
    /ANDROID_PACKAGING_PATCH_SET_SHA256 must contain a lowercase SHA-256 digest/u
  );

  assert.throws(
    () =>
      createCoreBom({
        archiveSha256,
        enginePin: {
          ...enginePin,
          ANDROID_PACKAGING_NDK_REVISION: '29.0.14206865',
        },
        pdfiumPin,
        packageManifest,
        runtimeArtifactPin,
        runtimeDistribution,
        timestamp: '',
      }),
    /packaging NDK revision must exactly match ANDROID_NDK_REVISION/u
  );
});
