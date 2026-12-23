import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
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
import { join, resolve } from 'node:path';
import test from 'node:test';

const projectRoot = resolve(process.cwd());
const coordinator = join(
  projectRoot,
  'scripts/e2e/run-physical-android-office-documents-e2e.sh'
);
const sealer = join(projectRoot, 'scripts/e2e/seal-evidence-tree.mjs');
const serial = 'physical-test-device';
const testAppSha256 =
  'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const testHelperSha256 =
  'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const currentCandidateSha256 =
  'd028d1216794ac8b99716a9acb7f85698059a2e989a0d17fa6164982faa0b22e';
let harnessSequence = 0;

function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function writeExecutable(file, contents) {
  writeFileSync(file, contents, 'utf8');
  chmodSync(file, 0o755);
}

test('supports a fail-closed full release scope without changing the focused default', () => {
  const source = readFileSync(coordinator, 'utf8');
  assert.match(source, /maestro_scope=\$\{6:-android-office-documents\}/u);
  assert.match(
    source,
    /android-release-all\)\s*expected_flow_count=55[\s\S]*expected_flow_report_count=55[\s\S]*expected_flow_screenshot_count=32[\s\S]*expected_flow_evidence_file_count=87/u
  );
  assert.match(source, /physical "\$maestro_scope"/u);
  assert.match(source, /local flow_manifest_sha256=''/u);
  assert.match(
    source,
    /shell cmd statusbar collapse[\s\S]*shell sleep 2[\s\S]*shell input keyevent KEYCODE_HOME/u
  );
  assert.doesNotMatch(
    source,
    /<<</u,
    'the coordinator must not spill read-only checks into the host temp volume'
  );
  assert.match(
    source,
    /if \[\[ "\$test_mode" == 1 \]\]; then[\s\S]*?run_inputs_policy=PRIVATE_TEST_FILE_COPIES[\s\S]*?\/bin\/cp "\$source_app_apk"[\s\S]*?else[\s\S]*?run_inputs_policy=PRIVATE_APFS_COW_SNAPSHOTS[\s\S]*?\/bin\/cp -c "\$source_app_apk"/u
  );
  assert.match(source, /"RUN_INPUTS=\$run_inputs_policy"/u);

  const rejected = spawnSync(
    '/bin/bash',
    [
      coordinator,
      serial,
      '/missing-app.apk',
      '/missing-helper.apk',
      '/missing-candidate.tgz',
      'physical-usb-coordinator-invalid-scope',
      'android-office-unknown',
    ],
    { cwd: projectRoot, encoding: 'utf8' }
  );
  assert.equal(rejected.status, 64, rejected.stderr);
  assert.match(rejected.stderr, /scope must be/u);
});

