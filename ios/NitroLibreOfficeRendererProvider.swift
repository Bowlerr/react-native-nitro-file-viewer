import Foundation
import UIKit

private let libreOfficeFormats: Set<String> = [
  "doc", "docx", "rtf", "odt",
  "xls", "xlsx", "ods",
  "ppt", "pptx", "pps", "ppsx", "odp",
]

private struct NitroLibreOfficeSearchHit {
  let part: Int
  let rectangles: [CGRect]
}

private struct NitroLibreOfficeCellSelection {
  let address: String
  let displayValue: String
  let formula: String
  let rectangle: CGRect
  let linkUri: String
}

private struct NitroLibreOfficeTextSelection {
  let text: String
  let rectangles: [CGRect]
}

struct NitroLibreOfficePartDescriptor {
  let enginePart: Int
  let name: String
  let visible: Bool
  let rightToLeft: Bool
  let masterPageCount: Int
  let mode: Int
}

private func resolveLibreOfficeWorksheetTarget(
  _ indexOrName: String,
  parts: [NitroLibreOfficePartDescriptor]
) -> Int? {
  if let index = Int(indexOrName) {
    return parts.first { $0.enginePart == index }?.enginePart
  }
  if let exact = parts.first(where: { $0.name == indexOrName }) {
    return exact.enginePart
  }
  return parts.first {
    $0.name.caseInsensitiveCompare(indexOrName) == .orderedSame
  }?.enginePart
}

private func adjacentVisibleLibreOfficePart(
  currentPart: Int,
  direction: Int,
  parts: [NitroLibreOfficePartDescriptor]
) -> Int? {
  if direction > 0 {
    return parts.first { $0.visible && $0.enginePart > currentPart }?.enginePart
  }
  if direction < 0 {
    return parts.last { $0.visible && $0.enginePart < currentPart }?.enginePart
  }
  return nil
}

private func parseCellSelection(_ data: Data) -> NitroLibreOfficeCellSelection? {
  guard !data.isEmpty,
        let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
        let address = root["address"] as? String,
        let displayValue = root["displayValue"] as? String,
        let formula = root["formula"] as? String,
        let components = root["rectangle"] as? [NSNumber],
        components.count == 4 else { return nil }
  let rectangle = CGRect(
    x: components[0].doubleValue,
    y: components[1].doubleValue,
    width: components[2].doubleValue,
    height: components[3].doubleValue
  )
  guard rectangle.minX >= 0, rectangle.minY >= 0,
        rectangle.width > 0, rectangle.height > 0 else { return nil }
  return NitroLibreOfficeCellSelection(
    address: address,
    displayValue: displayValue,
    formula: formula,
    rectangle: rectangle,
    linkUri: root["linkUri"] as? String ?? ""
  )
}

private func parseTextSelection(_ data: Data) -> NitroLibreOfficeTextSelection? {
  guard !data.isEmpty,
        let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
        let text = root["text"] as? String,
        let rawRectangles = root["rectangles"] as? [[NSNumber]],
        rawRectangles.count <= 10_000 else { return nil }
  let rectangles = rawRectangles.compactMap { components -> CGRect? in
    guard components.count == 4 else { return nil }
    let rectangle = CGRect(
      x: components[0].doubleValue,
      y: components[1].doubleValue,
      width: components[2].doubleValue,
      height: components[3].doubleValue
    )
    guard rectangle.minX >= 0, rectangle.minY >= 0,
          rectangle.width > 0, rectangle.height > 0 else { return nil }
    return rectangle
  }
  guard rectangles.count == rawRectangles.count else { return nil }
  return NitroLibreOfficeTextSelection(text: text, rectangles: rectangles)
}

private func parseSearchHits(_ data: Data) -> [NitroLibreOfficeSearchHit] {
  guard !data.isEmpty,
        let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
        let selections = root["searchResultSelection"] as? [[String: Any]] else {
    return []
  }
  return selections.prefix(10_000).compactMap { selection in
    let part: Int
    if let value = selection["part"] as? NSNumber {
      part = value.intValue
    } else if let value = selection["part"] as? String, let parsed = Int(value) {
      part = parsed
    } else {
      return nil
    }
    guard part >= 0, let rawRectangles = selection["rectangles"] as? String else {
      return nil
    }
    let rectangles = rawRectangles.split(separator: ";").compactMap { value -> CGRect? in
      let components = value.split(separator: ",", omittingEmptySubsequences: false)
        .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
      guard components.count == 4,
            let x = Double(components[0]),
            let y = Double(components[1]),
            let width = Double(components[2]),
            let height = Double(components[3]),
            x >= 0, y >= 0, width > 0, height > 0 else { return nil }
      return CGRect(x: x, y: y, width: width, height: height)
    }
    return rectangles.isEmpty ? nil : NitroLibreOfficeSearchHit(
      part: part,
      rectangles: rectangles
    )
  }
}

final class NitroLibreOfficeRendererTask: NitroRendererTask {
  private let lock = NSLock()
  private var cancelled = false

  func cancel() {
    lock.lock()
    cancelled = true
    lock.unlock()
  }

  var isCancelled: Bool {
    lock.lock()
    defer { lock.unlock() }
    return cancelled
  }
}

