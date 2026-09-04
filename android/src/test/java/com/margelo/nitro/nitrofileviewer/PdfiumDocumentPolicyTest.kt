package com.margelo.nitro.nitrofileviewer

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PdfiumDocumentPolicyTest {
  @Test
  fun `unencrypted documents allow copying without a permission dictionary`() {
    assertTrue(PdfiumDocumentPolicy.copyingPermitted(-1, 0))
  }

  @Test
  fun `encrypted documents require the PDF extraction permission bit`() {
    assertFalse(PdfiumDocumentPolicy.copyingPermitted(6, 0xFFFF_FFECL))
    assertTrue(PdfiumDocumentPolicy.copyingPermitted(6, 0xFFFF_FFFCL))
  }

  @Test
  fun `outline is aligned sanitized bounded and page validated`() {
    val outline = PdfiumDocumentPolicy.boundedOutline(
      arrayOf("  Overview\u0000 ", "Invalid page", "Details", "Ignored"),
      intArrayOf(0, 99, 1, 0),
      intArrayOf(-4, 2, 99, 0),
      pageCount = 2,
      maximumItems = 3,
      maximumDepth = 8,
      maximumTitleCharacters = 16
    )

    assertEquals(
      listOf(
        PdfOutlineItem("Overview", 0, 0),
        PdfOutlineItem("Details", 1, 8)
      ),
      outline
    )
  }

  @Test
  fun `metadata text strips controls and remains bounded`() {
    assertEquals("Titl", PdfiumDocumentPolicy.boundedText("  Ti\u0000tle ignored", 7))
  }
}
