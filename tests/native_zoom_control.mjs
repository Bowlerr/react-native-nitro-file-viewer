import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('..', import.meta.url));
const [language, output, compilerInput, sdkOrHash] = process.argv.slice(2);
const queueControl = process.argv[6] === 'queue';
assert.ok(['swift', 'android'].includes(language) && output && compilerInput && sdkOrHash,
  'Usage: native_zoom_control.mjs swift|android fresh-evidence compiler|compiler-inputs.json sdk|pinned-sha256');
const evidence = resolve(output);
mkdirSync(evidence, { recursive: false });
const hashes = [];
function read(relative) {
  const path = join(repo, relative), bytes = readFileSync(path);
  hashes.push({ path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
  return bytes.toString('utf8');
}
function block(source, signature) {
  const start = source.indexOf(signature), open = source.indexOf('{', start);
  assert.ok(start >= 0 && open >= start, signature);
  let depth = 1, end = open + 1;
  while (depth && end < source.length) {
    if (source[end] === '{') depth++;
    if (source[end] === '}') depth--;
    end++;
  }
  assert.equal(depth, 0, signature);
  return source.slice(start, end).replace('private fun ', 'fun ');
}
function execute(tool, args, phase, timeout = 45000) {
  const startedAtUtc = new Date().toISOString();
  const result = spawnSync(tool, args, { cwd: evidence, encoding: 'utf8', timeout, maxBuffer: 1048576 });
  writeFileSync(join(evidence, phase + '.json'), JSON.stringify({ phase, tool, args, startedAtUtc,
    endedAtUtc: new Date().toISOString(), status: result.status, signal: result.signal,
    error: result.error?.message ?? null, stdout: result.stdout, stderr: result.stderr }, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ phase, status: result.status, signal: result.signal,
    stdout: result.stdout, stderr: result.stderr, evidence: join(evidence, phase + '.json') }));
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
}
let program, generated, compiler, sdk, java, jars, inputs;
if (language === 'swift') {
  compiler = resolve(compilerInput); sdk = resolve(sdkOrHash);
  const state = read('ios/NitroRendererZoom.swift');
  const view = read(queueControl ? 'ios/NitroFileViewer.swift' : 'ios/NitroLibreOfficeTiledDocumentView.swift');
  const template = read(queueControl ? 'tests/fixtures/native_zoom_queue.swift.in' : 'tests/fixtures/native_zoom.swift.in');
  program = template.replace('/* PRODUCTION_ZOOM_STATE */', state)
    .replace('/* PRODUCTION_ZOOM_METHOD */', queueControl ? [
      '  func setZoom(scale:', '  func zoomIn()', '  func zoomOut()', '  func resetZoom()',
      '  private enum ZoomCommand', '  private func queueZoom(',
      '  private func currentZoomState()', '  private func emitZoomState()',
    ].map(signature => block(view, signature).replaceAll('DispatchQueue.main', 'TestQueue.main')).join('\n')
      : block(view, '  func setZoom(_ scale: CGFloat)'));
  generated = join(evidence, 'main.swift');
} else {
  const inputPath = resolve(compilerInput), bytes = readFileSync(inputPath);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  assert.equal(sha256, sdkOrHash, 'Explicit compiler manifest identity');
  hashes.push({ path: inputPath, bytes: bytes.length, sha256 });
  inputs = JSON.parse(bytes).readOnlyInputs;
  jars = inputs.actual.map(expected => {
    const bytes = readFileSync(expected.path), sha256 = createHash('sha256').update(bytes).digest('hex');
    assert.equal(bytes.length, expected.bytes, expected.path);
    assert.equal(sha256, expected.sha256, expected.path);
    hashes.push({ ...expected });
    return expected.path;
  });
  java = join(inputs.jdk, 'bin/java');
  const state = read('android/src/main/java/com/margelo/nitro/nitrofileviewer/NitroRendererZoom.kt');
  const view = read('android/src/main/java/com/margelo/nitro/nitrofileviewer/LibreOfficeTiledView.kt');
  read('android/src/main/java/com/margelo/nitro/nitrofileviewer/LibreOfficeCanvasGeometry.java');
  assert.match(view, /applyZoomAt\(zoom \* detector.scaleFactor, detector.focusX, detector.focusY\)/u);
  assert.match(view, /applyZoomAt\(if \(zoom < 1.75f\) 2f else 1f, event.x, event.y\)/u);
  const template = read('tests/fixtures/native_zoom.kt.in');
  program = template.replace('/* PRODUCTION_ZOOM_STATE */', state.replace(/^package [^\n]+\n/u, ''))
    .replace('/* PRODUCTION_ZOOM_METHODS */', [
      '  fun setZoom(scale: Float)', '  private fun applyZoomAt(',
      '  private fun contentWidth()', '  private fun contentHeight(',
    ].map(signature => signature.includes('content')
      ? view.slice(view.indexOf(signature), view.indexOf('\n\n', view.indexOf(signature))).replace('private fun', 'fun')
      : block(view, signature)).join('\n'));
  generated = join(evidence, 'main.kt');
}
writeFileSync(generated, program, { flag: 'wx' });
writeFileSync(join(evidence, 'BINDING.json'), JSON.stringify({ hashes,
  generated: { path: generated, bytes: Buffer.byteLength(program), sha256: createHash('sha256').update(program).digest('hex') },
  scope: 'Actual applied-scale helper and selected Office zoom bodies. Controlled view/coordinate transform and event doubles; no UIKit/Android gesture, PDFKit, engine, app, device, pixel or performance acceptance.' }, null, 2) + '\n', { flag: 'wx' });
if (language === 'swift') {
  const binary = join(evidence, 'control');
  execute(compiler, ['-sdk', sdk, '-swift-version', '5', '-module-cache-path',
    process.env.NFV_ZOOM_SWIFT_CACHE ? resolve(process.env.NFV_ZOOM_SWIFT_CACHE) : join(evidence, 'swift-cache'),
    generated, '-o', binary], 'compile');
  execute(binary, [], 'run', 10000);
} else {
  const classes = join(evidence, 'classes');
  execute(join(inputs.jdk, 'bin/javac'), ['--release', '17', '-d', classes,
    join(repo, 'android/src/main/java/com/margelo/nitro/nitrofileviewer/LibreOfficeCanvasGeometry.java')], 'compile-java');
  const stdlib = jars.filter(path => /kotlin-stdlib|annotations/u.test(path));
  execute(java, ['-Xmx512m', '-cp', jars.join(':'), inputs.compilerMain, '-no-stdlib', '-no-reflect',
    '-jvm-target', '17', '-Xbackend-threads=1', '-classpath', [classes, ...stdlib].join(':'),
    generated, '-d', classes], 'compile');
  execute(java, ['-Xmx256m', '-cp', [classes, ...stdlib].join(':'), 'MainKt'], 'run', 10000);
}
