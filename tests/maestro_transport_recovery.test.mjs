import assert from 'node:assert/strict';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const projectRoot = resolve(import.meta.dirname, '..');

test('centralizes instrumentation, pulls, and cleanup on isolated ADB arguments', () => {
  const source = readFileSync(
    join(projectRoot, 'scripts/e2e/run-maestro-matrix.mjs'),
    'utf8'
  );
  const coordinatorSource = readFileSync(
    join(
      projectRoot,
      'scripts/e2e/run-physical-android-office-documents-e2e.sh'
    ),
    'utf8'
  );
  assert.match(
    source,
    /\['-P', adbServerPort, '-s', deviceId, \.\.\.arguments_\]/u
  );
  assert.match(
    source,
    /const result = runSelectedAdb\(instrumentationArguments\)/u
  );
  assert.match(source, /const pull = runSelectedAdb\(\[\s*'pull'/u);
  assert.match(
    source,
    /'forward',\s*'--remove',\s*`tcp:\$\{String\(directAndroidEndpoint[.]port\)\}`/u
  );
  assert.match(
    coordinatorSource,
    /NFV_MAESTRO_ALLOW_ISOLATED_ADB_RESTART=1/u
  );
  assert.doesNotMatch(source, /process[.]env[.]ADB_BIN \?\? ['"]adb['"]/u);
});

test('keeps physical ADB on 5041 while permitting an isolated emulator port', () => {
  const matrixSource = readFileSync(
    join(projectRoot, 'scripts/e2e/run-maestro-matrix.mjs'),
    'utf8'
  );
  const runnerSource = readFileSync(
    join(projectRoot, 'scripts/e2e/run-office-document-e2e.sh'),
    'utf8'
  );

  assert.match(
    matrixSource,
    /!deviceId[.]startsWith\('emulator-'\)\s*&&\s*adbServerPort !== requiredAdbServerPort/u
  );
  assert.match(
    matrixSource,
    /const expectedAdbServerSocket = `tcp:127[.]0[.]0[.]1:\$\{adbServerPort\}`/u
  );
  assert.match(
    runnerSource,
    /"\$expected_target" == physical &&\s*"\$adb_server_port" != "\$required_adb_server_port"/u
  );
  assert.match(
    runnerSource,
    /required_adb_server_socket="tcp:127[.]0[.]0[.]1:\$adb_server_port"/u
  );
});

test('retries a Maestro dadb EOF reported only in the debug log', () => {
  const temporaryRoot = mkdtempSync(join(tmpdir(), 'nfv-maestro-recovery-'));
  const artifactRoot = join(
    projectRoot,
    '.artifacts',
    `maestro-transport-regression-${String(process.pid)}`
  );
  const counterPath = join(temporaryRoot, 'maestro-count.txt');
  const adbLogPath = join(temporaryRoot, 'adb.log');
  const adbWaitCounterPath = join(temporaryRoot, 'adb-wait-count.txt');
  const fakeMaestro = join(temporaryRoot, 'maestro');
  const fakeAdb = join(temporaryRoot, 'adb');

  writeFileSync(
    fakeMaestro,
    String.raw`#!/usr/bin/env node
const { existsSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { dirname, join } = require('node:path');
const args = process.argv.slice(2);
const after = (flag) => args[args.indexOf(flag) + 1];
const output = after('--output');
const debugOutput = after('--debug-output');
const testOutput = after('--test-output-dir');
const reportName = after('--test-suite-name');
const flowPath = args.at(-1);
const counterPath = process.env.NFV_FAKE_MAESTRO_COUNTER;
const count = existsSync(counterPath)
  ? Number.parseInt(readFileSync(counterPath, 'utf8'), 10)
  : 0;
writeFileSync(counterPath, String(count + 1));
mkdirSync(dirname(output), { recursive: true });
mkdirSync(debugOutput, { recursive: true });
if (count === 0) {
  writeFileSync(
    join(debugOutput, 'maestro.log'),
    'java.io.EOFException\n' +
      '\tat dadb.AdbShellStream.read(AdbShell.kt:62)\n'
  );
  writeFileSync(output, '<testsuite tests="1" failures="1"/>\n');
  process.stdout.write('[Failed] synthetic transport failure\n');
  process.exit(1);
}
writeFileSync(join(debugOutput, 'maestro.log'), 'synthetic pass\n');
writeFileSync(
  output,
  '<testsuite name="' + reportName + '" tests="1" failures="0" errors="0"><testcase name="synthetic"/></testsuite>\n'
);
const yaml = readFileSync(flowPath, 'utf8');
const screenshotDirectory = join(testOutput, 'screenshots');
for (const match of yaml.matchAll(/^\s*-\s*takeScreenshot:\s*['"]?([^'"\r\n]+?)['"]?\s*$/gmu)) {
  mkdirSync(screenshotDirectory, { recursive: true });
  writeFileSync(join(screenshotDirectory, match[1] + '.png'), 'synthetic-png\n');
}
process.stdout.write('[Passed] synthetic flow\n');
`,
    'utf8'
  );
  writeFileSync(
    fakeAdb,
    String.raw`#!/usr/bin/env node
const { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const args = process.argv.slice(2);
appendFileSync(process.env.NFV_FAKE_ADB_LOG, args.join(' ') + '\n');
if (args.slice(0, 4).join(' ') !== '-P 5041 -s physical-test-device') {
  process.stderr.write('isolated ADB prefix missing\n');
  process.exit(97);
}
const command = args.slice(4);
const forwardStatePath = process.env.NFV_FAKE_ADB_FORWARD_STATE;
if (command.includes('wait-for-device')) {
  const counterPath = process.env.NFV_FAKE_ADB_WAIT_COUNTER;
  const count = existsSync(counterPath)
    ? Number.parseInt(readFileSync(counterPath, 'utf8'), 10)
    : 0;
  writeFileSync(counterPath, String(count + 1));
  if (count === 0) process.exit(1);
}
if (command.join(' ') === 'shell am get-current-user') {
  process.stdout.write('0\n');
} else if (command.includes('getprop')) {
  process.stdout.write('5555\n');
} else if (command.join(' ') === 'forward --list') {
  if (existsSync(forwardStatePath)) {
    process.stdout.write('physical-test-device tcp:56001 tcp:5555\n');
  }
} else if (command.join(' ') === 'forward --no-rebind tcp:56001 tcp:5555') {
  if (existsSync(forwardStatePath)) {
    process.stderr.write('cannot rebind existing socket\n');
    process.exit(1);
  }
  writeFileSync(forwardStatePath, 'present\n');
} else if (command.join(' ') === 'forward --remove tcp:56001') {
  rmSync(forwardStatePath, { force: true });
}
`,
    'utf8'
  );
  chmodSync(fakeMaestro, 0o755);
  chmodSync(fakeAdb, 0o755);
  mkdirSync(dirname(artifactRoot), { recursive: true });

  try {
    const result = spawnSync(
      process.execPath,
      [join(projectRoot, 'scripts/e2e/run-maestro-matrix.mjs')],
      {
        cwd: projectRoot,
        encoding: 'utf8',
        env: {
          ...process.env,
          ADB_BIN: fakeAdb,
          ADB_SERVER_SOCKET: 'tcp:127.0.0.1:5041',
          MAESTRO_BIN: fakeMaestro,
          NFV_ADB_SERVER_PORT: '5041',
          NFV_FAKE_ADB_LOG: adbLogPath,
          NFV_FAKE_ADB_FORWARD_STATE: join(
            temporaryRoot,
            'adb-forward-state.txt'
          ),
          NFV_FAKE_ADB_WAIT_COUNTER: adbWaitCounterPath,
          NFV_FAKE_MAESTRO_COUNTER: counterPath,
          NFV_MAESTRO_ANDROID_ENDPOINT: 'localhost:56001',
          NFV_MAESTRO_ARTIFACT_ROOT: artifactRoot,
          NFV_MAESTRO_DEVICE_ID: 'physical-test-device',
          NFV_MAESTRO_FIXTURE_URI_ROOT: 'file:///dry-run-fixtures',
          NFV_MAESTRO_PRESTARTED_DRIVER: '1',
          NFV_MAESTRO_SCOPE: 'android-builtin',
        },
        timeout: 90_000,
      }
    );

    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    assert.match(
      result.stdout,
      /Retrying open-document[.]pdf after a transient Maestro transport failure/u
    );
    assert.match(
      result.stdout,
      /Retrying open-document[.]pdf after the selected Android transport was unavailable/u
    );
    assert.match(result.stdout, /Maestro matrix passed \d+ flows/u);
    assert.ok(Number.parseInt(readFileSync(counterPath, 'utf8'), 10) > 1);
    const adbLog = readFileSync(adbLogPath, 'utf8');
    const adbCommands = adbLog.trim().split('\n');
    assert.ok(adbCommands.length > 0);
    for (const adbCommand of adbCommands) {
      assert.match(
        adbCommand,
        /^-P 5041 -s physical-test-device /u,
        adbCommand
      );
    }
    assert.match(
      adbLog,
      /shell am force-stop --user 0 dev[.]mobile[.]maestro\n/u
    );
    assert.match(
      adbLog,
      /shell am force-stop --user 0 dev[.]mobile[.]maestro[.]test\n/u
    );
    assert.match(adbLog, /forward --no-rebind tcp:56001 tcp:5555\n/u);
    assert.equal(
      adbLog.match(/forward --no-rebind tcp:56001 tcp:5555\n/gu)?.length,
      1,
      adbLog
    );
    assert.ok(
      (adbLog.match(/forward --list\n/gu)?.length ?? 0) > 1,
      adbLog
    );
    assert.match(adbLog, /forward --remove tcp:56001\n/u);
  } finally {
    rmSync(artifactRoot, { force: true, recursive: true });
    rmSync(temporaryRoot, { force: true, recursive: true });
  }
});

test('recovers a selected ADB command failure on only the owned isolated server', () => {
  const temporaryRoot = mkdtempSync(join(tmpdir(), 'nfv-maestro-adb-restart-'));
  const artifactRoot = join(
    projectRoot,
    '.artifacts',
    `maestro-adb-restart-regression-${String(process.pid)}`
  );
  const adbLogPath = join(temporaryRoot, 'adb.log');
  const serverStatePath = join(temporaryRoot, 'server-state.txt');
  const forwardStatePath = join(temporaryRoot, 'forward-state.txt');
  const forceStopFailurePath = join(temporaryRoot, 'force-stop-failed.txt');
  const fakeMaestro = join(temporaryRoot, 'maestro');
  const fakeAdb = join(temporaryRoot, 'adb');

  writeFileSync(
    fakeMaestro,
    String.raw`#!/usr/bin/env node
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { dirname, join } = require('node:path');
const args = process.argv.slice(2);
const after = (flag) => args[args.indexOf(flag) + 1];
const output = after('--output');
const debugOutput = after('--debug-output');
const testOutput = after('--test-output-dir');
const reportName = after('--test-suite-name');
const flowPath = args.at(-1);
mkdirSync(dirname(output), { recursive: true });
mkdirSync(debugOutput, { recursive: true });
writeFileSync(join(debugOutput, 'maestro.log'), 'synthetic pass\n');
writeFileSync(
  output,
  '<testsuite name="' + reportName + '" tests="1" failures="0" errors="0"><testcase name="synthetic"/></testsuite>\n'
);
const yaml = readFileSync(flowPath, 'utf8');
const screenshotDirectory = join(testOutput, 'screenshots');
for (const match of yaml.matchAll(/^\s*-\s*takeScreenshot:\s*['"]?([^'"\r\n]+?)['"]?\s*$/gmu)) {
  mkdirSync(screenshotDirectory, { recursive: true });
  writeFileSync(join(screenshotDirectory, match[1] + '.png'), 'synthetic-png\n');
}
process.stdout.write('[Passed] synthetic flow\n');
`,
    'utf8'
  );
  writeFileSync(
    fakeAdb,
    String.raw`#!/usr/bin/env node
const { appendFileSync, existsSync, rmSync, writeFileSync } = require('node:fs');
const args = process.argv.slice(2);
appendFileSync(process.env.NFV_FAKE_ADB_LOG, args.join(' ') + '\n');
if (args[0] !== '-P' || args[1] !== '5041') {
  process.stderr.write('isolated ADB port missing\n');
  process.exit(97);
}
const command = args.slice(2);
const serverStatePath = process.env.NFV_FAKE_ADB_SERVER_STATE;
const forwardStatePath = process.env.NFV_FAKE_ADB_FORWARD_STATE;
const forceStopFailurePath = process.env.NFV_FAKE_ADB_FORCE_STOP_FAILURE;
if (command.join(' ') === 'kill-server') {
  rmSync(serverStatePath, { force: true });
  rmSync(forwardStatePath, { force: true });
  process.exit(0);
}
if (command.join(' ') === 'start-server') {
  writeFileSync(serverStatePath, 'running\n');
  process.exit(0);
}
if (command.join(' ') === 'devices -l') {
  if (existsSync(serverStatePath)) {
    process.stdout.write('List of devices attached\nphysical-test-device device usb:1-1 product:synthetic model:Pixel device:lynx\n');
  }
  process.exit(0);
}
if (command[0] !== '-s' || command[1] !== 'physical-test-device') {
  process.stderr.write('selected device prefix missing\n');
  process.exit(96);
}
const selected = command.slice(2);
if (selected.join(' ') === 'wait-for-device') {
  process.exit(existsSync(serverStatePath) ? 0 : 1);
}
if (selected.join(' ') === 'shell am get-current-user') {
  process.stdout.write('0\n');
} else if (selected.join(' ') === 'shell getprop ro.serialno') {
  process.stdout.write('physical-test-device\n');
} else if (selected.join(' ') === 'shell getprop ro.boot.serialno') {
  process.stdout.write('physical-test-device\n');
} else if (selected.join(' ') === 'shell getprop service.adb.tcp.port') {
  process.stdout.write('5555\n');
} else if (selected.join(' ') === 'forward --list') {
  if (existsSync(forwardStatePath)) {
    process.stdout.write('physical-test-device tcp:56001 tcp:5555\n');
  }
} else if (selected.join(' ') === 'forward --no-rebind tcp:56001 tcp:5555') {
  writeFileSync(forwardStatePath, 'present\n');
} else if (selected.join(' ') === 'forward --remove tcp:56001') {
  rmSync(forwardStatePath, { force: true });
} else if (
  selected.join(' ') === 'shell am force-stop --user 0 dev.mobile.maestro' &&
  !existsSync(forceStopFailurePath)
) {
  writeFileSync(forceStopFailurePath, 'failed-once\n');
  process.exit(1);
}
`,
    'utf8'
  );
  chmodSync(fakeMaestro, 0o755);
  chmodSync(fakeAdb, 0o755);
  mkdirSync(dirname(artifactRoot), { recursive: true });
  writeFileSync(serverStatePath, 'running\n');

  try {
    const result = spawnSync(
      process.execPath,
      [join(projectRoot, 'scripts/e2e/run-maestro-matrix.mjs')],
      {
        cwd: projectRoot,
        encoding: 'utf8',
        env: {
          ...process.env,
          ADB_BIN: fakeAdb,
          ADB_SERVER_SOCKET: 'tcp:127.0.0.1:5041',
          MAESTRO_BIN: fakeMaestro,
          NFV_ADB_SERVER_PORT: '5041',
          NFV_FAKE_ADB_FORWARD_STATE: forwardStatePath,
          NFV_FAKE_ADB_FORCE_STOP_FAILURE: forceStopFailurePath,
          NFV_FAKE_ADB_LOG: adbLogPath,
          NFV_FAKE_ADB_SERVER_STATE: serverStatePath,
          NFV_MAESTRO_ALLOW_ISOLATED_ADB_RESTART: '1',
          NFV_MAESTRO_ANDROID_ENDPOINT: 'localhost:56001',
          NFV_MAESTRO_ARTIFACT_ROOT: artifactRoot,
          NFV_MAESTRO_DEVICE_ID: 'physical-test-device',
          NFV_MAESTRO_FIXTURE_URI_ROOT: 'file:///dry-run-fixtures',
          NFV_MAESTRO_PRESTARTED_DRIVER: '1',
          NFV_MAESTRO_SCOPE: 'android-builtin',
        },
        timeout: 90_000,
      }
    );

    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    assert.match(
      result.stdout,
      /Restarting the owned isolated ADB server on port 5041/u
    );
    assert.match(
      result.stderr,
      /Selected Android transport command failed: Could not reset Maestro/u
    );
    assert.match(result.stdout, /Maestro matrix passed \d+ flows/u);
    const adbLog = readFileSync(adbLogPath, 'utf8');
    assert.match(adbLog, /^-P 5041 kill-server$/mu);
    assert.match(adbLog, /^-P 5041 start-server$/mu);
    assert.match(adbLog, /^-P 5041 devices -l$/mu);
    assert.ok(
      adbLog.indexOf(
        '-P 5041 -s physical-test-device shell am force-stop --user 0 dev.mobile.maestro'
      ) < adbLog.indexOf('-P 5041 kill-server'),
      adbLog
    );
    assert.match(
      adbLog,
      /^-P 5041 -s physical-test-device shell getprop ro[.]serialno$/mu
    );
    assert.match(
      adbLog,
      /^-P 5041 -s physical-test-device shell getprop ro[.]boot[.]serialno$/mu
    );
    assert.doesNotMatch(adbLog, /(?:^|\s)5037(?:\s|$)/u);
  } finally {
    rmSync(artifactRoot, { force: true, recursive: true });
    rmSync(temporaryRoot, { force: true, recursive: true });
  }
});

test('rejects a non-isolated physical Android matrix before ADB access', () => {
  const temporaryRoot = mkdtempSync(join(tmpdir(), 'nfv-maestro-contract-'));
  const fakeAdb = join(temporaryRoot, 'adb');
  const fakeMaestro = join(temporaryRoot, 'maestro');
  const adbLogPath = join(temporaryRoot, 'adb.log');
  writeFileSync(
    fakeAdb,
    String.raw`#!/usr/bin/env node
const { appendFileSync } = require('node:fs');
appendFileSync(process.env.NFV_FAKE_ADB_LOG, process.argv.slice(2).join(' ') + '\n');
`,
    'utf8'
  );
  chmodSync(fakeAdb, 0o755);
  writeFileSync(fakeMaestro, '#!/bin/sh\nexit 98\n', 'utf8');
  chmodSync(fakeMaestro, 0o755);

  const runWith = (overrides) =>
    spawnSync(
      process.execPath,
      [join(projectRoot, 'scripts/e2e/run-maestro-matrix.mjs')],
      {
        cwd: projectRoot,
        encoding: 'utf8',
        env: {
          ...process.env,
          ADB_BIN: fakeAdb,
          ADB_SERVER_SOCKET: 'tcp:127.0.0.1:5041',
          MAESTRO_BIN: fakeMaestro,
          NFV_ADB_SERVER_PORT: '5041',
          NFV_FAKE_ADB_LOG: adbLogPath,
          NFV_MAESTRO_ANDROID_ENDPOINT: 'localhost:56001',
          NFV_MAESTRO_ARTIFACT_ROOT: join(
            projectRoot,
            '.artifacts',
            `maestro-contract-${String(process.pid)}`
          ),
          NFV_MAESTRO_DEVICE_ID: 'physical-test-device',
          NFV_MAESTRO_FIXTURE_URI_ROOT: 'file:///dry-run-fixtures',
          NFV_MAESTRO_PRESTARTED_DRIVER: '1',
          NFV_MAESTRO_SCOPE: 'android-builtin',
          ...overrides,
        },
      }
    );

  try {
    for (const [overrides, pattern] of [
      [{ ADB_BIN: 'relative-adb' }, /ADB_BIN must be an existing absolute/u],
      [{ NFV_ADB_SERVER_PORT: '5037' }, /NFV_ADB_SERVER_PORT must be 5041/u],
      [
        { ADB_SERVER_SOCKET: 'tcp:127.0.0.1:5037' },
        /ADB_SERVER_SOCKET must be tcp:127[.]0[.]0[.]1:5041/u,
      ],
      [
        { NFV_MAESTRO_ANDROID_ENDPOINT: 'localhost:56002' },
        /must be localhost:56001/u,
      ],
    ]) {
      const result = runWith(overrides);
      assert.notEqual(result.status, 0, `${result.stdout}\n${result.stderr}`);
      assert.match(result.stderr, pattern);
    }
    assert.equal(existsSync(adbLogPath), false, 'ADB must not be spawned');
  } finally {
    rmSync(temporaryRoot, { force: true, recursive: true });
  }
});

test('keeps Android dry-run usable without an ADB contract', () => {
  const artifactRoot = join(
    projectRoot,
    '.artifacts',
    `maestro-dry-run-contract-${String(process.pid)}`
  );
  try {
    const result = spawnSync(
      process.execPath,
      [join(projectRoot, 'scripts/e2e/run-maestro-matrix.mjs')],
      {
        cwd: projectRoot,
        encoding: 'utf8',
        env: {
          ...process.env,
          ADB_BIN: '',
          ADB_SERVER_SOCKET: '',
          NFV_ADB_SERVER_PORT: '',
          NFV_MAESTRO_ARTIFACT_ROOT: artifactRoot,
          NFV_MAESTRO_DEVICE_ID: 'dry-run-device',
          NFV_MAESTRO_DRY_RUN: '1',
          NFV_MAESTRO_EXPECTED_FLOW_COUNT: '7',
          NFV_MAESTRO_FIXTURE_URI_ROOT: 'file:///dry-run-fixtures',
          NFV_MAESTRO_SCOPE: 'android-office-documents',
        },
      }
    );
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    assert.match(result.stdout, /Maestro matrix passed 7 flows/u);
  } finally {
    rmSync(artifactRoot, { force: true, recursive: true });
  }
});
