package com.margelo.nitro.nitrofileviewer

import org.junit.Assert.assertEquals
import org.junit.Assert.fail
import org.junit.Test

class LibreOfficeDocumentInfoTest {
  @Test
  fun mapsNativeDocumentInfoWithoutNarrowingDimensions() {
    val info = LibreOfficeDocumentInfo.fromNative(
      longArrayOf(2, 42, 18, 3, 2_147_483_648L, 9_000_000_000L, 1)
    )

    assertEquals(LibreOfficeDocumentKind.PRESENTATION, info.kind)
    assertEquals(42, info.partCount)
    assertEquals(18, info.pageCount)
    assertEquals(3, info.currentPart)
    assertEquals(2_147_483_648L, info.widthTwips)
    assertEquals(9_000_000_000L, info.heightTwips)
    assertEquals(1, info.pixelFormat)
  }

  @Test
  fun rejectsMalformedNativeDocumentInfo() {
    try {
      LibreOfficeDocumentInfo.fromNative(longArrayOf(0, 1, 2))
      fail("Expected malformed native metadata to be rejected.")
    } catch (_: IllegalArgumentException) {
      // Expected.
    }
  }
}
