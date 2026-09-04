#!/usr/bin/env node

import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  accessSync,
  chmodSync,
  constants,
  createReadStream,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const scriptPath = fileURLToPath(import.meta.url);
const projectRoot = resolve(dirname(scriptPath), '../..');
const PACKAGE_NAME = 'nitrofileviewer.example.performance';
const ACTIVITY_CLASS = 'nitrofileviewer.example.MainActivity';
export const EXACT_ANDROID_LIFECYCLE_COMPONENT = `${PACKAGE_NAME}/${ACTIVITY_CLASS}`;
const ACTIVITY = EXACT_ANDROID_LIFECYCLE_COMPONENT;
const WORKER_PROCESS = `${PACKAGE_NAME}:nitro_file_viewer_office`;
const PDF_WORKER_PROCESS = `${PACKAGE_NAME}:nitro_file_viewer_pdf`;
const ADB_SYNC_TIMEOUT_MS = 30_000;
const ADB_STREAM_TIMEOUT_MS = 180_000;
const DEFAULT_APK = join(
  projectRoot,
  '.artifacts',
  'performance',
  'android-exact-p-performance-host-20260829-a',
  'android',
  'apk',
  'app-release.apk'
);
const RETAINED_MANIFEST = join(
  projectRoot,
  '.artifacts',
  'performance',
  'android-exact-p-performance-host-20260829-a',
  'android',
  'manifest',
  'AndroidManifest.xml'
);
const RETAINED_MANIFEST_SHA256 =
  '91c5f3e96359f811fc93183770904c7ffba0c1280a2a85e32a2abbb95e269f34';
const MAXIMUM_LOGCAT_BYTES = 16 * 1024 * 1024;
const MAXIMUM_RETAINED_LOGCAT_BYTES = 2 * 1024 * 1024;
const MAXIMUM_PROCESS_TABLE_BYTES = 1024 * 1024;
const MAXIMUM_PROC_STAT_BYTES = 64 * 1024;
const QUIESCENCE_SAMPLES = 3;
const COMPLETE_RESULT_KEYS = Object.freeze([
  'cache_zero_acks',
  'cleanup_failures',
  'clear_calls',
  'cycles',
  'duration_ms',
  'errors',
  'fixture',
  'fixture_cleanup_acks',
  'native_cleanup_scope',
  'process_pid',
  'process_started_ms',
  'ready',
  'result',
  'run',
  'unmounts',
]);
const FAILED_RESULT_KEYS = Object.freeze([
  'cache_zero_acks',
  'cleanup_failures',
  'clear_calls',
  'code',
  'cycle',
  'cycles',
  'errors',
  'fixture',
  'fixture_cleanup_acks',
  'ready',
  'result',
  'run',
  'unmounts',
]);
const RUNNING_RESULT_KEYS = Object.freeze([
  'clear_calls',
  'cycle',
  'cycles',
  'fixture',
  'ready',
  'result',
  'run',
  'unmounts',
]);

export const EXACT_ANDROID_LIFECYCLE_HOST = Object.freeze({
  apkBytes: 373_247_986,
  apkSha256: 'ef7eb47f9024662b942107c22d70bae2de328f5eb62222d388676b4f84c5198a',
  applicationId: PACKAGE_NAME,
  activityClass: ACTIVITY_CLASS,
  activityComponent: EXACT_ANDROID_LIFECYCLE_COMPONENT,
  retainedManifestSha256: RETAINED_MANIFEST_SHA256,
  cyclesPerFixture: 50,
});

export const EXACT_ANDROID_LIFECYCLE_FIXTURES = Object.freeze([
  Object.freeze({
    id: 'benchmark-text-5mb.txt',
    slug: 'text',
    bytes: 5_242_908,
    sha256: 'c16d0e5b00dcea85cd5a299928105d6528b0bf98ecc4723e51fe3e6816a86972',
  }),
  Object.freeze({
    id: 'benchmark-csv-100k.csv',
    slug: 'csv',
    bytes: 2_619_002,
    sha256: 'b5aded0e1a796092a7e19e4a4dc6a10d1bddc4cc59bbd8e041e986dc0590221e',
  }),
  Object.freeze({
    id: 'benchmark-pdf-10mb.pdf',
    slug: 'pdf',
    bytes: 10_486_729,
    sha256: 'f8d6321dcc52ae886ae90e8f4043a7db68608b1402d5c825fb1e557b3864d3f4',
  }),
  Object.freeze({
    id: 'benchmark-document-50-pages.docx',
    slug: 'writer',
    bytes: 39_000,
    sha256: '8855922333213910e9f65c6703d0df74376a590a43e7d026c3b8608570845cdb',
  }),
  Object.freeze({
    id: 'benchmark-spreadsheet-100k-cells.xlsx',
    slug: 'calc',
    bytes: 631_350,
    sha256: 'd186260bb747a44ccc0b8878552813d9cc834ddeb536a4233e0166195bbd803a',
  }),
  Object.freeze({
    id: 'benchmark-presentation-100-slides.pptx',
    slug: 'impress',
    bytes: 286_227,
    sha256: 'ec4e198231b1077d2ba5403a057045688a95160bc3065d37439b563fcdfe2184',
  }),
]);

function isPlainObject(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

function positiveInteger(value, label) {
  if (!/^\d+$/u.test(String(value))) {
    throw new Error(`${label} must be a positive integer`);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`${label} must be a positive integer`);
  }
  return parsed;
}

function nonNegativeInteger(value, label) {
  if (!/^\d+$/u.test(String(value))) {
    throw new Error(`${label} must be a non-negative integer`);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new Error(`${label} must be a non-negative integer`);
  }
  return parsed;
}

function validateExactFieldSet(fields, expected, label) {
  const actual = Object.keys(fields).sort();
  const wanted = [...expected].sort();
  if (
    actual.length !== wanted.length ||
    actual.some((key, index) => key !== wanted[index])
  ) {
    const unknown = actual.filter((key) => !wanted.includes(key));
    const missing = wanted.filter((key) => !actual.includes(key));
    throw new Error(
      `${label} fields are not exact: unknown=${JSON.stringify(
        unknown
      )}, missing=${JSON.stringify(missing)}`
    );
  }
}

export function parseLifecycleLine(line) {
  if (
    typeof line !== 'string' ||
    line.length === 0 ||
    line.length > 8192 ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(line)
  ) {
    throw new Error('lifecycle result must be bounded printable text');
  }
  const tokens = line.trim().split(/\s+/u);
  if (tokens.shift() !== 'NFV_LIFECYCLE') {
    throw new Error('lifecycle result is missing the NFV_LIFECYCLE prefix');
  }
  const fields = {};
  for (const token of tokens) {
    const separator = token.indexOf('=');
    if (
      separator <= 0 ||
      separator !== token.lastIndexOf('=') ||
      separator === token.length - 1
    ) {
      throw new Error('lifecycle result contains a malformed field');
    }
    const key = token.slice(0, separator);
    const value = token.slice(separator + 1);
    if (
      !/^[a-z][a-z0-9_]{0,63}$/u.test(key) ||
      !/^[A-Za-z0-9_.:-]{1,256}$/u.test(value)
    ) {
      throw new Error('lifecycle result contains an unsafe field');
    }
    if (Object.hasOwn(fields, key)) {
      throw new Error(`lifecycle result duplicates ${key}`);
    }
    fields[key] = value;
  }
  if (fields.result === 'complete') {
    validateExactFieldSet(fields, COMPLETE_RESULT_KEYS, 'complete lifecycle');
  } else if (fields.result === 'failed') {
    validateExactFieldSet(fields, FAILED_RESULT_KEYS, 'failed lifecycle');
  } else if (fields.result === 'running') {
    validateExactFieldSet(fields, RUNNING_RESULT_KEYS, 'running lifecycle');
  } else if (fields.result === 'starting') {
    validateExactFieldSet(fields, ['result'], 'starting lifecycle');
  } else {
    throw new Error('lifecycle result has an unknown result state');
  }
  return fields;
}

function decodeXml(value) {
  return value.replaceAll(
    /&(?:quot|apos|lt|gt|amp|#\d+|#x[0-9a-fA-F]+);/gu,
    (entity) => {
      if (entity === '&quot;') return '"';
      if (entity === '&apos;') return "'";
      if (entity === '&lt;') return '<';
      if (entity === '&gt;') return '>';
      if (entity === '&amp;') return '&';
      const hexadecimal = entity.startsWith('&#x');
      const raw = entity.slice(hexadecimal ? 3 : 2, -1);
      const codePoint = Number.parseInt(raw, hexadecimal ? 16 : 10);
      return Number.isSafeInteger(codePoint)
        ? String.fromCodePoint(codePoint)
        : entity;
    }
  );
}

export function extractLifecycleLinesFromHierarchy(hierarchy) {
  if (typeof hierarchy !== 'string') {
    throw new Error('UI hierarchy must be text');
  }
  const nodeMatches = hierarchy.match(/<node\b[^>]*>/gu) ?? [];
  const lines = [];
  for (const node of nodeMatches) {
    const nodeLines = new Set();
    for (const match of node.matchAll(/(?:text|content-desc)="([^"]*)"/gu)) {
      const value = decodeXml(match[1]);
      const offset = value.indexOf('NFV_LIFECYCLE');
      if (offset >= 0) nodeLines.add(value.slice(offset).trim());
    }
    if (nodeLines.size > 1) {
      throw new Error('one UI node exposes conflicting lifecycle results');
    }
    if (nodeLines.size === 1) lines.push([...nodeLines][0]);
  }
  if (nodeMatches.length === 0) {
    for (const candidate of hierarchy.split(/\r?\n/u)) {
      const offset = candidate.indexOf('NFV_LIFECYCLE');
      if (offset >= 0) lines.push(candidate.slice(offset).trim());
    }
  }
  return lines;
}

export function parseFinalLifecycleHierarchy(hierarchy) {
  const lines = extractLifecycleLinesFromHierarchy(hierarchy);
  if (lines.length === 0) return null;
  if (lines.length !== 1) {
    throw new Error(
      `UI hierarchy contains ${String(lines.length)} lifecycle result nodes`
    );
  }
  const fields = parseLifecycleLine(lines[0]);
  return fields.result === 'complete' || fields.result === 'failed'
    ? fields
    : null;
}

export function validateCompleteLifecycleResult(
  fields,
  { expectedFixture, expectedRunId, expectedMainPid }
) {
  validateExactFieldSet(fields, COMPLETE_RESULT_KEYS, 'complete lifecycle');
  if (fields.result !== 'complete') {
    throw new Error('lifecycle host did not complete');
  }
  if (fields.fixture !== expectedFixture) {
    throw new Error('lifecycle fixture identity does not match');
  }
  if (fields.run !== expectedRunId) {
    throw new Error('lifecycle run identity does not match');
  }
  const exactFiftyFields = [
    'cycles',
    'ready',
    'clear_calls',
    'unmounts',
    'fixture_cleanup_acks',
    'cache_zero_acks',
  ];
  for (const field of exactFiftyFields) {
    if (positiveInteger(fields[field], field) !== 50) {
      throw new Error(`${field} must equal 50`);
    }
  }
  for (const field of ['cleanup_failures', 'errors']) {
    if (nonNegativeInteger(fields[field], field) !== 0) {
      throw new Error(`${field} must equal 0`);
    }
  }
  const processPid = positiveInteger(fields.process_pid, 'process_pid');
  if (processPid !== expectedMainPid) {
    throw new Error('lifecycle process PID changed');
  }
  const processStartedMs = positiveInteger(
    fields.process_started_ms,
    'process_started_ms'
  );
  const durationMs = positiveInteger(fields.duration_ms, 'duration_ms');
  if (fields.native_cleanup_scope !== 'known_viewer_cache_dirs') {
    throw new Error('lifecycle native cleanup scope is unexpected');
  }
  return {
    result: 'complete',
    runId: fields.run,
    fixture: fields.fixture,
    cycles: 50,
    ready: 50,
    clearCalls: 50,
    unmounts: 50,
    fixtureCleanupAcks: 50,
    cacheZeroAcks: 50,
    cleanupFailures: 0,
    errors: 0,
    processPid,
    processStartedMs,
    durationMs,
    nativeCleanupScope: fields.native_cleanup_scope,
  };
}

