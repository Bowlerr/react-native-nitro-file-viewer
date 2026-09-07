import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyMaestroFailure } from '../scripts/e2e/maestro-transport-policy.mjs';

const refusal = 'java.net.ConnectException: Connection refused';
const dadbRefusal = `${refusal}\n\tat dadb.AdbConnection.connect(AdbConnection.kt:1)`;
const grpcFailure = 'io.grpc.StatusRuntimeException: UNAVAILABLE';

for (const [name, input, expected] of [
  [
    'no diagnostics',
    {},
    { retry: false, restartAdb: false, reason: 'unattributed-failure' },
  ],
  [
    'timeout without diagnostics',
    { timedOut: true },
    { retry: false, restartAdb: false, reason: 'unattributed-timeout' },
  ],
  [
    'timeout with unrelated diagnostics',
    { timedOut: true, diagnostics: 'app became unresponsive' },
    { retry: false, restartAdb: false, reason: 'unattributed-timeout' },
  ],
  [
    'app launch failure alone',
    { diagnostics: 'Unable to launch app' },
    { retry: false, restartAdb: false, reason: 'unattributed-failure' },
  ],
  [
    'driver startup timeout alone',
    { diagnostics: 'Maestro Android driver did not start up in time' },
    { retry: false, restartAdb: false, reason: 'unattributed-failure' },
  ],
  [
    'unattributed EOF',
    { diagnostics: 'java.io.EOFException' },
    { retry: false, restartAdb: false, reason: 'unattributed-failure' },
  ],
  [
    'generic refusal',
    { diagnostics: refusal },
    { retry: true, restartAdb: false, reason: 'transport-failure' },
  ],
  [
    'dadb refusal',
    { diagnostics: dadbRefusal },
    { retry: true, restartAdb: true, reason: 'transport-failure' },
  ],
  [
    'dadb EOF',
    {
      diagnostics:
        'java.io.EOFException\n\tat dadb.AdbShellStream.read(AdbShell.kt:62)',
    },
    { retry: true, restartAdb: true, reason: 'transport-failure' },
  ],
  [
    'gRPC failure',
    { diagnostics: grpcFailure },
    { retry: true, restartAdb: false, reason: 'transport-failure' },
  ],
  [
    'timeout with dadb evidence',
    { timedOut: true, diagnostics: dadbRefusal },
    { retry: true, restartAdb: true, reason: 'transport-failure' },
  ],
  [
    'timeout with gRPC evidence',
    { timedOut: true, diagnostics: grpcFailure },
    { retry: true, restartAdb: false, reason: 'transport-failure' },
  ],
  [
    'launch failure with transport evidence',
    { diagnostics: `Unable to launch app\n${grpcFailure}` },
    { retry: true, restartAdb: false, reason: 'transport-failure' },
  ],
]) {
  test(`classifies ${name} without executing processes or waiting`, () => {
    assert.deepEqual(classifyMaestroFailure(input), expected);
  });
}

for (const marker of [
  'java.lang.AssertionError',
  'maestro.orchestra.error.AssertionFailure',
  'Assertion is false: Ready is visible',
  'Assertion failed: value mismatch',
  'maestro.orchestra.error.ElementNotFound',
  'Element not found: Ready',
]) {
  test(`never retries ${marker} despite timeout and dadb teardown noise`, () => {
    assert.deepEqual(
      classifyMaestroFailure({
        timedOut: true,
        diagnostics: `${marker}\njava.net.SocketException: Broken pipe\n\tat dadb.AdbShellStream.read(AdbShell.kt:62)`,
      }),
      { retry: false, restartAdb: false, reason: 'assertion-failure' }
    );
  });
}
