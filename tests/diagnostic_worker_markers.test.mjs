import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';

const project = resolve(import.meta.dirname, '..');
const sourceDirectory = 'android/src/main/java/com/margelo/nitro/nitrofileviewer';
const files = ['LibreOfficeWorkerProtocol.kt', 'LibreOfficeWorkerService.kt',
  'RemoteLibreOfficeDocumentBackend.kt'];
const helper = resolve(project,
  'scripts/repository/android/retained-memory/diagnostic-host/apply-worker-exit-markers.sh');

function run(mode, root) {
  return spawnSync('bash', [helper, mode, root], { encoding: 'utf8' });
}

function contents(root) {
  return files.map(file => readFileSync(join(root, sourceDirectory, file), 'utf8'));
}

test('worker marker helper checks then instruments only an isolated consumer, preserving sources on refusal', () => {
  const scratch = mkdtempSync(resolve(project, '.artifacts/worker-marker-test-'));
  const root = join(scratch, 'host/node_modules/react-native-nitro-file-viewer');
  try {
    mkdirSync(join(root, sourceDirectory), { recursive: true });
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'react-native-nitro-file-viewer' }));
    for (const file of files) {
      copyFileSync(resolve(project, sourceDirectory, file), join(root, sourceDirectory, file));
    }
    const production = contents(project);
    assert.equal(run('--apply', project).status, 64);
    assert.deepEqual(contents(project), production);
    const check = run('--check', root);
    assert.equal(check.status, 0, `${check.stdout}\n${check.stderr}`);
    assert.deepEqual(contents(root), production);
    const apply = run('--apply', root);
    assert.equal(apply.status, 0, `${apply.stdout}\n${apply.stderr}`);
    const instrumented = contents(root);
    assert.match(instrumented[0], /TRACE_CLIENT_PID/u);
    assert.match(instrumented[1], /event=service_kill_intent/u);
    assert.match(instrumented[2], /logExitEvent\("client_kill_intent"/u);
    assert.notEqual(run('--apply', root).status, 0);
    assert.deepEqual(contents(root), instrumented);
    assert.deepEqual(contents(project), production);

    for (const file of files) {
      copyFileSync(resolve(project, sourceDirectory, file), join(root, sourceDirectory, file));
    }
    const protocolPath = join(root, sourceDirectory, files[0]);
    writeFileSync(protocolPath, readFileSync(protocolPath, 'utf8')
      .replace('const val OPERATION = "operation"', 'const val OPERATION = "changed-operation"'));
    const drifted = contents(root);
    assert.notEqual(run('--apply', root).status, 0);
    assert.deepEqual(contents(root), drifted);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});
