package com.margelo.nitro.nitrofileviewer

import java.nio.charset.StandardCharsets
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LibreOfficeFormatKindTest {
  @Test
  fun `accepts each supported format only for its rendered document family`() {
    listOf("doc", "docx", "rtf", "odt").forEach { format ->
      assertTrue(formatMatchesDocumentKind(format, LibreOfficeDocumentKind.TEXT))
      assertFalse(formatMatchesDocumentKind(format, LibreOfficeDocumentKind.SPREADSHEET))
      assertFalse(formatMatchesDocumentKind(format, LibreOfficeDocumentKind.PRESENTATION))
    }
    listOf("xls", "xlsx", "ods").forEach { format ->
      assertTrue(formatMatchesDocumentKind(format, LibreOfficeDocumentKind.SPREADSHEET))
      assertFalse(formatMatchesDocumentKind(format, LibreOfficeDocumentKind.TEXT))
      assertFalse(formatMatchesDocumentKind(format, LibreOfficeDocumentKind.PRESENTATION))
    }
    listOf("ppt", "pptx", "pps", "ppsx", "odp").forEach { format ->
      assertTrue(formatMatchesDocumentKind(format, LibreOfficeDocumentKind.PRESENTATION))
      assertFalse(formatMatchesDocumentKind(format, LibreOfficeDocumentKind.TEXT))
      assertFalse(formatMatchesDocumentKind(format, LibreOfficeDocumentKind.SPREADSHEET))
    }
  }

  @Test
  fun `rejects unknown and non-viewer document families`() {
    assertFalse(formatMatchesDocumentKind("docx", LibreOfficeDocumentKind.DRAWING))
    assertFalse(formatMatchesDocumentKind("xlsx", LibreOfficeDocumentKind.OTHER))
    assertFalse(formatMatchesDocumentKind("pdf", LibreOfficeDocumentKind.TEXT))
    assertFalse(formatMatchesDocumentKind("unknown", LibreOfficeDocumentKind.PRESENTATION))
  }

  @Test
  fun `only presentation show formats start in presentation mode`() {
    listOf("pps", "PPS", "ppsx", "PPSX").forEach { format ->
      assertTrue(shouldStartLibreOfficePresentationMode(format))
    }
    listOf("ppt", "pptx", "odp", "docx", "unknown").forEach { format ->
      assertFalse(shouldStartLibreOfficePresentationMode(format))
    }
  }

  @Test
  fun `presentation modes expose stable accessible state descriptions`() {
    assertEquals(
      "Presentation mode",
      libreOfficePresentationAccessibilityState(
        presentationMode = true,
        speakerNotesVisible = false
      )
    )
    assertEquals(
      "Speaker notes",
      libreOfficePresentationAccessibilityState(
        presentationMode = false,
        speakerNotesVisible = true
      )
    )
    assertNull(
      libreOfficePresentationAccessibilityState(
        presentationMode = false,
        speakerNotesVisible = false
      )
    )
  }

  @Test
  fun `document navigation follows the system animator setting`() {
    assertTrue(shouldAnimateNativeDocumentNavigation(animatorsEnabled = true))
    assertFalse(shouldAnimateNativeDocumentNavigation(animatorsEnabled = false))
  }

  @Test
  fun `accepts only bounded valid UTF-8 hyperlink callback payloads`() {
    assertEquals(
      "https://example.invalid/path?q=%E2%9C%93",
      parseLibreOfficeHyperlink(
        "https://example.invalid/path?q=%E2%9C%93".toByteArray(StandardCharsets.UTF_8)
      )
    )
    assertNull(parseLibreOfficeHyperlink(byteArrayOf()))
    assertNull(parseLibreOfficeHyperlink(byteArrayOf(0xC3.toByte(), 0x28)))
    assertNull(parseLibreOfficeHyperlink(
      ByteArray(LibreOfficeWorkerProtocol.MAXIMUM_HYPERLINK_BYTES + 1) { 'a'.code.toByte() }
    ))
  }
}
