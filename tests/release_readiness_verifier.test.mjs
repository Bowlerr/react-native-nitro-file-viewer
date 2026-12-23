import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  EXPECTED_RELEASE_GATES,
  parseReleaseReadiness,
  releaseApproval,
  verifyReleaseApproval,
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

  const current = document({
    'DIST-02': 'PARTIAL',
    'LEGAL-03': 'OPEN',
    'CI-02': 'OPEN',
  });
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

const candidate = { npmSha256: 'a'.repeat(64) };
const sourceCommit = 'b'.repeat(40);
const current = [
  'Signed source ' + sourceCommit,
  'npm SHA-256 `' + candidate.npmSha256 + '`',
  ...[
    ['Office pins', 'libreoffice/runtime-artifacts.env'],
    ['Pdfium pins', 'pdfium-android/revision.env'],
  ].map(([name, path]) => {
    const digest = createHash('sha256')
      .update(readFileSync('third_party/' + path))
      .digest('hex');
    return name + ' SHA-256 `' + digest + '`';
  }),
  document({ 'COR-01': 'PARTIAL', 'LEGAL-03': 'OPEN' })
    .replace('Tracked 1.0.0', 'Tracked 1.0.1')
    .replace('Exact `1.0.0-rc.1`', 'Exact `1.0.1`'),
].join('\n');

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
  const history = document();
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

test('only complete reviews can produce a source-bound, redacted approval', () => {
  assert.throws(() => releaseApproval(current, candidate), /blocker/u);
  const approved = current.replace(/\| (OPEN|PARTIAL) \|/gu, '| PASS |');
  for (const invalid of [
    'pending',
    sourceCommit + '\nSigned source ' + sourceCommit,
  ]) {
    assert.throws(
      () => releaseApproval(approved.replace(sourceCommit, invalid), candidate),
      /signed source/u
    );
  }
  const input = 'private header\n' + approved + '\nprivate notes';
  const receipt = releaseApproval(input, candidate);
  assert.doesNotMatch(receipt, /private|retained evidence|Next section/u);
  assert.ok(receipt.startsWith('Signed source ' + sourceCommit + '\n'));
  assert.equal(verifyReleaseReadiness(receipt, candidate).passCount, 42);
  verifyReleaseApproval(receipt, candidate);
  for (const bad of [
    input,
    receipt + 'extra notes',
    receipt.replace('PASS', 'OPEN'),
    receipt.replace('sha256:', 'unbound:'),
  ]) {
    assert.throws(() => verifyReleaseApproval(bad, candidate));
  }
  const digest = createHash('sha256').update(input).digest('hex');
  for (const gate of parseReleaseReadiness(receipt, candidate)) {
    assert.equal(gate.evidence, 'sha256:' + digest + '#' + gate.id);
  }
});
