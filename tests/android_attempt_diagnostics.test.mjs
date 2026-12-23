import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import {
  ANDROID_ATTEMPT_DIAGNOSTIC_LIMITS as LIMITS,
  captureAndroidAttemptDiagnostics,
  normalizeAndroidExitTimestamp,
} from '../scripts/e2e/android-attempt-diagnostics.mjs';

const APP = 'nitrofileviewer.example';
const WORKER = `${APP}:nitro_file_viewer_office`;
const DRIVER = 'dev.mobile.maestro';
const NAMES = [APP, WORKER, DRIVER, `${DRIVER}.test`];
const SECRET = 'do-not-retain-password-文書-🔐';
const URI = 'content://private/report-with-sensitive-title';
const NOW = 1_788_816_000_000;
const NONCE = 'a'.repeat(32);
const ok = (stdout = '') => ({ status: 0, stdout, stderr: '' });
const workerLine = ({ event = 'client_kill_intent', emitterPid = 101,
  workerPid = 102, clientPid = 101, backendId = 7, operation = 1,
  requestId = 9, elapsedMs = 12345 } = {}) =>
  `1788816000.123 ${emitterPid} ${emitterPid} I NFVWorkerExit: v=1 event=${event} workerPid=${workerPid} clientPid=${clientPid} backendId=${backendId} operation=${operation} requestId=${requestId} elapsedMs=${elapsedMs}\n`;
function metadata(pid) {
  const fields = ['S', '1', ...Array(17).fill('0'), '987654321'];
  return `${pid} (${SECRET}) ${fields.join(' ')}\nName:\t${SECRET}\nPid:\t${pid}\nUid:\t10123\t10123\t10123\t10123\n`;
}
function exitRecord(
  packageName,
  {
    index = 0,
    timestamp = '2026-09-07 20:40:01.000',
    pid = 101,
    realUid = 10123,
    packageUid = 10123,
    definingUid = 0,
    reason = 6,
    status = 0,
  } = {}
) {
  return `  ApplicationExitInfo #${index}:\n    ${timestamp === null ? '' : `timestamp=${timestamp} `}pid=${pid} realUid=${realUid} packageUid=${packageUid} definingUid=${definingUid} user=0\n    process=${packageName} reason=${reason} (ANR) subreason=0 (UNKNOWN) status=${status}\n    importance=100 pss=4.0MB rss=8.0MB description=${SECRET} ${URI} state=empty trace=${URI}\n`;
}
function exitDump(packageName, options) {
  return `${exitFrame(packageName.split(':')[0])}${exitRecord(packageName, options)}`;
}
function exitFrame(packageName) {
  return `ACTIVITY MANAGER PROCESS EXIT INFO (dumpsys activity exit-info)\nLast Timestamp of Persistence Into Persistent Storage: 2026-09-07 20:40:01.000\n  package: ${packageName}\n   Historical Process Exit for uid=10123\n`;
}
function fixture({
  pids = { [APP]: 101, [WORKER]: 102 },
  override = () => undefined,
} = {}) {
  const calls = [];
  const runSelectedAdb = (args, options) => {
    calls.push({ args, options });
    const custom = override(args, options, calls.length);
    if (custom !== undefined) return custom;
    if (args[1] === 'pidof')
      return pids[args[2]]
        ? ok(`${pids[args[2]]}\n`)
        : { status: 1, stdout: '', stderr: '' };
    if (args[1] === 'cat') return ok(metadata(Number(args[2].split('/')[2])));
    if (args[0] === 'logcat') {
      if (args.includes('main')) return ok('');
      const pid = args[args.indexOf('--pid') + 1];
      return ok(
        `1788816000.123 ${pid} ${pid} E AndroidRuntime: FATAL EXCEPTION: ${SECRET} ${URI}\n`
      );
    }
    if (args.at(-1) === 'activities')
      return ok(
        `ACTIVITY MANAGER ACTIVITIES (dumpsys activity activities)\n mResumedActivity: ActivityRecord{aa u0 ${APP}/.MainActivity t2}\n Intent { dat=${URI} extras=${SECRET} }\n unrelated.package/.PrivateActivity\n`
      );
    if (args[3] === 'exit-info') return ok(exitDump(args[4]));
    throw new Error(`Unexpected fake command ${SECRET}`);
  };
  return { calls, runSelectedAdb };
}
function capture(fake = fixture(), options = {}) {
  return captureAndroidAttemptDiagnostics({
    runSelectedAdb: fake.runSelectedAdb,
    phase: 'after-maestro',
    attempt: 1,
    now: () => NOW,
    ...options,
  });
}

function clockFixture(clockOutputs = ['1788816000+0000\n', '1788816000+0000\n'], options = {}) {
  let clockIndex = 0;
  return fixture({
    ...options,
    override(args, queryOptions, count) {
      if (args[1] === 'date') return ok(clockOutputs[clockIndex++]);
      return options.override?.(args, queryOptions, count);
    },
  });
}

test('v4 brackets the selected session with two sanitized clock probes', () => {
  const fake = clockFixture();
  const result = capture(fake, { phase: 'before-maestro', attemptNonce: NONCE });
  assert.equal(result.schemaVersion, 4);
  assert.equal(result.captureComplete, true);
  assert.equal(result.commandCount, fake.calls.length);
  assert.equal(fake.calls[0].args.join(' '), 'shell date +%s%z');
  assert.equal(fake.calls.at(-1).args.join(' '), 'shell date +%s%z');
  assert.equal(result.clockCalibration.status, 'ok');
  assert.deepEqual(
    [result.clockCalibration.offsetMinMs, result.clockCalibration.offsetMaxMs],
    [0, 999]
  );
  assert.equal(result.clockCalibration.timezoneOffsetMinutes, 0);
  assert.equal(JSON.stringify(result).includes(SECRET), false);
  assert.equal(JSON.stringify(result).includes(URI), false);
});

