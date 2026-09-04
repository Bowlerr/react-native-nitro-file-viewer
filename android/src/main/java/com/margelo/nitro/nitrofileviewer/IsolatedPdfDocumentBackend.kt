package com.margelo.nitro.nitrofileviewer

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.PointF
import android.graphics.RectF
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.Message
import android.os.Messenger
import android.os.ParcelFileDescriptor
import android.os.SharedMemory
import androidx.core.graphics.createBitmap
import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executor
import java.util.concurrent.ExecutionException
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

internal object IsolatedPdfResultPolicy {
  fun requirePageDimensions(width: Float, height: Float) {
    if (!width.isFinite() || !height.isFinite() || width <= 0f || height <= 0f) {
      throw PdfBackendProtocolException("The isolated PDF service returned invalid page dimensions.")
    }
  }

  fun requireParallelLinkMetadata(
    rectangleCount: Int,
    uriCount: Int,
    destinationCount: Int,
    maximumLinks: Int
  ) {
    if (
      rectangleCount !in 0..maximumLinks.coerceAtLeast(0) ||
      uriCount != rectangleCount ||
      destinationCount != rectangleCount
    ) {
      throw PdfBackendProtocolException("The isolated PDF service returned inconsistent link metadata.")
    }
  }

  fun requireSearchGeometry(counts: IntArray, rectangleCount: Int) {
    if (
      rectangleCount !in 0..IsolatedPdfProtocol.MAXIMUM_HIGHLIGHT_RECTANGLES ||
      counts.size > IsolatedPdfProtocol.MAXIMUM_HIGHLIGHT_RECTANGLES ||
      counts.any { it < 0 } ||
      counts.fold(0L) { total, count -> total + count } != rectangleCount.toLong()
    ) {
      throw PdfBackendProtocolException("The isolated PDF service returned invalid search geometry.")
    }
  }

  fun expectedBitmapBytes(width: Int, height: Int, byteCount: Int): Long {
    if (
      width !in 1..IsolatedPdfProtocol.MAXIMUM_BITMAP_DIMENSION ||
      height !in 1..IsolatedPdfProtocol.MAXIMUM_BITMAP_DIMENSION ||
      width.toLong() * height > IsolatedPdfProtocol.MAXIMUM_BITMAP_PIXELS
    ) {
      throw PdfBackendProtocolException("The isolated PDF service returned invalid bitmap dimensions.")
    }
    val expected = width.toLong() * height * 4L
    if (expected > Int.MAX_VALUE || byteCount.toLong() != expected) {
      throw PdfBackendProtocolException("The isolated PDF service returned invalid bitmap metadata.")
    }
    return expected
  }

  fun requireRectangleValues(values: FloatArray, maximumRectangles: Int) {
    if (values.size % 4 != 0 || values.size / 4 > maximumRectangles.coerceAtLeast(0)) {
      throw PdfBackendProtocolException("The isolated PDF service returned invalid geometry.")
    }
    for (index in values.indices step 4) {
      val left = values[index]
      val top = values[index + 1]
      val right = values[index + 2]
      val bottom = values[index + 3]
      if (
        !left.isFinite() || !top.isFinite() || !right.isFinite() || !bottom.isFinite() ||
        left > right || top > bottom
      ) {
        throw PdfBackendProtocolException("The isolated PDF service returned invalid geometry.")
      }
    }
  }
}

