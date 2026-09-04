package com.margelo.nitro.nitrofileviewer

import android.graphics.Bitmap
import androidx.core.graphics.createBitmap
import java.io.Closeable
import java.nio.ByteBuffer

/**
 * Process-neutral document operations consumed by the Android Office UI.
 * Native handles stay out of the view/session contract. Production uses the
 * Binder-backed worker; the in-process implementation is private to that
 * worker process.
 */
internal interface LibreOfficeDocumentBackend : Closeable {
  val info: LibreOfficeDocumentInfo

  fun setPart(part: Int)
  fun setPartMode(notes: Boolean)
  fun partName(part: Int): String
  fun partInfo(part: Int): LibreOfficePartInfo
  fun partDescriptors(start: Int, count: Int): List<LibreOfficePartDescriptor> {
    val documentInfo = info
    require(start >= 0 && count >= 0 && start <= documentInfo.partCount)
    require(count <= documentInfo.partCount - start)
    return (start until start + count).map { part ->
      val name = if (documentInfo.kind == LibreOfficeDocumentKind.SPREADSHEET) {
        partName(part).takeIf(String::isNotEmpty) ?: "Sheet ${part + 1}"
      } else {
        "Slide ${part + 1}"
      }
      val metadata = partInfo(part)
      LibreOfficePartDescriptor(
        enginePart = part,
        name = name,
        visible = metadata.visible,
        rightToLeft = metadata.rightToLeft,
        masterPageCount = metadata.masterPageCount,
        mode = metadata.mode
      )
    }
  }
  fun pageRectangle(page: Int): LongArray
  fun search(query: String, allTables: Boolean): ByteArray
  fun clearSearch()
  fun selectCellReference(reference: String, allowRange: Boolean): ByteArray
  fun selectCellAt(xTwips: Int, yTwips: Int): ByteArray
  fun selectTextAt(xTwips: Int, yTwips: Int): ByteArray
  fun activateLinkAt(xTwips: Int, yTwips: Int): ByteArray
  fun clearSelection()
  fun renderTile(
    part: Int,
    pixelWidth: Int,
    pixelHeight: Int,
    xTwips: Int,
    yTwips: Int,
    widthTwips: Int,
    heightTwips: Int
  ): Bitmap
  fun trimMemory()
}

internal class InProcessLibreOfficeDocumentBackend(
  private val document: LibreOfficeDocument,
  private val engine: LibreOfficeEngine
) : LibreOfficeDocumentBackend {
  override val info: LibreOfficeDocumentInfo
    get() = document.info

  override fun setPart(part: Int) = document.setPart(part)
  override fun setPartMode(notes: Boolean) = document.setPartMode(notes)
  override fun partName(part: Int): String = document.partName(part)
  override fun partInfo(part: Int): LibreOfficePartInfo = document.partInfo(part)
  override fun pageRectangle(page: Int): LongArray = document.pageRectangle(page)
  override fun search(query: String, allTables: Boolean): ByteArray =
    document.search(query, allTables)
  override fun clearSearch() = document.clearSearch()
  override fun selectCellReference(reference: String, allowRange: Boolean): ByteArray =
    document.selectCellReference(reference, allowRange)
  override fun selectCellAt(xTwips: Int, yTwips: Int): ByteArray =
    document.selectCellAt(xTwips, yTwips)
  override fun selectTextAt(xTwips: Int, yTwips: Int): ByteArray =
    document.selectTextAt(xTwips, yTwips)
  override fun activateLinkAt(xTwips: Int, yTwips: Int): ByteArray =
    document.activateLinkAt(xTwips, yTwips)
  override fun clearSelection() = document.clearSelection()

  override fun renderTile(
    part: Int,
    pixelWidth: Int,
    pixelHeight: Int,
    xTwips: Int,
    yTwips: Int,
    widthTwips: Int,
    heightTwips: Int
  ): Bitmap = document.renderTile(
    part,
    pixelWidth,
    pixelHeight,
    xTwips,
    yTwips,
    widthTwips,
    heightTwips
  ).use { tile ->
    val bitmap = createBitmap(tile.width, tile.height, Bitmap.Config.ARGB_8888)
    val buffer = tile.buffer
    if (tile.pixelFormat == PIXEL_FORMAT_RGBA) swapRedAndBlue(buffer)
    buffer.rewind()
    bitmap.copyPixelsFromBuffer(buffer)
    bitmap
  }

  override fun trimMemory() = engine.trimMemory()
  override fun close() = document.close()

  private fun swapRedAndBlue(buffer: ByteBuffer) {
    var index = 0
    while (index + 3 < buffer.capacity()) {
      val red = buffer.get(index)
      buffer.put(index, buffer.get(index + 2))
      buffer.put(index + 2, red)
      index += 4
    }
  }

  private companion object {
    const val PIXEL_FORMAT_RGBA = 0
  }
}