export function findPackageCrashMarkers(logcat, packageName = PACKAGE_NAME) {
  if (typeof logcat !== 'string') throw new Error('logcat must be text');
  if (!/^[A-Za-z0-9_.]+$/u.test(packageName)) {
    throw new Error('package name is invalid');
  }
  const lines = logcat.replaceAll('\r\n', '\n').split('\n');
  const markers = [];
  const add = (kind, line) => {
    const identity = `${kind}:${String(line)}`;
    if (!markers.some((marker) => marker.identity === identity)) {
      markers.push({ identity, kind, line });
    }
  };
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (
      line.includes(`ANR in ${packageName}`) ||
      (/\bam_anr\b/u.test(line) && line.includes(packageName))
    ) {
      add('anr', index + 1);
    }
    if (/\bam_crash\b/u.test(line) && line.includes(packageName)) {
      add('crash', index + 1);
    }
    if (line.includes('FATAL EXCEPTION')) {
      const context = lines.slice(index, Math.min(lines.length, index + 14));
      if (
        context.some((candidate) =>
          new RegExp(
            `(?:Process:\\s*|>>>\\s*)${packageName.replaceAll('.', '\\.')}(?::[A-Za-z0-9_.:-]+)?(?:,|\\s*<<<)`,
            'u'
          ).test(candidate)
        )
      ) {
        add('fatal-exception', index + 1);
      }
    }
    if (/Fatal signal \d+/u.test(line)) {
      const context = lines.slice(
        Math.max(0, index - 2),
        Math.min(lines.length, index + 6)
      );
      if (
        context.some(
          (candidate) =>
            candidate.includes(packageName) ||
            candidate.includes(WORKER_PROCESS)
        )
      ) {
        add('fatal-signal', index + 1);
      }
    }
  }
  return markers.map(({ kind, line }) => ({ kind, line }));
}

export function validateDevicePreconditions(snapshot, expected) {
  const errors = [];
  const comparisons = [
    ['hardwareSerial', 'hardware serial'],
    ['bootSerial', 'boot serial'],
    ['model', 'model'],
    ['apiLevel', 'API level'],
    ['abi', 'ABI'],
    ['fingerprint', 'build fingerprint'],
  ];
  for (const [field, label] of comparisons) {
    if (snapshot[field] !== expected[field]) {
      errors.push(`device ${label} does not match the explicit expectation`);
    }
  }
  if (snapshot.qemu !== false) errors.push('device must be physical');
  if (snapshot.airplaneMode !== true) errors.push('airplane mode must be on');
  if (snapshot.wifiEnabled !== true) errors.push('Wi-Fi must be enabled');
  if (snapshot.wifiConnected !== true) errors.push('Wi-Fi must be connected');
  if (snapshot.awake !== true) errors.push('device must be awake');
  if (snapshot.unlocked !== true) errors.push('device must be unlocked');
  return errors;
}

function lifecycleEvidenceRunErrors(run, fixture, seenRunIds) {
  const errors = [];
  if (!isPlainObject(run)) return ['run must be an object'];
  try {
    validateExactFieldSet(
      run,
      [
        'index',
        'fixture',
        'runId',
        'startedAt',
        'completedAt',
        'installedApkBefore',
        'installedApkAfter',
        'mainProcess',
        'lifecycle',
        'rendererObservation',
        'workers',
        'packageResidueReportedZero',
        'crashMarkers',
        'teardown',
        'preconditionsBefore',
        'preconditionsAfter',
        'raw',
      ],
      `run ${fixture.id}`
    );
  } catch (error) {
    errors.push(error.message);
  }
  if (run.index !== EXACT_ANDROID_LIFECYCLE_FIXTURES.indexOf(fixture) + 1) {
    errors.push(`run index for ${fixture.id} is invalid`);
  }
  if (
    !isPlainObject(run.fixture) ||
    run.fixture.id !== fixture.id ||
    run.fixture.bytes !== fixture.bytes ||
    run.fixture.sha256 !== fixture.sha256
  ) {
    errors.push(`run fixture identity for ${fixture.id} is invalid`);
  } else {
    try {
      validateExactFieldSet(
        run.fixture,
        ['id', 'bytes', 'sha256'],
        'run fixture'
      );
    } catch (error) {
      errors.push(error.message);
    }
  }
  if (
    typeof run.runId !== 'string' ||
    !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/u.test(run.runId)
  ) {
    errors.push(`run ID for ${fixture.id} is invalid`);
  } else if (seenRunIds.has(run.runId)) {
    errors.push(`run ID ${run.runId} is duplicated`);
  } else {
    seenRunIds.add(run.runId);
  }
  const process = isPlainObject(run.mainProcess) ? run.mainProcess : {};
  try {
    validateExactFieldSet(
      process,
      [
        'pidBefore',
        'pidAfter',
        'startTicksBefore',
        'startTicksAfter',
        'quiescenceSamples',
      ],
      'main process'
    );
  } catch (error) {
    errors.push(error.message);
  }
  if (
    !Number.isSafeInteger(process.pidBefore) ||
    process.pidBefore <= 0 ||
    process.pidAfter !== process.pidBefore ||
    !Number.isSafeInteger(process.startTicksBefore) ||
    process.startTicksBefore <= 0 ||
    process.startTicksAfter !== process.startTicksBefore ||
    process.quiescenceSamples !== QUIESCENCE_SAMPLES
  ) {
    errors.push(`main process changed during ${fixture.id}`);
  }
  try {
    const lifecycle = run.lifecycle;
    validateExactFieldSet(
      lifecycle,
      [
        'result',
        'runId',
        'fixture',
        'cycles',
        'ready',
        'clearCalls',
        'unmounts',
        'fixtureCleanupAcks',
        'cacheZeroAcks',
        'cleanupFailures',
        'errors',
        'processPid',
        'processStartedMs',
        'durationMs',
        'nativeCleanupScope',
      ],
      'lifecycle result'
    );
    if (
      !isPlainObject(lifecycle) ||
      lifecycle.fixture !== fixture.id ||
      lifecycle.runId !== run.runId ||
      lifecycle.cycles !== 50 ||
      lifecycle.ready !== 50 ||
      lifecycle.clearCalls !== 50 ||
      lifecycle.unmounts !== 50 ||
      lifecycle.fixtureCleanupAcks !== 50 ||
      lifecycle.cacheZeroAcks !== 50 ||
      lifecycle.cleanupFailures !== 0 ||
      lifecycle.errors !== 0 ||
      lifecycle.processPid !== process.pidBefore ||
      !Number.isSafeInteger(lifecycle.processStartedMs) ||
      lifecycle.processStartedMs <= 0 ||
      !Number.isSafeInteger(lifecycle.durationMs) ||
      lifecycle.durationMs <= 0 ||
      lifecycle.nativeCleanupScope !== 'known_viewer_cache_dirs'
    ) {
      throw new Error('lifecycle values are incomplete');
    }
  } catch (error) {
    if (error instanceof Error) errors.push(error.message);
    errors.push(`lifecycle result for ${fixture.id} is incomplete`);
  }
  if (
    !isPlainObject(run.workers) ||
    run.workers.officeAbsentAfterResult !== true ||
    run.workers.pdfAbsentAfterResult !== true ||
    run.workers.unexpectedAbsent !== true
  ) {
    errors.push(`known or unexpected worker survived ${fixture.id}`);
  } else {
    try {
      validateExactFieldSet(
        run.workers,
        ['officeAbsentAfterResult', 'pdfAbsentAfterResult', 'unexpectedAbsent'],
        'workers'
      );
    } catch (error) {
      errors.push(error.message);
    }
  }
  if (run.packageResidueReportedZero !== true) {
    errors.push(`package cleanup reported residue for ${fixture.id}`);
  }
  if (!Array.isArray(run.crashMarkers) || run.crashMarkers.length !== 0) {
    errors.push(`crash, ANR, or fatal markers exist for ${fixture.id}`);
  }
  if (
    !isPlainObject(run.teardown) ||
    run.teardown.mainAbsent !== true ||
    run.teardown.officeAbsent !== true ||
    run.teardown.pdfAbsent !== true ||
    run.teardown.unexpectedAbsent !== true ||
    run.teardown.stableSamples !== QUIESCENCE_SAMPLES
  ) {
    errors.push(`package process teardown failed for ${fixture.id}`);
  } else {
    try {
      validateExactFieldSet(
        run.teardown,
        [
          'mainAbsent',
          'officeAbsent',
          'pdfAbsent',
          'unexpectedAbsent',
          'stableSamples',
        ],
        'teardown'
      );
    } catch (error) {
      errors.push(error.message);
    }
  }
  for (const phase of ['preconditionsBefore', 'preconditionsAfter']) {
    if (!exactPreconditionRecord(run[phase])) {
      errors.push(`${phase} failed for ${fixture.id}`);
    }
  }
  for (const phase of ['installedApkBefore', 'installedApkAfter']) {
    const installed = run[phase];
    try {
      validateExactFieldSet(installed, ['bytes', 'sha256', 'paths'], phase);
    } catch (error) {
      errors.push(error.message);
    }
    if (
      !isPlainObject(installed) ||
      installed.bytes !== EXACT_ANDROID_LIFECYCLE_HOST.apkBytes ||
      installed.sha256 !== EXACT_ANDROID_LIFECYCLE_HOST.apkSha256 ||
      !Array.isArray(installed.paths) ||
      installed.paths.length !== 1 ||
      !installed.paths[0].endsWith('/base.apk')
    ) {
      errors.push(`${phase} is not the exact base-only host for ${fixture.id}`);
    }
  }
  if (
    isPlainObject(run.installedApkBefore) &&
    isPlainObject(run.installedApkAfter) &&
    JSON.stringify(run.installedApkBefore.paths) !==
      JSON.stringify(run.installedApkAfter.paths)
  ) {
    errors.push(`installed APK path set changed during ${fixture.id}`);
  }
  if (
    !isoTimestamp(run.startedAt) ||
    !isoTimestamp(run.completedAt) ||
    Date.parse(run.completedAt) < Date.parse(run.startedAt)
  ) {
    errors.push(`timestamps for ${fixture.id} are invalid`);
  } else if (
    Date.parse(run.preconditionsBefore?.timestamp) >
      Date.parse(run.startedAt) ||
    Date.parse(run.preconditionsAfter?.timestamp) < Date.parse(run.startedAt) ||
    Date.parse(run.preconditionsAfter?.timestamp) > Date.parse(run.completedAt)
  ) {
    errors.push(`timestamp ordering for ${fixture.id} is invalid`);
  }
  if (!isPlainObject(run.lifecycle) || run.lifecycle.result !== 'complete') {
    errors.push(`lifecycle.result for ${fixture.id} must equal complete`);
  }
  try {
    validateRendererObservation(run.rendererObservation, fixture);
    if (
      Date.parse(run.rendererObservation.observedAt) <
        Date.parse(run.startedAt) ||
      Date.parse(run.rendererObservation.observedAt) >
        Date.parse(run.completedAt)
    ) {
      throw new Error('renderer observation is outside the active run');
    }
  } catch (error) {
    errors.push(
      `renderer observation for ${fixture.id} is invalid: ${error.message}`
    );
  }
  if (!isPlainObject(run.raw)) {
    errors.push(`raw references for ${fixture.id} are missing`);
  } else {
    try {
      validateExactFieldSet(
        run.raw,
        [
          'launch',
          'finalHierarchy',
          'logcat',
          'process',
          'preconditions',
          'teardown',
        ],
        `raw references ${fixture.id}`
      );
      for (const reference of Object.values(run.raw))
        validateRawReference(reference);
    } catch (error) {
      errors.push(error.message);
    }
  }
  return errors;
}

function isoTimestamp(value) {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value) &&
    Number.isFinite(Date.parse(value))
  );
}

function validateRawReference(reference) {
  if (!isPlainObject(reference))
    throw new Error('raw reference must be an object');
  validateExactFieldSet(
    reference,
    ['path', 'bytes', 'sha256'],
    'raw reference'
  );
  if (
    !safeRelativePath(reference.path) ||
    !Number.isSafeInteger(reference.bytes) ||
    reference.bytes < 0 ||
    !/^[a-f0-9]{64}$/u.test(reference.sha256)
  ) {
    throw new Error('raw reference identity is invalid');
  }
}

function exactPreconditionRecord(record) {
  if (!isPlainObject(record)) return false;
  try {
    validateExactFieldSet(
      record,
      [
        'timestamp',
        'observationStartedAt',
        'passed',
        'physicalDevice',
        'identityMatches',
        'airplaneMode',
        'wifiEnabled',
        'wifiConnected',
        'awake',
        'unlocked',
      ],
      'precondition record'
    );
  } catch {
    return false;
  }
  return (
    isoTimestamp(record.timestamp) &&
    isoTimestamp(record.observationStartedAt) &&
    Date.parse(record.timestamp) >= Date.parse(record.observationStartedAt) &&
    record.passed === true &&
    record.physicalDevice === true &&
    record.identityMatches === true &&
    record.airplaneMode === true &&
    record.wifiEnabled === true &&
    record.wifiConnected === true &&
    record.awake === true &&
    record.unlocked === true
  );
}

