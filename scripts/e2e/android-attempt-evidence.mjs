#!/usr/bin/env node

import { createHash } from 'node:crypto';
import {
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeAndroidExitTimestamp } from './android-attempt-diagnostics.mjs';

const COVERAGE = 'MAESTRO_ONLY_BOUNDED_SNAPSHOTS';
const SCOPE_COUNTS = Object.freeze({
  'android-office-documents': 5,
  'android-office-all': 30,
  'android-release-all': 46,
});
const FOCUSED_FLOWS = [
  'open-document.doc',
  'open-document.docx',
  'password-document-password.doc',
  'password-document-password.docx',
  'fixture-source-integrity',
];
const UNICODE_FLOWS = new Set([
  'password-document-unicode-password.doc',
  'password-document-unicode-password.docx',
  'password-document-unicode-password.odt',
  'password-spreadsheet-unicode-password.xls',
  'password-spreadsheet-unicode-password.xlsx',
  'password-spreadsheet-unicode-password.ods',
  'password-presentation-unicode-password.pptx',
  'password-presentation-unicode-password.ppsx',
  'password-presentation-unicode-password.odp',
]);
const PHASES = Object.freeze({
  beforeRefresh: 'before-refresh',
  beforeMaestro: 'before-maestro',
  afterMaestro: 'after-maestro',
});
const OUTCOMES = new Set(['passed', 'maestro-failed', 'refresh-failed']);
const SIGNALS = new Set([
  'SIGTERM',
  'SIGKILL',
  'SIGINT',
  'SIGHUP',
  'SIGABRT',
  'OTHER',
]);
const ERRORS = new Set([
  'ETIMEDOUT',
  'ENOBUFS',
  'ENOENT',
  'EACCES',
  'EPERM',
  'ECONNRESET',
  'EPIPE',
  'OTHER',
]);
const OUTPUT_NAMES = [
  'attempt-evidence.json',
  'attempt-evidence-sha256.txt',
  'attempt-evidence.env',
];
const MAX_FILE_BYTES = 1024 * 1024;
const EXIT_PACKAGES = [
  'nitrofileviewer.example',
  'dev.mobile.maestro',
  'dev.mobile.maestro.test',
];
const EXIT_PROCESS_NAMES = new Set([
  ...EXIT_PACKAGES,
  'nitrofileviewer.example:nitro_file_viewer_office',
]);
const EXIT_REASONS = new Set([
  'unknown',
  'exit-self',
  'signaled',
  'low-memory',
  'java-crash',
  'native-crash',
  'anr',
  'initialization-failure',
  'permission-change',
  'excessive-resource-usage',
  'user-requested',
  'user-stopped',
  'dependency-died',
  'other',
  'freezer',
  'package-state-change',
  'package-update',
]);
const EXIT_QUERY_STATUSES = new Set([
  'ok',
  'budget-exhausted',
  'callback-threw',
  'invalid-result',
  'truncated',
  'command-error',
  'signaled',
  'nonzero-exit',
  'stderr-output',
]);
const WORKER_EVENTS = new Set([
  'service_create', 'service_kill_intent',
  'worker_open_start', 'worker_open_complete',
  'worker_close_start', 'worker_close_complete',
  'client_disconnect', 'client_binding_died', 'client_close',
  'client_timeout', 'client_kill_intent', 'client_unbind',
]);

