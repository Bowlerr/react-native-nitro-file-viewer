import { createHash } from 'node:crypto';

// Repository-only diagnostics. The caller owns the selected ADB session and
// exclusive evidence writes. This module never launches an app, changes device
// state, opens a second session, or retains raw command output.
export const ANDROID_ATTEMPT_DIAGNOSTIC_LIMITS = Object.freeze({
  commandTimeoutMs: 750,
  captureTimeoutMs: 15_000,
  maximumCommands: 20,
  maximumStreamBytes: 64 * 1024,
  maximumLogLines: 128,
  maximumExitRecords: 32,
});

const PROCESS_NAMES = Object.freeze([
  'nitrofileviewer.example',
  'nitrofileviewer.example:nitro_file_viewer_office',
  'dev.mobile.maestro',
  'dev.mobile.maestro.test',
]);
const PACKAGE_NAMES = Object.freeze([
  'nitrofileviewer.example',
  'dev.mobile.maestro',
  'dev.mobile.maestro.test',
]);
const PHASES = new Set(['before-refresh', 'before-maestro', 'after-maestro']);
const SIGNALS = new Set(['SIGTERM', 'SIGKILL', 'SIGINT', 'SIGHUP', 'SIGABRT']);
const ERROR_CODES = new Set([
  'ETIMEDOUT',
  'ENOBUFS',
  'ENOENT',
  'EACCES',
  'EPERM',
  'ECONNRESET',
  'EPIPE',
]);
const EXIT_REASONS = Object.freeze({
  0: 'unknown',
  1: 'exit-self',
  2: 'signaled',
  3: 'low-memory',
  4: 'java-crash',
  5: 'native-crash',
  6: 'anr',
  7: 'initialization-failure',
  8: 'permission-change',
  9: 'excessive-resource-usage',
  10: 'user-requested',
  11: 'user-stopped',
  12: 'dependency-died',
  13: 'other',
  14: 'freezer',
  15: 'package-state-change',
  16: 'package-update',
});
const LIMITS = ANDROID_ATTEMPT_DIAGNOSTIC_LIMITS;
const validPid = (value) =>
  Number.isSafeInteger(value) && value > 0 && value <= 4_194_304;
const integer = (value, maximum = 2_147_483_647) =>
  Number.isSafeInteger(value) && value >= 0 && value <= maximum ? value : null;
const safeSignal = (value) =>
  value == null ? null : SIGNALS.has(value) ? value : 'OTHER';
const safeError = (value) =>
  value == null ? null : ERROR_CODES.has(value) ? value : 'OTHER';

function boundedStream(value) {
  const valid = typeof value === 'string' || Buffer.isBuffer(value);
  const original = Buffer.isBuffer(value)
    ? value.subarray(0, LIMITS.maximumStreamBytes)
    : Buffer.from(
        typeof value === 'string'
          ? value.slice(0, LIMITS.maximumStreamBytes)
          : ''
      );
  const bytes = original.subarray(0, LIMITS.maximumStreamBytes);
  const truncated =
    valid &&
    (value.length > LIMITS.maximumStreamBytes ||
      original.length > bytes.length);
  return {
    text: bytes.toString('utf8'),
    truncated,
    valid,
    identity: valid
      ? {
          bytes: bytes.length,
          sha256: createHash('sha256').update(bytes).digest('hex'),
          scope: truncated ? 'bounded-prefix' : 'complete-returned-stream',
        }
      : null,
  };
}

function processMetadata(text, expectedPid) {
  const lines = text.split('\n');
  const close = lines[0]?.lastIndexOf(')') ?? -1;
  if (close < 0 || Number(lines[0].split(' ')[0]) !== expectedPid) return null;
  const fields = lines[0]
    .slice(close + 1)
    .trim()
    .split(/\s+/u);
  const pid = /^Pid:\s+(\d+)\s*$/mu.exec(text);
  const uid = /^Uid:\s+(\d+)\s+\d+\s+\d+\s+\d+\s*$/mu.exec(text);
  if (
    Number(pid?.[1]) !== expectedPid ||
    !uid ||
    !/^[RSDZTtXxKWPI]$/u.test(fields[0] ?? '') ||
    !/^\d{1,20}$/u.test(fields[19] ?? '') ||
    integer(Number(fields[1])) === null ||
    integer(Number(uid[1])) === null
  )
    return null;
  return {
    pid: expectedPid,
    uid: Number(uid[1]),
    parentPid: Number(fields[1]),
    state: fields[0],
    startTicks: fields[19],
  };
}

