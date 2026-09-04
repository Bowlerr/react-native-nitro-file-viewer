#!/usr/bin/env node

import { createHash } from 'node:crypto';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { spawn } from 'node:child_process';
import { basename, extname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deflateRawSync, inflateRawSync } from 'node:zlib';

const rendererExtensions = new Set([
  '.doc',
  '.docx',
  '.rtf',
  '.odt',
  '.xls',
  '.xlsx',
  '.ods',
  '.ppt',
  '.pptx',
  '.pps',
  '.ppsx',
  '.odp',
]);
const maximumInputBytes = 2 * 1024 * 1024;
const maximumCapturedOutputBytes = 1024 * 1024;

export function parseBoundedInteger(value, name, minimum, maximum) {
  if (!/^(0|[1-9][0-9]*)$/.test(value ?? '')) {
    throw new Error(
      `${name} must be an integer from ${minimum} through ${maximum}`
    );
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw new Error(
      `${name} must be an integer from ${minimum} through ${maximum}`
    );
  }
  return parsed;
}

function sha256(contents) {
  return createHash('sha256').update(contents).digest('hex');
}

function crc32(contents) {
  let crc = 0xffffffff;
  for (const byte of contents) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function createRandom(seed) {
  let state = seed >>> 0 || 0x6d2b79f5;
  return (limit) => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return limit === 0 ? 0 : state % limit;
  };
}

function rawMutation(source, random, spliceSource = source) {
  let result = Buffer.from(source);
  const operation = random(6);
  if (result.length === 0) return Buffer.from([random(256)]);

  if (operation === 0) {
    const flips = 1 + random(Math.min(16, result.length));
    for (let index = 0; index < flips; index += 1) {
      const offset = random(result.length);
      result[offset] ^= 1 << random(8);
    }
  } else if (operation === 1) {
    result = result.subarray(0, random(result.length + 1));
  } else if (operation === 2) {
    const offset = random(result.length + 1);
    const inserted = Buffer.alloc(1 + random(64));
    for (let index = 0; index < inserted.length; index += 1) {
      inserted[index] = random(256);
    }
    result = Buffer.concat([
      result.subarray(0, offset),
      inserted,
      result.subarray(offset),
    ]);
  } else if (operation === 3) {
    const start = random(result.length);
    const length = 1 + random(Math.min(128, result.length - start));
    result.fill(random(2) === 0 ? 0 : 0xff, start, start + length);
  } else if (operation === 4 && result.length > 1) {
    const start = random(result.length);
    const length = 1 + random(result.length - start);
    result = Buffer.concat([
      result.subarray(0, start),
      result.subarray(start + length),
    ]);
  } else {
    const other = spliceSource.length === 0 ? source : spliceSource;
    const sourceStart = random(other.length);
    const sourceLength = Math.min(256, other.length - sourceStart);
    const destination = random(result.length + 1);
    result = Buffer.concat([
      result.subarray(0, destination),
      other.subarray(sourceStart, sourceStart + sourceLength),
      result.subarray(destination),
    ]);
  }
  return result.length > maximumInputBytes
    ? result.subarray(0, maximumInputBytes)
    : result;
}

function locateEndOfCentralDirectory(contents) {
  const minimum = Math.max(0, contents.length - 65_557);
  for (let offset = contents.length - 22; offset >= minimum; offset -= 1) {
    if (contents.readUInt32LE(offset) === 0x06054b50) return offset;
  }
  return -1;
}

