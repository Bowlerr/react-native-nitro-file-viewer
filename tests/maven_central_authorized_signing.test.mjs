import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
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
import { dirname, join } from 'node:path';
import test from 'node:test';

import {
  createGpgAdapter,
  signPreparedCentralBundle,
  verifySignedCentralBundle,
  verifySignedCentralBundleAgainstPrepared,
} from '../scripts/repository/maven/sign-prepared-central-bundle.mjs';
import {
  createDeterministicZip,
  readZipEntries,
} from '../scripts/repository/maven/prepare-unsigned-pdfium-central-bundle.mjs';

const repositoryRoot = join(import.meta.dirname, '..');
const fingerprint = 'A'.repeat(40);

function sha(buffer, algorithm = 'sha256') {
  return createHash(algorithm).update(buffer).digest('hex');
}

function json(value) {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
}

function write(path, buffer) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, buffer);
}

function ledger(entries) {
  return Buffer.from(
    [...entries]
      .sort((left, right) => left.path.localeCompare(right.path, 'en'))
      .map(({ path, sha256 }) => `${sha256}  ${path}\n`)
      .join('')
  );
}

function fakeSignature({ path, primary, fingerprint: identity }) {
  return Buffer.from(
    [
      '-----BEGIN PGP SIGNATURE-----',
      `fixture:${identity}:${sha(Buffer.from(path))}:${sha(primary)}`,
      '-----END PGP SIGNATURE-----',
      '',
    ].join('\n')
  );
}

function verifyFakeSignature({
  path,
  primary,
  signature,
  fingerprint: identity,
}) {
  assert.deepEqual(
    signature,
    fakeSignature({ path, primary, fingerprint: identity })
  );
}

