import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import {
  assertSimulatorPathMapMetadata,
  enforceSimulatorPathMap,
  loadSimulatorPathMapPolicy,
  simulatorPathMapMetadata,
} from '../tools/libreoffice/ios-simulator-build-path-map.mjs';

const root = resolve(import.meta.dirname, '..');
const helper = join(root, 'tools/libreoffice/ios-simulator-build-path-map.mjs');
const sourceName = 'engine/solenv/gbuild/platform/iOS.mk';
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const git = (checkout, ...args) =>
  execFileSync('git', ['-C', checkout, ...args], {
    encoding: 'utf8',
    timeout: 10000,
    stdio: ['pipe', 'pipe', 'pipe'],
  }).trim();

test('canonical producer attests the complete mapped source before any engine invocation', () => {
  const builder = readFileSync(
    join(root, 'scripts/libreoffice/build-ios-simulator-engine.sh'),
    'utf8'
  );
  const sourceCheck = builder.lastIndexOf('\nnfv_simulator_source_policy\n');
  // The graph-input-v1 phase attests and exits before this point; the build
  // phase is the part that reaches autogen and make.
  const attestation = builder.indexOf(
    '"$script_dir/write-security-build-metadata.sh"',
    sourceCheck
  );
  const autogen = builder.indexOf(
    '"$checkout_dir/engine/autogen.sh"',
    sourceCheck
  );
  const make = builder.indexOf('make_payload=(make', sourceCheck);
  assert.ok(sourceCheck > 0 && attestation > sourceCheck);
  assert.ok(attestation < autogen && attestation < make);
  assert.equal(
    (builder.match(/write-security-build-metadata\.sh/gu) ?? []).length,
    3
  );
});
function write(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}
function fixture(context) {
  const temporary = realpathSync(
    mkdtempSync(join(tmpdir(), 'nfv-simulator-path-map-'))
  );
  context.after(() => rmSync(temporary, { recursive: true, force: true }));
  const checkout = join(temporary, 'checkout with spaces');
  write(
    join(checkout, sourceName),
    readFileSync(
      join(root, 'tests/fixtures/libreoffice/ios-platform-makefile.mk')
    )
  );
  git(checkout, 'init', '-q');
  git(checkout, 'add', '.');
  git(
    checkout,
    '-c',
    'user.name=NFV Synthetic',
    '-c',
    'user.email=test@example.invalid',
    'commit',
    '-qm',
    'synthetic base'
  );
  return { temporary, checkout };
}

test('exact overlay is idempotent, leaves the real index alone, and rejects absent or unrelated source', (context) => {
  const { checkout } = fixture(context);
  const policy = loadSimulatorPathMapPolicy();
  const path = join(checkout, sourceName);
  assert.equal(sha(readFileSync(path)), policy.sourceBeforeSha256);
  const index = git(checkout, 'write-tree');
  assert.throws(() => enforceSimulatorPathMap(checkout), /not applied/u);
  enforceSimulatorPathMap(checkout, '--apply');
  assert.equal(sha(readFileSync(path)), policy.sourceAfterSha256);
  enforceSimulatorPathMap(checkout, '--apply');
  enforceSimulatorPathMap(checkout);
  assert.equal(git(checkout, 'write-tree'), index);
  writeFileSync(path, `${readFileSync(path, 'utf8')}\n# unapproved edit\n`);
  assert.throws(
    () => enforceSimulatorPathMap(checkout, '--apply'),
    /both pinned identities/u
  );
});

