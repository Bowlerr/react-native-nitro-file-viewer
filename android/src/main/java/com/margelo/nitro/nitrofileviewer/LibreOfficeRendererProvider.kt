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

private data class LibreOfficeSearchHit(
  val part: Int,
  val rectangles: List<RectF>
)

private data class LibreOfficePendingSearch(
  val query: String,
  val allTables: Boolean,
  val generation: Int,
  val clearTextSelection: Boolean
)

private data class LibreOfficeCellSelection(
  val address: String,
  val displayValue: String,
  val formula: String,
  val rectangle: RectF,
  val linkUri: String
)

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

private fun parseCellSelection(payload: ByteArray): LibreOfficeCellSelection? {
  if (payload.isEmpty()) return null
  val root = JSONObject(payload.toString(StandardCharsets.UTF_8))
  val components = root.optJSONArray("rectangle") ?: return null
  if (components.length() != 4) return null
  val x = components.optDouble(0, Double.NaN).toFloat()
  val y = components.optDouble(1, Double.NaN).toFloat()
  val width = components.optDouble(2, Double.NaN).toFloat()
  val height = components.optDouble(3, Double.NaN).toFloat()
  if (!x.isFinite() || !y.isFinite() || !width.isFinite() || !height.isFinite() ||
    x < 0 || y < 0 || width <= 0 || height <= 0) return null
  return LibreOfficeCellSelection(
    root.optString("address"),
    root.optString("displayValue"),
    root.optString("formula"),
    RectF(x, y, x + width, y + height),
    root.optString("linkUri")
  )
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

private fun parseSearchHits(payload: ByteArray): List<LibreOfficeSearchHit> {
  if (payload.isEmpty()) return emptyList()
  val selections = JSONObject(payload.toString(StandardCharsets.UTF_8))
    .optJSONArray("searchResultSelection") ?: return emptyList()
  return buildList {
    for (index in 0 until minOf(selections.length(), 10_000)) {
      val selection = selections.optJSONObject(index) ?: continue
      val part = selection.optString("part").toIntOrNull() ?: continue
      if (part < 0) continue
      val rectangles = selection.optString("rectangles")
        .split(';')
        .mapNotNull { value ->
          val components = value.split(',').map(String::trim)
          if (components.size != 4) return@mapNotNull null
          val x = components[0].toFloatOrNull() ?: return@mapNotNull null
          val y = components[1].toFloatOrNull() ?: return@mapNotNull null
          val width = components[2].toFloatOrNull() ?: return@mapNotNull null
          val height = components[3].toFloatOrNull() ?: return@mapNotNull null
          if (x < 0 || y < 0 || width <= 0 || height <= 0) return@mapNotNull null
          RectF(x, y, x + width, y + height)
        }
      if (rectangles.isNotEmpty()) add(LibreOfficeSearchHit(part, rectangles))
    }
  }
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
            request.maxColumnCount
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
) : NitroRendererSession {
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
      ::reportRenderingError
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
  private val documentKind = info.kind
  private val partCount = info.partCount
  private val pageCount = info.pageCount
  private val searchWorker = Executors.newSingleThreadExecutor { runnable ->
    Thread(runnable, "NitroFileViewer-LOK-Search").apply { priority = Thread.NORM_PRIORITY - 1 }
  }
  private val latestSearch = LatestWinsWorkCoordinator<LibreOfficePendingSearch>()
  private val searchGeneration = AtomicInteger(0)
  private val selectionGeneration = AtomicInteger(0)
  private val linkGeneration = AtomicInteger(0)
  private val navigationGeneration = AtomicInteger(0)
  private val speakerNotesGeneration = AtomicInteger(0)
  private val fatalErrorSent = AtomicBoolean(false)
  private var selectionActionMode: ActionMode? = null
  private var selectedText = ""
  private var searchHits = emptyList<LibreOfficeSearchHit>()
  private var searchIndex = -1
  private var searchQuery = ""
  @Volatile private var partDescriptors: List<LibreOfficePartDescriptor>? =
    initialPartDescriptors
  @Volatile private var presentationMode = shouldStartLibreOfficePresentationMode(format)
  @Volatile private var speakerNotesVisible = false
  @Volatile private var speakerNotesTarget = false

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
    tiledView.onRenderingError = ::reportRenderingError
    if (presentationMode) {
      presentationView?.setPresentationMode(true) ?: tiledView.setPresentationMode(true)
    }
    tiledView.onPresentationSwipe = { direction ->
      runCatching { changeSlideBy(direction) }
    }
    tiledView.onCellTap = { xTwips, yTwips -> selectCellAt(xTwips, yTwips) }
    tiledView.onLinkTap = { xTwips, yTwips -> activateLinkAt(xTwips, yTwips) }
    tiledView.onTextLongPress = { xTwips, yTwips -> selectTextAt(xTwips, yTwips) }
    tiledView.onTextSelectionDismiss = ::dismissTextSelection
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
    executeDocumentOperation {
      val parts = partDescriptorsOnWorker()
      val part = resolveLibreOfficeWorksheetTarget(indexOrName, parts)
      if (part == null) {
        tiledView.post {
          if (!closed && navigationGeneration.get() == expectedGeneration) {
            events.onError(
              NitroRendererError.ActionFailed(
                NitroImperativeActionFailure.defaultFailure(NitroImperativeAction.GO_TO_WORKSHEET)
              )
            )
          }
        }
      } else {
        changePartOnWorker(part, expectedGeneration)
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
    searchQuery = query
    val request = LibreOfficePendingSearch(
      query,
      scope == "workbook" || scope == "slides",
      expectedGeneration,
      clearTextSelection
    )
    latestSearch.submit(request)?.let(::scheduleLatestSearchDrain)
  }

  override fun clearSearch() {
    val clearTextSelection = documentKind == LibreOfficeDocumentKind.TEXT
    if (clearTextSelection) dismissTextSelection(clearNativeSelection = false)
    searchGeneration.incrementAndGet()
    linkGeneration.incrementAndGet()
    selectionGeneration.incrementAndGet()
    searchHits = emptyList()
    searchIndex = -1
    searchQuery = ""
    latestSearch.clearPending()
    tiledView.setSearchHighlights(emptyMap())
    executeDocumentOperation {
      if (!closed) runCatching {
        if (clearTextSelection) document.clearSelection()
        document.clearSearch()
      }
    }
    events.onSearchResult("", 0, 0)
  }

  private fun executeDocumentOperation(operation: () -> Unit) {
    latestSearch.advanceBarrier()?.let(::scheduleLatestSearchDrain)
    try {
      searchWorker.execute(operation)
    } catch (_: RejectedExecutionException) {
      latestSearch.cancel()
    }
  }

  private fun scheduleLatestSearchDrain(
    ticket: LatestWinsWorkCoordinator.DrainTicket
  ) {
    try {
      searchWorker.execute { drainLatestSearch(ticket) }
    } catch (_: RejectedExecutionException) {
      latestSearch.cancel()
    }
  }

  private fun drainLatestSearch(
    ticket: LatestWinsWorkCoordinator.DrainTicket
  ) {
    latestSearch.takePending(ticket)?.let { request ->
      if (request.clearTextSelection) runCatching { document.clearSelection() }
      val hits = runCatching {
        parseSearchHits(document.search(request.query, request.allTables))
      }.getOrDefault(emptyList())
      tiledView.post {
        if (closed || searchGeneration.get() != request.generation ||
          searchQuery != request.query) {
          return@post
        }
        searchHits = hits
        searchIndex = if (hits.isEmpty()) -1 else 0
        tiledView.setSearchHighlights(
          hits.groupBy(LibreOfficeSearchHit::part)
            .mapValues { (_, partHits) -> partHits.flatMap(LibreOfficeSearchHit::rectangles) }
        )
        if (hits.isNotEmpty()) showSearchHit(0)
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
    executeDocumentOperation {
      val rectangle = runCatching { document.pageRectangle(page - 1) }.getOrNull()
      tiledView.post {
        if (!closed && navigationGeneration.get() == expectedGeneration && rectangle != null) {
          tiledView.scrollToTwips(rectangle[0], rectangle[1])
          events.onPageChange(page, pageCount)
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
    if (speakerNotesVisible || speakerNotesTarget) {
      setSpeakerNotesVisible(false, ::activatePresentationMode)
      return
    }
    activatePresentationMode()
  }
  private fun activatePresentationMode() {
    if (closed) return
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
    presentationMode = false
    presentationView?.setPresentationMode(false) ?: tiledView.setPresentationMode(false)
  }
  override fun setZoom(scale: Double) = tiledView.setZoom(scale.toFloat())

  override fun clearTemporaryData() {
    tiledView.purgeTiles()
    presentationView?.purgeThumbnails()
    executeDocumentOperation { runCatching { document.trimMemory() } }
  }

  override fun close() {
    if (closed) return
    selectionActionMode?.finish()
    closed = true
    searchGeneration.incrementAndGet()
    linkGeneration.incrementAndGet()
    navigationGeneration.incrementAndGet()
    speakerNotesGeneration.incrementAndGet()
    latestSearch.cancel()
    events = NitroRendererSessionEvents()
    searchWorker.shutdownNow()
    presentationView?.close()
    spreadsheetView?.close()
    tiledView.close()
    document.close()
  }

  private fun changePart(part: Int, afterChange: () -> Unit = {}) {
    check(!closed) { "LibreOfficeKit session is closed." }
    require(part in 0 until partCount) {
      "Document part is outside the available range."
    }
    val expectedGeneration = navigationGeneration.incrementAndGet()
    executeDocumentOperation {
      changePartOnWorker(part, expectedGeneration, afterChange)
    }
  }

  private fun setSpeakerNotesVisible(
    visible: Boolean,
    afterChange: (() -> Unit)? = null
  ) {
    if (closed || documentKind != LibreOfficeDocumentKind.PRESENTATION) {
      presentationView?.finishSpeakerNotesRequest()
      return
    }
    if (speakerNotesVisible == visible && speakerNotesTarget == visible) {
      presentationView?.setSpeakerNotesVisible(visible)
      afterChange?.invoke()
      return
    }
    speakerNotesTarget = visible
    val expectedGeneration = speakerNotesGeneration.incrementAndGet()
    searchGeneration.incrementAndGet()
    searchHits = emptyList()
    searchIndex = -1
    searchQuery = ""
    latestSearch.clearPending()
    tiledView.setSearchHighlights(emptyMap())
    events.onSearchResult("", 0, 0)
    executeDocumentOperation {
      val result = runCatching {
        document.setPartMode(visible)
        document.clearSearch()
        document.info.also { nextInfo ->
          require(nextInfo.kind == LibreOfficeDocumentKind.PRESENTATION &&
            nextInfo.partCount == partCount &&
            nextInfo.currentPart in 0 until partCount &&
            nextInfo.widthTwips > 0 && nextInfo.heightTwips > 0)
        }
      }
      tiledView.post {
        if (closed || speakerNotesGeneration.get() != expectedGeneration) return@post
        result.onSuccess { nextInfo ->
          speakerNotesVisible = visible
          speakerNotesTarget = visible
          tiledView.setPart(nextInfo.currentPart, nextInfo)
          presentationView?.setSelectedPart(nextInfo.currentPart)
          presentationView?.setSpeakerNotesVisible(visible)
          emitPartChange(nextInfo.currentPart, "")
          afterChange?.invoke()
        }.onFailure {
          speakerNotesTarget = speakerNotesVisible
          presentationView?.finishSpeakerNotesRequest()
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
    executeDocumentOperation operation@{
      val nextPart = adjacentVisibleLibreOfficePart(
        tiledView.currentPart(),
        direction,
        partDescriptorsOnWorker()
      ) ?: return@operation
      changePartOnWorker(nextPart, expectedGeneration)
    }
  }

  /** Must run on searchWorker so native part selection never blocks the UI thread. */
  private fun changePartOnWorker(
    part: Int,
    expectedGeneration: Int,
    afterChange: () -> Unit = {}
  ) {
    if (closed || navigationGeneration.get() != expectedGeneration) return
    val nextInfo = runCatching {
      document.setPart(part)
      document.info
    }.getOrNull()
    val partName = if (documentKind == LibreOfficeDocumentKind.SPREADSHEET) {
      partNameOrFallback(part)
    } else {
      ""
    }
    tiledView.post {
      if (!closed && navigationGeneration.get() == expectedGeneration && nextInfo != null) {
        tiledView.setPart(part, nextInfo)
        presentationView?.setSelectedPart(part)
        spreadsheetView?.setSelectedPart(part)
        tiledView.setCellSelection(null)
        emitPartChange(part, partName)
        afterChange()
      }
    }
  }

  private fun reportRenderingError(error: Throwable) {
    if (!fatalErrorSent.compareAndSet(false, true)) return
    val rendererError = if (error is LibreOfficeWorkerException) {
      mapLibreOfficeWorkerError(error)
    } else {
      NitroRendererError.RenderingFailed("The Office renderer could not produce a document tile.")
    }
    tiledView.post { if (!closed) events.onError(rendererError) }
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
    val currentPart = tiledView.currentPart()
    executeDocumentOperation {
      val selection = runCatching {
        parseCellSelection(document.selectCellReference(reference, allowRange))
      }.getOrNull()
      val worksheetName = partNameOrFallback(currentPart)
      tiledView.post {
        if (closed || selectionGeneration.get() != expectedGeneration) return@post
        if (selection == null) {
          events.onError(
            NitroRendererError.ActionFailed(
              NitroImperativeActionFailure.defaultFailure(
                if (allowRange) NitroImperativeAction.GO_TO_RANGE else NitroImperativeAction.GO_TO_CELL
              )
            )
          )
        } else {
          showCellSelection(selection, worksheetName)
        }
      }
    }
  }

  private fun selectCellAt(xTwips: Int, yTwips: Int) {
    if (closed || documentKind != LibreOfficeDocumentKind.SPREADSHEET) return
    val expectedGeneration = selectionGeneration.incrementAndGet()
    val currentPart = tiledView.currentPart()
    executeDocumentOperation {
      val selection = runCatching {
        parseCellSelection(document.selectCellAt(xTwips, yTwips))
      }.getOrNull()
      val worksheetName = partNameOrFallback(currentPart)
      tiledView.post {
        if (!closed && selectionGeneration.get() == expectedGeneration && selection != null) {
          showCellSelection(selection, worksheetName)
        }
      }
    }
  }

  private fun selectTextAt(xTwips: Int, yTwips: Int) {
    if (closed || documentKind != LibreOfficeDocumentKind.TEXT) return
    dismissTextSelection()
    val expectedGeneration = selectionGeneration.incrementAndGet()
    executeDocumentOperation {
      val selection = runCatching {
        parseLibreOfficeTextSelection(document.selectTextAt(xTwips, yTwips))
      }.getOrNull()?.let { LibreOfficeTextSelection(it.first, it.second) }
      tiledView.post {
        if (closed || selectionGeneration.get() != expectedGeneration) return@post
        if (selection == null || selection.text.isEmpty() || selection.rectangles.isEmpty()) {
          dismissTextSelection()
          return@post
        }
        selectedText = selection.text
        tiledView.setTextSelection(selection.rectangles)
        tiledView.contentDescription = "Document viewport, text selected"
        showCopyAction()
      }
    }
  }

  private fun activateLinkAt(xTwips: Int, yTwips: Int) {
    if (closed || documentKind == LibreOfficeDocumentKind.SPREADSHEET) return
    val expectedGeneration = linkGeneration.incrementAndGet()
    executeDocumentOperation {
      val uri = runCatching {
        parseLibreOfficeHyperlink(document.activateLinkAt(xTwips, yTwips))
      }.getOrNull()
      val nextInfo = runCatching { document.info }.getOrNull()
      tiledView.post {
        if (closed || linkGeneration.get() != expectedGeneration) return@post
        if (nextInfo != null && nextInfo.currentPart != tiledView.currentPart() &&
          nextInfo.currentPart in 0 until partCount) {
          tiledView.setPart(nextInfo.currentPart, nextInfo)
          presentationView?.setSelectedPart(nextInfo.currentPart)
          emitPartChange(nextInfo.currentPart, "")
        }
        if (allowExternalLinks && uri != null) events.onLinkPress(uri)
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
    selectionGeneration.incrementAndGet()
    tiledView.setTextSelection(emptyList())
    tiledView.contentDescription = "Document viewport"
    if (!closed && clearNativeSelection) {
      executeDocumentOperation { runCatching { document.clearSelection() } }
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
    showSearchHit(searchIndex)
    events.onSearchResult(searchQuery, searchIndex + 1, searchHits.size)
  }

  private fun showSearchHit(index: Int) {
    val hit = searchHits.getOrNull(index) ?: return
    val rectangle = hit.rectangles.firstOrNull() ?: return
    if (hit.part != tiledView.currentPart()) {
      runCatching {
        changePart(hit.part) {
          tiledView.scrollToTwips(rectangle.left.toLong(), rectangle.top.toLong())
        }
      }
    } else {
      tiledView.scrollToTwips(rectangle.left.toLong(), rectangle.top.toLong())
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
    is LibreOfficeWorkerSecurityLimitException ->
      NitroRendererError.SecurityLimitExceeded("A rendered document tile exceeded the configured memory limit.")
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
