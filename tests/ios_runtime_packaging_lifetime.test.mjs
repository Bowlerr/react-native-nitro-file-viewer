import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const source = readFileSync(
  join(root, 'scripts/libreoffice/package-ios-runtime-xcframework.sh'),
  'utf8'
);

function section(startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.notEqual(start, -1, startMarker);
  assert.equal(source.indexOf(startMarker, start + startMarker.length), -1);
  const end = source.indexOf(endMarker, start);
  assert.ok(end > start, endMarker);
  return source.slice(start, end);
}

// Execute the production lifetime statements, not a substitute cleanup helper.
// Native tools and ZIP bytes are deliberately tiny synthetic fixtures.
const cleanup = section('cleanup() {\n', '\npayload="$temporary_root/payload"');
const assembly = section(
  'xcframework="$payload/NitroFileViewerLibreOfficeRuntime.xcframework"\n',
  '# xcodebuild may emit AvailableLibraries'
);
const archive = section(
  'archive_name="$IOS_RUNTIME_POD-$runtime_version.zip"\n',
  '\narchive_sha256='
);
const setup = [
  'set -euo pipefail',
  'temporary_root="$NFV_FIXTURE_ROOT"',
  'output_parent="$NFV_FIXTURE_PARENT"',
  'payload="$temporary_root/payload"',
  'runtime_dir="$NFV_FIXTURE_INPUT"',
  'device_library_dir="$temporary_root/device-library"',
  'simulator_library_dir="$temporary_root/simulator-library"',
  'device_library="$device_library_dir/runtime.a"',
  'simulator_library="$simulator_library_dir/runtime.a"',
  'script_dir="$NFV_FIXTURE_SCRIPTS"',
  'runtime_version=1.0.0-test',
  'IOS_RUNTIME_POD=NitroFileViewerLibreOfficeRuntime',
  'simulator_libraries=("$temporary_root/stub-x86_64.a")',
  'stub_objects=("$temporary_root/cokit-stub-x86_64.o")',
  'if [[ "$NFV_FIXTURE_COMBINED" == 1 ]]; then',
  '  simulator_libraries+=("$temporary_root/real-simulator.a")',
  'else',
  '  simulator_libraries+=("$temporary_root/stub-arm64.a")',
  '  stub_objects+=("$temporary_root/cokit-stub-arm64.o")',
  'fi',
  'mkdir -p "$payload" "$device_library_dir" "$simulator_library_dir"',
  'for file in "$device_library" "$simulator_library" "${simulator_libraries[@]}" "${stub_objects[@]}"; do',
  '  printf "fixture-library\\n" > "$file"',
  'done',
  'event() { printf "%s\\n" "$1" >> "$NFV_FIXTURE_EVENTS"; }',
  'xcodebuild() {',
  '  event framework-start',
  '  [[ "$NFV_FIXTURE_FAIL" != framework ]] || return 71',
  '  mkdir -p "$xcframework"',
  '  cp "$device_library" "$xcframework/device.a"',
  '  cp "$simulator_library" "$xcframework/simulator.a"',
  '  event framework-complete',
  '}',
  'rm() {',
  '  local target label=remove-working',
  '  for target in "$@"; do',
  '    [[ "$target" != -* ]] || continue',
  '    case "$target" in "$temporary_root"|"$temporary_root"/*) ;; *) return 99;; esac',
  '    if [[ "$target" == "$temporary_root" ]]; then label=remove-trap; fi',
  '    if [[ "$target" == "$payload" ]]; then label=remove-payload; fi',
  '  done',
  '  event "$label"',
  '  [[ "$label/$NFV_FIXTURE_FAIL" != remove-working/working ]] || return 72',
  '  [[ "$label/$NFV_FIXTURE_FAIL" != remove-payload/payload ]] || return 74',
  '  command rm "$@"',
  '}',
  'zip() {',
  '  event zip-start',
  '  [[ -d "$payload" && -s "$xcframework/device.a" && -s "$xcframework/simulator.a" ]]',
  '  [[ ! -e "$device_library_dir" && ! -e "$simulator_library_dir" ]]',
  '  for file in "${simulator_libraries[@]}" "${stub_objects[@]}"; do [[ ! -e "$file" ]]; done',
  '  [[ "$1 $2 $3 $5" == "-X -9 -q -@" ]]',
  '  cat >/dev/null',
  '  [[ "$NFV_FIXTURE_FAIL" != zip ]] || return 73',
  '  printf "synthetic-zip-not-native-evidence\\n" > "$4"',
  '  event zip-complete',
  '}',
].join('\n');

