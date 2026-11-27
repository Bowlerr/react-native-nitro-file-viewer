#!/usr/bin/env node

import { readdirSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const projectRoot = path.resolve(path.dirname(process.argv[1]), '..');
const testsDirectory = path.join(projectRoot, 'tests');
const testFiles = readdirSync(testsDirectory)
  .filter((name) => name.endsWith('.test.mjs'))
  .sort((left, right) => left.localeCompare(right));
const forceExit = process.env.NFV_UNIT_TEST_FORCE_EXIT === '1';
if (
  process.env.NFV_UNIT_TEST_FORCE_EXIT !== undefined &&
  !['0', '1'].includes(process.env.NFV_UNIT_TEST_FORCE_EXIT)
) {
  throw new Error('NFV_UNIT_TEST_FORCE_EXIT must be 0 or 1');
}

if (testFiles.length === 0) {
  throw new Error('No unit test files were found.');
}

for (const testFile of testFiles) {
  console.log(`Running isolated unit test file: ${testFile}`);
  const result = spawnSync(
    process.execPath,
    [
      '--test',
      ...(forceExit ? ['--test-force-exit'] : []),
      path.join(testsDirectory, testFile),
    ],
    {
      cwd: projectRoot,
      env: process.env,
      stdio: 'inherit',
    }
  );
  if (result.error) {
    console.error(`Failed to start isolated unit test file: ${testFile}`);
    throw result.error;
  }
  if (result.status !== 0) {
    console.error(
      `Isolated unit test file failed: ${testFile} ` +
        `(status=${String(result.status)}, signal=${String(result.signal)})`
    );
    const exitStatus = typeof result.status === 'number' ? result.status : 1;
    process.exit(exitStatus);
  }
}

console.log(`Unit test runner passed ${testFiles.length} isolated test files.`);
