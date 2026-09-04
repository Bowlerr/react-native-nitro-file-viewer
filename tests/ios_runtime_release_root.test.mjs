import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

import { verifyIosRuntimeReleaseRoot } from '../scripts/repository/cocoapods/verify-ios-runtime-release-root.mjs';

const PROJECT = resolve(import.meta.dirname, '..');
const EXACT_MANIFEST = join(
  PROJECT,
  'scripts/repository/cocoapods/ios-runtime-1.0.0-rc.1-exact-current.json'
);

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function json(value) {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
}

function properties(values) {
  return Object.entries(values).map(([name, value]) => ({
    name,
    value: String(value),
  }));
}

function createFixture() {
  const root = mkdtempSync(join(tmpdir(), 'nfv-ios-release-root.'));
  const version = '1.0.0-fixture';
  const podName = 'NitroFileViewerLibreOfficeRuntime';
  const archiveName = `${podName}-${version}.zip`;
  const podspecName = `${podName}.podspec`;
  const runtimeSbomName = `${podName}-${version}-sbom.cdx.json`;
  const sourceLinkName = `${podName}-${version}-source-link-sbom.cdx.json`;
  const provenanceName = `${podName}-${version}-provenance.json`;
  const archive = Buffer.from('fixture archive\n');
  const archiveSha256 = sha256(archive);
  const runtimeTreeSha256 = sha256(Buffer.from('fixture runtime tree'));
  const sourceUrl =
    `https://github.com/chrisbowler/react-native-nitro-file-viewer/` +
    `releases/download/v${version}/${archiveName}`;
  const podspec = Buffer.from(
    [
      'Pod::Spec.new do |s|',
      `  s.name = '${podName}'`,
      `  s.version = '${version}'`,
      "  s.license = { :type => 'MPL-2.0', :file => 'NitroFileViewerLibreOfficeResources.bundle/notices/LibreOffice-LICENSE.txt' }",
      `  s.source = { :http => '${sourceUrl}', :sha256 => '${archiveSha256}' }`,
      "  s.platform = :ios, '15.1'",
      "  s.vendored_frameworks = 'NitroFileViewerLibreOfficeRuntime.xcframework'",
      "  s.resources = 'NitroFileViewerLibreOfficeResources.bundle'",
      "  s.preserve_paths = 'engine-metadata.env'",
      'end',
      '',
    ].join('\n')
  );
  const runtimeSbom = json({
    bomFormat: 'CycloneDX',
    specVersion: '1.6',
    metadata: {
      component: {
        hashes: [{ alg: 'SHA-256', content: runtimeTreeSha256 }],
      },
    },
    components: [{ name: 'one' }, { name: 'two' }],
  });
  const sourceLinkSbom = json({
    bomFormat: 'CycloneDX',
    specVersion: '1.6',
    metadata: {
      component: {
        properties: properties({
          'nitro-file-viewer:link-input-count': 3,
          'nitro-file-viewer:observed-source-count': 2,
          'nitro-file-viewer:unmapped-link-input-count': 0,
        }),
      },
    },
    components: [{ name: 'one' }, { name: 'two' }, { name: 'three' }],
  });
  const provenanceData = {
    schemaVersion: 1,
    pod: podName,
    version,
    archiveSha256,
    archiveSizeBytes: archive.length,
    engineRepository: 'https://example.invalid/engine',
    engineRevision: 'a'.repeat(40),
    curlVersion: '8.21.0',
    securityPatchSha256: 'b'.repeat(64),
    iosCompatibilityPatchSha256: 'c'.repeat(64),
    sourceLinkSbomSha256: sha256(sourceLinkSbom),
    deviceSlices: ['ios-arm64'],
    simulatorSlices: ['ios-arm64-stub', 'ios-x86_64-stub'],
    simulatorOfficeRendering: false,
  };
  const provenance = json(provenanceData);
  const primaries = new Map([
    [archiveName, archive],
    [podspecName, podspec],
    [runtimeSbomName, runtimeSbom],
    [sourceLinkName, sourceLinkSbom],
    [provenanceName, provenance],
  ]);
  const roles = new Map([
    [archiveName, 'runtime-archive'],
    [podspecName, 'podspec'],
    [runtimeSbomName, 'runtime-sbom'],
    [sourceLinkName, 'source-link-sbom'],
    [provenanceName, 'provenance'],
  ]);
  const allFiles = new Map(primaries);
  for (const [name, buffer] of primaries) {
    allFiles.set(`${name}.sha256`, Buffer.from(`${sha256(buffer)}\n`));
  }
  allFiles.set(
    'checksums.sha256',
    Buffer.from(
      [...primaries]
        .map(([name, buffer]) => `${sha256(buffer)}  ${name}\n`)
        .join('')
    )
  );
  for (const [name, buffer] of allFiles)
    writeFileSync(join(root, name), buffer);
  const records = [...allFiles].map(([name, buffer]) => ({
    name,
    role:
      name === 'checksums.sha256'
        ? 'primary-ledger'
        : name.endsWith('.sha256')
          ? 'sha256-sidecar'
          : roles.get(name),
    bytes: buffer.length,
    sha256: sha256(buffer),
  }));
  const manifest = {
    schemaVersion: 1,
    fixtureOnly: true,
    status: 'UNSIGNED_NON_PUBLISHABLE',
    pod: {
      name: podName,
      version,
      platform: 'ios',
      minimumVersion: '15.1',
      sourceUrl,
      archiveName,
      podspecName,
    },
    engine: {
      repository: provenanceData.engineRepository,
      revision: provenanceData.engineRevision,
      curlVersion: provenanceData.curlVersion,
      securityPatchSha256: provenanceData.securityPatchSha256,
      iosCompatibilityPatchSha256: provenanceData.iosCompatibilityPatchSha256,
    },
    runtime: {
      deviceSlices: provenanceData.deviceSlices,
      simulatorSlices: provenanceData.simulatorSlices,
      simulatorOfficeRendering: false,
      runtimeTreeSha256,
      runtimeFileCount: 2,
      nativeLibraryCount: 1,
    },
    files: records,
    primaryFiles: [...primaries.keys()],
    sbom: { format: 'CycloneDX', specVersion: '1.6', componentCount: 2 },
    sourceLinkSbom: {
      format: 'CycloneDX',
      specVersion: '1.6',
      componentCount: 3,
      linkInputCount: 3,
      observedSourceCount: 2,
      unmappedLinkInputCount: 0,
    },
    output: {
      fileCount: 11,
      totalBytes: records.reduce((total, { bytes }) => total + bytes, 0),
      signatureFiles: 0,
    },
    gates: {
      releaseReady: false,
      productionSigned: false,
      legalApproved: false,
      uploadAuthorized: false,
      publicationAuthorized: false,
    },
    operations: { network: false, upload: false, publication: false },
  };
  return { root, manifest, manifestSha256: sha256(json(manifest)) };
}

