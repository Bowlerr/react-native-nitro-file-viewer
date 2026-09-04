package com.margelo.nitro.nitrofileviewer

import android.app.Service
import android.graphics.Bitmap
import android.graphics.PointF
import android.graphics.RectF
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Message
import android.os.Messenger
import android.os.ParcelFileDescriptor
import android.os.SharedMemory
import android.system.OsConstants
import java.util.UUID
import java.util.concurrent.Executors
import java.io.IOException

/**
 * Permissionless renderer endpoint. The manifest places this service in an
 * isolated process; the host passes a read-only seekable descriptor over
 * Binder, and rendered pixels travel through SharedMemory (API 27+) or a pipe.
 */
class IsolatedPdfRenderService : Service() {
  private val worker = Executors.newSingleThreadExecutor()
  private val sessions = HashMap<String, PdfDocumentBackend>()
  private val messenger by lazy {
    Messenger(Handler(mainLooper) { message ->
      val callback = message.replyTo ?: return@Handler true
      val request = Bundle(message.data).apply {
        classLoader = ParcelFileDescriptor::class.java.classLoader
      }
      val operation = request.getInt(IsolatedPdfProtocol.OPERATION, message.what)
      worker.execute { handleRequest(operation, request, callback) }
      true
    })
  }

  override fun onCreate() {
    super.onCreate()
    NitroFileViewerAndroid.requireViewerServiceProcessGuard(this)
  }

  override fun onBind(intent: android.content.Intent?): IBinder = messenger.binder

  override fun onDestroy() {
    // Normal clients send CLOSE before unbinding. If native parsing is wedged,
    // attempting synchronous close here would defeat process-level recovery;
    // process teardown releases the remaining descriptors and renderer state.
    sessions.clear()
    worker.shutdownNow()
    super.onDestroy()
  }

  private fun handleRequest(what: Int, request: Bundle, callback: Messenger) {
    val requestId = request.getLong(IsolatedPdfProtocol.REQUEST_ID)
    try {
      when (what) {
        IsolatedPdfProtocol.OPEN -> open(request, callback, requestId)
        IsolatedPdfProtocol.RENDER_PAGE -> renderPage(request, callback, requestId)
        IsolatedPdfProtocol.RENDER_THUMBNAIL -> renderThumbnail(request, callback, requestId)
        IsolatedPdfProtocol.SELECT_WORD -> selectWord(request, callback, requestId)
        IsolatedPdfProtocol.SEARCH_PAGE -> searchPage(request, callback, requestId)
        IsolatedPdfProtocol.CLOSE -> close(request, callback, requestId)
        else -> sendError(
          callback,
          requestId,
          IsolatedPdfProtocol.ERROR_FAILURE,
          "Unknown PDF request code $what."
        )
      }
    } catch (error: PdfBackendPasswordException) {
      sendError(callback, requestId, IsolatedPdfProtocol.ERROR_PASSWORD, error.message.orEmpty())
    } catch (error: PdfBackendUnsupportedSecurityException) {
      sendError(
        callback,
        requestId,
        IsolatedPdfProtocol.ERROR_UNSUPPORTED_SECURITY,
        error.message.orEmpty()
      )
    } catch (error: PdfBackendSecurityLimitException) {
      sendError(
        callback,
        requestId,
        IsolatedPdfProtocol.ERROR_SECURITY_LIMIT,
        error.message.orEmpty()
      )
    } catch (error: PdfBackendCorruptedException) {
      sendError(callback, requestId, IsolatedPdfProtocol.ERROR_CORRUPTED, error.message.orEmpty())
    } catch (_: SecurityException) {
      sendError(callback, requestId, IsolatedPdfProtocol.ERROR_PASSWORD, "The PDF password was not accepted.")
    } catch (_: IndexOutOfBoundsException) {
      sendError(callback, requestId, IsolatedPdfProtocol.ERROR_CORRUPTED, "The PDF page is invalid.")
    } catch (_: IllegalArgumentException) {
      sendError(callback, requestId, IsolatedPdfProtocol.ERROR_CORRUPTED, "The PDF request is invalid.")
    } catch (_: IOException) {
      sendError(callback, requestId, IsolatedPdfProtocol.ERROR_CORRUPTED, "The PDF could not be decoded.")
    } catch (_: Throwable) {
      sendError(callback, requestId, IsolatedPdfProtocol.ERROR_FAILURE, "The isolated PDF operation failed.")
    }
  }

