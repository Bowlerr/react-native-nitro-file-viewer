import assert from 'node:assert/strict';
import {
  chmodSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const projectRoot = resolve(process.cwd());
const runner = join(projectRoot, 'scripts/e2e/run-office-document-e2e.sh');

function writeExecutable(path, contents) {
  writeFileSync(path, contents, 'utf8');
  chmodSync(path, 0o755);
}

function createHarness(release = '1.0.0-rc.1') {
  const temporaryRoot = mkdtempSync(join(tmpdir(), 'nfv-e2e-inputs-'));
  const binDirectory = join(temporaryRoot, 'bin');
  const apkPath = join(temporaryRoot, 'app-release.apk');
  const helperPath = join(temporaryRoot, 'exact-unicode-helper.apk');
  const adbPath = join(binDirectory, 'adb');
  const candidatePath = join(
    temporaryRoot,
    `react-native-nitro-file-viewer-${release}.tgz`
  );
  mkdirSync(binDirectory);
  writeFileSync(apkPath, 'synthetic release apk\n');
  writeFileSync(helperPath, 'candidate-specific unicode helper\n');
  writeFileSync(candidatePath, 'candidate tarball bytes\n');

  writeExecutable(
    join(binDirectory, 'apkanalyzer'),
    String.raw`#!/usr/bin/env node
const args = process.argv.slice(2);
if (args[0] === 'manifest' && args[1] === 'debuggable') {
  process.stdout.write('false\n');
} else if (args[0] === 'manifest' && args[1] === 'application-id') {
  process.stdout.write('nitrofileviewer.example\n');
} else if (args[0] === 'manifest' && args[1] === 'print') {
  process.stdout.write('<application android:allowBackup="' + process.env.NFV_TEST_BACKUP + '" />\n');
} else if (args[0] === 'manifest' && args[1] === 'permissions') {
  process.stdout.write('android.permission.VIBRATE\n');
} else if (args[0] === 'dex' && args[1] === 'packages') {
  for (const name of ['LibreOfficeNative', 'LibreOfficeNativeException', 'PdfiumNative']) {
    process.stdout.write('C x com.margelo.nitro.nitrofileviewer.' + name + '\n');
  }
} else {
  process.exit(2);
}
`
  );
  writeExecutable(
    join(binDirectory, 'unzip'),
    String.raw`#!/usr/bin/env node
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const args = process.argv.slice(2);
const fixtureNames = [
  'document.doc',
  'document.docx',
  'document-password.doc',
  'document-password.docx',
  'document-unicode-password.doc',
  'document-unicode-password.docx',
];
if (args[0] === '-Z1') {
  for (const name of fixtureNames) process.stdout.write('assets/' + name + '\n');
  process.stdout.write('assets/nitro-file-viewer/engine-metadata.env\n');
  process.stdout.write('assets/program/bootstraprc\n');
  process.stdout.write('lib/arm64-v8a/liblo-native-code.so\n');
} else if (args[0] === '-p') {
  const entry = args[2];
  if (entry.startsWith('assets/') && fixtureNames.includes(entry.slice(7))) {
    process.stdout.write(readFileSync(join(process.env.NFV_TEST_PROJECT_ROOT, 'fixtures/office', entry.slice(7))));
  } else if (entry === 'assets/nitro-file-viewer/engine-metadata.env') {
    process.stdout.write(readFileSync(join(process.env.NFV_TEST_PROJECT_ROOT, 'third_party/libreoffice/revision.env')));
  } else {
    process.exit(2);
  }
} else {
  process.exit(2);
}
`
  );
  writeExecutable(
    adbPath,
    String.raw`#!/usr/bin/env node
const args = process.argv.slice(2);
const bridge = process.env.NFV_E2E_NORMAL_ADB_BRIDGE === '1';
const endpoint = bridge ? 'localhost:56001' : 'physical-test-device';
if (bridge && (process.env.ADB_USB !== '0' || process.env.ADB_EMU !== '0')) {
  process.stderr.write('bridge discovery isolation missing\n');
  process.exit(98);
}
if (args.slice(0, 4).join(' ') !== '-P 5041 -s ' + endpoint) {
  process.stderr.write('isolated ADB prefix missing\n');
  process.exit(97);
}
const command = args.slice(4);
if (command[0] === 'get-state') process.stdout.write('device\n');
else if (command[0] === 'get-serialno') process.stdout.write(endpoint + '\n');
else if (command[0] === 'shell' && command[1] === 'getprop') {
  const property = command[2];
  const values = {
    'ro.product.cpu.abilist': 'arm64-v8a,armeabi-v7a',
    'ro.kernel.qemu': '0',
    'ro.serialno': 'physical-test-device',
    'ro.boot.serialno': 'physical-test-device',
    'ro.product.manufacturer': 'Synthetic',
    'ro.product.model': 'Device-free harness',
    'ro.build.version.sdk': '36',
    'ro.build.fingerprint': 'synthetic/fingerprint',
  };
  process.stdout.write((values[property] || '') + '\n');
} else if (command.join(' ') === 'shell pm list packages -u --user 0 nitrofileviewer.example') {
  process.stdout.write('package:nitrofileviewer.example\n');
} else if (command[0] === 'install') {
  process.stderr.write('synthetic install refusal\n');
  process.exit(42);
} else if (
  command[0] === 'shell' &&
  command[1] === 'cmd' &&
  command[2] === 'activity' &&
  command[3] === 'get-current-user'
) {
  process.stdout.write('0\n');
} else {
  process.exit(2);
}
`
  );

  return {
    apkPath,
    candidatePath,
    helperPath,
    temporaryRoot,
    env: Object.assign({}, process.env, {
      ADB_BIN: adbPath,
      ADB_SERVER_SOCKET: 'tcp:127.0.0.1:5041',
      NFV_ADB_SERVER_PORT: '5041',
      NFV_E2E_EXPECTED_PHYSICAL_SERIAL: 'physical-test-device',
      NFV_E2E_TOOLING_EDIT_FREEZE: '1',
      NFV_MAESTRO_ANDROID_ENDPOINT: 'localhost:56001',
      NFV_MAESTRO_PRESTARTED_DRIVER: '1',
      NFV_TEST_PROJECT_ROOT: projectRoot,
      PATH: `${binDirectory}:${process.env.PATH}`,
    }),
  };
}

function run(harness, environment = {}, scope = 'android-office-documents') {
  return spawnSync(
    'bash',
    [runner, 'physical-test-device', harness.apkPath, 'physical', scope],
    {
      cwd: projectRoot,
      encoding: 'utf8',
      env: Object.assign({}, harness.env, environment),
    }
  );
}

test('requires and verifies a stable physical-device serial', () => {
  const harness = createHarness();
  try {
    const missing = run(harness, {
      NFV_E2E_EXPECTED_PHYSICAL_SERIAL: '',
    });
    assert.equal(missing.status, 64, `${missing.stdout}\n${missing.stderr}`);
    assert.match(missing.stderr, /EXPECTED_PHYSICAL_SERIAL is required/u);

    const wrong = run(harness, {
      NFV_E2E_EXPECTED_PHYSICAL_SERIAL: 'different-device',
      NFV_E2E_UNICODE_INPUT_APK: harness.helperPath,
    });
    assert.equal(wrong.status, 69, `${wrong.stdout}\n${wrong.stderr}`);
    assert.match(wrong.stderr, /was not verified as physical/u);
  } finally {
    rmSync(harness.temporaryRoot, { force: true, recursive: true });
  }
});

test('does not require a device serial for a static-only physical preflight', () => {
  const harness = createHarness();
  try {
    const result = run(harness, {
      ADB_BIN: '',
      ADB_SERVER_SOCKET: '',
      NFV_ADB_SERVER_PORT: '',
      NFV_E2E_EXPECTED_PHYSICAL_SERIAL: '',
      NFV_E2E_STATIC_ONLY: '1',
      NFV_MAESTRO_ANDROID_ENDPOINT: '',
      NFV_MAESTRO_PRESTARTED_DRIVER: '0',
      NFV_E2E_UNICODE_INPUT_APK: harness.helperPath,
    });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    assert.match(result.stdout, /passed static fixture/u);
  } finally {
    rmSync(harness.temporaryRoot, { force: true, recursive: true });
  }
});

test('requires the absolute executable isolated ADB contract', () => {
  const harness = createHarness();
  const nonExecutableAdb = join(harness.temporaryRoot, 'non-executable-adb');
  writeFileSync(nonExecutableAdb, '#!/bin/sh\nexit 0\n');
  try {
    for (const adbBin of [
      '',
      'relative-adb',
      join(harness.temporaryRoot, 'missing-adb'),
      nonExecutableAdb,
    ]) {
      const result = run(harness, { ADB_BIN: adbBin });
      assert.equal(result.status, 69, `${result.stdout}\n${result.stderr}`);
      assert.match(result.stderr, /ADB_BIN must be an absolute executable/u);
    }

    for (const serverPort of ['', '5037', '05041', 'not-a-port']) {
      const result = run(harness, { NFV_ADB_SERVER_PORT: serverPort });
      assert.equal(result.status, 64, `${result.stdout}\n${result.stderr}`);
      assert.match(result.stderr, /NFV_ADB_SERVER_PORT must be 5041/u);
    }

    for (const serverSocket of ['', 'tcp:127.0.0.1:5037', 'tcp:0.0.0.0:5041']) {
      const result = run(harness, { ADB_SERVER_SOCKET: serverSocket });
      assert.equal(result.status, 64, `${result.stdout}\n${result.stderr}`);
      assert.match(
        result.stderr,
        /ADB_SERVER_SOCKET must be tcp:127[.]0[.]0[.]1:5041/u
      );
    }
  } finally {
    rmSync(harness.temporaryRoot, { force: true, recursive: true });
  }
});

test('pins the physical Maestro endpoint', () => {
  const harness = createHarness();
  try {
    const wrongEndpoint = run(harness, {
      NFV_MAESTRO_ANDROID_ENDPOINT: 'localhost:56002',
    });
    assert.equal(
      wrongEndpoint.status,
      64,
      `${wrongEndpoint.stdout}\n${wrongEndpoint.stderr}`
    );
    assert.match(wrongEndpoint.stderr, /must be localhost:56001/u);
  } finally {
    rmSync(harness.temporaryRoot, { force: true, recursive: true });
  }
});

test('requires an exact candidate tarball for the full release matrix', () => {
  const harness = createHarness();
  try {
    const result = run(
      harness,
      { NFV_E2E_UNICODE_INPUT_APK: harness.helperPath },
      'android-release-all'
    );
    assert.equal(result.status, 66, `${result.stdout}\n${result.stderr}`);
    assert.match(result.stderr, /CANDIDATE_TARBALL is required/u);
  } finally {
    rmSync(harness.temporaryRoot, { force: true, recursive: true });
  }
});

test('rejects unsafe or missing explicit Unicode helper APKs', () => {
  const harness = createHarness();
  try {
    for (const helperPath of [
      'relative-helper.apk',
      join(harness.temporaryRoot, 'missing-helper.apk'),
    ]) {
      const result = run(harness, { NFV_E2E_UNICODE_INPUT_APK: helperPath });
      assert.equal(result.status, 66, `${result.stdout}\n${result.stderr}`);
      assert.match(
        result.stderr,
        /Unicode-password E2E helper APK is unavailable/u
      );
    }
  } finally {
    rmSync(harness.temporaryRoot, { force: true, recursive: true });
  }
});

test('rejects unsafe or missing candidate tarballs', () => {
  const harness = createHarness();
  try {
    const unsupported = join(
      harness.temporaryRoot,
      'react-native-nitro-file-viewer-1.0.2.tgz'
    );
    const link = join(
      harness.temporaryRoot,
      'react-native-nitro-file-viewer-1.0.1.tgz'
    );
    writeFileSync(unsupported, 'other candidate\n');
    symlinkSync(harness.candidatePath, link);
    for (const candidatePath of [
      unsupported,
      link,
      'react-native-nitro-file-viewer-1.0.1.tgz',
      'react-native-nitro-file-viewer-1.0.0-rc.1.tgz',
      join(
        harness.temporaryRoot,
        'missing',
        'react-native-nitro-file-viewer-1.0.0-rc.1.tgz'
      ),
    ]) {
      const result = run(harness, {
        NFV_E2E_CANDIDATE_TARBALL: candidatePath,
        NFV_E2E_UNICODE_INPUT_APK: harness.helperPath,
      });
      assert.equal(result.status, 66, `${result.stdout}\n${result.stderr}`);
      assert.match(
        result.stderr,
        /candidate tarball is unavailable or unsafe/u
      );
    }
  } finally {
    rmSync(harness.temporaryRoot, { force: true, recursive: true });
  }
});

test('fresh install refuses backups and retained package records before installation', () => {
  for (const backup of ['true', 'false']) {
    const harness = createHarness('1.0.1');
    const runId = `fresh-inputs-${process.pid}-${backup}`;
    const evidenceRoot = join(
      projectRoot,
      '.artifacts',
      `android-office-document-physical-test-device-${runId}`
    );
    try {
      const result = run(harness, {
        NFV_E2E_REQUIRE_FRESH_INSTALL: '1',
        NFV_TEST_BACKUP: backup,
        NFV_E2E_CANDIDATE_TARBALL: harness.candidatePath,
        NFV_E2E_RUN_ID: runId,
        NFV_E2E_UNICODE_INPUT_APK: harness.helperPath,
      });
      assert.equal(result.status, 65, result.stderr);
      assert.match(
        result.stderr,
        backup === 'true' ? /backups disabled/u : /no retained package data/u
      );
    } finally {
      rmSync(evidenceRoot, { force: true, recursive: true });
      rmSync(harness.temporaryRoot, { force: true, recursive: true });
    }
  }
});

test('standalone bridge runner disables discovery before its first ADB call', () => {
  const harness = createHarness();
  const runId = `device-free-bridge-inputs-${String(process.pid)}`;
  const evidenceRoot = join(
    projectRoot,
    '.artifacts',
    `android-office-document-physical-test-device-${runId}`
  );
  try {
    const result = run(harness, {
      ADB_USB: '1',
      ADB_EMU: '1',
      NFV_E2E_NORMAL_ADB_BRIDGE: '1',
      NFV_E2E_BRIDGE_DEVICE_ID: 'localhost:56001',
      NFV_E2E_CANDIDATE_TARBALL: harness.candidatePath,
      NFV_E2E_RUN_ID: runId,
      NFV_E2E_UNICODE_INPUT_APK: harness.helperPath,
    });
    // Reach the intentional fake install refusal, not a transport/identity error.
    assert.equal(result.status, 42, `${result.stdout}\n${result.stderr}`);
    assert.match(result.stderr, /synthetic install refusal/u);
    assert.match(
      readFileSync(join(evidenceRoot, 'adb-transport.env'), 'utf8'),
      /^NORMAL_OWNER_BRIDGE=1$/mu
    );
  } finally {
    rmSync(evidenceRoot, { force: true, recursive: true });
    rmSync(harness.temporaryRoot, { force: true, recursive: true });
  }
});

test('uses the exact helper and preserves the candidate in incomplete evidence', () => {
  const harness = createHarness('1.0.1');
  const runId = `device-free-e2e-inputs-${String(process.pid)}`;
  const evidenceRoot = join(
    projectRoot,
    '.artifacts',
    `android-office-document-physical-test-device-${runId}`
  );
  try {
    const result = run(harness, {
      NFV_E2E_CANDIDATE_TARBALL: harness.candidatePath,
      NFV_E2E_RUN_ID: runId,
      NFV_E2E_UNICODE_INPUT_APK: harness.helperPath,
    });
    assert.equal(result.status, 42, `${result.stdout}\n${result.stderr}`);

    const resultEnvironment = readFileSync(
      join(evidenceRoot, 'result.env'),
      'utf8'
    );
    const transportEnvironment = readFileSync(
      join(evidenceRoot, 'adb-transport.env'),
      'utf8'
    );
    const helperHash = spawnSync('shasum', ['-a', '256', harness.helperPath], {
      encoding: 'utf8',
    }).stdout.split(/\s/u)[0];
    const candidateHash = spawnSync(
      'shasum',
      ['-a', '256', harness.candidatePath],
      { encoding: 'utf8' }
    ).stdout.split(/\s/u)[0];

    assert.match(
      resultEnvironment,
      new RegExp(`^UNICODE_HELPER_APK_SHA256=${helperHash}$`, 'mu')
    );
    assert.match(
      resultEnvironment,
      new RegExp(`^CANDIDATE_TARBALL_SHA256=${candidateHash}$`, 'mu')
    );
    assert.match(resultEnvironment, /^INITIAL_STATE=INCOMPLETE$/mu);
    assert.match(resultEnvironment, /^RESULT=FAILED_OR_INTERRUPTED$/mu);
    assert.match(resultEnvironment, /^TOOLING_SOURCE_RESULT=PASS$/mu);
    assert.match(
      resultEnvironment,
      /^TOOLING_SOURCE_CAPTURE_SHA256=[0-9a-f]{64}$/mu
    );
    assert.match(
      resultEnvironment,
      /^TOOLING_SOURCE_PRE_SHA256=[0-9a-f]{64}$/mu
    );
    assert.match(
      resultEnvironment,
      /^TOOLING_SOURCE_POST_SHA256=[0-9a-f]{64}$/mu
    );
    const toolingPost = JSON.parse(
      readFileSync(join(evidenceRoot, 'tooling-source/post.json'), 'utf8')
    );
    assert.equal(toolingPost.result, 'PASS');
    assert.ok(
      toolingPost.files.some(
        ({ path }) => path === 'scripts/e2e/run-maestro-matrix.mjs'
      )
    );
    assert.ok(
      toolingPost.files.some(
        ({ path }) => path === '.maestro/subflows/open-local-document.yaml'
      )
    );
    assert.doesNotMatch(resultEnvironment, /^RESULT=PASSED$/mu);
    assert.match(transportEnvironment, /^ADB_SERVER_PORT=5041$/mu);
    assert.match(
      transportEnvironment,
      /^ADB_SERVER_SOCKET=tcp:127[.]0[.]0[.]1:5041$/mu
    );
    assert.match(
      transportEnvironment,
      /^MAESTRO_ANDROID_ENDPOINT=localhost:56001$/mu
    );
    assert.match(transportEnvironment, /^MAESTRO_PRESTARTED_DRIVER=1$/mu);
    assert.match(transportEnvironment, /^ADB_BIN_SHA256=[0-9a-f]{64}$/mu);
    const ledgerReplay = spawnSync(
      '/usr/bin/shasum',
      ['-a', '256', '-c', 'evidence-tree-sha256.txt'],
      { cwd: evidenceRoot, encoding: 'utf8' }
    );
    assert.equal(
      ledgerReplay.status,
      0,
      `${ledgerReplay.stdout}\n${ledgerReplay.stderr}`
    );
    assert.equal(
      readFileSync(
        join(evidenceRoot, 'npm', basename(harness.candidatePath))
      ).toString(),
      readFileSync(harness.candidatePath).toString()
    );
  } finally {
    rmSync(evidenceRoot, { force: true, recursive: true });
    rmSync(harness.temporaryRoot, { force: true, recursive: true });
  }
});
