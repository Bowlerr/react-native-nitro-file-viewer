import assert from 'node:assert/strict';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';

import {
  EXACT_ANDROID_LIFECYCLE_FIXTURES,
  EXACT_ANDROID_LIFECYCLE_HOST,
  EXACT_ANDROID_LIFECYCLE_COMPONENT,
  assertAllowedAdbCommand,
  classifyPackageProcesses,
  collect,
  expectedRendererKind,
  extractLifecycleLinesFromHierarchy,
  findPackageCrashMarkers,
  filterPackageLogcat,
  parseFinalLifecycleHierarchy,
  parseLifecycleLine,
  runFixture,
  validateCompleteLifecycleResult,
  validateDevicePreconditions,
  validateRendererObservation,
  verifyExistingEvidenceDirectory,
  verifyLifecycleEvidence,
  wifiConnectedState,
} from '../scripts/repository/android/collect-lifecycle-performance-evidence.mjs';

const FINAL_FIELDS = {
  result: 'complete',
  run: 'release-01-writer',
  fixture: 'benchmark-document-50-pages.docx',
  cycles: '50',
  ready: '50',
  clear_calls: '50',
  unmounts: '50',
  fixture_cleanup_acks: '50',
  cache_zero_acks: '50',
  cleanup_failures: '0',
  errors: '0',
  process_pid: '4242',
  process_started_ms: '123456',
  duration_ms: '654321',
  native_cleanup_scope: 'known_viewer_cache_dirs',
};
const COLLECTOR_PATH = resolve(
  import.meta.dirname,
  '../scripts/repository/android/collect-lifecycle-performance-evidence.mjs'
);

function lifecycleLine(fields = FINAL_FIELDS) {
  return `NFV_LIFECYCLE ${Object.entries(fields)
    .map(([key, value]) => `${key}=${value}`)
    .join(' ')}`;
}

function rawReference(path, content = '') {
  return {
    path,
    bytes: Buffer.byteLength(content),
    sha256: createHash('sha256').update(content).digest('hex'),
  };
}

function procStatText(pid, startTicks, name = 'process with ) parenthesis') {
  return `${String(pid)} (${name}) S ${[
    ...Array(18).fill('0'),
    String(startTicks),
  ].join(' ')}\n`;
}

function installedIdentity() {
  return {
    bytes: EXACT_ANDROID_LIFECYCLE_HOST.apkBytes,
    sha256: EXACT_ANDROID_LIFECYCLE_HOST.apkSha256,
    paths: ['/data/app/example/base.apk'],
  };
}

function preconditions(timestamp = '2026-08-28T12:00:00.000Z') {
  return {
    timestamp,
    observationStartedAt: timestamp,
    passed: true,
    physicalDevice: true,
    identityMatches: true,
    airplaneMode: true,
    wifiEnabled: true,
    wifiConnected: true,
    awake: true,
    unlocked: true,
  };
}

class MemoryWriter {
  constructor() {
    this.files = new Map();
  }

  write(path, content) {
    const buffer = Buffer.isBuffer(content) ? content : Buffer.from(content);
    assert.equal(this.files.has(path), false, `duplicate write: ${path}`);
    this.files.set(path, buffer);
    return rawReference(path, buffer);
  }

  json(path, value) {
    return this.write(path, `${JSON.stringify(value, null, 2)}\n`);
  }
}

