import { createHash } from 'node:crypto';
import { lstat, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { verifyArtifactFile } from './preflight.mjs';
import { ownerPhaseHostSourcePaths } from './owner-pair-phase-source-paths.mjs';

const BINDING_KEYS = Object.freeze([
  'hostApkSha256', 'packageSha256', 'fixtureSha256',
  'sourceManifestSha256',
]);
const ARTIFACT_KEYS = Object.freeze([
  'hostApk', 'packageArchive', 'fixture', 'sourceManifest',
]);
const SOURCE_CLOSURE = Object.freeze([
  'scripts/repository/android/retained-memory/owner-pair-artifact-registration.mjs',
  'scripts/repository/android/retained-memory/owner-pair-artifact-preflight.mjs',
  'scripts/repository/android/retained-memory/owner-pair-phase-runner.mjs',
  'scripts/repository/android/retained-memory/owner-pair-phase-capture.mjs',
  'scripts/repository/android/retained-memory/owner-pair-phase-ui.mjs',
  'scripts/repository/android/retained-memory/owner-pair-phase-live-hooks.mjs',
  'scripts/repository/android/retained-memory/owner-pair-phase-source-paths.mjs',
  'scripts/repository/android/retained-memory/diagnostic-host/App.tsx.template',
  'scripts/repository/android/retained-memory/diagnostic-host/owner-phase-protocol.mjs',
  'scripts/repository/android/retained-memory/collector.mjs',
  'scripts/repository/android/retained-memory/hierarchy.mjs',
  'scripts/repository/android/retained-memory/budgets.mjs',
  'scripts/repository/android/retained-memory/process-scope.mjs',
  'scripts/repository/android/retained-memory/preflight.mjs',
  'scripts/repository/android/retained-memory-protocol.mjs',
]);
const MAX_JSON_BYTES = 2 * 1024 * 1024;
const SHA256 = /^[0-9a-f]{64}$/u;
function check(ok, message) { if (!ok) throw new Error(message); }
function exactKeys(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    isDeepStrictEqual(Object.keys(value).sort(), [...keys].sort());
}
function digest(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
function relativeFile(input) {
  return typeof input === 'string' && input.length > 0 &&
    !path.isAbsolute(input) && path.normalize(input) === input &&
    input !== '.' && !input.startsWith(`..${path.sep}`) &&
    !input.includes(`.${path.sep}`);
}
async function canonicalFile(root, relative) {
  check(relativeFile(relative), 'noncanonical owner artifact path');
  const file = path.resolve(root, relative);
  check(file.startsWith(root + path.sep) && await realpath(file) === file &&
    path.relative(root, file) === relative,
  'owner artifact path escapes the canonical root or contains a link');
  return file;
}
function validateBindings(value) {
  check(exactKeys(value, BINDING_KEYS) &&
    BINDING_KEYS.every(key => typeof value[key] === 'string' && SHA256.test(value[key])),
  'invalid preregistered owner artifact bindings');
  return structuredClone(value);
}
function validateArtifactEntry(value) {
  check(exactKeys(value, ['path', 'bytes']) && relativeFile(value.path) &&
    Number.isSafeInteger(value.bytes) && value.bytes > 0 &&
    value.bytes <= 4 * 1024 ** 3,
  'invalid owner artifact entry');
}

// Pure local byte preflight. It does not install, launch, query ADB, or prove
// that the APK was built from the listed sources. Review the host source list
// and APK provenance before registering a fresh diagnostic process.
export async function verifyOwnerPairArtifactBindings({
  repositoryRoot, bindings, artifacts, hostSourcePaths,
  ownerPhaseHostRootRelative,
}) {
  check(typeof repositoryRoot === 'string' && path.isAbsolute(repositoryRoot),
    'absolute owner repository root required');
  const rootInfo = await lstat(repositoryRoot);
  check(rootInfo.isDirectory() && !rootInfo.isSymbolicLink() &&
    await realpath(repositoryRoot) === repositoryRoot,
  'owner repository root is not canonical');
  const expected = validateBindings(bindings);
  check(exactKeys(artifacts, ARTIFACT_KEYS), 'incomplete owner artifact inventory');
  for (const key of ARTIFACT_KEYS) validateArtifactEntry(artifacts[key]);
  check(Array.isArray(hostSourcePaths) && hostSourcePaths.length > 0 &&
    hostSourcePaths.length <= 256 - SOURCE_CLOSURE.length &&
    hostSourcePaths.every(relativeFile) &&
    new Set(hostSourcePaths).size === hostSourcePaths.length &&
    hostSourcePaths.every(file => !SOURCE_CLOSURE.includes(file) &&
      !ARTIFACT_KEYS.some(key => artifacts[key].path === file)),
  'explicit nonempty diagnostic-host source inventory required');
  if (ownerPhaseHostRootRelative !== undefined) {
    check(isDeepStrictEqual([...hostSourcePaths].sort(),
      ownerPhaseHostSourcePaths(ownerPhaseHostRootRelative)),
    'incomplete held-phase host source inventory');
  }

  const files = {};
  for (const key of ARTIFACT_KEYS)
    files[key] = await canonicalFile(repositoryRoot, artifacts[key].path);
  check(new Set(Object.values(files)).size === ARTIFACT_KEYS.length,
    'owner artifacts must be distinct files');
  const manifestIdentity = {
    bytes: artifacts.sourceManifest.bytes,
    sha256: expected.sourceManifestSha256,
  };
  check(manifestIdentity.bytes <= MAX_JSON_BYTES, 'oversized owner source manifest');
  await verifyArtifactFile(files.sourceManifest, manifestIdentity);
  const manifestBytes = await readFile(files.sourceManifest);
  check(manifestBytes.length === manifestIdentity.bytes &&
    digest(manifestBytes) === manifestIdentity.sha256,
  'owner source manifest changed before parsing');
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  check(exactKeys(manifest, ['schemaVersion', 'sources']) &&
    manifest.schemaVersion === 1 && Array.isArray(manifest.sources) &&
    manifest.sources.length <= 256,
  'invalid owner source manifest');
  const expectedSources = [...SOURCE_CLOSURE, ...hostSourcePaths].sort();
  check(manifest.sources.length === expectedSources.length &&
    isDeepStrictEqual(manifest.sources.map(item => item.path), expectedSources),
  'owner source manifest does not match the reviewed dependency inventory');
  const sourceFiles = [];
  for (const source of manifest.sources) {
    check(exactKeys(source, ['path', 'bytes', 'sha256']) &&
      Number.isSafeInteger(source.bytes) && source.bytes > 0 &&
      source.bytes <= MAX_JSON_BYTES && SHA256.test(source.sha256),
    'invalid owner source entry');
    const file = await canonicalFile(repositoryRoot, source.path);
    await verifyArtifactFile(file, source);
    sourceFiles.push({ file, identity: source });
  }
  const artifactHashes = {
    hostApk: expected.hostApkSha256,
    packageArchive: expected.packageSha256,
    fixture: expected.fixtureSha256,
  };
  for (const key of ['hostApk', 'packageArchive', 'fixture'])
    await verifyArtifactFile(files[key], {
      bytes: artifacts[key].bytes, sha256: artifactHashes[key],
    });
  // Recheck the small source closure after the large APK read. This catches
  // ordinary edits during preflight without duplicating a costly APK hash.
  for (const source of sourceFiles)
    await verifyArtifactFile(source.file, source.identity);
  await verifyArtifactFile(files.sourceManifest, manifestIdentity);
  return Object.freeze({
    claim: 'LOCAL_OWNER_ARTIFACT_BYTES_ONLY', releaseAcceptance: false,
    bindings: Object.freeze(expected), sourceCount: sourceFiles.length,
    hostSourceCount: hostSourcePaths.length,
    artifactBytes: Object.freeze(Object.fromEntries(
      ARTIFACT_KEYS.map(key => [key, artifacts[key].bytes]))),
  });
}

export const OWNER_PAIR_REQUIRED_SOURCE_PATHS = SOURCE_CLOSURE;
