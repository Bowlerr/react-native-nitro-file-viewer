package com.margelo.nitro.nitrofileviewer

import android.annotation.SuppressLint
import android.content.Context
import android.util.AttributeSet
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.View
import android.view.ViewConfiguration
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import androidx.core.view.ViewCompat
import kotlin.math.abs
import kotlin.math.roundToInt

internal object PdfZoomMath {
  fun boundedZoom(value: Float): Float = value.coerceIn(1f, 4f)

  fun doubleTapZoom(value: Float): Float = if (boundedZoom(value) > 1f) 1f else 2f

  fun offsetKeepingFocus(
    oldOffset: Float,
    focus: Float,
    oldZoom: Float,
    newZoom: Float,
    viewportWidth: Int
  ): Float {
    if (oldZoom <= 0f || viewportWidth <= 0) return 0f
    val proposed = (oldOffset + focus) * (newZoom / oldZoom) - focus
    return proposed.coerceIn(0f, maxOffset(newZoom, viewportWidth))
  }

  fun clampOffset(offset: Float, zoom: Float, viewportWidth: Int): Float =
    offset.coerceIn(0f, maxOffset(zoom, viewportWidth))

  private fun maxOffset(zoom: Float, viewportWidth: Int): Float =
    (viewportWidth * (boundedZoom(zoom) - 1f)).coerceAtLeast(0f)
}

/**
 * A vertical page list with bounded document-wide PDF zoom.
 *
 * Page layout dimensions grow with zoom, so vertical scrolling remains native
 * RecyclerView virtualization. Only attached page views are translated during
 * horizontal panning. Cached bitmaps are stretched while a pinch is active and
 * replaced with cache-budgeted renders once the gesture ends.
 */
