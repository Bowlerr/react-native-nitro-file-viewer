import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

import {
  createDeterministicZip,
  prepareUnsignedPdfiumCentralBundle,
  readZipEntries,
  verifyPreparedPdfiumCentralBundle,
} from '../scripts/repository/maven/prepare-unsigned-pdfium-central-bundle.mjs';
import { validatePackageReport } from '../scripts/verify-package-boundary.mjs';

const PROJECT = resolve(import.meta.dirname, '..');
const EXACT_MANIFEST = resolve(
  PROJECT,
  'scripts/repository/maven/pdfium-1.0.0-rc.1-exact-current.json'
);

function sha(buffer, algorithm = 'sha256') {
  return createHash(algorithm).update(buffer).digest('hex');
}

function json(value) {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
}

function record(name, buffer) {
  return { name, bytes: buffer.length, sha256: sha(buffer) };
}

function ledger(entries) {
  return Buffer.from(
    [...entries]
      .sort((left, right) => left.path.localeCompare(right.path, 'en'))
      .map(({ path, sha256 }) => `${sha256}  ${path}\n`)
      .join('')
  );
}

function listFiles(root, prefix = '') {
  return readdirSync(root, { withFileTypes: true })
    .flatMap((entry) => {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      return entry.isDirectory()
        ? listFiles(join(root, entry.name), path)
        : [path];
    })
    .sort();
}

function write(root, path, buffer) {
  const destination = join(root, ...path.split('/'));
  mkdirSync(resolve(destination, '..'), { recursive: true });
  writeFileSync(destination, buffer);
  return destination;
}

