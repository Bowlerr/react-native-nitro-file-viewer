package com.margelo.nitro.nitrofileviewer

import android.app.Service
import android.graphics.Bitmap
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Message
import android.os.Messenger
import android.os.ParcelFileDescriptor
import android.os.Process
import android.os.SharedMemory
import android.system.OsConstants
import androidx.core.net.toUri
import java.io.File
import java.util.UUID
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit

/**
 * Crash/hang-containment endpoint for the optional Office engine. This service
 * is private and runs outside the React Native host process, but deliberately
 * uses the app UID because the upstream runtime needs package-private assets
 * and profile storage. It is not a permission sandbox.
 */
class LibreOfficeWorkerService : Service() {
  private val worker = ThreadPoolExecutor(
    1,
    1,
    0L,
    TimeUnit.MILLISECONDS,
    ArrayBlockingQueue(LibreOfficeWorkerProtocol.MAXIMUM_PENDING_REQUESTS),
    { runnable -> Thread(runnable, "NitroFileViewer-LOK-Service") },
    ThreadPoolExecutor.AbortPolicy()
  )
  private val sessions = HashMap<String, LibreOfficeDocumentBackend>()
  private var engine: LibreOfficeEngine? = null
  private val messenger by lazy {
    Messenger(Handler(mainLooper) { message ->
      val callback = message.replyTo ?: return@Handler true
      val request = Bundle(message.data).apply {
        classLoader = LibreOfficeWorkerService::class.java.classLoader
      }
      val operation = request.getInt(LibreOfficeWorkerProtocol.OPERATION, message.what)
      try {
        worker.execute { handleRequest(operation, request, callback) }
      } catch (_: RejectedExecutionException) {
        sendError(
          callback,
          request.getLong(LibreOfficeWorkerProtocol.REQUEST_ID),
          LibreOfficeWorkerProtocol.ERROR_BUSY,
          "The Office renderer request queue is full."
        )
      }
      true
    })
  }

  override fun onCreate() {
    super.onCreate()
    NitroFileViewerAndroid.requireViewerServiceProcessGuard(this)
  }

  override fun onBind(intent: android.content.Intent?): IBinder = messenger.binder

  override fun onDestroy() {
    // A normal client closes each session. If native code is wedged, blocking
    // here would defeat containment; process teardown owns remaining handles.
    sessions.clear()
    engine = null
    worker.shutdownNow()
    super.onDestroy()
    // COKit is a process singleton and cannot be safely recreated after
    // teardown. End only this dedicated worker process when its service dies.
    Process.killProcess(Process.myPid())
  }

