#!/usr/bin/env node

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readFile, readdir } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAXIMUM_MANIFEST_BYTES = 1024 * 1024;
const MAXIMUM_TREE_DEPTH = 64;
const MAXIMUM_TREE_ENTRIES = 100_000;
const MAXIMUM_GROWTH_BASIS_POINTS = 500;
const SHA256_PATTERN = /^[a-f0-9]{64}$/u;
const ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,95}$/u;
const SAFE_TEXT_PATTERN = /^[^\u0000-\u001f\u007f]{1,128}$/u;

export const SIZE_BASELINE_RELEASES = Object.freeze(['1.0.0-rc.1', '1.0.1']);
export const MAXIMUM_NPM_PACKAGE_BYTES = 576 * 1024;
export const REQUIRED_SIZE_CATEGORIES = Object.freeze([
  'npm-package',
  'android-runtime-aar',
  'android-release-apk',
  'android-release-aab',
  'ios-runtime-archive',
  'ios-app-bundle',
  'ios-release-executable',
  'javascript-bundle',
  'dependency-lockfile',
]);

const SIZE_CATEGORIES = new Set(REQUIRED_SIZE_CATEGORIES);

function isPlainObject(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

function validateExactKeys(value, expectedKeys, label, errors) {
  if (!isPlainObject(value)) {
    errors.push(`${label} must be an object`);
    return false;
  }

  const expected = new Set(expectedKeys);
  for (const key of Object.keys(value)) {
    if (!expected.has(key)) {
      errors.push(`${label} contains unknown field ${key}`);
    }
  }
  for (const key of expectedKeys) {
    if (!Object.hasOwn(value, key)) {
      errors.push(`${label} is missing field ${key}`);
    }
  }
  return true;
}

function isCanonicalTimestamp(value) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value)
  ) {
    return false;
  }
  const parsed = new Date(value);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString() === value;
}

function validatePositiveSafeInteger(value, label, errors) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    errors.push(`${label} must be a positive safe integer`);
    return false;
  }
  return true;
}

function maximumAllowedBytes(bytes, growthBasisPoints) {
  return Number((BigInt(bytes) * BigInt(10_000 + growthBasisPoints)) / 10_000n);
}

function validateSafeRelativePath(value, label, errors) {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > 1024 ||
    isAbsolute(value) ||
    value.includes('\\') ||
    /[\u0000-\u001f\u007f]/u.test(value) ||
    value
      .split('/')
      .some((part) => part === '' || part === '.' || part === '..')
  ) {
    errors.push(`${label} must be a safe relative POSIX path`);
    return false;
  }
  return true;
}

function validateArtifactIdentity(artifact, label, errors) {
  if (typeof artifact.id !== 'string' || !ID_PATTERN.test(artifact.id)) {
    errors.push(`${label}.id is invalid`);
  }
  if (!SIZE_CATEGORIES.has(artifact.category)) {
    errors.push(`${label}.category is invalid`);
  }
  validatePositiveSafeInteger(artifact.bytes, `${label}.bytes`, errors);
  if (
    typeof artifact.sha256 !== 'string' ||
    !SHA256_PATTERN.test(artifact.sha256)
  ) {
    errors.push(`${label}.sha256 must be a lowercase SHA-256 digest`);
  }
}

function validateArtifactSet(artifacts, label, errors) {
  if (!Array.isArray(artifacts) || artifacts.length === 0) {
    errors.push(`${label} must be a non-empty array`);
    return new Map();
  }

  const byId = new Map();
  const categoryCounts = new Map();
  for (const [index, artifact] of artifacts.entries()) {
    const artifactLabel = `${label}[${index}]`;
    if (!isPlainObject(artifact)) {
      errors.push(`${artifactLabel} must be an object`);
      continue;
    }
    if (typeof artifact.id === 'string') {
      if (byId.has(artifact.id)) {
        errors.push(`${label} contains duplicate id ${artifact.id}`);
      } else {
        byId.set(artifact.id, artifact);
      }
    }
    if (SIZE_CATEGORIES.has(artifact.category)) {
      categoryCounts.set(
        artifact.category,
        (categoryCounts.get(artifact.category) ?? 0) + 1
      );
    }
  }

  for (const category of REQUIRED_SIZE_CATEGORIES) {
    if (!categoryCounts.has(category)) {
      errors.push(`${label} is missing required category ${category}`);
    }
  }
  return byId;
}

