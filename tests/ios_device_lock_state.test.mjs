import assert from 'node:assert/strict';
import { mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  readIosDeviceLockState,
  verifyIosDeviceLockState,
} from '../scripts/e2e/verify-ios-device-lock-state.mjs';

const deviceId = '11111111-2222-3333-4444-555555555555';
const script = fileURLToPath(
  new URL('../scripts/e2e/verify-ios-device-lock-state.mjs', import.meta.url)
);

function payload(overrides = {}) {
  return {
    info: {
      commandType: 'devicectl.device.info.lockState',
      jsonVersion: 2,
      outcome: 'success',
    },
    result: {
      deviceIdentifier: deviceId,
      passcodeRequired: false,
      unlockedSinceBoot: true,
    },
    ...overrides,
  };
}

test('accepts only the exact unlocked physical iOS device record', () => {
  assert.deepEqual(verifyIosDeviceLockState(payload(), deviceId), {
    deviceIdentifier: deviceId,
    passcodeRequired: false,
    unlockedSinceBoot: true,
  });
});

test('checks the exact device and both lock flags in Xcode 27 schema 5', () => {
  const record = payload({ info: { ...payload().info, jsonVersion: 5 } });
  assert.deepEqual(verifyIosDeviceLockState(record, deviceId), record.result);
  assert.throws(
    () =>
      verifyIosDeviceLockState(record, 'AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE'),
    /different device/u
  );
  for (const changes of [
    { passcodeRequired: true },
    { unlockedSinceBoot: false },
  ]) {
    const result = { ...record.result, ...changes };
    assert.throws(
      () => verifyIosDeviceLockState({ ...record, result }, deviceId),
      /device is locked/u
    );
  }
});

test('uses a distinct exit status for a locked device', () => {
  const directory = mkdtempSync(join(tmpdir(), 'nfv-ios-lock-state-'));
  const jsonPath = join(directory, 'locked.json');
  writeFileSync(
    jsonPath,
    JSON.stringify(
      payload({
        result: {
          deviceIdentifier: deviceId,
          passcodeRequired: true,
          unlockedSinceBoot: true,
        },
      })
    )
  );
  const result = spawnSync(process.execPath, [script, jsonPath, deviceId], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 75);
  assert.match(result.stderr, /device is locked/u);
  assert.doesNotMatch(result.stderr, new RegExp(deviceId, 'u'));
});

test('rejects a device that has not been unlocked since boot', () => {
  assert.throws(
    () =>
      verifyIosDeviceLockState(
        payload({
          result: {
            deviceIdentifier: deviceId,
            passcodeRequired: false,
            unlockedSinceBoot: false,
          },
        }),
        deviceId
      ),
    /device is locked/u
  );
});

test('rejects a different device and required-field type drift', () => {
  assert.throws(
    () =>
      verifyIosDeviceLockState(
        payload({
          result: { ...payload().result, deviceIdentifier: 'different-device' },
        }),
        deviceId
      ),
    /different device/u
  );
  assert.throws(
    () =>
      verifyIosDeviceLockState(
        payload({ result: { ...payload().result, passcodeRequired: 0 } }),
        deviceId
      ),
    /required boolean/u
  );
});

test('rejects unknown schema versions, failed outcomes, and malformed JSON', () => {
  assert.throws(
    () =>
      verifyIosDeviceLockState(
        payload({ info: { ...payload().info, jsonVersion: 3 } }),
        deviceId
      ),
    /unsupported schema/u
  );
  assert.throws(
    () =>
      verifyIosDeviceLockState(
        payload({ info: { ...payload().info, outcome: 'failure' } }),
        deviceId
      ),
    /unsupported schema/u
  );
  const directory = mkdtempSync(join(tmpdir(), 'nfv-ios-lock-state-'));
  const jsonPath = join(directory, 'malformed.json');
  writeFileSync(jsonPath, '{ ');
  assert.throws(() => readIosDeviceLockState(jsonPath, deviceId), /malformed/u);
});

test('rejects symbolic lock-state evidence', () => {
  const directory = mkdtempSync(join(tmpdir(), 'nfv-ios-lock-state-'));
  const target = join(directory, 'target.json');
  const link = join(directory, 'link.json');
  writeFileSync(target, JSON.stringify(payload()));
  symlinkSync(target, link);
  assert.throws(() => readIosDeviceLockState(link, deviceId), /non-symbolic/u);
});
