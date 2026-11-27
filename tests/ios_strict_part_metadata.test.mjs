import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
const root = fileURLToPath(new URL('..', import.meta.url));
test(
  'production strict part metadata validates whole JSON and top-level decisions',
  { timeout: 60000 },
  () => {
    const scratch = mkdtempSync(
      join(process.env.NFV_STRICT_EVIDENCE_DIR || tmpdir(), 'nfv-strict-')
    );
    const binary = join(scratch, 'strict-metadata');
    const args = [
      '--sdk',
      'macosx',
      'clang++',
      '-std=c++20',
      '-O0',
      '-I',
      join(root, 'cpp/libreoffice'),
      join(root, 'cpp/libreoffice/NitroLibreOfficeKitParsing.cpp'),
      join(root, 'tests/libreoffice_strict_part_metadata_test.cpp'),
      '-lz',
      '-o',
      binary,
    ];
    const compile = spawnSync('/usr/bin/xcrun', args, {
      encoding: 'utf8',
      timeout: 45000,
      maxBuffer: 1048576,
    });
    console.log(
      JSON.stringify({
        phase: 'compile',
        tool: '/usr/bin/xcrun',
        args,
        status: compile.status,
        stdout: compile.stdout,
        stderr: compile.stderr,
      })
    );
    assert.ifError(compile.error);
    assert.equal(compile.status, 0, compile.stderr);
    const run = spawnSync(binary, [], {
      encoding: 'utf8',
      timeout: 10000,
      maxBuffer: 1048576,
    });
    console.log(
      JSON.stringify({
        phase: 'run',
        tool: binary,
        status: run.status,
        stdout: run.stdout,
        stderr: run.stderr,
      })
    );
    assert.ifError(run.error);
    assert.equal(run.status, 0, run.stderr || run.stdout);
  }
);