/// Built-in, free office-family provider backed by LibreOfficeKit. It is only
/// registered when the pod was compiled with the real engine, so a normal core
/// build cannot accidentally advertise unsupported office rendering.
final class NitroLibreOfficeRendererProvider: NitroDocumentRendererProvider {
  static let shared = NitroLibreOfficeRendererProvider()

  let identifier = "builtin.libreofficekit"
  private let worker = DispatchQueue(
    label: "com.margelo.nitro.fileviewer.libreoffice.open",
    qos: .userInitiated,
    attributes: .concurrent
  )
  private let engineLock = NSLock()
  private var sharedEngine: NFVLibreOfficeEngine?
  private static let cleanupLock = NSLock()
  private static var cleanedAbandonedProfiles = false
  private static let profileRoot = FileManager.default.temporaryDirectory
    .appendingPathComponent("nitro-file-viewer-libreoffice", isDirectory: true)
  private static let profileURL = profileRoot
    .appendingPathComponent("profile", isDirectory: true)

  private static var installRootURL: URL {
    guard
      let resourceBundleURL = Bundle.main.url(
        forResource: "NitroFileViewerLibreOfficeResources",
        withExtension: "bundle"
      ),
      let resourceBundle = Bundle(url: resourceBundleURL)
    else {
      // Maintainer runtime-directory builds historically copy the engine
      // resources into the application bundle root. Preserve that verified
      // development path while the binary pod uses its namespaced bundle.
      return Bundle.main.bundleURL
    }
    return resourceBundle.bundleURL
  }

  static func installIfAvailable() {
    guard NFVLibreOfficeEngine.isCompiled else { return }
    cleanupLock.lock()
    if !cleanedAbandonedProfiles {
      try? FileManager.default.removeItem(at: profileRoot)
      cleanedAbandonedProfiles = true
    }
    cleanupLock.unlock()
    NitroRendererProviderRegistry.shared.register(shared)
  }

  func canRender(format: String) -> Bool {
    libreOfficeFormats.contains(format.lowercased())
  }

  func prepare(
    request: NitroRendererRequest,
    progress: @escaping (NitroRendererProgressStage, Double) -> Void,
    completion: @escaping (Result<any NitroRendererSession, NitroRendererError>) -> Void
  ) -> any NitroRendererTask {
    let task = NitroLibreOfficeRendererTask()
    worker.async {
      if task.isCancelled {
        completion(.failure(.cancelled))
        return
      }

      let startedAt = CFAbsoluteTimeGetCurrent()
      progress(request.password == nil ? .parsing : .decrypting, 0.25)

      do {
        do {
          try NFVLibreOfficeEngine.preflightFileURL(
            request.sourceURL,
            maxDecompressedSizeBytes: UInt64(request.maxDecompressedSizeBytes),
            maxXMLDepth: UInt32(request.maxXMLDepth),
            maxRelationshipCount: UInt32(request.maxRelationshipCount),
            maxSharedStringCount: UInt32(request.maxSharedStringCount),
            maxStyleCount: UInt32(request.maxStyleCount),
            maxFormulaCount: UInt32(request.maxFormulaCount),
            maxFormulaDepth: UInt32(request.maxFormulaRecursionDepth),
            maxRowCount: UInt32(request.maxRowCount),
            maxColumnCount: UInt32(request.maxColumnCount),
            maxPopulatedCellCount: UInt64(request.maxPopulatedCells),
            maxEmbeddedObjectCount: UInt32(request.maxEmbeddedObjectCount),
            maxDecodedImagePixels: UInt64(request.maxDecodedImagePixels),
            maxProcessingTimeMilliseconds: UInt32(request.maxProcessingTimeMilliseconds)
          )
        } catch {
          completion(.failure(Self.map(error: error as NSError)))
          return
        }
        progress(.parsing, 0.4)

        if task.isCancelled {
          completion(.failure(.cancelled))
          return
        }

        let engine: NFVLibreOfficeEngine
        switch self.engine() {
        case .success(let value):
          engine = value
        case .failure(let error):
          completion(.failure(error))
          return
        }
        progress(.parsing, 0.5)

        if task.isCancelled {
          completion(.failure(.cancelled))
          return
        }

        let hasPassword = request.password != nil
        let passwordData = request.password
          .flatMap { $0.data(using: .utf8) }
          .map { NSMutableData(data: $0) }
        defer {
          if let passwordData, passwordData.length > 0 {
            passwordData.resetBytes(in: NSRange(location: 0, length: passwordData.length))
          }
        }

        let document: NFVLibreOfficeDocument
        do {
          document = try engine.openFileURL(
            request.sourceURL,
            passwordData: passwordData,
            hasPassword: hasPassword,
            maxWorksheetCount: UInt32(request.maxWorksheetCount),
            maxRowCount: UInt32(request.maxRowCount),
            maxColumnCount: UInt32(request.maxColumnCount)
          )
        } catch {
          completion(.failure(Self.map(error: error as NSError)))
          return
        }

        if task.isCancelled {
          document.close()
          completion(.failure(.cancelled))
          return
        }

        let elapsedMilliseconds = (CFAbsoluteTimeGetCurrent() - startedAt) * 1_000
        if elapsedMilliseconds > Double(request.maxProcessingTimeMilliseconds) {
          document.close()
          completion(.failure(.parsingTimedOut("Document opening exceeded maxProcessingTimeMs.")))
          return
        }

        let info = document.info
        if let violation = Self.validate(info: info, request: request) {
          document.close()
          completion(.failure(violation))
          return
        }

        progress(.layingOut, 0.65)
        DispatchQueue.main.async {
          if task.isCancelled {
            document.close()
            completion(.failure(.cancelled))
            return
          }
          let session = NitroLibreOfficeRendererSession(
            document: document,
            engine: engine,
            info: info,
            format: request.format,
            openedWithPassword: hasPassword,
            allowCopy: request.allowCopy,
            allowExternalLinks: request.allowExternalLinks,
            maxCacheBytes: request.maxCacheBytes
          )
          progress(.rendering, 0.9)
          completion(.success(session))
        }
      } catch let error as NSError {
        completion(.failure(Self.map(error: error)))
      }
    }
    return task
  }

