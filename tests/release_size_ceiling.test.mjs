import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  REQUIRED_SIZE_CATEGORIES,
  validateSizeCeilingManifests,
  verifyReleaseSizeCeilings,
} from '../scripts/verify-release-size-ceilings.mjs';

const BASELINE_SHA256 = 'a'.repeat(64);
const CANDIDATE_SHA256 = 'b'.repeat(64);

function manifests() {
  const baselineArtifacts = REQUIRED_SIZE_CATEGORIES.map((category) => ({
    id: category,
    category,
    bytes: 100,
    sha256: BASELINE_SHA256,
    maximumBytes: 105,
  }));
  const candidateArtifacts = REQUIRED_SIZE_CATEGORIES.map((category) => ({
    id: category,
    category,
    path:
      category === 'ios-app-bundle'
        ? 'artifacts/application.app'
        : `artifacts/${category}.bin`,
    measurement: category === 'ios-app-bundle' ? 'tree' : 'file',
    bytes: 100,
    sha256: CANDIDATE_SHA256,
  }));
  return {
    baseline: {
      schemaVersion: 1,
      release: '1.0.0-rc.1',
      acceptance: {
        state: 'accepted',
        acceptedBy: 'release-owner',
        acceptedAt: '2026-08-18T12:34:56.000Z',
        evidenceSha256: 'c'.repeat(64),
      },
      maximumGrowthBasisPoints: 500,
      artifacts: baselineArtifacts,
    },
    candidate: {
      schemaVersion: 1,
      release: '1.0.0-rc.1',
      generatedAt: '2026-08-18T12:35:00.000Z',
      artifacts: candidateArtifacts,
    },
  };
}

test('size ceiling accepts exactly five percent growth and the stable release', () => {
  const { baseline, candidate } = manifests();
  baseline.artifacts[0].bytes = 20;
  baseline.artifacts[0].maximumBytes = 21;
  candidate.artifacts[0].bytes = 21;
  candidate.release = '1.0.0';

  assert.deepEqual(validateSizeCeilingManifests(baseline, candidate), []);
});

test('1.0.1 requires its own size baseline and retains the 576 KiB npm limit', () => {
  const { baseline, candidate } = manifests();
  baseline.release = '1.0.1';
  candidate.release = '1.0.1';
  baseline.artifacts[0].bytes = 578_253;
  baseline.artifacts[0].maximumBytes = 576 * 1024;
  candidate.artifacts[0].bytes = 576 * 1024;
  assert.deepEqual(validateSizeCeilingManifests(baseline, candidate), []);

  baseline.artifacts[0].maximumBytes += 1;
  assert.match(
    validateSizeCeilingManifests(baseline, candidate).join('\n'),
    /fixed 576 KiB contract/u
  );
});

test('size checks reject cross-release reuse and unknown releases', () => {
  const { baseline, candidate } = manifests();
  for (const [accepted, measured] of [
    ['1.0.0-rc.1', '1.0.1'],
    ['1.0.1', '1.0.0-rc.1'],
    ['1.0.1', '1.0.0'],
    ['1.0.0', '1.0.0'],
    ['1.0.2', '1.0.2'],
  ]) {
    const errors = validateSizeCeilingManifests(
      { ...baseline, release: accepted },
      { ...candidate, release: measured }
    );
    assert.match(errors.join('\n'), /release/u, `${accepted} -> ${measured}`);
  }
});

test('size ceiling rejects one byte over an explicit ceiling', () => {
  const { baseline, candidate } = manifests();
  baseline.artifacts[0].maximumBytes = 103;
  candidate.artifacts[0].bytes = 104;

  assert.match(
    validateSizeCeilingManifests(baseline, candidate).join('\n'),
    /is 104 bytes; ceiling is 103/u
  );
});

test('size ceiling rejects a baseline ceiling over five percent', () => {
  const { baseline, candidate } = manifests();
  baseline.artifacts[0].maximumBytes = 106;

  assert.match(
    validateSizeCeilingManifests(baseline, candidate).join('\n'),
    /exceeds the 500-basis-point limit of 105/u
  );
});

test('size ceiling fails closed on missing, extra, and duplicate artifacts', () => {
  const missing = manifests();
  missing.candidate.artifacts.pop();
  assert.match(
    validateSizeCeilingManifests(missing.baseline, missing.candidate).join(
      '\n'
    ),
    /missing required category|missing baseline artifact/u
  );

  const extra = manifests();
  extra.candidate.artifacts.push({
    ...extra.candidate.artifacts[0],
    id: 'unexpected-output',
    path: 'artifacts/unexpected-output.bin',
  });
  assert.match(
    validateSizeCeilingManifests(extra.baseline, extra.candidate).join('\n'),
    /unbaselined artifact unexpected-output/u
  );

  const duplicate = manifests();
  duplicate.candidate.artifacts.push({
    ...duplicate.candidate.artifacts[0],
    path: 'artifacts/duplicate.bin',
  });
  assert.match(
    validateSizeCeilingManifests(duplicate.baseline, duplicate.candidate).join(
      '\n'
    ),
    /duplicate id npm-package/u
  );
});

