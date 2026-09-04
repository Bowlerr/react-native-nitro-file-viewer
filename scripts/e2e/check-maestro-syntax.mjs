#!/usr/bin/env node

import { readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(scriptDirectory, '../..');
const maestroRoot = join(projectRoot, '.maestro');

const files = walk(maestroRoot).filter((file) => file.endsWith('.yaml')).sort();
if (files.length === 0) throw new Error('No Maestro YAML flows were found.');

for (const file of files) {
  const result = spawnSync(
    process.env.MAESTRO_BIN ?? 'maestro',
    ['check-syntax', file],
    { cwd: projectRoot, encoding: 'utf8' }
  );
  if (result.error) throw result.error;
  if (result.status !== 0) {
    process.stderr.write(result.stdout ?? '');
    process.stderr.write(result.stderr ?? '');
    throw new Error(`Invalid Maestro flow: ${file}`);
  }
}

process.stdout.write(`Validated ${files.length} Maestro YAML flows.\n`);

function walk(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? walk(path) : [path];
  });
}
