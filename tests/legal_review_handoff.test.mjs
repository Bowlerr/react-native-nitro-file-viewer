import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  createLegalReviewHandoff,
  readExactReleaseArtifact,
} from '../scripts/create-legal-review-handoff.mjs';

const HASH = 'a'.repeat(64);

function input(name, document) {
  const bytes = Buffer.from(`${JSON.stringify(document)}\n`);
  return { bytes, document, name };
}

function textInput(name, contents) {
  return { bytes: Buffer.from(contents), name };
}

function artifact(path, digest = HASH) {
  return {
    path,
    name: path.split('/').at(-1),
    bytes: 16,
    sha256: digest,
  };
}

function inventory() {
  return {
    schemaVersion: 1,
    generatedAt: '2026-08-20T00:00:00.000Z',
    status: 'engineering inventory; legal review required',
    legalApproval: false,
    licenseConclusionsAssignedByTool: false,
    summary: {
      platformCount: 2,
      uniqueDistributedSourceCount: 2,
      uniqueSourcesWithDeclaredLicense: 1,
      uniqueSourcesMissingLicenseExpression: 1,
      uniqueSourcesMissingImmutableProvenance: 1,
    },
    platforms: [{ platform: 'android-arm64-v8a' }, { platform: 'ios-arm64' }],
    uniqueSources: [
      {
        name: 'library',
        version: '1.0.0',
        sourceSha256: 'b'.repeat(64),
        sourceArchives: ['library.tar.xz'],
        sourceVcsReferences: [],
        sourceIdentityStatuses: ['archive-sha256'],
        platforms: ['android-arm64-v8a', 'ios-arm64'],
        licenseExpressions: ['MIT'],
        reviewStatus: 'declared-license-requires-review',
      },
      {
        name: 'android-ndk',
        version: '29.0.14206865',
        sourceArchives: [],
        sourceVcsReferences: [],
        sourceIdentityStatuses: ['name-version-only'],
        platforms: ['android-arm64-v8a'],
        licenseExpressions: [],
        reviewStatus: 'missing-license-expression',
      },
    ],
  };
}

function ndkProvenance() {
  return {
    schemaVersion: 1,
    status: 'official package metadata bound; SHA-256 capture required',
    releaseReady: false,
    ndk: {
      revision: '29.0.14206865',
      observedSha256: null,
    },
    verification: {
      dockerfileDefaultsMatchOfficialMetadata: true,
      archiveBytesObserved: false,
      archiveSha256Observed: false,
    },
    unresolved: ['capture SHA-256'],
  };
}

function pdfiumProvenance() {
  return {
    schemaVersion: 1,
    coordinate:
      'io.github.chrisbowler:nitro-file-viewer-pdfium-runtime:1.0.0-rc.1',
    aarSha256: 'd'.repeat(64),
    pdfiumVersion: '154.0.8021.0',
    sourceRepository: 'https://pdfium.googlesource.com/pdfium',
    sourceRevision: '1'.repeat(40),
    binaryRepository: 'https://github.com/bblanchon/pdfium-binaries',
    binaryReleaseTag: 'chromium/8021',
    binaryRevision: '2'.repeat(40),
    upstreamArchives: {
      'arm64-v8a': '3'.repeat(64),
      'armeabi-v7a': '4'.repeat(64),
      'x86': '5'.repeat(64),
      'x86_64': '6'.repeat(64),
    },
    nativeLibraries: {
      'arm64-v8a': '7'.repeat(64),
      'armeabi-v7a': '8'.repeat(64),
      'x86': '9'.repeat(64),
      'x86_64': '0'.repeat(64),
    },
  };
}

