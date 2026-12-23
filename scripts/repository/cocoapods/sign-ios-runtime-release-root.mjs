#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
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
import { fileURLToPath, pathToFileURL } from 'node:url';

import { createGpgAdapter } from '../maven/sign-prepared-central-bundle.mjs';
import { verifyIosRuntimeReleaseRoot } from './verify-ios-runtime-release-root.mjs';

const EXACT_MANIFEST_PATH = fileURLToPath(
  new URL('./ios-runtime-1.0.0-rc.1-exact-current.json', import.meta.url)
);
const EXACT_MANIFEST_SHA256 =
  '39ab23a7d4fb566fcd2929413104e9ccee1bf595c33939846c0b15e909df1f61';
const REGISTRY_MANIFEST_PATH = fileURLToPath(
  new URL('./ios-runtime-1.0.1-exact-current.json', import.meta.url)
);
const REGISTRY_MANIFEST_SHA256 =
  '321ef8561819acb5e7f636a7ab8a297558b4dcfc6e570f722f6c4cf185fe6adf';
const AUTHORIZATION_SCOPE = 'ios-runtime-release-asset-signing';
const NON_APPROVING_LEGAL_HANDOFF_SHA256 =
  'db38f49cf8c44156a3542ad6730085f73e739215a903d0516eaebfcded7decfe';
const SIGNING_RECEIPT_NAME = 'signing-receipt.json';
const OUTPUT_LEDGER_NAME = 'SHA256SUMS';
const ROOT_ROLES = [
  ['archive', 'runtime-archive'],
  ['podspec', 'podspec'],
  ['runtimeSbom', 'runtime-sbom'],
  ['sourceLinkSbom', 'source-link-sbom'],
  ['provenance', 'provenance'],
];
// The registry ZIP includes both source-link inventories inside the archive.
const REGISTRY_ROLES = ROOT_ROLES.filter(
  ([, role]) => role !== 'source-link-sbom'
);

function primaryRoles(manifest) {
  return manifest.layout === 'registry-1.0.1' ? REGISTRY_ROLES : ROOT_ROLES;
}

function invariant(condition, message) {
  if (!condition) throw new Error(message);
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function canonicalJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function assertSha256(value, label) {
  invariant(
    typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value),
    `${label} must be a lowercase SHA-256`
  );
}

function assertFingerprint(value, label = 'signing fingerprint') {
  invariant(
    typeof value === 'string' && /^[A-F0-9]{40}$/u.test(value),
    `${label} must be a full uppercase 40-hex fingerprint`
  );
}

function assertSafeFileName(name, label = 'file name') {
  invariant(
    typeof name === 'string' &&
      name.length > 0 &&
      !name.includes('/') &&
      !name.includes('\\') &&
      !name.includes('\0') &&
      !['.', '..'].includes(name),
    `${label} is unsafe: ${name}`
  );
}

function assertAbsolute(path, label) {
  invariant(
    typeof path === 'string' && isAbsolute(path),
    `${label} must be absolute`
  );
}

