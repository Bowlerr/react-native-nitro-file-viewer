import assert from 'node:assert/strict';
import test from 'node:test';
import { createOwnerPairPhaseLiveHooks } from '../scripts/repository/android/retained-memory/owner-pair-phase-live-hooks.mjs';

const escape = value => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
const node = (label, attributes = '') =>
  `<node text="" content-desc="${escape(label)}" ${attributes}/>`;
const button = (label, bounds) => node(label,
  `clickable="true" enabled="true" bounds="${bounds}"`);
const hierarchy = state => `<hierarchy>${state.terminal
  ? node(`NFV_OWNER_TERMINAL ${JSON.stringify(state.terminal)}`)
  : [node(`NFV_OWNER_PHASE ${JSON.stringify(state.boundary)}`),
    button('Refresh owner counters', '[10,20][50,60]'),
    button('Acknowledge owner phase', '[60,20][100,60]')].join('')
}</hierarchy>`;

function harness({ phase = 'ready', cycle = 1, refreshUpdates = true,
  pid = 11 } = {}) {
  const runId = 'fresh_owner_pair';
  const expected = {
    runId, arm: 'public-wrapper', cycle, phase,
    packageName: 'nitrofileviewer.example.ownershippaired',
    bindings: {
      hostApkSha256: 'a'.repeat(64), packageSha256: 'b'.repeat(64),
      fixtureSha256: 'c'.repeat(64), sourceManifestSha256: 'd'.repeat(64),
    },
    process: { pid: 11, uid: 10001, startTicks: 123,
      moduleInitializedAtElapsedRealtimeMs: 5000 },
  };
  const state = {
    boundary: {
      control: { runId, arm: expected.arm, cycle, phase,
        awaitingAck: true, processId: pid,
        processStartedAtElapsedRealtimeMs: 5000 },
      snapshot: { arm: expected.arm, cycle, phase, processId: pid,
        processStartedAtElapsedRealtimeMs: 5000,
        capturedAtMonotonicMs: 20_000,
        unmountedAtMonotonicMs: phase === 'closed' ? 10_000 : null,
        stable: true, invalid: false, counters: {} },
    },
    terminal: null,
  };
  const commands = [];
  const client = { text: async args => {
    commands.push(args);
    if (args[0] === 'exec-out') return hierarchy(state);
    if (args.join(' ') === 'shell input tap 30 40') {
      if (refreshUpdates) state.boundary.snapshot.capturedAtMonotonicMs += 100;
      return '';
    }
    if (args.join(' ') === 'shell input tap 80 40') {
      if (cycle === 6 && phase === 'closed') {
        state.terminal = {
          schemaVersion: 1, status: 'complete', diagnosticOnly: true,
          releaseAcceptance: false, runId, arm: expected.arm,
          processId: pid, processStartedAtElapsedRealtimeMs: 5000,
          completedAtMonotonicMs: state.boundary.snapshot.capturedAtMonotonicMs + 1,
        };
      }
      return '';
    }
    throw new Error('unexpected synthetic command');
  } };
  let time = 0;
  const hooks = createOwnerPairPhaseLiveHooks({
    client, now: () => time, pause: async ms => { time += ms; },
  });
  return { expected, state, commands, hooks };
}

test('live hooks hold, refresh once, then ACK a recorded phase', async () => {
  const f = harness();
  await f.hooks.awaitHeldPhase(f.expected);
  assert.equal(f.commands.filter(command => command[0] === 'shell').length, 0);
  const after = await f.hooks.readBoundary(f.expected);
  assert.equal(after.snapshot.capturedAtMonotonicMs, 20_100);
  assert.equal(f.commands.filter(command => command[0] === 'shell').length, 1);
  assert.equal(await f.hooks.acknowledge(f.expected,
    { boundary: { after } }), true);
  assert.equal(f.commands.filter(command => command[0] === 'shell').length, 2);
  await assert.rejects(f.hooks.acknowledge(f.expected,
    { boundary: { after } }), /acknowledged/u);
});

test('final ACK requires the separate terminal root-capture marker', async () => {
  const f = harness({ phase: 'closed', cycle: 6 });
  await f.hooks.awaitHeldPhase(f.expected);
  const after = await f.hooks.readBoundary(f.expected);
  await f.hooks.acknowledge(f.expected, { boundary: { after } });
  const marker = f.hooks.terminalMarker();
  assert.equal(marker.status, 'complete');
  assert.equal(marker.releaseAcceptance, false);
  assert.ok(marker.completedAtMonotonicMs > after.snapshot.capturedAtMonotonicMs);
});

test('foreign process cannot be refreshed or acknowledged', async () => {
  const f = harness({ pid: 12 });
  await assert.rejects(f.hooks.awaitHeldPhase(f.expected), /foreign owner/u);
  await assert.rejects(f.hooks.readBoundary(f.expected), /not held/u);
  assert.equal(f.commands.filter(command => command[0] === 'shell').length, 0);
});

test('stale refresh times out without issuing ACK', async () => {
  const f = harness({ refreshUpdates: false });
  await assert.rejects(f.hooks.readBoundary(f.expected), /wait expired/u);
  assert.equal(f.commands.filter(command => command[0] === 'shell').length, 1);
});
