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

const current = readFileSync('.github/RELEASE_READINESS_1.0.1.md', 'utf8');
const candidate = {
  npmSha256: '062a130fc9677e2bf8507f9b96fab1202a1f963f7d19413e27d6d91166553892',
};

test('1.0.1 retains the 42 requirements and cannot inherit historical approvals', () => {
  const gates = parseReleaseReadiness(current, candidate);
  assert.deepEqual(
    gates.map((g) => g.id),
    EXPECTED_RELEASE_GATES.map(([id]) => id)
  );
  const missingReviews = current.replace(
    /^(\| (?:LEGAL-03|CI-02) \| [^|]+ \| )\w+/gmu,
    '$1OPEN'
  );
  assert.throws(
    () => verifyReleaseReadiness(missingReviews, candidate),
    /LEGAL-03=OPEN.*CI-02=OPEN/u
  );
  const history = readFileSync('docs/RELEASE_READINESS.md', 'utf8');
  assert.throws(
    () => verifyReleaseReadiness(history, candidate),
    /1\.0\.1 gate section/u
  );
  assert.throws(() => verifyReleaseReadiness(current), /1\.0\.0 gate section/u);
  assert.throws(
    () =>
      parseReleaseReadiness(
        current.replace(
          'Exact `1.0.1` artifacts',
          'Exact `1.0.0-rc.1` artifacts'
        ),
        candidate
      ),
    /RC-01 name changed/u
  );
  assert.throws(
    () => parseReleaseReadiness(current + current, candidate),
    /exactly one/u
  );
});

test('1.0.1 binds the staged tarball and both native pin files before accepting any results', () => {
  const allPass = current.replace(/\| (OPEN|PARTIAL) \|/gu, '| PASS |');
  assert.equal(verifyReleaseReadiness(allPass, candidate).passCount, 42);
  for (const label of ['npm', 'Office pins', 'Pdfium pins']) {
    const marker = label + ' SHA-256 ';
    const changed = allPass.replace(marker, marker + 'changed');
    assert.throws(() => verifyReleaseReadiness(changed, candidate), /digest/u);
  }
  assert.throws(
    () => verifyReleaseReadiness(allPass, { npmSha256: '0'.repeat(64) }),
    /npm digest/u
  );
});