function fakeDeviceClient() {
  let running = false;
  let fixture = EXACT_ANDROID_LIFECYCLE_FIXTURES[0].id;
  let runId = 'release-01-text';
  let rendererActive = false;
  const commands = [];
  const text = (arguments_) => {
    assertAllowedAdbCommand(arguments_);
    commands.push(arguments_);
    const joined = arguments_.join(' ');
    if (joined === 'get-state') return 'device\n';
    if (joined === 'shell am force-stop nitrofileviewer.example.performance') {
      running = false;
      rendererActive = false;
      return '';
    }
    if (
      arguments_[0] === 'shell' &&
      arguments_[1] === 'am' &&
      arguments_[2] === 'start'
    ) {
      fixture = arguments_[8];
      runId = arguments_[11];
      running = true;
      rendererActive =
        expectedRendererKind(
          EXACT_ANDROID_LIFECYCLE_FIXTURES.find((item) => item.id === fixture)
        ) !== 'none';
      return 'Status: ok\n';
    }
    if (joined === 'shell ps -A -o PID,NAME') {
      if (!running) return 'PID NAME\n';
      const kind = expectedRendererKind(
        EXACT_ANDROID_LIFECYCLE_FIXTURES.find((item) => item.id === fixture)
      );
      const renderer =
        !rendererActive || kind === 'none'
          ? ''
          : kind === 'office'
            ? '5252 nitrofileviewer.example.performance:nitro_file_viewer_office\n'
            : '5252 nitrofileviewer.example.performance:nitro_file_viewer_pdf:service:nfv_pdf_fake\n';
      return `PID NAME\n4242 nitrofileviewer.example.performance\n${renderer}`;
    }
    if (/^shell cat \/proc\/(?:4242|5252)\/stat$/u.test(joined)) {
      const pid = joined.includes('/5252/') ? '5252' : '4242';
      const ticks = pid === '5252' ? '2234' : '1234';
      return `${pid} (process) S ${[...Array(18).fill('0'), ticks].join(
        ' '
      )}\n`;
    }
    if (joined === 'exec-out uiautomator dump /dev/tty') {
      const fields = {
        ...FINAL_FIELDS,
        fixture,
        run: runId,
        process_pid: '4242',
      };
      rendererActive = false;
      return `<hierarchy><node text="${lifecycleLine(fields)}" /></hierarchy>\n`;
    }
    const exact = new Map([
      ['shell dumpsys window policy', 'mShowingLockscreen=false\n'],
      ['shell dumpsys trust', 'deviceLocked=false\n'],
      ['shell dumpsys power', 'mWakefulness=Awake\n'],
      [
        'shell dumpsys wifi',
        'Wi-Fi is enabled\nmNetworkInfo [type: WIFI[], state: CONNECTED/CONNECTED]\n',
      ],
      [
        'shell ip -f inet addr show wlan0',
        'inet 192.0.2.36/24 scope global wlan0\n',
      ],
      ['shell settings get global airplane_mode_on', '1\n'],
      ['shell settings get global wifi_on', '1\n'],
      ['shell getprop ro.serialno', 'physical-serial\n'],
      ['shell getprop ro.boot.serialno', 'physical-serial\n'],
      ['shell getprop ro.product.model', 'Pixel 7a\n'],
      ['shell getprop ro.build.version.sdk', '36\n'],
      ['shell getprop ro.product.cpu.abi', 'arm64-v8a\n'],
      ['shell getprop ro.build.fingerprint', 'google/lynx/release\n'],
      ['shell getprop ro.kernel.qemu', '0\n'],
      ['shell date +%m-%d %H:%M:%S.000', '08-28 12:00:00.000\n'],
    ]);
    if (exact.has(joined)) return exact.get(joined);
    throw new Error(`unexpected fake ADB command: ${joined}`);
  };
  return { text, commands };
}

function runRecord(fixture, index) {
  const runId = `release-${String(index).padStart(2, '0')}-${fixture.slug}`;
  const rendererKind = expectedRendererKind(fixture);
  const rendererPid = rendererKind === 'none' ? null : 5000 + index;
  const rendererName =
    rendererKind === 'office'
      ? 'nitrofileviewer.example.performance:nitro_file_viewer_office'
      : rendererKind === 'pdf'
        ? 'nitrofileviewer.example.performance:nitro_file_viewer_pdf:service:nfv_pdf_test'
        : null;
  const rendererProcessTable = `PID NAME\n${String(4242 + index)} nitrofileviewer.example.performance\n${
    rendererName === null ? '' : `${String(rendererPid)} ${rendererName}\n`
  }`;
  const rendererProcStat =
    rendererPid === null ? null : procStatText(rendererPid, 2000 + index);
  return {
    index,
    fixture: { id: fixture.id, bytes: fixture.bytes, sha256: fixture.sha256 },
    runId,
    startedAt: '2026-08-28T12:00:00.000Z',
    completedAt: '2026-08-28T12:10:00.000Z',
    mainProcess: {
      pidBefore: 4242 + index,
      pidAfter: 4242 + index,
      startTicksBefore: 1000 + index,
      startTicksAfter: 1000 + index,
      quiescenceSamples: 3,
    },
    installedApkBefore: installedIdentity(),
    installedApkAfter: installedIdentity(),
    lifecycle: {
      result: 'complete',
      runId,
      fixture: fixture.id,
      cycles: 50,
      ready: 50,
      clearCalls: 50,
      unmounts: 50,
      fixtureCleanupAcks: 50,
      cacheZeroAcks: 50,
      cleanupFailures: 0,
      errors: 0,
      processPid: 4242 + index,
      processStartedMs: 123_456,
      durationMs: 654_321,
      nativeCleanupScope: 'known_viewer_cache_dirs',
    },
    rendererObservation: {
      expectedKind: rendererKind,
      observedName: rendererName,
      observedPid: rendererPid,
      observedStartTicks: rendererPid === null ? null : 2000 + index,
      procStat: rendererProcStat,
      procStatSha256:
        rendererProcStat === null
          ? null
          : createHash('sha256').update(rendererProcStat).digest('hex'),
      processTable: rendererProcessTable,
      processTableSha256: createHash('sha256')
        .update(rendererProcessTable)
        .digest('hex'),
      observedAt: '2026-08-28T12:05:00.000Z',
    },
    workers: {
      officeAbsentAfterResult: true,
      pdfAbsentAfterResult: true,
      unexpectedAbsent: true,
    },
    packageResidueReportedZero: true,
    crashMarkers: [],
    teardown: {
      mainAbsent: true,
      officeAbsent: true,
      pdfAbsent: true,
      unexpectedAbsent: true,
      stableSamples: 3,
    },
    preconditionsBefore: preconditions(),
    preconditionsAfter: preconditions('2026-08-28T12:10:00.000Z'),
    raw: Object.fromEntries(
      [
        'launch',
        'finalHierarchy',
        'logcat',
        'process',
        'preconditions',
        'teardown',
      ].map((kind) => [
        kind,
        rawReference(
          `raw/${String(index).padStart(2, '0')}-${fixture.slug}-${kind}.txt`
        ),
      ])
    ),
  };
}

