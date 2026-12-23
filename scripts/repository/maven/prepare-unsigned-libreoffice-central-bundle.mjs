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

import {
  createDeterministicZip,
  readZipEntries,
} from './prepare-unsigned-pdfium-central-bundle.mjs';

const EXACT_MANIFEST_PATH = fileURLToPath(
  new URL('./libreoffice-1.0.0-rc.1-exact-current.json', import.meta.url)
);
const EXACT_MANIFEST_SHA256 =
  'c12f22a6166a22d1042dc47910eb9c8ac9db982dbefdd8a48795ef1af7458452';
const REPOSITORY_ROOT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../..'
);
const OUTPUT_LEDGER_NAME = 'SHA256SUMS';
const ENTRY_LEDGER_NAME = 'bundle-entries.sha256';
const RECEIPT_NAME = 'preparation-receipt.json';
const DIGEST_ALGORITHMS = [
  ['md5', 'md5'],
  ['sha1', 'sha1'],
  ['sha256', 'sha256'],
  ['sha512', 'sha512'],
];

function invariant(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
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

function assertDirectory(path, label) {
  const stat = lstatSync(path);
  invariant(
    stat.isDirectory() && !stat.isSymbolicLink(),
    `${label} is not a non-symlink directory: ${path}`
  );
}

function inspectRegularFile(path, algorithms = ['sha256'], capture = false) {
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
    bytes: buffer.length,
    buffer: capture ? buffer : undefined,
    digests: Object.fromEntries(
      algorithms.map((algorithm) => [algorithm, sha(buffer, algorithm)])
    ),
  };
}

export function readPinnedFile(path, record, label) {
  const result = inspectRegularFile(path, ['sha256'], true);
  invariant(result.bytes === record.bytes, `${label} byte count mismatch`);
  invariant(
    result.digests.sha256 === record.sha256,
    `${label} SHA-256 mismatch`
  );
  return result.buffer;
}

function parseJson(buffer, label) {
  try {
    return JSON.parse(buffer.toString('utf8'));
  } catch (error) {
    throw new Error(`${label} is not valid JSON: ${error.message}`);
  }
}

function walkFiles(root) {
  assertDirectory(root, 'input root');
  const files = [];
  const visit = (directory, prefix = '') => {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort(
      (left, right) => left.name.localeCompare(right.name, 'en')
    )) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      assertSafeRelativePath(relative);
      invariant(
        !entry.isSymbolicLink(),
        `input tree contains a symlink: ${relative}`
      );
      const child = join(directory, entry.name);
      if (entry.isDirectory()) {
        visit(child, relative);
      } else {
        invariant(
          entry.isFile(),
          `input tree contains a non-regular file: ${relative}`
        );
        files.push(relative);
      }
    }
  };
  visit(root);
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

function parseSha256Ledger(
  buffer,
  expectedEntries,
  label,
  requireSorted = true
) {
  const text = buffer.toString('utf8');
  invariant(text.endsWith('\n'), `${label} must end with a newline`);
  const entries = text
    .slice(0, -1)
    .split('\n')
    .map((line) => {
      const match = /^([a-f0-9]{64})  (.+)$/u.exec(line);
      invariant(match, `${label} has a malformed line`);
      assertSafeRelativePath(match[2], `${label} entry`);
      return { sha256: match[1], path: match[2] };
    });
  invariant(
    entries.length === expectedEntries,
    `${label} entry count mismatch`
  );
  invariant(
    new Set(entries.map(({ path }) => path)).size === entries.length,
    `${label} contains duplicate paths`
  );
  const sortedPaths = entries
    .map(({ path }) => path)
    .toSorted((left, right) => left.localeCompare(right, 'en'));
  if (requireSorted) {
    invariant(
      entries.every(({ path }, index) => path === sortedPaths[index]),
      `${label} is not sorted by path`
    );
  }
  return entries;
}

