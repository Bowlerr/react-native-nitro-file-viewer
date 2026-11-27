import { spawn } from 'node:child_process';
export const DEFAULT_LIMITS = Object.freeze({
  runtimeMs: 300000,
  termGraceMs: 2000,
  closeGraceMs: 5000,
  absoluteMs: 720000,
  ioMs: 10000,
  capacityMs: 2000,
  stdoutAckMs: 5000,
  stdoutBytes: 2097152,
  stderrBytes: 262144,
  recipeBytes: 131072,
  filesBytes: 3145728,
  stopBytesEach: 1000000000,
});
const need = (ok, code) => {
  if (!ok) {
    const e = Error(code);
    e.safeCode = code;
    throw e;
  }
};
export function expectedExitResult(actualExit, signal, expectedExit) {
  need([0, 1].includes(expectedExit), 'EXPECTED_EXIT_DOMAIN');
  const accepted = signal === null && actualExit === expectedExit;
  return {
    actualExitCode: actualExit,
    actualExitSignal: signal,
    expectedExitCode: expectedExit,
    accepted,
    logicalSupervisorExitCode: accepted
      ? 0
      : Number.isInteger(actualExit) && actualExit !== 0
        ? actualExit
        : 75,
  };
}
export const LIFECYCLE_TRACE_LIMIT = 128;
const traceErrorCode = (e) => {
  try {
    return typeof e?.code === 'string' && /^[A-Z0-9_]{1,64}$/.test(e.code)
      ? e.code
      : null;
  } catch {
    return null;
  }
};
export class Supervisor {
  constructor({
    now,
    probeGroup,
    signal,
    onHold = () => {},
    startAt,
    limits = DEFAULT_LIMITS,
  }) {
    need(
      typeof now === 'function' &&
        typeof probeGroup === 'function' &&
        typeof signal === 'function',
      'SUPERVISOR_CALLBACKS'
    );
    need(
      Object.keys(limits).sort().join(',') ===
        Object.keys(DEFAULT_LIMITS).sort().join(',') &&
        Object.values(limits).every((v) => Number.isSafeInteger(v) && v > 0),
      'SUPERVISOR_LIMITS'
    );
    this.limits = Object.freeze({ ...limits });
    this.now = now;
    this.probeGroup = probeGroup;
    this.signal = signal;
    this.onHold = onHold;
    this.start = startAt ?? now();
    this.horizon = this.start + this.limits.absoluteMs;
    this.pid = null;
    this.closed = true;
    this.stdoutClosed = true;
    this.stderrClosed = true;
    this.groupAbsent = true;
    this.exit = null;
    this.childStart = null;
    this.termAt = null;
    this.killAt = null;
    this.failures = [];
    this.signals = [];
    this.ops = new Map();
    this.completed = [];
    this.nextOp = 1;
    this.reservedBytes = 0;
    this.listeners = new Set();
    this.acknowledged = false;
    this.finalCapacity = false;
    this.holdNotified = false;
    this.errorDetails = [];
    this.errorDetailOverflow = false;
    this.rawExitCode = null;
    this.rawExitSignal = null;
    this.expectedExitCode = null;
    this.exitEventSeen = false;
    this.lifecycleRecords = [];
    this.lifecycleSequence = 0;
    this.lifecycleDropped = 0;
    this.lifecycleOverflow = false;
    this.presentProbeCount = 0;
    this.lastPresentIndex = -1;
    this.workMs = null;
    this.firstPhysicalSettlement = null;
    this.launchClaimed = false;
  }
  lifecycleState() {
    return {
      pid: this.pid,
      group: this.pid === null ? null : -this.pid,
      exitEventSeen: this.exitEventSeen,
      rawExitCode: this.rawExitCode,
      rawExitSignal: this.rawExitSignal,
      expectedExitCode: this.expectedExitCode,
      logicalExitCode: this.exit,
      closed: this.closed,
      stdoutClosed: this.stdoutClosed,
      stderrClosed: this.stderrClosed,
      groupAbsent: this.groupAbsent,
    };
  }
  recordLifecycle(
    event,
    before,
    {
      at = this.now(),
      observedAt = at,
      outcome = null,
      signal = null,
      rawExitCode = null,
      rawExitSignal = null,
      expectedExitCode = null,
      logicalExitCode = null,
      rawCloseCode = null,
      errorCode = null,
    } = {},
    replaceIndex = -1
  ) {
    // Diagnostics only: bounded storage never changes process control, deadlines or failure semantics.
    const record = {
      sequence: ++this.lifecycleSequence,
      event,
      at,
      elapsedAt: at - this.start,
      observedAt,
      observedElapsedAt: observedAt - this.start,
      ownedPid: this.pid,
      ownedGroup: this.pid === null ? null : -this.pid,
      before: { ...before },
      outcome,
      signal,
      rawExitCode,
      rawExitSignal,
      expectedExitCode,
      logicalExitCode,
      rawCloseCode,
      errorCode,
    };
    if (replaceIndex >= 0 && replaceIndex < this.lifecycleRecords.length) {
      this.lifecycleRecords[replaceIndex] = record;
      return replaceIndex;
    }
    if (this.lifecycleRecords.length < LIFECYCLE_TRACE_LIMIT) {
      this.lifecycleRecords.push(record);
      return this.lifecycleRecords.length - 1;
    }
    this.lifecycleOverflow = true;
    this.lifecycleDropped = Math.min(
      Number.MAX_SAFE_INTEGER,
      this.lifecycleDropped + 1
    );
    return -1;
  }
  recordPresentProbe(before, at, observedAt) {
    this.presentProbeCount++;
    if (this.presentProbeCount === 1)
      this.recordLifecycle('GROUP_PRESENT_FIRST', before, {
        at,
        observedAt,
        outcome: 'PRESENT',
      });
    else
      this.lastPresentIndex = this.recordLifecycle(
        'GROUP_PRESENT_LAST',
        before,
        { at, observedAt, outcome: 'PRESENT' },
        this.lastPresentIndex
      );
  }
  lifecycleSnapshot() {
    return {
      kind: 'BOUNDED_MONOTONIC_LIFECYCLE_TRACE',
      version: 1,
      clock: 'performance.now milliseconds',
      callerStart: this.start,
      capacity: LIFECYCLE_TRACE_LIMIT,
      eventSequence: this.lifecycleSequence,
      presentProbeCount: this.presentProbeCount,
      overflow: this.lifecycleOverflow,
      droppedRecords: this.lifecycleDropped,
      overflowMeaning:
        'TIMING_EVIDENCE_INCOMPLETE_NOT_A_PROCESS_CONTROL_OVERRIDE',
      records: this.lifecycleRecords
        .slice()
        .sort((a, b) => a.sequence - b.sequence)
        .map((r) => ({ ...r, before: { ...r.before } })),
    };
  }
  fail(code) {
    if (!this.failures.includes(code)) this.failures.push(code);
    this.changed();
  }
  observePhysicalSettlement() {
    if (
      this.pid === null ||
      !this.childSettled() ||
      this.firstPhysicalSettlement !== null
    )
      return;
    const observedAt = this.now(),
      workDeadline = this.childStart + this.workMs;
    this.firstPhysicalSettlement = {
      observedAt,
      callerElapsedAt: observedAt - this.start,
      childElapsedAt: observedAt - this.childStart,
      workDeadline,
      withinWorkDeadline: observedAt < workDeadline,
      closed: this.closed,
      stdoutClosed: this.stdoutClosed,
      stderrClosed: this.stderrClosed,
      groupAbsent: this.groupAbsent,
      rootExitObserved: this.exitEventSeen,
    };
    if (!this.firstPhysicalSettlement.withinWorkDeadline)
      this.fail('PHASE_WORK_TIMEOUT');
  }
  processState() {
    if (this.pid === null) return 'NOT_STARTED';
    if (this.childSettled())
      return this.ops.size
        ? 'CHILD_SETTLED_WAITING_IO'
        : this.failures.length
          ? 'SETTLED_REJECTED'
          : 'SETTLED';
    if (this.failures.length) return 'STOPPING_OR_HOLD';
    return this.exitEventSeen ? 'DRAINING_GROUP_AND_PIPES' : 'ROOT_OWNED';
  }
  changed() {
    this.observePhysicalSettlement();
    if (this.failures.length && !this.released() && !this.holdNotified) {
      this.holdNotified = true;
      this.onHold(this.snapshot());
    }
    for (const f of [...this.listeners]) f();
  }
  claimLaunch() {
    need(!this.launchClaimed && this.pid === null, 'SINGLE_OWNED_LAUNCH');
    this.launchClaimed = true;
  }
  arm(pid, expectedExitCode = 0, workMs = this.limits.runtimeMs) {
    need(
      this.pid === null && Number.isSafeInteger(pid) && pid > 0,
      'SINGLE_OWNED_ROOT'
    );
    need(
      [0, 1].includes(expectedExitCode) &&
        Number.isSafeInteger(workMs) &&
        workMs > 0 &&
        workMs <= this.limits.runtimeMs,
      'CHILD_CONTRACT'
    );
    const before = this.lifecycleState();
    this.pid = pid;
    this.expectedExitCode = expectedExitCode;
    this.workMs = workMs;
    this.childStart = this.now();
    this.closed = false;
    this.stdoutClosed = false;
    this.stderrClosed = false;
    this.groupAbsent = false;
    this.recordLifecycle('ARM', before, {
      at: this.childStart,
      expectedExitCode,
    });
    this.changed();
  }
  spawnFailed() {
    this.fail('SPAWN_ERROR');
    if (!this.pid) {
      this.closed = true;
      this.stdoutClosed = true;
      this.stderrClosed = true;
      this.groupAbsent = true;
    }
    this.changed();
  }
  pipeError(which) {
    this.fail(which === 'stdout' ? 'STDOUT_PIPE_ERROR' : 'STDERR_PIPE_ERROR');
  }
  pipeClose(which) {
    this.recordLifecycle(
      which === 'stdout' ? 'STDOUT_CLOSE' : 'STDERR_CLOSE',
      this.lifecycleState()
    );
    if (which === 'stdout') this.stdoutClosed = true;
    else this.stderrClosed = true;
    this.changed();
  }
  childExit(
    code,
    signal,
    { rawExitCode = code, expectedExitCode = this.expectedExitCode } = {}
  ) {
    const before = this.lifecycleState();
    this.rawExitCode = rawExitCode;
    this.rawExitSignal = signal;
    this.expectedExitCode = expectedExitCode;
    this.exitEventSeen = true;
    this.recordLifecycle('ROOT_EXIT', before, {
      rawExitCode,
      rawExitSignal: signal,
      expectedExitCode,
      logicalExitCode: code,
    });
    this.exit = code;
    this.exitSignal = signal;
    if (code !== 0) this.fail('CHILD_EXIT');
    this.changed();
  }
  childClose(rawCloseCode = null) {
    this.recordLifecycle('CHILD_CLOSE', this.lifecycleState(), {
      rawCloseCode,
    });
    this.closed = true;
    this.changed();
  }
  childSettled() {
    return (
      (this.pid === null || this.exitEventSeen) &&
      this.closed &&
      this.stdoutClosed &&
      this.stderrClosed &&
      this.groupAbsent
    );
  }
  released() {
    return this.childSettled() && this.ops.size === 0;
  }
  wait(test) {
    if (test()) return Promise.resolve();
    return new Promise((resolve) => {
      const f = () => {
        if (test()) {
          this.listeners.delete(f);
          resolve();
        }
      };
      this.listeners.add(f);
    });
  }
  beginOp(kind, ms, abort = () => {}) {
    const id = this.nextOp++,
      at = this.now();
    const op = {
      id,
      kind,
      at,
      deadline: Math.min(at + ms, this.horizon),
      abort,
      abortRequested: false,
      timedOut: false,
    };
    this.ops.set(id, op);
    this.changed();
    return id;
  }
  settleOp(id, error) {
    const op = this.ops.get(id);
    if (!op) {
      this.fail('UNKNOWN_IO_SETTLEMENT');
      return false;
    }
    const timely =
      !op.timedOut && this.now() < op.deadline && this.now() < this.horizon;
    if (!timely) this.fail('LATE_' + op.kind + '_SETTLEMENT');
    if (error) this.fail(op.kind + '_ERROR');
    if (this.completed.length < 1024)
      this.completed.push({
        id,
        kind: op.kind,
        startedAt: op.at,
        deadline: op.deadline,
        settledAt: this.now(),
        timely,
        error: !!error,
        abortRequested: op.abortRequested,
      });
    else this.fail('OP_LEDGER_OVERFLOW');
    this.ops.delete(id);
    this.changed();
    return timely && !error;
  }
  reserve(bytes) {
    if (
      !Number.isSafeInteger(bytes) ||
      bytes < 0 ||
      this.reservedBytes + bytes > this.limits.filesBytes
    ) {
      this.fail('FILES_BYTES_LIMIT');
      return false;
    }
    this.reservedBytes += bytes;
    return true;
  }
  storageHealthy() {
    return !this.failures.some((c) =>
      /^(?:CAPACITY|ABSOLUTE|FILES_BYTES|LATE_|PRIVATE_WRITE|SETUP_IO|OWNED_)/.test(
        c
      )
    );
  }
  recordErrorDetail(operation, ownedGroup, requestedSignal, at, error) {
    if (this.errorDetails.length >= 16) {
      this.errorDetailOverflow = true;
      this.fail('ERROR_DETAIL_OVERFLOW');
      return;
    }
    const fields = {},
      omittedFields = [];
    for (const key of ['name', 'code', 'errno', 'syscall']) {
      let value;
      try {
        value = error?.[key];
      } catch {
        fields[key] = null;
        omittedFields.push(key);
        continue;
      }
      if (value === undefined) {
        fields[key] = null;
        continue;
      }
      if (
        value === null ||
        typeof value === 'boolean' ||
        (typeof value === 'number' && Number.isSafeInteger(value)) ||
        (typeof value === 'string' &&
          value.length <= 64 &&
          /^[A-Za-z0-9_.:+-]*$/.test(value))
      )
        fields[key] = value;
      else {
        fields[key] = null;
        omittedFields.push(key);
      }
    }
    this.errorDetails.push({
      operation,
      ownedGroup: Number.isSafeInteger(ownedGroup) ? ownedGroup : null,
      requestedSignal:
        requestedSignal === 'SIGTERM' || requestedSignal === 'SIGKILL'
          ? requestedSignal
          : null,
      at: Number.isFinite(at) ? at : null,
      error: fields,
      omittedFields,
    });
  }
  send(which) {
    if (this.groupAbsent || !this.pid) return;
    this.signals.push({ signal: which, at: this.now() });
    const before = this.lifecycleState(),
      at = this.signals[this.signals.length - 1].at;
    this.recordLifecycle('SIGNAL_ATTEMPT', before, { at, signal: which });
    try {
      this.signal(-this.pid, which);
      this.recordLifecycle('SIGNAL_RESULT', before, {
        at,
        observedAt: this.now(),
        signal: which,
        outcome: 'SENT',
      });
    } catch (e) {
      this.recordLifecycle('SIGNAL_RESULT', before, {
        at,
        observedAt: this.now(),
        signal: which,
        outcome: e?.code === 'ESRCH' ? 'ABSENT' : 'ERROR',
        errorCode: traceErrorCode(e),
      });
      if (e?.code === 'ESRCH') this.groupAbsent = true;
      else {
        this.recordErrorDetail(
          'OWNED_SIGNAL',
          -this.pid,
          which,
          this.signals[this.signals.length - 1].at,
          e
        );
        this.fail('SIGNAL_ERROR');
      }
    }
  }
  tick() {
    const t = this.now();
    // No capacity or IO operation is awaited here; escalation always gets a turn.
    // An unreaped root already holds ownership. Only its exit callback authorizes
    // residual-group checks; probing earlier can sample an exiting-member window.
    if (this.pid && this.exitEventSeen && !this.groupAbsent) {
      const before = this.lifecycleState();
      try {
        if (this.probeGroup(-this.pid) === false) {
          this.recordLifecycle('GROUP_ABSENT_FIRST', before, {
            at: t,
            observedAt: this.now(),
            outcome: 'ABSENT',
          });
          this.groupAbsent = true;
        } else this.recordPresentProbe(before, t, this.now());
      } catch (e) {
        this.recordLifecycle('GROUP_PROBE_ERROR', before, {
          at: t,
          observedAt: this.now(),
          outcome: 'ERROR',
          errorCode: traceErrorCode(e),
        });
        this.recordErrorDetail('GROUP_PROBE', -this.pid, null, t, e);
        this.fail('GROUP_PROBE_ERROR');
      }
    }
    if (t >= this.horizon) this.fail('ABSOLUTE_HORIZON');
    if (
      this.childStart !== null &&
      !this.childSettled() &&
      t - this.childStart >= this.limits.runtimeMs
    )
      this.fail('CHILD_WORK_TIMEOUT');
    if (
      this.childStart !== null &&
      !this.childSettled() &&
      t - this.childStart >= this.workMs
    )
      this.fail('PHASE_WORK_TIMEOUT');
    for (const op of this.ops.values()) {
      if (
        !this.storageHealthy() &&
        ['PRIVATE_WRITE', 'SETUP_IO'].includes(op.kind) &&
        !op.abortRequested
      ) {
        op.abortRequested = true;
        try {
          op.abort();
        } catch {
          this.fail('ABORT_REQUEST_ERROR');
        }
      }
      if (t >= op.deadline && !op.timedOut) {
        op.timedOut = true;
        this.fail(op.kind + '_TIMEOUT');
        if (!op.abortRequested) {
          op.abortRequested = true;
          try {
            op.abort();
          } catch {
            this.fail('ABORT_REQUEST_ERROR');
          }
        }
      }
    }
    if (this.exitEventSeen && this.closed && !this.groupAbsent)
      this.fail('RESIDUAL_GROUP');
    if (this.failures.length && !this.childSettled()) {
      if (this.termAt === null) {
        this.termAt = t;
        this.send('SIGTERM');
      }
      if (t - this.termAt >= this.limits.termGraceMs && this.killAt === null) {
        this.killAt = t;
        this.send('SIGKILL');
      }
      if (t - this.termAt >= this.limits.termGraceMs + this.limits.closeGraceMs)
        this.fail('CHILD_SETTLEMENT_TIMEOUT');
    }
    this.changed();
  }
  snapshot() {
    return {
      processState: this.processState(),
      workMs: this.workMs,
      firstPhysicalSettlement: this.firstPhysicalSettlement
        ? { ...this.firstPhysicalSettlement }
        : null,
      ownership: this.released() ? 'RELEASEABLE' : 'HOLD',
      pid: this.pid,
      exitCode: this.exit,
      exitSignal: this.exitSignal ?? null,
      elapsedMs: this.now() - this.start,
      absoluteMs: this.limits.absoluteMs,
      childSettled: this.childSettled(),
      closed: this.closed,
      stdoutClosed: this.stdoutClosed,
      stderrClosed: this.stderrClosed,
      groupAbsent: this.groupAbsent,
      pendingOperations: [...this.ops.values()].map(
        ({ id, kind, deadline, abortRequested, timedOut }) => ({
          id,
          kind,
          deadline,
          abortRequested,
          timedOut,
        })
      ),
      completedOperations: [...this.completed],
      failures: [...this.failures],
      signals: [...this.signals],
      errorDetails: this.errorDetails.map((x) => ({
        ...x,
        error: { ...x.error },
        omittedFields: [...x.omittedFields],
      })),
      errorDetailOverflow: this.errorDetailOverflow,
      lifecycleTrace: this.lifecycleSnapshot(),
      reservedBytes: this.reservedBytes,
      horizonPassed: this.now() >= this.horizon,
    };
  }
  canSucceed() {
    return (
      this.released() &&
      this.firstPhysicalSettlement?.withinWorkDeadline === true &&
      this.exit === 0 &&
      this.failures.length === 0 &&
      this.acknowledged &&
      this.finalCapacity &&
      this.now() < this.horizon
    );
  }
}

