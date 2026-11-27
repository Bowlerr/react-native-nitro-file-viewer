import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const projectRoot = resolve(import.meta.dirname, '..');
const successfulFlowPauses = Array.from({ length: 13 }, () => [
  1_000, 2_000,
]).flat();

function recordedMatrixPauses(temporaryRoot, expected) {
  const entrypoint = join(projectRoot, 'scripts/e2e/run-maestro-matrix.mjs');
  const preload = join(temporaryRoot, 'matrix-pauses.mjs');
  const log = join(temporaryRoot, 'matrix-pauses.jsonl');
  const executables = ['adb', 'maestro'].map((name) => {
    const path = join(temporaryRoot, name);
    const source = readFileSync(path);
    assert.match(source.toString('utf8'), /NFV_FAKE_/u);
    return { path, sha256: createHash('sha256').update(source).digest('hex') };
  });
  writeFileSync(log, '', { flag: 'wx' });
  // Explicit --import applies only to this synthetic matrix process. Nothing is
  // inherited through NODE_OPTIONS, and production pause/deadline code is unchanged.
  writeFileSync(
    preload,
    `import assert from 'node:assert/strict';
import { appendFileSync, lstatSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
assert.equal(process.argv[1], ${JSON.stringify(entrypoint)}, 'Synthetic matrix entrypoint required');
const executables = ${JSON.stringify(executables)};
for (const [index, variable] of ['ADB_BIN', 'MAESTRO_BIN'].entries()) {
  const expected = executables[index];
  assert.equal(process.env[variable], expected.path, 'Test-owned executable required');
  assert(lstatSync(expected.path).isFile(), 'Regular synthetic executable required');
  assert.equal(createHash('sha256').update(readFileSync(expected.path)).digest('hex'), expected.sha256, 'Synthetic executable changed');
}
const expectedPauses = ${JSON.stringify(expected)};
let next = 0;
Atomics.wait = (array, index, value, milliseconds) => {
  assert(array instanceof Int32Array && array.buffer instanceof SharedArrayBuffer, 'Unexpected wait storage');
  assert.equal(array.length, 1);
  assert.equal(array.byteOffset, 0);
  assert.equal(array.buffer.byteLength, 4);
  assert.equal(array[0], 0);
  assert.equal(index, 0);
  assert.equal(value, 0);
  assert(Number.isFinite(milliseconds) && [1000, 2000, 5000].includes(milliseconds), 'Unexpected wait duration');
  assert.equal(milliseconds, expectedPauses[next], 'Unexpected pause sequence');
  next += 1;
  appendFileSync(${JSON.stringify(log)}, JSON.stringify(milliseconds) + '\\n');
  return 'timed-out';
};
`,
    { flag: 'wx' }
  );
  return {
    arguments: ['--import', preload, entrypoint],
    assertComplete() {
      const lines = readFileSync(log, 'utf8').trim();
      assert.deepEqual(
        lines ? lines.split('\n').map(JSON.parse) : [],
        expected
      );
    },
  };
}

test('recorded pauses reject a different entrypoint or non-test executables', () => {
  for (const fault of ['entrypoint', 'adb', 'maestro', 'changed-source']) {
    const temporaryRoot = mkdtempSync(
      join(tmpdir(), 'nfv-matrix-pause-scope-')
    );
    const fakeAdb = join(temporaryRoot, 'adb');
    const fakeMaestro = join(temporaryRoot, 'maestro');
    try {
      for (const file of [fakeAdb, fakeMaestro]) {
        writeFileSync(file, '// NFV_FAKE_SCOPE\nprocess.exit(99);\n');
      }
      const pauses = recordedMatrixPauses(temporaryRoot, []);
      const args = [...pauses.arguments];
      if (fault === 'entrypoint') args[2] = fakeMaestro;
      if (fault === 'changed-source') writeFileSync(fakeAdb, '// changed\n');
      const result = spawnSync(process.execPath, args, {
        encoding: 'utf8',
        timeout: 10_000,
        env: {
          ...process.env,
          ADB_BIN: fault === 'adb' ? process.execPath : fakeAdb,
          MAESTRO_BIN: fault === 'maestro' ? process.execPath : fakeMaestro,
        },
      });
      assert.equal(result.status, 1, result.stderr);
      assert.match(
        result.stderr,
        fault === 'entrypoint'
          ? /Synthetic matrix entrypoint required/u
          : fault === 'changed-source'
            ? /Synthetic executable changed/u
            : /Test-owned executable required/u
      );
      pauses.assertComplete();
    } finally {
      rmSync(temporaryRoot, { force: true, recursive: true });
    }
  }
});

