package com.margelo.nitro.nitrofileviewer

import android.annotation.SuppressLint
import android.content.Context
import android.text.SpannableString
import android.text.Spanned
import android.text.style.BackgroundColorSpan
import android.util.LruCache
import android.view.ViewGroup
import android.widget.TextView
import android.util.TypedValue
import androidx.core.view.doOnNextLayout
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executor
import java.util.concurrent.atomic.AtomicInteger

/** Virtualized native text view backed by [PagedTextDocument]. */
@SuppressLint("ViewConstructor")
internal class PagedTextView(
  context: Context,
  document: PagedTextDocument,
  pageLoader: Executor,
  maxCacheBytes: Int,
  allowCopy: Boolean,
  wrapText: Boolean,
  textScale: Double,
  initialPalette: ViewerPalette
) : RecyclerView(context) {
  private var zoom = 1.0
  private var zoomRevision = 0
  val zoomState: NitroRendererZoomState get() = NitroRendererZoomState(zoom, 0.5, 4.0)
  private val pageAdapter = PageAdapter(
    document,
    pageLoader,
    maxCacheBytes,
    allowCopy,
    wrapText,
    textScale,
    initialPalette
  )

  init {
    layoutManager = LinearLayoutManager(context)
    adapter = pageAdapter
    itemAnimator = null
    setBackgroundColor(initialPalette.background)
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
    contentDescription = "Read-only text document"
  }

  fun setSearchResults(hits: List<PagedTextSearchHit>, currentIndex: Int) {
    pageAdapter.setSearchResults(hits, currentIndex)
    hits.getOrNull(currentIndex)?.let { hit -> scrollToPosition(hit.page) }
  }

  fun setZoom(requested: Double) {
    val next = requested.coerceIn(0.5, 4.0)
    if (next == zoom) return
    val manager = layoutManager as LinearLayoutManager
    val position = manager.findFirstVisibleItemPosition()
    val old = (findViewHolderForAdapterPosition(position) as? PageHolder)?.content
    val character = old?.let { text -> text.layout?.let { layout ->
      layout.getLineStart(layout.getLineForVertical((-text.top - text.paddingTop).coerceAtLeast(0)))
    } }
    val offset = manager.findViewByPosition(position)?.top ?: 0
    zoom = next
    val revision = ++zoomRevision
    pageAdapter.setZoom(next)
    doOnNextLayout {
      if (zoomRevision != revision || adapter !== pageAdapter || position < 0) return@doOnNextLayout
      val text = (findViewHolderForAdapterPosition(position) as? PageHolder)?.content
      if (text != null && character != null) {
        val layout = text.layout
        val row = layout.getLineForOffset(character.coerceAtMost(text.length()))
        manager.scrollToPositionWithOffset(position, -text.paddingTop - layout.getLineTop(row))
      } else manager.scrollToPositionWithOffset(position, offset)
    }
  }

  fun setPalette(value: ViewerPalette) {
    setBackgroundColor(value.background)
    pageAdapter.setPalette(value)
  }

  fun purgeCaches() {
    pageAdapter.purgeCaches()
  }

  fun close() {
    zoomRevision++
    pageAdapter.close()
    adapter = null
  }

  private class PageAdapter(
    private val document: PagedTextDocument,
    private val pageLoader: Executor,
    maxCacheBytes: Int,
    private val allowCopy: Boolean,
    private val wrapText: Boolean,
    private val textScale: Double,
    initialPalette: ViewerPalette
  ) : Adapter<PageHolder>() {
    private var palette = initialPalette
    private var zoom = 1.0
    private val pendingPages = ConcurrentHashMap.newKeySet<Int>()
    private val pageCache = object : LruCache<Int, String>(
      (maxCacheBytes / 1024).coerceAtLeast(256)
    ) {
      override fun sizeOf(key: Int, value: String): Int =
        (value.length * 2 / 1024).coerceAtLeast(1)
    }
    private var searchByPage = emptyMap<Int, List<IndexedValue<PagedTextSearchHit>>>()
    private var currentSearchIndex = -1
    private val cacheGeneration = AtomicInteger(0)
    private val cacheLock = Any()
    @Volatile private var closed = false

    override fun getItemCount(): Int = document.pageCount

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): PageHolder {
      val density = parent.resources.displayMetrics.density
      val content = TextView(parent.context).apply {
        layoutParams = LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT)
        setPadding((24 * density).toInt(), (12 * density).toInt(), (24 * density).toInt(), (12 * density).toInt())
        setTextColor(palette.text)
        setBackgroundColor(palette.surface)
        setTextIsSelectable(allowCopy)
        setHorizontallyScrolling(!wrapText)
        textSize = (BASE_TEXT_SIZE_SP * textScale).toFloat()
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
      }
      return PageHolder(content)
    }

    override fun onBindViewHolder(holder: PageHolder, position: Int) {
      holder.page = position
      holder.content.textSize = (BASE_TEXT_SIZE_SP * textScale * zoom).toFloat()
      val cached = pageCache.get(position)
      if (cached != null) {
        holder.content.text = highlighted(cached, position)
        return
      }
      holder.content.setText(R.string.nitro_file_viewer_loading_text)
      requestPage(position, holder)
    }

    override fun onViewRecycled(holder: PageHolder) {
      holder.page = -1
      holder.content.text = ""
    }

    fun setSearchResults(hits: List<PagedTextSearchHit>, currentIndex: Int) {
      val previousSearchPages = searchByPage.keys
      val nextSearchByPage = hits.withIndex().groupBy { it.value.page }
      val affectedPages = previousSearchPages + nextSearchByPage.keys
      searchByPage = nextSearchByPage
      currentSearchIndex = currentIndex
      affectedPages
        .asSequence()
        .filter { it in 0 until itemCount }
        .forEach { page -> notifyItemChanged(page, SEARCH_PAYLOAD) }
    }

    fun setPalette(value: ViewerPalette) {
      palette = value
      notifyItemRangeChanged(0, itemCount, PALETTE_PAYLOAD)
    }

    fun setZoom(value: Double) {
      zoom = value
      notifyItemRangeChanged(0, itemCount, ZOOM_PAYLOAD)
    }

    override fun onBindViewHolder(holder: PageHolder, position: Int, payloads: MutableList<Any>) {
      if (payloads.size == 1 && payloads.contains(ZOOM_PAYLOAD)) {
        holder.content.setTextSize(TypedValue.COMPLEX_UNIT_SP, (BASE_TEXT_SIZE_SP * textScale * zoom).toFloat())
        return // Font-only update retains native selection and search/link spans.
      }
      if (payloads.contains(PALETTE_PAYLOAD)) {
        holder.content.setTextColor(palette.text)
        holder.content.setBackgroundColor(palette.surface)
      }
      onBindViewHolder(holder, position)
    }

    fun close() {
      synchronized(cacheLock) {
        closed = true
        cacheGeneration.incrementAndGet()
        pendingPages.clear()
        pageCache.evictAll()
      }
      searchByPage = emptyMap()
    }

    fun purgeCaches() {
      synchronized(cacheLock) {
        cacheGeneration.incrementAndGet()
        pendingPages.clear()
        pageCache.evictAll()
      }
    }

    private fun requestPage(page: Int, holder: PageHolder) {
      if (closed || !pendingPages.add(page)) return
      val taskGeneration = cacheGeneration.get()
      pageLoader.execute {
        val content = runCatching { document.readPage(page) }.getOrNull()
        pendingPages.remove(page)
        if (content == null) return@execute
        // Teardown cannot evict between validation and cache publication.
        // Disk reads and view callbacks deliberately stay outside this lock.
        synchronized(cacheLock) {
          if (closed ||
            taskGeneration != cacheGeneration.get()
          ) {
            return@execute
          }
          pageCache.put(page, content)
        }
        holder.content.post {
          if (!closed &&
            taskGeneration == cacheGeneration.get() &&
            holder.page == page
          ) {
            holder.content.text = highlighted(content, page)
          }
        }
      }
    }

    private fun highlighted(content: String, page: Int): CharSequence {
      val pageHits = searchByPage[page] ?: return content
      val styled = SpannableString(content)
      pageHits.forEach { indexed ->
        val hit = indexed.value
        if (hit.start < 0 || hit.endExclusive > content.length || hit.start >= hit.endExclusive) return@forEach
        styled.setSpan(
          BackgroundColorSpan(
            if (indexed.index == currentSearchIndex) {
              palette.activeSearchHighlight
            } else {
              palette.searchHighlight
            }
          ),
          hit.start,
          hit.endExclusive,
          Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
        )
      }
      return styled
    }

    companion object {
      private const val PALETTE_PAYLOAD = "palette"
      private const val SEARCH_PAYLOAD = "search"
      private const val ZOOM_PAYLOAD = "zoom"
    }
  }

  private class PageHolder(val content: TextView) : ViewHolder(content) {
    var page: Int = -1
  }
}
