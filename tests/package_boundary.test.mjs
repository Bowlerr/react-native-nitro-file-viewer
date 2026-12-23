import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  parseNpmPackReport,
  REQUIRED_FILES,
  SUPPORTED_REACT_NATIVE_PEER_RANGE,
  validatePackageContents,
  validatePackageManifest,
  validatePackageReport,
} from '../scripts/verify-package-boundary.mjs';

function report(extraFiles = []) {
  const files = [...REQUIRED_FILES, ...extraFiles].map((path) => ({
    path,
    size: 100,
  }));
  return {
    bundled: [],
    entryCount: files.length,
    files,
    name: 'react-native-nitro-file-viewer',
    size: 10_000,
    unpackedSize: 50_000,
  };
}

test('package boundary accepts the intended source package', () => {
  assert.deepEqual(validatePackageReport(report()), []);
});

test('core package requires native build inputs, pins and notices', () => {
  for (const requiredPath of [
    'ios/NitroTextDocument.swift',
    'android/private-native-inventory.gradle',
    'scripts/libreoffice/private_native_inventory.rb',
    'nitrogen/generated/android/nitrofileviewer+autolinking.gradle',
    'nitrogen/generated/ios/NitroFileViewer+autolinking.rb',
    'third_party/libreoffice/distribution.env',
    'third_party/libreoffice/runtime-artifacts.env',
    'third_party/libreoffice/NitroFileViewerLibreOfficeRuntime.podspec',
    'third_party/libreoffice/revision.env',
    'third_party/pdfium-android/revision.env',
    'third_party/libreoffice/SOURCE_CORRESPONDENCE.md',
    'third_party/libreoffice/notices/LibreOffice-ICU-LICENSE.txt',
    'third_party/notices/Nitro-0.37.1-LICENSE.txt',
    'third_party/notices/SOURCE-AVAILABILITY.txt',
    'android/src/main/assets/nitro-file-viewer/licenses/SOURCE-AVAILABILITY.txt',
    'docs/THIRD_PARTY_NOTICES.md',
  ]) {
    const packageReport = report();
    packageReport.files = packageReport.files.filter(
      ({ path }) => path !== requiredPath
    );
    packageReport.entryCount = packageReport.files.length;

    assert.ok(
      validatePackageReport(packageReport).includes(
        `required package file is missing: ${requiredPath}`
      )
    );
  }
});

test('source package metadata pins the release candidate and supported React Native range', () => {
  const manifest = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8')
  );
  assert.equal(SUPPORTED_REACT_NATIVE_PEER_RANGE, '>=0.82.1 <0.88.0');
  const expectedVersion = '1.0.1';
  assert.equal(manifest.devDependencies.nitrogen, '0.37.1');
  assert.equal(
    manifest.devDependencies['react-native-nitro-modules'],
    '0.37.1'
  );
  assert.deepEqual(validatePackageManifest(manifest, expectedVersion), []);
  for (const change of [{ private: true }, { publishConfig: undefined }]) {
    assert.match(
      validatePackageManifest({ ...manifest, ...change }).join('\n'),
      /public distribution/u
    );
  }
  const peers = {
    ...manifest.peerDependencies,
    'react-native-nitro-modules': '^0.36.5',
  };
  assert.match(
    validatePackageManifest({ ...manifest, peerDependencies: peers }).join(
      '\n'
    ),
    /react-native-nitro-modules 0\.37\.1/u
  );
  assert.deepEqual(
    validatePackageManifest(
      { ...manifest, version: '1.0.0-rc.1' },
      expectedVersion
    ),
    [`package manifest version must equal ${expectedVersion}`]
  );
});

test('core package keeps build and release tooling in the checkout', () => {
  const maintainerFiles = [
    'scripts/android/collect-performance-evidence.mjs',
    'scripts/libreoffice/generate-source-link-sbom.mjs',
    'scripts/libreoffice/package-ios-runtime-xcframework.sh',
    'scripts/libreoffice/ios-runtime-stub/cokit_stub.cpp',
    'scripts/verify-package-boundary.mjs',
    'third_party/libreoffice/android-packaging-patches.sha256',
    'third_party/libreoffice/patches/0014-collabora-android-pin-ndk-r27b.patch',
    'third_party/libreoffice/ios-simulator-joined-source/approved-transforms.sha256',
  ];
  const errors = validatePackageReport(report(maintainerFiles));
  for (const path of maintainerFiles) {
    assert.ok(errors.includes(`repository-only package path: ${path}`), path);
  }
});