  private fun handleRequest(operation: Int, request: Bundle, callback: Messenger) {
    val requestId = request.getLong(LibreOfficeWorkerProtocol.REQUEST_ID)
    try {
      when (operation) {
        LibreOfficeWorkerProtocol.OPEN -> open(request, callback, requestId)
        LibreOfficeWorkerProtocol.SET_PART -> setPart(request, callback, requestId)
        LibreOfficeWorkerProtocol.SET_PART_MODE -> setPartMode(request, callback, requestId)
        LibreOfficeWorkerProtocol.SET_PART_MODE_ON_PART -> setPartModeOnPart(request, callback, requestId)
        LibreOfficeWorkerProtocol.PART_NAME -> partName(request, callback, requestId)
        LibreOfficeWorkerProtocol.PART_INFO -> partInfo(request, callback, requestId)
        LibreOfficeWorkerProtocol.PART_DESCRIPTORS ->
          partDescriptors(request, callback, requestId)
        LibreOfficeWorkerProtocol.PAGE_RECTANGLE -> pageRectangle(request, callback, requestId)
        LibreOfficeWorkerProtocol.SEARCH -> search(request, callback, requestId)
        LibreOfficeWorkerProtocol.CLEAR_SEARCH -> clearSearch(request, callback, requestId)
        LibreOfficeWorkerProtocol.SELECT_CELL_REFERENCE -> selectCellReference(request, callback, requestId)
        LibreOfficeWorkerProtocol.SELECT_CELL_AT -> selectCellAt(request, callback, requestId)
        LibreOfficeWorkerProtocol.SELECT_TEXT_AT -> selectTextAt(request, callback, requestId)
        LibreOfficeWorkerProtocol.ACTIVATE_LINK_AT -> activateLinkAt(request, callback, requestId)
        LibreOfficeWorkerProtocol.PRESENTATION_POINT -> presentationQuery(request, callback, requestId, false)
        LibreOfficeWorkerProtocol.PRESENTATION_NOTES -> presentationQuery(request, callback, requestId, true)
        LibreOfficeWorkerProtocol.ACTIVATE_LINK_ON_PART -> activateLinkOnPart(request, callback, requestId)
        LibreOfficeWorkerProtocol.CLEAR_SELECTION -> clearSelection(request, callback, requestId)
        LibreOfficeWorkerProtocol.RENDER_TILE -> renderTile(request, callback, requestId)
        LibreOfficeWorkerProtocol.TRIM_MEMORY -> trimMemory(request, callback, requestId)
        LibreOfficeWorkerProtocol.CLOSE -> close(request, callback, requestId)
        else -> sendError(
          callback,
          requestId,
          LibreOfficeWorkerProtocol.ERROR_FAILURE,
          "Unknown Office renderer request."
        )
      }
    } catch (error: LibreOfficeNativeException) {
      val code = LibreOfficeWorkerProtocol.nativeErrorCode(error.nativeCode)
      sendError(callback, requestId, code, safeErrorMessage(code))
    } catch (_: SecurityException) {
      sendError(
        callback,
        requestId,
        LibreOfficeWorkerProtocol.ERROR_FAILURE,
        "The Office renderer could not access the local document."
      )
    } catch (_: IllegalArgumentException) {
      sendError(
        callback,
        requestId,
        LibreOfficeWorkerProtocol.ERROR_CORRUPTED,
        "The Office renderer request or document metadata is invalid."
      )
    } catch (_: Throwable) {
      sendError(
        callback,
        requestId,
        LibreOfficeWorkerProtocol.ERROR_FAILURE,
        "The Office renderer operation failed."
      )
    }
  }

  private fun open(request: Bundle, callback: Messenger, requestId: Long) {
    require(sessions.size < LibreOfficeWorkerProtocol.MAXIMUM_SESSIONS)
    val source = request.getString(LibreOfficeWorkerProtocol.SOURCE_URI).orEmpty()
    require(source.length in 1..LibreOfficeWorkerProtocol.MAXIMUM_URI_CHARACTERS)
    val sourceUri = source.toUri()
    require(sourceUri.scheme == "file")
    val sourceFile = File(requireNotNull(sourceUri.path))
    require(sourceFile.isFile)

    val password = request.getByteArray(LibreOfficeWorkerProtocol.PASSWORD_BYTES)
    require(password == null || password.size <= LibreOfficeWorkerProtocol.MAXIMUM_PASSWORD_BYTES)
    val hasPassword = request.getBoolean(LibreOfficeWorkerProtocol.HAS_PASSWORD)
    require(hasPassword == (password != null))
    val maxWorksheetCount = request.getInt(LibreOfficeWorkerProtocol.MAX_WORKSHEET_COUNT)
    val maxRowCount = request.getInt(LibreOfficeWorkerProtocol.MAX_ROW_COUNT)
    val maxColumnCount = request.getInt(LibreOfficeWorkerProtocol.MAX_COLUMN_COUNT)
    val maxPopulatedCells = request.getInt(LibreOfficeWorkerProtocol.MAX_POPULATED_CELLS)
    val maxDecompressedSizeBytes = request.getLong(LibreOfficeWorkerProtocol.MAX_DECOMPRESSED_SIZE_BYTES)
    val maxRelationshipCount = request.getInt(LibreOfficeWorkerProtocol.MAX_RELATIONSHIP_COUNT)
    val maxProcessingTimeMilliseconds = request.getLong(LibreOfficeWorkerProtocol.MAX_PROCESSING_TIME_MILLISECONDS)
    require(maxWorksheetCount > 0 && maxRowCount > 0 && maxColumnCount > 0 &&
      maxPopulatedCells > 0 && maxDecompressedSizeBytes > 0 && maxRelationshipCount > 0 &&
      maxProcessingTimeMilliseconds in 1..UInt.MAX_VALUE.toLong())
    val document = try {
      val currentEngine = engine ?: createEngine().also { engine = it }
      currentEngine.open(
        source,
        password,
        hasPassword,
        maxWorksheetCount,
        maxRowCount,
        maxColumnCount,
        maxPopulatedCells,
        maxDecompressedSizeBytes,
        maxRelationshipCount,
        maxProcessingTimeMilliseconds
      )
    } finally {
      password?.fill(0)
      request.remove(LibreOfficeWorkerProtocol.PASSWORD_BYTES)
    }
    val backend = InProcessLibreOfficeDocumentBackend(document, requireNotNull(engine))
    val info = try {
      backend.info
    } catch (error: Throwable) {
      backend.close()
      throw error
    }
    val sessionId = UUID.randomUUID().toString()
    sessions[sessionId] = backend
    sendSuccess(callback, requestId) {
      putString(LibreOfficeWorkerProtocol.SESSION_ID, sessionId)
      putInt(LibreOfficeWorkerProtocol.PROCESS_ID, Process.myPid())
      putLongArray(LibreOfficeWorkerProtocol.INFO, info.toLongArray())
    }
  }

