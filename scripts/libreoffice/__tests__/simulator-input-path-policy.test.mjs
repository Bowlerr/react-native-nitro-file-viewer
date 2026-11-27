import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

// Run ONLY the marked path-policy snippets against disposable mock files.
// Never invoke either complete script, xcrun, a Mach-O verifier, make, the
// retained SOURCE/BUILD, a device, or any assembly/metadata operation.
const fixture = fs.realpathSync(fs.mkdtempSync('/private/tmp/nfv-simulator-path-policy-'));
const build = path.join(fixture, 'build with spaces');
const src = path.join(build, 'workdir/UnpackedTarball/harfbuzz/builddir/src');
const outside = path.join(fixture, 'outside');
const collision = build + '-other';
for (const dir of [src, outside, collision, path.join(build, 'child')]) fs.mkdirSync(dir, { recursive: true });
const archive = path.join(src, 'libharfbuzz.a');
const dotted = path.join(src, 'lib..with-dots.a');
for (const file of [archive, dotted, path.join(outside, 'outside.a'), path.join(collision, 'collision.a')])
  fs.writeFileSync(file, 'mock path-policy payload, not an archive\n', { flag: 'wx' });
const empty = path.join(build, 'empty.a'); fs.writeFileSync(empty, '', { flag: 'wx' });
const leafLink = path.join(build, 'leaf-link.a'); fs.symlinkSync(archive, leafLink);
const ancestorLink = path.join(build, 'inside-alias'); fs.symlinkSync(src, ancestorLink, 'dir');
const outsideLink = path.join(build, 'outside-alias'); fs.symlinkSync(outside, outsideLink, 'dir');
after(() => {
  assert.equal(path.dirname(fixture), '/private/tmp');
  assert.ok(path.basename(fixture).startsWith('nfv-simulator-path-policy-'));
  assert.equal(fs.realpathSync(fixture), fixture);
  fs.rmSync(fixture, { recursive: true }); // Only our newly created disposable mock tree.
});

function extractPolicy(text) {
  const begin = '# NFV_SIMULATOR_INPUT_PATH_POLICY_BEGIN';
  const end = '# NFV_SIMULATOR_INPUT_PATH_POLICY_END';
  assert.equal(text.split(begin).length - 1, 1); assert.equal(text.split(end).length - 1, 1);
  const start = text.indexOf('\n', text.indexOf(begin)) + 1;
  const block = text.slice(start, text.indexOf(end));
  assert.ok(block.length < 3000);
  assert.ok(!/\b(?:xcrun|make|mktemp|cp|mv|rm)\b/.test(block));
  return block;
}
const scripts = [
  ['verifier', new URL('../verify-ios-simulator-static-inputs.sh', import.meta.url)],
  ['assembler', new URL('../assemble-ios-runtime.sh', import.meta.url)],
].map(([name, url]) => { const text = fs.readFileSync(url, 'utf8'); return { name, text, policy: extractPolicy(text) }; });

function runPolicy(script, input, reportRow = null) {
  let binding = '';
  if (reportRow !== null) {
    assert.equal(script.name, 'assembler');
    const start = script.text.indexOf("    IFS=$'\\t' read -r reported_input ");
    const end = script.text.indexOf('    simulator_input_count=$((simulator_input_count + 1))', start);
    assert.ok(start >= 0 && end > start);
    binding = script.text.slice(start, end);
    assert.ok(binding.includes('"$reported_input" != "$input"'));
    assert.ok(!/\b(?:xcrun|make|mktemp|cp|mv|rm)\b/.test(binding));
  }
  const code = 'set -euo pipefail\nbuild_dir=$1\ninput=$2\nexec 3<&0\n' +
    'shasum() { [[ "$#" == 3 && "$1" == -a && "$2" == 256 && "$3" == "$input" ]] || exit 90; ' +
    'printf "%s  %s\\n" "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" "$input"; }\n' +
    script.policy + '\n' + binding + '\nprintf "%s\\n" "$input"\n';
  const r = spawnSync('/bin/bash', ['-c', code, 'nfv-mocked-path-policy', build, input], {
    encoding: 'utf8', input: reportRow ?? '', timeout: 5000, maxBuffer: 65536,
    env: { PATH: '/usr/bin:/bin', LC_ALL: 'C', LANG: 'C', HOME: fixture, TMPDIR: fixture },
  });
  assert.equal(r.error, undefined); assert.equal(r.signal, null);
  return r;
}

