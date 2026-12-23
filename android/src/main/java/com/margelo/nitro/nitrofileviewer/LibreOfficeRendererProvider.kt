package com.margelo.nitro.nitrofileviewer

import android.graphics.RectF
import android.content.ClipData
import android.content.ClipboardManager
import android.view.ActionMode
import android.view.Menu
import android.view.MenuItem
import com.facebook.react.uimanager.ThemedReactContext
import java.nio.CharBuffer
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.nio.charset.StandardCharsets
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference
import org.json.JSONObject

private const val PAGE_FRAME_BATCH = 64

private val libreOfficeFormats = setOf(
  "doc", "docx", "rtf", "odt",
  "xls", "xlsx", "ods",
  "ppt", "pptx", "pps", "ppsx", "odp"
)

internal const val LIBREOFFICE_OPEN_WORKERS = 2
internal const val LIBREOFFICE_OPEN_QUEUE_CAPACITY = 4

internal fun createLibreOfficeOpenExecutor(): ThreadPoolExecutor {
  val threadNumber = AtomicInteger(0)
  return ThreadPoolExecutor(
    LIBREOFFICE_OPEN_WORKERS,
    LIBREOFFICE_OPEN_WORKERS,
    0L,
    TimeUnit.MILLISECONDS,
    ArrayBlockingQueue(LIBREOFFICE_OPEN_QUEUE_CAPACITY),
    { runnable ->
      Thread(
        runnable,
        "NitroFileViewer-LOK-Open-${threadNumber.incrementAndGet()}"
      ).apply { priority = Thread.NORM_PRIORITY - 1 }
    },
    ThreadPoolExecutor.AbortPolicy()
  )
}

internal fun formatMatchesDocumentKind(
  format: String,
  kind: LibreOfficeDocumentKind
): Boolean = when (format.lowercase()) {
  "doc", "docx", "rtf", "odt" -> kind == LibreOfficeDocumentKind.TEXT
  "xls", "xlsx", "ods" -> kind == LibreOfficeDocumentKind.SPREADSHEET
  "ppt", "pptx", "pps", "ppsx", "odp" -> kind == LibreOfficeDocumentKind.PRESENTATION
  else -> false
}

internal fun shouldStartLibreOfficePresentationMode(format: String): Boolean =
  format.equals("pps", ignoreCase = true) || format.equals("ppsx", ignoreCase = true)

internal fun libreOfficePresentationAccessibilityState(
  presentationMode: Boolean,
  speakerNotesVisible: Boolean
): String? = when {
  speakerNotesVisible -> "Speaker notes"
  presentationMode -> "Presentation mode"
  else -> null
}

internal fun shouldAnimateNativeDocumentNavigation(animatorsEnabled: Boolean): Boolean =
  animatorsEnabled

private typealias LibreOfficeSearchHit = LibreOfficeDocumentParsers.SearchHit

private typealias ViewportActionTicket = LibreOfficeViewportReadiness.ActionTicket
private typealias ViewportActionKind = LibreOfficeViewportReadiness.ActionKind

private data class LibreOfficePendingSearch(
  val query: String,
  val allTables: Boolean,
  val generation: Int,
  val clearTextSelection: Boolean,
  val readinessAction: ViewportActionTicket?
)

private typealias LibreOfficeCellSelection = LibreOfficeDocumentParsers.CellSelection

private data class LibreOfficeTextSelection(
  val text: String,
  val rectangles: List<RectF>
)

internal data class LibreOfficePartDescriptor(
  val enginePart: Int,
  val name: String,
  val visible: Boolean,
  val rightToLeft: Boolean = false,
  val masterPageCount: Int = 0,
  val mode: Int = 0
)

/** Reads stable part metadata before a view can enqueue competing tile work. */
private fun loadLibreOfficePartDescriptors(
  document: LibreOfficeDocumentBackend,
  info: LibreOfficeDocumentInfo
): List<LibreOfficePartDescriptor> = document.partDescriptors(0, info.partCount).also {
  require(it.size == info.partCount)
}

internal fun resolveLibreOfficeWorksheetTarget(
  indexOrName: String,
  parts: List<LibreOfficePartDescriptor>
): Int? {
  indexOrName.toIntOrNull()?.let { index ->
    return parts.firstOrNull { it.enginePart == index }?.enginePart
  }
  parts.firstOrNull { it.name == indexOrName }?.let { return it.enginePart }
  return parts.firstOrNull { it.name.equals(indexOrName, ignoreCase = true) }?.enginePart
}

internal fun adjacentVisibleLibreOfficePart(
  currentPart: Int,
  direction: Int,
  parts: List<LibreOfficePartDescriptor>
): Int? = when {
  direction > 0 -> parts.firstOrNull { it.visible && it.enginePart > currentPart }?.enginePart
  direction < 0 -> parts.lastOrNull { it.visible && it.enginePart < currentPart }?.enginePart
  else -> null
}

internal fun parseLibreOfficeHyperlink(payload: ByteArray): String? {
  if (payload.isEmpty() ||
    payload.size > LibreOfficeWorkerProtocol.MAXIMUM_HYPERLINK_BYTES) return null
  return runCatching {
    StandardCharsets.UTF_8.newDecoder()
      .onMalformedInput(CodingErrorAction.REPORT)
      .onUnmappableCharacter(CodingErrorAction.REPORT)
      .decode(ByteBuffer.wrap(payload))
      .toString()
      .takeIf(String::isNotEmpty)
  }.getOrNull()
}

internal fun parseLibreOfficeTextSelection(payload: ByteArray): Pair<String, List<RectF>>? {
  if (payload.isEmpty()) return null
  val root = JSONObject(payload.toString(StandardCharsets.UTF_8))
  val text = root.optString("text")
  val rawRectangles = root.optJSONArray("rectangles") ?: return null
  if (rawRectangles.length() > 10_000) return null
  val rectangles = buildList {
    for (index in 0 until rawRectangles.length()) {
      val components = rawRectangles.optJSONArray(index) ?: return null
      if (components.length() != 4) return null
      val x = components.optDouble(0, Double.NaN).toFloat()
      val y = components.optDouble(1, Double.NaN).toFloat()
      val width = components.optDouble(2, Double.NaN).toFloat()
      val height = components.optDouble(3, Double.NaN).toFloat()
      if (!x.isFinite() || !y.isFinite() || !width.isFinite() || !height.isFinite() ||
        x < 0 || y < 0 || width <= 0 || height <= 0) return null
      add(RectF(x, y, x + width, y + height))
    }
  }
  return text to rectangles
}

