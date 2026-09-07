#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  accessSync,
  constants,
  createReadStream,
  createWriteStream,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  closeSync,
  readSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import {
  basename,
  dirname,
  extname,
  join,
  resolve,
  delimiter as pathDelimiter,
} from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { createInflateRaw } from 'node:zlib';

const DEFAULT_ABIS = Object.freeze([
  'arm64-v8a',
  'armeabi-v7a',
  'x86',
  'x86_64',
]);
const ABI_MACHINES = Object.freeze({
  'arm64-v8a': 'EM_AARCH64',
  'armeabi-v7a': 'EM_ARM',
  'x86': 'EM_386',
  'x86_64': 'EM_X86_64',
});
const LIBRARIES = Object.freeze({
  bridge: 'libnitrofileviewer.so',
  engine: 'liblo-native-code.so',
  selectedStl: 'libc++_shared.so',
});
const LIBRARY_ROLES = Object.freeze(['selectedStl', 'bridge', 'engine']);
const SHA256_PATTERN = /^[a-f0-9]{64}$/u;
const NDK_RELEASE_PATTERN = /^r[0-9]+(?:[a-z][0-9]*|-[A-Za-z0-9._-]+)?$/u;
const NDK_COMPATIBILITY_PROFILES = Object.freeze([
  Object.freeze({
    identities: Object.freeze({
      bridge: Object.freeze({ buildNumber: '12297006', release: 'r27b' }),
      engine: Object.freeze({ buildNumber: '12297006', release: 'r27b' }),
      selectedStl: Object.freeze({
        buildNumber: '11883388',
        release: 'r27-beta1',
      }),
    }),
    name: 'android-ndk-r27b-official-composite',
  }),
]);
const MAXIMUM_CENTRAL_DIRECTORY_BYTES = 128 * 1024 * 1024;
const MAXIMUM_ARCHIVE_ENTRIES = 100000;
const MAXIMUM_TOOL_OUTPUT_BYTES = 64 * 1024 * 1024;
const TOOL_TIMEOUT_MILLISECONDS = 120000;
const MAXIMUM_REQUIRED_NATIVE_LIBRARY_BYTES = 512 * 1024 * 1024;
const STRICT_ENTRY_NAME_POLICY = 'strict-case-unicode-collisions';
const APK_RESOURCE_ENTRY_NAME_POLICY = 'apk-flat-ascii-resource-stem-case';
const APK_SHORT_RESOURCE_PATH =
  /^res\/([A-Za-z0-9_-]{2,3}(?:[1-9][0-9]*)?)(\.(?:9\.)?[A-Za-z0-9]+)$/u;
const SYSTEM_CXX_RUNTIME_SYMBOLS = new Map([
  ['__cxa_atexit', new Set(['LIBC'])],
  ['__cxa_finalize', new Set(['LIBC'])],
  ['__cxa_thread_atexit_impl', new Set(['LIBC'])],
]);

const CRC32_TABLE = new Uint32Array(256);
for (let index = 0; index < CRC32_TABLE.length; index += 1) {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) {
    value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  }
  CRC32_TABLE[index] = value >>> 0;
}

function invariant(condition, message) {
  if (!condition) throw new Error(message);
}

function readExactly(descriptor, buffer, position, label) {
  let offset = 0;
  while (offset < buffer.length) {
    const bytesRead = readSync(
      descriptor,
      buffer,
      offset,
      buffer.length - offset,
      position + offset
    );
    if (bytesRead === 0) {
      throw new Error(`Unexpected end of archive while reading ${label}`);
    }
    offset += bytesRead;
  }
}

function decodeEntryName(bytes, usesUtf8) {
  if (usesUtf8) {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  }
  if (bytes.every((value) => value < 0x80)) {
    return bytes.toString('ascii');
  }
  return bytes.toString('latin1');
}

function validateEntryName(bytes, name) {
  invariant(bytes.length > 0, 'ZIP archive contains an empty entry name');
  for (const value of bytes) {
    invariant(
      value >= 0x20 && value !== 0x7f,
      'ZIP archive contains a control character in an entry name'
    );
    invariant(value !== 0x5c, `ZIP archive contains a backslash path: ${name}`);
  }
  invariant(
    bytes[0] !== 0x2f,
    `ZIP archive contains an absolute path: ${name}`
  );
  invariant(
    !/^[A-Za-z]:/u.test(name),
    `ZIP archive contains a drive-qualified path: ${name}`
  );
  const segments = name.split('/');
  const isDirectory = name.endsWith('/');
  const inspectedSegments = isDirectory ? segments.slice(0, -1) : segments;
  invariant(
    inspectedSegments.length > 0 &&
      inspectedSegments.every(
        (segment) => segment !== '' && segment !== '.' && segment !== '..'
      ),
    `ZIP archive contains an unsafe path: ${name}`
  );
  if (isDirectory) {
    invariant(
      segments.at(-1) === '' && segments.at(-2) !== '',
      `ZIP archive contains an unsafe directory path: ${name}`
    );
  }
  return isDirectory;
}

function findEndOfCentralDirectory(tail) {
  for (let offset = tail.length - 22; offset >= 0; offset -= 1) {
    if (tail.readUInt32LE(offset) !== 0x06054b50) continue;
    const commentBytes = tail.readUInt16LE(offset + 20);
    if (offset + 22 + commentBytes === tail.length) return offset;
  }
  throw new Error('ZIP end-of-central-directory record is missing');
}

