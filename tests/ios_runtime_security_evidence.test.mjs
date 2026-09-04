import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

import {
  analyzeIosRuntimeSecurityEvidence,
  changedSnapshotEntries,
  classicPcapPacketCount,
  findInstalledAppRecord,
  installedAppEvidence,
  renderIosRuntimeSecurityReport,
} from '../scripts/ios/collect-runtime-security-evidence.mjs';

const app = {
  buildVersion: '42',
  bundleId: 'com.example.NitroFileViewer',
  bytes: 12_345,
  executable: 'NitroFileViewerExample',
  executableSha256: 'b'.repeat(64),
  fileCount: 8,
  treeSha256: 'a'.repeat(64),
  version: '1.0.0-rc.1',
};

function snapshot({
  bundleId = app.bundleId,
  capturedAt,
  deviceIdSha256 = 'd'.repeat(64),
  entries = [],
}) {
  return {
    bundleId,
    capturedAt,
    deviceIdSha256,
    export: {
      entries,
      fileCount: entries.length,
      sha256: 'e'.repeat(64),
      totalBytes: entries.reduce((total, entry) => total + entry.bytes, 0),
    },
  };
}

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

function passingEvidence(overrides = {}) {
  return analyzeIosRuntimeSecurityEvidence({
    afterManifest: snapshot({ capturedAt: '2026-08-18T12:05:00.000Z' }),
    app,
    beforeManifest: snapshot({ capturedAt: '2026-08-18T12:00:00.000Z' }),
    deviceLog: Buffer.from('ordinary application lifecycle output\n'),
    installedApp: {
      buildVersion: app.buildVersion,
      bundleId: app.bundleId,
      version: app.version,
    },
    pcap: classicPcap([]),
    reports: [
      {
        bytes: Buffer.from('{"procName":"SpringBoard"}\n'),
        sha256: 'f'.repeat(64),
      },
    ],
    secretValues: ['pässword-🔒'],
    timestamp: '2026-08-18T12:06:00.000Z',
    ...overrides,
  });
}

test('finds the exact app in nested devicectl JSON and normalizes its identity', () => {
  const json = {
    info: { identifier: app.bundleId },
    result: {
      applications: [
        {
          bundleIdentifier: app.bundleId,
          bundleVersion: 42,
          shortVersionString: app.version,
        },
      ],
    },
  };
  assert.equal(findInstalledAppRecord(json, app.bundleId)?.bundleVersion, 42);
  assert.deepEqual(installedAppEvidence(json, app), {
    buildVersion: '42',
    bundleId: app.bundleId,
    version: app.version,
  });
  assert.throws(
    () => installedAppEvidence({}, app),
    /did not report the expected installed iOS app/u
  );
});

test('selects only new or content-changed snapshot entries', () => {
  const unchanged = {
    bytes: 10,
    path: 'system-crash-logs/unchanged.ips',
    sha256: '1'.repeat(64),
  };
  const changedBefore = {
    bytes: 11,
    path: 'system-crash-logs/changed.ips',
    sha256: '2'.repeat(64),
  };
  const changedAfter = { ...changedBefore, sha256: '3'.repeat(64) };
  const added = {
    bytes: 12,
    path: 'system-crash-logs/added.ips',
    sha256: '4'.repeat(64),
  };
  assert.deepEqual(
    changedSnapshotEntries(
      snapshot({
        capturedAt: '2026-08-18T12:00:00.000Z',
        entries: [changedBefore, unchanged],
      }),
      snapshot({
        capturedAt: '2026-08-18T12:05:00.000Z',
        entries: [added, changedAfter, unchanged],
      })
    ),
    [added, changedAfter]
  );
});

test('passes a bound exact-identity run and never renders the supplied secret', () => {
  const secret = 'pässword-🔒';
  const evidence = passingEvidence({ secretValues: [secret] });
  assert.equal(evidence.passed, true);
  assert.equal(evidence.pcap.packetCount, 0);
  const report = renderIosRuntimeSecurityReport({
    ...evidence,
    installedAppJsonBytes: 123,
    installedAppJsonSha256: '9'.repeat(64),
  });
  assert.match(report, /\*\*PASS\*\* for this observed Release-app run/u);
  assert.match(report, /Installed-app JSON bytes: 123/u);
  assert.match(report, /same physical device: \*\*PASS\*\*/u);
  assert.match(report, /does not prove an unexercised renderer/u);
  assert.doesNotMatch(report, new RegExp(secret, 'u'));
});