function completeEvidence() {
  const collectorSha256 = createHash('sha256')
    .update(readFileSync(COLLECTOR_PATH))
    .digest('hex');
  return {
    schemaVersion: 1,
    result: 'PASSED',
    claim: 'ANDROID_EXACT_P_LIFECYCLE_OBSERVATION',
    generatedAt: '2026-08-28T13:00:00.000Z',
    collectionStartedAt: '2026-08-28T12:00:00.000Z',
    collectionCompletedAt: '2026-08-28T13:00:00.000Z',
    collector: {
      path: 'scripts/repository/android/collect-lifecycle-performance-evidence.mjs',
      sha256Before: collectorSha256,
      sha256After: collectorSha256,
    },
    exactHost: {
      apkBytes: EXACT_ANDROID_LIFECYCLE_HOST.apkBytes,
      apkSha256: EXACT_ANDROID_LIFECYCLE_HOST.apkSha256,
      applicationId: EXACT_ANDROID_LIFECYCLE_HOST.applicationId,
      activityClass: EXACT_ANDROID_LIFECYCLE_HOST.activityClass,
      activityComponent: EXACT_ANDROID_LIFECYCLE_HOST.activityComponent,
      retainedManifestSha256:
        EXACT_ANDROID_LIFECYCLE_HOST.retainedManifestSha256,
      installedApkInitial: installedIdentity(),
      installedApkFinal: installedIdentity(),
    },
    device: {
      identifierSha256: createHash('sha256')
        .update('physical-serial\0physical-serial')
        .digest('hex'),
      hardwareSerial: 'physical-serial',
      bootSerial: 'physical-serial',
      model: 'Pixel 7a',
      apiLevel: '36',
      abi: 'arm64-v8a',
      fingerprint: 'google/lynx/release',
      physical: true,
    },
    preconditions: {
      initial: preconditions(),
      final: preconditions('2026-08-28T13:00:00.000Z'),
    },
    runs: EXACT_ANDROID_LIFECYCLE_FIXTURES.map((fixture, index) =>
      runRecord(fixture, index + 1)
    ),
    performanceThresholdVerdict: 'NOT_EVALUATED',
    limitations: ['one', 'two', 'three', 'four'],
  };
}

test('parses one exact final lifecycle result from a UI hierarchy', () => {
  const line = lifecycleLine();
  const hierarchy = `<hierarchy><node text="${line}" content-desc="${line}" /></hierarchy>`;
  assert.deepEqual(extractLifecycleLinesFromHierarchy(hierarchy), [line]);
  assert.deepEqual(parseFinalLifecycleHierarchy(hierarchy), FINAL_FIELDS);
  assert.deepEqual(
    validateCompleteLifecycleResult(FINAL_FIELDS, {
      expectedFixture: FINAL_FIELDS.fixture,
      expectedRunId: FINAL_FIELDS.run,
      expectedMainPid: 4242,
    }),
    {
      result: 'complete',
      runId: FINAL_FIELDS.run,
      fixture: FINAL_FIELDS.fixture,
      cycles: 50,
      ready: 50,
      clearCalls: 50,
      unmounts: 50,
      fixtureCleanupAcks: 50,
      cacheZeroAcks: 50,
      cleanupFailures: 0,
      errors: 0,
      processPid: 4242,
      processStartedMs: 123_456,
      durationMs: 654_321,
      nativeCleanupScope: 'known_viewer_cache_dirs',
    }
  );
});