for (const [name, outputs] of [
  ['malformed', [SECRET, '1788816000+0000\n']],
  ['timezone change', ['1788816000+0000\n', '1788816000+0100\n']],
  ['offset disagreement', ['1788816000+0000\n', '1788816002+0000\n']],
]) {
  test(`v3 fails closed on ${name}`, () => {
    const result = capture(clockFixture(outputs), {
      phase: 'before-maestro',
      attemptNonce: NONCE,
    });
    assert.equal(result.captureComplete, false);
    assert.equal(result.clockCalibration.status, 'unusable');
    assert.equal(JSON.stringify(result).includes(SECRET), false);
  });
}

for (const [name, command] of [
  ['nonzero', { status: 1, stdout: '', stderr: SECRET }],
  [
    'truncated',
    { status: 0, stdout: '1788816000+0000\n'.repeat(5_000), stderr: '' },
  ],
]) {
  test(`v3 rejects ${name} date output without retaining it`, () => {
    const fake = fixture({
      override(args) {
        if (args[1] === 'date') return command;
      },
    });
    const result = capture(fake, {
      phase: 'before-maestro',
      attemptNonce: NONCE,
    });
    assert.equal(result.captureComplete, false);
    assert.equal(result.clockCalibration.status, 'unusable');
    assert.equal(result.clockCalibration.samples[0].status, 'command-failed');
    assert.equal(JSON.stringify(result).includes(SECRET), false);
  });
}

test('v3 rejects a wall jump and excessive clock RTT without retaining output', () => {
  let wallCalls = 0;
  const wall = capture(clockFixture(), {
    phase: 'before-maestro',
    attemptNonce: NONCE,
    now: () => NOW + (wallCalls++ >= 2 ? 1_000 : 0),
  });
  assert.equal(wall.clockCalibration.samples[0].status, 'wall-jump');
  assert.equal(wall.captureComplete, false);
  let monotonic = 0;
  const slow = capture(clockFixture(), {
    phase: 'before-maestro',
    attemptNonce: NONCE,
    monotonicNow: () => (monotonic += 400),
  });
  assert.equal(slow.clockCalibration.samples[0].status, 'rtt-exceeded');
  assert.equal(slow.captureComplete, false);
});

test('v3 binds prior PID to UID and process start ticks, not PID alone', () => {
  const fake = clockFixture(undefined, { pids: { [WORKER]: 102 } });
  const before = capture(fake, { phase: 'before-maestro', attemptNonce: NONCE });
  const after = capture(clockFixture(undefined, { pids: { [WORKER]: 102 } }), {
    attemptNonce: NONCE,
    previousSnapshot: before,
  });
  assert.equal(after.previousSnapshotStatus, 'accepted');
  assert.equal(after.processes[1].identityComparison, 'same-process');
  const changed = structuredClone(before);
  changed.processes[1].metadata.startTicks = '987654322';
  const reused = capture(clockFixture(undefined, { pids: { [WORKER]: 102 } }), {
    attemptNonce: NONCE,
    previousSnapshot: changed,
  });
  assert.equal(reused.processes[1].identityComparison, 'pid-reused');
  changed.attemptNonce = 'b'.repeat(32);
  const rejected = capture(clockFixture(undefined, { pids: { [WORKER]: 102 } }), {
    attemptNonce: NONCE,
    previousSnapshot: changed,
  });
  assert.equal(rejected.previousSnapshotStatus, 'rejected');
  assert.equal(rejected.captureComplete, false);
});

test('v4 stays within 23 selected commands, 18 seconds, and 64 KiB streams', () => {
  const pids = Object.fromEntries(NAMES.map((name, index) => [name, index + 101]));
  const before = capture(clockFixture(undefined, { pids }), {
    phase: 'before-maestro',
    attemptNonce: NONCE,
  });
  const previous = structuredClone(before);
  previous.processes.forEach((process, index) => {
    process.pid = index + 201;
    process.metadata.pid = index + 201;
  });
  const fake = clockFixture(undefined, { pids });
  const result = capture(fake, { attemptNonce: NONCE, previousSnapshot: previous });
  assert.equal(result.commandCount, LIMITS.maximumCommands);
  assert.equal(LIMITS.maximumCommands, 23);
  assert.equal(LIMITS.captureTimeoutMs, 18_000);
  assert(fake.calls.every(({ options }) =>
    options.timeout <= 750 && options.maxBuffer === 64 * 1024
  ));
  assert.equal(fake.calls.at(-2).args.join(' '),
    'logcat -d -b main -v epoch -t 128 NFVWorkerExit:I *:S');
});

test('v2 retains its 17-second query envelope without a main-buffer read', () => {
  let calls = 0;
  let first = true;
  const result = capture(fixture(), {
    monotonicNow: () => first ? (first = false, 0) : 17_000,
    runSelectedAdb() { calls += 1; return ok(); },
  });
  assert.equal(result.schemaVersion, 2);
  assert.equal(result.commandCount, 0);
  assert.equal(calls, 0);
  assert.equal(result.budgetExhausted, true);
  assert.equal(Object.hasOwn(result, 'workerLog'), false);
});

