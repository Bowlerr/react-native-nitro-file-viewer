#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import { constants as fsConstants } from 'node:fs';
import {
  closeSync,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, dirname, isAbsolute, join, posix, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inflateRawSync } from 'node:zlib';

const EXACT_MANIFEST_PATH = fileURLToPath(
  new URL('./pdfium-1.0.0-rc.1-exact-current.json', import.meta.url)
);
// Updated together with the exact-current manifest. The CLI will not trust an
// edited manifest merely because the edited JSON is internally consistent.
const EXACT_MANIFEST_SHA256 =
  '2c004855e749f0f1c7885ea38831a18adda162f2a18a6cc63f482fa13dbbfcc5';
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

function assertHex(value, length, label) {
  invariant(
    typeof value === 'string' &&
      new RegExp(`^[a-f0-9]{${length}}$`, 'u').test(value),
    `${label} must be a lowercase ${length}-character hexadecimal digest`
  );
}

function assertSafeRelativePath(path, label = 'path') {
  invariant(typeof path === 'string' && path.length > 0, `${label} is empty`);
  invariant(
    !path.includes('\\') && !path.includes('\0'),
    `${label} is unsafe: ${path}`
  );
  invariant(!posix.isAbsolute(path), `${label} is absolute: ${path}`);
  const components = path.split('/');
  invariant(
    components.every((part) => part !== '' && part !== '.' && part !== '..'),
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
    const hashers = Object.fromEntries(
      algorithms.map((algorithm) => [algorithm, createHash(algorithm)])
    );
    const chunks = [];
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    let position = 0;
    while (position < before.size) {
      const length = readSync(
        descriptor,
        buffer,
        0,
        Math.min(buffer.length, before.size - position),
        position
      );
      invariant(length > 0, `unexpected EOF while reading ${path}`);
      const chunk = buffer.subarray(0, length);
      for (const hasher of Object.values(hashers)) {
        hasher.update(chunk);
      }
      if (capture) {
        chunks.push(Buffer.from(chunk));
      }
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
      bytes: before.size,
      buffer: capture ? Buffer.concat(chunks, before.size) : undefined,
      digests: Object.fromEntries(
        Object.entries(hashers).map(([algorithm, hasher]) => [
          algorithm,
          hasher.digest('hex'),
        ])
      ),
    };
  } finally {
    closeSync(descriptor);
  }
}

function readPinnedFile(path, record, label = record.name ?? record.path) {
  const recordName = record.name ?? record.path;
  assertSafeRelativePath(recordName, `${label} name`);
  assertHex(record.sha256, 64, `${label} SHA-256`);
  const result = inspectRegularFile(path, ['sha256'], true);
  invariant(result.bytes === record.bytes, `${label} byte count mismatch`);
  invariant(
    result.digests.sha256 === record.sha256,
    `${label} SHA-256 mismatch`
  );
  return result.buffer;
}

function walkFiles(root) {
  assertDirectory(root, 'input root');
  const files = [];
  const visit = (directory, prefix = '') => {
    const entries = readdirSync(directory, { withFileTypes: true }).sort(
      (a, b) => a.name.localeCompare(b.name, 'en')
    );
    for (const entry of entries) {
      const childPath = join(directory, entry.name);
      const childRelative = prefix ? `${prefix}/${entry.name}` : entry.name;
      assertSafeRelativePath(childRelative);
      invariant(
        !entry.isSymbolicLink(),
        `input tree contains a symlink: ${childRelative}`
      );
      if (entry.isDirectory()) {
        visit(childPath, childRelative);
      } else {
        invariant(
          entry.isFile(),
          `input tree contains a non-regular file: ${childRelative}`
        );
        files.push(childRelative);
      }
    }
  };
  visit(root);
  return files.sort();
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
    `${label} contains a duplicate path`
  );
  const sorted = [...entries].sort((a, b) =>
    a.path.localeCompare(b.path, 'en')
  );
  if (requireSorted) {
    invariant(
      entries.every((entry, index) => entry.path === sorted[index].path),
      `${label} is not sorted by path`
    );
  }
  return entries;
}

function sha256Ledger(entries) {
  return Buffer.from(
    [...entries]
      .sort((a, b) => a.path.localeCompare(b.path, 'en'))
      .map(({ path, sha256 }) => `${sha256}  ${path}\n`)
      .join(''),
    'utf8'
  );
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

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function dosTimestamp(sourceDateEpoch) {
  const date = new Date(sourceDateEpoch * 1000);
  invariant(
    date.toISOString() === '2020-01-01T00:00:00.000Z',
    'sourceDateEpoch must remain 2020-01-01T00:00:00Z'
  );
  return { date: (40 << 9) | (1 << 5) | 1, time: 0 };
}

export function createDeterministicZip(entries, sourceDateEpoch = 1577836800) {
  const normalized = [...entries].map(([name, value]) => {
    assertSafeRelativePath(name, 'ZIP entry');
    return [name, Buffer.isBuffer(value) ? value : Buffer.from(value)];
  });
  normalized.sort(([left], [right]) => left.localeCompare(right, 'en'));
  invariant(
    new Set(normalized.map(([name]) => name)).size === normalized.length,
    'ZIP contains a duplicate entry name'
  );
  const { date, time } = dosTimestamp(sourceDateEpoch);
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, data] of normalized) {
    const nameBuffer = Buffer.from(name, 'utf8');
    const checksum = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuffer.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBuffer, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x0314, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuffer.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuffer);
    offset += local.length + nameBuffer.length + data.length;
  }
  const centralSize = centrals.reduce((total, part) => total + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(normalized.length, 8);
  end.writeUInt16LE(normalized.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, ...centrals, end]);
}