function createHarness(options = {}) {
  harnessSequence += 1;
  const temporaryRoot = mkdtempSync(join(tmpdir(), 'nfv-physical-usb-'));
  const binRoot = join(temporaryRoot, 'bin');
  const appApk = join(temporaryRoot, 'app-release.apk');
  const helperApk = join(temporaryRoot, 'unicode-password-e2e-release.apk');
  const candidateTarball = join(
    temporaryRoot,
    'react-native-nitro-file-viewer-1.0.0-rc.1.tgz'
  );
  const adbBin = join(binRoot, 'adb');
  const lsofBin = join(binRoot, 'lsof');
  const maestroBin = join(binRoot, 'maestro');
  const shasumBin = join(binRoot, 'shasum');
  const innerRunner = join(binRoot, 'inner-runner');
  const proofHelper = join(binRoot, 'write-synthetic-proof.mjs');
  const adbLog = join(temporaryRoot, 'adb.log');
  const tcpState = join(temporaryRoot, 'tcp-state.txt');
  const forwardState = join(temporaryRoot, 'forward-state.txt');
  const bridgeState = join(temporaryRoot, 'bridge-state.txt');
  const baselineReconnect = join(temporaryRoot, 'baseline-reconnect.txt');
  const usbCount = join(temporaryRoot, 'usb-count.txt');
  const usbProbeCount = join(temporaryRoot, 'usb-probe-count.txt');
  const innerLifecycle = join(temporaryRoot, 'inner-lifecycle.txt');
  const cleanupViolation = join(temporaryRoot, 'cleanup-violation.txt');
  const runId = `physical-usb-coordinator-${process.pid}-${harnessSequence}`;
  const lockRoot = join(
    projectRoot,
    '.artifacts',
    `physical-usb-coordinator-locks-${process.pid}-${harnessSequence}`
  );
  const innerEvidence = join(
    projectRoot,
    '.artifacts',
    `android-office-document-${serial}-${runId}`
  );
  const outerEvidence = join(
    projectRoot,
    '.artifacts',
    `android-physical-usb-coordinator-${serial}-${runId}`
  );

  mkdirSync(binRoot);
  writeFileSync(appApk, 'synthetic exact app apk\n');
  writeFileSync(helperApk, 'synthetic exact helper apk\n');
  writeFileSync(candidateTarball, 'synthetic exact candidate\n');
  writeFileSync(tcpState, options.initialTcpPort ?? '0');
  writeFileSync(forwardState, options.forwardState ?? 'none');
  writeFileSync(bridgeState, 'disconnected');
  writeFileSync(baselineReconnect, 'none');
  writeFileSync(usbCount, '0');
  writeFileSync(usbProbeCount, '0');

  writeExecutable(
    adbBin,
    String.raw`#!/usr/bin/env node
const { appendFileSync, existsSync, readFileSync, writeFileSync } = require('node:fs');
const args = process.argv.slice(2);
appendFileSync(process.env.NFV_FAKE_ADB_LOG, args.join(' ') + '\n');
const normalOwnerBridge = process.env.NFV_E2E_NORMAL_ADB_BRIDGE === '1';
const isNormalOwner = args[0] === '-P' && args[1] === '5037';
if (normalOwnerBridge && process.env.NFV_FAKE_REQUIRE_BRIDGE_DISCOVERY_ISOLATION === '1') {
  const discoveryDisabled = process.env.ADB_USB === '0' && process.env.ADB_EMU === '0';
  if (isNormalOwner ? process.env.ADB_USB === '0' : !discoveryDisabled) {
    process.stderr.write('bridge USB ownership isolation violated\n');
    process.exit(98);
  }
}
if (args[0] !== '-P' || (args[1] !== '5041' && !(normalOwnerBridge && isNormalOwner))) {
  process.stderr.write('isolated ADB port missing\n');
  process.exit(97);
}
const rest = args.slice(2);
const serial = process.env.NFV_FAKE_SERIAL;
const selectedSerial = normalOwnerBridge && !isNormalOwner ? 'localhost:56001' : serial;
const tcpState = process.env.NFV_FAKE_TCP_STATE;
const forwardState = process.env.NFV_FAKE_FORWARD_STATE;
const bridgeState = process.env.NFV_FAKE_BRIDGE_STATE;
const baselineReconnectPath = process.env.NFV_FAKE_BASELINE_RECONNECT;
const usbCountPath = process.env.NFV_FAKE_USB_COUNT;
const usbProbeCountPath = process.env.NFV_FAKE_USB_PROBE_COUNT;
if (rest[0] === 'start-server' || rest[0] === 'kill-server') process.exit(0);
if (rest[0] === 'reconnect' && rest[1] === 'device') {
  writeFileSync(baselineReconnectPath, 'done');
  process.stdout.write('reconnecting USB\n');
  process.exit(0);
}
if (normalOwnerBridge && !isNormalOwner && rest[0] === 'connect' && rest[1] === 'localhost:56001') {
  writeFileSync(bridgeState, 'connected');
  process.stdout.write('connected to localhost:56001\n');
  process.exit(0);
}
if (normalOwnerBridge && !isNormalOwner && rest[0] === 'disconnect' && rest[1] === 'localhost:56001') {
  writeFileSync(bridgeState, 'disconnected');
  process.stdout.write('disconnected localhost:56001\n');
  process.exit(0);
}
if (rest[0] === 'forward' && rest[1] === '--list') {
  const state = readFileSync(forwardState, 'utf8').trim();
  if (state === 'selected') process.stdout.write(serial + ' tcp:56001 tcp:5555\n');
  if (state === 'conflict') process.stdout.write('other-device tcp:56001 tcp:5555\n');
  process.exit(0);
}
if (rest[0] !== '-s' || rest[1] !== selectedSerial) {
  process.stderr.write('unexpected or non-selected device\n');
  process.exit(96);
}
const command = rest.slice(2);
if (normalOwnerBridge && !isNormalOwner && readFileSync(bridgeState, 'utf8').trim() !== 'connected') {
  process.stderr.write('bridge endpoint is not connected\n');
  process.exit(95);
}
const cleanupCommand =
  command[0] === 'usb' ||
  (command[0] === 'forward' && command[1] === '--remove') ||
  (command[0] === 'shell' && command[1] === 'am' && command[2] === 'force-stop');
if (
  cleanupCommand &&
  existsSync(process.env.NFV_FAKE_INNER_LIFECYCLE) &&
  readFileSync(process.env.NFV_FAKE_INNER_LIFECYCLE, 'utf8').trim() === 'running'
) {
  appendFileSync(process.env.NFV_FAKE_CLEANUP_VIOLATION, command.join(' ') + '\n');
  process.exit(94);
}
if (command[0] === 'get-state') {
  if (
    process.env.NFV_FAKE_BASELINE_USB_STUCK === '1' &&
    readFileSync(tcpState, 'utf8').trim() === '0' &&
    Number.parseInt(readFileSync(usbCountPath, 'utf8'), 10) > 0 &&
    readFileSync(baselineReconnectPath, 'utf8').trim() !== 'done'
  ) {
    process.exit(1);
  }
  if (
    normalOwnerBridge &&
    isNormalOwner &&
    process.env.NFV_FAKE_NORMAL_OWNER_TRANSIENT_USB === '1' &&
    readFileSync(tcpState, 'utf8').trim() === '5555'
  ) {
    const probe = Number.parseInt(readFileSync(usbProbeCountPath, 'utf8'), 10) + 1;
    writeFileSync(usbProbeCountPath, String(probe));
    if (probe <= 2) process.exit(1);
  }
  if (
    process.env.NFV_FAKE_TRANSIENT_USB === '1' &&
    Number.parseInt(readFileSync(usbCountPath, 'utf8'), 10) > 0
  ) {
    const probe = Number.parseInt(readFileSync(usbProbeCountPath, 'utf8'), 10) + 1;
    writeFileSync(usbProbeCountPath, String(probe));
    if (probe === 2) process.exit(1);
  }
  process.stdout.write('device\n');
}
else if (command[0] === 'get-serialno') {
  if (
    process.env.NFV_FAKE_TRANSIENT_USB === '1' &&
    readFileSync(usbProbeCountPath, 'utf8').trim() === '2'
  ) process.exit(1);
  process.stdout.write(selectedSerial + '\n');
}
else if (command[0] === 'shell' && command[1] === 'getprop') {
  const property = command[2];
  const values = {
    'ro.serialno': serial,
    'ro.boot.serialno': process.env.NFV_FAKE_BOOT_SERIAL || serial,
    'ro.kernel.qemu': process.env.NFV_FAKE_QEMU || '0',
    'ro.product.cpu.abilist': 'arm64-v8a,armeabi-v7a',
    'ro.product.manufacturer': 'Synthetic',
    'ro.product.model': 'Device-free Pixel',
    'ro.build.version.sdk': '36',
    'ro.build.fingerprint': 'synthetic/device/release-keys',
    'service.adb.tcp.port': readFileSync(tcpState, 'utf8').trim(),
  };
  process.stdout.write((values[property] ?? '') + '\n');
} else if (command[0] === 'shell' && command[1] === 'dumpsys') {
  if (command[2] === 'power') {
    const paddingBytes = Number.parseInt(process.env.NFV_FAKE_POWER_PADDING_BYTES || '0', 10);
    process.stdout.write(
      'mWakefulness=' + (process.env.NFV_FAKE_AWAKE || 'Awake') + '\n' +
      'x'.repeat(paddingBytes) + '\n'
    );
  }
  else if (command[2] === 'window' && command[3] === 'policy') {
    const locked = process.env.NFV_FAKE_LOCKED === '1';
    const value = process.env.NFV_FAKE_NUMERIC_LOCK === '1' ? (locked ? '1' : '0') : (locked ? 'true' : 'false');
    if (process.env.NFV_FAKE_TRUST_ONLY !== '1') {
      process.stdout.write('mShowingLockscreen=' + value + '\n');
    }
  } else if (command[2] === 'trust') {
    const locked = process.env.NFV_FAKE_LOCKED === '1';
    const value = process.env.NFV_FAKE_NUMERIC_LOCK === '1' ? (locked ? '1' : '0') : (locked ? 'true' : 'false');
    process.stdout.write((process.env.NFV_FAKE_TRUST_LINE ?? 'deviceLocked=' + value) + '\n');
  } else process.exit(95);
} else if (
  command[0] === 'shell' &&
  command[1] === 'cmd' &&
  command[2] === 'activity' &&
  command[3] === 'get-current-user'
) {
  process.stdout.write((process.env.NFV_FAKE_ACTIVE_USER || '0') + '\n');
} else if (
  command.slice(0, 6).join(' ') === 'shell pm list packages --user 0'
) {
  const packageName = command[6];
  if (packageName !== process.env.NFV_FAKE_MISSING_DRIVER) {
    process.stdout.write('package:' + packageName + '\n');
  }
} else if (
  command.slice(0, 4).join(' ') === 'shell cmd statusbar collapse'
) {
  process.exit(0);
} else if (
  command.slice(0, 2).join(' ') === 'shell sleep' &&
  command[2] === '2'
) {
  process.exit(0);
} else if (
  command.slice(0, 3).join(' ') === 'shell input keyevent' &&
  command[3] === 'KEYCODE_HOME'
) {
  process.exit(0);
} else if (command[0] === 'tcpip' && command[1] === '5555') {
  writeFileSync(tcpState, '5555');
  process.stdout.write('restarting in TCP mode port: 5555\n');
} else if (command[0] === 'usb') {
  const nextCount = Number.parseInt(readFileSync(usbCountPath, 'utf8'), 10) + 1;
  writeFileSync(usbCountPath, String(nextCount));
  if (String(nextCount) === process.env.NFV_FAKE_USB_FAIL_ON) {
    process.stderr.write('synthetic USB restoration failure\n');
    process.exit(41);
  }
  writeFileSync(tcpState, '0');
  writeFileSync(usbProbeCountPath, '0');
  process.stdout.write('restarting in USB mode\n');
} else if (
  command[0] === 'forward' &&
  command[1] === '--no-rebind' &&
  command[2] === 'tcp:56001' &&
  command[3] === 'tcp:5555'
) {
  writeFileSync(forwardState, 'selected');
} else if (
  command[0] === 'forward' &&
  command[1] === '--remove' &&
  command[2] === 'tcp:56001'
) {
  writeFileSync(forwardState, 'none');
} else if (
  command[0] === 'shell' &&
  command[1] === 'am' &&
  command[2] === 'force-stop'
) {
  process.exit(0);
} else {
  process.stderr.write('unexpected fake ADB command: ' + command.join(' ') + '\n');
  process.exit(95);
}
`
  );

  writeExecutable(
    lsofBin,
    String.raw`#!/usr/bin/env node
if (process.env.NFV_FAKE_LSOF_BUSY === '1') {
  process.stdout.write('synthetic-listener\n');
  process.exit(0);
}
process.exit(1);
`
  );
  writeExecutable(maestroBin, '#!/bin/sh\nexit 99\n');
  writeExecutable(
    proofHelper,
    `#!/usr/bin/env node
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { captureToolingSource, verifyToolingSource } from ${JSON.stringify(join(projectRoot, 'scripts/e2e/capture-office-tooling-source.mjs'))};
import { writeAndroidAttemptEvidence } from ${JSON.stringify(join(projectRoot, 'scripts/e2e/android-attempt-evidence.mjs'))};
const root = process.argv[2];
const scope = 'android-office-documents';
const captured = captureToolingSource(${JSON.stringify(projectRoot)}, root, scope, { editFreezeConfirmed: true });
appendFileSync(join(root, 'result.env'), 'TOOLING_SOURCE_CAPTURE_SHA256=' + captured.preSha256 + '\\n');
appendFileSync(join(root, 'result.env'), verifyToolingSource(${JSON.stringify(projectRoot)}, root, captured.preSha256).summary);
const names = ['open-document.doc', 'open-document.docx', 'password-document-password.doc', 'password-document-password.docx', 'fixture-source-integrity'];
const records = names.map((flowName) => {
  const prefix = 'debug/' + flowName + '/attempt-1-synthetic';
  mkdirSync(join(root, 'maestro', prefix), { recursive: true });
  const snapshots = {};
  for (const [key, phase] of [['beforeRefresh','before-refresh'],['beforeMaestro','before-maestro'],['afterMaestro','after-maestro']]) {
    const path = prefix + '/nfv-' + phase + '.json';
    writeFileSync(join(root, 'maestro', path), JSON.stringify({ schemaVersion:1, phase, attempt:1, captureComplete:true, ...(phase === 'after-maestro' ? {maestro:{exitStatus:0,signal:null,errorCode:null,durationMs:1,timedOut:false}} : {}) }) + '\\n');
    snapshots[key] = path;
  }
  const outcomePath = prefix + '/nfv-attempt-outcome.json';
  writeFileSync(join(root, 'maestro', outcomePath), JSON.stringify({ schemaVersion:1, flowName, attempt:1, outcome:'passed', maestro:{exitStatus:0,signal:null,errorCode:null,durationMs:1,timedOut:false} }) + '\\n');
  return { flowName, attempt:1, outcome:'passed', snapshots, outcomePath };
});
const evidence = writeAndroidAttemptEvidence(join(root, 'maestro'), scope, records);
appendFileSync(join(root, 'result.env'), evidence.summary);
if (process.env.NFV_FAKE_PROOF_FAULT === 'source') writeFileSync(join(root, 'tooling-source/source/scripts/e2e/maestro-uri.mjs'), 'changed');
if (process.env.NFV_FAKE_PROOF_FAULT === 'attempt') writeFileSync(join(root, 'maestro', records[0].snapshots.afterMaestro), '{}');
if (process.env.NFV_FAKE_PROOF_FAULT === 'duplicate-result') appendFileSync(join(root, 'result.env'), 'RESULT=FAILED_OR_INTERRUPTED\\n');
if (process.env.NFV_FAKE_PROOF_FAULT === 'duplicate-proof') appendFileSync(join(root, 'result.env'), 'TOOLING_SOURCE_RESULT=FAILED\\n');
`
  );
  writeExecutable(
    shasumBin,
    String.raw`#!/usr/bin/env node
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { basename } = require('node:path');
const args = process.argv.slice(2);
if (args[0] !== '-a' || args[1] !== '256' || args.length !== 3) {
  const delegated = spawnSync('/usr/bin/shasum', args, { stdio: 'inherit' });
  process.exit(delegated.status ?? 70);
}
const file = args[2];
const pinned = {
  'app-release.apk': '${testAppSha256}',
  'unicode-password-e2e-release.apk': '${testHelperSha256}',
  'react-native-nitro-file-viewer-1.0.0-rc.1.tgz': '${currentCandidateSha256}',
};
const digest = pinned[basename(file)] ?? createHash('sha256').update(readFileSync(file)).digest('hex');
process.stdout.write(digest + '  ' + file + '\n');
`
  );
  writeExecutable(
    innerRunner,
    `#!/usr/bin/env bash
set -euo pipefail
device_serial=$1
if [[ "\${NFV_FAKE_REQUIRE_BRIDGE_DISCOVERY_ISOLATION:-0}" == 1 ]]; then
  [[ "\${ADB_USB:-}" == 0 && "\${ADB_EMU:-}" == 0 ]] || exit 98
fi
reported_app_sha=\${NFV_E2E_EXPECTED_APP_APK_SHA256}
reported_helper_sha=\${NFV_E2E_EXPECTED_UNICODE_HELPER_APK_SHA256}
reported_candidate_sha=\${NFV_E2E_EXPECTED_CANDIDATE_TARBALL_SHA256}
if [[ "\${NFV_FAKE_INNER_IDENTITY_DRIFT:-}" == app ]]; then
  reported_app_sha=cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc
fi
if [[ "\${NFV_E2E_NORMAL_ADB_BRIDGE:-0}" != 1 ]]; then
  "$ADB_BIN" -P "$NFV_ADB_SERVER_PORT" -s "$device_serial" forward --no-rebind tcp:56001 tcp:5555
fi
if [[ "\${NFV_FAKE_INNER_DISCONNECT_BRIDGE:-0}" == 1 ]]; then
  printf disconnected > "$NFV_FAKE_BRIDGE_STATE"
fi
if [[ "\${NFV_FAKE_INNER_HOLD:-0}" == 1 ]]; then
  printf 'running\n' > "$NFV_FAKE_INNER_LIFECYCLE"
  trap 'printf "terminated\\n" > "$NFV_FAKE_INNER_LIFECYCLE"; exit 143' TERM INT HUP
  while true; do sleep 1; done
fi
status=\${NFV_FAKE_INNER_STATUS:-0}
inner_root="$NFV_FAKE_PROJECT_ROOT/.artifacts/android-office-document-\${device_serial}-\${NFV_E2E_RUN_ID}"
mkdir "$inner_root"
if [[ "$status" == 0 ]]; then
  mkdir -p \
    "$inner_root/maestro/screenshots/open-document.doc/screenshots" \
    "$inner_root/maestro/screenshots/open-document.docx/screenshots" \
    "$inner_root/maestro/screenshots/password-document-password.doc/screenshots" \
    "$inner_root/maestro/screenshots/password-document-password.docx/screenshots" \
    "$inner_root/maestro/screenshots/fixture-source-integrity/screenshots" \
    "$inner_root/maestro/screenshots/password-document-unicode-password.doc" \
    "$inner_root/maestro/screenshots/password-document-unicode-password.docx"
  reports=(
    open-document.doc
    open-document.docx
    password-document-password.doc
    password-document-password.docx
    fixture-source-integrity
    password-document-unicode-password.doc
    password-document-unicode-password.docx
  )
  for report in "\${reports[@]}"; do
    printf '<testsuite name="%s" tests="1" failures="0" errors="0"><testcase name="synthetic"/></testsuite>\n' \
      "$report" > "$inner_root/maestro/$report.xml"
  done
  screenshot_paths=(
    screenshots/open-document.doc/screenshots/word-rendered-and-searchable.png
    screenshots/open-document.docx/screenshots/word-rendered-and-searchable.png
    screenshots/password-document-password.doc/screenshots/password-word-rendered-and-searchable.png
    screenshots/password-document-password.docx/screenshots/password-word-rendered-and-searchable.png
    screenshots/fixture-source-integrity/screenshots/fixture-source-integrity-verified.png
    screenshots/password-document-unicode-password.doc/password-document-unicode-password.doc-password-rejected.png
    screenshots/password-document-unicode-password.doc/password-document-unicode-password.doc-rendered.png
    screenshots/password-document-unicode-password.docx/password-document-unicode-password.docx-password-rejected.png
    screenshots/password-document-unicode-password.docx/password-document-unicode-password.docx-rendered.png
  )
  for screenshot_path in "\${screenshot_paths[@]}"; do
    printf 'synthetic-png\n' > "$inner_root/maestro/$screenshot_path"
  done
  (
    cd "$inner_root/maestro"
    for report in "\${reports[@]}"; do
      "$NFV_E2E_SHASUM_BIN" -a 256 "$report.xml"
    done
    for screenshot_path in "\${screenshot_paths[@]}"; do
      "$NFV_E2E_SHASUM_BIN" -a 256 "$screenshot_path"
    done
  ) > "$inner_root/maestro/flow-evidence-sha256.txt"
  flow_manifest_sha=$("$NFV_E2E_SHASUM_BIN" -a 256 \
    "$inner_root/maestro/flow-evidence-sha256.txt" | awk '{print $1}')
  printf '%s\n' \
    'SCHEMA_VERSION=1' \
    'FLOW_EVIDENCE_RESULT=PASS' \
    'FLOW_COUNT=7' \
    'FLOW_REPORT_COUNT=7' \
    'FLOW_SCREENSHOT_COUNT=9' \
    'FLOW_EVIDENCE_FILE_COUNT=16' \
    "FLOW_EVIDENCE_MANIFEST_SHA256=$flow_manifest_sha" \
    > "$inner_root/maestro/flow-evidence.env"
  printf '%s\n' 'SCHEMA_VERSION=1' 'RESULT=PASSED' > "$inner_root/result.env"
  printf '%s\n' \
    "DEVICE_SERIAL=$device_serial" \
    'TARGET_KIND=physical' \
    "EXPECTED_PHYSICAL_SERIAL=$device_serial" \
    "DEVICE_HARDWARE_SERIAL=$device_serial" \
    "DEVICE_BOOT_SERIAL=$device_serial" \
    'ACTIVE_ANDROID_USER=0' \
    "APK_SHA256=$reported_app_sha" \
    "UNICODE_HELPER_APK_SHA256=$reported_helper_sha" \
    "CANDIDATE_TARBALL_SHA256=$reported_candidate_sha" \
    'INSTALL_MODE=streamed-and-verified' \
    'EXAMPLE_INITIAL_STATE=cleared' \
    "INSTALLED_APK_SHA256=$reported_app_sha" \
    "INSTALLED_UNICODE_HELPER_SHA256=$reported_helper_sha" \
    'MAESTRO_SCOPE=android-office-documents' \
    'EXPECTED_FLOW_COUNT=7' \
    'FLOW_EVIDENCE_RESULT=PASS' \
    'FLOW_COUNT=7' \
    'FLOW_REPORT_COUNT=7' \
    'FLOW_SCREENSHOT_COUNT=9' \
    'FLOW_EVIDENCE_FILE_COUNT=16' \
    "FLOW_EVIDENCE_MANIFEST_SHA256=$flow_manifest_sha" \
    >> "$inner_root/result.env"
  if [[ "\${NFV_FAKE_CORRUPT_FLOW_EVIDENCE:-0}" == 1 ]]; then
    rm "$inner_root/maestro/screenshots/open-document.doc/screenshots/word-rendered-and-searchable.png"
  fi
  "$NFV_E2E_NODE_BIN" "$NFV_FAKE_PROOF_HELPER" "$inner_root"
  "$NFV_E2E_NODE_BIN" "$NFV_FAKE_SEALER" "$inner_root" >/dev/null
  matrix_device=$device_serial
  if [[ "\${NFV_E2E_NORMAL_ADB_BRIDGE:-0}" == 1 ]]; then
    matrix_device=localhost:56001
  fi
  matrix_device=\${NFV_FAKE_INNER_REPORTED_MATRIX_DEVICE:-$matrix_device}
  printf 'Maestro matrix passed 7 flows on %s with scope android-office-documents.\n' "$matrix_device"
else
  printf '%s\n' 'SCHEMA_VERSION=1' 'RESULT=FAILED_OR_INTERRUPTED' > "$inner_root/result.env"
  "$NFV_E2E_NODE_BIN" "$NFV_FAKE_SEALER" "$inner_root" >/dev/null
fi
exit "$status"
`
  );

  const environment = {
    ...process.env,
    ADB_BIN: adbBin,
    MAESTRO_BIN: maestroBin,
    NFV_E2E_INNER_RUNNER: innerRunner,
    NFV_E2E_EXPECTED_APP_APK_SHA256: testAppSha256,
    NFV_E2E_EXPECTED_CANDIDATE_TARBALL_SHA256: currentCandidateSha256,
    NFV_E2E_EXPECTED_UNICODE_HELPER_APK_SHA256: testHelperSha256,
    NFV_E2E_TEST_MODE: '1',
    NFV_E2E_TOOLING_EDIT_FREEZE: '1',
    NFV_E2E_LOCK_ROOT: lockRoot,
    NFV_E2E_LSOF_BIN: lsofBin,
    NFV_E2E_NODE_BIN: process.execPath,
    NFV_E2E_SHASUM_BIN: shasumBin,
    NFV_E2E_WAIT_ATTEMPTS: '6',
    NFV_E2E_WAIT_INTERVAL_SECONDS: '0',
    NFV_FAKE_ADB_LOG: adbLog,
    NFV_FAKE_BASELINE_RECONNECT: baselineReconnect,
    NFV_FAKE_BRIDGE_STATE: bridgeState,
    NFV_FAKE_ACTIVE_USER: options.activeUser ?? '0',
    NFV_FAKE_AWAKE: options.awake ?? 'Awake',
    NFV_FAKE_BOOT_SERIAL: options.bootSerial ?? serial,
    NFV_FAKE_FORWARD_STATE: forwardState,
    NFV_FAKE_CLEANUP_VIOLATION: cleanupViolation,
    NFV_FAKE_CORRUPT_FLOW_EVIDENCE: options.corruptFlowEvidence ? '1' : '0',
    NFV_FAKE_INNER_HOLD: options.innerHold ? '1' : '0',
    NFV_FAKE_INNER_IDENTITY_DRIFT: options.innerIdentityDrift ?? '',
    NFV_FAKE_INNER_LIFECYCLE: innerLifecycle,
    NFV_FAKE_INNER_STATUS: String(options.innerStatus ?? 0),
    NFV_FAKE_LOCKED: options.locked ? '1' : '0',
    NFV_FAKE_LSOF_BUSY: options.lsofBusy ? '1' : '0',
    NFV_FAKE_MISSING_DRIVER: options.missingDriver ?? '',
    NFV_FAKE_NUMERIC_LOCK: options.numericLock ? '1' : '0',
    NFV_FAKE_PROJECT_ROOT: projectRoot,
    NFV_FAKE_PROOF_HELPER: proofHelper,
    NFV_FAKE_POWER_PADDING_BYTES: String(options.powerPaddingBytes ?? 0),
    NFV_FAKE_QEMU: options.qemu ?? '0',
    NFV_FAKE_SEALER: sealer,
    NFV_FAKE_SERIAL: serial,
    NFV_FAKE_TCP_STATE: tcpState,
    NFV_FAKE_TRANSIENT_USB: options.transientUsb ? '1' : '0',
    NFV_FAKE_USB_COUNT: usbCount,
    NFV_FAKE_USB_PROBE_COUNT: usbProbeCount,
    NFV_FAKE_USB_FAIL_ON: String(options.usbFailOn ?? 0),
  };

  return {
    adbLog,
    appApk,
    baselineReconnect,
    bridgeState,
    candidateTarball,
    cleanupViolation,
    environment,
    forwardState,
    helperApk,
    innerLifecycle,
    innerEvidence,
    lockRoot,
    outerEvidence,
    runId,
    tcpState,
    temporaryRoot,
  };
}

