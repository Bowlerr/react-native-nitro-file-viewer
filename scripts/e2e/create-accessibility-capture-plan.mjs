#!/usr/bin/env node

import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import {
  basename,
  dirname,
  isAbsolute,
  relative,
  resolve,
  sep,
} from 'node:path';

import {
  ACCESSIBILITY_RELEASES,
  ACCESSIBILITY_SURFACES,
  ACCESSIBILITY_TECHNOLOGIES,
} from './verify-accessibility-evidence.mjs';

const SHA256_PATTERN = /^[a-f0-9]{64}$/u;
const COMMIT_PATTERN = /^[a-f0-9]{40}$/u;
const RUN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u;
const MAXIMUM_MANIFEST_BYTES = 8 * 1024 * 1024;
const MAXIMUM_FIXTURE_BYTES = 1024 * 1024 * 1024;
const MAXIMUM_ARTIFACT_BYTES = 8 * 1024 * 1024 * 1024;
const ZIP_SIGNATURES = Object.freeze([
  Buffer.from([0x50, 0x4b, 0x03, 0x04]),
  Buffer.from([0x50, 0x4b, 0x05, 0x06]),
  Buffer.from([0x50, 0x4b, 0x07, 0x08]),
]);
const ZIP_END_OF_CENTRAL_DIRECTORY = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
const REQUIRED_ASSERTIONS = Object.freeze([
  'focusOrder',
  'labelsRolesStates',
  'announcements',
  'activation',
  'sourceUnchanged',
]);
const PLATFORM_KEYS = Object.freeze(['android', 'ios']);
const SURFACE_FIXTURE_NAMES = Object.freeze({
  'password-pdf': 'document-password-aes256.pdf',
  'password-office': 'document-password.docx',
  'pdf': 'document-capabilities.pdf',
  'text': 'plain-text.txt',
  'markdown': 'markdown.md',
  'rtf': 'document.rtf',
  'csv': 'delimited.csv',
  'tsv': 'delimited.tsv',
  'writer': 'document.docx',
  'spreadsheet': 'spreadsheet.xlsx',
  'presentation': 'presentation.pptx',
});
const CLI_OPTIONS = new Set([
  '--output',
  '--run-id',
  '--release',
  '--source-commit',
  '--fixture-manifest',
  '--android-app',
  '--android-app-sha256',
  '--android-engine',
  '--android-engine-sha256',
  '--ios-app',
  '--ios-app-sha256',
  '--ios-engine',
  '--ios-engine-sha256',
]);

function isPlainObject(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

function isSafeRelativePath(value) {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 1024 &&
    !isAbsolute(value) &&
    !value.includes('\\') &&
    value
      .split('/')
      .every(
        (component) =>
          component !== '' && component !== '.' && component !== '..'
      )
  );
}

function exactKeys(value, expected) {
  if (!isPlainObject(value)) return false;
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  return (
    actual.length === wanted.length &&
    actual.every((key, index) => key === wanted[index])
  );
}

function ensureBeneath(root, path, label) {
  const realRoot = realpathSync(root);
  const realPath = realpathSync(path);
  const fromRoot = relative(realRoot, realPath);
  if (
    fromRoot === '..' ||
    fromRoot.startsWith(`..${sep}`) ||
    isAbsolute(fromRoot)
  ) {
    throw new Error(`${label} must resolve beneath the project root`);
  }
  return realPath;
}

function regularFile(root, path, label, maximumBytes) {
  const absolutePath = resolve(path);
  const metadata = lstatSync(absolutePath);
  if (!metadata.isFile() || metadata.isSymbolicLink()) {
    throw new Error(`${label} must be a regular non-symlink file`);
  }
  const realPath = ensureBeneath(root, absolutePath, label);
  if (metadata.size <= 0 || metadata.size > maximumBytes) {
    throw new Error(
      `${label} size must be between 1 and ${maximumBytes} bytes`
    );
  }
  return { path: realPath, bytes: metadata.size };
}

