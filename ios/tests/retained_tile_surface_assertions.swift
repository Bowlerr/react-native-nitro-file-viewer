let tileRect = CGRect(x: 0, y: 0, width: 100, height: 100)
func info(_ part: Int = 0, width: Int64 = 1000) -> NFVLibreOfficeDocumentInfo {
  NFVLibreOfficeDocumentInfo(currentPart: part, widthTwips: width, heightTwips: 1000)
}
func makeCanvas() -> (NitroLibreOfficeTileCanvas, NFVLibreOfficeDocument) {
  TestQueue.main.jobs = []; UIImage.draws = []; CALayer.contentsWrites = 0
  let document = NFVLibreOfficeDocument()
  let canvas = NitroLibreOfficeTileCanvas(document: document, info: info(),
    maxCacheBytes: 4000000, operationCoordinator: NitroLibreOfficeDocumentOperationCoordinator())
  canvas.bounds = tileRect
  canvas.subviews.forEach { $0.frame = tileRect }
  return (canvas, document)
}
func surface(_ canvas: NitroLibreOfficeTileCanvas) -> NitroLibreOfficeTileSurface {
  guard let surface = canvas.subviews.last as? NitroLibreOfficeTileSurface else {
    preconditionFailure("Production canvas has no current tiled surface")
  }
  return surface
}

do {
  let (canvas, document) = makeCanvas(), first = surface(canvas)
  first.draw(tileRect); TestQueue.main.drain()
  check(document.renderCalls == [0] && UIImage.draws == [0], "test invokes actual surface.draw -> production drawTile")
  let invalidations = first.layer.invalidations.count
  canvas.suspendRendering(retainingDisplay: true)
  check(surface(canvas) === first, "eligible Notes pause retains the visible surface")
  check(canvas.resumeRenderingIfUnchanged(part: 0, info: info()), "same part/dimensions resume")
  check(surface(canvas) === first && first.layer.invalidations.count == invalidations,
    "unchanged same-mode Notes does not replace or invalidate body")
  check(type(of: first.layer).fadeDuration() == 0, "actual production tile layer opts out of fade")
  check(CALayer.contentsWrites == 0, "production never assigns CATiledLayer.contents")
}
do {
  let (canvas, document) = makeCanvas(), first = surface(canvas)
  canvas.suspendRendering(retainingDisplay: true)
  first.draw(tileRect)
  check(document.renderCalls.isEmpty, "paused surface cannot start a new native tile")
  check(canvas.resumeRenderingIfUnchanged(part: 0, info: info()), "paused tile request can resume")
  check(!first.layer.invalidations.isEmpty && surface(canvas) === first,
    "paused requested region is retried without replacing retained body")
}
do {
  let (canvas, document) = makeCanvas(), first = surface(canvas)
  document.onRender = { canvas.suspendRendering(retainingDisplay: true) }
  first.draw(tileRect)
  check(UIImage.draws.isEmpty, "in-flight old-generation result is rejected after pause")
  check(canvas.resumeRenderingIfUnchanged(part: 0, info: info()), "in-flight pause resumes")
  check(!first.layer.invalidations.isEmpty, "discarded retained tile is requested again after resume")
}
do {
  let (canvas, _) = makeCanvas(), first = surface(canvas)
  let selection = CGRect(x: 100, y: 100, width: 100, height: 100)
  canvas.updateCellSelection(selection)
  let before = first.layer.invalidations.count
  canvas.updateCellSelection(selection)
  canvas.updateSearchHighlights([:]); canvas.updateTextSelection([])
  check(first.layer.invalidations.count == before, "equal overlays cause no unnecessary invalidation")
  canvas.suspendRendering(retainingDisplay: true)
  canvas.updateCellSelection(nil)
  canvas.updateSearchHighlights([0: [selection]])
  canvas.updateTextSelection([selection])
  check(first.layer.invalidations.count == before, "changed overlays remain deferred while paused")
  check(canvas.resumeRenderingIfUnchanged(part: 0, info: info()), "dirty overlays resume same body")
  check(first.layer.invalidations.count > before && surface(canvas) === first,
    "changed overlay regions invalidate after resume without replacing body")
}
do {
  let (canvas, _) = makeCanvas(), first = surface(canvas)
  canvas.suspendRendering(retainingDisplay: true)
  check(!canvas.resumeRenderingIfUnchanged(part: 1, info: info(1)), "equal dimensions cannot admit a different part")
  check(!canvas.resumeRenderingIfUnchanged(part: 0, info: info(width: 2000)), "changed document dimensions reject retention")
  canvas.update(part: 1, info: info(1))
  check(surface(canvas) !== first, "different render content uses a new surface")
  let calls = UIImage.draws.count
  first.draw(tileRect)
  check(UIImage.draws.count == calls, "removed surface revision cannot paint replacement")
}
do {
  let (canvas, _) = makeCanvas(), old = surface(canvas)
  canvas.update(part: 1, info: info(1)); canvas.update(part: 0, info: info())
  old.draw(tileRect)
  check(UIImage.draws.isEmpty && surface(canvas) !== old, "A-B-A rejects old same-index surface callback")
}
do {
  let (canvas, _) = makeCanvas(), first = surface(canvas)
  canvas.suspendRendering(retainingDisplay: true); canvas.purge()
  check(!canvas.resumeRenderingIfUnchanged(part: 0, info: info()), "purge revokes retained surface")
  first.draw(tileRect)
  check(UIImage.draws.isEmpty, "purged surface cannot publish later")
}
do {
  let (canvas, document) = makeCanvas(), first = surface(canvas)
  document.failureCode = 10
  first.draw(tileRect); TestQueue.main.drain()
  canvas.suspendRendering(retainingDisplay: true)
  check(!canvas.resumeRenderingIfUnchanged(part: 0, info: info()), "terminal failure cannot revive retained body")
}
do {
  let (canvas, _) = makeCanvas(), first = surface(canvas)
  var readiness = 0
  canvas.onFirstTileRendered = { readiness += 1 }
  first.draw(tileRect); canvas.close(); TestQueue.main.drain()
  first.draw(tileRect)
  check(readiness == 0, "queued readiness from a closed surface is rejected")
  check(!canvas.resumeRenderingIfUnchanged(part: 0, info: info()), "close cannot revive retention")
  check(canvas.subviews.isEmpty, "closed canvas detaches its owned surface")
}
do {
  let (old, oldDocument) = makeCanvas(), first = surface(old)
  old.close()
  let (replacement, nextDocument) = makeCanvas()
  first.draw(tileRect); surface(replacement).draw(tileRect)
  check(oldDocument.renderCalls.isEmpty && nextDocument.renderCalls == [0],
    "same part/dimensions after document replacement cannot reuse old surface ownership")
}

