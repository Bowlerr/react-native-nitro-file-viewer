#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  createCrashSnapshotManifest,
  hardenSnapshotPermissions,
  writeCrashSnapshotManifest,
} from './crash-snapshot.mjs';

const scriptPath = fileURLToPath(import.meta.url);
const projectRoot = dirname(dirname(dirname(scriptPath)));
const artifactRoot = join(projectRoot, '.artifacts', 'ios-runtime-security');
const RECENT_REPORT_WINDOW_MILLISECONDS = 7 * 24 * 60 * 60 * 1000;
const MAXIMUM_REMOTE_REPORT_COUNT = 4096;
const MAXIMUM_REMOTE_REPORT_BYTES = 64 * 1024 * 1024;
const MAXIMUM_REMOTE_REPORT_TOTAL_BYTES = 512 * 1024 * 1024;

function usage() {
  return `usage: node scripts/ios/capture-crash-snapshot.mjs \\
  --device <physical-device-udid> --bundle-id <application-id> \\
  --output <new-directory-beneath-.artifacts>`;
}

function parseArguments(arguments_) {
  const options = { bundleId: null, deviceId: null, output: null };
  for (let index = 0; index < arguments_.length; index += 1) {
    const argument = arguments_[index];
    if (argument === '--help') return { help: true };
    const value = arguments_[index + 1];
    if (!value) throw new Error(`missing value for ${argument}`);
    if (argument === '--device') options.deviceId = value;
    else if (argument === '--bundle-id') options.bundleId = value;
    else if (argument === '--output') options.output = resolve(value);
    else throw new Error(`unknown argument: ${argument}`);
    index += 1;
  }
  if (!/^[A-Za-z0-9._:-]{4,128}$/u.test(options.deviceId ?? '')) {
    throw new Error('an explicit physical iOS device identifier is required');
  }
  if (!/^[A-Za-z0-9.-]+$/u.test(options.bundleId ?? '')) {
    throw new Error('a valid application bundle identifier is required');
  }
  if (!options.output) throw new Error('--output is required');
  const relativeOutput = relative(artifactRoot, options.output);
  if (
    relativeOutput === '' ||
    relativeOutput === '..' ||
    relativeOutput.startsWith('../') ||
    relativeOutput.startsWith('..\\')
  ) {
    throw new Error(
      'snapshot output must be a new directory beneath .artifacts/ios-runtime-security'
    );
  }
  if (existsSync(options.output)) {
    throw new Error(
      'snapshot output already exists; captures never overwrite evidence'
    );
  }
  return options;
}

function xcrunResult(arguments_, { maxBuffer = 16 * 1024 * 1024 } = {}) {
  const result = spawnSync('xcrun', arguments_, {
    encoding: 'utf8',
    maxBuffer,
  });
  if (result.error) throw result.error;
  return result;
}

function runXcrun(arguments_, options = {}) {
  const result = xcrunResult(arguments_, options);
  if (result.status !== 0) {
    throw new Error(
      `xcrun ${arguments_.join(' ')} failed with status ${String(result.status)}: ${result.stderr.trim()}`
    );
  }
  return result.stdout.trim();
}

function safeTopLevelReportPath(value) {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 255 &&
    !value.includes('/') &&
    !value.includes('\\') &&
    value !== '.' &&
    value !== '..' &&
    /(?:\.ips|\.crash|\.hang|\.spin|\.spindump\.txt)$/iu.test(value)
  );
}

export function selectRecentCrashReports(
  inventory,
  capturedAt,
  windowMilliseconds = RECENT_REPORT_WINDOW_MILLISECONDS
) {
  const capturedAtMilliseconds = Date.parse(capturedAt);
  if (
    !Number.isFinite(capturedAtMilliseconds) ||
    !Number.isSafeInteger(windowMilliseconds) ||
    windowMilliseconds <= 0
  ) {
    throw new Error('the iOS crash-report selection window is invalid');
  }
  const files = inventory?.result?.files;
  if (!Array.isArray(files) || files.length > MAXIMUM_REMOTE_REPORT_COUNT) {
    throw new Error('the iOS crash-log inventory is malformed or oversized');
  }
  const selected = [];
  let totalBytes = 0;
  for (const entry of files) {
    const path = entry?.relativePath;
    const resources = entry?.resources;
    const bytes = entry?.metadata?.size;
    const modifiedAt = Date.parse(entry?.metadata?.lastModDate ?? '');
    if (!safeTopLevelReportPath(path)) continue;
    if (
      resources?.isDirectory !== false ||
      resources?.isReadable !== true ||
      resources?.isSymbolicLink !== false ||
      !Number.isSafeInteger(bytes) ||
      bytes < 0 ||
      bytes > MAXIMUM_REMOTE_REPORT_BYTES ||
      !Number.isFinite(modifiedAt)
    ) {
      throw new Error('the iOS crash-log inventory contains an unsafe report');
    }
    if (modifiedAt < capturedAtMilliseconds - windowMilliseconds) continue;
    if (modifiedAt > capturedAtMilliseconds + 5 * 60 * 1000) {
      throw new Error('the iOS crash-log inventory contains a future report');
    }
    totalBytes += bytes;
    if (totalBytes > MAXIMUM_REMOTE_REPORT_TOTAL_BYTES) {
      throw new Error('the selected iOS crash reports exceed the byte limit');
    }
    selected.push({
      bytes,
      modifiedAt: new Date(modifiedAt).toISOString(),
      path,
    });
  }
  selected.sort((left, right) => left.path.localeCompare(right.path, 'en'));
  return selected;
}

