import Foundation
import UIKit

/// Content-free classification at the renderer error boundary.
enum NitroLibreOfficePaintFailure: Equatable {
  case tileBudget
  case cellLimit
  case securityLimit
  case renderer

  init(error: NSError, rendererDomain: String) {
    guard error.domain == rendererDomain else { self = .renderer; return }
    switch error.code {
    case 9: self = .tileBudget
    case 14, 15: self = .cellLimit
    case 12: self = .securityLimit
    default: self = .renderer
    }
  }

  var isDocumentTerminal: Bool { self != .tileBudget }
}

struct NitroLibreOfficePaintFailureEvent {
  let failure: NitroLibreOfficePaintFailure
  let required: Bool
  /// Evaluated when the owning session applies the queued event, not at catch.
  let isCurrentRequest: () -> Bool
}

/// One instance per renderer session, shared by required tiles and thumbnails.
/// Call apply on the session/UI executor; never while holding a view state lock.
final class NitroLibreOfficePaintFailureDelivery {
  private var delivered = false

  @discardableResult
  func apply(
    _ event: NitroLibreOfficePaintFailureEvent,
    sessionCurrent: Bool,
    deliver: (NitroLibreOfficePaintFailure) -> Void
  ) -> Bool {
    guard sessionCurrent, !delivered else { return false }
    if event.failure == .tileBudget &&
        (!event.required || !event.isCurrentRequest()) { return false }
    delivered = true
    deliver(event.failure)
    return true
  }
}