function run(harness, overrides = {}) {
  const environment = { ...harness.environment, ...overrides };
  for (const [name, value] of Object.entries(environment)) {
    if (value === undefined) delete environment[name];
  }
  return spawnSync(
    '/bin/bash',
    [
      coordinator,
      serial,
      harness.appApk,
      harness.helperApk,
      harness.candidateTarball,
      harness.runId,
    ],
    {
      cwd: projectRoot,
      encoding: 'utf8',
      env: environment,
      timeout: 30_000,
    }
  );
}

async function waitForExactFileContents(path, expected, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(path) && readFileSync(path, 'utf8').trim() === expected) {
      return;
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 25));
  }
  throw new Error(`timed out waiting for ${path} to contain ${expected}`);
}

function cleanupHarness(harness) {
  for (const path of [
    harness.outerEvidence,
    harness.innerEvidence,
    harness.lockRoot,
  ]) {
    if (existsSync(path)) {
      spawnSync('/bin/chmod', ['-R', 'u+w', path]);
    }
  }
  rmSync(harness.outerEvidence, { force: true, recursive: true });
  rmSync(harness.innerEvidence, { force: true, recursive: true });
  rmSync(harness.lockRoot, { force: true, recursive: true });
  rmSync(harness.temporaryRoot, { force: true, recursive: true });
}

