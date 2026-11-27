#pragma once

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define NFV_LOK_ERROR_MESSAGE_CAPACITY 512
#define NFV_LOK_PART_NAME_CAPACITY 4096
#define NFV_LOK_HYPERLINK_CAPACITY 8193
#define NFV_LOK_PRESENTATION_URI_CAPACITY 4097
#define NFV_LOK_PRESENTATION_TEXT_CAPACITY 16385

typedef struct NFVLOEngineHandle NFVLOEngineHandle;
typedef struct NFVLODocumentHandle NFVLODocumentHandle;
typedef struct NFVLOTileHandle NFVLOTileHandle;
typedef struct NFVLOSearchResultHandle NFVLOSearchResultHandle;
typedef struct NFVLOCellSelectionHandle NFVLOCellSelectionHandle;
typedef struct NFVLOTextSelectionHandle NFVLOTextSelectionHandle;

/** Private fixed query result. Lengths preserve authored embedded NUL. */
typedef struct NFVLOPresentationQueryResult {
  int32_t status;
  int32_t target_part;
  int32_t next_part;
  uint32_t uri_size;
  uint32_t text_size;
  char uri[NFV_LOK_PRESENTATION_URI_CAPACITY];
  char text[NFV_LOK_PRESENTATION_TEXT_CAPACITY];
} NFVLOPresentationQueryResult;

typedef enum NFVLOErrorCode {
  NFV_LOK_ERROR_NONE = 0,
  NFV_LOK_ERROR_ENGINE_UNAVAILABLE = 1,
  NFV_LOK_ERROR_INVALID_CONFIGURATION = 2,
  NFV_LOK_ERROR_INVALID_SOURCE = 3,
  NFV_LOK_ERROR_PASSWORD_REQUIRED = 4,
  NFV_LOK_ERROR_PASSWORD_REJECTED = 5,
  NFV_LOK_ERROR_UNSUPPORTED_ENCRYPTION = 6,
  NFV_LOK_ERROR_LOAD_FAILED = 7,
  NFV_LOK_ERROR_INVALID_TILE = 8,
  NFV_LOK_ERROR_TILE_LIMIT_EXCEEDED = 9,
  NFV_LOK_ERROR_RENDER_FAILED = 10,
  NFV_LOK_ERROR_PREFLIGHT_CORRUPTED = 11,
  NFV_LOK_ERROR_PREFLIGHT_SECURITY_LIMIT = 12,
  NFV_LOK_ERROR_PREFLIGHT_TIMEOUT = 13,
  NFV_LOK_ERROR_PREFLIGHT_CELL_LIMIT = 14,
  NFV_LOK_ERROR_DECRYPTED_CELL_LIMIT = 15,
  NFV_LOK_ERROR_ENCRYPTED_DOCUMENT_UNSUPPORTED = 16,
} NFVLOErrorCode;

typedef struct NFVLOError {
  NFVLOErrorCode code;
  char message[NFV_LOK_ERROR_MESSAGE_CAPACITY];
} NFVLOError;

typedef enum NFVLODocumentKind {
  NFV_LOK_DOCUMENT_TEXT = 0,
  NFV_LOK_DOCUMENT_SPREADSHEET = 1,
  NFV_LOK_DOCUMENT_PRESENTATION = 2,
  NFV_LOK_DOCUMENT_DRAWING = 3,
  NFV_LOK_DOCUMENT_OTHER = 4,
} NFVLODocumentKind;

typedef enum NFVLOPixelFormat {
  NFV_LOK_PIXEL_RGBA8888 = 0,
  NFV_LOK_PIXEL_BGRA8888 = 1,
} NFVLOPixelFormat;

typedef enum NFVLOPartMode {
  NFV_LOK_PART_MODE_SLIDES = 0,
  NFV_LOK_PART_MODE_NOTES = 1,
} NFVLOPartMode;

typedef struct NFVLOEngineConfig {
  const char* install_path;
  const char* user_profile_url;
  size_t max_tile_bytes;
  void* existing_office;
  int32_t owns_existing_office;
  const char* temporary_directory_path;
  uint64_t max_source_bytes;
  uint32_t max_decryption_time_milliseconds;
} NFVLOEngineConfig;

typedef struct NFVLOOpenLimits {
  uint32_t max_worksheet_count;
  uint32_t max_row_count;
  uint32_t max_column_count;
  uint64_t max_populated_cell_count;
  uint64_t max_decompressed_size_bytes;
  uint32_t max_relationship_count;
  uint32_t max_processing_time_milliseconds;
} NFVLOOpenLimits;

typedef struct NFVLODocumentInfo {
  NFVLODocumentKind kind;
  int32_t part_count;
  int32_t page_count;
  int32_t current_part;
  int64_t width_twips;
  int64_t height_twips;
  NFVLOPixelFormat pixel_format;
} NFVLODocumentInfo;

typedef struct NFVLOPartInfo {
  int32_t visible;
  int32_t selected;
  int32_t right_to_left;
  int32_t master_page_count;
  int32_t mode;
} NFVLOPartInfo;

typedef struct NFVLOPageRectangle {
  int64_t x_twips;
  int64_t y_twips;
  int64_t width_twips;
  int64_t height_twips;
} NFVLOPageRectangle;

typedef struct NFVLOTileRequest {
  int32_t part;
  int32_t pixel_width;
  int32_t pixel_height;
  int32_t x_twips;
  int32_t y_twips;
  int32_t width_twips;
  int32_t height_twips;
} NFVLOTileRequest;

/** Returns 1 only when this artifact contains the real LibreOfficeKit backend. */
int32_t nfv_lok_is_compiled(void);

NFVLOEngineHandle* nfv_lok_engine_create(
    const NFVLOEngineConfig* config,
    NFVLOError* error);

