import assert from 'node:assert/strict';
import test from 'node:test';
import { parseRetainedHierarchy as parse, parseOwnershipDiagnosticHierarchy as parseOwnership } from '../scripts/repository/android/retained-memory/hierarchy.mjs';
const expected = {
  runId: 'synthetic-run',
  fixture: 'benchmark-document-50-pages.docx',
};
const escape = (value) =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;');
const node = (attrs) =>
  '<node ' +
  Object.entries(attrs)
    .map(([key, value]) => `${key}="${escape(value)}"`)
    .join(' ') +
  '/>';
const closed = {
  result: 'closed',
  run: expected.runId,
  fixture: expected.fixture,
  cycle: 6,
  cycles: 55,
  sample_phase: 'measured',
  closed_at_ms: 11000,
  process_pid: 123,
  process_started_ms: 1,
  acknowledged_cycles: 5,
  ready: 6,
  clear_calls: 6,
  unmounts: 6,
  fixture_cleanup_acks: 6,
  cache_zero_acks: 6,
  cleanup_failures: 0,
  errors: 0,
};
const line = (fields) =>
  'NFV_LIFECYCLE ' +
  Object.entries(fields)
    .map(([k, v]) => `${k}=${v}`)
    .join(' ');
const label = (fields) =>
  `NFV_SAMPLE_ACK run=${fields.run} cycle=${fields.cycle} closed_at_ms=${fields.closed_at_ms}`;
const resultNode = (fields) =>
  node({
    'resource-id': 'lifecycle-result',
    'text': line(fields),
    'content-desc': line(fields),
  });
const button = (fields = closed, overrides = {}) =>
  node({
    'content-desc': label(fields),
    'enabled': 'true',
    'clickable': 'true',
    'bounds': '[0,10][100,50]',
    ...overrides,
  });
const xml = (content) =>
  '<?xml version="1.0" encoding="UTF-8"?><hierarchy rotation="0">' +
  content +
  '</hierarchy>';
const hierarchy = (fields = closed, ack = button(fields)) =>
  xml(resultNode(fields) + ack);

const ownershipExpected = { ...expected, fixture: 'benchmark-text-5mb.txt' };
const ownershipClosed = { ...closed, fixture: ownershipExpected.fixture,
  protocol: 'ownership6', cycles: 6, sample_phase: 'diagnostic' };
const ownershipComplete = {
  result: 'complete', run: expected.runId, fixture: ownershipExpected.fixture,
  protocol: 'ownership6', cycles: 6, diagnostic_cycles: 6, acknowledged_cycles: 6,
  ready: 6, clear_calls: 6, unmounts: 6, fixture_cleanup_acks: 6, cache_zero_acks: 6,
  cleanup_failures: 0, errors: 0, process_pid: 123, process_started_ms: 1,
  duration_ms: 100_000, native_cleanup_scope: 'known_viewer_cache_dirs',
};

test('ownership protocol parses six-cycle diagnostic boundary and true terminal only', () => {
  assert.equal(parseOwnership(hierarchy(ownershipClosed), ownershipExpected).sample_phase, 'diagnostic');
  assert.deepEqual(parseOwnership(hierarchy(ownershipComplete, ''), ownershipExpected), ownershipComplete);
  assert.throws(() => parse(hierarchy(ownershipClosed), ownershipExpected));
  assert.throws(() => parse(hierarchy(ownershipComplete, ''), ownershipExpected));
  assert.throws(() => parseOwnership(hierarchy(), expected), /registered text fixture/u);
});

for (const [name, changes] of [
  ['legacy count', { cycles: 55 }], ['wrong marker', { protocol: 'ownership5' }],
  ['acceptance phase', { sample_phase: 'measured' }], ['warmup phase', { sample_phase: 'warmup' }],
  ['seventh cycle', { cycle: 7 }], ['missing cleanup', { cache_zero_acks: 5 }],
]) test('ownership boundary rejects ' + name, () => {
  assert.throws(() => parseOwnership(hierarchy({ ...ownershipClosed, ...changes }), ownershipExpected));
});

for (const [name, changes] of [
  ['partial counter', { acknowledged_cycles: 5 }], ['wrong total', { diagnostic_cycles: 5 }],
  ['missing unmount', { unmounts: 5 }], ['cleanup failure', { cleanup_failures: 1 }],
  ['legacy warmup', { warmup_cycles: 5 }], ['legacy measured', { measured_cycles: 50 }],
  ['product error', { errors: 1 }],
]) test('ownership terminal rejects ' + name, () => {
  assert.throws(() => parseOwnership(hierarchy({ ...ownershipComplete, ...changes }, ''), ownershipExpected));
});

