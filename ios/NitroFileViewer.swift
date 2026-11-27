import Foundation
import PDFKit
import UIKit

final class HybridNitroFileViewer: HybridNitroFileViewerSpec {
  private static let pagedTextThresholdBytes: Double = 2 * 1024 * 1024
  private static let maximumSourceURILengthUTF16 = 16_384
  private static let maximumDisplayNameLengthUTF16 = 4_096
  private static let maximumMIMETypeLengthUTF16 = 256
  private static let maximumPasswordLengthUTF16 = 4_096
  private static let maximumSearchQueryLengthUTF16 = 8_192
  private static let maximumWorksheetTargetLengthUTF16 = 4_096
  private static let maximumCellReferenceLengthUTF16 = 256
  private static let maximumPasswordRequestIdLengthUTF16 = 128
  private static let maximumNativeInteger = 2_147_483_647
  let view: UIView

  var source = NativeFileViewerSource(
    uri: "",
    type: .auto,
    displayName: "",
    mimeType: ""
  ) {
    didSet {
      guard !Self.sourcesMatch(source, oldValue) else { return }
      scheduleLoad()
      showOpeningIfUnloaded()
    }
  }

  var options = ViewerOptions(
    theme: .system,
    passwordPrompt: .native,
    allowCopy: false,
    allowExternalLinks: false,
    maximumPasswordAttemptsPerSession: 5,
    maxFileSizeBytes: 250 * 1024 * 1024,
    maxDecompressedSizeBytes: 1024 * 1024 * 1024,
    maxPageCount: 10_000,
    maxWorksheetCount: 512,
    maxSlideCount: 10_000,
    maxRowCount: 1_048_576,
    maxColumnCount: 16_384,
    maxPopulatedCells: 5_000_000,
    maxFormulaCount: 1_000_000,
    maxFormulaRecursionDepth: 64,
    maxXmlDepth: 128,
    maxRelationshipCount: 100_000,
    maxSharedStringCount: 5_000_000,
    maxStyleCount: 250_000,
    maxEmbeddedObjectCount: 2_000,
    maxDecodedImagePixels: 100_000_000,
    maxFieldLengthBytes: 1024 * 1024,
    maxLineLengthBytes: 8 * 1024 * 1024,
    maxDecodedTextBytes: 512 * 1024 * 1024,
    maxProcessingTimeMs: 120_000,
    maxRenderingTimeMs: 30_000,
    maxCacheBytes: 128 * 1024 * 1024,
    textEncoding: .utf8,
    csvDelimiter: "",
    csvHasHeader: false,
    showLineNumbers: false,
    wrapText: true,
    textScale: 1,
    initialPage: 1,
    initialWorksheet: 0,
    initialSlide: 1,
    initialZoom: 1,
    pdfDisplayMode: .continuous
  ) {
    didSet { applyAppearance() }
  }

  var onLoadStart: ((LoadStartEvent) -> Void)?
  var onProgress: ((ProgressEvent) -> Void)?
  var onPasswordRequired: ((PasswordRequiredEvent) -> Void)?
  var onPasswordRejected: ((PasswordRequiredEvent) -> Void)?
  var onReady: ((ReadyEvent) -> Void)?
  var onPageChange: ((PageChangeEvent) -> Void)?
  var onWorksheetChange: ((WorksheetChangeEvent) -> Void)?
  var onSlideChange: ((SlideChangeEvent) -> Void)?
  var onCellSelect: ((CellSelectEvent) -> Void)?
  var onLinkPress: ((LinkPressEvent) -> Void)?
  var onSearchResult: ((SearchResultEvent) -> Void)?
  var onZoomChange: ((ZoomChangeEvent) -> Void)?
  var onError: ((ViewerErrorEvent) -> Void)?

  private let container = NitroViewerContainerView()
  private let loadWorkers: OperationQueue = {
    let queue = OperationQueue()
    queue.name = "com.margelo.nitro.fileviewer.loaders"
    queue.qualityOfService = .userInitiated
    queue.maxConcurrentOperationCount = 2
    return queue
  }()
  private let searchWorker = DispatchQueue(
    label: "com.margelo.nitro.fileviewer.search",
    qos: .userInitiated
  )
  private let stateLock = NSLock()
  private var lifecycleObservers: [NSObjectProtocol] = []
  private let loadGeneration = ViewerLoadGeneration()
  private var activeSessionId = ""
  private var scheduledLoad: DispatchWorkItem?
  private let loadWatchdog = NitroParserWatchdog()
  private var activeSecurityScopedAccess: (url: URL, generation: Int)?
  private var metadata = HybridNitroFileViewer.emptyMetadata
  private var capabilities = HybridNitroFileViewer.emptyCapabilities
  private var pdfDocument: PDFDocument?
  private weak var pdfView: PDFView?
  private var pdfViewGeneration: Int?
  private weak var pdfDocumentView: NitroPDFDocumentView?
  private var pdfLinkDelegate: NitroPDFLinkDelegate?
  private weak var textView: UITextView?
  private var textZoom: Double = 1
  private var pdfZoomObserver: NSObjectProtocol?
  private var textLinkDelegate: NitroTextLinkDelegate?
  private var pagedTextDocument: PagedTextDocument?
  private weak var pagedTextView: NitroPagedTextView?
  private var pagedTextSearchResults: [PagedTextSearchHit] = []
  private var pagedTextSearchIndex = -1
  private var pagedTextSearchTotal = 0
  private var pagedTextSearchQuery = ""
  private var delimitedDocument: DelimitedTextDocument?
  private weak var delimitedGrid: DelimitedGridView?
  private var delimitedSearchResults: [(row: Int, column: Int)] = []
  private var delimitedSearchIndex = -1
  private var delimitedSearchQuery = ""
  private var delimitedSearchTotal = 0
  private var pdfSearchResults: [PDFSelection] = []
  private var textSearchResults: [NSRange] = []
  private var textSearchTotal = 0
  private var searchIndex = -1
  private var currentQuery = ""
  private var passwordRequestId: String?
  private var passwordAttempt = 0
  private var passwordReason: PasswordRequestReason = .passwordRequired
  private var passwordSessionId = ""
  private var providerTask: (any NitroRendererTask)?
  private var providerSession: (any NitroRendererSession)?
  private var providerPasswordContext: ProviderPasswordContext?
  private var pdfPasswordContext: PdfPasswordContext?
  private var activeOptions: ViewerOptions?

  override init() {
    view = container
    super.init()
    registerLifecycleObservers()
    if let textCache = try? textCacheDirectory() {
      PagedTextDocument.cleanupAbandoned(in: textCache)
    }
    if let tableCache = try? tableCacheDirectory() {
      DelimitedTextDocument.cleanupAbandoned(in: tableCache)
    }
    NitroLibreOfficeRendererProvider.installIfAvailable()
    container.showMessage("No local file supplied")
  }

  deinit {
    loadGeneration.invalidate()
    lifecycleObservers.forEach { NotificationCenter.default.removeObserver($0) }
    lifecycleObservers.removeAll(keepingCapacity: false)
    if let pdfZoomObserver { NotificationCenter.default.removeObserver(pdfZoomObserver) }
    scheduledLoad?.cancel()
    loadWatchdog.cancel()
    loadWorkers.cancelAllOperations()
    providerTask?.cancel()
    providerSession?.close()
    stopSecurityScopedAccess()
  }

