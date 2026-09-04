import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import test from 'node:test';

import {
  prepareUnsignedLibreOfficeCentralBundle,
  verifyPreparedLibreOfficeCentralBundle,
} from '../scripts/repository/maven/prepare-unsigned-libreoffice-central-bundle.mjs';
import {
  createDeterministicZip,
  readZipEntries,
} from '../scripts/repository/maven/prepare-unsigned-pdfium-central-bundle.mjs';

const repositoryRoot = join(import.meta.dirname, '..');

function sha(buffer, algorithm = 'sha256') {
  return createHash(algorithm).update(buffer).digest('hex');
}

function canonicalJson(value) {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
}

function write(path, buffer) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, buffer);
}

function walk(root, directory = root) {
  const result = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) result.push(...walk(root, path));
    else result.push(relative(root, path).replaceAll('\\', '/'));
  }
  return result.sort();
}

function ledger(root, paths) {
  return Buffer.from(
    [...paths]
      .sort()
      .map((path) => `${sha(readFileSync(join(root, path)))}  ${path}\n`)
      .join('')
  );
}

function makeFixture() {
  const root = mkdtempSync(join(tmpdir(), 'nfv-libreoffice-central-test.'));
  const mavenRoot = join(root, 'maven-fixture');
  const coordinate = {
    group: 'io.example',
    artifact: 'nitro-file-viewer-libreoffice-runtime',
    version: '1.0.0-rc.1',
  };
  coordinate.gav = `${coordinate.group}:${coordinate.artifact}:${coordinate.version}`;
  coordinate.path = `${coordinate.group.replaceAll('.', '/')}/${coordinate.artifact}/${coordinate.version}`;
  coordinate.stem = `${coordinate.artifact}-${coordinate.version}`;
  const coordinateRoot = join(mavenRoot, coordinate.path);
  const sourceHeaders = [
    'prefab/modules/cokit/include/COKit/COKit.hxx',
    'prefab/modules/cokit/include/COKit/COKitGtk.h',
    'prefab/modules/cokit/include/COKit/COKitInit.h',
  ];
  const aar = createDeterministicZip(
    new Map(sourceHeaders.map((name) => [name, Buffer.from(`// ${name}\n`)]))
  );
  const primaryBuffers = new Map([
    [`${coordinate.stem}.aar`, aar],
    [
      `${coordinate.stem}.pom`,
      Buffer.from(
        [
          `<groupId>${coordinate.group}</groupId>`,
          `<artifactId>${coordinate.artifact}</artifactId>`,
          `<version>${coordinate.version}</version>`,
          '<name>Nitro File Viewer LibreOffice Runtime</name>',
          '<licenses></licenses>',
          '<developers></developers>',
          '<scm></scm>',
          '',
        ].join('\n')
      ),
    ],
    [`${coordinate.stem}.module`, canonicalJson({ formatVersion: '1.1' })],
    [
      `${coordinate.stem}-sbom.cdx.json`,
      canonicalJson({ bomFormat: 'CycloneDX' }),
    ],
    [`${coordinate.stem}-provenance.json`, canonicalJson({ schemaVersion: 1 })],
  ]);
  const primaryArtifacts = [...primaryBuffers].map(([name, buffer]) => ({
    name,
    bytes: buffer.length,
    sha256: sha(buffer),
  }));
  for (const [name, buffer] of primaryBuffers) {
    write(join(coordinateRoot, name), buffer);
    write(
      join(coordinateRoot, `${name}.sha256`),
      Buffer.from(`${sha(buffer)}\n`)
    );
  }
  const coordinateLedger = Buffer.from(
    primaryArtifacts.map(({ name, sha256 }) => `${sha256}  ${name}\n`).join('')
  );
  write(join(coordinateRoot, 'checksums.sha256'), coordinateLedger);
  const rootLedger = ledger(mavenRoot, walk(mavenRoot));
  write(join(mavenRoot, 'SHA256SUMS'), rootLedger);
  const rootFiles = walk(mavenRoot);
  const mavenBytes = rootFiles.reduce(
    (sum, path) => sum + readFileSync(join(mavenRoot, path)).length,
    0
  );
  const treeSha256 = sha(rootLedger);

  const manifestH = canonicalJson({
    release: coordinate.version,
    releaseReady: false,
    publicationApproved: false,
    releaseApproved: false,
    productionSigned: false,
    maven: {
      ledgerSha256: sha(rootLedger),
      treeSha256,
    },
    androidNative: {
      libreOffice: {
        aarSha256: primaryArtifacts.find(({ name }) => name.endsWith('.aar'))
          .sha256,
        sbomSha256: primaryArtifacts.find(({ name }) => name.includes('-sbom.'))
          .sha256,
        provenanceSha256: primaryArtifacts.find(({ name }) =>
          name.includes('-provenance.')
        ).sha256,
      },
    },
  });
  const source = {
    archive: {
      name: 'source.tar.gz',
      bytes: 10,
      sha256: sha(Buffer.from('source')),
    },
    ledger: {
      name: 'checksums.sha256',
      bytes: 11,
      sha256: sha(Buffer.from('ledger')),
    },
    buildSupport: {
      name: 'build-support.zip',
      bytes: 12,
      sha256: sha(Buffer.from('support')),
    },
  };
  const legal = canonicalJson({
    legalApproval: false,
    publicationAuthorized: false,
    signOff: {
      decision: 'not-approved',
      approvedAndroidAarSha256: null,
      approvedCorrespondingSourceSha256: null,
      approvedCorrespondingSourceLedgerSha256: null,
      approvedCorrespondingSourceBuildSupportSha256: null,
    },
    evidenceBindings: {
      releaseArtifacts: {
        androidAar: {
          sha256: primaryArtifacts.find(({ name }) => name.endsWith('.aar'))
            .sha256,
        },
        correspondingSource: { sha256: source.archive.sha256 },
        correspondingSourceLedger: { sha256: source.ledger.sha256 },
        correspondingSourceBuildSupport: { sha256: source.buildSupport.sha256 },
      },
    },
  });
  const manifestHPath = join(root, 'manifest-h.json');
  const legalHandoffPath = join(root, 'legal-handoff.json');
  write(manifestHPath, manifestH);
  write(legalHandoffPath, legal);
  const manifest = {
    schemaVersion: 1,
    manifestId: 'libreoffice-fixture',
    fixtureOnly: true,
    sourceDateEpoch: 1577836800,
    coordinate,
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
      auditedRootNames: ['maven-fixture'],
      fileCount: rootFiles.length,
      ledgerEntries: rootFiles.length - 1,
      bytes: mavenBytes,
      treeSha256,
      ledger: {
        path: 'SHA256SUMS',
        bytes: rootLedger.length,
        sha256: sha(rootLedger),
      },
      coordinateFileCount: walk(coordinateRoot).length,
      coordinateLedger: {
        path: 'checksums.sha256',
        bytes: coordinateLedger.length,
        sha256: sha(coordinateLedger),
      },
      primaryArtifacts,
    },
    libreOffice: {
      engineRevision: 'fixture-revision',
      runtimeTreeSha256: sha(Buffer.from('runtime')),
      sourceHeaders,
    },
    correspondingSource: {
      url: 'https://example.invalid/source.tar.gz',
      projectSourceUrl: 'https://example.invalid/project',
      ...source,
    },
    releaseEvidence: {
      manifestH: {
        name: 'manifest-h.json',
        bytes: manifestH.length,
        sha256: sha(manifestH),
      },
    },
    legalReview: {
      handoff: {
        name: 'legal-handoff.json',
        bytes: legal.length,
        sha256: sha(legal),
      },
    },
    output: {
      bundleName: `${coordinate.stem}-unsigned-central-bundle.zip`,
      publishedPrimaryCount: 7,
      bundleEntryCount: 35,
      checksumAlgorithms: ['md5', 'sha1', 'sha256', 'sha512'],
    },
  };
  return {
    root,
    mavenRoot,
    manifestHPath,
    legalHandoffPath,
    manifest,
    manifestSha256: sha(canonicalJson(manifest)),
    mutablePrimary: join(coordinateRoot, `${coordinate.stem}-sbom.cdx.json`),
  };
}

