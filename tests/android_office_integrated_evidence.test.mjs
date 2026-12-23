import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import test from 'node:test';
import { toolingSourcePaths } from '../scripts/e2e/capture-office-tooling-source.mjs';
import { parseAndroidUnicodeAccessibilityEvidence } from '../scripts/e2e/android-unicode-accessibility-evidence.mjs';

// This is an orchestration/evidence integration test, not an Android UI test.
// The production scripts, helper modules, source collector, Node and SHA-256
// implementation execute unchanged. Only the external device/tool responses
// are synthetic. No real ADB, Maestro, APK tooling or listener inspection runs.
const projectRoot = resolve(process.cwd());
const scope = 'android-office-documents';
const serial = 'physical-test-device';
const fixtures = [
  'document.doc',
  'document.docx',
  'document-password.doc',
  'document-password.docx',
  'document-unicode-password.doc',
  'document-unicode-password.docx',
];
let sequence = 0;

function digest(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function executable(path, implementation) {
  writeFileSync(
    path,
    `#!${process.execPath}\n(${implementation.toString()})();\n`
  );
  chmodSync(path, 0o755);
}

function fakeApkAnalyzer() {
  const args = process.argv.slice(2);
  if (args.slice(0, 2).join(' ') === 'manifest debuggable') {
    process.stdout.write('false\n');
  } else if (args.slice(0, 2).join(' ') === 'manifest application-id') {
    process.stdout.write('nitrofileviewer.example\n');
  } else if (args.slice(0, 2).join(' ') === 'manifest print') {
    process.stdout.write('<application android:allowBackup="false" />\n');
  } else if (args.slice(0, 2).join(' ') === 'manifest permissions') {
    process.stdout.write('android.permission.VIBRATE\n');
  } else if (args.slice(0, 2).join(' ') === 'dex packages') {
    for (const name of [
      'LibreOfficeNative',
      'LibreOfficeNativeException',
      'PdfiumNative',
    ]) {
      process.stdout.write(`C x com.margelo.nitro.nitrofileviewer.${name}\n`);
    }
  } else {
    process.stderr.write(
      `Unexpected synthetic apkanalyzer command: ${args.join(' ')}\n`
    );
    process.exit(95);
  }
}

function fakeUnzip() {
  const { readFileSync } = require('node:fs');
  const { join } = require('node:path');
  const args = process.argv.slice(2);
  const files = JSON.parse(process.env.NFV_INTEGRATED_FIXTURES);
  if (args[0] === '-Z1') {
    process.stdout.write(files.map((name) => `assets/${name}\n`).join(''));
    process.stdout.write('assets/nitro-file-viewer/engine-metadata.env\n');
    process.stdout.write('assets/program/bootstraprc\n');
    process.stdout.write('lib/arm64-v8a/liblo-native-code.so\n');
  } else if (args[0] === '-p' && files.includes(args[2]?.slice(7))) {
    process.stdout.write(
      readFileSync(
        join(
          process.env.NFV_INTEGRATED_REPOSITORY,
          'fixtures/office',
          args[2].slice(7)
        )
      )
    );
  } else if (
    args[0] === '-p' &&
    args[2] === 'assets/nitro-file-viewer/engine-metadata.env'
  ) {
    process.stdout.write(
      readFileSync(
        join(
          process.env.NFV_INTEGRATED_REPOSITORY,
          'third_party/libreoffice/revision.env'
        )
      )
    );
  } else {
    process.stderr.write(
      `Unexpected synthetic unzip command: ${args.join(' ')}\n`
    );
    process.exit(95);
  }
}

function fakeAdb() {
  const { createHash } = require('node:crypto');
  const {
    appendFileSync,
    existsSync,
    readFileSync,
    readdirSync,
    writeFileSync,
  } = require('node:fs');
  const { join } = require('node:path');
  const args = process.argv.slice(2);
  const repository = process.env.NFV_INTEGRATED_REPOSITORY;
  const stateRoot = process.env.NFV_INTEGRATED_STATE;
  const serial = 'physical-test-device';
  const read = (name) => readFileSync(join(stateRoot, name), 'utf8').trim();
  const write = (name, value) => writeFileSync(join(stateRoot, name), value);
  const artifacts = join(repository, '.artifacts');
  const sourceCaptured = (prefix) =>
    readdirSync(artifacts).some(
      (name) =>
        name.startsWith(prefix) &&
        existsSync(join(artifacts, name, 'tooling-source/pre.json'))
    );
  appendFileSync(
    join(stateRoot, 'adb.jsonl'),
    `${JSON.stringify({
      args,
      outerSourceCaptured: sourceCaptured('android-physical-usb-coordinator-'),
      innerSourceCaptured: sourceCaptured('android-office-document-'),
    })}\n`
  );
  if (
    args[0] !== '-P' ||
    args[1] !== '5041' ||
    process.env.ADB_SERVER_SOCKET !== 'tcp:127.0.0.1:5041'
  ) {
    process.stderr.write('Synthetic ADB refuses a non-isolated transport.\n');
    process.exit(97);
  }
  let command = args.slice(2);
  if (command[0] === '-s') {
    if (command[1] !== serial) process.exit(96);
    command = command.slice(2);
  } else if (!['start-server', 'devices', 'forward'].includes(command[0])) {
    process.stderr.write('Synthetic ADB refuses an unselected command.\n');
    process.exit(96);
  }
  const text = command.join(' ');
  if (text === 'start-server' || text === 'wait-for-device') return;
  if (text === 'devices -l') {
    process.stdout.write(
      `List of devices attached\n${serial} device usb:1-1 product:synthetic model:Test transport_id:1\n`
    );
  } else if (text === 'get-state') {
    process.stdout.write('device\n');
  } else if (text === 'get-serialno') {
    process.stdout.write(`${serial}\n`);
  } else if (command[0] === 'shell' && command[1] === 'getprop') {
    const values = {
      'ro.serialno': serial,
      'ro.boot.serialno': serial,
      'ro.kernel.qemu': '0',
      'ro.product.cpu.abilist': 'arm64-v8a,armeabi-v7a',
      'ro.product.manufacturer': 'Synthetic',
      'ro.product.model': 'Device-free test',
      'ro.build.version.sdk': '36',
      'ro.build.fingerprint': 'synthetic/device/release-keys',
      'service.adb.tcp.port': read('tcp.txt'),
    };
    if (!(command[2] in values)) process.exit(95);
    process.stdout.write(`${values[command[2]]}\n`);
  } else if (text === 'shell dumpsys power') {
    process.stdout.write('mWakefulness=Awake\n');
  } else if (text === 'shell dumpsys window policy') {
    process.stdout.write('mShowingLockscreen=false\n');
  } else if (text === 'shell dumpsys trust') {
    process.stdout.write('deviceLocked=false\n');
  } else if (text === 'shell date +%s%z') {
    // The synthetic device shares the host UTC clock. Keep the timestamp
    // current so the collector can validate a real bounded offset interval.
    process.stdout.write(`${Math.floor(Date.now() / 1_000)}+0000\n`);
  } else if (command[0] === 'shell' && command[1] === 'pidof') {
    const pids = {
      'nitrofileviewer.example': 101,
      'nitrofileviewer.example:nitro_file_viewer_office': 102,
      'dev.mobile.maestro': 201,
      'dev.mobile.maestro.test': 202,
    };
    if (!Object.hasOwn(pids, command[2])) process.exit(95);
    process.stdout.write(`${pids[command[2]]}\n`);
  } else if (
    command[0] === 'shell' &&
    command[1] === 'cat' &&
    /^\/proc\/(101|102|201|202)\/stat$/u.test(command[2])
  ) {
    const pid = command[2].split('/')[2];
    if (command[3] !== `/proc/${pid}/status`) process.exit(95);
    const fields = ['S', '1', ...Array(17).fill('0'), '12345'];
    process.stdout.write(
      `${pid} (synthetic) ${fields.join(' ')}\nPid:\t${pid}\nUid:\t10001\t10001\t10001\t10001\n`
    );
  } else if (
    command.slice(0, 7).join(' ') === 'logcat -d -b crash -v epoch --pid' &&
    /^(101|102|201|202)$/u.test(command[7]) &&
    command.slice(8).join(' ') === '-t 128'
  ) {
    process.stdout.write('--------- beginning of crash\n');
  } else if (text === 'logcat -d -b main -v epoch -t 128 NFVWorkerExit:I *:S') {
    process.stdout.write('--------- beginning of main\n');
  } else if (
    text === 'shell dumpsys activity -p nitrofileviewer.example activities'
  ) {
    if (process.env.NFV_INTEGRATED_FAULT === 'diagnostics-unavailable') {
      process.stderr.write('permission denied\n');
      process.exit(1);
    }
    process.stdout.write(
      'ACTIVITY MANAGER ACTIVITIES (dumpsys activity activities)\n  mResumedActivity: ActivityRecord{synthetic u0 nitrofileviewer.example/.MainActivity}\n'
    );
  } else if (
    command.slice(0, 4).join(' ') === 'shell dumpsys activity exit-info' &&
    [
      'nitrofileviewer.example',
      'dev.mobile.maestro',
      'dev.mobile.maestro.test',
    ].includes(command[4])
  ) {
    process.stdout.write(
      'ACTIVITY MANAGER PROCESS EXIT INFO (dumpsys activity exit-info)\nLast Timestamp of Persistence Into Persistent Storage: 2026-09-07 20:40:01.000\n'
    );
  } else if (
    text === 'shell cmd activity get-current-user' ||
    text === 'shell am get-current-user'
  ) {
    process.stdout.write('0\n');
  } else if (text === 'shell pm list packages -u --user 0 nitrofileviewer.example') {
    return;
  } else if (text.startsWith('shell pm list packages --user 0 ')) {
    process.stdout.write(`package:${command.at(-1)}\n`);
  } else if (
    text === 'shell cmd statusbar collapse' ||
    text === 'shell sleep 2' ||
    text === 'shell input keyevent KEYCODE_HOME'
  ) {
    return;
  } else if (text === 'tcpip 5555') {
    write('tcp.txt', '5555');
  } else if (text === 'usb') {
    write('tcp.txt', '0');
  } else if (text === 'forward --list') {
    if (read('forward.txt') === 'selected')
      process.stdout.write(`${serial} tcp:56001 tcp:5555\n`);
  } else if (text === 'forward --no-rebind tcp:56001 tcp:5555') {
    write('forward.txt', 'selected');
  } else if (text === 'forward --remove tcp:56001') {
    write('forward.txt', 'none');
  } else if (command[0] === 'install') {
    const apk = command.at(-1);
    const name = apk.includes('unicode') ? 'helper' : 'app';
    write(
      `${name}.sha256`,
      createHash('sha256').update(readFileSync(apk)).digest('hex')
    );
    process.stdout.write('Success\n');
  } else if (text.startsWith('shell pm path --user 0 ')) {
    const name =
      command.at(-1) === 'nitrofileviewer.example' ? 'app' : 'helper';
    process.stdout.write(`package:/data/app/test.${name}/base.apk\n`);
  } else if (text.startsWith('shell sha256sum /data/app/test.')) {
    const name = command[2].includes('test.app/') ? 'app' : 'helper';
    process.stdout.write(`${read(`${name}.sha256`)}  ${command[2]}\n`);
  } else if (
    text.startsWith('shell pm clear --user 0 ') ||
    text.startsWith('shell am force-stop --user 0 ')
  ) {
    process.stdout.write('Success\n');
  } else if (text.startsWith('shell am start --user 0 -W ')) {
    process.stdout.write(
      'Status: ok\nActivity: nitrofileviewer.example/.MainActivity\nComplete\n'
    );
  } else if (text.startsWith('shell am instrument ')) {
    const snapshot = {
      schemaVersion: 1,
      instanceId: '12345678-1234-4234-8234-123456789abc',
      revision: '9',
      actionEpoch: '3',
      signature: 'v1:9:3:a',
      pendingActions: 0,
      complete: true,
      failed: false,
      closed: false,
      requiredTiles: 2,
      drawnTiles: 2,
    };
    const readiness = {
      schemaVersion: 1,
      renderedScreenshotPath: '/synthetic/rendered.png',
      renderedHierarchyPath: '/synthetic/hierarchy.xml',
      preAction: {
        instanceId: snapshot.instanceId,
        revision: '4',
        actionEpoch: '2',
      },
      beforeHierarchy: snapshot,
      afterHierarchy: snapshot,
      beforeScreenshot: snapshot,
      afterScreenshot: snapshot,
    };
    process.stdout.write(
      [
        'INSTRUMENTATION_RESULT: NFV_UNICODE_INPUT=PASSED',
        'INSTRUMENTATION_RESULT: NFV_UNICODE_MILESTONES=wrong-password-rejected,unicode-password-accepted,rendered,search',
        'INSTRUMENTATION_RESULT: NFV_UNICODE_ACCESSIBILITY=secure-labelled-password-field,rejection-visible,retry-field-secure,rendered-viewport-described',
        'INSTRUMENTATION_RESULT: NFV_UNICODE_PASSWORD_SCREENSHOT=/synthetic/password.png',
        'INSTRUMENTATION_RESULT: NFV_UNICODE_SCREENSHOT=/synthetic/rendered.png',
        'INSTRUMENTATION_RESULT: NFV_UNICODE_HIERARCHY=/synthetic/hierarchy.xml',
        'INSTRUMENTATION_RESULT: NFV_UNICODE_KEYBOARD_WINDOW_SHOWN=false',
        'INSTRUMENTATION_RESULT: NFV_UNICODE_RENDERED_VIEWPORT_DESCRIPTION=Rendered document viewport',
        ...(process.env.NFV_INTEGRATED_FAULT === 'missing-readiness'
          ? []
          : [
              `INSTRUMENTATION_RESULT: NFV_UNICODE_VIEWPORT_READINESS=${JSON.stringify(readiness)}`,
            ]),
        'Time: 0.1',
        'INSTRUMENTATION_CODE: -1',
        '',
      ].join('\n')
    );
  } else if (
    command[0] === 'pull' &&
    ['/synthetic/password.png', '/synthetic/rendered.png'].includes(command[1])
  ) {
    writeFileSync(
      command[2],
      Buffer.from(process.env.NFV_INTEGRATED_PNG, 'base64')
    );
  } else {
    process.stderr.write(`Unexpected synthetic ADB command: ${text}\n`);
    process.exit(95);
  }
}

function fakeMaestro() {
  const {
    appendFileSync,
    mkdirSync,
    readFileSync,
    writeFileSync,
  } = require('node:fs');
  const { dirname, join } = require('node:path');
  const args = process.argv.slice(2);
  const value = (flag) => args[args.indexOf(flag) + 1];
  const report = value('--test-suite-name');
  const output = value('--output');
  const screenshotRoot = join(value('--test-output-dir'), 'screenshots');
  mkdirSync(dirname(output), { recursive: true });
  mkdirSync(screenshotRoot, { recursive: true });
  writeFileSync(
    output,
    `<testsuite name="${report}" tests="1" failures="0" errors="0"><testcase name="synthetic"/></testsuite>\n`
  );
  const yaml = readFileSync(args.at(-1), 'utf8');
  for (const match of yaml.matchAll(
    /^\s*-\s*takeScreenshot:\s*['"]?([^'"\r\n]+?)['"]?\s*$/gmu
  )) {
    writeFileSync(
      join(screenshotRoot, `${match[1]}.png`),
      Buffer.from(process.env.NFV_INTEGRATED_PNG, 'base64')
    );
  }
  writeFileSync(
    join(value('--debug-output'), 'maestro.log'),
    'Synthetic successful Maestro attempt.\n'
  );
  appendFileSync(
    join(process.env.NFV_INTEGRATED_STATE, 'maestro.jsonl'),
    `${JSON.stringify({ report, args })}\n`
  );
  if (
    report === 'fixture-source-integrity' &&
    process.env.NFV_INTEGRATED_FAULT === 'source-drift'
  ) {
    appendFileSync(
      join(
        process.env.NFV_INTEGRATED_REPOSITORY,
        'scripts/e2e/maestro-uri.mjs'
      ),
      '\n// synthetic post-capture source drift\n'
    );
  }
}

function createHarness(fault) {
  const paths = [
    ...toolingSourcePaths(projectRoot, scope),
    ...fixtures.map((name) => `fixtures/office/${name}`),
  ];
  const temporary = realpathSync(
    mkdtempSync(join(tmpdir(), 'nfv-office-integrated-'))
  );
  const repository = join(temporary, 'repository');
  const bin = join(temporary, 'bin');
  const state = join(temporary, 'state');
  mkdirSync(repository);
  mkdirSync(bin);
  mkdirSync(state);
  for (const path of paths) {
    const destination = join(repository, path);
    mkdirSync(dirname(destination), { recursive: true });
    copyFileSync(join(projectRoot, path), destination);
    if (path.endsWith('.sh')) chmodSync(destination, 0o755);
  }
  const app = join(temporary, 'app-release.apk');
  const helper = join(temporary, 'unicode-helper.apk');
  const release = fault === 'none' ? '1.0.1' : '1.0.0-rc.1';
  const candidate = join(
    temporary,
    `react-native-nitro-file-viewer-${release}.tgz`
  );
  writeFileSync(app, 'synthetic app APK bytes\n');
  writeFileSync(helper, 'synthetic Unicode helper APK bytes\n');
  writeFileSync(candidate, 'synthetic npm candidate bytes\n');
  writeFileSync(join(state, 'tcp.txt'), '0');
  writeFileSync(join(state, 'forward.txt'), 'none');
  executable(join(bin, 'adb'), fakeAdb);
  executable(join(bin, 'apkanalyzer'), fakeApkAnalyzer);
  executable(join(bin, 'unzip'), fakeUnzip);
  executable(join(bin, 'maestro'), fakeMaestro);
  executable(join(bin, 'lsof'), function fakeLsof() {
    process.exit(1);
  });
  const runId = `physical-usb-coordinator-integrated-${process.pid}-${++sequence}`;
  const artifacts = join(repository, '.artifacts');
  const lockRoot = join(artifacts, 'test-locks');
  const environment = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) =>
        !key.startsWith('NFV_') &&
        !key.startsWith('MAESTRO_') &&
        !['ADB_BIN', 'ADB_SERVER_SOCKET', 'ANDROID_SERIAL'].includes(key)
    )
  );
  Object.assign(environment, {
    PATH: `${bin}:${dirname(process.execPath)}:${process.env.PATH}`,
    ADB_BIN: join(bin, 'adb'),
    MAESTRO_BIN: join(bin, 'maestro'),
    NFV_E2E_TEST_MODE: '1',
    NFV_E2E_REQUIRE_FRESH_INSTALL: fault === 'none' ? '1' : '0',
    NFV_E2E_TOOLING_EDIT_FREEZE: '1',
    NFV_E2E_LOCK_ROOT: lockRoot,
    NFV_E2E_LSOF_BIN: join(bin, 'lsof'),
    NFV_E2E_NODE_BIN: process.execPath,
    NFV_E2E_SHASUM_BIN: '/usr/bin/shasum',
    NFV_E2E_WAIT_ATTEMPTS: '3',
    NFV_E2E_WAIT_INTERVAL_SECONDS: '0',
    NFV_E2E_EXPECTED_APP_APK_SHA256: digest(app),
    NFV_E2E_EXPECTED_UNICODE_HELPER_APK_SHA256: digest(helper),
    NFV_E2E_EXPECTED_CANDIDATE_TARBALL_SHA256: digest(candidate),
    NFV_INTEGRATED_REPOSITORY: repository,
    NFV_INTEGRATED_STATE: state,
    NFV_INTEGRATED_FIXTURES: JSON.stringify(fixtures),
    NFV_INTEGRATED_FAULT: fault,
    NFV_INTEGRATED_PNG:
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
  });
  return {
    temporary,
    repository,
    state,
    app,
    helper,
    candidate,
    environment,
    runId,
    lockRoot,
    inner: join(artifacts, `android-office-document-${serial}-${runId}`),
    outer: join(
      artifacts,
      `android-physical-usb-coordinator-${serial}-${runId}`
    ),
  };
}

