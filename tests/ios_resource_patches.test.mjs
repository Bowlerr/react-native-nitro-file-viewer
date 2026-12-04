import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const read = (path) => readFileSync(join(root, path), 'utf8');
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const patch0018 = '0018-ios-arial-narrow-open-sans-condensed-substitution.patch';
const vclPath = 'engine/officecfg/registry/data/org/openoffice/VCL.xcu';

const git = (checkout, ...args) =>
  execFileSync('git', ['-C', checkout, ...args], {
    encoding: 'utf8',
    timeout: 10000,
    stdio: ['pipe', 'pipe', 'pipe'],
  }).trim();
const commit = (checkout, message) =>
  git(checkout, '-c', 'user.name=NFV Synthetic', '-c', 'user.email=test@example.invalid',
    'commit', '-qm', message);
function write(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}
function temporaryRoot(context) {
  const temporary = realpathSync(mkdtempSync(join(tmpdir(), 'nfv-ios-resource-')));
  context.after(() => rmSync(temporary, { recursive: true, force: true }));
  return temporary;
}
// Preimage = context and removed lines of the reviewed hunks; git apply finds
// each hunk by its context, so the synthetic VCL.xcu needs no other content.
function vclPreimage() {
  const lines = readFileSync(join(root, 'third_party/libreoffice/patches', patch0018), 'utf8')
    .split('\n');
  const body = lines.slice(lines.findIndex((line) => line.startsWith('@@ ')));
  return body
    .filter((line) => !line.startsWith('@@ ') && (line.startsWith(' ') || line.startsWith('-')))
    .map((line) => line.slice(1))
    .join('\n') + '\n';
}

test('iOS resource identity is pinned identically in both scripts and the source record', () => {
  const manifest = readFileSync(join(root, 'third_party/libreoffice/ios-resource-patches.sha256'));
  const digest = sha(manifest);
  const patchDigest = sha(readFileSync(join(root, 'third_party/libreoffice/patches', patch0018)));
  assert.equal(manifest.toString(), `${patchDigest}  patches/${patch0018}\n`);
  const pin = new RegExp(`^ios_resource_manifest_sha256=${digest}$`, 'm');
  assert.match(read('scripts/libreoffice/apply-ios-resource-patches.sh'), pin);
  assert.match(read('scripts/libreoffice/package-corresponding-source.sh'), pin);
  assert.ok(read('third_party/libreoffice/SOURCE_CORRESPONDENCE.md').includes(`(\`${digest}\`)`));
});

test('both iOS builders apply the resource set before compiling and attestation covers it', () => {
  const call = '"$script_dir/apply-ios-resource-patches.sh" "$checkout_dir"';
  const device = read('scripts/libreoffice/build-ios-engine.sh');
  assert.ok(device.indexOf(call) > device.indexOf('apply-ios-compatibility-patches.sh'));
  assert.ok(device.indexOf(call) < device.indexOf('./autogen.sh'));
  const sim = read('scripts/libreoffice/build-ios-simulator-engine.sh');
  const policy = sim.lastIndexOf('\nnfv_simulator_source_policy\n');
  assert.ok(policy > sim.indexOf('# NFV_SIMULATOR_POLICY_END'));
  const make = sim.indexOf('make_payload=(make', policy);
  const attestation = sim.indexOf('"$script_dir/write-security-build-metadata.sh"', policy);
  for (const position of [sim.indexOf(call), sim.indexOf('apply-ios-resource-patches.sh" --verify-only')]) {
    assert.ok(position > policy && position < attestation && position < make);
  }
  const writer = read('scripts/libreoffice/write-security-build-metadata.sh');
  assert.ok(writer.includes(
    'if [[ "$platform" == ios-arm64 || "$platform" == ios-simulator-arm64 ]]; then\n' +
    '    "$script_dir/apply-ios-resource-patches.sh" --verify-only "$checkout_dir"'));
  assert.ok(writer.includes(
    'apply_manifest_to_expected_index "$ios_manifest"\n' +
    '  [[ -z "$ios_resource_manifest" ]] || apply_manifest_to_expected_index "$ios_resource_manifest"'));
  const assembler = read('scripts/libreoffice/assemble-ios-runtime.sh');
  const copy = assembler.indexOf('cp -R "$resource_dir/." "$output_dir/resources/"');
  assert.ok(assembler.indexOf('arialnarrowmt;liberationsansnarrow;opensanscondensed;helveticanarrow;') > copy);
});