test('v4 retains typed client and worker lifecycle markers without raw text', () => {
  const events = [
    workerLine(),
    workerLine({ event: 'worker_open_start', emitterPid: 102 }),
    workerLine({ event: 'worker_open_complete', emitterPid: 102 }),
    workerLine({ event: 'worker_close_start', emitterPid: 102, operation: 11 }),
    workerLine({ event: 'worker_close_complete', emitterPid: 102, operation: 11 }),
    workerLine({ event: 'service_create', emitterPid: 102, clientPid: 0,
      backendId: 0, operation: 0, requestId: 0 }),
    workerLine({ event: 'service_kill_intent', emitterPid: 102, clientPid: 0,
      backendId: 0, operation: 0, requestId: 0 }),
    workerLine({ event: 'client_kill_intent', operation: 0, requestId: 0 }),
    ...['client_disconnect', 'client_binding_died', 'client_close',
      'client_unbind'].map((event) => workerLine({
        event, operation: 0, requestId: 0,
      })),
    workerLine({ event: 'client_timeout' }),
    workerLine({ event: 'client_timeout', operation: 1, requestId: 0 }),
  ].join('');
  const fake = clockFixture(undefined, {
    override(args) {
      if (args.includes('main')) return ok(events);
    },
  });
  const result = capture(fake, { attemptNonce: NONCE });
  assert.equal(result.captureComplete, true);
  assert.equal(result.workerLog.status, 'ok');
  assert.equal(result.workerLog.observation.observedMarkerCount, 14);
  assert.equal(result.workerLog.observation.observedMarkers[0].emitterIdentity.status,
    'current-candidate');
  assert.equal(result.workerLog.observation.observedMarkers[0].emitterIdentity.uid,
    10123);
  assert.equal(result.workerLog.observation.observedMarkers[0].timestampEpochMillis,
    NOW + 123);
  assert.equal(result.coverage.workerMainBufferRecordsAreNotAttemptAttributed,
    true);
  assert.equal(JSON.stringify(result).includes(SECRET), false);
  assert.equal(JSON.stringify(result).includes(URI), false);
});

test('v4 malformed or spoofed worker lines never become complete zero-event evidence', () => {
  for (const output of [
    workerLine({ emitterPid: 888 }),
    workerLine().replace('backendId=7', 'backendId=7 extra=' + SECRET),
    workerLine().replace('requestId=9', 'requestId=-1'),
    workerLine().replace('event=client_kill_intent', 'event=client_unknown'),
    workerLine({ event: 'client_close' }),
    workerLine({ event: 'client_timeout', operation: 18 }),
    workerLine({ event: 'client_timeout', operation: 2, requestId: 0 }),
    workerLine({ event: 'client_kill_intent', workerPid: 0 }),
    workerLine().replace(' 101 I ', ' 9999999 I '),
    workerLine() + SECRET + '\n',
  ]) {
    const result = capture(clockFixture(undefined, {
      override(args) { if (args.includes('main')) return ok(output); },
    }), { attemptNonce: NONCE });
    assert.equal(result.captureComplete, false);
    assert.equal(result.workerLog.status, 'incomplete');
    assert.equal(result.workerLog.observation.observedMarkerCount, null);
    assert.equal(JSON.stringify(result).includes(SECRET), false);
  }
});

test('v4 bounds main-buffer lines and stream failures independently of crash logs', () => {
  const limited = capture(clockFixture(undefined, {
    override(args) {
      if (args.includes('main')) return ok(workerLine().repeat(128));
    },
  }), { attemptNonce: NONCE });
  assert.equal(limited.workerLog.observation.observedMarkers.length, 128);
  assert.equal(limited.workerLog.observation.observedMarkerCount, null);
  assert.equal(limited.captureComplete, false);
  const truncated = capture(clockFixture(undefined, {
    override(args) {
      if (args.includes('main')) return ok(SECRET.repeat(20_000));
    },
  }), { attemptNonce: NONCE });
  assert.equal(truncated.workerLog.status, 'truncated');
  assert.equal(truncated.workerLog.observation, null);
  assert.equal(JSON.stringify(truncated).includes(SECRET), false);
});

test('captures sanitized bounded process, launch, crash and historical ANR observations', () => {
  const fake = fixture();
  const result = capture(fake, {
    maestroResult: {
      status: 0,
      durationMs: 4200,
      stdout: SECRET,
      stderr: URI,
      env: { PASSWORD: SECRET },
    },
  });
  assert.equal(result.schemaVersion, 2);
  assert.equal(result.captureComplete, true);
  assert.equal(result.coverage.completeAttemptWindow, false);
  assert.equal(result.coverage.rawOutputRetained, false);
  assert.equal(result.launch.resumedMainActivityObserved, true);
  assert.deepEqual(result.processes[0].metadata, {
    pid: 101,
    uid: 10123,
    parentPid: 1,
    state: 'S',
    startTicks: '987654321',
  });
  assert.deepEqual(
    result.processes[0].crashLogs[0].observation.observedMarkers,
    [{ kind: 'fatal-exception', timestampEpochSeconds: 1788816000.123 }]
  );
  assert.equal(
    result.packageExitHistory[0].observation.records[0].reason,
    'anr'
  );
  assert.equal(result.processes[2].state, 'absent');
  assert.equal(result.processes[2].crashLogCoverage, 'not-observed-no-pid');
  assert.equal(result.maestro.durationMs, 4200);
  for (const value of [
    SECRET,
    URI,
    'unrelated.package',
    'Intent',
    'description=',
    'extras=',
    'Password',
  ])
    assert.equal(JSON.stringify(result).includes(value), false);
  assert.equal(
    result.inputs[0].stdout.sha256,
    createHash('sha256').update('101\n').digest('hex')
  );
  assert(fake.calls.length <= LIMITS.maximumCommands);
});