test('rejects duplicate, unknown, and missing lifecycle fields', () => {
  assert.throws(
    () => parseLifecycleLine(`${lifecycleLine()} ready=50`),
    /duplicates ready/u
  );
  assert.throws(
    () => parseLifecycleLine(`${lifecycleLine()} invented=1`),
    /unknown=.*invented/u
  );
  const missing = { ...FINAL_FIELDS };
  delete missing.cache_zero_acks;
  assert.throws(() => parseLifecycleLine(lifecycleLine(missing)), /missing=/u);
});

test('rejects multiple final result nodes and process or cleanup drift', () => {
  const first = lifecycleLine();
  const second = lifecycleLine({ ...FINAL_FIELDS, run: 'release-02-writer' });
  assert.throws(
    () =>
      parseFinalLifecycleHierarchy(
        `<hierarchy><node text="${first}"/><node text="${second}"/></hierarchy>`
      ),
    /2 lifecycle result nodes/u
  );
  assert.throws(
    () =>
      validateCompleteLifecycleResult(
        { ...FINAL_FIELDS, cache_zero_acks: '49' },
        {
          expectedFixture: FINAL_FIELDS.fixture,
          expectedRunId: FINAL_FIELDS.run,
          expectedMainPid: 4242,
        }
      ),
    /cache_zero_acks must equal 50/u
  );
  assert.throws(
    () =>
      validateCompleteLifecycleResult(FINAL_FIELDS, {
        expectedFixture: FINAL_FIELDS.fixture,
        expectedRunId: FINAL_FIELDS.run,
        expectedMainPid: 9999,
      }),
    /process PID changed/u
  );
});

test('requires exact physical identity and read-only offline preconditions', () => {
  const expected = {
    hardwareSerial: 'physical-serial',
    bootSerial: 'physical-serial',
    model: 'Pixel 7a',
    apiLevel: '36',
    abi: 'arm64-v8a',
    fingerprint: 'google/lynx/release',
  };
  const snapshot = {
    ...expected,
    qemu: false,
    airplaneMode: true,
    wifiEnabled: true,
    wifiConnected: true,
    awake: true,
    unlocked: true,
  };
  assert.deepEqual(validateDevicePreconditions(snapshot, expected), []);
  const errors = validateDevicePreconditions(
    {
      ...snapshot,
      bootSerial: 'wrong',
      qemu: true,
      airplaneMode: false,
      unlocked: false,
    },
    expected
  ).join('\n');
  assert.match(errors, /boot serial/u);
  assert.match(errors, /physical/u);
  assert.match(errors, /airplane mode/u);
  assert.match(errors, /unlocked/u);
});

test('attributes fatal, native-signal, and ANR markers to the package only', () => {
  const logcat = `FATAL EXCEPTION: main
Process: nitrofileviewer.example.performance, PID: 42
Fatal signal 11 (SIGSEGV)
pid: 43, tid: 44, name: worker  >>> nitrofileviewer.example.performance:nitro_file_viewer_office <<<
ANR in nitrofileviewer.example.performance
FATAL EXCEPTION: unrelated
Process: another.package, PID: 99
`;
  assert.deepEqual(
    findPackageCrashMarkers(logcat).map((marker) => marker.kind),
    ['fatal-exception', 'fatal-signal', 'anr']
  );
  assert.deepEqual(findPackageCrashMarkers('ordinary package output'), []);
});

test('verifies six exact runs and refuses any performance threshold claim', () => {
  const evidence = completeEvidence();
  assert.deepEqual(verifyLifecycleEvidence(evidence), []);

  const injected = structuredClone(evidence);
  injected.runs[0].lifecycle.invented = true;
  injected.runs[0].raw.invented = rawReference('raw/invented.txt');
  injected.preconditions.initial.wifiConnected = 'yes';
  const schemaErrors = verifyLifecycleEvidence(injected).join('\n');
  assert.match(schemaErrors, /lifecycle result fields are not exact/u);
  assert.match(schemaErrors, /raw references.*fields are not exact/u);
  assert.match(schemaErrors, /top-level preconditions are invalid/u);

  evidence.runs[1].runId = evidence.runs[0].runId;
  evidence.runs[2].lifecycle.ready = 49;
  evidence.runs[3].teardown.pdfAbsent = false;
  evidence.runs[4].crashMarkers.push({ kind: 'anr', line: 8 });
  evidence.runs[5].fixture.sha256 = 'f'.repeat(64);
  evidence.performanceThresholdVerdict = 'PASSED';
  const errors = verifyLifecycleEvidence(evidence).join('\n');
  assert.match(errors, /duplicated/u);
  assert.match(errors, /incomplete/u);
  assert.match(errors, /teardown failed/u);
  assert.match(errors, /crash, ANR, or fatal/u);
  assert.match(errors, /fixture identity/u);
  assert.match(errors, /must not make a performance threshold verdict/u);
});