  private fun open(request: Bundle, callback: Messenger, requestId: Long) {
    val descriptor = request.parcelable<ParcelFileDescriptor>(IsolatedPdfProtocol.DESCRIPTOR)
      ?: throw IllegalArgumentException("Missing PDF descriptor.")
    val password = request.getByteArray(IsolatedPdfProtocol.PASSWORD)
    require(password == null || password.size <= IsolatedPdfProtocol.MAXIMUM_PASSWORD_BYTES)
    val maximumPages = request.getInt(IsolatedPdfProtocol.MAXIMUM_PAGES)
      .coerceIn(1, 100_000)
    val maximumOutlineItems = request.getInt(IsolatedPdfProtocol.MAXIMUM_OUTLINE_ITEMS)
      .coerceIn(0, IsolatedPdfProtocol.MAXIMUM_OUTLINE_ITEMS_LIMIT)
    val maximumOutlineDepth = request.getInt(IsolatedPdfProtocol.MAXIMUM_OUTLINE_DEPTH)
      .coerceIn(1, IsolatedPdfProtocol.MAXIMUM_OUTLINE_DEPTH_LIMIT)
    val backend = PdfiumPdfDocumentBackend.open(
      descriptor,
      password,
      maximumPages,
      maximumOutlineItems,
      maximumOutlineDepth
    )
    val sessionId = UUID.randomUUID().toString()
    sessions[sessionId] = backend
    sendSuccess(callback, requestId) {
      putString(IsolatedPdfProtocol.SESSION_ID, sessionId)
      putInt(IsolatedPdfProtocol.PAGE_COUNT, backend.pageCount)
      putString(IsolatedPdfProtocol.TITLE, backend.title)
      putString(IsolatedPdfProtocol.AUTHOR, backend.author)
      putBoolean(IsolatedPdfProtocol.IS_ENCRYPTED, backend.isEncrypted)
      putBoolean(IsolatedPdfProtocol.COPYING_PERMITTED, backend.copyingPermitted)
      putStringArray(
        IsolatedPdfProtocol.OUTLINE_TITLES,
        backend.outline.map(PdfOutlineItem::title).toTypedArray()
      )
      putIntArray(
        IsolatedPdfProtocol.OUTLINE_PAGES,
        backend.outline.map(PdfOutlineItem::pageIndex).toIntArray()
      )
      putIntArray(
        IsolatedPdfProtocol.OUTLINE_DEPTHS,
        backend.outline.map(PdfOutlineItem::depth).toIntArray()
      )
    }
  }

