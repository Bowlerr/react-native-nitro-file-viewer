package com.margelo.nitro.nitrofileviewer

import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.PointF
import android.graphics.Rect
import android.graphics.RectF
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.LruCache
import android.view.ActionMode
import android.view.GestureDetector
import android.view.KeyEvent
import android.view.Menu
import android.view.MenuItem
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityManager
import android.widget.ImageView
import androidx.core.view.ViewCompat
import androidx.core.view.accessibility.AccessibilityNodeInfoCompat
import androidx.customview.widget.ExploreByTouchHelper
import androidx.recyclerview.widget.RecyclerView
import java.net.URI
import java.util.concurrent.Executor
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.roundToInt

internal object PdfAccessibilityText {
  private val whitespace = Regex("\\s+")

  fun boundedDescription(
    textSegments: List<String>,
    imageAltText: List<String>,
    maximumCharacters: Int = 4_096
  ): String {
    if (maximumCharacters <= 0) return ""
    val output = StringBuilder(minOf(maximumCharacters, 512))
    sequenceOf(textSegments, imageAltText).forEach { segments ->
      for (segment in segments) {
        val separatorLength = if (output.isEmpty()) 0 else 1
        val rawLimit = maximumCharacters - output.length - separatorLength
        if (rawLimit <= 0) return output.toString()
        val normalized = segment.take(rawLimit)
          .filter { !it.isISOControl() || it.isWhitespace() }
          .replace(whitespace, " ")
          .trim()
        if (normalized.isEmpty()) continue
        if (output.isNotEmpty()) output.append(' ')
        val remaining = maximumCharacters - output.length
        if (remaining <= 0) return output.toString()
        output.append(normalized, 0, minOf(normalized.length, remaining))
        if (output.length >= maximumCharacters) return output.toString()
      }
    }
    return output.toString()
  }
}

internal object PdfLinkAccessibility {
  const val MAXIMUM_VIRTUAL_LINKS = 512
  const val MAXIMUM_DESCRIPTION_CHARACTERS = 256

  fun boundedCount(count: Int): Int = count.coerceIn(0, MAXIMUM_VIRTUAL_LINKS)

  fun description(
    destinationPage: Int?,
    uri: String?,
    maximumCharacters: Int = MAXIMUM_DESCRIPTION_CHARACTERS
  ): String {
    if (maximumCharacters <= 0) return ""
    val label = destinationPage?.takeIf { it >= 0 }?.let {
      "Internal link to page ${it.toLong() + 1L}"
    } ?: externalDescription(uri)
    return label
      .filter { !it.isISOControl() || it.isWhitespace() }
      .take(maximumCharacters)
  }

  fun description(target: PdfLinkTarget): String =
    description(target.destinationPage, target.uri)

  private fun externalDescription(value: String?): String {
    val uri = value?.let { runCatching { URI(it) }.getOrNull() }
      ?: return "Document link"
    return when (uri.scheme?.lowercase()) {
      "mailto" -> "Email link"
      "tel" -> "Telephone link"
      "http", "https" -> uri.host
        ?.takeIf(String::isNotBlank)
        ?.let { "External link to $it" }
        ?: "External link"
      else -> "Document link"
    }
  }
}