test('exact LibreOffice manifest is anchored and package-excluded', () => {
  const manifestPath = join(
    repositoryRoot,
    'scripts/repository/maven/libreoffice-1.0.0-rc.1-exact-current.json'
  );
  const manifestBuffer = readFileSync(manifestPath);
  const manifest = JSON.parse(manifestBuffer);
  const tool = readFileSync(
    join(
      repositoryRoot,
      'scripts/repository/maven/prepare-unsigned-libreoffice-central-bundle.mjs'
    ),
    'utf8'
  );
  assert.equal(manifest.fixtureOnly, false);
  assert.equal(manifest.frozenState.nonPublishable, true);
  assert.equal(manifest.maven.primaryArtifacts.length, 5);
  assert.match(tool, new RegExp(sha(manifestBuffer), 'u'));
  assert.match(tool, /NFV_MAVEN_GPG_KEY_ID must be unset/u);
  assert.doesNotMatch(
    JSON.stringify(
      JSON.parse(readFileSync(join(repositoryRoot, 'package.json'))).files
    ),
    /scripts\/repository/u
  );
});

test('unsigned LibreOffice preparation is deterministic and independently reopenable', () => {
  const fixture = makeFixture();
  try {
    const outputA = join(fixture.root, 'prepared-a');
    const outputB = join(fixture.root, 'prepared-b');
    const options = {
      ...fixture,
      outputDirectory: outputA,
      allowFixtureManifest: true,
    };
    const first = prepareUnsignedLibreOfficeCentralBundle(options);
    const second = prepareUnsignedLibreOfficeCentralBundle({
      ...options,
      outputDirectory: outputB,
    });
    assert.deepEqual(first, second);
    for (const name of walk(outputA)) {
      assert.deepEqual(
        readFileSync(join(outputA, name)),
        readFileSync(join(outputB, name))
      );
    }
    assert.deepEqual(
      verifyPreparedLibreOfficeCentralBundle({
        manifest: fixture.manifest,
        manifestSha256: fixture.manifestSha256,
        outputDirectory: outputA,
        allowFixtureManifest: true,
      }),
      first
    );
    const bundle = readZipEntries(
      readFileSync(join(outputA, fixture.manifest.output.bundleName))
    );
    assert.equal(bundle.size, 35);
    assert.equal(
      [...bundle.keys()].some((name) => /\.(?:asc|sig)$/u.test(name)),
      false
    );
    const receipt = JSON.parse(
      readFileSync(join(outputA, 'preparation-receipt.json'))
    );
    assert.equal(receipt.status, 'UNSIGNED_NON_PUBLISHABLE');
    assert.equal(receipt.signing.signatureEntries, 0);
    assert.equal(receipt.operations.network, false);
  } finally {
    rmSync(fixture.root, { force: true, recursive: true });
  }
});

