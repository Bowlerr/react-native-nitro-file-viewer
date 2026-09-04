import Foundation

public enum NitroImperativeAction: CaseIterable {
  case search
  case clearSearch
  case nextSearchResult
  case previousSearchResult
  case goToPage
  case goToWorksheet
  case goToCell
  case goToRange
  case goToSlide
  case nextSlide
  case previousSlide
  case enterPresentationMode
  case exitPresentationMode
  case setZoom
}

public enum NitroImperativeFailureKind: String, CaseIterable {
  case renderingFailed = "RENDERING_FAILED"
  case worksheetNotFound = "WORKSHEET_NOT_FOUND"
  case unsupportedWorkbookFeature = "UNSUPPORTED_WORKBOOK_FEATURE"
  case slideNotFound = "SLIDE_NOT_FOUND"
  case unsupportedPresentationFeature = "UNSUPPORTED_PRESENTATION_FEATURE"
}

/// A content-free, stable failure suitable for crossing the React Native boundary.
public struct NitroImperativeActionFailure: Error, Equatable {
  public let kind: NitroImperativeFailureKind
  public let message: String

  public init(kind: NitroImperativeFailureKind, message: String) {
    self.kind = kind
    self.message = message
  }

  public static func defaultFailure(for action: NitroImperativeAction) -> Self {
    switch action {
    case .goToWorksheet:
      return Self(kind: .worksheetNotFound, message: "The requested worksheet was not found.")
    case .goToCell, .goToRange:
      return Self(
        kind: .unsupportedWorkbookFeature,
        message: "The requested workbook selection could not be displayed."
      )
    case .goToSlide, .nextSlide, .previousSlide:
      return Self(kind: .slideNotFound, message: "The requested slide was not found.")
    case .enterPresentationMode, .exitPresentationMode:
      return Self(
        kind: .unsupportedPresentationFeature,
        message: "The active renderer does not support presentation mode."
      )
    case .search, .clearSearch, .nextSearchResult, .previousSearchResult, .goToPage, .setZoom:
      return Self(kind: .renderingFailed, message: "The renderer could not complete the action.")
    }
  }

  public static func unsupportedFailure(for action: NitroImperativeAction) -> Self {
    switch action {
    case .goToWorksheet, .goToCell, .goToRange:
      return Self(
        kind: .unsupportedWorkbookFeature,
        message: "The active renderer does not support this workbook action."
      )
    case .goToSlide, .nextSlide, .previousSlide, .enterPresentationMode, .exitPresentationMode:
      return Self(
        kind: .unsupportedPresentationFeature,
        message: "The active renderer does not support this presentation action."
      )
    case .search, .clearSearch, .nextSearchResult, .previousSearchResult, .goToPage, .setZoom:
      return Self(kind: .renderingFailed, message: "The active renderer does not support this action.")
    }
  }
}
