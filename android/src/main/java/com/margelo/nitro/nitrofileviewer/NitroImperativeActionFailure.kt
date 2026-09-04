package com.margelo.nitro.nitrofileviewer

enum class NitroImperativeAction {
  SEARCH,
  CLEAR_SEARCH,
  NEXT_SEARCH_RESULT,
  PREVIOUS_SEARCH_RESULT,
  GO_TO_PAGE,
  GO_TO_WORKSHEET,
  GO_TO_CELL,
  GO_TO_RANGE,
  GO_TO_SLIDE,
  NEXT_SLIDE,
  PREVIOUS_SLIDE,
  ENTER_PRESENTATION_MODE,
  EXIT_PRESENTATION_MODE,
  SET_ZOOM
}

enum class NitroImperativeFailureKind {
  RENDERING_FAILED,
  WORKSHEET_NOT_FOUND,
  UNSUPPORTED_WORKBOOK_FEATURE,
  SLIDE_NOT_FOUND,
  UNSUPPORTED_PRESENTATION_FEATURE
}

data class NitroImperativeActionFailure(
  val kind: NitroImperativeFailureKind,
  val message: String
) {
  companion object {
    fun defaultFailure(action: NitroImperativeAction): NitroImperativeActionFailure = when (action) {
      NitroImperativeAction.GO_TO_WORKSHEET -> NitroImperativeActionFailure(
        NitroImperativeFailureKind.WORKSHEET_NOT_FOUND,
        "The requested worksheet was not found."
      )
      NitroImperativeAction.GO_TO_CELL,
      NitroImperativeAction.GO_TO_RANGE -> NitroImperativeActionFailure(
        NitroImperativeFailureKind.UNSUPPORTED_WORKBOOK_FEATURE,
        "The requested workbook selection could not be displayed."
      )
      NitroImperativeAction.GO_TO_SLIDE,
      NitroImperativeAction.NEXT_SLIDE,
      NitroImperativeAction.PREVIOUS_SLIDE -> NitroImperativeActionFailure(
        NitroImperativeFailureKind.SLIDE_NOT_FOUND,
        "The requested slide was not found."
      )
      NitroImperativeAction.ENTER_PRESENTATION_MODE,
      NitroImperativeAction.EXIT_PRESENTATION_MODE -> NitroImperativeActionFailure(
        NitroImperativeFailureKind.UNSUPPORTED_PRESENTATION_FEATURE,
        "The active renderer does not support presentation mode."
      )
      else -> NitroImperativeActionFailure(
        NitroImperativeFailureKind.RENDERING_FAILED,
        "The renderer could not complete the action."
      )
    }

    fun unsupportedFailure(action: NitroImperativeAction): NitroImperativeActionFailure = when (action) {
      NitroImperativeAction.GO_TO_WORKSHEET,
      NitroImperativeAction.GO_TO_CELL,
      NitroImperativeAction.GO_TO_RANGE -> NitroImperativeActionFailure(
        NitroImperativeFailureKind.UNSUPPORTED_WORKBOOK_FEATURE,
        "The active renderer does not support this workbook action."
      )
      NitroImperativeAction.GO_TO_SLIDE,
      NitroImperativeAction.NEXT_SLIDE,
      NitroImperativeAction.PREVIOUS_SLIDE,
      NitroImperativeAction.ENTER_PRESENTATION_MODE,
      NitroImperativeAction.EXIT_PRESENTATION_MODE -> NitroImperativeActionFailure(
        NitroImperativeFailureKind.UNSUPPORTED_PRESENTATION_FEATURE,
        "The active renderer does not support this presentation action."
      )
      else -> NitroImperativeActionFailure(
        NitroImperativeFailureKind.RENDERING_FAILED,
        "The active renderer does not support this action."
      )
    }
  }
}

class NitroImperativeActionException(
  val failure: NitroImperativeActionFailure
) : UnsupportedOperationException(failure.message)