test('uses only synchronous selected-target read commands with fixed bounds', () => {
  const fake = fixture({
    pids: Object.fromEntries(NAMES.map((name, index) => [name, index + 101])),
  });
  capture(fake);
  assert.equal(fake.calls.length, 16);
  for (const { args, options } of fake.calls) {
    assert.equal(options.timeout, LIMITS.commandTimeoutMs);
    assert.equal(options.maxBuffer, LIMITS.maximumStreamBytes);
    const allowed =
      (args[0] === 'shell' &&
        args[1] === 'pidof' &&
        NAMES.includes(args[2]) &&
        args.length === 3) ||
      (args[0] === 'shell' &&
        args[1] === 'cat' &&
        /^\/proc\/\d+\/stat$/u.test(args[2]) &&
        args[3] === args[2].replace('/stat', '/status') &&
        args.length === 4) ||
      (args[0] === 'logcat' &&
        args
          .join(' ')
          .match(/^logcat -d -b crash -v epoch --pid \d+ -t 128$/u)) ||
      args.join(' ') === `shell dumpsys activity -p ${APP} activities` ||
      (args.slice(0, 4).join(' ') === 'shell dumpsys activity exit-info' &&
        [APP, DRIVER, `${DRIVER}.test`].includes(args[4]) &&
        args.length === 5);
    assert(allowed, `Unexpected command ${args.join(' ')}`);
    assert.equal(
      args.some((arg) =>
        [
          'am',
          'start-server',
          'kill-server',
          'forward',
          'uiautomator',
          '-c',
          'ps',
          'bugreport',
        ].includes(arg)
      ),
      false
    );
  }
});

test('retains prior PID as a log candidate after process exit without querying arbitrary prior data', () => {
  const fake = fixture({ pids: {} });
  const result = capture(fake, {
    previousSnapshot: {
      schemaVersion: 1,
      phase: 'before-maestro',
      attempt: 1,
      processes: [
        { name: APP, pid: 101 },
        { name: SECRET, pid: 888 },
      ],
    },
  });
  assert.equal(result.captureComplete, true);
  assert.equal(result.processes[0].state, 'absent');
  assert.equal(result.processes[0].metadata, null);
  assert.equal(result.processes[0].crashLogs[0].pidSource, 'previous-snapshot');
  assert(
    fake.calls.some(
      ({ args }) => args.includes('--pid') && args.includes('101')
    )
  );
  assert.equal(
    fake.calls.some(
      ({ args }) => args.includes('888') || args.includes(SECRET)
    ),
    false
  );
});

test('captures old and new PID candidates within the twenty-command ceiling', () => {
  const fake = fixture({
    pids: Object.fromEntries(NAMES.map((name, index) => [name, index + 101])),
  });
  const result = capture(fake, {
    previousSnapshot: {
      schemaVersion: 1,
      phase: 'before-maestro',
      attempt: 1,
      processes: NAMES.map((name, index) => ({ name, pid: index + 201 })),
    },
  });
  assert.equal(fake.calls.length, 20);
  assert.equal(result.captureComplete, true);
  assert.equal(result.processes[0].crashLogs.length, 2);
});

for (const [name, commandResult, expected] of [
  [
    'timeout',
    {
      status: null,
      stdout: SECRET,
      stderr: URI,
      error: { code: 'ETIMEDOUT', message: SECRET },
    },
    'command-error',
  ],
  [
    'permission denial',
    { status: 1, stdout: '', stderr: SECRET },
    'nonzero-exit',
  ],
  [
    'overflow',
    {
      status: null,
      stdout: '',
      stderr: SECRET,
      error: { code: 'ENOBUFS', message: URI },
    },
    'truncated',
  ],
  [
    'nonzero result',
    { status: 17, stdout: SECRET, stderr: '' },
    'nonzero-exit',
  ],
  [
    'unexpected error code',
    {
      status: null,
      stdout: '',
      stderr: '',
      error: { code: SECRET, message: URI },
    },
    'command-error',
  ],
  [
    'unexpected signal',
    { status: null, stdout: '', stderr: '', signal: SECRET },
    'signaled',
  ],
]) {
  test(`records ${name} as incomplete without retaining raw error text`, () => {
    const result = capture(
      fixture({
        override: (args) => (args[0] === 'logcat' ? commandResult : undefined),
      })
    );
    assert.equal(result.captureComplete, false);
    assert.equal(result.processes[0].crashLogs[0].status, expected);
    assert.equal(result.processes[0].crashLogs[0].observation, null);
    assert.equal(JSON.stringify(result).includes(SECRET), false);
    assert.equal(JSON.stringify(result).includes(URI), false);
  });
}

test('truncates UTF-8 command output before retaining its identity and never emits its contents', () => {
  const raw = '文'.repeat(LIMITS.maximumStreamBytes);
  const result = capture(
    fixture({
      override: (args) => (args[0] === 'logcat' ? ok(raw) : undefined),
    })
  );
  const input = result.inputs.find(({ kind }) => kind.startsWith('crash-log:'));
  assert.equal(result.captureComplete, false);
  assert.equal(input.status, 'truncated');
  assert.equal(input.stdout.bytes, LIMITS.maximumStreamBytes);
  assert.equal(input.stdout.scope, 'bounded-prefix');
  assert.equal(JSON.stringify(result).includes('文'), false);
});

test('records log line limits as incomplete even when every returned line is valid', () => {
  const result = capture(
    fixture({
      override: (args) =>
        args[0] === 'logcat'
          ? ok(
              Array(LIMITS.maximumLogLines)
                .fill(`1788816000.123 ${args[7]} ${args[7]} E Tag: message`)
                .join('\n')
            )
          : undefined,
    })
  );
  assert.equal(result.captureComplete, false);
  const observation = result.processes[0].crashLogs[0].observation;
  assert.equal(observation.limited, true);
  assert.equal(observation.observedMarkerCount, null);
});