export function verifyLifecycleEvidence(evidence) {
  const errors = [];
  if (!isPlainObject(evidence)) return ['evidence must be an object'];
  try {
    validateExactFieldSet(
      evidence,
      [
        'schemaVersion',
        'result',
        'claim',
        'generatedAt',
        'collectionStartedAt',
        'collectionCompletedAt',
        'collector',
        'exactHost',
        'device',
        'preconditions',
        'runs',
        'performanceThresholdVerdict',
        'limitations',
      ],
      'evidence'
    );
  } catch (error) {
    errors.push(error.message);
  }
  if (evidence.schemaVersion !== 1) errors.push('schemaVersion must equal 1');
  if (evidence.result !== 'PASSED') errors.push('result must equal PASSED');
  if (evidence.claim !== 'ANDROID_EXACT_P_LIFECYCLE_OBSERVATION') {
    errors.push('claim is invalid');
  }
  if (!isPlainObject(evidence.collector)) {
    errors.push('collector provenance is missing');
  } else {
    try {
      validateExactFieldSet(
        evidence.collector,
        ['path', 'sha256Before', 'sha256After'],
        'collector provenance'
      );
    } catch (error) {
      errors.push(error.message);
    }
    if (
      evidence.collector.path !==
        'scripts/repository/android/collect-lifecycle-performance-evidence.mjs' ||
      !/^[a-f0-9]{64}$/u.test(evidence.collector.sha256Before ?? '') ||
      evidence.collector.sha256After !== evidence.collector.sha256Before
    )
      errors.push('collector provenance is invalid');
  }
  if (evidence.performanceThresholdVerdict !== 'NOT_EVALUATED') {
    errors.push('collector must not make a performance threshold verdict');
  }
  const host = evidence.exactHost;
  if (!isPlainObject(host)) {
    errors.push('exact host APK identity is invalid');
  } else {
    try {
      validateExactFieldSet(
        host,
        [
          'apkBytes',
          'apkSha256',
          'applicationId',
          'activityClass',
          'activityComponent',
          'retainedManifestSha256',
          'installedApkInitial',
          'installedApkFinal',
        ],
        'exact host'
      );
    } catch (error) {
      errors.push(error.message);
    }
    if (
      host.apkBytes !== EXACT_ANDROID_LIFECYCLE_HOST.apkBytes ||
      host.apkSha256 !== EXACT_ANDROID_LIFECYCLE_HOST.apkSha256 ||
      host.applicationId !== PACKAGE_NAME ||
      host.activityClass !== ACTIVITY_CLASS ||
      host.activityComponent !== EXACT_ANDROID_LIFECYCLE_COMPONENT ||
      host.retainedManifestSha256 !== RETAINED_MANIFEST_SHA256
    )
      errors.push('exact host APK identity is invalid');
    for (const phase of ['installedApkInitial', 'installedApkFinal']) {
      const installed = host[phase];
      try {
        validateExactFieldSet(installed, ['bytes', 'sha256', 'paths'], phase);
      } catch (error) {
        errors.push(error.message);
      }
      if (
        !isPlainObject(installed) ||
        installed.bytes !== EXACT_ANDROID_LIFECYCLE_HOST.apkBytes ||
        installed.sha256 !== EXACT_ANDROID_LIFECYCLE_HOST.apkSha256 ||
        !Array.isArray(installed.paths) ||
        installed.paths.length !== 1 ||
        !installed.paths[0].endsWith('/base.apk')
      ) {
        errors.push(`${phase} is not the exact base-only host`);
      }
    }
    if (
      JSON.stringify(host.installedApkInitial?.paths) !==
      JSON.stringify(host.installedApkFinal?.paths)
    )
      errors.push('installed APK path set changed across collection');
  }
  const device = evidence.device;
  if (!isPlainObject(device)) errors.push('device identity is missing');
  else {
    try {
      validateExactFieldSet(
        device,
        [
          'identifierSha256',
          'hardwareSerial',
          'bootSerial',
          'model',
          'apiLevel',
          'abi',
          'fingerprint',
          'physical',
        ],
        'device'
      );
    } catch (error) {
      errors.push(error.message);
    }
    if (
      !/^[a-f0-9]{64}$/u.test(device.identifierSha256 ?? '') ||
      device.identifierSha256 !==
        sha256Text(`${device.hardwareSerial}\0${device.bootSerial}`) ||
      device.physical !== true ||
      [
        'hardwareSerial',
        'bootSerial',
        'model',
        'apiLevel',
        'abi',
        'fingerprint',
      ].some(
        (field) =>
          typeof device[field] !== 'string' || device[field].length === 0
      )
    ) {
      errors.push('device identity is invalid');
    }
  }
  if (!isPlainObject(evidence.preconditions)) {
    errors.push('top-level preconditions are invalid');
  } else {
    try {
      validateExactFieldSet(
        evidence.preconditions,
        ['initial', 'final'],
        'top-level preconditions'
      );
    } catch (error) {
      errors.push(error.message);
    }
    if (
      !exactPreconditionRecord(evidence.preconditions.initial) ||
      !exactPreconditionRecord(evidence.preconditions.final)
    )
      errors.push('top-level preconditions are invalid');
  }
  if (
    ![
      evidence.generatedAt,
      evidence.collectionStartedAt,
      evidence.collectionCompletedAt,
    ].every(isoTimestamp)
  ) {
    errors.push('top-level timestamps are invalid');
  } else if (
    Date.parse(evidence.collectionCompletedAt) <
      Date.parse(evidence.collectionStartedAt) ||
    Date.parse(evidence.generatedAt) <
      Date.parse(evidence.collectionCompletedAt) ||
    Date.parse(evidence.preconditions.initial.timestamp) <
      Date.parse(evidence.collectionStartedAt) ||
    Date.parse(evidence.preconditions.final.timestamp) <
      Date.parse(evidence.preconditions.initial.timestamp) ||
    Date.parse(evidence.preconditions.final.timestamp) >
      Date.parse(evidence.collectionCompletedAt)
  ) {
    errors.push('top-level timestamp ordering is invalid');
  }
  if (!Array.isArray(evidence.runs)) {
    errors.push('runs must be an array');
  } else if (evidence.runs.length !== EXACT_ANDROID_LIFECYCLE_FIXTURES.length) {
    errors.push('runs must contain exactly the six pinned fixtures');
  } else {
    const seenRunIds = new Set();
    for (const [index, fixture] of EXACT_ANDROID_LIFECYCLE_FIXTURES.entries()) {
      errors.push(
        ...lifecycleEvidenceRunErrors(evidence.runs[index], fixture, seenRunIds)
      );
      const run = evidence.runs[index];
      if (
        JSON.stringify(run?.installedApkBefore?.paths) !==
          JSON.stringify(evidence.exactHost?.installedApkInitial?.paths) ||
        JSON.stringify(run?.installedApkAfter?.paths) !==
          JSON.stringify(evidence.exactHost?.installedApkInitial?.paths)
      ) {
        errors.push(`installed APK path set is not exact for ${fixture.id}`);
      }
    }
  }
  if (
    !Array.isArray(evidence.limitations) ||
    evidence.limitations.length !== 4 ||
    evidence.limitations.some(
      (item) => typeof item !== 'string' || item.length === 0
    )
  )
    errors.push('limitations schema is invalid');
  return [...new Set(errors)];
}

function sha256Text(value) {
  return createHash('sha256').update(value).digest('hex');
}

function hashFile(path) {
  return new Promise((resolveHash, rejectHash) => {
    const hash = createHash('sha256');
    const input = createReadStream(path);
    input.on('data', (chunk) => hash.update(chunk));
    input.on('error', rejectHash);
    input.on('end', () => resolveHash(hash.digest('hex')));
  });
}

function delay(milliseconds) {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, milliseconds));
}

function safeRelativePath(path) {
  return (
    typeof path === 'string' &&
    path.length > 0 &&
    !isAbsolute(path) &&
    !path.includes('\\') &&
    path
      .split('/')
      .every(
        (component) =>
          component !== '' && component !== '.' && component !== '..'
      )
  );
}

class EvidenceWriter {
  constructor(root) {
    this.root = root;
    if (existsSync(root) || lstatParentContainsSymlink(root)) {
      throw new Error('evidence output already exists or has a symlink parent');
    }
    mkdirSync(root, { recursive: true, mode: 0o700 });
    chmodSync(root, 0o700);
  }

  write(path, content) {
    if (!safeRelativePath(path)) {
      throw new Error('evidence path must be a safe relative POSIX path');
    }
    const destination = resolve(this.root, path);
    const fromRoot = relative(realpathSync(this.root), destination);
    if (
      fromRoot === '..' ||
      fromRoot.startsWith(`..${sep}`) ||
      isAbsolute(fromRoot)
    ) {
      throw new Error('evidence path escaped its root');
    }
    mkdirSync(dirname(destination), { recursive: true, mode: 0o700 });
    writeFileSync(destination, content, { flag: 'wx', mode: 0o600 });
    chmodSync(destination, 0o600);
    const bytes = statSync(destination).size;
    const sha256 = sha256Text(
      Buffer.isBuffer(content) ? content : Buffer.from(content)
    );
    return { path, bytes, sha256 };
  }

  json(path, value) {
    return this.write(path, `${JSON.stringify(value, null, 2)}\n`);
  }

  async ledger() {
    const entries = inventoryFiles(this.root).filter(
      (path) => path !== 'SHA256SUMS'
    );
    const lines = [];
    for (const path of entries) {
      lines.push(`${await hashFile(resolve(this.root, path))}  ${path}`);
    }
    return this.write('SHA256SUMS', `${lines.join('\n')}\n`);
  }
}

function lstatParentContainsSymlink(path) {
  let current = resolve(path);
  while (!existsSync(current)) current = dirname(current);
  for (;;) {
    if (lstatSync(current).isSymbolicLink()) return true;
    const parent = dirname(current);
    if (parent === current) return false;
    current = parent;
  }
}

function inventoryFiles(root) {
  const result = [];
  const visit = (directory, prefix) => {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort(
      (left, right) =>
        left.name < right.name ? -1 : left.name > right.name ? 1 : 0
    )) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      const absolutePath = join(directory, entry.name);
      if (entry.isSymbolicLink()) {
        throw new Error(`evidence contains a symbolic link: ${path}`);
      }
      if (entry.isDirectory()) visit(absolutePath, path);
      else if (entry.isFile()) result.push(path);
      else throw new Error(`evidence contains an unsupported entry: ${path}`);
    }
  };
  visit(root, '');
  return result;
}

