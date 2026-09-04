package com.margelo.nitro.nitrofileviewer

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class LibreOfficePartMetadataBatchTest {
  @Test
  fun `maximum spreadsheet metadata uses a bounded number of Binder calls`() {
    val calls = libreOfficePartMetadataBatchCount(
      LibreOfficeDocumentKind.SPREADSHEET,
      512
    )

    assertEquals(16, calls)
    assertTrue(calls < 512)
  }

  @Test
  fun `maximum presentation metadata uses ten Binder calls instead of ten thousand`() {
    val calls = libreOfficePartMetadataBatchCount(
      LibreOfficeDocumentKind.PRESENTATION,
      10_000
    )

    assertEquals(10, calls)
    assertTrue(calls < 10_000)
  }

  @Test
  fun `empty metadata needs no worker request`() {
    assertEquals(
      0,
      libreOfficePartMetadataBatchCount(LibreOfficeDocumentKind.TEXT, 0)
    )
  }
}