test('size ceiling rejects unaccepted, malformed, and unsafe manifests', () => {
  const { baseline, candidate } = manifests();
  baseline.acceptance.state = 'draft';
  baseline.acceptance.acceptedAt = '2026-08-18';
  baseline.acceptance.evidenceSha256 = 'ABC';
  candidate.release = '2.0.0';
  candidate.artifacts[0].path = '../outside.tgz';
  candidate.artifacts[1].sha256 = 'not-a-digest';
  candidate.unreviewed = true;

  const errors = validateSizeCeilingManifests(baseline, candidate).join('\n');
  assert.match(errors, /state must equal accepted/u);
  assert.match(errors, /canonical UTC timestamp/u);
  assert.match(errors, /evidenceSha256 must be a lowercase SHA-256/u);
  assert.match(errors, /candidate\.release must equal/u);
  assert.match(errors, /safe relative POSIX path/u);
  assert.match(errors, /sha256 must be a lowercase SHA-256/u);
  assert.match(errors, /unknown field unreviewed/u);
});

test('size ceiling verifies file bytes, hashes, and a deterministic app tree', async () => {
  const temporaryRoot = mkdtempSync(join(tmpdir(), 'nfv-size-ceiling-'));
  try {
    const artifactDirectory = join(temporaryRoot, 'artifacts');
    mkdirSync(join(artifactDirectory, 'application.app', 'Resources'), {
      recursive: true,
    });
    writeFileSync(
      join(artifactDirectory, 'application.app', 'Executable'),
      'executable'
    );
    writeFileSync(
      join(artifactDirectory, 'application.app', 'Resources', 'data.bin'),
      'resource'
    );

    const { baseline, candidate } = manifests();
    for (const artifact of candidate.artifacts) {
      if (artifact.measurement === 'file') {
        mkdirSync(join(temporaryRoot, artifact.path, '..'), {
          recursive: true,
        });
        writeFileSync(join(temporaryRoot, artifact.path), artifact.id);
      }
    }
    for (const artifact of baseline.artifacts) {
      artifact.bytes = 10_000;
      artifact.maximumBytes = 10_500;
    }

    const discovery = await verifyReleaseSizeCeilings({
      baseline,
      candidate,
      artifactRoot: temporaryRoot,
    });
    assert.equal(
      discovery.measurements.length,
      REQUIRED_SIZE_CATEGORIES.length
    );

    const measuredById = new Map(
      discovery.measurements.map((measurement) => [measurement.id, measurement])
    );
    for (const artifact of candidate.artifacts) {
      const measured = measuredById.get(artifact.id);
      artifact.bytes = measured.bytes;
      artifact.sha256 = measured.sha256;
    }

    const verified = await verifyReleaseSizeCeilings({
      baseline,
      candidate,
      artifactRoot: temporaryRoot,
    });
    assert.deepEqual(verified.errors, []);

    writeFileSync(
      join(artifactDirectory, 'android-release-apk.bin'),
      'tampered'
    );
    const tampered = await verifyReleaseSizeCeilings({
      baseline,
      candidate,
      artifactRoot: temporaryRoot,
    });
    assert.match(
      tampered.errors.join('\n'),
      /android-release-apk declares|android-release-apk SHA-256/u
    );
  } finally {
    rmSync(temporaryRoot, { recursive: true, force: true });
  }
});

test(
  'size ceiling rejects symbolic links inside app-tree measurements',
  { skip: process.platform === 'win32' },
  async () => {
    const temporaryRoot = mkdtempSync(join(tmpdir(), 'nfv-size-symlink-'));
    try {
      const { baseline, candidate } = manifests();
      const appPath = join(temporaryRoot, 'artifacts', 'application.app');
      mkdirSync(appPath, { recursive: true });
      writeFileSync(join(appPath, 'real.bin'), 'content');
      symlinkSync('real.bin', join(appPath, 'alias.bin'));
      for (const artifact of candidate.artifacts) {
        if (artifact.measurement === 'file') {
          mkdirSync(join(temporaryRoot, artifact.path, '..'), {
            recursive: true,
          });
          writeFileSync(join(temporaryRoot, artifact.path), artifact.id);
        }
      }
      for (const artifact of baseline.artifacts) {
        artifact.bytes = 10_000;
        artifact.maximumBytes = 10_500;
      }

      const result = await verifyReleaseSizeCeilings({
        baseline,
        candidate,
        artifactRoot: temporaryRoot,
      });
      assert.match(
        result.errors.join('\n'),
        /tree contains symbolic link alias\.bin/u
      );
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  }
);