export function sha256Ledger(entries) {
  return Buffer.from(
    [...entries]
      .sort((left, right) => left.path.localeCompare(right.path, 'en'))
      .map(({ path, sha256 }) => `${sha256}  ${path}\n`)
      .join('')
  );
}

function validateManifest(manifest, allowFixtureManifest) {
  invariant(manifest?.schemaVersion === 1, 'unsupported manifest schema');
  invariant(
    manifest.fixtureOnly === false ||
      (allowFixtureManifest && manifest.fixtureOnly === true),
    'fixture manifest use was not explicitly enabled'
  );
  for (const field of [
    'releaseReady',
    'publicationApproved',
    'publicationAuthorized',
    'productionSigned',
    'uploadPerformed',
  ]) {
    invariant(
      manifest.frozenState?.[field] === false,
      `manifest ${field} must be false`
    );
  }
  invariant(
    manifest.frozenState?.unsigned === true,
    'manifest must be unsigned'
  );
  invariant(
    manifest.frozenState?.nonPublishable === true,
    'manifest must be non-publishable'
  );
  invariant(
    manifest.frozenState?.legalDecision === 'not-approved',
    'manifest legal decision must be not-approved'
  );
  invariant(
    manifest.coordinate.gav ===
      `${manifest.coordinate.group}:${manifest.coordinate.artifact}:${manifest.coordinate.version}`,
    'manifest GAV is inconsistent'
  );
  invariant(
    manifest.coordinate.path ===
      `${manifest.coordinate.group.replaceAll('.', '/')}/${manifest.coordinate.artifact}/${manifest.coordinate.version}`,
    'manifest coordinate path is inconsistent'
  );
  invariant(
    manifest.coordinate.stem ===
      `${manifest.coordinate.artifact}-${manifest.coordinate.version}`,
    'manifest artifact stem is inconsistent'
  );
  invariant(
    manifest.maven.primaryArtifacts.length === 5,
    'manifest must pin five Maven primaries'
  );
  invariant(
    manifest.output.publishedPrimaryCount === 7 &&
      manifest.output.bundleEntryCount === 35,
    'manifest output inventory mismatch'
  );
  invariant(
    JSON.stringify(manifest.output.checksumAlgorithms) ===
      JSON.stringify(DIGEST_ALGORITHMS.map(([suffix]) => suffix)),
    'manifest checksum algorithms mismatch'
  );
  assertSafeRelativePath(manifest.output.bundleName, 'bundle name');
  invariant(
    manifest.sourceDateEpoch === 1577836800,
    'sourceDateEpoch must remain 2020-01-01T00:00:00Z'
  );
}

function loadExactManifest() {
  const buffer = readFileSync(EXACT_MANIFEST_PATH);
  invariant(
    sha(buffer) === EXACT_MANIFEST_SHA256,
    'checked-in exact-current manifest does not match its executable anchor'
  );
  const manifest = parseJson(buffer, 'exact-current manifest');
  validateManifest(manifest, false);
  return { manifest, manifestSha256: EXACT_MANIFEST_SHA256 };
}