function validateBaseline(baseline, errors) {
  if (
    !validateExactKeys(
      baseline,
      [
        'schemaVersion',
        'release',
        'acceptance',
        'maximumGrowthBasisPoints',
        'artifacts',
      ],
      'baseline',
      errors
    )
  ) {
    return new Map();
  }

  if (baseline.schemaVersion !== 1) {
    errors.push('baseline.schemaVersion must equal 1');
  }
  if (!SIZE_BASELINE_RELEASES.includes(baseline.release)) {
    errors.push('baseline.release must equal 1.0.0-rc.1 or 1.0.1');
  }
  if (
    !Number.isInteger(baseline.maximumGrowthBasisPoints) ||
    baseline.maximumGrowthBasisPoints < 0 ||
    baseline.maximumGrowthBasisPoints > MAXIMUM_GROWTH_BASIS_POINTS
  ) {
    errors.push(
      `baseline.maximumGrowthBasisPoints must be an integer from 0 through ${MAXIMUM_GROWTH_BASIS_POINTS}`
    );
  }

  if (
    validateExactKeys(
      baseline.acceptance,
      ['state', 'acceptedBy', 'acceptedAt', 'evidenceSha256'],
      'baseline.acceptance',
      errors
    )
  ) {
    if (baseline.acceptance.state !== 'accepted') {
      errors.push('baseline.acceptance.state must equal accepted');
    }
    if (
      typeof baseline.acceptance.acceptedBy !== 'string' ||
      !SAFE_TEXT_PATTERN.test(baseline.acceptance.acceptedBy.trim())
    ) {
      errors.push('baseline.acceptance.acceptedBy is invalid');
    }
    if (!isCanonicalTimestamp(baseline.acceptance.acceptedAt)) {
      errors.push(
        'baseline.acceptance.acceptedAt must be a canonical UTC timestamp'
      );
    }
    if (
      typeof baseline.acceptance.evidenceSha256 !== 'string' ||
      !SHA256_PATTERN.test(baseline.acceptance.evidenceSha256)
    ) {
      errors.push(
        'baseline.acceptance.evidenceSha256 must be a lowercase SHA-256 digest'
      );
    }
  }

  const byId = validateArtifactSet(
    baseline.artifacts,
    'baseline.artifacts',
    errors
  );
  if (!Array.isArray(baseline.artifacts)) {
    return byId;
  }

  for (const [index, artifact] of baseline.artifacts.entries()) {
    const label = `baseline.artifacts[${index}]`;
    if (
      !validateExactKeys(
        artifact,
        ['id', 'category', 'bytes', 'sha256', 'maximumBytes'],
        label,
        errors
      )
    ) {
      continue;
    }
    validateArtifactIdentity(artifact, label, errors);
    const validMaximum = validatePositiveSafeInteger(
      artifact.maximumBytes,
      `${label}.maximumBytes`,
      errors
    );
    if (
      validMaximum &&
      artifact.category === 'npm-package' &&
      artifact.maximumBytes > MAXIMUM_NPM_PACKAGE_BYTES
    ) {
      errors.push('npm ceiling exceeds the fixed 576 KiB contract');
    }
    if (
      Number.isSafeInteger(artifact.bytes) &&
      artifact.bytes > 0 &&
      validMaximum &&
      Number.isInteger(baseline.maximumGrowthBasisPoints) &&
      baseline.maximumGrowthBasisPoints >= 0 &&
      baseline.maximumGrowthBasisPoints <= MAXIMUM_GROWTH_BASIS_POINTS
    ) {
      const upperBound = maximumAllowedBytes(
        artifact.bytes,
        baseline.maximumGrowthBasisPoints
      );
      if (artifact.maximumBytes < artifact.bytes) {
        errors.push(
          `${label}.maximumBytes cannot be below the accepted baseline`
        );
      }
      if (artifact.maximumBytes > upperBound) {
        errors.push(
          `${label}.maximumBytes exceeds the ${baseline.maximumGrowthBasisPoints}-basis-point limit of ${upperBound}`
        );
      }
    }
  }
  return byId;
}

