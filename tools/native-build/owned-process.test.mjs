import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  Supervisor,
  DEFAULT_LIMITS,
  LIFECYCLE_TRACE_LIMIT,
  attachChild,
  expectedExitResult,
} from './owned-process.mjs';
function harness({
  expected = 0,
  workMs = 5000,
  limits = DEFAULT_LIMITS,
} = {}) {
  let time = 100,
    groupResult = false,
    signalError = null;
  const calls = { probe: [], signal: [], spawn: [] };
  const sup = new Supervisor({
    startAt: 90,
    limits,
    now: () => time,
    probeGroup: (g) => {
      calls.probe.push(g);
      if (groupResult instanceof Error) throw groupResult;
      return groupResult;
    },
    signal: (g, s) => {
      calls.signal.push([g, s]);
      if (signalError) throw signalError;
    },
  });
  const child = new EventEmitter();
  child.pid = 31001;
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  const request = {
    cwd: '/fixture/run',
    profile: '/fixture/profile.sb',
    argv: ['/fixture/node', '/fixture/child.cjs'],
    env: { LC_ALL: 'C' },
    expectedExit: expected,
    workMs,
  };
  const attached = attachChild(sup, request, {
    sandbox: '/fixture/sandbox-exec',
    runRoot: '/fixture/run',
    spawnImpl: (...args) => {
      calls.spawn.push(args);
      return child;
    },
  });
  return {
    sup,
    child,
    attached,
    calls,
    request,
    now: () => time,
    advance(n = 1) {
      time += n;
    },
    probe(value) {
      groupResult = value;
    },
    signalError(value) {
      signalError = value;
    },
    tick(n = 1) {
      time += n;
      sup.tick();
    },
    emit(event, { raw = expected, signal = null } = {}) {
      time++;
      if (event === 'exit') child.emit('exit', raw, signal);
      else if (event === 'close') child.emit('close', raw);
      else if (event === 'stdout') child.stdout.emit('close');
      else if (event === 'stderr') child.stderr.emit('close');
      else throw Error(event);
    },
  };
}
function complete(h) {
  for (const e of ['stdout', 'stderr', 'exit', 'close']) h.emit(e);
  h.probe(false);
  h.tick();
}
function allowFinal(h) {
  h.sup.acknowledged = true;
  h.sup.finalCapacity = true;
}
const fault = (code) =>
  Object.assign(new Error(code), { code, errno: -1, syscall: 'kill' });
