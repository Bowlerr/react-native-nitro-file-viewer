import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import {
  ACCESSIBILITY_SURFACES,
  ACCESSIBILITY_TECHNOLOGIES,
  verifyAccessibilityEvidence,
} from '../scripts/e2e/verify-accessibility-evidence.mjs';

const SOURCE_COMMIT = 'a'.repeat(40);
const RELEASE = '1.0.0-rc.1';
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
);
const EMPTY_ZIP = Buffer.concat([
  Buffer.from([0x50, 0x4b, 0x05, 0x06]),
  Buffer.alloc(18),
]);

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function write(root, path, content) {
  const destination = join(root, path);
  mkdirSync(dirname(destination), { recursive: true });
  const bytes = Buffer.isBuffer(content) ? content : Buffer.from(content);
  writeFileSync(destination, bytes);
  return { path, sha256: sha256(bytes) };
}

function writeJson(root, path, value) {
  return write(root, path, `${JSON.stringify(value, null, 2)}\n`);
}

function buildFixture(root) {
  const platforms = {};
  const expectedAppSha256 = {};
  const expectedEngineSha256 = {};
  for (const platform of ['android', 'ios']) {
    const identifierSha256 = sha256(`${platform}-physical-device`);
    const device = {
      identifierSha256,
      model: platform === 'android' ? 'Pixel 9' : 'iPhone 16',
      osVersion: platform === 'android' ? '16' : '19.0',
      architecture: 'arm64',
      platformBuild: platform === 'android' ? 'API 36' : '23A123',
    };
    const appArtifact = write(
      root,
      `artifacts/nfv-release.${platform === 'android' ? 'apk' : 'ipa'}`,
      EMPTY_ZIP
    );
    const engineArtifact = write(
      root,
      `artifacts/nfv-engine.${platform === 'android' ? 'aar' : 'xcframework.zip'}`,
      EMPTY_ZIP
    );
    const deviceEvidence = writeJson(root, `devices/${platform}.json`, {
      schemaVersion: 1,
      platform,
      physicalDevice: true,
      deviceIdentifierSha256: identifierSha256,
      model: device.model,
      osVersion: device.osVersion,
      architecture: device.architecture,
      platformBuild: device.platformBuild,
      [platform === 'android' ? 'qemu' : 'simulator']: false,
    });
    platforms[platform] = {
      physicalDevice: true,
      device,
      deviceEvidence,
      appArtifact,
      engineArtifact,
      assistiveTechnologies: [...ACCESSIBILITY_TECHNOLOGIES[platform]],
    };
    expectedAppSha256[platform] = appArtifact.sha256;
    expectedEngineSha256[platform] = engineArtifact.sha256;
  }

  const shared = new Map();
  const sharedEvidence = (platform, technology, surface) => {
    const key = `${platform}/${technology}/${surface}`;
    const existing = shared.get(key);
    if (existing !== undefined) return existing;
    const fixtureHash = sha256(`fixture:${surface}`);
    const fixture = {
      name: `fixtures/office/accessibility-${surface}.fixture`,
      expectedSha256: fixtureHash,
      beforeSha256: fixtureHash,
      afterSha256: fixtureHash,
    };
    const sourceBeforeRecord = writeJson(
      root,
      `source/${platform}-${technology}-${surface}-before.json`,
      {
        schemaVersion: 1,
        fixture: fixture.name,
        phase: 'before',
        sha256: fixtureHash,
      }
    );
    const sourceAfterRecord = writeJson(
      root,
      `source/${platform}-${technology}-${surface}-after.json`,
      {
        schemaVersion: 1,
        fixture: fixture.name,
        phase: 'after',
        sha256: fixtureHash,
      }
    );
    const baselineArtifact = write(
      root,
      `baselines/${platform}-${technology}-${surface}.png`,
      PNG
    );
    const value = {
      fixture,
      sourceBeforeRecord,
      sourceAfterRecord,
      baseline: {
        artifact: baselineArtifact,
        reviewType: 'human',
        reviewedBy: 'Release accessibility reviewer',
        reviewedAt: '2026-08-20T12:00:00Z',
      },
    };
    shared.set(key, value);
    return value;
  };

  const cases = [];
  for (const platform of ['android', 'ios']) {
    for (const technology of ACCESSIBILITY_TECHNOLOGIES[platform]) {
      for (const surface of ACCESSIBILITY_SURFACES) {
        for (const pass of [1, 2]) {
          const key = `${platform}-${technology}-${surface}-${String(pass)}`;
          const common = sharedEvidence(platform, technology, surface);
          const screenshot = write(root, `captures/${key}.png`, PNG);
          const diffImage = write(root, `diffs/${key}.png`, PNG);
          const mismatchRatio = 0.0001;
          const maximumMismatchRatio = 0.001;
          const diffReport = writeJson(root, `diffs/${key}.json`, {
            schemaVersion: 1,
            actualSha256: screenshot.sha256,
            baselineSha256: common.baseline.artifact.sha256,
            diffImageSha256: diffImage.sha256,
            mismatchRatio,
            maximumMismatchRatio,
            passed: true,
          });
          cases.push({
            captureId: `capture-${key}`,
            platform,
            assistiveTechnology: technology,
            surface,
            pass,
            completedAt: `2026-08-20T12:${pass === 1 ? '01' : '02'}:00Z`,
            appArtifactSha256: platforms[platform].appArtifact.sha256,
            engineArtifactSha256: platforms[platform].engineArtifact.sha256,
            fixture: common.fixture,
            sourceBeforeRecord: common.sourceBeforeRecord,
            sourceAfterRecord: common.sourceAfterRecord,
            tree: write(
              root,
              `trees/${key}.${platform === 'android' ? 'xml' : 'txt'}`,
              platform === 'android'
                ? `<?xml version="1.0"?><hierarchy><node text="${key}"/></hierarchy>`
                : `XCUITest accessibility tree:${key}`
            ),
            interactionLog: writeJson(root, `logs/${key}.json`, {
              schemaVersion: 1,
              platform,
              assistiveTechnology: technology,
              surface,
              pass,
              focusOrder: true,
              labelsRolesStates: true,
              announcements: true,
              activation: true,
              noCrash: true,
            }),
            screenshot,
            baseline: common.baseline,
            diff: {
              image: diffImage,
              report: diffReport,
              mismatchRatio,
              maximumMismatchRatio,
              passed: true,
            },
            assertions: Object.fromEntries(
              [
                'focusOrder',
                'labelsRolesStates',
                'announcements',
                'activation',
                'sourceUnchanged',
              ].map((assertion) => [
                assertion,
                { passed: true, evidence: `${assertion} verified in ${key}` },
              ])
            ),
            noCrash: true,
          });
        }
      }
    }
  }

  const manifest = {
    schemaVersion: 1,
    status: 'captured, pending release approval',
    publicationApproved: false,
    release: RELEASE,
    sourceCommit: SOURCE_COMMIT,
    passesPerCase: 2,
    platforms,
    cases,
  };
  writeJson(root, 'manifest.json', manifest);
  return { expectedAppSha256, expectedEngineSha256, manifest };
}