  private fun setPart(request: Bundle, callback: Messenger, requestId: Long) {
    val backend = session(request)
    val part = request.getInt(LibreOfficeWorkerProtocol.PART, -1)
    require(part in 0 until backend.info.partCount)
    backend.setPart(part)
    sendSuccess(callback, requestId) {
      putLongArray(LibreOfficeWorkerProtocol.INFO, backend.info.toLongArray())
    }
  }

  private fun setPartMode(request: Bundle, callback: Messenger, requestId: Long) {
    val backend = session(request)
    require(backend.info.kind == LibreOfficeDocumentKind.PRESENTATION)
    backend.setPartMode(request.getBoolean(LibreOfficeWorkerProtocol.NOTES_MODE))
    sendSuccess(callback, requestId) {
      putLongArray(LibreOfficeWorkerProtocol.INFO, backend.info.toLongArray())
    }
  }

  private fun setPartModeOnPart(request: Bundle, callback: Messenger, requestId: Long) {
    val part = request.getInt(LibreOfficeWorkerProtocol.PART, -1)
    require(part >= 0)
    @Suppress("DEPRECATION")
    val notes = request.get(LibreOfficeWorkerProtocol.NOTES_MODE)
    require(notes is Boolean) { "The Notes mode flag must be Boolean." }
    val info = session(request).setPartModeOnPart(part, notes)
    sendSuccess(callback, requestId) {
      putLongArray(LibreOfficeWorkerProtocol.INFO, info.toLongArray())
    }
  }

  private fun partName(request: Bundle, callback: Messenger, requestId: Long) {
    val backend = session(request)
    val part = request.getInt(LibreOfficeWorkerProtocol.PART, -1)
    require(part in 0 until backend.info.partCount)
    val name = boundedText(
      backend.partName(part),
      LibreOfficeWorkerProtocol.MAXIMUM_PART_NAME_CHARACTERS
    )
    sendSuccess(callback, requestId) {
      putString(LibreOfficeWorkerProtocol.PART_NAME_VALUE, name)
    }
  }

  private fun partInfo(request: Bundle, callback: Messenger, requestId: Long) {
    val backend = session(request)
    val part = request.getInt(LibreOfficeWorkerProtocol.PART, -1)
    require(part in 0 until backend.info.partCount)
    val info = backend.partInfo(part)
    sendSuccess(callback, requestId) {
      putLongArray(
        LibreOfficeWorkerProtocol.PART_INFO_VALUE,
        longArrayOf(
          if (info.visible) 1L else 0L,
          if (info.selected) 1L else 0L,
          if (info.rightToLeft) 1L else 0L,
          info.masterPageCount.toLong(),
          info.mode.toLong()
        )
      )
    }
  }

