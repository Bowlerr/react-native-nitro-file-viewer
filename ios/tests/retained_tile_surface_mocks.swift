import Foundation
import CoreGraphics
typealias CFTimeInterval = Double

// Host-only counters and scheduling. No Core Animation compositor or engine.
final class TestQueue {
  static let main = TestQueue()
  var jobs: [() -> Void] = []
  func async(_ job: @escaping () -> Void) { jobs.append(job) }
  func runOne() { jobs.removeFirst()() }
  func drain() { while !jobs.isEmpty { runOne() } }
}
class CALayer {
  required init() {}
  static var contentsWrites = 0
  var contents: Any? { didSet { CALayer.contentsWrites += 1 } }
  var invalidations: [CGRect] = []
  func setNeedsDisplay() { invalidations.append(.infinite) }
  func setNeedsDisplay(_ rect: CGRect) { invalidations.append(rect) }
  class func fadeDuration() -> CFTimeInterval { 0.25 }
}
class CATiledLayer: CALayer {
  var tileSize = CGSize.zero
  var levelsOfDetail = 0, levelsOfDetailBias = 0
}
class UIView {
  class var layerClass: AnyClass { CALayer.self }
  lazy var layer: CALayer = (type(of: self).layerClass as! CALayer.Type).init()
  var bounds: CGRect
  var frame: CGRect { didSet { bounds = CGRect(origin: .zero, size: frame.size) } }
  var subviews: [UIView] = []
  weak var superview: UIView?
  var isOpaque = false
  var backgroundColor: UIColor?
  enum ContentMode { case redraw }
  var contentMode = ContentMode.redraw
  struct AutoresizingMask: OptionSet {
    let rawValue: Int
    static let flexibleWidth = Self(rawValue: 1)
    static let flexibleHeight = Self(rawValue: 2)
  }
  var autoresizingMask: AutoresizingMask = []
  init(frame: CGRect) { self.frame = frame; bounds = CGRect(origin: .zero, size: frame.size) }
  required init?(coder: NSCoder) { fatalError("unused") }
  func draw(_ rect: CGRect) {}
  func addSubview(_ view: UIView) { view.superview = self; subviews.append(view) }
  func removeFromSuperview() {
    superview?.subviews.removeAll { $0 === self }
    superview = nil
  }
  func setNeedsDisplay(_ rect: CGRect) { layer.setNeedsDisplay(rect) }
}
struct UIColor: Equatable {
  static let white = Self(name: "white"), systemBlue = Self(name: "systemBlue")
  static let systemYellow = Self(name: "systemYellow"), clear = Self(name: "clear")
  /// The colour the last setFill() selected; the context records it per fill.
  static var currentFill: String?
  var name = ""
  var cgColor: Int { 0 }
  func withAlphaComponent(_ alpha: CGFloat) -> Self { self }
  func setFill() { Self.currentFill = name }
}
final class Context {
  struct Transform { var a: CGFloat = 1 }
  /// Ordered paint operations, so fill colour and order can be checked.
  enum Operation: Equatable { case fill(String?, CGRect), image(Int) }
  var ctm = Transform()
  var fills = 0, strokes = 0
  var operations: [Operation] = []
  func fill(_ rect: CGRect) {
    fills += 1
    operations.append(.fill(UIColor.currentFill, rect))
  }
  func setStrokeColor(_ color: Int) {}
  func setLineWidth(_ width: CGFloat) {}
  func stroke(_ rect: CGRect) { strokes += 1 }
}
let testContext = Context()
/// UIKit's current context: the tile's, or an offscreen renderer's while it runs.
var currentTestContext: Context? = testContext
func UIGraphicsGetCurrentContext() -> Context? { currentTestContext }
final class UIImage {
  let part: Int
  var size = CGSize(width: 1, height: 1)
  var scale: CGFloat = 1
  static var draws: [Int] = []
  init(part: Int) { self.part = part }
  func draw(in rect: CGRect) {
    Self.draws.append(part)
    currentTestContext?.operations.append(.image(part))
  }
}
/// Offscreen rendering boundary: runs the actions with its own context as the
/// current one and records what they drew there.
final class UIGraphicsImageRendererFormat {
  enum Range { case standard }
  var scale: CGFloat = 1
  var opaque = false
  var preferredRange = Range.standard
}
final class UIGraphicsImageRenderer {
  static var rendered: [(bounds: CGRect, scale: CGFloat, opaque: Bool, operations: [Context.Operation])] = []
  let bounds: CGRect, format: UIGraphicsImageRendererFormat
  init(bounds: CGRect, format: UIGraphicsImageRendererFormat) { self.bounds = bounds; self.format = format }
  func image(actions: (Context) -> Void) -> UIImage {
    let offscreen = Context(), previous = currentTestContext
    currentTestContext = offscreen
    actions(offscreen)
    currentTestContext = previous
    Self.rendered.append((bounds, format.scale, format.opaque, offscreen.operations))
    let image = UIImage(part: -Self.rendered.count) // tells the copies apart
    image.size = bounds.size
    image.scale = format.scale
    return image
  }
}
enum NFVLibreOfficeDocumentKind: Equatable { case text, spreadsheet, presentation }
struct NFVLibreOfficeDocumentInfo {
  var kind: NFVLibreOfficeDocumentKind = .presentation
  var partCount = 2
  var currentPart = 0
  var widthTwips: Int64 = 1000
  var heightTwips: Int64 = 1000
}
let NFVLibreOfficeErrorDomain = "controlled-renderer"
// These raw values come from the pinned Objective-C adapter declaration.
enum NFVLibreOfficeErrorCode: Int {
  case passwordRequired = 4, passwordRejected = 5, unsupportedEncryption = 6, loadFailed = 7
  case tileLimitExceeded = 9, renderFailed = 10, preflightCorrupted = 11, preflightSecurityLimit = 12
  case preflightTimeout = 13, preflightCellLimit = 14, decryptedCellLimit = 15
  case encryptedDocumentUnsupported = 16
}
enum NFVLibreOfficePresentationStatus: Equatable { case unknown, authored, empty }
struct NFVLibreOfficePresentationQuery {
  let status: NFVLibreOfficePresentationStatus
  let text: String
}
enum UIAccessibility {
  static let isReduceMotionEnabled = true
}
final class NFVLibreOfficeDocument {
  struct PageRectangle { let cgRectValue: CGRect }
  enum ModeReply { case info(NFVLibreOfficeDocumentInfo), failure(NSError) }
  struct ModeCall: Equatable { let preview: Bool; let part: Int }
  struct QueryCall: Equatable { let part: Int; let currentPart: Int; let notesMode: Bool }
  struct PartInfo {
    let isVisible: Bool
    let isRightToLeft = false
    let masterPageCount = 0
    let mode = 0
  }
  private var storedInfo = NFVLibreOfficeDocumentInfo()
  private(set) var infoReads = 0
  var info: NFVLibreOfficeDocumentInfo {
    get {
      infoReads += 1
      return storedInfo
    }
    set { storedInfo = newValue }
  }
  var partInfoReads: [Int] = []
  var afterPartInfo: ((Int) -> Void)?
  var nativePreview = false
  var modeCalls: [ModeCall] = []
  var queryCalls: [QueryCall] = []
  var modeReplies: [ModeReply] = []
  var query = NFVLibreOfficePresentationQuery(status: .empty, text: "")
  var queryFailure: NSError?
  var renderCalls: [Int] = []
  var pageRectangleCalls: [Int] = []
  var onRender: (() -> Void)?
  var failureCode: Int?
  func partName(_ part: Int) throws -> String { "Part \(part + 1)" }
  func partInfo(_ part: Int) throws -> PartInfo {
    partInfoReads.append(part)
    let result = PartInfo(isVisible: part == 0)
    afterPartInfo?(part)
    return result
  }
  func pageRectangle(_ page: Int) throws -> PageRectangle {
    pageRectangleCalls.append(page)
    return PageRectangle(cgRectValue: CGRect(x: 40, y: 80, width: 400, height: 600))
  }
  /// Controlled worker replies: a thrown native failure, or a different part.
  var selectPartFailure: NSError?
  var selectPartReply: Int?
  func selectPart(_ part: Int) throws -> NFVLibreOfficeDocumentInfo {
    if let selectPartFailure { throw selectPartFailure }
    info.currentPart = selectPartReply ?? part
    return info
  }
  func setSpeakerNotesVisible(_ visible: Bool, retainingPart part: Int) throws -> NFVLibreOfficeDocumentInfo {
    modeCalls.append(ModeCall(preview: visible, part: part))
    nativePreview = visible
    info.currentPart = part
    if let reply = modeReplies.first {
      modeReplies.removeFirst()
      switch reply {
      case .info(let result): info = result
      case .failure(let error): throw error
      }
    }
    return info
  }
  func presentationNotes(_ part: Int, currentPart: Int, notesMode: Bool) throws -> NFVLibreOfficePresentationQuery {
    queryCalls.append(QueryCall(part: part, currentPart: currentPart, notesMode: notesMode))
    if let queryFailure { throw queryFailure }
    return query
  }
  func clearSearch() throws {}
  func renderPart(_ part: Int, pixelWidth: Int, pixelHeight: Int,
    xTwips: Int, yTwips: Int, widthTwips: Int, heightTwips: Int) throws -> UIImage {
    renderCalls.append(part)
    let hook = onRender; onRender = nil; hook?()
    if let failureCode { throw NSError(domain: NFVLibreOfficeErrorDomain, code: failureCode) }
    return UIImage(part: part)
  }
}