function assertDirectory(path, label) {
  const stat = lstatSync(path);
  invariant(
    stat.isDirectory() && !stat.isSymbolicLink(),
    `${label} is not a non-symlink directory: ${path}`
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
    const hasher = createHash('sha256');
    const chunks = [];
    const block = Buffer.allocUnsafe(1024 * 1024);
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

function isCanonicalIsoTimestamp(value) {
  if (typeof value !== 'string') return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}

function equalStringArrays(actual, expected, label) {
  invariant(
    actual.length === expected.length &&
      actual.every((value, index) => value === expected[index]),
    `${label} mismatch`
  );
}

function validateManifest(manifest, manifestSha256, allowFixtureManifest) {
  invariant(manifest?.schemaVersion === 1, 'unsupported manifest schema');
  invariant(
    manifest.fixtureOnly === false ||
      (allowFixtureManifest && manifest.fixtureOnly === true),
    'fixture manifest use was not explicitly enabled'
  );
  assertSha256(manifestSha256, 'manifest SHA-256');
  const roles = primaryRoles(manifest);
  const registry = manifest.layout === 'registry-1.0.1';
  const fileCount = registry ? 4 : 11;
  if (registry && !manifest.fixtureOnly) {
    invariant(
      manifestSha256 === REGISTRY_MANIFEST_SHA256 &&
        sha256(canonicalJson(manifest)) === REGISTRY_MANIFEST_SHA256,
      'registry release manifest differs from the reviewed inputs'
    );
  }
  invariant(
    manifest.status === 'UNSIGNED_NON_PUBLISHABLE',
    'manifest status must remain unsigned and non-publishable'
  );
  invariant(
    Array.isArray(manifest.files) && manifest.files.length === fileCount,
    `manifest must pin exactly ${fileCount} release-root files`
  );
  const names = manifest.files.map(({ name }) => name);
  for (const record of manifest.files) {
    assertSafeFileName(record.name, 'manifest file name');
    assertSha256(record.sha256, `${record.name} SHA-256`);
    invariant(
      Number.isSafeInteger(record.bytes) && record.bytes >= 0,
      `${record.name} byte count is invalid`
    );
  }
  invariant(
    new Set(names).size === names.length,
    'manifest has duplicate files'
  );
  invariant(
    Array.isArray(manifest.primaryFiles) &&
      manifest.primaryFiles.length === roles.length &&
      new Set(manifest.primaryFiles).size === roles.length &&
      manifest.primaryFiles.every((name) => names.includes(name)),
    `manifest must identify exactly ${roles.length} unique primary files`
  );
  for (const [, role] of roles) {
    invariant(
      manifest.files.filter(
        (record) =>
          record.role === role && manifest.primaryFiles.includes(record.name)
      ).length === 1,
      `manifest must identify exactly one ${role}`
    );
  }
  invariant(
    manifest.output?.fileCount === fileCount &&
      manifest.output?.signatureFiles === 0 &&
      manifest.output?.totalBytes ===
        manifest.files.reduce((total, record) => total + record.bytes, 0),
    'manifest output inventory is invalid'
  );
  invariant(
    manifest.gates?.releaseReady === false &&
      manifest.gates?.productionSigned === false &&
      manifest.gates?.legalApproved === false &&
      manifest.gates?.uploadAuthorized === false &&
      manifest.gates?.publicationAuthorized === false,
    'manifest exceeds the unsigned release-root boundary'
  );
  invariant(
    manifest.operations?.network === false &&
      manifest.operations?.upload === false &&
      manifest.operations?.publication === false,
    'manifest claims an external operation'
  );
}

function verifyRegistryRoot({ manifest, manifestSha256, inputDirectory }) {
  invariant(
    basename(inputDirectory) === 'ios',
    'expected the ios directory in the registry stage'
  );
  const stage = dirname(inputDirectory);
  const ledger = inspectRegularFile(join(stage, 'SHA256SUMS'));
  invariant(
    ledger.sha256 === manifest.stageLedgerSha256,
    'registry stage ledger mismatch'
  );
  execFileSync(
    'python3',
    [
      '-B',
      fileURLToPath(
        new URL('../../verify-registry-runtimes.py', import.meta.url)
      ),
      stage,
    ],
    {
      env: { ...process.env, NFV_EXPECTED_NPM_SHA256: manifest.npmSha256 },
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );
  return {
    status: manifest.status,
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
}

function resolveRootVerifier(manifest, rootVerifier, allowFixtureManifest) {
  if (rootVerifier) {
    invariant(
      allowFixtureManifest && manifest.fixtureOnly === true,
      'release-root verifier injection is fixture-only'
    );
    return rootVerifier;
  }
  return manifest.layout === 'registry-1.0.1'
    ? verifyRegistryRoot
    : verifyIosRuntimeReleaseRoot;
}

function rootSummary(manifest, inspected) {
  const summary = {
    fileCount: manifest.output.fileCount,
    totalBytes: manifest.output.totalBytes,
  };
  for (const [key, role] of primaryRoles(manifest)) {
    const record = manifest.files.find((candidate) => candidate.role === role);
    const file = inspected.get(record.name);
    summary[key] = {
      name: record.name,
      bytes: file.bytes,
      sha256: file.sha256,
    };
  }
  return summary;
}

function verifyRootAndReadPrimaries({
  manifest,
  manifestSha256,
  rootDirectory,
  rootVerifier,
  allowFixtureManifest,
  capture = true,
}) {
  validateManifest(manifest, manifestSha256, allowFixtureManifest);
  assertAbsolute(rootDirectory, 'iOS runtime release root');
  assertDirectory(rootDirectory, 'iOS runtime release root');
  const entries = readdirSync(rootDirectory, { withFileTypes: true }).sort(
    (left, right) => left.name.localeCompare(right.name, 'en')
  );
  for (const entry of entries) {
    assertSafeFileName(entry.name);
    invariant(
      entry.isFile() && !entry.isSymbolicLink(),
      `release root contains a non-regular file: ${entry.name}`
    );
  }
  equalStringArrays(
    entries.map(({ name }) => name),
    manifest.files
      .map(({ name }) => name)
      .sort((left, right) => left.localeCompare(right, 'en')),
    'release-root inventory'
  );

  const verifier = resolveRootVerifier(
    manifest,
    rootVerifier,
    allowFixtureManifest
  );
  const verified = verifier({
    manifest,
    manifestSha256,
    inputDirectory: rootDirectory,
    allowFixtureManifest,
  });
  invariant(
    verified?.status === 'UNSIGNED_NON_PUBLISHABLE' &&
      verified.manifestSha256 === manifestSha256 &&
      verified.files === manifest.output.fileCount &&
      verified.totalBytes === manifest.output.totalBytes &&
      verified.signatureFiles === 0 &&
      verified.releaseReady === false &&
      verified.productionSigned === false &&
      verified.legalApproved === false &&
      verified.networkUsed === false &&
      verified.uploadPerformed === false &&
      verified.publicationPerformed === false,
    'independent release-root verification did not preserve the unsigned boundary'
  );

  const inspected = new Map();
  for (const name of manifest.primaryFiles) {
    const record = manifest.files.find((candidate) => candidate.name === name);
    const file = inspectRegularFile(join(rootDirectory, name), capture);
    invariant(file.bytes === record.bytes, `${name} byte count mismatch`);
    invariant(file.sha256 === record.sha256, `${name} SHA-256 mismatch`);
    inspected.set(name, { ...file, record });
  }
  return {
    primaries: manifest.primaryFiles.map((name) => inspected.get(name)),
    root: rootSummary(manifest, inspected),
  };
}

function assertRootSummary(actual, expected, label) {
  invariant(
    actual?.fileCount === expected.fileCount &&
      actual?.totalBytes === expected.totalBytes,
    `${label} inventory mismatch`
  );
  const roles = expected.sourceLinkSbom ? ROOT_ROLES : REGISTRY_ROLES;
  invariant(
    Boolean(actual?.sourceLinkSbom) === Boolean(expected.sourceLinkSbom),
    `${label} source-link layout mismatch`
  );
  for (const [key] of roles) {
    invariant(
      actual?.[key]?.name === expected[key].name &&
        actual?.[key]?.bytes === expected[key].bytes &&
        actual?.[key]?.sha256 === expected[key].sha256,
      `${label} ${key} identity mismatch`
    );
  }
}

function validateAuthorization({
  authorization,
  authorizationSha256,
  manifestSha256,
  root,
  signerFingerprint,
}) {
  invariant(
    authorization?.schemaVersion === 1,
    'unsupported signing authorization schema'
  );
  invariant(
    typeof authorization.authorizationId === 'string' &&
      authorization.authorizationId.trim().length > 0,
    'signing authorization ID is required'
  );
  invariant(
    authorization.scope === AUTHORIZATION_SCOPE,
    'signing authorization scope mismatch'
  );
  invariant(
    authorization.decision === 'approved',
    'signing authorization is not approved'
  );
  invariant(
    authorization.productionSigningAuthorized === true,
    'production signing is not authorized'
  );
  invariant(
    authorization.exactManifestSha256 === manifestSha256,
    'authorization exact manifest SHA-256 mismatch'
  );
  assertSha256(authorizationSha256, 'authorization SHA-256');
  assertRootSummary(authorization.releaseRoot, root, 'authorization root');
  assertFingerprint(
    authorization.signingKeyFingerprint,
    'authorization signing fingerprint'
  );
  invariant(
    authorization.signingKeyFingerprint === signerFingerprint,
    'configured signing fingerprint does not match the authorization'
  );
  for (const [label, approval] of [
    ['legal review', authorization.legalReview],
    ['release approval', authorization.releaseApproval],
  ]) {
    invariant(approval?.decision === 'approved', `${label} is not approved`);
    assertSha256(approval.evidenceSha256, `${label} evidence SHA-256`);
    invariant(
      typeof approval.approvedBy === 'string' &&
        approval.approvedBy.trim().length > 0,
      `${label} approver is required`
    );
    invariant(
      isCanonicalIsoTimestamp(approval.approvedAt),
      `${label} timestamp is invalid`
    );
  }
  invariant(
    authorization.legalReview.evidenceSha256 !==
      NON_APPROVING_LEGAL_HANDOFF_SHA256,
    'approved legal evidence must not reuse the frozen non-approving legal handoff'
  );
  invariant(
    authorization.externalOperations?.uploadAuthorized === false &&
      authorization.externalOperations?.publicationAuthorized === false,
    'this signer requires upload and publication authorization to remain false'
  );
}

function verifyApprovalEvidence({
  authorization,
  legalApprovalPath,
  releaseApprovalPath,
}) {
  const evidence = {};
  for (const [key, label, path, approval] of [
    [
      'legalReview',
      'legal review evidence',
      legalApprovalPath,
      authorization.legalReview,
    ],
    [
      'releaseApproval',
      'release approval evidence',
      releaseApprovalPath,
      authorization.releaseApproval,
    ],
  ]) {
    assertAbsolute(path, `${label} path`);
    const file = inspectRegularFile(path);
    invariant(file.bytes > 0, `${label} is empty`);
    invariant(
      file.sha256 === approval.evidenceSha256,
      `${label} SHA-256 does not match the authorization`
    );
    evidence[key] = { bytes: file.bytes, sha256: file.sha256 };
  }
  return evidence;
}

function loadAuthorization(path, expectedSha256) {
  assertAbsolute(path, 'signing authorization path');
  assertSha256(expectedSha256, 'NFV_IOS_RELEASE_SIGNING_AUTHORIZATION_SHA256');
  const file = inspectRegularFile(path, true);
  invariant(
    file.sha256 === expectedSha256,
    'signing authorization file SHA-256 does not match the separately supplied digest'
  );
  return {
    authorization: parseJson(file.buffer, 'signing authorization'),
    authorizationSha256: file.sha256,
  };
}

function expectedOutputNames(manifest) {
  return [
    ...manifest.primaryFiles.map((name) => `${name}.asc`),
    SIGNING_RECEIPT_NAME,
    OUTPUT_LEDGER_NAME,
  ].sort((left, right) => left.localeCompare(right, 'en'));
}

function sha256Ledger(entries) {
  return Buffer.from(
    [...entries]
      .sort((left, right) => left.name.localeCompare(right.name, 'en'))
      .map(({ name, sha256: digest }) => `${digest}  ${name}\n`)
      .join('')
  );
}

function parseLedger(buffer, expectedEntries) {
  const text = buffer.toString('utf8');
  invariant(text.endsWith('\n'), 'signature overlay ledger needs a newline');
  const records = text
    .slice(0, -1)
    .split('\n')
    .map((line) => {
      const match = /^([a-f0-9]{64})  (.+)$/u.exec(line);
      invariant(match, 'signature overlay ledger has a malformed line');
      assertSafeFileName(match[2], 'signature overlay ledger entry');
      return { sha256: match[1], name: match[2] };
    });
  invariant(
    records.length === expectedEntries,
    'signature overlay ledger entry count mismatch'
  );
  invariant(
    new Set(records.map(({ name }) => name)).size === records.length,
    'signature overlay ledger has duplicate entries'
  );
  equalStringArrays(
    records.map(({ name }) => name),
    records
      .map(({ name }) => name)
      .sort((left, right) => left.localeCompare(right, 'en')),
    'signature overlay ledger order'
  );
  return records;
}

function buildReceipt({
  manifestSha256,
  root,
  authorization,
  authorizationSha256,
  evidence,
  signerFingerprint,
  signatures,
}) {
  return {
    schemaVersion: 1,
    status: 'SIGNED_VALIDATION_ONLY_NON_PUBLISHABLE',
    exactManifest: { sha256: manifestSha256 },
    sourceRoot: root,
    authorization: {
      id: authorization.authorizationId,
      sha256: authorizationSha256,
      legalEvidence: evidence.legalReview,
      releaseApprovalEvidence: evidence.releaseApproval,
    },
    signing: {
      performed: true,
      fingerprint: signerFingerprint,
      detachedArmored: true,
      signatureFiles: signatures,
    },
    gates: {
      releaseReady: false,
      productionSigned: true,
      legalApproved: true,
      uploadAuthorized: false,
      publicationAuthorized: false,
    },
    operations: { network: false, upload: false, publication: false },
  };
}

function assertNoLocalPathLeakage(buffer, paths) {
  const text = buffer.toString('utf8');
  for (const path of paths) {
    invariant(!text.includes(path), 'signing receipt leaks a local path');
  }
}

export function verifyIosRuntimeSignatureOverlay({
  manifest,
  manifestSha256,
  rootDirectory,
  authorizationPath,
  expectedAuthorizationSha256,
  legalApprovalPath,
  releaseApprovalPath,
  outputDirectory,
  signerFingerprint,
  signatureVerifier,
  rootVerifier,
  allowFixtureManifest = false,
}) {
  for (const [path, label] of [
    [rootDirectory, 'iOS runtime release root'],
    [authorizationPath, 'signing authorization path'],
    [legalApprovalPath, 'legal approval evidence path'],
    [releaseApprovalPath, 'release approval evidence path'],
    [outputDirectory, 'signature overlay directory'],
  ])
    assertAbsolute(path, label);
  assertFingerprint(signerFingerprint);
  invariant(
    typeof signatureVerifier === 'function',
    'signature verifier is required'
  );
  const reopened = verifyRootAndReadPrimaries({
    manifest,
    manifestSha256,
    rootDirectory,
    rootVerifier,
    allowFixtureManifest,
  });
  const { authorization, authorizationSha256 } = loadAuthorization(
    authorizationPath,
    expectedAuthorizationSha256
  );
  validateAuthorization({
    authorization,
    authorizationSha256,
    manifestSha256,
    root: reopened.root,
    signerFingerprint,
  });
  const evidence = verifyApprovalEvidence({
    authorization,
    legalApprovalPath,
    releaseApprovalPath,
  });

  assertDirectory(outputDirectory, 'signature overlay directory');
  const entries = readdirSync(outputDirectory, { withFileTypes: true }).sort(
    (left, right) => left.name.localeCompare(right.name, 'en')
  );
  for (const entry of entries) {
    assertSafeFileName(entry.name);
    invariant(
      entry.isFile() && !entry.isSymbolicLink(),
      `signature overlay contains a non-regular file: ${entry.name}`
    );
  }
  equalStringArrays(
    entries.map(({ name }) => name),
    expectedOutputNames(manifest),
    'signature overlay inventory'
  );
  const ledgerFile = inspectRegularFile(
    join(outputDirectory, OUTPUT_LEDGER_NAME),
    true
  );
  const ledger = parseLedger(
    ledgerFile.buffer,
    manifest.primaryFiles.length + 1
  );
  equalStringArrays(
    ledger.map(({ name }) => name),
    expectedOutputNames(manifest).filter((name) => name !== OUTPUT_LEDGER_NAME),
    'signature overlay ledger inventory'
  );
  for (const record of ledger) {
    invariant(
      inspectRegularFile(join(outputDirectory, record.name)).sha256 ===
        record.sha256,
      `signature overlay ledger replay failed: ${record.name}`
    );
  }

  const receiptFile = inspectRegularFile(
    join(outputDirectory, SIGNING_RECEIPT_NAME),
    true
  );
  const receipt = parseJson(receiptFile.buffer, 'signing receipt');
  invariant(
    receiptFile.buffer.equals(Buffer.from(canonicalJson(receipt))),
    'signing receipt is not canonical JSON'
  );
  invariant(receipt.schemaVersion === 1, 'signing receipt schema mismatch');
  invariant(
    receipt.status === 'SIGNED_VALIDATION_ONLY_NON_PUBLISHABLE',
    'signing receipt status mismatch'
  );
  invariant(
    receipt.exactManifest?.sha256 === manifestSha256,
    'signing receipt exact manifest mismatch'
  );
  assertRootSummary(receipt.sourceRoot, reopened.root, 'signing receipt root');
  invariant(
    receipt.authorization?.id === authorization.authorizationId &&
      receipt.authorization?.sha256 === authorizationSha256,
    'signing receipt authorization mismatch'
  );
  invariant(
    receipt.authorization?.legalEvidence?.bytes ===
      evidence.legalReview.bytes &&
      receipt.authorization?.legalEvidence?.sha256 ===
        evidence.legalReview.sha256 &&
      receipt.authorization?.releaseApprovalEvidence?.bytes ===
        evidence.releaseApproval.bytes &&
      receipt.authorization?.releaseApprovalEvidence?.sha256 ===
        evidence.releaseApproval.sha256,
    'signing receipt approval evidence mismatch'
  );
  invariant(
    receipt.signing?.performed === true &&
      receipt.signing?.fingerprint === signerFingerprint &&
      receipt.signing?.detachedArmored === true &&
      Array.isArray(receipt.signing?.signatureFiles) &&
      receipt.signing.signatureFiles.length === manifest.primaryFiles.length,
    'signing receipt signature identity mismatch'
  );

  const signatureRecords = [];
  for (const [index, primary] of reopened.primaries.entries()) {
    const signatureName = `${primary.record.name}.asc`;
    const signature = inspectRegularFile(
      join(outputDirectory, signatureName),
      true
    );
    invariant(signature.bytes > 0, `empty signature: ${signatureName}`);
    signatureVerifier({
      path: primary.record.name,
      primary: primary.buffer,
      signature: signature.buffer,
      fingerprint: signerFingerprint,
    });
    const expectedRecord = {
      primary: {
        name: primary.record.name,
        bytes: primary.bytes,
        sha256: primary.sha256,
      },
      signature: {
        name: signatureName,
        bytes: signature.bytes,
        sha256: signature.sha256,
      },
    };
    invariant(
      JSON.stringify(receipt.signing.signatureFiles[index]) ===
        JSON.stringify(expectedRecord),
      `signing receipt signature record mismatch: ${signatureName}`
    );
    signatureRecords.push(expectedRecord);
  }
  invariant(
    receipt.gates?.releaseReady === false &&
      receipt.gates?.productionSigned === true &&
      receipt.gates?.legalApproved === true &&
      receipt.gates?.uploadAuthorized === false &&
      receipt.gates?.publicationAuthorized === false,
    'signing receipt gate state is invalid'
  );
  invariant(
    receipt.operations?.network === false &&
      receipt.operations?.upload === false &&
      receipt.operations?.publication === false,
    'signing receipt claims an external operation'
  );
  assertNoLocalPathLeakage(receiptFile.buffer, [
    rootDirectory,
    authorizationPath,
    legalApprovalPath,
    releaseApprovalPath,
    outputDirectory,
  ]);
  return {
    status: receipt.status,
    exactManifestSha256: manifestSha256,
    sourceFiles: reopened.root.fileCount,
    sourceBytes: reopened.root.totalBytes,
    signatureFiles: signatureRecords.length,
    receiptSha256: receiptFile.sha256,
    outputLedgerSha256: ledgerFile.sha256,
    releaseReady: false,
    productionSigned: true,
    legalApproved: true,
    networkUsed: false,
    uploadPerformed: false,
    publicationPerformed: false,
  };
}

export function signIosRuntimeReleaseRoot({
  manifest,
  manifestSha256,
  rootDirectory,
  authorizationPath,
  expectedAuthorizationSha256,
  legalApprovalPath,
  releaseApprovalPath,
  outputDirectory,
  signerFingerprint,
  signPrimary,
  signatureVerifier,
  rootVerifier,
  allowFixtureManifest = false,
}) {
  for (const [path, label] of [
    [rootDirectory, 'iOS runtime release root'],
    [authorizationPath, 'signing authorization path'],
    [legalApprovalPath, 'legal approval evidence path'],
    [releaseApprovalPath, 'release approval evidence path'],
    [outputDirectory, 'signature overlay directory'],
  ])
    assertAbsolute(path, label);
  invariant(
    !existsSync(outputDirectory),
    `output already exists: ${outputDirectory}`
  );
  assertFingerprint(signerFingerprint);
  invariant(typeof signPrimary === 'function', 'primary signer is required');
  invariant(
    typeof signatureVerifier === 'function',
    'signature verifier is required'
  );
  const reopened = verifyRootAndReadPrimaries({
    manifest,
    manifestSha256,
    rootDirectory,
    rootVerifier,
    allowFixtureManifest,
  });
  const { authorization, authorizationSha256 } = loadAuthorization(
    authorizationPath,
    expectedAuthorizationSha256
  );
  validateAuthorization({
    authorization,
    authorizationSha256,
    manifestSha256,
    root: reopened.root,
    signerFingerprint,
  });
  const evidence = verifyApprovalEvidence({
    authorization,
    legalApprovalPath,
    releaseApprovalPath,
  });

  const signatures = new Map();
  const signatureRecords = [];
  for (const primary of reopened.primaries) {
    const signatureName = `${primary.record.name}.asc`;
    const signature = signPrimary({
      path: primary.record.name,
      primary: primary.buffer,
      fingerprint: signerFingerprint,
    });
    invariant(
      Buffer.isBuffer(signature) && signature.length > 0,
      `signer returned no signature: ${primary.record.name}`
    );
    signatureVerifier({
      path: primary.record.name,
      primary: primary.buffer,
      signature,
      fingerprint: signerFingerprint,
    });
    signatures.set(signatureName, signature);
    signatureRecords.push({
      primary: {
        name: primary.record.name,
        bytes: primary.bytes,
        sha256: primary.sha256,
      },
      signature: {
        name: signatureName,
        bytes: signature.length,
        sha256: sha256(signature),
      },
    });
  }
  const receipt = Buffer.from(
    canonicalJson(
      buildReceipt({
        manifestSha256,
        root: reopened.root,
        authorization,
        authorizationSha256,
        evidence,
        signerFingerprint,
        signatures: signatureRecords,
      })
    )
  );
  assertNoLocalPathLeakage(receipt, [
    rootDirectory,
    authorizationPath,
    legalApprovalPath,
    releaseApprovalPath,
    outputDirectory,
  ]);
  const outputs = new Map(signatures);
  outputs.set(SIGNING_RECEIPT_NAME, receipt);
  const ledger = sha256Ledger(
    [...outputs].map(([name, buffer]) => ({ name, sha256: sha256(buffer) }))
  );

  const parent = dirname(outputDirectory);
  mkdirSync(parent, { recursive: true });
  assertDirectory(parent, 'signature overlay parent');
  const temporary = mkdtempSync(
    join(parent, `.${basename(outputDirectory)}.prepare.`)
  );
  let keepTemporary = true;
  try {
    for (const [name, buffer] of outputs) {
      writeFileSync(join(temporary, name), buffer, {
        flag: 'wx',
        mode: 0o644,
      });
    }
    writeFileSync(join(temporary, OUTPUT_LEDGER_NAME), ledger, {
      flag: 'wx',
      mode: 0o644,
    });
    const verified = verifyIosRuntimeSignatureOverlay({
      manifest,
      manifestSha256,
      rootDirectory,
      authorizationPath,
      expectedAuthorizationSha256,
      legalApprovalPath,
      releaseApprovalPath,
      outputDirectory: temporary,
      signerFingerprint,
      signatureVerifier,
      rootVerifier,
      allowFixtureManifest,
    });
    invariant(!existsSync(outputDirectory), 'output appeared during signing');
    renameSync(temporary, outputDirectory);
    keepTemporary = false;
    return verified;
  } finally {
    if (keepTemporary) rmSync(temporary, { force: true, recursive: true });
  }
}

function loadExactManifest(registry) {
  const file = inspectRegularFile(
    registry ? REGISTRY_MANIFEST_PATH : EXACT_MANIFEST_PATH,
    true
  );
  invariant(
    file.sha256 ===
      (registry ? REGISTRY_MANIFEST_SHA256 : EXACT_MANIFEST_SHA256),
    'exact iOS runtime release manifest SHA-256 mismatch'
  );
  return {
    manifest: parseJson(file.buffer, 'exact iOS runtime release manifest'),
    manifestSha256: file.sha256,
  };
}

function usage() {
  return [
    'Prepare an unsigned 1.0.1 authorization draft on stdout:',
    '  node scripts/repository/cocoapods/sign-ios-runtime-release-root.mjs --prepare-registry /absolute/candidate/ios',
    'For 1.0.1 use --registry-root /absolute/candidate/ios instead of the legacy --root option below.',
    '',
    'Create an authorized, local, validation-only iOS signature overlay:',
    '  NFV_IOS_RELEASE_GPG_KEY_FINGERPRINT=<40-hex fingerprint> \\',
    '  NFV_IOS_RELEASE_SIGNING_AUTHORIZATION_SHA256=<64-hex sha256> \\',
    '  node scripts/repository/cocoapods/sign-ios-runtime-release-root.mjs \\',
    '    --root /absolute/exact-current-release-root \\',
    '    --authorization /absolute/approved-authorization.json \\',
    '    --legal-approval /absolute/legal-approval-evidence \\',
    '    --release-approval /absolute/release-approval-evidence \\',
    '    --output /absolute/new-signature-overlay',
    '',
    'Independently reopen an overlay using the public key:',
    '  (use the same arguments, replacing --output with --verify-existing)',
    '',
    'This command never accesses the network, uploads, or publishes.',
  ].join('\n');
}

function parseArguments(argv) {
  if (argv.length === 1 && argv[0] === '--help') return { help: true };
  if (argv.length === 2 && argv[0] === '--prepare-registry')
    return { prepare: true, registry: true, rootDirectory: argv[1] };
  const registry = argv.includes('--registry-root');
  const rootFlag = registry ? '--registry-root' : '--root';
  const required = new Set([
    rootFlag,
    '--authorization',
    '--legal-approval',
    '--release-approval',
  ]);
  const modes = new Set(['--output', '--verify-existing']);
  const allowed = new Set([...required, ...modes]);
  invariant(argv.length === 10, `invalid arguments\n${usage()}`);
  const values = {};
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index];
    invariant(allowed.has(flag), `unknown or misplaced argument: ${flag}`);
    invariant(!Object.hasOwn(values, flag), `duplicate argument: ${flag}`);
    values[flag] = argv[index + 1];
  }
  for (const flag of required)
    invariant(Object.hasOwn(values, flag), `missing argument: ${flag}`);
  const selectedModes = [...modes].filter((flag) =>
    Object.hasOwn(values, flag)
  );
  invariant(
    selectedModes.length === 1,
    'exactly one of --output or --verify-existing is required'
  );
  return {
    registry,
    rootDirectory: values[rootFlag],
    authorizationPath: values['--authorization'],
    legalApprovalPath: values['--legal-approval'],
    releaseApprovalPath: values['--release-approval'],
    outputDirectory: values[selectedModes[0]],
    verifyExisting: selectedModes[0] === '--verify-existing',
  };
}

function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(`${usage()}\n`);
    return;
  }
  for (const name of [
    'CENTRAL_AUTH',
    'CENTRAL_TOKEN_USERNAME',
    'CENTRAL_TOKEN_PASSWORD',
    'COCOAPODS_TRUNK_TOKEN',
    'GH_TOKEN',
    'GITHUB_TOKEN',
  ]) {
    invariant(
      !process.env[name],
      `${name} must be unset: this tool never uploads or publishes`
    );
  }
  const signerFingerprint =
    process.env.NFV_IOS_RELEASE_GPG_KEY_FINGERPRINT ?? '';
  const expectedAuthorizationSha256 =
    process.env.NFV_IOS_RELEASE_SIGNING_AUTHORIZATION_SHA256 ?? '';
  const loaded = loadExactManifest(options.registry);
  if (options.prepare) {
    const { root } = verifyRootAndReadPrimaries({
      ...loaded,
      rootDirectory: options.rootDirectory,
      capture: false,
    });
    const review = {
      decision: 'not-approved',
      evidenceSha256: null,
      approvedBy: null,
      approvedAt: null,
    };
    process.stdout.write(
      canonicalJson({
        schemaVersion: 1,
        authorizationId: null,
        scope: AUTHORIZATION_SCOPE,
        decision: 'not-approved',
        productionSigningAuthorized: false,
        exactManifestSha256: loaded.manifestSha256,
        releaseRoot: root,
        signingKeyFingerprint: null,
        legalReview: review,
        releaseApproval: review,
        externalOperations: {
          uploadAuthorized: false,
          publicationAuthorized: false,
        },
      })
    );
    return;
  }
  assertAbsolute(options.outputDirectory, 'signature overlay directory');
  const workspaceParent = dirname(options.outputDirectory);
  if (!options.verifyExisting) mkdirSync(workspaceParent, { recursive: true });
  assertDirectory(workspaceParent, 'GPG workspace parent');
  const gpgWorkspace = mkdtempSync(join(workspaceParent, '.ios-release-gpg.'));
  try {
    const gpg = createGpgAdapter(signerFingerprint, gpgWorkspace, {
      requireSecretKey: !options.verifyExisting,
    });
    const common = {
      ...loaded,
      ...options,
      expectedAuthorizationSha256,
      signerFingerprint,
      signatureVerifier: gpg.verify,
    };
    const result = options.verifyExisting
      ? verifyIosRuntimeSignatureOverlay(common)
      : signIosRuntimeReleaseRoot({ ...common, signPrimary: gpg.sign });
    process.stdout.write(`${canonicalJson(result)}`);
  } finally {
    rmSync(gpgWorkspace, { force: true, recursive: true });
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`ERROR: ${error.message}\n`);
    process.exitCode = 1;
  }
}
