import { createHash } from 'node:crypto';
import {
  chmodSync,
  lstatSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';

export const IOS_CRASH_SNAPSHOT_MANIFEST = 'nfv-ios-crash-snapshot.json';
export const IOS_CRASH_SNAPSHOT_SCHEMA_VERSION = 1;
export const IOS_CRASH_SNAPSHOT_LIMITS = Object.freeze({
  fileBytes: 64 * 1024 * 1024,
  fileCount: 8_192,
  manifestBytes: 4 * 1024 * 1024,
  totalBytes: 512 * 1024 * 1024,
});

export function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function normalizedRelativePath(root, path) {
  const value = relative(root, path).split(sep).join('/');
  if (
    value.length === 0 ||
    isAbsolute(value) ||
    value.includes('\\') ||
    value.split('/').some((segment) => segment === '' || segment === '..')
  ) {
    throw new Error('iOS crash snapshot contains an unsafe path.');
  }
  return value;
}

function compareText(left, right) {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function safeManifestPath(value) {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value !== IOS_CRASH_SNAPSHOT_MANIFEST &&
    !isAbsolute(value) &&
    !value.includes('\\') &&
    value.split('/').every((segment) => segment !== '' && segment !== '..')
  );
}

function visitSnapshotTree(root, directory, entries) {
  for (const item of readdirSync(directory, { withFileTypes: true }).sort(
    (left, right) => compareText(left.name, right.name)
  )) {
    const path = join(directory, item.name);
    const relativePath = normalizedRelativePath(root, path);
    if (relativePath === IOS_CRASH_SNAPSHOT_MANIFEST) continue;
    const metadata = lstatSync(path);
    if (metadata.isSymbolicLink()) {
      throw new Error('iOS crash snapshot must not contain symbolic links.');
    }
    if (metadata.isDirectory()) {
      visitSnapshotTree(root, path, entries);
      continue;
    }
    if (!metadata.isFile()) {
      throw new Error(
        'iOS crash snapshot contains an unsupported filesystem entry.'
      );
    }
    if (metadata.size > IOS_CRASH_SNAPSHOT_LIMITS.fileBytes) {
      throw new Error('iOS crash snapshot contains an oversized file.');
    }
    const bytes = readFileSync(path);
    entries.push({
      bytes: bytes.length,
      path: relativePath,
      sha256: sha256(bytes),
    });
    if (entries.length > IOS_CRASH_SNAPSHOT_LIMITS.fileCount) {
      throw new Error('iOS crash snapshot contains too many files.');
    }
  }
}

export function snapshotTree(root) {
  const metadata = lstatSync(root);
  if (!metadata.isDirectory() || metadata.isSymbolicLink()) {
    throw new Error('iOS crash snapshot root must be a real directory.');
  }
  const entries = [];
  visitSnapshotTree(root, root, entries);
  entries.sort((left, right) => compareText(left.path, right.path));
  const totalBytes = entries.reduce((total, entry) => total + entry.bytes, 0);
  if (totalBytes > IOS_CRASH_SNAPSHOT_LIMITS.totalBytes) {
    throw new Error('iOS crash snapshot exceeds the aggregate size limit.');
  }
  const digestInput = entries
    .map((entry) => `${entry.path}\0${String(entry.bytes)}\0${entry.sha256}\n`)
    .join('');
  return {
    entries,
    fileCount: entries.length,
    sha256: sha256(digestInput),
    totalBytes,
  };
}

function validTimestamp(value) {
  return (
    typeof value === 'string' &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value
  );
}

function validateManifest(manifest) {
  if (
    manifest?.schemaVersion !== IOS_CRASH_SNAPSHOT_SCHEMA_VERSION ||
    manifest.platform !== 'ios' ||
    !validTimestamp(manifest.capturedAt) ||
    !/^[0-9a-f]{64}$/u.test(manifest.deviceIdSha256 ?? '') ||
    !/^[A-Za-z0-9.-]+$/u.test(manifest.bundleId ?? '') ||
    manifest.tool?.name !== 'xcrun devicectl' ||
    typeof manifest.tool.version !== 'string' ||
    manifest.tool.version.length === 0 ||
    !Array.isArray(manifest.export?.entries) ||
    !Number.isSafeInteger(manifest.export?.fileCount) ||
    !Number.isSafeInteger(manifest.export?.totalBytes) ||
    !/^[0-9a-f]{64}$/u.test(manifest.export?.sha256 ?? '')
  ) {
    throw new Error('iOS crash snapshot manifest is malformed.');
  }
  if (
    manifest.export.fileCount < 0 ||
    manifest.export.fileCount > IOS_CRASH_SNAPSHOT_LIMITS.fileCount ||
    manifest.export.totalBytes < 0 ||
    manifest.export.totalBytes > IOS_CRASH_SNAPSHOT_LIMITS.totalBytes ||
    manifest.export.entries.length !== manifest.export.fileCount
  ) {
    throw new Error('iOS crash snapshot manifest exceeds its declared limits.');
  }
  const paths = new Set();
  let totalBytes = 0;
  let previousPath = null;
  for (const entry of manifest.export.entries) {
    if (
      !safeManifestPath(entry?.path) ||
      !Number.isSafeInteger(entry.bytes) ||
      entry.bytes < 0 ||
      entry.bytes > IOS_CRASH_SNAPSHOT_LIMITS.fileBytes ||
      !/^[0-9a-f]{64}$/u.test(entry.sha256 ?? '') ||
      paths.has(entry.path) ||
      (previousPath !== null && compareText(previousPath, entry.path) >= 0)
    ) {
      throw new Error('iOS crash snapshot manifest contains an invalid entry.');
    }
    paths.add(entry.path);
    previousPath = entry.path;
    totalBytes += entry.bytes;
  }
  const digestInput = manifest.export.entries
    .map((entry) => `${entry.path}\0${String(entry.bytes)}\0${entry.sha256}\n`)
    .join('');
  if (
    totalBytes !== manifest.export.totalBytes ||
    sha256(digestInput) !== manifest.export.sha256
  ) {
    throw new Error('iOS crash snapshot manifest aggregate is invalid.');
  }
}

export function createCrashSnapshotManifest({
  bundleId,
  capturedAt,
  deviceId,
  root,
  toolVersion,
}) {
  const export_ = snapshotTree(root);
  const manifest = {
    bundleId,
    capturedAt,
    deviceIdSha256: sha256(deviceId),
    export: export_,
    platform: 'ios',
    schemaVersion: IOS_CRASH_SNAPSHOT_SCHEMA_VERSION,
    tool: {
      name: 'xcrun devicectl',
      version: toolVersion.trim(),
    },
  };
  validateManifest(manifest);
  return manifest;
}

export function writeCrashSnapshotManifest(root, manifest) {
  validateManifest(manifest);
  writeFileSync(
    join(root, IOS_CRASH_SNAPSHOT_MANIFEST),
    `${JSON.stringify(manifest, null, 2)}\n`,
    { mode: 0o600 }
  );
}

export function loadVerifiedCrashSnapshot(root) {
  const manifestPath = join(root, IOS_CRASH_SNAPSHOT_MANIFEST);
  const manifestMetadata = lstatSync(manifestPath);
  if (
    !manifestMetadata.isFile() ||
    manifestMetadata.isSymbolicLink() ||
    manifestMetadata.size > IOS_CRASH_SNAPSHOT_LIMITS.manifestBytes
  ) {
    throw new Error(
      'iOS crash snapshot manifest is not a bounded regular file.'
    );
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  validateManifest(manifest);
  const actual = snapshotTree(root);
  if (JSON.stringify(actual) !== JSON.stringify(manifest.export)) {
    throw new Error('iOS crash snapshot contents do not match its manifest.');
  }
  return { manifest, root };
}

export function hardenSnapshotPermissions(root) {
  const visit = (path) => {
    const metadata = lstatSync(path);
    if (metadata.isSymbolicLink()) {
      throw new Error('iOS crash snapshot must not contain symbolic links.');
    }
    if (metadata.isDirectory()) {
      chmodSync(path, 0o700);
      for (const item of readdirSync(path)) visit(join(path, item));
      return;
    }
    if (!metadata.isFile()) {
      throw new Error(
        'iOS crash snapshot contains an unsupported filesystem entry.'
      );
    }
    chmodSync(path, 0o600);
  };
  visit(root);
}