// Frame and UIKit properties for selected production tiled-view methods.
// Retention is decided by those methods and the actual canvas and layer.
final class RetainedTiledProbe {
  let canvas: NitroLibreOfficeTileCanvas
  private let operationCoordinator: NitroLibreOfficeDocumentOperationCoordinator
  var info: NFVLibreOfficeDocumentInfo
  var currentPart: Int
  let supportsCellTaps = false
  var isTransitioning = false
  var accessibilityLabel: String? = "Rendered document viewport"
  var accessibilityHint: String? = "Rendered document viewport"
  var zoomScale: CGFloat = 1.25
  var contentOffset = CGPoint(x: 12, y: 18)
  var onZoomChange: (() -> Void)?
  var searchHighlights: [Int: [CGRect]] = [:]
  var layoutRequests = 0
  var layoutPasses = 0
  var offsetWrites: [CGPoint] = []
  let bounds = CGRect(x: 0, y: 0, width: 100, height: 100)
  let contentSize = CGSize(width: 400, height: 800)
  init(document: NFVLibreOfficeDocument, coordinator: NitroLibreOfficeDocumentOperationCoordinator) {
    operationCoordinator = coordinator
    info = document.info
    currentPart = document.info.currentPart
    canvas = NitroLibreOfficeTileCanvas(document: document, info: document.info,
      maxCacheBytes: 4000000, operationCoordinator: coordinator)
    canvas.bounds = CGRect(x: 0, y: 0, width: 100, height: 100)
    canvas.subviews.forEach { $0.frame = canvas.bounds }
  }
  func setNeedsLayout() { layoutRequests += 1 }
  func layoutIfNeeded() { layoutPasses += 1 }
  func setContentOffset(_ point: CGPoint, animated _: Bool) {
    offsetWrites.append(point)
    contentOffset = point
  }
  // The snapshot cover itself is UIKit-only; record what production requests.
  var transitionCoverRequests: [Bool] = []
  var transitionCoverEnds = 0
  // Production tiled-view state read by the extracted suspendRendering.
  var renderingFailed = false
  func prepareTransitionCover(keepingViewport: Bool) { transitionCoverRequests.append(keepingViewport) }
  func endTransitionCover() { transitionCoverEnds += 1 }
  // The zoom placeholder is UIKit-only (tests/ios_zoom_placeholder_control.mjs);
  // record the drops the extracted overlay methods request.
  var zoomPlaceholderRemovals = 0
  func removeZoomPlaceholder() { zoomPlaceholderRemovals += 1 }
  /* PRODUCTION_TILED_TRANSITIONS */
}