TestQueue.main.drain()
for status in [NFVLibreOfficePresentationStatus.empty, .authored] {
  let provider = NotesProviderProbe(), view = provider.tiledView
  let first = surface(view.canvas), offset = view.contentOffset
  let text = status == .authored ? "Actual authored note" : ""
  provider.document.query = NFVLibreOfficePresentationQuery(status: status, text: text)
  first.draw(tileRect); TestQueue.main.drain()
  let invalidations = first.layer.invalidations.count
  provider.setSpeakerNotesVisible(true)
  check(surface(view.canvas) === first && view.isTransitioning && !view.hasDisplayedGeometry(info()),
    "provider requests retention for the displayed part without admitting ordinary displayed geometry")
  provider.searchWorker.drain(); TestQueue.main.drain()
  check(provider.document.modeCalls == [.init(preview: false, part: 0)] &&
    provider.document.queryCalls == [.init(part: 0, currentPart: 0, notesMode: false)],
    "resolved empty/authored notes use normal render mode and the selected raw part")
  check(provider.speakerNotesVisible && !provider.speakerNotesPreview && !view.isTransitioning &&
    provider.presentationView?.content?.status == status && provider.presentationView?.content?.text == text &&
    provider.presentationView?.pending == false && provider.presentationView?.thumbnailsSuspended == false,
    "provider publishes the resolved pane for the same slide")
  check(surface(view.canvas) === first && first.layer.invalidations.count == invalidations &&
    view.contentOffset == offset && view.zoomScale == 1.25 && provider.slides.isEmpty,
    "same-mode commit retains actual surface and framing without spurious slide delivery")
  provider.setSpeakerNotesVisible(false)
  provider.searchWorker.drain(); TestQueue.main.drain()
  check(!provider.speakerNotesVisible && provider.presentationView?.content == nil &&
    surface(view.canvas) === first, "same-mode Notes return retains the same production surface")
}
do {
  let provider = NotesProviderProbe(), view = provider.tiledView
  let normal = surface(view.canvas)
  provider.document.query = NFVLibreOfficePresentationQuery(status: .unknown, text: "")
  provider.setSpeakerNotesVisible(true)
  provider.searchWorker.drain(); TestQueue.main.drain()
  let preview = surface(view.canvas)
  check(provider.document.modeCalls == [.init(preview: false, part: 0), .init(preview: true, part: 0)] &&
    provider.document.nativePreview && provider.speakerNotesPreview && preview !== normal,
    "true render-mode change discards the normal surface even at equal part and size")
  let calls = provider.document.renderCalls.count
  normal.draw(tileRect)
  check(provider.document.renderCalls.count == calls, "old normal surface cannot paint preview")
  provider.setSpeakerNotesVisible(false)
  provider.searchWorker.drain(); TestQueue.main.drain()
  check(!provider.document.nativePreview && !provider.speakerNotesPreview && surface(view.canvas) !== preview,
    "true preview-to-normal change replaces the preview surface")
}
do {
  let provider = NotesProviderProbe(), view = provider.tiledView
  provider.setSpeakerNotesVisible(true)
  provider.searchWorker.drain(); TestQueue.main.drain()
  let first = surface(view.canvas)
  try provider.changePart(1)
  check(view.canvas.subviews.isEmpty, "an explicit slide change starts a destructive transition")
  provider.searchWorker.drain(); TestQueue.main.drain()
  check(view.currentPart == 1 && provider.slides == [2] && provider.speakerNotesVisible &&
    provider.presentationView?.selectedPart == 1 && surface(view.canvas) !== first && view.zoomScale == 1,
    "equal-sized next slide publishes its own part and paint surface while Notes stays open")
}
do {
  let provider = NotesProviderProbe(), view = provider.tiledView
  let first = surface(view.canvas)
  var oldCompletions = 0, newCompletions = 0
  provider.setSpeakerNotesVisible(true) { oldCompletions += 1 }
  provider.searchWorker.runOne()
  try provider.changePart(1) { oldCompletions += 1 }
  provider.searchWorker.runOne()
  try provider.changePart(0) { newCompletions += 1 }
  TestQueue.main.drain()
  check(oldCompletions == 0 && provider.slides.isEmpty && view.canvas.subviews.isEmpty,
    "superseded Notes and equal-geometry slide commits cannot publish on main")
  provider.searchWorker.drain(); TestQueue.main.drain()
  check(newCompletions == 1 && oldCompletions == 0 && provider.slides == [1] &&
    view.currentPart == 0 && provider.document.info.currentPart == 0 && surface(view.canvas) !== first,
    "real coordinator generations reject ABA callbacks and commit the newest source view")
}
do {
  let provider = NotesProviderProbe(), view = provider.tiledView
  let first = surface(view.canvas), offset = view.contentOffset
  provider.document.modeReplies = [.info(info(width: 0)), .info(info())]
  provider.setSpeakerNotesVisible(true)
  provider.searchWorker.drain(); TestQueue.main.drain()
  check(!provider.speakerNotesVisible && !provider.speakerNotesTransitionPending &&
    provider.presentationView?.finishes == 1 && surface(view.canvas) === first && view.contentOffset == offset,
    "invalid next geometry restores retention only after a verified native rollback")
  if case .actionFailed(let failure)? = provider.errors.first {
    check(provider.errors.count == 1 && failure.kind == .unsupportedPresentationFeature,
      "verified rollback reports the recoverable Notes action failure")
  } else {
    check(false, "verified rollback must report the Notes action failure")
  }
}
do {
  let error = NSError(domain: NFVLibreOfficeErrorDomain, code: NFVLibreOfficeErrorCode.renderFailed.rawValue)
  for reply in [NFVLibreOfficeDocument.ModeReply.info(info()), .info(info(1)), .failure(error)] {
    let provider = NotesProviderProbe(), view = provider.tiledView
    let first = surface(view.canvas)
    provider.document.queryFailure = error
    provider.document.modeReplies = [.info(info()), reply]
    provider.setSpeakerNotesVisible(true)
    provider.searchWorker.drain(); TestQueue.main.drain()
    check(provider.document.modeCalls == [.init(preview: false, part: 0), .init(preview: false, part: 0)] &&
      provider.errors.count == 1 && provider.presentationView?.finishes == 1,
      "thrown query exercises the actual rollback, provider error and request completion")
    switch reply {
    case .info(let restored) where restored.currentPart == 0:
      check(surface(view.canvas) === first && !provider.speakerNotesTransitionPending,
        "same raw slide verified on rollback may retain the surface at the provider boundary")
    default:
      let calls = provider.document.renderCalls.count
      first.draw(tileRect)
      check(view.canvas.subviews.isEmpty && view.isTransitioning && provider.document.renderCalls.count == calls,
        "wrong raw slide or thrown rollback revokes retention before late draws")
    }
  }
}
do {
  let provider = NotesProviderProbe(), view = provider.tiledView
  provider.setSpeakerNotesVisible(true)
  provider.searchWorker.runOne()
  provider.closed = true
  provider.documentOperations.cancelTiles()
  view.canvas.close()
  TestQueue.main.drain()
  check(!provider.speakerNotesVisible && provider.presentationView?.content == nil && view.canvas.subviews.isEmpty,
    "closed owner and cancelled generation reject a queued Notes commit")
}
// Exercise the actual viewer routing block, not an independently recreated
// predicate. The built-in route must bypass its default-true protocol overload;
// optional third-party providers retain that public protocol entry point.
do {
  let viewer = ProviderRouteProbe(), provider = NitroLibreOfficeRendererProvider()
  let producingLoad = viewer.loadGeneration.schedule()
  let task = viewer.route(provider, generation: producingLoad)
  check(task === provider.task && provider.protocolCalls == 0 && provider.producingLoadPredicates.count == 1,
    "the actual viewer call site selects the built-in producing-load overload")
  check(provider.producingLoadPredicates[0](), "the bound producing load begins live")
  viewer.loadGeneration.schedule()
  check(!provider.producingLoadPredicates[0](), "the actual call-site predicate rejects replacement of its producing load")
  _ = viewer.route(provider, generation: viewer.loadGeneration.current())
  check(provider.producingLoadPredicates[1]() && !provider.producingLoadPredicates[0](),
    "the replacement gets a live predicate without reviving its predecessor")
}
do {
  let provider = NitroLibreOfficeRendererProvider()
  weak var releasedViewer: ProviderRouteProbe?
  do {
    let viewer = ProviderRouteProbe()
    releasedViewer = viewer
    _ = viewer.route(provider, generation: viewer.loadGeneration.schedule())
  }
  check(releasedViewer == nil && !provider.producingLoadPredicates[0](),
    "the captured predicate neither retains nor revives a released viewer")
}
do {
  let viewer = ProviderRouteProbe(), optional = OptionalProviderProbe()
  let task = viewer.route(optional, generation: viewer.loadGeneration.schedule())
  check(task === optional.task && optional.calls == 1,
    "the actual viewer call site preserves the optional-provider protocol route")
}