#if defined(__ANDROID__)
/** Private bootstrap entry point. The runtime path is separate from the office. */
NFVLOEngineHandle* nfv_lok_engine_create_android(
    const NFVLOEngineConfig* config,
    const char* initialized_runtime_library_path,
    NFVLOError* error);
#endif

void nfv_lok_engine_destroy(NFVLOEngineHandle* engine);

/**
 * Opens a local file URL. Set has_password to 1 even when testing an empty
 * password. The bridge copies and best-effort erases its mutable password
 * buffer before returning. COKit validates each decrypted Calc sheet's real
 * data area against limits before returning the document handle.
 */
NFVLODocumentHandle* nfv_lok_engine_open(
    NFVLOEngineHandle* engine,
    const char* file_url,
    const uint8_t* password_utf8,
    size_t password_length,
    int32_t has_password,
    const NFVLOOpenLimits* limits,
    NFVLOError* error);

void nfv_lok_engine_trim_memory(NFVLOEngineHandle* engine);

void nfv_lok_document_destroy(NFVLODocumentHandle* document);

int32_t nfv_lok_document_get_info(
    const NFVLODocumentHandle* document,
    NFVLODocumentInfo* info,
    NFVLOError* error);

int32_t nfv_lok_document_get_part_name(
    const NFVLODocumentHandle* document,
    int32_t part,
    char* output,
    size_t output_capacity,
    NFVLOError* error);

int32_t nfv_lok_document_get_part_info(
    const NFVLODocumentHandle* document,
    int32_t part,
    NFVLOPartInfo* info,
    NFVLOError* error);

/** Additive iOS worksheet-navigation policy; generic/JNI compatibility is unchanged.
 * Missing worksheet visibility fails; non-worksheet fallback remains legacy. */
int32_t nfv_lok_document_get_part_info_for_worksheet_navigation(
    const NFVLODocumentHandle* document,
    int32_t part,
    NFVLOPartInfo* info,
    NFVLOError* error);

int32_t nfv_lok_document_get_page_rectangle(
    const NFVLODocumentHandle* document,
    int32_t page,
    NFVLOPageRectangle* rectangle,
    NFVLOError* error);

int32_t nfv_lok_document_set_part(
    NFVLODocumentHandle* document,
    int32_t part,
    NFVLOError* error);

int32_t nfv_lok_document_set_part_mode(
    NFVLODocumentHandle* document,
    NFVLOPartMode mode,
    NFVLOError* error);

NFVLOSearchResultHandle* nfv_lok_document_search(
    NFVLODocumentHandle* document,
    const char* query_utf8,
    int32_t all_tables,
    NFVLOError* error);

int32_t nfv_lok_document_clear_search(
    NFVLODocumentHandle* document,
    NFVLOError* error);

const uint8_t* nfv_lok_search_result_data(const NFVLOSearchResultHandle* result);
size_t nfv_lok_search_result_size(const NFVLOSearchResultHandle* result);
void nfv_lok_search_result_destroy(NFVLOSearchResultHandle* result);

NFVLOCellSelectionHandle* nfv_lok_document_select_cell_reference(
    NFVLODocumentHandle* document,
    const char* reference_utf8,
    int32_t allow_range,
    NFVLOError* error);

NFVLOCellSelectionHandle* nfv_lok_document_select_cell_at(
    NFVLODocumentHandle* document,
    int32_t x_twips,
    int32_t y_twips,
    NFVLOError* error);

const uint8_t* nfv_lok_cell_selection_data(const NFVLOCellSelectionHandle* result);
size_t nfv_lok_cell_selection_size(const NFVLOCellSelectionHandle* result);
void nfv_lok_cell_selection_destroy(NFVLOCellSelectionHandle* result);

NFVLOTextSelectionHandle* nfv_lok_document_select_text_at(
    NFVLODocumentHandle* document,
    int32_t x_twips,
    int32_t y_twips,
    NFVLOError* error);

int32_t nfv_lok_document_activate_link_at(
    NFVLODocumentHandle* document,
    int32_t x_twips,
    int32_t y_twips,
    char* output,
    size_t output_capacity,
    NFVLOError* error);

int32_t nfv_lok_document_clear_selection(
    NFVLODocumentHandle* document,
    NFVLOError* error);

int32_t nfv_lok_document_presentation_point(
    NFVLODocumentHandle* document, int32_t part, int32_t notes_mode,
    int32_t x_twips, int32_t y_twips,
    NFVLOPresentationQueryResult* output, NFVLOError* error);
int32_t nfv_lok_document_presentation_notes(
    NFVLODocumentHandle* document, int32_t part, int32_t expected_current_part,
    int32_t notes_mode, NFVLOPresentationQueryResult* output, NFVLOError* error);

const uint8_t* nfv_lok_text_selection_data(const NFVLOTextSelectionHandle* result);
size_t nfv_lok_text_selection_size(const NFVLOTextSelectionHandle* result);
void nfv_lok_text_selection_destroy(NFVLOTextSelectionHandle* result);

NFVLOTileHandle* nfv_lok_document_render_tile(
    NFVLODocumentHandle* document,
    const NFVLOTileRequest* request,
    NFVLOError* error);

const uint8_t* nfv_lok_tile_data(const NFVLOTileHandle* tile);
size_t nfv_lok_tile_size(const NFVLOTileHandle* tile);
int32_t nfv_lok_tile_width(const NFVLOTileHandle* tile);
int32_t nfv_lok_tile_height(const NFVLOTileHandle* tile);
NFVLOPixelFormat nfv_lok_tile_pixel_format(const NFVLOTileHandle* tile);
void nfv_lok_tile_destroy(NFVLOTileHandle* tile);

#ifdef __cplusplus
}
#endif
