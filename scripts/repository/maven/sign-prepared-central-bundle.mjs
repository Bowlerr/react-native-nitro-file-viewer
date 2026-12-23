#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, posix, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { verifyPreparedLibreOfficeCentralBundle } from './prepare-unsigned-libreoffice-central-bundle.mjs';
import {
  createDeterministicZip,
  readZipEntries,
  verifyPreparedPdfiumCentralBundle,
} from './prepare-unsigned-pdfium-central-bundle.mjs';
import {
  registryManifest,
  verifyPreparedRegistryBundle,
} from './prepare-unsigned-registry-central-bundles.mjs';

const EXACT_MANIFESTS = {
  libreoffice: {
    path: fileURLToPath(
      new URL('./libreoffice-1.0.0-rc.1-exact-current.json', import.meta.url)
    ),
    sha256: 'c12f22a6166a22d1042dc47910eb9c8ac9db982dbefdd8a48795ef1af7458452',
    verifier: verifyPreparedLibreOfficeCentralBundle,
  },
  pdfium: {
    path: fileURLToPath(
      new URL('./pdfium-1.0.0-rc.1-exact-current.json', import.meta.url)
    ),
    sha256: '2c004855e749f0f1c7885ea38831a18adda162f2a18a6cc63f482fa13dbbfcc5',
    verifier: verifyPreparedPdfiumCentralBundle,
  },
};
const AUTHORIZATION_SCOPE = 'maven-central-production-signing';
const PREPARATION_RECEIPT_NAME = 'preparation-receipt.json';
const SIGNING_RECEIPT_NAME = 'signing-receipt.json';
const ENTRY_LEDGER_NAME = 'bundle-entries.sha256';
const OUTPUT_LEDGER_NAME = 'SHA256SUMS';
const CHECKSUMS = [
  ['md5', 'md5'],
  ['sha1', 'sha1'],
  ['sha256', 'sha256'],
  ['sha512', 'sha512'],
];

function invariant(condition, message) {
  if (!condition) throw new Error(message);
}

function sha(buffer, algorithm = 'sha256') {
  return createHash(algorithm).update(buffer).digest('hex');
}

function canonicalJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function assertSafeRelativePath(path, label = 'path') {
  invariant(typeof path === 'string' && path.length > 0, `${label} is empty`);
  invariant(
    !path.includes('\\') && !path.includes('\0') && !posix.isAbsolute(path),
    `${label} is unsafe: ${path}`
  );
  invariant(
    path.split('/').every((component) => !['', '.', '..'].includes(component)),
    `${label} contains traversal or an empty component: ${path}`
  );
}

function assertAbsolute(path, label) {
  invariant(
    typeof path === 'string' && isAbsolute(path),
    `${label} must be absolute`
  );
}

function inspectRegularFile(path, capture = false) {
  const before = lstatSync(path);
  invariant(
    before.isFile() && !before.isSymbolicLink(),
    `input is not a regular non-symlink file: ${path}`
  );
  const buffer = readFileSync(path);
  const after = lstatSync(path);
  invariant(
    before.dev === after.dev &&
      before.ino === after.ino &&
      before.size === after.size &&
      before.mtimeMs === after.mtimeMs,
    `input changed while it was read: ${path}`
  );
  return {
    buffer: capture ? buffer : undefined,
    bytes: buffer.length,
    sha256: sha(buffer),
  };
}

function assertDirectory(path, label) {
  const stat = lstatSync(path);
  invariant(
    stat.isDirectory() && !stat.isSymbolicLink(),
    `${label} is not a non-symlink directory: ${path}`
  );
}

function walkFiles(root, prefix = '') {
  assertDirectory(root, 'input directory');
  const files = [];
  const visit = (directory, currentPrefix) => {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort(
      (left, right) => left.name.localeCompare(right.name, 'en')
    )) {
      const relative = currentPrefix
        ? `${currentPrefix}/${entry.name}`
        : entry.name;
      assertSafeRelativePath(relative);
      invariant(
        !entry.isSymbolicLink(),
        `input contains a symlink: ${relative}`
      );
      const child = join(directory, entry.name);
      if (entry.isDirectory()) visit(child, relative);
      else {
        invariant(
          entry.isFile(),
          `input contains a non-regular file: ${relative}`
        );
        files.push(relative);
      }
    }
  };
  visit(root, prefix);
  return files.sort();
}

function equalStringSets(actual, expected, label) {
  const left = [...actual].sort();
  const right = [...expected].sort();
  invariant(
    left.length === right.length &&
      left.every((value, index) => value === right[index]),
    `${label} inventory mismatch`
  );
}

