#!/usr/bin/env node

import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { basename, isAbsolute, relative, resolve, sep } from 'node:path';

import { validateNpmTarballPackageManifest } from './npm-tarball-inspection.mjs';

const MAXIMUM_JSON_BYTES = 8 * 1024 * 1024;
const MAXIMUM_PACKED_BYTES = 576 * 1024;
const MAXIMUM_UNPACKED_BYTES = 16 * 1024 * 1024;
const SHA256_PATTERN = /^[a-f0-9]{64}$/u;
const COMMIT_PATTERN = /^[a-f0-9]{40}$/u;
const LEGACY_STAGING = {
  os: 'linux',
  architecture: 'x64',
  node: 'v24.13.0',
  npm: '11.6.2',
  corepack: '0.34.5',
};
const STAGING_BY_RELEASE = new Map([
  ['1.0.0-rc.1', LEGACY_STAGING],
  ['1.0.0', LEGACY_STAGING],
  [
    '1.0.1',
    {
      os: 'darwin',
      architecture: 'arm64',
      node: 'v24.22.3',
      npm: '11.19.1',
      corepack: '0.36.0',
    },
  ],
]);

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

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

function readRegularFile(root, path, label, maximumBytes) {
  if (!isSafeRelativePath(path)) {
    throw new Error(`${label} must be a safe relative POSIX path`);
  }
  const realRoot = realpathSync(root);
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
  if (metadata.size > maximumBytes) {
    throw new Error(`${label} exceeds ${maximumBytes} bytes`);
  }
  return { bytes: readFileSync(realCandidate), metadata };
}

function inventoryEvidence(root) {
  const files = [];
  const visit = (directory, prefix) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const relativePath =
        prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      if (!isSafeRelativePath(relativePath)) {
        throw new Error(
          `evidence contains unsafe path ${JSON.stringify(relativePath)}`
        );
      }
      if (entry.isSymbolicLink()) {
        throw new Error(`evidence contains symbolic link ${relativePath}`);
      }
      if (entry.isDirectory()) {
        if (!['run-a', 'run-b'].includes(relativePath)) {
          throw new Error(
            `evidence contains unexpected directory ${relativePath}`
          );
        }
        visit(resolve(directory, entry.name), relativePath);
      } else if (entry.isFile()) {
        files.push(relativePath);
      } else {
        throw new Error(`evidence contains unsupported entry ${relativePath}`);
      }
    }
  };
  visit(root, '');
  return files.sort();
}

function parseChecksums(bytes, errors) {
  const source = bytes.toString('utf8');
  if (!source.endsWith('\n')) errors.push('SHA256SUMS must end with a newline');
  const entries = new Map();
  for (const [index, line] of source.split(/\r?\n/u).entries()) {
    if (line === '' && index === source.split(/\r?\n/u).length - 1) continue;
    const match = line.match(/^([a-f0-9]{64})[ ]{2}(.+)$/u);
    if (!match || !isSafeRelativePath(match[2])) {
      errors.push(`SHA256SUMS line ${index + 1} is invalid`);
      continue;
    }
    if (entries.has(match[2])) {
      errors.push(`SHA256SUMS contains duplicate path ${match[2]}`);
      continue;
    }
    entries.set(match[2], match[1]);
  }
  return entries;
}

function validatePositiveInteger(value, label, errors) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    errors.push(`${label} must be a positive safe integer`);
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

