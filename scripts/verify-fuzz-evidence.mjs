#!/usr/bin/env node

import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  constants,
  copyFileSync,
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
  extname,
  join,
  relative,
  resolve,
  sep,
} from 'node:path';
import { fileURLToPath } from 'node:url';

import { sealEvidenceTree } from './e2e/seal-evidence-tree.mjs';

const SCRIPT_REPOSITORY_ROOT = resolve(
  fileURLToPath(new URL('..', import.meta.url))
);
const INPUT_LEDGER_NAME = 'input-tree-sha256.txt';
const EVIDENCE_LEDGER_NAME = 'evidence-tree-sha256.txt';
const REQUEST_NAME = 'request.json';
const EXECUTION_NAME = 'execution.json';
const MANIFEST_NAME = 'manifest.json';
const LOG_NAME = 'campaign.log';
const TOOLCHAIN_NAME = 'toolchain.txt';
const SHA256_PATTERN = /^[0-9a-f]{64}$/u;
const SAFE_LABEL_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/u;
const CAMPAIGN_PATTERN = /^[0-9]{8}T[0-9]{6}Z$/u;
const RELEASE_DURATION_SECONDS = 3_600;
const RUNNERS = new Set([
  'android-detector',
  'ios-detector',
  'libreoffice-bridge',
]);
const IOS_SELECTORS = new Map([
  ['pdf', 0],
  ['doc', 1],
  ['docx', 2],
  ['rtf', 3],
  ['odt', 4],
  ['txt', 5],
  ['md', 6],
  ['markdown', 6],
  ['xls', 7],
  ['xlsx', 8],
  ['ods', 9],
  ['csv', 10],
  ['tsv', 11],
  ['ppt', 12],
  ['pptx', 13],
  ['pps', 14],
  ['ppsx', 15],
  ['odp', 16],
]);
const SECURITY_PROFILES = Object.freeze({
  'android-detector': Object.freeze({
    randomSeed: '1313232458',
    maximumInputBytes: 2 * 1024 * 1024,
    perInputTimeoutSeconds: 2,
    maximumPeakRssBytes: 2 * 1024 * 1024 * 1024,
    sourceInvariant: 'byte-for-byte',
    targetTemporaryStorage: 'project-artifacts-workspace',
  }),
  'ios-detector': Object.freeze({
    randomSeed: '4e4656434f56465a',
    maximumInputBytes: 2 * 1024 * 1024,
    perInputTimeoutSeconds: 2,
    maximumPeakRssBytes: 512 * 1024 * 1024,
    sourceInvariant: 'byte-for-byte',
    targetTemporaryStorage: 'project-artifacts-workspace',
  }),
  'libreoffice-bridge': Object.freeze({
    randomSeed: '1313232458',
    maximumInputBytes: 8 * 1024,
    sanitizerRecovery: 'disabled',
    sourceInvariant: 'immutable-input-buffer',
    targetTemporaryStorage: 'project-artifacts-workspace',
  }),
});
const REQUIRED_INPUT_INVENTORIES = Object.freeze({
  'android-detector': Object.freeze({
    production: Object.freeze([
      'android/src/main/java/com/margelo/nitro/nitrofileviewer/FileFormatDetector.kt',
    ]),
    harness: Object.freeze([
      'android/src/test/java/com/margelo/nitro/nitrofileviewer/FileFormatDetectorFuzzer.kt',
    ]),
    tooling: Object.freeze([
      'example/android/gradle/wrapper/gradle-wrapper.jar',
      'example/android/gradle/wrapper/gradle-wrapper.properties',
      'example/android/gradlew',
      'scripts/android/build-detector-fuzz-corpus.mjs',
      'scripts/android/detector-fuzz-build.gradle',
      'scripts/android/detector-fuzz-settings.gradle',
      'scripts/android/run-detector-fuzz.sh',
      'scripts/e2e/seal-evidence-tree.mjs',
      'scripts/verify-fuzz-evidence.mjs',
    ]),
    generated: Object.freeze([
      'nitrogen/generated/android/kotlin/com/margelo/nitro/nitrofileviewer/ResolvedFormat.kt',
      'nitrogen/generated/android/kotlin/com/margelo/nitro/nitrofileviewer/SupportedFormat.kt',
    ]),
    corpusManifest: 'fixtures/office/manifest.json',
  }),
  'ios-detector': Object.freeze({
    production: Object.freeze(['ios/FileFormatDetector.swift']),
    harness: Object.freeze([
      'ios/tests/TestTypes.swift',
      'ios/tests/asan_runtime_probe.c',
      'ios/tests/detector_coverage_fuzz.swift',
      'ios/tests/detector_fuzz_coverage.c',
      'ios/tests/detector_fuzzer.swift',
    ]),
    tooling: Object.freeze([
      'scripts/e2e/seal-evidence-tree.mjs',
      'scripts/run-fuzz-process-with-startup-watchdog.mjs',
      'scripts/run-ios-detector-fuzz.sh',
      'scripts/verify-fuzz-evidence.mjs',
    ]),
    generated: Object.freeze([]),
    corpusManifest: 'fixtures/office/manifest.json',
  }),
  'libreoffice-bridge': Object.freeze({
    production: Object.freeze([
      'cpp/libreoffice/NitroLegacyPptCrypto.cpp',
      'cpp/libreoffice/NitroLegacyPptCrypto.hpp',
      'cpp/libreoffice/NitroLibreOfficeKitBridge.cpp',
      'cpp/libreoffice/NitroLibreOfficeKitBridge.hpp',
      'cpp/libreoffice/NitroLibreOfficeKitParsing.cpp',
      'cpp/libreoffice/NitroLibreOfficeKitParsing.hpp',
    ]),
    harness: Object.freeze([
      'tests/libreoffice_bridge_fuzz_runner.cpp',
      'tests/libreoffice_bridge_fuzzer.cpp',
    ]),
    tooling: Object.freeze([
      'scripts/e2e/seal-evidence-tree.mjs',
      'scripts/run-libreoffice-bridge-fuzz.sh',
      'scripts/verify-fuzz-evidence.mjs',
    ]),
    generated: Object.freeze([]),
    corpusManifest: 'tests/corpora/libreoffice_bridge.manifest.json',
  }),
});
const EXECUTION_PROFILES = Object.freeze({
  'android-detector': Object.freeze({
    launcher: 'java-classpath',
    artifactLabel: 'android-runtime-classpath',
    artifactKind: 'directory',
    entrypoint: 'com.code_intelligence.jazzer.Jazzer',
    classpathOrderPath: 'staged/android-runtime-classpath/classpath-order.txt',
    workingDirectoryPolicy: 'retained-workspace/jazzer-artifacts',
    temporaryDirectoryPolicy: 'retained-workspace/runtime-tmp',
    argumentsProfile: 'android-jazzer-v1',
    arguments: Object.freeze([
      '--target_class=com.margelo.nitro.nitrofileviewer.FileFormatDetectorFuzzer',
      '--instrumentation_includes=com.margelo.nitro.nitrofileviewer.FileFormatDetector*',
      '-runs=<duration-aware-execution-limit>',
      '-seed=1313232458',
      '-max_len=2097152',
      '-timeout=2',
      '-artifact_prefix=<retained-workspace/jazzer-artifacts/>',
      '<optional-max-total-time>',
      '<retained-runtime-corpus>',
    ]),
    environment: Object.freeze({
      'TMPDIR': 'retained-workspace/runtime-tmp',
      'java.io.tmpdir': 'retained-workspace/runtime-tmp',
    }),
  }),
  'ios-detector': Object.freeze({
    launcher: 'node-supervised-native-executable',
    artifactLabel: 'ios-detector-fuzz',
    artifactKind: 'file',
    entrypoint: 'staged/ios-detector-fuzz/detector-coverage-fuzz',
    workingDirectoryPolicy: 'retained-workspace',
    temporaryDirectoryPolicy: 'retained-workspace/runtime-tmp',
    startupWatchdogSeconds: 15,
    startupMarker: 'IOS_FUZZ_RUNTIME_READY=1',
    supervisorPath:
      'inputs/tooling/scripts/run-fuzz-process-with-startup-watchdog.mjs',
    argumentsProfile: 'ios-detector-v1',
    arguments: Object.freeze([
      '<requested-mutations>',
      '<minimum-duration-seconds>',
      '<retained-seed-corpus-in-bytewise-manifest-order>',
    ]),
    environment: Object.freeze({
      TMPDIR: 'retained-workspace/runtime-tmp',
    }),
  }),
  'libreoffice-bridge': Object.freeze({
    launcher: 'native-executable',
    artifactLabel: 'libreoffice-bridge-fuzzer',
    artifactKind: 'file',
    entrypoint: 'staged/libreoffice-bridge-fuzzer/libreoffice-bridge-fuzzer',
    workingDirectoryPolicy: 'retained-workspace',
    temporaryDirectoryPolicy: 'retained-workspace/runtime-tmp',
    argumentsProfile: 'libreoffice-bridge-v1',
    arguments: Object.freeze([
      '<retained-seed-corpus>',
      '<retained-runtime-corpus>',
      '<requested-mutations>',
      '<minimum-duration-seconds>',
    ]),
    environment: Object.freeze({
      TMPDIR: 'retained-workspace/runtime-tmp',
    }),
  }),
});
const CONFIGURATION_PROFILES = Object.freeze({
  'android-detector': Object.freeze({
    engine: 'Jazzer-0.30.0',
    sanitizers: Object.freeze(['Jazzer-libFuzzer-security-hooks']),
    coverage: 'Jazzer-libFuzzer',
  }),
  'ios-detector': Object.freeze({
    engine: 'swift-coverage-guided',
    sanitizers: Object.freeze(['address', 'none']),
    coverage: 'llvm-instrumentation-profile',
  }),
  'libreoffice-bridge': Object.freeze({
    engine: 'deterministic-coverage-guided',
    sanitizers: Object.freeze(['undefined']),
    coverage: 'trace-pc-guard',
  }),
});

const utf8Compare = (left, right) =>
  Buffer.compare(Buffer.from(left, 'utf8'), Buffer.from(right, 'utf8'));
const sha256Bytes = (bytes) => createHash('sha256').update(bytes).digest('hex');
const sha256File = (path) => sha256Bytes(readFileSync(path));
const canonicalJson = (value) => `${JSON.stringify(value, null, 2)}\n`;

function iosInlineSeedRecords() {
  return [
    ['empty-payload', '0000'],
    ['ole-header', '0100d0cf11e0a1b11ae1'],
    ['pdf-header', '0000255044462d'],
    ['rtf-header', '03007b5c727466'],
    ['zip-header', '0200504b0304'],
  ].map(([label, hex]) => {
    const bytes = Buffer.from(hex, 'hex');
    return {
      label,
      bytes: bytes.length,
      sha256: sha256Bytes(bytes),
      transformation: { kind: 'inline-byte-sequence-v1', hex },
    };
  });
}

function assertSafeRelativePath(path, label = 'path') {
  if (
    typeof path !== 'string' ||
    path.length === 0 ||
    path.startsWith('/') ||
    path === '.' ||
    path === '..' ||
    path.startsWith('../') ||
    path.includes('\\') ||
    path.split('/').some(
      (part) =>
        part.length === 0 ||
        part === '.' ||
        part === '..' ||
        [...part].some((character) => {
          const codePoint = character.codePointAt(0);
          return codePoint <= 0x1f || codePoint === 0x7f;
        })
    )
  ) {
    throw new Error(`${label} is unsafe: ${String(path)}`);
  }
  return path;
}

function assertDirectory(path, label) {
  const metadata = lstatSync(path);
  if (!metadata.isDirectory() || metadata.isSymbolicLink()) {
    throw new Error(`${label} must be a non-symlink directory`);
  }
}

function assertRegularFile(path, label) {
  const metadata = lstatSync(path);
  if (!metadata.isFile() || metadata.isSymbolicLink()) {
    throw new Error(`${label} must be a non-symlink regular file`);
  }
}

function readJson(path, label) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(
      `${label} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

function writeExclusiveJson(path, value) {
  writeFileSync(path, canonicalJson(value), {
    encoding: 'utf8',
    flag: 'wx',
    mode: 0o600,
  });
}

function writeExclusiveText(path, value) {
  writeFileSync(path, value, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
}

function validateInteger(value, label, { maximum, minimum = 0 }) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new Error(
      `${label} must be an integer from ${String(minimum)} through ${String(maximum)}`
    );
  }
  return value;
}

function validateConfiguration(configuration, runner) {
  if (!configuration || typeof configuration !== 'object') {
    throw new Error('fuzz configuration is missing');
  }
  assertExactObjectKeys(
    configuration,
    [
      'coverage',
      'engine',
      'minimumDurationSeconds',
      'requestedMutations',
      'sanitizer',
    ],
    'fuzz configuration'
  );
  validateInteger(configuration.requestedMutations, 'requested mutations', {
    maximum: 2_147_483_647,
    minimum: 1,
  });
  validateInteger(
    configuration.minimumDurationSeconds,
    'minimum duration seconds',
    { maximum: 86_400 }
  );
  for (const field of ['engine', 'sanitizer', 'coverage']) {
    const value = configuration[field];
    if (
      typeof value !== 'string' ||
      value.length === 0 ||
      value.length > 128 ||
      /[\r\n\0]/u.test(value)
    ) {
      throw new Error(`${field} identity is invalid`);
    }
  }
  const profile = CONFIGURATION_PROFILES[runner];
  if (
    configuration.engine !== profile.engine ||
    !profile.sanitizers.includes(configuration.sanitizer) ||
    configuration.coverage !== profile.coverage
  ) {
    throw new Error('fuzz configuration does not match its runner profile');
  }
  if (
    runner === 'ios-detector' &&
    configuration.minimumDurationSeconds >= RELEASE_DURATION_SECONDS &&
    configuration.sanitizer !== 'address'
  ) {
    throw new Error(
      'release-duration iOS detector fuzzing requires AddressSanitizer'
    );
  }
  return configuration;
}

function repositoryRelativePath(repositoryRoot, path, label) {
  const root = realpathSync(repositoryRoot);
  const file = realpathSync(path);
  const candidate = relative(root, file).split(sep).join('/');
  assertSafeRelativePath(candidate, label);
  return candidate;
}

function isWithin(root, candidate) {
  const relativePath = relative(root, candidate);
  return (
    relativePath === '' ||
    (!relativePath.startsWith(`..${sep}`) && relativePath !== '..')
  );
}

function assertExactObjectKeys(value, keys, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} must be an object`);
  }
  const actual = Object.keys(value).sort(utf8Compare);
  const expected = [...keys].sort(utf8Compare);
  if (canonicalJson(actual) !== canonicalJson(expected)) {
    throw new Error(`${label} has an unsupported schema`);
  }
}

