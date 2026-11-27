package com.margelo.nitro.nitrofileviewer

import android.content.res.ColorStateList
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorFilter
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.InsetDrawable
import android.graphics.drawable.RippleDrawable
import android.view.View
import androidx.recyclerview.widget.RecyclerView

/** Body text size shared by the text renderers; the iOS body style is 17 points. */
internal const val BASE_TEXT_SIZE_SP = 17.0

/**
 * Shapes shared by the native strips so Android chrome reads the same as the
 * iOS viewer: rounded selections and pills on a quiet strip background.
 */
internal object ViewerChromeStyle {
  const val STRIP_BACKGROUND = 0xFFF3F4F6.toInt()
  const val ACCENT = 0xFF2563EB.toInt()
  const val HAIRLINE = 0x33000000
  private const val PRESSED = 0x1F000000
  private const val SELECTION_RADIUS_DP = 6f

  fun rounded(color: Int, radiusPx: Float): GradientDrawable = GradientDrawable().apply {
    setColor(color)
    cornerRadius = radiusPx
  }

  fun selection(density: Float): Drawable = rounded(ACCENT, SELECTION_RADIUS_DP * density)

  /** A pill whose touch target stays taller than its visible shape. */
  fun pill(color: Int, radiusPx: Float, verticalInsetPx: Int): Drawable = RippleDrawable(
    ColorStateList.valueOf(PRESSED),
    InsetDrawable(rounded(color, radiusPx), 0, verticalInsetPx, 0, verticalInsetPx),
    InsetDrawable(rounded(Color.WHITE, radiusPx), 0, verticalInsetPx, 0, verticalInsetPx)
  )

  fun unboundedPress(): Drawable = RippleDrawable(ColorStateList.valueOf(PRESSED), null, null)
}

/** A strip band with a hairline along its top edge, separating it from what sits above. */
internal class StripBandDrawable(
  private val fill: Int,
  private val line: Int,
  private val linePx: Float
) : Drawable() {
  private val paint = Paint()

  override fun draw(canvas: Canvas) {
    val area = bounds
    paint.color = fill
    canvas.drawRect(area, paint)
    paint.color = line
    canvas.drawRect(
      area.left.toFloat(), area.top.toFloat(), area.right.toFloat(), area.top + linePx, paint
    )
  }

  override fun setAlpha(alpha: Int) = Unit

  override fun setColorFilter(colorFilter: ColorFilter?) = Unit

  @Deprecated("Deprecated in Java")
  override fun getOpacity(): Int = PixelFormat.OPAQUE
}

/** Gap between neighbouring strip items; the strip's padding supplies the outer inset. */
internal class StripGapDecoration(private val gapPx: Int) : RecyclerView.ItemDecoration() {
  override fun getItemOffsets(
    outRect: Rect,
    view: View,
    parent: RecyclerView,
    state: RecyclerView.State
  ) {
    if (parent.getChildAdapterPosition(view) <= 0) return
    if (parent.layoutDirection == View.LAYOUT_DIRECTION_RTL) {
      outRect.right = gapPx
    } else {
      outRect.left = gapPx
    }
  }
}

/** Vertical gap after each page so page breaks stay visible while scrolling. */
internal class PageGapDecoration(private val gapPx: Int) : RecyclerView.ItemDecoration() {
  override fun getItemOffsets(
    outRect: Rect,
    view: View,
    parent: RecyclerView,
    state: RecyclerView.State
  ) {
    outRect.bottom = gapPx
  }
}