test('new resource patcher is excluded from the npm package like its siblings', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.ok(pkg.files.includes('!scripts/libreoffice/apply-ios-resource-patches.sh'));
  assert.ok(read('scripts/verify-package-boundary.mjs')
    .includes("  'scripts/libreoffice/apply-ios-resource-patches.sh',\n"));
});

test('apply is idempotent, verify-only is pinned and read-only, and drift fails closed', (context) => {
  const temporary = temporaryRoot(context);
  const project = join(temporary, 'project');
  const scripts = join(project, 'scripts/libreoffice');
  const pin = join(project, 'third_party/libreoffice');
  const script = join(scripts, 'apply-ios-resource-patches.sh');
  mkdirSync(scripts, { recursive: true });
  cpSync(join(root, 'scripts/libreoffice/apply-ios-resource-patches.sh'), script);
  chmodSync(script, 0o755);
  cpSync(join(root, 'third_party/libreoffice/ios-resource-patches.sha256'),
    join(pin, 'ios-resource-patches.sha256'));
  cpSync(join(root, 'third_party/libreoffice/patches', patch0018), join(pin, 'patches', patch0018));
  const checkout = join(temporary, 'checkout with spaces');
  const vcl = join(checkout, vclPath);
  write(vcl, vclPreimage());
  git(checkout, 'init', '-q');
  git(checkout, 'add', '.');
  commit(checkout, 'fixture');
  write(join(pin, 'revision.env'), `ENGINE_REVISION=${git(checkout, 'rev-parse', 'HEAD')}\n`);
  const env = { ...process.env, TMPDIR: temporary };
  const run = (...args) => spawnSync('/bin/bash', [script, ...args], { encoding: 'utf8', timeout: 20000, env });

  assert.equal(run('relative/checkout').status, 64);
  assert.equal(run('--verify-only', checkout).status, 65, 'unpatched source must not verify');
  const head = git(checkout, 'rev-parse', 'HEAD');
  const applied = run(checkout);
  assert.equal(applied.status, 0, applied.stderr);
  assert.match(applied.stdout, /Applied LibreOffice iOS resource patch/u);
  const again = run(checkout);
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /already applied/u);
  assert.equal(readFileSync(vcl, 'utf8').match(/opensanscondensed/gu).length, 4);
  assert.match(readFileSync(vcl, 'utf8'),
    /<value>arialnarrowmt;liberationsansnarrow;opensanscondensed;helveticanarrow;/u);
  const before = readFileSync(vcl);
  const verified = run('--verify-only', checkout);
  assert.equal(verified.status, 0, verified.stderr);
  assert.deepEqual(readFileSync(vcl), before, 'verify-only must not modify the source');
  assert.equal(git(checkout, 'rev-parse', 'HEAD'), head);

  write(join(pin, 'revision.env'), `ENGINE_REVISION=${'0'.repeat(40)}\n`);
  assert.equal(run('--verify-only', checkout).status, 65, 'unpinned revision must not verify');
  write(join(pin, 'revision.env'), `ENGINE_REVISION=${head}\n`);

  appendFileSync(vcl, '<!-- tampered -->\n');
  assert.equal(run(checkout).status, 65, 'edited VCL.xcu must be refused in apply mode');
  assert.equal(run('--verify-only', checkout).status, 65, 'edited VCL.xcu must be refused in verify mode');
  writeFileSync(vcl, before);

  appendFileSync(join(pin, 'patches', patch0018), '\n');
  const drift = run('--verify-only', checkout);
  assert.equal(drift.status, 65);
  assert.match(drift.stderr, /checksum mismatch/u);
});

