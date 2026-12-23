import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

import {
  signIosRuntimeReleaseRoot,
  verifyIosRuntimeSignatureOverlay,
} from '../scripts/repository/cocoapods/sign-ios-runtime-release-root.mjs';
import { createGpgAdapter } from '../scripts/repository/maven/sign-prepared-central-bundle.mjs';

const PROJECT = resolve(import.meta.dirname, '..');
const FINGERPRINT = '0123456789ABCDEF0123456789ABCDEF01234567';

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function json(value) {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
}

function releaseRootSummary(manifest) {
  const byRole = (role) => {
    const record = manifest.files.find((candidate) => candidate.role === role);
    return { name: record.name, bytes: record.bytes, sha256: record.sha256 };
  };
  return {
    fileCount: manifest.output.fileCount,
    totalBytes: manifest.output.totalBytes,
    archive: byRole('runtime-archive'),
    podspec: byRole('podspec'),
    runtimeSbom: byRole('runtime-sbom'),
    ...(manifest.layout === 'registry-1.0.1'
      ? {}
      : { sourceLinkSbom: byRole('source-link-sbom') }),
    provenance: byRole('provenance'),
  };
}

function createFixture(t, registry = false) {
  const workspace = mkdtempSync(join(tmpdir(), 'nfv-ios-signing.'));
  const root = join(workspace, 'root');
  const output = join(workspace, 'overlay');
  const legalApprovalPath = join(workspace, 'legal-approval.txt');
  const releaseApprovalPath = join(workspace, 'release-approval.txt');
  const authorizationPath = join(workspace, 'authorization.json');
  mkdirSync(root);
  t.after(() => rmSync(workspace, { force: true, recursive: true }));

  const primaries = new Map([
    ['Runtime-1.0.0-fixture.zip', Buffer.from('runtime fixture\n')],
    ['Runtime.podspec', Buffer.from('fixture podspec\n')],
    ['Runtime-1.0.0-fixture-sbom.cdx.json', json({ fixture: 'runtime' })],
    [
      'Runtime-1.0.0-fixture-source-link-sbom.cdx.json',
      json({ fixture: 'source-link' }),
    ],
    ['Runtime-1.0.0-fixture-provenance.json', json({ fixture: 'provenance' })],
  ]);
  const roles = new Map([
    ['Runtime-1.0.0-fixture.zip', 'runtime-archive'],
    ['Runtime.podspec', 'podspec'],
    ['Runtime-1.0.0-fixture-sbom.cdx.json', 'runtime-sbom'],
    ['Runtime-1.0.0-fixture-source-link-sbom.cdx.json', 'source-link-sbom'],
    ['Runtime-1.0.0-fixture-provenance.json', 'provenance'],
  ]);
  if (registry)
    primaries.delete('Runtime-1.0.0-fixture-source-link-sbom.cdx.json');
  const allFiles = new Map(primaries);
  if (!registry) {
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
  }
  for (const [name, buffer] of allFiles) {
    writeFileSync(join(root, name), buffer);
  }
  const files = [...allFiles].map(([name, buffer]) => ({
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
    ...(registry ? { layout: 'registry-1.0.1' } : {}),
    status: 'UNSIGNED_NON_PUBLISHABLE',
    files,
    primaryFiles: [...primaries.keys()],
    output: {
      fileCount: files.length,
      totalBytes: files.reduce((total, record) => total + record.bytes, 0),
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
  const manifestSha256 = sha256(json(manifest));
  const legalEvidence = Buffer.from('legal approval fixture\n');
  const releaseEvidence = Buffer.from('release approval fixture\n');
  writeFileSync(legalApprovalPath, legalEvidence);
  writeFileSync(releaseApprovalPath, releaseEvidence);
  const authorization = {
    schemaVersion: 1,
    authorizationId: 'fixture-ios-signing-approval',
    scope: 'ios-runtime-release-asset-signing',
    decision: 'approved',
    productionSigningAuthorized: true,
    exactManifestSha256: manifestSha256,
    releaseRoot: releaseRootSummary(manifest),
    signingKeyFingerprint: FINGERPRINT,
    legalReview: {
      decision: 'approved',
      evidenceSha256: sha256(legalEvidence),
      approvedBy: 'Fixture Legal Approver',
      approvedAt: '2026-09-02T00:00:00.000Z',
    },
    releaseApproval: {
      decision: 'approved',
      evidenceSha256: sha256(releaseEvidence),
      approvedBy: 'Fixture Release Approver',
      approvedAt: '2026-09-02T00:01:00.000Z',
    },
    externalOperations: {
      uploadAuthorized: false,
      publicationAuthorized: false,
    },
  };
  const writeAuthorization = () => {
    const buffer = json(authorization);
    writeFileSync(authorizationPath, buffer);
    return sha256(buffer);
  };
  const expectedAuthorizationSha256 = writeAuthorization();
  const rootVerifier = ({
    manifest: received,
    manifestSha256: receivedSha,
  }) => {
    assert.equal(received, manifest);
    assert.equal(receivedSha, manifestSha256);
    return {
      status: 'UNSIGNED_NON_PUBLISHABLE',
      manifestSha256,
      files: manifest.output.fileCount,
      totalBytes: manifest.output.totalBytes,
      signatureFiles: 0,
      releaseReady: false,
      productionSigned: false,
      legalApproved: false,
      networkUsed: false,
      uploadPerformed: false,
      publicationPerformed: false,
    };
  };
  return {
    workspace,
    root,
    output,
    legalApprovalPath,
    releaseApprovalPath,
    authorizationPath,
    authorization,
    expectedAuthorizationSha256,
    writeAuthorization,
    manifest,
    manifestSha256,
    rootVerifier,
  };
}

function fakeSignature({ path, primary, fingerprint }) {
  return Buffer.from(
    `-----BEGIN FIXTURE SIGNATURE-----\n${fingerprint}:${path}:${sha256(primary)}\n-----END FIXTURE SIGNATURE-----\n`
  );
}

function verifyFakeSignature(input) {
  assert.deepEqual(input.signature, fakeSignature(input));
}

function common(fixture, overrides = {}) {
  return {
    manifest: fixture.manifest,
    manifestSha256: fixture.manifestSha256,
    rootDirectory: fixture.root,
    authorizationPath: fixture.authorizationPath,
    expectedAuthorizationSha256: fixture.expectedAuthorizationSha256,
    legalApprovalPath: fixture.legalApprovalPath,
    releaseApprovalPath: fixture.releaseApprovalPath,
    outputDirectory: fixture.output,
    signerFingerprint: FINGERPRINT,
    signatureVerifier: verifyFakeSignature,
    rootVerifier: fixture.rootVerifier,
    allowFixtureManifest: true,
    ...overrides,
  };
}

test('example authorization cannot authorize and release tooling stays package-excluded', () => {
  const example = JSON.parse(
    readFileSync(
      join(
        PROJECT,
        'scripts/repository/cocoapods/ios-signing-authorization.example.json'
      ),
      'utf8'
    )
  );
  assert.equal(example.decision, 'not-approved');
  assert.equal(example.productionSigningAuthorized, false);
  assert.equal(example.signingKeyFingerprint, null);
  assert.equal(example.externalOperations.uploadAuthorized, false);
  assert.equal(example.externalOperations.publicationAuthorized, false);

  const packageJson = JSON.parse(
    readFileSync(join(PROJECT, 'package.json'), 'utf8')
  );
  assert.equal(
    packageJson.files.some((entry) => entry.includes('scripts/repository')),
    false
  );
});

test('creates a five-signature path-free overlay and independently reopens it', (t) => {
  const fixture = createFixture(t);
  const created = signIosRuntimeReleaseRoot({
    ...common(fixture),
    signPrimary: fakeSignature,
  });
  assert.equal(created.status, 'SIGNED_VALIDATION_ONLY_NON_PUBLISHABLE');
  assert.equal(created.signatureFiles, 5);
  assert.equal(created.releaseReady, false);
  assert.equal(created.productionSigned, true);
  assert.equal(created.networkUsed, false);
  assert.deepEqual(readdirSync(fixture.output).sort(), [
    'Runtime-1.0.0-fixture-provenance.json.asc',
    'Runtime-1.0.0-fixture-sbom.cdx.json.asc',
    'Runtime-1.0.0-fixture-source-link-sbom.cdx.json.asc',
    'Runtime-1.0.0-fixture.zip.asc',
    'Runtime.podspec.asc',
    'SHA256SUMS',
    'signing-receipt.json',
  ]);
  const receiptText = readFileSync(
    join(fixture.output, 'signing-receipt.json'),
    'utf8'
  );
  for (const path of [
    fixture.workspace,
    fixture.root,
    fixture.authorizationPath,
    fixture.legalApprovalPath,
    fixture.releaseApprovalPath,
    fixture.output,
  ]) {
    assert.equal(receiptText.includes(path), false);
  }
  const receipt = JSON.parse(receiptText);
  assert.equal(receipt.signing.signatureFiles.length, 5);
  assert.equal(receipt.gates.uploadAuthorized, false);
  assert.equal(receipt.gates.publicationAuthorized, false);
  assert.deepEqual(receipt.operations, {
    network: false,
    upload: false,
    publication: false,
  });

  const reopened = verifyIosRuntimeSignatureOverlay(common(fixture));
  assert.deepEqual(reopened, created);
});

test('registry overlay covers exactly four files and checks the full signature ledger', (t) => {
  const fixture = createFixture(t, true);
  const created = signIosRuntimeReleaseRoot({
    ...common(fixture),
    signPrimary: fakeSignature,
  });
  assert.equal(created.sourceFiles, 4);
  assert.equal(created.signatureFiles, 4);
  assert.equal(created.releaseReady, false);
  assert.deepEqual(verifyIosRuntimeSignatureOverlay(common(fixture)), created);
  unlinkSync(join(fixture.output, 'Runtime.podspec.asc'));
  assert.throws(
    () => verifyIosRuntimeSignatureOverlay(common(fixture)),
    /inventory/
  );
});

test('registry preparation rejects an unverified stage before any signing or output', (t) => {
  const { workspace } = createFixture(t, true);
  const root = join(workspace, 'ios');
  mkdirSync(root);
  const manifest = JSON.parse(
    readFileSync(
      join(
        PROJECT,
        'scripts/repository/cocoapods/ios-runtime-1.0.1-exact-current.json'
      )
    )
  );
  for (const name of manifest.primaryFiles)
    writeFileSync(join(root, name), 'invalid');
  writeFileSync(join(workspace, 'SHA256SUMS'), 'invalid');
  assert.throws(
    () =>
      execFileSync(
        process.execPath,
        [
          join(
            PROJECT,
            'scripts/repository/cocoapods/sign-ios-runtime-release-root.mjs'
          ),
          '--prepare-registry',
          root,
        ],
        { stdio: 'pipe', env: { PATH: process.env.PATH } }
      ),
    (error) => {
      assert.match(error.stderr.toString(), /registry stage ledger mismatch/);
      assert.equal(error.stdout.length, 0);
      return true;
    }
  );
});

test('registry signing rejects a substituted manifest or an unapproved draft', (t) => {
  const fixture = createFixture(t, true);
  const invoke = () =>
    signIosRuntimeReleaseRoot({
      ...common(fixture),
      signPrimary: () => assert.fail('must not sign'),
    });
  fixture.authorization.decision = 'not-approved';
  fixture.authorization.productionSigningAuthorized = false;
  fixture.expectedAuthorizationSha256 = fixture.writeAuthorization();
  assert.throws(invoke, /not approved/);
  fixture.manifest.fixtureOnly = false;
  assert.throws(invoke, /differs from the reviewed inputs/);
  assert.equal(existsSync(fixture.output), false);
});

test('authorization digest, identity, and authority mismatches fail closed', async (t) => {
  await t.test('separately supplied authorization digest', (subtest) => {
    const fixture = createFixture(subtest);
    assert.throws(
      () =>
        signIosRuntimeReleaseRoot({
          ...common(fixture, {
            expectedAuthorizationSha256: 'a'.repeat(64),
          }),
          signPrimary: fakeSignature,
        }),
      /separately supplied digest/u
    );
    assert.equal(existsSync(fixture.output), false);
  });

  await t.test('authorized signing fingerprint', (subtest) => {
    const fixture = createFixture(subtest);
    fixture.authorization.signingKeyFingerprint = 'A'.repeat(40);
    fixture.expectedAuthorizationSha256 = fixture.writeAuthorization();
    assert.throws(
      () =>
        signIosRuntimeReleaseRoot({
          ...common(fixture),
          expectedAuthorizationSha256: fixture.expectedAuthorizationSha256,
          signPrimary: fakeSignature,
        }),
      /does not match the authorization/u
    );
    assert.equal(existsSync(fixture.output), false);
  });

  await t.test('authorized release-root identity', (subtest) => {
    const fixture = createFixture(subtest);
    fixture.authorization.releaseRoot.archive.sha256 = 'b'.repeat(64);
    fixture.expectedAuthorizationSha256 = fixture.writeAuthorization();
    assert.throws(
      () =>
        signIosRuntimeReleaseRoot({
          ...common(fixture),
          expectedAuthorizationSha256: fixture.expectedAuthorizationSha256,
          signPrimary: fakeSignature,
        }),
      /authorization root archive identity mismatch/u
    );
    assert.equal(existsSync(fixture.output), false);
  });

  await t.test('frozen non-approving legal handoff', (subtest) => {
    const fixture = createFixture(subtest);
    fixture.authorization.legalReview.evidenceSha256 =
      'db38f49cf8c44156a3542ad6730085f73e739215a903d0516eaebfcded7decfe';
    fixture.expectedAuthorizationSha256 = fixture.writeAuthorization();
    assert.throws(
      () =>
        signIosRuntimeReleaseRoot({
          ...common(fixture),
          expectedAuthorizationSha256: fixture.expectedAuthorizationSha256,
          signPrimary: fakeSignature,
        }),
      /must not reuse the frozen non-approving legal handoff/u
    );
    assert.equal(existsSync(fixture.output), false);
  });

  await t.test('upload or publication authority', (subtest) => {
    const fixture = createFixture(subtest);
    fixture.authorization.externalOperations.uploadAuthorized = true;
    fixture.expectedAuthorizationSha256 = fixture.writeAuthorization();
    assert.throws(
      () =>
        signIosRuntimeReleaseRoot({
          ...common(fixture),
          expectedAuthorizationSha256: fixture.expectedAuthorizationSha256,
          signPrimary: fakeSignature,
        }),
      /requires upload and publication authorization to remain false/u
    );
    assert.equal(existsSync(fixture.output), false);
  });
});

test('empty release evidence fails even if its digest matches', (t) => {
  const fixture = createFixture(t, true);
  writeFileSync(fixture.releaseApprovalPath, '');
  fixture.authorization.releaseApproval.evidenceSha256 = sha256('');
  fixture.expectedAuthorizationSha256 = fixture.writeAuthorization();
  assert.throws(
    () =>
      signIosRuntimeReleaseRoot({
        ...common(fixture),
        signPrimary: () => assert.fail('must not sign'),
      }),
    /release approval evidence is empty/u
  );
  assert.equal(existsSync(fixture.output), false);
});

test('mutated and symlinked approval evidence fail before output creation', async (t) => {
  await t.test('mutated evidence', (subtest) => {
    const fixture = createFixture(subtest);
    writeFileSync(fixture.legalApprovalPath, 'mutated legal evidence\n');
    assert.throws(
      () =>
        signIosRuntimeReleaseRoot({
          ...common(fixture),
          signPrimary: fakeSignature,
        }),
      /does not match the authorization/u
    );
    assert.equal(existsSync(fixture.output), false);
  });

  await t.test('symlinked evidence', (subtest) => {
    const fixture = createFixture(subtest);
    const target = join(fixture.workspace, 'legal-target.txt');
    writeFileSync(target, 'legal approval fixture\n');
    unlinkSync(fixture.legalApprovalPath);
    symlinkSync(target, fixture.legalApprovalPath);
    assert.throws(
      () =>
        signIosRuntimeReleaseRoot({
          ...common(fixture),
          signPrimary: fakeSignature,
        }),
      /cannot open regular non-symlink file|not a regular file/u
    );
    assert.equal(existsSync(fixture.output), false);
  });
});

test('self-verification failure removes the temporary overlay', (t) => {
  const fixture = createFixture(t);
  let verifications = 0;
  assert.throws(
    () =>
      signIosRuntimeReleaseRoot({
        ...common(fixture, {
          signatureVerifier: (input) => {
            verifications += 1;
            if (verifications > 5) throw new Error('fixture reopen failure');
            verifyFakeSignature(input);
          },
        }),
        signPrimary: fakeSignature,
      }),
    /fixture reopen failure/u
  );
  assert.equal(verifications, 6);
  assert.equal(existsSync(fixture.output), false);
  assert.deepEqual(
    readdirSync(fixture.workspace).filter((name) =>
      name.startsWith('.overlay.prepare.')
    ),
    []
  );
});

test('independent reopen rejects approval evidence changed after signing', (t) => {
  const fixture = createFixture(t);
  signIosRuntimeReleaseRoot({
    ...common(fixture),
    signPrimary: fakeSignature,
  });
  writeFileSync(fixture.releaseApprovalPath, 'changed after signing\n');
  assert.throws(
    () => verifyIosRuntimeSignatureOverlay(common(fixture)),
    /does not match the authorization/u
  );
});

for (const registry of [false, true]) {
  test(`disposable GPG key signs and public-key-only reopen verifies ${registry ? 'registry' : 'legacy'} inputs`, (t) => {
    const fixture = createFixture(t, registry);
    const gpgHome = join(fixture.workspace, 'gnupg');
    const gpgWorkspace = join(fixture.workspace, 'gpg-work');
    mkdirSync(gpgHome, { mode: 0o700 });
    mkdirSync(gpgWorkspace);
    const previousGpgHome = process.env.GNUPGHOME;
    process.env.GNUPGHOME = gpgHome;
    try {
      execFileSync(
        'gpg',
        [
          '--batch',
          '--pinentry-mode',
          'loopback',
          '--passphrase',
          '',
          '--quick-generate-key',
          'Nitro File Viewer iOS fixture <fixture@example.invalid>',
          'ed25519',
          'sign',
          '0',
        ],
        {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
          timeout: 30_000,
          maxBuffer: 64 * 1024,
        }
      );
      const listing = execFileSync(
        'gpg',
        ['--batch', '--with-colons', '--fingerprint', '--list-secret-keys'],
        { encoding: 'utf8' }
      );
      const fingerprint = listing
        .split('\n')
        .find((line) => line.startsWith('fpr:'))
        .split(':')[9];
      assert.match(fingerprint, /^[A-F0-9]{40}$/u);
      fixture.authorization.signingKeyFingerprint = fingerprint;
      fixture.expectedAuthorizationSha256 = fixture.writeAuthorization();

      const signingAdapter = createGpgAdapter(fingerprint, gpgWorkspace);
      const created = signIosRuntimeReleaseRoot({
        ...common(fixture, {
          expectedAuthorizationSha256: fixture.expectedAuthorizationSha256,
          signerFingerprint: fingerprint,
          signatureVerifier: signingAdapter.verify,
        }),
        signPrimary: signingAdapter.sign,
      });
      assert.equal(created.signatureFiles, registry ? 4 : 5);

      const publicAdapter = createGpgAdapter(fingerprint, gpgWorkspace, {
        requireSecretKey: false,
      });
      const reopened = verifyIosRuntimeSignatureOverlay({
        ...common(fixture, {
          expectedAuthorizationSha256: fixture.expectedAuthorizationSha256,
          signerFingerprint: fingerprint,
          signatureVerifier: publicAdapter.verify,
        }),
      });
      assert.deepEqual(reopened, created);
    } finally {
      if (previousGpgHome === undefined) delete process.env.GNUPGHOME;
      else process.env.GNUPGHOME = previousGpgHome;
    }
  });
}