internal class PdfPageAdapter(
  private val backend: PdfDocumentBackend,
  private val executor: Executor,
  maxCacheBytes: Int,
  private val maxLinkTargetsPerPage: Int,
  private val copyingPermitted: Boolean,
  private val singlePage: Boolean,
  private val onInternalLink: (Int) -> Unit,
  private val onExternalLink: (String) -> Unit,
  private val onBackendFailure: (Throwable) -> Unit
) : RecyclerView.Adapter<PdfPageAdapter.PageHolder>() {
  @Volatile private var closed = false
  @Volatile private var searchHighlights: Map<Int, List<RectF>> = emptyMap()
  @Volatile private var selectionHighlights: Map<Int, List<RectF>> = emptyMap()
  @Volatile private var selectedTextByPage: Map<Int, String> = emptyMap()
  @Volatile private var zoom = 1f
  @Volatile private var viewportWidth = 0
  @Volatile private var horizontalOffset = 0f
  private val renderGeneration = AtomicInteger(0)
  private val selectionGeneration = AtomicInteger(0)
  private val main = Handler(Looper.getMainLooper())
  private val cacheBudgetBytes = maxOf(1, maxCacheBytes)
  private val cache = object : LruCache<Int, PdfRenderedPage>(maxOf(1, maxCacheBytes / 1024)) {
    override fun sizeOf(key: Int, value: PdfRenderedPage): Int = value.bitmap.byteCount / 1024
  }

  override fun getItemCount(): Int = backend.pageCount

  override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): PageHolder {
    val image = PdfPageImageView(parent.context).apply {
      adjustViewBounds = false
      scaleType = ImageView.ScaleType.MATRIX
      setBackgroundColor(Color.WHITE)
      layoutParams = RecyclerView.LayoutParams(
        parent.width.coerceAtLeast(resources.displayMetrics.widthPixels).coerceAtLeast(1),
        resources.displayMetrics.heightPixels.coerceAtLeast(1)
      )
    }
    return PageHolder(image)
  }

  override fun onBindViewHolder(holder: PageHolder, position: Int) {
    if (closed) return
    holder.boundPage = position
    holder.image.setAccessibleLinks(emptyList(), 0f, 0f, null)
    holder.image.contentDescription = null
    ViewCompat.setStateDescription(holder.image, null)
    val cached = cache.get(position)
    updatePageLayout(holder, cached)
    cached?.let {
      bindRenderedPage(holder, position, it)
      return
    }
    holder.image.setImageDrawable(null)
    val contentWidth = targetContentWidth(holder)
    val taskGeneration = renderGeneration.get()
    executor.execute {
      if (closed || taskGeneration != renderGeneration.get()) return@execute
      val rendered = try {
        backend.renderPage(
          position,
          contentWidth,
          maxOf(1, cacheBudgetBytes / 8 / 4),
          searchHighlights[position].orEmpty(),
          maxLinkTargetsPerPage
        )
      } catch (error: Throwable) {
        onBackendFailure(error)
        return@execute
      }
      if (closed || taskGeneration != renderGeneration.get()) return@execute
      cache.put(position, rendered)
      holder.image.post {
        if (holder.boundPage == position && taskGeneration == renderGeneration.get()) {
          bindRenderedPage(holder, position, rendered)
        }
      }
    }
  }

  override fun onViewRecycled(holder: PageHolder) {
    holder.boundPage = -1
    holder.linkTargets = emptyList()
    holder.image.setAccessibleLinks(emptyList(), 0f, 0f, null)
    holder.image.contentDescription = null
    ViewCompat.setStateDescription(holder.image, null)
    holder.copyActionMode?.finish()
    holder.copyActionMode = null
    holder.image.setOnTouchListener(null)
    holder.image.setOnLongClickListener(null)
    holder.image.isLongClickable = false
    holder.image.setSelectionHighlights(emptyList(), 0f, 0f)
    holder.image.setImageDrawable(null)
    super.onViewRecycled(holder)
  }

  fun clear() {
    renderGeneration.incrementAndGet()
    cache.evictAll()
  }

  fun setSearchHighlights(highlights: Map<Int, List<RectF>>) {
    searchHighlights = highlights
    renderGeneration.incrementAndGet()
    cache.evictAll()
    notifyAllPagesChanged()
  }

  fun updateZoom(scale: Float, width: Int, rerender: Boolean) {
    val nextZoom = scale.coerceIn(1f, 4f)
    val nextWidth = width.coerceAtLeast(1)
    val changed = nextZoom != zoom || nextWidth != viewportWidth
    zoom = nextZoom
    viewportWidth = nextWidth
    if (rerender) {
      renderGeneration.incrementAndGet()
      cache.evictAll()
    }
    if (changed || rerender) notifyAllPagesChanged()
  }

  fun updateHorizontalOffset(offset: Float) {
    horizontalOffset = offset.coerceAtLeast(0f)
  }

  fun commitZoom() {
    renderGeneration.incrementAndGet()
    cache.evictAll()
    notifyAllPagesChanged()
  }

  fun close() {
    if (closed) return
    closed = true
    renderGeneration.incrementAndGet()
    selectionGeneration.incrementAndGet()
    cache.evictAll()
    executor.execute {
      runCatching { backend.close() }
    }
  }

  private fun bindRenderedPage(holder: PageHolder, position: Int, rendered: PdfRenderedPage) {
    updatePageLayout(holder, rendered)
    holder.image.bindBitmap(rendered.bitmap)
    holder.pageWidth = rendered.pageWidth
    holder.pageHeight = rendered.pageHeight
    holder.bitmapWidth = rendered.bitmap.width
    holder.bitmapHeight = rendered.bitmap.height
    holder.linkTargets = rendered.linkTargets
      .take(PdfLinkAccessibility.MAXIMUM_VIRTUAL_LINKS)
    holder.image.setAccessibleLinks(
      holder.linkTargets,
      rendered.pageWidth,
      rendered.pageHeight,
      ::activateLinkTarget
    )
    holder.image.setSelectionHighlights(
      selectionHighlights[position].orEmpty(),
      rendered.pageWidth,
      rendered.pageHeight
    )
    holder.image.contentDescription = buildString {
      append("PDF page ${position + 1} of ${backend.pageCount}")
      if (rendered.accessibilityDescription.isNotEmpty()) {
        append(". ")
        append(rendered.accessibilityDescription)
      }
      if (rendered.linkTargets.isNotEmpty()) {
        append(". Contains ")
        append(rendered.linkTargets.size)
        append(if (rendered.linkTargets.size == 1) " link" else " links")
      }
    }
    ViewCompat.setStateDescription(
      holder.image,
      selectedTextByPage[position]?.let { "Selected $it" }
    )
    val detector = GestureDetector(
      holder.image.context,
      object : GestureDetector.SimpleOnGestureListener() {
        override fun onDown(event: MotionEvent): Boolean = true

        override fun onSingleTapConfirmed(event: MotionEvent): Boolean {
          if (activateLinkAt(holder, event.x, event.y)) return true
          clearSelection(holder)
          return true
        }
      }
    )
    holder.image.isLongClickable = true
    holder.image.setOnLongClickListener {
      selectWordAt(holder, position, holder.lastTouchX, holder.lastTouchY)
      true
    }
    holder.image.setOnTouchListener { _, event ->
      holder.lastTouchX = event.x
      holder.lastTouchY = event.y
      val handledByDetector = detector.onTouchEvent(event)
      if (event.actionMasked == MotionEvent.ACTION_UP && handledByDetector) {
        holder.image.performClick()
      }
      false
    }
  }

  private fun notifyAllPagesChanged() {
    if (itemCount > 0) notifyItemRangeChanged(0, itemCount)
  }

  private fun updatePageLayout(holder: PageHolder, rendered: PdfRenderedPage?) {
    val viewport = targetViewportWidth(holder)
    val contentWidth = targetContentWidth(holder)
    val ratio = if (rendered != null && rendered.pageWidth > 0f) {
      rendered.pageHeight / rendered.pageWidth
    } else {
      1.4142f
    }
    val pageHeight = maxOf((contentWidth * ratio).toInt(), 1)
    val height = if (singlePage && zoom <= 1f) {
      maxOf(pageHeight, targetViewportHeight(holder))
    } else {
      pageHeight
    }
    val layoutParams = holder.image.layoutParams
    if (layoutParams.width != viewport || layoutParams.height != height) {
      layoutParams.width = viewport
      layoutParams.height = height
      holder.image.layoutParams = layoutParams
    }
    holder.image.setDocumentTransform(
      contentWidth,
      horizontalOffset,
      if (singlePage) maxOf(0f, (height - pageHeight) / 2f) else 0f
    )
  }

  private fun targetViewportWidth(holder: PageHolder): Int =
    viewportWidth.takeIf { it > 0 }
      ?: (holder.image.parent as? ViewGroup)?.width?.takeIf { it > 0 }
      ?: holder.image.resources.displayMetrics.widthPixels

  private fun targetContentWidth(holder: PageHolder): Int =
    maxOf((targetViewportWidth(holder) * zoom).roundToInt(), 1)

  private fun targetViewportHeight(holder: PageHolder): Int =
    (holder.image.parent as? ViewGroup)?.height?.takeIf { it > 0 }
      ?: holder.image.resources.displayMetrics.heightPixels

  private fun activateLinkAt(holder: PageHolder, viewX: Float, viewY: Float): Boolean {
    val point = pagePointAt(holder, viewX, viewY) ?: return false
    val target = holder.linkTargets.firstOrNull { it.bounds.contains(point.x, point.y) }
      ?: return false
    return activateLinkTarget(target)
  }

  private fun activateLinkTarget(target: PdfLinkTarget): Boolean {
    target.destinationPage?.let {
      onInternalLink(it.coerceIn(0, maxOf(0, backend.pageCount - 1)))
      return true
    }
    target.uri?.let {
      onExternalLink(it)
      return true
    }
    return false
  }

  private fun pagePointAt(holder: PageHolder, viewX: Float, viewY: Float): PointF? {
    if (holder.bitmapWidth <= 0 || holder.bitmapHeight <= 0) return null
    val inverse = Matrix()
    if (!holder.image.imageMatrix.invert(inverse)) return null
    val point = floatArrayOf(viewX, viewY)
    inverse.mapPoints(point)
    if (
      point[0] < 0f || point[0] > holder.bitmapWidth.toFloat() ||
      point[1] < 0f || point[1] > holder.bitmapHeight.toFloat()
    ) return null
    val pageX = point[0] * holder.pageWidth / holder.bitmapWidth
    val pageY = point[1] * holder.pageHeight / holder.bitmapHeight
    return PointF(pageX, pageY)
  }

  private fun selectWordAt(holder: PageHolder, position: Int, viewX: Float, viewY: Float) {
    val point = pagePointAt(holder, viewX, viewY) ?: return
    val requestGeneration = renderGeneration.get()
    val requestSelectionGeneration = selectionGeneration.incrementAndGet()
    executor.execute {
      if (
        closed ||
        requestGeneration != renderGeneration.get() ||
        requestSelectionGeneration != selectionGeneration.get()
      ) return@execute
      val selection = try {
        backend.selectWord(position, point)
      } catch (error: Throwable) {
        onBackendFailure(error)
        return@execute
      } ?: return@execute
      val text = selection.text
      val bounds = selection.bounds
      if (text.isEmpty() || bounds.isEmpty()) return@execute
      main.post {
        if (
          closed ||
          requestGeneration != renderGeneration.get() ||
          requestSelectionGeneration != selectionGeneration.get()
        ) return@post
        val previouslySelectedPages = selectionHighlights.keys + selectedTextByPage.keys
        selectionHighlights = mapOf(position to bounds)
        selectedTextByPage = mapOf(position to text)
        if (holder.boundPage == position) {
          holder.image.setSelectionHighlights(bounds, holder.pageWidth, holder.pageHeight)
          ViewCompat.setStateDescription(holder.image, "Selected $text")
          if (copyingPermitted) startCopyAction(holder, text)
        }
        previouslySelectedPages.filter { it != position }.forEach(::notifyItemChanged)
        notifyItemChanged(position)
      }
    }
  }

  private fun clearSelection(holder: PageHolder) {
    selectionGeneration.incrementAndGet()
    if (selectionHighlights.isEmpty() && selectedTextByPage.isEmpty()) return
    val previouslySelectedPages = selectionHighlights.keys + selectedTextByPage.keys
    selectionHighlights = emptyMap()
    selectedTextByPage = emptyMap()
    holder.image.setSelectionHighlights(emptyList(), holder.pageWidth, holder.pageHeight)
    ViewCompat.setStateDescription(holder.image, null)
    previouslySelectedPages.filter { it != holder.boundPage }.forEach(::notifyItemChanged)
  }

  private fun startCopyAction(holder: PageHolder, text: String) {
    holder.copyActionMode?.finish()
    holder.copyActionMode = holder.image.startActionMode(object : ActionMode.Callback {
      override fun onCreateActionMode(mode: ActionMode, menu: Menu): Boolean {
        menu.add(Menu.NONE, COPY_ACTION_ID, Menu.NONE, "Copy")
          .setShowAsAction(MenuItem.SHOW_AS_ACTION_IF_ROOM)
        return true
      }

      override fun onPrepareActionMode(mode: ActionMode, menu: Menu): Boolean = false

      override fun onActionItemClicked(mode: ActionMode, item: MenuItem): Boolean {
        if (item.itemId != COPY_ACTION_ID) return false
        val clipboard = holder.image.context.getSystemService(ClipboardManager::class.java)
        clipboard?.setPrimaryClip(ClipData.newPlainText("PDF text", text))
        mode.finish()
        return true
      }

      override fun onDestroyActionMode(mode: ActionMode) {
        if (holder.copyActionMode === mode) holder.copyActionMode = null
      }
    })
  }

  internal class PageHolder(val image: PdfPageImageView) : RecyclerView.ViewHolder(image) {
    var boundPage: Int = -1
    var pageWidth = 0f
    var pageHeight = 0f
    var bitmapWidth = 0
    var bitmapHeight = 0
    var linkTargets: List<PdfLinkTarget> = emptyList()
    var lastTouchX = 0f
    var lastTouchY = 0f
    var copyActionMode: ActionMode? = null
  }

  private companion object {
    const val COPY_ACTION_ID = 1
  }
}

