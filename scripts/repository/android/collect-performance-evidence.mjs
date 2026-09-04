#!/usr/bin/env node

import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PACKAGE_NAME = 'nitrofileviewer.example';
const ACTIVITY = `${PACKAGE_NAME}/.MainActivity`;
const DEFAULT_SCENARIOS = [
  { name: 'txt', fixture: 'benchmark-text-5mb.txt', result: 'search' },
  { name: 'csv', fixture: 'benchmark-csv-100k.csv', result: 'search' },
  { name: 'pdf', fixture: 'benchmark-pdf-10mb.pdf', result: 'search' },
  {
    name: 'cancel',
    fixture: 'benchmark-csv-100k.csv',
    result: 'cancelled',
    action: 'cancel',
  },
];

export function hashFile(path) {
  return new Promise((resolveHash, rejectHash) => {
    const hash = createHash('sha256');
    const input = createReadStream(path);
    input.on('data', (chunk) => hash.update(chunk));
    input.on('error', rejectHash);
    input.on('end', () => resolveHash(hash.digest('hex')));
  });
}

export function hashCommandOutput(
  command,
  arguments_,
  maximumStderrBytes = 64 * 1024
) {
  if (!Number.isSafeInteger(maximumStderrBytes) || maximumStderrBytes < 0) {
    throw new Error('maximumStderrBytes must be a non-negative integer');
  }
  return new Promise((resolveHash, rejectHash) => {
    const child = spawn(command, arguments_, {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const hash = createHash('sha256');
    const stderr = [];
    let stderrBytes = 0;
    let settled = false;
    child.stdout.on('data', (chunk) => hash.update(chunk));
    child.stderr.on('data', (chunk) => {
      if (stderrBytes >= maximumStderrBytes) return;
      const retained = chunk.subarray(
        0,
        Math.max(0, maximumStderrBytes - stderrBytes)
      );
      stderr.push(retained);
      stderrBytes += retained.length;
    });
    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      rejectHash(error);
    });
    child.on('close', (status) => {
      if (settled) return;
      settled = true;
      if (status === 0) {
        resolveHash(hash.digest('hex'));
        return;
      }
      const diagnostics = Buffer.concat(stderr).toString('utf8').trim();
      rejectHash(
        new Error(
          `${command} failed with status ${String(status)}` +
            (diagnostics ? `: ${diagnostics}` : '')
        )
      );
    });
  });
}

function finiteNumber(value, label) {
  const result = Number(value);
  if (!Number.isFinite(result) || result < 0)
    throw new Error(`${label} is invalid`);
  return result;
}

function integer(value, label) {
  const result = finiteNumber(value, label);
  if (!Number.isSafeInteger(result))
    throw new Error(`${label} must be an integer`);
  return result;
}

export function parseBenchmarkResult(value, expectedRunId) {
  const match = value.match(/NFV_BENCHMARK(?:\s+[a-z_]+=[A-Za-z0-9_.-]+)+/u);
  if (!match) return null;
  const fields = Object.fromEntries(
    match[0]
      .split(/\s+/u)
      .slice(1)
      .map((entry) => {
        const separator = entry.indexOf('=');
        return [entry.slice(0, separator), entry.slice(separator + 1)];
      })
  );
  if (fields.run !== expectedRunId) return null;
  if (!['ready', 'search', 'cancelled', 'error'].includes(fields.result)) {
    throw new Error('benchmark result is invalid');
  }
  return {
    result: fields.result,
    runId: fields.run,
    format: fields.format,
    code: fields.code,
    openMs:
      fields.open_ms === undefined
        ? null
        : finiteNumber(fields.open_ms, 'open_ms'),
    firstProgressMs:
      fields.first_progress_ms === undefined
        ? null
        : finiteNumber(fields.first_progress_ms, 'first_progress_ms'),
    searchMs:
      fields.search_ms === undefined
        ? null
        : finiteNumber(fields.search_ms, 'search_ms'),
    cancelMs:
      fields.cancel_ms === undefined
        ? null
        : finiteNumber(fields.cancel_ms, 'cancel_ms'),
    hits: fields.hits === undefined ? null : integer(fields.hits, 'hits'),
    sourceBytes: integer(fields.source_bytes, 'source_bytes'),
  };
}

export function parseActivityStart(value) {
  const total = value.match(/^TotalTime:\s*(\d+)$/mu)?.[1];
  if (total !== undefined) return integer(total, 'TotalTime');
  const wait = value.match(/^WaitTime:\s*(\d+)$/mu)?.[1];
  if (wait !== undefined) return integer(wait, 'WaitTime');
  throw new Error('am start output did not contain TotalTime or WaitTime');
}

