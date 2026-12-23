import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { buildBundle } from '../scripts/repository/maven/prepare-unsigned-libreoffice-central-bundle.mjs';
import {
  createDeterministicZip,
  readZipEntries,
} from '../scripts/repository/maven/prepare-unsigned-pdfium-central-bundle.mjs';
import {
  addPdfiumNotices,
  prepareRegistryBundles,
  registryClassifiers,
  registryManifest,
  verifyPreparedRegistryBundle,
} from '../scripts/repository/maven/prepare-unsigned-registry-central-bundles.mjs';
import { signPreparedCentralBundle } from '../scripts/repository/maven/sign-prepared-central-bundle.mjs';

function temporary(t) {
  const root = mkdtempSync(join(tmpdir(), 'nfv-registry-maven-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  return root;
}

test('registry packets pin both native coordinates independently of the old combined Maven root', () => {
  const { manifest: office, manifestSha256 } = registryManifest('libreoffice');
  const { manifest: pdf } = registryManifest('pdfium');
  assert.equal(office.coordinate.version, '1.0.1');
  assert.equal(pdf.coordinate.version, '1.0.0-rc.1');
  const officePins = readFileSync(
    new URL(
      '../third_party/libreoffice/runtime-artifacts.env',
      import.meta.url
    ),
    'utf8'
  );
  const pdfPins = readFileSync(
    new URL('../third_party/pdfium-android/revision.env', import.meta.url),
    'utf8'
  );
  assert(
    officePins.includes(
      'ANDROID_AAR_SHA256=' + office.maven.primaryArtifacts[0].sha256
    )
  );
  assert(
    pdfPins.includes('ARTIFACT_SHA256=' + pdf.maven.primaryArtifacts[0].sha256)
  );
  const oldPdf = JSON.parse(
    readFileSync(
      new URL(
        '../scripts/repository/maven/pdfium-1.0.0-rc.1-exact-current.json',
        import.meta.url
      )
    )
  );
  assert.deepEqual(pdf.maven.primaryArtifacts, oldPdf.maven.primaryArtifacts);
  assert.deepEqual(office.legalReview.handoff, oldPdf.legalReview.handoff);
  assert.deepEqual(office.candidate, pdf.candidate);
  for (const manifest of [office, pdf]) {
    assert.deepEqual(
      manifest.maven.classifiers.map((item) => item.name),
      ['sources', 'javadoc'].map(
        (type) => manifest.coordinate.stem + '-' + type + '.jar'
      )
    );
    assert.equal(manifest.frozenState.legalDecision, 'not-approved');
    assert.equal(manifest.frozenState.productionSigned, false);
    assert.equal(manifest.frozenState.publicationAuthorized, false);
    assert.match(manifest.output.bundleSha256, /^[a-f0-9]{64}$/u);
  }
  assert.throws(() => registryManifest('unknown'), /Unknown registry runtime/u);
  assert.throws(
    () =>
      verifyPreparedRegistryBundle({
        manifest: pdf,
        manifestSha256: '0'.repeat(64),
      }),
    /Registry manifest digest mismatch/u
  );
  pdf.maven.classifiers[0].bytes++;
  assert.throws(
    () => verifyPreparedRegistryBundle({ manifest: pdf, manifestSha256 }),
    /Runtime manifest mismatch/u
  );
});

test('source and Javadoc classifiers include four COKit headers, the source offer and native documentation', (t) => {
  const root = temporary(t);
  const { manifest } = registryManifest('libreoffice');
  const { stem, path } = manifest.coordinate;
  const input = new Map(
    manifest.libreOffice.sourceHeaders.map((name) => [name, Buffer.from(name)])
  );
  for (const file of [
    'LibreOffice-COPYING.txt',
    'LibreOffice-LICENSE.txt',
    'LibreOffice-NOTICE.txt',
    'SOURCE-AVAILABILITY.txt',
  ]) {
    input.set('assets/nitro-file-viewer/notices/' + file, Buffer.from(file));
  }
  const archive = join(root, stem + '.aar');
  writeFileSync(archive, createDeterministicZip(input));
  const jars = registryClassifiers(manifest, root);
  const sources = readZipEntries(jars.get(stem + '-sources.jar'));
  assert.equal(
    sources.get('COKit/COKitImportBudget.h').toString(),
    'prefab/modules/cokit/include/COKit/COKitImportBudget.h'
  );
  assert.equal(
    sources.get('META-INF/SOURCE-AVAILABILITY.txt').toString(),
    'SOURCE-AVAILABILITY.txt'
  );
  assert.equal(
    [...sources.keys()].filter((name) => name.startsWith('COKit/')).length,
    4
  );
  const docs = readZipEntries(jars.get(stem + '-javadoc.jar'));
  assert.match(docs.get('index.html').toString(), /COKit.*Java API/u);
  const primaries = new Map(
    manifest.maven.primaryArtifacts.map(({ name }) => [name, Buffer.from(name)])
  );
  const entries = readZipEntries(
    buildBundle(manifest, new Map([...primaries, ...jars])).buffer
  );
  assert.equal(entries.size, 35);
  for (const [name, bytes] of jars) {
    const base = path + '/' + name;
    assert.deepEqual(entries.get(base), bytes);
    for (const algo of ['md5', 'sha1', 'sha256', 'sha512']) {
      assert.equal(
        entries.get(base + '.' + algo).toString(),
        createHash(algo).update(bytes).digest('hex') + '\n'
      );
    }
  }
  input.delete('prefab/modules/cokit/include/COKit/COKitImportBudget.h');
  writeFileSync(archive, createDeterministicZip(input));
  assert.throws(
    () => registryClassifiers(manifest, root),
    /COKit headers inventory mismatch/u
  );
});

test('stale ledger and attempted output inside candidate are rejected before any preparation', (t) => {
  const root = temporary(t);
  const candidate = join(root, 'candidate');
  const upstreamRoot = join(root, 'upstream');
  const outputDirectory = join(root, 'unsigned');
  mkdirSync(candidate);
  mkdirSync(upstreamRoot);
  writeFileSync(join(candidate, 'SHA256SUMS'), 'stale ledger\n');
  assert.throws(
    () =>
      prepareRegistryBundles({
        candidate,
        upstreamRoot,
        outputDirectory: join(candidate, 'unsigned'),
      }),
    /outside input trees/u
  );
  const before = process.env.NFV_EXPECTED_NPM_SHA256;
  t.after(() => {
    if (before === undefined) delete process.env.NFV_EXPECTED_NPM_SHA256;
    else process.env.NFV_EXPECTED_NPM_SHA256 = before;
  });
  process.env.NFV_EXPECTED_NPM_SHA256 =
    registryManifest('libreoffice').manifest.candidate.npmSha256;
  assert.throws(
    () => prepareRegistryBundles({ candidate, upstreamRoot, outputDirectory }),
    /Candidate ledger mismatch/u
  );
  assert(!existsSync(outputDirectory));
});

test('registry signing reopens the pinned candidate even when the PDFium GAV is unchanged', (t) => {
  const root = temporary(t);
  const placeholder = join(root, 'placeholder.json');
  const content = Buffer.from('{}');
  writeFileSync(placeholder, content);
  const outputDirectory = join(root, 'signed');
  for (const kind of ['libreoffice', 'pdfium']) {
    const packet = registryManifest(kind);
    packet.manifestSha256 = '0'.repeat(64);
    assert.throws(
      () =>
        signPreparedCentralBundle({
          ...packet,
          preparedDirectory: root,
          authorizationPath: placeholder,
          expectedAuthorizationSha256: createHash('sha256')
            .update(content)
            .digest('hex'),
          legalApprovalPath: placeholder,
          releaseApprovalPath: placeholder,
          outputDirectory,
          signerFingerprint: 'A'.repeat(40),
          signPrimary() {
            assert.fail('No signing before validation');
          },
          signatureVerifier() {
            assert.fail('No verification before validation');
          },
        }),
      /Registry manifest digest mismatch/u
    );
  }
  assert(!existsSync(outputDirectory));
});

test('PDFium headers and wrapper resolve their distinct licence paths in the sources JAR', () => {
  const prefix = 'assets/nitro-file-viewer/pdfium/notices/';
  const wrapper = Buffer.from('MIT wrapper. See licenses/');
  const pdfium = Buffer.from('BSD-style PDFium terms');
  const inputs = new Map([
    [prefix + 'bblanchon-pdfium-binaries-MIT.txt', wrapper],
    [prefix + 'pdfium.txt', pdfium],
  ]);
  for (let i = 0; i < 16; i++)
    inputs.set(
      prefix + 'component-' + i + '.txt',
      Buffer.from('component ' + i)
    );
  const sources = new Map([
    ['include/fpdfview.h', Buffer.from('See LICENSE')],
    ['META-INF/LICENSE', wrapper],
  ]);
  addPdfiumNotices(sources, createDeterministicZip(inputs));
  const files = readZipEntries(createDeterministicZip(sources));
  assert.deepEqual(files.get('LICENSE'), pdfium);
  assert.deepEqual(files.get('META-INF/LICENSE'), wrapper);
  assert.equal(
    [...files.keys()].filter((name) => name.startsWith('licenses/')).length,
    17
  );
  for (const [name, bytes] of inputs) {
    if (bytes !== wrapper)
      assert.deepEqual(
        files.get('licenses/' + name.slice(prefix.length)),
        bytes
      );
  }
  inputs.delete(prefix + 'pdfium.txt');
  assert.throws(
    () => addPdfiumNotices(sources, createDeterministicZip(inputs)),
    /Incomplete PDFium notices/u
  );
  inputs.set(prefix + 'unrelated.txt', wrapper);
  assert.throws(
    () => addPdfiumNotices(sources, createDeterministicZip(inputs)),
    /Missing PDFium licence/u
  );
  inputs.set(prefix + 'bblanchon-pdfium-binaries-MIT.txt', pdfium);
  assert.throws(
    () => addPdfiumNotices(sources, createDeterministicZip(inputs)),
    /wrapper licence mismatch/u
  );
});
