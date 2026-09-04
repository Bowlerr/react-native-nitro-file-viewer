import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  parseActivityStart,
  parseBenchmarkResult,
  parseGfxInfo,
  parseMeminfo,
  hashCommandOutput,
  hashFile,
  renderPerformanceReport,
  summarize,
} from '../scripts/repository/android/collect-performance-evidence.mjs';
import { generatePerformanceFixtures } from '../scripts/android/prepare-performance-fixtures.mjs';

test('performance fixtures meet deterministic size and corpus contracts', () => {
  const directory = mkdtempSync(join(tmpdir(), 'nitro-performance-fixtures-'));
  try {
    const manifest = generatePerformanceFixtures(directory);
    assert.equal(manifest.csvDataRows, 100_000);
    assert.deepEqual(
      manifest.fixtures.map((fixture) => fixture.name),
      [
        'benchmark-text-5mb.txt',
        'benchmark-csv-100k.csv',
        'benchmark-pdf-10mb.pdf',
      ]
    );
    const text = readFileSync(join(directory, 'benchmark-text-5mb.txt'));
    assert.ok(text.length >= 5 * 1024 * 1024);
    assert.ok(text.toString('utf8').endsWith('NFV-BENCHMARK-TEXT-LAST\n'));
    const csv = readFileSync(join(directory, 'benchmark-csv-100k.csv'), 'utf8');
    assert.equal(csv.split('\n').length, 100_002);
    assert.ok(csv.endsWith('100000,Final,NFV-BENCHMARK-CSV-LAST\n'));
    const pdf = readFileSync(join(directory, 'benchmark-pdf-10mb.pdf'));
    assert.ok(pdf.length >= 10 * 1024 * 1024);
    assert.ok(pdf.subarray(0, 8).toString('binary').startsWith('%PDF-1.7'));
    assert.ok(pdf.subarray(-64).toString('ascii').includes('%%EOF'));
    assert.ok(pdf.includes(Buffer.from('NFV-PDF-BENCHMARK')));
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
});

test('performance collector parses only the requested benchmark run', () => {
  const hierarchy =
    '<node text="NFV_BENCHMARK result=search run=txt-1 ' +
    'open_ms=321.50 first_progress_ms=4.25 search_ms=88.75 hits=1 ' +
    'source_bytes=5242908" />';
  assert.equal(parseBenchmarkResult(hierarchy, 'txt-2'), null);
  assert.deepEqual(parseBenchmarkResult(hierarchy, 'txt-1'), {
    result: 'search',
    runId: 'txt-1',
    format: undefined,
    code: undefined,
    openMs: 321.5,
    firstProgressMs: 4.25,
    searchMs: 88.75,
    cancelMs: null,
    hits: 1,
    sourceBytes: 5_242_908,
  });
});

test('performance collector parses Android timing, memory and frame diagnostics', () => {
  assert.equal(
    parseActivityStart('Status: ok\nTotalTime: 912\nWaitTime: 930\n'),
    912
  );
  assert.deepEqual(
    parseMeminfo(
      ' Native Heap     12,345\nTOTAL PSS: 45,678 TOTAL RSS: 67,890\n'
    ),
    { totalPssKb: 45_678, totalRssKb: 67_890, nativeHeapPssKb: 12_345 }
  );
  assert.deepEqual(
    parseGfxInfo(
      'Total frames rendered: 120\nJanky frames: 6 (5.00%)\n' +
        '90th percentile: 12ms\n95th percentile: 18ms\n99th percentile: 40ms\n'
    ),
    {
      totalFrames: 120,
      jankyFrames: 6,
      jankyPercent: 5,
      p90FrameMs: 12,
      p95FrameMs: 18,
      p99FrameMs: 40,
    }
  );
  assert.deepEqual(summarize([3, 1, 4, 2]), { min: 1, median: 2.5, max: 4 });
});

test('performance collector hashes large artifacts as streams', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'nitro-performance-hash-'));
  try {
    const bytes = Buffer.alloc(8 * 1024 * 1024 + 17, 0x5a);
    const expected = createHash('sha256').update(bytes).digest('hex');
    const artifact = join(directory, 'large.apk');
    writeFileSync(artifact, bytes);
    assert.equal(await hashFile(artifact), expected);

    const chunkBytes = 64 * 1024;
    const chunks = 129;
    const commandExpected = createHash('sha256')
      .update(Buffer.alloc(chunkBytes * chunks, 0x41))
      .digest('hex');
    assert.equal(
      await hashCommandOutput(process.execPath, [
        '-e',
        `for (let i = 0; i < ${String(chunks)}; i += 1) process.stdout.write(Buffer.alloc(${String(chunkBytes)}, 0x41));`,
      ]),
      commandExpected
    );
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
});

test('performance report is artifact-bound and limitation-aware', () => {
  const report = renderPerformanceReport(
    {
      timestamp: '2026-08-11T12:00:00.000Z',
      apk: {
        bytes: 123,
        sha256: 'a'.repeat(64),
        installedSha256: 'a'.repeat(64),
      },
      device: {
        serial: 'emulator-5554',
        model: 'Pixel',
        apiLevel: '35',
        fingerprint: 'build',
      },
      runsPerScenario: 1,
      scenarios: [
        {
          name: 'txt',
          runs: [
            {
              sourceBytes: 5_242_908,
              appStartMs: 800,
              firstProgressMs: 8,
              openMs: 300,
              searchMs: 40,
              cancelMs: null,
              memory: { totalPssKb: 131_072 },
              frames: { jankyPercent: 2 },
            },
          ],
        },
      ],
    },
    {
      file: 'raw.json',
      sha256: 'c'.repeat(64),
    }
  );
  assert.match(report, /Android Release performance evidence/u);
  assert.match(report, /not peak memory/u);
  assert.match(report, /not a physical-device FPS measurement/u);
  assert.match(report, /Raw evidence: `raw\.json`/u);
  assert.match(report, /Raw evidence SHA-256: `c{64}`/u);
  assert.doesNotMatch(report, /benchmark-text-5mb\.txt/u);

  const physicalReport = renderPerformanceReport({
    timestamp: '2026-08-13T12:00:00.000Z',
    apk: {
      bytes: 123,
      sha256: 'b'.repeat(64),
      installedSha256: 'b'.repeat(64),
    },
    device: {
      serial: 'physical-serial',
      targetKind: 'physical',
      model: 'Pixel 7a',
      apiLevel: '36',
      fingerprint: 'physical-build',
    },
    runsPerScenario: 1,
    scenarios: [
      {
        name: 'txt',
        runs: [
          {
            sourceBytes: 5_242_908,
            appStartMs: 700,
            firstProgressMs: 7,
            openMs: 250,
            searchMs: 35,
            cancelMs: null,
            memory: { totalPssKb: 120_000 },
            frames: { jankyPercent: 1 },
          },
        ],
      },
    ],
  });
  assert.match(physicalReport, /Device kind: physical/u);
  assert.match(physicalReport, /physical-device diagnostics cover only/u);
  assert.doesNotMatch(physicalReport, /These are emulator diagnostics/u);
});
