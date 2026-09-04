#!/usr/bin/env node

import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, sep } from 'node:path';

const [leftRoot, rightRoot] = process.argv.slice(2);
const COLIBRE_ARCHIVE = 'share/config/images_colibre.zip';
const MAIN_REGISTRY = 'share/registry/main.xcd';
const EMPTY_COMMON_REGISTRY_ELEMENT =
  '<oor:component-data xmlns:install="http://openoffice.org/2004/installation" ' +
  'oor:name="Common" oor:package="org.openoffice.Office"/>';

function usage() {
  throw new Error(
    `usage: ${process.argv[1]} /absolute/left/assets /absolute/right/assets`
  );
}

function listTree(root) {
  const entries = new Map();

  function visit(directory) {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort(
      (left, right) => left.name.localeCompare(right.name)
    )) {
      const path = join(directory, entry.name);
      const relativePath = relative(root, path).split(sep).join('/');
      const status = lstatSync(path);
      if (status.isSymbolicLink())
        throw new Error(`shared assets contain a symbolic link: ${path}`);
      if (status.isDirectory()) {
        entries.set(relativePath, 'directory');
        visit(path);
      } else if (status.isFile()) {
        entries.set(relativePath, 'file');
      } else {
        throw new Error(
          `shared assets contain an unsupported filesystem entry: ${path}`
        );
      }
    }
  }

  visit(root);
  return entries;
}

function assertSameTreeShape(left, right) {
  const leftEntries = listTree(left);
  const rightEntries = listTree(right);
  if (leftEntries.size !== rightEntries.size) {
    throw new Error('shared asset trees contain different numbers of entries');
  }
  for (const [path, type] of leftEntries) {
    if (rightEntries.get(path) !== type) {
      throw new Error(`shared asset tree entry differs: ${path}`);
    }
  }
  return [...leftEntries]
    .filter(([, type]) => type === 'file')
    .map(([path]) => path);
}

function archiveEntries(path) {
  const output = execFileSync('unzip', ['-Z1', path], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const entries = output.split('\n').filter(Boolean);
  const seen = new Set();
  for (const entry of entries) {
    const parts = entry.split('/');
    if (
      entry.includes('\\') ||
      entry.includes('\r') ||
      isAbsolute(entry) ||
      parts.includes('..') ||
      seen.has(entry)
    ) {
      throw new Error(
        `unsafe or duplicate ZIP entry in ${path}: ${JSON.stringify(entry)}`
      );
    }
    seen.add(entry);
  }
  return entries;
}

function compareExtractedArchiveTrees(left, right) {
  const temporaryRoot = mkdtempSync(join(tmpdir(), 'nfv-colibre-compare-'));
  const leftExtracted = join(temporaryRoot, 'left');
  const rightExtracted = join(temporaryRoot, 'right');
  try {
    mkdirSync(leftExtracted);
    mkdirSync(rightExtracted);
    execFileSync('unzip', ['-qq', left, '-d', leftExtracted]);
    execFileSync('unzip', ['-qq', right, '-d', rightExtracted]);
    const files = assertSameTreeShape(leftExtracted, rightExtracted);
    for (const file of files) {
      if (
        !readFileSync(join(leftExtracted, file)).equals(
          readFileSync(join(rightExtracted, file))
        )
      ) {
        throw new Error(`Colibre image archive payload differs: ${file}`);
      }
    }
  } finally {
    rmSync(temporaryRoot, { force: true, recursive: true });
  }
}

function assertEquivalentColibreArchives(left, right) {
  const leftEntries = archiveEntries(left);
  const rightEntries = archiveEntries(right);
  if (
    leftEntries.length !== rightEntries.length ||
    leftEntries.some((entry, index) => entry !== rightEntries[index])
  ) {
    throw new Error('Colibre image archives contain different entry lists');
  }
  compareExtractedArchiveTrees(left, right);
}

function normalizeMainRegistry(path) {
  const bytes = readFileSync(path);
  const text = bytes.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(bytes)) {
    throw new Error(`LibreOffice main registry is not valid UTF-8: ${path}`);
  }
  return text
    .split(`${EMPTY_COMMON_REGISTRY_ELEMENT}\n`)
    .join('')
    .split(EMPTY_COMMON_REGISTRY_ELEMENT)
    .join('');
}

function assertEquivalentMainRegistries(left, right) {
  if (normalizeMainRegistry(left) !== normalizeMainRegistry(right)) {
    throw new Error(
      'LibreOffice main registries differ after removing the exact empty Common marker'
    );
  }
}

function main() {
  if (
    !leftRoot ||
    !rightRoot ||
    !isAbsolute(leftRoot) ||
    !isAbsolute(rightRoot)
  )
    usage();
  const files = assertSameTreeShape(leftRoot, rightRoot);
  for (const file of files) {
    const left = join(leftRoot, file);
    const right = join(rightRoot, file);
    const leftBytes = readFileSync(left);
    const rightBytes = readFileSync(right);
    if (leftBytes.equals(rightBytes)) continue;
    if (file === COLIBRE_ARCHIVE) assertEquivalentColibreArchives(left, right);
    else if (file === MAIN_REGISTRY)
      assertEquivalentMainRegistries(left, right);
    else throw new Error(`shared asset file differs: ${file}`);
  }
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