function sha256File(path) {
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

function readSection(path, offset, length) {
  const descriptor = openSync(path, 'r');
  const buffer = Buffer.alloc(length);
  try {
    const bytesRead = readSync(descriptor, buffer, 0, length, offset);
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

function assertZipArtifact(file, label) {
  const prefix = readSection(file.path, 0, 4);
  const suffixBytes = Math.min(65557, file.bytes);
  const suffix = readSection(file.path, file.bytes - suffixBytes, suffixBytes);
  if (
    !ZIP_SIGNATURES.some((signature) => startsWith(prefix, signature)) ||
    suffix.indexOf(ZIP_END_OF_CENTRAL_DIRECTORY) === -1
  ) {
    throw new Error(`${label} must be a ZIP-based release artifact`);
  }
}

function inspectArtifact(root, path, expectedSha256, label, evidencePath) {
  if (!SHA256_PATTERN.test(expectedSha256 || '')) {
    throw new Error(`${label} expected SHA-256 is invalid`);
  }
  const file = regularFile(root, path, label, MAXIMUM_ARTIFACT_BYTES);
  assertZipArtifact(file, label);
  const actualSha256 = sha256File(file.path);
  if (actualSha256 !== expectedSha256) {
    throw new Error(`${label} does not match the expected SHA-256`);
  }
  return {
    bytes: file.bytes,
    evidencePath,
    sha256: actualSha256,
  };
}

function loadSurfaceFixtures(root, fixtureManifestPath) {
  const manifestFile = regularFile(
    root,
    fixtureManifestPath,
    'fixture manifest',
    MAXIMUM_MANIFEST_BYTES
  );
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestFile.path, 'utf8'));
  } catch (error) {
    throw new Error(
      `fixture manifest is not valid JSON: ${error instanceof Error ? error.message : String(error)}`
    );
  }
  if (
    !isPlainObject(manifest) ||
    manifest.schemaVersion !== 1 ||
    manifest.licence !== 'CC0-1.0' ||
    !Array.isArray(manifest.files)
  ) {
    throw new Error(
      'fixture manifest does not match the release fixture contract'
    );
  }
  const byName = new Map();
  for (const record of manifest.files) {
    if (
      !isPlainObject(record) ||
      typeof record.file !== 'string' ||
      byName.has(record.file)
    ) {
      throw new Error('fixture manifest contains an invalid or duplicate file');
    }
    byName.set(record.file, record);
  }
  const fixtureDirectory = dirname(manifestFile.path);
  const surfaceFixtures = {};
  for (const surface of ACCESSIBILITY_SURFACES) {
    const name = SURFACE_FIXTURE_NAMES[surface];
    const record = byName.get(name);
    if (
      !isPlainObject(record) ||
      !Number.isSafeInteger(record.bytes) ||
      record.bytes <= 0 ||
      !SHA256_PATTERN.test(record.sha256 || '')
    ) {
      throw new Error(`fixture manifest is missing valid evidence for ${name}`);
    }
    const fixtureFile = regularFile(
      root,
      resolve(fixtureDirectory, name),
      `fixture ${name}`,
      MAXIMUM_FIXTURE_BYTES
    );
    const actualSha256 = sha256File(fixtureFile.path);
    if (fixtureFile.bytes !== record.bytes || actualSha256 !== record.sha256) {
      throw new Error(
        `fixture ${name} does not match its manifest bytes and SHA-256`
      );
    }
    surfaceFixtures[surface] = {
      bytes: record.bytes,
      expectedSha256: record.sha256,
      fixture: `fixtures/office/${name}`,
    };
  }
  return {
    manifest: {
      bytes: manifestFile.bytes,
      licence: manifest.licence,
      schemaVersion: manifest.schemaVersion,
      sha256: sha256File(manifestFile.path),
      sourcePolicy: manifest.sourcePolicy,
    },
    surfaceFixtures,
  };
}

