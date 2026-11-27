runCommonControls()
do {
  let (canvas, document, _) = makeCanvas(2)
  canvas.suspendRendering()
  canvas.draw(tileRect)
  check(document.renderCalls.isEmpty, "transition blocks new tile requests")
  canvas.update(part: 2, info: partInfo(2))
  canvas.draw(tileRect)
  check(document.renderCalls == [2], "abort/reconcile resumes only fresh generation")
  document.onRender = { canvas.purge() }
  UIImage.draws = []
  canvas.draw(tileRect)
  check(UIImage.draws.isEmpty, "purge invalidates in-flight drawing")
}
do {
  let (canvas, document, _) = makeCanvas()
  document.renderFails = true
  var notifications = 0
  canvas.onFirstTileRendered = { notifications += 1 }
  canvas.draw(tileRect)
  TestQueue.main.drain()
  check(UIImage.draws.isEmpty && notifications == 0, "failed engine call cannot publish pixels/readiness")
}
do {
  let probe = ThumbnailProbe(), cell = Cell()
  probe.operationCoordinator.beforeTile = { probe.suspendThumbnails() }
  probe.requestThumbnail(part: 1, cell: cell, displayScale: 1)
  probe.renderQueue.drain()
  check(probe.document.renderCalls.isEmpty, "thumbnail rechecks after coordinator wait")
  probe.resumeThumbnails()
  probe.requestThumbnail(part: 1, cell: cell, displayScale: 1)
  probe.renderQueue.drain()
  probe.close()
  TestQueue.main.drain()
  check(cell.imageView.image == nil, "closed thumbnail cannot publish to reused UI")
  check(probe.cache.object(forKey: 1) == nil, "close empties thumbnail cache")
}
do {
  let probe = ProviderProbe()
  var oldCompleted = 0, newCompleted = 0
  try! probe.changePart(1) { oldCompleted += 1 }
  check(probe.tiledView.suspended, "navigation request suspends immediately")
  probe.worker.runOne()
  check(probe.document.info.currentPart == 1 && probe.tiledView.currentPart == 0, "worker result can wait for main")
  try! probe.changePart(0) { newCompleted += 1 }
  TestQueue.main.drain()
  check(probe.tiledView.commits.isEmpty && oldCompleted == 0, "superseded worker-main callback rejected")
  probe.worker.drain(); TestQueue.main.drain()
  check(probe.tiledView.currentPart == 0 && probe.document.info.currentPart == 0, "A-B-A commits newest native/UI part")
  check(newCompleted == 1 && oldCompleted == 0, "only newest completion delivered")
  check(probe.partEvents == [0] && !probe.tiledView.suspended, "one current event and resume")
}
do {
  let probe = ProviderProbe()
  try! probe.changePart(1)
  probe.worker.runOne()
  try! probe.changePart(3)
  probe.document.selectFails = true
  probe.worker.drain(); TestQueue.main.drain()
  check(probe.tiledView.currentPart == 1, "failed latest request reconciles actual native part, not stale UI")
  check(!probe.tiledView.suspended && probe.events.errors == 1, "failed navigation resumes coherent state and reports failure")
}
do {
  let probe = ProviderProbe()
  probe.document.selectFails = true
  try! probe.changePart(1)
  probe.worker.drain(); TestQueue.main.drain()
  check(probe.tiledView.currentPart == 0 && probe.tiledView.refreshes == 1, "failed no-op preserves viewport")
}
do {
  let probe = ProviderProbe()
  probe.documentKind = .presentation; probe.document.info.kind = .presentation
  probe.setSpeakerNotesVisible(true)
  probe.worker.runOne()
  try! probe.changePart(2)
  TestQueue.main.drain()
  check(probe.tiledView.commits.isEmpty, "stale notes callback cannot overwrite newer navigation")
  probe.worker.drain(); TestQueue.main.drain()
  check(probe.document.notes && probe.speakerNotesVisible && probe.presentationView!.notes,
        "superseding navigation retains requested notes mode")
  check(probe.tiledView.currentPart == 2 && !probe.presentationView!.suspended,
        "notes and slide selection commit one current generation")
}
do {
  let probe = ProviderProbe()
  probe.documentKind = .presentation; probe.document.info.kind = .presentation
  probe.document.modeFailures = 1
  probe.setSpeakerNotesVisible(true)
  probe.worker.drain(); TestQueue.main.drain()
  check(!probe.document.notes && !probe.speakerNotesVisible, "failed notes restores previous mode")
  check(!probe.tiledView.suspended && probe.events.errors == 1, "successful rollback resumes with explicit error")
}
do {
  let probe = ProviderProbe()
  probe.documentKind = .presentation; probe.document.info.kind = .presentation
  probe.document.modeFailures = 2
  probe.setSpeakerNotesVisible(true)
  probe.worker.drain(); TestQueue.main.drain()
  check(probe.events.terminalErrors == 1, "failed rollback emits terminal rendering failure, not nonfatal action failure")
}
do {
  let probe = ProviderProbe()
  try! probe.changePart(1)
  probe.worker.runOne()
  probe.closed = true
  probe.documentOperations.cancelTiles()
  TestQueue.main.drain()
  check(probe.tiledView.commits.isEmpty && probe.partEvents.isEmpty, "cancel/close rejects pending navigation callback")
  let token = probe.documentOperations.beginPartTransition()
  check(!probe.documentOperations.isCurrentPartTransition(token), "closed coordinator cannot revive transitions")
}
do {
  let probe = ProviderProbe()
  var invalid = partInfo(2); invalid.widthTwips = 0
  let token = probe.beginPartTransition()
  check(!probe.commitPartTransition(invalid, generation: token), "invalid native result rejected at owning boundary")
  check(probe.tiledView.suspended && probe.events.errors == 1, "invalid geometry cannot resume rendering")
}
finishControls()
