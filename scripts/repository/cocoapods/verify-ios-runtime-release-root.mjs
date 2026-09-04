#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import {
  closeSync,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
} from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPOSITORY_ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const EXACT_MANIFEST_PATH = fileURLToPath(
  new URL('./ios-runtime-1.0.0-rc.1-exact-current.json', import.meta.url)
);
const EXACT_MANIFEST_SHA256 =
  '0a85952d67d0867c2d39b4a8aa2d2e4f4fe0c2f80b4057788bf65d28b9e44446';
const ARCHIVE_VERIFIER = join(
  REPOSITORY_ROOT,
  'scripts/libreoffice/verify-ios-runtime-xcframework.sh'
);

function invariant(condition, message) {
  if (!condition) throw new Error(message);
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function canonicalJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function assertHex(value, label) {
  invariant(
    typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value),
    `${label} must be a lowercase SHA-256`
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

function readProperties(component) {
  return new Map(
    (component?.properties ?? []).map(({ name, value }) => [name, value])
  );
}

function validateManifest(manifest, manifestSha256, allowFixtureManifest) {
  invariant(manifest?.schemaVersion === 1, 'unsupported manifest schema');
  invariant(
    manifest.fixtureOnly === false ||
      (allowFixtureManifest && manifest.fixtureOnly === true),
    'fixture manifest use was not explicitly enabled'
  );
  assertHex(manifestSha256, 'manifest SHA-256');
  invariant(
    manifest.status === 'UNSIGNED_NON_PUBLISHABLE',
    'manifest status must remain unsigned and non-publishable'
  );
  invariant(
    manifest.output?.fileCount === 11 && manifest.output?.signatureFiles === 0,
    'manifest output inventory is invalid'
  );
  invariant(
    manifest.gates?.releaseReady === false &&
      manifest.gates?.productionSigned === false &&
      manifest.gates?.legalApproved === false &&
      manifest.gates?.uploadAuthorized === false &&
      manifest.gates?.publicationAuthorized === false,
    'manifest gate state exceeds the unsigned preparation boundary'
  );
  invariant(
    manifest.operations?.network === false &&
      manifest.operations?.upload === false &&
      manifest.operations?.publication === false,
    'manifest claims an external operation'
  );
  invariant(
    Array.isArray(manifest.files) && manifest.files.length === 11,
    'manifest must pin exactly 11 files'
  );
  const names = manifest.files.map(({ name }) => name);
  for (const record of manifest.files) {
    assertSafeFileName(record.name);
    assertHex(record.sha256, `${record.name} SHA-256`);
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
    manifest.files.reduce((total, { bytes }) => total + bytes, 0) ===
      manifest.output.totalBytes,
    'manifest total byte count mismatch'
  );
  invariant(
    Array.isArray(manifest.primaryFiles) &&
      manifest.primaryFiles.length === 5 &&
      manifest.primaryFiles.every((name) => names.includes(name)),
    'manifest primary file inventory is invalid'
  );
  invariant(
    manifest.pod?.sourceUrl ===
      `https://github.com/chrisbowler/react-native-nitro-file-viewer/releases/download/v${manifest.pod.version}/${manifest.pod.archiveName}`,
    'manifest source URL is not the exact HTTPS GitHub Release asset'
  );
}

function equalStringArrays(actual, expected, label) {
  invariant(
    actual.length === expected.length &&
      actual.every((value, index) => value === expected[index]),
    `${label} mismatch`
  );
}

function verifyPodspec(buffer, manifest, archiveSha256) {
  const text = buffer.toString('utf8');
  for (const required of [
    `s.name = '${manifest.pod.name}'`,
    `s.version = '${manifest.pod.version}'`,
    `:http => '${manifest.pod.sourceUrl}'`,
    `:sha256 => '${archiveSha256}'`,
    `s.platform = :ios, '${manifest.pod.minimumVersion}'`,
    "s.vendored_frameworks = 'NitroFileViewerLibreOfficeRuntime.xcframework'",
    "s.resources = 'NitroFileViewerLibreOfficeResources.bundle'",
    "s.preserve_paths = 'engine-metadata.env'",
    ":file => 'NitroFileViewerLibreOfficeResources.bundle/notices/LibreOffice-LICENSE.txt'",
  ]) {
    invariant(text.includes(required), `podspec is missing: ${required}`);
  }
  invariant(!text.includes('http://'), 'podspec contains an insecure URL');
  invariant(
    !/\bs\.dependency\b/u.test(text),
    'runtime podspec has a dependency'
  );
  invariant(
    !/(COCOAPODS_TRUNK_TOKEN|Authorization|Bearer|file:\/\/)/u.test(text),
    'podspec contains credentials or a local source URL'
  );
}

function verifySboms(runtimeSbom, sourceLinkSbom, manifest) {
  invariant(
    runtimeSbom.bomFormat === manifest.sbom.format &&
      runtimeSbom.specVersion === manifest.sbom.specVersion &&
      runtimeSbom.components?.length === manifest.sbom.componentCount,
    'runtime SBOM identity or component count mismatch'
  );
  const runtimeHashes = runtimeSbom.metadata?.component?.hashes ?? [];
  invariant(
    runtimeHashes.some(
      ({ alg, content }) =>
        alg === 'SHA-256' && content === manifest.runtime.runtimeTreeSha256
    ),
    'runtime SBOM does not bind the runtime tree'
  );
  invariant(
    sourceLinkSbom.bomFormat === manifest.sourceLinkSbom.format &&
      sourceLinkSbom.specVersion === manifest.sourceLinkSbom.specVersion &&
      sourceLinkSbom.components?.length ===
        manifest.sourceLinkSbom.componentCount,
    'source-link SBOM identity or component count mismatch'
  );
  const properties = readProperties(sourceLinkSbom.metadata?.component);
  for (const [name, expected] of [
    [
      'nitro-file-viewer:link-input-count',
      manifest.sourceLinkSbom.linkInputCount,
    ],
    [
      'nitro-file-viewer:observed-source-count',
      manifest.sourceLinkSbom.observedSourceCount,
    ],
    [
      'nitro-file-viewer:unmapped-link-input-count',
      manifest.sourceLinkSbom.unmappedLinkInputCount,
    ],
  ]) {
    invariant(properties.get(name) === String(expected), `${name} mismatch`);
  }
}

function verifyProvenance(
  provenance,
  manifest,
  archiveRecord,
  sourceLinkRecord
) {
  for (const [actual, expected, label] of [
    [provenance.schemaVersion, 1, 'schema'],
    [provenance.pod, manifest.pod.name, 'pod'],
    [provenance.version, manifest.pod.version, 'version'],
    [provenance.archiveSha256, archiveRecord.sha256, 'archive SHA-256'],
    [provenance.archiveSizeBytes, archiveRecord.bytes, 'archive bytes'],
    [
      provenance.engineRepository,
      manifest.engine.repository,
      'engine repository',
    ],
    [provenance.engineRevision, manifest.engine.revision, 'engine revision'],
    [provenance.curlVersion, manifest.engine.curlVersion, 'curl version'],
    [
      provenance.securityPatchSha256,
      manifest.engine.securityPatchSha256,
      'security patch',
    ],
    [
      provenance.iosCompatibilityPatchSha256,
      manifest.engine.iosCompatibilityPatchSha256,
      'iOS compatibility patch',
    ],
    [
      provenance.sourceLinkSbomSha256,
      sourceLinkRecord.sha256,
      'source-link SBOM',
    ],
    [
      provenance.simulatorOfficeRendering,
      manifest.runtime.simulatorOfficeRendering,
      'Simulator rendering state',
    ],
  ]) {
    invariant(actual === expected, `provenance ${label} mismatch`);
  }
  equalStringArrays(
    provenance.deviceSlices,
    manifest.runtime.deviceSlices,
    'provenance device slices'
  );
  equalStringArrays(
    provenance.simulatorSlices,
    manifest.runtime.simulatorSlices,
    'provenance Simulator slices'
  );
}

function defaultArchiveVerifier({ archivePath, version }) {
  execFileSync(ARCHIVE_VERIFIER, [archivePath, version], {
    cwd: REPOSITORY_ROOT,
    encoding: 'utf8',
    maxBuffer: 4 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

export function verifyIosRuntimeReleaseRoot({
  manifest,
  manifestSha256,
  inputDirectory,
  archiveVerifier,
  allowFixtureManifest = false,
}) {
  validateManifest(manifest, manifestSha256, allowFixtureManifest);
  assertAbsolute(inputDirectory, 'iOS runtime release root');
  assertDirectory(inputDirectory, 'iOS runtime release root');
  const entries = readdirSync(inputDirectory, { withFileTypes: true }).sort(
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
    'release root inventory'
  );

  const inspected = new Map();
  for (const record of manifest.files) {
    const capture =
      record.role === 'sha256-sidecar' ||
      record.role === 'primary-ledger' ||
      ['podspec', 'runtime-sbom', 'source-link-sbom', 'provenance'].includes(
        record.role
      );
    const file = inspectRegularFile(join(inputDirectory, record.name), capture);
    invariant(
      file.bytes === record.bytes,
      `${record.name} byte count mismatch`
    );
    invariant(file.sha256 === record.sha256, `${record.name} SHA-256 mismatch`);
    inspected.set(record.name, { ...file, record });
  }

  for (const name of manifest.primaryFiles) {
    const primary = inspected.get(name);
    const sidecar = inspected.get(`${name}.sha256`);
    invariant(primary && sidecar, `missing primary or sidecar: ${name}`);
    invariant(
      sidecar.buffer.equals(Buffer.from(`${primary.sha256}\n`)),
      `SHA-256 sidecar mismatch: ${name}`
    );
  }
  const ledger = inspected
    .get('checksums.sha256')
    .buffer.toString('utf8')
    .split('\n')
    .filter(Boolean);
  invariant(ledger.length === 5, 'primary ledger must contain five entries');
  for (const [index, name] of manifest.primaryFiles.entries()) {
    invariant(
      ledger[index] === `${inspected.get(name).sha256}  ${name}`,
      `primary ledger mismatch: ${name}`
    );
  }

  const archive = inspected.get(manifest.pod.archiveName);
  const podspec = inspected.get(manifest.pod.podspecName);
  const runtimeSbom = inspected.get(
    manifest.files.find(({ role }) => role === 'runtime-sbom').name
  );
  const sourceLink = inspected.get(
    manifest.files.find(({ role }) => role === 'source-link-sbom').name
  );
  const provenance = inspected.get(
    manifest.files.find(({ role }) => role === 'provenance').name
  );
  verifyPodspec(podspec.buffer, manifest, archive.sha256);
  verifySboms(
    parseJson(runtimeSbom.buffer, 'runtime SBOM'),
    parseJson(sourceLink.buffer, 'source-link SBOM'),
    manifest
  );
  verifyProvenance(
    parseJson(provenance.buffer, 'provenance'),
    manifest,
    archive.record,
    sourceLink.record
  );

  if (archiveVerifier) {
    invariant(
      allowFixtureManifest && manifest.fixtureOnly === true,
      'archive verifier injection is fixture-only'
    );
  }
  (archiveVerifier ?? defaultArchiveVerifier)({
    archivePath: join(inputDirectory, manifest.pod.archiveName),
    version: manifest.pod.version,
  });

  return {
    status: manifest.status,
    manifestSha256,
    files: manifest.output.fileCount,
    totalBytes: manifest.output.totalBytes,
    archive: { bytes: archive.bytes, sha256: archive.sha256 },
    podspecSha256: podspec.sha256,
    runtimeSbomSha256: runtimeSbom.sha256,
    sourceLinkSbomSha256: sourceLink.sha256,
    provenanceSha256: provenance.sha256,
    signatureFiles: 0,
    releaseReady: false,
    productionSigned: false,
    legalApproved: false,
    networkUsed: false,
    uploadPerformed: false,
    publicationPerformed: false,
  };
}

function loadExactManifest() {
  const file = inspectRegularFile(EXACT_MANIFEST_PATH, true);
  invariant(
    file.sha256 === EXACT_MANIFEST_SHA256,
    'exact iOS runtime release manifest SHA-256 mismatch'
  );
  return {
    manifest: parseJson(file.buffer, 'exact iOS runtime release manifest'),
    manifestSha256: file.sha256,
  };
}

function usage() {
  return [
    'Independently reopen the exact-current unsigned iOS runtime release root:',
    '  node scripts/repository/cocoapods/verify-ios-runtime-release-root.mjs \\',
    '    --verify-existing /absolute/path/to/ios-runtime-release-root',
    '',
    'This command never accesses the network, signs, uploads, or publishes.',
  ].join('\n');
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.length === 1 && argv[0] === '--help') {
    process.stdout.write(`${usage()}\n`);
    return;
  }
  invariant(
    argv.length === 2 && argv[0] === '--verify-existing',
    `invalid arguments\n${usage()}`
  );
  const inputDirectory = argv[1];
  assertAbsolute(inputDirectory, 'iOS runtime release root');
  const result = verifyIosRuntimeReleaseRoot({
    ...loadExactManifest(),
    inputDirectory,
  });
  process.stdout.write(canonicalJson(result));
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