test('internally bounds log markers even if a callback ignores the requested line limit', () => {
  const result = capture(
    fixture({
      override: (args) =>
        args[0] === 'logcat'
          ? ok(
              Array(LIMITS.maximumLogLines + 1)
                .fill(
                  `1788816000.123 ${args[7]} ${args[7]} E Tag: FATAL EXCEPTION: ${SECRET}`
                )
                .join('\n')
            )
          : undefined,
    })
  );
  const observation = result.processes[0].crashLogs[0].observation;
  assert.equal(result.captureComplete, false);
  assert.equal(observation.limited, true);
  assert.equal(observation.observedMarkers.length, LIMITS.maximumLogLines);
  assert.equal(observation.observedMarkerCount, null);
});

test('rejects stale, wrong-phase or unknown-version previous snapshots without querying their PIDs', () => {
  for (const mismatch of [
    { attempt: 2 },
    { phase: 'before-refresh' },
    { schemaVersion: 3 },
  ]) {
    const fake = fixture({ pids: {} });
    const result = capture(fake, {
      previousSnapshot: {
        schemaVersion: 1,
        phase: 'before-maestro',
        attempt: 1,
        processes: [{ name: APP, pid: 333 }],
        ...mismatch,
      },
    });
    assert.equal(result.captureComplete, false);
    assert.equal(result.previousSnapshotStatus, 'rejected');
    assert.equal(
      fake.calls.some(({ args }) => args.includes('333')),
      false
    );
  }
});

test('wrong-PID and malformed logs never become zero-crash observations', () => {
  for (const stdout of [`1788816000.123 888 888 E Tag: ${SECRET}`, SECRET]) {
    const result = capture(
      fixture({
        override: (args) => (args[0] === 'logcat' ? ok(stdout) : undefined),
      })
    );
    assert.equal(result.captureComplete, false);
    assert.equal(
      result.processes[0].crashLogs[0].observation.observedMarkerCount,
      null
    );
    assert.equal(JSON.stringify(result).includes(SECRET), false);
  }
});

test('missing command streams and exit process identity remain unknown, never empty observations', () => {
  const missing = capture(
    fixture({
      override: (args) => (args[0] === 'logcat' ? { status: 0 } : undefined),
    })
  );
  assert.equal(missing.captureComplete, false);
  const input = missing.inputs.find(({ kind }) =>
    kind.startsWith('crash-log:')
  );
  assert.equal(input.status, 'invalid-result');
  assert.equal(input.stdout, null);
  assert.equal(input.stderr, null);
  const malformed = capture(
    fixture({
      override: (args) =>
        args[3] === 'exit-info'
          ? ok(
              'ACTIVITY MANAGER PROCESS EXIT INFO\nApplicationExitInfo #0:\n pid=101 reason=6\n'
            )
          : undefined,
    })
  );
  assert.equal(malformed.captureComplete, false);
  assert.equal(malformed.packageExitHistory[0].observation, null);
  assert.equal(
    malformed.packageExitHistory[0].observationStatus,
    'parse-error'
  );
});

test('ambiguous or injected PID output never becomes a /proc or logcat argument', () => {
  for (const output of [
    '101 102',
    '0',
    '9999999999',
    '101; cat /private',
    SECRET,
  ]) {
    const fake = fixture({
      pids: {},
      override: (args) => (args[1] === 'pidof' ? ok(output) : undefined),
    });
    const result = capture(fake);
    assert.equal(result.captureComplete, false);
    assert(
      result.processes.every(
        (entry) => entry.state === 'unknown' && entry.pid === null
      )
    );
    assert.equal(
      fake.calls.some(({ args }) => args[1] === 'cat' || args[0] === 'logcat'),
      false
    );
  }
});

test('metadata identity mismatch and unknown activity/exit dump formats are incomplete', () => {
  for (const affected of ['cat', 'activities', 'exit-info']) {
    const result = capture(
      fixture({
        override: (args) =>
          args.includes(affected)
            ? ok(affected === 'cat' ? metadata(999) : SECRET)
            : undefined,
      })
    );
    assert.equal(result.captureComplete, false);
    assert.equal(JSON.stringify(result).includes(SECRET), false);
  }
});

test('exit records retain only allowlisted bounded structural metadata', () => {
  const result = capture(
    fixture({
      override: (args) =>
        args[3] === 'exit-info'
          ? ok(
              `${exitDump(args[4])}${exitRecord('unrelated.package', { index: 1, pid: 888, reason: 4 })}`
            )
          : undefined,
    })
  );
  assert.equal(result.captureComplete, true);
  assert.equal(result.packageExitHistory[0].observation.records.length, 1);
  assert.deepEqual(result.packageExitHistory[0].observation.records[0], {
    processName: APP,
    pid: 101,
    realUid: 10123,
    packageUid: 10123,
    definingUid: 0,
    reason: 'anr',
    status: 0,
    statusMeaning: 'uninterpreted',
    deviceLocalTimestamp: '2026-09-07 20:40:01.000',
  });
  assert.equal(JSON.stringify(result).includes('unrelated.package'), false);
});

function captureExitDump(dump) {
  return capture(
    fixture({
      override: (args) =>
        args[3] === 'exit-info' && args[4] === APP ? ok(dump) : undefined,
    })
  );
}

test('accepts one OxygenOS time header only before a complete exit dump', () => {
  const header = '---- TIME 12/23/2026 11:12:46 ----\n';
  const dump = exitDump(APP);
  const result = captureExitDump(header + dump);
  assert.equal(result.captureComplete, true);
  assert.deepEqual(result.packageExitHistory, captureExitDump(dump).packageExitHistory);
  for (const invalid of [
    header + header + dump,
    '---- TIME unknown ----\n' + dump,
    dump + header,
    header + dump.replace(APP, DRIVER),
  ]) {
    assert.equal(captureExitDump(invalid).captureComplete, false);
  }
});

