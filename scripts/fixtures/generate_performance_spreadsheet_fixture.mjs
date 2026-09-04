#!/usr/bin/env node

import fs from 'node:fs/promises';
import path from 'node:path';

import { FileBlob, SpreadsheetFile } from '@oai/artifact-tool';
import JSZip from 'jszip';

const DATA_ROWS = 19_997;
const DATA_COLUMNS = 5;
const DATA_POPULATED_CELLS = (DATA_ROWS + 1) * DATA_COLUMNS;
const SUMMARY_POPULATED_CELLS = 10;
const TARGET_POPULATED_CELLS = 100_000;
const FIXED_ARCHIVE_DATE = new Date('2020-01-01T00:00:00.000Z');

if (DATA_POPULATED_CELLS + SUMMARY_POPULATED_CELLS !== TARGET_POPULATED_CELLS) {
  throw new Error(
    'The fixture dimensions must produce exactly 100,000 populated cells.'
  );
}

const sourcePath = process.argv[2];
const outputPath = process.argv[3];

if (!sourcePath || !outputPath) {
  throw new Error(
    'Usage: generate_performance_spreadsheet_fixture.mjs <source.xlsx> <output.xlsx>'
  );
}

const workbook = await SpreadsheetFile.importXlsx(
  await FileBlob.load(sourcePath)
);
const summary = workbook.worksheets.getItem('Summary');
const data = workbook.worksheets.getItem('Data 2026');

const rows = Array.from({ length: DATA_ROWS }, (_, index) => {
  const sequence = index + 1;
  return [
    new Date(Date.UTC(2026, 0, 1 + (index % 365))),
    ['Alpha', 'Beta', 'Gamma', 'Delta'][index % 4],
    1 + (index % 9),
    8 + (index % 17) * 0.75,
  ];
});

data.getRange(`A2:D${DATA_ROWS + 1}`).values = rows;
data.getRange('E2').formulas = [['=C2*D2']];
data.getRange(`E2:E${DATA_ROWS + 1}`).fillDown();

for (const table of [...data.tables.items]) {
  table.delete();
}
const dataTable = data.tables.add(
  `A1:E${DATA_ROWS + 1}`,
  true,
  'FixturePerformanceDataTable'
);
dataTable.style = 'TableStyleMedium2';
dataTable.showHeaders = true;
dataTable.showTotals = false;
dataTable.showBandedColumns = false;
dataTable.showFilterButton = false;

data.getRange(`A2:A${DATA_ROWS + 1}`).setNumberFormat('yyyy-mm-dd');
data.getRange(`C2:C${DATA_ROWS + 1}`).setNumberFormat('#,##0');
data.getRange(`D2:E${DATA_ROWS + 1}`).setNumberFormat('$#,##0.00');
data.getRange(`A1:A${DATA_ROWS + 1}`).format.columnWidth = 14;
data.getRange(`B1:B${DATA_ROWS + 1}`).format.columnWidth = 16;
data.getRange(`C1:C${DATA_ROWS + 1}`).format.columnWidth = 11;
data.getRange(`D1:E${DATA_ROWS + 1}`).format.columnWidth = 14;
data.freezePanes.freezeRows(1);
data.showGridLines = false;

summary.getRange('A1').values = [
  ['Nitro File Viewer 100,000-cell performance fixture'],
];
summary.getRange('B4').formulas = [[`=SUM('Data 2026'!E2:E${DATA_ROWS + 1})`]];
summary.getRange('B5').formulas = [
  [`=AVERAGE('Data 2026'!E2:E${DATA_ROWS + 1})`],
];
summary.getRange('B6').formulas = [
  [`=COUNTIF('Data 2026'!B2:B${DATA_ROWS + 1},"Alpha")`],
];
summary.getRange('A8').values = [['Search marker: NFV-PERF-SHEET-100K']];
summary.getRange('A1:A8').format.columnWidth = 34;
summary.getRange('B1:B8').format.columnWidth = 22;
summary.showGridLines = false;

