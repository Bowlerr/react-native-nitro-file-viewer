import Foundation
import UIKit

/// A vendor-neutral request passed to an optional native renderer engine.
/// Providers must render locally and must not upload or mutate `sourceURL`.
public struct NitroRendererRequest {
  public let sourceURL: URL
  public let format: String
  public let displayName: String
  public let mimeType: String
  public let password: String?
  public let allowCopy: Bool
  public let allowExternalLinks: Bool
  public let maxDecompressedSizeBytes: Int64
  public let maxPageCount: Int
  public let maxWorksheetCount: Int
  public let maxSlideCount: Int
  public let maxRowCount: Int
  public let maxColumnCount: Int
  public let maxPopulatedCells: Int
  public let maxFormulaCount: Int
  public let maxFormulaRecursionDepth: Int
  public let maxXMLDepth: Int
  public let maxRelationshipCount: Int
  public let maxSharedStringCount: Int
  public let maxStyleCount: Int
  public let maxEmbeddedObjectCount: Int
  public let maxDecodedImagePixels: Int
  public let maxFieldLengthBytes: Int
  public let maxLineLengthBytes: Int
  public let maxDecodedTextBytes: Int64
  public let maxProcessingTimeMilliseconds: Int
  public let maxRenderingTimeMilliseconds: Int
  public let maxCacheBytes: Int64

  public init(
    sourceURL: URL,
    format: String,
    displayName: String,
    mimeType: String,
    password: String?,
    allowCopy: Bool,
    allowExternalLinks: Bool,
    maxDecompressedSizeBytes: Int64,
    maxPageCount: Int,
    maxWorksheetCount: Int,
    maxSlideCount: Int,
    maxRowCount: Int,
    maxColumnCount: Int,
    maxPopulatedCells: Int,
    maxFormulaCount: Int,
    maxFormulaRecursionDepth: Int,
    maxXMLDepth: Int,
    maxRelationshipCount: Int,
    maxSharedStringCount: Int,
    maxStyleCount: Int,
    maxEmbeddedObjectCount: Int,
    maxDecodedImagePixels: Int,
    maxFieldLengthBytes: Int,
    maxLineLengthBytes: Int,
    maxDecodedTextBytes: Int64,
    maxProcessingTimeMilliseconds: Int,
    maxRenderingTimeMilliseconds: Int,
    maxCacheBytes: Int64
  ) {
    self.sourceURL = sourceURL
    self.format = format
    self.displayName = displayName
    self.mimeType = mimeType
    self.password = password
    self.allowCopy = allowCopy
    self.allowExternalLinks = allowExternalLinks
    self.maxDecompressedSizeBytes = maxDecompressedSizeBytes
    self.maxPageCount = maxPageCount
    self.maxWorksheetCount = maxWorksheetCount
    self.maxSlideCount = maxSlideCount
    self.maxRowCount = maxRowCount
    self.maxColumnCount = maxColumnCount
    self.maxPopulatedCells = maxPopulatedCells
    self.maxFormulaCount = maxFormulaCount
    self.maxFormulaRecursionDepth = maxFormulaRecursionDepth
    self.maxXMLDepth = maxXMLDepth
    self.maxRelationshipCount = maxRelationshipCount
    self.maxSharedStringCount = maxSharedStringCount
    self.maxStyleCount = maxStyleCount
    self.maxEmbeddedObjectCount = maxEmbeddedObjectCount
    self.maxDecodedImagePixels = maxDecodedImagePixels
    self.maxFieldLengthBytes = maxFieldLengthBytes
    self.maxLineLengthBytes = maxLineLengthBytes
    self.maxDecodedTextBytes = maxDecodedTextBytes
    self.maxProcessingTimeMilliseconds = maxProcessingTimeMilliseconds
    self.maxRenderingTimeMilliseconds = maxRenderingTimeMilliseconds
    self.maxCacheBytes = maxCacheBytes
  }
}

public enum NitroRendererProgressStage: String {
  case decrypting
  case parsing
  case layingOut
  case rendering
}

public struct NitroRendererMetadata {
  public let title: String
  public let author: String
  public let pageCount: Int
  public let worksheetCount: Int
  public let slideCount: Int
  public let isEncrypted: Bool

