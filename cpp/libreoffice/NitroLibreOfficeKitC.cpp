#include "NitroLibreOfficeKitC.h"

#include "NitroLibreOfficeKitBridge.hpp"

#include <algorithm>
#include <atomic>
#include <cstdio>
#include <memory>
#include <new>
#include <optional>
#include <string>
#include <utility>
#include <vector>

namespace bridge = margelo::nitro::fileviewer::libreoffice;

struct NFVLOEngineHandle {
  std::unique_ptr<bridge::Engine> value;
};

struct NFVLODocumentHandle {
  std::unique_ptr<bridge::Document> value;
};

struct NFVLOTileHandle {
  bridge::Tile value;
};

struct NFVLOSearchResultHandle {
  std::string value;
};

struct NFVLOCellSelectionHandle {
  std::string value;
};

struct NFVLOTextSelectionHandle {
  std::string value;
};

namespace {

#if defined(NFV_TEST_C_ABI_FAULT_INJECTION)
std::atomic<bool> gThrowInvalidArgument{false};
#endif

NFVLOErrorCode mapErrorCode(bridge::ErrorCode code) {
  switch (code) {
    case bridge::ErrorCode::none:
      return NFV_LOK_ERROR_NONE;
    case bridge::ErrorCode::engineUnavailable:
      return NFV_LOK_ERROR_ENGINE_UNAVAILABLE;
    case bridge::ErrorCode::invalidConfiguration:
      return NFV_LOK_ERROR_INVALID_CONFIGURATION;
    case bridge::ErrorCode::invalidSource:
      return NFV_LOK_ERROR_INVALID_SOURCE;
    case bridge::ErrorCode::passwordRequired:
      return NFV_LOK_ERROR_PASSWORD_REQUIRED;
    case bridge::ErrorCode::passwordRejected:
      return NFV_LOK_ERROR_PASSWORD_REJECTED;
    case bridge::ErrorCode::unsupportedEncryption:
      return NFV_LOK_ERROR_UNSUPPORTED_ENCRYPTION;
    case bridge::ErrorCode::loadFailed:
      return NFV_LOK_ERROR_LOAD_FAILED;
    case bridge::ErrorCode::securityLimitExceeded:
      return NFV_LOK_ERROR_PREFLIGHT_SECURITY_LIMIT;
    case bridge::ErrorCode::processingTimeout:
      return NFV_LOK_ERROR_PREFLIGHT_TIMEOUT;
    case bridge::ErrorCode::decryptedCellLimitExceeded:
      return NFV_LOK_ERROR_DECRYPTED_CELL_LIMIT;
    case bridge::ErrorCode::invalidTile:
      return NFV_LOK_ERROR_INVALID_TILE;
    case bridge::ErrorCode::tileLimitExceeded:
      return NFV_LOK_ERROR_TILE_LIMIT_EXCEEDED;
    case bridge::ErrorCode::renderFailed:
      return NFV_LOK_ERROR_RENDER_FAILED;
    case bridge::ErrorCode::unsupportedEncryptedDocument:
      return NFV_LOK_ERROR_ENCRYPTED_DOCUMENT_UNSUPPORTED;
  }
  return NFV_LOK_ERROR_RENDER_FAILED;
}

void writeError(NFVLOError* output, const bridge::Error& error) {
  if (output == nullptr) {
    return;
  }
  output->code = mapErrorCode(error.code);
  output->message[0] = '\0';
  if (!error.message.empty()) {
    std::snprintf(
        output->message,
        NFV_LOK_ERROR_MESSAGE_CAPACITY,
        "%s",
        error.message.c_str());
  }
}

void clearError(NFVLOError* output) {
  writeError(output, {});
}

int32_t presentationQuery(NFVLODocumentHandle* document, int32_t part,
    int32_t currentPart, int32_t notesMode, int32_t x, int32_t y, bool notesQuery,
    NFVLOPresentationQueryResult* output, NFVLOError* error) {
  clearError(error);
  if (document == nullptr || document->value == nullptr || output == nullptr
      || (notesMode != 0 && notesMode != 1)) {
    writeError(error, {bridge::ErrorCode::invalidConfiguration,
                      "LibreOfficeKit presentation-query arguments are invalid."});
    return 0;
  }
  *output = {};
  output->target_part = -1;
  output->next_part = -1;
  bridge::PresentationQueryResult value;
  const auto result = notesQuery
      ? document->value->presentationNotes(part, currentPart, notesMode != 0, value)
      : document->value->presentationPoint(part, notesMode != 0, x, y, value);
  if (result) { writeError(error, result); return 0; }
  // The engine JSON decoder owns these lengths/statuses. They are typed
  // internal values here, not another untrusted JSON schema to revalidate.
  output->status = static_cast<int32_t>(value.status);
  output->target_part = value.targetPart;
  output->next_part = value.nextPart;
  output->uri_size = static_cast<uint32_t>(value.uri.size());
  output->text_size = static_cast<uint32_t>(value.text.size());
  std::copy(value.uri.begin(), value.uri.end(), output->uri);
  std::copy(value.text.begin(), value.text.end(), output->text);
  return 1;
}

// Exception handlers must not allocate: in particular, bad_alloc may be the
// reason this C boundary was reached. Keep diagnostics generic and bounded.
void writeBoundaryFailure(NFVLOError* output, NFVLOErrorCode code,
                          const char* message) noexcept {
  if (output == nullptr) {
    return;
  }
  output->code = code;
  std::size_t index = 0;
  while (index + 1 < NFV_LOK_ERROR_MESSAGE_CAPACITY && message[index] != '\0') {
    output->message[index] = message[index];
    ++index;
  }
  output->message[index] = '\0';
}

struct PasswordScrubber final {
  std::optional<std::vector<char>>& password;
  ~PasswordScrubber() {
    if (!password) {
      return;
    }
    volatile char* bytes = password->data();
    for (std::size_t index = 0; index < password->size(); ++index) {
      bytes[index] = 0;
    }
    password.reset();
  }
};

bridge::DocumentKind mapDocumentKind(NFVLODocumentKind kind) = delete;

NFVLODocumentKind mapDocumentKind(bridge::DocumentKind kind) {
  switch (kind) {
    case bridge::DocumentKind::text:
      return NFV_LOK_DOCUMENT_TEXT;
    case bridge::DocumentKind::spreadsheet:
      return NFV_LOK_DOCUMENT_SPREADSHEET;
    case bridge::DocumentKind::presentation:
      return NFV_LOK_DOCUMENT_PRESENTATION;
    case bridge::DocumentKind::drawing:
      return NFV_LOK_DOCUMENT_DRAWING;
    case bridge::DocumentKind::other:
      return NFV_LOK_DOCUMENT_OTHER;
  }
  return NFV_LOK_DOCUMENT_OTHER;
}

NFVLOPixelFormat mapPixelFormat(bridge::PixelFormat format) {
  return format == bridge::PixelFormat::rgba8888 ? NFV_LOK_PIXEL_RGBA8888
                                                  : NFV_LOK_PIXEL_BGRA8888;
}

bridge::Error invalidArgument(const char* message) {
#if defined(NFV_TEST_C_ABI_FAULT_INJECTION)
  if (gThrowInvalidArgument.load(std::memory_order_relaxed)) {
    throw std::bad_alloc();
  }
#endif
  return {bridge::ErrorCode::invalidConfiguration, message};
}

NFVLOEngineHandle* createEngine(
    const NFVLOEngineConfig* config,
    NFVLOError* error
#if defined(__ANDROID__)
    , const char* initializedRuntimeLibraryPath = nullptr
#endif
    ) try {
  clearError(error);
  if (config == nullptr ||
      (config->install_path == nullptr && config->existing_office == nullptr)) {
    writeError(error, invalidArgument("LibreOfficeKit engine configuration is missing."));
    return nullptr;
  }

  bridge::Error bridgeError;
  bridge::EngineConfig bridgeConfig{
      .installPath = config->install_path == nullptr ? "" : config->install_path,
      .userProfileUrl =
          config->user_profile_url == nullptr ? "" : config->user_profile_url,
      .maxTileBytes = config->max_tile_bytes,
      .existingOffice = config->existing_office,
      .ownsExistingOffice = config->owns_existing_office != 0,
      .temporaryDirectoryPath = config->temporary_directory_path == nullptr
          ? ""
          : config->temporary_directory_path,
      .maxSourceBytes = config->max_source_bytes == 0U
          ? 250U * 1024U * 1024U
          : config->max_source_bytes,
      .maxDecryptionTimeMilliseconds =
          config->max_decryption_time_milliseconds == 0U
          ? 120'000U
          : config->max_decryption_time_milliseconds,
#if defined(__ANDROID__)
      .initializedRuntimeLibraryPath = initializedRuntimeLibraryPath == nullptr
          ? "" : initializedRuntimeLibraryPath,
#endif
  };
  auto engine = bridge::Engine::create(std::move(bridgeConfig), bridgeError);
  if (!engine) {
    writeError(error, bridgeError);
    return nullptr;
  }

  auto* handle = new (std::nothrow) NFVLOEngineHandle{std::move(engine)};
  if (handle == nullptr) {
    writeError(error, {bridge::ErrorCode::renderFailed, "Native engine handle allocation failed."});
  }
  return handle;
} catch (...) {
  writeBoundaryFailure(error, NFV_LOK_ERROR_ENGINE_UNAVAILABLE,
                       "LibreOfficeKit initialization failed unexpectedly.");
  return nullptr;
}

}  // namespace

