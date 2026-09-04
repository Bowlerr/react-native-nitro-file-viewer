#!/usr/bin/env node

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptPath = fileURLToPath(import.meta.url);
const projectRoot = dirname(dirname(dirname(scriptPath)));
const EXPECTED_ABIS = ['arm64-v8a', 'armeabi-v7a', 'x86_64', 'x86'];

function readEnvironmentText(text, description) {
  const values = {};
  for (const rawLine of text.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const separator = line.indexOf('=');
    if (separator <= 0)
      throw new Error(`invalid metadata line in ${description}`);
    const key = line.slice(0, separator);
    if (Object.hasOwn(values, key)) {
      throw new Error(`duplicate metadata key ${key} in ${description}`);
    }
    values[key] = line.slice(separator + 1);
  }
  return values;
}

function readEnvironmentFile(path) {
  return readEnvironmentText(readFileSync(path, 'utf8'), path);
}

function assertRegularFile(path, description) {
  const status = lstatSync(path, { throwIfNoEntry: false });
  if (!status?.isFile() || status.isSymbolicLink() || status.size === 0) {
    throw new Error(`${description} must be a non-empty regular file`);
  }
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function archiveText(archive, entry) {
  try {
    return execFileSync('unzip', ['-p', archive, entry], {
      encoding: 'utf8',
      maxBuffer: 2 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch {
    throw new Error(`Android runtime AAR is missing ${entry}`);
  }
}

function exactProperty(properties, name) {
  const matches = properties.filter((property) => property?.name === name);
  if (matches.length !== 1 || typeof matches[0].value !== 'string') {
    throw new Error(`runtime SBOM must contain exactly one ${name} property`);
  }
  return matches[0].value;
}

function assertExactObjectKeys(value, expectedKeys, description) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    JSON.stringify(Object.keys(value).sort()) !==
      JSON.stringify([...expectedKeys].sort())
  ) {
    throw new Error(`${description} has an unexpected schema`);
  }
}

function parseArguments(arguments_) {
  const values = {};
  for (let index = 0; index < arguments_.length; index += 2) {
    const key = arguments_[index];
    const value = arguments_[index + 1];
    if (
      !['--aar', '--sbom', '--provenance', '--version'].includes(key) ||
      !value
    ) {
      throw new Error(
        'usage: verify-android-maven-attestation.mjs --aar <absolute-file> --sbom <absolute-file> --provenance <absolute-file> --version <version>'
      );
    }
    if (Object.hasOwn(values, key))
      throw new Error(`duplicate argument: ${key}`);
    values[key] = value;
  }
  if (
    !values['--aar'] ||
    !values['--sbom'] ||
    !values['--provenance'] ||
    !values['--version']
  ) {
    throw new Error(
      'usage: verify-android-maven-attestation.mjs --aar <absolute-file> --sbom <absolute-file> --provenance <absolute-file> --version <version>'
    );
  }
  for (const key of ['--aar', '--sbom', '--provenance']) {
    if (!isAbsolute(values[key]))
      throw new Error(`${key} path must be absolute`);
    assertRegularFile(values[key], key.slice(2));
  }
  if (
    !/^[0-9]+\.[0-9]+\.[0-9]+(?:[.-][0-9A-Za-z.-]+)?$/u.test(
      values['--version']
    )
  ) {
    throw new Error('runtime version is invalid');
  }
  return {
    aarPath: realpathSync(values['--aar']),
    provenancePath: realpathSync(values['--provenance']),
    runtimeVersion: values['--version'],
    sbomPath: realpathSync(values['--sbom']),
  };
}

export function verifyAndroidMavenAttestation({
  aarPath,
  provenancePath,
  runtimeVersion,
  sbomPath,
}) {
  const revision = readEnvironmentFile(
    resolve(projectRoot, 'third_party/libreoffice/revision.env')
  );
  const distributionPin = readEnvironmentFile(
    resolve(projectRoot, 'third_party/libreoffice/distribution.env')
  );
  const distribution = readEnvironmentText(
    archiveText(aarPath, 'assets/nitro-file-viewer/distribution.env'),
    'AAR distribution.env'
  );
  const engineMetadata = readEnvironmentText(
    archiveText(aarPath, 'assets/nitro-file-viewer/engine-metadata.env'),
    'AAR engine-metadata.env'
  );
  const arm64Metadata = readEnvironmentText(
    archiveText(aarPath, 'assets/nitro-file-viewer/abis/arm64-v8a.env'),
    'AAR arm64-v8a.env'
  );
  const expectedCoordinate = `${distributionPin.ANDROID_RUNTIME_GROUP}:${distributionPin.ANDROID_RUNTIME_ARTIFACT}:${runtimeVersion}`;
  const aarDigest = sha256(aarPath);
  const sbomDigest = sha256(sbomPath);

  if (
    distribution.RUNTIME_VERSION !== runtimeVersion ||
    distribution.ANDROID_RUNTIME_GROUP !==
      distributionPin.ANDROID_RUNTIME_GROUP ||
    distribution.ANDROID_RUNTIME_ARTIFACT !==
      distributionPin.ANDROID_RUNTIME_ARTIFACT ||
    distribution.ANDROID_MIN_API !== distributionPin.ANDROID_MIN_API ||
    distribution.ENGINE_REVISION !== revision.ENGINE_REVISION ||
    distribution.CURL_VERSION !== revision.CURL_VERSION ||
    distribution.SECURITY_PATCH_SHA256 !== revision.SECURITY_PATCH_SHA256 ||
    distribution.ANDROID_COMPAT_PATCH_SHA256 !==
      revision.ANDROID_COMPAT_PATCH_SHA256 ||
    distribution.ANDROID_PACKAGING_PATCH_SET_SHA256 !==
      revision.ANDROID_PACKAGING_PATCH_SET_SHA256 ||
    distribution.ANDROID_PACKAGING_NDK_REVISION !==
      revision.ANDROID_NDK_REVISION ||
    distribution.RUNTIME_SBOM_SHA256 !== sbomDigest
  ) {
    throw new Error(
      'AAR distribution metadata is not bound to the staged runtime SBOM'
    );
  }
  for (const key of [
    'ENGINE_REVISION',
    'CURL_VERSION',
    'SECURITY_PATCH_SHA256',
    'ANDROID_COMPAT_PATCH_SHA256',
    'ANDROID_PACKAGING_PATCH_SET_SHA256',
    'ANDROID_PACKAGING_NDK_REVISION',
  ]) {
    if (engineMetadata[key] !== distribution[key]) {
      throw new Error(`AAR engine metadata does not match distribution ${key}`);
    }
  }

  const bom = JSON.parse(readFileSync(sbomPath, 'utf8'));
  const root = bom?.metadata?.component;
  const properties = root?.properties;
  if (
    bom?.bomFormat !== 'CycloneDX' ||
    bom?.specVersion !== '1.6' ||
    root?.version !== revision.ENGINE_REVISION ||
    !Array.isArray(properties) ||
    !Array.isArray(bom.components) ||
    bom.components.length === 0
  ) {
    throw new Error(
      'staged runtime SBOM has an invalid or stale root component'
    );
  }
  const expectedProperties = new Map([
    ['nitro-file-viewer:security-patch-sha256', revision.SECURITY_PATCH_SHA256],
    [
      'nitro-file-viewer:android-compat-patch-sha256',
      revision.ANDROID_COMPAT_PATCH_SHA256,
    ],
    [
      'nitro-file-viewer:android-packaging-patch-set-sha256',
      revision.ANDROID_PACKAGING_PATCH_SET_SHA256,
    ],
    [
      'nitro-file-viewer:android-packaging-ndk-revision',
      revision.ANDROID_NDK_REVISION,
    ],
    ['nitro-file-viewer:android-ndk-revision', revision.ANDROID_NDK_REVISION],
    ['nitro-file-viewer:file-inventory-completeness', 'complete'],
  ]);
  for (const [name, expected] of expectedProperties) {
    if (exactProperty(properties, name) !== expected) {
      throw new Error(
        `runtime SBOM property ${name} does not match the pinned runtime`
      );
    }
  }
  const treeDigest = exactProperty(
    properties,
    'nitro-file-viewer:runtime-tree-sha256'
  );
  if (
    !/^[0-9a-f]{64}$/u.test(treeDigest) ||
    !root.hashes?.some(
      (hash) => hash?.alg === 'SHA-256' && hash?.content === treeDigest
    )
  ) {
    throw new Error('runtime SBOM tree digest is missing or inconsistent');
  }

  const provenance = JSON.parse(readFileSync(provenancePath, 'utf8'));
  const provenanceKeys = [
    'schemaVersion',
    'coordinate',
    'aarSha256',
    'engineRepository',
    'engineRevision',
    'curlVersion',
    'securityPatchSha256',
    'androidCompatPatchSha256',
    'androidPackagingPatchSetSha256',
    'androidPackagingNdkRevision',
    'runtimeSbomSha256',
    'androidNdkRevision',
    'androidNdkArchiveName',
    'androidNdkArchiveUrl',
    'androidNdkArchiveBytes',
    'androidNdkArchiveSha1',
    'androidNdkArchiveSha256',
    'minimumAndroidApi',
    'abis',
  ];
  assertExactObjectKeys(provenance, provenanceKeys, 'Android Maven provenance');
  if (
    provenance.schemaVersion !== 1 ||
    provenance.coordinate !== expectedCoordinate ||
    provenance.aarSha256 !== aarDigest ||
    provenance.engineRepository !== revision.ENGINE_REPOSITORY ||
    provenance.engineRevision !== revision.ENGINE_REVISION ||
    provenance.curlVersion !== revision.CURL_VERSION ||
    provenance.securityPatchSha256 !== revision.SECURITY_PATCH_SHA256 ||
    provenance.androidCompatPatchSha256 !==
      revision.ANDROID_COMPAT_PATCH_SHA256 ||
    provenance.androidPackagingPatchSetSha256 !==
      revision.ANDROID_PACKAGING_PATCH_SET_SHA256 ||
    provenance.androidPackagingNdkRevision !== revision.ANDROID_NDK_REVISION ||
    provenance.runtimeSbomSha256 !== sbomDigest ||
    provenance.androidNdkRevision !== revision.ANDROID_NDK_REVISION ||
    provenance.androidNdkRevision !== provenance.androidPackagingNdkRevision ||
    provenance.androidNdkArchiveName !==
      arm64Metadata.ANDROID_NDK_ARCHIVE_NAME ||
    provenance.androidNdkArchiveUrl !== arm64Metadata.ANDROID_NDK_ARCHIVE_URL ||
    String(provenance.androidNdkArchiveBytes) !==
      arm64Metadata.ANDROID_NDK_ARCHIVE_BYTES ||
    provenance.androidNdkArchiveSha1 !==
      arm64Metadata.ANDROID_NDK_ARCHIVE_SHA1 ||
    provenance.androidNdkArchiveSha256 !==
      arm64Metadata.ANDROID_NDK_ARCHIVE_SHA256 ||
    String(provenance.minimumAndroidApi) !== distributionPin.ANDROID_MIN_API ||
    JSON.stringify(provenance.abis) !== JSON.stringify(EXPECTED_ABIS)
  ) {
    throw new Error(
      'Android Maven provenance does not match the AAR and pinned inputs'
    );
  }

  const artifactDirectory = dirname(aarPath);
  const artifactStem = `${distributionPin.ANDROID_RUNTIME_ARTIFACT}-${runtimeVersion}`;
  const baseNames = [
    `${artifactStem}.aar`,
    `${artifactStem}.pom`,
    `${artifactStem}.module`,
    `${artifactStem}-sbom.cdx.json`,
    `${artifactStem}-provenance.json`,
  ];
  const expectedEntries = [
    ...baseNames,
    ...baseNames.map((name) => `${name}.sha256`),
    'checksums.sha256',
  ].sort();
  if (
    JSON.stringify(readdirSync(artifactDirectory).sort()) !==
    JSON.stringify(expectedEntries)
  ) {
    throw new Error('staged Maven directory has an unexpected file inventory');
  }
  const expectedChecksumLines = [];
  for (const name of baseNames) {
    const path = resolve(artifactDirectory, name);
    assertRegularFile(path, `staged ${name}`);
    const digest = sha256(path);
    if (readFileSync(`${path}.sha256`, 'utf8') !== `${digest}\n`) {
      throw new Error(`staged checksum companion is stale for ${name}`);
    }
    expectedChecksumLines.push(`${digest}  ${name}`);
  }
  if (
    readFileSync(resolve(artifactDirectory, 'checksums.sha256'), 'utf8') !==
    `${expectedChecksumLines.join('\n')}\n`
  ) {
    throw new Error('staged Maven checksum manifest is stale or reordered');
  }
  return { aarDigest, sbomDigest };
}

function main() {
  const values = parseArguments(process.argv.slice(2));
  const result = verifyAndroidMavenAttestation(values);
  process.stdout.write(
    `Verified Android Maven attestation (AAR ${result.aarDigest}, runtime SBOM ${result.sbomDigest}).\n`
  );
}

if (resolve(process.argv[1] ?? '') === scriptPath) {
  try {
    main();
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`
    );
    process.exitCode = 1;
  }
}
