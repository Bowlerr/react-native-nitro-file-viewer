#!/usr/bin/env node

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectDirectory = resolve(
  fileURLToPath(new URL('../..', import.meta.url))
);
const outputDirectory = process.argv[2] ? resolve(process.argv[2]) : null;
const outputManifest = process.argv[3] ? resolve(process.argv[3]) : null;
if (!outputDirectory || !outputManifest) {
  throw new Error(
    'usage: build-detector-fuzz-corpus.mjs <output-directory> <output-manifest>'
  );
}
mkdirSync(outputDirectory, { recursive: true });

const selectors = new Map([
  ['pdf', 0],
  ['doc', 1],
  ['docx', 2],
  ['rtf', 3],
  ['odt', 4],
  ['txt', 5],
  ['md', 6],
  ['markdown', 6],
  ['xls', 7],
  ['xlsx', 8],
  ['ods', 9],
  ['csv', 10],
  ['tsv', 11],
  ['ppt', 12],
  ['pptx', 13],
  ['pps', 14],
  ['ppsx', 15],
  ['odp', 16],
]);

const manifest = JSON.parse(
  readFileSync(join(projectDirectory, 'fixtures/office/manifest.json'), 'utf8')
);
if (manifest.schemaVersion !== 1 || !Array.isArray(manifest.files)) {
  throw new Error('unsupported fixture manifest');
}
const manifestPaths = manifest.files.map(({ file }) => file);
for (const fixtureName of manifestPaths) {
  if (
    typeof fixtureName !== 'string' ||
    fixtureName.length === 0 ||
    fixtureName.startsWith('/') ||
    fixtureName.includes('\\') ||
    fixtureName
      .split('/')
      .some((part) => !part || part === '.' || part === '..')
  ) {
    throw new Error(`unsafe fixture manifest path: ${String(fixtureName)}`);
  }
}
if (
  new Set(manifestPaths).size !== manifestPaths.length ||
  JSON.stringify(manifestPaths) !==
    JSON.stringify(
      [...manifestPaths].sort((left, right) =>
        Buffer.compare(Buffer.from(left, 'utf8'), Buffer.from(right, 'utf8'))
      )
    )
) {
  throw new Error('fixture manifest paths must be unique and bytewise sorted');
}

const records = [];
for (const entry of manifest.files) {
  const fixtureName = entry.file;
  const extension = extname(fixtureName).slice(1).toLowerCase();
  const selector = selectors.get(extension);
  if (selector === undefined) throw new Error(`no selector for ${fixtureName}`);
  const payload = readFileSync(
    join(projectDirectory, 'fixtures/office', fixtureName)
  );
  const payloadDigest = createHash('sha256').update(payload).digest('hex');
  if (payload.length !== entry.bytes || payloadDigest !== entry.sha256) {
    throw new Error(`fixture manifest mismatch for ${fixtureName}`);
  }
  for (const fileBacked of [0, 1]) {
    const input = Buffer.concat([
      Buffer.from([selector, 0, fileBacked]),
      payload,
    ]);
    const digest = createHash('sha256')
      .update(input)
      .digest('hex')
      .slice(0, 16);
    const stem = basename(fixtureName).replaceAll(/[^a-zA-Z0-9.-]/g, '_');
    const seedName = `${stem}-${fileBacked}-${digest}`;
    writeFileSync(join(outputDirectory, seedName), input, { flag: 'wx' });
    records.push({
      path: seedName,
      bytes: input.length,
      sha256: createHash('sha256').update(input).digest('hex'),
      source: {
        repositoryPath: relative(
          projectDirectory,
          join(projectDirectory, 'fixtures', 'office', fixtureName)
        )
          .split(sep)
          .join('/'),
        bytes: payload.length,
        sha256: payloadDigest,
      },
      transformation: {
        kind: 'android-detector-envelope-v1',
        selector,
        encodingSelector: 0,
        fileBacked,
      },
    });
  }
}

records.sort((left, right) =>
  Buffer.compare(
    Buffer.from(left.path, 'utf8'),
    Buffer.from(right.path, 'utf8')
  )
);
writeFileSync(
  outputManifest,
  `${JSON.stringify(
    {
      schemaVersion: 2,
      runner: 'android-detector',
      ordering: 'utf8-bytewise-path',
      files: records,
    },
    null,
    2
  )}\n`,
  { encoding: 'utf8', flag: 'wx', mode: 0o600 }
);
process.stdout.write(
  `Prepared ${records.length} Android detector fuzz seeds.\n`
);
