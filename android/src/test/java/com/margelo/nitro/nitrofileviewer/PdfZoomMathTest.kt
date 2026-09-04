package com.margelo.nitro.nitrofileviewer

import org.junit.Assert.assertEquals
import org.junit.Test

class PdfZoomMathTest {
  @Test
  fun `bounds document zoom to the supported range`() {
    assertEquals(1f, PdfZoomMath.boundedZoom(0.25f))
    assertEquals(2.5f, PdfZoomMath.boundedZoom(2.5f))
    assertEquals(4f, PdfZoomMath.boundedZoom(12f))
  }

  @Test
  fun `double tap toggles between fit width and two times zoom`() {
    assertEquals(2f, PdfZoomMath.doubleTapZoom(1f))
    assertEquals(1f, PdfZoomMath.doubleTapZoom(1.01f))
    assertEquals(1f, PdfZoomMath.doubleTapZoom(4f))
  }

  @Test
  fun `keeps the gesture focus over the same document coordinate`() {
    assertEquals(
      300f,
      PdfZoomMath.offsetKeepingFocus(
        oldOffset = 0f,
        focus = 300f,
        oldZoom = 1f,
        newZoom = 2f,
        viewportWidth = 1_000
      )
    )
    assertEquals(
      0f,
      PdfZoomMath.offsetKeepingFocus(
        oldOffset = 300f,
        focus = 300f,
        oldZoom = 2f,
        newZoom = 1f,
        viewportWidth = 1_000
      )
    )
  }

  @Test
  fun `clamps horizontal panning to the zoomed document width`() {
    assertEquals(0f, PdfZoomMath.clampOffset(-10f, 2f, 1_000))
    assertEquals(750f, PdfZoomMath.clampOffset(750f, 2f, 1_000))
    assertEquals(1_000f, PdfZoomMath.clampOffset(1_500f, 2f, 1_000))
  }
}
