#!/usr/bin/env node

import { createHash } from 'node:crypto';
import {
  createReadStream,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  assertSimulatorPathMapMetadata,
  simulatorPathMapMetadata,
} from '../../tools/libreoffice/ios-simulator-build-path-map.mjs';
import {
  validateAndroidNdkMetadata,
  validateAndroidPackagingMetadata,
  verifySourceLinkBom,
} from './verify-source-link-sbom.mjs';

const scriptPath = fileURLToPath(import.meta.url);
const projectRoot = dirname(dirname(dirname(scriptPath)));
const REQUIRED_NOTICES = [
  'notices/LibreOffice-COPYING.txt',
  'notices/LibreOffice-LICENSE.txt',
  'notices/LibreOffice-NOTICE.txt',
  'notices/LibreOffice-LICENSE.html',
];
const ANDROID_ABIS = new Set(['arm64-v8a', 'armeabi-v7a', 'x86_64', 'x86']);

function readEnvironmentFile(path) {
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

function assertRegularFile(path, description = path) {
  const status = lstatSync(path, { throwIfNoEntry: false });
  if (!status?.isFile() || status.size === 0) {
    throw new Error(`missing or empty ${description}: ${path}`);
  }
}

function assertPinnedMetadata(runtimeMetadata, enginePin) {
  for (const key of [
    'ENGINE_REPOSITORY',
    'ENGINE_REVISION',
    'CURL_VERSION',
    'SECURITY_PATCH_SHA256',
  ]) {
    if (runtimeMetadata[key] !== enginePin[key]) {
      throw new Error(`assembled runtime ${key} does not match revision.env`);
    }
  }
}

function containedRelativePath(root, path) {
  const result = relative(root, path);
  if (
    !result ||
    result === '..' ||
    result.startsWith(`..${sep}`) ||
    isAbsolute(result)
  ) {
    throw new Error(`path escapes or aliases the runtime root: ${path}`);
  }
  return result.split(sep).join('/');
}

function walkRegularFiles(root) {
  const files = [];
  function visit(directory) {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort(
      (left, right) => left.name.localeCompare(right.name)
    )) {
      const path = join(directory, entry.name);
      if (entry.isSymbolicLink())
        throw new Error(`runtime must not contain symbolic links: ${path}`);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile()) files.push(path);
      else
        throw new Error(
          `runtime contains unsupported filesystem entry: ${path}`
        );
    }
  }
  visit(root);
  return files;
}

