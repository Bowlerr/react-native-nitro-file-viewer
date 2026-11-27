package com.margelo.nitro.nitrofileviewer

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.Message
import android.os.Messenger
import android.os.ParcelFileDescriptor
import android.os.Process
import android.os.SharedMemory
import androidx.core.graphics.createBitmap
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.nio.charset.StandardCharsets
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutionException
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

internal const val LIBREOFFICE_CLOSE_WORKERS = 1
internal const val LIBREOFFICE_CLOSE_QUEUE_CAPACITY =
  LibreOfficeWorkerProtocol.MAXIMUM_SESSIONS * 2

internal fun shouldTerminateLibreOfficeWorkerOnTimeout(operation: Int): Boolean =
  operation != LibreOfficeWorkerProtocol.CLOSE

internal fun createLibreOfficeCloseExecutor(): ThreadPoolExecutor = ThreadPoolExecutor(
  LIBREOFFICE_CLOSE_WORKERS,
  LIBREOFFICE_CLOSE_WORKERS,
  0L,
  TimeUnit.MILLISECONDS,
  ArrayBlockingQueue(LIBREOFFICE_CLOSE_QUEUE_CAPACITY),
  { runnable -> Thread(runnable, "NitroFileViewer-LOK-Close") },
  ThreadPoolExecutor.AbortPolicy()
)

