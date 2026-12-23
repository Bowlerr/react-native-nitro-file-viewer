package com.margelo.nitro.nitrofileviewer

import android.annotation.SuppressLint
import android.content.res.ColorStateList
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.drawable.Drawable
import android.graphics.drawable.StateListDrawable
import android.os.Looper
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.style.AbsoluteSizeSpan
import android.util.LruCache
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.accessibility.AccessibilityEvent
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.ScrollView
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

// The initial slide confirmation can arrive after the first tile. Leave the
// renderer's pending, rendered or failed label intact on an unchanged slide.
internal fun libreOfficeNotesViewportLabel(
  wasVisible: Boolean,
  enabled: Boolean,
  slide: Int,
  slideChanged: Boolean = false
): String? = when {
  enabled -> "Speaker notes for slide $slide"
  wasVisible || slideChanged -> "Document viewport"
  else -> null
}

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
 * Office strip colours: the iOS system colours the same strips use
 * (systemBackground, secondarySystemBackground, separator, label,
 * secondaryLabel, tertiaryLabel, systemBlue), in light and dark.
 */
internal data class OfficeChromeColors(
  val background: Int,
  val strip: Int,
  val hairline: Int,
  val label: Int,
  val secondaryLabel: Int,
  val disabledLabel: Int,
  val accent: Int
) {
  companion object {
    private const val SELECTION_RADIUS_DP = 6f

    val LIGHT = OfficeChromeColors(
      background = 0xFFFFFFFF.toInt(),
      strip = 0xFFF2F2F7.toInt(),
      hairline = 0x4A3C3C43,
      label = 0xFF000000.toInt(),
      secondaryLabel = 0x993C3C43.toInt(),
      disabledLabel = 0x4D3C3C43,
      accent = 0xFF007AFF.toInt()
    )
    val DARK = OfficeChromeColors(
      background = 0xFF000000.toInt(),
      strip = 0xFF1C1C1E.toInt(),
      hairline = 0x99545458.toInt(),
      label = 0xFFFFFFFF.toInt(),
      secondaryLabel = 0x99EBEBF5.toInt(),
      disabledLabel = 0x4DEBEBF5,
      accent = 0xFF0A84FF.toInt()
    )

    /** Same theme source as the PDF bar: the palette NitroFileViewer resolved. */
    fun forPalette(palette: ViewerPalette): OfficeChromeColors =
      if (palette == ViewerPalette.DARK) DARK else LIGHT

    /** The shared rounded selection shape, filled with this theme's accent. */
    fun selection(density: Float, color: Int): Drawable =
      ViewerChromeStyle.rounded(color, SELECTION_RADIUS_DP * density)
  }
}

