#!/usr/bin/env node

import fs from 'node:fs/promises';
import path from 'node:path';

import { FileBlob, PresentationFile } from '@oai/artifact-tool';
import JSZip from 'jszip';

const TARGET_SLIDE_COUNT = 100;
const FIXED_ARCHIVE_DATE = new Date('2020-01-01T00:00:00.000Z');

const [
  starterPptxPath,
  outputPath,
  renderDirectory,
  layoutDirectory,
  montagePath,
] = process.argv.slice(2);

if (
  !starterPptxPath ||
  !outputPath ||
  !renderDirectory ||
  !layoutDirectory ||
  !montagePath
) {
  throw new Error(
    'Usage: generate_performance_presentation_fixture.mjs <starter.pptx> <output.pptx> <render-dir> <layout-dir> <montage.webp>'
  );
}

async function writeBlob(destination, blob) {
  await fs.writeFile(destination, new Uint8Array(await blob.arrayBuffer()));
}

function attributeValue(element, attribute) {
  const match = element.match(new RegExp(`\\b${attribute}="([^"]*)"`));
  return match?.[1] ?? '';
}

function relationshipOwnerPath(relationshipPath) {
  if (relationshipPath === '_rels/.rels') return null;
  const directory = path.posix.dirname(relationshipPath);
  return path.posix.join(
    path.posix.dirname(directory),
    path.posix.basename(relationshipPath, '.rels')
  );
}

async function canonicalizeOoxmlArchive(archivePath) {
  const sourceArchive = await JSZip.loadAsync(await fs.readFile(archivePath));

  const coreProperties = sourceArchive.file('docProps/core.xml');
  if (coreProperties) {
    const normalizedCoreProperties = (
      await coreProperties.async('string')
    ).replace(
      /(<dcterms:(?:created|modified)\b[^>]*>)[^<]*(<\/dcterms:(?:created|modified)>)/g,
      '$12020-01-01T00:00:00.0000000Z$2'
    );
    sourceArchive.file('docProps/core.xml', normalizedCoreProperties, {
      date: FIXED_ARCHIVE_DATE,
    });
  }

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
  await fs.writeFile(
    archivePath,
    await normalizedArchive.generateAsync({
      type: 'uint8array',
      compression: 'DEFLATE',
      compressionOptions: { level: 9 },
      platform: 'UNIX',
      streamFiles: false,
    })
  );
}

const presentation = await PresentationFile.importPptx(
  await FileBlob.load(starterPptxPath)
);
if (presentation.slides.items.length !== TARGET_SLIDE_COUNT) {
  throw new Error(
    `Expected ${TARGET_SLIDE_COUNT} starter slides, found ${presentation.slides.items.length}.`
  );
}

const before = await presentation.inspect({
  kind: 'textbox',
  maxChars: 200_000,
});
const records = before.ndjson
  .split(/\r?\n/)
  .filter(Boolean)
  .map((line) => JSON.parse(line));
const textboxesBySlide = new Map();
for (const record of records) {
  if (record.kind !== 'textbox' || !Number.isInteger(record.slide)) continue;
  if (!textboxesBySlide.has(record.slide))
    textboxesBySlide.set(record.slide, new Map());
  textboxesBySlide.get(record.slide).set(record.name, record.id);
}

for (let slideNumber = 3; slideNumber <= TARGET_SLIDE_COUNT; slideNumber += 1) {
  const targets = textboxesBySlide.get(slideNumber);
  if (!targets)
    throw new Error(`Missing inspected text targets for slide ${slideNumber}.`);

  const pageNumber = presentation.resolve(targets.get('fixture-page-number'));
  const title = presentation.resolve(targets.get('fixture-evidence-title'));
  const body = presentation.resolve(targets.get('fixture-evidence-body'));
  pageNumber.text.replace('2', String(slideNumber));
  title.text.replace(
    'Table fidelity remains readable at presentation scale',
    `Performance navigation target ${String(slideNumber).padStart(3, '0')}`
  );
  body.text.replace(
    'Search marker: NFV-SLIDE-TABLE\nValues, punctuation, and Unicode must remain inert and legible: café — 中文.',
    `Search marker: NFV-PERF-SLIDE-${String(slideNumber).padStart(3, '0')}\nDeterministic offline benchmark target ${String(slideNumber).padStart(3, '0')} of 100; source bytes remain unchanged.`
  );
}

await fs.mkdir(path.dirname(outputPath), { recursive: true });
await fs.mkdir(renderDirectory, { recursive: true });
await fs.mkdir(layoutDirectory, { recursive: true });

for (const [index, slide] of presentation.slides.items.entries()) {
  const stem = `slide-${String(index + 1).padStart(3, '0')}`;
  await writeBlob(
    path.join(renderDirectory, `${stem}.png`),
    await presentation.export({ slide, format: 'png', scale: 1 })
  );
  await fs.writeFile(
    path.join(layoutDirectory, `${stem}.layout.json`),
    await (await slide.export({ format: 'layout' })).text()
  );
}
await writeBlob(
  montagePath,
  await presentation.export({ format: 'webp', montage: true, scale: 1 })
);

const after = await presentation.inspect({
  kind: 'slide,textbox,table,layout',
  search: 'NFV-PERF-SLIDE-100',
  maxChars: 8_000,
});
console.log(after.ndjson);

const exported = await PresentationFile.exportPptx(presentation);
await exported.save(outputPath);
await canonicalizeOoxmlArchive(outputPath);
console.log(
  JSON.stringify({ outputPath, slideCount: presentation.slides.items.length })
);