function commandIndex(log, command, after = -1) {
  const index = log.indexOf(command, after + 1);
  assert.notEqual(index, -1, `missing command: ${command}\n${log}`);
  return index;
}

function assertOuterLedgerReplays(evidenceRoot) {
  const replay = spawnSync(
    '/usr/bin/shasum',
    ['-a', '256', '-c', 'evidence-tree-sha256.txt'],
    { cwd: evidenceRoot, encoding: 'utf8' }
  );
  assert.equal(replay.status, 0, `${replay.stdout}\n${replay.stderr}`);
}

test('requires an explicit source edit freeze before starting any device session', () => {
  const harness = createHarness();
  try {
    const result = run(harness, { NFV_E2E_TOOLING_EDIT_FREEZE: undefined });
    assert.equal(result.status, 64, result.stderr);
    assert.match(result.stderr, /edit freeze|runner-source edits/u);
    assert.equal(existsSync(harness.adbLog), false);
  } finally {
    cleanupHarness(harness);
  }
});

for (const [fault, binding] of [
  ['source', 'TOOLING_SOURCE_PROOF_FAILED'],
  ['attempt', 'ATTEMPT_EVIDENCE_PROOF_FAILED'],
  ['duplicate-result', 'RESULT_FAILED'],
  ['duplicate-proof', 'PROOF_SUMMARY_MISMATCH'],
]) {
  test(`rejects sealed inner ${fault} proof faults without weakening cleanup`, () => {
    const harness = createHarness();
    try {
      const result = run(harness, { NFV_FAKE_PROOF_FAULT: fault });
      assert.notEqual(result.status, 0);
      const environment = readFileSync(
        join(harness.outerEvidence, 'result.env'),
        'utf8'
      );
      assert.match(
        environment,
        new RegExp(`^INNER_BINDING_STATUS=${binding}$`, 'mu')
      );
      assert.match(environment, /^RESULT=FAILED$/mu);
      assert.match(environment, /^TOOLING_SOURCE_RESULT=PASS$/mu);
      assert.match(environment, /^CLEANUP_RESULT=PASS$/mu);
      assert.match(environment, /^LOCKS_RELEASED=1$/mu);
      assertOuterLedgerReplays(harness.outerEvidence);
    } finally {
      cleanupHarness(harness);
    }
  });
}