export function parseMeminfo(value) {
  const totalPss = value.match(/TOTAL PSS:\s*([\d,]+)/u)?.[1];
  const totalRss = value.match(/TOTAL RSS:\s*([\d,]+)/u)?.[1];
  const nativeLine = value.match(/^\s*Native Heap\s+([\d,]+)/mu)?.[1];
  if (totalPss === undefined)
    throw new Error('meminfo did not contain TOTAL PSS');
  return {
    totalPssKb: integer(totalPss.replaceAll(',', ''), 'TOTAL PSS'),
    totalRssKb:
      totalRss === undefined
        ? null
        : integer(totalRss.replaceAll(',', ''), 'TOTAL RSS'),
    nativeHeapPssKb:
      nativeLine === undefined
        ? null
        : integer(nativeLine.replaceAll(',', ''), 'Native Heap PSS'),
  };
}

export function parseGfxInfo(value) {
  const frames = value.match(/Total frames rendered:\s*([\d,]+)/u)?.[1];
  const janky = value.match(/Janky frames:\s*([\d,]+)/u)?.[1];
  if (frames === undefined || janky === undefined) {
    throw new Error('gfxinfo did not contain frame totals');
  }
  const percentile = (label) => {
    const raw = value.match(
      new RegExp(`${label} percentile:\\s*(\\d+)ms`, 'u')
    )?.[1];
    return raw === undefined ? null : integer(raw, `${label} percentile`);
  };
  const totalFrames = integer(frames.replaceAll(',', ''), 'total frames');
  const jankyFrames = integer(janky.replaceAll(',', ''), 'janky frames');
  return {
    totalFrames,
    jankyFrames,
    jankyPercent: totalFrames === 0 ? 0 : (jankyFrames / totalFrames) * 100,
    p90FrameMs: percentile('90th'),
    p95FrameMs: percentile('95th'),
    p99FrameMs: percentile('99th'),
  };
}

export function summarize(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 0
      ? (sorted[middle - 1] + sorted[middle]) / 2
      : sorted[middle];
  return { min: sorted[0], median, max: sorted.at(-1) };
}

function renderMetric(summary, suffix = ' ms') {
  if (summary === null) return 'not measured';
  return `${summary.median.toFixed(2)}${suffix} median (${summary.min.toFixed(2)}-${summary.max.toFixed(2)})`;
}

export function renderPerformanceReport(evidence, rawEvidence) {
  const targetKind =
    evidence.device.targetKind ??
    (evidence.device.serial.startsWith('emulator-') ? 'emulator' : 'physical');
  const rows = evidence.scenarios.map((scenario) => {
    const open = summarize(scenario.runs.flatMap((run) => run.openMs ?? []));
    const firstProgress = summarize(
      scenario.runs.flatMap((run) => run.firstProgressMs ?? [])
    );
    const search = summarize(
      scenario.runs.flatMap((run) => run.searchMs ?? [])
    );
    const cancel = summarize(
      scenario.runs.flatMap((run) => run.cancelMs ?? [])
    );
    const appStart = summarize(scenario.runs.map((run) => run.appStartMs));
    const pss = summarize(
      scenario.runs.map((run) => run.memory.totalPssKb / 1024)
    );
    const jank = summarize(scenario.runs.map((run) => run.frames.jankyPercent));
    return `| ${scenario.name} | ${String(scenario.runs[0].sourceBytes)} | ${renderMetric(appStart)} | ${renderMetric(firstProgress)} | ${renderMetric(open)} | ${renderMetric(search)} | ${renderMetric(cancel)} | ${renderMetric(pss, ' MiB')} | ${renderMetric(jank, '%')} |`;
  });
  return `# Android Release performance evidence

Generated at ${evidence.timestamp} by the repository collector.

## Run identity

- APK bytes: ${String(evidence.apk.bytes)}
- APK SHA-256: \`${evidence.apk.sha256}\`
- Installed APK SHA-256: \`${evidence.apk.installedSha256}\`
- Device serial: \`${evidence.device.serial}\`
- Device kind: ${targetKind}
- Device model: \`${evidence.device.model}\`
- Android API: ${evidence.device.apiLevel}
- Build fingerprint: \`${evidence.device.fingerprint}\`
- Runs per scenario: ${String(evidence.runsPerScenario)}
${rawEvidence ? `- Raw evidence: \`${rawEvidence.file}\`\n- Raw evidence SHA-256: \`${rawEvidence.sha256}\`\n` : ''}