function replacePrimaryAndRebind(fixture, name, buffer) {
  writeFileSync(join(fixture.root, name), buffer);
  const record = fixture.manifest.files.find((entry) => entry.name === name);
  record.bytes = buffer.length;
  record.sha256 = sha256(buffer);

  const sidecarName = `${name}.sha256`;
  const sidecarBuffer = Buffer.from(`${record.sha256}\n`);
  writeFileSync(join(fixture.root, sidecarName), sidecarBuffer);
  const sidecarRecord = fixture.manifest.files.find(
    (entry) => entry.name === sidecarName
  );
  sidecarRecord.bytes = sidecarBuffer.length;
  sidecarRecord.sha256 = sha256(sidecarBuffer);

  const ledgerBuffer = Buffer.from(
    fixture.manifest.primaryFiles
      .map((primaryName) => {
        const primaryRecord = fixture.manifest.files.find(
          (entry) => entry.name === primaryName
        );
        return `${primaryRecord.sha256}  ${primaryName}\n`;
      })
      .join('')
  );
  writeFileSync(join(fixture.root, 'checksums.sha256'), ledgerBuffer);
  const ledgerRecord = fixture.manifest.files.find(
    (entry) => entry.name === 'checksums.sha256'
  );
  ledgerRecord.bytes = ledgerBuffer.length;
  ledgerRecord.sha256 = sha256(ledgerBuffer);

  fixture.manifest.output.totalBytes = fixture.manifest.files.reduce(
    (total, entry) => total + entry.bytes,
    0
  );
  fixture.manifestSha256 = sha256(json(fixture.manifest));
}

function verifyFixture(fixture, archiveVerifier = () => {}) {
  return verifyIosRuntimeReleaseRoot({
    manifest: fixture.manifest,
    manifestSha256: fixture.manifestSha256,
    inputDirectory: fixture.root,
    archiveVerifier,
    allowFixtureManifest: true,
  });
}