function createFixture() {
  const root = mkdtempSync(join(tmpdir(), 'nfv-central-signing.'));
  const coordinate = {
    group: 'dev.example',
    artifact: 'fixture-runtime',
    version: '1.0.0-rc.1',
  };
  coordinate.gav = `${coordinate.group}:${coordinate.artifact}:${coordinate.version}`;
  coordinate.path = 'dev/example/fixture-runtime/1.0.0-rc.1';
  coordinate.stem = `${coordinate.artifact}-${coordinate.version}`;
  const primaryNames = [
    `${coordinate.stem}.aar`,
    `${coordinate.stem}.pom`,
    `${coordinate.stem}.module`,
    `${coordinate.stem}-sbom.cdx.json`,
    `${coordinate.stem}-provenance.json`,
    `${coordinate.stem}-sources.jar`,
    `${coordinate.stem}-javadoc.jar`,
  ];
  const primaryBuffers = new Map(
    primaryNames.map((name) => [
      name,
      Buffer.from(`fixture primary: ${name}\n`),
    ])
  );
  const manifest = {
    schemaVersion: 1,
    fixtureOnly: true,
    sourceDateEpoch: 1577836800,
    coordinate,
    frozenState: { unsigned: true, nonPublishable: true },
    maven: {
      primaryArtifacts: primaryNames.slice(0, 5).map((name) => ({
        name,
        bytes: primaryBuffers.get(name).length,
        sha256: sha(primaryBuffers.get(name)),
      })),
    },
    legalReview: { handoff: { sha256: sha(Buffer.from('not approved')) } },
    output: {
      bundleName: `${coordinate.stem}-unsigned-central-bundle.zip`,
      publishedPrimaryCount: 7,
      bundleEntryCount: 35,
    },
  };
  const manifestSha256 = sha(json(manifest));
  const entries = new Map();
  for (const [name, primary] of primaryBuffers) {
    const path = `${coordinate.path}/${name}`;
    entries.set(path, primary);
    for (const [suffix, algorithm] of [
      ['md5', 'md5'],
      ['sha1', 'sha1'],
      ['sha256', 'sha256'],
      ['sha512', 'sha512'],
    ])
      entries.set(
        `${path}.${suffix}`,
        Buffer.from(`${sha(primary, algorithm)}\n`)
      );
  }
  const bundle = createDeterministicZip(entries);
  const preparedDirectory = join(root, 'prepared');
  mkdirSync(preparedDirectory);
  const receipt = json({
    schemaVersion: 1,
    status: 'UNSIGNED_NON_PUBLISHABLE',
    coordinate: coordinate.gav,
    bundle: { sha256: sha(bundle), bytes: bundle.length, entries: 35 },
    signing: { performed: false, identity: null, signatureEntries: 0 },
    gates: { productionSigned: false },
  });
  const preparedOutputs = new Map([
    [manifest.output.bundleName, bundle],
    [`${manifest.output.bundleName}.sha256`, Buffer.from(`${sha(bundle)}\n`)],
    [
      'bundle-entries.sha256',
      ledger(
        [...entries].map(([path, value]) => ({ path, sha256: sha(value) }))
      ),
    ],
    ['preparation-receipt.json', receipt],
  ]);
  for (const [name, buffer] of preparedOutputs)
    write(join(preparedDirectory, name), buffer);
  write(
    join(preparedDirectory, 'SHA256SUMS'),
    ledger(
      [...preparedOutputs].map(([path, buffer]) => ({
        path,
        sha256: sha(buffer),
      }))
    )
  );
  const receiptSha256 = sha(receipt);
  const legalApprovalEvidence = Buffer.from('approved legal evidence');
  const releaseApprovalEvidence = Buffer.from('approved release evidence');
  const legalApprovalPath = join(root, 'legal-approval.evidence');
  const releaseApprovalPath = join(root, 'release-approval.evidence');
  write(legalApprovalPath, legalApprovalEvidence);
  write(releaseApprovalPath, releaseApprovalEvidence);
  const authorization = {
    schemaVersion: 1,
    authorizationId: 'fixture-signing-approval-1',
    scope: 'maven-central-production-signing',
    decision: 'approved',
    productionSigningAuthorized: true,
    coordinate: coordinate.gav,
    exactManifestSha256: manifestSha256,
    unsignedBundleSha256: sha(bundle),
    unsignedPreparationReceiptSha256: receiptSha256,
    signingKeyFingerprint: fingerprint,
    legalReview: {
      decision: 'approved',
      evidenceSha256: sha(legalApprovalEvidence),
      approvedBy: 'Fixture Legal Reviewer',
      approvedAt: '2026-09-01T12:00:00.000Z',
    },
    releaseApproval: {
      decision: 'approved',
      evidenceSha256: sha(releaseApprovalEvidence),
      approvedBy: 'Fixture Release Reviewer',
      approvedAt: '2026-09-01T12:01:00.000Z',
    },
    externalOperations: {
      uploadAuthorized: false,
      publicationAuthorized: false,
    },
  };
  const authorizationPath = join(root, 'authorization.json');
  const authorizationBuffer = json(authorization);
  write(authorizationPath, authorizationBuffer);
  const preparedVerifier = ({ outputDirectory }) => {
    assert.deepEqual(
      readdirSync(outputDirectory).sort(),
      [
        'SHA256SUMS',
        'bundle-entries.sha256',
        manifest.output.bundleName,
        `${manifest.output.bundleName}.sha256`,
        'preparation-receipt.json',
      ].sort()
    );
    return { bundleSha256: sha(bundle), bundleEntries: 35 };
  };
  return {
    root,
    manifest,
    manifestSha256,
    preparedDirectory,
    preparedVerifier,
    authorization,
    authorizationPath,
    authorizationSha256: sha(authorizationBuffer),
    legalApprovalEvidence,
    legalApprovalPath,
    releaseApprovalEvidence,
    releaseApprovalPath,
    receiptSha256,
  };
}