test('ownership host cannot omit its marker or add acceptance fields', () => {
  const { protocol, ...missing } = ownershipComplete;
  assert.throws(() => parseOwnership(hierarchy(missing, ''), ownershipExpected));
  assert.throws(() => parse(hierarchy({ ...closed, cycles: 6 }), { ...expected, cycles: 6, ownershipDiagnostic: true }));
});

function baselineHierarchy(overrides={}) {
  const fields={result:'baseline',run:expected.runId,fixture:expected.fixture,cycles:55,
    baseline_at_ms:100,process_pid:123,process_started_ms:1,staged_files:0,staged_bytes:0,
    staged_symlinks:0,known_cache_files:0,known_cache_bytes:0,known_cache_symlinks:0,
    acknowledged_cycles:0,ready:0,clear_calls:0,unmounts:0,fixture_cleanup_acks:0,
    cache_zero_acks:0,cleanup_failures:0,errors:0,...overrides};
  return hierarchy(fields,button(fields,{'content-desc':`NFV_BASELINE_ACK run=${fields.run} baseline_at_ms=${fields.baseline_at_ms}`}));
}
test('baseline represents an empty pre-cycle host with its own ACK identity',()=>{
  const value=parse(baselineHierarchy(),expected);
  assert.equal(value.result,'baseline');
  assert.equal(value.ack.label,'NFV_BASELINE_ACK run=synthetic-run baseline_at_ms=100');
});
for(const key of ['staged_files','staged_bytes','staged_symlinks','known_cache_files','known_cache_bytes','known_cache_symlinks','ready','acknowledged_cycles'])
  test('baseline rejects nonzero '+key,()=>assert.throws(()=>parse(baselineHierarchy({[key]:1}),expected)));

function openHierarchy(overrides = {}, ackOverrides = {}) {
  const { closed_at_ms, ...base } = closed;
  const fields = { ...base, result: 'open', opened_at_ms: closed_at_ms,
    clear_calls: 5, unmounts: 5, fixture_cleanup_acks: 5, cache_zero_acks: 5,
    ...overrides };
  return hierarchy(fields, button(fields, {
    'content-desc': `NFV_OPEN_ACK run=${fields.run} cycle=${fields.cycle} opened_at_ms=${fields.opened_at_ms}`,
    ...ackOverrides,
  }));
}
test('open barrier validates ready content before cleanup and binds ACK timestamp', () => {
  const value = parse(openHierarchy(), expected);
  assert.equal(value.result, 'open');
  assert.equal(value.ready, 6);
  assert.equal(value.unmounts, 5);
  assert.equal(value.ack.label, 'NFV_OPEN_ACK run=synthetic-run cycle=6 opened_at_ms=11000');
});
for (const [name, fields, ack] of [
  ['early unmount', {unmounts: 6}, {}],
  ['missing readiness', {ready: 5}, {}],
  ['foreign timestamp', {}, {'content-desc':'NFV_OPEN_ACK run=synthetic-run cycle=6 opened_at_ms=11001'}],
  ['disabled control', {}, {enabled:'false'}],
  ['wrong boundary key', {closed_at_ms: 11000}, {}],
]) test('open barrier rejects ' + name, () => assert.throws(() => parse(openHierarchy(fields, ack), expected)));

