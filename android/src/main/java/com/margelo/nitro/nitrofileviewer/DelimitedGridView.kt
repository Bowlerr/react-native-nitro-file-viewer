package com.margelo.nitro.nitrofileviewer

import android.annotation.SuppressLint
import android.content.Context
import android.content.res.Configuration
import android.util.TypedValue
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import android.os.Bundle
import android.util.LruCache
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.View
import android.view.ViewConfiguration
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeProvider
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executor
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

/**
 * A two-dimensional canvas grid. It draws only visible rows/cells and loads
 * rows from the disk-backed model into a byte-bounded LRU cache.
 */
@SuppressLint("ViewConstructor")
@Suppress("DEPRECATION") // Required for API 24-compatible virtual accessibility nodes.
internal class DelimitedGridView(
  context: Context,
  private val document: DelimitedTextDocument,
  private val rowLoader: Executor,
  maxCacheBytes: Int,
  initialPalette: ViewerPalette,
  private val onCellSelected: (row: Int, column: Int, value: String) -> Unit
) : View(context) {
  var onZoomChange: (() -> Unit)? = null
  val zoomState: NitroRendererZoomState get() = NitroRendererZoomState(zoom.toDouble(), 0.5, 4.0)
  private var palette = initialPalette
  private val density: Float get() = resources.displayMetrics.density
  private val rowHeaderWidth: Float get() = 64f * density
  private val columnHeaderHeight: Float get() = 44f * density
  private val gridPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = palette.grid
    style = Paint.Style.STROKE
    strokeWidth = max(1f, density)
  }
  private val textPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = palette.text
    textSize = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, 14f, resources.displayMetrics)
  }
  private val headerTextPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = palette.text }
  private val bodyFontMetrics = Paint.FontMetrics()
  private val headerFontMetrics = Paint.FontMetrics()
  private val headerPaint = Paint().apply { color = palette.header }
  private val selectedPaint = Paint().apply { color = palette.selected }
  private val firstRowPaint = Paint().apply { color = palette.alternateRow }
  private val drawRect = RectF()
  private val pendingRows = ConcurrentHashMap.newKeySet<Int>()
  private val cacheGeneration = AtomicInteger(0)
  private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop
  private val rowCache = object : LruCache<Int, List<String>>(
    (maxCacheBytes / 1024).coerceAtLeast(256)
  ) {
    override fun sizeOf(key: Int, value: List<String>): Int =
      (value.sumOf { it.length * 2 } / 1024).coerceAtLeast(1)
  }
  private val scaleDetector = ScaleGestureDetector(
    context,
    object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
      override fun onScale(detector: ScaleGestureDetector): Boolean {
        val previous = gridGeometry
        zoom = (zoom * detector.scaleFactor).coerceIn(0.5f, 4f)
        updateMetrics()
        horizontalOffset = gridGeometry.focusOffsetX(previous, horizontalOffset, detector.focusX)
        verticalOffset = gridGeometry.focusOffsetY(previous, verticalOffset, detector.focusY)
        clampOffsets()
        invalidate()
        return true
      }

      override fun onScaleEnd(detector: ScaleGestureDetector) {
        notifyAccessibilityViewportChanged()
        onZoomChange?.invoke()
      }
    }
  )
  private val tapDetector = GestureDetector(
    context,
    object : GestureDetector.SimpleOnGestureListener() {
      override fun onDown(event: MotionEvent): Boolean = true

      override fun onSingleTapUp(event: MotionEvent): Boolean {
        selectAt(event.x, event.y)
        return true
      }
    }
  )

  private var horizontalOffset = 0.0
  private var verticalOffset = 0.0
  private var zoom = 1f
  private var gridGeometry = DelimitedGridGeometry(0, 0, density, zoom, textPaint.fontSpacing)
  private var lastX = 0f
  private var lastY = 0f
  private var downX = 0f
  private var downY = 0f
  private var selectedRow = -1
  private var selectedColumn = -1
  private var accessibilityFocusedVirtualId = NO_VIRTUAL_ID
  private var inputFocusedVirtualId = NO_VIRTUAL_ID
  private var nextVirtualId = 1
  private val virtualIdByCoordinate = LinkedHashMap<Long, Int>()
  private val coordinateByVirtualId = HashMap<Int, DelimitedGridAccessibleCoordinate>()
  private val accessibilityUpdatePosted = AtomicBoolean(false)
  @Volatile private var closed = false

  private val virtualAccessibilityProvider = object : AccessibilityNodeProvider() {
    override fun createAccessibilityNodeInfo(virtualViewId: Int): AccessibilityNodeInfo? =
      if (virtualViewId == HOST_VIEW_ID) createHostAccessibilityNode()
      else createCellAccessibilityNode(virtualViewId)

    override fun findAccessibilityNodeInfosByText(
      searched: String,
      virtualViewId: Int
    ): MutableList<AccessibilityNodeInfo> {
      val query = searched.trim()
      if (query.isEmpty()) return mutableListOf()
      return visibleAccessibilityNodes().mapNotNullTo(mutableListOf()) { (id, coordinate) ->
        val value = rowCache.get(coordinate.row)?.getOrNull(coordinate.column).orEmpty()
        val label = DelimitedGridAccessibility.cellLabel(coordinate.row, coordinate.column)
        val spokenValue = DelimitedGridAccessibility.spokenValue(value)
        if (label.contains(query, ignoreCase = true) ||
          spokenValue.contains(query, ignoreCase = true)
        ) {
          createCellAccessibilityNode(id)
        } else {
          null
        }
      }
    }

    override fun findFocus(focus: Int): AccessibilityNodeInfo? {
      val virtualId = when (focus) {
        AccessibilityNodeInfo.FOCUS_ACCESSIBILITY -> accessibilityFocusedVirtualId
        AccessibilityNodeInfo.FOCUS_INPUT -> inputFocusedVirtualId
        else -> NO_VIRTUAL_ID
      }
      return if (virtualId == NO_VIRTUAL_ID) null else createCellAccessibilityNode(virtualId)
    }

    override fun performAction(
      virtualViewId: Int,
      action: Int,
      arguments: Bundle?
    ): Boolean = if (virtualViewId == HOST_VIEW_ID) {
      performHostAccessibilityAction(action)
    } else {
      performCellAccessibilityAction(virtualViewId, action)
    }
  }

  init {
    setBackgroundColor(palette.surface)
    isFocusable = true
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
    contentDescription = "Read-only delimited spreadsheet"
    updateMetrics()
  }

  override fun getAccessibilityNodeProvider(): AccessibilityNodeProvider =
    virtualAccessibilityProvider

  override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
    super.onInitializeAccessibilityNodeInfo(info)
    info.className = "android.widget.GridView"
    info.contentDescription = "Read-only delimited spreadsheet"
    info.collectionInfo = AccessibilityNodeInfo.CollectionInfo.obtain(
      document.rowCount,
      document.columnCount,
      false
    )
    info.isScrollable = maximumHorizontalOffset() > 0f || maximumVerticalOffset() > 0f
    if (maximumVerticalOffset() > 0f) {
      info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_FORWARD)
      info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_BACKWARD)
      info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_UP)
      info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_DOWN)
    }
    if (maximumHorizontalOffset() > 0f) {
      info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_LEFT)
      info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_RIGHT)
    }
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    if (document.rowCount <= 0 || document.columnCount <= 0) return
    val grid = gridGeometry
    canvas.drawRect(0f, 0f, width.toFloat(), columnHeaderHeight, headerPaint)
    canvas.drawRect(0f, 0f, rowHeaderWidth, height.toFloat(), headerPaint)
    canvas.drawRect(0f, 0f, rowHeaderWidth, columnHeaderHeight, gridPaint)
    val window = grid.visibleWindow(document.rowCount, document.columnCount, horizontalOffset, verticalOffset) ?: return
    val save = canvas.save()
    canvas.clipRect(grid.bodyLeft, grid.bodyTop, grid.bodyLeft + grid.bodyWidth, grid.bodyTop + grid.bodyHeight)
    for (row in window.firstRow..window.lastRow) {
      val top = grid.top(row, verticalOffset)
      val values = rowCache.get(row)
      if (values == null) requestRow(row)
      for (column in window.firstColumn..window.lastColumn) {
        val left = grid.left(column, horizontalOffset)
        drawRect.set(left, top, left + grid.cellWidth, top + grid.rowHeight)
        when {
          row == selectedRow && column == selectedColumn -> canvas.drawRect(drawRect, selectedPaint)
          document.hasHeader && row == 0 -> canvas.drawRect(drawRect, firstRowPaint)
        }
        canvas.drawRect(drawRect, gridPaint)
        values?.getOrNull(column)?.let { value ->
          drawText(canvas, value, drawRect, textPaint, bodyFontMetrics, 10f * density * zoom)
        }
      }
    }
    canvas.restoreToCount(save)
    val columnSave = canvas.save()
    canvas.clipRect(grid.bodyLeft, 0f, grid.bodyLeft + grid.bodyWidth, columnHeaderHeight)
    for (column in window.firstColumn..window.lastColumn) {
      val left = grid.left(column, horizontalOffset)
      drawRect.set(left, 0f, left + grid.cellWidth, columnHeaderHeight)
      canvas.drawRect(drawRect, gridPaint)
      drawText(canvas, columnName(column), drawRect, headerTextPaint, headerFontMetrics, 10f * density)
    }
    canvas.restoreToCount(columnSave)
    val rowSave = canvas.save()
    canvas.clipRect(0f, grid.bodyTop, rowHeaderWidth, grid.bodyTop + grid.bodyHeight)
    for (row in window.firstRow..window.lastRow) {
      val top = grid.top(row, verticalOffset)
      drawRect.set(0f, top, rowHeaderWidth, top + grid.rowHeight)
      canvas.drawRect(drawRect, gridPaint)
      drawText(canvas, (row + 1).toString(), drawRect, headerTextPaint, headerFontMetrics, 10f * density)
    }
    canvas.restoreToCount(rowSave)
  }

  override fun onSizeChanged(width: Int, height: Int, oldWidth: Int, oldHeight: Int) {
    super.onSizeChanged(width, height, oldWidth, oldHeight)
    updateMetrics()
    clampOffsets()
    notifyAccessibilityViewportChanged()
    invalidate()
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    updateMetrics()
    clampOffsets()
    notifyAccessibilityViewportChanged()
    invalidate()
  }

  private fun updateMetrics() {
    val metrics = resources.displayMetrics
    textPaint.textSize = DelimitedGridGeometry.bodyFontSize(
      TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, 14f, metrics), zoom
    )
    textPaint.getFontMetrics(bodyFontMetrics)
    headerTextPaint.textSize = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, 12f, metrics)
    headerTextPaint.getFontMetrics(headerFontMetrics)
    headerTextPaint.textSize = DelimitedGridGeometry.headerFontSize(
      headerTextPaint.textSize, headerFontMetrics.bottom - headerFontMetrics.top, columnHeaderHeight - 10f * density
    )
    headerTextPaint.getFontMetrics(headerFontMetrics)
    gridGeometry = DelimitedGridGeometry(width, height, density, zoom, bodyFontMetrics.bottom - bodyFontMetrics.top)
  }

  override fun onTouchEvent(event: MotionEvent): Boolean {
    scaleDetector.onTouchEvent(event)
    if (!scaleDetector.isInProgress) tapDetector.onTouchEvent(event)
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        parent.requestDisallowInterceptTouchEvent(true)
        downX = event.x
        downY = event.y
        lastX = event.x
        lastY = event.y
      }
      MotionEvent.ACTION_MOVE -> if (!scaleDetector.isInProgress) {
        val distanceX = lastX - event.x
        val distanceY = lastY - event.y
        if (abs(event.x - downX) > touchSlop || abs(event.y - downY) > touchSlop) {
          horizontalOffset += distanceX
          verticalOffset += distanceY
          clampOffsets()
          invalidate()
        }
        lastX = event.x
        lastY = event.y
      }
      MotionEvent.ACTION_UP -> {
        if (abs(event.x - downX) <= touchSlop && abs(event.y - downY) <= touchSlop) {
          performClick()
        }
        parent.requestDisallowInterceptTouchEvent(false)
        notifyAccessibilityViewportChanged()
      }
      MotionEvent.ACTION_CANCEL -> {
        parent.requestDisallowInterceptTouchEvent(false)
        notifyAccessibilityViewportChanged()
      }
    }
    return true
  }

  override fun performClick(): Boolean {
    super.performClick()
    return true
  }

  fun goTo(row: Int, column: Int) {
    if (row !in 0 until document.rowCount || column !in 0 until document.columnCount) return
    selectedRow = row
    selectedColumn = column
    horizontalOffset = column.toDouble() * gridGeometry.cellWidth
    verticalOffset = row.toDouble() * gridGeometry.rowHeight
    clampOffsets()
    requestRow(row)
    invalidate()
    notifyAccessibilityViewportChanged()
  }

  fun setZoom(scale: Double) {
    val previous = gridGeometry
    zoom = DelimitedGridGeometry.boundedZoom(scale.toFloat())
    updateMetrics()
    horizontalOffset = gridGeometry.focusOffsetX(previous, horizontalOffset, width / 2f)
    verticalOffset = gridGeometry.focusOffsetY(previous, verticalOffset, height / 2f)
    clampOffsets()
    invalidate()
    notifyAccessibilityViewportChanged()
    onZoomChange?.invoke()
  }

  fun setPalette(value: ViewerPalette) {
    palette = value
    gridPaint.color = value.grid
    textPaint.color = value.text
    headerTextPaint.color = value.text
    headerPaint.color = value.header
    selectedPaint.color = value.selected
    firstRowPaint.color = value.alternateRow
    setBackgroundColor(value.surface)
    invalidate()
  }

  fun close() {
    closed = true
    cacheGeneration.incrementAndGet()
    pendingRows.clear()
    rowCache.evictAll()
    virtualIdByCoordinate.clear()
    coordinateByVirtualId.clear()
    accessibilityFocusedVirtualId = NO_VIRTUAL_ID
    inputFocusedVirtualId = NO_VIRTUAL_ID
  }

  fun purgeCaches() {
    cacheGeneration.incrementAndGet()
    pendingRows.clear()
    rowCache.evictAll()
    postInvalidateOnAnimation()
    postAccessibilityContentChanged()
  }

  private fun selectAt(x: Float, y: Float) {
    val cell = gridGeometry.hit(x, y, document.rowCount, document.columnCount, horizontalOffset, verticalOffset) ?: return
    selectCell(cell.row, cell.column)
  }

  private fun requestRow(row: Int) {
    if (closed || rowCache.get(row) != null || !pendingRows.add(row)) return
    val taskGeneration = cacheGeneration.get()
    rowLoader.execute {
      val values = runCatching { document.readRow(row) }.getOrNull()
      pendingRows.remove(row)
      if (!closed && taskGeneration == cacheGeneration.get() && values != null) {
        rowCache.put(row, values)
        postInvalidateOnAnimation()
        postAccessibilityContentChanged()
      }
    }
  }

  private fun selectCell(row: Int, column: Int) {
    selectedRow = row
    selectedColumn = column
    val value = rowCache.get(row)?.getOrNull(column).orEmpty()
    onCellSelected(row, column, value)
    invalidate()
  }

  private fun createHostAccessibilityNode(): AccessibilityNodeInfo {
    val info = AccessibilityNodeInfo.obtain()
    info.setSource(this)
    info.packageName = context.packageName
    onInitializeAccessibilityNodeInfo(info)
    visibleAccessibilityNodes().forEach { (id, _) -> info.addChild(this, id) }
    val screenBounds = Rect()
    getGlobalVisibleRect(screenBounds)
    info.setBoundsInScreen(screenBounds)
    info.setBoundsInParent(Rect(0, 0, width, height))
    info.isVisibleToUser = isShown
    return info
  }

  private fun createCellAccessibilityNode(virtualId: Int): AccessibilityNodeInfo? {
    if (closed) return null
    val coordinate = coordinateByVirtualId[virtualId] ?: return null
    val bounds = cellBounds(coordinate) ?: return null
    val value = rowCache.get(coordinate.row)?.getOrNull(coordinate.column).orEmpty()
    val selected = coordinate.row == selectedRow && coordinate.column == selectedColumn
    val heading = document.hasHeader && coordinate.row == 0
    return AccessibilityNodeInfo.obtain().apply {
      setSource(this@DelimitedGridView, virtualId)
      setParent(this@DelimitedGridView)
      packageName = context.packageName
      className = "android.widget.TextView"
      contentDescription = DelimitedGridAccessibility.cellLabel(coordinate.row, coordinate.column)
      text = DelimitedGridAccessibility.spokenValue(value)
      isEnabled = !closed
      isFocusable = true
      isClickable = true
      isSelected = selected
      isAccessibilityFocused = virtualId == accessibilityFocusedVirtualId
      isFocused = virtualId == inputFocusedVirtualId
      isVisibleToUser = isShown
      collectionItemInfo = AccessibilityNodeInfo.CollectionItemInfo.obtain(
        coordinate.row,
        1,
        coordinate.column,
        1,
        heading,
        selected
      )
      addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_CLICK)
      addAction(
        if (isAccessibilityFocused) {
          AccessibilityNodeInfo.AccessibilityAction.ACTION_CLEAR_ACCESSIBILITY_FOCUS
        } else {
          AccessibilityNodeInfo.AccessibilityAction.ACTION_ACCESSIBILITY_FOCUS
        }
      )
      addAction(
        if (isFocused) AccessibilityNodeInfo.AccessibilityAction.ACTION_CLEAR_FOCUS
        else AccessibilityNodeInfo.AccessibilityAction.ACTION_FOCUS
      )
      setBoundsInParent(bounds)
      val location = IntArray(2)
      getLocationOnScreen(location)
      setBoundsInScreen(Rect(bounds).apply { offset(location[0], location[1]) })
    }
  }

  private fun performHostAccessibilityAction(action: Int): Boolean {
    val previousX = horizontalOffset
    val previousY = verticalOffset
    val grid = gridGeometry
    if (!grid.hasBody) return false
    val horizontalPage = max(grid.cellWidth, grid.bodyWidth)
    val verticalPage = max(grid.rowHeight, grid.bodyHeight)
    when (action) {
      AccessibilityNodeInfo.ACTION_SCROLL_FORWARD,
      AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_DOWN.id ->
        verticalOffset += verticalPage
      AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD,
      AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_UP.id ->
        verticalOffset -= verticalPage
      AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_LEFT.id ->
        horizontalOffset -= horizontalPage
      AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_RIGHT.id ->
        horizontalOffset += horizontalPage
      else -> return false
    }
    clampOffsets()
    if (previousX == horizontalOffset && previousY == verticalOffset) return false
    invalidate()
    notifyAccessibilityViewportChanged()
    return true
  }

  private fun performCellAccessibilityAction(virtualId: Int, action: Int): Boolean {
    val coordinate = coordinateByVirtualId[virtualId] ?: return false
    if (cellBounds(coordinate) == null) return false
    return when (action) {
      AccessibilityNodeInfo.ACTION_ACCESSIBILITY_FOCUS -> {
        if (accessibilityFocusedVirtualId == virtualId) return false
        val previous = accessibilityFocusedVirtualId
        accessibilityFocusedVirtualId = virtualId
        if (previous != NO_VIRTUAL_ID) {
          sendVirtualAccessibilityEvent(
            previous,
            AccessibilityEvent.TYPE_VIEW_ACCESSIBILITY_FOCUS_CLEARED
          )
        }
        sendVirtualAccessibilityEvent(virtualId, AccessibilityEvent.TYPE_VIEW_ACCESSIBILITY_FOCUSED)
        invalidate()
        true
      }
      AccessibilityNodeInfo.ACTION_CLEAR_ACCESSIBILITY_FOCUS -> {
        if (accessibilityFocusedVirtualId != virtualId) return false
        accessibilityFocusedVirtualId = NO_VIRTUAL_ID
        sendVirtualAccessibilityEvent(
          virtualId,
          AccessibilityEvent.TYPE_VIEW_ACCESSIBILITY_FOCUS_CLEARED
        )
        invalidate()
        true
      }
      AccessibilityNodeInfo.ACTION_FOCUS -> {
        inputFocusedVirtualId = virtualId
        sendVirtualAccessibilityEvent(virtualId, AccessibilityEvent.TYPE_VIEW_FOCUSED)
        true
      }
      AccessibilityNodeInfo.ACTION_CLEAR_FOCUS -> {
        if (inputFocusedVirtualId != virtualId) return false
        inputFocusedVirtualId = NO_VIRTUAL_ID
        true
      }
      AccessibilityNodeInfo.ACTION_CLICK -> {
        selectCell(coordinate.row, coordinate.column)
        sendVirtualAccessibilityEvent(virtualId, AccessibilityEvent.TYPE_VIEW_SELECTED)
        true
      }
      else -> false
    }
  }

  private fun visibleAccessibilityNodes(): List<Pair<Int, DelimitedGridAccessibleCoordinate>> {
    val coordinates = visibleAccessibilityCoordinates()
    val visibleIds = HashSet<Int>(coordinates.size)
    val result = coordinates.map { coordinate ->
      val key = DelimitedGridAccessibility.coordinateKey(coordinate.row, coordinate.column)
      val id = virtualIdByCoordinate[key] ?: nextVirtualId++.also { newId ->
        virtualIdByCoordinate[key] = newId
        coordinateByVirtualId[newId] = coordinate
      }
      visibleIds += id
      id to coordinate
    }
    pruneAccessibilityIds(visibleIds)
    return result
  }

  private fun visibleAccessibilityCoordinates(): List<DelimitedGridAccessibleCoordinate> {
    val window = gridGeometry.visibleWindow(document.rowCount, document.columnCount, horizontalOffset, verticalOffset)
      ?: return emptyList()
    return DelimitedGridAccessibility.visibleCoordinates(
      document.rowCount, document.columnCount, window.firstRow, window.lastRow,
      window.firstColumn, window.lastColumn
    )
  }

  private fun cellBounds(coordinate: DelimitedGridAccessibleCoordinate): Rect? {
    val grid = gridGeometry
    val clipped = grid.clippedCell(coordinate.row, coordinate.column, horizontalOffset, verticalOffset) ?: return null
    return Rect(ceil(clipped.left).toInt(), ceil(clipped.top).toInt(),
      floor(clipped.right).toInt(), floor(clipped.bottom).toInt()).takeIf { !it.isEmpty }
  }

  private fun pruneAccessibilityIds(visibleIds: Set<Int>) {
    if (coordinateByVirtualId.size <= MAXIMUM_RETAINED_VIRTUAL_IDS) return
    val retained = visibleIds + accessibilityFocusedVirtualId + inputFocusedVirtualId
    val iterator = virtualIdByCoordinate.entries.iterator()
    while (iterator.hasNext() && coordinateByVirtualId.size > MAXIMUM_RETAINED_VIRTUAL_IDS) {
      val entry = iterator.next()
      if (entry.value !in retained) {
        iterator.remove()
        coordinateByVirtualId.remove(entry.value)
      }
    }
  }

  private fun notifyAccessibilityViewportChanged() {
    val visibleIds = visibleAccessibilityNodes().mapTo(HashSet()) { it.first }
    if (accessibilityFocusedVirtualId !in visibleIds) {
      val previous = accessibilityFocusedVirtualId
      accessibilityFocusedVirtualId = NO_VIRTUAL_ID
      if (previous != NO_VIRTUAL_ID) {
        sendVirtualAccessibilityEvent(
          previous,
          AccessibilityEvent.TYPE_VIEW_ACCESSIBILITY_FOCUS_CLEARED
        )
      }
    }
    if (inputFocusedVirtualId !in visibleIds) inputFocusedVirtualId = NO_VIRTUAL_ID
    sendAccessibilityEvent(AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED)
  }

  private fun postAccessibilityContentChanged() {
    if (!accessibilityUpdatePosted.compareAndSet(false, true)) return
    post {
      accessibilityUpdatePosted.set(false)
      if (!closed) sendAccessibilityEvent(AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED)
    }
  }

  private fun sendVirtualAccessibilityEvent(virtualId: Int, eventType: Int) {
    if (!isShown) return
    val coordinate = coordinateByVirtualId[virtualId] ?: return
    val event = AccessibilityEvent.obtain(eventType).apply {
      packageName = context.packageName
      className = "android.widget.TextView"
      contentDescription = DelimitedGridAccessibility.cellLabel(coordinate.row, coordinate.column)
      text += DelimitedGridAccessibility.spokenValue(
        rowCache.get(coordinate.row)?.getOrNull(coordinate.column).orEmpty()
      )
      setSource(this@DelimitedGridView, virtualId)
      isEnabled = !closed
    }
    parent?.requestSendAccessibilityEvent(this, event)
  }

  private fun drawText(canvas: Canvas, value: String, rect: RectF, font: Paint, metrics: Paint.FontMetrics, padding: Float) {
    val available = (rect.width() - padding * 2).coerceAtLeast(0f)
    val count = font.breakText(value, true, available, null)
    val visible = if (count < value.length && count > 1) {
      value.substring(0, count - 1) + "…"
    } else {
      value.substring(0, count)
    }
    val baseline = rect.centerY() - (metrics.bottom + metrics.top) / 2
    canvas.drawText(visible, rect.left + padding, baseline, font)
  }

  private fun clampOffsets() {
    horizontalOffset = horizontalOffset.coerceIn(0.0, maximumHorizontalOffset())
    verticalOffset = verticalOffset.coerceIn(0.0, maximumVerticalOffset())
  }

  private fun maximumHorizontalOffset(): Double =
    gridGeometry.maximumX(document.columnCount)

  private fun maximumVerticalOffset(): Double =
    gridGeometry.maximumY(document.rowCount)

  private fun columnName(index: Int): String {
    var value = index + 1
    val result = StringBuilder()
    while (value > 0) {
      result.append(('A'.code + (value - 1) % 26).toChar())
      value = (value - 1) / 26
    }
    return result.reverse().toString()
  }

  private companion object {
    const val HOST_VIEW_ID = -1
    const val NO_VIRTUAL_ID = Int.MIN_VALUE
    const val MAXIMUM_RETAINED_VIRTUAL_IDS = DelimitedGridAccessibility.MAXIMUM_VISIBLE_CELLS * 2
  }
}
