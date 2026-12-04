package com.margelo.nitro.nitrofileviewer

import android.animation.ValueAnimator
import android.app.AlertDialog
import android.content.ComponentCallbacks2
import android.content.res.Configuration
import android.graphics.RectF
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.text.InputFilter
import android.text.InputType
import android.text.SpannableString
import android.text.Spanned
import android.text.method.LinkMovementMethod
import android.text.style.BackgroundColorSpan
import android.view.Gravity
import android.view.View
import android.view.ContextThemeWrapper
import android.view.WindowManager
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.core.net.toUri
import androidx.core.view.doOnNextLayout
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.PagerSnapHelper
import androidx.recyclerview.widget.RecyclerView
import com.facebook.proguard.annotations.DoNotStrip
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.uimanager.ThemedReactContext
import java.io.File
import java.io.FileInputStream
import java.io.InputStream
import java.nio.charset.Charset
import java.nio.CharBuffer
import java.nio.charset.StandardCharsets
import java.util.Arrays
import java.util.Collections
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.roundToInt

@DoNotStrip
@Suppress("DEPRECATION", "OVERRIDE_DEPRECATION")
class HybridNitroFileViewer(
  private val context: ThemedReactContext
) : HybridNitroFileViewerSpec(), LifecycleEventListener, ComponentCallbacks2 {
  private var palette = ViewerPalette.resolve(context, ViewerTheme.SYSTEM)
  private val container = NitroViewerLayout(context)
  override val view: View = container

  override var source = NativeFileViewerSource("", SupportedFormat.AUTO, "", "")
    set(value) {
      if (field == value) return
      field = value
      scheduleLoad()
    }

  override var options = defaultOptions()
    set(value) {
      val appearanceChanged = field.theme != value.theme
      field = value
      if (appearanceChanged) main.post(::applyPalette)
    }
  override var onLoadStart: ((event: LoadStartEvent) -> Unit)? = null
  override var onProgress: ((event: ProgressEvent) -> Unit)? = null
  override var onPasswordRequired: ((event: PasswordRequiredEvent) -> Unit)? = null
  override var onPasswordRejected: ((event: PasswordRequiredEvent) -> Unit)? = null
  override var onReady: ((event: ReadyEvent) -> Unit)? = null
  override var onPageChange: ((event: PageChangeEvent) -> Unit)? = null
  override var onWorksheetChange: ((event: WorksheetChangeEvent) -> Unit)? = null
  override var onSlideChange: ((event: SlideChangeEvent) -> Unit)? = null
  override var onCellSelect: ((event: CellSelectEvent) -> Unit)? = null
  override var onLinkPress: ((event: LinkPressEvent) -> Unit)? = null
  override var onSearchResult: ((event: SearchResultEvent) -> Unit)? = null
  override var onZoomChange: ((event: ZoomChangeEvent) -> Unit)? = null
  override var onError: ((event: ViewerErrorEvent) -> Unit)? = null

  private val main = Handler(Looper.getMainLooper())
  private val loader = Executors.newSingleThreadExecutor()
  private val pageRenderer = Executors.newSingleThreadExecutor()
  private val generation = ViewerLoadGeneration()
  private val disposed = AtomicBoolean(false)
  @Volatile private var metadata = emptyMetadata()
  @Volatile private var capabilities = emptyCapabilities()
  private var activeSessionId = ""
  private var pdfBackend: PdfDocumentBackend? = null
  private var pdfAdapter: PdfPageAdapter? = null
  private var pdfThumbnailAdapter: PdfThumbnailAdapter? = null
  private var pdfChromeView: View? = null
  private var pdfOutlinePanel: PdfOutlinePanel? = null
  private var recyclerView: RecyclerView? = null
  private var pdfZoomView: PdfZoomRecyclerView? = null
  private var pdfSearchResults = emptyList<PdfSearchHit>()
  private var pdfSearchIndex = -1
  private var pdfSearchQuery = ""
  private var pdfSearchTotal = 0L
  private var textView: TextView? = null
  private var textZoom = 1.0
  private var textZoomRevision = 0
  private var textDocumentContent = ""
  private var textDocumentStyledContent: CharSequence = ""
  private var markdownDocument: SafeMarkdownDocument? = null
  private var textSearchResults = emptyList<IntRange>()
  private var textSearchIndex = -1
  private var textSearchQuery = ""
  private var textSearchTotal = 0L
  private var pagedTextDocument: PagedTextDocument? = null
  private var pagedTextView: PagedTextView? = null
  private var pagedTextSearchResults = emptyList<PagedTextSearchHit>()
  private var pagedTextSearchIndex = -1
  private var pagedTextSearchQuery = ""
  private var pagedTextSearchTotal = 0L
  private var delimitedDocument: DelimitedTextDocument? = null
  private var delimitedGrid: DelimitedGridView? = null
  private var delimitedSearchResults = emptyList<Pair<Int, Int>>()
  private var delimitedSearchIndex = -1
  private var delimitedSearchQuery = ""
  private var delimitedSearchTotal = 0L
  private var passwordRequestId: String? = null
  private var passwordAttempt = 0
  private var passwordReason = PasswordRequestReason.PASSWORD_REQUIRED
  @Volatile private var providerTask: NitroRendererTask? = null
  private var providerSession: NitroRendererSession? = null
  private var providerPasswordContext: ProviderPasswordContext? = null
  private var pdfPasswordContext: PdfPasswordContext? = null
  @Volatile private var activeOptions: ViewerOptions? = null
  private val temporaryFiles = Collections.synchronizedSet(mutableSetOf<File>())
  @Volatile private var activeStagedFile: File? = null

  init {
    context.addLifecycleEventListener(this)
    context.applicationContext.registerComponentCallbacks(this)
    StagedSourceRegistry.cleanupAbandoned(stagedSourceDirectory())
    PagedTextDocument.cleanupAbandoned(File(context.cacheDir, "nitro-file-viewer-text"))
    DelimitedTextDocument.cleanupAbandoned(File(context.cacheDir, "nitro-file-viewer-tables"))
    LibreOfficeRendererProvider.installIfAvailable(context)
    container.onSystemAppearanceChanged = {
      if (options.theme == ViewerTheme.SYSTEM) main.post(::applyPalette)
    }
    container.setPalette(palette)
    container.showMessage("No local file supplied")
  }

  override fun search(query: String, scope: SearchScope) {
    requireImperativeInput(
      query,
      "search query",
      MAXIMUM_SEARCH_QUERY_LENGTH_UTF16,
      allowEmpty = true
    )
    main.post {
      providerSession?.let {
        executeProviderAction(
          NitroImperativeAction.SEARCH,
          it,
          generation.current(),
          activeSessionId
        ) { session -> session.search(query, scope.name.lowercase()) }
        return@post
      }
      delimitedDocument?.let { document ->
        searchDelimited(document, query, generation.current())
        return@post
      }
      pagedTextDocument?.let { document ->
        searchPagedText(document, query, generation.current())
        return@post
      }
      pdfBackend?.let { backend ->
        searchPdf(backend, query, generation.current())
        return@post
      }
      if (textView == null) {
        onSearchResult?.invoke(SearchResultEvent(query, 0.0, 0.0))
        return@post
      }
      searchText(query)
    }
  }

  override fun clearSearch() {
    main.post {
      providerSession?.let {
        executeProviderAction(
          NitroImperativeAction.CLEAR_SEARCH,
          it,
          generation.current(),
          activeSessionId
        ) { session -> session.clearSearch() }
        return@post
      }
      delimitedSearchResults = emptyList()
      delimitedSearchIndex = -1
      delimitedSearchQuery = ""
      delimitedSearchTotal = 0
      pdfSearchResults = emptyList()
      pdfSearchIndex = -1
      pdfSearchQuery = ""
      pdfSearchTotal = 0
      pdfAdapter?.setSearchHighlights(emptyMap())
      textSearchResults = emptyList()
      textSearchIndex = -1
      textSearchQuery = ""
      textSearchTotal = 0
      textView?.text = textDocumentStyledContent
      pagedTextSearchResults = emptyList()
      pagedTextSearchIndex = -1
      pagedTextSearchQuery = ""
      pagedTextSearchTotal = 0
      pagedTextView?.setSearchResults(emptyList(), -1)
    }
  }

  override fun nextSearchResult() {
    main.post {
      providerSession?.let {
        executeProviderAction(
          NitroImperativeAction.NEXT_SEARCH_RESULT,
          it,
          generation.current(),
          activeSessionId
        ) { session -> session.nextSearchResult() }
        return@post
      }
      if (pdfSearchResults.isNotEmpty()) {
        movePdfSearch(1)
        return@post
      }
      if (textSearchResults.isNotEmpty()) {
        moveTextSearch(1)
        return@post
      }
      if (pagedTextSearchResults.isNotEmpty()) {
        movePagedTextSearch(1)
        return@post
      }
      moveDelimitedSearch(1)
    }
  }

  override fun previousSearchResult() {
    main.post {
      providerSession?.let {
        executeProviderAction(
          NitroImperativeAction.PREVIOUS_SEARCH_RESULT,
          it,
          generation.current(),
          activeSessionId
        ) { session -> session.previousSearchResult() }
        return@post
      }
      if (pdfSearchResults.isNotEmpty()) {
        movePdfSearch(-1)
        return@post
      }
      if (textSearchResults.isNotEmpty()) {
        moveTextSearch(-1)
        return@post
      }
      if (pagedTextSearchResults.isNotEmpty()) {
        movePagedTextSearch(-1)
        return@post
      }
      moveDelimitedSearch(-1)
    }
  }

  override fun goToPage(page: Double) {
    requireOneBasedPosition(page, "page")
    main.post {
      providerSession?.let {
        executeProviderAction(
          NitroImperativeAction.GO_TO_PAGE,
          it,
          generation.current(),
          activeSessionId
        ) { session -> session.goToPage(page.toInt()) }
        return@post
      }
      val count = pdfBackend?.pageCount ?: return@post
      val index = (page.toInt() - 1).coerceIn(0, count - 1)
      recyclerView?.showPageTop(index)
      onPageChange?.invoke(PageChangeEvent((index + 1).toDouble(), count.toDouble()))
    }
  }

  override fun goToWorksheet(indexOrName: String) {
    requireImperativeInput(
      indexOrName,
      "worksheet target",
      MAXIMUM_WORKSHEET_TARGET_LENGTH_UTF16,
      allowEmpty = false
    )
    if (delimitedDocument != null) {
      if (indexOrName != "0" && !indexOrName.equals("Sheet1", ignoreCase = true)) {
        throw IllegalArgumentException("Worksheet not found.")
      }
      main.post { onWorksheetChange?.invoke(WorksheetChangeEvent(0.0, "Sheet1", 1.0)) }
      return
    }
    val session = providerSession ?: return
    postProviderAction(NitroImperativeAction.GO_TO_WORKSHEET, session) {
      it.goToWorksheet(indexOrName)
    }
  }

  override fun goToCell(cellReference: String) {
    requireImperativeInput(
      cellReference,
      "cell reference",
      MAXIMUM_CELL_REFERENCE_LENGTH_UTF16,
      allowEmpty = false
    )
    delimitedGrid?.let { grid ->
      val (row, column) = parseCellReference(cellReference)
        ?: throw IllegalArgumentException("Cell reference is invalid.")
      val document = requireNotNull(delimitedDocument)
      if (row !in 0 until document.rowCount || column !in 0 until document.columnCount) {
        throw IllegalArgumentException("Cell reference is outside the delimited document.")
      }
      main.post { grid.goTo(row, column) }
      return
    }
    val session = providerSession ?: return
    postProviderAction(NitroImperativeAction.GO_TO_CELL, session) {
      it.goToCell(cellReference)
    }
  }

  override fun goToRange(rangeReference: String) {
    requireImperativeInput(
      rangeReference,
      "range reference",
      MAXIMUM_CELL_REFERENCE_LENGTH_UTF16,
      allowEmpty = false
    )
    delimitedGrid?.let { grid ->
      val (row, column) = parseCellReference(rangeReference.substringBefore(':'))
        ?: throw IllegalArgumentException("Range reference is invalid.")
      val document = requireNotNull(delimitedDocument)
      if (row !in 0 until document.rowCount || column !in 0 until document.columnCount) {
        throw IllegalArgumentException("Range reference is outside the delimited document.")
      }
      main.post { grid.goTo(row, column) }
      return
    }
    val session = providerSession ?: return
    postProviderAction(NitroImperativeAction.GO_TO_RANGE, session) {
      it.goToRange(rangeReference)
    }
  }

  override fun goToSlide(slide: Double) {
    requireOneBasedPosition(slide, "slide")
    val session = providerSession ?: return
    postProviderAction(NitroImperativeAction.GO_TO_SLIDE, session) {
      it.goToSlide(slide.toInt())
    }
  }

  override fun nextSlide() {
    val session = providerSession ?: return
    postProviderAction(NitroImperativeAction.NEXT_SLIDE, session) { it.nextSlide() }
  }

  override fun previousSlide() {
    val session = providerSession ?: return
    postProviderAction(NitroImperativeAction.PREVIOUS_SLIDE, session) { it.previousSlide() }
  }

  override fun enterPresentationMode() {
    val session = providerSession ?: return
    postProviderAction(NitroImperativeAction.ENTER_PRESENTATION_MODE, session) {
      it.enterPresentationMode()
    }
  }

  override fun exitPresentationMode() {
    providerSession?.let { session ->
      postProviderAction(NitroImperativeAction.EXIT_PRESENTATION_MODE, session) {
        it.exitPresentationMode()
      }
    }
  }

  override fun setZoom(scale: Double) {
    require(scale.isFinite() && scale in 0.1..16.0) {
      "The zoom must be between 0.1 and 16."
    }
    queueZoom(ZoomCommand.Absolute(scale))
  }

  override fun zoomIn() = queueZoom(ZoomCommand.Step(1))
  override fun zoomOut() = queueZoom(ZoomCommand.Step(-1))
  override fun resetZoom() = queueZoom(ZoomCommand.Reset)

  private sealed interface ZoomCommand {
    data class Absolute(val scale: Double) : ZoomCommand
    data class Step(val direction: Int) : ZoomCommand
    data object Reset : ZoomCommand
  }

  private fun queueZoom(command: ZoomCommand) {
    val expectedGeneration = generation.current()
    val sessionId = activeSessionId
    main.post {
      if (!generation.isCurrent(expectedGeneration) || activeSessionId != sessionId || !capabilities.zoomable) return@post
      providerSession?.let { provider ->
        executeProviderAction(
          NitroImperativeAction.SET_ZOOM,
          provider,
          expectedGeneration,
          sessionId
        ) { session ->
          when (command) {
            is ZoomCommand.Absolute -> session.setZoom(command.scale)
            else -> {
              val zoom = session as? NitroZoomableRendererSession ?: throw NitroImperativeActionException(
                NitroImperativeActionFailure.unsupportedFailure(NitroImperativeAction.SET_ZOOM))
              when (command) {
                is ZoomCommand.Step -> if (command.direction > 0) zoom.zoomIn() else zoom.zoomOut()
                ZoomCommand.Reset -> zoom.resetZoom()
                else -> Unit
              }
            }
          }
        }
        emitZoomState()
        return@post
      }
      val state = currentZoomState() ?: return@post
      val scale = when (command) {
        is ZoomCommand.Absolute -> command.scale
        is ZoomCommand.Step -> adjacentNativeZoom(state, command.direction)
        ZoomCommand.Reset -> 1.0
      }
      when {
        delimitedGrid != null -> delimitedGrid?.setZoom(scale)
        pagedTextView != null -> pagedTextView?.setZoom(scale)
        textView != null -> setTextZoom(scale, requireNotNull(textView))
        else -> pdfZoomView?.setDocumentZoom(scale)
      }
      emitZoomState()
    }
  }

  private fun currentZoomState(): NitroRendererZoomState? {
    providerSession?.let { return (it as? NitroZoomableRendererSession)?.zoomState }
    delimitedGrid?.let { return it.zoomState }
    pagedTextView?.let { return it.zoomState }
    if (textView != null) return NitroRendererZoomState(textZoom, 0.5, 4.0)
    return pdfZoomView?.zoomState
  }

  private fun emitZoomState() {
    if (!capabilities.zoomable) return
    val state = currentZoomState() ?: return
    if (!state.scale.isFinite() || !state.minimum.isFinite() || !state.maximum.isFinite() ||
      state.minimum <= 0 || state.scale !in state.minimum..state.maximum) return
    onZoomChange?.invoke(ZoomChangeEvent(activeSessionId, state.scale, state.minimum, state.maximum,
      state.canZoomOut, state.canZoomIn, state.resetsToFit))
  }

  private fun setTextZoom(requested: Double, content: TextView) {
    val next = requested.coerceIn(0.5, 4.0)
    if (next == textZoom) return
    val scroll = content.parent as ScrollView
    val old = content.layout
    val line = old?.getLineForVertical((scroll.scrollY - content.paddingTop).coerceAtLeast(0))
    val character = line?.let { old.getLineStart(it) } ?: 0
    val lineOffset = line?.let { scroll.scrollY - content.paddingTop - old.getLineTop(it) } ?: 0
    val expectedGeneration = generation.current()
    val revision = ++textZoomRevision
    textZoom = next
    content.textSize = (BASE_TEXT_SIZE_SP * currentLoadOptions().textScale * next).toFloat()
    content.doOnNextLayout {
      if (textView !== content || textZoomRevision != revision || !generation.isCurrent(expectedGeneration)) return@doOnNextLayout
      val layout = content.layout
      val row = layout.getLineForOffset(character.coerceAtMost(content.length()))
      scroll.scrollTo(scroll.scrollX, (content.paddingTop + layout.getLineTop(row) + lineOffset)
        .coerceIn(0, (content.height - scroll.height).coerceAtLeast(0)))
    }
  }

  private fun postProviderAction(
    action: NitroImperativeAction,
    session: NitroRendererSession,
    operation: (NitroRendererSession) -> Unit
  ) {
    val expectedGeneration = generation.current()
    val sessionId = activeSessionId
    main.post {
      executeProviderAction(action, session, expectedGeneration, sessionId, operation)
    }
  }

  private fun executeProviderAction(
    action: NitroImperativeAction,
    session: NitroRendererSession,
    expectedGeneration: Int,
    sessionId: String,
    operation: (NitroRendererSession) -> Unit
  ) {
    if (
      !generation.isCurrent(expectedGeneration) ||
      activeSessionId != sessionId ||
      providerSession !== session
    ) return
    val error = runCatching { operation(session) }.exceptionOrNull() ?: return
    val failure = (error as? NitroImperativeActionException)?.failure
      ?: NitroImperativeActionFailure.defaultFailure(action)
    emitImperativeActionFailure(failure, sessionId)
  }

  private fun emitImperativeActionFailure(
    failure: NitroImperativeActionFailure,
    sessionId: String
  ) {
    emitError(sessionId, viewerErrorCode(failure.kind), failure.message, true)
  }

  private fun viewerErrorCode(kind: NitroImperativeFailureKind): ViewerErrorCode = when (kind) {
      NitroImperativeFailureKind.RENDERING_FAILED -> ViewerErrorCode.RENDERING_FAILED
      NitroImperativeFailureKind.WORKSHEET_NOT_FOUND -> ViewerErrorCode.WORKSHEET_NOT_FOUND
      NitroImperativeFailureKind.UNSUPPORTED_WORKBOOK_FEATURE ->
        ViewerErrorCode.UNSUPPORTED_WORKBOOK_FEATURE
      NitroImperativeFailureKind.SLIDE_NOT_FOUND -> ViewerErrorCode.SLIDE_NOT_FOUND
      NitroImperativeFailureKind.UNSUPPORTED_PRESENTATION_FEATURE ->
        ViewerErrorCode.UNSUPPORTED_PRESENTATION_FEATURE
  }

  override fun getMetadata(): ViewerMetadata = metadata
  override fun getCapabilities(): ViewerCapabilities = capabilities

  override fun providePassword(requestId: String, password: String) {
    requireImperativeInput(
      requestId,
      "password request ID",
      MAXIMUM_PASSWORD_REQUEST_ID_LENGTH_UTF16,
      allowEmpty = false
    )
    if (password.length > MAXIMUM_PASSWORD_LENGTH_UTF16) {
      main.post {
        if (passwordRequestId == requestId) {
          emitError(
            activeSessionId,
            ViewerErrorCode.SECURITY_LIMIT_EXCEEDED,
            "The password exceeds the supported length.",
            true
          )
        }
      }
      return
    }
    submitPassword(requestId, password.toCharArray())
  }

  override fun cancelPasswordRequest(requestId: String) {
    requireImperativeInput(
      requestId,
      "password request ID",
      MAXIMUM_PASSWORD_REQUEST_ID_LENGTH_UTF16,
      allowEmpty = false
    )
    main.post {
      if (passwordRequestId != requestId) return@post
      clearPasswordState()
      emitError(
        activeSessionId,
        ViewerErrorCode.PASSWORD_ENTRY_CANCELLED,
        "Password entry was cancelled.",
        true
      )
    }
  }

  override fun retryPasswordPrompt() {
    main.post {
      val requestId = passwordRequestId ?: return@post
      val format = providerPasswordContext?.format ?: pdfPasswordContext?.let { ResolvedFormat.PDF }
        ?: return@post
      val rejected = passwordReason == PasswordRequestReason.PASSWORD_REJECTED
      if (currentLoadOptions().passwordPrompt == PasswordPromptMode.NATIVE) {
        presentPasswordPrompt(requestId, rejected)
      } else {
        val event = PasswordRequiredEvent(
          requestId,
          format,
          passwordAttempt.toDouble(),
          passwordReason
        )
        if (rejected) onPasswordRejected?.invoke(event) else onPasswordRequired?.invoke(event)
      }
    }
  }

  override fun cancel() {
    val previous = activeSessionId
    generation.invalidate()
    main.post {
      clearPasswordState()
      container.showMessage("Loading cancelled")
      // Cancellation acknowledgement has a tighter budget than full renderer
      // and temporary-store teardown. The generation is already invalid and
      // the old view has been detached, so finish bounded cleanup on the next
      // main-loop turn without delaying the observable CANCELLED event.
      main.post(::releaseRenderer)
      emitError(previous, ViewerErrorCode.CANCELLED, "Document loading was cancelled.", true)
    }
  }

  override fun reload() = scheduleLoad()
  override fun clearTemporaryData() {
    providerSession?.clearTemporaryData()
    PagedTextDocument.cleanupAbandoned(File(context.cacheDir, "nitro-file-viewer-text"))
    DelimitedTextDocument.cleanupAbandoned(File(context.cacheDir, "nitro-file-viewer-tables"))
    cleanupTemporaryFiles(keepActive = true)
  }

  override fun onDropView() {
    disposeViewer()
    super.onDropView()
  }

  override fun onHostResume() {
    if (disposed.get()) return
    main.post {
      if (!disposed.get()) {
        applyPalette()
        recyclerView?.postInvalidateOnAnimation()
        pagedTextView?.postInvalidateOnAnimation()
        delimitedGrid?.postInvalidateOnAnimation()
      }
    }
  }

  override fun onHostPause() {
    if (!disposed.get()) main.post(::purgeTransientCaches)
  }

  override fun onHostDestroy() {
    disposeViewer()
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    if (options.theme == ViewerTheme.SYSTEM && !disposed.get()) {
      main.post(::applyPalette)
    }
  }

  override fun onLowMemory() {
    if (!disposed.get()) main.post(::purgeTransientCaches)
  }

  override fun onTrimMemory(level: Int) {
    if (!disposed.get() && ViewerMemoryPressurePolicy.shouldPurge(level)) {
      main.post(::purgeTransientCaches)
    }
  }

  private fun scheduleLoad() {
    if (disposed.get()) return
    val scheduledGeneration = generation.schedule()
    main.post {
      if (disposed.get() || !generation.isCurrent(scheduledGeneration)) return@post
      beginLoad(scheduledGeneration)
    }
  }

  private fun purgeTransientCaches() {
    if (disposed.get()) return
    pdfAdapter?.clear()
    pdfThumbnailAdapter?.clear()
    pagedTextView?.purgeCaches()
    delimitedGrid?.purgeCaches()
    providerSession?.clearTemporaryData()
  }

  private fun disposeViewer() {
    if (!disposed.compareAndSet(false, true)) return
    context.removeLifecycleEventListener(this)
    runCatching {
      context.applicationContext.unregisterComponentCallbacks(this)
    }
    generation.invalidate()
    releaseRenderer()
    clearPasswordState()
    cleanupTemporaryFiles(keepActive = false)
    loader.shutdownNow()
    pageRenderer.shutdown()
  }

  private fun beginLoad(currentGeneration: Int) {
    if (!generation.isCurrent(currentGeneration)) return
    releaseRenderer()
    clearPasswordState()
    val requested = source
    if (requested.uri.isBlank()) {
      container.showMessage("No local file supplied")
      return
    }
    val requestedOptions = options
    activeOptions = requestedOptions
    activeSessionId = UUID.randomUUID().toString()
    val session = activeSessionId
    container.showMessage("Opening document…")
    onLoadStart?.invoke(LoadStartEvent(session, requested.type))
    if (!generation.isCurrent(currentGeneration)) return
    progress(session, LoadingStage.VALIDATING, 0.05, currentGeneration)
    if (!generation.isCurrent(currentGeneration)) return
    loader.execute { prepare(requested, requestedOptions, session, currentGeneration) }
  }

  private fun prepare(
    source: NativeFileViewerSource,
    options: ViewerOptions,
    session: String,
    expectedGeneration: Int
  ) {
    try {
      validateSourceInput(source)
      var local = resolve(source.uri)
      val originalDirectFileName = local.file?.name
      if (local is ContentLocalSource) {
        local = stageContentSource(
          local,
          session,
          expectedGeneration,
          options.maxFileSizeBytes.toLong()
        )
      }
      val size = local.size()
      if (size > options.maxFileSizeBytes) {
        fail(session, expectedGeneration, ViewerErrorCode.SECURITY_LIMIT_EXCEEDED, "The local file exceeds maxFileSizeBytes.")
        return
      }
      progress(session, LoadingStage.DETECTING_FORMAT, 0.15, expectedGeneration)
      val format = FileFormatDetector.detect(
        local.openStream(),
        source.type,
        source.displayName,
        local.file,
        options.textEncoding.charset(),
        options.maxDecompressedSizeBytes.toLong(),
        originalDirectFileName = originalDirectFileName
      )
      if (!generation.isCurrent(expectedGeneration)) return

      when (format) {
        ResolvedFormat.PDF -> {
          val context = PdfPasswordContext(
            local,
            source,
            size,
            session,
            expectedGeneration,
            options
          )
          pdfPasswordContext = context
          openPdf(context, null)
        }
        ResolvedFormat.TXT -> {
          if (size > options.maxDecodedTextBytes) {
            throw LocalSecurityLimitException("The text document exceeds maxDecodedTextBytes.")
          }
          if (size >= PAGED_TEXT_THRESHOLD_BYTES) {
            val sourceFile = local.file
              ?: throw IllegalStateException("Large text input was not staged.")
            progress(session, LoadingStage.PARSING, 0.25, expectedGeneration)
            val document = PagedTextDocument.open(
              source = sourceFile,
              cacheDirectory = File(context.cacheDir, "nitro-file-viewer-text"),
              encoding = options.textEncoding.charset(),
              showLineNumbers = options.showLineNumbers,
              limits = PagedTextLimits(
                maxLineLengthBytes = options.maxLineLengthBytes.toInt(),
                maxDecodedTextBytes = options.maxDecodedTextBytes.toLong(),
                maxProcessingTimeMilliseconds = options.maxProcessingTimeMs.toLong()
              ),
              isCancelled = { !generation.isCurrent(expectedGeneration) }
            )
            showPagedText(document, format, source, size, session, expectedGeneration)
          } else {
            var text = local.openStream().use { input ->
              input.readBytes().toString(options.textEncoding.charset())
            }
            if (options.showLineNumbers) text = addLineNumbers(text)
            showText(text, format, source, size, session, expectedGeneration)
          }
        }
        ResolvedFormat.MARKDOWN -> {
          val markdownLimit = minOf(
            options.maxDecodedTextBytes,
            SafeMarkdownDocument.MAX_SOURCE_CHARACTERS.toDouble()
          )
          if (size > markdownLimit) {
            throw LocalSecurityLimitException(
              "The Markdown document exceeds its effective decoded-text parser limit."
            )
          }
          progress(session, LoadingStage.PARSING, 0.25, expectedGeneration)
          val sourceText = local.openStream().use { input ->
            input.readBytes().toString(options.textEncoding.charset())
          }
          val markdown = SafeMarkdownDocument.parse(
            sourceText,
            options.maxProcessingTimeMs.toLong()
          )
          val styled = MarkdownSpannableFactory.create(
            markdown,
            palette,
            options.allowExternalLinks,
            ::emitAndroidExternalLink
          )
          showText(
            markdown.text,
            format,
            source,
            size,
            session,
            expectedGeneration,
            styled,
            markdown
          )
        }
        ResolvedFormat.CSV,
        ResolvedFormat.TSV -> {
          val sourceFile = local.file ?: throw IllegalStateException("Delimited input was not staged.")
          progress(session, LoadingStage.PARSING, 0.25, expectedGeneration)
          val document = DelimitedTextDocument.open(
            source = sourceFile,
            cacheDirectory = File(context.cacheDir, "nitro-file-viewer-tables"),
            format = format,
            encoding = options.textEncoding.charset(),
            delimiterHint = options.csvDelimiter,
            hasHeader = options.csvHasHeader,
            limits = DelimitedTextLimits(
              maxRows = options.maxRowCount.toInt(),
              maxColumns = options.maxColumnCount.toInt(),
              maxPopulatedCells = options.maxPopulatedCells.toInt(),
              maxFormulaLikeCells = options.maxFormulaCount.toInt(),
              maxFieldLengthBytes = options.maxFieldLengthBytes.toInt(),
              maxLineLengthBytes = options.maxLineLengthBytes.toInt(),
              maxDecodedTextBytes = options.maxDecodedTextBytes.toLong(),
              maxProcessingTimeMilliseconds = options.maxProcessingTimeMs.toLong()
            ),
            isCancelled = { !generation.isCurrent(expectedGeneration) }
          )
          showDelimited(document, format, source, size, session, expectedGeneration)
        }
        else -> openWithProvider(
          ProviderPasswordContext(
            local,
            format,
            source,
            size,
            session,
            expectedGeneration,
            options
          ),
          null
        )
      }
    } catch (error: FileFormatDetectionException) {
      val code = when (error.kind) {
        FileFormatDetectionException.Kind.MISMATCH,
        FileFormatDetectionException.Kind.CORRUPTED -> ViewerErrorCode.CORRUPTED_DOCUMENT
        FileFormatDetectionException.Kind.LIMIT -> ViewerErrorCode.SECURITY_LIMIT_EXCEEDED
        FileFormatDetectionException.Kind.UNSUPPORTED_ENCRYPTION ->
          ViewerErrorCode.ENCRYPTED_DOCUMENT_UNSUPPORTED
        else -> ViewerErrorCode.UNSUPPORTED_FORMAT
      }
      fail(session, expectedGeneration, code, "The local file format could not be identified safely.")
    } catch (_: java.io.FileNotFoundException) {
      fail(session, expectedGeneration, ViewerErrorCode.FILE_NOT_FOUND, "The local file no longer exists.")
    } catch (_: SecurityException) {
      fail(session, expectedGeneration, ViewerErrorCode.FILE_ACCESS_DENIED, "The local file could not be opened.")
    } catch (error: InvalidSourceException) {
      fail(session, expectedGeneration, ViewerErrorCode.INVALID_SOURCE, error.message ?: "The local source is invalid.")
    } catch (error: LocalSecurityLimitException) {
      fail(session, expectedGeneration, ViewerErrorCode.SECURITY_LIMIT_EXCEEDED, error.message ?: "A local security limit was exceeded.")
    } catch (error: MarkdownSecurityLimitException) {
      fail(session, expectedGeneration, ViewerErrorCode.SECURITY_LIMIT_EXCEEDED, error.message ?: "A Markdown security limit was exceeded.")
    } catch (error: MarkdownParsingTimeoutException) {
      fail(session, expectedGeneration, ViewerErrorCode.PARSING_TIMEOUT, error.message ?: "Markdown parsing timed out.")
    } catch (error: PagedTextException) {
      val code = when (error.kind) {
        PagedTextException.Kind.CORRUPTED -> ViewerErrorCode.CORRUPTED_DOCUMENT
        PagedTextException.Kind.LIMIT -> ViewerErrorCode.SECURITY_LIMIT_EXCEEDED
        PagedTextException.Kind.CANCELLED -> ViewerErrorCode.CANCELLED
        PagedTextException.Kind.TIMEOUT -> ViewerErrorCode.PARSING_TIMEOUT
      }
      fail(session, expectedGeneration, code, error.message ?: "Text indexing failed.")
    } catch (_: OutOfMemoryError) {
      fail(session, expectedGeneration, ViewerErrorCode.OUT_OF_MEMORY, "The document exceeded the available rendering memory.")
    } catch (error: DelimitedTextException) {
      val code = when (error.kind) {
        DelimitedTextException.Kind.CORRUPTED -> ViewerErrorCode.CORRUPTED_DOCUMENT
        DelimitedTextException.Kind.LIMIT -> ViewerErrorCode.SECURITY_LIMIT_EXCEEDED
        DelimitedTextException.Kind.CELL_LIMIT -> ViewerErrorCode.CELL_LIMIT_EXCEEDED
        DelimitedTextException.Kind.CANCELLED -> ViewerErrorCode.CANCELLED
        DelimitedTextException.Kind.TIMEOUT -> ViewerErrorCode.PARSING_TIMEOUT
      }
      fail(session, expectedGeneration, code, error.message ?: "Delimited text parsing failed.")
    } catch (_: Throwable) {
      fail(session, expectedGeneration, ViewerErrorCode.RENDERING_FAILED, "The local file could not be rendered.")
    }
  }

  private fun openWithProvider(
    pending: ProviderPasswordContext,
    password: CharArray?
  ) {
    if (!generation.isCurrent(pending.expectedGeneration)) {
      password?.fill('\u0000')
      return
    }
    val formatName = pending.format.name.lowercase()
    val provider = NitroRendererProviderRegistry.providerFor(formatName)
    if (provider == null) {
      password?.fill('\u0000')
      fail(
        pending.session,
        pending.expectedGeneration,
        ViewerErrorCode.UNSUPPORTED_FORMAT,
        "The $formatName renderer provider is not configured in this build."
      )
      return
    }

    progress(
      pending.session,
      if (password == null) LoadingStage.PARSING else LoadingStage.DECRYPTING,
      if (password == null) 0.25 else 0.2,
      pending.expectedGeneration
    )
    val request = NitroRendererRequest(
      context,
      pending.local.uri,
      pending.local.file,
      formatName,
      pending.source.displayName,
      pending.source.mimeType,
      password,
      pending.options.allowCopy,
      pending.options.allowExternalLinks,
      pending.options.maxDecompressedSizeBytes.toLong(),
      pending.options.maxPageCount.toInt(),
      pending.options.maxWorksheetCount.toInt(),
      pending.options.maxSlideCount.toInt(),
      pending.options.maxRowCount.toInt(),
      pending.options.maxColumnCount.toInt(),
      pending.options.maxPopulatedCells.toInt(),
      pending.options.maxFormulaCount.toInt(),
      pending.options.maxFormulaRecursionDepth.toInt(),
      pending.options.maxXmlDepth.toInt(),
      pending.options.maxRelationshipCount.toInt(),
      pending.options.maxSharedStringCount.toInt(),
      pending.options.maxStyleCount.toInt(),
      pending.options.maxEmbeddedObjectCount.toInt(),
      pending.options.maxDecodedImagePixels.toInt(),
      pending.options.maxFieldLengthBytes.toInt(),
      pending.options.maxLineLengthBytes.toInt(),
      pending.options.maxDecodedTextBytes.toLong(),
      pending.options.maxProcessingTimeMs.toLong(),
      pending.options.maxRenderingTimeMs.toLong(),
      pending.options.maxCacheBytes.toLong()
    )
    val task = provider.prepare(
      request,
      { stage, value ->
        progress(
          pending.session,
          stage.toLoadingStage(),
          value.coerceIn(0.2, 0.95),
          pending.expectedGeneration
        )
      },
      { result ->
        password?.fill('\u0000')
        main.post { handleProviderResult(result, pending, password != null) }
      }
    )
    providerTask = task
    if (!generation.isCurrent(pending.expectedGeneration)) task.cancel()
  }

  private fun handleProviderResult(
    result: NitroRendererResult,
    pending: ProviderPasswordContext,
    suppliedPassword: Boolean
  ) {
    if (!generation.isCurrent(pending.expectedGeneration)) {
      if (result is NitroRendererResult.Success) result.session.close()
      return
    }
    providerTask = null

    when (result) {
      is NitroRendererResult.Success -> {
        clearPasswordState()
        providerPasswordContext = null
        providerSession?.close()
        providerSession = result.session
        (result.session as? NitroAppearanceAwareSession)?.applyPalette(palette)
        result.session.setEventHandlers(
          NitroRendererSessionEvents(
            onPageChange = { page, pageCount ->
              dispatchProviderEvent(pending, result.session) {
                onPageChange?.invoke(PageChangeEvent(page.toDouble(), pageCount.toDouble()))
              }
            },
            onWorksheetChange = { index, name, worksheetCount ->
              dispatchProviderEvent(pending, result.session) {
                onWorksheetChange?.invoke(
                  WorksheetChangeEvent(index.toDouble(), name, worksheetCount.toDouble())
                )
              }
            },
            onCellSelect = { worksheet, reference, displayValue, formula ->
              dispatchProviderEvent(pending, result.session) {
                onCellSelect?.invoke(
                  CellSelectEvent(worksheet, reference, displayValue, formula)
                )
              }
            },
            onSlideChange = { slide, slideCount ->
              dispatchProviderEvent(pending, result.session) {
                onSlideChange?.invoke(SlideChangeEvent(slide.toDouble(), slideCount.toDouble()))
              }
            },
            onLinkPress = { uri ->
              dispatchProviderEvent(pending, result.session) {
                emitAndroidExternalLink(uri, pending.options.allowExternalLinks)
              }
            },
            onSearchResult = { query, index, total ->
              dispatchProviderEvent(pending, result.session) {
                onSearchResult?.invoke(
                  SearchResultEvent(query, index.toDouble(), total.toDouble())
                )
              }
            },
            onError = { error ->
              handleProviderRuntimeError(
                error,
                result.session,
                pending.session,
                pending.expectedGeneration
              )
            }
          )
        )
        (result.session as? NitroZoomableRendererSession)?.setZoomChangeListener {
          dispatchProviderEvent(pending, result.session, ::emitZoomState)
        }
        container.show(result.session.view)

        val suppliedMetadata = result.session.metadata
        val suppliedCapabilities = result.session.capabilities
        runCatching { result.session.setZoom(pending.options.initialZoom) }
        when {
          suppliedCapabilities.supportsWorksheets && suppliedMetadata.worksheetCount > 0 -> {
            val worksheet = pending.options.initialWorksheet.toInt()
              .coerceIn(0, suppliedMetadata.worksheetCount - 1)
            runCatching { result.session.goToWorksheet(worksheet.toString()) }
          }
          suppliedCapabilities.supportsSlides && suppliedMetadata.slideCount > 0 -> {
            val slide = pending.options.initialSlide.toInt()
              .coerceIn(1, suppliedMetadata.slideCount)
            runCatching { result.session.goToSlide(slide) }
          }
          suppliedCapabilities.paginated && suppliedMetadata.pageCount > 0 -> {
            val page = pending.options.initialPage.toInt()
              .coerceIn(1, suppliedMetadata.pageCount)
            runCatching { result.session.goToPage(page) }
          }
        }
        activeSessionId = pending.session
        finishReady(
          ViewerMetadata(
            pending.format,
            pending.source.displayName,
            pending.source.mimeType,
            pending.size,
            suppliedMetadata.title,
            suppliedMetadata.author,
            suppliedMetadata.pageCount.toDouble(),
            suppliedMetadata.worksheetCount.toDouble(),
            suppliedMetadata.slideCount.toDouble(),
            suppliedMetadata.isEncrypted
          ),
          ViewerCapabilities(
            suppliedCapabilities.paginated,
            suppliedCapabilities.searchable,
            suppliedCapabilities.selectable,
            suppliedCapabilities.zoomable,
            suppliedMetadata.isEncrypted,
            false,
            suppliedCapabilities.encryptionSupported,
            pending.options.allowCopy && suppliedCapabilities.copyingPermitted,
            suppliedCapabilities.supportsThumbnails,
            suppliedCapabilities.supportsTextReflow,
            suppliedCapabilities.supportsWorksheets,
            suppliedCapabilities.supportsCellSelection,
            suppliedCapabilities.supportsCharts,
            suppliedCapabilities.supportsSlides,
            suppliedCapabilities.supportsSpeakerNotes,
            suppliedCapabilities.supportsPresentationMode,
            suppliedCapabilities.supportsAnimations
          ),
          pending.expectedGeneration
        )
      }
      is NitroRendererResult.Failure -> when (val error = result.error) {
        NitroRendererError.PasswordRequired -> {
          providerPasswordContext = pending
          requestPassword(
            false,
            pending.format,
            pending.session,
            pending.expectedGeneration,
            pending.options
          )
        }
        NitroRendererError.PasswordRejected -> {
          providerPasswordContext = pending
          requestPassword(
            suppliedPassword,
            pending.format,
            pending.session,
            pending.expectedGeneration,
            pending.options
          )
        }
        is NitroRendererError.UnsupportedEncryption -> fail(
          pending.session,
          pending.expectedGeneration,
          ViewerErrorCode.UNSUPPORTED_ENCRYPTION_ALGORITHM,
          error.detail
        )
        is NitroRendererError.UnsupportedEncryptedDocument -> fail(
          pending.session,
          pending.expectedGeneration,
          ViewerErrorCode.ENCRYPTED_DOCUMENT_UNSUPPORTED,
          error.detail
        )
        is NitroRendererError.CorruptedDocument -> fail(
          pending.session,
          pending.expectedGeneration,
          ViewerErrorCode.CORRUPTED_DOCUMENT,
          error.detail
        )
        is NitroRendererError.SecurityLimitExceeded -> fail(
          pending.session,
          pending.expectedGeneration,
          ViewerErrorCode.SECURITY_LIMIT_EXCEEDED,
          error.detail
        )
        is NitroRendererError.CellLimitExceeded -> fail(
          pending.session,
          pending.expectedGeneration,
          ViewerErrorCode.CELL_LIMIT_EXCEEDED,
          error.detail
        )
        is NitroRendererError.SlideLimitExceeded -> fail(
          pending.session,
          pending.expectedGeneration,
          ViewerErrorCode.SLIDE_LIMIT_EXCEEDED,
          error.detail
        )
        is NitroRendererError.ParsingTimedOut -> fail(
          pending.session,
          pending.expectedGeneration,
          ViewerErrorCode.PARSING_TIMEOUT,
          error.detail
        )
        NitroRendererError.Cancelled -> fail(
          pending.session,
          pending.expectedGeneration,
          ViewerErrorCode.CANCELLED,
          error.detail
        )
        is NitroRendererError.RenderingFailed -> fail(
          pending.session,
          pending.expectedGeneration,
          ViewerErrorCode.RENDERING_FAILED,
          error.detail
        )
        is NitroRendererError.ActionFailed -> fail(
          pending.session,
          pending.expectedGeneration,
          viewerErrorCode(error.failure.kind),
          error.failure.message
        )
      }
    }
  }

  private fun dispatchProviderEvent(
    pending: ProviderPasswordContext,
    session: NitroRendererSession,
    event: () -> Unit
  ) {
    main.post {
      if (
        generation.isCurrent(pending.expectedGeneration) &&
        providerSession === session
      ) event()
    }
  }

  private fun handleProviderRuntimeError(
    error: NitroRendererError,
    rendererSession: NitroRendererSession,
    session: String,
    expectedGeneration: Int
  ) {
    if (error is NitroRendererError.ActionFailed) {
      main.post {
        if (
          generation.isCurrent(expectedGeneration) &&
          viewerFailureMatchesRenderer(rendererSession, providerSession, session, activeSessionId)
        ) emitImperativeActionFailure(error.failure, session)
      }
      return
    }
    val (code, message) = when (error) {
      NitroRendererError.PasswordRequired,
      NitroRendererError.PasswordRejected ->
        ViewerErrorCode.RENDERING_FAILED to "The encrypted document renderer stopped unexpectedly."
      is NitroRendererError.UnsupportedEncryption ->
        ViewerErrorCode.UNSUPPORTED_ENCRYPTION_ALGORITHM to error.detail
      is NitroRendererError.UnsupportedEncryptedDocument ->
        ViewerErrorCode.ENCRYPTED_DOCUMENT_UNSUPPORTED to error.detail
      is NitroRendererError.CorruptedDocument ->
        ViewerErrorCode.CORRUPTED_DOCUMENT to error.detail
      is NitroRendererError.SecurityLimitExceeded ->
        ViewerErrorCode.SECURITY_LIMIT_EXCEEDED to error.detail
      is NitroRendererError.CellLimitExceeded ->
        ViewerErrorCode.CELL_LIMIT_EXCEEDED to error.detail
      is NitroRendererError.SlideLimitExceeded ->
        ViewerErrorCode.SLIDE_LIMIT_EXCEEDED to error.detail
      is NitroRendererError.ParsingTimedOut ->
        ViewerErrorCode.PARSING_TIMEOUT to error.detail
      NitroRendererError.Cancelled -> ViewerErrorCode.CANCELLED to error.detail
      is NitroRendererError.RenderingFailed -> ViewerErrorCode.RENDERING_FAILED to error.detail
      is NitroRendererError.ActionFailed -> error("Handled above")
    }
    fail(session, expectedGeneration, code, message, expectedRendererSession = rendererSession)
  }

  private fun openPdf(
    pending: PdfPasswordContext,
    passwordUtf8: ByteArray?
  ) {
    if (!generation.isCurrent(pending.expectedGeneration)) {
      passwordUtf8?.fill(0)
      return
    }
    val options = pending.options
    try {
      val backend = IsolatedPdfDocumentBackend.open(
        context,
        pending.local.openDescriptor(),
        passwordUtf8,
        options.maxPageCount.toLong().coerceIn(1, 100_000).toInt(),
        options.maxRelationshipCount.toLong()
          .coerceIn(0, IsolatedPdfProtocol.MAXIMUM_OUTLINE_ITEMS_LIMIT.toLong())
          .toInt(),
        options.maxXmlDepth.toLong()
          .coerceIn(1, IsolatedPdfProtocol.MAXIMUM_OUTLINE_DEPTH_LIMIT.toLong())
          .toInt(),
        if (passwordUtf8 == null) {
          options.maxProcessingTimeMs.toLong()
        } else {
          minOf(options.maxProcessingTimeMs.toLong(), PASSWORD_VALIDATION_TIMEOUT_MILLISECONDS)
        },
        options.maxRenderingTimeMs.toLong()
      )
      if (!generation.isCurrent(pending.expectedGeneration)) {
        backend.close()
        return
      }
      showPdf(backend, pending)
    } catch (_: PdfBackendPasswordException) {
      requestPassword(
        rejected = passwordUtf8 != null,
        format = ResolvedFormat.PDF,
        session = pending.session,
        expectedGeneration = pending.expectedGeneration,
        loadOptions = pending.options
      )
    } catch (error: PdfBackendUnsupportedSecurityException) {
      fail(
        pending.session,
        pending.expectedGeneration,
        ViewerErrorCode.UNSUPPORTED_ENCRYPTION_ALGORITHM,
        error.message ?: "The PDF encryption algorithm is unsupported."
      )
    } catch (error: PdfBackendSecurityLimitException) {
      fail(
        pending.session,
        pending.expectedGeneration,
        ViewerErrorCode.SECURITY_LIMIT_EXCEEDED,
        error.message ?: "The PDF exceeded a security limit."
      )
    } catch (error: PdfBackendCorruptedException) {
      fail(
        pending.session,
        pending.expectedGeneration,
        ViewerErrorCode.CORRUPTED_DOCUMENT,
        error.message ?: "The PDF is corrupted."
      )
    } catch (error: PdfBackendTimeoutException) {
      fail(
        pending.session,
        pending.expectedGeneration,
        ViewerErrorCode.PARSING_TIMEOUT,
        error.message ?: "The isolated PDF parser timed out."
      )
    } catch (error: PdfBackendException) {
      fail(
        pending.session,
        pending.expectedGeneration,
        ViewerErrorCode.RENDERING_FAILED,
        error.message ?: "The isolated PDF process failed."
      )
    }
  }

  private fun showPdf(
    backend: PdfDocumentBackend,
    pending: PdfPasswordContext
  ) {
    main.post {
      if (!generation.isCurrent(pending.expectedGeneration)) {
        backend.close()
        return@post
      }
      val options = pending.options
      clearPasswordState()
      lateinit var thumbnailList: RecyclerView
      lateinit var thumbnailAdapter: PdfThumbnailAdapter
      var lastReportedPage = -1
      val reportPage: (Int) -> Unit = { page ->
        val bounded = page.coerceIn(0, backend.pageCount - 1)
        if (bounded != lastReportedPage) {
          lastReportedPage = bounded
          thumbnailAdapter.setSelectedPage(bounded)
          thumbnailAdapter.refreshVisibleState(thumbnailList)
          thumbnailList.post { thumbnailAdapter.refreshVisibleState(thumbnailList) }
          val animatorsEnabled = Build.VERSION.SDK_INT < Build.VERSION_CODES.O ||
            ValueAnimator.areAnimatorsEnabled()
          if (shouldAnimateNativeDocumentNavigation(animatorsEnabled)) {
            thumbnailList.smoothScrollToPosition(bounded)
          } else {
            thumbnailList.scrollToPosition(bounded)
          }
          onPageChange?.invoke(
            PageChangeEvent((bounded + 1).toDouble(), backend.pageCount.toDouble())
          )
        }
      }
      val density = context.resources.displayMetrics.density
      val list = PdfZoomRecyclerView(context).apply {
        // Pages sit on a quiet backdrop with a gap at each page break, as on iOS.
        setBackgroundColor(palette.header)
        if (options.pdfDisplayMode != PdfDisplayMode.SINGLE_PAGE) {
          addItemDecoration(PageGapDecoration((8 * density).toInt()))
        }
        addOnScrollListener(object : RecyclerView.OnScrollListener() {
          override fun onScrolled(recyclerView: RecyclerView, dx: Int, dy: Int) {
            val manager = layoutManager as? LinearLayoutManager ?: return
            val first = manager.findFirstVisibleItemPosition()
            val last = manager.findLastVisibleItemPosition()
            if (first < 0 || last < first) return
            var current = first
            var largestVisibleHeight = -1
            for (position in first..last) {
              val pageView = manager.findViewByPosition(position) ?: continue
              val visibleHeight = minOf(pageView.bottom, recyclerView.height) -
                maxOf(pageView.top, 0)
              if (visibleHeight > largestVisibleHeight) {
                largestVisibleHeight = visibleHeight
                current = position
              }
            }
            reportPage(current)
          }
        })
      }
      val cacheBytes = options.maxCacheBytes.toLong().coerceAtMost(Int.MAX_VALUE.toLong()).toInt()
      val thumbnailCacheBytes = maxOf(1, cacheBytes / 8)
      val backendFailure: (Throwable) -> Unit = { error ->
        failPdfBackend(backend, pending.expectedGeneration, error)
      }
      val pageAdapter = PdfPageAdapter(
        backend,
        pageRenderer,
        maxOf(1, cacheBytes - thumbnailCacheBytes),
        options.maxRelationshipCount.toLong().coerceIn(0, 512).toInt(),
        options.allowCopy && backend.copyingPermitted,
        options.pdfDisplayMode == PdfDisplayMode.SINGLE_PAGE,
        { page ->
          list.showPageTop(page)
          reportPage(page)
        },
        { uri ->
          if (
            generation.isCurrent(pending.expectedGeneration) &&
            pdfBackend === backend
          ) {
            emitAndroidExternalLink(uri, pending.options.allowExternalLinks)
          }
        },
        backendFailure
      )
      list.installAdapter(pageAdapter)
      if (options.pdfDisplayMode == PdfDisplayMode.SINGLE_PAGE) {
        PagerSnapHelper().attachToRecyclerView(list)
      }
      thumbnailAdapter = PdfThumbnailAdapter(
        backend,
        pageRenderer,
        thumbnailCacheBytes,
        backendFailure
      ) { page ->
        list.showPageTop(page)
        reportPage(page)
      }
      val showsThumbnails = backend.pageCount > 1
      thumbnailList = RecyclerView(context).apply {
        layoutManager = LinearLayoutManager(context, RecyclerView.HORIZONTAL, false)
        itemAnimator = null
        adapter = thumbnailAdapter
        setPadding(
          (6 * density).toInt(),
          (4 * density).toInt(),
          (6 * density).toInt(),
          (4 * density).toInt()
        )
        clipToPadding = false
        visibility = if (showsThumbnails) View.VISIBLE else View.GONE
        contentDescription = "Page thumbnails"
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
      }
      val outlinePanel = if (backend.outline.isEmpty()) {
        null
      } else {
        PdfOutlinePanel(context, backend.outline, palette) { item ->
          list.showPageTop(item.pageIndex)
          reportPage(item.pageIndex)
        }
      }
      // One bottom bar, as on iOS: the outline toggle first, then the page
      // thumbnails centred in the remaining width.
      val chrome = LinearLayout(context).apply {
        orientation = LinearLayout.HORIZONTAL
        setBackgroundColor(palette.header)
        outlinePanel?.let { panel ->
          addView(
            panel.toggle,
            LinearLayout.LayoutParams(
              (52 * density).toInt(),
              LinearLayout.LayoutParams.MATCH_PARENT
            ).apply { marginStart = (4 * density).toInt() }
          )
        }
        addView(
          FrameLayout(context).apply {
            addView(
              thumbnailList,
              FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT,
                FrameLayout.LayoutParams.MATCH_PARENT,
                Gravity.CENTER_HORIZONTAL
              )
            )
          },
          LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT, 1f)
        )
      }
      val documentView = LinearLayout(context).apply {
        setBackgroundColor(palette.background)
        orientation = LinearLayout.VERTICAL
        addView(
          FrameLayout(context).apply {
            addView(
              list,
              FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
              )
            )
            outlinePanel?.let { panel ->
              addView(
                panel,
                FrameLayout.LayoutParams(
                  FrameLayout.LayoutParams.MATCH_PARENT,
                  FrameLayout.LayoutParams.MATCH_PARENT
                )
              )
            }
          },
          LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f)
        )
        addView(chrome, LinearLayout.LayoutParams(
          LinearLayout.LayoutParams.MATCH_PARENT,
          if (showsThumbnails || outlinePanel != null) (76 * density).toInt() else 0
        ))
        protectBottomChromeFromSystemBars()
      }
      pdfBackend = backend
      pdfAdapter = pageAdapter
      pdfThumbnailAdapter = thumbnailAdapter
      pdfChromeView = chrome
      pdfOutlinePanel = outlinePanel
      recyclerView = list
      pdfZoomView = list
      list.onZoomChange = {
        if (generation.isCurrent(pending.expectedGeneration) && pdfZoomView === list) emitZoomState()
      }
      container.show(documentView)

      val initialPage = (options.initialPage.toInt() - 1).coerceIn(0, backend.pageCount - 1)
      list.showPageTop(initialPage)
      list.setDocumentZoom(options.initialZoom)
      reportPage(initialPage)

      val nextMetadata = ViewerMetadata(
        ResolvedFormat.PDF,
        pending.source.displayName,
        pending.source.mimeType.ifEmpty { "application/pdf" },
        pending.size,
        backend.title,
        backend.author,
        backend.pageCount.toDouble(),
        0.0,
        0.0,
        backend.isEncrypted
      )
      val nextCapabilities = ViewerCapabilities(
        true,
        true,
        true,
        true,
        backend.isEncrypted,
        false,
        true,
        options.allowCopy && backend.copyingPermitted,
        true,
        false,
        false,
        false,
        false,
        false,
        false,
        false,
        false
      )
      finishReady(nextMetadata, nextCapabilities, pending.expectedGeneration)
    }
  }

  private fun showText(
    text: String,
    format: ResolvedFormat,
    source: NativeFileViewerSource,
    size: Double,
    session: String,
    expectedGeneration: Int,
    styledText: CharSequence = text,
    parsedMarkdown: SafeMarkdownDocument? = null
  ) {
    main.post {
      if (!generation.isCurrent(expectedGeneration)) return@post
      val renderOptions = currentLoadOptions()
      val content = TextView(context).apply {
        this.text = styledText
        textSize = (BASE_TEXT_SIZE_SP * renderOptions.textScale).toFloat()
        setTextColor(palette.text)
        setBackgroundColor(palette.surface)
        // Match the iOS UITextView defaults: 5 pt line-fragment padding at the
        // sides, 8 pt container inset above and below; dp, not raw pixels.
        val density = resources.displayMetrics.density
        val horizontal = (5 * density).roundToInt()
        val vertical = (8 * density).roundToInt()
        setPadding(horizontal, vertical, horizontal, vertical)
        setTextIsSelectable(renderOptions.allowCopy)
        setHorizontallyScrolling(!renderOptions.wrapText)
        if (format == ResolvedFormat.MARKDOWN && renderOptions.allowExternalLinks) {
          movementMethod = LinkMovementMethod.getInstance()
        }
      }
      textDocumentContent = text
      textDocumentStyledContent = styledText
      markdownDocument = parsedMarkdown
      textSearchResults = emptyList()
      textSearchIndex = -1
      textSearchQuery = ""
      textSearchTotal = 0
      val scroll = ScrollView(context).apply {
        setBackgroundColor(palette.background)
        addView(content)
      }
      textView = content
      textZoom = 1.0
      container.show(scroll)
      setTextZoom(renderOptions.initialZoom, content)
      activeSessionId = session
      finishReady(
        ViewerMetadata(format, source.displayName, source.mimeType, size, "", "", 0.0, 0.0, 0.0, false),
        ViewerCapabilities(
          false,
          true,
          renderOptions.allowCopy,
          true,
          false,
          false,
          false,
          renderOptions.allowCopy,
          false,
          true,
          false,
          false,
          false,
          false,
          false,
          false,
          false
        ),
        expectedGeneration
      )
    }
  }

  private fun showPagedText(
    document: PagedTextDocument,
    format: ResolvedFormat,
    source: NativeFileViewerSource,
    size: Double,
    session: String,
    expectedGeneration: Int
  ) {
    main.post {
      if (!generation.isCurrent(expectedGeneration)) {
        document.close()
        return@post
      }
      val renderOptions = currentLoadOptions()
      val content = PagedTextView(
        context = context,
        document = document,
        pageLoader = pageRenderer,
        maxCacheBytes = renderOptions.maxCacheBytes.toInt(),
        allowCopy = renderOptions.allowCopy,
        wrapText = renderOptions.wrapText,
        textScale = renderOptions.textScale,
        initialPalette = palette
      )
      pagedTextDocument = document
      pagedTextView = content
      content.setZoom(renderOptions.initialZoom)
      pagedTextSearchResults = emptyList()
      pagedTextSearchIndex = -1
      pagedTextSearchQuery = ""
      pagedTextSearchTotal = 0
      container.show(content)
      activeSessionId = session
      finishReady(
        ViewerMetadata(format, source.displayName, source.mimeType, size, "", "", 0.0, 0.0, 0.0, false),
        ViewerCapabilities(
          false,
          true,
          renderOptions.allowCopy,
          true,
          false,
          false,
          false,
          renderOptions.allowCopy,
          false,
          true,
          false,
          false,
          false,
          false,
          false,
          false,
          false
        ),
        expectedGeneration
      )
    }
  }

  private fun emitAndroidExternalLink(uri: String) {
    emitAndroidExternalLink(uri, currentLoadOptions().allowExternalLinks)
  }

  private fun emitAndroidExternalLink(uri: String, allowExternalLinks: Boolean) {
    if (!allowExternalLinks) return
    val safeUri = SafeExternalUri.sanitize(uri) ?: return
    onLinkPress?.invoke(LinkPressEvent(safeUri, true))
  }

  private fun showDelimited(
    document: DelimitedTextDocument,
    format: ResolvedFormat,
    source: NativeFileViewerSource,
    size: Double,
    session: String,
    expectedGeneration: Int
  ) {
    main.post {
      if (!generation.isCurrent(expectedGeneration)) {
        document.close()
        return@post
      }
      val renderOptions = currentLoadOptions()
      val grid = DelimitedGridView(
        context,
        document,
        pageRenderer,
        renderOptions.maxCacheBytes.toInt().coerceAtMost(Int.MAX_VALUE),
        palette
      ) { row, column, value ->
        if (
          generation.isCurrent(expectedGeneration) &&
          delimitedDocument === document
        ) {
          val formula = when (value.firstOrNull()) {
            '=', '+', '-', '@' -> value
            else -> ""
          }
          onCellSelect?.invoke(
            CellSelectEvent("Sheet1", cellReference(row, column), value, formula)
          )
        }
      }
      delimitedDocument = document
      delimitedGrid = grid
      grid.onZoomChange = { if (generation.isCurrent(expectedGeneration) && delimitedGrid === grid) emitZoomState() }
      grid.setZoom(renderOptions.initialZoom)
      activeSessionId = session
      container.show(grid)
      finishReady(
        ViewerMetadata(
          format,
          source.displayName,
          source.mimeType,
          size,
          "",
          "",
          0.0,
          1.0,
          0.0,
          false
        ),
        ViewerCapabilities(
          false,
          true,
          false,
          true,
          false,
          false,
          false,
          false,
          false,
          false,
          true,
          true,
          false,
          false,
          false,
          false,
          false
        ),
        expectedGeneration
      )
      if (generation.isCurrent(expectedGeneration)) {
        onWorksheetChange?.invoke(WorksheetChangeEvent(0.0, "Sheet1", 1.0))
      }
    }
  }

  private fun searchText(query: String) {
    textSearchQuery = query
    textSearchResults = emptyList()
    textSearchIndex = -1
    textSearchTotal = 0
    if (query.isEmpty()) {
      textView?.text = textDocumentStyledContent
      onSearchResult?.invoke(SearchResultEvent(query, 0.0, 0.0))
      return
    }

    val results = ArrayList<IntRange>()
    var location = 0
    while (location < textDocumentContent.length) {
      val found = textDocumentContent.indexOf(query, location, ignoreCase = true)
      if (found < 0) break
      textSearchTotal += 1
      if (results.size < 10_000) results += found until (found + query.length)
      location = maxOf(found + query.length, location + 1)
    }
    textSearchResults = results
    textSearchIndex = if (results.isEmpty()) -1 else 0
    applyTextSearchHighlights()
    onSearchResult?.invoke(
      SearchResultEvent(query, if (results.isEmpty()) 0.0 else 1.0, textSearchTotal.toDouble())
    )
  }

  private fun moveTextSearch(offset: Int) {
    if (textSearchResults.isEmpty()) return
    textSearchIndex = (
      textSearchIndex + offset + textSearchResults.size
    ) % textSearchResults.size
    applyTextSearchHighlights()
    onSearchResult?.invoke(
      SearchResultEvent(
        textSearchQuery,
        (textSearchIndex + 1).toDouble(),
        textSearchTotal.toDouble()
      )
    )
  }

  private fun searchPagedText(
    document: PagedTextDocument,
    query: String,
    expectedGeneration: Int
  ) {
    val maximumProcessingTime = currentLoadOptions().maxProcessingTimeMs.toLong()
    pagedTextSearchQuery = query
    pagedTextSearchResults = emptyList()
    pagedTextSearchIndex = -1
    pagedTextSearchTotal = 0
    pagedTextView?.setSearchResults(emptyList(), -1)
    if (query.isEmpty()) {
      onSearchResult?.invoke(SearchResultEvent(query, 0.0, 0.0))
      return
    }

    pageRenderer.execute {
      try {
        val result = document.search(
          query = query,
          maxProcessingTimeMilliseconds = maximumProcessingTime,
          isCancelled = {
            !generation.isCurrent(expectedGeneration) || pagedTextDocument !== document
          }
        )
        main.post {
          if (
            !generation.isCurrent(expectedGeneration) ||
            pagedTextDocument !== document ||
            pagedTextSearchQuery != query
          ) return@post
          pagedTextSearchResults = result.hits
          pagedTextSearchTotal = result.total
          pagedTextSearchIndex = if (result.hits.isEmpty()) -1 else 0
          pagedTextView?.setSearchResults(result.hits, pagedTextSearchIndex)
          onSearchResult?.invoke(
            SearchResultEvent(
              query,
              if (result.hits.isEmpty()) 0.0 else 1.0,
              result.total.toDouble()
            )
          )
        }
      } catch (error: PagedTextException) {
        main.post {
          if (!generation.isCurrent(expectedGeneration) || pagedTextDocument !== document) return@post
          val code = when (error.kind) {
            PagedTextException.Kind.TIMEOUT -> ViewerErrorCode.PARSING_TIMEOUT
            PagedTextException.Kind.CANCELLED -> ViewerErrorCode.CANCELLED
            PagedTextException.Kind.LIMIT -> ViewerErrorCode.SECURITY_LIMIT_EXCEEDED
            PagedTextException.Kind.CORRUPTED -> ViewerErrorCode.CORRUPTED_DOCUMENT
          }
          emitError(activeSessionId, code, error.message ?: "Text search failed.", true)
        }
      }
    }
  }

  private fun movePagedTextSearch(offset: Int) {
    if (pagedTextSearchResults.isEmpty()) return
    pagedTextSearchIndex = (
      pagedTextSearchIndex + offset + pagedTextSearchResults.size
    ) % pagedTextSearchResults.size
    pagedTextView?.setSearchResults(pagedTextSearchResults, pagedTextSearchIndex)
    onSearchResult?.invoke(
      SearchResultEvent(
        pagedTextSearchQuery,
        (pagedTextSearchIndex + 1).toDouble(),
        pagedTextSearchTotal.toDouble()
      )
    )
  }

  private fun applyTextSearchHighlights() {
    val content = SpannableString(textDocumentStyledContent)
    textSearchResults.forEachIndexed { index, range ->
      content.setSpan(
        BackgroundColorSpan(
          if (index == textSearchIndex) {
            palette.activeSearchHighlight
          } else {
            palette.searchHighlight
          }
        ),
        range.first,
        range.last + 1,
        Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
      )
    }
    textView?.apply {
      text = content
      textSearchResults.getOrNull(textSearchIndex)?.let { bringPointIntoView(it.first) }
    }
  }

  private fun searchPdf(
    backend: PdfDocumentBackend,
    query: String,
    expectedGeneration: Int
  ) {
    val maximumProcessingTime = currentLoadOptions().maxProcessingTimeMs.toLong()
    pdfSearchQuery = query
    pdfSearchResults = emptyList()
    pdfSearchIndex = -1
    pdfSearchTotal = 0
    pdfAdapter?.setSearchHighlights(emptyMap())
    if (query.isEmpty()) {
      onSearchResult?.invoke(SearchResultEvent(query, 0.0, 0.0))
      return
    }

    val started = System.nanoTime()
    pageRenderer.execute {
      val results = ArrayList<PdfSearchHit>()
      var total = 0L
      var timedOut = false
      try {
        for (pageIndex in 0 until backend.pageCount) {
          if (!generation.isCurrent(expectedGeneration)) return@execute
          val elapsedMilliseconds = (System.nanoTime() - started) / 1_000_000
          if (elapsedMilliseconds > maximumProcessingTime) {
            timedOut = true
            break
          }
          val matches = backend.searchPage(pageIndex, query)
          matches.forEach { bounds ->
            total += 1
            if (results.size < 10_000) {
              results += PdfSearchHit(pageIndex, bounds)
            }
          }
        }
      } catch (error: Throwable) {
        if (!generation.isCurrent(expectedGeneration)) return@execute
        failPdfBackend(backend, expectedGeneration, error)
        return@execute
      }

      main.post {
        if (
          !generation.isCurrent(expectedGeneration) ||
          pdfBackend !== backend ||
          pdfSearchQuery != query
        ) return@post
        if (timedOut) {
          emitError(
            activeSessionId,
            ViewerErrorCode.PARSING_TIMEOUT,
            "PDF search exceeded maxProcessingTimeMs.",
            true
          )
        }
        pdfSearchResults = results
        pdfSearchIndex = if (results.isEmpty()) -1 else 0
        pdfSearchTotal = total
        pdfAdapter?.setSearchHighlights(
          results.groupBy(PdfSearchHit::page).mapValues { (_, hits) ->
            hits.flatMap(PdfSearchHit::bounds)
          }
        )
        results.firstOrNull()?.let { recyclerView?.scrollToPosition(it.page) }
        onSearchResult?.invoke(
          SearchResultEvent(query, if (results.isEmpty()) 0.0 else 1.0, total.toDouble())
        )
      }
    }
  }

  private fun movePdfSearch(offset: Int) {
    if (pdfSearchResults.isEmpty()) return
    pdfSearchIndex = (
      pdfSearchIndex + offset + pdfSearchResults.size
    ) % pdfSearchResults.size
    recyclerView?.scrollToPosition(pdfSearchResults[pdfSearchIndex].page)
    onSearchResult?.invoke(
      SearchResultEvent(
        pdfSearchQuery,
        (pdfSearchIndex + 1).toDouble(),
        pdfSearchTotal.toDouble()
      )
    )
  }

  private fun failPdfBackend(
    backend: PdfDocumentBackend,
    expectedGeneration: Int,
    error: Throwable
  ) {
    main.post {
      if (!generation.isCurrent(expectedGeneration) || pdfBackend !== backend) return@post
      val code = when (error) {
        is PdfBackendTimeoutException -> ViewerErrorCode.PARSING_TIMEOUT
        is PdfBackendSecurityLimitException -> ViewerErrorCode.SECURITY_LIMIT_EXCEEDED
        is PdfBackendCorruptedException -> ViewerErrorCode.CORRUPTED_DOCUMENT
        is OutOfMemoryError -> ViewerErrorCode.OUT_OF_MEMORY
        else -> ViewerErrorCode.RENDERING_FAILED
      }
      val message = error.message ?: when (code) {
        ViewerErrorCode.PARSING_TIMEOUT -> "The isolated PDF operation timed out."
        ViewerErrorCode.SECURITY_LIMIT_EXCEEDED -> "The PDF exceeded a security limit."
        ViewerErrorCode.CORRUPTED_DOCUMENT -> "The PDF became unreadable."
        ViewerErrorCode.OUT_OF_MEMORY -> "The PDF exceeded the available rendering memory."
        else -> "The isolated PDF process failed."
      }
      fail(activeSessionId, expectedGeneration, code, message)
    }
  }

  private fun searchDelimited(
    document: DelimitedTextDocument,
    query: String,
    expectedGeneration: Int
  ) {
    delimitedSearchQuery = query
    if (query.isEmpty()) {
      delimitedSearchResults = emptyList()
      delimitedSearchIndex = -1
      delimitedSearchTotal = 0
      onSearchResult?.invoke(SearchResultEvent(query, 0.0, 0.0))
      return
    }
    loader.execute {
      val searchResult = document.search(query) {
        !generation.isCurrent(expectedGeneration)
      } ?: return@execute
      val results = searchResult.hits
      val total = searchResult.total
      main.post {
        if (
          !generation.isCurrent(expectedGeneration) ||
          delimitedDocument !== document ||
          delimitedSearchQuery != query
        ) return@post
        delimitedSearchResults = results
        delimitedSearchIndex = if (results.isEmpty()) -1 else 0
        delimitedSearchTotal = total
        results.firstOrNull()?.let { (row, column) -> delimitedGrid?.goTo(row, column) }
        onSearchResult?.invoke(
          SearchResultEvent(query, if (results.isEmpty()) 0.0 else 1.0, total.toDouble())
        )
      }
    }
  }

  private fun moveDelimitedSearch(offset: Int) {
    if (delimitedSearchResults.isEmpty()) return
    delimitedSearchIndex = (
      delimitedSearchIndex + offset + delimitedSearchResults.size
    ) % delimitedSearchResults.size
    val (row, column) = delimitedSearchResults[delimitedSearchIndex]
    delimitedGrid?.goTo(row, column)
    onSearchResult?.invoke(
      SearchResultEvent(
        delimitedSearchQuery,
        (delimitedSearchIndex + 1).toDouble(),
        delimitedSearchTotal.toDouble()
      )
    )
  }

  private fun requestPassword(
    rejected: Boolean,
    format: ResolvedFormat,
    session: String,
    expectedGeneration: Int,
    loadOptions: ViewerOptions
  ) {
    main.post {
      if (!generation.isCurrent(expectedGeneration)) return@post
      passwordAttempt += if (rejected) 1 else 0
      if (passwordAttempt >= loadOptions.maximumPasswordAttemptsPerSession.toInt()) {
        clearPasswordState()
        emitError(session, ViewerErrorCode.PASSWORD_REJECTED, "The password attempt limit was reached.", true)
        return@post
      }
      val requestId = UUID.randomUUID().toString()
      passwordRequestId = requestId
      val reason = if (rejected) PasswordRequestReason.PASSWORD_REJECTED else PasswordRequestReason.PASSWORD_REQUIRED
      passwordReason = reason
      val event = PasswordRequiredEvent(requestId, format, passwordAttempt.toDouble(), reason)
      if (rejected) onPasswordRejected?.invoke(event) else onPasswordRequired?.invoke(event)
      if (!generation.isCurrent(expectedGeneration)) return@post
      capabilities = capabilities.copy(
        encrypted = true,
        passwordRequired = true,
        encryptionSupported = true
      )
      if (loadOptions.passwordPrompt == PasswordPromptMode.NATIVE) {
        presentPasswordPrompt(requestId, rejected)
      }
    }
  }

  private fun presentPasswordPrompt(requestId: String, rejected: Boolean) {
    val activity = context.currentActivity ?: return
    val dialogTheme = if (palette == ViewerPalette.DARK) {
      android.R.style.Theme_Material_Dialog_Alert
    } else {
      android.R.style.Theme_Material_Light_Dialog_Alert
    }
    val dialogContext = ContextThemeWrapper(activity, dialogTheme)
    val input = EditText(dialogContext).apply {
      contentDescription = "Document password"
      hint = "Document password"
      inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_YES
        setAutofillHints(View.AUTOFILL_HINT_PASSWORD)
      }
      filterTouchesWhenObscured = true
      filters = arrayOf(InputFilter.LengthFilter(MAXIMUM_PASSWORD_LENGTH_UTF16))
    }
    val dialog = AlertDialog.Builder(dialogContext)
      .setTitle("Password required")
      .setMessage(if (rejected) "That password was not accepted." else "Enter the document password.")
      .setView(input)
      .setNegativeButton("Cancel") { _, _ -> cancelPasswordRequest(requestId) }
      .setPositiveButton("Open") { _, _ ->
        val editable = input.text
        val password = CharArray(editable.length)
        for (index in password.indices) {
          password[index] = editable[index]
        }
        editable.clear()
        submitPassword(requestId, password)
      }
      .create()
    dialog.setOnShowListener {
      dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
      input.requestFocus()
    }
    dialog.show()
  }

  private fun submitPassword(requestId: String, password: CharArray) {
    main.post {
      if (passwordRequestId != requestId) {
        password.fill('\u0000')
        return@post
      }
      if (password.size > MAXIMUM_PASSWORD_LENGTH_UTF16) {
        password.fill('\u0000')
        emitError(
          activeSessionId,
          ViewerErrorCode.SECURITY_LIMIT_EXCEEDED,
          "The password exceeds the supported length.",
          true
        )
        return@post
      }

      // Claim the request before dispatching work. A request ID is single-use,
      // even if a host or native control submits it more than once.
      passwordRequestId = null
      providerPasswordContext?.let { pending ->
        loader.execute { openWithProvider(pending, password) }
        return@post
      }

      val pending = pdfPasswordContext
      if (pending == null) {
        password.fill('\u0000')
        return@post
      }
      loader.execute {
        if (!generation.isCurrent(pending.expectedGeneration)) {
          password.fill('\u0000')
          return@execute
        }
        val passwordUtf8 = try {
          encodePasswordUtf8(password)
        } finally {
          password.fill('\u0000')
        }
        if (passwordUtf8.size > IsolatedPdfProtocol.MAXIMUM_PASSWORD_BYTES) {
          passwordUtf8.fill(0)
          fail(
            pending.session,
            pending.expectedGeneration,
            ViewerErrorCode.SECURITY_LIMIT_EXCEEDED,
            "The PDF password exceeds the supported security limit."
          )
          return@execute
        }
        openPdf(pending, passwordUtf8)
      }
    }
  }

  private fun encodePasswordUtf8(password: CharArray): ByteArray {
    val encoded = StandardCharsets.UTF_8.newEncoder().encode(CharBuffer.wrap(password))
    return try {
      ByteArray(encoded.remaining()).also(encoded::get)
    } finally {
      if (encoded.hasArray()) Arrays.fill(encoded.array(), 0)
    }
  }

  private fun finishReady(
    nextMetadata: ViewerMetadata,
    nextCapabilities: ViewerCapabilities,
    expectedGeneration: Int
  ) {
    if (!generation.isCurrent(expectedGeneration)) return
    metadata = nextMetadata
    capabilities = nextCapabilities
    progress(activeSessionId, LoadingStage.READY, 1.0, expectedGeneration)
    if (generation.isCurrent(expectedGeneration)) {
      onReady?.invoke(ReadyEvent(activeSessionId, nextMetadata, nextCapabilities))
      if (generation.isCurrent(expectedGeneration)) emitZoomState()
    }
  }

  private fun progress(
    session: String,
    stage: LoadingStage,
    value: Double,
    expectedGeneration: Int
  ) {
    val event = ProgressEvent(session, stage, value)
    val deliver = {
      if (generation.isCurrent(expectedGeneration) && activeSessionId == session) {
        onProgress?.invoke(event)
      }
    }
    if (Looper.myLooper() == Looper.getMainLooper()) {
      deliver()
    } else {
      main.post(deliver)
    }
  }

  private fun fail(
    session: String,
    expectedGeneration: Int,
    code: ViewerErrorCode,
    message: String,
    expectedRendererSession: NitroRendererSession? = null
  ) {
    main.post {
      if (!generation.isCurrent(expectedGeneration) ||
        !viewerFailureMatchesRenderer(expectedRendererSession, providerSession, session, activeSessionId)) return@post
      releaseRenderer()
      clearPasswordState()
      container.showMessage(message)
      emitError(session, code, message, code != ViewerErrorCode.SECURITY_LIMIT_EXCEEDED)
    }
  }

  private fun emitError(
    session: String,
    code: ViewerErrorCode,
    message: String,
    recoverable: Boolean
  ) {
    onError?.invoke(ViewerErrorEvent(session, code, message, recoverable))
  }

  private fun releaseRenderer() {
    providerTask?.cancel()
    providerTask = null
    providerSession?.close()
    providerSession = null
    pdfThumbnailAdapter?.close()
    pdfThumbnailAdapter = null
    pdfChromeView = null
    pdfOutlinePanel = null
    pdfAdapter?.close()
    pdfAdapter = null
    recyclerView = null
    pdfZoomView = null
    textView = null
    textZoom = 1.0
    textZoomRevision++
    textDocumentContent = ""
    textDocumentStyledContent = ""
    markdownDocument = null
    textSearchResults = emptyList()
    textSearchIndex = -1
    textSearchQuery = ""
    textSearchTotal = 0
    pagedTextView?.close()
    pagedTextView = null
    pagedTextDocument?.close()
    pagedTextDocument = null
    pagedTextSearchResults = emptyList()
    pagedTextSearchIndex = -1
    pagedTextSearchQuery = ""
    pagedTextSearchTotal = 0
    delimitedGrid?.close()
    delimitedGrid = null
    delimitedDocument?.close()
    delimitedDocument = null
    delimitedSearchResults = emptyList()
    delimitedSearchIndex = -1
    delimitedSearchQuery = ""
    delimitedSearchTotal = 0
    pdfSearchResults = emptyList()
    pdfSearchIndex = -1
    pdfSearchQuery = ""
    pdfSearchTotal = 0
    pdfBackend = null
    activeOptions = null
    pdfPasswordContext = null
    activeStagedFile = null
    cleanupTemporaryFiles(keepActive = false)
    metadata = emptyMetadata()
    capabilities = emptyCapabilities()
  }

  private fun applyPalette() {
    palette = ViewerPalette.resolve(context, options.theme)
    container.setPalette(palette)
    recyclerView?.setBackgroundColor(palette.header)
    pdfChromeView?.setBackgroundColor(palette.header)
    pdfOutlinePanel?.applyPalette(palette)
    delimitedGrid?.setPalette(palette)
    pagedTextView?.setPalette(palette)
    (providerSession as? NitroAppearanceAwareSession)?.applyPalette(palette)
    textView?.apply {
      setTextColor(palette.text)
      setBackgroundColor(palette.surface)
      (parent as? View)?.setBackgroundColor(palette.background)
    }
    markdownDocument?.let { document ->
      val loadOptions = currentLoadOptions()
      textDocumentStyledContent = MarkdownSpannableFactory.create(
        document,
        palette,
        loadOptions.allowExternalLinks,
        ::emitAndroidExternalLink
      )
      if (textSearchResults.isEmpty()) {
        textView?.text = textDocumentStyledContent
      } else {
        applyTextSearchHighlights()
      }
    }
  }

  private fun clearPasswordState() {
    passwordRequestId = null
    passwordAttempt = 0
    passwordReason = PasswordRequestReason.PASSWORD_REQUIRED
    providerPasswordContext = null
    pdfPasswordContext = null
  }

  private fun currentLoadOptions(): ViewerOptions = activeOptions ?: options

  private fun unsupported(name: String): Nothing =
    throw UnsupportedOperationException("$name is not configured in this build.")

  private fun resolve(value: String): LocalSource {
    val lower = value.lowercase()
    require(!lower.startsWith("http://") && !lower.startsWith("https://")) {
      "Network URLs are forbidden."
    }
    return when {
      lower.startsWith("content://") -> ContentLocalSource(value.toUri())
      lower.startsWith("file://") -> FileLocalSource(File(requireNotNull(value.toUri().path)))
      "://" in value -> throw IllegalArgumentException("Unsupported URI scheme.")
      else -> FileLocalSource(File(value))
    }
  }

  private fun addLineNumbers(text: String): String = buildString(text.length + 64) {
    text.split('\n').forEachIndexed { index, line ->
      if (index > 0) append('\n')
      append(index + 1).append('\t').append(line)
    }
  }

  private fun parseCellReference(reference: String): Pair<Int, Int>? {
    val match = Regex("^([A-Za-z]+)([1-9][0-9]*)$").matchEntire(reference.trim()) ?: return null
    var column = 0L
    match.groupValues[1].uppercase().forEach { character ->
      column = column * 26 + (character - 'A' + 1)
      if (column > Int.MAX_VALUE) return null
    }
    val row = match.groupValues[2].toLongOrNull()?.minus(1) ?: return null
    if (row !in 0..Int.MAX_VALUE.toLong()) return null
    return row.toInt() to (column.toInt() - 1)
  }

  private fun validateSourceInput(source: NativeFileViewerSource) {
    if (source.uri.isEmpty()) {
      throw InvalidSourceException("The local source URI is empty.")
    }
    if ('\u0000' in source.uri || '\u0000' in source.displayName || '\u0000' in source.mimeType) {
      throw InvalidSourceException("The local source contains an invalid NUL character.")
    }
    if (
      source.uri.length > MAXIMUM_SOURCE_URI_LENGTH_UTF16 ||
      source.displayName.length > MAXIMUM_DISPLAY_NAME_LENGTH_UTF16 ||
      source.mimeType.length > MAXIMUM_MIME_TYPE_LENGTH_UTF16
    ) {
      throw LocalSecurityLimitException("The local source metadata exceeds a supported length.")
    }
  }

  private fun requireImperativeInput(
    value: String,
    name: String,
    maximumLengthUTF16: Int,
    allowEmpty: Boolean
  ) {
    require(allowEmpty || value.isNotEmpty()) { "The $name must not be empty." }
    require('\u0000' !in value) { "The $name contains an invalid NUL character." }
    require(value.length <= maximumLengthUTF16) { "The $name exceeds the supported length." }
  }

  private fun requireOneBasedPosition(value: Double, name: String) {
    require(
      value.isFinite() &&
        value % 1.0 == 0.0 &&
        value in 1.0..Int.MAX_VALUE.toDouble()
    ) { "The $name must be a supported positive integer." }
  }

  private fun cellReference(row: Int, column: Int): String {
    var value = column + 1
    val name = StringBuilder()
    while (value > 0) {
      name.append(('A'.code + (value - 1) % 26).toChar())
      value = (value - 1) / 26
    }
    return name.reverse().append(row + 1).toString()
  }

  private fun stageContentSource(
    source: ContentLocalSource,
    session: String,
    expectedGeneration: Int,
    maximumFileSizeBytes: Long
  ): LocalSource {
    val staged = StagedSourceRegistry.create(stagedSourceDirectory())
    temporaryFiles += staged
    var copied = 0L
    val maximum = maximumFileSizeBytes
    try {
      source.openStream().use { input ->
        staged.outputStream().buffered().use { output ->
          val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
          while (true) {
            if (!generation.isCurrent(expectedGeneration)) {
              throw InterruptedException("Loading was cancelled.")
            }
            val count = input.read(buffer)
            if (count < 0) break
            copied += count
            if (copied > maximum) {
              throw LocalSecurityLimitException("The local file exceeds maxFileSizeBytes while copying.")
            }
            output.write(buffer, 0, count)
            if (copied % (1024 * 1024) < count) {
              val fraction = if (maximum > 0) copied.toDouble() / maximum else 0.0
              progress(
                session,
                LoadingStage.COPYING,
                fraction.coerceIn(0.05, 0.14),
                expectedGeneration
              )
            }
          }
        }
      }
    } catch (error: Throwable) {
      temporaryFiles -= staged
      StagedSourceRegistry.release(staged)
      throw error
    }
    activeStagedFile = staged
    return FileLocalSource(staged)
  }

  private fun cleanupTemporaryFiles(keepActive: Boolean) {
    val active = if (keepActive) activeStagedFile else null
    val snapshot = synchronized(temporaryFiles) { temporaryFiles.toList() }
    snapshot.forEach { file ->
      if (file != active) {
        StagedSourceRegistry.release(file)
        temporaryFiles -= file
      }
    }
  }

  private fun stagedSourceDirectory(): File = File(context.cacheDir, "nitro-file-viewer")

  private data class ProviderPasswordContext(
    val local: LocalSource,
    val format: ResolvedFormat,
    val source: NativeFileViewerSource,
    val size: Double,
    val session: String,
    val expectedGeneration: Int,
    val options: ViewerOptions
  )

  private data class PdfPasswordContext(
    val local: LocalSource,
    val source: NativeFileViewerSource,
    val size: Double,
    val session: String,
    val expectedGeneration: Int,
    val options: ViewerOptions
  )

  private interface LocalSource {
    val uri: Uri
    val file: File?
    fun size(): Double
    fun openStream(): InputStream
    fun openDescriptor(): ParcelFileDescriptor
  }

  private inner class ContentLocalSource(override val uri: Uri) : LocalSource {
    override val file: File? = null
    override fun size(): Double = context.contentResolver.openAssetFileDescriptor(uri, "r")?.use {
      it.length.coerceAtLeast(0).toDouble()
    } ?: 0.0
    override fun openStream(): InputStream = requireNotNull(context.contentResolver.openInputStream(uri))
    override fun openDescriptor(): ParcelFileDescriptor =
      requireNotNull(context.contentResolver.openFileDescriptor(uri, "r"))
  }

  private class FileLocalSource(override val file: File) : LocalSource {
    override val uri: Uri = Uri.fromFile(file)
    override fun size(): Double = file.length().toDouble()
    override fun openStream(): InputStream = FileInputStream(file)
    override fun openDescriptor(): ParcelFileDescriptor =
      ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
  }

  private class InvalidSourceException(message: String) : Exception(message)
  private class LocalSecurityLimitException(message: String) : Exception(message)

  companion object {
    private const val PASSWORD_VALIDATION_TIMEOUT_MILLISECONDS = 15_000L
    private const val MAXIMUM_SOURCE_URI_LENGTH_UTF16 = 16_384
    private const val MAXIMUM_DISPLAY_NAME_LENGTH_UTF16 = 4_096
    private const val MAXIMUM_MIME_TYPE_LENGTH_UTF16 = 256
    private const val MAXIMUM_PASSWORD_LENGTH_UTF16 = 4_096
    private const val MAXIMUM_SEARCH_QUERY_LENGTH_UTF16 = 8_192
    private const val MAXIMUM_WORKSHEET_TARGET_LENGTH_UTF16 = 4_096
    private const val MAXIMUM_CELL_REFERENCE_LENGTH_UTF16 = 256
    private const val MAXIMUM_PASSWORD_REQUEST_ID_LENGTH_UTF16 = 128

    private fun defaultOptions() = ViewerOptions(
      ViewerTheme.SYSTEM,
      PasswordPromptMode.NATIVE,
      false,
      false,
      5.0,
      250.0 * 1024 * 1024,
      1024.0 * 1024 * 1024,
      10_000.0,
      512.0,
      10_000.0,
      1_048_576.0,
      16_384.0,
      5_000_000.0,
      1_000_000.0,
      64.0,
      128.0,
      100_000.0,
      5_000_000.0,
      250_000.0,
      2_000.0,
      100_000_000.0,
      1024.0 * 1024,
      8.0 * 1024 * 1024,
      512.0 * 1024 * 1024,
      120_000.0,
      30_000.0,
      128.0 * 1024 * 1024,
      TextEncoding.UTF_8,
      "",
      false,
      false,
      true,
      1.0,
      1.0,
      0.0,
      1.0,
      1.0,
      PdfDisplayMode.CONTINUOUS
    )

    private fun emptyMetadata() = ViewerMetadata(
      ResolvedFormat.TXT,
      "",
      "",
      0.0,
      "",
      "",
      0.0,
      0.0,
      0.0,
      false
    )

    private fun emptyCapabilities() = ViewerCapabilities(
      false, false, false, false, false, false, false, false, false,
      false, false, false, false, false, false, false, false
    )
  }
}

