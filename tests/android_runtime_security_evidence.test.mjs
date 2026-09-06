import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  analyzeRuntimeSecurityEvidence,
  classicPcapPacketCount,
  extractUidStats,
  hashFileSnapshot,
  installedApkEvidence,
  packageCrashEvidence,
  renderRuntimeSecurityReport,
  secretMatchCount,
  streamCommandSha256,
  uidNetworkEntries,
} from '../scripts/android/collect-runtime-security-evidence.mjs';

const netstatsWithoutAppTraffic = `Active interfaces:
  iface=wlan0
UID stats:
  ident=[{type=WIFI}] uid=1000 set=DEFAULT tag=0x0
  ident=[{type=WIFI}] uid=104170 set=DEFAULT tag=0x0
UID tag stats:
  ident=[{type=WIFI}] uid=1000 set=DEFAULT tag=0x0
`;

function classicPcap(packetLengths) {
  const header = Buffer.alloc(24);
  header.writeUInt32LE(0xa1b2c3d4, 0);
  header.writeUInt16LE(2, 4);
  header.writeUInt16LE(4, 6);
  header.writeUInt32LE(65_535, 16);
  header.writeUInt32LE(1, 20);
  const packets = packetLengths.map((length, index) => {
    const record = Buffer.alloc(16 + length, index + 1);
    record.writeUInt32LE(index, 0);
    record.writeUInt32LE(length, 8);
    record.writeUInt32LE(length, 12);
    return record;
  });
  return Buffer.concat([header, ...packets]);
}

test('extracts only UID history and matches complete UID values', () => {
  assert.match(extractUidStats(netstatsWithoutAppTraffic), /uid=1000/u);
  assert.deepEqual(uidNetworkEntries(netstatsWithoutAppTraffic, [10417]), []);
  assert.equal(uidNetworkEntries(netstatsWithoutAppTraffic, [1000]).length, 1);
  assert.throws(
    () => extractUidStats('UID stats:\nentry'),
    /UID tag stats boundary/u
  );
});

test('detects supplied secrets without returning their values', () => {
  assert.equal(secretMatchCount('ordinary log output', ['first', 'second']), 0);
  assert.equal(
    secretMatchCount('prefix second suffix', ['first', 'second']),
    1
  );
  assert.throws(() => secretMatchCount('text', ['']), /non-empty/u);
});

test('attributes nearby fatal and ANR markers to the package', () => {
  const logcat = `FATAL EXCEPTION: worker
Process: nitrofileviewer.example, PID: 42
unrelated line
ANR in another.application
`;
  assert.deepEqual(
    packageCrashEvidence(logcat, 'nitrofileviewer.example'),
    [1]
  );
  assert.deepEqual(packageCrashEvidence(logcat, 'unrelated.package'), []);
});

test('counts complete classic PCAP packets and rejects truncated captures', () => {
  const capture = classicPcap([3, 7]);
  assert.equal(classicPcapPacketCount(capture), 2);
  assert.equal(classicPcapPacketCount(capture.subarray(0, -1)), null);
  assert.equal(classicPcapPacketCount(Buffer.from('not a pcap')), null);
});

test('streams command output into an exact bounded SHA-256 digest', async () => {
  const chunkBytes = 65_537;
  const repetitions = 257;
  const expectedBytes = chunkBytes * repetitions;
  const chunk = Buffer.alloc(chunkBytes, 0x5a);
  const expectedSha256 = createHash('sha256')
    .update(Buffer.concat(Array.from({ length: repetitions }, () => chunk)))
    .digest('hex');
  const program = `
const chunk = Buffer.alloc(${String(chunkBytes)}, 0x5a);
let remaining = ${String(repetitions)};
function pump() {
  while (remaining > 0) {
    remaining -= 1;
    if (!process.stdout.write(chunk)) {
      process.stdout.once('drain', pump);
      return;
    }
  }
}
pump();
`;

  assert.deepEqual(
    await streamCommandSha256(process.execPath, ['-e', program], {
      expectedBytes,
      timeoutMs: 30_000,
    }),
    { bytes: expectedBytes, sha256: expectedSha256 }
  );
  await assert.rejects(
    streamCommandSha256(
      process.execPath,
      ['-e', 'process.stdout.write(Buffer.alloc(1025));'],
      { expectedBytes: 1024, timeoutMs: 30_000 }
    ),
    /exceeded the exact 1024-byte boundary/u
  );
});

