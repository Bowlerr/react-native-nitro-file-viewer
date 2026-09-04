#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import {
  accessSync,
  constants,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';

const MAXIMUM_REPRODUCER_BYTES = 8 * 1024;
const DEFAULT_MAXIMUM_EXECUTIONS = 2000;
const DEFAULT_TIMEOUT_MILLISECONDS = 5000;
const REPRODUCIBILITY_RUNS = 3;

export function minimizeBuffer(input, reproduces, maximumExecutions) {
  if (!Buffer.isBuffer(input)) throw new TypeError('input must be a Buffer');
  if (typeof reproduces !== 'function') {
    throw new TypeError('reproduces must be a function');
  }
  if (!Number.isSafeInteger(maximumExecutions) || maximumExecutions < 1) {
    throw new RangeError('maximumExecutions must be a positive safe integer');
  }

  let candidate = Buffer.from(input);
  let executions = 0;
  let granularity = 2;
  while (candidate.length > 0 && executions < maximumExecutions) {
    const chunkSize = Math.ceil(candidate.length / granularity);
    let reduced = false;
    for (
      let offset = 0;
      offset < candidate.length && executions < maximumExecutions;
      offset += chunkSize
    ) {
      const attempt = Buffer.concat([
        candidate.subarray(0, offset),
        candidate.subarray(Math.min(candidate.length, offset + chunkSize)),
      ]);
      executions += 1;
      if (reproduces(attempt)) {
        candidate = attempt;
        granularity = Math.max(2, granularity - 1);
        reduced = true;
        break;
      }
    }
    if (reduced) continue;
    if (granularity >= candidate.length) break;
    granularity = Math.min(candidate.length, granularity * 2);
  }
  return { minimized: candidate, executions };
}

function boundedInteger(value, fallback, name, minimum, maximum) {
  if (value === undefined || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw new Error(
      `${name} must be an integer from ${minimum} through ${maximum}`
    );
  }
  return parsed;
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function main() {
  const [replayArgument, inputArgument, outputArgument, signature] =
    process.argv.slice(2);
  if (
    replayArgument === undefined ||
    inputArgument === undefined ||
    outputArgument === undefined ||
    signature === undefined
  ) {
    throw new Error(
      'usage: minimize-fuzz-reproducer.mjs <replay-binary> <input> <output> <literal-signature>'
    );
  }
  if (
    signature.length < 1 ||
    signature.length > 512 ||
    /[\r\n]/u.test(signature)
  ) {
    throw new Error(
      'literal-signature must contain 1 through 512 characters on one line'
    );
  }

  const replay = realpathSync(resolve(replayArgument));
  const inputPath = realpathSync(resolve(inputArgument));
  const outputPath = resolve(outputArgument);
  accessSync(replay, constants.X_OK);
  if (existsSync(outputPath) || existsSync(`${outputPath}.report.json`)) {
    throw new Error('refusing to overwrite the output path or sidecar report');
  }
  accessSync(dirname(outputPath), constants.W_OK);

  const original = readFileSync(inputPath);
  if (original.length > MAXIMUM_REPRODUCER_BYTES) {
    throw new Error(`reproducer exceeds ${MAXIMUM_REPRODUCER_BYTES} bytes`);
  }
  const timeoutMilliseconds = boundedInteger(
    process.env.NFV_FUZZ_REPLAY_TIMEOUT_MS,
    DEFAULT_TIMEOUT_MILLISECONDS,
    'NFV_FUZZ_REPLAY_TIMEOUT_MS',
    100,
    60000
  );
  const maximumExecutions = boundedInteger(
    process.env.NFV_FUZZ_MINIMIZER_MAX_EXECUTIONS,
    DEFAULT_MAXIMUM_EXECUTIONS,
    'NFV_FUZZ_MINIMIZER_MAX_EXECUTIONS',
    10,
    10000
  );
  const workDirectory = mkdtempSync(join(tmpdir(), 'nfv-fuzz-minimize.'));
  const candidatePath = join(workDirectory, 'candidate.bin');
  let replayExecutions = 0;
  const reproduces = (bytes) => {
    writeFileSync(candidatePath, bytes, { flag: 'w', mode: 0o600 });
    replayExecutions += 1;
    const result = spawnSync(replay, [candidatePath], {
      encoding: 'utf8',
      maxBuffer: 1024 * 1024,
      timeout: timeoutMilliseconds,
    });
    const diagnostic = `${result.stdout || ''}\n${result.stderr || ''}`;
    return (
      result.error === undefined &&
      (result.status !== 0 || result.signal !== null) &&
      diagnostic.includes(signature)
    );
  };

  try {
    for (let run = 0; run < REPRODUCIBILITY_RUNS; run += 1) {
      if (!reproduces(original)) {
        throw new Error(
          `input did not reproduce the literal signature on baseline run ${run + 1}`
        );
      }
    }
    const { minimized, executions } = minimizeBuffer(
      original,
      reproduces,
      maximumExecutions
    );
    if (executions >= maximumExecutions) {
      throw new Error(
        'minimization exhausted its replay execution ceiling; review and raise the bounded ceiling explicitly'
      );
    }
    for (let run = 0; run < REPRODUCIBILITY_RUNS; run += 1) {
      if (!reproduces(minimized)) {
        throw new Error(
          `minimized input did not reproduce the literal signature on confirmation run ${run + 1}`
        );
      }
    }
    writeFileSync(outputPath, minimized, { flag: 'wx', mode: 0o600 });
    const report = {
      schemaVersion: 1,
      inputFile: basename(inputPath),
      outputFile: basename(outputPath),
      replayBinarySha256: sha256(readFileSync(replay)),
      signature,
      timeoutMilliseconds,
      maximumExecutions,
      minimizationExecutions: executions,
      totalReplayExecutions: replayExecutions,
      originalBytes: original.length,
      minimizedBytes: minimized.length,
      originalSha256: sha256(original),
      minimizedSha256: sha256(minimized),
      reproducibilityRuns: REPRODUCIBILITY_RUNS,
    };
    writeFileSync(
      `${outputPath}.report.json`,
      `${JSON.stringify(report, null, 2)}\n`,
      { flag: 'wx', mode: 0o600 }
    );
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } finally {
    rmSync(workDirectory, { recursive: true, force: true });
  }
}

if (
  process.argv[1] !== undefined &&
  basename(process.argv[1]) === 'minimize-fuzz-reproducer.mjs'
) {
  try {
    main();
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`
    );
    process.exitCode = 1;
  }
}
