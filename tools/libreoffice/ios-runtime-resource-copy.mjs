#!/usr/bin/env node

// Resource copying is deliberately ordinary read/write I/O. In particular, do
// not replace it with copyFile/clonefile: the RUN quota observer must be able to
// inspect files while the producer writes them. The owned parent still enforces
// the process deadline, volume floors, output quota and final archive checks.
import fsp from 'node:fs/promises';
import { constants as FLAGS } from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const COPY_LIMITS = Object.freeze({
  chunkBytes: 1048576,
  maxFileBytes: 268435456,
  maxTotalBytes: 536870912,
  maxEntries: 8192,
  maxDirectories: 8192,
  maxManifestComponents: 32768,
  maxManifestBytes: 16777216,
  maxDepth: 32,
  maxPathBytes: 4096,
  maxOperations: 524288,
});

function need(value, code) {
  if (!value) throw Object.assign(new Error(code), { code });
}
function limitsFor(input = COPY_LIMITS) {
  need(input && typeof input === 'object', 'COPY_LIMITS');
  need(
    Object.keys(input).every((k) => k in COPY_LIMITS),
    'COPY_LIMITS'
  );
  const limits = { ...COPY_LIMITS, ...input };
  for (const k of Object.keys(COPY_LIMITS)) {
    need(
      Number.isSafeInteger(limits[k]) &&
        limits[k] > 0 &&
        limits[k] <= COPY_LIMITS[k],
      'COPY_LIMITS'
    );
  }
  return limits;
}
function relativeName(p, limits) {
  need(
    typeof p === 'string' &&
      p.length > 0 &&
      !/[\\\x00-\x1f\x7f]/.test(p) &&
      Buffer.byteLength(p) <= limits.maxPathBytes &&
      !path.posix.isAbsolute(p),
    'COPY_PATH'
  );
  const parts = p.split('/');
  need(
    parts.length <= limits.maxDepth &&
      parts.every(
        (s) =>
          s !== '' && s !== '.' && s !== '..' && Buffer.byteLength(s) <= 255
      ),
    'COPY_PATH'
  );
  return p;
}
const selected = (p) =>
  typeof p === 'string' &&
  (p.startsWith('resources/') || p.startsWith('notices/LibreOffice-'));
function destinationFor(p) {
  if (p.startsWith('resources/')) return p.slice('resources/'.length);
  need(/^notices\/LibreOffice-[A-Za-z0-9._-]+$/.test(p), 'COPY_NOTICE_PATH');
  return p;
}
function normalizeManifest(manifest, limits) {
  need(
    Array.isArray(manifest) &&
      manifest.length > 0 &&
      manifest.length <= limits.maxEntries,
    'COPY_MANIFEST_COUNT'
  );
  const sources = new Set(),
    destinations = new Set();
  let total = 0;
  const rows = manifest.map((r) => {
    need(r && selected(r.sourcePath), 'COPY_MANIFEST_PATH');
    const sourcePath = relativeName(r.sourcePath, limits),
      destinationPath = relativeName(r.destinationPath, limits);
    need(
      destinationPath === destinationFor(sourcePath),
      'COPY_DESTINATION_MAPPING'
    );
    need(
      !sources.has(sourcePath) && !destinations.has(destinationPath),
      'COPY_MANIFEST_DUPLICATE'
    );
    sources.add(sourcePath);
    destinations.add(destinationPath);
    need(
      Number.isSafeInteger(r.bytes) &&
        r.bytes >= 0 &&
        r.bytes <= limits.maxFileBytes,
      'COPY_FILE_BOUND'
    );
    need(
      typeof r.sha256 === 'string' && /^[a-f0-9]{64}$/.test(r.sha256),
      'COPY_MANIFEST_HASH'
    );
    total += r.bytes;
    need(
      Number.isSafeInteger(total) && total <= limits.maxTotalBytes,
      'COPY_TOTAL_BOUND'
    );
    return Object.freeze({
      sourcePath,
      destinationPath,
      bytes: r.bytes,
      sha256: r.sha256,
    });
  });
  for (const p of destinations) {
    for (let d = path.posix.dirname(p); d !== '.'; d = path.posix.dirname(d)) {
      need(!destinations.has(d), 'COPY_MANIFEST_FILE_PARENT');
    }
  }
  return Object.freeze(
    rows.sort((a, b) =>
      a.sourcePath < b.sourcePath ? -1 : a.sourcePath > b.sourcePath ? 1 : 0
    )
  );
}