internal class LibreOfficeRendererProvider private constructor(
  private val applicationContext: android.content.Context
) : NitroDocumentRendererProvider {
  override val identifier = "builtin.libreofficekit"
  private val worker = createLibreOfficeOpenExecutor()
  private val main = android.os.Handler(android.os.Looper.getMainLooper())

  override fun canRender(format: String): Boolean =
    libreOfficeFormats.contains(format.lowercase())

  override fun prepare(
    request: NitroRendererRequest,
    progress: (stage: NitroRendererProgressStage, progress: Double) -> Unit,
    completion: (NitroRendererResult) -> Unit
  ): NitroRendererTask {
    val cancelled = AtomicBoolean(false)
    val finished = AtomicBoolean(false)
    val future = AtomicReference<Future<*>?>(null)
    lateinit var timeout: Runnable

    fun finish(result: NitroRendererResult) {
      if (finished.compareAndSet(false, true)) {
        main.removeCallbacks(timeout)
        completion(result)
      } else if (result is NitroRendererResult.Success) {
        result.session.close()
      }
    }

    timeout = Runnable {
      if (finished.compareAndSet(false, true)) {
        cancelled.set(true)
        future.get()?.cancel(false)
        worker.purge()
        completion(
          NitroRendererResult.Failure(
            NitroRendererError.ParsingTimedOut("Document opening exceeded maxProcessingTimeMs.")
          )
        )
      }
    }
    main.postDelayed(
      timeout,
      request.maxProcessingTimeMilliseconds.coerceIn(1L, 86_400_000L)
    )

    val submitted = try {
      worker.submit {
        if (cancelled.get()) {
          finish(NitroRendererResult.Failure(NitroRendererError.Cancelled))
          return@submit
        }
        val startedAt = android.os.SystemClock.elapsedRealtime()
        progress(
          if (request.password == null) NitroRendererProgressStage.PARSING
          else NitroRendererProgressStage.DECRYPTING,
          0.25
        )

        var passwordBytes: ByteArray? = null
        try {
          val sourceFile = request.sourceFile ?: run {
            request.password?.fill('\u0000')
            finish(
              NitroRendererResult.Failure(
                NitroRendererError.CorruptedDocument(
                  "The Office document was not staged as a local file."
                )
              )
            )
            return@submit
          }
          try {
            LibreOfficeNative.nativePreflightOfficeContainer(
              sourceFile.absolutePath,
              longArrayOf(
                request.maxDecompressedSizeBytes,
                request.maxXmlDepth.toLong(),
                request.maxRelationshipCount.toLong(),
                request.maxSharedStringCount.toLong(),
                request.maxStyleCount.toLong(),
                request.maxFormulaCount.toLong(),
                request.maxFormulaRecursionDepth.toLong(),
                request.maxRowCount.toLong(),
                request.maxColumnCount.toLong(),
                request.maxPopulatedCells.toLong(),
                request.maxEmbeddedObjectCount.toLong(),
                request.maxDecodedImagePixels.toLong(),
                request.maxProcessingTimeMilliseconds
              )
            )
          } catch (error: LibreOfficeNativeException) {
            request.password?.fill('\u0000')
            finish(NitroRendererResult.Failure(mapOfficePreflightError(error)))
            return@submit
          }

          val hasPassword = request.password != null
          passwordBytes = request.password?.let(::encodePassword)
          request.password?.fill('\u0000')
          val document = RemoteLibreOfficeDocumentBackend.open(
            applicationContext,
            request.sourceUri.toString(),
            passwordBytes,
            hasPassword,
            request.maxProcessingTimeMilliseconds,
            request.maxRenderingTimeMilliseconds,
            request.maxWorksheetCount,
            request.maxRowCount,
            request.maxColumnCount,
            request.maxPopulatedCells,
            request.maxDecompressedSizeBytes,
            request.maxRelationshipCount
          )
          passwordBytes.fillZero()

          if (cancelled.get()) {
            document.close()
            finish(NitroRendererResult.Failure(NitroRendererError.Cancelled))
            return@submit
          }
          if (android.os.SystemClock.elapsedRealtime() - startedAt > request.maxProcessingTimeMilliseconds) {
            document.close()
            finish(
              NitroRendererResult.Failure(
                NitroRendererError.ParsingTimedOut("Document opening exceeded maxProcessingTimeMs.")
              )
            )
            return@submit
          }

          val info = document.info
          validate(info, request)?.let { violation ->
            document.close()
            finish(NitroRendererResult.Failure(violation))
            return@submit
          }
          val initialPartDescriptors = when (info.kind) {
            LibreOfficeDocumentKind.SPREADSHEET,
            LibreOfficeDocumentKind.PRESENTATION ->
              loadLibreOfficePartDescriptors(document, info)
            else -> null
          }
          if (android.os.SystemClock.elapsedRealtime() - startedAt > request.maxProcessingTimeMilliseconds) {
            document.close()
            finish(
              NitroRendererResult.Failure(
                NitroRendererError.ParsingTimedOut("Document opening exceeded maxProcessingTimeMs.")
              )
            )
            return@submit
          }
          progress(NitroRendererProgressStage.LAYING_OUT, 0.65)
          main.post {
            if (cancelled.get() || finished.get()) {
              document.close()
            } else {
              try {
                val session = LibreOfficeRendererSession(
                  request.context,
                  document,
                  info,
                  request.format,
                  hasPassword,
                  request.allowCopy,
                  request.allowExternalLinks,
                  request.maxCacheBytes,
                  initialPartDescriptors
                )
                progress(NitroRendererProgressStage.RENDERING, 0.9)
                finish(NitroRendererResult.Success(session))
              } catch (_: Throwable) {
                document.close()
                finish(
                  NitroRendererResult.Failure(
                    NitroRendererError.RenderingFailed(
                      "The offline document viewport could not be created."
                    )
                  )
                )
              }
            }
          }
        } catch (error: LibreOfficeWorkerException) {
          passwordBytes.fillZero()
          finish(NitroRendererResult.Failure(mapLibreOfficeWorkerError(error)))
        } catch (error: Throwable) {
          passwordBytes.fillZero()
          finish(
            NitroRendererResult.Failure(
              NitroRendererError.RenderingFailed("The offline document renderer failed.")
            )
          )
        }
      }
    } catch (_: RejectedExecutionException) {
      finish(
        NitroRendererResult.Failure(
          NitroRendererError.RenderingFailed(
            "The document renderer is busy; retry after another load completes."
          )
        )
      )
      null
    }
    future.set(submitted)
    if (finished.get()) {
      submitted?.cancel(false)
      worker.purge()
    }
    return NitroRendererTask {
      cancelled.set(true)
      request.password?.fill('\u0000')
      if (finished.compareAndSet(false, true)) main.removeCallbacks(timeout)
      submitted?.cancel(false)
      worker.purge()
    }
  }

  private fun validate(
    info: LibreOfficeDocumentInfo,
    request: NitroRendererRequest
  ): NitroRendererError? {
    if (!formatMatchesDocumentKind(request.format, info.kind)) {
      return NitroRendererError.CorruptedDocument(
        "The decrypted document family does not match the declared format."
      )
    }
    if (info.widthTwips <= 0 || info.heightTwips <= 0 || info.partCount <= 0) {
      return NitroRendererError.CorruptedDocument(
        "The document reported invalid layout dimensions."
      )
    }
    if (info.kind == LibreOfficeDocumentKind.TEXT && info.pageCount > request.maxPageCount) {
      return NitroRendererError.SecurityLimitExceeded("The document exceeds maxPageCount.")
    }
    if (info.kind == LibreOfficeDocumentKind.SPREADSHEET &&
      info.partCount > request.maxWorksheetCount) {
      return NitroRendererError.SecurityLimitExceeded("The workbook exceeds maxWorksheetCount.")
    }
    if (info.kind == LibreOfficeDocumentKind.PRESENTATION &&
      info.partCount > request.maxSlideCount) {
      return NitroRendererError.SlideLimitExceeded("The presentation exceeds maxSlideCount.")
    }
    return null
  }

  companion object {
    @Volatile private var installed = false

    @Synchronized
    fun installIfAvailable(context: ThemedReactContext) {
      if (installed || !LibreOfficeNative.nativeIsCompiled()) return
      NitroRendererProviderRegistry.register(
        LibreOfficeRendererProvider(context.applicationContext)
      )
      installed = true
    }

  }
}

private fun mapOfficePreflightError(error: LibreOfficeNativeException): NitroRendererError =
  when (error.nativeCode) {
    11 -> NitroRendererError.CorruptedDocument(
      "The Office container is malformed or uses an unsupported ZIP feature."
    )
    13 -> NitroRendererError.ParsingTimedOut(
      "Office container preflight exceeded maxProcessingTimeMs."
    )
    14 -> NitroRendererError.CellLimitExceeded(error.message ?: "Workbook cell limits were exceeded.")
    else -> NitroRendererError.SecurityLimitExceeded(
      error.message ?: "The Office container exceeded a configured security limit."
    )
  }