for (const [reason, expectedReason] of [
  [0, 'unknown'],
  [1, 'exit-self'],
  [2, 'signaled'],
  [3, 'low-memory'],
  [4, 'java-crash'],
  [5, 'native-crash'],
  [6, 'anr'],
  [7, 'initialization-failure'],
  [8, 'permission-change'],
  [9, 'excessive-resource-usage'],
  [10, 'user-requested'],
  [11, 'user-stopped'],
  [12, 'dependency-died'],
  [13, 'other'],
  [14, 'freezer'],
  [15, 'package-state-change'],
  [16, 'package-update'],
]) {
  test(`v2 reason ${expectedReason} gives status only its documented meaning`, () => {
    const result = captureExitDump(exitDump(WORKER, { reason, status: 9 }));
    assert.equal(result.captureComplete, true);
    const history = result.packageExitHistory[0].observation;
    const record = history.records[0];
    assert.equal(record.reason, expectedReason);
    assert.equal(record.status, 9);
    assert.equal(
      record.statusMeaning,
      reason === 1
        ? 'exit-code'
        : reason === 2
          ? 'signal-number'
          : 'uninterpreted'
    );
    assert.deepEqual(Object.keys(record).sort(), [
      'definingUid',
      'deviceLocalTimestamp',
      'packageUid',
      'pid',
      'processName',
      'realUid',
      'reason',
      'status',
      'statusMeaning',
    ]);
    assert.equal(
      history.meaning,
      'retained-package-exit-history-not-attempt-attribution'
    );
    assert.equal(
      result.coverage.historicalExitRecordsAreNotAttemptAttributed,
      true
    );
    assert.equal(result.coverage.pidReuseNotExcluded, true);
    assert.equal(result.coverage.completeAttemptWindow, false);
    assert.equal(JSON.stringify(record).includes('SIGKILL'), false);
  });
}

test('v2 preserves distinct real, package and defining UIDs without assuming ownership or initiator', () => {
  const result = captureExitDump(
    exitDump(WORKER, { realUid: 99001, packageUid: 10123, definingUid: 10345 })
  );
  assert.equal(result.captureComplete, true);
  const record = result.packageExitHistory[0].observation.records[0];
  assert.equal(record.realUid, 99001);
  assert.equal(record.packageUid, 10123);
  assert.equal(record.definingUid, 10345);
});

test('v2 status retains the bounded Java int without a guessed signal or exit-code range', () => {
  for (const status of [-2_147_483_648, -1, 0, 255, 2_147_483_647]) {
    const result = captureExitDump(exitDump(APP, { reason: 13, status }));
    assert.equal(result.captureComplete, true);
    assert.equal(
      result.packageExitHistory[0].observation.records[0].status,
      status
    );
    assert.equal(
      result.packageExitHistory[0].observation.records[0].statusMeaning,
      'uninterpreted'
    );
  }
});

test('v2 validates local calendar labels without converting device or host clocks', () => {
  for (const timestamp of [
    '2000-02-29 00:00:00',
    '2024-02-29 23:59:59.9',
    '2026-09-07 20:40:01.000',
  ]) {
    const result = captureExitDump(exitDump(APP, { timestamp }));
    assert.equal(result.captureComplete, true);
    assert.equal(
      result.packageExitHistory[0].observation.records[0].deviceLocalTimestamp,
      timestamp
    );
    assert.equal(result.startedAt, new Date(NOW).toISOString());
  }
});

test('v2 missing or invalid local timestamp stays null, never becomes a host-time observation', () => {
  for (const timestamp of [
    null,
    'unknown',
    SECRET,
    '0000-01-01 00:00:00',
    '1900-02-29 00:00:00',
    '2026-02-29 00:00:00',
    '2026-04-31 00:00:00',
    '2026-00-01 00:00:00',
    '2026-13-01 00:00:00',
    '2026-09-00 00:00:00',
    '2026-09-07 24:00:00',
    '2026-09-07 20:60:00',
    '2026-09-07 20:40:60',
    '2026-09-07 20:40:01.000Z',
    '2026-09-07 20:40:01.0000',
  ]) {
    const result = captureExitDump(exitDump(APP, { timestamp }));
    assert.equal(result.captureComplete, true);
    assert.equal(
      result.packageExitHistory[0].observation.records[0].deviceLocalTimestamp,
      null
    );
    assert.equal(
      result.coverage.historicalExitRecordsAreNotAttemptAttributed,
      true
    );
    assert.equal(JSON.stringify(result).includes(SECRET), false);
  }
});

for (const field of [
  'pid',
  'realUid',
  'packageUid',
  'definingUid',
  'reason',
  'status',
]) {
  test(`v2 ${field} rejects missing, duplicate, malformed and payload-spoofed required values`, () => {
    const expression = new RegExp(`\\b${field}=\\S+`, 'u');
    const original = exitDump(APP);
    const token = expression.exec(original)[0];
    for (const changed of [
      original.replace(expression, ''),
      original.replace(expression, `${token} ${token}`),
      original.replace(expression, `${field}=1oops`),
      original.replace(expression, `${field}=+1`),
      original.replace(expression, `${field}=-0`),
      original.replace(expression, `${field}=1.5`),
      original.replace(expression, `${field}=1e3`),
      original.replace(expression, `${field}=2147483648`),
      original.replace(expression, `${field}=-2147483649`),
      original.replace(expression, `${field}=9007199254740993`),
      original
        .replace(expression, '')
        .replace('description=', `description=${token} `),
      original.replace(expression, '').replace('trace=', `trace=${token} `),
      original.replace(expression, `${field}=${SECRET}`),
    ]) {
      const result = captureExitDump(changed);
      assert.equal(result.captureComplete, false);
      assert.equal(result.packageExitHistory[0].commandStatus, 'ok');
      assert.equal(
        result.packageExitHistory[0].observationStatus,
        'parse-error'
      );
      assert.equal(result.packageExitHistory[0].observation, null);
      assert.equal(JSON.stringify(result).includes(SECRET), false);
      assert.equal(JSON.stringify(result).includes(URI), false);
    }
  });
}