test('closed fields remain snake_case numbers and button yields center coordinates', () => {
  const parsed = parse(hierarchy(), expected);
  assert.deepEqual(parsed, {
    ...closed,
    ack: { label: label(closed), x: 50, y: 30 },
  });
});
test('absent lifecycle returns null and exact starting returns only result', () => {
  assert.equal(parse(xml(node({ text: 'unrelated' })), expected), null);
  assert.deepEqual(parse(hierarchy({ result: 'starting' }, ''), expected), {
    result: 'starting',
  });
});
test('running counters are validated against previous acknowledged cycle', () => {
  const fields = {
    result: 'running',
    run: expected.runId,
    fixture: expected.fixture,
    cycle: 3,
    cycles: 55,
    ready: 2,
    clear_calls: 2,
    unmounts: 2,
    acknowledged_cycles: 2,
  };
  assert.deepEqual(parse(hierarchy(fields, ''), expected), fields);
  assert.throws(() => parse(hierarchy({ ...fields, ready: 3 }, ''), expected));
});
test('complete requires exact 5 warmup, 50 measured and 55 complete counters', () => {
  const fields = {
    result: 'complete',
    run: expected.runId,
    fixture: expected.fixture,
    cycles: 55,
    warmup_cycles: 5,
    measured_cycles: 50,
    acknowledged_cycles: 55,
    ready: 55,
    clear_calls: 55,
    unmounts: 55,
    fixture_cleanup_acks: 55,
    cache_zero_acks: 55,
    cleanup_failures: 0,
    errors: 0,
    process_pid: 123,
    process_started_ms: 1,
    duration_ms: 800000,
    native_cleanup_scope: 'known_viewer_cache_dirs',
  };
  assert.deepEqual(parse(hierarchy(fields, ''), expected), fields);
  for (const change of [
    { measured_cycles: 49 },
    { warmup_cycles: 6 },
    { ready: 54 },
    { errors: 1 },
    { native_cleanup_scope: 'all' },
  ])
    assert.throws(() =>
      parse(hierarchy({ ...fields, ...change }, ''), expected)
    );
});
test('warmup/measured boundary is exact', () => {
  const fields = {
    ...closed,
    cycle: 5,
    sample_phase: 'warmup',
    acknowledged_cycles: 4,
    ready: 5,
    clear_calls: 5,
    unmounts: 5,
    fixture_cleanup_acks: 5,
    cache_zero_acks: 5,
  };
  assert.equal(parse(hierarchy(fields), expected).sample_phase, 'warmup');
  assert.throws(() =>
    parse(hierarchy({ ...fields, sample_phase: 'measured' }), expected)
  );
  assert.throws(() =>
    parse(hierarchy({ ...closed, sample_phase: 'warmup' }), expected)
  );
});
test('foreign run or fixture and invalid expected identity are rejected', () => {
  for (const change of [
    { run: 'other' },
    { fixture: 'benchmark-text-5mb.txt' },
  ])
    assert.throws(() => parse(hierarchy({ ...closed, ...change }), expected));
  for (const identity of [
    null,
    {},
    { ...expected, runId: 'bad space' },
    { ...expected, fixture: 'unknown' },
  ])
    assert.throws(() => parse(hierarchy(), identity));
});
test('failed and unknown results never return accepted fields', () => {
  for (const result of ['failed', 'idle', 'unknown'])
    assert.throws(() => parse(hierarchy({ ...closed, result }), expected));
});
test('unknown missing duplicate and malformed fields fail', () => {
  const missing = { ...closed };
  delete missing.errors;
  assert.throws(() => parse(hierarchy(missing), expected));
  assert.throws(() => parse(hierarchy({ ...closed, extra: 1 }), expected));
  for (const suffix of [' errors=0', ' malformed', ' errors=0=1', ' ']) {
    const text = line(closed) + suffix;
    assert.throws(() =>
      parse(
        xml(node({ 'resource-id': 'lifecycle-result', text }) + button()),
        expected
      )
    );
  }
});
test('all numeric fields reject negative fractional unsafe and noncanonical numbers', () => {
  for (const value of ['-1', '1.5', 'NaN', '9007199254740992', '01', '1e3'])
    assert.throws(() =>
      parse(hierarchy({ ...closed, closed_at_ms: value }), expected)
    );
});
test('cleanup counters cycle counts and process clocks fail closed', () => {
  for (const change of [
    { cycles: 50 },
    { cycle: 0 },
    { cycle: 56 },
    { acknowledged_cycles: 6 },
    { ready: 5 },
    { clear_calls: 5 },
    { unmounts: 5 },
    { cache_zero_acks: 5 },
    { fixture_cleanup_acks: 5 },
    { cleanup_failures: 1 },
    { errors: 1 },
    { process_pid: 0 },
    { process_started_ms: 12000 },
  ])
    assert.throws(() => parse(hierarchy({ ...closed, ...change }), expected));
});
test('same-node repeated content is allowed but conflicting content is rejected', () => {
  assert.equal(parse(hierarchy(), expected).result, 'closed');
  assert.throws(() =>
    parse(
      xml(
        node({
          'resource-id': 'lifecycle-result',
          'text': line(closed),
          'content-desc': line({ ...closed, cycle: 7 }),
        }) + button()
      ),
      expected
    )
  );
  assert.throws(() =>
    parse(
      xml(
        node({
          'resource-id': 'lifecycle-result',
          'text': 'unrelated',
          'content-desc': line(closed),
        }) + button()
      ),
      expected
    )
  );
});
test('multiple result nodes and unlabelled markers fail', () => {
  assert.throws(() =>
    parse(xml(resultNode(closed) + resultNode(closed) + button()), expected)
  );
  assert.throws(() =>
    parse(xml(node({ text: line(closed) }) + button()), expected)
  );
});
test('missing duplicate stale and foreign buttons fail', () => {
  for (const ack of [
    '',
    button() + button(),
    button({ ...closed, cycle: 5 }),
    button({ ...closed, run: 'other' }),
    button({ ...closed, closed_at_ms: 10999 }),
  ])
    assert.throws(() => parse(hierarchy(closed, ack), expected));
});
test('disabled nonclickable and conflicting button labels fail', () => {
  for (const overrides of [
    { enabled: 'false' },
    { clickable: 'false' },
    { text: 'NFV_SAMPLE_ACK run=other cycle=6 closed_at_ms=11000' },
  ])
    assert.throws(() =>
      parse(hierarchy(closed, button(closed, overrides)), expected)
    );
});
test('bounds must be complete safe nonnegative and positive-area', () => {
  for (const bounds of [
    '',
    '[0,0][0,1]',
    '[2,2][1,1]',
    '[-1,0][2,3]',
    '[0,0][1.5,3]',
    '[0,0][9007199254740992,3]',
    '[0,0][3,3]extra',
  ])
    assert.throws(() =>
      parse(hierarchy(closed, button(closed, { bounds })), expected)
    );
});
test('XML nesting entities and duplicate attributes are validated', () => {
  assert.equal(
    parse(xml('<node>' + resultNode(closed) + button() + '</node>'), expected)
      .cycle,
    6
  );
  assert.equal(
    parse(hierarchy().replace('synthetic-run', 'synthetic&#45;run'), expected)
      .cycle,
    6
  );
  for (const raw of [
    hierarchy().replace('</hierarchy>', '</node>'),
    hierarchy() + '<hierarchy/>',
    hierarchy().replace('enabled="true"', 'enabled="true" enabled="true"'),
    hierarchy().replace('synthetic-run', 'synthetic&unknown;run'),
    hierarchy().replace('synthetic-run', 'synthetic&#0;run'),
    hierarchy().replace('synthetic-run', 'synthetic&#x110000;run'),
    hierarchy().replace('synthetic-run', 'synthetic&run'),
    '<!DOCTYPE hierarchy SYSTEM "file:///etc/passwd">' + hierarchy(),
  ])
    assert.throws(() => parse(raw, expected));
});
for (const whitespace of ['&#10;', '&#9;', '&#13;', '&#xA;', '&#x9;', '&#xD;', '\n', '\t', '\r']) {
  test('document attribute permits XML whitespace '+JSON.stringify(whitespace),()=>{
    const raw=hierarchy().replace('</hierarchy>',`<node text="synthetic${whitespace}document"/></hierarchy>`);
    assert.equal(parse(raw,expected).cycle,6);
  });
  test('protocol and ACK reject XML whitespace '+JSON.stringify(whitespace),()=>{
    assert.throws(()=>parse(hierarchy().replaceAll('errors=0', 'errors=0'+whitespace),expected));
    assert.throws(()=>parse(hierarchy().replaceAll('cycle=6', 'cycle='+whitespace+'6'),expected));
    const ack=button().replace('closed_at_ms=11000','closed_at_ms=11000'+whitespace);
    assert.throws(()=>parse(hierarchy(closed,ack),expected));
  });
}
test('valid supplementary document characters preserve protocol parsing',()=>{
  assert.equal(parse(hierarchy().replace('</hierarchy>','<node text="synthetic&#x1F600;😀"/></hierarchy>'),expected).cycle,6);
});
for(const invalid of ['&#0;','&#11;','&#31;','&#127;','&#xD800;','&#xDFFF;','&#xFFFE;','&#xFFFF;','&#x110000;', '\u0000','\u007f','\ud800','\udfff','\ufffe','\uffff'])
  test('invalid XML subset character rejects '+JSON.stringify(invalid),()=>{
    assert.throws(()=>parse(hierarchy().replace('</hierarchy>',`<node text="synthetic${invalid}document"/></hierarchy>`),expected));
  });
test('bounded XML refuses non-text oversized and truncated input', () => {
  for (const raw of [
    null,
    Buffer.from('x'),
    'x'.repeat(2 * 1024 * 1024 + 1),
    '',
    hierarchy().slice(0, -10),
    hierarchy().replace('run=', 'run=\0'),
  ])
    assert.throws(() => parse(raw, expected));
});
test('package-qualified resource id is accepted without changing identity checks', () => {
  assert.equal(
    parse(
      hierarchy().replace(
        'resource-id="lifecycle-result"',
        'resource-id="nitrofileviewer.example.performance:id/lifecycle-result"'
      ),
      expected
    ).cycle,
    6
  );
});
