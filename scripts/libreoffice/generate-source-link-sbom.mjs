#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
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
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  validateAndroidNdkMetadata,
  validateAndroidPackagingMetadata,
} from './verify-source-link-sbom.mjs';

const scriptPath = fileURLToPath(import.meta.url);
const projectRoot = dirname(dirname(dirname(scriptPath)));
const IOS_EXCLUDED_FREEBL_FACADE = '/nss/nss/lib/freebl/out/libfreebl.a';
// assemble-ios-runtime.sh also leaves out CppUnit (LGPL-2.1), the engine's
// unit-test framework, which no runtime member references.
const IOS_EXCLUDED_CPPUNIT_ARCHIVE = 'libcppunit.a';
const ANDROID_NSS_LIBRARIES = new Set([
  'libfreebl3.so',
  'libnspr4.so',
  'libnss3.so',
  'libnssckbi.so',
  'libnssdbm3.so',
  'libnssutil3.so',
  'libplc4.so',
  'libplds4.so',
  'libsmime3.so',
  'libsoftokn3.so',
  'libsqlite3.so',
  'libssl3.so',
]);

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

function normalizedRelativePath(root, path) {
  const result = relative(root, path);
  if (
    !result ||
    result === '..' ||
    result.startsWith(`..${sep}`) ||
    isAbsolute(result)
  ) {
    throw new Error(`path escapes or aliases the engine root: ${path}`);
  }
  return result.split(sep).join('/');
}

function timestampFromEnvironment() {
  const epoch = process.env.SOURCE_DATE_EPOCH;
  if (epoch === undefined) return new Date().toISOString();
  if (!/^\d+$/u.test(epoch))
    throw new Error('SOURCE_DATE_EPOCH must contain whole Unix seconds');
  return new Date(Number(epoch) * 1_000).toISOString();
}

function walkRegularFiles(root) {
  const files = [];
  function visit(directory) {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort(
      (left, right) => left.name.localeCompare(right.name)
    )) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile()) files.push(path);
    }
  }
  visit(root);
  return files;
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

function sourceArchiveVersion(sourceName, archiveName) {
  const stem = archiveName
    .replace(/(?:\.tar\.(?:gz|bz2|xz)|\.tgz|\.zip)$/iu, '')
    .replace(/^[a-f0-9]{32}-/iu, '');
  if (sourceName === 'boost') {
    return (
      stem.match(/boost_(\d+(?:_\d+)+)/iu)?.[1].replaceAll('_', '.') ?? stem
    );
  }
  if (sourceName === 'argon2') return stem.match(/(\d{8})$/u)?.[1] ?? stem;
  if (sourceName === 'font_caladea' || sourceName === 'font_carlito') {
    return stem.match(/(\d{8})$/u)?.[1] ?? stem;
  }
  if (sourceName === 'font_gentium') {
    const compact = stem.match(/_(\d{4})$/u)?.[1];
    return compact ? `${compact[0]}.${compact.slice(1)}` : stem;
  }
  if (sourceName === 'icu') {
    return (
      stem.match(/icu4c[-_](\d+(?:[._]\d+)+)/iu)?.[1].replaceAll('_', '.') ??
      stem
    );
  }
  if (sourceName === 'nss') return stem.match(/^nss-([0-9.]+)/iu)?.[1] ?? stem;
  if (sourceName === 'pdfium')
    return stem.match(/^pdfium-(\d+)$/iu)?.[1] ?? stem;
  const version =
    stem.match(/(\d+(?:\.\d+)+(?:[-+][0-9A-Za-z.-]+)?)/u)?.[1] ?? stem;
  return version.replace(/-(?:all|sources)$/iu, '');
}