function validateLocalHeader(descriptor, entry, centralDirectoryOffset) {
  const fixed = Buffer.alloc(30);
  invariant(
    entry.localHeaderOffset + fixed.length <= centralDirectoryOffset,
    `ZIP local header is outside the payload region: ${entry.name}`
  );
  readExactly(
    descriptor,
    fixed,
    entry.localHeaderOffset,
    `local header for ${entry.name}`
  );
  invariant(
    fixed.readUInt32LE(0) === 0x04034b50,
    `ZIP local header signature is invalid: ${entry.name}`
  );
  const flags = fixed.readUInt16LE(6);
  const method = fixed.readUInt16LE(8);
  const nameBytes = fixed.readUInt16LE(26);
  const extraBytes = fixed.readUInt16LE(28);
  invariant(
    (flags & 0x0001) === 0,
    `ZIP local entry is encrypted: ${entry.name}`
  );
  invariant(
    (flags & 0x0800) === (entry.flags & 0x0800) &&
      method === entry.compressionMethod,
    `ZIP local and central headers disagree: ${entry.name}`
  );
  invariant(
    nameBytes === entry.nameBytes.length,
    `ZIP local entry name length disagrees with its central record: ${entry.name}`
  );
  const localName = Buffer.alloc(nameBytes);
  readExactly(
    descriptor,
    localName,
    entry.localHeaderOffset + fixed.length,
    `local entry name for ${entry.name}`
  );
  invariant(
    localName.equals(entry.nameBytes),
    `ZIP local entry name disagrees with its central record: ${entry.name}`
  );
  const dataOffset =
    entry.localHeaderOffset + fixed.length + nameBytes + extraBytes;
  invariant(
    dataOffset + entry.compressedBytes <= centralDirectoryOffset,
    `ZIP entry data overlaps the central directory: ${entry.name}`
  );
  return dataOffset;
}

function inspectEntryNameCollisions(entries, policy) {
  invariant(
    policy === STRICT_ENTRY_NAME_POLICY ||
      policy === APK_RESOURCE_ENTRY_NAME_POLICY,
    'Unknown ZIP entry-name collision policy'
  );
  const groups = new Map();
  for (const entry of entries) {
    const key = entry.name.normalize('NFC').toLocaleLowerCase('en-US');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  }
  const acceptedCollisionGroups = [];
  for (const [normalizedPath, group] of groups) {
    if (group.length < 2) continue;
    // This recognizes a bounded shortened-resource naming shape, not AAPT2
    // provenance. These entries are never extracted by the native verifier.
    // Validate the complete group: a third Unicode/metadata alias must not be
    // hidden by an otherwise acceptable ASCII pair.
    const matches = group.map((entry) =>
      entry.nameBytes.every((byte) => byte < 0x80) &&
      entry.regularFileEncoding !== null &&
      (entry.externalAttributes & 0xffff) === 0
        ? entry.name.match(APK_SHORT_RESOURCE_PATH)
        : null
    );
    invariant(
      policy === APK_RESOURCE_ENTRY_NAME_POLICY &&
        matches.every(
          (match) =>
            match !== null &&
            match[1].toLowerCase() === matches[0]?.[1].toLowerCase() &&
            match[2] === matches[0]?.[2]
        ),
      `ZIP archive contains a case/Unicode-normalized path collision: ${group.map((entry) => entry.name).join(', ')}`
    );
    acceptedCollisionGroups.push({
      normalizedPath,
      entries: group.map((entry) => entry.name).sort(),
    });
  }
  acceptedCollisionGroups.sort((left, right) =>
    left.normalizedPath < right.normalizedPath
      ? -1
      : left.normalizedPath > right.normalizedPath
        ? 1
        : 0
  );
  return {
    name: policy,
    acceptedCollisionGroups,
    ...(policy === APK_RESOURCE_ENTRY_NAME_POLICY
      ? {
          allowedShape: APK_SHORT_RESOURCE_PATH.source,
          designReference: {
            url: 'https://android.googlesource.com/platform/frameworks/base/+/e4e2fbe1e38c/tools/aapt2/optimize/ResourcePathShortener.cpp',
            revision: 'e4e2fbe1e38c',
            scope:
              'Design reference for the bounded naming policy only; it does not establish the producer or provenance of this artifact.',
          },
        }
      : {}),
    scope:
      'Only .apk artifacts interpreted as APK may accept flat ASCII res/ names differing solely in shortened-stem case with byte-identical extensions. This is an allowed naming shape, not proof of AAPT2 provenance or case-insensitive whole-archive extraction safety.',
    payloadIntegrityScope:
      'Only selected required native libraries are extracted and checked for CRC-32, uncompressed size, ELF, NDK identity, and C++ runtime symbols. Resource payloads are not extracted or verified.',
  };
}

// Public generic inspection remains strict; there is no caller/CLI policy
// override. Only the final-artifact verifier selects the private APK policy.
export function inspectZipCentralDirectory(archivePath) {
  return inspectZipCentralDirectoryWithPolicy(
    archivePath,
    STRICT_ENTRY_NAME_POLICY
  );
}

