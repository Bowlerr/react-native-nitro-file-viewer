package com.margelo.nitro.nitrofileviewer

import android.annotation.SuppressLint
import android.content.Context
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
  private var palette = initialPalette
  private val density = resources.displayMetrics.density
  private val baseCellWidth = 160f * density
  private val baseRowHeight = 44f * density
  private val rowHeaderWidth = 64f * density
  private val columnHeaderHeight = 44f * density
  private val gridPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = palette.grid
    style = Paint.Style.STROKE
    strokeWidth = max(1f, density)
  }
  private val textPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = palette.text
    textSize = 14f * density
  }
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
        val oldZoom = zoom
        zoom = (zoom * detector.scaleFactor).coerceIn(0.5f, 4f)
        val factor = zoom / oldZoom
        horizontalOffset = ((horizontalOffset + detector.focusX - rowHeaderWidth) * factor -
          (detector.focusX - rowHeaderWidth)).coerceAtLeast(0f)
        verticalOffset = ((verticalOffset + detector.focusY - columnHeaderHeight) * factor -
          (detector.focusY - columnHeaderHeight)).coerceAtLeast(0f)
        clampOffsets()
        invalidate()
        return true
      }

      override fun onScaleEnd(detector: ScaleGestureDetector) {
        notifyAccessibilityViewportChanged()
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

  private var horizontalOffset = 0f
  private var verticalOffset = 0f
  private var zoom = 1f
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

    val cellWidth = baseCellWidth * zoom
    val rowHeight = baseRowHeight * zoom
    val firstRow = floor(verticalOffset / rowHeight).toInt().coerceAtLeast(0)
    val lastRow = min(
      document.rowCount - 1,
      firstRow + (height / rowHeight).toInt() + 2
    )
    val firstColumn = floor(horizontalOffset / cellWidth).toInt().coerceAtLeast(0)
    val lastColumn = min(
      document.columnCount - 1,
      firstColumn + (width / cellWidth).toInt() + 2
    )

    for (row in firstRow..lastRow) {
      val top = columnHeaderHeight + row * rowHeight - verticalOffset
      val values = rowCache.get(row)
      if (values == null) requestRow(row)
      for (column in firstColumn..lastColumn) {
        val left = rowHeaderWidth + column * cellWidth - horizontalOffset
        drawRect.set(left, top, left + cellWidth, top + rowHeight)
        when {
          row == selectedRow && column == selectedColumn -> canvas.drawRect(drawRect, selectedPaint)
          document.hasHeader && row == 0 -> canvas.drawRect(drawRect, firstRowPaint)
        }
        canvas.drawRect(drawRect, gridPaint)
        values?.getOrNull(column)?.let { value -> drawText(canvas, value, drawRect) }
      }
    }

    canvas.drawRect(0f, 0f, width.toFloat(), columnHeaderHeight, headerPaint)
    canvas.drawRect(0f, 0f, rowHeaderWidth, height.toFloat(), headerPaint)
    for (column in firstColumn..lastColumn) {
      val left = rowHeaderWidth + column * cellWidth - horizontalOffset
      drawRect.set(left, 0f, left + cellWidth, columnHeaderHeight)
      canvas.drawRect(drawRect, gridPaint)
      drawText(canvas, columnName(column), drawRect)
    }
    for (row in firstRow..lastRow) {
      val top = columnHeaderHeight + row * rowHeight - verticalOffset
      drawRect.set(0f, top, rowHeaderWidth, top + rowHeight)
      canvas.drawRect(drawRect, gridPaint)
      drawText(canvas, (row + 1).toString(), drawRect)
    }
    canvas.drawRect(0f, 0f, rowHeaderWidth, columnHeaderHeight, gridPaint)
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
    horizontalOffset = column * baseCellWidth * zoom
    verticalOffset = row * baseRowHeight * zoom
    clampOffsets()
    requestRow(row)
    invalidate()
    notifyAccessibilityViewportChanged()
  }

  fun setZoom(scale: Double) {
    zoom = scale.toFloat().coerceIn(0.5f, 4f)
    clampOffsets()
    invalidate()
    notifyAccessibilityViewportChanged()
  }

  fun setPalette(value: ViewerPalette) {
    palette = value
    gridPaint.color = value.grid
    textPaint.color = value.text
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
    if (x < rowHeaderWidth || y < columnHeaderHeight) return
    val column = floor((x - rowHeaderWidth + horizontalOffset) / (baseCellWidth * zoom)).toInt()
    val row = floor((y - columnHeaderHeight + verticalOffset) / (baseRowHeight * zoom)).toInt()
    if (row !in 0 until document.rowCount || column !in 0 until document.columnCount) return
    selectCell(row, column)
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
    val horizontalPage = max(baseCellWidth * zoom, width - rowHeaderWidth)
    val verticalPage = max(baseRowHeight * zoom, height - columnHeaderHeight)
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
    if (width <= 0 || height <= 0) return emptyList()
    val cellWidth = baseCellWidth * zoom
    val rowHeight = baseRowHeight * zoom
    val firstRow = floor(verticalOffset / rowHeight).toInt().coerceAtLeast(0)
    val firstColumn = floor(horizontalOffset / cellWidth).toInt().coerceAtLeast(0)
    val visibleRows = ceil((height - columnHeaderHeight).coerceAtLeast(0f) / rowHeight).toInt()
    val visibleColumns = ceil((width - rowHeaderWidth).coerceAtLeast(0f) / cellWidth).toInt()
    return DelimitedGridAccessibility.visibleCoordinates(
      document.rowCount,
      document.columnCount,
      firstRow,
      firstRow + visibleRows,
      firstColumn,
      firstColumn + visibleColumns
    )
  }

  private fun cellBounds(coordinate: DelimitedGridAccessibleCoordinate): Rect? {
    val cellWidth = baseCellWidth * zoom
    val rowHeight = baseRowHeight * zoom
    val left = rowHeaderWidth + coordinate.column * cellWidth - horizontalOffset
    val top = columnHeaderHeight + coordinate.row * rowHeight - verticalOffset
    val bounds = Rect(
      floor(left).toInt(),
      floor(top).toInt(),
      ceil(left + cellWidth).toInt(),
      ceil(top + rowHeight).toInt()
    )
    return bounds.takeIf { it.intersect(0, 0, width, height) && !it.isEmpty }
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

  private fun drawText(canvas: Canvas, value: String, rect: RectF) {
    val padding = 10f * density
    val available = (rect.width() - padding * 2).coerceAtLeast(0f)
    val count = textPaint.breakText(value, true, available, null)
    val visible = if (count < value.length && count > 1) {
      value.substring(0, count - 1) + "…"
    } else {
      value.substring(0, count)
    }
    val baseline = rect.centerY() - (textPaint.descent() + textPaint.ascent()) / 2
    canvas.drawText(visible, rect.left + padding, baseline, textPaint)
  }

  private fun clampOffsets() {
    horizontalOffset = horizontalOffset.coerceIn(0f, maximumHorizontalOffset())
    verticalOffset = verticalOffset.coerceIn(0f, maximumVerticalOffset())
  }

  private fun maximumHorizontalOffset(): Float =
    max(0f, document.columnCount * baseCellWidth * zoom - (width - rowHeaderWidth))

  private fun maximumVerticalOffset(): Float =
    max(0f, document.rowCount * baseRowHeight * zoom - (height - columnHeaderHeight))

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