test('v2 invalid process, structural boundaries, UID or reason never produce complete partial history', () => {
  const original = exitDump(APP);
  const second = exitRecord(WORKER, { index: 1 });
  for (const dump of [
    original.replace(`process=${APP}`, ''),
    original.replace(`process=${APP}`, `process=${APP} process=${WORKER}`),
    original
      .replace(`process=${APP}`, '')
      .replace('description=', `description=process=${APP} `),
    original.replace(' realUid=10123', ' realUid=-1'),
    original.replace(' pid=101', ' pid=0'),
    original.replace(' pid=101', ' pid=4194305'),
    original.replace('reason=6', 'reason=999'),
    original.replace('subreason=0', 'subreason=bad'),
    original.replace('user=0', 'user=-1'),
    original.replace('    importance=', '    status=9\n    importance='),
    original.replace('ApplicationExitInfo #0:', 'ApplicationExitInfo #bad:'),
    original + second.replace(' status=0', ''),
  ]) {
    const result = captureExitDump(dump);
    assert.equal(result.captureComplete, false);
    assert.equal(result.packageExitHistory[0].observation, null);
    assert.equal(result.packageExitHistory[0].observationStatus, 'parse-error');
  }
});

test('v2 sensitive payload field text cannot override valid metadata', () => {
  const dump = exitDump(WORKER, { reason: 2, status: 9 }).replace(
    'description=',
    `description=pid=999 realUid=888 packageUid=777 definingUid=666 process=${APP} reason=1 status=0 timestamp=2000-01-01 00:00:00 `
  );
  const result = captureExitDump(dump);
  assert.equal(result.captureComplete, true);
  const record = result.packageExitHistory[0].observation.records[0];
  assert.equal(record.processName, WORKER);
  assert.equal(record.pid, 101);
  assert.equal(record.realUid, 10123);
  assert.equal(record.reason, 'signaled');
  assert.equal(record.status, 9);
  assert.equal(record.deviceLocalTimestamp, '2026-09-07 20:40:01.000');
  assert.equal(JSON.stringify(result).includes(SECRET), false);
  assert.equal(JSON.stringify(result).includes(URI), false);
});

test('v1 and v2 previous snapshots supply PID candidates only, never current exit observations', () => {
  for (const schemaVersion of [1, 2]) {
    const fake = fixture({ pids: {} });
    const result = capture(fake, {
      previousSnapshot: {
        schemaVersion,
        phase: 'before-maestro',
        attempt: 1,
        captureComplete: true,
        processes: [{ name: APP, pid: 333 }],
        packageExitHistory: [
          { observation: { records: [{ reason: SECRET, status: URI }] } },
        ],
      },
    });
    assert.equal(result.schemaVersion, 2);
    assert.equal(result.previousSnapshotStatus, 'accepted');
    assert.equal(result.processes[0].crashLogs[0].pid, 333);
    assert.equal(
      result.processes[0].crashLogs[0].pidSource,
      'previous-snapshot'
    );
    assert.equal(result.packageExitHistory[0].observation.records[0].pid, 101);
    assert.equal(JSON.stringify(result).includes(SECRET), false);
    assert.equal(JSON.stringify(result).includes(URI), false);
  }
});

test('v2 admits exactly the bounded number of real-shaped records and preserves CRLF input', () => {
  const dump =
    exitFrame(APP) +
    Array.from({ length: LIMITS.maximumExitRecords }, (_, index) =>
      exitRecord(WORKER, { index, pid: 101 + index })
    ).join('');
  const result = captureExitDump(dump.replaceAll('\n', '\r\n'));
  assert.equal(result.captureComplete, true);
  assert.equal(
    result.packageExitHistory[0].observation.observedRecordCount,
    LIMITS.maximumExitRecords
  );
  assert.equal(
    result.packageExitHistory[0].observation.records.at(-1).pid,
    132
  );
  assert.equal(JSON.stringify(result).includes(SECRET), false);
});

test('v2 rejects multiline description record-header spoofing before any records can be accepted', () => {
  const forged =
    `\n ApplicationExitInfo #1:\n pid=222 realUid=7 packageUid=8 definingUid=9 user=0\n` +
    ` process=${APP} reason=2 (SIGNALED) subreason=0 (UNKNOWN) status=9\n importance=100`;
  for (const dump of [
    exitDump(APP).replace('description=', `description=${forged}`),
    exitDump(APP).replace('trace=', `trace=${forged}`),
    exitDump(APP).replace('description=', `description=${SECRET}\n`),
    exitDump(APP).replace('trace=', `trace=${URI}\n`),
    exitDump(APP) + `unexpected continuation ${SECRET}\n`,
    exitDump(APP).replace(
      '    importance=',
      '    importance=100\n    importance='
    ),
    exitDump(APP) +
      exitRecord(APP, { index: 1 }).replace(/    importance=.*\n/u, ''),
  ]) {
    const result = captureExitDump(dump);
    assert.equal(result.captureComplete, false);
    assert.equal(result.packageExitHistory[0].observation, null);
    assert.equal(result.packageExitHistory[0].observationStatus, 'parse-error');
    assert.equal(JSON.stringify(result).includes(SECRET), false);
    assert.equal(JSON.stringify(result).includes(URI), false);
  }
});

test('v2 requires complete payload lines without retaining their sensitive values', () => {
  for (const removed of [
    /importance=100 /u,
    /pss=4\.0MB /u,
    /rss=8\.0MB /u,
    /description=/u,
    /state=empty /u,
    /trace=\S+/u,
  ]) {
    const result = captureExitDump(exitDump(APP).replace(removed, ''));
    assert.equal(result.captureComplete, false);
    assert.equal(result.packageExitHistory[0].observation, null);
  }
  const result = captureExitDump(
    exitDump(APP)
      .replace('state=empty', 'state=123 bytes')
      .replace(/trace=\S+/u, 'trace=null')
  );
  assert.equal(result.captureComplete, true);
  assert.equal(
    Object.hasOwn(result.packageExitHistory[0].observation.records[0], 'trace'),
    false
  );
});

