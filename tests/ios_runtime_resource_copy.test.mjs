import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
  buildResourceManifest,
  createResourceCopier,
  COPY_LIMITS,
} from '../tools/libreoffice/ios-runtime-resource-copy.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const helper = path.join(
  root,
  'tools/libreoffice/ios-runtime-resource-copy.mjs'
);
const hash = (b) => crypto.createHash('sha256').update(b).digest('hex');
const component = (name, b) => ({
  type: 'file',
  name,
  hashes: [{ alg: 'SHA-256', content: hash(b) }],
  properties: [
    { name: 'nitro-file-viewer:runtime-path', value: name },
    { name: 'nitro-file-viewer:size-bytes', value: String(b.length) },
  ],
});
async function fixture(t) {
  const temporary = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), 'nfv-resource-copy-unit-'))
  );
  t.after(() => fs.rm(temporary, { recursive: true, force: true }));
  const runtimeRoot = path.join(temporary, 'input'),
    destinationRoot = path.join(temporary, 'output');
  await fs.mkdir(runtimeRoot, { mode: 0o700 });
  await fs.mkdir(destinationRoot, { mode: 0o700 });
  await fs.mkdir(path.join(runtimeRoot, 'resources/deep'), {
    recursive: true,
    mode: 0o750,
  });
  await fs.chmod(path.join(runtimeRoot, 'resources/deep'), 0o750);
  await fs.mkdir(path.join(runtimeRoot, 'notices'), { mode: 0o755 });
  const files = [
    ['resources/z.txt', Buffer.from('small resource\n'), 0o644],
    ['resources/deep/a.dat', Buffer.from('bounded reads and writes\n'), 0o755],
    ['resources/deep/empty.dat', Buffer.alloc(0), 0o644],
    ['notices/LibreOffice-NOTICE.txt', Buffer.from('notice\n'), 0o644],
  ];
  for (const [name, b, mode] of files) {
    await fs.writeFile(path.join(runtimeRoot, name), b, { mode });
    await fs.chmod(path.join(runtimeRoot, name), mode);
  }
  const sbom = { components: files.map(([name, b]) => component(name, b)) };
  const sbomPath = path.join(temporary, 'runtime.cdx.json');
  await fs.writeFile(sbomPath, JSON.stringify(sbom), { mode: 0o600 });
  return { runtimeRoot, destinationRoot, sbomPath, sbom, files };
}

test('resource manifest is deterministic, maps notices and ignores libraries', () => {
  const sbom = {
    components: [
      component('resources/z.dat', Buffer.from('z')),
      component('libraries/libfoo.a', Buffer.from('a')),
      component('notices/LibreOffice-NOTICE.txt', Buffer.from('n')),
      component('resources/a.dat', Buffer.alloc(0)),
    ],
  };
  const a = buildResourceManifest(sbom),
    b = buildResourceManifest({ components: [...sbom.components].reverse() });
  assert.deepEqual(a, b);
  assert.deepEqual(
    a.map((r) => r.destinationPath),
    ['notices/LibreOffice-NOTICE.txt', 'a.dat', 'z.dat']
  );
  assert.equal(Object.isFrozen(a), true);
  assert.equal(Object.isFrozen(a[0]), true);
});

test('tiny real files retain bytes, executable mode, notice paths and directory mode', async (t) => {
  const f = await fixture(t),
    copier = createResourceCopier({ umask: 0o077, limits: { chunkBytes: 7 } });
  const result = await copier.copy({
    ...f,
    manifest: buildResourceManifest(f.sbom),
  });
  for (const [source, body, mode] of f.files) {
    const destination = path.join(
      f.destinationRoot,
      source.replace(/^resources\//, '')
    );
    assert.deepEqual(await fs.readFile(destination), body);
    assert.equal((await fs.stat(destination)).mode & 0o777, mode & ~0o077);
  }
  assert.equal(
    (await fs.stat(path.join(f.destinationRoot, 'deep'))).mode & 0o777,
    0o750
  );
  assert.equal(result.filesCopied, 4);
  assert.equal(
    result.bytesCopied,
    f.files.reduce((n, f) => n + f[1].length, 0)
  );
  assert.equal(result.openDescriptors, 0);
  assert.equal(result.pendingOperations, 0);
  assert.equal(result.totalStarted, result.totalSettled);
  assert.equal(result.peakDescriptors, 2);
  assert.equal(result.busy, false);
  await assert.rejects(
    copier.copy({ ...f, manifest: buildResourceManifest(f.sbom) }),
    { code: 'COPY_ONE_USE' }
  );
});

test('SBOM reader closes its descriptor before bounded manifest copying', async (t) => {
  const f = await fixture(t),
    copier = createResourceCopier({ limits: { chunkBytes: 11 } });
  const result = await copier.copyFromSbom(f);
  assert.equal(result.filesCopied, 4);
  assert.equal(result.firstFailure, null);
  assert.equal(result.openDescriptors, 0);
  assert.equal(result.totalStarted, result.totalSettled);
  assert.ok(result.peakDescriptors <= 2);
});

test('CLI copies only the tiny private unit fixture and exits with closure summary', async (t) => {
  const f = await fixture(t),
    r = spawnSync(
      process.execPath,
      [helper, f.runtimeRoot, f.destinationRoot, f.sbomPath],
      { encoding: 'utf8', timeout: 5000 }
    );
  assert.equal(r.error, undefined);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, '');
  const result = JSON.parse(r.stdout);
  assert.equal(result.filesCopied, 4);
  assert.equal(result.openDescriptors, 0);
  assert.equal(result.pendingOperations, 0);
  assert.equal(result.totalStarted, result.totalSettled);
});

test('packaging calls whole-resource helper and corresponding source includes it without npm inclusion', async () => {
  const producer = await fs.readFile(
    path.join(root, 'scripts/libreoffice/package-ios-runtime-xcframework.sh'),
    'utf8'
  );
  const source = await fs.readFile(
    path.join(root, 'scripts/libreoffice/package-corresponding-source.sh'),
    'utf8'
  );
  const pkg = JSON.parse(
    await fs.readFile(path.join(root, 'package.json'), 'utf8')
  );
  assert.match(
    producer,
    /node "\$repository_root\/tools\/libreoffice\/ios-runtime-resource-copy\.mjs"/
  );
  assert.doesNotMatch(producer, /cp -R "\$runtime_dir\/resources/);
  assert.match(source, /ios-runtime-resource-copy\.mjs \\/);
  assert.equal(
    pkg.files.some((p) => p === 'tools' || p.startsWith('tools/')),
    false
  );
  assert.equal(
    pkg.files.includes(
      '!scripts/libreoffice/package-ios-runtime-xcframework.sh'
    ),
    true
  );
  assert.equal(
    pkg.files.includes('!scripts/libreoffice/package-corresponding-source.sh'),
    true
  );
  assert.equal(COPY_LIMITS.chunkBytes, 1048576);
});