function parseJsonCommand(command, args, options, label) {
  try {
    return JSON.parse(
      execFileSync(command, args, {
        encoding: 'utf8',
        maxBuffer: 4 * 1024 * 1024,
        ...options,
      })
    );
  } catch (error) {
    throw new Error(
      `${label} failed: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

function validateDarwinResolvedMount(mount, repositoryRoot) {
  assertExactObjectKeys(
    mount,
    [
      'availableBlocks512',
      'capacityPercent',
      'mountPoint',
      'source',
      'totalBlocks512',
      'usedBlocks512',
    ],
    'Darwin df mount facts'
  );
  const numericFacts = [
    mount.totalBlocks512,
    mount.usedBlocks512,
    mount.availableBlocks512,
    mount.capacityPercent,
  ];
  let resolvedMountPoint;
  try {
    resolvedMountPoint =
      typeof mount.mountPoint === 'string'
        ? realpathSync(mount.mountPoint)
        : null;
  } catch {
    throw new Error('Darwin df mount point does not resolve');
  }
  const repository = realpathSync(repositoryRoot);
  if (
    typeof mount.source !== 'string' ||
    !/^\/dev\/disk[0-9]+(?:s[0-9]+)*$/u.test(mount.source) ||
    !resolvedMountPoint ||
    !isWithin(resolvedMountPoint, repository) ||
    numericFacts.some(
      (value) => !Number.isSafeInteger(value) || Number(value) < 0
    ) ||
    mount.totalBlocks512 === 0 ||
    mount.usedBlocks512 > mount.totalBlocks512 ||
    mount.availableBlocks512 > mount.totalBlocks512 ||
    mount.usedBlocks512 + mount.availableBlocks512 > mount.totalBlocks512 ||
    mount.capacityPercent > 100
  ) {
    throw new Error(
      'Darwin df output does not identify the repository filesystem'
    );
  }
  return { ...mount, mountPoint: resolvedMountPoint };
}

export function parseDarwinDfMount(output, repositoryRoot) {
  const text = Buffer.isBuffer(output) ? output.toString('utf8') : output;
  if (
    typeof text !== 'string' ||
    text.length === 0 ||
    text.includes('\0') ||
    text.includes('\r')
  ) {
    throw new Error('Darwin df output is malformed');
  }
  const withoutFinalNewline = text.endsWith('\n') ? text.slice(0, -1) : text;
  const lines = withoutFinalNewline.split('\n');
  if (
    lines.length !== 2 ||
    !/^Filesystem[\t ]+512-blocks[\t ]+Used[\t ]+Available[\t ]+Capacity[\t ]+Mounted on$/u.test(
      lines[0]
    )
  ) {
    throw new Error('Darwin df output has an unsupported schema');
  }
  const match =
    /^(?<source>\/dev\/disk[0-9]+(?:s[0-9]+)*)[\t ]+(?<totalBlocks512>[0-9]+)[\t ]+(?<usedBlocks512>[0-9]+)[\t ]+(?<availableBlocks512>[0-9]+)[\t ]+(?<capacityPercent>[0-9]{1,3})%[\t ]+(?<mountPoint>\/.*)$/u.exec(
      lines[1]
    );
  if (!match?.groups) {
    throw new Error('Darwin df output has an unsupported filesystem row');
  }
  return validateDarwinResolvedMount(
    {
      source: match.groups.source,
      mountPoint: match.groups.mountPoint,
      totalBlocks512: Number(match.groups.totalBlocks512),
      usedBlocks512: Number(match.groups.usedBlocks512),
      availableBlocks512: Number(match.groups.availableBlocks512),
      capacityPercent: Number(match.groups.capacityPercent),
    },
    repositoryRoot
  );
}

export function validateDarwinExternalSsdInfo(
  info,
  repositoryRoot,
  resolvedMount
) {
  assertExactObjectKeys(
    {
      internal: info?.Internal,
      osInternalMedia: info?.OSInternalMedia,
      externalDevice: info?.RemovableMediaOrExternalDevice,
      solidState: info?.SolidState,
      busProtocol: info?.BusProtocol,
      mountPoint: info?.MountPoint,
      deviceIdentifier: info?.DeviceIdentifier,
      deviceNode: info?.DeviceNode,
      volumeUuid: info?.VolumeUUID ?? info?.DiskUUID,
    },
    [
      'busProtocol',
      'deviceIdentifier',
      'deviceNode',
      'externalDevice',
      'internal',
      'mountPoint',
      'osInternalMedia',
      'solidState',
      'volumeUuid',
    ],
    'Darwin storage facts'
  );
  const mount = validateDarwinResolvedMount(resolvedMount, repositoryRoot);
  let mountPoint;
  try {
    mountPoint =
      typeof info.MountPoint === 'string'
        ? realpathSync(info.MountPoint)
        : null;
  } catch {
    throw new Error('diskutil mount point does not resolve');
  }
  const repository = realpathSync(repositoryRoot);
  if (
    info.Internal !== false ||
    info.OSInternalMedia !== false ||
    info.RemovableMediaOrExternalDevice !== true ||
    info.SolidState !== true ||
    typeof info.BusProtocol !== 'string' ||
    !['usb', 'thunderbolt'].includes(info.BusProtocol.toLowerCase()) ||
    !mountPoint ||
    mountPoint !== mount.mountPoint ||
    !isWithin(mountPoint, repository) ||
    typeof info.DeviceIdentifier !== 'string' ||
    !/^disk[0-9]+(?:s[0-9]+)*$/u.test(info.DeviceIdentifier) ||
    typeof info.DeviceNode !== 'string' ||
    info.DeviceNode !== `/dev/${info.DeviceIdentifier}` ||
    info.DeviceNode !== mount.source ||
    typeof (info.VolumeUUID ?? info.DiskUUID) !== 'string' ||
    (info.VolumeUUID ?? info.DiskUUID).length === 0
  ) {
    throw new Error(
      'release fuzz campaigns require a hardware-verified external solid-state volume'
    );
  }
  const facts = {
    schemaVersion: 2,
    method: 'darwin-df-diskutil-plist-v2',
    platform: 'darwin',
    mountPoint,
    filesystemSource: mount.source,
    deviceIdentifier: info.DeviceIdentifier,
    deviceNode: info.DeviceNode,
    volumeUuid: info.VolumeUUID ?? info.DiskUUID,
    busProtocol: info.BusProtocol,
    internal: false,
    osInternalMedia: false,
    externalDevice: true,
    solidState: true,
  };
  return { ...facts, factsSha256: sha256Bytes(canonicalJson(facts)) };
}

function flattenBlockDevices(devices) {
  const result = [];
  for (const device of devices ?? []) {
    result.push(device);
    result.push(...flattenBlockDevices(device.children));
  }
  return result;
}

export function validateLinuxExternalSsdInfo(mount, topology, repositoryRoot) {
  const repository = realpathSync(repositoryRoot);
  if (
    !mount ||
    typeof mount.source !== 'string' ||
    !mount.source.startsWith('/dev/') ||
    typeof mount.target !== 'string' ||
    !isWithin(realpathSync(mount.target), repository) ||
    /^(?:9p|cifs|fuse|nfs|overlay|smb|tmpfs|virtiofs)/iu.test(
      String(mount.fstype)
    )
  ) {
    throw new Error('release fuzz storage is not a local block-device mount');
  }
  const physical = flattenBlockDevices(topology?.blockdevices).filter(
    ({ type }) => type === 'disk'
  );
  if (
    physical.length === 0 ||
    physical.some(
      ({ rota, tran }) =>
        ![false, 0, '0'].includes(rota) ||
        !['usb', 'thunderbolt'].includes(String(tran).toLowerCase())
    )
  ) {
    throw new Error(
      'release fuzz storage is not proven to be an external non-rotational device'
    );
  }
  const facts = {
    schemaVersion: 1,
    method: 'linux-findmnt-lsblk-v1',
    platform: 'linux',
    mountPoint: realpathSync(mount.target),
    filesystemType: mount.fstype,
    source: mount.source,
    physicalDevices: physical
      .map(({ path, rota, tran }) => ({
        path,
        rotational: Number(rota),
        transport: String(tran).toLowerCase(),
      }))
      .sort((left, right) => utf8Compare(left.path, right.path)),
  };
  return { ...facts, factsSha256: sha256Bytes(canonicalJson(facts)) };
}

export function probeExternalSsd(repositoryRoot) {
  const repository = realpathSync(repositoryRoot);
  const configuredRoot = process.env.NITRO_FILE_VIEWER_EXTERNAL_SSD_ROOT;
  if (configuredRoot && !isWithin(realpathSync(configuredRoot), repository)) {
    throw new Error(
      'repository is outside NITRO_FILE_VIEWER_EXTERNAL_SSD_ROOT'
    );
  }
  if (process.platform === 'darwin') {
    let dfOutput;
    try {
      dfOutput = execFileSync('/bin/df', ['-P', repository], {
        encoding: 'utf8',
        env: {
          BLOCKSIZE: '512',
          LANG: 'C',
          LC_ALL: 'C',
          PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
        },
        maxBuffer: 4 * 1024 * 1024,
      });
    } catch (error) {
      throw new Error(
        `external SSD mount resolution failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }
    const resolvedMount = parseDarwinDfMount(dfOutput, repository);
    let plist;
    try {
      plist = execFileSync(
        '/usr/sbin/diskutil',
        ['info', '-plist', resolvedMount.source],
        { maxBuffer: 4 * 1024 * 1024 }
      );
    } catch (error) {
      throw new Error(
        `external SSD probe failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }
    const info = parseJsonCommand(
      '/usr/bin/plutil',
      ['-convert', 'json', '-o', '-', '-'],
      { input: plist },
      'diskutil property-list parsing'
    );
    return validateDarwinExternalSsdInfo(info, repository, resolvedMount);
  }
  if (process.platform === 'linux') {
    const mount = parseJsonCommand(
      '/usr/bin/findmnt',
      ['--json', '--target', repository, '--output', 'SOURCE,TARGET,FSTYPE'],
      {},
      'Linux mount probe'
    )?.filesystems?.[0];
    if (!mount || typeof mount.source !== 'string') {
      throw new Error('Linux mount probe returned no filesystem');
    }
    const topology = parseJsonCommand(
      '/usr/bin/lsblk',
      [
        '--json',
        '--paths',
        '--inverse',
        '--output',
        'PATH,TYPE,ROTA,TRAN',
        mount.source,
      ],
      {},
      'Linux block-device probe'
    );
    return validateLinuxExternalSsdInfo(mount, topology, repository);
  }
  throw new Error(
    `release fuzz SSD validation is unsupported on ${process.platform}`
  );
}

function validateRetainedSsdAttestation(attestation) {
  if (!attestation || typeof attestation !== 'object') {
    throw new Error('release storage attestation is missing');
  }
  const { factsSha256, ...facts } = attestation;
  if (
    !SHA256_PATTERN.test(factsSha256) ||
    sha256Bytes(canonicalJson(facts)) !== factsSha256
  ) {
    throw new Error('release storage attestation digest is invalid');
  }
  if (facts.platform === 'darwin') {
    assertExactObjectKeys(
      attestation,
      [
        'busProtocol',
        'deviceIdentifier',
        'deviceNode',
        'externalDevice',
        'factsSha256',
        'filesystemSource',
        'internal',
        'method',
        'mountPoint',
        'osInternalMedia',
        'platform',
        'schemaVersion',
        'solidState',
        'volumeUuid',
      ],
      'retained Darwin SSD attestation'
    );
    if (
      facts.schemaVersion !== 2 ||
      facts.method !== 'darwin-df-diskutil-plist-v2' ||
      facts.internal !== false ||
      facts.osInternalMedia !== false ||
      facts.externalDevice !== true ||
      facts.solidState !== true ||
      typeof facts.mountPoint !== 'string' ||
      !facts.mountPoint.startsWith('/') ||
      typeof facts.filesystemSource !== 'string' ||
      !/^\/dev\/disk[0-9]+(?:s[0-9]+)*$/u.test(facts.filesystemSource) ||
      typeof facts.deviceIdentifier !== 'string' ||
      !/^disk[0-9]+(?:s[0-9]+)*$/u.test(facts.deviceIdentifier) ||
      typeof facts.deviceNode !== 'string' ||
      facts.deviceNode !== `/dev/${facts.deviceIdentifier}` ||
      facts.filesystemSource !== facts.deviceNode ||
      typeof facts.volumeUuid !== 'string' ||
      facts.volumeUuid.length === 0 ||
      typeof facts.busProtocol !== 'string' ||
      !['usb', 'thunderbolt'].includes(facts.busProtocol.toLowerCase())
    ) {
      throw new Error('retained Darwin SSD attestation is invalid');
    }
  } else if (facts.platform === 'linux') {
    assertExactObjectKeys(
      attestation,
      [
        'factsSha256',
        'filesystemType',
        'method',
        'mountPoint',
        'physicalDevices',
        'platform',
        'schemaVersion',
        'source',
      ],
      'retained Linux SSD attestation'
    );
    for (const device of facts.physicalDevices ?? []) {
      assertExactObjectKeys(
        device,
        ['path', 'rotational', 'transport'],
        'retained Linux physical-device fact'
      );
    }
    const devicePaths = (facts.physicalDevices ?? []).map(({ path }) => path);
    if (
      facts.schemaVersion !== 1 ||
      facts.method !== 'linux-findmnt-lsblk-v1' ||
      !Array.isArray(facts.physicalDevices) ||
      facts.physicalDevices.length === 0 ||
      facts.physicalDevices.some(
        ({ path, rotational, transport }) =>
          typeof path !== 'string' ||
          !path.startsWith('/dev/') ||
          rotational !== 0 ||
          !['usb', 'thunderbolt'].includes(transport)
      ) ||
      new Set(devicePaths).size !== devicePaths.length ||
      canonicalJson(devicePaths) !==
        canonicalJson([...devicePaths].sort(utf8Compare))
    ) {
      throw new Error('retained Linux SSD attestation is invalid');
    }
  } else {
    throw new Error('retained SSD attestation platform is unsupported');
  }
  return attestation;
}

function validateStorage({
  repositoryRoot,
  evidenceRoot,
  workingRoot,
  releaseDuration,
}) {
  const repository = realpathSync(repositoryRoot);
  const artifacts = join(repository, '.artifacts');
  mkdirSync(artifacts, { recursive: true, mode: 0o700 });
  assertDirectory(artifacts, 'project artifact root');
  assertDirectory(evidenceRoot, 'evidence root');
  assertDirectory(workingRoot, 'fuzz working root');
  const artifactRoot = realpathSync(artifacts);
  const evidence = realpathSync(evidenceRoot);
  const working = realpathSync(workingRoot);
  const projectArtifactsPolicy =
    isWithin(artifactRoot, evidence) && isWithin(artifactRoot, working);
  const sameDevice =
    statSync(artifactRoot).dev === statSync(evidence).dev &&
    statSync(artifactRoot).dev === statSync(working).dev;
  if (!projectArtifactsPolicy || !sameDevice) {
    throw new Error(
      'fuzz evidence and temporary work must remain under the project .artifacts filesystem'
    );
  }
  const prepareAttestation = releaseDuration
    ? probeExternalSsd(repository)
    : null;
  return {
    schemaVersion: 2,
    policy: 'project-artifacts',
    releaseDuration,
    evidenceRoot: relative(repository, evidence).split(sep).join('/'),
    workingRoot: relative(repository, working).split(sep).join('/'),
    sameDeviceAsProjectArtifacts: true,
    prepareAttestation,
  };
}

function repositoryRootFromStorage(root, storage) {
  assertSafeRelativePath(storage.evidenceRoot, 'stored evidence path');
  const parts = storage.evidenceRoot.split('/');
  let repository = realpathSync(root);
  for (const _part of parts) repository = dirname(repository);
  repository = realpathSync(repository);
  if (
    realpathSync(join(repository, storage.evidenceRoot)) !== realpathSync(root)
  ) {
    throw new Error(
      'stored evidence path does not identify this evidence root'
    );
  }
  return repository;
}

function retainedWorkingRoot(root, request) {
  const repository = repositoryRootFromStorage(root, request.storage);
  const artifacts = realpathSync(join(repository, '.artifacts'));
  const storedWorking = join(repository, request.storage.workingRoot);
  assertDirectory(storedWorking, 'retained fuzz working root');
  const working = realpathSync(storedWorking);
  if (
    !isWithin(artifacts, working) ||
    statSync(artifacts).dev !== statSync(working).dev
  ) {
    throw new Error(
      'retained fuzz working root is outside the project .artifacts filesystem'
    );
  }
  return working;
}

function assertRetainedWorkProduct(root, request, sourcePath, label) {
  const source = resolve(sourcePath);
  const working = retainedWorkingRoot(root, request);
  const resolvedSource = realpathSync(source);
  if (
    !isWithin(working, resolvedSource) ||
    statSync(working).dev !== statSync(resolvedSource).dev
  ) {
    throw new Error(
      `${label} must originate inside the retained project .artifacts working root`
    );
  }
  return source;
}

function verifyStorageRecord(root, request) {
  const storage = request.storage;
  assertExactObjectKeys(
    storage,
    [
      'evidenceRoot',
      'policy',
      'prepareAttestation',
      'releaseDuration',
      'sameDeviceAsProjectArtifacts',
      'schemaVersion',
      'workingRoot',
    ],
    'storage record'
  );
  const releaseDuration =
    request.configuration.minimumDurationSeconds >= RELEASE_DURATION_SECONDS;
  if (
    storage.schemaVersion !== 2 ||
    storage.policy !== 'project-artifacts' ||
    storage.releaseDuration !== releaseDuration ||
    storage.sameDeviceAsProjectArtifacts !== true
  ) {
    throw new Error('storage record policy is invalid');
  }
  assertSafeRelativePath(storage.workingRoot, 'stored working path');
  if (
    !storage.evidenceRoot.startsWith('.artifacts/') ||
    !storage.workingRoot.startsWith('.artifacts/')
  ) {
    throw new Error('storage record escapes the project artifact root');
  }
  const repository = repositoryRootFromStorage(root, storage);
  const artifacts = realpathSync(join(repository, '.artifacts'));
  if (
    !isWithin(artifacts, realpathSync(root)) ||
    statSync(artifacts).dev !== statSync(root).dev
  ) {
    throw new Error('evidence storage no longer matches project artifacts');
  }
  let liveAttestation = null;
  if (releaseDuration) {
    validateRetainedSsdAttestation(storage.prepareAttestation);
    liveAttestation = probeExternalSsd(repository);
    if (
      canonicalJson(liveAttestation) !==
      canonicalJson(storage.prepareAttestation)
    ) {
      throw new Error(
        'retained release evidence is not on its attested external SSD'
      );
    }
  } else if (storage.prepareAttestation !== null) {
    throw new Error('short campaign contains an unexpected SSD attestation');
  }
  return { repository, releaseDuration, liveAttestation };
}

function captureCurrentStorageAttestation(root, request) {
  const { releaseDuration, liveAttestation } = verifyStorageRecord(
    root,
    request
  );
  if (!releaseDuration) return null;
  return liveAttestation;
}

function verifyPhaseStorageAttestation(request, attestation, label) {
  const releaseDuration =
    request.configuration.minimumDurationSeconds >= RELEASE_DURATION_SECONDS;
  if (!releaseDuration) {
    if (attestation !== null) {
      throw new Error(`${label} contains an unexpected SSD attestation`);
    }
    return;
  }
  validateRetainedSsdAttestation(attestation);
  if (
    canonicalJson(attestation) !==
    canonicalJson(request.storage.prepareAttestation)
  ) {
    throw new Error(`${label} SSD identity differs from preparation`);
  }
}

function walkRegularFiles(root) {
  assertDirectory(root, 'tree root');
  const files = [];
  const visit = (directory) => {
    for (const name of readdirSync(directory).sort(utf8Compare)) {
      const path = join(directory, name);
      const metadata = lstatSync(path);
      const relativePath = assertSafeRelativePath(
        relative(root, path).split(sep).join('/'),
        'tree entry'
      );
      if (metadata.isSymbolicLink()) {
        throw new Error(`tree contains a symbolic link: ${relativePath}`);
      }
      if (metadata.isDirectory()) {
        visit(path);
      } else if (metadata.isFile()) {
        files.push({ path, relativePath });
      } else {
        throw new Error(`tree contains a non-regular entry: ${relativePath}`);
      }
    }
  };
  visit(root);
  return files.sort((left, right) =>
    utf8Compare(left.relativePath, right.relativePath)
  );
}

function treeIdentity(root, prefix) {
  const files = walkRegularFiles(root);
  if (files.length === 0) throw new Error('tree contains no regular files');
  let bytes = 0;
  const records = files.map(({ path, relativePath }) => {
    const size = lstatSync(path).size;
    bytes += size;
    return {
      path: `${prefix}/${relativePath}`,
      bytes: size,
      sha256: sha256File(path),
    };
  });
  const ledger = records
    .map(
      ({ path, bytes: size, sha256 }) => `${sha256} ${String(size)} ${path}\n`
    )
    .join('');
  return {
    fileCount: records.length,
    bytes,
    treeSha256: sha256Bytes(ledger),
    files: records,
  };
}

function copyTree(sourceRoot, destinationRoot, destinationPrefix) {
  assertDirectory(sourceRoot, 'source tree');
  mkdirSync(dirname(destinationRoot), { recursive: true });
  mkdirSync(destinationRoot, { recursive: false, mode: 0o700 });
  for (const { path, relativePath } of walkRegularFiles(sourceRoot)) {
    const destination = join(destinationRoot, relativePath);
    mkdirSync(dirname(destination), { recursive: true });
    copyFileSync(path, destination, constants.COPYFILE_EXCL);
    if (
      lstatSync(destination).size !== lstatSync(path).size ||
      sha256File(destination) !== sha256File(path)
    ) {
      throw new Error(`tree snapshot verification failed: ${relativePath}`);
    }
  }
  return treeIdentity(destinationRoot, destinationPrefix);
}

function snapshotRepositoryFiles(
  repositoryRoot,
  evidenceRoot,
  category,
  paths,
  { required = true } = {}
) {
  if (!Array.isArray(paths) || (required && paths.length === 0)) {
    throw new Error(`${category} inputs are required`);
  }
  const seen = new Set();
  return paths
    .map((inputPath) => {
      const absolutePath = resolve(inputPath);
      assertRegularFile(absolutePath, `${category} input`);
      const repositoryPath = repositoryRelativePath(
        repositoryRoot,
        absolutePath,
        `${category} input`
      );
      if (seen.has(repositoryPath)) {
        throw new Error(`duplicate ${category} input: ${repositoryPath}`);
      }
      seen.add(repositoryPath);
      const snapshotPath = `inputs/${category}/${repositoryPath}`;
      const destination = join(evidenceRoot, snapshotPath);
      mkdirSync(dirname(destination), { recursive: true });
      copyFileSync(absolutePath, destination, constants.COPYFILE_EXCL);
      const bytes = lstatSync(absolutePath).size;
      const digest = sha256File(absolutePath);
      if (
        lstatSync(destination).size !== bytes ||
        sha256File(destination) !== digest
      ) {
        throw new Error(
          `${category} snapshot verification failed: ${repositoryPath}`
        );
      }
      return { repositoryPath, snapshotPath, bytes, sha256: digest };
    })
    .sort((left, right) =>
      utf8Compare(left.repositoryPath, right.repositoryPath)
    );
}

function snapshotNamedFile(sourcePath, evidenceRoot, snapshotPath, label) {
  const source = resolve(sourcePath);
  assertRegularFile(source, label);
  assertSafeRelativePath(snapshotPath, `${label} snapshot path`);
  const destination = join(evidenceRoot, snapshotPath);
  mkdirSync(dirname(destination), { recursive: true });
  copyFileSync(source, destination, constants.COPYFILE_EXCL);
  const record = {
    snapshotPath,
    bytes: lstatSync(source).size,
    sha256: sha256File(source),
  };
  if (
    lstatSync(destination).size !== record.bytes ||
    sha256File(destination) !== record.sha256
  ) {
    throw new Error(`${label} snapshot verification failed`);
  }
  return record;
}

function verifyFileRecord(root, record, label, { allowEmpty = false } = {}) {
  if (!record || typeof record !== 'object') {
    throw new Error(`${label} identity is missing`);
  }
  const hasPath = Object.hasOwn(record, 'path');
  const hasSnapshotPath = Object.hasOwn(record, 'snapshotPath');
  if (hasPath === hasSnapshotPath) {
    throw new Error(`${label} must contain exactly one retained path field`);
  }
  const relativePath = hasPath ? record.path : record.snapshotPath;
  assertSafeRelativePath(relativePath, `${label} path`);
  if (
    !Number.isSafeInteger(record.bytes) ||
    record.bytes < (allowEmpty ? 0 : 1) ||
    !SHA256_PATTERN.test(record.sha256)
  ) {
    throw new Error(`${label} identity is invalid`);
  }
  const path = join(root, relativePath);
  assertRegularFile(path, label);
  if (
    lstatSync(path).size !== record.bytes ||
    sha256File(path) !== record.sha256
  ) {
    throw new Error(`${label} identity mismatch`);
  }
}

function verifyTreeRecord(
  evidenceRoot,
  record,
  label,
  { expectedPrefix, expectedKind } = {}
) {
  if (
    !record ||
    !Array.isArray(record.files) ||
    record.files.length === 0 ||
    record.fileCount !== record.files.length
  ) {
    throw new Error(`${label} record is incomplete`);
  }
  if (expectedKind !== undefined && record.kind !== expectedKind) {
    throw new Error(`${label} kind is invalid`);
  }
  if (expectedPrefix !== undefined) {
    assertSafeRelativePath(expectedPrefix, `${label} prefix`);
  }
  let bytes = 0;
  const seen = new Set();
  let previousPath = null;
  const ledger = record.files
    .map((file) => {
      assertSafeRelativePath(file.path, `${label} path`);
      assertExactObjectKeys(
        file,
        ['bytes', 'path', 'sha256'],
        `${label} file record`
      );
      if (
        expectedPrefix !== undefined &&
        !file.path.startsWith(`${expectedPrefix}/`)
      ) {
        throw new Error(`${label} file escapes its retained subtree`);
      }
      if (previousPath !== null && utf8Compare(previousPath, file.path) >= 0) {
        throw new Error(`${label} file records are not bytewise sorted`);
      }
      previousPath = file.path;
      if (seen.has(file.path)) {
        throw new Error(`${label} contains duplicate paths`);
      }
      seen.add(file.path);
      verifyFileRecord(evidenceRoot, file, `${label} file`, {
        allowEmpty: true,
      });
      bytes += file.bytes;
      return `${file.sha256} ${String(file.bytes)} ${file.path}\n`;
    })
    .join('');
  if (
    bytes !== record.bytes ||
    !SHA256_PATTERN.test(record.treeSha256) ||
    sha256Bytes(ledger) !== record.treeSha256
  ) {
    throw new Error(`${label} tree identity mismatch`);
  }
  if (expectedPrefix !== undefined) {
    const actual = treeIdentity(
      join(evidenceRoot, expectedPrefix),
      expectedPrefix
    );
    if (
      canonicalJson({
        fileCount: record.fileCount,
        bytes: record.bytes,
        treeSha256: record.treeSha256,
        files: record.files,
      }) !== canonicalJson(actual)
    ) {
      throw new Error(`${label} inventory does not match its retained subtree`);
    }
  }
}

function makeTreeReadOnly(root) {
  for (const { path } of walkRegularFiles(root)) {
    const executable = (lstatSync(path).mode & 0o111) !== 0;
    chmodSync(path, executable ? 0o555 : 0o444);
  }
  const directories = [];
  const visit = (directory) => {
    directories.push(directory);
    for (const name of readdirSync(directory)) {
      const path = join(directory, name);
      if (lstatSync(path).isDirectory()) visit(path);
    }
  };
  visit(root);
  directories.sort((left, right) => right.length - left.length);
  for (const directory of directories) chmodSync(directory, 0o555);
}

function verifyReadOnlyTree(root, label) {
  if (process.platform === 'win32') return;
  for (const { path, relativePath } of walkRegularFiles(root)) {
    if ((lstatSync(path).mode & 0o222) !== 0) {
      throw new Error(`${label} file remains writable: ${relativePath}`);
    }
  }
}

function writeInputLedger(evidenceRoot) {
  const inputsRoot = join(evidenceRoot, 'inputs');
  const files = walkRegularFiles(inputsRoot);
  if (files.length === 0) throw new Error('input snapshot is empty');
  const ledger = files
    .map(({ path, relativePath }) => {
      const evidencePath = `inputs/${relativePath}`;
      return `${sha256File(path)} ${String(lstatSync(path).size)} ./${evidencePath}\n`;
    })
    .join('');
  const path = join(evidenceRoot, INPUT_LEDGER_NAME);
  writeExclusiveText(path, ledger);
  return {
    path: INPUT_LEDGER_NAME,
    bytes: lstatSync(path).size,
    sha256: sha256File(path),
    fileCount: files.length,
    anchoredTreeSha256: sha256Bytes(ledger),
  };
}

function verifyInputLedger(evidenceRoot, record) {
  assertExactObjectKeys(
    record,
    ['anchoredTreeSha256', 'bytes', 'fileCount', 'path', 'sha256'],
    'input ledger record'
  );
  if (record.path !== INPUT_LEDGER_NAME) {
    throw new Error('input ledger path is invalid');
  }
  verifyFileRecord(evidenceRoot, record, 'input ledger');
  const source = readFileSync(join(evidenceRoot, record.path), 'utf8');
  if (!source.endsWith('\n')) {
    throw new Error('input ledger must end with a newline');
  }
  if (sha256Bytes(source) !== record.anchoredTreeSha256) {
    throw new Error('input ledger anchored digest mismatch');
  }
  const entries = source.trimEnd().split('\n');
  if (entries.length !== record.fileCount) {
    throw new Error('input ledger file count mismatch');
  }
  const seen = new Set();
  for (const [index, line] of entries.entries()) {
    const match = /^([0-9a-f]{64}) ([0-9]+) [.][/]([^\n]+)$/u.exec(line);
    if (!match) {
      throw new Error(`input ledger line ${String(index + 1)} is invalid`);
    }
    const path = assertSafeRelativePath(match[3], 'input ledger path');
    if (!path.startsWith('inputs/')) {
      throw new Error(`input ledger path escapes inputs: ${path}`);
    }
    if (seen.has(path)) throw new Error(`input ledger duplicates ${path}`);
    seen.add(path);
    const file = join(evidenceRoot, path);
    assertRegularFile(file, 'input ledger file');
    if (
      lstatSync(file).size !== Number(match[2]) ||
      sha256File(file) !== match[1]
    ) {
      throw new Error(`input ledger identity mismatch: ${path}`);
    }
  }
  const actual = walkRegularFiles(join(evidenceRoot, 'inputs')).map(
    ({ relativePath }) => `inputs/${relativePath}`
  );
  const listed = [...seen].sort(utf8Compare);
  if (JSON.stringify(actual) !== JSON.stringify(listed)) {
    throw new Error('input ledger inventory does not match the input snapshot');
  }
}

function seedPathFromRecord(record) {
  const prefix = 'inputs/seed-corpus/';
  if (!record.path.startsWith(prefix)) {
    throw new Error('seed corpus record has an invalid path');
  }
  return record.path.slice(prefix.length);
}

function normalizedSeedEntries(manifest, runner) {
  if (
    runner === 'libreoffice-bridge' &&
    manifest.schemaVersion === 2 &&
    manifest.transformation?.kind === 'identity-copy' &&
    manifest.sourceRoot === 'tests/corpora/libreoffice_bridge' &&
    Array.isArray(manifest.files)
  ) {
    return manifest.files.map((entry) => ({
      path: entry.file,
      bytes: entry.bytes,
      sha256: entry.sha256,
      source: {
        repositoryPath: `${manifest.sourceRoot}/${entry.file}`,
        bytes: entry.bytes,
        sha256: entry.sha256,
      },
      transformation: manifest.transformation,
    }));
  }
  return manifest.files;
}

function validateSeedManifest(evidenceRoot, request) {
  verifyFileRecord(
    evidenceRoot,
    request.inputs.seedManifest,
    'seed transformation manifest'
  );
  verifyTreeRecord(evidenceRoot, request.inputs.seedCorpus, 'seed corpus', {
    expectedPrefix: 'inputs/seed-corpus',
  });
  const manifest = readJson(
    join(evidenceRoot, request.inputs.seedManifest.snapshotPath),
    'seed transformation manifest'
  );
  assertExactObjectKeys(
    manifest,
    request.runner === 'libreoffice-bridge'
      ? [
          'corpus',
          'files',
          'licence',
          'ordering',
          'runner',
          'schemaVersion',
          'sourcePolicy',
          'sourceRoot',
          'transformation',
        ]
      : request.runner === 'ios-detector'
        ? ['files', 'generatedSeeds', 'ordering', 'runner', 'schemaVersion']
        : ['files', 'ordering', 'runner', 'schemaVersion'],
    'seed transformation manifest'
  );
  if (
    manifest.schemaVersion !== 2 ||
    manifest.runner !== request.runner ||
    manifest.ordering !== 'utf8-bytewise-path' ||
    !Array.isArray(manifest.files) ||
    manifest.files.length === 0
  ) {
    throw new Error('seed transformation manifest schema is invalid');
  }
  const entries = normalizedSeedEntries(manifest, request.runner);
  for (const entry of entries) {
    assertExactObjectKeys(
      entry,
      ['bytes', 'path', 'sha256', 'source', 'transformation'],
      'seed transformation record'
    );
    assertExactObjectKeys(
      entry.source,
      ['bytes', 'repositoryPath', 'sha256'],
      'seed transformation source record'
    );
  }
  const paths = entries.map(({ path }) => path);
  const sortedPaths = [...paths].sort(utf8Compare);
  if (JSON.stringify(paths) !== JSON.stringify(sortedPaths)) {
    throw new Error('seed transformation manifest is not bytewise sorted');
  }
  const treePaths = request.inputs.seedCorpus.files.map(seedPathFromRecord);
  if (JSON.stringify(paths) !== JSON.stringify(treePaths)) {
    throw new Error('seed transformation manifest inventory is not exact');
  }
  const expectedInlineSeeds =
    request.runner === 'ios-detector' ? iosInlineSeedRecords() : [];
  if (
    canonicalJson(manifest.generatedSeeds ?? []) !==
    canonicalJson(expectedInlineSeeds)
  ) {
    throw new Error('generated seed transformation records are not exact');
  }
  const seedSources = new Map(
    request.inputs.seedSources.map((record) => [record.repositoryPath, record])
  );
  const sourceManifest = readJson(
    join(evidenceRoot, request.inputs.corpusManifest.snapshotPath),
    'source corpus manifest'
  );
  const bridgeManifest = request.runner === 'libreoffice-bridge';
  assertExactObjectKeys(
    sourceManifest,
    bridgeManifest
      ? [
          'corpus',
          'files',
          'licence',
          'ordering',
          'runner',
          'schemaVersion',
          'sourcePolicy',
          'sourceRoot',
          'transformation',
        ]
      : ['files', 'licence', 'schemaVersion', 'sourcePolicy'],
    'source corpus manifest'
  );
  if (
    !Array.isArray(sourceManifest.files) ||
    sourceManifest.files.length === 0 ||
    (bridgeManifest &&
      (sourceManifest.schemaVersion !== 2 ||
        sourceManifest.runner !== 'libreoffice-bridge' ||
        sourceManifest.licence !== 'CC0-1.0' ||
        sourceManifest.sourcePolicy !==
          'project-generated; no third-party images or personal data' ||
        sourceManifest.corpus !== 'libreoffice_bridge' ||
        sourceManifest.sourceRoot !== 'tests/corpora/libreoffice_bridge' ||
        sourceManifest.ordering !== 'utf8-bytewise-path' ||
        sourceManifest.transformation?.kind !== 'identity-copy')) ||
    (!bridgeManifest &&
      (sourceManifest.schemaVersion !== 1 ||
        sourceManifest.licence !== 'CC0-1.0' ||
        sourceManifest.sourcePolicy !==
          'project-generated; no third-party images or personal data'))
  ) {
    throw new Error('source corpus manifest schema is invalid');
  }
  const manifestSourceRoot = bridgeManifest
    ? sourceManifest.sourceRoot
    : dirname(request.inputs.corpusManifest.repositoryPath)
        .split(sep)
        .join('/');
  const sourceManifestPaths = [];
  const sourceManifestEntries = new Map();
  for (const entry of sourceManifest.files) {
    assertSafeRelativePath(entry?.file, 'source corpus manifest path');
    if (
      !Number.isSafeInteger(entry.bytes) ||
      entry.bytes < 1 ||
      !SHA256_PATTERN.test(entry.sha256)
    ) {
      throw new Error(`source corpus identity is invalid: ${entry.file}`);
    }
    const repositoryPath = `${manifestSourceRoot}/${entry.file}`;
    assertSafeRelativePath(repositoryPath, 'source corpus repository path');
    if (sourceManifestEntries.has(repositoryPath)) {
      throw new Error('source corpus manifest contains duplicate paths');
    }
    sourceManifestPaths.push(repositoryPath);
    sourceManifestEntries.set(repositoryPath, entry);
  }
  if (
    canonicalJson(sourceManifestPaths) !==
    canonicalJson([...sourceManifestPaths].sort(utf8Compare))
  ) {
    throw new Error('source corpus manifest is not bytewise sorted');
  }
  const retainedSourcePaths = request.inputs.seedSources.map(
    ({ repositoryPath }) => repositoryPath
  );
  const referencedSourcePaths = [
    ...new Set(
      entries.map(({ source }) =>
        assertSafeRelativePath(
          source?.repositoryPath,
          'seed source repository path'
        )
      )
    ),
  ].sort(utf8Compare);
  if (
    canonicalJson(retainedSourcePaths) !==
      canonicalJson(referencedSourcePaths) ||
    canonicalJson(retainedSourcePaths) !== canonicalJson(sourceManifestPaths)
  ) {
    throw new Error(
      'source manifest, retained sources, and seed transformations are not one-to-one'
    );
  }
  for (const retainedSource of request.inputs.seedSources) {
    const declared = sourceManifestEntries.get(retainedSource.repositoryPath);
    if (
      !declared ||
      declared.bytes !== retainedSource.bytes ||
      declared.sha256 !== retainedSource.sha256
    ) {
      throw new Error(
        `source corpus manifest identity mismatch: ${retainedSource.repositoryPath}`
      );
    }
  }
  const tree = new Map(
    request.inputs.seedCorpus.files.map((record) => [
      seedPathFromRecord(record),
      record,
    ])
  );
  for (const entry of entries) {
    assertSafeRelativePath(entry.path, 'seed path');
    const retained = tree.get(entry.path);
    if (
      !retained ||
      entry.bytes !== retained.bytes ||
      entry.sha256 !== retained.sha256
    ) {
      throw new Error(`seed identity mismatch: ${entry.path}`);
    }
    const source = entry.source;
    if (!source || typeof source !== 'object') {
      throw new Error(`seed source record is missing: ${entry.path}`);
    }
    assertSafeRelativePath(source.repositoryPath, 'seed source path');
    const retainedSource = seedSources.get(source.repositoryPath);
    if (
      !retainedSource ||
      source.bytes !== retainedSource.bytes ||
      source.sha256 !== retainedSource.sha256
    ) {
      throw new Error(`seed source identity mismatch: ${entry.path}`);
    }
    const sourceBytes = readFileSync(
      join(evidenceRoot, retainedSource.snapshotPath)
    );
    const seedBytes = readFileSync(join(evidenceRoot, retained.path));
    const transformation = entry.transformation;
    if (!transformation || typeof transformation !== 'object') {
      throw new Error(`seed transformation is missing: ${entry.path}`);
    }
    if (request.runner === 'android-detector') {
      assertExactObjectKeys(
        transformation,
        ['encodingSelector', 'fileBacked', 'kind', 'selector'],
        'Android seed transformation'
      );
      const expectedSelector = IOS_SELECTORS.get(
        extname(source.repositoryPath).slice(1).toLowerCase()
      );
      if (
        transformation.kind !== 'android-detector-envelope-v1' ||
        !Number.isInteger(transformation.selector) ||
        transformation.selector !== expectedSelector ||
        transformation.encodingSelector !== 0 ||
        ![0, 1].includes(transformation.fileBacked)
      ) {
        throw new Error(
          `Android seed transformation is invalid: ${entry.path}`
        );
      }
      const expected = Buffer.concat([
        Buffer.from([
          transformation.selector,
          transformation.encodingSelector,
          transformation.fileBacked,
        ]),
        sourceBytes,
      ]);
      if (!seedBytes.equals(expected)) {
        throw new Error(`Android seed transformation mismatch: ${entry.path}`);
      }
      if (
        seedBytes.length > SECURITY_PROFILES[request.runner].maximumInputBytes
      ) {
        throw new Error(`Android seed exceeds the input limit: ${entry.path}`);
      }
    } else if (request.runner === 'ios-detector') {
      assertExactObjectKeys(
        transformation,
        ['encodingSelector', 'kind', 'selector'],
        'iOS seed transformation'
      );
      const selector = IOS_SELECTORS.get(
        extname(source.repositoryPath).slice(1).toLowerCase()
      );
      if (
        transformation.kind !== 'ios-detector-envelope-v1' ||
        transformation.selector !== selector ||
        transformation.encodingSelector !== 0 ||
        !seedBytes.equals(sourceBytes)
      ) {
        throw new Error(`iOS seed transformation mismatch: ${entry.path}`);
      }
      if (
        seedBytes.length + 2 >
        SECURITY_PROFILES[request.runner].maximumInputBytes
      ) {
        throw new Error(`iOS seed exceeds the input limit: ${entry.path}`);
      }
    } else {
      assertExactObjectKeys(
        transformation,
        ['kind'],
        'bridge seed transformation'
      );
      if (
        transformation.kind !== 'identity-copy' ||
        !seedBytes.equals(sourceBytes)
      ) {
        throw new Error(`bridge seed transformation mismatch: ${entry.path}`);
      }
      if (
        seedBytes.length > SECURITY_PROFILES[request.runner].maximumInputBytes
      ) {
        throw new Error(`bridge seed exceeds the input limit: ${entry.path}`);
      }
    }
  }
  validateSeedMultiplicity(request.runner, entries, sourceManifestPaths);
}

export function validateSeedMultiplicity(runner, entries, sourcePaths) {
  if (
    !RUNNERS.has(runner) ||
    !Array.isArray(entries) ||
    !Array.isArray(sourcePaths)
  ) {
    throw new Error('seed multiplicity inputs are invalid');
  }
  const bySource = new Map(sourcePaths.map((path) => [path, []]));
  if (bySource.size !== sourcePaths.length) {
    throw new Error('seed source inventory contains duplicate paths');
  }
  for (const entry of entries) {
    const repositoryPath = entry?.source?.repositoryPath;
    const sourceEntries = bySource.get(repositoryPath);
    if (!sourceEntries) {
      throw new Error(
        `seed references an unexpected source: ${String(repositoryPath)}`
      );
    }
    sourceEntries.push(entry);
  }
  for (const [repositoryPath, sourceEntries] of bySource) {
    if (runner === 'android-detector') {
      const variants = sourceEntries
        .map(({ transformation }) => transformation?.fileBacked)
        .sort((left, right) => left - right);
      if (
        sourceEntries.length !== 2 ||
        canonicalJson(variants) !== canonicalJson([0, 1])
      ) {
        throw new Error(
          `Android source must have exactly one fileBacked=0 and one fileBacked=1 seed: ${repositoryPath}`
        );
      }
    } else if (sourceEntries.length !== 1) {
      throw new Error(
        `${runner} source must have exactly one retained seed: ${repositoryPath}`
      );
    }
  }
}

export function createSeedTransformationManifest({
  repositoryRoot = SCRIPT_REPOSITORY_ROOT,
  runner,
  seedCorpus,
  outputPath,
  seedSources,
}) {
  if (!['ios-detector', 'libreoffice-bridge'].includes(runner)) {
    throw new Error('seed manifest generation supports iOS and bridge inputs');
  }
  assertDirectory(repositoryRoot, 'repository root');
  assertDirectory(seedCorpus, 'seed corpus');
  if (!Array.isArray(seedSources) || seedSources.length === 0) {
    throw new Error('seed sources are required');
  }
  const sourceBySeed = new Map();
  for (const { seedPath, sourcePath } of seedSources) {
    const safeSeedPath = assertSafeRelativePath(seedPath, 'seed path');
    if (sourceBySeed.has(safeSeedPath)) {
      throw new Error(`duplicate seed source: ${safeSeedPath}`);
    }
    sourceBySeed.set(safeSeedPath, resolve(sourcePath));
  }
  const actual = walkRegularFiles(seedCorpus);
  const actualPaths = actual.map(({ relativePath }) => relativePath);
  if (
    JSON.stringify(actualPaths) !==
    JSON.stringify([...sourceBySeed.keys()].sort(utf8Compare))
  ) {
    throw new Error('seed source mapping does not exactly match the corpus');
  }
  const files = actual.map(({ path, relativePath }) => {
    const sourcePath = sourceBySeed.get(relativePath);
    assertRegularFile(sourcePath, 'seed source');
    const sourceBytes = readFileSync(sourcePath);
    const seedBytes = readFileSync(path);
    if (!seedBytes.equals(sourceBytes)) {
      throw new Error(
        `identity seed does not match its source: ${relativePath}`
      );
    }
    const repositoryPath = repositoryRelativePath(
      repositoryRoot,
      sourcePath,
      'seed source'
    );
    const transformation =
      runner === 'ios-detector'
        ? {
            kind: 'ios-detector-envelope-v1',
            selector: IOS_SELECTORS.get(
              extname(repositoryPath).slice(1).toLowerCase()
            ),
            encodingSelector: 0,
          }
        : { kind: 'identity-copy' };
    if (
      runner === 'ios-detector' &&
      !Number.isInteger(transformation.selector)
    ) {
      throw new Error(`unsupported iOS seed extension: ${repositoryPath}`);
    }
    const executedBytes =
      runner === 'ios-detector' ? seedBytes.length + 2 : seedBytes.length;
    if (executedBytes > SECURITY_PROFILES[runner].maximumInputBytes) {
      throw new Error(
        `${runner} seed exceeds the input limit: ${relativePath}`
      );
    }
    return {
      path: relativePath,
      bytes: seedBytes.length,
      sha256: sha256Bytes(seedBytes),
      source: {
        repositoryPath,
        bytes: sourceBytes.length,
        sha256: sha256Bytes(sourceBytes),
      },
      transformation,
    };
  });
  writeExclusiveJson(
    resolve(outputPath),
    runner === 'ios-detector'
      ? {
          schemaVersion: 2,
          runner,
          ordering: 'utf8-bytewise-path',
          files,
          generatedSeeds: iosInlineSeedRecords(),
        }
      : {
          schemaVersion: 2,
          runner,
          ordering: 'utf8-bytewise-path',
          licence: 'CC0-1.0',
          sourcePolicy:
            'project-generated; no third-party images or personal data',
          corpus: 'libreoffice_bridge',
          sourceRoot: 'tests/corpora/libreoffice_bridge',
          transformation: { kind: 'identity-copy' },
          files: files.map(({ path, bytes, sha256, source }) => {
            if (
              source.repositoryPath !==
              `tests/corpora/libreoffice_bridge/${path}`
            ) {
              throw new Error(
                `bridge seed source is outside the canonical corpus: ${path}`
              );
            }
            return { file: path, bytes, sha256 };
          }),
        }
  );
}

export function validateSourceCorpusForCopy({ manifestPath, sourceRoot }) {
  const root = resolve(sourceRoot);
  assertDirectory(root, 'source corpus root');
  assertRegularFile(resolve(manifestPath), 'source corpus manifest');
  const manifest = readJson(resolve(manifestPath), 'source corpus manifest');
  assertExactObjectKeys(
    manifest,
    ['files', 'licence', 'schemaVersion', 'sourcePolicy'],
    'source corpus manifest'
  );
  if (
    manifest.schemaVersion !== 1 ||
    manifest.licence !== 'CC0-1.0' ||
    manifest.sourcePolicy !==
      'project-generated; no third-party images or personal data' ||
    !Array.isArray(manifest.files) ||
    manifest.files.length === 0
  ) {
    throw new Error('source corpus manifest schema is invalid');
  }
  const paths = [];
  const seen = new Set();
  for (const entry of manifest.files) {
    const path = assertSafeRelativePath(entry?.file, 'source corpus path');
    if (
      seen.has(path) ||
      !Number.isSafeInteger(entry.bytes) ||
      entry.bytes < 1 ||
      !SHA256_PATTERN.test(entry.sha256)
    ) {
      throw new Error(`source corpus identity is invalid: ${path}`);
    }
    seen.add(path);
    const source = join(root, path);
    assertRegularFile(source, `source corpus file ${path}`);
    if (
      !isWithin(root, realpathSync(source)) ||
      lstatSync(source).size !== entry.bytes ||
      sha256File(source) !== entry.sha256
    ) {
      throw new Error(`source corpus identity mismatch: ${path}`);
    }
    paths.push(path);
  }
  if (canonicalJson(paths) !== canonicalJson([...paths].sort(utf8Compare))) {
    throw new Error('source corpus manifest is not bytewise sorted');
  }
  return paths;
}

function verifyRepositoryInputRecords(
  evidenceRoot,
  records,
  category,
  expectedRepositoryPaths
) {
  if (!Array.isArray(records)) {
    throw new Error(`${category} records are missing`);
  }
  const repositoryPaths = [];
  for (const record of records) {
    assertExactObjectKeys(
      record,
      ['bytes', 'repositoryPath', 'sha256', 'snapshotPath'],
      `${category} record`
    );
    const repositoryPath = assertSafeRelativePath(
      record.repositoryPath,
      `${category} repository path`
    );
    const expectedSnapshotPath = `inputs/${category}/${repositoryPath}`;
    if (record.snapshotPath !== expectedSnapshotPath) {
      throw new Error(`${category} snapshot path is not bound to its source`);
    }
    repositoryPaths.push(repositoryPath);
    verifyFileRecord(evidenceRoot, record, `${category} snapshot`, {
      allowEmpty: true,
    });
  }
  const sorted = [...repositoryPaths].sort(utf8Compare);
  if (
    new Set(repositoryPaths).size !== repositoryPaths.length ||
    canonicalJson(repositoryPaths) !== canonicalJson(sorted)
  ) {
    throw new Error(`${category} repository paths are duplicated or unsorted`);
  }
  if (
    expectedRepositoryPaths !== undefined &&
    canonicalJson(repositoryPaths) !== canonicalJson(expectedRepositoryPaths)
  ) {
    throw new Error(`${category} inventory is not exact for this runner`);
  }
}

function verifyInputRecords(evidenceRoot, request) {
  assertExactObjectKeys(
    request.inputs,
    [
      'corpusManifest',
      'generated',
      'harness',
      'production',
      'seedCorpus',
      'seedManifest',
      'seedSources',
      'tooling',
    ],
    'prepared input records'
  );
  const inventory = REQUIRED_INPUT_INVENTORIES[request.runner];
  for (const category of ['production', 'harness', 'tooling', 'generated']) {
    verifyRepositoryInputRecords(
      evidenceRoot,
      request.inputs[category],
      category,
      inventory[category]
    );
  }
  verifyRepositoryInputRecords(
    evidenceRoot,
    [request.inputs.corpusManifest],
    'corpus-manifest',
    [inventory.corpusManifest]
  );
  verifyRepositoryInputRecords(
    evidenceRoot,
    request.inputs.seedSources,
    'seed-sources'
  );
  assertExactObjectKeys(
    request.inputs.seedManifest,
    ['bytes', 'sha256', 'snapshotPath'],
    'seed manifest record'
  );
  if (
    request.inputs.seedManifest.snapshotPath !==
    'inputs/seed-manifest/seed-manifest.json'
  ) {
    throw new Error('seed manifest snapshot path is invalid');
  }
  verifyFileRecord(
    evidenceRoot,
    request.inputs.seedManifest,
    'seed transformation manifest'
  );
  assertExactObjectKeys(
    request.inputs.seedCorpus,
    ['bytes', 'fileCount', 'files', 'treeSha256'],
    'seed corpus record'
  );
  verifyTreeRecord(evidenceRoot, request.inputs.seedCorpus, 'seed corpus', {
    expectedPrefix: 'inputs/seed-corpus',
  });
}

export function verifyPreparedInputSnapshot({ evidenceRoot }) {
  const root = resolve(evidenceRoot);
  assertDirectory(root, 'evidence root');
  const request = readJson(join(root, REQUEST_NAME), 'prepared request');
  assertExactObjectKeys(
    request,
    [
      'campaignId',
      'configuration',
      'inputLedger',
      'inputs',
      'runner',
      'schemaVersion',
      'securityProfile',
      'state',
      'storage',
    ],
    'prepared request'
  );
  if (
    request.schemaVersion !== 2 ||
    request.state !== 'PREPARED' ||
    !RUNNERS.has(request.runner) ||
    !CAMPAIGN_PATTERN.test(request.campaignId)
  ) {
    throw new Error('prepared request has an unsupported schema or identity');
  }
  validateConfiguration(request.configuration, request.runner);
  if (
    canonicalJson(request.securityProfile) !==
    canonicalJson(SECURITY_PROFILES[request.runner])
  ) {
    throw new Error('prepared request security profile is invalid');
  }
  verifyStorageRecord(root, request);
  verifyInputLedger(root, request.inputLedger);
  verifyInputRecords(root, request);
  validateSeedManifest(root, request);
  verifyReadOnlyTree(join(root, 'inputs'), 'prepared input snapshot');
  if (
    process.platform !== 'win32' &&
    ((lstatSync(join(root, INPUT_LEDGER_NAME)).mode & 0o222) !== 0 ||
      (lstatSync(join(root, REQUEST_NAME)).mode & 0o222) !== 0)
  ) {
    throw new Error('prepared request or input ledger remains writable');
  }
  return request;
}

export function prepareFuzzEvidence({
  repositoryRoot = SCRIPT_REPOSITORY_ROOT,
  evidenceRoot,
  workingRoot,
  runner,
  campaignId,
  configuration,
  productionSources,
  harnessSources,
  toolingSources,
  generatedSources = [],
  corpusManifest,
  seedManifest,
  seedCorpus,
}) {
  const repository = resolve(repositoryRoot);
  const root = resolve(evidenceRoot);
  const work = resolve(
    workingRoot ?? join(repository, '.artifacts', 'fuzz', 'tmp')
  );
  if (!RUNNERS.has(runner)) {
    throw new Error(`unsupported fuzz runner: ${runner}`);
  }
  if (!CAMPAIGN_PATTERN.test(campaignId)) {
    throw new Error('campaign ID must use YYYYMMDDTHHMMSSZ');
  }
  validateConfiguration(configuration, runner);
  assertDirectory(repository, 'repository root');
  mkdirSync(work, { recursive: true, mode: 0o700 });
  mkdirSync(root, { recursive: false, mode: 0o700 });
  const storage = validateStorage({
    repositoryRoot: repository,
    evidenceRoot: root,
    workingRoot: work,
    releaseDuration:
      configuration.minimumDurationSeconds >= RELEASE_DURATION_SECONDS,
  });
  const production = snapshotRepositoryFiles(
    repository,
    root,
    'production',
    productionSources
  );
  const harness = snapshotRepositoryFiles(
    repository,
    root,
    'harness',
    harnessSources
  );
  const tooling = snapshotRepositoryFiles(
    repository,
    root,
    'tooling',
    toolingSources
  );
  const generated = snapshotRepositoryFiles(
    repository,
    root,
    'generated',
    generatedSources,
    { required: runner === 'android-detector' }
  );
  const corpusManifestRecord = snapshotRepositoryFiles(
    repository,
    root,
    'corpus-manifest',
    [corpusManifest]
  )[0];
  const seedManifestData = readJson(
    seedManifest,
    'seed transformation manifest'
  );
  if (!Array.isArray(seedManifestData.files)) {
    throw new Error('seed transformation manifest files are missing');
  }
  const seedManifestEntries = normalizedSeedEntries(seedManifestData, runner);
  const seedSourcePaths = [
    ...new Set(
      seedManifestEntries.map(({ source }) => {
        assertSafeRelativePath(source?.repositoryPath, 'seed source path');
        return source.repositoryPath;
      })
    ),
  ].map((repositoryPath) => join(repository, repositoryPath));
  const seedSources = snapshotRepositoryFiles(
    repository,
    root,
    'seed-sources',
    seedSourcePaths
  );
  const seedManifestRecord = snapshotNamedFile(
    seedManifest,
    root,
    'inputs/seed-manifest/seed-manifest.json',
    'seed transformation manifest'
  );
  const corpusRoot = resolve(seedCorpus);
  assertDirectory(corpusRoot, 'seed corpus');
  const seedCorpusRecord = copyTree(
    corpusRoot,
    join(root, 'inputs', 'seed-corpus'),
    'inputs/seed-corpus'
  );
  const inputLedger = writeInputLedger(root);
  const request = {
    schemaVersion: 2,
    state: 'PREPARED',
    runner,
    campaignId,
    configuration,
    securityProfile: SECURITY_PROFILES[runner],
    storage,
    inputLedger,
    inputs: {
      production,
      harness,
      tooling,
      generated,
      corpusManifest: corpusManifestRecord,
      seedManifest: seedManifestRecord,
      seedSources,
      seedCorpus: seedCorpusRecord,
    },
  };
  writeExclusiveJson(join(root, REQUEST_NAME), request);
  makeTreeReadOnly(join(root, 'inputs'));
  chmodSync(join(root, INPUT_LEDGER_NAME), 0o444);
  chmodSync(join(root, REQUEST_NAME), 0o444);
  verifyPreparedInputSnapshot({ evidenceRoot: root });
  return request;
}

function copyArtifact(evidenceRoot, category, label, sourcePath, sourceRoot) {
  if (!SAFE_LABEL_PATTERN.test(label)) {
    throw new Error(`artifact label is invalid: ${label}`);
  }
  const source = resolve(sourcePath);
  const resolvedSource = realpathSync(source);
  if (
    !isWithin(sourceRoot, resolvedSource) ||
    statSync(sourceRoot).dev !== statSync(resolvedSource).dev
  ) {
    throw new Error(
      `artifact source must remain inside the retained fuzz working root: ${label}`
    );
  }
  const metadata = lstatSync(source);
  if (metadata.isSymbolicLink()) {
    throw new Error(`artifact is a symbolic link: ${label}`);
  }
  const destinationRoot = join(evidenceRoot, category, label);
  if (metadata.isFile()) {
    mkdirSync(dirname(destinationRoot), { recursive: true });
    mkdirSync(destinationRoot, { recursive: false, mode: 0o700 });
    const destination = join(destinationRoot, basename(source));
    copyFileSync(source, destination, constants.COPYFILE_EXCL);
    if (metadata.size === 0) throw new Error(`artifact is empty: ${label}`);
    return {
      label,
      kind: 'file',
      ...treeIdentity(destinationRoot, `${category}/${label}`),
    };
  }
  if (!metadata.isDirectory()) {
    throw new Error(`artifact is not a file or directory: ${label}`);
  }
  return {
    label,
    kind: 'directory',
    ...copyTree(source, destinationRoot, `${category}/${label}`),
  };
}

function artifactSetSha256(artifacts) {
  return sha256Bytes(
    artifacts
      .map(
        (artifact) =>
          `${artifact.label} ${artifact.kind} ${artifact.treeSha256} ${String(artifact.fileCount)} ${String(artifact.bytes)}\n`
      )
      .join('')
  );
}

function validateExecutionRequest(execution, runner) {
  assertExactObjectKeys(
    execution,
    ['entrypoint', 'launcher'],
    'execution request'
  );
  const expected = EXECUTION_PROFILES[runner];
  if (
    execution.launcher !== expected.launcher ||
    execution.entrypoint !== expected.entrypoint.split('/').at(-1)
  ) {
    throw new Error('execution request does not match its runner profile');
  }
}

function validateExecutionContract(execution, runner) {
  if (canonicalJson(execution) !== canonicalJson(EXECUTION_PROFILES[runner])) {
    throw new Error('execution contract does not match its runner profile');
  }
  return execution;
}

export function stageFuzzArtifacts({
  evidenceRoot,
  builtArtifacts,
  execution,
}) {
  const root = resolve(evidenceRoot);
  const request = verifyPreparedInputSnapshot({ evidenceRoot: root });
  const working = retainedWorkingRoot(root, request);
  validateExecutionRequest(execution, request.runner);
  if (!Array.isArray(builtArtifacts) || builtArtifacts.length !== 1) {
    throw new Error('exactly one fuzz execution artifact is required');
  }
  const labels = new Set();
  const stagedArtifacts = builtArtifacts
    .map(({ label, path }) => {
      if (labels.has(label))
        throw new Error(`duplicate artifact label: ${label}`);
      labels.add(label);
      return copyArtifact(root, 'staged', label, path, working);
    })
    .sort((left, right) => utf8Compare(left.label, right.label));
  const executionProfile = EXECUTION_PROFILES[request.runner];
  if (
    stagedArtifacts[0].label !== executionProfile.artifactLabel ||
    stagedArtifacts[0].kind !== executionProfile.artifactKind
  ) {
    throw new Error('staged artifact does not match its runner profile');
  }
  const manifest = {
    schemaVersion: 2,
    state: 'STAGED',
    runner: request.runner,
    campaignId: request.campaignId,
    requestSha256: sha256File(join(root, REQUEST_NAME)),
    inputLedgerSha256: request.inputLedger.sha256,
    preExecutionStorageAttestation: captureCurrentStorageAttestation(
      root,
      request
    ),
    artifactSetSha256: artifactSetSha256(stagedArtifacts),
    stagedArtifacts,
    execution: executionProfile,
  };
  writeExclusiveJson(join(root, EXECUTION_NAME), manifest);
  makeTreeReadOnly(join(root, 'staged'));
  chmodSync(join(root, EXECUTION_NAME), 0o444);
  verifyStagedExecution(root, request);
  return manifest;
}

function verifyStagedExecution(root, request) {
  const path = join(root, EXECUTION_NAME);
  assertRegularFile(path, 'staged execution manifest');
  const execution = readJson(path, 'staged execution manifest');
  assertExactObjectKeys(
    execution,
    [
      'artifactSetSha256',
      'campaignId',
      'execution',
      'inputLedgerSha256',
      'preExecutionStorageAttestation',
      'requestSha256',
      'runner',
      'schemaVersion',
      'stagedArtifacts',
      'state',
    ],
    'staged execution manifest'
  );
  if (
    execution.schemaVersion !== 2 ||
    execution.state !== 'STAGED' ||
    execution.runner !== request.runner ||
    execution.campaignId !== request.campaignId ||
    execution.requestSha256 !== sha256File(join(root, REQUEST_NAME)) ||
    execution.inputLedgerSha256 !== request.inputLedger.sha256
  ) {
    throw new Error('staged execution identity is invalid');
  }
  validateExecutionContract(execution.execution, request.runner);
  verifyPhaseStorageAttestation(
    request,
    execution.preExecutionStorageAttestation,
    'pre-execution storage record'
  );
  if (
    !Array.isArray(execution.stagedArtifacts) ||
    execution.stagedArtifacts.length !== 1
  ) {
    throw new Error('staged execution must contain exactly one artifact');
  }
  const profile = EXECUTION_PROFILES[request.runner];
  const labels = new Set();
  for (const artifact of execution.stagedArtifacts) {
    assertExactObjectKeys(
      artifact,
      ['bytes', 'fileCount', 'files', 'kind', 'label', 'treeSha256'],
      'staged artifact record'
    );
    if (
      !SAFE_LABEL_PATTERN.test(artifact.label) ||
      labels.has(artifact.label) ||
      artifact.label !== profile.artifactLabel ||
      artifact.kind !== profile.artifactKind
    ) {
      throw new Error('staged artifact labels are invalid');
    }
    labels.add(artifact.label);
    verifyTreeRecord(root, artifact, `staged artifact ${artifact.label}`, {
      expectedPrefix: `staged/${artifact.label}`,
      expectedKind: profile.artifactKind,
    });
  }
  const stagedNames = readdirSync(join(root, 'staged')).sort(utf8Compare);
  if (canonicalJson(stagedNames) !== canonicalJson([profile.artifactLabel])) {
    throw new Error('staged root inventory contains an unrecorded artifact');
  }
  const artifact = execution.stagedArtifacts[0];
  if (profile.launcher === 'node-supervised-native-executable') {
    const supervisorRecord = request.inputs.tooling.find(
      ({ snapshotPath }) => snapshotPath === profile.supervisorPath
    );
    if (!supervisorRecord) {
      throw new Error(
        'native startup supervisor is not a retained tooling input'
      );
    }
    verifyFileRecord(root, supervisorRecord, 'native startup supervisor');
  }
  if (
    ['native-executable', 'node-supervised-native-executable'].includes(
      profile.launcher
    )
  ) {
    if (
      artifact.files.length !== 1 ||
      artifact.files[0].path !== profile.entrypoint
    ) {
      throw new Error('native entrypoint is not the exact staged executable');
    }
  } else {
    const orderPath = join(root, profile.classpathOrderPath);
    assertRegularFile(orderPath, 'staged classpath order');
    const orderSource = readFileSync(orderPath, 'utf8');
    if (!orderSource.endsWith('\n')) {
      throw new Error('staged classpath order must end with a newline');
    }
    const entries = orderSource.trimEnd().split('\n');
    for (const entry of entries) {
      if (!SAFE_LABEL_PATTERN.test(entry) || entry === 'classpath-order.txt') {
        throw new Error('staged classpath order contains an unsafe entry');
      }
    }
    const actualEntries = readdirSync(
      join(root, 'staged', profile.artifactLabel)
    )
      .filter((name) => name !== 'classpath-order.txt')
      .sort(utf8Compare);
    if (
      new Set(entries).size !== entries.length ||
      canonicalJson([...entries].sort(utf8Compare)) !==
        canonicalJson(actualEntries)
    ) {
      throw new Error(
        'staged classpath order does not exactly bind every retained entry'
      );
    }
  }
  if (
    artifactSetSha256(execution.stagedArtifacts) !== execution.artifactSetSha256
  ) {
    throw new Error('staged artifact-set digest is invalid');
  }
  verifyReadOnlyTree(join(root, 'staged'), 'staged execution');
  if (process.platform !== 'win32' && (lstatSync(path).mode & 0o222) !== 0) {
    throw new Error('staged execution manifest remains writable');
  }
  return execution;
}

function parseHeader(log, name) {
  const matches = [
    ...log.matchAll(new RegExp(`^${name}=([^\\r\\n]+)$`, 'gmu')),
  ];
  if (matches.length !== 1) {
    throw new Error(`campaign log must contain exactly one ${name} header`);
  }
  return matches[0][1];
}

function parsePositiveInteger(value, label) {
  if (!/^[1-9][0-9]*$/u.test(value)) throw new Error(`${label} is invalid`);
  return validateInteger(Number(value), label, {
    maximum: Number.MAX_SAFE_INTEGER,
    minimum: 1,
  });
}

function parseNonNegativeInteger(
  value,
  label,
  maximum = Number.MAX_SAFE_INTEGER
) {
  if (!/^[0-9]+$/u.test(value)) throw new Error(`${label} is invalid`);
  return validateInteger(Number(value), label, { maximum });
}

function parseFiniteSeconds(value, label) {
  if (!/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/u.test(value)) {
    throw new Error(`${label} is invalid`);
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 172_800) {
    throw new Error(`${label} is out of bounds`);
  }
  return parsed;
}

function parseLibFuzzerByteCount(value, unit, label) {
  const amount = parsePositiveInteger(value, label);
  const factors = new Map([
    ['b', 1],
    ['kb', 1024],
    ['mb', 1024 * 1024],
    ['gb', 1024 * 1024 * 1024],
  ]);
  const factor = factors.get(unit.toLowerCase());
  if (!factor || amount > Math.floor(Number.MAX_SAFE_INTEGER / factor)) {
    throw new Error(`${label} is out of bounds`);
  }
  return amount * factor;
}

function parseExactSecurityHeaders(runner, log) {
  const profile = SECURITY_PROFILES[runner];
  const expected = {
    RANDOM_SEED: profile.randomSeed,
    MAX_INPUT_BYTES: String(profile.maximumInputBytes),
    SOURCE_INVARIANT: profile.sourceInvariant,
    TARGET_TEMP_POLICY: profile.targetTemporaryStorage,
  };
  if (profile.perInputTimeoutSeconds !== undefined) {
    expected.PER_INPUT_TIMEOUT_SECONDS = String(profile.perInputTimeoutSeconds);
  }
  if (profile.maximumPeakRssBytes !== undefined) {
    expected.MAX_PEAK_RSS_BYTES = String(profile.maximumPeakRssBytes);
  }
  if (profile.sanitizerRecovery !== undefined) {
    expected.SANITIZER_RECOVERY = profile.sanitizerRecovery;
  }
  for (const [name, value] of Object.entries(expected)) {
    if (parseHeader(log, name) !== value) {
      throw new Error(`campaign ${name} does not match its security profile`);
    }
  }
  const findings = parseNonNegativeInteger(
    parseHeader(log, 'FUZZ_SECURITY_FINDINGS'),
    'security findings'
  );
  const reproducers = parseNonNegativeInteger(
    parseHeader(log, 'FUZZ_CURRENT_REPRODUCERS'),
    'current reproducers'
  );
  return {
    securityFindings: findings,
    currentReproducers: reproducers,
    terminalResult: parseHeader(log, 'FUZZ_RESULT'),
  };
}

function requireExactSecurityHeaders(runner, log) {
  const security = parseExactSecurityHeaders(runner, log);
  if (
    security.securityFindings !== 0 ||
    security.currentReproducers !== 0 ||
    security.terminalResult !== 'PASS'
  ) {
    throw new Error('campaign terminal security result is not a clean pass');
  }
  return {
    securityFindings: security.securityFindings,
    currentReproducers: security.currentReproducers,
  };
}

function hasSanitizerSignal(log) {
  const patterns = [
    /\b(?:AddressSanitizer|UndefinedBehaviorSanitizer|MemorySanitizer|ThreadSanitizer|LeakSanitizer|HWAddressSanitizer)\b/iu,
    /\b(?:ASan|LSan|UBSan|TSan|MSan|HWASan)\b/iu,
    /\bruntime error:/iu,
    /\bdeadly\s*signal\b/iu,
    /\bTest unit written to\b/iu,
    /\blibFuzzer:\s*(?:timeout|out[- ]of[- ]memory|deadly signal)/iu,
    /\bFuzzerSecurityIssue(?:Low|Medium|High|Critical)?\b/iu,
  ];
  return patterns.some((pattern) => pattern.test(log));
}

function rejectSanitizerSignals(log) {
  if (
    hasSanitizerSignal(log) ||
    /^FILTER_FINDINGS=[1-9][0-9]*$/imu.test(log) ||
    /^FUZZ_SECURITY_FINDINGS=[1-9][0-9]*$/imu.test(log)
  ) {
    throw new Error(
      'campaign log contains a crash, sanitizer, timeout, or finding marker'
    );
  }
}

function validateCampaignIdentityHeaders(
  runner,
  log,
  configuration,
  campaignId,
  stagedArtifactsSha256
) {
  if (!RUNNERS.has(runner))
    throw new Error(`unsupported fuzz runner: ${runner}`);
  validateConfiguration(configuration, runner);
  if (!CAMPAIGN_PATTERN.test(campaignId)) {
    throw new Error('campaign ID must use YYYYMMDDTHHMMSSZ');
  }
  if (!SHA256_PATTERN.test(stagedArtifactsSha256)) {
    throw new Error('staged artifact-set digest is invalid');
  }
  if (typeof log !== 'string' || log.length === 0) {
    throw new Error('campaign log is empty');
  }
  if (parseHeader(log, 'CAMPAIGN_STARTED_UTC') !== campaignId) {
    throw new Error(
      'campaign log identity does not match the prepared request'
    );
  }
  const requested = parsePositiveInteger(
    parseHeader(log, 'REQUESTED_MUTATIONS'),
    'logged requested mutations'
  );
  const minimumDurationSeconds = parseNonNegativeInteger(
    parseHeader(log, 'MINIMUM_DURATION_SECONDS'),
    'logged minimum duration',
    86_400
  );
  if (
    requested !== configuration.requestedMutations ||
    minimumDurationSeconds !== configuration.minimumDurationSeconds ||
    parseHeader(log, 'FUZZ_ENGINE') !== configuration.engine ||
    parseHeader(log, 'SANITIZER') !== configuration.sanitizer ||
    parseHeader(log, 'COVERAGE') !== configuration.coverage ||
    parseHeader(log, 'STAGED_ARTIFACTS_SHA256') !== stagedArtifactsSha256
  ) {
    throw new Error('campaign log configuration does not match its request');
  }
  return { requested, minimumDurationSeconds };
}

export function parseCampaignResult(
  runner,
  log,
  configuration,
  campaignId,
  stagedArtifactsSha256
) {
  const { requested, minimumDurationSeconds } = validateCampaignIdentityHeaders(
    runner,
    log,
    configuration,
    campaignId,
    stagedArtifactsSha256
  );
  if (
    parseNonNegativeInteger(
      parseHeader(log, 'FUZZ_PROCESS_EXIT_CODE'),
      'fuzz process exit code',
      255
    ) !== 0
  ) {
    throw new Error('passing campaign records a non-zero process exit');
  }
  rejectSanitizerSignals(log);
  const security = requireExactSecurityHeaders(runner, log);
  let result;
  if (runner === 'android-detector') {
    const terminalMatches = [
      ...log.matchAll(
        /^#([0-9]+)\s+DONE\s+cov:\s*([0-9]+)\s+ft:\s*([0-9]+)\s+corp:\s*([0-9]+)\/([0-9]+)(b|kb|mb|gb)\s+lim:\s*([0-9]+)\s+exec\/s:\s*([0-9]+)\s+rss:\s*([0-9]+)(b|kb|mb|gb)$/gimu
      ),
    ];
    const runMatches = [
      ...log.matchAll(/Done ([0-9]+) runs? in ([0-9]+) second\(s\)/giu),
    ];
    const elapsedMatches = [
      ...log.matchAll(
        /Android detector fuzz elapsed ([0-9]+(?:\.[0-9]+)?) seconds \(minimum ([0-9]+) seconds\)/giu
      ),
    ];
    if (
      terminalMatches.length !== 1 ||
      runMatches.length !== 1 ||
      elapsedMatches.length !== 1
    ) {
      throw new Error(
        'Android campaign log is missing its full terminal result'
      );
    }
    const executedMutations = parsePositiveInteger(
      runMatches[0][1],
      'Android executed mutations'
    );
    const engineDurationSeconds = parseNonNegativeInteger(
      runMatches[0][2],
      'Android engine duration',
      172_800
    );
    const measuredDurationSeconds = parseFiniteSeconds(
      elapsedMatches[0][1],
      'Android measured duration'
    );
    const terminalMutations = parsePositiveInteger(
      terminalMatches[0][1],
      'Android terminal mutations'
    );
    const coverageEdges = parsePositiveInteger(
      terminalMatches[0][2],
      'Android coverage edges'
    );
    const features = parsePositiveInteger(
      terminalMatches[0][3],
      'Android coverage features'
    );
    const corpusInputs = parsePositiveInteger(
      terminalMatches[0][4],
      'Android corpus inputs'
    );
    const corpusBytes = parseLibFuzzerByteCount(
      terminalMatches[0][5],
      terminalMatches[0][6],
      'Android corpus bytes'
    );
    const inputLimitBytes = parsePositiveInteger(
      terminalMatches[0][7],
      'Android terminal input limit'
    );
    const executionsPerSecond = parseNonNegativeInteger(
      terminalMatches[0][8],
      'Android executions per second',
      1_000_000_000_000
    );
    const peakRssBytes = parseLibFuzzerByteCount(
      terminalMatches[0][9],
      terminalMatches[0][10],
      'Android peak RSS'
    );
    if (
      Number(elapsedMatches[0][2]) !== minimumDurationSeconds ||
      terminalMutations !== executedMutations ||
      (minimumDurationSeconds > 0 &&
        engineDurationSeconds < minimumDurationSeconds) ||
      features < coverageEdges ||
      corpusBytes >
        corpusInputs * SECURITY_PROFILES[runner].maximumInputBytes ||
      inputLimitBytes > SECURITY_PROFILES[runner].maximumInputBytes ||
      peakRssBytes > SECURITY_PROFILES[runner].maximumPeakRssBytes
    ) {
      throw new Error('Android terminal result violates its contract');
    }
    result = {
      executedMutations,
      measuredDurationSeconds,
      engineDurationSeconds,
      coverageEdges,
      features,
      corpusInputs,
      corpusBytes,
      inputLimitBytes,
      executionsPerSecond,
      peakRssBytes,
      ...security,
    };
  } else if (runner === 'ios-detector') {
    const startupReadyMatches = [
      ...log.matchAll(/^IOS_FUZZ_RUNTIME_READY=1$/gmu),
    ];
    const matches = [
      ...log.matchAll(
        /Coverage-guided detector fuzz passed ([0-9]+) mutations \(requested >=([0-9]+), duration >=([0-9]+)s\); corpus=([0-9]+), novel=([0-9]+), edges=([0-9]+)\/([0-9]+), peakRSSBytes=([0-9]+), elapsed=([0-9]+(?:\.[0-9]+)?)s/gu
      ),
    ];
    if (startupReadyMatches.length !== 1 || matches.length !== 1) {
      throw new Error('iOS campaign log is missing its full terminal result');
    }
    const executedMutations = parsePositiveInteger(
      matches[0][1],
      'iOS executed mutations'
    );
    const corpusInputs = parsePositiveInteger(
      matches[0][4],
      'iOS corpus inputs'
    );
    const novelInputs = parsePositiveInteger(matches[0][5], 'iOS novel inputs');
    const coverageEdges = parsePositiveInteger(
      matches[0][6],
      'iOS coverage edges'
    );
    const totalEdges = parsePositiveInteger(matches[0][7], 'iOS total edges');
    const peakRssBytes = parsePositiveInteger(matches[0][8], 'iOS peak RSS');
    const measuredDurationSeconds = parseFiniteSeconds(
      matches[0][9],
      'iOS measured duration'
    );
    if (
      Number(matches[0][2]) !== requested ||
      Number(matches[0][3]) !== minimumDurationSeconds ||
      coverageEdges < 60 ||
      totalEdges < coverageEdges ||
      peakRssBytes > SECURITY_PROFILES['ios-detector'].maximumPeakRssBytes
    ) {
      throw new Error(
        'iOS terminal result violates its coverage or memory contract'
      );
    }
    result = {
      executedMutations,
      measuredDurationSeconds,
      corpusInputs,
      novelInputs,
      coverageEdges,
      totalEdges,
      peakRssBytes,
      ...security,
    };
  } else {
    const matches = [
      ...log.matchAll(
        /Bridge fuzz coverage: ([0-9]+) -> ([0-9]+)\/([0-9]+) counters; retained ([0-9]+) new inputs from ([0-9]+) mutations; elapsed ([0-9]+(?:\.[0-9]+)?) seconds/gu
      ),
    ];
    if (matches.length !== 1) {
      throw new Error(
        'bridge campaign log is missing its full terminal result'
      );
    }
    const initialCoverage = parsePositiveInteger(
      matches[0][1],
      'bridge initial coverage'
    );
    const coverageEdges = parsePositiveInteger(
      matches[0][2],
      'bridge coverage edges'
    );
    const totalEdges = parsePositiveInteger(
      matches[0][3],
      'bridge total edges'
    );
    const novelInputs = parsePositiveInteger(
      matches[0][4],
      'bridge novel inputs'
    );
    const executedMutations = parsePositiveInteger(
      matches[0][5],
      'bridge executed mutations'
    );
    const measuredDurationSeconds = parseFiniteSeconds(
      matches[0][6],
      'bridge measured duration'
    );
    if (coverageEdges <= initialCoverage || totalEdges < coverageEdges) {
      throw new Error('bridge terminal result violates its coverage contract');
    }
    result = {
      executedMutations,
      measuredDurationSeconds,
      initialCoverage,
      coverageEdges,
      totalEdges,
      novelInputs,
      ...security,
    };
  }
  if (result.executedMutations < requested) {
    throw new Error('campaign executed fewer mutations than requested');
  }
  if (result.measuredDurationSeconds < minimumDurationSeconds) {
    throw new Error('campaign completed before its minimum duration');
  }
  return result;
}

export function parseCampaignFailure(
  runner,
  log,
  configuration,
  campaignId,
  stagedArtifactsSha256
) {
  validateCampaignIdentityHeaders(
    runner,
    log,
    configuration,
    campaignId,
    stagedArtifactsSha256
  );
  const security = parseExactSecurityHeaders(runner, log);
  const processExitCode = parseNonNegativeInteger(
    parseHeader(log, 'FUZZ_PROCESS_EXIT_CODE'),
    'fuzz process exit code',
    255
  );
  const sanitizerSignal = hasSanitizerSignal(log);
  if (
    security.terminalResult !== 'FAIL' ||
    security.securityFindings < 1 ||
    (processExitCode === 0 &&
      security.currentReproducers === 0 &&
      !sanitizerSignal)
  ) {
    throw new Error('campaign failure evidence does not prove a failed run');
  }
  return {
    processExitCode,
    sanitizerSignal,
    securityFindings: security.securityFindings,
    currentReproducers: security.currentReproducers,
  };
}

function copyOutputArtifacts(root, artifacts, sourceRoot) {
  if (!Array.isArray(artifacts))
    throw new Error('output artifacts are invalid');
  const labels = new Set();
  return artifacts
    .map(({ label, path }) => {
      if (labels.has(label))
        throw new Error(`duplicate output label: ${label}`);
      labels.add(label);
      return copyArtifact(root, 'outputs', label, path, sourceRoot);
    })
    .sort((left, right) => utf8Compare(left.label, right.label));
}

export function finalizeFuzzEvidence({
  evidenceRoot,
  logPath,
  toolchainPath,
  outputArtifacts = [],
  status = 'PASS',
}) {
  const root = resolve(evidenceRoot);
  const request = verifyPreparedInputSnapshot({ evidenceRoot: root });
  const working = retainedWorkingRoot(root, request);
  const execution = verifyStagedExecution(root, request);
  const resolvedLog = resolve(logPath);
  if (resolvedLog !== join(root, LOG_NAME)) {
    throw new Error(`campaign log must be retained as ${LOG_NAME}`);
  }
  assertRegularFile(resolvedLog, 'campaign log');
  if (!['PASS', 'FAIL'].includes(status)) {
    throw new Error('campaign status must be PASS or FAIL');
  }
  const log = readFileSync(resolvedLog, 'utf8');
  const result =
    status === 'PASS'
      ? parseCampaignResult(
          request.runner,
          log,
          request.configuration,
          request.campaignId,
          execution.artifactSetSha256
        )
      : parseCampaignFailure(
          request.runner,
          log,
          request.configuration,
          request.campaignId,
          execution.artifactSetSha256
        );
  const requiredOutput =
    status === 'FAIL'
      ? 'failure-artifacts'
      : {
          'android-detector': 'android-runtime-corpus',
          'ios-detector': 'ios-coverage-profile',
          'libreoffice-bridge': 'bridge-retained-corpus',
        }[request.runner];
  if (
    !Array.isArray(outputArtifacts) ||
    outputArtifacts.length !== 1 ||
    outputArtifacts[0]?.label !== requiredOutput
  ) {
    throw new Error(
      `exactly one ${requiredOutput} campaign output is required`
    );
  }
  const toolchainSource = resolve(toolchainPath);
  assertRetainedWorkProduct(
    root,
    request,
    toolchainSource,
    'toolchain identity'
  );
  assertRegularFile(toolchainSource, 'toolchain identity');
  if (
    lstatSync(toolchainSource).size === 0 ||
    lstatSync(toolchainSource).size > 1_048_576
  ) {
    throw new Error('toolchain identity must contain 1 through 1048576 bytes');
  }
  const toolchainDestination = join(root, TOOLCHAIN_NAME);
  copyFileSync(toolchainSource, toolchainDestination, constants.COPYFILE_EXCL);
  chmodSync(toolchainDestination, 0o444);
  const outputs = copyOutputArtifacts(root, outputArtifacts, working);
  if (outputs.length > 0) makeTreeReadOnly(join(root, 'outputs'));
  const postExecutionStorageAttestation = captureCurrentStorageAttestation(
    root,
    request
  );
  const manifest = {
    schemaVersion: 2,
    status,
    runner: request.runner,
    campaignId: request.campaignId,
    request: {
      path: REQUEST_NAME,
      bytes: lstatSync(join(root, REQUEST_NAME)).size,
      sha256: sha256File(join(root, REQUEST_NAME)),
    },
    inputLedger: request.inputLedger,
    execution: {
      path: EXECUTION_NAME,
      bytes: lstatSync(join(root, EXECUTION_NAME)).size,
      sha256: sha256File(join(root, EXECUTION_NAME)),
      artifactSetSha256: execution.artifactSetSha256,
    },
    configuration: request.configuration,
    securityProfile: request.securityProfile,
    postExecutionStorageAttestation,
    result,
    inputSnapshotReverifiedAfterCampaign: true,
    stagedArtifactsReverifiedAfterCampaign: true,
    outputArtifacts: outputs,
    toolchain: {
      path: TOOLCHAIN_NAME,
      bytes: lstatSync(toolchainDestination).size,
      sha256: sha256File(toolchainDestination),
    },
    log: {
      path: LOG_NAME,
      bytes: lstatSync(resolvedLog).size,
      sha256: sha256File(resolvedLog),
    },
    releaseDurationSatisfied:
      status === 'PASS' &&
      request.configuration.minimumDurationSeconds >=
        RELEASE_DURATION_SECONDS &&
      result.measuredDurationSeconds >= RELEASE_DURATION_SECONDS,
  };
  writeExclusiveJson(join(root, MANIFEST_NAME), manifest);
  sealEvidenceTree(root);
  verifyFuzzEvidence({
    evidenceRoot: root,
    requiredDurationSeconds:
      status === 'PASS' ? request.configuration.minimumDurationSeconds : 0,
  });
  return manifest;
}

function retainedEvidenceFiles(root) {
  return walkRegularFiles(root)
    .map(({ relativePath }) => relativePath)
    .filter((path) => path !== EVIDENCE_LEDGER_NAME)
    .sort(utf8Compare);
}

function verifyEvidenceLedger(root) {
  const ledgerPath = join(root, EVIDENCE_LEDGER_NAME);
  assertRegularFile(ledgerPath, 'evidence ledger');
  const source = readFileSync(ledgerPath, 'utf8');
  if (!source.endsWith('\n')) {
    throw new Error('evidence ledger must end with a newline');
  }
  const seen = new Set();
  for (const [index, line] of source.trimEnd().split('\n').entries()) {
    const match = /^([0-9a-f]{64})[ ]{2}[.][/]([^\n]+)$/u.exec(line);
    if (!match) {
      throw new Error(`evidence ledger line ${String(index + 1)} is invalid`);
    }
    const path = assertSafeRelativePath(match[2], 'evidence ledger path');
    if (seen.has(path)) throw new Error(`evidence ledger duplicates ${path}`);
    seen.add(path);
    const file = join(root, path);
    assertRegularFile(file, 'evidence ledger file');
    if (sha256File(file) !== match[1]) {
      throw new Error(`evidence ledger hash mismatch: ${path}`);
    }
  }
  if (
    JSON.stringify(retainedEvidenceFiles(root)) !==
    JSON.stringify([...seen].sort(utf8Compare))
  ) {
    throw new Error(
      'evidence ledger inventory does not match the retained tree'
    );
  }
}

export function verifyFuzzEvidence({
  evidenceRoot,
  requiredDurationSeconds = 0,
}) {
  validateInteger(requiredDurationSeconds, 'required duration seconds', {
    maximum: 86_400,
  });
  const root = resolve(evidenceRoot);
  assertDirectory(root, 'evidence root');
  verifyEvidenceLedger(root);
  const request = verifyPreparedInputSnapshot({ evidenceRoot: root });
  const execution = verifyStagedExecution(root, request);
  const manifest = readJson(
    join(root, MANIFEST_NAME),
    'fuzz evidence manifest'
  );
  assertExactObjectKeys(
    manifest,
    [
      'campaignId',
      'configuration',
      'execution',
      'inputLedger',
      'inputSnapshotReverifiedAfterCampaign',
      'log',
      'outputArtifacts',
      'postExecutionStorageAttestation',
      'releaseDurationSatisfied',
      'request',
      'result',
      'runner',
      'schemaVersion',
      'securityProfile',
      'stagedArtifactsReverifiedAfterCampaign',
      'status',
      'toolchain',
    ],
    'fuzz evidence manifest'
  );
  if (
    manifest.schemaVersion !== 2 ||
    !['PASS', 'FAIL'].includes(manifest.status) ||
    manifest.runner !== request.runner ||
    manifest.campaignId !== request.campaignId ||
    manifest.inputSnapshotReverifiedAfterCampaign !== true ||
    manifest.stagedArtifactsReverifiedAfterCampaign !== true
  ) {
    throw new Error('fuzz evidence manifest identity is invalid');
  }
  verifyPhaseStorageAttestation(
    request,
    manifest.postExecutionStorageAttestation,
    'post-execution storage record'
  );
  assertExactObjectKeys(
    manifest.request,
    ['bytes', 'path', 'sha256'],
    'prepared request record'
  );
  assertExactObjectKeys(
    manifest.execution,
    ['artifactSetSha256', 'bytes', 'path', 'sha256'],
    'execution manifest record'
  );
  assertExactObjectKeys(
    manifest.toolchain,
    ['bytes', 'path', 'sha256'],
    'toolchain record'
  );
  assertExactObjectKeys(
    manifest.log,
    ['bytes', 'path', 'sha256'],
    'campaign log record'
  );
  if (
    manifest.request.path !== REQUEST_NAME ||
    manifest.execution.path !== EXECUTION_NAME ||
    manifest.toolchain.path !== TOOLCHAIN_NAME ||
    manifest.log.path !== LOG_NAME
  ) {
    throw new Error('fuzz evidence fixed artifact paths are invalid');
  }
  verifyFileRecord(root, manifest.request, 'prepared request');
  verifyFileRecord(root, manifest.execution, 'staged execution manifest');
  verifyFileRecord(root, manifest.toolchain, 'toolchain identity');
  verifyFileRecord(root, manifest.log, 'campaign log');
  if (
    manifest.request.sha256 !== sha256File(join(root, REQUEST_NAME)) ||
    manifest.execution.sha256 !== sha256File(join(root, EXECUTION_NAME)) ||
    manifest.execution.artifactSetSha256 !== execution.artifactSetSha256 ||
    canonicalJson(manifest.inputLedger) !==
      canonicalJson(request.inputLedger) ||
    canonicalJson(manifest.configuration) !==
      canonicalJson(request.configuration) ||
    canonicalJson(manifest.securityProfile) !==
      canonicalJson(request.securityProfile)
  ) {
    throw new Error('fuzz evidence manifest does not match its anchors');
  }
  if (
    !Array.isArray(manifest.outputArtifacts) ||
    manifest.outputArtifacts.length !== 1
  ) {
    throw new Error('campaign must contain exactly one output record');
  }
  const requiredOutput =
    manifest.status === 'FAIL'
      ? 'failure-artifacts'
      : {
          'android-detector': 'android-runtime-corpus',
          'ios-detector': 'ios-coverage-profile',
          'libreoffice-bridge': 'bridge-retained-corpus',
        }[request.runner];
  for (const artifact of manifest.outputArtifacts) {
    assertExactObjectKeys(
      artifact,
      ['bytes', 'fileCount', 'files', 'kind', 'label', 'treeSha256'],
      'campaign output record'
    );
    if (
      artifact.label !== requiredOutput ||
      !['file', 'directory'].includes(artifact.kind)
    ) {
      throw new Error('campaign output does not match its runner profile');
    }
    verifyTreeRecord(root, artifact, `campaign output ${artifact.label}`, {
      expectedPrefix: `outputs/${artifact.label}`,
      expectedKind: artifact.kind,
    });
  }
  if (
    canonicalJson(readdirSync(join(root, 'outputs')).sort(utf8Compare)) !==
    canonicalJson([requiredOutput])
  ) {
    throw new Error('campaign outputs contain an unrecorded artifact');
  }
  const log = readFileSync(join(root, manifest.log.path), 'utf8');
  const result =
    manifest.status === 'PASS'
      ? parseCampaignResult(
          request.runner,
          log,
          request.configuration,
          request.campaignId,
          execution.artifactSetSha256
        )
      : parseCampaignFailure(
          request.runner,
          log,
          request.configuration,
          request.campaignId,
          execution.artifactSetSha256
        );
  if (canonicalJson(result) !== canonicalJson(manifest.result)) {
    throw new Error('manifest result does not match the campaign log');
  }
  if (
    requiredDurationSeconds > 0 &&
    (manifest.status !== 'PASS' ||
      request.configuration.minimumDurationSeconds < requiredDurationSeconds ||
      result.measuredDurationSeconds < requiredDurationSeconds)
  ) {
    throw new Error('campaign duration is below the required duration');
  }
  const expectedReleaseDuration =
    manifest.status === 'PASS' &&
    request.configuration.minimumDurationSeconds >= RELEASE_DURATION_SECONDS &&
    result.measuredDurationSeconds >= RELEASE_DURATION_SECONDS;
  if (manifest.releaseDurationSatisfied !== expectedReleaseDuration) {
    throw new Error('release-duration verdict does not match the evidence');
  }
  return manifest;
}

function parseArguments(argv) {
  const command = argv[0];
  if (
    ![
      'seed-manifest',
      'source-list',
      'prepare',
      'verify-inputs',
      'stage',
      'finalize',
      'verify',
    ].includes(command)
  ) {
    throw new Error(
      'usage: verify-fuzz-evidence.mjs <seed-manifest|source-list|prepare|verify-inputs|stage|finalize|verify> [options]'
    );
  }
  const values = new Map();
  for (let index = 1; index < argv.length; index += 2) {
    const option = argv[index];
    const value = argv[index + 1];
    if (!option?.startsWith('--') || value === undefined) {
      throw new Error(
        `invalid or missing value for argument ${String(option)}`
      );
    }
    const name = option.slice(2);
    const current = values.get(name) ?? [];
    current.push(value);
    values.set(name, current);
  }
  const one = (name, required = true) => {
    const entries = values.get(name) ?? [];
    if (entries.length > 1 || (required && entries.length !== 1)) {
      throw new Error(
        `${required ? 'exactly one' : 'at most one'} --${name} is required`
      );
    }
    return entries[0];
  };
  const many = (name) => values.get(name) ?? [];
  return { command, one, many };
}

function numberArgument(value, label) {
  if (!/^[0-9]+$/u.test(value ?? '')) {
    throw new Error(`${label} must be an integer`);
  }
  return Number(value);
}

function parseLabelPaths(values, option = '--binary') {
  return values.map((value) => {
    const separator = value.indexOf('=');
    if (separator <= 0 || separator === value.length - 1) {
      throw new Error(`${option} must use label=/absolute/path`);
    }
    return {
      label: value.slice(0, separator),
      path: value.slice(separator + 1),
    };
  });
}

function parseSeedSources(values) {
  return values.map((value) => {
    const separator = value.indexOf('=');
    if (separator <= 0 || separator === value.length - 1) {
      throw new Error(
        '--seed-source must use relative-seed-path=/absolute/path'
      );
    }
    return {
      seedPath: value.slice(0, separator),
      sourcePath: value.slice(separator + 1),
    };
  });
}

function runCli() {
  const { command, one, many } = parseArguments(process.argv.slice(2));
  if (command === 'seed-manifest') {
    createSeedTransformationManifest({
      runner: one('runner'),
      seedCorpus: one('seed-corpus'),
      outputPath: one('output'),
      seedSources: parseSeedSources(many('seed-source')),
    });
    process.stdout.write('Created exact fuzz seed transformation manifest.\n');
    return;
  }
  if (command === 'source-list') {
    const paths = validateSourceCorpusForCopy({
      manifestPath: one('manifest'),
      sourceRoot: one('source-root'),
    });
    process.stdout.write(`${paths.join('\n')}\n`);
    return;
  }
  const evidenceRoot = one('evidence-root');
  if (command === 'prepare') {
    const request = prepareFuzzEvidence({
      evidenceRoot,
      workingRoot: one('working-root'),
      runner: one('runner'),
      campaignId: one('campaign-id'),
      configuration: {
        requestedMutations: numberArgument(
          one('requested-mutations'),
          'requested mutations'
        ),
        minimumDurationSeconds: numberArgument(
          one('minimum-duration-seconds'),
          'minimum duration seconds'
        ),
        engine: one('engine'),
        sanitizer: one('sanitizer'),
        coverage: one('coverage'),
      },
      productionSources: many('production'),
      harnessSources: many('harness'),
      toolingSources: many('tooling'),
      generatedSources: many('generated'),
      corpusManifest: one('corpus-manifest'),
      seedManifest: one('seed-manifest'),
      seedCorpus: one('seed-corpus'),
    });
    process.stdout.write(
      `Prepared immutable ${request.runner} fuzz inputs at ${resolve(evidenceRoot)}\n`
    );
    return;
  }
  if (command === 'verify-inputs') {
    const request = verifyPreparedInputSnapshot({ evidenceRoot });
    process.stdout.write(
      `Verified pre-build input ledger ${request.inputLedger.sha256}\n`
    );
    return;
  }
  if (command === 'stage') {
    const execution = stageFuzzArtifacts({
      evidenceRoot,
      builtArtifacts: parseLabelPaths(many('binary')),
      execution: {
        launcher: one('launcher'),
        entrypoint: one('entrypoint'),
      },
    });
    process.stdout.write(
      `STAGED_ARTIFACTS_SHA256=${execution.artifactSetSha256}\n`
    );
    return;
  }
  if (command === 'finalize') {
    const manifest = finalizeFuzzEvidence({
      evidenceRoot,
      logPath: one('log'),
      toolchainPath: one('toolchain'),
      outputArtifacts: parseLabelPaths(many('output'), '--output'),
      status: one('status', false) ?? 'PASS',
    });
    process.stdout.write(
      `Finalized ${manifest.runner} fuzz evidence: ${join(resolve(evidenceRoot), MANIFEST_NAME)}\n`
    );
    return;
  }
  const requiredDurationSeconds = numberArgument(
    one('required-duration-seconds', false) ?? '0',
    'required duration seconds'
  );
  const manifest = verifyFuzzEvidence({
    evidenceRoot,
    requiredDurationSeconds,
  });
  process.stdout.write(
    `Verified ${manifest.status} ${manifest.runner} fuzz evidence${manifest.status === 'PASS' ? ` (${String(manifest.result.measuredDurationSeconds)} seconds)` : ''}\n`
  );
}

if (basename(process.argv[1] || '') === 'verify-fuzz-evidence.mjs') {
  try {
    runCli();
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`
    );
    process.exitCode = 65;
  }
}
