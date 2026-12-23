import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

import {
  acceptReleaseSizeBaseline,
  verifyReleaseSizeAcceptance,
} from '../scripts/repository/release/accept-release-size-baseline.mjs';
import { createGpgAdapter } from '../scripts/repository/maven/sign-prepared-central-bundle.mjs';
import { REQUIRED_SIZE_CATEGORIES } from '../scripts/verify-release-size-ceilings.mjs';

const PROJECT = resolve(import.meta.dirname, '..');
const FINGERPRINT = '0123456789ABCDEF0123456789ABCDEF01234567';

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function json(value) {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
}

function fakeSignature(primary, fingerprint = FINGERPRINT) {
  return Buffer.from(`fixture-signature:${fingerprint}:${sha256(primary)}\n`);
}

function verifyFakeSignature({ primary, signature, fingerprint }) {
  assert.deepEqual(signature, fakeSignature(primary, fingerprint));
}

function createFixture(t, release = '1.0.0-rc.1') {
  const workspace = mkdtempSync(join(tmpdir(), 'nfv-size-acceptance.'));
  const outputDirectory = join(workspace, 'accepted');
  const proposalPath = join(workspace, 'proposal.json');
  const candidatePath = join(workspace, 'candidate.json');
  const evidencePath = join(workspace, 'evidence.json');
  const authorizationPath = join(workspace, 'authorization.json');
  const authorizationSignaturePath = join(workspace, 'authorization.json.asc');
  t.after(() => rmSync(workspace, { recursive: true, force: true }));

  const proposal = {
    schemaVersion: 1,
    release,
    acceptance: {
      state: 'pending',
      acceptedBy: 'REPLACE_WITH_RELEASE_OWNER',
      acceptedAt: 'REPLACE_WITH_CANONICAL_UTC_TIMESTAMP',
      evidenceSha256: 'REPLACE_WITH_FINAL_SCHEMA_V2_EVIDENCE_SHA256',
    },
    maximumGrowthBasisPoints: 500,
    artifacts: REQUIRED_SIZE_CATEGORIES.map((category, index) => ({
      id: category,
      category,
      bytes: 1000 + index,
      sha256: String(index + 1).padStart(64, '0'),
      maximumBytes: Math.floor((1000 + index) * 1.05),
    })),
  };
  const candidate = {
    schemaVersion: 1,
    release: proposal.release,
    generatedAt: '2026-09-04T12:00:00.000Z',
    artifacts: proposal.artifacts.map(({ maximumBytes: _, ...artifact }) => ({
      ...artifact,
      path: `artifacts/${artifact.id}`,
      measurement: artifact.category === 'ios-app-bundle' ? 'tree' : 'file',
    })),
  };
  const byCategory = new Map(
    proposal.artifacts.map((artifact) => [artifact.category, artifact])
  );
  const evidence = {
    schemaVersion: 4,
    release: proposal.release,
    status: 'HOLD_EXACT_FIXTURE',
    frozenPackage: { sha256: byCategory.get('npm-package').sha256 },
    androidNative: {
      libreOffice: { aarSha256: byCategory.get('android-runtime-aar').sha256 },
    },
    rn087Android: {
      apk: { sha256: byCategory.get('android-release-apk').sha256 },
      aab: { sha256: byCategory.get('android-release-aab').sha256 },
    },
    iosNative: { archiveSha256: byCategory.get('ios-runtime-archive').sha256 },
    publicationApproved: false,
  };
  const proposalBuffer = json(proposal);
  const candidateBuffer = json(candidate);
  const evidenceBuffer = json(evidence);
  const authorization = {
    schemaVersion: 1,
    authorizationId: 'fixture-approved-size-baseline',
    scope: 'release-size-baseline-acceptance',
    decision: 'approved',
    release: proposal.release,
    acceptedBy: 'Fixture Release Owner',
    acceptedAt: '2026-09-04T12:30:00.000Z',
    signingKeyFingerprint: FINGERPRINT,
    proposalSha256: sha256(proposalBuffer),
    candidateManifestSha256: sha256(candidateBuffer),
    finalEvidenceSha256: sha256(evidenceBuffer),
    maximumGrowthBasisPoints: 500,
    artifactCount: 9,
    externalOperations: {
      uploadAuthorized: false,
      publicationAuthorized: false,
    },
  };
  writeFileSync(proposalPath, proposalBuffer);
  writeFileSync(candidatePath, candidateBuffer);
  writeFileSync(evidencePath, evidenceBuffer);

  const writeAuthorization = () => {
    const buffer = json(authorization);
    writeFileSync(authorizationPath, buffer);
    writeFileSync(authorizationSignaturePath, fakeSignature(buffer));
    return sha256(buffer);
  };
  const expectedAuthorizationSha256 = writeAuthorization();
  return {
    workspace,
    outputDirectory,
    proposalPath,
    candidatePath,
    evidencePath,
    authorizationPath,
    authorizationSignaturePath,
    proposal,
    candidate,
    evidence,
    authorization,
    writeAuthorization,
    expectedAuthorizationSha256,
  };
}