  /// COKit owns a process singleton and cannot be safely torn down and
  /// initialized again. Keep exactly one Objective-C/C++ owner for the app
  /// process; its bridge serializes all office operations across documents.
  private func engine() -> Result<NFVLibreOfficeEngine, NitroRendererError> {
    engineLock.lock()
    defer { engineLock.unlock() }
    if let sharedEngine {
      return .success(sharedEngine)
    }

    let fileManager = FileManager.default
    do {
      try fileManager.createDirectory(at: Self.profileURL, withIntermediateDirectories: true)
    } catch {
      return .failure(
        .renderingFailed("The offline document renderer could not create its private profile.")
      )
    }
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    var root = Self.profileRoot
    try? root.setResourceValues(values)

    // A custom profile makes each process launch independent and disposable.
    // LibreOffice's non-null-profile bootstrap derives BRAND_BASE_DIR as the
    // parent of its install path, so point it at the packaged program folder.
    let creation = NFVLibreOfficeEngine.create(
      withInstallPath: Self.installRootURL
        .appendingPathComponent("program", isDirectory: true).path,
      userProfileURL: Self.profileURL,
      maxTileBytes: 16 * 1024 * 1024
    )
    guard let engine = creation.engine else {
      return .failure(
        Self.map(
          code: creation.errorCode,
          description: creation.errorMessage
        )
      )
    }
    sharedEngine = engine
    return .success(engine)
  }

  private static func validate(
    info: NFVLibreOfficeDocumentInfo,
    request: NitroRendererRequest
  ) -> NitroRendererError? {
    guard formatMatchesDocumentKind(request.format, info.kind) else {
      return .corruptedDocument(
        "The decrypted document family does not match the declared format."
      )
    }
    guard info.widthTwips > 0, info.heightTwips > 0, info.partCount > 0 else {
      return .corruptedDocument("The document reported invalid layout dimensions.")
    }
    switch info.kind {
    case .text where info.pageCount > request.maxPageCount:
      return .securityLimitExceeded("The document exceeds maxPageCount.")
    case .spreadsheet where info.partCount > request.maxWorksheetCount:
      return .securityLimitExceeded("The workbook exceeds maxWorksheetCount.")
    case .presentation where info.partCount > request.maxSlideCount:
      return .slideLimitExceeded("The presentation exceeds maxSlideCount.")
    default:
      return nil
    }
  }

  private static func formatMatchesDocumentKind(
    _ format: String,
    _ kind: NFVLibreOfficeDocumentKind
  ) -> Bool {
    switch format.lowercased() {
    case "doc", "docx", "rtf", "odt":
      return kind == .text
    case "xls", "xlsx", "ods":
      return kind == .spreadsheet
    case "ppt", "pptx", "pps", "ppsx", "odp":
      return kind == .presentation
    default:
      return false
    }
  }

  private static func map(error: NSError?) -> NitroRendererError {
    guard let error else {
      return .renderingFailed("LibreOfficeKit did not provide an error.")
    }
    guard error.domain == NFVLibreOfficeErrorDomain,
          let code = NFVLibreOfficeErrorCode(rawValue: error.code) else {
      return .renderingFailed("The offline document renderer failed.")
    }
    return map(code: code, description: error.localizedDescription)
  }

  private static func map(
    code: NFVLibreOfficeErrorCode,
    description: String
  ) -> NitroRendererError {
    switch code {
    case .passwordRequired:
      return .passwordRequired
    case .passwordRejected:
      return .passwordRejected
    case .unsupportedEncryption:
      return .unsupportedEncryption("The document uses an unsupported encryption scheme.")
    case .encryptedDocumentUnsupported:
      return .unsupportedEncryptedDocument(
        "The document uses unsupported document encryption or rights management."
      )
    case .tileLimitExceeded:
      return .securityLimitExceeded("A rendered document tile exceeded the configured memory limit.")
    case .loadFailed:
      return .corruptedDocument("The document is corrupted or uses an unsupported feature.")
    case .preflightCorrupted:
      return .corruptedDocument(
        "The Office container is malformed or uses an unsupported ZIP feature."
      )
    case .preflightSecurityLimit:
      return .securityLimitExceeded(
        description
      )
    case .preflightTimeout:
      return .parsingTimedOut("Office container preflight exceeded maxProcessingTimeMs.")
    case .preflightCellLimit:
      return .cellLimitExceeded(description)
    case .decryptedCellLimit:
      return .cellLimitExceeded(
        "The decrypted workbook exceeds the configured worksheet dimensions."
      )
    default:
      return .renderingFailed("The offline document renderer failed.")
    }
  }
}

