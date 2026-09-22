package com.margelo.nitro.nitrofileviewer

import android.content.Context
import android.net.Uri
import android.view.View
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList

/**
 * Vendor-neutral request for an optional native renderer engine. Providers must
 * stay offline, treat the source as read-only, and keep decrypted data ephemeral.
 */
data class NitroRendererRequest(
  val context: Context,
  val sourceUri: Uri,
  val sourceFile: File?,
  val format: String,
  val displayName: String,
  val mimeType: String,
  val password: CharArray?,
  val allowCopy: Boolean,
  val allowExternalLinks: Boolean,
  val maxDecompressedSizeBytes: Long,
  val maxPageCount: Int,
  val maxWorksheetCount: Int,
  val maxSlideCount: Int,
  val maxRowCount: Int,
  val maxColumnCount: Int,
  val maxPopulatedCells: Int,
  val maxFormulaCount: Int,
  val maxFormulaRecursionDepth: Int,
  val maxXmlDepth: Int,
  val maxRelationshipCount: Int,
  val maxSharedStringCount: Int,
  val maxStyleCount: Int,
  val maxEmbeddedObjectCount: Int,
  val maxDecodedImagePixels: Int,
  val maxFieldLengthBytes: Int,
  val maxLineLengthBytes: Int,
  val maxDecodedTextBytes: Long,
  val maxProcessingTimeMilliseconds: Long,
  val maxRenderingTimeMilliseconds: Long,
  val maxCacheBytes: Long
)

enum class NitroRendererProgressStage {
  DECRYPTING,
  PARSING,
  LAYING_OUT,
  RENDERING
}

data class NitroRendererMetadata(
  val title: String = "",
  val author: String = "",
  val pageCount: Int = 0,
  val worksheetCount: Int = 0,
  val slideCount: Int = 0,
  val isEncrypted: Boolean = false
)

data class NitroRendererCapabilities(
  val paginated: Boolean = false,
  val searchable: Boolean = false,
  val selectable: Boolean = false,
  val zoomable: Boolean = false,
  val encryptionSupported: Boolean = false,
  val copyingPermitted: Boolean = false,
  val supportsThumbnails: Boolean = false,
  val supportsTextReflow: Boolean = false,
  val supportsWorksheets: Boolean = false,
  val supportsCellSelection: Boolean = false,
  val supportsCharts: Boolean = false,
  val supportsSlides: Boolean = false,
  val supportsSpeakerNotes: Boolean = false,
  val supportsPresentationMode: Boolean = false,
  val supportsAnimations: Boolean = false
)

sealed class NitroRendererError(open val detail: String) {
  data object PasswordRequired : NitroRendererError("Password required")
  data object PasswordRejected : NitroRendererError("Password rejected")
  data class UnsupportedEncryption(override val detail: String) : NitroRendererError(detail)
  data class CorruptedDocument(override val detail: String) : NitroRendererError(detail)
  data class SecurityLimitExceeded(override val detail: String) : NitroRendererError(detail)
  data class CellLimitExceeded(override val detail: String) : NitroRendererError(detail)
  data class SlideLimitExceeded(override val detail: String) : NitroRendererError(detail)
  data class ParsingTimedOut(override val detail: String) : NitroRendererError(detail)
  data object Cancelled : NitroRendererError("Rendering cancelled")
  data class RenderingFailed(override val detail: String) : NitroRendererError(detail)
  data class ActionFailed(
    val failure: NitroImperativeActionFailure
  ) : NitroRendererError(failure.message)
  data class UnsupportedEncryptedDocument(override val detail: String) : NitroRendererError(detail)
}

sealed interface NitroRendererResult {
  data class Success(val session: NitroRendererSession) : NitroRendererResult
  data class Failure(val error: NitroRendererError) : NitroRendererResult
}

fun interface NitroRendererTask {
  fun cancel()
}

data class NitroRendererSessionEvents(
  val onPageChange: (page: Int, pageCount: Int) -> Unit = { _, _ -> },
  val onWorksheetChange: (index: Int, name: String, worksheetCount: Int) -> Unit = { _, _, _ -> },
  val onCellSelect: (worksheet: String, reference: String, displayValue: String, formula: String) -> Unit =
    { _, _, _, _ -> },
  val onSlideChange: (slide: Int, slideCount: Int) -> Unit = { _, _ -> },
  val onLinkPress: (uri: String) -> Unit = {},
  val onSearchResult: (query: String, index: Int, total: Int) -> Unit = { _, _, _ -> },
  val onError: (error: NitroRendererError) -> Unit = {}
)

/** A live provider-owned document. Session calls arrive on the main thread. */
interface NitroRendererSession {
  val view: View
  val metadata: NitroRendererMetadata
  val capabilities: NitroRendererCapabilities

  fun setEventHandlers(events: NitroRendererSessionEvents) = Unit
  fun search(query: String, scope: String): Unit = unsupported(NitroImperativeAction.SEARCH)
  fun clearSearch(): Unit = unsupported(NitroImperativeAction.CLEAR_SEARCH)
  fun nextSearchResult(): Unit = unsupported(NitroImperativeAction.NEXT_SEARCH_RESULT)
  fun previousSearchResult(): Unit = unsupported(NitroImperativeAction.PREVIOUS_SEARCH_RESULT)
  fun goToPage(page: Int): Unit = unsupported(NitroImperativeAction.GO_TO_PAGE)
  fun goToWorksheet(indexOrName: String): Unit = unsupported(NitroImperativeAction.GO_TO_WORKSHEET)
  fun goToCell(cellReference: String): Unit = unsupported(NitroImperativeAction.GO_TO_CELL)
  fun goToRange(rangeReference: String): Unit = unsupported(NitroImperativeAction.GO_TO_RANGE)
  fun goToSlide(slide: Int): Unit = unsupported(NitroImperativeAction.GO_TO_SLIDE)
  fun nextSlide(): Unit = unsupported(NitroImperativeAction.NEXT_SLIDE)
  fun previousSlide(): Unit = unsupported(NitroImperativeAction.PREVIOUS_SLIDE)
  fun enterPresentationMode(): Unit = unsupported(NitroImperativeAction.ENTER_PRESENTATION_MODE)
  fun exitPresentationMode(): Unit = unsupported(NitroImperativeAction.EXIT_PRESENTATION_MODE)
  fun setZoom(scale: Double): Unit = unsupported(NitroImperativeAction.SET_ZOOM)
  fun clearTemporaryData() = Unit
  fun close()

  private fun unsupported(action: NitroImperativeAction): Nothing =
    throw NitroImperativeActionException(NitroImperativeActionFailure.unsupportedFailure(action))
}

interface NitroDocumentRendererProvider {
  val identifier: String
  fun canRender(format: String): Boolean

  /** Completion and progress may be invoked on any thread. */
  fun prepare(
    request: NitroRendererRequest,
    progress: (stage: NitroRendererProgressStage, progress: Double) -> Unit,
    completion: (NitroRendererResult) -> Unit
  ): NitroRendererTask
}

/** Process-wide registry used by optional renderer adapter artifacts. */
object NitroRendererProviderRegistry {
  private val providers = CopyOnWriteArrayList<NitroDocumentRendererProvider>()

  @JvmStatic
  fun register(provider: NitroDocumentRendererProvider) {
    providers.removeAll { it.identifier == provider.identifier }
    providers += provider
  }

  @JvmStatic
  fun unregister(identifier: String) {
    providers.removeAll { it.identifier == identifier }
  }

  internal fun providerFor(format: String): NitroDocumentRendererProvider? =
    providers.asReversed().firstOrNull { it.canRender(format) }
}