export function readZipEntries(buffer) {
  let endOffset = -1;
  const minimum = Math.max(0, buffer.length - 65_557);
  for (let offset = buffer.length - 22; offset >= minimum; offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) {
      endOffset = offset;
      break;
    }
  }
  invariant(endOffset >= 0, 'ZIP end-of-central-directory record is missing');
  invariant(
    buffer.readUInt16LE(endOffset + 4) === 0,
    'multi-disk ZIP is forbidden'
  );
  invariant(
    buffer.readUInt16LE(endOffset + 6) === 0,
    'multi-disk ZIP is forbidden'
  );
  const entryCount = buffer.readUInt16LE(endOffset + 10);
  const centralSize = buffer.readUInt32LE(endOffset + 12);
  const centralOffset = buffer.readUInt32LE(endOffset + 16);
  invariant(
    centralOffset + centralSize === endOffset,
    'ZIP central directory offset or size is inconsistent'
  );
  const result = new Map();
  let cursor = centralOffset;
  for (let index = 0; index < entryCount; index += 1) {
    invariant(
      buffer.readUInt32LE(cursor) === 0x02014b50,
      'malformed ZIP central entry'
    );
    const flags = buffer.readUInt16LE(cursor + 8);
    const method = buffer.readUInt16LE(cursor + 10);
    const expectedCrc = buffer.readUInt32LE(cursor + 16);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    invariant((flags & 1) === 0, 'encrypted ZIP entries are forbidden');
    invariant(
      method === 0 || method === 8,
      `unsupported ZIP compression method: ${method}`
    );
    const name = buffer
      .subarray(cursor + 46, cursor + 46 + nameLength)
      .toString('utf8');
    assertSafeRelativePath(name, 'ZIP entry');
    invariant(
      !name.endsWith('/'),
      `ZIP directory entries are forbidden: ${name}`
    );
    invariant(!result.has(name), `duplicate ZIP entry: ${name}`);
    invariant(
      buffer.readUInt32LE(localOffset) === 0x04034b50,
      'malformed ZIP local entry'
    );
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const compressed = buffer.subarray(dataStart, dataStart + compressedSize);
    invariant(
      compressed.length === compressedSize,
      `truncated ZIP entry: ${name}`
    );
    const data =
      method === 0 ? Buffer.from(compressed) : inflateRawSync(compressed);
    invariant(
      data.length === uncompressedSize,
      `ZIP entry size mismatch: ${name}`
    );
    invariant(crc32(data) === expectedCrc, `ZIP entry CRC mismatch: ${name}`);
    result.set(name, data);
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  invariant(
    cursor === centralOffset + centralSize,
    'ZIP central directory has trailing data'
  );
  return result;
}

function verifyAar(buffer, manifest) {
  const entries = readZipEntries(buffer);
  invariant(
    entries.size === manifest.aar.entryCount,
    'AAR entry count mismatch'
  );
  const names = [...entries.keys()].sort();
  invariant(
    sha(Buffer.from(`${names.join('\n')}\n`)) ===
      manifest.aar.sortedEntryNamesSha256,
    'AAR sorted entry-name inventory mismatch'
  );
  const androidManifest = entries.get('AndroidManifest.xml')?.toString('utf8');
  invariant(
    androidManifest?.includes(
      `android:minSdkVersion="${manifest.aar.manifestMinSdk}"`
    ),
    'AAR AndroidManifest minimum SDK mismatch'
  );
  const distribution = entries
    .get('assets/nitro-file-viewer/pdfium/distribution.env')
    ?.toString('utf8');
  invariant(
    distribution
      ?.split(/\r?\n/u)
      .includes(
        `MIN_ANDROID_API=${manifest.aar.distributionMinimumAndroidApi}`
      ),
    'AAR distribution minimum Android API mismatch'
  );
  const noticeCount = names.filter((name) =>
    name.startsWith('assets/nitro-file-viewer/pdfium/notices/')
  ).length;
  invariant(
    noticeCount === manifest.aar.noticeCount,
    'AAR notice count mismatch'
  );
  for (const [abi, digest] of Object.entries(manifest.aar.nativeLibraries)) {
    const library = entries.get(`jni/${abi}/libpdfium.so`);
    invariant(library, `AAR native library is missing for ${abi}`);
    invariant(
      sha(library) === digest,
      `AAR native library SHA-256 mismatch for ${abi}`
    );
  }
  return entries;
}