function createFixture() {
  const root = mkdtempSync(join(tmpdir(), 'nfv-pdfium-central-'));
  const group = 'dev.example';
  const artifact = 'fixture-pdfium-runtime';
  const version = '1.0.0';
  const stem = `${artifact}-${version}`;
  const coordinatePath = 'dev/example/fixture-pdfium-runtime/1.0.0';
  const gav = `${group}:${artifact}:${version}`;
  const sourceDateEpoch = 1577836800;
  const pdfium = {
    version: '154.0.fixture',
    sourceRepository: 'https://example.invalid/pdfium',
    sourceBranch: 'fixture/1',
    sourceRevision: '1'.repeat(40),
    binaryRepository: 'https://example.invalid/pdfium-binaries',
    binaryReleaseTag: 'fixture/1',
    binaryRevision: '2'.repeat(40),
    licenseExpression: 'MIT AND BSD-3-Clause AND Apache-2.0',
  };
  const nativeLibraries = {
    'arm64-v8a': sha(Buffer.from('arm64 native fixture')),
    'armeabi-v7a': sha(Buffer.from('arm native fixture')),
    'x86_64': sha(Buffer.from('x64 native fixture')),
    'x86': sha(Buffer.from('x86 native fixture')),
  };

  const sourceRoot = join(root, 'source-tree');
  mkdirSync(join(sourceRoot, 'include', 'cpp'), { recursive: true });
  writeFileSync(join(sourceRoot, 'LICENSE'), 'fixture upstream license\n');
  writeFileSync(
    join(sourceRoot, 'include', 'fpdfview.h'),
    '#define FIXTURE 1\n'
  );
  writeFileSync(
    join(sourceRoot, 'include', 'cpp', 'fpdf_scopers.h'),
    '#pragma once\n'
  );
  const upstreamRoot = join(root, 'fixture-upstream');
  mkdirSync(upstreamRoot);
  const archiveNames = [
    'pdfium-android-arm.tgz',
    'pdfium-android-arm64.tgz',
    'pdfium-android-x64.tgz',
    'pdfium-android-x86.tgz',
  ];
  const firstArchive = join(upstreamRoot, archiveNames[0]);
  const tar = spawnSync(
    'tar',
    ['-czf', firstArchive, '-C', sourceRoot, 'LICENSE', 'include'],
    { encoding: 'utf8' }
  );
  assert.equal(tar.status, 0, tar.stderr);
  for (const name of archiveNames.slice(1)) {
    copyFileSync(firstArchive, join(upstreamRoot, name));
  }
  const archiveRecords = archiveNames.map((name) =>
    record(name, readFileSync(join(upstreamRoot, name)))
  );
  const subjects = archiveRecords.map(({ name, sha256 }) => ({
    name,
    digest: { sha256 },
  }));
  const attestationPayload = {
    _type: 'https://in-toto.io/Statement/v1',
    subject: subjects,
    predicateType: 'https://slsa.dev/provenance/v1',
    predicate: {
      buildDefinition: {
        resolvedDependencies: [
          {
            uri: 'git+https://example.invalid/pdfium-binaries',
            digest: { gitCommit: pdfium.binaryRevision },
          },
        ],
      },
    },
  };
  const attestation = json({
    mediaType: 'application/vnd.dev.sigstore.bundle.v0.3+json',
    dsseEnvelope: {
      payload: Buffer.from(JSON.stringify(attestationPayload)).toString(
        'base64'
      ),
      payloadType: 'application/vnd.in-toto+json',
      signatures: [{ keyid: '', sig: 'fixture-only' }],
    },
  });
  writeFileSync(join(upstreamRoot, 'pdfium-attestation.json'), attestation);
  const upstreamFiles = [
    ...archiveRecords,
    record('pdfium-attestation.json', attestation),
  ];

  const aarEntries = new Map([
    [
      'AndroidManifest.xml',
      Buffer.from(
        '<?xml version="1.0"?><manifest xmlns:android="http://schemas.android.com/apk/res/android"><uses-sdk android:minSdkVersion="24" /></manifest>\n'
      ),
    ],
    [
      'assets/nitro-file-viewer/pdfium/distribution.env',
      Buffer.from('MIN_ANDROID_API=23\n'),
    ],
    [
      'assets/nitro-file-viewer/pdfium/notices/fixture.txt',
      Buffer.from('fixture notice\n'),
    ],
    ['assets/nitro-file-viewer/pdfium/pdfium-attestation.json', attestation],
    ['jni/arm64-v8a/libpdfium.so', Buffer.from('arm64 native fixture')],
    ['jni/armeabi-v7a/libpdfium.so', Buffer.from('arm native fixture')],
    ['jni/x86_64/libpdfium.so', Buffer.from('x64 native fixture')],
    ['jni/x86/libpdfium.so', Buffer.from('x86 native fixture')],
  ]);
  const aar = createDeterministicZip(aarEntries, sourceDateEpoch);
  const aarName = `${stem}.aar`;
  const aarDigests = {
    sha1: sha(aar, 'sha1'),
    sha256: sha(aar),
    sha512: sha(aar, 'sha512'),
  };
  const pom = Buffer.from(
    `<project><modelVersion>4.0.0</modelVersion><groupId>${group}</groupId>` +
      `<artifactId>${artifact}</artifactId><version>${version}</version>` +
      '<packaging>aar</packaging><name>Fixture</name><description>Fixture</description>' +
      '<url>https://example.invalid</url><licenses><license><name>fixture</name></license></licenses>' +
      '<developers><developer><name>fixture</name></developer></developers>' +
      '<scm><url>https://example.invalid/scm</url></scm></project>\n'
  );
  const module = json({
    formatVersion: '1.1',
    component: { group, module: artifact, version },
    variants: [
      {
        name: 'releaseRuntimeElements',
        files: [
          {
            name: aarName,
            url: aarName,
            size: aar.length,
            ...aarDigests,
          },
        ],
      },
    ],
  });
  const sbom = json({
    bomFormat: 'CycloneDX',
    specVersion: '1.6',
    metadata: {
      component: {
        type: 'library',
        group,
        name: artifact,
        version,
        hashes: [{ alg: 'SHA-256', content: aarDigests.sha256 }],
      },
    },
    components: Object.entries(nativeLibraries).map(([abi, digest], index) => ({
      type: index === 0 ? 'library' : 'file',
      name: index === 0 ? 'pdfium' : `libpdfium.so (${abi})`,
      version: index === 0 ? pdfium.version : undefined,
      hashes: [{ alg: 'SHA-256', content: digest }],
      licenses:
        index === 0 ? [{ expression: pdfium.licenseExpression }] : undefined,
    })),
  });
  const provenance = json({
    schemaVersion: 1,
    coordinate: gav,
    aarSha256: aarDigests.sha256,
    pdfiumVersion: pdfium.version,
    sourceRepository: pdfium.sourceRepository,
    sourceBranch: pdfium.sourceBranch,
    sourceRevision: pdfium.sourceRevision,
    binaryRepository: pdfium.binaryRepository,
    binaryReleaseTag: pdfium.binaryReleaseTag,
    binaryRevision: pdfium.binaryRevision,
    attestationSha256: sha(attestation),
    nativeLibraries,
  });
  const primaryBuffers = new Map([
    [aarName, aar],
    [`${stem}.pom`, pom],
    [`${stem}.module`, module],
    [`${stem}-sbom.cdx.json`, sbom],
    [`${stem}-provenance.json`, provenance],
  ]);
  const primaryArtifacts = [...primaryBuffers].map(([name, buffer]) =>
    record(name, buffer)
  );

  const mavenRoot = join(root, 'fixture-maven');
  const versionRoot = join(mavenRoot, ...coordinatePath.split('/'));
  mkdirSync(versionRoot, { recursive: true });
  for (const [name, buffer] of primaryBuffers) {
    writeFileSync(join(versionRoot, name), buffer);
    writeFileSync(join(versionRoot, `${name}.sha256`), `${sha(buffer)}\n`);
  }
  const coordinateLedger = ledger(
    primaryArtifacts.map(({ name: path, sha256 }) => ({ path, sha256 }))
  );
  writeFileSync(join(versionRoot, 'checksums.sha256'), coordinateLedger);
  const rootEntries = listFiles(mavenRoot).map((path) => ({
    path,
    sha256: sha(readFileSync(join(mavenRoot, ...path.split('/')))),
  }));
  const rootLedger = ledger(rootEntries);
  writeFileSync(join(mavenRoot, 'SHA256SUMS'), rootLedger);
  const mavenBytes = listFiles(mavenRoot).reduce(
    (total, path) =>
      total + readFileSync(join(mavenRoot, ...path.split('/'))).length,
    0
  );
  const mavenTreeSha256 = sha(rootLedger);

  const primaryByName = Object.fromEntries(
    primaryArtifacts.map((item) => [item.name, item])
  );
  const manifestH = json({
    schemaVersion: 4,
    release: version,
    releaseReady: false,
    publicationApproved: false,
    releaseApproved: false,
    productionSigned: false,
    maven: { ledgerSha256: sha(rootLedger), treeSha256: mavenTreeSha256 },
    androidNative: {
      pdfium: {
        aarSha256: primaryByName[aarName].sha256,
        sbomSha256: primaryByName[`${stem}-sbom.cdx.json`].sha256,
        provenanceSha256: primaryByName[`${stem}-provenance.json`].sha256,
      },
    },
  });
  const manifestHPath = write(root, 'evidence/manifest.json', manifestH);
  const legal = json({
    schemaVersion: 3,
    legalApproval: false,
    publicationAuthorized: false,
    evidenceBindings: {
      pdfiumProvenance: {
        sha256: primaryByName[`${stem}-provenance.json`].sha256,
      },
      releaseArtifacts: {
        pdfiumAndroidAar: { sha256: primaryByName[aarName].sha256 },
        pdfiumRuntimeSbom: {
          sha256: primaryByName[`${stem}-sbom.cdx.json`].sha256,
        },
      },
    },
    additionalRuntimeReviews: [
      {
        reviewId: 'runtime-pdfium-android',
        engineeringEvidence: { coordinate: gav },
        qualifiedReview: {
          redistributionPermitted: null,
          noticeRequirementsSatisfied: null,
          correspondingSourceRequired: null,
        },
      },
    ],
    signOff: {
      decision: 'not-approved',
      approvedPdfiumAndroidAarSha256: null,
    },
  });
  const legalHandoffPath = write(
    root,
    'legal/legal-review-handoff.json',
    legal
  );
  const headerNames = ['include/cpp/fpdf_scopers.h', 'include/fpdfview.h'];
  const manifest = {
    schemaVersion: 1,
    manifestId: 'fixture-pdfium-exact-current',
    fixtureOnly: true,
    sourceDateEpoch,
    coordinate: { group, artifact, version, gav, path: coordinatePath, stem },
    frozenState: {
      unsigned: true,
      nonPublishable: true,
      releaseReady: false,
      publicationApproved: false,
      publicationAuthorized: false,
      productionSigned: false,
      uploadPerformed: false,
      legalDecision: 'not-approved',
    },
    maven: {
      auditedRootNames: [basename(mavenRoot)],
      fileCount: rootEntries.length + 1,
      ledgerEntries: rootEntries.length,
      bytes: mavenBytes,
      treeSha256: mavenTreeSha256,
      ledger: { ...record('SHA256SUMS', rootLedger), path: 'SHA256SUMS' },
      coordinateFileCount: 11,
      coordinateLedger: {
        ...record('checksums.sha256', coordinateLedger),
        path: 'checksums.sha256',
      },
      primaryArtifacts,
      aarModuleDigests: aarDigests,
    },
    aar: {
      entryCount: aarEntries.size,
      sortedEntryNamesSha256: sha(
        Buffer.from(`${[...aarEntries.keys()].sort().join('\n')}\n`)
      ),
      manifestMinSdk: 24,
      distributionMinimumAndroidApi: 23,
      noticeCount: 1,
      nativeLibraries,
    },
    pdfium,
    upstream: {
      auditedRootName: basename(upstreamRoot),
      fileCount: upstreamFiles.length,
      bytes: upstreamFiles.reduce((total, item) => total + item.bytes, 0),
      canonicalLedgerSha256: sha(
        Buffer.from(
          upstreamFiles
            .map(({ name, sha256 }) => `${sha256}  ${name}\n`)
            .sort()
            .join('')
        )
      ),
      sourceArchive: archiveNames[1],
      headerCount: headerNames.length,
      sortedHeaderNamesSha256: sha(Buffer.from(`${headerNames.join('\n')}\n`)),
      files: upstreamFiles,
    },
    releaseEvidence: { manifestH: record('manifest.json', manifestH) },
    legalReview: {
      handoff: record('legal-review-handoff.json', legal),
    },
    output: {
      bundleName: `${stem}-unsigned-central-bundle.zip`,
      publishedPrimaryCount: 7,
      bundleEntryCount: 35,
      checksumAlgorithms: ['md5', 'sha1', 'sha256', 'sha512'],
    },
  };
  const manifestSha256 = sha(json(manifest));
  return {
    aarPath: join(versionRoot, aarName),
    legalHandoffPath,
    manifest,
    manifestHPath,
    manifestSha256,
    mavenRoot,
    root,
    upstreamRoot,
  };
}