for stale in [true, false] {
  let provider = NotesProviderProbe(), view = provider.tiledView
  // This case exercises preview fallback. The default .empty reply resolves
  // Notes without switching render mode and cannot satisfy nativePreview.
  provider.document.query = NFVLibreOfficePresentationQuery(status: .unknown, text: "")
  provider.setSpeakerNotesVisible(true)
  check(provider.searchWorker.jobs.count == 1 && provider.document.modeCalls.isEmpty,
    "the actual Notes operation is held before engine entry")
  let layoutBeforeDrain = view.layoutRequests
  let surfaceBeforeDrain = view.canvas.subviews.first
  if stale { provider.loadGeneration.schedule() }
  provider.searchWorker.drain()
  TestQueue.main.drain()
  check(!provider.closed, "the held operation does not rely on provider closure")
  if stale {
    check(provider.document.modeCalls.isEmpty && provider.document.queryCalls.isEmpty &&
      !provider.document.nativePreview, "invalidating the producing load prevents queued Notes engine mutations")
    check(view.layoutRequests == layoutBeforeDrain && view.offsetWrites.isEmpty &&
      view.canvas.subviews.first === surfaceBeforeDrain && !provider.speakerNotesVisible,
      "invalidated Notes work cannot publish viewport or chrome changes")
  } else {
    check(!provider.document.modeCalls.isEmpty && provider.document.nativePreview && provider.speakerNotesVisible,
      "the live Notes operation reaches the engine and publishes the selected mode")
  }
}

