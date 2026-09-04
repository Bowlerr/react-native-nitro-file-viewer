package com.margelo.nitro.nitrofileviewer

import android.annotation.SuppressLint
import android.graphics.Color
import android.graphics.Typeface
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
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

  init {
    orientation = VERTICAL
    setBackgroundColor(Color.WHITE)
    addView(tiledView, LayoutParams(LayoutParams.MATCH_PARENT, 0, 1f))

    val density = resources.displayMetrics.density
    tabs = RecyclerView(context).apply {
      layoutManager = LinearLayoutManager(context, RecyclerView.HORIZONTAL, false)
      itemAnimator = null
      adapter = tabAdapter
      setBackgroundColor(0xFFF3F4F6.toInt())
      contentDescription = "Worksheets"
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
    }
    addView(
      tabs,
      LayoutParams(LayoutParams.MATCH_PARENT, max(44, (48 * density).roundToInt()))
    )
    protectBottomChromeFromSystemBars()
  }

  fun setParts(parts: List<LibreOfficePartDescriptor>) = tabAdapter.setParts(parts)

  fun setSelectedPart(part: Int) {
    tabAdapter.setSelectedPart(part)
    tabAdapter.positionOfPart(part)?.let { position ->
      (tabs.layoutManager as? LinearLayoutManager)?.scrollToPositionWithOffset(position, 0)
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
      maxWidth = max(160, (220 * density).roundToInt())
      minWidth = max(72, (88 * density).roundToInt())
      maxLines = 1
      ellipsize = android.text.TextUtils.TruncateAt.END
      setPadding(
        max(12, (16 * density).roundToInt()),
        max(4, (6 * density).roundToInt()),
        max(12, (16 * density).roundToInt()),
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
    holder.tab.isSelected = selected
    holder.tab.setTypeface(null, if (selected) Typeface.BOLD else Typeface.NORMAL)
    holder.tab.setTextColor(if (selected) Color.WHITE else 0xFF1F2937.toInt())
    holder.tab.setBackgroundColor(if (selected) 0xFF2563EB.toInt() else Color.TRANSPARENT)
    holder.tab.setOnClickListener { onWorksheetSelected?.invoke(descriptor.enginePart) }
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

  class TabHolder(val tab: TextView) : RecyclerView.ViewHolder(tab)
}
