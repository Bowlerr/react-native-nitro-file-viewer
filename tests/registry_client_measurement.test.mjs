import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import {
  mkdir,
  mkdtemp,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import { measureRegistryClient } from '../scripts/repository/release/measure-registry-client.mjs';
import {
  MAXIMUM_NPM_PACKAGE_BYTES,
  REQUIRED_SIZE_CATEGORIES,
  validateSizeCeilingManifests,
} from '../scripts/verify-release-size-ceilings.mjs';

const tgz = 'candidate/react-native-nitro-file-viewer-1.0.1.tgz';

async function clientFixture(t, client) {
  const root = await mkdtemp(join(tmpdir(), 'nfv-client-sizes-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const outputs = `${client}/android/app/build/outputs`;
  const app = `${client}-derived/Build/Products/Release-iphoneos/NitroFileViewerExample.app`;
  for (const path of [
    tgz,
    'candidate/maven/io/github/bowlerr/nitro-file-viewer-libreoffice-runtime/1.0.1/nitro-file-viewer-libreoffice-runtime-1.0.1.aar',
    'candidate/ios/NitroFileViewerLibreOfficeRuntime-1.0.1.zip',
    `${outputs}/apk/release/app-release-unsigned.apk`,
    `${outputs}/bundle/release/app-release.aab`,
    `${app}/NitroFileViewerExample`,
    `${app}/main.jsbundle`,
    client === 'npm' ? 'npm/package-lock.json' : 'yarn/yarn.lock',
  ]) {
    const file = join(root, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, 'fixture');
  }
  return root;
}

for (const client of ['npm', 'yarn']) {
  test(`${client} measures the retained outputs and never grants approval`, async (t) => {
    const root = await clientFixture(t, client);
    const { candidate, proposal } = await measureRegistryClient(root, client);
    assert.deepEqual(
      candidate.artifacts.map((a) => a.category),
      REQUIRED_SIZE_CATEGORIES
    );
    assert.equal(
      candidate.artifacts.find((a) => a.measurement === 'tree').bytes,
      14
    );
    assert.equal(proposal.acceptance.state, 'pending');
    assert.ok(proposal.artifacts.every((a) => a.maximumBytes === a.bytes));
    const errors = validateSizeCeilingManifests(proposal, candidate);
    assert.ok(errors.includes('baseline.acceptance.state must equal accepted'));
    assert.ok(
      errors.every((error) => error.startsWith('baseline.acceptance.'))
    );
    await writeFile(
      join(root, tgz),
      Buffer.alloc(MAXIMUM_NPM_PACKAGE_BYTES + 1)
    );
    await assert.rejects(measureRegistryClient(root, client), /576 KiB/);
  });
}

test('missing builds, linked output directories and empty files block proposals', async (t) => {
  const root = await clientFixture(t, 'npm');
  await assert.rejects(
    measureRegistryClient(root, '../npm'),
    /Choose npm or yarn/
  );
  await rename(join(root, 'npm'), join(root, 'old'));
  await assert.rejects(measureRegistryClient(root, 'npm'), { code: 'ENOENT' });
  await symlink('old', join(root, 'npm'), 'dir');
  await assert.rejects(measureRegistryClient(root, 'npm'), /Symbolic link/);
  await rm(join(root, 'npm'));
  await rename(join(root, 'old'), join(root, 'npm'));
  await writeFile(join(root, 'npm/package-lock.json'), '');
  await assert.rejects(measureRegistryClient(root, 'npm'), /Empty input/);
});