function inspectZipCentralDirectoryWithPolicy(archivePath, policy) {
  const absolutePath = resolve(archivePath);
  const metadata = lstatSync(absolutePath);
  invariant(
    metadata.isFile() && !metadata.isSymbolicLink(),
    'Final Android artifact must be a regular non-symlink file'
  );
  invariant(
    metadata.size >= 22,
    'Final Android artifact is too small to be ZIP'
  );
  const tailBytes = Math.min(metadata.size, 65557);
  const tail = Buffer.alloc(tailBytes);
  const descriptor = openSync(absolutePath, 'r');
  try {
    readExactly(
      descriptor,
      tail,
      metadata.size - tailBytes,
      'ZIP end-of-central-directory search window'
    );
    const relativeEocdOffset = findEndOfCentralDirectory(tail);
    const eocdOffset = metadata.size - tailBytes + relativeEocdOffset;
    const diskNumber = tail.readUInt16LE(relativeEocdOffset + 4);
    const centralDirectoryDisk = tail.readUInt16LE(relativeEocdOffset + 6);
    const entriesOnDisk = tail.readUInt16LE(relativeEocdOffset + 8);
    const entryCount = tail.readUInt16LE(relativeEocdOffset + 10);
    const centralDirectoryBytes = tail.readUInt32LE(relativeEocdOffset + 12);
    const centralDirectoryOffset = tail.readUInt32LE(relativeEocdOffset + 16);
    invariant(
      diskNumber === 0 &&
        centralDirectoryDisk === 0 &&
        entriesOnDisk === entryCount,
      'Multi-disk ZIP artifacts are unsupported'
    );
    invariant(
      entryCount !== 0xffff &&
        centralDirectoryBytes !== 0xffffffff &&
        centralDirectoryOffset !== 0xffffffff,
      'ZIP64 final artifacts are unsupported by this fail-closed verifier'
    );
    invariant(entryCount > 0, 'Final Android artifact has no ZIP entries');
    invariant(
      entryCount <= MAXIMUM_ARCHIVE_ENTRIES,
      `Final Android artifact exceeds ${MAXIMUM_ARCHIVE_ENTRIES} ZIP entries`
    );
    invariant(
      centralDirectoryBytes <= MAXIMUM_CENTRAL_DIRECTORY_BYTES,
      'ZIP central directory exceeds the verifier memory ceiling'
    );
    invariant(
      centralDirectoryOffset + centralDirectoryBytes === eocdOffset,
      'ZIP central-directory bounds are inconsistent'
    );
    const central = Buffer.alloc(centralDirectoryBytes);
    readExactly(
      descriptor,
      central,
      centralDirectoryOffset,
      'ZIP central directory'
    );
    const entries = [];
    const names = new Set();
    let offset = 0;
    while (offset < central.length) {
      invariant(
        offset + 46 <= central.length &&
          central.readUInt32LE(offset) === 0x02014b50,
        'ZIP central directory contains an invalid entry record'
      );
      const versionMadeBy = central.readUInt16LE(offset + 4);
      const flags = central.readUInt16LE(offset + 8);
      const compressionMethod = central.readUInt16LE(offset + 10);
      const crc32 = central.readUInt32LE(offset + 16);
      const compressedBytes = central.readUInt32LE(offset + 20);
      const uncompressedBytes = central.readUInt32LE(offset + 24);
      const nameLength = central.readUInt16LE(offset + 28);
      const extraLength = central.readUInt16LE(offset + 30);
      const commentLength = central.readUInt16LE(offset + 32);
      const entryDisk = central.readUInt16LE(offset + 34);
      const externalAttributes = central.readUInt32LE(offset + 38);
      const localHeaderOffset = central.readUInt32LE(offset + 42);
      const recordBytes = 46 + nameLength + extraLength + commentLength;
      invariant(
        offset + recordBytes <= central.length,
        'ZIP central directory entry extends beyond its declared bounds'
      );
      invariant(
        compressedBytes !== 0xffffffff &&
          uncompressedBytes !== 0xffffffff &&
          localHeaderOffset !== 0xffffffff &&
          entryDisk !== 0xffff,
        'ZIP64 entry metadata is unsupported by this fail-closed verifier'
      );
      invariant(entryDisk === 0, 'Multi-disk ZIP entries are unsupported');
      invariant(
        (flags & 0x0001) === 0,
        'ZIP archive contains an encrypted entry'
      );
      const nameBytes = Buffer.from(
        central.subarray(offset + 46, offset + 46 + nameLength)
      );
      const name = decodeEntryName(nameBytes, (flags & 0x0800) !== 0);
      const isDirectory = validateEntryName(nameBytes, name);
      const nameIdentity = nameBytes.toString('hex');
      invariant(!names.has(nameIdentity), `ZIP archive repeats entry: ${name}`);
      names.add(nameIdentity);
      const madeBySystem = versionMadeBy >>> 8;
      const unixMode = madeBySystem === 3 ? externalAttributes >>> 16 : null;
      invariant(
        unixMode === null || (unixMode & 0o170000) !== 0o120000,
        `ZIP archive contains a symlink: ${name}`
      );
      // AGP 9 emits unsigned bundle entries as FAT-origin files with no
      // external attributes. Keep that exception exact: any attribute bit or
      // directory path remains ineligible as a critical native regular file.
      const regularFileEncoding =
        !isDirectory &&
        ((madeBySystem === 3 && (unixMode & 0o170000) === 0o100000) ||
          (madeBySystem === 0 && externalAttributes === 0))
          ? madeBySystem === 3
            ? 'unix-mode'
            : 'fat-no-attributes'
          : null;
      entries.push({
        compressedBytes,
        compressionMethod,
        crc32,
        dataOffset: null,
        externalAttributes,
        flags,
        isDirectory,
        localHeaderOffset,
        madeBySystem,
        name,
        nameBytes,
        regularFileEncoding,
        uncompressedBytes,
        unixMode,
      });
      offset += recordBytes;
    }
    invariant(
      entries.length === entryCount && offset === central.length,
      'ZIP central-directory entry count is inconsistent'
    );
    const entryNamePolicy = inspectEntryNameCollisions(entries, policy);
    for (const entry of entries) {
      entry.dataOffset = validateLocalHeader(
        descriptor,
        entry,
        centralDirectoryOffset
      );
    }
    const payloadRanges = entries
      .map((entry) => ({
        end: entry.dataOffset + entry.compressedBytes,
        name: entry.name,
        start: entry.localHeaderOffset,
      }))
      .sort((left, right) => left.start - right.start);
    for (let index = 1; index < payloadRanges.length; index += 1) {
      invariant(
        payloadRanges[index].start >= payloadRanges[index - 1].end,
        `ZIP local entries overlap: ${payloadRanges[index - 1].name} and ${payloadRanges[index].name}`
      );
    }
    return {
      archiveBytes: metadata.size,
      archivePath: absolutePath,
      centralDirectoryBytes,
      entries,
      entryCount,
      entryNamePolicy,
    };
  } finally {
    closeSync(descriptor);
  }
}

export function updateCrc32(crc, bytes) {
  let value = crc >>> 0;
  for (const byte of bytes) {
    value = CRC32_TABLE[(value ^ byte) & 0xff] ^ (value >>> 8);
  }
  return value >>> 0;
}

class IntegrityTransform extends Transform {
  constructor() {
    super();
    this.bytes = 0;
    this.crc32 = 0xffffffff;
    this.sha256 = createHash('sha256');
  }

  _transform(chunk, _encoding, callback) {
    this.bytes += chunk.length;
    this.crc32 = updateCrc32(this.crc32, chunk);
    this.sha256.update(chunk);
    callback(null, chunk);
  }