test('renders omitted packet capture and bounded fallback scope without overclaiming', () => {
  const fallbackEntry = {
    bytes: 100,
    path: 'crash-export-fallback.json',
    sha256: '7'.repeat(64),
  };
  const evidence = passingEvidence({
    afterManifest: snapshot({
      capturedAt: '2026-08-18T12:05:00.000Z',
      entries: [fallbackEntry],
    }),
    beforeManifest: snapshot({
      capturedAt: '2026-08-18T12:00:00.000Z',
      entries: [fallbackEntry],
    }),
    deviceLogKind: 'xcodebuild-test-transcript',
    pcap: null,
  });
  assert.equal(evidence.passed, true);
  const report = renderIosRuntimeSecurityReport(evidence);
  assert.match(
    report,
    /Supplied classic PCAP is complete and parseable: \*\*NOT SUPPLIED\*\*/u
  );
  assert.match(report, /Xcode UI-test transcript bytes/u);
  assert.match(report, /bounded recent top-level crash reports/u);
  assert.doesNotMatch(
    report,
    /two complete `devicectl systemCrashLogs` exports/u
  );
});

test('fails on app-attributed crashes, crash markers, identity drift, and UTF-16 secrets', () => {
  const secret = 'top-secret-🔒';
  const secretBytes = Buffer.from(secret, 'utf16le');
  const evidence = passingEvidence({
    deviceLog: Buffer.from(
      `process ${app.executable.slice(0, 15)}\nwatchdog termination: 8badf00d\ncontext\n`
    ),
    installedApp: {
      buildVersion: '41',
      bundleId: app.bundleId,
      version: app.version,
    },
    reports: [
      {
        bytes: Buffer.concat([
          Buffer.from(`{"procName":"${app.executable.slice(0, 15)}"}\n`),
          secretBytes,
        ]),
        sha256: '8'.repeat(64),
      },
    ],
    secretValues: [secret],
  });
  assert.equal(evidence.passed, false);
  assert.equal(evidence.checks.installedIdentityMatchesLocal, false);
  assert.equal(evidence.checks.noAppCrashMarkersInDeviceLog, false);
  assert.equal(evidence.checks.noAttributedCrashReports, false);
  assert.equal(evidence.checks.noKnownSecretsInNewCrashReports, false);
});

test('counts complete classic PCAP records and fails closed on truncation', () => {
  const capture = classicPcap([3, 7]);
  assert.equal(classicPcapPacketCount(capture), 2);
  assert.equal(classicPcapPacketCount(capture.subarray(0, -1)), null);
  assert.equal(classicPcapPacketCount(Buffer.from('not a pcap')), null);

  const evidence = passingEvidence({ pcap: capture.subarray(0, -1) });
  assert.equal(evidence.passed, false);
  assert.equal(evidence.checks.suppliedPcapIsComplete, false);
});

test('rejects unbounded or incorrectly typed evidence inputs', () => {
  assert.throws(
    () => passingEvidence({ deviceLog: 'not bytes' }),
    /bounded byte buffer/u
  );
  assert.throws(
    () => passingEvidence({ pcap: 'not bytes' }),
    /bounded byte buffer/u
  );
  assert.throws(
    () =>
      passingEvidence({
        reports: new Array(4_097).fill({ bytes: Buffer.alloc(0) }),
      }),
    /report count exceeds/u
  );
  assert.throws(
    () => passingEvidence({ secretValues: [] }),
    /at least one secret value/u
  );
});

test('both iOS evidence CLIs expose help without touching a device', () => {
  for (const script of [
    'scripts/ios/capture-crash-snapshot.mjs',
    'scripts/ios/collect-runtime-security-evidence.mjs',
  ]) {
    const result = spawnSync(process.execPath, [script, '--help'], {
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /usage:/u);
  }
});