@SuppressLint("AppCompatCustomView")
internal class PdfPageImageView(context: Context) : ImageView(context) {
  private var contentWidth = 1
  private var documentOffset = 0f
  private var documentTopOffset = 0f
  private var selectionBounds: List<RectF> = emptyList()
  private var selectionPageWidth = 0f
  private var selectionPageHeight = 0f
  private val selectionPaint = Paint().apply { color = 0x663B82F6 }
  private val selectionDrawRect = RectF()
  private var accessibleLinks: List<PdfLinkTarget> = emptyList()
  private var accessiblePageWidth = 0f
  private var accessiblePageHeight = 0f
  private var onAccessibleLinkActivated: ((PdfLinkTarget) -> Boolean)? = null
  private var accessibilityInvalidationPending = false
  private val accessibilityManager =
    context.getSystemService(AccessibilityManager::class.java)
  private val linkAccessibility = PdfLinkAccessibilityDelegate(this)

  init {
    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
    ViewCompat.setAccessibilityDelegate(this, linkAccessibility)
  }

  fun bindBitmap(bitmap: Bitmap) {
    setImageBitmap(bitmap)
    updateDocumentMatrix()
  }

  fun setDocumentTransform(width: Int, offset: Float, topOffset: Float = 0f) {
    contentWidth = width.coerceAtLeast(1)
    documentOffset = offset.coerceAtLeast(0f)
    documentTopOffset = topOffset.coerceAtLeast(0f)
    updateDocumentMatrix()
    scheduleAccessibilityInvalidation()
  }