  result() {
    return {
      bytes: this.bytes,
      crc32: (this.crc32 ^ 0xffffffff) >>> 0,
      sha256: this.sha256.digest('hex'),
    };
  }
}

async function sha256File(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

async function extractEntry(archivePath, entry, destination) {
  invariant(
    entry.compressionMethod === 0 || entry.compressionMethod === 8,
    `ZIP entry uses unsupported compression method ${entry.compressionMethod}: ${entry.name}`
  );
  invariant(
    entry.compressedBytes > 0,
    `Required native library is empty: ${entry.name}`
  );
  invariant(
    entry.uncompressedBytes <= MAXIMUM_REQUIRED_NATIVE_LIBRARY_BYTES,
    `Required native library exceeds the ${MAXIMUM_REQUIRED_NATIVE_LIBRARY_BYTES}-byte expansion ceiling: ${entry.name}`
  );
  const integrity = new IntegrityTransform();
  const source = createReadStream(archivePath, {
    end: entry.dataOffset + entry.compressedBytes - 1,
    start: entry.dataOffset,
  });
  const destinationStream = createWriteStream(destination, {
    flags: 'wx',
    mode: 0o600,
  });
  if (entry.compressionMethod === 8) {
    await pipeline(source, createInflateRaw(), integrity, destinationStream);
  } else {
    await pipeline(source, integrity, destinationStream);
  }
  const result = integrity.result();
  invariant(
    result.bytes === entry.uncompressedBytes,
    `ZIP entry size mismatch after extraction: ${entry.name}`
  );
  invariant(
    result.crc32 === entry.crc32,
    `ZIP entry CRC-32 mismatch after extraction: ${entry.name}`
  );
  return result;
}

function isExecutable(path) {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function executableOnPath(name) {
  for (const directory of (process.env.PATH || '').split(pathDelimiter)) {
    if (directory === '') continue;
    const candidate = join(directory, name);
    if (isExecutable(candidate)) return resolve(candidate);
  }
  return null;
}

function childDirectories(path) {
  try {
    return readdirSync(path, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => join(path, entry.name));
  } catch {
    return [];
  }
}

function androidNdkBinDirectories() {
  const roots = new Set();
  for (const variable of ['ANDROID_NDK_HOME', 'ANDROID_NDK_ROOT']) {
    if (process.env[variable]) roots.add(resolve(process.env[variable]));
  }
  for (const variable of ['ANDROID_HOME', 'ANDROID_SDK_ROOT']) {
    if (!process.env[variable]) continue;
    for (const ndk of childDirectories(join(process.env[variable], 'ndk'))) {
      roots.add(resolve(ndk));
    }
  }
  const sortedRoots = [...roots].sort((left, right) =>
    right.localeCompare(left, 'en', { numeric: true })
  );
  const bins = [];
  for (const root of sortedRoots) {
    const prebuilts = childDirectories(
      join(root, 'toolchains', 'llvm', 'prebuilt')
    ).sort((left, right) => right.localeCompare(left, 'en'));
    for (const prebuilt of prebuilts) bins.push(join(prebuilt, 'bin'));
  }
  return bins;
}

function validateExplicitTool(path, label) {
  const absolute = resolve(path);
  invariant(isExecutable(absolute), `${label} is not executable: ${path}`);
  return absolute;
}

function resolveLlvmTools(options) {
  const explicitReadobj = options.llvmReadobj || process.env.LLVM_READOBJ;
  const explicitNm = options.llvmNm || process.env.LLVM_NM;
  invariant(
    Boolean(explicitReadobj) === Boolean(explicitNm),
    'LLVM_READOBJ/--llvm-readobj and LLVM_NM/--llvm-nm must be supplied together'
  );
  if (explicitReadobj && explicitNm) {
    return {
      nm: validateExplicitTool(explicitNm, 'llvm-nm'),
      readobj: validateExplicitTool(explicitReadobj, 'llvm-readobj'),
    };
  }
  for (const bin of androidNdkBinDirectories()) {
    const readobj = join(bin, 'llvm-readobj');
    const nm = join(bin, 'llvm-nm');
    if (isExecutable(readobj) && isExecutable(nm)) return { nm, readobj };
  }
  const readobj = executableOnPath('llvm-readobj');
  const nm = executableOnPath('llvm-nm');
  invariant(
    readobj && nm,
    'llvm-readobj and llvm-nm were not found; configure an Android NDK or pass both tool paths'
  );
  return { nm, readobj };
}

function runTool(command, arguments_, label) {
  const result = spawnSync(command, arguments_, {
    encoding: 'utf8',
    env: { ...process.env, LANG: 'C', LC_ALL: 'C' },
    maxBuffer: MAXIMUM_TOOL_OUTPUT_BYTES,
    timeout: TOOL_TIMEOUT_MILLISECONDS,
  });
  if (result.error) {
    throw new Error(`${label} failed to start: ${result.error.message}`);
  }
  invariant(
    result.signal === null && result.status === 0,
    `${label} failed${result.signal ? ` with signal ${result.signal}` : ` with status ${String(result.status)}`}: ${(result.stderr || '').trim()}`
  );
  invariant(
    (result.stderr || '').trim() === '',
    `${label} wrote unexpected diagnostics: ${result.stderr.trim()}`
  );
  return result.stdout;
}

function llvmVersion(tool, label) {
  const output = runTool(tool, ['--version'], `${label} --version`);
  const match = output.match(/LLVM version[\t ]+([^\s(]+)/u);
  invariant(match, `${label} did not report a recognizable LLVM version`);
  return match[1];
}

function extractAndroidIdentDescription(output) {
  const noteIndex = output.indexOf('Name: .note.android.ident');
  invariant(noteIndex !== -1, 'ELF is missing .note.android.ident');
  invariant(
    output.indexOf('Name: .note.android.ident', noteIndex + 1) === -1,
    'ELF contains multiple .note.android.ident sections'
  );
  const noteOutput = output.slice(noteIndex);
  const description = noteOutput.match(
    /Description data \(\r?\n([\s\S]*?)\r?\n\s*\)/u
  );
  invariant(description, 'ELF Android identity note has no description data');
  const chunks = [];
  for (const line of description[1].split(/\r?\n/u)) {
    const match = line.match(
      /^\s*[0-9A-Fa-f]+:\s+((?:[0-9A-Fa-f]{8}[\t ]+){1,4})\|/u
    );
    if (!match) continue;
    chunks.push(Buffer.from(match[1].replace(/\s/gu, ''), 'hex'));
  }
  const bytes = Buffer.concat(chunks);
  invariant(bytes.length >= 132, 'ELF Android identity note is truncated');
  return bytes.subarray(0, 132);
}

function nulTerminatedAscii(bytes, label) {
  const nul = bytes.indexOf(0);
  const value = bytes.subarray(0, nul === -1 ? bytes.length : nul);
  invariant(
    value.length > 0 && value.every((byte) => byte >= 0x20 && byte < 0x7f),
    `ELF Android ${label} is not printable ASCII`
  );
  return value.toString('ascii');
}

export function parseLlvmReadobj(output) {
  invariant(
    typeof output === 'string' && output !== '',
    'llvm-readobj output is empty'
  );
  const format = output.match(/^Format:[\t ]+(.+)$/mu)?.[1]?.trim();
  const machine = output.match(/^\s*Machine:[\t ]+([A-Z0-9_]+)/mu)?.[1];
  const loadName = output.match(/^LoadName:[\t ]+(.+)$/mu)?.[1]?.trim();
  const sonameMatches = [
    ...output.matchAll(/\bSONAME\s+Library soname: \[([^\]]+)\]/gu),
  ].map((match) => match[1]);
  const needed = [
    ...output.matchAll(/\bNEEDED\s+Shared library: \[([^\]]+)\]/gu),
  ].map((match) => match[1]);
  const buildIds = [...output.matchAll(/Build ID:[\t ]+([a-f0-9]+)$/gmu)].map(
    (match) => match[1]
  );
  invariant(format, 'ELF format is missing from llvm-readobj output');
  invariant(machine, 'ELF machine is missing from llvm-readobj output');
  invariant(loadName, 'ELF load name is missing from llvm-readobj output');
  invariant(
    /Type:[\t ]+SharedObject\b/u.test(output),
    'Native runtime entry is not an ELF shared object'
  );
  invariant(sonameMatches.length === 1, 'ELF must declare exactly one SONAME');
  invariant(buildIds.length === 1, 'ELF must declare exactly one GNU build ID');
  invariant(
    new Set(needed).size === needed.length,
    'ELF repeats a dynamic NEEDED dependency'
  );
  const ident = extractAndroidIdentDescription(output);
  const ndkRelease = nulTerminatedAscii(ident.subarray(4, 68), 'NDK release');
  const ndkBuildNumber = nulTerminatedAscii(
    ident.subarray(68, 132),
    'NDK build number'
  );
  invariant(
    NDK_RELEASE_PATTERN.test(ndkRelease),
    `ELF Android NDK release is malformed: ${ndkRelease}`
  );
  invariant(
    /^\d+$/u.test(ndkBuildNumber),
    'ELF Android NDK build number is malformed'
  );
  return {
    buildId: buildIds[0],
    format,
    loadName,
    machine,
    ndkBuildNumber,
    ndkPlatformApi: ident.readUInt32LE(0),
    ndkRelease,
    needed,
    soname: sonameMatches[0],
  };
}

export function normalizeDynamicSymbol(symbol) {
  return symbol.replace(/@{1,2}[^@]+$/u, '');
}

export function parseDynamicSymbolIdentity(symbol) {
  const match = symbol.match(/^(.*?)(@@?)([^@]+)$/u);
  if (!match) {
    return {
      baseName: symbol,
      defaultVersion: false,
      displayName: symbol,
      version: null,
    };
  }
  invariant(
    match[1] !== '',
    `Dynamic symbol has an empty base name: ${symbol}`
  );
  return {
    baseName: match[1],
    defaultVersion: match[2] === '@@',
    displayName: symbol,
    version: match[3],
  };
}

export function parseLlvmNm(output) {
  invariant(typeof output === 'string', 'llvm-nm output must be text');
  const symbols = [];
  for (const line of output.split(/\r?\n/u)) {
    if (line.trim() === '') continue;
    const fields = line.trim().split(/\s+/u);
    invariant(fields.length >= 2, `Unrecognized llvm-nm output line: ${line}`);
    invariant(
      /^[A-Za-z?]$/u.test(fields[1]),
      `Unrecognized llvm-nm symbol type: ${line}`
    );
    symbols.push({ ...parseDynamicSymbolIdentity(fields[0]), type: fields[1] });
  }
  return symbols;
}

export function isCxxRuntimeSymbol(symbol) {
  return (
    /^_Z(?:N[K]?St|St)/u.test(symbol) ||
    /^_Z(?:TV|TI|TS|TT|TC|GV)N?St/u.test(symbol) ||
    /^_ZT[hv].*_NSt/u.test(symbol) ||
    /^_Z(?:N|TVN|TIN|TSN|TTN|TCN|GVN)10__cxxabiv1/u.test(symbol) ||
    /^_Z(?:n[aw]|d[al])/u.test(symbol) ||
    /^__(?:cxa|gxx)_/u.test(symbol) ||
    /^_Unwind_/u.test(symbol) ||
    symbol === '__dynamic_cast' ||
    symbol === '__emutls_get_address'
  );
}

function symbolSetDigest(symbols) {
  const ordered = [...new Set(symbols)].sort();
  const bytes = ordered.length === 0 ? '' : `${ordered.join('\n')}\n`;
  return createHash('sha256').update(bytes).digest('hex');
}

function definitionMatchesRequirement(definition, requirement) {
  if (definition.baseName !== requirement.baseName) return false;
  if (requirement.version !== null) {
    return definition.version === requirement.version;
  }
  return definition.version === null || definition.defaultVersion;
}

function systemMatchesRequirement(requirement) {
  const versions = SYSTEM_CXX_RUNTIME_SYMBOLS.get(requirement.baseName);
  return versions?.has(requirement.version) === true;
}

function cxxRuntimeRequirements(undefinedSymbols, selectedStlDefinitions) {
  const strongUndefined = new Map();
  for (const symbol of undefinedSymbols) {
    if (symbol.type === 'U') strongUndefined.set(symbol.displayName, symbol);
  }
  const requirements = [...strongUndefined.values()]
    .filter(
      (symbol) =>
        selectedStlDefinitions.some((definition) =>
          definitionMatchesRequirement(definition, symbol)
        ) || isCxxRuntimeSymbol(symbol.baseName)
    )
    .sort((left, right) => left.displayName.localeCompare(right.displayName));
  const selectedStlSatisfied = requirements.filter((requirement) =>
    selectedStlDefinitions.some((definition) =>
      definitionMatchesRequirement(definition, requirement)
    )
  );
  const systemSatisfied = requirements.filter(
    (requirement) =>
      !selectedStlDefinitions.some((definition) =>
        definitionMatchesRequirement(definition, requirement)
      ) && systemMatchesRequirement(requirement)
  );
  const missingSymbols = requirements.filter(
    (requirement) =>
      !selectedStlDefinitions.some((definition) =>
        definitionMatchesRequirement(definition, requirement)
      ) && !systemMatchesRequirement(requirement)
  );
  const requirementNames = requirements.map((symbol) => symbol.displayName);
  return {
    missingCount: missingSymbols.length,
    missingSymbols: missingSymbols.map((symbol) => symbol.displayName),
    requirementCount: requirements.length,
    requirementSetSha256: symbolSetDigest(requirementNames),
    selectedStlSatisfiedCount: selectedStlSatisfied.length,
    systemSatisfiedCount: systemSatisfied.length,
  };
}

function artifactKind(path, explicitKind) {
  if (explicitKind !== undefined) {
    invariant(
      explicitKind === 'apk' || explicitKind === 'aab',
      '--artifact-kind must be apk or aab'
    );
    return explicitKind;
  }
  const extension = extname(path).toLowerCase();
  invariant(
    extension === '.apk' || extension === '.aab',
    'Final artifact must end in .apk or .aab, or use --artifact-kind'
  );
  return extension.slice(1);
}

function nativeEntry(entryName, kind) {
  if (kind === 'apk') {
    const match = entryName.match(/^lib\/([^/]+)\/([^/]+\.so)$/u);
    return match ? { abi: match[1], library: match[2], module: null } : null;
  }
  const match = entryName.match(
    /^([A-Za-z0-9_.-]+)\/lib\/([^/]+)\/([^/]+\.so)$/u
  );
  return match ? { abi: match[2], library: match[3], module: match[1] } : null;
}

function expectedAbis(value) {
  const values = value === undefined ? [...DEFAULT_ABIS] : value.split(',');
  invariant(values.length > 0, '--expected-abis cannot be empty');
  invariant(
    values.every((abi) => Object.hasOwn(ABI_MACHINES, abi)),
    `--expected-abis supports only: ${DEFAULT_ABIS.join(',')}`
  );
  invariant(
    new Set(values).size === values.length,
    '--expected-abis repeats an ABI'
  );
  return values;
}

function collectRequiredEntries(entries, kind, abis) {
  const expected = new Set(abis);
  const collected = Object.fromEntries(
    abis.map((abi) => [
      abi,
      Object.fromEntries(LIBRARY_ROLES.map((role) => [role, []])),
    ])
  );
  const roleByName = new Map(
    LIBRARY_ROLES.map((role) => [LIBRARIES[role], role])
  );
  for (const entry of entries) {
    if (entry.isDirectory) continue;
    const native = nativeEntry(entry.name, kind);
    if (!native || !roleByName.has(native.library)) continue;
    invariant(
      kind !== 'aab' || native.module === 'base',
      `Final AAB places critical native library ${native.library} in unsupported module ${native.module}`
    );
    invariant(
      entry.regularFileEncoding !== null,
      `Critical native entry is not an accepted regular file: ${entry.name}`
    );
    invariant(
      expected.has(native.abi),
      `Final artifact contains ${native.library} for unexpected ABI ${native.abi}`
    );
    collected[native.abi][roleByName.get(native.library)].push(entry);
  }
  for (const abi of abis) {
    for (const role of LIBRARY_ROLES) {
      const matches = collected[abi][role];
      invariant(
        matches.length === 1,
        `Final artifact requires exactly one ${LIBRARIES[role]} for ${abi}; found ${matches.length}`
      );
    }
  }
  return collected;
}

function verifyElfIdentity(elf, role, abi) {
  const expectedName = LIBRARIES[role];
  invariant(
    elf.machine === ABI_MACHINES[abi],
    `${expectedName} machine mismatch for ${abi}: ${elf.machine}`
  );
  invariant(
    elf.loadName === expectedName && elf.soname === expectedName,
    `${expectedName} has an unexpected load name or SONAME for ${abi}`
  );
  const stlNeededCount = elf.needed.filter(
    (dependency) => dependency === LIBRARIES.selectedStl
  ).length;
  if (role === 'selectedStl') {
    invariant(
      stlNeededCount === 0,
      `${expectedName} unexpectedly depends on itself`
    );
  } else {
    invariant(
      stlNeededCount === 1,
      `${expectedName} must depend exactly once on ${LIBRARIES.selectedStl} for ${abi}`
    );
  }
}

function compactElfIdentity(elf) {
  return {
    buildId: elf.buildId,
    format: elf.format,
    machine: elf.machine,
    ndkBuildNumber: elf.ndkBuildNumber,
    ndkPlatformApi: elf.ndkPlatformApi,
    ndkRelease: elf.ndkRelease,
    needed: [...elf.needed].sort(),
    soname: elf.soname,
  };
}

function matchedNdkCompatibilityProfile(identities) {
  return (
    NDK_COMPATIBILITY_PROFILES.find((profile) =>
      LIBRARY_ROLES.every(
        (role) =>
          identities[role].release === profile.identities[role].release &&
          identities[role].buildNumber === profile.identities[role].buildNumber
      )
    ) || null
  );
}

function verifyNdkPolicy(abiResults, abis, options) {
  const identities = {};
  for (const role of LIBRARY_ROLES) {
    const observed = abis.map((abi) => {
      const library = abiResults[abi].libraries[role];
      return {
        buildNumber: library.elf.ndkBuildNumber,
        release: library.elf.ndkRelease,
      };
    });
    const keys = new Set(
      observed.map((identity) => `${identity.release}:${identity.buildNumber}`)
    );
    invariant(
      keys.size === 1,
      `${LIBRARIES[role]} was built by inconsistent NDK identities across ABIs`
    );
    identities[role] = observed[0];
  }
  const expected = {
    bridge: options.expectedBridgeNdk || null,
    engine: options.expectedEngineNdk || null,
    selectedStl: options.expectedStlNdk || null,
  };
  for (const role of LIBRARY_ROLES) {
    if (expected[role] === null) continue;
    invariant(
      NDK_RELEASE_PATTERN.test(expected[role]),
      `Expected ${role} NDK release is malformed: ${expected[role]}`
    );
    invariant(
      identities[role].release === expected[role],
      `${LIBRARIES[role]} NDK release mismatch: expected ${expected[role]}, found ${identities[role].release}`
    );
  }
  const identityKeys = new Set(
    LIBRARY_ROLES.map(
      (role) => `${identities[role].release}:${identities[role].buildNumber}`
    )
  );
  const exactNdkIdentityMatch = identityKeys.size === 1;
  const matchedProfile = exactNdkIdentityMatch
    ? null
    : matchedNdkCompatibilityProfile(identities);
  return {
    exactNdkIdentityMatch,
    expectedNdkReleases: expected,
    identities,
    matchedNdkCompatibilityProfile: matchedProfile?.name || null,
    mixedNdkIdentities: !exactNdkIdentityMatch && matchedProfile === null,
  };
}

function createReport({
  abiResults,
  abis,
  archive,
  artifactSha256,
  kind,
  ndkPolicy,
  nmVersion,
  readobjVersion,
}) {
  const failed = ndkPolicy.mixedNdkIdentities;
  return {
    schemaVersion: 1,
    status: failed ? 'failed' : 'passed',
    ...(failed
      ? {
          failure: {
            code: 'NDK_IDENTITY_MISMATCH',
            message:
              'Final artifact mixes selected-STL, bridge, or engine NDK identities.',
          },
        }
      : {}),
    conclusion: failed
      ? 'The inspected artifact is not a strict C++ runtime compatibility pass. Its exact per-ABI archive, ELF, and symbol evidence is retained below, but the mixed NDK identities remain a release blocker.'
      : 'The inspected final artifact has one selected shared STL per ABI and no unresolved strong C++ runtime requirements in the package bridge or LibreOffice engine. This does not claim universal compatibility for uninspected consumer NDK/STL combinations.',
    artifact: {
      bytes: archive.archiveBytes,
      entryCount: archive.entryCount,
      kind,
      name: basename(archive.archivePath),
      sha256: artifactSha256,
    },
    expectedAbis: abis,
    policy: {
      ...ndkPolicy,
      archiveEntryNames: archive.entryNamePolicy,
      exactlyOneSelectedStlPerAbi: true,
      noUnresolvedStrongCxxRuntimeRequirements: true,
      requiredLibraries: { ...LIBRARIES },
    },
    toolchain: {
      llvmNmVersion: nmVersion,
      llvmReadobjVersion: readobjVersion,
    },
    abis: abiResults,
  };
}

export async function verifyFinalCxxRuntimeCompatibility(options) {
  invariant(options && options.artifact, 'A final APK or AAB path is required');
  const kind = artifactKind(options.artifact, options.artifactKind);
  const archive = inspectZipCentralDirectoryWithPolicy(
    options.artifact,
    kind === 'apk' && extname(options.artifact).toLowerCase() === '.apk'
      ? APK_RESOURCE_ENTRY_NAME_POLICY
      : STRICT_ENTRY_NAME_POLICY
  );
  const abis = expectedAbis(options.expectedAbis);
  const actualSha256 = await sha256File(archive.archivePath);
  if (options.expectedSha256 !== undefined) {
    invariant(
      SHA256_PATTERN.test(options.expectedSha256),
      '--expected-sha256 must be 64 lowercase hexadecimal characters'
    );
    invariant(
      actualSha256 === options.expectedSha256,
      `Final artifact SHA-256 mismatch: expected ${options.expectedSha256}, found ${actualSha256}`
    );
  }
  const requiredEntries = collectRequiredEntries(archive.entries, kind, abis);
  const tools = resolveLlvmTools(options);
  const readobjVersion = llvmVersion(tools.readobj, 'llvm-readobj');
  const nmVersion = llvmVersion(tools.nm, 'llvm-nm');
  invariant(
    readobjVersion === nmVersion,
    `LLVM tool versions disagree: llvm-readobj ${readobjVersion}, llvm-nm ${nmVersion}`
  );
  const configuredTempRoot = realpathSync(
    resolve(options.tempRoot || process.env.TMPDIR || tmpdir())
  );
  invariant(
    lstatSync(configuredTempRoot).isDirectory(),
    'Temporary root must be an existing directory'
  );
  const temporaryRoot = mkdtempSync(
    join(configuredTempRoot, 'nitro-final-cxx-runtime-')
  );
  const abiResults = {};
  try {
    for (const abi of abis) {
      const abiRoot = join(temporaryRoot, abi);
      // mkdtemp gives this verifier a private root; nested paths are fixed ABI
      // names and are created by extracting each file to an exclusive path.
      const extracted = {};
      mkdirSync(abiRoot, { mode: 0o700 });
      for (const role of LIBRARY_ROLES) {
        const entry = requiredEntries[abi][role][0];
        const destination = join(abiRoot, LIBRARIES[role]);
        const integrity = await extractEntry(
          archive.archivePath,
          entry,
          destination
        );
        const readobjOutput = runTool(
          tools.readobj,
          ['--file-headers', '--dynamic-table', '--notes', destination],
          `llvm-readobj ${LIBRARIES[role]} ${abi}`
        );
        const elf = parseLlvmReadobj(readobjOutput);
        verifyElfIdentity(elf, role, abi);
        extracted[role] = {
          elf,
          entry: entry.name,
          integrity,
          path: destination,
        };
      }
      const selectedDefinitions = parseLlvmNm(
        runTool(
          tools.nm,
          [
            '--dynamic',
            '--defined-only',
            '--format=posix',
            extracted.selectedStl.path,
          ],
          `llvm-nm definitions ${LIBRARIES.selectedStl} ${abi}`
        )
      );
      invariant(
        selectedDefinitions.length > 0,
        `${LIBRARIES.selectedStl} has no exported dynamic definitions for ${abi}`
      );
      const selectedDefinitionIdentities = new Map();
      for (const symbol of selectedDefinitions) {
        selectedDefinitionIdentities.set(symbol.displayName, symbol);
      }
      const selectedDefinitionList = [...selectedDefinitionIdentities.values()];
      const libraries = {};
      for (const role of LIBRARY_ROLES) {
        const item = extracted[role];
        const result = {
          bytes: item.integrity.bytes,
          elf: compactElfIdentity(item.elf),
          entry: item.entry,
          sha256: item.integrity.sha256,
        };
        if (role === 'selectedStl') {
          result.exportedDynamicDefinitionCount =
            selectedDefinitionIdentities.size;
          result.exportedDynamicDefinitionSetSha256 = symbolSetDigest(
            selectedDefinitionIdentities.keys()
          );
        } else {
          const undefinedSymbols = parseLlvmNm(
            runTool(
              tools.nm,
              ['--dynamic', '--undefined-only', '--format=posix', item.path],
              `llvm-nm undefined ${LIBRARIES[role]} ${abi}`
            )
          );
          result.cxxRuntimeRequirements = cxxRuntimeRequirements(
            undefinedSymbols,
            selectedDefinitionList
          );
          invariant(
            result.cxxRuntimeRequirements.missingCount === 0,
            `${LIBRARIES[role]} has C++ runtime requirements absent from the selected STL for ${abi}: ${result.cxxRuntimeRequirements.missingSymbols.join(', ')}`
          );
          if (role === 'bridge') {
            invariant(
              result.cxxRuntimeRequirements.selectedStlSatisfiedCount > 0,
              `${LIBRARIES.bridge} exposes no auditable dependency on the selected STL for ${abi}`
            );
          }
        }
        libraries[role] = result;
      }
      abiResults[abi] = { libraries };
      rmSync(abiRoot, { force: true, recursive: true });
    }
  } finally {
    rmSync(temporaryRoot, { force: true, recursive: true });
  }
  const ndkPolicy = verifyNdkPolicy(abiResults, abis, options);
  const report = createReport({
    abiResults,
    abis,
    archive,
    artifactSha256: actualSha256,
    kind,
    ndkPolicy,
    nmVersion,
    readobjVersion,
  });
  if (report.status === 'failed') {
    const error = new Error(
      'NDK_IDENTITY_MISMATCH: final artifact mixes selected-STL, bridge, or engine NDK identities'
    );
    error.report = report;
    throw error;
  }
  return report;
}

function usage() {
  return `usage: node scripts/android/verify-final-cxx-runtime-compatibility.mjs [options]

Options:
  --artifact <absolute-or-relative.apk|aab>
  --artifact-kind <apk|aab>
  --expected-abis <comma-separated ABIs>       default: ${DEFAULT_ABIS.join(',')}
  --expected-sha256 <lowercase SHA-256>
  --expected-stl-ndk <release>                 example: r27-beta1
  --expected-bridge-ndk <release>              example: r28c
  --expected-engine-ndk <release>              example: r29
  --llvm-readobj <absolute executable>
  --llvm-nm <absolute executable>
  --temp-root <existing directory>
  --output <new JSON path|->                    default: stdout
  --help
`;
}

export function parseArguments(arguments_) {
  const options = {};
  const valueOptions = new Map([
    ['--artifact', 'artifact'],
    ['--artifact-kind', 'artifactKind'],
    ['--expected-abis', 'expectedAbis'],
    ['--expected-sha256', 'expectedSha256'],
    ['--expected-stl-ndk', 'expectedStlNdk'],
    ['--expected-bridge-ndk', 'expectedBridgeNdk'],
    ['--expected-engine-ndk', 'expectedEngineNdk'],
    ['--llvm-readobj', 'llvmReadobj'],
    ['--llvm-nm', 'llvmNm'],
    ['--temp-root', 'tempRoot'],
    ['--output', 'output'],
  ]);
  for (let index = 0; index < arguments_.length; index += 1) {
    const argument = arguments_[index];
    if (argument === '--help') {
      options.help = true;
      continue;
    }
    invariant(valueOptions.has(argument), `Unknown argument: ${argument}`);
    const key = valueOptions.get(argument);
    invariant(options[key] === undefined, `${argument} was repeated`);
    index += 1;
    invariant(index < arguments_.length, `${argument} requires a value`);
    options[key] = arguments_[index];
  }
  if (!options.help && options.artifact === undefined) {
    options.artifact =
      'example/android/app/build/outputs/bundle/release/app-release.aab';
  }
  return options;
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(usage());
    return;
  }
  let report;
  try {
    report = await verifyFinalCxxRuntimeCompatibility(options);
  } catch (error) {
    if (
      error.report &&
      options.output !== undefined &&
      options.output !== '-'
    ) {
      writeReport(options.output, error.report);
    }
    throw error;
  }
  const serialized = `${JSON.stringify(report, null, 2)}\n`;
  if (options.output === undefined || options.output === '-') {
    process.stdout.write(serialized);
    return;
  }
  writeReport(options.output, report);
  process.stdout.write(
    `Verified final ${report.artifact.kind.toUpperCase()} C++ runtime compatibility: ${report.artifact.sha256}\n`
  );
}

function writeReport(outputPath, report) {
  const output = resolve(outputPath);
  invariant(
    statSync(dirname(output)).isDirectory(),
    'Output parent must be an existing directory'
  );
  writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`, {
    flag: 'wx',
    mode: 0o600,
  });
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : null;
if (invokedPath === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
