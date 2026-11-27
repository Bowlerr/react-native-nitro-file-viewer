import fs from 'node:fs';
import fsp from 'node:fs/promises';
import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { Supervisor, DEFAULT_LIMITS, attachChild } from './owned-process.mjs';
import { createTrackedIo, createBoundedReads } from './native-helpers.mjs';
export function dispatchWhileOwned(ownerInterrupted, dispatch) {
  need(!ownerInterrupted, 'SUITE_OWNER_INTERRUPTED');
  return dispatch();
}

export const CASES = Object.freeze(
  [
    { id: 'normal', workMs: 5000 },
    { id: 'nonzero', workMs: 5000 },
    { id: 'timeout', workMs: 750 },
    { id: 'cancel', workMs: 5000 },
    { id: 'residual', workMs: 5000 },
    { id: 'held-pipe', workMs: 750 },
  ].map(Object.freeze)
);
const need = (ok, code) => {
    if (!ok) {
      const e = Error(code);
      e.safeCode = code;
      throw e;
    }
  },
  equal = (a, b) => JSON.stringify(a) === JSON.stringify(b),
  hash = (b) => crypto.createHash('sha256').update(b).digest('hex'),
  now = () => performance.now();
export function classifyCase(id, sup, raw, buffers, readDescriptors) {
  need(
    sup.childSettled() &&
      sup.ops.size === 0 &&
      readDescriptors === 0 &&
      raw.exitEventSeen,
    'CASE_OWNERSHIP'
  );
  need(buffers.outBytes === 0 && buffers.errBytes === 0, 'CASE_OUTPUT');
  const allowed = {
    'normal': [],
    'nonzero': [],
    'timeout': ['PHASE_WORK_TIMEOUT', 'CHILD_EXIT'],
    'cancel': ['OWNER_INTERRUPT', 'CHILD_EXIT'],
    'residual': ['RESIDUAL_GROUP'],
    'held-pipe': ['PHASE_WORK_TIMEOUT', 'RESIDUAL_GROUP'],
  }[id];
  need(
    allowed && sup.failures.every((f) => allowed.includes(f)),
    'UNEXPECTED_CASE_FAILURE'
  );
  if (id === 'normal' || id === 'nonzero') {
    need(
      sup.failures.length === 0 &&
        raw.actualExitCode === (id === 'nonzero' ? 1 : 0) &&
        raw.actualExitSignal === null &&
        sup.firstPhysicalSettlement?.withinWorkDeadline === true,
      'NORMAL_CASE_RESULT'
    );
  } else {
    const required = {
      'timeout': 'PHASE_WORK_TIMEOUT',
      'cancel': 'OWNER_INTERRUPT',
      'residual': 'RESIDUAL_GROUP',
      'held-pipe': 'PHASE_WORK_TIMEOUT',
    }[id];
    need(
      sup.failures.includes(required) &&
        sup.signals.some((s) => s.signal === 'SIGTERM'),
      'EXPECTED_REJECTION_MISSING'
    );
    if (id === 'timeout' || id === 'cancel')
      need(
        raw.actualExitSignal === 'SIGTERM' ||
          raw.actualExitSignal === 'SIGKILL',
        'EXPECTED_STOP_SIGNAL'
      );
    else
      need(
        raw.actualExitCode === 0 && raw.actualExitSignal === null,
        'ROOT_EXIT_RESULT'
      );
    if (id === 'timeout' || id === 'held-pipe')
      need(
        sup.firstPhysicalSettlement?.withinWorkDeadline === false,
        'TIMEOUT_ACCEPTED'
      );
  }
  need(!sup.lifecycleOverflow, 'TRACE_INCOMPLETE');
  return {
    id,
    matched: true,
    expectedSupervisorRejection: allowed.length > 0,
    supervisorFailures: [...sup.failures],
    noFailureWaiver: true,
  };
}
export function validateSuiteGrant(g, config) {
  const { C } = config;
  need(
    g?.kind === 'NFV_OWNED_LIFECYCLE_SUITE_ONE_USE_GRANT' &&
      g.executionApproved === true &&
      g.scopeAccepted === true,
    'DISABLED_OR_UNREVIEWED'
  );
  need(
    g.ownerThreadId === config.ownerThreadId &&
      g.runRoot === C.run &&
      g.maximumInvocations === 1 &&
      g.maximumTopLevelChildren === 6 &&
      g.maximumFixtureDescendants === 2 &&
      g.maximumPayloadBytes === 0,
    'SUITE_SCOPE'
  );
  need(
    equal(g.cases, CASES) &&
      equal(g.limits, DEFAULT_LIMITS) &&
      equal(g.storage, config.storage),
    'SUITE_POLICY'
  );
  need(
    equal(
      Object.keys(g.controlPins ?? {}).sort(),
      C.controlFiles.slice().sort()
    ) &&
      equal(Object.keys(g.toolPins ?? {}).sort(), [C.node, C.sandbox].sort()),
    'SUITE_CLOSURE'
  );
  return g;
}
export async function runIntegrationSuite(config, grantPath, bytes, sha) {
  need(
    config.bootstrapContext?.kind === 'BOUNDED_CONTEXT_BOOTSTRAP' &&
      config.bootstrapContext.released === true &&
      config.bootstrapContext.ownedReadDescriptors === 0 &&
      equal(config.bootstrapContext.pendingOperations, []) &&
      equal(config.bootstrapContext.failures, []),
    'PARENT_CONTEXT_UNSETTLED'
  );
  const { C } = config,
    limits = DEFAULT_LIMITS,
    start = now(),
    supers = [],
    outcomes = [];
  let active = null,
    attached = null,
    setup = false,
    sampling = null,
    scratchAt = -Infinity,
    ownerInterrupted = false;
  const { tracked, capacitySample, PrivateStore, acknowledgedOutput } =
    createTrackedIo({ LIMITS: limits, need, STORAGE: config.storage });
  const make = () => {
    const s = new Supervisor({
      startAt: start,
      now,
      limits,
      probeGroup: (g) => {
        try {
          process.kill(g, 0);
          return true;
        } catch (e) {
          if (e.code === 'ESRCH') return false;
          throw e;
        }
      },
      signal: (g, sig) => process.kill(g, sig),
    });
    supers.push(s);
    return s;
  };
  const first = make();
  active = first;
  const reads = createBoundedReads({ need });
  const op = (s, kind, body) => {
    const a = new AbortController();
    return tracked(
      s,
      kind,
      limits.ioMs,
      () => body(a.signal),
      () => a.abort()
    );
  };
  const sample = (s) => capacitySample(s, fsp);
  const directories = new Set([C.run, ...CASES.map((c) => C.run + '/' + c.id)]),
    fileNames = new Set([
      'stdout.private.txt',
      'stderr.private.txt',
      'recipe.private.json',
      'RESULT.json',
    ]);
  const audit = (s) =>
    op(s, 'OWNED_SCRATCH', async (signal) => {
      let count = 0,
        total = 0;
      async function visit(path, depth) {
        signal.throwIfAborted();
        need(++count <= 64 && depth <= 2, 'SUITE_OUTPUT_ENTRIES');
        const m = await fsp.lstat(path);
        need(
          !m.isSymbolicLink() &&
            m.uid === config.ownerUid &&
            m.dev === Number(config.storage.external.device) &&
            (await fsp.realpath(path)) === path,
          'SUITE_OUTPUT_IDENTITY'
        );
        if (m.isDirectory()) {
          need(
            directories.has(path) && (m.mode & 511) === 448,
            'SUITE_OUTPUT_DIRECTORY'
          );
          for (const name of await fsp.readdir(path))
            await visit(path + '/' + name, depth + 1);
        } else {
          need(
            m.isFile() &&
              m.nlink === 1 &&
              (m.mode & 511) === 384 &&
              fileNames.has(path.slice(path.lastIndexOf('/') + 1)),
            'SUITE_OUTPUT_FILE'
          );
          total += m.size;
          need(total <= limits.filesBytes, 'SUITE_OUTPUT_QUOTA');
        }
      }
      await visit(C.run, 0);
    });
  const stopSampling = async () => {
    if (sampling) await sampling;
    sampling = null;
  };
  const ownerSignal = () => {
    ownerInterrupted = true;
    for (const s of supers) s.fail('OWNER_INTERRUPT');
  };
  process.on('SIGINT', ownerSignal);
  process.on('SIGTERM', ownerSignal);
  const timer = setInterval(() => {
    for (const s of supers) s.tick();
  }, 50);
  const periodic = setInterval(() => {
    if (
      active &&
      !active.childSettled() &&
      active.failures.length === 0 &&
      !sampling
    ) {
      const s = active,
        due = now() - scratchAt >= 1000;
      if (due) scratchAt = now();
      sampling = (async () => {
        await sample(s);
        if (due && setup) await audit(s);
      })()
        .catch(() => s.fail('SUITE_SAMPLING_ERROR'))
        .finally(() => {
          sampling = null;
        });
    }
  }, 500);
  let exit = 75,
    issued,
    grant;
  try {
    const raw = await op(first, 'SETUP_IO', async (signal) => {
      need(
        Number.isSafeInteger(Number(bytes)) &&
          Number(bytes) > 0 &&
          Number(bytes) <= 65536 &&
          /^[a-f0-9]{64}$/.test(sha),
        'SUITE_GRANT_ARGUMENTS'
      );
      const stat = await fsp.lstat(grantPath);
      need(
        stat.isFile() &&
          !stat.isSymbolicLink() &&
          stat.uid === config.ownerUid &&
          stat.nlink === 1 &&
          (stat.mode & 511) === 384,
        'SUITE_GRANT_FILE'
      );
      const r = await reads.readBounded(grantPath, 65536, {
        signal,
        noFollow: true,
        observedIdentity: stat,
      });
      need(
        r.body.length === Number(bytes) && hash(r.body) === sha,
        'SUITE_GRANT_PIN'
      );
      return r.body;
    });
    grant = validateSuiteGrant(JSON.parse(raw), config);
    issued = Date.parse(grant.issuedAtUtc);
    need(
      issued <= Date.now() && Date.now() < issued + 120000,
      'SUITE_GRANT_EXPIRED'
    );
    await op(first, 'SETUP_IO', async (signal) => {
      for (const path of C.controlFiles) {
        signal.throwIfAborted();
        const p = grant.controlPins[path];
        need(
          p &&
            equal(Object.keys(p).sort(), ['bytes', 'sha256']) &&
            Number.isSafeInteger(p.bytes) &&
            p.bytes >= 0 &&
            p.bytes <= 65536 &&
            /^[a-f0-9]{64}$/.test(p.sha256),
          'SUITE_CONTROL_PIN'
        );
        await reads.readPin(
          { path, bytes: p.bytes, sha256: p.sha256 },
          { signal, noFollow: true }
        );
      }
    });
    await op(first, 'SETUP_IO', async (signal) => {
      for (const path of [C.node, C.sandbox]) {
        signal.throwIfAborted();
        const p = grant.toolPins[path],
          s = await fsp.stat(path);
        need(
          p?.path === path &&
            p.canonical === path &&
            (await fsp.realpath(path)) === path &&
            s.size === p.bytes &&
            s.dev === p.device &&
            s.ino === p.inode &&
            s.mtimeMs === p.mtimeMs &&
            s.uid === p.uid &&
            (s.mode & 511) === p.mode,
          'SUITE_TOOL_IDENTITY'
        );
        need(
          Number.isSafeInteger(p.bytes) &&
            p.bytes > 0 &&
            p.bytes <= 268435456 &&
            /^[a-f0-9]{64}$/.test(p.sha256),
          'SUITE_TOOL_PIN'
        );
        await reads.readPin(p, { signal });
      }
    });
    await op(first, 'SETUP_IO', async () => {
      const s = await fsp.lstat(C.prefix, { bigint: true }),
        identity = Object.fromEntries(
          ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs', 'uid'].map((k) => [
            k,
            String(s[k]),
          ])
        );
      need(
        s.isDirectory() &&
          !s.isSymbolicLink() &&
          Number(s.uid) === config.ownerUid &&
          (s.mode & 511n) === 448n &&
          (await fsp.realpath(C.prefix)) === C.prefix &&
          equal(identity, grant.prefixIdentity),
        'SUITE_PREFIX_IDENTITY'
      );
    });
    await sample(first);
    await op(first, 'SETUP_IO', async () => {
      for (const p of directories) await fsp.mkdir(p, { mode: 0o700 });
    });
    setup = true;
    await audit(first);
    for (let index = 0; index < CASES.length; index++) {
      if (ownerInterrupted) break;
      const c = CASES[index],
        s = index === 0 ? first : make();
      active = s;
      attached = null;
      let proof = null,
        cancel = null;
      const request = {
        id: c.id,
        cwd: C.run + '/' + c.id,
        profile: C.profile,
        argv: [C.node, C.fixture, c.id],
        env: { PATH: '/usr/bin:/bin', LC_ALL: 'C', LANG: 'C' },
        expectedExit: c.id === 'nonzero' ? 1 : 0,
        workMs: c.workMs,
      };
      try {
        await sample(s);
        await audit(s);
        need(
          !ownerInterrupted &&
            s.failures.length === 0 &&
            s.ops.size === 0 &&
            reads.openReadDescriptorCount() === 0 &&
            s.now() + limits.termGraceMs + limits.closeGraceMs + limits.ioMs <
              s.horizon,
          'SUITE_SPAWN_BARRIER'
        );
        if (index === 0)
          need(Date.now() < issued + 120000, 'SUITE_DISPATCH_EXPIRED');
        attached = dispatchWhileOwned(ownerInterrupted, () =>
          attachChild(s, request, {
            sandbox: C.sandbox,
            runRoot: C.run,
          })
        );
        if (c.id === 'cancel')
          cancel = setTimeout(() => {
            if (!s.childSettled()) s.fail('OWNER_INTERRUPT');
          }, 100);
        await s.wait(() => s.childSettled());
        if (cancel !== null) clearTimeout(cancel);
        await stopSampling();
        await s.wait(() => s.ops.size === 0);
        need(!ownerInterrupted, 'SUITE_OWNER_INTERRUPTED');
        proof = classifyCase(
          c.id,
          s,
          attached.state(),
          attached.buffers(),
          reads.openReadDescriptorCount()
        );
        await audit(s);
      } catch (e) {
        s.fail(e.safeCode ?? 'SUITE_CASE_ERROR');
      } finally {
        if (cancel !== null) clearTimeout(cancel);
        await s.wait(() => s.childSettled());
        await stopSampling();
        await s.wait(() => s.ops.size === 0);
      }
      const b = attached?.buffers() ?? {
          stdout: Buffer.alloc(0),
          stderr: Buffer.alloc(0),
          outBytes: 0,
          errBytes: 0,
        },
        rawState = attached?.state() ?? {};
      const store = new PrivateStore(s, {
        root: C.run + '/' + c.id,
        fs: fsp,
        sample: () => sample(s),
      });
      await store.write('stdout.private.txt', b.stdout);
      await store.write('stderr.private.txt', b.stderr);
      await store.write(
        'recipe.private.json',
        JSON.stringify({ request, proof }, null, 2) + '\n'
      );
      await store.write(
        'RESULT.json',
        JSON.stringify(
          {
            kind: 'OWNED_INTEGRATION_CASE_PRE_FINAL',
            successClaim: false,
            actualCallerExitRequired: true,
            rawState,
            proof,
            snapshot: s.snapshot(),
          },
          null,
          2
        ) + '\n'
      );
      await audit(s);
      await acknowledgedOutput(
        s,
        process.stdout,
        JSON.stringify({
          kind: 'OWNED_CASE_PRE_FINAL',
          id: c.id,
          expectedResultMatched: proof !== null,
          failures: s.failures,
          ownership: s.snapshot().ownership,
        }) + '\n',
        async () => {
          try {
            return await sample(s);
          } catch {
            return false;
          }
        }
      );
      await s.wait(() => s.released());
      if (ownerInterrupted || !proof) break;
      classifyCase(c.id, s, rawState, b, reads.openReadDescriptorCount());
      outcomes.push(proof);
    }
    exit = outcomes.length === CASES.length ? 0 : 75;
  } catch (e) {
    active.fail(e.safeCode ?? 'SUITE_FAILURE');
  } finally {
    clearInterval(periodic);
    await stopSampling();
    for (const s of supers) await s.wait(() => s.released());
    await reads.waitForReadDescriptorClosure();
    clearInterval(timer);
    process.removeListener('SIGINT', ownerSignal);
    process.removeListener('SIGTERM', ownerSignal);
  }
  return exit === 0 &&
    !ownerInterrupted &&
    reads.openReadDescriptorCount() === 0 &&
    supers.every(
      (s) =>
        s.released() && s.acknowledged && s.finalCapacity && s.now() < s.horizon
    )
    ? 0
    : 75;
}
