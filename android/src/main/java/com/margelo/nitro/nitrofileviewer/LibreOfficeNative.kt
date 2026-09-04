package com.margelo.nitro.nitrofileviewer

import java.io.Closeable
import java.nio.ByteBuffer

internal class LibreOfficeNativeException(
  val nativeCode: Int,
  message: String
) : RuntimeException(message)

internal object LibreOfficeNative {
  init {
    // The Office worker runs in a private process where React Native package
    // initialization is intentionally skipped. Load the JNI bridge here as
    // well so the service does not depend on host-process startup ordering.
    System.loadLibrary("nitrofileviewer")
  }

  @JvmStatic external fun nativeIsCompiled(): Boolean
  @JvmStatic external fun nativePreflightOfficeContainer(path: String, limits: LongArray)
  @JvmStatic external fun nativeCreateEngine(
    existingOffice: ByteBuffer?,
    installPath: String,
    userProfileUrl: String,
    temporaryDirectoryPath: String,
    maxTileBytes: Long,
    maxSourceBytes: Long,
    maxDecryptionTimeMilliseconds: Long
  ): Long
  @JvmStatic external fun nativeDestroyEngine(handle: Long)
  @JvmStatic external fun nativeTrimMemory(handle: Long)
  @JvmStatic external fun nativeOpenDocument(
    engineHandle: Long,
    fileUrl: String,
    password: ByteArray?,
    hasPassword: Boolean,
    maxWorksheetCount: Int,
    maxRowCount: Int,
    maxColumnCount: Int
  ): Long
  @JvmStatic external fun nativeDestroyDocument(handle: Long)
  @JvmStatic external fun nativeDocumentInfo(handle: Long): LongArray
  @JvmStatic external fun nativePartName(handle: Long, part: Int): String
  @JvmStatic external fun nativePartInfo(handle: Long, part: Int): LongArray
  @JvmStatic external fun nativePageRectangle(handle: Long, page: Int): LongArray
  @JvmStatic external fun nativeSetPart(handle: Long, part: Int)
  @JvmStatic external fun nativeSetPartMode(handle: Long, notes: Boolean)
  @JvmStatic external fun nativeSearch(handle: Long, query: String, allTables: Boolean): ByteArray
  @JvmStatic external fun nativeClearSearch(handle: Long)
  @JvmStatic external fun nativeSelectCellReference(
    handle: Long,
    reference: String,
    allowRange: Boolean
  ): ByteArray
  @JvmStatic external fun nativeSelectCellAt(handle: Long, xTwips: Int, yTwips: Int): ByteArray
  @JvmStatic external fun nativeSelectTextAt(handle: Long, xTwips: Int, yTwips: Int): ByteArray
  @JvmStatic external fun nativeActivateLinkAt(handle: Long, xTwips: Int, yTwips: Int): ByteArray
  @JvmStatic external fun nativeClearSelection(handle: Long)
  @JvmStatic external fun nativeRenderTile(
    handle: Long,
    part: Int,
    pixelWidth: Int,
    pixelHeight: Int,
    xTwips: Int,
    yTwips: Int,
    widthTwips: Int,
    heightTwips: Int
  ): Long
  @JvmStatic external fun nativeTileBuffer(handle: Long): ByteBuffer?
  @JvmStatic external fun nativeTileWidth(handle: Long): Int
  @JvmStatic external fun nativeTileHeight(handle: Long): Int
  @JvmStatic external fun nativeTilePixelFormat(handle: Long): Int
  @JvmStatic external fun nativeDestroyTile(handle: Long)
}

internal enum class LibreOfficeDocumentKind {
  TEXT,
  SPREADSHEET,
  PRESENTATION,
  DRAWING,
  OTHER;

  companion object {
    fun fromNative(value: Long): LibreOfficeDocumentKind =
      entries.getOrElse(value.toInt()) { OTHER }
  }
}