function common(fixture, overrides = {}) {
  return {
    proposalPath: fixture.proposalPath,
    candidatePath: fixture.candidatePath,
    evidencePath: fixture.evidencePath,
    authorizationPath: fixture.authorizationPath,
    authorizationSignaturePath: fixture.authorizationSignaturePath,
    expectedAuthorizationSha256: fixture.expectedAuthorizationSha256,
    ownerFingerprint: FINGERPRINT,
    outputDirectory: fixture.outputDirectory,
    signatureVerifier: verifyFakeSignature,
    ...overrides,
  };
}

test('checked-in example is non-approving and tooling is package-excluded', () => {
  const example = JSON.parse(
    readFileSync(
      join(
        PROJECT,
        'scripts/repository/release/size-acceptance-authorization.example.json'
      )
    )
  );
  assert.equal(example.decision, 'not-approved');
  assert.equal(example.acceptedBy, null);
  assert.equal(example.acceptedAt, null);
  assert.equal(example.signingKeyFingerprint, null);
  assert.equal(example.finalEvidenceSha256, null);
  assert.equal(example.externalOperations.uploadAuthorized, false);
  assert.equal(example.externalOperations.publicationAuthorized, false);
  const packageJson = JSON.parse(readFileSync(join(PROJECT, 'package.json')));
  assert.equal(
    packageJson.files.some((entry) => entry.includes('scripts/repository')),
    false
  );
});

test('creates and independently reopens an authenticated non-publishing baseline', (t) => {
  const fixture = createFixture(t);
  const result = acceptReleaseSizeBaseline(common(fixture));
  assert.equal(result.status, 'ACCEPTED_SIZE_BASELINE_NON_PUBLISHING');
  assert.equal(result.acceptedBy, 'Fixture Release Owner');
  assert.equal(result.signatureVerified, true);
  assert.equal(result.publicationAuthorized, false);
  assert.deepEqual(readdirSync(fixture.outputDirectory).sort(), [
    'SHA256SUMS',
    'acceptance-authorization.json',
    'acceptance-authorization.json.asc',
    'acceptance-receipt.json',
    'accepted-size-baseline.json',
  ]);
  const baseline = JSON.parse(
    readFileSync(join(fixture.outputDirectory, 'accepted-size-baseline.json'))
  );
  assert.deepEqual(baseline.acceptance, {
    state: 'accepted',
    acceptedBy: 'Fixture Release Owner',
    acceptedAt: '2026-09-04T12:30:00.000Z',
    evidenceSha256: sha256(json(fixture.evidence)),
  });
  assert.deepEqual(verifyReleaseSizeAcceptance(common(fixture)), result);
});

test('1.0.1 fixture preserves owner verification and publication restrictions', (t) => {
  const fixture = createFixture(t, '1.0.1');
  const result = acceptReleaseSizeBaseline(common(fixture));
  assert.equal(result.release, '1.0.1');
  assert.equal(result.signatureVerified, true);
  assert.equal(result.publicationAuthorized, false);
  assert.deepEqual(verifyReleaseSizeAcceptance(common(fixture)), result);

  writeFileSync(fixture.authorizationSignaturePath, 'invalid signature\n');
  assert.throws(
    () => verifyReleaseSizeAcceptance(common(fixture)),
    assert.AssertionError
  );
});