export async function verifyExistingEvidenceDirectory(root) {
  if (lstatSync(resolve(root)).isSymbolicLink()) {
    throw new Error('evidence root must not be a symbolic link');
  }
  const absoluteRoot = realpathSync(root);
  const directories = [absoluteRoot];
  const collectDirectories = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        const child = join(directory, entry.name);
        directories.push(child);
        collectDirectories(child);
      }
    }
  };
  collectDirectories(absoluteRoot);
  for (const directory of directories) {
    const metadata = lstatSync(directory);
    if (metadata.isSymbolicLink() || (metadata.mode & 0o777) !== 0o700) {
      throw new Error(
        `evidence directory mode is not 0700: ${relative(absoluteRoot, directory) || '.'}`
      );
    }
  }
  const inventory = inventoryFiles(absoluteRoot);
  if (
    !inventory.includes('evidence.json') ||
    !inventory.includes('SHA256SUMS')
  ) {
    throw new Error('existing evidence is missing evidence.json or SHA256SUMS');
  }
  for (const path of inventory) {
    const metadata = lstatSync(join(absoluteRoot, path));
    if (!metadata.isFile() || metadata.isSymbolicLink()) {
      throw new Error(`evidence entry is not a regular file: ${path}`);
    }
    if ((metadata.mode & 0o777) !== 0o600) {
      throw new Error(`evidence file mode is not 0600: ${path}`);
    }
  }
  const ledgerText = readFileSync(join(absoluteRoot, 'SHA256SUMS'), 'utf8');
  const ledgerLines = ledgerText.endsWith('\n')
    ? ledgerText.slice(0, -1).split('\n')
    : [];
  const expectedPaths = inventory.filter((path) => path !== 'SHA256SUMS');
  if (ledgerLines.length !== expectedPaths.length) {
    throw new Error('SHA256SUMS inventory is incomplete or duplicated');
  }
  for (const [index, path] of expectedPaths.entries()) {
    const match = ledgerLines[index].match(/^([a-f0-9]{64})  (.+)$/u);
    if (!match || match[2] !== path || !safeRelativePath(match[2])) {
      throw new Error('SHA256SUMS inventory is not exact and sorted');
    }
    if ((await hashFile(join(absoluteRoot, path))) !== match[1]) {
      throw new Error(`SHA256SUMS digest mismatch: ${path}`);
    }
  }
  const evidence = JSON.parse(
    readFileSync(join(absoluteRoot, 'evidence.json'), 'utf8')
  );
  const errors = verifyLifecycleEvidence(evidence);
  if (errors.length > 0) {
    throw new Error(`existing evidence schema failed: ${errors.join('; ')}`);
  }
  if ((await hashFile(scriptPath)) !== evidence.collector.sha256After) {
    throw new Error(
      'current collector source does not match retained provenance'
    );
  }
  const referenced = new Set();
  const rawContents = new Map();
  for (const run of evidence.runs) {
    for (const reference of Object.values(run.raw)) {
      validateRawReference(reference);
      if (referenced.has(reference.path)) {
        throw new Error(
          `raw evidence reference is duplicated: ${reference.path}`
        );
      }
      referenced.add(reference.path);
      const absolutePath = join(absoluteRoot, reference.path);
      const metadata = lstatSync(absolutePath);
      const content = readFileSync(absolutePath);
      if (
        metadata.size !== reference.bytes ||
        (metadata.mode & 0o777) !== 0o600 ||
        (await hashFile(absolutePath)) !== reference.sha256 ||
        content.length === 0
      ) {
        throw new Error(`raw evidence reference mismatch: ${reference.path}`);
      }
      rawContents.set(reference.path, content);
    }
  }
  const rawInventory = expectedPaths.filter((path) => path.startsWith('raw/'));
  if (
    rawInventory.length !== referenced.size ||
    rawInventory.some((path) => !referenced.has(path))
  ) {
    throw new Error('raw evidence inventory is not exactly referenced');
  }
  const expectedRunPaths = evidence.runs.map(
    (run) =>
      `runs/${String(run.index).padStart(2, '0')}-${EXACT_ANDROID_LIFECYCLE_FIXTURES[run.index - 1].slug}.json`
  );
  const runInventory = expectedPaths.filter((path) => path.startsWith('runs/'));
  if (!isDeepStrictEqual(runInventory, expectedRunPaths)) {
    throw new Error('per-run JSON inventory is not exact');
  }
  for (const [index, run] of evidence.runs.entries()) {
    const fixture = EXACT_ANDROID_LIFECYCLE_FIXTURES[index];
    const prefix = `raw/${String(index + 1).padStart(2, '0')}-${fixture.slug}`;
    const expectedReferences = {
      launch: `${prefix}-launch.txt`,
      finalHierarchy: `${prefix}-final-hierarchy.xml`,
      logcat: `${prefix}-logcat.txt`,
      process: `${prefix}-process.json`,
      preconditions: `${prefix}-preconditions.json`,
      teardown: `${prefix}-teardown.json`,
    };
    for (const [key, path] of Object.entries(expectedReferences)) {
      if (run.raw[key].path !== path) {
        throw new Error(`raw ${key} path is not exact for ${fixture.id}`);
      }
    }
    const runArtifact = JSON.parse(
      readFileSync(join(absoluteRoot, expectedRunPaths[index]), 'utf8')
    );
    if (!isDeepStrictEqual(runArtifact, run)) {
      throw new Error(
        `per-run JSON disagrees with evidence.json: ${fixture.id}`
      );
    }
    const launch = rawContents.get(run.raw.launch.path).toString('utf8');
    if (!/^Status:\s*ok$/mu.test(launch)) {
      throw new Error(`raw launch is not successful: ${fixture.id}`);
    }
    const hierarchy = rawContents
      .get(run.raw.finalHierarchy.path)
      .toString('utf8');
    const hierarchyFields = parseFinalLifecycleHierarchy(hierarchy);
    if (hierarchyFields?.result !== 'complete') {
      throw new Error(`raw hierarchy is not complete: ${fixture.id}`);
    }
    const hierarchyLifecycle = validateCompleteLifecycleResult(
      hierarchyFields,
      {
        expectedFixture: fixture.id,
        expectedRunId: run.runId,
        expectedMainPid: run.mainProcess.pidBefore,
      }
    );
    if (!isDeepStrictEqual(hierarchyLifecycle, run.lifecycle)) {
      throw new Error(`raw hierarchy disagrees with lifecycle: ${fixture.id}`);
    }
    const logcat = rawContents.get(run.raw.logcat.path).toString('utf8');
    if (
      filterPackageLogcat(logcat) !== logcat ||
      findPackageCrashMarkers(logcat).length !== 0
    ) {
      throw new Error(`raw Logcat is not clean package context: ${fixture.id}`);
    }
    const process = JSON.parse(
      rawContents.get(run.raw.process.path).toString('utf8')
    );
    validateExactFieldSet(
      process,
      [
        'logcatBoundary',
        'before',
        'after',
        'knownProcesses',
        'rendererObservation',
      ],
      'raw process'
    );
    validateExactFieldSet(
      process.logcatBoundary,
      ['source', 'cursor', 'observationStartedAt', 'observedAt'],
      'Logcat boundary'
    );
    validateExactFieldSet(
      process.before,
      [
        'pid',
        'startTicks',
        'procStat',
        'procStatSha256',
        'processTable',
        'processTableSha256',
      ],
      'raw process before'
    );
    validateExactFieldSet(
      process.after,
      [
        'pid',
        'startTicks',
        'procStat',
        'procStatSha256',
        'processTable',
        'processTableSha256',
      ],
      'raw process after'
    );
    validateExactFieldSet(
      process.knownProcesses,
      ['officeAfterResult', 'pdfAfterResult', 'unexpectedAfterResult'],
      'raw known processes'
    );
    if (
      process.logcatBoundary.source !== 'device-wall-clock' ||
      !/^\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.000$/u.test(
        process.logcatBoundary.cursor
      ) ||
      !isoTimestamp(process.logcatBoundary.observationStartedAt) ||
      !isoTimestamp(process.logcatBoundary.observedAt) ||
      Date.parse(process.logcatBoundary.observedAt) <
        Date.parse(process.logcatBoundary.observationStartedAt) ||
      Date.parse(process.logcatBoundary.observedAt) >
        Date.parse(run.startedAt) ||
      !/^[a-f0-9]{64}$/u.test(process.before.processTableSha256) ||
      !/^[a-f0-9]{64}$/u.test(process.after.processTableSha256) ||
      sha256Text(process.before.processTable) !==
        process.before.processTableSha256 ||
      sha256Text(process.after.processTable) !==
        process.after.processTableSha256 ||
      sha256Text(process.before.procStat) !== process.before.procStatSha256 ||
      sha256Text(process.after.procStat) !== process.after.procStatSha256 ||
      process.before.pid !== run.mainProcess.pidBefore ||
      process.before.startTicks !== run.mainProcess.startTicksBefore ||
      process.after.pid !== run.mainProcess.pidAfter ||
      process.after.startTicks !== run.mainProcess.startTicksAfter ||
      !isDeepStrictEqual(process.knownProcesses.officeAfterResult, []) ||
      !isDeepStrictEqual(process.knownProcesses.pdfAfterResult, []) ||
      !isDeepStrictEqual(process.knownProcesses.unexpectedAfterResult, [])
    ) {
      throw new Error(`raw process evidence disagrees: ${fixture.id}`);
    }
    const beforeStat = parseProcStat(
      process.before.procStat,
      process.before.pid
    );
    const afterStat = parseProcStat(process.after.procStat, process.after.pid);
    if (
      beforeStat.startTicks !== process.before.startTicks ||
      afterStat.startTicks !== process.after.startTicks
    ) {
      throw new Error(`raw main proc stat disagrees: ${fixture.id}`);
    }
    validateRendererObservation(process.rendererObservation, fixture);
    if (
      !isDeepStrictEqual(process.rendererObservation, run.rendererObservation)
    ) {
      throw new Error(`raw renderer observation disagrees: ${fixture.id}`);
    }
    const rendererTable = classifyPackageProcesses(
      parseProcessTable(process.rendererObservation.processTable)
    );
    if (!isDeepStrictEqual(rendererTable.main, [run.mainProcess.pidBefore])) {
      throw new Error(`renderer observation main PID disagrees: ${fixture.id}`);
    }
    const beforeProcesses = classifyPackageProcesses(
      parseProcessTable(process.before.processTable)
    );
    const afterProcesses = classifyPackageProcesses(
      parseProcessTable(process.after.processTable)
    );
    if (
      !isDeepStrictEqual(beforeProcesses.main, [run.mainProcess.pidBefore]) ||
      beforeProcesses.unexpected.length !== 0 ||
      !isDeepStrictEqual(afterProcesses.main, [run.mainProcess.pidAfter]) ||
      afterProcesses.office.length !== 0 ||
      afterProcesses.pdf.length !== 0 ||
      afterProcesses.unexpected.length !== 0
    ) {
      throw new Error(`raw process tables disagree: ${fixture.id}`);
    }
    const preconditions = JSON.parse(
      rawContents.get(run.raw.preconditions.path).toString('utf8')
    );
    validateExactFieldSet(
      preconditions,
      ['before', 'after'],
      'raw preconditions'
    );
    if (
      !isDeepStrictEqual(preconditions, {
        before: run.preconditionsBefore,
        after: run.preconditionsAfter,
      })
    ) {
      throw new Error(`raw preconditions disagree: ${fixture.id}`);
    }
    const teardown = JSON.parse(
      rawContents.get(run.raw.teardown.path).toString('utf8')
    );
    validateExactFieldSet(
      teardown,
      [
        'stableSamples',
        'mainPids',
        'officePids',
        'pdfPids',
        'unexpected',
        'processTable',
        'processTableSha256',
      ],
      'raw teardown'
    );
    if (
      teardown.stableSamples !== run.teardown.stableSamples ||
      !isDeepStrictEqual(teardown.mainPids, []) ||
      !isDeepStrictEqual(teardown.officePids, []) ||
      !isDeepStrictEqual(teardown.pdfPids, []) ||
      !isDeepStrictEqual(teardown.unexpected, []) ||
      !/^[a-f0-9]{64}$/u.test(teardown.processTableSha256) ||
      sha256Text(teardown.processTable) !== teardown.processTableSha256 ||
      Object.values(
        classifyPackageProcesses(parseProcessTable(teardown.processTable))
      ).some((items) => items.length !== 0)
    ) {
      throw new Error(`raw teardown disagrees: ${fixture.id}`);
    }
  }
  return evidence;
}

function findAdb(configured) {
  const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT;
  const candidates = [
    configured,
    process.env.ADB,
    sdk ? join(sdk, 'platform-tools', 'adb') : null,
    'adb',
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (candidate === 'adb') return candidate;
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Try the next explicitly configured location.
    }
  }
  throw new Error('adb was not found; pass --adb or configure ANDROID_HOME');
}

export function assertAllowedAdbCommand(arguments_) {
  if (
    !Array.isArray(arguments_) ||
    arguments_.some((value) => typeof value !== 'string')
  ) {
    throw new Error('adb arguments must be strings');
  }
  const joined = arguments_.join('\u0000');
  const exact = new Set([
    'get-state',
    'shell\u0000ps\u0000-A\u0000-o\u0000PID,NAME',
    'shell\u0000dumpsys\u0000window\u0000policy',
    'shell\u0000dumpsys\u0000trust',
    'shell\u0000dumpsys\u0000power',
    'shell\u0000dumpsys\u0000wifi',
    'shell\u0000ip\u0000-f\u0000inet\u0000addr\u0000show\u0000wlan0',
    'shell\u0000settings\u0000get\u0000global\u0000airplane_mode_on',
    'shell\u0000settings\u0000get\u0000global\u0000wifi_on',
    'shell\u0000getprop\u0000ro.serialno',
    'shell\u0000getprop\u0000ro.boot.serialno',
    'shell\u0000getprop\u0000ro.product.model',
    'shell\u0000getprop\u0000ro.build.version.sdk',
    'shell\u0000getprop\u0000ro.product.cpu.abi',
    'shell\u0000getprop\u0000ro.build.fingerprint',
    'shell\u0000getprop\u0000ro.kernel.qemu',
    'shell\u0000date\u0000+%m-%d %H:%M:%S.000',
    `shell\u0000pm\u0000path\u0000${PACKAGE_NAME}`,
    `shell\u0000am\u0000force-stop\u0000${PACKAGE_NAME}`,
    'exec-out\u0000uiautomator\u0000dump\u0000/dev/tty',
  ]);
  const allowed =
    exact.has(joined) ||
    (arguments_.length === 3 &&
      arguments_[0] === 'shell' &&
      arguments_[1] === 'cat' &&
      /^\/proc\/\d+\/stat$/u.test(arguments_[2])) ||
    (arguments_.length === 3 &&
      arguments_[0] === 'exec-out' &&
      arguments_[1] === 'cat' &&
      /^\/data\/app\/[A-Za-z0-9_.=+~\/-]+\/base\.apk$/u.test(arguments_[2])) ||
    (arguments_.length === 12 &&
      arguments_.slice(0, 6).join('\u0000') ===
        `shell\u0000am\u0000start\u0000-W\u0000-n\u0000${ACTIVITY}` &&
      arguments_[6] === '--es' &&
      arguments_[7] === 'nitroPerformanceFixture' &&
      EXACT_ANDROID_LIFECYCLE_FIXTURES.some(
        (fixture) => fixture.id === arguments_[8]
      ) &&
      arguments_[9] === '--es' &&
      arguments_[10] === 'nitroPerformanceRunId' &&
      /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/u.test(arguments_[11])) ||
    (arguments_.length === 13 &&
      arguments_.slice(0, 11).join('\u0000') ===
        'logcat\u0000-b\u0000main\u0000-b\u0000events\u0000-b\u0000system\u0000-b\u0000crash\u0000-v\u0000threadtime' &&
      arguments_[11] === '-T' &&
      /^\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}$/u.test(arguments_[12]));
  if (!allowed) {
    throw new Error(
      `adb command shape is not allowlisted: ${arguments_.join(' ')}`
    );
  }
}

