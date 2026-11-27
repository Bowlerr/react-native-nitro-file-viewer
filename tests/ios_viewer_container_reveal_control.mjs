// Mac Catalyst host control for the viewer container's deferred reveal and the
// viewer's synchronous "Opening document…" placeholder. It compiles the real
// ios/NitroViewerContainerView.swift and ios/ViewerLoadGeneration.swift plus
// verbatim viewer methods into a UIKit (Mac Catalyst) executable that runs on
// the host Mac. No UIApplication, simulator, device or xcodebuild is involved.
//
// Usage: node tests/ios_viewer_container_reveal_control.mjs <fresh-evidence-dir> [source-root]
//   source-root defaults to this repository; the fixture always comes from it.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const templateRepo = fileURLToPath(new URL('..', import.meta.url));
const [output, sourceRootArgument] = process.argv.slice(2);
assert.ok(output, 'Usage: ios_viewer_container_reveal_control.mjs <fresh-evidence-dir> [source-root]');
const evidence = resolve(output);
const sourceRoot = sourceRootArgument ? resolve(sourceRootArgument) : templateRepo;
mkdirSync(evidence, { recursive: false });
const hashes = [];
const hash = (text) => createHash('sha256').update(text).digest('hex');
function read(relative, root = sourceRoot) {
  const path = join(root, relative);
  const text = readFileSync(path, 'utf8');
  hashes.push({ path, bytes: Buffer.byteLength(text), sha256: hash(text) });
  return text;
}
function block(source, signature) {
  const start = source.indexOf(signature);
  assert.ok(start >= 0, signature);
  const open = source.indexOf('{', start);
  let end = open + 1, depth = 1;
  // The selected production blocks contain no braces inside string literals.
  while (depth && end < source.length) {
    if (source[end] === '{') depth++;
    if (source[end] === '}') depth--;
    end++;
  }
  assert.equal(depth, 0, signature);
  return source.slice(start, end);
}
const withoutImports = (text) => text.replace(/^import [A-Za-z]+\n/gmu, '');
const container = read('ios/NitroViewerContainerView.swift');
const generation = read('ios/ViewerLoadGeneration.swift');
const viewer = read('ios/NitroFileViewer.swift');
const template = read('tests/fixtures/ios_viewer_container_reveal.swift.in', templateRepo);
assert.match(viewer, /container\.showMessage\("No local file supplied"\)\n  \}\n\n  deinit/u,
  'the viewer initializer still ends by showing the no-file text');
const viewerSymbols = [
  '  var source = NativeFileViewerSource(', '  private static func sourcesMatch(',
  '  private func showOpeningIfUnloaded()', '  private func scheduleLoad()',
  '  func clearTemporaryData() throws',
  '  private func isCurrent(_ generation: Int) -> Bool',
];
const program = template
  .replace('/* PRODUCTION_CONTAINER */', () => withoutImports(container))
  .replace('/* PRODUCTION_LOAD_GENERATION */', () => withoutImports(generation))
  .replace('/* PRODUCTION_VIEWER_SOURCE */', () => viewerSymbols.map((name) => block(viewer, name)).join('\n'));
assert.ok(!program.includes('/* PRODUCTION_'), 'All production inputs resolved');
const generated = join(evidence, 'main.swift'), binary = join(evidence, 'control');
writeFileSync(generated, program, { flag: 'wx' });
writeFileSync(join(evidence, 'BINDING.json'), JSON.stringify({
  hashes, viewerSymbols,
  generated: { path: generated, bytes: Buffer.byteLength(program), sha256: hash(program) },
  seam: 'Real NitroViewerContainerView and ViewerLoadGeneration plus verbatim viewer source/scheduling/purge methods, run as a Mac Catalyst UIKit executable on the host. The host supplies NativeFileViewerSource, beginLoad, deferred content and purge-session stand-ins. Cache-directory and cleanup functions are no-op host boundaries and establish no disk-cleanup evidence. No UIApplication, compositor frames, CATiledLayer, VoiceOver, simulator or device evidence.',
}, null, 2) + '\n', { flag: 'wx' });
function execute(tool, args, phase, timeout = 60000) {
  const startedAtUtc = new Date().toISOString();
  const result = spawnSync(tool, args, { cwd: evidence, encoding: 'utf8', timeout, maxBuffer: 1048576 });
  const receipt = { phase, tool, args, startedAtUtc, endedAtUtc: new Date().toISOString(), status: result.status,
    signal: result.signal, error: result.error?.message ?? null, stdout: result.stdout, stderr: result.stderr };
  writeFileSync(join(evidence, phase + '.json'), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(receipt));
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr || result.stdout);
}
const sdk = '/Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk';
const arch = process.arch === 'arm64' ? 'arm64' : 'x86_64';
execute('/Applications/Xcode.app/Contents/Developer/Toolchains/XcodeDefault.xctoolchain/usr/bin/swiftc', [
  '-sdk', sdk, '-target', `${arch}-apple-ios15.1-macabi`,
  '-Fsystem', join(sdk, 'System/iOSSupport/System/Library/Frameworks'),
  '-swift-version', '5', '-module-cache-path', join(evidence, 'swift-cache'), generated, '-o', binary,
], 'compile');
execute(binary, [], 'run', 30000);