  private fun partDescriptors(request: Bundle, callback: Messenger, requestId: Long) {
    val backend = session(request)
    val documentInfo = backend.info
    require(documentInfo.kind == LibreOfficeDocumentKind.SPREADSHEET ||
      documentInfo.kind == LibreOfficeDocumentKind.PRESENTATION)
    val start = request.getInt(LibreOfficeWorkerProtocol.PART_START, -1)
    val count = request.getInt(LibreOfficeWorkerProtocol.PART_COUNT, -1)
    val maximumBatch = libreOfficePartMetadataBatchSize(documentInfo.kind)
    require(start >= 0 && count in 1..maximumBatch)
    require(start <= documentInfo.partCount && count <= documentInfo.partCount - start)
    val descriptors = backend.partDescriptors(start, count)
    require(descriptors.size == count)
    val values = LongArray(count * PART_DESCRIPTOR_FIELD_COUNT)
    descriptors.forEachIndexed { index, descriptor ->
      require(descriptor.enginePart == start + index)
      val offset = index * PART_DESCRIPTOR_FIELD_COUNT
      values[offset] = if (descriptor.visible) 1 else 0
      values[offset + 1] = if (descriptor.rightToLeft) 1 else 0
      values[offset + 2] = descriptor.masterPageCount.toLong()
      values[offset + 3] = descriptor.mode.toLong()
      values[offset + 4] = descriptor.enginePart.toLong()
    }
    sendSuccess(callback, requestId) {
      putLongArray(LibreOfficeWorkerProtocol.PART_INFOS, values)
      if (documentInfo.kind == LibreOfficeDocumentKind.SPREADSHEET) {
        putStringArrayList(
          LibreOfficeWorkerProtocol.PART_NAMES,
          ArrayList(descriptors.map { descriptor ->
            boundedText(
              descriptor.name,
              LibreOfficeWorkerProtocol.MAXIMUM_PART_NAME_CHARACTERS
            )
          })
        )
      }
    }
  }

  private fun pageRectangle(request: Bundle, callback: Messenger, requestId: Long) {
    val backend = session(request)
    val page = request.getInt(LibreOfficeWorkerProtocol.PAGE, -1)
    require(page in 0 until backend.info.pageCount)
    val rectangle = backend.pageRectangle(page)
    require(rectangle.size == 4)
    sendSuccess(callback, requestId) {
      putLongArray(LibreOfficeWorkerProtocol.RECTANGLE, rectangle)
    }
  }

  private fun search(request: Bundle, callback: Messenger, requestId: Long) {
    val query = request.getString(LibreOfficeWorkerProtocol.QUERY).orEmpty()
    require(query.length <= LibreOfficeWorkerProtocol.MAXIMUM_QUERY_CHARACTERS)
    val payload = session(request).search(
      query,
      request.getBoolean(LibreOfficeWorkerProtocol.ALL_TABLES)
    )
    require(payload.size <= LibreOfficeWorkerProtocol.MAXIMUM_PAYLOAD_BYTES)
    sendSuccess(callback, requestId) { putByteArray(LibreOfficeWorkerProtocol.PAYLOAD, payload) }
  }

  private fun clearSearch(request: Bundle, callback: Messenger, requestId: Long) {
    session(request).clearSearch()
    sendSuccess(callback, requestId)
  }

  private fun selectCellReference(request: Bundle, callback: Messenger, requestId: Long) {
    val reference = request.getString(LibreOfficeWorkerProtocol.REFERENCE).orEmpty()
    require(reference.length in 1..LibreOfficeWorkerProtocol.MAXIMUM_REFERENCE_CHARACTERS)
    val payload = session(request).selectCellReference(
      reference,
      request.getBoolean(LibreOfficeWorkerProtocol.ALLOW_RANGE)
    )
    require(payload.size <= LibreOfficeWorkerProtocol.MAXIMUM_PAYLOAD_BYTES)
    sendSuccess(callback, requestId) { putByteArray(LibreOfficeWorkerProtocol.PAYLOAD, payload) }
  }

  private fun selectCellAt(request: Bundle, callback: Messenger, requestId: Long) {
    val xTwips = request.getInt(LibreOfficeWorkerProtocol.X_TWIPS, -1)
    val yTwips = request.getInt(LibreOfficeWorkerProtocol.Y_TWIPS, -1)
    require(xTwips >= 0 && yTwips >= 0)
    val payload = session(request).selectCellAt(
      xTwips,
      yTwips
    )
    require(payload.size <= LibreOfficeWorkerProtocol.MAXIMUM_PAYLOAD_BYTES)
    sendSuccess(callback, requestId) { putByteArray(LibreOfficeWorkerProtocol.PAYLOAD, payload) }
  }