function parseZip(contents) {
  if (contents.length < 22) return null;
  const eocd = locateEndOfCentralDirectory(contents);
  if (eocd < 0 || eocd + 22 > contents.length) return null;
  const entryCount = contents.readUInt16LE(eocd + 10);
  let cursor = contents.readUInt32LE(eocd + 16);
  const entries = [];

  for (let index = 0; index < entryCount; index += 1) {
    if (
      cursor + 46 > contents.length ||
      contents.readUInt32LE(cursor) !== 0x02014b50
    ) {
      return null;
    }
    const flags = contents.readUInt16LE(cursor + 8);
    const method = contents.readUInt16LE(cursor + 10);
    const modifiedTime = contents.readUInt16LE(cursor + 12);
    const modifiedDate = contents.readUInt16LE(cursor + 14);
    const compressedSize = contents.readUInt32LE(cursor + 20);
    const nameLength = contents.readUInt16LE(cursor + 28);
    const extraLength = contents.readUInt16LE(cursor + 30);
    const commentLength = contents.readUInt16LE(cursor + 32);
    const externalAttributes = contents.readUInt32LE(cursor + 38);
    const localOffset = contents.readUInt32LE(cursor + 42);
    const next = cursor + 46 + nameLength + extraLength + commentLength;
    if (
      next > contents.length ||
      localOffset + 30 > contents.length ||
      contents.readUInt32LE(localOffset) !== 0x04034b50 ||
      (flags & 1) !== 0
    ) {
      return null;
    }
    const localNameLength = contents.readUInt16LE(localOffset + 26);
    const localExtraLength = contents.readUInt16LE(localOffset + 28);
    const dataOffset = localOffset + 30 + localNameLength + localExtraLength;
    if (dataOffset + compressedSize > contents.length) return null;
    const compressed = contents.subarray(
      dataOffset,
      dataOffset + compressedSize
    );
    let data;
    try {
      data =
        method === 0
          ? Buffer.from(compressed)
          : method === 8
            ? inflateRawSync(compressed)
            : null;
    } catch {
      return null;
    }
    if (data === null || data.length > maximumInputBytes) return null;
    entries.push({
      name: Buffer.from(
        contents.subarray(cursor + 46, cursor + 46 + nameLength)
      ),
      flags: flags & ~0x0008,
      method,
      modifiedTime,
      modifiedDate,
      externalAttributes,
      data,
    });
    cursor = next;
  }
  return entries;
}

