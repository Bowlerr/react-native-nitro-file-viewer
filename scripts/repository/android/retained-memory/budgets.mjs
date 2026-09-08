import { evaluateRetainedMemoryTrend } from '../retained-memory-protocol.mjs';

const limitsKiB = Object.freeze({
  pdf: 24 * 1024, text: 24 * 1024, delimited: 24 * 1024,
  writer: 32 * 1024, calc: 32 * 1024, impress: 32 * 1024,
});

// Pure numerical check only. Call separately for each preregistered observable
// series; never sum process RSS or substitute PSS for resident-memory evidence.
// Physical timing, identity, attribution and three-run grouping remain external.
export function evaluateRetainedBudget({ family, baselineKiB, samplesKiB }) {
  if (!Object.hasOwn(limitsKiB, family)) throw new Error('unknown renderer family');
  if (!Number.isSafeInteger(baselineKiB) || baselineKiB < 0 || baselineKiB > 2 ** 40)
    throw new Error('invalid pre-run baseline');
  if (!Array.isArray(samplesKiB) || samplesKiB.length !== 55 ||
      !Array.from({ length: 55 }, (_, i) => i).every(i =>
        Object.hasOwn(samplesKiB, i) && Number.isSafeInteger(samplesKiB[i]) &&
        samplesKiB[i] >= 0 && samplesKiB[i] <= 2 ** 40))
    throw new Error('expected five warm-up and fifty measured samples');
  const measured = samplesKiB.slice(5);
  const trend = evaluateRetainedMemoryTrend(measured);
  // Preserve family limits across every retained sample, including warm-up.
  const maxPostCloseDeltaKiB = Math.max(...samplesKiB) - baselineKiB;
  const finalGrowthFromFirstWarmedCloseKiB = measured.at(-1) - measured[0];
  const familyPassed = maxPostCloseDeltaKiB <= limitsKiB[family];
  const lifecyclePassed = finalGrowthFromFirstWarmedCloseKiB <= 32 * 1024 &&
    trend.slopePerCycle <= 1024;
  return Object.freeze({
    claim: 'SINGLE_SERIES_NUMERICAL_BUDGET_ONLY', releaseAcceptance: false,
    passed: familyPassed && lifecyclePassed && trend.passed,
    family, familyLimitKiB: limitsKiB[family], familyPassed, lifecyclePassed,
    maxPostCloseDeltaKiB, finalGrowthFromFirstWarmedCloseKiB, trend,
  });
}