  fun setDocumentOffset(offset: Float) {
    documentOffset = offset.coerceAtLeast(0f)
    updateDocumentMatrix()
    scheduleAccessibilityInvalidation()
  }

  fun setAccessibleLinks(
    targets: List<PdfLinkTarget>,
    pageWidth: Float,
    pageHeight: Float,
    onActivated: ((PdfLinkTarget) -> Boolean)?
  ) {
    accessibleLinks = targets.take(PdfLinkAccessibility.MAXIMUM_VIRTUAL_LINKS)
    accessiblePageWidth = pageWidth.takeIf { it.isFinite() && it > 0f } ?: 0f
    accessiblePageHeight = pageHeight.takeIf { it.isFinite() && it > 0f } ?: 0f
    onAccessibleLinkActivated = onActivated
    linkAccessibility.invalidateRoot()
  }

  fun setSelectionHighlights(bounds: List<RectF>, pageWidth: Float, pageHeight: Float) {
    selectionBounds = bounds.map { RectF(it) }
    selectionPageWidth = pageWidth
    selectionPageHeight = pageHeight
    invalidate()
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    if (selectionBounds.isEmpty() || selectionPageWidth <= 0f || selectionPageHeight <= 0f) {
      return
    }
    val bitmapWidth = drawable?.intrinsicWidth?.takeIf { it > 0 } ?: return
    val bitmapHeight = drawable?.intrinsicHeight?.takeIf { it > 0 } ?: return
    selectionBounds.forEach { bound ->
      selectionDrawRect.set(
        bound.left * bitmapWidth / selectionPageWidth,
        bound.top * bitmapHeight / selectionPageHeight,
        bound.right * bitmapWidth / selectionPageWidth,
        bound.bottom * bitmapHeight / selectionPageHeight
      )
      imageMatrix.mapRect(selectionDrawRect)
      canvas.drawRect(selectionDrawRect, selectionPaint)
    }
  }

