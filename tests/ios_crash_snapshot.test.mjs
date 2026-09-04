import assert from 'node:assert/strict';
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  createCrashSnapshotManifest,
  hardenSnapshotPermissions,
  IOS_CRASH_SNAPSHOT_LIMITS,
  IOS_CRASH_SNAPSHOT_MANIFEST,
  loadVerifiedCrashSnapshot,
  snapshotTree,
  writeCrashSnapshotManifest,
} from '../scripts/ios/crash-snapshot.mjs';
import { selectRecentCrashReports } from '../scripts/ios/capture-crash-snapshot.mjs';

function temporaryDirectory(testContext) {
  const root = mkdtempSync(join(tmpdir(), 'nfv-ios-crash-snapshot-'));
  testContext.after(() => rmSync(root, { force: true, recursive: true }));
  return root;
}

function createFixtureSnapshot(testContext) {
  const root = temporaryDirectory(testContext);
  mkdirSync(join(root, 'system-crash-logs'));
  writeFileSync(
    join(root, 'installed-app.json'),
    '{"bundleIdentifier":"com.example.viewer"}\n'
  );
  writeFileSync(
    join(root, 'system-crash-logs', 'unrelated.ips'),
    '{"procName":"SpringBoard"}\n'
  );
  hardenSnapshotPermissions(root);
  const manifest = createCrashSnapshotManifest({
    bundleId: 'com.example.viewer',
    capturedAt: '2026-08-18T12:00:00.000Z',
    deviceId: '00008110-DEVICE-IDENTIFIER',
    root,
    toolVersion: 'devicectl version fixture',
  });
  writeCrashSnapshotManifest(root, manifest);
  return { manifest, root };
}

test('creates a deterministic, device-redacted and permission-hardened snapshot', (testContext) => {
  const { manifest, root } = createFixtureSnapshot(testContext);
  const verified = loadVerifiedCrashSnapshot(root);

  assert.deepEqual(verified.manifest, manifest);
  assert.equal(lstatSync(root).mode & 0o077, 0);
  assert.equal(lstatSync(join(root, 'installed-app.json')).mode & 0o077, 0);
  assert.equal(
    lstatSync(join(root, IOS_CRASH_SNAPSHOT_MANIFEST)).mode & 0o077,
    0
  );
  assert.doesNotMatch(
    readFileSync(join(root, IOS_CRASH_SNAPSHOT_MANIFEST), 'utf8'),
    /00008110-DEVICE-IDENTIFIER/u
  );
});

test('rejects content changed after the manifest was written', (testContext) => {
  const { root } = createFixtureSnapshot(testContext);
  writeFileSync(
    join(root, 'system-crash-logs', 'unrelated.ips'),
    '{"procName":"tampered"}\n'
  );
  assert.throws(
    () => loadVerifiedCrashSnapshot(root),
    /contents do not match/u
  );
});

test('rejects manifest traversal, duplicate entries, and aggregate tampering', (testContext) => {
  const { root } = createFixtureSnapshot(testContext);
  const manifestPath = join(root, IOS_CRASH_SNAPSHOT_MANIFEST);
  const original = JSON.parse(readFileSync(manifestPath, 'utf8'));

  const traversal = structuredClone(original);
  traversal.export.entries[0].path = '../outside';
  writeFileSync(manifestPath, JSON.stringify(traversal));
  assert.throws(() => loadVerifiedCrashSnapshot(root), /invalid entry/u);

  const duplicate = structuredClone(original);
  duplicate.export.entries[1] = structuredClone(duplicate.export.entries[0]);
  writeFileSync(manifestPath, JSON.stringify(duplicate));
  assert.throws(() => loadVerifiedCrashSnapshot(root), /invalid entry/u);

  const aggregate = structuredClone(original);
  aggregate.export.totalBytes += 1;
  writeFileSync(manifestPath, JSON.stringify(aggregate));
  assert.throws(() => loadVerifiedCrashSnapshot(root), /aggregate is invalid/u);
});

test('rejects symbolic links and oversized files without reading their contents', (testContext) => {
  const root = temporaryDirectory(testContext);
  writeFileSync(join(root, 'target'), 'safe');
  symlinkSync('target', join(root, 'linked'));
  assert.throws(() => snapshotTree(root), /symbolic links/u);

  const boundedRoot = temporaryDirectory(testContext);
  const oversized = join(boundedRoot, 'oversized.ips');
  writeFileSync(oversized, '');
  truncateSync(oversized, IOS_CRASH_SNAPSHOT_LIMITS.fileBytes + 1);
  assert.throws(() => snapshotTree(boundedRoot), /oversized file/u);
});

test('permission hardening rejects symlinks before following them', (testContext) => {
  const root = temporaryDirectory(testContext);
  chmodSync(root, 0o755);
  symlinkSync('/tmp', join(root, 'external'));
  assert.throws(() => hardenSnapshotPermissions(root), /symbolic links/u);
});

function remoteReport(
  relativePath,
  {
    bytes = 1024,
    lastModDate = '2026-08-27T18:00:00.000Z',
    readable = true,
    symbolicLink = false,
  } = {}
) {
  return {
    metadata: { lastModDate, size: bytes },
    relativePath,
    resources: {
      isDirectory: false,
      isReadable: readable,
      isSymbolicLink: symbolicLink,
    },
  };
}

test('selects only bounded recent top-level crash reports for the CoreDevice fallback', () => {
  const inventory = {
    result: {
      files: [
        remoteReport('NitroFileViewerExample-2026-08-27-180000.ips'),
        remoteReport('JetsamEvent-2026-08-27-180001.ips', { bytes: 2048 }),
        remoteReport('recent.spindump.txt'),
        remoteReport('Reminders/volatile.ips'),
        remoteReport('nested/live.log'),
        remoteReport('old.ips', {
          lastModDate: '2026-08-01T00:00:00.000Z',
        }),
      ],
    },
  };
  assert.deepEqual(
    selectRecentCrashReports(inventory, '2026-08-27T19:00:00.000Z').map(
      (entry) => entry.path
    ),
    [
      'JetsamEvent-2026-08-27-180001.ips',
      'NitroFileViewerExample-2026-08-27-180000.ips',
      'recent.spindump.txt',
    ]
  );
});

test('fails closed on unsafe eligible reports, future dates, and malformed inventories', () => {
  assert.throws(
    () =>
      selectRecentCrashReports(
        {
          result: {
            files: [remoteReport('linked.ips', { symbolicLink: true })],
          },
        },
        '2026-08-27T19:00:00.000Z'
      ),
    /unsafe report/u
  );
  assert.throws(
    () =>
      selectRecentCrashReports(
        {
          result: {
            files: [
              remoteReport('future.ips', {
                lastModDate: '2026-08-27T20:00:01.000Z',
              }),
            ],
          },
        },
        '2026-08-27T19:00:00.000Z'
      ),
    /future report/u
  );
  assert.throws(
    () => selectRecentCrashReports({}, '2026-08-27T19:00:00.000Z'),
    /malformed or oversized/u
  );
});