  private fun selectTextAt(request: Bundle, callback: Messenger, requestId: Long) {
    val xTwips = request.getInt(LibreOfficeWorkerProtocol.X_TWIPS, -1)
    val yTwips = request.getInt(LibreOfficeWorkerProtocol.Y_TWIPS, -1)
    require(xTwips >= 0 && yTwips >= 0)
    val payload = session(request).selectTextAt(xTwips, yTwips)
    require(payload.size <= LibreOfficeWorkerProtocol.MAXIMUM_PAYLOAD_BYTES)
    sendSuccess(callback, requestId) { putByteArray(LibreOfficeWorkerProtocol.PAYLOAD, payload) }
  }

  private fun activateLinkAt(request: Bundle, callback: Messenger, requestId: Long) {
    val xTwips = request.getInt(LibreOfficeWorkerProtocol.X_TWIPS, -1)
    val yTwips = request.getInt(LibreOfficeWorkerProtocol.Y_TWIPS, -1)
    require(xTwips >= 0 && yTwips >= 0)
    val payload = session(request).activateLinkAt(xTwips, yTwips)
    require(payload.size <= LibreOfficeWorkerProtocol.MAXIMUM_HYPERLINK_BYTES)
    sendSuccess(callback, requestId) { putByteArray(LibreOfficeWorkerProtocol.PAYLOAD, payload) }
  }

  private fun presentationQuery(request: Bundle, callback: Messenger, requestId: Long, notesQuery: Boolean) {
    val part = request.getInt(LibreOfficeWorkerProtocol.PART, -1)
    @Suppress("DEPRECATION")
    val notes = request.get(LibreOfficeWorkerProtocol.NOTES_MODE)
    require(notes is Boolean) { "The presentation mode flag must be Boolean." }
    val backend = session(request)
    require(part in 0 until backend.info.partCount)
    val result = if (notesQuery) {
      val current = request.getInt(LibreOfficeWorkerProtocol.CURRENT_PART, -1)
      require(current in 0 until backend.info.partCount)
      backend.presentationNotes(part, current, notes)
    } else {
      val x = request.getInt(LibreOfficeWorkerProtocol.X_TWIPS, -1)
      val y = request.getInt(LibreOfficeWorkerProtocol.Y_TWIPS, -1)
      require(x >= 0 && y >= 0)
      backend.presentationPoint(part, notes, x, y)
    }
    sendSuccess(callback, requestId) {
      putInt(LibreOfficeWorkerProtocol.PRESENTATION_STATUS, result.status.ordinal)
      putInt(LibreOfficeWorkerProtocol.PRESENTATION_TARGET, result.targetPart)
      putInt(LibreOfficeWorkerProtocol.PRESENTATION_NEXT, result.nextPart)
      putString(LibreOfficeWorkerProtocol.PRESENTATION_URI, result.uri)
      putString(LibreOfficeWorkerProtocol.PRESENTATION_TEXT, result.text)
    }
  }

  private fun clearSelection(request: Bundle, callback: Messenger, requestId: Long) {
    session(request).clearSelection()
    sendSuccess(callback, requestId)
  }

  private fun activateLinkOnPart(request: Bundle, callback: Messenger, requestId: Long) {
    val xTwips = request.getInt(LibreOfficeWorkerProtocol.X_TWIPS, -1)
    val yTwips = request.getInt(LibreOfficeWorkerProtocol.Y_TWIPS, -1)
    val part = request.getInt(LibreOfficeWorkerProtocol.PART, -1)
    require(xTwips >= 0 && yTwips >= 0 && part >= 0)
    @Suppress("DEPRECATION")
    val notes = request.get(LibreOfficeWorkerProtocol.NOTES_MODE)
    require(notes is Boolean) { "The Notes mode flag must be Boolean." }
    val activation = session(request).activateLinkOnPart(
      xTwips, yTwips, part, notes
    )
    require(activation.payload.size <= LibreOfficeWorkerProtocol.MAXIMUM_HYPERLINK_BYTES)
    sendSuccess(callback, requestId) {
      putByteArray(LibreOfficeWorkerProtocol.PAYLOAD, activation.payload)
      putLongArray(LibreOfficeWorkerProtocol.INFO, activation.info.toLongArray())
    }
  }