function fail(code) {
  throw new Error(`Android attempt evidence: ${code}`);
}
function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}
function same(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}
function exactKeys(value, keys) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    same(Object.keys(value).sort(), [...keys].sort())
  );
}
function safePath(path) {
  if (
    typeof path !== 'string' ||
    !/^[A-Za-z0-9_.\/-]+$/u.test(path) ||
    path.split('/').some((part) => !part || part === '.' || part === '..')
  )
    fail('unsafe path');
  return path;
}
function rootDirectory(root) {
  const absolute = resolve(root);
  const metadata = lstatSync(absolute);
  if (!metadata.isDirectory() || metadata.isSymbolicLink()) fail('unsafe root');
  return absolute;
}
function regularFile(root, path) {
  const parts = safePath(path).split('/');
  let current = root;
  for (const [index, part] of parts.entries()) {
    current = join(current, part);
    const metadata = lstatSync(current);
    if (
      metadata.isSymbolicLink() ||
      (index === parts.length - 1
        ? !metadata.isFile() || metadata.size === 0
        : !metadata.isDirectory())
    )
      fail('unsafe or empty file');
    if (index === parts.length - 1)
      return { path: current, bytes: metadata.size };
  }
  fail('missing file');
}
function fileBytes(root, path) {
  const item = regularFile(root, path);
  if (item.bytes > MAX_FILE_BYTES) fail('file size limit');
  const bytes = readFileSync(item.path);
  if (bytes.length !== item.bytes) fail('file changed during read');
  return bytes;
}
function jsonBytes(bytes) {
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    fail('invalid JSON');
  }
}
function requireScope(scope) {
  if (!Object.hasOwn(SCOPE_COUNTS, scope)) fail('unsupported scope');
}
function canonicalFlowNames(root) {
  return readdirSync(root)
    .filter((name) => name.endsWith('.xml'))
    .map((name) => {
      regularFile(root, name);
      return name.slice(0, -4);
    })
    .filter((name) => !UNICODE_FLOWS.has(name))
    .sort();
}
function nfvInventory(root) {
  const paths = [];
  let entries = 0;
  function walk(directory, prefix, depth) {
    if (depth > 16) fail('inventory depth limit');
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      entries += 1;
      if (entries > 20_000) fail('inventory entry limit');
      if (entry.isSymbolicLink()) fail('symlink in evidence inventory');
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory())
        walk(join(directory, entry.name), path, depth + 1);
      else if (entry.isFile()) {
        if (/^nfv-.*\.json$/u.test(entry.name)) paths.push(safePath(path));
      } else fail('nonregular evidence inventory entry');
    }
  }
  walk(root, '', 0);
  return paths.sort();
}
function validMaestro(value) {
  return (
    exactKeys(value, [
      'durationMs',
      'exitStatus',
      'signal',
      'errorCode',
      'timedOut',
    ]) &&
    (value.durationMs === null ||
      (Number.isSafeInteger(value.durationMs) &&
        value.durationMs >= 0 &&
        value.durationMs <= 86_400_000)) &&
    (value.exitStatus === null ||
      (Number.isSafeInteger(value.exitStatus) &&
        value.exitStatus >= 0 &&
        value.exitStatus <= 255)) &&
    (value.signal === null || SIGNALS.has(value.signal)) &&
    (value.errorCode === null || ERRORS.has(value.errorCode)) &&
    typeof value.timedOut === 'boolean'
  );
}
// Version 1 remains replayable under its historical contract. Version 2 adds
// bounded exit metadata, not complete-window observation or causal attribution.
function validateSnapshotV2(snapshot, version = 2) {
  const boundedInteger = (value, maximum = 2_147_483_647) =>
    Number.isSafeInteger(value) && value >= 0 && value <= maximum;
  if (
    !exactKeys(snapshot.coverage, [
      'completeAttemptWindow',
      'historicalExitRecordsAreNotAttemptAttributed',
      'crashBufferRecordsAreNotAttemptAttributed',
      'pidReuseNotExcluded',
      'rawOutputRetained',
      ...(version === 4 ? ['workerMainBufferRecordsAreNotAttemptAttributed'] : []),
    ]) ||
    snapshot.coverage.completeAttemptWindow !== false ||
    snapshot.coverage.historicalExitRecordsAreNotAttemptAttributed !== true ||
    snapshot.coverage.crashBufferRecordsAreNotAttemptAttributed !== true ||
    snapshot.coverage.pidReuseNotExcluded !== true ||
    snapshot.coverage.rawOutputRetained !== false ||
    (version === 4 &&
      snapshot.coverage.workerMainBufferRecordsAreNotAttemptAttributed !== true) ||
    !Array.isArray(snapshot.packageExitHistory) ||
    snapshot.packageExitHistory.length !== EXIT_PACKAGES.length
  )
    fail('version 2 coverage schema');
  for (const [index, entry] of snapshot.packageExitHistory.entries()) {
    if (
      !exactKeys(entry, [
        'packageName',
        'observation',
        'commandStatus',
        'observationStatus',
      ]) ||
      entry.packageName !== EXIT_PACKAGES[index] ||
      !EXIT_QUERY_STATUSES.has(entry.commandStatus) ||
      !(
        EXIT_QUERY_STATUSES.has(entry.observationStatus) ||
        entry.observationStatus === 'parse-error'
      )
    )
      fail('version 2 exit history schema');
    if (
      snapshot.captureComplete &&
      (entry.commandStatus !== 'ok' ||
        entry.observationStatus !== 'ok' ||
        entry.observation === null)
    )
      fail('version 2 incomplete exit history');
    if (entry.observation === null) {
      if (
        entry.observationStatus !==
        (entry.commandStatus === 'ok' ? 'parse-error' : entry.commandStatus)
      )
        fail('version 2 inconsistent null exit status');
      continue;
    }
    const observation = entry.observation;
    if (
      entry.commandStatus !== 'ok' ||
      entry.observationStatus !== 'ok' ||
      !exactKeys(observation, ['records', 'observedRecordCount', 'meaning']) ||
      observation.meaning !==
        'retained-package-exit-history-not-attempt-attribution' ||
      !Array.isArray(observation.records) ||
      observation.records.length > 32 ||
      observation.observedRecordCount !== observation.records.length
    )
      fail('version 2 exit observation schema');
    for (const record of observation.records) {
      const expectedMeaning =
        record?.reason === 'exit-self'
          ? 'exit-code'
          : record?.reason === 'signaled'
            ? 'signal-number'
            : 'uninterpreted';
      if (
        !exactKeys(record, [
          'processName',
          'pid',
          'realUid',
          'packageUid',
          'definingUid',
          'reason',
          'status',
          'statusMeaning',
          'deviceLocalTimestamp',
        ]) ||
        !EXIT_PROCESS_NAMES.has(record.processName) ||
        !(
          record.processName === entry.packageName ||
          record.processName.startsWith(`${entry.packageName}:`)
        ) ||
        !boundedInteger(record.pid, 4_194_304) ||
        record.pid === 0 ||
        !boundedInteger(record.realUid) ||
        !boundedInteger(record.packageUid) ||
        !boundedInteger(record.definingUid) ||
        !Number.isSafeInteger(record.status) ||
        record.status < -2_147_483_648 ||
        record.status > 2_147_483_647 ||
        !EXIT_REASONS.has(record.reason) ||
        record.statusMeaning !== expectedMeaning ||
        !(
          record.deviceLocalTimestamp === null ||
          (typeof record.deviceLocalTimestamp === 'string' &&
            normalizeAndroidExitTimestamp(record.deviceLocalTimestamp) ===
              record.deviceLocalTimestamp)
        )
      )
        fail('version 2 exit record schema');
    }
  }
}
function validateWorkerLog(snapshot) {
  const log = snapshot.workerLog;
  const input = snapshot.inputs.filter((entry) => entry.kind === 'worker-log');
  if (
    !exactKeys(log, ['status', 'observation']) ||
    ![
      'ok', 'incomplete', 'budget-exhausted', 'callback-threw',
      'invalid-result', 'truncated', 'command-error', 'signaled',
      'nonzero-exit', 'stderr-output',
    ].includes(log.status) ||
    input.length !== (log.status === 'budget-exhausted' ? 0 : 1) ||
    (log.status === 'budget-exhausted' &&
      (log.observation !== null || snapshot.captureComplete)) ||
    (input.length === 1 &&
      (snapshot.inputs.indexOf(input[0]) >= snapshot.inputs.length - 1 &&
        !(snapshot.budgetExhausted &&
          snapshot.clockCalibration.samples[1].status === 'command-failed') ||
        (input[0].status !== 'ok' &&
          (log.status !== input[0].status || log.observation !== null)) ||
        (input[0].status === 'ok' &&
          log.status !== (log.observation?.complete ? 'ok' : 'incomplete'))))
  ) fail('version 4 worker log binding');
  if (log.observation === null) {
    if (['ok', 'incomplete'].includes(log.status))
      fail('version 4 missing worker observation');
    return;
  }
  const observation = log.observation;
  if (
    !exactKeys(observation, [
      'complete', 'malformed', 'limited', 'observedMarkers',
      'observedMarkerCount', 'meaning',
    ]) ||
    observation.meaning !==
      'bounded-tagged-main-buffer-not-kill-or-attempt-proof' ||
    typeof observation.complete !== 'boolean' ||
    typeof observation.malformed !== 'boolean' ||
    typeof observation.limited !== 'boolean' ||
    observation.complete !== !(observation.malformed || observation.limited) ||
    !Array.isArray(observation.observedMarkers) ||
    observation.observedMarkers.length > 128 ||
    observation.observedMarkerCount !==
      (observation.complete ? observation.observedMarkers.length : null) ||
    (snapshot.captureComplete && !observation.complete)
  ) fail('version 4 worker observation');
  const boundedPid = (value) =>
    Number.isSafeInteger(value) && value >= 0 && value <= 4_194_304;
  const boundedInteger = (value, maximum = 2_147_483_647) =>
    Number.isSafeInteger(value) && value >= 0 && value <= maximum;
  for (const marker of observation.observedMarkers) {
    if (
      !exactKeys(marker, [
        'event', 'timestampEpochMillis', 'emitterPid', 'workerPid',
        'clientPid', 'backendId', 'operation', 'requestId', 'elapsedMs',
        'emitterIdentity',
      ]) ||
      !WORKER_EVENTS.has(marker.event) ||
      !boundedInteger(marker.timestampEpochMillis, 8_640_000_000_000_000) ||
      !boundedPid(marker.emitterPid) || marker.emitterPid === 0 ||
      !boundedPid(marker.workerPid) || !boundedPid(marker.clientPid) ||
      !boundedInteger(marker.backendId) ||
      !boundedInteger(marker.operation) ||
      !boundedInteger(marker.requestId) ||
      !boundedInteger(marker.elapsedMs, Number.MAX_SAFE_INTEGER) ||
      !exactKeys(marker.emitterIdentity, ['status', 'uid', 'startTicks']) ||
      ![
        'same-process-candidate', 'current-candidate',
        'previous-candidate', 'ambiguous', 'unobserved',
      ].includes(marker.emitterIdentity.status) ||
      ((marker.emitterIdentity.uid === null) !==
        (marker.emitterIdentity.startTicks === null)) ||
      (marker.emitterIdentity.uid !== null &&
        (!boundedInteger(marker.emitterIdentity.uid) ||
          !/^\d{1,20}$/u.test(marker.emitterIdentity.startTicks)))
    ) fail('version 4 worker marker');
    const service = marker.event.startsWith('service_');
    const worker = marker.event.startsWith('worker_');
    const expectedOperation = marker.event.startsWith('worker_open_') ? 1 :
      marker.event.startsWith('worker_close_') ? 11 : null;
    if (
      marker.emitterPid !== (service || worker ? marker.workerPid : marker.clientPid) ||
      (service && (marker.workerPid === 0 || marker.clientPid !== 0 ||
        marker.backendId !== 0 || marker.operation !== 0 ||
        marker.requestId !== 0)) ||
      (worker && (marker.workerPid === 0 || marker.clientPid === 0 ||
        marker.backendId === 0 || marker.requestId === 0 ||
        marker.operation !== expectedOperation)) ||
      (!service && !worker &&
        (marker.clientPid === 0 || marker.backendId === 0 ||
          (marker.event === 'client_timeout'
            ? (marker.operation < 1 || marker.operation > 17 ||
              (marker.requestId === 0 && marker.operation !== 1))
            : marker.event === 'client_kill_intent'
              ? (marker.workerPid === 0 ||
                !(marker.operation === 0 && marker.requestId === 0 ||
                  marker.operation >= 1 && marker.operation <= 17 &&
                    marker.requestId > 0))
              : marker.operation !== 0 || marker.requestId !== 0)))
    ) fail('version 4 worker marker relation');
  }
}