test('streams an installed APK through adb without buffering the complete file', async () => {
  const root = mkdtempSync(join(tmpdir(), 'nfv-runtime-security-adb-'));
  try {
    const packageName = 'nitrofileviewer.example';
    const localApk = join(root, 'local.apk');
    const installedApk = join(root, 'installed.apk');
    const fakeAdb = join(root, 'fake-adb.mjs');
    const payload = Buffer.alloc(2 * 1024 * 1024 + 17, 0x3c);
    const expectedSha256 = createHash('sha256').update(payload).digest('hex');
    writeFileSync(localApk, payload);
    writeFileSync(installedApk, payload);
    writeFileSync(
      fakeAdb,
      `#!/usr/bin/env node
import { createReadStream } from 'node:fs';
const command = process.argv.slice(4);
if (command.join(' ') === 'shell pm path ${packageName}') {
  process.stdout.write('package:/data/app/fixture/${packageName}/base.apk\\n');
} else if (command.join(' ') === 'exec-out cat /data/app/fixture/${packageName}/base.apk') {
  createReadStream(${JSON.stringify(installedApk)}).pipe(process.stdout);
} else if (command.join(' ') === 'shell dumpsys package ${packageName}') {
  process.stdout.write('  versionCode=1 minSdk=24 targetSdk=36\\n  versionName=1.0.0-rc.1\\n');
} else {
  process.stderr.write('unexpected fake adb command: ' + command.join(' ') + '\\n');
  process.exitCode = 2;
}
`,
      { mode: 0o700 }
    );
    chmodSync(fakeAdb, 0o700);

    assert.deepEqual(await hashFileSnapshot(localApk), {
      bytes: payload.length,
      sha256: expectedSha256,
    });
    const evidence = await installedApkEvidence(
      fakeAdb,
      'fixture-serial',
      packageName,
      localApk
    );
    assert.equal(evidence.bytes, payload.length);
    assert.equal(evidence.installedBytes, payload.length);
    assert.equal(evidence.localSha256, expectedSha256);
    assert.equal(evidence.installedSha256, expectedSha256);
    assert.equal(evidence.transport, 'adb-exec-out-streamed-sha256');
    assert.equal(evidence.versionCode, '1');
    assert.equal(evidence.versionName, '1.0.0-rc.1');
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('renders a passing limitation-aware report without exposing secret values', () => {
  const secret = 'fixture-password-that-must-not-appear';
  const evidence = analyzeRuntimeSecurityEvidence({
    apk: {
      bytes: 123,
      installedSha256: 'a'.repeat(64),
      localSha256: 'a'.repeat(64),
      versionCode: '1',
      versionName: '0.1.0',
    },
    airplaneMode: true,
    apiLevel: '35',
    buildFingerprint: 'fixture/fingerprint',
    deviceModel: 'Pixel fixture',
    dropbox:
      'data_app_crash\n(No entries found.)\ndata_app_anr\n(No entries found.)',
    logcat: 'benign package lifecycle output',
    netstats: netstatsWithoutAppTraffic,
    observedUids: [10417, 99003],
    packageName: 'nitrofileviewer.example',
    pcap: classicPcap([4, 8, 16]),
    secretValues: [secret],
    serial: 'emulator-fixture',
    timestamp: '2026-08-11T00:00:00.000Z',
  });
  assert.equal(evidence.passed, true);
  assert.equal(evidence.pcap.packetCount, 3);
  const report = renderRuntimeSecurityReport(evidence);
  assert.match(report, /\*\*PASS\*\* for this observed Release-app run/u);
  assert.match(report, /packet capture is device-wide/u);
  assert.match(
    report,
    /Installed APK matches the local Release artifact: \*\*PASS\*\*/u
  );
  assert.match(
    report,
    /Package absent from retained Android crash\/ANR DropBox entries: \*\*PASS\*\*/u
  );
  assert.match(report, /currently running/u);
  assert.doesNotMatch(report, new RegExp(secret, 'u'));
});

test('fails when an observed UID has traffic or a supplied secret is logged', () => {
  const evidence = analyzeRuntimeSecurityEvidence({
    apk: {
      bytes: 123,
      installedSha256: 'b'.repeat(64),
      localSha256: 'a'.repeat(64),
      versionCode: '1',
      versionName: '0.1.0',
    },
    airplaneMode: true,
    apiLevel: '35',
    buildFingerprint: 'fixture/fingerprint',
    deviceModel: 'Pixel fixture',
    dropbox:
      'data_app_crash\nProcess: nitrofileviewer.example\naccidental-secret',
    logcat: 'accidental-secret',
    netstats: netstatsWithoutAppTraffic.replace(
      'UID tag stats:',
      '  ident=[{type=WIFI}] uid=10417 set=DEFAULT tag=0x0\nUID tag stats:'
    ),
    observedUids: [10417],
    packageName: 'nitrofileviewer.example',
    secretValues: ['accidental-secret'],
    serial: 'emulator-fixture',
    timestamp: '2026-08-11T00:00:00.000Z',
  });
  assert.equal(evidence.passed, false);
  assert.equal(evidence.networkEntryCount, 1);
  assert.equal(evidence.checks.noKnownSecretsInLogcat, false);
  assert.equal(evidence.checks.installedApkMatchesLocal, false);
  assert.equal(evidence.checks.noKnownSecretsInDropbox, false);
  assert.equal(evidence.checks.noPackageCrashOrAnrInDropbox, false);
});