  private fun renderTile(request: Bundle, callback: Messenger, requestId: Long) {
    val pixelWidth = request.getInt(LibreOfficeWorkerProtocol.PIXEL_WIDTH)
    val pixelHeight = request.getInt(LibreOfficeWorkerProtocol.PIXEL_HEIGHT)
    require(pixelWidth in 1..LibreOfficeWorkerProtocol.MAXIMUM_BITMAP_DIMENSION)
    require(pixelHeight in 1..LibreOfficeWorkerProtocol.MAXIMUM_BITMAP_DIMENSION)
    require(pixelWidth.toLong() * pixelHeight <= LibreOfficeWorkerProtocol.MAXIMUM_BITMAP_PIXELS)
    val backend = session(request)
    val part = request.getInt(LibreOfficeWorkerProtocol.PART, -1)
    val xTwips = request.getInt(LibreOfficeWorkerProtocol.X_TWIPS, -1)
    val yTwips = request.getInt(LibreOfficeWorkerProtocol.Y_TWIPS, -1)
    val widthTwips = request.getInt(LibreOfficeWorkerProtocol.WIDTH_TWIPS)
    val heightTwips = request.getInt(LibreOfficeWorkerProtocol.HEIGHT_TWIPS)
    require(part in 0 until backend.info.partCount)
    require(xTwips >= 0 && yTwips >= 0 && widthTwips > 0 && heightTwips > 0)
    val bitmap = backend.renderTile(
      part,
      pixelWidth,
      pixelHeight,
      xTwips,
      yTwips,
      widthTwips,
      heightTwips
    )
    require(bitmap.width == pixelWidth && bitmap.height == pixelHeight)
    require(bitmap.byteCount <= LibreOfficeWorkerProtocol.MAXIMUM_BITMAP_BYTES)
    sendBitmap(callback, successBundle(requestId), bitmap)
  }

  private fun trimMemory(request: Bundle, callback: Messenger, requestId: Long) {
    session(request).trimMemory()
    sendSuccess(callback, requestId)
  }

  private fun close(request: Bundle, callback: Messenger, requestId: Long) {
    request.getString(LibreOfficeWorkerProtocol.SESSION_ID)?.let { sessionId ->
      sessions.remove(sessionId)?.close()
    }
    sendSuccess(callback, requestId)
  }

  private fun session(request: Bundle): LibreOfficeDocumentBackend {
    val sessionId = request.getString(LibreOfficeWorkerProtocol.SESSION_ID)
      ?: throw IllegalArgumentException("Missing Office renderer session.")
    return sessions[sessionId] ?: throw IllegalStateException("Office renderer session is closed.")
  }

  private fun createEngine(): LibreOfficeEngine {
    val temporaryDirectory = File(cacheDir, DECRYPTED_SOURCE_DIRECTORY_NAME)
    check(!temporaryDirectory.exists() || temporaryDirectory.deleteRecursively()) {
      "Unable to clear abandoned Office renderer temporary files."
    }
    check(temporaryDirectory.mkdirs() && temporaryDirectory.isDirectory) {
      "Unable to create the Office renderer temporary directory."
    }
    val officeHandle = LibreOfficeKitBootstrap.initialize(this).getOrThrow()
    return LibreOfficeEngine.create(
      officeHandle,
      temporaryDirectory.absolutePath,
      LibreOfficeWorkerProtocol.MAXIMUM_BITMAP_BYTES.toLong(),
      LibreOfficeWorkerProtocol.MAXIMUM_SOURCE_BYTES,
      LibreOfficeWorkerProtocol.MAXIMUM_DECRYPTION_TIME_MILLISECONDS
    )
  }

  private fun LibreOfficeDocumentInfo.toLongArray() = longArrayOf(
    kind.ordinal.toLong(),
    partCount.toLong(),
    pageCount.toLong(),
    currentPart.toLong(),
    widthTwips,
    heightTwips,
    pixelFormat.toLong()
  )