function prepare(fixture, outputDirectory, manifest = fixture.manifest) {
  return prepareUnsignedPdfiumCentralBundle({
    allowFixtureManifest: true,
    legalHandoffPath: fixture.legalHandoffPath,
    manifest,
    manifestHPath: fixture.manifestHPath,
    manifestSha256: fixture.manifestSha256,
    mavenRoot: fixture.mavenRoot,
    outputDirectory,
    upstreamRoot: fixture.upstreamRoot,
  });
}

test('exact-current manifest freezes the audited Pdfium identity and is package-excluded', () => {
  const manifestBytes = readFileSync(EXACT_MANIFEST);
  const manifest = JSON.parse(manifestBytes);
  const packageManifest = JSON.parse(
    readFileSync(resolve(PROJECT, 'package.json'), 'utf8')
  );
  const tool = readFileSync(
    resolve(
      PROJECT,
      'scripts/repository/maven/prepare-unsigned-pdfium-central-bundle.mjs'
    ),
    'utf8'
  );
  assert.equal(
    manifest.coordinate.gav,
    'io.github.chrisbowler:nitro-file-viewer-pdfium-runtime:1.0.0-rc.1'
  );
  assert.equal(manifest.maven.primaryArtifacts.length, 5);
  assert.equal(
    manifest.maven.ledger.sha256,
    '3845a3ce1f865b79bf427dfede95bcead19782cedd800b28af0532a3885672f5'
  );
  assert.equal(
    manifest.upstream.canonicalLedgerSha256,
    '4d05695e5727599a1722ea48f98939e2484d1da3da9aa779ae711f4966e8cb5f'
  );
  assert.equal(
    manifest.releaseEvidence.manifestH.sha256,
    '897446744a104064edfc3212cb9b6736d1793ee6749f123f4d53a006002b445c'
  );
  assert.equal(
    manifest.legalReview.handoff.sha256,
    '4c51a2059228aa41996be0cb5ea4a79dcb5de0e52900b30a22a27476ad30b52c'
  );
  assert.match(tool, new RegExp(sha(manifestBytes), 'u'));
  assert.equal(packageManifest.files.includes('scripts'), false);
  assert.equal(
    packageManifest.files.some((path) => path.startsWith('scripts/repository')),
    false
  );
  const errors = validatePackageReport({
    bundled: [],
    entryCount: 1,
    files: [
      {
        path: 'scripts/repository/maven/prepare-unsigned-pdfium-central-bundle.mjs',
        size: 1,
      },
    ],
    name: 'react-native-nitro-file-viewer',
    size: 1,
    unpackedSize: 1,
  });
  assert.ok(errors.some((error) => error.includes('scripts/repository/')));
});