function runFixture(t, combined, fail = '') {
  const parent = mkdtempSync(
    join(realpathSync(tmpdir()), 'nfv-pack-lifetime-')
  );
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const scratch = mkdtempSync(join(parent, '.nitro-file-viewer-xcframework.'));
  const input = join(parent, 'accepted-input-fixture');
  const scripts = join(parent, 'scripts');
  mkdirSync(input);
  mkdirSync(scripts);
  const sentinel = join(input, 'unchanged.txt');
  writeFileSync(sentinel, 'never a cleanup target\n');
  const events = join(parent, 'events.txt');
  writeFileSync(events, '');
  writeFileSync(
    join(scripts, 'verify-ios-runtime-xcframework.sh'),
    [
      '#!/bin/bash',
      'set -euo pipefail',
      '[[ ! -e "$NFV_FIXTURE_ROOT/payload" && -s "$1" ]]',
      '[[ "$2" == 1.0.0-test ]]',
      'printf "verify\\n" >> "$NFV_FIXTURE_EVENTS"',
      '[[ "$NFV_FIXTURE_FAIL" != verify ]] || exit 75',
    ].join('\n') + '\n',
    { mode: 0o700 }
  );
  const result = spawnSync(
    '/bin/bash',
    ['-c', [setup, cleanup, assembly, archive, 'trap - EXIT'].join('\n')],
    {
      cwd: parent,
      encoding: 'utf8',
      timeout: 5_000,
      maxBuffer: 128 * 1024,
      env: {
        PATH: '/usr/bin:/bin',
        LC_ALL: 'C',
        NFV_FIXTURE_ROOT: scratch,
        NFV_FIXTURE_PARENT: parent,
        NFV_FIXTURE_INPUT: input,
        NFV_FIXTURE_SCRIPTS: scripts,
        NFV_FIXTURE_EVENTS: events,
        NFV_FIXTURE_COMBINED: combined ? '1' : '0',
        NFV_FIXTURE_FAIL: fail,
      },
    }
  );
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  assert.equal(readFileSync(sentinel, 'utf8'), 'never a cleanup target\n');
  return {
    ...result,
    scratch,
    events: readFileSync(events, 'utf8').trim().split('\n'),
  };
}

for (const combined of [false, true]) {
  test(
    combined
      ? 'combined runtime releases working copies before ZIP and payload before verification'
      : 'stub-only runtime releases every generated library and object at the same boundaries',
    (t) => {
      const result = runFixture(t, combined);
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(result.events, [
        'framework-start',
        'framework-complete',
        'remove-working',
        'remove-working',
        'zip-start',
        'zip-complete',
        'remove-payload',
        'verify',
      ]);
      assert.equal(existsSync(join(result.scratch, 'payload')), false);
      assert.equal(
        existsSync(
          join(
            result.scratch,
            'NitroFileViewerLibreOfficeRuntime-1.0.0-test.zip'
          )
        ),
        true
      );
    }
  );
}

for (const [failure, exit, absent] of [
  [
    'framework',
    71,
    ['framework-complete', 'remove-working', 'zip-start', 'verify'],
  ],
  ['working', 72, ['zip-start', 'zip-complete', 'remove-payload', 'verify']],
  ['zip', 73, ['zip-complete', 'remove-payload', 'verify']],
  ['payload', 74, ['verify']],
  ['verify', 75, []],
]) {
  test(
    failure + ' failure retains fail-fast behavior and the original EXIT trap',
    (t) => {
      const result = runFixture(t, true, failure);
      assert.equal(result.status, exit, result.stderr);
      assert.equal(result.events.at(-1), 'remove-trap');
      for (const event of absent)
        assert.equal(result.events.includes(event), false);
      assert.equal(existsSync(result.scratch), false);
    }
  );
}

test('canonical package retains exhaustive verification before metadata, checksums and promotion', () => {
  const verification = source.indexOf(
    '"$script_dir/verify-ios-runtime-xcframework.sh" "$archive_path" "$runtime_version" >/dev/null'
  );
  for (const marker of [
    'archive_sha256=$(shasum -a 256 "$archive_path"',
    'provenance_name="$IOS_RUNTIME_POD-$runtime_version-provenance.json"',
    'for file in "${artifact_files[@]}"; do',
    'mv "$temporary_root" "$output_dir"',
    'trap - EXIT',
  ]) {
    assert.ok(source.indexOf(marker) > verification, marker);
  }
  assert.match(source, /stub_objects=\(\)/);
  assert.match(source, /stub_objects\+=\("\$object"\)/);
  assert.doesNotMatch(source, /"\$temporary_root"\/cokit-stub-\*\.o/);
  assert.match(
    cleanup,
    /"\$output_parent"\/\.nitro-file-viewer-xcframework\.\*/
  );
});
