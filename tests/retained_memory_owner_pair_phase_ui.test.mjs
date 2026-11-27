import assert from 'node:assert/strict';
import test from 'node:test';
import { parseOwnerPairPhaseUi } from '../scripts/repository/android/retained-memory/owner-pair-phase-ui.mjs';

const escape = value => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
const node = (label, rest = '') =>
  `<node text="" content-desc="${escape(label)}" ${rest}/>`;
const xml = (...nodes) => `<hierarchy>${nodes.join('')}</hierarchy>`;
const control = (label, extra = '') => node(label,
  `clickable="true" enabled="true" bounds="[10,20][50,60]" ${extra}`);
const boundary = {
  control: { runId: 'fresh_owner_pair', arm: 'public-wrapper',
    cycle: 1, phase: 'ready', awaitingAck: true, processId: 11,
    processStartedAtElapsedRealtimeMs: 5000 },
  snapshot: { arm: 'public-wrapper', cycle: 1, phase: 'ready',
    processId: 11, processStartedAtElapsedRealtimeMs: 5000,
    capturedAtMonotonicMs: 20000, unmountedAtMonotonicMs: null,
    stable: true, invalid: false, counters: {} },
};
const phaseNode = () => node(`NFV_OWNER_PHASE ${JSON.stringify(boundary)}`);
const refresh = () => control('Refresh owner counters');
const acknowledge = () => control('Acknowledge owner phase');

test('phase UI parser returns one held marker and two bounded tap targets', () => {
  const result = parseOwnerPairPhaseUi(xml(phaseNode(), refresh(), acknowledge()));
  assert.deepEqual(result.boundary, boundary);
  assert.deepEqual(result.controls, {
    refresh: { x: 30, y: 40 }, acknowledge: { x: 30, y: 40 },
  });
  assert.equal(result.terminal, null);
});

test('phase UI parser distinguishes startup and terminal root-capture marker', () => {
  assert.deepEqual(parseOwnerPairPhaseUi(xml(node('Starting'))),
    { boundary: null, terminal: null, controls: null });
  const terminal = { schemaVersion: 1, status: 'complete', runId: 'fresh_owner_pair' };
  assert.deepEqual(parseOwnerPairPhaseUi(xml(node(
    `NFV_OWNER_TERMINAL ${JSON.stringify(terminal)}`))),
  { boundary: null, terminal, controls: null });
});

for (const [name, raw] of [
  ['duplicate phase marker', xml(phaseNode(), phaseNode(), refresh(), acknowledge())],
  ['missing refresh control', xml(phaseNode(), acknowledge())],
  ['duplicate ACK control', xml(phaseNode(), refresh(), acknowledge(), acknowledge())],
  ['disabled control', xml(phaseNode(), refresh(), node('Acknowledge owner phase',
    'clickable="true" enabled="false" bounds="[10,20][50,60]"'))],
  ['failed app', xml(node('Failed: READY_TIMEOUT'), phaseNode(), refresh(), acknowledge())],
  ['coexisting terminal', xml(phaseNode(), refresh(), acknowledge(),
    node('NFV_OWNER_TERMINAL {"status":"complete"}'))],
  ['noncanonical marker', xml(node('NFV_OWNER_PHASE { "control": 1 }'),
    refresh(), acknowledge())],
]) test(`${name} cannot be used for phase capture`, () => {
  assert.throws(() => parseOwnerPairPhaseUi(raw));
});
