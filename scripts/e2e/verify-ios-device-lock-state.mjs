#!/usr/bin/env node

import { lstatSync, readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_JSON_BYTES = 1024 * 1024;
const scriptPath = fileURLToPath(import.meta.url);

class LockStateError extends Error {
  constructor(message, exitCode = 65) {
    super(message);
    this.exitCode = exitCode;
  }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function verifyIosDeviceLockState(payload, expectedDeviceId) {
  if (!/^[A-Fa-f0-9-]{8,128}$/u.test(expectedDeviceId)) {
    throw new LockStateError(
      'the expected physical iOS device identifier is invalid'
    );
  }
  if (
    !isRecord(payload) ||
    !isRecord(payload.info) ||
    !isRecord(payload.result)
  ) {
    throw new LockStateError(
      'devicectl lock-state JSON has an invalid object shape'
    );
  }
  if (
    payload.info.commandType !== 'devicectl.device.info.lockState' ||
    ![2, 5].includes(payload.info.jsonVersion) ||
    payload.info.outcome !== 'success'
  ) {
    throw new LockStateError(
      'devicectl lock-state JSON has an unsupported schema or outcome'
    );
  }
  if (payload.result.deviceIdentifier !== expectedDeviceId) {
    throw new LockStateError(
      'devicectl lock-state JSON identifies a different device'
    );
  }
  if (
    typeof payload.result.passcodeRequired !== 'boolean' ||
    typeof payload.result.unlockedSinceBoot !== 'boolean'
  ) {
    throw new LockStateError(
      'devicectl lock-state JSON omits required boolean state'
    );
  }
  if (payload.result.passcodeRequired || !payload.result.unlockedSinceBoot) {
    throw new LockStateError('the explicit physical iOS device is locked', 75);
  }
  return {
    deviceIdentifier: expectedDeviceId,
    passcodeRequired: false,
    unlockedSinceBoot: true,
  };
}

export function readIosDeviceLockState(jsonPath, expectedDeviceId) {
  if (!isAbsolute(jsonPath) || resolve(jsonPath) !== jsonPath) {
    throw new LockStateError(
      'the devicectl lock-state JSON path must be absolute and normalized'
    );
  }
  const stats = lstatSync(jsonPath);
  if (!stats.isFile() || stats.isSymbolicLink()) {
    throw new LockStateError(
      'the devicectl lock-state JSON must be a regular non-symbolic file'
    );
  }
  if (stats.size < 2 || stats.size > MAX_JSON_BYTES) {
    throw new LockStateError(
      'the devicectl lock-state JSON has an invalid size'
    );
  }
  let payload;
  try {
    payload = JSON.parse(readFileSync(jsonPath, 'utf8'));
  } catch {
    throw new LockStateError('the devicectl lock-state JSON is malformed');
  }
  return verifyIosDeviceLockState(payload, expectedDeviceId);
}

function usage() {
  return 'usage: node scripts/e2e/verify-ios-device-lock-state.mjs <absolute-lock-state.json> <physical-device-id>';
}

function main() {
  if (process.argv.length !== 4) throw new LockStateError(usage(), 64);
  readIosDeviceLockState(process.argv[2], process.argv[3]);
  process.stdout.write('iOS device lock-state verified: unlocked.\n');
}

if (process.argv[1] && resolve(process.argv[1]) === scriptPath) {
  try {
    main();
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`
    );
    process.exitCode = error instanceof LockStateError ? error.exitCode : 65;
  }
}
