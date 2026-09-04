package com.margelo.nitro.nitrofileviewer

internal object IsolatedPdfProtocol {
  const val OPEN = 1
  const val RENDER_PAGE = 2
  const val RENDER_THUMBNAIL = 3
  const val SELECT_WORD = 4
  const val SEARCH_PAGE = 5
  const val CLOSE = 6
  const val RESULT = 100

  const val REQUEST_ID = "requestId"
  const val OPERATION = "operation"
  const val SESSION_ID = "sessionId"
  const val DESCRIPTOR = "descriptor"
  const val PASSWORD = "password"
  const val MAXIMUM_PAGES = "maximumPages"
  const val MAXIMUM_OUTLINE_ITEMS = "maximumOutlineItems"
  const val MAXIMUM_OUTLINE_DEPTH = "maximumOutlineDepth"
  const val PAGE_COUNT = "pageCount"
  const val PAGE_INDEX = "pageIndex"
  const val TARGET_WIDTH = "targetWidth"
  const val MAXIMUM_PIXELS = "maximumPixels"
  const val MAXIMUM_LINKS = "maximumLinks"
  const val HIGHLIGHTS = "highlights"
  const val QUERY = "query"
  const val POINT_X = "pointX"
  const val POINT_Y = "pointY"

  const val SUCCESS = "success"
  const val ERROR_CODE = "errorCode"
  const val ERROR_MESSAGE = "errorMessage"
  const val ERROR_PASSWORD = "password"
  const val ERROR_UNSUPPORTED_SECURITY = "unsupportedSecurity"
  const val ERROR_SECURITY_LIMIT = "securityLimit"
  const val ERROR_CORRUPTED = "corrupted"
  const val ERROR_FAILURE = "failure"

  const val BITMAP_WIDTH = "bitmapWidth"
  const val BITMAP_HEIGHT = "bitmapHeight"
  const val BITMAP_BYTES = "bitmapBytes"
  const val BITMAP_SHARED_MEMORY = "bitmapSharedMemory"
  const val BITMAP_PIPE = "bitmapPipe"
  const val PAGE_WIDTH = "pageWidth"
  const val PAGE_HEIGHT = "pageHeight"
  const val TITLE = "title"
  const val AUTHOR = "author"
  const val IS_ENCRYPTED = "isEncrypted"
  const val COPYING_PERMITTED = "copyingPermitted"
  const val OUTLINE_TITLES = "outlineTitles"
  const val OUTLINE_PAGES = "outlinePages"
  const val OUTLINE_DEPTHS = "outlineDepths"
  const val ACCESSIBILITY_DESCRIPTION = "accessibilityDescription"
  const val LINK_BOUNDS = "linkBounds"
  const val LINK_URIS = "linkUris"
  const val LINK_DESTINATIONS = "linkDestinations"
  const val TEXT = "text"
  const val RECTANGLE_COUNTS = "rectangleCounts"
  const val RECTANGLES = "rectangles"

  const val MAXIMUM_BITMAP_DIMENSION = 16_384
  const val MAXIMUM_BITMAP_PIXELS = 16 * 1024 * 1024
  const val MAXIMUM_LINK_TARGETS = 512
  const val MAXIMUM_HIGHLIGHT_RECTANGLES = 4_096
  const val MAXIMUM_QUERY_CHARACTERS = 8_192
  const val MAXIMUM_PASSWORD_UTF16_UNITS = 4_096
  const val MAXIMUM_PASSWORD_BYTES = 4 * MAXIMUM_PASSWORD_UTF16_UNITS
  const val MAXIMUM_OUTLINE_ITEMS_LIMIT = 4_096
  const val MAXIMUM_OUTLINE_DEPTH_LIMIT = 32
}
