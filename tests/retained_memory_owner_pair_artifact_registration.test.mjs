import assert from 'node:assert/strict';
import { readFile, rename, stat, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { registerOwnerPairArtifacts } from
  '../scripts/repository/android/retained-memory/owner-pair-artifact-registration.mjs';
import { verifyOwnerPairArtifactBindings } from
  '../scripts/repository/android/retained-memory/owner-pair-artifact-preflight.mjs';
import { ownerPhaseHostSourcePaths } from
  '../scripts/repository/android/retained-memory/owner-pair-phase-source-paths.mjs';
import { createOwnerPairArtifactFixture } from
  './helpers/owner_pair_artifact_fixture.mjs';

async function input(t) {
  const hostRoot = 'diagnostic';
  const fixture = await createOwnerPairArtifactFixture(t, {
    hostSourcePaths: ownerPhaseHostSourcePaths(hostRoot),
    ownerPhaseHostRootRelative: hostRoot,
  });
  return {
    repositoryRoot: fixture.repositoryRoot,
    output: 'evidence/registration.json',
    artifacts: Object.fromEntries(
      ['hostApk', 'packageArchive', 'fixture'].map(key =>
        [key, fixture.artifacts[key].path])),
    ownerPhaseHostRootRelative: hostRoot,
    expectedPackageSha256: fixture.bindings.packageSha256,
    expectedFixtureSha256: fixture.bindings.fixtureSha256,
  };
}

test('one-shot owner registration binds exact diagnostic bytes and all 32 host files', async t => {
  const args = await input(t);
  const registration = await registerOwnerPairArtifacts(args);
  const result = await verifyOwnerPairArtifactBindings(registration);
  assert.equal(result.claim, 'LOCAL_OWNER_ARTIFACT_BYTES_ONLY');
  assert.equal(result.hostSourceCount, 32);
  assert.equal(result.releaseAcceptance, false);
  const file = path.join(args.repositoryRoot, args.output);
  const saved = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(saved.claim, result.claim);
  assert.equal(saved.releaseAcceptance, false);
  assert.deepEqual(saved.registration, registration);
  assert.equal((await stat(file)).mode & 0o777, 0o400);
  await assert.rejects(registerOwnerPairArtifacts(args), /already exists/u);
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), saved);
});

test('owner registration rejects mismatched frozen input before writing evidence', async t => {
  const args = await input(t);
  await assert.rejects(registerOwnerPairArtifacts({
    ...args, expectedPackageSha256: '0'.repeat(64),
  }), /identity mismatch/u);
  await assert.rejects(readFile(path.join(args.repositoryRoot, `${args.output}.sources.json`)),
    /ENOENT/u);
  await assert.rejects(registerOwnerPairArtifacts({
    ...args, expectedFixtureSha256: '0'.repeat(64),
  }), /identity mismatch/u);
});

test('owner registration rejects missing APK and linked source before publication', async t => {
  const args = await input(t);
  const apk = path.join(args.repositoryRoot, args.artifacts.hostApk);
  await rename(apk, `${apk}.held`);
  await assert.rejects(registerOwnerPairArtifacts(args), /ENOENT/u);
  await rename(`${apk}.held`, apk);
  const source = path.join(args.repositoryRoot,
    ownerPhaseHostSourcePaths(args.ownerPhaseHostRootRelative)[0]);
  await rename(source, `${source}.real`);
  await symlink(`${source}.real`, source);
  await assert.rejects(registerOwnerPairArtifacts(args), /contains a link/u);
  await assert.rejects(readFile(path.join(args.repositoryRoot, args.output)), /ENOENT/u);
});

test('owner registration rejects escaped output and ambiguous artifact inventory', async t => {
  const args = await input(t);
  await assert.rejects(registerOwnerPairArtifacts({ ...args, output: '../outside.json' }),
    /noncanonical/u);
  await assert.rejects(registerOwnerPairArtifacts({
    ...args, artifacts: { ...args.artifacts, extra: 'evidence/extra.bin' },
  }), /exact owner diagnostic artifact paths/u);
  await assert.rejects(registerOwnerPairArtifacts({
    ...args, output: args.artifacts.packageArchive,
  }), /collides with an input/u);
});

test('owner registration never overwrites an existing target or emits a partial manifest', async t => {
  const args = await input(t);
  const output = path.join(args.repositoryRoot, args.output);
  await writeFile(output, 'preserve-existing-registration\n');
  await assert.rejects(registerOwnerPairArtifacts(args), /already exists/u);
  assert.equal(await readFile(output, 'utf8'), 'preserve-existing-registration\n');
  await assert.rejects(readFile(path.join(args.repositoryRoot, `${args.output}.sources.json`)),
    /ENOENT/u);
});