function validateIosRuntime(runtimeRoot, metadata) {
  const isSimulator = metadata.PLATFORM === 'ios-simulator-arm64';
  if (metadata.PLATFORM !== 'ios-arm64' && !isSimulator) {
    throw new Error(
      'iOS runtime metadata PLATFORM must be ios-arm64 or ios-simulator-arm64'
    );
  }
  const legacyDevice =
    !isSimulator && !metadata.RUNTIME_VARIANT && !metadata.MACH_O_PLATFORM;
  const expectedVariant = isSimulator
    ? 'ios-simulator-arm64'
    : 'ios-device-arm64';
  const expectedMachOPlatform = isSimulator ? 'IOSSIMULATOR' : 'IOS';
  if (
    !legacyDevice &&
    (metadata.RUNTIME_VARIANT !== expectedVariant ||
      metadata.MACH_O_PLATFORM !== expectedMachOPlatform)
  ) {
    throw new Error(
      'iOS runtime has an inconsistent device/Simulator identity'
    );
  }
  if (metadata.MINIMUM_OS && metadata.MINIMUM_OS !== '14.5') {
    throw new Error('iOS runtime metadata has an invalid MINIMUM_OS');
  }
  if (
    isSimulator &&
    (metadata.MINIMUM_OS !== '14.5' ||
      metadata.SDK !== '26.0' ||
      !/^[0-9a-f]{64}$/u.test(
        metadata.STATIC_INPUT_PLATFORM_REPORT_SHA256 ?? ''
      ))
  ) {
    throw new Error('iOS Simulator runtime lacks pinned platform provenance');
  }
  if (
    !isSimulator &&
    Object.hasOwn(metadata, 'STATIC_INPUT_PLATFORM_REPORT_SHA256')
  ) {
    throw new Error(
      'device runtime must not declare Simulator report provenance'
    );
  }
  if (isSimulator) assertSimulatorPathMapMetadata(metadata);
  else if (
    Object.keys(metadata).some((key) =>
      key.startsWith('IOS_SIMULATOR_PATH_MAP_')
    )
  ) {
    throw new Error(
      'device runtime must not declare Simulator path-map provenance'
    );
  }
  if (
    metadata.ENGINE_DEBUG_SYMBOLS !== 'stripped' &&
    metadata.ENGINE_DEBUG_SYMBOLS !== 'kept'
  ) {
    throw new Error('iOS runtime metadata has invalid ENGINE_DEBUG_SYMBOLS');
  }
  const enginePin = readEnvironmentFile(
    join(projectRoot, 'third_party', 'libreoffice', 'revision.env')
  );
  if (metadata.IOS_COMPAT_PATCH_SHA256 !== enginePin.IOS_COMPAT_PATCH_SHA256) {
    throw new Error(
      'iOS runtime compatibility patch does not match revision.env'
    );
  }
  const listPath = join(runtimeRoot, 'ios-all-static-libs.list');
  assertRegularFile(listPath, 'iOS static-library list');
  const listed = new Set();
  for (const line of readFileSync(listPath, 'utf8').split(/\r?\n/u)) {
    if (!line) continue;
    if (isAbsolute(line))
      throw new Error(
        `iOS static-library list contains an absolute path: ${line}`
      );
    const canonical = realpathSync(join(runtimeRoot, line));
    const relativePath = containedRelativePath(runtimeRoot, canonical);
    if (
      !relativePath.startsWith('libraries/') ||
      !relativePath.endsWith('.a')
    ) {
      throw new Error(
        `iOS static-library list contains an invalid archive: ${line}`
      );
    }
    assertRegularFile(canonical, 'listed iOS static library');
    if (listed.has(relativePath))
      throw new Error(`duplicate iOS static library: ${relativePath}`);
    listed.add(relativePath);
  }
  const assembled = readdirSync(join(runtimeRoot, 'libraries'), {
    withFileTypes: true,
  })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.a'))
    .map((entry) => `libraries/${entry.name}`);
  if (
    listed.size === 0 ||
    listed.size !== assembled.length ||
    assembled.some((path) => !listed.has(path))
  ) {
    throw new Error(
      'iOS static-library list does not exactly match assembled archives'
    );
  }
  const sourceLinkEntries = readdirSync(join(runtimeRoot, 'source-link'), {
    withFileTypes: true,
  });
  if (
    sourceLinkEntries.length !== 1 ||
    !sourceLinkEntries[0].isFile() ||
    sourceLinkEntries[0].name !== 'ios-arm64.cdx.json'
  ) {
    throw new Error(
      'iOS runtime must contain exactly its ios-arm64 source-link SBOM'
    );
  }
  return {
    platformIdentity: metadata.PLATFORM,
    nativeArtifacts: listed,
    // The existing source-link schema uses ios-arm64 for both arm64 targets.
    // Preserve that verified evidence; identify the Simulator in this runtime BOM.
    ...(isSimulator
      ? {
          platformProperties: [
            ['runtime-variant', metadata.RUNTIME_VARIANT],
            ['mach-o-platform', metadata.MACH_O_PLATFORM],
            ['minimum-os', metadata.MINIMUM_OS],
            ['sdk-version', metadata.SDK],
            [
              'static-input-platform-report-sha256',
              metadata.STATIC_INPUT_PLATFORM_REPORT_SHA256,
            ],
            ['source-link-platform-label', 'ios-arm64'],
            ...Object.entries(simulatorPathMapMetadata()).map(([key]) => [
              key
                .toLowerCase()
                .replace('ios_simulator_', '')
                .replaceAll('_', '-'),
              metadata[key],
            ]),
          ].map(([name, value]) => ({
            name: `nitro-file-viewer:ios-${name}`,
            value,
          })),
        }
      : {}),
  };
}

