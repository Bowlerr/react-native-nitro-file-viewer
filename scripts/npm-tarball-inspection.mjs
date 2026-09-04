import { Buffer } from 'node:buffer';
import { isAbsolute } from 'node:path';
import { gunzipSync } from 'node:zlib';

import { validatePackageManifest } from './verify-package-boundary.mjs';

const MAXIMUM_MANIFEST_BYTES = 1024 * 1024;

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

function readTarString(buffer, offset, length) {
  const end = buffer.indexOf(0, offset);
  const boundary = offset + length;
  return buffer
    .subarray(offset, end === -1 || end > boundary ? boundary : end)
    .toString('utf8');
}

function readTarOctal(buffer, offset, length, label) {
  const value = readTarString(buffer, offset, length).trim();
  if (value === '') return 0;
  if (!/^[0-7]+$/u.test(value)) {
    throw new Error(`${label} is not a canonical octal value`);
  }
  const parsed = Number.parseInt(value, 8);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new Error(`${label} exceeds the safe integer range`);
  }
  return parsed;
}

function isZeroBlock(buffer, offset) {
  for (let index = offset; index < offset + 512; index += 1) {
    if (buffer[index] !== 0) return false;
  }
  return true;
}

export function inspectNpmTarball(compressedBytes, maximumUnpackedBytes) {
  if (!Buffer.isBuffer(compressedBytes)) {
    throw new Error('tarball input must be a Buffer');
  }
  if (
    !Number.isSafeInteger(maximumUnpackedBytes) ||
    maximumUnpackedBytes <= 0
  ) {
    throw new Error('maximum unpacked bytes must be a positive safe integer');
  }

  const archive = gunzipSync(compressedBytes, {
    maxOutputLength: maximumUnpackedBytes + 1024 * 1024,
  });
  const paths = new Set();
  let entryCount = 0;
  let offset = 0;
  let unpackedBytes = 0;
  let terminated = false;
  let packageManifest;

  while (offset + 512 <= archive.length) {
    if (isZeroBlock(archive, offset)) {
      terminated = true;
      break;
    }

    const header = archive.subarray(offset, offset + 512);
    const declaredChecksum = readTarOctal(
      header,
      148,
      8,
      'tar header checksum'
    );
    let measuredChecksum = 0;
    for (let index = 0; index < 512; index += 1) {
      measuredChecksum += index >= 148 && index < 156 ? 32 : header[index];
    }
    if (declaredChecksum !== measuredChecksum) {
      throw new Error(
        `tar entry ${entryCount + 1} has an invalid header checksum`
      );
    }

    const name = readTarString(header, 0, 100);
    const prefix = readTarString(header, 345, 155);
    const path = prefix === '' ? name : `${prefix}/${name}`;
    if (!isSafeRelativePath(path) || !path.startsWith('package/')) {
      throw new Error(
        `tar entry ${entryCount + 1} has unsafe path ${JSON.stringify(path)}`
      );
    }
    if (paths.has(path)) {
      throw new Error(`tarball contains duplicate path ${path}`);
    }
    paths.add(path);

    const type = header[156] === 0 ? '0' : String.fromCharCode(header[156]);
    if (type !== '0') {
      throw new Error(
        `tar entry ${path} has unsupported type ${JSON.stringify(type)}`
      );
    }
    const size = readTarOctal(header, 124, 12, `tar entry ${path} size`);
    unpackedBytes += size;
    if (
      !Number.isSafeInteger(unpackedBytes) ||
      unpackedBytes > maximumUnpackedBytes
    ) {
      throw new Error(`tarball exceeds ${maximumUnpackedBytes} unpacked bytes`);
    }

    const paddedSize = Math.ceil(size / 512) * 512;
    const bodyOffset = offset + 512;
    const bodyEnd = bodyOffset + size;
    const nextOffset = bodyOffset + paddedSize;
    if (nextOffset > archive.length) {
      throw new Error(`tar entry ${path} exceeds the archive boundary`);
    }
    if (path === 'package/package.json') {
      if (size > MAXIMUM_MANIFEST_BYTES) {
        throw new Error(
          `tar entry ${path} exceeds ${MAXIMUM_MANIFEST_BYTES} bytes`
        );
      }
      try {
        packageManifest = JSON.parse(
          archive.subarray(bodyOffset, bodyEnd).toString('utf8')
        );
      } catch {
        throw new Error(`tar entry ${path} is not valid JSON`);
      }
    }
    offset = nextOffset;
    entryCount += 1;
  }

  if (!terminated) {
    throw new Error('tarball is missing its zero-block terminator');
  }
  for (let index = offset; index < archive.length; index += 1) {
    if (archive[index] !== 0) {
      throw new Error('tarball contains non-zero trailing data');
    }
  }
  return { entryCount, packageManifest, unpackedBytes };
}

export function validateNpmTarballPackageManifest(
  compressedBytes,
  maximumUnpackedBytes,
  expectedVersion
) {
  const inventory = inspectNpmTarball(compressedBytes, maximumUnpackedBytes);
  const errors = validatePackageManifest(
    inventory.packageManifest,
    expectedVersion
  );
  if (errors.length > 0) {
    throw new Error(
      `npm tarball package manifest is invalid: ${errors.join('; ')}`
    );
  }
  return inventory;
}
