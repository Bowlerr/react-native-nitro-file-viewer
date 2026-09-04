import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  createAndroidNdkProvenanceRecord,
  readAndVerifyAndroidNdkArchive,
  verifyAndroidNdkArchiveEvidence,
} from '../scripts/create-android-ndk-provenance-record.mjs';

const EXPECTED_URL =
  'https://dl.google.com/android/repository/android-ndk-r27b-linux.zip';
const EXPECTED_SHA1 = '6fc476b2e57d7c01ac0c95817746b927035b9749';
const EXPECTED_SHA256 =
  '33e16af1a6bbabe12cad54b2117085c07eab7e4fa67cdd831805f0e94fd826c1';
const EXPECTED_REVISION = '27.1.12297006';

function dockerfile(overrides = {}) {
  return Buffer.from(
    [
      `ARG ANDROID_NDK_ARCHIVE_NAME=${Object.hasOwn(overrides, 'archiveName') ? overrides.archiveName : 'android-ndk-r27b-linux.zip'}`,
      `ARG ANDROID_NDK_UNPACKED_DIRECTORY=${Object.hasOwn(overrides, 'unpackedDirectory') ? overrides.unpackedDirectory : 'android-ndk-r27b'}`,
      `ARG ANDROID_NDK_URL=${Object.hasOwn(overrides, 'url') ? overrides.url : EXPECTED_URL}`,
      `ARG ANDROID_NDK_BYTES=${Object.hasOwn(overrides, 'bytes') ? overrides.bytes : '663976775'}`,
      `ARG ANDROID_NDK_SHA1=${Object.hasOwn(overrides, 'sha1') ? overrides.sha1 : EXPECTED_SHA1}`,
      `ARG ANDROID_NDK_SHA256=${Object.hasOwn(overrides, 'sha256') ? overrides.sha256 : EXPECTED_SHA256}`,
      `ARG ANDROID_NDK_REVISION=${Object.hasOwn(overrides, 'revision') ? overrides.revision : EXPECTED_REVISION}`,
      '',
    ].join('\n')
  );
}

test('NDK provenance binds official r27b metadata and remains fail-closed', () => {
  const record = createAndroidNdkProvenanceRecord({
    dockerfileBytes: dockerfile(),
    dockerfileName: 'android-engine.Dockerfile',
    timestamp: '2026-08-20T00:00:00.000Z',
  });
  assert.equal(record.releaseReady, false);
  assert.equal(record.ndk.revision, EXPECTED_REVISION);
  assert.equal(record.ndk.archiveUrl, EXPECTED_URL);
  assert.equal(record.ndk.publishedArchiveBytes, 663976775);
  assert.equal(record.ndk.publishedSha1, EXPECTED_SHA1);
  assert.equal(record.ndk.observedSha256, null);
  assert.equal(record.verification.archiveSha256Observed, false);
  assert.match(record.builderInput.sha256, /^[a-f0-9]{64}$/u);
});

test('NDK provenance rejects any altered official identity field', () => {
  for (const overrides of [
    { archiveName: 'android-ndk-r27-linux.zip' },
    { unpackedDirectory: 'android-ndk-r27' },
    { url: 'https://example.invalid/android-ndk-r27b-linux.zip' },
    { bytes: '663976774' },
    { sha1: '0'.repeat(40) },
    { sha256: '0'.repeat(64) },
    { revision: '27.0.0' },
  ]) {
    assert.throws(
      () =>
        createAndroidNdkProvenanceRecord({
          dockerfileBytes: dockerfile(overrides),
          dockerfileName: 'android-engine.Dockerfile',
          timestamp: '2026-08-20T00:00:00.000Z',
        }),
      /does not match official r27b metadata/u
    );
  }
});

test('NDK provenance rejects missing or duplicated builder arguments', () => {
  const missing = Buffer.from(
    `ARG ANDROID_NDK_URL=${EXPECTED_URL}\nARG ANDROID_NDK_REVISION=${EXPECTED_REVISION}\n`
  );
  assert.throws(
    () =>
      createAndroidNdkProvenanceRecord({
        dockerfileBytes: missing,
        dockerfileName: 'android-engine.Dockerfile',
        timestamp: '2026-08-20T00:00:00.000Z',
      }),
    /ANDROID_NDK_ARCHIVE_NAME.*<missing>/u
  );

  const duplicated = Buffer.concat([
    dockerfile(),
    Buffer.from(`ARG ANDROID_NDK_SHA1=${EXPECTED_SHA1}\n`),
  ]);
  assert.throws(
    () =>
      createAndroidNdkProvenanceRecord({
        dockerfileBytes: duplicated,
        dockerfileName: 'android-engine.Dockerfile',
        timestamp: '2026-08-20T00:00:00.000Z',
      }),
    /repeats ANDROID_NDK_SHA1/u
  );
});

