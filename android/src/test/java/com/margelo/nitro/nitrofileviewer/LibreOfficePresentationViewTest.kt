package com.margelo.nitro.nitrofileviewer

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class LibreOfficePresentationViewTest {
  @Test
  fun `worksheet targets accept bounded indexes and names`() {
    val parts = listOf(
      LibreOfficePartDescriptor(0, "Summary", visible = true),
      LibreOfficePartDescriptor(1, "North Region", visible = false),
      LibreOfficePartDescriptor(2, "Q4", visible = true)
    )
    assertEquals(1, resolveLibreOfficeWorksheetTarget("1", parts))
    assertEquals(1, resolveLibreOfficeWorksheetTarget("North Region", parts))
    assertEquals(2, resolveLibreOfficeWorksheetTarget("q4", parts))
    assertEquals(null, resolveLibreOfficeWorksheetTarget("3", parts))
    assertEquals(null, resolveLibreOfficeWorksheetTarget("Missing", parts))
  }

  @Test
  fun `presentation stepping skips hidden slides without renumbering parts`() {
    val parts = listOf(
      LibreOfficePartDescriptor(0, "Slide 1", visible = true),
      LibreOfficePartDescriptor(1, "Slide 2", visible = false),
      LibreOfficePartDescriptor(2, "Slide 3", visible = true),
      LibreOfficePartDescriptor(3, "Slide 4", visible = false)
    )
    assertEquals(2, adjacentVisibleLibreOfficePart(0, 1, parts))
    assertEquals(0, adjacentVisibleLibreOfficePart(2, -1, parts))
    assertEquals(null, adjacentVisibleLibreOfficePart(2, 1, parts))
    assertEquals(null, adjacentVisibleLibreOfficePart(0, -1, parts))
  }

  @Test
  fun `thumbnail cache is one eighth with an eight MiB ceiling`() {
    assertEquals(1L, libreOfficeThumbnailCacheBytes(1))
    assertEquals(4L * 1024 * 1024, libreOfficeThumbnailCacheBytes(32L * 1024 * 1024))
    assertEquals(8L * 1024 * 1024, libreOfficeThumbnailCacheBytes(512L * 1024 * 1024))
  }

  @Test
  fun `thumbnail dimensions stay inside byte and edge limits`() {
    val regular = libreOfficeThumbnailSize(360, 16_000, 9_000, 4 * 1024 * 1024)
    assertEquals(LibreOfficeThumbnailSize(360, 203), regular)
    assertTrue(regular.width.toLong() * regular.height * 4 <= 4 * 1024 * 1024)

    val hostileAspect = libreOfficeThumbnailSize(10_000, 1, Long.MAX_VALUE, 4_096)
    assertTrue(hostileAspect.width in 1..1024)
    assertTrue(hostileAspect.height in 1..1024)
    assertTrue(hostileAspect.width.toLong() * hostileAspect.height * 4 <= 4_096)
  }
}
