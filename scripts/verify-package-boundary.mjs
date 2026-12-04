#!/usr/bin/env node

import { lstatSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

// Keep consumer documentation in the tarball while excluding the repository
// documentation index, brand/screenshot media, and maintainer-only
// readiness/release ledgers through package.json's explicit negated rules.
// The 1.0 distribution contract caps the registry payload at 576 KiB (owner
// decision 2026-11-12, raised from 512 KiB after native product growth) while
// keeping native engines in Maven/CocoaPods. Unpacked integration sources and
// release documentation receive a separate 3 MiB review ceiling.
const MAX_PACKED_BYTES = 576 * 1024;
const MAX_UNPACKED_BYTES = 3 * 1024 * 1024;
// The retained pre-RC baseline was 341 files. The 358-file ceiling permits only
// a bounded increase for reviewed release/security records, platform patch
// identities, and the legacy-PPT decryptor. Native build and staging executables
// stay in the repository and corresponding-source build-support packet rather
// than consuming the registry payload budget.
const MAX_ENTRY_COUNT = 358;
const MAX_SINGLE_FILE_BYTES = 256 * 1024;

export const SUPPORTED_REACT_NATIVE_PEER_RANGE = '>=0.82.1 <0.88.0';

const FORBIDDEN_CONTENT_PATTERNS = [
  {
    label: 'private-key material',
    pattern: new RegExp(
      '-{5}' +
        'BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-{5}|' +
        '-{5}' +
        'BEGIN PGP PRIVATE KEY BLOCK-{5}',
      'u'
    ),
  },
  {
    label: 'AWS access-key identifier',
    pattern: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/u,
  },
  {
    label: 'GitHub access token',
    pattern:
      /\b(?:gh[pousr]_[A-Za-z0-9]{30,255}|github_pat_[A-Za-z0-9_]{50,255})\b/u,
  },
  {
    label: 'npm access token',
    pattern: /\bnpm_[A-Za-z0-9]{30,255}\b/u,
  },
  {
    label: 'Slack access token',
    pattern: /\bxox[baprs]-[A-Za-z0-9-]{20,255}\b/u,
  },
  {
    label: 'live payment credential',
    pattern: /\b(?:sk|rk)_live_[A-Za-z0-9]{16,255}\b/u,
  },
  {
    label: 'OpenAI access token',
    pattern: /\bsk-(?:proj-|admin-)?[A-Za-z0-9_-]{32,255}\b/u,
  },
  {
    label: 'Google API key',
    pattern: /\bAIza[0-9A-Za-z_-]{35}\b/u,
  },
  {
    label: 'credential-bearing URL',
    pattern: /\bhttps?:\/\/[^/\s:@]+:[^/\s@]+@/u,
  },
  {
    label: 'macOS user-home path',
    pattern:
      /\/Users\/(?!(?:example|user|username)(?:\/|$))[A-Za-z0-9._-]+(?:\/|$)/u,
  },
  {
    label: 'Linux user-home path',
    pattern:
      /\/home\/(?!(?:example|user|username)(?:\/|$))[A-Za-z0-9._-]+(?:\/|$)/u,
  },
  {
    label: 'Windows user-home path',
    pattern:
      /[A-Za-z]:\\Users\\(?!(?:example|user|username)(?:\\|$))[A-Za-z0-9._-]+(?:\\|$)/u,
  },
  {
    label: 'machine-specific macOS volume path',
    pattern: /\/Volumes\/(?!External(?:\/|$))[A-Za-z0-9._-]+(?:\/|$)/u,
  },
];

const ALLOWED_TOP_LEVEL_ENTRIES = new Set([
  'LICENSE',
  'NitroFileViewer.podspec',
  'README.md',
  'android',
  'cpp',
  'docs',
  'ios',
  'lib',
  'nitro.json',
  'nitrogen',
  'package.json',
  'react-native.config.js',
  'scripts',
  'src',
  'third_party',
]);

export const REQUIRED_FILES = [
  'LICENSE',
  'README.md',
  'NitroFileViewer.podspec',
  'package.json',
  'react-native.config.js',
  'nitro.json',
  'src/index.tsx',
  'src/NitroFileViewer.nitro.ts',
  'docs/ANDROID_ISOLATION.md',
  'docs/ANDROID_OFFICE_CONTAINMENT_ASSESSMENT.md',
  'docs/FUZZING.md',
  'docs/IOS_WATCHDOG.md',
  'docs/IOS_RUNTIME_SECURITY_EVIDENCE.md',
  'docs/RELEASE_NOTES_1.0.0_RC1.md',
  'docs/RENDERING_FIDELITY.md',
  'docs/SBOM.md',
  'docs/adr/0002-android-office-process-boundary.md',
  'docs/adr/0003-android-pdfium-runtime.md',
  'docs/adr/0004-default-libreoffice-runtime-distribution.md',
  'lib/module/index.js',
  'lib/nitrogen/generated/shared/json/NitroFileViewerConfig.json',
  'lib/typescript/src/index.d.ts',
  'android/build.gradle',
  'android/CMakeLists.txt',
  'android/src/main/AndroidManifest.xml',
  'android/cmake/nitro-file-viewer-path-normalization/CMakeLists.txt',
  'android/src/main/assets/nitro-file-viewer/licenses/commonmark-0.29.0-BSD-2-Clause.txt',
  'android/src/main/assets/nitro-file-viewer/licenses/pdfium-runtime-1.0.0-rc.1-MIT-BSD-third-party-notices.txt',
  'android/consumer-rules.pro',
  'android/src/main/cpp/pdfium-adapter.cpp',
  'android/src/main/java/com/margelo/nitro/nitrofileviewer/MarkdownSpannableFactory.kt',
  'android/src/main/java/com/margelo/nitro/nitrofileviewer/PdfDocumentBackend.kt',
  'android/src/main/java/com/margelo/nitro/nitrofileviewer/PdfiumDocumentPolicy.kt',
  'android/src/main/java/com/margelo/nitro/nitrofileviewer/PdfiumNative.kt',
  'android/src/main/java/com/margelo/nitro/nitrofileviewer/PdfiumPdfDocumentBackend.kt',
  'android/src/main/java/com/margelo/nitro/nitrofileviewer/IsolatedPdfDocumentBackend.kt',
  'android/src/main/java/com/margelo/nitro/nitrofileviewer/IsolatedPdfProtocol.kt',
  'android/src/main/java/com/margelo/nitro/nitrofileviewer/IsolatedPdfRenderService.kt',
  'android/src/main/java/com/margelo/nitro/nitrofileviewer/LibreOfficeDocumentBackend.kt',
  'android/src/main/java/com/margelo/nitro/nitrofileviewer/NitroImperativeActionFailure.kt',
  'android/src/main/java/com/margelo/nitro/nitrofileviewer/NitroFileViewer.kt',
  'android/src/main/java/com/margelo/nitro/nitrofileviewer/NitroFileViewerAndroid.kt',
  'android/src/main/java/com/margelo/nitro/nitrofileviewer/SafeExternalUri.kt',
  'android/src/main/java/com/margelo/nitro/nitrofileviewer/SafeMarkdownDocument.kt',
  'ios/NitroFileViewer.swift',
  'ios/NitroImperativeActionFailure.swift',
  'ios/NitroParserWatchdog.swift',
  'ios/NitroTextDocument.swift',
  'cpp/libreoffice/NitroLegacyPptCrypto.hpp',
  'cpp/libreoffice/NitroLegacyPptCrypto.cpp',
  'cpp/libreoffice/NitroLibreOfficeKitBridge.cpp',
  'scripts/android/verify-apk-16kb-alignment.sh',
  'scripts/android/verify-release-offline-manifest.sh',
  'scripts/android/verify-release-no-test-assets.sh',
  'scripts/libreoffice/verify-ios-release-app.sh',
  'scripts/libreoffice/compare-android-shared-assets.mjs',
  'scripts/libreoffice/create-vulnerability-scan-sbom.mjs',
  'scripts/libreoffice/generate-source-link-sbom.mjs',
  'scripts/libreoffice/merge-android-runtimes.sh',
  'scripts/libreoffice/verify-android-cokit-symbols.sh',
  'scripts/libreoffice/verify-android-runtime-aar.sh',
  'scripts/libreoffice/verify-source-link-sbom.mjs',
  'scripts/libreoffice/verify-ios-runtime-xcframework.sh',
  'scripts/libreoffice/stage-ios-runtime-pod.sh',
  'scripts/libreoffice/ios-runtime-stub/cokit_stub.cpp',
  'scripts/collect-dependency-audit.mjs',
  'docs/dependency-audit-dispositions.json',
  'scripts/android/collect-performance-evidence.mjs',
  'scripts/android/prepare-performance-fixtures.mjs',
  'scripts/generate-sbom.mjs',
  'scripts/patch-nitrogen-ios-fabric-props.mjs',
  'scripts/stage-nitro-module-config.mjs',
  'scripts/verify-package-boundary.mjs',
  'third_party/libreoffice/revision.env',
  'third_party/libreoffice/distribution.env',
  'third_party/libreoffice/runtime-artifacts.env',
  'third_party/libreoffice/android-compatibility-patches.sha256',
  'third_party/libreoffice/android-packaging-patches.sha256',
  'third_party/libreoffice/ios-compatibility-patches.sha256',
  'third_party/libreoffice/security-patches.sha256',
  'third_party/libreoffice/patches/0001-force-inert-viewer-loads.patch',
  'third_party/libreoffice/patches/0002-afdko-use-standard-uint32.patch',
  'third_party/libreoffice/patches/0003-boost-long-double-format-dispatch.patch',
  'third_party/libreoffice/patches/0004-curl-8.21.0.patch',
  'third_party/libreoffice/patches/0005-curl-no-tls-backend.patch',
  'third_party/libreoffice/patches/0006-mobile-omit-vcl-demo-source-path.patch',
  'third_party/libreoffice/patches/0007-android-disable-network-features.patch',
  'third_party/libreoffice/patches/0008-android-build-without-curl.patch',
  'third_party/libreoffice/patches/0009-mobile-static-link-honor-disabled-curl.patch',
  'third_party/libreoffice/patches/0010-use-curl-feature-value.patch',
  'third_party/libreoffice/patches/0011-native-code-disable-languagetool-without-curl.patch',
  'third_party/libreoffice/patches/0012-android-reproducible-build-metadata.patch',
  'third_party/libreoffice/patches/0013-deterministic-internal-zxing-tosvg.patch',
  'third_party/libreoffice/patches/0014-collabora-android-pin-ndk-r27b.patch',
  'third_party/libreoffice/patches/0015-android-16kb-page-size-link-flags.patch',
  'third_party/pdfium-android/LICENSE',
  'third_party/pdfium-android/README.md',
  'third_party/pdfium-android/revision.env',
];

const FORBIDDEN_PREFIXES = [
  '.artifacts/',
  '.engine/',
  '.git/',
  '.github/',
  '.yarn/',
  'example/',
  'fixtures/',
  'node_modules/',
  'scripts/repository/',
  'tests/',
];

const FORBIDDEN_EXACT_FILES = new Set([
  'docs/adr/0001-rendering-engine.md',
  'docs/legal_review.md',
  'docs/release_readiness.md',
  'docs/release_report.md',
  'docs/sdk_comparison.md',
  'scripts/android/build-detector-fuzz-corpus.mjs',
  'scripts/android/collect-runtime-security-evidence.mjs',
  'scripts/android/detector-fuzz-build.gradle',
  'scripts/android/detector-fuzz-settings.gradle',
  'scripts/android/run-detector-fuzz.sh',
  'scripts/android/verify-final-cxx-runtime-compatibility.mjs',
  'scripts/libreoffice/apply-android-compatibility-patches.sh',
  'scripts/libreoffice/apply-ios-compatibility-patches.sh',
  'scripts/libreoffice/apply-ios-resource-patches.sh',
  'scripts/libreoffice/apply-security-patches.sh',
  'third_party/libreoffice/patches/0016-document-import-budget-and-viewer-hardening.patch',
  'third_party/libreoffice/patches/0017-fontconfig-gperf-toolchain.patch',
]);

const FORBIDDEN_SUFFIXES = [
  '.7z',
  '.a',
  '.aar',
  '.bc',
  '.dylib',
  '.ipa',
  '.jar',
  '.jks',
  '.key',
  '.keystore',
  '.mobileprovision',
  '.o',
  '.p12',
  '.pem',
  '.pfx',
  '.so',
  '.tar',
  '.tgz',
  '.xcarchive',
  '.zip',
];

const FORBIDDEN_PATH_PARTS = [
  '/.artifacts/',
  '/.engine/',
  '/.git/',
  '/.gradle/',
  '/.idea/',
  '/build/',
  '/cve-bin-tool/',
  '/deriveddata/',
  '/fixtures/',
  '/node_modules/',
  '/pods/',
  '/tests/',
];

function describeBytes(bytes) {
  return `${bytes.toLocaleString('en-US')} bytes`;
}

function isPlainObject(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

export function validatePackageManifest(manifest, expectedVersion) {
  const errors = [];
  if (!isPlainObject(manifest)) {
    return ['package manifest must be an object'];
  }
  if (manifest.name !== 'react-native-nitro-file-viewer') {
    errors.push(
      `package manifest has unexpected name: ${String(manifest.name)}`
    );
  }
  if (expectedVersion !== undefined && manifest.version !== expectedVersion) {
    errors.push(
      `package manifest version must equal ${String(expectedVersion)}`
    );
  }
  if (!isPlainObject(manifest.peerDependencies)) {
    errors.push('package manifest peerDependencies must be an object');
  } else if (
    manifest.peerDependencies['react-native'] !==
    SUPPORTED_REACT_NATIVE_PEER_RANGE
  ) {
    errors.push(
      `package manifest peerDependencies.react-native must equal ${SUPPORTED_REACT_NATIVE_PEER_RANGE}`
    );
  }
  return errors;
}

export function validatePackageReport(report) {
  const errors = [];

  if (!report || typeof report !== 'object') {
    return ['npm did not return a package report object'];
  }

  if (report.name !== 'react-native-nitro-file-viewer') {
    errors.push(`unexpected package name: ${String(report.name)}`);
  }
  if (!Number.isFinite(report.size) || report.size > MAX_PACKED_BYTES) {
    errors.push(
      `packed size ${describeBytes(report.size ?? 0)} exceeds ${describeBytes(MAX_PACKED_BYTES)}`
    );
  }
  if (
    !Number.isFinite(report.unpackedSize) ||
    report.unpackedSize > MAX_UNPACKED_BYTES
  ) {
    errors.push(
      `unpacked size ${describeBytes(report.unpackedSize ?? 0)} exceeds ${describeBytes(MAX_UNPACKED_BYTES)}`
    );
  }
  if (
    !Number.isInteger(report.entryCount) ||
    report.entryCount > MAX_ENTRY_COUNT
  ) {
    errors.push(
      `entry count ${String(report.entryCount)} exceeds ${MAX_ENTRY_COUNT}`
    );
  }
  if (Array.isArray(report.bundled) && report.bundled.length > 0) {
    errors.push(
      `unexpected bundled dependencies: ${report.bundled.join(', ')}`
    );
  }
  if (!Array.isArray(report.files)) {
    errors.push('package report has no file list');
    return errors;
  }

  const paths = new Set();
  for (const file of report.files) {
    const path = typeof file?.path === 'string' ? file.path : '';
    const lowerPath = path.toLowerCase();
    const topLevel = path.split('/')[0];

    if (!path) {
      errors.push('package contains an entry without a path');
      continue;
    }
    paths.add(path);

    if (
      path.startsWith('/') ||
      path.includes('\\') ||
      path.split('/').some((part) => part === '..' || part === '')
    ) {
      errors.push(`unsafe package path: ${path}`);
    }
    if (!ALLOWED_TOP_LEVEL_ENTRIES.has(topLevel)) {
      errors.push(`unexpected top-level package entry: ${path}`);
    }
    if (FORBIDDEN_PREFIXES.some((prefix) => lowerPath.startsWith(prefix))) {
      errors.push(`forbidden package path: ${path}`);
    }
    if (FORBIDDEN_EXACT_FILES.has(lowerPath)) {
      errors.push(`repository-only package path: ${path}`);
    }
    if (FORBIDDEN_PATH_PARTS.some((part) => lowerPath.includes(part))) {
      errors.push(`forbidden generated/private path: ${path}`);
    }
    if (FORBIDDEN_SUFFIXES.some((suffix) => lowerPath.endsWith(suffix))) {
      errors.push(`forbidden archive, binary, or credential file: ${path}`);
    }
    if (lowerPath.endsWith('/.env') || lowerPath === '.env') {
      errors.push(`forbidden environment file: ${path}`);
    }
    if (!Number.isFinite(file.size) || file.size < 0) {
      errors.push(`invalid size for package entry: ${path}`);
    } else if (file.size > MAX_SINGLE_FILE_BYTES) {
      errors.push(
        `package entry ${path} is ${describeBytes(file.size)}; maximum is ${describeBytes(MAX_SINGLE_FILE_BYTES)}`
      );
    }
  }

  for (const requiredPath of REQUIRED_FILES) {
    if (!paths.has(requiredPath)) {
      errors.push(`required package file is missing: ${requiredPath}`);
    }
  }

  if (report.entryCount !== report.files.length) {
    errors.push(
      `entry count ${String(report.entryCount)} does not match file list length ${report.files.length}`
    );
  }

  return [...new Set(errors)];
}

export function validatePackageContents(report, projectRoot) {
  const errors = [];
  if (!Array.isArray(report?.files)) {
    return ['package report has no file list for content scanning'];
  }
  if (typeof projectRoot !== 'string' || projectRoot.length === 0) {
    return ['package content scan requires a project root'];
  }

  const resolvedRoot = resolve(projectRoot);
  let scannedBytes = 0;
  for (const file of report.files) {
    const path = typeof file?.path === 'string' ? file.path : '';
    if (
      !path ||
      path.startsWith('/') ||
      path.includes('\\') ||
      path.split('/').some((part) => part === '' || part === '..')
    ) {
      errors.push(
        `cannot content-scan unsafe package path: ${path || '<empty>'}`
      );
      continue;
    }

    const resolvedPath = resolve(resolvedRoot, path);
    if (!resolvedPath.startsWith(`${resolvedRoot}${sep}`)) {
      errors.push(`package content path escapes the project root: ${path}`);
      continue;
    }

    try {
      const metadata = lstatSync(resolvedPath);
      if (metadata.isSymbolicLink() || !metadata.isFile()) {
        errors.push(
          `package content entry is not a regular non-symlink file: ${path}`
        );
        continue;
      }
      if (metadata.size !== file.size) {
        errors.push(
          `package content size changed after npm inventory: ${path}`
        );
        continue;
      }
      if (metadata.size > MAX_SINGLE_FILE_BYTES) {
        errors.push(`package content entry exceeds the scan bound: ${path}`);
        continue;
      }

      const bytes = readFileSync(resolvedPath);
      scannedBytes += bytes.length;
      if (scannedBytes > MAX_UNPACKED_BYTES) {
        errors.push('package content scan exceeded the aggregate byte bound');
        break;
      }
      const content = bytes.toString('utf8');
      if (path === 'package.json') {
        try {
          errors.push(...validatePackageManifest(JSON.parse(content)));
        } catch {
          errors.push('package manifest is not valid JSON');
        }
      }
      for (const forbidden of FORBIDDEN_CONTENT_PATTERNS) {
        if (forbidden.pattern.test(content)) {
          errors.push(`package entry ${path} contains ${forbidden.label}`);
        }
      }
    } catch {
      errors.push(`package content entry is missing or unreadable: ${path}`);
    }
  }
  return [...new Set(errors)];
}

export function parseNpmPackReport(stdout) {
  const candidates = [];
  for (
    let index = stdout.indexOf('[');
    index >= 0;
    index = stdout.indexOf('[', index + 1)
  ) {
    candidates.push(index);
  }

  for (let index = candidates.length - 1; index >= 0; index -= 1) {
    try {
      const value = JSON.parse(stdout.slice(candidates[index]).trim());
      if (Array.isArray(value) && value.length === 1) {
        return value[0];
      }
    } catch {
      // Build lifecycle output can precede npm's final JSON payload.
    }
  }
  throw new Error('could not parse npm pack --json output');
}

function run() {
  const scriptPath = fileURLToPath(import.meta.url);
  const projectRoot = dirname(dirname(scriptPath));
  const cacheDirectory = mkdtempSync(join(tmpdir(), 'nitro-file-viewer-npm-'));
  const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';

  try {
    const result = spawnSync(
      npmCommand,
      ['pack', '--dry-run', '--json', '--silent'],
      {
        cwd: projectRoot,
        encoding: 'utf8',
        env: {
          ...process.env,
          npm_config_audit: 'false',
          npm_config_cache: cacheDirectory,
          npm_config_fund: 'false',
          npm_config_update_notifier: 'false',
        },
      }
    );

    if (result.error) {
      throw result.error;
    }
    if (result.status !== 0) {
      process.stderr.write(result.stdout ?? '');
      process.stderr.write(result.stderr ?? '');
      throw new Error(`npm pack exited with status ${String(result.status)}`);
    }

    const report = parseNpmPackReport(result.stdout);
    const errors = validatePackageReport(report);
    if (errors.length === 0) {
      errors.push(...validatePackageContents(report, projectRoot));
    }
    if (errors.length > 0) {
      throw new Error(
        `npm package boundary check failed:\n- ${errors.join('\n- ')}`
      );
    }

    process.stdout.write(
      `Package boundary verified: ${report.entryCount} files, ` +
        `${describeBytes(report.size)} packed, ` +
        `${describeBytes(report.unpackedSize)} unpacked.\n`
    );
  } finally {
    rmSync(cacheDirectory, { force: true, recursive: true });
  }
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : '';
if (invokedPath === fileURLToPath(import.meta.url)) {
  try {
    run();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}