function pdfiumSbom() {
  const provenance = pdfiumProvenance();
  return {
    bomFormat: 'CycloneDX',
    specVersion: '1.6',
    metadata: {
      component: {
        type: 'library',
        name: 'nitro-file-viewer-pdfium-runtime',
        version: '1.0.0-rc.1',
        hashes: [{ alg: 'SHA-256', content: provenance.aarSha256 }],
      },
    },
    components: [
      {
        type: 'library',
        name: 'pdfium',
        version: provenance.pdfiumVersion,
        hashes: [
          {
            alg: 'SHA-256',
            content: provenance.nativeLibraries['arm64-v8a'],
          },
        ],
        licenses: [{ expression: 'MIT AND BSD-3-Clause AND Apache-2.0' }],
        externalReferences: [
          {
            type: 'vcs',
            url: `${provenance.sourceRepository}#${provenance.sourceRevision}`,
          },
        ],
      },
      ...['armeabi-v7a', 'x86', 'x86_64'].map((abi) => ({
        type: 'file',
        name: `libpdfium.so (${abi})`,
        hashes: [{ alg: 'SHA-256', content: provenance.nativeLibraries[abi] }],
      })),
    ],
  };
}

function legalReviewInput() {
  const bytes = Buffer.from(
    'Status: **release hold — legal sign-off has not been obtained**\n' +
      'Do not fill this section speculatively.\n' +
      '| Decision                                  | **Not approved** |\n'
  );
  return { bytes, name: 'LEGAL_REVIEW.md' };
}

function correspondingSourceLedgerInput() {
  return textInput(
    'checksums.sha256',
    `${'c'.repeat(64)}  build-support.zip\n` +
      `${'b'.repeat(64)}  source.tar.gz\n`
  );
}

function create(overrides = {}) {
  const sourceLedgerInput = Object.hasOwn(
    overrides,
    'correspondingSourceLedgerInput'
  )
    ? overrides.correspondingSourceLedgerInput
    : correspondingSourceLedgerInput();
  const sourceLedgerSha256 = createHash('sha256')
    .update(sourceLedgerInput.bytes)
    .digest('hex');
  return createLegalReviewHandoff({
    androidAarArtifact: Object.hasOwn(overrides, 'androidAarArtifact')
      ? overrides.androidAarArtifact
      : artifact('.artifacts/runtime.aar'),
    buildSupportArtifact: Object.hasOwn(overrides, 'buildSupportArtifact')
      ? overrides.buildSupportArtifact
      : artifact('.artifacts/build-support.zip', 'c'.repeat(64)),
    correspondingSourceArtifact: Object.hasOwn(
      overrides,
      'correspondingSourceArtifact'
    )
      ? overrides.correspondingSourceArtifact
      : artifact('.artifacts/source.tar.gz', 'b'.repeat(64)),
    correspondingSourceLedgerArtifact: Object.hasOwn(
      overrides,
      'correspondingSourceLedgerArtifact'
    )
      ? overrides.correspondingSourceLedgerArtifact
      : {
          path: '.artifacts/checksums.sha256',
          name: 'checksums.sha256',
          bytes: sourceLedgerInput.bytes.length,
          sha256: sourceLedgerSha256,
        },
    correspondingSourceLedgerInput: sourceLedgerInput,
    inventoryInput: input(
      'inventory.json',
      Object.hasOwn(overrides, 'inventory') ? overrides.inventory : inventory()
    ),
    iosArchiveArtifact: Object.hasOwn(overrides, 'iosArchiveArtifact')
      ? overrides.iosArchiveArtifact
      : artifact('.artifacts/runtime.zip', 'c'.repeat(64)),
    legalReviewInput: Object.hasOwn(overrides, 'legalReviewInput')
      ? overrides.legalReviewInput
      : legalReviewInput(),
    ndkProvenanceInput: input(
      'ndk.json',
      Object.hasOwn(overrides, 'ndk') ? overrides.ndk : ndkProvenance()
    ),
    pdfiumAarArtifact: Object.hasOwn(overrides, 'pdfiumAarArtifact')
      ? overrides.pdfiumAarArtifact
      : artifact('.artifacts/pdfium-runtime.aar', 'd'.repeat(64)),
    pdfiumProvenanceInput: input(
      'pdfium-provenance.json',
      Object.hasOwn(overrides, 'pdfiumProvenance')
        ? overrides.pdfiumProvenance
        : pdfiumProvenance()
    ),
    pdfiumSbomArtifact: Object.hasOwn(overrides, 'pdfiumSbomArtifact')
      ? overrides.pdfiumSbomArtifact
      : artifact('.artifacts/pdfium-sbom.cdx.json', 'e'.repeat(64)),
    pdfiumSbomInput: input(
      'pdfium-sbom.cdx.json',
      Object.hasOwn(overrides, 'pdfiumSbom')
        ? overrides.pdfiumSbom
        : pdfiumSbom()
    ),
    timestamp: '2026-08-20T00:00:00.000Z',
  });
}

