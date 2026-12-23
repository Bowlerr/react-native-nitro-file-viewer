import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';

// Repository-only diagnostics. The caller owns the selected ADB session and
// exclusive evidence writes. This module never launches an app, changes device
// state, opens a second session, or retains raw command output.
export const ANDROID_ATTEMPT_DIAGNOSTIC_LIMITS = Object.freeze({
  commandTimeoutMs: 750,
  captureTimeoutMs: 18_000,
  maximumCommands: 23,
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
const ATTEMPT_NONCE = /^[a-f0-9]{32}$/u;
const WORKER_EVENTS = new Set([
  'service_create', 'service_kill_intent',
  'worker_open_start', 'worker_open_complete',
  'worker_close_start', 'worker_close_complete',
  'client_disconnect', 'client_binding_died', 'client_close',
  'client_timeout', 'client_kill_intent', 'client_unbind',
]);
const WORKER_MARKER = /^v=1 event=([a-z_]+) workerPid=(0|[1-9]\d{0,6}) clientPid=(0|[1-9]\d{0,6}) backendId=(0|[1-9]\d{0,9}) operation=(0|[1-9]\d{0,9}) requestId=(0|[1-9]\d{0,9}) elapsedMs=(0|[1-9]\d{0,15})$/u;
const validPid = (value) =>
  Number.isSafeInteger(value) && value > 0 && value <= 4_194_304;
const integer = (value, maximum = 2_147_483_647) =>
  Number.isSafeInteger(value) && value >= 0 && value <= maximum ? value : null;
const safeSignal = (value) =>
  value == null ? null : SIGNALS.has(value) ? value : 'OTHER';
const safeError = (value) =>
  value == null ? null : ERROR_CODES.has(value) ? value : 'OTHER';
const validProcessIdentity = (metadata, pid) =>
  metadata !== null &&
  typeof metadata === 'object' &&
  metadata.pid === pid &&
  integer(metadata.uid) !== null &&
  /^\d{1,20}$/u.test(metadata.startTicks ?? '');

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

function workerLog(text) {
  let examinedLines = 0;
  let malformed = false;
  let limited = false;
  const observedMarkers = [];
  for (const line of text.split(/\r?\n/u)) {
    if (!line.trim() || /^--------- (?:beginning of|switch to) /u.test(line))
      continue;
    if (examinedLines >= LIMITS.maximumLogLines) {
      limited = true;
      break;
    }
    examinedLines += 1;
    const header = /^(\d{10,11})\.(\d{1,9})\s+([1-9]\d{0,6})\s+([1-9]\d{0,6})\s+I\s+NFVWorkerExit\s*:\s*(.*)$/u.exec(line);
    const body = header && WORKER_MARKER.exec(header[5]);
    if (!body || !WORKER_EVENTS.has(body[1])) {
      malformed = true;
      continue;
    }
    const [, event, workerPidText, clientPidText, backendIdText,
      operationText, requestIdText, elapsedMsText] = body;
    const [workerPid, clientPid, backendId, operation, requestId, elapsedMs] = [
      workerPidText, clientPidText, backendIdText, operationText,
      requestIdText, elapsedMsText,
    ].map(Number);
    const emitterPid = Number(header[3]);
    const threadPid = Number(header[4]);
    const timestampEpochMillis = Number(header[1]) * 1_000 +
      Number(header[2].slice(0, 3).padEnd(3, '0'));
    const service = event.startsWith('service_');
    const worker = event.startsWith('worker_');
    const expectedOperation = event.startsWith('worker_open_') ? 1 :
      event.startsWith('worker_close_') ? 11 : null;
    if (
      !validPid(emitterPid) ||
      !validPid(threadPid) ||
      !Number.isSafeInteger(timestampEpochMillis) ||
      timestampEpochMillis > 8_640_000_000_000_000 ||
      !Number.isSafeInteger(elapsedMs) ||
      ![backendId, operation, requestId].every(
        (value) => integer(value) !== null
      ) ||
      (workerPid !== 0 && !validPid(workerPid)) ||
      (clientPid !== 0 && !validPid(clientPid)) ||
      (service && (workerPid === 0 || clientPid !== 0 || backendId !== 0 ||
        operation !== 0 || requestId !== 0)) ||
      (worker && (workerPid === 0 || clientPid === 0 || backendId === 0 ||
        requestId === 0 || operation !== expectedOperation)) ||
      (!service && !worker && (clientPid === 0 || backendId === 0 ||
        (event === 'client_timeout'
          ? (operation < 1 || operation > 17 ||
            (requestId === 0 && operation !== 1))
          : event === 'client_kill_intent'
            ? (workerPid === 0 ||
              !(operation === 0 && requestId === 0 ||
                operation >= 1 && operation <= 17 && requestId > 0))
            : operation !== 0 || requestId !== 0))) ||
      emitterPid !== (service || worker ? workerPid : clientPid)
    ) {
      malformed = true;
      continue;
    }
    observedMarkers.push({
      event, timestampEpochMillis, emitterPid, workerPid, clientPid,
      backendId, operation, requestId, elapsedMs,
    });
  }
  limited ||= examinedLines >= LIMITS.maximumLogLines;
  return {
    complete: !malformed && !limited,
    malformed,
    limited,
    observedMarkers,
    observedMarkerCount: malformed || limited ? null : observedMarkers.length,
    meaning: 'bounded-tagged-main-buffer-not-kill-or-attempt-proof',
  };
}

function workerMarkerIdentity(marker, processes, previousProcesses) {
  const index = marker.event.startsWith('client_') ? 0 : 1;
  const current = processes[index];
  const previous = previousProcesses.find((entry) => entry?.name === current.name);
  const matches = (entry) => validProcessIdentity(entry?.metadata, entry?.pid) &&
    entry.pid === marker.emitterPid;
  const before = matches(previous) ? previous.metadata : null;
  const after = matches(current) ? current.metadata : null;
  const status = before && after
    ? before.uid === after.uid && before.startTicks === after.startTicks
      ? 'same-process-candidate' : 'ambiguous'
    : after ? 'current-candidate'
      : before ? 'previous-candidate' : 'unobserved';
  const candidate = status === 'ambiguous' ? null : after ?? before;
  return {
    status,
    uid: candidate?.uid ?? null,
    startTicks: candidate?.startTicks ?? null,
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

function exitInteger(token, minimum = 0) {
  if (token === '-0' || !/^-?(?:0|[1-9]\d{0,9})$/u.test(token ?? ''))
    return null;
  const value = Number(token);
  return value >= minimum && value <= 2_147_483_647 ? value : null;
}

export function normalizeAndroidExitTimestamp(value) {
  if (typeof value !== 'string' || value.length > 23) return null;
  const match =
    /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?$/u.exec(
      value ?? ''
    );
  if (!match) return null;
  const [, yearText, monthText, dayText, hourText, minuteText, secondText] =
    match;
  const [year, month, day, hour, minute, second] = [
    yearText,
    monthText,
    dayText,
    hourText,
    minuteText,
    secondText,
  ].map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (
    year === 0 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > days[month - 1] ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  )
    return null;
  // Validate a device-local label only: no timezone, clock conversion, ordering
  // against host time, or attribution to the current attempt is established.
  return value;
}

function exitInfo(text, packageName) {
  const lines = text.split(/\r?\n/u);
  // OxygenOS prepends one timestamp to dumpsys output, including empty histories.
  if (/^---- TIME \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}:\d{2} ----$/u.test(lines[0]))
    lines.shift();
  if (lines.at(-1) === '') lines.pop();
  if (
    lines[0] !==
      'ACTIVITY MANAGER PROCESS EXIT INFO (dumpsys activity exit-info)' ||
    !lines[1]?.startsWith(
      'Last Timestamp of Persistence Into Persistent Storage: '
    ) ||
    normalizeAndroidExitTimestamp(
      lines[1].slice(
        'Last Timestamp of Persistence Into Persistent Storage: '.length
      )
    ) === null
  )
    return null;
  // AppExitInfoTracker.dumpHistoryProcessExitInfo() emits this package/UID
  // framing and resets the sequential record index within each UID group.
  // https://android.googlesource.com/platform/frameworks/base/+/master/services/core/java/com/android/server/am/AppExitInfoTracker.java
  let cursor = 2;
  if (
    cursor < lines.length &&
    lines[cursor++].trim() !== `package: ${packageName}`
  )
    return null;
  const groups = new Set();
  let recordIndex = null;
  let totalRecords = 0;
  const records = [];
  while (cursor < lines.length) {
    const heading = lines[cursor].trim();
    const group = /^Historical Process Exit for uid=(\S+)$/u.exec(heading);
    if (group) {
      const uid = exitInteger(group[1]);
      if (
        uid === null ||
        groups.has(uid) ||
        groups.size >= LIMITS.maximumExitRecords
      )
        return null;
      groups.add(uid);
      recordIndex = 0;
      cursor += 1;
      continue;
    }
    if (
      recordIndex === null ||
      heading !== `ApplicationExitInfo #${recordIndex}:` ||
      totalRecords >= LIMITS.maximumExitRecords
    )
      return null;
    recordIndex += 1;
    totalRecords += 1;
    // AOSP ApplicationExitInfo.dump() emits these two structural lines before
    // the sensitive importance/description/state/trace line. Never search the
    // latter for fields, even when a required field is absent or malformed.
    // https://android.googlesource.com/platform/frameworks/base/+/refs/heads/main/core/java/android/app/ApplicationExitInfo.java
    const identity =
      /^(?:timestamp=([^=]*?)\s+)?pid=(\S+)\s+realUid=(\S+)\s+packageUid=(\S+)\s+definingUid=(\S+)\s+user=(\S+)$/u.exec(
        lines[cursor + 1]?.trim() ?? ''
      );
    const process =
      /^process=(\S+)\s+reason=(\S+)\s+\([^=]*\)\s+subreason=(\S+)\s+\([^=]*\)\s+status=(\S+)$/u.exec(
        lines[cursor + 2]?.trim() ?? ''
      );
    const payload =
      /^importance=(\S+)\s+pss=\S+\s+rss=\S+\s+description=[^\r\n]*\s+state=(empty|(?:0|[1-9]\d{0,9}) bytes)\s+trace=\S+$/u.exec(
        lines[cursor + 3]?.trim() ?? ''
      );
    if (
      !identity ||
      !process ||
      !payload ||
      exitInteger(payload[1], -2_147_483_648) === null ||
      (payload[2] !== 'empty' && exitInteger(payload[2].split(' ')[0]) === null)
    )
      return null;
    // Consume a complete record before considering another header. Multiline
    // description/trace continuations, incomplete payloads, unexpected trailing
    // lines and ambiguous group boundaries fail closed. A fully forged but
    // self-consistent frame is still indistinguishable in unescaped dumpsys
    // text: framing validation is not record-authenticity or provenance proof.
    cursor += 4;
    const [
      ,
      timestamp,
      pidText,
      realUidText,
      packageUidText,
      definingUidText,
      userText,
    ] = identity;
    const [, name, reasonText, subreasonText, statusText] = process;
    const pid = exitInteger(pidText);
    const realUid = exitInteger(realUidText);
    const packageUid = exitInteger(packageUidText);
    const definingUid = exitInteger(definingUidText);
    const reason = exitInteger(reasonText);
    const status = exitInteger(statusText, -2_147_483_648);
    if (
      !validPid(pid) ||
      [
        realUid,
        packageUid,
        definingUid,
        exitInteger(userText),
        exitInteger(subreasonText),
        status,
      ].includes(null) ||
      !Object.hasOwn(EXIT_REASONS, reason)
    )
      return null;
    if (
      !PROCESS_NAMES.includes(name) ||
      !(name === packageName || name.startsWith(`${packageName}:`))
    )
      continue;
    records.push({
      processName: name,
      pid,
      realUid,
      packageUid,
      definingUid,
      reason: EXIT_REASONS[reason],
      status,
      // getStatus() documents these meanings; neither identifies the initiator
      // or explains a kill. Other reasons retain the Java int uninterpreted.
      statusMeaning:
        reason === 1
          ? 'exit-code'
          : reason === 2
            ? 'signal-number'
            : 'uninterpreted',
      deviceLocalTimestamp: normalizeAndroidExitTimestamp(timestamp),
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
 * PID candidates after an app/driver exits. Both v1 and v2 previous snapshots
 * supply PID candidates only; no prior exit metadata is promoted or inferred.
 * Returned data is JSON-serializable.
 * captureComplete means applicable bounded queries succeeded, never zero crashes
 * or complete coverage of an attempt/hang. The caller must inspect observations.
 * Wall time labels the capture; a monotonic clock alone bounds command time and
 * supplies captureDurationMs. A wall-clock jump cannot renew the query budget.
 */
export function captureAndroidAttemptDiagnostics({
  runSelectedAdb,
  phase,
  attempt,
  previousSnapshot = null,
  maestroResult = null,
  attemptNonce = null,
  now = Date.now,
  monotonicNow = () => performance.now(),
}) {
  if (
    typeof runSelectedAdb !== 'function' ||
    typeof now !== 'function' ||
    typeof monotonicNow !== 'function'
  )
    throw new TypeError(
      'A synchronous selected-ADB callback, wall clock, and monotonic clock are required.'
    );
  if (
    !PHASES.has(phase) ||
    !Number.isSafeInteger(attempt) ||
    attempt < 1 ||
    attempt > 99
  )
    throw new TypeError('Invalid diagnostic phase or attempt.');
  if (attemptNonce !== null && !ATTEMPT_NONCE.test(attemptNonce))
    throw new TypeError('Invalid diagnostic attempt nonce.');
  const version = attemptNonce === null ? 2 : 4;
  const captureTimeoutMs = version === 4 ? LIMITS.captureTimeoutMs : 17_000;
  const maximumCommands = version === 4 ? LIMITS.maximumCommands : 22;
  const started = now();
  if (
    !Number.isSafeInteger(started) ||
    started < 0 ||
    started > 8_640_000_000_000_000
  )
    throw new TypeError('Invalid diagnostic clock.');
  const startedMonotonic = monotonicNow();
  if (!Number.isFinite(startedMonotonic) || startedMonotonic < 0)
    throw new TypeError('Invalid monotonic diagnostic clock.');
  let captureComplete = true;
  let budgetExhausted = false;
  const inputs = [];
  function query(kind, args, absentAllowed = false) {
    const elapsed = monotonicNow() - startedMonotonic;
    const remaining = Math.floor(captureTimeoutMs - elapsed);
    if (
      inputs.length >= maximumCommands ||
      !Number.isFinite(elapsed) ||
      elapsed < 0 ||
      remaining <= 0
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
          remaining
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
  function probeDeviceClock() {
    const wallBefore = now();
    const monotonicBefore = monotonicNow();
    const result = query('device-clock', ['shell', 'date', '+%s%z']);
    const wallAfter = now();
    const monotonicAfter = monotonicNow();
    const empty = (status) => ({
      status,
      offsetMinMs: null,
      offsetMaxMs: null,
      roundTripMs: null,
      timezoneOffsetMinutes: null,
    });
    if (result.status !== 'ok') return empty('command-failed');
    const match = /^(\d{10,11})([+-])(\d{2})(\d{2})\r?\n?$/u.exec(
      result.text
    );
    if (!match) return empty('malformed');
    const seconds = Number(match[1]);
    const hours = Number(match[3]);
    const minutes = Number(match[4]);
    const zone = (match[2] === '-' ? -1 : 1) * (hours * 60 + minutes);
    if (
      !Number.isSafeInteger(seconds) ||
      hours > 14 ||
      minutes > 59 ||
      (hours === 14 && minutes !== 0) ||
      !Number.isSafeInteger(wallBefore) ||
      !Number.isSafeInteger(wallAfter) ||
      wallBefore < 0 ||
      wallAfter < wallBefore ||
      !Number.isFinite(monotonicBefore) ||
      !Number.isFinite(monotonicAfter) ||
      monotonicAfter < monotonicBefore
    )
      return empty('malformed');
    const roundTripMs = Math.ceil(monotonicAfter - monotonicBefore);
    if (roundTripMs > LIMITS.commandTimeoutMs) return empty('rtt-exceeded');
    if (
      Math.abs(
        wallAfter - wallBefore - (monotonicAfter - monotonicBefore)
      ) > 100
    )
      return empty('wall-jump');
    const offsetMinMs = seconds * 1_000 - wallAfter;
    const offsetMaxMs = seconds * 1_000 + 999 - wallBefore;
    if (
      !Number.isSafeInteger(offsetMinMs) ||
      !Number.isSafeInteger(offsetMaxMs) ||
      offsetMinMs > offsetMaxMs ||
      Math.abs(offsetMinMs) > 86_400_000 ||
      Math.abs(offsetMaxMs) > 86_400_000
    )
      return empty('offset-out-of-range');
    return {
      status: 'ok',
      offsetMinMs,
      offsetMaxMs,
      roundTripMs,
      timezoneOffsetMinutes: zone,
    };
  }
  const firstClock = version >= 3 ? probeDeviceClock() : null;
  const previousSnapshotStatus =
    previousSnapshot === null
      ? 'not-provided'
      : phase === 'after-maestro' &&
          (version >= 3
            ? previousSnapshot.schemaVersion === version
            : [1, 2].includes(previousSnapshot.schemaVersion)) &&
          previousSnapshot.phase === 'before-maestro' &&
          previousSnapshot.attempt === attempt &&
          (version < 3 ||
            (previousSnapshot.schemaVersion === version &&
              previousSnapshot.attemptNonce === attemptNonce)) &&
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
    const previousMetadata = previousProcesses.find(
      (entry) => entry?.name === name
    )?.metadata;
    const identityComparison =
      version < 3 || previousSnapshotStatus !== 'accepted'
        ? 'not-applicable'
        : !validProcessIdentity(metadata, pid) ||
            !validProcessIdentity(previousMetadata, previousPid)
          ? 'not-comparable'
          : metadata.pid !== previousMetadata.pid
            ? 'different-pid'
            : metadata.uid === previousMetadata.uid &&
                metadata.startTicks === previousMetadata.startTicks
              ? 'same-process'
              : 'pid-reused';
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
      ...(version >= 3 ? { identityComparison } : {}),
    });
  }
  const launchQuery = query('activity-state', [
    'shell',
    'dumpsys',
    'activity',
    '-p',
    'nitrofileviewer.example',
    'activities',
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
  const workerLogResult = version === 4
    ? query('worker-log', [
        'logcat', '-d', '-b', 'main', '-v', 'epoch', '-t',
        String(LIMITS.maximumLogLines), 'NFVWorkerExit:I', '*:S',
      ])
    : null;
  let workerObservation = workerLogResult === null ? null :
    parsed(workerLogResult, workerLog);
  if (workerObservation !== null) workerObservation = {
    ...workerObservation,
    observedMarkers: workerObservation.observedMarkers.map((marker) => ({
      ...marker,
      emitterIdentity: workerMarkerIdentity(marker, processes, previousProcesses),
    })),
  };
  if (workerObservation?.complete === false) captureComplete = false;
  const workerLogStatus = workerLogResult === null ? null :
    workerObservation === null
      ? workerLogResult.status === 'ok' ? 'parse-error' : workerLogResult.status
      : workerObservation.complete ? 'ok' : 'incomplete';
  const secondClock = version >= 3 ? probeDeviceClock() : null;
  const clockSamples = version >= 3 ? [firstClock, secondClock] : null;
  const clockUsable =
    version >= 3 &&
    clockSamples.every((sample) => sample.status === 'ok') &&
    firstClock.timezoneOffsetMinutes === secondClock.timezoneOffsetMinutes &&
    Math.max(firstClock.offsetMinMs, secondClock.offsetMinMs) <=
      Math.min(firstClock.offsetMaxMs, secondClock.offsetMaxMs);
  if (version >= 3 && !clockUsable) captureComplete = false;
  const clockCalibration =
    version >= 3
      ? {
          status: clockUsable ? 'ok' : 'unusable',
          offsetMinMs: clockUsable
            ? Math.max(firstClock.offsetMinMs, secondClock.offsetMinMs)
            : null,
          offsetMaxMs: clockUsable
            ? Math.min(firstClock.offsetMaxMs, secondClock.offsetMaxMs)
            : null,
          timezoneOffsetMinutes: clockUsable
            ? firstClock.timezoneOffsetMinutes
            : null,
          samples: clockSamples,
        }
      : null;
  const finished = now();
  const monotonicDuration = monotonicNow() - startedMonotonic;
  const monotonicValid =
    Number.isFinite(monotonicDuration) &&
    monotonicDuration >= 0 &&
    monotonicDuration <= Number.MAX_SAFE_INTEGER;
  const clockValid =
    Number.isSafeInteger(finished) &&
    finished >= started &&
    finished <= 8_640_000_000_000_000;
  if (
    !clockValid ||
    finished - started > captureTimeoutMs ||
    !monotonicValid ||
    monotonicDuration > captureTimeoutMs ||
    (version >= 3 &&
      Math.abs(finished - started - monotonicDuration) > 100)
  )
    captureComplete = false;
  return {
    schemaVersion: version,
    phase,
    attempt,
    startedAt: new Date(started).toISOString(),
    finishedAt: clockValid ? new Date(finished).toISOString() : null,
    captureDurationMs: monotonicValid ? Math.ceil(monotonicDuration) : null,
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
      ...(version === 4 ? { workerMainBufferRecordsAreNotAttemptAttributed: true } : {}),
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
    ...(version >= 3 ? { attemptNonce, clockCalibration } : {}),
    ...(version === 4 ? { workerLog: {
      status: workerLogStatus,
      observation: workerObservation,
    } } : {}),
  };
}
