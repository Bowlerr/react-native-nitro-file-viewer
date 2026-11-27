import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const repo = fileURLToPath(new URL('..', import.meta.url));
assert.ok(process.argv[2] && process.argv[3] && process.argv[4],
  'Usage: node control.mjs fresh-evidence compiler-path sdk-path');
const evidence = resolve(process.argv[2]), compiler = resolve(process.argv[3]), sdk = resolve(process.argv[4]);
mkdirSync(evidence, { recursive: false });
const hashes = [];
function read(relative) {
  const bytes = readFileSync(join(repo, relative));
  hashes.push({ path: relative, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
  return bytes.toString('utf8');
}
const bridge = read('cpp/libreoffice/NitroLibreOfficeKitBridge.cpp');
read('cpp/libreoffice/NitroLibreOfficeKitBridge.hpp');
const signature = 'Error Document::setPartMode(';
const start = bridge.indexOf(signature);
assert.ok(start >= 0);
let end = bridge.indexOf('{', start) + 1, depth = 1;
while (depth && end < bridge.length) {
  if (bridge[end] === '{') depth++;
  if (bridge[end] === '}') depth--;
  end++;
}
assert.equal(depth, 0);
const method = bridge.slice(start, end).replace('Document::setPartMode', 'ModeProbe::setPartMode');
const template = read('tests/fixtures/cokit_mode_binding.cpp.in');
const generated = template.replace('/* PRODUCTION_MODE_METHOD */', method);
const file = join(evidence, 'control.cpp'), binary = join(evidence, 'control');
writeFileSync(file, generated, { flag: 'wx' });
writeFileSync(join(evidence, 'BINDING.json'), JSON.stringify({
  hashes, generated: { path: file, bytes: Buffer.byteLength(generated), sha256: createHash('sha256').update(generated).digest('hex') },
  scope: 'Actual COKit-branch mode method, controlled office/document doubles. No linked COKit/LOK, platform wrapper, engine, application or runtime proof.',
}, null, 2) + '\n', { flag: 'wx' });
function execute(tool, args, phase, timeout) {
  const startedAtUtc = new Date().toISOString();
  const result = spawnSync(tool, args, { cwd: evidence, encoding: 'utf8', timeout, maxBuffer: 1048576 });
  const receipt = { phase, tool, args, startedAtUtc, endedAtUtc: new Date().toISOString(), status: result.status,
    signal: result.signal, error: result.error?.message ?? null, stdout: result.stdout, stderr: result.stderr };
  writeFileSync(join(evidence, phase + '.json'), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(receipt));
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
}
execute(compiler, ['-std=c++20', '-stdlib=libc++', '-isysroot', sdk, '-Wall', '-Wextra', '-Werror',
  '-I', join(repo, 'cpp/libreoffice'), file, '-o', binary], 'compile', 45000);
execute(binary, [], 'run', 10000);
