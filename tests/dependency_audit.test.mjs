import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createAuditSummary,
  parseAuditOutput,
  validateDispositions,
} from '../scripts/collect-dependency-audit.mjs';

const advisoryLine = JSON.stringify({
  value: 'image-size',
  children: {
    ID: 1138808,
    Issue: 'image-size denial of service',
    URL: 'https://github.com/advisories/GHSA-w3rx-r6r6-pgpr',
    Severity: 'high',
    'Vulnerable Versions': '<=2.0.2',
    'Tree Versions': ['1.2.1'],
    Dependents: ['metro@npm:0.84.4'],
  },
});

const deprecationLine = JSON.stringify({
  value: 'glob',
  children: {
    ID: 'glob (deprecation)',
    Issue: 'Deprecated',
    Severity: 'moderate',
    'Vulnerable Versions': '7.2.3',
    'Tree Versions': ['7.2.3'],
    Dependents: ['test-exclude@npm:6.0.0'],
  },
});

function registry() {
  return {
    schemaVersion: 1,
    reviewedAt: '2026-08-11',
    findings: {
      'advisory:GHSA-w3rx-r6r6-pgpr': {
        package: 'image-size',
        severity: 'high',
        expectedTreeVersions: ['1.2.1'],
        scope: 'maintainer-build-tooling',
        disposition: 'accept-temporarily-monitor-upstream',
        rationale: 'No patched release exists.',
      },
      'deprecation:glob': {
        package: 'glob',
        severity: 'moderate',
        expectedTreeVersions: ['7.2.3'],
        scope: 'maintainer-test-tooling',
        disposition: 'accept-temporarily-upgrade-transitive-owner',
        rationale: 'Not shipped at runtime.',
      },
    },
  };
}

test('dependency audit parser normalizes advisories and deprecations', () => {
  const findings = parseAuditOutput(`${deprecationLine}\n${advisoryLine}\n`);

  assert.deepEqual(
    findings.map((finding) => finding.key),
    ['advisory:GHSA-w3rx-r6r6-pgpr', 'deprecation:glob']
  );
  assert.equal(findings[0].url?.endsWith('GHSA-w3rx-r6r6-pgpr'), true);
  assert.deepEqual(findings[1].dependents, ['test-exclude@npm:6.0.0']);
});

test('dependency audit parser rejects malformed and duplicate records', () => {
  assert.throws(() => parseAuditOutput('not-json\n'), /not valid JSON/u);
  assert.throws(
    () => parseAuditOutput(`${advisoryLine}\n${advisoryLine}\n`),
    /duplicate finding/u
  );
});

test('disposition validation fails closed for unknown, stale, or changed findings', () => {
  const findings = parseAuditOutput(advisoryLine);
  const expectedRegistry = registry();

  const errors = validateDispositions(findings, expectedRegistry);
  assert.ok(errors.some((error) => error.includes('deprecation:glob')));

  delete expectedRegistry.findings['deprecation:glob'];
  expectedRegistry.findings['advisory:GHSA-w3rx-r6r6-pgpr'].severity = 'moderate';
  assert.ok(
    validateDispositions(findings, expectedRegistry).some((error) =>
      error.includes('severity changed')
    )
  );

  assert.ok(
    validateDispositions(
      parseAuditOutput(deprecationLine),
      expectedRegistry
    ).some((error) => error.includes('has no reviewed disposition'))
  );
});

test('audit summary binds normalized findings to lockfile, raw output, and disposition', () => {
  const findings = parseAuditOutput(`${advisoryLine}\n${deprecationLine}\n`);
  const expectedRegistry = registry();
  assert.deepEqual(validateDispositions(findings, expectedRegistry), []);

  const summary = createAuditSummary({
    exitStatus: 1,
    findings,
    lockfileSha256: 'a'.repeat(64),
    rawOutputSha256: 'b'.repeat(64),
    registry: expectedRegistry,
    timestamp: '2026-08-11T12:00:00.000Z',
  });

  assert.equal(summary.findingCount, 2);
  assert.deepEqual(summary.severityCounts, { high: 1, moderate: 1 });
  assert.equal(summary.findings[0].reviewedDisposition.scope, 'maintainer-build-tooling');
});
