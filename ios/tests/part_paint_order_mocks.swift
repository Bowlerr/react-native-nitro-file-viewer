import Foundation
import CoreGraphics

// Host-only UI/engine/scheduling seams. These do not execute UIKit or COKit.
final class TestQueue {
  static let main = TestQueue()
  var jobs: [() -> Void] = []
  func async(_ job: @escaping () -> Void) { jobs.append(job) }
  func runOne() { if !jobs.isEmpty { jobs.removeFirst()() } }
  func drain() { while !jobs.isEmpty { runOne() } }
}
final class ControlledOperationCoordinator {
  var beforeTile: (() -> Void)?
  var cancelled = false
  func performTile<T>(_ body: () throws -> T) rethrows -> T? {
    let hook = beforeTile; beforeTile = nil; hook?()
    return cancelled ? nil : try body()
  }
}
final class InstrumentedLock {
  private let base = NSLock()
  var onUnlock: (() -> Void)?
  func lock() { base.lock() }
  func unlock() {
    base.unlock()
    let hook = onUnlock; onUnlock = nil; hook?()
  }
}
class CATiledLayer {
  var tileSize = CGSize.zero
  var levelsOfDetail = 0, levelsOfDetailBias = 0
  var contents: Any?
  var invalidations = 0
  func setNeedsDisplay() { invalidations += 1 }
}
class UIView {
  class var layerClass: AnyClass { CATiledLayer.self }
  var layer = CATiledLayer()
  var bounds = CGRect.zero
  var isOpaque = false
  var backgroundColor: UIColor?
  enum ContentMode { case redraw }
  var contentMode = ContentMode.redraw
  init(frame: CGRect) { bounds = frame }
  required init?(coder: NSCoder) { fatalError("unused") }
  func draw(_ rect: CGRect) {}
  func removeFromSuperview() {}
}
final class Context {
  struct Transform { var a: CGFloat = 1 }
  var ctm = Transform()
  var fills = 0, strokes = 0
  func fill(_ rect: CGRect) { fills += 1 }
  func setStrokeColor(_ color: Int) {}
  func setLineWidth(_ value: CGFloat) {}
  func stroke(_ rect: CGRect) { strokes += 1 }
}
let testContext = Context()
func UIGraphicsGetCurrentContext() -> Context? { testContext }
struct UIColor {
  static let white = UIColor(), systemBlue = UIColor(), systemYellow = UIColor()
  var cgColor: Int { 0 }
  func withAlphaComponent(_ value: CGFloat) -> UIColor { self }
  func setFill() {}
}
final class UIImage: NSObject {
  let part: Int
  static var draws: [Int] = []
  init(part: Int) { self.part = part }
  func draw(in rect: CGRect) { Self.draws.append(part) }
}
enum NFVLibreOfficeDocumentKind { case text, spreadsheet, presentation }
struct NFVLibreOfficeDocumentInfo {
  var kind: NFVLibreOfficeDocumentKind = .spreadsheet
  var partCount = 4
  var currentPart = 0
  var widthTwips: Int64 = 1000
  var heightTwips: Int64 = 1000
}
final class NFVLibreOfficeDocument {
  var info = NFVLibreOfficeDocumentInfo()
  var renderCalls: [Int] = []
  var onRender: (() -> Void)?
  var renderFails = false
  var selectFails = false
  var silentlyRetainsPart = false
  var modeFailures = 0
  var modeFailuresAfterMutation = 0
  var notes = false
  var modeCalls: [Bool] = []
  var linkUri = ""
  var linkPart: Int?
  var linkFails = false
  var linkCalls = 0
  var linkUrisByPart: [Int: String] = [:]
  var activatedParts: [Int] = []
  var activatedNotes: [Bool] = []
  func activateLink(atXTwips: Int, yTwips: Int) throws -> String {
    linkCalls += 1
    activatedParts.append(info.currentPart)
    activatedNotes.append(notes)
    let uri = linkUrisByPart[info.currentPart] ?? linkUri
    if linkFails { throw NSError(domain: "controlled-link", code: 1) }
    if let linkPart { info.currentPart = linkPart }
    return uri
  }
  func renderPart(_ part: Int, pixelWidth: Int, pixelHeight: Int,
                  xTwips: Int, yTwips: Int, widthTwips: Int, heightTwips: Int) throws -> UIImage {
    renderCalls.append(part)
    let hook = onRender; onRender = nil; hook?()
    if renderFails { throw NSError(domain: "controlled-paint", code: 1) }
    return UIImage(part: part)
  }
  func selectPart(_ part: Int) throws -> NFVLibreOfficeDocumentInfo {
    if selectFails { throw NSError(domain: "controlled-select", code: 1) }
    if !silentlyRetainsPart { info.currentPart = part }
    return info
  }
  func setSpeakerNotesVisible(_ visible: Bool, retainingPart part: Int) throws -> NFVLibreOfficeDocumentInfo {
    modeCalls.append(visible)
    if modeFailures > 0 { modeFailures -= 1; throw NSError(domain: "controlled-mode", code: 1) }
    notes = visible
    if modeFailuresAfterMutation > 0 {
      modeFailuresAfterMutation -= 1
      info.currentPart = 3
      throw NSError(domain: "controlled-partial-mode", code: 1)
    }
    return try selectPart(part)
  }
  func clearSearch() throws {}
}
final class Cell {
  var representedPart = 0
  final class ImageView { var image: UIImage? }
  let imageView = ImageView()
  final class NumberLabel { var text: String? }
  let numberLabel = NumberLabel()
}
final class Collection {
  var dataSource: AnyObject?, delegate: AnyObject?
  var reloads = 0
  var visibleCells: [AnyObject] = []
  func reloadData() { reloads += 1 }
}
final class FakeTiledView {
  var currentPart = 0
  var suspended = false
  var isTransitioning: Bool { suspended }
  var info = NFVLibreOfficeDocumentInfo()
  var commits: [Int] = []
  var refreshes = 0
  var accessibilityLabel: String? = "Document viewport"
  var accessibilityHint: String?
  /* PRODUCTION_FIRST_TILE_CALLBACK */
  func suspendRendering() { suspended = true }
  func setPart(_ part: Int, info: NFVLibreOfficeDocumentInfo) {
    currentPart = part; self.info = info; suspended = false; commits.append(part)
  }
  func refresh(info: NFVLibreOfficeDocumentInfo) {
    currentPart = info.currentPart; self.info = info; suspended = false; refreshes += 1
  }
  /* PRODUCTION_HAS_DISPLAYED_GEOMETRY */
  func setCellSelection(_ rect: CGRect?) {}
  func setSearchHighlights(_ value: [Int: [CGRect]]) {}
  func close() { suspended = true }
}
final class FakePresentation {
  var notes = false, suspended = false, finished = 0
  var presentation = false
  var selected = 0
  func setSelectedPart(_ part: Int) { selected = part }
  func setSpeakerNotesVisible(_ visible: Bool) { notes = visible }
  func setPresentationMode(_ visible: Bool) { presentation = visible }
  func suspendThumbnails() { suspended = true }
  func resumeThumbnails() { suspended = false }
  func finishSpeakerNotesRequest() { finished += 1 }
}
final class FakeSpreadsheet { var selected = 0; func setSelectedPart(_ part: Int) { selected = part } }
struct NitroImperativeActionFailure: Error {
  enum Kind { case unsupportedPresentationFeature, controlledAction }
  enum Action { case goToSlide, goToWorksheet, enterPresentationMode, exitPresentationMode }
  let kind: Kind
  let message: String
  static func defaultFailure(for action: Action) -> Self {
    Self(kind: .controlledAction, message: "controlled action failure")
  }
  static func unsupportedFailure(for action: Action) -> Self {
    Self(kind: .controlledAction, message: "controlled unsupported action")
  }
}
enum NitroRendererError: Error {
  case passwordRequired, passwordRejected, cancelled
  case unsupportedEncryption(String), unsupportedEncryptedDocument(String), corruptedDocument(String)
  case securityLimitExceeded(String), cellLimitExceeded(String), slideLimitExceeded(String), parsingTimedOut(String)
  case renderingFailed(String)
  case actionFailed(NitroImperativeActionFailure)
}
final class FakeEvents {
  var errors = 0
  var terminalErrors = 0
  var links: [String] = []
  func onLinkPress(_ uri: String) { links.append(uri) }
  var forwarding: ((NitroRendererError) -> Void)?
  func onError(_ error: NitroRendererError) {
    errors += 1
    if case .renderingFailed = error { terminalErrors += 1 }
    forwarding?(error)
  }
  func onSearchResult(_ query: String, _ current: Int, _ count: Int) {}
}
final class FakeLatest { func clearPending() {} }
protocol NitroRendererSession: AnyObject { func close() }
final class CloseSpy: NitroRendererSession { var closes = 0; func close() { closes += 1 } }
enum ViewerErrorCode {
  case renderingFailed, unsupportedEncryptionAlgorithm, encryptedDocumentUnsupported, corruptedDocument
  case securityLimitExceeded, cellLimitExceeded, slideLimitExceeded, parsingTimeout, cancelled
}
final class FakeContainer { var message: String?; func showMessage(_ text: String) { message = text } }
var assertions = 0
var failures: [String] = []
func check(_ value: @autoclosure () -> Bool, _ message: String) {
  assertions += 1
  if !value() { failures.append(message) }
}
func resetDraw() {
  UIImage.draws = []; testContext.fills = 0; testContext.strokes = 0
  TestQueue.main.jobs = []
}