test('strict Wi-Fi parser needs affirmative connectivity and a non-link-local address', () => {
  const address =
    '3: wlan0: <UP>\n    inet 192.0.2.36/24 brd 192.0.2.255 scope global wlan0\n';
  assert.equal(
    wifiConnectedState(
      address,
      'Wi-Fi is enabled\nmNetworkInfo [type: WIFI[], state: CONNECTED/CONNECTED]'
    ),
    true
  );
  assert.equal(
    wifiConnectedState(address, 'Wi-Fi is enabled, not connected'),
    false
  );
  assert.equal(
    wifiConnectedState(
      'inet 169.254.1.4/16 scope link wlan0',
      'Wi-Fi is enabled\nconnected to test'
    ),
    false
  );
  assert.equal(wifiConnectedState(address, 'Wi-Fi state unknown'), false);
});

test('tracks main, Office, dynamic isolated PDF, and unexpected package processes', () => {
  assert.deepEqual(
    classifyPackageProcesses([
      { pid: 1, name: 'nitrofileviewer.example.performance' },
      {
        pid: 2,
        name: 'nitrofileviewer.example.performance:nitro_file_viewer_office',
      },
      {
        pid: 3,
        name: 'nitrofileviewer.example.performance:nitro_file_viewer_pdf:service:nfv_pdf_abc',
      },
      { pid: 4, name: 'nitrofileviewer.example.performance:invented' },
    ]),
    {
      main: [1],
      office: [2],
      pdf: [3],
      unexpected: [
        { pid: 4, name: 'nitrofileviewer.example.performance:invented' },
      ],
    }
  );
});

test('renderer observation rejects wrong, missing, multiple, and unexpected workers', () => {
  const pdfFixture = EXACT_ANDROID_LIFECYCLE_FIXTURES[2];
  const observation = (lines, overrides = {}) => {
    const processTable = `PID NAME\n4242 nitrofileviewer.example.performance\n${lines.join('\n')}\n`;
    const procStat = procStatText(5252, 2234);
    return {
      expectedKind: 'pdf',
      observedName:
        'nitrofileviewer.example.performance:nitro_file_viewer_pdf:service:nfv_pdf_test',
      observedPid: 5252,
      observedStartTicks: 2234,
      procStat,
      procStatSha256: createHash('sha256').update(procStat).digest('hex'),
      processTable,
      processTableSha256: createHash('sha256')
        .update(processTable)
        .digest('hex'),
      observedAt: '2026-08-28T12:05:00.000Z',
      ...overrides,
    };
  };
  assert.doesNotThrow(() =>
    validateRendererObservation(
      observation([
        '5252 nitrofileviewer.example.performance:nitro_file_viewer_pdf:service:nfv_pdf_test',
      ]),
      pdfFixture
    )
  );
  for (const invalid of [
    observation([], {
      observedName: null,
      observedPid: null,
      observedStartTicks: null,
      procStat: null,
      procStatSha256: null,
    }),
    observation([
      '5252 nitrofileviewer.example.performance:nitro_file_viewer_office',
    ]),
    observation([
      '5252 nitrofileviewer.example.performance:nitro_file_viewer_pdf:service:nfv_pdf_test',
      '5253 nitrofileviewer.example.performance:nitro_file_viewer_pdf:service:nfv_pdf_second',
    ]),
    observation([
      '5252 nitrofileviewer.example.performance:nitro_file_viewer_pdf:service:nfv_pdf_test',
      '6000 nitrofileviewer.example.performance:invented',
    ]),
  ]) {
    assert.throws(
      () => validateRendererObservation(invalid, pdfFixture),
      /renderer|worker|unexpected/u
    );
  }
  assert.throws(
    () =>
      validateRendererObservation(
        observation(
          [
            '5252 nitrofileviewer.example.performance:nitro_file_viewer_pdf:service:nfv_pdf_test',
          ],
          { observedStartTicks: 9999 }
        ),
        pdfFixture
      ),
    /start ticks disagree/u
  );
  const noneFixture = EXACT_ANDROID_LIFECYCLE_FIXTURES[0];
  assert.throws(
    () =>
      validateRendererObservation(
        observation(
          [
            '5252 nitrofileviewer.example.performance:nitro_file_viewer_pdf:service:nfv_pdf_test',
          ],
          { expectedKind: 'none' }
        ),
        noneFixture
      ),
    /no-renderer/u
  );
});