## Measurements

| Scenario | Source bytes | Cold app start | First progress | Viewer open | Search | Cancellation | Ready PSS | Janky frames |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
${rows.join('\n')}

Every scenario force-stops the Release app before launch. Viewer timings are
measured inside the example from \`onLoadStart\`; cold app start is Android's
\`am start -W\` TotalTime. Ready PSS is a post-ready snapshot, not peak memory.
Frame data comes from \`dumpsys gfxinfo\` during repeated synthetic swipes; it is
diagnostic jank evidence, not a physical-device FPS measurement.

The TXT and CSV fixtures meet the documented 5 MiB and 100,000-row sizes. The
PDF is a valid two-page file over 10 MiB whose extra bytes are an inert,
unreferenced stream, so it exercises source size and PDF opening but not a
complex 10 MiB page-content workload. ${
    targetKind === 'physical'
      ? 'These physical-device diagnostics cover only the exact built-in TXT, CSV, PDF, and cancellation scenarios; they do not satisfy the Office/ODF engine, peak-memory, representative-device-set, or complete format performance matrices.'
      : 'These are emulator diagnostics and do not satisfy the required low-/mid-range physical-device, engine, peak-memory, or complete format performance matrices.'
  }
`;
}

function parseArguments(argv) {
  const result = {};
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (!key.startsWith('--')) throw new Error(`unexpected argument: ${key}`);
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('--'))
      throw new Error(`${key} requires a value`);
    result[key.slice(2)] = value;
    index += 1;
  }
  return result;
}

function delay(milliseconds) {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, milliseconds));
}

function createAdb(serial) {
  return (args, options = {}) => {
    const result = spawnSync('adb', ['-s', serial, ...args], {
      encoding: options.binary ? null : 'utf8',
      maxBuffer: 256 * 1024 * 1024,
    });
    if (result.error) throw result.error;
    if (result.status !== 0) {
      throw new Error(
        `adb ${args.join(' ')} failed with status ${String(result.status)}`
      );
    }
    return result.stdout;
  };
}

async function waitForResult(adb, runId, timeoutMilliseconds) {
  const deadline = Date.now() + timeoutMilliseconds;
  while (Date.now() < deadline) {
    const hierarchy = adb(['exec-out', 'uiautomator', 'dump', '/dev/tty']);
    const result = parseBenchmarkResult(hierarchy, runId);
    if (result !== null && !['starting', 'ready'].includes(result.result))
      return result;
    await delay(250);
  }
  throw new Error(`benchmark ${runId} timed out`);
}

async function captureFrames(adb) {
  const sizeOutput = adb(['shell', 'wm', 'size']);
  const match =
    sizeOutput.match(/Physical size:\s*(\d+)x(\d+)/u) ??
    sizeOutput.match(/Override size:\s*(\d+)x(\d+)/u);
  if (!match) throw new Error('could not determine Android display size');
  const width = integer(match[1], 'display width');
  const height = integer(match[2], 'display height');
  const x = Math.floor(width / 2);
  const top = Math.floor(height * 0.42);
  const bottom = Math.floor(height * 0.82);
  adb(['shell', 'dumpsys', 'gfxinfo', PACKAGE_NAME, 'reset']);
  for (let index = 0; index < 8; index += 1) {
    const from = index % 2 === 0 ? bottom : top;
    const to = index % 2 === 0 ? top : bottom;
    adb([
      'shell',
      'input',
      'swipe',
      String(x),
      String(from),
      String(x),
      String(to),
      '300',
    ]);
    await delay(80);
  }
  return parseGfxInfo(adb(['shell', 'dumpsys', 'gfxinfo', PACKAGE_NAME]));
}