test('waits through a USB re-enumeration flap, accepts API-36 unlock proof, runs, and cleans up', () => {
  const harness = createHarness({
    initialTcpPort: '5555',
    numericLock: true,
    transientUsb: true,
  });
  try {
    const result = run(harness);
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);

    const adbLog = readFileSync(harness.adbLog, 'utf8');
    const baselineUsb = commandIndex(
      adbLog,
      '-P 5041 -s physical-test-device usb'
    );
    const tcpip = commandIndex(
      adbLog,
      '-P 5041 -s physical-test-device tcpip 5555',
      baselineUsb
    );
    const forwardRemove = commandIndex(
      adbLog,
      '-P 5041 -s physical-test-device forward --remove tcp:56001',
      tcpip
    );
    const appStop = commandIndex(
      adbLog,
      '-P 5041 -s physical-test-device shell am force-stop --user 0 nitrofileviewer.example',
      forwardRemove
    );
    const helperStop = commandIndex(
      adbLog,
      '-P 5041 -s physical-test-device shell am force-stop --user 0 nitrofileviewer.unicodeinput.test',
      appStop
    );
    const maestroStop = commandIndex(
      adbLog,
      '-P 5041 -s physical-test-device shell am force-stop --user 0 dev.mobile.maestro',
      helperStop
    );
    const maestroTestStop = commandIndex(
      adbLog,
      '-P 5041 -s physical-test-device shell am force-stop --user 0 dev.mobile.maestro.test',
      maestroStop
    );
    commandIndex(
      adbLog,
      '-P 5041 -s physical-test-device usb',
      maestroTestStop
    );

    assert.match(
      adbLog,
      /shell pm list packages --user 0 dev[.]mobile[.]maestro\n/u
    );
    assert.match(
      adbLog,
      /shell pm list packages --user 0 dev[.]mobile[.]maestro[.]test\n/u
    );
    assert.doesNotMatch(adbLog, /kill-server|\bconnect\b/u);
    assert.equal(readFileSync(harness.tcpState, 'utf8'), '0');
    assert.equal(readFileSync(harness.forwardState, 'utf8'), 'none');
    assert.equal(existsSync(harness.lockRoot), true);
    assert.deepEqual(
      existsSync(join(harness.lockRoot, `serial-${serial}.lock`)),
      false
    );

    const outerResult = readFileSync(
      join(harness.outerEvidence, 'result.env'),
      'utf8'
    );
    assert.match(outerResult, /^RESULT=TEST_PASSED$/mu);
    assert.match(outerResult, /^TEST_MODE=1$/mu);
    assert.match(outerResult, /^CLEANUP_RESULT=PASS$/mu);
    assert.match(outerResult, /^LOCKS_RELEASED=1$/mu);
    const coordinatorInputs = readFileSync(
      join(harness.outerEvidence, 'coordinator-inputs.env'),
      'utf8'
    );
    assert.match(
      coordinatorInputs,
      /^INPUT_IDENTITY_POLICY=EXPLICIT_CALLER_PINNED_SHA256$/mu
    );
    assert.match(
      coordinatorInputs,
      new RegExp(`^EXPECTED_APP_APK_SHA256=${testAppSha256}$`, 'mu')
    );
    assert.match(
      coordinatorInputs,
      new RegExp(
        `^EXPECTED_UNICODE_HELPER_APK_SHA256=${testHelperSha256}$`,
        'mu'
      )
    );
    assert.match(
      coordinatorInputs,
      new RegExp(
        `^EXPECTED_CANDIDATE_TARBALL_SHA256=${currentCandidateSha256}$`,
        'mu'
      )
    );
    const innerBinding = readFileSync(
      join(harness.outerEvidence, 'inner-evidence-binding.env'),
      'utf8'
    );
    assert.match(
      innerBinding,
      new RegExp(
        `^INNER_LEDGER_SHA256=${sha256(join(harness.innerEvidence, 'evidence-tree-sha256.txt'))}$`,
        'mu'
      )
    );
    assertOuterLedgerReplays(harness.outerEvidence);
  } finally {
    cleanupHarness(harness);
  }
});

