import assert from 'node:assert/strict';
import test from 'node:test';

import {
  analyzeRuntimeSecurityEvidence,
  classicPcapPacketCount,
  extractUidStats,
  packageCrashEvidence,
  renderRuntimeSecurityReport,
  secretMatchCount,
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
  assert.throws(() => extractUidStats('UID stats:\nentry'), /UID tag stats boundary/u);
});

test('detects supplied secrets without returning their values', () => {
  assert.equal(secretMatchCount('ordinary log output', ['first', 'second']), 0);
  assert.equal(secretMatchCount('prefix second suffix', ['first', 'second']), 1);
  assert.throws(() => secretMatchCount('text', ['']), /non-empty/u);
});

test('attributes nearby fatal and ANR markers to the package', () => {
  const logcat = `FATAL EXCEPTION: worker
Process: nitrofileviewer.example, PID: 42
unrelated line
ANR in another.application
`;
  assert.deepEqual(packageCrashEvidence(logcat, 'nitrofileviewer.example'), [1]);
  assert.deepEqual(packageCrashEvidence(logcat, 'unrelated.package'), []);
});

test('counts complete classic PCAP packets and rejects truncated captures', () => {
  const capture = classicPcap([3, 7]);
  assert.equal(classicPcapPacketCount(capture), 2);
  assert.equal(classicPcapPacketCount(capture.subarray(0, -1)), null);
  assert.equal(classicPcapPacketCount(Buffer.from('not a pcap')), null);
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
    dropbox: 'data_app_crash\n(No entries found.)\ndata_app_anr\n(No entries found.)',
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
  assert.match(report, /Installed APK matches the local Release artifact: \*\*PASS\*\*/u);
  assert.match(report, /Package absent from retained Android crash\/ANR DropBox entries: \*\*PASS\*\*/u);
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
    dropbox: 'data_app_crash\nProcess: nitrofileviewer.example\naccidental-secret',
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
