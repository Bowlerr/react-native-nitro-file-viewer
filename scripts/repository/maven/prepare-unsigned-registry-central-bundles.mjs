#!/usr/bin/env node

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import {
  buildBundle,
  extractSourceHeaders,
  readPinnedFile,
  sha256Ledger,
  verifyPreparedLibreOfficeCentralBundle,
} from './prepare-unsigned-libreoffice-central-bundle.mjs';
import {
  createDeterministicZip,
  pinnedPdfiumSources,
  readZipEntries,
  verifyPreparedPdfiumCentralBundle,
} from './prepare-unsigned-pdfium-central-bundle.mjs';

const registry = new URL('./registry-1.0.1.json', import.meta.url);
const registrySha256 =
  'acbef4262363345cc92760bcdf20763dff3de203a3a28a4f71fe0b7fe69403d5';
const kinds = ['libreoffice', 'pdfium'];

function sha(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

// Both packets share a pinned input ledger. PDFium retains its original GAV,
// so selecting the split packet solely from the coordinate would be ambiguous.
export function registryManifest(kind) {
  assert(kinds.includes(kind), 'Unknown registry runtime');
  const bytes = readFileSync(registry);
  assert.equal(sha(bytes), registrySha256, 'Registry manifest digest mismatch');
  const { runtimes, ...shared } = JSON.parse(bytes);
  const manifest = { ...shared, ...runtimes[kind] };
  return { manifest, manifestSha256: registrySha256 };
}

// The PDFium headers refer to a root LICENSE. The distribution's own MIT
// notice refers to the separate licenses/ tree in the upstream archive.
export function addPdfiumNotices(sources, aar) {
  const prefix = 'assets/nitro-file-viewer/pdfium/notices/';
  const notices = new Map(
    [...readZipEntries(aar)]
      .filter(([path]) => path.startsWith(prefix))
      .map(([path, bytes]) => [path.slice(prefix.length), bytes])
  );
  const wrapper = 'bblanchon-pdfium-binaries-MIT.txt';
  assert.equal(notices.size, 18, 'Incomplete PDFium notices');
  assert(
    notices.get(wrapper)?.equals(sources.get('META-INF/LICENSE')),
    'PDFium wrapper licence mismatch'
  );
  notices.delete(wrapper);
  const licence = notices.get('pdfium.txt');
  assert(licence?.length, 'Missing PDFium licence');
  sources.set('LICENSE', licence);
  for (const [name, bytes] of notices) {
    sources.set('licenses/' + name, bytes);
  }
}

export function registryClassifiers(manifest, directory, upstreamRoot, aar) {
  const { stem, gav } = manifest.coordinate;
  const office = manifest.runtime === 'libreoffice';
  const archive = join(directory, stem + '.aar');
  const sources = office
    ? extractSourceHeaders(archive, manifest)
    : pinnedPdfiumSources(upstreamRoot);
  if (office) {
    for (const file of [
      'LibreOffice-COPYING.txt',
      'LibreOffice-LICENSE.txt',
      'LibreOffice-NOTICE.txt',
      'SOURCE-AVAILABILITY.txt',
    ]) {
      sources.set(
        'META-INF/' + file,
        execFileSync('unzip', [
          '-p',
          archive,
          'assets/nitro-file-viewer/notices/' + file,
        ])
      );
    }
  } else {
    addPdfiumNotices(sources, aar);
  }
  const summary = office
    ? 'This AAR exports the native COKit interface through Prefab. The sources JAR includes COKit headers and META-INF/SOURCE-AVAILABILITY.txt with instructions for obtaining the engine source.'
    : 'This AAR provides the native PDFium C interface. The sources JAR contains the headers in include/ and their PDFium terms in LICENSE. META-INF/LICENSE contains the distribution wrapper’s MIT licence. The licenses/ directory contains the upstream third-party notices. See the pinned source at https://pdfium.googlesource.com/pdfium/+/' +
      manifest.pdfium.sourceRevision;
  sources.set('README.md', Buffer.from('# ' + gav + '\n\n' + summary + '\n'));
  const documentation = Buffer.from(
    '<!doctype html>\n<html lang="en"><meta charset="utf-8"><title>' +
      gav +
      '</title><h1>' +
      gav +
      '</h1><p>' +
      summary +
      '</p><p>This native runtime does not expose a Java API.</p></html>\n'
  );
  return new Map([
    [stem + '-sources.jar', createDeterministicZip(sources)],
    [
      stem + '-javadoc.jar',
      createDeterministicZip(new Map([['index.html', documentation]])),
    ],
  ]);
}

function receipt(manifest, manifestSha256, bytes) {
  return {
    schemaVersion: 1,
    status: 'UNSIGNED_NON_PUBLISHABLE',
    coordinate: manifest.coordinate.gav,
    exactManifest: { id: manifest.manifestId, sha256: manifestSha256 },
    candidate: manifest.candidate,
    bundle: {
      bytes,
      entries: manifest.output.bundleEntryCount,
      name: manifest.output.bundleName,
      sha256: manifest.output.bundleSha256,
    },
    signing: { performed: false, identity: null, signatureEntries: 0 },
    operations: { network: false, upload: false, publication: false },
    gates: manifest.frozenState,
  };
}

export function verifyPreparedRegistryBundle({
  manifest,
  manifestSha256,
  outputDirectory,
}) {
  const pinned = registryManifest(manifest.runtime);
  assert.equal(
    manifestSha256,
    pinned.manifestSha256,
    'Registry manifest digest mismatch'
  );
  assert.deepEqual(manifest, pinned.manifest, 'Runtime manifest mismatch');
  const verify =
    manifest.runtime === 'libreoffice'
      ? verifyPreparedLibreOfficeCentralBundle
      : verifyPreparedPdfiumCentralBundle;
  const verified = verify({ manifest, manifestSha256, outputDirectory });
  assert.equal(
    verified.bundleSha256,
    manifest.output.bundleSha256,
    'Unpinned registry bundle'
  );
  assert.deepEqual(
    JSON.parse(readFileSync(join(outputDirectory, 'preparation-receipt.json'))),
    receipt(manifest, manifestSha256, verified.bundleBytes),
    'Registry receipt mismatch'
  );
  return verified;
}

function ledger(files) {
  return sha256Ledger(
    [...files].map(([path, bytes]) => ({ path, sha256: sha(bytes) }))
  );
}

function preparePacket(
  { manifest, manifestSha256 },
  candidate,
  upstreamRoot,
  directory
) {
  const root = join(candidate, 'maven', manifest.coordinate.path);
  const primaries = new Map(
    manifest.maven.primaryArtifacts.map((record) => [
      record.name,
      readPinnedFile(join(root, record.name), record, record.name),
    ])
  );
  for (const [name, bytes] of registryClassifiers(
    manifest,
    root,
    upstreamRoot,
    primaries.get(manifest.coordinate.stem + '.aar')
  )) {
    primaries.set(name, bytes);
  }
  const { buffer, entries } = buildBundle(manifest, primaries);
  const { bundleName, bundleSha256 } = manifest.output;
  assert.equal(sha(buffer), bundleSha256, 'Unpinned registry bundle');
  const record = receipt(manifest, manifestSha256, buffer.length);
  const outputs = new Map([
    [bundleName, buffer],
    [bundleName + '.sha256', Buffer.from(bundleSha256 + '\n')],
    ['bundle-entries.sha256', ledger(entries)],
    [
      'preparation-receipt.json',
      Buffer.from(JSON.stringify(record, null, 2) + '\n'),
    ],
  ]);
  outputs.set('SHA256SUMS', ledger(outputs));
  mkdirSync(directory, { mode: 0o700 });
  for (const [name, bytes] of outputs) {
    writeFileSync(join(directory, name), bytes, { flag: 'wx', mode: 0o600 });
  }
}

function verifyPair(outputDirectory) {
  assert(
    isAbsolute(outputDirectory) && lstatSync(outputDirectory).isDirectory(),
    'Expected an absolute non-symlink directory'
  );
  assert.deepEqual(
    readdirSync(outputDirectory).sort(),
    kinds,
    'Unexpected packet directories'
  );
  return kinds.map((kind) => ({
    runtime: kind,
    ...verifyPreparedRegistryBundle({
      ...registryManifest(kind),
      outputDirectory: join(outputDirectory, kind),
    }),
  }));
}

export function prepareRegistryBundles({
  candidate,
  upstreamRoot,
  outputDirectory,
}) {
  for (const path of [candidate, upstreamRoot, outputDirectory]) {
    assert(isAbsolute(path), 'Expected an absolute path');
  }
  assert(!existsSync(outputDirectory), 'Output already exists');
  for (const input of [candidate, upstreamRoot]) {
    const rel = relative(input, outputDirectory);
    assert(rel.startsWith('..' + sep), 'Keep output outside input trees');
  }
  const { manifest } = registryManifest('libreoffice');
  assert.equal(
    process.env.NFV_EXPECTED_NPM_SHA256,
    manifest.candidate.npmSha256,
    'Supply the independently verified npm digest'
  );
  assert.equal(
    sha(readFileSync(join(candidate, 'SHA256SUMS'))),
    manifest.candidate.ledgerSha256,
    'Candidate ledger mismatch'
  );
  const verifier = fileURLToPath(
    new URL('../../verify-registry-runtimes.py', import.meta.url)
  );
  execFileSync('python3', ['-B', verifier, candidate]);
  const parent = dirname(outputDirectory);
  mkdirSync(parent, { recursive: true });
  const temporary = mkdtempSync(
    join(parent, '.' + basename(outputDirectory) + '.prepare.')
  );
  let pending = true;
  try {
    for (const kind of kinds) {
      preparePacket(
        registryManifest(kind),
        candidate,
        upstreamRoot,
        join(temporary, kind)
      );
    }
    const result = verifyPair(temporary);
    assert(!existsSync(outputDirectory), 'Output appeared during preparation');
    renameSync(temporary, outputDirectory);
    pending = false;
    return result;
  } finally {
    if (pending) rmSync(temporary, { recursive: true, force: true });
  }
}

function main() {
  for (const name of [
    'CENTRAL_AUTH',
    'NFV_MAVEN_GPG_KEY_ID',
    'NFV_MAVEN_GPG_KEY_FINGERPRINT',
    'NFV_MAVEN_SIGNING_AUTHORIZATION_SHA256',
  ]) {
    assert(
      !process.env[name],
      'Unset signing and upload settings for unsigned preparation'
    );
  }
  const { values } = parseArgs({
    options: {
      'candidate': { type: 'string' },
      'upstream-root': { type: 'string' },
      'output': { type: 'string' },
      'verify-existing': { type: 'string' },
    },
  });
  if (values['verify-existing']) {
    assert.equal(
      process.argv.length,
      4,
      'Verification accepts only --verify-existing DIRECTORY'
    );
    return verifyPair(values['verify-existing']);
  }
  assert.equal(
    process.argv.length,
    8,
    'Expected --candidate DIRECTORY --upstream-root DIRECTORY --output DIRECTORY'
  );
  return prepareRegistryBundles({
    candidate: values.candidate,
    upstreamRoot: values['upstream-root'],
    outputDirectory: values.output,
  });
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  console.log(
    JSON.stringify(
      { status: 'UNSIGNED_NON_PUBLISHABLE', bundles: main() },
      null,
      2
    )
  );
}