export function attachChild(
  sup,
  request,
  { spawnImpl = spawn, sandbox, runRoot } = {}
) {
  need(
    typeof sandbox === 'string' &&
      sandbox.startsWith('/') &&
      typeof runRoot === 'string' &&
      runRoot.startsWith('/') &&
      Array.isArray(request.argv) &&
      request.argv.length > 0 &&
      request.argv.every((x) => typeof x === 'string') &&
      typeof request.profile === 'string' &&
      request.profile.startsWith('/') &&
      typeof request.cwd === 'string' &&
      request.cwd.startsWith('/'),
    'OWNED_LAUNCH'
  );
  need(
    Number.isSafeInteger(request.workMs) &&
      request.workMs > 0 &&
      request.workMs <= sup.limits.runtimeMs &&
      [0, 1].includes(request.expectedExit),
    'OWNED_CHILD_CONTRACT'
  );
  sup.claimLaunch();
  const stdout = [],
    stderr = [];
  let outBytes = 0,
    errBytes = 0,
    child,
    rawExit = null,
    rawSignal = null,
    closeCode = null,
    seenExit = false;
  const state = () => ({
    actualExitCode: rawExit,
    actualExitSignal: rawSignal,
    actualCloseCode: closeCode,
    exitEventSeen: seenExit,
    expectedExitCode: request.expectedExit,
  });
  try {
    child = spawnImpl(
      sandbox,
      ['-D', 'MODE_ROOT=' + runRoot, '-f', request.profile, ...request.argv],
      {
        cwd: request.cwd,
        env: request.env,
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );
  } catch {
    sup.spawnFailed();
    return {
      state,
      buffers: () => ({
        stdout: Buffer.alloc(0),
        stderr: Buffer.alloc(0),
        outBytes,
        errBytes,
      }),
    };
  }
  // Async spawn errors must still wait for the actual pipe and child close events.
  sup.closed = false;
  sup.stdoutClosed = !child.stdout;
  sup.stderrClosed = !child.stderr;
  sup.groupAbsent = !child.pid;
  if (child.pid) sup.arm(child.pid, request.expectedExit, request.workMs);
  else sup.changed();
  const collect = (which, limit, chunks, b) => {
    if (which === 'stdout') outBytes += b.length;
    else errBytes += b.length;
    const size = which === 'stdout' ? outBytes : errBytes;
    if (size > limit)
      sup.fail(which === 'stdout' ? 'STDOUT_LIMIT' : 'STDERR_LIMIT');
    else chunks.push(b);
  };
  child.stdout?.on('data', (b) =>
    collect('stdout', sup.limits.stdoutBytes, stdout, b)
  );
  child.stderr?.on('data', (b) =>
    collect('stderr', sup.limits.stderrBytes, stderr, b)
  );
  child.stdout?.on('error', () => sup.pipeError('stdout'));
  child.stderr?.on('error', () => sup.pipeError('stderr'));
  child.stdout?.on('close', () => sup.pipeClose('stdout'));
  child.stderr?.on('close', () => sup.pipeClose('stderr'));
  child.on('error', () => sup.fail('SPAWN_ERROR'));
  child.on('exit', (actual, signal) => {
    seenExit = true;
    rawExit = actual;
    rawSignal = signal;
    const r = expectedExitResult(actual, signal, request.expectedExit);
    sup.childExit(r.logicalSupervisorExitCode, signal, {
      rawExitCode: actual,
      expectedExitCode: request.expectedExit,
    });
  });
  child.on('close', (actual) => {
    closeCode = actual;
    sup.childClose(actual);
  });
  return {
    child,
    state,
    buffers: () => ({
      stdout: Buffer.concat(stdout),
      stderr: Buffer.concat(stderr),
      outBytes,
      errBytes,
    }),
  };
}
