import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const packager = readFileSync(
  join(root, 'scripts/libreoffice/package-corresponding-source.sh'),
  'utf8'
);
const patchesRoot = join(root, 'third_party/libreoffice/patches');
const budgetPatch = '0016-document-import-budget-and-viewer-hardening.patch';
const gperfPatch = '0017-fontconfig-gperf-toolchain.patch';

function stack(name) {
  const body = packager.match(
    new RegExp(`${name}=\\(\\n([\\s\\S]*?)\\n\\)`)
  )?.[1];
  assert.ok(body, `missing ${name}`);
  return [...body.matchAll(/"\$([a-z_]+)"/g)].map((match) => match[1]);
}

function manifest(name) {
  return readFileSync(join(root, 'third_party/libreoffice', name), 'utf8');
}

function patchDigest(name) {
  return createHash('sha256')
    .update(readFileSync(join(patchesRoot, name)))
    .digest('hex');
}

test('nested Fontconfig patch keeps complete context for strict zero-fuzz application', () => {
  const patch = readFileSync(join(patchesRoot, gperfPatch), 'utf8');
  const section = patch.split(
    'diff --git a/engine/external/fontconfig/use-selected-gperf-for-type-probe.patch.1 '
  )[1];
  assert.ok(section, 'missing selected-gperf nested patch');
  const addedHunk = section.match(/@@ -0,0 \+1,(\d+) @@\n([\s\S]*)/);
  assert.ok(addedHunk);
  const addedLines = addedHunk[2].split('\n');
  assert.equal(addedLines.pop(), '', 'complete final newline');
  assert.ok(addedLines.every((line) => line.startsWith('+')));
  assert.equal(addedLines.length, Number(addedHunk[1]));
  const nestedLines = addedLines.map((line) => line.slice(1));
  const header = nestedLines[2].match(/^@@ -19803,(\d+) \+19803,(\d+) @@ fi$/);
  assert.ok(header);
  const body = nestedLines.slice(3);
  assert.equal(
    body.filter((line) => /^[ -]/.test(line)).length,
    Number(header[1])
  );
  assert.equal(
    body.filter((line) => /^[ +]/.test(line)).length,
    Number(header[2])
  );
  assert.deepEqual(
    body.slice(-3),
    [
      ' cat confdefs.h - <<_ACEOF >conftest.$ac_ext',
      ' /* end confdefs.h.  */',
      ' ',
    ],
    'retain the third trailing context line; two lines caused the GNU zero-fuzz failure'
  );
  assert.ok(
    body.includes('-fc_gperf_test="$(echo \'foo\' | gperf -L ANSI-C)"')
  );
  assert.ok(
    body.includes('+fc_gperf_test="$(echo \'foo\' | "$GPERF" -L ANSI-C)"')
  );
  const payload = `${nestedLines.join('\n')}\n`;
  const blob = createHash('sha1')
    .update(`blob ${Buffer.byteLength(payload)}\0`)
    .update(payload)
    .digest('hex');
  assert.ok(section.includes(`index 000000000..${blob.slice(0, 9)}\n`));
});

test('Android and iOS source stacks put both new patches after shared security patches', () => {
  assert.deepEqual(stack('android_patch_stack').slice(0, 5), [
    'patch_path',
    'curl_patch_path',
    'import_budget_patch_path',
    'fontconfig_gperf_patch_path',
    'compat_patch_path',
  ]);
  assert.equal(stack('android_patch_stack').at(-1), 'packaging_ndk_patch_path');
  assert.deepEqual(stack('android_patch_stack').slice(-3), [
    'android_page_size_patch_path',
    'projection_patch_path',
    'packaging_ndk_patch_path',
  ]);
  assert.deepEqual(stack('ios_patch_stack'), [
    'patch_path',
    'curl_patch_path',
    'import_budget_patch_path',
    'fontconfig_gperf_patch_path',
    'ios_compat_patch_path',
    'zxing_determinism_patch_path',
  ]);
  assert.deepEqual(
    manifest('ios-compatibility-patches.sha256')
      .trimEnd()
      .split('\n')
      .map((line) => line.split('patches/')[1]),
    [
      gperfPatch,
      '0005-curl-no-tls-backend.patch',
      '0013-deterministic-internal-zxing-tosvg.patch',
      '0006-mobile-omit-vcl-demo-source-path.patch',
      '0020-ios-xcode-27-minimum-ios-15.patch',
      '0021-ios-presentation-query.patch',
      '0022-ios-cjk-font-fallback.patch',
      '0023-ios-xcode-27-coregraphics-flag-casts.patch',
      '0024-ios-uniform-type-identifiers.patch',
    ]
  );
  assert.match(packager, /for ios_patch in "\$\{ios_patch_stack\[@\]\}"; do/);
  assert.match(
    packager,
    /GIT_INDEX_FILE="\$ios_index" git -C "\$checkout_dir" apply --cached "\$ios_patch"/
  );
});