  func search(query: String, scope: SearchScope) throws {
    try Self.validateImperativeInput(
      query,
      name: "search query",
      maximumLengthUTF16: Self.maximumSearchQueryLengthUTF16,
      allowEmpty: true
    )
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      if let providerSession = self.providerSession {
        self.executeProviderAction(
          .search,
          session: providerSession,
          expectedGeneration: self.loadGeneration.current(),
          sessionId: self.activeSessionId
        ) { try $0.search(query, scope: scope.stringValue) }
      } else {
        self.performSearch(query)
      }
    }
  }

  func clearSearch() throws {
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      if let providerSession = self.providerSession {
        self.executeProviderAction(
          .clearSearch,
          session: providerSession,
          expectedGeneration: self.loadGeneration.current(),
          sessionId: self.activeSessionId
        ) { try $0.clearSearch() }
      } else {
        self.clearSearchOnMain()
      }
    }
  }

  func nextSearchResult() throws {
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      if let providerSession = self.providerSession {
        self.executeProviderAction(
          .nextSearchResult,
          session: providerSession,
          expectedGeneration: self.loadGeneration.current(),
          sessionId: self.activeSessionId
        ) { try $0.nextSearchResult() }
      } else {
        self.moveSearch(by: 1)
      }
    }
  }

  func previousSearchResult() throws {
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      if let providerSession = self.providerSession {
        self.executeProviderAction(
          .previousSearchResult,
          session: providerSession,
          expectedGeneration: self.loadGeneration.current(),
          sessionId: self.activeSessionId
        ) { try $0.previousSearchResult() }
      } else {
        self.moveSearch(by: -1)
      }
    }
  }

  func goToPage(page: Double) throws {
    try Self.validateOneBasedPosition(page, name: "page")
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      if let providerSession = self.providerSession {
        self.executeProviderAction(
          .goToPage,
          session: providerSession,
          expectedGeneration: self.loadGeneration.current(),
          sessionId: self.activeSessionId
        ) { try $0.goToPage(Int(page)) }
        return
      }
      guard let document = self.pdfDocument else { return }
      let index = max(0, min(document.pageCount - 1, Int(page) - 1))
      guard let target = document.page(at: index) else { return }
      self.pdfView?.go(to: target)
    }
  }

  func goToWorksheet(indexOrName: String) throws {
    try Self.validateImperativeInput(
      indexOrName,
      name: "worksheet target",
      maximumLengthUTF16: Self.maximumWorksheetTargetLengthUTF16,
      allowEmpty: false
    )
    if delimitedDocument != nil {
      guard indexOrName == "0" ||
        indexOrName.caseInsensitiveCompare("Sheet1") == .orderedSame else {
        throw ViewerNativeError.worksheetNotFound("Worksheet not found.")
      }
      DispatchQueue.main.async { [weak self] in
        self?.onWorksheetChange?(WorksheetChangeEvent(index: 0, name: "Sheet1", worksheetCount: 1))
      }
      return
    }
    // Teardown can retire the renderer while the hybrid view is still mounted.
    // Keep the original failure; a valid stale command is not a new error.
    guard let providerSession else { return }
    dispatchProviderAction(.goToWorksheet, session: providerSession) {
      try $0.goToWorksheet(indexOrName)
    }
  }

  func goToCell(cellReference: String) throws {
    try Self.validateImperativeInput(
      cellReference,
      name: "cell reference",
      maximumLengthUTF16: Self.maximumCellReferenceLengthUTF16,
      allowEmpty: false
    )
    if let delimitedDocument, let delimitedGrid {
      guard
        let location = parseCellReference(cellReference),
        (0..<delimitedDocument.rowCount).contains(location.row),
        (0..<delimitedDocument.columnCount).contains(location.column)
      else { throw ViewerNativeError.worksheetNotFound("Cell reference is outside the document.") }
      DispatchQueue.main.async { delimitedGrid.goTo(row: location.row, column: location.column) }
      return
    }
    guard let providerSession else { return }
    dispatchProviderAction(.goToCell, session: providerSession) {
      try $0.goToCell(cellReference)
    }
  }

  func goToRange(rangeReference: String) throws {
    try Self.validateImperativeInput(
      rangeReference,
      name: "range reference",
      maximumLengthUTF16: Self.maximumCellReferenceLengthUTF16,
      allowEmpty: false
    )
    if let delimitedDocument, let delimitedGrid {
      let first = String(rangeReference.split(separator: ":", maxSplits: 1).first ?? "")
      guard
        let location = parseCellReference(first),
        (0..<delimitedDocument.rowCount).contains(location.row),
        (0..<delimitedDocument.columnCount).contains(location.column)
      else { throw ViewerNativeError.worksheetNotFound("Range reference is outside the document.") }
      DispatchQueue.main.async { delimitedGrid.goTo(row: location.row, column: location.column) }
      return
    }
    guard let providerSession else { return }
    dispatchProviderAction(.goToRange, session: providerSession) {
      try $0.goToRange(rangeReference)
    }
  }

  func goToSlide(slide: Double) throws {
    try Self.validateOneBasedPosition(slide, name: "slide")
    guard let providerSession else { return }
    dispatchProviderAction(.goToSlide, session: providerSession) {
      try $0.goToSlide(Int(slide))
    }
  }

  func nextSlide() throws {
    guard let providerSession else { return }
    dispatchProviderAction(.nextSlide, session: providerSession) { try $0.nextSlide() }
  }

  func previousSlide() throws {
    guard let providerSession else { return }
    dispatchProviderAction(.previousSlide, session: providerSession) { try $0.previousSlide() }
  }

  func enterPresentationMode() throws {
    guard let providerSession else { return }
    dispatchProviderAction(.enterPresentationMode, session: providerSession) {
      try $0.enterPresentationMode()
    }
  }

  func exitPresentationMode() throws {
    guard let providerSession else { return }
    dispatchProviderAction(.exitPresentationMode, session: providerSession) {
      try $0.exitPresentationMode()
    }
  }

  func setZoom(scale: Double) throws {
    guard scale.isFinite, (0.1...16).contains(scale) else {
      throw ViewerNativeError.securityLimit("The zoom must be between 0.1 and 16.")
    }
    queueZoom(.absolute(scale))
  }

  func zoomIn() throws { queueZoom(.step(1)) }
  func zoomOut() throws { queueZoom(.step(-1)) }
  func resetZoom() throws { queueZoom(.reset) }

  private enum ZoomCommand { case absolute(Double), step(Int), reset }

  private func queueZoom(_ command: ZoomCommand) {
    let expectedGeneration = loadGeneration.current()
    let sessionId = activeSessionId
    DispatchQueue.main.async { [weak self] in
      guard let self, self.loadGeneration.isCurrent(expectedGeneration),
            self.activeSessionId == sessionId, self.capabilities.zoomable else { return }
      if let providerSession = self.providerSession {
        self.executeProviderAction(
          .setZoom,
          session: providerSession,
          expectedGeneration: expectedGeneration,
          sessionId: sessionId
        ) { session in
          switch command {
          case .absolute(let scale): try session.setZoom(scale)
          case .step(let direction):
            guard let zoom = session as? any NitroZoomableRendererSession else {
              throw NitroImperativeActionFailure.unsupportedFailure(for: .setZoom)
            }
            if direction > 0 { try zoom.zoomIn() } else { try zoom.zoomOut() }
          case .reset:
            guard let zoom = session as? any NitroZoomableRendererSession else {
              throw NitroImperativeActionFailure.unsupportedFailure(for: .setZoom)
            }
            try zoom.resetZoom()
          }
        }
        self.emitZoomState()
        return
      }
      guard let state = self.currentZoomState() else { return }
      let scale: Double
      switch command {
      case .absolute(let requested): scale = requested
      case .step(let direction): scale = adjacentNativeZoom(state, direction: direction)
      case .reset: scale = 1
      }
      if let grid = self.delimitedGrid {
        grid.setZoom(scale)
      } else if let paged = self.pagedTextView {
        paged.setZoom(scale)
      } else if let text = self.textView {
        self.setTextZoom(scale, in: text)
      } else if let pdf = self.pdfView {
        let destination = pdf.currentDestination.flatMap { old -> PDFDestination? in
          guard let page = old.page else { return nil }
          let anchor = PDFDestination(page: page, at: old.point)
          anchor.zoom = kPDFDestinationUnspecifiedValue
          return anchor
        }
        if case .reset = command {
          pdf.autoScales = true
          pdf.scaleFactor = pdf.scaleFactorForSizeToFit
        } else {
          pdf.autoScales = false
          pdf.scaleFactor = min(pdf.maxScaleFactor, max(pdf.minScaleFactor, scale))
        }
        if let destination { pdf.go(to: destination) }
      }
      self.emitZoomState()
    }
  }

  private func currentZoomState() -> NitroRendererZoomState? {
    if let session = providerSession { return (session as? any NitroZoomableRendererSession)?.zoomState }
    if let grid = delimitedGrid { return grid.zoomState }
    if let paged = pagedTextView { return paged.zoomState }
    if textView != nil { return NitroRendererZoomState(scale: textZoom, minimum: 0.5, maximum: 4) }
    if let pdf = pdfView, pdf.minScaleFactor > 0, pdf.maxScaleFactor >= pdf.minScaleFactor {
      return NitroRendererZoomState(scale: pdf.scaleFactor, minimum: pdf.minScaleFactor,
                                    maximum: pdf.maxScaleFactor, resetsToFit: true)
    }
    return nil
  }

  private func emitZoomState() {
    guard capabilities.zoomable, let state = currentZoomState(),
          state.scale.isFinite, state.minimum.isFinite, state.maximum.isFinite,
          state.minimum > 0, state.minimum <= state.scale, state.scale <= state.maximum else { return }
    onZoomChange?(ZoomChangeEvent(sessionId: activeSessionId, scale: state.scale,
      minimum: state.minimum, maximum: state.maximum, canZoomOut: state.canZoomOut,
      canZoomIn: state.canZoomIn, resetsToFit: state.resetsToFit))
  }

  private func setTextZoom(_ requested: Double, in text: UITextView) {
    let next = min(4, max(0.5, requested))
    guard next != textZoom else { return }
    let ratio = CGFloat(next / textZoom)
    let selected = text.selectedRange
    let offset = text.contentOffset
    let glyph = text.layoutManager.glyphIndex(for: CGPoint(
      x: max(0, offset.x - text.textContainerInset.left),
      y: max(0, offset.y - text.textContainerInset.top)), in: text.textContainer)
    let character = glyph < text.layoutManager.numberOfGlyphs
      ? text.layoutManager.characterIndexForGlyph(at: glyph) : 0
    let before = text.layoutManager.boundingRect(forGlyphRange: NSRange(location: glyph,
      length: glyph < text.layoutManager.numberOfGlyphs ? 1 : 0), in: text.textContainer)
    text.textStorage.beginEditing()
    text.textStorage.enumerateAttributes(in: NSRange(location: 0, length: text.textStorage.length)) { attributes, range, _ in
      if let font = attributes[.font] as? UIFont {
        text.textStorage.addAttribute(.font, value: font.withSize(font.pointSize * ratio), range: range)
      }
      if let paragraph = attributes[.paragraphStyle] as? NSParagraphStyle,
         let scaled = paragraph.mutableCopy() as? NSMutableParagraphStyle {
        scaled.lineSpacing *= ratio
        scaled.paragraphSpacing *= ratio
        scaled.paragraphSpacingBefore *= ratio
        scaled.firstLineHeadIndent *= ratio
        scaled.headIndent *= ratio
        scaled.tailIndent *= ratio
        scaled.minimumLineHeight *= ratio
        scaled.maximumLineHeight *= ratio
        text.textStorage.addAttribute(.paragraphStyle, value: scaled, range: range)
      }
    }
    text.textStorage.endEditing()
    textZoom = next
    text.layoutManager.ensureLayout(for: text.textContainer)
    let afterGlyph = text.layoutManager.glyphIndexForCharacter(at: min(character, text.textStorage.length))
    let after = text.layoutManager.boundingRect(forGlyphRange: NSRange(location: afterGlyph,
      length: afterGlyph < text.layoutManager.numberOfGlyphs ? 1 : 0), in: text.textContainer)
    text.selectedRange = selected
    text.setContentOffset(CGPoint(
      x: min(max(0, after.minX + offset.x - before.minX), max(0, text.contentSize.width - text.bounds.width)),
      y: min(max(0, after.minY + offset.y - before.minY), max(0, text.contentSize.height - text.bounds.height))), animated: false)
  }

  private func dispatchProviderAction(
    _ action: NitroImperativeAction,
    session: any NitroRendererSession,
    operation: @escaping (any NitroRendererSession) throws -> Void
  ) {
    let expectedGeneration = loadGeneration.current()
    let sessionId = activeSessionId
    DispatchQueue.main.async { [weak self, weak session] in
      guard let self, let session else { return }
      self.executeProviderAction(
        action,
        session: session,
        expectedGeneration: expectedGeneration,
        sessionId: sessionId,
        operation: operation
      )
    }
  }

  private func executeProviderAction(
    _ action: NitroImperativeAction,
    session: any NitroRendererSession,
    expectedGeneration: Int,
    sessionId: String,
    operation: (any NitroRendererSession) throws -> Void
  ) {
    guard
      loadGeneration.isCurrent(expectedGeneration),
      activeSessionId == sessionId,
      providerSession === session
    else { return }
    do {
      try operation(session)
    } catch let failure as NitroImperativeActionFailure {
      emitImperativeActionFailure(failure, sessionId: sessionId)
    } catch let rendererError as NitroRendererError {
      if case .actionFailed(let failure) = rendererError {
        emitImperativeActionFailure(failure, sessionId: sessionId)
      } else {
        emitImperativeActionFailure(
          .defaultFailure(for: action),
          sessionId: sessionId
        )
      }
    } catch {
      emitImperativeActionFailure(.defaultFailure(for: action), sessionId: sessionId)
    }
  }

  private func emitImperativeActionFailure(
    _ failure: NitroImperativeActionFailure,
    sessionId: String
  ) {
    emitError(
      sessionId: sessionId,
      code: Self.viewerErrorCode(for: failure.kind),
      message: failure.message,
      recoverable: true
    )
  }

  private static func viewerErrorCode(
    for kind: NitroImperativeFailureKind
  ) -> ViewerErrorCode {
    switch kind {
    case .renderingFailed: return .renderingFailed
    case .worksheetNotFound: return .worksheetNotFound
    case .unsupportedWorkbookFeature: return .unsupportedWorkbookFeature
    case .slideNotFound: return .slideNotFound
    case .unsupportedPresentationFeature: return .unsupportedPresentationFeature
    }
  }

  func getMetadata() throws -> ViewerMetadata {
    stateLock.withLock { metadata }
  }

  func getCapabilities() throws -> ViewerCapabilities {
    stateLock.withLock { capabilities }
  }

  func providePassword(requestId: String, password: String) throws {
    try Self.validateImperativeInput(
      requestId,
      name: "password request ID",
      maximumLengthUTF16: Self.maximumPasswordRequestIdLengthUTF16,
      allowEmpty: false
    )
    DispatchQueue.main.async { [weak self] in
      self?.validatePassword(requestId: requestId, password: password)
    }
  }

  func cancelPasswordRequest(requestId: String) throws {
    try Self.validateImperativeInput(
      requestId,
      name: "password request ID",
      maximumLengthUTF16: Self.maximumPasswordRequestIdLengthUTF16,
      allowEmpty: false
    )
    DispatchQueue.main.async { [weak self] in
      guard let self, self.passwordRequestId == requestId else { return }
      self.clearPasswordState()
      self.emitError(
        sessionId: self.passwordSessionId,
        code: .passwordEntryCancelled,
        message: "Password entry was cancelled.",
        recoverable: true
      )
    }
  }

  func retryPasswordPrompt() throws {
    DispatchQueue.main.async { [weak self] in
      guard let self, let requestId = self.passwordRequestId else { return }
      let passwordOptions = self.providerPasswordContext?.options ??
        self.pdfPasswordContext?.options ?? self.currentLoadOptions()
      if passwordOptions.passwordPrompt == .native {
        self.presentPasswordPrompt(
          requestId: requestId,
          rejected: self.passwordReason == .passwordRejected
        )
      } else {
        let event = PasswordRequiredEvent(
          requestId: requestId,
          format: self.providerPasswordContext?.format ?? .pdf,
          attempt: Double(self.passwordAttempt),
          reason: self.passwordReason
        )
        if self.passwordReason == .passwordRejected {
          self.onPasswordRejected?(event)
        } else {
          self.onPasswordRequired?(event)
        }
      }
    }
  }

  func cancel() throws {
    loadGeneration.invalidate()
    DispatchQueue.main.async { [weak self] in
      self?.cancelActiveLoad(emit: true, invalidateGeneration: false)
    }
  }

  func reload() throws {
    scheduleLoad()
  }

  func clearTemporaryData() throws {
    let expectedGeneration = loadGeneration.current()
    guard isCurrent(expectedGeneration) else { return }
    // Provider purging reaches UIKit's tile surface and readiness state.
    // Nitro can call this off main; retain only this session's weak identity
    // and drop the queued purge if a newer load has superseded it.
    if let session = providerSession {
      if Thread.isMainThread {
        session.clearTemporaryData()
      } else {
        DispatchQueue.main.async { [weak self, weak session] in
          guard let self, let session, self.isCurrent(expectedGeneration) else { return }
          session.clearTemporaryData()
        }
      }
    }
    PagedTextDocument.cleanupAbandoned(in: try textCacheDirectory())
    DelimitedTextDocument.cleanupAbandoned(in: try tableCacheDirectory())
  }

  /// Fabric can commit the initial source before the queued load begins.
  /// Replace only the initial empty message, without covering live content.
  private func showOpeningIfUnloaded() {
    let expectedGeneration = loadGeneration.current()
    guard Thread.isMainThread, !source.uri.isEmpty, isCurrent(expectedGeneration),
          container.displayedMessage == "No local file supplied" else { return }
    container.showMessage("Opening document…")
  }

  private func scheduleLoad() {
    let scheduledGeneration = loadGeneration.schedule()
    DispatchQueue.main.async { [weak self] in
      guard let self, self.isCurrent(scheduledGeneration) else { return }
      self.scheduledLoad?.cancel()
      let item = DispatchWorkItem { [weak self] in
        guard let self, self.isCurrent(scheduledGeneration) else { return }
        self.beginLoad(generation: scheduledGeneration)
      }
      self.scheduledLoad = item
      DispatchQueue.main.async(execute: item)
    }
  }

  private func beginLoad(generation: Int) {
    guard isCurrent(generation) else { return }
    cancelActiveLoad(emit: false, invalidateGeneration: false)
    guard isCurrent(generation) else { return }
    guard !source.uri.isEmpty else {
      container.showMessage("No local file supplied")
      return
    }
    let sessionId = UUID().uuidString
    activeSessionId = sessionId
    let requestedSource = source
    let requestedOptions = options
    stateLock.withLock { activeOptions = requestedOptions }

    container.showMessage("Opening document…")
    onLoadStart?(LoadStartEvent(
      sessionId: sessionId,
      requestedFormat: requestedSource.type
    ))
    guard isCurrent(generation) else { return }
    emitProgress(sessionId, .validating, 0.05, generation: generation)
    guard isCurrent(generation) else { return }

    startLoadWatchdog(
      sessionId: sessionId,
      generation: generation,
      maximumMilliseconds: requestedOptions.maxProcessingTimeMs
    )
    loadWorkers.addOperation { [weak self] in
      self?.prepare(
        source: requestedSource,
        options: requestedOptions,
        sessionId: sessionId,
        generation: generation
      )
    }
  }

  private func prepare(
    source: NativeFileViewerSource,
    options: ViewerOptions,
    sessionId: String,
    generation: Int
  ) {
    do {
      try Self.validateSourceInput(source)
      let url = try localURL(for: source.uri)
      guard acquireSecurityScopedAccess(to: url, generation: generation) else { return }
      let values = try url.resourceValues(forKeys: [
        .isRegularFileKey,
        .fileSizeKey,
        .nameKey,
      ])
      guard values.isRegularFile == true else {
        throw ViewerNativeError.invalidSource("The source is not a regular local file.")
      }

      let fileSize = Double(values.fileSize ?? 0)
      guard fileSize <= options.maxFileSizeBytes else {
        throw ViewerNativeError.securityLimit("The local file exceeds maxFileSizeBytes.")
      }

      emitProgress(sessionId, .detectingFormat, 0.15, generation: generation)
      let format = try FileFormatDetector.detect(
        url: url,
        declared: source.type,
        displayName: source.displayName,
        textEncoding: options.textEncoding,
        maxDecompressedSizeBytes: UInt64(options.maxDecompressedSizeBytes)
      )
      guard isCurrent(generation) else { return }

      if format == .rtf {
        guard fileSize <= options.maxDecodedTextBytes else {
          throw ViewerNativeError.securityLimit("The RTF exceeds maxDecodedTextBytes.")
        }
      }
      let rendererProvider: (any NitroDocumentRendererProvider)?
      switch format {
      case .pdf, .txt, .markdown, .csv, .tsv:
        rendererProvider = nil
      default:
        rendererProvider = NitroRendererProviderRegistry.shared.provider(for: format.stringValue)
      }
      switch format {
      case .pdf:
        guard let document = PDFDocument(url: url) else {
          throw ViewerNativeError.corrupted("PDFKit could not open the PDF.")
        }
        DispatchQueue.main.async { [weak self] in
          self?.acceptPDF(
            document,
            url: url,
            source: source,
            fileSize: fileSize,
            sessionId: sessionId,
            generation: generation,
            options: options
          )
        }
      case .rtf where rendererProvider == nil:
        let data = try Data(contentsOf: url, options: [.mappedIfSafe])
        let attributed = try NSAttributedString(
          data: data,
          options: [.documentType: NSAttributedString.DocumentType.rtf],
          documentAttributes: nil
        )
        acceptText(
          NitroTextDocument(attributed),
          format: format,
          source: source,
          fileSize: fileSize,
          sessionId: sessionId,
          generation: generation,
          options: options
        )
      case .txt:
        guard fileSize <= options.maxDecodedTextBytes else {
          throw ViewerNativeError.securityLimit("The text document exceeds maxDecodedTextBytes.")
        }
        if fileSize >= Self.pagedTextThresholdBytes {
          emitProgress(sessionId, .parsing, 0.25, generation: generation)
          let document = try PagedTextDocument.open(
            sourceURL: url,
            cacheDirectory: try textCacheDirectory(),
            encoding: options.textEncoding,
            showLineNumbers: options.showLineNumbers,
            limits: PagedTextLimits(
              maxLineLengthBytes: Int(options.maxLineLengthBytes),
              maxDecodedTextBytes: Int64(options.maxDecodedTextBytes),
              maxProcessingTimeMilliseconds: Int(options.maxProcessingTimeMs)
            ),
            isCancelled: { [weak self] in self?.isCurrent(generation) != true }
          )
          acceptPagedText(
            document,
            format: format,
            source: source,
            fileSize: fileSize,
            sessionId: sessionId,
            generation: generation,
            options: options
          )
        } else {
          let data = try Data(contentsOf: url, options: [.mappedIfSafe])
          var text = try decodeText(data, encoding: options.textEncoding)
          if options.showLineNumbers { text = addLineNumbers(to: text) }
          acceptText(
            NitroTextDocument(NSAttributedString(string: text)),
            format: format,
            source: source,
            fileSize: fileSize,
            sessionId: sessionId,
            generation: generation,
            options: options
          )
        }
      case .markdown:
        guard fileSize <= options.maxDecodedTextBytes else {
          throw ViewerNativeError.securityLimit("The Markdown document exceeds maxDecodedTextBytes.")
        }
        let data = try Data(contentsOf: url, options: [.mappedIfSafe])
        var text = try decodeText(data, encoding: options.textEncoding)
        if options.showLineNumbers { text = addLineNumbers(to: text) }
        let parsed = try AttributedString(
          markdown: text,
          options: .init(interpretedSyntax: .full)
        )
        acceptText(
          NitroTextDocument(markdown: parsed),
          format: format,
          source: source,
          fileSize: fileSize,
          sessionId: sessionId,
          generation: generation,
          options: options
        )
      case .csv, .tsv:
        emitProgress(sessionId, .parsing, 0.25, generation: generation)
        let cacheDirectory = try tableCacheDirectory()
        let document = try DelimitedTextDocument.open(
          sourceURL: url,
          cacheDirectory: cacheDirectory,
          format: format,
          encoding: options.textEncoding,
          delimiterHint: options.csvDelimiter,
          hasHeader: options.csvHasHeader,
          limits: DelimitedTextLimits(
            maxRows: Int(options.maxRowCount),
            maxColumns: Int(options.maxColumnCount),
            maxPopulatedCells: Int(options.maxPopulatedCells),
            maxFormulaLikeCells: Int(options.maxFormulaCount),
            maxFieldLengthBytes: Int(options.maxFieldLengthBytes),
            maxLineLengthBytes: Int(options.maxLineLengthBytes),
            maxDecodedTextBytes: Int64(options.maxDecodedTextBytes),
            maxProcessingTimeMilliseconds: Int(options.maxProcessingTimeMs)
          ),
          isCancelled: { [weak self] in self?.isCurrent(generation) != true }
        )
        showDelimited(
          document,
          format: format,
          source: source,
          fileSize: fileSize,
          sessionId: sessionId,
          generation: generation,
          options: options
        )
      default:
        guard let rendererProvider else {
          throw ViewerNativeError.unsupported(
            "The \(format.stringValue) renderer provider is not configured in this build."
          )
        }
        try openWithProvider(
          provider: rendererProvider,
          url: url,
          format: format,
          source: source,
          fileSize: fileSize,
          sessionId: sessionId,
          generation: generation,
          options: options,
          password: nil
        )
      }
    } catch FileFormatDetectionError.signatureMismatch {
      fail(sessionId, generation, .corruptedDocument, "The file contents do not match the declared format.")
    } catch FileFormatDetectionError.corrupted {
      fail(sessionId, generation, .corruptedDocument, "The document container is truncated or corrupted.")
    } catch FileFormatDetectionError.securityLimit {
      fail(sessionId, generation, .securityLimitExceeded, "The document container exceeds maxDecompressedSizeBytes.")
    } catch FileFormatDetectionError.unsupportedEncryption {
      fail(sessionId, generation, .encryptedDocumentUnsupported, "Generic ZIP encryption is not a supported document-password format.")
    } catch FileFormatDetectionError.empty {
      fail(sessionId, generation, .corruptedDocument, "The file is empty.")
    } catch FileFormatDetectionError.unsupported {
      fail(sessionId, generation, .unsupportedFormat, "The local file format could not be identified safely.")
    } catch let error as ViewerNativeError {
      fail(sessionId, generation, error.code, error.message)
    } catch DelimitedTextError.corrupted(let message) {
      fail(sessionId, generation, .corruptedDocument, message)
    } catch DelimitedTextError.limit(let message) {
      fail(sessionId, generation, .securityLimitExceeded, message)
    } catch DelimitedTextError.cellLimit(let message) {
      fail(sessionId, generation, .cellLimitExceeded, message)
    } catch DelimitedTextError.cancelled {
      fail(sessionId, generation, .cancelled, "Delimited text parsing was cancelled.")
    } catch DelimitedTextError.timeout {
      fail(sessionId, generation, .parsingTimeout, "Delimited text parsing exceeded maxProcessingTimeMs.")
    } catch PagedTextError.corrupted(let message) {
      fail(sessionId, generation, .corruptedDocument, message)
    } catch PagedTextError.limit(let message) {
      fail(sessionId, generation, .securityLimitExceeded, message)
    } catch PagedTextError.cancelled {
      fail(sessionId, generation, .cancelled, "Text indexing was cancelled.")
    } catch PagedTextError.timeout {
      fail(sessionId, generation, .parsingTimeout, "Text indexing exceeded maxProcessingTimeMs.")
    } catch CocoaError.fileReadNoSuchFile {
      fail(sessionId, generation, .fileNotFound, "The local file no longer exists.")
    } catch {
      fail(sessionId, generation, .fileAccessDenied, "The local file could not be opened.")
    }
  }

  private func openWithProvider(
    provider: any NitroDocumentRendererProvider,
    url: URL,
    format: ResolvedFormat,
    source: NativeFileViewerSource,
    fileSize: Double,
    sessionId: String,
    generation: Int,
    options: ViewerOptions,
    password: String?
  ) throws {
    guard isCurrent(generation) else { return }

    let context = ProviderPasswordContext(
      provider: provider,
      url: url,
      format: format,
      source: source,
      fileSize: fileSize,
      sessionId: sessionId,
      generation: generation,
      options: options
    )
    let request = NitroRendererRequest(
      sourceURL: url,
      format: format.stringValue,
      displayName: source.displayName,
      mimeType: source.mimeType,
      password: password,
      allowCopy: options.allowCopy,
      allowExternalLinks: options.allowExternalLinks,
      maxDecompressedSizeBytes: Int64(options.maxDecompressedSizeBytes),
      maxPageCount: Int(options.maxPageCount),
      maxWorksheetCount: Int(options.maxWorksheetCount),
      maxSlideCount: Int(options.maxSlideCount),
      maxRowCount: Int(options.maxRowCount),
      maxColumnCount: Int(options.maxColumnCount),
      maxPopulatedCells: Int(options.maxPopulatedCells),
      maxFormulaCount: Int(options.maxFormulaCount),
      maxFormulaRecursionDepth: Int(options.maxFormulaRecursionDepth),
      maxXMLDepth: Int(options.maxXmlDepth),
      maxRelationshipCount: Int(options.maxRelationshipCount),
      maxSharedStringCount: Int(options.maxSharedStringCount),
      maxStyleCount: Int(options.maxStyleCount),
      maxEmbeddedObjectCount: Int(options.maxEmbeddedObjectCount),
      maxDecodedImagePixels: Int(options.maxDecodedImagePixels),
      maxFieldLengthBytes: Int(options.maxFieldLengthBytes),
      maxLineLengthBytes: Int(options.maxLineLengthBytes),
      maxDecodedTextBytes: Int64(options.maxDecodedTextBytes),
      maxProcessingTimeMilliseconds: Int(options.maxProcessingTimeMs),
      maxRenderingTimeMilliseconds: Int(options.maxRenderingTimeMs),
      maxCacheBytes: Int64(options.maxCacheBytes)
    )

    emitProgress(
      sessionId,
      password == nil ? .parsing : .decrypting,
      password == nil ? 0.25 : 0.2,
      generation: generation
    )
    let progress: (NitroRendererProgressStage, Double) -> Void = { [weak self] stage, value in
      self?.emitProgress(
        sessionId,
        stage.loadingStage,
        min(0.95, max(0.2, value)),
        generation: generation
      )
    }
    let completion: (Result<any NitroRendererSession, NitroRendererError>) -> Void = { [weak self] result in
      DispatchQueue.main.async {
        self?.handleProviderResult(
          result,
          context: context,
          suppliedPassword: password != nil
        )
      }
    }
    let task: any NitroRendererTask
    if let libreOffice = provider as? NitroLibreOfficeRendererProvider {
      // The built-in provider can fence queued engine/UI work at the producing
      // load, without changing the public optional-provider protocol.
      task = libreOffice.prepare(
        request: request,
        isCurrent: { [weak self] in self?.isCurrent(generation) ?? false },
        progress: progress,
        completion: completion
      )
    } else {
      task = provider.prepare(request: request, progress: progress, completion: completion)
    }
    stateLock.withLock { providerTask = task }
    if !isCurrent(generation) { task.cancel() }
  }

  private func handleProviderResult(
    _ result: Result<any NitroRendererSession, NitroRendererError>,
    context: ProviderPasswordContext,
    suppliedPassword: Bool
  ) {
    guard isCurrent(context.generation) else {
      if case .success(let session) = result { session.close() }
      return
    }
    cancelLoadWatchdog(sessionId: context.sessionId)
    stateLock.withLock { providerTask = nil }

    switch result {
    case .success(let session):
      clearPasswordState()
      providerPasswordContext = nil
      providerSession?.close()
      providerSession = session
      session.setEventHandlers(NitroRendererSessionEvents(
        onPageChange: { [weak self, weak session] page, pageCount in
          guard let self, let session else { return }
          self.dispatchProviderEvent(context: context, session: session) { [weak self] in
            self?.onPageChange?(PageChangeEvent(
              page: Double(page),
              pageCount: Double(pageCount)
            ))
          }
        },
        onWorksheetChange: { [weak self, weak session] index, name, worksheetCount in
          guard let self, let session else { return }
          self.dispatchProviderEvent(context: context, session: session) { [weak self] in
            self?.onWorksheetChange?(WorksheetChangeEvent(
              index: Double(index),
              name: name,
              worksheetCount: Double(worksheetCount)
            ))
          }
        },
        onCellSelect: { [weak self, weak session] worksheet, reference, displayValue, formula in
          guard let self, let session else { return }
          self.dispatchProviderEvent(context: context, session: session) { [weak self] in
            self?.onCellSelect?(CellSelectEvent(
              worksheet: worksheet,
              reference: reference,
              displayValue: displayValue,
              formula: formula
            ))
          }
        },
        onSlideChange: { [weak self, weak session] slide, slideCount in
          guard let self, let session else { return }
          self.dispatchProviderEvent(context: context, session: session) { [weak self] in
            self?.onSlideChange?(SlideChangeEvent(
              slide: Double(slide),
              slideCount: Double(slideCount)
            ))
          }
        },
        onLinkPress: { [weak self, weak session] uri in
          guard let self, let session, let url = URL(string: uri) else { return }
          self.dispatchProviderEvent(context: context, session: session) { [weak self] in
            self?.emitExternalLink(
              url,
              allowExternalLinks: context.options.allowExternalLinks
            )
          }
        },
        onSearchResult: { [weak self, weak session] query, index, total in
          guard let self, let session else { return }
          self.dispatchProviderEvent(context: context, session: session) { [weak self] in
            self?.onSearchResult?(SearchResultEvent(
              query: query,
              current: Double(index),
              total: Double(total)
            ))
          }
        },
        onError: { [weak self, weak session] error in
          guard let self, let session else { return }
          self.handleProviderRuntimeError(
            error,
            providerSession: session,
            sessionId: context.sessionId,
            generation: context.generation
          )
        }
      ))
      (session as? any NitroZoomableRendererSession)?.setZoomChangeListener { [weak self, weak session] _ in
        guard let self, let session else { return }
        self.dispatchProviderEvent(context: context, session: session) { [weak self] in self?.emitZoomState() }
      }
      container.show(session.view)

      let providedMetadata = session.metadata
      let providedCapabilities = session.capabilities
      try? session.setZoom(context.options.initialZoom)
      if providedCapabilities.supportsWorksheets, providedMetadata.worksheetCount > 0 {
        let worksheet = min(
          max(0, Int(context.options.initialWorksheet)),
          providedMetadata.worksheetCount - 1
        )
        try? session.goToWorksheet(String(worksheet))
      } else if providedCapabilities.supportsSlides, providedMetadata.slideCount > 0 {
        let slide = min(
          max(1, Int(context.options.initialSlide)),
          providedMetadata.slideCount
        )
        try? session.goToSlide(slide)
      } else if providedCapabilities.paginated, providedMetadata.pageCount > 0 {
        let page = min(
          max(1, Int(context.options.initialPage)),
          providedMetadata.pageCount
        )
        try? session.goToPage(page)
      }
      finishReady(
        context.sessionId,
        ViewerMetadata(
          format: context.format,
          displayName: context.source.displayName,
          mimeType: context.source.mimeType,
          fileSizeBytes: context.fileSize,
          title: providedMetadata.title,
          author: providedMetadata.author,
          pageCount: Double(providedMetadata.pageCount),
          worksheetCount: Double(providedMetadata.worksheetCount),
          slideCount: Double(providedMetadata.slideCount),
          isEncrypted: providedMetadata.isEncrypted
        ),
        ViewerCapabilities(
          paginated: providedCapabilities.paginated,
          searchable: providedCapabilities.searchable,
          selectable: providedCapabilities.selectable,
          zoomable: providedCapabilities.zoomable,
          encrypted: providedMetadata.isEncrypted,
          passwordRequired: false,
          encryptionSupported: providedCapabilities.encryptionSupported,
          copyingPermitted: context.options.allowCopy && providedCapabilities.copyingPermitted,
          supportsThumbnails: providedCapabilities.supportsThumbnails,
          supportsTextReflow: providedCapabilities.supportsTextReflow,
          supportsWorksheets: providedCapabilities.supportsWorksheets,
          supportsCellSelection: providedCapabilities.supportsCellSelection,
          supportsCharts: providedCapabilities.supportsCharts,
          supportsSlides: providedCapabilities.supportsSlides,
          supportsSpeakerNotes: providedCapabilities.supportsSpeakerNotes,
          supportsPresentationMode: providedCapabilities.supportsPresentationMode,
          supportsAnimations: providedCapabilities.supportsAnimations
        ),
        generation: context.generation
      )
    case .failure(.passwordRequired):
      providerPasswordContext = context
      passwordSessionId = context.sessionId
      requestPassword(
        reason: .passwordRequired,
        format: context.format,
        generation: context.generation,
        options: context.options
      )
    case .failure(.passwordRejected):
      providerPasswordContext = context
      passwordSessionId = context.sessionId
      passwordAttempt += suppliedPassword ? 1 : 0
      if passwordAttempt >= Int(context.options.maximumPasswordAttemptsPerSession) {
        clearPasswordState()
        emitError(
          sessionId: context.sessionId,
          code: .passwordRejected,
          message: "The password attempt limit for this viewer session was reached.",
          recoverable: true
        )
      } else {
        requestPassword(
          reason: .passwordRejected,
          format: context.format,
          generation: context.generation,
          options: context.options
        )
      }
    case .failure(.unsupportedEncryption(let message)):
      fail(context.sessionId, context.generation, .unsupportedEncryptionAlgorithm, message)
    case .failure(.unsupportedEncryptedDocument(let message)):
      fail(context.sessionId, context.generation, .encryptedDocumentUnsupported, message)
    case .failure(.corruptedDocument(let message)):
      fail(context.sessionId, context.generation, .corruptedDocument, message)
    case .failure(.securityLimitExceeded(let message)):
      fail(context.sessionId, context.generation, .securityLimitExceeded, message)
    case .failure(.cellLimitExceeded(let message)):
      fail(context.sessionId, context.generation, .cellLimitExceeded, message)
    case .failure(.slideLimitExceeded(let message)):
      fail(context.sessionId, context.generation, .slideLimitExceeded, message)
    case .failure(.parsingTimedOut(let message)):
      fail(context.sessionId, context.generation, .parsingTimeout, message)
    case .failure(.cancelled):
      fail(context.sessionId, context.generation, .cancelled, "Document loading was cancelled.")
    case .failure(.renderingFailed(let message)):
      fail(context.sessionId, context.generation, .renderingFailed, message)
    case .failure(.actionFailed(let failure)):
      fail(
        context.sessionId,
        context.generation,
        Self.viewerErrorCode(for: failure.kind),
        failure.message
      )
    }
  }

  private func dispatchProviderEvent(
    context: ProviderPasswordContext,
    session: any NitroRendererSession,
    event: @escaping () -> Void
  ) {
    DispatchQueue.main.async { [weak self, weak session] in
      guard
        let self,
        let session,
        self.isCurrent(context.generation),
        self.providerSession === session
      else { return }
      event()
    }
  }

  private func handleProviderRuntimeError(
    _ error: NitroRendererError,
    providerSession rendererSession: any NitroRendererSession,
    sessionId: String,
    generation: Int
  ) {
    let code: ViewerErrorCode
    let message: String
    switch error {
    case .passwordRequired, .passwordRejected:
      code = .renderingFailed
      message = "The encrypted document renderer stopped unexpectedly."
    case .unsupportedEncryption(let detail):
      code = .unsupportedEncryptionAlgorithm
      message = detail
    case .unsupportedEncryptedDocument(let detail):
      code = .encryptedDocumentUnsupported
      message = detail
    case .corruptedDocument(let detail):
      code = .corruptedDocument
      message = detail
    case .securityLimitExceeded(let detail):
      code = .securityLimitExceeded
      message = detail
    case .cellLimitExceeded(let detail):
      code = .cellLimitExceeded
      message = detail
    case .slideLimitExceeded(let detail):
      code = .slideLimitExceeded
      message = detail
    case .parsingTimedOut(let detail):
      code = .parsingTimeout
      message = detail
    case .cancelled:
      code = .cancelled
      message = "Document rendering was cancelled."
    case .renderingFailed(let detail):
      code = .renderingFailed
      message = detail
    case .actionFailed(let failure):
      DispatchQueue.main.async { [weak self] in
        guard
          let self,
          self.isCurrent(generation),
          viewerFailureMatchesRenderer(rendererSession, current: self.providerSession,
            sessionId: sessionId, activeSessionId: self.activeSessionId)
        else { return }
        self.emitImperativeActionFailure(failure, sessionId: sessionId)
      }
      return
    }
    fail(sessionId, generation, code, message, expectedRendererSession: rendererSession)
  }

  private func acceptPDF(
    _ document: PDFDocument,
    url: URL,
    source: NativeFileViewerSource,
    fileSize: Double,
    sessionId: String,
    generation: Int,
    options: ViewerOptions
  ) {
    guard isCurrent(generation) else { return }
    if document.isLocked {
      pdfPasswordContext = PdfPasswordContext(
        url: url,
        source: source,
        fileSize: fileSize,
        sessionId: sessionId,
        generation: generation,
        options: options
      )
      passwordSessionId = sessionId
      passwordAttempt = 0
      requestPassword(
        reason: .passwordRequired,
        format: .pdf,
        generation: generation,
        options: options
      )
      return
    }
    displayPDF(
      document,
      source: source,
      fileSize: fileSize,
      sessionId: sessionId,
      generation: generation,
      options: options
    )
  }

  private func displayPDF(
    _ document: PDFDocument,
    source: NativeFileViewerSource,
    fileSize: Double,
    sessionId: String,
    generation: Int,
    options: ViewerOptions
  ) {
    guard isCurrent(generation) else { return }
    guard document.pageCount > 0 else {
      fail(sessionId, generation, .corruptedDocument, "The PDF contains no pages.")
      return
    }
    guard Double(document.pageCount) <= options.maxPageCount else {
      fail(sessionId, generation, .securityLimitExceeded, "The PDF exceeds maxPageCount.")
      return
    }

    let copyingPermitted = options.allowCopy && document.allowsCopying
    let pdfView = NitroPolicyPDFView(frame: container.bounds)
    pdfView.copyingPermitted = copyingPermitted
    let linkDelegate = NitroPDFLinkDelegate { [weak self] sender, url in
      self?.handlePDFLink(
        sender: sender,
        url: url,
        generation: generation,
        allowExternalLinks: options.allowExternalLinks
      )
    }
    pdfView.delegate = linkDelegate
    pdfLinkDelegate = linkDelegate
    pdfView.enableDataDetectors = false
    pdfView.autoScales = true
    Self.configurePDFDisplayMode(self.options.pdfDisplayMode, in: pdfView)
    pdfView.displaysPageBreaks = true
    pdfView.document = document
    let documentView = NitroPDFDocumentView(
      pdfView: pdfView,
      document: document,
      maximumOutlineItems: min(Int(options.maxPageCount), 10_000)
    ) { [weak self] page, pageCount in
      guard let self, self.isCurrent(generation), self.pdfDocument === document else { return }
      self.onPageChange?(PageChangeEvent(
        page: Double(page),
        pageCount: Double(pageCount)
      ))
    }
    container.show(documentView)
    self.pdfView = pdfView
    pdfViewGeneration = generation
    pdfZoomObserver = NotificationCenter.default.addObserver(forName: .PDFViewScaleChanged, object: pdfView,
      queue: .main) { [weak self, weak pdfView] _ in
      guard let self, let pdfView, self.isCurrent(generation), self.pdfView === pdfView else { return }
      self.emitZoomState()
    }
    pdfView.layoutIfNeeded()
    if options.initialZoom != 1 {
      pdfView.autoScales = false
      pdfView.scaleFactor = min(pdfView.maxScaleFactor, max(pdfView.minScaleFactor, options.initialZoom))
    }
    pdfDocumentView = documentView
    pdfDocument = document
    if let page = document.page(at: max(0, min(document.pageCount - 1, Int(options.initialPage) - 1))) {
      pdfView.go(to: page)
    }
    documentView.reportCurrentPage()

    let attributes = document.documentAttributes ?? [:]
    let nextMetadata = ViewerMetadata(
      format: .pdf,
      displayName: source.displayName.isEmpty ? "Document.pdf" : source.displayName,
      mimeType: source.mimeType.isEmpty ? "application/pdf" : source.mimeType,
      fileSizeBytes: fileSize,
      title: attributes[PDFDocumentAttribute.titleAttribute] as? String ?? "",
      author: attributes[PDFDocumentAttribute.authorAttribute] as? String ?? "",
      pageCount: Double(document.pageCount),
      worksheetCount: 0,
      slideCount: 0,
      isEncrypted: document.isEncrypted
    )
    let nextCapabilities = ViewerCapabilities(
      paginated: true,
      searchable: true,
      selectable: copyingPermitted,
      zoomable: true,
      encrypted: document.isEncrypted,
      passwordRequired: false,
      encryptionSupported: true,
      copyingPermitted: copyingPermitted,
      supportsThumbnails: true,
      supportsTextReflow: false,
      supportsWorksheets: false,
      supportsCellSelection: false,
      supportsCharts: false,
      supportsSlides: false,
      supportsSpeakerNotes: false,
      supportsPresentationMode: false,
      supportsAnimations: false
    )
    finishReady(sessionId, nextMetadata, nextCapabilities, generation: generation)
  }

  private func handlePDFLink(
    sender: PDFView,
    url: URL,
    generation: Int,
    allowExternalLinks: Bool
  ) {
    guard isCurrent(generation), sender === pdfView else { return }
    // Implementing this delegate replaces PDFKit's default URL opener. The
    // package never opens an external destination itself; an opted-in host can
    // inspect the event and decide what to do outside the viewer.
    emitExternalLink(url, allowExternalLinks: allowExternalLinks)
  }

  private func emitExternalLink(
    _ url: URL,
    allowExternalLinks: Bool? = nil
  ) {
    guard allowExternalLinks ?? currentLoadOptions().allowExternalLinks,
          let scheme = url.scheme?.lowercased(),
          ["http", "https", "mailto", "tel"].contains(scheme),
          url.absoluteString.utf8.count <= 8_192,
          !url.absoluteString.unicodeScalars.contains(where: {
            CharacterSet.controlCharacters.contains($0)
          })
    else { return }
    onLinkPress?(LinkPressEvent(uri: url.absoluteString, external: true))
  }

  private func acceptText(
    _ document: NitroTextDocument,
    format: ResolvedFormat,
    source: NativeFileViewerSource,
    fileSize: Double,
    sessionId: String,
    generation: Int,
    options: ViewerOptions
  ) {
    let interactionPolicy = NitroTextInteractionPolicy(
      copyingPermitted: options.allowCopy,
      externalLinksPermitted: options.allowExternalLinks,
      containsLinks: document.containsLinks
    )
    DispatchQueue.main.async { [weak self] in
      guard let self, self.isCurrent(generation) else { return }
      let textView = NitroPolicyTextView(frame: self.container.bounds)
      textView.copyingPermitted = interactionPolicy.enablesCopyAction
      textView.attributedText = document.rendered(
        baseFont: UIFont.preferredFont(forTextStyle: .body),
        textScale: CGFloat(options.textScale)
      )
      textView.isEditable = false
      textView.isSelectable = interactionPolicy.enablesSelection
      let linkDelegate = NitroTextLinkDelegate { [weak self] url in
        guard let self, self.isCurrent(generation) else { return }
        self.emitExternalLink(url, allowExternalLinks: options.allowExternalLinks)
      }
      textView.delegate = linkDelegate
      self.textLinkDelegate = linkDelegate
      textView.adjustsFontForContentSizeCategory = true
      textView.textContainer.widthTracksTextView = options.wrapText
      textView.alwaysBounceHorizontal = !options.wrapText
      textView.showsHorizontalScrollIndicator = !options.wrapText
      textView.backgroundColor = .systemBackground
      textView.dataDetectorTypes = []
      self.container.show(textView)
      self.textView = textView
      self.textZoom = 1
      self.setTextZoom(options.initialZoom, in: textView)

      let nextMetadata = ViewerMetadata(
        format: format,
        displayName: source.displayName,
        mimeType: source.mimeType,
        fileSizeBytes: fileSize,
        title: "",
        author: "",
        pageCount: 0,
        worksheetCount: 0,
        slideCount: 0,
        isEncrypted: false
      )
      let nextCapabilities = ViewerCapabilities(
        paginated: false,
        searchable: true,
        selectable: options.allowCopy,
        zoomable: true,
        encrypted: false,
        passwordRequired: false,
        encryptionSupported: false,
        copyingPermitted: options.allowCopy,
        supportsThumbnails: false,
        supportsTextReflow: true,
        supportsWorksheets: false,
        supportsCellSelection: false,
        supportsCharts: false,
        supportsSlides: false,
        supportsSpeakerNotes: false,
        supportsPresentationMode: false,
        supportsAnimations: false
      )
      self.finishReady(sessionId, nextMetadata, nextCapabilities, generation: generation)
    }
  }

  private func acceptPagedText(
    _ document: PagedTextDocument,
    format: ResolvedFormat,
    source: NativeFileViewerSource,
    fileSize: Double,
    sessionId: String,
    generation: Int,
    options: ViewerOptions
  ) {
    DispatchQueue.main.async { [weak self] in
      guard let self, self.isCurrent(generation) else {
        document.close()
        return
      }
      let content = NitroPagedTextView(
        document: document,
        maxCacheBytes: Int(options.maxCacheBytes),
        allowCopy: options.allowCopy,
        wrapText: options.wrapText,
        textScale: options.textScale
      )
      self.pagedTextDocument = document
      self.pagedTextView = content
      content.setZoom(options.initialZoom)
      self.pagedTextSearchResults.removeAll(keepingCapacity: false)
      self.pagedTextSearchIndex = -1
      self.pagedTextSearchTotal = 0
      self.pagedTextSearchQuery = ""
      self.container.show(content)
      let metadata = ViewerMetadata(
        format: format,
        displayName: source.displayName,
        mimeType: source.mimeType,
        fileSizeBytes: fileSize,
        title: "",
        author: "",
        pageCount: 0,
        worksheetCount: 0,
        slideCount: 0,
        isEncrypted: false
      )
      let capabilities = ViewerCapabilities(
        paginated: false,
        searchable: true,
        selectable: options.allowCopy,
        zoomable: true,
        encrypted: false,
        passwordRequired: false,
        encryptionSupported: false,
        copyingPermitted: options.allowCopy,
        supportsThumbnails: false,
        supportsTextReflow: true,
        supportsWorksheets: false,
        supportsCellSelection: false,
        supportsCharts: false,
        supportsSlides: false,
        supportsSpeakerNotes: false,
        supportsPresentationMode: false,
        supportsAnimations: false
      )
      self.finishReady(sessionId, metadata, capabilities, generation: generation)
    }
  }

  private func showDelimited(
    _ document: DelimitedTextDocument,
    format: ResolvedFormat,
    source: NativeFileViewerSource,
    fileSize: Double,
    sessionId: String,
    generation: Int,
    options: ViewerOptions
  ) {
    DispatchQueue.main.async { [weak self] in
      guard let self, self.isCurrent(generation) else {
        document.close()
        return
      }
      let grid = DelimitedGridView(
        frame: self.container.bounds,
        document: document,
        maxCacheBytes: Int(options.maxCacheBytes)
      ) { [weak self] row, column, value in
        guard
          let self,
          self.isCurrent(generation),
          self.delimitedDocument === document
        else { return }
        let formula = value.first.map { "=+-@".contains($0) } == true ? value : ""
        self.onCellSelect?(CellSelectEvent(
          worksheet: "Sheet1",
          reference: self.cellReference(row: row, column: column),
          displayValue: value,
          formula: formula
        ))
      }
      grid.onZoomChange = { [weak self, weak grid] in
        guard let self, let grid, self.isCurrent(generation), self.delimitedGrid === grid else { return }
        self.emitZoomState()
      }
      self.delimitedDocument = document
      self.delimitedGrid = grid
      grid.setZoom(options.initialZoom)
      self.container.show(grid)
      let metadata = ViewerMetadata(
        format: format,
        displayName: source.displayName,
        mimeType: source.mimeType,
        fileSizeBytes: fileSize,
        title: "",
        author: "",
        pageCount: 0,
        worksheetCount: 1,
        slideCount: 0,
        isEncrypted: false
      )
      let capabilities = ViewerCapabilities(
        paginated: false,
        searchable: true,
        selectable: false,
        zoomable: true,
        encrypted: false,
        passwordRequired: false,
        encryptionSupported: false,
        copyingPermitted: false,
        supportsThumbnails: false,
        supportsTextReflow: false,
        supportsWorksheets: true,
        supportsCellSelection: true,
        supportsCharts: false,
        supportsSlides: false,
        supportsSpeakerNotes: false,
        supportsPresentationMode: false,
        supportsAnimations: false
      )
      self.finishReady(sessionId, metadata, capabilities, generation: generation)
      if self.isCurrent(generation) {
        self.onWorksheetChange?(WorksheetChangeEvent(index: 0, name: "Sheet1", worksheetCount: 1))
      }
    }
  }

  private func requestPassword(
    reason: PasswordRequestReason,
    format: ResolvedFormat,
    generation: Int,
    options: ViewerOptions
  ) {
    guard isCurrent(generation) else { return }
    cancelLoadWatchdog(sessionId: passwordSessionId)
    let requestId = UUID().uuidString
    passwordRequestId = requestId
    passwordReason = reason
    let event = PasswordRequiredEvent(
      requestId: requestId,
      format: format,
      attempt: Double(passwordAttempt),
      reason: reason
    )
    if reason == .passwordRejected {
      onPasswordRejected?(event)
    } else {
      onPasswordRequired?(event)
    }
    guard isCurrent(generation) else { return }

    stateLock.withLock {
      capabilities = ViewerCapabilities(
        paginated: true,
        searchable: false,
        selectable: false,
        zoomable: false,
        encrypted: true,
        passwordRequired: true,
        encryptionSupported: true,
        copyingPermitted: false,
        supportsThumbnails: false,
        supportsTextReflow: false,
        supportsWorksheets: false,
        supportsCellSelection: false,
        supportsCharts: false,
        supportsSlides: false,
        supportsSpeakerNotes: false,
        supportsPresentationMode: false,
        supportsAnimations: false
      )
    }

    if options.passwordPrompt == .native {
      presentPasswordPrompt(requestId: requestId, rejected: reason == .passwordRejected)
    }
  }

  private func presentPasswordPrompt(requestId: String, rejected: Bool) {
    guard let presenter = container.nearestViewController else { return }
    let alert = UIAlertController(
      title: "Password required",
      message: rejected ? "That password was not accepted." : "Enter the document password.",
      preferredStyle: .alert
    )
    alert.addTextField { field in
      field.accessibilityIdentifier = "password-input"
      field.accessibilityLabel = "Document password"
      field.isSecureTextEntry = true
      field.textContentType = .password
      field.autocorrectionType = .no
      field.autocapitalizationType = .none
    }
    alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { [weak self] _ in
      try? self?.cancelPasswordRequest(requestId: requestId)
    })
    alert.addAction(UIAlertAction(title: "Open", style: .default) { [weak self, weak alert] _ in
      let field = alert?.textFields?.first
      let password = field?.text ?? ""
      field?.text = nil
      try? self?.providePassword(requestId: requestId, password: password)
    })
    presenter.present(alert, animated: true)
  }

  private func validatePassword(requestId: String, password: String) {
    guard passwordRequestId == requestId else { return }
    guard password.utf16.count <= Self.maximumPasswordLengthUTF16 else {
      emitError(
        sessionId: passwordSessionId,
        code: .securityLimitExceeded,
        message: "The password exceeds the supported length.",
        recoverable: true
      )
      return
    }

    if let context = providerPasswordContext {
      passwordRequestId = nil
      startLoadWatchdog(
        sessionId: context.sessionId,
        generation: context.generation,
        maximumMilliseconds: context.options.maxProcessingTimeMs
      )
      do {
        try openWithProvider(
          provider: context.provider,
          url: context.url,
          format: context.format,
          source: context.source,
          fileSize: context.fileSize,
          sessionId: context.sessionId,
          generation: context.generation,
          options: context.options,
          password: password
        )
      } catch let error as ViewerNativeError {
        fail(context.sessionId, context.generation, error.code, error.message)
      } catch {
        fail(context.sessionId, context.generation, .renderingFailed, "The renderer provider could not be started.")
      }
      return
    }

    guard let context = pdfPasswordContext else { return }
    passwordRequestId = nil
    let sessionId = context.sessionId
    let generation = context.generation
    let maximumMilliseconds = context.options.maxProcessingTimeMs
    startLoadWatchdog(
      sessionId: sessionId,
      generation: generation,
      maximumMilliseconds: maximumMilliseconds
    )
    loadWorkers.addOperation { [weak self] in
      guard let self, self.isCurrent(generation) else { return }
      let document = PDFDocument(url: context.url)
      let unlocked = document.map {
        !$0.isLocked || $0.unlock(withPassword: password)
      } ?? false
      DispatchQueue.main.async { [weak self] in
        guard let self, self.isCurrent(generation) else { return }
        if let document, unlocked {
          self.clearPasswordState()
          self.displayPDF(
            document,
            source: context.source,
            fileSize: context.fileSize,
            sessionId: sessionId,
            generation: generation,
            options: context.options
          )
        } else {
          self.cancelLoadWatchdog(sessionId: sessionId)
          self.passwordAttempt += 1
          if self.passwordAttempt >= Int(context.options.maximumPasswordAttemptsPerSession) {
            self.clearPasswordState()
            self.emitError(
              sessionId: sessionId,
              code: .passwordRejected,
              message: "The password attempt limit for this viewer session was reached.",
              recoverable: true
            )
          } else {
            self.requestPassword(
              reason: .passwordRejected,
              format: .pdf,
              generation: generation,
              options: context.options
            )
          }
        }
      }
    }
  }

  private func performSearch(_ query: String) {
    clearSearchOnMain()
    currentQuery = query
    guard !query.isEmpty else { return }

    if let delimitedDocument {
      searchDelimited(delimitedDocument, query: query, generation: currentGeneration())
      return
    }

    if let pagedTextDocument {
      searchPagedText(pagedTextDocument, query: query, generation: currentGeneration())
      return
    }

    if let document = pdfDocument {
      pdfSearchResults = document.findString(query, withOptions: .caseInsensitive)
      searchIndex = pdfSearchResults.isEmpty ? -1 : 0
      if searchIndex >= 0 {
        let selection = pdfSearchResults[searchIndex]
        pdfView?.setCurrentSelection(selection, animate: true)
        pdfView?.go(to: selection)
      }
      emitSearchResult()
      return
    }

    guard let textView else { return }
    let text = textView.text as NSString
    var location = 0
    while location < text.length {
      let range = text.range(
        of: query,
        options: .caseInsensitive,
        range: NSRange(location: location, length: text.length - location)
      )
      guard range.location != NSNotFound else { break }
      textSearchTotal += 1
      if textSearchResults.count < 10_000 { textSearchResults.append(range) }
      location = max(NSMaxRange(range), location + 1)
    }
    if let range = textSearchResults.first {
      textView.selectedRange = range
      textView.scrollRangeToVisible(range)
      searchIndex = 0
      emitTextSearchResult()
    } else {
      onSearchResult?(SearchResultEvent(query: query, current: 0, total: 0))
    }
  }

  private func moveSearch(by offset: Int) {
    if !delimitedSearchResults.isEmpty {
      delimitedSearchIndex = (
        delimitedSearchIndex + offset + delimitedSearchResults.count
      ) % delimitedSearchResults.count
      let result = delimitedSearchResults[delimitedSearchIndex]
      delimitedGrid?.goTo(row: result.row, column: result.column)
      onSearchResult?(SearchResultEvent(
        query: delimitedSearchQuery,
        current: Double(delimitedSearchIndex + 1),
        total: Double(delimitedSearchTotal)
      ))
      return
    }
    if !textSearchResults.isEmpty {
      searchIndex = (searchIndex + offset + textSearchResults.count) % textSearchResults.count
      let range = textSearchResults[searchIndex]
      textView?.selectedRange = range
      textView?.scrollRangeToVisible(range)
      emitTextSearchResult()
      return
    }
    if !pagedTextSearchResults.isEmpty {
      pagedTextSearchIndex = (
        pagedTextSearchIndex + offset + pagedTextSearchResults.count
      ) % pagedTextSearchResults.count
      pagedTextView?.setSearchResults(
        pagedTextSearchResults,
        currentIndex: pagedTextSearchIndex
      )
      onSearchResult?(SearchResultEvent(
        query: pagedTextSearchQuery,
        current: Double(pagedTextSearchIndex + 1),
        total: Double(pagedTextSearchTotal)
      ))
      return
    }
    guard !pdfSearchResults.isEmpty else { return }
    searchIndex = (searchIndex + offset + pdfSearchResults.count) % pdfSearchResults.count
    let selection = pdfSearchResults[searchIndex]
    pdfView?.setCurrentSelection(selection, animate: true)
    pdfView?.go(to: selection)
    emitSearchResult()
  }

  private func emitSearchResult() {
    onSearchResult?(SearchResultEvent(
      query: currentQuery,
      current: searchIndex < 0 ? 0 : Double(searchIndex + 1),
      total: Double(pdfSearchResults.count)
    ))
  }

  private func emitTextSearchResult() {
    onSearchResult?(SearchResultEvent(
      query: currentQuery,
      current: searchIndex < 0 ? 0 : Double(searchIndex + 1),
      total: Double(textSearchTotal)
    ))
  }

  private func clearSearchOnMain() {
    pdfView?.clearSelection()
    pdfSearchResults.removeAll(keepingCapacity: false)
    textSearchResults.removeAll(keepingCapacity: false)
    textSearchTotal = 0
    textView?.selectedRange = NSRange(location: 0, length: 0)
    searchIndex = -1
    currentQuery = ""
    delimitedSearchResults.removeAll(keepingCapacity: false)
    delimitedSearchIndex = -1
    delimitedSearchQuery = ""
    delimitedSearchTotal = 0
    pagedTextSearchResults.removeAll(keepingCapacity: false)
    pagedTextSearchIndex = -1
    pagedTextSearchTotal = 0
    pagedTextSearchQuery = ""
    pagedTextView?.setSearchResults([], currentIndex: -1)
  }

  private func searchPagedText(
    _ document: PagedTextDocument,
    query: String,
    generation: Int
  ) {
    let maximumProcessingTime = Int(currentLoadOptions().maxProcessingTimeMs)
    pagedTextSearchQuery = query
    searchWorker.async { [weak self, weak document] in
      guard let self, let document else { return }
      do {
        let result = try document.search(
          query,
          maxProcessingTimeMilliseconds: maximumProcessingTime,
          isCancelled: {
            !self.isCurrent(generation) || self.pagedTextDocument !== document
          }
        )
        DispatchQueue.main.async { [weak self, weak document] in
          guard
            let self,
            let document,
            self.isCurrent(generation),
            self.pagedTextDocument === document,
            self.pagedTextSearchQuery == query
          else { return }
          self.pagedTextSearchResults = result.hits
          self.pagedTextSearchIndex = result.hits.isEmpty ? -1 : 0
          self.pagedTextSearchTotal = result.total
          self.pagedTextView?.setSearchResults(
            result.hits,
            currentIndex: self.pagedTextSearchIndex
          )
          self.onSearchResult?(SearchResultEvent(
            query: query,
            current: result.hits.isEmpty ? 0 : 1,
            total: Double(result.total)
          ))
        }
      } catch PagedTextError.timeout {
        DispatchQueue.main.async { [weak self] in
          guard let self, self.isCurrent(generation) else { return }
          self.emitError(
            sessionId: self.activeSessionId,
            code: .parsingTimeout,
            message: "Text search exceeded maxProcessingTimeMs.",
            recoverable: true
          )
        }
      } catch PagedTextError.cancelled {
        return
      } catch {
        DispatchQueue.main.async { [weak self] in
          guard let self, self.isCurrent(generation) else { return }
          self.emitError(
            sessionId: self.activeSessionId,
            code: .renderingFailed,
            message: "Text search failed.",
            recoverable: true
          )
        }
      }
    }
  }

  private func searchDelimited(
    _ document: DelimitedTextDocument,
    query: String,
    generation: Int
  ) {
    delimitedSearchQuery = query
    searchWorker.async { [weak self, weak document] in
      guard let self, let document else { return }
      var results: [(row: Int, column: Int)] = []
      results.reserveCapacity(128)
      var total = 0
      for row in 0..<document.rowCount {
        guard self.isCurrent(generation) else { return }
        guard let values = try? document.readRow(row) else { return }
        for (column, value) in values.enumerated()
        where value.localizedCaseInsensitiveContains(query) {
          total += 1
          if results.count < 10_000 { results.append((row, column)) }
        }
      }
      DispatchQueue.main.async { [weak self, weak document] in
        guard
          let self,
          let document,
          self.isCurrent(generation),
          self.delimitedDocument === document,
          self.delimitedSearchQuery == query
        else { return }
        self.delimitedSearchResults = results
        self.delimitedSearchIndex = results.isEmpty ? -1 : 0
        self.delimitedSearchTotal = total
        if let first = results.first {
          self.delimitedGrid?.goTo(row: first.row, column: first.column)
        }
        self.onSearchResult?(SearchResultEvent(
          query: query,
          current: results.isEmpty ? 0 : 1,
          total: Double(total)
        ))
      }
    }
  }

  private func finishReady(
    _ sessionId: String,
    _ metadata: ViewerMetadata,
    _ capabilities: ViewerCapabilities,
    generation: Int
  ) {
    guard isCurrent(generation) else { return }
    cancelLoadWatchdog(sessionId: sessionId)
    stateLock.withLock {
      self.metadata = metadata
      self.capabilities = capabilities
    }
    emitProgress(sessionId, .ready, 1, generation: generation)
    if isCurrent(generation) {
      onReady?(ReadyEvent(
        sessionId: sessionId,
        metadata: metadata,
        capabilities: capabilities
      ))
      if isCurrent(generation) { emitZoomState() }
    }
  }

  private func fail(
    _ sessionId: String,
    _ generation: Int,
    _ code: ViewerErrorCode,
    _ message: String,
    expectedRendererSession: (any NitroRendererSession)? = nil
  ) {
    DispatchQueue.main.async { [weak self] in
      guard let self, self.isCurrent(generation),
            viewerFailureMatchesRenderer(expectedRendererSession, current: self.providerSession,
              sessionId: sessionId, activeSessionId: self.activeSessionId) else { return }
      self.cancelActiveLoad(emit: false)
      self.container.showMessage(message)
      self.emitError(
        sessionId: sessionId,
        code: code,
        message: message,
        recoverable: code != .securityLimitExceeded
      )
    }
  }

  private func emitError(
    sessionId: String,
    code: ViewerErrorCode,
    message: String,
    recoverable: Bool
  ) {
    onError?(ViewerErrorEvent(
      sessionId: sessionId,
      code: code,
      message: message,
      recoverable: recoverable
    ))
  }

  private func emitProgress(
    _ sessionId: String,
    _ stage: LoadingStage,
    _ progress: Double,
    generation: Int
  ) {
    let event = ProgressEvent(
      sessionId: sessionId,
      stage: stage,
      progress: progress
    )
    if Thread.isMainThread {
      if isCurrent(generation), activeSessionId == sessionId {
        onProgress?(event)
      }
      return
    }
    DispatchQueue.main.async { [weak self] in
      guard
        let self,
        self.isCurrent(generation),
        self.activeSessionId == sessionId
      else { return }
      self.onProgress?(event)
    }
  }

  private func localURL(for value: String) throws -> URL {
    if value.lowercased().hasPrefix("http://") || value.lowercased().hasPrefix("https://") {
      throw ViewerNativeError.invalidSource("Network URLs are forbidden.")
    }
    if value.lowercased().hasPrefix("file://") {
      guard let url = URL(string: value), url.isFileURL else {
        throw ViewerNativeError.invalidSource("The file URL is invalid.")
      }
      return url
    }
    if value.contains("://") {
      throw ViewerNativeError.invalidSource("This URI scheme is not supported on iOS.")
    }
    return URL(fileURLWithPath: value)
  }

  private func tableCacheDirectory() throws -> URL {
    guard let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first else {
      throw ViewerNativeError.invalidSource("The private cache directory is unavailable.")
    }
    return caches.appendingPathComponent("nitro-file-viewer-tables", isDirectory: true)
  }

  private func textCacheDirectory() throws -> URL {
    guard let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first else {
      throw ViewerNativeError.invalidSource("The private cache directory is unavailable.")
    }
    return caches.appendingPathComponent("nitro-file-viewer-text", isDirectory: true)
  }

  private func parseCellReference(_ value: String) -> (row: Int, column: Int)? {
    let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
    let scalars = Array(trimmed.unicodeScalars)
    var index = 0
    var column = 0
    while index < scalars.count, (65...90).contains(scalars[index].value) {
      guard column <= (Int.max - 26) / 26 else { return nil }
      column = column * 26 + Int(scalars[index].value - 64)
      index += 1
    }
    guard index > 0, index < scalars.count else { return nil }
    let rowText = String(String.UnicodeScalarView(scalars[index...]))
    guard let row = Int(rowText), row > 0 else { return nil }
    return (row - 1, column - 1)
  }

  private func cellReference(row: Int, column: Int) -> String {
    var value = column + 1
    var scalars: [UnicodeScalar] = []
    while value > 0 {
      scalars.append(UnicodeScalar(65 + (value - 1) % 26)!)
      value = (value - 1) / 26
    }
    return String(String.UnicodeScalarView(scalars.reversed())) + String(row + 1)
  }

  private func decodeText(_ data: Data, encoding: TextEncoding) throws -> String {
    let stringEncoding: String.Encoding
    switch encoding {
    case .utf8: stringEncoding = .utf8
    case .utf16le: stringEncoding = .utf16LittleEndian
    case .utf16be: stringEncoding = .utf16BigEndian
    case .windows1252: stringEncoding = .windowsCP1252
    case .iso88591: stringEncoding = .isoLatin1
    }
    guard let decoded = String(data: data, encoding: stringEncoding) else {
      throw ViewerNativeError.corrupted("The text does not match the configured encoding.")
    }
    return decoded
  }

  private func addLineNumbers(to text: String) -> String {
    text.split(separator: "\n", omittingEmptySubsequences: false)
      .enumerated()
      .map { index, line in "\(index + 1)\t\(line)" }
      .joined(separator: "\n")
  }

  private func registerLifecycleObservers() {
    let center = NotificationCenter.default
    lifecycleObservers = [
      center.addObserver(
        forName: UIApplication.didEnterBackgroundNotification,
        object: nil,
        queue: .main
      ) { [weak self] _ in
        self?.applicationDidEnterBackground()
      },
      center.addObserver(
        forName: UIApplication.willEnterForegroundNotification,
        object: nil,
        queue: .main
      ) { [weak self] _ in
        self?.applicationWillEnterForeground()
      },
      center.addObserver(
        forName: UIApplication.didReceiveMemoryWarningNotification,
        object: nil,
        queue: .main
      ) { [weak self] _ in
        self?.purgeTransientCaches()
      },
    ]
  }

  private func applicationDidEnterBackground() {
    pdfDocumentView?.applicationDidEnterBackground()
    purgeTransientCaches()
  }

  private func applicationWillEnterForeground() {
    applyAppearance()
    pdfDocumentView?.applicationWillEnterForeground()
    pagedTextView?.restoreAfterBackground()
    delimitedGrid?.restoreAfterBackground()
  }

  private func purgeTransientCaches() {
    providerSession?.clearTemporaryData()
    pagedTextView?.purgeCaches()
    delimitedGrid?.purgeCaches()
  }

  private static func sourcesMatch(
    _ lhs: NativeFileViewerSource,
    _ rhs: NativeFileViewerSource
  ) -> Bool {
    lhs.uri == rhs.uri &&
      lhs.type == rhs.type &&
      lhs.displayName == rhs.displayName &&
      lhs.mimeType == rhs.mimeType
  }

  private static func validateSourceInput(_ source: NativeFileViewerSource) throws {
    guard !source.uri.isEmpty else {
      throw ViewerNativeError.invalidSource("The local source URI is empty.")
    }
    guard !source.uri.utf16.contains(0),
          !source.displayName.utf16.contains(0),
          !source.mimeType.utf16.contains(0) else {
      throw ViewerNativeError.invalidSource("The local source contains an invalid NUL character.")
    }
    guard source.uri.utf16.count <= maximumSourceURILengthUTF16,
          source.displayName.utf16.count <= maximumDisplayNameLengthUTF16,
          source.mimeType.utf16.count <= maximumMIMETypeLengthUTF16 else {
      throw ViewerNativeError.securityLimit("The local source metadata exceeds a supported length.")
    }
  }

  private static func validateImperativeInput(
    _ value: String,
    name: String,
    maximumLengthUTF16: Int,
    allowEmpty: Bool
  ) throws {
    guard allowEmpty || !value.isEmpty else {
      throw ViewerNativeError.securityLimit("The \(name) must not be empty.")
    }
    guard !value.utf16.contains(0) else {
      throw ViewerNativeError.securityLimit("The \(name) contains an invalid NUL character.")
    }
    guard value.utf16.count <= maximumLengthUTF16 else {
      throw ViewerNativeError.securityLimit("The \(name) exceeds the supported length.")
    }
  }

  private static func validateOneBasedPosition(_ value: Double, name: String) throws {
    guard value.isFinite,
          value.rounded() == value,
          value >= 1,
          value <= Double(maximumNativeInteger) else {
      throw ViewerNativeError.securityLimit("The \(name) must be a supported positive integer.")
    }
  }

  private func cancelActiveLoad(
    emit: Bool,
    invalidateGeneration: Bool = true
  ) {
    scheduledLoad?.cancel()
    scheduledLoad = nil
    cancelLoadWatchdog()
    loadWorkers.cancelAllOperations()
    if invalidateGeneration { loadGeneration.invalidate() }
    let previousSession = activeSessionId
    stateLock.withLock {
      providerTask?.cancel()
      providerTask = nil
    }
    providerSession?.close()
    providerSession = nil
    stateLock.withLock { activeOptions = nil }
    clearPasswordState()
    clearSearchOnMain()
    pdfDocument = nil
    if let pdfZoomObserver { NotificationCenter.default.removeObserver(pdfZoomObserver) }
    pdfZoomObserver = nil
    pdfView = nil
    pdfViewGeneration = nil
    pdfDocumentView = nil
    pdfLinkDelegate = nil
    textView = nil
    textZoom = 1
    textLinkDelegate = nil
    pagedTextView?.close()
    pagedTextView = nil
    pagedTextDocument?.close()
    pagedTextDocument = nil
    pagedTextSearchResults.removeAll(keepingCapacity: false)
    pagedTextSearchIndex = -1
    pagedTextSearchTotal = 0
    pagedTextSearchQuery = ""
    delimitedGrid?.close()
    delimitedGrid = nil
    delimitedDocument?.close()
    delimitedDocument = nil
    stopSecurityScopedAccess()
    stateLock.withLock {
      metadata = Self.emptyMetadata
      capabilities = Self.emptyCapabilities
    }
    if emit {
      container.showMessage("Loading cancelled")
      emitError(
        sessionId: previousSession,
        code: .cancelled,
        message: "Document loading was cancelled.",
        recoverable: true
      )
    }
  }

  private func clearPasswordState() {
    passwordRequestId = nil
    passwordAttempt = 0
    passwordReason = .passwordRequired
    pdfPasswordContext = nil
    providerPasswordContext = nil
  }

  private func currentLoadOptions() -> ViewerOptions {
    stateLock.withLock { activeOptions ?? options }
  }

  private func isCurrent(_ generation: Int) -> Bool {
    loadGeneration.isCurrent(generation)
  }

  private func currentGeneration() -> Int {
    loadGeneration.current()
  }

  private func startLoadWatchdog(
    sessionId: String,
    generation: Int,
    maximumMilliseconds: Double
  ) {
    loadWatchdog.arm(
      sessionId: sessionId,
      maximumMilliseconds: maximumMilliseconds
    ) { [weak self] in
      guard let self, self.isCurrent(generation) else { return }
      self.cancelActiveLoad(emit: false)
      let message = "Document parsing exceeded maxProcessingTimeMs. The parser worker was abandoned."
      self.container.showMessage(message)
      self.emitError(
        sessionId: sessionId,
        code: .parsingTimeout,
        message: message,
        recoverable: true
      )
    }
  }

  private func cancelLoadWatchdog(sessionId: String? = nil) {
    loadWatchdog.cancel(sessionId: sessionId)
  }

  private static func configurePDFDisplayMode(_ mode: PdfDisplayMode, in pdfView: PDFView) {
    if mode == .singlePage {
      pdfView.displayMode = .singlePage
      pdfView.displayDirection = .horizontal
      pdfView.usePageViewController(true, withViewOptions: [
        UIPageViewController.OptionsKey.interPageSpacing: 8
      ])
    } else {
      pdfView.usePageViewController(false, withViewOptions: nil)
      pdfView.displayMode = .singlePageContinuous
      pdfView.displayDirection = .vertical
    }
  }

  private func applyAppearance() {
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      let style: UIUserInterfaceStyle
      switch self.options.theme {
      case .light: style = .light
      case .dark: style = .dark
      case .system: style = .unspecified
      }
      self.container.overrideUserInterfaceStyle = style

      guard let pdf = self.pdfView, let document = self.pdfDocument,
            let generation = self.pdfViewGeneration, self.isCurrent(generation),
            pdf.document === document else { return }
      let mode = self.options.pdfDisplayMode
      let displayMode: PDFDisplayMode = mode == .singlePage ? .singlePage : .singlePageContinuous
      guard pdf.displayMode != displayMode else { return }
      let page = pdf.currentPage
      let autoScales = pdf.autoScales
      let scaleFactor = pdf.scaleFactor

      Self.configurePDFDisplayMode(mode, in: pdf)
      pdf.autoScales = autoScales
      pdf.layoutIfNeeded()
      if !autoScales {
        pdf.scaleFactor = min(pdf.maxScaleFactor, max(pdf.minScaleFactor, scaleFactor))
      }
      if let page { pdf.go(to: page) }
      self.pdfDocumentView?.reportCurrentPage()
      self.emitZoomState()
    }
  }

  private func acquireSecurityScopedAccess(to url: URL, generation: Int) -> Bool {
    let started = url.startAccessingSecurityScopedResource()
    let retained = stateLock.withLock { () -> Bool in
      guard loadGeneration.isCurrent(generation) else { return false }
      if started { activeSecurityScopedAccess = (url, generation) }
      return true
    }
    if started && !retained { url.stopAccessingSecurityScopedResource() }
    return retained
  }

  private func stopSecurityScopedAccess() {
    let access = stateLock.withLock { () -> (url: URL, generation: Int)? in
      defer { activeSecurityScopedAccess = nil }
      return activeSecurityScopedAccess
    }
    access?.url.stopAccessingSecurityScopedResource()
  }

  private static let emptyMetadata = ViewerMetadata(
    format: .txt,
    displayName: "",
    mimeType: "",
    fileSizeBytes: 0,
    title: "",
    author: "",
    pageCount: 0,
    worksheetCount: 0,
    slideCount: 0,
    isEncrypted: false
  )

  private static let emptyCapabilities = ViewerCapabilities(
    paginated: false,
    searchable: false,
    selectable: false,
    zoomable: false,
    encrypted: false,
    passwordRequired: false,
    encryptionSupported: false,
    copyingPermitted: false,
    supportsThumbnails: false,
    supportsTextReflow: false,
    supportsWorksheets: false,
    supportsCellSelection: false,
    supportsCharts: false,
    supportsSlides: false,
    supportsSpeakerNotes: false,
    supportsPresentationMode: false,
    supportsAnimations: false
  )
}