test('write-security attests the resource set only for the two iOS engine platforms', (context) => {
  const temporary = temporaryRoot(context);
  const project = join(temporary, 'project');
  const scripts = join(project, 'scripts/libreoffice');
  const pin = join(project, 'third_party/libreoffice');
  const metadata = join(scripts, 'write-security-build-metadata.sh');
  const events = join(temporary, 'events');
  const checkout = join(temporary, 'checkout');
  write(join(checkout, 'engine/desktop/source/lib/init.cxx'), 'base loader\n');
  write(join(checkout, 'engine/download.lst'), 'CURL_TARBALL := curl-8.21.0.tar.xz\n');
  write(join(checkout, 'engine/external/curl/ExternalProject_curl.mk'), 'base curl\n');
  write(join(checkout, vclPath), 'base font table\n');
  git(checkout, 'init', '-q');
  git(checkout, 'add', '.');
  commit(checkout, 'attestation fixture');
  const revision = git(checkout, 'rev-parse', 'HEAD');
  const diffAfter = (path, text) => {
    write(join(checkout, path), text);
    const patch = git(checkout, 'diff', '--', path) + '\n';
    git(checkout, 'checkout', '-q', '--', path);
    return patch;
  };
  const security = diffAfter('engine/desktop/source/lib/init.cxx', 'approved loader\n');
  const ios = diffAfter('engine/external/curl/ExternalProject_curl.mk', 'approved iOS curl\n');
  const resource = diffAfter(vclPath, 'approved font table\n');
  write(join(pin, 'patches/security.patch'), security);
  write(join(pin, 'patches/ios.patch'), ios);
  write(join(pin, 'patches/resource.patch'), resource);
  const securityManifest = `${sha(security)}  patches/security.patch\n`;
  const iosManifest = `${sha(ios)}  patches/ios.patch\n`;
  write(join(pin, 'security-patches.sha256'), securityManifest);
  write(join(pin, 'ios-compatibility-patches.sha256'), iosManifest);
  write(join(pin, 'ios-resource-patches.sha256'), `${sha(resource)}  patches/resource.patch\n`);
  write(join(pin, 'revision.env'),
    `ENGINE_REVISION=${revision}\nCURL_VERSION=8.21.0\nSECURITY_PATCH_SHA256=${sha(securityManifest)}\nIOS_COMPAT_PATCH_SHA256=${sha(iosManifest)}\n`);
  mkdirSync(scripts, { recursive: true });
  cpSync(join(root, 'scripts/libreoffice/write-security-build-metadata.sh'), metadata);
  // Leaf patch checks are stubbed; the resource stub records each invocation.
  for (const name of ['apply-security-patches.sh', 'apply-ios-compatibility-patches.sh',
    'apply-ios-resource-patches.sh']) {
    write(join(scripts, name), '#!/usr/bin/env bash\n[[ "$1" == --verify-only ]]\n' +
      (name === 'apply-ios-resource-patches.sh' ? 'printf "%s\\n" "$*" >> "$NFV_TEST_EVENTS"\n' : ''));
    chmodSync(join(scripts, name), 0o755);
  }
  const build = join(temporary, 'build');
  mkdirSync(build);
  const run = (platform) => spawnSync('/bin/bash', [metadata, checkout, platform, build], {
    encoding: 'utf8',
    timeout: 20000,
    env: { ...process.env, TMPDIR: temporary, NFV_TEST_EVENTS: events },
  });
  const invocations = () => (existsSync(events) ? readFileSync(events, 'utf8') : '');
  const apply = (patch) => git(checkout, 'apply', join(pin, patch));
  apply('patches/security.patch');
  apply('patches/ios.patch');

  // Filter host: security + iOS compatibility only; the resource set is neither
  // verified nor folded into the expected tree.
  const filterHost = run('ios-filter-host-darwin-arm64');
  assert.equal(filterHost.status, 0, filterHost.stderr);
  assert.equal(invocations(), '', 'filter host must not invoke apply-ios-resource-patches.sh');
  // Engine platforms require the resource set in the source.
  assert.notEqual(run('ios-arm64').status, 0);
  assert.match(invocations(), /^--verify-only /u);
  apply('patches/resource.patch');
  const device = run('ios-arm64');
  assert.equal(device.status, 0, device.stderr);
  const before = invocations().split('\n').filter(Boolean).length;
  assert.notEqual(run('ios-filter-host-darwin-arm64').status, 0,
    'the filter host does not approve the resource edit');
  assert.equal(invocations().split('\n').filter(Boolean).length, before);
});