function validateAndroidRuntime(runtimeRoot, metadata) {
  const enginePin = readEnvironmentFile(
    join(projectRoot, 'third_party', 'libreoffice', 'revision.env')
  );
  if (
    metadata.ANDROID_COMPAT_PATCH_SHA256 !==
    enginePin.ANDROID_COMPAT_PATCH_SHA256
  ) {
    throw new Error(
      'Android runtime compatibility patch does not match revision.env'
    );
  }
  const packagingMetadata = validateAndroidPackagingMetadata(metadata);
  const abiDirectory = join(runtimeRoot, 'abis');
  const allAbiEntries = readdirSync(abiDirectory, { withFileTypes: true });
  if (
    allAbiEntries.some(
      (entry) => !entry.isFile() || !entry.name.endsWith('.env')
    )
  ) {
    throw new Error(
      'Android ABI manifest directory may contain only regular .env files'
    );
  }
  const abiEntries = allAbiEntries.sort((left, right) =>
    left.name.localeCompare(right.name)
  );
  if (abiEntries.length === 0)
    throw new Error('Android runtime does not declare any ABI');
  const nativeArtifacts = new Set();
  const abis = [];
  let ndkMetadata;
  for (const entry of abiEntries) {
    const abi = entry.name.slice(0, -4);
    if (!ANDROID_ABIS.has(abi))
      throw new Error(`Android runtime declares unsupported ABI ${abi}`);
    const abiMetadata = readEnvironmentFile(join(abiDirectory, entry.name));
    const currentNdkMetadata = validateAndroidNdkMetadata(abiMetadata);
    if (
      abiMetadata.ANDROID_ABI !== abi ||
      abiMetadata.ENGINE_REVISION !== metadata.ENGINE_REVISION ||
      abiMetadata.CURL_VERSION !== metadata.CURL_VERSION ||
      abiMetadata.SECURITY_PATCH_SHA256 !== metadata.SECURITY_PATCH_SHA256 ||
      abiMetadata.ANDROID_COMPAT_PATCH_SHA256 !==
        metadata.ANDROID_COMPAT_PATCH_SHA256 ||
      abiMetadata.ANDROID_PACKAGING_PATCH_SET_SHA256 !==
        metadata.ANDROID_PACKAGING_PATCH_SET_SHA256 ||
      abiMetadata.ANDROID_PACKAGING_NDK_REVISION !==
        metadata.ANDROID_PACKAGING_NDK_REVISION
    ) {
      throw new Error(`Android ABI metadata is inconsistent for ${abi}`);
    }
    ndkMetadata ??= currentNdkMetadata;
    const nativeDirectory = join(runtimeRoot, 'jniLibs', abi);
    const libraries = readdirSync(nativeDirectory, {
      withFileTypes: true,
    }).filter((library) => library.isFile() && library.name.endsWith('.so'));
    if (!libraries.some((library) => library.name === 'liblo-native-code.so')) {
      throw new Error(`Android ABI ${abi} is missing liblo-native-code.so`);
    }
    for (const library of libraries)
      nativeArtifacts.add(`jniLibs/${abi}/${library.name}`);
    abis.push(abi);
  }
  const nativeDirectoryEntries = readdirSync(join(runtimeRoot, 'jniLibs'), {
    withFileTypes: true,
  });
  if (
    nativeDirectoryEntries.some((entry) => !entry.isDirectory()) ||
    nativeDirectoryEntries.length !== abis.length ||
    nativeDirectoryEntries.some((entry) => !abis.includes(entry.name))
  ) {
    throw new Error(
      'Android JNI ABI directories do not exactly match the ABI manifest'
    );
  }
  const sourceLinkEntries = readdirSync(join(runtimeRoot, 'source-link'), {
    withFileTypes: true,
  });
  if (
    sourceLinkEntries.some(
      (entry) => !entry.isFile() || !entry.name.endsWith('.cdx.json')
    ) ||
    sourceLinkEntries.length !== abis.length ||
    abis.some(
      (abi) =>
        !sourceLinkEntries.some((entry) => entry.name === `${abi}.cdx.json`)
    )
  ) {
    throw new Error(
      'Android source-link SBOMs do not exactly match the ABI manifest'
    );
  }
  const packagedMetadata = join(
    runtimeRoot,
    'assets',
    'nitro-file-viewer',
    'engine-metadata.env'
  );
  assertRegularFile(packagedMetadata, 'packaged Android engine metadata');
  if (
    !readFileSync(packagedMetadata).equals(
      readFileSync(join(runtimeRoot, 'engine-metadata.env'))
    )
  ) {
    throw new Error(
      'Android packaged engine metadata does not match runtime metadata'
    );
  }
  return {
    abis,
    platformIdentity: `android-${abis.join('+')}`,
    nativeArtifacts,
    platformProperties: [
      {
        name: 'nitro-file-viewer:android-ndk-revision',
        value: ndkMetadata.ANDROID_NDK_REVISION,
      },
      {
        name: 'nitro-file-viewer:android-ndk-archive-name',
        value: ndkMetadata.ANDROID_NDK_ARCHIVE_NAME,
      },
      {
        name: 'nitro-file-viewer:android-ndk-archive-url',
        value: ndkMetadata.ANDROID_NDK_ARCHIVE_URL,
      },
      {
        name: 'nitro-file-viewer:android-ndk-archive-size-bytes',
        value: ndkMetadata.ANDROID_NDK_ARCHIVE_BYTES,
      },
      {
        name: 'nitro-file-viewer:android-ndk-archive-sha1',
        value: ndkMetadata.ANDROID_NDK_ARCHIVE_SHA1,
      },
      {
        name: 'nitro-file-viewer:android-ndk-archive-sha256',
        value: ndkMetadata.ANDROID_NDK_ARCHIVE_SHA256,
      },
      {
        name: 'nitro-file-viewer:android-compat-patch-sha256',
        value: metadata.ANDROID_COMPAT_PATCH_SHA256,
      },
      {
        name: 'nitro-file-viewer:android-packaging-patch-set-sha256',
        value: packagingMetadata.ANDROID_PACKAGING_PATCH_SET_SHA256,
      },
      {
        name: 'nitro-file-viewer:android-packaging-ndk-revision',
        value: packagingMetadata.ANDROID_PACKAGING_NDK_REVISION,
      },
    ],
  };
}

