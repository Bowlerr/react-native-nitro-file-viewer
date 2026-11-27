import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { OWNER_PAIR_REQUIRED_SOURCE_PATHS } from
  '../../scripts/repository/android/retained-memory/owner-pair-artifact-preflight.mjs';

export const HOST_SOURCES = Object.freeze([
  'diagnostic/App.tsx',
  'diagnostic/ownership-protocol.mjs',
  'diagnostic/MainActivity.kt',
]);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

export async function createOwnerPairArtifactFixture(t, {
  hostSourcePaths = HOST_SOURCES,
  ownerPhaseHostRootRelative,
} = {}) {
  const temporary = await mkdtemp(path.join(tmpdir(), 'nfv-owner-artifacts-'));
  const root = await realpath(temporary);
  t.after(() => rm(root, { recursive: true, force: true }));
  const sourcePaths = [...OWNER_PAIR_REQUIRED_SOURCE_PATHS, ...hostSourcePaths].sort();
  const sources = [];
  for (const relative of sourcePaths) {
    const file = path.join(root, relative);
    await mkdir(path.dirname(file), { recursive: true });
    const bytes = Buffer.from(`synthetic-source:${relative}\n`);
    await writeFile(file, bytes);
    sources.push({ path: relative, bytes: bytes.length, sha256: hash(bytes) });
  }
  const artifacts = {};
  const bindings = {};
  for (const [key, binding, value] of [
    ['hostApk', 'hostApkSha256', 'synthetic-apk'],
    ['packageArchive', 'packageSha256', 'synthetic-package'],
    ['fixture', 'fixtureSha256', 'synthetic-fixture'],
  ]) {
    const relative = `evidence/${key}.bin`;
    const file = path.join(root, relative);
    await mkdir(path.dirname(file), { recursive: true });
    const bytes = Buffer.from(value);
    await writeFile(file, bytes);
    artifacts[key] = { path: relative, bytes: bytes.length };
    bindings[binding] = hash(bytes);
  }
  const sourceManifest = 'evidence/source-manifest.json';
  const manifestBytes = Buffer.from(JSON.stringify({ schemaVersion: 1, sources }) + '\n');
  await writeFile(path.join(root, sourceManifest), manifestBytes);
  artifacts.sourceManifest = { path: sourceManifest, bytes: manifestBytes.length };
  bindings.sourceManifestSha256 = hash(manifestBytes);
  return {
    repositoryRoot: root, bindings, artifacts,
    hostSourcePaths: [...hostSourcePaths],
    ...(ownerPhaseHostRootRelative === undefined ? {} :
      { ownerPhaseHostRootRelative }),
  };
}