async function collectObservedSources(engineRoot) {
  const unpackedRoot = join(engineRoot, 'workdir', 'UnpackedTarball');
  if (!statSync(unpackedRoot, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(
      `missing LibreOffice unpacked-source records: ${unpackedRoot}`
    );
  }
  const names = readdirSync(unpackedRoot)
    .filter((name) => name.endsWith('.version'))
    .map((name) => name.slice(0, -'.version'.length))
    .sort((left, right) => left.localeCompare(right));
  if (names.length === 0)
    throw new Error(
      'LibreOffice build has no observed third-party source records'
    );

  const sources = [];
  for (const name of names) {
    const versionPath = join(unpackedRoot, `${name}.version`);
    const donePath = join(unpackedRoot, `${name}.done`);
    assertRegularFile(versionPath, `${name} source-version record`);
    if (!lstatSync(donePath, { throwIfNoEntry: false })?.isFile()) {
      throw new Error(
        `missing completed-build record for ${name}: ${donePath}`
      );
    }
    const archivePath = readFileSync(versionPath, 'utf8').trim();
    if (!isAbsolute(archivePath))
      throw new Error(`source archive path is not absolute for ${name}`);
    const canonicalArchive = realpathSync(archivePath);
    assertRegularFile(canonicalArchive, `${name} source archive`);
    sources.push({
      archiveName: basename(canonicalArchive),
      archiveSha256: await sha256File(canonicalArchive),
      name,
      version: sourceArchiveVersion(name, basename(canonicalArchive)),
    });
  }
  return sources;
}

function quotedMacroVersion(path, macro) {
  assertRegularFile(path, `${macro} version header`);
  const expression = new RegExp(
    `^#define[\\t ]+${macro}[\\t ]+"([^"]+)"`,
    'mu'
  );
  const version = readFileSync(path, 'utf8').match(expression)?.[1];
  if (!version) throw new Error(`cannot read ${macro} from ${path}`);
  return version;
}

function collectBundledSourceComponents(engineRoot, observedSources) {
  const nssSource = observedSources.find((source) => source.name === 'nss');
  if (!nssSource) return [];
  const nssRoot = join(engineRoot, 'workdir', 'UnpackedTarball', 'nss');
  return [
    {
      ...nssSource,
      name: 'nspr',
      version: quotedMacroVersion(
        join(nssRoot, 'nspr', 'pr', 'include', 'prinit.h'),
        'PR_VERSION'
      ),
      bundledWith: 'nss',
    },
    {
      ...nssSource,
      name: 'sqlite',
      version: quotedMacroVersion(
        join(nssRoot, 'nss', 'lib', 'sqlite', 'sqlite3.h'),
        'SQLITE_VERSION'
      ),
      bundledWith: 'nss',
    },
  ];
}

function libreOfficeCoreVersion(engineRoot) {
  const header = join(engineRoot, 'config_host', 'config_version.h');
  assertRegularFile(header, 'LibreOffice core version header');
  const contents = readFileSync(header, 'utf8');
  const parts = ['MAJOR', 'MINOR', 'MICRO', 'PATCH'].map((part) => {
    const value = contents.match(
      new RegExp(`^#define[\\t ]+LIBO_VERSION_${part}[\\t ]+(\\d+)$`, 'mu')
    )?.[1];
    if (value === undefined)
      throw new Error(`cannot read LIBO_VERSION_${part} from ${header}`);
    return String(Number(value));
  });
  return parts.join('.');
}

function objectManifestCandidates(engineRoot, linkPath) {
  const normalized = normalizedRelativePath(engineRoot, linkPath);
  const candidates = [`${linkPath}.objectlist`];
  if (normalized.startsWith('instdir/')) {
    candidates.push(
      join(
        engineRoot,
        'workdir',
        'LinkTarget',
        'Library',
        `${basename(linkPath)}.objectlist`
      )
    );
  }
  return candidates;
}

function readObjectManifestEntries(engineRoot, linkPath) {
  const entries = [];
  for (const objectListPath of objectManifestCandidates(engineRoot, linkPath)) {
    if (!lstatSync(objectListPath, { throwIfNoEntry: false })?.isFile())
      continue;
    entries.push(
      ...readFileSync(objectListPath, 'utf8')
        .trim()
        .split(/\s+/u)
        .filter(Boolean)
    );
  }
  return entries;
}

function readObjectManifestSources(engineRoot, linkPath) {
  const sources = new Set();
  const entries = readObjectManifestEntries(engineRoot, linkPath);
  let hasCoreObjects = false;
  for (const entry of entries) {
    const match = entry.match(/\/UnpackedTarball\/([^/\s]+)\//u);
    if (match) sources.add(match[1]);
    else hasCoreObjects = true;
  }
  return {
    hasCoreObjects,
    sources: [...sources].sort((left, right) => left.localeCompare(right)),
  };
}

export function readObjectDependencySources(engineRoot, linkPath) {
  const sources = new Set();
  const workRoot = join(engineRoot, 'workdir');
  for (const objectPath of readObjectManifestEntries(engineRoot, linkPath)) {
    const workMarker = `${sep}workdir${sep}`;
    const markerIndex = objectPath.lastIndexOf(workMarker);
    const objectRelative =
      markerIndex >= 0
        ? objectPath.slice(markerIndex + workMarker.length)
        : relative(workRoot, objectPath);
    if (
      !objectRelative ||
      objectRelative === '..' ||
      objectRelative.startsWith(`..${sep}`) ||
      isAbsolute(objectRelative) ||
      objectRelative.split(sep).includes('..') ||
      !objectRelative.endsWith('.o')
    )
      continue;
    const dependencyPath = join(
      workRoot,
      'Dep',
      `${objectRelative.slice(0, -2)}.d`
    );
    if (!lstatSync(dependencyPath, { throwIfNoEntry: false })?.isFile())
      continue;
    for (const match of readFileSync(dependencyPath, 'utf8').matchAll(
      /\/UnpackedTarball\/([^/\s]+)\//gu
    )) {
      sources.add(match[1]);
    }
  }
  return [...sources].sort((left, right) => left.localeCompare(right));
}

function attributedSources(engineRoot, linkPath) {
  const normalized = normalizedRelativePath(engineRoot, linkPath);
  const sources = new Set();
  const directMatch = normalized.match(/(?:^|\/)UnpackedTarball\/([^/]+)\//u);
  if (
    directMatch?.[1] === 'nss' &&
    /^(?:lib)?(?:nspr4|plc4|plds4)\.a$/u.test(basename(linkPath))
  ) {
    sources.add('nspr');
  } else if (
    directMatch?.[1] === 'nss' &&
    /^(?:lib)?sqlite3\.a$/u.test(basename(linkPath))
  ) {
    sources.add('sqlite');
  } else if (directMatch) sources.add(directMatch[1]);
  const objectManifest = readObjectManifestSources(engineRoot, linkPath);
  for (const source of objectManifest.sources) sources.add(source);
  for (const source of readObjectDependencySources(engineRoot, linkPath))
    sources.add(source);
  if (
    objectManifest.hasCoreObjects ||
    (sources.size === 0 &&
      (normalized.startsWith('instdir/') ||
        normalized.startsWith('workdir/LinkTarget/')))
  ) {
    sources.add('collabora-online');
  }
  if (sources.size === 0)
    throw new Error(`cannot attribute link input to source: ${normalized}`);
  return [...sources].sort((left, right) => left.localeCompare(right));
}

/*
 * LibreOffice records its final mobile link inputs through lo-all-static-libs.
 * config_host.mk contains gbuild variables in several exported library flags,
 * so supply the two work directories and a literal gb_SPACE when evaluating it
 * outside the original parent make process.
 */
function resolveAndroidLinkInputs(engineRoot) {
  let output;
  try {
    output = execFileSync(
      'make',
      [
        '-s',
        '-f',
        'config_host.mk',
        'gb_Side=host',
        'gb_SPACE= ',
        `gb_StaticLibrary_WORKDIR=${join(engineRoot, 'workdir', 'LinkTarget', 'StaticLibrary')}`,
        `gb_UnpackedTarball_workdir=${join(engineRoot, 'workdir', 'UnpackedTarball')}`,
        '--eval=print:; @bin/lo-all-static-libs',
        'print',
      ],
      {
        cwd: engineRoot,
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );
  } catch (error) {
    const message =
      error?.stderr?.toString().trim() || error?.message || String(error);
    throw new Error(
      `failed to evaluate LibreOffice Android link inputs: ${message}`
    );
  }
  const paths = output
    .trim()
    .split(/\s+/u)
    .filter(Boolean)
    .map((path) => realpathSync(path));
  if (paths.length === 0)
    throw new Error('LibreOffice Android link-input list is empty');
  return paths;
}

/*
 * iOS assembly preserves the exact upstream link order before stripping and
 * renaming each archive. The one excluded facade is intentionally rejected by
 * assemble-ios-runtime.sh in favour of NSS's directly linked implementation,
 * and CppUnit is left out as it is there.
 */
function resolveIosLinkInputs(engineRoot) {
  const listPath = join(
    engineRoot,
    'workdir',
    'CustomTarget',
    'ios',
    'ios-all-static-libs.list'
  );
  assertRegularFile(listPath, 'iOS static-link input list');
  const paths = readFileSync(listPath, 'utf8')
    .split(/\r?\n/u)
    .filter(Boolean)
    .filter((path) => !path.endsWith(IOS_EXCLUDED_FREEBL_FACADE))
    .filter((path) => basename(path) !== IOS_EXCLUDED_CPPUNIT_ARCHIVE)
    .map((path) => realpathSync(path));
  if (paths.length === 0)
    throw new Error('LibreOffice iOS link-input list is empty');
  return paths;
}

function iosRuntimeLibraryPaths(runtimeRoot, linkInputPaths) {
  const listPath = join(runtimeRoot, 'ios-all-static-libs.list');
  assertRegularFile(listPath, 'assembled iOS static-library list');
  const paths = readFileSync(listPath, 'utf8')
    .split(/\r?\n/u)
    .filter(Boolean)
    .map((path) => {
      if (isAbsolute(path)) {
        throw new Error(
          `assembled iOS static-library list contains an absolute path: ${path}`
        );
      }
      const resolved = realpathSync(join(runtimeRoot, path));
      normalizedRelativePath(runtimeRoot, resolved);
      return resolved;
    });
  if (paths.length !== linkInputPaths.length) {
    throw new Error(
      'assembled iOS library count does not match the source link-input list'
    );
  }
  return paths;
}

async function createLinkComponents({
  engineRoot,
  platform,
  runtimeRoot,
  linkInputPaths,
  sourceNames,
}) {
  const runtimePaths =
    platform === 'ios'
      ? iosRuntimeLibraryPaths(runtimeRoot, linkInputPaths)
      : undefined;
  const linkComponents = [];
  const linkedSourceNames = new Set();
  for (const [index, linkPath] of linkInputPaths.entries()) {
    assertRegularFile(linkPath, 'native link input');
    const sourceAttributions = attributedSources(engineRoot, linkPath);
    for (const sourceName of sourceAttributions) {
      if (!sourceNames.has(sourceName)) {
        throw new Error(
          `link input attributes unknown source component ${sourceName}`
        );
      }
      linkedSourceNames.add(sourceName);
    }
    const normalizedPath = normalizedRelativePath(engineRoot, linkPath);
    const inputSha256 = await sha256File(linkPath);
    const runtimePath = runtimePaths?.[index];
    const runtimeSha256 = runtimePath
      ? await sha256File(runtimePath)
      : undefined;
    linkComponents.push({
      'type': 'file',
      'bom-ref': `link-input:${platform}:${index + 1}:${inputSha256}`,
      'name': normalizedPath,
      'hashes': [{ alg: 'SHA-256', content: inputSha256 }],
      'properties': [
        { name: 'nitro-file-viewer:link-order', value: String(index + 1) },
        {
          name: 'nitro-file-viewer:source-components',
          value: sourceAttributions.join(','),
        },
        ...(runtimePath
          ? [
              {
                name: 'nitro-file-viewer:assembled-runtime-path',
                value: normalizedRelativePath(runtimeRoot, runtimePath),
              },
              {
                name: 'nitro-file-viewer:assembled-runtime-sha256',
                value: runtimeSha256,
              },
            ]
          : []),
      ],
      sourceAttributions,
    });
  }
  return { linkComponents, linkedSourceNames };
}

async function collectAndroidRuntimeFiles(runtimeRoot, abi, sourceNames) {
  const directory = join(runtimeRoot, 'jniLibs', abi);
  if (!statSync(directory, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`missing assembled Android JNI directory for ${abi}`);
  }
  const entries = readdirSync(directory, { withFileTypes: true }).sort(
    (left, right) => left.name.localeCompare(right.name)
  );
  if (
    entries.length === 0 ||
    entries.some((entry) => !entry.isFile() || !entry.name.endsWith('.so'))
  ) {
    throw new Error(
      `Android JNI directory contains an unsupported entry for ${abi}`
    );
  }
  if (!entries.some((entry) => entry.name === 'liblo-native-code.so')) {
    throw new Error(
      `Android JNI directory is missing liblo-native-code.so for ${abi}`
    );
  }

  const runtimeFiles = [];
  const linkedSourceNames = new Set();
  const aggregate = createHash('sha256');
  for (const entry of entries) {
    const path = join(directory, entry.name);
    const digest = await sha256File(path);
    const relativePath = normalizedRelativePath(runtimeRoot, path);
    let sourceAttributions;
    if (entry.name === 'liblo-native-code.so')
      sourceAttributions = ['collabora-online'];
    else if (/^lib(?:nspr4|plc4|plds4)\.so$/u.test(entry.name))
      sourceAttributions = ['nspr'];
    else if (entry.name === 'libsqlite3.so') sourceAttributions = ['sqlite'];
    else if (ANDROID_NSS_LIBRARIES.has(entry.name))
      sourceAttributions = ['nss'];
    else if (entry.name === 'libc++_shared.so')
      sourceAttributions = ['android-ndk'];
    else
      throw new Error(
        `cannot attribute assembled Android native library ${entry.name}`
      );
    for (const sourceName of sourceAttributions) {
      if (!sourceNames.has(sourceName)) {
        throw new Error(
          `Android runtime library attributes unknown source component ${sourceName}`
        );
      }
      linkedSourceNames.add(sourceName);
    }
    aggregate
      .update(relativePath)
      .update('\0')
      .update(String(statSync(path).size))
      .update('\0')
      .update(digest)
      .update('\n');
    runtimeFiles.push({
      'type': 'file',
      'bom-ref': `runtime-native-file:android-${abi}:${encodeURIComponent(relativePath)}:${digest}`,
      'name': relativePath,
      'hashes': [{ alg: 'SHA-256', content: digest }],
      'properties': [
        {
          name: 'nitro-file-viewer:source-components',
          value: sourceAttributions.join(','),
        },
        {
          name: 'nitro-file-viewer:size-bytes',
          value: String(statSync(path).size),
        },
      ],
      sourceAttributions,
    });
  }
  return {
    linkedSourceNames,
    runtimeFiles,
    runtimeTreeSha256: aggregate.digest('hex'),
  };
}

async function collectFontResources(engineRoot, runtimeRoot, sourceNames) {
  const sourceByDigest = new Map();
  for (const sourceName of [...sourceNames]
    .filter((name) => name.startsWith('font_'))
    .sort()) {
    const sourceRoot = join(
      engineRoot,
      'workdir',
      'UnpackedTarball',
      sourceName
    );
    if (!statSync(sourceRoot, { throwIfNoEntry: false })?.isDirectory())
      continue;
    for (const path of walkRegularFiles(sourceRoot).filter((candidate) =>
      /\.(?:otf|ttf)$/iu.test(candidate)
    )) {
      const digest = await sha256File(path);
      const names = sourceByDigest.get(digest) ?? new Set();
      names.add(sourceName);
      sourceByDigest.set(digest, names);
    }
  }

  const runtimeFonts = walkRegularFiles(runtimeRoot).filter((path) =>
    /\.(?:otf|ttf)$/iu.test(path)
  );
  const components = [];
  const distributedSourceNames = new Set();
  for (const path of runtimeFonts) {
    const digest = await sha256File(path);
    let sourceAttributions = [...(sourceByDigest.get(digest) ?? [])].sort(
      (left, right) => left.localeCompare(right)
    );
    if (sourceAttributions.length === 0 && basename(path) === 'opens___.ttf') {
      const openSymbolRoot = join(
        engineRoot,
        'extras',
        'source',
        'truetype',
        'symbol'
      );
      assertRegularFile(
        join(openSymbolRoot, 'OpenSymbol.sfd'),
        'OpenSymbol source font'
      );
      assertRegularFile(
        join(openSymbolRoot, 'README'),
        'OpenSymbol generation instructions'
      );
      sourceAttributions = ['collabora-online'];
    }
    if (sourceAttributions.length === 0) {
      throw new Error(
        `cannot attribute packaged font to an observed source archive: ${path}`
      );
    }
    for (const sourceName of sourceAttributions)
      distributedSourceNames.add(sourceName);
    const relativePath = normalizedRelativePath(runtimeRoot, path);
    components.push({
      'type': 'file',
      'bom-ref': `runtime-font:${encodeURIComponent(relativePath)}:${digest}`,
      'name': relativePath,
      'hashes': [{ alg: 'SHA-256', content: digest }],
      'properties': [
        {
          name: 'nitro-file-viewer:source-components',
          value: sourceAttributions.join(','),
        },
        {
          name: 'nitro-file-viewer:size-bytes',
          value: String(statSync(path).size),
        },
      ],
      sourceAttributions,
    });
  }
  return { components, distributedSourceNames };
}

export async function createSourceLinkBom({
  abi,
  engineDirectory,
  linkInputPaths: suppliedLinkInputPaths,
  platform,
  runtimeDirectory,
  timestamp,
}) {
  if (!isAbsolute(engineDirectory) || !isAbsolute(runtimeDirectory)) {
    throw new Error('engine and runtime directories must be absolute');
  }
  if (platform !== 'android' && platform !== 'ios')
    throw new Error('platform must be android or ios');
  if (
    platform === 'android' &&
    !/^(?:arm64-v8a|armeabi-v7a|x86|x86_64)$/u.test(abi ?? '')
  ) {
    throw new Error('Android source-link SBOM requires a supported ABI');
  }
  if (platform === 'ios' && abi !== undefined)
    throw new Error('iOS source-link SBOM does not accept an ABI');

  const engineRoot = realpathSync(engineDirectory);
  const runtimeRoot = realpathSync(runtimeDirectory);
  const enginePin = readEnvironmentFile(
    join(projectRoot, 'third_party', 'libreoffice', 'revision.env')
  );
  const runtimeMetadata = readEnvironmentFile(
    join(runtimeRoot, 'engine-metadata.env')
  );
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
  if (
    platform === 'android' &&
    runtimeMetadata.ANDROID_COMPAT_PATCH_SHA256 !==
      enginePin.ANDROID_COMPAT_PATCH_SHA256
  ) {
    throw new Error(
      'assembled Android runtime compatibility patch does not match revision.env'
    );
  }
  if (
    platform === 'ios' &&
    runtimeMetadata.IOS_COMPAT_PATCH_SHA256 !==
      enginePin.IOS_COMPAT_PATCH_SHA256
  ) {
    throw new Error(
      'assembled iOS runtime compatibility patch does not match revision.env'
    );
  }
  const androidPackagingMetadata =
    platform === 'android'
      ? validateAndroidPackagingMetadata(runtimeMetadata)
      : undefined;

  const androidAbiMetadata =
    platform === 'android'
      ? readEnvironmentFile(join(runtimeRoot, 'abis', `${abi}.env`))
      : undefined;
  if (platform === 'android') {
    if (androidAbiMetadata.ANDROID_ABI !== abi) {
      throw new Error(
        `assembled Android runtime has invalid ABI or NDK provenance for ${abi}`
      );
    }
    validateAndroidNdkMetadata(androidAbiMetadata);
    if (
      androidAbiMetadata.ANDROID_PACKAGING_PATCH_SET_SHA256 !==
        runtimeMetadata.ANDROID_PACKAGING_PATCH_SET_SHA256 ||
      androidAbiMetadata.ANDROID_PACKAGING_NDK_REVISION !==
        runtimeMetadata.ANDROID_PACKAGING_NDK_REVISION
    ) {
      throw new Error(
        `assembled Android packaging metadata is inconsistent for ${abi}`
      );
    }
  }

  const observedSources = await collectObservedSources(engineRoot);
  const coreVersion = libreOfficeCoreVersion(engineRoot);
  const bundledSources = collectBundledSourceComponents(
    engineRoot,
    observedSources
  );
  const componentSources = [...observedSources, ...bundledSources];
  const curlSources = componentSources.filter(
    (source) => source.name === 'curl'
  );
  if (
    platform === 'ios' &&
    (curlSources.length !== 1 ||
      curlSources[0].version !== enginePin.CURL_VERSION)
  ) {
    throw new Error(
      `observed curl source does not match pinned ${enginePin.CURL_VERSION}`
    );
  }
  if (platform === 'android' && curlSources.length !== 0) {
    throw new Error('Android no-curl build unexpectedly observed curl source');
  }
  const sourceNames = new Set([
    'collabora-online',
    ...(platform === 'android' ? ['android-ndk'] : []),
    ...componentSources.map((source) => source.name),
  ]);
  const linkInputPaths =
    suppliedLinkInputPaths?.map((path) => realpathSync(path)) ??
    (platform === 'android'
      ? resolveAndroidLinkInputs(engineRoot)
      : resolveIosLinkInputs(engineRoot));
  const linkResult = await createLinkComponents({
    engineRoot,
    linkInputPaths,
    platform,
    runtimeRoot,
    sourceNames,
  });
  const linkComponents = linkResult.linkComponents;
  const linkedSourceNames = new Set(linkResult.linkedSourceNames);

  const binaryPath =
    platform === 'android'
      ? join(runtimeRoot, 'jniLibs', abi, 'liblo-native-code.so')
      : undefined;
  if (binaryPath)
    assertRegularFile(binaryPath, `assembled Android ${abi} native library`);
  const binarySha256 = binaryPath
    ? await sha256File(binaryPath)
    : createHash('sha256')
        .update(
          linkComponents
            .map(
              (component) =>
                component.properties.find(
                  (property) =>
                    property.name ===
                    'nitro-file-viewer:assembled-runtime-sha256'
                )?.value
            )
            .join('\n')
        )
        .digest('hex');
  const androidRuntime =
    platform === 'android'
      ? await collectAndroidRuntimeFiles(runtimeRoot, abi, sourceNames)
      : undefined;
  for (const sourceName of androidRuntime?.linkedSourceNames ?? [])
    linkedSourceNames.add(sourceName);
  const fontResources = await collectFontResources(
    engineRoot,
    runtimeRoot,
    sourceNames
  );
  const runtimeTreeSha256 = androidRuntime?.runtimeTreeSha256 ?? binarySha256;
  const platformIdentity =
    platform === 'android' ? `android-${abi}` : 'ios-arm64';
  const rootRef = `runtime-source-link:${platformIdentity}:${enginePin.ENGINE_REVISION}:${runtimeTreeSha256}`;
  const coreRef = `source:collabora-online:${enginePin.ENGINE_REVISION}`;
  const sourceComponents = [
    {
      'type': 'framework',
      'bom-ref': coreRef,
      'group': 'CollaboraOnline',
      'name': 'collabora-online',
      'version': coreVersion,
      'licenses': [{ license: { id: 'MPL-2.0' } }],
      'externalReferences': [
        {
          type: 'vcs',
          url: `${enginePin.ENGINE_REPOSITORY}#${enginePin.ENGINE_REVISION}`,
        },
      ],
      'properties': [
        {
          name: 'nitro-file-viewer:link-status',
          value: linkedSourceNames.has('collabora-online')
            ? 'linked'
            : 'not-linked',
        },
        {
          name: 'nitro-file-viewer:security-patch-sha256',
          value: enginePin.SECURITY_PATCH_SHA256,
        },
        {
          name: 'nitro-file-viewer:curl-version',
          value: enginePin.CURL_VERSION,
        },
        ...(platform === 'android'
          ? [
              {
                name: 'nitro-file-viewer:android-compat-patch-sha256',
                value: enginePin.ANDROID_COMPAT_PATCH_SHA256,
              },
            ]
          : [
              {
                name: 'nitro-file-viewer:ios-compatibility-patch-sha256',
                value: enginePin.IOS_COMPAT_PATCH_SHA256,
              },
            ]),
      ],
    },
    ...(platform === 'android'
      ? [
          {
            'type': 'library',
            'bom-ref': `source:android-ndk:${androidAbiMetadata.ANDROID_NDK_REVISION}:${androidAbiMetadata.ANDROID_NDK_ARCHIVE_SHA256}`,
            'name': 'android-ndk',
            'version': androidAbiMetadata.ANDROID_NDK_REVISION,
            'hashes': [
              {
                alg: 'SHA-1',
                content: androidAbiMetadata.ANDROID_NDK_ARCHIVE_SHA1,
              },
              {
                alg: 'SHA-256',
                content: androidAbiMetadata.ANDROID_NDK_ARCHIVE_SHA256,
              },
            ],
            'externalReferences': [
              {
                type: 'distribution',
                url: androidAbiMetadata.ANDROID_NDK_ARCHIVE_URL,
              },
            ],
            'properties': [
              {
                name: 'nitro-file-viewer:link-status',
                value: linkedSourceNames.has('android-ndk')
                  ? 'linked'
                  : 'not-linked',
              },
              {
                name: 'nitro-file-viewer:source-archive',
                value: androidAbiMetadata.ANDROID_NDK_ARCHIVE_NAME,
              },
              {
                name: 'nitro-file-viewer:size-bytes',
                value: androidAbiMetadata.ANDROID_NDK_ARCHIVE_BYTES,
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
        ]
      : []),
    ...componentSources.map((source) => ({
      'type': 'library',
      'bom-ref': `source-archive:${source.name}:${source.archiveSha256}`,
      'name': source.name,
      'version': source.version,
      'hashes': [{ alg: 'SHA-256', content: source.archiveSha256 }],
      'properties': [
        { name: 'nitro-file-viewer:source-archive', value: source.archiveName },
        {
          name: 'nitro-file-viewer:build-observation',
          value: source.bundledWith
            ? `bundled-with:${source.bundledWith}`
            : 'completed-unpacked-source',
        },
        {
          name: 'nitro-file-viewer:link-status',
          value: linkedSourceNames.has(source.name) ? 'linked' : 'not-linked',
        },
        {
          name: 'nitro-file-viewer:distribution-status',
          value: linkedSourceNames.has(source.name)
            ? 'linked-code'
            : fontResources.distributedSourceNames.has(source.name)
              ? 'packaged-resource'
              : 'build-only',
        },
      ],
    })),
  ];
  const sourceRefs = new Map(
    sourceComponents.map((component) => [component.name, component['bom-ref']])
  );
  const packageManifest = JSON.parse(
    readFileSync(join(projectRoot, 'package.json'), 'utf8')
  );

  const bom = {
    $schema: 'http://cyclonedx.org/schema/bom-1.6.schema.json',
    bomFormat: 'CycloneDX',
    specVersion: '1.6',
    serialNumber: `urn:uuid:${contentUuid(runtimeTreeSha256)}`,
    version: 1,
    metadata: {
      timestamp,
      tools: {
        components: [
          {
            type: 'application',
            name: 'react-native-nitro-file-viewer-source-link-sbom-generator',
            version: packageManifest.version,
          },
        ],
      },
      component: {
        'type': 'framework',
        'bom-ref': rootRef,
        'group': 'CollaboraOnline',
        'name': 'LibreOffice-mobile-runtime-source-link',
        'version': enginePin.ENGINE_REVISION,
        'hashes': [{ alg: 'SHA-256', content: runtimeTreeSha256 }],
        'properties': [
          { name: 'nitro-file-viewer:platform', value: platformIdentity },
          {
            name: 'nitro-file-viewer:libreoffice-core-version',
            value: coreVersion,
          },
          {
            name: 'nitro-file-viewer:curl-version',
            value: enginePin.CURL_VERSION,
          },
          ...(platform === 'ios'
            ? [
                {
                  name: 'nitro-file-viewer:ios-compatibility-patch-sha256',
                  value: enginePin.IOS_COMPAT_PATCH_SHA256,
                },
              ]
            : []),
          ...(platform === 'android'
            ? [
                {
                  name: 'nitro-file-viewer:android-source-projection-patch-set-sha256',
                  value: androidPackagingMetadata.ANDROID_SOURCE_PROJECTION_PATCH_SET_SHA256,
                },
                {
                  name: 'nitro-file-viewer:android-source-projection-postimages-sha256',
                  value: androidPackagingMetadata.ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256,
                },
                {
                  name: 'nitro-file-viewer:android-packaging-patch-set-sha256',
                  value:
                    androidPackagingMetadata.ANDROID_PACKAGING_PATCH_SET_SHA256,
                },
                {
                  name: 'nitro-file-viewer:android-packaging-ndk-revision',
                  value:
                    androidPackagingMetadata.ANDROID_PACKAGING_NDK_REVISION,
                },
              ]
            : []),
          { name: 'nitro-file-viewer:main-binary-sha256', value: binarySha256 },
          {
            name: 'nitro-file-viewer:native-runtime-tree-sha256',
            value: runtimeTreeSha256,
          },
          {
            name: 'nitro-file-viewer:link-input-count',
            value: String(linkComponents.length),
          },
          {
            name: 'nitro-file-viewer:observed-source-count',
            value: String(observedSources.length),
          },
          {
            name: 'nitro-file-viewer:source-component-count',
            value: String(componentSources.length),
          },
          {
            name: 'nitro-file-viewer:linked-source-count',
            value: String(linkedSourceNames.size),
          },
          {
            name: 'nitro-file-viewer:packaged-resource-source-count',
            value: String(fontResources.distributedSourceNames.size),
          },
          {
            name: 'nitro-file-viewer:packaged-font-count',
            value: String(fontResources.components.length),
          },
          { name: 'nitro-file-viewer:unmapped-link-input-count', value: '0' },
          {
            name: 'nitro-file-viewer:source-observation',
            value: 'exact-build-records-and-source-archive-sha256',
          },
        ],
      },
    },
    components: [
      ...sourceComponents,
      ...linkComponents.map(
        ({ sourceAttributions: _ignored, ...component }) => component
      ),
      ...(androidRuntime?.runtimeFiles.map(
        ({ sourceAttributions: _ignored, ...component }) => component
      ) ?? []),
      ...fontResources.components.map(
        ({ sourceAttributions: _ignored, ...component }) => component
      ),
    ],
    dependencies: [
      {
        ref: rootRef,
        dependsOn: androidRuntime
          ? [
              ...androidRuntime.runtimeFiles.map(
                (component) => component['bom-ref']
              ),
              ...fontResources.components.map(
                (component) => component['bom-ref']
              ),
            ]
          : [
              ...linkComponents.map((component) => component['bom-ref']),
              ...fontResources.components.map(
                (component) => component['bom-ref']
              ),
            ],
      },
      ...linkComponents.map((component) => ({
        ref: component['bom-ref'],
        dependsOn: component.sourceAttributions.map((name) =>
          sourceRefs.get(name)
        ),
      })),
      ...(androidRuntime?.runtimeFiles.map((component) => ({
        ref: component['bom-ref'],
        dependsOn: component.name.endsWith('/liblo-native-code.so')
          ? [
              ...linkComponents.map(
                (linkComponent) => linkComponent['bom-ref']
              ),
              ...androidRuntime.runtimeFiles
                .filter((runtimeComponent) => runtimeComponent !== component)
                .map((runtimeComponent) => runtimeComponent['bom-ref']),
            ]
          : component.sourceAttributions.map((name) => sourceRefs.get(name)),
      })) ?? []),
      ...fontResources.components.map((component) => ({
        ref: component['bom-ref'],
        dependsOn: component.sourceAttributions.map((name) =>
          sourceRefs.get(name)
        ),
      })),
      ...sourceComponents.map((component) => ({
        ref: component['bom-ref'],
        dependsOn: [],
      })),
    ],
  };
  return {
    binarySha256,
    bom,
    linkedSourceCount: linkedSourceNames.size,
    linkInputCount: linkComponents.length,
    observedSourceCount: observedSources.length,
    platformIdentity,
  };
}

function parseArguments(arguments_) {
  const values = {};
  for (let index = 0; index < arguments_.length; index += 2) {
    const key = arguments_[index];
    const value = arguments_[index + 1];
    if (
      !['--abi', '--engine', '--output', '--platform', '--runtime'].includes(
        key
      ) ||
      !value
    ) {
      throw new Error(
        'usage: generate-source-link-sbom.mjs --engine <absolute-dir> --runtime <absolute-dir> --platform <android|ios> [--abi <abi>] --output <path>'
      );
    }
    if (Object.hasOwn(values, key))
      throw new Error(`duplicate argument: ${key}`);
    values[key] = value;
  }
  for (const key of ['--engine', '--output', '--platform', '--runtime']) {
    if (!values[key]) throw new Error(`missing required argument ${key}`);
  }
  if (!isAbsolute(values['--engine']) || !isAbsolute(values['--runtime'])) {
    throw new Error('engine and runtime paths must be absolute');
  }
  return {
    abi: values['--abi'],
    engineDirectory: values['--engine'],
    output: resolve(values['--output']),
    platform: values['--platform'],
    runtimeDirectory: values['--runtime'],
  };
}

async function generate() {
  const values = parseArguments(process.argv.slice(2));
  const result = await createSourceLinkBom({
    ...values,
    timestamp: timestampFromEnvironment(),
  });
  mkdirSync(dirname(values.output), { recursive: true });
  writeFileSync(values.output, `${JSON.stringify(result.bom, null, 2)}\n`, {
    flag: 'w',
  });
  process.stdout.write(
    `CycloneDX source-link SBOM written to ${values.output}\n` +
      `Platform: ${result.platformIdentity}\nLink inputs: ${result.linkInputCount}\n` +
      `Observed sources: ${result.observedSourceCount}\nLinked sources: ${result.linkedSourceCount}\n` +
      `Binary SHA-256: ${result.binarySha256}\n`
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