final class NotesChromeObservation {
  var visible = false
  var pending = false
  var content: NFVLibreOfficePresentationQuery?
  var selectedPart = 0
  var thumbnailsSuspended = false
  var finishes = 0
  func setSpeakerNotesVisible(_ value: Bool) { visible = value }
  func setResolvedSpeakerNotes(_ value: NFVLibreOfficePresentationQuery?, pending: Bool = false) {
    content = value
    self.pending = pending
  }
  func setSelectedPart(_ part: Int) { selectedPart = part }
  func suspendThumbnails() { thumbnailsSuspended = true }
  func resumeThumbnails() { thumbnailsSuspended = false }
  func finishSpeakerNotesRequest() { finishes += 1 }
}
final class IdleSearchBarrier {
  func clearPending() {}
  func advanceBarrier() -> Int? { nil }
}
// Only the API seam is doubled. The route and its producing-load predicate
// below come verbatim from the real viewer call site.
struct NitroRendererRequest {}
enum NitroRendererProgressStage { case parsing }
protocol NitroRendererTask: AnyObject {}
protocol NitroRendererSession: AnyObject {}
protocol NitroDocumentRendererProvider: AnyObject {
  func prepare(request: NitroRendererRequest,
    progress: @escaping (NitroRendererProgressStage, Double) -> Void,
    completion: @escaping (Result<any NitroRendererSession, NitroRendererError>) -> Void
  ) -> any NitroRendererTask
}
final class ProviderTaskProbe: NitroRendererTask {}
final class NitroLibreOfficeRendererProvider: NitroDocumentRendererProvider {
  let task = ProviderTaskProbe()
  var protocolCalls = 0
  var producingLoadPredicates: [() -> Bool] = []
  func prepare(request: NitroRendererRequest,
    progress: @escaping (NitroRendererProgressStage, Double) -> Void,
    completion: @escaping (Result<any NitroRendererSession, NitroRendererError>) -> Void
  ) -> any NitroRendererTask {
    protocolCalls += 1
    return task
  }
  func prepare(request: NitroRendererRequest, isCurrent: @escaping () -> Bool,
    progress: @escaping (NitroRendererProgressStage, Double) -> Void,
    completion: @escaping (Result<any NitroRendererSession, NitroRendererError>) -> Void
  ) -> any NitroRendererTask {
    producingLoadPredicates.append(isCurrent)
    return task
  }
  /* PRODUCTION_PROVIDER_ERROR_MAP */
}
final class OptionalProviderProbe: NitroDocumentRendererProvider {
  let task = ProviderTaskProbe()
  var calls = 0
  func prepare(request: NitroRendererRequest,
    progress: @escaping (NitroRendererProgressStage, Double) -> Void,
    completion: @escaping (Result<any NitroRendererSession, NitroRendererError>) -> Void
  ) -> any NitroRendererTask {
    calls += 1
    return task
  }
}
final class ProviderRouteProbe {
  let loadGeneration = ViewerLoadGeneration()
  /* PRODUCTION_VIEWER_IS_CURRENT */
  func route(_ provider: any NitroDocumentRendererProvider, generation: Int) -> any NitroRendererTask {
    let request = NitroRendererRequest()
    let progress: (NitroRendererProgressStage, Double) -> Void = { _, _ in }
    let completion: (Result<any NitroRendererSession, NitroRendererError>) -> Void = { _ in }
    /* PRODUCTION_VIEWER_PREPARE_ROUTE */
    return task
  }
}
final class NotesProviderProbe {
  let loadGeneration: ViewerLoadGeneration
  let document: NFVLibreOfficeDocument
  let documentOperations: NitroLibreOfficeDocumentOperationCoordinator
  let tiledView: RetainedTiledProbe
  let searchWorker = TestQueue()
  let latestSearch = IdleSearchBarrier()
  var presentationView: NotesChromeObservation? = NotesChromeObservation()
  var spreadsheetView: NotesChromeObservation?
  var closed = false
  let documentKind: NFVLibreOfficeDocumentKind
  let partCount = 2
  let pageCount = 2
  var navigationGeneration = 0, selectionGeneration = 0, searchGeneration = 0, speakerNotesGeneration = 0
  var presentationMode = false
  private var partMetadataCache: NitroLibreOfficePartMetadataCache
  var speakerNotesTransitionPending = false, speakerNotesVisible = false, speakerNotesTarget = false, speakerNotesPreview = false
  var speakerNotesContent: NFVLibreOfficePresentationQuery?
  var presentationPartIntent: Int?
  var worksheetNames: [Int: String] = [:]
  var searchHits: [Int] = []
  var searchIndex = -1, searchQuery = ""
  var errors: [NitroRendererError] = []
  var slides: [Int] = []
  var pages: [Int] = []
  lazy var events = NitroRendererSessionEvents(onPageChange: { [unowned self] page, _ in
    self.pages.append(page)
  }, onSlideChange: { [unowned self] slide, _ in
    self.slides.append(slide)
  }, onError: { [unowned self] error in
    self.errors.append(error)
  })
  init(documentKind: NFVLibreOfficeDocumentKind = .presentation) {
    let generation = ViewerLoadGeneration()
    let producingLoad = generation.schedule()
    precondition(generation.isCurrent(producingLoad))
    loadGeneration = generation
    self.documentKind = documentKind
    partMetadataCache = NitroLibreOfficePartMetadataCache(partCount: 2, isWorksheet: documentKind == .spreadsheet)

    let document = NFVLibreOfficeDocument()
    document.info.kind = documentKind
    let coordinator = NitroLibreOfficeDocumentOperationCoordinator(isCurrent: {
      generation.isCurrent(producingLoad)
    })
    self.document = document
    documentOperations = coordinator
    tiledView = RetainedTiledProbe(document: document, coordinator: coordinator)
  }
  func scheduleLatestSearchDrain(_ ticket: Int) { preconditionFailure("Fixture has no pending search") }
  /* PRODUCTION_NOTES_TRANSITIONS */
}
// UIKit-only boundaries used by the exact worksheet data-source and action methods.
extension IndexPath {
  init(item: Int, section: Int) { self.init(indexes: [section, item]) }
  var item: Int { self[1] }
}

