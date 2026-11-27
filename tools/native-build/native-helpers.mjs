import fs from 'node:fs';
import fsp from 'node:fs/promises';
import crypto from 'node:crypto';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { constants as OPEN_FLAGS } from 'node:fs';
export function createBoundedReads({ need }) {
  const hash = (b) => crypto.createHash('sha256').update(b).digest('hex');
  const openReads = new Set(),
    readClosureWaiters = new Set();
  const openReadDescriptorCount = () => openReads.size;
  function waitForReadDescriptorClosure() {
    return openReads.size === 0
      ? Promise.resolve()
      : new Promise((resolve) => readClosureWaiters.add(resolve));
  }
  const sameReadIdentity = (a, b) =>
    ['dev', 'ino', 'size', 'mtimeMs', 'ctimeMs', 'uid', 'mode', 'nlink'].every(
      (k) => a[k] === b[k]
    );
  async function readBounded(
    file,
    maximum,
    { fs = fsp, signal, noFollow = false, observedIdentity = null } = {}
  ) {
    need(
      Number.isSafeInteger(maximum) && maximum >= 0 && maximum <= 268435456,
      'READ_FILE_MAXIMUM'
    );
    signal?.throwIfAborted();
    const handle = await fs.open(
      file,
      noFollow ? OPEN_FLAGS.O_RDONLY | OPEN_FLAGS.O_NOFOLLOW : 'r'
    );
    openReads.add(handle);
    try {
      signal?.throwIfAborted();
      const before = await handle.stat();
      need(
        before.isFile() && before.size >= 0 && before.size <= maximum,
        'READ_FILE_BOUND'
      );
      if (observedIdentity !== null)
        need(
          sameReadIdentity(observedIdentity, before),
          'READ_OBSERVED_IDENTITY'
        );
      const chunks = [],
        buffer = Buffer.alloc(Math.min(65536, maximum + 1));
      let bytes = 0;
      for (;;) {
        signal?.throwIfAborted();
        const requested = Math.min(buffer.length, maximum + 1 - bytes);
        need(requested > 0, 'READ_FILE_BOUND');
        const result = await handle.read(buffer, 0, requested, null),
          count = result.bytesRead;
        need(
          Number.isSafeInteger(count) && count >= 0 && count <= requested,
          'READ_FILE_COUNT'
        );
        signal?.throwIfAborted();
        if (count === 0) break;
        bytes += count;
        need(bytes <= maximum, 'READ_FILE_BOUND');
        chunks.push(Buffer.from(buffer.subarray(0, count)));
      }
      const after = await handle.stat(),
        pathnameAfter = await (noFollow ? fs.lstat(file) : fs.stat(file));
      if (noFollow)
        need(
          pathnameAfter.isFile() && !pathnameAfter.isSymbolicLink(),
          'READ_PATH_NONFOLLOW'
        );
      need(
        bytes === before.size &&
          sameReadIdentity(before, after) &&
          sameReadIdentity(after, pathnameAfter),
        'READ_FILE_DRIFT'
      );
      signal?.throwIfAborted();
      return { body: Buffer.concat(chunks, bytes), stat: after };
    } finally {
      try {
        await handle.close();
        openReads.delete(handle);
        if (openReads.size === 0) {
          for (const resolve of readClosureWaiters) resolve();
          readClosureWaiters.clear();
        }
      } catch {
        const error = Error('READ_DESCRIPTOR_CLOSE_FAILED');
        error.safeCode = 'READ_DESCRIPTOR_CLOSE_FAILED';
        throw error;
      }
    }
  }
  async function readPin(pin, options = {}) {
    const r = await readBounded(pin.path, pin.bytes, options);
    need(
      r.body.length === pin.bytes && hash(r.body) === pin.sha256,
      'INPUT_PIN_MISMATCH'
    );
    return r;
  }

  return {
    openReadDescriptorCount,
    waitForReadDescriptorClosure,
    readBounded,
    readPin,
  };
}
export function createNativeHelpers(policy) {
  const {
    C,
    BINDINGS,
    LIMITS,
    PHASE_LIMITS,
    AR_TEMP_SCOPE,
    OWNER_UID,
    STORAGE,
    STEP_IDS,
    currentCandidateArchive,
    need,
    equal,
    childEnvironment,
  } = policy;
  const reads = createBoundedReads(policy);
  const io = createTrackedIo(policy);
  const manifest = (() => {
    const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
    function parseRuntimeManifest(body, expected) {
      need(
        Buffer.isBuffer(body) && body.length <= 4194304,
        'MANIFEST_BODY_BOUND'
      );
      const text = body.toString('utf8');
      need(Buffer.from(text).equals(body), 'MANIFEST_UTF8');
      const bom = JSON.parse(text),
        rootHashes = bom.metadata?.component?.hashes;
      need(
        Array.isArray(bom.components) && bom.components.length <= 4096,
        'MANIFEST_COMPONENT_BOUND'
      );
      const files = [],
        names = new Set(),
        folded = new Set(),
        dirs = new Set(),
        aggregate = crypto.createHash('sha256');
      let total = 0,
        maxBytes = 0,
        maxDepth = 0;
      for (const c of bom.components) {
        need(
          c.type === 'file' &&
            typeof c.name === 'string' &&
            c.name.length > 0 &&
            c.name.length <= 1024,
          'MANIFEST_FILE'
        );
        const name = c.name,
          a = name.split('/');
        need(
          !path.posix.isAbsolute(name) &&
            !name.includes('\\') &&
            !name.includes('\0') &&
            a.every((p) => p && p !== '.' && p !== '..') &&
            path.posix.normalize(name) === name,
          'MANIFEST_PATH'
        );
        need(
          !names.has(name) && !folded.has(name.toLowerCase()),
          'MANIFEST_DUPLICATE'
        );
        names.add(name);
        folded.add(name.toLowerCase());
        const hashes = c.hashes?.filter((h) => h.alg === 'SHA-256'),
          sizes = c.properties?.filter(
            (p) => p.name === 'nitro-file-viewer:size-bytes'
          );
        need(
          hashes?.length === 1 &&
            /^[a-f0-9]{64}$/.test(hashes[0].content) &&
            sizes?.length === 1 &&
            /^(0|[1-9][0-9]*)$/.test(sizes[0].value),
          'MANIFEST_HASH_SIZE'
        );
        const bytes = Number(sizes[0].value);
        need(
          Number.isSafeInteger(bytes) &&
            bytes >= 0 &&
            bytes <= expected.maxFileBytes,
          'MANIFEST_FILE_BOUND'
        );
        for (let i = 1; i < a.length; i++) dirs.add(a.slice(0, i).join('/'));
        maxDepth = Math.max(maxDepth, a.length);
        maxBytes = Math.max(maxBytes, bytes);
        total += bytes;
        need(
          Number.isSafeInteger(total) && total <= expected.totalBytes,
          'MANIFEST_TOTAL_BOUND'
        );
        const row = { name, bytes, sha256: hashes[0].content };
        files.push(row);
        aggregate
          .update(name)
          .update('\0')
          .update(String(bytes))
          .update('\0')
          .update(row.sha256)
          .update('\n');
      }
      const digest = aggregate.digest('hex');
      need(
        files.length === expected.fileCount &&
          dirs.size === expected.directoryCount &&
          total === expected.totalBytes &&
          maxBytes === expected.maxFileBytes &&
          maxDepth === expected.maxPathComponents,
        'MANIFEST_EXPECTED_COUNTS'
      );
      need(
        digest === expected.treeSha256 &&
          rootHashes?.length === 1 &&
          rootHashes[0].alg === 'SHA-256' &&
          rootHashes[0].content === digest,
        'MANIFEST_TREE_IDENTITY'
      );
      return {
        files,
        directories: [...dirs],
        fileCount: files.length,
        directoryCount: dirs.size,
        totalBytes: total,
        maxPathComponents: maxDepth,
        treeSha256: digest,
        bodySha256: sha(body),
      };
    }
    function normalizedNmRecords(body) {
      need(Buffer.isBuffer(body) && body.length <= 2097152, 'NM_BODY_BOUND');
      const text = body.toString('utf8');
      need(Buffer.from(text).equals(body), 'NM_UTF8');
      const records = [];
      let header = null;
      for (const raw of text.split('\n')) {
        const line = raw.trim();
        if (!line) continue;
        if (line.endsWith(':')) {
          need(line.length <= 2048, 'NM_HEADER_BOUND');
          header = line;
          continue;
        }
        need(header !== null && records.length < 65536, 'NM_RECORD_CONTEXT');
        const value = /^([0-9a-fA-F]{1,16})[ \t]+(.+)$/.exec(line),
          description = value ? value[2] : line;
        need(
          /^\([^)\n]{1,256}\)/.test(description) &&
            /\bexternal[ \t]+\S/.test(description) &&
            !description.startsWith('(undefined)'),
          'NM_DEFINED_RECORD_FORMAT'
        );
        const isValue =
          description.startsWith('(common)') ||
          description.startsWith('(absolute)');
        need(!isValue || value !== null, 'NM_DEFINITION_VALUE_REQUIRED');
        const identity =
          (isValue
            ? 'value=' + BigInt('0x' + value[1]).toString(16) + ' '
            : '') + description;
        records.push(header + '\0' + identity);
      }
      need(records.length > 0, 'NM_EMPTY_DEFINITIONS');
      return records.sort();
    }

    function withPinnedPartialArchive(manifest, pin) {
      need(
        pin?.name === 'libraries/lib00106-libsofficeapp.a' &&
          Number.isSafeInteger(pin.bytes) &&
          pin.bytes > 0 &&
          pin.bytes <= 4194304 &&
          /^[a-f0-9]{64}$/.test(pin.sha256),
        'PARTIAL_ARCHIVE_PIN'
      );
      let changed = 0,
        total = 0;
      const aggregate = crypto.createHash('sha256');
      const files = manifest.files.map((row) => {
        let out = row;
        if (row.name === pin.name) {
          need(
            row.bytes === pin.beforeBytes && row.sha256 === pin.beforeSha256,
            'PARTIAL_ORIGINAL_ARCHIVE'
          );
          changed++;
          out = { ...row, bytes: pin.bytes, sha256: pin.sha256 };
        }
        total += out.bytes;
        aggregate
          .update(out.name)
          .update('\0')
          .update(String(out.bytes))
          .update('\0')
          .update(out.sha256)
          .update('\n');
        return out;
      });
      need(
        changed === 1 && Number.isSafeInteger(total),
        'PARTIAL_ARCHIVE_UNIQUE'
      );
      return {
        ...manifest,
        files,
        totalBytes: total,
        treeSha256: aggregate.digest('hex'),
        originalSourceTreeSha256: manifest.treeSha256,
        validationBasis: 'PINNED_PARTIAL_ARCHIVE_AND_ORIGINAL_OTHER_2593_FILES',
      };
    }

    return {
      parseRuntimeManifest,
      normalizedNmRecords,
      withPinnedPartialArchive,
    };
  })();
  const owned = (() => {
    function isArTemporary(path) {
      const prefix = AR_TEMP_SCOPE.filenamePrefix;
      if (
        typeof path !== 'string' ||
        path.length !== prefix.length + 6 ||
        !path.startsWith(prefix)
      )
        return false;
      for (let i = prefix.length; i < path.length; i++) {
        const c = path.charCodeAt(i);
        if (!(
          (c >= 48 && c <= 57) ||
          (c >= 65 && c <= 90) ||
          (c >= 97 && c <= 122)
        ))
          return false;
      }
      return true;
    }
    async function assertArTemporaryAbsent({ signal, fs = fsp } = {}) {
      signal?.throwIfAborted();
      const parent = C.archive.slice(0, C.archive.lastIndexOf('/')),
        prefix = C.archive.slice(C.archive.lastIndexOf('/') + 1) + '.',
        names = await fs.readdir(parent);
      need(
        names.length <= 4096 &&
          names.reduce((n, s) => n + Buffer.byteLength(s), 0) <= 262144,
        'AR_TEMP_NAMES_BOUND'
      );
      signal?.throwIfAborted();
      need(!names.some((n) => n.startsWith(prefix)), 'AR_TEMP_PRESENT');
      return {
        kind: 'AR_TEMP_ABSENT',
        matchingNames: 0,
        exactPattern: AR_TEMP_SCOPE.pattern,
      };
    }
    async function auditOwnedTree({
      signal,
      manifest,
      fs = fsp,
      allowArTemp = false,
    } = {}) {
      const known = new Map(
          (manifest?.files ?? []).map((r) => [r.name, r.bytes])
        ),
        dirs = new Set(['']);
      for (const name of known.keys()) {
        const parts = name.split('/');
        for (let i = 1; i < parts.length; i++)
          dirs.add(parts.slice(0, i).join('/'));
      }
      let entries = 0,
        total = 0,
        tmp = 0,
        arTemps = 0,
        arTempBytes = 0,
        candidateDevice = null;
      const privateFile = (s) =>
        s.isFile() &&
        !s.isSymbolicLink() &&
        s.uid === OWNER_UID &&
        s.nlink === 1 &&
        (s.mode & 511) === 384;
      async function visit(p, depth) {
        signal?.throwIfAborted();
        need(depth <= PHASE_LIMITS.ownedMaxDepth, 'OWNED_DEPTH');
        let s;
        try {
          s = await fs.lstat(p);
        } catch (e) {
          if (e.code === 'ENOENT') return;
          throw e;
        }
        need(
          ++entries <= PHASE_LIMITS.ownedEntryCount &&
            !s.isSymbolicLink() &&
            s.uid === OWNER_UID,
          'OWNED_ENTRY_OR_OWNER'
        );
        if (s.isDirectory()) {
          if (p === C.runtime) candidateDevice = s.dev;
          if (p === C.runtime || p.startsWith(C.runtime + '/'))
            need(
              dirs.has(p === C.runtime ? '' : p.slice(C.runtime.length + 1)),
              'OWNED_UNKNOWN_CANDIDATE_DIRECTORY'
            );
          need((s.mode & 511) === 448, 'OWNED_DIRECTORY_MODE');
          const names = await fs.readdir(p);
          for (const n of names) {
            signal?.throwIfAborted();
            await visit(p + '/' + n, depth + 1);
          }
          return;
        }
        need(privateFile(s), 'OWNED_PRIVATE_FILE');
        let cap = PHASE_LIMITS.metadataBytes,
          chargedBytes = s.size;
        if (p.startsWith(C.runtime + '/')) {
          const relative = p.slice(C.runtime.length + 1);
          if (!known.has(relative)) {
            need(isArTemporary(p), 'OWNED_UNKNOWN_CANDIDATE_FILE');
            need(allowArTemp === true, 'OWNED_AR_TEMP_PHASE');
            need(s.size <= AR_TEMP_SCOPE.maximumBytes, 'OWNED_FILE_BOUND');
            let canonical;
            try {
              canonical = await fs.realpath(p);
            } catch {
              need(false, 'OWNED_AR_TEMP_CANONICAL');
            }
            need(canonical === p, 'OWNED_AR_TEMP_CANONICAL');
            const target = await fs.lstat(C.archive);
            let still;
            try {
              still = await fs.lstat(p);
            } catch {
              need(false, 'OWNED_AR_TEMP_IDENTITY');
            }
            need(
              privateFile(still) && still.dev === s.dev && still.ino === s.ino,
              'OWNED_AR_TEMP_IDENTITY'
            );
            chargedBytes = Math.max(chargedBytes, still.size);
            s = still;
            need(
              s.dev === candidateDevice &&
                !(s.dev === target.dev && s.ino === target.ino),
              'OWNED_AR_TEMP_ALIAS'
            );
            need(
              ++arTemps <= AR_TEMP_SCOPE.maximumCount,
              'OWNED_AR_TEMP_COUNT'
            );
            cap = AR_TEMP_SCOPE.maximumBytes;
            arTempBytes += chargedBytes;
          } else {
            cap = known.get(relative);
            if (relative === 'source-link/ios-arm64.cdx.json')
              cap = PHASE_LIMITS.metadataBytes;
            if (relative === 'engine-metadata.env')
              cap = PHASE_LIMITS.smallMetadataBytes;
            if (p === C.archive) cap = PHASE_LIMITS.archiveBytes;
          }
        }
        if (p.startsWith(C.tmp + '/')) {
          cap = PHASE_LIMITS.tmpBytes;
          tmp += s.size;
          need(tmp <= PHASE_LIMITS.tmpBytes, 'OWNED_TMP_TOTAL');
        }
        need(chargedBytes <= cap, 'OWNED_FILE_BOUND');
        total += chargedBytes;
        need(total <= PHASE_LIMITS.ownedTotalBytes, 'OWNED_TOTAL');
      }
      await visit(C.run, 0);
      await visit(C.runtime, 0);
      return {
        entries,
        bytes: total,
        tmpBytes: tmp,
        arTemporaryCount: arTemps,
        arTemporaryBytes: arTempBytes,
        quota: 'MONITORED_NOT_KERNEL',
      };
    }

    return { isArTemporary, assertArTemporaryAbsent, auditOwnedTree };
  })();
  const copy = (() => {
    const { openReadDescriptorCount } = reads;
    const COPY_IO_KINDS = Object.freeze([
      'ROOT_CANONICAL',
      'OUTPUT_ABSENCE',
      'FLOOR',
      'MKDIR',
      'SOURCE_ENTRY',
      'SOURCE_READ',
      'WRITE_FILE',
      'CLEANUP',
      'STDOUT_ACK',
      'MANIFEST_READ',
    ]);
    class CopyIoScope {
      constructor({
        now = () => performance.now(),
        timeoutMs = 10000,
        tickerMs = 50,
        maximumOperations = 16384,
      } = {}) {
        this.now = now;
        this.timeoutMs = timeoutMs;
        this.maximumOperations = maximumOperations;
        this.pending = new Map();
        this.completed = [];
        this.next = 1;
        this.failures = [];
        this.errorDetails = [];
        this.writes = new Set();
        this.timer = setInterval(() => this.tick(), tickerMs);
      }
      fail(c) {
        if (!this.failures.includes(c)) this.failures.push(c);
      }
      tick() {
        for (const op of this.pending.values())
          if (this.now() >= op.deadline && !op.timedOut) {
            op.timedOut = true;
            this.fail('COPY_IO_TIMEOUT');
            op.abort.abort();
          }
      }
      async run(kind, start, { cleanup = false } = {}) {
        need(COPY_IO_KINDS.includes(kind), 'COPY_IO_KIND');
        need(cleanup || this.failures.length === 0, 'COPY_IO_LATCHED');
        need(this.next <= this.maximumOperations, 'COPY_IO_LEDGER_BOUND');
        const op = {
          id: this.next++,
          kind: COPY_IO_KINDS.indexOf(kind),
          at: this.now(),
          deadline: 0,
          abort: new AbortController(),
          timedOut: false,
        };
        op.deadline = op.at + this.timeoutMs;
        this.pending.set(op.id, op);
        let value,
          error = null;
        try {
          value = await start(op.abort.signal);
        } catch (e) {
          error = e;
        }
        const at = this.now(),
          timely = !op.timedOut && at < op.deadline;
        this.completed.push([
          op.id,
          op.kind,
          op.at,
          op.deadline,
          at,
          timely,
          !!error,
          op.abort.signal.aborted,
        ]);
        this.pending.delete(op.id);
        if (!timely) this.fail('COPY_IO_LATE_SETTLEMENT');
        if (error) {
          this.fail('COPY_IO_ERROR');
          if (this.errorDetails.length < 16) {
            const detail = { operation: op.id, kind: op.kind };
            for (const key of ['name', 'code', 'errno', 'syscall']) {
              let value;
              try {
                value = error[key];
              } catch {
                value = null;
              }
              detail[key] =
                value === null ||
                (typeof value === 'number' && Number.isSafeInteger(value)) ||
                (typeof value === 'string' &&
                  value.length <= 64 &&
                  /^[A-Za-z0-9_.:+-]*$/.test(value))
                  ? value
                  : null;
            }
            this.errorDetails.push(detail);
          }
        }
        if (error) throw error;
        need(timely, 'COPY_IO_LATE_SETTLEMENT');
        return value;
      }
      released() {
        return (
          this.pending.size === 0 &&
          this.writes.size === 0 &&
          openReadDescriptorCount() === 0
        );
      }
      summary() {
        return {
          pendingOperations: this.pending.size,
          readDescriptors: openReadDescriptorCount(),
          writeDescriptors: this.writes.size,
          operations: this.completed.length,
          allRecordedTimely: this.completed.every((x) => x[5] && !x[6]),
          failures: [...this.failures],
          errorDetails: [...this.errorDetails],
          kindCodes: COPY_IO_KINDS,
          operationLedger: this.completed,
        };
      }
      stop() {
        need(this.released(), 'COPY_DESCRIPTOR_OR_IO_HOLD');
        clearInterval(this.timer);
      }
    }

    return { COPY_IO_KINDS, CopyIoScope };
  })();
  const writes = (() => {
    const writes = new Set(),
      waiters = new Set();
    const openWriteDescriptorCount = () => writes.size;
    const waitForWriteDescriptorClosure = () =>
      writes.size === 0
        ? Promise.resolve()
        : new Promise((resolve) => waiters.add(resolve));
    async function writeGenerated(
      file,
      body,
      { replace = false, signal, fsImpl = fsp } = {}
    ) {
      const replaceable = [C.sourceLink, C.environment],
        exclusive = [C.platformReport, C.derivationReport];
      need(
        (replace ? replaceable : exclusive).includes(file),
        'GENERATED_WRITE_SCOPE'
      );
      const bytes = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8');
      need(
        bytes.length > 0 && bytes.length <= PHASE_LIMITS.metadataBytes,
        'GENERATED_BODY_BOUND'
      );
      signal?.throwIfAborted();
      let before = null;
      if (replace) {
        before = await fsImpl.lstat(file);
        need(
          before.isFile() &&
            !before.isSymbolicLink() &&
            before.uid === OWNER_UID &&
            before.nlink === 1 &&
            (before.mode & 511) === 384 &&
            (await fsImpl.realpath(file)) === file,
          'GENERATED_REPLACEMENT_FILE'
        );
      }
      const flags =
          fs.constants.O_WRONLY |
          fs.constants.O_NOFOLLOW |
          (replace ? 0 : fs.constants.O_CREAT | fs.constants.O_EXCL),
        handle = await fsImpl.open(file, flags, 0o600);
      writes.add(handle);
      try {
        signal?.throwIfAborted();
        const initial = await handle.stat();
        need(
          initial.isFile() &&
            initial.nlink === 1 &&
            initial.uid === OWNER_UID &&
            (initial.mode & 511) === 384 &&
            (!before ||
              (initial.dev === before.dev && initial.ino === before.ino)),
          'GENERATED_DESCRIPTOR_IDENTITY'
        );
        if (replace) await handle.truncate(0);
        let at = 0;
        while (at < bytes.length) {
          signal?.throwIfAborted();
          const r = await handle.write(
            bytes,
            at,
            Math.min(1048576, bytes.length - at),
            null
          );
          need(
            Number.isSafeInteger(r.bytesWritten) &&
              r.bytesWritten > 0 &&
              r.bytesWritten <= bytes.length - at,
            'GENERATED_WRITE_COUNT'
          );
          at += r.bytesWritten;
        }
        signal?.throwIfAborted();
        const after = await handle.stat();
        need(
          after.dev === initial.dev &&
            after.ino === initial.ino &&
            after.size === bytes.length &&
            after.nlink === 1,
          'GENERATED_WRITE_IDENTITY'
        );
        signal?.throwIfAborted();
      } finally {
        await handle.close();
        writes.delete(handle);
        if (writes.size === 0) {
          for (const f of waiters) f();
          waiters.clear();
        }
      }
      return { path: file, bytes: bytes.length };
    }

    return {
      openWriteDescriptorCount,
      waitForWriteDescriptorClosure,
      writeGenerated,
    };
  })();
  const requests = (() => {
    function requestFor(id, grantSha, contextPin) {
      need(
        STEP_IDS.includes(id) && /^[a-f0-9]{64}$/.test(grantSha),
        'REQUEST_SCOPE'
      );
      need(
        contextPin?.path === C.configPath &&
          Number.isSafeInteger(contextPin.bytes) &&
          contextPin.bytes > 0 &&
          contextPin.bytes <= 65536 &&
          /^[a-f0-9]{64}$/.test(contextPin.sha256),
        'REQUEST_CONTEXT_PIN'
      );
      const env = {
          ...childEnvironment(),
          NFV_DERIVATIVE_GRANT_SHA256: grantSha,
        },
        base = {
          id,
          mode: id,
          cwd: C.run,
          profile:
            C.prefix +
            (id === 'replace-init' ? '/derivative-ar.sb' : '/derivative.sb'),
          env,
          expectedExit: 0,
        };
      const fixed = {
        'validate-retained': {
          program: C.node,
          argv: [
            C.node,
            C.validateEntrypoint,
            contextPin.path,
            String(contextPin.bytes),
            contextPin.sha256,
            'NFV_ADMITTED_RETAINED_CANDIDATE_VALIDATION',
          ],
          workMs: PHASE_LIMITS.copyMs,
        },
        'nm-before': {
          program: C.nm,
          argv: [C.nm, '-gU', '-m', BINDINGS.beforeArchivePin.path],
          workMs: PHASE_LIMITS.nmMs,
        },
        'replace-init': {
          program: C.ar,
          argv: [C.ar, '-rs', C.archive, BINDINGS.mappedObjectPin.path],
          workMs: PHASE_LIMITS.arMs,
        },
        'platform-archive': {
          program: C.bash,
          argv: [
            C.bash,
            C.platformScript,
            C.archive,
            'arm64',
            'IOSSIMULATOR',
            '14.5',
            '26.0',
          ],
          workMs: PHASE_LIMITS.platformMs,
        },
        'nm-after': {
          program: C.nm,
          argv: [C.nm, '-gU', '-m', C.archive],
          workMs: PHASE_LIMITS.nmMs,
        },
        'privacy-archive': {
          program: C.rg,
          argv: [
            C.rg,
            '-a',
            '-U',
            '-q',
            '-e',
            BINDINGS.privacyPatterns.artifactLeakPattern,
            '-e',
            BINDINGS.privacyPatterns.privateKeyBlockPattern,
            '--',
            C.archive,
          ],
          workMs: PHASE_LIMITS.privacyMs,
          expectedExit: 1,
        },
        'runtime-sbom': {
          program: C.node,
          argv: [
            C.node,
            C.runtimeGenerator,
            '--runtime',
            C.runtime,
            '--platform',
            'ios',
            '--output',
            C.runtimeBom,
          ],
          workMs: PHASE_LIMITS.metadataMs,
        },
        'verify-runtime-sbom': {
          program: C.node,
          argv: [
            C.node,
            C.runtimeVerifier,
            '--runtime',
            C.runtime,
            '--platform',
            'ios',
            '--sbom',
            C.runtimeBom,
          ],
          workMs: PHASE_LIMITS.metadataMs,
        },
      };
      return { ...base, ...fixed[id] };
    }

    return { requestFor };
  })();
  const validation = (() => {
    const { readBounded, readPin } = reads;
    const { parseRuntimeManifest, withPinnedPartialArchive } = manifest;
    const { CopyIoScope } = copy;
    const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
    async function validateRetained({
      root = C.runtime,
      manifest,
      fsImpl = fsp,
      scope: providedScope,
    }) {
      need(path.isAbsolute(root), 'CANDIDATE_ROOT_SCOPE');
      let completed = false;
      const scope = providedScope ?? new CopyIoScope(),
        ownScope = !providedScope;
      try {
        await scope.run('ROOT_CANONICAL', async (signal) => {
          signal.throwIfAborted();
          need((await fsImpl.realpath(root)) === root, 'CANDIDATE_CANONICAL');
        });
        const expected = new Map([['', new Set()]]);
        for (const row of manifest.files) {
          const parts = row.name.split('/');
          for (let i = 0; i < parts.length; i++) {
            const parent = parts.slice(0, i).join('/');
            if (!expected.has(parent)) expected.set(parent, new Set());
            expected.get(parent).add(parts[i]);
            if (
              i + 1 < parts.length &&
              !expected.has(parts.slice(0, i + 1).join('/'))
            )
              expected.set(parts.slice(0, i + 1).join('/'), new Set());
          }
        }
        need(
          expected.size - 1 === manifest.directoryCount,
          'CANDIDATE_DIRECTORY_COUNT'
        );
        for (const [relative, names] of expected)
          await scope.run('SOURCE_ENTRY', async (signal) => {
            signal.throwIfAborted();
            const p = relative ? root + '/' + relative : root,
              s = await fsImpl.lstat(p);
            need(
              s.isDirectory() &&
                !s.isSymbolicLink() &&
                s.uid === OWNER_UID &&
                (s.mode & 511) === 448,
              'CANDIDATE_DIRECTORY'
            );
            const actual = await fsImpl.readdir(p);
            need(
              equal(actual.slice().sort(), [...names].sort()),
              'CANDIDATE_EXACT_ENTRIES'
            );
            const after = await fsImpl.lstat(p);
            need(
              after.isDirectory() &&
                !after.isSymbolicLink() &&
                ['dev', 'ino', 'mtimeMs', 'ctimeMs', 'uid', 'mode'].every(
                  (k) => s[k] === after[k]
                ),
              'CANDIDATE_DIRECTORY_DRIFT'
            );
            signal.throwIfAborted();
          });
        let count = 0,
          bytes = 0;
        const tree = crypto.createHash('sha256');
        for (const row of manifest.files) {
          const p = root + '/' + row.name,
            s = await scope.run('SOURCE_ENTRY', async (signal) => {
              signal.throwIfAborted();
              const s = await fsImpl.lstat(p);
              need(
                s.isFile() &&
                  !s.isSymbolicLink() &&
                  s.uid === OWNER_UID &&
                  s.nlink === 1 &&
                  (s.mode & 511) === 384 &&
                  (await fsImpl.realpath(p)) === p,
                'CANDIDATE_FILE'
              );
              return s;
            });
          const r = await scope.run('SOURCE_READ', (signal) =>
            readBounded(p, row.bytes, {
              fs: fsImpl,
              signal,
              noFollow: true,
              observedIdentity: s,
            })
          );
          try {
            const digest = sha(r.body);
            need(
              r.body.length === row.bytes && digest === row.sha256,
              'CANDIDATE_HASH'
            );
            tree
              .update(row.name)
              .update('\0')
              .update(String(row.bytes))
              .update('\0')
              .update(digest)
              .update('\n');
          } finally {
            r.body.fill(0);
          }
          count++;
          bytes += row.bytes;
        }
        const digest = tree.digest('hex');
        need(
          count === manifest.fileCount &&
            bytes === manifest.totalBytes &&
            digest === manifest.treeSha256 &&
            scope.released() &&
            scope.failures.length === 0,
          'CANDIDATE_VALIDATION_CLOSURE'
        );
        completed = true;
        return {
          kind: 'PINNED_PARTIAL_CANDIDATE_CURRENT_VALIDATION',
          fileCount: count,
          directoryCount: expected.size - 1,
          totalBytes: bytes,
          currentTreeSha256: digest,
          originalSourceTreeSha256: manifest.originalSourceTreeSha256,
          validationBasis: manifest.validationBasis,
          readOnly: true,
          strictEntryInventory: true,
          privateSingleLinkFiles: true,
          runtimeCopies: 0,
        };
      } finally {
        if (!completed) scope.fail('CANDIDATE_VALIDATION_FAILED');
        if (ownScope && scope.released()) scope.stop();
      }
    }

    async function runValidationChild(marker, grantSha, bootstrapReceipt) {
      const scope = new CopyIoScope();
      let result = null,
        errorCode = null;
      try {
        need(
          marker === 'NFV_ADMITTED_RETAINED_CANDIDATE_VALIDATION' &&
            /^[a-f0-9]{64}$/.test(grantSha ?? ''),
          'CANDIDATE_CHILD_NOT_ADMITTED'
        );
        const r = await scope.run('MANIFEST_READ', (signal) =>
          readPin(BINDINGS.sourceRuntime.runtimeSbom, { signal })
        );
        result = await validateRetained({
          manifest: withPinnedPartialArchive(
            parseRuntimeManifest(r.body, BINDINGS.expectedManifest),
            currentCandidateArchive()
          ),
          scope,
        });
      } catch (e) {
        errorCode =
          typeof e?.safeCode === 'string'
            ? e.safeCode
            : 'CANDIDATE_VALIDATION_FAILED';
        scope.fail(errorCode);
      }
      const report = {
        kind: 'RETAINED_VALIDATION_CHILD_PRE_FINAL',
        successClaim: false,
        result,
        errorCode,
        bootstrapContext: bootstrapReceipt,
        ...scope.summary(),
        outputAcknowledgmentStillRequired: true,
      };
      try {
        await scope.run(
          'STDOUT_ACK',
          () =>
            new Promise((resolve, reject) => {
              process.stdout.on('error', reject);
              process.stdout.write(JSON.stringify(report) + '\n', (e) =>
                e ? reject(e) : resolve()
              );
            }),
          { cleanup: true }
        );
      } catch {
        scope.fail('CANDIDATE_OUTPUT_FAILURE');
      }
      if (scope.released()) {
        scope.stop();
        return result && scope.failures.length === 0 ? 0 : 75;
      } else {
        scope.fail('CANDIDATE_OWNERSHIP_HOLD');
        return 75;
      }
    }

    return { validateRetained, runValidationChild };
  })();
  return {
    ...reads,
    ...io,
    ...manifest,
    ...owned,
    ...copy,
    ...writes,
    ...requests,
    ...validation,
  };
}
export function createTrackedIo({ LIMITS, need, STORAGE }) {
  async function tracked(supervisor, kind, timeout, start, abort = () => {}) {
    const id = supervisor.beginOp(kind, timeout, abort);
    let error = null,
      value;
    try {
      value = await start();
    } catch (e) {
      error = e;
    }
    const timely = supervisor.settleOp(id, error);
    if (error) throw error;
    if (!timely) {
      const e = Error('LATE_IO');
      e.safeCode = 'LATE_IO';
      throw e;
    }
    return value;
  }
  async function capacitySample(supervisor, fs) {
    const r = await tracked(supervisor, 'CAPACITY', LIMITS.capacityMs, () =>
      Promise.allSettled(
        [
          () => fs.statfs(STORAGE.external.path, { bigint: true }),
          () => fs.statfs(STORAGE.internal.path, { bigint: true }),
          () => fs.stat(STORAGE.external.path, { bigint: true }),
          () => fs.stat(STORAGE.internal.path, { bigint: true }),
        ].map((read) => Promise.resolve().then(read))
      )
    );
    if (r.some((x) => x.status !== 'fulfilled')) {
      supervisor.fail('CAPACITY_ERROR');
      throw Error('CAPACITY');
    }
    const [a, b, ad, bd] = r.map((x) => x.value);
    if (
      ad.dev !== BigInt(STORAGE.external.device) ||
      bd.dev !== BigInt(STORAGE.internal.device) ||
      a.bavail * a.bsize <= BigInt(STORAGE.stopBytesEach) ||
      b.bavail * b.bsize <= BigInt(STORAGE.stopBytesEach)
    ) {
      supervisor.fail('CAPACITY_FLOOR_OR_DEVICE');
      throw Error('CAPACITY');
    }
    return {
      externalFree: Number(a.bavail * a.bsize),
      internalFree: Number(b.bavail * b.bsize),
    };
  }
  class PrivateStore {
    constructor(
      supervisor,
      { root, fs, sample, AbortControllerImpl = AbortController }
    ) {
      this.s = supervisor;
      this.root = root;
      this.fs = fs;
      this.sample = sample;
      this.AbortControllerImpl = AbortControllerImpl;
      this.files = [];
    }
    async write(name, body) {
      need(
        [
          'stdout.private.txt',
          'stderr.private.txt',
          'recipe.private.json',
          'RESULT.json',
        ].includes(name),
        'PRIVATE_NAME'
      );
      need(this.s.storageHealthy(), 'LATCHED_STORAGE_FAILURE');
      const bytes = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8');
      need(this.s.reserve(bytes.length), 'FILES_BYTES_LIMIT');
      await this.sample();
      need(this.s.storageHealthy(), 'LATCHED_STORAGE_FAILURE');
      need(this.s.now() < this.s.horizon, 'ABSOLUTE_HORIZON');
      const abort = new this.AbortControllerImpl();
      await tracked(
        this.s,
        'PRIVATE_WRITE',
        LIMITS.ioMs,
        () =>
          this.fs.writeFile(this.root + '/' + name, bytes, {
            flag: 'wx',
            mode: 0o600,
            signal: abort.signal,
          }),
        () => abort.abort()
      );
      this.files.push({ name, bytes: bytes.length });
      await this.sample();
    }
  }
  async function acknowledgedOutput(supervisor, stream, body, sample) {
    const bytes = Buffer.from(body, 'utf8');
    need(bytes.length <= 2048, 'ACK_BYTES');
    stream.on?.('error', () => supervisor.fail('STDOUT_STREAM_ERROR'));
    await sample();
    const timely = await tracked(
      supervisor,
      'STDOUT_ACK',
      LIMITS.stdoutAckMs,
      () =>
        new Promise((resolve, reject) => {
          try {
            stream.write(bytes, (e) => (e ? reject(e) : resolve()));
          } catch (e) {
            reject(e);
          }
        })
    );
    supervisor.acknowledged = true;
    const after = await sample();
    supervisor.finalCapacity = after !== false;
    return timely;
  }

  return { tracked, capacitySample, PrivateStore, acknowledgedOutput };
}