test('unsigned preparation is deterministic, non-publishable, and independently reopenable', () => {
  const fixture = createFixture();
  try {
    const outputA = join(fixture.root, 'prepared-a');
    const outputB = join(fixture.root, 'prepared-b');
    const resultA = prepare(fixture, outputA);
    const resultB = prepare(fixture, outputB);
    assert.deepEqual(resultA, resultB);
    assert.deepEqual(listFiles(outputA), listFiles(outputB));
    for (const path of listFiles(outputA)) {
      assert.deepEqual(
        readFileSync(join(outputA, ...path.split('/'))),
        readFileSync(join(outputB, ...path.split('/'))),
        `A/B output differs: ${path}`
      );
    }
    const reopened = verifyPreparedPdfiumCentralBundle({
      allowFixtureManifest: true,
      manifest: fixture.manifest,
      manifestSha256: fixture.manifestSha256,
      outputDirectory: outputA,
    });
    assert.deepEqual(reopened, resultA);
    const bundle = readFileSync(
      join(outputA, fixture.manifest.output.bundleName)
    );
    const entries = readZipEntries(bundle);
    assert.equal(entries.size, 35);
    assert.equal(
      [...entries.keys()].filter((name) => /\.(?:asc|sig|pgp)$/u.test(name))
        .length,
      0
    );
    const receipt = JSON.parse(
      readFileSync(join(outputA, 'preparation-receipt.json'), 'utf8')
    );
    assert.equal(receipt.status, 'UNSIGNED_NON_PUBLISHABLE');
    assert.deepEqual(receipt.signing, {
      performed: false,
      identity: null,
      signatureEntries: 0,
    });
    assert.equal(receipt.gates.publicationAuthorized, false);
    assert.equal(receipt.gates.uploadPerformed, false);
    assert.equal(receipt.networkUsed, false);
  } finally {
    rmSync(fixture.root, { force: true, recursive: true });
  }
});

test('preparation rejects a frozen input mutation before creating output', () => {
  const fixture = createFixture();
  try {
    writeFileSync(
      fixture.aarPath,
      Buffer.concat([readFileSync(fixture.aarPath), Buffer.from('mutation')])
    );
    const output = join(fixture.root, 'must-not-exist');
    assert.throws(
      () => prepare(fixture, output),
      /ledger replay failed|SHA-256 mismatch/u
    );
    assert.equal(existsSync(output), false);
  } finally {
    rmSync(fixture.root, { force: true, recursive: true });
  }
});

test('a post-write verification failure removes the temporary directory', () => {
  const fixture = createFixture();
  try {
    const badManifest = structuredClone(fixture.manifest);
    badManifest.output.bundleEntryCount = 34;
    const output = join(fixture.root, 'must-not-exist');
    assert.throws(
      () => prepare(fixture, output, badManifest),
      /bundle entry count mismatch/u
    );
    assert.equal(existsSync(output), false);
    assert.deepEqual(
      readdirSync(fixture.root).filter((name) => name.includes('.prepare-')),
      []
    );
  } finally {
    rmSync(fixture.root, { force: true, recursive: true });
  }
});