for stale in [true, false] {
  let provider = NotesProviderProbe(documentKind: .text), view = provider.tiledView
  try provider.goToPage(2)
  check(provider.searchWorker.jobs.count == 1, "the actual page request is queued on the provider worker")
  provider.searchWorker.runOne()
  check(provider.document.pageRectangleCalls == [1] && TestQueue.main.jobs.count == 1,
    "the worker reached the engine and the actual viewport commit is held on main")
  let before = view.contentOffset
  let layoutBeforeDrain = view.layoutRequests
  let surfaceBeforeDrain = view.canvas.subviews.first
  if stale { provider.loadGeneration.schedule() }
  TestQueue.main.drain()
  check(!provider.closed, "a still-open provider tests the interval before teardown")
  if stale {
    check(view.layoutRequests == layoutBeforeDrain && view.layoutPasses == 0 &&
      view.contentOffset == before && view.offsetWrites.isEmpty &&
      view.canvas.subviews.first === surfaceBeforeDrain,
      "invalidated main-queue commit cannot refresh, lay out or scroll the old viewport")
    check(provider.pages.isEmpty, "the stale commit leaves page history untouched")
  } else {
    check(view.layoutRequests > layoutBeforeDrain && view.layoutPasses == 1 &&
      view.offsetWrites == [CGPoint(x: 5, y: 10)] && provider.pages == [2],
      "the live commit refreshes and scrolls using the actual tiled-view path")
  }
}
for stale in [true, false] {
  let provider = NotesProviderProbe(), view = provider.tiledView
  provider.presentationMode = true
  if stale {
    provider.document.afterPartInfo = { [unowned provider] part in
      if part == 1 { provider.loadGeneration.schedule() }
    }
  }
  try provider.changeSlide(by: 1)
  let readsBefore = provider.document.infoReads
  let layoutsBefore = view.layoutRequests
  check(provider.searchWorker.jobs.count == 1, "slide navigation holds the real metadata worker operation")
  provider.searchWorker.runOne()
  check(provider.document.partInfoReads == [0, 1] && !provider.closed,
    "the last metadata read completes while the provider remains open")
  check(provider.document.infoReads == readsBefore + (stale ? 0 : 1),
    "only a live fallback may start a fresh document info read after metadata")
  check(TestQueue.main.jobs.count == (stale ? 0 : 1),
    "only a live fallback queues the existing viewport reconciliation")
  TestQueue.main.drain()
  check(provider.document.modeCalls.isEmpty && provider.slides == (stale ? [] : [1]),
    "the fallback never changes slide and only a live commit publishes the existing part")
  check(stale ? view.layoutRequests == layoutsBefore : view.layoutRequests > layoutsBefore,
    "stale fallback preserves the viewport and live fallback refreshes it")
}

let worksheetParts = [
  NitroLibreOfficePartDescriptor(enginePart: 0, name: "First", visible: true,
    rightToLeft: false, masterPageCount: 0, mode: 0),
  NitroLibreOfficePartDescriptor(enginePart: 4, name: "Last visible", visible: true,
    rightToLeft: false, masterPageCount: 0, mode: 0),
]
do {
  let provider = NotesProviderProbe(documentKind: .spreadsheet)
  let view = WorksheetViewProbe(tiledView: provider.tiledView, parts: worksheetParts)
  let collection = view.collectionView
  let last = IndexPath(item: 1, section: 0), layout = UICollectionViewLayout()
  let liveSize = view.collectionView(collection, layout: layout, sizeForItemAt: last)
  let liveCell = view.collectionView(collection, cellForItemAt: last) as? NitroLibreOfficeWorksheetTabCell
  var selections: [Int] = []
  view.onWorksheetSelected = { selections.append($0) }
  view.collectionView(collection, didSelectItemAt: last)
  check(view.collectionView(collection, numberOfItemsInSection: 0) == 2 && liveSize.width > 0 &&
    liveCell?.label.text == "Last visible" && selections == [4], "live collection publishes the main-owned worksheet model")

  provider.loadGeneration.schedule()
  let blank = view.collectionView(collection, cellForItemAt: last)
  view.collectionView(collection, didSelectItemAt: last)
  view.setSelectedPart(4)
  check(view.collectionView(collection, numberOfItemsInSection: 0) == 2 &&
    view.collectionView(collection, layout: layout, sizeForItemAt: last) == liveSize,
    "generation invalidation preserves collection cardinality and sizing until main teardown")
  check(blank.isHidden && blank.contentView.isHidden && blank.accessibilityElementsHidden &&
    blank.accessibilityLabel == nil && selections == [4] && collection.reloads.isEmpty &&
    collection.scrolls.isEmpty, "stale worksheet content, selection, reload and scroll are fenced")

  view.close()
  view.close()
  check(view.collectionView(collection, numberOfItemsInSection: 0) == 0 &&
    view.collectionView(collection, layout: layout, sizeForItemAt: last) == .zero &&
    collection.isHidden && view.menuUpdates == [false], "main teardown owns the cardinality change and still runs once")
}

for staleDuringReload in [true, false] {
  let provider = NotesProviderProbe(documentKind: .spreadsheet)
  let view = WorksheetViewProbe(tiledView: provider.tiledView, parts: worksheetParts)
  if staleDuringReload {
    view.collectionView.onReload = { provider.loadGeneration.schedule() }
  }
  view.setSelectedPart(4)
  let last = IndexPath(item: 1, section: 0)
  check(view.collectionView.reloads == [[IndexPath(item: 0, section: 0), last]],
    "the live selection reaches UIKit's reload boundary")
  check(view.collectionView.scrolls == (staleDuringReload ? [] : [last]),
    "selection rechecks ownership after reload before scrolling")
}