private fun NitroRendererProgressStage.toLoadingStage(): LoadingStage = when (this) {
  NitroRendererProgressStage.DECRYPTING -> LoadingStage.DECRYPTING
  NitroRendererProgressStage.PARSING -> LoadingStage.PARSING
  NitroRendererProgressStage.LAYING_OUT -> LoadingStage.LAYING_OUT
  NitroRendererProgressStage.RENDERING -> LoadingStage.RENDERING
}

private fun TextEncoding.charset(): Charset = when (this) {
  TextEncoding.UTF_8 -> Charsets.UTF_8
  TextEncoding.UTF_16LE -> Charsets.UTF_16LE
  TextEncoding.UTF_16BE -> Charsets.UTF_16BE
  TextEncoding.WINDOWS_1252 -> Charset.forName("windows-1252")
  TextEncoding.ISO_8859_1 -> Charsets.ISO_8859_1
}

private const val PAGED_TEXT_THRESHOLD_BYTES = 2 * 1024 * 1024

private data class PdfSearchHit(
  val page: Int,
  val bounds: List<RectF>
)

/** Jumps so the page starts at the top of the viewport, as a page jump does on iOS. */
private fun RecyclerView.showPageTop(page: Int) {
  (layoutManager as? LinearLayoutManager)?.scrollToPositionWithOffset(page, 0)
    ?: scrollToPosition(page)
}
