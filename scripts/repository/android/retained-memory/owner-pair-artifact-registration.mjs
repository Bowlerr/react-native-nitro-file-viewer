import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  OWNER_PAIR_REQUIRED_SOURCE_PATHS,
  verifyOwnerPairArtifactBindings,
} from './owner-pair-artifact-preflight.mjs';
import { ownerPhaseHostSourcePaths } from './owner-pair-phase-source-paths.mjs';

const SHA256 = /^[0-9a-f]{64}$/u;
const ARTIFACT_KEYS = Object.freeze(['hostApk', 'packageArchive', 'fixture']);
const MAX_SOURCE_BYTES = 2 * 1024 * 1024;
function check(ok, message) { if (!ok) throw new Error(message); }
function relativeFile(value) {
  return typeof value === 'string' && value.length > 0 &&
    !path.isAbsolute(value) && path.normalize(value) === value &&
    value !== '.' && !value.startsWith(`..${path.sep}`) &&
    !value.includes(`.${path.sep}`);
}
async function canonicalExisting(root, relative) {
  check(relativeFile(relative), 'noncanonical owner registration path');
  const file = path.resolve(root, relative);
  check(file.startsWith(root + path.sep) &&
    await realpath(file) === file && path.relative(root, file) === relative,
  'owner registration path escapes root or contains a link');
  return file;
}
async function identity(root, relative, limit) {
  const file = await canonicalExisting(root, relative);
  const before = await lstat(file);
  check(before.isFile() && !before.isSymbolicLink() && before.size > 0 &&
    before.size <= limit, 'invalid owner registration file');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  const after = await lstat(file);
  check(before.ino === after.ino && before.dev === after.dev &&
    before.size === after.size && before.mtimeMs === after.mtimeMs,
  'owner registration file changed while hashing');
  return { path: relative, bytes: before.size, sha256: hash.digest('hex') };
}
async function canonicalOutput(root, relative) {
  check(relativeFile(relative), 'noncanonical owner registration output');
  const file = path.resolve(root, relative);
  check(file.startsWith(root + path.sep) &&
    await realpath(path.dirname(file)) === path.dirname(file),
  'owner registration output escapes root or has linked parent');
  return file;
}
async function writeExclusive(file, bytes) {
  const handle = await open(file, 'wx', 0o400);
  try {
    await handle.writeFile(bytes);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

// Register one built, instrumented diagnostic APK. This hashes local bytes and
// never builds, installs, launches, queries ADB, or asserts APK provenance.
// The caller must independently review the build log and installed APK.
export async function registerOwnerPairArtifacts({
  repositoryRoot, output, artifacts, ownerPhaseHostRootRelative,
  expectedPackageSha256, expectedFixtureSha256,
}) {
  check(typeof repositoryRoot === 'string' && path.isAbsolute(repositoryRoot),
    'absolute owner registration root required');
  const rootInfo = await lstat(repositoryRoot);
  check(rootInfo.isDirectory() && !rootInfo.isSymbolicLink() &&
    await realpath(repositoryRoot) === repositoryRoot,
  'owner registration root is not canonical');
  check(SHA256.test(expectedPackageSha256) && SHA256.test(expectedFixtureSha256),
    'explicit frozen package and fixture hashes required');
  check(artifacts && typeof artifacts === 'object' && !Array.isArray(artifacts) &&
    isDeepStrictEqual(Object.keys(artifacts).sort(), [...ARTIFACT_KEYS].sort()),
  'exact owner diagnostic artifact paths required');
  const hostSourcePaths = ownerPhaseHostSourcePaths(ownerPhaseHostRootRelative);
  const sourcePaths = [...OWNER_PAIR_REQUIRED_SOURCE_PATHS, ...hostSourcePaths].sort();
  const sourceManifestPath = `${output}.sources.json`;
  check(![output, sourceManifestPath].some(relative =>
    sourcePaths.includes(relative) || Object.values(artifacts).includes(relative)),
  'owner registration output collides with an input');
  const [outputFile, sourceManifestFile] = await Promise.all([
    canonicalOutput(repositoryRoot, output),
    canonicalOutput(repositoryRoot, sourceManifestPath),
  ]);
  check(outputFile !== sourceManifestFile, 'owner registration outputs must be distinct');
  for (const file of [outputFile, sourceManifestFile]) {
    try {
      await lstat(file);
      throw new Error('owner registration output already exists');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  const sources = [];
  for (const relative of sourcePaths)
    sources.push(await identity(repositoryRoot, relative, MAX_SOURCE_BYTES));
  const artifactEntries = {};
  for (const key of ARTIFACT_KEYS)
    artifactEntries[key] = await identity(repositoryRoot, artifacts[key], 4 * 1024 ** 3);
  check(artifactEntries.packageArchive.sha256 === expectedPackageSha256 &&
    artifactEntries.fixture.sha256 === expectedFixtureSha256,
  'frozen package or fixture identity mismatch');
  const sourceManifestBytes = Buffer.from(JSON.stringify({ schemaVersion: 1, sources }) + '\n');
  check(sourceManifestBytes.length <= MAX_SOURCE_BYTES,
    'owner source manifest exceeds preflight limit');
  await writeExclusive(sourceManifestFile, sourceManifestBytes);
  const sourceManifest = await identity(repositoryRoot, sourceManifestPath, MAX_SOURCE_BYTES);
  const bindings = {
    hostApkSha256: artifactEntries.hostApk.sha256,
    packageSha256: artifactEntries.packageArchive.sha256,
    fixtureSha256: artifactEntries.fixture.sha256,
    sourceManifestSha256: sourceManifest.sha256,
  };
  const registration = {
    repositoryRoot,
    bindings,
    artifacts: Object.fromEntries([
      ...ARTIFACT_KEYS.map(key => [key, {
        path: artifactEntries[key].path, bytes: artifactEntries[key].bytes,
      }]),
      ['sourceManifest', { path: sourceManifest.path, bytes: sourceManifest.bytes }],
    ]),
    hostSourcePaths,
    ownerPhaseHostRootRelative,
  };
  await verifyOwnerPairArtifactBindings(registration);
  await writeExclusive(outputFile, Buffer.from(JSON.stringify({
    schemaVersion: 1,
    claim: 'LOCAL_OWNER_ARTIFACT_BYTES_ONLY',
    releaseAcceptance: false,
    registration,
  }, null, 2) + '\n'));
  return registration;
}
