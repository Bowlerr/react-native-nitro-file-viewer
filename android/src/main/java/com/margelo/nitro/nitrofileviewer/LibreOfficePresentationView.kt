package com.margelo.nitro.nitrofileviewer

import android.annotation.SuppressLint
import android.graphics.Bitmap
import android.graphics.Color
import android.os.Looper
import android.util.LruCache
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.accessibility.AccessibilityEvent
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import androidx.recyclerview.widget.DiffUtil
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import androidx.core.view.ViewCompat
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

internal data class LibreOfficeThumbnailSize(val width: Int, val height: Int)

internal fun libreOfficeThumbnailCacheBytes(maxCacheBytes: Long): Long =
  min(max(1L, maxCacheBytes / 8), 8L * 1024 * 1024)

internal fun libreOfficeThumbnailSize(
  requestedWidth: Int,
  widthTwips: Long,
  heightTwips: Long,
  cacheBytes: Int
): LibreOfficeThumbnailSize {
  val maximumPixels = max(1, cacheBytes / 4)
  val maximumEdge = min(1024, max(1, sqrt(maximumPixels.toDouble()).roundToInt()))
  var pixelWidth = min(max(1, requestedWidth), maximumEdge)
  var pixelHeight = min(
    maximumEdge,
    max(1, (pixelWidth * heightTwips.toDouble() / max(1L, widthTwips)).roundToInt())
  )
  if (pixelWidth.toLong() * pixelHeight > maximumPixels) {
    val ratio = sqrt(maximumPixels.toDouble() / (pixelWidth.toDouble() * pixelHeight))
    pixelWidth = max(1, (pixelWidth * ratio).roundToInt())
    pixelHeight = max(1, (pixelHeight * ratio).roundToInt())
  }
  return LibreOfficeThumbnailSize(pixelWidth, pixelHeight)
}

/**
 * Native presentation chrome around the tiled viewport. RecyclerView creates
 * only visible slide cells, while one low-priority worker and a byte-bounded
 * cache keep thumbnail rendering away from the UI thread.
 */
@SuppressLint("ViewConstructor")
internal class LibreOfficePresentationView(
  context: android.content.Context,
  val tiledView: LibreOfficeTiledView,
  document: LibreOfficeDocumentBackend,
  info: LibreOfficeDocumentInfo,
  parts: List<LibreOfficePartDescriptor>,
  maxCacheBytes: Long,
  onSlideSelected: (Int) -> Unit,
  onSpeakerNotesRequested: (Boolean) -> Unit,
  onRenderingError: (Throwable) -> Unit
) : LinearLayout(context) {
  private val thumbnails: RecyclerView
  private val thumbnailLayoutParams: LayoutParams
  private val adapter: LibreOfficeSlideThumbnailAdapter
  private val notesButton: Button
  private var speakerNotesVisible = false
  private var presentationMode = false

  init {
    orientation = VERTICAL
    setBackgroundColor(Color.WHITE)
    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
    contentDescription = "Slide thumbnails"

    val density = resources.displayMetrics.density
    val viewport = FrameLayout(context).apply {
      addView(
        tiledView,
        FrameLayout.LayoutParams(
          FrameLayout.LayoutParams.MATCH_PARENT,
          FrameLayout.LayoutParams.MATCH_PARENT
        )
      )
    }
    notesButton = Button(context).apply {
      text = context.getString(R.string.nitro_file_viewer_notes)
      contentDescription = "Show speaker notes"
      isAllCaps = false
      setOnClickListener {
        isEnabled = false
        onSpeakerNotesRequested(!speakerNotesVisible)
      }
    }
    viewport.addView(
      notesButton,
      FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.WRAP_CONTENT,
        FrameLayout.LayoutParams.WRAP_CONTENT,
        Gravity.TOP or Gravity.END
      ).apply {
        val margin = max(8, (12 * density).roundToInt())
        setMargins(margin, margin, margin, margin)
      }
    )
    addView(viewport, LayoutParams(LayoutParams.MATCH_PARENT, 0, 1f))

    adapter = LibreOfficeSlideThumbnailAdapter(
      document = document,
      info = info,
      initialParts = parts,
      maxCacheBytes = max(1L, maxCacheBytes).coerceAtMost(Int.MAX_VALUE.toLong()).toInt(),
      onRenderingError = onRenderingError,
      onSlideSelected = onSlideSelected
    )
    thumbnails = RecyclerView(context).apply {
      layoutManager = LinearLayoutManager(context, RecyclerView.HORIZONTAL, false)
      itemAnimator = null
      adapter = this@LibreOfficePresentationView.adapter
      setBackgroundColor(0xFFF3F4F6.toInt())
      contentDescription = "Slide thumbnails"
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
    }
    thumbnailLayoutParams = LayoutParams(
      LayoutParams.MATCH_PARENT,
      max(88, (104 * density).roundToInt())
    )
    addView(thumbnails, thumbnailLayoutParams)
    protectBottomChromeFromSystemBars()
  }

  fun setSelectedPart(part: Int) {
    adapter.setSelectedPart(part)
    adapter.refreshVisibleState(thumbnails)
    thumbnails.post { adapter.refreshVisibleState(thumbnails) }
    if (speakerNotesVisible) {
      tiledView.contentDescription = "Speaker notes for slide ${part + 1}"
    }
    adapter.positionOfPart(part)?.let { position ->
      (thumbnails.layoutManager as? LinearLayoutManager)?.scrollToPositionWithOffset(position, 0)
    }
  }

  fun setParts(parts: List<LibreOfficePartDescriptor>) = adapter.setParts(parts)

  fun setSpeakerNotesVisible(enabled: Boolean) {
    speakerNotesVisible = enabled
    notesButton.isEnabled = true
    notesButton.text = resources.getString(
      if (enabled) R.string.nitro_file_viewer_slide else R.string.nitro_file_viewer_notes
    )
    notesButton.contentDescription = if (enabled) {
      "Show current slide"
    } else {
      "Show speaker notes"
    }
    notesButton.isSelected = enabled
    tiledView.contentDescription = if (enabled) {
      "Speaker notes for slide ${adapter.selectedPartNumber()}"
    } else {
      "Document viewport"
    }
    ViewCompat.setStateDescription(
      tiledView,
      libreOfficePresentationAccessibilityState(presentationMode, enabled)
    )
    adapter.purge()
    updateThumbnailAttachment()
  }

  fun finishSpeakerNotesRequest() {
    notesButton.isEnabled = true
  }

  fun setPresentationMode(enabled: Boolean) {
    if (Looper.myLooper() != Looper.getMainLooper()) {
      post { setPresentationMode(enabled) }
      return
    }
    presentationMode = enabled
    contentDescription = if (enabled) "Presentation mode" else "Slide thumbnails"
    notesButton.visibility = if (enabled) View.GONE else View.VISIBLE
    updateThumbnailAttachment()
    setBackgroundColor(if (enabled) Color.BLACK else Color.WHITE)
    tiledView.setPresentationMode(enabled)
    ViewCompat.setStateDescription(
      tiledView,
      libreOfficePresentationAccessibilityState(enabled, speakerNotesVisible)
    )
    thumbnails.requestLayout()
    requestLayout()
  }

  private fun updateThumbnailAttachment() {
    val shouldShow = !presentationMode && !speakerNotesVisible
    if (shouldShow && thumbnails.parent == null) {
      addView(thumbnails, thumbnailLayoutParams)
      adapter.refreshVisibleState(thumbnails)
      thumbnails.post { adapter.refreshVisibleState(thumbnails) }
    } else if (!shouldShow && thumbnails.parent === this) {
      removeView(thumbnails)
    }
  }

  fun purgeThumbnails() = adapter.purge()

  fun close() {
    thumbnails.adapter = null
    adapter.close()
  }
}