extension NitroLibreOfficePaintFailure {
  var rendererError: NitroRendererError {
    switch self {
    case .tileBudget:
      return .securityLimitExceeded("A rendered document tile exceeded the configured memory limit.")
    case .cellLimit:
      return .cellLimitExceeded("The decrypted workbook exceeds a configured worksheet or cell limit.")
    case .securityLimit:
      return .securityLimitExceeded("The Office renderer exceeded a configured security limit.")
    case .renderer:
      return .renderingFailed("The offline document renderer failed.")
    }
  }
}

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
    prepare(request: request, isCurrent: { true }, progress: progress, completion: completion)
  }

  func prepare(
    request: NitroRendererRequest,
    isCurrent: @escaping () -> Bool,
    progress: @escaping (NitroRendererProgressStage, Double) -> Void,
    completion: @escaping (Result<any NitroRendererSession, NitroRendererError>) -> Void
  ) -> any NitroRendererTask {
    let task = NitroLibreOfficeRendererTask()
    let canPrepare = { isCurrent() && !task.isCancelled }
    worker.async {
      guard canPrepare() else {
        completion(.failure(.cancelled))
        return
      }

      let startedAt = CFAbsoluteTimeGetCurrent()
      progress(request.password == nil ? .parsing : .decrypting, 0.25)
      guard canPrepare() else {
        completion(.failure(.cancelled))
        return
      }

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

        guard canPrepare() else {
          completion(.failure(.cancelled))
          return
        }

        let engine: NFVLibreOfficeEngine
        switch self.engine(isCurrent: canPrepare) {
        case .success(let value):
          engine = value
        case .failure(let error):
          completion(.failure(error))
          return
        }
        progress(.parsing, 0.5)

        guard canPrepare() else {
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
        guard canPrepare() else {
          completion(.failure(.cancelled))
          return
        }
        do {
          document = try engine.openFileURL(
            request.sourceURL,
            passwordData: passwordData,
            hasPassword: hasPassword,
            maxWorksheetCount: UInt32(request.maxWorksheetCount),
            maxRowCount: UInt32(request.maxRowCount),
            maxColumnCount: UInt32(request.maxColumnCount),
            maxPopulatedCellCount: UInt64(request.maxPopulatedCells),
            maxDecompressedSizeBytes: UInt64(request.maxDecompressedSizeBytes),
            maxRelationshipCount: UInt32(request.maxRelationshipCount),
            maxProcessingTimeMilliseconds: UInt32(request.maxProcessingTimeMilliseconds)
          )
        } catch {
          completion(.failure(Self.map(error: error as NSError)))
          return
        }

        guard canPrepare() else {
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
          guard canPrepare() else {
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
            maxCacheBytes: request.maxCacheBytes,
            documentOperations: NitroLibreOfficeDocumentOperationCoordinator(isCurrent: isCurrent)
          )
          guard canPrepare() else {
            session.close()
            completion(.failure(.cancelled))
            return
          }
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
  private func engine(isCurrent: () -> Bool) -> Result<NFVLibreOfficeEngine, NitroRendererError> {
    engineLock.lock()
    defer { engineLock.unlock() }
    guard isCurrent() else { return .failure(.cancelled) }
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
    guard isCurrent() else { return .failure(.cancelled) }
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

  fileprivate static func map(error: NSError?) -> NitroRendererError {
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
        "The decrypted workbook exceeds a configured worksheet or cell limit."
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

final class NitroLibreOfficeRendererSession: NitroZoomableRendererSession {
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
  private var zoomChangeListener: ((NitroRendererZoomState) -> Void)?
  private let documentKind: NFVLibreOfficeDocumentKind
  private let partCount: Int
  private let pageCount: Int
  private let allowCopy: Bool
  private let allowExternalLinks: Bool
  private let documentOperations: NitroLibreOfficeDocumentOperationCoordinator
  private var isCurrent: Bool { documentOperations.isCurrent() }
  private let searchWorker: DispatchQueue
  private let latestSearch = NitroLatestWinsWorkCoordinator<NitroLibreOfficePendingSearch>()
  private var searchGeneration = 0
  private var searchHits: [NitroLibreOfficeSearchHit] = []
  private var searchIndex = -1
  private var searchQuery = ""
  private var selectionGeneration = 0
  private var navigationGeneration = 0
  private var speakerNotesGeneration = 0
  private var partMetadataCache: NitroLibreOfficePartMetadataCache
  private var worksheetNames: [Int: String] = [:]
  private var presentationMode: Bool
  private var presentationModeGeneration = 0
  private var speakerNotesVisible = false
  private var speakerNotesPreview = false
  private var speakerNotesContent: NFVLibreOfficePresentationQuery?
  private var presentationPartIntent: Int?
  private var speakerNotesTarget = false
  private var speakerNotesTransitionPending = false
  private let paintFailureDelivery = NitroLibreOfficePaintFailureDelivery()

  init(
    document: NFVLibreOfficeDocument,
    engine: NFVLibreOfficeEngine,
    info: NFVLibreOfficeDocumentInfo,
    format: String,
    openedWithPassword: Bool,
    allowCopy: Bool,
    allowExternalLinks: Bool,
    maxCacheBytes: Int64,
    documentOperations: NitroLibreOfficeDocumentOperationCoordinator = .init(),
    searchWorker: DispatchQueue = DispatchQueue(
      label: "com.margelo.nitro.fileviewer.libreoffice.search",
      qos: .userInitiated
    )
  ) {
    self.document = document
    self.engine = engine
    self.documentOperations = documentOperations
    self.searchWorker = searchWorker
    documentKind = info.kind
    partCount = info.partCount
    partMetadataCache = NitroLibreOfficePartMetadataCache(
      partCount: info.partCount, isWorksheet: info.kind == .spreadsheet
    )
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
      maxCacheBytes: max(4, maxCacheBytes - thumbnailCacheBytes),
      operationCoordinator: documentOperations
    )
    // A worksheet or slide change keeps the painted viewport until the new part paints.
    tiledView.retainsViewportAcrossParts = info.kind == .spreadsheet || info.kind == .presentation
    if info.kind == .presentation {
      let presentation = NitroLibreOfficePresentationView(
        tiledView: tiledView,
        document: document,
        info: info,
        maxCacheBytes: thumbnailCacheBytes,
        operationCoordinator: documentOperations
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
    tiledView.onZoomChange = { [weak self] in
      guard let self, self.isCurrent else { return }
      self.zoomChangeListener?(self.tiledView.zoomState)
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
    tiledView.onRenderingFailure = { [weak self] event in self?.reportPaintFailure(event) }
    presentationView?.onRenderingFailure = { [weak self] event in self?.reportPaintFailure(event) }
  }

  func setEventHandlers(_ events: NitroRendererSessionEvents) {
    guard isCurrent else { return }
    self.events = events
    guard documentKind == .spreadsheet || documentKind == .presentation else {
      emitPartChange(tiledView.currentPart)
      return
    }
    executeDocumentOperation { [weak self] in
      guard let self, self.isCurrent else { return }
      let snapshot = self.loadPartMetadataOnWorker()
      DispatchQueue.main.async { [weak self] in
        guard let self, self.isCurrent else { return }
        self.publishPartMetadata(snapshot)
        self.emitPartChange(self.tiledView.currentPart)
      }
    }
  }

  func goToWorksheet(_ indexOrName: String) throws {
    guard isCurrent, documentKind == .spreadsheet else {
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
    let generation = beginPartTransition()
    executeDocumentOperation { [weak self] in
      guard let self, self.documentOperations.isCurrentPartTransition(generation) else { return }
      let snapshot = self.loadPartMetadataOnWorker()
      guard self.documentOperations.isCurrentPartTransition(generation) else { return }
      DispatchQueue.main.async { [weak self] in
        guard let self, self.documentOperations.isCurrentPartTransition(generation) else { return }
        self.publishPartMetadata(snapshot)
      }
      guard let part = resolveLibreOfficeWorksheetTarget(indexOrName, names: snapshot.names) else {
        let info = self.document.info
        DispatchQueue.main.async { [weak self] in
          guard let self, self.commitPartTransition(info, generation: generation, preserveViewport: true) else { return }
          self.events.onError(.actionFailed(.defaultFailure(for: .goToWorksheet)))
        }
        return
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
    guard isCurrent else { return }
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
    guard isCurrent else { return }
    let clearTextSelection = documentKind == .text
    if clearTextSelection { dismissTextSelection(clearNativeSelection: false) }
    searchGeneration += 1
    searchHits = []
    searchIndex = -1
    searchQuery = ""
    latestSearch.clearPending()
    tiledView.clearSearchHighlights()
    executeDocumentOperation { [weak self] in
      guard let self else { return }
      if clearTextSelection { try? self.document.clearSelection() }
      guard self.isCurrent else { return }
      try? self.document.clearSearch()
    }
    events.onSearchResult("", 0, 0)
  }

  private func executeDocumentOperation(_ operation: @escaping () -> Void) {
    guard isCurrent else { return }
    if let beforeBarrier = latestSearch.advanceBarrier() {
      scheduleLatestSearchDrain(beforeBarrier)
    }
    let documentOperations = documentOperations
    searchWorker.async {
      _ = documentOperations.performCurrentInteractive(operation)
    }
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
      let result = documentOperations.performCurrentInteractive { () -> [NitroLibreOfficeSearchHit] in
        if request.clearTextSelection { try? document.clearSelection() }
        var hits: [NitroLibreOfficeSearchHit] = []
        for attempt in 0..<2 {
          guard isCurrent else { return [] }
          let data = try? document.search(request.query, allTables: request.allTables)
          hits = data.map(parseSearchHits) ?? []
          if !hits.isEmpty || attempt == 1 || !isCurrent { break }
          try? document.clearSearch()
        }
        return hits
      }
      guard let hits = result, isCurrent else {
        latestSearch.cancel()
        return
      }
      DispatchQueue.main.async { [weak self] in
        guard let self, self.isCurrent,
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
    guard isCurrent, documentKind == .text, page > 0, page <= pageCount else {
      throw NitroRendererError.renderingFailed("Document page is outside the available range.")
    }
    let generation = beginPartTransition()
    executeDocumentOperation { [weak self] in
      guard let self, self.documentOperations.isCurrentPartTransition(generation) else { return }
      let rectangle = try? self.document.pageRectangle(page - 1).cgRectValue
      guard self.documentOperations.isCurrentPartTransition(generation) else { return }
      let info = self.document.info
      DispatchQueue.main.async { [weak self] in
        guard let self, self.commitPartTransition(info, generation: generation, preserveViewport: true),
              let rectangle else { return }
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
    guard isCurrent, documentKind == .presentation else {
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
    guard isCurrent, documentKind == .presentation else {
      throw NitroImperativeActionFailure.unsupportedFailure(for: .enterPresentationMode)
    }
    presentationModeGeneration += 1
    let request = presentationModeGeneration
    if speakerNotesVisible || speakerNotesTarget || speakerNotesTransitionPending {
      setSpeakerNotesVisible(false) { [weak self] in
        guard let self, self.presentationModeGeneration == request else { return }
        self.activatePresentationMode()
      }
      return
    }
    activatePresentationMode()
  }

  private func activatePresentationMode() {
    guard isCurrent, !presentationMode, !speakerNotesTransitionPending else { return }
    _ = documentOperations.advanceLinkGeneration()
    presentationMode = true
    presentationView?.setPresentationMode(true)
  }

  func exitPresentationMode() throws {
    guard isCurrent, documentKind == .presentation else {
      throw NitroImperativeActionFailure.unsupportedFailure(for: .exitPresentationMode)
    }
    presentationModeGeneration += 1
    guard presentationMode else { return }
    let displayedPart = tiledView.currentPart
    presentationPartIntent = displayedPart
    // Revoke both halves of an admitted presenter navigation. If its native
    // selection already ran, reconcile back to the part the user actually saw.
    let generation = beginPartTransition(suspendRendering: false)
    presentationMode = false
    presentationView?.setPresentationMode(false)
    executeDocumentOperation { [weak self] in
      self?.changePartOnWorker(displayedPart, generation: generation, notes: false,
        preserveUnchangedDisplay: true)
    }
  }

  func setZoom(_ scale: Double) throws {
    tiledView.setZoom(CGFloat(scale))
  }

  var zoomState: NitroRendererZoomState { tiledView.zoomState }
  func setZoomChangeListener(_ listener: ((NitroRendererZoomState) -> Void)?) { zoomChangeListener = listener }
  func zoomIn() throws { tiledView.setZoom(CGFloat(adjacentNativeZoom(tiledView.zoomState, direction: 1))) }
  func zoomOut() throws { tiledView.setZoom(CGFloat(adjacentNativeZoom(tiledView.zoomState, direction: -1))) }
  func resetZoom() throws { tiledView.setZoom(1) }

  func clearTemporaryData() {
    guard isCurrent else { return }
    tiledView.purgeTiles()
    presentationView?.purgeThumbnails()
    engine.trimMemory()
  }

  func close() {
    guard !closed else { return }
    speakerNotesContent = nil
    presentationPartIntent = nil
    closed = true
    documentOperations.cancelTiles()
    searchGeneration += 1
    selectionGeneration += 1
    _ = documentOperations.advanceLinkGeneration()
    navigationGeneration += 1
    speakerNotesGeneration += 1
    latestSearch.cancel()
    // Provider callbacks retain their closures. Drop them before releasing the
    // native document so a callback that identifies this session cannot form
    // session -> events -> closure -> session across repeated opens.
    events = NitroRendererSessionEvents()
    zoomChangeListener = nil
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
    let documentOperations = documentOperations
    searchWorker.async {
      documentOperations.performInteractive {
        closingDocument.close()
        closingEngine.trimMemory()
      }
    }
  }

  private func changePart(_ part: Int, afterChange: (() -> Void)? = nil) throws {
    guard isCurrent, part >= 0, part < partCount else {
      throw NitroRendererError.renderingFailed("Document part is outside the available range.")
    }
    let generation = beginPartTransition()
    let notes = speakerNotesTarget
    if documentKind == .presentation { presentationPartIntent = part }
    if notes {
      speakerNotesTransitionPending = true
      presentationView?.setResolvedSpeakerNotes(nil, pending: true)
    }
    executeDocumentOperation { [weak self] in
      self?.changePartOnWorker(part, generation: generation, notes: notes, afterChange: afterChange)
    }
  }

  /** Main-thread request boundary. Never waits for an in-flight engine call. */
  private func beginPartTransition(suspendRendering: Bool = true, retainingDisplay: Bool = false) -> Int {
    navigationGeneration = documentOperations.beginPartTransition()
    selectionGeneration += 1
    _ = documentOperations.advanceLinkGeneration()
    searchGeneration += 1
    latestSearch.clearPending()
    if suspendRendering {
      tiledView.suspendRendering(retainingDisplay: retainingDisplay, coveringTransition: true)
      presentationView?.suspendThumbnails()
    }
    return navigationGeneration
  }

  /** Main-thread native-result boundary, also used to reconcile failed requests. */
  private func commitPartTransition(
    _ info: NFVLibreOfficeDocumentInfo,
    generation: Int,
    notes: Bool? = nil,
    preserveViewport: Bool = false,
    preserveUnchangedDisplay: Bool = false
  ) -> Bool {
    guard documentOperations.isCurrentPartTransition(generation) else { return false }
    guard info.kind == documentKind, info.partCount == partCount,
          (0..<partCount).contains(info.currentPart),
          info.widthTwips > 0, info.heightTwips > 0 else {
      events.onError(.renderingFailed("Document navigation returned invalid geometry."))
      tiledView.suspendRendering()
      return false // Unknown native state must not resume painting old pixels.
    }
    if preserveUnchangedDisplay && tiledView.resumeRenderingIfUnchanged(info: info) {
      presentationPartIntent = info.currentPart
      if let notes {
        speakerNotesTransitionPending = false
        speakerNotesVisible = notes
        speakerNotesTarget = notes
        presentationView?.setSpeakerNotesVisible(notes)
        presentationView?.resumeThumbnails()
      }
      return true
    }
    if preserveViewport && tiledView.currentPart == info.currentPart {
      tiledView.refresh(info: info)
    } else {
      tiledView.setPart(info.currentPart, info: info)
    }
    presentationView?.setSelectedPart(info.currentPart)
    if documentKind == .presentation { presentationPartIntent = info.currentPart }
    spreadsheetView?.setSelectedPart(info.currentPart)
    if let notes {
      speakerNotesTransitionPending = false
      speakerNotesVisible = notes
      speakerNotesTarget = notes
      presentationView?.setSpeakerNotesVisible(notes)
    }
    presentationView?.resumeThumbnails()
    tiledView.setCellSelection(nil)
    emitPartChange(info.currentPart)
    return isCurrent
  }

  private func resolvePresentationPart(_ part: Int, notes: Bool) throws -> (
    info: NFVLibreOfficeDocumentInfo, notes: NFVLibreOfficePresentationQuery?, preview: Bool
  ) {
    // Selection here is the explicit mode/thumbnail request, never a tap probe.
    let slide = try document.setSpeakerNotesVisible(false, retainingPart: part)
    guard notes else { return (slide, nil, false) }
    guard isCurrent else { throw NitroRendererError.cancelled }
    let result = try document.presentationNotes(part, currentPart: part, notesMode: false)
    if result.status == .authored || result.status == .empty {
      return (slide, result, false)
    }
    guard isCurrent else { throw NitroRendererError.cancelled }
    return (try document.setSpeakerNotesVisible(true, retainingPart: part), nil, true)
  }

  private func setSpeakerNotesVisible(
    _ visible: Bool,
    afterChange: (() -> Void)? = nil
  ) {
    guard isCurrent else { return }
    guard documentKind == .presentation else {
      presentationView?.finishSpeakerNotesRequest()
      return
    }
    guard speakerNotesTransitionPending || speakerNotesVisible != visible || speakerNotesTarget != visible else {
      presentationView?.setSpeakerNotesVisible(visible)
      afterChange?()
      return
    }
    speakerNotesTarget = visible
    speakerNotesTransitionPending = true
    let previousNotesVisible = speakerNotesVisible
    let previousPreview = speakerNotesPreview
    let previousContent = speakerNotesContent
    presentationView?.setResolvedSpeakerNotes(nil, pending: true)
    let selectedPart = presentationPartIntent ?? tiledView.currentPart
    let partGeneration = beginPartTransition(retainingDisplay: selectedPart == tiledView.currentPart)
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
      guard let self, self.documentOperations.isCurrentPartTransition(partGeneration) else { return }
      let resolved: (info: NFVLibreOfficeDocumentInfo, notes: NFVLibreOfficePresentationQuery?, preview: Bool)
      do {
        resolved = try self.resolvePresentationPart(selectedPart, notes: visible)
      } catch {
        guard self.documentOperations.isCurrentPartTransition(partGeneration) else { return }
        // The setter may have changed mode before failing. Never resume old
        // thumbnails unless both original mode and raw slide are verified.
        let restored = try? self.document.setSpeakerNotesVisible(
          previousPreview, retainingPart: selectedPart
        )
        DispatchQueue.main.async { [weak self] in
          guard let self, self.speakerNotesGeneration == generation,
                self.documentOperations.isCurrentPartTransition(partGeneration) else { return }
          if let restored, restored.currentPart == selectedPart,
             self.commitPartTransition(restored, generation: partGeneration, notes: previousNotesVisible,
               preserveViewport: true, preserveUnchangedDisplay: true) {
            self.presentationView?.setResolvedSpeakerNotes(previousContent)
          }
          self.presentationView?.finishSpeakerNotesRequest()
        }
        self.reportNavigationFailure(error, generation: partGeneration)
        return
      }
      let nextInfo = resolved.info
      guard nextInfo.kind == .presentation,
            nextInfo.partCount == self.partCount,
            nextInfo.currentPart == selectedPart,
            nextInfo.widthTwips > 0,
            nextInfo.heightTwips > 0 else {
        guard self.documentOperations.isCurrentPartTransition(partGeneration) else { return }
        let restoredInfo: NFVLibreOfficeDocumentInfo
        do {
          restoredInfo = try self.document.setSpeakerNotesVisible(previousPreview, retainingPart: selectedPart)
        } catch {
          self.reportNavigationFailure(error, generation: partGeneration)
          return
        }
        DispatchQueue.main.async { [weak self] in
          guard let self, self.speakerNotesGeneration == generation,
                self.documentOperations.isCurrentPartTransition(partGeneration) else { return }
          guard restoredInfo.currentPart == selectedPart,
                self.commitPartTransition(restoredInfo, generation: partGeneration, notes: previousNotesVisible,
                  preserveViewport: true, preserveUnchangedDisplay: true) else {
            self.tiledView.suspendRendering()
            self.presentationView?.finishSpeakerNotesRequest()
            self.events.onError(.renderingFailed("The original slide could not be verified after the notes request."))
            return
          }
          self.speakerNotesTarget = self.speakerNotesVisible
          self.presentationView?.setResolvedSpeakerNotes(previousContent)
          self.presentationView?.finishSpeakerNotesRequest()
          self.events.onError(.actionFailed(NitroImperativeActionFailure(
            kind: .unsupportedPresentationFeature,
            message: "Speaker notes could not be displayed."
          )))
        }
        return
      }
      guard self.documentOperations.isCurrentPartTransition(partGeneration) else { return }
      try? self.document.clearSearch()
      DispatchQueue.main.async { [weak self] in
        guard let self, self.speakerNotesGeneration == generation,
              self.commitPartTransition(nextInfo, generation: partGeneration, notes: visible,
                preserveViewport: true, preserveUnchangedDisplay: resolved.preview == previousPreview) else { return }
        self.speakerNotesPreview = resolved.preview
        self.speakerNotesContent = resolved.notes
        self.presentationView?.setResolvedSpeakerNotes(resolved.notes)
        afterChange?()
      }
    }
  }

  private func changeSlide(by direction: Int) throws {
    guard isCurrent, documentKind == .presentation else {
      throw NitroImperativeActionFailure.unsupportedFailure(for: .nextSlide)
    }
    guard presentationMode else {
      let nextPart = tiledView.currentPart + direction
      guard (0..<partCount).contains(nextPart) else { return }
      try changePart(nextPart)
      return
    }
    let generation = beginPartTransition()
    let currentPart = tiledView.currentPart
    let notes = speakerNotesTarget
    executeDocumentOperation { [weak self] in
      guard let self, self.documentOperations.isCurrentPartTransition(generation) else { return }
      let parts = self.loadPartMetadataOnWorker().parts
      guard self.documentOperations.isCurrentPartTransition(generation) else { return }
      guard let nextPart = adjacentVisibleLibreOfficePart(
              currentPart: currentPart,
              direction: direction,
              parts: parts
            ) else {
        let info = self.document.info
        DispatchQueue.main.async { [weak self] in
          _ = self?.commitPartTransition(info, generation: generation, preserveViewport: true)
        }
        return
      }
      self.changePartOnWorker(nextPart, generation: generation, notes: notes)
    }
  }

  /** Runs on searchWorker so native part selection never blocks the UI thread. */
  private func changePartOnWorker(
    _ part: Int,
    generation: Int,
    notes: Bool = false,
    preserveUnchangedDisplay: Bool = false,
    afterChange: (() -> Void)? = nil
  ) {
    guard documentOperations.isCurrentPartTransition(generation) else { return }
    // A newer navigation can supersede a pending notes callback; explicitly
    // establish its requested mode before selecting the part.
    let nextInfo: NFVLibreOfficeDocumentInfo
    let resolvedNotes: NFVLibreOfficePresentationQuery?
    let notesPreview: Bool
    do {
      if documentKind == .presentation {
        let resolved = try resolvePresentationPart(part, notes: notes)
        nextInfo = resolved.info
        resolvedNotes = resolved.notes
        notesPreview = resolved.preview
      } else {
        nextInfo = try document.selectPart(part)
        resolvedNotes = nil
        notesPreview = false
      }
    } catch {
      reportNavigationFailure(error, generation: generation)
      return
    }
    DispatchQueue.main.async { [weak self] in
      guard let self, self.documentOperations.isCurrentPartTransition(generation) else { return }
      guard nextInfo.currentPart == part else {
        // A generic mismatch cannot prove an intact, unchanged native view.
        // This transition will never commit: drop its cover now rather than
        // offering the previous part until the cover times out.
        self.tiledView.endTransitionCover()
        self.events.onError(.renderingFailed("The requested document part could not be verified."))
        return
      }
      guard self.commitPartTransition(
        nextInfo, generation: generation, notes: self.documentKind == .presentation ? notes : nil,
        preserveViewport: nextInfo.currentPart == self.tiledView.currentPart,
        preserveUnchangedDisplay: preserveUnchangedDisplay
      ) else { return }
      if self.documentKind == .presentation {
        self.speakerNotesPreview = notesPreview
        self.speakerNotesContent = resolvedNotes
        self.presentationView?.setResolvedSpeakerNotes(resolvedNotes)
      }
      afterChange?()
    }
  }

  private func reportPaintFailure(_ event: NitroLibreOfficePaintFailureEvent) {
    DispatchQueue.main.async { [weak self] in
      guard let self, self.isCurrent else { return }
      self.paintFailureDelivery.apply(event, sessionCurrent: self.isCurrent) { failure in
        let error = failure.rendererError
        self.tiledView.markRenderingFailed()
        self.events.onError(error)
      }
    }
  }

  /** A thrown native operation is not proof that cached metadata is still usable. */
  private func reportNavigationFailure(_ error: Error, generation: Int) {
    let failure = NitroLibreOfficeRendererProvider.map(error: error as NSError)
    DispatchQueue.main.async { [weak self] in
      guard let self, self.documentOperations.isCurrentPartTransition(generation) else { return }
      // An unverified native failure must not keep offering the previous part.
      self.tiledView.endTransitionCover()
      if self.speakerNotesTransitionPending {
        // No verified rollback committed: the engine may now be in another
        // mode, so retained pixels cannot be offered as the current display.
        self.tiledView.suspendRendering()
      }
      self.events.onError(failure)
    }
  }

  private func selectCell(reference: String, allowRange: Bool) throws {
    guard isCurrent, documentKind == .spreadsheet else {
      throw NitroImperativeActionFailure.unsupportedFailure(
        for: allowRange ? .goToRange : .goToCell
      )
    }
    selectionGeneration += 1
    let generation = selectionGeneration
    let partGeneration = navigationGeneration
    executeDocumentOperation { [weak self] in
      guard let self, self.documentOperations.isCurrentPartTransition(partGeneration) else { return }
      let selection = (try? self.document.selectCellReference(
        reference,
        allowRange: allowRange
      )).flatMap(parseCellSelection)
      DispatchQueue.main.async { [weak self] in
        guard let self, self.selectionGeneration == generation,
              self.documentOperations.isCurrentPartTransition(partGeneration) else { return }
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
    guard isCurrent, documentKind == .spreadsheet else { return }
    selectionGeneration += 1
    let generation = selectionGeneration
    let partGeneration = navigationGeneration
    executeDocumentOperation { [weak self] in
      guard let self, self.documentOperations.isCurrentPartTransition(partGeneration) else { return }
      let selection = (try? self.document.selectCell(
        atXTwips: xTwips,
        yTwips: yTwips
      )).flatMap(parseCellSelection)
      DispatchQueue.main.async { [weak self] in
        guard let self,
              self.selectionGeneration == generation,
              self.documentOperations.isCurrentPartTransition(partGeneration),
              let selection else { return }
        self.showCellSelection(selection)
      }
    }
  }

  private func selectText(atXTwips xTwips: Int, yTwips: Int) {
    guard isCurrent, documentKind == .text else { return }
    dismissTextSelection()
    selectionGeneration += 1
    let generation = selectionGeneration
    let partGeneration = navigationGeneration
    executeDocumentOperation { [weak self] in
      guard let self, self.documentOperations.isCurrentPartTransition(partGeneration) else { return }
      let selection = (try? self.document.selectText(
        atXTwips: xTwips,
        yTwips: yTwips
      )).flatMap(parseTextSelection)
      DispatchQueue.main.async { [weak self] in
        guard let self, self.selectionGeneration == generation,
              self.documentOperations.isCurrentPartTransition(partGeneration) else { return }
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
    guard isCurrent, documentKind != .spreadsheet, !speakerNotesTransitionPending,
          speakerNotesTarget == speakerNotesVisible else { return }
    if documentKind == .presentation && (presentationMode || speakerNotesVisible) {
      queryPresenterTap(xTwips: xTwips, yTwips: yTwips)
      return
    }
    let displayedPart = tiledView.currentPart
    let displayedNotes = speakerNotesPreview
    let requestedPresentationMode = presentationMode
    // Hit testing may be inert or resolve an external link without changing
    // the rendered part. Retire stale work without clearing visible pixels.
    let partGeneration = beginPartTransition(suspendRendering: false)
    let generation = documentOperations.advanceLinkGeneration()
    executeDocumentOperation { [weak self] in
      guard let self, self.documentOperations.isCurrentPartTransition(partGeneration),
            self.documentOperations.isCurrentLinkGeneration(generation) else { return }
      if self.documentKind == .presentation {
        // Off-part thumbnail painting can leave another native part active.
        // Establish the displayed part/mode inside this same serialized action,
        // before the pointer event, never after a genuine internal link jump.
        do {
          let target = try self.document.setSpeakerNotesVisible(
            displayedNotes, retainingPart: displayedPart
          )
          guard target.currentPart == displayedPart else {
            self.reportNavigationFailure(
              NitroRendererError.renderingFailed("The displayed slide could not be verified for hit testing."),
              generation: partGeneration
            )
            return
          }
        } catch {
          self.reportNavigationFailure(error, generation: partGeneration)
          return
        }
      }
      guard self.documentOperations.isCurrentLinkGeneration(generation) else { return }
      let uri = try? self.document.activateLink(
        atXTwips: xTwips,
        yTwips: yTwips
      )
      guard self.documentOperations.isCurrentLinkGeneration(generation) else { return }
      let nextInfo = self.document.info
      DispatchQueue.main.async { [weak self] in
        guard let self, self.documentOperations.isCurrentLinkGeneration(generation),
              self.presentationMode == requestedPresentationMode,
              self.commitPartTransition(
                nextInfo,
                generation: partGeneration,
                preserveViewport: true,
                preserveUnchangedDisplay: true
              ) else { return }
        if self.allowExternalLinks, let uri, !uri.isEmpty {
          self.events.onLinkPress(uri)
        }
      }
    }
  }

  private func queryPresenterTap(xTwips: Int, yTwips: Int) {
    guard isCurrent, !speakerNotesPreview, !speakerNotesTransitionPending,
          speakerNotesTarget == speakerNotesVisible else { return }
    let presenting = presentationMode
    let notesVisible = speakerNotesVisible
    let part = tiledView.currentPart
    let partGeneration = beginPartTransition(suspendRendering: false)
    let link = documentOperations.advanceLinkGeneration()
    let notesGeneration = speakerNotesGeneration
    executeDocumentOperation { [weak self] in
      guard let self, self.documentOperations.isCurrentPartTransition(partGeneration),
            self.documentOperations.isCurrentLinkGeneration(link) else { return }
      let result: NFVLibreOfficePresentationQuery
      do {
        result = try self.document.presentationPoint(part, notesMode: false, xTwips: xTwips, yTwips: yTwips)
      } catch {
        self.reportNavigationFailure(error, generation: partGeneration)
        return
      }
      DispatchQueue.main.async { [weak self] in
        guard let self, self.isCurrent, self.presentationMode == presenting,
              self.speakerNotesVisible == notesVisible, self.speakerNotesTarget == notesVisible,
              !self.speakerNotesPreview, !self.speakerNotesTransitionPending,
              self.speakerNotesGeneration == notesGeneration, self.tiledView.currentPart == part,
              self.documentOperations.isCurrentPartTransition(partGeneration),
              self.documentOperations.isCurrentLinkGeneration(link) else { return }
        // Consume this response before any navigation/event can re-enter UI.
        _ = self.documentOperations.advanceLinkGeneration()
        switch result.status {
        case .link:
          if result.targetPart >= 0 && result.targetPart != part { try? self.changePart(result.targetPart) }
          else if self.allowExternalLinks && !result.uri.isEmpty { self.events.onLinkPress(result.uri) }
        case .inert:
          if presenting && !notesVisible && result.nextPart >= 0 { try? self.changePart(result.nextPart) }
        default:
          break // Unknown, blocked, missing, last-slide and timeouts stay still.
        }
      }
    }
  }

  private func dismissTextSelection(clearNativeSelection: Bool = true) {
    guard isCurrent else { return }
    selectionGeneration += 1
    tiledView.setTextSelection([], text: "", allowCopy: false)
    guard clearNativeSelection else { return }
    executeDocumentOperation { [weak self] in
      guard let self else { return }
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
    guard isCurrent, !searchHits.isEmpty else { return }
    searchIndex = (searchIndex + offset + searchHits.count) % searchHits.count
    showSearchHit(at: searchIndex)
    events.onSearchResult(searchQuery, searchIndex + 1, searchHits.count)
  }

  private func showSearchHit(at index: Int) {
    guard isCurrent, searchHits.indices.contains(index),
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
    guard isCurrent else { return }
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
    // Empty means unread/unknown; do not invent a native worksheet name.
    worksheetNames[part] ?? ""
  }

  /** Publishes worker results before name-bearing UIKit events. Main thread only. */
  private func publishPartMetadata(_ snapshot: NitroLibreOfficePartMetadataSnapshot) {
    guard isCurrent else { return }
    worksheetNames = snapshot.names
    spreadsheetView?.setParts(snapshot.parts)
    presentationView?.setParts(snapshot.parts)
  }

  /** Worker-only native reads; at most one later retry for each unresolved part. */
  private func loadPartMetadataOnWorker() -> NitroLibreOfficePartMetadataSnapshot {
    partMetadataCache.load(
      readName: { part in
        guard self.isCurrent else { return nil }
        return try? self.document.partName(part)
      },
      readInfo: { part in
        guard self.isCurrent, let info = try? self.document.partInfo(part) else { return nil }
        return NitroLibreOfficePartMetadata(
          visible: info.isVisible, rightToLeft: info.isRightToLeft,
          masterPageCount: info.masterPageCount, mode: info.mode
        )
      }
    )
  }
}