private class LibreOfficeRendererSession(
  context: android.content.Context,
  private val document: LibreOfficeDocumentBackend,
  info: LibreOfficeDocumentInfo,
  format: String,
  openedWithPassword: Boolean,
  private val allowCopy: Boolean,
  private val allowExternalLinks: Boolean,
  maxCacheBytes: Long,
  initialPartDescriptors: List<LibreOfficePartDescriptor>?
) : NitroZoomableRendererSession, NitroAppearanceAwareSession {
  private val tiledView = LibreOfficeTiledView(context)
  private val thumbnailCacheBytes = if (info.kind == LibreOfficeDocumentKind.PRESENTATION) {
    libreOfficeThumbnailCacheBytes(maxCacheBytes)
  } else {
    0L
  }
  private val presentationView = if (info.kind == LibreOfficeDocumentKind.PRESENTATION) {
    LibreOfficePresentationView(
      context,
      tiledView,
      document,
      info,
      requireNotNull(initialPartDescriptors),
      thumbnailCacheBytes,
      { part -> runCatching { changePart(part) } },
      { visible -> setSpeakerNotesVisible(visible) },
      ::reportPaintFailure
    )
  } else {
    null
  }
  private val spreadsheetView = if (info.kind == LibreOfficeDocumentKind.SPREADSHEET) {
    LibreOfficeSpreadsheetView(
      context,
      tiledView,
      requireNotNull(initialPartDescriptors),
      info.currentPart,
      { part -> runCatching { changePart(part) } }
    )
  } else {
    null
  }
  private var closed = false
  private var events = NitroRendererSessionEvents()
  private var zoomChangeListener: ((NitroRendererZoomState) -> Unit)? = null
  private val documentKind = info.kind
  private val partCount = info.partCount
  private val pageCount = info.pageCount
  private val searchWorker = Executors.newSingleThreadExecutor { runnable ->
    Thread(runnable, "NitroFileViewer-LOK-Search").apply { priority = Thread.NORM_PRIORITY - 1 }
  }
  private val latestSearch = LatestWinsWorkCoordinator<LibreOfficePendingSearch>()
  @Volatile private var latestSearchAction: ViewportActionTicket? = null
  private var latestSelectionAction: ViewportActionTicket? = null
  private val searchGeneration = AtomicInteger(0)
  private val selectionGeneration = AtomicInteger(0)
  private val linkGeneration = AtomicInteger(0)
  private val navigationGeneration = AtomicInteger(0)
  private val speakerNotesGeneration = AtomicInteger(0)
  private val fatalErrorSent = AtomicBoolean(false)
  private val paintFailureDelivery = LibreOfficePaintFailureDelivery(fatalErrorSent)
  private var selectionActionMode: ActionMode? = null
  private var selectedText = ""
  private var searchHits = emptyList<LibreOfficeSearchHit>()
  private var searchIndex = -1
  private var searchQuery = ""
  @Volatile private var partDescriptors: List<LibreOfficePartDescriptor>? =
    initialPartDescriptors
  @Volatile private var presentationMode = shouldStartLibreOfficePresentationMode(format)
  private var presentationModeGeneration = 0
  @Volatile private var speakerNotesVisible = false
  private var speakerNotesPreview = false
  private var speakerNotesContent: LibreOfficePresentationQuery? = null
  private var presentationPartIntent: Int? = null
  @Volatile private var speakerNotesTarget = false
  @Volatile private var speakerNotesTransitionPending = false

  override val view: android.view.View = presentationView ?: spreadsheetView ?: tiledView
  override val metadata = NitroRendererMetadata(
    pageCount = if (info.kind == LibreOfficeDocumentKind.TEXT) info.pageCount else 0,
    worksheetCount = if (info.kind == LibreOfficeDocumentKind.SPREADSHEET) info.partCount else 0,
    slideCount = if (info.kind == LibreOfficeDocumentKind.PRESENTATION) info.partCount else 0,
    isEncrypted = openedWithPassword
  )
  override val capabilities = NitroRendererCapabilities(
    paginated = info.kind == LibreOfficeDocumentKind.TEXT,
    searchable = true,
    selectable = info.kind == LibreOfficeDocumentKind.TEXT,
    zoomable = true,
    encryptionSupported = true,
    copyingPermitted = info.kind == LibreOfficeDocumentKind.TEXT,
    supportsWorksheets = info.kind == LibreOfficeDocumentKind.SPREADSHEET,
    supportsCellSelection = info.kind == LibreOfficeDocumentKind.SPREADSHEET,
    supportsCharts = info.kind == LibreOfficeDocumentKind.SPREADSHEET,
    supportsSlides = info.kind == LibreOfficeDocumentKind.PRESENTATION,
    supportsThumbnails = info.kind == LibreOfficeDocumentKind.PRESENTATION,
    supportsSpeakerNotes = info.kind == LibreOfficeDocumentKind.PRESENTATION,
    supportsPresentationMode = info.kind == LibreOfficeDocumentKind.PRESENTATION
  )

  init {
    tiledView.attach(document, info, maxOf(4L, maxCacheBytes - thumbnailCacheBytes))
    tiledView.onPaintFailure = ::reportPaintFailure
    if (presentationMode) {
      presentationView?.setPresentationMode(true) ?: tiledView.setPresentationMode(true)
    }
    tiledView.onPresentationSwipe = { direction ->
      runCatching { changeSlideBy(direction) }
    }
    tiledView.onCellTap = { xTwips, yTwips -> selectCellAt(xTwips, yTwips) }
    tiledView.onLinkTap = { xTwips, yTwips -> activateLinkAt(xTwips, yTwips) }
    tiledView.onZoomChange = { if (!closed) zoomChangeListener?.invoke(tiledView.zoomState) }
    tiledView.onTextLongPress = { xTwips, yTwips -> selectTextAt(xTwips, yTwips) }
    tiledView.onTextSelectionDismiss = ::dismissTextSelection
    if (documentKind == LibreOfficeDocumentKind.TEXT) loadPageFrames(0)
  }

  /**
   * Reads page bounds in short batches on the session worker, so a long
   * document never holds up a search or navigation queued behind it.
   */
  private fun loadPageFrames(from: Int) {
    if (from >= pageCount) return
    val end = minOf(pageCount, from + PAGE_FRAME_BATCH)
    try {
      searchWorker.execute {
        val frames = ArrayList<LongArray>(end - from)
        for (page in from until end) {
          frames.add(runCatching { document.pageRectangle(page) }.getOrNull() ?: return@execute)
        }
        tiledView.post {
          if (closed) return@post
          tiledView.addPageFrames(frames)
          loadPageFrames(end)
        }
      }
    } catch (_: RejectedExecutionException) {
      // The session closed; its viewport no longer needs frames.
    }
  }

  override fun setEventHandlers(events: NitroRendererSessionEvents) {
    this.events = events
    emitPartChangeAsync(tiledView.currentPart())
  }

  override fun goToWorksheet(indexOrName: String) {
    if (closed || documentKind != LibreOfficeDocumentKind.SPREADSHEET) {
      throw NitroImperativeActionException(
        NitroImperativeActionFailure.unsupportedFailure(NitroImperativeAction.GO_TO_WORKSHEET)
      )
    }
    indexOrName.toIntOrNull()?.let { index ->
      if (index !in 0 until partCount) {
        throw NitroImperativeActionException(
          NitroImperativeActionFailure.defaultFailure(NitroImperativeAction.GO_TO_WORKSHEET)
        )
      }
      changePart(index)
      return
    }
    if (indexOrName.isEmpty() ||
      indexOrName.length > LibreOfficeWorkerProtocol.MAXIMUM_PART_NAME_CHARACTERS) {
      throw NitroImperativeActionException(
        NitroImperativeActionFailure.unsupportedFailure(NitroImperativeAction.GO_TO_WORKSHEET)
      )
    }
    val expectedGeneration = navigationGeneration.incrementAndGet()
    val readinessAction = tiledView.beginViewportAction(ViewportActionKind.NAVIGATION)
    executeDocumentOperation(readinessAction) {
      val parts = partDescriptorsOnWorker()
      val part = resolveLibreOfficeWorksheetTarget(indexOrName, parts)
      if (part == null) {
        tiledView.post {
          if (!closed && navigationGeneration.get() == expectedGeneration) {
            tiledView.failViewportAction(readinessAction)
            events.onError(
              NitroRendererError.ActionFailed(
                NitroImperativeActionFailure.defaultFailure(NitroImperativeAction.GO_TO_WORKSHEET)
              )
            )
          } else {
            tiledView.cancelViewportAction(readinessAction)
          }
        }
      } else {
        changePartOnWorker(part, expectedGeneration, false, readinessAction)
      }
    }
  }

  override fun goToCell(cellReference: String) = selectCellReference(cellReference, false)

  override fun goToRange(rangeReference: String) = selectCellReference(rangeReference, true)

  override fun search(query: String, scope: String) {
    if (query.isEmpty()) {
      clearSearch()
      return
    }
    val clearTextSelection = documentKind == LibreOfficeDocumentKind.TEXT
    if (clearTextSelection) dismissTextSelection(clearNativeSelection = false)
    val expectedGeneration = searchGeneration.incrementAndGet()
    val readinessAction = tiledView.beginViewportAction(ViewportActionKind.SEARCH)
    latestSearchAction = readinessAction
    searchQuery = query
    val request = LibreOfficePendingSearch(
      query,
      scope == "workbook" || scope == "slides",
      expectedGeneration,
      clearTextSelection,
      readinessAction
    )
    latestSearch.submit(request)?.let(::scheduleLatestSearchDrain)
  }

  override fun clearSearch() {
    val clearTextSelection = documentKind == LibreOfficeDocumentKind.TEXT
    if (clearTextSelection) dismissTextSelection(clearNativeSelection = false)
    val expectedGeneration = searchGeneration.incrementAndGet()
    val readinessAction = tiledView.beginViewportAction(ViewportActionKind.SEARCH)
    latestSearchAction = readinessAction
    linkGeneration.incrementAndGet()
    selectionGeneration.incrementAndGet()
    searchHits = emptyList()
    searchIndex = -1
    searchQuery = ""
    latestSearch.clearPending()
    tiledView.setSearchHighlights(emptyMap())
    executeDocumentOperation(readinessAction) {
      val result = runCatching {
        if (!closed) {
          if (clearTextSelection) document.clearSelection()
          document.clearSearch()
        }
      }
      tiledView.post {
        if (closed || searchGeneration.get() != expectedGeneration) {
          tiledView.cancelViewportAction(readinessAction)
        } else if (result.isSuccess) {
          tiledView.commitViewportAction(readinessAction)
        } else {
          tiledView.failViewportAction(readinessAction)
        }
      }
    }
    events.onSearchResult("", 0, 0)
  }

  private fun executeDocumentOperation(
    readinessAction: ViewportActionTicket? = null,
    operation: () -> Unit
  ) {
    latestSearch.advanceBarrier()?.let(::scheduleLatestSearchDrain)
    try {
      searchWorker.execute {
        try {
          operation()
        } catch (error: Throwable) {
          tiledView.post { tiledView.failViewportAction(readinessAction) }
          throw error
        }
      }
    } catch (_: RejectedExecutionException) {
      latestSearch.cancel()
      val searchAction = latestSearchAction
      tiledView.post {
        tiledView.failViewportAction(readinessAction)
        tiledView.failViewportAction(searchAction)
      }
    }
  }

  private fun scheduleLatestSearchDrain(
    ticket: LatestWinsWorkCoordinator.DrainTicket
  ) {
    try {
      searchWorker.execute { drainLatestSearch(ticket) }
    } catch (_: RejectedExecutionException) {
      latestSearch.cancel()
      val readinessAction = latestSearchAction
      tiledView.post { tiledView.failViewportAction(readinessAction) }
    }
  }

  private fun drainLatestSearch(
    ticket: LatestWinsWorkCoordinator.DrainTicket
  ) {
    latestSearch.takePending(ticket)?.let { request ->
      if (request.clearTextSelection) runCatching { document.clearSelection() }
      val result = runCatching {
        LibreOfficeDocumentParsers.parseSearchHits(
          document.search(request.query, request.allTables),
          documentKind == LibreOfficeDocumentKind.SPREADSHEET
        )
      }
      val hits = result.getOrDefault(emptyList())
      tiledView.post {
        if (closed || searchGeneration.get() != request.generation ||
          searchQuery != request.query) {
          tiledView.cancelViewportAction(request.readinessAction)
          return@post
        }
        searchHits = hits
        searchIndex = if (hits.isEmpty()) -1 else 0
        tiledView.setSearchHighlights(
          hits.groupBy(LibreOfficeSearchHit::part)
            .mapValues { (_, partHits) -> partHits.flatMap(LibreOfficeSearchHit::rectangles) }
        )
        if (result.isFailure) {
          tiledView.failViewportAction(request.readinessAction)
        } else if (hits.isNotEmpty()) {
          showSearchHit(0, request.readinessAction)
        } else {
          tiledView.commitViewportAction(request.readinessAction)
        }
        events.onSearchResult(
          request.query,
          if (hits.isEmpty()) 0 else 1,
          hits.size
        )
      }
    }
    latestSearch.finishDrain(ticket)?.let(::scheduleLatestSearchDrain)
  }

  override fun nextSearchResult() = moveSearch(1)

  override fun previousSearchResult() = moveSearch(-1)

  override fun goToPage(page: Int) {
    check(!closed) { "LibreOfficeKit session is closed." }
    require(documentKind == LibreOfficeDocumentKind.TEXT && page in 1..pageCount) {
      "Document page is outside the available range."
    }
    val expectedGeneration = navigationGeneration.incrementAndGet()
    val readinessAction = tiledView.beginViewportAction(ViewportActionKind.NAVIGATION)
    executeDocumentOperation(readinessAction) {
      val rectangle = runCatching { document.pageRectangle(page - 1) }.getOrNull()
      tiledView.post {
        if (!closed && navigationGeneration.get() == expectedGeneration && rectangle != null) {
          tiledView.scrollToTwips(rectangle[0], rectangle[1])
          events.onPageChange(page, pageCount)
          tiledView.commitViewportAction(readinessAction)
        } else if (closed || navigationGeneration.get() != expectedGeneration) {
          tiledView.cancelViewportAction(readinessAction)
        } else {
          tiledView.failViewportAction(readinessAction)
        }
      }
    }
  }

  override fun goToSlide(slide: Int) {
    if (closed || documentKind != LibreOfficeDocumentKind.PRESENTATION) {
      throw NitroImperativeActionException(
        NitroImperativeActionFailure.unsupportedFailure(NitroImperativeAction.GO_TO_SLIDE)
      )
    }
    if (slide !in 1..partCount) {
      throw NitroImperativeActionException(
        NitroImperativeActionFailure.defaultFailure(NitroImperativeAction.GO_TO_SLIDE)
      )
    }
    changePart(slide - 1)
  }
  override fun nextSlide() = changeSlideBy(1)
  override fun previousSlide() = changeSlideBy(-1)
  override fun enterPresentationMode() {
    if (closed || documentKind != LibreOfficeDocumentKind.PRESENTATION) {
      throw NitroImperativeActionException(
        NitroImperativeActionFailure.unsupportedFailure(
          NitroImperativeAction.ENTER_PRESENTATION_MODE
        )
      )
    }
    val request = ++presentationModeGeneration
    if (speakerNotesVisible || speakerNotesTarget || speakerNotesTransitionPending) {
      setSpeakerNotesVisible(false) {
        if (presentationModeGeneration == request) activatePresentationMode()
      }
      return
    }
    activatePresentationMode()
  }
  private fun activatePresentationMode() {
    if (closed || presentationMode || speakerNotesTransitionPending) return
    linkGeneration.incrementAndGet()
    presentationMode = true
    presentationView?.setPresentationMode(true) ?: tiledView.setPresentationMode(true)
  }
  override fun exitPresentationMode() {
    if (closed || documentKind != LibreOfficeDocumentKind.PRESENTATION) {
      throw NitroImperativeActionException(
        NitroImperativeActionFailure.unsupportedFailure(
          NitroImperativeAction.EXIT_PRESENTATION_MODE
        )
      )
    }
    presentationModeGeneration++
    if (!presentationMode) return
    val displayedPart = tiledView.currentPart()
    presentationPartIntent = displayedPart
    val generation = navigationGeneration.incrementAndGet()
    linkGeneration.incrementAndGet()
    presentationMode = false
    presentationView?.setPresentationMode(false) ?: tiledView.setPresentationMode(false)
    executeDocumentOperation {
      changePartOnWorker(displayedPart, generation, false)
    }
  }
  override fun setZoom(scale: Double) = tiledView.setZoom(scale.toFloat())
  override val zoomState: NitroRendererZoomState get() = tiledView.zoomState
  override fun setZoomChangeListener(listener: ((NitroRendererZoomState) -> Unit)?) { zoomChangeListener = listener }
  override fun zoomIn() = tiledView.setZoom(adjacentNativeZoom(tiledView.zoomState, 1).toFloat())
  override fun zoomOut() = tiledView.setZoom(adjacentNativeZoom(tiledView.zoomState, -1).toFloat())
  override fun resetZoom() = tiledView.setZoom(1f)

  override fun applyPalette(palette: ViewerPalette) {
    if (closed) return
    val colors = OfficeChromeColors.forPalette(palette)
    presentationView?.applyColors(colors)
    spreadsheetView?.applyColors(colors)
  }

  override fun clearTemporaryData() {
    tiledView.purgeTiles()
    presentationView?.purgeThumbnails()
    executeDocumentOperation { runCatching { document.trimMemory() } }
  }

  override fun close() {
    if (closed) return
    speakerNotesContent = null
    presentationPartIntent = null
    selectionActionMode?.finish()
    closed = true
    searchGeneration.incrementAndGet()
    linkGeneration.incrementAndGet()
    navigationGeneration.incrementAndGet()
    speakerNotesGeneration.incrementAndGet()
    latestSearch.cancel()
    events = NitroRendererSessionEvents()
    zoomChangeListener = null
    searchWorker.shutdownNow()
    presentationView?.close()
    spreadsheetView?.close()
    tiledView.close()
    document.close()
  }

  private fun changePart(
    part: Int,
    readinessAction: ViewportActionTicket? = null,
    afterChange: () -> Unit = {}
  ) {
    check(!closed) { "LibreOfficeKit session is closed." }
    require(part in 0 until partCount) {
      "Document part is outside the available range."
    }
    val expectedGeneration = navigationGeneration.incrementAndGet()
    val notes = speakerNotesTarget
    if (documentKind == LibreOfficeDocumentKind.PRESENTATION) presentationPartIntent = part
    if (notes) {
      speakerNotesTransitionPending = true
      presentationView?.beginSpeakerNotesRequest()
    }
    val action = readinessAction ?: tiledView.beginViewportAction(ViewportActionKind.NAVIGATION)
    executeDocumentOperation(action) {
      changePartOnWorker(part, expectedGeneration, notes, action, afterChange)
    }
  }

  private data class PresentationPartResolution(
    val info: LibreOfficeDocumentInfo,
    val notes: LibreOfficePresentationQuery?,
    val preview: Boolean
  )

  private fun resolvePresentationPart(part: Int, notes: Boolean): PresentationPartResolution {
    val slide = document.setPartModeOnPart(part, false)
    if (!notes) return PresentationPartResolution(slide, null, false)
    val result = document.presentationNotes(part, part, false)
    if (result.status == LibreOfficePresentationStatus.AUTHORED || result.status == LibreOfficePresentationStatus.EMPTY)
      return PresentationPartResolution(slide, result, false)
    return PresentationPartResolution(document.setPartModeOnPart(part, true), null, true)
  }

  private fun setSpeakerNotesVisible(
    visible: Boolean,
    afterChange: (() -> Unit)? = null
  ) {
    if (closed || documentKind != LibreOfficeDocumentKind.PRESENTATION) {
      presentationView?.finishSpeakerNotesRequest()
      return
    }
    if (!speakerNotesTransitionPending && speakerNotesVisible == visible && speakerNotesTarget == visible) {
      presentationView?.setSpeakerNotesVisible(visible)
      afterChange?.invoke()
      return
    }
    speakerNotesTarget = visible
    speakerNotesTransitionPending = true
    val selectedPart = presentationPartIntent ?: tiledView.currentPart()
    val previousNotesVisible = speakerNotesVisible
    val previousPreview = speakerNotesPreview
    val previousContent = speakerNotesContent
    tiledView.suspendRendering()
    presentationView?.beginSpeakerNotesRequest()
    linkGeneration.incrementAndGet()
    val expectedGeneration = speakerNotesGeneration.incrementAndGet()
    val expectedNavigation = navigationGeneration.incrementAndGet()
    val readinessAction = tiledView.beginViewportAction(ViewportActionKind.SPEAKER_NOTES)
    val clearSearchAction = tiledView.beginViewportAction(ViewportActionKind.SEARCH)
    latestSearchAction = clearSearchAction
    searchGeneration.incrementAndGet()
    searchHits = emptyList()
    searchIndex = -1
    searchQuery = ""
    latestSearch.clearPending()
    tiledView.setSearchHighlights(emptyMap())
    events.onSearchResult("", 0, 0)
    executeDocumentOperation(readinessAction) operation@{
      if (speakerNotesGeneration.get() != expectedGeneration ||
        navigationGeneration.get() != expectedNavigation) {
        tiledView.post {
          tiledView.cancelViewportAction(readinessAction)
          tiledView.cancelViewportAction(clearSearchAction)
        }
        return@operation
      }
      val result = runCatching {
        document.clearSearch()
        resolvePresentationPart(selectedPart, visible).also { resolved ->
          val nextInfo = resolved.info
          require(nextInfo.kind == LibreOfficeDocumentKind.PRESENTATION &&
            nextInfo.partCount == partCount &&
            nextInfo.currentPart == selectedPart &&
            nextInfo.widthTwips > 0 && nextInfo.heightTwips > 0)
        }
      }
      val modeError = result.exceptionOrNull()
      if (modeError is LibreOfficeWorkerCellLimitException ||
        modeError is LibreOfficeWorkerSecurityLimitException ||
        modeError is LibreOfficeWorkerTimeoutException) {
        tiledView.post {
          tiledView.failViewportAction(readinessAction)
          tiledView.failViewportAction(clearSearchAction)
        }
        // Resource refusals/timeouts retain their terminal typed contract;
        // never relabel them as an unsupported Notes action or keep rendering.
        reportRenderingError(modeError, expectedNavigation)
        return@operation
      }
      // A native setter can fail after changing mode. Only a verified rollback
      // permits the old canvas or normal-thumbnail requests to resume.
      val restored = if (result.isFailure) runCatching {
        document.setPartModeOnPart(selectedPart, previousPreview)
      }.getOrNull() else null
      tiledView.post {
        if (closed || speakerNotesGeneration.get() != expectedGeneration ||
          navigationGeneration.get() != expectedNavigation) {
          tiledView.cancelViewportAction(readinessAction)
          tiledView.cancelViewportAction(clearSearchAction)
          return@post
        }
        result.onSuccess { resolved ->
          val nextInfo = resolved.info
          speakerNotesTransitionPending = false
          speakerNotesVisible = visible
          speakerNotesTarget = visible
          speakerNotesPreview = resolved.preview
          speakerNotesContent = resolved.notes
          presentationPartIntent = nextInfo.currentPart
          // A readable Notes panel leaves the Standard slide unchanged.
          // Resume its suspended viewport without resetting zoom, pan or
          // valid tiles; a different part, geometry or preview still resets.
          if (resolved.preview != previousPreview || !tiledView.resumeRenderingIfUnchanged(nextInfo))
            tiledView.setPart(nextInfo.currentPart, nextInfo)
          presentationView?.setSelectedPart(nextInfo.currentPart)
          presentationView?.setSpeakerNotesVisible(visible)
          presentationView?.setResolvedSpeakerNotes(resolved.notes)
          emitPartChange(nextInfo.currentPart, "")
          afterChange?.invoke()
          tiledView.commitViewportAction(clearSearchAction)
          tiledView.commitViewportAction(readinessAction)
        }.onFailure {
          tiledView.failViewportAction(clearSearchAction)
          tiledView.failViewportAction(readinessAction)
          if (restored != null) {
            speakerNotesTransitionPending = false
            speakerNotesTarget = previousNotesVisible
            tiledView.setPart(selectedPart, restored)
            presentationView?.setSpeakerNotesVisible(previousNotesVisible)
            presentationView?.setResolvedSpeakerNotes(previousContent)
          }
          presentationView?.finishSpeakerNotesRequest(resumePreviews = restored != null)
          events.onError(
            NitroRendererError.ActionFailed(
              NitroImperativeActionFailure(
                NitroImperativeFailureKind.UNSUPPORTED_PRESENTATION_FEATURE,
                "Speaker notes could not be displayed."
              )
            )
          )
        }
      }
    }
  }

  private fun changeSlideBy(direction: Int) {
    if (closed || documentKind != LibreOfficeDocumentKind.PRESENTATION) {
      throw NitroImperativeActionException(
        NitroImperativeActionFailure.unsupportedFailure(NitroImperativeAction.NEXT_SLIDE)
      )
    }
    if (!presentationMode) {
      val nextPart = tiledView.currentPart() + direction
      if (nextPart !in 0 until partCount) return
      changePart(nextPart)
      return
    }
    val expectedGeneration = navigationGeneration.incrementAndGet()
    val notes = speakerNotesTarget
    val readinessAction = tiledView.beginViewportAction(ViewportActionKind.NAVIGATION)
    executeDocumentOperation(readinessAction) operation@{
      val nextPart = adjacentVisibleLibreOfficePart(
        tiledView.currentPart(),
        direction,
        partDescriptorsOnWorker()
      ) ?: run {
        tiledView.post { tiledView.commitViewportAction(readinessAction) }
        return@operation
      }
      changePartOnWorker(nextPart, expectedGeneration, notes, readinessAction)
    }
  }

  /** Must run on searchWorker so native part selection never blocks the UI thread. */
  private fun changePartOnWorker(
    part: Int,
    expectedGeneration: Int,
    notes: Boolean,
    readinessAction: ViewportActionTicket? = null,
    afterChange: () -> Unit = {}
  ) {
    if (closed || navigationGeneration.get() != expectedGeneration) {
      tiledView.post { tiledView.cancelViewportAction(readinessAction) }
      return
    }
    var resolvedPresentation: PresentationPartResolution? = null
    val navigationResult = runCatching {
      val selected = if (documentKind == LibreOfficeDocumentKind.PRESENTATION) {
        resolvePresentationPart(part, notes).also { resolvedPresentation = it }.info
      } else {
        document.setPart(part)
        document.info
      }
      selected.also { actual ->
        require(actual.kind == documentKind && actual.partCount == partCount &&
          actual.currentPart in 0 until partCount &&
          actual.widthTwips > 0 && actual.heightTwips > 0) {
          "The Office worker returned invalid navigation metadata."
        }
      }
    }
    val nextInfo = navigationResult.getOrNull()
    val notesResult = resolvedPresentation
    val partName = if (nextInfo != null && documentKind == LibreOfficeDocumentKind.SPREADSHEET) {
      partNameOrFallback(nextInfo.currentPart)
    } else {
      ""
    }
    tiledView.post {
      if (closed || navigationGeneration.get() != expectedGeneration) {
        tiledView.cancelViewportAction(readinessAction)
        return@post
      }
      if (nextInfo == null) {
        tiledView.failViewportAction(readinessAction)
        reportRenderingError(
          navigationResult.exceptionOrNull()
            ?: LibreOfficeWorkerProtocolException("Navigation did not produce a result."),
          expectedGeneration
        )
        return@post
      }
      val actualPart = nextInfo.currentPart
      if (actualPart != part) {
        tiledView.failViewportAction(readinessAction)
        // Plausible metadata is not an operation-owned VERIFIED_UNCHANGED receipt.
        reportRenderingError(
          LibreOfficeWorkerProtocolException("The requested part was not verified."),
          expectedGeneration
        )
        return@post
      }
      val partChanged = actualPart != tiledView.currentPart()
      if (partChanged ||
        (documentKind == LibreOfficeDocumentKind.PRESENTATION && speakerNotesVisible != notes)) {
        tiledView.setPart(actualPart, nextInfo)
        presentationView?.setSelectedPart(actualPart)
        spreadsheetView?.setSelectedPart(actualPart)
        tiledView.setCellSelection(null)
        emitPartChange(actualPart, partName)
      }
      if (documentKind == LibreOfficeDocumentKind.PRESENTATION) {
        speakerNotesTransitionPending = false
        speakerNotesVisible = notes
        speakerNotesTarget = notes
        presentationView?.setSpeakerNotesVisible(notes, slideChanged = partChanged)
        speakerNotesPreview = notesResult?.preview ?: false
        speakerNotesContent = notesResult?.notes
        presentationPartIntent = actualPart
        presentationView?.setResolvedSpeakerNotes(notesResult?.notes)
      }
      afterChange()
      tiledView.commitViewportAction(readinessAction)
    }
  }

  private fun reportPaintFailure(event: LibreOfficePaintFailureEvent) {
    tiledView.post {
      paintFailureDelivery.apply(event, sessionCurrent = !closed) { failure ->
        val rendererError = libreOfficePaintFailureError(failure)
        tiledView.markRenderingFailed()
        events.onError(rendererError)
      }
    }
  }

  private fun reportRenderingError(error: Throwable, expectedNavigationGeneration: Int? = null) {
    val rendererError = if (error is LibreOfficeWorkerException) {
      mapLibreOfficeWorkerError(error)
    } else {
      NitroRendererError.RenderingFailed("The Office renderer could not produce a document tile.")
    }
    tiledView.post {
      if (!closed &&
        (expectedNavigationGeneration == null ||
          navigationGeneration.get() == expectedNavigationGeneration) &&
        fatalErrorSent.compareAndSet(false, true)) {
        events.onError(rendererError)
      }
    }
  }

  private fun selectCellReference(reference: String, allowRange: Boolean) {
    if (closed || documentKind != LibreOfficeDocumentKind.SPREADSHEET) {
      throw NitroImperativeActionException(
        NitroImperativeActionFailure.unsupportedFailure(
          if (allowRange) NitroImperativeAction.GO_TO_RANGE else NitroImperativeAction.GO_TO_CELL
        )
      )
    }
    val expectedGeneration = selectionGeneration.incrementAndGet()
    val readinessAction = tiledView.beginViewportAction(ViewportActionKind.SELECTION)
    latestSelectionAction = readinessAction
    val currentPart = tiledView.currentPart()
    executeDocumentOperation(readinessAction) {
      val selection = runCatching {
        LibreOfficeDocumentParsers.parseCellSelection(document.selectCellReference(reference, allowRange))
      }.getOrNull()
      val worksheetName = partNameOrFallback(currentPart)
      tiledView.post {
        if (closed || selectionGeneration.get() != expectedGeneration) {
          tiledView.cancelViewportAction(readinessAction)
          return@post
        }
        if (selection == null) {
          tiledView.failViewportAction(readinessAction)
          events.onError(
            NitroRendererError.ActionFailed(
              NitroImperativeActionFailure.defaultFailure(
                if (allowRange) NitroImperativeAction.GO_TO_RANGE else NitroImperativeAction.GO_TO_CELL
              )
            )
          )
        } else {
          showCellSelection(selection, worksheetName)
          tiledView.commitViewportAction(readinessAction)
        }
      }
    }
  }

  private fun selectCellAt(xTwips: Int, yTwips: Int) {
    if (closed || documentKind != LibreOfficeDocumentKind.SPREADSHEET) return
    val expectedGeneration = selectionGeneration.incrementAndGet()
    val readinessAction = tiledView.beginViewportAction(ViewportActionKind.SELECTION)
    latestSelectionAction = readinessAction
    val currentPart = tiledView.currentPart()
    executeDocumentOperation(readinessAction) {
      val selection = runCatching {
        LibreOfficeDocumentParsers.parseCellSelection(document.selectCellAt(xTwips, yTwips))
      }.getOrNull()
      val worksheetName = partNameOrFallback(currentPart)
      tiledView.post {
        if (!closed && selectionGeneration.get() == expectedGeneration && selection != null) {
          showCellSelection(selection, worksheetName)
          tiledView.commitViewportAction(readinessAction)
        } else if (closed || selectionGeneration.get() != expectedGeneration) {
          tiledView.cancelViewportAction(readinessAction)
        } else {
          tiledView.failViewportAction(readinessAction)
        }
      }
    }
  }

  private fun selectTextAt(xTwips: Int, yTwips: Int) {
    if (closed || documentKind != LibreOfficeDocumentKind.TEXT) return
    dismissTextSelection()
    val expectedGeneration = selectionGeneration.incrementAndGet()
    val readinessAction = tiledView.beginViewportAction(ViewportActionKind.SELECTION)
    latestSelectionAction = readinessAction
    executeDocumentOperation(readinessAction) {
      val selection = runCatching {
        parseLibreOfficeTextSelection(document.selectTextAt(xTwips, yTwips))
      }.getOrNull()?.let { LibreOfficeTextSelection(it.first, it.second) }
      tiledView.post {
        if (closed || selectionGeneration.get() != expectedGeneration) {
          tiledView.cancelViewportAction(readinessAction)
          return@post
        }
        if (selection == null || selection.text.isEmpty() || selection.rectangles.isEmpty()) {
          dismissTextSelection()
          return@post
        }
        selectedText = selection.text
        tiledView.setTextSelection(selection.rectangles)
        tiledView.contentDescription = "Document viewport, text selected"
        showCopyAction()
        tiledView.commitViewportAction(readinessAction)
      }
    }
  }

  private fun activateLinkAt(xTwips: Int, yTwips: Int) {
    if (closed || documentKind == LibreOfficeDocumentKind.SPREADSHEET || speakerNotesTransitionPending ||
      speakerNotesTarget != speakerNotesVisible) return
    if (documentKind == LibreOfficeDocumentKind.PRESENTATION && (presentationMode || speakerNotesVisible)) {
      queryPresenterTap(xTwips, yTwips)
      return
    }
    val displayedPart = tiledView.currentPart()
    val displayedNotes = speakerNotesPreview
    val requestedPresentationMode = presentationMode
    val expectedNavigation = navigationGeneration.get()
    val expectedNotes = speakerNotesGeneration.get()
    val expectedGeneration = linkGeneration.incrementAndGet()
    val readinessAction = tiledView.beginViewportAction(ViewportActionKind.LINK)
    executeDocumentOperation(readinessAction) operation@{
      if (linkGeneration.get() != expectedGeneration ||
        navigationGeneration.get() != expectedNavigation ||
        speakerNotesGeneration.get() != expectedNotes) {
        tiledView.post { tiledView.cancelViewportAction(readinessAction) }
        return@operation
      }
      val activation = runCatching {
        val result = document.activateLinkOnPart(xTwips, yTwips, displayedPart, displayedNotes)
        parseLibreOfficeHyperlink(result.payload) to result.info
      }
      val uri = activation.getOrNull()?.first
      val nextInfo = activation.getOrNull()?.second
      tiledView.post {
        if (closed || linkGeneration.get() != expectedGeneration ||
          navigationGeneration.get() != expectedNavigation ||
          speakerNotesGeneration.get() != expectedNotes ||
          speakerNotesVisible != displayedNotes ||
          presentationMode != requestedPresentationMode ||
          tiledView.currentPart() != displayedPart) {
          tiledView.cancelViewportAction(readinessAction)
          return@post
        }
        if (nextInfo != null && nextInfo.currentPart != tiledView.currentPart() &&
          nextInfo.currentPart in 0 until partCount) {
          tiledView.setPart(nextInfo.currentPart, nextInfo)
          presentationView?.setSelectedPart(nextInfo.currentPart)
          emitPartChange(nextInfo.currentPart, "")
        }
        if (allowExternalLinks && uri != null) events.onLinkPress(uri)
        if (activation.isFailure || nextInfo == null) tiledView.failViewportAction(readinessAction)
        else tiledView.commitViewportAction(readinessAction)
      }
    }
  }

  private fun queryPresenterTap(x: Int, y: Int) {
    if (speakerNotesPreview || speakerNotesTarget != speakerNotesVisible || speakerNotesTransitionPending) return
    val presenting = presentationMode
    val notesVisible = speakerNotesVisible
    val part = tiledView.currentPart()
    val navigation = navigationGeneration.get()
    val notes = speakerNotesGeneration.get()
    val link = linkGeneration.incrementAndGet()
    executeDocumentOperation operation@{
      if (closed || navigationGeneration.get() != navigation || linkGeneration.get() != link ||
        speakerNotesGeneration.get() != notes) return@operation
      val query = runCatching { document.presentationPoint(part, false, x, y) }
      val queryError = query.exceptionOrNull()
      if (queryError is LibreOfficeWorkerCellLimitException || queryError is LibreOfficeWorkerSecurityLimitException ||
        queryError is LibreOfficeWorkerTimeoutException) {
        reportRenderingError(queryError, navigation)
        return@operation
      }
      val result = query.getOrNull()
      tiledView.post {
        if (closed || presentationMode != presenting || speakerNotesVisible != notesVisible ||
          speakerNotesTarget != notesVisible || speakerNotesPreview || speakerNotesTransitionPending ||
          navigationGeneration.get() != navigation || linkGeneration.get() != link ||
          speakerNotesGeneration.get() != notes || tiledView.currentPart() != part || result == null) return@post
        linkGeneration.incrementAndGet()
        when (result.status) {
          LibreOfficePresentationStatus.LINK -> {
            if (result.targetPart >= 0 && result.targetPart != part) changePart(result.targetPart)
            else if (allowExternalLinks && result.uri.isNotEmpty()) events.onLinkPress(result.uri)
          }
          LibreOfficePresentationStatus.INERT -> if (presenting && !notesVisible && result.nextPart >= 0) changePart(result.nextPart)
          else -> Unit
        }
      }
    }
  }

  private fun showCopyAction() {
    if (!allowCopy || selectedText.isEmpty()) return
    selectionActionMode = tiledView.startActionMode(object : ActionMode.Callback {
      override fun onCreateActionMode(mode: ActionMode, menu: Menu): Boolean {
        menu.add(Menu.NONE, COPY_ACTION_ID, Menu.NONE, android.R.string.copy)
          .setShowAsAction(MenuItem.SHOW_AS_ACTION_IF_ROOM)
        return true
      }

      override fun onPrepareActionMode(mode: ActionMode, menu: Menu): Boolean = false

      override fun onActionItemClicked(mode: ActionMode, item: MenuItem): Boolean {
        if (item.itemId != COPY_ACTION_ID || selectedText.isEmpty()) return false
        val clipboard = tiledView.context.getSystemService(
          android.content.Context.CLIPBOARD_SERVICE
        ) as? ClipboardManager
        clipboard?.setPrimaryClip(ClipData.newPlainText("Selected document text", selectedText))
        mode.finish()
        return true
      }

      override fun onDestroyActionMode(mode: ActionMode) {
        if (selectionActionMode === mode) {
          selectionActionMode = null
          clearTextSelectionState()
        }
      }
    })
  }

  private fun dismissTextSelection(clearNativeSelection: Boolean = true) {
    val activeMode = selectionActionMode
    if (activeMode != null) {
      selectionActionMode = null
      activeMode.finish()
    }
    clearTextSelectionState(clearNativeSelection)
  }

  private fun clearTextSelectionState(clearNativeSelection: Boolean = true) {
    selectedText = ""
    tiledView.cancelViewportAction(latestSelectionAction)
    latestSelectionAction = null
    val expectedGeneration = selectionGeneration.incrementAndGet()
    tiledView.setTextSelection(emptyList())
    tiledView.contentDescription = "Document viewport"
    if (!closed && clearNativeSelection) {
      val readinessAction = tiledView.beginViewportAction(ViewportActionKind.SELECTION)
      latestSelectionAction = readinessAction
      executeDocumentOperation(readinessAction) {
        val result = runCatching { document.clearSelection() }
        tiledView.post {
          if (closed || selectionGeneration.get() != expectedGeneration) {
            tiledView.cancelViewportAction(readinessAction)
          } else if (result.isSuccess) {
            tiledView.commitViewportAction(readinessAction)
          } else {
            tiledView.failViewportAction(readinessAction)
          }
        }
      }
    }
  }

  private fun showCellSelection(
    selection: LibreOfficeCellSelection,
    worksheetName: String
  ) {
    tiledView.setCellSelection(selection.rectangle)
    tiledView.scrollToTwips(selection.rectangle.left.toLong(), selection.rectangle.top.toLong())
    events.onCellSelect(
      worksheetName,
      selection.address,
      selection.displayValue,
      selection.formula
    )
    if (allowExternalLinks && selection.linkUri.isNotEmpty()) {
      events.onLinkPress(selection.linkUri)
    }
  }

  private fun moveSearch(offset: Int) {
    if (searchHits.isEmpty()) return
    searchIndex = (searchIndex + offset + searchHits.size) % searchHits.size
    val readinessAction = tiledView.beginViewportAction(ViewportActionKind.SEARCH)
    latestSearchAction = readinessAction
    showSearchHit(searchIndex, readinessAction)
    events.onSearchResult(searchQuery, searchIndex + 1, searchHits.size)
  }

  private fun showSearchHit(index: Int, readinessAction: ViewportActionTicket?) {
    val hit = searchHits.getOrNull(index)
    val rectangle = hit?.rectangles?.firstOrNull()
    if (hit == null || rectangle == null) {
      tiledView.commitViewportAction(readinessAction)
      return
    }
    if (hit.part != tiledView.currentPart()) {
      runCatching {
        changePart(hit.part, readinessAction) {
          tiledView.scrollToTwips(rectangle.left.toLong(), rectangle.top.toLong())
        }
      }.onFailure { tiledView.failViewportAction(readinessAction) }
    } else {
      tiledView.scrollToTwips(rectangle.left.toLong(), rectangle.top.toLong())
      tiledView.commitViewportAction(readinessAction)
    }
  }

  private fun emitPartChangeAsync(part: Int) {
    if (documentKind != LibreOfficeDocumentKind.SPREADSHEET &&
      documentKind != LibreOfficeDocumentKind.PRESENTATION) {
      emitPartChange(part, "")
      return
    }
    executeDocumentOperation {
      val parts = partDescriptorsOnWorker()
      val name = parts.firstOrNull { it.enginePart == part }?.name
        ?: "Sheet ${part + 1}"
      tiledView.post {
        if (!closed) {
          spreadsheetView?.setParts(parts)
          presentationView?.setParts(parts)
          emitPartChange(part, name)
        }
      }
    }
  }

  private fun emitPartChange(part: Int, partName: String) {
    when (documentKind) {
      LibreOfficeDocumentKind.SPREADSHEET -> {
        events.onWorksheetChange(part, partName, partCount)
      }
      LibreOfficeDocumentKind.PRESENTATION ->
        events.onSlideChange(part + 1, partCount)
      else -> Unit
    }
  }

  /** Must be called from searchWorker, never the Android main thread. */
  private fun partNameOrFallback(part: Int): String =
    partDescriptors?.firstOrNull { it.enginePart == part }?.name
      ?: runCatching { document.partName(part) }
      .getOrNull()
      ?.takeIf { it.isNotEmpty() }
      ?: "Sheet ${part + 1}"

  /** Must be called from searchWorker, which owns the bounded metadata scan. */
  private fun partDescriptorsOnWorker(): List<LibreOfficePartDescriptor> {
    partDescriptors?.let { return it }
    return runCatching { document.partDescriptors(0, partCount) }
      .getOrElse { error ->
        reportRenderingError(error)
        emptyList()
      }
      .also { partDescriptors = it }
  }
}