do {
  let provider = NotesProviderProbe(documentKind: .spreadsheet)
  let view = WorksheetViewProbe(tiledView: provider.tiledView, parts: worksheetParts)
  view.collectionView.onDequeue = { provider.loadGeneration.schedule() }
  let cell = view.collectionView(view.collectionView, cellForItemAt: IndexPath(item: 1, section: 0))
  check(cell.isHidden && cell.contentView.isHidden && cell.accessibilityElementsHidden &&
    cell.accessibilityLabel == nil && (cell as? NitroLibreOfficeWorksheetTabCell)?.label.text == nil,
    "cell dequeue rechecks ownership and clears a reused title before publishing stale content")
}
for staleDuringReload in [true, false] {
  let provider = NotesProviderProbe(documentKind: .spreadsheet)
  let view = WorksheetViewProbe(tiledView: provider.tiledView, parts: worksheetParts)
  if staleDuringReload {
    view.collectionView.onReload = { provider.loadGeneration.schedule() }
  }
  view.setParts(Array(worksheetParts.reversed()))
  check(view.collectionView.dataReloads == 1, "a live metadata replacement reaches the main reload boundary")
  check(view.modelNames == (staleDuringReload ? ["First", "Last visible"] : ["Last visible", "First"]) &&
    view.layoutRequests == (staleDuringReload ? 0 : 1),
    "metadata replacement rechecks ownership after reload before publishing the new model or layout")
}

