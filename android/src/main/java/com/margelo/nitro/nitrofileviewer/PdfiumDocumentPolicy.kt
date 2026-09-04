package com.margelo.nitro.nitrofileviewer

internal object PdfiumDocumentPolicy {
  private const val COPY_PERMISSION_BIT = 0x10L

  fun copyingPermitted(securityRevision: Int, userPermissions: Long): Boolean =
    securityRevision < 0 || userPermissions and COPY_PERMISSION_BIT != 0L

  fun boundedText(value: String, maximumCharacters: Int): String = value
    .take(maximumCharacters.coerceAtLeast(0))
    .filter { !it.isISOControl() || it.isWhitespace() }
    .trim()

  fun boundedOutline(
    titles: Array<String>,
    pages: IntArray,
    depths: IntArray,
    pageCount: Int,
    maximumItems: Int,
    maximumDepth: Int,
    maximumTitleCharacters: Int
  ): List<PdfOutlineItem> {
    val itemLimit = maximumItems.coerceAtLeast(0)
    val depthLimit = maximumDepth.coerceAtLeast(0)
    val titleLimit = maximumTitleCharacters.coerceAtLeast(0)
    val count = minOf(titles.size, pages.size, depths.size, itemLimit)
    return buildList(count) {
      for (index in 0 until count) {
        val title = boundedText(titles[index], titleLimit)
        val page = pages[index]
        if (title.isNotEmpty() && page in 0 until pageCount) {
          add(PdfOutlineItem(title, page, depths[index].coerceIn(0, depthLimit)))
        }
      }
    }
  }
}
