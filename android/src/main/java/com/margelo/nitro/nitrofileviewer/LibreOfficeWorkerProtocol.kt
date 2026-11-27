package com.margelo.nitro.nitrofileviewer

internal object LibreOfficeWorkerProtocol {
  const val OPEN = 1
  const val SET_PART = 2
  const val PART_NAME = 3
  const val PAGE_RECTANGLE = 4
  const val SEARCH = 5
  const val CLEAR_SEARCH = 6
  const val SELECT_CELL_REFERENCE = 7
  const val SELECT_CELL_AT = 8
  const val RENDER_TILE = 9
  const val TRIM_MEMORY = 10
  const val CLOSE = 11
  const val PART_INFO = 12
  const val SELECT_TEXT_AT = 13
  const val CLEAR_SELECTION = 14
  const val ACTIVATE_LINK_AT = 15
  const val SET_PART_MODE = 16
  const val PART_DESCRIPTORS = 17
  const val ACTIVATE_LINK_ON_PART = 18
  const val SET_PART_MODE_ON_PART = 19
  const val PRESENTATION_POINT = 20
  const val PRESENTATION_NOTES = 21
  const val RESULT = 100

  const val REQUEST_ID = "requestId"
  const val OPERATION = "operation"
  const val SESSION_ID = "sessionId"
  const val SOURCE_URI = "sourceUri"
  const val PASSWORD_BYTES = "passwordBytes"
  const val HAS_PASSWORD = "hasPassword"
  const val MAX_WORKSHEET_COUNT = "maxWorksheetCount"
  const val MAX_ROW_COUNT = "maxRowCount"
  const val MAX_COLUMN_COUNT = "maxColumnCount"
  const val MAX_POPULATED_CELLS = "maxPopulatedCells"
  const val MAX_DECOMPRESSED_SIZE_BYTES = "maxDecompressedSizeBytes"
  const val MAX_RELATIONSHIP_COUNT = "maxRelationshipCount"
  const val MAX_PROCESSING_TIME_MILLISECONDS = "maxProcessingTimeMilliseconds"
  const val PROCESS_ID = "processId"
  const val INFO = "info"
  const val PART = "part"
  const val PART_NAME_VALUE = "partName"
  const val PART_INFO_VALUE = "partInfo"
  const val PART_START = "partStart"
  const val PART_COUNT = "partCount"
  const val PART_NAMES = "partNames"
  const val PART_INFOS = "partInfos"
  const val PAGE = "page"
  const val RECTANGLE = "rectangle"
  const val QUERY = "query"
  const val ALL_TABLES = "allTables"
  const val PAYLOAD = "payload"
  const val REFERENCE = "reference"
  const val ALLOW_RANGE = "allowRange"
  const val X_TWIPS = "xTwips"
  const val Y_TWIPS = "yTwips"
  const val PIXEL_WIDTH = "pixelWidth"
  const val PIXEL_HEIGHT = "pixelHeight"
  const val WIDTH_TWIPS = "widthTwips"
  const val HEIGHT_TWIPS = "heightTwips"
  const val NOTES_MODE = "notesMode"
  const val CURRENT_PART = "currentPart"
  const val PRESENTATION_STATUS = "presentationStatus"
  const val PRESENTATION_TARGET = "presentationTarget"
  const val PRESENTATION_NEXT = "presentationNext"
  const val PRESENTATION_URI = "presentationUri"
  const val PRESENTATION_TEXT = "presentationText"

  const val SUCCESS = "success"
  const val ERROR_CODE = "errorCode"
  const val ERROR_MESSAGE = "errorMessage"
  const val ERROR_PASSWORD_REQUIRED = "passwordRequired"
  const val ERROR_PASSWORD_REJECTED = "passwordRejected"
  const val ERROR_UNSUPPORTED_ENCRYPTION = "unsupportedEncryption"
  const val ERROR_TILE_LIMIT = "tileLimit"
  const val ERROR_SECURITY_LIMIT = "securityLimit"
  const val ERROR_CELL_LIMIT = "cellLimit"
  const val ERROR_CORRUPTED = "corrupted"
  const val ERROR_BUSY = "busy"
  const val ERROR_TIMEOUT = "timeout"
  const val ERROR_FAILURE = "failure"
  const val ERROR_ENCRYPTED_DOCUMENT_UNSUPPORTED = "encryptedDocumentUnsupported"

  // Preserve the only proved request-local native refusal across IPC. Other
  // security limits and unknown failures remain document-terminal.
  fun nativeErrorCode(nativeCode: Int): String = when (nativeCode) {
    4 -> ERROR_PASSWORD_REQUIRED
    5 -> ERROR_PASSWORD_REJECTED
    6 -> ERROR_UNSUPPORTED_ENCRYPTION
    7 -> ERROR_CORRUPTED
    9 -> ERROR_TILE_LIMIT
    12 -> ERROR_SECURITY_LIMIT
    13 -> ERROR_TIMEOUT
    15 -> ERROR_CELL_LIMIT
    16 -> ERROR_ENCRYPTED_DOCUMENT_UNSUPPORTED
    else -> ERROR_FAILURE
  }

  const val BITMAP_WIDTH = "bitmapWidth"
  const val BITMAP_HEIGHT = "bitmapHeight"
  const val BITMAP_BYTES = "bitmapBytes"
  const val BITMAP_SHARED_MEMORY = "bitmapSharedMemory"
  const val BITMAP_PIPE = "bitmapPipe"

  const val MAXIMUM_SESSIONS = 8
  const val MAXIMUM_PENDING_REQUESTS = 32
  const val MAXIMUM_URI_CHARACTERS = 32_768
  const val MAXIMUM_PASSWORD_UTF16_UNITS = 4_096
  const val MAXIMUM_PASSWORD_BYTES = 4 * MAXIMUM_PASSWORD_UTF16_UNITS
  const val MAXIMUM_QUERY_CHARACTERS = 8_192
  const val MAXIMUM_REFERENCE_CHARACTERS = 256
  const val MAXIMUM_PART_NAME_CHARACTERS = 4_096
  const val MAXIMUM_NAMED_PART_METADATA_BATCH = 32
  const val MAXIMUM_UNNAMED_PART_METADATA_BATCH = 1_024
  const val MAXIMUM_HYPERLINK_BYTES = 8_192
  const val MAXIMUM_PAYLOAD_BYTES = 512 * 1_024
  const val MAXIMUM_BITMAP_DIMENSION = 16_384
  const val MAXIMUM_BITMAP_BYTES = 16 * 1_024 * 1_024
  const val MAXIMUM_BITMAP_PIXELS = MAXIMUM_BITMAP_BYTES / 4
  const val MAXIMUM_SOURCE_BYTES = 250L * 1_024L * 1_024L
  const val MAXIMUM_DECRYPTION_TIME_MILLISECONDS = 120_000L
}

internal fun libreOfficePartMetadataBatchSize(kind: LibreOfficeDocumentKind): Int =
  if (kind == LibreOfficeDocumentKind.SPREADSHEET) {
    LibreOfficeWorkerProtocol.MAXIMUM_NAMED_PART_METADATA_BATCH
  } else {
    LibreOfficeWorkerProtocol.MAXIMUM_UNNAMED_PART_METADATA_BATCH
  }

internal fun libreOfficePartMetadataBatchCount(
  kind: LibreOfficeDocumentKind,
  partCount: Int
): Int {
  if (partCount <= 0) return 0
  val size = libreOfficePartMetadataBatchSize(kind)
  return (partCount + size - 1) / size
}
