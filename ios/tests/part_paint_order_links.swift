// Production link/navigation/geometry method bodies, controlled document and
// queue seams. These assertions do not execute UIKit, COKit or a real deck.
func linkProbe() -> ProviderProbe {
  let probe = ProviderProbe()
  probe.documentKind = .presentation
  probe.document.info.kind = .presentation
  return probe
}

for notes in [false, true] {
  let probe = linkProbe()
  probe.tiledView.currentPart = 2
  probe.tiledView.info.currentPart = 2
  probe.speakerNotesVisible = notes
  probe.speakerNotesTarget = notes
  probe.allowExternalLinks = true
  probe.document.linkUrisByPart[7] = "https://example.invalid/wrong-slide-only"
  probe.activateLink(atXTwips: 500, yTwips: 500)
  // A same-size slide-8 thumbnail completes just before the queued pointer.
  probe.document.info.currentPart = 7
  probe.document.notes = !notes
  probe.worker.drain()
  TestQueue.main.drain()
  check(probe.document.activatedParts == [2], "pointer targets displayed slide3, not last-painted slide8")
  check(probe.document.activatedNotes == [notes], "pointer establishes original Notes/slide mode")
  check(probe.events.links.isEmpty && probe.partEvents.isEmpty,
        "wrong-slide hyperlink cannot leak an event or change the selected slide")
  check(probe.tiledView.commits.isEmpty && probe.tiledView.refreshes == 0,
        "equal-size wrong native part does not cause a blank/repaint")
}

for reenter in [false, true] {
  let probe = linkProbe()
  probe.activatePresentationMode()
  probe.document.linkPart = 3
  probe.document.linkUri = "https://example.invalid/queued-show-link"
  probe.allowExternalLinks = true
  probe.activateLink(atXTwips: 20, yTwips: 30)
  try probe.exitPresentationMode()
  if reenter { probe.activatePresentationMode() }
  probe.worker.drain()
  TestQueue.main.drain()
  check(probe.document.linkCalls == 0, "Exit before worker cancels native pointer, including mode ABA")
  check(probe.document.info.currentPart == 0, "cancelled queued show tap cannot move hidden native part")
  check(probe.events.links.isEmpty && probe.partEvents.isEmpty,
        "cancelled queued show tap emits no link or slide result")
}

do {
  let probe = linkProbe()
  probe.activatePresentationMode()
  let notesTransition = probe.documentOperations.beginPartTransition()
  try probe.exitPresentationMode()
  check(probe.documentOperations.isCurrentPartTransition(notesTransition),
        "link-only mode cancellation does not retire unrelated Notes transition")
}

do {
  let probe = linkProbe()
  probe.activatePresentationMode()
  probe.document.linkPart = 3
  probe.document.linkUri = "https://example.invalid/late-show-event"
  probe.allowExternalLinks = true
  probe.activateLink(atXTwips: 20, yTwips: 30)
  probe.worker.drain()
  try probe.exitPresentationMode()
  TestQueue.main.drain()
  check(probe.tiledView.commits.isEmpty && probe.events.links.isEmpty,
        "late show-mode pointer result cannot navigate after exit")
  check(!probe.presentationMode, "late pointer cannot re-enter show mode")
}

do {
  let probe = linkProbe()
  probe.activateLink(atXTwips: 20, yTwips: 30)
  check(!probe.tiledView.suspended, "ordinary hit test retains displayed tiles before worker")
  check(probe.presentationView?.suspended == false, "ordinary hit test retains thumbnails")
  probe.worker.drain()
  check(!probe.tiledView.suspended, "ordinary hit test retains displayed tiles before result")
  TestQueue.main.drain()
  check(probe.document.linkCalls == 1, "one engine pointer action per recognized tap")
  check(probe.tiledView.refreshes == 0 && probe.tiledView.commits.isEmpty,
        "unchanged native part/geometry does not refresh or clear tiles")
  check(probe.partEvents.isEmpty, "inert tap does not publish a duplicate part event")
}

for allowed in [false, true] {
  let probe = linkProbe()
  probe.allowExternalLinks = allowed
  probe.document.linkUri = "https://example.invalid/host-event-only"
  probe.activateLink(atXTwips: 20, yTwips: 30)
  probe.worker.drain()
  TestQueue.main.drain()
  check(probe.events.links.count == (allowed ? 1 : 0), "link policy receives at most one event")
  check(probe.tiledView.refreshes == 0 && probe.tiledView.commits.isEmpty,
        "external/blocked URI alone does not repaint the unchanged slide")
  check(probe.partEvents.isEmpty, "external/blocked URI alone does not change selected slide")
}

do {
  let probe = linkProbe()
  probe.document.linkPart = 3
  probe.activateLink(atXTwips: 20, yTwips: 30)
  probe.worker.drain()
  check(probe.tiledView.commits.isEmpty, "internal link keeps old content until native result is applied")
  TestQueue.main.drain()
  check(probe.tiledView.commits == [3], "internal link with no external URI selects its actual part once")
  check(probe.partEvents == [3], "one part event for actual internal link")
  check(probe.events.links.isEmpty, "internal move is not inferred from a URI")
}

do {
  let probe = linkProbe()
  probe.document.linkFails = true
  probe.activateLink(atXTwips: 20, yTwips: 30)
  probe.worker.drain()
  TestQueue.main.drain()
  check(probe.tiledView.commits.isEmpty && probe.tiledView.refreshes == 0,
        "uncertain pointer failure never clears an otherwise unchanged slide")
  check(probe.partEvents.isEmpty && probe.events.links.isEmpty,
        "pointer failure/empty URL is not an inferred advance or link")
}

do {
  let probe = linkProbe()
  probe.activateLink(atXTwips: 20, yTwips: 30)
  let newer = probe.beginPartTransition()
  probe.document.info.currentPart = 2
  _ = probe.commitPartTransition(probe.document.info, generation: newer)
  probe.worker.drain()
  TestQueue.main.drain()
  check(probe.document.linkCalls == 0, "newer navigation retires a queued pointer operation")
  check(probe.tiledView.commits == [2] && probe.partEvents == [2],
        "newer navigation is the only committed part")
}

do {
  let probe = linkProbe()
  probe.document.linkPart = 3
  probe.document.linkUri = "https://example.invalid/stale-host-event"
  probe.allowExternalLinks = true
  probe.activateLink(atXTwips: 20, yTwips: 30)
  probe.worker.drain()
  probe.closed = true
  probe.documentOperations.cancelTiles()
  TestQueue.main.drain()
  check(probe.tiledView.commits.isEmpty && probe.events.links.isEmpty,
        "late result cannot affect the closed session")
}

print("LINK_RETAINED_DISPLAY assertions=\(assertions) failures=\(failures.count)")
for failure in failures { print("FAIL: \(failure)") }
if !failures.isEmpty { exit(1) }