test('filters real threadtime/events crash context and finds package-suffixed crashes', () => {
  const logcat = `08-28 12:01:02.003  100  101 I ActivityTaskManager: ordinary unrelated line
08-28 12:01:02.004  100  101 I ActivityManager: Start proc nitrofileviewer.example.performance for activity
08-28 12:01:03.005 4242 4243 E AndroidRuntime: FATAL EXCEPTION: binder
08-28 12:01:03.006 4242 4243 E AndroidRuntime: Process: nitrofileviewer.example.performance:nitro_file_viewer_pdf:service:nfv_pdf_abc, PID: 4242
08-28 12:01:04.007  100  101 I am_crash: [4242,0,nitrofileviewer.example.performance:nitro_file_viewer_pdf]
`;
  const filtered = filterPackageLogcat(logcat);
  assert.match(filtered, /FATAL EXCEPTION/u);
  assert.match(filtered, /am_crash/u);
  assert.deepEqual(
    findPackageCrashMarkers(filtered).map((marker) => marker.kind),
    ['fatal-exception', 'crash']
  );
});

test('ADB command gate is an exact read-and-app-lifecycle allowlist', () => {
  const successPathShapes = [
    ['get-state'],
    ['shell', 'ps', '-A', '-o', 'PID,NAME'],
    ['shell', 'dumpsys', 'window', 'policy'],
    ['shell', 'dumpsys', 'trust'],
    ['shell', 'dumpsys', 'power'],
    ['shell', 'dumpsys', 'wifi'],
    ['shell', 'ip', '-f', 'inet', 'addr', 'show', 'wlan0'],
    ['shell', 'settings', 'get', 'global', 'airplane_mode_on'],
    ['shell', 'settings', 'get', 'global', 'wifi_on'],
    ...[
      'ro.serialno',
      'ro.boot.serialno',
      'ro.product.model',
      'ro.build.version.sdk',
      'ro.product.cpu.abi',
      'ro.build.fingerprint',
      'ro.kernel.qemu',
    ].map((property) => ['shell', 'getprop', property]),
    ['shell', 'date', '+%m-%d %H:%M:%S.000'],
    ['shell', 'pm', 'path', 'nitrofileviewer.example.performance'],
    ['exec-out', 'cat', '/data/app/~~abc/package/base.apk'],
    ['shell', 'cat', '/proc/4242/stat'],
    ['exec-out', 'uiautomator', 'dump', '/dev/tty'],
    ['shell', 'am', 'force-stop', 'nitrofileviewer.example.performance'],
    [
      'shell',
      'am',
      'start',
      '-W',
      '-n',
      EXACT_ANDROID_LIFECYCLE_COMPONENT,
      '--es',
      'nitroPerformanceFixture',
      EXACT_ANDROID_LIFECYCLE_FIXTURES[0].id,
      '--es',
      'nitroPerformanceRunId',
      'release-01-text',
    ],
    [
      'logcat',
      '-b',
      'main',
      '-b',
      'events',
      '-b',
      'system',
      '-b',
      'crash',
      '-v',
      'threadtime',
      '-T',
      '08-28 12:00:00.000',
    ],
  ];
  for (const shape of successPathShapes) {
    assert.doesNotThrow(() => assertAllowedAdbCommand(shape), shape.join(' '));
  }
  for (const command of [
    ['install', '/tmp/app.apk'],
    ['install-multiple', 'base.apk', 'split.apk'],
    ['shell', 'cmd', 'connectivity', 'airplane-mode', 'enable'],
    ['shell', 'cmd', 'wifi', 'set-wifi-enabled', 'enabled'],
    ['shell', 'wm', 'dismiss-keyguard'],
    ['shell', 'settings', 'put', 'global', 'airplane_mode_on', '1'],
  ]) {
    assert.throws(() => assertAllowedAdbCommand(command), /not allowlisted/u);
  }
});

test('launch component is bound to the retained exact-host manifest identity', () => {
  const manifestPath = resolve(
    import.meta.dirname,
    '../.artifacts/performance/android-exact-p-performance-host-20260829-a/android/manifest/AndroidManifest.xml'
  );
  const manifest = readFileSync(manifestPath, 'utf8');
  const manifestSha256 = createHash('sha256').update(manifest).digest('hex');
  assert.equal(
    manifestSha256,
    EXACT_ANDROID_LIFECYCLE_HOST.retainedManifestSha256
  );
  assert.match(
    manifest,
    /<manifest[^>]*\bpackage="nitrofileviewer\.example\.performance"/u
  );
  assert.match(
    manifest,
    /<activity\s+[\s\S]*?android:name="nitrofileviewer\.example\.MainActivity"/u
  );
  assert.equal(
    EXACT_ANDROID_LIFECYCLE_COMPONENT,
    'nitrofileviewer.example.performance/nitrofileviewer.example.MainActivity'
  );
});