function packZip(entries) {
  const localChunks = [];
  const centralChunks = [];
  let localOffset = 0;
  for (const entry of entries) {
    const compressed =
      entry.method === 0
        ? entry.data
        : deflateRawSync(entry.data, { level: 6 });
    const checksum = crc32(entry.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(entry.flags, 6);
    local.writeUInt16LE(entry.method, 8);
    local.writeUInt16LE(entry.modifiedTime, 10);
    local.writeUInt16LE(entry.modifiedDate, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(entry.name.length, 26);
    local.writeUInt16LE(0, 28);
    localChunks.push(local, entry.name, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x031e, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(entry.flags, 8);
    central.writeUInt16LE(entry.method, 10);
    central.writeUInt16LE(entry.modifiedTime, 12);
    central.writeUInt16LE(entry.modifiedDate, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(entry.name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(entry.externalAttributes, 38);
    central.writeUInt32LE(localOffset, 42);
    centralChunks.push(central, entry.name);
    localOffset += local.length + entry.name.length + compressed.length;
  }
  const centralDirectory = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirectory.length, 12);
  eocd.writeUInt32LE(localOffset, 16);
  return Buffer.concat([...localChunks, centralDirectory, eocd]);
}

function structuredZipMutation(source, random) {
  const entries = parseZip(source);
  if (entries === null || entries.length === 0) return null;
  const candidates = entries.filter((entry) => {
    const name = entry.name.toString('utf8').toLowerCase();
    return (
      entry.data.length > 0 &&
      (name.endsWith('.xml') ||
        name.endsWith('.rels') ||
        name === 'content.xml' ||
        name === 'styles.xml' ||
        name === 'mimetype')
    );
  });
  if (candidates.length === 0) return null;
  const target = candidates[random(candidates.length)];
  const mutable = Buffer.from(target.data);
  const mutableOffsets = [];
  let insideTag = false;
  let quote = 0;
  for (let index = 0; index < mutable.length; index += 1) {
    const byte = mutable[index];
    if (byte === 0x3c && quote === 0) insideTag = true;
    if (insideTag && (byte === 0x22 || byte === 0x27)) {
      quote = quote === 0 ? byte : quote === byte ? 0 : quote;
    }
    const mutableText = !insideTag || quote !== 0;
    if (
      mutableText &&
      ((byte >= 0x30 && byte <= 0x39) ||
        (byte >= 0x41 && byte <= 0x5a) ||
        (byte >= 0x61 && byte <= 0x7a))
    ) {
      mutableOffsets.push(index);
    }
    if (byte === 0x3e && quote === 0) insideTag = false;
  }
  if (mutableOffsets.length === 0) return null;
  const offset = mutableOffsets[random(mutableOffsets.length)];
  mutable[offset] = mutable[offset] === 0x39 ? 0x30 : mutable[offset] + 1;
  target.data = mutable;
  const packed = packZip(entries);
  return packed.length <= maximumInputBytes ? packed : null;
}

function structuredCfbMutation(source, random) {
  const signature = Buffer.from([
    0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1,
  ]);
  if (source.length < 1024 || !source.subarray(0, 8).equals(signature))
    return null;
  const sectorShift = source.readUInt16LE(30);
  if (sectorShift < 9 || sectorShift > 12) return null;
  const sectorSize = 1 << sectorShift;
  const sectorCount = Math.floor((source.length - 512) / sectorSize);
  if (sectorCount < 1) return null;
  const excluded = new Set([source.readUInt32LE(48)]);
  for (let offset = 76; offset + 4 <= 512; offset += 4) {
    const sector = source.readUInt32LE(offset);
    if (sector < sectorCount) excluded.add(sector);
  }
  const candidates = [];
  for (let sector = 0; sector < sectorCount; sector += 1) {
    if (!excluded.has(sector)) candidates.push(sector);
  }
  if (candidates.length === 0) return null;
  const result = Buffer.from(source);
  const sector = candidates[random(candidates.length)];
  const start = 512 + sector * sectorSize;
  const offset = start + 16 + random(Math.max(1, sectorSize - 16));
  result[offset] ^= 1 << random(8);
  return result;
}

export function mutateCandidate(source, iteration, spliceSource = source) {
  const random = createRandom((0x9e3779b9 ^ iteration) >>> 0);
  if (iteration % 3 === 0) {
    const zip = structuredZipMutation(source, random);
    if (zip !== null) return { contents: zip, strategy: 'structured-zip' };
  }
  if (iteration % 3 === 1) {
    const cfb = structuredCfbMutation(source, random);
    if (cfb !== null) return { contents: cfb, strategy: 'structured-cfb' };
  }
  return {
    contents: rawMutation(source, random, spliceSource),
    strategy: 'raw',
  };
}

function parseArguments(argv) {
  const values = new Map();
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index];
    const value = argv[index + 1];
    if (!key?.startsWith('--') || value === undefined || values.has(key)) {
      throw new Error('filter fuzz arguments must be unique --key value pairs');
    }
    values.set(key, value);
  }
  const required = (name) => {
    const value = values.get(name);
    if (!value) throw new Error(`missing required argument ${name}`);
    return value;
  };
  const networkGuard = required('--network-guard');
  const campaignId = required('--campaign-id');
  if (!/^[a-zA-Z0-9._-]{1,64}$/.test(campaignId)) {
    throw new Error('--campaign-id must contain 1-64 safe filename characters');
  }
  if (
    !['macos-sandbox', 'bubblewrap', 'external-none'].includes(networkGuard)
  ) {
    throw new Error(
      '--network-guard must be macos-sandbox, bubblewrap, or external-none'
    );
  }
  if (
    networkGuard === 'external-none' &&
    process.env.NFV_FILTER_FUZZ_EXTERNAL_NETWORK_NONE !== '1'
  ) {
    throw new Error(
      'external-none requires a verified no-interface container attestation'
    );
  }
  return {
    worker: resolve(required('--worker')),
    program: resolve(required('--program')),
    fixtures: resolve(required('--fixtures')),
    artifacts: resolve(required('--artifacts')),
    runs: parseBoundedInteger(required('--runs'), '--runs', 1, 1_000_000_000),
    seconds: parseBoundedInteger(required('--seconds'), '--seconds', 0, 86_400),
    timeoutMs: parseBoundedInteger(
      required('--timeout-ms'),
      '--timeout-ms',
      100,
      60_000
    ),
    cpuSeconds: parseBoundedInteger(
      required('--cpu-seconds'),
      '--cpu-seconds',
      1,
      60
    ),
    addressBytes: parseBoundedInteger(
      required('--address-bytes'),
      '--address-bytes',
      512 * 1024 * 1024,
      64 * 1024 ** 3
    ),
    maxFindings: parseBoundedInteger(
      required('--max-findings'),
      '--max-findings',
      1,
      10_000
    ),
    campaignId,
    networkGuard,
  };
}

function loadSeeds(fixtures) {
  const manifestPath = join(fixtures, 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (manifest.schemaVersion !== 1 || !Array.isArray(manifest.files)) {
    throw new Error('unsupported fixture manifest');
  }
  const seeds = [];
  for (const entry of manifest.files) {
    const extension = extname(entry.file).toLowerCase();
    if (!rendererExtensions.has(extension)) continue;
    const path = join(fixtures, entry.file);
    const contents = readFileSync(path);
    if (contents.length !== entry.bytes || sha256(contents) !== entry.sha256) {
      throw new Error(`fixture manifest mismatch for ${entry.file}`);
    }
    seeds.push({ ...entry, extension, path, contents });
  }
  if (seeds.length === 0)
    throw new Error('LibreOffice filter fuzz corpus is empty');
  return seeds;
}

function commandForGuard(networkGuard, workerArguments) {
  if (networkGuard === 'macos-sandbox') {
    return {
      command: '/usr/bin/sandbox-exec',
      arguments: [
        '-p',
        '(version 1) (allow default) (deny network*)',
        ...workerArguments,
      ],
    };
  }
  if (networkGuard === 'bubblewrap') {
    return {
      command: 'bwrap',
      arguments: [
        '--unshare-net',
        '--die-with-parent',
        '--dev-bind',
        '/',
        '/',
        '--proc',
        '/proc',
        '--dev',
        '/dev',
        '--',
        ...workerArguments,
      ],
    };
  }
  return { command: workerArguments[0], arguments: workerArguments.slice(1) };
}

function runWorker({
  command,
  arguments: childArguments,
  password,
  timeoutMs,
  environment,
}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, childArguments, {
      detached: process.platform !== 'win32',
      env: environment,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = Buffer.alloc(0);
    let stderr = Buffer.alloc(0);
    let timedOut = false;
    let outputExceeded = false;
    const terminate = () => {
      try {
        process.kill(
          process.platform === 'win32' ? child.pid : -child.pid,
          'SIGKILL'
        );
      } catch {}
    };
    const append = (existing, chunk) => {
      const combined = Buffer.concat([existing, chunk]);
      if (combined.length > maximumCapturedOutputBytes) {
        outputExceeded = true;
        terminate();
        return combined.subarray(0, maximumCapturedOutputBytes);
      }
      return combined;
    };
    child.stdout.on('data', (chunk) => {
      stdout = append(stdout, chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr = append(stderr, chunk);
    });
    child.on('error', rejectPromise);
    child.stdin.on('error', () => {});
    const timer = setTimeout(() => {
      timedOut = true;
      terminate();
    }, timeoutMs);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      child.stdin.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
      resolvePromise({
        code,
        signal,
        timedOut,
        outputExceeded,
        stdout: stdout.toString('utf8'),
        stderr: stderr.toString('utf8'),
      });
    });
    child.stdin.end(password === undefined ? '' : `${password}\n`);
  });
}

function retainReproducer(
  currentInput,
  artifacts,
  campaignId,
  iteration,
  seed,
  report
) {
  const safeSeed = basename(seed.file).replaceAll(/[^a-zA-Z0-9._-]/g, '_');
  const stem = `reproducer-${campaignId}-${String(iteration).padStart(9, '0')}-${safeSeed}`;
  const destination = join(artifacts, stem);
  renameSync(currentInput, destination);
  writeFileSync(`${destination}.json`, `${JSON.stringify(report, null, 2)}\n`, {
    mode: 0o600,
  });
  return destination;
}

function verifySeedsUnchanged(seeds) {
  for (const seed of seeds) {
    const current = readFileSync(seed.path);
    if (current.length !== seed.bytes || sha256(current) !== seed.sha256) {
      throw new Error(
        `source fixture changed during filter fuzzing: ${seed.file}`
      );
    }
  }
}

export async function main(argv = process.argv.slice(2)) {
  const options = parseArguments(argv);
  mkdirSync(options.artifacts, { recursive: true });
  const seeds = loadSeeds(options.fixtures);
  const start = process.hrtime.bigint();
  let executed = 0;
  let findings = 0;
  const retainedFindings = [];
  const strategies = { 'raw': 0, 'structured-zip': 0, 'structured-cfb': 0 };
  console.log(`FILTER_CORPUS_COUNT=${seeds.length}`);
  console.log(`NETWORK_GUARD=${options.networkGuard}`);
  console.log(`REQUESTED_MUTATIONS=${options.runs}`);
  console.log(`MINIMUM_DURATION_SECONDS=${options.seconds}`);

  try {
    while (
      executed < options.runs ||
      Number(process.hrtime.bigint() - start) / 1e9 < options.seconds
    ) {
      const seed = seeds[executed % seeds.length];
      const splice = seeds[(executed * 17 + 3) % seeds.length];
      const mutation = mutateCandidate(
        seed.contents,
        executed + 1,
        splice.contents
      );
      strategies[mutation.strategy] += 1;
      const currentInput = join(
        options.artifacts,
        `current-input-${process.pid}${seed.extension}`
      );
      writeFileSync(currentInput, mutation.contents, { mode: 0o400 });
      chmodSync(currentInput, 0o400);
      const profile = mkdtempSync(
        join(options.artifacts, `profile-${process.pid}-`)
      );
      const workerArguments = [
        options.worker,
        options.program,
        pathToFileURL(profile).href,
        currentInput,
        String(options.cpuSeconds),
        String(options.addressBytes),
        seed.password === undefined ? '0' : '1',
      ];
      const invocation = commandForGuard(options.networkGuard, workerArguments);
      const environment = {
        PATH: process.env.PATH ?? '/usr/bin:/bin',
        HOME: profile,
        TMPDIR: profile,
        XDG_CACHE_HOME: join(profile, 'cache'),
        XDG_CONFIG_HOME: join(profile, 'config'),
        SAL_USE_VCLPLUGIN: 'svp',
        LANG: 'C.UTF-8',
        LC_ALL: 'C.UTF-8',
        ...(process.env.DYLD_LIBRARY_PATH
          ? { DYLD_LIBRARY_PATH: process.env.DYLD_LIBRARY_PATH }
          : {}),
        ...(process.env.LD_LIBRARY_PATH
          ? { LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH }
          : {}),
      };
      let result;
      try {
        try {
          result = await runWorker({
            ...invocation,
            password: seed.password,
            timeoutMs: options.timeoutMs,
            environment,
          });
        } catch (error) {
          result = {
            code: null,
            signal: null,
            timedOut: false,
            outputExceeded: false,
            stdout: '',
            stderr: `worker launch failed: ${
              error instanceof Error ? error.message : String(error)
            }`,
          };
        }
      } finally {
        rmSync(profile, { recursive: true, force: true });
      }
      let after = null;
      try {
        after = readFileSync(currentInput);
      } catch {}
      const unchanged = after?.equals(mutation.contents) === true;
      const failed =
        result.timedOut ||
        result.outputExceeded ||
        result.signal !== null ||
        result.code !== 0 ||
        !unchanged;
      if (failed) {
        findings += 1;
        const report = {
          schemaVersion: 2,
          campaignId: options.campaignId,
          iteration: executed + 1,
          seed: seed.file,
          seedSha256: seed.sha256,
          mutationSha256: sha256(mutation.contents),
          mutationStrategy: mutation.strategy,
          sourceUnchanged: unchanged,
          inputReadableAfterExecution: after !== null,
          postExecutionSha256: after === null ? null : sha256(after),
          networkGuard: options.networkGuard,
          timedOut: result.timedOut,
          outputExceeded: result.outputExceeded,
          exitCode: result.code,
          signal: result.signal,
          stdout: result.stdout,
          stderr: result.stderr,
        };
        rmSync(currentInput, { force: true });
        writeFileSync(currentInput, mutation.contents, { mode: 0o400 });
        chmodSync(currentInput, 0o400);
        if (retainedFindings.length < options.maxFindings) {
          retainedFindings.push(
            retainReproducer(
              currentInput,
              options.artifacts,
              options.campaignId,
              executed + 1,
              seed,
              report
            )
          );
        } else {
          rmSync(currentInput, { force: true });
        }
      } else {
        rmSync(currentInput, { force: true });
      }
      executed += 1;
      if (executed % 100 === 0) console.log(`EXECUTED_MUTATIONS=${executed}`);
    }
  } finally {
    verifySeedsUnchanged(seeds);
  }

  const measuredSeconds = Number(process.hrtime.bigint() - start) / 1e9;
  if (executed < options.runs || measuredSeconds < options.seconds) {
    throw new Error(
      'filter fuzz campaign did not satisfy its run and duration minimums'
    );
  }
  console.log(`EXECUTED_MUTATIONS=${executed}`);
  console.log(`MEASURED_DURATION_SECONDS=${measuredSeconds.toFixed(3)}`);
  console.log(`RAW_MUTATIONS=${strategies.raw}`);
  console.log(`STRUCTURED_ZIP_MUTATIONS=${strategies['structured-zip']}`);
  console.log(`STRUCTURED_CFB_MUTATIONS=${strategies['structured-cfb']}`);
  console.log(`FILTER_FINDINGS=${findings}`);
  console.log(`RETAINED_FINDINGS=${retainedFindings.length}`);
  console.log('SOURCE_FIXTURES_UNCHANGED=true');
  if (findings > 0) {
    throw new Error(
      `LibreOffice filter campaign found ${findings} failing input(s); retained ${retainedFindings[0]}`
    );
  }
  console.log('FILTER_FUZZ_RESULT=pass');
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error) => {
    console.error(`FILTER_FUZZ_RESULT=fail`);
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