test('accepts an awake Android 16 power dump larger than the pipe buffer', () => {
  const harness = createHarness({ powerPaddingBytes: 1_000_000 });
  try {
    const result = run(harness);
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    assert.doesNotMatch(result.stderr, /Broken pipe|device is not awake/u);
    const outerResult = readFileSync(
      join(harness.outerEvidence, 'result.env'),
      'utf8'
    );
    assert.match(outerResult, /^RESULT=TEST_PASSED$/mu);
    assertOuterLedgerReplays(harness.outerEvidence);
  } finally {
    cleanupHarness(harness);
  }
});

test('retains failed inner evidence status while still restoring USB and releasing locks', () => {
  const harness = createHarness({ innerStatus: 42 });
  try {
    const result = run(harness);
    assert.equal(result.status, 42, `${result.stdout}\n${result.stderr}`);
    const adbLog = readFileSync(harness.adbLog, 'utf8');
    const tcpip = commandIndex(
      adbLog,
      '-P 5041 -s physical-test-device tcpip 5555'
    );
    const forwardRemove = commandIndex(
      adbLog,
      '-P 5041 -s physical-test-device forward --remove tcp:56001',
      tcpip
    );
    commandIndex(adbLog, '-P 5041 -s physical-test-device usb', forwardRemove);
    assert.equal(readFileSync(harness.tcpState, 'utf8'), '0');
    assert.equal(readFileSync(harness.forwardState, 'utf8'), 'none');
    assert.equal(
      existsSync(join(harness.lockRoot, `serial-${serial}.lock`)),
      false
    );
    const outerResult = readFileSync(
      join(harness.outerEvidence, 'result.env'),
      'utf8'
    );
    assert.match(outerResult, /^RESULT=FAILED$/mu);
    assert.match(outerResult, /^RUNNER_EXIT_STATUS=42$/mu);
    assert.match(outerResult, /^INNER_BINDING_STATUS=FAILURE_BOUND$/mu);
    assert.match(outerResult, /^CLEANUP_RESULT=PASS$/mu);
    assertOuterLedgerReplays(harness.outerEvidence);
  } finally {
    cleanupHarness(harness);
  }
});

test('rejects existing localhost forward ownership before touching a device', () => {
  const harness = createHarness({ forwardState: 'conflict' });
  try {
    const result = run(harness);
    assert.equal(result.status, 73, `${result.stdout}\n${result.stderr}`);
    assert.match(result.stderr, /ADB forward already owns/u);
    const adbLog = readFileSync(harness.adbLog, 'utf8');
    assert.match(adbLog, /^-P 5041 start-server$/mu);
    assert.match(adbLog, /^-P 5041 forward --list$/mu);
    assert.doesNotMatch(adbLog, / -s /u);
    assert.doesNotMatch(adbLog, /tcpip| usb|force-stop/u);
    const cleanup = readFileSync(
      join(harness.outerEvidence, 'cleanup.env'),
      'utf8'
    );
    assert.match(cleanup, /^CLEANUP_RESULT=NOT_REQUIRED$/mu);
    assertOuterLedgerReplays(harness.outerEvidence);
  } finally {
    cleanupHarness(harness);
  }
});

test('accepts a comma-delimited Android trust field as the only unlock proof', () => {
  const harness = createHarness();
  try {
    const result = run(harness, {
      NFV_FAKE_TRUST_ONLY: '1',
      NFV_FAKE_TRUST_LINE: 'trusted=0, deviceLocked=0, strongAuthRequired=0',
    });
    assert.equal(result.status, 0, result.stderr);
    assertOuterLedgerReplays(harness.outerEvidence);
  } finally {
    cleanupHarness(harness);
  }
});

test('rejects comma-delimited locked or malformed Android trust fields', () => {
  for (const [line, message] of [
    ['deviceLocked=1, trusted=0', /device is locked/u],
    ['deviceLocked=01, trusted=0', /no affirmative unlocked-state proof/u],
  ]) {
    const harness = createHarness();
    try {
      const result = run(harness, {
        NFV_FAKE_TRUST_ONLY: '1',
        NFV_FAKE_TRUST_LINE: line,
      });
      assert.equal(result.status, 75, result.stderr);
      assert.match(result.stderr, message);
      assert.doesNotMatch(readFileSync(harness.adbLog, 'utf8'), /tcpip 5555/u);
    } finally {
      cleanupHarness(harness);
    }
  }
});

test('fails closed on locked or missing user-0 Maestro driver state before TCP mode', () => {
  for (const options of [
    { locked: true, expectedStatus: 75, message: /device is locked/u },
    {
      missingDriver: 'dev.mobile.maestro.test',
      expectedStatus: 69,
      message: /driver package is missing/u,
    },
  ]) {
    const harness = createHarness(options);
    try {
      const result = run(harness);
      assert.equal(
        result.status,
        options.expectedStatus,
        `${result.stdout}\n${result.stderr}`
      );
      assert.match(result.stderr, options.message);
      const adbLog = readFileSync(harness.adbLog, 'utf8');
      assert.doesNotMatch(adbLog, /tcpip 5555/u);
      assert.doesNotMatch(adbLog, / -s physical-test-device usb$/mu);
      if (options.missingDriver) {
        assert.match(
          adbLog,
          /shell pm list packages --user 0 dev[.]mobile[.]maestro[.]test/u
        );
      }
      assert.equal(readFileSync(harness.tcpState, 'utf8'), '0');
      assertOuterLedgerReplays(harness.outerEvidence);
    } finally {
      cleanupHarness(harness);
    }
  }
});

test('rejects a nonzero active Android user before TCP mode or app installation', () => {
  const harness = createHarness({ activeUser: '10' });
  try {
    const result = run(harness);
    assert.equal(result.status, 69, `${result.stdout}\n${result.stderr}`);
    assert.match(result.stderr, /must have user 0 active/u);
    const adbLog = readFileSync(harness.adbLog, 'utf8');
    assert.match(adbLog, /shell cmd activity get-current-user/u);
    assert.doesNotMatch(adbLog, /tcpip 5555| install /u);
    assertOuterLedgerReplays(harness.outerEvidence);
  } finally {
    cleanupHarness(harness);
  }
});

