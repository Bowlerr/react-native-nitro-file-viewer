import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

const bash = '/bin/bash';
const runner = readFileSync(
  resolve(import.meta.dirname, '../scripts/run-ios-detector-fuzz.sh'),
  'utf8'
);
function excerpt(start, end) {
  const from = runner.indexOf(start);
  assert.notEqual(from, -1, `Missing actual runner excerpt: ${start}`);
  assert.equal(
    runner.indexOf(start, from + start.length),
    -1,
    'Ambiguous runner excerpt start'
  );
  const to = runner.indexOf(end, from + start.length);
  assert.notEqual(to, -1, `Missing actual runner excerpt end: ${end}`);
  return runner.slice(from, to);
}
const cleanup = excerpt('cleanup_workspace=0\n', '\nruns=');
const config = excerpt(
  'runs="${NITRO_FILE_VIEWER_FUZZ_RUNS:-2000}"',
  '\ndeveloper_dir_source='
);
const compiles = excerpt(
  'xcrun --sdk macosx swiftc \\\n  -swift-version 5 \\\n  -module-cache-path "$module_cache" \\\n  -parse-as-library \\\n  -whole-module-optimization',
  '\nstage_output='
);
const bashVersion = spawnSync(bash, ['-c', 'printf "%s" "$BASH_VERSION"'], {
  encoding: 'utf8',
}).stdout;

function exercise(t, { body = 'exit 0', environment = {}, before = '' } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'nfv-ios-fuzz-runner-exit-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const workspace = join(root, 'ios-detector.fixture');
  mkdirSync(workspace);
  writeFileSync(
    join(workspace, 'preserved-input.txt'),
    'synthetic retained failure input\n'
  );
  const script = join(root, 'actual-runner-excerpts.sh');
  writeFileSync(
    script,
    [
      '#!/bin/bash',
      'set -euo pipefail',
      'temporary_parent=$1',
      'build_dir=$2',
      'module_cache="$build_dir/module cache"',
      'snapshot_production="$build_dir/source tree/FileFormatDetector.swift"',
      'snapshot_harness="$build_dir/source tree/harness"',
      before,
      cleanup,
      // A shell function shadows the compiler dispatcher. No compiler or fuzz
      // binary is ever invoked; its exact argument vector is returned to the test.
      'xcrun() { printf "%s\\0" "$@"; printf "\\n"; return "${NFV_FAKE_COMPILER_EXIT:-0}"; }',
      body,
      '',
    ].join('\n')
  );
  const result = spawnSync(bash, [script, root, workspace], {
    encoding: 'utf8',
    timeout: 5000,
    env: { PATH: '/usr/bin:/bin', ...environment },
  });
  return {
    ...result,
    root,
    workspace,
    calls: result.stdout
      .split('\n')
      .filter(Boolean)
      .map((line) => line.split('\0').slice(0, -1)),
  };
}
const completedCompile = `${config}\n${compiles}\ncleanup_workspace=1\nexit 0`;

test('default none sanitizer executes all four actual compile argument lists with zero optional arguments', (t) => {
  const result = exercise(t, { body: completedCompile });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.calls.length, 4);
  assert.deepEqual(
    result.calls.map((args) => args.slice(0, 3)),
    [
      ['--sdk', 'macosx', 'swiftc'],
      ['--sdk', 'macosx', 'clang'],
      ['--sdk', 'macosx', 'swiftc'],
      ['--sdk', 'macosx', 'swiftc'],
    ]
  );
  assert(
    result.calls.every(
      (args) =>
        !args.includes('') && !args.some((arg) => /sanitize=/u.test(arg))
    )
  );
  assert(
    result.calls[0].includes(
      join(result.workspace, 'source tree/FileFormatDetector.swift')
    )
  );
  assert(result.calls[0].includes('-profile-coverage-mapping'));
  assert(result.calls[1].includes('-fno-omit-frame-pointer'));
  assert.equal(existsSync(result.workspace), false);
});