export function buildResourceManifest(sbom, inputLimits = COPY_LIMITS) {
  const limits = limitsFor(inputLimits);
  need(
    Array.isArray(sbom?.components) &&
      sbom.components.length <= limits.maxManifestComponents,
    'COPY_SBOM_COMPONENTS'
  );
  const rows = [];
  for (const c of sbom.components) {
    const props = c?.properties ?? [];
    need(Array.isArray(props), 'COPY_SBOM_PROPERTIES');
    const names = props.filter(
      (p) => p?.name === 'nitro-file-viewer:runtime-path'
    );
    const sourcePath = names[0]?.value ?? c?.name;
    if (!selected(sourcePath) && !selected(c?.name)) continue;
    const sizes = props.filter(
      (p) => p?.name === 'nitro-file-viewer:size-bytes'
    );
    const hashes = (c?.hashes ?? []).filter((h) => h?.alg === 'SHA-256');
    need(
      c.type === 'file' &&
        names.length === 1 &&
        c.name === sourcePath &&
        sizes.length === 1 &&
        typeof sizes[0].value === 'string' &&
        /^(0|[1-9][0-9]*)$/.test(sizes[0].value) &&
        hashes.length === 1,
      'COPY_SBOM_ENTRY'
    );
    rows.push({
      sourcePath,
      destinationPath: destinationFor(sourcePath),
      bytes: Number(sizes[0].value),
      sha256: hashes[0].content,
    });
  }
  return normalizeManifest(rows, limits);
}

