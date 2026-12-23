#!/usr/bin/env node

import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

import {
  parseNpmPackReport,
  validatePackageReport,
} from './verify-package-boundary.mjs';

const scriptPath = fileURLToPath(import.meta.url);
const projectRoot = dirname(dirname(scriptPath));
const DEFAULT_OUTPUT = join(
  projectRoot,
  '.artifacts',
  'sbom',
  'react-native-nitro-file-viewer.cdx.json'
);

// Only these development versions were checked. Host apps resolve their own
// peer versions, which may differ from the versions used to build this package.
const MIT_PEERS = new Map([
  ['react', '19.2.8'],
  ['react-native', '0.87.0'],
  ['react-native-nitro-modules', '0.37.1'],
]);
const ANDROID_LICENSES = 'android/src/main/assets/nitro-file-viewer/licenses/';
const COMMONMARK_NOTICE = {
  name: 'nitro-file-viewer:npm-notice',
  value: ANDROID_LICENSES + 'commonmark-0.29.0-BSD-2-Clause.txt',
};
const PDFIUM_NOTICES = [
  'abseil.txt',
  'agg23.txt',
  'bblanchon-pdfium-binaries-MIT.txt',
  'catapult.txt',
  'cpu_features.txt',
  'fast_float.txt',
  'freetype.txt',
  'icu.txt',
  'lcms.txt',
  'libjpeg_turbo.ijg',
  'libjpeg_turbo.md',
  'libopenjpeg.txt',
  'libpng.txt',
  'libunwind.txt',
  'llvm-libc.txt',
  'pdfium.txt',
  'simdutf.txt',
  'zlib.txt',
];

function archiveNotices(directory, files) {
  return files.map((file) => ({
    name: 'nitro-file-viewer:archive-notice',
    value: directory + file,
  }));
}

function officeNotices(platform) {
  const android = platform === 'android';
  const directory = android
    ? 'assets/nitro-file-viewer/notices/'
    : 'NitroFileViewerLibreOfficeResources.bundle/notices/';
  const supplements = [
    'ICU',
    'PDFium-bundled-components',
    'additional-bundled-components',
    'libexttextcat',
    'libpng',
    'libtiff',
  ];
  return archiveNotices(directory, [
    'LibreOffice-COPYING.txt',
    'LibreOffice-LICENSE.html',
    'LibreOffice-LICENSE.txt',
    'LibreOffice-NOTICE.txt',
    'SOURCE-AVAILABILITY.txt',
    ...supplements.map(
      (name) =>
        `supplemental/${android ? 'LibreOffice' : 'Supplement'}-${name}-LICENSE.txt`
    ),
    ...(android
      ? [
          'supplemental/Android-NDK-r27b-libcxx-LICENSE.txt',
          'supplemental/LibreOffice-CoinMP-LICENSE.txt',
        ]
      : ['ios-explicit-hidden-worksheet.patch']),
  ]);
}

