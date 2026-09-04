package com.margelo.nitro.nitrofileviewer

import android.content.Context
import android.content.res.Configuration

internal data class ViewerPalette(
  val background: Int,
  val surface: Int,
  val text: Int,
  val secondaryText: Int,
  val grid: Int,
  val header: Int,
  val selected: Int,
  val alternateRow: Int,
  val codeBackground: Int,
  val quote: Int,
  val link: Int,
  val searchHighlight: Int,
  val activeSearchHighlight: Int
) {
  companion object {
    val LIGHT = ViewerPalette(
      background = 0xFFFFFFFF.toInt(),
      surface = 0xFFFFFFFF.toInt(),
      text = 0xFF111827.toInt(),
      secondaryText = 0xFF6B7280.toInt(),
      grid = 0xFFD1D5DB.toInt(),
      header = 0xFFF3F4F6.toInt(),
      selected = 0xFFDBEAFE.toInt(),
      alternateRow = 0xFFF9FAFB.toInt(),
      codeBackground = 0xFFF3F4F6.toInt(),
      quote = 0xFF9CA3AF.toInt(),
      link = 0xFF2563EB.toInt(),
      searchHighlight = 0x66FFD54F,
      activeSearchHighlight = 0xFFFFB74D.toInt()
    )

    val DARK = ViewerPalette(
      background = 0xFF0F172A.toInt(),
      surface = 0xFF111827.toInt(),
      text = 0xFFF9FAFB.toInt(),
      secondaryText = 0xFF9CA3AF.toInt(),
      grid = 0xFF4B5563.toInt(),
      header = 0xFF1F2937.toInt(),
      selected = 0xFF1E3A5F.toInt(),
      alternateRow = 0xFF18202F.toInt(),
      codeBackground = 0xFF374151.toInt(),
      quote = 0xFFD1D5DB.toInt(),
      link = 0xFF60A5FA.toInt(),
      searchHighlight = 0x997A6500.toInt(),
      activeSearchHighlight = 0xFF9A5200.toInt()
    )

    fun forTheme(theme: ViewerTheme, systemIsDark: Boolean): ViewerPalette = when (theme) {
      ViewerTheme.LIGHT -> LIGHT
      ViewerTheme.DARK -> DARK
      ViewerTheme.SYSTEM -> if (systemIsDark) DARK else LIGHT
    }

    fun resolve(context: Context, theme: ViewerTheme): ViewerPalette {
      val nightMode = context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK
      return forTheme(theme, nightMode == Configuration.UI_MODE_NIGHT_YES)
    }
  }
}
