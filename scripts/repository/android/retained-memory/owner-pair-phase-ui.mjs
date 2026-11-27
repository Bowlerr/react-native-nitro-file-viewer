import { nodesFromXml } from './hierarchy.mjs';

const PHASE_PREFIX = 'NFV_OWNER_PHASE ';
const TERMINAL_PREFIX = 'NFV_OWNER_TERMINAL ';
const BUTTONS = Object.freeze({
  refresh: 'Refresh owner counters',
  acknowledge: 'Acknowledge owner phase',
});
function check(ok, message) { if (!ok) throw new Error(message); }
function integer(value) {
  return Number.isSafeInteger(value) && value >= 0;
}
function marker(nodes, prefix) {
  const values = nodes.flatMap(node =>
    [node['content-desc'], node.text].filter(value =>
      typeof value === 'string' && value.startsWith(prefix)));
  check(values.length <= 1, 'ambiguous owner phase marker');
  if (values.length === 0) return null;
  const raw = values[0].slice(prefix.length);
  check(raw.length > 0 && raw.length <= 4096, 'invalid owner marker length');
  const parsed = JSON.parse(raw);
  check(JSON.stringify(parsed) === raw, 'noncanonical owner marker');
  return parsed;
}
function button(nodes, label) {
  const matches = nodes.filter(node => node['content-desc'] === label);
  check(matches.length === 1, `missing or ambiguous ${label} control`);
  const node = matches[0];
  check(node.enabled === 'true' && node.clickable === 'true',
    `disabled ${label} control`);
  const match = /^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/u.exec(node.bounds ?? '');
  check(match !== null, `invalid ${label} bounds`);
  const [left, top, right, bottom] = match.slice(1).map(Number);
  check([left, top, right, bottom].every(integer) &&
    right > left && bottom > top && right <= 100_000 && bottom <= 100_000,
  `invalid ${label} tap target`);
  return { x: left + Math.floor((right - left) / 2),
    y: top + Math.floor((bottom - top) / 2) };
}

// Pure parse only. The caller must bind the result to its registered run,
// process, APK and phase before taking a memory sample or tapping anything.
export function parseOwnerPairPhaseUi(xml) {
  const nodes = nodesFromXml(xml);
  const failures = nodes.flatMap(node => [node.text, node['content-desc']]
    .filter(value => typeof value === 'string' && /^Failed: [A-Z0-9_]{1,64}$/u.test(value)));
  check(failures.length === 0, 'owner diagnostic app reported failure');
  const boundary = marker(nodes, PHASE_PREFIX);
  const terminal = marker(nodes, TERMINAL_PREFIX);
  check(!(boundary !== null && terminal !== null),
    'owner phase and terminal markers coexist');
  if (boundary === null) return { boundary: null, terminal, controls: null };
  return {
    boundary,
    terminal: null,
    controls: {
      refresh: button(nodes, BUTTONS.refresh),
      acknowledge: button(nodes, BUTTONS.acknowledge),
    },
  };
}