function classifyFile(path, nativeArtifacts) {
  const lower = path.toLowerCase();
  if (nativeArtifacts.has(path)) return 'native-binary';
  if (lower.startsWith('source-link/') && lower.endsWith('.cdx.json'))
    return 'source-link-sbom';
  if (
    lower.startsWith('notices/') ||
    /(?:^|\/)(?:license|notice|copying)(?:[.\/-]|$)/u.test(lower)
  ) {
    return 'license-notice';
  }
  if (
    lower.endsWith('.ttf') ||
    lower.endsWith('.otf') ||
    lower.includes('/fonts/')
  )
    return 'font';
  if (
    /\.(?:aff|dic|dat|thes)$/u.test(lower) ||
    lower.includes('/dictionaries/')
  )
    return 'dictionary-data';
  if (lower.includes('/registry/') || /\.(?:xcd|xcu|rdb)$/u.test(lower))
    return 'filter-or-service-registry';
  if (lower.startsWith('include/')) return 'development-header';
  if (lower.endsWith('.env') || lower.endsWith('.list'))
    return 'build-metadata';
  return 'runtime-resource';
}

async function sha256File(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

function contentUuid(sha256) {
  const characters = sha256.slice(0, 32).split('');
  characters[12] = '5';
  characters[16] = ['8', '9', 'a', 'b'][
    Number.parseInt(characters[16], 16) % 4
  ];
  const value = characters.join('');
  return [
    value.slice(0, 8),
    value.slice(8, 12),
    value.slice(12, 16),
    value.slice(16, 20),
    value.slice(20),
  ].join('-');
}

function timestampFromEnvironment() {
  const epoch = process.env.SOURCE_DATE_EPOCH;
  if (epoch === undefined) return new Date().toISOString();
  if (!/^\d+$/u.test(epoch))
    throw new Error('SOURCE_DATE_EPOCH must contain whole Unix seconds');
  return new Date(Number(epoch) * 1_000).toISOString();
}

export async function createRuntimeBom({
  runtimeDirectory,
  platform,
  timestamp,
}) {
  if (!isAbsolute(runtimeDirectory))
    throw new Error('runtime directory must be absolute');
  if (platform !== 'ios' && platform !== 'android')
    throw new Error('platform must be ios or android');
  const runtimeRoot = realpathSync(runtimeDirectory);
  if (!statSync(runtimeRoot).isDirectory())
    throw new Error('runtime path must be a directory');
  const metadataPath = join(runtimeRoot, 'engine-metadata.env');
  assertRegularFile(metadataPath, 'engine metadata');
  for (const notice of REQUIRED_NOTICES)
    assertRegularFile(join(runtimeRoot, notice), notice);

  const enginePin = readEnvironmentFile(
    join(projectRoot, 'third_party', 'libreoffice', 'revision.env')
  );
  const metadata = readEnvironmentFile(metadataPath);
  assertPinnedMetadata(metadata, enginePin);
  const validation =
    platform === 'ios'
      ? validateIosRuntime(runtimeRoot, metadata)
      : validateAndroidRuntime(runtimeRoot, metadata);
  if (platform === 'android') {
    for (const abi of validation.abis) {
      await verifySourceLinkBom({
        abi,
        abiMetadataPath: join(runtimeRoot, 'abis', `${abi}.env`),
        engineMetadataPath: metadataPath,
        nativeDirectory: join(runtimeRoot, 'jniLibs', abi),
        platform,
        runtimeDirectory: runtimeRoot,
        sbomPath: join(runtimeRoot, 'source-link', `${abi}.cdx.json`),
      });
    }
  } else {
    await verifySourceLinkBom({
      engineMetadataPath: metadataPath,
      platform,
      runtimeDirectory: runtimeRoot,
      sbomPath: join(runtimeRoot, 'source-link', 'ios-arm64.cdx.json'),
    });
  }
  const paths = walkRegularFiles(runtimeRoot);
  const aggregate = createHash('sha256');
  const fileComponents = [];
  const categoryCounts = {};
  for (const absolutePath of paths) {
    const relativePath = containedRelativePath(runtimeRoot, absolutePath);
    const size = statSync(absolutePath).size;
    const digest = await sha256File(absolutePath);
    const category = classifyFile(relativePath, validation.nativeArtifacts);
    categoryCounts[category] = (categoryCounts[category] ?? 0) + 1;
    aggregate
      .update(relativePath)
      .update('\0')
      .update(String(size))
      .update('\0')
      .update(digest)
      .update('\n');
    fileComponents.push({
      'type': 'file',
      'bom-ref': `runtime-file:${validation.platformIdentity}:${encodeURIComponent(relativePath)}`,
      'name': relativePath,
      'hashes': [{ alg: 'SHA-256', content: digest }],
      'properties': [
        { name: 'nitro-file-viewer:runtime-path', value: relativePath },
        { name: 'nitro-file-viewer:artifact-category', value: category },
        { name: 'nitro-file-viewer:size-bytes', value: String(size) },
      ],
    });
  }
  const treeDigest = aggregate.digest('hex');
  const rootRef = `runtime:libreoffice:${validation.platformIdentity}:${metadata.ENGINE_REVISION}:${treeDigest}`;
  const packageManifest = JSON.parse(
    readFileSync(join(projectRoot, 'package.json'), 'utf8')
  );
  const summary = Object.entries(categoryCounts)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([category, count]) => `${category}=${count}`)
    .join(',');
  return {
    bom: {
      $schema: 'http://cyclonedx.org/schema/bom-1.6.schema.json',
      bomFormat: 'CycloneDX',
      specVersion: '1.6',
      serialNumber: `urn:uuid:${contentUuid(treeDigest)}`,
      version: 1,
      metadata: {
        timestamp,
        tools: {
          components: [
            {
              type: 'application',
              name: 'react-native-nitro-file-viewer-runtime-sbom-generator',
              version: packageManifest.version,
            },
          ],
        },
        component: {
          'type': 'framework',
          'bom-ref': rootRef,
          'group': 'CollaboraOnline',
          'name': 'LibreOffice-mobile-runtime',
          'version': metadata.ENGINE_REVISION,
          'hashes': [{ alg: 'SHA-256', content: treeDigest }],
          'licenses': [{ license: { id: 'MPL-2.0' } }],
          'externalReferences': [
            {
              type: 'vcs',
              url: `${metadata.ENGINE_REPOSITORY}#${metadata.ENGINE_REVISION}`,
            },
          ],
          'properties': [
            {
              name: 'nitro-file-viewer:platform',
              value: validation.platformIdentity,
            },
            ...(validation.platformProperties ?? []),
            {
              name: 'nitro-file-viewer:security-patch-sha256',
              value: metadata.SECURITY_PATCH_SHA256,
            },
            ...(platform === 'ios'
              ? [
                  {
                    name: 'nitro-file-viewer:ios-compatibility-patch-sha256',
                    value: metadata.IOS_COMPAT_PATCH_SHA256,
                  },
                ]
              : []),
            {
              name: 'nitro-file-viewer:curl-version',
              value: metadata.CURL_VERSION,
            },
            {
              name: 'nitro-file-viewer:runtime-tree-sha256',
              value: treeDigest,
            },
            {
              name: 'nitro-file-viewer:runtime-tree-digest-algorithm',
              value: 'SHA-256(path\\0size\\0file-sha256\\n)',
            },
            {
              name: 'nitro-file-viewer:file-inventory-completeness',
              value: 'complete',
            },
            {
              name: 'nitro-file-viewer:source-transitive-dependency-graph',
              value: 'not-established-by-binary-inventory',
            },
            {
              name: 'nitro-file-viewer:artifact-category-counts',
              value: summary,
            },
          ],
        },
      },
      components: fileComponents,
      dependencies: [
        {
          ref: rootRef,
          dependsOn: fileComponents.map((component) => component['bom-ref']),
        },
        ...fileComponents.map((component) => ({
          ref: component['bom-ref'],
          dependsOn: [],
        })),
      ],
    },
    fileCount: fileComponents.length,
    platformIdentity: validation.platformIdentity,
    treeDigest,
  };
}