function signOptions(fixture, outputDirectory) {
  return {
    manifest: fixture.manifest,
    manifestSha256: fixture.manifestSha256,
    preparedDirectory: fixture.preparedDirectory,
    authorizationPath: fixture.authorizationPath,
    expectedAuthorizationSha256: fixture.authorizationSha256,
    legalApprovalPath: fixture.legalApprovalPath,
    releaseApprovalPath: fixture.releaseApprovalPath,
    outputDirectory,
    signerFingerprint: fingerprint,
    signPrimary: fakeSignature,
    signatureVerifier: verifyFakeSignature,
    preparedVerifier: fixture.preparedVerifier,
    allowFixtureManifest: true,
  };
}

test('signing tool and deliberately non-authorizing example stay package-excluded', () => {
  const tool = readFileSync(
    join(
      repositoryRoot,
      'scripts/repository/maven/sign-prepared-central-bundle.mjs'
    ),
    'utf8'
  );
  const example = JSON.parse(
    readFileSync(
      join(
        repositoryRoot,
        'scripts/repository/maven/signing-authorization.example.json'
      )
    )
  );
  const packageFiles = JSON.stringify(
    JSON.parse(readFileSync(join(repositoryRoot, 'package.json'))).files
  );
  assert.equal(example.decision, 'not-approved');
  assert.equal(example.productionSigningAuthorized, false);
  assert.equal(example.externalOperations.uploadAuthorized, false);
  assert.match(tool, /CENTRAL_AUTH must be unset/u);
  assert.match(tool, /this tool never uploads/u);
  assert.doesNotMatch(packageFiles, /scripts\/repository/u);
});

test('authorized fixture signing is deterministic, independently verifiable, and remains non-publishable', () => {
  const fixture = createFixture();
  try {
    const outputA = join(fixture.root, 'signed-a');
    const outputB = join(fixture.root, 'signed-b');
    const first = signPreparedCentralBundle(signOptions(fixture, outputA));
    const second = signPreparedCentralBundle(signOptions(fixture, outputB));
    assert.deepEqual(first, second);
    for (const name of readdirSync(outputA)) {
      assert.deepEqual(
        readFileSync(join(outputA, name)),
        readFileSync(join(outputB, name))
      );
    }
    assert.deepEqual(
      verifySignedCentralBundle({
        manifest: fixture.manifest,
        manifestSha256: fixture.manifestSha256,
        authorization: fixture.authorization,
        authorizationSha256: fixture.authorizationSha256,
        legalApprovalPath: fixture.legalApprovalPath,
        releaseApprovalPath: fixture.releaseApprovalPath,
        outputDirectory: outputA,
        signatureVerifier: verifyFakeSignature,
        signerFingerprint: fingerprint,
        allowFixtureManifest: true,
      }),
      first
    );
    assert.deepEqual(
      verifySignedCentralBundleAgainstPrepared({
        manifest: fixture.manifest,
        manifestSha256: fixture.manifestSha256,
        preparedDirectory: fixture.preparedDirectory,
        authorizationPath: fixture.authorizationPath,
        expectedAuthorizationSha256: fixture.authorizationSha256,
        legalApprovalPath: fixture.legalApprovalPath,
        releaseApprovalPath: fixture.releaseApprovalPath,
        outputDirectory: outputA,
        signatureVerifier: verifyFakeSignature,
        signerFingerprint: fingerprint,
        preparedVerifier: fixture.preparedVerifier,
        allowFixtureManifest: true,
      }),
      first
    );
    const receipt = JSON.parse(
      readFileSync(join(outputA, 'signing-receipt.json'))
    );
    assert.equal(receipt.status, 'SIGNED_VALIDATION_ONLY_NON_PUBLISHABLE');
    assert.equal(receipt.signing.signatureEntries, 7);
    assert.equal(receipt.gates.productionSigned, true);
    assert.equal(receipt.gates.releaseReady, false);
    assert.equal(receipt.gates.uploadAuthorized, false);
    assert.equal(receipt.operations.network, false);
    assert.deepEqual(receipt.authorization.legalEvidence, {
      bytes: fixture.legalApprovalEvidence.length,
      sha256: sha(fixture.legalApprovalEvidence),
    });
    assert.deepEqual(receipt.authorization.releaseApprovalEvidence, {
      bytes: fixture.releaseApprovalEvidence.length,
      sha256: sha(fixture.releaseApprovalEvidence),
    });
    assert.equal(JSON.stringify(receipt).includes(fixture.root), false);
    const bundleName = fixture.manifest.output.bundleName.replace(
      '-unsigned-',
      '-signed-'
    );
    const entries = readZipEntries(readFileSync(join(outputA, bundleName)));
    assert.equal(entries.size, 42);
    assert.equal(
      [...entries.keys()].filter((name) => name.endsWith('.asc')).length,
      7
    );
  } finally {
    rmSync(fixture.root, { force: true, recursive: true });
  }
});