class AdbClient {
  constructor({ command, port, serial }) {
    this.command = command;
    this.portArguments = port === undefined ? [] : ['-P', String(port)];
    this.serial = serial;
  }

  arguments(arguments_) {
    assertAllowedAdbCommand(arguments_);
    return [...this.portArguments, '-s', this.serial, ...arguments_];
  }

  text(
    arguments_,
    { allowFailure = false, maxBuffer = 16 * 1024 * 1024 } = {}
  ) {
    const result = spawnSync(this.command, this.arguments(arguments_), {
      encoding: 'utf8',
      maxBuffer,
      timeout: ADB_SYNC_TIMEOUT_MS,
      killSignal: 'SIGKILL',
    });
    if (result.error) throw result.error;
    if (result.status !== 0 && !allowFailure) {
      throw new Error(
        `adb ${arguments_.join(' ')} failed with status ${String(
          result.status
        )}: ${result.stderr.trim().slice(0, 1000)}`
      );
    }
    return result.status === 0 ? result.stdout : '';
  }

  async hashOutput(arguments_, timeoutMs = ADB_STREAM_TIMEOUT_MS) {
    return new Promise((resolveHash, rejectHash) => {
      const child = spawn(this.command, this.arguments(arguments_), {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const hash = createHash('sha256');
      const errors = [];
      let bytes = 0;
      let settled = false;
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        if (!settled) {
          settled = true;
          rejectHash(new Error('adb stream exceeded its bounded timeout'));
        }
      }, timeoutMs);
      child.stdout.on('data', (chunk) => {
        hash.update(chunk);
        bytes += chunk.length;
      });
      child.stderr.on('data', (chunk) => {
        if (Buffer.concat(errors).length < 64 * 1024) errors.push(chunk);
      });
      child.on('error', (error) => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          rejectHash(error);
        }
      });
      child.on('close', (status) => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        if (status === 0) {
          resolveHash({ bytes, sha256: hash.digest('hex') });
        } else {
          rejectHash(
            new Error(
              `adb installed-APK stream failed with status ${String(status)}: ${Buffer.concat(
                errors
              )
                .toString('utf8')
                .slice(0, 1000)}`
            )
          );
        }
      });
    });
  }
}

function processTable(client) {
  const output = client.text(['shell', 'ps', '-A', '-o', 'PID,NAME']);
  return { output, processes: parseProcessTable(output) };
}

function parseProcessTable(output) {
  const processes = [];
  for (const line of output.split(/\r?\n/u)) {
    const match = line.trim().match(/^(\d+)\s+(\S+)$/u);
    if (match) processes.push({ pid: Number(match[1]), name: match[2] });
  }
  return processes;
}

function isPdfWorkerName(name) {
  return (
    name === PDF_WORKER_PROCESS || name.startsWith(`${PDF_WORKER_PROCESS}:`)
  );
}

export function classifyPackageProcesses(processes) {
  const classified = { main: [], office: [], pdf: [], unexpected: [] };
  for (const process of processes) {
    if (process.name === PACKAGE_NAME) classified.main.push(process.pid);
    else if (process.name === WORKER_PROCESS)
      classified.office.push(process.pid);
    else if (isPdfWorkerName(process.name)) classified.pdf.push(process.pid);
    else if (process.name.startsWith(`${PACKAGE_NAME}:`)) {
      classified.unexpected.push({ name: process.name, pid: process.pid });
    }
  }
  return classified;
}

export function expectedRendererKind(fixture) {
  if (!EXACT_ANDROID_LIFECYCLE_FIXTURES.includes(fixture)) {
    throw new Error('renderer expectation requires one pinned fixture');
  }
  if (fixture.slug === 'pdf') return 'pdf';
  if (['writer', 'calc', 'impress'].includes(fixture.slug)) return 'office';
  return 'none';
}

function rendererProcesses(table) {
  const office = table.processes.filter(
    (process) => process.name === WORKER_PROCESS
  );
  const pdf = table.processes.filter((process) =>
    isPdfWorkerName(process.name)
  );
  return { office, pdf };
}

function boundedProcessTable(output) {
  if (
    typeof output !== 'string' ||
    Buffer.byteLength(output) > MAXIMUM_PROCESS_TABLE_BYTES
  ) {
    throw new Error('package process table exceeded the 1 MiB evidence cap');
  }
  return output;
}

export function validateRendererObservation(observation, fixture) {
  if (!isPlainObject(observation)) {
    throw new Error('renderer observation must be an object');
  }
  validateExactFieldSet(
    observation,
    [
      'expectedKind',
      'observedName',
      'observedPid',
      'observedStartTicks',
      'procStat',
      'procStatSha256',
      'processTable',
      'processTableSha256',
      'observedAt',
    ],
    'renderer observation'
  );
  const expectedKind = expectedRendererKind(fixture);
  if (observation.expectedKind !== expectedKind) {
    throw new Error('renderer expectation does not match the fixture family');
  }
  if (
    !isoTimestamp(observation.observedAt) ||
    typeof observation.processTable !== 'string' ||
    Buffer.byteLength(observation.processTable) > MAXIMUM_PROCESS_TABLE_BYTES ||
    sha256Text(observation.processTable) !== observation.processTableSha256
  ) {
    throw new Error('renderer observation provenance is invalid');
  }
  const processes = parseProcessTable(observation.processTable);
  const classified = classifyPackageProcesses(processes);
  const renderers = rendererProcesses({ processes });
  if (classified.main.length !== 1 || classified.unexpected.length !== 0) {
    throw new Error('renderer observation contains an unexpected process');
  }
  const expected = expectedKind === 'office' ? renderers.office : renderers.pdf;
  const wrong = expectedKind === 'office' ? renderers.pdf : renderers.office;
  if (expectedKind === 'none') {
    if (
      renderers.office.length !== 0 ||
      renderers.pdf.length !== 0 ||
      observation.observedName !== null ||
      observation.observedPid !== null ||
      observation.observedStartTicks !== null ||
      observation.procStat !== null ||
      observation.procStatSha256 !== null
    ) {
      throw new Error('no-renderer fixture observed a renderer worker');
    }
    return observation;
  }
  if (expected.length !== 1 || wrong.length !== 0) {
    throw new Error(
      'renderer observation has a wrong, missing, or multiple worker'
    );
  }
  if (
    observation.observedName !== expected[0].name ||
    observation.observedPid !== expected[0].pid ||
    !Number.isSafeInteger(observation.observedStartTicks) ||
    observation.observedStartTicks <= 0
  ) {
    throw new Error('renderer worker identity is invalid');
  }
  if (
    typeof observation.procStat !== 'string' ||
    Buffer.byteLength(observation.procStat) > MAXIMUM_PROC_STAT_BYTES ||
    sha256Text(observation.procStat) !== observation.procStatSha256
  ) {
    throw new Error('renderer worker proc stat provenance is invalid');
  }
  const parsedStat = parseProcStat(
    observation.procStat,
    observation.observedPid
  );
  if (parsedStat.startTicks !== observation.observedStartTicks) {
    throw new Error('renderer worker start ticks disagree with raw proc stat');
  }
  return observation;
}