private fun mapLibreOfficeWorkerError(error: LibreOfficeWorkerException): NitroRendererError =
  when (error) {
    is LibreOfficeWorkerPasswordRequiredException -> NitroRendererError.PasswordRequired
    is LibreOfficeWorkerPasswordRejectedException -> NitroRendererError.PasswordRejected
    is LibreOfficeWorkerUnsupportedEncryptionException ->
      NitroRendererError.UnsupportedEncryption("The document uses an unsupported encryption scheme.")
    is LibreOfficeWorkerUnsupportedEncryptedDocumentException ->
      NitroRendererError.UnsupportedEncryptedDocument(
        "The document uses unsupported document encryption or rights management."
      )
    is LibreOfficeWorkerTileLimitException ->
      NitroRendererError.SecurityLimitExceeded("A rendered document tile exceeded the configured memory limit.")
    is LibreOfficeWorkerSecurityLimitException ->
      NitroRendererError.SecurityLimitExceeded("The Office renderer exceeded a configured security limit.")
    is LibreOfficeWorkerCellLimitException ->
      NitroRendererError.CellLimitExceeded(
        "The decrypted workbook exceeds the configured worksheet dimensions."
      )
    is LibreOfficeWorkerCorruptedException ->
      NitroRendererError.CorruptedDocument("The document is corrupted or uses an unsupported feature.")
    is LibreOfficeWorkerTimeoutException ->
      NitroRendererError.ParsingTimedOut("The Office renderer process exceeded its deadline.")
    is LibreOfficeWorkerBusyException ->
      NitroRendererError.RenderingFailed("The Office renderer process is busy; retry the load.")
    else -> NitroRendererError.RenderingFailed("The offline document renderer process failed.")
  }