  override fun dispatchHoverEvent(event: MotionEvent): Boolean =
    linkAccessibility.dispatchHoverEvent(event) || super.dispatchHoverEvent(event)

  override fun dispatchKeyEvent(event: KeyEvent): Boolean =
    linkAccessibility.dispatchKeyEvent(event) || super.dispatchKeyEvent(event)

  override fun onFocusChanged(
    gainFocus: Boolean,
    direction: Int,
    previouslyFocusedRect: Rect?
  ) {
    super.onFocusChanged(gainFocus, direction, previouslyFocusedRect)
    linkAccessibility.onFocusChanged(gainFocus, direction, previouslyFocusedRect)
  }

  private fun scheduleAccessibilityInvalidation() {
    if (
      accessibleLinks.isEmpty() ||
      accessibilityManager?.isEnabled != true ||
      accessibilityInvalidationPending
    ) return
    accessibilityInvalidationPending = true
    postOnAnimation {
      accessibilityInvalidationPending = false
      linkAccessibility.invalidateRoot()
    }
  }

  private fun accessibleTargetAt(viewX: Float, viewY: Float): Int {
    val point = accessiblePagePointAt(viewX, viewY) ?: return ExploreByTouchHelper.INVALID_ID
    return accessibleLinks.indexOfFirst { it.bounds.contains(point.x, point.y) }
      .takeIf { it >= 0 }
      ?: ExploreByTouchHelper.INVALID_ID
  }