test('address sanitizer retains exactly the intended Swift and Clang flags in every actual command', (t) => {
  const result = exercise(t, {
    body: completedCompile,
    environment: { NITRO_FILE_VIEWER_IOS_FUZZ_SANITIZER: 'address' },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.calls.length, 4);
  for (const args of result.calls) {
    const flags = args.filter((arg) => /sanitize=/u.test(arg));
    assert.deepEqual(flags, [
      args[2] === 'clang' ? '-fsanitize=address' : '-sanitize=address',
    ]);
  }
});

test('release-duration configuration still defaults to address and rejects explicit none before fake compilation', (t) => {
  const automatic = exercise(t, {
    body: completedCompile,
    environment: { NITRO_FILE_VIEWER_FUZZ_SECONDS: '3600' },
  });
  assert.equal(automatic.status, 0, automatic.stderr);
  assert(
    automatic.calls.every((args) =>
      args.some((arg) => /sanitize=address/u.test(arg))
    )
  );
  const none = exercise(t, {
    body: completedCompile,
    environment: {
      NITRO_FILE_VIEWER_FUZZ_SECONDS: '3600',
      NITRO_FILE_VIEWER_IOS_FUZZ_SANITIZER: 'none',
    },
  });
  assert.equal(none.status, 64);
  assert.equal(none.calls.length, 0);
  assert.equal(existsSync(none.workspace), true);
});

test('actual EXIT cleanup preserves explicit nonzero status and failed workspace even after success sentinel was set', (t) => {
  for (const status of [1, 23, 64, 65, 69, 127, 143]) {
    for (const sentinel of [0, 1]) {
      const result = exercise(t, {
        body: `cleanup_workspace=${sentinel}\nexit ${status}`,
      });
      assert.equal(result.status, status, result.stderr);
      assert.equal(
        existsSync(join(result.workspace, 'preserved-input.txt')),
        true
      );
      assert.match(result.stderr, /Retained failed iOS fuzz workspace/u);
    }
  }
});

test('premature zero exit and normal EOF without verified completion become status 65 and retain workspace', (t) => {
  for (const body of ['exit 0', ':']) {
    const result = exercise(t, { body });
    assert.equal(result.status, 65, result.stderr);
    assert.equal(existsSync(result.workspace), true);
    assert.match(result.stderr, /Retained failed iOS fuzz workspace/u);
  }
});

test('verified completion exits zero and removes only the matched temporary workspace', (t) => {
  const result = exercise(t, { body: 'cleanup_workspace=1\n:' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(result.workspace), false);
  assert.equal(existsSync(result.root), true);
  assert.equal(result.stderr, '');
});

test('cleanup failure cannot turn completed work into a green exit', (t) => {
  const result = exercise(t, {
    before: 'rm() { return 73; }',
    body: 'cleanup_workspace=1\nexit 0',
  });
  assert.equal(result.status, 73);
  assert.equal(existsSync(result.workspace), true);
  assert.match(result.stderr, /Could not remove completed iOS fuzz workspace/u);
});

test('cleanup refuses a workspace outside its validated generated-name prefix', (t) => {
  const result = exercise(t, {
    body: 'cleanup_workspace=1\nbuild_dir=$temporary_parent\nexit 0',
  });
  assert.equal(result.status, 65);
  assert.equal(existsSync(result.workspace), true);
});

test('fake compilation failure keeps its original exit status and stops the actual compile sequence', (t) => {
  const result = exercise(t, {
    body: completedCompile,
    environment: { NFV_FAKE_COMPILER_EXIT: '42' },
  });
  assert.equal(result.status, 42, result.stderr);
  assert.equal(result.calls.length, 1);
  assert.equal(existsSync(result.workspace), true);
});

test('configuration failure preserves its existing usage status and never reaches fake compilers', (t) => {
  const result = exercise(t, {
    body: completedCompile,
    environment: { NITRO_FILE_VIEWER_FUZZ_RUNS: '0' },
  });
  assert.equal(result.status, 64);
  assert.equal(result.calls.length, 0);
  assert.equal(existsSync(result.workspace), true);
});

test(
  'Bash 3.2 empty-array nounset regression is nonzero with the actual EXIT cleanup',
  { skip: !bashVersion.startsWith('3.2.') },
  (t) => {
    const result = exercise(t, {
      body: 'optional=()\nprintf "%s" "${optional[@]}"\ncleanup_workspace=1',
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /unbound variable/u);
    assert.equal(existsSync(result.workspace), true);
  }
);