test('authorization, identity, legal-evidence, and immutable-input mismatches fail closed', () => {
  const cases = [
    {
      name: 'authorization digest',
      mutate: (fixture, options) => {
        options.expectedAuthorizationSha256 = '0'.repeat(64);
      },
      message: /separately supplied digest/u,
    },
    {
      name: 'signing identity',
      mutate: (fixture, options) => {
        options.signerFingerprint = 'B'.repeat(40);
      },
      message: /does not match the authorization/u,
    },
    {
      name: 'legal approval evidence mutation',
      mutate: (fixture) => {
        writeFileSync(
          fixture.legalApprovalPath,
          Buffer.from('mutated legal evidence')
        );
      },
      message: /legal review evidence SHA-256 does not match/u,
    },
    {
      name: 'release approval evidence mutation',
      mutate: (fixture) => {
        writeFileSync(
          fixture.releaseApprovalPath,
          Buffer.from('mutated release approval evidence')
        );
      },
      message: /release approval evidence SHA-256 does not match/u,
    },
    {
      name: 'empty legal evidence with a matching digest',
      mutate: (fixture, options) => {
        writeFileSync(fixture.legalApprovalPath, '');
        fixture.authorization.legalReview.evidenceSha256 = sha('');
        const buffer = json(fixture.authorization);
        writeFileSync(fixture.authorizationPath, buffer);
        options.expectedAuthorizationSha256 = sha(buffer);
      },
      message: /legal review evidence is empty/u,
    },
    {
      name: 'approval evidence symlink',
      mutate: (fixture) => {
        rmSync(fixture.legalApprovalPath);
        symlinkSync(fixture.releaseApprovalPath, fixture.legalApprovalPath);
      },
      message: /input is not a regular non-symlink file/u,
    },
    {
      name: 'non-approving legal handoff reuse',
      mutate: (fixture, options) => {
        const authorization = {
          ...fixture.authorization,
          legalReview: {
            ...fixture.authorization.legalReview,
            evidenceSha256: fixture.manifest.legalReview.handoff.sha256,
          },
        };
        const buffer = json(authorization);
        writeFileSync(fixture.authorizationPath, buffer);
        options.expectedAuthorizationSha256 = sha(buffer);
      },
      message: /must not reuse/u,
    },
    {
      name: 'unsigned bundle mutation',
      mutate: (fixture) => {
        writeFileSync(
          join(fixture.preparedDirectory, fixture.manifest.output.bundleName),
          Buffer.from('mutated')
        );
      },
      message: /sidecar mismatch/u,
    },
  ];
  for (const scenario of cases) {
    const fixture = createFixture();
    const output = join(
      fixture.root,
      `rejected-${scenario.name.replaceAll(' ', '-')}`
    );
    try {
      const options = signOptions(fixture, output);
      scenario.mutate(fixture, options);
      assert.throws(() => signPreparedCentralBundle(options), scenario.message);
      assert.equal(existsSync(output), false);
    } finally {
      rmSync(fixture.root, { force: true, recursive: true });
    }
  }
});

