import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

test(
  'worksheet close is terminal and tiny-host navigation remains allocated',
  { timeout: 60000 },
  () => {
    const control = fileURLToPath(
      new URL('./ios_worksheet_lifecycle_control.mjs', import.meta.url)
    );
    const result = spawnSync(process.execPath, [control], {
      encoding: 'utf8',
      timeout: 55000,
      maxBuffer: 1048576,
    });
    assert.ifError(result.error);
    console.log(result.stdout.trim());
    assert.equal(result.status, 0, result.stderr || result.stdout);
  }
);