test('retains all locks when final USB-only cleanup cannot be proved', () => {
  const harness = createHarness({ usbFailOn: 1 });
  try {
    const result = run(harness);
    assert.equal(result.status, 74, `${result.stdout}\n${result.stderr}`);
    assert.equal(readFileSync(harness.tcpState, 'utf8'), '5555');
    for (const lockName of [
      `serial-${serial}.lock`,
      'adb-port-5041.lock',
      'forward-port-56001.lock',
    ]) {
      assert.equal(
        existsSync(join(harness.lockRoot, lockName)),
        true,
        lockName
      );
    }
    const outerResult = readFileSync(
      join(harness.outerEvidence, 'result.env'),
      'utf8'
    );
    assert.match(outerResult, /^RESULT=FAILED$/mu);
    assert.match(outerResult, /^CLEANUP_RESULT=FAILED$/mu);
    assert.match(outerResult, /^LOCKS_RELEASED=0$/mu);
    const events = readFileSync(
      join(harness.outerEvidence, 'events.log'),
      'utf8'
    );
    assert.match(events, /locks-retained-cleanup-incomplete/u);
    assertOuterLedgerReplays(harness.outerEvidence);
  } finally {
    cleanupHarness(harness);
  }
});

test('rejects a claimed pass when exact per-flow evidence is incomplete', () => {
  const harness = createHarness({ corruptFlowEvidence: true });
  try {
    const result = run(harness);
    assert.equal(result.status, 74, `${result.stdout}\n${result.stderr}`);
    const outerResult = readFileSync(
      join(harness.outerEvidence, 'result.env'),
      'utf8'
    );
    assert.match(outerResult, /^RESULT=FAILED$/mu);
    assert.match(
      outerResult,
      /^INNER_BINDING_STATUS=FLOW_EVIDENCE_REPLAY_FAILED$/mu
    );
    assert.match(outerResult, /^CLEANUP_RESULT=PASS$/mu);
    assertOuterLedgerReplays(harness.outerEvidence);
  } finally {
    cleanupHarness(harness);
  }
});

