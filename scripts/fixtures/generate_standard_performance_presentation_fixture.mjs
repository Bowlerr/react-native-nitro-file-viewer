#!/usr/bin/env node

import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { Presentation, PresentationFile } from '@oai/artifact-tool';
import JSZip from 'jszip';

const TARGET_SLIDE_COUNT = 100;
const FIXED_ARCHIVE_DATE = new Date('2020-01-01T00:00:00.000Z');

const [outputPath, renderDirectory, layoutDirectory, montagePath] =
  process.argv.slice(2);

if (!outputPath || !renderDirectory || !layoutDirectory || !montagePath) {
  throw new Error(
    'Usage: generate_standard_performance_presentation_fixture.mjs <output.pptx> <render-dir> <layout-dir> <montage.webp>'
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

function deterministicGuid(seed) {
  const hex = createHash('sha256').update(seed).digest('hex').slice(0, 32);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `5${hex.slice(13, 16)}`,
    `a${hex.slice(17, 20)}`,
    hex.slice(20),
  ]
    .join('-')
    .toUpperCase();
}

function deterministicUnsignedInteger(seed) {
  const value = createHash('sha256').update(seed).digest().readUInt32BE(0);
  return String(value || 1);
}

async function canonicalizeArchive(archivePath) {
  const sourceArchive = await JSZip.loadAsync(await fs.readFile(archivePath));
  const coreProperties = sourceArchive.file('docProps/core.xml');
  if (coreProperties) {
    sourceArchive.file(
      'docProps/core.xml',
      (await coreProperties.async('string')).replace(
        /(<dcterms:(?:created|modified)\b[^>]*>)[^<]*(<\/dcterms:(?:created|modified)>)/gu,
        '$12020-01-01T00:00:00.0000000Z$2'
      ),
      { date: FIXED_ARCHIVE_DATE }
    );
  }

  for (const relationshipPath of Object.keys(sourceArchive.files)
    .filter((name) => name.endsWith('.rels'))
    .sort()) {
    const relationshipFile = sourceArchive.file(relationshipPath);
    if (!relationshipFile) continue;

    let relationshipXml = await relationshipFile.async('string');
    const relationships = [
      ...relationshipXml.matchAll(/<Relationship\b[^>]*\/>/gu),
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

  for (const xmlPath of Object.keys(sourceArchive.files)
    .filter((name) => name.endsWith('.xml'))
    .sort()) {
    const xmlFile = sourceArchive.file(xmlPath);
    if (!xmlFile) continue;

    let creationIndex = 0;
    let slideCreationIndex = 0;
    const normalizedXml = (await xmlFile.async('string'))
      .replace(
        /(<a16:creationId\b[^>]*\bid=")\{[0-9A-F-]+\}("[^>]*\/>)/giu,
        (_match, prefix, suffix) => {
          creationIndex += 1;
          return `${prefix}{${deterministicGuid(
            `${xmlPath}:shape:${creationIndex}`
          )}}${suffix}`;
        }
      )
      .replace(
        /(<p14:creationId\b[^>]*\bval=")\d+("[^>]*\/>)/giu,
        (_match, prefix, suffix) => {
          slideCreationIndex += 1;
          return `${prefix}${deterministicUnsignedInteger(
            `${xmlPath}:slide:${slideCreationIndex}`
          )}${suffix}`;
        }
      );
    sourceArchive.file(xmlPath, normalizedXml, { date: FIXED_ARCHIVE_DATE });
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

function addTextBox(slide, name, text, position, style) {
  const box = slide.shapes.add({
    geometry: 'textbox',
    name,
    position,
    fill: 'none',
    line: { style: 'solid', fill: 'none', width: 0 },
  });
  box.text = text;
  box.text.style = style;
}

await fs.mkdir(path.dirname(outputPath), { recursive: true });
await fs.mkdir(renderDirectory, { recursive: true });
await fs.mkdir(layoutDirectory, { recursive: true });
await fs.mkdir(path.dirname(montagePath), { recursive: true });

const presentation = Presentation.create({
  slideSize: { width: 1280, height: 720 },
});

for (let slideNumber = 1; slideNumber <= TARGET_SLIDE_COUNT; slideNumber += 1) {
  const slide = presentation.slides.add();
  slide.background.fill = slideNumber % 2 === 0 ? '#F8FAFC' : '#FFFFFF';
  addTextBox(
    slide,
    'fixture-section',
    'NITRO FILE VIEWER · OFFLINE PRESENTATION BENCHMARK',
    { left: 80, top: 64, width: 900, height: 40 },
    { fontSize: 18, bold: true, color: '#2563EB' }
  );
  addTextBox(
    slide,
    'fixture-title',
    slideNumber === 1
      ? 'A representative 100-slide local deck'
      : `Performance navigation target ${String(slideNumber).padStart(3, '0')}`,
    { left: 80, top: 170, width: 1050, height: 110 },
    {
      fontSize: slideNumber === 1 ? 54 : 42,
      bold: true,
      color: '#0F172A',
    }
  );
  addTextBox(
    slide,
    'fixture-body',
    [
      `Search marker: NFV-STANDARD-SLIDE-${String(slideNumber).padStart(3, '0')}`,
      `Deterministic offline benchmark target ${slideNumber} of ${TARGET_SLIDE_COUNT}.`,
      'Editable text and Unicode remain inert and readable: café — 中文.',
    ].join('\n'),
    { left: 80, top: 320, width: 980, height: 180 },
    { fontSize: 24, color: '#334155' }
  );
  addTextBox(
    slide,
    'fixture-page-number',
    String(slideNumber).padStart(3, '0'),
    { left: 1110, top: 620, width: 90, height: 42 },
    { fontSize: 22, bold: true, color: '#64748B', alignment: 'right' }
  );
}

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

const inspection = await presentation.inspect({
  kind: 'slide,textbox,shape,layout',
  search: 'NFV-STANDARD-SLIDE-100',
  maxChars: 8_000,
});

await (await PresentationFile.exportPptx(presentation)).save(outputPath);
await canonicalizeArchive(outputPath);

console.log(
  JSON.stringify({
    outputPath,
    slideCount: presentation.slides.items.length,
    searchMarkerFound: inspection.ndjson.includes('NFV-STANDARD-SLIDE-100'),
  })
);