const outputDirectory = path.dirname(outputPath);
await fs.mkdir(outputDirectory, { recursive: true });
const exported = await SpreadsheetFile.exportXlsx(workbook);
await exported.save(outputPath);

function attributeValue(element, attribute) {
  const match = element.match(new RegExp(`\\b${attribute}="([^"]*)"`));
  return match?.[1] ?? '';
}

function relationshipOwnerPath(relationshipPath) {
  if (relationshipPath === '_rels/.rels') {
    return null;
  }
  const directory = path.posix.dirname(relationshipPath);
  const ownerDirectory = path.posix.dirname(directory);
  const ownerName = path.posix.basename(relationshipPath, '.rels');
  return path.posix.join(ownerDirectory, ownerName);
}

async function canonicalizeOoxmlArchive(archivePath) {
  const sourceArchive = await JSZip.loadAsync(await fs.readFile(archivePath));

  for (const relationshipPath of Object.keys(sourceArchive.files)
    .filter((name) => name.endsWith('.rels'))
    .sort()) {
    const relationshipFile = sourceArchive.file(relationshipPath);
    if (!relationshipFile) continue;

    let relationshipXml = await relationshipFile.async('string');
    const relationships = [
      ...relationshipXml.matchAll(/<Relationship\b[^>]*\/>/g),
    ]
      .map(([element]) => ({
        element,
        id: attributeValue(element, 'Id'),
        sortKey: [
          attributeValue(element, 'Type'),
          attributeValue(element, 'Target'),
          attributeValue(element, 'TargetMode'),
        ].join('\u0000'),
      }))
      .sort((left, right) => left.sortKey.localeCompare(right.sortKey));

    const idMap = new Map(
      relationships.map((relationship, index) => [
        relationship.id,
        `rId${index + 1}`,
      ])
    );
    for (const [oldId, newId] of idMap) {
      relationshipXml = relationshipXml.replaceAll(
        `Id="${oldId}"`,
        `Id="${newId}"`
      );
    }
    sourceArchive.file(relationshipPath, relationshipXml, {
      date: FIXED_ARCHIVE_DATE,
    });

    const ownerPath = relationshipOwnerPath(relationshipPath);
    const ownerFile = ownerPath ? sourceArchive.file(ownerPath) : null;
    if (ownerFile) {
      let ownerXml = await ownerFile.async('string');
      for (const [oldId, newId] of idMap) {
        ownerXml = ownerXml.replaceAll(`"${oldId}"`, `"${newId}"`);
      }
      sourceArchive.file(ownerPath, ownerXml, { date: FIXED_ARCHIVE_DATE });
    }
  }

  const normalizedArchive = new JSZip();
  for (const entryName of Object.keys(sourceArchive.files).sort()) {
    const entry = sourceArchive.files[entryName];
    if (entry.dir) continue;
    normalizedArchive.file(entryName, await entry.async('uint8array'), {
      date: FIXED_ARCHIVE_DATE,
      createFolders: false,
    });
  }
  const normalizedBytes = await normalizedArchive.generateAsync({
    type: 'uint8array',
    compression: 'DEFLATE',
    compressionOptions: { level: 9 },
    platform: 'UNIX',
    streamFiles: false,
  });
  await fs.writeFile(archivePath, normalizedBytes);
}

await canonicalizeOoxmlArchive(outputPath);

const verification = await workbook.inspect({
  kind: 'sheet,formula',
  sheetId: 'Data 2026',
  range: 'A1:E10',
  maxChars: 3_000,
  options: { maxResults: 12 },
});
console.log(
  JSON.stringify({
    targetPopulatedCells: TARGET_POPULATED_CELLS,
    dataRows: DATA_ROWS,
    dataRange: `A1:E${DATA_ROWS + 1}`,
    outputPath,
  })
);
console.log(verification.ndjson);