test('1.0.1 rejects legacy candidate, evidence and owner authorization', (t) => {
  for (const field of ['candidate', 'evidence', 'authorization']) {
    const fixture = createFixture(t, '1.0.1');
    fixture[field].release = '1.0.0-rc.1';
    if (field === 'authorization') {
      fixture.expectedAuthorizationSha256 = fixture.writeAuthorization();
    } else {
      writeFileSync(fixture[`${field}Path`], json(fixture[field]));
    }
    assert.throws(
      () => acceptReleaseSizeBaseline(common(fixture)),
      /release mismatch/u
    );
    assert.equal(existsSync(fixture.outputDirectory), false);
  }
});

test('1.0.1 size proposals cannot grant extra npm headroom', (t) => {
  const fixture = createFixture(t, '1.0.1');
  const npm = fixture.proposal.artifacts.find(
    ({ category }) => category === 'npm-package'
  );
  npm.bytes = 576 * 1024;
  npm.maximumBytes = npm.bytes + 1;
  writeFileSync(fixture.proposalPath, json(fixture.proposal));
  assert.throws(
    () => acceptReleaseSizeBaseline(common(fixture)),
    /fixed 576 KiB contract/u
  );
  assert.equal(existsSync(fixture.outputDirectory), false);
});

test('rejects unapproved, changed, or incorrectly signed authorization', async (t) => {
  await t.test('unapproved decision', (subtest) => {
    const fixture = createFixture(subtest);
    fixture.authorization.decision = 'not-approved';
    const digest = fixture.writeAuthorization();
    assert.throws(
      () =>
        acceptReleaseSizeBaseline(
          common(fixture, { expectedAuthorizationSha256: digest })
        ),
      /size acceptance is not approved/u
    );
  });
  await t.test('changed authorization', (subtest) => {
    const fixture = createFixture(subtest);
    fixture.authorization.acceptedBy = 'Changed Owner';
    fixture.writeAuthorization();
    assert.throws(
      () => acceptReleaseSizeBaseline(common(fixture)),
      /authorization SHA-256 mismatch/u
    );
  });
  await t.test('invalid signature', (subtest) => {
    const fixture = createFixture(subtest);
    writeFileSync(fixture.authorizationSignaturePath, 'invalid signature\n');
    assert.throws(
      () => acceptReleaseSizeBaseline(common(fixture)),
      assert.AssertionError
    );
  });
});

test('rejects proposal, candidate, and final-evidence identity drift', async (t) => {
  await t.test('proposal no longer pending', (subtest) => {
    const fixture = createFixture(subtest);
    fixture.proposal.acceptance.state = 'accepted';
    writeFileSync(fixture.proposalPath, json(fixture.proposal));
    assert.throws(
      () => acceptReleaseSizeBaseline(common(fixture)),
      /proposal must remain pending/u
    );
  });
  await t.test('candidate drift', (subtest) => {
    const fixture = createFixture(subtest);
    fixture.candidate.artifacts[0].sha256 = 'f'.repeat(64);
    writeFileSync(fixture.candidatePath, json(fixture.candidate));
    assert.throws(
      () => acceptReleaseSizeBaseline(common(fixture)),
      /npm-package SHA-256 mismatch/u
    );
  });
  await t.test('final evidence drift', (subtest) => {
    const fixture = createFixture(subtest);
    fixture.evidence.frozenPackage.sha256 = 'f'.repeat(64);
    writeFileSync(fixture.evidencePath, json(fixture.evidence));
    assert.throws(
      () => acceptReleaseSizeBaseline(common(fixture)),
      /final evidence npm-package mismatch/u
    );
  });
});

test('rejects symlinked inputs, existing outputs, and reopened output drift', async (t) => {
  await t.test('symlinked proposal', (subtest) => {
    const fixture = createFixture(subtest);
    const real = join(fixture.workspace, 'real-proposal.json');
    writeFileSync(real, readFileSync(fixture.proposalPath));
    rmSync(fixture.proposalPath);
    symlinkSync(real, fixture.proposalPath);
    assert.throws(
      () => acceptReleaseSizeBaseline(common(fixture)),
      /cannot open regular non-symlink file/u
    );
  });
  await t.test('existing output', (subtest) => {
    const fixture = createFixture(subtest);
    mkdirSync(fixture.outputDirectory);
    assert.throws(
      () => acceptReleaseSizeBaseline(common(fixture)),
      /output already exists/u
    );
  });
  await t.test('reopened output drift', (subtest) => {
    const fixture = createFixture(subtest);
    acceptReleaseSizeBaseline(common(fixture));
    writeFileSync(
      join(fixture.outputDirectory, 'unexpected.txt'),
      'unexpected\n'
    );
    assert.throws(
      () => verifyReleaseSizeAcceptance(common(fixture)),
      /inventory mismatch/u
    );
    assert.equal(existsSync(fixture.outputDirectory), true);
  });
});