export function parseProcStat(stat, expectedPid) {
  if (
    typeof stat !== 'string' ||
    Buffer.byteLength(stat) === 0 ||
    Buffer.byteLength(stat) > MAXIMUM_PROC_STAT_BYTES
  ) {
    throw new Error('process stat must be bounded text');
  }
  const pidMatch = stat.match(/^(\d+)\s+\(/u);
  const pid = pidMatch === null ? Number.NaN : Number(pidMatch[1]);
  if (!Number.isSafeInteger(pid) || pid <= 0 || pid !== expectedPid) {
    throw new Error('process stat PID is invalid');
  }
  const closingParenthesis = stat.lastIndexOf(')');
  if (closingParenthesis < 0) throw new Error('process stat is malformed');
  const fieldsAfterName = stat
    .slice(closingParenthesis + 1)
    .trim()
    .split(/\s+/u);
  const startTicks = Number(fieldsAfterName[19]);
  if (!Number.isSafeInteger(startTicks) || startTicks <= 0) {
    throw new Error('process start time is unavailable');
  }
  return { pid, startTicks };
}

function captureProcessStat(client, pid) {
  const stat = client.text(['shell', 'cat', `/proc/${String(pid)}/stat`]);
  const parsed = parseProcStat(stat, pid);
  return {
    raw: stat,
    sha256: sha256Text(stat),
    pid: parsed.pid,
    startTicks: parsed.startTicks,
  };
}

function processStartTicks(client, pid) {
  return captureProcessStat(client, pid).startTicks;
}

async function waitForRendererObservation(
  client,
  fixture,
  expectedMainPid,
  expectedMainStartTicks,
  timeoutMs
) {
  const expectedKind = expectedRendererKind(fixture);
  const deadline = Date.now() + timeoutMs;
  let noRendererSamples = 0;
  do {
    const table = processTable(client);
    boundedProcessTable(table.output);
    const classified = classifyPackageProcesses(table.processes);
    if (classified.unexpected.length !== 0) {
      throw new Error(
        'unexpected package-prefixed process during renderer observation'
      );
    }
    if (
      !isDeepStrictEqual(classified.main, [expectedMainPid]) ||
      processStartTicks(client, expectedMainPid) !== expectedMainStartTicks
    ) {
      throw new Error('main process changed before renderer observation');
    }
    const renderers = rendererProcesses(table);
    const expected =
      expectedKind === 'office' ? renderers.office : renderers.pdf;
    const wrong = expectedKind === 'office' ? renderers.pdf : renderers.office;
    if (expectedKind === 'none') {
      if (renderers.office.length !== 0 || renderers.pdf.length !== 0) {
        throw new Error('no-renderer fixture launched a renderer worker');
      }
      noRendererSamples += 1;
      if (noRendererSamples >= QUIESCENCE_SAMPLES) {
        return validateRendererObservation(
          {
            expectedKind,
            observedName: null,
            observedPid: null,
            observedStartTicks: null,
            procStat: null,
            procStatSha256: null,
            processTable: table.output,
            processTableSha256: sha256Text(table.output),
            observedAt: new Date().toISOString(),
          },
          fixture
        );
      }
      await delay(100);
      continue;
    }
    if (wrong.length !== 0 || expected.length > 1) {
      throw new Error('wrong or multiple renderer workers were observed');
    }
    if (expected.length === 1) {
      let statObservation;
      try {
        statObservation = captureProcessStat(client, expected[0].pid);
      } catch {
        await delay(100);
        continue;
      }
      return validateRendererObservation(
        {
          expectedKind,
          observedName: expected[0].name,
          observedPid: expected[0].pid,
          observedStartTicks: statObservation.startTicks,
          procStat: statObservation.raw,
          procStatSha256: statObservation.sha256,
          processTable: table.output,
          processTableSha256: sha256Text(table.output),
          observedAt: new Date().toISOString(),
        },
        fixture
      );
    }
    await delay(100);
  } while (Date.now() < deadline);
  throw new Error(`expected ${expectedKind} renderer worker was not observed`);
}

async function waitForProcessState(
  client,
  { main, workers, expectedMainPid, expectedStartTicks },
  timeoutMs,
  stableSamples = 1
) {
  const deadline = Date.now() + timeoutMs;
  let stable = 0;
  let last;
  do {
    const table = processTable(client);
    const state = classifyPackageProcesses(table.processes);
    if (state.unexpected.length > 0) {
      throw new Error(
        `unexpected package-prefixed process: ${state.unexpected.map((item) => item.name).join(', ')}`
      );
    }
    const workerPids = [...state.office, ...state.pdf];
    const desired =
      (main === 'present'
        ? state.main.length === 1
        : state.main.length === 0) &&
      (workers === 'any' ? true : workerPids.length === 0);
    let mainIdentityStable = true;
    if (desired && expectedMainPid !== undefined) {
      mainIdentityStable = state.main[0] === expectedMainPid;
      if (mainIdentityStable && expectedStartTicks !== undefined) {
        mainIdentityStable =
          processStartTicks(client, expectedMainPid) === expectedStartTicks;
      }
    }
    if (desired && mainIdentityStable) {
      stable += 1;
      last = {
        mainPids: state.main,
        officePids: state.office,
        pdfPids: state.pdf,
        unexpected: state.unexpected,
        raw: table.output,
      };
      if (stable >= stableSamples) return last;
    } else {
      stable = 0;
    }
    await delay(250);
  } while (Date.now() < deadline);
  throw new Error(
    `package process state did not stably reach main=${main}, workers=${workers}`
  );
}

function unlockedState(windowPolicy, trust) {
  const combined = `${windowPolicy}\n${trust}`;
  const locked = [
    /\bmShowingLockscreen=true\b/u,
    /\bmDreamingLockscreen=true\b/u,
    /\bisStatusBarKeyguard=true\b/u,
    /\bdeviceLocked=true\b/u,
    /\bmKeyguardShowing=true\b/u,
  ].some((pattern) => pattern.test(combined));
  const explicitUnlocked = [
    /\bmShowingLockscreen=false\b/u,
    /\bisStatusBarKeyguard=false\b/u,
    /\bdeviceLocked=false\b/u,
    /\bmKeyguardShowing=false\b/u,
  ].some((pattern) => pattern.test(combined));
  return !locked && explicitUnlocked;
}

export function wifiConnectedState(wifiAddress, wifiStatus) {
  if (typeof wifiAddress !== 'string' || typeof wifiStatus !== 'string') {
    return false;
  }
  const combined = `${wifiAddress}\n${wifiStatus}`;
  if (
    /\b(?:not connected|disconnected|disabled|unavailable|unknown)\b/iu.test(
      combined
    )
  ) {
    return false;
  }
  const addresses = [
    ...wifiAddress.matchAll(/\binet\s+((?:\d{1,3}\.){3}\d{1,3})\/(\d{1,2})/gu),
  ];
  const hasRoutableV4 = addresses.some((match) => {
    const octets = match[1].split('.').map(Number);
    return (
      octets.every((part) => part >= 0 && part <= 255) &&
      octets[0] !== 0 &&
      octets[0] !== 127 &&
      !(octets[0] === 169 && octets[1] === 254)
    );
  });
  const affirmativeStatus =
    /\bWi-?Fi\s+(?:is\s+)?enabled\b/iu.test(wifiStatus) &&
    /\b(?:connected to|networkId=\d+|mNetworkInfo[^\n]*CONNECTED)\b/u.test(
      wifiStatus
    );
  return hasRoutableV4 && affirmativeStatus;
}

function captureDeviceSnapshot(client) {
  const observationStartedAt = new Date().toISOString();
  const windowPolicy = client.text(['shell', 'dumpsys', 'window', 'policy']);
  const trust = client.text(['shell', 'dumpsys', 'trust']);
  const power = client.text(['shell', 'dumpsys', 'power']);
  const wifiAddress = client.text(
    ['shell', 'ip', '-f', 'inet', 'addr', 'show', 'wlan0'],
    { allowFailure: true }
  );
  const wifiStatus = client.text(['shell', 'dumpsys', 'wifi']);
  const snapshot = {
    hardwareSerial: client.text(['shell', 'getprop', 'ro.serialno']).trim(),
    bootSerial: client.text(['shell', 'getprop', 'ro.boot.serialno']).trim(),
    model: client.text(['shell', 'getprop', 'ro.product.model']).trim(),
    apiLevel: client.text(['shell', 'getprop', 'ro.build.version.sdk']).trim(),
    abi: client.text(['shell', 'getprop', 'ro.product.cpu.abi']).trim(),
    fingerprint: client
      .text(['shell', 'getprop', 'ro.build.fingerprint'])
      .trim(),
    qemu: client.text(['shell', 'getprop', 'ro.kernel.qemu']).trim() === '1',
    airplaneMode:
      client
        .text(['shell', 'settings', 'get', 'global', 'airplane_mode_on'])
        .trim() === '1',
    wifiEnabled:
      client.text(['shell', 'settings', 'get', 'global', 'wifi_on']).trim() ===
      '1',
    wifiConnected: wifiConnectedState(wifiAddress, wifiStatus),
    awake: /\bmWakefulness=Awake\b|\bWakefulness:\s*Awake\b/u.test(power),
    unlocked: unlockedState(windowPolicy, trust),
  };
  return {
    ...snapshot,
    observationStartedAt,
    observedAt: new Date().toISOString(),
  };
}

function publicPreconditionRecord(snapshot, expected) {
  const errors = validateDevicePreconditions(snapshot, expected);
  return {
    timestamp: snapshot.observedAt,
    observationStartedAt: snapshot.observationStartedAt,
    passed: errors.length === 0,
    physicalDevice: snapshot.qemu === false,
    identityMatches: errors.every(
      (error) =>
        !error.startsWith('device ') || error === 'device must be physical'
    ),
    airplaneMode: snapshot.airplaneMode,
    wifiEnabled: snapshot.wifiEnabled,
    wifiConnected: snapshot.wifiConnected,
    awake: snapshot.awake,
    unlocked: snapshot.unlocked,
  };
}

function requireDevicePreconditions(snapshot, expected, phase) {
  const errors = validateDevicePreconditions(snapshot, expected);
  if (errors.length > 0) {
    throw new Error(`${phase} preconditions failed: ${errors.join('; ')}`);
  }
}

async function hashZipEntry(apk, entry) {
  return new Promise((resolveHash, rejectHash) => {
    const child = spawn('/usr/bin/unzip', ['-p', apk, entry], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const hash = createHash('sha256');
    const errors = [];
    let bytes = 0;
    child.stdout.on('data', (chunk) => {
      hash.update(chunk);
      bytes += chunk.length;
    });
    child.stderr.on('data', (chunk) => errors.push(chunk));
    child.on('error', rejectHash);
    child.on('close', (status) => {
      if (status === 0) {
        resolveHash({ bytes, sha256: hash.digest('hex') });
      } else {
        rejectHash(
          new Error(
            `unzip could not read ${entry}: ${Buffer.concat(errors)
              .toString('utf8')
              .slice(0, 1000)}`
          )
        );
      }
    });
  });
}

async function verifyLocalHost(apk) {
  const metadata = lstatSync(apk);
  if (!metadata.isFile() || metadata.isSymbolicLink()) {
    throw new Error('exact lifecycle host APK must be a regular file');
  }
  if (metadata.size !== EXACT_ANDROID_LIFECYCLE_HOST.apkBytes) {
    throw new Error('exact lifecycle host APK byte count does not match');
  }
  if ((await hashFile(apk)) !== EXACT_ANDROID_LIFECYCLE_HOST.apkSha256) {
    throw new Error('exact lifecycle host APK SHA-256 does not match');
  }
  const manifest = readFileSync(RETAINED_MANIFEST, 'utf8');
  if (
    (await hashFile(RETAINED_MANIFEST)) !== RETAINED_MANIFEST_SHA256 ||
    !manifest.includes(`package="${PACKAGE_NAME}"`) ||
    !manifest.includes(`android:name="${ACTIVITY_CLASS}"`)
  ) {
    throw new Error(
      'retained exact-host manifest/activity identity does not match'
    );
  }
  for (const fixture of EXACT_ANDROID_LIFECYCLE_FIXTURES) {
    const packaged = await hashZipEntry(apk, `assets/${fixture.id}`);
    if (
      packaged.bytes !== fixture.bytes ||
      packaged.sha256 !== fixture.sha256
    ) {
      throw new Error(
        `packaged fixture identity does not match: ${fixture.id}`
      );
    }
  }
}

async function installedHostIdentity(client) {
  const paths = client
    .text(['shell', 'pm', 'path', PACKAGE_NAME])
    .split(/\r?\n/u)
    .filter((line) => line.startsWith('package:'))
    .map((line) => line.slice('package:'.length));
  if (paths.length !== 1 || !paths[0].endsWith('/base.apk')) {
    throw new Error(
      'installed package must have exactly one base APK and no splits'
    );
  }
  const basePath = paths[0];
  const identity = await client.hashOutput(['exec-out', 'cat', basePath]);
  if (
    identity.bytes !== EXACT_ANDROID_LIFECYCLE_HOST.apkBytes ||
    identity.sha256 !== EXACT_ANDROID_LIFECYCLE_HOST.apkSha256
  ) {
    throw new Error('installed APK does not match the exact lifecycle host');
  }
  return { ...identity, paths };
}

function captureLogcatBoundary(client) {
  const observationStartedAt = new Date().toISOString();
  const cursor = client.text(['shell', 'date', '+%m-%d %H:%M:%S.000']).trim();
  if (!/^\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.000$/u.test(cursor)) {
    throw new Error('device Logcat cursor has an unexpected format');
  }
  return {
    source: 'device-wall-clock',
    cursor,
    observationStartedAt,
    observedAt: new Date().toISOString(),
  };
}

export function filterPackageLogcat(
  logcat,
  packageName = PACKAGE_NAME,
  truncate = false
) {
  if (typeof logcat !== 'string') throw new Error('logcat must be text');
  const lines = logcat.replaceAll('\r\n', '\n').split('\n');
  const retained = new Set();
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const nearby = lines.slice(
      Math.max(0, index - 3),
      Math.min(lines.length, index + 15)
    );
    const packageRelevant =
      line.includes(packageName) ||
      (/\b(?:FATAL EXCEPTION|Fatal signal)\b/u.test(line) &&
        nearby.some((candidate) => candidate.includes(packageName)));
    if (packageRelevant) {
      const from = Math.max(0, index - 3);
      const to = Math.min(lines.length, index + 15);
      for (let cursor = from; cursor < to; cursor += 1) retained.add(cursor);
    }
  }
  const selectedLines = [...retained]
    .sort((left, right) => left - right)
    .map((index) => lines[index]);
  while (selectedLines.at(-1) === '') selectedLines.pop();
  const filtered = selectedLines.join('\n');
  const bytes = Buffer.byteLength(filtered);
  if (bytes > MAXIMUM_RETAINED_LOGCAT_BYTES) {
    if (truncate) {
      const buffer = Buffer.from(filtered);
      const half = Math.floor((MAXIMUM_RETAINED_LOGCAT_BYTES - 128) / 2);
      return Buffer.concat([
        buffer.subarray(0, half),
        Buffer.from('\n[NFV bounded logcat truncation]\n'),
        buffer.subarray(buffer.length - half),
      ]).toString('utf8');
    }
    throw new Error('package-relevant logcat exceeded the 2 MiB retained cap');
  }
  return filtered === '' ? '' : `${filtered}\n`;
}

function startLogcatCapture(client, boundary, maximumDurationMs) {
  const child = spawn(
    client.command,
    client.arguments([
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
      boundary,
    ]),
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );
  const chunks = [];
  const errors = [];
  let bytes = 0;
  let overflow = false;
  let stopping = false;
  let closedUnexpectedly = false;
  let childError;
  let status;
  let signal;
  const durationTimer = setTimeout(
    () => child.kill('SIGKILL'),
    maximumDurationMs
  );
  const completion = new Promise((resolveCompletion) => {
    child.stdout.on('data', (chunk) => {
      bytes += chunk.length;
      if (bytes > MAXIMUM_LOGCAT_BYTES) {
        overflow = true;
        child.kill('SIGKILL');
        return;
      }
      chunks.push(chunk);
    });
    child.stderr.on('data', (chunk) => {
      if (Buffer.concat(errors).length < 64 * 1024) errors.push(chunk);
    });
    child.on('error', (error) => {
      childError = error;
    });
    child.on('close', (exitStatus, exitSignal) => {
      closedUnexpectedly = !stopping;
      status = exitStatus;
      signal = exitSignal;
      clearTimeout(durationTimer);
      resolveCompletion();
    });
  });
  return {
    async stop() {
      stopping = true;
      if (status === undefined && signal === undefined) {
        child.kill('SIGINT');
        const force = setTimeout(() => child.kill('SIGKILL'), 3000);
        await completion;
        clearTimeout(force);
      } else {
        await completion;
      }
      if (childError) throw childError;
      if (overflow) throw new Error('logcat exceeded the 64 MiB evidence cap');
      if (closedUnexpectedly || (status !== 0 && signal === null)) {
        throw new Error(
          `logcat collector exited unexpectedly: status=${String(
            status
          )}, signal=${String(signal)}`
        );
      }
      return Buffer.concat(chunks);
    },
  };
}

async function waitForFinalHierarchy(client, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let consecutiveTransportFailures = 0;
  while (Date.now() < deadline) {
    const hierarchy = client.text(
      ['exec-out', 'uiautomator', 'dump', '/dev/tty'],
      { allowFailure: true, maxBuffer: 32 * 1024 * 1024 }
    );
    if (hierarchy === '') {
      consecutiveTransportFailures += 1;
      if (consecutiveTransportFailures >= 20) {
        throw new Error(
          'UI hierarchy was unavailable for 20 consecutive polls'
        );
      }
    } else {
      consecutiveTransportFailures = 0;
      const fields = parseFinalLifecycleHierarchy(hierarchy);
      if (fields?.result === 'failed') {
        throw new Error(`lifecycle host failed closed with ${fields.code}`);
      }
      if (fields?.result === 'complete') return { fields, hierarchy };
    }
    await delay(500);
  }
  throw new Error('lifecycle host timed out before its final result');
}

export async function runFixture({
  client,
  expectedDevice,
  fixture,
  index,
  runId,
  timeoutMs,
  writer,
  dependencies = {},
}) {
  const installedIdentity =
    dependencies.installedHostIdentity ?? installedHostIdentity;
  const beginLogcat = dependencies.startLogcatCapture ?? startLogcatCapture;
  const rawPrefix = `raw/${String(index).padStart(2, '0')}-${fixture.slug}`;
  let beforeSnapshot;
  let launchOutput = '';
  let finalHierarchy = '';
  let processBefore;
  let processAfter;
  let teardown;
  let pidBefore;
  let startTicksBefore;
  let logcatCapture;
  let retainedLogcat = '';
  let captureStopped = false;
  let teardownVerified = false;
  let failureArtifactsWritten = false;
  let installedBefore;
  let installedAfter;
  let logBoundary;
  let rendererObservation;
  let startedAt;
  try {
    client.text(['shell', 'am', 'force-stop', PACKAGE_NAME]);
    await waitForProcessState(
      client,
      { main: 'absent', workers: 'absent' },
      10_000,
      QUIESCENCE_SAMPLES
    );
    installedBefore = await installedIdentity(client);
    beforeSnapshot = captureDeviceSnapshot(client);
    requireDevicePreconditions(
      beforeSnapshot,
      expectedDevice,
      `${fixture.id} before`
    );
    logBoundary = captureLogcatBoundary(client);
    startedAt = new Date().toISOString();
    logcatCapture = beginLogcat(
      client,
      logBoundary.cursor,
      timeoutMs + ADB_STREAM_TIMEOUT_MS
    );
    await delay(250);
    launchOutput = client.text([
      'shell',
      'am',
      'start',
      '-W',
      '-n',
      ACTIVITY,
      '--es',
      'nitroPerformanceFixture',
      fixture.id,
      '--es',
      'nitroPerformanceRunId',
      runId,
    ]);
    if (!/^Status:\s*ok$/mu.test(launchOutput)) {
      throw new Error(
        'Android did not report a successful lifecycle-host launch'
      );
    }
    processBefore = await waitForProcessState(
      client,
      { main: 'present', workers: 'any' },
      20_000
    );
    pidBefore = processBefore.mainPids[0];
    const mainStatBefore = captureProcessStat(client, pidBefore);
    startTicksBefore = mainStatBefore.startTicks;
    rendererObservation = await waitForRendererObservation(
      client,
      fixture,
      pidBefore,
      startTicksBefore,
      20_000
    );
    const final = await waitForFinalHierarchy(client, timeoutMs);
    finalHierarchy = final.hierarchy;
    processAfter = await waitForProcessState(
      client,
      {
        main: 'present',
        workers: 'absent',
        expectedMainPid: pidBefore,
        expectedStartTicks: startTicksBefore,
      },
      30_000,
      QUIESCENCE_SAMPLES
    );
    let pidAfter = processAfter.mainPids[0];
    let mainStatAfter = captureProcessStat(client, pidAfter);
    let startTicksAfter = mainStatAfter.startTicks;
    if (pidAfter !== pidBefore || startTicksAfter !== startTicksBefore) {
      throw new Error('main process changed during the 50-cycle run');
    }
    const lifecycle = validateCompleteLifecycleResult(final.fields, {
      expectedFixture: fixture.id,
      expectedRunId: runId,
      expectedMainPid: pidBefore,
    });
    const afterSnapshot = captureDeviceSnapshot(client);
    requireDevicePreconditions(
      afterSnapshot,
      expectedDevice,
      `${fixture.id} after`
    );
    installedAfter = await installedIdentity(client);
    processAfter = await waitForProcessState(
      client,
      {
        main: 'present',
        workers: 'absent',
        expectedMainPid: pidBefore,
        expectedStartTicks: startTicksBefore,
      },
      10_000,
      QUIESCENCE_SAMPLES
    );
    pidAfter = processAfter.mainPids[0];
    mainStatAfter = captureProcessStat(client, pidAfter);
    startTicksAfter = mainStatAfter.startTicks;
    if (pidAfter !== pidBefore || startTicksAfter !== startTicksBefore) {
      throw new Error('main process changed before force-stop teardown');
    }

    client.text(['shell', 'am', 'force-stop', PACKAGE_NAME]);
    teardown = await waitForProcessState(
      client,
      { main: 'absent', workers: 'absent' },
      10_000,
      QUIESCENCE_SAMPLES
    );
    teardownVerified = true;
    const logcat = await logcatCapture.stop();
    captureStopped = true;
    retainedLogcat = filterPackageLogcat(logcat.toString('utf8'));
    const crashMarkers = findPackageCrashMarkers(retainedLogcat);
    if (crashMarkers.length > 0) {
      throw new Error(
        'package-attributed crash, ANR, or fatal markers were found'
      );
    }

    const launchReference = writer.write(
      `${rawPrefix}-launch.txt`,
      launchOutput
    );
    const hierarchyReference = writer.write(
      `${rawPrefix}-final-hierarchy.xml`,
      finalHierarchy
    );
    const logcatReference = writer.write(
      `${rawPrefix}-logcat.txt`,
      retainedLogcat
    );
    const processReference = writer.json(`${rawPrefix}-process.json`, {
      logcatBoundary: logBoundary,
      before: {
        pid: pidBefore,
        startTicks: startTicksBefore,
        procStat: mainStatBefore.raw,
        procStatSha256: mainStatBefore.sha256,
        processTable: processBefore.raw,
        processTableSha256: sha256Text(processBefore.raw),
      },
      after: {
        pid: pidAfter,
        startTicks: startTicksAfter,
        procStat: mainStatAfter.raw,
        procStatSha256: mainStatAfter.sha256,
        processTable: processAfter.raw,
        processTableSha256: sha256Text(processAfter.raw),
      },
      knownProcesses: {
        officeAfterResult: processAfter.officePids,
        pdfAfterResult: processAfter.pdfPids,
        unexpectedAfterResult: processAfter.unexpected,
      },
      rendererObservation,
    });
    const beforePreconditions = publicPreconditionRecord(
      beforeSnapshot,
      expectedDevice
    );
    const afterPreconditions = publicPreconditionRecord(
      afterSnapshot,
      expectedDevice
    );
    const preconditionsReference = writer.json(
      `${rawPrefix}-preconditions.json`,
      {
        before: beforePreconditions,
        after: afterPreconditions,
      }
    );
    const teardownReference = writer.json(`${rawPrefix}-teardown.json`, {
      stableSamples: QUIESCENCE_SAMPLES,
      mainPids: teardown.mainPids,
      officePids: teardown.officePids,
      pdfPids: teardown.pdfPids,
      unexpected: teardown.unexpected,
      processTable: teardown.raw,
      processTableSha256: sha256Text(teardown.raw),
    });

    const completedAt = new Date().toISOString();
    const record = {
      index,
      fixture: {
        id: fixture.id,
        bytes: fixture.bytes,
        sha256: fixture.sha256,
      },
      runId,
      startedAt,
      completedAt,
      mainProcess: {
        pidBefore,
        pidAfter,
        startTicksBefore,
        startTicksAfter,
        quiescenceSamples: QUIESCENCE_SAMPLES,
      },
      installedApkBefore: installedBefore,
      installedApkAfter: installedAfter,
      lifecycle,
      rendererObservation,
      workers: {
        officeAbsentAfterResult: processAfter.officePids.length === 0,
        pdfAbsentAfterResult: processAfter.pdfPids.length === 0,
        unexpectedAbsent: processAfter.unexpected.length === 0,
      },
      packageResidueReportedZero:
        lifecycle.fixtureCleanupAcks === 50 && lifecycle.cacheZeroAcks === 50,
      crashMarkers,
      teardown: {
        mainAbsent: teardown.mainPids.length === 0,
        officeAbsent: teardown.officePids.length === 0,
        pdfAbsent: teardown.pdfPids.length === 0,
        unexpectedAbsent: teardown.unexpected.length === 0,
        stableSamples: QUIESCENCE_SAMPLES,
      },
      preconditionsBefore: beforePreconditions,
      preconditionsAfter: afterPreconditions,
      raw: {
        launch: launchReference,
        finalHierarchy: hierarchyReference,
        logcat: logcatReference,
        process: processReference,
        preconditions: preconditionsReference,
        teardown: teardownReference,
      },
    };
    writer.json(
      `runs/${String(index).padStart(2, '0')}-${fixture.slug}.json`,
      record
    );
    return record;
  } catch (error) {
    try {
      const failureHierarchy = client.text(
        ['exec-out', 'uiautomator', 'dump', '/dev/tty'],
        { allowFailure: true, maxBuffer: 32 * 1024 * 1024 }
      );
      const failureProcess = processTable(client);
      let failurePreconditions;
      try {
        failurePreconditions = publicPreconditionRecord(
          captureDeviceSnapshot(client),
          expectedDevice
        );
      } catch (snapshotError) {
        failurePreconditions = {
          timestamp: new Date().toISOString(),
          captureError: String(snapshotError).slice(0, 1000),
        };
      }
      if (!teardownVerified) {
        client.text(['shell', 'am', 'force-stop', PACKAGE_NAME], {
          allowFailure: true,
        });
        teardown = await waitForProcessState(
          client,
          { main: 'absent', workers: 'absent' },
          10_000,
          QUIESCENCE_SAMPLES
        );
        teardownVerified = true;
      }
      if (logcatCapture !== undefined && !captureStopped) {
        const rawLogcat = await logcatCapture.stop();
        captureStopped = true;
        retainedLogcat = filterPackageLogcat(
          rawLogcat.toString('utf8'),
          PACKAGE_NAME,
          true
        );
      }
      writer.write(`${rawPrefix}-failure-hierarchy.xml`, failureHierarchy);
      writer.write(`${rawPrefix}-failure-logcat.txt`, retainedLogcat);
      writer.json(`${rawPrefix}-failure-process.json`, {
        processTable: failureProcess.output,
        processTableSha256: sha256Text(failureProcess.output),
        classified: classifyPackageProcesses(failureProcess.processes),
        teardownVerified,
      });
      writer.json(
        `${rawPrefix}-failure-preconditions.json`,
        failurePreconditions
      );
      failureArtifactsWritten = true;
    } catch {
      // The original failure remains authoritative; CLI failure.json records
      // whether the bounded diagnostic set could itself be retained.
    }
    if (error instanceof Error) {
      error.failureArtifactsWritten = failureArtifactsWritten;
    }
    throw error;
  } finally {
    if (!teardownVerified) {
      client.text(['shell', 'am', 'force-stop', PACKAGE_NAME], {
        allowFailure: true,
      });
      try {
        await waitForProcessState(
          client,
          { main: 'absent', workers: 'absent' },
          10_000,
          QUIESCENCE_SAMPLES
        );
      } catch {
        // Preserve the authoritative run failure.
      }
    }
    if (logcatCapture !== undefined && !captureStopped) {
      try {
        await logcatCapture.stop();
      } catch {
        // Preserve the authoritative run failure.
      }
    }
  }
}

function renderReport(evidence) {
  const rows = evidence.runs
    .map(
      (run) =>
        `| ${run.fixture.id} | ${run.lifecycle.cycles} | ${run.lifecycle.ready} | ${run.lifecycle.clearCalls} | ${run.lifecycle.unmounts} | ${run.lifecycle.fixtureCleanupAcks} | ${run.lifecycle.cacheZeroAcks} | ${run.lifecycle.durationMs} |`
    )
    .join('\n');
  return `# Android exact-P lifecycle collection

## Result

**PASS** for the bounded lifecycle observations in this evidence directory.

- Exact host APK SHA-256: \`${evidence.exactHost.apkSha256}\`
- Exact host APK bytes: ${String(evidence.exactHost.apkBytes)}
- Application ID: \`${evidence.exactHost.applicationId}\`
- Launch component: \`${evidence.exactHost.activityComponent}\`
- Physical device identity SHA-256: \`${evidence.device.identifierSha256}\`
- Device: ${evidence.device.model}, Android API ${evidence.device.apiLevel}, ${evidence.device.abi}
- Build fingerprint: \`${evidence.device.fingerprint}\`

| Fixture | Cycles | Ready | Clear calls | Unmounts | Fixture cleanup | Cache zero | Duration (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
${rows}

Every invocation retained one exact final \`NFV_LIFECYCLE\` result, kept the
same positive main-process PID and start tick, reported all 50 cleanup
acknowledgements, left no Office or isolated PDF worker after the result,
observed no unexpected package-prefixed process, and left no main, Office,
isolated PDF, or unexpected package-prefixed process after the collector's
app-specific force-stop. The host
reported zero files/bytes in its four known package cache scopes. No
package-attributed fatal exception, fatal signal, or ANR marker appeared in the
bounded Logcat captures. During the active run, Writer/Calc/Impress each
retained one exact Office worker identity, PDF retained one exact or dynamically
named isolated PDF worker identity, and text/CSV retained their stable
no-renderer-worker observation. Main and renderer start ticks are replayed from
their retained bounded, hashed \`/proc/<pid>/stat\` observations rather than
trusted as duplicated numeric assertions.

## Scope

This collector evaluates only the exact host's deterministic lifecycle
contract. **Performance thresholds were not evaluated.** It does not measure
peak or retained memory, frame timing/FPS, cold or warm open budgets, search or
navigation budgets, Perfetto traces, memory pressure, background/foreground,
simultaneous viewers, or forced worker recovery. It therefore must not be used
alone to close PERF-02, PERF-03, LIFE-01, or LIFE-02.
`;
}

function parseArguments(arguments_) {
  const allowed = new Set([
    '--adb',
    '--adb-server-port',
    '--apk',
    '--expected-abi',
    '--expected-api',
    '--expected-boot-serial',
    '--expected-fingerprint',
    '--expected-hardware-serial',
    '--expected-model',
    '--output',
    '--run-id',
    '--serial',
    '--timeout-ms',
  ]);
  const values = new Map();
  for (let index = 0; index < arguments_.length; index += 2) {
    const key = arguments_[index];
    const value = arguments_[index + 1];
    if (
      !allowed.has(key) ||
      value === undefined ||
      value.startsWith('--') ||
      values.has(key)
    ) {
      throw new Error(`invalid, missing, or duplicate option: ${String(key)}`);
    }
    values.set(key, value);
  }
  const required = [
    '--serial',
    '--expected-hardware-serial',
    '--expected-boot-serial',
    '--expected-model',
    '--expected-api',
    '--expected-abi',
    '--expected-fingerprint',
    '--run-id',
  ];
  const missing = required.filter((option) => !values.has(option));
  if (missing.length > 0) {
    throw new Error(`missing required options: ${missing.join(', ')}`);
  }
  const runId = values.get('--run-id');
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/u.test(runId)) {
    throw new Error('--run-id must be a 1-32 character bounded identifier');
  }
  const serial = values.get('--serial');
  if (!/^[A-Za-z0-9_.:-]+$/u.test(serial)) {
    throw new Error('--serial contains unsupported characters');
  }
  const portValue = values.get('--adb-server-port');
  const port =
    portValue === undefined
      ? undefined
      : positiveInteger(portValue, 'adb-server-port');
  if (port !== undefined && port > 65_535) {
    throw new Error('--adb-server-port is outside the TCP port range');
  }
  const timeoutMs = positiveInteger(
    values.get('--timeout-ms') ?? '900000',
    'timeout-ms'
  );
  if (timeoutMs < 60_000 || timeoutMs > 1_800_000) {
    throw new Error('--timeout-ms must be between 60000 and 1800000');
  }
  const apk = resolve(values.get('--apk') ?? DEFAULT_APK);
  const output = resolve(
    values.get('--output') ??
      join(
        projectRoot,
        '.artifacts',
        'performance',
        `android-exact-p-lifecycle-${runId}`
      )
  );
  const performanceRoot = realpathSync(
    join(projectRoot, '.artifacts', 'performance')
  );
  const outputRelative = relative(performanceRoot, output);
  if (
    outputRelative === '' ||
    outputRelative === '..' ||
    outputRelative.startsWith(`..${sep}`) ||
    isAbsolute(outputRelative)
  ) {
    throw new Error('--output must remain under .artifacts/performance');
  }
  return {
    adb: findAdb(values.get('--adb')),
    apk,
    output,
    port,
    runId,
    serial,
    timeoutMs,
    expectedDevice: {
      hardwareSerial: values.get('--expected-hardware-serial'),
      bootSerial: values.get('--expected-boot-serial'),
      model: values.get('--expected-model'),
      apiLevel: values.get('--expected-api'),
      abi: values.get('--expected-abi'),
      fingerprint: values.get('--expected-fingerprint'),
    },
  };
}