test('legal handoff binds evidence and leaves all decisions unapproved', () => {
  const handoff = create();
  assert.equal(handoff.schemaVersion, 3);
  assert.equal(handoff.legalApproval, false);
  assert.equal(handoff.publicationAuthorized, false);
  assert.equal(handoff.signOff.decision, 'not-approved');
  assert.equal(handoff.evidenceSummary.componentReviewCount, 2);
  assert.equal(handoff.evidenceSummary.completedComponentReviewCount, 0);
  assert.equal(handoff.evidenceSummary.pendingComponentReviewCount, 2);
  assert.equal(handoff.evidenceSummary.ndkArchiveSha256Captured, false);
  assert.equal(handoff.evidenceSummary.additionalRuntimeReviewCount, 1);
  assert.equal(handoff.evidenceSummary.pendingAdditionalRuntimeReviewCount, 1);
  assert.equal(
    handoff.gateReviews.every((gate) => gate.decision === null),
    true
  );
  assert.equal(
    handoff.componentReviews.every(
      (component) =>
        component.qualifiedReview.concludedLicenseExpression === null &&
        component.qualifiedReview.redistributionPermitted === null &&
        component.qualifiedReview.reviewer === null
    ),
    true
  );
  assert.match(
    handoff.evidenceBindings.legalReviewInventory.sha256,
    /^[a-f0-9]{64}$/u
  );
  assert.deepEqual(handoff.evidenceBindings.releaseArtifacts.androidAar, {
    path: '.artifacts/runtime.aar',
    name: 'runtime.aar',
    bytes: 16,
    sha256: HASH,
  });
  assert.equal(
    handoff.evidenceBindings.releaseArtifacts.pdfiumAndroidAar.sha256,
    'd'.repeat(64)
  );
  assert.equal(handoff.additionalRuntimeReviews.length, 1);
  assert.equal(handoff.additionalRuntimeReviews[0].name, 'pdfium');
  assert.equal(
    handoff.additionalRuntimeReviews[0].qualifiedReview.redistributionPermitted,
    null
  );
  assert.equal(handoff.signOff.approvedPdfiumAndroidAarSha256, null);
  assert.equal(handoff.signOff.approvedCorrespondingSourceLedgerSha256, null);
  assert.equal(
    handoff.signOff.approvedCorrespondingSourceBuildSupportSha256,
    null
  );
});

test('legal handoff rejects pre-approved or self-concluding inventory', () => {
  const approved = inventory();
  approved.legalApproval = true;
  assert.throws(() => create({ inventory: approved }), /non-approving/u);

  const selfConcluding = inventory();
  selfConcluding.licenseConclusionsAssignedByTool = true;
  assert.throws(() => create({ inventory: selfConcluding }), /non-approving/u);

  const wrongCount = inventory();
  wrongCount.summary.uniqueDistributedSourceCount = 3;
  assert.throws(() => create({ inventory: wrongCount }), /summary/u);

  const wrongLegalCount = inventory();
  wrongLegalCount.summary.uniqueSourcesWithDeclaredLicense = 2;
  assert.throws(() => create({ inventory: wrongLegalCount }), /legal summary/u);
});

