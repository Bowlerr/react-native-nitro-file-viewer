package com.margelo.nitro.nitrofileviewer

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.drawable.ColorDrawable
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.AbsListView
import android.widget.BaseAdapter
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.ListView
import android.widget.TextView
import androidx.core.view.ViewCompat
import kotlin.math.roundToInt

/**
 * The document outline as iOS presents it: a toggle in the bottom bar reveals
 * the headings in place over the pages, and choosing one returns to the page.
 * ListView creates only visible rows, so a large bounded outline stays cheap.
 */
@SuppressLint("ViewConstructor")
internal class PdfOutlinePanel(
  context: Context,
  private val outline: List<PdfOutlineItem>,
  private var palette: ViewerPalette,
  private val onItemSelected: (PdfOutlineItem) -> Unit
) : ListView(context) {
  val toggle = ImageButton(context)
  private var expanded = false

  init {
    isClickable = true
    ViewCompat.setAccessibilityPaneTitle(this, "Document outline")
    adapter = Rows()
    setOnItemClickListener { _, _, index, _ ->
      setExpanded(false)
      onItemSelected(outline[index])
    }
    toggle.apply {
      setImageResource(R.drawable.nitro_file_viewer_outline)
      scaleType = ImageView.ScaleType.CENTER
      background = ViewerChromeStyle.unboundedPress()
      contentDescription = "Document outline, ${outline.size} items"
      setOnClickListener { setExpanded(!expanded) }
    }
    applyPalette(palette)
    setExpanded(false)
  }

  // INVISIBLE keeps the rows laid out: a React Native host schedules no layout
  // pass when a native child changes visibility later.
  fun setExpanded(value: Boolean) {
    expanded = value
    visibility = if (value) View.VISIBLE else View.INVISIBLE
    ViewCompat.setStateDescription(toggle, if (value) "Expanded" else "Collapsed")
  }

  fun applyPalette(next: ViewerPalette) {
    palette = next
    setBackgroundColor(next.header)
    divider = ColorDrawable(next.grid)
    dividerHeight = 1
    toggle.setColorFilter(next.link)
    for (index in 0 until childCount) {
      (getChildAt(index) as? TextView)?.setTextColor(next.text)
    }
    invalidate()
  }

  private inner class Rows : BaseAdapter() {
    override fun getCount(): Int = outline.size

    override fun getItem(position: Int): PdfOutlineItem = outline[position]

    override fun getItemId(position: Int): Long = position.toLong()

    override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
      val density = resources.displayMetrics.density
      val item = outline[position]
      val row = convertView as? TextView ?: TextView(context).apply {
        layoutParams = AbsListView.LayoutParams(
          ViewGroup.LayoutParams.MATCH_PARENT,
          ViewGroup.LayoutParams.WRAP_CONTENT
        )
        textSize = 17f
        gravity = Gravity.CENTER_VERTICAL
        minHeight = (48 * density).roundToInt()
      }
      row.text = item.title
      row.setTextColor(palette.text)
      row.setPaddingRelative(
        ((16 + 16 * item.depth.coerceIn(0, 8)) * density).roundToInt(),
        (10 * density).roundToInt(),
        (16 * density).roundToInt(),
        (10 * density).roundToInt()
      )
      row.contentDescription = "${item.title}, page ${item.pageIndex + 1}"
      return row
    }
  }
}