test('NDK provenance is deterministic and never records an input path', () => {
  const input = {
    dockerfileBytes: dockerfile(),
    dockerfileName: 'android-engine.Dockerfile',
    timestamp: '2026-08-20T00:00:00.000Z',
  };
  const first = createAndroidNdkProvenanceRecord(input);
  const second = createAndroidNdkProvenanceRecord(input);
  assert.deepEqual(second, first);
  assert.equal(JSON.stringify(first).includes('/Users/'), false);
  assert.throws(
    () =>
      createAndroidNdkProvenanceRecord({
        dockerfileBytes: input.dockerfileBytes,
        dockerfileName: '/private/tmp/android-engine.Dockerfile',
        timestamp: input.timestamp,
      }),
    /must be a basename/u
  );
});

test('NDK archive evidence upgrades the record without claiming artifact readiness', () => {
  const evidence = {
    name: 'android-ndk-r27b-linux.zip',
    bytes: 663976775,
    sha1: EXPECTED_SHA1,
    sha256: EXPECTED_SHA256,
  };
  const record = createAndroidNdkProvenanceRecord({
    archiveEvidence: evidence,
    dockerfileBytes: dockerfile(),
    dockerfileName: 'android-engine.Dockerfile',
    timestamp: '2026-08-20T00:00:00.000Z',
  });
  assert.equal(record.releaseReady, false);
  assert.equal(record.ndk.observedSha256, evidence.sha256);
  assert.equal(record.verification.archiveBytesObserved, true);
  assert.equal(record.verification.archiveSha256Observed, true);
  assert.equal(record.unresolved.length, 2);
  assert.equal(
    record.unresolved.some((item) => item.startsWith('Capture')),
    false
  );
});

test('NDK archive evidence rejects wrong size, SHA-1, or SHA-256', () => {
  const expected = {
    archiveName: 'fixture.zip',
    archiveBytes: 7,
    archiveSha1: 'b'.repeat(40),
    archiveSha256: 'c'.repeat(64),
  };
  const valid = {
    name: 'fixture.zip',
    bytes: 7,
    sha1: 'b'.repeat(40),
    sha256: 'c'.repeat(64),
  };
  assert.deepEqual(verifyAndroidNdkArchiveEvidence(valid, expected), valid);
  for (const evidence of [
    { name: valid.name, bytes: 8, sha1: valid.sha1, sha256: valid.sha256 },
    { name: valid.name, bytes: 7, sha1: 'd'.repeat(40), sha256: valid.sha256 },
    { name: valid.name, bytes: 7, sha1: valid.sha1, sha256: 'invalid' },
  ]) {
    assert.throws(
      () => verifyAndroidNdkArchiveEvidence(evidence, expected),
      /NDK archive (?:size|SHA-1|SHA-256)/u
    );
  }
});

test('NDK archive reader streams and verifies a regular exact file', (context) => {
  const root = mkdtempSync(join(tmpdir(), 'nitro-ndk-provenance-'));
  context.after(() => rmSync(root, { force: true, recursive: true }));
  const contents = Buffer.from('fixture archive bytes');
  const expected = {
    archiveName: 'fixture.zip',
    archiveBytes: contents.length,
    archiveSha1: createHash('sha1').update(contents).digest('hex'),
  };
  const path = join(root, expected.archiveName);
  writeFileSync(path, contents);
  const evidence = readAndVerifyAndroidNdkArchive(path, expected);
  assert.equal(evidence.bytes, contents.length);
  assert.equal(
    evidence.sha256,
    createHash('sha256').update(contents).digest('hex')
  );

  const link = join(root, 'linked.zip');
  symlinkSync(path, link);
  assert.throws(
    () =>
      readAndVerifyAndroidNdkArchive(link, {
        archiveName: 'linked.zip',
        archiveBytes: contents.length,
        archiveSha1: expected.archiveSha1,
      }),
    /regular non-symlink file/u
  );
});
