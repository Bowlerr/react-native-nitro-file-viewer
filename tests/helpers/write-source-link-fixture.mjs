#!/usr/bin/env node

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptPath = fileURLToPath(import.meta.url);

function readEnvironmentFile(path) {
  return Object.fromEntries(
    readFileSync(path, 'utf8')
      .split(/\r?\n/u)
      .filter((line) => line && !line.startsWith('#'))
      .map((line) => {
        const separator = line.indexOf('=');
        return [line.slice(0, separator), line.slice(separator + 1)];
      })
  );
}

function sha256(contents) {
  return createHash('sha256').update(contents).digest('hex');
}

export function writeSourceLinkFixture(runtimeDirectory, abi) {
  if (
    !isAbsolute(runtimeDirectory) ||
    !/^(?:arm64-v8a|armeabi-v7a|x86|x86_64)$/u.test(abi)
  ) {
    throw new Error(
      'fixture source-link writer requires an absolute runtime and supported ABI'
    );
  }
  const metadata = readEnvironmentFile(
    join(runtimeDirectory, 'engine-metadata.env')
  );
  const abiMetadata = readEnvironmentFile(
    join(runtimeDirectory, 'abis', `${abi}.env`)
  );
  const binaryPath = join(
    runtimeDirectory,
    'jniLibs',
    abi,
    'liblo-native-code.so'
  );
  const binary = readFileSync(binaryPath);
  const binarySha256 = sha256(binary);
  const binarySize = statSync(binaryPath).size;
  const binaryRelativePath = `jniLibs/${abi}/liblo-native-code.so`;
  const treeSha256 = sha256(
    `${binaryRelativePath}\0${binarySize}\0${binarySha256}\n`
  );
  const linkSha256 = sha256('synthetic final link input');
  const rootRef = `runtime-source-link:android-${abi}:${metadata.ENGINE_REVISION}:${treeSha256}`;
  const coreRef = `source:collabora-online:${metadata.ENGINE_REVISION}`;
  const ndkRef = `source:android-ndk:${abiMetadata.ANDROID_NDK_REVISION}:${abiMetadata.ANDROID_NDK_ARCHIVE_SHA256}`;
  const linkRef = `link-input:android:1:${linkSha256}`;
  const binaryRef = `runtime-native-file:android-${abi}:${encodeURIComponent(binaryRelativePath)}:${binarySha256}`;
  const components = [
    {
      'type': 'framework',
      'bom-ref': coreRef,
      'name': 'collabora-online',
      'version': '26.4.4.0',
      'properties': [
        { name: 'nitro-file-viewer:link-status', value: 'linked' },
        {
          name: 'nitro-file-viewer:security-patch-sha256',
          value: metadata.SECURITY_PATCH_SHA256,
        },
        {
          name: 'nitro-file-viewer:curl-version',
          value: metadata.CURL_VERSION,
        },
        {
          name: 'nitro-file-viewer:android-compat-patch-sha256',
          value: metadata.ANDROID_COMPAT_PATCH_SHA256,
        },
      ],
    },
    {
      'type': 'library',
      'bom-ref': ndkRef,
      'name': 'android-ndk',
      'version': abiMetadata.ANDROID_NDK_REVISION,
      'hashes': [
        { alg: 'SHA-1', content: abiMetadata.ANDROID_NDK_ARCHIVE_SHA1 },
        { alg: 'SHA-256', content: abiMetadata.ANDROID_NDK_ARCHIVE_SHA256 },
      ],
      'externalReferences': [
        {
          type: 'distribution',
          url: abiMetadata.ANDROID_NDK_ARCHIVE_URL,
        },
      ],
      'properties': [
        { name: 'nitro-file-viewer:link-status', value: 'not-linked' },
        {
          name: 'nitro-file-viewer:source-archive',
          value: abiMetadata.ANDROID_NDK_ARCHIVE_NAME,
        },
        {
          name: 'nitro-file-viewer:size-bytes',
          value: abiMetadata.ANDROID_NDK_ARCHIVE_BYTES,
        },
        {
          name: 'nitro-file-viewer:build-observation',
          value: 'verified-builder-download',
        },
        {
          name: 'nitro-file-viewer:distribution-status',
          value: 'build-only',
        },
      ],
    },
    {
      'type': 'file',
      'bom-ref': linkRef,
      'name': 'workdir/LinkTarget/StaticLibrary/libfixture.a',
      'hashes': [{ alg: 'SHA-256', content: linkSha256 }],
      'properties': [
        { name: 'nitro-file-viewer:link-order', value: '1' },
        {
          name: 'nitro-file-viewer:source-components',
          value: 'collabora-online',
        },
      ],
    },
    {
      'type': 'file',
      'bom-ref': binaryRef,
      'name': binaryRelativePath,
      'hashes': [{ alg: 'SHA-256', content: binarySha256 }],
      'properties': [
        {
          name: 'nitro-file-viewer:source-components',
          value: 'collabora-online',
        },
        { name: 'nitro-file-viewer:size-bytes', value: String(binarySize) },
      ],
    },
  ];
  const bom = {
    $schema: 'http://cyclonedx.org/schema/bom-1.6.schema.json',
    bomFormat: 'CycloneDX',
    specVersion: '1.6',
    serialNumber: `urn:uuid:${treeSha256.slice(0, 8)}-${treeSha256.slice(8, 12)}-5${treeSha256.slice(13, 16)}-8${treeSha256.slice(17, 20)}-${treeSha256.slice(20, 32)}`,
    version: 1,
    metadata: {
      timestamp: '2020-01-01T00:00:00.000Z',
      component: {
        'type': 'framework',
        'bom-ref': rootRef,
        'name': 'LibreOffice-mobile-runtime-source-link',
        'version': metadata.ENGINE_REVISION,
        'hashes': [{ alg: 'SHA-256', content: treeSha256 }],
        'properties': [
          { name: 'nitro-file-viewer:platform', value: `android-${abi}` },
          {
            name: 'nitro-file-viewer:libreoffice-core-version',
            value: '26.4.4.0',
          },
          {
            name: 'nitro-file-viewer:curl-version',
            value: metadata.CURL_VERSION,
          },
          {
            name: 'nitro-file-viewer:android-packaging-patch-set-sha256',
            value: metadata.ANDROID_PACKAGING_PATCH_SET_SHA256,
          },
          {
            name: 'nitro-file-viewer:android-packaging-ndk-revision',
            value: metadata.ANDROID_PACKAGING_NDK_REVISION,
          },
          {
            name: 'nitro-file-viewer:android-source-projection-patch-set-sha256',
            value: metadata.ANDROID_SOURCE_PROJECTION_PATCH_SET_SHA256,
          },
          {
            name: 'nitro-file-viewer:android-source-projection-postimages-sha256',
            value: metadata.ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256,
          },
          { name: 'nitro-file-viewer:main-binary-sha256', value: binarySha256 },
          {
            name: 'nitro-file-viewer:native-runtime-tree-sha256',
            value: treeSha256,
          },
          { name: 'nitro-file-viewer:link-input-count', value: '1' },
          { name: 'nitro-file-viewer:observed-source-count', value: '0' },
          { name: 'nitro-file-viewer:source-component-count', value: '0' },
          { name: 'nitro-file-viewer:linked-source-count', value: '1' },
          {
            name: 'nitro-file-viewer:packaged-resource-source-count',
            value: '0',
          },
          { name: 'nitro-file-viewer:packaged-font-count', value: '0' },
          { name: 'nitro-file-viewer:unmapped-link-input-count', value: '0' },
          {
            name: 'nitro-file-viewer:source-observation',
            value: 'exact-build-records-and-source-archive-sha256',
          },
        ],
      },
    },
    components,
    dependencies: [
      { ref: rootRef, dependsOn: [binaryRef] },
      { ref: coreRef, dependsOn: [] },
      { ref: ndkRef, dependsOn: [] },
      { ref: linkRef, dependsOn: [coreRef] },
      { ref: binaryRef, dependsOn: [linkRef] },
    ],
  };
  const output = join(runtimeDirectory, 'source-link', `${abi}.cdx.json`);
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, `${JSON.stringify(bom, null, 2)}\n`);
  return output;
}