function validateCandidate(candidate, errors) {
  if (
    !validateExactKeys(
      candidate,
      ['schemaVersion', 'release', 'generatedAt', 'artifacts'],
      'candidate',
      errors
    )
  ) {
    return new Map();
  }
  if (candidate.schemaVersion !== 1) {
    errors.push('candidate.schemaVersion must equal 1');
  }
  if (
    candidate.release !== '1.0.0' &&
    !SIZE_BASELINE_RELEASES.includes(candidate.release)
  ) {
    errors.push('candidate.release must equal 1.0.0-rc.1, 1.0.0 or 1.0.1');
  }
  if (!isCanonicalTimestamp(candidate.generatedAt)) {
    errors.push('candidate.generatedAt must be a canonical UTC timestamp');
  }

  const byId = validateArtifactSet(
    candidate.artifacts,
    'candidate.artifacts',
    errors
  );
  const paths = new Set();
  if (!Array.isArray(candidate.artifacts)) {
    return byId;
  }
  for (const [index, artifact] of candidate.artifacts.entries()) {
    const label = `candidate.artifacts[${index}]`;
    if (
      !validateExactKeys(
        artifact,
        ['id', 'category', 'path', 'measurement', 'bytes', 'sha256'],
        label,
        errors
      )
    ) {
      continue;
    }
    validateArtifactIdentity(artifact, label, errors);
    if (validateSafeRelativePath(artifact.path, `${label}.path`, errors)) {
      if (paths.has(artifact.path)) {
        errors.push(
          `candidate.artifacts contains duplicate path ${artifact.path}`
        );
      }
      paths.add(artifact.path);
    }
    if (artifact.measurement !== 'file' && artifact.measurement !== 'tree') {
      errors.push(`${label}.measurement must equal file or tree`);
    }
  }
  return byId;
}

export function validateSizeCeilingManifests(baseline, candidate) {
  const errors = [];
  const baselineById = validateBaseline(baseline, errors);
  const candidateById = validateCandidate(candidate, errors);

  if (isPlainObject(baseline) && isPlainObject(candidate)) {
    if (
      candidate.release !== baseline.release &&
      !(baseline.release === '1.0.0-rc.1' && candidate.release === '1.0.0')
    ) {
      errors.push('candidate release does not match the accepted baseline');
    }
    for (const [id, baselineArtifact] of baselineById) {
      const candidateArtifact = candidateById.get(id);
      if (!candidateArtifact) {
        errors.push(`candidate is missing baseline artifact ${id}`);
      } else if (candidateArtifact.category !== baselineArtifact.category) {
        errors.push(`candidate artifact ${id} changed category`);
      } else if (
        Number.isSafeInteger(candidateArtifact.bytes) &&
        Number.isSafeInteger(baselineArtifact.maximumBytes) &&
        candidateArtifact.bytes > baselineArtifact.maximumBytes
      ) {
        errors.push(
          `candidate artifact ${id} is ${candidateArtifact.bytes} bytes; ceiling is ${baselineArtifact.maximumBytes}`
        );
      }
    }
    for (const id of candidateById.keys()) {
      if (!baselineById.has(id)) {
        errors.push(`candidate contains unbaselined artifact ${id}`);
      }
    }
  }

  return [...new Set(errors)];
}