  private fun accessiblePagePointAt(viewX: Float, viewY: Float): PointF? {
    val bitmapWidth = drawable?.intrinsicWidth?.takeIf { it > 0 } ?: return null
    val bitmapHeight = drawable?.intrinsicHeight?.takeIf { it > 0 } ?: return null
    if (accessiblePageWidth <= 0f || accessiblePageHeight <= 0f) return null
    val inverse = Matrix()
    if (!imageMatrix.invert(inverse)) return null
    val point = floatArrayOf(viewX, viewY)
    inverse.mapPoints(point)
    if (
      point[0] < 0f || point[0] > bitmapWidth.toFloat() ||
      point[1] < 0f || point[1] > bitmapHeight.toFloat()
    ) return null
    return PointF(
      point[0] * accessiblePageWidth / bitmapWidth,
      point[1] * accessiblePageHeight / bitmapHeight
    )
  }

  private fun accessibleBounds(index: Int): Rect? {
    val target = accessibleLinks.getOrNull(index) ?: return null
    val bitmapWidth = drawable?.intrinsicWidth?.takeIf { it > 0 } ?: return null
    val bitmapHeight = drawable?.intrinsicHeight?.takeIf { it > 0 } ?: return null
    if (accessiblePageWidth <= 0f || accessiblePageHeight <= 0f) return null
    val mapped = RectF(
      target.bounds.left * bitmapWidth / accessiblePageWidth,
      target.bounds.top * bitmapHeight / accessiblePageHeight,
      target.bounds.right * bitmapWidth / accessiblePageWidth,
      target.bounds.bottom * bitmapHeight / accessiblePageHeight
    )
    imageMatrix.mapRect(mapped)
    if (!mapped.intersect(0f, 0f, width.toFloat(), height.toFloat()) || mapped.isEmpty) {
      return null
    }
    return Rect(
      floor(mapped.left).toInt(),
      floor(mapped.top).toInt(),
      ceil(mapped.right).toInt().coerceAtMost(width),
      ceil(mapped.bottom).toInt().coerceAtMost(height)
    ).takeUnless { it.isEmpty }
  }