function buildCases(runId, surfaceFixtures) {
  const cases = [];
  for (const platform of PLATFORM_KEYS) {
    for (const assistiveTechnology of ACCESSIBILITY_TECHNOLOGIES[platform]) {
      for (const surface of ACCESSIBILITY_SURFACES) {
        for (const pass of [1, 2]) {
          const slug = `${runId}-${platform}-${assistiveTechnology}-${surface}-p${pass}`;
          cases.push({
            assistiveTechnology,
            captureId: slug,
            expectedPaths: {
              appArtifact:
                platform === 'android'
                  ? 'artifacts/android-release.apk'
                  : 'artifacts/ios-release.ipa',
              baseline: `baselines/${platform}-${assistiveTechnology}-${surface}.png`,
              deviceEvidence: `devices/${platform}.json`,
              diffImage: `diffs/${slug}.png`,
              diffReport: `diffs/${slug}.json`,
              engineArtifact:
                platform === 'android'
                  ? 'artifacts/android-engine.aar'
                  : 'artifacts/ios-engine.xcframework.zip',
              interactionLog: `logs/${slug}.json`,
              screenshot: `captures/${slug}.png`,
              sourceAfterRecord: `source/${slug}-after.json`,
              sourceBeforeRecord: `source/${slug}-before.json`,
              tree: `trees/${slug}.${platform === 'android' ? 'xml' : 'txt'}`,
            },
            fixture: surfaceFixtures[surface],
            pass,
            platform,
            requiredAssertions: [...REQUIRED_ASSERTIONS],
            surface,
          });
        }
      }
    }
  }
  return cases;
}

export function createAccessibilityCapturePlan({
  projectRoot,
  runId,
  release,
  sourceCommit,
  fixtureManifestPath,
  artifactFiles,
  expectedArtifactSha256,
}) {
  if (!RUN_ID_PATTERN.test(runId || '')) {
    throw new Error(
      'runId must be a 1-64 character filesystem-safe identifier'
    );
  }
  if (!ACCESSIBILITY_RELEASES.includes(release)) {
    throw new Error(
      `release must be one of ${ACCESSIBILITY_RELEASES.join(', ')}`
    );
  }
  if (!COMMIT_PATTERN.test(sourceCommit || '')) {
    throw new Error('sourceCommit must be a lowercase 40-character commit');
  }
  if (!isPlainObject(artifactFiles) || !isPlainObject(expectedArtifactSha256)) {
    throw new Error('artifact files and expected SHA-256 values are required');
  }
  const root = realpathSync(projectRoot);
  const fixtureEvidence = loadSurfaceFixtures(root, fixtureManifestPath);
  const platformArtifacts = {
    android: {
      app: inspectArtifact(
        root,
        artifactFiles.androidApp,
        expectedArtifactSha256.androidApp,
        'Android app artifact',
        'artifacts/android-release.apk'
      ),
      captureTool: 'maestro+instrumentation',
      engine: inspectArtifact(
        root,
        artifactFiles.androidEngine,
        expectedArtifactSha256.androidEngine,
        'Android engine artifact',
        'artifacts/android-engine.aar'
      ),
    },
    ios: {
      app: inspectArtifact(
        root,
        artifactFiles.iosApp,
        expectedArtifactSha256.iosApp,
        'iOS app artifact',
        'artifacts/ios-release.ipa'
      ),
      captureTool: 'xcuitest',
      engine: inspectArtifact(
        root,
        artifactFiles.iosEngine,
        expectedArtifactSha256.iosEngine,
        'iOS engine artifact',
        'artifacts/ios-engine.xcframework.zip'
      ),
    },
  };
  const plan = {
    schemaVersion: 1,
    status: 'planned, no accessibility evidence captured',
    evidenceCaptured: false,
    publicationApproved: false,
    runId,
    release,
    sourceCommit,
    requiredPasses: 2,
    requiredMatrix: {
      assistiveTechnologies: 4,
      cases: 88,
      passes: 2,
      platforms: 2,
      surfaces: 11,
    },
    fixtureManifest: fixtureEvidence.manifest,
    surfaceFixtures: fixtureEvidence.surfaceFixtures,
    platformArtifacts,
    cases: buildCases(runId, fixtureEvidence.surfaceFixtures),
  };
  const errors = validateAccessibilityCapturePlan(plan);
  if (errors.length > 0) {
    throw new Error(`generated capture plan is invalid: ${errors.join('; ')}`);
  }
  return plan;
}

