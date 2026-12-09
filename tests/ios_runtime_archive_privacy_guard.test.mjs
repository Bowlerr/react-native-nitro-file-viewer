import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

// Exercise only the actual privacy tail. No archive, native tool, or runtime
// artifact is opened: scanner inputs and failures below are synthetic fixtures.
const source = readFileSync(
  resolve('scripts/libreoffice/verify-ios-runtime-xcframework.sh'),
  'utf8'
);
const startMarker = 'artifact_leak_pattern=';
const endMarker = 'echo "iOS LibreOffice XCFramework verified:';
const start = source.indexOf(startMarker);
const end = source.indexOf(endMarker);
assert.ok(start > 0 && end > start);
assert.equal(source.indexOf(startMarker, start + 1), -1);
assert.equal(source.indexOf(endMarker, end + 1), -1);
const guard = source.slice(start, end);
const expectedPatterns = [
  [
    'artifact_leak_pattern',
    '/Users/|/home/|/Volumes/[A-Za-z0-9._-]+/|[A-Za-z]:\\\\Users\\\\|NITRO_FILE_VIEWER_LIBREOFFICE_[A-Z_]*=|\\b(AKIA|ASIA)[A-Z0-9]{16}\\b|\\bgh[pousr]_[A-Za-z0-9]{30,255}\\b|\\bgithub_pat_[A-Za-z0-9_]{50,255}\\b|\\bnpm_[A-Za-z0-9]{30,255}\\b|\\bxox[baprs]-[A-Za-z0-9-]{20,255}\\b|https?://[^/[:space:]:@]+:[^/[:space:]@]+@',
  ],
  [
    'private_key_block_pattern',
    '-{5}BEGIN (RSA |EC |DSA |OPENSSH )?PRIVATE KEY-{5}[[:space:]A-Za-z0-9+/=,:()._-]+-{5}END (RSA |EC |DSA |OPENSSH )?PRIVATE KEY-{5}|-{5}BEGIN PGP PRIVATE KEY BLOCK-{5}[[:space:]A-Za-z0-9+/=,:()._-]+-{5}END PGP PRIVATE KEY BLOCK-{5}',
  ],
];
const failure = 'iOS runtime archive privacy scanner failed.\n';
const rejected =
  'iOS runtime archive exposes a private build path, environment setting, or credential material.\n';
const clean = 'ARCHIVE_PRIVACY_GUARD_CLEAN\n';
const realRg = spawnSync('/bin/bash', ['-c', 'command -v rg'], {
  encoding: 'utf8',
  timeout: 5000,
});
assert.equal(realRg.status, 0);
const realRgPath = realRg.stdout.trim();

function mockScanner() {
  const fs = require('node:fs');
  const path = require('node:path');
  const cp = require('node:child_process');
  const options = JSON.parse(
    fs.readFileSync(process.env.fixtureOptions, 'utf8')
  );
  const args = process.argv.slice(2);
  const rule = args.includes('-U') ? 'private-key-block' : 'artifact-leak';
  fs.appendFileSync(
    process.env.fixtureCalls,
    JSON.stringify({ rule, args, cwd: process.cwd() }) + '\n'
  );
  if (options.real) {
    const result = cp.spawnSync(options.real, args, {
      stdio: 'inherit',
      timeout: 5000,
    });
    process.exit(result.status === null ? 2 : result.status);
  }
  const scan = options.scans[rule];
  if (scan.stderr) process.stderr.write(scan.stderr);
  const output = scan.base64
    ? Buffer.from(scan.base64, 'base64')
    : Buffer.from(scan.output || '');
  if (output.length) fs.writeSync(1, output);
  if (scan.readFailure) {
    const file = path.join(
      process.env.temporary_root,
      'privacy-artifact-filenames.nul'
    );
    fs.unlinkSync(file);
    fs.mkdirSync(file);
  }
  if (scan.signal) {
    process.kill(process.pid, scan.signal);
    return;
  }
  process.exit(scan.status);
}