test('fake ADB executes the complete runFixture and collection success paths', async () => {
  const expectedDevice = {
    hardwareSerial: 'physical-serial',
    bootSerial: 'physical-serial',
    model: 'Pixel 7a',
    apiLevel: '36',
    abi: 'arm64-v8a',
    fingerprint: 'google/lynx/release',
  };
  const installed = installedIdentity();
  const fixtureFamilies = [
    { fixture: EXACT_ANDROID_LIFECYCLE_FIXTURES[0], index: 1 },
    { fixture: EXACT_ANDROID_LIFECYCLE_FIXTURES[2], index: 3 },
    { fixture: EXACT_ANDROID_LIFECYCLE_FIXTURES[3], index: 4 },
  ];
  for (const { fixture, index } of fixtureFamilies) {
    const runClient = fakeDeviceClient();
    const runWriter = new MemoryWriter();
    const runId = `release-${String(index).padStart(2, '0')}-${fixture.slug}`;
    const record = await runFixture({
      client: runClient,
      expectedDevice,
      fixture,
      index,
      runId,
      timeoutMs: 60_000,
      writer: runWriter,
      dependencies: {
        installedHostIdentity: async () => installed,
        startLogcatCapture: () => ({
          stop: async () =>
            Buffer.from(
              '08-28 12:00:01.000 4242 4242 I NFV: nitrofileviewer.example.performance lifecycle complete\n'
            ),
        }),
      },
    });
    assert.equal(record.lifecycle.result, 'complete');
    assert.equal(
      record.rendererObservation.expectedKind,
      expectedRendererKind(fixture)
    );
    assert.equal(record.teardown.pdfAbsent, true);
    assert.equal(record.teardown.unexpectedAbsent, true);
    assert.equal(runWriter.files.size, 7);
  }

  const collectionClient = fakeDeviceClient();
  const collectionWriter = new MemoryWriter();
  const evidence = await collect(
    {
      adb: 'unused',
      apk: '/unused/exact.apk',
      port: undefined,
      runId: 'release',
      serial: 'physical-serial',
      timeoutMs: 60_000,
      expectedDevice,
    },
    collectionWriter,
    {
      client: collectionClient,
      verifyLocalHost: async () => {},
      installedHostIdentity: async () => installed,
      runFixture: async ({ fixture: current, index }) =>
        runRecord(current, index),
    }
  );
  assert.equal(evidence.result, 'PASSED');
  assert.equal(evidence.runs.length, 6);
  assert.equal(collectionWriter.files.has('evidence.json'), true);
  assert.equal(collectionWriter.files.has('REPORT.md'), true);
});

