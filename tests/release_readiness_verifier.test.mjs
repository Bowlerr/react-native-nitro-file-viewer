import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  EXPECTED_RELEASE_GATES,
  parseReleaseReadiness,
  verifyReleaseReadiness,
} from '../scripts/verify-release-readiness.mjs';

function document(states = {}, evidence = 'retained evidence') {
  const rows = EXPECTED_RELEASE_GATES.map(([id, name]) => {
    const state = Object.hasOwn(states, id) ? states[id] : 'PASS';
    return `| ${id} | ${name} | ${state} | ${evidence} |`;
  });
  return [
    '# Release readiness',
    '',
    '## Tracked 1.0.0 release gates',
    '',
    '| ID | Gate | State | Evidence |',
    '| --- | --- | --- | --- |',
    ...rows,
    '',
    '### Next section',
    '',
  ].join('\n');
}

test('readiness verifier accepts the exact complete all-PASS register', () => {
  const result = verifyReleaseReadiness(document());
  assert.equal(result.gateCount, EXPECTED_RELEASE_GATES.length);
  assert.equal(result.passCount, EXPECTED_RELEASE_GATES.length);
});

test('readiness verifier rejects every partial or open publication blocker', () => {
  assert.throws(
    () =>
      verifyReleaseReadiness(
        document({ 'DIST-02': 'PARTIAL', 'LEGAL-03': 'OPEN' })
      ),
    /2 blocker\(s\): DIST-02=PARTIAL, LEGAL-03=OPEN/u
  );

  const current = readFileSync('docs/RELEASE_READINESS.md', 'utf8');
  assert.throws(
    () => verifyReleaseReadiness(current),
    /DIST-02=PARTIAL.*LEGAL-03=OPEN.*CI-02=OPEN/u
  );
});

test('readiness verifier rejects missing, duplicate, renamed, or unknown gates', () => {
  const firstRow = `| ${EXPECTED_RELEASE_GATES[0][0]} | ${EXPECTED_RELEASE_GATES[0][1]} | PASS | retained evidence |`;
  assert.throws(
    () => parseReleaseReadiness(document().replace(`${firstRow}\n`, '')),
    /omits required gates: DIST-01/u
  );
  assert.throws(
    () =>
      parseReleaseReadiness(
        document().replace(firstRow, `${firstRow}\n${firstRow}`)
      ),
    /duplicate gate DIST-01/u
  );
  assert.throws(
    () =>
      parseReleaseReadiness(
        document().replace('Distribution ADR', 'Renamed gate')
      ),
    /name changed/u
  );
  assert.throws(
    () =>
      parseReleaseReadiness(
        document().replace(
          '### Next section',
          '| NEW-01 | Unexpected | PASS | evidence |\n\n### Next section'
        )
      ),
    /unexpected gate NEW-01/u
  );
});

test('readiness verifier rejects invalid state and empty evidence', () => {
  assert.throws(
    () => parseReleaseReadiness(document({ 'DIST-01': 'DONE' })),
    /invalid state DONE/u
  );
  assert.throws(
    () => parseReleaseReadiness(document({}, '')),
    /has no evidence or required proof/u
  );
});
