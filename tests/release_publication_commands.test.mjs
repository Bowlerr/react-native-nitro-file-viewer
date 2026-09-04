import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';

const PROJECT = resolve(import.meta.dirname, '..');
const REPORT_PATH = join(PROJECT, 'docs/RELEASE_REPORT.md');
const REPORT = readFileSync(REPORT_PATH, 'utf8');
const RELEASE_NOTES_PATH = join(PROJECT, '.github/releases/1.0.0-rc.1.md');
const RELEASE_NOTES = readFileSync(RELEASE_NOTES_PATH, 'utf8');
const FROZEN_PACKAGE_NOTES_PATH = join(
  PROJECT,
  'docs/RELEASE_NOTES_1.0.0_RC1.md'
);
const FROZEN_PACKAGE_NOTES = readFileSync(FROZEN_PACKAGE_NOTES_PATH);
const PACKAGE = JSON.parse(readFileSync(join(PROJECT, 'package.json'), 'utf8'));
const START = REPORT.indexOf(
  '## Publication commands — prohibited until explicit approval'
);
const END = REPORT.indexOf('\n## Approval record', START);

assert.notEqual(START, -1, 'publication-command section is missing');
assert.notEqual(END, -1, 'publication-command section has no end marker');
const PUBLICATION = REPORT.slice(START, END);
const NORMALIZED_PUBLICATION = PUBLICATION.replace(/\s+/gu, ' ');

function occurrences(text, value) {
  return text.split(value).length - 1;
}

test('publication section remains explicitly approval-gated', () => {
  for (const text of [
    'prohibited until explicit approval',
    'They have **not** been run.',
    'qualified legal review',
    'release approval',
    'production-signing approval',
    'This next command makes the GitHub assets public and needs a separate final approval.',
    'Even the validation-only upload is an external write and requires explicit approval',
    'After a separate final approval',
  ]) {
    assert.ok(
      NORMALIZED_PUBLICATION.includes(text),
      `missing approval boundary: ${text}`
    );
  }
});

test('iOS assets require authorized local signing and public-key reopen first', () => {
  const signer =
    'node scripts/repository/cocoapods/sign-ios-runtime-release-root.mjs';
  assert.equal(occurrences(PUBLICATION, signer), 2);
  for (const text of [
    'unset GH_TOKEN GITHUB_TOKEN COCOAPODS_TRUNK_TOKEN',
    'NFV_IOS_RELEASE_GPG_KEY_FINGERPRINT',
    'NFV_IOS_RELEASE_SIGNING_AUTHORIZATION_SHA256',
    '--authorization "$NFV_IOS_SIGNING_AUTHORIZATION"',
    '--legal-approval "$NFV_IOS_LEGAL_APPROVAL"',
    '--release-approval "$NFV_IOS_RELEASE_APPROVAL"',
    '--output "$NFV_IOS_SIGNATURE_OVERLAY"',
    '--verify-existing "$NFV_IOS_SIGNATURE_OVERLAY"',
    'The exact source root must still reopen as `UNSIGNED_NON_PUBLISHABLE`',
  ]) {
    assert.ok(
      NORMALIZED_PUBLICATION.includes(text),
      `missing iOS signing guard: ${text}`
    );
  }
});

test('GitHub draft command includes the complete exact iOS review set', () => {
  for (const flag of [
    '--draft',
    '--prerelease',
    '--latest=false',
    '--verify-tag',
  ]) {
    assert.ok(PUBLICATION.includes(flag), `missing GitHub flag: ${flag}`);
  }
  for (const name of [
    'NitroFileViewerLibreOfficeRuntime-1.0.0-rc.1.zip',
    'NitroFileViewerLibreOfficeRuntime.podspec',
    'NitroFileViewerLibreOfficeRuntime-1.0.0-rc.1-sbom.cdx.json',
    'NitroFileViewerLibreOfficeRuntime-1.0.0-rc.1-source-link-sbom.cdx.json',
    'NitroFileViewerLibreOfficeRuntime-1.0.0-rc.1-provenance.json',
  ]) {
    assert.ok(
      PUBLICATION.includes(`$NFV_IOS_RELEASE_SOURCE_ROOT/${name}`),
      `missing iOS primary asset: ${name}`
    );
    assert.ok(
      PUBLICATION.includes(`$NFV_IOS_SIGNATURE_OVERLAY/${name}.asc`),
      `missing iOS signature asset: ${name}.asc`
    );
  }
  for (const text of [
    '$NFV_IOS_RELEASE_SOURCE_ROOT/checksums.sha256',
    '$NFV_IOS_SIGNATURE_OVERLAY/signing-receipt.json',
    'CollaboraOnline-4fc9205507bc015076ef729ea33bde5fefff8c22.tar.gz',
    'NitroFileViewerLibreOfficeRuntime-1.0.0-rc.1-build-support.zip',
    '$NFV_RELEASE_ROOT/SHA256SUMS',
  ]) {
    assert.ok(PUBLICATION.includes(text), `missing release asset: ${text}`);
  }
  assert.equal(PUBLICATION.includes('$NFV_RELEASE_ROOT/ios-runtime/'), false);
  assert.ok(
    PUBLICATION.includes('--notes-file "$PWD/.github/releases/1.0.0-rc.1.md"')
  );
  assert.equal(
    PUBLICATION.includes('--notes-file "$PWD/docs/RELEASE_NOTES_1.0.0_RC1.md"'),
    false
  );
});

