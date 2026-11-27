// Mac Catalyst host control for the tiled view's zoom placeholder: the
// production setZoom, placeholder install/reuse/remove, lifetime and removal
// hooks, extracted verbatim and run inside a real UIScrollView subclass
// (real zoom transform, convert, subview order, UIImageView and
// UIGraphicsImageRenderer), including the production kept-tile compositor,
// on the host Mac. No UIApplication, UIWindow,
// compositor, CATiledLayer, engine, simulator, device or xcodebuild is involved.
//
// Usage: node tests/ios_zoom_placeholder_control.mjs <fresh-evidence-dir> [source-root]
//   source-root defaults to this repository; the fixture always comes from it.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const templateRepo = fileURLToPath(new URL('..', import.meta.url));
const [output, sourceRootArgument] = process.argv.slice(2);
assert.ok(output, 'Usage: ios_zoom_placeholder_control.mjs <fresh-evidence-dir> [source-root]');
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
  assert.equal(source.indexOf(signature, start + 1), -1, `unique: ${signature}`);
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
const count = (text, pattern) => text.split(pattern).length - 1;
const tiledSource = read('ios/NitroLibreOfficeTiledDocumentView.swift');
const geometrySource = read('ios/NitroLibreOfficeCanvasGeometry.swift');
const template = read('tests/fixtures/ios_zoom_placeholder.swift.in', templateRepo);

// The canvas has methods with the same names; bind the tiled view's own.
const tiledView = block(tiledSource, 'final class NitroLibreOfficeTiledDocumentView:');
const canvas = block(tiledSource, 'private final class NitroLibreOfficeTileCanvas:');
const surface = block(tiledSource, 'private final class NitroLibreOfficeTileSurface:');

// What the fixture reproduces from the initializers is checked here.
assert.match(tiledView,
  /canvas\.onSurfaceReplaced = \{ \[weak self\] live in\n\s+self\?\.displayedSurfaceReplaced\(live: live\)\n\s+\}/u,
  'the tiled view learns of every surface drop from the canvas');
assert.match(tiledView, /\n    delegate = self\n    minimumZoomScale = 0\.5\n    maximumZoomScale = 8\n    zoomScale = 1\n/u,
  'the fixture zoom range is the production one');
assert.match(surface, /\n    isOpaque = false\n    backgroundColor = \.clear\n/u,
  'the tile surface is transparent where it has no tile');
assert.match(canvas, /super\.init\(frame: \.zero\)\n    isOpaque = true\n    backgroundColor = \.white\n    replaceTileSurface\(\)/u,
  'the canvas beneath the placeholder stays opaque white');
assert.match(block(canvas, '  private func replaceTileSurface()'), /\n    addSubview\(surface\)\n/u,
  'a replacement surface is added on top, above any placeholder');
// The placeholder is installed only by a programmatic zoom step. There is no
// pinch-start hook (a pinch capture would cost a synchronous drawHierarchy at
// gesture start), so UIKit's pinch delegate path cannot install one.
assert.equal(count(tiledView, 'installZoomPlaceholder()'), 2, 'one definition and one call site');
assert.ok(block(tiledView, '  func setZoom(').includes('installZoomPlaceholder()'), 'setZoom installs');
assert.equal(count(tiledView, 'scrollViewWillBeginZooming'), 0, 'no pinch-start hook');
// The part-change cover (a stand-in below) is pinned top-left and never scaled.
assert.match(block(tiledView, '  func prepareTransitionCover(keepingViewport: Bool)'),
  /\n      snapshot\.contentMode = \.topLeft\n      snapshot\.clipsToBounds = true\n/u,
  'the cover is pinned top-left, never scaled');
