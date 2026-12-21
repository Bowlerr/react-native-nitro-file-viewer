import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';

import {
  createAccessibilityCapturePlan,
  validateAccessibilityCapturePlan,
} from '../scripts/e2e/create-accessibility-capture-plan.mjs';

const REPOSITORY_ROOT = process.cwd();
const SCRIPT = resolve(
  REPOSITORY_ROOT,
  'scripts/e2e/create-accessibility-capture-plan.mjs'
);
const RELEASE = '1.0.0-rc.1';
const SOURCE_COMMIT = 'a'.repeat(40);
const EMPTY_ZIP = Buffer.concat([
  Buffer.from([0x50, 0x4b, 0x05, 0x06]),
  Buffer.alloc(18),
]);
const SURFACE_FIXTURES = [
  'document-password-aes256.pdf',
  'document-password.docx',
  'document-capabilities.pdf',
  'plain-text.txt',
  'markdown.md',
  'document.rtf',
  'delimited.csv',
  'delimited.tsv',
  'document.docx',
  'spreadsheet.xlsx',
  'presentation.pptx',
];

test('planner keeps the exact release allowlist and 88-case contract', () => {
  const root = mkdtempSync(join(tmpdir(), 'nfv-accessibility-plan-rc2-'));
  try {
    const setup = fixture(root);
    for (const release of ['1.0.0-rc.1', '1.0.0-rc.2', '1.0.0', '1.0.1']) {
      const plan = createAccessibilityCapturePlan({
        ...setup.options,
        release,
      });
      assert.equal(plan.release, release);
      assert.equal(plan.cases.length, 88);
      assert.equal(plan.requiredPasses, 2);
      assert.equal(plan.evidenceCaptured, false);
      assert.equal(plan.publicationApproved, false);
      assert.deepEqual(validateAccessibilityCapturePlan(plan), []);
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
      assert.throws(
        () => createAccessibilityCapturePlan({ ...setup.options, release }),
        /release must be one of 1\.0\.0-rc\.1, 1\.0\.0-rc\.2, 1\.0\.0, 1\.0\.1/u
      );
    }
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('planner rejects mismatched artifact identity for each new release', () => {
  const root = mkdtempSync(
    join(tmpdir(), 'nfv-accessibility-plan-rc2-identity-')
  );
  try {
    const setup = fixture(root);
    setup.options.expectedArtifactSha256.androidApp = 'f'.repeat(64);
    for (const release of ['1.0.0-rc.2', '1.0.1']) {
      assert.throws(
        () => createAccessibilityCapturePlan({ ...setup.options, release }),
        /Android app artifact does not match the expected SHA-256/u
      );
    }
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function write(root, path, content) {
  const destination = join(root, path);
  mkdirSync(dirname(destination), { recursive: true });
  const bytes = Buffer.isBuffer(content) ? content : Buffer.from(content);
  writeFileSync(destination, bytes);
  return { path: destination, bytes: bytes.length, sha256: sha256(bytes) };
}

function fixture(root) {
  const files = SURFACE_FIXTURES.map((file, index) => {
    const artifact = write(root, `fixtures/office/${file}`, `fixture-${index}`);
    return {
      file,
      family: 'accessibility',
      bytes: artifact.bytes,
      sha256: artifact.sha256,
    };
  });
  const fixtureManifest = write(
    root,
    'fixtures/office/manifest.json',
    `${JSON.stringify(
      {
        schemaVersion: 1,
        licence: 'CC0-1.0',
        sourcePolicy: 'project-generated synthetic test fixtures',
        files,
      },
      null,
      2
    )}\n`
  );
  const artifacts = {
    androidApp: write(root, 'artifacts/release.apk', EMPTY_ZIP),
    androidEngine: write(root, 'artifacts/engine.aar', EMPTY_ZIP),
    iosApp: write(root, 'artifacts/release.ipa', EMPTY_ZIP),
    iosEngine: write(root, 'artifacts/engine.xcframework.zip', EMPTY_ZIP),
  };
  const options = {
    projectRoot: root,
    runId: 'rc1-accessibility-001',
    release: RELEASE,
    sourceCommit: SOURCE_COMMIT,
    fixtureManifestPath: fixtureManifest.path,
    artifactFiles: Object.fromEntries(
      Object.entries(artifacts).map(([key, value]) => [key, value.path])
    ),
    expectedArtifactSha256: Object.fromEntries(
      Object.entries(artifacts).map(([key, value]) => [key, value.sha256])
    ),
  };
  return { artifacts, fixtureManifest, options };
}

test('creates the deterministic non-passing 88-case capture plan', () => {
  const root = mkdtempSync(join(tmpdir(), 'nfv-accessibility-plan-'));
  try {
    const setup = fixture(root);
    const first = createAccessibilityCapturePlan(setup.options);
    const second = createAccessibilityCapturePlan(setup.options);
    assert.deepEqual(first, second);
    assert.equal(first.cases.length, 88);
    assert.equal(first.evidenceCaptured, false);
    assert.equal(first.publicationApproved, false);
    assert.deepEqual(validateAccessibilityCapturePlan(first), []);
    assert.doesNotMatch(JSON.stringify(first), new RegExp(root, 'u'));
    assert.doesNotMatch(
      JSON.stringify(first),
      /"(?:serial|udid|deviceId)"\s*:/iu
    );
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('rejects any attempt to turn a plan into passing evidence', () => {
  const root = mkdtempSync(join(tmpdir(), 'nfv-accessibility-plan-claim-'));
  try {
    const setup = fixture(root);
    const plan = createAccessibilityCapturePlan(setup.options);
    plan.evidenceCaptured = true;
    plan.publicationApproved = true;
    plan.cases.pop();
    plan.cases[0].expectedPaths.deviceId = 'raw-device-identifier';
    const errors = validateAccessibilityCapturePlan(plan).join('\n');
    assert.match(errors, /evidenceCaptured must explicitly equal false/u);
    assert.match(errors, /publicationApproved must explicitly equal false/u);
    assert.match(errors, /deterministic 88-case matrix/u);
    assert.match(errors, /must not retain raw device identifiers/u);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('rejects an artifact that does not match the accepted digest', () => {
  const root = mkdtempSync(join(tmpdir(), 'nfv-accessibility-plan-digest-'));
  try {
    const setup = fixture(root);
    setup.options.expectedArtifactSha256.androidApp = 'f'.repeat(64);
    assert.throws(
      () => createAccessibilityCapturePlan(setup.options),
      /Android app artifact does not match the expected SHA-256/u
    );
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('rejects placeholder bytes even when their supplied digest matches', () => {
  const root = mkdtempSync(
    join(tmpdir(), 'nfv-accessibility-plan-placeholder-')
  );
  try {
    const setup = fixture(root);
    const placeholder = Buffer.from('not a release archive');
    writeFileSync(setup.options.artifactFiles.iosApp, placeholder);
    setup.options.expectedArtifactSha256.iosApp = sha256(placeholder);
    assert.throws(
      () => createAccessibilityCapturePlan(setup.options),
      /iOS app artifact must be a ZIP-based release artifact/u
    );
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('rejects fixture bytes that drift from the release manifest', () => {
  const root = mkdtempSync(join(tmpdir(), 'nfv-accessibility-plan-fixture-'));
  try {
    const setup = fixture(root);
    writeFileSync(
      join(root, 'fixtures/office/document.docx'),
      'changed fixture bytes'
    );
    assert.throws(
      () => createAccessibilityCapturePlan(setup.options),
      /document\.docx does not match its manifest bytes and SHA-256/u
    );
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('CLI writes once beneath the SSD artifact plan directory', () => {
  const root = mkdtempSync(join(tmpdir(), 'nfv-accessibility-plan-cli-'));
  try {
    const setup = fixture(root);
    const output = '.artifacts/accessibility/plans/rc1-accessibility-001.json';
    const arguments_ = [
      SCRIPT,
      '--output',
      output,
      '--run-id',
      setup.options.runId,
      '--release',
      RELEASE,
      '--source-commit',
      SOURCE_COMMIT,
      '--fixture-manifest',
      setup.options.fixtureManifestPath,
      '--android-app',
      setup.options.artifactFiles.androidApp,
      '--android-app-sha256',
      setup.options.expectedArtifactSha256.androidApp,
      '--android-engine',
      setup.options.artifactFiles.androidEngine,
      '--android-engine-sha256',
      setup.options.expectedArtifactSha256.androidEngine,
      '--ios-app',
      setup.options.artifactFiles.iosApp,
      '--ios-app-sha256',
      setup.options.expectedArtifactSha256.iosApp,
      '--ios-engine',
      setup.options.artifactFiles.iosEngine,
      '--ios-engine-sha256',
      setup.options.expectedArtifactSha256.iosEngine,
    ];
    const first = spawnSync(process.execPath, arguments_, {
      cwd: root,
      encoding: 'utf8',
    });
    assert.equal(first.status, 0, `${first.stdout}\n${first.stderr}`);
    const plan = JSON.parse(readFileSync(join(root, output), 'utf8'));
    assert.deepEqual(validateAccessibilityCapturePlan(plan), []);

    const second = spawnSync(process.execPath, arguments_, {
      cwd: root,
      encoding: 'utf8',
    });
    assert.equal(second.status, 1);
    assert.match(second.stderr, /refusing to overwrite/u);

    const unknown = spawnSync(
      process.execPath,
      [...arguments_, '--unrecognized-option', 'value'],
      { cwd: root, encoding: 'utf8' }
    );
    assert.equal(unknown.status, 2);
    assert.match(unknown.stderr, /unknown option/u);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});