test('overlay preserves evaluated C/C++ hardening, SRCDIR and platform flags; unavailable capability fails', (context) => {
  const { temporary, checkout } = fixture(context);
  enforceSimulatorPathMap(checkout, '--apply');
  const platform = join(temporary, 'gbuild/platform');
  write(
    join(platform, 'com_GCC_defs.mk'),
    [
      'gb_CFLAGS_COMMON := -Wall -Werror -fstack-protector-strong -fmacro-prefix-map=$(SRCDIR)/=',
      'gb_CXXFLAGS_COMMON := -Wextra -fno-exceptions -fmacro-prefix-map=$(SRCDIR)/=',
      '',
    ].join('\n')
  );
  write(join(platform, 'com_GCC_class.mk'), '# synthetic, no compiler rules\n');
  const makefile = join(temporary, 'synthetic.mk');
  write(
    makefile,
    [
      'CC := never-invoke-a-compiler',
      'CXX := never-invoke-a-compiler',
      `GBUILDDIR := ${dirname(platform)}`,
      'SRCDIR := /fixture/source',
      'BUILDDIR := /fixture/build',
      `include ${join(checkout, sourceName).replaceAll(' ', '\\ ')}`,
      '$(info NFV_C=$(gb_CFLAGS))',
      '$(info NFV_CXX=$(gb_CXXFLAGS))',
      '$(info NFV_LINK_CXX=$(gb_LinkTarget_CXXFLAGS))',
      // This is the gb_CXXFLAGS route used by ExternalProject_libcdr.mk.
      '$(info NFV_LIBCDR_CXX=$(gb_CXXFLAGS) -fixture-external-flags)',
      'all:;@:',
      '',
    ].join('\n')
  );
  const run = (capability) =>
    spawnSync(
      'make',
      ['-f', makefile, `HAVE_GCC_FMACRO_PREFIX_MAP=${capability}`],
      { encoding: 'utf8', timeout: 5000, maxBuffer: 16384 }
    );
  const result = run('TRUE');
  assert.equal(result.status, 0, result.stderr);
  const flags = Object.fromEntries(
    result.stdout
      .trim()
      .split('\n')
      .map((line) => {
        const separator = line.indexOf('=');
        return [line.slice(0, separator), line.slice(separator + 1)];
      })
  );
  for (const key of ['NFV_C', 'NFV_CXX', 'NFV_LINK_CXX', 'NFV_LIBCDR_CXX']) {
    assert.match(flags[key], /-fmacro-prefix-map=\/fixture\/source\/=/u);
    assert.match(flags[key], /-fmacro-prefix-map=\/fixture\/build\/=/u);
    assert.match(flags[key], /-fno-strict-aliasing/u);
  }
  assert.match(flags.NFV_C, /-Wall -Werror -fstack-protector-strong/u);
  assert.match(flags.NFV_CXX, /-Wextra -fno-exceptions/u);
  assert.match(flags.NFV_CXX, /-Wno-ctor-dtor-privacy/u);
  assert.equal(flags.NFV_CXX, flags.NFV_LINK_CXX);
  for (const capability of ['', 'FALSE', 'true']) {
    const rejected = run(capability);
    assert.notEqual(rejected.status, 0);
    assert.match(
      rejected.stderr,
      /requires compiler macro-prefix-map support/u
    );
  }
});

test('pinned manifest and patch cannot drift, and linked source is refused', (context) => {
  const { temporary, checkout } = fixture(context);
  const copy = join(temporary, 'policy');
  cpSync(join(root, 'tools/libreoffice'), copy, { recursive: true });
  const run = () =>
    spawnSync(
      process.execPath,
      [join(copy, 'ios-simulator-build-path-map.mjs'), '--metadata'],
      { encoding: 'utf8', timeout: 5000 }
    );
  assert.equal(run().status, 0);
  const manifest = join(copy, 'ios-simulator-build-path-map.json');
  const saved = readFileSync(manifest);
  writeFileSync(manifest, `${saved}\n`);
  assert.match(run().stderr, /manifest checksum mismatch/u);
  writeFileSync(manifest, saved);
  writeFileSync(
    join(copy, 'ios-simulator-build-path-map.patch'),
    'changed patch\n'
  );
  assert.match(run().stderr, /patch checksum mismatch/u);
  const path = join(checkout, sourceName);
  const target = join(temporary, 'linked-source.mk');
  cpSync(path, target);
  rmSync(path);
  symlinkSync(target, path);
  assert.throws(
    () => enforceSimulatorPathMap(checkout),
    /canonical regular file/u
  );
});

