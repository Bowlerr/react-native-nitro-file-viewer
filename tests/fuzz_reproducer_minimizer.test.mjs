import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

import { minimizeBuffer } from '../scripts/minimize-fuzz-reproducer.mjs';

test('minimizer retains a deterministic literal crash trigger', () => {
  const input = Buffer.from('discard-prefix::CRASH::discard-suffix');
  const result = minimizeBuffer(
    input,
    (candidate) => candidate.includes(Buffer.from('CRASH')),
    500
  );

  assert.equal(result.minimized.toString(), 'CRASH');
  assert.ok(result.executions > 0);
  assert.ok(result.executions <= 500);
});

test('minimizer respects its replay execution ceiling', () => {
  const input = Buffer.from('0123456789');
  const result = minimizeBuffer(input, () => false, 3);

  assert.deepEqual(result.minimized, input);
  assert.equal(result.executions, 3);
});

test('CLI retains hashes only after baseline and minimized confirmations', () => {
  const directory = mkdtempSync(join(tmpdir(), 'nfv-minimizer-test.'));
  try {
    const replay = join(directory, 'replay.mjs');
    const input = join(directory, 'input.bin');
    const output = join(directory, 'output.bin');
    writeFileSync(
      replay,
      [
        '#!/usr/bin/env node',
        "const { readFileSync } = await import('node:fs');",
        'const bytes = readFileSync(process.argv[2]);',
        "if (bytes.includes(Buffer.from('TRIGGER'))) {",
        "  process.stderr.write('NFV_TEST_DIAGNOSTIC\\n');",
        '  process.exit(86);',
        '}',
      ].join('\n')
    );
    chmodSync(replay, 0o700);
    writeFileSync(input, 'discard-prefix::TRIGGER::discard-suffix');

    const result = spawnSync(
      process.execPath,
      [
        resolve('scripts/minimize-fuzz-reproducer.mjs'),
        replay,
        input,
        output,
        'NFV_TEST_DIAGNOSTIC',
      ],
      {
        encoding: 'utf8',
        env: Object.assign({}, process.env, {
          NFV_FUZZ_MINIMIZER_MAX_EXECUTIONS: '500',
          NFV_FUZZ_REPLAY_TIMEOUT_MS: '1000',
        }),
      }
    );
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(output, 'utf8'), 'TRIGGER');
    const report = JSON.parse(readFileSync(`${output}.report.json`, 'utf8'));
    assert.equal(report.signature, 'NFV_TEST_DIAGNOSTIC');
    assert.equal(report.reproducibilityRuns, 3);
    assert.equal(report.originalBytes, 39);
    assert.equal(report.minimizedBytes, 7);
    assert.match(report.originalSha256, /^[0-9a-f]{64}$/u);
    assert.match(report.minimizedSha256, /^[0-9a-f]{64}$/u);
    assert.match(report.replayBinarySha256, /^[0-9a-f]{64}$/u);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('CLI does not accept a timed-out replay as a crash reproduction', () => {
  const directory = mkdtempSync(join(tmpdir(), 'nfv-minimizer-timeout.'));
  try {
    const replay = join(directory, 'replay.mjs');
    const input = join(directory, 'input.bin');
    const output = join(directory, 'output.bin');
    writeFileSync(
      replay,
      [
        '#!/usr/bin/env node',
        "process.stderr.write('NFV_TEST_DIAGNOSTIC\\n');",
        'setInterval(() => {}, 1000);',
      ].join('\n')
    );
    chmodSync(replay, 0o700);
    writeFileSync(input, 'TRIGGER');

    const result = spawnSync(
      process.execPath,
      [
        resolve('scripts/minimize-fuzz-reproducer.mjs'),
        replay,
        input,
        output,
        'NFV_TEST_DIAGNOSTIC',
      ],
      {
        encoding: 'utf8',
        env: Object.assign({}, process.env, {
          NFV_FUZZ_MINIMIZER_MAX_EXECUTIONS: '10',
          NFV_FUZZ_REPLAY_TIMEOUT_MS: '100',
        }),
      }
    );
    assert.equal(result.status, 1);
    assert.match(result.stderr, /did not reproduce/u);
    assert.equal(existsSync(output), false);
    assert.equal(existsSync(`${output}.report.json`), false);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