// Worksheet-change cover: painted coverage of the live surface, and the
// provider's cover requests. The snapshot view itself is UIKit-only.
do {
  let whole = CGRect(x: 0, y: 0, width: 100, height: 100)
  let top = CGRect(x: 0, y: 0, width: 100, height: 50)
  check(NitroLibreOfficeTileCanvas.covers(whole, with: [top, CGRect(x: 0, y: 50, width: 100, height: 50)]),
    "abutting tiles cover the viewport")
  check(!NitroLibreOfficeTileCanvas.covers(whole, with: [top]), "a partial paint is not coverage")
  check(!NitroLibreOfficeTileCanvas.covers(whole, with: [top, CGRect(x: 0, y: 51, width: 100, height: 49)]),
    "a one-point unpainted row is not coverage")
  check(NitroLibreOfficeTileCanvas.covers(CGRect(x: 10, y: 10, width: 20, height: 20),
    with: [CGRect(x: -64, y: -64, width: 512, height: 512)]), "a tile larger than the viewport covers it")
}
do {
  let (canvas, _) = makeCanvas(), first = surface(canvas)
  var painted = 0
  canvas.onTilePainted = { painted += 1 }
  check(!canvas.hasPainted(tileRect), "a new surface has painted nothing")
  first.draw(CGRect(x: 0, y: 0, width: 100, height: 50)); TestQueue.main.drain()
  check(painted == 1 && !canvas.hasPainted(tileRect), "half of the viewport is not ready")
  first.draw(CGRect(x: 0, y: 50, width: 100, height: 50)); TestQueue.main.drain()
  check(painted == 2 && canvas.hasPainted(tileRect), "every visible tile painted is ready")
  canvas.update(part: 1, info: info(1))
  check(!canvas.hasPainted(tileRect), "a replaced surface forgets the previous part's tiles")
  first.draw(tileRect); TestQueue.main.drain()
  check(painted == 2 && !canvas.hasPainted(tileRect), "the retired surface never reports new-part paint")
  surface(canvas).draw(tileRect)
  canvas.suspendRendering(); TestQueue.main.drain()
  check(painted == 2 && !canvas.hasPainted(tileRect), "a tile completing across a suspension is not reported")
}
// CATiledLayer draws whole tile pixels, so a canvas that is not a whole number
// of them keeps an undrawn sliver along its far edges: a 16:9 slide 402 pt wide
// is 226.125 pt tall, and at 6 px/pt its tiles end at 226 pt (device log).
do {
  let slide = CGRect(x: 0, y: 0, width: 402, height: 226.125)
  check(NitroLibreOfficeTileCanvas.drawableExtent(of: slide, pixelScale: 6) == CGRect(x: 0, y: 0, width: 402, height: 226),
    "the drawable extent ends at the last whole tile pixel")
  check(NitroLibreOfficeTileCanvas.drawableExtent(of: tileRect, pixelScale: 6) == tileRect,
    "a whole-pixel canvas keeps its extent")
  check(NitroLibreOfficeTileCanvas.drawableExtent(of: slide, pixelScale: 0) == slide,
    "with no painted tile scale the extent is unchanged")
  let (canvas, _) = makeCanvas()
  canvas.bounds = slide
  canvas.subviews.forEach { $0.frame = slide }
  let savedScale = testContext.ctm.a
  testContext.ctm.a = 6
  surface(canvas).draw(CGRect(x: 0, y: 0, width: 402, height: 170.666667)); TestQueue.main.drain()
  check(!canvas.hasPainted(slide), "the top tile row alone does not cover the slide")
  surface(canvas).draw(CGRect(x: 0, y: 170.666667, width: 402, height: 55.2)); TestQueue.main.drain()
  check(!canvas.hasPainted(slide), "a row ending short of the last whole pixel is still unpainted")
  surface(canvas).draw(CGRect(x: 0, y: 170.666667, width: 402, height: 55.333333)); TestQueue.main.drain()
  check(canvas.hasPainted(slide), "tiles ending at the last whole tile pixel cover the slide")
  canvas.update(part: 1, info: info(1))
  check(!canvas.hasPainted(slide), "a replaced surface forgets the tiles and their scale")
  // Tiles at two densities (a zoom level change): the coarsest one decides the
  // extent. At 12 px/pt alone the slide would be drawable to 226.083 pt.
  testContext.ctm.a = 6
  surface(canvas).draw(CGRect(x: 0, y: 170.666667, width: 402, height: 55.333333)); TestQueue.main.drain()
  testContext.ctm.a = 12
  surface(canvas).draw(CGRect(x: 0, y: 0, width: 402, height: 170.666667)); TestQueue.main.drain()
  check(canvas.hasPainted(slide), "the coarsest painted density, not the latest, sets the drawable extent")
  testContext.ctm.a = savedScale
}
// The part-change cover is composed from copies of the accepted tiles, exactly
// as drawn, at the screen scale; nothing is read back from the render server,
// which can drop an idle tile's backing.
do {
  let (canvas, _) = makeCanvas(), first = surface(canvas)
  UIGraphicsImageRenderer.rendered = []
  first.draw(tileRect); TestQueue.main.drain()
  check(UIGraphicsImageRenderer.rendered.isEmpty && canvas.keptTiles(covering: tileRect) == nil,
    "with no kept-tile scale nothing is copied or kept")
  canvas.setKeptTileScale(3)
  canvas.updateSearchHighlights([0: [CGRect(x: 0, y: 0, width: 500, height: 500)]])
  let savedScale = testContext.ctm.a
  testContext.ctm.a = 6
  testContext.operations = []
  first.draw(tileRect)
  let copy = UIGraphicsImageRenderer.rendered.last
  check(copy?.bounds == tileRect && copy?.scale == 3 && copy?.opaque == false,
    "the copy is taken at the screen scale (below the tile's 6 px/pt), not opaque")
  check(copy?.operations == testContext.operations && testContext.operations.count == 3,
    "the copy holds exactly what the tile drew: white, the part image, the overlay")
  check(canvas.keptTiles(covering: tileRect) == nil, "a copy is kept only once main accepts the tile")
  TestQueue.main.drain()
  let kept = canvas.keptTiles(covering: tileRect)
  check(kept?.count == 1 && kept?.first?.rect == tileRect, "an accepted tile's copy covers the viewport")
  first.draw(tileRect); TestQueue.main.drain()
  check(canvas.keptTiles(covering: tileRect)?.count == 1, "a redraw replaces the tile's copy")
  let half = CGRect(x: 0, y: 0, width: 100, height: 50)
  check(canvas.keptTiles(covering: half)?.count == 1, "the copies drawing a smaller viewport are found")
  canvas.update(part: 1, info: info(1))
  check(canvas.keptTiles(covering: tileRect) == nil, "a replaced surface drops its copies")
  surface(canvas).draw(half); TestQueue.main.drain()
  check(canvas.keptTiles(covering: tileRect) == nil, "half the viewport kept is no cover")
  surface(canvas).draw(CGRect(x: 0, y: 50, width: 100, height: 50)); TestQueue.main.drain()
  check(canvas.keptTiles(covering: tileRect)?.count == 2, "abutting copies cover the viewport")
  let rejected = surface(canvas)
  rejected.draw(half)
  canvas.suspendRendering(); TestQueue.main.drain()
  check(canvas.keptTiles(covering: tileRect) == nil, "a suspended or replaced surface offers no copies")
  canvas.update(part: 0, info: info())
  surface(canvas).draw(tileRect); TestQueue.main.drain()
  canvas.setKeptTileScale(0)
  check(canvas.keptTiles(covering: tileRect) == nil, "a zero scale drops the copies and keeps no more")
  surface(canvas).draw(tileRect); TestQueue.main.drain()
  check(canvas.keptTiles(covering: tileRect) == nil, "with a zero scale no copy is kept")
  testContext.ctm.a = savedScale
}
// Copies past the byte budget (8 MB minimum) are dropped oldest first.
do {
  let (canvas, _) = makeCanvas()
  let wide = CGRect(x: 0, y: 0, width: 2000, height: 2200)
  canvas.bounds = wide
  canvas.subviews.forEach { $0.frame = wide }
  canvas.setKeptTileScale(1)
  let top = CGRect(x: 0, y: 0, width: 2000, height: 1100), bottom = CGRect(x: 0, y: 1100, width: 2000, height: 1100)
  surface(canvas).draw(top); TestQueue.main.drain()
  surface(canvas).draw(bottom); TestQueue.main.drain()
  check(canvas.keptTiles(covering: wide) == nil && canvas.keptTiles(covering: bottom)?.count == 1,
    "past the budget the oldest copy is dropped, so the viewport gets no cover")
}
// Past the budget, copies outside the viewport go first, so the visible part
// keeps its cover even when it was drawn before the rest.
do {
  let (canvas, _) = makeCanvas()
  let wide = CGRect(x: 0, y: 0, width: 2000, height: 2200)
  canvas.bounds = wide
  canvas.subviews.forEach { $0.frame = wide }
  let top = CGRect(x: 0, y: 0, width: 2000, height: 1100), bottom = CGRect(x: 0, y: 1100, width: 2000, height: 1100)
  canvas.setKeptTileScale(1, viewport: top)
  surface(canvas).draw(top); TestQueue.main.drain()
  surface(canvas).draw(bottom); TestQueue.main.drain()
  check(canvas.keptTiles(covering: top)?.count == 1 && canvas.keptTiles(covering: bottom) == nil,
    "the copy outside the viewport is dropped before the older visible one")
}
// Acceptances can arrive out of draw order; the newest draw of a rect wins.
do {
  let (canvas, _) = makeCanvas(), first = surface(canvas)
  canvas.setKeptTileScale(1)
  UIGraphicsImageRenderer.rendered = []
  first.draw(tileRect)
  first.draw(tileRect)
  TestQueue.main.jobs.reverse()
  TestQueue.main.drain()
  check(canvas.keptTiles(covering: tileRect)?.map(\.image.part) == [-2],
    "a copy accepted late never replaces the newer draw's copy")
}
do {
  let provider = NotesProviderProbe(documentKind: .spreadsheet), view = provider.tiledView
  try provider.changePart(1)
  check(view.transitionCoverRequests == [true], "a requested worksheet change asks to keep the painted viewport")
  provider.searchWorker.drain(); TestQueue.main.drain()
  check(view.currentPart == 1 && view.transitionCoverRequests == [true] && view.transitionCoverEnds == 0,
    "a verified commit leaves cover removal to the new part's visible paint")
  provider.document.info.widthTwips = 0
  try provider.changePart(0)
  provider.searchWorker.drain(); TestQueue.main.drain()
  check(view.transitionCoverRequests == [true, true, false],
    "invalid native geometry suspends without offering the previous part")
  provider.reportNavigationFailure(NSError(domain: NFVLibreOfficeErrorDomain, code: 10),
    generation: provider.navigationGeneration)
  TestQueue.main.drain()
  check(view.transitionCoverEnds == 1, "an unverified navigation failure drops the transition cover")
}

