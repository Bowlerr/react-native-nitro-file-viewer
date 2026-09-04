package com.margelo.nitro.nitrofileviewer

import android.graphics.Bitmap
import android.graphics.PointF
import android.graphics.RectF

/**
 * Process-neutral boundary used by the Android PDF UI. Production instances
 * proxy bounded operations to the manifest-isolated renderer service; the UI
 * never receives the source document bytes.
 */
internal interface PdfDocumentBackend : AutoCloseable {
  val pageCount: Int
  val title: String
  val author: String
  val isEncrypted: Boolean
  val copyingPermitted: Boolean
  val outline: List<PdfOutlineItem>

  fun renderPage(
    pageIndex: Int,
    targetWidth: Int,
    maximumPixelCount: Int,
    highlights: List<RectF>,
    maximumLinkTargets: Int
  ): PdfRenderedPage

  fun renderThumbnail(pageIndex: Int, targetWidth: Int): Bitmap

  fun selectWord(pageIndex: Int, point: PointF): PdfTextSelection?

  fun searchPage(pageIndex: Int, query: String): List<List<RectF>>
}

internal data class PdfRenderedPage(
  val bitmap: Bitmap,
  val pageWidth: Float,
  val pageHeight: Float,
  val linkTargets: List<PdfLinkTarget>,
  val accessibilityDescription: String
)

internal data class PdfLinkTarget(
  val bounds: RectF,
  val uri: String?,
  val destinationPage: Int?
)

internal data class PdfTextSelection(
  val text: String,
  val bounds: List<RectF>
)

internal data class PdfOutlineItem(
  val title: String,
  val pageIndex: Int,
  val depth: Int
)