export function writeIosSourceLinkFixture(runtimeDirectory) {
  if (!isAbsolute(runtimeDirectory))
    throw new Error('iOS fixture runtime must be absolute');
  const metadata = readEnvironmentFile(
    join(runtimeDirectory, 'engine-metadata.env')
  );
  const libraryRelative = readFileSync(
    join(runtimeDirectory, 'ios-all-static-libs.list'),
    'utf8'
  ).trim();
  if (isAbsolute(libraryRelative)) {
    throw new Error('iOS fixture library list must contain one relative path');
  }
  const library = join(runtimeDirectory, libraryRelative);
  const runtimeSha256 = sha256(readFileSync(library));
  const aggregateSha256 = sha256(runtimeSha256);
  const sourceSha256 = sha256('synthetic observed source archive');
  const linkSha256 = sha256('synthetic iOS link input');
  const runtimeRelativePath = libraryRelative;
  const rootRef = `runtime-source-link:ios-arm64:${metadata.ENGINE_REVISION}:${aggregateSha256}`;
  const coreRef = `source:collabora-online:${metadata.ENGINE_REVISION}`;
  const sourceRef = `source-archive:curl:${sourceSha256}`;
  const linkRef = `link-input:ios:1:${linkSha256}`;
  const components = [
    {
      'type': 'framework',
      'bom-ref': coreRef,
      'name': 'collabora-online',
      'version': '26.4.4.0',
      'properties': [
        { name: 'nitro-file-viewer:link-status', value: 'not-linked' },
        {
          name: 'nitro-file-viewer:security-patch-sha256',
          value: metadata.SECURITY_PATCH_SHA256,
        },
        {
          name: 'nitro-file-viewer:curl-version',
          value: metadata.CURL_VERSION,
        },
        {
          name: 'nitro-file-viewer:ios-compatibility-patch-sha256',
          value: metadata.IOS_COMPAT_PATCH_SHA256,
        },
      ],
    },
    {
      'type': 'library',
      'bom-ref': sourceRef,
      'name': 'curl',
      'version': metadata.CURL_VERSION,
      'hashes': [{ alg: 'SHA-256', content: sourceSha256 }],
      'properties': [
        {
          name: 'nitro-file-viewer:source-archive',
          value: `curl-${metadata.CURL_VERSION}.tar.xz`,
        },
        {
          name: 'nitro-file-viewer:build-observation',
          value: 'completed-unpacked-source',
        },
        { name: 'nitro-file-viewer:link-status', value: 'linked' },
        { name: 'nitro-file-viewer:distribution-status', value: 'linked-code' },
      ],
    },
    {
      'type': 'file',
      'bom-ref': linkRef,
      'name': 'workdir/LinkTarget/StaticLibrary/libfixture.a',
      'hashes': [{ alg: 'SHA-256', content: linkSha256 }],
      'properties': [
        { name: 'nitro-file-viewer:link-order', value: '1' },
        { name: 'nitro-file-viewer:source-components', value: 'curl' },
        {
          name: 'nitro-file-viewer:assembled-runtime-path',
          value: runtimeRelativePath,
        },
        {
          name: 'nitro-file-viewer:assembled-runtime-sha256',
          value: runtimeSha256,
        },
      ],
    },
  ];
  const bom = {
    $schema: 'http://cyclonedx.org/schema/bom-1.6.schema.json',
    bomFormat: 'CycloneDX',
    specVersion: '1.6',
    version: 1,
    metadata: {
      timestamp: '2020-01-01T00:00:00.000Z',
      component: {
        'type': 'framework',
        'bom-ref': rootRef,
        'name': 'LibreOffice-mobile-runtime-source-link',
        'version': metadata.ENGINE_REVISION,
        'hashes': [{ alg: 'SHA-256', content: aggregateSha256 }],
        'properties': [
          { name: 'nitro-file-viewer:platform', value: 'ios-arm64' },
          {
            name: 'nitro-file-viewer:libreoffice-core-version',
            value: '26.4.4.0',
          },
          {
            name: 'nitro-file-viewer:curl-version',
            value: metadata.CURL_VERSION,
          },
          {
            name: 'nitro-file-viewer:ios-compatibility-patch-sha256',
            value: metadata.IOS_COMPAT_PATCH_SHA256,
          },
          {
            name: 'nitro-file-viewer:main-binary-sha256',
            value: aggregateSha256,
          },
          {
            name: 'nitro-file-viewer:native-runtime-tree-sha256',
            value: aggregateSha256,
          },
          { name: 'nitro-file-viewer:link-input-count', value: '1' },
          { name: 'nitro-file-viewer:observed-source-count', value: '1' },
          { name: 'nitro-file-viewer:source-component-count', value: '1' },
          { name: 'nitro-file-viewer:linked-source-count', value: '1' },
          {
            name: 'nitro-file-viewer:packaged-resource-source-count',
            value: '0',
          },
          { name: 'nitro-file-viewer:packaged-font-count', value: '0' },
          { name: 'nitro-file-viewer:unmapped-link-input-count', value: '0' },
          {
            name: 'nitro-file-viewer:source-observation',
            value: 'exact-build-records-and-source-archive-sha256',
          },
        ],
      },
    },
    components,
    dependencies: [
      { ref: rootRef, dependsOn: [linkRef] },
      { ref: coreRef, dependsOn: [] },
      { ref: sourceRef, dependsOn: [] },
      { ref: linkRef, dependsOn: [sourceRef] },
    ],
  };
  const output = join(runtimeDirectory, 'source-link', 'ios-arm64.cdx.json');
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, `${JSON.stringify(bom, null, 2)}\n`);
  return output;
}

if (resolve(process.argv[1] ?? '') === scriptPath) {
  const [runtimeDirectory, target] = process.argv.slice(2);
  try {
    if (target === 'ios') writeIosSourceLinkFixture(runtimeDirectory);
    else writeSourceLinkFixture(runtimeDirectory, target);
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`
    );
    process.exitCode = 1;
  }
}
