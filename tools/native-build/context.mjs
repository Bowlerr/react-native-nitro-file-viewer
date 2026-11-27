import fs from 'node:fs';
import fsp from 'node:fs/promises';
import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
export async function readContextWithReceipt(
  pin,
  {
    fsImpl = fsp,
    ownerUid = process.getuid(),
    now = () => performance.now(),
    onState = () => {},
  } = {}
) {
  if (
    !pin ||
    typeof pin.path !== 'string' ||
    !pin.path.startsWith('/') ||
    !Number.isSafeInteger(pin.bytes) ||
    pin.bytes < 1 ||
    pin.bytes > 65536 ||
    !/^[a-f0-9]{64}$/.test(pin.sha256)
  )
    throw Error('CONTEXT_PIN');
  const startedAt = now(),
    deadline = startedAt + 10000,
    pending = new Map(),
    operations = [],
    failures = [],
    errors = [],
    releaseWaiters = new Set();
  let next = 1,
    owned = false,
    h,
    body;
  const fail = (code) => {
    if (!failures.includes(code)) failures.push(code);
  };
  const snapshot = () => ({
    kind: 'BOUNDED_CONTEXT_BOOTSTRAP',
    contextPin: { ...pin },
    clock: 'performance.now milliseconds',
    startedAt,
    deadline,
    observedAt: now(),
    ownedReadDescriptors: owned ? 1 : 0,
    pendingOperations: [...pending.values()].map((x) => ({ ...x })),
    operations: operations.map((x) => ({ ...x })),
    failures: [...failures],
    released: !owned && pending.size === 0,
    timeoutDoesNotCancelPhysicalIo: true,
  });
  const publish = () => {
    try {
      onState(snapshot());
    } catch {
      fail('CONTEXT_OBSERVER_ERROR');
    }
    if (!owned && pending.size === 0) {
      for (const f of releaseWaiters) f();
      releaseWaiters.clear();
    }
  };
  const timeout = () => {
    if (now() >= deadline) fail('CONTEXT_IO_DEADLINE');
  };
  const timer = setInterval(() => {
    timeout();
    publish();
  }, 25);
  async function operation(kind, run, { cleanup = false } = {}) {
    timeout();
    if (!cleanup && failures.length) throw Error(failures[0]);
    if (next > 32) {
      fail('CONTEXT_LEDGER_OVERFLOW');
      throw Error('CONTEXT_LEDGER_OVERFLOW');
    }
    const record = { id: next++, kind, startedAt: now(), deadline };
    pending.set(record.id, record);
    publish();
    let value, error;
    try {
      value = await run();
    } catch (e) {
      error = e;
      fail('CONTEXT_' + kind + '_ERROR');
    }
    const settledAt = now(),
      timely = settledAt < deadline;
    pending.delete(record.id);
    operations.push({
      ...record,
      settledAt,
      timely,
      error: error
        ? { name: error.name ?? null, code: error.code ?? null }
        : null,
    });
    if (!timely) fail('CONTEXT_IO_DEADLINE');
    publish();
    if (error) throw error;
    if (!timely) throw Error('CONTEXT_IO_DEADLINE');
    return value;
  }
  try {
    await operation('OPEN', async () => {
      h = await fsImpl.open(
        pin.path,
        fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW
      );
      owned = true;
      h.once?.('close', () => {
        owned = false;
        publish();
      });
      publish();
      return h;
    });
    const a = await operation('STAT', () => h.stat());
    if (
      !a.isFile() ||
      a.size !== pin.bytes ||
      a.nlink !== 1 ||
      (a.mode & 511) !== 384 ||
      a.uid !== ownerUid
    )
      throw Error('CONTEXT_FILE');
    const buffer = Buffer.alloc(pin.bytes + 1);
    let used = 0;
    while (used < buffer.length) {
      const r = await operation('READ', () =>
        h.read(buffer, used, buffer.length - used, null)
      );
      if (
        !Number.isSafeInteger(r.bytesRead) ||
        r.bytesRead < 0 ||
        r.bytesRead > buffer.length - used
      )
        throw Error('CONTEXT_READ_COUNT');
      if (!r.bytesRead) break;
      used += r.bytesRead;
    }
    body = buffer.subarray(0, used);
    const b = await operation('FINAL_STAT', () => h.stat()),
      p = await operation('PATH_STAT', () => fsImpl.lstat(pin.path));
    if (
      body.length !== pin.bytes ||
      !p.isFile() ||
      p.isSymbolicLink() ||
      ['dev', 'ino', 'size', 'mtimeMs', 'ctimeMs', 'uid', 'mode', 'nlink'].some(
        (k) => a[k] !== b[k] || b[k] !== p[k]
      )
    )
      throw Error('CONTEXT_DRIFT');
    if (crypto.createHash('sha256').update(body).digest('hex') !== pin.sha256)
      throw Error('CONTEXT_HASH');
  } catch (error) {
    errors.push(error);
    fail(
      error.message === 'CONTEXT_IO_DEADLINE'
        ? 'CONTEXT_IO_DEADLINE'
        : 'CONTEXT_READ_FAILED'
    );
  } finally {
    if (h) {
      try {
        await operation(
          'CLOSE',
          async () => {
            await h.close();
            owned = false;
            publish();
          },
          { cleanup: true }
        );
      } catch (error) {
        errors.push(error);
      }
    }
    // A timeout or failed close is not evidence that the descriptor has gone.
    if (owned || pending.size)
      await new Promise((resolve) => releaseWaiters.add(resolve));
    timeout();
    publish();
    clearInterval(timer);
  }
  const receipt = snapshot();
  if (errors.length || failures.length) {
    const error =
      errors.length === 1
        ? errors[0]
        : new AggregateError(errors, 'CONTEXT_BOOTSTRAP_FAILED');
    error.contextReceipt = receipt;
    throw error;
  }
  return { config: JSON.parse(body.toString('utf8')), receipt };
}
export async function readContext(pin, options) {
  return (await readContextWithReceipt(pin, options)).config;
}