internal data class LibreOfficeDocumentInfo(
  val kind: LibreOfficeDocumentKind,
  val partCount: Int,
  val pageCount: Int,
  val currentPart: Int,
  val widthTwips: Long,
  val heightTwips: Long,
  val pixelFormat: Int
) {
  companion object {
    fun fromNative(values: LongArray): LibreOfficeDocumentInfo {
      require(values.size == 7) { "Invalid LibreOfficeKit document metadata." }
      return LibreOfficeDocumentInfo(
        LibreOfficeDocumentKind.fromNative(values[0]),
        values[1].toInt(),
        values[2].toInt(),
        values[3].toInt(),
        values[4],
        values[5],
        values[6].toInt()
      )
    }
  }
}

internal data class LibreOfficePartInfo(
  val visible: Boolean,
  val selected: Boolean,
  val rightToLeft: Boolean,
  val masterPageCount: Int,
  val mode: Int
) {
  companion object {
    fun fromNative(values: LongArray): LibreOfficePartInfo {
      require(values.size == 5) { "Invalid LibreOfficeKit part metadata." }
      require(values[0] in 0..1 && values[1] in 0..1 && values[2] in 0..1)
      require(values[3] in 0..Int.MAX_VALUE.toLong())
      require(values[4] in 0..Int.MAX_VALUE.toLong())
      return LibreOfficePartInfo(
        visible = values[0] == 1L,
        selected = values[1] == 1L,
        rightToLeft = values[2] == 1L,
        masterPageCount = values[3].toInt(),
        mode = values[4].toInt()
      )
    }
  }
}

internal class LibreOfficeTile(private var handle: Long) : Closeable {
  val width: Int get() = synchronized(this) { requireOpen().let(LibreOfficeNative::nativeTileWidth) }
  val height: Int get() = synchronized(this) { requireOpen().let(LibreOfficeNative::nativeTileHeight) }
  val pixelFormat: Int get() = synchronized(this) { requireOpen().let(LibreOfficeNative::nativeTilePixelFormat) }
  val buffer: ByteBuffer
    get() = synchronized(this) {
      LibreOfficeNative.nativeTileBuffer(requireOpen())
        ?: throw IllegalStateException("LibreOfficeKit returned an empty tile buffer.")
    }

  override fun close() = synchronized(this) {
    if (handle != 0L) {
      LibreOfficeNative.nativeDestroyTile(handle)
      handle = 0
    }
  }

  private fun requireOpen(): Long {
    check(handle != 0L) { "LibreOfficeKit tile is closed." }
    return handle
  }
}