export async function collect(options, writer, dependencies = {}) {
  const collectionStartedAt = new Date().toISOString();
  const collectorSha256Before = await hashFile(scriptPath);
  await (dependencies.verifyLocalHost ?? verifyLocalHost)(options.apk);
  const client =
    dependencies.client ??
    new AdbClient({
      command: options.adb,
      port: options.port,
      serial: options.serial,
    });
  const installedIdentity =
    dependencies.installedHostIdentity ?? installedHostIdentity;
  const executeFixture = dependencies.runFixture ?? runFixture;
  if (client.text(['get-state']).trim() !== 'device') {
    throw new Error('the explicit Android target is not online');
  }
  const installedInitial = await installedIdentity(client);
  const initialSnapshot = captureDeviceSnapshot(client);
  requireDevicePreconditions(
    initialSnapshot,
    options.expectedDevice,
    'initial'
  );
  const identifierSha256 = sha256Text(
    `${initialSnapshot.hardwareSerial}\0${initialSnapshot.bootSerial}`
  );
  const runs = [];
  for (const [offset, fixture] of EXACT_ANDROID_LIFECYCLE_FIXTURES.entries()) {
    const index = offset + 1;
    const runId = `${options.runId}-${String(index).padStart(2, '0')}-${fixture.slug}`;
    runs.push(
      await executeFixture({
        client,
        expectedDevice: options.expectedDevice,
        fixture,
        index,
        runId,
        timeoutMs: options.timeoutMs,
        writer,
      })
    );
  }
  const finalSnapshot = captureDeviceSnapshot(client);
  requireDevicePreconditions(finalSnapshot, options.expectedDevice, 'final');
  const installedFinal = await installedIdentity(client);
  const collectorSha256After = await hashFile(scriptPath);
  if (collectorSha256After !== collectorSha256Before) {
    throw new Error('collector source changed during collection');
  }
  const collectionCompletedAt = new Date().toISOString();
  const initialPreconditions = publicPreconditionRecord(
    initialSnapshot,
    options.expectedDevice
  );
  const finalPreconditions = publicPreconditionRecord(
    finalSnapshot,
    options.expectedDevice
  );
  const evidence = {
    schemaVersion: 1,
    result: 'PASSED',
    claim: 'ANDROID_EXACT_P_LIFECYCLE_OBSERVATION',
    generatedAt: new Date().toISOString(),
    collectionStartedAt,
    collectionCompletedAt,
    collector: {
      path: 'scripts/repository/android/collect-lifecycle-performance-evidence.mjs',
      sha256Before: collectorSha256Before,
      sha256After: collectorSha256After,
    },
    exactHost: {
      apkBytes: EXACT_ANDROID_LIFECYCLE_HOST.apkBytes,
      apkSha256: EXACT_ANDROID_LIFECYCLE_HOST.apkSha256,
      applicationId: PACKAGE_NAME,
      activityClass: ACTIVITY_CLASS,
      activityComponent: EXACT_ANDROID_LIFECYCLE_COMPONENT,
      retainedManifestSha256: RETAINED_MANIFEST_SHA256,
      installedApkInitial: installedInitial,
      installedApkFinal: installedFinal,
    },
    device: {
      identifierSha256,
      hardwareSerial: initialSnapshot.hardwareSerial,
      bootSerial: initialSnapshot.bootSerial,
      model: initialSnapshot.model,
      apiLevel: initialSnapshot.apiLevel,
      abi: initialSnapshot.abi,
      fingerprint: initialSnapshot.fingerprint,
      physical: initialSnapshot.qemu === false,
    },
    preconditions: {
      initial: initialPreconditions,
      final: finalPreconditions,
    },
    runs,
    performanceThresholdVerdict: 'NOT_EVALUATED',
    limitations: [
      'No peak or retained memory threshold was evaluated.',
      'No frame timing, FPS, open/search/navigation threshold, or Perfetto trace was evaluated.',
      'No background, memory-pressure, concurrency, or forced-recovery scenario was evaluated.',
      'Package residue is the exact host acknowledgement for its four known cache scopes; Android does not grant host filesystem access to this non-debuggable app.',
    ],
  };
  const verificationErrors = verifyLifecycleEvidence(evidence);
  if (verificationErrors.length > 0) {
    throw new Error(
      `collected evidence failed verification: ${verificationErrors.join('; ')}`
    );
  }
  writer.json('evidence.json', evidence);
  writer.write('REPORT.md', renderReport(evidence));
  return evidence;
}

