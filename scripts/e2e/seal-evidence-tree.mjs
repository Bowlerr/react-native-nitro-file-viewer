#!/usr/bin/env node

import { Buffer } from 'node:buffer';
import { createHash, randomUUID } from 'node:crypto';
import {
  lstatSync,
  linkSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';

const LEDGER_NAME = 'evidence-tree-sha256.txt';
const SHA256_PATTERN = /^[0-9a-f]{64}$/u;

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function compareEvidencePath(left, right) {
  return Buffer.compare(Buffer.from(left, 'utf8'), Buffer.from(right, 'utf8'));
}

function safeRelativePath(root, path) {
  const candidate = relative(root, path).split(sep).join('/');
  if (
    candidate.length === 0 ||
    candidate.startsWith('../') ||
    candidate === '..' ||
    candidate.includes('\\') ||
    candidate.split('/').some((part) =>
      [...part].some((character) => {
        const codePoint = character.codePointAt(0);
        return codePoint <= 0x1f || codePoint === 0x7f;
      })
    )
  ) {
    throw new Error(`unsafe evidence path: ${candidate || '<root>'}`);
  }
  return candidate;
}

function retainedFiles(root) {
  const files = [];
  const visit = (directory) => {
    for (const entry of readdirSync(directory).sort(compareEvidencePath)) {
      const path = join(directory, entry);
      const metadata = lstatSync(path);
      const relativePath = safeRelativePath(root, path);
      if (metadata.isSymbolicLink()) {
        throw new Error(`evidence contains a symbolic link: ${relativePath}`);
      }
      if (metadata.isDirectory()) {
        visit(path);
      } else if (metadata.isFile()) {
        if (relativePath !== LEDGER_NAME) files.push({ path, relativePath });
      } else {
        throw new Error(
          `evidence contains a non-regular entry: ${relativePath}`
        );
      }
    }
  };
  visit(root);
  return files.sort((a, b) =>
    compareEvidencePath(a.relativePath, b.relativePath)
  );
}

export function sealEvidenceTree(evidenceRoot) {
  const root = resolve(evidenceRoot);
  const rootMetadata = lstatSync(root);
  if (!rootMetadata.isDirectory() || rootMetadata.isSymbolicLink()) {
    throw new Error('evidence root must be a non-symlink directory');
  }
  const ledgerPath = join(root, LEDGER_NAME);
  try {
    lstatSync(ledgerPath);
    throw new Error('refusing to overwrite an existing evidence ledger');
  } catch (error) {
    if (!error || error.code !== 'ENOENT') throw error;
  }

  const files = retainedFiles(root);
  if (files.length === 0) throw new Error('evidence tree contains no files');
  const ledger = files
    .map(({ path, relativePath }) => `${sha256(path)}  ./${relativePath}\n`)
    .join('');

  for (const line of ledger.trimEnd().split('\n')) {
    const match = /^([0-9a-f]{64})[ ]{2}[.][/]([^\n]+)$/u.exec(line);
    if (!match || !SHA256_PATTERN.test(match[1])) {
      throw new Error('generated evidence ledger is malformed');
    }
    const expectedPath = safeRelativePath(root, join(root, match[2]));
    if (
      expectedPath !== match[2] ||
      sha256(join(root, match[2])) !== match[1]
    ) {
      throw new Error(`evidence ledger replay failed: ${match[2]}`);
    }
  }

  const temporaryPath = join(
    dirname(root),
    `.${basename(root)}.${LEDGER_NAME}.tmp-${process.pid}-${randomUUID()}`
  );
  try {
    writeFileSync(temporaryPath, ledger, { encoding: 'utf8', flag: 'wx' });
    if (readFileSync(temporaryPath, 'utf8') !== ledger) {
      throw new Error('temporary evidence ledger replay failed');
    }
    try {
      linkSync(temporaryPath, ledgerPath);
    } catch (error) {
      if (error && error.code === 'EEXIST') {
        throw new Error('refusing to overwrite an existing evidence ledger');
      }
      throw error;
    }
    if (readFileSync(ledgerPath, 'utf8') !== ledger) {
      throw new Error('published evidence ledger replay failed');
    }
  } finally {
    rmSync(temporaryPath, { force: true });
  }
  return ledgerPath;
}

if (basename(process.argv[1] || '') === 'seal-evidence-tree.mjs') {
  if (process.argv.length !== 3) {
    console.error(`usage: ${process.argv[1]} /absolute/path/to/evidence-root`);
    process.exit(64);
  }
  try {
    const ledgerPath = sealEvidenceTree(process.argv[2]);
    console.log(`Sealed Android E2E evidence: ${ledgerPath}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(65);
  }
}