export function validateAccessibilityCapturePlan(plan) {
  const errors = [];
  if (
    !exactKeys(plan, [
      'cases',
      'evidenceCaptured',
      'fixtureManifest',
      'platformArtifacts',
      'publicationApproved',
      'release',
      'requiredMatrix',
      'requiredPasses',
      'runId',
      'schemaVersion',
      'sourceCommit',
      'status',
      'surfaceFixtures',
    ])
  ) {
    return ['capture plan top-level schema is invalid'];
  }
  if (plan.schemaVersion !== 1) errors.push('schemaVersion must equal 1');
  if (plan.status !== 'planned, no accessibility evidence captured') {
    errors.push('status must remain planned with no evidence captured');
  }
  if (plan.evidenceCaptured !== false) {
    errors.push('evidenceCaptured must explicitly equal false');
  }
  if (plan.publicationApproved !== false) {
    errors.push('publicationApproved must explicitly equal false');
  }
  if (!RUN_ID_PATTERN.test(plan.runId || '')) errors.push('runId is invalid');
  if (!ACCESSIBILITY_RELEASES.includes(plan.release))
    errors.push('release is invalid');
  if (!COMMIT_PATTERN.test(plan.sourceCommit || '')) {
    errors.push('sourceCommit is invalid');
  }
  if (plan.requiredPasses !== 2) errors.push('requiredPasses must equal 2');
  if (
    !exactKeys(plan.fixtureManifest, [
      'bytes',
      'licence',
      'schemaVersion',
      'sha256',
      'sourcePolicy',
    ]) ||
    plan.fixtureManifest.schemaVersion !== 1 ||
    plan.fixtureManifest.licence !== 'CC0-1.0' ||
    !Number.isSafeInteger(plan.fixtureManifest.bytes) ||
    plan.fixtureManifest.bytes <= 0 ||
    !SHA256_PATTERN.test(plan.fixtureManifest.sha256 || '') ||
    typeof plan.fixtureManifest.sourcePolicy !== 'string' ||
    plan.fixtureManifest.sourcePolicy.trim() === ''
  ) {
    errors.push('fixtureManifest identity is invalid');
  }
  const expectedMatrix = {
    assistiveTechnologies: 4,
    cases: 88,
    passes: 2,
    platforms: 2,
    surfaces: 11,
  };
  if (JSON.stringify(plan.requiredMatrix) !== JSON.stringify(expectedMatrix)) {
    errors.push('requiredMatrix is invalid');
  }
  if (
    !isPlainObject(plan.surfaceFixtures) ||
    Object.keys(plan.surfaceFixtures).join(',') !==
      ACCESSIBILITY_SURFACES.join(',')
  ) {
    errors.push(
      'surfaceFixtures must contain the eleven ordered release surfaces'
    );
  } else {
    for (const surface of ACCESSIBILITY_SURFACES) {
      const fixture = plan.surfaceFixtures[surface];
      if (
        !exactKeys(fixture, ['bytes', 'expectedSha256', 'fixture']) ||
        !Number.isSafeInteger(fixture.bytes) ||
        fixture.bytes <= 0 ||
        !SHA256_PATTERN.test(fixture.expectedSha256 || '') ||
        !isSafeRelativePath(fixture.fixture) ||
        fixture.fixture !== `fixtures/office/${SURFACE_FIXTURE_NAMES[surface]}`
      ) {
        errors.push(`surface fixture ${surface} is invalid`);
      }
    }
  }
  if (!exactKeys(plan.platformArtifacts, PLATFORM_KEYS)) {
    errors.push('platformArtifacts must contain Android and iOS');
  } else {
    for (const platform of PLATFORM_KEYS) {
      const record = plan.platformArtifacts[platform];
      const expectedTool =
        platform === 'android' ? 'maestro+instrumentation' : 'xcuitest';
      if (!exactKeys(record, ['app', 'captureTool', 'engine'])) {
        errors.push(`${platform} platform artifact record is invalid`);
        continue;
      }
      if (record.captureTool !== expectedTool) {
        errors.push(`${platform} captureTool is invalid`);
      }
      for (const kind of ['app', 'engine']) {
        const artifact = record[kind];
        const expectedEvidencePath =
          platform === 'android'
            ? kind === 'app'
              ? 'artifacts/android-release.apk'
              : 'artifacts/android-engine.aar'
            : kind === 'app'
              ? 'artifacts/ios-release.ipa'
              : 'artifacts/ios-engine.xcframework.zip';
        if (
          !exactKeys(artifact, ['bytes', 'evidencePath', 'sha256']) ||
          !Number.isSafeInteger(artifact.bytes) ||
          artifact.bytes <= 0 ||
          !SHA256_PATTERN.test(artifact.sha256 || '') ||
          !isSafeRelativePath(artifact.evidencePath) ||
          artifact.evidencePath !== expectedEvidencePath
        ) {
          errors.push(`${platform} ${kind} artifact is invalid`);
        }
      }
    }
  }
  if (!Array.isArray(plan.cases)) {
    errors.push('cases must be an array');
  } else if (isPlainObject(plan.surfaceFixtures)) {
    const expectedCases = buildCases(plan.runId, plan.surfaceFixtures);
    if (JSON.stringify(plan.cases) !== JSON.stringify(expectedCases)) {
      errors.push('cases do not equal the deterministic 88-case matrix');
    }
  }
  const serialized = JSON.stringify(plan);
  if (/"(?:serial|udid|deviceId)"\s*:/iu.test(serialized)) {
    errors.push('capture plan must not retain raw device identifiers');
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
      throw new Error('every capture-plan option requires one value');
    }
    if (!CLI_OPTIONS.has(key)) throw new Error(`unknown option: ${key}`);
    if (values.has(key)) throw new Error(`duplicate option: ${key}`);
    values.set(key, value);
  }
  return values;
}