function expectedWorkerIdentity(marker, snapshot, previousSnapshot) {
  const index = marker.event.startsWith('client_') ? 0 : 1;
  const current = snapshot.processes[index];
  const previous = previousSnapshot?.processes[index];
  const matches = (process) =>
    process?.pid === marker.emitterPid &&
    process.metadata?.pid === marker.emitterPid &&
    Number.isSafeInteger(process.metadata.uid) &&
    /^\d{1,20}$/u.test(process.metadata.startTicks ?? '');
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

function validateSnapshotV3(snapshot, version = 3) {
  validateSnapshotV2(snapshot, version);
  if (
    !exactKeys(snapshot, [
      'schemaVersion', 'phase', 'attempt', 'startedAt', 'finishedAt',
      'captureDurationMs', 'captureComplete', 'budgetExhausted',
      'commandCount', 'previousSnapshotStatus', 'coverage', 'maestro',
      'processes', 'launch', 'launchStatus', 'packageExitHistory', 'inputs',
      'attemptNonce', 'clockCalibration',
      ...(version === 4 ? ['workerLog'] : []),
    ]) ||
    snapshot.schemaVersion !== version ||
    !/^[a-f0-9]{32}$/u.test(snapshot.attemptNonce) ||
    !Number.isSafeInteger(snapshot.commandCount) ||
    snapshot.commandCount < 0 ||
    snapshot.commandCount > (version === 4 ? 23 : 22) ||
    (snapshot.captureDurationMs !== null &&
      (!Number.isSafeInteger(snapshot.captureDurationMs) ||
        snapshot.captureDurationMs < 0 ||
        snapshot.captureDurationMs > (version === 4 ? 18_000 : 17_000))) ||
    !Array.isArray(snapshot.inputs) ||
    snapshot.inputs.length !== snapshot.commandCount ||
    !Array.isArray(snapshot.processes) ||
    snapshot.processes.length !== 4
  )
    fail('version 3 snapshot schema');
  const clock = snapshot.clockCalibration;
  if (
    !exactKeys(clock, [
      'status', 'offsetMinMs', 'offsetMaxMs',
      'timezoneOffsetMinutes', 'samples',
    ]) ||
    !['ok', 'unusable'].includes(clock.status) ||
    !Array.isArray(clock.samples) ||
    clock.samples.length !== 2
  )
    fail('version 3 clock schema');
  for (const sample of clock.samples) {
    if (
      !exactKeys(sample, [
        'status', 'offsetMinMs', 'offsetMaxMs',
        'roundTripMs', 'timezoneOffsetMinutes',
      ]) ||
      ![
        'ok', 'command-failed', 'malformed', 'rtt-exceeded',
        'wall-jump', 'offset-out-of-range',
      ].includes(sample.status)
    )
      fail('version 3 clock sample schema');
    if (sample.status === 'ok') {
      if (
        !Number.isSafeInteger(sample.offsetMinMs) ||
        !Number.isSafeInteger(sample.offsetMaxMs) ||
        sample.offsetMinMs > sample.offsetMaxMs ||
        Math.abs(sample.offsetMinMs) > 86_400_000 ||
        Math.abs(sample.offsetMaxMs) > 86_400_000 ||
        !Number.isSafeInteger(sample.roundTripMs) ||
        sample.roundTripMs < 0 ||
        sample.roundTripMs > 750 ||
        !Number.isSafeInteger(sample.timezoneOffsetMinutes) ||
        Math.abs(sample.timezoneOffsetMinutes) > 840
      )
        fail('version 3 clock sample bounds');
    } else if (
      sample.offsetMinMs !== null ||
      sample.offsetMaxMs !== null ||
      sample.roundTripMs !== null ||
      sample.timezoneOffsetMinutes !== null
    )
      fail('version 3 failed clock sample');
  }
  const [first, second] = clock.samples;
  const minimum = Math.max(first.offsetMinMs, second.offsetMinMs);
  const maximum = Math.min(first.offsetMaxMs, second.offsetMaxMs);
  const usable =
    first.status === 'ok' &&
    second.status === 'ok' &&
    first.timezoneOffsetMinutes === second.timezoneOffsetMinutes &&
    minimum <= maximum;
  if (
    clock.status !== (usable ? 'ok' : 'unusable') ||
    clock.offsetMinMs !== (usable ? minimum : null) ||
    clock.offsetMaxMs !== (usable ? maximum : null) ||
    clock.timezoneOffsetMinutes !==
      (usable ? first.timezoneOffsetMinutes : null) ||
    (snapshot.captureComplete && !usable)
  )
    fail('version 3 clock calibration');
  for (const [index, process] of snapshot.processes.entries()) {
    if (
      !exactKeys(process, [
        'name', 'state', 'pid', 'lookupStatus', 'metadata',
        'metadataStatus', 'crashLogs', 'crashLogCoverage',
        'identityComparison',
      ]) ||
      process.name !== [
        'nitrofileviewer.example',
        'nitrofileviewer.example:nitro_file_viewer_office',
        'dev.mobile.maestro',
        'dev.mobile.maestro.test',
      ][index] ||
      ![
        'not-applicable', 'not-comparable', 'different-pid',
        'same-process', 'pid-reused',
      ].includes(process.identityComparison)
    )
      fail('version 3 process schema');
    if (
      process.metadata !== null &&
      (!exactKeys(process.metadata, [
        'pid', 'uid', 'parentPid', 'state', 'startTicks',
      ]) ||
        process.metadata.pid !== process.pid ||
        !Number.isSafeInteger(process.metadata.uid) ||
        process.metadata.uid < 0 ||
        !Number.isSafeInteger(process.metadata.parentPid) ||
        process.metadata.parentPid < 0 ||
        !/^[RSDZTtXxKWPI]$/u.test(process.metadata.state) ||
        !/^\d{1,20}$/u.test(process.metadata.startTicks))
    )
      fail('version 3 process metadata');
    if (!Array.isArray(process.crashLogs) || process.crashLogs.length > 2)
      fail('version 3 crash log schema');
    for (const log of process.crashLogs) {
      if (
        !exactKeys(log, ['pid', 'pidSource', 'status', 'observation']) ||
        !Number.isSafeInteger(log.pid) ||
        log.pid < 1 ||
        log.pid > 4_194_304 ||
        !['current', 'previous-snapshot'].includes(log.pidSource) ||
        typeof log.status !== 'string' ||
        log.status.length > 32
      )
        fail('version 3 crash log schema');
      if (log.observation !== null) {
        if (
          !exactKeys(log.observation, [
            'complete', 'malformed', 'limited',
            'observedMarkers', 'observedMarkerCount',
          ]) ||
          typeof log.observation.complete !== 'boolean' ||
          typeof log.observation.malformed !== 'boolean' ||
          typeof log.observation.limited !== 'boolean' ||
          !Array.isArray(log.observation.observedMarkers) ||
          log.observation.observedMarkers.length > 128
        )
          fail('version 3 crash observation');
        for (const marker of log.observation.observedMarkers) {
          if (
            !exactKeys(marker, ['kind', 'timestampEpochSeconds']) ||
            ![
              'fatal-exception', 'native-fatal-signal', 'anr-marker',
            ].includes(marker.kind) ||
            !Number.isFinite(marker.timestampEpochSeconds) ||
            marker.timestampEpochSeconds < 0
          )
            fail('version 3 crash marker');
        }
      }
    }
  }
  if (
    snapshot.launch !== null &&
    (!exactKeys(snapshot.launch, [
      'mainActivityObserved', 'resumedMainActivityObserved', 'meaning',
    ]) ||
      typeof snapshot.launch.mainActivityObserved !== 'boolean' ||
      typeof snapshot.launch.resumedMainActivityObserved !== 'boolean' ||
      snapshot.launch.meaning !==
        'filtered-activity-snapshot-not-launch-or-render-success')
  )
    fail('version 3 launch schema');
  if (snapshot.maestro !== null && !validMaestro(snapshot.maestro))
    fail('version 3 Maestro schema');
  const validIdentity = (value) =>
    value === null ||
    (exactKeys(value, ['bytes', 'sha256', 'scope']) &&
      Number.isSafeInteger(value.bytes) &&
      value.bytes >= 0 &&
      value.bytes <= 64 * 1024 &&
      /^[a-f0-9]{64}$/u.test(value.sha256) &&
      ['bounded-prefix', 'complete-returned-stream'].includes(value.scope));
  for (const input of snapshot.inputs) {
    const short = exactKeys(input, ['kind', 'status', 'stdout', 'stderr']);
    const full = exactKeys(input, [
      'kind', 'status', 'exitStatus', 'signal', 'errorCode',
      'stdout', 'stderr',
    ]);
    if (
      (!short && !full) ||
      typeof input.kind !== 'string' ||
      !(version === 4 ? /^(?:device-clock|worker-log|activity-state|(?:pid|process|exit-info):[A-Za-z0-9_.:-]{1,90}|crash-log:[A-Za-z0-9_.:-]{1,90}:[1-9]\d{0,6})$/u : /^(?:device-clock|activity-state|(?:pid|process|exit-info):[A-Za-z0-9_.:-]{1,90}|crash-log:[A-Za-z0-9_.:-]{1,90}:[1-9]\d{0,6})$/u).test(input.kind) ||
      ![
        'ok', 'absent', 'callback-threw', 'invalid-result', 'truncated',
        'command-error', 'signaled', 'nonzero-exit', 'stderr-output',
      ].includes(input.status) ||
      !validIdentity(input.stdout) ||
      !validIdentity(input.stderr) ||
      (short &&
        (input.stdout !== null || input.stderr !== null ||
          !['callback-threw', 'invalid-result'].includes(input.status))) ||
      (full &&
        (input.exitStatus !== null &&
          (!Number.isSafeInteger(input.exitStatus) ||
            input.exitStatus < 0 || input.exitStatus > 255))) ||
      (full && input.signal !== null && !SIGNALS.has(input.signal)) ||
      (full && input.errorCode !== null && !ERRORS.has(input.errorCode))
    )
      fail('version 3 input schema');
  }
  const clockInputs = snapshot.inputs.filter(
    (input) => input.kind === 'device-clock'
  );
  const exhaustedV4 = version === 4 && snapshot.budgetExhausted &&
    !snapshot.captureComplete;
  if (
    (clockInputs.length > 0 && snapshot.inputs[0]?.kind !== 'device-clock') ||
    (!exhaustedV4 &&
      (snapshot.inputs.at(-1)?.kind !== 'device-clock' ||
        clockInputs.length !== 2)) ||
    (exhaustedV4 &&
      (clockInputs.length === 0 && snapshot.inputs.length !== 0 ||
        clockInputs.length === 2 &&
          snapshot.inputs.at(-1)?.kind !== 'device-clock' ||
        clockInputs.length > 2 ||
        clock.samples.slice(clockInputs.length).some(
          (sample) => sample.status !== 'command-failed'
        ))) ||
    clockInputs.some(
      (input, index) =>
        (input.status === 'ok') !==
        (clock.samples[index].status !== 'command-failed')
    )
  )
    fail('version 3 clock command binding');
  if (version === 4) validateWorkerLog(snapshot);
}
function validateRecords(root, scope, records) {
  requireScope(scope);
  if (
    !Array.isArray(records) ||
    records.length < SCOPE_COUNTS[scope] ||
    records.length > SCOPE_COUNTS[scope] * 5
  )
    fail('attempt count');
  const byFlow = new Map();
  const files = new Map();
  for (const record of records) {
    if (
      !exactKeys(record, [
        'flowName',
        'attempt',
        'outcome',
        'snapshots',
        'outcomePath',
      ]) ||
      typeof record.flowName !== 'string' ||
      !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/u.test(record.flowName) ||
      UNICODE_FLOWS.has(record.flowName) ||
      !Number.isSafeInteger(record.attempt) ||
      record.attempt < 1 ||
      record.attempt > 5 ||
      !OUTCOMES.has(record.outcome)
    )
      fail('record schema');
    const previous = byFlow.get(record.flowName) ?? [];
    if (
      record.attempt !== previous.length + 1 ||
      previous.at(-1)?.outcome === 'passed'
    )
      fail('attempt sequence');
    previous.push(record);
    byFlow.set(record.flowName, previous);
    const keys =
      record.outcome === 'refresh-failed'
        ? ['beforeRefresh']
        : Object.keys(PHASES);
    if (!exactKeys(record.snapshots, keys)) fail('snapshot inventory');
    const directory = `debug/${record.flowName}/attempt-${record.attempt}-`;
    const outcomePath = safePath(record.outcomePath);
    if (
      !outcomePath.startsWith(directory) ||
      !/^[A-Za-z0-9_-]{1,64}\/nfv-attempt-outcome\.json$/u.test(
        outcomePath.slice(directory.length)
      )
    )
      fail('attempt output path');
    const prefix = outcomePath.slice(0, -'nfv-attempt-outcome.json'.length);
    function read(path) {
      if (files.has(path)) fail('duplicate input file');
      const bytes = fileBytes(root, path);
      files.set(path, { path, bytes: bytes.length, sha256: digest(bytes) });
      return jsonBytes(bytes);
    }
    const snapshots = {};
    let snapshotVersion = null;
    let attemptNonce = null;
    for (const key of keys) {
      const phase = PHASES[key];
      const path = record.snapshots[key];
      if (path !== `${prefix}nfv-${phase}.json`) fail('snapshot path mismatch');
      const snapshot = read(path);
      if (
        ![1, 2, 3, 4].includes(snapshot?.schemaVersion) ||
        snapshot.phase !== phase ||
        snapshot.attempt !== record.attempt ||
        typeof snapshot.captureComplete !== 'boolean'
      )
        fail('snapshot schema');
      if (snapshot.schemaVersion === 2) validateSnapshotV2(snapshot);
      if (snapshot.schemaVersion === 3) validateSnapshotV3(snapshot);
      if (snapshot.schemaVersion === 4) validateSnapshotV3(snapshot, 4);
      if (snapshotVersion === null) {
        snapshotVersion = snapshot.schemaVersion;
        attemptNonce = snapshot.attemptNonce ?? null;
      } else if (
        (snapshotVersion >= 3 || snapshot.schemaVersion >= 3) &&
        (snapshot.schemaVersion !== snapshotVersion ||
          snapshot.attemptNonce !== attemptNonce)
      )
        fail('version 3/4 attempt binding');
      if (
        record.outcome === 'passed' &&
        key !== 'beforeRefresh' &&
        !snapshot.captureComplete
      )
        fail('mandatory snapshot incomplete');
      snapshots[key] = snapshot;
    }
    if (snapshotVersion >= 3 && record.outcome !== 'refresh-failed') {
      const previous = snapshots.beforeMaestro;
      const current = snapshots.afterMaestro;
      if (current.previousSnapshotStatus !== 'accepted')
        fail('version 3 previous snapshot binding');
      for (const [index, process] of current.processes.entries()) {
        const old = previous.processes[index];
        const beforeIdentity = old.metadata;
        const afterIdentity = process.metadata;
        const validIdentity = (value, pid) =>
          value !== null &&
          typeof value === 'object' &&
          value.pid === pid &&
          Number.isSafeInteger(value.uid) &&
          value.uid >= 0 &&
          /^\d{1,20}$/u.test(value.startTicks ?? '');
        const comparison =
          !validIdentity(beforeIdentity, old.pid) ||
          !validIdentity(afterIdentity, process.pid)
            ? 'not-comparable'
            : beforeIdentity.pid !== afterIdentity.pid
              ? 'different-pid'
              : beforeIdentity.uid === afterIdentity.uid &&
                  beforeIdentity.startTicks === afterIdentity.startTicks
                ? 'same-process'
                : 'pid-reused';
        if (process.identityComparison !== comparison)
          fail('version 3 process identity binding');
      }
    }
    if (snapshotVersion === 4) {
      for (const snapshot of Object.values(snapshots)) {
        const previous = snapshot.phase === 'after-maestro'
          ? snapshots.beforeMaestro : null;
        for (const marker of snapshot.workerLog.observation?.observedMarkers ?? []) {
          if (!same(marker.emitterIdentity,
            expectedWorkerIdentity(marker, snapshot, previous)))
            fail('version 4 worker identity binding');
        }
      }
    }
    const outcome = read(outcomePath);
    if (
      !exactKeys(outcome, [
        'schemaVersion',
        'flowName',
        'attempt',
        'outcome',
        'maestro',
      ]) ||
      outcome.schemaVersion !== 1 ||
      outcome.flowName !== record.flowName ||
      outcome.attempt !== record.attempt ||
      outcome.outcome !== record.outcome
    )
      fail('outcome mismatch');
    if (outcome.maestro !== null && !validMaestro(outcome.maestro))
      fail('outcome Maestro schema');
    if (record.outcome === 'refresh-failed') {
      if (outcome.maestro !== null) fail('refresh outcome has Maestro result');
    } else {
      if (!same(outcome.maestro, snapshots.afterMaestro.maestro ?? null))
        fail('Maestro result mismatch');
      if (
        record.outcome === 'passed' &&
        (!outcome.maestro ||
          outcome.maestro.exitStatus !== 0 ||
          outcome.maestro.signal !== null ||
          outcome.maestro.errorCode !== null ||
          outcome.maestro.timedOut ||
          outcome.maestro.durationMs === null)
      )
        fail('successful Maestro result missing');
      if (
        record.outcome === 'maestro-failed' &&
        outcome.maestro?.exitStatus === 0
      )
        fail('failed Maestro result inconsistent');
    }
  }
  const flowNames = [...byFlow.keys()].sort();
  if (
    flowNames.length !== SCOPE_COUNTS[scope] ||
    [...byFlow.values()].some(
      (attempts) => attempts.at(-1).outcome !== 'passed'
    )
  )
    fail('final successful flow inventory');
  if (
    scope === 'android-office-documents' &&
    !same(flowNames, [...FOCUSED_FLOWS].sort())
  )
    fail('focused flow inventory');
  if (!same(flowNames, canonicalFlowNames(root)))
    fail('canonical Maestro report inventory');
  const identities = [...files.values()].sort((left, right) =>
    left.path.localeCompare(right.path, 'en')
  );
  if (!same(identities.map(({ path }) => path).sort(), nfvInventory(root)))
    fail('diagnostic file inventory');
  return {
    files: identities,
    flowCount: flowNames.length,
    attemptCount: records.length,
    fileCount: identities.length,
  };
}
function manifestText(files) {
  return files.map(({ path, sha256 }) => `${sha256}  ${path}\n`).join('');
}
function envText(counts, summarySha256, manifestSha256) {
  return [
    'ATTEMPT_EVIDENCE_RESULT=PASS',
    `ATTEMPT_EVIDENCE_SCOPE=${COVERAGE}`,
    `ATTEMPT_EVIDENCE_FLOW_COUNT=${counts.flowCount}`,
    `ATTEMPT_EVIDENCE_ATTEMPT_COUNT=${counts.attemptCount}`,
    `ATTEMPT_EVIDENCE_FILE_COUNT=${counts.fileCount}`,
    `ATTEMPT_EVIDENCE_SUMMARY_SHA256=${summarySha256}`,
    `ATTEMPT_EVIDENCE_MANIFEST_SHA256=${manifestSha256}`,
    '',
  ].join('\n');
}
function resultFor(scope, records, counts, summarySha256, manifestSha256) {
  return {
    passed: true,
    scope,
    summary: envText(counts, summarySha256, manifestSha256),
    summarySha256,
    manifestSha256,
    flowCount: counts.flowCount,
    attemptCount: counts.attemptCount,
    fileCount: counts.fileCount,
    records,
  };
}

// This proof supplements canonical rendering evidence; it does not validate XML,
// screenshots, direct Unicode instrumentation, or historical timeout causality.
export function writeAndroidAttemptEvidence(evidenceRoot, scope, records) {
  const root = rootDirectory(evidenceRoot);
  for (const name of OUTPUT_NAMES) {
    try {
      lstatSync(join(root, name));
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    fail('output already exists');
  }
  const counts = validateRecords(root, scope, records);
  const manifest = manifestText(counts.files);
  const manifestSha256 = digest(manifest);
  const summaryBytes = `${JSON.stringify({ schemaVersion: 1, scope, coverage: COVERAGE, records, files: counts.files, manifestSha256 }, null, 2)}\n`;
  const result = resultFor(
    scope,
    records,
    counts,
    digest(summaryBytes),
    manifestSha256
  );
  writeFileSync(join(root, OUTPUT_NAMES[0]), summaryBytes, { flag: 'wx' });
  writeFileSync(join(root, OUTPUT_NAMES[1]), manifest, { flag: 'wx' });
  writeFileSync(join(root, OUTPUT_NAMES[2]), result.summary, { flag: 'wx' });
  return result;
}

export function verifyAndroidAttemptEvidence(
  evidenceRoot,
  scope,
  expectedSummarySha256
) {
  const root = rootDirectory(evidenceRoot);
  requireScope(scope);
  if (
    typeof expectedSummarySha256 !== 'string' ||
    !/^[a-f0-9]{64}$/u.test(expectedSummarySha256)
  )
    fail('missing summary pin');
  const summaryBytes = fileBytes(root, OUTPUT_NAMES[0]);
  if (digest(summaryBytes) !== expectedSummarySha256)
    fail('summary identity mismatch');
  const summary = jsonBytes(summaryBytes);
  if (
    !exactKeys(summary, [
      'schemaVersion',
      'scope',
      'coverage',
      'records',
      'files',
      'manifestSha256',
    ]) ||
    summary.schemaVersion !== 1 ||
    summary.scope !== scope ||
    summary.coverage !== COVERAGE
  )
    fail('summary schema');
  const counts = validateRecords(root, scope, summary.records);
  if (!same(summary.files, counts.files)) fail('input identity mismatch');
  const manifest = manifestText(counts.files);
  const manifestSha256 = digest(manifest);
  if (
    summary.manifestSha256 !== manifestSha256 ||
    fileBytes(root, OUTPUT_NAMES[1]).toString('utf8') !== manifest
  )
    fail('manifest identity mismatch');
  const result = resultFor(
    scope,
    summary.records,
    counts,
    expectedSummarySha256,
    manifestSha256
  );
  if (fileBytes(root, OUTPUT_NAMES[2]).toString('utf8') !== result.summary)
    fail('environment summary mismatch');
  return result;
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const [command, root, scope, expected, ...extra] = process.argv.slice(2);
    if (command !== 'verify' || !root || !scope || !expected || extra.length)
      fail('usage');
    process.stdout.write(
      verifyAndroidAttemptEvidence(root, scope, expected).summary
    );
  } catch {
    process.stderr.write('Android attempt evidence verification failed.\n');
    process.exitCode = 65;
  }
}