// The canvas reports every drop of its displayed surface, and whether a live
// replacement can paint. The tiled view clears its painted (readiness) state
// from this signal, so a dropped display is never labelled rendered.
do {
  let (canvas, _) = makeCanvas(), first = surface(canvas)
  var drops: [Bool] = []
  canvas.onSurfaceReplaced = { drops.append($0) }
  canvas.suspendRendering(retainingDisplay: true)
  check(drops.isEmpty && surface(canvas) === first, "a retained pause keeps the displayed surface and reports no drop")
  check(canvas.resumeRenderingIfUnchanged(part: 0, info: info()), "the retained display resumes unchanged")
  canvas.suspendRendering()
  check(drops == [false] && canvas.subviews.isEmpty, "a non-retained pause drops the surface with nothing live")
  canvas.update(part: 1, info: info(1))
  check(drops == [false, true], "a part update installs a live replacement surface")
  canvas.purge()
  check(drops == [false, true, true], "a purge drops painted tiles for a live replacement")
  canvas.close()
  check(drops == [false, true, true, false], "close drops the surface with nothing live")
}
for (code, terminal) in [(NFVLibreOfficeErrorCode.renderFailed.rawValue, true),
                         (NFVLibreOfficeErrorCode.tileLimitExceeded.rawValue, false)] {
  let (canvas, document) = makeCanvas(), first = surface(canvas)
  var drops: [Bool] = []
  canvas.onSurfaceReplaced = { drops.append($0) }
  document.failureCode = code
  first.draw(tileRect); TestQueue.main.drain()
  canvas.suspendRendering()
  canvas.update(part: 1, info: info(1))
  check(drops == [false, !terminal], terminal
    ? "a terminal paint failure never gets a live surface back, so its failure label stands"
    : "a recoverable tile-budget failure is re-established by the next part update")
}
// Every covered worksheet request that will not commit ends its cover at once.
do {
  let provider = NotesProviderProbe(documentKind: .spreadsheet), view = provider.tiledView
  provider.document.selectPartReply = 0
  try provider.changePart(1)
  provider.searchWorker.drain(); TestQueue.main.drain()
  check(view.transitionCoverRequests == [true] && view.transitionCoverEnds == 1 &&
    view.currentPart == 0 && view.isTransitioning,
    "a part-mismatched worker reply ends the transition cover at once and commits nothing")
  if case .renderingFailed? = provider.errors.last {
    check(provider.errors.count == 1, "the mismatch reports exactly one rendering failure")
  } else {
    check(false, "the mismatch must report a rendering failure")
  }
}
do {
  let provider = NotesProviderProbe(documentKind: .spreadsheet), view = provider.tiledView
  provider.document.selectPartFailure = NSError(domain: NFVLibreOfficeErrorDomain,
    code: NFVLibreOfficeErrorCode.renderFailed.rawValue)
  try provider.changePart(1)
  provider.searchWorker.drain(); TestQueue.main.drain()
  check(view.transitionCoverRequests == [true] && view.transitionCoverEnds == 1 &&
    view.currentPart == 0 && provider.errors.count == 1,
    "a thrown worker selection ends the transition cover through the production failure path")
}
do {
  let provider = NotesProviderProbe(documentKind: .spreadsheet), view = provider.tiledView
  try provider.changePart(1)
  try provider.changePart(0)
  provider.searchWorker.drain(); TestQueue.main.drain()
  check(view.transitionCoverRequests == [true, true] && view.transitionCoverEnds == 0 &&
    view.currentPart == 0 && provider.errors.isEmpty,
    "a superseded request hands its cover to the newer request, whose commit owns removal")
}
// A slide change takes the same cover. A same-slide Notes request retains the
// display, asks for none and ends any cover an earlier request still holds.
do {
  let provider = NotesProviderProbe(documentKind: .presentation), view = provider.tiledView
  provider.document.query = NFVLibreOfficePresentationQuery(status: .empty, text: "")
  try provider.changePart(1)
  check(view.transitionCoverRequests == [true], "a requested slide change asks to keep the painted viewport")
  provider.searchWorker.drain(); TestQueue.main.drain()
  check(view.currentPart == 1 && view.transitionCoverEnds == 0 && provider.errors.isEmpty,
    "the slide commit leaves cover removal to the new slide's visible paint")
  provider.setSpeakerNotesVisible(true)
  check(view.transitionCoverRequests == [true, false] && view.transitionCoverEnds == 1,
    "a same-slide Notes request over the retained display asks for no cover and ends any held one")
  provider.searchWorker.drain(); TestQueue.main.drain()
  check(provider.speakerNotesVisible && provider.errors.isEmpty, "the Notes request still commits")
}
do {
  let provider = NotesProviderProbe(documentKind: .presentation), view = provider.tiledView
  provider.document.query = NFVLibreOfficePresentationQuery(status: .empty, text: "")
  try provider.changePart(0)
  provider.setSpeakerNotesVisible(true)
  check(view.transitionCoverRequests == [true, true] && view.transitionCoverEnds == 0,
    "a same-slide Notes request while a slide request is pending keeps that request's cover")
  provider.searchWorker.drain(); TestQueue.main.drain()
}
// A standing rendering failure keeps its label across part requests.
do {
  let provider = NotesProviderProbe(documentKind: .spreadsheet), view = provider.tiledView
  view.renderingFailed = true
  view.accessibilityLabel = "Document viewport rendering failed"
  view.accessibilityHint = nil
  try provider.changePart(1)
  check(view.accessibilityLabel == "Document viewport rendering failed" && view.isTransitioning,
    "a part request never overwrites a standing rendering failure label")
  view.renderingFailed = false
  view.accessibilityLabel = "Rendered document viewport"
  view.accessibilityHint = "Rendered document viewport"
  view.suspendRendering()
  check(view.accessibilityLabel == "Document viewport" && view.accessibilityHint == nil,
    "an ordinary suspension still withdraws readiness")
}