private struct NitroLibreOfficePendingSearch {
  let query: String
  let allTables: Bool
  let generation: Int
  let clearTextSelection: Bool
}

final class NitroLibreOfficeRendererSession: NitroRendererSession {
  let view: UIView
  let metadata: NitroRendererMetadata
  let capabilities: NitroRendererCapabilities

  private let document: NFVLibreOfficeDocument
  private let engine: NFVLibreOfficeEngine
  private let tiledView: NitroLibreOfficeTiledDocumentView
  private let presentationView: NitroLibreOfficePresentationView?
  private let spreadsheetView: NitroLibreOfficeSpreadsheetView?
  private var closed = false
  private var events = NitroRendererSessionEvents()
  private let documentKind: NFVLibreOfficeDocumentKind
  private let partCount: Int
  private let pageCount: Int
  private let allowCopy: Bool
  private let allowExternalLinks: Bool
  private let searchWorker = DispatchQueue(
    label: "com.margelo.nitro.fileviewer.libreoffice.search",
    qos: .userInitiated
  )
  private let latestSearch = NitroLatestWinsWorkCoordinator<NitroLibreOfficePendingSearch>()
  private var searchGeneration = 0
  private var searchHits: [NitroLibreOfficeSearchHit] = []
  private var searchIndex = -1
  private var searchQuery = ""
  private var selectionGeneration = 0
  private var linkGeneration = 0
  private var navigationGeneration = 0
  private var speakerNotesGeneration = 0
  private var partDescriptors: [NitroLibreOfficePartDescriptor]?
  private var presentationMode: Bool
  private var speakerNotesVisible = false
  private var speakerNotesTarget = false

  init(
    document: NFVLibreOfficeDocument,
    engine: NFVLibreOfficeEngine,
    info: NFVLibreOfficeDocumentInfo,
    format: String,
    openedWithPassword: Bool,
    allowCopy: Bool,
    allowExternalLinks: Bool,
    maxCacheBytes: Int64
  ) {
    self.document = document
    self.engine = engine
    documentKind = info.kind
    partCount = info.partCount
    pageCount = info.pageCount
    self.allowCopy = allowCopy
    self.allowExternalLinks = allowExternalLinks
    presentationMode = shouldStartLibreOfficePresentationMode(format: format)
    let thumbnailCacheBytes = info.kind == .presentation
      ? min(max(1, maxCacheBytes / 8), 8 * 1024 * 1024)
      : 0
    tiledView = NitroLibreOfficeTiledDocumentView(
      document: document,
      info: info,
      maxCacheBytes: max(4, maxCacheBytes - thumbnailCacheBytes)
    )
    if info.kind == .presentation {
      let presentation = NitroLibreOfficePresentationView(
        tiledView: tiledView,
        document: document,
        info: info,
        maxCacheBytes: thumbnailCacheBytes
      )
      presentationView = presentation
      spreadsheetView = nil
      view = presentation
    } else if info.kind == .spreadsheet {
      let spreadsheet = NitroLibreOfficeSpreadsheetView(
        tiledView: tiledView,
        partCount: info.partCount,
        selectedPart: info.currentPart
      )
      presentationView = nil
      spreadsheetView = spreadsheet
      view = spreadsheet
    } else {
      presentationView = nil
      spreadsheetView = nil
      view = tiledView
    }

    let isSpreadsheet = info.kind == .spreadsheet
    let isPresentation = info.kind == .presentation
    metadata = NitroRendererMetadata(
      pageCount: info.kind == .text ? info.pageCount : 0,
      worksheetCount: isSpreadsheet ? info.partCount : 0,
      slideCount: isPresentation ? info.partCount : 0,
      isEncrypted: openedWithPassword
    )
    capabilities = NitroRendererCapabilities(
      paginated: info.kind == .text,
      searchable: true,
      selectable: info.kind == .text,
      zoomable: true,
      encryptionSupported: true,
      copyingPermitted: info.kind == .text,
      supportsThumbnails: isPresentation,
      supportsTextReflow: false,
      supportsWorksheets: isSpreadsheet,
      supportsCellSelection: isSpreadsheet,
      supportsCharts: isSpreadsheet,
      supportsSlides: isPresentation,
      supportsSpeakerNotes: isPresentation,
      supportsPresentationMode: isPresentation,
      supportsAnimations: false
    )
    if presentationMode {
      presentationView?.setPresentationMode(true)
    }
    presentationView?.onSlideSelected = { [weak self] part in
      try? self?.changePart(part)
    }
    presentationView?.onSpeakerNotesRequested = { [weak self] visible in
      self?.setSpeakerNotesVisible(visible)
    }
    spreadsheetView?.onWorksheetSelected = { [weak self] part in
      try? self?.changePart(part)
    }
    tiledView.onPresentationSwipe = { [weak self] direction in
      guard let self else { return }
      try? self.changeSlide(by: direction)
    }
    tiledView.onCellTap = { [weak self] xTwips, yTwips in
      self?.selectCell(atXTwips: xTwips, yTwips: yTwips)
    }
    tiledView.onLinkTap = { [weak self] xTwips, yTwips in
      self?.activateLink(atXTwips: xTwips, yTwips: yTwips)
    }
    tiledView.onTextLongPress = { [weak self] xTwips, yTwips in
      self?.selectText(atXTwips: xTwips, yTwips: yTwips)
    }
    tiledView.onTextSelectionDismiss = { [weak self] in
      self?.dismissTextSelection()
    }
  }

