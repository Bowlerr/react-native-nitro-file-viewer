package com.margelo.nitro.nitrofileviewer

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import android.util.AttributeSet
import android.util.LruCache
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.View
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import androidx.core.graphics.scale
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import org.json.JSONObject
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

private class LibreOfficeTileKey(
  var generation: Int,
  var part: Int,
  var zoomBucket: Int,
  var column: Int,
  var row: Int
) {
  fun set(
    generation: Int,
    part: Int,
    zoomBucket: Int,
    column: Int,
    row: Int
  ): LibreOfficeTileKey {
    this.generation = generation
    this.part = part
    this.zoomBucket = zoomBucket
    this.column = column
    this.row = row
    return this
  }

  fun snapshot(): LibreOfficeTileKey =
    LibreOfficeTileKey(generation, part, zoomBucket, column, row)

  override fun equals(other: Any?): Boolean =
    other is LibreOfficeTileKey &&
      generation == other.generation &&
      part == other.part &&
      zoomBucket == other.zoomBucket &&
      column == other.column &&
      row == other.row

  override fun hashCode(): Int {
    var result = generation
    result = 31 * result + part
    result = 31 * result + zoomBucket
    result = 31 * result + column
    return 31 * result + row
  }
}

private class LibreOfficePresentationZoomFallback(
  val keys: List<LibreOfficeTileKey>,
  val contentWidth: Double
)