internal class RemoteLibreOfficeDocumentBackend private constructor(
  context: Context,
  private val processingTimeoutMilliseconds: Long,
  private val renderingTimeoutMilliseconds: Long
) : LibreOfficeDocumentBackend {
  private val applicationContext = context.applicationContext
  private val callbackThread = HandlerThread("NitroFileViewerOfficeClient").apply { start() }
  private val callbackHandler = Handler(callbackThread.looper) { message ->
    if (message.what != LibreOfficeWorkerProtocol.RESULT) return@Handler true
    val result = Bundle(message.data).apply {
      classLoader = RemoteLibreOfficeDocumentBackend::class.java.classLoader
    }
    pending.remove(result.getLong(LibreOfficeWorkerProtocol.REQUEST_ID))?.complete(result)
    true
  }
  private val callbackMessenger = Messenger(callbackHandler)
  private val connected = CompletableFuture<Unit>()
  private val pending = ConcurrentHashMap<Long, CompletableFuture<Bundle>>()
  private val nextRequestId = AtomicLong(1)
  private val terminated = AtomicBoolean(false)
  @Volatile private var remote: Messenger? = null
  @Volatile private var bound = false
  @Volatile private var sessionId = ""
  @Volatile private var remoteProcessId = -1
  @Volatile private var documentInfo: LibreOfficeDocumentInfo? = null

  private val connection = object : ServiceConnection {
    override fun onServiceConnected(name: ComponentName, service: IBinder) {
      remote = Messenger(service)
      connected.complete(Unit)
    }

    override fun onServiceDisconnected(name: ComponentName) {
      failConnection(LibreOfficeWorkerDisconnectedException("The Office worker disconnected."))
    }

    override fun onBindingDied(name: ComponentName) {
      failConnection(LibreOfficeWorkerDisconnectedException("The Office worker process died."))
    }

    override fun onNullBinding(name: ComponentName) {
      failConnection(LibreOfficeWorkerDisconnectedException("The Office worker returned no binder."))
    }
  }

  override val info: LibreOfficeDocumentInfo
    get() = documentInfo ?: throw LibreOfficeWorkerProtocolException(
      "The Office worker did not return document metadata."
    )

  override fun setPart(part: Int) {
    val result = sessionRequest(LibreOfficeWorkerProtocol.SET_PART, processingTimeoutMilliseconds) {
      putInt(LibreOfficeWorkerProtocol.PART, part)
    }
    documentInfo = decodeInfo(result)
  }

  override fun setPartMode(notes: Boolean) {
    val result = sessionRequest(
      LibreOfficeWorkerProtocol.SET_PART_MODE,
      processingTimeoutMilliseconds
    ) {
      putBoolean(LibreOfficeWorkerProtocol.NOTES_MODE, notes)
    }
    documentInfo = decodeInfo(result)
  }

  override fun setPartModeOnPart(part: Int, notes: Boolean): LibreOfficeDocumentInfo {
    val result = sessionRequest(
      LibreOfficeWorkerProtocol.SET_PART_MODE_ON_PART, processingTimeoutMilliseconds
    ) {
      putInt(LibreOfficeWorkerProtocol.PART, part)
      putBoolean(LibreOfficeWorkerProtocol.NOTES_MODE, notes)
    }
    val next = decodeInfo(result)
    require(next.kind == LibreOfficeDocumentKind.PRESENTATION && next.currentPart == part) {
      "The Office worker did not verify the requested Notes slide."
    }
    documentInfo = next
    return next
  }

  override fun partName(part: Int): String = sessionRequest(
    LibreOfficeWorkerProtocol.PART_NAME,
    processingTimeoutMilliseconds
  ) {
    putInt(LibreOfficeWorkerProtocol.PART, part)
  }.getString(LibreOfficeWorkerProtocol.PART_NAME_VALUE).orEmpty()
    .take(LibreOfficeWorkerProtocol.MAXIMUM_PART_NAME_CHARACTERS)

  override fun partInfo(part: Int): LibreOfficePartInfo = sessionRequest(
    LibreOfficeWorkerProtocol.PART_INFO,
    processingTimeoutMilliseconds
  ) {
    putInt(LibreOfficeWorkerProtocol.PART, part)
  }.getLongArray(LibreOfficeWorkerProtocol.PART_INFO_VALUE)?.let(
    LibreOfficePartInfo::fromNative
  ) ?: throw LibreOfficeWorkerProtocolException(
    "The Office worker returned no part metadata."
  )

  override fun partDescriptors(start: Int, count: Int): List<LibreOfficePartDescriptor> {
    val documentInfo = info
    require(start >= 0 && count >= 0 && start <= documentInfo.partCount)
    require(count <= documentInfo.partCount - start)
    if (count == 0) return emptyList()
    val maximumBatch = libreOfficePartMetadataBatchSize(documentInfo.kind)
    val descriptors = ArrayList<LibreOfficePartDescriptor>(count)
    var batchStart = start
    val end = start + count
    while (batchStart < end) {
      val batchCount = minOf(maximumBatch, end - batchStart)
      val result = sessionRequest(
        LibreOfficeWorkerProtocol.PART_DESCRIPTORS,
        processingTimeoutMilliseconds
      ) {
        putInt(LibreOfficeWorkerProtocol.PART_START, batchStart)
        putInt(LibreOfficeWorkerProtocol.PART_COUNT, batchCount)
      }
      val values = result.getLongArray(LibreOfficeWorkerProtocol.PART_INFOS)
        ?: throw LibreOfficeWorkerProtocolException(
          "The Office worker returned no batched part metadata."
        )
      require(values.size == batchCount * PART_DESCRIPTOR_FIELD_COUNT)
      val names = result.getStringArrayList(LibreOfficeWorkerProtocol.PART_NAMES)
      if (documentInfo.kind == LibreOfficeDocumentKind.SPREADSHEET) {
        require(names?.size == batchCount)
      }
      repeat(batchCount) { index ->
        val offset = index * PART_DESCRIPTOR_FIELD_COUNT
        require(values[offset] in 0L..1L && values[offset + 1] in 0L..1L)
        require(values[offset + 2] in 0..Int.MAX_VALUE.toLong())
        require(values[offset + 3] in Int.MIN_VALUE.toLong()..Int.MAX_VALUE.toLong())
        val enginePart = values[offset + 4]
        require(enginePart == (batchStart + index).toLong())
        val fallback = if (documentInfo.kind == LibreOfficeDocumentKind.SPREADSHEET) {
          "Sheet ${enginePart + 1}"
        } else {
          "Slide ${enginePart + 1}"
        }
        descriptors += LibreOfficePartDescriptor(
          enginePart = enginePart.toInt(),
          name = names?.get(index)
            ?.take(LibreOfficeWorkerProtocol.MAXIMUM_PART_NAME_CHARACTERS)
            ?.takeIf(String::isNotEmpty)
            ?: fallback,
          visible = values[offset] == 1L,
          rightToLeft = values[offset + 1] == 1L,
          masterPageCount = values[offset + 2].toInt(),
          mode = values[offset + 3].toInt()
        )
      }
      batchStart += batchCount
    }
    return descriptors
  }

  override fun pageRectangle(page: Int): LongArray = sessionRequest(
    LibreOfficeWorkerProtocol.PAGE_RECTANGLE,
    processingTimeoutMilliseconds
  ) {
    putInt(LibreOfficeWorkerProtocol.PAGE, page)
  }.getLongArray(LibreOfficeWorkerProtocol.RECTANGLE)?.also {
    require(it.size == 4)
  } ?: throw LibreOfficeWorkerProtocolException("The Office worker returned no page rectangle.")

  override fun search(query: String, allTables: Boolean): ByteArray = sessionRequest(
    LibreOfficeWorkerProtocol.SEARCH,
    processingTimeoutMilliseconds
  ) {
    putString(
      LibreOfficeWorkerProtocol.QUERY,
      query.take(LibreOfficeWorkerProtocol.MAXIMUM_QUERY_CHARACTERS)
    )
    putBoolean(LibreOfficeWorkerProtocol.ALL_TABLES, allTables)
  }.boundedPayload()

  override fun clearSearch() {
    sessionRequest(LibreOfficeWorkerProtocol.CLEAR_SEARCH, processingTimeoutMilliseconds) {}
  }

  override fun selectCellReference(reference: String, allowRange: Boolean): ByteArray =
    sessionRequest(
      LibreOfficeWorkerProtocol.SELECT_CELL_REFERENCE,
      processingTimeoutMilliseconds
    ) {
      putString(
        LibreOfficeWorkerProtocol.REFERENCE,
        reference.take(LibreOfficeWorkerProtocol.MAXIMUM_REFERENCE_CHARACTERS)
      )
      putBoolean(LibreOfficeWorkerProtocol.ALLOW_RANGE, allowRange)
    }.boundedPayload()

  override fun selectCellAt(xTwips: Int, yTwips: Int): ByteArray = sessionRequest(
    LibreOfficeWorkerProtocol.SELECT_CELL_AT,
    processingTimeoutMilliseconds
  ) {
    putInt(LibreOfficeWorkerProtocol.X_TWIPS, xTwips)
    putInt(LibreOfficeWorkerProtocol.Y_TWIPS, yTwips)
  }.boundedPayload()

  override fun selectTextAt(xTwips: Int, yTwips: Int): ByteArray = sessionRequest(
    LibreOfficeWorkerProtocol.SELECT_TEXT_AT,
    processingTimeoutMilliseconds
  ) {
    putInt(LibreOfficeWorkerProtocol.X_TWIPS, xTwips)
    putInt(LibreOfficeWorkerProtocol.Y_TWIPS, yTwips)
  }.boundedPayload()

  override fun activateLinkAt(xTwips: Int, yTwips: Int): ByteArray = sessionRequest(
    LibreOfficeWorkerProtocol.ACTIVATE_LINK_AT,
    processingTimeoutMilliseconds
  ) {
    putInt(LibreOfficeWorkerProtocol.X_TWIPS, xTwips)
    putInt(LibreOfficeWorkerProtocol.Y_TWIPS, yTwips)
  }.boundedPayload().also {
    require(it.size <= LibreOfficeWorkerProtocol.MAXIMUM_HYPERLINK_BYTES)
  }

  override fun presentationPoint(part: Int, notes: Boolean, x: Int, y: Int): LibreOfficePresentationQuery {
    val response = sessionRequest(LibreOfficeWorkerProtocol.PRESENTATION_POINT, processingTimeoutMilliseconds) {
      putInt(LibreOfficeWorkerProtocol.PART, part)
      putBoolean(LibreOfficeWorkerProtocol.NOTES_MODE, notes)
      putInt(LibreOfficeWorkerProtocol.X_TWIPS, x)
      putInt(LibreOfficeWorkerProtocol.Y_TWIPS, y)
    }
    return decodePresentationQuery(response, part, false)
  }

  override fun presentationNotes(part: Int, currentPart: Int, notes: Boolean): LibreOfficePresentationQuery {
    val response = sessionRequest(LibreOfficeWorkerProtocol.PRESENTATION_NOTES, processingTimeoutMilliseconds) {
      putInt(LibreOfficeWorkerProtocol.PART, part)
      putInt(LibreOfficeWorkerProtocol.CURRENT_PART, currentPart)
      putBoolean(LibreOfficeWorkerProtocol.NOTES_MODE, notes)
    }
    return decodePresentationQuery(response, part, true)
  }

  private fun decodePresentationQuery(response: Bundle, part: Int, notes: Boolean): LibreOfficePresentationQuery {
    @Suppress("DEPRECATION")
    return runCatching {
      LibreOfficePresentationQuery.fromWire(
        response.get(LibreOfficeWorkerProtocol.PRESENTATION_STATUS), response.get(LibreOfficeWorkerProtocol.PRESENTATION_TARGET),
        response.get(LibreOfficeWorkerProtocol.PRESENTATION_NEXT), response.get(LibreOfficeWorkerProtocol.PRESENTATION_URI),
        response.get(LibreOfficeWorkerProtocol.PRESENTATION_TEXT), part, info.partCount, notes)
    }.getOrElse { throw LibreOfficeWorkerProtocolException("The Office worker returned an invalid presentation query.") }
  }

  override fun clearSelection() {
    sessionRequest(LibreOfficeWorkerProtocol.CLEAR_SELECTION, processingTimeoutMilliseconds) {}
  }

  override fun activateLinkOnPart(
    xTwips: Int,
    yTwips: Int,
    part: Int,
    notes: Boolean
  ): LibreOfficeLinkActivation {
    val result = sessionRequest(
      LibreOfficeWorkerProtocol.ACTIVATE_LINK_ON_PART, processingTimeoutMilliseconds
    ) {
      putInt(LibreOfficeWorkerProtocol.X_TWIPS, xTwips)
      putInt(LibreOfficeWorkerProtocol.Y_TWIPS, yTwips)
      putInt(LibreOfficeWorkerProtocol.PART, part)
      putBoolean(LibreOfficeWorkerProtocol.NOTES_MODE, notes)
    }
    val payload = result.getByteArray(LibreOfficeWorkerProtocol.PAYLOAD)
      ?: throw LibreOfficeWorkerProtocolException("The Office worker returned no hyperlink result.")
    require(payload.size <= LibreOfficeWorkerProtocol.MAXIMUM_HYPERLINK_BYTES)
    if (payload.isNotEmpty()) {
      StandardCharsets.UTF_8.newDecoder()
        .onMalformedInput(CodingErrorAction.REPORT)
        .onUnmappableCharacter(CodingErrorAction.REPORT)
        .decode(ByteBuffer.wrap(payload))
    }
    val actual = decodeInfo(result)
    documentInfo = actual
    return LibreOfficeLinkActivation(payload, actual)
  }

  override fun renderTile(
    part: Int,
    pixelWidth: Int,
    pixelHeight: Int,
    xTwips: Int,
    yTwips: Int,
    widthTwips: Int,
    heightTwips: Int
  ): Bitmap = decodeBitmap(
    sessionRequest(LibreOfficeWorkerProtocol.RENDER_TILE, renderingTimeoutMilliseconds) {
      putInt(LibreOfficeWorkerProtocol.PART, part)
      putInt(LibreOfficeWorkerProtocol.PIXEL_WIDTH, pixelWidth)
      putInt(LibreOfficeWorkerProtocol.PIXEL_HEIGHT, pixelHeight)
      putInt(LibreOfficeWorkerProtocol.X_TWIPS, xTwips)
      putInt(LibreOfficeWorkerProtocol.Y_TWIPS, yTwips)
      putInt(LibreOfficeWorkerProtocol.WIDTH_TWIPS, widthTwips)
      putInt(LibreOfficeWorkerProtocol.HEIGHT_TWIPS, heightTwips)
    }
  )

  override fun trimMemory() {
    sessionRequest(LibreOfficeWorkerProtocol.TRIM_MEMORY, processingTimeoutMilliseconds) {}
  }

  override fun close() {
    if (!terminated.compareAndSet(false, true)) return
    val closingSession = sessionId
    sessionId = ""
    if (closingSession.isEmpty() || remote == null) {
      releaseBinding()
      return
    }
    try {
      closeExecutor.execute {
        runCatching {
          request(
            LibreOfficeWorkerProtocol.CLOSE,
            minOf(processingTimeoutMilliseconds, 2_000L),
            false
          ) {
            putString(LibreOfficeWorkerProtocol.SESSION_ID, closingSession)
          }
        }
        releaseBinding()
      }
    } catch (_: RejectedExecutionException) {
      // Never retain an unbounded chain of closed backends. A best-effort
      // one-way CLOSE lets the worker dispose the session without making the
      // caller wait; unbinding still guarantees process cleanup when this is
      // the final client.
      sendCloseWithoutWaiting(closingSession)
      releaseBinding()
    }
  }

  private fun sendCloseWithoutWaiting(closingSession: String) {
    val service = remote ?: return
    val requestId = nextRequestId.getAndIncrement()
    runCatching {
      service.send(Message.obtain(null, LibreOfficeWorkerProtocol.CLOSE).apply {
        replyTo = callbackMessenger
        data = Bundle().apply {
          putLong(LibreOfficeWorkerProtocol.REQUEST_ID, requestId)
          putInt(LibreOfficeWorkerProtocol.OPERATION, LibreOfficeWorkerProtocol.CLOSE)
          putString(LibreOfficeWorkerProtocol.SESSION_ID, closingSession)
        }
      })
    }
  }

  private fun bindAndOpen(
    sourceUri: String,
    password: ByteArray?,
    hasPassword: Boolean,
    maxWorksheetCount: Int,
    maxRowCount: Int,
    maxColumnCount: Int,
    maxPopulatedCells: Int,
    maxDecompressedSizeBytes: Long,
    maxRelationshipCount: Int
  ) {
    require(sourceUri.length in 1..LibreOfficeWorkerProtocol.MAXIMUM_URI_CHARACTERS)
    require(password == null || password.size <= LibreOfficeWorkerProtocol.MAXIMUM_PASSWORD_BYTES)
    val didBind = applicationContext.bindService(
      Intent(applicationContext, LibreOfficeWorkerService::class.java),
      connection,
      Context.BIND_AUTO_CREATE
    )
    if (!didBind) {
      callbackThread.quitSafely()
      throw LibreOfficeWorkerDisconnectedException("Android could not bind the Office worker.")
    }
    bound = true
    try {
      connected.get(processingTimeoutMilliseconds, TimeUnit.MILLISECONDS)
      val result = request(LibreOfficeWorkerProtocol.OPEN, processingTimeoutMilliseconds, true) {
        putString(LibreOfficeWorkerProtocol.SOURCE_URI, sourceUri)
        password?.let { putByteArray(LibreOfficeWorkerProtocol.PASSWORD_BYTES, it) }
        putBoolean(LibreOfficeWorkerProtocol.HAS_PASSWORD, hasPassword)
        putInt(LibreOfficeWorkerProtocol.MAX_WORKSHEET_COUNT, maxWorksheetCount)
        putInt(LibreOfficeWorkerProtocol.MAX_ROW_COUNT, maxRowCount)
        putInt(LibreOfficeWorkerProtocol.MAX_COLUMN_COUNT, maxColumnCount)
        putInt(LibreOfficeWorkerProtocol.MAX_POPULATED_CELLS, maxPopulatedCells)
        putLong(LibreOfficeWorkerProtocol.MAX_DECOMPRESSED_SIZE_BYTES, maxDecompressedSizeBytes)
        putInt(LibreOfficeWorkerProtocol.MAX_RELATIONSHIP_COUNT, maxRelationshipCount)
        putLong(LibreOfficeWorkerProtocol.MAX_PROCESSING_TIME_MILLISECONDS, processingTimeoutMilliseconds)
      }
      sessionId = result.getString(LibreOfficeWorkerProtocol.SESSION_ID)
        ?: throw LibreOfficeWorkerProtocolException("The Office worker returned no session.")
      remoteProcessId = result.getInt(LibreOfficeWorkerProtocol.PROCESS_ID, -1)
      require(remoteProcessId > 0 && remoteProcessId != Process.myPid())
      documentInfo = decodeInfo(result)
    } catch (error: TimeoutException) {
      // request() already handled its own timeout. Only a
      // connection timeout reaches this catch while the binding is still live.
      if (bound) {
        terminateWorker()
      }
      throw LibreOfficeWorkerTimeoutException("Opening the Office worker exceeded maxProcessingTimeMs.")
    } catch (error: ExecutionException) {
      releaseBinding()
      val cause = error.cause
      if (cause is LibreOfficeWorkerException) throw cause
      throw LibreOfficeWorkerDisconnectedException("The Office worker failed before connecting.")
    } catch (error: Throwable) {
      releaseBinding()
      throw error
    }
  }

  private fun sessionRequest(
    operation: Int,
    timeoutMilliseconds: Long,
    populate: Bundle.() -> Unit
  ): Bundle = request(operation, timeoutMilliseconds, true) {
    putString(LibreOfficeWorkerProtocol.SESSION_ID, sessionId)
    populate()
  }

  private fun request(
    operation: Int,
    timeoutMilliseconds: Long,
    enforceOpen: Boolean,
    populate: Bundle.() -> Unit
  ): Bundle {
    if (enforceOpen) {
      check(!terminated.get() && (sessionId.isNotEmpty() || operation == LibreOfficeWorkerProtocol.OPEN))
    }
    val service = remote ?: throw LibreOfficeWorkerDisconnectedException(
      "The Office worker is unavailable."
    )
    val requestId = nextRequestId.getAndIncrement()
    val future = CompletableFuture<Bundle>()
    pending[requestId] = future
    val message = Message.obtain(null, operation).apply {
      replyTo = callbackMessenger
      data = Bundle().apply {
        putLong(LibreOfficeWorkerProtocol.REQUEST_ID, requestId)
        putInt(LibreOfficeWorkerProtocol.OPERATION, operation)
        populate()
      }
    }
    try {
      service.send(message)
      val result = future.get(timeoutMilliseconds.coerceAtLeast(1), TimeUnit.MILLISECONDS)
      if (!result.getBoolean(LibreOfficeWorkerProtocol.SUCCESS)) throw decodeError(result)
      return result
    } catch (error: TimeoutException) {
      // CLOSE is best-effort and can be queued behind an in-flight render. A
      // newer viewer may already share this worker by the time its short close
      // deadline expires, so killing the process here would destroy that
      // unrelated active session. Releasing this binding lets Android stop the
      // worker when it is truly the final client; operational timeouts still
      // fail closed by terminating the worker.
      if (shouldTerminateLibreOfficeWorkerOnTimeout(operation)) terminateWorker()
      throw LibreOfficeWorkerTimeoutException("The Office worker operation timed out.")
    } catch (error: ExecutionException) {
      val cause = error.cause
      if (cause is LibreOfficeWorkerException) throw cause
      throw LibreOfficeWorkerDisconnectedException("The Office worker operation was interrupted.")
    } finally {
      pending.remove(requestId)
    }
  }

  private fun decodeInfo(result: Bundle): LibreOfficeDocumentInfo {
    val values = result.getLongArray(LibreOfficeWorkerProtocol.INFO)
      ?: throw LibreOfficeWorkerProtocolException("The Office worker returned no metadata.")
    require(values.size == 7)
    require(values[0] in 0 until LibreOfficeDocumentKind.entries.size)
    require(values[1] in 1..Int.MAX_VALUE.toLong())
    require(values[2] in 0..Int.MAX_VALUE.toLong())
    require(values[3] in 0 until values[1])
    require(values[4] > 0 && values[5] > 0)
    require(values[6] in 0..1)
    documentInfo?.let { opened ->
      require(values[0] == opened.kind.ordinal.toLong() && values[1] == opened.partCount.toLong()) {
        "The Office worker changed the opened document identity."
      }
    }
    return LibreOfficeDocumentInfo.fromNative(values)
  }

  private fun Bundle.boundedPayload(): ByteArray =
    (getByteArray(LibreOfficeWorkerProtocol.PAYLOAD) ?: byteArrayOf()).also {
      require(it.size <= LibreOfficeWorkerProtocol.MAXIMUM_PAYLOAD_BYTES)
    }

  private fun decodeBitmap(result: Bundle): Bitmap {
    val width = result.getInt(LibreOfficeWorkerProtocol.BITMAP_WIDTH)
    val height = result.getInt(LibreOfficeWorkerProtocol.BITMAP_HEIGHT)
    val byteCount = result.getInt(LibreOfficeWorkerProtocol.BITMAP_BYTES)
    require(width in 1..LibreOfficeWorkerProtocol.MAXIMUM_BITMAP_DIMENSION)
    require(height in 1..LibreOfficeWorkerProtocol.MAXIMUM_BITMAP_DIMENSION)
    require(width.toLong() * height <= LibreOfficeWorkerProtocol.MAXIMUM_BITMAP_PIXELS)
    require(byteCount in 1..LibreOfficeWorkerProtocol.MAXIMUM_BITMAP_BYTES)
    require(byteCount.toLong() == width.toLong() * height * 4L)
    if (Build.VERSION.SDK_INT >= 27) {
      result.parcelable<SharedMemory>(LibreOfficeWorkerProtocol.BITMAP_SHARED_MEMORY)?.let { memory ->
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
    val pipe = result.parcelable<ParcelFileDescriptor>(LibreOfficeWorkerProtocol.BITMAP_PIPE)
      ?: throw LibreOfficeWorkerProtocolException("The Office worker returned no bitmap transport.")
    pipe.use {
      val bitmap = BitmapFactory.decodeFileDescriptor(it.fileDescriptor)
        ?: throw LibreOfficeWorkerProtocolException("The Office worker bitmap could not be decoded.")
      if (bitmap.width != width || bitmap.height != height ||
          bitmap.byteCount > LibreOfficeWorkerProtocol.MAXIMUM_BITMAP_BYTES) {
        bitmap.recycle()
        throw LibreOfficeWorkerProtocolException("The Office worker bitmap metadata is inconsistent.")
      }
      return bitmap
    }
  }

  private fun decodeError(result: Bundle): LibreOfficeWorkerException {
    val message = result.getString(LibreOfficeWorkerProtocol.ERROR_MESSAGE).orEmpty()
    return when (result.getString(LibreOfficeWorkerProtocol.ERROR_CODE)) {
      LibreOfficeWorkerProtocol.ERROR_PASSWORD_REQUIRED ->
        LibreOfficeWorkerPasswordRequiredException(message)
      LibreOfficeWorkerProtocol.ERROR_PASSWORD_REJECTED ->
        LibreOfficeWorkerPasswordRejectedException(message)
      LibreOfficeWorkerProtocol.ERROR_UNSUPPORTED_ENCRYPTION ->
        LibreOfficeWorkerUnsupportedEncryptionException(message)
      LibreOfficeWorkerProtocol.ERROR_ENCRYPTED_DOCUMENT_UNSUPPORTED ->
        LibreOfficeWorkerUnsupportedEncryptedDocumentException(message)
      LibreOfficeWorkerProtocol.ERROR_TILE_LIMIT ->
        LibreOfficeWorkerTileLimitException(message)
      LibreOfficeWorkerProtocol.ERROR_SECURITY_LIMIT ->
        LibreOfficeWorkerSecurityLimitException(message)
      LibreOfficeWorkerProtocol.ERROR_CELL_LIMIT ->
        LibreOfficeWorkerCellLimitException(message)
      LibreOfficeWorkerProtocol.ERROR_CORRUPTED ->
        LibreOfficeWorkerCorruptedException(message)
      LibreOfficeWorkerProtocol.ERROR_TIMEOUT -> LibreOfficeWorkerTimeoutException(message)
      LibreOfficeWorkerProtocol.ERROR_BUSY -> LibreOfficeWorkerBusyException(message)
      else -> LibreOfficeWorkerProtocolException(
        message.ifEmpty { "The Office worker operation failed." }
      )
    }
  }

  private fun failConnection(error: LibreOfficeWorkerException) {
    remote = null
    connected.completeExceptionally(error)
    pending.values.forEach { it.completeExceptionally(error) }
    releaseBinding()
  }

  private fun terminateWorker() {
    val pid = remoteProcessId
    remoteProcessId = -1
    if (pid > 0 && pid != Process.myPid()) {
      runCatching { Process.killProcess(pid) }
    }
    failConnection(LibreOfficeWorkerTimeoutException("The Office worker was terminated."))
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

  @Suppress("DEPRECATION")
  private inline fun <reified T : android.os.Parcelable> Bundle.parcelable(key: String): T? =
    if (Build.VERSION.SDK_INT >= 33) getParcelable(key, T::class.java) else getParcelable(key)

  companion object {
    private const val PART_DESCRIPTOR_FIELD_COUNT = 5
    private val closeExecutor = createLibreOfficeCloseExecutor()

    fun open(
      context: Context,
      sourceUri: String,
      password: ByteArray?,
      hasPassword: Boolean,
      processingTimeoutMilliseconds: Long,
      renderingTimeoutMilliseconds: Long,
      maxWorksheetCount: Int,
      maxRowCount: Int,
      maxColumnCount: Int,
      maxPopulatedCells: Int,
      maxDecompressedSizeBytes: Long,
      maxRelationshipCount: Int
    ): RemoteLibreOfficeDocumentBackend {
      val backend = RemoteLibreOfficeDocumentBackend(
        context,
        processingTimeoutMilliseconds.coerceAtLeast(1),
        renderingTimeoutMilliseconds.coerceAtLeast(1)
      )
      backend.bindAndOpen(
        sourceUri,
        password,
        hasPassword,
        maxWorksheetCount,
        maxRowCount,
        maxColumnCount,
        maxPopulatedCells,
        maxDecompressedSizeBytes,
        maxRelationshipCount
      )
      return backend
    }
  }
}

internal sealed class LibreOfficeWorkerException(message: String) : Exception(message)
internal class LibreOfficeWorkerPasswordRequiredException(message: String) :
  LibreOfficeWorkerException(message)
internal class LibreOfficeWorkerPasswordRejectedException(message: String) :
  LibreOfficeWorkerException(message)
internal class LibreOfficeWorkerUnsupportedEncryptionException(message: String) :
  LibreOfficeWorkerException(message)
internal class LibreOfficeWorkerTileLimitException(message: String) :
  LibreOfficeWorkerException(message)
internal class LibreOfficeWorkerSecurityLimitException(message: String) :
  LibreOfficeWorkerException(message)
internal class LibreOfficeWorkerCellLimitException(message: String) :
  LibreOfficeWorkerException(message)
internal class LibreOfficeWorkerCorruptedException(message: String) :
  LibreOfficeWorkerException(message)
internal class LibreOfficeWorkerBusyException(message: String) : LibreOfficeWorkerException(message)
internal class LibreOfficeWorkerTimeoutException(message: String) : LibreOfficeWorkerException(message)
internal class LibreOfficeWorkerDisconnectedException(message: String) :
  LibreOfficeWorkerException(message)
internal class LibreOfficeWorkerProtocolException(message: String) : LibreOfficeWorkerException(message)
internal class LibreOfficeWorkerUnsupportedEncryptedDocumentException(message: String) :
  LibreOfficeWorkerException(message)