  func setEventHandlers(_ events: NitroRendererSessionEvents) {
    self.events = events
    guard documentKind == .spreadsheet || documentKind == .presentation else {
      emitPartChange(tiledView.currentPart)
      return
    }
    let part = tiledView.currentPart
    executeDocumentOperation { [weak self] in
      guard let self, !self.closed else { return }
      let parts = self.loadPartDescriptorsOnWorker()
      DispatchQueue.main.async { [weak self] in
        guard let self, !self.closed else { return }
        self.spreadsheetView?.setParts(parts)
        self.presentationView?.setParts(parts)
        self.emitPartChange(part)
      }
    }
  }

  func goToWorksheet(_ indexOrName: String) throws {
    guard !closed, documentKind == .spreadsheet else {
      throw NitroImperativeActionFailure.unsupportedFailure(for: .goToWorksheet)
    }
    if let index = Int(indexOrName) {
      guard (0..<partCount).contains(index) else {
        throw NitroImperativeActionFailure.defaultFailure(for: .goToWorksheet)
      }
      try changePart(index)
      return
    }
    guard !indexOrName.isEmpty, indexOrName.utf16.count <= 4_096 else {
      throw NitroImperativeActionFailure.unsupportedFailure(for: .goToWorksheet)
    }
    navigationGeneration += 1
    let generation = navigationGeneration
    executeDocumentOperation { [weak self] in
      guard let self, !self.closed, self.navigationGeneration == generation else { return }
      let parts = self.loadPartDescriptorsOnWorker()
      guard let part = resolveLibreOfficeWorksheetTarget(indexOrName, parts: parts) else {
        DispatchQueue.main.async { [weak self] in
          guard let self, !self.closed, self.navigationGeneration == generation else { return }
          self.events.onError(.actionFailed(.defaultFailure(for: .goToWorksheet)))
        }
        return
      }
      DispatchQueue.main.async { [weak self] in
        self?.spreadsheetView?.setParts(parts)
      }
      self.changePartOnWorker(part, generation: generation)
    }
  }

  func goToCell(_ cellReference: String) throws {
    try selectCell(reference: cellReference, allowRange: false)
  }

  func goToRange(_ rangeReference: String) throws {
    try selectCell(reference: rangeReference, allowRange: true)
  }

  func search(_ query: String, scope: String) throws {
    if query.isEmpty {
      try clearSearch()
      return
    }
    let clearTextSelection = documentKind == .text
    if clearTextSelection { dismissTextSelection(clearNativeSelection: false) }
    searchGeneration += 1
    let generation = searchGeneration
    searchQuery = query
    let request = NitroLibreOfficePendingSearch(
      query: query,
      allTables: scope == "workbook" || scope == "slides",
      generation: generation,
      clearTextSelection: clearTextSelection
    )
    if let ticket = latestSearch.submit(request) {
      scheduleLatestSearchDrain(ticket)
    }
  }

  func clearSearch() throws {
    let clearTextSelection = documentKind == .text
    if clearTextSelection { dismissTextSelection(clearNativeSelection: false) }
    searchGeneration += 1
    searchHits = []
    searchIndex = -1
    searchQuery = ""
    latestSearch.clearPending()
    tiledView.clearSearchHighlights()
    executeDocumentOperation { [weak self] in
      guard let self, !self.closed else { return }
      if clearTextSelection { try? self.document.clearSelection() }
      try? self.document.clearSearch()
    }
    events.onSearchResult("", 0, 0)
  }

  private func executeDocumentOperation(_ operation: @escaping () -> Void) {
    if let beforeBarrier = latestSearch.advanceBarrier() {
      scheduleLatestSearchDrain(beforeBarrier)
    }
    searchWorker.async(execute: operation)
  }

  private func scheduleLatestSearchDrain(
    _ ticket: NitroLatestWinsWorkCoordinator<NitroLibreOfficePendingSearch>.DrainTicket
  ) {
    searchWorker.async { [weak self] in
      self?.drainLatestSearch(ticket)
    }
  }