test('recorded pauses preserve return values and reject missing or unexpected waits', () => {
  for (const scenario of [
    {
      body: "const result = Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000); if (result !== 'timed-out') throw Error('Wrong wait result'); process.exit(0);",
    },
    {
      body: 'Atomics.wait(new Int32Array(1), 0, 0, 1000);',
      error: /Unexpected wait storage/u,
    },
    {
      body: 'Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);',
      error: /Unexpected wait duration/u,
    },
    {
      body: 'Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5000);',
      error: /Unexpected pause sequence/u,
    },
    { body: 'process.exit(0);', missing: true },
  ]) {
    const temporaryRoot = mkdtempSync(
      join(tmpdir(), 'nfv-matrix-pause-shape-')
    );
    try {
      for (const name of ['adb', 'maestro']) {
        writeFileSync(
          join(temporaryRoot, name),
          '// NFV_FAKE_SHAPE\nprocess.exit(99);\n'
        );
      }
      const pauses = recordedMatrixPauses(temporaryRoot, [1_000]);
      const result = spawnSync(
        process.execPath,
        [
          ...pauses.arguments.slice(0, 2),
          '--import',
          `data:text/javascript,${encodeURIComponent(scenario.body)}`,
          pauses.arguments[2],
        ],
        {
          encoding: 'utf8',
          timeout: 10_000,
          env: {
            ...process.env,
            ADB_BIN: join(temporaryRoot, 'adb'),
            MAESTRO_BIN: join(temporaryRoot, 'maestro'),
          },
        }
      );
      assert.equal(result.status, scenario.error ? 1 : 0, result.stderr);
      if (scenario.error) assert.match(result.stderr, scenario.error);
      if (scenario.error || scenario.missing) {
        assert.throws(() => pauses.assertComplete(), assert.AssertionError);
      } else {
        pauses.assertComplete();
      }
    } finally {
      rmSync(temporaryRoot, { force: true, recursive: true });
    }
  }
});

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
  assert.match(coordinatorSource, /NFV_MAESTRO_ALLOW_ISOLATED_ADB_RESTART=1/u);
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

for (const [label, diagnostic] of [
  ['connection-refusal', 'java.net.ConnectException: Connection refused\n'],
  [
    'dadb-eof',
    'java.io.EOFException\n\tat dadb.AdbShellStream.read(AdbShell.kt:62)\n',
  ],
]) {
  test(`retries a Maestro ${label} reported only in the debug log without restart opt-in`, () => {
    const temporaryRoot = mkdtempSync(join(tmpdir(), 'nfv-maestro-recovery-'));
    const artifactRoot = join(
      projectRoot,
      '.artifacts',
      `maestro-transport-regression-${String(process.pid)}-${label}`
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
    process.env.NFV_FAKE_MAESTRO_DIAGNOSTIC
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
      const pauses = recordedMatrixPauses(temporaryRoot, [
        5_000,
        1_000,
        5_000,
        ...successfulFlowPauses,
      ]);
      const result = spawnSync(process.execPath, pauses.arguments, {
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
          NFV_FAKE_MAESTRO_DIAGNOSTIC: diagnostic,
          NFV_MAESTRO_ALLOW_ISOLATED_ADB_RESTART: '0',
          NFV_MAESTRO_DRY_RUN: '0',
          NFV_MAESTRO_ANDROID_ENDPOINT: 'localhost:56001',
          NFV_MAESTRO_ARTIFACT_ROOT: artifactRoot,
          NFV_MAESTRO_DEVICE_ID: 'physical-test-device',
          NFV_MAESTRO_FIXTURE_URI_ROOT: 'file:///dry-run-fixtures',
          NFV_MAESTRO_PRESTARTED_DRIVER: '1',
          NFV_MAESTRO_SCOPE: 'android-builtin',
        },
        timeout: 90_000,
      });

      assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
      pauses.assertComplete();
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
      assert.doesNotMatch(adbLog, /kill-server|start-server/u);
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
      assert.ok((adbLog.match(/forward --list\n/gu)?.length ?? 0) > 1, adbLog);
      assert.match(adbLog, /forward --remove tcp:56001\n/u);
    } finally {
      rmSync(artifactRoot, { force: true, recursive: true });
      rmSync(temporaryRoot, { force: true, recursive: true });
    }
  });
}
const dadbRefusal =
  'java.net.ConnectException: Connection refused\n\tat dadb.AdbConnection.connect(AdbConnection.kt:1)\n';
const dadbEof =
  'java.io.EOFException\n\tat dadb.AdbShellStream.read(AdbShell.kt:62)\n';