async function sha256File(path) {
  const hash = createHash('sha256');
  await new Promise((accept, reject) => {
    const stream = createReadStream(path);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', accept);
  });
  return hash.digest('hex');
}

function compareUtf8(left, right) {
  return Buffer.compare(Buffer.from(left, 'utf8'), Buffer.from(right, 'utf8'));
}

async function measureTree(rootPath) {
  const files = [];
  let entries = 0;

  async function visit(directoryPath, relativeDirectory, depth) {
    if (depth > MAXIMUM_TREE_DEPTH) {
      throw new Error(`tree exceeds maximum depth ${MAXIMUM_TREE_DEPTH}`);
    }
    const children = await readdir(directoryPath, { withFileTypes: true });
    children.sort((left, right) => compareUtf8(left.name, right.name));

    for (const child of children) {
      entries += 1;
      if (entries > MAXIMUM_TREE_ENTRIES) {
        throw new Error(
          `tree exceeds maximum entry count ${MAXIMUM_TREE_ENTRIES}`
        );
      }
      const childRelative = relativeDirectory
        ? `${relativeDirectory}/${child.name}`
        : child.name;
      const pathErrors = [];
      validateSafeRelativePath(childRelative, 'tree entry', pathErrors);
      if (pathErrors.length > 0) {
        throw new Error(pathErrors[0]);
      }
      const childPath = resolve(directoryPath, child.name);
      if (child.isSymbolicLink()) {
        throw new Error(`tree contains symbolic link ${childRelative}`);
      }
      if (child.isDirectory()) {
        await visit(childPath, childRelative, depth + 1);
      } else if (child.isFile()) {
        const metadata = await lstat(childPath);
        files.push({
          bytes: metadata.size,
          path: childRelative,
          sha256: await sha256File(childPath),
        });
      } else {
        throw new Error(`tree contains unsupported entry ${childRelative}`);
      }
    }
  }

  await visit(rootPath, '', 0);
  if (files.length === 0) {
    throw new Error('tree contains no regular files');
  }
  const aggregate = createHash('sha256');
  let bytes = 0;
  for (const file of files) {
    bytes += file.bytes;
    if (!Number.isSafeInteger(bytes)) {
      throw new Error('tree size exceeds the safe-integer range');
    }
    aggregate.update(file.path, 'utf8');
    aggregate.update('\0');
    aggregate.update(String(file.bytes), 'utf8');
    aggregate.update('\0');
    aggregate.update(file.sha256, 'ascii');
    aggregate.update('\n');
  }
  return { bytes, sha256: aggregate.digest('hex') };
}

export async function measureArtifact(artifact, artifactRoot) {
  const resolvedRoot = resolve(artifactRoot);
  const artifactPath = resolve(resolvedRoot, artifact.path);
  const relativePath = relative(resolvedRoot, artifactPath);
  if (
    relativePath === '' ||
    relativePath === '..' ||
    relativePath.startsWith(`..${sep}`) ||
    isAbsolute(relativePath)
  ) {
    throw new Error('artifact path escapes or equals the artifact root');
  }

  const metadata = await lstat(artifactPath);
  if (metadata.isSymbolicLink()) {
    throw new Error('artifact path is a symbolic link');
  }
  if (artifact.measurement === 'file') {
    if (!metadata.isFile()) {
      throw new Error('artifact is not a regular file');
    }
    return { bytes: metadata.size, sha256: await sha256File(artifactPath) };
  }
  if (artifact.measurement === 'tree') {
    if (!metadata.isDirectory()) {
      throw new Error('artifact is not a directory tree');
    }
    return measureTree(artifactPath);
  }
  throw new Error('artifact measurement is invalid');
}

