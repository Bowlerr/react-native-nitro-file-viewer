package com.margelo.nitro.nitrofileviewer

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.PointF
import android.graphics.RectF
import android.os.ParcelFileDescriptor
import androidx.core.graphics.createBitmap
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.sqrt

/**
 * Pdfium adapter used only by [IsolatedPdfRenderService]. All collections and
 * strings crossing JNI have explicit limits, and every operation is serialized
 * by the service's single worker thread as well as by the native session lock.
 */
internal class PdfiumPdfDocumentBackend private constructor(
  private val handle: Long,
  override val pageCount: Int,
  override val title: String,
  override val author: String,
  override val isEncrypted: Boolean,
  override val copyingPermitted: Boolean,
  override val outline: List<PdfOutlineItem>
) : PdfDocumentBackend {
  private val closed = AtomicBoolean(false)

  override fun renderPage(
    pageIndex: Int,
    targetWidth: Int,
    maximumPixelCount: Int,
    highlights: List<RectF>,
    maximumLinkTargets: Int
  ): PdfRenderedPage {
    checkOpen()
    val (pageWidth, pageHeight) = pageSize(pageIndex)
    val width = boundedWidth(pageWidth, pageHeight, targetWidth, maximumPixelCount)
    val height = maxOf((width * pageHeight / pageWidth).toInt(), 1)
    val bitmap = createBitmap(width, height, Bitmap.Config.ARGB_8888)
    if (!PdfiumNative.renderPage(handle, pageIndex, bitmap)) {
      bitmap.recycle()
      throw PdfBackendCorruptedException("Pdfium could not render PDF page ${pageIndex + 1}.")
    }
    drawHighlights(bitmap, highlights, pageWidth, pageHeight)
    val links = loadLinks(pageIndex, maximumLinkTargets)
    return PdfRenderedPage(
      bitmap,
      pageWidth,
      pageHeight,
      links,
      PdfAccessibilityText.boundedDescription(
        listOf(PdfiumNative.pageText(handle, pageIndex, MAX_ACCESSIBILITY_CHARACTERS)),
        emptyList(),
        MAX_ACCESSIBILITY_CHARACTERS
      )
    )
  }

  override fun renderThumbnail(pageIndex: Int, targetWidth: Int): Bitmap {
    checkOpen()
    val (pageWidth, pageHeight) = pageSize(pageIndex)
    val width = boundedWidth(
      pageWidth,
      pageHeight,
      targetWidth.coerceAtMost(MAXIMUM_THUMBNAIL_WIDTH),
      MAXIMUM_THUMBNAIL_PIXELS
    )
    val height = maxOf((width * pageHeight / pageWidth).toInt(), 1)
    return createBitmap(width, height, Bitmap.Config.ARGB_8888).also { bitmap ->
      if (!PdfiumNative.renderPage(handle, pageIndex, bitmap)) {
        bitmap.recycle()
        throw PdfBackendCorruptedException("Pdfium could not render PDF thumbnail ${pageIndex + 1}.")
      }
    }
  }

  override fun selectWord(pageIndex: Int, point: PointF): PdfTextSelection? {
    checkOpen()
    val text = PdfiumNative.selectWord(
      handle,
      pageIndex,
      point.x,
      point.y,
      MAX_SELECTED_TEXT_CHARACTERS,
      MAX_SELECTION_RECTS
    )
    val bounds = decodeRectangles(
      PdfiumNative.selectionBounds(handle),
      MAX_SELECTION_RECTS
    )
    return PdfTextSelection(text, bounds).takeIf { text.isNotEmpty() && bounds.isNotEmpty() }
  }

  override fun searchPage(pageIndex: Int, query: String): List<List<RectF>> {
    checkOpen()
    if (query.isEmpty()) return emptyList()
    PdfiumNative.searchPage(
      handle,
      pageIndex,
      query.take(IsolatedPdfProtocol.MAXIMUM_QUERY_CHARACTERS),
      MAX_SEARCH_MATCHES_PER_PAGE,
      MAX_SEARCH_RECTS_PER_PAGE
    )
    val counts = PdfiumNative.searchRectangleCounts(handle)
      .take(MAX_SEARCH_MATCHES_PER_PAGE)
    val rectangles = decodeRectangles(
      PdfiumNative.searchBounds(handle),
      MAX_SEARCH_RECTS_PER_PAGE
    )
    val output = ArrayList<List<RectF>>(counts.size)
    var offset = 0
    for (rawCount in counts) {
      val count = rawCount.coerceIn(0, rectangles.size - offset)
      output += rectangles.subList(offset, offset + count)
      offset += count
      if (offset >= rectangles.size) break
    }
    return output
  }

  override fun close() {
    if (closed.compareAndSet(false, true)) PdfiumNative.close(handle)
  }

  private fun pageSize(pageIndex: Int): Pair<Float, Float> {
    require(pageIndex in 0 until pageCount)
    val values = PdfiumNative.pageSize(handle, pageIndex)
    if (
      values.size != 2 ||
      !values[0].isFinite() || values[0] <= 0f ||
      !values[1].isFinite() || values[1] <= 0f
    ) {
      throw PdfBackendCorruptedException("The PDF page dimensions are invalid.")
    }
    return values[0] to values[1]
  }

  private fun boundedWidth(
    pageWidth: Float,
    pageHeight: Float,
    requestedWidth: Int,
    maximumPixelCount: Int
  ): Int {
    val ratio = pageHeight / pageWidth
    val budgetWidth = sqrt(maximumPixelCount.coerceAtLeast(1) / ratio).toInt().coerceAtLeast(1)
    val dimensionWidth = (IsolatedPdfProtocol.MAXIMUM_BITMAP_DIMENSION / ratio)
      .toInt()
      .coerceAtLeast(1)
    return minOf(
      requestedWidth.coerceAtLeast(1),
      budgetWidth,
      dimensionWidth,
      IsolatedPdfProtocol.MAXIMUM_BITMAP_DIMENSION
    )
  }

  private fun loadLinks(pageIndex: Int, maximumLinkTargets: Int): List<PdfLinkTarget> {
    val limit = maximumLinkTargets.coerceIn(0, IsolatedPdfProtocol.MAXIMUM_LINK_TARGETS)
    if (limit == 0 || PdfiumNative.loadLinks(handle, pageIndex, limit) <= 0) return emptyList()
    val bounds = decodeRectangles(PdfiumNative.linkBounds(handle), limit)
    val uris = PdfiumNative.linkUris(handle)
    val destinations = PdfiumNative.linkDestinations(handle)
    val count = minOf(bounds.size, uris.size, destinations.size, limit)
    return buildList(count) {
      for (index in 0 until count) {
        val destination = destinations[index].takeIf { it in 0 until pageCount }
        val uri = SafeExternalUri.sanitize(uris[index])
        if (destination != null || uri != null) {
          add(PdfLinkTarget(bounds[index], uri, destination))
        }
      }
    }
  }

  private fun drawHighlights(
    bitmap: Bitmap,
    bounds: List<RectF>,
    pageWidth: Float,
    pageHeight: Float
  ) {
    if (bounds.isEmpty()) return
    val scaleX = bitmap.width / pageWidth
    val scaleY = bitmap.height / pageHeight
    val paint = Paint().apply { color = 0x66FFD54F }
    val canvas = Canvas(bitmap)
    bounds.take(IsolatedPdfProtocol.MAXIMUM_HIGHLIGHT_RECTANGLES).forEach { bound ->
      canvas.drawRect(
        bound.left * scaleX,
        bound.top * scaleY,
        bound.right * scaleX,
        bound.bottom * scaleY,
        paint
      )
    }
  }

  private fun checkOpen() = check(!closed.get()) { "PDF backend is closed." }

  companion object {
    private const val MAXIMUM_METADATA_CHARACTERS = 4_096
    private const val MAXIMUM_OUTLINE_ITEMS = 4_096
    private const val MAXIMUM_OUTLINE_DEPTH = 32
    private const val MAXIMUM_OUTLINE_TITLE_CHARACTERS = 1_024
    private const val MAXIMUM_THUMBNAIL_WIDTH = 512
    private const val MAXIMUM_THUMBNAIL_PIXELS = 2 * 1024 * 1024
    private const val MAX_ACCESSIBILITY_CHARACTERS = 4_096
    private const val MAX_SELECTED_TEXT_CHARACTERS = 4_096
    private const val MAX_SELECTION_RECTS = 512
    private const val MAX_SEARCH_MATCHES_PER_PAGE = 2_048
    private const val MAX_SEARCH_RECTS_PER_PAGE = 4_096

    fun open(
      descriptor: ParcelFileDescriptor,
      passwordUtf8: ByteArray?,
      maximumPages: Int,
      maximumOutlineItems: Int,
      maximumOutlineDepth: Int
    ): PdfiumPdfDocumentBackend {
      try {
        val handle = try {
          PdfiumNative.open(descriptor.fd, passwordUtf8)
        } finally {
          passwordUtf8?.fill(0)
        }
        if (handle == 0L) {
          when (PdfiumNative.lastError()) {
            PdfiumNative.passwordErrorCode() ->
              throw PdfBackendPasswordException("The PDF password was not accepted.")
            PdfiumNative.securityErrorCode() ->
              throw PdfBackendUnsupportedSecurityException(
                "The PDF encryption or security handler is not supported by this Pdfium build."
              )
            else -> throw PdfBackendCorruptedException("The PDF could not be decoded.")
          }
        }
        try {
          val pageCount = PdfiumNative.pageCount(handle)
          if (pageCount <= 0) throw PdfBackendCorruptedException("The PDF contains no pages.")
          if (pageCount > maximumPages.coerceIn(1, 100_000)) {
            throw PdfBackendSecurityLimitException("The PDF exceeds maxPageCount.")
          }
          val revision = PdfiumNative.securityRevision(handle)
          val outlineLimit = maximumOutlineItems.coerceIn(0, MAXIMUM_OUTLINE_ITEMS)
          val depthLimit = maximumOutlineDepth.coerceIn(1, MAXIMUM_OUTLINE_DEPTH)
          PdfiumNative.loadOutline(
            handle,
            outlineLimit,
            depthLimit,
            MAXIMUM_OUTLINE_TITLE_CHARACTERS
          )
          val titles = PdfiumNative.outlineTitles(handle)
          val pages = PdfiumNative.outlinePages(handle)
          val depths = PdfiumNative.outlineDepths(handle)
          val outline = PdfiumDocumentPolicy.boundedOutline(
            titles,
            pages,
            depths,
            pageCount,
            outlineLimit,
            depthLimit,
            MAXIMUM_OUTLINE_TITLE_CHARACTERS
          )
          return PdfiumPdfDocumentBackend(
            handle,
            pageCount,
            PdfiumDocumentPolicy.boundedText(
              PdfiumNative.title(handle),
              MAXIMUM_METADATA_CHARACTERS
            ),
            PdfiumDocumentPolicy.boundedText(
              PdfiumNative.author(handle),
              MAXIMUM_METADATA_CHARACTERS
            ),
            revision >= 0,
            PdfiumDocumentPolicy.copyingPermitted(
              revision,
              PdfiumNative.userPermissions(handle)
            ),
            outline
          )
        } catch (error: Throwable) {
          PdfiumNative.close(handle)
          throw error
        }
      } finally {
        descriptor.close()
      }
    }

    private fun decodeRectangles(values: FloatArray, maximum: Int): List<RectF> {
      if (values.size % 4 != 0) return emptyList()
      return (0 until minOf(values.size / 4, maximum)).map { index ->
        RectF(
          values[index * 4],
          values[index * 4 + 1],
          values[index * 4 + 2],
          values[index * 4 + 3]
        )
      }.filter { rectangle ->
        rectangle.left.isFinite() && rectangle.top.isFinite() &&
          rectangle.right.isFinite() && rectangle.bottom.isFinite() &&
          rectangle.left <= rectangle.right && rectangle.top <= rectangle.bottom
      }
    }
  }
}