private fun ByteArray?.fillZero() {
  this?.fill(0)
}

private fun encodePassword(password: CharArray): ByteArray {
  val encoded = StandardCharsets.UTF_8.newEncoder().encode(CharBuffer.wrap(password))
  val result = ByteArray(encoded.remaining())
  encoded.get(result)
  if (encoded.hasArray()) encoded.array().fill(0)
  return result
}

private const val COPY_ACTION_ID = 1

internal enum class LibreOfficePaintFailure {
  TILE_BUDGET,
  CELL_LIMIT,
  SECURITY_LIMIT,
  RENDERER;

  val isDocumentTerminal: Boolean get() = this != TILE_BUDGET

  companion object {
    fun from(error: Throwable): LibreOfficePaintFailure = when (error) {
      is LibreOfficeWorkerTileLimitException -> TILE_BUDGET
      is LibreOfficeWorkerCellLimitException -> CELL_LIMIT
      is LibreOfficeWorkerSecurityLimitException -> SECURITY_LIMIT
      is LibreOfficeNativeException -> when (error.nativeCode) {
        9 -> TILE_BUDGET
        14, 15 -> CELL_LIMIT
        12 -> SECURITY_LIMIT
        else -> RENDERER
      }
      else -> RENDERER
    }
  }
}

internal data class LibreOfficePaintFailureEvent(
  val failure: LibreOfficePaintFailure,
  val required: Boolean,
  // Invoked on the UI/session executor at delivery, outside view state locks.
  val isCurrentRequest: () -> Boolean
)