function parseJson(buffer, label) {
  try {
    return JSON.parse(buffer.toString('utf8'));
  } catch (error) {
    throw new Error(`${label} is not valid JSON: ${error.message}`);
  }
}

function hashFromCycloneDx(component) {
  return component?.hashes?.find(({ alg }) => alg === 'SHA-256')?.content;
}

function verifyMaven(manifest, mavenRoot) {
  assertAbsolute(mavenRoot, 'Maven root');
  assertDirectory(mavenRoot, 'Maven root');
  invariant(
    manifest.maven.auditedRootNames.includes(basename(mavenRoot)),
    `Maven root name is not one of the audited exact-current roots: ${basename(mavenRoot)}`
  );
  const ledgerPath = join(mavenRoot, manifest.maven.ledger.path);
  const ledger = readPinnedFile(
    ledgerPath,
    manifest.maven.ledger,
    'Maven root ledger'
  );
  const ledgerEntries = parseSha256Ledger(
    ledger,
    manifest.maven.ledgerEntries,
    'Maven root ledger'
  );
  const rootFiles = walkFiles(mavenRoot);
  equalStringSets(
    rootFiles,
    [manifest.maven.ledger.path, ...ledgerEntries.map(({ path }) => path)],
    'Maven root'
  );
  invariant(
    rootFiles.length === manifest.maven.fileCount,
    'Maven root file count mismatch'
  );
  let totalBytes = manifest.maven.ledger.bytes;
  for (const entry of ledgerEntries) {
    const inspected = inspectRegularFile(
      join(mavenRoot, ...entry.path.split('/'))
    );
    invariant(
      inspected.digests.sha256 === entry.sha256,
      `Maven root ledger replay failed: ${entry.path}`
    );
    totalBytes += inspected.bytes;
  }
  invariant(
    totalBytes === manifest.maven.bytes,
    'Maven root byte count mismatch'
  );

  const versionRoot = join(mavenRoot, ...manifest.coordinate.path.split('/'));
  assertDirectory(versionRoot, 'Pdfium Maven coordinate root');
  const expectedVersionFiles = [manifest.maven.coordinateLedger.path];
  for (const record of manifest.maven.primaryArtifacts) {
    expectedVersionFiles.push(record.name, `${record.name}.sha256`);
  }
  equalStringSets(
    walkFiles(versionRoot),
    expectedVersionFiles,
    'Pdfium Maven coordinate'
  );
  invariant(
    expectedVersionFiles.length === manifest.maven.coordinateFileCount,
    'Pdfium coordinate manifest file count mismatch'
  );
  const coordinateLedger = readPinnedFile(
    join(versionRoot, manifest.maven.coordinateLedger.path),
    manifest.maven.coordinateLedger,
    'Pdfium coordinate ledger'
  );
  const coordinateEntries = parseSha256Ledger(
    coordinateLedger,
    manifest.maven.primaryArtifacts.length,
    'Pdfium coordinate ledger',
    false
  );
  equalStringSets(
    coordinateEntries.map(({ path }) => path),
    manifest.maven.primaryArtifacts.map(({ name }) => name),
    'Pdfium coordinate ledger'
  );
  const primaries = new Map();
  for (const record of manifest.maven.primaryArtifacts) {
    const buffer = readPinnedFile(join(versionRoot, record.name), record);
    primaries.set(record.name, buffer);
    const ledgerEntry = coordinateEntries.find(
      ({ path }) => path === record.name
    );
    invariant(
      ledgerEntry.sha256 === record.sha256,
      `${record.name} coordinate digest mismatch`
    );
    const sidecar = inspectRegularFile(
      join(versionRoot, `${record.name}.sha256`),
      [],
      true
    );
    invariant(
      sidecar.buffer.equals(Buffer.from(`${record.sha256}\n`)),
      `${record.name}.sha256 content mismatch`
    );
  }

  const { stem, group, artifact, version, gav } = manifest.coordinate;
  const aarName = `${stem}.aar`;
  const pom = primaries.get(`${stem}.pom`).toString('utf8');
  for (const contract of [
    `<groupId>${group}</groupId>`,
    `<artifactId>${artifact}</artifactId>`,
    `<version>${version}</version>`,
    '<packaging>aar</packaging>',
    '<licenses>',
    '<developers>',
    '<scm>',
  ]) {
    invariant(pom.includes(contract), `POM contract is missing: ${contract}`);
  }

  const module = parseJson(
    primaries.get(`${stem}.module`),
    'Gradle module metadata'
  );
  invariant(module.component?.group === group, 'module group mismatch');
  invariant(module.component?.module === artifact, 'module artifact mismatch');
  invariant(module.component?.version === version, 'module version mismatch');
  const moduleFile = module.variants
    ?.flatMap(({ files = [] }) => files)
    .find(({ name }) => name === aarName);
  invariant(
    moduleFile?.size === primaries.get(aarName).length,
    'module AAR size mismatch'
  );
  for (const [algorithm, digest] of Object.entries(
    manifest.maven.aarModuleDigests
  )) {
    invariant(
      moduleFile?.[algorithm] === digest,
      `module AAR ${algorithm} mismatch`
    );
  }

  const provenance = parseJson(
    primaries.get(`${stem}-provenance.json`),
    'Pdfium provenance'
  );
  invariant(provenance.coordinate === gav, 'provenance coordinate mismatch');
  invariant(
    provenance.aarSha256 === manifest.maven.aarModuleDigests.sha256,
    'provenance AAR mismatch'
  );
  for (const field of [
    'version',
    'sourceRepository',
    'sourceBranch',
    'sourceRevision',
    'binaryRepository',
    'binaryReleaseTag',
    'binaryRevision',
  ]) {
    const provenanceField = field === 'version' ? 'pdfiumVersion' : field;
    invariant(
      provenance[provenanceField] === manifest.pdfium[field],
      `provenance ${field} mismatch`
    );
  }
  invariant(
    provenance.attestationSha256 ===
      manifest.upstream.files.find(
        ({ name }) => name === 'pdfium-attestation.json'
      ).sha256,
    'provenance attestation mismatch'
  );
  invariant(
    JSON.stringify(provenance.nativeLibraries) ===
      JSON.stringify(manifest.aar.nativeLibraries),
    'provenance native-library map mismatch'
  );

  const sbom = parseJson(primaries.get(`${stem}-sbom.cdx.json`), 'Pdfium SBOM');
  const component = sbom.metadata?.component;
  invariant(
    component?.group === group && component?.name === artifact,
    'SBOM coordinate mismatch'
  );
  invariant(component?.version === version, 'SBOM version mismatch');
  invariant(
    hashFromCycloneDx(component) === manifest.maven.aarModuleDigests.sha256,
    'SBOM AAR mismatch'
  );
  const sbomHashes = new Set((sbom.components ?? []).map(hashFromCycloneDx));
  for (const digest of Object.values(manifest.aar.nativeLibraries)) {
    invariant(
      sbomHashes.has(digest),
      `SBOM omits native-library SHA-256 ${digest}`
    );
  }
  const pdfiumComponent = (sbom.components ?? []).find(
    ({ name }) => name === 'pdfium'
  );
  invariant(
    pdfiumComponent?.version === manifest.pdfium.version,
    'SBOM Pdfium version mismatch'
  );
  invariant(
    pdfiumComponent?.licenses?.some(
      ({ expression }) => expression === manifest.pdfium.licenseExpression
    ),
    'SBOM Pdfium license expression mismatch'
  );

  const aarEntries = verifyAar(primaries.get(aarName), manifest);
  return { aarEntries, ledgerSha256: manifest.maven.ledger.sha256, primaries };
}