test('replays exact evidence references, modes, hashes, and SHA256SUMS inventory', async () => {
  const root = mkdtempSync(join(tmpdir(), 'nfv-lifecycle-evidence-'));
  try {
    chmodSync(root, 0o700);
    const evidence = completeEvidence();
    mkdirSync(join(root, 'raw'), { mode: 0o700 });
    mkdirSync(join(root, 'runs'), { mode: 0o700 });
    chmodSync(join(root, 'raw'), 0o700);
    chmodSync(join(root, 'runs'), 0o700);
    const writeArtifact = (path, content) => {
      writeFileSync(join(root, path), content, { mode: 0o600 });
      chmodSync(join(root, path), 0o600);
      return rawReference(path, content);
    };
    for (const run of evidence.runs) {
      const prefix = `raw/${String(run.index).padStart(2, '0')}-${EXACT_ANDROID_LIFECYCLE_FIXTURES[run.index - 1].slug}`;
      const finalFields = {
        result: 'complete',
        run: run.runId,
        fixture: run.fixture.id,
        cycles: '50',
        ready: '50',
        clear_calls: '50',
        unmounts: '50',
        fixture_cleanup_acks: '50',
        cache_zero_acks: '50',
        cleanup_failures: '0',
        errors: '0',
        process_pid: String(run.mainProcess.pidBefore),
        process_started_ms: String(run.lifecycle.processStartedMs),
        duration_ms: String(run.lifecycle.durationMs),
        native_cleanup_scope: 'known_viewer_cache_dirs',
      };
      const hierarchy = `<hierarchy><node text="${lifecycleLine(finalFields)}" /></hierarchy>\n`;
      const logcat = `08-28 12:01:02.004  100  101 I ActivityManager: nitrofileviewer.example.performance lifecycle complete\n`;
      const processTable = `PID NAME\n${String(run.mainProcess.pidBefore)} nitrofileviewer.example.performance\n`;
      const teardownProcessTable = 'PID NAME\n';
      const mainProcStat = procStatText(
        run.mainProcess.pidBefore,
        run.mainProcess.startTicksBefore
      );
      const process = `${JSON.stringify(
        {
          logcatBoundary: {
            source: 'device-wall-clock',
            cursor: '08-28 11:59:59.000',
            observationStartedAt: '2026-08-28T11:59:59.000Z',
            observedAt: '2026-08-28T11:59:59.500Z',
          },
          before: {
            pid: run.mainProcess.pidBefore,
            startTicks: run.mainProcess.startTicksBefore,
            procStat: mainProcStat,
            procStatSha256: createHash('sha256')
              .update(mainProcStat)
              .digest('hex'),
            processTable,
            processTableSha256: createHash('sha256')
              .update(processTable)
              .digest('hex'),
          },
          after: {
            pid: run.mainProcess.pidAfter,
            startTicks: run.mainProcess.startTicksAfter,
            procStat: mainProcStat,
            procStatSha256: createHash('sha256')
              .update(mainProcStat)
              .digest('hex'),
            processTable,
            processTableSha256: createHash('sha256')
              .update(processTable)
              .digest('hex'),
          },
          knownProcesses: {
            officeAfterResult: [],
            pdfAfterResult: [],
            unexpectedAfterResult: [],
          },
          rendererObservation: run.rendererObservation,
        },
        null,
        2
      )}\n`;
      const preconditionRaw = `${JSON.stringify(
        {
          before: run.preconditionsBefore,
          after: run.preconditionsAfter,
        },
        null,
        2
      )}\n`;
      const teardown = `${JSON.stringify(
        {
          stableSamples: 3,
          mainPids: [],
          officePids: [],
          pdfPids: [],
          unexpected: [],
          processTable: teardownProcessTable,
          processTableSha256: createHash('sha256')
            .update(teardownProcessTable)
            .digest('hex'),
        },
        null,
        2
      )}\n`;
      run.raw = {
        launch: writeArtifact(`${prefix}-launch.txt`, 'Status: ok\n'),
        finalHierarchy: writeArtifact(
          `${prefix}-final-hierarchy.xml`,
          hierarchy
        ),
        logcat: writeArtifact(`${prefix}-logcat.txt`, logcat),
        process: writeArtifact(`${prefix}-process.json`, process),
        preconditions: writeArtifact(
          `${prefix}-preconditions.json`,
          preconditionRaw
        ),
        teardown: writeArtifact(`${prefix}-teardown.json`, teardown),
      };
    }
    const writeStructuredEvidence = () => {
      for (const run of evidence.runs) {
        const path = `runs/${String(run.index).padStart(2, '0')}-${EXACT_ANDROID_LIFECYCLE_FIXTURES[run.index - 1].slug}.json`;
        writeFileSync(join(root, path), `${JSON.stringify(run, null, 2)}\n`, {
          mode: 0o600,
        });
        chmodSync(join(root, path), 0o600);
      }
      writeFileSync(
        join(root, 'evidence.json'),
        `${JSON.stringify(evidence, null, 2)}\n`,
        { mode: 0o600 }
      );
      chmodSync(join(root, 'evidence.json'), 0o600);
    };
    const writeLedger = () => {
      const paths = [
        'evidence.json',
        ...evidence.runs
          .flatMap((run) =>
            Object.values(run.raw).map((reference) => reference.path)
          )
          .sort(),
        ...evidence.runs.map(
          (run) =>
            `runs/${String(run.index).padStart(2, '0')}-${EXACT_ANDROID_LIFECYCLE_FIXTURES[run.index - 1].slug}.json`
        ),
      ];
      const ledger = `${paths
        .map((path) => {
          const digest = createHash('sha256')
            .update(readFileSync(join(root, path)))
            .digest('hex');
          return `${digest}  ${path}`;
        })
        .join('\n')}\n`;
      writeFileSync(join(root, 'SHA256SUMS'), ledger, { mode: 0o600 });
      chmodSync(join(root, 'SHA256SUMS'), 0o600);
    };
    writeStructuredEvidence();
    writeLedger();
    assert.equal(
      (await verifyExistingEvidenceDirectory(root)).result,
      'PASSED'
    );
    const tampered = evidence.runs[0].raw.launch.path;
    writeFileSync(join(root, tampered), 'Status: no\n');
    chmodSync(join(root, tampered), 0o600);
    evidence.runs[0].raw.launch = rawReference(tampered, 'Status: no\n');
    writeStructuredEvidence();
    writeLedger();
    await assert.rejects(
      verifyExistingEvidenceDirectory(root),
      /raw launch is not successful/u
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('collector retains no performance threshold claim', () => {
  const source = readFileSync(
    resolve(
      import.meta.dirname,
      '../scripts/repository/android/collect-lifecycle-performance-evidence.mjs'
    ),
    'utf8'
  );
  assert.match(source, /performanceThresholdVerdict: 'NOT_EVALUATED'/u);
});