  private inner class PdfLinkAccessibilityDelegate(host: PdfPageImageView) :
    ExploreByTouchHelper(host) {
    override fun getVirtualViewAt(x: Float, y: Float): Int = accessibleTargetAt(x, y)

    override fun getVisibleVirtualViews(virtualViewIds: MutableList<Int>) {
      val count = PdfLinkAccessibility.boundedCount(accessibleLinks.size)
      for (index in 0 until count) {
        if (accessibleBounds(index) != null) virtualViewIds.add(index)
      }
    }

    @Suppress("DEPRECATION")
    override fun onPopulateNodeForVirtualView(
      virtualViewId: Int,
      node: AccessibilityNodeInfoCompat
    ) {
      val target = accessibleLinks.getOrNull(virtualViewId)
      val bounds = accessibleBounds(virtualViewId)
      if (target == null || bounds == null) {
        node.contentDescription = "Unavailable document link"
        node.setBoundsInParent(Rect())
        node.isVisibleToUser = false
        return
      }
      node.contentDescription = PdfLinkAccessibility.description(target)
      node.className = "android.widget.TextView"
      node.setBoundsInParent(bounds)
      node.isClickable = true
      node.isFocusable = true
      node.addAction(AccessibilityNodeInfoCompat.AccessibilityActionCompat.ACTION_CLICK)
    }

    override fun onPopulateEventForVirtualView(
      virtualViewId: Int,
      event: AccessibilityEvent
    ) {
      accessibleLinks.getOrNull(virtualViewId)?.let {
        event.contentDescription = PdfLinkAccessibility.description(it)
      }
    }

    override fun onPerformActionForVirtualView(
      virtualViewId: Int,
      action: Int,
      arguments: Bundle?
    ): Boolean {
      if (action != AccessibilityNodeInfoCompat.ACTION_CLICK) return false
      val target = accessibleLinks.getOrNull(virtualViewId) ?: return false
      val activated = onAccessibleLinkActivated?.invoke(target) == true
      if (activated) sendEventForVirtualView(virtualViewId, AccessibilityEvent.TYPE_VIEW_CLICKED)
      return activated
    }
  }

  override fun performClick(): Boolean {
    super.performClick()
    return true
  }

  private fun updateDocumentMatrix() {
    val bitmapWidth = drawable?.intrinsicWidth?.takeIf { it > 0 } ?: return
    val scale = contentWidth.toFloat() / bitmapWidth
    imageMatrix = Matrix().apply {
      setScale(scale, scale)
      postTranslate(-documentOffset, documentTopOffset)
    }
  }
}