export async function verifyReleaseSizeCeilings({
  baseline,
  candidate,
  artifactRoot,
}) {
  const errors = validateSizeCeilingManifests(baseline, candidate);
  const measurements = [];
  if (errors.length > 0) {
    return { errors, measurements };
  }
  if (typeof artifactRoot !== 'string' || artifactRoot.length === 0) {
    return { errors: ['artifact root is required'], measurements };
  }

  const baselineById = new Map(
    baseline.artifacts.map((artifact) => [artifact.id, artifact])
  );
  for (const artifact of candidate.artifacts) {
    try {
      const measured = await measureArtifact(artifact, artifactRoot);
      measurements.push({ id: artifact.id, ...measured });
      if (measured.bytes !== artifact.bytes) {
        errors.push(
          `candidate artifact ${artifact.id} declares ${artifact.bytes} bytes but measures ${measured.bytes}`
        );
      }
      if (measured.sha256 !== artifact.sha256) {
        errors.push(
          `candidate artifact ${artifact.id} SHA-256 does not match its content`
        );
      }
      const ceiling = baselineById.get(artifact.id).maximumBytes;
      if (measured.bytes > ceiling) {
        errors.push(
          `measured artifact ${artifact.id} is ${measured.bytes} bytes; ceiling is ${ceiling}`
        );
      }
    } catch (error) {
      errors.push(
        `could not measure candidate artifact ${artifact.id}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
  return { errors: [...new Set(errors)], measurements };
}

async function readBoundedJson(path, label) {
  const metadata = await lstat(path);
  if (!metadata.isFile() || metadata.isSymbolicLink()) {
    throw new Error(`${label} must be a regular non-symlink file`);
  }
  if (metadata.size > MAXIMUM_MANIFEST_BYTES) {
    throw new Error(`${label} exceeds ${MAXIMUM_MANIFEST_BYTES} bytes`);
  }
  const bytes = await readFile(path);
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new Error(`${label} is not valid JSON`);
  }
}

function usage() {
  return [
    'Usage:',
    '  node scripts/verify-release-size-ceilings.mjs \\',
    '    --baseline <accepted-baseline.json> \\',
    '    --candidate <candidate-measurements.json> \\',
    '    --root <artifact-root>',
  ].join('\n');
}

function parseArguments(arguments_) {
  if (arguments_.length === 1 && arguments_[0] === '--help') {
    return { help: true };
  }
  const options = {};
  for (let index = 0; index < arguments_.length; index += 2) {
    const name = arguments_[index];
    const value = arguments_[index + 1];
    if (!['--baseline', '--candidate', '--root'].includes(name) || !value) {
      throw new Error(usage());
    }
    const key = name.slice(2);
    if (Object.hasOwn(options, key)) {
      throw new Error(`duplicate option ${name}`);
    }
    options[key] = value;
  }
  if (!options.baseline || !options.candidate || !options.root) {
    throw new Error(usage());
  }
  return options;
}

async function run() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(`${usage()}\n`);
    return;
  }
  const baseline = await readBoundedJson(options.baseline, 'baseline manifest');
  const candidate = await readBoundedJson(
    options.candidate,
    'candidate manifest'
  );
  const result = await verifyReleaseSizeCeilings({
    baseline,
    candidate,
    artifactRoot: options.root,
  });
  if (result.errors.length > 0) {
    for (const error of result.errors) {
      process.stderr.write(`- ${error}\n`);
    }
    process.exitCode = 1;
    return;
  }
  const baselineById = new Map(
    baseline.artifacts.map((artifact) => [artifact.id, artifact])
  );
  for (const measurement of result.measurements) {
    process.stdout.write(
      `${measurement.id}: ${measurement.bytes} <= ${baselineById.get(measurement.id).maximumBytes} bytes; sha256=${measurement.sha256}\n`
    );
  }
  process.stdout.write('Release artifact size ceilings passed.\n');
}

const scriptPath = fileURLToPath(import.meta.url);
if (process.argv[1] && resolve(process.argv[1]) === scriptPath) {
  run().catch((error) => {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`
    );
    process.exitCode = 1;
  });
}
