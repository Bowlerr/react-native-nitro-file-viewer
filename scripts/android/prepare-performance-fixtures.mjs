#!/usr/bin/env node

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const TEXT_BYTES = 5 * 1024 * 1024;
const PDF_BYTES = 10 * 1024 * 1024;
const CSV_DATA_ROWS = 100_000;

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function makeLargeText() {
  const marker = 'NFV-BENCHMARK-TEXT-LAST\n';
  const line = 'Nitro offline viewer benchmark line with deterministic UTF-8 text.\n';
  const repeatCount = Math.ceil((TEXT_BYTES - Buffer.byteLength(marker)) / Buffer.byteLength(line));
  return Buffer.from(`${line.repeat(repeatCount)}${marker}`, 'utf8');
}

function makeLargeCsv() {
  const lines = ['row_id,category,display_value'];
  for (let row = 1; row < CSV_DATA_ROWS; row += 1) {
    lines.push(`${String(row)},Group ${String(row % 17)},Value ${String(row)}`);
  }
  lines.push(`${String(CSV_DATA_ROWS)},Final,NFV-BENCHMARK-CSV-LAST`);
  return Buffer.from(`${lines.join('\n')}\n`, 'utf8');
}

function makeLargePdf() {
  const header = Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n', 'binary');
  const objects = [
    null,
    Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),
    Buffer.from('<< /Type /Pages /Count 2 /Kids [3 0 R 5 0 R] >>'),
    Buffer.from('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents 4 0 R >>'),
    pdfStream('BT /F1 24 Tf 72 720 Td (NFV-PDF-BENCHMARK page one) Tj ET\n'),
    Buffer.from('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents 6 0 R >>'),
    pdfStream('BT /F1 24 Tf 72 720 Td (NFV-PDF-BENCHMARK page two) Tj ET\n'),
    Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'),
    pdfStream(Buffer.alloc(PDF_BYTES, 0x41)),
  ];
  const chunks = [header];
  const offsets = [0];
  let length = header.length;
  for (let index = 1; index < objects.length; index += 1) {
    offsets[index] = length;
    const prefix = Buffer.from(`${String(index)} 0 obj\n`);
    const suffix = Buffer.from('\nendobj\n');
    chunks.push(prefix, objects[index], suffix);
    length += prefix.length + objects[index].length + suffix.length;
  }
  const xrefOffset = length;
  const xref = [
    `xref\n0 ${String(objects.length)}\n`,
    '0000000000 65535 f \n',
    ...offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`),
    `trailer\n<< /Size ${String(objects.length)} /Root 1 0 R >>\n`,
    `startxref\n${String(xrefOffset)}\n%%EOF\n`,
  ].join('');
  chunks.push(Buffer.from(xref));
  return Buffer.concat(chunks);
}

function pdfStream(value) {
  const payload = Buffer.isBuffer(value) ? value : Buffer.from(value, 'utf8');
  return Buffer.concat([
    Buffer.from(`<< /Length ${String(payload.length)} >>\nstream\n`),
    payload,
    Buffer.from('\nendstream'),
  ]);
}

export function generatePerformanceFixtures(outputDirectory) {
  const output = resolve(outputDirectory);
  mkdirSync(output, { recursive: true });
  const fixtures = [
    ['benchmark-text-5mb.txt', makeLargeText()],
    ['benchmark-csv-100k.csv', makeLargeCsv()],
    ['benchmark-pdf-10mb.pdf', makeLargePdf()],
  ];
  const records = fixtures.map(([name, bytes]) => {
    const path = join(output, name);
    writeFileSync(path, bytes, { mode: 0o600 });
    const persisted = readFileSync(path);
    if (!persisted.equals(bytes)) throw new Error(`fixture verification failed: ${name}`);
    return { name, bytes: persisted.length, sha256: sha256(persisted) };
  });
  const manifest = {
    schemaVersion: 1,
    csvDataRows: CSV_DATA_ROWS,
    fixtures: records,
  };
  writeFileSync(
    join(output, 'manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    { mode: 0o600 }
  );
  return manifest;
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : '';
if (invokedPath === fileURLToPath(import.meta.url)) {
  const scriptPath = fileURLToPath(import.meta.url);
  const projectRoot = dirname(dirname(dirname(scriptPath)));
  const output = process.argv[2] ?? join(
    projectRoot,
    '.artifacts',
    'performance',
    'android-fixtures'
  );
  const manifest = generatePerformanceFixtures(output);
  process.stdout.write(`${JSON.stringify(manifest, null, 2)}\n`);
}
