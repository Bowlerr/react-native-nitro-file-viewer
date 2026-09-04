package com.margelo.nitro.nitrofileviewer

import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class ViewerPaletteTest {
  @Test
  fun `explicit themes do not depend on the system appearance`() {
    assertSame(ViewerPalette.LIGHT, ViewerPalette.forTheme(ViewerTheme.LIGHT, true))
    assertSame(ViewerPalette.DARK, ViewerPalette.forTheme(ViewerTheme.DARK, false))
  }

  @Test
  fun `system theme follows the current night mode`() {
    assertSame(ViewerPalette.LIGHT, ViewerPalette.forTheme(ViewerTheme.SYSTEM, false))
    assertSame(ViewerPalette.DARK, ViewerPalette.forTheme(ViewerTheme.SYSTEM, true))
  }

  @Test
  fun `text secondary text and links meet normal-text contrast`() {
    listOf(ViewerPalette.LIGHT, ViewerPalette.DARK).forEach { palette ->
      assertTrue(contrast(palette.text, palette.surface) >= 4.5)
      assertTrue(contrast(palette.secondaryText, palette.background) >= 4.5)
      assertTrue(contrast(palette.link, palette.surface) >= 4.5)
    }
  }

  @Test
  fun `document surfaces use opaque deterministic colours`() {
    listOf(ViewerPalette.LIGHT, ViewerPalette.DARK).forEach { palette ->
      listOf(
        palette.background,
        palette.surface,
        palette.text,
        palette.secondaryText,
        palette.grid,
        palette.header,
        palette.selected,
        palette.alternateRow,
        palette.codeBackground,
        palette.quote,
        palette.link,
        palette.activeSearchHighlight
      ).forEach { color -> assertEquals(0xFF, color ushr 24) }
    }
  }

  private fun contrast(first: Int, second: Int): Double {
    val light = max(luminance(first), luminance(second))
    val dark = min(luminance(first), luminance(second))
    return (light + 0.05) / (dark + 0.05)
  }

  private fun luminance(color: Int): Double {
    fun channel(shift: Int): Double {
      val value = ((color ushr shift) and 0xFF) / 255.0
      return if (value <= 0.04045) value / 12.92 else ((value + 0.055) / 1.055).pow(2.4)
    }
    return 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0)
  }
}