  private fun renderPage(request: Bundle, callback: Messenger, requestId: Long) {
    val backend = session(request)
    val pageIndex = validPageIndex(request, backend)
    val width = request.getInt(IsolatedPdfProtocol.TARGET_WIDTH)
      .coerceIn(1, IsolatedPdfProtocol.MAXIMUM_BITMAP_DIMENSION)
    val pixels = request.getInt(IsolatedPdfProtocol.MAXIMUM_PIXELS)
      .coerceIn(1, IsolatedPdfProtocol.MAXIMUM_BITMAP_PIXELS)
    val links = request.getInt(IsolatedPdfProtocol.MAXIMUM_LINKS)
      .coerceIn(0, IsolatedPdfProtocol.MAXIMUM_LINK_TARGETS)
    val highlights = decodeRectangles(
      request.getFloatArray(IsolatedPdfProtocol.HIGHLIGHTS),
      IsolatedPdfProtocol.MAXIMUM_HIGHLIGHT_RECTANGLES
    )
    val rendered = backend.renderPage(pageIndex, width, pixels, highlights, links)
    val result = successBundle(requestId).apply {
      putFloat(IsolatedPdfProtocol.PAGE_WIDTH, rendered.pageWidth)
      putFloat(IsolatedPdfProtocol.PAGE_HEIGHT, rendered.pageHeight)
      putString(IsolatedPdfProtocol.ACCESSIBILITY_DESCRIPTION, rendered.accessibilityDescription)
      putFloatArray(
        IsolatedPdfProtocol.LINK_BOUNDS,
        encodeRectangles(rendered.linkTargets.map(PdfLinkTarget::bounds))
      )
      putStringArray(
        IsolatedPdfProtocol.LINK_URIS,
        rendered.linkTargets.map { it.uri.orEmpty() }.toTypedArray()
      )
      putIntArray(
        IsolatedPdfProtocol.LINK_DESTINATIONS,
        rendered.linkTargets.map { it.destinationPage ?: -1 }.toIntArray()
      )
    }
    sendBitmap(callback, result, rendered.bitmap)
  }

  private fun renderThumbnail(request: Bundle, callback: Messenger, requestId: Long) {
    val backend = session(request)
    val pageIndex = validPageIndex(request, backend)
    val width = request.getInt(IsolatedPdfProtocol.TARGET_WIDTH)
      .coerceIn(1, 512)
    sendBitmap(callback, successBundle(requestId), backend.renderThumbnail(pageIndex, width))
  }

  private fun selectWord(request: Bundle, callback: Messenger, requestId: Long) {
    val backend = session(request)
    val pageIndex = validPageIndex(request, backend)
    val selection = backend.selectWord(
      pageIndex,
      PointF(
        request.getFloat(IsolatedPdfProtocol.POINT_X),
        request.getFloat(IsolatedPdfProtocol.POINT_Y)
      )
    )
    sendSuccess(callback, requestId) {
      if (selection != null) {
        putString(IsolatedPdfProtocol.TEXT, selection.text)
        putFloatArray(IsolatedPdfProtocol.RECTANGLES, encodeRectangles(selection.bounds))
      }
    }
  }

  private fun searchPage(request: Bundle, callback: Messenger, requestId: Long) {
    val backend = session(request)
    val pageIndex = validPageIndex(request, backend)
    val query = request.getString(IsolatedPdfProtocol.QUERY).orEmpty()
    require(query.length <= IsolatedPdfProtocol.MAXIMUM_QUERY_CHARACTERS)
    val matches = backend.searchPage(pageIndex, query)
    sendSuccess(callback, requestId) {
      putIntArray(IsolatedPdfProtocol.RECTANGLE_COUNTS, matches.map(List<RectF>::size).toIntArray())
      putFloatArray(IsolatedPdfProtocol.RECTANGLES, encodeRectangles(matches.flatten()))
    }
  }

  private fun close(request: Bundle, callback: Messenger, requestId: Long) {
    request.getString(IsolatedPdfProtocol.SESSION_ID)?.let { sessionId ->
      sessions.remove(sessionId)?.close()
    }
    sendSuccess(callback, requestId)
  }

  private fun session(request: Bundle): PdfDocumentBackend {
    val sessionId = request.getString(IsolatedPdfProtocol.SESSION_ID)
      ?: throw IllegalArgumentException("Missing PDF session.")
    return sessions[sessionId] ?: throw IllegalStateException("PDF session is closed.")
  }

  private fun validPageIndex(request: Bundle, backend: PdfDocumentBackend): Int {
    val pageIndex = request.getInt(IsolatedPdfProtocol.PAGE_INDEX, -1)
    require(pageIndex in 0 until backend.pageCount)
    return pageIndex
  }

