// Bounded UIAutomator XML subset parser. No XML entities are expanded externally.
// Parsing a closed acknowledgement does not prove capture timing or worker coverage.
const FIXTURES = new Set([
  'benchmark-text-5mb.txt',
  'benchmark-csv-100k.csv',
  'benchmark-pdf-10mb.pdf',
  'benchmark-document-50-pages.docx',
  'benchmark-spreadsheet-100k-cells.xlsx',
  'benchmark-presentation-100-slides.pptx',
]);
const BASE = ['result', 'run', 'fixture', 'cycles'];
const COUNTS = ['ready', 'clear_calls', 'unmounts'];
const CLEAN = [
  'fixture_cleanup_acks',
  'cache_zero_acks',
  'cleanup_failures',
  'errors',
];
const PROCESS = ['process_pid', 'process_started_ms'];
const BASELINE_STORES = ['staged_files','staged_bytes','staged_symlinks',
  'known_cache_files','known_cache_bytes','known_cache_symlinks'];
const SCHEMAS = {
  starting: ['result'],
  running: [...BASE, 'cycle', ...COUNTS, 'acknowledged_cycles'],
  baseline: [...BASE, ...COUNTS, ...CLEAN, ...PROCESS, ...BASELINE_STORES,
    'baseline_at_ms', 'acknowledged_cycles'],
  open: [...BASE, 'cycle', ...COUNTS, ...CLEAN, ...PROCESS,
    'sample_phase', 'opened_at_ms', 'acknowledged_cycles'],
  closed: [
    ...BASE,
    'cycle',
    ...COUNTS,
    ...CLEAN,
    ...PROCESS,
    'sample_phase',
    'closed_at_ms',
    'acknowledged_cycles',
  ],
  complete: [
    ...BASE,
    ...COUNTS,
    ...CLEAN,
    ...PROCESS,
    'warmup_cycles',
    'measured_cycles',
    'acknowledged_cycles',
    'duration_ms',
    'native_cleanup_scope',
  ],
};
const STRINGS = new Set([
  'result',
  'run',
  'fixture',
  'sample_phase',
  'native_cleanup_scope',
  'protocol',
]);
function requireValue(ok, message) {
  if (!ok) throw new Error(message);
}
function integer(value) {
  requireValue(/^(?:0|[1-9][0-9]*)$/u.test(value), 'malformed numeric field');
  const number = Number(value);
  requireValue(
    Number.isSafeInteger(number) && number >= 0,
    'unsafe numeric field'
  );
  return number;
}
// XML 1.0 permits tab/LF/CR in attribute text. Keep the existing narrower
// DEL exclusion; this remains a bounded XML subset, not a general XML parser.
function validXmlCodePoint(code) {
  return code !== 0x7f && (code === 9 || code === 10 || code === 13 ||
    code >= 0x20 && code <= 0xd7ff || code >= 0xe000 && code <= 0xfffd ||
    code >= 0x10000 && code <= 0x10ffff);
}
function validXmlText(value) {
  return Array.from(value).every(character => validXmlCodePoint(character.codePointAt(0)));
}
function decode(value) {
  const decoded = value.replace(/&([^;]*);/gu, (_, entity) => {
    const named = { quot: '"', apos: "'", lt: '<', gt: '>', amp: '&' };
    if (Object.hasOwn(named, entity)) return named[entity];
    requireValue(
      /^#(?:[0-9]+|x[0-9a-fA-F]+)$/u.test(entity),
      'unsupported XML entity'
    );
    const code = entity.startsWith('#x')
      ? Number.parseInt(entity.slice(2), 16)
      : Number(entity.slice(1));
    requireValue(
      Number.isInteger(code) && validXmlCodePoint(code),
      'invalid XML code point'
    );
    return String.fromCodePoint(code);
  });
  requireValue(
    validXmlText(decoded),
    'control character in XML attribute'
  );
  // Every original ampersand must belong to one recognized entity.
  requireValue(
    !value.replace(/&[^;]*;/gu, '').includes('&'),
    'malformed XML entity'
  );
  return decoded;
}
export function nodesFromXml(raw) {
  requireValue(
    typeof raw === 'string' &&
      Buffer.byteLength(raw, 'utf8') <= 2 * 1024 * 1024,
    'hierarchy is not bounded XML text'
  );
  requireValue(
    validXmlText(raw),
    'control character in XML'
  );
  let text = raw.trim();
  text = text.replace(/^<\?xml\s+[^<>?]*\?>\s*/u, '');
  const tokens = text.match(/<[^<>]*>/gu) ?? [];
  requireValue(
    tokens.length > 0 &&
      tokens.length <= 20_002 &&
      text.replace(/<[^<>]*>/gu, '').trim() === '',
    'malformed XML structure'
  );
  const stack = [],
    nodes = [];
  let roots = 0;
  for (const token of tokens) {
    const closing = /^<\/(node|hierarchy)\s*>$/u.exec(token);
    if (closing) {
      requireValue(stack.pop() === closing[1], 'mismatched XML closing tag');
      continue;
    }
    const open = /^<(node|hierarchy)(\s[^<>]*?)?\s*(\/?)>$/u.exec(token);
    requireValue(open, 'unsupported XML tag');
    const [, name, attributes = '', slash] = open;
    if (name === 'hierarchy') {
      requireValue(
        stack.length === 0 && roots === 0,
        'duplicate/nested hierarchy root'
      );
      roots += 1;
    } else
      requireValue(
        stack.length > 0 && stack[0] === 'hierarchy',
        'node outside hierarchy'
      );
    let rest = attributes;
    const attrs = Object.create(null);
    let count = 0;
    while (rest.trim()) {
      const attr =
        /^\s+([A-Za-z_][A-Za-z0-9_.:-]*)\s*=\s*(?:"([^"<>]*)"|'([^'<>]*)')/u.exec(
          rest
        );
      requireValue(attr && ++count <= 64, 'malformed XML attribute');
      requireValue(!Object.hasOwn(attrs, attr[1]), 'duplicate XML attribute');
      attrs[attr[1]] = decode(attr[2] ?? attr[3]);
      rest = rest.slice(attr[0].length);
    }
    if (name === 'node') nodes.push(attrs);
    if (!slash) stack.push(name);
  }
  requireValue(
    roots === 1 && stack.length === 0 && nodes.length <= 10_000,
    'incomplete XML hierarchy'
  );
  return nodes;
}
function fieldsFromLine(line, expected, ownershipDiagnostic) {
  requireValue(
    line.length <= 8192 && /^NFV_LIFECYCLE /u.test(line) &&
      !/[^\x20-\x7e]/u.test(line),
    'malformed lifecycle line'
  );
  const tokens = line.split(' ');
  tokens.shift();
  const fields = {};
  for (const token of tokens) {
    const match = /^([a-z][a-z0-9_]*)=([A-Za-z0-9_.:-]+)$/u.exec(token);
    requireValue(
      match && !Object.hasOwn(fields, match[1]),
      'malformed or duplicate lifecycle field'
    );
    fields[match[1]] = match[2];
  }
  requireValue(fields.result !== 'failed', 'host reported failed');
  let schema = SCHEMAS[fields.result];
  if (schema && ownershipDiagnostic && fields.result !== 'starting') {
    schema = [...schema.filter(key => !['warmup_cycles', 'measured_cycles'].includes(key)), 'protocol'];
    if (fields.result === 'complete') schema.push('diagnostic_cycles');
  }
  requireValue(
    schema &&
      JSON.stringify(Object.keys(fields).sort()) ===
        JSON.stringify([...schema].sort()),
    'unexpected lifecycle result or field schema'
  );
  if (fields.result === 'starting') return fields;
  if (ownershipDiagnostic) requireValue(fields.protocol === 'ownership6', 'wrong ownership protocol');
  requireValue(
    fields.run === expected.runId && fields.fixture === expected.fixture,
    'foreign run or fixture'
  );
  for (const key of Object.keys(fields))
    if (!STRINGS.has(key)) fields[key] = integer(fields[key]);
  const cycles = ownershipDiagnostic ? 6 : 55;
  requireValue(fields.cycles === cycles, 'wrong cycle count');
  if (['running', 'open', 'closed'].includes(fields.result)) {
    requireValue(fields.cycle >= 1 && fields.cycle <= cycles, 'cycle out of range');
    requireValue(
      fields.acknowledged_cycles === fields.cycle - 1,
      'inconsistent acknowledged cycles'
    );
    const expectedCount =
      fields.result === 'closed' ? fields.cycle : fields.cycle - 1;
    requireValue(
      COUNTS.every((key) => fields[key] ===
        (fields.result === 'open' && key === 'ready' ? fields.cycle : expectedCount)),
      'inconsistent lifecycle counters'
    );
  }
  if (fields.result !== 'running') {
    const count = fields.result === 'baseline' ? 0 : fields.result === 'complete' ? cycles : fields.cycle - (fields.result === 'open' ? 1 : 0);
    requireValue(
      fields.fixture_cleanup_acks === count &&
        fields.cache_zero_acks === count &&
        fields.cleanup_failures === 0 &&
        fields.errors === 0,
      'cleanup/counter failure'
    );
    requireValue(fields.process_pid > 0, 'invalid process identity');
  }
  if (fields.result === 'baseline') {
    requireValue([...COUNTS,...BASELINE_STORES,'acknowledged_cycles'].every(key=>fields[key]===0), 'baseline is not empty');
    requireValue(fields.baseline_at_ms >= fields.process_started_ms, 'baseline predates process');
  }
  if (fields.result === 'closed' || fields.result === 'open') {
    requireValue(
      fields.sample_phase === (ownershipDiagnostic ? 'diagnostic' : fields.cycle <= 5 ? 'warmup' : 'measured'),
      'wrong sample phase'
    );
    requireValue(
      (fields.result === 'open' ? fields.opened_at_ms : fields.closed_at_ms) >= fields.process_started_ms,
      'boundary predates process'
    );
  }
  if (fields.result === 'complete') {
    requireValue(
      (ownershipDiagnostic ? fields.diagnostic_cycles === 6 :
        fields.warmup_cycles === 5 && fields.measured_cycles === 50) &&
        fields.acknowledged_cycles === cycles &&
        COUNTS.every((key) => fields[key] === cycles) &&
        fields.native_cleanup_scope === 'known_viewer_cache_dirs',
      'incomplete lifecycle totals'
    );
  }
  return fields;
}

