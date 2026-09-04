package com.margelo.nitro.nitrofileviewer

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.util.AttributeSet
import android.util.LruCache
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.View
import androidx.core.graphics.scale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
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

internal class LibreOfficeTiledView @JvmOverloads constructor(
  context: Context,
  attrs: AttributeSet? = null
) : View(context, attrs) {
  var onPresentationSwipe: ((Int) -> Unit)? = null
  var onCellTap: ((Int, Int) -> Unit)? = null
  var onLinkTap: ((Int, Int) -> Unit)? = null
  var onTextLongPress: ((Int, Int) -> Unit)? = null
  var onTextSelectionDismiss: (() -> Unit)? = null
  var onRenderingError: ((Throwable) -> Unit)? = null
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
  private val executor = Executors.newSingleThreadExecutor { runnable ->
    Thread(runnable, "NitroFileViewer-LOK-Tiles").apply { priority = Thread.NORM_PRIORITY - 1 }
  }
  private val pending = ConcurrentHashMap.newKeySet<LibreOfficeTileKey>()
  private val generation = AtomicInteger(0)
  private val closed = AtomicBoolean(false)
  private val hasRenderedTile = AtomicBoolean(false)
  private var document: LibreOfficeDocumentBackend? = null
  private var info: LibreOfficeDocumentInfo? = null
  private var currentPart = 0
  private var zoom = 1f
  private var offsetX = 0f
  private var offsetY = 0f
  private var presentationMode = false
  private var partSwipesEnabled = false
  private var searchHighlights: Map<Int, List<android.graphics.RectF>> = emptyMap()
  private var cellSelection: android.graphics.RectF? = null
  private var textSelection: List<android.graphics.RectF> = emptyList()
  private var maxTilePixels = TILE_SIZE * TILE_SIZE
  private val tileLookupKey = LibreOfficeTileKey(0, 0, 0, 0, 0)
  private var cache = newCache(DEFAULT_CACHE_BYTES)

  private val scaleDetector = ScaleGestureDetector(
    context,
    object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
      override fun onScale(detector: ScaleGestureDetector): Boolean {
        val oldZoom = zoom
        zoom = (zoom * detector.scaleFactor).coerceIn(MIN_ZOOM, MAX_ZOOM)
        if (zoom != oldZoom) {
          val ratio = zoom / oldZoom
          offsetX = (offsetX + detector.focusX) * ratio - detector.focusX
          offsetY = (offsetY + detector.focusY) * ratio - detector.focusY
          resetTiles()
          clampOffsets()
          invalidate()
        }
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
        offsetX += distanceX
        offsetY += distanceY
        clampOffsets()
        invalidate()
        return true
      }

      override fun onDoubleTap(event: MotionEvent): Boolean {
        zoom = if (zoom < 1.75f) 2f else 1f
        offsetX = max(0f, event.x * zoom - width / 2f)
        offsetY = max(0f, event.y * zoom - height / 2f)
        resetTiles()
        clampOffsets()
        invalidate()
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
    hasRenderedTile.set(false)
    contentDescription = "Document viewport"
    currentPart = info.currentPart
    partSwipesEnabled = info.kind == LibreOfficeDocumentKind.PRESENTATION
    val boundedCache = max(4L, min(maxCacheBytes, Int.MAX_VALUE.toLong())).toInt()
    cache.evictAll()
    cache = newCache(boundedCache)
    maxTilePixels = max(1, min(TILE_SIZE * TILE_SIZE, boundedCache / 4))
    invalidate()
  }

  fun setPart(part: Int, info: LibreOfficeDocumentInfo) {
    currentPart = part
    this.info = info
    zoom = 1f
    offsetX = 0f
    offsetY = 0f
    resetTiles()
    invalidate()
  }

  fun currentPart(): Int = currentPart

  fun setZoom(scale: Float) {
    zoom = scale.coerceIn(MIN_ZOOM, MAX_ZOOM)
    resetTiles()
    clampOffsets()
    invalidate()
  }

  fun scrollToTwips(xTwips: Long, yTwips: Long) {
    val documentInfo = info ?: return
    val contentWidth = contentWidth()
    val contentHeight = contentHeight(documentInfo, contentWidth)
    offsetX = (xTwips.coerceAtLeast(0).toDouble() /
      documentInfo.widthTwips.coerceAtLeast(1).toDouble() * contentWidth).toFloat()
    offsetY = (yTwips.coerceAtLeast(0).toDouble() /
      documentInfo.heightTwips.coerceAtLeast(1).toDouble() * contentHeight).toFloat()
    clampOffsets()
    invalidate()
  }

  fun setSearchHighlights(highlights: Map<Int, List<android.graphics.RectF>>) {
    searchHighlights = highlights
    invalidate()
  }

  fun setCellSelection(selection: android.graphics.RectF?) {
    cellSelection = selection
    invalidate()
  }

  fun setTextSelection(selection: List<android.graphics.RectF>) {
    textSelection = selection
    invalidate()
  }

  fun setPresentationMode(enabled: Boolean) {
    presentationMode = enabled
    setBackgroundColor(if (enabled) Color.BLACK else Color.WHITE)
    offsetX = 0f
    offsetY = 0f
    invalidate()
  }

  fun purgeTiles() {
    resetTiles()
    invalidate()
  }

  fun close() {
    if (!closed.compareAndSet(false, true)) return
    generation.incrementAndGet()
    pending.clear()
    executor.shutdownNow()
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
      resetTiles()
      clampOffsets()
    }
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    val documentInfo = info ?: return
    if (closed.get() || width <= 0 || height <= 0) return

    val contentWidth = contentWidth()
    val contentHeight = contentHeight(documentInfo, contentWidth)
    val originX = if (presentationMode) max(0f, (width - contentWidth) / 2f) else 0f
    val originY = if (presentationMode) max(0f, (height - contentHeight) / 2f) else 0f
    val startColumn = max(0, floor(offsetX / TILE_SIZE).toInt())
    val endColumn = min(
      ceil(contentWidth / TILE_SIZE).toInt() - 1,
      ceil((offsetX + width) / TILE_SIZE).toInt()
    )
    val startRow = max(0, floor(offsetY / TILE_SIZE).toInt())
    val endRow = min(
      ceil(contentHeight / TILE_SIZE).toInt() - 1,
      ceil((offsetY + height) / TILE_SIZE).toInt()
    )
    if (endColumn < startColumn || endRow < startRow) return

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
        val left = originX + column * TILE_SIZE - offsetX
        val top = originY + row * TILE_SIZE - offsetY
        cache.get(key)?.let { bitmap ->
          canvas.drawBitmap(bitmap, left, top, paint)
        } ?: requestTile(key.snapshot(), documentInfo, contentWidth, contentHeight)
      }
    }

    searchHighlights[currentPart].orEmpty().forEach { rectangle ->
      val left = originX +
        (rectangle.left / documentInfo.widthTwips.coerceAtLeast(1).toFloat()) * contentWidth -
        offsetX
      val top = originY +
        (rectangle.top / documentInfo.heightTwips.coerceAtLeast(1).toFloat()) * contentHeight -
        offsetY
      val right = originX +
        (rectangle.right / documentInfo.widthTwips.coerceAtLeast(1).toFloat()) * contentWidth -
        offsetX
      val bottom = originY +
        (rectangle.bottom / documentInfo.heightTwips.coerceAtLeast(1).toFloat()) * contentHeight -
        offsetY
      canvas.drawRect(left, top, right, bottom, highlightPaint)
    }
    cellSelection?.let { rectangle ->
      val left = originX +
        (rectangle.left / documentInfo.widthTwips.coerceAtLeast(1).toFloat()) * contentWidth -
        offsetX
      val top = originY +
        (rectangle.top / documentInfo.heightTwips.coerceAtLeast(1).toFloat()) * contentHeight -
        offsetY
      val right = originX +
        (rectangle.right / documentInfo.widthTwips.coerceAtLeast(1).toFloat()) * contentWidth -
        offsetX
      val bottom = originY +
        (rectangle.bottom / documentInfo.heightTwips.coerceAtLeast(1).toFloat()) * contentHeight -
        offsetY
      canvas.drawRect(left, top, right, bottom, cellSelectionPaint)
    }
    textSelection.forEach { rectangle ->
      val left = originX +
        (rectangle.left / documentInfo.widthTwips.coerceAtLeast(1).toFloat()) * contentWidth -
        offsetX
      val top = originY +
        (rectangle.top / documentInfo.heightTwips.coerceAtLeast(1).toFloat()) * contentHeight -
        offsetY
      val right = originX +
        (rectangle.right / documentInfo.widthTwips.coerceAtLeast(1).toFloat()) * contentWidth -
        offsetX
      val bottom = originY +
        (rectangle.bottom / documentInfo.heightTwips.coerceAtLeast(1).toFloat()) * contentHeight -
        offsetY
      canvas.drawRect(left, top, right, bottom, textSelectionPaint)
    }
  }

  private fun requestTile(
    key: LibreOfficeTileKey,
    documentInfo: LibreOfficeDocumentInfo,
    contentWidth: Float,
    contentHeight: Float
  ) {
    if (!pending.add(key)) return
    val activeDocument = document ?: run {
      pending.remove(key)
      return
    }
    executor.execute {
      try {
        if (closed.get() || key.generation != generation.get()) return@execute
        val left = key.column * TILE_SIZE.toFloat()
        val top = key.row * TILE_SIZE.toFloat()
        val tileWidth = min(TILE_SIZE.toFloat(), contentWidth - left).coerceAtLeast(1f)
        val tileHeight = min(TILE_SIZE.toFloat(), contentHeight - top).coerceAtLeast(1f)
        val pixelRatio = min(
          1.0,
          kotlin.math.sqrt(maxTilePixels.toDouble() / (tileWidth * tileHeight).toDouble())
        )
        val pixelWidth = max(1, (tileWidth * pixelRatio).roundToInt())
        val pixelHeight = max(1, (tileHeight * pixelRatio).roundToInt())
        val xTwips = ((left / contentWidth) * documentInfo.widthTwips).toLong()
        val yTwips = ((top / contentHeight) * documentInfo.heightTwips).toLong()
        val widthTwips = ((tileWidth / contentWidth) * documentInfo.widthTwips).toLong()
        val heightTwips = ((tileHeight / contentHeight) * documentInfo.heightTwips).toLong()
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
          publishTile(key, scaled)
        } else {
          publishTile(key, bitmap)
        }
      } catch (error: Throwable) {
        onRenderingError?.invoke(error)
      } finally {
        pending.remove(key)
      }
    }
  }

  private fun publishTile(key: LibreOfficeTileKey, bitmap: Bitmap) {
    post {
      if (closed.get() || key.generation != generation.get()) {
        bitmap.recycle()
      } else {
        cache.put(key, bitmap)
        if (hasRenderedTile.compareAndSet(false, true)) {
          // A deterministic accessibility state lets black-box tests prove
          // native rasterization completed instead of stopping at onReady.
          contentDescription = "Rendered document viewport"
        }
        invalidate()
      }
    }
  }

  private fun contentWidth(): Float = max(1f, width.toFloat() * zoom)

  private fun contentHeight(info: LibreOfficeDocumentInfo, contentWidth: Float): Float =
    max(1f, contentWidth * info.heightTwips.toFloat() / max(1L, info.widthTwips).toFloat())

  private fun twipsAt(
    viewX: Float,
    viewY: Float,
    documentInfo: LibreOfficeDocumentInfo
  ): Pair<Int, Int>? {
    val contentWidth = contentWidth()
    val contentHeight = contentHeight(documentInfo, contentWidth)
    val originX = if (presentationMode) max(0f, (width - contentWidth) / 2f) else 0f
    val originY = if (presentationMode) max(0f, (height - contentHeight) / 2f) else 0f
    val documentX = viewX + offsetX - originX
    val documentY = viewY + offsetY - originY
    if (documentX !in 0f..contentWidth || documentY !in 0f..contentHeight) return null
    val xTwips = (documentX / contentWidth * documentInfo.widthTwips).toLong()
    val yTwips = (documentY / contentHeight * documentInfo.heightTwips).toLong()
    if (xTwips !in 0..Int.MAX_VALUE.toLong() ||
      yTwips !in 0..Int.MAX_VALUE.toLong()) return null
    return xTwips.toInt() to yTwips.toInt()
  }

  private fun clampOffsets() {
    val documentInfo = info ?: return
    val contentWidth = contentWidth()
    val contentHeight = contentHeight(documentInfo, contentWidth)
    offsetX = offsetX.coerceIn(0f, max(0f, contentWidth - width))
    offsetY = offsetY.coerceIn(0f, max(0f, contentHeight - height))
  }

  private fun resetTiles() {
    generation.incrementAndGet()
    pending.clear()
    cache.evictAll()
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
    private const val TILE_SIZE = 512
    private const val DEFAULT_CACHE_BYTES = 32 * 1024 * 1024
    private const val MIN_ZOOM = 0.5f
    private const val MAX_ZOOM = 8f
    private const val MIN_SWIPE_VELOCITY = 600f
  }
}
