import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const verifier = resolve('scripts/android/verify-release-offline-manifest.sh');

function mergedManifest({
  duplicateOffice = false,
  internetPermission = false,
  officeExported = 'false',
  officeIsolated = null,
} = {}) {
  const office = `
    <service
      android:name="com.margelo.nitro.nitrofileviewer.LibreOfficeWorkerService"
      android:enabled="true"
      android:exported="${officeExported}"
      ${officeIsolated === null ? '' : `android:isolatedProcess="${officeIsolated}"`}
      android:process=":nitro_file_viewer_office"
      android:stopWithTask="true" />`;
  return `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  ${internetPermission ? '<uses-permission android:name="android.permission.INTERNET" />' : ''}
  <application>
    <service
      android:name="com.margelo.nitro.nitrofileviewer.IsolatedPdfRenderService"
      android:enabled="true"
      android:exported="false"
      android:isolatedProcess="true"
      android:process=":nitro_file_viewer_pdf"
      android:stopWithTask="true" />
    ${office}
    ${duplicateOffice ? office : ''}
  </application>
</manifest>
`;
}

function verifyFixture(testContext, manifest) {
  const root = mkdtempSync(join(tmpdir(), 'nfv-office-containment-'));
  testContext.after(() => rmSync(root, { force: true, recursive: true }));
  const path = join(root, 'AndroidManifest.xml');
  writeFileSync(path, manifest);
  return spawnSync('bash', [verifier, path], { encoding: 'utf8' });
}

test('accepts the explicit isolated-PDF and same-UID private-Office boundary', (testContext) => {
  const result = verifyFixture(testContext, mergedManifest());
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /private same-UID Office worker/u);
});

test('rejects an exported or duplicate Office worker', (testContext) => {
  const exported = verifyFixture(
    testContext,
    mergedManifest({ officeExported: 'true' })
  );
  assert.notEqual(exported.status, 0);
  assert.match(exported.stderr, /must be non-exported/u);

  const duplicate = verifyFixture(
    testContext,
    mergedManifest({ duplicateOffice: true })
  );
  assert.notEqual(duplicate.status, 0);
  assert.match(duplicate.stderr, /exactly one/u);
});

test('rejects a false isolated-UID claim for the current Office runtime', (testContext) => {
  const result = verifyFixture(
    testContext,
    mergedManifest({ officeIsolated: 'true' })
  );
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /unexpectedly claims isolated-UID operation/u);
});

test('rejects network permissions in the final merged Release manifest', (testContext) => {
  const result = verifyFixture(
    testContext,
    mergedManifest({ internetPermission: true })
  );
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Networking permission found/u);
});

test('keeps PDF and Office password IPC within the public UTF-16 ceiling', () => {
  const officeProtocol = readFileSync(
    'android/src/main/java/com/margelo/nitro/nitrofileviewer/LibreOfficeWorkerProtocol.kt',
    'utf8'
  );
  const pdfProtocol = readFileSync(
    'android/src/main/java/com/margelo/nitro/nitrofileviewer/IsolatedPdfProtocol.kt',
    'utf8'
  );
  const officeWorker = readFileSync(
    'android/src/main/java/com/margelo/nitro/nitrofileviewer/LibreOfficeWorkerService.kt',
    'utf8'
  );
  const pdfWorker = readFileSync(
    'android/src/main/java/com/margelo/nitro/nitrofileviewer/IsolatedPdfRenderService.kt',
    'utf8'
  );

  for (const protocol of [officeProtocol, pdfProtocol]) {
    assert.match(protocol, /MAXIMUM_PASSWORD_UTF16_UNITS = 4_096/u);
    assert.match(
      protocol,
      /MAXIMUM_PASSWORD_BYTES = 4 \* MAXIMUM_PASSWORD_UTF16_UNITS/u
    );
  }
  assert.match(
    officeWorker,
    /password\.size <= LibreOfficeWorkerProtocol\.MAXIMUM_PASSWORD_BYTES/u
  );
  assert.match(
    pdfWorker,
    /password\.size <= IsolatedPdfProtocol\.MAXIMUM_PASSWORD_BYTES/u
  );
});