/** Provider sessions whose native chrome follows the viewer palette. */
internal interface NitroAppearanceAwareSession {
  fun applyPalette(palette: ViewerPalette)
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
  private val info: LibreOfficeDocumentInfo,
  parts: List<LibreOfficePartDescriptor>,
  maxCacheBytes: Long,
  onSlideSelected: (Int) -> Unit,
  onSpeakerNotesRequested: (Boolean) -> Unit,
  onRenderingError: (LibreOfficePaintFailureEvent) -> Unit
) : LinearLayout(context) {
  private val thumbnails: RecyclerView
  private val bottomStrip: LinearLayout
  private val stripSeparator: View
  private var colors = OfficeChromeColors.LIGHT
  private val thumbnailLayoutParams: LayoutParams
  private val adapter: LibreOfficeSlideThumbnailAdapter
  private val notesButton: NotesToggle
  private val notesPreviewLabel: TextView
  private val notesReader: TextView
  private val notesScroll: ScrollView
  private var resolvedSpeakerNotes: LibreOfficePresentationQuery? = null
  private var notesPending = false
  private var speakerNotesVisible = false
  private var presentationMode = false
  private var modeVerified = true

  init {
    orientation = VERTICAL
    setBackgroundColor(colors.background)
    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
    contentDescription = "Slide presentation"

    val density = resources.displayMetrics.density
    notesPreviewLabel = TextView(context).apply {
      text = context.getString(R.string.nitro_file_viewer_notes_preview)
      setTextColor(colors.secondaryLabel)
      setPadding((12 * density).roundToInt(), (8 * density).roundToInt(),
        (12 * density).roundToInt(), (8 * density).roundToInt())
      visibility = View.GONE
    }
    addView(notesPreviewLabel, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
    val viewport = FrameLayout(context).apply {
      addView(
        tiledView,
        FrameLayout.LayoutParams(
          FrameLayout.LayoutParams.MATCH_PARENT,
          FrameLayout.LayoutParams.MATCH_PARENT
        )
      )
    }
    notesButton = NotesToggle(context).apply {
      contentDescription = "Show speaker notes"
      setOnClickListener {
        isEnabled = false
        onSpeakerNotesRequested(!speakerNotesVisible)
      }
    }
    addView(viewport, LayoutParams(LayoutParams.MATCH_PARENT, 0, 1f))
    notesReader = TextView(context).apply {
      textSize = 16f
      setTextIsSelectable(false)
      autoLinkMask = 0
      setTextColor(colors.label)
      setPadding((12 * density).roundToInt(), (12 * density).roundToInt(),
        (12 * density).roundToInt(), (12 * density).roundToInt())
    }
    notesScroll = ScrollView(context).apply {
      addView(notesReader, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
      visibility = View.GONE
      setBackgroundColor(colors.strip)
      // Long notes scroll; keep the scrollbar showing so that is evident.
      isScrollbarFadingEnabled = false
    }
    addView(notesScroll, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))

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
      val inset = max(2, (4 * density).roundToInt())
      setPadding(inset, inset, inset, inset)
      clipToPadding = false
      addItemDecoration(StripGapDecoration(inset))
      contentDescription = "Slide thumbnails"
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
    }
    thumbnailLayoutParams = LayoutParams(
      LayoutParams.MATCH_PARENT,
      max(88, (104 * density).roundToInt())
    )
    // Chrome shares the thumbnail strip, never the zoomable slide. As on iOS it
    // is one continuous band: thumbnails, a hairline, then the Notes toggle as
    // a tile the height of a thumbnail.
    stripSeparator = View(context).apply { setBackgroundColor(colors.hairline) }
    bottomStrip = LinearLayout(context).apply {
      orientation = HORIZONTAL
      background = StripBandDrawable(
        colors.strip,
        colors.hairline,
        max(1f, density / 2)
      )
      addView(thumbnails, LayoutParams(0, LayoutParams.MATCH_PARENT, 1f))
      addView(
        stripSeparator,
        LayoutParams(max(1, (density / 2).roundToInt()), LayoutParams.MATCH_PARENT).apply {
          val inset = (12 * density).roundToInt()
          setMargins(0, inset, 0, inset)
        }
      )
      addView(
        notesButton,
        LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.MATCH_PARENT).apply {
          val inset = max(2, (4 * density).roundToInt())
          setMargins(inset, inset, inset, inset)
        }
      )
    }
    addView(bottomStrip, thumbnailLayoutParams)
    protectBottomChromeFromSystemBars()
  }

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    val contentWidth = max(0, MeasureSpec.getSize(widthMeasureSpec) - paddingLeft - paddingRight)
    val contentHeight = max(0, MeasureSpec.getSize(heightMeasureSpec) - paddingTop - paddingBottom)
    val boundedHeight = MeasureSpec.getMode(heightMeasureSpec) != MeasureSpec.UNSPECIFIED
    val density = resources.displayMetrics.density
    val desiredStripHeight = max(88, (104 * density).roundToInt())
    val readable = notesScroll.visibility != View.GONE
    val minimumPaperHeight = (24 * density).roundToInt()
    val compactReader = readable && boundedHeight && contentHeight < desiredStripHeight + notesReader.lineHeight + (24 * density).roundToInt() + minimumPaperHeight
    val verticalInset = ((if (compactReader) 4 else 12) * density).roundToInt()
    if (notesReader.paddingTop != verticalInset || notesReader.paddingBottom != verticalInset) {
      notesReader.setPadding(notesReader.paddingLeft, verticalInset, notesReader.paddingRight, verticalInset)
    }
    val minimumReaderHeight = notesReader.lineHeight + notesReader.compoundPaddingTop + notesReader.compoundPaddingBottom
    val requestedStripHeight = if (readable) min(desiredStripHeight,
      max((48 * density).roundToInt(), contentHeight - minimumReaderHeight - minimumPaperHeight)) else desiredStripHeight
    thumbnailLayoutParams.height = if (boundedHeight) min(requestedStripHeight, contentHeight) else desiredStripHeight
    // A short strip has room for the icon only.
    notesButton.setLabelVisible(thumbnailLayoutParams.height >= (64 * density).roundToInt())
    val stripHeight = if (bottomStrip.parent === this) thumbnailLayoutParams.height else 0
    var readerHeight = 0
    if (readable) {
      notesReader.measure(MeasureSpec.makeMeasureSpec(contentWidth, MeasureSpec.EXACTLY),
        MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED))
      val measuredReaderHeight = notesReader.measuredHeight
      val visibleLineHeight = min(measuredReaderHeight, minimumReaderHeight)
      val availableHeight = max(0, contentHeight - stripHeight)
      val aspectRatio = tiledView.widthFitPaperAspectRatio ?: (info.heightTwips.toDouble() / info.widthTwips)
      val paperHeight = contentWidth * aspectRatio
      val roomAfterPaper = max(0.0, availableHeight - paperHeight)
      // Status/short notes take only their measured lines and insets. Preserve
      // full width-fit paper when feasible; otherwise keep both panes usable.
      val readerCap = if (roomAfterPaper >= visibleLineHeight) roomAfterPaper
        else if (availableHeight >= visibleLineHeight + minimumPaperHeight) visibleLineHeight.toDouble()
        else min(availableHeight * 0.4, visibleLineHeight.toDouble())
      readerHeight = if (boundedHeight) min(measuredReaderHeight, readerCap.toInt()) else measuredReaderHeight
    }
    (notesScroll.layoutParams as LayoutParams).height = readerHeight
    super.onMeasure(widthMeasureSpec, heightMeasureSpec)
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

  fun applyColors(next: OfficeChromeColors) {
    if (next == colors) return
    colors = next
    if (!presentationMode) setBackgroundColor(next.background)
    notesPreviewLabel.setTextColor(next.secondaryLabel)
    notesReader.setTextColor(next.label)
    notesScroll.setBackgroundColor(next.strip)
    bottomStrip.background = StripBandDrawable(
      next.strip, next.hairline, max(1f, resources.displayMetrics.density / 2)
    )
    stripSeparator.setBackgroundColor(next.hairline)
    notesButton.applyColors(next)
    adapter.colors = next
    // No host layout pass: restyle the attached thumbnail holders directly,
    // as updateThumbnailAttachment does.
    adapter.refreshVisibleState(thumbnails)
    thumbnails.post { adapter.refreshVisibleState(thumbnails) }
    invalidate()
  }

  fun setSpeakerNotesVisible(enabled: Boolean, slideChanged: Boolean = false) {
    modeVerified = true
    val label = libreOfficeNotesViewportLabel(
      speakerNotesVisible, enabled, adapter.selectedPartNumber(), slideChanged
    )
    speakerNotesVisible = enabled
    notesButton.isEnabled = true
    notesButton.contentDescription = if (enabled) {
      "Show current slide"
    } else {
      "Show speaker notes"
    }
    notesButton.isSelected = enabled
    if (label != null) tiledView.contentDescription = label
    ViewCompat.setStateDescription(
      tiledView,
      libreOfficePresentationAccessibilityState(presentationMode, enabled)
    )
    notesPreviewLabel.visibility = if (enabled && !presentationMode && resolvedSpeakerNotes == null && !notesPending) View.VISIBLE else View.GONE
    notesScroll.visibility = if (enabled && !presentationMode && (resolvedSpeakerNotes != null || notesPending)) View.VISIBLE else View.GONE
    adapter.setRenderingSuspended(enabled && resolvedSpeakerNotes == null)
    updateThumbnailAttachment()
  }

  fun beginSpeakerNotesRequest() {
    modeVerified = false
    notesButton.isEnabled = false
    adapter.setRenderingSuspended(true)
    setResolvedSpeakerNotes(null, pending = true)
  }

  fun setResolvedSpeakerNotes(result: LibreOfficePresentationQuery?, pending: Boolean = false) {
    resolvedSpeakerNotes = result
    notesPending = pending
    notesReader.text = when (result?.status) {
      LibreOfficePresentationStatus.EMPTY -> resources.getString(R.string.nitro_file_viewer_notes_empty)
      LibreOfficePresentationStatus.AUTHORED -> spacedParagraphs(result.text)
      else -> if (pending) resources.getString(R.string.nitro_file_viewer_notes_loading) else ""
    }
    ViewCompat.setAccessibilityPaneTitle(notesScroll, "Speaker notes for slide ${adapter.selectedPartNumber()}")
    notesScroll.scrollTo(0, 0)
    notesScroll.visibility = if (speakerNotesVisible && !presentationMode && (result != null || pending)) View.VISIBLE else View.GONE
    notesPreviewLabel.visibility = if (speakerNotesVisible && !presentationMode && result == null && !pending) View.VISIBLE else View.GONE
    if (result != null) tiledView.contentDescription = "Slide ${adapter.selectedPartNumber()}"
    if (modeVerified && !pending) adapter.setRenderingSuspended(presentationMode || (speakerNotesVisible && result == null))
    requestLayout()
  }

  fun finishSpeakerNotesRequest(resumePreviews: Boolean = true) {
    notesButton.isEnabled = true
    if (resumePreviews && modeVerified) adapter.setRenderingSuspended((speakerNotesVisible && resolvedSpeakerNotes == null) || presentationMode)
  }

  fun setPresentationMode(enabled: Boolean) {
    if (Looper.myLooper() != Looper.getMainLooper()) {
      post { setPresentationMode(enabled) }
      return
    }
    presentationMode = enabled
    contentDescription = if (enabled) "Presentation mode" else "Slide presentation"
    notesButton.visibility = if (enabled) View.GONE else View.VISIBLE
    notesPreviewLabel.visibility = if (!enabled && speakerNotesVisible && resolvedSpeakerNotes == null) View.VISIBLE else View.GONE
    notesScroll.visibility = if (!enabled && speakerNotesVisible && resolvedSpeakerNotes != null) View.VISIBLE else View.GONE
    adapter.setRenderingSuspended(enabled || (speakerNotesVisible && resolvedSpeakerNotes == null) || !modeVerified)
    updateThumbnailAttachment()
    setBackgroundColor(if (enabled) Color.BLACK else colors.background)
    tiledView.setPresentationMode(enabled)
    ViewCompat.setStateDescription(
      tiledView,
      libreOfficePresentationAccessibilityState(enabled, speakerNotesVisible)
    )
    thumbnails.requestLayout()
    requestLayout()
  }

  private fun updateThumbnailAttachment() {
    val shouldShow = !presentationMode
    if (shouldShow && bottomStrip.parent == null) {
      addView(bottomStrip, thumbnailLayoutParams)
      adapter.refreshVisibleState(thumbnails)
      thumbnails.post { adapter.refreshVisibleState(thumbnails) }
    } else if (!shouldShow && bottomStrip.parent === this) {
      removeView(bottomStrip)
    }
  }

  fun purgeThumbnails() = adapter.purge()

  fun close() {
    thumbnails.adapter = null
    resolvedSpeakerNotes = null
    notesReader.text = ""
    adapter.close()
  }
}