extern "C" {

#if defined(NFV_TEST_C_ABI_FAULT_INJECTION)
void nfv_lok_test_inject_invalid_argument_exception(int32_t enabled) {
  gThrowInvalidArgument.store(enabled != 0, std::memory_order_relaxed);
}
#endif

int32_t nfv_lok_is_compiled(void) {
  return bridge::isCompiledWithLibreOfficeKit() ? 1 : 0;
}

NFVLOEngineHandle* nfv_lok_engine_create(
    const NFVLOEngineConfig* config, NFVLOError* error) {
  return createEngine(config, error);
}

#if defined(__ANDROID__)
NFVLOEngineHandle* nfv_lok_engine_create_android(
    const NFVLOEngineConfig* config,
    const char* initialized_runtime_library_path,
    NFVLOError* error) {
  return createEngine(config, error, initialized_runtime_library_path);
}
#endif

void nfv_lok_engine_destroy(NFVLOEngineHandle* engine) {
  delete engine;
}

NFVLODocumentHandle* nfv_lok_engine_open(
    NFVLOEngineHandle* engine,
    const char* file_url,
    const uint8_t* password_utf8,
    size_t password_length,
    int32_t has_password,
    const NFVLOOpenLimits* limits,
    NFVLOError* error) try {
  clearError(error);
  if (engine == nullptr || engine->value == nullptr || file_url == nullptr ||
      (password_length > 0 && password_utf8 == nullptr) || limits == nullptr ||
      limits->max_worksheet_count == 0 || limits->max_row_count == 0 ||
      limits->max_column_count == 0 || limits->max_populated_cell_count == 0 ||
      limits->max_decompressed_size_bytes == 0 ||
      limits->max_relationship_count == 0 ||
      limits->max_processing_time_milliseconds == 0) {
    writeError(error, invalidArgument("LibreOfficeKit open arguments are invalid."));
    return nullptr;
  }

  std::optional<std::vector<char>> password;
  PasswordScrubber scrubPassword{password};
  if (has_password != 0) {
    password.emplace();
    password->reserve(password_length);
    for (std::size_t index = 0; index < password_length; ++index) {
      if (password_utf8[index] == 0) {
        std::fill(password->begin(), password->end(), 0);
        writeError(error, invalidArgument("Document passwords cannot contain NUL bytes."));
        return nullptr;
      }
      password->push_back(static_cast<char>(password_utf8[index]));
    }
  }

  auto result = engine->value->open({
      .fileUrl = file_url,
      .password = std::move(password),
      .maxWorksheetCount = limits->max_worksheet_count,
      .maxRowCount = limits->max_row_count,
      .maxColumnCount = limits->max_column_count,
      .maxPopulatedCells = limits->max_populated_cell_count,
      .maxDecompressedSizeBytes = limits->max_decompressed_size_bytes,
      .maxRelationshipCount = limits->max_relationship_count,
      .maxProcessingTimeMilliseconds = limits->max_processing_time_milliseconds,
  });
  if (!result.ready()) {
    writeError(error, result.error);
    return nullptr;
  }

  auto* handle = new (std::nothrow) NFVLODocumentHandle{std::move(result.document)};
  if (handle == nullptr) {
    writeError(error, {bridge::ErrorCode::renderFailed, "Native document handle allocation failed."});
  }
  return handle;
} catch (...) {
  writeBoundaryFailure(error, NFV_LOK_ERROR_LOAD_FAILED,
                       "LibreOfficeKit document loading failed unexpectedly.");
  return nullptr;
}

void nfv_lok_engine_trim_memory(NFVLOEngineHandle* engine) {
  if (engine != nullptr && engine->value != nullptr) {
    engine->value->trimMemory();
  }
}

void nfv_lok_document_destroy(NFVLODocumentHandle* document) {
  delete document;
}

int32_t nfv_lok_document_get_info(
    const NFVLODocumentHandle* document,
    NFVLODocumentInfo* info,
    NFVLOError* error) try {
  clearError(error);
  if (document == nullptr || document->value == nullptr || info == nullptr) {
    writeError(error, invalidArgument("LibreOfficeKit document info arguments are invalid."));
    return 0;
  }
  const auto bridgeInfo = document->value->info();
  *info = {
      mapDocumentKind(bridgeInfo.kind),
      bridgeInfo.partCount,
      bridgeInfo.pageCount,
      bridgeInfo.currentPart,
      bridgeInfo.widthTwips,
      bridgeInfo.heightTwips,
      mapPixelFormat(bridgeInfo.pixelFormat),
  };
  return 1;
} catch (...) {
  writeBoundaryFailure(error, NFV_LOK_ERROR_RENDER_FAILED,
                       "LibreOfficeKit document info failed unexpectedly.");
  return 0;
}

int32_t nfv_lok_document_get_page_rectangle(
    const NFVLODocumentHandle* document,
    int32_t page,
    NFVLOPageRectangle* rectangle,
    NFVLOError* error) try {
  clearError(error);
  if (document == nullptr || document->value == nullptr || rectangle == nullptr) {
    writeError(error, invalidArgument("LibreOfficeKit page-rectangle arguments are invalid."));
    return 0;
  }
  bridge::PageRectangle value;
  const auto result = document->value->pageRectangle(page, value);
  if (result) {
    writeError(error, result);
    return 0;
  }
  *rectangle = {value.xTwips, value.yTwips, value.widthTwips, value.heightTwips};
  return 1;
} catch (...) {
  writeBoundaryFailure(error, NFV_LOK_ERROR_RENDER_FAILED,
                       "LibreOfficeKit page geometry failed unexpectedly.");
  return 0;
}

int32_t nfv_lok_document_get_part_name(
    const NFVLODocumentHandle* document,
    int32_t part,
    char* output,
    size_t output_capacity,
    NFVLOError* error) try {
  clearError(error);
  if (document == nullptr || document->value == nullptr || output == nullptr ||
      output_capacity == 0) {
    writeError(error, invalidArgument("LibreOfficeKit part-name arguments are invalid."));
    return 0;
  }
  output[0] = '\0';
  std::string name;
  const auto result = document->value->partName(part, name);
  if (result) {
    writeError(error, result);
    return 0;
  }
  if (name.size() >= output_capacity) {
    writeError(error, invalidArgument("LibreOfficeKit part name exceeds the adapter limit."));
    return 0;
  }
  std::copy(name.begin(), name.end(), output);
  output[name.size()] = '\0';
  return 1;
} catch (...) {
  writeBoundaryFailure(error, NFV_LOK_ERROR_RENDER_FAILED,
                       "LibreOfficeKit part name failed unexpectedly.");
  return 0;
}

static int32_t readPartInfo(
    const NFVLODocumentHandle* document,
    int32_t part,
    NFVLOPartInfo* info,
    NFVLOError* error,
    bool requireWorksheetVisibility) try {
  clearError(error);
  if (document == nullptr || document->value == nullptr || info == nullptr) {
    writeError(error, invalidArgument(
        "LibreOfficeKit part-info arguments are invalid."));
    return 0;
  }
  bridge::PartInfo value;
  const auto result = document->value->partInfo(part, value, requireWorksheetVisibility);
  if (result) {
    writeError(error, result);
    return 0;
  }
  *info = {
      value.visible ? 1 : 0,
      value.selected ? 1 : 0,
      value.rightToLeft ? 1 : 0,
      value.masterPageCount,
      value.mode,
  };
  return 1;
} catch (...) {
  writeBoundaryFailure(error, NFV_LOK_ERROR_RENDER_FAILED,
                       "LibreOfficeKit part info failed unexpectedly.");
  return 0;
}

int32_t nfv_lok_document_get_part_info(
    const NFVLODocumentHandle* document, int32_t part,
    NFVLOPartInfo* info, NFVLOError* error) {
  return readPartInfo(document, part, info, error, false);
}

int32_t nfv_lok_document_get_part_info_for_worksheet_navigation(
    const NFVLODocumentHandle* document, int32_t part,
    NFVLOPartInfo* info, NFVLOError* error) {
  return readPartInfo(document, part, info, error, true);
}

int32_t nfv_lok_document_set_part(
    NFVLODocumentHandle* document,
    int32_t part,
    NFVLOError* error) try {
  clearError(error);
  if (document == nullptr || document->value == nullptr) {
    writeError(error, invalidArgument("LibreOfficeKit document handle is missing."));
    return 0;
  }
  const auto result = document->value->setPart(part);
  writeError(error, result);
  return result ? 0 : 1;
} catch (...) {
  writeBoundaryFailure(error, NFV_LOK_ERROR_RENDER_FAILED,
                       "LibreOfficeKit part navigation failed unexpectedly.");
  return 0;
}

int32_t nfv_lok_document_set_part_mode(
    NFVLODocumentHandle* document,
    NFVLOPartMode mode,
    NFVLOError* error) try {
  clearError(error);
  if (document == nullptr || document->value == nullptr ||
      (mode != NFV_LOK_PART_MODE_SLIDES && mode != NFV_LOK_PART_MODE_NOTES)) {
    writeError(error, invalidArgument(
        "LibreOfficeKit presentation-mode arguments are invalid."));
    return 0;
  }
  const auto result = document->value->setPartMode(
      mode == NFV_LOK_PART_MODE_NOTES ? bridge::PartMode::notes
                                      : bridge::PartMode::slides);
  writeError(error, result);
  return result ? 0 : 1;
} catch (...) {
  writeBoundaryFailure(error, NFV_LOK_ERROR_RENDER_FAILED,
                       "LibreOfficeKit presentation mode failed unexpectedly.");
  return 0;
}

NFVLOSearchResultHandle* nfv_lok_document_search(
    NFVLODocumentHandle* document,
    const char* query_utf8,
    int32_t all_tables,
    NFVLOError* error) try {
  clearError(error);
  if (document == nullptr || document->value == nullptr || query_utf8 == nullptr) {
    writeError(error, invalidArgument("LibreOfficeKit search arguments are invalid."));
    return nullptr;
  }
  std::string payload;
  const auto result = document->value->search(query_utf8, all_tables != 0, payload);
  if (result) {
    writeError(error, result);
    return nullptr;
  }
  auto* handle = new (std::nothrow) NFVLOSearchResultHandle{std::move(payload)};
  if (handle == nullptr) {
    writeError(error, {bridge::ErrorCode::renderFailed, "Native search-result allocation failed."});
  }
  return handle;
} catch (...) {
  writeBoundaryFailure(error, NFV_LOK_ERROR_RENDER_FAILED,
                       "LibreOfficeKit search failed unexpectedly.");
  return nullptr;
}

int32_t nfv_lok_document_clear_search(
    NFVLODocumentHandle* document,
    NFVLOError* error) try {
  clearError(error);
  if (document == nullptr || document->value == nullptr) {
    writeError(error, invalidArgument("LibreOfficeKit document handle is missing."));
    return 0;
  }
  const auto result = document->value->clearSearch();
  writeError(error, result);
  return result ? 0 : 1;
} catch (...) {
  writeBoundaryFailure(error, NFV_LOK_ERROR_RENDER_FAILED,
                       "LibreOfficeKit search cleanup failed unexpectedly.");
  return 0;
}

const uint8_t* nfv_lok_search_result_data(const NFVLOSearchResultHandle* result) {
  if (result == nullptr || result->value.empty()) {
    return nullptr;
  }
  return reinterpret_cast<const uint8_t*>(result->value.data());
}

size_t nfv_lok_search_result_size(const NFVLOSearchResultHandle* result) {
  return result == nullptr ? 0 : result->value.size();
}

void nfv_lok_search_result_destroy(NFVLOSearchResultHandle* result) {
  delete result;
}

NFVLOCellSelectionHandle* nfv_lok_document_select_cell_reference(
    NFVLODocumentHandle* document,
    const char* reference_utf8,
    int32_t allow_range,
    NFVLOError* error) try {
  clearError(error);
  if (document == nullptr || document->value == nullptr || reference_utf8 == nullptr) {
    writeError(error, invalidArgument("LibreOfficeKit cell-selection arguments are invalid."));
    return nullptr;
  }
  std::string payload;
  const auto result = document->value->selectCellReference(
      reference_utf8, allow_range != 0, payload);
  if (result) {
    writeError(error, result);
    return nullptr;
  }
  auto* handle = new (std::nothrow) NFVLOCellSelectionHandle{std::move(payload)};
  if (handle == nullptr) {
    writeError(error, {bridge::ErrorCode::renderFailed, "Native cell-selection allocation failed."});
  }
  return handle;
} catch (...) {
  writeBoundaryFailure(error, NFV_LOK_ERROR_RENDER_FAILED,
                       "LibreOfficeKit cell selection failed unexpectedly.");
  return nullptr;
}

NFVLOCellSelectionHandle* nfv_lok_document_select_cell_at(
    NFVLODocumentHandle* document,
    int32_t x_twips,
    int32_t y_twips,
    NFVLOError* error) try {
  clearError(error);
  if (document == nullptr || document->value == nullptr) {
    writeError(error, invalidArgument("LibreOfficeKit cell-selection arguments are invalid."));
    return nullptr;
  }
  std::string payload;
  const auto result = document->value->selectCellAt(x_twips, y_twips, payload);
  if (result) {
    writeError(error, result);
    return nullptr;
  }
  auto* handle = new (std::nothrow) NFVLOCellSelectionHandle{std::move(payload)};
  if (handle == nullptr) {
    writeError(error, {bridge::ErrorCode::renderFailed, "Native cell-selection allocation failed."});
  }
  return handle;
} catch (...) {
  writeBoundaryFailure(error, NFV_LOK_ERROR_RENDER_FAILED,
                       "LibreOfficeKit cell selection failed unexpectedly.");
  return nullptr;
}

const uint8_t* nfv_lok_cell_selection_data(const NFVLOCellSelectionHandle* result) {
  if (result == nullptr || result->value.empty()) {
    return nullptr;
  }
  return reinterpret_cast<const uint8_t*>(result->value.data());
}

size_t nfv_lok_cell_selection_size(const NFVLOCellSelectionHandle* result) {
  return result == nullptr ? 0 : result->value.size();
}

void nfv_lok_cell_selection_destroy(NFVLOCellSelectionHandle* result) {
  delete result;
}

NFVLOTextSelectionHandle* nfv_lok_document_select_text_at(
    NFVLODocumentHandle* document,
    int32_t x_twips,
    int32_t y_twips,
    NFVLOError* error) try {
  clearError(error);
  if (document == nullptr || document->value == nullptr) {
    writeError(error, invalidArgument(
        "LibreOfficeKit text-selection arguments are invalid."));
    return nullptr;
  }
  std::string payload;
  const auto result = document->value->selectTextAt(x_twips, y_twips, payload);
  if (result) {
    writeError(error, result);
    return nullptr;
  }
  auto* handle = new (std::nothrow) NFVLOTextSelectionHandle{std::move(payload)};
  if (handle == nullptr) {
    writeError(error, {bridge::ErrorCode::renderFailed,
                       "Native text-selection allocation failed."});
  }
  return handle;
} catch (...) {
  writeBoundaryFailure(error, NFV_LOK_ERROR_RENDER_FAILED,
                       "LibreOfficeKit text selection failed unexpectedly.");
  return nullptr;
}

int32_t nfv_lok_document_activate_link_at(
    NFVLODocumentHandle* document,
    int32_t x_twips,
    int32_t y_twips,
    char* output,
    size_t output_capacity,
    NFVLOError* error) try {
  clearError(error);
  if (document == nullptr || document->value == nullptr || output == nullptr ||
      output_capacity == 0) {
    writeError(error, invalidArgument(
        "LibreOfficeKit hyperlink arguments are invalid."));
    return 0;
  }
  output[0] = '\0';
  std::string uri;
  const auto result = document->value->activateLinkAt(x_twips, y_twips, uri);
  if (result) {
    writeError(error, result);
    return 0;
  }
  if (uri.size() + 1 > output_capacity) {
    writeError(error, {bridge::ErrorCode::renderFailed,
                       "LibreOfficeKit hyperlink exceeded the native limit."});
    return 0;
  }
  std::copy(uri.begin(), uri.end(), output);
  output[uri.size()] = '\0';
  return 1;
} catch (...) {
  writeBoundaryFailure(error, NFV_LOK_ERROR_RENDER_FAILED,
                       "LibreOfficeKit hyperlink activation failed unexpectedly.");
  return 0;
}

int32_t nfv_lok_document_presentation_point(
    NFVLODocumentHandle* document, int32_t part, int32_t notes_mode,
    int32_t x_twips, int32_t y_twips,
    NFVLOPresentationQueryResult* output, NFVLOError* error) try {
  return presentationQuery(document, part, part, notes_mode, x_twips, y_twips, false, output, error);
} catch (...) {
  writeBoundaryFailure(error, NFV_LOK_ERROR_RENDER_FAILED, "LibreOfficeKit presentation query failed unexpectedly.");
  return 0;
}

int32_t nfv_lok_document_presentation_notes(
    NFVLODocumentHandle* document, int32_t part, int32_t expected_current_part,
    int32_t notes_mode, NFVLOPresentationQueryResult* output, NFVLOError* error) try {
  return presentationQuery(document, part, expected_current_part, notes_mode, 0, 0, true, output, error);
} catch (...) {
  writeBoundaryFailure(error, NFV_LOK_ERROR_RENDER_FAILED, "LibreOfficeKit Notes query failed unexpectedly.");
  return 0;
}

int32_t nfv_lok_document_clear_selection(
    NFVLODocumentHandle* document,
    NFVLOError* error) try {
  clearError(error);
  if (document == nullptr || document->value == nullptr) {
    writeError(error, invalidArgument("LibreOfficeKit document handle is missing."));
    return 0;
  }
  const auto result = document->value->clearSelection();
  writeError(error, result);
  return result ? 0 : 1;
} catch (...) {
  writeBoundaryFailure(error, NFV_LOK_ERROR_RENDER_FAILED,
                       "LibreOfficeKit selection cleanup failed unexpectedly.");
  return 0;
}

const uint8_t* nfv_lok_text_selection_data(const NFVLOTextSelectionHandle* result) {
  if (result == nullptr || result->value.empty()) {
    return nullptr;
  }
  return reinterpret_cast<const uint8_t*>(result->value.data());
}

size_t nfv_lok_text_selection_size(const NFVLOTextSelectionHandle* result) {
  return result == nullptr ? 0 : result->value.size();
}

void nfv_lok_text_selection_destroy(NFVLOTextSelectionHandle* result) {
  delete result;
}

NFVLOTileHandle* nfv_lok_document_render_tile(
    NFVLODocumentHandle* document,
    const NFVLOTileRequest* request,
    NFVLOError* error) try {
  clearError(error);
  if (document == nullptr || document->value == nullptr || request == nullptr) {
    writeError(error, invalidArgument("LibreOfficeKit tile arguments are invalid."));
    return nullptr;
  }

  bridge::Tile tile;
  const bridge::TileRequest bridgeRequest{
      request->part,
      request->pixel_width,
      request->pixel_height,
      request->x_twips,
      request->y_twips,
      request->width_twips,
      request->height_twips,
  };
  const auto result = document->value->renderTile(bridgeRequest, tile);
  if (result) {
    writeError(error, result);
    return nullptr;
  }

  auto* handle = new (std::nothrow) NFVLOTileHandle{std::move(tile)};
  if (handle == nullptr) {
    writeError(error, {bridge::ErrorCode::renderFailed, "Native tile handle allocation failed."});
  }
  return handle;
} catch (...) {
  writeBoundaryFailure(error, NFV_LOK_ERROR_RENDER_FAILED,
                       "LibreOfficeKit tile rendering failed unexpectedly.");
  return nullptr;
}

const uint8_t* nfv_lok_tile_data(const NFVLOTileHandle* tile) {
  return tile == nullptr || tile->value.pixels.empty() ? nullptr : tile->value.pixels.data();
}

size_t nfv_lok_tile_size(const NFVLOTileHandle* tile) {
  return tile == nullptr ? 0 : tile->value.pixels.size();
}

int32_t nfv_lok_tile_width(const NFVLOTileHandle* tile) {
  return tile == nullptr ? 0 : tile->value.width;
}

int32_t nfv_lok_tile_height(const NFVLOTileHandle* tile) {
  return tile == nullptr ? 0 : tile->value.height;
}

NFVLOPixelFormat nfv_lok_tile_pixel_format(const NFVLOTileHandle* tile) {
  return tile == nullptr ? NFV_LOK_PIXEL_BGRA8888 : mapPixelFormat(tile->value.pixelFormat);
}

void nfv_lok_tile_destroy(NFVLOTileHandle* tile) {
  delete tile;
}

}  // extern "C"
