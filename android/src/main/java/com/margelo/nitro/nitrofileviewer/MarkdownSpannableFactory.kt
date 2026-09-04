package com.margelo.nitro.nitrofileviewer

import android.graphics.Typeface
import android.text.SpannableString
import android.text.Spanned
import android.text.TextPaint
import android.text.style.BackgroundColorSpan
import android.text.style.ClickableSpan
import android.text.style.QuoteSpan
import android.text.style.RelativeSizeSpan
import android.text.style.StyleSpan
import android.text.style.TypefaceSpan
import android.view.View
internal object MarkdownSpannableFactory {
  fun create(
    document: SafeMarkdownDocument,
    palette: ViewerPalette,
    linksEnabled: Boolean,
    onLinkPress: (String) -> Unit
  ): SpannableString {
    val result = SpannableString(document.text)
    document.styles.forEach { range ->
      when (range.kind) {
        MarkdownStyleKind.STRONG -> result.add(StyleSpan(Typeface.BOLD), range)
        MarkdownStyleKind.EMPHASIS -> result.add(StyleSpan(Typeface.ITALIC), range)
        MarkdownStyleKind.CODE -> {
          result.add(TypefaceSpan("monospace"), range)
          result.add(BackgroundColorSpan(palette.codeBackground), range)
        }
        MarkdownStyleKind.HEADING -> {
          result.add(StyleSpan(Typeface.BOLD), range)
          val scale = when (range.level) {
            1 -> 1.75f
            2 -> 1.5f
            3 -> 1.3f
            4 -> 1.15f
            else -> 1.05f
          }
          result.add(RelativeSizeSpan(scale), range)
        }
        MarkdownStyleKind.BLOCK_QUOTE -> result.add(
          QuoteSpan(palette.quote),
          range
        )
      }
    }
    if (linksEnabled) {
      document.links.forEach { range ->
        result.setSpan(
          HostControlledLinkSpan(range.uri, palette.link, onLinkPress),
          range.start,
          range.endExclusive,
          Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
        )
      }
    }
    return result
  }

  private fun SpannableString.add(span: Any, range: MarkdownStyleRange) {
    setSpan(span, range.start, range.endExclusive, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
  }

  private class HostControlledLinkSpan(
    private val uri: String,
    private val color: Int,
    private val onLinkPress: (String) -> Unit
  ) : ClickableSpan() {
    override fun onClick(widget: View) {
      onLinkPress(uri)
    }

    override fun updateDrawState(drawState: TextPaint) {
      super.updateDrawState(drawState)
      drawState.color = color
      drawState.isUnderlineText = true
    }
  }
}