internal class LibreOfficeDocument(
  private val engine: LibreOfficeEngine,
  private var handle: Long
) : Closeable {
  val info: LibreOfficeDocumentInfo
    get() = synchronized(this) {
      LibreOfficeDocumentInfo.fromNative(
        LibreOfficeNative.nativeDocumentInfo(requireOpen())
      )
    }

  fun setPart(part: Int) = synchronized(this) {
    LibreOfficeNative.nativeSetPart(requireOpen(), part)
  }

  fun setPartMode(notes: Boolean) = synchronized(this) {
    LibreOfficeNative.nativeSetPartMode(requireOpen(), notes)
  }

  fun partName(part: Int): String = synchronized(this) {
    LibreOfficeNative.nativePartName(requireOpen(), part)
  }

  fun partInfo(part: Int): LibreOfficePartInfo = synchronized(this) {
    LibreOfficePartInfo.fromNative(LibreOfficeNative.nativePartInfo(requireOpen(), part))
  }

  fun pageRectangle(page: Int): LongArray = synchronized(this) {
    LibreOfficeNative.nativePageRectangle(requireOpen(), page).also {
      require(it.size == 4) { "Invalid LibreOfficeKit page rectangle." }
    }
  }

  fun search(query: String, allTables: Boolean): ByteArray = synchronized(this) {
    LibreOfficeNative.nativeSearch(requireOpen(), query, allTables)
  }

  fun clearSearch() = synchronized(this) {
    LibreOfficeNative.nativeClearSearch(requireOpen())
  }

  fun selectCellReference(reference: String, allowRange: Boolean): ByteArray = synchronized(this) {
    LibreOfficeNative.nativeSelectCellReference(requireOpen(), reference, allowRange)
  }

  fun selectCellAt(xTwips: Int, yTwips: Int): ByteArray = synchronized(this) {
    LibreOfficeNative.nativeSelectCellAt(requireOpen(), xTwips, yTwips)
  }

  fun selectTextAt(xTwips: Int, yTwips: Int): ByteArray = synchronized(this) {
    LibreOfficeNative.nativeSelectTextAt(requireOpen(), xTwips, yTwips)
  }

  fun activateLinkAt(xTwips: Int, yTwips: Int): ByteArray = synchronized(this) {
    LibreOfficeNative.nativeActivateLinkAt(requireOpen(), xTwips, yTwips)
  }

  fun clearSelection() = synchronized(this) {
    LibreOfficeNative.nativeClearSelection(requireOpen())
  }

  fun renderTile(
    part: Int,
    pixelWidth: Int,
    pixelHeight: Int,
    xTwips: Int,
    yTwips: Int,
    widthTwips: Int,
    heightTwips: Int
  ): LibreOfficeTile = synchronized(this) {
    LibreOfficeTile(
      LibreOfficeNative.nativeRenderTile(
        requireOpen(),
        part,
        pixelWidth,
        pixelHeight,
        xTwips,
        yTwips,
        widthTwips,
        heightTwips
      )
    )
  }

  override fun close() = synchronized(this) {
    if (handle != 0L) {
      LibreOfficeNative.nativeDestroyDocument(handle)
      handle = 0
      engine.releaseDocument()
    }
  }

  private fun requireOpen(): Long {
    check(handle != 0L) { "LibreOfficeKit document is closed." }
    return handle
  }
}

internal class LibreOfficeEngine private constructor(private var handle: Long) : Closeable {
  private var openDocuments = 0
  private var closeRequested = false

  @Synchronized
  fun open(
    fileUrl: String,
    password: ByteArray?,
    hasPassword: Boolean,
    maxWorksheetCount: Int,
    maxRowCount: Int,
    maxColumnCount: Int
  ): LibreOfficeDocument {
    check(handle != 0L && !closeRequested) { "LibreOfficeKit engine is closed." }
    val documentHandle = LibreOfficeNative.nativeOpenDocument(
      handle,
      fileUrl,
      password,
      hasPassword,
      maxWorksheetCount,
      maxRowCount,
      maxColumnCount
    )
    openDocuments += 1
    return LibreOfficeDocument(this, documentHandle)
  }

  @Synchronized
  fun trimMemory() {
    if (handle != 0L) LibreOfficeNative.nativeTrimMemory(handle)
  }

  @Synchronized
  override fun close() {
    closeRequested = true
    destroyIfUnused()
  }

  @Synchronized
  internal fun releaseDocument() {
    openDocuments = (openDocuments - 1).coerceAtLeast(0)
    destroyIfUnused()
  }

  private fun destroyIfUnused() {
    if (closeRequested && openDocuments == 0 && handle != 0L) {
      LibreOfficeNative.nativeDestroyEngine(handle)
      handle = 0
    }
  }

  companion object {
    fun create(
      existingOffice: ByteBuffer,
      temporaryDirectoryPath: String,
      maxTileBytes: Long,
      maxSourceBytes: Long,
      maxDecryptionTimeMilliseconds: Long
    ): LibreOfficeEngine =
      LibreOfficeEngine(
        LibreOfficeNative.nativeCreateEngine(
          existingOffice,
          "",
          "",
          temporaryDirectoryPath,
          maxTileBytes,
          maxSourceBytes,
          maxDecryptionTimeMilliseconds
        )
      )
  }
}