  private func drainLatestSearch(
    _ ticket: NitroLatestWinsWorkCoordinator<NitroLibreOfficePendingSearch>.DrainTicket
  ) {
    if let request = latestSearch.takePending(for: ticket) {
      if request.clearTextSelection { try? document.clearSelection() }
      let data = try? document.search(request.query, allTables: request.allTables)
      let hits = data.map(parseSearchHits) ?? []
      DispatchQueue.main.async { [weak self] in
        guard let self, !self.closed,
              self.searchGeneration == request.generation,
              self.searchQuery == request.query else { return }
        self.searchHits = hits
        self.searchIndex = hits.isEmpty ? -1 : 0
        self.tiledView.setSearchHighlights(
          Dictionary(grouping: hits, by: \.part)
            .mapValues { $0.flatMap(\.rectangles) }
        )
        if !hits.isEmpty {
          self.showSearchHit(at: 0)
        }
        self.events.onSearchResult(
          request.query,
          hits.isEmpty ? 0 : 1,
          hits.count
        )
      }
    }
    if let replacement = latestSearch.finishDrain(ticket) {
      scheduleLatestSearchDrain(replacement)
    }
  }

  func nextSearchResult() throws {
    moveSearch(by: 1)
  }

  func previousSearchResult() throws {
    moveSearch(by: -1)
  }

  func goToPage(_ page: Int) throws {
    guard !closed, documentKind == .text, page > 0, page <= pageCount else {
      throw NitroRendererError.renderingFailed("Document page is outside the available range.")
    }
    navigationGeneration += 1
    let generation = navigationGeneration
    executeDocumentOperation { [weak self] in
      guard let self, !self.closed, self.navigationGeneration == generation,
            let rectangle = try? self.document.pageRectangle(page - 1).cgRectValue else { return }
      DispatchQueue.main.async { [weak self] in
        guard let self, !self.closed, self.navigationGeneration == generation else { return }
        self.tiledView.scrollToTwips(
          x: rectangle.minX,
          y: rectangle.minY,
          animated: shouldAnimateNativeDocumentNavigation(
            reduceMotionEnabled: UIAccessibility.isReduceMotionEnabled
          )
        )
        self.events.onPageChange(page, self.pageCount)
      }
    }
  }

  func goToSlide(_ slide: Int) throws {
    guard !closed, documentKind == .presentation else {
      throw NitroImperativeActionFailure.unsupportedFailure(for: .goToSlide)
    }
    guard (1...partCount).contains(slide) else {
      throw NitroImperativeActionFailure.defaultFailure(for: .goToSlide)
    }
    try changePart(slide - 1)
  }

  func nextSlide() throws {
    try changeSlide(by: 1)
  }

  func previousSlide() throws {
    try changeSlide(by: -1)
  }

  func enterPresentationMode() throws {
    guard !closed, documentKind == .presentation else {
      throw NitroImperativeActionFailure.unsupportedFailure(for: .enterPresentationMode)
    }
    if speakerNotesVisible || speakerNotesTarget {
      setSpeakerNotesVisible(false) { [weak self] in
        self?.activatePresentationMode()
      }
      return
    }
    activatePresentationMode()
  }

  private func activatePresentationMode() {
    guard !closed else { return }
    presentationMode = true
    presentationView?.setPresentationMode(true)
  }

  func exitPresentationMode() throws {
    guard !closed, documentKind == .presentation else {
      throw NitroImperativeActionFailure.unsupportedFailure(for: .exitPresentationMode)
    }
    presentationMode = false
    presentationView?.setPresentationMode(false)
  }

  func setZoom(_ scale: Double) throws {
    tiledView.setZoom(CGFloat(scale))
  }

  func clearTemporaryData() {
    tiledView.purgeTiles()
    presentationView?.purgeThumbnails()
    engine.trimMemory()
  }

  func close() {
    guard !closed else { return }
    closed = true
    searchGeneration += 1
    selectionGeneration += 1
    linkGeneration += 1
    navigationGeneration += 1
    speakerNotesGeneration += 1
    latestSearch.cancel()
    // Provider callbacks retain their closures. Drop them before releasing the
    // native document so a callback that identifies this session cannot form
    // session -> events -> closure -> session across repeated opens.
    events = NitroRendererSessionEvents()
    tiledView.setTextSelection([], text: "", allowCopy: false)
    if let presentationView {
      presentationView.close()
    } else if let spreadsheetView {
      spreadsheetView.close()
      tiledView.close()
    } else {
      tiledView.close()
    }
    // Native document destruction takes the same mutex as search and tile
    // rendering. Serialize it after already-enqueued operations so teardown
    // cannot block the main thread behind an in-flight engine call.
    let closingDocument = document
    let closingEngine = engine
    searchWorker.async {
      closingDocument.close()
      closingEngine.trimMemory()
    }
  }

  private func changePart(_ part: Int, afterChange: (() -> Void)? = nil) throws {
    guard !closed, part >= 0, part < partCount else {
      throw NitroRendererError.renderingFailed("Document part is outside the available range.")
    }
    navigationGeneration += 1
    let generation = navigationGeneration
    executeDocumentOperation { [weak self] in
      self?.changePartOnWorker(part, generation: generation, afterChange: afterChange)
    }
  }