@SuppressLint("ClickableViewAccessibility")
internal class PdfZoomRecyclerView @JvmOverloads constructor(
  context: Context,
  attrs: AttributeSet? = null
) : RecyclerView(context, attrs) {
  private val linearLayoutManager = LinearLayoutManager(context)
  private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop.toFloat()
  private var pageAdapter: PdfPageAdapter? = null
  private var zoom = 1f
  var onZoomChange: (() -> Unit)? = null
  val zoomState: NitroRendererZoomState get() = NitroRendererZoomState(zoom.toDouble(), 1.0, 4.0, true)
  private var horizontalOffset = 0f
  private var downX = 0f
  private var downY = 0f
  private var lastX = 0f
  private var horizontalDrag = false
  private var scaleGestureOwned = false
  private var doubleTapOwned = false
  private var needsSharpRender = false
  private var lastScaleEventTime = Long.MIN_VALUE
  private var lastScaleAction = Int.MIN_VALUE
  private var lastScalePointerCount = Int.MIN_VALUE
  private var lastGestureEventTime = Long.MIN_VALUE
  private var lastGestureAction = Int.MIN_VALUE
  private var lastGesturePointerCount = Int.MIN_VALUE

  private val gestureDetector = GestureDetector(
    context,
    object : GestureDetector.SimpleOnGestureListener() {
      override fun onDown(event: MotionEvent): Boolean = true

      override fun onDoubleTap(event: MotionEvent): Boolean {
        doubleTapOwned = true
        parent?.requestDisallowInterceptTouchEvent(true)
        applyZoom(PdfZoomMath.doubleTapZoom(zoom), event.x, rerender = true)
        updateZoomStateDescription()
        return true
      }
    }
  )

  private val scaleDetector = ScaleGestureDetector(
    context,
    object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
      override fun onScaleBegin(detector: ScaleGestureDetector): Boolean {
        scaleGestureOwned = true
        parent?.requestDisallowInterceptTouchEvent(true)
        return true
      }

      override fun onScale(detector: ScaleGestureDetector): Boolean {
        val target = PdfZoomMath.boundedZoom(zoom * detector.scaleFactor)
        if (abs(target - zoom) < 0.0001f) return false
        applyZoom(target, detector.focusX, rerender = false)
        needsSharpRender = true
        return true
      }

      override fun onScaleEnd(detector: ScaleGestureDetector) {
        commitSharpRender()
        updateZoomStateDescription()
      }
    }
  )

  init {
    layoutManager = linearLayoutManager
    itemAnimator = null
    clipToPadding = true
    addOnChildAttachStateChangeListener(object : OnChildAttachStateChangeListener {
      override fun onChildViewAttachedToWindow(view: View) {
        (view as? PdfPageImageView)?.setDocumentOffset(horizontalOffset)
      }

      override fun onChildViewDetachedFromWindow(view: View) = Unit
    })
  }

  fun installAdapter(adapter: PdfPageAdapter) {
    pageAdapter = adapter
    this.adapter = adapter
    adapter.updateZoom(zoom, viewportWidth(), rerender = true)
  }

  fun setDocumentZoom(scale: Double) {
    val target = PdfZoomMath.boundedZoom(scale.toFloat())
    val width = viewportWidth()
    if (width <= 0) {
      zoom = target
      updateZoomStateDescription()
      return
    }
    applyZoom(target, width / 2f, rerender = true)
    updateZoomStateDescription()
  }

  override fun onSizeChanged(width: Int, height: Int, oldWidth: Int, oldHeight: Int) {
    super.onSizeChanged(width, height, oldWidth, oldHeight)
    if (width <= 0 || width == oldWidth) return

    val oldMaximum = (oldWidth * (zoom - 1f)).coerceAtLeast(0f)
    val position = linearLayoutManager.findFirstVisibleItemPosition()
    val top = linearLayoutManager.findViewByPosition(position)?.top ?: 0
    horizontalOffset = if (oldMaximum > 0f) {
      val newMaximum = (width * (zoom - 1f)).coerceAtLeast(0f)
      horizontalOffset / oldMaximum * newMaximum
    } else {
      0f
    }
    horizontalOffset = PdfZoomMath.clampOffset(horizontalOffset, zoom, width)
    pageAdapter?.updateZoom(zoom, width, rerender = true)
    if (position >= 0 && oldWidth > 0) {
      linearLayoutManager.scrollToPositionWithOffset(
        position,
        (top * (width.toFloat() / oldWidth)).roundToInt()
      )
    }
    post(::applyHorizontalOffset)
  }

  override fun onInterceptTouchEvent(event: MotionEvent): Boolean {
    if (event.actionMasked == MotionEvent.ACTION_DOWN) {
      downX = event.x
      downY = event.y
      lastX = event.x
      horizontalDrag = false
      scaleGestureOwned = false
      doubleTapOwned = false
    }

    feedGestureDetectorOnce(event)
    feedScaleDetectorOnce(event)
    if (doubleTapOwned) return true
    if (event.pointerCount > 1 || scaleDetector.isInProgress || scaleGestureOwned) {
      scaleGestureOwned = true
      parent?.requestDisallowInterceptTouchEvent(true)
      return true
    }

    if (startHorizontalDragIfNeeded(event)) return true
    return super.onInterceptTouchEvent(event)
  }

  override fun onTouchEvent(event: MotionEvent): Boolean {
    feedGestureDetectorOnce(event)
    feedScaleDetectorOnce(event)

    if (doubleTapOwned) {
      if (event.actionMasked == MotionEvent.ACTION_UP ||
        event.actionMasked == MotionEvent.ACTION_CANCEL
      ) {
        doubleTapOwned = false
      }
      return true
    }

    if (scaleGestureOwned || scaleDetector.isInProgress) {
      if (!scaleDetector.isInProgress && event.pointerCount == 1 && zoom > 1f) {
        panBy(lastX - event.x)
      }
      lastX = event.x
      if (event.actionMasked == MotionEvent.ACTION_UP ||
        event.actionMasked == MotionEvent.ACTION_CANCEL
      ) {
        scaleGestureOwned = false
        commitSharpRender()
      }
      return true
    }

    startHorizontalDragIfNeeded(event)
    if (horizontalDrag) {
      if (event.actionMasked == MotionEvent.ACTION_MOVE) {
        panBy(lastX - event.x)
        lastX = event.x
      }
      if (event.actionMasked == MotionEvent.ACTION_UP ||
        event.actionMasked == MotionEvent.ACTION_CANCEL
      ) {
        horizontalDrag = false
      }
      return true
    }

    return super.onTouchEvent(event)
  }

  private fun startHorizontalDragIfNeeded(event: MotionEvent): Boolean {
    if (horizontalDrag || event.actionMasked != MotionEvent.ACTION_MOVE || zoom <= 1f) {
      return horizontalDrag
    }
    val deltaX = event.x - downX
    val deltaY = event.y - downY
    if (abs(deltaX) <= touchSlop || abs(deltaX) <= abs(deltaY)) return false
    horizontalDrag = true
    parent?.requestDisallowInterceptTouchEvent(true)
    return true
  }

  override fun canScrollHorizontally(direction: Int): Boolean {
    val maximum = (viewportWidth() * (zoom - 1f)).coerceAtLeast(0f)
    return when {
      direction < 0 -> horizontalOffset > 0f
      direction > 0 -> horizontalOffset < maximum
      else -> false
    }
  }

  private fun applyZoom(target: Float, focusX: Float, rerender: Boolean) {
    val width = viewportWidth()
    if (width <= 0) {
      zoom = target
      return
    }
    val previousZoom = zoom
    val position = linearLayoutManager.findFirstVisibleItemPosition()
    val top = linearLayoutManager.findViewByPosition(position)?.top ?: 0
    horizontalOffset = PdfZoomMath.offsetKeepingFocus(
      horizontalOffset,
      focusX.coerceIn(0f, width.toFloat()),
      previousZoom,
      target,
      width
    )
    zoom = target
    pageAdapter?.updateZoom(zoom, width, rerender)
    if (position >= 0 && previousZoom > 0f) {
      linearLayoutManager.scrollToPositionWithOffset(
        position,
        (top * (zoom / previousZoom)).roundToInt()
      )
    }
    post(::applyHorizontalOffset)
  }

  private fun panBy(distance: Float) {
    val next = PdfZoomMath.clampOffset(
      horizontalOffset + distance,
      zoom,
      viewportWidth()
    )
    if (abs(next - horizontalOffset) < 0.01f) return
    horizontalOffset = next
    applyHorizontalOffset()
  }

  private fun applyHorizontalOffset() {
    pageAdapter?.updateHorizontalOffset(horizontalOffset)
    for (index in 0 until childCount) {
      (getChildAt(index) as? PdfPageImageView)?.setDocumentOffset(horizontalOffset)
    }
    invalidate()
  }

  private fun commitSharpRender() {
    if (!needsSharpRender) return
    needsSharpRender = false
    pageAdapter?.commitZoom()
  }

  private fun updateZoomStateDescription() {
    ViewCompat.setStateDescription(this, "Zoom ${(zoom * 100).roundToInt()} percent")
    onZoomChange?.invoke()
  }

  private fun feedGestureDetectorOnce(event: MotionEvent) {
    if (event.eventTime == lastGestureEventTime &&
      event.actionMasked == lastGestureAction &&
      event.pointerCount == lastGesturePointerCount
    ) {
      return
    }
    lastGestureEventTime = event.eventTime
    lastGestureAction = event.actionMasked
    lastGesturePointerCount = event.pointerCount
    gestureDetector.onTouchEvent(event)
  }

  private fun feedScaleDetectorOnce(event: MotionEvent) {
    if (event.eventTime == lastScaleEventTime &&
      event.actionMasked == lastScaleAction &&
      event.pointerCount == lastScalePointerCount
    ) {
      return
    }
    lastScaleEventTime = event.eventTime
    lastScaleAction = event.actionMasked
    lastScalePointerCount = event.pointerCount
    scaleDetector.onTouchEvent(event)
  }

  private fun viewportWidth(): Int = (width - paddingLeft - paddingRight).coerceAtLeast(0)
}
