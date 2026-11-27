import XCTest
@testable import NitroFileViewer

/// Authored, unrun. Uses the actual co-located production classifier, mapper and
/// delivery sink. Requires an iOS test target linked to the current module;
/// neither draft helper text nor copied production implementations are compiled.
final class LibreOfficePaintFailureDeliveryTests: XCTestCase {
  func testFinalFailureOwnerRejectsSameGenerationDifferentProvider() {
    let generations = ViewerLoadGeneration()
    let generation = generations.schedule()
    let old = NSObject(), replacement = NSObject()
    var active: AnyObject? = old
    var sessionId = "old"
    var teardowns = 0
    let queued = {
      if generations.isCurrent(generation) &&
          viewerFailureMatchesRenderer(old, current: active,
            sessionId: "old", activeSessionId: sessionId) { teardowns += 1 }
    }
    active = replacement
    sessionId = "replacement"
    queued()
    XCTAssertEqual(teardowns, 0)
    XCTAssertTrue(generations.isCurrent(generation))
    XCTAssertFalse(viewerFailureMatchesRenderer(old, current: replacement,
      sessionId: "same", activeSessionId: "same"))
    XCTAssertTrue(viewerFailureMatchesRenderer(nil, current: nil,
      sessionId: "ordinary-load", activeSessionId: nil))
    XCTAssertTrue(viewerFailureMatchesRenderer(replacement, current: replacement,
      sessionId: "replacement", activeSessionId: "replacement"))
  }

  private let domain = "com.margelo.nitro.fileviewer.libreoffice"

  private func failure(_ code: Int, domain: String? = nil) -> NitroLibreOfficePaintFailure {
    NitroLibreOfficePaintFailure(
      error: NSError(domain: domain ?? self.domain, code: code,
        userInfo: [NSLocalizedDescriptionKey: "private-uri-password-must-not-escape"]),
      rendererDomain: self.domain
    )
  }

  func testActualNativeClassificationAndContentFreeMapping() {
    XCTAssertEqual(failure(9), .tileBudget)
    XCTAssertEqual(failure(15), .cellLimit)
    XCTAssertEqual(failure(12), .securityLimit)
    XCTAssertEqual(failure(10), .renderer)
    XCTAssertEqual(failure(9, domain: "unrelated"), .renderer)
    guard case .cellLimitExceeded(let limitMessage) = failure(15).rendererError,
          case .renderingFailed(let genericMessage) = failure(10).rendererError else {
      return XCTFail("The real public error mapping must retain typed outcomes.")
    }
    XCTAssertFalse(limitMessage.contains("private-uri"))
    XCTAssertFalse(genericMessage.contains("private-uri"))
  }

  func testCurrentRequiredBudgetRefusalIsReported() {
    let sink = NitroLibreOfficePaintFailureDelivery()
    var seen: [NitroLibreOfficePaintFailure] = []
    let event = NitroLibreOfficePaintFailureEvent(
      failure: failure(9), required: true, isCurrentRequest: { true }
    )
    XCTAssertTrue(sink.apply(event, sessionCurrent: true) { seen.append($0) })
    XCTAssertEqual(seen, [.tileBudget])
  }

  func testBudgetUsesDeliveryTimeRequestNotCatchTime() {
    let sink = NitroLibreOfficePaintFailureDelivery()
    var current = true
    let event = NitroLibreOfficePaintFailureEvent(
      failure: failure(9), required: true, isCurrentRequest: { current }
    )
    let queued = { sink.apply(event, sessionCurrent: true) { _ in XCTFail("obsolete budget") } }
    current = false // pan/zoom happened after catch but before delivery
    XCTAssertFalse(queued())
    let quota = NitroLibreOfficePaintFailureEvent(
      failure: failure(15), required: false, isCurrentRequest: { false }
    )
    XCTAssertTrue(sink.apply(quota, sessionCurrent: true) { XCTAssertEqual($0, .cellLimit) })
  }

  func testOptionalThumbnailBudgetDoesNotConsumeTerminalSink() {
    let sink = NitroLibreOfficePaintFailureDelivery()
    let budget = NitroLibreOfficePaintFailureEvent(
      failure: failure(9), required: false, isCurrentRequest: { true }
    )
    XCTAssertFalse(sink.apply(budget, sessionCurrent: true) { _ in XCTFail("optional budget") })
    let fatal = NitroLibreOfficePaintFailureEvent(
      failure: failure(10), required: false, isCurrentRequest: { false }
    )
    XCTAssertTrue(sink.apply(fatal, sessionCurrent: true) { XCTAssertEqual($0, .renderer) })
  }

  func testThumbnailPurgeDoesNotDropStickyQuotaAndRacingMainDeduplicates() {
    let sink = NitroLibreOfficePaintFailureDelivery()
    var count = 0
    let thumbnail = NitroLibreOfficePaintFailureEvent(
      failure: failure(15), required: false, isCurrentRequest: { false }
    )
    let main = NitroLibreOfficePaintFailureEvent(
      failure: failure(15), required: true, isCurrentRequest: { false }
    )
    XCTAssertTrue(sink.apply(thumbnail, sessionCurrent: true) { _ in count += 1 })
    XCTAssertFalse(sink.apply(main, sessionCurrent: true) { _ in count += 1 })
    XCTAssertEqual(count, 1)
  }

  func testQueuedOldSessionCannotConsumeOrTearDownReplacement() {
    let oldSink = NitroLibreOfficePaintFailureDelivery()
    let newSink = NitroLibreOfficePaintFailureDelivery()
    var oldOwned = true
    let event = NitroLibreOfficePaintFailureEvent(
      failure: failure(10), required: true, isCurrentRequest: { true }
    )
    let queued = { oldSink.apply(event, sessionCurrent: oldOwned) { _ in XCTFail("old owner") } }
    oldOwned = false // close/replacement before queued callback is applied
    XCTAssertFalse(queued())
    XCTAssertTrue(newSink.apply(event, sessionCurrent: true) { XCTAssertEqual($0, .renderer) })
  }

  func testStaleUnknownRendererFailureIsNeverHarmlessThumbnailCancellation() {
    let sink = NitroLibreOfficePaintFailureDelivery()
    let event = NitroLibreOfficePaintFailureEvent(
      failure: failure(10), required: false, isCurrentRequest: { false }
    )
    XCTAssertTrue(sink.apply(event, sessionCurrent: true) { XCTAssertEqual($0, .renderer) })
  }
}