function harness(options = {}) {
  const root = realpathSync(
    mkdtempSync(join(tmpdir(), 'nfv-ios-archive-privacy-'))
  );
  try {
    const payload = join(root, 'synthetic payload');
    const metadata = join(root, 'scan metadata');
    const bin = join(root, 'bin');
    mkdirSync(payload);
    mkdirSync(metadata);
    mkdirSync(bin);
    for (const [name, bytes] of Object.entries(options.files || {})) {
      const file = join(payload, name);
      mkdirSync(resolve(file, '..'), { recursive: true });
      writeFileSync(file, bytes);
    }
    if (options.writeFailure) {
      mkdirSync(join(metadata, 'privacy-artifact-filenames.nul'));
    }
    const settings = join(root, 'settings.json');
    const callsFile = join(root, 'calls.jsonl');
    writeFileSync(
      settings,
      JSON.stringify({
        real: options.real ? realRgPath : null,
        scans: {
          'artifact-leak': options.artifact || { status: 1 },
          'private-key-block': options.privateKey || { status: 1 },
        },
      })
    );
    writeFileSync(
      join(bin, 'rg'),
      '#!' + process.execPath + '\n(' + mockScanner.toString() + ')();\n',
      { mode: 0o755 }
    );
    const script = join(root, 'privacy-tail.sh');
    writeFileSync(
      script,
      'set -euo pipefail\n' +
        (options.closeStderr ? 'exec 2>&-\n' : '') +
        guard +
        "printf '%s\\n' ARCHIVE_PRIVACY_GUARD_CLEAN\n"
    );
    const result = spawnSync('/bin/bash', [script], {
      encoding: 'utf8',
      timeout: 10000,
      maxBuffer: 64 * 1024,
      env: {
        ...process.env,
        PATH: bin + ':' + process.env.PATH,
        LC_ALL: 'C',
        payload: options.missingPayload ? join(root, 'absent') : payload,
        temporary_root: metadata,
        fixtureOptions: settings,
        fixtureCalls: callsFile,
      },
    });
    assert.equal(result.error, undefined);
    assert.equal(result.signal, null);
    let calls = [];
    try {
      calls = readFileSync(callsFile, 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    assert.ok(!result.stdout.includes(root));
    assert.ok(!result.stderr.includes(root));
    return { ...result, calls, payload };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function assertScans(result, count = 2) {
  assert.equal(result.calls.length, count);
  for (const call of result.calls) {
    assert.ok(call.args.includes('-a'), 'binary-as-text scan retained');
    assert.ok(call.args.includes('-l'), 'only filenames may be emitted');
    assert.ok(call.args.includes('-0'), 'filenames must be NUL delimited');
    assert.ok(
      !call.args.includes('-q'),
      'quiet can hide a later scanner error'
    );
    assert.ok(call.args.includes('--'));
    assert.equal(call.args.at(-1), '.');
    assert.equal(call.cwd, result.payload);
    const pattern = expectedPatterns.find(([name]) =>
      call.rule === 'artifact-leak'
        ? name === 'artifact_leak_pattern'
        : name === 'private_key_block_pattern'
    )[1];
    assert.ok(call.args.includes(pattern), 'exact original matcher is used');
    assert.equal(call.args.includes('-U'), call.rule === 'private-key-block');
  }
}

function assertFailure(result, count = 2) {
  assert.equal(result.status, 74);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, failure);
  assertScans(result, count);
}

test('both original matcher strings and all unrelated verifier bytes stay exact', () => {
  assert.equal(
    createHash('sha256').update(source.slice(0, start)).digest('hex'),
    'bb80a14eb62384d78a30c5747be309f770f39b4a5df8e58950016b7d1f313017' // minimum iOS 15.0 (Xcode 27)
  );
  for (const [name, pattern] of expectedPatterns) {
    assert.ok(guard.includes(name + "='" + pattern + "'\n"));
  }
  assert.equal(
    source.slice(end),
    'echo "iOS LibreOffice XCFramework verified: device arm64; Simulator $simulator_support."\n'
  );
});

test('clean requires two independent exit-1 scans with empty outputs', () => {
  const result = harness();
  assert.equal(result.status, 0);
  assert.equal(result.stdout, clean);
  assert.equal(result.stderr, '');
  assertScans(result);
});

for (const [name, artifact, privateKey, expected] of [
  [
    'artifact rule',
    { status: 0, output: './Resources/artifact.txt\0' },
    { status: 1 },
    ['artifact-leak: Resources/artifact.txt'],
  ],
  [
    'private key rule',
    { status: 1 },
    { status: 0, output: './Resources/key-block.txt\0' },
    ['private-key-block: Resources/key-block.txt'],
  ],
  [
    'both rules',
    { status: 0, output: './Resources/artifact.txt\0' },
    { status: 0, output: './Resources/key-block.txt\0' },
    [
      'artifact-leak: Resources/artifact.txt',
      'private-key-block: Resources/key-block.txt',
    ],
  ],
]) {
  test(
    name + ' rejects65 with bounded relative filename/rule diagnostics',
    () => {
      const result = harness({ artifact, privateKey });
      assert.equal(result.status, 65);
      assert.equal(result.stdout, '');
      assert.ok(result.stderr.startsWith(rejected));
      for (const diagnostic of expected) {
        assert.ok(
          result.stderr.includes('archive-privacy/' + diagnostic + '\n')
        );
      }
      assert.ok(result.stderr.length < 2048);
      assertScans(result);
    }
  );
}

for (const [name, artifact, privateKey] of [
  ['first scanner error', { status: 2 }, { status: 1 }],
  ['second scanner error', { status: 1 }, { status: 2 }],
  ['both scanner errors', { status: 2 }, { status: 2 }],
  ['missing scanner', { status: 127 }, { status: 1 }],
  [
    'scanner error after a match',
    { status: 0, output: './Resources/artifact.txt\0' },
    { status: 2, output: './Resources/key-block.txt\0' },
  ],
  [
    'scanner error before a match',
    { status: 2, output: './Resources/artifact.txt\0' },
    { status: 0, output: './Resources/key-block.txt\0' },
  ],
  [
    'scanner signal',
    { status: 1 },
    { signal: 'SIGTERM', stderr: '/Users/RAW_STDERR_SENTINEL/context\n' },
  ],
]) {
  test(name + ' fails closed with the fixed scanner result', () => {
    assertFailure(harness({ artifact, privateKey }));
  });
}

for (const [name, output, status] of [
  ['missing trailing NUL', './Resources/file.txt', 0],
  ['empty filename', '\0', 0],
  ['empty filename between records', './Resources/file.txt\0\0', 0],
  ['match status without a filename', '', 0],
  ['clean status with output', './Resources/file.txt\0', 1],
  ['oversized unterminated record', 'MALFORMED_SENTINEL'.repeat(4096), 0],
]) {
  test('malformed scanner output: ' + name, () => {
    assertFailure(harness({ artifact: { status, output } }));
  });
}

for (const [name, record] of [
  ['absolute name', '/Users/UNSAFE_SENTINEL/secret.txt'],
  ['parent traversal', '../UNSAFE_SENTINEL.txt'],
  ['embedded traversal', 'Resources/../UNSAFE_SENTINEL.txt'],
  ['empty component', 'Resources//UNSAFE_SENTINEL.txt'],
  ['dot component', 'Resources/./UNSAFE_SENTINEL.txt'],
  ['Windows name', 'C:\\Users\\UNSAFE_SENTINEL.txt'],
  ['newline', 'Resources/UNSAFE_SENTINEL\ncontext.txt'],
  ['terminal escape', 'Resources/UNSAFE_SENTINEL\u001b[31m.txt'],
  ['credential-like filename', 'Resources/ghp_' + 'A'.repeat(40) + '.txt'],
  ['oversized filename', 'Resources/OVERSIZED_SENTINEL_' + 'A'.repeat(4096)],
]) {
  test('unsafe filename is omitted while the match rejects65: ' + name, () => {
    const result = harness({ artifact: { status: 0, output: record + '\0' } });
    assert.equal(result.status, 65);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, rejected);
    assertScans(result);
  });
}

test('invalid UTF-8 filename is omitted without decoding or content leakage', () => {
  const result = harness({
    artifact: {
      status: 0,
      base64: Buffer.from([0xff, 0xfe, 0x00]).toString('base64'),
    },
  });
  assert.equal(result.status, 65);
  assert.equal(result.stderr, rejected);
  assertScans(result);
});

test('diagnostics have one eight-filename bound across both rules', () => {
  const output = Array.from(
    { length: 100 },
    (_, index) => './Resources/file-' + index + '.txt\0'
  ).join('');
  const result = harness({
    artifact: { status: 0, output },
    privateKey: { status: 0, output },
  });
  assert.equal(result.status, 65);
  assert.equal(result.stderr.split('archive-privacy/').length - 1, 8);
  assert.ok(result.stderr.length < 2048);
  assertScans(result);
});

test('scanner stderr never reaches the caller, including after partial output', () => {
  assertFailure(
    harness({
      artifact: {
        status: 2,
        output: './Resources/artifact.txt\0',
        stderr: '/Users/RAW_STDERR_SENTINEL/token-context\n',
      },
      privateKey: { status: 0, output: './Resources/key-block.txt\0' },
    })
  );
});

test('filename-output open failure rejects74 and still attempts the other scan', () => {
  assertFailure(harness({ writeFailure: true }), 1);
});

test('filename-output read failure rejects74 after both scans finish', () => {
  assertFailure(harness({ privateKey: { status: 1, readFailure: true } }));
});

test('missing scan directory rejects74 instead of treating cd failure as clean', () => {
  assertFailure(harness({ missingPayload: true }), 0);
});

test('diagnostic write failure rejects74 instead of reporting a completed match', () => {
  const result = harness({
    artifact: { status: 0, output: './Resources/artifact.txt\0' },
    closeStderr: true,
  });
  assert.equal(result.status, 74);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, '');
  assertScans(result);
});

for (const [name, bytes, status, rule] of [
  ['public text', Buffer.from('Synthetic public license.\n'), 0, null],
  [
    'binary-as-text artifact',
    Buffer.from('synthetic\0/Users/CONTENT_SENTINEL/private-build\n'),
    65,
    'artifact-leak',
  ],
  [
    'multiline private key block',
    Buffer.from(
      '-----BEGIN PRIVATE KEY-----\nSYNTHETIC_CONTENT_SENTINEL\n-----END PRIVATE KEY-----\n'
    ),
    65,
    'private-key-block',
  ],
]) {
  test('actual rg scans only synthetic input: ' + name, () => {
    const result = harness({
      real: true,
      files: { 'Resources/synthetic.txt': bytes },
    });
    assert.equal(result.status, status);
    assert.equal(result.stdout, status === 0 ? clean : '');
    if (rule) {
      assert.ok(
        result.stderr.includes(
          'archive-privacy/' + rule + ': Resources/synthetic.txt\n'
        )
      );
      assert.ok(!result.stderr.includes('CONTENT_SENTINEL'));
    } else {
      assert.equal(result.stderr, '');
    }
    assertScans(result);
  });
}
