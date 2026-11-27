package com.margelo.nitro.nitrofileviewer

import android.graphics.Bitmap
import android.util.LruCache
import android.view.ViewGroup
import android.widget.ImageView
import androidx.recyclerview.widget.RecyclerView
import java.util.concurrent.Executor
import java.util.concurrent.atomic.AtomicInteger

/**
 * A byte-bounded, lazy PDF thumbnail adapter. It shares the backend with the
 * full-page adapter, which serializes renderer or isolated-service access.
 */
internal class PdfThumbnailAdapter(
  private val backend: PdfDocumentBackend,
  private val executor: Executor,
  maxCacheBytes: Int,
  private val onBackendFailure: (Throwable) -> Unit,
  private val onPageSelected: (Int) -> Unit
) : RecyclerView.Adapter<PdfThumbnailAdapter.ThumbnailHolder>() {
  @Volatile private var closed = false
  private var selectedPage = 0
  private val renderGeneration = AtomicInteger(0)
  private val cache = object : LruCache<Int, Bitmap>(maxOf(1, maxCacheBytes / 1024)) {
    override fun sizeOf(key: Int, value: Bitmap): Int = value.byteCount / 1024
  }

  init {
    setHasStableIds(true)
  }

  override fun getItemCount(): Int = backend.pageCount

  override fun getItemId(position: Int): Long = position.toLong()

  override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): ThumbnailHolder {
    val density = parent.resources.displayMetrics.density
    val image = ImageView(parent.context).apply {
      layoutParams = RecyclerView.LayoutParams(
        (56 * density).toInt(),
        ViewGroup.LayoutParams.MATCH_PARENT
      )
      adjustViewBounds = true
      scaleType = ImageView.ScaleType.FIT_CENTER
      setPadding((4 * density).toInt(), (4 * density).toInt(), (4 * density).toInt(), (4 * density).toInt())
      isFocusable = true
    }
    return ThumbnailHolder(image)
  }

  override fun onBindViewHolder(holder: ThumbnailHolder, position: Int) {
    if (closed) return
    holder.boundPage = position
    applySelection(holder)
    holder.image.setOnClickListener {
      if (!closed && holder.bindingAdapterPosition != RecyclerView.NO_POSITION) {
        onPageSelected(holder.bindingAdapterPosition)
      }
    }

    cache.get(position)?.let {
      holder.image.setImageBitmap(it)
      return
    }
    holder.image.setImageDrawable(null)
    val targetWidth = maxOf((52 * holder.image.resources.displayMetrics.density).toInt(), 1)
    val taskGeneration = renderGeneration.get()
    executor.execute {
      if (closed || taskGeneration != renderGeneration.get()) return@execute
      val bitmap = try {
        backend.renderThumbnail(position, targetWidth)
      } catch (error: Throwable) {
        onBackendFailure(error)
        return@execute
      }
      if (closed || taskGeneration != renderGeneration.get()) return@execute
      cache.put(position, bitmap)
      holder.image.post {
        if (!closed &&
          taskGeneration == renderGeneration.get() &&
          holder.boundPage == position
        ) {
          holder.image.setImageBitmap(bitmap)
        }
      }
    }
  }

  override fun onViewRecycled(holder: ThumbnailHolder) {
    holder.boundPage = -1
    holder.image.setOnClickListener(null)
    holder.image.setImageDrawable(null)
    super.onViewRecycled(holder)
  }

  fun setSelectedPage(page: Int) {
    val bounded = page.coerceIn(0, maxOf(0, itemCount - 1))
    if (bounded == selectedPage) return
    val previous = selectedPage
    selectedPage = bounded
    notifyItemChanged(previous)
    notifyItemChanged(selectedPage)
  }

  /**
   * Restyles the attached thumbnails directly. A React Native host does not
   * run the layout pass that notifyItemChanged relies on.
   */
  fun refreshVisibleState(recyclerView: RecyclerView) {
    for (childIndex in 0 until recyclerView.childCount) {
      val holder = recyclerView.getChildViewHolder(recyclerView.getChildAt(childIndex))
        as? ThumbnailHolder ?: continue
      if (holder.boundPage >= 0) applySelection(holder)
    }
    recyclerView.invalidate()
  }

  private fun applySelection(holder: ThumbnailHolder) {
    val selected = holder.boundPage == selectedPage
    holder.image.isSelected = selected
    holder.image.contentDescription = buildString {
      append("Page ${holder.boundPage + 1} of ${backend.pageCount}")
      if (selected) append(", selected")
    }
    holder.image.background = if (selected) {
      ViewerChromeStyle.selection(holder.image.resources.displayMetrics.density)
    } else {
      null
    }
  }

  fun clear() {
    renderGeneration.incrementAndGet()
    cache.evictAll()
  }

  fun close() {
    closed = true
    renderGeneration.incrementAndGet()
    cache.evictAll()
  }

  internal class ThumbnailHolder(val image: ImageView) : RecyclerView.ViewHolder(image) {
    var boundPage: Int = -1
  }
}