  private func setSpeakerNotesVisible(
    _ visible: Bool,
    afterChange: (() -> Void)? = nil
  ) {
    guard !closed, documentKind == .presentation else {
      presentationView?.finishSpeakerNotesRequest()
      return
    }
    guard speakerNotesVisible != visible || speakerNotesTarget != visible else {
      presentationView?.setSpeakerNotesVisible(visible)
      afterChange?()
      return
    }
    speakerNotesTarget = visible
    speakerNotesGeneration += 1
    let generation = speakerNotesGeneration
    searchGeneration += 1
    searchHits = []
    searchIndex = -1
    searchQuery = ""
    latestSearch.clearPending()
    tiledView.setSearchHighlights([:])
    events.onSearchResult("", 0, 0)
    executeDocumentOperation { [weak self] in
      guard let self, !self.closed else { return }
      guard let nextInfo = try? self.document.setSpeakerNotesVisible(visible),
            nextInfo.kind == .presentation,
            nextInfo.partCount == self.partCount,
            nextInfo.currentPart >= 0,
            nextInfo.currentPart < self.partCount,
            nextInfo.widthTwips > 0,
            nextInfo.heightTwips > 0 else {
        DispatchQueue.main.async { [weak self] in
          guard let self, !self.closed, self.speakerNotesGeneration == generation else { return }
          self.speakerNotesTarget = self.speakerNotesVisible
          self.presentationView?.finishSpeakerNotesRequest()
          self.events.onError(.actionFailed(NitroImperativeActionFailure(
            kind: .unsupportedPresentationFeature,
            message: "Speaker notes could not be displayed."
          )))
        }
        return
      }
      try? self.document.clearSearch()
      DispatchQueue.main.async { [weak self] in
        guard let self, !self.closed, self.speakerNotesGeneration == generation else { return }
        self.speakerNotesVisible = visible
        self.speakerNotesTarget = visible
        self.tiledView.setPart(nextInfo.currentPart, info: nextInfo)
        self.presentationView?.setSelectedPart(nextInfo.currentPart)
        self.presentationView?.setSpeakerNotesVisible(visible)
        self.emitPartChange(nextInfo.currentPart)
        afterChange?()
      }
    }
  }

  private func changeSlide(by direction: Int) throws {
    guard !closed, documentKind == .presentation else {
      throw NitroImperativeActionFailure.unsupportedFailure(for: .nextSlide)
    }
    guard presentationMode else {
      let nextPart = tiledView.currentPart + direction
      guard (0..<partCount).contains(nextPart) else { return }
      try changePart(nextPart)
      return
    }
    navigationGeneration += 1
    let generation = navigationGeneration
    executeDocumentOperation { [weak self] in
      guard let self, !self.closed, self.navigationGeneration == generation,
            let nextPart = adjacentVisibleLibreOfficePart(
              currentPart: self.tiledView.currentPart,
              direction: direction,
              parts: self.loadPartDescriptorsOnWorker()
            ) else { return }
      self.changePartOnWorker(nextPart, generation: generation)
    }
  }

  /** Runs on searchWorker so native part selection never blocks the UI thread. */
  private func changePartOnWorker(
    _ part: Int,
    generation: Int,
    afterChange: (() -> Void)? = nil
  ) {
    guard !closed, navigationGeneration == generation,
          let nextInfo = try? document.selectPart(part) else { return }
    DispatchQueue.main.async { [weak self] in
      guard let self, !self.closed, self.navigationGeneration == generation else { return }
      self.tiledView.setPart(part, info: nextInfo)
      self.presentationView?.setSelectedPart(part)
      self.spreadsheetView?.setSelectedPart(part)
      self.tiledView.setCellSelection(nil)
      self.emitPartChange(part)
      afterChange?()
    }
  }

  private func selectCell(reference: String, allowRange: Bool) throws {
    guard !closed, documentKind == .spreadsheet else {
      throw NitroImperativeActionFailure.unsupportedFailure(
        for: allowRange ? .goToRange : .goToCell
      )
    }
    selectionGeneration += 1
    let generation = selectionGeneration
    executeDocumentOperation { [weak self] in
      guard let self, !self.closed else { return }
      let selection = (try? self.document.selectCellReference(
        reference,
        allowRange: allowRange
      )).flatMap(parseCellSelection)
      DispatchQueue.main.async { [weak self] in
        guard let self, !self.closed, self.selectionGeneration == generation else { return }
        guard let selection else {
          self.events.onError(.actionFailed(.defaultFailure(
            for: allowRange ? .goToRange : .goToCell
          )))
          return
        }
        self.showCellSelection(selection)
      }
    }
  }

  private func selectCell(atXTwips xTwips: Int, yTwips: Int) {
    guard !closed, documentKind == .spreadsheet else { return }
    selectionGeneration += 1
    let generation = selectionGeneration
    executeDocumentOperation { [weak self] in
      guard let self, !self.closed else { return }
      let selection = (try? self.document.selectCell(
        atXTwips: xTwips,
        yTwips: yTwips
      )).flatMap(parseCellSelection)
      DispatchQueue.main.async { [weak self] in
        guard let self, !self.closed,
              self.selectionGeneration == generation,
              let selection else { return }
        self.showCellSelection(selection)
      }
    }
  }

