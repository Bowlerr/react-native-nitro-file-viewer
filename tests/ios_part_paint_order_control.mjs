import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
const templateRepo = fileURLToPath(new URL('..', import.meta.url));
const repo = process.env.NFV_PART_PAINT_BASE_ROOT ? resolve(process.env.NFV_PART_PAINT_BASE_ROOT) : templateRepo;
const [language, mode, sourceRoot, evidenceRoot] = process.argv.slice(2);
assert.ok(['swift', 'cpp'].includes(language));
assert.ok(['before', 'after'].includes(mode) || (language === 'swift' && mode === 'retained'));
assert.ok(sourceRoot && evidenceRoot);
const scratch = join(resolve(evidenceRoot), 'controls', process.argv[6] || language + '-' + mode);
mkdirSync(scratch, { recursive: true });
const hashes = [];
const hash = text => createHash('sha256').update(text).digest('hex');
function read(relative, from = sourceRoot) {
  const path = join(from, mode === 'before' && from === sourceRoot ? basename(relative) : relative);
  const text = readFileSync(path, 'utf8');
  hashes.push({ path, bytes: Buffer.byteLength(text), sha256: hash(text) });
  return text;
}
function block(source, signature) {
  const start = source.indexOf(signature);
  assert.ok(start >= 0, signature);
  const open = source.indexOf('{', start);
  let end = open + 1, depth = 1;
  // Selected production blocks have no braces inside string literals.
  while (depth && end < source.length) {
    if (source[end] === '{') depth++;
    if (source[end] === '}') depth--;
    end++;
  }
  assert.equal(depth, 0, signature);
  return source.slice(start, end);
}
function execute(tool, args, phase, timeout) {
  const startedAtUtc = new Date().toISOString();
  const result = spawnSync(tool, args, {
    cwd: scratch, env: process.env, encoding: 'utf8', timeout, maxBuffer: 1048576,
  });
  const receipt = {
    phase, tool, args, startedAtUtc, endedAtUtc: new Date().toISOString(),
    status: result.status, signal: result.signal, error: result.error?.message || null,
    stdout: result.stdout, stderr: result.stderr,
  };
  writeFileSync(join(scratch, phase + '.json'), JSON.stringify(receipt, null, 2) + '\n');
  console.log(JSON.stringify(receipt));
  assert.ifError(result.error);
  return receipt;
}
if (language === 'swift' && mode === 'retained') {
  const carriedRenderer = process.env.NFV_PART_PAINT_CARRIED_RENDERER_ROOT
    ? resolve(process.env.NFV_PART_PAINT_CARRIED_RENDERER_ROOT) : sourceRoot;
  const source = read('ios/NitroLibreOfficeTiledDocumentView.swift', carriedRenderer);
  const provider = read('ios/NitroLibreOfficeRendererProvider.swift');
  const viewer = read('ios/NitroFileViewer.swift');
  const openWithProvider = block(viewer, '  private func openWithProvider(');
  const routeStart = openWithProvider.indexOf('    let task: any NitroRendererTask\n');
  const routeEnd = openWithProvider.indexOf('    stateLock.withLock { providerTask = task }', routeStart);
  assert.ok(routeStart >= 0 && routeEnd > routeStart, 'actual viewer provider routing boundary');
  const viewerPrepareRoute = openWithProvider.slice(routeStart, routeEnd);
  assert.match(provider, /documentOperations: NitroLibreOfficeDocumentOperationCoordinator\(isCurrent: isCurrent\)/u,
    'the concrete provider carries the admitted predicate into document operations');
  // The cover the fixtures exercise is enabled for worksheets and slides alike.
  assert.match(provider,
    /\n    tiledView\.retainsViewportAcrossParts = info\.kind == \.spreadsheet \|\| info\.kind == \.presentation\n/u,
    'worksheet and slide changes keep the painted viewport');
  const spreadsheet = read('ios/NitroLibreOfficeSpreadsheetView.swift');
  const metadata = read('ios/NitroLibreOfficePartMetadata.swift', repo);
  const providerContract = read('ios/NitroDocumentRendererProvider.swift', repo);
  const imperativeFailure = read('ios/NitroImperativeActionFailure.swift', repo);
  read('ios/NitroLibreOfficeKitAdapter.h', repo);
  const tiledSymbols = [
    '  func setPart(', '  func suspendRendering(retainingDisplay:', '  func refresh(',
    '  func hasDisplayedGeometry(', '  func resumeRenderingIfUnchanged(info nextInfo:',
    '  func setSearchHighlights(', '  func setCellSelection(', '  func scrollToTwips(',
    '  var isCurrentLoad: Bool', '  private var canvasGeometry:',
  ];
  // The canvas has another suspendRendering method. Bind the visible tiled
  // view's own transition methods in their actual containing type.
  const tiledView = block(source, 'final class NitroLibreOfficeTiledDocumentView:');
  const providerSymbols = [
    '  private var isCurrent: Bool', '  func goToPage(',
    '  private func executeDocumentOperation(', '  private func changePart(',
    '  private func beginPartTransition(', '  private func commitPartTransition(',
    '  private func resolvePresentationPart(', '  private func setSpeakerNotesVisible(',
    '  private func changePartOnWorker(', '  private func reportNavigationFailure(',
    '  private func emitPartChange(', '  private func worksheetName(',
    '  private func changeSlide(', '  private func loadPartMetadataOnWorker()',
  ];
  const worksheet = block(spreadsheet, 'final class NitroLibreOfficeSpreadsheetView');
  const tabLayout = block(spreadsheet, 'enum NitroLibreOfficeWorksheetTabLayout');
  const worksheetSymbols = [
    '  private var tabsVisible:', '  private var isCurrent:',
    '  func collectionView(_: UICollectionView, numberOfItemsInSection',
    '  func collectionView(\n    _ collectionView: UICollectionView,\n    cellForItemAt',
    '  func collectionView(\n    _: UICollectionView,\n    layout _: UICollectionViewLayout,\n    sizeForItemAt',
    '  func collectionView(_: UICollectionView, didSelectItemAt',
    '  func setSelectedPart(', '  func setParts(', '  private func suspendTabs()', '  private func position(of',
    '  private func updatePickerAccessibilityValue()', '  func close()',
  ];
  const tabSizeSymbols = ['  static func rowHeight(', '  static func itemSize('];
  const tabConstants = [...tabLayout.matchAll(/^  static let (?:horizontalInset|verticalInset|sectionInset): CGFloat = [^\n]+$/gmu)]
    .map(([line]) => line);
  assert.equal(tabConstants.length, 3, 'Worksheet sizing constants');
  const mocks = read('ios/tests/retained_tile_surface_mocks.swift', templateRepo)
    .replace('/* PRODUCTION_VIEWER_PREPARE_ROUTE */', () => viewerPrepareRoute)
    .replace('/* PRODUCTION_VIEWER_IS_CURRENT */', () =>
      block(viewer, '  private func isCurrent(_ generation: Int) -> Bool'))
    .replace('/* PRODUCTION_WORKSHEET_TAB_SIZE */', () =>
      [...tabConstants, ...tabSizeSymbols.map(name => block(tabLayout, name))].join('\n'))
    .replace('/* PRODUCTION_WORKSHEET_DATA_SOURCE */', () =>
      worksheetSymbols.map(name => block(worksheet, name)).join('\n'))
    .replace('/* PRODUCTION_TILED_TRANSITIONS */', tiledSymbols.map((name) => block(tiledView, name)).join('\n'))
    .replace('/* PRODUCTION_PROVIDER_ERROR_MAP */', [
      '  fileprivate static func map(error:', '  private static func map(\n    code:',
    ].map((name) => block(provider, name)).join('\n'))
    .replace('/* PRODUCTION_NOTES_TRANSITIONS */', providerSymbols.map((name) => block(provider, name)
      .replace('  private func', '  func').replaceAll('DispatchQueue.main', 'TestQueue.main')).join('\n'));
  const geometry = read('ios/NitroLibreOfficeCanvasGeometry.swift', repo);
  const generation = read('ios/ViewerLoadGeneration.swift', carriedRenderer);
  const formats = read('ios/FileFormatDetector.swift', repo);
  const production = [
    generation,
    metadata,
    block(formats, 'func shouldAnimateNativeDocumentNavigation('),
    block(source, 'private extension NSLock'),
    block(source, 'final class NitroLibreOfficeDocumentOperationCoordinator'),
    imperativeFailure,
    block(providerContract, 'public enum NitroRendererError:'),
    block(providerContract, 'public struct NitroRendererSessionEvents'),
    block(provider, 'enum NitroLibreOfficePaintFailure:'),
    block(provider, 'struct NitroLibreOfficePaintFailureEvent'),
    ...['private final class NitroLibreOfficeTileLayer:',
      'private final class NitroLibreOfficeTileSurface:',
      'private final class NitroLibreOfficeTileCanvas:'].map(signature => block(source, signature)
      .replace('private final class', 'final class')
      .replaceAll('DispatchQueue.main', 'TestQueue.main')),
  ].join('\n');
  const assertions = read('ios/tests/retained_tile_surface_assertions.swift', templateRepo);
  const generated = [mocks, geometry, production, assertions].join('\n');
  assert.ok(!generated.includes('/* PRODUCTION_'), 'All Notes transition inputs resolved');
  const file = join(scratch, 'main.swift'), binary = join(scratch, 'control');
  writeFileSync(file, generated, { flag: 'wx' });
  writeFileSync(join(scratch, 'BINDING.json'), JSON.stringify({ language, mode, hashes,
    generated: { path: file, bytes: Buffer.byteLength(generated), sha256: hash(generated) },
    tiledSymbols, providerSymbols, worksheetSymbols, tabSizeSymbols,
    viewerPrepareRoute,
    seam: 'Production viewer concrete/optional-provider routing and producing-load predicate, load generation, document-operation coordination, tiled surface, provider transitions, and worksheet model queries/actions. Provider API/request/task stand-ins expose actual call-site overload selection; they do not execute the concrete engine prepare path. The host controls scheduling, renderer replies, UIKit collection and font measurement. UIKit, compositor and engine execution remain pending.'
  }, null, 2) + '\n', { flag: 'wx' });
  if (process.argv[8] === 'prepare-only') {
    console.log(JSON.stringify({ prepared: file, compilerInvoked: false }));
    process.exit(0);
  }
  const compilation = execute('/Applications/Xcode.app/Contents/Developer/Toolchains/XcodeDefault.xctoolchain/usr/bin/swiftc', [
    '-sdk', '/Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk',
    '-swift-version', '5', '-module-cache-path', join(resolve(evidenceRoot), 'host-swift-module-scratch'),
    file, '-o', binary,
  ], 'compile', 45000);
  assert.equal(compilation.status, 0, compilation.stderr);
  const run = execute(binary, [], 'run', 10000);
  process.exit(run.status ?? 1);
}
if (language === 'swift') {
  const canvasSource = read('ios/NitroLibreOfficeTiledDocumentView.swift');
  const thumbnailSource = read('ios/NitroLibreOfficePresentationView.swift');
  const providerSource = read('ios/NitroLibreOfficeRendererProvider.swift');
  let mocks = read('ios/tests/part_paint_order_mocks.swift', repo);
  if (mode === 'after') {
    mocks = mocks.replace(
      '/* PRODUCTION_HAS_DISPLAYED_GEOMETRY */',
      block(canvasSource, '  func hasDisplayedGeometry(')
    );
  }
  const geometry = read('ios/NitroLibreOfficeCanvasGeometry.swift', repo);
  const canvas = block(canvasSource, 'private final class NitroLibreOfficeTileCanvas:')
    .replaceAll('DispatchQueue.main', 'TestQueue.main')
    .replaceAll('NitroLibreOfficeDocumentOperationCoordinator', 'ControlledOperationCoordinator')
    .replace('private final class', 'final class');
  const coordinator = block(canvasSource, 'final class NitroLibreOfficeDocumentOperationCoordinator');
  const lock = block(canvasSource, 'private extension NSLock');
  const thumbnailMethods = [
    '  func purgeThumbnails()', '  func close()', '  private func requestThumbnail(',
    ...(mode === 'after' ? ['  func suspendThumbnails()', '  func resumeThumbnails()'] : []),
  ].map(s => block(thumbnailSource, s)
    .replaceAll('DispatchQueue.main', 'TestQueue.main')
    .replaceAll('NitroLibreOfficeSlideThumbnailCell', 'Cell')
    .replace('  private func', '  func')).join('\n');
  const thumbnailProbe = `final class ThumbnailProbe: UIView {
    let stateLock = InstrumentedLock()
    var generation = 0, closed = false, renderingSuspended = false
    var pending: Set<Int> = []
    let cache = NSCache<NSNumber, UIImage>()
    let collectionView = Collection()
    var onSlideSelected: ((Int) -> Void)?, onSpeakerNotesRequested: ((Bool) -> Void)?
    let tiledView = FakeTiledView()
    let operationCoordinator = ControlledOperationCoordinator()
    let document = NFVLibreOfficeDocument()
    let renderQueue = TestQueue()
    var info = NFVLibreOfficeDocumentInfo()
    init() { super.init(frame: .zero); cache.totalCostLimit = 1000000 }
    required init?(coder: NSCoder) { fatalError("unused") }
    ${thumbnailMethods}
  }`;
  let providerProbe = '';
  let consumerProbe = '';
  if (mode === 'after') {
    const consumer = read('ios/NitroFileViewer.swift', repo);
    const cancel = block(consumer, '  private func cancelActiveLoad(');
    assert.match(cancel, /providerSession\?\.close\(\)\s+providerSession = nil/u);
    const consumerMethods = [
      '  private func handleProviderRuntimeError(', '  private func fail(',
    ].map(s => block(consumer, s).replaceAll('DispatchQueue.main', 'TestQueue.main')
      .replace('  private func', '  func')).join('\n');
    consumerProbe = `final class ConsumerProbe {
      var currentGeneration = 1
      var activeSessionId: String? = "scope"
      var providerSession: (any NitroRendererSession)?
      var terminalEvents = 0, actionEvents = 0
      let container = FakeContainer()
      func isCurrent(_ generation: Int) -> Bool { generation == currentGeneration }
      // Faithful forwarding seam for the bound cancelActiveLoad close/nil pair.
      func cancelActiveLoad(emit: Bool) {
        currentGeneration += 1
        providerSession?.close()
        providerSession = nil
      }
      func emitError(sessionId: String, code: ViewerErrorCode, message: String, recoverable: Bool) {
        terminalEvents += 1
      }
      func emitImperativeActionFailure(_ failure: NitroImperativeActionFailure, sessionId: String) {
        actionEvents += 1
      }
      func ordinaryOpen(_ next: any NitroRendererSession) {
        currentGeneration += 1; activeSessionId = "next"; providerSession = next; container.message = nil
      }
      ${consumerMethods}
    }`;
    const methods = [
      '  private func changePart(', '  private func beginPartTransition(',
      '  private func commitPartTransition(', '  private func setSpeakerNotesVisible(',
      '  private func changePartOnWorker(',
    ].map(s => block(providerSource, s).replaceAll('DispatchQueue.main', 'TestQueue.main')
      .replace('  private func', '  func')).join('\n');
    providerProbe = `final class ProviderProbe {
      let document = NFVLibreOfficeDocument()
      let documentOperations = NitroLibreOfficeDocumentOperationCoordinator()
      let tiledView = FakeTiledView()
      var presentationView: FakePresentation? = FakePresentation()
      var spreadsheetView: FakeSpreadsheet? = FakeSpreadsheet()
      var closed = false
      var documentKind = NFVLibreOfficeDocumentKind.spreadsheet
      var partCount = 4
      var navigationGeneration = 0, selectionGeneration = 0, linkGeneration = 0
      var searchGeneration = 0, speakerNotesGeneration = 0
      var speakerNotesVisible = false, speakerNotesTarget = false
      var searchHits: [Int] = [], searchIndex = -1, searchQuery = ""
      let latestSearch = FakeLatest()
      let events = FakeEvents()
      let worker = TestQueue()
      var partEvents: [Int] = []
      func emitPartChange(_ part: Int) { partEvents.append(part) }
      func executeDocumentOperation(_ operation: @escaping () -> Void) {
        worker.async { self.documentOperations.performInteractive(operation) }
      }
      ${methods}
    }`;
  }
  const common = read('ios/tests/part_paint_order_common.swift', repo);
  const assertions = read('ios/tests/part_paint_order_' + (process.argv[7] || mode) + '.swift', repo);
  const generated = [mocks, lock, coordinator, geometry, canvas, thumbnailProbe, providerProbe, consumerProbe, common, assertions].join('\n');
  const file = join(scratch, 'main.swift'), binary = join(scratch, 'control');
  writeFileSync(file, generated);
  writeFileSync(join(scratch, 'BINDING.json'), JSON.stringify({
    language, mode, hashes, generated: { path: file, bytes: Buffer.byteLength(generated), sha256: hash(generated) },
    seam: 'Production method bodies; controlled UI, scheduling and document/engine doubles. Not UIKit/COKit/runtime proof.',
  }, null, 2) + '\n');
  if (process.argv[8] === 'interpret') {
    const run = execute('/Applications/Xcode.app/Contents/Developer/Toolchains/XcodeDefault.xctoolchain/usr/bin/swift-frontend', [
      '-interpret', '-sdk', '/Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk',
      '-swift-version', '5', '-module-cache-path', join(resolve(evidenceRoot), 'host-swift-module-scratch'), file,
    ], 'interpret', 45000);
    process.exit(run.status ?? 1);
  }
  const compilation = execute('/Applications/Xcode.app/Contents/Developer/Toolchains/XcodeDefault.xctoolchain/usr/bin/swiftc', [
    '-sdk', '/Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk', '-swift-version', '5',
    '-module-cache-path', join(resolve(evidenceRoot), 'host-swift-module-scratch'),
    file, '-o', binary,
  ], 'compile', 45000);
  assert.equal(compilation.status, 0, compilation.stderr);
  const run = execute(binary, [], 'run', 10000);
  process.exitCode = run.status;
} else {
  const bridge = read('cpp/libreoffice/NitroLibreOfficeKitBridge.cpp');
  const header = read('cpp/libreoffice/NitroLibreOfficeKitBridge.hpp', repo);
  const render = block(bridge, 'Error Document::renderTile(').replace('Document::renderTile', 'Probe::renderTile');
  // The paired #if/#else ownership checks intentionally share a closing brace;
  // retain the exact complete preprocessor region instead of counting both arms.
  const viewStart = bridge.indexOf('  Error renderOffPartTile(');
  const viewEnd = bridge.indexOf('\n  static void callback(', viewStart);
  if (mode === 'after') assert.ok(viewStart >= 0 && viewEnd > viewStart);
  const viewMethods = mode === 'after' ? bridge.slice(viewStart, viewEnd) : '';
  const byteCount = block(bridge, 'std::optional<std::size_t> TileRequest::pixelByteCount(');
  const template = read('tests/libreoffice_part_paint_order.cpp', repo);
  const generated = template.replace('/* PRODUCTION_VIEW_METHODS */', viewMethods)
    .replace('/* PRODUCTION_BYTE_COUNT */', byteCount)
    .replace('/* PRODUCTION_RENDER_TILE */', render);
  const file = join(scratch, 'control.cpp'), binary = join(scratch, 'control');
  writeFileSync(file, generated);
  writeFileSync(join(scratch, 'BINDING.json'), JSON.stringify({
    language, mode, hashes, generated: { path: file, bytes: Buffer.byteLength(generated), sha256: hash(generated) },
    seam: 'Actual production renderTile/byteCount with controlled COKit/office state; genuine header checked separately.',
  }, null, 2) + '\n');
  const compilation = execute('/Applications/Xcode.app/Contents/Developer/Toolchains/XcodeDefault.xctoolchain/usr/bin/clang++', [
    '-std=c++20', '-stdlib=libc++', '-O0',
    '-isysroot', '/Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk',
    '-DNFV_VIEW_CONTROL_AFTER=' + (mode === 'after' ? '1' : '0'),
    '-I', join(repo, 'cpp/libreoffice'), file, '-o', binary,
  ], 'compile', 45000);
  assert.equal(compilation.status, 0, compilation.stderr);
  const run = execute(binary, [mode], 'run', 10000);
  process.exitCode = run.status;
}
