package com.margelo.nitro.nitrofileviewer

import android.content.Context
import android.content.res.Configuration
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.TextView

internal class NitroViewerLayout(context: Context) : FrameLayout(context) {
  private var palette = ViewerPalette.resolve(context, ViewerTheme.SYSTEM)
  private var messageLabel: TextView? = null
  var onSystemAppearanceChanged: (() -> Unit)? = null
  private var layoutPassScheduled = false
  private val layoutPass = Runnable {
    layoutPassScheduled = false
    if (width > 0 && height > 0) {
      measure(
        MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
        MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY)
      )
      layout(left, top, right, bottom)
    }
  }

  init {
    setBackgroundColor(palette.background)
  }

  /**
   * React Native lays out its own views and ignores layout requests from
   * native children, so a request that reaches this container would never be
   * served: RecyclerView.scrollToPosition, adapter updates and visibility
   * changes would not appear. Serve them here, at most once per frame.
   */
  override fun requestLayout() {
    super.requestLayout()
    // The superclass constructor also calls this, before the fields above exist.
    @Suppress("SENSELESS_COMPARISON")
    if (layoutPass == null || layoutPassScheduled) return
    layoutPassScheduled = true
    post(layoutPass)
  }

  fun show(child: View) {
    messageLabel = null
    removeAllViews()
    addView(
      child,
      LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
    )
    layoutChildToBounds()
    post(::layoutChildToBounds)
    invalidate()
  }

  fun showMessage(message: String) {
    val label = TextView(context).apply {
      text = message
      gravity = Gravity.CENTER
      setTextColor(palette.secondaryText)
      setBackgroundColor(palette.background)
      textSize = 16f
      setPadding(48, 48, 48, 48)
      importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
    }
    show(label)
    messageLabel = label
  }

  fun setPalette(value: ViewerPalette) {
    palette = value
    setBackgroundColor(value.background)
    messageLabel?.apply {
      setTextColor(value.secondaryText)
      setBackgroundColor(value.background)
    }
  }

  override fun onSizeChanged(width: Int, height: Int, oldWidth: Int, oldHeight: Int) {
    super.onSizeChanged(width, height, oldWidth, oldHeight)
    layoutChildToBounds()
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    onSystemAppearanceChanged?.invoke()
  }

  private fun layoutChildToBounds() {
    val child = getChildAt(0) ?: return
    val availableWidth = width.coerceAtLeast(0)
    val availableHeight = height.coerceAtLeast(0)
    if (availableWidth == 0 || availableHeight == 0) return
    child.measure(
      MeasureSpec.makeMeasureSpec(availableWidth, MeasureSpec.EXACTLY),
      MeasureSpec.makeMeasureSpec(availableHeight, MeasureSpec.EXACTLY)
    )
    child.layout(0, 0, availableWidth, availableHeight)
  }
}