function tarList(archive) {
  let output;
  try {
    output = execFileSync('tar', ['-tzf', archive], {
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    throw new Error(
      `cannot inspect upstream archive ${archive}: ${error.message}`
    );
  }
  const names = output.split(/\r?\n/u).filter(Boolean);
  for (const name of names) {
    const normalized = name.endsWith('/') ? name.slice(0, -1) : name;
    if (normalized) {
      assertSafeRelativePath(normalized, 'tar entry');
    }
  }
  return names;
}

function tarRead(archive, entry) {
  assertSafeRelativePath(entry, 'tar extraction entry');
  try {
    return execFileSync('tar', ['-xOzf', archive, entry], {
      encoding: 'buffer',
      maxBuffer: 16 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    throw new Error(`cannot read ${entry} from ${archive}: ${error.message}`);
  }
}

function verifyAttestation(attestation, manifest) {
  invariant(
    attestation.dsseEnvelope?.payloadType === 'application/vnd.in-toto+json',
    'Pdfium attestation payload type mismatch'
  );
  let payload;
  try {
    payload = JSON.parse(
      Buffer.from(attestation.dsseEnvelope.payload, 'base64').toString('utf8')
    );
  } catch (error) {
    throw new Error(`Pdfium attestation payload is invalid: ${error.message}`);
  }
  const expectedSubjects = Object.fromEntries(
    manifest.upstream.files
      .filter(({ name }) => name.endsWith('.tgz'))
      .map(({ name, sha256 }) => [name, sha256])
  );
  const subjects = Object.fromEntries(
    (payload.subject ?? [])
      .filter(({ name }) => Object.hasOwn(expectedSubjects, name))
      .map(({ name, digest }) => [name, digest?.sha256])
  );
  invariant(
    JSON.stringify(subjects) === JSON.stringify(expectedSubjects),
    'Pdfium attestation Android subject set or digest mismatch'
  );
  invariant(
    payload.predicate?.buildDefinition?.resolvedDependencies?.some(
      ({ digest }) => digest?.gitCommit === manifest.pdfium.binaryRevision
    ),
    'Pdfium attestation binary revision mismatch'
  );
  return payload;
}

function verifyUpstream(manifest, upstreamRoot) {
  assertAbsolute(upstreamRoot, 'upstream root');
  assertDirectory(upstreamRoot, 'upstream root');
  invariant(
    basename(upstreamRoot) === manifest.upstream.auditedRootName,
    'upstream root name is not the audited exact-current root'
  );
  equalStringSets(
    walkFiles(upstreamRoot),
    manifest.upstream.files.map(({ name }) => name),
    'upstream root'
  );
  invariant(
    manifest.upstream.files.length === manifest.upstream.fileCount,
    'upstream file count mismatch'
  );
  const inspected = new Map();
  let bytes = 0;
  for (const record of manifest.upstream.files) {
    const result = inspectRegularFile(
      join(upstreamRoot, record.name),
      ['sha256'],
      true
    );
    invariant(
      result.bytes === record.bytes,
      `${record.name} byte count mismatch`
    );
    invariant(
      result.digests.sha256 === record.sha256,
      `${record.name} SHA-256 mismatch`
    );
    inspected.set(record.name, result.buffer);
    bytes += result.bytes;
  }
  invariant(
    bytes === manifest.upstream.bytes,
    'upstream root byte count mismatch'
  );
  // The retained-input audit sorted complete shasum-compatible lines (digest
  // first), rather than sorting only by filename as Maven ledgers do.
  const ledger = Buffer.from(
    manifest.upstream.files
      .map(({ name, sha256 }) => `${sha256}  ${name}\n`)
      .sort()
      .join('')
  );
  invariant(
    sha(ledger) === manifest.upstream.canonicalLedgerSha256,
    'upstream canonical ledger SHA-256 mismatch'
  );
  const attestationRecord = manifest.upstream.files.find(
    ({ name }) => name === 'pdfium-attestation.json'
  );
  const attestation = parseJson(
    inspected.get(attestationRecord.name),
    'Pdfium attestation'
  );
  verifyAttestation(attestation, manifest);

  let sourceArchivePath;
  let headerNames;
  for (const record of manifest.upstream.files.filter(({ name }) =>
    name.endsWith('.tgz')
  )) {
    const archivePath = join(upstreamRoot, record.name);
    const names = tarList(archivePath);
    const headers = names
      .filter((name) => /^include\/.+\.h$/u.test(name))
      .sort();
    invariant(
      headers.length === manifest.upstream.headerCount,
      `${record.name} header count mismatch`
    );
    invariant(
      sha(Buffer.from(`${headers.join('\n')}\n`)) ===
        manifest.upstream.sortedHeaderNamesSha256,
      `${record.name} header inventory mismatch`
    );
    invariant(names.includes('LICENSE'), `${record.name} omits LICENSE`);
    if (record.name === manifest.upstream.sourceArchive) {
      sourceArchivePath = archivePath;
      headerNames = headers;
    }
  }
  invariant(
    sourceArchivePath && headerNames,
    'configured Pdfium source archive is absent'
  );
  const sources = new Map();
  for (const header of headerNames) {
    const content = tarRead(sourceArchivePath, header);
    invariant(content.length > 0, `source header is empty: ${header}`);
    sources.set(header, content);
  }
  const license = tarRead(sourceArchivePath, 'LICENSE');
  invariant(license.length > 0, 'upstream LICENSE is empty');
  sources.set('META-INF/LICENSE', license);
  return {
    attestation: inspected.get(attestationRecord.name),
    canonicalLedgerSha256: manifest.upstream.canonicalLedgerSha256,
    sources,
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
  const releaseEvidenceBuffer = readPinnedFile(
    manifestHPath,
    releaseEvidenceBinding,
    releaseEvidenceLabel
  );
  const releaseEvidence = parseJson(
    releaseEvidenceBuffer,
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
    releaseEvidence.maven?.ledgerSha256 === manifest.maven.ledger.sha256,
    `${releaseEvidenceLabel} Maven ledger mismatch`
  );
  invariant(
    releaseEvidence.maven?.treeSha256 === manifest.maven.treeSha256,
    `${releaseEvidenceLabel} Maven tree mismatch`
  );
  const pdfium = releaseEvidence.androidNative?.pdfium;
  const primary = Object.fromEntries(
    manifest.maven.primaryArtifacts.map((record) => [record.name, record])
  );
  const { stem } = manifest.coordinate;
  invariant(
    pdfium?.aarSha256 === primary[`${stem}.aar`].sha256,
    `${releaseEvidenceLabel} Pdfium AAR mismatch`
  );
  invariant(
    pdfium?.sbomSha256 === primary[`${stem}-sbom.cdx.json`].sha256,
    `${releaseEvidenceLabel} Pdfium SBOM mismatch`
  );
  invariant(
    pdfium?.provenanceSha256 === primary[`${stem}-provenance.json`].sha256,
    `${releaseEvidenceLabel} Pdfium provenance mismatch`
  );

  const legalBuffer = readPinnedFile(
    legalHandoffPath,
    manifest.legalReview.handoff,
    'legal-review handoff'
  );
  const legal = parseJson(legalBuffer, 'legal-review handoff');
  invariant(legal.legalApproval === false, 'legal approval must remain false');
  invariant(
    legal.publicationAuthorized === false,
    'legal publication authorization must remain false'
  );
  invariant(
    legal.signOff?.decision === manifest.frozenState.legalDecision,
    'legal decision mismatch'
  );
  invariant(
    legal.signOff?.approvedPdfiumAndroidAarSha256 === null,
    'Pdfium legal AAR approval must be null'
  );
  const legalRelease = legal.evidenceBindings?.releaseArtifacts;
  invariant(
    legalRelease?.pdfiumAndroidAar?.sha256 === primary[`${stem}.aar`].sha256,
    'legal handoff Pdfium AAR mismatch'
  );
  invariant(
    legalRelease?.pdfiumRuntimeSbom?.sha256 ===
      primary[`${stem}-sbom.cdx.json`].sha256,
    'legal handoff Pdfium SBOM mismatch'
  );
  invariant(
    legal.evidenceBindings?.pdfiumProvenance?.sha256 ===
      primary[`${stem}-provenance.json`].sha256,
    'legal handoff Pdfium provenance mismatch'
  );
  const review = legal.additionalRuntimeReviews?.find(
    ({ reviewId }) => reviewId === 'runtime-pdfium-android'
  );
  invariant(
    review?.engineeringEvidence?.coordinate === manifest.coordinate.gav,
    'legal Pdfium coordinate mismatch'
  );
  for (const field of [
    'redistributionPermitted',
    'noticeRequirementsSatisfied',
    'correspondingSourceRequired',
  ]) {
    invariant(
      review?.qualifiedReview?.[field] === null,
      `legal Pdfium ${field} must remain null`
    );
  }
  return {
    legalDecision: legal.signOff.decision,
    legalSha256: manifest.legalReview.handoff.sha256,
    releaseEvidenceManifestSha256: releaseEvidenceBinding.sha256,
  };
}

function validateManifest(manifest, allowFixtureManifest) {
  invariant(
    manifest?.schemaVersion === 1,
    'unsupported exact-current manifest schema'
  );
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
  dosTimestamp(manifest.sourceDateEpoch);
  invariant(
    manifest.maven.primaryArtifacts.length === 5,
    'manifest must pin five frozen Maven primaries'
  );
  invariant(
    manifest.output.publishedPrimaryCount === 7,
    'manifest must describe seven bundle primaries'
  );
  invariant(
    manifest.output.bundleEntryCount === 35 || manifest.fixtureOnly,
    'exact bundle must contain 35 entries'
  );
  invariant(
    JSON.stringify(manifest.output.checksumAlgorithms) ===
      JSON.stringify(DIGEST_ALGORITHMS.map(([suffix]) => suffix)),
    'manifest checksum algorithms mismatch'
  );
  assertSafeRelativePath(manifest.output.bundleName, 'bundle name');
}

function loadExactManifest() {
  const bytes = readFileSync(EXACT_MANIFEST_PATH);
  invariant(
    sha(bytes) === EXACT_MANIFEST_SHA256,
    'checked-in exact-current manifest SHA-256 does not match the executable anchor'
  );
  const manifest = parseJson(bytes, 'exact-current manifest');
  validateManifest(manifest, false);
  return { manifest, manifestSha256: EXACT_MANIFEST_SHA256 };
}

// The split release uses the same attested upstream archives and header set.
export function pinnedPdfiumSources(upstreamRoot) {
  return verifyUpstream(loadExactManifest().manifest, upstreamRoot).sources;
}

function buildPrimaryEntries(manifest, mavenResult, upstreamResult) {
  const { stem, gav } = manifest.coordinate;
  const sourceEntries = new Map(upstreamResult.sources);
  sourceEntries.set(
    'README.md',
    Buffer.from(
      [
        '# Nitro File Viewer Pdfium Runtime sources',
        '',
        `Coordinate: ${gav}`,
        `Pdfium: ${manifest.pdfium.version}`,
        `Source revision: ${manifest.pdfium.sourceRevision}`,
        `Binary revision: ${manifest.pdfium.binaryRevision}`,
        '',
        'This deterministic JAR contains the public headers and upstream LICENSE',
        'from the exact retained Android source input. It is unsigned evidence only.',
        '',
      ].join('\n')
    )
  );
  const sourcesJar = createDeterministicZip(
    sourceEntries,
    manifest.sourceDateEpoch
  );
  const javadocJar = createDeterministicZip(
    new Map([
      [
        'README.md',
        Buffer.from(
          [
            '# Nitro File Viewer Pdfium Runtime documentation',
            '',
            `Coordinate: ${gav}`,
            '',
            'This AAR exposes a native Pdfium interface and has no Java API.',
            'This deterministic placeholder is unsigned, non-publishable evidence.',
            '',
          ].join('\n')
        ),
      ],
    ]),
    manifest.sourceDateEpoch
  );
  return new Map([
    ...mavenResult.primaries,
    [`${stem}-sources.jar`, sourcesJar],
    [`${stem}-javadoc.jar`, javadocJar],
  ]);
}

function buildBundle(manifest, primaries) {
  const entries = new Map();
  for (const [name, buffer] of primaries) {
    const basePath = `${manifest.coordinate.path}/${name}`;
    entries.set(basePath, buffer);
    for (const [suffix, algorithm] of DIGEST_ALGORITHMS) {
      entries.set(
        `${basePath}.${suffix}`,
        Buffer.from(`${sha(buffer, algorithm)}\n`)
      );
    }
  }
  invariant(
    entries.size === 35,
    'internal error: unsigned Maven bundle must have 35 entries'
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

export function verifyPreparedPdfiumCentralBundle({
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
  for (const entry of outputLedger) {
    invariant(
      inspectRegularFile(join(outputDirectory, entry.path)).digests.sha256 ===
        entry.sha256,
      `prepared output ledger replay failed: ${entry.path}`
    );
  }

  const bundlePath = join(outputDirectory, manifest.output.bundleName);
  const bundle = inspectRegularFile(bundlePath, ['sha256'], true);
  const expectedBundleDigest = inspectRegularFile(
    `${bundlePath}.sha256`,
    [],
    true
  ).buffer.toString('utf8');
  invariant(
    expectedBundleDigest === `${bundle.digests.sha256}\n`,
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
  const { stem } = manifest.coordinate;
  const primaryNames = [
    ...manifest.maven.primaryArtifacts.map(({ name }) => name),
    `${stem}-sources.jar`,
    `${stem}-javadoc.jar`,
  ];
  const expectedEntries = [];
  for (const name of primaryNames) {
    const basePath = `${manifest.coordinate.path}/${name}`;
    expectedEntries.push(basePath);
    const primary = entries.get(basePath);
    invariant(primary, `bundle primary is missing: ${name}`);
    for (const [suffix, algorithm] of DIGEST_ALGORITHMS) {
      const checksumPath = `${basePath}.${suffix}`;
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
    receipt.exactManifest?.id === manifest.manifestId,
    'receipt manifest ID mismatch'
  );
  invariant(
    receipt.exactManifest?.sha256 === manifestSha256,
    'receipt manifest SHA-256 mismatch'
  );
  invariant(
    receipt.bundle?.sha256 === bundle.digests.sha256,
    'receipt bundle SHA-256 mismatch'
  );
  invariant(
    receipt.bundle?.bytes === bundle.bytes,
    'receipt bundle byte count mismatch'
  );
  invariant(
    receipt.bundle?.entries === entries.size,
    'receipt bundle entry count mismatch'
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
    receipt.signing?.performed === false,
    'receipt signing must be false'
  );
  invariant(
    receipt.signing?.identity === null,
    'receipt signing identity must be null'
  );
  invariant(
    receipt.signing?.signatureEntries === 0,
    'receipt signature count must be zero'
  );
  return {
    bundleBytes: bundle.bytes,
    bundleEntries: entries.size,
    bundleSha256: bundle.digests.sha256,
    outputLedgerSha256: sha(outputLedgerBuffer),
  };
}

export function prepareUnsignedPdfiumCentralBundle({
  manifest,
  manifestSha256 = sha(Buffer.from(canonicalJson(manifest))),
  mavenRoot,
  upstreamRoot,
  manifestHPath,
  legalHandoffPath,
  outputDirectory,
  allowFixtureManifest = false,
}) {
  validateManifest(manifest, allowFixtureManifest);
  for (const [path, label] of [
    [mavenRoot, 'Maven root'],
    [upstreamRoot, 'upstream root'],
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
  const maven = verifyMaven(manifest, mavenRoot);
  const upstream = verifyUpstream(manifest, upstreamRoot);
  const evidence = verifyReleaseEvidence(
    manifest,
    manifestHPath,
    legalHandoffPath
  );
  invariant(
    maven.aarEntries
      .get('assets/nitro-file-viewer/pdfium/pdfium-attestation.json')
      ?.equals(upstream.attestation),
    'AAR-embedded Pdfium attestation does not match the retained upstream input'
  );
  const primaries = buildPrimaryEntries(manifest, maven, upstream);
  const bundle = buildBundle(manifest, primaries);
  const bundleSha256 = sha(bundle.buffer);
  const entryLedger = sha256Ledger(
    [...bundle.entries].map(([path, buffer]) => ({ path, sha256: sha(buffer) }))
  );
  const receipt = {
    schemaVersion: 1,
    status: 'UNSIGNED_NON_PUBLISHABLE',
    coordinate: manifest.coordinate.gav,
    exactManifest: { id: manifest.manifestId, sha256: manifestSha256 },
    inputs: {
      maven: {
        ledgerEntries: manifest.maven.ledgerEntries,
        ledgerSha256: maven.ledgerSha256,
        treeSha256: manifest.maven.treeSha256,
      },
      upstream: {
        files: manifest.upstream.fileCount,
        canonicalLedgerSha256: upstream.canonicalLedgerSha256,
      },
      releaseEvidenceManifestSha256:
        evidence.releaseEvidenceManifestSha256,
      legalReviewHandoffSha256: evidence.legalSha256,
      legalDecision: evidence.legalDecision,
    },
    bundle: {
      name: manifest.output.bundleName,
      bytes: bundle.buffer.length,
      sha256: bundleSha256,
      entries: bundle.entries.size,
      primaries: manifest.output.publishedPrimaryCount,
      checksumAlgorithms: manifest.output.checksumAlgorithms,
    },
    signing: { performed: false, identity: null, signatureEntries: 0 },
    gates: {
      releaseReady: false,
      publicationApproved: false,
      publicationAuthorized: false,
      productionSigned: false,
      uploadPerformed: false,
    },
    attestationVerificationScope: 'pinned-hash-and-dsse-subject-replay',
    networkUsed: false,
  };

  const parent = dirname(outputDirectory);
  mkdirSync(parent, { recursive: true });
  assertDirectory(parent, 'output parent');
  const temporaryPrefix = join(
    parent,
    `.${basename(outputDirectory)}.prepare-`
  );
  let temporaryDirectory = mkdtempSync(temporaryPrefix);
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
      writeFileSync(join(temporaryDirectory, name), buffer, {
        flag: 'wx',
        mode: 0o644,
      });
    }
    const outputLedger = sha256Ledger(
      [...outputs].map(([path, buffer]) => ({ path, sha256: sha(buffer) }))
    );
    writeFileSync(join(temporaryDirectory, OUTPUT_LEDGER_NAME), outputLedger, {
      flag: 'wx',
      mode: 0o644,
    });
    const verified = verifyPreparedPdfiumCentralBundle({
      manifest,
      manifestSha256,
      outputDirectory: temporaryDirectory,
      allowFixtureManifest,
    });
    invariant(
      !existsSync(outputDirectory),
      `output appeared during preparation: ${outputDirectory}`
    );
    renameSync(temporaryDirectory, outputDirectory);
    temporaryDirectory = null;
    return verified;
  } finally {
    if (temporaryDirectory !== null) {
      rmSync(temporaryDirectory, { force: true, recursive: true });
    }
  }
}

function usage() {
  return [
    'Prepare exact-current unsigned Pdfium Maven Central evidence:',
    '  prepare-unsigned-pdfium-central-bundle.mjs \\',
    '    --maven-root /absolute/maven-root \\',
    '    --upstream-root /absolute/retained-upstream-root \\',
    '    --release-evidence-manifest /absolute/manifest.json \\',
    '    --legal-handoff /absolute/legal-review-handoff.json \\',
    '    --output /absolute/new-evidence-directory',
    '',
    'Verify an existing evidence directory:',
    '  prepare-unsigned-pdfium-central-bundle.mjs --verify-existing /absolute/evidence-directory',
  ].join('\n');
}

function parseArguments(argv) {
  if (argv.length === 1 && argv[0] === '--help') {
    return { help: true };
  }
  if (argv.length === 2 && argv[0] === '--verify-existing') {
    return { verifyExisting: argv[1] };
  }
  const required = new Set([
    '--maven-root',
    '--upstream-root',
    '--legal-handoff',
    '--output',
  ]);
  const evidenceFlags = new Set([
    '--release-evidence-manifest',
    '--manifest-h',
  ]);
  const allowed = new Set([...required, ...evidenceFlags]);
  invariant(
    argv.length === (required.size + 1) * 2,
    `invalid arguments\n${usage()}`
  );
  const result = {};
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index];
    invariant(allowed.has(flag), `unknown or misplaced argument: ${flag}`);
    invariant(!Object.hasOwn(result, flag), `duplicate argument: ${flag}`);
    result[flag] = argv[index + 1];
  }
  for (const flag of required) {
    invariant(
      Object.hasOwn(result, flag),
      `required argument is missing: ${flag}`
    );
  }
  invariant(
    [...evidenceFlags].filter((flag) => Object.hasOwn(result, flag)).length ===
      1,
    'exactly one release-evidence manifest argument is required'
  );
  return {
    legalHandoffPath: result['--legal-handoff'],
    manifestHPath:
      result['--release-evidence-manifest'] ?? result['--manifest-h'],
    mavenRoot: result['--maven-root'],
    outputDirectory: result['--output'],
    upstreamRoot: result['--upstream-root'],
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
  let result;
  if (options.verifyExisting) {
    assertAbsolute(options.verifyExisting, '--verify-existing');
    result = verifyPreparedPdfiumCentralBundle({
      manifest,
      manifestSha256,
      outputDirectory: options.verifyExisting,
    });
  } else {
    result = prepareUnsignedPdfiumCentralBundle({
      ...options,
      manifest,
      manifestSha256,
    });
  }
  process.stdout.write(
    `${canonicalJson({
      ...result,
      publicationAuthorized: false,
      signed: false,
      uploadPerformed: false,
    })}`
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