// The cover is composed from the canvas's kept tile copies, never read back
// from the render server (which can drop an idle tile's backing).
const coverBitmap = block(tiledView, '  private func viewportBitmap(in capture:');
assert.ok(coverBitmap.includes('canvas.keptTiles(covering: visible)'), 'the cover uses the kept tile copies');
assert.ok(!/drawHierarchy|snapshotView/u.test(coverBitmap), 'the cover reads nothing back from the render server');
assert.ok(/tile\.image\.draw\(in: onPixels\(canvas\.convert\(tile\.rect, to: self\)\)\)/u.test(coverBitmap),
  'kept tiles are composed on whole bitmap pixels');

const storedProperties = tiledView.match(
  /^  private var zoomPlaceholder: UIView\?\n  private var zoomPlaceholderRevision = 0\n(?:  \/\/\/[^\n]*\n)*  private var zoomPlaceholderAwaitingCommit = false\n  private static let zoomPlaceholderLifetime: TimeInterval = [^\n]+$/mu);
assert.ok(storedProperties, 'zoom placeholder stored properties');
const tiledSymbols = [
  '  func viewForZooming(in _: UIScrollView)', '  override func layoutSubviews()',
  '  func scrollViewDidZoom(', '  func scrollViewDidScroll(',
  '  private func viewportBitmap(in capture:',
  '  private func installZoomPlaceholder()', '  private func removeZoomPlaceholder()',
  '  func endTransitionCover()', '  private func finishVisibleContentReady()',
  '  private func markFirstTileRendered()', '  private func displayedSurfaceReplaced(',
  '  func restoreViewportAccessibilityLabel()', '  func setViewportAccessibilityLabel(',
  '  func setPart(', '  func suspendRendering(retainingDisplay:', '  func refresh(',
  '  func setZoom(', '  func setSearchHighlights(', '  func setCellSelection(', '  func setTextSelection(',
  '  func purgeTiles()', '  func markRenderingFailed()', '  func close()', '  @objc private func memoryWarning()',
  '  private func centerCanvasIfNeeded()', '  func setPresentationMode(',
];
let extracted = [storedProperties[0], ...tiledSymbols.map((name) => block(tiledView, name))].join('\n')
  .replace(/^(  (?:@objc )?)private (func|var|static let) /gmu, '$1$2 ');
// Host boundaries (recorded in BINDING.json): the recorded main queue (its
// delayed work and its next turn, which follows Core Animation's commit) and
// the window stand-in. A mutant that drops the window guard simply has nothing
// to substitute, so the behavioural checks decide.
const substitutions = {
  'DispatchQueue.main': count(extracted, 'DispatchQueue.main'),
  'window != nil': count(extracted, 'window != nil'),
};
extracted = extracted.replaceAll('DispatchQueue.main', 'TestQueue.main').replaceAll('window != nil', 'hostWindow != nil');
const program = template
  .replace('/* PRODUCTION_CANVAS_GEOMETRY */', () => withoutImports(geometrySource))
  .replace('/* PRODUCTION_ZOOM_PLACEHOLDER */', () => extracted);
assert.ok(!program.includes('/* PRODUCTION_'), 'All production inputs resolved');
const generated = join(evidence, 'main.swift'), binary = join(evidence, 'control');
writeFileSync(generated, program, { flag: 'wx' });
writeFileSync(join(evidence, 'BINDING.json'), JSON.stringify({
  hashes, tiledSymbols, storedProperties: storedProperties[0], substitutions,
  generated: { path: generated, bytes: Buffer.byteLength(program), sha256: hash(program) },
  seam: 'Production tiled-view zoom placeholder (install, burst reuse, removal), setZoom, layout, lifetime and removal hooks, plus the real canvas geometry, run inside a real UIScrollView subclass as a Mac Catalyst executable on the host. The host supplies the canvas surface contract (checked on the real canvas by the retained control), the window boundary, the display scale, configured kept-tile coverage/pixels, drawHierarchy, the main-queue delay and the next main-queue turn (standing in for the Core Animation commit). No UIApplication, UIWindow, compositor frames, CATiledLayer, VoiceOver, simulator or device evidence.',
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