private final class NitroPolicyPDFView: PDFView {
  var copyingPermitted = false

  override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
    guard copyingPermitted else { return false }
    return super.canPerformAction(action, withSender: sender)
  }

  override func copy(_ sender: Any?) {
    guard copyingPermitted else { return }
    super.copy(sender)
  }
}

private final class NitroPDFLinkDelegate: NSObject, PDFViewDelegate {
  private let handler: (PDFView, URL) -> Void

  init(handler: @escaping (PDFView, URL) -> Void) {
    self.handler = handler
  }

  func pdfViewWillClick(onLink sender: PDFView, with url: URL) {
    handler(sender, url)
  }
}

private final class NitroTextLinkDelegate: NSObject, UITextViewDelegate {
  private let handler: (URL) -> Void

  init(handler: @escaping (URL) -> Void) {
    self.handler = handler
  }

  func textView(
    _ textView: UITextView,
    shouldInteractWith url: URL,
    in characterRange: NSRange,
    interaction: UITextItemInteraction
  ) -> Bool {
    handler(url)
    return false
  }

  @available(iOS 17.0, *)
  func textView(
    _ textView: UITextView,
    primaryActionFor textItem: UITextItem,
    defaultAction: UIAction
  ) -> UIAction? {
    guard case .link(let link) = textItem.content else { return nil }
    return UIAction { [handler] _ in handler(link) }
  }