internal class IsolatedPdfDocumentBackend private constructor(
  context: Context,
  private val processingTimeoutMilliseconds: Long,
  private val renderingTimeoutMilliseconds: Long
) : PdfDocumentBackend {
  private val applicationContext = context.applicationContext
  private val callbackThread = HandlerThread("NitroFileViewerPdfClient").apply { start() }
  private val callbackHandler = Handler(callbackThread.looper) { message ->
    if (message.what != IsolatedPdfProtocol.RESULT) return@Handler true
    val result = Bundle(message.data).apply {
      classLoader = IsolatedPdfDocumentBackend::class.java.classLoader
    }
    pending.remove(result.getLong(IsolatedPdfProtocol.REQUEST_ID))?.complete(result)
    true
  }
  private val callbackMessenger = Messenger(callbackHandler)
  private val callbackExecutor = Executor { command -> callbackHandler.post(command) }
  private val connected = CompletableFuture<Unit>()
  private val pending = ConcurrentHashMap<Long, CompletableFuture<Bundle>>()
  private val nextRequestId = AtomicLong(1)
  private val terminated = AtomicBoolean(false)
  @Volatile private var remote: Messenger? = null
  @Volatile private var bound = false
  @Volatile private var sessionId = ""
  @Volatile private var knownPageCount = 0
  @Volatile private var knownTitle = ""
  @Volatile private var knownAuthor = ""
  @Volatile private var knownEncrypted = false
  @Volatile private var knownCopyingPermitted = false
  @Volatile private var knownOutline: List<PdfOutlineItem> = emptyList()

  private val connection = object : ServiceConnection {
    override fun onServiceConnected(name: ComponentName, service: IBinder) {
      remote = Messenger(service)
      connected.complete(Unit)
    }

    override fun onServiceDisconnected(name: ComponentName) {
      failConnection(PdfBackendDisconnectedException("The isolated PDF process disconnected."))
    }

    override fun onBindingDied(name: ComponentName) {
      failConnection(PdfBackendDisconnectedException("The isolated PDF process died."))
    }

    override fun onNullBinding(name: ComponentName) {
      failConnection(PdfBackendDisconnectedException("The isolated PDF service returned no binder."))
    }
  }

  override val pageCount: Int
    get() = knownPageCount
  override val title: String
    get() = knownTitle
  override val author: String
    get() = knownAuthor
  override val isEncrypted: Boolean
    get() = knownEncrypted
  override val copyingPermitted: Boolean
    get() = knownCopyingPermitted
  override val outline: List<PdfOutlineItem>
    get() = knownOutline

  override fun renderPage(
    pageIndex: Int,
    targetWidth: Int,
    maximumPixelCount: Int,
    highlights: List<RectF>,
    maximumLinkTargets: Int
  ): PdfRenderedPage {
    val maximumLinks = maximumLinkTargets.coerceIn(0, IsolatedPdfProtocol.MAXIMUM_LINK_TARGETS)
    val result = sessionRequest(
      IsolatedPdfProtocol.RENDER_PAGE,
      renderingTimeoutMilliseconds
    ) {
      putInt(IsolatedPdfProtocol.PAGE_INDEX, pageIndex)
      putInt(IsolatedPdfProtocol.TARGET_WIDTH, targetWidth)
      putInt(IsolatedPdfProtocol.MAXIMUM_PIXELS, maximumPixelCount)
      putInt(IsolatedPdfProtocol.MAXIMUM_LINKS, maximumLinks)
      putFloatArray(IsolatedPdfProtocol.HIGHLIGHTS, encodeRectangles(highlights))
    }
    val pageWidth = result.getFloat(IsolatedPdfProtocol.PAGE_WIDTH)
    val pageHeight = result.getFloat(IsolatedPdfProtocol.PAGE_HEIGHT)
    IsolatedPdfResultPolicy.requirePageDimensions(pageWidth, pageHeight)
    val linkBounds = decodeRectangles(
      result.getFloatArray(IsolatedPdfProtocol.LINK_BOUNDS),
      maximumLinks
    )
    val linkUris = result.getStringArray(IsolatedPdfProtocol.LINK_URIS).orEmpty()
    val linkDestinations = result.getIntArray(IsolatedPdfProtocol.LINK_DESTINATIONS)
      ?: intArrayOf()
    IsolatedPdfResultPolicy.requireParallelLinkMetadata(
      linkBounds.size,
      linkUris.size,
      linkDestinations.size,
      maximumLinks
    )
    val links = buildList(linkBounds.size) {
      for (index in linkBounds.indices) {
        val destination = linkDestinations[index].takeIf { it in 0 until pageCount }
        val uri = SafeExternalUri.sanitize(linkUris[index])
        if (destination != null || uri != null) {
          add(PdfLinkTarget(linkBounds[index], uri, destination))
        }
      }
    }
    val accessibilityDescription = PdfAccessibilityText.boundedDescription(
      listOf(result.getString(IsolatedPdfProtocol.ACCESSIBILITY_DESCRIPTION).orEmpty()),
      emptyList()
    )
    return PdfRenderedPage(
      decodeBitmap(result),
      pageWidth,
      pageHeight,
      links,
      accessibilityDescription
    )
  }

  override fun renderThumbnail(pageIndex: Int, targetWidth: Int): Bitmap =
    decodeBitmap(
      sessionRequest(IsolatedPdfProtocol.RENDER_THUMBNAIL, renderingTimeoutMilliseconds) {
        putInt(IsolatedPdfProtocol.PAGE_INDEX, pageIndex)
        putInt(IsolatedPdfProtocol.TARGET_WIDTH, targetWidth)
      }
    )

  override fun selectWord(pageIndex: Int, point: PointF): PdfTextSelection? {
    val result = sessionRequest(IsolatedPdfProtocol.SELECT_WORD, processingTimeoutMilliseconds) {
      putInt(IsolatedPdfProtocol.PAGE_INDEX, pageIndex)
      putFloat(IsolatedPdfProtocol.POINT_X, point.x)
      putFloat(IsolatedPdfProtocol.POINT_Y, point.y)
    }
    val text = result.getString(IsolatedPdfProtocol.TEXT).orEmpty()
    val bounds = decodeRectangles(result.getFloatArray(IsolatedPdfProtocol.RECTANGLES))
    return PdfTextSelection(text, bounds).takeIf { text.isNotEmpty() && bounds.isNotEmpty() }
  }

  override fun searchPage(pageIndex: Int, query: String): List<List<RectF>> {
    val result = sessionRequest(IsolatedPdfProtocol.SEARCH_PAGE, processingTimeoutMilliseconds) {
      putInt(IsolatedPdfProtocol.PAGE_INDEX, pageIndex)
      putString(IsolatedPdfProtocol.QUERY, query.take(IsolatedPdfProtocol.MAXIMUM_QUERY_CHARACTERS))
    }
    val counts = result.getIntArray(IsolatedPdfProtocol.RECTANGLE_COUNTS) ?: intArrayOf()
    val rectangles = decodeRectangles(
      result.getFloatArray(IsolatedPdfProtocol.RECTANGLES),
      IsolatedPdfProtocol.MAXIMUM_HIGHLIGHT_RECTANGLES
    )
    IsolatedPdfResultPolicy.requireSearchGeometry(counts, rectangles.size)
    val output = ArrayList<List<RectF>>(counts.size)
    var offset = 0
    counts.forEach { rawCount ->
      val count = rawCount
      output.add(rectangles.subList(offset, offset + count))
      offset += count
    }
    return output
  }

  override fun close() {
    if (!terminated.compareAndSet(false, true)) return
    if (sessionId.isNotEmpty() && remote != null) {
      runCatching {
        request(IsolatedPdfProtocol.CLOSE, minOf(processingTimeoutMilliseconds, 2_000L), false) {
          putString(IsolatedPdfProtocol.SESSION_ID, sessionId)
        }
      }
    }
    releaseBinding()
  }

  private fun bindAndOpen(
    descriptor: ParcelFileDescriptor,
    password: ByteArray?,
    maximumPages: Int,
    maximumOutlineItems: Int,
    maximumOutlineDepth: Int
  ) {
    val intent = Intent(applicationContext, IsolatedPdfRenderService::class.java)
    val didBind = if (Build.VERSION.SDK_INT >= 29) {
      applicationContext.bindIsolatedService(
        intent,
        Context.BIND_AUTO_CREATE,
        "nfv_pdf_${UUID.randomUUID().toString().replace("-", "")}",
        callbackExecutor,
        connection
      )
    } else {
      applicationContext.bindService(intent, connection, Context.BIND_AUTO_CREATE)
    }
    if (!didBind) {
      callbackThread.quitSafely()
      password?.fill(0)
      descriptor.close()
      throw PdfBackendDisconnectedException("Android could not bind the isolated PDF service.")
    }
    bound = true
    try {
      connected.get(processingTimeoutMilliseconds, TimeUnit.MILLISECONDS)
      val result = request(IsolatedPdfProtocol.OPEN, processingTimeoutMilliseconds, true) {
        putParcelable(IsolatedPdfProtocol.DESCRIPTOR, descriptor)
        password?.let { putByteArray(IsolatedPdfProtocol.PASSWORD, it) }
        putInt(IsolatedPdfProtocol.MAXIMUM_PAGES, maximumPages)
        putInt(IsolatedPdfProtocol.MAXIMUM_OUTLINE_ITEMS, maximumOutlineItems)
        putInt(IsolatedPdfProtocol.MAXIMUM_OUTLINE_DEPTH, maximumOutlineDepth)
      }
      sessionId = result.getString(IsolatedPdfProtocol.SESSION_ID)
        ?: throw PdfBackendProtocolException("The isolated PDF service returned no session.")
      knownPageCount = result.getInt(IsolatedPdfProtocol.PAGE_COUNT)
      if (knownPageCount <= 0) throw PdfBackendProtocolException("The isolated PDF page count is invalid.")
      knownTitle = result.getString(IsolatedPdfProtocol.TITLE).orEmpty()
      knownAuthor = result.getString(IsolatedPdfProtocol.AUTHOR).orEmpty()
      knownEncrypted = result.getBoolean(IsolatedPdfProtocol.IS_ENCRYPTED)
      knownCopyingPermitted = result.getBoolean(IsolatedPdfProtocol.COPYING_PERMITTED)
      val outlineTitles = result.getStringArray(IsolatedPdfProtocol.OUTLINE_TITLES).orEmpty()
      val outlinePages = result.getIntArray(IsolatedPdfProtocol.OUTLINE_PAGES) ?: intArrayOf()
      val outlineDepths = result.getIntArray(IsolatedPdfProtocol.OUTLINE_DEPTHS) ?: intArrayOf()
      val outlineCount = minOf(
        outlineTitles.size,
        outlinePages.size,
        outlineDepths.size,
        IsolatedPdfProtocol.MAXIMUM_OUTLINE_ITEMS_LIMIT
      )
      knownOutline = buildList(outlineCount) {
        for (index in 0 until outlineCount) {
          val page = outlinePages[index]
          if (page in 0 until knownPageCount) {
            add(PdfOutlineItem(
              outlineTitles[index],
              page,
              outlineDepths[index].coerceIn(0, IsolatedPdfProtocol.MAXIMUM_OUTLINE_DEPTH_LIMIT)
            ))
          }
        }
      }
    } catch (error: TimeoutException) {
      releaseBinding()
      throw PdfBackendTimeoutException("Opening the isolated PDF exceeded maxProcessingTimeMs.")
    } catch (error: ExecutionException) {
      releaseBinding()
      val cause = error.cause
      if (cause is PdfBackendException) throw cause
      throw PdfBackendDisconnectedException("The isolated PDF process failed before connecting.")
    } catch (error: Throwable) {
      releaseBinding()
      throw error
    } finally {
      password?.fill(0)
      descriptor.close()
    }
  }

  private fun sessionRequest(
    operation: Int,
    timeoutMilliseconds: Long,
    populate: Bundle.() -> Unit
  ): Bundle = request(operation, timeoutMilliseconds, true) {
    putString(IsolatedPdfProtocol.SESSION_ID, sessionId)
    populate()
  }

  private fun request(
    operation: Int,
    timeoutMilliseconds: Long,
    enforceOpen: Boolean,
    populate: Bundle.() -> Unit
  ): Bundle {
    if (enforceOpen) check(!terminated.get() && sessionId.isNotEmpty() || operation == IsolatedPdfProtocol.OPEN)
    val service = remote ?: throw PdfBackendDisconnectedException("The isolated PDF service is unavailable.")
    val requestId = nextRequestId.getAndIncrement()
    val future = CompletableFuture<Bundle>()
    pending[requestId] = future
    val message = Message.obtain(null, operation).apply {
      replyTo = callbackMessenger
      data = Bundle().apply {
        putLong(IsolatedPdfProtocol.REQUEST_ID, requestId)
        putInt(IsolatedPdfProtocol.OPERATION, operation)
        populate()
      }
    }
    try {
      service.send(message)
      val result = future.get(timeoutMilliseconds.coerceAtLeast(1), TimeUnit.MILLISECONDS)
      if (!result.getBoolean(IsolatedPdfProtocol.SUCCESS)) throw decodeError(result)
      return result
    } catch (error: TimeoutException) {
      failConnection(PdfBackendTimeoutException("The isolated PDF operation timed out."))
      throw PdfBackendTimeoutException("The isolated PDF operation timed out.")
    } catch (error: ExecutionException) {
      val cause = error.cause
      if (cause is PdfBackendException) throw cause
      throw PdfBackendDisconnectedException("The isolated PDF operation was interrupted.")
    } finally {
      pending.remove(requestId)
    }
  }

  private fun decodeBitmap(result: Bundle): Bitmap {
    val width = result.getInt(IsolatedPdfProtocol.BITMAP_WIDTH)
    val height = result.getInt(IsolatedPdfProtocol.BITMAP_HEIGHT)
    val byteCount = result.getInt(IsolatedPdfProtocol.BITMAP_BYTES)
    val expectedBytes = IsolatedPdfResultPolicy.expectedBitmapBytes(width, height, byteCount)
    if (Build.VERSION.SDK_INT >= 27) {
      result.parcelable<SharedMemory>(IsolatedPdfProtocol.BITMAP_SHARED_MEMORY)?.let { memory ->
        memory.use {
          val buffer = it.mapReadOnly()
          try {
            require(buffer.remaining() >= byteCount)
            return createBitmap(width, height, Bitmap.Config.ARGB_8888).also { bitmap ->
              bitmap.copyPixelsFromBuffer(buffer)
            }
          } finally {
            SharedMemory.unmap(buffer)
          }
        }
      }
    }
    val pipe = result.parcelable<ParcelFileDescriptor>(IsolatedPdfProtocol.BITMAP_PIPE)
      ?: throw PdfBackendProtocolException("The isolated PDF service returned no bitmap transport.")
    pipe.use {
      val bitmap = BitmapFactory.decodeFileDescriptor(it.fileDescriptor)
        ?: throw PdfBackendProtocolException("The isolated PDF bitmap could not be decoded.")
      if (
        bitmap.width != width ||
        bitmap.height != height ||
        bitmap.byteCount.toLong() != expectedBytes
      ) {
        bitmap.recycle()
        throw PdfBackendProtocolException("The isolated PDF bitmap metadata is inconsistent.")
      }
      return bitmap
    }
  }

  private fun decodeError(result: Bundle): PdfBackendException {
    val message = result.getString(IsolatedPdfProtocol.ERROR_MESSAGE).orEmpty()
    return when (result.getString(IsolatedPdfProtocol.ERROR_CODE)) {
      IsolatedPdfProtocol.ERROR_PASSWORD -> PdfBackendPasswordException(message)
      IsolatedPdfProtocol.ERROR_UNSUPPORTED_SECURITY ->
        PdfBackendUnsupportedSecurityException(message)
      IsolatedPdfProtocol.ERROR_SECURITY_LIMIT -> PdfBackendSecurityLimitException(message)
      IsolatedPdfProtocol.ERROR_CORRUPTED -> PdfBackendCorruptedException(message)
      else -> PdfBackendProtocolException(message.ifEmpty { "The isolated PDF operation failed." })
    }
  }

  private fun failConnection(error: PdfBackendException) {
    remote = null
    connected.completeExceptionally(error)
    pending.values.forEach { it.completeExceptionally(error) }
    releaseBinding()
  }

  private fun releaseBinding() {
    if (bound) {
      bound = false
      runCatching { applicationContext.unbindService(connection) }
    }
    remote = null
    pending.clear()
    callbackThread.quitSafely()
  }

  private fun encodeRectangles(rectangles: List<RectF>): FloatArray =
    FloatArray(minOf(rectangles.size, IsolatedPdfProtocol.MAXIMUM_HIGHLIGHT_RECTANGLES) * 4).also { values ->
      rectangles.take(values.size / 4).forEachIndexed { index, rect ->
        values[index * 4] = rect.left
        values[index * 4 + 1] = rect.top
        values[index * 4 + 2] = rect.right
        values[index * 4 + 3] = rect.bottom
      }
    }

  private fun decodeRectangles(
    values: FloatArray?,
    maximumRectangles: Int = IsolatedPdfProtocol.MAXIMUM_HIGHLIGHT_RECTANGLES
  ): List<RectF> {
    if (values == null) return emptyList()
    IsolatedPdfResultPolicy.requireRectangleValues(values, maximumRectangles)
    return (values.indices step 4).map { index ->
      RectF(values[index], values[index + 1], values[index + 2], values[index + 3])
    }
  }

  @Suppress("DEPRECATION")
  private inline fun <reified T : android.os.Parcelable> Bundle.parcelable(key: String): T? =
    if (Build.VERSION.SDK_INT >= 33) getParcelable(key, T::class.java) else getParcelable(key)

  companion object {
    fun open(
      context: Context,
      descriptor: ParcelFileDescriptor,
      password: ByteArray?,
      maximumPages: Int,
      maximumOutlineItems: Int,
      maximumOutlineDepth: Int,
      processingTimeoutMilliseconds: Long,
      renderingTimeoutMilliseconds: Long
    ): IsolatedPdfDocumentBackend {
      val backend = IsolatedPdfDocumentBackend(
        context,
        processingTimeoutMilliseconds.coerceAtLeast(1),
        renderingTimeoutMilliseconds.coerceAtLeast(1)
      )
      backend.bindAndOpen(
        descriptor,
        password,
        maximumPages,
        maximumOutlineItems,
        maximumOutlineDepth
      )
      return backend
    }
  }
}

internal sealed class PdfBackendException(message: String) : Exception(message)
internal class PdfBackendPasswordException(message: String) : PdfBackendException(message)
internal class PdfBackendUnsupportedSecurityException(message: String) : PdfBackendException(message)
internal class PdfBackendSecurityLimitException(message: String) : PdfBackendException(message)
internal class PdfBackendCorruptedException(message: String) : PdfBackendException(message)
internal class PdfBackendTimeoutException(message: String) : PdfBackendException(message)
internal class PdfBackendDisconnectedException(message: String) : PdfBackendException(message)
internal class PdfBackendProtocolException(message: String) : PdfBackendException(message)