export async function runCli() {
  const scriptPath = fileURLToPath(import.meta.url);
  const projectRoot = resolve(dirname(scriptPath), '../../..');
  const args = parseArguments(process.argv.slice(2));
  const serial = args.serial;
  if (!serial || !/^[A-Za-z0-9_.:-]+$/u.test(serial))
    throw new Error('--serial is required');
  const apkPath = resolve(
    args.apk ??
      join(
        projectRoot,
        'example',
        'android',
        'app',
        'build',
        'outputs',
        'apk',
        'release',
        'app-release.apk'
      )
  );
  const outputPath = resolve(
    args.output ??
      join(
        projectRoot,
        '.artifacts',
        'performance',
        'android-release-emulator.md'
      )
  );
  const rawOutputPath = resolve(
    args['raw-output'] ??
      (outputPath.endsWith('.md')
        ? `${outputPath.slice(0, -'.md'.length)}.json`
        : `${outputPath}.json`)
  );
  if (rawOutputPath === outputPath) {
    throw new Error('--raw-output must differ from --output');
  }
  const runsPerScenario = integer(args.runs ?? '3', 'runs');
  if (runsPerScenario < 1 || runsPerScenario > 20)
    throw new Error('runs must be between 1 and 20');
  const timeoutMilliseconds = integer(
    args['timeout-ms'] ?? '180000',
    'timeout-ms'
  );
  if (timeoutMilliseconds < 1_000 || timeoutMilliseconds > 600_000) {
    throw new Error('timeout-ms must be between 1000 and 600000');
  }

  const adb = createAdb(serial);
  adb(['get-state']);
  adb(['install', '-r', apkPath]);
  const installedPath = adb(['shell', 'pm', 'path', PACKAGE_NAME])
    .trim()
    .split('\n')
    .find((line) => line.startsWith('package:'))
    ?.slice('package:'.length);
  if (!installedPath) throw new Error('could not resolve installed base APK');
  const localSha256 = await hashFile(apkPath);
  const installedSha256 = await hashCommandOutput('adb', [
    '-s',
    serial,
    'exec-out',
    'cat',
    installedPath,
  ]);
  if (localSha256 !== installedSha256)
    throw new Error('installed APK does not match local APK');

  const scenarioEvidence = [];
  for (const scenario of DEFAULT_SCENARIOS) {
    const runs = [];
    for (let run = 1; run <= runsPerScenario; run += 1) {
      const runId = `${scenario.name}-${String(run)}`;
      adb(['shell', 'am', 'force-stop', PACKAGE_NAME]);
      const startOutput = adb([
        'shell',
        'am',
        'start',
        '-W',
        '-n',
        ACTIVITY,
        '--es',
        'nitroBenchmarkFixture',
        scenario.fixture,
        '--es',
        'nitroBenchmarkRunId',
        runId,
        '--es',
        'nitroBenchmarkAction',
        scenario.action ?? 'open-search',
      ]);
      const result = await waitForResult(adb, runId, timeoutMilliseconds);
      if (result.result !== scenario.result) {
        throw new Error(
          `${runId} returned ${result.result}${result.code ? ` (${result.code})` : ''}`
        );
      }
      const memory = parseMeminfo(
        adb(['shell', 'dumpsys', 'meminfo', '--local', PACKAGE_NAME])
      );
      const frames = await captureFrames(adb);
      runs.push({
        ...result,
        appStartMs: parseActivityStart(startOutput),
        memory,
        frames,
      });
    }
    scenarioEvidence.push({ name: scenario.name, runs });
  }

  const evidence = {
    schemaVersion: 1,
    timestamp: new Date().toISOString(),
    collectorSha256: await hashFile(scriptPath),
    apk: {
      bytes: statSync(apkPath).size,
      sha256: localSha256,
      installedSha256,
    },
    device: {
      serial,
      targetKind:
        adb(['shell', 'getprop', 'ro.kernel.qemu']).trim() === '1'
          ? 'emulator'
          : 'physical',
      model: adb(['shell', 'getprop', 'ro.product.model']).trim(),
      apiLevel: adb(['shell', 'getprop', 'ro.build.version.sdk']).trim(),
      fingerprint: adb(['shell', 'getprop', 'ro.build.fingerprint']).trim(),
    },
    runsPerScenario,
    scenarios: scenarioEvidence,
  };
  const rawEvidence = `${JSON.stringify(evidence, null, 2)}\n`;
  const rawEvidenceSha256 = createHash('sha256')
    .update(rawEvidence)
    .digest('hex');
  mkdirSync(dirname(rawOutputPath), { recursive: true });
  writeFileSync(rawOutputPath, rawEvidence, { mode: 0o600 });
  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(
    outputPath,
    renderPerformanceReport(evidence, {
      file: basename(rawOutputPath),
      sha256: rawEvidenceSha256,
    }),
    { mode: 0o600 }
  );
  process.stdout.write(`${outputPath}\n`);
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : '';
if (invokedPath === fileURLToPath(import.meta.url)) {
  runCli().catch((error) => {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`
    );
    process.exitCode = 1;
  });
}
