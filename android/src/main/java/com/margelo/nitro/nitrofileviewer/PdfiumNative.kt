package com.margelo.nitro.nitrofileviewer

import android.graphics.Bitmap

/**
 * Deliberately narrow Pdfium JNI surface. This object is loaded only inside
 * the permissionless isolated PDF service process.
 */
internal object PdfiumNative {
  init {
    System.loadLibrary("pdfium")
    System.loadLibrary("nitrofileviewer_pdfium")
  }

  external fun open(descriptor: Int, passwordUtf8: ByteArray?): Long
  external fun lastError(): Int
  external fun close(handle: Long)
  external fun pageCount(handle: Long): Int
  external fun pageSize(handle: Long, pageIndex: Int): FloatArray
  external fun renderPage(handle: Long, pageIndex: Int, bitmap: Bitmap): Boolean
  external fun title(handle: Long): String
  external fun author(handle: Long): String
  external fun userPermissions(handle: Long): Long
  external fun securityRevision(handle: Long): Int

  external fun loadOutline(
    handle: Long,
    maximumItems: Int,
    maximumDepth: Int,
    maximumTitleCharacters: Int
  ): Int
  external fun outlineTitles(handle: Long): Array<String>
  external fun outlinePages(handle: Long): IntArray
  external fun outlineDepths(handle: Long): IntArray

  external fun loadLinks(handle: Long, pageIndex: Int, maximumLinks: Int): Int
  external fun linkBounds(handle: Long): FloatArray
  external fun linkUris(handle: Long): Array<String>
  external fun linkDestinations(handle: Long): IntArray

  external fun pageText(handle: Long, pageIndex: Int, maximumCharacters: Int): String
  external fun searchPage(
    handle: Long,
    pageIndex: Int,
    query: String,
    maximumMatches: Int,
    maximumRectangles: Int
  ): Int
  external fun searchRectangleCounts(handle: Long): IntArray
  external fun searchBounds(handle: Long): FloatArray
  external fun selectWord(
    handle: Long,
    pageIndex: Int,
    viewerX: Float,
    viewerY: Float,
    maximumCharacters: Int,
    maximumRectangles: Int
  ): String
  external fun selectionBounds(handle: Long): FloatArray

  external fun passwordErrorCode(): Int
  external fun securityErrorCode(): Int
}