/** One session-owned sink, shared by main tiles, thumbnails and other fatal errors. */
internal class LibreOfficePaintFailureDelivery(
  private val delivered: AtomicBoolean = AtomicBoolean(false)
) {
  fun apply(
    event: LibreOfficePaintFailureEvent,
    sessionCurrent: Boolean,
    deliver: (LibreOfficePaintFailure) -> Unit
  ): Boolean {
    if (!sessionCurrent) return false
    if (event.failure == LibreOfficePaintFailure.TILE_BUDGET &&
      (!event.required || !event.isCurrentRequest())) return false
    if (!delivered.compareAndSet(false, true)) return false
    deliver(event.failure)
    return true
  }
}

internal fun libreOfficePaintFailureError(failure: LibreOfficePaintFailure): NitroRendererError =
  when (failure) {
    LibreOfficePaintFailure.TILE_BUDGET -> NitroRendererError.SecurityLimitExceeded(
      "A rendered document tile exceeded the configured memory limit."
    )
    LibreOfficePaintFailure.CELL_LIMIT -> NitroRendererError.CellLimitExceeded(
      "The decrypted workbook exceeds a configured worksheet or cell limit."
    )
    LibreOfficePaintFailure.SECURITY_LIMIT -> NitroRendererError.SecurityLimitExceeded(
      "The Office renderer exceeded a configured security limit."
    )
    LibreOfficePaintFailure.RENDERER -> NitroRendererError.RenderingFailed(
      "The offline document renderer failed."
    )
  }