export function verifyNpmStagingEvidence({
  evidenceRoot,
  expectedSha256,
  expectedSourceSha,
}) {
  const errors = [];
  if (!validateDigest(expectedSha256, 'expected SHA-256', errors))
    return errors;
  if (
    expectedSourceSha !== undefined &&
    (typeof expectedSourceSha !== 'string' ||
      !COMMIT_PATTERN.test(expectedSourceSha))
  ) {
    errors.push('expected source SHA must be a lowercase 40-character commit');
  }

  let provenanceFile;
  let provenance;
  try {
    provenanceFile = readRegularFile(
      evidenceRoot,
      'provenance.json',
      'provenance.json',
      MAXIMUM_JSON_BYTES
    );
    provenance = JSON.parse(provenanceFile.bytes.toString('utf8'));
  } catch (error) {
    errors.push(
      `provenance.json could not be read: ${error instanceof Error ? error.message : String(error)}`
    );
    return [...new Set(errors)];
  }
  if (!isPlainObject(provenance)) {
    errors.push('provenance.json must contain an object');
    return [...new Set(errors)];
  }
  if (provenance.schemaVersion !== 1)
    errors.push('provenance schemaVersion must equal 1');
  const expected = STAGING_BY_RELEASE.get(provenance.release);
  if (!expected) return [...errors, 'provenance release is invalid'];
  if (provenance.status !== 'staged, unpublished') {
    errors.push('provenance status must equal staged, unpublished');
  }
  if (provenance.publicationApproved !== false) {
    errors.push(
      'staging evidence must explicitly set publicationApproved to false'
    );
  }

  const source = provenance.source;
  if (!isPlainObject(source) || !COMMIT_PATTERN.test(source.commitSha || '')) {
    errors.push('provenance source commit SHA is invalid');
  } else if (
    expectedSourceSha !== undefined &&
    source.commitSha !== expectedSourceSha
  ) {
    errors.push('provenance source commit does not match the expected commit');
  }
  if (isPlainObject(source)) {
    validatePositiveInteger(
      source.sourceDateEpoch,
      'source date epoch',
      errors
    );
  } else {
    errors.push('source date epoch must be a positive safe integer');
  }

  const runner = provenance.runner;
  if (
    !isPlainObject(runner) ||
    runner.os !== expected.os ||
    runner.architecture !== expected.architecture
  ) {
    errors.push(
      `provenance runner must be ${expected.os} ${expected.architecture}`
    );
  }
  const toolchain = provenance.toolchain;
  if (
    !isPlainObject(toolchain) ||
    toolchain.node !== expected.node ||
    toolchain.npm !== expected.npm ||
    toolchain.corepack !== expected.corepack
  ) {
    errors.push(
      `provenance toolchain does not match Node ${expected.node}, npm ${expected.npm}, and Corepack ${expected.corepack}`
    );
  }
  const github = provenance.github;
  if (!isPlainObject(github)) {
    errors.push('provenance GitHub metadata is missing');
  } else if (provenance.release === '1.0.1') {
    const repository = 'Bowlerr/react-native-nitro-file-viewer';
    if (github.repository !== repository)
      errors.push('provenance GitHub repository is invalid');
    if (
      github.workflowRef !==
      `${repository}/.github/workflows/stage-npm-release-candidate.yml@refs/heads/main`
    )
      errors.push('provenance GitHub workflowRef is invalid');
    for (const field of ['runId', 'runAttempt']) {
      if (
        typeof github[field] !== 'string' ||
        !/^[1-9][0-9]*$/u.test(github[field])
      )
        errors.push(`provenance GitHub ${field} is invalid`);
    }
  } else {
    for (const field of ['repository', 'runId', 'runAttempt', 'workflowRef']) {
      if (
        typeof github[field] !== 'string' ||
        github[field].trim() === '' ||
        containsControlCharacter(github[field])
      ) {
        errors.push(`provenance GitHub ${field} is invalid`);
      }
    }
  }

  const tarball = provenance.tarball;
  const expectedArchiveName = `react-native-nitro-file-viewer-${provenance.release}.tgz`;
  if (!isPlainObject(tarball)) {
    errors.push('provenance tarball must be an object');
  } else {
    if (tarball.name !== expectedArchiveName)
      errors.push('provenance tarball name is invalid');
    if (
      !validatePositiveInteger(tarball.bytes, 'tarball bytes', errors) ||
      tarball.bytes > MAXIMUM_PACKED_BYTES
    ) {
      errors.push(`tarball exceeds the ${MAXIMUM_PACKED_BYTES}-byte ceiling`);
    }
    if (tarball.sha256 !== expectedSha256)
      errors.push(
        'provenance tarball digest does not match the expected digest'
      );
    if (tarball.independentRuns !== 2 || tarball.byteIdentical !== true) {
      errors.push('provenance must attest two byte-identical tarball runs');
    }
  }

  const sbom = provenance.sbom;
  const expectedSbomName = `${expectedArchiveName}.cdx.json`;
  if (!isPlainObject(sbom)) {
    errors.push('provenance SBOM must be an object');
  } else {
    if (sbom.name !== expectedSbomName)
      errors.push('provenance SBOM name is invalid');
    validatePositiveInteger(sbom.bytes, 'SBOM bytes', errors);
    validateDigest(sbom.sha256, 'SBOM SHA-256', errors);
    if (sbom.boundTarballSha256 !== expectedSha256) {
      errors.push(
        'provenance SBOM binding does not match the expected tarball'
      );
    }
  }

  const expectedFiles = [
    'SHA256SUMS',
    'provenance.json',
    expectedSbomName,
    `run-a/${expectedArchiveName}`,
    `run-b/${expectedArchiveName}`,
  ].sort();
  try {
    const inventory = inventoryEvidence(evidenceRoot);
    if (JSON.stringify(inventory) !== JSON.stringify(expectedFiles)) {
      errors.push(`evidence inventory is not exact: ${inventory.join(', ')}`);
    }
  } catch (error) {
    errors.push(
      `evidence inventory could not be read: ${error instanceof Error ? error.message : String(error)}`
    );
  }

  let checksums = new Map();
  try {
    const checksumFile = readRegularFile(
      evidenceRoot,
      'SHA256SUMS',
      'SHA256SUMS',
      MAXIMUM_JSON_BYTES
    );
    checksums = parseChecksums(checksumFile.bytes, errors);
  } catch (error) {
    errors.push(
      `SHA256SUMS could not be read: ${error instanceof Error ? error.message : String(error)}`
    );
  }
  const checksummedFiles = expectedFiles.filter(
    (path) => path !== 'SHA256SUMS'
  );
  if (
    JSON.stringify([...checksums.keys()].sort()) !==
    JSON.stringify(checksummedFiles)
  ) {
    errors.push(
      'SHA256SUMS inventory does not exactly match the evidence files'
    );
  }

  const verifiedFiles = new Map();
  for (const path of checksummedFiles) {
    try {
      const maximumBytes = path.endsWith('.tgz')
        ? MAXIMUM_PACKED_BYTES
        : MAXIMUM_JSON_BYTES;
      const file = readRegularFile(evidenceRoot, path, path, maximumBytes);
      const digest = sha256(file.bytes);
      if (checksums.get(path) !== digest)
        errors.push(`${path} does not match SHA256SUMS`);
      verifiedFiles.set(path, file);
    } catch (error) {
      errors.push(
        `${path} could not be read: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  const archiveA = verifiedFiles.get(`run-a/${expectedArchiveName}`);
  const archiveB = verifiedFiles.get(`run-b/${expectedArchiveName}`);
  if (archiveA && archiveB) {
    const declaredTarballBytes = isPlainObject(tarball)
      ? tarball.bytes
      : undefined;
    if (!archiveA.bytes.equals(archiveB.bytes))
      errors.push('staged tarball runs are not byte-identical');
    for (const [label, archive] of [
      ['run-a tarball', archiveA],
      ['run-b tarball', archiveB],
    ]) {
      if (archive.metadata.size !== declaredTarballBytes) {
        errors.push(`${label} size does not match provenance`);
      }
      if (sha256(archive.bytes) !== expectedSha256)
        errors.push(`${label} digest does not match the expected digest`);
      try {
        const inspected = validateNpmTarballPackageManifest(
          archive.bytes,
          MAXIMUM_UNPACKED_BYTES,
          provenance.release
        );
        if (inspected.entryCount === 0)
          errors.push(`${label} contains no package files`);
      } catch (error) {
        errors.push(
          `${label} is invalid: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }
  }

  const sbomFile = verifiedFiles.get(expectedSbomName);
  if (sbomFile) {
    const declaredSbomBytes = isPlainObject(sbom) ? sbom.bytes : undefined;
    const declaredSbomSha256 = isPlainObject(sbom) ? sbom.sha256 : undefined;
    if (sbomFile.metadata.size !== declaredSbomBytes) {
      errors.push('SBOM size does not match provenance');
    }
    if (sha256(sbomFile.bytes) !== declaredSbomSha256) {
      errors.push('SBOM digest does not match provenance');
    }
    try {
      const parsed = JSON.parse(sbomFile.bytes.toString('utf8'));
      const component =
        isPlainObject(parsed) && isPlainObject(parsed.metadata)
          ? parsed.metadata.component
          : undefined;
      const hashes =
        isPlainObject(component) && Array.isArray(component.hashes)
          ? component.hashes
          : [];
      const binding = hashes.find(
        (entry) => isPlainObject(entry) && entry.alg === 'SHA-256'
      );
      if (!isPlainObject(binding) || binding.content !== expectedSha256) {
        errors.push('SBOM does not bind the expected tarball digest');
      }
      if (
        !isPlainObject(component) ||
        component.name !== 'react-native-nitro-file-viewer' ||
        component.version !== provenance.release
      ) {
        errors.push('SBOM package identity does not match provenance');
      }
    } catch (error) {
      errors.push(
        `SBOM is not valid JSON: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  if (
    provenanceFile &&
    checksums.get('provenance.json') !== sha256(provenanceFile.bytes)
  ) {
    errors.push('provenance.json does not match SHA256SUMS');
  }
  return [...new Set(errors)];
}

function usage() {
  return [
    'Usage:',
    '  node scripts/verify-npm-staging-evidence.mjs \\',
    '    --root <downloaded-evidence-directory> \\',
    '    --expected-sha256 <approved-tarball-sha256> \\',
    '    [--expected-source-sha <40-character-commit>]',
  ].join('\n');
}

function parseArguments(arguments_) {
  if (arguments_.length === 1 && arguments_[0] === '--help')
    return { help: true };
  const options = {};
  for (let index = 0; index < arguments_.length; index += 2) {
    const name = arguments_[index];
    const value = arguments_[index + 1];
    if (
      !['--root', '--expected-sha256', '--expected-source-sha'].includes(
        name
      ) ||
      !value
    ) {
      throw new Error(usage());
    }
    if (Object.hasOwn(options, name))
      throw new Error(`duplicate option ${name}`);
    options[name] = value;
  }
  if (!options['--root'] || !options['--expected-sha256'])
    throw new Error(usage());
  return options;
}

function run() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(`${usage()}\n`);
    return;
  }
  const errors = verifyNpmStagingEvidence({
    evidenceRoot: resolve(options['--root']),
    expectedSha256: options['--expected-sha256'],
    expectedSourceSha: options['--expected-source-sha'],
  });
  if (errors.length > 0) {
    for (const error of errors) process.stderr.write(`- ${error}\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(
    `npm staging evidence passed: sha256=${options['--expected-sha256']}\n`
  );
}

if (
  process.argv[1] &&
  basename(process.argv[1]) === 'verify-npm-staging-evidence.mjs'
) {
  try {
    run();
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`
    );
    process.exitCode = 1;
  }
}