function crashLog(text, pid) {
  let examinedLines = 0;
  let malformed = false;
  let limited = false;
  const markers = [];
  for (const line of text.split(/\r?\n/u)) {
    if (!line.trim() || /^--------- (?:beginning of|switch to) /u.test(line))
      continue;
    if (examinedLines >= LIMITS.maximumLogLines) {
      limited = true;
      break;
    }
    examinedLines += 1;
    const match =
      /^(\d{9,12}(?:\.\d{1,9})?)\s+(\d+)\s+(\d+)\s+[VDIWEF]\s+[A-Za-z0-9_.-]+\s*:\s*(.*)$/u.exec(
        line
      );
    if (!match || Number(match[2]) !== pid) {
      malformed = true;
      continue;
    }
    const message = match[4];
    const kind = /^FATAL EXCEPTION(?::|$)/u.test(message)
      ? 'fatal-exception'
      : /^Fatal signal [1-9][0-9]*\b/u.test(message)
        ? 'native-fatal-signal'
        : /^ANR in (?:nitrofileviewer\.example|dev\.mobile\.maestro)(?:[.:\s]|$)/u.test(
              message
            )
          ? 'anr-marker'
          : null;
    if (kind !== null)
      markers.push({ kind, timestampEpochSeconds: Number(match[1]) });
  }
  limited ||= examinedLines >= LIMITS.maximumLogLines;
  return {
    complete: !malformed && !limited,
    malformed,
    limited,
    observedMarkers: markers,
    observedMarkerCount: malformed || limited ? null : markers.length,
  };
}

function launchState(text) {
  if (!/^ACTIVITY MANAGER ACTIVITIES\b/mu.test(text)) return null;
  const component =
    /\bnitrofileviewer\.example\/(?:\.MainActivity|nitrofileviewer\.example\.MainActivity)\b/u;
  const lines = text.split(/\r?\n/u);
  return {
    mainActivityObserved: lines.some((line) => component.test(line)),
    resumedMainActivityObserved: lines.some(
      (line) =>
        /(?:mResumedActivity|topResumedActivity)\s*[:=]/u.test(line) &&
        component.test(line)
    ),
    meaning: 'filtered-activity-snapshot-not-launch-or-render-success',
  };
}

function exitInfo(text, packageName) {
  if (!/^ACTIVITY MANAGER PROCESS EXIT INFO\b/mu.test(text)) return null;
  const blocks = text.split(/ApplicationExitInfo #\d+:/u).slice(1);
  if (blocks.length > LIMITS.maximumExitRecords) return null;
  const records = [];
  for (const block of blocks) {
    const name = /\bprocess=([^\s]+)/u.exec(block)?.[1];
    if (!name) return null;
    if (
      !PROCESS_NAMES.includes(name) ||
      !(name === packageName || name.startsWith(`${packageName}:`))
    )
      continue;
    const pid = Number(/\bpid=(\d+)\b/u.exec(block)?.[1]);
    const reason = Number(/\breason=(\d+)\b/u.exec(block)?.[1]);
    if (!validPid(pid) || !Object.hasOwn(EXIT_REASONS, reason)) return null;
    const timestamp =
      /\btimestamp=(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d{1,3})?)(?=\s|$)/u.exec(
        block
      )?.[1] ?? null;
    records.push({
      processName: name,
      pid,
      reason: EXIT_REASONS[reason],
      deviceLocalTimestamp: timestamp,
    });
  }
  return {
    records,
    observedRecordCount: records.length,
    meaning: 'retained-package-exit-history-not-attempt-attribution',
  };
}

/**
 * Synchronously samples through the caller's already-owned selected-ADB callback.
 * The callback must honor the timeout/maxBuffer options and return a plain,
 * spawnSync-shaped result; the collector adds no session or background work.
 * previousSnapshot should be the same attempt's before-maestro result; it supplies
 * PID candidates after an app/driver exits. Returned data is JSON-serializable.
 * captureComplete means applicable bounded queries succeeded, never zero crashes
 * or complete coverage of an attempt/hang. The caller must inspect observations.
 */