  @available(iOS 17.0, *)
  func textView(
    _ textView: UITextView,
    menuConfigurationFor textItem: UITextItem,
    defaultMenu: UIMenu
  ) -> UITextItem.MenuConfiguration? {
    nil
  }
}

private final class NitroPolicyTextView: UITextView {
  var copyingPermitted = false

  override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
    if action == #selector(copy(_:)) {
      return copyingPermitted && super.canPerformAction(action, withSender: sender)
    }
    if !copyingPermitted,
       [#selector(cut(_:)), #selector(paste(_:)), #selector(select(_:)), #selector(selectAll(_:))]
         .contains(action)
    {
      return false
    }
    return super.canPerformAction(action, withSender: sender)
  }

  override func copy(_ sender: Any?) {
    guard copyingPermitted else { return }
    super.copy(sender)
  }
}

private enum ViewerNativeError: Error {
  case invalidSource(String)
  case securityLimit(String)
  case corrupted(String)
  case unsupported(String)
  case worksheetNotFound(String)

  var code: ViewerErrorCode {
    switch self {
    case .invalidSource: return .invalidSource
    case .securityLimit: return .securityLimitExceeded
    case .corrupted: return .corruptedDocument
    case .unsupported: return .unsupportedFormat
    case .worksheetNotFound: return .worksheetNotFound
    }
  }