  public init(
    title: String = "",
    author: String = "",
    pageCount: Int = 0,
    worksheetCount: Int = 0,
    slideCount: Int = 0,
    isEncrypted: Bool = false
  ) {
    self.title = title
    self.author = author
    self.pageCount = pageCount
    self.worksheetCount = worksheetCount
    self.slideCount = slideCount
    self.isEncrypted = isEncrypted
  }
}

public struct NitroRendererCapabilities {
  public let paginated: Bool
  public let searchable: Bool
  public let selectable: Bool
  public let zoomable: Bool
  public let encryptionSupported: Bool
  public let copyingPermitted: Bool
  public let supportsThumbnails: Bool
  public let supportsTextReflow: Bool
  public let supportsWorksheets: Bool
  public let supportsCellSelection: Bool
  public let supportsCharts: Bool
  public let supportsSlides: Bool
  public let supportsSpeakerNotes: Bool
  public let supportsPresentationMode: Bool
  public let supportsAnimations: Bool

  public init(
    paginated: Bool = false,
    searchable: Bool = false,
    selectable: Bool = false,
    zoomable: Bool = false,
    encryptionSupported: Bool = false,
    copyingPermitted: Bool = false,
    supportsThumbnails: Bool = false,
    supportsTextReflow: Bool = false,
    supportsWorksheets: Bool = false,
    supportsCellSelection: Bool = false,
    supportsCharts: Bool = false,
    supportsSlides: Bool = false,
    supportsSpeakerNotes: Bool = false,
    supportsPresentationMode: Bool = false,
    supportsAnimations: Bool = false
  ) {
    self.paginated = paginated
    self.searchable = searchable
    self.selectable = selectable
    self.zoomable = zoomable
    self.encryptionSupported = encryptionSupported
    self.copyingPermitted = copyingPermitted
    self.supportsThumbnails = supportsThumbnails
    self.supportsTextReflow = supportsTextReflow
    self.supportsWorksheets = supportsWorksheets
    self.supportsCellSelection = supportsCellSelection
    self.supportsCharts = supportsCharts
    self.supportsSlides = supportsSlides
    self.supportsSpeakerNotes = supportsSpeakerNotes
    self.supportsPresentationMode = supportsPresentationMode
    self.supportsAnimations = supportsAnimations
  }
}

public enum NitroRendererError: Error {
  case passwordRequired
  case passwordRejected
  case unsupportedEncryption(String)
  case corruptedDocument(String)
  case securityLimitExceeded(String)
  case cellLimitExceeded(String)
  case slideLimitExceeded(String)
  case parsingTimedOut(String)
  case cancelled
  case renderingFailed(String)
  case actionFailed(NitroImperativeActionFailure)
  case unsupportedEncryptedDocument(String)
}

public protocol NitroRendererTask: AnyObject {
  func cancel()
}

public struct NitroRendererSessionEvents {
  public let onPageChange: (Int, Int) -> Void
  public let onWorksheetChange: (Int, String, Int) -> Void
  public let onCellSelect: (String, String, String, String) -> Void
  public let onSlideChange: (Int, Int) -> Void
  public let onLinkPress: (String) -> Void
  public let onSearchResult: (String, Int, Int) -> Void
  public let onError: (NitroRendererError) -> Void

  public init(
    onPageChange: @escaping (Int, Int) -> Void = { _, _ in },
    onWorksheetChange: @escaping (Int, String, Int) -> Void = { _, _, _ in },
    onCellSelect: @escaping (String, String, String, String) -> Void = { _, _, _, _ in },
    onSlideChange: @escaping (Int, Int) -> Void = { _, _ in },
    onLinkPress: @escaping (String) -> Void = { _ in },
    onSearchResult: @escaping (String, Int, Int) -> Void = { _, _, _ in },
    onError: @escaping (NitroRendererError) -> Void = { _ in }
  ) {
    self.onPageChange = onPageChange
    self.onWorksheetChange = onWorksheetChange
    self.onCellSelect = onCellSelect
    self.onSlideChange = onSlideChange
    self.onLinkPress = onLinkPress
    self.onSearchResult = onSearchResult
    self.onError = onError
  }
}