private class LibreOfficeSlideThumbnailAdapter(
  private val document: LibreOfficeDocumentBackend,
  private val info: LibreOfficeDocumentInfo,
  initialParts: List<LibreOfficePartDescriptor>,
  maxCacheBytes: Int,
  private val onRenderingError: (Throwable) -> Unit,
  private val onSlideSelected: (Int) -> Unit
) : RecyclerView.Adapter<LibreOfficeSlideThumbnailAdapter.ThumbnailHolder>() {
  private val closed = AtomicBoolean(false)
  private val generation = AtomicInteger(0)
  private val pending = ConcurrentHashMap.newKeySet<Int>()
  private val executor = Executors.newSingleThreadExecutor { runnable ->
    Thread(runnable, "NitroFileViewer-LOK-Thumbnails").apply {
      priority = Thread.NORM_PRIORITY - 1
    }
  }
  private val cache = object : LruCache<Int, Bitmap>(max(1, maxCacheBytes)) {
    override fun sizeOf(key: Int, value: Bitmap): Int = value.allocationByteCount
  }
  private var parts = initialParts
  private var selectedPart = info.currentPart

  init {
    setHasStableIds(true)
  }

  override fun getItemCount(): Int = parts.size

  override fun getItemId(position: Int): Long = parts[position].enginePart.toLong()

  override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): ThumbnailHolder {
    val density = parent.resources.displayMetrics.density
    val image = ImageView(parent.context).apply {
      layoutParams = RecyclerView.LayoutParams(
        max(96, (132 * density).roundToInt()),
        ViewGroup.LayoutParams.MATCH_PARENT
      )
      adjustViewBounds = true
      scaleType = ImageView.ScaleType.FIT_CENTER
      setPadding(
        max(4, (6 * density).roundToInt()),
        max(4, (6 * density).roundToInt()),
        max(4, (6 * density).roundToInt()),
        max(4, (6 * density).roundToInt())
      )
      isFocusable = true
    }
    return ThumbnailHolder(image)
  }

  override fun onBindViewHolder(holder: ThumbnailHolder, position: Int) {
    if (closed.get()) return
    val descriptor = parts[position]
    val part = descriptor.enginePart
    holder.boundPart = part
    applyVisibleState(holder, descriptor)
    holder.image.setOnClickListener {
      val selectedPosition = holder.bindingAdapterPosition
      if (!closed.get() && selectedPosition != RecyclerView.NO_POSITION) {
        onSlideSelected(parts[selectedPosition].enginePart)
      }
    }

    cache.get(part)?.let { bitmap ->
      holder.image.setImageBitmap(bitmap)
      return
    }
    holder.image.setImageDrawable(null)
    requestThumbnail(holder, part)
  }

  override fun onViewRecycled(holder: ThumbnailHolder) {
    holder.boundPart = -1
    holder.image.alpha = 1f
    holder.image.setOnClickListener(null)
    holder.image.setImageDrawable(null)
    super.onViewRecycled(holder)
  }

  fun setSelectedPart(part: Int) {
    if (part == selectedPart) return
    val previousPosition = positionOfPart(selectedPart)
    selectedPart = part
    previousPosition?.let(::notifyItemChanged)
    positionOfPart(part)?.let(::notifyItemChanged)
  }

  fun refreshVisibleState(recyclerView: RecyclerView) {
    for (childIndex in 0 until recyclerView.childCount) {
      val holder = recyclerView.getChildViewHolder(recyclerView.getChildAt(childIndex))
        as? ThumbnailHolder ?: continue
      val descriptor = parts.firstOrNull { it.enginePart == holder.boundPart }
        ?: continue
      applyVisibleState(holder, descriptor)
    }
    recyclerView.sendAccessibilityEvent(AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED)
    recyclerView.invalidate()
  }

  fun setParts(nextParts: List<LibreOfficePartDescriptor>) {
    if (parts == nextParts) return
    val previousParts = parts
    val diff = DiffUtil.calculateDiff(object : DiffUtil.Callback() {
      override fun getOldListSize(): Int = previousParts.size
      override fun getNewListSize(): Int = nextParts.size
      override fun areItemsTheSame(oldItemPosition: Int, newItemPosition: Int): Boolean =
        previousParts[oldItemPosition].enginePart == nextParts[newItemPosition].enginePart

      override fun areContentsTheSame(oldItemPosition: Int, newItemPosition: Int): Boolean =
        previousParts[oldItemPosition] == nextParts[newItemPosition]
    }, false)
    parts = nextParts
    diff.dispatchUpdatesTo(this)
  }

  fun positionOfPart(part: Int): Int? =
    parts.indexOfFirst { it.enginePart == part }.takeIf { it >= 0 }

  fun selectedPartNumber(): Int = selectedPart + 1

  private fun applyVisibleState(
    holder: ThumbnailHolder,
    descriptor: LibreOfficePartDescriptor
  ) {
    val part = descriptor.enginePart
    val selected = part == selectedPart
    holder.image.isSelected = selected
    holder.image.alpha = if (descriptor.visible) 1f else 0.55f
    holder.image.contentDescription = buildString {
      append("Slide ${part + 1} of ${info.partCount}")
      if (!descriptor.visible) append(", hidden")
      if (selected) append(", selected")
    }
    holder.image.setBackgroundColor(
      if (selected) 0xFF2563EB.toInt() else Color.TRANSPARENT
    )
  }

  fun purge() {
    generation.incrementAndGet()
    pending.clear()
    cache.evictAll()
    notifyItemRangeChanged(0, itemCount)
  }

  fun close() {
    if (!closed.compareAndSet(false, true)) return
    generation.incrementAndGet()
    pending.clear()
    executor.shutdownNow()
    cache.evictAll()
  }

  private fun requestThumbnail(holder: ThumbnailHolder, part: Int) {
    if (!pending.add(part)) return
    val expectedGeneration = generation.get()
    val density = holder.image.resources.displayMetrics.density
    val requestedWidth = max(1, (120 * density).roundToInt())
    executor.execute {
      try {
        if (closed.get() || expectedGeneration != generation.get()) return@execute
        val size = libreOfficeThumbnailSize(
          requestedWidth,
          info.widthTwips,
          info.heightTwips,
          cache.maxSize()
        )
        val widthTwips = info.widthTwips.coerceIn(1, Int.MAX_VALUE.toLong()).toInt()
        val heightTwips = info.heightTwips.coerceIn(1, Int.MAX_VALUE.toLong()).toInt()
        val bitmap = document.renderTile(
          part,
          size.width,
          size.height,
          0,
          0,
          widthTwips,
          heightTwips
        )
        if (closed.get() || expectedGeneration != generation.get()) {
          bitmap.recycle()
          return@execute
        }
        cache.put(part, bitmap)
        holder.image.post {
          if (!closed.get() && holder.boundPart == part &&
            expectedGeneration == generation.get()) {
            holder.image.setImageBitmap(bitmap)
          }
        }
      } catch (error: Throwable) {
        if (!closed.get() && expectedGeneration == generation.get()) onRenderingError(error)
      } finally {
        pending.remove(part)
      }
    }
  }

  internal class ThumbnailHolder(val image: ImageView) : RecyclerView.ViewHolder(image) {
    var boundPart = -1
  }
}
