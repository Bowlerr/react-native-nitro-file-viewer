do {
  resetDraw()
  let probe = ProviderProbe(), consumer = ConsumerProbe(), session = CloseSpy()
  probe.documentKind = .presentation; probe.document.info.kind = .presentation
  consumer.providerSession = session
  probe.events.forwarding = { error in
    consumer.handleProviderRuntimeError(error, providerSession: session, sessionId: "scope", generation: 1)
  }
  probe.document.modeFailures = 2
  probe.setSpeakerNotesVisible(true)
  probe.worker.drain(); TestQueue.main.drain()
  check(probe.events.terminalErrors == 1, "double mode failure selects terminal renderer error")
  check(session.closes == 1 && consumer.providerSession == nil, "real consumer error route closes and clears renderer")
  check(consumer.terminalEvents == 1 && consumer.actionEvents == 0, "terminal failure is not forwarded as nonfatal action")
  check(consumer.container.message != nil, "consumer shows an error instead of leaving an open blank viewer")
  let next = CloseSpy()
  consumer.ordinaryOpen(next)
  check(consumer.providerSession === next && next.closes == 0 && consumer.container.message == nil,
        "subsequent ordinary Open can own a fresh renderer")
  consumer.handleProviderRuntimeError(.renderingFailed("late"), providerSession: session,
                                      sessionId: "scope", generation: 1)
  TestQueue.main.drain()
  check(consumer.providerSession === next && next.closes == 0, "late old-generation terminal callback cannot close new Open")
}
do {
  resetDraw()
  let probe = ProviderProbe(), consumer = ConsumerProbe(), session = CloseSpy()
  probe.documentKind = .presentation; probe.document.info.kind = .presentation
  consumer.providerSession = session
  probe.events.forwarding = { error in
    consumer.handleProviderRuntimeError(error, providerSession: session, sessionId: "scope", generation: 1)
  }
  probe.document.modeFailures = 1
  probe.setSpeakerNotesVisible(true)
  probe.worker.drain(); TestQueue.main.drain()
  check(probe.events.terminalErrors == 0 && consumer.actionEvents == 1, "verified rollback preserves ordinary action-failure recovery")
  check(session.closes == 0 && consumer.providerSession === session, "recoverable action keeps renderer open")
  check(!probe.tiledView.suspended && !probe.document.notes, "positively restored previous mode resumes the viewport")
}
do {
  resetDraw()
  let probe = ProviderProbe(), consumer = ConsumerProbe(), session = CloseSpy()
  consumer.providerSession = session
  probe.events.forwarding = { error in
    consumer.handleProviderRuntimeError(error, providerSession: session, sessionId: "scope", generation: 1)
  }
  probe.document.silentlyRetainsPart = true
  var completed = false
  try! probe.changePart(2) { completed = true }
  probe.worker.drain(); TestQueue.main.drain()
  check(!completed && probe.tiledView.currentPart == 0, "nonnil old-part receipt cannot complete requested navigation")
  check(probe.tiledView.refreshes == 1 && !probe.tiledView.suspended, "verified actual part resumes without resetting viewport")
  check(consumer.actionEvents == 1 && consumer.terminalEvents == 0, "unselected requested part reports ordinary action failure")
  check(consumer.providerSession === session && session.closes == 0, "failed hidden-sheet route leaves previous verified viewer available")
}
finishControls()
