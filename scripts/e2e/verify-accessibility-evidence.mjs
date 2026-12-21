#!/usr/bin/env node

import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import {
  closeSync,
  lstatSync,
  openSync,
  readFileSync,
  readdirSync,
  readSync,
  realpathSync,
} from 'node:fs';
import { basename, isAbsolute, relative, resolve, sep } from 'node:path';

const SHA256_PATTERN = /^[a-f0-9]{64}$/u;
const COMMIT_PATTERN = /^[a-f0-9]{40}$/u;
const RFC3339_UTC_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/u;
const MAXIMUM_MANIFEST_BYTES = 8 * 1024 * 1024;
const MAXIMUM_TEXT_EVIDENCE_BYTES = 32 * 1024 * 1024;
const MAXIMUM_IMAGE_BYTES = 128 * 1024 * 1024;
const MAXIMUM_RELEASE_ARTIFACT_BYTES = 8 * 1024 * 1024 * 1024;
const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);
const PNG_IHDR = Buffer.from([0x49, 0x48, 0x44, 0x52]);
const PNG_IEND = Buffer.from([0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
const ZIP_END_OF_CENTRAL_DIRECTORY = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
const ZIP_SIGNATURES = Object.freeze([
  Buffer.from([0x50, 0x4b, 0x03, 0x04]),
  Buffer.from([0x50, 0x4b, 0x05, 0x06]),
  Buffer.from([0x50, 0x4b, 0x07, 0x08]),
]);

export const ACCESSIBILITY_RELEASES = Object.freeze([
  '1.0.0-rc.1',
  '1.0.0-rc.2',
  '1.0.0',
  '1.0.1',
]);

export const ACCESSIBILITY_SURFACES = Object.freeze([
  'password-pdf',
  'password-office',
  'pdf',
  'text',
  'markdown',
  'rtf',
  'csv',
  'tsv',
  'writer',
  'spreadsheet',
  'presentation',
]);

export const ACCESSIBILITY_TECHNOLOGIES = Object.freeze({
  ios: Object.freeze(['voiceover', 'switch-control']),
  android: Object.freeze(['talkback', 'switch-access']),
});

const PLATFORM_KEYS = Object.freeze(['android', 'ios']);
const REQUIRED_ASSERTIONS = Object.freeze([
  'focusOrder',
  'labelsRolesStates',
  'announcements',
  'activation',
  'sourceUnchanged',
]);

function isPlainObject(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

function containsControlCharacter(value) {
  for (const character of value) {
    const codePoint = character.codePointAt(0);
    if (codePoint <= 0x1f || codePoint === 0x7f) return true;
  }
  return false;
}

function isSafeRelativePath(value) {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 1024 &&
    !isAbsolute(value) &&
    !value.includes('\\') &&
    !containsControlCharacter(value) &&
    value
      .split('/')
      .every(
        (component) =>
          component !== '' && component !== '.' && component !== '..'
      )
  );
}

function validateExactKeys(value, expected, label, errors) {
  if (!isPlainObject(value)) {
    errors.push(`${label} must be an object`);
    return false;
  }
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  if (
    actual.length !== wanted.length ||
    actual.some((key, index) => key !== wanted[index])
  ) {
    errors.push(
      `${label} keys must equal ${wanted.join(', ')}; received ${actual.join(', ')}`
    );
    return false;
  }
  return true;
}

function validateDigest(value, label, errors) {
  if (typeof value !== 'string' || !SHA256_PATTERN.test(value)) {
    errors.push(`${label} must be a lowercase SHA-256 digest`);
    return false;
  }
  return true;
}

function validateString(value, label, errors) {
  if (
    typeof value !== 'string' ||
    value.trim() === '' ||
    value.length > 1024 ||
    containsControlCharacter(value)
  ) {
    errors.push(`${label} must be a non-empty bounded string`);
    return false;
  }
  return true;
}

function validateTimestamp(value, label, errors) {
  if (
    typeof value !== 'string' ||
    !RFC3339_UTC_PATTERN.test(value) ||
    Number.isNaN(Date.parse(value))
  ) {
    errors.push(`${label} must be an RFC 3339 UTC timestamp without fractions`);
    return false;
  }
  return true;
}

function resolveRegularFile(root, path, label, maximumBytes) {
  if (!isSafeRelativePath(path)) {
    throw new Error(`${label} must be a safe relative POSIX path`);
  }
  const rootMetadata = lstatSync(root);
  if (!rootMetadata.isDirectory() || rootMetadata.isSymbolicLink()) {
    throw new Error('evidence root must be a non-symlink directory');
  }
  const realRoot = realpathSync(root);
  let componentPath = resolve(root);
  for (const component of path.split('/')) {
    componentPath = resolve(componentPath, component);
    if (lstatSync(componentPath).isSymbolicLink()) {
      throw new Error(`${label} contains a symbolic-link path component`);
    }
  }
  const candidate = resolve(root, path);
  const metadata = lstatSync(candidate);
  if (!metadata.isFile() || metadata.isSymbolicLink()) {
    throw new Error(`${label} must be a regular non-symlink file`);
  }
  const realCandidate = realpathSync(candidate);
  const fromRoot = relative(realRoot, realCandidate);
  if (
    fromRoot === '..' ||
    fromRoot.startsWith(`..${sep}`) ||
    isAbsolute(fromRoot)
  ) {
    throw new Error(`${label} resolves outside the evidence root`);
  }
  if (metadata.size <= 0 || metadata.size > maximumBytes) {
    throw new Error(
      `${label} size must be between 1 and ${maximumBytes} bytes`
    );
  }
  return { path: realCandidate, metadata };
}

function hashFile(path) {
  const descriptor = openSync(path, 'r');
  const hash = createHash('sha256');
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  try {
    for (;;) {
      const bytesRead = readSync(descriptor, buffer, 0, buffer.length, null);
      if (bytesRead === 0) break;
      hash.update(buffer.subarray(0, bytesRead));
    }
  } finally {
    closeSync(descriptor);
  }
  return hash.digest('hex');
}

function readPrefix(path, length) {
  const descriptor = openSync(path, 'r');
  const buffer = Buffer.alloc(length);
  try {
    const bytesRead = readSync(descriptor, buffer, 0, length, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    closeSync(descriptor);
  }
}

function readSuffix(path, length) {
  const metadata = lstatSync(path);
  const bytesToRead = Math.min(length, metadata.size);
  const descriptor = openSync(path, 'r');
  const buffer = Buffer.alloc(bytesToRead);
  try {
    const bytesRead = readSync(
      descriptor,
      buffer,
      0,
      bytesToRead,
      metadata.size - bytesToRead
    );
    return buffer.subarray(0, bytesRead);
  } finally {
    closeSync(descriptor);
  }
}

function startsWith(bytes, signature) {
  return (
    bytes.length >= signature.length &&
    signature.every((byte, index) => bytes[index] === byte)
  );
}

function includesBytes(bytes, signature) {
  return bytes.indexOf(signature) !== -1;
}

function validateArtifactReference(
  root,
  reference,
  label,
  maximumBytes,
  errors
) {
  if (!validateExactKeys(reference, ['path', 'sha256'], label, errors)) {
    return undefined;
  }
  validateDigest(reference.sha256, `${label} SHA-256`, errors);
  let file;
  try {
    file = resolveRegularFile(root, reference.path, label, maximumBytes);
  } catch (error) {
    errors.push(
      `${label} could not be read: ${error instanceof Error ? error.message : String(error)}`
    );
    return undefined;
  }
  const actualSha256 = hashFile(file.path);
  if (actualSha256 !== reference.sha256) {
    errors.push(`${label} content does not match its declared SHA-256`);
  }
  return Object.assign({}, file, { sha256: actualSha256 });
}

function validatePngArtifact(root, reference, label, errors) {
  const artifact = validateArtifactReference(
    root,
    reference,
    label,
    MAXIMUM_IMAGE_BYTES,
    errors
  );
  if (artifact !== undefined) {
    if (!reference.path.endsWith('.png')) {
      errors.push(`${label} path must end with .png`);
    }
    const prefix = readPrefix(artifact.path, 24);
    const suffix = readSuffix(artifact.path, PNG_IEND.length);
    if (
      !startsWith(prefix, PNG_SIGNATURE) ||
      !startsWith(prefix.subarray(12), PNG_IHDR) ||
      !startsWith(suffix, PNG_IEND)
    ) {
      errors.push(`${label} must contain a PNG image`);
    }
  }
  return artifact;
}

function validateZipArtifact(root, reference, label, errors) {
  const artifact = validateArtifactReference(
    root,
    reference,
    label,
    MAXIMUM_RELEASE_ARTIFACT_BYTES,
    errors
  );
  if (
    artifact !== undefined &&
    (!ZIP_SIGNATURES.some((signature) =>
      startsWith(readPrefix(artifact.path, signature.length), signature)
    ) ||
      !includesBytes(
        readSuffix(artifact.path, 65557),
        ZIP_END_OF_CENTRAL_DIRECTORY
      ))
  ) {
    errors.push(`${label} must contain a ZIP-based release artifact`);
  }
  return artifact;
}

function collectArtifactPaths(value, paths) {
  if (Array.isArray(value)) {
    for (const item of value) collectArtifactPaths(item, paths);
    return;
  }
  if (!isPlainObject(value)) return;
  const keys = Object.keys(value).sort();
  if (
    keys.length === 2 &&
    keys[0] === 'path' &&
    keys[1] === 'sha256' &&
    typeof value.path === 'string'
  ) {
    paths.add(value.path);
    return;
  }
  for (const item of Object.values(value)) collectArtifactPaths(item, paths);
}

function inventoryEvidence(root) {
  const files = [];
  let entries = 0;
  const visit = (directory, prefix, depth) => {
    if (depth > 16) throw new Error('evidence directory depth exceeds 16');
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      entries += 1;
      if (entries > 5000) {
        throw new Error('evidence contains more than 5000 entries');
      }
      const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      if (!isSafeRelativePath(path)) {
        throw new Error(
          `evidence contains unsafe path ${JSON.stringify(path)}`
        );
      }
      if (entry.isSymbolicLink()) {
        throw new Error(`evidence contains symbolic link ${path}`);
      }
      if (entry.isDirectory()) {
        visit(resolve(directory, entry.name), path, depth + 1);
      } else if (entry.isFile()) {
        files.push(path);
      } else {
        throw new Error(`evidence contains unsupported entry ${path}`);
      }
    }
  };
  visit(root, '', 0);
  return files.sort();
}

function parseJsonEvidence(file, label, errors) {
  if (file === undefined) return undefined;
  try {
    return JSON.parse(readFileSync(file.path, 'utf8'));
  } catch (error) {
    errors.push(
      `${label} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`
    );
    return undefined;
  }
}

function expectedCaseKeys() {
  const keys = new Set();
  for (const platform of PLATFORM_KEYS) {
    for (const technology of ACCESSIBILITY_TECHNOLOGIES[platform]) {
      for (const surface of ACCESSIBILITY_SURFACES) {
        for (const pass of [1, 2]) {
          keys.add(`${platform}/${technology}/${surface}/${pass}`);
        }
      }
    }
  }
  return keys;
}

function validateDeviceEvidence(root, platform, record, errors) {
  const label = `platforms.${platform}`;
  if (
    !validateExactKeys(
      record,
      [
        'appArtifact',
        'assistiveTechnologies',
        'device',
        'deviceEvidence',
        'engineArtifact',
        'physicalDevice',
      ],
      label,
      errors
    )
  ) {
    return undefined;
  }
  if (record.physicalDevice !== true) {
    errors.push(`${label}.physicalDevice must equal true`);
  }
  const device = isPlainObject(record.device) ? record.device : {};
  if (
    validateExactKeys(
      record.device,
      [
        'architecture',
        'identifierSha256',
        'model',
        'osVersion',
        'platformBuild',
      ],
      `${label}.device`,
      errors
    )
  ) {
    validateDigest(
      record.device.identifierSha256,
      `${label}.device.identifierSha256`,
      errors
    );
    validateString(record.device.model, `${label}.device.model`, errors);
    validateString(
      record.device.osVersion,
      `${label}.device.osVersion`,
      errors
    );
    validateString(
      record.device.architecture,
      `${label}.device.architecture`,
      errors
    );
    validateString(
      record.device.platformBuild,
      `${label}.device.platformBuild`,
      errors
    );
  }
  const expectedTechnologies = ACCESSIBILITY_TECHNOLOGIES[platform];
  if (
    !Array.isArray(record.assistiveTechnologies) ||
    record.assistiveTechnologies.length !== expectedTechnologies.length ||
    record.assistiveTechnologies.some(
      (technology, index) => technology !== expectedTechnologies[index]
    )
  ) {
    errors.push(
      `${label}.assistiveTechnologies must equal ${expectedTechnologies.join(', ')}`
    );
  }
  const appArtifact = validateZipArtifact(
    root,
    record.appArtifact,
    `${label}.appArtifact`,
    errors
  );
  const engineArtifact = validateZipArtifact(
    root,
    record.engineArtifact,
    `${label}.engineArtifact`,
    errors
  );
  const deviceEvidenceFile = validateArtifactReference(
    root,
    record.deviceEvidence,
    `${label}.deviceEvidence`,
    MAXIMUM_TEXT_EVIDENCE_BYTES,
    errors
  );
  const deviceEvidence = parseJsonEvidence(
    deviceEvidenceFile,
    `${label}.deviceEvidence`,
    errors
  );
  if (
    validateExactKeys(
      deviceEvidence,
      [
        'architecture',
        'deviceIdentifierSha256',
        'model',
        'osVersion',
        'platformBuild',
        'physicalDevice',
        'platform',
        'schemaVersion',
        platform === 'android' ? 'qemu' : 'simulator',
      ],
      `${label}.deviceEvidence content`,
      errors
    )
  ) {
    if (deviceEvidence.schemaVersion !== 1) {
      errors.push(`${label}.deviceEvidence schemaVersion must equal 1`);
    }
    if (
      deviceEvidence.platform !== platform ||
      deviceEvidence.physicalDevice !== true ||
      (platform === 'android'
        ? deviceEvidence.qemu !== false
        : deviceEvidence.simulator !== false)
    ) {
      errors.push(
        `${label}.deviceEvidence must attest a physical ${platform} device`
      );
    }
    if (deviceEvidence.deviceIdentifierSha256 !== device.identifierSha256) {
      errors.push(
        `${label}.deviceEvidence deviceIdentifierSha256 does not match the manifest`
      );
    }
    for (const field of [
      'model',
      'osVersion',
      'architecture',
      'platformBuild',
    ]) {
      if (deviceEvidence[field] !== device[field]) {
        errors.push(
          `${label}.deviceEvidence ${field} does not match the manifest`
        );
      }
    }
  }
  if (
    isPlainObject(record.appArtifact) &&
    typeof record.appArtifact.path === 'string' &&
    !record.appArtifact.path.endsWith(platform === 'android' ? '.apk' : '.ipa')
  ) {
    errors.push(`${label}.appArtifact path has the wrong platform extension`);
  }
  if (
    isPlainObject(record.engineArtifact) &&
    typeof record.engineArtifact.path === 'string' &&
    !record.engineArtifact.path.endsWith(
      platform === 'android' ? '.aar' : '.zip'
    )
  ) {
    errors.push(
      `${label}.engineArtifact path has the wrong platform extension`
    );
  }
  return {
    appArtifact: appArtifact === undefined ? undefined : record.appArtifact,
    engineArtifact:
      engineArtifact === undefined ? undefined : record.engineArtifact,
  };
}

function validateSourceRecord(root, reference, expected, phase, label, errors) {
  const file = validateArtifactReference(
    root,
    reference,
    label,
    MAXIMUM_TEXT_EVIDENCE_BYTES,
    errors
  );
  const record = parseJsonEvidence(file, label, errors);
  if (
    validateExactKeys(
      record,
      ['fixture', 'phase', 'schemaVersion', 'sha256'],
      `${label} content`,
      errors
    )
  ) {
    if (record.schemaVersion !== 1) {
      errors.push(`${label} schemaVersion must equal 1`);
    }
    if (
      record.fixture !== expected.name ||
      record.phase !== phase ||
      record.sha256 !== expected.expectedSha256
    ) {
      errors.push(`${label} content does not match the fixture ${phase} state`);
    }
  }
}

function validateDiffReport(root, testCase, caseLabel, errors) {
  const reportFile = validateArtifactReference(
    root,
    testCase.diff.report,
    `${caseLabel}.diff.report`,
    MAXIMUM_TEXT_EVIDENCE_BYTES,
    errors
  );
  const report = parseJsonEvidence(
    reportFile,
    `${caseLabel}.diff.report`,
    errors
  );
  if (
    validateExactKeys(
      report,
      [
        'actualSha256',
        'baselineSha256',
        'diffImageSha256',
        'maximumMismatchRatio',
        'mismatchRatio',
        'passed',
        'schemaVersion',
      ],
      `${caseLabel}.diff.report content`,
      errors
    )
  ) {
    if (report.schemaVersion !== 1) {
      errors.push(`${caseLabel}.diff.report schemaVersion must equal 1`);
    }
    const screenshot = isPlainObject(testCase.screenshot)
      ? testCase.screenshot
      : {};
    const baseline = isPlainObject(testCase.baseline) ? testCase.baseline : {};
    const baselineArtifact = isPlainObject(baseline.artifact)
      ? baseline.artifact
      : {};
    const diff = isPlainObject(testCase.diff) ? testCase.diff : {};
    const diffImage = isPlainObject(diff.image) ? diff.image : {};
    const expected = {
      actualSha256: screenshot.sha256,
      baselineSha256: baselineArtifact.sha256,
      diffImageSha256: diffImage.sha256,
      maximumMismatchRatio: diff.maximumMismatchRatio,
      mismatchRatio: diff.mismatchRatio,
      passed: true,
    };
    for (const [field, value] of Object.entries(expected)) {
      if (report[field] !== value) {
        errors.push(
          `${caseLabel}.diff.report ${field} does not match the manifest`
        );
      }
    }
  }
}

function validateInteractionLog(root, testCase, caseLabel, errors) {
  const file = validateArtifactReference(
    root,
    testCase.interactionLog,
    `${caseLabel}.interactionLog`,
    MAXIMUM_TEXT_EVIDENCE_BYTES,
    errors
  );
  if (file !== undefined && !testCase.interactionLog.path.endsWith('.json')) {
    errors.push(`${caseLabel}.interactionLog path must end with .json`);
  }
  const record = parseJsonEvidence(file, `${caseLabel}.interactionLog`, errors);
  if (
    validateExactKeys(
      record,
      [
        'activation',
        'announcements',
        'assistiveTechnology',
        'focusOrder',
        'labelsRolesStates',
        'noCrash',
        'pass',
        'platform',
        'schemaVersion',
        'surface',
      ],
      `${caseLabel}.interactionLog content`,
      errors
    )
  ) {
    if (record.schemaVersion !== 1) {
      errors.push(`${caseLabel}.interactionLog schemaVersion must equal 1`);
    }
    for (const field of [
      'platform',
      'assistiveTechnology',
      'surface',
      'pass',
    ]) {
      if (record[field] !== testCase[field]) {
        errors.push(
          `${caseLabel}.interactionLog ${field} does not match the case`
        );
      }
    }
    for (const field of [
      'focusOrder',
      'labelsRolesStates',
      'announcements',
      'activation',
      'noCrash',
    ]) {
      if (record[field] !== true) {
        errors.push(`${caseLabel}.interactionLog ${field} must equal true`);
      }
    }
  }
  return file;
}

function validateCase(root, testCase, index, platforms, seen, errors) {
  const caseLabel = `cases[${index}]`;
  if (
    !validateExactKeys(
      testCase,
      [
        'appArtifactSha256',
        'assertions',
        'assistiveTechnology',
        'baseline',
        'captureId',
        'completedAt',
        'diff',
        'engineArtifactSha256',
        'fixture',
        'interactionLog',
        'noCrash',
        'pass',
        'platform',
        'screenshot',
        'sourceAfterRecord',
        'sourceBeforeRecord',
        'surface',
        'tree',
      ],
      caseLabel,
      errors
    )
  ) {
    return;
  }
  const key = `${testCase.platform}/${testCase.assistiveTechnology}/${testCase.surface}/${String(testCase.pass)}`;
  if (seen.caseKeys.has(key)) errors.push(`${caseLabel} duplicates ${key}`);
  seen.caseKeys.add(key);
  if (!expectedCaseKeys().has(key)) {
    errors.push(`${caseLabel} has an unexpected matrix key ${key}`);
  }
  if (!validateString(testCase.captureId, `${caseLabel}.captureId`, errors)) {
    // The generic string diagnostic is sufficient.
  } else if (seen.captureIds.has(testCase.captureId)) {
    errors.push(`${caseLabel}.captureId must be unique`);
  } else {
    seen.captureIds.add(testCase.captureId);
  }
  validateTimestamp(testCase.completedAt, `${caseLabel}.completedAt`, errors);
  if (testCase.noCrash !== true)
    errors.push(`${caseLabel}.noCrash must equal true`);
  const platform = platforms[testCase.platform];
  if (platform !== undefined) {
    const appArtifact = isPlainObject(platform.appArtifact)
      ? platform.appArtifact
      : {};
    const engineArtifact = isPlainObject(platform.engineArtifact)
      ? platform.engineArtifact
      : {};
    if (testCase.appArtifactSha256 !== appArtifact.sha256) {
      errors.push(
        `${caseLabel}.appArtifactSha256 does not match its platform artifact`
      );
    }
    if (testCase.engineArtifactSha256 !== engineArtifact.sha256) {
      errors.push(
        `${caseLabel}.engineArtifactSha256 does not match its platform artifact`
      );
    }
  }
  if (
    validateExactKeys(
      testCase.fixture,
      ['afterSha256', 'beforeSha256', 'expectedSha256', 'name'],
      `${caseLabel}.fixture`,
      errors
    )
  ) {
    validateString(testCase.fixture.name, `${caseLabel}.fixture.name`, errors);
    for (const field of ['expectedSha256', 'beforeSha256', 'afterSha256']) {
      validateDigest(
        testCase.fixture[field],
        `${caseLabel}.fixture.${field}`,
        errors
      );
    }
    if (
      testCase.fixture.beforeSha256 !== testCase.fixture.expectedSha256 ||
      testCase.fixture.afterSha256 !== testCase.fixture.expectedSha256
    ) {
      errors.push(
        `${caseLabel}.fixture source changed or did not match its expected hash`
      );
    }
    validateSourceRecord(
      root,
      testCase.sourceBeforeRecord,
      testCase.fixture,
      'before',
      `${caseLabel}.sourceBeforeRecord`,
      errors
    );
    validateSourceRecord(
      root,
      testCase.sourceAfterRecord,
      testCase.fixture,
      'after',
      `${caseLabel}.sourceAfterRecord`,
      errors
    );
  }
  const uniqueCaseArtifacts = [
    [
      'tree',
      validateArtifactReference(
        root,
        testCase.tree,
        `${caseLabel}.tree`,
        MAXIMUM_TEXT_EVIDENCE_BYTES,
        errors
      ),
    ],
    [
      'interactionLog',
      validateInteractionLog(root, testCase, caseLabel, errors),
    ],
    [
      'screenshot',
      validatePngArtifact(
        root,
        testCase.screenshot,
        `${caseLabel}.screenshot`,
        errors
      ),
    ],
  ];
  for (const [field, artifact] of uniqueCaseArtifacts) {
    if (artifact !== undefined) {
      const prior = seen.uniqueArtifacts.get(testCase[field].path);
      if (prior !== undefined) {
        errors.push(`${caseLabel}.${field} reuses evidence from ${prior}`);
      } else {
        seen.uniqueArtifacts.set(testCase[field].path, `${caseLabel}.${field}`);
      }
    }
  }
  if (isPlainObject(testCase.tree) && typeof testCase.tree.path === 'string') {
    const expectedExtension = testCase.platform === 'android' ? '.xml' : '.txt';
    if (!testCase.tree.path.endsWith(expectedExtension)) {
      errors.push(`${caseLabel}.tree path must end with ${expectedExtension}`);
    } else if (testCase.platform === 'android') {
      const treeFile = uniqueCaseArtifacts[0][1];
      if (
        treeFile !== undefined &&
        !readPrefix(treeFile.path, 4096).toString('utf8').includes('<hierarchy')
      ) {
        errors.push(`${caseLabel}.tree must contain an Android hierarchy dump`);
      }
    }
  }
  if (
    validateExactKeys(
      testCase.baseline,
      ['artifact', 'reviewType', 'reviewedAt', 'reviewedBy'],
      `${caseLabel}.baseline`,
      errors
    )
  ) {
    validatePngArtifact(
      root,
      testCase.baseline.artifact,
      `${caseLabel}.baseline.artifact`,
      errors
    );
    if (testCase.baseline.reviewType !== 'human') {
      errors.push(`${caseLabel}.baseline.reviewType must equal human`);
    }
    validateString(
      testCase.baseline.reviewedBy,
      `${caseLabel}.baseline.reviewedBy`,
      errors
    );
    validateTimestamp(
      testCase.baseline.reviewedAt,
      `${caseLabel}.baseline.reviewedAt`,
      errors
    );
    const baselineKey = `${testCase.platform}/${testCase.assistiveTechnology}/${testCase.surface}`;
    const baselineArtifact = isPlainObject(testCase.baseline.artifact)
      ? testCase.baseline.artifact
      : {};
    const identity = `${baselineArtifact.path}:${baselineArtifact.sha256}`;
    const prior = seen.baselines.get(baselineKey);
    if (prior !== undefined && prior !== identity) {
      errors.push(
        `${caseLabel}.baseline must match the other pass for ${baselineKey}`
      );
    } else {
      seen.baselines.set(baselineKey, identity);
    }
  }
  if (
    validateExactKeys(
      testCase.diff,
      ['image', 'maximumMismatchRatio', 'mismatchRatio', 'passed', 'report'],
      `${caseLabel}.diff`,
      errors
    )
  ) {
    validatePngArtifact(
      root,
      testCase.diff.image,
      `${caseLabel}.diff.image`,
      errors
    );
    const screenshot = isPlainObject(testCase.screenshot)
      ? testCase.screenshot
      : {};
    const baseline = isPlainObject(testCase.baseline) ? testCase.baseline : {};
    const baselineArtifact = isPlainObject(baseline.artifact)
      ? baseline.artifact
      : {};
    const diffImage = isPlainObject(testCase.diff.image)
      ? testCase.diff.image
      : {};
    const imagePaths = [screenshot.path, baselineArtifact.path, diffImage.path];
    if (new Set(imagePaths).size !== imagePaths.length) {
      errors.push(
        `${caseLabel} screenshot, baseline, and diff image must be distinct`
      );
    }
    if (
      typeof testCase.diff.mismatchRatio !== 'number' ||
      !Number.isFinite(testCase.diff.mismatchRatio) ||
      testCase.diff.mismatchRatio < 0 ||
      testCase.diff.mismatchRatio > 1
    ) {
      errors.push(`${caseLabel}.diff.mismatchRatio must be between 0 and 1`);
    }
    if (
      typeof testCase.diff.maximumMismatchRatio !== 'number' ||
      !Number.isFinite(testCase.diff.maximumMismatchRatio) ||
      testCase.diff.maximumMismatchRatio < 0 ||
      testCase.diff.maximumMismatchRatio > 0.01
    ) {
      errors.push(
        `${caseLabel}.diff.maximumMismatchRatio must be between 0 and 0.01`
      );
    }
    if (
      testCase.diff.passed !== true ||
      testCase.diff.mismatchRatio > testCase.diff.maximumMismatchRatio
    ) {
      errors.push(
        `${caseLabel}.diff must pass its declared mismatch threshold`
      );
    }
    validateDiffReport(root, testCase, caseLabel, errors);
  }
  if (
    validateExactKeys(
      testCase.assertions,
      REQUIRED_ASSERTIONS,
      `${caseLabel}.assertions`,
      errors
    )
  ) {
    for (const assertion of REQUIRED_ASSERTIONS) {
      if (
        !validateExactKeys(
          testCase.assertions[assertion],
          ['evidence', 'passed'],
          `${caseLabel}.assertions.${assertion}`,
          errors
        )
      ) {
        continue;
      }
      if (testCase.assertions[assertion].passed !== true) {
        errors.push(
          `${caseLabel}.assertions.${assertion}.passed must equal true`
        );
      }
      validateString(
        testCase.assertions[assertion].evidence,
        `${caseLabel}.assertions.${assertion}.evidence`,
        errors
      );
    }
  }
}

export function verifyAccessibilityEvidence({
  evidenceRoot,
  expectedRelease,
  expectedSourceCommit,
  expectedAppSha256,
  expectedEngineSha256,
}) {
  const errors = [];
  if (typeof evidenceRoot !== 'string' || evidenceRoot.trim() === '') {
    return ['evidenceRoot is required'];
  }
  if (!ACCESSIBILITY_RELEASES.includes(expectedRelease)) {
    errors.push(
      `expectedRelease must be one of ${ACCESSIBILITY_RELEASES.join(', ')}`
    );
  }
  if (
    !COMMIT_PATTERN.test(
      expectedSourceCommit === undefined ? '' : expectedSourceCommit
    )
  ) {
    errors.push('expectedSourceCommit must be a lowercase 40-character commit');
  }
  for (const platform of PLATFORM_KEYS) {
    validateDigest(
      isPlainObject(expectedAppSha256)
        ? expectedAppSha256[platform]
        : undefined,
      `expected ${platform} app SHA-256`,
      errors
    );
    validateDigest(
      isPlainObject(expectedEngineSha256)
        ? expectedEngineSha256[platform]
        : undefined,
      `expected ${platform} engine SHA-256`,
      errors
    );
  }
  let manifestFile;
  let manifest;
  try {
    manifestFile = resolveRegularFile(
      evidenceRoot,
      'manifest.json',
      'manifest.json',
      MAXIMUM_MANIFEST_BYTES
    );
    manifest = JSON.parse(readFileSync(manifestFile.path, 'utf8'));
  } catch (error) {
    errors.push(
      `manifest.json could not be read: ${error instanceof Error ? error.message : String(error)}`
    );
    return [...new Set(errors)];
  }
  if (
    !validateExactKeys(
      manifest,
      [
        'cases',
        'passesPerCase',
        'platforms',
        'publicationApproved',
        'release',
        'schemaVersion',
        'sourceCommit',
        'status',
      ],
      'manifest',
      errors
    )
  ) {
    return [...new Set(errors)];
  }
  if (manifest.schemaVersion !== 1)
    errors.push('manifest.schemaVersion must equal 1');
  if (manifest.status !== 'captured, pending release approval') {
    errors.push(
      'manifest.status must equal captured, pending release approval'
    );
  }
  if (manifest.publicationApproved !== false) {
    errors.push('manifest.publicationApproved must explicitly equal false');
  }
  if (manifest.release !== expectedRelease) {
    errors.push('manifest.release does not match the expected release');
  }
  if (manifest.sourceCommit !== expectedSourceCommit) {
    errors.push(
      'manifest.sourceCommit does not match the expected source commit'
    );
  }
  if (manifest.passesPerCase !== 2)
    errors.push('manifest.passesPerCase must equal 2');
  const platforms = {};
  if (
    validateExactKeys(
      manifest.platforms,
      PLATFORM_KEYS,
      'manifest.platforms',
      errors
    )
  ) {
    for (const platform of PLATFORM_KEYS) {
      platforms[platform] = validateDeviceEvidence(
        evidenceRoot,
        platform,
        manifest.platforms[platform],
        errors
      );
      if (
        !isPlainObject(manifest.platforms[platform]) ||
        !isPlainObject(manifest.platforms[platform].appArtifact) ||
        manifest.platforms[platform].appArtifact.sha256 !==
          (isPlainObject(expectedAppSha256)
            ? expectedAppSha256[platform]
            : undefined)
      ) {
        errors.push(
          `${platform} app artifact does not match the expected SHA-256`
        );
      }
      if (
        !isPlainObject(manifest.platforms[platform]) ||
        !isPlainObject(manifest.platforms[platform].engineArtifact) ||
        manifest.platforms[platform].engineArtifact.sha256 !==
          (isPlainObject(expectedEngineSha256)
            ? expectedEngineSha256[platform]
            : undefined)
      ) {
        errors.push(
          `${platform} engine artifact does not match the expected SHA-256`
        );
      }
    }
  }
  if (!Array.isArray(manifest.cases)) {
    errors.push('manifest.cases must be an array');
  } else {
    const seen = {
      baselines: new Map(),
      captureIds: new Set(),
      caseKeys: new Set(),
      uniqueArtifacts: new Map(),
    };
    for (const [index, testCase] of manifest.cases.entries()) {
      validateCase(evidenceRoot, testCase, index, platforms, seen, errors);
    }
    const expected = expectedCaseKeys();
    for (const key of expected) {
      if (!seen.caseKeys.has(key))
        errors.push(`manifest.cases is missing ${key}`);
    }
    if (manifest.cases.length !== expected.size) {
      errors.push(
        `manifest.cases must contain exactly ${expected.size} cases; received ${manifest.cases.length}`
      );
    }
  }
  try {
    const referencedPaths = new Set(['manifest.json']);
    collectArtifactPaths(manifest, referencedPaths);
    const actualPaths = inventoryEvidence(evidenceRoot);
    const expectedPaths = [...referencedPaths].sort();
    if (
      actualPaths.length !== expectedPaths.length ||
      actualPaths.some((path, index) => path !== expectedPaths[index])
    ) {
      const unexpected = actualPaths.filter(
        (path) => !referencedPaths.has(path)
      );
      const missing = expectedPaths.filter(
        (path) => !actualPaths.includes(path)
      );
      errors.push(
        `evidence inventory is not exact: unexpected=${JSON.stringify(unexpected)}, missing=${JSON.stringify(missing)}`
      );
    }
  } catch (error) {
    errors.push(
      `evidence inventory could not be validated: ${error instanceof Error ? error.message : String(error)}`
    );
  }
  return [...new Set(errors)];
}

function parseArguments(arguments_) {
  const values = new Map();
  for (let index = 0; index < arguments_.length; index += 2) {
    const key = arguments_[index];
    const value = arguments_[index + 1];
    if (
      typeof key !== 'string' ||
      !key.startsWith('--') ||
      value === undefined ||
      value.startsWith('--')
    ) {
      throw new Error('every verifier option requires one value');
    }
    if (values.has(key)) throw new Error(`duplicate option: ${key}`);
    values.set(key, value);
  }
  return values;
}

function runCli() {
  let values;
  try {
    values = parseArguments(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`
    );
    process.exitCode = 2;
    return;
  }
  const required = [
    '--evidence-root',
    '--release',
    '--source-commit',
    '--ios-app-sha256',
    '--android-app-sha256',
    '--ios-engine-sha256',
    '--android-engine-sha256',
  ];
  const missing = required.filter((option) => !values.has(option));
  if (missing.length > 0) {
    process.stderr.write(`missing required options: ${missing.join(', ')}\n`);
    process.exitCode = 2;
    return;
  }
  const errors = verifyAccessibilityEvidence({
    evidenceRoot: resolve(values.get('--evidence-root')),
    expectedRelease: values.get('--release'),
    expectedSourceCommit: values.get('--source-commit'),
    expectedAppSha256: {
      ios: values.get('--ios-app-sha256'),
      android: values.get('--android-app-sha256'),
    },
    expectedEngineSha256: {
      ios: values.get('--ios-engine-sha256'),
      android: values.get('--android-engine-sha256'),
    },
  });
  if (errors.length > 0) {
    process.stderr.write(
      `Accessibility evidence verification failed with ${errors.length} blocker(s):\n${errors
        .map((error) => `- ${error}`)
        .join('\n')}\n`
    );
    process.exitCode = 1;
    return;
  }
  process.stdout.write(
    'Accessibility evidence verification passed for all 88 cases.\n'
  );
}

if (basename(process.argv[1] || '') === 'verify-accessibility-evidence.mjs') {
  runCli();
}