test('legal handoff rejects mismatched NDK or weakened release hold', () => {
  const wrongNdk = ndkProvenance();
  wrongNdk.ndk.revision = '28.0.0';
  assert.throws(() => create({ ndk: wrongNdk }), /does not match/u);

  const readyNdk = ndkProvenance();
  readyNdk.releaseReady = true;
  assert.throws(() => create({ ndk: readyNdk }), /held Android NDK/u);

  const inconsistentNdk = ndkProvenance();
  inconsistentNdk.verification.archiveSha256Observed = true;
  assert.throws(
    () => create({ ndk: inconsistentNdk }),
    /inconsistent capture evidence/u
  );

  assert.throws(
    () =>
      create({
        legalReviewInput: {
          bytes: Buffer.from('| Decision | **Approved** |\n'),
          name: 'LEGAL_REVIEW.md',
        },
      }),
    /does not retain the required legal release hold/u
  );
});

test('legal handoff rejects incomplete or mismatched Pdfium evidence', () => {
  const wrongAar = pdfiumProvenance();
  wrongAar.aarSha256 = 'f'.repeat(64);
  assert.throws(
    () => create({ pdfiumProvenance: wrongAar }),
    /does not bind the exact Pdfium Android AAR/u
  );

  const incompleteAbis = pdfiumProvenance();
  delete incompleteAbis.nativeLibraries.x86;
  assert.throws(
    () => create({ pdfiumProvenance: incompleteAbis }),
    /must cover all four Android ABIs/u
  );

  const wrongSource = pdfiumSbom();
  wrongSource.components[0].externalReferences[0].url =
    'https://example.invalid/source#' + '3'.repeat(40);
  assert.throws(
    () => create({ pdfiumSbom: wrongSource }),
    /does not bind the Pdfium source revision/u
  );
});

test('legal handoff requires the source ledger to bind the archive and build support', () => {
  const incompleteLedger = textInput(
    'checksums.sha256',
    `${'b'.repeat(64)}  source.tar.gz\n`
  );
  assert.throws(
    () =>
      create({
        correspondingSourceLedgerInput: incompleteLedger,
        correspondingSourceLedgerArtifact: {
          path: '.artifacts/checksums.sha256',
          name: 'checksums.sha256',
          bytes: incompleteLedger.bytes.length,
          sha256: createHash('sha256')
            .update(incompleteLedger.bytes)
            .digest('hex'),
        },
      }),
    /does not bind build-support\.zip/u
  );
});

test('legal handoff is deterministic and rejects invalid artifact bindings', () => {
  assert.deepEqual(create(), create());
  assert.equal(JSON.stringify(create()).includes('/Volumes/'), false);
  assert.throws(
    () =>
      createLegalReviewHandoff({
        androidAarArtifact: artifact('.artifacts/runtime.aar', 'invalid'),
        buildSupportArtifact: artifact(
          '.artifacts/build-support.zip',
          'c'.repeat(64)
        ),
        correspondingSourceArtifact: artifact(
          '.artifacts/source.tar.gz',
          'b'.repeat(64)
        ),
        correspondingSourceLedgerArtifact: {
          path: '.artifacts/checksums.sha256',
          name: 'checksums.sha256',
          bytes: correspondingSourceLedgerInput().bytes.length,
          sha256: createHash('sha256')
            .update(correspondingSourceLedgerInput().bytes)
            .digest('hex'),
        },
        correspondingSourceLedgerInput: correspondingSourceLedgerInput(),
        inventoryInput: input('inventory.json', inventory()),
        iosArchiveArtifact: artifact('.artifacts/runtime.zip', 'c'.repeat(64)),
        legalReviewInput: legalReviewInput(),
        ndkProvenanceInput: input('ndk.json', ndkProvenance()),
        pdfiumAarArtifact: artifact(
          '.artifacts/pdfium-runtime.aar',
          'd'.repeat(64)
        ),
        pdfiumProvenanceInput: input(
          'pdfium-provenance.json',
          pdfiumProvenance()
        ),
        pdfiumSbomArtifact: artifact(
          '.artifacts/pdfium-sbom.cdx.json',
          'e'.repeat(64)
        ),
        pdfiumSbomInput: input('pdfium-sbom.cdx.json', pdfiumSbom()),
        timestamp: '2026-08-20T00:00:00.000Z',
      }),
    /Android AAR SHA-256/u
  );
  assert.throws(
    () =>
      create({
        androidAarArtifact: {
          path: '.artifacts/runtime.aar',
          name: 'different.aar',
          bytes: 16,
          sha256: HASH,
        },
      }),
    /name must match its bound path/u
  );
});