  private func selectText(atXTwips xTwips: Int, yTwips: Int) {
    guard !closed, documentKind == .text else { return }
    dismissTextSelection()
    selectionGeneration += 1
    let generation = selectionGeneration
    executeDocumentOperation { [weak self] in
      guard let self, !self.closed else { return }
      let selection = (try? self.document.selectText(
        atXTwips: xTwips,
        yTwips: yTwips
      )).flatMap(parseTextSelection)
      DispatchQueue.main.async { [weak self] in
        guard let self, !self.closed, self.selectionGeneration == generation else { return }
        guard let selection, !selection.text.isEmpty, !selection.rectangles.isEmpty else {
          self.dismissTextSelection()
          return
        }
        self.tiledView.setTextSelection(
          selection.rectangles,
          text: selection.text,
          allowCopy: self.allowCopy
        )
      }
    }
  }

  private func activateLink(atXTwips xTwips: Int, yTwips: Int) {
    guard !closed, documentKind != .spreadsheet else { return }
    linkGeneration += 1
    let generation = linkGeneration
    executeDocumentOperation { [weak self] in
      guard let self, !self.closed else { return }
      let uri = try? self.document.activateLink(
        atXTwips: xTwips,
        yTwips: yTwips
      )
      let nextInfo = self.document.info
      DispatchQueue.main.async { [weak self] in
        guard let self, !self.closed, self.linkGeneration == generation else { return }
        if nextInfo.currentPart != self.tiledView.currentPart,
           nextInfo.currentPart >= 0,
           nextInfo.currentPart < self.partCount {
          self.tiledView.setPart(nextInfo.currentPart, info: nextInfo)
          self.presentationView?.setSelectedPart(nextInfo.currentPart)
          self.emitPartChange(nextInfo.currentPart)
        }
        if self.allowExternalLinks, let uri, !uri.isEmpty {
          self.events.onLinkPress(uri)
        }
      }
    }
  }

  private func dismissTextSelection(clearNativeSelection: Bool = true) {
    selectionGeneration += 1
    tiledView.setTextSelection([], text: "", allowCopy: false)
    guard !closed, clearNativeSelection else { return }
    executeDocumentOperation { [weak self] in
      guard let self, !self.closed else { return }
      try? self.document.clearSelection()
    }
  }

  private func showCellSelection(_ selection: NitroLibreOfficeCellSelection) {
    tiledView.setCellSelection(selection.rectangle)
    tiledView.scrollToTwips(
      x: selection.rectangle.minX,
      y: selection.rectangle.minY,
      animated: shouldAnimateNativeDocumentNavigation(
        reduceMotionEnabled: UIAccessibility.isReduceMotionEnabled
      )
    )
    events.onCellSelect(
      worksheetName(tiledView.currentPart),
      selection.address,
      selection.displayValue,
      selection.formula
    )
    if allowExternalLinks, !selection.linkUri.isEmpty {
      events.onLinkPress(selection.linkUri)
    }
  }

  private func moveSearch(by offset: Int) {
    guard !searchHits.isEmpty else { return }
    searchIndex = (searchIndex + offset + searchHits.count) % searchHits.count
    showSearchHit(at: searchIndex)
    events.onSearchResult(searchQuery, searchIndex + 1, searchHits.count)
  }

  private func showSearchHit(at index: Int) {
    guard searchHits.indices.contains(index),
          let rectangle = searchHits[index].rectangles.first else { return }
    let hit = searchHits[index]
    if hit.part != tiledView.currentPart {
      try? changePart(hit.part) { [weak self] in
        self?.tiledView.scrollToTwips(
          x: rectangle.minX,
          y: rectangle.minY,
          animated: shouldAnimateNativeDocumentNavigation(
            reduceMotionEnabled: UIAccessibility.isReduceMotionEnabled
          )
        )
      }
      return
    }
    tiledView.scrollToTwips(
      x: rectangle.minX,
      y: rectangle.minY,
      animated: shouldAnimateNativeDocumentNavigation(
        reduceMotionEnabled: UIAccessibility.isReduceMotionEnabled
      )
    )
  }

  private func emitPartChange(_ part: Int) {
    switch documentKind {
    case .spreadsheet:
      events.onWorksheetChange(part, worksheetName(part), partCount)
    case .presentation:
      events.onSlideChange(part + 1, partCount)
    default:
      break
    }
  }

  private func worksheetName(_ part: Int) -> String {
    partDescriptors?.first { $0.enginePart == part }?.name ?? "Sheet \(part + 1)"
  }

  /** Must be called from searchWorker so part metadata I/O never blocks UIKit. */
  private func loadPartDescriptorsOnWorker() -> [NitroLibreOfficePartDescriptor] {
    if let partDescriptors { return partDescriptors }
    return (0..<partCount).map { part in
      let name = documentKind == .spreadsheet
        ? ((try? document.partName(part)).flatMap { $0.isEmpty ? nil : $0 }
          ?? "Sheet \(part + 1)")
        : "Slide \(part + 1)"
      let info = try? document.partInfo(part)
      return NitroLibreOfficePartDescriptor(
        enginePart: part,
        name: name,
        visible: info?.isVisible ?? true,
        rightToLeft: info?.isRightToLeft ?? false,
        masterPageCount: info?.masterPageCount ?? 0,
        mode: info?.mode ?? 0
      )
    }.also { partDescriptors = $0 }
  }
}

private extension Array {
  func also(_ body: (Self) -> Void) -> Self {
    body(self)
    return self
  }
}
