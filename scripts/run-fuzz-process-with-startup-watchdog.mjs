#!/usr/bin/env node

import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SAFE_PREFIX = /^[A-Z][A-Z0-9_]{0,63}$/u;

export function runFuzzProcessWithStartupWatchdog({
  binary,
  arguments: childArguments = [],
  cwd,
  marker,
  timeoutMilliseconds,
  diagnosticPrefix = 'FUZZ',
  environment = process.env,
  writeStdout = (chunk) => process.stdout.write(chunk),
  writeStderr = (chunk) => process.stderr.write(chunk),
}) {
  if (
    typeof binary !== 'string' ||
    binary.length === 0 ||
    !Array.isArray(childArguments) ||
    childArguments.some((argument) => typeof argument !== 'string') ||
    typeof cwd !== 'string' ||
    cwd.length === 0 ||
    typeof marker !== 'string' ||
    marker.length === 0 ||
    marker.length > 1024 ||
    /[\r\n\0]/u.test(marker) ||
    !Number.isSafeInteger(timeoutMilliseconds) ||
    timeoutMilliseconds < 1 ||
    timeoutMilliseconds > 60_000 ||
    !SAFE_PREFIX.test(diagnosticPrefix)
  ) {
    throw new Error('startup-watchdog configuration is invalid');
  }

  return new Promise((resolveResult) => {
    let observed = '';
    let ready = false;
    let timedOut = false;
    let spawnError = null;
    const child = spawn(resolve(binary), childArguments, {
      cwd: resolve(cwd),
      env: environment,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const timer = setTimeout(() => {
      if (ready) return;
      timedOut = true;
      writeStderr(
        Buffer.from(
          `${diagnosticPrefix}_STARTUP_TIMEOUT_MILLISECONDS=${String(timeoutMilliseconds)}\n`
        )
      );
      child.kill('SIGKILL');
    }, timeoutMilliseconds);

    child.stdout.on('data', (chunk) => {
      writeStdout(chunk);
      observed = (observed + chunk.toString('utf8')).slice(-4096);
      if (!ready && observed.includes(marker)) {
        ready = true;
        clearTimeout(timer);
      }
    });
    child.stderr.on('data', (chunk) => writeStderr(chunk));
    child.on('error', (error) => {
      spawnError = error;
      writeStderr(Buffer.from(`${error.message}\n`));
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      const failedStartup =
        timedOut || !ready || spawnError !== null || code === null;
      const exitCode = failedStartup || signal !== null ? 70 : code;
      if (failedStartup || signal !== null) {
        writeStderr(
          Buffer.from(
            `${diagnosticPrefix}_SUPERVISOR_RESULT=FAIL code=${String(code)} signal=${String(signal)} ready=${String(ready)} timedOut=${String(timedOut)}\n`
          )
        );
      }
      resolveResult({ exitCode, ready, signal, timedOut });
    });
  });
}

function parseCli(argv) {
  const separator = argv.indexOf('--');
  const optionArguments = separator === -1 ? argv : argv.slice(0, separator);
  const childArguments = separator === -1 ? [] : argv.slice(separator + 1);
  if (optionArguments.length % 2 !== 0) {
    throw new Error('startup-watchdog options require values');
  }
  const options = new Map();
  for (let index = 0; index < optionArguments.length; index += 2) {
    const name = optionArguments[index];
    const value = optionArguments[index + 1];
    if (!name.startsWith('--') || options.has(name)) {
      throw new Error(`invalid startup-watchdog option: ${name}`);
    }
    options.set(name, value);
  }
  const one = (name) => {
    const value = options.get(name);
    if (value === undefined) throw new Error(`missing ${name}`);
    return value;
  };
  const timeout = one('--timeout-milliseconds');
  if (!/^[1-9][0-9]*$/u.test(timeout)) {
    throw new Error('startup-watchdog timeout is invalid');
  }
  return {
    binary: one('--binary'),
    arguments: childArguments,
    cwd: one('--cwd'),
    marker: one('--marker'),
    timeoutMilliseconds: Number(timeout),
    diagnosticPrefix: one('--diagnostic-prefix'),
  };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))
) {
  try {
    const result = await runFuzzProcessWithStartupWatchdog(
      parseCli(process.argv.slice(2))
    );
    process.exitCode = result.exitCode;
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`
    );
    process.exitCode = 64;
  }
}