test('preparation rejects mutation of a frozen Maven primary', () => {
  const fixture = makeFixture();
  try {
    writeFileSync(fixture.mutablePrimary, '{"mutated":true}\n');
    const outputDirectory = join(fixture.root, 'rejected');
    assert.throws(
      () =>
        prepareUnsignedLibreOfficeCentralBundle({
          ...fixture,
          outputDirectory,
          allowFixtureManifest: true,
        }),
      /Maven ledger replay failed/u
    );
    assert.equal(
      walk(fixture.root).some((path) => path.startsWith('rejected/')),
      false
    );
  } finally {
    rmSync(fixture.root, { force: true, recursive: true });
  }
});

test('preparation rejects any configured signing identity', () => {
  const fixture = makeFixture();
  const previous = process.env.NFV_MAVEN_GPG_KEY_ID;
  try {
    process.env.NFV_MAVEN_GPG_KEY_ID = 'forbidden-test-key';
    assert.throws(
      () =>
        prepareUnsignedLibreOfficeCentralBundle({
          ...fixture,
          outputDirectory: join(fixture.root, 'rejected-key'),
          allowFixtureManifest: true,
        }),
      /must be unset/u
    );
  } finally {
    if (previous === undefined) delete process.env.NFV_MAVEN_GPG_KEY_ID;
    else process.env.NFV_MAVEN_GPG_KEY_ID = previous;
    rmSync(fixture.root, { force: true, recursive: true });
  }
});
