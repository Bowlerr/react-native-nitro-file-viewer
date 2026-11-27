import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('..', import.meta.url));
const evidenceRoot = resolve(process.argv[2]);
const notesControl = ['notes', 'notes-pending'].includes(process.argv[3]);
mkdirSync(evidenceRoot, { recursive: false });
const hashes = [];
function read(relative) {
  const path = join(repo, relative);
  const text = readFileSync(path, 'utf8');
  hashes.push({ path, bytes: Buffer.byteLength(text), sha256: createHash('sha256').update(text).digest('hex') });
  return text;
}
function block(source, signature) {
  const start = source.indexOf(signature);
  assert.ok(start >= 0, signature);
  const open = source.indexOf('{', start);
  let end = open + 1, depth = 1;
  // These selected production methods contain no braces in string literals.
  while (depth && end < source.length) {
    if (source[end] === '{') depth++;
    if (source[end] === '}') depth--;
    end++;
  }
  assert.equal(depth, 0, signature);
  return source.slice(start, end);
}
const tile = read('ios/NitroLibreOfficeTiledDocumentView.swift');
const provider = read('ios/NitroLibreOfficeRendererProvider.swift');
const mocks = read('ios/tests/part_paint_order_mocks.swift').replace(
  '/* PRODUCTION_HAS_DISPLAYED_GEOMETRY */',
  block(tile, '  func hasDisplayedGeometry(')
).replace('/* PRODUCTION_FIRST_TILE_CALLBACK */', notesControl
  ? block(tile, '  private func markFirstTileRendered(').replace('private func', 'func') : '');
const coordinator = block(tile, 'final class NitroLibreOfficeDocumentOperationCoordinator');
const methods = [
  '  private func beginPartTransition(',
  '  private func commitPartTransition(',
  '  private func activateLink(',
  '  private func activatePresentationMode(',
  '  func exitPresentationMode(',
  ...(notesControl ? ['  private func setSpeakerNotesVisible(',
    '  private func changePart(', '  private func changePartOnWorker(', '  func enterPresentationMode('] : []),
].map(signature => block(provider, signature)
  .replaceAll('DispatchQueue.main', 'TestQueue.main')
  .replace('  private func', '  func')).join('\n');
const probe = `final class ProviderProbe {
  let document = NFVLibreOfficeDocument()
  let documentOperations = NitroLibreOfficeDocumentOperationCoordinator()
  let tiledView = FakeTiledView()
  var presentationView: FakePresentation? = FakePresentation()
  var spreadsheetView: FakeSpreadsheet? = FakeSpreadsheet()
  var closed = false, allowExternalLinks = false
  var presentationMode = false
  var presentationModeGeneration = 0
  var speakerNotesVisible = false, speakerNotesTarget = false
  var speakerNotesTransitionPending = false
  var documentKind = NFVLibreOfficeDocumentKind.presentation
  var partCount = 4
  var navigationGeneration = 0, selectionGeneration = 0, linkGeneration = 0, searchGeneration = 0
  var speakerNotesGeneration = 0
  var searchHits: [Int] = [], searchIndex = -1, searchQuery = ""
  let latestSearch = FakeLatest()
  let events = FakeEvents()
  let worker = TestQueue()
  var partEvents: [Int] = []
  func emitPartChange(_ part: Int) { partEvents.append(part) }
  func executeDocumentOperation(_ operation: @escaping () -> Void) {
    worker.async { self.documentOperations.performInteractive(operation) }
  }
  func reportNavigationFailure(_ error: Error, generation: Int) {
    TestQueue.main.async { [weak self] in
      guard let self, !self.closed, self.documentOperations.isCurrentPartTransition(generation) else { return }
      self.events.onError(.renderingFailed("Controlled native-boundary failure"))
    }
  }
  ${methods}
}`;
const assertions = read(process.argv[3] === 'notes-pending' ? 'tests/fixtures/ios_notes_pending.swift.in'
  : notesControl ? 'tests/fixtures/ios_notes_binding.swift.in' : 'ios/tests/part_paint_order_links.swift');
const thumbnailSource = notesControl ? read('ios/NitroLibreOfficePresentationView.swift') : '';
const thumbnailProbe = notesControl ? `final class ThumbnailProbe {
  let stateLock = NSLock()
  var closed = false, renderingSuspended = false, generation = 0
  let collectionView = Collection()
  ${block(thumbnailSource, '  private func publishThumbnail(')
    .replace('private func', 'func').replaceAll('NitroLibreOfficeSlideThumbnailCell', 'Cell')}
}` : '';
const generated = [mocks, coordinator, probe, thumbnailProbe, assertions].join('\n');
const file = join(evidenceRoot, 'main.swift'), binary = join(evidenceRoot, 'control');
writeFileSync(file, generated, { flag: 'wx' });
writeFileSync(join(evidenceRoot, 'BINDING.json'), JSON.stringify({
  hashes,
  generated: { path: file, bytes: Buffer.byteLength(generated), sha256: createHash('sha256').update(generated).digest('hex') },
  seam: 'Actual production interaction/coordinator/geometry methods with controlled UI, document and queue doubles; no UIKit/COKit/rendered-pixel proof.',
}, null, 2) + '\n', { flag: 'wx' });
function execute(tool, args, phase, timeout) {
  const startedAtUtc = new Date().toISOString();
  const result = spawnSync(tool, args, { cwd: evidenceRoot, encoding: 'utf8', timeout, maxBuffer: 1048576 });
  const receipt = { phase, tool, args, startedAtUtc, endedAtUtc: new Date().toISOString(), status: result.status,
    signal: result.signal, error: result.error?.message ?? null, stdout: result.stdout, stderr: result.stderr };
  writeFileSync(join(evidenceRoot, phase + '.json'), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(receipt));
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
}
execute('/Applications/Xcode.app/Contents/Developer/Toolchains/XcodeDefault.xctoolchain/usr/bin/swiftc', [
  '-sdk', '/Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk',
  '-swift-version', '5', '-module-cache-path',
  process.env.NFV_PART_CACHE_DIR || join(evidenceRoot, 'swift-cache'), file, '-o', binary,
], 'compile', 45000);
execute(binary, [], 'run', 10000);