function readEnvironment(path) {
  const rows = readFileSync(path, 'utf8').trim().split('\n');
  const result = {};
  for (const row of rows) {
    const separator = row.indexOf('=');
    assert.ok(separator > 0, `Malformed evidence field in ${path}: ${row}`);
    const key = row.slice(0, separator);
    assert.equal(
      Object.hasOwn(result, key),
      false,
      `Duplicate evidence field ${key} in ${path}`
    );
    result[key] = row.slice(separator + 1);
  }
  return result;
}

function filesUnder(root) {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const path = join(root, entry.name);
    assert.equal(
      entry.isSymbolicLink(),
      false,
      `Unexpected evidence symlink: ${path}`
    );
    return entry.isDirectory() ? filesUnder(path) : [path];
  });
}

function assertLedger(root, name = 'evidence-tree-sha256.txt') {
  const lines = readFileSync(join(root, name), 'utf8').trim().split('\n');
  const seen = new Set();
  for (const line of lines) {
    const match = /^([0-9a-f]{64})  (.+)$/u.exec(line);
    assert.ok(match, `Invalid ledger row: ${line}`);
    const path = match[2].replace(/^\.\//u, '');
    assert.equal(seen.has(path), false, `Duplicate ledger entry ${path}`);
    seen.add(path);
    assert.equal(digest(join(root, path)), match[1], `Ledger drift: ${path}`);
  }
  if (name === 'evidence-tree-sha256.txt') {
    assert.deepEqual(
      [...seen].sort(),
      filesUnder(root)
        .map((path) => relative(root, path))
        .filter((path) => path !== name)
        .sort()
    );
    for (const path of [root, ...filesUnder(root)]) {
      assert.equal(
        lstatSync(path).mode & 0o222,
        0,
        `Evidence not read-only: ${path}`
      );
    }
  }
  return lines;
}

function assertSourceProof(root, expected) {
  const environment = readEnvironment(join(root, 'result.env'));
  assert.equal(environment.TOOLING_SOURCE_RESULT, expected);
  const source = join(root, 'tooling-source');
  assert.equal(
    environment.TOOLING_SOURCE_CAPTURE_SHA256,
    digest(join(source, 'pre.json'))
  );
  const pre = JSON.parse(readFileSync(join(source, 'pre.json'), 'utf8'));
  const post = JSON.parse(readFileSync(join(source, 'post.json'), 'utf8'));
  assert.equal(post.result, expected);
  assert.ok(pre.files.length > 0);
  for (const entry of pre.files) {
    assert.equal(digest(join(source, 'source', entry.path)), entry.sha256);
  }
}

function assertCleanup(harness, result) {
  assert.equal(result.CLEANUP_RESULT, 'PASS');
  assert.equal(result.LOCK_RELEASE_RESULT, 'PASS');
  const cleanup = readEnvironment(join(harness.outer, 'cleanup.env'));
  assert.equal(cleanup.FINAL_ADB_TCP_PORT, '0');
  assert.equal(cleanup.SELECTED_FORWARD_ABSENT, 'true');
  assert.equal(cleanup.FORWARD_PORT_LISTENER_ABSENT, 'true');
  assert.equal(readFileSync(join(harness.state, 'tcp.txt'), 'utf8'), '0');
  assert.equal(
    readFileSync(join(harness.state, 'forward.txt'), 'utf8'),
    'none'
  );
  assert.deepEqual(readdirSync(harness.lockRoot), []);
}

function assertAttemptProof(matrix) {
  const environment = readEnvironment(join(matrix, 'attempt-evidence.env'));
  assert.equal(environment.ATTEMPT_EVIDENCE_RESULT, 'PASS');
  assert.equal(
    environment.ATTEMPT_EVIDENCE_SCOPE,
    'MAESTRO_ONLY_BOUNDED_SNAPSHOTS'
  );
  assert.equal(environment.ATTEMPT_EVIDENCE_FLOW_COUNT, '5');
  assert.equal(environment.ATTEMPT_EVIDENCE_ATTEMPT_COUNT, '5');
  assert.equal(environment.ATTEMPT_EVIDENCE_FILE_COUNT, '20');
  assert.equal(
    environment.ATTEMPT_EVIDENCE_SUMMARY_SHA256,
    digest(join(matrix, 'attempt-evidence.json'))
  );
  assert.equal(
    environment.ATTEMPT_EVIDENCE_MANIFEST_SHA256,
    digest(join(matrix, 'attempt-evidence-sha256.txt'))
  );
  const summary = JSON.parse(
    readFileSync(join(matrix, 'attempt-evidence.json'), 'utf8')
  );
  assert.equal(summary.scope, scope);
  assert.equal(summary.coverage, 'MAESTRO_ONLY_BOUNDED_SNAPSHOTS');
  assert.equal(summary.records.length, 5);
  assert.equal(
    new Set(summary.records.map(({ flowName }) => flowName)).size,
    5
  );
  assert.equal(summary.files.length, 20);
  assert.equal(
    summary.manifestSha256,
    environment.ATTEMPT_EVIDENCE_MANIFEST_SHA256
  );
  const manifest = assertLedger(matrix, 'attempt-evidence-sha256.txt');
  assert.equal(manifest.length, 20);
  assert.ok(
    summary.files.every(
      ({ path }) => !path.endsWith('.xml') && !path.endsWith('.png')
    )
  );
  for (const file of summary.files) {
    assert.equal(digest(join(matrix, file.path)), file.sha256);
    assert.equal(readFileSync(join(matrix, file.path)).length, file.bytes);
  }
  for (const record of summary.records) {
    assert.equal(record.attempt, 1);
    assert.equal(record.outcome, 'passed');
    let attemptNonce = null;
    for (const [key, phase] of [
      ['beforeRefresh', 'before-refresh'],
      ['beforeMaestro', 'before-maestro'],
      ['afterMaestro', 'after-maestro'],
    ]) {
      const snapshot = JSON.parse(
        readFileSync(join(matrix, record.snapshots[key]), 'utf8')
      );
      assert.equal(snapshot.phase, phase);
      assert.equal(snapshot.attempt, record.attempt);
      assert.equal(snapshot.schemaVersion, 4);
      assert.match(snapshot.attemptNonce, /^[a-f0-9]{32}$/u);
      if (attemptNonce === null) attemptNonce = snapshot.attemptNonce;
      else assert.equal(snapshot.attemptNonce, attemptNonce);
      assert.equal(snapshot.captureComplete, true);
      assert.equal(snapshot.clockCalibration.status, 'ok');
      assert.equal(
        snapshot.inputs.filter(({ kind }) => kind === 'device-clock').length,
        2
      );
      assert.equal(
        snapshot.inputs.filter(({ kind }) => kind === 'worker-log').length,
        1
      );
      assert.equal(snapshot.workerLog.status, 'ok');
      assert.equal(snapshot.workerLog.observation.observedMarkerCount, 0);
      assert.equal(snapshot.inputs[0].kind, 'device-clock');
      assert.equal(snapshot.inputs.at(-1).kind, 'device-clock');
      assert.equal(snapshot.coverage.completeAttemptWindow, false);
      if (phase === 'after-maestro')
        assert.equal(snapshot.maestro.exitStatus, 0);
    }
    const outcome = JSON.parse(
      readFileSync(join(matrix, record.outcomePath), 'utf8')
    );
    assert.equal(outcome.flowName, record.flowName);
    assert.equal(outcome.outcome, 'passed');
  }
}

function removeHarness(harness) {
  // Only this mkdtemp-owned synthetic repository is made writable and removed.
  const writable = (path) => {
    const metadata = lstatSync(path);
    if (metadata.isDirectory()) {
      chmodSync(path, 0o755);
      for (const name of readdirSync(path)) writable(join(path, name));
    } else {
      chmodSync(path, 0o644);
    }
  };
  writable(harness.temporary);
  rmSync(harness.temporary, { recursive: true });
}

for (const fault of [
  'none',
  'diagnostics-unavailable',
  'source-drift',
  'missing-readiness',
]) {
  test(
    `real Android coordinator/inner/matrix evidence integration: ${fault}`,
    { timeout: 150_000 },
    () => {
      let harness;
      try {
        harness = createHarness(fault);
        const execution = spawnSync(
          '/bin/bash',
          [
            join(
              harness.repository,
              'scripts/e2e/run-physical-android-office-documents-e2e.sh'
            ),
            serial,
            harness.app,
            harness.helper,
            harness.candidate,
            harness.runId,
            scope,
          ],
          {
            cwd: harness.repository,
            env: harness.environment,
            encoding: 'utf8',
            timeout: 120_000,
          }
        );
        const detail = `${execution.stdout}\n${execution.stderr}`;
        if (process.env.NFV_INTEGRATED_EVIDENCE_LOG_ROOT) {
          const logs = resolve(process.env.NFV_INTEGRATED_EVIDENCE_LOG_ROOT);
          mkdirSync(logs, { recursive: true });
          writeFileSync(join(logs, `${fault}.log`), detail);
          if (existsSync(join(harness.state, 'adb.jsonl'))) {
            copyFileSync(
              join(harness.state, 'adb.jsonl'),
              join(logs, `${fault}-adb.jsonl`)
            );
          }
          if (existsSync(join(harness.outer, 'inner-runner.log'))) {
            copyFileSync(
              join(harness.outer, 'inner-runner.log'),
              join(logs, `${fault}-inner.log`)
            );
          }
        }
        assert.equal(execution.error, undefined, detail);
        assert.equal(execution.signal, null, detail);
        assert.equal(execution.status === 0, fault === 'none', detail);
        const outer = readEnvironment(join(harness.outer, 'result.env'));
        const inner = readEnvironment(join(harness.inner, 'result.env'));
        assert.equal(
          outer.RESULT,
          fault === 'none' ? 'TEST_PASSED' : 'FAILED',
          detail
        );
        assert.equal(
          inner.RESULT,
          fault === 'none' ? 'PASSED' : 'FAILED_OR_INTERRUPTED',
          detail
        );
        assertCleanup(harness, outer);
        assertLedger(harness.outer);
        assertLedger(harness.inner);
        const archive = basename(harness.candidate);
        const expectedDigest = digest(harness.candidate);
        assert.equal(
          digest(join(harness.outer, 'inputs', archive)),
          expectedDigest
        );
        assert.equal(
          digest(join(harness.inner, 'npm', archive)),
          expectedDigest
        );
        assert.equal(inner.CANDIDATE_TARBALL_SHA256, expectedDigest);
        assertSourceProof(
          harness.outer,
          fault === 'source-drift' ? 'FAILED' : 'PASS'
        );
        assertSourceProof(
          harness.inner,
          fault === 'source-drift' ? 'FAILED' : 'PASS'
        );
        const invocations = readFileSync(
          join(harness.state, 'adb.jsonl'),
          'utf8'
        )
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line));
        assert.equal(
          invocations[0].outerSourceCaptured,
          true,
          'outer source must be captured before the first ADB invocation'
        );
        const installs = invocations.filter(
          ({ args }) => args[4] === 'install'
        );
        assert.equal(installs.length, 2);
        const fresh = fault === 'none';
        assert.equal(installs[0].args.includes('-R'), fresh);
        assert.equal(
          invocations.some(({ args }) => args.join(' ').includes('pm clear ')),
          !fresh
        );
        assert.equal(
          inner.EXAMPLE_INITIAL_STATE,
          fresh ? 'verified-fresh-install' : 'cleared'
        );
        assert.ok(
          installs.every(({ innerSourceCaptured }) => innerSourceCaptured),
          'inner source must be captured before installation'
        );
        if (fault === 'none' || fault === 'source-drift') {
          const matrix = join(harness.inner, 'maestro');
          const flow = readEnvironment(join(matrix, 'flow-evidence.env'));
          assert.equal(flow.FLOW_COUNT, '7');
          assert.equal(flow.FLOW_REPORT_COUNT, '7');
          assert.equal(flow.FLOW_SCREENSHOT_COUNT, '9');
          assert.equal(flow.FLOW_EVIDENCE_FILE_COUNT, '16');
          assert.equal(
            assertLedger(matrix, 'flow-evidence-sha256.txt').length,
            16
          );
          assert.equal(
            readdirSync(matrix).filter((name) => name.endsWith('.xml')).length,
            7
          );
          assert.equal(
            filesUnder(join(matrix, 'screenshots')).filter((path) =>
              path.endsWith('.png')
            ).length,
            9
          );
          const unicodeReports = readdirSync(matrix)
            .filter((name) => name.endsWith('.xml'))
            .filter((name) =>
              readFileSync(join(matrix, name), 'utf8').includes(
                'android.accessibility.UnicodePasswordInstrumentation'
              )
            );
          assert.equal(unicodeReports.length, 2);
          const property = (xml, name) => {
            const match = new RegExp(
              `<property name="${name}" value="([^"]*)"/>`,
              'u'
            ).exec(xml);
            assert.ok(match, `Missing sealed ${name}`);
            return JSON.parse(
              match[1]
                .replaceAll('&quot;', '"')
                .replaceAll('&lt;', '<')
                .replaceAll('&amp;', '&')
            );
          };
          for (const name of unicodeReports) {
            const reportName = name.slice(0, -4);
            const xml = readFileSync(join(matrix, name), 'utf8');
            const diagnosticsPath = join(
              matrix,
              `${reportName}-instrumentation.txt`
            );
            const diagnostics = readFileSync(diagnosticsPath, 'utf8');
            const accepted =
              parseAndroidUnicodeAccessibilityEvidence(diagnostics);
            assert.deepEqual(
              property(xml, 'viewport-readiness-v1'),
              accepted.viewportReadiness
            );
            const binding = property(xml, 'viewport-screenshot-binding-v1');
            assert.equal(binding.schemaVersion, 1);
            assert.equal(binding.remotePath, accepted.renderedScreenshot);
            assert.equal(
              binding.relativePath,
              `screenshots/${reportName}/${reportName}-rendered.png`
            );
            assert.equal(
              binding.sha256,
              digest(join(matrix, binding.relativePath))
            );
            const enclosingLedger = readFileSync(
              join(harness.inner, 'evidence-tree-sha256.txt'),
              'utf8'
            );
            assert.ok(
              enclosingLedger.includes(
                relative(harness.inner, diagnosticsPath)
              ),
              'successful raw diagnostics must survive in the enclosing sealed tree'
            );
            const flowLedger = readFileSync(
              join(matrix, 'flow-evidence-sha256.txt'),
              'utf8'
            );
            assert.ok(
              flowLedger.includes(name),
              'readiness JUnit must remain in the flow seal'
            );
            assert.ok(
              flowLedger.includes(binding.relativePath),
              'bound PNG must remain in the flow seal'
            );
            assert.ok(
              !flowLedger.includes('-instrumentation.txt'),
              'raw diagnostics must preserve the reports-plus-PNG count contract'
            );
          }
          assertAttemptProof(matrix);
          const maestro = readFileSync(
            join(harness.state, 'maestro.jsonl'),
            'utf8'
          )
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line));
          assert.equal(
            maestro.length,
            5,
            'Unicode instrumentation is outside the five Maestro attempts'
          );
        } else if (fault === 'missing-readiness') {
          const matrix = join(harness.inner, 'maestro');
          const maestro = readFileSync(
            join(harness.state, 'maestro.jsonl'),
            'utf8'
          )
            .trim()
            .split('\n');
          assert.equal(
            maestro.length,
            5,
            'functional Maestro flows complete before the strict Unicode readiness gate'
          );
          const diagnosticsFiles = readdirSync(matrix).filter((name) =>
            name.endsWith('-instrumentation.txt')
          );
          assert.equal(
            diagnosticsFiles.length,
            1,
            'failed current evidence is retained without retrying or bypassing readiness'
          );
          assert.throws(
            () =>
              parseAndroidUnicodeAccessibilityEvidence(
                readFileSync(join(matrix, diagnosticsFiles[0]), 'utf8')
              ),
            /missing readiness JSON/u
          );
          assert.equal(
            readdirSync(matrix).filter((name) => name.endsWith('.xml')).length,
            5,
            'missing readiness must not promote a passing Unicode JUnit'
          );
          assert.equal(
            existsSync(join(matrix, 'flow-evidence.env')),
            false,
            'missing readiness must prevent a completed canonical flow packet'
          );
          assert.equal(
            filesUnder(join(matrix, 'screenshots')).filter((name) =>
              name.endsWith('-rendered.png')
            ).length,
            0,
            'missing readiness must fail before preserving a canonical rendered PNG'
          );
        } else {
          assert.notEqual(inner.RESULT, 'PASSED');
          const maestro = readFileSync(
            join(harness.state, 'maestro.jsonl'),
            'utf8'
          )
            .trim()
            .split('\n');
          assert.equal(
            maestro.length,
            1,
            'incomplete diagnostics must stop before promotion or another flow'
          );
          const snapshots = filesUnder(join(harness.inner, 'maestro'))
            .filter((path) => path.endsWith('.json'))
            .map((path) => JSON.parse(readFileSync(path, 'utf8')))
            .filter((value) =>
              ['before-maestro', 'after-maestro'].includes(value.phase)
            );
          assert.equal(snapshots.length, 2);
          assert.ok(
            snapshots.every(({ captureComplete }) => captureComplete === false)
          );
          assert.equal(
            existsSync(join(harness.inner, 'maestro/flow-evidence.env')),
            false,
            'mandatory diagnostics failure must prevent a completed canonical flow packet'
          );
        }
      } catch (error) {
        if (process.env.NFV_INTEGRATED_EVIDENCE_LOG_ROOT) {
          const logs = resolve(process.env.NFV_INTEGRATED_EVIDENCE_LOG_ROOT);
          mkdirSync(logs, { recursive: true });
          writeFileSync(join(logs, `${fault}-error.log`), `${error.stack}\n`);
        }
        throw error;
      } finally {
        if (harness) removeHarness(harness);
      }
    }
  );
}