test('repository-only RC notes remain package-excluded and fail closed', () => {
  for (const text of [
    'Draft — do not publish.',
    '7 PASS / 30 PARTIAL / 5 OPEN (35 blockers)',
    'd028d1216794ac8b99716a9acb7f85698059a2e989a0d17fa6164982faa0b22e',
    'ef54b7cf11b4c9a0a8db7033be75127958ddb26b6e166373f0b08a2f1abc8bb0',
    '5f1b5e4c23473ec691b25475e772f70bb3b18f10d0fad63cefaefa76d5c68694',
    '24539184a898162e50f0f2b5f433b1a5ba43ad4f2a0c76924d01a0571356f625',
    '7315a74dd013ae417ef050494944a5afbb45d37f3365253036d3a4a5d37bb7c3',
    'zero signatures',
    'Exact-current device security, accessibility, performance, lifecycle',
    'Refresh this repository-only note from the final exact evidence',
  ]) {
    assert.ok(RELEASE_NOTES.includes(text), `missing RC-note guard: ${text}`);
  }
  assert.equal(
    PACKAGE.files.some(
      (entry) => entry === '.github' || entry.startsWith('.github/')
    ),
    false
  );
  assert.equal(
    createHash('sha256').update(FROZEN_PACKAGE_NOTES).digest('hex'),
    'be65fbf11ab4246f96fe3c645e438c16553ce60bebd6cad36c2d809fc9a25f8a'
  );
});

test('Maven, CocoaPods, npm, and stable-version commands remain represented', () => {
  for (const text of [
    'sign-prepared-central-bundle.mjs',
    'publishingType=USER_MANAGED',
    '/api/v1/publisher/status?id=$CENTRAL_DEPLOYMENT_ID',
    '/api/v1/publisher/deployment/$CENTRAL_DEPLOYMENT_ID',
    'pod spec lint',
    'pod trunk push',
    '$NFV_IOS_RELEASE_SOURCE_ROOT/NitroFileViewerLibreOfficeRuntime.podspec',
    'gh workflow run publish-npm.yml',
    '-f dist_tag=next',
    'npm publish --provenance',
    'The stable `1.0.0` sequence repeats the entire artifact build',
  ]) {
    assert.ok(
      NORMALIZED_PUBLICATION.includes(text),
      `missing publication step: ${text}`
    );
  }
  assert.ok(
    PUBLICATION.includes(
      'https://central.sonatype.org/publish/publish-portal-api/'
    )
  );
  assert.ok(
    PUBLICATION.includes('https://cli.github.com/manual/gh_release_create')
  );
  assert.ok(
    PUBLICATION.includes(
      'https://guides.cocoapods.org/making/getting-setup-with-trunk.html'
    )
  );
});

test('every retained publication shell block is syntactically valid', () => {
  const blocks = [...PUBLICATION.matchAll(/```sh\n([\s\S]*?)```/gu)].map(
    (match) => match[1]
  );
  assert.equal(blocks.length, 6);
  for (const [index, block] of blocks.entries()) {
    assert.doesNotThrow(
      () =>
        execFileSync('bash', ['-n'], {
          input: block,
          stdio: ['pipe', 'pipe', 'pipe'],
        }),
      `publication shell block ${index + 1} is not valid Bash`
    );
  }
});

test('checked-in iOS signing inputs remain non-authorizing', () => {
  const manifest = JSON.parse(
    readFileSync(
      join(
        PROJECT,
        'scripts/repository/cocoapods/ios-runtime-1.0.0-rc.1-exact-current.json'
      ),
      'utf8'
    )
  );
  const authorization = JSON.parse(
    readFileSync(
      join(
        PROJECT,
        'scripts/repository/cocoapods/ios-signing-authorization.example.json'
      ),
      'utf8'
    )
  );
  assert.equal(manifest.status, 'UNSIGNED_NON_PUBLISHABLE');
  assert.equal(manifest.output.signatureFiles, 0);
  assert.equal(manifest.gates.releaseReady, false);
  assert.equal(manifest.gates.productionSigned, false);
  assert.equal(authorization.decision, 'not-approved');
  assert.equal(authorization.productionSigningAuthorized, false);
  assert.equal(authorization.externalOperations.uploadAuthorized, false);
  assert.equal(authorization.externalOperations.publicationAuthorized, false);
});