test('release artifact reader binds exact bytes and rejects mutations, paths, sizes, and symlinks', (context) => {
  const root = mkdtempSync(join(tmpdir(), 'nfv-legal-artifact-'));
  context.after(() => rmSync(root, { force: true, recursive: true }));
  const bytes = Buffer.from('candidate artifact bytes');
  const expectedSha256 = createHash('sha256').update(bytes).digest('hex');
  writeFileSync(join(root, 'runtime.aar'), bytes);

  assert.deepEqual(
    readExactReleaseArtifact({
      description: 'Android AAR',
      expectedBytes: bytes.length,
      expectedSha256,
      path: 'runtime.aar',
      rootDirectory: root,
    }),
    {
      path: 'runtime.aar',
      name: 'runtime.aar',
      bytes: bytes.length,
      sha256: expectedSha256,
    }
  );

  const mutated = Buffer.from(bytes);
  mutated[0] = mutated[0] === 0 ? 1 : mutated[0] - 1;
  writeFileSync(join(root, 'runtime.aar'), mutated);
  assert.throws(
    () =>
      readExactReleaseArtifact({
        description: 'Android AAR',
        expectedBytes: bytes.length,
        expectedSha256,
        path: 'runtime.aar',
        rootDirectory: root,
      }),
    /SHA-256 mismatch/u
  );
  assert.throws(
    () =>
      readExactReleaseArtifact({
        description: 'Android AAR',
        expectedBytes: bytes.length + 1,
        expectedSha256,
        path: 'runtime.aar',
        rootDirectory: root,
      }),
    /size mismatch/u
  );
  assert.throws(
    () =>
      readExactReleaseArtifact({
        description: 'Android AAR',
        expectedBytes: bytes.length,
        expectedSha256,
        path: '../runtime.aar',
        rootDirectory: root,
      }),
    /within the repository/u
  );

  writeFileSync(join(root, 'target.aar'), bytes);
  symlinkSync('target.aar', join(root, 'linked.aar'));
  assert.throws(
    () =>
      readExactReleaseArtifact({
        description: 'Android AAR',
        expectedBytes: bytes.length,
        expectedSha256,
        path: 'linked.aar',
        rootDirectory: root,
      }),
    /must not resolve through a symlink/u
  );
});

test('release artifact reader rejects an ancestor-symlink escape', (context) => {
  const root = mkdtempSync(join(tmpdir(), 'nfv-legal-root-'));
  const outside = mkdtempSync(join(tmpdir(), 'nfv-legal-outside-'));
  context.after(() => rmSync(root, { force: true, recursive: true }));
  context.after(() => rmSync(outside, { force: true, recursive: true }));
  const bytes = Buffer.from('byte-identical artifact outside the repository');
  const expectedSha256 = createHash('sha256').update(bytes).digest('hex');
  writeFileSync(join(outside, 'runtime.aar'), bytes);
  symlinkSync(outside, join(root, 'escaped'), 'dir');

  assert.throws(
    () =>
      readExactReleaseArtifact({
        description: 'Android AAR',
        expectedBytes: bytes.length,
        expectedSha256,
        path: 'escaped/runtime.aar',
        rootDirectory: root,
      }),
    /symlinked or non-directory ancestor/u
  );
});
