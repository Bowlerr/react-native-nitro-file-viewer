// Source wiring for the bounded presenter hit-test retry. The retry helper and
// the parser are exercised behaviourally by tests/libreoffice_bridge_test.cpp;
// the engine-backed call site cannot run there (no LibreOfficeKit), so this
// checks that the slide point query, and only it, goes through the helper.
// (The engine-free build's stub definitions take unnamed parameters.)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (relative) => readFileSync(new URL(`../${relative}`, import.meta.url), 'utf8');

function functionBody(source, signature) {
  const start = source.indexOf(signature);
  assert.ok(start >= 0, signature);
  assert.equal(source.indexOf(signature, start + 1), -1, `unique: ${signature}`);
  const end = source.indexOf('\n}\n', start);
  assert.ok(end > start, `end of ${signature}`);
  return source.slice(start, end);
}

test('slide point queries go through the bounded retry helper', () => {
  const bridge = read('cpp/libreoffice/NitroLibreOfficeKitBridge.cpp');
  const point = functionBody(bridge, 'Error Document::presentationPoint(int part,');
  assert.match(point, /std::scoped_lock lock\(impl_->state->operationMutex\);\n[\s\S]*detail::queryPresentationPointWithRetry\(/u,
    'the retry runs under the same operation lock as the first query');
  assert.equal((point.match(/->queryPresentation\(/gu) ?? []).length, 1,
    'one engine query call site, inside the helper');
  assert.equal((point.match(/queryPresentationPointWithRetry/gu) ?? []).length, 1, 'the helper is called once');
  assert.match(point, /\n  return detail::queryPresentationPointWithRetry\(\[&\]\(PresentationQueryResult& value\) \{\n    return impl_->queryPresentation\(false, part, part, notesMode, xTwips, yTwips, value\);\n  \}, output\);$/u,
    'the helper call is the function result, wrapping the single engine query');
});

test('Notes queries are not repeated', () => {
  const bridge = read('cpp/libreoffice/NitroLibreOfficeKitBridge.cpp');
  const notes = functionBody(bridge, 'Error Document::presentationNotes(int part,');
  assert.doesNotMatch(notes, /WithRetry/u);
  assert.equal((notes.match(/queryPresentation\(/gu) ?? []).length, 1, 'exactly one Notes query');
  assert.match(notes, /\n  return impl_->queryPresentation\(true, part, expectedCurrentPart, notesMode, 0, 0, output\);$/u);
});

test('the helper repeats at most once, and only a slow engine unknown', () => {
  const parsing = read('cpp/libreoffice/NitroLibreOfficeKitParsing.hpp');
  const helper = functionBody(parsing, '[[nodiscard]] Error queryPresentationPointWithRetry(');
  assert.equal((helper.match(/query\(output\)/gu) ?? []).length, 2, 'first call plus one repeat');
  assert.doesNotMatch(helper, /\b(while|for|goto)\b/u, 'no loop');
  assert.match(helper, /const auto started = Clock::now\(\);\n  Error error = query\(output\);\n/u, 'timed from before the first query');
  assert.match(helper,
    /if \(!error && output\.status == PresentationStatus::unknown && !output\.reason\.empty\(\)\n\s+&& Clock::now\(\) - started >= presentationQueryBudget\)\n\s+error = query\(output\);/u);
  assert.match(parsing, /inline constexpr std::chrono::milliseconds presentationQueryBudget\{50\};/u,
    'the engine budget (nfvpresentationquery.hxx withinTime)');
  // The whole helper, pinned: steady clock by default, durations compared as
  // durations (never .count()), one repeat, nothing else.
  const pinned = [
    'template <typename Clock = std::chrono::steady_clock, typename Query>',
    '[[nodiscard]] Error queryPresentationPointWithRetry(Query&& query, PresentationQueryResult& output) {',
    '  const auto started = Clock::now();',
    '  Error error = query(output);',
    '  if (!error && output.status == PresentationStatus::unknown && !output.reason.empty()',
    '      && Clock::now() - started >= presentationQueryBudget)',
    '    error = query(output);',
    '  return error;',
    '}',
    '',
  ].join('\n');
  assert.equal(parsing.split(pinned).length - 1, 1, 'exact helper text');
});