function sha256Ledger(entries) {
  return Buffer.from(
    [...entries]
      .sort((left, right) => left.path.localeCompare(right.path, 'en'))
      .map(({ path, sha256 }) => `${sha256}  ${path}\n`)
      .join('')
  );
}

function parseSha256Ledger(buffer, expectedEntries, label) {
  const text = buffer.toString('utf8');
  invariant(text.endsWith('\n'), `${label} must end with a newline`);
  const records = text
    .slice(0, -1)
    .split('\n')
    .map((line) => {
      const match = /^([a-f0-9]{64})  (.+)$/u.exec(line);
      invariant(match, `${label} has a malformed line`);
      assertSafeRelativePath(match[2], `${label} entry`);
      return { sha256: match[1], path: match[2] };
    });
  invariant(
    records.length === expectedEntries,
    `${label} entry count mismatch`
  );
  invariant(
    new Set(records.map(({ path }) => path)).size === records.length,
    `${label} contains duplicate paths`
  );
  const paths = records.map(({ path }) => path);
  invariant(
    paths.every((path, index) => path === [...paths].sort()[index]),
    `${label} is not sorted by path`
  );
  return records;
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

function validateManifest(manifest, manifestSha256, allowFixtureManifest) {
  invariant(manifest?.schemaVersion === 1, 'unsupported manifest schema');
  invariant(
    manifest.fixtureOnly === false ||
      (allowFixtureManifest && manifest.fixtureOnly === true),
    'fixture manifest use was not explicitly enabled'
  );
  invariant(/^[a-f0-9]{64}$/u.test(manifestSha256), 'invalid manifest SHA-256');
  invariant(
    manifest.frozenState?.unsigned === true,
    'manifest must describe unsigned input'
  );
  invariant(
    manifest.frozenState?.nonPublishable === true,
    'manifest must describe non-publishable input'
  );
  invariant(
    manifest.output?.bundleEntryCount === 35,
    'manifest must pin 35 unsigned entries'
  );
  invariant(
    manifest.output?.publishedPrimaryCount === 7,
    'manifest must pin seven Maven primaries'
  );
  invariant(
    manifest.output?.bundleName?.endsWith('-unsigned-central-bundle.zip'),
    'manifest unsigned bundle name is invalid'
  );
  assertSafeRelativePath(manifest.output.bundleName, 'manifest bundle name');
  assertSafeRelativePath(manifest.coordinate?.path, 'coordinate path');
}

function validateAuthorization({
  authorization,
  authorizationSha256,
  manifest,
  manifestSha256,
  unsignedBundleSha256,
  unsignedPreparationReceiptSha256,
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
    authorization.coordinate === manifest.coordinate.gav,
    'authorization coordinate mismatch'
  );
  invariant(
    authorization.exactManifestSha256 === manifestSha256,
    'authorization exact manifest SHA-256 mismatch'
  );
  invariant(
    authorization.unsignedBundleSha256 === unsignedBundleSha256,
    'authorization unsigned bundle SHA-256 mismatch'
  );
  invariant(
    authorization.unsignedPreparationReceiptSha256 ===
      unsignedPreparationReceiptSha256,
    'authorization preparation receipt SHA-256 mismatch'
  );
  invariant(
    /^[A-F0-9]{40}$/u.test(authorization.signingKeyFingerprint ?? ''),
    'authorization requires a full uppercase 40-hex signing fingerprint'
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
    invariant(
      /^[a-f0-9]{64}$/u.test(approval.evidenceSha256 ?? ''),
      `${label} evidence SHA-256 is invalid`
    );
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
      manifest.legalReview?.handoff?.sha256,
    'approved legal evidence must not reuse the frozen non-approving legal handoff'
  );
  invariant(
    authorization.externalOperations?.uploadAuthorized === false &&
      authorization.externalOperations?.publicationAuthorized === false,
    'this signer requires upload and publication authorization to remain false'
  );
  return authorizationSha256;
}

function verifyApprovalEvidenceFiles({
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

function expectedPrimaryPaths(manifest) {
  const names = [
    ...manifest.maven.primaryArtifacts.map(({ name }) => name),
    `${manifest.coordinate.stem}-sources.jar`,
    `${manifest.coordinate.stem}-javadoc.jar`,
  ];
  invariant(names.length === 7, 'manifest does not identify seven primaries');
  return names.map((name) => `${manifest.coordinate.path}/${name}`);
}

function verifyUnsignedEntries(entries, manifest) {
  invariant(
    entries.size === 35,
    'unsigned bundle must contain exactly 35 entries'
  );
  const expected = [];
  const primaries = new Map();
  for (const path of expectedPrimaryPaths(manifest)) {
    const primary = entries.get(path);
    invariant(primary, `unsigned bundle primary is missing: ${path}`);
    if (manifest.registryRelease) {
      const records = [
        ...manifest.maven.primaryArtifacts,
        ...manifest.maven.classifiers,
      ];
      const pin = records.find(({ name }) => name === basename(path));
      invariant(
        pin && primary.length === pin.bytes && sha(primary) === pin.sha256,
        `unapproved registry primary: ${path}`
      );
    }
    expected.push(path);
    primaries.set(path, primary);
    for (const [suffix, algorithm] of CHECKSUMS) {
      const checksumPath = `${path}.${suffix}`;
      expected.push(checksumPath);
      invariant(
        entries
          .get(checksumPath)
          ?.equals(Buffer.from(`${sha(primary, algorithm)}\n`)),
        `unsigned bundle checksum mismatch: ${checksumPath}`
      );
    }
  }
  equalStringSets(entries.keys(), expected, 'unsigned bundle');
  return primaries;
}

function signedBundleName(manifest) {
  return manifest.output.bundleName.replace(
    /-unsigned-central-bundle\.zip$/u,
    '-signed-central-bundle.zip'
  );
}

function expectedSignedOutputNames(manifest) {
  const name = signedBundleName(manifest);
  return [
    name,
    `${name}.sha256`,
    ENTRY_LEDGER_NAME,
    SIGNING_RECEIPT_NAME,
    OUTPUT_LEDGER_NAME,
  ];
}

function verifyPreparedPacketIdentity(preparedDirectory, manifest) {
  const bundlePath = join(preparedDirectory, manifest.output.bundleName);
  const bundle = inspectRegularFile(bundlePath, true);
  invariant(
    inspectRegularFile(`${bundlePath}.sha256`, true).buffer.toString('utf8') ===
      `${bundle.sha256}\n`,
    'unsigned bundle SHA-256 sidecar mismatch'
  );
  const receiptFile = inspectRegularFile(
    join(preparedDirectory, PREPARATION_RECEIPT_NAME),
    true
  );
  const receipt = parseJson(receiptFile.buffer, 'preparation receipt');
  invariant(
    receipt.status === 'UNSIGNED_NON_PUBLISHABLE',
    'prepared packet is not unsigned'
  );
  invariant(
    receipt.coordinate === manifest.coordinate.gav,
    'prepared packet coordinate mismatch'
  );
  invariant(
    receipt.bundle?.sha256 === bundle.sha256,
    'prepared receipt bundle SHA-256 mismatch'
  );
  invariant(
    receipt.signing?.performed === false,
    'prepared receipt claims signing'
  );
  invariant(
    receipt.gates?.productionSigned === false,
    'prepared receipt claims production signing'
  );
  return { bundle, receiptFile };
}

function resolvePreparedVerifier(manifest, override, allowFixtureManifest) {
  if (override) {
    invariant(
      allowFixtureManifest && manifest.fixtureOnly === true,
      'prepared verifier injection is fixture-only'
    );
    return override;
  }
  if (manifest.registryRelease) return verifyPreparedRegistryBundle;
  if (
    manifest.coordinate.artifact === 'nitro-file-viewer-libreoffice-runtime'
  ) {
    return verifyPreparedLibreOfficeCentralBundle;
  }
  if (manifest.coordinate.artifact === 'nitro-file-viewer-pdfium-runtime') {
    return verifyPreparedPdfiumCentralBundle;
  }
  throw new Error(
    `unsupported Maven runtime coordinate: ${manifest.coordinate.gav}`
  );
}

export function verifySignedCentralBundle({
  manifest,
  manifestSha256,
  authorization,
  authorizationSha256,
  legalApprovalPath,
  releaseApprovalPath,
  outputDirectory,
  signatureVerifier,
  signerFingerprint,
  allowFixtureManifest = false,
}) {
  validateManifest(manifest, manifestSha256, allowFixtureManifest);
  assertAbsolute(outputDirectory, 'signed output directory');
  assertDirectory(outputDirectory, 'signed output directory');
  invariant(
    typeof signatureVerifier === 'function',
    'signature verifier is required'
  );
  equalStringSets(
    walkFiles(outputDirectory),
    expectedSignedOutputNames(manifest),
    'signed output'
  );
  const outputLedgerBuffer = inspectRegularFile(
    join(outputDirectory, OUTPUT_LEDGER_NAME),
    true
  ).buffer;
  const outputLedger = parseSha256Ledger(
    outputLedgerBuffer,
    expectedSignedOutputNames(manifest).length - 1,
    'signed output ledger'
  );
  equalStringSets(
    outputLedger.map(({ path }) => path),
    expectedSignedOutputNames(manifest).filter(
      (name) => name !== OUTPUT_LEDGER_NAME
    ),
    'signed output ledger'
  );
  for (const record of outputLedger) {
    invariant(
      inspectRegularFile(join(outputDirectory, record.path)).sha256 ===
        record.sha256,
      `signed output ledger replay failed: ${record.path}`
    );
  }
  const bundleName = signedBundleName(manifest);
  const bundlePath = join(outputDirectory, bundleName);
  const bundle = inspectRegularFile(bundlePath, true);
  invariant(
    inspectRegularFile(`${bundlePath}.sha256`, true).buffer.toString('utf8') ===
      `${bundle.sha256}\n`,
    'signed bundle SHA-256 sidecar mismatch'
  );
  const entries = readZipEntries(bundle.buffer);
  invariant(
    entries.size === 42,
    'signed bundle must contain exactly 42 entries'
  );
  const unsignedEntries = new Map(
    [...entries].filter(([name]) => !name.endsWith('.asc'))
  );
  const primaries = verifyUnsignedEntries(unsignedEntries, manifest);
  for (const [path, primary] of primaries) {
    const signature = entries.get(`${path}.asc`);
    invariant(
      signature?.length > 0,
      `signed bundle signature is missing: ${path}.asc`
    );
    signatureVerifier({
      path,
      primary,
      signature,
      fingerprint: signerFingerprint,
    });
  }
  const entryLedger = sha256Ledger(
    [...entries].map(([path, buffer]) => ({ path, sha256: sha(buffer) }))
  );
  invariant(
    inspectRegularFile(
      join(outputDirectory, ENTRY_LEDGER_NAME),
      true
    ).buffer.equals(entryLedger),
    'signed bundle entry ledger mismatch'
  );
  const receipt = parseJson(
    inspectRegularFile(join(outputDirectory, SIGNING_RECEIPT_NAME), true)
      .buffer,
    'signing receipt'
  );
  invariant(receipt.schemaVersion === 1, 'signing receipt schema mismatch');
  invariant(
    receipt.status === 'SIGNED_VALIDATION_ONLY_NON_PUBLISHABLE',
    'signing receipt status mismatch'
  );
  invariant(
    receipt.coordinate === manifest.coordinate.gav,
    'signing receipt coordinate mismatch'
  );
  invariant(
    receipt.exactManifest?.sha256 === manifestSha256,
    'signing receipt exact manifest mismatch'
  );
  invariant(
    /^[a-f0-9]{64}$/u.test(receipt.unsignedInput?.bundleSha256 ?? '') &&
      /^[a-f0-9]{64}$/u.test(
        receipt.unsignedInput?.preparationReceiptSha256 ?? ''
      ),
    'signing receipt unsigned input identity is invalid'
  );
  validateAuthorization({
    authorization,
    authorizationSha256,
    manifest,
    manifestSha256,
    unsignedBundleSha256: receipt.unsignedInput.bundleSha256,
    unsignedPreparationReceiptSha256:
      receipt.unsignedInput.preparationReceiptSha256,
    signerFingerprint,
  });
  const approvalEvidence = verifyApprovalEvidenceFiles({
    authorization,
    legalApprovalPath,
    releaseApprovalPath,
  });
  invariant(
    receipt.authorization?.sha256 === authorizationSha256 &&
      receipt.authorization?.id === authorization.authorizationId,
    'signing receipt authorization mismatch'
  );
  invariant(
    receipt.authorization?.legalEvidence?.bytes ===
      approvalEvidence.legalReview.bytes &&
      receipt.authorization?.legalEvidence?.sha256 ===
        approvalEvidence.legalReview.sha256 &&
      receipt.authorization?.releaseApprovalEvidence?.bytes ===
        approvalEvidence.releaseApproval.bytes &&
      receipt.authorization?.releaseApprovalEvidence?.sha256 ===
        approvalEvidence.releaseApproval.sha256,
    'signing receipt approval evidence mismatch'
  );
  invariant(
    receipt.signing?.performed === true &&
      receipt.signing?.fingerprint === signerFingerprint &&
      receipt.signing?.signatureEntries === 7,
    'signing receipt identity or signature count mismatch'
  );
  invariant(
    receipt.bundle?.name === bundleName &&
      receipt.bundle?.bytes === bundle.bytes &&
      receipt.bundle?.sha256 === bundle.sha256 &&
      receipt.bundle?.entries === 42,
    'signing receipt bundle identity mismatch'
  );
  invariant(
    receipt.gates?.productionSigned === true,
    'signing receipt omits production-signed state'
  );
  invariant(
    receipt.gates?.releaseReady === false &&
      receipt.gates?.uploadAuthorized === false &&
      receipt.gates?.publicationAuthorized === false,
    'signing receipt exceeds authorized gate state'
  );
  invariant(
    receipt.operations?.network === false &&
      receipt.operations?.upload === false &&
      receipt.operations?.publication === false,
    'signing receipt claims an external operation'
  );
  return {
    bundleBytes: bundle.bytes,
    bundleEntries: entries.size,
    bundleSha256: bundle.sha256,
    outputLedgerSha256: sha(outputLedgerBuffer),
    signatureEntries: 7,
  };
}

export function verifySignedCentralBundleAgainstPrepared({
  manifest,
  manifestSha256,
  preparedDirectory,
  authorizationPath,
  expectedAuthorizationSha256,
  legalApprovalPath,
  releaseApprovalPath,
  outputDirectory,
  signerFingerprint,
  signatureVerifier,
  preparedVerifier,
  allowFixtureManifest = false,
}) {
  validateManifest(manifest, manifestSha256, allowFixtureManifest);
  for (const [path, label] of [
    [preparedDirectory, 'prepared directory'],
    [authorizationPath, 'authorization path'],
    [legalApprovalPath, 'legal approval evidence path'],
    [releaseApprovalPath, 'release approval evidence path'],
    [outputDirectory, 'signed output directory'],
  ])
    assertAbsolute(path, label);
  assertDirectory(preparedDirectory, 'prepared directory');
  const authFile = inspectRegularFile(authorizationPath, true);
  invariant(
    /^[a-f0-9]{64}$/u.test(expectedAuthorizationSha256 ?? ''),
    'NFV_MAVEN_SIGNING_AUTHORIZATION_SHA256 must be a full SHA-256'
  );
  invariant(
    authFile.sha256 === expectedAuthorizationSha256,
    'signing authorization file SHA-256 does not match the separately supplied digest'
  );
  const authorization = parseJson(authFile.buffer, 'signing authorization');
  const verifier = resolvePreparedVerifier(
    manifest,
    preparedVerifier,
    allowFixtureManifest
  );
  verifier({
    manifest,
    manifestSha256,
    outputDirectory: preparedDirectory,
    allowFixtureManifest,
  });
  const prepared = verifyPreparedPacketIdentity(preparedDirectory, manifest);
  validateAuthorization({
    authorization,
    authorizationSha256: authFile.sha256,
    manifest,
    manifestSha256,
    unsignedBundleSha256: prepared.bundle.sha256,
    unsignedPreparationReceiptSha256: prepared.receiptFile.sha256,
    signerFingerprint,
  });
  verifyApprovalEvidenceFiles({
    authorization,
    legalApprovalPath,
    releaseApprovalPath,
  });
  const result = verifySignedCentralBundle({
    manifest,
    manifestSha256,
    authorization,
    authorizationSha256: authFile.sha256,
    legalApprovalPath,
    releaseApprovalPath,
    outputDirectory,
    signatureVerifier,
    signerFingerprint,
    allowFixtureManifest,
  });
  const signingReceipt = parseJson(
    inspectRegularFile(join(outputDirectory, SIGNING_RECEIPT_NAME), true)
      .buffer,
    'signing receipt'
  );
  invariant(
    signingReceipt.unsignedInput?.bundleSha256 === prepared.bundle.sha256 &&
      signingReceipt.unsignedInput?.preparationReceiptSha256 ===
        prepared.receiptFile.sha256,
    'signed output does not bind the independently reopened unsigned packet'
  );
  return result;
}

export function signPreparedCentralBundle({
  manifest,
  manifestSha256,
  preparedDirectory,
  authorizationPath,
  expectedAuthorizationSha256,
  legalApprovalPath,
  releaseApprovalPath,
  outputDirectory,
  signerFingerprint,
  signPrimary,
  signatureVerifier,
  preparedVerifier,
  allowFixtureManifest = false,
}) {
  validateManifest(manifest, manifestSha256, allowFixtureManifest);
  for (const [path, label] of [
    [preparedDirectory, 'prepared directory'],
    [authorizationPath, 'authorization path'],
    [legalApprovalPath, 'legal approval evidence path'],
    [releaseApprovalPath, 'release approval evidence path'],
    [outputDirectory, 'output directory'],
  ])
    assertAbsolute(path, label);
  assertDirectory(preparedDirectory, 'prepared directory');
  invariant(
    !existsSync(outputDirectory),
    `output already exists: ${outputDirectory}`
  );
  invariant(typeof signPrimary === 'function', 'primary signer is required');
  invariant(
    typeof signatureVerifier === 'function',
    'signature verifier is required'
  );
  invariant(
    /^[A-F0-9]{40}$/u.test(signerFingerprint ?? ''),
    'full signing fingerprint is required'
  );
  const authFile = inspectRegularFile(authorizationPath, true);
  invariant(
    /^[a-f0-9]{64}$/u.test(expectedAuthorizationSha256 ?? ''),
    'NFV_MAVEN_SIGNING_AUTHORIZATION_SHA256 must be a full SHA-256'
  );
  invariant(
    authFile.sha256 === expectedAuthorizationSha256,
    'signing authorization file SHA-256 does not match the separately supplied digest'
  );
  const authorization = parseJson(authFile.buffer, 'signing authorization');

  const verifier = resolvePreparedVerifier(
    manifest,
    preparedVerifier,
    allowFixtureManifest
  );
  verifier({
    manifest,
    manifestSha256,
    outputDirectory: preparedDirectory,
    allowFixtureManifest,
  });
  const prepared = verifyPreparedPacketIdentity(preparedDirectory, manifest);
  validateAuthorization({
    authorization,
    authorizationSha256: authFile.sha256,
    manifest,
    manifestSha256,
    unsignedBundleSha256: prepared.bundle.sha256,
    unsignedPreparationReceiptSha256: prepared.receiptFile.sha256,
    signerFingerprint,
  });
  const approvalEvidence = verifyApprovalEvidenceFiles({
    authorization,
    legalApprovalPath,
    releaseApprovalPath,
  });
  const entries = readZipEntries(prepared.bundle.buffer);
  const primaries = verifyUnsignedEntries(entries, manifest);
  const signedEntries = new Map(entries);
  for (const [path, primary] of primaries) {
    const signature = signPrimary({
      path,
      primary,
      fingerprint: signerFingerprint,
    });
    invariant(
      Buffer.isBuffer(signature) && signature.length > 0,
      `signer returned no signature: ${path}`
    );
    signatureVerifier({
      path,
      primary,
      signature,
      fingerprint: signerFingerprint,
    });
    signedEntries.set(`${path}.asc`, signature);
  }
  invariant(
    signedEntries.size === 42,
    'signed bundle must contain exactly 42 entries'
  );
  const signedBundle = createDeterministicZip(
    signedEntries,
    manifest.sourceDateEpoch
  );
  const bundleName = signedBundleName(manifest);
  const bundleSha256 = sha(signedBundle);
  const entryLedger = sha256Ledger(
    [...signedEntries].map(([path, buffer]) => ({ path, sha256: sha(buffer) }))
  );
  const receipt = {
    schemaVersion: 1,
    status: 'SIGNED_VALIDATION_ONLY_NON_PUBLISHABLE',
    coordinate: manifest.coordinate.gav,
    exactManifest: { sha256: manifestSha256 },
    unsignedInput: {
      bundleSha256: prepared.bundle.sha256,
      preparationReceiptSha256: prepared.receiptFile.sha256,
    },
    authorization: {
      id: authorization.authorizationId,
      sha256: authFile.sha256,
      legalEvidence: approvalEvidence.legalReview,
      releaseApprovalEvidence: approvalEvidence.releaseApproval,
    },
    signing: {
      performed: true,
      fingerprint: signerFingerprint,
      signatureEntries: 7,
    },
    bundle: {
      name: bundleName,
      bytes: signedBundle.length,
      sha256: bundleSha256,
      entries: 42,
    },
    gates: {
      releaseReady: false,
      productionSigned: true,
      uploadAuthorized: false,
      publicationAuthorized: false,
    },
    operations: { network: false, upload: false, publication: false },
  };
  const parent = dirname(outputDirectory);
  mkdirSync(parent, { recursive: true });
  const temporary = mkdtempSync(
    join(parent, `.${basename(outputDirectory)}.prepare.`)
  );
  let keepTemporary = true;
  try {
    const outputs = new Map([
      [bundleName, signedBundle],
      [`${bundleName}.sha256`, Buffer.from(`${bundleSha256}\n`)],
      [ENTRY_LEDGER_NAME, entryLedger],
      [SIGNING_RECEIPT_NAME, Buffer.from(canonicalJson(receipt))],
    ]);
    for (const [name, buffer] of outputs) {
      writeFileSync(join(temporary, name), buffer, { flag: 'wx', mode: 0o644 });
    }
    writeFileSync(
      join(temporary, OUTPUT_LEDGER_NAME),
      sha256Ledger(
        [...outputs].map(([path, buffer]) => ({ path, sha256: sha(buffer) }))
      ),
      { flag: 'wx', mode: 0o644 }
    );
    const verified = verifySignedCentralBundle({
      manifest,
      manifestSha256,
      authorization,
      authorizationSha256: authFile.sha256,
      legalApprovalPath,
      releaseApprovalPath,
      outputDirectory: temporary,
      signatureVerifier,
      signerFingerprint,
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

function exactManifest(kind) {
  if (kind.startsWith('registry-')) {
    return registryManifest(kind.slice('registry-'.length));
  }
  const record = EXACT_MANIFESTS[kind];
  invariant(
    Object.hasOwn(EXACT_MANIFESTS, kind),
    `unsupported coordinate kind: ${kind}`
  );
  const file = inspectRegularFile(record.path, true);
  invariant(
    file.sha256 === record.sha256,
    `${kind} exact manifest SHA-256 mismatch`
  );
  return {
    manifest: parseJson(file.buffer, `${kind} exact manifest`),
    manifestSha256: file.sha256,
    verifier: record.verifier,
  };
}

export function createGpgAdapter(
  fingerprint,
  workspace,
  { requireSecretKey = true } = {}
) {
  invariant(
    /^[A-F0-9]{40}$/u.test(fingerprint),
    'GPG fingerprint must be 40 uppercase hex characters'
  );
  const listing = execFileSync(
    'gpg',
    [
      '--batch',
      '--with-colons',
      '--fingerprint',
      requireSecretKey ? '--list-secret-keys' : '--list-keys',
      fingerprint,
    ],
    { encoding: 'utf8', maxBuffer: 2 * 1024 * 1024 }
  );
  const fingerprints = listing
    .split('\n')
    .filter((line) => line.startsWith('fpr:'))
    .map((line) => line.split(':')[9]);
  invariant(
    fingerprints.includes(fingerprint),
    `configured GPG ${requireSecretKey ? 'secret key' : 'public key'} fingerprint is unavailable`
  );
  let sequence = 0;
  const paths = (path) => {
    sequence += 1;
    const stem = `${String(sequence).padStart(2, '0')}-${sha(Buffer.from(path)).slice(0, 16)}`;
    return {
      primary: join(workspace, `${stem}.primary`),
      signature: join(workspace, `${stem}.asc`),
    };
  };
  const verify = ({ path, primary, signature }) => {
    const files = paths(`verify:${path}`);
    try {
      writeFileSync(files.primary, primary, { flag: 'wx', mode: 0o600 });
      writeFileSync(files.signature, signature, { flag: 'wx', mode: 0o600 });
      const status = execFileSync(
        'gpg',
        [
          '--batch',
          '--no-auto-key-retrieve',
          '--auto-key-locate',
          'clear',
          '--status-fd',
          '1',
          '--verify',
          files.signature,
          files.primary,
        ],
        {
          encoding: 'utf8',
          maxBuffer: 2 * 1024 * 1024,
          stdio: ['ignore', 'pipe', 'ignore'],
        }
      );
      invariant(
        status
          .split('\n')
          .some((line) => line.startsWith(`[GNUPG:] VALIDSIG ${fingerprint} `)),
        `GPG signature did not validate with the authorized fingerprint: ${path}`
      );
    } finally {
      rmSync(files.primary, { force: true });
      rmSync(files.signature, { force: true });
    }
  };
  const sign = ({ path, primary }) => {
    invariant(requireSecretKey, 'GPG adapter was opened for verification only');
    const files = paths(`sign:${path}`);
    try {
      writeFileSync(files.primary, primary, { flag: 'wx', mode: 0o600 });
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
          files.signature,
          files.primary,
        ],
        { stdio: ['ignore', 'ignore', 'inherit'] }
      );
      return inspectRegularFile(files.signature, true).buffer;
    } finally {
      rmSync(files.primary, { force: true });
      rmSync(files.signature, { force: true });
    }
  };
  return { sign, verify };
}

function usage() {
  return [
    'Create an authorized, signed, validation-only Maven Central bundle:',
    '  NFV_MAVEN_GPG_KEY_FINGERPRINT=<40-hex fingerprint> \\',
    '  NFV_MAVEN_SIGNING_AUTHORIZATION_SHA256=<64-hex sha256> \\',
    '  sign-prepared-central-bundle.mjs --coordinate registry-libreoffice|registry-pdfium|libreoffice|pdfium \\',
    '    --prepared /absolute/unsigned-evidence \\',
    '    --authorization /absolute/approved-authorization.json \\',
    '    --legal-approval /absolute/legal-approval-evidence \\',
    '    --release-approval /absolute/release-approval-evidence \\',
    '    --output /absolute/new-signed-evidence',
    '',
    'Independently reopen a signed bundle using the public key:',
    '  NFV_MAVEN_GPG_KEY_FINGERPRINT=<40-hex fingerprint> \\',
    '  NFV_MAVEN_SIGNING_AUTHORIZATION_SHA256=<64-hex sha256> \\',
    '  sign-prepared-central-bundle.mjs --coordinate registry-libreoffice|registry-pdfium|libreoffice|pdfium \\',
    '    --prepared /absolute/unsigned-evidence \\',
    '    --authorization /absolute/approved-authorization.json \\',
    '    --legal-approval /absolute/legal-approval-evidence \\',
    '    --release-approval /absolute/release-approval-evidence \\',
    '    --verify-existing /absolute/signed-evidence',
    '',
    'This command never accesses the network, uploads, validates remotely, or publishes.',
  ].join('\n');
}

function parseArguments(argv) {
  if (argv.length === 1 && argv[0] === '--help') return { help: true };
  const required = new Set([
    '--coordinate',
    '--prepared',
    '--authorization',
    '--legal-approval',
    '--release-approval',
  ]);
  const modes = new Set(['--output', '--verify-existing']);
  const allowed = new Set([...required, ...modes]);
  invariant(argv.length === 12, `invalid arguments\n${usage()}`);
  const result = {};
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index];
    invariant(allowed.has(flag), `unknown or misplaced argument: ${flag}`);
    invariant(!Object.hasOwn(result, flag), `duplicate argument: ${flag}`);
    result[flag] = argv[index + 1];
  }
  for (const flag of required)
    invariant(Object.hasOwn(result, flag), `missing argument: ${flag}`);
  const selectedModes = [...modes].filter((flag) =>
    Object.hasOwn(result, flag)
  );
  invariant(
    selectedModes.length === 1,
    'exactly one of --output or --verify-existing is required'
  );
  return {
    kind: result['--coordinate'],
    preparedDirectory: result['--prepared'],
    authorizationPath: result['--authorization'],
    legalApprovalPath: result['--legal-approval'],
    releaseApprovalPath: result['--release-approval'],
    outputDirectory: result[selectedModes[0]],
    verifyExisting: selectedModes[0] === '--verify-existing',
  };
}

function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(`${usage()}\n`);
    return;
  }
  invariant(
    !process.env.CENTRAL_AUTH,
    'CENTRAL_AUTH must be unset: this tool never uploads'
  );
  invariant(
    !process.env.CENTRAL_TOKEN_USERNAME,
    'Central token variables must be unset'
  );
  invariant(
    !process.env.CENTRAL_TOKEN_PASSWORD,
    'Central token variables must be unset'
  );
  const fingerprint = process.env.NFV_MAVEN_GPG_KEY_FINGERPRINT ?? '';
  const expectedAuthorizationSha256 =
    process.env.NFV_MAVEN_SIGNING_AUTHORIZATION_SHA256 ?? '';
  const loaded = exactManifest(options.kind);
  assertAbsolute(options.outputDirectory, 'output directory');
  const workspaceParent = options.verifyExisting
    ? dirname(options.preparedDirectory)
    : dirname(options.outputDirectory);
  if (!options.verifyExisting) mkdirSync(workspaceParent, { recursive: true });
  assertDirectory(workspaceParent, 'GPG workspace parent');
  const gpgWorkspace = mkdtempSync(join(workspaceParent, '.maven-gpg.'));
  try {
    const gpg = createGpgAdapter(fingerprint, gpgWorkspace, {
      requireSecretKey: !options.verifyExisting,
    });
    const common = {
      ...loaded,
      ...options,
      expectedAuthorizationSha256,
      signerFingerprint: fingerprint,
      signatureVerifier: gpg.verify,
    };
    const result = options.verifyExisting
      ? verifySignedCentralBundleAgainstPrepared(common)
      : signPreparedCentralBundle({ ...common, signPrimary: gpg.sign });
    process.stdout.write(
      canonicalJson({
        ...result,
        networkUsed: false,
        uploadPerformed: false,
        publicationPerformed: false,
      })
    );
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