function captureRecentCrashReports({ crashRoot, deviceId, output }) {
  const inventoryJson = join(output, 'crash-inventory.json');
  const inventoryLog = join(output, 'crash-inventory.log');
  runXcrun([
    'devicectl',
    'device',
    'info',
    'files',
    '--device',
    deviceId,
    '--domain-type',
    'systemCrashLogs',
    '--subdirectory',
    '/',
    '--timeout',
    '60',
    '--json-output',
    inventoryJson,
    '--log-output',
    inventoryLog,
    '--quiet',
  ]);
  const capturedAt = new Date().toISOString();
  const inventory = JSON.parse(readFileSync(inventoryJson, 'utf8'));
  const selected = selectRecentCrashReports(inventory, capturedAt);
  rmSync(crashRoot, { force: true, recursive: true });
  mkdirSync(crashRoot, { mode: 0o700 });
  for (const report of selected) {
    runXcrun([
      'devicectl',
      'device',
      'copy',
      'from',
      '--device',
      deviceId,
      '--source',
      `/${report.path}`,
      '--destination',
      join(crashRoot, report.path),
      '--domain-type',
      'systemCrashLogs',
      '--timeout',
      '60',
      '--quiet',
    ]);
  }
  writeFileSync(
    join(output, 'crash-export-fallback.json'),
    `${JSON.stringify(
      {
        capturedAt,
        mode: 'recent-top-level-crash-reports',
        reportCount: selected.length,
        reports: selected,
        windowMilliseconds: RECENT_REPORT_WINDOW_MILLISECONDS,
      },
      null,
      2
    )}\n`,
    { mode: 0o600 }
  );
}

export function captureCrashSnapshot(options) {
  mkdirSync(dirname(options.output), { recursive: true, mode: 0o700 });
  mkdirSync(options.output, { mode: 0o700 });
  const crashRoot = join(options.output, 'system-crash-logs');
  mkdirSync(crashRoot, { mode: 0o700 });

  runXcrun([
    'devicectl',
    'device',
    'info',
    'apps',
    '--device',
    options.deviceId,
    '--bundle-id',
    options.bundleId,
    '--timeout',
    '60',
    '--json-output',
    join(options.output, 'installed-app.json'),
    '--log-output',
    join(options.output, 'installed-app.log'),
  ]);
  const wholeDomainResult = xcrunResult([
    'devicectl',
    'device',
    'copy',
    'from',
    '--device',
    options.deviceId,
    '--source',
    '/',
    '--destination',
    crashRoot,
    '--domain-type',
    'systemCrashLogs',
    '--timeout',
    '180',
    '--json-output',
    join(options.output, 'crash-export.json'),
    '--log-output',
    join(options.output, 'crash-export.log'),
  ]);
  if (wholeDomainResult.status !== 0) {
    writeFileSync(
      join(options.output, 'crash-export-failure.txt'),
      `${wholeDomainResult.stderr.trim()}\n`,
      { mode: 0o600 }
    );
    captureRecentCrashReports({
      crashRoot,
      deviceId: options.deviceId,
      output: options.output,
    });
  }

  hardenSnapshotPermissions(options.output);
  const manifest = createCrashSnapshotManifest({
    bundleId: options.bundleId,
    capturedAt: new Date().toISOString(),
    deviceId: options.deviceId,
    root: options.output,
    toolVersion: runXcrun(['devicectl', '--version']),
  });
  writeCrashSnapshotManifest(options.output, manifest);
  return manifest;
}

function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(`${usage()}\n`);
    return;
  }
  const manifest = captureCrashSnapshot(options);
  process.stdout.write(
    `Captured ${manifest.export.fileCount} protected files.\n`
  );
  process.stdout.write(`Snapshot SHA-256: ${manifest.export.sha256}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === scriptPath) {
  try {
    main();
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`
    );
    process.stderr.write(`${usage()}\n`);
    process.exitCode = 1;
  }
}
