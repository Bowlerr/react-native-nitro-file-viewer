import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, rename, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  OWNER_PAIR_REQUIRED_SOURCE_PATHS,
  verifyOwnerPairArtifactBindings,
} from '../scripts/repository/android/retained-memory/owner-pair-artifact-preflight.mjs';
import { ownerPhaseHostSourcePaths } from
  '../scripts/repository/android/retained-memory/owner-pair-phase-source-paths.mjs';
import { createOwnerPairArtifactFixture, HOST_SOURCES } from
  './helpers/owner_pair_artifact_fixture.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');

test('declared owner source closure covers all current relative ESM imports', async () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const declared = new Set(OWNER_PAIR_REQUIRED_SOURCE_PATHS);
  const installedPackageView =
    'scripts/repository/android/retained-memory/diagnostic-host/node_modules/react-native-nitro-file-viewer/src/NitroFileViewerView';
  for (const relative of declared) {
    const source = await readFile(path.join(root, relative), 'utf8');
    for (const match of source.matchAll(/\bfrom\s+['"](\.[^'"]+)['"]|\bimport\s*\(\s*['"](\.[^'"]+)['"]\s*\)/gu)) {
      const target = path.relative(root,
        path.resolve(root, path.dirname(relative), match[1] ?? match[2]));
      // The diagnostic app imports this view through its own installed
      // package. Its bytes are bound by packageArchive, not a repo source file.
      if (relative.endsWith('/diagnostic-host/App.tsx.template') &&
        target === installedPackageView) continue;
      assert(declared.has(target), `${relative} imports an unregistered source: ${target}`);
    }
  }
});

test('owner preflight verifies exact APK, package, fixture, manifest, and source bytes', async t => {
  const input = await createOwnerPairArtifactFixture(t);
  const result = await verifyOwnerPairArtifactBindings(input);
  assert.equal(result.claim, 'LOCAL_OWNER_ARTIFACT_BYTES_ONLY');
  assert.equal(result.releaseAcceptance, false);
  assert.deepEqual(result.bindings, input.bindings);
  assert.equal(result.sourceCount, OWNER_PAIR_REQUIRED_SOURCE_PATHS.length + HOST_SOURCES.length);
  assert.equal(result.hostSourceCount, HOST_SOURCES.length);
});

test('held-phase profile binds the app and all native counter overrides', async t => {
  const hostRoot = 'diagnostic';
  const hostSourcePaths = ownerPhaseHostSourcePaths(hostRoot);
  const input = await createOwnerPairArtifactFixture(t, {
    hostSourcePaths, ownerPhaseHostRootRelative: hostRoot,
  });
  const result = await verifyOwnerPairArtifactBindings(input);
  assert.equal(result.hostSourceCount, hostSourcePaths.length);
  assert(hostSourcePaths.some(value => value.endsWith('/App.tsx')));
  assert(hostSourcePaths.some(value => value.endsWith('/NFVOwnershipCounters.cpp')));
  for (const file of [
    'LibreOfficeWorkerProtocol.kt',
    'LibreOfficeWorkerService.kt',
    'RemoteLibreOfficeDocumentBackend.kt',
  ]) {
    const markerPath = hostSourcePaths.find(value => value.endsWith(`/${file}`));
    assert(markerPath);
    const omittedMarker = structuredClone(input);
    omittedMarker.hostSourcePaths = omittedMarker.hostSourcePaths.filter(value =>
      value !== markerPath);
    await assert.rejects(verifyOwnerPairArtifactBindings(omittedMarker),
      /incomplete held-phase/u);
  }
  const omitted = structuredClone(input);
  omitted.hostSourcePaths = omitted.hostSourcePaths.filter(value =>
    !value.endsWith('/NFVOwnershipCounters.cpp'));
  await assert.rejects(verifyOwnerPairArtifactBindings(omitted),
    /incomplete held-phase/u);
  assert.throws(() => ownerPhaseHostSourcePaths('../diagnostic'), /canonical/u);
});

for (const key of ['hostApk', 'packageArchive', 'fixture']) {
  test(`owner preflight rejects a same-size changed ${key}`, async t => {
    const input = await createOwnerPairArtifactFixture(t);
    const file = path.join(input.repositoryRoot, input.artifacts[key].path);
    const bytes = await readFile(file);
    bytes[0] ^= 1;
    await writeFile(file, bytes);
    await assert.rejects(verifyOwnerPairArtifactBindings(input), /hash mismatch/u);
  });
}

test('owner preflight rejects a source changed after manifest registration', async t => {
  const input = await createOwnerPairArtifactFixture(t);
  const file = path.join(input.repositoryRoot, HOST_SOURCES[0]);
  const bytes = await readFile(file);
  bytes[0] ^= 1;
  await writeFile(file, bytes);
  await assert.rejects(verifyOwnerPairArtifactBindings(input), /hash mismatch/u);
});

test('owner preflight rejects an omitted diagnostic-host source even with a newly hashed manifest', async t => {
  const input = await createOwnerPairArtifactFixture(t);
  const file = path.join(input.repositoryRoot, input.artifacts.sourceManifest.path);
  const manifest = JSON.parse(await readFile(file, 'utf8'));
  manifest.sources = manifest.sources.filter(source => source.path !== HOST_SOURCES[0]);
  const bytes = Buffer.from(JSON.stringify(manifest) + '\n');
  await writeFile(file, bytes);
  input.artifacts.sourceManifest.bytes = bytes.length;
  input.bindings.sourceManifestSha256 = hash(bytes);
  await assert.rejects(verifyOwnerPairArtifactBindings(input), /dependency inventory/u);
});

test('owner preflight rejects linked source parents and escaped artifact paths', async t => {
  const input = await createOwnerPairArtifactFixture(t);
  const source = path.join(input.repositoryRoot, HOST_SOURCES[0]);
  await rename(source, `${source}.real`);
  await symlink(`${source}.real`, source);
  await assert.rejects(verifyOwnerPairArtifactBindings(input), /contains a link/u);
  const escaped = structuredClone(input);
  escaped.artifacts.hostApk.path = '../outside.apk';
  await assert.rejects(verifyOwnerPairArtifactBindings(escaped), /invalid owner artifact entry/u);
});

test('owner preflight rejects changed binding and malformed source schema', async t => {
  const input = await createOwnerPairArtifactFixture(t);
  const wrong = structuredClone(input);
  wrong.bindings.fixtureSha256 = wrong.bindings.packageSha256;
  await assert.rejects(verifyOwnerPairArtifactBindings(wrong), /hash mismatch/u);
  const file = path.join(input.repositoryRoot, input.artifacts.sourceManifest.path);
  const manifest = JSON.parse(await readFile(file, 'utf8'));
  manifest.unreviewed = true;
  const bytes = Buffer.from(JSON.stringify(manifest) + '\n');
  await writeFile(file, bytes);
  input.artifacts.sourceManifest.bytes = bytes.length;
  input.bindings.sourceManifestSha256 = hash(bytes);
  await assert.rejects(verifyOwnerPairArtifactBindings(input), /invalid owner source manifest/u);
});