function parseArguments(arguments_) {
  const values = {};
  for (let index = 0; index < arguments_.length; index += 2) {
    const key = arguments_[index];
    const value = arguments_[index + 1];
    if (!['--runtime', '--platform', '--output'].includes(key) || !value) {
      throw new Error(
        'usage: generate-runtime-sbom.mjs --runtime <absolute-dir> --platform <ios|android> --output <path>'
      );
    }
    if (Object.hasOwn(values, key))
      throw new Error(`duplicate argument: ${key}`);
    values[key] = value;
  }
  if (!values['--runtime'] || !values['--platform'] || !values['--output']) {
    throw new Error(
      'usage: generate-runtime-sbom.mjs --runtime <absolute-dir> --platform <ios|android> --output <path>'
    );
  }
  const runtimeDirectory = resolve(values['--runtime']);
  if (!isAbsolute(values['--runtime']))
    throw new Error('runtime directory must be absolute');
  const output = resolve(values['--output']);
  const outputRelative = relative(runtimeDirectory, output);
  if (
    !outputRelative ||
    (!outputRelative.startsWith(`..${sep}`) && outputRelative !== '..')
  ) {
    throw new Error(
      'SBOM output must be outside the runtime being inventoried'
    );
  }
  return { output, platform: values['--platform'], runtimeDirectory };
}

async function generate() {
  const { output, platform, runtimeDirectory } = parseArguments(
    process.argv.slice(2)
  );
  const result = await createRuntimeBom({
    platform,
    runtimeDirectory,
    timestamp: timestampFromEnvironment(),
  });
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, `${JSON.stringify(result.bom, null, 2)}\n`, {
    flag: 'w',
  });
  process.stdout.write(
    `CycloneDX runtime SBOM written to ${output}\n` +
      `Platform: ${result.platformIdentity}\nFiles: ${result.fileCount}\nRuntime tree SHA-256: ${result.treeDigest}\n`
  );
}

if (resolve(process.argv[1] ?? '') === scriptPath) {
  generate().catch((error) => {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`
    );
    process.exitCode = 1;
  });
}
