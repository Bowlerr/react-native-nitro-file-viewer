func makeCanvas(_ part: Int = 0) -> (NitroLibreOfficeTileCanvas, NFVLibreOfficeDocument, ControlledOperationCoordinator) {
  resetDraw()
  let document = NFVLibreOfficeDocument()
  document.info.currentPart = part
  let coordinator = ControlledOperationCoordinator()
  let canvas = NitroLibreOfficeTileCanvas(document: document, info: document.info,
    maxCacheBytes: 4000000, operationCoordinator: coordinator)
  canvas.bounds = CGRect(x: 0, y: 0, width: 100, height: 100)
  return (canvas, document, coordinator)
}
let tileRect = CGRect(x: 0, y: 0, width: 100, height: 100)
func partInfo(_ part: Int) -> NFVLibreOfficeDocumentInfo {
  var info = NFVLibreOfficeDocumentInfo(); info.currentPart = part; return info
}
func runCommonControls() {
  do {
    let (canvas, document, _) = makeCanvas(2)
    canvas.draw(tileRect)
    check(document.renderCalls == [2], "initial nonzero part reaches renderer")
    check(UIImage.draws == [2], "initial nonzero part reaches drawing")
  }
  do {
    let (canvas, document, coordinator) = makeCanvas()
    coordinator.beforeTile = { canvas.update(part: 1, info: partInfo(1)) }
    canvas.draw(tileRect)
    check(document.renderCalls.isEmpty, "old tile rejected after coordinator wait")
    check(UIImage.draws.isEmpty, "old tile not drawn after wait")
  }
  do {
    let (canvas, document, _) = makeCanvas()
    document.onRender = { canvas.update(part: 1, info: partInfo(1)) }
    canvas.draw(tileRect)
    check(document.renderCalls == [0], "in-flight engine call may finish")
    check(UIImage.draws.isEmpty, "old pixels rejected after native return")
    check(testContext.fills == 0 && testContext.strokes == 0, "no old overlays after native return")
  }
  do {
    let (canvas, _, _) = makeCanvas()
    var notifications = 0
    canvas.onFirstTileRendered = { notifications += 1 }
    canvas.draw(tileRect)
    canvas.update(part: 1, info: partInfo(1))
    TestQueue.main.drain()
    check(notifications == 0, "queued old readiness rejected after main commit")
    canvas.draw(tileRect)
    TestQueue.main.drain()
    check(notifications == 1, "current readiness delivered once")
  }
  do {
    let (canvas, document, _) = makeCanvas()
    document.onRender = {
      canvas.update(part: 1, info: partInfo(1))
      canvas.update(part: 0, info: partInfo(0))
    }
    canvas.draw(tileRect)
    check(UIImage.draws.isEmpty, "A-B-A rejects same-index old epoch")
  }
  do {
    let (canvas, document, _) = makeCanvas()
    canvas.updateCellSelection(CGRect(x: 0, y: 0, width: 100, height: 100))
    document.onRender = { canvas.updateCellSelection(nil) }
    canvas.draw(tileRect)
    check(UIImage.draws.isEmpty && testContext.strokes == 0, "stale selection snapshot rejected")
  }
  do {
    let (canvas, _, _) = makeCanvas()
    var notifications = 0
    canvas.onFirstTileRendered = { notifications += 1 }
    canvas.draw(tileRect)
    canvas.close()
    TestQueue.main.drain()
    check(notifications == 0, "queued readiness rejected after close")
    canvas.draw(tileRect)
    check(UIImage.draws.count == 1, "closed canvas does not paint again")
  }
  do {
    let probe = ThumbnailProbe(), cell = Cell()
    probe.document.onRender = {
      probe.stateLock.onUnlock = { probe.purgeThumbnails() }
    }
    probe.requestThumbnail(part: 1, cell: cell, displayScale: 1)
    probe.renderQueue.runOne()
    check(probe.cache.object(forKey: 1) == nil, "purge cannot be followed by stale cache reinsertion")
  }
  do {
    let probe = ThumbnailProbe(), cell = Cell()
    probe.document.onRender = {
      probe.purgeThumbnails()
      probe.requestThumbnail(part: 1, cell: cell, displayScale: 1)
    }
    probe.requestThumbnail(part: 1, cell: cell, displayScale: 1)
    probe.renderQueue.runOne()
    check(probe.pending.contains(1), "old cleanup cannot remove a new generation's pending request")
    check(probe.cache.object(forKey: 1) == nil, "purged in-flight thumbnail not cached")
    probe.renderQueue.drain()
    check(probe.cache.object(forKey: 1) != nil, "replacement generation can populate cache")
  }
}
func finishControls() {
  let result: [String: Any] = [
    "assertions": assertions, "failures": failures.count, "messages": failures,
    "seam": "Actual source methods; controlled UI/engine/queues, no UIKit/COKit runtime proof"
  ]
  let data = try! JSONSerialization.data(withJSONObject: result, options: [.sortedKeys])
  print(String(decoding: data, as: UTF8.self))
  exit(failures.isEmpty ? 0 : 1)
}
