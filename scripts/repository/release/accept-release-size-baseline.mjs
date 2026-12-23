#!/usr/bin/env node

import { createHash } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import {
  closeSync,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  MAXIMUM_NPM_PACKAGE_BYTES,
  REQUIRED_SIZE_CATEGORIES,
  SIZE_BASELINE_RELEASES,
  validateSizeCeilingManifests,
} from '../../verify-release-size-ceilings.mjs';
import { createGpgAdapter } from '../maven/sign-prepared-central-bundle.mjs';

const AUTHORIZATION_SCOPE = 'release-size-baseline-acceptance';
const ACCEPTED_BASELINE_NAME = 'accepted-size-baseline.json';
const AUTHORIZATION_NAME = 'acceptance-authorization.json';
const AUTHORIZATION_SIGNATURE_NAME = 'acceptance-authorization.json.asc';
const RECEIPT_NAME = 'acceptance-receipt.json';
const LEDGER_NAME = 'SHA256SUMS';
const OUTPUT_NAMES = [
  ACCEPTED_BASELINE_NAME,
  AUTHORIZATION_NAME,
  AUTHORIZATION_SIGNATURE_NAME,
  RECEIPT_NAME,
  LEDGER_NAME,
];
const MAXIMUM_INPUT_BYTES = 1024 * 1024;
const SHA256_PATTERN = /^[a-f0-9]{64}$/u;
const FINGERPRINT_PATTERN = /^[A-F0-9]{40}$/u;

