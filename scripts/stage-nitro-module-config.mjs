#!/usr/bin/env node

import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const relativeConfigPath =
  'nitrogen/generated/shared/json/NitroFileViewerConfig.json';
const sourcePath = resolve(repositoryRoot, relativeConfigPath);
const destinationPath = resolve(repositoryRoot, 'lib', relativeConfigPath);

// Bob preserves source-relative requires. The compiled native entrypoint lives
// under lib/module, so its ../nitrogen/... lookup needs this staged copy.
JSON.parse(readFileSync(sourcePath, 'utf8'));
mkdirSync(dirname(destinationPath), { recursive: true });
copyFileSync(sourcePath, destinationPath);

console.log(`Staged ${relativeConfigPath} for the compiled module entrypoint.`);
