import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import test from 'node:test';

import { sealEvidenceTree } from '../scripts/e2e/seal-evidence-tree.mjs';

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const sealer = join(process.cwd(), 'scripts', 'e2e', 'seal-evidence-tree.mjs');

function runSealer(root) {
  return new Promise((resolveRun) => {
    const child = spawn(process.execPath, [sealer, root], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('close', (status) => resolveRun({ status, stderr, stdout }));
  });
}

test('atomically seals and replays every retained evidence file', () => {
  const root = mkdtempSync(join(tmpdir(), 'nfv-evidence-seal-'));
  try {
    const result = 'INITIAL_STATE=INCOMPLETE\nRESULT=PASSED\n';
    const candidate = 'exact candidate bytes\n';
    mkdirSync(join(root, 'npm'));
    writeFileSync(join(root, 'result.env'), result);
    writeFileSync(
      join(root, 'npm', 'react-native-nitro-file-viewer-1.0.0-rc.1.tgz'),
      candidate
    );

    const ledgerPath = sealEvidenceTree(root);
    assert.equal(
      readFileSync(ledgerPath, 'utf8'),
      `${hash(candidate)}  ./npm/react-native-nitro-file-viewer-1.0.0-rc.1.tgz\n` +
        `${hash(result)}  ./result.env\n`
    );
    assert.throws(() => sealEvidenceTree(root), /refusing to overwrite/u);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('refuses to seal an evidence tree containing a symbolic link', () => {
  const root = mkdtempSync(join(tmpdir(), 'nfv-evidence-symlink-'));
  try {
    writeFileSync(join(root, 'result.env'), 'RESULT=PASSED\n');
    symlinkSync(join(root, 'result.env'), join(root, 'result-link.env'));
    assert.throws(() => sealEvidenceTree(root), /symbolic link/u);
    assert.throws(
      () => readFileSync(join(root, 'evidence-tree-sha256.txt')),
      /ENOENT/u
    );
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('orders evidence paths by stable UTF-8 bytes instead of locale', () => {
  const root = mkdtempSync(join(tmpdir(), 'nfv-evidence-order-'));
  const entries = new Map([
    ['Z-uppercase.txt', 'upper\n'],
    ['_underscore.txt', 'underscore\n'],
    ['a-lower.txt', 'lower\n'],
    ['result.env', 'RESULT=PASSED\n'],
    ['~tilde.txt', 'tilde\n'],
  ]);
  try {
    for (const [name, contents] of entries) {
      writeFileSync(join(root, name), contents);
    }
    const ledger = readFileSync(sealEvidenceTree(root), 'utf8');
    const orderedNames = ledger
      .trimEnd()
      .split('\n')
      .map((line) => line.slice(66));
    const expectedNames = [...entries.keys()]
      .sort((left, right) =>
        Buffer.compare(Buffer.from(left, 'utf8'), Buffer.from(right, 'utf8'))
      )
      .map((name) => `./${name}`);
    assert.deepEqual(orderedNames, expectedNames);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('concurrent sealers publish exactly one ledger without overwriting', () => {
  const root = mkdtempSync(join(tmpdir(), 'nfv-evidence-concurrent-'));
  writeFileSync(join(root, 'result.env'), 'RESULT=PASSED\n');
  return Promise.all(Array.from({ length: 8 }, () => runSealer(root)))
    .then((results) => {
      assert.equal(results.filter(({ status }) => status === 0).length, 1);
      assert.equal(results.filter(({ status }) => status === 65).length, 7);
      for (const result of results.filter(({ status }) => status !== 0)) {
        assert.match(result.stderr, /refusing to overwrite/u);
      }
      assert.equal(
        readFileSync(join(root, 'evidence-tree-sha256.txt'), 'utf8'),
        `${hash('RESULT=PASSED\n')}  ./result.env\n`
      );
      const temporaryPrefix = `.${basename(root)}.evidence-tree-sha256.txt.tmp-`;
      assert.deepEqual(
        readdirSync(dirname(root)).filter((name) =>
          name.startsWith(temporaryPrefix)
        ),
        []
      );
    })
    .finally(() => {
      rmSync(root, { force: true, recursive: true });
    });
});