function writePlan(projectRoot, outputPath, plan) {
  const absoluteOutput = resolve(projectRoot, outputPath);
  const relativeOutput = relative(projectRoot, absoluteOutput);
  if (
    !isSafeRelativePath(relativeOutput) ||
    !relativeOutput.startsWith('.artifacts/accessibility/plans/') ||
    !relativeOutput.endsWith('.json')
  ) {
    throw new Error(
      'output must be a JSON file beneath .artifacts/accessibility/plans'
    );
  }
  if (existsSync(absoluteOutput)) {
    throw new Error(
      'capture-plan output already exists; refusing to overwrite it'
    );
  }
  mkdirSync(dirname(absoluteOutput), { recursive: true });
  const realParent = ensureBeneath(
    projectRoot,
    dirname(absoluteOutput),
    'output'
  );
  if (realParent !== realpathSync(dirname(absoluteOutput))) {
    throw new Error('capture-plan output parent could not be verified');
  }
  writeFileSync(absoluteOutput, `${JSON.stringify(plan, null, 2)}\n`, {
    encoding: 'utf8',
    flag: 'wx',
    mode: 0o600,
  });
  return absoluteOutput;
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
    '--output',
    '--run-id',
    '--release',
    '--source-commit',
    '--fixture-manifest',
    '--android-app',
    '--android-app-sha256',
    '--android-engine',
    '--android-engine-sha256',
    '--ios-app',
    '--ios-app-sha256',
    '--ios-engine',
    '--ios-engine-sha256',
  ];
  const missing = required.filter((option) => !values.has(option));
  if (missing.length > 0) {
    process.stderr.write(`missing required options: ${missing.join(', ')}\n`);
    process.exitCode = 2;
    return;
  }
  try {
    const projectRoot = realpathSync(process.cwd());
    const plan = createAccessibilityCapturePlan({
      projectRoot,
      runId: values.get('--run-id'),
      release: values.get('--release'),
      sourceCommit: values.get('--source-commit'),
      fixtureManifestPath: values.get('--fixture-manifest'),
      artifactFiles: {
        androidApp: values.get('--android-app'),
        androidEngine: values.get('--android-engine'),
        iosApp: values.get('--ios-app'),
        iosEngine: values.get('--ios-engine'),
      },
      expectedArtifactSha256: {
        androidApp: values.get('--android-app-sha256'),
        androidEngine: values.get('--android-engine-sha256'),
        iosApp: values.get('--ios-app-sha256'),
        iosEngine: values.get('--ios-engine-sha256'),
      },
    });
    const output = writePlan(projectRoot, values.get('--output'), plan);
    process.stdout.write(`Accessibility capture plan created: ${output}\n`);
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`
    );
    process.exitCode = 1;
  }
}

if (
  basename(process.argv[1] || '') === 'create-accessibility-capture-plan.mjs'
) {
  runCli();
}