function usage() {
  return `usage: node scripts/repository/android/collect-lifecycle-performance-evidence.mjs --verify-existing <evidence-dir>
or: node scripts/repository/android/collect-lifecycle-performance-evidence.mjs \\
  --serial <explicit-adb-serial> --run-id <bounded-id> \\
  --expected-hardware-serial <ro.serialno> \\
  --expected-boot-serial <ro.boot.serialno> \\
  --expected-model <model> --expected-api <api> --expected-abi <abi> \\
  --expected-fingerprint <fingerprint> [--adb <path>] \\
  [--adb-server-port <port>] [--apk <exact-host.apk>] \\
  [--timeout-ms <60000-1800000>] [--output <project-evidence-dir>]`;
}

async function runCli() {
  if (process.argv[2] === '--verify-existing') {
    if (process.argv.length !== 4) {
      process.stderr.write(`${usage()}\n`);
      process.exitCode = 2;
      return;
    }
    try {
      const evidence = await verifyExistingEvidenceDirectory(
        resolve(process.argv[3])
      );
      process.stdout.write(
        `Existing Android lifecycle evidence verified: ${evidence.result}\nPerformance thresholds: NOT_EVALUATED\n`
      );
    } catch (error) {
      process.stderr.write(
        `${error instanceof Error ? error.message : String(error)}\n`
      );
      process.exitCode = 1;
    }
    return;
  }
  let options;
  try {
    options = parseArguments(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n${usage()}\n`
    );
    process.exitCode = 2;
    return;
  }
  process.umask(0o077);
  let writer;
  try {
    writer = new EvidenceWriter(options.output);
    await collect(options, writer);
    const ledger = await writer.ledger();
    await verifyExistingEvidenceDirectory(options.output);
    process.stdout.write(
      `Android exact-P lifecycle evidence passed.\nEvidence: ${options.output}\nLedger SHA-256: ${ledger.sha256}\nPerformance thresholds: NOT_EVALUATED\n`
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (writer !== undefined) {
      try {
        writer.json('failure.json', {
          schemaVersion: 1,
          result: 'FAILED',
          generatedAt: new Date().toISOString(),
          error: message.slice(0, 4096),
          boundedFailureArtifactsRetained:
            error instanceof Error && error.failureArtifactsWritten === true,
          performanceThresholdVerdict: 'NOT_EVALUATED',
        });
        await writer.ledger();
      } catch {
        // The original collection failure remains authoritative.
      }
    }
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === scriptPath) {
  await runCli();
}