test('queues a launch-window signal and terminates the runner before cleanup', async () => {
  const harness = createHarness({ innerHold: true });
  let child;
  try {
    child = spawn(
      '/bin/bash',
      [
        coordinator,
        serial,
        harness.appApk,
        harness.helperApk,
        harness.candidateTarball,
        harness.runId,
      ],
      {
        cwd: projectRoot,
        env: {
          ...harness.environment,
          NFV_E2E_TEST_LAUNCH_DELAY_SECONDS: '2',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    // The mock coordinator starts multiple subprocesses before it can signal
    // readiness. Keep that startup allowance separate from the shutdown limit.
    await waitForExactFileContents(harness.innerLifecycle, 'running', 30_000);
    assert.equal(child.kill('SIGTERM'), true);
    const outcome = await new Promise((resolvePromise, rejectPromise) => {
      const timeout = setTimeout(() => {
        child.kill('SIGKILL');
        rejectPromise(new Error('coordinator did not terminate after SIGTERM'));
      }, 15_000);
      child.once('exit', (code, signal) => {
        clearTimeout(timeout);
        resolvePromise({ code, signal });
      });
    });
    assert.deepEqual(
      outcome,
      { code: 143, signal: null },
      `${stdout}\n${stderr}`
    );
    assert.equal(
      readFileSync(harness.innerLifecycle, 'utf8').trim(),
      'terminated'
    );
    assert.equal(existsSync(harness.cleanupViolation), false);
    assert.equal(readFileSync(harness.tcpState, 'utf8'), '0');
    assert.equal(readFileSync(harness.forwardState, 'utf8'), 'none');
    const outerResult = readFileSync(
      join(harness.outerEvidence, 'result.env'),
      'utf8'
    );
    assert.match(outerResult, /^RESULT=FAILED$/mu);
    assert.match(outerResult, /^SIGNAL=TERM$/mu);
    assert.match(outerResult, /^RUNNER_TERMINATION_FAILED=0$/mu);
    assert.match(outerResult, /^CLEANUP_RESULT=PASS$/mu);
    assert.match(outerResult, /^LOCKS_RELEASED=1$/mu);
    assertOuterLedgerReplays(harness.outerEvidence);
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL');
    }
    cleanupHarness(harness);
  }
});

test('rejects unsafe input paths before invoking ADB', () => {
  const harness = createHarness();
  try {
    const result = spawnSync(
      '/bin/bash',
      [
        coordinator,
        serial,
        'relative-app.apk',
        harness.helperApk,
        harness.candidateTarball,
        harness.runId,
      ],
      {
        cwd: projectRoot,
        encoding: 'utf8',
        env: harness.environment,
      }
    );
    assert.equal(result.status, 66, `${result.stdout}\n${result.stderr}`);
    assert.equal(existsSync(harness.adbLog), false);
    assert.equal(existsSync(harness.outerEvidence), false);
  } finally {
    cleanupHarness(harness);
  }
});

test('requires explicit well-formed release identity hashes before ADB or evidence', () => {
  const names = [
    'NFV_E2E_EXPECTED_APP_APK_SHA256',
    'NFV_E2E_EXPECTED_UNICODE_HELPER_APK_SHA256',
    'NFV_E2E_EXPECTED_CANDIDATE_TARBALL_SHA256',
  ];
  for (const name of names) {
    for (const value of [undefined, '', 'A'.repeat(64), '0'.repeat(63)]) {
      const harness = createHarness();
      try {
        const result = run(harness, { [name]: value });
        assert.equal(result.status, 64, `${result.stdout}\n${result.stderr}`);
        assert.match(result.stderr, new RegExp(name, 'u'));
        assert.equal(existsSync(harness.adbLog), false);
        assert.equal(existsSync(harness.outerEvidence), false);
      } finally {
        cleanupHarness(harness);
      }
    }
  }
});

test('rejects every valid-but-mismatched release identity before ADB or evidence', () => {
  for (const name of [
    'NFV_E2E_EXPECTED_APP_APK_SHA256',
    'NFV_E2E_EXPECTED_UNICODE_HELPER_APK_SHA256',
    'NFV_E2E_EXPECTED_CANDIDATE_TARBALL_SHA256',
  ]) {
    const harness = createHarness();
    try {
      const result = run(harness, { [name]: 'c'.repeat(64) });
      assert.equal(result.status, 65, `${result.stdout}\n${result.stderr}`);
      assert.match(result.stderr, /explicit expected release identities/u);
      assert.equal(existsSync(harness.adbLog), false);
      assert.equal(existsSync(harness.outerEvidence), false);
    } finally {
      cleanupHarness(harness);
    }
  }
});

test('rejects inner evidence that drifts from an explicitly pinned identity', () => {
  const harness = createHarness({ innerIdentityDrift: 'app' });
  try {
    const result = run(harness);
    assert.equal(result.status, 74, `${result.stdout}\n${result.stderr}`);
    const outerResult = readFileSync(
      join(harness.outerEvidence, 'result.env'),
      'utf8'
    );
    assert.match(outerResult, /^RESULT=FAILED$/mu);
    assert.match(outerResult, /^INNER_BINDING_STATUS=SEMANTIC_MISMATCH$/mu);
    assert.match(outerResult, /^CLEANUP_RESULT=PASS$/mu);
    assertOuterLedgerReplays(harness.outerEvidence);
  } finally {
    cleanupHarness(harness);
  }
});

test('rejects reset evidence when a fresh installation was required', () => {
  const harness = createHarness();
  try {
    const result = run(harness, { NFV_E2E_REQUIRE_FRESH_INSTALL: '1' });
    assert.equal(result.status, 74, `${result.stdout}\n${result.stderr}`);
    const receipt = readFileSync(join(harness.outerEvidence, 'result.env'), 'utf8');
    assert.match(receipt, /^INNER_BINDING_STATUS=SEMANTIC_MISMATCH$/mu);
    assert.match(receipt, /^CLEANUP_RESULT=PASS$/mu);
    assertOuterLedgerReplays(harness.outerEvidence);
  } finally {
    cleanupHarness(harness);
  }
});

test('uses the normal ADB owner bridge while keeping the isolated runner transport', () => {
  const harness = createHarness();
  try {
    const result = run(harness, {
      NFV_E2E_NORMAL_ADB_BRIDGE: '1',
      NFV_FAKE_REQUIRE_BRIDGE_DISCOVERY_ISOLATION: '1',
      ADB_USB: '1',
      ADB_EMU: '1',
    });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    const adbLog = readFileSync(harness.adbLog, 'utf8');
    assert.match(adbLog, /^-P 5037 start-server$/mu);
    assert.match(
      adbLog,
      /^-P 5037 -s physical-test-device tcpip 5555$/mu
    );
    assert.match(
      adbLog,
      /^-P 5037 -s physical-test-device forward --no-rebind tcp:56001 tcp:5555$/mu
    );
    assert.match(adbLog, /^-P 5041 connect localhost:56001$/mu);
    assert.match(
      adbLog,
      /^-P 5037 -s physical-test-device shell am force-stop --user 0 nitrofileviewer.example$/mu
    );
    assert.doesNotMatch(
      adbLog,
      /^-P 5041 -s physical-test-device forward --no-rebind/mu
    );
    assert.match(adbLog, /^-P 5041 kill-server$/mu);
    assert.equal(readFileSync(harness.tcpState, 'utf8'), '0');
    assert.equal(readFileSync(harness.forwardState, 'utf8'), 'none');
    assert.equal(readFileSync(harness.bridgeState, 'utf8'), 'disconnected');
    const outerResult = readFileSync(
      join(harness.outerEvidence, 'result.env'),
      'utf8'
    );
    assert.match(outerResult, /^RESULT=TEST_PASSED$/mu);
    assert.match(outerResult, /^CLEANUP_RESULT=PASS$/mu);
    assert.match(outerResult, /^LOCKS_RELEASED=1$/mu);
    assertOuterLedgerReplays(harness.outerEvidence);
  } finally {
    cleanupHarness(harness);
  }
});

test('rejects a bridge success summary naming the physical serial instead of its pinned endpoint', () => {
  const harness = createHarness();
  try {
    const result = run(harness, {
      NFV_E2E_NORMAL_ADB_BRIDGE: '1',
      NFV_FAKE_INNER_REPORTED_MATRIX_DEVICE: 'physical-test-device',
    });
    assert.equal(result.status, 74, [result.stdout, result.stderr].join('\n'));
    const evidence = readFileSync(join(harness.outerEvidence, 'result.env'), 'utf8');
    assert.match(evidence, /^RESULT=FAILED$/mu);
    assert.match(evidence, /^PRIMARY_EXIT_STATUS=0$/mu);
    assert.match(evidence, /^INNER_BINDING_STATUS=FLOW_COUNT_MISMATCH$/mu);
    assert.match(evidence, /^CLEANUP_RESULT=PASS$/mu);
    assert.match(evidence, /^LOCKS_RELEASED=1$/mu);
    assertOuterLedgerReplays(harness.outerEvidence);
  } finally {
    cleanupHarness(harness);
  }
});

test('cleans up through the USB owner after the inner runner loses its bridge', () => {
  const harness = createHarness();
  try {
    const result = run(harness, {
      NFV_E2E_NORMAL_ADB_BRIDGE: '1',
      NFV_FAKE_INNER_DISCONNECT_BRIDGE: '1',
      NFV_FAKE_INNER_STATUS: '42',
    });
    assert.equal(result.status, 42, `${result.stdout}\n${result.stderr}`);
    const evidence = readFileSync(join(harness.outerEvidence, 'result.env'), 'utf8');
    assert.match(evidence, /^RESULT=FAILED$/mu);
    assert.match(evidence, /^CLEANUP_RESULT=PASS$/mu);
    assert.match(evidence, /^LOCKS_RELEASED=1$/mu);
    assert.equal(readFileSync(harness.tcpState, 'utf8'), '0');
    assert.equal(readFileSync(harness.forwardState, 'utf8'), 'none');
    assert.doesNotMatch(
      readFileSync(harness.adbLog, 'utf8'),
      /^-P 5041 -s localhost:56001 shell am force-stop /mu
    );
    assertOuterLedgerReplays(harness.outerEvidence);
  } finally {
    cleanupHarness(harness);
  }
});

test('waits for normal-owner USB re-enumeration before creating the bridge forward', () => {
  const harness = createHarness();
  try {
    const result = run(harness, {
      NFV_E2E_NORMAL_ADB_BRIDGE: '1',
      NFV_FAKE_NORMAL_OWNER_TRANSIENT_USB: '1',
    });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    const adbLog = readFileSync(harness.adbLog, 'utf8');
    const tcpip = commandIndex(
      adbLog,
      '-P 5037 -s physical-test-device tcpip 5555'
    );
    const firstReenumerationProbe = commandIndex(
      adbLog,
      '-P 5037 -s physical-test-device get-state',
      tcpip
    );
    const forward = commandIndex(
      adbLog,
      '-P 5037 -s physical-test-device forward --no-rebind tcp:56001 tcp:5555',
      firstReenumerationProbe
    );
    assert.ok(firstReenumerationProbe < forward);
    assert.match(
      readFileSync(join(harness.outerEvidence, 'result.env'), 'utf8'),
      /^CLEANUP_RESULT=PASS$/mu
    );
    assertOuterLedgerReplays(harness.outerEvidence);
  } finally {
    cleanupHarness(harness);
  }
});

test('reconnects USB through the current ADB owner after baseline re-enumeration stalls', () => {
  const harness = createHarness({ initialTcpPort: '5555' });
  try {
    const result = run(harness, {
      NFV_E2E_NORMAL_ADB_BRIDGE: '1',
      NFV_FAKE_BASELINE_USB_STUCK: '1',
    });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    const adbLog = readFileSync(harness.adbLog, 'utf8');
    const baselineUsb = commandIndex(
      adbLog,
      '-P 5037 -s physical-test-device usb'
    );
    const reconnectUsb = commandIndex(
      adbLog,
      '-P 5037 reconnect device',
      baselineUsb
    );
    const tcpip = commandIndex(
      adbLog,
      '-P 5037 -s physical-test-device tcpip 5555',
      reconnectUsb
    );
    assert.ok(baselineUsb < reconnectUsb);
    assert.ok(reconnectUsb < tcpip);
    assert.equal(readFileSync(harness.baselineReconnect, 'utf8'), 'done');
    assert.match(
      readFileSync(join(harness.outerEvidence, 'result.env'), 'utf8'),
      /^CLEANUP_RESULT=PASS$/mu
    );
    assertOuterLedgerReplays(harness.outerEvidence);
  } finally {
    cleanupHarness(harness);
  }
});