  private fun sendBitmap(callback: Messenger, result: Bundle, bitmap: Bitmap) {
    result.putInt(IsolatedPdfProtocol.BITMAP_WIDTH, bitmap.width)
    result.putInt(IsolatedPdfProtocol.BITMAP_HEIGHT, bitmap.height)
    result.putInt(IsolatedPdfProtocol.BITMAP_BYTES, bitmap.byteCount)
    if (Build.VERSION.SDK_INT >= 27 && sendSharedBitmap(callback, result, bitmap)) return
    val pipe = ParcelFileDescriptor.createPipe()
    val readSide = pipe[0]
    val writeSide = pipe[1]
    result.putParcelable(IsolatedPdfProtocol.BITMAP_PIPE, readSide)
    try {
      send(callback, result)
    } finally {
      readSide.close()
    }
    ParcelFileDescriptor.AutoCloseOutputStream(writeSide).use { output ->
      check(bitmap.compress(Bitmap.CompressFormat.PNG, 100, output))
    }
    bitmap.recycle()
  }

  @androidx.annotation.RequiresApi(27)
  private fun sendSharedBitmap(callback: Messenger, result: Bundle, bitmap: Bitmap): Boolean {
    val memory = runCatching {
      SharedMemory.create("nitro-file-viewer-pdf", bitmap.byteCount)
    }.getOrNull() ?: return false
    return try {
      val buffer = memory.mapReadWrite()
      try {
        bitmap.copyPixelsToBuffer(buffer)
      } finally {
        SharedMemory.unmap(buffer)
      }
      memory.setProtect(OsConstants.PROT_READ)
      result.putParcelable(IsolatedPdfProtocol.BITMAP_SHARED_MEMORY, memory)
      send(callback, result)
      bitmap.recycle()
      true
    } finally {
      memory.close()
    }
  }

  private fun sendSuccess(
    callback: Messenger,
    requestId: Long,
    populate: Bundle.() -> Unit = {}
  ) {
    send(callback, successBundle(requestId).apply(populate))
  }

  private fun successBundle(requestId: Long) = Bundle().apply {
    putLong(IsolatedPdfProtocol.REQUEST_ID, requestId)
    putBoolean(IsolatedPdfProtocol.SUCCESS, true)
  }

  private fun sendError(
    callback: Messenger,
    requestId: Long,
    code: String,
    message: String
  ) {
    send(callback, Bundle().apply {
      putLong(IsolatedPdfProtocol.REQUEST_ID, requestId)
      putBoolean(IsolatedPdfProtocol.SUCCESS, false)
      putString(IsolatedPdfProtocol.ERROR_CODE, code)
      putString(IsolatedPdfProtocol.ERROR_MESSAGE, message)
    })
  }

  private fun send(callback: Messenger, result: Bundle) {
    callback.send(Message.obtain(null, IsolatedPdfProtocol.RESULT).apply { data = result })
  }

  private fun encodeRectangles(rectangles: List<RectF>): FloatArray =
    FloatArray(rectangles.size * 4).also { values ->
      rectangles.forEachIndexed { index, rect ->
        values[index * 4] = rect.left
        values[index * 4 + 1] = rect.top
        values[index * 4 + 2] = rect.right
        values[index * 4 + 3] = rect.bottom
      }
    }

  private fun decodeRectangles(values: FloatArray?, maximum: Int): List<RectF> {
    if (values == null || values.size % 4 != 0) return emptyList()
    return (0 until minOf(values.size / 4, maximum)).map { index ->
      RectF(
        values[index * 4],
        values[index * 4 + 1],
        values[index * 4 + 2],
        values[index * 4 + 3]
      )
    }
  }

  @Suppress("DEPRECATION")
  private inline fun <reified T : android.os.Parcelable> Bundle.parcelable(key: String): T? =
    if (Build.VERSION.SDK_INT >= 33) getParcelable(key, T::class.java) else getParcelable(key)
}