  private fun sendBitmap(callback: Messenger, result: Bundle, bitmap: Bitmap) {
    result.putInt(LibreOfficeWorkerProtocol.BITMAP_WIDTH, bitmap.width)
    result.putInt(LibreOfficeWorkerProtocol.BITMAP_HEIGHT, bitmap.height)
    result.putInt(LibreOfficeWorkerProtocol.BITMAP_BYTES, bitmap.byteCount)
    if (Build.VERSION.SDK_INT >= 27 && sendSharedBitmap(callback, result, bitmap)) return
    val pipe = ParcelFileDescriptor.createPipe()
    val readSide = pipe[0]
    val writeSide = pipe[1]
    result.putParcelable(LibreOfficeWorkerProtocol.BITMAP_PIPE, readSide)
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
  private fun sendSharedBitmap(
    callback: Messenger,
    result: Bundle,
    bitmap: Bitmap
  ): Boolean {
    val memory = runCatching {
      SharedMemory.create("nitro-file-viewer-office", bitmap.byteCount)
    }.getOrNull() ?: return false
    return try {
      val buffer = memory.mapReadWrite()
      try {
        bitmap.copyPixelsToBuffer(buffer)
      } finally {
        SharedMemory.unmap(buffer)
      }
      memory.setProtect(OsConstants.PROT_READ)
      result.putParcelable(LibreOfficeWorkerProtocol.BITMAP_SHARED_MEMORY, memory)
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
  ) = send(callback, successBundle(requestId).apply(populate))

  private fun successBundle(requestId: Long) = Bundle().apply {
    putLong(LibreOfficeWorkerProtocol.REQUEST_ID, requestId)
    putBoolean(LibreOfficeWorkerProtocol.SUCCESS, true)
  }

  private fun sendError(
    callback: Messenger,
    requestId: Long,
    code: String,
    message: String
  ) = send(callback, Bundle().apply {
    putLong(LibreOfficeWorkerProtocol.REQUEST_ID, requestId)
    putBoolean(LibreOfficeWorkerProtocol.SUCCESS, false)
    putString(LibreOfficeWorkerProtocol.ERROR_CODE, code)
    putString(LibreOfficeWorkerProtocol.ERROR_MESSAGE, message)
  })

  private fun send(callback: Messenger, result: Bundle) {
    runCatching {
      callback.send(Message.obtain(null, LibreOfficeWorkerProtocol.RESULT).apply { data = result })
    }
  }

  private fun safeErrorMessage(code: String): String = when (code) {
    LibreOfficeWorkerProtocol.ERROR_PASSWORD_REQUIRED -> "The document requires a password."
    LibreOfficeWorkerProtocol.ERROR_PASSWORD_REJECTED -> "The document password was not accepted."
    LibreOfficeWorkerProtocol.ERROR_UNSUPPORTED_ENCRYPTION ->
      "The document uses an unsupported encryption scheme."
    LibreOfficeWorkerProtocol.ERROR_ENCRYPTED_DOCUMENT_UNSUPPORTED ->
      "The document uses unsupported document encryption or rights management."
    LibreOfficeWorkerProtocol.ERROR_TILE_LIMIT -> "A rendered document tile exceeded the configured memory limit."
    LibreOfficeWorkerProtocol.ERROR_SECURITY_LIMIT -> "The Office renderer exceeded a security limit."
    LibreOfficeWorkerProtocol.ERROR_CELL_LIMIT ->
      "The decrypted workbook exceeds a configured worksheet or cell limit."
    LibreOfficeWorkerProtocol.ERROR_CORRUPTED -> "The document is corrupted or unsupported."
    LibreOfficeWorkerProtocol.ERROR_TIMEOUT -> "Office document preprocessing timed out."
    else -> "The Office renderer operation failed."
  }

  private fun boundedText(value: String, maximumCharacters: Int): String =
    value.asSequence()
      .filter { character -> character == '\t' || !character.isISOControl() }
      .take(maximumCharacters)
      .joinToString("")

  private companion object {
    const val DECRYPTED_SOURCE_DIRECTORY_NAME =
      "nitro-file-viewer-libreoffice-decrypted"
    const val PART_DESCRIPTOR_FIELD_COUNT = 5
  }
}
