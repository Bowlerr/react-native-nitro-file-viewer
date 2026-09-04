import assert from 'node:assert/strict';
import test from 'node:test';

import { analyzeIosActivityMonitor } from '../scripts/e2e/analyze-ios-activity-monitor.mjs';

function table(schema, columns, rows) {
  return `<?xml version="1.0"?><trace-query-result><node><schema name="${schema}">${columns
    .map((column) => `<col><mnemonic>${column}</mnemonic></col>`)
    .join(
      ''
    )}</schema>${rows.map((row) => `<row>${row}</row>`).join('')}</node></trace-query-result>`;
}

test('iOS Activity Monitor analysis resolves references and reports hard metrics', () => {
  const sysmon = table(
    'sysmon-process',
    [
      'time',
      'cpu-percent',
      'memory-physical-footprint',
      'memory-resident-size',
    ],
    [
      '<start-time id="1">1</start-time><system-cpu-percent id="2">50</system-cpu-percent><size-in-bytes id="3">100</size-in-bytes><size-in-bytes id="4">200</size-in-bytes>',
      '<start-time id="5">2</start-time><system-cpu-percent id="6">125</system-cpu-percent><size-in-bytes id="7">180</size-in-bytes><size-in-bytes id="8">260</size-in-bytes>',
      '<start-time id="9">3</start-time><system-cpu-percent id="10">0</system-cpu-percent><size-in-bytes ref="7"/><size-in-bytes ref="8"/>',
    ]
  );
  const ledger = table(
    'activity-monitor-process-ledger',
    ['end', 'cpu-total', 'disk-bytes-written', 'disk-bytes-read'],
    [
      '<event-time id="11">400</event-time><duration-on-core id="12">300</duration-on-core><size-in-bytes id="13">20</size-in-bytes><size-in-bytes id="14">40</size-in-bytes>',
    ]
  );

  assert.deepEqual(analyzeIosActivityMonitor(sysmon, ledger, 200), {
    schemaVersion: 1,
    sampleCount: 3,
    durationNanoseconds: 400,
    cpuTotalNanoseconds: 300,
    peakCpuPercent: 125,
    initialPhysicalFootprintBytes: 100,
    peakPhysicalFootprintBytes: 180,
    peakPhysicalFootprintDeltaBytes: 80,
    retainedPhysicalFootprintBytes: 180,
    peakResidentSizeBytes: 260,
    diskBytesRead: 40,
    diskBytesWritten: 20,
    maximumPhysicalFootprintBytes: 200,
  });
});

test('iOS Activity Monitor analysis enforces the physical-footprint ceiling', () => {
  const sysmon = table(
    'sysmon-process',
    [
      'time',
      'cpu-percent',
      'memory-physical-footprint',
      'memory-resident-size',
    ],
    [
      '<start-time>1</start-time><system-cpu-percent>1</system-cpu-percent><size-in-bytes>201</size-in-bytes><size-in-bytes>250</size-in-bytes>',
    ]
  );
  const ledger = table(
    'activity-monitor-process-ledger',
    ['end', 'cpu-total', 'disk-bytes-written', 'disk-bytes-read'],
    [
      '<event-time>2</event-time><duration-on-core>1</duration-on-core><size-in-bytes>0</size-in-bytes><size-in-bytes>0</size-in-bytes>',
    ]
  );
  assert.throws(
    () => analyzeIosActivityMonitor(sysmon, ledger, 200),
    /physical footprint 201 exceeds 200/u
  );
});
