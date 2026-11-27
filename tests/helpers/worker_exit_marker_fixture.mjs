import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const project = resolve(import.meta.dirname, '../..');
const sourceDirectory = 'android/src/main/java/com/margelo/nitro/nitrofileviewer';
const patchPath = resolve(project,
  'scripts/repository/android/retained-memory/diagnostic-host/worker-exit-markers.patch');

export function instrumentedWorkerSources() {
  const root = mkdtempSync(join(tmpdir(), 'nfv-worker-marker-fixture-'));
  try {
    mkdirSync(join(root, sourceDirectory), { recursive: true });
    const files = ['LibreOfficeWorkerProtocol.kt', 'LibreOfficeWorkerService.kt',
      'RemoteLibreOfficeDocumentBackend.kt'];
    for (const file of files) {
      copyFileSync(resolve(project, sourceDirectory, file), join(root, sourceDirectory, file));
    }
    const result = spawnSync('patch', ['--batch', '--forward', '--fuzz=0', '-p1',
      '--directory', root, '--input', patchPath], { encoding: 'utf8' });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    assert.doesNotMatch(result.stdout, /fuzz/iu);
    return Object.fromEntries(files.map(file => [file,
      readFileSync(join(root, sourceDirectory, file), 'utf8')]));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