test('exact iOS release manifest is anchored and package-excluded', () => {
  const manifestBuffer = readFileSync(EXACT_MANIFEST);
  const manifest = JSON.parse(manifestBuffer);
  const tool = readFileSync(
    join(
      PROJECT,
      'scripts/repository/cocoapods/verify-ios-runtime-release-root.mjs'
    ),
    'utf8'
  );
  const packageFiles = JSON.stringify(
    JSON.parse(readFileSync(join(PROJECT, 'package.json'))).files
  );
  assert.equal(manifest.fixtureOnly, false);
  assert.equal(manifest.status, 'UNSIGNED_NON_PUBLISHABLE');
  assert.equal(manifest.output.fileCount, 11);
  assert.equal(manifest.output.signatureFiles, 0);
  assert.match(tool, new RegExp(sha256(manifestBuffer), 'u'));
  assert.doesNotMatch(packageFiles, /scripts\/repository/u);
});

test('fixture release root reopens with exact sidecar, ledger, SBOM, provenance, and archive verification', () => {
  const fixture = createFixture();
  let archiveVerificationCalls = 0;
  try {
    const result = verifyFixture(fixture, ({ archivePath, version }) => {
      archiveVerificationCalls += 1;
      assert.equal(
        archivePath,
        join(fixture.root, fixture.manifest.pod.archiveName)
      );
      assert.equal(version, fixture.manifest.pod.version);
    });
    assert.equal(archiveVerificationCalls, 1);
    assert.equal(result.status, 'UNSIGNED_NON_PUBLISHABLE');
    assert.equal(result.files, 11);
    assert.equal(result.signatureFiles, 0);
    assert.equal(result.releaseReady, false);
    assert.equal(result.productionSigned, false);
    assert.equal(result.networkUsed, false);
    assert.equal(result.uploadPerformed, false);
    assert.equal(result.publicationPerformed, false);
  } finally {
    rmSync(fixture.root, { force: true, recursive: true });
  }
});

test('file, sidecar, ledger, semantic, and symlink mutations fail closed', () => {
  const cases = [
    {
      name: 'primary mutation',
      mutate: (fixture) =>
        writeFileSync(
          join(fixture.root, fixture.manifest.pod.archiveName),
          'mutated\n'
        ),
      message: /byte count mismatch|SHA-256 mismatch/u,
    },
    {
      name: 'sidecar mutation',
      mutate: (fixture) =>
        writeFileSync(
          join(fixture.root, `${fixture.manifest.pod.archiveName}.sha256`),
          `${'0'.repeat(64)}\n`
        ),
      message: /SHA-256 mismatch/u,
    },
    {
      name: 'ledger mutation',
      mutate: (fixture) =>
        writeFileSync(join(fixture.root, 'checksums.sha256'), 'invalid\n'),
      message: /byte count mismatch|SHA-256 mismatch/u,
    },
    {
      name: 'insecure podspec semantics',
      mutate: (fixture) => {
        const path = join(fixture.root, fixture.manifest.pod.podspecName);
        const buffer = Buffer.concat([
          readFileSync(path),
          Buffer.from('# http://invalid\n'),
        ]);
        replacePrimaryAndRebind(
          fixture,
          fixture.manifest.pod.podspecName,
          buffer
        );
      },
      message: /insecure URL/u,
    },
    {
      name: 'symlinked primary',
      mutate: (fixture) => {
        const archivePath = join(
          fixture.root,
          fixture.manifest.pod.archiveName
        );
        rmSync(archivePath);
        symlinkSync(fixture.manifest.pod.podspecName, archivePath);
      },
      message: /non-regular file/u,
    },
  ];
  for (const scenario of cases) {
    const fixture = createFixture();
    try {
      scenario.mutate(fixture);
      assert.throws(() => verifyFixture(fixture), scenario.message);
    } finally {
      rmSync(fixture.root, { force: true, recursive: true });
    }
  }
});

test('archive verifier injection is unavailable to a production manifest', () => {
  const fixture = createFixture();
  try {
    fixture.manifest.fixtureOnly = false;
    fixture.manifestSha256 = sha256(json(fixture.manifest));
    assert.throws(
      () =>
        verifyIosRuntimeReleaseRoot({
          manifest: fixture.manifest,
          manifestSha256: fixture.manifestSha256,
          inputDirectory: fixture.root,
          archiveVerifier: () => {},
        }),
      /fixture-only/u
    );
  } finally {
    rmSync(fixture.root, { force: true, recursive: true });
  }
});