function readEnvironmentFile(path) {
  const values = {};
  for (const rawLine of readFileSync(path, 'utf8').split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const separator = line.indexOf('=');
    if (separator <= 0) throw new Error(`invalid metadata line in ${path}`);
    const rawValue = line.slice(separator + 1);
    const quoted = rawValue.match(/^(['"])(.*)\1$/u);
    values[line.slice(0, separator)] = quoted?.[2] ?? rawValue;
  }
  return values;
}

function contentUuid(sha256) {
  const bytes = sha256.slice(0, 32).split('');
  bytes[12] = '5';
  bytes[16] = ['8', '9', 'a', 'b'][Number.parseInt(bytes[16], 16) % 4];
  const value = bytes.join('');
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
  if (!/^\d+$/u.test(epoch)) {
    throw new Error('SOURCE_DATE_EPOCH must contain whole Unix seconds');
  }
  return new Date(Number(epoch) * 1_000).toISOString();
}

export function createCoreBom({
  archiveSha256,
  enginePin,
  pdfiumPin,
  packageManifest,
  runtimeArtifactPin,
  runtimeDistribution,
  timestamp,
}) {
  if (!/^[a-f0-9]{64}$/u.test(archiveSha256)) {
    throw new Error('archiveSha256 must be a lowercase SHA-256 digest');
  }
  for (const key of [
    'ENGINE_REPOSITORY',
    'ENGINE_REVISION',
    'CURL_VERSION',
    'SECURITY_PATCH_SHA256',
    'ANDROID_COMPAT_PATCH_SHA256',
    'ANDROID_PACKAGING_PATCH_SET_SHA256',
    'ANDROID_PACKAGING_NDK_REVISION',
    'ANDROID_NDK_REVISION',
    'IOS_COMPAT_PATCH_SHA256',
  ]) {
    if (!enginePin[key]) throw new Error(`LibreOffice pin is missing ${key}`);
  }
  if (!/^[a-f0-9]{64}$/u.test(enginePin.ANDROID_PACKAGING_PATCH_SET_SHA256)) {
    throw new Error(
      'LibreOffice pin ANDROID_PACKAGING_PATCH_SET_SHA256 must contain a lowercase SHA-256 digest'
    );
  }
  for (const key of [
    'ANDROID_PACKAGING_NDK_REVISION',
    'ANDROID_NDK_REVISION',
  ]) {
    if (!/^\d+\.\d+\.\d+$/u.test(enginePin[key])) {
      throw new Error(
        `LibreOffice pin ${key} must contain an exact Android NDK revision`
      );
    }
  }
  if (
    enginePin.ANDROID_PACKAGING_NDK_REVISION !== enginePin.ANDROID_NDK_REVISION
  ) {
    throw new Error(
      'LibreOffice Android packaging NDK revision must exactly match ANDROID_NDK_REVISION'
    );
  }
  for (const key of [
    'ARTIFACT_GROUP',
    'ARTIFACT_NAME',
    'ARTIFACT_VERSION',
    'ARTIFACT_SHA256',
    'SOURCE_REPOSITORY',
    'SOURCE_REVISION',
    'LICENSE_EXPRESSION',
  ]) {
    if (!pdfiumPin[key]) throw new Error(`Pdfium pin is missing ${key}`);
  }
  if (!/^[a-f0-9]{64}$/u.test(pdfiumPin.ARTIFACT_SHA256)) {
    throw new Error(
      'Pdfium artifact pin must contain a lowercase SHA-256 digest'
    );
  }
  for (const key of [
    'RUNTIME_VERSION',
    'IOS_ARCHIVE_SHA256',
    'IOS_PODSPEC_SHA256',
    'IOS_SBOM_SHA256',
    'IOS_PROVENANCE_SHA256',
    'ANDROID_AAR_SHA256',
    'ANDROID_SBOM_SHA256',
    'ANDROID_PROVENANCE_SHA256',
  ]) {
    if (!runtimeArtifactPin[key])
      throw new Error(`native runtime artifact pin is missing ${key}`);
  }
  for (const key of [
    'ANDROID_RUNTIME_GROUP',
    'ANDROID_RUNTIME_ARTIFACT',
    'IOS_RUNTIME_POD',
    'ANDROID_MIN_API',
  ]) {
    if (!runtimeDistribution[key])
      throw new Error(`native runtime distribution is missing ${key}`);
  }
  if (runtimeArtifactPin.RUNTIME_VERSION !== packageManifest.version) {
    throw new Error(
      'native runtime version must exactly match the npm package version'
    );
  }
  for (const [key, value] of Object.entries(runtimeArtifactPin)) {
    if (key !== 'RUNTIME_VERSION' && !/^[a-f0-9]{64}$/u.test(value)) {
      throw new Error(
        `native runtime artifact pin ${key} must contain a lowercase SHA-256 digest`
      );
    }
  }
  if (runtimeDistribution.ANDROID_MIN_API !== '24') {
    throw new Error('native runtime Android minimum API must be 24');
  }

  const rootRef = `pkg:npm/${packageManifest.name}@${packageManifest.version}`;
  const peerEntries = Object.entries(
    packageManifest.peerDependencies ?? {}
  ).sort(([left], [right]) => left.localeCompare(right));
  const peers = peerEntries.map(([name, version]) => {
    const peer = {
      'type': 'library',
      'bom-ref': `peer:npm:${name}:${version}`,
      name,
      version,
      'scope': 'optional',
      'properties': [
        { name: 'nitro-file-viewer:dependency-kind', value: 'npm-peer' },
      ],
    };
    const checked = MIT_PEERS.get(name);
    if (checked && checked === packageManifest.devDependencies?.[name]) {
      peer.licenses = [{ license: { id: 'MIT' } }];
      peer.properties.push({
        name: 'nitro-file-viewer:license-checked-version',
        value: checked,
      });
      if (name === 'react-native-nitro-modules') {
        peer.properties.push({
          name: 'nitro-file-viewer:npm-notice',
          value: `third_party/notices/Nitro-${checked}-LICENSE.txt`,
        });
      }
    }
    return peer;
  });
  const commonMarkRef = 'pkg:maven/org.commonmark/commonmark@0.29.0';
  const commonMarkTablesRef =
    'pkg:maven/org.commonmark/commonmark-ext-gfm-tables@0.29.0';
  const pdfiumRef = `pkg:maven/${pdfiumPin.ARTIFACT_GROUP}/${pdfiumPin.ARTIFACT_NAME}@${pdfiumPin.ARTIFACT_VERSION}`;
  const collaboraRef = `vcs:collabora-online:${enginePin.ENGINE_REVISION}`;
  const androidRuntimeRef =
    `pkg:maven/${runtimeDistribution.ANDROID_RUNTIME_GROUP}/` +
    `${runtimeDistribution.ANDROID_RUNTIME_ARTIFACT}@${runtimeArtifactPin.RUNTIME_VERSION}`;
  const iosRuntimeRef = `pkg:cocoapods/${runtimeDistribution.IOS_RUNTIME_POD}@${runtimeArtifactPin.RUNTIME_VERSION}`;

  return {
    $schema: 'http://cyclonedx.org/schema/bom-1.6.schema.json',
    bomFormat: 'CycloneDX',
    specVersion: '1.6',
    serialNumber: `urn:uuid:${contentUuid(archiveSha256)}`,
    version: 1,
    metadata: {
      timestamp,
      tools: {
        components: [
          {
            type: 'application',
            name: 'react-native-nitro-file-viewer-sbom-generator',
            version: packageManifest.version,
          },
        ],
      },
      component: {
        'type': 'library',
        'bom-ref': rootRef,
        'name': packageManifest.name,
        'version': packageManifest.version,
        'purl': rootRef,
        'hashes': [{ alg: 'SHA-256', content: archiveSha256 }],
        'licenses': [{ license: { id: 'MIT' } }],
        'externalReferences': [
          { type: 'vcs', url: packageManifest.repository.url },
          { type: 'website', url: packageManifest.homepage },
        ],
        'properties': [
          { name: 'nitro-file-viewer:artifact', value: 'npm-tarball' },
          { name: 'nitro-file-viewer:runtime-npm-dependencies', value: '0' },
          { name: 'nitro-file-viewer:license-scope', value: 'package-core' },
          { name: 'nitro-file-viewer:npm-notice', value: 'LICENSE' },
          {
            name: 'nitro-file-viewer:npm-notice',
            value: 'docs/THIRD_PARTY_NOTICES.md',
          },
        ],
      },
    },
    components: [
      ...peers,
      {
        'type': 'library',
        'bom-ref': commonMarkRef,
        'group': 'org.commonmark',
        'name': 'commonmark',
        'version': '0.29.0',
        'purl': commonMarkRef,
        'scope': 'required',
        'licenses': [{ license: { id: 'BSD-2-Clause' } }],
        'properties': [
          COMMONMARK_NOTICE,
          { name: 'nitro-file-viewer:platform', value: 'android' },
          {
            name: 'nitro-file-viewer:dependency-kind',
            value: 'gradle-runtime',
          },
        ],
      },
      {
        'type': 'library',
        'bom-ref': commonMarkTablesRef,
        'group': 'org.commonmark',
        'name': 'commonmark-ext-gfm-tables',
        'version': '0.29.0',
        'purl': commonMarkTablesRef,
        'scope': 'required',
        'licenses': [{ license: { id: 'BSD-2-Clause' } }],
        'properties': [
          COMMONMARK_NOTICE,
          { name: 'nitro-file-viewer:platform', value: 'android' },
          {
            name: 'nitro-file-viewer:dependency-kind',
            value: 'gradle-runtime',
          },
        ],
      },
      {
        'type': 'library',
        'bom-ref': pdfiumRef,
        'group': pdfiumPin.ARTIFACT_GROUP,
        'name': pdfiumPin.ARTIFACT_NAME,
        'version': pdfiumPin.ARTIFACT_VERSION,
        'purl': pdfiumRef,
        'scope': 'required',
        'hashes': [{ alg: 'SHA-256', content: pdfiumPin.ARTIFACT_SHA256 }],
        'licenses': [{ expression: pdfiumPin.LICENSE_EXPRESSION }],
        'externalReferences': [
          {
            type: 'vcs',
            url: `${pdfiumPin.SOURCE_REPOSITORY}#${pdfiumPin.SOURCE_REVISION}`,
          },
        ],
        'properties': [
          { name: 'nitro-file-viewer:platform', value: 'android' },
          {
            name: 'nitro-file-viewer:dependency-kind',
            value: 'gradle-native-runtime',
          },
          {
            name: 'nitro-file-viewer:artifact-included-in-npm',
            value: 'false',
          },
          { name: 'nitro-file-viewer:runtime-process', value: 'isolated' },
          {
            name: 'nitro-file-viewer:license-scope',
            value: 'pdfium-and-binary-distribution-summary',
          },
          {
            name: 'nitro-file-viewer:npm-notice',
            value:
              ANDROID_LICENSES +
              `pdfium-runtime-${pdfiumPin.ARTIFACT_VERSION}-MIT-BSD-third-party-notices.txt`,
          },
          ...archiveNotices(
            'assets/nitro-file-viewer/pdfium/notices/',
            PDFIUM_NOTICES
          ),
        ],
      },
      {
        'type': 'framework',
        'bom-ref': collaboraRef,
        'group': 'CollaboraOnline',
        'name': 'online',
        'version': enginePin.ENGINE_REVISION,
        'scope': 'optional',
        'licenses': [{ license: { id: 'MPL-2.0' } }],
        'externalReferences': [
          {
            type: 'vcs',
            url: `${enginePin.ENGINE_REPOSITORY}#${enginePin.ENGINE_REVISION}`,
          },
        ],
        'properties': [
          { name: 'nitro-file-viewer:license-scope', value: 'engine-core' },
          {
            name: 'nitro-file-viewer:npm-notice',
            value: 'docs/THIRD_PARTY_NOTICES.md',
          },
          {
            name: 'nitro-file-viewer:dependency-kind',
            value: 'optional-native-engine-source',
          },
          {
            name: 'nitro-file-viewer:security-patch-sha256',
            value: enginePin.SECURITY_PATCH_SHA256,
          },
          {
            name: 'nitro-file-viewer:curl-version',
            value: enginePin.CURL_VERSION,
          },
          {
            name: 'nitro-file-viewer:android-compat-patch-sha256',
            value: enginePin.ANDROID_COMPAT_PATCH_SHA256,
          },
          {
            name: 'nitro-file-viewer:android-packaging-patch-set-sha256',
            value: enginePin.ANDROID_PACKAGING_PATCH_SET_SHA256,
          },
          {
            name: 'nitro-file-viewer:android-packaging-ndk-revision',
            value: enginePin.ANDROID_PACKAGING_NDK_REVISION,
          },
          {
            name: 'nitro-file-viewer:ios-compatibility-patch-sha256',
            value: enginePin.IOS_COMPAT_PATCH_SHA256,
          },
          { name: 'nitro-file-viewer:artifact-included', value: 'false' },
        ],
      },
      {
        'type': 'framework',
        'bom-ref': androidRuntimeRef,
        'group': runtimeDistribution.ANDROID_RUNTIME_GROUP,
        'name': runtimeDistribution.ANDROID_RUNTIME_ARTIFACT,
        'version': runtimeArtifactPin.RUNTIME_VERSION,
        'purl': androidRuntimeRef,
        'scope': 'required',
        'licenses': [{ license: { id: 'MPL-2.0' } }],
        'hashes': [
          { alg: 'SHA-256', content: runtimeArtifactPin.ANDROID_AAR_SHA256 },
        ],
        'properties': [
          { name: 'nitro-file-viewer:license-scope', value: 'engine-core' },
          ...officeNotices('android'),
          { name: 'nitro-file-viewer:platform', value: 'android' },
          {
            name: 'nitro-file-viewer:dependency-kind',
            value: 'gradle-native-runtime',
          },
          { name: 'nitro-file-viewer:artifact-format', value: 'aar' },
          {
            name: 'nitro-file-viewer:artifact-included-in-npm',
            value: 'false',
          },
          {
            name: 'nitro-file-viewer:minimum-api',
            value: runtimeDistribution.ANDROID_MIN_API,
          },
          {
            name: 'nitro-file-viewer:android-packaging-patch-set-sha256',
            value: enginePin.ANDROID_PACKAGING_PATCH_SET_SHA256,
          },
          {
            name: 'nitro-file-viewer:android-packaging-ndk-revision',
            value: enginePin.ANDROID_PACKAGING_NDK_REVISION,
          },
          {
            name: 'nitro-file-viewer:sbom-sha256',
            value: runtimeArtifactPin.ANDROID_SBOM_SHA256,
          },
          {
            name: 'nitro-file-viewer:provenance-sha256',
            value: runtimeArtifactPin.ANDROID_PROVENANCE_SHA256,
          },
        ],
      },
      {
        'type': 'framework',
        'bom-ref': iosRuntimeRef,
        'name': runtimeDistribution.IOS_RUNTIME_POD,
        'version': runtimeArtifactPin.RUNTIME_VERSION,
        'purl': iosRuntimeRef,
        'scope': 'required',
        'licenses': [{ license: { id: 'MPL-2.0' } }],
        'hashes': [
          { alg: 'SHA-256', content: runtimeArtifactPin.IOS_ARCHIVE_SHA256 },
        ],
        'properties': [
          { name: 'nitro-file-viewer:license-scope', value: 'engine-core' },
          ...officeNotices('ios'),
          { name: 'nitro-file-viewer:platform', value: 'ios' },
          {
            name: 'nitro-file-viewer:dependency-kind',
            value: 'cocoapods-native-runtime',
          },
          {
            name: 'nitro-file-viewer:artifact-format',
            value: 'xcframework-resource-zip',
          },
          {
            name: 'nitro-file-viewer:artifact-included-in-npm',
            value: 'false',
          },
          {
            name: 'nitro-file-viewer:podspec-sha256',
            value: runtimeArtifactPin.IOS_PODSPEC_SHA256,
          },
          {
            name: 'nitro-file-viewer:sbom-sha256',
            value: runtimeArtifactPin.IOS_SBOM_SHA256,
          },
          {
            name: 'nitro-file-viewer:provenance-sha256',
            value: runtimeArtifactPin.IOS_PROVENANCE_SHA256,
          },
        ],
      },
    ],
    dependencies: [
      {
        ref: rootRef,
        dependsOn: [
          ...peers.map((component) => component['bom-ref']),
          commonMarkRef,
          commonMarkTablesRef,
          pdfiumRef,
          collaboraRef,
          androidRuntimeRef,
          iosRuntimeRef,
        ].sort(),
      },
      ...peers.map((component) => ({
        ref: component['bom-ref'],
        dependsOn: [],
      })),
      { ref: commonMarkRef, dependsOn: [] },
      { ref: commonMarkTablesRef, dependsOn: [commonMarkRef] },
      { ref: pdfiumRef, dependsOn: [] },
      { ref: collaboraRef, dependsOn: [] },
      { ref: androidRuntimeRef, dependsOn: [collaboraRef] },
      { ref: iosRuntimeRef, dependsOn: [collaboraRef] },
    ],
  };
}

function parseOutputArgument(arguments_) {
  if (arguments_.length === 0) return DEFAULT_OUTPUT;
  if (
    arguments_.length === 2 &&
    arguments_[0] === '--output' &&
    arguments_[1]
  ) {
    return resolve(arguments_[1]);
  }
  throw new Error('usage: node scripts/generate-sbom.mjs [--output <path>]');
}

function generate() {
  const output = parseOutputArgument(process.argv.slice(2));
  const temporary = mkdtempSync(join(tmpdir(), 'nitro-file-viewer-sbom-'));
  const npmCache = join(temporary, 'npm-cache');
  try {
    const result = spawnSync(
      process.platform === 'win32' ? 'npm.cmd' : 'npm',
      ['pack', '--json', '--silent', '--pack-destination', temporary],
      {
        cwd: projectRoot,
        encoding: 'utf8',
        env: {
          ...process.env,
          npm_config_audit: 'false',
          npm_config_cache: npmCache,
          npm_config_fund: 'false',
          npm_config_update_notifier: 'false',
        },
      }
    );
    if (result.error) throw result.error;
    if (result.status !== 0) {
      throw new Error(
        `npm pack exited with status ${String(result.status)}\n${result.stderr}`
      );
    }

    const report = parseNpmPackReport(result.stdout);
    const boundaryErrors = validatePackageReport(report);
    if (boundaryErrors.length > 0) {
      throw new Error(
        `refusing SBOM for invalid package:\n- ${boundaryErrors.join('\n- ')}`
      );
    }
    const archive = readFileSync(join(temporary, report.filename));
    const archiveSha256 = createHash('sha256').update(archive).digest('hex');
    const packageManifest = JSON.parse(
      readFileSync(join(projectRoot, 'package.json'), 'utf8')
    );
    const enginePin = readEnvironmentFile(
      join(projectRoot, 'third_party', 'libreoffice', 'revision.env')
    );
    const pdfiumPin = readEnvironmentFile(
      join(projectRoot, 'third_party', 'pdfium-android', 'revision.env')
    );
    const runtimeArtifactPin = readEnvironmentFile(
      join(projectRoot, 'third_party', 'libreoffice', 'runtime-artifacts.env')
    );
    const runtimeDistribution = readEnvironmentFile(
      join(projectRoot, 'third_party', 'libreoffice', 'distribution.env')
    );
    const bom = createCoreBom({
      archiveSha256,
      enginePin,
      pdfiumPin,
      packageManifest,
      runtimeArtifactPin,
      runtimeDistribution,
      timestamp: timestampFromEnvironment(),
    });
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, `${JSON.stringify(bom, null, 2)}\n`, { flag: 'w' });
    process.stdout.write(
      `CycloneDX SBOM written to ${output}\nPackage SHA-256: ${archiveSha256}\n`
    );
  } finally {
    rmSync(temporary, { force: true, recursive: true });
  }
}

if (resolve(process.argv[1] ?? '') === scriptPath) {
  try {
    generate();
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`
    );
    process.exitCode = 1;
  }
}
