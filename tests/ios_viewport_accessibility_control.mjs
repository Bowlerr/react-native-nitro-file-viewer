// Host control for the iOS viewport accessibility state: the production
// tiled-view readiness/failure methods and the presentation view's Notes label
// methods, extracted verbatim and compiled against controlled stand-ins. No
// UIKit, compositor, CATiledLayer, engine, simulator or device is involved.
//
// Usage: node tests/ios_viewport_accessibility_control.mjs <fresh-evidence-dir> [source-root]
//   source-root defaults to this repository; the fixture always comes from it.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const templateRepo = fileURLToPath(new URL('..', import.meta.url));
const [output, sourceRootArgument] = process.argv.slice(2);
assert.ok(output, 'Usage: ios_viewport_accessibility_control.mjs <fresh-evidence-dir> [source-root]');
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
const tiledSource = read('ios/NitroLibreOfficeTiledDocumentView.swift');
const presentationSource = read('ios/NitroLibreOfficePresentationView.swift');
const formats = read('ios/FileFormatDetector.swift');
const template = read('tests/fixtures/ios_viewport_accessibility.swift.in', templateRepo);

// The canvas has methods with the same names; bind the tiled view's own.
const tiledView = block(tiledSource, 'final class NitroLibreOfficeTiledDocumentView:');
const canvas = block(tiledSource, 'private final class NitroLibreOfficeTileCanvas:');
const presentation = block(presentationSource, 'final class NitroLibreOfficePresentationView');
// Opening a presentation is held behind the loading placeholder until the slide paints.
assert.equal(
  block(tiledSource, 'extension NitroLibreOfficePresentationView: NitroDeferredRevealContent'),
  'extension NitroLibreOfficePresentationView: NitroDeferredRevealContent {\n' +
  '  func whenVisibleContentReady(_ ready: @escaping () -> Void) {\n' +
  '    tiledView.whenVisibleContentReady(ready)\n  }\n}',
  'the presentation defers its reveal to the tiled view');

// Wiring the fixture reproduces is checked against the production source.
assert.match(tiledView,
  /canvas\.onSurfaceReplaced = \{ \[weak self\] live in\n\s+self\?\.displayedSurfaceReplaced\(live: live\)\n\s+\}/u,
  'the tiled view clears painted state from the canvas surface signal');
const replace = block(canvas, '  private func replaceTileSurface()');
assert.match(replace, /onSurfaceReplaced\?\(false\)/u, 'a dropped surface without a live replacement is signalled');
assert.match(replace, /onSurfaceReplaced\?\(true\)/u, 'a live replacement surface is signalled');
const notesToggle = block(presentation, '  func setSpeakerNotesVisible(_ enabled: Bool)');
assert.ok(!notesToggle.includes('"Document viewport"'), 'Notes-off no longer hard-codes the pre-paint label');
assert.ok(notesToggle.includes('tiledView.restoreViewportAccessibilityLabel()'), 'Notes-off restores readiness');
assert.ok(!/tiledView\.accessibilityLabel\s*=/u.test(presentation),
  'presentation chrome labels the viewport only through the failure-aware tiled-view methods');
// Bound accessibility strings stay byte-identical.
for (const [source, text] of [
  [tiledSource, '"Rendered document viewport"'], [tiledSource, '"Document viewport"'],
  [tiledSource, '"Document viewport rendering failed"'], [tiledSource, '"Document viewport, text selected"'],
  [presentationSource, '"Show speaker notes"'], [presentationSource, '"Show current slide"'],
  [presentationSource, '"Speaker notes for slide \\(selectedPart + 1)"'], [presentationSource, '"Slide thumbnails"'],
  [presentationSource, '"No speaker notes for this slide."'], [presentationSource, '"Slide \\(selectedPart + 1)"'],
  [formats, '"Presentation mode"'], [formats, '"Speaker notes"'],
]) {
  assert.ok(source.includes(text), `bound string ${text}`);
}

const tiledSymbols = [
  '  private func revealIfVisibleContentPainted()',
  '  private func firstTileRendered()', '  func endTransitionCover()',
  '  private func finishVisibleContentReady()', '  private func markFirstTileRendered()',
  '  private func displayedSurfaceReplaced(', '  func restoreViewportAccessibilityLabel()',
  '  func setViewportAccessibilityLabel(', '  func setPart(', '  func suspendRendering(retainingDisplay:',
  '  func refresh(', '  func hasDisplayedGeometry(', '  func resumeRenderingIfUnchanged(info nextInfo:',
  '  func setTextSelection(', '  func purgeTiles()', '  func markRenderingFailed()',
];
const presentationSymbols = [
  '  func setSelectedPart(', '  func setSpeakerNotesVisible(_ enabled: Bool)', '  func setResolvedSpeakerNotes(',
];
const helperSymbols = ['func libreOfficePresentationAccessibilityValue(', 'func shouldAnimateNativeDocumentNavigation('];
const program = template
  .replace('/* PRODUCTION_TILED_ACCESSIBILITY */', () =>
    tiledSymbols.map((name) => block(tiledView, name).replace(/^  private func/u, '  func')).join('\n'))
  .replace('/* PRODUCTION_PRESENTATION_NOTES */', () =>
    presentationSymbols.map((name) => block(presentation, name)).join('\n'))
  .replace('/* PRODUCTION_PRESENTATION_HELPERS */', () =>
    helperSymbols.map((name) => block(formats, name)).join('\n'));
assert.ok(!program.includes('/* PRODUCTION_'), 'All production inputs resolved');
const generated = join(evidence, 'main.swift'), binary = join(evidence, 'control');
writeFileSync(generated, program, { flag: 'wx' });
writeFileSync(join(evidence, 'BINDING.json'), JSON.stringify({
  hashes, tiledSymbols, presentationSymbols, helperSymbols,
  generated: { path: generated, bytes: Buffer.byteLength(program), sha256: hash(program) },
  seam: 'Production tiled-view readiness, failure, cover-label and Notes chrome label methods. The host supplies the canvas surface contract (verified on the real canvas by the retained control), the UIKit snapshot boundary and the provider call order. No UIKit, VoiceOver, compositor, engine, simulator or device evidence.',
}, null, 2) + '\n', { flag: 'wx' });
function execute(tool, args, phase, timeout = 45000) {
  const startedAtUtc = new Date().toISOString();
  const result = spawnSync(tool, args, { cwd: evidence, encoding: 'utf8', timeout, maxBuffer: 1048576 });
  const receipt = { phase, tool, args, startedAtUtc, endedAtUtc: new Date().toISOString(), status: result.status,
    signal: result.signal, error: result.error?.message ?? null, stdout: result.stdout, stderr: result.stderr };
  writeFileSync(join(evidence, phase + '.json'), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(receipt));
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr || result.stdout);
}
execute('/Applications/Xcode.app/Contents/Developer/Toolchains/XcodeDefault.xctoolchain/usr/bin/swiftc', [
  '-sdk', '/Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk',
  '-swift-version', '5', '-module-cache-path', join(evidence, 'swift-cache'), generated, '-o', binary,
], 'compile');
execute(binary, [], 'run', 10000);
