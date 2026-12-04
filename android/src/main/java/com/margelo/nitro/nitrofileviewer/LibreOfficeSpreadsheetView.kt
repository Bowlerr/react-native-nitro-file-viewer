package com.margelo.nitro.nitrofileviewer

import android.annotation.SuppressLint
import android.graphics.Color
import android.graphics.Typeface
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.accessibility.AccessibilityEvent
import android.widget.LinearLayout
import android.widget.TextView
import androidx.recyclerview.widget.DiffUtil
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Native, virtualized worksheet chrome around the tiled spreadsheet viewport.
 * Names are supplied after the bounded LibreOffice metadata scan completes on
 * the session worker; no document I/O occurs from RecyclerView or the UI thread.
 */
@SuppressLint("ViewConstructor")
internal class LibreOfficeSpreadsheetView(
  context: android.content.Context,
  val tiledView: LibreOfficeTiledView,
  parts: List<LibreOfficePartDescriptor>,
  selectedPart: Int,
  onWorksheetSelected: (Int) -> Unit
) : LinearLayout(context) {
  private val tabs: RecyclerView
  private val tabAdapter = LibreOfficeWorksheetTabAdapter(
    parts,
    selectedPart,
    onWorksheetSelected
  )
  private var colors = OfficeChromeColors.LIGHT

  init {
    orientation = VERTICAL
    setBackgroundColor(colors.background)
    addView(tiledView, LayoutParams(LayoutParams.MATCH_PARENT, 0, 1f))

    val density = resources.displayMetrics.density
    // Same strip as iOS: rounded tabs inset 4 from the strip edge, 2 apart.
    val inset = max(2, (4 * density).roundToInt())
    tabs = RecyclerView(context).apply {
      layoutManager = LinearLayoutManager(context, RecyclerView.HORIZONTAL, false)
      itemAnimator = null
      adapter = tabAdapter
      setBackgroundColor(colors.strip)
      setPadding(inset, inset, inset, inset)
      clipToPadding = false
      addItemDecoration(StripGapDecoration(max(1, (2 * density).roundToInt())))
      contentDescription = "Worksheets"
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
    }
    addView(
      tabs,
      LayoutParams(LayoutParams.MATCH_PARENT, max(48, (52 * density).roundToInt()))
    )
    protectBottomChromeFromSystemBars()
  }

  fun setParts(parts: List<LibreOfficePartDescriptor>) = tabAdapter.setParts(parts)

  fun applyColors(next: OfficeChromeColors) {
    if (next == colors) return
    colors = next
    setBackgroundColor(next.background)
    tabs.setBackgroundColor(next.strip)
    tabAdapter.colors = next
    // As with selection: no host layout pass, so restyle attached tabs now and
    // once more after the frame in case RecyclerView attached more.
    refreshTabs()
    tabs.post { refreshTabs() }
  }

  fun setSelectedPart(part: Int) {
    tabAdapter.setSelectedPart(part)
    // A React Native host does not run the layout pass that notifyItemChanged
    // relies on, so restyle the attached tabs directly, as the slide strip does.
    refreshTabs()
    tabs.post { refreshTabs() }
    tabAdapter.positionOfPart(part)?.let { position ->
      (tabs.layoutManager as? LinearLayoutManager)?.scrollToPositionWithOffset(position, 0)
    }
  }

  private fun refreshTabs() {
    tabAdapter.refreshVisibleState(tabs)
    // The selected tab is bold and therefore wider; give the strip the layout
    // pass the host will not schedule so its label is not truncated.
    if (tabs.width > 0 && tabs.height > 0) {
      tabs.measure(
        MeasureSpec.makeMeasureSpec(tabs.width, MeasureSpec.EXACTLY),
        MeasureSpec.makeMeasureSpec(tabs.height, MeasureSpec.EXACTLY)
      )
      tabs.layout(tabs.left, tabs.top, tabs.right, tabs.bottom)
    }
  }

  fun close() {
    tabs.adapter = null
    tabAdapter.close()
  }
}

