#!/usr/bin/env node

import { createHash } from 'node:crypto';
import {
  createReadStream,
  lstatSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptPath = fileURLToPath(import.meta.url);
const projectRoot = dirname(dirname(dirname(scriptPath)));
const ANDROID_ABIS = new Set(['arm64-v8a', 'armeabi-v7a', 'x86', 'x86_64']);
const SHA256_PATTERN = /^[a-f0-9]{64}$/u;
const ANDROID_NDK_METADATA_KEYS = Object.freeze([
  'ANDROID_NDK_ARCHIVE_NAME',
  'ANDROID_NDK_ARCHIVE_URL',
  'ANDROID_NDK_ARCHIVE_BYTES',
  'ANDROID_NDK_ARCHIVE_SHA1',
  'ANDROID_NDK_ARCHIVE_SHA256',
  'ANDROID_NDK_REVISION',
]);
const ANDROID_PACKAGING_METADATA_KEYS = Object.freeze([
  'ANDROID_PACKAGING_PATCH_SET_SHA256',
  'ANDROID_PACKAGING_NDK_REVISION',
  'ANDROID_SOURCE_PROJECTION_PATCH_SET_SHA256',
  'ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256',
]);

function assertRegularFile(path, description = path) {
  const status = lstatSync(path, { throwIfNoEntry: false });
  if (!status?.isFile() || status.size === 0) {
    throw new Error(`missing or empty ${description}: ${path}`);
  }
}

function readEnvironmentFile(path) {
  assertRegularFile(path, 'source-link metadata');
  const values = {};
  for (const rawLine of readFileSync(path, 'utf8').split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const separator = line.indexOf('=');
    if (separator <= 0) throw new Error(`invalid metadata line in ${path}`);
    const key = line.slice(0, separator);
    if (Object.hasOwn(values, key))
      throw new Error(`duplicate metadata key ${key} in ${path}`);
    values[key] = line.slice(separator + 1);
  }
  return values;
}

const pinnedAndroidNdkMetadata = Object.freeze(
  readEnvironmentFile(
    join(projectRoot, 'third_party', 'libreoffice', 'revision.env')
  )
);

export function validateAndroidNdkMetadata(metadata) {
  if (!metadata || typeof metadata !== 'object') {
    throw new Error('Android NDK metadata is required');
  }
  for (const key of ANDROID_NDK_METADATA_KEYS) {
    if (metadata[key] !== pinnedAndroidNdkMetadata[key]) {
      throw new Error(`${key} does not match the tracked Android NDK archive`);
    }
  }
  validateAndroidPackagingMetadata(metadata);
  return pinnedAndroidNdkMetadata;
}

export function validateAndroidPackagingMetadata(metadata) {
  if (!metadata || typeof metadata !== 'object') {
    throw new Error('Android packaging metadata is required');
  }
  if (
    !SHA256_PATTERN.test(
      pinnedAndroidNdkMetadata.ANDROID_PACKAGING_PATCH_SET_SHA256 ?? ''
    ) ||
    pinnedAndroidNdkMetadata.ANDROID_PACKAGING_NDK_REVISION !==
      pinnedAndroidNdkMetadata.ANDROID_NDK_REVISION
  ) {
    throw new Error('tracked Android packaging metadata is invalid');
  }
  for (const key of ['ANDROID_SOURCE_PROJECTION_PATCH_SET_SHA256', 'ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256']) {
    if (!SHA256_PATTERN.test(pinnedAndroidNdkMetadata[key] ?? '')) {
      throw new Error('tracked Android source-projection metadata is invalid');
    }
  }
  for (const key of ANDROID_PACKAGING_METADATA_KEYS) {
    if (metadata[key] !== pinnedAndroidNdkMetadata[key]) {
      throw new Error(`${key} does not match revision.env`);
    }
  }
  return pinnedAndroidNdkMetadata;
}

function containedPath(root, path, description) {
  const canonical = realpathSync(path);
  const result = relative(root, canonical);
  if (
    !result ||
    result === '..' ||
    result.startsWith(`..${sep}`) ||
    isAbsolute(result)
  ) {
    throw new Error(
      `${description} must be contained by the runtime root: ${path}`
    );
  }
  return canonical;
}

function safeRuntimePath(root, path) {
  if (!path || isAbsolute(path) || path.includes('\\')) {
    throw new Error(
      `source-link SBOM contains an unsafe runtime path: ${path}`
    );
  }
  const segments = path.split('/');
  if (
    segments.some((segment) => !segment || segment === '.' || segment === '..')
  ) {
    throw new Error(
      `source-link SBOM contains an unsafe runtime path: ${path}`
    );
  }
  return containedPath(
    root,
    join(root, ...segments),
    'source-link runtime path'
  );
}

async function sha256File(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

function componentProperty(component, name) {
  const matches = (component.properties ?? []).filter(
    (property) => property?.name === name
  );
  if (matches.length !== 1 || typeof matches[0].value !== 'string') {
    throw new Error(
      `source-link component ${component?.name ?? '<unknown>'} must declare one ${name} property`
    );
  }
  return matches[0].value;
}

function optionalComponentProperty(component, name) {
  const matches = (component.properties ?? []).filter(
    (property) => property?.name === name
  );
  if (
    matches.length > 1 ||
    (matches.length === 1 && typeof matches[0].value !== 'string')
  ) {
    throw new Error(
      `source-link component ${component?.name ?? '<unknown>'} has invalid ${name} properties`
    );
  }
  return matches[0]?.value;
}

function componentSha256(component) {
  const hashes = (component.hashes ?? []).filter(
    (hash) => hash?.alg === 'SHA-256'
  );
  if (hashes.length !== 1 || !SHA256_PATTERN.test(hashes[0].content ?? '')) {
    throw new Error(
      `source-link component ${component?.name ?? '<unknown>'} must declare one SHA-256 hash`
    );
  }
  return hashes[0].content;
}

function componentHash(component, algorithm, pattern) {
  const hashes = (component.hashes ?? []).filter(
    (hash) => hash?.alg === algorithm
  );
  if (hashes.length !== 1 || !pattern.test(hashes[0].content ?? '')) {
    throw new Error(
      `source-link component ${component?.name ?? '<unknown>'} must declare one ${algorithm} hash`
    );
  }
  return hashes[0].content;
}

function wholeNumberProperty(component, name) {
  const value = componentProperty(component, name);
  if (!/^\d+$/u.test(value))
    throw new Error(`source-link ${name} must be a whole number`);
  return Number(value);
}

function validateDependencyGraph(bom, rootRef, componentRefs) {
  if (!Array.isArray(bom.dependencies))
    throw new Error('source-link SBOM has no dependency graph');
  const dependencyRefs = new Set();
  const validRefs = new Set([rootRef, ...componentRefs]);
  for (const dependency of bom.dependencies) {
    if (
      typeof dependency?.ref !== 'string' ||
      dependencyRefs.has(dependency.ref)
    ) {
      throw new Error(
        'source-link SBOM has an invalid or duplicate dependency ref'
      );
    }
    if (
      !validRefs.has(dependency.ref) ||
      !Array.isArray(dependency.dependsOn) ||
      dependency.dependsOn.some((ref) => !validRefs.has(ref))
    ) {
      throw new Error(
        `source-link dependency graph contains an unknown ref at ${dependency.ref}`
      );
    }
    dependencyRefs.add(dependency.ref);
  }
  if (
    dependencyRefs.size !== validRefs.size ||
    [...validRefs].some((ref) => !dependencyRefs.has(ref))
  ) {
    throw new Error(
      'source-link dependency graph does not cover every component exactly once'
    );
  }
}

async function verifyFontComponents(components, runtimeRoot) {
  const fonts = components.filter((component) =>
    component['bom-ref']?.startsWith('runtime-font:')
  );
  const sourceNames = new Set();
  for (const component of fonts) {
    const path = safeRuntimePath(runtimeRoot, component.name);
    if ((await sha256File(path)) !== componentSha256(component)) {
      throw new Error(
        `source-link packaged-font hash mismatch: ${component.name}`
      );
    }
    for (const source of componentProperty(
      component,
      'nitro-file-viewer:source-components'
    ).split(',')) {
      if (!source)
        throw new Error(
          `source-link packaged font has an empty source attribution: ${component.name}`
        );
      sourceNames.add(source);
    }
  }
  return { count: fonts.length, sourceCount: sourceNames.size };
}

async function verifyAndroidComponents({
  abi,
  components,
  metadataComponent,
  nativeDirectory,
}) {
  const nativeRoot = realpathSync(nativeDirectory);
  if (!statSync(nativeRoot).isDirectory())
    throw new Error(
      `Android native path is not a directory: ${nativeDirectory}`
    );
  const entries = readdirSync(nativeRoot, { withFileTypes: true }).sort(
    (left, right) => left.name.localeCompare(right.name)
  );
  if (
    entries.length === 0 ||
    entries.some((entry) => !entry.isFile() || !entry.name.endsWith('.so'))
  ) {
    throw new Error(
      `Android native directory has unsupported entries for ${abi}`
    );
  }
  const nativeComponents = components.filter((component) =>
    component['bom-ref']?.startsWith(`runtime-native-file:android-${abi}:`)
  );
  if (nativeComponents.length !== entries.length) {
    throw new Error(`source-link native inventory count does not match ${abi}`);
  }
  const componentsByName = new Map(
    nativeComponents.map((component) => [component.name, component])
  );
  const aggregate = createHash('sha256');
  let mainBinarySha256;
  for (const entry of entries) {
    const path = join(nativeRoot, entry.name);
    const relativePath = `jniLibs/${abi}/${entry.name}`;
    const component = componentsByName.get(relativePath);
    if (!component)
      throw new Error(`source-link native inventory omits ${relativePath}`);
    const digest = await sha256File(path);
    const size = statSync(path).size;
    if (
      componentSha256(component) !== digest ||
      componentProperty(component, 'nitro-file-viewer:size-bytes') !==
        String(size)
    ) {
      throw new Error(`source-link native file does not match ${relativePath}`);
    }
    if (entry.name === 'liblo-native-code.so') mainBinarySha256 = digest;
    aggregate
      .update(relativePath)
      .update('\0')
      .update(String(size))
      .update('\0')
      .update(digest)
      .update('\n');
  }
  if (!mainBinarySha256)
    throw new Error(
      `Android source-link inventory has no liblo-native-code.so for ${abi}`
    );
  const treeSha256 = aggregate.digest('hex');
  if (
    componentProperty(
      metadataComponent,
      'nitro-file-viewer:main-binary-sha256'
    ) !== mainBinarySha256 ||
    componentProperty(
      metadataComponent,
      'nitro-file-viewer:native-runtime-tree-sha256'
    ) !== treeSha256 ||
    componentSha256(metadataComponent) !== treeSha256
  ) {
    throw new Error(
      `Android source-link root hash does not match ${abi} runtime files`
    );
  }
  return mainBinarySha256;
}

async function verifyIosComponents({
  components,
  metadataComponent,
  runtimeRoot,
}) {
  const linkComponents = components
    .filter((component) => component['bom-ref']?.startsWith('link-input:ios:'))
    .sort(
      (left, right) =>
        Number(componentProperty(left, 'nitro-file-viewer:link-order')) -
        Number(componentProperty(right, 'nitro-file-viewer:link-order'))
    );
  const aggregateValues = [];
  const seenPaths = new Set();
  for (const [index, component] of linkComponents.entries()) {
    if (
      componentProperty(component, 'nitro-file-viewer:link-order') !==
      String(index + 1)
    ) {
      throw new Error('iOS source-link input order is not contiguous');
    }
    const runtimePath = componentProperty(
      component,
      'nitro-file-viewer:assembled-runtime-path'
    );
    if (seenPaths.has(runtimePath))
      throw new Error(
        `iOS source-link runtime archive is duplicated: ${runtimePath}`
      );
    seenPaths.add(runtimePath);
    const digest = await sha256File(safeRuntimePath(runtimeRoot, runtimePath));
    if (
      componentProperty(
        component,
        'nitro-file-viewer:assembled-runtime-sha256'
      ) !== digest
    ) {
      throw new Error(
        `iOS source-link runtime archive hash mismatch: ${runtimePath}`
      );
    }
    aggregateValues.push(digest);
  }
  const aggregate = createHash('sha256')
    .update(aggregateValues.join('\n'))
    .digest('hex');
  if (
    componentProperty(
      metadataComponent,
      'nitro-file-viewer:main-binary-sha256'
    ) !== aggregate ||
    componentProperty(
      metadataComponent,
      'nitro-file-viewer:native-runtime-tree-sha256'
    ) !== aggregate ||
    componentSha256(metadataComponent) !== aggregate
  ) {
    throw new Error(
      'iOS source-link aggregate hash does not match assembled archives'
    );
  }
}

export async function verifySourceLinkBom({
  abi,
  abiMetadataPath,
  engineMetadataPath,
  nativeDirectory,
  platform,
  runtimeDirectory,
  sbomPath,
}) {
  for (const [name, path] of Object.entries({
    engineMetadataPath,
    runtimeDirectory,
    sbomPath,
  })) {
    if (!isAbsolute(path ?? '')) throw new Error(`${name} must be absolute`);
  }
  if (platform !== 'android' && platform !== 'ios')
    throw new Error('platform must be android or ios');
  if (
    platform === 'android' &&
    (!ANDROID_ABIS.has(abi) ||
      !isAbsolute(abiMetadataPath ?? '') ||
      !isAbsolute(nativeDirectory ?? ''))
  ) {
    throw new Error(
      'Android source-link verification requires an ABI, ABI metadata, and native directory'
    );
  }
  if (
    platform === 'ios' &&
    (abi !== undefined ||
      abiMetadataPath !== undefined ||
      nativeDirectory !== undefined)
  ) {
    throw new Error(
      'iOS source-link verification does not accept Android arguments'
    );
  }

  const runtimeRoot = realpathSync(runtimeDirectory);
  if (!statSync(runtimeRoot).isDirectory())
    throw new Error('runtime root is not a directory');
  const metadataPath = containedPath(
    runtimeRoot,
    engineMetadataPath,
    'engine metadata'
  );
  assertRegularFile(sbomPath, 'source-link SBOM');
  const canonicalSbom = realpathSync(sbomPath);
  const metadata = readEnvironmentFile(metadataPath);
  const abiMetadata =
    platform === 'android'
      ? readEnvironmentFile(
          containedPath(runtimeRoot, abiMetadataPath, 'ABI metadata')
        )
      : undefined;
  if (platform === 'android')
    containedPath(runtimeRoot, nativeDirectory, 'Android native directory');

  let bom;
  try {
    bom = JSON.parse(readFileSync(canonicalSbom, 'utf8'));
  } catch (error) {
    throw new Error(
      `source-link SBOM is not valid JSON: ${error instanceof Error ? error.message : String(error)}`
    );
  }
  if (
    bom?.bomFormat !== 'CycloneDX' ||
    bom.specVersion !== '1.6' ||
    !Array.isArray(bom.components)
  ) {
    throw new Error('source-link SBOM must be CycloneDX 1.6 with components');
  }
  const metadataComponent = bom.metadata?.component;
  if (
    metadataComponent?.name !== 'LibreOffice-mobile-runtime-source-link' ||
    typeof metadataComponent['bom-ref'] !== 'string' ||
    metadataComponent.version !== metadata.ENGINE_REVISION
  ) {
    throw new Error(
      'source-link root component does not match engine metadata'
    );
  }
  const platformIdentity =
    platform === 'android' ? `android-${abi}` : 'ios-arm64';
  if (
    componentProperty(metadataComponent, 'nitro-file-viewer:platform') !==
      platformIdentity ||
    componentProperty(metadataComponent, 'nitro-file-viewer:curl-version') !==
      metadata.CURL_VERSION ||
    componentProperty(
      metadataComponent,
      'nitro-file-viewer:unmapped-link-input-count'
    ) !== '0'
  ) {
    throw new Error(
      `source-link root component does not prove complete ${platformIdentity} attribution`
    );
  }
  if (
    platform === 'ios' &&
    componentProperty(
      metadataComponent,
      'nitro-file-viewer:ios-compatibility-patch-sha256'
    ) !== metadata.IOS_COMPAT_PATCH_SHA256
  ) {
    throw new Error(
      'source-link root component does not match iOS compatibility metadata'
    );
  }

  const refs = new Set();
  for (const component of bom.components) {
    if (
      typeof component?.['bom-ref'] !== 'string' ||
      refs.has(component['bom-ref'])
    ) {
      throw new Error(
        'source-link SBOM contains an invalid or duplicate component ref'
      );
    }
    refs.add(component['bom-ref']);
  }
  validateDependencyGraph(bom, metadataComponent['bom-ref'], refs);

  const core = bom.components.find(
    (component) => component.name === 'collabora-online'
  );
  const curl = bom.components.find((component) => component.name === 'curl');
  const coreVersion = componentProperty(
    metadataComponent,
    'nitro-file-viewer:libreoffice-core-version'
  );
  if (
    !/^\d+(?:\.\d+){3}$/u.test(coreVersion) ||
    !core ||
    core.version !== coreVersion ||
    componentProperty(core, 'nitro-file-viewer:security-patch-sha256') !==
      metadata.SECURITY_PATCH_SHA256 ||
    componentProperty(core, 'nitro-file-viewer:curl-version') !==
      metadata.CURL_VERSION ||
    (platform === 'ios' && (!curl || curl.version !== metadata.CURL_VERSION)) ||
    (platform === 'android' && curl !== undefined)
  ) {
    throw new Error(
      'source-link core component does not match engine security metadata'
    );
  }
  if (platform === 'android') {
    const pinnedNdk = validateAndroidNdkMetadata(abiMetadata);
    const packagingMetadata = validateAndroidPackagingMetadata(metadata);
    if (
      abiMetadata.ENGINE_REVISION !== metadata.ENGINE_REVISION ||
      abiMetadata.CURL_VERSION !== metadata.CURL_VERSION ||
      abiMetadata.SECURITY_PATCH_SHA256 !== metadata.SECURITY_PATCH_SHA256 ||
      abiMetadata.ANDROID_COMPAT_PATCH_SHA256 !==
        metadata.ANDROID_COMPAT_PATCH_SHA256 ||
      abiMetadata.ANDROID_PACKAGING_PATCH_SET_SHA256 !==
        metadata.ANDROID_PACKAGING_PATCH_SET_SHA256 ||
      abiMetadata.ANDROID_PACKAGING_NDK_REVISION !==
        metadata.ANDROID_PACKAGING_NDK_REVISION ||
      abiMetadata.ANDROID_ABI !== abi ||
      componentProperty(
        core,
        'nitro-file-viewer:android-compat-patch-sha256'
      ) !== metadata.ANDROID_COMPAT_PATCH_SHA256 ||
      componentProperty(
        metadataComponent,
        'nitro-file-viewer:android-packaging-patch-set-sha256'
      ) !== packagingMetadata.ANDROID_PACKAGING_PATCH_SET_SHA256 ||
      componentProperty(
        metadataComponent,
        'nitro-file-viewer:android-packaging-ndk-revision'
      ) !== packagingMetadata.ANDROID_PACKAGING_NDK_REVISION ||
      componentProperty(metadataComponent, 'nitro-file-viewer:android-source-projection-patch-set-sha256') !== packagingMetadata.ANDROID_SOURCE_PROJECTION_PATCH_SET_SHA256 ||
      componentProperty(metadataComponent, 'nitro-file-viewer:android-source-projection-postimages-sha256') !== packagingMetadata.ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256
    ) {
      throw new Error(
        `source-link Android provenance does not match ABI metadata for ${abi}`
      );
    }
    const ndk = bom.components.find(
      (component) => component.name === 'android-ndk'
    );
    const ndkReferences = ndk?.externalReferences ?? [];
    if (
      !ndk ||
      ndk['bom-ref'] !==
        `source:android-ndk:${pinnedNdk.ANDROID_NDK_REVISION}:${pinnedNdk.ANDROID_NDK_ARCHIVE_SHA256}` ||
      ndk.version !== pinnedNdk.ANDROID_NDK_REVISION ||
      componentHash(ndk, 'SHA-1', /^[a-f0-9]{40}$/u) !==
        pinnedNdk.ANDROID_NDK_ARCHIVE_SHA1 ||
      componentHash(ndk, 'SHA-256', SHA256_PATTERN) !==
        pinnedNdk.ANDROID_NDK_ARCHIVE_SHA256 ||
      ndkReferences.length !== 1 ||
      ndkReferences[0]?.type !== 'distribution' ||
      ndkReferences[0]?.url !== pinnedNdk.ANDROID_NDK_ARCHIVE_URL ||
      componentProperty(ndk, 'nitro-file-viewer:source-archive') !==
        pinnedNdk.ANDROID_NDK_ARCHIVE_NAME ||
      componentProperty(ndk, 'nitro-file-viewer:size-bytes') !==
        pinnedNdk.ANDROID_NDK_ARCHIVE_BYTES ||
      componentProperty(ndk, 'nitro-file-viewer:build-observation') !==
        'verified-builder-download' ||
      componentProperty(ndk, 'nitro-file-viewer:distribution-status') !==
        'build-only'
    ) {
      throw new Error(
        `source-link Android NDK does not match ABI metadata for ${abi}`
      );
    }
  } else if (
    componentProperty(
      core,
      'nitro-file-viewer:ios-compatibility-patch-sha256'
    ) !== metadata.IOS_COMPAT_PATCH_SHA256
  ) {
    throw new Error(
      'source-link iOS provenance does not match engine compatibility metadata'
    );
  }

  const linkComponents = bom.components.filter((component) =>
    component['bom-ref'].startsWith(`link-input:${platform}:`)
  );
  const archiveComponents = bom.components.filter((component) =>
    component['bom-ref'].startsWith('source-archive:')
  );
  const observedComponents = archiveComponents.filter(
    (component) =>
      componentProperty(component, 'nitro-file-viewer:build-observation') ===
      'completed-unpacked-source'
  );
  const linkedComponents = bom.components.filter(
    (component) =>
      optionalComponentProperty(component, 'nitro-file-viewer:link-status') ===
      'linked'
  );
  if (
    wholeNumberProperty(
      metadataComponent,
      'nitro-file-viewer:link-input-count'
    ) !== linkComponents.length ||
    wholeNumberProperty(
      metadataComponent,
      'nitro-file-viewer:observed-source-count'
    ) !== observedComponents.length ||
    wholeNumberProperty(
      metadataComponent,
      'nitro-file-viewer:source-component-count'
    ) !== archiveComponents.length ||
    wholeNumberProperty(
      metadataComponent,
      'nitro-file-viewer:linked-source-count'
    ) !== linkedComponents.length
  ) {
    throw new Error(
      'source-link summary counts do not match its component inventory'
    );
  }
  for (const component of archiveComponents) {
    componentSha256(component);
    componentProperty(component, 'nitro-file-viewer:source-archive');
    componentProperty(component, 'nitro-file-viewer:distribution-status');
  }

  const fonts = await verifyFontComponents(bom.components, runtimeRoot);
  if (
    wholeNumberProperty(
      metadataComponent,
      'nitro-file-viewer:packaged-font-count'
    ) !== fonts.count ||
    wholeNumberProperty(
      metadataComponent,
      'nitro-file-viewer:packaged-resource-source-count'
    ) !== fonts.sourceCount
  ) {
    throw new Error(
      'source-link packaged-resource counts do not match its font inventory'
    );
  }
  if (platform === 'android') {
    await verifyAndroidComponents({
      abi,
      components: bom.components,
      metadataComponent,
      nativeDirectory,
    });
  } else {
    await verifyIosComponents({
      components: bom.components,
      metadataComponent,
      runtimeRoot,
    });
  }
  return {
    linkInputCount: linkComponents.length,
    observedSourceCount: observedComponents.length,
    platformIdentity,
  };
}

function parseArguments(arguments_) {
  const values = {};
  const allowed = new Set([
    '--abi',
    '--abi-metadata',
    '--engine-metadata',
    '--native-dir',
    '--platform',
    '--runtime',
    '--sbom',
  ]);
  for (let index = 0; index < arguments_.length; index += 2) {
    const key = arguments_[index];
    const value = arguments_[index + 1];
    if (!allowed.has(key) || !value || Object.hasOwn(values, key)) {
      throw new Error(
        'usage: verify-source-link-sbom.mjs --runtime <absolute-dir> --sbom <absolute-file> --platform <android|ios> [--abi <abi> --engine-metadata <absolute-file> --abi-metadata <absolute-file> --native-dir <absolute-dir>]'
      );
    }
    values[key] = value;
  }
  if (!values['--runtime'] || !values['--sbom'] || !values['--platform']) {
    throw new Error(
      'usage: verify-source-link-sbom.mjs --runtime <absolute-dir> --sbom <absolute-file> --platform <android|ios> [--abi <abi> --engine-metadata <absolute-file> --abi-metadata <absolute-file> --native-dir <absolute-dir>]'
    );
  }
  const runtimeDirectory = resolve(values['--runtime']);
  const abi = values['--abi'];
  return {
    abi,
    abiMetadataPath: values['--abi-metadata']
      ? resolve(values['--abi-metadata'])
      : abi
        ? join(runtimeDirectory, 'abis', `${abi}.env`)
        : undefined,
    engineMetadataPath: values['--engine-metadata']
      ? resolve(values['--engine-metadata'])
      : join(runtimeDirectory, 'engine-metadata.env'),
    nativeDirectory: values['--native-dir']
      ? resolve(values['--native-dir'])
      : abi
        ? join(runtimeDirectory, 'jniLibs', abi)
        : undefined,
    platform: values['--platform'],
    runtimeDirectory,
    sbomPath: resolve(values['--sbom']),
  };
}

async function main() {
  const result = await verifySourceLinkBom(
    parseArguments(process.argv.slice(2))
  );
  process.stdout.write(
    `Source-link SBOM verified for ${result.platformIdentity}: ` +
      `${result.linkInputCount} link inputs, ${result.observedSourceCount} observed source archives.\n`
  );
}

if (resolve(process.argv[1] ?? '') === scriptPath) {
  main().catch((error) => {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`
    );
    process.exitCode = 1;
  });
}