export function extractSourceHeaders(aarPath, manifest) {
  const names = execFileSync('unzip', ['-Z1', aarPath], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
    .trimEnd()
    .split('\n')
    .filter((name) =>
      /^prefab\/modules\/cokit\/include\/.+\.(?:h|hxx)$/u.test(name)
    )
    .sort();
  equalStringSets(names, manifest.libreOffice.sourceHeaders, 'COKit headers');
  const headers = new Map();
  for (const name of names) {
    const content = execFileSync('unzip', ['-p', aarPath, name], {
      maxBuffer: 16 * 1024 * 1024,
    });
    invariant(content.length > 0, `COKit header is empty: ${name}`);
    headers.set(name.replace('prefab/modules/cokit/include/', ''), content);
  }
  return headers;
}

function verifyMaven(manifest, mavenRoot, allowFixtureManifest) {
  assertAbsolute(mavenRoot, 'Maven root');
  assertDirectory(mavenRoot, 'Maven root');
  invariant(
    manifest.maven.auditedRootNames.includes(basename(mavenRoot)) ||
      allowFixtureManifest,
    'Maven root name is not an audited exact-current root'
  );
  const paths = walkFiles(mavenRoot);
  invariant(
    paths.length === manifest.maven.fileCount,
    'Maven file count mismatch'
  );
  const ledgerBuffer = readPinnedFile(
    join(mavenRoot, manifest.maven.ledger.path),
    manifest.maven.ledger,
    'Maven ledger'
  );
  const ledger = parseSha256Ledger(
    ledgerBuffer,
    manifest.maven.ledgerEntries,
    'Maven ledger'
  );
  equalStringSets(
    paths,
    [manifest.maven.ledger.path, ...ledger.map(({ path }) => path)],
    'Maven root'
  );
  let totalBytes = ledgerBuffer.length;
  for (const record of ledger) {
    const result = inspectRegularFile(join(mavenRoot, record.path));
    invariant(
      result.digests.sha256 === record.sha256,
      `Maven ledger replay failed: ${record.path}`
    );
    totalBytes += result.bytes;
  }
  invariant(
    totalBytes === manifest.maven.bytes,
    'Maven root byte count mismatch'
  );

  const coordinateRoot = join(mavenRoot, manifest.coordinate.path);
  const coordinatePaths = walkFiles(coordinateRoot);
  invariant(
    coordinatePaths.length === manifest.maven.coordinateFileCount,
    'LibreOffice coordinate file count mismatch'
  );
  const coordinateLedger = readPinnedFile(
    join(coordinateRoot, manifest.maven.coordinateLedger.path),
    manifest.maven.coordinateLedger,
    'LibreOffice coordinate ledger'
  );
  const coordinateEntries = parseSha256Ledger(
    coordinateLedger,
    manifest.maven.primaryArtifacts.length,
    'LibreOffice coordinate ledger',
    false
  );
  const configured = new Map(
    manifest.maven.primaryArtifacts.map((record) => [record.name, record])
  );
  equalStringSets(
    coordinateEntries.map(({ path }) => path),
    configured.keys(),
    'LibreOffice primaries'
  );
  const primaries = new Map();
  for (const { path, sha256 } of coordinateEntries) {
    const record = configured.get(path);
    invariant(record.sha256 === sha256, `${path} manifest/ledger mismatch`);
    primaries.set(
      path,
      readPinnedFile(join(coordinateRoot, path), record, `primary ${path}`)
    );
    invariant(
      inspectRegularFile(
        join(coordinateRoot, `${path}.sha256`),
        [],
        true
      ).buffer.equals(Buffer.from(`${record.sha256}\n`)),
      `${path}.sha256 content mismatch`
    );
  }

  const pom = primaries.get(`${manifest.coordinate.stem}.pom`).toString('utf8');
  for (const contract of [
    `<groupId>${manifest.coordinate.group}</groupId>`,
    `<artifactId>${manifest.coordinate.artifact}</artifactId>`,
    `<version>${manifest.coordinate.version}</version>`,
    '<name>Nitro File Viewer LibreOffice Runtime</name>',
    '<licenses>',
    '<developers>',
    '<scm>',
  ]) {
    invariant(
      pom.includes(contract),
      `POM omits required contract: ${contract}`
    );
  }

  const aarName = `${manifest.coordinate.stem}.aar`;
  const aarPath = join(coordinateRoot, aarName);
  if (!allowFixtureManifest) {
    const verifierTemporaryRoot = join(
      REPOSITORY_ROOT,
      '.artifacts/tmp/libreoffice-central-preparation'
    );
    mkdirSync(verifierTemporaryRoot, { recursive: true, mode: 0o700 });
    assertDirectory(verifierTemporaryRoot, 'verifier temporary root');
    const verifierEnvironment = {
      ...process.env,
      TMPDIR: verifierTemporaryRoot,
    };
    execFileSync(
      'bash',
      [
        join(
          REPOSITORY_ROOT,
          'scripts/libreoffice/verify-android-runtime-aar.sh'
        ),
        aarPath,
        manifest.coordinate.version,
      ],
      { cwd: REPOSITORY_ROOT, env: verifierEnvironment, stdio: 'ignore' }
    );
    execFileSync(
      process.execPath,
      [
        join(
          REPOSITORY_ROOT,
          'scripts/libreoffice/verify-android-maven-attestation.mjs'
        ),
        '--aar',
        aarPath,
        '--sbom',
        join(coordinateRoot, `${manifest.coordinate.stem}-sbom.cdx.json`),
        '--provenance',
        join(coordinateRoot, `${manifest.coordinate.stem}-provenance.json`),
        '--version',
        manifest.coordinate.version,
      ],
      { cwd: REPOSITORY_ROOT, env: verifierEnvironment, stdio: 'ignore' }
    );
  }
  return {
    headers: extractSourceHeaders(aarPath, manifest),
    ledgerSha256: manifest.maven.ledger.sha256,
    primaries,
    treeSha256: manifest.maven.treeSha256,
  };
}

function verifyReleaseEvidence(manifest, manifestHPath, legalHandoffPath) {
  const releaseEvidenceBinding =
    manifest.releaseEvidence.manifestI ?? manifest.releaseEvidence.manifestH;
  const releaseEvidenceLabel = manifest.releaseEvidence.manifestI
    ? 'Manifest I'
    : 'Manifest H';
  assertAbsolute(manifestHPath, `${releaseEvidenceLabel} path`);
  assertAbsolute(legalHandoffPath, 'legal handoff path');
  const releaseEvidence = parseJson(
    readPinnedFile(
      manifestHPath,
      releaseEvidenceBinding,
      releaseEvidenceLabel
    ),
    releaseEvidenceLabel
  );
  invariant(
    releaseEvidence.release === manifest.coordinate.version,
    `${releaseEvidenceLabel} release mismatch`
  );
  for (const field of ['releaseReady', 'publicationApproved', 'productionSigned']) {
    invariant(
      releaseEvidence[field] === false,
      `${releaseEvidenceLabel} ${field} must be false`
    );
  }
  invariant(
    releaseEvidence.releaseApproved !== true,
    `${releaseEvidenceLabel} releaseApproved must not be true`
  );
  invariant(
    releaseEvidence.maven?.ledgerSha256 === manifest.maven.ledger.sha256 &&
      releaseEvidence.maven?.treeSha256 === manifest.maven.treeSha256,
    `${releaseEvidenceLabel} Maven identity mismatch`
  );
  const runtime = releaseEvidence.androidNative?.libreOffice;
  const primary = Object.fromEntries(
    manifest.maven.primaryArtifacts.map((record) => [record.name, record])
  );
  const { stem } = manifest.coordinate;
  invariant(
    runtime?.aarSha256 === primary[`${stem}.aar`].sha256,
    `${releaseEvidenceLabel} AAR mismatch`
  );
  invariant(
    runtime?.sbomSha256 === primary[`${stem}-sbom.cdx.json`].sha256,
    `${releaseEvidenceLabel} SBOM mismatch`
  );
  invariant(
    runtime?.provenanceSha256 === primary[`${stem}-provenance.json`].sha256,
    `${releaseEvidenceLabel} provenance mismatch`
  );

  const legal = parseJson(
    readPinnedFile(
      legalHandoffPath,
      manifest.legalReview.handoff,
      'legal handoff'
    ),
    'legal handoff'
  );
  invariant(legal.legalApproval === false, 'legal approval must remain false');
  invariant(
    legal.publicationAuthorized === false,
    'legal publication authorization must remain false'
  );
  invariant(
    legal.signOff?.decision === manifest.frozenState.legalDecision,
    'legal decision mismatch'
  );
  for (const field of [
    'approvedAndroidAarSha256',
    'approvedCorrespondingSourceSha256',
    'approvedCorrespondingSourceLedgerSha256',
    'approvedCorrespondingSourceBuildSupportSha256',
  ]) {
    invariant(
      legal.signOff?.[field] === null,
      `legal ${field} must remain null`
    );
  }
  const release = legal.evidenceBindings?.releaseArtifacts;
  invariant(
    release?.androidAar?.sha256 === primary[`${stem}.aar`].sha256,
    'legal AAR mismatch'
  );
  invariant(
    release?.correspondingSource?.sha256 ===
      manifest.correspondingSource.archive.sha256,
    'legal corresponding-source archive mismatch'
  );
  invariant(
    release?.correspondingSourceLedger?.sha256 ===
      manifest.correspondingSource.ledger.sha256,
    'legal corresponding-source ledger mismatch'
  );
  invariant(
    release?.correspondingSourceBuildSupport?.sha256 ===
      manifest.correspondingSource.buildSupport.sha256,
    'legal build-support mismatch'
  );
  return {
    legalDecision: legal.signOff.decision,
    legalSha256: manifest.legalReview.handoff.sha256,
    releaseEvidenceManifestSha256: releaseEvidenceBinding.sha256,
  };
}

function buildPrimaries(manifest, maven) {
  const sources = new Map(maven.headers);
  sources.set(
    'README.md',
    Buffer.from(
      [
        '# Nitro File Viewer LibreOffice Runtime sources',
        '',
        `Coordinate: ${manifest.coordinate.gav}`,
        `Engine revision: ${manifest.libreOffice.engineRevision}`,
        `Exact corresponding source: ${manifest.correspondingSource.url}`,
        `Corresponding-source SHA-256: ${manifest.correspondingSource.archive.sha256}`,
        `Package integration source: ${manifest.correspondingSource.projectSourceUrl}`,
        '',
        'This deterministic JAR contains the public COKit headers shipped by the exact AAR.',
        'It is unsigned, non-publishable preparation evidence only.',
        '',
      ].join('\n')
    )
  );
  const javadoc = new Map([
    [
      'README.md',
      Buffer.from(
        [
          '# Nitro File Viewer LibreOffice Runtime documentation',
          '',
          `Coordinate: ${manifest.coordinate.gav}`,
          '',
          'This AAR exposes a native COKit Prefab interface and has no Java API.',
          'This deterministic placeholder is unsigned, non-publishable evidence.',
          '',
        ].join('\n')
      ),
    ],
  ]);
  return new Map([
    ...maven.primaries,
    [
      `${manifest.coordinate.stem}-sources.jar`,
      createDeterministicZip(sources, manifest.sourceDateEpoch),
    ],
    [
      `${manifest.coordinate.stem}-javadoc.jar`,
      createDeterministicZip(javadoc, manifest.sourceDateEpoch),
    ],
  ]);
}

export function buildBundle(manifest, primaries) {
  const entries = new Map();
  for (const [name, buffer] of primaries) {
    const path = `${manifest.coordinate.path}/${name}`;
    entries.set(path, buffer);
    for (const [suffix, algorithm] of DIGEST_ALGORITHMS) {
      entries.set(
        `${path}.${suffix}`,
        Buffer.from(`${sha(buffer, algorithm)}\n`)
      );
    }
  }
  invariant(
    entries.size === 35,
    'unsigned bundle must contain exactly 35 entries'
  );
  return {
    buffer: createDeterministicZip(entries, manifest.sourceDateEpoch),
    entries,
  };
}

function expectedOutputNames(manifest) {
  return [
    manifest.output.bundleName,
    `${manifest.output.bundleName}.sha256`,
    ENTRY_LEDGER_NAME,
    RECEIPT_NAME,
    OUTPUT_LEDGER_NAME,
  ];
}

export function verifyPreparedLibreOfficeCentralBundle({
  manifest,
  manifestSha256,
  outputDirectory,
  allowFixtureManifest = false,
}) {
  validateManifest(manifest, allowFixtureManifest);
  assertAbsolute(outputDirectory, 'output directory');
  assertDirectory(outputDirectory, 'prepared output directory');
  equalStringSets(
    walkFiles(outputDirectory),
    expectedOutputNames(manifest),
    'prepared output'
  );
  const outputLedgerBuffer = inspectRegularFile(
    join(outputDirectory, OUTPUT_LEDGER_NAME),
    ['sha256'],
    true
  ).buffer;
  const outputLedger = parseSha256Ledger(
    outputLedgerBuffer,
    expectedOutputNames(manifest).length - 1,
    'prepared output ledger'
  );
  equalStringSets(
    outputLedger.map(({ path }) => path),
    expectedOutputNames(manifest).filter((name) => name !== OUTPUT_LEDGER_NAME),
    'prepared output ledger'
  );
  for (const record of outputLedger) {
    invariant(
      inspectRegularFile(join(outputDirectory, record.path)).digests.sha256 ===
        record.sha256,
      `prepared output ledger replay failed: ${record.path}`
    );
  }

  const bundlePath = join(outputDirectory, manifest.output.bundleName);
  const bundle = inspectRegularFile(bundlePath, ['sha256'], true);
  invariant(
    inspectRegularFile(`${bundlePath}.sha256`, [], true).buffer.toString(
      'utf8'
    ) === `${bundle.digests.sha256}\n`,
    'bundle SHA-256 sidecar mismatch'
  );
  const entries = readZipEntries(bundle.buffer);
  invariant(
    entries.size === manifest.output.bundleEntryCount,
    'bundle entry count mismatch'
  );
  invariant(
    [...entries.keys()].every(
      (name) =>
        name.startsWith(`${manifest.coordinate.path}/`) &&
        !/\.(?:asc|sig|sign|pgp)$/iu.test(name)
    ),
    'bundle contains an out-of-coordinate or signature entry'
  );
  const primaryNames = [
    ...manifest.maven.primaryArtifacts.map(({ name }) => name),
    `${manifest.coordinate.stem}-sources.jar`,
    `${manifest.coordinate.stem}-javadoc.jar`,
  ];
  const expectedEntries = [];
  for (const name of primaryNames) {
    const path = `${manifest.coordinate.path}/${name}`;
    expectedEntries.push(path);
    const primary = entries.get(path);
    invariant(primary, `bundle primary is missing: ${name}`);
    for (const [suffix, algorithm] of DIGEST_ALGORITHMS) {
      const checksumPath = `${path}.${suffix}`;
      expectedEntries.push(checksumPath);
      invariant(
        entries
          .get(checksumPath)
          ?.equals(Buffer.from(`${sha(primary, algorithm)}\n`)),
        `bundle ${suffix} checksum mismatch: ${name}`
      );
    }
  }
  equalStringSets(entries.keys(), expectedEntries, 'bundle');
  const entryLedger = sha256Ledger(
    [...entries].map(([path, buffer]) => ({ path, sha256: sha(buffer) }))
  );
  invariant(
    inspectRegularFile(
      join(outputDirectory, ENTRY_LEDGER_NAME),
      [],
      true
    ).buffer.equals(entryLedger),
    'bundle entry ledger mismatch'
  );

  const receipt = parseJson(
    inspectRegularFile(join(outputDirectory, RECEIPT_NAME), [], true).buffer,
    'preparation receipt'
  );
  invariant(receipt.schemaVersion === 1, 'receipt schema mismatch');
  invariant(
    receipt.status === 'UNSIGNED_NON_PUBLISHABLE',
    'receipt status mismatch'
  );
  invariant(
    receipt.coordinate === manifest.coordinate.gav,
    'receipt coordinate mismatch'
  );
  invariant(
    receipt.exactManifest?.id === manifest.manifestId &&
      receipt.exactManifest?.sha256 === manifestSha256,
    'receipt exact manifest mismatch'
  );
  invariant(
    receipt.bundle?.bytes === bundle.bytes &&
      receipt.bundle?.entries === entries.size &&
      receipt.bundle?.sha256 === bundle.digests.sha256,
    'receipt bundle identity mismatch'
  );
  for (const field of [
    'releaseReady',
    'publicationApproved',
    'publicationAuthorized',
    'productionSigned',
    'uploadPerformed',
  ]) {
    invariant(
      receipt.gates?.[field] === false,
      `receipt ${field} must be false`
    );
  }
  invariant(
    receipt.signing?.performed === false &&
      receipt.signing?.identity === null &&
      receipt.signing?.signatureEntries === 0,
    'receipt signing state mismatch'
  );
  invariant(
    receipt.operations?.network === false &&
      receipt.operations?.upload === false &&
      receipt.operations?.publication === false,
    'receipt operation state mismatch'
  );
  return {
    bundleBytes: bundle.bytes,
    bundleEntries: entries.size,
    bundleSha256: bundle.digests.sha256,
    outputLedgerSha256: sha(outputLedgerBuffer),
  };
}

export function prepareUnsignedLibreOfficeCentralBundle({
  manifest,
  manifestSha256 = sha(Buffer.from(canonicalJson(manifest))),
  mavenRoot,
  manifestHPath,
  legalHandoffPath,
  outputDirectory,
  allowFixtureManifest = false,
}) {
  validateManifest(manifest, allowFixtureManifest);
  invariant(
    !process.env.NFV_MAVEN_GPG_KEY_ID,
    'NFV_MAVEN_GPG_KEY_ID must be unset: this tool never signs'
  );
  for (const [path, label] of [
    [mavenRoot, 'Maven root'],
    [manifestHPath, 'release evidence manifest path'],
    [legalHandoffPath, 'legal handoff path'],
    [outputDirectory, 'output directory'],
  ]) {
    assertAbsolute(path, label);
  }
  invariant(
    !existsSync(outputDirectory),
    `output already exists: ${outputDirectory}`
  );
  const maven = verifyMaven(manifest, mavenRoot, allowFixtureManifest);
  const evidence = verifyReleaseEvidence(
    manifest,
    manifestHPath,
    legalHandoffPath
  );
  const bundle = buildBundle(manifest, buildPrimaries(manifest, maven));
  const bundleSha256 = sha(bundle.buffer);
  const entryLedger = sha256Ledger(
    [...bundle.entries].map(([path, buffer]) => ({ path, sha256: sha(buffer) }))
  );
  const receipt = {
    schemaVersion: 1,
    status: 'UNSIGNED_NON_PUBLISHABLE',
    coordinate: manifest.coordinate.gav,
    exactManifest: { id: manifest.manifestId, sha256: manifestSha256 },
    maven: {
      ledgerSha256: maven.ledgerSha256,
      treeSha256: maven.treeSha256,
    },
    libreOffice: {
      engineRevision: manifest.libreOffice.engineRevision,
      runtimeTreeSha256: manifest.libreOffice.runtimeTreeSha256,
      aarSha256: manifest.maven.primaryArtifacts.find(({ name }) =>
        name.endsWith('.aar')
      ).sha256,
    },
    correspondingSource: {
      archiveSha256: manifest.correspondingSource.archive.sha256,
      buildSupportSha256: manifest.correspondingSource.buildSupport.sha256,
      ledgerSha256: manifest.correspondingSource.ledger.sha256,
      url: manifest.correspondingSource.url,
    },
    releaseEvidence: {
      legalDecision: evidence.legalDecision,
      legalHandoffSha256: evidence.legalSha256,
      releaseEvidenceManifestSha256: evidence.releaseEvidenceManifestSha256,
    },
    bundle: {
      bytes: bundle.buffer.length,
      entries: bundle.entries.size,
      name: manifest.output.bundleName,
      sha256: bundleSha256,
    },
    signing: { performed: false, identity: null, signatureEntries: 0 },
    operations: { network: false, upload: false, publication: false },
    gates: {
      releaseReady: false,
      publicationApproved: false,
      publicationAuthorized: false,
      productionSigned: false,
      uploadPerformed: false,
    },
  };

  const parent = dirname(outputDirectory);
  mkdirSync(parent, { recursive: true });
  const temporary = mkdtempSync(
    join(parent, `.${basename(outputDirectory)}.prepare.`)
  );
  let keepTemporary = true;
  try {
    const outputs = new Map([
      [manifest.output.bundleName, bundle.buffer],
      [
        `${manifest.output.bundleName}.sha256`,
        Buffer.from(`${bundleSha256}\n`),
      ],
      [ENTRY_LEDGER_NAME, entryLedger],
      [RECEIPT_NAME, Buffer.from(canonicalJson(receipt))],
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
    const verified = verifyPreparedLibreOfficeCentralBundle({
      manifest,
      manifestSha256,
      outputDirectory: temporary,
      allowFixtureManifest,
    });
    invariant(
      !existsSync(outputDirectory),
      'output appeared during preparation'
    );
    renameSync(temporary, outputDirectory);
    keepTemporary = false;
    return verified;
  } finally {
    if (keepTemporary) {
      rmSync(temporary, { force: true, recursive: true });
    }
  }
}

function usage() {
  return [
    'Prepare exact-current unsigned LibreOffice Maven Central evidence:',
    '  prepare-unsigned-libreoffice-central-bundle.mjs \\',
    '    --maven-root /absolute/maven-root \\',
    '    --release-evidence-manifest /absolute/manifest.json \\',
    '    --legal-handoff /absolute/legal-review-handoff.json \\',
    '    --output /absolute/new-evidence-directory',
    '',
    'Verify an existing evidence directory:',
    '  prepare-unsigned-libreoffice-central-bundle.mjs --verify-existing /absolute/evidence-directory',
  ].join('\n');
}

function parseArguments(argv) {
  if (argv.length === 1 && argv[0] === '--help') return { help: true };
  if (argv.length === 2 && argv[0] === '--verify-existing') {
    return { verifyExisting: argv[1] };
  }
  const required = new Set(['--maven-root', '--legal-handoff', '--output']);
  const evidenceFlags = new Set([
    '--release-evidence-manifest',
    '--manifest-h',
  ]);
  const allowed = new Set([...required, ...evidenceFlags]);
  invariant(
    argv.length === (required.size + 1) * 2,
    `invalid arguments\n${usage()}`
  );
  const parsed = {};
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index];
    invariant(allowed.has(flag), `unknown or misplaced argument: ${flag}`);
    invariant(!Object.hasOwn(parsed, flag), `duplicate argument: ${flag}`);
    parsed[flag] = argv[index + 1];
  }
  for (const flag of required) {
    invariant(
      Object.hasOwn(parsed, flag),
      `required argument is missing: ${flag}`
    );
  }
  invariant(
    [...evidenceFlags].filter((flag) => Object.hasOwn(parsed, flag)).length ===
      1,
    'exactly one release-evidence manifest argument is required'
  );
  return {
    mavenRoot: parsed['--maven-root'],
    manifestHPath:
      parsed['--release-evidence-manifest'] ?? parsed['--manifest-h'],
    legalHandoffPath: parsed['--legal-handoff'],
    outputDirectory: parsed['--output'],
  };
}

function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(`${usage()}\n`);
    return;
  }
  invariant(
    !process.env.NFV_MAVEN_GPG_KEY_ID,
    'NFV_MAVEN_GPG_KEY_ID must be unset: this tool never signs'
  );
  const { manifest, manifestSha256 } = loadExactManifest();
  const result = options.verifyExisting
    ? verifyPreparedLibreOfficeCentralBundle({
        manifest,
        manifestSha256,
        outputDirectory: options.verifyExisting,
      })
    : prepareUnsignedLibreOfficeCentralBundle({
        ...options,
        manifest,
        manifestSha256,
      });
  process.stdout.write(
    canonicalJson({
      ...result,
      publicationAuthorized: false,
      signed: false,
      uploadPerformed: false,
    })
  );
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