test('core package enforces all four existing size and file limits', () => {
  const packed = report();
  while (packed.files.length < 358) {
    packed.files.push({
      path: `src/item-${packed.files.length}.ts`,
      size: 100,
    });
  }
  packed.entryCount = packed.files.length;
  packed.size = 576 * 1024;
  packed.unpackedSize = 3 * 1024 * 1024;
  packed.files[0].size = 256 * 1024;
  assert.deepEqual(validatePackageReport(packed), []);

  packed.size++;
  packed.unpackedSize++;
  packed.files[0].size++;
  packed.files.push({ path: 'src/extra.ts', size: 100 });
  packed.entryCount++;
  const errors = validatePackageReport(packed).join('\n');
  assert.match(errors, /packed size 589,825 bytes exceeds 589,824/u);
  assert.match(errors, /unpacked size 3,145,729 bytes exceeds 3,145,728/u);
  assert.match(errors, /entry count 359 exceeds 358/u);
  assert.match(errors, /262,145 bytes; maximum is 262,144 bytes/u);
});

test('example test signing requires no repository signing material', () => {
  const app = readFileSync(
    new URL('../example/android/app/build.gradle', import.meta.url),
    'utf8'
  );
  const helper = readFileSync(
    new URL(
      '../example/android/unicode-password-e2e/build.gradle',
      import.meta.url
    ),
    'utf8'
  );

  for (const source of [app, helper]) {
    assert.match(source, /signingConfig signingConfigs\.debug/u);
    assert.doesNotMatch(
      source,
      /(?:storeFile|storePassword|keyPassword|keyAlias|debug\.keystore)/u
    );
  }
});

test('package content scan rejects widened or omitted React Native peers', () => {
  const projectRoot = mkdtempSync(join(tmpdir(), 'nfv-package-manifest-'));
  try {
    for (const peerDependencies of [
      { 'react': '*', 'react-native': '>=0.82.1' },
      { react: '*' },
      undefined,
    ]) {
      const content = `${JSON.stringify({
        name: 'react-native-nitro-file-viewer',
        peerDependencies,
        version: '1.0.0-rc.1',
      })}\n`;
      writeFileSync(join(projectRoot, 'package.json'), content);
      const errors = validatePackageContents(
        {
          files: [{ path: 'package.json', size: Buffer.byteLength(content) }],
        },
        projectRoot
      ).join('\n');
      assert.match(errors, /peerDependencies/u);
    }
  } finally {
    rmSync(projectRoot, { force: true, recursive: true });
  }
});

test('package boundary rejects private assets and native engine binaries', () => {
  const errors = validatePackageReport(
    report([
      'example/android/app/debug.keystore',
      'fixtures/office/document.docx',
      'ios/build/libLibreOfficeKit.a',
      'scripts/libreoffice/cve-bin-tool/Dockerfile',
      'docs/LEGAL_REVIEW.md',
      'docs/RELEASE_READINESS.md',
      'scripts/android/build-detector-fuzz-corpus.mjs',
      'scripts/android/collect-runtime-security-evidence.mjs',
      'scripts/android/detector-fuzz-build.gradle',
      'scripts/android/detector-fuzz-settings.gradle',
      'scripts/android/run-detector-fuzz.sh',
      'scripts/android/verify-final-cxx-runtime-compatibility.mjs',
    ])
  );

  assert.ok(errors.some((error) => error.includes('example/android')));
  assert.ok(errors.some((error) => error.includes('fixtures/office')));
  assert.ok(errors.some((error) => error.includes('libLibreOfficeKit.a')));
  assert.ok(errors.some((error) => error.includes('cve-bin-tool')));
  assert.ok(errors.some((error) => error.includes('LEGAL_REVIEW')));
  assert.ok(errors.some((error) => error.includes('RELEASE_READINESS')));
  assert.ok(
    errors.some((error) => error.includes('build-detector-fuzz-corpus.mjs'))
  );
  assert.ok(
    errors.some((error) =>
      error.includes('collect-runtime-security-evidence.mjs')
    )
  );
  assert.ok(
    errors.some((error) => error.includes('detector-fuzz-build.gradle'))
  );
  assert.ok(
    errors.some((error) => error.includes('detector-fuzz-settings.gradle'))
  );
  assert.ok(errors.some((error) => error.includes('run-detector-fuzz.sh')));
  assert.ok(
    errors.some((error) =>
      error.includes('verify-final-cxx-runtime-compatibility.mjs')
    )
  );
});

test('package boundary rejects traversal and an unexpected top-level path', () => {
  const errors = validatePackageReport(
    report(['src/../private.txt', 'secrets/token.txt'])
  );

  assert.ok(errors.some((error) => error.includes('unsafe package path')));
  assert.ok(errors.some((error) => error.includes('unexpected top-level')));
});

test('npm JSON parser tolerates build lifecycle output', () => {
  const expected = report();
  const stdout = `builder [custom] output\n${JSON.stringify([expected])}\n`;
  assert.deepEqual(parseNpmPackReport(stdout), expected);
});