test('patches are checksum-pinned and present in source output and checksum list', () => {
  for (const [name, manifests] of [
    [budgetPatch, ['security-patches.sha256']],
    [
      gperfPatch,
      [
        'android-compatibility-patches.sha256',
        'ios-compatibility-patches.sha256',
      ],
    ],
    [
      '0018-ios-arial-narrow-open-sans-condensed-substitution.patch',
      ['ios-resource-patches.sha256'],
    ],
    [
      'nfv-presentation-query-source-projection.patch',
      ['android-source-projection-patches.sha256'],
    ],
  ]) {
    const digest = patchDigest(name);
    for (const manifestName of manifests) {
      assert.ok(
        manifest(manifestName)
          .split('\n')
          .includes(`${digest}  patches/${name}`),
        `${manifestName} must pin ${name}`
      );
    }
    assert.ok(packager.includes(`"$temporary_root/${name}"`));
    assert.ok(packager.includes(`  "${name}" \\`));
  }
  assert.match(
    packager,
    /actual_security_manifest_sha.*SECURITY_PATCH_SHA256/s
  );
  assert.match(
    packager,
    /actual_compat_manifest_sha.*ANDROID_COMPAT_PATCH_SHA256/s
  );
  assert.match(
    packager,
    /actual_ios_compat_manifest_sha.*IOS_COMPAT_PATCH_SHA256/s
  );
});

test('approved checkout paths come from the patched Git index, not a fixed inventory', () => {
  const budgetPaths = execFileSync(
    'git',
    ['apply', '--numstat', join(patchesRoot, budgetPatch)],
    { encoding: 'utf8' }
  )
    .trimEnd()
    .split('\n')
    .map((line) => line.split('\t')[2]);
  assert.equal(budgetPaths.length, 123);
  assert.equal(new Set(budgetPaths).size, 123);
  assert.ok(budgetPaths.includes('engine/comphelper/source/misc/hash.cxx'));
  assert.ok(budgetPaths.includes('engine/oox/source/crypto/AgileEngine.cxx'));
  assert.ok(
    budgetPaths.includes('engine/oox/source/crypto/Standard2007Engine.cxx')
  );
  assert.ok(budgetPaths.includes('engine/oox/CppunitTest_oox_crypto.mk'));
  assert.ok(budgetPaths.includes('engine/package/source/xstor/xfactory.cxx'));
  assert.ok(
    budgetPaths.includes('engine/package/CppunitTest_package2_test.mk')
  );
  assert.ok(budgetPaths.includes('engine/include/COKit/COKitImportBudget.h'));
  assert.ok(budgetPaths.includes('engine/sot/source/sdstor/stgstrms.cxx'));
  assert.ok(budgetPaths.includes('engine/sc/source/ui/docshell/docsh.cxx'));
  assert.ok(budgetPaths.includes('engine/sfx2/source/doc/objxtor.cxx'));
  assert.match(packager, /diff --cached --name-only --no-renames -z HEAD/);
  assert.match(packager, /done < "\$patch_validation_root\/patched-files\.z"/);
  assert.match(
    packager,
    /git -C "\$checkout_dir" diff HEAD --name-only --no-renames -z/
  );
  assert.match(
    packager,
    /git -C "\$checkout_dir" ls-files --others --exclude-standard -z/
  );
  assert.match(
    packager,
    /git -C "\$checkout_dir" add -A -- "\$\{patched_files\[@\]\}"/
  );
  assert.match(packager, /"\$actual_tree" != "\$expected_tree"/);
  assert.doesNotMatch(packager, /patched_files=\(\s*'engine\//);
});

test('iOS validation index takes joined-source then resource patches after the path map', () => {
  const overlay = packager.indexOf('ios-simulator-build-path-map.mjs" --patch');
  const joined = packager.indexOf('apply --cached "$joined_source_root/patches/$joined_patch"');
  const resource = packager.indexOf('apply --cached "$ios_resource_patch_path"');
  assert.ok(overlay > 0 && joined > overlay && resource > joined);
  assert.ok(resource < packager.indexOf('\ncleanup_patch_validation\n'));
  assert.match(packager, /actual_projection_manifest_sha.*ANDROID_SOURCE_PROJECTION_PATCH_SET_SHA256/s);
  assert.match(packager, /ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256=\$ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256"\)/);
});

test('projection postimages must be regular non-symlink engine files before checksum', () => {
  const guard = packager.indexOf('source-projection postimage is missing or unsafe');
  const check = packager.indexOf('shasum -a 256 -c "$projection_postimages_path"');
  assert.ok(guard > 0 && check > guard);
  assert.match(packager, /"\$postimage_path" != engine\/\*/);
  assert.match(packager, /-L "\$checkout_dir\/\$postimage_path"/);
});