struct WorksheetFont {
  let lineHeight: CGFloat = 16
}
extension NSAttributedString.Key {
  static let font = NSAttributedString.Key("HostWorksheetFont")
}
extension NSString {
  func size(withAttributes _: [NSAttributedString.Key: Any]?) -> CGSize {
    CGSize(width: CGFloat(length) * 7, height: 16)
  }
}
enum NitroLibreOfficeWorksheetTabLayout {
  typealias Fonts = (normal: WorksheetFont, selected: WorksheetFont)
  struct Frames {
    enum Mode { case hidden, tabs }
  }
  /* PRODUCTION_WORKSHEET_TAB_SIZE */
}

final class WorksheetControl {
  var isHidden = false
  var accessibilityElementsHidden = false
  var accessibilityValue: String?
  var menu: AnyObject?
}
class UICollectionViewCell {
  let contentView = WorksheetControl()
  var isHidden = false
  var isAccessibilityElement = false
  var accessibilityElementsHidden = false
  var accessibilityLabel: String?
  var accessibilityValue: String?
  var accessibilityHint: String?
}
final class WorksheetTabLabel { var text: String? }
final class NitroLibreOfficeWorksheetTabCell: UICollectionViewCell {
  static let reuseIdentifier = "NitroLibreOfficeWorksheetTabCell"
  let label = WorksheetTabLabel()
  func update(name: String, position _: Int, count _: Int, selected _: Bool,
              fonts _: NitroLibreOfficeWorksheetTabLayout.Fonts) {
    label.text = name
  }
}
final class UICollectionViewLayout {}
final class UICollectionView {
  enum ScrollPosition { case centeredHorizontally }
  var isHidden = false
  var accessibilityElementsHidden = false
  let bounds = CGRect(x: 0, y: 0, width: 320, height: 60)
  let adjustedContentInset: (left: CGFloat, right: CGFloat) = (8, 8)
  var reloads: [[IndexPath]] = []
  var scrolls: [IndexPath] = []
  var reuseIdentifiers: [String] = []
  weak var dataSource: AnyObject?
  weak var delegate: AnyObject?
  var onReload: (() -> Void)?
  var onDequeue: (() -> Void)?
  var dataReloads = 0
  func dequeueReusableCell(withReuseIdentifier name: String, for _: IndexPath) -> UICollectionViewCell {
    reuseIdentifiers.append(name)
    let cell = name == NitroLibreOfficeWorksheetTabCell.reuseIdentifier
      ? NitroLibreOfficeWorksheetTabCell() : UICollectionViewCell()
    (cell as? NitroLibreOfficeWorksheetTabCell)?.label.text = "Reused worksheet title"
    onDequeue?()
    return cell
  }
  func reloadData() {
    dataReloads += 1
    onReload?()
  }
  func reloadItems(at paths: [IndexPath]) {
    reloads.append(paths)
    onReload?()
  }
  func scrollToItem(at path: IndexPath, at _: ScrollPosition, animated _: Bool) {
    scrolls.append(path)
  }
}
final class WorksheetViewProbe {
  let collectionView = UICollectionView()
  let tiledView: RetainedTiledProbe
  var onWorksheetSelected: ((Int) -> Void)?
  private var parts: [NitroLibreOfficePartDescriptor]
  private var selectedPart: Int
  private var partNames: [Int: String]
  private var tabFonts = (normal: WorksheetFont(), selected: WorksheetFont())
  private let worksheetPickerButton = WorksheetControl()
  private var tabMode = NitroLibreOfficeWorksheetTabLayout.Frames.Mode.tabs
  private var needsTabReload = true
  private var closed = false
  private static let blankCellReuseIdentifier = "NitroLibreOfficeBlankWorksheetCell"
  var menuUpdates: [Bool] = []
  var layoutRequests = 0
  var modelNames: [String] { parts.map(\.name) }
  func setNeedsLayout() { layoutRequests += 1 }

  init(tiledView: RetainedTiledProbe, parts: [NitroLibreOfficePartDescriptor]) {
    self.tiledView = tiledView
    self.parts = parts
    selectedPart = parts[0].enginePart
    partNames = Dictionary(uniqueKeysWithValues: parts.map { ($0.enginePart, $0.name) })
  }
  private func updateDocumentMenuFallback(enabled: Bool) { menuUpdates.append(enabled) }
  // UIKit detach boundary used by the production close().
  var superviewRemovals = 0
  func removeFromSuperview() { superviewRemovals += 1 }
  /* PRODUCTION_WORKSHEET_DATA_SOURCE */
}

var assertions = 0
var failures: [String] = []
func check(_ value: @autoclosure () -> Bool, _ message: String) {
  assertions += 1
  if !value() { failures.append(message) }
}