export function createResourceCopier({
  io = fsp,
  now = Date.now,
  signal,
  deadlineEpochMs = Infinity,
  ownerUid = process.getuid(),
  umask = process.umask(),
  limits: inputLimits = COPY_LIMITS,
} = {}) {
  const limits = limitsFor(inputLimits),
    pending = new Set(),
    descriptors = new Set(),
    closeAttempted = new WeakSet(),
    cleanupFailures = [];
  need(
    Number.isSafeInteger(ownerUid) &&
      ownerUid >= 0 &&
      Number.isSafeInteger(umask) &&
      umask >= 0 &&
      umask <= 0o777,
    'COPY_OWNER_MASK'
  );
  need(
    deadlineEpochMs === Infinity || Number.isFinite(deadlineEpochMs),
    'COPY_DEADLINE'
  );
  let totalStarted = 0,
    totalSettled = 0,
    bytesCopied = 0,
    filesCopied = 0,
    busy = false,
    used = false;
  let peakDescriptors = 0,
    peakPendingOperations = 0,
    firstFailure = null,
    cleanupFailuresOmitted = 0;
  const summary = () => ({
    pendingOperations: pending.size,
    openDescriptors: descriptors.size,
    totalStarted,
    totalSettled,
    bytesCopied,
    filesCopied,
    peakDescriptors,
    peakPendingOperations,
    firstFailure,
    cleanupFailures: [...cleanupFailures],
    cleanupFailuresOmitted,
    busy,
  });
  const check = () => {
    need(!signal?.aborted, 'COPY_ABORTED');
    need(now() < deadlineEpochMs, 'COPY_DEADLINE');
  };
  // No Promise.race: an overdue/aborted operation remains owned until the actual
  // promise settles. Acquire descriptors before checking its late settlement.
  const op = async (
    label,
    start,
    { cleanup = false, acquiring = false, settled } = {}
  ) => {
    if (!cleanup) check();
    need(
      totalStarted + 1 + (cleanup ? 0 : descriptors.size + Number(acquiring)) <=
        limits.maxOperations,
      'COPY_OPERATION_BOUND'
    );
    const id = ++totalStarted;
    pending.add(id);
    peakPendingOperations = Math.max(peakPendingOperations, pending.size);
    let value, error;
    try {
      value = await start();
      settled?.(value);
    } catch (e) {
      error = e;
    } finally {
      pending.delete(id);
      totalSettled++;
    }
    if (!cleanup) check();
    if (error) throw error;
    return value;
  };
  const open = (p, flags, mode) =>
    op('open', () => io.open(p, flags, mode), {
      acquiring: true,
      settled: (h) => {
        need(
          h && typeof h.close === 'function' && !descriptors.has(h),
          'COPY_HANDLE'
        );
        descriptors.add(h);
        peakDescriptors = Math.max(peakDescriptors, descriptors.size);
        need(descriptors.size <= 2, 'COPY_DESCRIPTOR_BOUND');
      },
    });
  const close = (h) =>
    op('close', () => h.close(), {
      cleanup: true,
      settled: () => descriptors.delete(h),
    });
  const identity = (a, b, content = false) =>
    [
      'dev',
      'ino',
      'uid',
      'mode',
      ...(a.isDirectory() && b.isDirectory() ? [] : ['nlink']),
      ...(content ? ['size', 'mtimeMs', 'ctimeMs'] : []),
    ].every((k) => a[k] === b[k]);
  const regular = (s) =>
    s.isFile() &&
    !s.isSymbolicLink() &&
    s.uid === ownerUid &&
    s.nlink === 1 &&
    (s.mode & 0o7022) === 0;
  const directory = (s) =>
    s.isDirectory() &&
    !s.isSymbolicLink() &&
    s.uid === ownerUid &&
    (s.mode & 0o7022) === 0;
  const absolute = (p) => {
    need(
      typeof p === 'string' &&
        p !== '/' &&
        path.resolve(p) === p &&
        !/[\x00-\x1f\x7f]/.test(p) &&
        Buffer.byteLength(p) <= limits.maxPathBytes,
      'COPY_ROOT_PATH'
    );
    return p;
  };
  const dir = async (p, prior, device) => {
    const a = await op('directory lstat', () => io.lstat(p));
    need(
      directory(a) && (device === undefined || a.dev === device),
      'COPY_DIRECTORY'
    );
    need(
      (await op('directory realpath', () => io.realpath(p))) === p,
      'COPY_DIRECTORY_ALIAS'
    );
    const z = await op('directory recheck', () => io.lstat(p));
    need(
      directory(z) && identity(a, z) && (!prior || identity(prior, z)),
      'COPY_DIRECTORY_IDENTITY'
    );
    return z;
  };
  const filePath = async (p, prior) => {
    const a = await op('file lstat', () => io.lstat(p));
    need(regular(a), 'COPY_REGULAR_FILE');
    need(
      (await op('file realpath', () => io.realpath(p))) === p,
      'COPY_FILE_ALIAS'
    );
    const z = await op('file recheck', () => io.lstat(p));
    need(
      regular(z) &&
        identity(a, z, true) &&
        (!prior || identity(prior, z, true)),
      'COPY_FILE_IDENTITY'
    );
    return z;
  };
  const closeAll = async () => {
    let error;
    for (const h of [...descriptors].reverse()) {
      if (closeAttempted.has(h)) continue;
      closeAttempted.add(h);
      try {
        await close(h);
      } catch (e) {
        if (cleanupFailures.length < 16)
          cleanupFailures.push({
            code: e?.code ?? null,
            message: String(e?.message ?? e).slice(0, 256),
          });
        else cleanupFailuresOmitted++;
        error ??= e;
      }
    }
    if (error) throw error;
  };
  const rememberFailure = (e) => {
    firstFailure ??= e?.code ?? e?.message ?? 'COPY_ERROR';
  };
  const withClosure = async (task) => {
    let value, primary;
    try {
      value = await task();
    } catch (e) {
      primary = e;
      rememberFailure(e);
    }
    try {
      await closeAll();
    } catch (e) {
      primary ??= e;
      rememberFailure(e);
    }
    if (primary) throw primary;
    return value;
  };
  const readSbom = async (p) => {
    absolute(p);
    const before = await filePath(p);
    need(before.size <= limits.maxManifestBytes, 'COPY_SBOM_BOUND');
    const h = await open(p, FLAGS.O_RDONLY | FLAGS.O_NOFOLLOW);
    return withClosure(async () => {
      const opened = await op('manifest fstat', () => h.stat());
      need(
        regular(opened) && identity(before, opened, true),
        'COPY_SBOM_IDENTITY'
      );
      const buffer = Buffer.alloc(before.size + 1);
      let at = 0;
      for (;;) {
        const requested = Math.min(limits.chunkBytes, buffer.length - at);
        need(requested > 0, 'COPY_SBOM_BOUND');
        const r = await op('manifest read', () =>
          h.read(buffer, at, requested, at)
        );
        need(
          Number.isSafeInteger(r.bytesRead) &&
            r.bytesRead >= 0 &&
            r.bytesRead <= requested,
          'COPY_READ_COUNT'
        );
        if (r.bytesRead === 0) break;
        at += r.bytesRead;
        need(at <= before.size, 'COPY_SBOM_BOUND');
      }
      const after = await op('manifest fstat', () => h.stat());
      need(
        at === before.size && identity(before, after, true),
        'COPY_SBOM_IDENTITY'
      );
      await filePath(p, after);
      return buildResourceManifest(
        JSON.parse(buffer.subarray(0, at).toString('utf8')),
        limits
      );
    });
  };
  const copy = async ({ runtimeRoot, destinationRoot, manifest }) => {
    absolute(runtimeRoot);
    absolute(destinationRoot);
    need(
      !runtimeRoot.startsWith(destinationRoot + '/') &&
        !destinationRoot.startsWith(runtimeRoot + '/') &&
        runtimeRoot !== destinationRoot,
      'COPY_ROOT_OVERLAP'
    );
    const rows = normalizeManifest(manifest, limits),
      srcRoot = await dir(runtimeRoot),
      dstRoot = await dir(destinationRoot);
    need((dstRoot.mode & 0o777) === 0o700, 'COPY_DESTINATION_PRIVATE');
    const existing = await op('destination names', () =>
      io.readdir(destinationRoot)
    );
    need(
      Array.isArray(existing) && existing.length === 0,
      'COPY_DESTINATION_NOT_EMPTY'
    );
    const sourceDirs = new Map([[runtimeRoot, srcRoot]]),
      destinationDirs = new Map([[destinationRoot, dstRoot]]),
      destinationModes = new Map();
    const parents = async (row) => {
      let p = runtimeRoot;
      const parts = row.sourcePath.split('/');
      parts.pop();
      await dir(runtimeRoot, srcRoot);
      for (const part of parts) {
        p += '/' + part;
        const s = await dir(p, sourceDirs.get(p), srcRoot.dev);
        sourceDirs.set(p, s);
        need(sourceDirs.size <= limits.maxDirectories, 'COPY_DIRECTORY_BOUND');
      }
      return sourceDirs;
    };
    const destinationParents = async (row) => {
      let p = destinationRoot;
      await dir(p, dstRoot);
      const parts = row.destinationPath.split('/');
      parts.pop();
      let relative = '';
      for (const part of parts) {
        relative = relative ? relative + '/' + part : part;
        p += '/' + part;
        if (!destinationDirs.has(p)) {
          need(
            destinationDirs.size < limits.maxDirectories,
            'COPY_DIRECTORY_BOUND'
          );
          const sourceMode = row.sourcePath.startsWith('resources/')
            ? sourceDirs.get(runtimeRoot + '/resources/' + relative)?.mode
            : undefined;
          const mode =
            sourceMode === undefined ? 0o777 & ~umask : sourceMode & 0o777;
          await op('mkdir', () => io.mkdir(p, { mode: 0o700 }));
          destinationDirs.set(p, await dir(p, null, dstRoot.dev));
          need(
            (destinationDirs.get(p).mode & 0o777) === 0o700,
            'COPY_DIRECTORY_MODE'
          );
          destinationModes.set(p, mode);
        } else await dir(p, destinationDirs.get(p), dstRoot.dev);
      }
    };
    const buffer = Buffer.alloc(limits.chunkBytes);
    for (const row of rows) {
      check();
      await parents(row);
      await destinationParents(row);
      const src = runtimeRoot + '/' + row.sourcePath,
        dst = destinationRoot + '/' + row.destinationPath;
      need(
        Buffer.byteLength(src) <= limits.maxPathBytes &&
          Buffer.byteLength(dst) <= limits.maxPathBytes,
        'COPY_PATH'
      );
      const before = await filePath(src);
      need(
        before.dev === srcRoot.dev && before.size === row.bytes,
        'COPY_SOURCE_SIZE'
      );
      let sourceFinal, destinationFinal;
      const source = await open(src, FLAGS.O_RDONLY | FLAGS.O_NOFOLLOW);
      await withClosure(async () => {
        const opened = await op('source fstat', () => source.stat());
        need(
          regular(opened) && identity(before, opened, true),
          'COPY_SOURCE_IDENTITY'
        );
        const mode = before.mode & 0o777 & ~umask;
        const destination = await open(
          dst,
          FLAGS.O_WRONLY | FLAGS.O_CREAT | FLAGS.O_EXCL | FLAGS.O_NOFOLLOW,
          mode
        );
        const initial = await op('destination fstat', () => destination.stat());
        need(
          regular(initial) &&
            initial.dev === dstRoot.dev &&
            initial.size === 0 &&
            (initial.mode & 0o777) === mode,
          'COPY_DESTINATION_IDENTITY'
        );
        const hash = crypto.createHash('sha256');
        let at = 0;
        while (at < row.bytes) {
          const requested = Math.min(buffer.length, row.bytes - at);
          const r = await op('read', () =>
            source.read(buffer, 0, requested, at)
          );
          need(
            Number.isSafeInteger(r.bytesRead) &&
              r.bytesRead > 0 &&
              r.bytesRead <= requested,
            'COPY_READ_COUNT'
          );
          hash.update(buffer.subarray(0, r.bytesRead));
          let written = 0;
          while (written < r.bytesRead) {
            const requestedWrite = r.bytesRead - written;
            const w = await op('write', () =>
              destination.write(buffer, written, requestedWrite, at + written)
            );
            need(
              Number.isSafeInteger(w.bytesWritten) &&
                w.bytesWritten > 0 &&
                w.bytesWritten <= requestedWrite,
              'COPY_WRITE_COUNT'
            );
            written += w.bytesWritten;
            bytesCopied += w.bytesWritten;
            need(bytesCopied <= limits.maxTotalBytes, 'COPY_TOTAL_BOUND');
          }
          at += r.bytesRead;
        }
        const eof = await op('source eof', () => source.read(buffer, 0, 1, at));
        need(eof.bytesRead === 0, 'COPY_SOURCE_GROWTH');
        need(hash.digest('hex') === row.sha256, 'COPY_CONTENT_HASH');
        sourceFinal = await op('source fstat', () => source.stat());
        need(
          regular(sourceFinal) && identity(before, sourceFinal, true),
          'COPY_SOURCE_IDENTITY'
        );
        await filePath(src, sourceFinal);
        destinationFinal = await op('destination fstat', () =>
          destination.stat()
        );
        need(
          regular(destinationFinal) &&
            identity(initial, destinationFinal) &&
            destinationFinal.size === row.bytes,
          'COPY_DESTINATION_IDENTITY'
        );
        await filePath(dst, destinationFinal);
      });
      await filePath(src, sourceFinal);
      await filePath(dst, destinationFinal);
      await parents(row);
      await destinationParents(row);
      check();
      filesCopied++;
    }
    // cp -R permits read-only source directories. Populate private writable
    // directories first, then finalize their exact modes from the leaves up.
    const finalized = [...destinationModes.keys()].sort(
      (a, b) =>
        b.split('/').length - a.split('/').length ||
        (a < b ? -1 : a > b ? 1 : 0)
    );
    for (const p of finalized) {
      const initial = await dir(p, destinationDirs.get(p), dstRoot.dev);
      const h = await open(
        p,
        FLAGS.O_RDONLY | FLAGS.O_DIRECTORY | FLAGS.O_NOFOLLOW
      );
      let changed;
      await withClosure(async () => {
        const held = await op('directory fstat', () => h.stat());
        need(
          directory(held) && identity(initial, held),
          'COPY_DIRECTORY_IDENTITY'
        );
        await op('directory mode', () => h.chmod(destinationModes.get(p)));
        changed = await op('directory fstat', () => h.stat());
        need(
          directory(changed) &&
            changed.dev === initial.dev &&
            changed.ino === initial.ino &&
            (changed.mode & 0o777) === destinationModes.get(p),
          'COPY_DIRECTORY_MODE'
        );
      });
      destinationDirs.set(p, await dir(p, changed, dstRoot.dev));
    }
    check();
    return { kind: 'NFV_IOS_RESOURCE_COPY_RESULT', ...summary() };
  };
  const run = async (request, fromSbom) => {
    need(!busy && !used, 'COPY_ONE_USE');
    busy = true;
    used = true;
    let result, error;
    try {
      check();
      result = await copy(
        fromSbom
          ? { ...request, manifest: await readSbom(request.sbomPath) }
          : request
      );
    } catch (e) {
      error = e;
      rememberFailure(e);
    }
    try {
      await closeAll();
    } catch (e) {
      error ??= e;
      rememberFailure(e);
    }
    busy = false;
    if (error) {
      error.copyState = summary();
      throw error;
    }
    check();
    need(pending.size === 0 && descriptors.size === 0, 'COPY_CLOSURE');
    return { ...result, ...summary() };
  };
  return {
    copy: (request) => run(request, false),
    copyFromSbom: (request) => run(request, true),
    summary,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  const copier = createResourceCopier({
    deadlineEpochMs: Date.now() + 7200000,
  });
  try {
    need(process.argv.length === 5, 'COPY_USAGE_RUNTIME_DESTINATION_SBOM');
    const result = await copier.copyFromSbom({
      runtimeRoot: process.argv[2],
      destinationRoot: process.argv[3],
      sbomPath: process.argv[4],
    });
    process.stdout.write(JSON.stringify(result) + '\n');
  } catch (e) {
    process.stderr.write(
      JSON.stringify({
        error: e.code ?? e.message,
        copyState: copier.summary(),
      }) + '\n'
    );
    process.exitCode = 75;
  }
}
