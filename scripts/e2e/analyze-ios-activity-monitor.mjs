#!/usr/bin/env node

import { lstatSync, readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_XML_BYTES = 64 * 1024 * 1024;
const DEFAULT_MAXIMUM_PHYSICAL_FOOTPRINT_BYTES = 512 * 1024 * 1024;
const scriptPath = fileURLToPath(import.meta.url);

class ActivityMonitorError extends Error {
  constructor(message, exitCode = 65) {
    super(message);
    this.exitCode = exitCode;
  }
}

function attribute(attributes, name) {
  return attributes.match(new RegExp(`\\b${name}="([^"]*)"`, 'u'))?.[1];
}

function topLevelCells(row) {
  const cells = [];
  const tags = /<\/?([A-Za-z0-9-]+)\b[^>]*>/gu;
  let start = -1;
  let depth = 0;
  let match;
  while ((match = tags.exec(row)) !== null) {
    const token = match[0];
    const closing = token.startsWith('</');
    const selfClosing = token.endsWith('/>');
    if (depth === 0 && !closing) start = match.index;
    if (closing) depth -= 1;
    else if (!selfClosing) depth += 1;
    if (start >= 0 && depth === 0) {
      cells.push(row.slice(start, tags.lastIndex));
      start = -1;
    }
  }
  if (depth !== 0 || start >= 0) {
    throw new ActivityMonitorError('xctrace XML contains an unbalanced row');
  }
  return cells;
}

function parseCell(cell, references) {
  const opening = cell.match(/^<([A-Za-z0-9-]+)\b([^>]*)>/u);
  if (!opening)
    throw new ActivityMonitorError('xctrace XML contains an invalid cell');
  const [, tag, attributes] = opening;
  if (tag === 'sentinel') return null;
  const reference = attribute(attributes, 'ref');
  if (reference !== undefined) {
    if (!references.has(reference)) {
      throw new ActivityMonitorError(
        'xctrace XML contains an unresolved reference'
      );
    }
    return references.get(reference);
  }
  const raw = cell
    .slice(opening[0].length, cell.lastIndexOf(`</${tag}>`))
    .replace(/<[^>]+>/gu, ' ')
    .trim();
  const parsed = {
    format: attribute(attributes, 'fmt') ?? '',
    raw,
    tag,
  };
  for (const nested of cell.matchAll(
    /<([A-Za-z0-9-]+)\b([^>]*)>([^<]*)<\/\1>/gu
  )) {
    const nestedId = attribute(nested[2], 'id');
    if (nestedId !== undefined && !references.has(nestedId)) {
      references.set(nestedId, {
        format: attribute(nested[2], 'fmt') ?? '',
        raw: nested[3].trim(),
        tag: nested[1],
      });
    }
  }
  const id = attribute(attributes, 'id');
  if (id !== undefined) references.set(id, parsed);
  return parsed;
}

function parseTable(xml, schemaName) {
  if (!xml.startsWith('<?xml') || !xml.includes('<trace-query-result>')) {
    throw new ActivityMonitorError(
      'xctrace export is not trace-query-result XML'
    );
  }
  const schema = xml.match(
    new RegExp(`<schema name="${schemaName}">([\\s\\S]*?)<\\/schema>`, 'u')
  )?.[1];
  if (schema === undefined) {
    throw new ActivityMonitorError(`xctrace export omits ${schemaName}`);
  }
  const columns = Array.from(
    schema.matchAll(/<mnemonic>([^<]+)<\/mnemonic>/gu),
    (match) => match[1]
  );
  if (columns.length === 0 || new Set(columns).size !== columns.length) {
    throw new ActivityMonitorError(`xctrace ${schemaName} schema is invalid`);
  }
  const references = new Map();
  const rows = [];
  for (const match of xml.matchAll(/<row>([\s\S]*?)<\/row>/gu)) {
    const cells = topLevelCells(match[1]).map((cell) =>
      parseCell(cell, references)
    );
    if (cells.length !== columns.length) {
      throw new ActivityMonitorError(
        `xctrace ${schemaName} row does not match its schema`
      );
    }
    rows.push(
      Object.fromEntries(columns.map((column, index) => [column, cells[index]]))
    );
  }
  if (rows.length === 0) {
    throw new ActivityMonitorError(`xctrace ${schemaName} export has no rows`);
  }
  return rows;
}

function unsignedInteger(cell, name) {
  if (cell === null || !/^[0-9]+$/u.test(cell.raw)) {
    throw new ActivityMonitorError(
      `xctrace ${name} is not an unsigned integer`
    );
  }
  const value = Number(cell.raw);
  if (!Number.isSafeInteger(value)) {
    throw new ActivityMonitorError(`xctrace ${name} exceeds integer precision`);
  }
  return value;
}

function finiteNumber(cell, name) {
  if (cell === null || cell.raw.trim() === '') {
    throw new ActivityMonitorError(`xctrace ${name} is missing`);
  }
  const value = Number(cell.raw);
  if (!Number.isFinite(value) || value < 0) {
    throw new ActivityMonitorError(`xctrace ${name} is invalid`);
  }
  return value;
}

export function analyzeIosActivityMonitor(
  sysmonXml,
  ledgerXml,
  maximumPhysicalFootprintBytes = DEFAULT_MAXIMUM_PHYSICAL_FOOTPRINT_BYTES
) {
  if (
    !Number.isSafeInteger(maximumPhysicalFootprintBytes) ||
    maximumPhysicalFootprintBytes <= 0
  ) {
    throw new ActivityMonitorError('physical-footprint limit is invalid');
  }
  const samples = parseTable(sysmonXml, 'sysmon-process');
  const ledgerRows = parseTable(ledgerXml, 'activity-monitor-process-ledger');
  if (ledgerRows.length !== 1) {
    throw new ActivityMonitorError(
      'xctrace process ledger must identify one app'
    );
  }

  const footprints = samples.map((row) =>
    unsignedInteger(row['memory-physical-footprint'], 'physical footprint')
  );
  const residentSizes = samples.map((row) =>
    unsignedInteger(row['memory-resident-size'], 'resident size')
  );
  const cpuPercentages = samples
    .map((row) => row['cpu-percent'])
    .filter((cell) => cell !== null)
    .map((cell) => finiteNumber(cell, 'CPU percentage'));
  const ledger = ledgerRows[0];
  const result = {
    schemaVersion: 1,
    sampleCount: samples.length,
    durationNanoseconds: unsignedInteger(ledger.end, 'recording duration'),
    cpuTotalNanoseconds: unsignedInteger(ledger['cpu-total'], 'CPU total'),
    peakCpuPercent: Math.max(0, ...cpuPercentages),
    initialPhysicalFootprintBytes: footprints[0],
    peakPhysicalFootprintBytes: Math.max(...footprints),
    peakPhysicalFootprintDeltaBytes: Math.max(...footprints) - footprints[0],
    retainedPhysicalFootprintBytes: footprints.at(-1),
    peakResidentSizeBytes: Math.max(...residentSizes),
    diskBytesRead: unsignedInteger(ledger['disk-bytes-read'], 'disk reads'),
    diskBytesWritten: unsignedInteger(
      ledger['disk-bytes-written'],
      'disk writes'
    ),
    maximumPhysicalFootprintBytes,
  };
  if (result.peakPhysicalFootprintBytes > maximumPhysicalFootprintBytes) {
    throw new ActivityMonitorError(
      `physical footprint ${result.peakPhysicalFootprintBytes} exceeds ${maximumPhysicalFootprintBytes}`,
      75
    );
  }
  return result;
}

function readXml(path) {
  if (!isAbsolute(path) || resolve(path) !== path) {
    throw new ActivityMonitorError(
      'xctrace XML path must be absolute and normalized'
    );
  }
  const stats = lstatSync(path);
  if (!stats.isFile() || stats.isSymbolicLink()) {
    throw new ActivityMonitorError(
      'xctrace XML must be a regular non-symbolic file'
    );
  }
  if (stats.size < 32 || stats.size > MAX_XML_BYTES) {
    throw new ActivityMonitorError('xctrace XML has an invalid size');
  }
  return readFileSync(path, 'utf8');
}

function usage() {
  return 'usage: node scripts/e2e/analyze-ios-activity-monitor.mjs <absolute-sysmon.xml> <absolute-ledger.xml> [maximum-physical-footprint-bytes]';
}

function main() {
  if (process.argv.length < 4 || process.argv.length > 5) {
    throw new ActivityMonitorError(usage(), 64);
  }
  const maximum =
    process.argv[4] === undefined
      ? DEFAULT_MAXIMUM_PHYSICAL_FOOTPRINT_BYTES
      : Number(process.argv[4]);
  const result = analyzeIosActivityMonitor(
    readXml(process.argv[2]),
    readXml(process.argv[3]),
    maximum
  );
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === scriptPath) {
  try {
    main();
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`
    );
    process.exitCode =
      error instanceof ActivityMonitorError ? error.exitCode : 65;
  }
}