test('CLI contract is local, public-key-only, and requires pinned authorization', () => {
  const script = readFileSync(
    join(
      PROJECT,
      'scripts/repository/release/accept-release-size-baseline.mjs'
    ),
    'utf8'
  );
  const gpgAdapter = readFileSync(
    join(PROJECT, 'scripts/repository/maven/sign-prepared-central-bundle.mjs'),
    'utf8'
  );
  for (const text of [
    'NFV_RELEASE_SIZE_OWNER_GPG_FINGERPRINT',
    'NFV_RELEASE_SIZE_ACCEPTANCE_AUTHORIZATION_SHA256',
    'requireSecretKey: false',
    'publicationAuthorized: false',
    'uploadPerformed: false',
    'networkUsed: false',
  ]) {
    assert.ok(script.includes(text), `missing CLI guard: ${text}`);
  }
  for (const text of ['fetch(', 'curl', 'https://', 'http://']) {
    assert.equal(
      script.includes(text),
      false,
      `unexpected network surface: ${text}`
    );
  }
  assert.ok(gpgAdapter.includes("'--no-auto-key-retrieve'"));
});

test(
  'a detached disposable-key authorization creates and publicly reopens the packet',
  { skip: spawnSync('gpg', ['--version']).status !== 0 },
  (t) => {
    const fixture = createFixture(t);
    const gpgHome = join(fixture.workspace, 'gnupg');
    const gpgWorkspace = join(fixture.workspace, 'gpg-work');
    mkdirSync(gpgHome, { mode: 0o700 });
    mkdirSync(gpgWorkspace);
    const previousGpgHome = process.env.GNUPGHOME;
    process.env.GNUPGHOME = gpgHome;
    try {
      const generated = spawnSync(
        'gpg',
        [
          '--batch',
          '--pinentry-mode',
          'loopback',
          '--passphrase',
          '',
          '--quick-generate-key',
          'Nitro File Viewer size owner fixture <size-owner@example.invalid>',
          'ed25519',
          'sign',
          '0',
        ],
        { encoding: 'utf8' }
      );
      if (
        generated.status !== 0 &&
        /gpg-agent|operation not permitted|permission denied/iu.test(
          generated.stderr
        )
      ) {
        t.skip('sandbox prevented the disposable gpg-agent from starting');
        return;
      }
      assert.equal(generated.status, 0, generated.stderr);
      const listing = execFileSync(
        'gpg',
        ['--batch', '--with-colons', '--fingerprint', '--list-secret-keys'],
        { encoding: 'utf8' }
      );
      const fingerprint = listing
        .split('\n')
        .find((line) => line.startsWith('fpr:'))
        ?.split(':')[9];
      assert.match(fingerprint, /^[A-F0-9]{40}$/u);
      fixture.authorization.signingKeyFingerprint = fingerprint;
      const authorizationBuffer = json(fixture.authorization);
      writeFileSync(fixture.authorizationPath, authorizationBuffer);
      execFileSync(
        'gpg',
        [
          '--batch',
          '--yes',
          '--no-auto-key-retrieve',
          '--auto-key-locate',
          'clear',
          '--armor',
          '--local-user',
          `${fingerprint}!`,
          '--detach-sign',
          '--output',
          fixture.authorizationSignaturePath,
          fixture.authorizationPath,
        ],
        { stdio: 'ignore' }
      );
      const publicAdapter = createGpgAdapter(fingerprint, gpgWorkspace, {
        requireSecretKey: false,
      });
      const options = common(fixture, {
        expectedAuthorizationSha256: sha256(authorizationBuffer),
        ownerFingerprint: fingerprint,
        signatureVerifier: publicAdapter.verify,
      });
      const created = acceptReleaseSizeBaseline(options);
      assert.equal(created.signatureVerified, true);
      assert.equal(created.publicationAuthorized, false);
      assert.deepEqual(verifyReleaseSizeAcceptance(options), created);
    } finally {
      if (previousGpgHome === undefined) delete process.env.GNUPGHOME;
      else process.env.GNUPGHOME = previousGpgHome;
    }
  }
);