export function parseRetainedHierarchy(raw, expected) {
  return parseHierarchy(raw, expected, false);
}

// Explicit protocol marker and fixed text workload prevent reinterpretation of
// a partial acceptance run as a completed short ownership diagnostic.
export function parseOwnershipDiagnosticHierarchy(raw, expected) {
  requireValue(expected?.fixture === 'benchmark-text-5mb.txt', 'ownership diagnostic requires registered text fixture');
  return parseHierarchy(raw, expected, true);
}

function parseHierarchy(raw, expected, ownershipDiagnostic) {
  requireValue(
    expected &&
      typeof expected.runId === 'string' &&
      /^[A-Za-z0-9_-]{1,64}$/u.test(expected.runId) &&
      FIXTURES.has(expected.fixture),
    'invalid expected identity'
  );
  const nodes = nodesFromXml(raw);
  const candidates = [];
  for (const node of nodes) {
    const visibleValues = [node.text, node['content-desc']].filter(
      (value) => value !== undefined && value !== ''
    );
    const values = visibleValues.filter((value) =>
      value.includes('NFV_LIFECYCLE')
    );
    const isResult = /^(?:[^:]+:id\/)?lifecycle-result$/u.test(
      node['resource-id'] ?? ''
    );
    if (!values.length && !isResult) continue;
    requireValue(
      isResult && values.length > 0 && new Set(visibleValues).size === 1,
      'conflicting or unlabelled lifecycle node'
    );
    candidates.push(values[0]);
  }
  if (!candidates.length) return null;
  requireValue(candidates.length === 1, 'ambiguous lifecycle nodes');
  const fields = fieldsFromLine(candidates[0], expected, ownershipDiagnostic);
  if (!['baseline', 'open', 'closed'].includes(fields.result)) return fields;
  const prefix = fields.result === 'baseline' ? 'NFV_BASELINE_ACK' : fields.result === 'open' ? 'NFV_OPEN_ACK' : 'NFV_SAMPLE_ACK';
  const label = fields.result === 'baseline'
    ? `${prefix} run=${fields.run} baseline_at_ms=${fields.baseline_at_ms}`
    : fields.result === 'open'
    ? `${prefix} run=${fields.run} cycle=${fields.cycle} opened_at_ms=${fields.opened_at_ms}`
    : `${prefix} run=${fields.run} cycle=${fields.cycle} closed_at_ms=${fields.closed_at_ms}`;
  const buttons = nodes.filter((node) =>
    [node.text, node['content-desc']].some((value) =>
      value?.includes(prefix)
    )
  );
  requireValue(
    buttons.length === 1,
    'missing or ambiguous acknowledgement button'
  );
  const button = buttons[0];
  const labels = [button.text, button['content-desc']].filter((value) =>
    value?.includes(prefix)
  );
  requireValue(
    labels.every((value) => value === label) &&
      button.enabled === 'true' &&
      button.clickable === 'true',
    'stale, conflicting or disabled acknowledgement button'
  );
  const bounds = /^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/u.exec(button.bounds ?? '');
  requireValue(bounds, 'invalid acknowledgement bounds');
  const [left, top, right, bottom] = bounds.slice(1).map(integer);
  requireValue(
    right > left && bottom > top,
    'nonpositive acknowledgement bounds'
  );
  return {
    ...fields,
    ack: {
      label,
      x: left + Math.floor((right - left) / 2),
      y: top + Math.floor((bottom - top) / 2),
    },
  };
}