/**
 * Keeps authored paragraphs apart with a short blank line; a long note is
 * easier to follow while presenting than one unbroken block.
 */
private fun spacedParagraphs(text: String): CharSequence {
  if (!text.contains('\n')) return text
  val spaced = SpannableStringBuilder()
  text.split('\n').forEachIndexed { index, paragraph ->
    if (index > 0) {
      spaced.append('\n')
      val gap = spaced.length
      spaced.append('\n')
      spaced.setSpan(AbsoluteSizeSpan(6, true), gap, gap + 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
    }
    spaced.append(paragraph)
  }
  return spaced
}

/**
 * The speaker-notes toggle. It keeps one label and shows its state the way a
 * thumbnail shows selection: filled when the notes are showing, plain when not.
 */
@SuppressLint("ViewConstructor")
private class NotesToggle(context: android.content.Context) : LinearLayout(context) {
  private val label: TextView
  private val icon: ImageView

  init {
    val density = resources.displayMetrics.density
    orientation = VERTICAL
    gravity = Gravity.CENTER
    isClickable = true
    isFocusable = true
    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
    minimumWidth = (64 * density).roundToInt()
    setPadding((6 * density).roundToInt(), 0, (6 * density).roundToInt(), 0)
    icon = ImageView(context).apply {
      setImageResource(R.drawable.nitro_file_viewer_notes)
      isDuplicateParentStateEnabled = true
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    }
    addView(icon, LayoutParams((24 * density).roundToInt(), (24 * density).roundToInt()))
    label = TextView(context).apply {
      text = context.getString(R.string.nitro_file_viewer_notes)
      textSize = 12f
      maxLines = 1
      isDuplicateParentStateEnabled = true
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    }
    addView(
      label,
      LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply {
        topMargin = (4 * density).roundToInt()
      }
    )
    applyColors(OfficeChromeColors.LIGHT)
  }

  /** iOS: plain button tinted systemBlue; filled (white on systemBlue) when selected. */
  fun applyColors(colors: OfficeChromeColors) {
    val density = resources.displayMetrics.density
    val content = ColorStateList(
      arrayOf(
        intArrayOf(-android.R.attr.state_enabled),
        intArrayOf(android.R.attr.state_selected),
        intArrayOf()
      ),
      intArrayOf(colors.disabledLabel, Color.WHITE, colors.accent)
    )
    icon.imageTintList = content
    label.setTextColor(content)
    background = StateListDrawable().apply {
      addState(
        intArrayOf(android.R.attr.state_selected),
        OfficeChromeColors.selection(density, colors.accent)
      )
      addState(intArrayOf(), ViewerChromeStyle.unboundedPress())
    }
    refreshDrawableState()
    invalidate()
  }

  fun setLabelVisible(visible: Boolean) {
    val wanted = if (visible) View.VISIBLE else View.GONE
    if (label.visibility != wanted) label.visibility = wanted
  }

  override fun getAccessibilityClassName(): CharSequence = Button::class.java.name
}

private class LibreOfficeSlideThumbnailAdapter(
  private val document: LibreOfficeDocumentBackend,
  private val info: LibreOfficeDocumentInfo,
  initialParts: List<LibreOfficePartDescriptor>,
  maxCacheBytes: Int,
  private val onRenderingError: (LibreOfficePaintFailureEvent) -> Unit,
  private val onSlideSelected: (Int) -> Unit
) : RecyclerView.Adapter<LibreOfficeSlideThumbnailAdapter.ThumbnailHolder>() {
  private val closed = AtomicBoolean(false)
  private val generation = AtomicInteger(0)
  private val renderingSuspended = AtomicBoolean(false)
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
  var colors = OfficeChromeColors.LIGHT

  init {
    setHasStableIds(true)
  }

  override fun getItemCount(): Int = parts.size

  override fun getItemId(position: Int): Long = parts[position].enginePart.toLong()

  // This bitmap thumbnail subclasses ImageView only to expose button semantics.
  @SuppressLint("AppCompatCustomView")
  override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): ThumbnailHolder {
    val density = parent.resources.displayMetrics.density
    val image = object : ImageView(parent.context) {
      override fun getAccessibilityClassName(): CharSequence = Button::class.java.name
    }.apply {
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
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
    }
    val number = TextView(parent.context).apply {
      gravity = Gravity.CENTER
      textSize = 22f
      setTextColor(colors.secondaryLabel)
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    }
    val frame = FrameLayout(parent.context).apply {
      layoutParams = image.layoutParams
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
      addView(image, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
      addView(number, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    }
    return ThumbnailHolder(frame, image, number)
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
      holder.number.text = ""
      return
    }
    holder.image.setImageDrawable(null)
    holder.number.text = "${part + 1}"
    requestThumbnail(holder, part)
  }

  override fun onViewRecycled(holder: ThumbnailHolder) {
    holder.boundPart = -1
    holder.image.alpha = 1f
    holder.image.setOnClickListener(null)
    holder.image.isClickable = false
    holder.image.isSelected = false
    holder.image.contentDescription = null
    holder.number.text = ""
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
    }
    holder.number.setTextColor(colors.secondaryLabel)
    holder.itemView.background = if (selected) {
      OfficeChromeColors.selection(holder.itemView.resources.displayMetrics.density, colors.accent)
    } else {
      null
    }
  }

  fun purge() {
    generation.incrementAndGet()
    pending.clear()
    cache.evictAll()
    notifyItemRangeChanged(0, itemCount)
  }

  fun setRenderingSuspended(suspended: Boolean) {
    if (renderingSuspended.getAndSet(suspended) == suspended) return
    generation.incrementAndGet()
    pending.clear()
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
    if (renderingSuspended.get()) return
    if (!pending.add(part)) return
    val expectedGeneration = generation.get()
    val density = holder.image.resources.displayMetrics.density
    val requestedWidth = max(1, (120 * density).roundToInt())
    executor.execute {
      try {
        if (closed.get() || renderingSuspended.get() || expectedGeneration != generation.get()) return@execute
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
        if (closed.get() || renderingSuspended.get() || expectedGeneration != generation.get()) {
          bitmap.recycle()
          return@execute
        }
        cache.put(part, bitmap)
        holder.image.post {
          if (!closed.get() && holder.boundPart == part &&
            expectedGeneration == generation.get()) {
            holder.image.setImageBitmap(bitmap)
            holder.number.text = ""
          }
        }
      } catch (error: Throwable) {
        onRenderingError(LibreOfficePaintFailureEvent(
          LibreOfficePaintFailure.from(error), required = false,
          isCurrentRequest = { !closed.get() && expectedGeneration == generation.get() }
        ))
      } finally {
        if (expectedGeneration == generation.get()) pending.remove(part)
      }
    }
  }

  internal class ThumbnailHolder(frame: FrameLayout, val image: ImageView, val number: TextView) :
    RecyclerView.ViewHolder(frame) {
    var boundPart = -1
  }
}
