package com.margelo.nitro.nitrofileviewer

import android.view.View
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

/**
 * Keeps package-owned bottom controls above an edge-to-edge navigation bar.
 * The listener returns the insets unchanged so the host application remains
 * responsible for every other system-bar decision.
 */
internal fun View.protectBottomChromeFromSystemBars() {
  val initialLeft = paddingLeft
  val initialTop = paddingTop
  val initialRight = paddingRight
  val initialBottom = paddingBottom

  ViewCompat.setOnApplyWindowInsetsListener(this) { view, insets ->
    val navigationBottom = insets
      .getInsets(WindowInsetsCompat.Type.navigationBars())
      .bottom
      .coerceAtLeast(0)
    view.setPadding(
      initialLeft,
      initialTop,
      initialRight,
      initialBottom + navigationBottom
    )
    insets
  }
  if (isAttachedToWindow) {
    ViewCompat.requestApplyInsets(this)
  } else {
    addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
      override fun onViewAttachedToWindow(view: View) {
        view.removeOnAttachStateChangeListener(this)
        ViewCompat.requestApplyInsets(view)
      }

      override fun onViewDetachedFromWindow(view: View) = Unit
    })
  }
}