function invariant(condition, message) {
  if (!condition) throw new Error(message);
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function canonicalJson(value) {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
}

function isCanonicalTimestamp(value) {
  if (typeof value !== 'string') return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value;
}

function assertAbsolute(path, label) {
  invariant(
    typeof path === 'string' && isAbsolute(path),
    `${label} must be absolute`
  );
}

function assertSha256(value, label) {
  invariant(
    typeof value === 'string' && SHA256_PATTERN.test(value),
    `${label} must be a lowercase SHA-256`
  );
}

function assertFingerprint(value, label = 'release-owner fingerprint') {
  invariant(
    typeof value === 'string' && FINGERPRINT_PATTERN.test(value),
    `${label} must be a full uppercase 40-hex fingerprint`
  );
}

function inspectRegularFile(path, capture = false) {
  const noFollow = fsConstants.O_NOFOLLOW ?? 0;
  let descriptor;
  try {
    descriptor = openSync(path, fsConstants.O_RDONLY | noFollow);
  } catch (error) {
    throw new Error(
      `cannot open regular non-symlink file ${path}: ${error.message}`
    );
  }
  try {
    const before = fstatSync(descriptor);
    invariant(before.isFile(), `input is not a regular file: ${path}`);
    invariant(
      before.size <= MAXIMUM_INPUT_BYTES,
      `input exceeds ${MAXIMUM_INPUT_BYTES} bytes: ${path}`
    );
    const hasher = createHash('sha256');
    const chunks = [];
    const block = Buffer.allocUnsafe(64 * 1024);
    let position = 0;
    while (position < before.size) {
      const length = readSync(
        descriptor,
        block,
        0,
        Math.min(block.length, before.size - position),
        position
      );
      invariant(length > 0, `unexpected EOF while reading ${path}`);
      const chunk = block.subarray(0, length);
      hasher.update(chunk);
      if (capture) chunks.push(Buffer.from(chunk));
      position += length;
    }
    const after = fstatSync(descriptor);
    invariant(
      before.dev === after.dev &&
        before.ino === after.ino &&
        before.size === after.size &&
        before.mtimeMs === after.mtimeMs,
      `input changed while it was read: ${path}`
    );
    return {
      buffer: capture ? Buffer.concat(chunks, before.size) : undefined,
      bytes: before.size,
      sha256: hasher.digest('hex'),
    };
  } finally {
    closeSync(descriptor);
  }
}

function parseJson(buffer, label) {
  try {
    return JSON.parse(buffer.toString('utf8'));
  } catch (error) {
    throw new Error(`${label} is not valid JSON: ${error.message}`);
  }
}

function assertExactKeys(value, keys, label) {
  invariant(
    value !== null && typeof value === 'object' && !Array.isArray(value),
    `${label} must be an object`
  );
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  invariant(
    actual.length === expected.length &&
      actual.every((key, index) => key === expected[index]),
    `${label} keys mismatch`
  );
}

function validateProposal(proposal) {
  assertExactKeys(
    proposal,
    [
      'schemaVersion',
      'release',
      'acceptance',
      'maximumGrowthBasisPoints',
      'artifacts',
    ],
    'proposal'
  );
  invariant(proposal.schemaVersion === 1, 'proposal schema must equal 1');
  invariant(
    SIZE_BASELINE_RELEASES.includes(proposal.release),
    'proposal release must equal 1.0.0-rc.1 or 1.0.1'
  );
  invariant(
    proposal.maximumGrowthBasisPoints >= 0 &&
      proposal.maximumGrowthBasisPoints <= 500,
    'proposal growth must be from 0 through 500 basis points'
  );
  assertExactKeys(
    proposal.acceptance,
    ['state', 'acceptedBy', 'acceptedAt', 'evidenceSha256'],
    'proposal.acceptance'
  );
  invariant(
    proposal.acceptance.state === 'pending',
    'proposal must remain pending'
  );
  invariant(
    Array.isArray(proposal.artifacts) &&
      proposal.artifacts.length === REQUIRED_SIZE_CATEGORIES.length,
    `proposal must contain exactly ${REQUIRED_SIZE_CATEGORIES.length} artifacts`
  );
  const ids = new Set();
  const categories = new Set();
  for (const artifact of proposal.artifacts) {
    assertExactKeys(
      artifact,
      ['id', 'category', 'bytes', 'sha256', 'maximumBytes'],
      'proposal artifact'
    );
    invariant(
      typeof artifact.id === 'string' && artifact.id.length > 0,
      'proposal artifact ID is invalid'
    );
    invariant(
      !ids.has(artifact.id),
      `duplicate proposal artifact ID: ${artifact.id}`
    );
    ids.add(artifact.id);
    invariant(
      REQUIRED_SIZE_CATEGORIES.includes(artifact.category),
      `invalid proposal category: ${artifact.category}`
    );
    categories.add(artifact.category);
    invariant(
      Number.isSafeInteger(artifact.bytes) && artifact.bytes > 0,
      `${artifact.id} bytes are invalid`
    );
    invariant(
      Number.isSafeInteger(artifact.maximumBytes) &&
        artifact.maximumBytes >= artifact.bytes,
      `${artifact.id} maximum bytes are invalid`
    );
    assertSha256(artifact.sha256, `${artifact.id} SHA-256`);
    const maximumAllowed = Number(
      (BigInt(artifact.bytes) *
        BigInt(10_000 + proposal.maximumGrowthBasisPoints)) /
        10_000n
    );
    invariant(
      artifact.maximumBytes <= maximumAllowed,
      `${artifact.id} maximum exceeds the approved growth cap`
    );
  }
  invariant(
    REQUIRED_SIZE_CATEGORIES.every((category) => categories.has(category)),
    'proposal category inventory mismatch'
  );
  const npm = proposal.artifacts.find(
    ({ category }) => category === 'npm-package'
  );
  invariant(
    npm.maximumBytes <= MAXIMUM_NPM_PACKAGE_BYTES,
    'npm ceiling exceeds the fixed 576 KiB contract'
  );
}

function validateCandidateBinding(proposal, candidate) {
  invariant(candidate?.schemaVersion === 1, 'candidate schema must equal 1');
  invariant(
    candidate.release === proposal.release,
    'candidate release mismatch'
  );
  invariant(
    Array.isArray(candidate.artifacts),
    'candidate artifacts are missing'
  );
  const candidates = new Map(
    candidate.artifacts.map((artifact) => [artifact.id, artifact])
  );
  invariant(
    candidates.size === proposal.artifacts.length,
    'candidate artifact inventory mismatch'
  );
  for (const artifact of proposal.artifacts) {
    const candidateArtifact = candidates.get(artifact.id);
    invariant(candidateArtifact, `candidate is missing ${artifact.id}`);
    invariant(
      candidateArtifact.category === artifact.category,
      `${artifact.id} category mismatch`
    );
    invariant(
      candidateArtifact.bytes === artifact.bytes,
      `${artifact.id} byte count mismatch`
    );
    invariant(
      candidateArtifact.sha256 === artifact.sha256,
      `${artifact.id} SHA-256 mismatch`
    );
  }
}

function findArtifact(proposal, category) {
  const artifact = proposal.artifacts.find(
    (candidate) => candidate.category === category
  );
  invariant(artifact, `proposal is missing ${category}`);
  return artifact;
}

function validateEvidenceBinding(proposal, evidence) {
  invariant(
    Number.isInteger(evidence?.schemaVersion) && evidence.schemaVersion >= 2,
    'final evidence must use schema version 2 or newer'
  );
  invariant(
    evidence.release === proposal.release,
    'final evidence release mismatch'
  );
  const expected = {
    'npm-package': evidence.frozenPackage?.sha256,
    'android-runtime-aar': evidence.androidNative?.libreOffice?.aarSha256,
    'android-release-apk': evidence.rn087Android?.apk?.sha256,
    'android-release-aab': evidence.rn087Android?.aab?.sha256,
    'ios-runtime-archive': evidence.iosNative?.archiveSha256,
  };
  for (const [category, digest] of Object.entries(expected)) {
    invariant(
      findArtifact(proposal, category).sha256 === digest,
      `final evidence ${category} mismatch`
    );
  }
  invariant(
    evidence.publicationApproved === false,
    'size acceptance cannot consume publication-approved evidence'
  );
}

function validateAuthorization({
  authorization,
  authorizationSha256,
  expectedAuthorizationSha256,
  proposalSha256,
  candidateSha256,
  evidenceSha256,
  ownerFingerprint,
  proposal,
}) {
  assertSha256(expectedAuthorizationSha256, 'expected authorization SHA-256');
  invariant(
    authorizationSha256 === expectedAuthorizationSha256,
    'authorization SHA-256 mismatch'
  );
  assertExactKeys(
    authorization,
    [
      'schemaVersion',
      'authorizationId',
      'scope',
      'decision',
      'release',
      'acceptedBy',
      'acceptedAt',
      'signingKeyFingerprint',
      'proposalSha256',
      'candidateManifestSha256',
      'finalEvidenceSha256',
      'maximumGrowthBasisPoints',
      'artifactCount',
      'externalOperations',
    ],
    'authorization'
  );
  invariant(
    authorization.schemaVersion === 1,
    'authorization schema must equal 1'
  );
  invariant(
    typeof authorization.authorizationId === 'string' &&
      authorization.authorizationId.trim().length > 0,
    'authorization ID is required'
  );
  invariant(
    authorization.scope === AUTHORIZATION_SCOPE,
    'authorization scope mismatch'
  );
  invariant(
    authorization.decision === 'approved',
    'size acceptance is not approved'
  );
  invariant(
    authorization.release === proposal.release,
    'authorization release mismatch'
  );
  invariant(
    typeof authorization.acceptedBy === 'string' &&
      authorization.acceptedBy.trim().length > 0,
    'release owner is required'
  );
  invariant(
    isCanonicalTimestamp(authorization.acceptedAt),
    'acceptance timestamp is invalid'
  );
  assertFingerprint(ownerFingerprint);
  invariant(
    authorization.signingKeyFingerprint === ownerFingerprint,
    'release-owner fingerprint mismatch'
  );
  invariant(
    authorization.proposalSha256 === proposalSha256,
    'authorization proposal SHA-256 mismatch'
  );
  invariant(
    authorization.candidateManifestSha256 === candidateSha256,
    'authorization candidate SHA-256 mismatch'
  );
  invariant(
    authorization.finalEvidenceSha256 === evidenceSha256,
    'authorization final-evidence SHA-256 mismatch'
  );
  invariant(
    authorization.maximumGrowthBasisPoints ===
      proposal.maximumGrowthBasisPoints,
    'authorization growth cap mismatch'
  );
  invariant(
    authorization.artifactCount === proposal.artifacts.length,
    'authorization artifact count mismatch'
  );
  invariant(
    authorization.externalOperations?.uploadAuthorized === false &&
      authorization.externalOperations?.publicationAuthorized === false,
    'size acceptance must not authorize upload or publication'
  );
}

function acceptedBaseline(proposal, authorization, evidenceSha256) {
  return {
    ...proposal,
    acceptance: {
      state: 'accepted',
      acceptedBy: authorization.acceptedBy,
      acceptedAt: authorization.acceptedAt,
      evidenceSha256,
    },
  };
}

function outputLedger(entries) {
  return Buffer.from(
    [...entries]
      .sort(([left], [right]) => left.localeCompare(right, 'en'))
      .map(([name, buffer]) => `${sha256(buffer)}  ${name}\n`)
      .join('')
  );
}

function expectedInventory(directory) {
  const entries = readdirSync(directory, { withFileTypes: true });
  invariant(
    entries.every((entry) => entry.isFile()),
    'acceptance packet contains a non-regular entry'
  );
  const names = entries.map(({ name }) => name).sort();
  invariant(
    names.length === OUTPUT_NAMES.length &&
      names.every((name, index) => name === [...OUTPUT_NAMES].sort()[index]),
    'acceptance packet inventory mismatch'
  );
}

function parseLedger(buffer) {
  const text = buffer.toString('utf8');
  invariant(text.endsWith('\n'), 'acceptance ledger must end with a newline');
  const records = text
    .slice(0, -1)
    .split('\n')
    .map((line) => {
      const match = /^([a-f0-9]{64})  ([A-Za-z0-9._-]+)$/u.exec(line);
      invariant(match, 'acceptance ledger line is malformed');
      return { sha256: match[1], name: match[2] };
    });
  invariant(
    records.length === OUTPUT_NAMES.length - 1,
    'acceptance ledger entry count mismatch'
  );
  const names = records.map(({ name }) => name).sort();
  const expected = OUTPUT_NAMES.filter((name) => name !== LEDGER_NAME).sort();
  invariant(
    names.length === new Set(names).size &&
      names.every((name, index) => name === expected[index]),
    'acceptance ledger inventory mismatch'
  );
  return records;
}

function readInputs(options) {
  for (const [path, label] of [
    [options.proposalPath, 'proposal path'],
    [options.candidatePath, 'candidate path'],
    [options.evidencePath, 'final evidence path'],
    [options.authorizationPath, 'authorization path'],
    [options.authorizationSignaturePath, 'authorization signature path'],
  ]) {
    assertAbsolute(path, label);
  }
  const proposalFile = inspectRegularFile(options.proposalPath, true);
  const candidateFile = inspectRegularFile(options.candidatePath, true);
  const evidenceFile = inspectRegularFile(options.evidencePath, true);
  const authorizationFile = inspectRegularFile(options.authorizationPath, true);
  const signatureFile = inspectRegularFile(
    options.authorizationSignaturePath,
    true
  );
  const proposal = parseJson(proposalFile.buffer, 'size proposal');
  const candidate = parseJson(candidateFile.buffer, 'candidate size manifest');
  const evidence = parseJson(evidenceFile.buffer, 'final evidence');
  const authorization = parseJson(
    authorizationFile.buffer,
    'size acceptance authorization'
  );
  validateProposal(proposal);
  validateCandidateBinding(proposal, candidate);
  validateEvidenceBinding(proposal, evidence);
  validateAuthorization({
    authorization,
    authorizationSha256: authorizationFile.sha256,
    expectedAuthorizationSha256: options.expectedAuthorizationSha256,
    proposalSha256: proposalFile.sha256,
    candidateSha256: candidateFile.sha256,
    evidenceSha256: evidenceFile.sha256,
    ownerFingerprint: options.ownerFingerprint,
    proposal,
  });
  invariant(
    typeof options.signatureVerifier === 'function',
    'signature verifier is required'
  );
  options.signatureVerifier({
    path: AUTHORIZATION_NAME,
    primary: authorizationFile.buffer,
    signature: signatureFile.buffer,
    fingerprint: options.ownerFingerprint,
  });
  const baseline = acceptedBaseline(
    proposal,
    authorization,
    evidenceFile.sha256
  );
  const errors = validateSizeCeilingManifests(baseline, candidate);
  invariant(
    errors.length === 0,
    `accepted baseline is invalid: ${errors.join('; ')}`
  );
  return {
    proposalFile,
    candidateFile,
    evidenceFile,
    authorizationFile,
    signatureFile,
    proposal,
    candidate,
    authorization,
    baseline,
  };
}

export function verifyReleaseSizeAcceptance(options) {
  assertAbsolute(options.outputDirectory, 'acceptance output directory');
  const outputStat = lstatSync(options.outputDirectory);
  invariant(
    outputStat.isDirectory() && !outputStat.isSymbolicLink(),
    'acceptance output must be a non-symlink directory'
  );
  expectedInventory(options.outputDirectory);
  const inputs = readInputs(options);
  const records = parseLedger(
    inspectRegularFile(join(options.outputDirectory, LEDGER_NAME), true).buffer
  );
  for (const record of records) {
    invariant(
      record.name !== LEDGER_NAME,
      'acceptance ledger cannot bind itself'
    );
    invariant(
      inspectRegularFile(join(options.outputDirectory, record.name)).sha256 ===
        record.sha256,
      `acceptance ledger replay failed: ${record.name}`
    );
  }
  const baselineFile = inspectRegularFile(
    join(options.outputDirectory, ACCEPTED_BASELINE_NAME),
    true
  );
  invariant(
    baselineFile.buffer.equals(canonicalJson(inputs.baseline)),
    'accepted baseline content mismatch'
  );
  invariant(
    inspectRegularFile(
      join(options.outputDirectory, AUTHORIZATION_NAME),
      true
    ).buffer.equals(inputs.authorizationFile.buffer),
    'retained authorization mismatch'
  );
  invariant(
    inspectRegularFile(
      join(options.outputDirectory, AUTHORIZATION_SIGNATURE_NAME),
      true
    ).buffer.equals(inputs.signatureFile.buffer),
    'retained authorization signature mismatch'
  );
  const receiptFile = inspectRegularFile(
    join(options.outputDirectory, RECEIPT_NAME),
    true
  );
  const receipt = parseJson(receiptFile.buffer, 'acceptance receipt');
  invariant(
    receipt.status === 'ACCEPTED_SIZE_BASELINE_NON_PUBLISHING',
    'acceptance receipt status mismatch'
  );
  invariant(
    receipt.release === inputs.proposal.release,
    'acceptance receipt release mismatch'
  );
  invariant(
    receipt.authorization.sha256 === inputs.authorizationFile.sha256,
    'acceptance receipt authorization mismatch'
  );
  invariant(
    receipt.proposal.sha256 === inputs.proposalFile.sha256,
    'acceptance receipt proposal mismatch'
  );
  invariant(
    receipt.candidate.sha256 === inputs.candidateFile.sha256,
    'acceptance receipt candidate mismatch'
  );
  invariant(
    receipt.finalEvidence.sha256 === inputs.evidenceFile.sha256,
    'acceptance receipt evidence mismatch'
  );
  invariant(
    receipt.acceptedBaseline.sha256 === baselineFile.sha256,
    'acceptance receipt baseline mismatch'
  );
  invariant(
    receipt.signature.verified === true &&
      receipt.signature.fingerprint === options.ownerFingerprint,
    'acceptance receipt signature state mismatch'
  );
  invariant(
    receipt.externalOperations.networkUsed === false &&
      receipt.externalOperations.uploadPerformed === false &&
      receipt.externalOperations.publicationPerformed === false &&
      receipt.externalOperations.publicationAuthorized === false,
    'acceptance receipt exceeds its non-publishing scope'
  );
  return {
    status: receipt.status,
    release: receipt.release,
    acceptedBy: receipt.acceptance.acceptedBy,
    acceptedAt: receipt.acceptance.acceptedAt,
    acceptedBaselineSha256: baselineFile.sha256,
    authorizationSha256: inputs.authorizationFile.sha256,
    finalEvidenceSha256: inputs.evidenceFile.sha256,
    signatureVerified: true,
    publicationAuthorized: false,
    networkUsed: false,
    uploadPerformed: false,
    publicationPerformed: false,
  };
}

export function acceptReleaseSizeBaseline(options) {
  assertAbsolute(options.outputDirectory, 'acceptance output directory');
  invariant(
    !existsSync(options.outputDirectory),
    'acceptance output already exists'
  );
  const parent = dirname(options.outputDirectory);
  const parentStat = lstatSync(parent);
  invariant(
    parentStat.isDirectory() && !parentStat.isSymbolicLink(),
    'acceptance output parent must be a non-symlink directory'
  );
  const inputs = readInputs(options);
  const workspace = mkdtempSync(join(parent, '.size-acceptance.'));
  try {
    const baselineBuffer = canonicalJson(inputs.baseline);
    const preliminary = new Map([
      [ACCEPTED_BASELINE_NAME, baselineBuffer],
      [AUTHORIZATION_NAME, inputs.authorizationFile.buffer],
      [AUTHORIZATION_SIGNATURE_NAME, inputs.signatureFile.buffer],
    ]);
    const receipt = {
      schemaVersion: 1,
      status: 'ACCEPTED_SIZE_BASELINE_NON_PUBLISHING',
      release: inputs.proposal.release,
      acceptance: {
        acceptedBy: inputs.authorization.acceptedBy,
        acceptedAt: inputs.authorization.acceptedAt,
        artifactCount: inputs.proposal.artifacts.length,
        maximumGrowthBasisPoints: inputs.proposal.maximumGrowthBasisPoints,
      },
      proposal: {
        bytes: inputs.proposalFile.bytes,
        sha256: inputs.proposalFile.sha256,
      },
      candidate: {
        bytes: inputs.candidateFile.bytes,
        sha256: inputs.candidateFile.sha256,
      },
      finalEvidence: {
        bytes: inputs.evidenceFile.bytes,
        sha256: inputs.evidenceFile.sha256,
      },
      authorization: {
        bytes: inputs.authorizationFile.bytes,
        sha256: inputs.authorizationFile.sha256,
      },
      signature: {
        bytes: inputs.signatureFile.bytes,
        sha256: inputs.signatureFile.sha256,
        fingerprint: options.ownerFingerprint,
        verified: true,
      },
      acceptedBaseline: {
        bytes: baselineBuffer.length,
        sha256: sha256(baselineBuffer),
      },
      externalOperations: {
        networkUsed: false,
        uploadPerformed: false,
        publicationPerformed: false,
        publicationAuthorized: false,
      },
    };
    preliminary.set(RECEIPT_NAME, canonicalJson(receipt));
    preliminary.set(LEDGER_NAME, outputLedger(preliminary));
    for (const [name, buffer] of preliminary) {
      writeFileSync(join(workspace, name), buffer, { flag: 'wx', mode: 0o600 });
    }
    verifyReleaseSizeAcceptance({ ...options, outputDirectory: workspace });
    renameSync(workspace, options.outputDirectory);
    return verifyReleaseSizeAcceptance(options);
  } catch (error) {
    rmSync(workspace, { force: true, recursive: true });
    throw error;
  }
}

function usage() {
  return [
    'Create a locally authenticated, non-publishing release-size acceptance packet:',
    '  NFV_RELEASE_SIZE_OWNER_GPG_FINGERPRINT=<40-hex fingerprint> \\',
    '  NFV_RELEASE_SIZE_ACCEPTANCE_AUTHORIZATION_SHA256=<64-hex sha256> \\',
    '  node scripts/repository/release/accept-release-size-baseline.mjs \\',
    '    --proposal <absolute-pending-proposal.json> \\',
    '    --candidate <absolute-candidate-size-manifest.json> \\',
    '    --evidence <absolute-final-evidence-manifest.json> \\',
    '    --authorization <absolute-signed-authorization.json> \\',
    '    --authorization-signature <absolute-authorization.json.asc> \\',
    '    (--output <new-absolute-directory> | --verify-existing <absolute-directory>)',
  ].join('\n');
}

function parseArguments(arguments_) {
  if (arguments_.length === 1 && arguments_[0] === '--help')
    return { help: true };
  const options = {};
  for (let index = 0; index < arguments_.length; index += 2) {
    const name = arguments_[index];
    const value = arguments_[index + 1];
    invariant(
      [
        '--proposal',
        '--candidate',
        '--evidence',
        '--authorization',
        '--authorization-signature',
        '--output',
        '--verify-existing',
      ].includes(name) && value,
      usage()
    );
    const key = name
      .slice(2)
      .replace(/-([a-z])/gu, (_, letter) => letter.toUpperCase());
    invariant(!Object.hasOwn(options, key), `duplicate option ${name}`);
    options[key] = value;
  }
  for (const key of [
    'proposal',
    'candidate',
    'evidence',
    'authorization',
    'authorizationSignature',
  ]) {
    invariant(options[key], usage());
  }
  invariant(
    Boolean(options.output) !== Boolean(options.verifyExisting),
    usage()
  );
  return options;
}

function run() {
  const parsed = parseArguments(process.argv.slice(2));
  if (parsed.help) {
    process.stdout.write(`${usage()}\n`);
    return;
  }
  const ownerFingerprint = process.env.NFV_RELEASE_SIZE_OWNER_GPG_FINGERPRINT;
  const expectedAuthorizationSha256 =
    process.env.NFV_RELEASE_SIZE_ACCEPTANCE_AUTHORIZATION_SHA256;
  assertFingerprint(ownerFingerprint);
  assertSha256(expectedAuthorizationSha256, 'expected authorization SHA-256');
  const outputDirectory = resolve(parsed.output ?? parsed.verifyExisting);
  const workspace = mkdtempSync(
    join(dirname(outputDirectory), '.size-acceptance-gpg.')
  );
  try {
    const gpg = createGpgAdapter(ownerFingerprint, workspace, {
      requireSecretKey: false,
    });
    const common = {
      proposalPath: resolve(parsed.proposal),
      candidatePath: resolve(parsed.candidate),
      evidencePath: resolve(parsed.evidence),
      authorizationPath: resolve(parsed.authorization),
      authorizationSignaturePath: resolve(parsed.authorizationSignature),
      expectedAuthorizationSha256,
      ownerFingerprint,
      outputDirectory,
      signatureVerifier: gpg.verify,
    };
    const result = parsed.verifyExisting
      ? verifyReleaseSizeAcceptance(common)
      : acceptReleaseSizeBaseline(common);
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } finally {
    rmSync(workspace, { force: true, recursive: true });
  }
}

const scriptPath = fileURLToPath(import.meta.url);
if (process.argv[1] && resolve(process.argv[1]) === scriptPath) {
  try {
    run();
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`
    );
    process.exitCode = 1;
  }
}