test('complete source attestation allows the extra overlay only on ios-simulator-arm64', (context) => {
  const { temporary, checkout } = fixture(context);
  const project = join(temporary, 'project');
  const scripts = join(project, 'scripts/libreoffice');
  const metadata = join(scripts, 'write-security-build-metadata.sh');
  write(join(checkout, 'engine/desktop/source/lib/init.cxx'), 'base loader\n');
  write(
    join(checkout, 'engine/download.lst'),
    'CURL_TARBALL := curl-8.21.0.tar.xz\n'
  );
  write(
    join(checkout, 'engine/external/curl/ExternalProject_curl.mk'),
    'base curl\n'
  );
  git(checkout, 'add', '.');
  git(
    checkout,
    '-c',
    'user.name=NFV Synthetic',
    '-c',
    'user.email=test@example.invalid',
    'commit',
    '-qm',
    'attestation fixture'
  );
  const revision = git(checkout, 'rev-parse', 'HEAD');
  write(
    join(checkout, 'engine/desktop/source/lib/init.cxx'),
    'approved loader\n'
  );
  const security =
    git(checkout, 'diff', '--', 'engine/desktop/source/lib/init.cxx') + '\n';
  write(
    join(checkout, 'engine/external/curl/ExternalProject_curl.mk'),
    'approved iOS curl\n'
  );
  const ios =
    git(
      checkout,
      'diff',
      '--',
      'engine/external/curl/ExternalProject_curl.mk'
    ) + '\n';
  const pin = join(project, 'third_party/libreoffice');
  write(join(pin, 'patches/security.patch'), security);
  write(join(pin, 'patches/ios.patch'), ios);
  const securityManifest = `${sha(security)}  patches/security.patch\n`;
  const iosManifest = `${sha(ios)}  patches/ios.patch\n`;
  write(join(pin, 'security-patches.sha256'), securityManifest);
  write(join(pin, 'ios-compatibility-patches.sha256'), iosManifest);
  write(join(pin, 'ios-resource-patches.sha256'), '');
  write(
    join(pin, 'revision.env'),
    `ENGINE_REVISION=${revision}\nCURL_VERSION=8.21.0\nSECURITY_PATCH_SHA256=${sha(securityManifest)}\nIOS_COMPAT_PATCH_SHA256=${sha(iosManifest)}\n`
  );
  mkdirSync(scripts, { recursive: true });
  cpSync(
    join(root, 'scripts/libreoffice/write-security-build-metadata.sh'),
    metadata
  );
  cpSync(join(root, 'tools/libreoffice'), join(project, 'tools/libreoffice'), {
    recursive: true,
  });
  // Leaf patch checks are isolated here; their real implementation has its own
  // security-stack regression. This test exercises the real full-tree writer.
  for (const name of [
    'apply-security-patches.sh',
    'apply-ios-compatibility-patches.sh',
    'apply-ios-resource-patches.sh',
  ]) {
    write(
      join(scripts, name),
      '#!/usr/bin/env bash\n[[ "$1" == --verify-only ]]\n'
    );
    execFileSync('chmod', ['+x', join(scripts, name)]);
  }
  const build = join(temporary, 'separate build');
  mkdirSync(build);
  const run = (platform) =>
    spawnSync('/bin/bash', [metadata, checkout, platform, build], {
      encoding: 'utf8',
      timeout: 10000,
    });
  assert.equal(run('ios-arm64').status, 0);
  const envPath = join(build, 'workdir/NitroFileViewer/security-build.env');
  assert.doesNotMatch(
    readFileSync(envPath, 'utf8'),
    /IOS_SIMULATOR_PATH_MAP_/u
  );
  assert.notEqual(run('ios-simulator-arm64').status, 0);
  enforceSimulatorPathMap(checkout, '--apply');
  const index = git(checkout, 'write-tree');
  const simulator = run('ios-simulator-arm64');
  assert.equal(simulator.status, 0, simulator.stderr);
  const values = Object.fromEntries(
    readFileSync(envPath, 'utf8')
      .trim()
      .split('\n')
      .map((line) => {
        const separator = line.indexOf('=');
        return [line.slice(0, separator), line.slice(separator + 1)];
      })
  );
  assertSimulatorPathMapMetadata(values);
  assert.equal(git(checkout, 'write-tree'), index);
  assert.notEqual(run('ios-arm64').status, 0);
  assert.notEqual(run('test-host').status, 0);
  write(
    join(checkout, 'engine/download.lst'),
    'CURL_TARBALL := curl-8.21.0.tar.xz\n# unapproved tracked edit\n'
  );
  assert.match(run('ios-simulator-arm64').stderr, /complete|exactly match/u);
});

test('metadata CLI rejects duplicates and stale values instead of sourcing shell code', (context) => {
  const { temporary } = fixture(context);
  const file = join(temporary, 'metadata.env');
  const fields =
    Object.entries(simulatorPathMapMetadata())
      .map(([k, v]) => `${k}=${v}`)
      .join('\n') + '\n';
  const run = () =>
    spawnSync(process.execPath, [helper, '--verify-metadata', file], {
      encoding: 'utf8',
      timeout: 5000,
    });
  write(file, fields);
  assert.equal(run().status, 0);
  write(file, fields + fields.split('\n')[0] + '\n');
  assert.notEqual(run().status, 0);
  write(file, fields.replace('builddir-macro-prefix-map-v1', 'changed'));
  assert.notEqual(run().status, 0);
});
