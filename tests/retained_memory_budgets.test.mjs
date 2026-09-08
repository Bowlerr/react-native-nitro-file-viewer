import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateRetainedBudget } from '../scripts/repository/android/retained-memory/budgets.mjs';

const input = (family, delta) => ({family, baselineKiB: 1000, samplesKiB: Array(55).fill(1000 + delta)});
for (const family of ['pdf', 'text', 'delimited', 'writer', 'calc', 'impress']) {
  test(family + ' exact hard boundary is preserved', () => {
    const limit = ['pdf', 'text', 'delimited'].includes(family) ? 24576 : 32768;
    assert.equal(evaluateRetainedBudget(input(family, limit)).passed, true);
    assert.equal(evaluateRetainedBudget(input(family, limit + 1)).passed, false);
    assert.equal(evaluateRetainedBudget(input(family, 0)).releaseAcceptance, false);
  });
}
test('positive trend fails even below all positive-growth caps', () => {
  const value = input('writer', 0);
  value.samplesKiB = Array.from({length:55}, (_, i) => 1000 + i);
  const result = evaluateRetainedBudget(value);
  assert.equal(result.familyPassed, true);
  assert.equal(result.lifecyclePassed, true);
  assert.equal(result.passed, false);
});
test('warm-up budget exceedance is retained, not discarded', () => {
  const value = input('text', 0);
  value.samplesKiB[0] += 24577;
  assert.equal(evaluateRetainedBudget(value).passed, false);
});
test('missing, sparse, malformed or unregistered measurements fail closed', () => {
  for (const change of [
    x => { x.family = 'unknown'; },
    x => { x.baselineKiB = NaN; },
    x => { x.samplesKiB.pop(); },
    x => { delete x.samplesKiB[4]; },
    x => { x.samplesKiB[54] = -1; },
  ]) {
    const value = input('text', 0); change(value);
    assert.throws(() => evaluateRetainedBudget(value));
  }
});