function verify(root, expected) {
  return verifyAccessibilityEvidence({
    evidenceRoot: root,
    expectedRelease: RELEASE,
    expectedSourceCommit: SOURCE_COMMIT,
    expectedAppSha256: expected.expectedAppSha256,
    expectedEngineSha256: expected.expectedEngineSha256,
  });
}

test('verifier accepts only exact matches for supported releases', () => {
  const root = mkdtempSync(join(tmpdir(), 'nfv-accessibility-rc2-allowlist-'));
  try {
    const expected = buildFixture(root);
    assert.equal(expected.manifest.cases.length, 88);
    for (const release of ['1.0.0-rc.1', '1.0.0-rc.2', '1.0.0', '1.0.1']) {
      expected.manifest.release = release;
      writeJson(root, 'manifest.json', expected.manifest);
      assert.deepEqual(
        verifyAccessibilityEvidence({
          evidenceRoot: root,
          expectedRelease: release,
          expectedSourceCommit: SOURCE_COMMIT,
          expectedAppSha256: expected.expectedAppSha256,
          expectedEngineSha256: expected.expectedEngineSha256,
        }),
        []
      );
    }
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('verifier rejects unsupported releases and provenance mismatches', () => {
  const root = mkdtempSync(join(tmpdir(), 'nfv-accessibility-rc2-binding-'));
  try {
    const expected = buildFixture(root);
    const check = (release, app = expected.expectedAppSha256) =>
      verifyAccessibilityEvidence({
        evidenceRoot: root,
        expectedRelease: release,
        expectedSourceCommit: SOURCE_COMMIT,
        expectedAppSha256: app,
        expectedEngineSha256: expected.expectedEngineSha256,
      }).join('\n');
    assert.match(
      check('1.0.0-rc.2'),
      /manifest\.release does not match the expected release/u
    );
    expected.manifest.release = '1.0.0-rc.2';
    writeJson(root, 'manifest.json', expected.manifest);
    for (const release of ['1.0.0-rc.1', '1.0.1']) {
      assert.match(
        check(release),
        /manifest\.release does not match the expected release/u
      );
    }
    for (const release of [
      '1.0.0-rc.0',
      '1.0.0-rc.3',
      '1.0.0-rc.20',
      '1.0.1-rc.1',
      '1.0.2',
      ['1.0.1'],
      '2.0.0',
    ]) {
      assert.match(
        check(release),
        /expectedRelease must be one of 1\.0\.0-rc\.1, 1\.0\.0-rc\.2, 1\.0\.0, 1\.0\.1/u
      );
    }
    assert.match(
      check('1.0.0-rc.2', {
        ...expected.expectedAppSha256,
        android: 'f'.repeat(64),
      }),
      /does not match/u
    );
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('accepts the complete two-pass physical-device accessibility matrix', () => {
  const root = mkdtempSync(join(tmpdir(), 'nfv-accessibility-pass-'));
  try {
    const expected = buildFixture(root);
    assert.equal(expected.manifest.cases.length, 88);
    assert.deepEqual(verify(root, expected), []);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('rejects a missing pass, a duplicate case, and non-physical device evidence', () => {
  const root = mkdtempSync(join(tmpdir(), 'nfv-accessibility-matrix-'));
  try {
    const expected = buildFixture(root);
    const manifestPath = join(root, 'manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    manifest.cases.pop();
    manifest.cases.push(JSON.parse(JSON.stringify(manifest.cases[0])));
    manifest.platforms.android.physicalDevice = false;
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    const errors = verify(root, expected).join('\n');
    assert.match(errors, /physicalDevice must equal true/u);
    assert.match(errors, /duplicates android\/talkback\/password-pdf\/1/u);
    assert.match(errors, /missing ios\/switch-control\/presentation\/2/u);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('rejects exact-artifact tampering and changed source bytes', () => {
  const root = mkdtempSync(join(tmpdir(), 'nfv-accessibility-tamper-'));
  try {
    const expected = buildFixture(root);
    writeFileSync(join(root, 'artifacts/nfv-release.apk'), 'tampered app');
    const manifestPath = join(root, 'manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    manifest.cases[0].fixture.afterSha256 = 'f'.repeat(64);
    const afterRecordPath = join(
      root,
      manifest.cases[0].sourceAfterRecord.path
    );
    const afterRecord = JSON.parse(readFileSync(afterRecordPath, 'utf8'));
    afterRecord.sha256 = 'f'.repeat(64);
    const afterRecordBytes = `${JSON.stringify(afterRecord, null, 2)}\n`;
    writeFileSync(afterRecordPath, afterRecordBytes);
    manifest.cases[0].sourceAfterRecord.sha256 = sha256(afterRecordBytes);
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    const errors = verify(root, expected).join('\n');
    assert.match(errors, /appArtifact content does not match/u);
    assert.match(errors, /fixture source changed/u);
    assert.match(errors, /sourceAfterRecord content does not match/u);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('rejects unreviewed baselines and screenshot diffs above threshold', () => {
  const root = mkdtempSync(join(tmpdir(), 'nfv-accessibility-visual-'));
  try {
    const expected = buildFixture(root);
    const manifestPath = join(root, 'manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    manifest.cases[0].baseline.reviewType = 'automated';
    manifest.cases[0].diff.mismatchRatio = 0.02;
    manifest.cases[0].diff.passed = false;
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    writeFileSync(join(root, 'untracked.txt'), 'not declared by the manifest');
    const errors = verify(root, expected).join('\n');
    assert.match(errors, /reviewType must equal human/u);
    assert.match(errors, /diff must pass its declared mismatch threshold/u);
    assert.match(errors, /diff\.report mismatchRatio does not match/u);
    assert.match(errors, /evidence inventory is not exact/u);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test(
  'rejects symlinked evidence instead of following it',
  { skip: process.platform === 'win32' },
  () => {
    const root = mkdtempSync(join(tmpdir(), 'nfv-accessibility-link-'));
    try {
      const expected = buildFixture(root);
      const manifestPath = join(root, 'manifest.json');
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
      const treePath = manifest.cases[0].tree.path;
      rmSync(join(root, treePath));
      symlinkSync(
        '../logs/android-talkback-password-pdf-1.json',
        join(root, treePath)
      );
      const errors = verify(root, expected).join('\n');
      assert.match(errors, /symbolic-link path component|symbolic link/u);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  }
);
