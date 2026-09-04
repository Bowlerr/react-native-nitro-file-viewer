#!/usr/bin/env node

import { createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';
import {
  closeSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, resolve } from 'node:path';

const MAXIMUM_DOCKERFILE_BYTES = 256 * 1024;
const SHA1_PATTERN = /^[a-f0-9]{40}$/u;
const SHA256_PATTERN = /^[a-f0-9]{64}$/u;
const OFFICIAL_NDK = Object.freeze({
  archiveBytes: 663976775,
  archiveName: 'android-ndk-r27b-linux.zip',
  archiveSha1: '6fc476b2e57d7c01ac0c95817746b927035b9749',
  archiveSha256:
    '33e16af1a6bbabe12cad54b2117085c07eab7e4fa67cdd831805f0e94fd826c1',
  archiveUrl:
    'https://dl.google.com/android/repository/android-ndk-r27b-linux.zip',
  metadataUrl: 'https://developer.android.com/ndk/downloads/',
  release: 'r27b',
  revision: '27.1.12297006',
  unpackedDirectory: 'android-ndk-r27b',
});

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function canonicalTimestamp() {
  const epoch = process.env.SOURCE_DATE_EPOCH;
  if (epoch === undefined) return new Date().toISOString();
  if (!/^\d+$/u.test(epoch)) {
    throw new Error('SOURCE_DATE_EPOCH must contain whole Unix seconds');
  }
  return new Date(Number(epoch) * 1000).toISOString();
}

function dockerfileArguments(contents) {
  const values = new Map();
  for (const line of contents.split(/\r?\n/u)) {
    const match = line.match(/^ARG[\t ]+([A-Z0-9_]+)=([^\s]+)$/u);
    if (!match || !match[1].startsWith('ANDROID_NDK_')) continue;
    if (values.has(match[1])) {
      throw new Error(`Dockerfile repeats ${match[1]}`);
    }
    values.set(match[1], match[2]);
  }
  return values;
}

function requireExactArgument(arguments_, name, expected) {
  const actual = arguments_.get(name);
  if (actual !== expected) {
    throw new Error(
      `Dockerfile ${name} does not match official ${OFFICIAL_NDK.release} metadata: expected ${expected}, found ${actual === undefined ? '<missing>' : actual}`
    );
  }
}

export function verifyAndroidNdkArchiveEvidence(evidence, expected) {
  if (
    evidence === null ||
    typeof evidence !== 'object' ||
    expected === null ||
    typeof expected !== 'object'
  ) {
    throw new Error('NDK archive evidence and expected metadata are required');
  }
  if (evidence.name !== expected.archiveName) {
    throw new Error(
      `NDK archive name mismatch: expected ${expected.archiveName}, found ${String(evidence.name)}`
    );
  }
  if (evidence.bytes !== expected.archiveBytes) {
    throw new Error(
      `NDK archive size mismatch: expected ${expected.archiveBytes}, found ${String(evidence.bytes)}`
    );
  }
  if (
    !SHA1_PATTERN.test(evidence.sha1 || '') ||
    evidence.sha1 !== expected.archiveSha1
  ) {
    throw new Error('NDK archive SHA-1 does not match official metadata');
  }
  if (
    !SHA256_PATTERN.test(evidence.sha256 || '') ||
    (expected.archiveSha256 !== undefined &&
      evidence.sha256 !== expected.archiveSha256)
  ) {
    throw new Error('NDK archive SHA-256 does not match pinned evidence');
  }
  return {
    name: evidence.name,
    bytes: evidence.bytes,
    sha1: evidence.sha1,
    sha256: evidence.sha256,
  };
}

export function readAndVerifyAndroidNdkArchive(path, expected = OFFICIAL_NDK) {
  const absolute = resolve(path);
  const metadata = lstatSync(absolute);
  if (!metadata.isFile() || metadata.isSymbolicLink()) {
    throw new Error(`${path} must be a regular non-symlink file`);
  }
  if (basename(absolute) !== expected.archiveName) {
    throw new Error(
      `NDK archive name mismatch: expected ${expected.archiveName}, found ${basename(absolute)}`
    );
  }
  if (metadata.size !== expected.archiveBytes) {
    throw new Error(
      `NDK archive size mismatch: expected ${expected.archiveBytes}, found ${metadata.size}`
    );
  }
  const sha1 = createHash('sha1');
  const sha256Hash = createHash('sha256');
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  const descriptor = openSync(absolute, 'r');
  try {
    let bytesRead;
    do {
      bytesRead = readSync(descriptor, buffer, 0, buffer.length, null);
      if (bytesRead > 0) {
        const chunk = buffer.subarray(0, bytesRead);
        sha1.update(chunk);
        sha256Hash.update(chunk);
      }
    } while (bytesRead > 0);
  } finally {
    closeSync(descriptor);
  }
  return verifyAndroidNdkArchiveEvidence(
    {
      name: basename(absolute),
      bytes: metadata.size,
      sha1: sha1.digest('hex'),
      sha256: sha256Hash.digest('hex'),
    },
    expected
  );
}

export function createAndroidNdkProvenanceRecord({
  archiveEvidence,
  dockerfileBytes,
  dockerfileName,
  timestamp,
}) {
  if (!Buffer.isBuffer(dockerfileBytes) || dockerfileBytes.length === 0) {
    throw new Error('Dockerfile bytes must be a non-empty Buffer');
  }
  if (
    typeof dockerfileName !== 'string' ||
    dockerfileName === '' ||
    basename(dockerfileName) !== dockerfileName
  ) {
    throw new Error('Dockerfile name must be a basename');
  }
  const arguments_ = dockerfileArguments(dockerfileBytes.toString('utf8'));
  requireExactArgument(
    arguments_,
    'ANDROID_NDK_REVISION',
    OFFICIAL_NDK.revision
  );
  requireExactArgument(
    arguments_,
    'ANDROID_NDK_ARCHIVE_NAME',
    OFFICIAL_NDK.archiveName
  );
  requireExactArgument(
    arguments_,
    'ANDROID_NDK_UNPACKED_DIRECTORY',
    OFFICIAL_NDK.unpackedDirectory
  );
  requireExactArgument(arguments_, 'ANDROID_NDK_URL', OFFICIAL_NDK.archiveUrl);
  requireExactArgument(
    arguments_,
    'ANDROID_NDK_BYTES',
    String(OFFICIAL_NDK.archiveBytes)
  );
  requireExactArgument(
    arguments_,
    'ANDROID_NDK_SHA1',
    OFFICIAL_NDK.archiveSha1
  );
  requireExactArgument(
    arguments_,
    'ANDROID_NDK_SHA256',
    OFFICIAL_NDK.archiveSha256
  );
  if (!SHA1_PATTERN.test(OFFICIAL_NDK.archiveSha1)) {
    throw new Error('embedded official NDK SHA-1 is malformed');
  }
  const verifiedArchive =
    archiveEvidence === undefined
      ? undefined
      : verifyAndroidNdkArchiveEvidence(archiveEvidence, OFFICIAL_NDK);
  const archiveCaptured = verifiedArchive !== undefined;

  return {
    schemaVersion: 1,
    generatedAt: timestamp,
    status: archiveCaptured
      ? 'official package metadata and local archive SHA-256 bound'
      : 'official package metadata bound; SHA-256 capture required',
    releaseReady: false,
    authority: {
      name: 'Google Android Developers',
      metadataUrl: OFFICIAL_NDK.metadataUrl,
    },
    builderInput: {
      name: dockerfileName,
      bytes: dockerfileBytes.length,
      sha256: sha256(dockerfileBytes),
    },
    ndk: {
      release: OFFICIAL_NDK.release,
      revision: OFFICIAL_NDK.revision,
      archiveName: OFFICIAL_NDK.archiveName,
      archiveUrl: OFFICIAL_NDK.archiveUrl,
      publishedArchiveBytes: OFFICIAL_NDK.archiveBytes,
      publishedSha1: OFFICIAL_NDK.archiveSha1,
      observedSha256: archiveCaptured ? verifiedArchive.sha256 : null,
    },
    verification: {
      dockerfileDefaultsMatchOfficialMetadata: true,
      archiveBytesObserved: archiveCaptured,
      archiveSha256Observed: archiveCaptured,
    },
    unresolved: archiveCaptured
      ? [
          'Propagate the observed SHA-256, official URL, size, and revision into every Android ABI manifest and source-link SBOM.',
          'Rebuild and reverify the AAR and all exact release-consumer evidence after provenance propagation.',
        ]
      : [
          `Capture and verify SHA-256 from the exact ${OFFICIAL_NDK.archiveBytes}-byte archive before rebuilding release artifacts.`,
          'Propagate the observed SHA-256, official URL, size, and revision into every Android ABI manifest and source-link SBOM.',
          'Rebuild and reverify the AAR and all exact release-consumer evidence after provenance propagation.',
        ],
  };
}

function usage() {
  return [
    'Usage:',
    '  node scripts/create-android-ndk-provenance-record.mjs \\',
    '    --dockerfile <android-engine.Dockerfile> \\',
    '    [--archive <android-ndk-r27b-linux.zip>] \\',
    '    --output <android-ndk-provenance.json>',
  ].join('\n');
}

function parseArguments(arguments_) {
  if (arguments_.length === 1 && arguments_[0] === '--help') {
    return { help: true };
  }
  if (arguments_.length === 0 || arguments_.length % 2 !== 0) {
    throw new Error(usage());
  }
  const options = {};
  for (let index = 0; index < arguments_.length; index += 2) {
    const name = arguments_[index];
    const value = arguments_[index + 1];
    if (!['--archive', '--dockerfile', '--output'].includes(name) || !value) {
      throw new Error(usage());
    }
    const key = name.slice(2);
    if (Object.hasOwn(options, key)) {
      throw new Error(`duplicate option ${name}`);
    }
    options[key] = value;
  }
  if (!options.dockerfile || !options.output) throw new Error(usage());
  return options;
}

function readDockerfile(path) {
  const absolute = resolve(path);
  const metadata = lstatSync(absolute);
  if (!metadata.isFile() || metadata.isSymbolicLink()) {
    throw new Error(`${path} must be a regular non-symlink file`);
  }
  if (metadata.size > MAXIMUM_DOCKERFILE_BYTES) {
    throw new Error(`${path} exceeds ${MAXIMUM_DOCKERFILE_BYTES} bytes`);
  }
  return { bytes: readFileSync(absolute), name: basename(absolute) };
}

function run() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(`${usage()}\n`);
    return;
  }
  const dockerfile = readDockerfile(options.dockerfile);
  const archiveEvidence = options.archive
    ? readAndVerifyAndroidNdkArchive(options.archive)
    : undefined;
  const record = createAndroidNdkProvenanceRecord({
    archiveEvidence,
    dockerfileBytes: dockerfile.bytes,
    dockerfileName: dockerfile.name,
    timestamp: canonicalTimestamp(),
  });
  const output = resolve(options.output);
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, `${JSON.stringify(record, null, 2)}\n`, { flag: 'wx' });
  process.stdout.write(
    `Android NDK provenance record written to ${output}\n` +
      `Revision: ${record.ndk.revision}\n` +
      `Release ready: ${record.releaseReady}\n`
  );
}

if (
  process.argv[1] &&
  basename(process.argv[1]) === 'create-android-ndk-provenance-record.mjs'
) {
  try {
    run();
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`
    );
    process.exitCode = 1;
  }
}