/// A live provider-owned document. Calls arrive on the main thread.
public protocol NitroRendererSession: AnyObject {
  var view: UIView { get }
  var metadata: NitroRendererMetadata { get }
  var capabilities: NitroRendererCapabilities { get }

  func setEventHandlers(_ events: NitroRendererSessionEvents)
  func search(_ query: String, scope: String) throws
  func clearSearch() throws
  func nextSearchResult() throws
  func previousSearchResult() throws
  func goToPage(_ page: Int) throws
  func goToWorksheet(_ indexOrName: String) throws
  func goToCell(_ cellReference: String) throws
  func goToRange(_ rangeReference: String) throws
  func goToSlide(_ slide: Int) throws
  func nextSlide() throws
  func previousSlide() throws
  func enterPresentationMode() throws
  func exitPresentationMode() throws
  func setZoom(_ scale: Double) throws
  func clearTemporaryData()
  func close()
}

public extension NitroRendererSession {
  func setEventHandlers(_: NitroRendererSessionEvents) {}
  func search(_: String, scope _: String) throws {
    throw NitroImperativeActionFailure.unsupportedFailure(for: .search)
  }
  func clearSearch() throws {
    throw NitroImperativeActionFailure.unsupportedFailure(for: .clearSearch)
  }
  func nextSearchResult() throws {
    throw NitroImperativeActionFailure.unsupportedFailure(for: .nextSearchResult)
  }
  func previousSearchResult() throws {
    throw NitroImperativeActionFailure.unsupportedFailure(for: .previousSearchResult)
  }
  func goToPage(_: Int) throws {
    throw NitroImperativeActionFailure.unsupportedFailure(for: .goToPage)
  }
  func goToWorksheet(_: String) throws {
    throw NitroImperativeActionFailure.unsupportedFailure(for: .goToWorksheet)
  }
  func goToCell(_: String) throws {
    throw NitroImperativeActionFailure.unsupportedFailure(for: .goToCell)
  }
  func goToRange(_: String) throws {
    throw NitroImperativeActionFailure.unsupportedFailure(for: .goToRange)
  }
  func goToSlide(_: Int) throws {
    throw NitroImperativeActionFailure.unsupportedFailure(for: .goToSlide)
  }
  func nextSlide() throws {
    throw NitroImperativeActionFailure.unsupportedFailure(for: .nextSlide)
  }
  func previousSlide() throws {
    throw NitroImperativeActionFailure.unsupportedFailure(for: .previousSlide)
  }
  func enterPresentationMode() throws {
    throw NitroImperativeActionFailure.unsupportedFailure(for: .enterPresentationMode)
  }
  func exitPresentationMode() throws {
    throw NitroImperativeActionFailure.unsupportedFailure(for: .exitPresentationMode)
  }
  func setZoom(_: Double) throws {
    throw NitroImperativeActionFailure.unsupportedFailure(for: .setZoom)
  }
  func clearTemporaryData() {}
}

public enum NitroRendererSessionError: Error {
  case unsupportedAction
}

public protocol NitroDocumentRendererProvider: AnyObject {
  var identifier: String { get }
  func canRender(format: String) -> Bool

  /// Completion and progress may be called from any queue. The returned task must
  /// promptly stop expensive work when cancelled.
  func prepare(
    request: NitroRendererRequest,
    progress: @escaping (NitroRendererProgressStage, Double) -> Void,
    completion: @escaping (Result<any NitroRendererSession, NitroRendererError>) -> Void
  ) -> any NitroRendererTask
}

/// Process-wide registry used by optional renderer adapter pods.
public final class NitroRendererProviderRegistry {
  public static let shared = NitroRendererProviderRegistry()

  private let lock = NSLock()
  private var providers: [any NitroDocumentRendererProvider] = []

  private init() {}

  public func register(_ provider: any NitroDocumentRendererProvider) {
    lock.lock()
    defer { lock.unlock() }
    providers.removeAll { $0.identifier == provider.identifier }
    providers.append(provider)
  }

  public func unregister(identifier: String) {
    lock.lock()
    defer { lock.unlock() }
    providers.removeAll { $0.identifier == identifier }
  }

  func provider(for format: String) -> (any NitroDocumentRendererProvider)? {
    lock.lock()
    defer { lock.unlock() }
    return providers.reversed().first { $0.canRender(format: format) }
  }
}