const double = archive.replace('/src/', '/src//');
const cases = [
  ['canonical path', archive, true],
  ['reported HarfBuzz src// spelling', double, true],
  ['triple internal separators', archive.replace('/src/', '/src///'), true],
  ['long repeated internal separators', archive.replace('/src/', '/src///////'), true],
  ['several repeated components', archive.replace('/harfbuzz/builddir/src/', '/harfbuzz///builddir//src////'), true],
  ['separator immediately below canonical BUILD', build + '//' + path.relative(build, archive), true],
  ['literal non-traversal dots in filename', dotted, true],
  ['leading repeated root separator', '/' + archive, false],
  ['relative path', path.relative(build, archive), false],
  ['BUILD prefix collision', path.join(collision, 'collision.a'), false],
  ['absolute path outside BUILD', path.join(outside, 'outside.a'), false],
  ['dot component', build + '/./' + path.relative(build, archive), false],
  ['parent component resolving back inside BUILD', build + '/child/../' + path.relative(build, archive), false],
  ['parent component escaping BUILD', build + '/../outside/outside.a', false],
  ['repeated separators cannot hide traversal', build + '//child//..//' + path.relative(build, archive), false],
  ['terminal dot component', path.join(build, 'child') + '/.', false],
  ['terminal parent component', path.join(build, 'child') + '/..', false],
  ['leaf symlink', leafLink, false],
  ['ancestor symlink remaining inside BUILD', path.join(ancestorLink, 'libharfbuzz.a'), false],
  ['ancestor symlink escaping BUILD', path.join(outsideLink, 'outside.a'), false],
  ['symlink with redundant separators', ancestorLink + '//libharfbuzz.a', false],
  ['missing input', path.join(build, 'missing.a'), false],
  ['empty input', empty, false],
  ['trailing separator on an archive', archive + '/', false],
];
for (const script of scripts) {
  for (const [name, input, accepted] of cases) {
    test(script.name + ': ' + name, () => {
      const r = runPolicy(script, input);
      assert.equal(r.status, accepted ? 0 : 65, r.stderr);
      if (accepted) assert.equal(r.stdout, input + '\n', 'raw manifest token must not be normalized');
    });
  }
  test(script.name + ': raw row order and duplicates remain unchanged', () => {
    const raw = [double, archive, double, dotted];
    const output = raw.map(input => { const r = runPolicy(script, input); assert.equal(r.status, 0, r.stderr); return r.stdout.slice(0, -1); });
    assert.deepEqual(output, raw);
  });
  test(script.name + ': raw containment and symlink checks are still in the executed policy', () => {
    assert.ok(script.policy.includes('"$input" != "$build_dir"/*'));
    assert.ok(script.policy.includes('! -s "$input" || -L "$input"'));
    assert.ok(script.policy.includes('"$input/" == */./* || "$input/" == */../*'));
    assert.ok(script.policy.includes('pwd -P'));
    assert.ok(script.policy.includes('"$input_parent/$(basename -- "$input")" != "$comparison_input"'));
    assert.ok(!/\binput=/.test(script.policy), 'the raw input variable must remain untouched');
  });
}

const assembler = scripts.find(s => s.name === 'assembler');
const row = input => input + '\t' + 'a'.repeat(64) + '\tarm64\tIOSSIMULATOR\t1\n';
test('assembler report binding accepts exact raw duplicate-separator spelling', () => {
  const r = runPolicy(assembler, double, row(double)); assert.equal(r.status, 0, r.stderr); assert.equal(r.stdout, double + '\n');
});
test('assembler report binding rejects normalized spelling substituted for the raw token', () => {
  const r = runPolicy(assembler, double, row(archive)); assert.equal(r.status, 65); assert.match(r.stderr, /does not bind/);
});
test('assembler report binding rejects wrong order/token despite matching mocked SHA/platform', () => {
  const r = runPolicy(assembler, archive, row(dotted)); assert.equal(r.status, 65); assert.match(r.stderr, /does not bind/);
});
