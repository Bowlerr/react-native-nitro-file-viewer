import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import {
  ANDROID_ATTEMPT_DIAGNOSTIC_LIMITS as LIMITS,
  captureAndroidAttemptDiagnostics,
} from '../scripts/e2e/android-attempt-diagnostics.mjs';

const APP = 'nitrofileviewer.example';
const WORKER = `${APP}:nitro_file_viewer_office`;
const DRIVER = 'dev.mobile.maestro';
const NAMES = [APP, WORKER, DRIVER, `${DRIVER}.test`];
const SECRET = 'do-not-retain-password-文書-🔐';
const URI = 'content://private/report-with-sensitive-title';
const NOW = 1_788_816_000_000;
const ok = (stdout = '') => ({ status: 0, stdout, stderr: '' });
function metadata(pid) {
  const fields = ['S', '1', ...Array(17).fill('0'), '987654321'];
  return `${pid} (${SECRET}) ${fields.join(' ')}\nName:\t${SECRET}\nPid:\t${pid}\nUid:\t10123\t10123\t10123\t10123\n`;
}
function exitDump(packageName) {
  return `ACTIVITY MANAGER PROCESS EXIT INFO (dumpsys activity exit-info)\nApplicationExitInfo #0:\n timestamp=2026-09-07 20:40:01.000 pid=101 process=${packageName} reason=6 (ANR)\n description=${SECRET} ${URI}\n trace=${URI}\n`;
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
      const pid = args[args.indexOf('--pid') + 1];
      return ok(
        `1788816000.123 ${pid} ${pid} E AndroidRuntime: FATAL EXCEPTION: ${SECRET} ${URI}\n`
      );
    }
    if (args[3] === 'activities')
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
      (args.slice(0, 4).join(' ') === 'shell dumpsys activity activities' &&
        args[4] === APP &&
        args.length === 5) ||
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
    { schemaVersion: 2 },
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

test('exit records retain only allowlisted process/reason/timestamp fields', () => {
  const result = capture(
    fixture({
      override: (args) =>
        args[3] === 'exit-info'
          ? ok(
              `${exitDump(args[4])}ApplicationExitInfo #1:\n pid=888 process=unrelated.package reason=4 (${SECRET}) description=${URI}\n`
            )
          : undefined,
    })
  );
  assert.equal(result.captureComplete, true);
  assert.equal(result.packageExitHistory[0].observation.records.length, 1);
  assert.equal(JSON.stringify(result).includes('unrelated.package'), false);
});

test('excessive or unrecognized exit records do not imply zero crashes', () => {
  for (const dump of [
    `ACTIVITY MANAGER PROCESS EXIT INFO\n${Array(LIMITS.maximumExitRecords + 1)
      .fill(`ApplicationExitInfo #0:\n pid=101 process=${APP} reason=6 (ANR)\n`)
      .join('')}`,
    `ACTIVITY MANAGER PROCESS EXIT INFO\nApplicationExitInfo #0:\n pid=101 process=${APP} reason=999 (${SECRET})\n`,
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
    now: () => NOW + ticks++ * LIMITS.captureTimeoutMs,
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