function checkTrace(h) {
  const t = h.sup.snapshot().lifecycleTrace;
  assert(t.records.length <= LIFECYCLE_TRACE_LIMIT);
  for (let i = 0; i < t.records.length; i++) {
    const e = t.records[i];
    assert.equal(e.elapsedAt, e.at - t.callerStart);
    assert.equal(e.ownedPid, 31001);
    assert.equal(e.ownedGroup, -31001);
    if (i) assert(e.sequence > t.records[i - 1].sequence);
  }
  return t;
}
test('unreaped root itself holds ownership; routine group probes wait for exit notification', () => {
  const h = harness();
  h.probe(fault('EPERM'));
  h.tick();
  h.emit('stdout');
  h.emit('stderr');
  h.emit('close');
  h.tick();
  assert.equal(h.calls.probe.length, 0);
  assert.equal(h.calls.signal.length, 0);
  assert.deepEqual(h.sup.failures, []);
  assert(!h.sup.released());
  assert.equal(h.sup.firstPhysicalSettlement, null);
  h.emit('exit');
  h.probe(false);
  h.tick();
  allowFinal(h);
  assert(h.sup.canSucceed());
  assert.equal(h.calls.probe.length, 1);
});
test('observed pipe-before-exit order remains held until confirmed post-exit group absence', () => {
  const h = harness();
  h.emit('stdout');
  h.emit('stderr');
  assert(!h.sup.released());
  h.emit('exit');
  h.emit('close');
  assert(!h.sup.released());
  h.tick();
  allowFinal(h);
  assert(h.sup.canSucceed());
  assert.deepEqual(
    checkTrace(h).records.map((e) => e.event),
    [
      'ARM',
      'STDOUT_CLOSE',
      'STDERR_CLOSE',
      'ROOT_EXIT',
      'CHILD_CLOSE',
      'GROUP_ABSENT_FIRST',
    ]
  );
  assert(h.sup.firstPhysicalSettlement.withinWorkDeadline);
});
test('performed post-exit EPERM and signal EPERM remain fatal, never absence', () => {
  const h = harness();
  h.emit('exit');
  h.probe(fault('EPERM'));
  h.signalError(fault('EPERM'));
  h.tick();
  assert.deepEqual(h.sup.failures, ['GROUP_PROBE_ERROR', 'SIGNAL_ERROR']);
  assert.equal(h.sup.groupAbsent, false);
  assert.equal(h.calls.probe.length, 1);
  assert.equal(h.calls.signal.length, 1);
  for (const e of ['stdout', 'stderr', 'close']) h.emit(e);
  h.probe(false);
  h.tick();
  allowFinal(h);
  assert(h.sup.released());
  assert(!h.sup.canSucceed());
  assert(h.sup.errorDetails.every((e) => e.error.code === 'EPERM'));
});
test('a residual group is rejected and receives only owned-group stop escalation', () => {
  const h = harness();
  for (const e of ['exit', 'stdout', 'stderr', 'close']) h.emit(e);
  h.probe(true);
  h.tick();
  assert(h.sup.failures.includes('RESIDUAL_GROUP'));
  assert.deepEqual(h.calls.signal, [[-31001, 'SIGTERM']]);
  assert(!h.sup.released());
  h.tick(DEFAULT_LIMITS.termGraceMs);
  assert.deepEqual(h.calls.signal, [
    [-31001, 'SIGTERM'],
    [-31001, 'SIGKILL'],
  ]);
  h.probe(false);
  h.tick();
  allowFinal(h);
  assert(h.sup.released());
  assert(!h.sup.canSucceed());
});
test('expected nonzero raw status is separate from logical acceptance', () => {
  const h = harness({ expected: 1 });
  complete(h);
  allowFinal(h);
  assert(h.sup.canSucceed());
  assert.equal(h.attached.state().actualExitCode, 1);
  assert.equal(h.sup.exit, 0);
  const e = checkTrace(h).records.find((e) => e.event === 'ROOT_EXIT');
  assert.equal(e.rawExitCode, 1);
  assert.equal(e.expectedExitCode, 1);
  assert.equal(e.logicalExitCode, 0);
  assert.equal(expectedExitResult(1, null, 0).accepted, false);
  assert.equal(expectedExitResult(0, 'SIGTERM', 0).accepted, false);
});
test('phase timeout remains active before root reaping and does not require a group probe', () => {
  const h = harness({ workMs: 10 });
  h.tick(10);
  assert(h.sup.failures.includes('PHASE_WORK_TIMEOUT'));
  assert.equal(h.calls.probe.length, 0);
  assert.deepEqual(h.calls.signal, [[-31001, 'SIGTERM']]);
  h.tick(DEFAULT_LIMITS.termGraceMs);
  assert.equal(h.calls.signal.length, 2);
  complete(h);
  allowFinal(h);
  assert(h.sup.released());
  assert(!h.sup.canSucceed());
  assert.equal(h.sup.firstPhysicalSettlement.withinWorkDeadline, false);
});
test('owner cancellation retains ownership until actual root, pipes and group settle', () => {
  const h = harness();
  h.sup.fail('OWNER_INTERRUPT');
  h.tick();
  assert.equal(h.calls.signal.length, 1);
  h.emit('exit');
  h.probe(false);
  h.tick();
  assert(!h.sup.released());
  h.emit('close');
  h.emit('stdout');
  assert(!h.sup.released());
  h.emit('stderr');
  assert(h.sup.released());
  allowFinal(h);
  assert(!h.sup.canSucceed());
});
test('equality and late settlement are rejected in event callbacks without waiting for ticker', () => {
  for (const offset of [5000, 5001]) {
    const h = harness();
    h.emit('exit');
    h.probe(false);
    h.tick();
    h.emit('stdout');
    h.emit('close');
    h.advance(offset - (h.now() - h.sup.childStart) - 1);
    assert(!h.sup.failures.includes('PHASE_WORK_TIMEOUT'));
    h.emit('stderr');
    assert(h.sup.childSettled());
    assert(h.sup.failures.includes('PHASE_WORK_TIMEOUT'));
    assert.equal(h.sup.firstPhysicalSettlement.childElapsedAt, offset);
    allowFinal(h);
    assert(!h.sup.canSucceed());
  }
});
test('timely first child settlement cannot be overwritten by later I/O time', () => {
  const h = harness();
  complete(h);
  const first = h.sup.firstPhysicalSettlement;
  const id = h.sup.beginOp('PRIVATE_WRITE', 10000);
  h.advance(6000);
  h.sup.tick();
  assert.equal(h.sup.firstPhysicalSettlement, first);
  assert(!h.sup.failures.includes('PHASE_WORK_TIMEOUT'));
  assert(!h.sup.released());
  assert(h.sup.settleOp(id, null));
  allowFinal(h);
  assert(h.sup.canSucceed());
});
test('I/O deadline equality fails and the descriptor operation remains owned until settlement', () => {
  const h = harness();
  complete(h);
  const id = h.sup.beginOp('PRIVATE_WRITE', 10);
  h.tick(10);
  assert(h.sup.failures.includes('PRIVATE_WRITE_TIMEOUT'));
  assert(!h.sup.released());
  assert.equal(h.sup.settleOp(id, null), false);
  allowFinal(h);
  assert(h.sup.released());
  assert(!h.sup.canSucceed());
});
test('absolute deadline and acknowledgement requirements cannot be bypassed', () => {
  const h = harness();
  complete(h);
  assert(!h.sup.canSucceed());
  h.sup.acknowledged = true;
  assert(!h.sup.canSucceed());
  h.sup.finalCapacity = true;
  assert(h.sup.canSucceed());
  h.advance(h.sup.horizon - h.now());
  h.sup.tick();
  assert(h.sup.failures.includes('ABSOLUTE_HORIZON'));
  assert(!h.sup.canSucceed());
});
test('once group absence is confirmed, held pipes do not cause probes or signals', () => {
  const h = harness();
  h.emit('exit');
  h.emit('close');
  h.emit('stdout');
  h.tick();
  const n = h.calls.probe.length;
  assert(h.sup.groupAbsent);
  assert(!h.sup.released());
  h.sup.fail('OWNER_INTERRUPT');
  h.tick(DEFAULT_LIMITS.termGraceMs + 1);
  assert.equal(h.calls.probe.length, n);
  assert.equal(h.calls.signal.length, 0);
  h.emit('stderr');
  assert(h.sup.released());
});
function permutations(xs) {
  return xs.length
    ? xs.flatMap((v, i) =>
        permutations(xs.filter((_, j) => j !== i)).map((a) => [v, ...a])
      )
    : [[]];
}
test('all 24 callback orders are safe, with no probe before actual exit notification', () => {
  for (const order of permutations(['exit', 'stdout', 'stderr', 'close'])) {
    const h = harness();
    for (const e of order) {
      h.emit(e);
      h.tick();
      if (!h.sup.exitEventSeen) assert.equal(h.calls.probe.length, 0);
    }
    allowFinal(h);
    assert(h.sup.canSucceed(), order.join(','));
    checkTrace(h);
  }
});
test('bounded diagnostic overflow is explicit, observational and snapshot-isolated', () => {
  const h = harness();
  for (let i = 0; i < 2 * LIFECYCLE_TRACE_LIMIT; i++) h.emit('stdout');
  const t = checkTrace(h);
  assert(t.overflow);
  assert(t.droppedRecords > 0);
  assert.equal(t.records.length, LIFECYCLE_TRACE_LIMIT);
  assert.equal(h.calls.probe.length, 0);
  assert.equal(h.calls.signal.length, 0);
  assert.deepEqual(h.sup.failures, []);
  t.records[0].before.pid = 999;
  assert.notEqual(h.sup.snapshot().lifecycleTrace.records[0].before.pid, 999);
  complete(h);
  allowFinal(h);
  assert(h.sup.canSucceed());
});
test('single detached launch is fixed and a supervisor cannot be re-armed', () => {
  const h = harness();
  assert.equal(h.calls.spawn.length, 1);
  const [program, args, options] = h.calls.spawn[0];
  assert.equal(program, '/fixture/sandbox-exec');
  assert.deepEqual(args, [
    '-D',
    'MODE_ROOT=/fixture/run',
    '-f',
    '/fixture/profile.sb',
    '/fixture/node',
    '/fixture/child.cjs',
  ]);
  assert.equal(options.detached, true);
  assert.deepEqual(options.stdio, ['ignore', 'pipe', 'pipe']);
  assert.throws(
    () => h.sup.arm(99999),
    (e) => e.safeCode === 'SINGLE_OWNED_ROOT'
  );
});
test('launch boundary burns one shot before repeated or reentrant spawn callbacks', () => {
  const h = harness();
  assert.throws(
    () =>
      attachChild(h.sup, h.request, {
        sandbox: '/fixture/sandbox-exec',
        runRoot: '/fixture/run',
        spawnImpl: () => {
          throw Error('MUST_NOT_SPAWN');
        },
      }),
    (e) => e.safeCode === 'SINGLE_OWNED_LAUNCH'
  );
  assert.equal(h.calls.spawn.length, 1);
  const sup = new Supervisor({
      now: () => 0,
      probeGroup: () => false,
      signal: () => {},
    }),
    request = h.request;
  let calls = 0;
  const child = new EventEmitter();
  child.pid = 32001;
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  let options;
  options = {
    sandbox: '/fixture/sandbox-exec',
    runRoot: '/fixture/run',
    spawnImpl: () => {
      calls++;
      assert.throws(
        () => attachChild(sup, request, options),
        (e) => e.safeCode === 'SINGLE_OWNED_LAUNCH'
      );
      return child;
    },
  };
  attachChild(sup, request, options);
  assert.equal(calls, 1);
});
test('synchronous spawn failure cannot be replayed on the same supervisor', () => {
  const sup = new Supervisor({
      now: () => 0,
      probeGroup: () => false,
      signal: () => {},
    }),
    request = {
      cwd: '/fixture/run',
      profile: '/fixture/profile.sb',
      argv: ['/fixture/node'],
      env: {},
      expectedExit: 0,
      workMs: 10,
    };
  let calls = 0;
  const options = {
    sandbox: '/fixture/sandbox-exec',
    runRoot: '/fixture/run',
    spawnImpl: () => {
      calls++;
      throw Error('CONTROLLED_SPAWN_FAILURE');
    },
  };
  attachChild(sup, request, options);
  assert.equal(calls, 1);
  assert(sup.failures.includes('SPAWN_ERROR'));
  assert(sup.released());
  assert.throws(
    () => attachChild(sup, request, options),
    (e) => e.safeCode === 'SINGLE_OWNED_LAUNCH'
  );
  assert.equal(calls, 1);
});
