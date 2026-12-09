import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = process.env.NFV_TEST_REPO ?? path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const fixture = fileURLToPath(new URL('./fixtures/ios_runtime_modes.rb', import.meta.url));
const prefix = 'NITRO_FILE_VIEWER_';

test('actual iOS podspec keeps default binary, Lite and manual runtime modes distinct (controlled Pod DSL)', async t => {
  const scratch = mkdtempSync(path.join(tmpdir(), 'nfv-podspec-modes-'));
  t.after(() => rmSync(scratch, { recursive: true }));
  const manual = path.join(scratch, 'manual');
  for (const relative of ['libraries', 'resources', 'notices']) {
    mkdirSync(path.join(manual, relative), { recursive: true });
  }
  writeFileSync(path.join(manual, 'engine-metadata.env'), readFileSync(path.join(root, 'third_party/libreoffice/revision.env')));
  writeFileSync(path.join(manual, 'ios-all-static-libs.list'), 'libraries/libtest.a\n');
  writeFileSync(path.join(manual, 'libraries/libtest.a'), '!<arch>\n');
  writeFileSync(path.join(manual, 'resources/test.ini'), 'controlled fixture\n');
  writeFileSync(path.join(manual, 'notices/LibreOffice-test'), 'controlled fixture\n');
  const distribution = readFileSync(path.join(root, 'third_party/libreoffice/distribution.env'), 'utf8');
  const runtimePod = distribution.match(/^IOS_RUNTIME_POD=(.+)$/mu)[1];
  const cases = [
    { name: 'unset/default selects binary with full bridge', env: {}, mode: 'binary' },
    { name: 'explicit binary selects full bridge', env: { USE_BINARY_RUNTIME: '1' }, mode: 'binary' },
    { name: 'explicit binary zero retains stable default', env: { USE_BINARY_RUNTIME: '0' }, mode: 'binary' },
    { name: 'Lite-only has no runtime dependency or full-engine definitions', env: { LITE: '1' }, mode: 'lite' },
    { name: 'manual-only accepts an absolute validated runtime', env: { LIBREOFFICE_IOS_RUNTIME_DIR: manual }, mode: 'manual' },
    { name: 'empty manual override cannot silently disable the engine', env: { LIBREOFFICE_IOS_RUNTIME_DIR: '' }, error: /non-empty absolute path; unset it/u },
    { name: 'relative manual override rejects at entry', env: { LIBREOFFICE_IOS_RUNTIME_DIR: 'relative/runtime' }, error: /non-empty absolute path/u },
    { name: 'manual plus binary rejects', env: { LIBREOFFICE_IOS_RUNTIME_DIR: manual, USE_BINARY_RUNTIME: '1' }, error: /manual LibreOffice runtime cannot be combined/u },
    { name: 'manual plus Lite rejects', env: { LIBREOFFICE_IOS_RUNTIME_DIR: manual, LITE: '1' }, error: /manual LibreOffice runtime cannot be combined/u },
    { name: 'binary plus Lite rejects', env: { USE_BINARY_RUNTIME: '1', LITE: '1' }, error: /cannot both be enabled/u },
    { name: 'invalid binary flag rejects', env: { USE_BINARY_RUNTIME: 'yes' }, error: /must be 0 or 1/u },
    { name: 'invalid Lite flag rejects', env: { LITE: '' }, error: /must be 0 or 1/u },
    { name: 'missing manual directory rejects', env: { LIBREOFFICE_IOS_RUNTIME_DIR: path.join(scratch, 'missing') }, error: /directory does not exist/u },
  ];
  for (const entry of cases) {
    await t.test(entry.name, () => {
      const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith(prefix)));
      for (const [key, value] of Object.entries(entry.env)) env[prefix + key] = value;
      const run = spawnSync(process.env.NFV_TEST_RUBY ?? 'ruby', [fixture, path.join(root, 'NitroFileViewer.podspec')], {
        cwd: root, env, encoding: 'utf8', timeout: 15000, maxBuffer: 1048576,
      });
      assert.ifError(run.error);
      assert.equal(run.signal, null);
      assert.equal(run.status, 0, run.stderr);
      assert.equal(run.stderr, '');
      const result = JSON.parse(run.stdout);
      if (entry.error) {
        assert.equal(result.ok, false);
        assert.match(result.error, entry.error);
        return;
      }
      assert.equal(result.ok, true, result.error);
      const spec = result.spec;
      assert.equal(Object.hasOwn(spec.dependencies, runtimePod), entry.mode === 'binary');
      const definitions = spec.pod_target_xcconfig?.GCC_PREPROCESSOR_DEFINITIONS ?? '';
      for (const name of ['NITRO_FILE_VIEWER_ENABLE_LIBREOFFICEKIT', 'NITRO_FILE_VIEWER_INCLUDE_LIBREOFFICE_NATIVE_CODE', 'IOS', 'DISABLE_DYNLOADING']) {
        assert.equal(definitions.includes(name + '=1'), entry.mode !== 'lite', name);
      }
      if (entry.mode === 'manual') {
        assert.equal(spec.vendored_libraries.length, 1);
        // The podspec canonicalises the runtime; macOS temp directories sit behind /private.
        assert.equal(realpathSync(path.resolve(root, spec.vendored_libraries[0])), realpathSync(path.join(manual, 'libraries/libtest.a')));
        assert.equal(spec.resources.length, 2);
      }
    });
  }
});