private class LibreOfficeWorksheetTabAdapter(
  parts: List<LibreOfficePartDescriptor>,
  selectedPart: Int,
  private var onWorksheetSelected: ((Int) -> Unit)?
) : RecyclerView.Adapter<LibreOfficeWorksheetTabAdapter.TabHolder>() {
  private var parts = parts.filter(LibreOfficePartDescriptor::visible)
  private var selectedPart = selectedPart
  var colors = OfficeChromeColors.LIGHT

  init {
    setHasStableIds(true)
  }

  override fun getItemCount(): Int = parts.size

  override fun getItemId(position: Int): Long = parts[position].enginePart.toLong()

  override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): TabHolder {
    val density = parent.resources.displayMetrics.density
    val tab = TextView(parent.context).apply {
      layoutParams = RecyclerView.LayoutParams(
        ViewGroup.LayoutParams.WRAP_CONTENT,
        ViewGroup.LayoutParams.MATCH_PARENT
      )
      gravity = Gravity.CENTER
      textSize = 15f
      maxWidth = max(160, (320 * density).roundToInt())
      minWidth = max(72, (88 * density).roundToInt())
      maxLines = 1
      ellipsize = android.text.TextUtils.TruncateAt.END
      setPadding(
        max(10, (14 * density).roundToInt()),
        max(4, (6 * density).roundToInt()),
        max(10, (14 * density).roundToInt()),
        max(4, (6 * density).roundToInt())
      )
      isFocusable = true
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
    }
    return TabHolder(tab)
  }

  override fun onBindViewHolder(holder: TabHolder, position: Int) {
    val descriptor = parts[position]
    val selected = descriptor.enginePart == selectedPart
    val name = descriptor.name
    holder.tab.text = name
    holder.tab.contentDescription = "$name, worksheet ${position + 1} of ${parts.size}"
    holder.boundPart = descriptor.enginePart
    applySelection(holder.tab, selected)
    holder.tab.setOnClickListener { onWorksheetSelected?.invoke(descriptor.enginePart) }
  }

  private fun applySelection(tab: TextView, selected: Boolean) {
    tab.isSelected = selected
    tab.setTypeface(null, if (selected) Typeface.BOLD else Typeface.NORMAL)
    tab.setTextColor(if (selected) Color.WHITE else colors.label)
    tab.background = if (selected) {
      OfficeChromeColors.selection(tab.resources.displayMetrics.density, colors.accent)
    } else {
      null
    }
  }

  fun refreshVisibleState(recyclerView: RecyclerView) {
    for (childIndex in 0 until recyclerView.childCount) {
      val holder = recyclerView.getChildViewHolder(recyclerView.getChildAt(childIndex))
        as? TabHolder ?: continue
      applySelection(holder.tab, holder.boundPart == selectedPart)
    }
    recyclerView.sendAccessibilityEvent(AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED)
    recyclerView.invalidate()
  }

  fun setParts(nextParts: List<LibreOfficePartDescriptor>) {
    val visibleParts = nextParts.filter(LibreOfficePartDescriptor::visible)
    if (parts == visibleParts) return
    val previousParts = parts
    val diff = DiffUtil.calculateDiff(object : DiffUtil.Callback() {
      override fun getOldListSize(): Int = previousParts.size
      override fun getNewListSize(): Int = visibleParts.size
      override fun areItemsTheSame(oldItemPosition: Int, newItemPosition: Int): Boolean =
        previousParts[oldItemPosition].enginePart == visibleParts[newItemPosition].enginePart

      override fun areContentsTheSame(oldItemPosition: Int, newItemPosition: Int): Boolean =
        previousParts[oldItemPosition] == visibleParts[newItemPosition]
    }, false)
    parts = visibleParts
    diff.dispatchUpdatesTo(this)
  }

  fun setSelectedPart(part: Int) {
    if (part == selectedPart) return
    val previousPosition = positionOfPart(selectedPart)
    selectedPart = part
    previousPosition?.let(::notifyItemChanged)
    positionOfPart(part)?.let(::notifyItemChanged)
  }

  fun positionOfPart(part: Int): Int? =
    parts.indexOfFirst { it.enginePart == part }.takeIf { it >= 0 }

  fun close() {
    onWorksheetSelected = null
  }

  class TabHolder(val tab: TextView) : RecyclerView.ViewHolder(tab) {
    var boundPart = -1
  }
}