  var message: String {
    switch self {
    case .invalidSource(let value),
         .securityLimit(let value),
         .corrupted(let value),
         .unsupported(let value),
         .worksheetNotFound(let value):
      return value
    }
  }
}

private struct ProviderPasswordContext {
  let provider: any NitroDocumentRendererProvider
  let url: URL
  let format: ResolvedFormat
  let source: NativeFileViewerSource
  let fileSize: Double
  let sessionId: String
  let generation: Int
  let options: ViewerOptions
}

private struct PdfPasswordContext {
  let url: URL
  let source: NativeFileViewerSource
  let fileSize: Double
  let sessionId: String
  let generation: Int
  let options: ViewerOptions
}

private extension NitroRendererProgressStage {
  var loadingStage: LoadingStage {
    switch self {
    case .decrypting: return .decrypting
    case .parsing: return .parsing
    case .layingOut: return .layingOut
    case .rendering: return .rendering
    }
  }
}

private extension NSLock {
  func withLock<T>(_ body: () -> T) -> T {
    lock()
    defer { unlock() }
    return body()
  }
}

private extension UIView {
  var nearestViewController: UIViewController? {
    var candidate: UIResponder? = self
    while let next = candidate?.next {
      if let controller = next as? UIViewController { return controller }
      candidate = next
    }
    return nil
  }
}