test('package content scan accepts documented placeholder machine paths', () => {
  const projectRoot = mkdtempSync(join(tmpdir(), 'nfv-package-content-safe-'));
  try {
    mkdirSync(join(projectRoot, 'docs'));
    const content = [
      '/Users/example/project',
      '/home/username/project',
      String.raw`C:\Users\user\project`,
      '/Volumes/External/source',
    ].join('\n');
    writeFileSync(join(projectRoot, 'docs', 'paths.txt'), content);
    const packageReport = {
      files: [{ path: 'docs/paths.txt', size: Buffer.byteLength(content) }],
    };

    assert.deepEqual(validatePackageContents(packageReport, projectRoot), []);
  } finally {
    rmSync(projectRoot, { force: true, recursive: true });
  }
});

test('package content scan rejects secrets without reproducing their values', () => {
  const projectRoot = mkdtempSync(
    join(tmpdir(), 'nfv-package-content-secret-')
  );
  try {
    mkdirSync(join(projectRoot, 'src'));
    const syntheticGithubToken = `ghp_${'a'.repeat(36)}`;
    const syntheticAwsKey = `AKIA${'B'.repeat(16)}`;
    const syntheticNpmToken = `npm_${'c'.repeat(36)}`;
    const syntheticPrivateKeyHeader = `${'-'.repeat(5)}BEGIN PRIVATE KEY${'-'.repeat(5)}`;
    const syntheticCredentialUrl =
      'https://release-user:release-password@example.invalid/file';
    const content = [
      syntheticGithubToken,
      syntheticAwsKey,
      syntheticNpmToken,
      syntheticPrivateKeyHeader,
      syntheticCredentialUrl,
      '/Users/release-builder/project/output',
      '/home/ci-builder/project/output',
      String.raw`C:\Users\release-builder\project\output`,
      '/Volumes/Build_Disk/project/output',
    ].join('\n');
    writeFileSync(join(projectRoot, 'src', 'leak.txt'), content);
    const packageReport = {
      files: [{ path: 'src/leak.txt', size: Buffer.byteLength(content) }],
    };

    const errors = validatePackageContents(packageReport, projectRoot).join(
      '\n'
    );
    assert.match(errors, /private-key material/u);
    assert.match(errors, /AWS access-key identifier/u);
    assert.match(errors, /GitHub access token/u);
    assert.match(errors, /npm access token/u);
    assert.match(errors, /credential-bearing URL/u);
    assert.match(errors, /macOS user-home path/u);
    assert.match(errors, /Linux user-home path/u);
    assert.match(errors, /Windows user-home path/u);
    assert.match(errors, /machine-specific macOS volume path/u);
    for (const secret of [
      syntheticGithubToken,
      syntheticAwsKey,
      syntheticNpmToken,
      syntheticCredentialUrl,
    ]) {
      assert.doesNotMatch(errors, new RegExp(secret, 'u'));
    }
  } finally {
    rmSync(projectRoot, { force: true, recursive: true });
  }
});

test(
  'package content scan rejects symlinks, size drift, and missing files',
  { skip: process.platform === 'win32' },
  () => {
    const projectRoot = mkdtempSync(
      join(tmpdir(), 'nfv-package-content-shape-')
    );
    try {
      mkdirSync(join(projectRoot, 'src'));
      writeFileSync(join(projectRoot, 'src', 'real.txt'), 'safe');
      symlinkSync('real.txt', join(projectRoot, 'src', 'link.txt'));
      const packageReport = {
        files: [
          { path: 'src/real.txt', size: 1 },
          { path: 'src/link.txt', size: 4 },
          { path: 'src/missing.txt', size: 4 },
        ],
      };

      const errors = validatePackageContents(packageReport, projectRoot).join(
        '\n'
      );
      assert.match(errors, /size changed after npm inventory: src\/real\.txt/u);
      assert.match(errors, /not a regular non-symlink file: src\/link\.txt/u);
      assert.match(errors, /missing or unreadable: src\/missing\.txt/u);
    } finally {
      rmSync(projectRoot, { force: true, recursive: true });
    }
  }
);

test('the packaged iOS runtime spec is bound to the archive and staging pins', () => {
  const dir = 'third_party/libreoffice';
  const spec = readFileSync(
    join(dir, 'NitroFileViewerLibreOfficeRuntime.podspec'),
    'utf8'
  );
  const pins = readFileSync(join(dir, 'runtime-artifacts.env'), 'utf8');
  const digest = createHash('sha256').update(spec).digest('hex');
  assert.ok(pins.split('\n').includes('IOS_PODSPEC_SHA256=' + digest));
  const [, archive] = pins.match(/^IOS_ARCHIVE_SHA256=([a-f0-9]{64})$/mu);
  assert.ok(spec.includes(":sha256 => '" + archive + "'"));
  assert.ok(
    spec.includes(
      '/releases/download/v1.0.1/NitroFileViewerLibreOfficeRuntime-1.0.1.zip'
    )
  );
});