test('independent reopen rejects approval evidence changed after signing', () => {
  const fixture = createFixture();
  const output = join(fixture.root, 'signed-before-evidence-mutation');
  try {
    signPreparedCentralBundle(signOptions(fixture, output));
    writeFileSync(
      fixture.releaseApprovalPath,
      Buffer.from('changed after signing')
    );
    assert.throws(
      () =>
        verifySignedCentralBundleAgainstPrepared({
          manifest: fixture.manifest,
          manifestSha256: fixture.manifestSha256,
          preparedDirectory: fixture.preparedDirectory,
          authorizationPath: fixture.authorizationPath,
          expectedAuthorizationSha256: fixture.authorizationSha256,
          legalApprovalPath: fixture.legalApprovalPath,
          releaseApprovalPath: fixture.releaseApprovalPath,
          outputDirectory: output,
          signatureVerifier: verifyFakeSignature,
          signerFingerprint: fingerprint,
          preparedVerifier: fixture.preparedVerifier,
          allowFixtureManifest: true,
        }),
      /release approval evidence SHA-256 does not match/u
    );
  } finally {
    rmSync(fixture.root, { force: true, recursive: true });
  }
});

test('signature verification failure leaves no signed output', () => {
  const fixture = createFixture();
  const output = join(fixture.root, 'rejected-signature');
  try {
    const options = signOptions(fixture, output);
    options.signatureVerifier = () => {
      throw new Error('fixture invalid signature');
    };
    assert.throws(
      () => signPreparedCentralBundle(options),
      /invalid signature/u
    );
    assert.equal(existsSync(output), false);
  } finally {
    rmSync(fixture.root, { force: true, recursive: true });
  }
});

test(
  'GPG adapter signs and verifies only with its exact disposable fingerprint',
  { skip: spawnSync('gpg', ['--version']).status !== 0 },
  (context) => {
    const root = mkdtempSync(join('/tmp', 'nfv-central-gpg.'));
    const workspace = join(root, 'workspace');
    mkdirSync(workspace);
    const previousHome = process.env.GNUPGHOME;
    process.env.GNUPGHOME = root;
    try {
      const generated = spawnSync(
        'gpg',
        [
          '--batch',
          '--passphrase',
          '',
          '--quick-generate-key',
          'Nitro File Viewer signing fixture <signing-fixture@example.invalid>',
          'rsa2048',
          'sign',
          '1d',
        ],
        { encoding: 'utf8' }
      );
      if (
        generated.status !== 0 &&
        /failed to start gpg-agent/u.test(generated.stderr)
      ) {
        context.skip(
          'sandbox prevented the disposable gpg-agent from starting'
        );
        return;
      }
      assert.equal(generated.status, 0, generated.stderr);
      const listing = spawnSync(
        'gpg',
        ['--batch', '--with-colons', '--list-secret-keys'],
        { encoding: 'utf8' }
      );
      assert.equal(listing.status, 0, listing.stderr);
      const exactFingerprint = listing.stdout
        .split('\n')
        .find((line) => line.startsWith('fpr:'))
        ?.split(':')[9];
      assert.match(exactFingerprint, /^[A-F0-9]{40}$/u);
      const adapter = createGpgAdapter(exactFingerprint, workspace);
      const primary = Buffer.from('synthetic Maven primary\n');
      const path = 'dev/example/runtime/1.0.0/runtime-1.0.0.pom';
      const signature = adapter.sign({ path, primary });
      assert.match(signature.toString('utf8'), /BEGIN PGP SIGNATURE/u);
      adapter.verify({ path, primary, signature });
      const publicAdapter = createGpgAdapter(exactFingerprint, workspace, {
        requireSecretKey: false,
      });
      publicAdapter.verify({ path, primary, signature });
      assert.throws(
        () => publicAdapter.sign({ path, primary }),
        /verification only/u
      );
      assert.throws(
        () =>
          adapter.verify({
            path,
            primary: Buffer.from('tampered Maven primary\n'),
            signature,
          }),
        /Command failed/u
      );
      assert.deepEqual(readdirSync(workspace), []);
    } finally {
      if (previousHome === undefined) delete process.env.GNUPGHOME;
      else process.env.GNUPGHOME = previousHome;
      rmSync(root, { force: true, recursive: true });
    }
  }
);