internal class LibreOfficeTiledView @JvmOverloads constructor(
  context: Context,
  attrs: AttributeSet? = null
) : View(context, attrs) {
  var onPresentationSwipe: ((Int) -> Unit)? = null
  var onCellTap: ((Int, Int) -> Unit)? = null
  var onLinkTap: ((Int, Int) -> Unit)? = null
  var onTextLongPress: ((Int, Int) -> Unit)? = null
  var onTextSelectionDismiss: (() -> Unit)? = null
  var onPaintFailure: ((LibreOfficePaintFailureEvent) -> Unit)? = null
  private val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
  private val highlightPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = Color.argb(90, 255, 193, 7)
    style = Paint.Style.FILL
  }
  private val cellSelectionPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = Color.rgb(0, 122, 255)
    style = Paint.Style.STROKE
    strokeWidth = 2f
  }
  private val textSelectionPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = Color.argb(85, 0, 122, 255)
    style = Paint.Style.FILL
  }
  private val pageFramePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = Color.BLACK
    style = Paint.Style.STROKE
  }
  // Page bounds in twips (x, y, width, height), in document order.
  private val pageFrames = ArrayList<LongArray>()
  private val executor = Executors.newSingleThreadExecutor { runnable ->
    Thread(runnable, "NitroFileViewer-LOK-Tiles").apply { priority = Thread.NORM_PRIORITY - 1 }
  }
  private val pending = ConcurrentHashMap.newKeySet<LibreOfficeTileKey>()
  private val generation = AtomicInteger(0)
  private val closed = AtomicBoolean(false)
  private val renderingSuspended = AtomicBoolean(false)
  private val paintEpoch = AtomicInteger(0)
  private val documentFailed = AtomicBoolean(false)
  private var failedViewportState: LibreOfficeViewportReadiness.StateTicket? = null
  private val hasRenderedTile = AtomicBoolean(false)
  private val viewportReadiness = LibreOfficeViewportReadiness(UUID.randomUUID().toString())
  private val viewportVisibleRect = Rect()
  private val viewportDrawClip = Rect()
  private var document: LibreOfficeDocumentBackend? = null
  private var info: LibreOfficeDocumentInfo? = null
  private var currentPart = 0
  private var zoom = 1f
  var onZoomChange: (() -> Unit)? = null
  val zoomState: NitroRendererZoomState
    get() = NitroRendererZoomState(zoom.toDouble(), MIN_ZOOM.toDouble(), MAX_ZOOM.toDouble())
  val widthFitPaperAspectRatio: Double?
    get() = info?.let { it.heightTwips.toDouble() / it.widthTwips }
  private var offsetX = 0.0
  private var offsetY = 0.0
  private var presentationMode = false
  private var partSwipesEnabled = false
  private var searchHighlights: Map<Int, List<LibreOfficeCanvasGeometry.Rect>> = emptyMap()
  private var cellSelection: LibreOfficeCanvasGeometry.Rect? = null
  private var textSelection: List<android.graphics.RectF> = emptyList()
  private var maxTilePixels = TILE_SIZE * TILE_SIZE
  private val tileLookupKey = LibreOfficeTileKey(0, 0, 0, 0, 0)
  private var cache = newCache(DEFAULT_CACHE_BYTES)
  private var presentationZoomFallback: LibreOfficePresentationZoomFallback? = null

  private val scaleDetector = ScaleGestureDetector(
    context,
    object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
      override fun onScale(detector: ScaleGestureDetector): Boolean {
        applyZoomAt(zoom * detector.scaleFactor, detector.focusX, detector.focusY)
        return true
      }
    }
  )
  private val gestureDetector = GestureDetector(
    context,
    object : GestureDetector.SimpleOnGestureListener() {
      override fun onDown(event: MotionEvent): Boolean = true

      override fun onScroll(
        first: MotionEvent?,
        current: MotionEvent,
        distanceX: Float,
        distanceY: Float
      ): Boolean {
        val spreadsheet = info?.kind == LibreOfficeDocumentKind.SPREADSHEET
        offsetX = LibreOfficeCanvasGeometry.panOffset(spreadsheet, offsetX, distanceX)
        offsetY = LibreOfficeCanvasGeometry.panOffset(spreadsheet, offsetY, distanceY)
        clampOffsets()
        invalidateViewportReadiness()
        invalidate()
        return true
      }

      override fun onDoubleTap(event: MotionEvent): Boolean {
        applyZoomAt(if (zoom < 1.75f) 2f else 1f, event.x, event.y)
        return true
      }

      override fun onSingleTapConfirmed(event: MotionEvent): Boolean {
        val documentInfo = info ?: return false
        if (documentInfo.kind == LibreOfficeDocumentKind.TEXT && textSelection.isNotEmpty()) {
          onTextSelectionDismiss?.invoke()
          return true
        }
        val coordinate = twipsAt(event.x, event.y, documentInfo) ?: return false
        if (documentInfo.kind == LibreOfficeDocumentKind.SPREADSHEET) {
          onCellTap?.invoke(coordinate.first, coordinate.second)
        } else {
          onLinkTap?.invoke(coordinate.first, coordinate.second)
        }
        return true
      }

      override fun onLongPress(event: MotionEvent) {
        val documentInfo = info ?: return
        if (documentInfo.kind != LibreOfficeDocumentKind.TEXT) return
        val coordinate = twipsAt(event.x, event.y, documentInfo) ?: return
        onTextLongPress?.invoke(coordinate.first, coordinate.second)
      }

      override fun onFling(
        first: MotionEvent?,
        current: MotionEvent,
        velocityX: Float,
        velocityY: Float
      ): Boolean {
        if (!partSwipesEnabled || kotlin.math.abs(velocityX) <= kotlin.math.abs(velocityY) ||
          kotlin.math.abs(velocityX) < MIN_SWIPE_VELOCITY) return false
        onPresentationSwipe?.invoke(if (velocityX < 0) 1 else -1)
        return true
      }
    }
  )

  init {
    setBackgroundColor(Color.WHITE)
    isFocusable = true
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
    contentDescription = "Document viewport"
  }

  fun attach(
    document: LibreOfficeDocumentBackend,
    info: LibreOfficeDocumentInfo,
    maxCacheBytes: Long
  ) {
    check(!closed.get()) { "LibreOffice tile view is closed." }
    this.document = document
    this.info = info
    pageFrames.clear()
    hasRenderedTile.set(false)
    contentDescription = "Document viewport"
    currentPart = info.currentPart
    partSwipesEnabled = info.kind == LibreOfficeDocumentKind.PRESENTATION
    val boundedCache = max(4L, min(maxCacheBytes, Int.MAX_VALUE.toLong())).toInt()
    presentationZoomFallback = null
    cache.evictAll()
    cache = newCache(boundedCache)
    maxTilePixels = max(1, min(TILE_SIZE * TILE_SIZE, boundedCache / 4))
    invalidateViewportReadiness()
    invalidate()
  }

  fun setPart(part: Int, info: LibreOfficeDocumentInfo) {
    paintEpoch.incrementAndGet()
    renderingSuspended.set(false)
    currentPart = part
    this.info = info
    zoom = LibreOfficeCanvasGeometry.zoomAfterPartChange(
      info.kind == LibreOfficeDocumentKind.SPREADSHEET, zoom
    )
    offsetX = 0.0
    offsetY = 0.0
    resetTiles()
    invalidate()
    onZoomChange?.invoke()
  }

  fun currentPart(): Int = currentPart

  fun suspendRendering() {
    presentationZoomFallback = null
    renderingSuspended.set(true)
    paintEpoch.incrementAndGet()
    pending.clear()
  }

  fun resumeRenderingIfUnchanged(nextInfo: LibreOfficeDocumentInfo): Boolean {
    if (info != nextInfo || currentPart != nextInfo.currentPart) return false
    renderingSuspended.set(false)
    invalidate()
    return true
  }

  fun setZoom(scale: Float) {
    applyZoomAt(scale, width / 2f, height / 2f)
  }

  private fun applyZoomAt(requested: Float, focusX: Float, focusY: Float) {
    val documentInfo = info ?: return
    val target = requested.coerceIn(MIN_ZOOM, MAX_ZOOM)
    if (target == zoom) return
    val oldZoom = zoom
    val oldWidth = contentWidth()
    val oldHeight = contentHeight(documentInfo, oldWidth)
    if (documentInfo.kind == LibreOfficeDocumentKind.PRESENTATION &&
      viewportReadiness.snapshot().complete) {
      val readyGeneration = generation.get()
      presentationZoomFallback = LibreOfficePresentationZoomFallback(
        cache.snapshot().keys.filter { it.generation == readyGeneration }, oldWidth
      )
    }
    zoom = target
    val spreadsheet = documentInfo.kind == LibreOfficeDocumentKind.SPREADSHEET
    if (presentationMode && !spreadsheet) {
      val newWidth = contentWidth()
      val newHeight = contentHeight(documentInfo, newWidth)
      offsetX = LibreOfficeCanvasGeometry.offsetAfterCenteredZoom(offsetX, focusX.toDouble(), oldZoom.toDouble(), zoom.toDouble(),
        max(0.0, (width - oldWidth) / 2), max(0.0, (width - newWidth) / 2))
      offsetY = LibreOfficeCanvasGeometry.offsetAfterCenteredZoom(offsetY, focusY.toDouble(), oldZoom.toDouble(), zoom.toDouble(),
        max(0.0, (height - oldHeight) / 2), max(0.0, (height - newHeight) / 2))
    } else {
      offsetX = LibreOfficeCanvasGeometry.offsetAfterZoom(spreadsheet, offsetX, focusX, oldZoom, zoom)
      offsetY = LibreOfficeCanvasGeometry.offsetAfterZoom(spreadsheet, offsetY, focusY, oldZoom, zoom)
    }
    resetTiles(retainPresentationZoom = documentInfo.kind == LibreOfficeDocumentKind.PRESENTATION &&
      presentationZoomFallback != null)
    clampOffsets()
    invalidate()
    onZoomChange?.invoke()
  }

  fun scrollToTwips(xTwips: Long, yTwips: Long) {
    val documentInfo = info ?: return
    val contentWidth = contentWidth()
    val contentHeight = contentHeight(documentInfo, contentWidth)
    val spreadsheet = documentInfo.kind == LibreOfficeDocumentKind.SPREADSHEET
    offsetX = LibreOfficeCanvasGeometry.offsetPixels(spreadsheet, xTwips, documentInfo.widthTwips, contentWidth)
    offsetY = LibreOfficeCanvasGeometry.offsetPixels(spreadsheet, yTwips, documentInfo.heightTwips, contentHeight)
    clampOffsets()
    invalidateViewportReadiness()
    invalidate()
  }

  /**
   * Adds page bounds for a text document. The iOS engine paints a border
   * around every page; this engine paints none, so the viewport draws the
   * same frame over the tiles.
   */
  fun addPageFrames(frames: List<LongArray>) {
    pageFrames.addAll(frames)
    invalidate()
  }

  fun setSearchHighlights(highlights: Map<Int, List<LibreOfficeCanvasGeometry.Rect>>) {
    searchHighlights = highlights
    invalidateViewportReadiness()
    invalidate()
  }

  fun setCellSelection(selection: LibreOfficeCanvasGeometry.Rect?) {
    cellSelection = selection
    invalidateViewportReadiness()
    invalidate()
  }

  fun setTextSelection(selection: List<android.graphics.RectF>) {
    textSelection = selection
    invalidateViewportReadiness()
    invalidate()
  }

  fun setPresentationMode(enabled: Boolean) {
    presentationZoomFallback = null
    presentationMode = enabled
    setBackgroundColor(if (enabled) Color.BLACK else Color.WHITE)
    offsetX = 0.0
    offsetY = 0.0
    invalidateViewportReadiness()
    invalidate()
  }

  fun purgeTiles() {
    resetTiles()
    invalidate()
  }

  fun markRenderingFailed() {
    documentFailed.set(true)
    hasRenderedTile.set(false)
    viewportReadiness.failState(viewportReadiness.stateTicket())
    contentDescription = "Document viewport rendering failed"
    sendAccessibilityEvent(AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED)
    invalidate()
  }

  fun close() {
    if (!closed.compareAndSet(false, true)) return
    onPaintFailure = null
    viewportReadiness.close()
    generation.incrementAndGet()
    pending.clear()
    executor.shutdownNow()
    presentationZoomFallback = null
    cache.evictAll()
    document = null
    info = null
  }

  override fun onTouchEvent(event: MotionEvent): Boolean {
    if (closed.get()) return false
    val scaled = scaleDetector.onTouchEvent(event)
    val gestured = gestureDetector.onTouchEvent(event)
    if (event.actionMasked == MotionEvent.ACTION_UP ||
      event.actionMasked == MotionEvent.ACTION_CANCEL) {
      performClick()
    }
    return scaled || gestured || super.onTouchEvent(event)
  }

  override fun performClick(): Boolean {
    super.performClick()
    return true
  }

  override fun onSizeChanged(width: Int, height: Int, oldWidth: Int, oldHeight: Int) {
    super.onSizeChanged(width, height, oldWidth, oldHeight)
    if (width != oldWidth || height != oldHeight) {
      // Reading-mode tile geometry depends on content width, not viewport
      // height. Opening the Notes reader must not evict still-valid tiles.
      if (width != oldWidth) resetTiles() else invalidateViewportReadiness()
      clampOffsets()
    }
  }

  fun beginViewportAction(kind: LibreOfficeViewportReadiness.ActionKind):
    LibreOfficeViewportReadiness.ActionTicket? {
    presentationZoomFallback = null
    val ticket = viewportReadiness.beginAction(kind)
    sendAccessibilityEvent(AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED)
    return ticket
  }

  fun commitViewportAction(ticket: LibreOfficeViewportReadiness.ActionTicket?) {
    if (viewportReadiness.commitAction(ticket)) {
      sendAccessibilityEvent(AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED)
      invalidate()
    }
  }

  fun failViewportAction(ticket: LibreOfficeViewportReadiness.ActionTicket?) {
    if (viewportReadiness.failAction(ticket)) {
      sendAccessibilityEvent(AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED)
      invalidate()
    }
  }

  fun cancelViewportAction(ticket: LibreOfficeViewportReadiness.ActionTicket?) {
    if (viewportReadiness.cancelAction(ticket)) {
      sendAccessibilityEvent(AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED)
      invalidate()
    }
  }

  private fun invalidateViewportReadiness() {
    val wasComplete = viewportReadiness.snapshot().complete
    viewportReadiness.invalidateViewport()
    if (wasComplete) sendAccessibilityEvent(AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED)
  }

  private fun readinessViewport(): LibreOfficeViewportReadiness.Viewport? {
    val documentInfo = info ?: return null
    if (closed.get() || width <= 0 || height <= 0 ||
      !getLocalVisibleRect(viewportVisibleRect)) return null
    val contentWidth = contentWidth()
    val contentHeight = contentHeight(documentInfo, contentWidth)
    val originX = if (presentationMode) max(0f, (width - contentWidth.toFloat()) / 2f) else 0f
    val originY = if (presentationMode) max(0f, (height - contentHeight.toFloat()) / 2f) else 0f
    return LibreOfficeViewportReadiness.Viewport(
      generation.get(), currentPart, (zoom * 100).roundToInt(), width, height,
      contentWidth, contentHeight, originX, originY, offsetX, offsetY, presentationMode,
      LibreOfficeViewportReadiness.Rect(
        viewportVisibleRect.left.toDouble(), viewportVisibleRect.top.toDouble(),
        viewportVisibleRect.right.toDouble(), viewportVisibleRect.bottom.toDouble()
      ), documentInfo.kind == LibreOfficeDocumentKind.SPREADSHEET
    )
  }

  override fun onInitializeAccessibilityNodeInfo(node: AccessibilityNodeInfo) {
    super.onInitializeAccessibilityNodeInfo(node)
    viewportReadiness.observeViewport(readinessViewport())
    val snapshot = viewportReadiness.snapshot()
    node.extras.putString(VIEWPORT_READINESS_EXTRA, JSONObject()
      .put("schemaVersion", 1)
      .put("instanceId", snapshot.instanceId)
      .put("revision", snapshot.revision)
      .put("actionEpoch", snapshot.actionEpoch)
      .put("signature", snapshot.signature)
      .put("pendingActions", snapshot.pendingActions)
      .put("complete", snapshot.complete)
      .put("failed", snapshot.failed)
      .put("closed", snapshot.closed)
      .put("requiredTiles", snapshot.requiredTiles)
      .put("drawnTiles", snapshot.drawnTiles)
      .toString())
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    val documentInfo = info ?: return
    if (closed.get() || documentFailed.get() || viewportReadiness.isCurrentState(failedViewportState) ||
      width <= 0 || height <= 0) return

    val contentWidth = contentWidth()
    val contentHeight = contentHeight(documentInfo, contentWidth)
    val originX = if (presentationMode) max(0f, (width - contentWidth.toFloat()) / 2f) else 0f
    val originY = if (presentationMode) max(0f, (height - contentHeight.toFloat()) / 2f) else 0f
    val wasComplete = viewportReadiness.snapshot().complete
    val drawClip = if (canvas.getClipBounds(viewportDrawClip)) {
      LibreOfficeViewportReadiness.Rect(
        viewportDrawClip.left.toDouble(), viewportDrawClip.top.toDouble(),
        viewportDrawClip.right.toDouble(), viewportDrawClip.bottom.toDouble()
      )
    } else null
    val drawTicket = viewportReadiness.beginDraw(readinessViewport(), drawClip)
    val spreadsheet = documentInfo.kind == LibreOfficeDocumentKind.SPREADSHEET
    val columns = if (spreadsheet) LibreOfficeCanvasGeometry.visibleTiles(
      offsetX, width, contentWidth, TILE_SIZE
    ) ?: return else null
    val rows = if (spreadsheet) LibreOfficeCanvasGeometry.visibleTiles(
      offsetY, height, contentHeight, TILE_SIZE
    ) ?: return else null
    val startColumn = columns?.first ?: max(0, floor(offsetX / TILE_SIZE).toInt())
    val endColumn = columns?.last ?: min(
      ceil(contentWidth / TILE_SIZE).toInt() - 1,
      ceil((offsetX.toFloat() + width) / TILE_SIZE).toInt()
    )
    val startRow = rows?.first ?: max(0, floor(offsetY / TILE_SIZE).toInt())
    val endRow = rows?.last ?: min(
      ceil(contentHeight / TILE_SIZE).toInt() - 1,
      ceil((offsetY.toFloat() + height) / TILE_SIZE).toInt()
    )
    if (endColumn < startColumn || endRow < startRow) return
    if (spreadsheet && (endColumn.toLong() - startColumn + 1) *
      (endRow.toLong() - startRow + 1) > LibreOfficeViewportReadiness.MAX_REQUIRED_TILES) return

    val sheetClip = if (spreadsheet) canvas.save() else null
    if (spreadsheet) canvas.clipRect(
      (originX - offsetX).toFloat(), (originY - offsetY).toFloat(),
      (originX - offsetX + contentWidth).toFloat(), (originY - offsetY + contentHeight).toFloat()
    )

    // These cached pixels belong to the same part/mode; only their zoom changed.
    // They provide continuity, never evidence of current-generation readiness.
    presentationZoomFallback?.let { fallback ->
      val saved = canvas.save()
      canvas.translate(originX - offsetX.toFloat(), originY - offsetY.toFloat())
      val scale = (contentWidth / fallback.contentWidth).toFloat()
      canvas.scale(scale, scale)
      fallback.keys.forEach { key ->
        cache.get(key)?.let { bitmap ->
          canvas.drawBitmap(bitmap, key.column * TILE_SIZE.toFloat(), key.row * TILE_SIZE.toFloat(), paint)
        }
      }
      canvas.restoreToCount(saved)
    }

    val zoomBucket = (zoom * 100).roundToInt()
    val currentGeneration = generation.get()
    for (row in startRow..endRow) {
      for (column in startColumn..endColumn) {
        val key = tileLookupKey.set(
          currentGeneration,
          currentPart,
          zoomBucket,
          column,
          row
        )
        val left = LibreOfficeCanvasGeometry.localPixels(spreadsheet,
          LibreOfficeCanvasGeometry.tilePosition(column, TILE_SIZE), offsetX, originX)
        val top = LibreOfficeCanvasGeometry.localPixels(spreadsheet,
          LibreOfficeCanvasGeometry.tilePosition(row, TILE_SIZE), offsetY, originY)
        cache.get(key)?.let { bitmap ->
          canvas.drawBitmap(bitmap, left, top, paint)
          // A density-scaled or undersized raster must not certify unpainted pixels.
          if (bitmap.density == Bitmap.DENSITY_NONE || canvas.density == Bitmap.DENSITY_NONE ||
            bitmap.density == canvas.density) {
            viewportReadiness.tileDrawn(drawTicket, column, row, bitmap.width, bitmap.height)
          }
        } ?: requestTile(key.snapshot(), documentInfo, contentWidth, contentHeight)
      }
    }

    if (documentInfo.kind == LibreOfficeDocumentKind.TEXT && pageFrames.isNotEmpty()) {
      // Scales with the page, like a border painted into the tiles.
      pageFramePaint.strokeWidth = max(1f, contentWidth.toFloat() * PAGE_FRAME_STROKE)
      val radius = contentWidth.toFloat() * PAGE_FRAME_RADIUS
      for (frame in pageFrames) {
        val top = LibreOfficeCanvasGeometry.localTwips(false, frame[1].toDouble(),
          documentInfo.heightTwips, contentHeight, offsetY, originY)
        if (top > height) break
        val bottom = LibreOfficeCanvasGeometry.localTwips(false, (frame[1] + frame[3]).toDouble(),
          documentInfo.heightTwips, contentHeight, offsetY, originY)
        if (bottom < 0f) continue
        val left = LibreOfficeCanvasGeometry.localTwips(false, frame[0].toDouble(),
          documentInfo.widthTwips, contentWidth, offsetX, originX)
        val right = LibreOfficeCanvasGeometry.localTwips(false, (frame[0] + frame[2]).toDouble(),
          documentInfo.widthTwips, contentWidth, offsetX, originX)
        canvas.drawRoundRect(left, top, right, bottom, radius, radius, pageFramePaint)
      }
    }

    searchHighlights[currentPart].orEmpty().forEach { rectangle ->
      val left = LibreOfficeCanvasGeometry.localTwips(spreadsheet, rectangle.left.toDouble(),
        documentInfo.widthTwips, contentWidth, offsetX, originX)
      val top = LibreOfficeCanvasGeometry.localTwips(spreadsheet, rectangle.top.toDouble(),
        documentInfo.heightTwips, contentHeight, offsetY, originY)
      val right = LibreOfficeCanvasGeometry.localTwips(spreadsheet, rectangle.right.toDouble(),
        documentInfo.widthTwips, contentWidth, offsetX, originX)
      val bottom = LibreOfficeCanvasGeometry.localTwips(spreadsheet, rectangle.bottom.toDouble(),
        documentInfo.heightTwips, contentHeight, offsetY, originY)
      canvas.drawRect(left, top, right, bottom, highlightPaint)
    }
    cellSelection?.let { rectangle ->
      val left = LibreOfficeCanvasGeometry.localTwips(spreadsheet, rectangle.left.toDouble(),
        documentInfo.widthTwips, contentWidth, offsetX, originX)
      val top = LibreOfficeCanvasGeometry.localTwips(spreadsheet, rectangle.top.toDouble(),
        documentInfo.heightTwips, contentHeight, offsetY, originY)
      val right = LibreOfficeCanvasGeometry.localTwips(spreadsheet, rectangle.right.toDouble(),
        documentInfo.widthTwips, contentWidth, offsetX, originX)
      val bottom = LibreOfficeCanvasGeometry.localTwips(spreadsheet, rectangle.bottom.toDouble(),
        documentInfo.heightTwips, contentHeight, offsetY, originY)
      canvas.drawRect(left, top, right, bottom, cellSelectionPaint)
    }
    textSelection.forEach { rectangle ->
      val left = LibreOfficeCanvasGeometry.localTwips(spreadsheet, rectangle.left.toDouble(),
        documentInfo.widthTwips, contentWidth, offsetX, originX)
      val top = LibreOfficeCanvasGeometry.localTwips(spreadsheet, rectangle.top.toDouble(),
        documentInfo.heightTwips, contentHeight, offsetY, originY)
      val right = LibreOfficeCanvasGeometry.localTwips(spreadsheet, rectangle.right.toDouble(),
        documentInfo.widthTwips, contentWidth, offsetX, originX)
      val bottom = LibreOfficeCanvasGeometry.localTwips(spreadsheet, rectangle.bottom.toDouble(),
        documentInfo.heightTwips, contentHeight, offsetY, originY)
      canvas.drawRect(left, top, right, bottom, textSelectionPaint)
    }
    if (sheetClip != null) canvas.restoreToCount(sheetClip)
    val complete = viewportReadiness.finishDraw(drawTicket)
    if (complete) presentationZoomFallback = null
    if (complete != wasComplete) {
      sendAccessibilityEvent(AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED)
    }
  }

  private fun requestTile(
    key: LibreOfficeTileKey,
    documentInfo: LibreOfficeDocumentInfo,
    contentWidth: Double,
    contentHeight: Double
  ) {
    if (renderingSuspended.get()) return
    if (!pending.add(key)) return
    val expectedPaintEpoch = paintEpoch.get()
    val activeDocument = document ?: run {
      pending.remove(key)
      return
    }
    val readinessTicket = viewportReadiness.stateTicket()
    executor.execute {
      try {
        if (closed.get() || documentFailed.get() || renderingSuspended.get() ||
          expectedPaintEpoch != paintEpoch.get() ||
          key.generation != generation.get()) return@execute
        val spreadsheet = documentInfo.kind == LibreOfficeDocumentKind.SPREADSHEET
        val sheetTile = if (spreadsheet) LibreOfficeCanvasGeometry.spreadsheetTile(
          documentInfo.widthTwips, documentInfo.heightTwips, contentWidth, contentHeight,
          key.column, key.row, TILE_SIZE
        ) ?: return@execute else null
        val left = key.column * TILE_SIZE.toFloat()
        val top = key.row * TILE_SIZE.toFloat()
        val tileWidth = sheetTile?.pixelWidth?.toFloat()
          ?: min(TILE_SIZE.toFloat(), contentWidth.toFloat() - left).coerceAtLeast(1f)
        val tileHeight = sheetTile?.pixelHeight?.toFloat()
          ?: min(TILE_SIZE.toFloat(), contentHeight.toFloat() - top).coerceAtLeast(1f)
        val pixelRatio = min(
          1.0,
          kotlin.math.sqrt(maxTilePixels.toDouble() / (tileWidth * tileHeight).toDouble())
        )
        val pixelWidth = max(1, (tileWidth * pixelRatio).roundToInt())
        val pixelHeight = max(1, (tileHeight * pixelRatio).roundToInt())
        val xTwips = sheetTile?.xTwips?.toLong()
          ?: ((left / contentWidth.toFloat()) * documentInfo.widthTwips).toLong()
        val yTwips = sheetTile?.yTwips?.toLong()
          ?: ((top / contentHeight.toFloat()) * documentInfo.heightTwips).toLong()
        val widthTwips = sheetTile?.widthTwips?.toLong()
          ?: ((tileWidth / contentWidth.toFloat()) * documentInfo.widthTwips).toLong()
        val heightTwips = sheetTile?.heightTwips?.toLong()
          ?: ((tileHeight / contentHeight.toFloat()) * documentInfo.heightTwips).toLong()
        if (xTwips !in 0..Int.MAX_VALUE.toLong() ||
          yTwips !in 0..Int.MAX_VALUE.toLong() ||
          widthTwips !in 1..Int.MAX_VALUE.toLong() ||
          heightTwips !in 1..Int.MAX_VALUE.toLong()) return@execute

        val bitmap = activeDocument.renderTile(
          key.part,
          pixelWidth,
          pixelHeight,
          xTwips.toInt(),
          yTwips.toInt(),
          widthTwips.toInt(),
          heightTwips.toInt()
        )
        if (bitmap.width != tileWidth.roundToInt() || bitmap.height != tileHeight.roundToInt()) {
          val scaled = bitmap.scale(
            tileWidth.roundToInt(),
            tileHeight.roundToInt()
          )
          bitmap.recycle()
          publishTile(key, scaled, expectedPaintEpoch)
        } else {
          publishTile(key, bitmap, expectedPaintEpoch)
        }
      } catch (error: Throwable) {
        val failure = LibreOfficePaintFailure.from(error)
        if (failure.isDocumentTerminal) {
          documentFailed.set(true)
        }
        post {
          viewportReadiness.observeViewport(readinessViewport())
          if (!closed.get() && document === activeDocument &&
            (failure.isDocumentTerminal || (key.generation == generation.get() &&
              viewportReadiness.isCurrentState(readinessTicket)))) {
            if (!failure.isDocumentTerminal) failedViewportState = readinessTicket
            val failedTicket = if (failure.isDocumentTerminal) viewportReadiness.stateTicket()
              else readinessTicket
            if (viewportReadiness.failState(failedTicket)) {
              contentDescription = "Document viewport rendering failed"
              sendAccessibilityEvent(AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED)
            }
          }
        }
        val event = LibreOfficePaintFailureEvent(
          failure, required = true,
          isCurrentRequest = {
            viewportReadiness.observeViewport(readinessViewport())
            !closed.get() && document === activeDocument && key.generation == generation.get() &&
              viewportReadiness.isCurrentState(readinessTicket)
          }
        )
        // The callback is installed/cleared on UI, including document close.
        post { onPaintFailure?.invoke(event) }
      } finally {
        if (expectedPaintEpoch == paintEpoch.get()) pending.remove(key)
      }
    }
  }

  private fun publishTile(key: LibreOfficeTileKey, bitmap: Bitmap, expectedPaintEpoch: Int) {
    post {
      if (closed.get() || documentFailed.get() || renderingSuspended.get() ||
        expectedPaintEpoch != paintEpoch.get() || viewportReadiness.isCurrentState(failedViewportState) ||
        key.generation != generation.get()) {
        bitmap.recycle()
      } else {
        cache.put(key, bitmap)
        if (hasRenderedTile.compareAndSet(false, true)) {
          // A deterministic accessibility state lets black-box tests prove
          // native rasterization completed instead of stopping at onReady.
          if (contentDescription == "Document viewport") {
            contentDescription = "Rendered document viewport"
          }
        }
        invalidate()
      }
    }
  }

  private fun contentWidth(): Double = LibreOfficeCanvasGeometry.widthPixels(
    info?.kind == LibreOfficeDocumentKind.SPREADSHEET, info?.widthTwips ?: 1L,
    width, resources.displayMetrics.density, zoom
  )

  private fun contentHeight(info: LibreOfficeDocumentInfo, contentWidth: Double): Double =
    LibreOfficeCanvasGeometry.heightPixels(
      info.kind == LibreOfficeDocumentKind.SPREADSHEET, info.widthTwips,
      info.heightTwips, contentWidth
    )

  private fun twipsAt(
    viewX: Float,
    viewY: Float,
    documentInfo: LibreOfficeDocumentInfo
  ): Pair<Int, Int>? {
    val contentWidth = contentWidth()
    val contentHeight = contentHeight(documentInfo, contentWidth)
    val originX = if (presentationMode) max(0f, (width - contentWidth.toFloat()) / 2f) else 0f
    val originY = if (presentationMode) max(0f, (height - contentHeight.toFloat()) / 2f) else 0f
    val spreadsheet = documentInfo.kind == LibreOfficeDocumentKind.SPREADSHEET
    val documentX = if (spreadsheet) viewX.toDouble() + offsetX - originX
      else (viewX + offsetX.toFloat() - originX).toDouble()
    val documentY = if (spreadsheet) viewY.toDouble() + offsetY - originY
      else (viewY + offsetY.toFloat() - originY).toDouble()
    if (!LibreOfficeCanvasGeometry.containsPoint(documentX, documentY, contentWidth, contentHeight)) {
      return null
    }
    if (documentInfo.kind == LibreOfficeDocumentKind.SPREADSHEET) {
      val xTwips = LibreOfficeCanvasGeometry.coordinateTwips(
        documentX, contentWidth, documentInfo.widthTwips
      ) ?: return null
      val yTwips = LibreOfficeCanvasGeometry.coordinateTwips(
        documentY, contentHeight, documentInfo.heightTwips
      ) ?: return null
      return xTwips to yTwips
    }
    val xTwips = (documentX.toFloat() / contentWidth.toFloat() * documentInfo.widthTwips).toLong()
    val yTwips = (documentY.toFloat() / contentHeight.toFloat() * documentInfo.heightTwips).toLong()
    if (xTwips !in 0..Int.MAX_VALUE.toLong() ||
      yTwips !in 0..Int.MAX_VALUE.toLong()) return null
    return xTwips.toInt() to yTwips.toInt()
  }

  private fun clampOffsets() {
    val documentInfo = info ?: return
    val contentWidth = contentWidth()
    val contentHeight = contentHeight(documentInfo, contentWidth)
    val spreadsheet = documentInfo.kind == LibreOfficeDocumentKind.SPREADSHEET
    offsetX = LibreOfficeCanvasGeometry.clampOffset(spreadsheet, offsetX, contentWidth, width)
    offsetY = LibreOfficeCanvasGeometry.clampOffset(spreadsheet, offsetY, contentHeight, height)
  }

  private fun resetTiles(retainPresentationZoom: Boolean = false) {
    invalidateViewportReadiness()
    generation.incrementAndGet()
    pending.clear()
    if (!retainPresentationZoom) {
      presentationZoomFallback = null
      cache.evictAll()
    }
  }

  private fun newCache(maxBytes: Int) = object : LruCache<LibreOfficeTileKey, Bitmap>(maxBytes) {
    override fun sizeOf(key: LibreOfficeTileKey, value: Bitmap): Int = value.allocationByteCount

    override fun entryRemoved(
      evicted: Boolean,
      key: LibreOfficeTileKey,
      oldValue: Bitmap,
      newValue: Bitmap?
    ) {
      if (oldValue !== newValue && !oldValue.isRecycled) oldValue.recycle()
    }
  }

  companion object {
    private const val VIEWPORT_READINESS_EXTRA = "nitrofileviewer.viewport.readiness.v1"
    private const val TILE_SIZE = 512
    private const val DEFAULT_CACHE_BYTES = 32 * 1024 * 1024
    private const val MIN_ZOOM = 0.5f
    private const val MAX_ZOOM = 8f
    private const val MIN_SWIPE_VELOCITY = 600f
    // Fractions of the fitted document width, measured from the iOS page border.
    private const val PAGE_FRAME_STROKE = 0.0066f
    private const val PAGE_FRAME_RADIUS = 0.01f
  }
}