for (const scenario of [
  {
    id: 'reactive',
    name: 'recovers a selected ADB command failure on only the owned isolated server',
    forceStopFailure: true,
    restarts: 1,
    pauses: successfulFlowPauses,
  },
  {
    id: 'proactive-refusal',
    name: 'proactively restarts opted-in isolated ADB after a dadb connection refusal with healthy ADB commands',
    diagnostic: dadbRefusal,
    restarts: 1,
    pauses: [1_000, 5_000, ...successfulFlowPauses],
  },
  {
    id: 'proactive-eof',
    name: 'proactively restarts opted-in isolated ADB after a dadb EOF',
    diagnostic: dadbEof,
    restarts: 1,
    pauses: [1_000, 5_000, ...successfulFlowPauses],
  },
  {
    id: 'no-opt-in',
    name: 'retries dadb transport failure without restarting when restart opt-in is absent',
    diagnostic: dadbRefusal,
    optIn: false,
    restarts: 0,
    pauses: [1_000, 5_000, ...successfulFlowPauses],
  },
  {
    id: 'generic-refusal',
    name: 'retries an unattributed connection refusal without restarting healthy ADB',
    diagnostic: 'java.net.ConnectException: Connection refused\n',
    restarts: 0,
    pauses: [1_000, 5_000, ...successfulFlowPauses],
  },
  ...[
    ['stop', /Could not stop the owned isolated Android ADB server/u],
    ['start', /Could not restart the owned isolated Android ADB server/u],
    ['reconnect', /did not reconnect after the isolated ADB restart/u],
  ].map(([restartFailureMode, failure]) => ({
    id: 'restart-failure-' + restartFailureMode,
    name: 'fails closed when isolated ADB ' + restartFailureMode + ' fails',
    diagnostic: dadbRefusal,
    restartFailureMode,
    restarts: 1,
    startCalls: restartFailureMode === 'stop' ? 0 : 1,
    maestroCount: 1,
    failure,
    pauses: [1_000],
  })),
  ...['missing', 'extra', 'empty'].map((screenshotMode) => ({
    id: 'invalid-screenshots-' + screenshotMode,
    name:
      'rejects ' +
      screenshotMode +
      ' screenshot evidence before publishing canonical XML or screenshots',
    screenshotMode,
    restarts: 0,
    pauses: [1_000],
    maestroCount: 1,
    noRetry: true,
    failure:
      screenshotMode === 'empty'
        ? /Flow evidence is not a non-empty regular file/u
        : /Screenshot evidence inventory mismatch/u,
  })),
  ...[
    ['app-launch', 'Unable to launch app'],
    ['driver-startup', 'Maestro Android driver did not start up in time'],
  ].map(([id, diagnostic]) => ({
    id: 'ambiguous-' + id,
    name: 'does not retry ' + id + ' failure without transport evidence',
    diagnostic,
    restarts: 0,
    maestroCount: 1,
    noRetry: true,
    failure: /Maestro flow failed: open-document[.]pdf/u,
    pauses: [1_000],
  })),
  ...['serial', 'boot-serial', 'non-usb'].map((identityMode) => ({
    id: 'proactive-identity-' + identityMode,
    name: 'fails closed after proactive restart rejects ' + identityMode,
    diagnostic: dadbRefusal,
    identityMode,
    restarts: 1,
    pauses: [1_000],
    maestroCount: 1,
    failure:
      identityMode === 'non-usb'
        ? /USB transport was not uniquely restored/u
        : /device changed ro[.]/u,
  })),
  {
    id: 'reactive-identity',
    name: 'fails closed after reactive restart rejects device identity before Maestro starts',
    forceStopFailure: true,
    identityMode: 'serial',
    restarts: 1,
    maestroCount: 0,
    failure: /device changed ro[.]serialno/u,
    pauses: [],
  },
  {
    id: 'active-user-contract',
    name: 'fails closed on an active-user contract violation without retry or restart',
    activeUser: '10',
    restarts: 0,
    maestroCount: 0,
    failure: /must remain on active user 0/u,
    pauses: [],
  },
  {
    id: 'stale-diagnostic',
    name: 'does not reuse a previous refusal log or report for an unrelated later failure',
    diagnostic: dadbRefusal,
    secondFailure: true,
    restarts: 1,
    maestroCount: 2,
    failure: /Maestro flow failed: open-document[.]pdf/u,
    pauses: [1_000, 5_000, 1_000],
  },
  {
    id: 'assertion-with-teardown-noise',
    name: 'does not retry a JUnit assertion failure accompanied by dadb broken-pipe teardown noise',
    diagnostic:
      'java.net.SocketException: Broken pipe\n\tat dadb.AdbShellStream.read(AdbShell.kt:62)\n',
    assertionFailure: true,
    restarts: 0,
    maestroCount: 1,
    failure: /Maestro flow failed: open-document[.]pdf/u,
    pauses: [1_000],
  },
]) {
  test(scenario.name, () => {
    const temporaryRoot = mkdtempSync(
      join(tmpdir(), 'nfv-maestro-adb-restart-')
    );
    const artifactRoot = join(
      projectRoot,
      '.artifacts',
      `maestro-adb-restart-regression-${String(process.pid)}-${scenario.id}`
    );
    const adbLogPath = join(temporaryRoot, 'adb.log');
    const serverStatePath = join(temporaryRoot, 'server-state.txt');
    const forwardStatePath = join(temporaryRoot, 'forward-state.txt');
    const forceStopFailurePath = join(temporaryRoot, 'force-stop-failed.txt');
    const counterPath = join(temporaryRoot, 'maestro-count.txt');
    const invocationPath = join(temporaryRoot, 'maestro-invocations.jsonl');
    const fakeMaestro = join(temporaryRoot, 'maestro');
    const fakeAdb = join(temporaryRoot, 'adb');

    writeFileSync(
      fakeMaestro,
      String.raw`#!/usr/bin/env node
const { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { dirname, join } = require('node:path');
const args = process.argv.slice(2);
const after = (flag) => args[args.indexOf(flag) + 1];
const output = after('--output');
const debugOutput = after('--debug-output');
const testOutput = after('--test-output-dir');
const reportName = after('--test-suite-name');
const flowPath = args.at(-1);
const counterPath = process.env.NFV_FAKE_MAESTRO_COUNTER;
const count = existsSync(counterPath) ? Number.parseInt(readFileSync(counterPath, 'utf8'), 10) : 0;
writeFileSync(counterPath, String(count + 1));
appendFileSync(process.env.NFV_FAKE_MAESTRO_INVOCATIONS, JSON.stringify({ output, debugOutput, testOutput, reportName }) + '\n');
appendFileSync(process.env.NFV_FAKE_ADB_LOG, 'MAESTRO ' + String(count + 1) + '\n');
if (count === 1 && process.env.NFV_FAKE_SECOND_FAILURE === '1') {
  process.stdout.write('[Failed] unrelated failure before diagnostic output initialization\n');
  process.exit(1);
}
mkdirSync(dirname(output), { recursive: true });
mkdirSync(debugOutput, { recursive: true });
if (count === 0 && process.env.NFV_FAKE_MAESTRO_DIAGNOSTIC) {
  writeFileSync(join(debugOutput, 'maestro.log'), process.env.NFV_FAKE_MAESTRO_DIAGNOSTIC);
  writeFileSync(
    output,
    process.env.NFV_FAKE_ASSERTION_FAILURE === '1'
      ? '<testsuite tests="1" failures="1"><testcase><failure message="Assertion is false: Ready is visible"/></testcase></testsuite>\n'
      : '<testsuite tests="1" failures="1"/>\n'
  );
  process.stdout.write('[Failed] synthetic initial failure\n');
  process.exit(1);
}
writeFileSync(join(debugOutput, 'maestro.log'), 'synthetic pass\n');
writeFileSync(
  output,
  '<testsuite name="' + reportName + '" tests="1" failures="0" errors="0"><testcase name="synthetic"/></testsuite>\n'
);
const yaml = readFileSync(flowPath, 'utf8');
const screenshotDirectory = join(testOutput, 'screenshots');
const screenshotMode = process.env.NFV_FAKE_SCREENSHOT_MODE;
for (const match of yaml.matchAll(/^\s*-\s*takeScreenshot:\s*['"]?([^'"\r\n]+?)['"]?\s*$/gmu)) {
  if (screenshotMode === 'missing') continue;
  mkdirSync(screenshotDirectory, { recursive: true });
  writeFileSync(join(screenshotDirectory, match[1] + '.png'), screenshotMode === 'empty' ? '' : 'synthetic-png\n');
}
if (screenshotMode === 'extra') {
  mkdirSync(screenshotDirectory, { recursive: true });
  writeFileSync(join(screenshotDirectory, 'unexpected.png'), 'synthetic-png\n');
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
const restartFailureMode = process.env.NFV_FAKE_ADB_RESTART_FAILURE;
const restartedPath = process.env.NFV_FAKE_ADB_RESTARTED;
if (command.join(' ') === 'kill-server') {
  if (restartFailureMode === 'stop') {
    process.stderr.write('synthetic kill-server failure\n');
    process.exit(1);
  }
  rmSync(serverStatePath, { force: true });
  rmSync(forwardStatePath, { force: true });
  process.exit(0);
}
if (command.join(' ') === 'start-server') {
  if (restartFailureMode === 'start') {
    process.stderr.write('synthetic start-server failure\n');
    process.exit(1);
  }
  writeFileSync(restartedPath, 'restarted\n');
  writeFileSync(serverStatePath, 'running\n');
  process.exit(0);
}
if (command.join(' ') === 'devices -l') {
  if (existsSync(serverStatePath)) {
    process.stdout.write(
      process.env.NFV_FAKE_IDENTITY_MODE === 'non-usb'
        ? 'List of devices attached\nphysical-test-device device product:synthetic\n'
        : 'List of devices attached\nphysical-test-device device usb:1-1 product:synthetic model:Pixel device:lynx\n'
    );
  }
  process.exit(0);
}
if (command[0] !== '-s' || command[1] !== 'physical-test-device') {
  process.stderr.write('selected device prefix missing\n');
  process.exit(96);
}
const selected = command.slice(2);
if (selected.join(' ') === 'wait-for-device') {
  if (restartFailureMode === 'reconnect' && existsSync(restartedPath)) {
    process.stderr.write('synthetic reconnect failure\n');
    process.exit(1);
  }
  process.exit(existsSync(serverStatePath) ? 0 : 1);
}
if (selected.join(' ') === 'shell am get-current-user') {
  process.stdout.write(process.env.NFV_FAKE_ACTIVE_USER + '\n');
} else if (selected.join(' ') === 'shell getprop ro.serialno') {
  process.stdout.write(process.env.NFV_FAKE_IDENTITY_MODE === 'serial' ? 'different-device\n' : 'physical-test-device\n');
} else if (selected.join(' ') === 'shell getprop ro.boot.serialno') {
  process.stdout.write(process.env.NFV_FAKE_IDENTITY_MODE === 'boot-serial' ? 'different-device\n' : 'physical-test-device\n');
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
  process.env.NFV_FAKE_FORCE_STOP_FAILURE === '1' &&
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
      const pauses = recordedMatrixPauses(temporaryRoot, scenario.pauses);
      const result = spawnSync(process.execPath, pauses.arguments, {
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
          NFV_FAKE_ADB_RESTART_FAILURE: scenario.restartFailureMode ?? '',
          NFV_FAKE_ADB_RESTARTED: join(temporaryRoot, 'server-restarted.txt'),
          NFV_FAKE_SCREENSHOT_MODE: scenario.screenshotMode ?? '',
          NFV_FAKE_ACTIVE_USER: scenario.activeUser ?? '0',
          NFV_FAKE_ASSERTION_FAILURE: scenario.assertionFailure ? '1' : '0',
          NFV_FAKE_FORCE_STOP_FAILURE: scenario.forceStopFailure ? '1' : '0',
          NFV_FAKE_IDENTITY_MODE: scenario.identityMode ?? '',
          NFV_FAKE_MAESTRO_COUNTER: counterPath,
          NFV_FAKE_MAESTRO_DIAGNOSTIC: scenario.diagnostic ?? '',
          NFV_FAKE_MAESTRO_INVOCATIONS: invocationPath,
          NFV_FAKE_SECOND_FAILURE: scenario.secondFailure ? '1' : '0',
          NFV_MAESTRO_ALLOW_ISOLATED_ADB_RESTART:
            scenario.optIn === false ? undefined : '1',
          NFV_MAESTRO_DRY_RUN: '0',
          NFV_MAESTRO_ANDROID_ENDPOINT: 'localhost:56001',
          NFV_MAESTRO_ARTIFACT_ROOT: artifactRoot,
          NFV_MAESTRO_DEVICE_ID: 'physical-test-device',
          NFV_MAESTRO_FIXTURE_URI_ROOT: 'file:///dry-run-fixtures',
          NFV_MAESTRO_PRESTARTED_DRIVER: '1',
          NFV_MAESTRO_SCOPE: 'android-builtin',
        },
        timeout: 90_000,
      });

      const diagnostics = `${result.stdout}\n${result.stderr}`;
      pauses.assertComplete();
      const adbLog = readFileSync(adbLogPath, 'utf8');
      const maestroCount = existsSync(counterPath)
        ? Number.parseInt(readFileSync(counterPath, 'utf8'), 10)
        : 0;
      const invocations = existsSync(invocationPath)
        ? readFileSync(invocationPath, 'utf8')
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line))
        : [];
      assert.equal(
        adbLog.match(/^-P 5041 kill-server$/gmu)?.length ?? 0,
        scenario.restarts,
        adbLog
      );
      assert.equal(
        adbLog.match(/^-P 5041 start-server$/gmu)?.length ?? 0,
        scenario.startCalls ?? scenario.restarts,
        adbLog
      );
      assert.doesNotMatch(adbLog, /(?:^|\s)5037(?:\s|$)/u);
      if (scenario.restarts > 0) {
        assert.match(
          result.stdout,
          /Restarting the owned isolated ADB server on port 5041/u
        );
      }
      if (scenario.forceStopFailure) {
        assert.match(
          result.stderr,
          /Selected Android transport command failed: Could not reset Maestro/u
        );
      }
      for (const command of adbLog.trim().split('\n')) {
        if (command.startsWith('MAESTRO ')) continue;
        assert.match(
          command,
          /^-P 5041 (?:-s physical-test-device |kill-server$|start-server$|devices -l$)/u,
          command
        );
      }
      if (scenario.failure) {
        assert.notEqual(result.status, 0, diagnostics);
        assert.match(result.stderr, scenario.failure);
        assert.equal(maestroCount, scenario.maestroCount, diagnostics);
        assert.doesNotMatch(result.stdout, /Maestro matrix passed/u);
        assert.equal(
          existsSync(join(artifactRoot, 'flow-evidence.env')),
          false
        );
        assert.equal(
          existsSync(join(artifactRoot, 'open-document.pdf.xml')),
          false
        );
        assert.equal(
          existsSync(join(artifactRoot, 'screenshots', 'open-document.pdf')),
          false,
          'Invalid attempts must not publish canonical screenshots'
        );
        if (
          scenario.assertionFailure ||
          scenario.activeUser ||
          scenario.noRetry
        ) {
          assert.doesNotMatch(result.stdout, /Retrying/u, diagnostics);
        }
        if (scenario.identityMode || scenario.restartFailureMode) {
          const afterRestart = adbLog.slice(
            adbLog.indexOf('-P 5041 kill-server')
          );
          assert.doesNotMatch(afterRestart, /^MAESTRO /mu, adbLog);
          if (scenario.restartFailureMode === 'stop') {
            assert.doesNotMatch(
              afterRestart,
              /start-server|wait-for-device|devices -l/u,
              adbLog
            );
          } else if (scenario.restartFailureMode === 'start') {
            assert.doesNotMatch(
              afterRestart,
              /wait-for-device|devices -l/u,
              adbLog
            );
          } else if (scenario.restartFailureMode === 'reconnect') {
            assert.match(afterRestart, /wait-for-device/u, adbLog);
            assert.doesNotMatch(afterRestart, /devices -l/u, adbLog);
          }
        }
      } else {
        assert.equal(result.status, 0, diagnostics);
        assert.match(result.stdout, /Maestro matrix passed \d+ flows/u);
        const flowCount = Number.parseInt(
          /Maestro matrix passed (\d+) flows/u.exec(result.stdout)[1],
          10
        );
        assert.equal(
          maestroCount,
          flowCount + (scenario.diagnostic ? 1 : 0),
          diagnostics
        );
        const manifest = readFileSync(
          join(artifactRoot, 'flow-evidence-sha256.txt'),
          'utf8'
        );
        assert.match(manifest, /  open-document[.]pdf[.]xml$/mu);
        assert.doesNotMatch(manifest, /  debug\//u);
        assert.equal((manifest.match(/[.]xml$/gmu) ?? []).length, flowCount);
        assert.equal(
          readdirSync(artifactRoot, { withFileTypes: true }).filter(
            (entry) => entry.isFile() && entry.name.endsWith('.xml')
          ).length,
          flowCount,
          'Only successful flows belong in the coordinator root-level XML count'
        );
        assert.match(
          readFileSync(join(artifactRoot, 'open-document.pdf.xml'), 'utf8'),
          /failures="0"/u
        );
        if (scenario.restarts > 0) {
          assert.match(adbLog, /^-P 5041 devices -l$/mu);
          assert.match(
            adbLog,
            /^-P 5041 -s physical-test-device shell getprop ro[.]serialno$/mu
          );
          assert.match(
            adbLog,
            /^-P 5041 -s physical-test-device shell getprop ro[.]boot[.]serialno$/mu
          );
          assert.equal(
            (adbLog.match(/forward --no-rebind tcp:56001 tcp:5555\n/gu) ?? [])
              .length,
            2,
            adbLog
          );
          const restartIndex = adbLog.indexOf('-P 5041 kill-server');
          const trigger = scenario.forceStopFailure
            ? '-P 5041 -s physical-test-device shell am force-stop --user 0 dev.mobile.maestro'
            : 'MAESTRO 1';
          assert.ok(adbLog.indexOf(trigger) < restartIndex, adbLog);
          const afterRestart = adbLog.slice(restartIndex);
          assert.ok(
            afterRestart.indexOf('-P 5041 start-server') <
              afterRestart.indexOf('forward --no-rebind'),
            adbLog
          );
          assert.ok(
            afterRestart.indexOf('forward --no-rebind') <
              afterRestart.indexOf('MAESTRO '),
            adbLog
          );
        }
        assert.match(adbLog, /forward --remove tcp:56001\n/u);
      }
      if (scenario.secondFailure) {
        assert.equal(invocations.length, 2, diagnostics);
        assert.notEqual(invocations[0].debugOutput, invocations[1].debugOutput);
        assert.notEqual(invocations[0].output, invocations[1].output);
        assert.notEqual(invocations[0].testOutput, invocations[1].testOutput);
        assert.match(
          readFileSync(join(invocations[0].debugOutput, 'maestro.log'), 'utf8'),
          /Connection refused/u
        );
        assert.equal(
          existsSync(join(invocations[0].debugOutput, 'result.junit')),
          true
        );
        assert.equal(
          existsSync(join(invocations[1].debugOutput, 'maestro.log')),
          false
        );
        assert.equal(existsSync(invocations[1].output), false);
        assert.equal(
          (
            result.stdout.match(
              /after a transient Maestro transport failure/gu
            ) ?? []
          ).length,
          1
        );
      }
    } finally {
      rmSync(artifactRoot, { force: true, recursive: true });
      rmSync(temporaryRoot, { force: true, recursive: true });
    }
  });
}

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

test('rejects malformed expected counts before planning or device setup, without echoing the value', () => {
  for (const [dry, input, diagnostic] of [
    ['1', 'private-count-canary', 'must be a nonnegative safe integer'],
    ['0', 'private-count-canary', 'must be a nonnegative safe integer'],
    ['1', '9007199254740992', 'must be a nonnegative safe integer'],
    ['1', '8', 'Maestro matrix planned 7 flows; expected 8.'],
  ]) {
    const root = join(projectRoot, '.artifacts', `no-count-evidence-${process.pid}`);
    const run = spawnSync(process.execPath, [join(projectRoot, 'scripts/e2e/run-maestro-matrix.mjs')], {
      encoding: 'utf8', timeout: 5_000,
      env: {
        NFV_MAESTRO_DRY_RUN: dry, NFV_MAESTRO_EXPECTED_FLOW_COUNT: input,
        NFV_MAESTRO_DEVICE_ID: 'no-device', NFV_MAESTRO_SCOPE: 'android-office-documents',
        NFV_MAESTRO_FIXTURE_URI_ROOT: 'file:///test-only', NFV_MAESTRO_ARTIFACT_ROOT: root,
      },
    });
    assert.notEqual(run.status, 0);
    assert.ok(run.stderr.includes(diagnostic));
    assert.ok(!run.stderr.includes('private-count-canary') && !run.stderr.includes('matrix executed'));
    if (input !== '8') assert.equal(run.stdout, '');
    assert.equal(existsSync(root), false);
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
    assert.equal(result.status, 0, 'The offline plan should not require a driver.');
    assert.ok(result.stdout.includes('password-word-document-rendering.yaml on dry-run-device'));
    assert.ok(result.stdout.includes('Android Unicode accessibility E2E on dry-run-device'));
    // Use boolean assertions so a failed redaction test cannot echo the very
    // values it is meant to protect in the TAP diagnostics.
    assert.ok(!/DOCUMENT_PASSWORD|file:\/\/\/dry-run-fixtures/u.test(result.stdout + result.stderr),
      'Neither protected flow path should print its inputs.');
    assert.ok(result.stdout.includes('Planned 7 flows') && !/matrix passed/iu.test(result.stdout),
      'A dry run is a plan, not a device result.');
    assert.equal(existsSync(artifactRoot), false, 'Planning must not create a device evidence root.');
  } finally {
    rmSync(artifactRoot, { force: true, recursive: true });
  }
});

for (const scenario of [
  {
    name: 'reconnects the normal-owner bridge without taking USB ownership',
    fault: '',
    pass: true,
    pauses: [1_000, 5_000, ...successfulFlowPauses],
  },
  {
    name: 'rejects a failed bridge connect after restart',
    fault: 'connect',
    error: /bridge could not reconnect/u,
    pauses: [1_000],
  },
  {
    name: 'rejects a changed bridge hardware identity after restart',
    fault: 'serial',
    error: /changed ro.serialno/u,
    pauses: [1_000],
  },
  {
    name: 'rejects USB discovery in a restored bridge server',
    fault: 'usb',
    error: /bridge transport was not uniquely restored/u,
    pauses: [1_000],
  },
  {
    name: 'rejects a bridge without a pinned physical identity',
    fault: 'missing-pin',
    error: /EXPECTED_PHYSICAL_SERIAL/u,
    pauses: [],
  },
]) {
  test(scenario.name, () => {
    const temporaryRoot = mkdtempSync(join(tmpdir(), 'nfv-maestro-bridge-'));
    const artifactRoot = join(
      projectRoot,
      '.artifacts',
      `maestro-normal-owner-bridge-${String(process.pid)}`
    );
    const fakeAdb = join(temporaryRoot, 'adb');
    const fakeMaestro = join(temporaryRoot, 'maestro');
    const adbLogPath = join(temporaryRoot, 'adb.log');
    const maestroCounterPath = join(temporaryRoot, 'maestro-count.txt');
    const bridgeStatePath = join(temporaryRoot, 'bridge-state.txt');
    writeFileSync(bridgeStatePath, 'connected');

    writeFileSync(
      fakeAdb,
      String.raw`#!/usr/bin/env node
const { appendFileSync, readFileSync, writeFileSync } = require('node:fs');
const args = process.argv.slice(2);
appendFileSync(process.env.NFV_FAKE_ADB_LOG, args.join(' ') + '\n');
if (args.slice(0, 2).join(' ') !== '-P 5041') {
  process.stderr.write('normal-owner bridge must use the isolated localhost endpoint\n');
  process.exit(97);
}
if (process.env.ADB_USB !== '0' || process.env.ADB_EMU !== '0') {
  process.stderr.write('bridge ADB must not discover USB or emulators\n');
  process.exit(98);
}
const fault = process.env.NFV_FAKE_BRIDGE_FAULT;
const statePath = process.env.NFV_FAKE_BRIDGE_STATE;
const global = args.slice(2).join(' ');
if (global === 'kill-server' || global === 'start-server') {
  writeFileSync(statePath, 'disconnected');
  process.exit(0);
}
if (global === 'connect localhost:56001') {
  if (fault === 'connect') process.exit(1);
  writeFileSync(statePath, 'connected');
  process.stdout.write('connected to localhost:56001\n');
  process.exit(0);
}
if (global === 'devices -l') {
  process.stdout.write('List of devices attached\nlocalhost:56001 device product:synthetic' + (fault === 'usb' ? ' usb:1-1' : '') + '\n');
  process.exit(0);
}
if (args.slice(2, 4).join(' ') !== '-s localhost:56001') process.exit(97);
const command = args.slice(4);
if (command.includes('wait-for-device')) process.exit(readFileSync(statePath, 'utf8') === 'connected' ? 0 : 1);
if (command.join(' ') === 'shell am get-current-user') process.stdout.write('0\n');
if (command.join(' ') === 'shell getprop ro.serialno') process.stdout.write(fault === 'serial' ? 'other-device\n' : 'physical-test-device\n');
if (command.join(' ') === 'shell getprop ro.boot.serialno') process.stdout.write('physical-test-device\n');
`,
      'utf8'
    );
    writeFileSync(
      fakeMaestro,
      String.raw`#!/usr/bin/env node
const { existsSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { dirname, join } = require('node:path');
const args = process.argv.slice(2);
const after = (flag) => args[args.indexOf(flag) + 1];
const output = after('--output');
const testOutput = after('--test-output-dir');
const reportName = after('--test-suite-name');
const flowPath = args.at(-1);
const counterPath = process.env.NFV_FAKE_MAESTRO_COUNTER;
if (process.env.ADB_USB !== '0' || process.env.ADB_EMU !== '0') {
  process.stderr.write('bridge Maestro must inherit discovery isolation\n');
  process.exit(98);
}
const count = existsSync(counterPath) ? Number.parseInt(readFileSync(counterPath, 'utf8'), 10) : 0;
writeFileSync(counterPath, String(count + 1));
mkdirSync(dirname(output), { recursive: true });
if (count === 0) {
  const diagnostic = 'io.grpc.StatusRuntimeException: UNAVAILABLE\nCaused by: dadb.AdbStreamClosed: ADB stream is closed\n';
  writeFileSync(join(after('--debug-output'), 'maestro.log'), diagnostic);
  writeFileSync(output, '<testsuite tests="1" failures="1"><testcase><failure>' + diagnostic + '</failure></testcase></testsuite>\n');
  process.exit(1);
}
writeFileSync(output, '<testsuite name="' + reportName + '" tests="1" failures="0" errors="0"><testcase name="bridge"/></testsuite>\n');
const yaml = readFileSync(flowPath, 'utf8');
for (const match of yaml.matchAll(/^\s*-\s*takeScreenshot:\s*['"]?([^'"\r\n]+?)['"]?\s*$/gmu)) {
  const screenshotDirectory = join(testOutput, 'screenshots');
  mkdirSync(screenshotDirectory, { recursive: true });
  writeFileSync(join(screenshotDirectory, match[1] + '.png'), 'bridge-png\n');
}
process.stdout.write('[Passed] bridge flow\n');
`,
      'utf8'
    );
    chmodSync(fakeAdb, 0o755);
    chmodSync(fakeMaestro, 0o755);

    try {
      const pauses = recordedMatrixPauses(temporaryRoot, scenario.pauses);
      const result = spawnSync(process.execPath, pauses.arguments, {
        cwd: projectRoot,
        encoding: 'utf8',
        timeout: 120_000,
        env: {
          ...process.env,
          ADB_BIN: fakeAdb,
          ADB_SERVER_SOCKET: 'tcp:127.0.0.1:5041',
          MAESTRO_BIN: fakeMaestro,
          NFV_ADB_SERVER_PORT: '5041',
          NFV_FAKE_ADB_LOG: adbLogPath,
          NFV_FAKE_MAESTRO_COUNTER: maestroCounterPath,
          NFV_FAKE_BRIDGE_STATE: bridgeStatePath,
          NFV_FAKE_BRIDGE_FAULT: scenario.fault,
          NFV_E2E_EXPECTED_PHYSICAL_SERIAL:
            scenario.fault === 'missing-pin'
              ? undefined
              : 'physical-test-device',
          NFV_MAESTRO_ALLOW_ISOLATED_ADB_RESTART: '1',
          NFV_MAESTRO_ANDROID_ENDPOINT: 'localhost:56001',
          NFV_MAESTRO_ARTIFACT_ROOT: artifactRoot,
          NFV_MAESTRO_DEVICE_ID: 'localhost:56001',
          NFV_MAESTRO_FIXTURE_URI_ROOT: 'file:///dry-run-fixtures',
          NFV_MAESTRO_NORMAL_ADB_BRIDGE: '1',
          NFV_MAESTRO_PRESTARTED_DRIVER: '0',
          NFV_MAESTRO_SCOPE: 'android-builtin',
        },
      });
      pauses.assertComplete();
      if (!scenario.pass) {
        assert.notEqual(result.status, 0, `${result.stdout}\n${result.stderr}`);
        assert.match(result.stderr, scenario.error);
        if (scenario.fault === 'missing-pin') {
          assert.equal(existsSync(adbLogPath), false);
          assert.equal(existsSync(maestroCounterPath), false);
        } else {
          assert.equal(readFileSync(maestroCounterPath, 'utf8'), '1');
        }
        return;
      }
      assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
      assert.match(
        result.stdout,
        /Maestro matrix passed 13 flows on localhost:56001/u
      );
      const adbLog = readFileSync(adbLogPath, 'utf8');
      assert.ok(adbLog.length > 0);
      for (const command of adbLog.trim().split('\n')) {
        assert.match(
          command,
          /^-P 5041 (?:-s localhost:56001 |kill-server$|start-server$|connect localhost:56001$|devices -l$)/u,
          command
        );
      }
      assert.match(adbLog, /^-P 5041 connect localhost:56001$/mu);
      assert.match(
        adbLog,
        /^-P 5041 -s localhost:56001 shell getprop ro.serialno$/mu
      );
      assert.doesNotMatch(adbLog, /forward\b/u);
      assert.ok(
        (
          adbLog.match(
            /shell am force-stop --user 0 dev[.]mobile[.]maestro\n/gu
          ) ?? []
        ).length > 0
      );
    } finally {
      rmSync(artifactRoot, { force: true, recursive: true });
      rmSync(temporaryRoot, { force: true, recursive: true });
    }
  });
}