export function captureAndroidAttemptDiagnostics({
  runSelectedAdb,
  phase,
  attempt,
  previousSnapshot = null,
  maestroResult = null,
  now = Date.now,
}) {
  if (typeof runSelectedAdb !== 'function' || typeof now !== 'function')
    throw new TypeError(
      'A synchronous selected-ADB callback and clock are required.'
    );
  if (
    !PHASES.has(phase) ||
    !Number.isSafeInteger(attempt) ||
    attempt < 1 ||
    attempt > 99
  )
    throw new TypeError('Invalid diagnostic phase or attempt.');
  const started = now();
  if (
    !Number.isSafeInteger(started) ||
    started < 0 ||
    started > 8_640_000_000_000_000
  )
    throw new TypeError('Invalid diagnostic clock.');
  let captureComplete = true;
  let budgetExhausted = false;
  const inputs = [];
  function query(kind, args, absentAllowed = false) {
    const elapsed = now() - started;
    if (
      inputs.length >= LIMITS.maximumCommands ||
      !Number.isFinite(elapsed) ||
      elapsed < 0 ||
      elapsed >= LIMITS.captureTimeoutMs
    ) {
      captureComplete = false;
      budgetExhausted = true;
      return { status: 'budget-exhausted', text: null };
    }
    let result;
    try {
      result = runSelectedAdb(args, {
        timeout: Math.min(
          LIMITS.commandTimeoutMs,
          LIMITS.captureTimeoutMs - elapsed
        ),
        maxBuffer: LIMITS.maximumStreamBytes,
      });
    } catch {
      captureComplete = false;
      inputs.push({
        kind,
        status: 'callback-threw',
        stdout: null,
        stderr: null,
      });
      return { status: 'callback-threw', text: null };
    }
    if (
      !result ||
      typeof result !== 'object' ||
      typeof result.then === 'function'
    ) {
      captureComplete = false;
      inputs.push({
        kind,
        status: 'invalid-result',
        stdout: null,
        stderr: null,
      });
      return { status: 'invalid-result', text: null };
    }
    const stdout = boundedStream(result.stdout);
    const stderr = boundedStream(result.stderr);
    const absent =
      absentAllowed &&
      result.status === 1 &&
      stdout.text === '' &&
      stderr.text === '' &&
      !result.error &&
      !result.signal;
    const status =
      stdout.truncated || stderr.truncated || result.error?.code === 'ENOBUFS'
        ? 'truncated'
        : !stdout.valid || !stderr.valid
          ? 'invalid-result'
          : result.error
            ? 'command-error'
            : result.signal
              ? 'signaled'
              : result.status !== 0 && !absent
                ? 'nonzero-exit'
                : stderr.text !== ''
                  ? 'stderr-output'
                  : absent
                    ? 'absent'
                    : 'ok';
    inputs.push({
      kind,
      status,
      exitStatus: integer(result.status, 255),
      signal: safeSignal(result.signal),
      errorCode: safeError(result.error?.code),
      stdout: stdout.identity,
      stderr: stderr.identity,
    });
    if (!['ok', 'absent'].includes(status)) captureComplete = false;
    return {
      status,
      text: ['ok', 'absent'].includes(status) ? stdout.text : null,
    };
  }
  function parsed(queryResult, parse) {
    if (queryResult.text === null) return null;
    const value = parse(queryResult.text);
    if (value === null) captureComplete = false;
    return value;
  }
  const previousSnapshotStatus =
    previousSnapshot === null
      ? 'not-provided'
      : phase === 'after-maestro' &&
          previousSnapshot.schemaVersion === 1 &&
          previousSnapshot.phase === 'before-maestro' &&
          previousSnapshot.attempt === attempt &&
          Array.isArray(previousSnapshot.processes)
        ? 'accepted'
        : 'rejected';
  if (previousSnapshotStatus === 'rejected') captureComplete = false;
  const previousProcesses =
    previousSnapshotStatus === 'accepted'
      ? previousSnapshot.processes.slice(0, PROCESS_NAMES.length)
      : [];
  const processes = [];
  for (const name of PROCESS_NAMES) {
    const found = query(`pid:${name}`, ['shell', 'pidof', name], true);
    let pid = null;
    let state = found.status === 'absent' ? 'absent' : 'unknown';
    if (found.status === 'ok') {
      const candidate = /^\d+$/u.test(found.text.trim())
        ? Number(found.text.trim())
        : null;
      if (validPid(candidate)) {
        pid = candidate;
        state = 'present';
      } else captureComplete = false;
    }
    const metadataQuery =
      pid === null
        ? null
        : query(`process:${name}`, [
            'shell',
            'cat',
            `/proc/${pid}/stat`,
            `/proc/${pid}/status`,
          ]);
    const metadata =
      metadataQuery === null
        ? null
        : parsed(metadataQuery, (text) => processMetadata(text, pid));
    const metadataStatus =
      metadataQuery === null
        ? 'not-observed-no-pid'
        : metadataQuery.status !== 'ok'
          ? metadataQuery.status
          : metadata === null
            ? 'parse-error'
            : 'ok';
    const previousPid = previousProcesses.find(
      (entry) => entry?.name === name
    )?.pid;
    const pids = [
      ...new Set(
        [pid, validPid(previousPid) ? previousPid : null].filter(
          (value) => value !== null
        )
      ),
    ];
    const crashLogs = pids.map((logPid) => {
      const result = query(`crash-log:${name}:${logPid}`, [
        'logcat',
        '-d',
        '-b',
        'crash',
        '-v',
        'epoch',
        '--pid',
        String(logPid),
        '-t',
        String(LIMITS.maximumLogLines),
      ]);
      const observation = parsed(result, (text) => crashLog(text, logPid));
      if (observation?.complete === false) captureComplete = false;
      return {
        pid: logPid,
        pidSource: logPid === pid ? 'current' : 'previous-snapshot',
        status:
          observation === null
            ? result.status === 'ok'
              ? 'parse-error'
              : result.status
            : observation.complete
              ? 'ok'
              : 'incomplete',
        observation,
      };
    });
    processes.push({
      name,
      state,
      pid,
      lookupStatus:
        found.status === 'ok' && pid === null ? 'parse-error' : found.status,
      metadata,
      metadataStatus,
      crashLogs,
      crashLogCoverage:
        pids.length === 0
          ? 'not-observed-no-pid'
          : 'bounded-pid-crash-buffer-snapshot',
    });
  }
  const launchQuery = query('activity-state', [
    'shell',
    'dumpsys',
    'activity',
    'activities',
    'nitrofileviewer.example',
  ]);
  const launch = parsed(launchQuery, launchState);
  const launchStatus =
    launchQuery.status !== 'ok'
      ? launchQuery.status
      : launch === null
        ? 'parse-error'
        : 'ok';
  const packageExitHistory = PACKAGE_NAMES.map((packageName) => {
    const result = query(`exit-info:${packageName}`, [
      'shell',
      'dumpsys',
      'activity',
      'exit-info',
      packageName,
    ]);
    const observation = parsed(result, (text) => exitInfo(text, packageName));
    return {
      packageName,
      observation,
      commandStatus: result.status,
      observationStatus:
        result.status !== 'ok'
          ? result.status
          : observation === null
            ? 'parse-error'
            : 'ok',
    };
  });
  const finished = now();
  const clockValid =
    Number.isSafeInteger(finished) &&
    finished >= started &&
    finished <= 8_640_000_000_000_000;
  if (!clockValid || finished - started > LIMITS.captureTimeoutMs)
    captureComplete = false;
  return {
    schemaVersion: 1,
    phase,
    attempt,
    startedAt: new Date(started).toISOString(),
    finishedAt: clockValid ? new Date(finished).toISOString() : null,
    captureDurationMs: clockValid ? finished - started : null,
    captureComplete,
    budgetExhausted,
    commandCount: inputs.length,
    previousSnapshotStatus,
    coverage: {
      completeAttemptWindow: false,
      historicalExitRecordsAreNotAttemptAttributed: true,
      crashBufferRecordsAreNotAttemptAttributed: true,
      pidReuseNotExcluded: true,
      rawOutputRetained: false,
    },
    maestro:
      maestroResult === null
        ? null
        : {
            durationMs: integer(maestroResult.durationMs, 86_400_000),
            exitStatus: integer(maestroResult.status, 255),
            signal: safeSignal(maestroResult.signal),
            errorCode: safeError(
              maestroResult.errorCode ?? maestroResult.error?.code
            ),
            timedOut:
              maestroResult.timedOut === true ||
              maestroResult.error?.code === 'ETIMEDOUT',
          },
    processes,
    launch,
    launchStatus,
    packageExitHistory,
    inputs,
  };
}