// The tile surface is not opaque, so a region with no tile shows what lies
// beneath it (the zoom placeholder, else the white canvas). Each accepted tile
// is filled white before its image, so painted tiles stay opaque; a rejected
// draw paints nothing at all.
func isFill(_ operation: Context.Operation, _ color: String) -> Bool {
  if case .fill(let selected, _) = operation { return selected == color }
  return false
}
func resetPaint() { testContext.operations = []; testContext.fills = 0; testContext.strokes = 0 }
do {
  let (canvas, _) = makeCanvas(), first = surface(canvas)
  check(!first.isOpaque && first.backgroundColor == .clear,
    "the production tile surface is not opaque and has a clear background")
  check(canvas.isOpaque && canvas.backgroundColor == .white, "the canvas beneath the surface stays opaque white")
  resetPaint()
  first.draw(tileRect); TestQueue.main.drain()
  check(testContext.operations == [.fill("white", tileRect), .image(0)],
    "an accepted draw fills its whole tile white immediately before the image")
  canvas.updateSearchHighlights([0: [CGRect(x: 0, y: 0, width: 500, height: 500)]])
  resetPaint()
  first.draw(tileRect); TestQueue.main.drain()
  check(testContext.operations.count == 3 && testContext.operations[0] == .fill("white", tileRect) &&
    testContext.operations[1] == .image(0) && isFill(testContext.operations[2], "systemYellow"),
    "overlays are drawn after the white fill and the image, never beneath them")
}
do {
  let (canvas, document) = makeCanvas(), first = surface(canvas)
  document.onRender = { canvas.update(part: 1, info: info(1)) }
  resetPaint()
  first.draw(tileRect)
  check(document.renderCalls == [0] && UIImage.draws.isEmpty && testContext.fills == 0 &&
    testContext.operations.isEmpty, "a draw rejected after the engine call (part change) fills nothing")
}
do {
  let (canvas, document) = makeCanvas(), first = surface(canvas)
  document.onRender = { canvas.suspendRendering(retainingDisplay: true) }
  resetPaint()
  first.draw(tileRect)
  check(document.renderCalls == [0] && testContext.fills == 0 && testContext.operations.isEmpty,
    "a draw rejected after the engine call (retained pause) fills nothing")
}
do {
  let (canvas, _) = makeCanvas(), old = surface(canvas)
  canvas.update(part: 1, info: info(1))
  resetPaint()
  old.draw(tileRect); TestQueue.main.drain()
  check(testContext.fills == 0 && testContext.operations.isEmpty, "a retired surface's draw fills nothing")
  canvas.close()
  resetPaint()
  old.draw(tileRect); TestQueue.main.drain()
  check(testContext.fills == 0 && testContext.operations.isEmpty, "a closed canvas's draw fills nothing")
}
do {
  let (canvas, document) = makeCanvas(), first = surface(canvas)
  document.failureCode = NFVLibreOfficeErrorCode.tileLimitExceeded.rawValue
  resetPaint()
  first.draw(tileRect); TestQueue.main.drain()
  check(document.renderCalls == [0] && testContext.fills == 0 && testContext.operations.isEmpty,
    "a failed engine call fills nothing")
}
// Overlay changes drop the zoom placeholder, so it never shows a previous overlay.
do {
  let view = RetainedTiledProbe(document: NFVLibreOfficeDocument(),
    coordinator: NitroLibreOfficeDocumentOperationCoordinator())
  view.setSearchHighlights([0: [tileRect]])
  check(view.zoomPlaceholderRemovals == 1, "a search highlight change drops the zoom placeholder")
  view.setCellSelection(tileRect)
  check(view.zoomPlaceholderRemovals == 2, "a cell selection change drops the zoom placeholder")
}

let result: [String: Any] = ["assertions": assertions, "failures": failures,
  "scope": "Production provider, load and operation ownership, tiled-view transitions, canvas, surface and layer. The host controls geometry, engine replies and scheduling."]
let data = try! JSONSerialization.data(withJSONObject: result, options: [.sortedKeys])
print(String(decoding: data, as: UTF8.self))
exit(failures.isEmpty ? 0 : 1)