test('v2 rejects absent, ambiguous or mismatched package and UID-group frames', () => {
  const original = exitDump(APP);
  for (const dump of [
    original.replace(/^Last Timestamp.*\n/mu, ''),
    original.replace(
      'Persistence Into Persistent Storage: 2026',
      'Persistence Into Persistent Storage: 99999'
    ),
    original.replace(`  package: ${APP}\n`, ''),
    original.replace(`  package: ${APP}`, `  package: ${DRIVER}`),
    original.replace(/^   Historical Process Exit.*\n/mu, ''),
    original.replace(
      'Historical Process Exit for uid=10123',
      'Historical Process Exit for uid=bad'
    ),
    original.replace('ApplicationExitInfo #0:', 'ApplicationExitInfo #1:'),
    original + exitRecord(APP, { index: 0 }),
    original + '   Historical Process Exit for uid=10123\n' + exitRecord(APP),
    original + `   package: ${APP}\n`,
    original.replace('    process=', `    ${SECRET}\n    process=`),
  ]) {
    const result = captureExitDump(dump);
    assert.equal(result.captureComplete, false);
    assert.equal(result.packageExitHistory[0].observation, null);
  }
});

test('v2 handles canonical no-package history and separate UID groups without attributing either', () => {
  const header = exitFrame(APP).split(`  package: ${APP}\n`)[0];
  const empty = captureExitDump(header);
  assert.equal(empty.captureComplete, true);
  assert.equal(empty.packageExitHistory[0].observation.observedRecordCount, 0);
  assert.equal(empty.coverage.completeAttemptWindow, false);
  const multiple = captureExitDump(
    exitDump(APP) +
      '   Historical Process Exit for uid=20123\n' +
      exitRecord(APP, { pid: 222, realUid: 20123, packageUid: 20123 })
  );
  assert.equal(multiple.captureComplete, true);
  assert.equal(
    multiple.packageExitHistory[0].observation.observedRecordCount,
    2
  );
  assert.equal(
    multiple.coverage.historicalExitRecordsAreNotAttemptAttributed,
    true
  );
});

test('shared timestamp normalizer is pure, calendar-strict and never coerces unknown inputs', () => {
  for (const value of [
    null,
    undefined,
    0,
    {},
    {
      toString: () => {
        throw new Error(SECRET);
      },
    },
    '1900-02-29 12:00:00',
    '2026-04-31 12:00:00',
    '2026-09-07 20:40:01.000Z',
    SECRET,
  ])
    assert.equal(normalizeAndroidExitTimestamp(value), null);
  assert.equal(
    normalizeAndroidExitTimestamp('2000-02-29 23:59:59.123'),
    '2000-02-29 23:59:59.123'
  );
});

test('excessive or unrecognized exit records do not imply zero crashes', () => {
  for (const dump of [
    exitFrame(APP) +
      Array.from({ length: LIMITS.maximumExitRecords + 1 }, (_, index) =>
        exitRecord(APP, { index })
      ).join(''),
    exitDump(APP, { reason: 999 }),
  ]) {
    const result = capture(
      fixture({
        override: (args) => (args[3] === 'exit-info' ? ok(dump) : undefined),
      })
    );
    assert.equal(result.captureComplete, false);
    assert.equal(result.packageExitHistory[0].observation, null);
  }
});

test('aggregate time budget prevents further callback calls and records incompleteness', () => {
  const fake = fixture();
  let ticks = 0;
  const result = capture(fake, {
    monotonicNow: () => ticks++ * LIMITS.captureTimeoutMs,
  });
  assert.equal(fake.calls.length, 0);
  assert.equal(result.captureComplete, false);
  assert(result.processes.every((entry) => entry.state === 'unknown'));
});

test('callback throws and asynchronous/invalid results are sanitized and incomplete', () => {
  for (const runSelectedAdb of [
    () => {
      throw new Error(SECRET);
    },
    () => Promise.resolve(ok(SECRET)),
    () => null,
  ]) {
    const result = captureAndroidAttemptDiagnostics({
      runSelectedAdb,
      phase: 'before-refresh',
      attempt: 1,
      now: () => NOW,
    });
    assert.equal(result.captureComplete, false);
    assert.equal(JSON.stringify(result).includes(SECRET), false);
  }
});

test('maestro metadata ignores raw output, exception messages, and arbitrary signal/code strings', () => {
  const result = capture(fixture(), {
    maestroResult: {
      status: null,
      durationMs: -1,
      signal: SECRET,
      error: { code: SECRET, message: URI },
      stdout: SECRET,
      stderr: URI,
      timedOut: true,
    },
  });
  assert.deepEqual(result.maestro, {
    durationMs: null,
    exitStatus: null,
    signal: 'OTHER',
    errorCode: 'OTHER',
    timedOut: true,
  });
  assert.equal(JSON.stringify(result).includes(SECRET), false);
  assert.equal(JSON.stringify(result).includes(URI), false);
});

test('invalid phase, attempt, or clock fails before issuing a command without echoing input', () => {
  for (const options of [
    { phase: SECRET },
    { attempt: 0 },
    { attempt: 100 },
    { now: () => NaN },
  ]) {
    const fake = fixture();
    assert.throws(
      () => capture(fake, options),
      (error) => error instanceof TypeError && !error.message.includes(SECRET)
    );
    assert.equal(fake.calls.length, 0);
  }
});
