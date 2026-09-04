package com.margelo.nitro.nitrofileviewer

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class NitroImperativeActionFailureTest {
  @Test
  fun `maps workbook and presentation actions to stable typed failures`() {
    assertEquals(
      NitroImperativeFailureKind.WORKSHEET_NOT_FOUND,
      NitroImperativeActionFailure.defaultFailure(
        NitroImperativeAction.GO_TO_WORKSHEET
      ).kind
    )
    assertEquals(
      NitroImperativeFailureKind.UNSUPPORTED_WORKBOOK_FEATURE,
      NitroImperativeActionFailure.unsupportedFailure(
        NitroImperativeAction.GO_TO_WORKSHEET
      ).kind
    )
    assertEquals(
      NitroImperativeFailureKind.SLIDE_NOT_FOUND,
      NitroImperativeActionFailure.defaultFailure(NitroImperativeAction.GO_TO_SLIDE).kind
    )
    assertEquals(
      NitroImperativeFailureKind.UNSUPPORTED_PRESENTATION_FEATURE,
      NitroImperativeActionFailure.unsupportedFailure(
        NitroImperativeAction.ENTER_PRESENTATION_MODE
      ).kind
    )
  }

  @Test
  fun `uses bounded content-free messages and preserves typed exceptions`() {
    NitroImperativeAction.entries.forEach { action ->
      val failure = NitroImperativeActionFailure.defaultFailure(action)
      assertTrue(failure.message.isNotEmpty())
      assertTrue(failure.message.length <= 128)
    }
    val failure = NitroImperativeActionFailure.unsupportedFailure(
      NitroImperativeAction.GO_TO_RANGE
    )
    assertEquals(failure, NitroImperativeActionException(failure).failure)
  }
}
