#include "NitroLibreOfficeKitBridge.hpp"
#include "NitroLegacyPptCrypto.hpp"
#include "NitroLibreOfficeKitParsing.hpp"

#include <algorithm>
#include <cctype>
#include <chrono>
#include <condition_variable>
#include <cstring>
#include <cstdlib>
#include <filesystem>
#include <limits>
#include <mutex>
#include <string_view>
#include <utility>

#if defined(NITRO_FILE_VIEWER_ENABLE_LIBREOFFICEKIT)
#if __has_include(<COKit/COKit.hxx>)
#define NFV_USE_COLLABORA_COKIT 1
#include <COKit/COKit.hxx>
#if !defined(__ANDROID__)
// Android obtains the AssetManager-aware COKit instance from the Java
// bootstrap and passes it into Engine::create. Including COKitInit.h there is
// both unnecessary and, in non-optimized builds, emits a direct reference to
// cokit_hook_2 that belongs to liblo-native-code.so rather than this JNI DSO.
#include <COKit/COKitInit.h>
#endif
#else
#define NFV_USE_COLLABORA_COKIT 0
#define LOK_USE_UNSTABLE_API
#include <LibreOfficeKit/LibreOfficeKit.h>
#include <LibreOfficeKit/LibreOfficeKitEnums.h>
#include <LibreOfficeKit/LibreOfficeKitInit.h>
#endif
#endif

namespace margelo::nitro::fileviewer::libreoffice {
namespace {

constexpr std::size_t kBytesPerPixel = 4;
#if defined(NITRO_FILE_VIEWER_ENABLE_LIBREOFFICEKIT)
constexpr std::size_t kMaximumPageRectangles = 100001;
constexpr std::size_t kMaximumSearchQueryBytes = 4096;
constexpr std::size_t kMaximumSearchResultBytes = 8U * 1024U * 1024U;
constexpr std::size_t kMaximumCellReferenceBytes = 64;
constexpr std::size_t kMaximumCellTextBytes = 1024U * 1024U;
constexpr std::size_t kMaximumTextSelectionBytes = 1024U * 1024U;
constexpr std::size_t kMaximumHyperlinkBytes = 8192;
constexpr const char* kInertLoadOptions =
    "MacroSecurityLevel=3,EnableMacrosExecution=false,Batch=true";
#endif

void erasePassword(std::optional<std::vector<char>>& password) noexcept {
  if (!password) {
    return;
  }
  volatile char* current = password->data();
  for (std::size_t index = 0; index < password->size(); ++index) {
    current[index] = 0;
  }
  password->clear();
  password.reset();
}

}  // namespace

std::optional<std::size_t> TileRequest::pixelByteCount() const noexcept {
  if (pixelWidth <= 0 || pixelHeight <= 0 || widthTwips <= 0 || heightTwips <= 0 ||
      xTwips < 0 || yTwips < 0 || part < 0) {
    return std::nullopt;
  }

  const auto width = static_cast<std::size_t>(pixelWidth);
  const auto height = static_cast<std::size_t>(pixelHeight);
  if (width > std::numeric_limits<std::size_t>::max() / height) {
    return std::nullopt;
  }
  const auto pixels = width * height;
  if (pixels > std::numeric_limits<std::size_t>::max() / kBytesPerPixel) {
    return std::nullopt;
  }
  return pixels * kBytesPerPixel;
}

Error validateSpreadsheetDataArea(
    const SpreadsheetDataArea& area,
    std::uint32_t maxRowCount,
    std::uint32_t maxColumnCount) {
  if (maxRowCount == 0 || maxColumnCount == 0) {
    return {
        ErrorCode::invalidConfiguration,
        "Decrypted worksheet limits must be positive."};
  }
  if (area.lastColumnIndex < 0 || area.lastRowIndex < 0) {
    return {
        ErrorCode::loadFailed,
        "LibreOfficeKit reported an invalid decrypted worksheet data area."};
  }
  if (static_cast<std::uint64_t>(area.lastRowIndex) >= maxRowCount) {
    return {
        ErrorCode::decryptedCellLimitExceeded,
        "The decrypted workbook exceeds maxRowCount."};
  }
  if (static_cast<std::uint64_t>(area.lastColumnIndex) >= maxColumnCount) {
    return {
        ErrorCode::decryptedCellLimitExceeded,
        "The decrypted workbook exceeds maxColumnCount."};
  }
  return {};
}

#if defined(NITRO_FILE_VIEWER_ENABLE_LIBREOFFICEKIT)

namespace {

bool isLocalFileUrl(const std::string& url) {
  return url.starts_with("file:///");
}

std::optional<std::filesystem::path> localPathFromFileUrl(
    std::string_view url) {
  if (!url.starts_with("file:///")) {
    return std::nullopt;
  }
  url.remove_prefix(7U);
  std::string decoded;
  decoded.reserve(url.size());
  const auto hex = [](char byte) -> int {
    if (byte >= '0' && byte <= '9') {
      return byte - '0';
    }
    byte = static_cast<char>(std::tolower(static_cast<unsigned char>(byte)));
    return byte >= 'a' && byte <= 'f' ? byte - 'a' + 10 : -1;
  };
  for (std::size_t index = 0; index < url.size(); ++index) {
    if (url[index] != '%') {
      if (url[index] == '\0') {
        return std::nullopt;
      }
      decoded.push_back(url[index]);
      continue;
    }
    if (index + 2U >= url.size()) {
      return std::nullopt;
    }
    const auto high = hex(url[index + 1U]);
    const auto low = hex(url[index + 2U]);
    if (high < 0 || low < 0) {
      return std::nullopt;
    }
    const auto byte = static_cast<char>((high << 4U) | low);
    if (byte == '\0') {
      return std::nullopt;
    }
    decoded.push_back(byte);
    index += 2U;
  }
  return std::filesystem::path(decoded);
}

std::string localFileUrl(const std::filesystem::path& path) {
  constexpr char hexadecimal[] = "0123456789ABCDEF";
  const auto bytes = path.string();
  std::string url = "file://";
  url.reserve(url.size() + bytes.size());
  for (const unsigned char byte : bytes) {
    const bool unescaped =
        std::isalnum(byte) != 0 || byte == '/' || byte == '-' || byte == '_' ||
        byte == '.' || byte == '~';
    if (unescaped) {
      url.push_back(static_cast<char>(byte));
    } else {
      url.push_back('%');
      url.push_back(hexadecimal[byte >> 4U]);
      url.push_back(hexadecimal[byte & 0x0fU]);
    }
  }
  return url;
}

class OwnedTemporarySource final {
 public:
  OwnedTemporarySource() = default;
  explicit OwnedTemporarySource(std::filesystem::path path)
      : path_(std::move(path)) {}
  OwnedTemporarySource(const OwnedTemporarySource&) = delete;
  OwnedTemporarySource& operator=(const OwnedTemporarySource&) = delete;
  ~OwnedTemporarySource() {
    if (!path_.empty()) {
      std::error_code ignored;
      std::filesystem::remove(path_, ignored);
    }
  }
  [[nodiscard]] bool empty() const noexcept { return path_.empty(); }
  void reset(std::filesystem::path path) {
    if (!path_.empty()) {
      std::error_code ignored;
      std::filesystem::remove(path_, ignored);
    }
    path_ = std::move(path);
  }
  std::filesystem::path release() { return std::exchange(path_, {}); }

 private:
  std::filesystem::path path_;
};

using detail::jsonString;
using detail::normalizeCellReference;
using detail::parseCellCursor;
using detail::parsePageRectangle;
using detail::parseRectangleList;
using detail::removeTransferableLineEnding;

#if NFV_USE_COLLABORA_COKIT
using NativeOffice = COKit;
using NativeDocument = COKitDocument;
using NativeCallbackType = COKitCallbackType;

constexpr NativeCallbackType kPasswordCallback =
    COKitCallbackType::DOCUMENT_PASSWORD;
constexpr NativeCallbackType kPasswordToModifyCallback =
    COKitCallbackType::DOCUMENT_PASSWORD_TO_MODIFY;

void destroyOffice(NativeOffice* office) { delete office; }
void unregisterOfficeCallback(NativeOffice* office) {
  office->registerCallback(nullptr, nullptr);
}
void destroyDocument(NativeDocument* document) { delete document; }
void setDocumentPassword(NativeOffice* office, const char* url, const char* password) {
  office->setDocumentPassword(url, password);
}
char* getOfficeError(NativeOffice* office) { return office->getError(); }
NativeDocument* loadDocument(
    NativeOffice* office, const char* url, const char* options) {
  return office->documentLoadWithOptions(url, options);
}
char* getDocumentTextSelection(NativeDocument* document, char** usedMimeType) {
  return document->getTextSelection("text/plain;charset=utf-8", usedMimeType);
}
void registerOfficeCallback(
    NativeOffice* office, COKitCallback callback, void* data) {
  office->registerCallback(callback, data);
}
void enableRequiredFeatures(NativeOffice* office) {
  office->setOptionalFeatures(
      COKitOptionalFeatures::DOCUMENT_PASSWORD |
      COKitOptionalFeatures::DOCUMENT_PASSWORD_TO_MODIFY |
      COKitOptionalFeatures::PART_IN_INVALIDATION_CALLBACK);
}
void trimOfficeMemory(NativeOffice* office) { office->trimMemory(1000); }
#if !defined(__ANDROID__)
NativeOffice* initializeOffice(const char* installPath, const char* userProfileUrl) {
  return cok_init_2(installPath, userProfileUrl);
}
#endif
#else
using NativeOffice = LibreOfficeKit;
using NativeDocument = LibreOfficeKitDocument;
using NativeCallbackType = int;

constexpr NativeCallbackType kPasswordCallback = LOK_CALLBACK_DOCUMENT_PASSWORD;
constexpr NativeCallbackType kPasswordToModifyCallback =
    LOK_CALLBACK_DOCUMENT_PASSWORD_TO_MODIFY;

void destroyOffice(NativeOffice* office) { office->pClass->destroy(office); }
void unregisterOfficeCallback(NativeOffice* office) {
  if (LIBREOFFICEKIT_HAS(office, registerCallback) &&
      office->pClass->registerCallback != nullptr) {
    office->pClass->registerCallback(office, nullptr, nullptr);
  }
}
void destroyDocument(NativeDocument* document) {
  document->pClass->destroy(document);
}
void setDocumentPassword(NativeOffice* office, const char* url, const char* password) {
  office->pClass->setDocumentPassword(office, url, password);
}
char* getOfficeError(NativeOffice* office) {
  return office->pClass->getError(office);
}
NativeDocument* loadDocument(
    NativeOffice* office, const char* url, const char* options) {
  return office->pClass->documentLoadWithOptions(office, url, options);
}
char* getDocumentTextSelection(NativeDocument* document, char** usedMimeType) {
  if (!LIBREOFFICEKIT_DOCUMENT_HAS(document, getTextSelection) ||
      document->pClass->getTextSelection == nullptr) {
    return nullptr;
  }
  return document->pClass->getTextSelection(
      document, "text/plain;charset=utf-8", usedMimeType);
}
void registerOfficeCallback(
    NativeOffice* office, LibreOfficeKitCallback callback, void* data) {
  office->pClass->registerCallback(office, callback, data);
}
void enableRequiredFeatures(NativeOffice* office) {
  office->pClass->setOptionalFeatures(
      office,
      LOK_FEATURE_DOCUMENT_PASSWORD |
          LOK_FEATURE_DOCUMENT_PASSWORD_TO_MODIFY |
          LOK_FEATURE_PART_IN_INVALIDATION_CALLBACK |
          LOK_FEATURE_NO_TILED_ANNOTATIONS);
}
void trimOfficeMemory(NativeOffice* office) {
  if (LIBREOFFICEKIT_HAS(office, trimMemory) &&
      office->pClass->trimMemory != nullptr) {
    office->pClass->trimMemory(office, 1000);
  }
}
#if !defined(__ANDROID__)
NativeOffice* initializeOffice(const char* installPath, const char* userProfileUrl) {
  return lok_init_2(installPath, userProfileUrl);
}
#endif
#endif

struct PasswordAttempt {
  std::optional<std::vector<char>> password;
  std::string documentUrl;
  bool submitted = false;
  ErrorCode outcome = ErrorCode::none;
};

struct OfficeState {
  NativeOffice* office = nullptr;
  bool ownsOffice = true;
  std::mutex operationMutex;
  std::mutex callbackMutex;
  PasswordAttempt* activePasswordAttempt = nullptr;

  ~OfficeState() {
    if (office == nullptr) {
      office = nullptr;
      return;
    }
    if (ownsOffice) {
      destroyOffice(office);
    } else {
      unregisterOfficeCallback(office);
    }
    office = nullptr;
  }

  [[nodiscard]] std::string lastError() const {
    if (office == nullptr) {
      return "LibreOfficeKit did not provide an error message.";
    }
    char* raw = getOfficeError(office);
    if (raw == nullptr) {
      return "LibreOfficeKit did not provide an error message.";
    }
    std::string message(raw);
#if NFV_USE_COLLABORA_COKIT
    std::free(raw);
#else
    if (LIBREOFFICEKIT_HAS(office, freeError) &&
        office->pClass->freeError != nullptr) {
      office->pClass->freeError(raw);
    }
#endif
    return message;
  }

  static void callback(NativeCallbackType type, const char* payload, void* data) {
    auto* state = static_cast<OfficeState*>(data);
    if (state == nullptr || state->office == nullptr || payload == nullptr) {
      return;
    }

    if (type == kPasswordToModifyCallback) {
      // Modification protection must never prevent view-only access.
      const char* documentUrl = payload;
      {
        std::scoped_lock lock(state->callbackMutex);
        if (state->activePasswordAttempt != nullptr) {
          documentUrl = state->activePasswordAttempt->documentUrl.c_str();
        }
      }
      setDocumentPassword(state->office, documentUrl, nullptr);
      return;
    }
    if (type != kPasswordCallback) {
      return;
    }

    const char* passwordValue = nullptr;
    const char* documentUrl = payload;
    PasswordAttempt* attempt = nullptr;
    {
      std::scoped_lock lock(state->callbackMutex);
      attempt = state->activePasswordAttempt;
      if (attempt == nullptr) {
        return;
      }
      documentUrl = attempt->documentUrl.c_str();
      if (attempt->password && !attempt->submitted) {
        if (attempt->password->empty() || attempt->password->back() != '\0') {
          attempt->password->push_back('\0');
        }
        attempt->submitted = true;
        passwordValue = attempt->password->data();
      } else {
        attempt->outcome = attempt->submitted ? ErrorCode::passwordRejected
                                              : ErrorCode::passwordRequired;
      }
    }

    // Some legacy filters emit only a display name in the callback even
    // though LibreOfficeKit keys its interaction map by the exact load URL.
    // Always answer with the URL supplied to documentLoadWithOptions.
    setDocumentPassword(state->office, documentUrl, passwordValue);

    if (passwordValue != nullptr) {
      std::scoped_lock lock(state->callbackMutex);
      erasePassword(attempt->password);
    }
  }
};

DocumentKind documentKind(
#if NFV_USE_COLLABORA_COKIT
    COKitDocumentType rawKind
#else
    int rawKind
#endif
) {
  switch (rawKind) {
#if NFV_USE_COLLABORA_COKIT
    case COKitDocumentType::TEXT:
      return DocumentKind::text;
    case COKitDocumentType::SPREADSHEET:
      return DocumentKind::spreadsheet;
    case COKitDocumentType::PRESENTATION:
      return DocumentKind::presentation;
    case COKitDocumentType::DRAWING:
      return DocumentKind::drawing;
#else
    case LOK_DOCTYPE_TEXT:
      return DocumentKind::text;
    case LOK_DOCTYPE_SPREADSHEET:
      return DocumentKind::spreadsheet;
    case LOK_DOCTYPE_PRESENTATION:
      return DocumentKind::presentation;
    case LOK_DOCTYPE_DRAWING:
      return DocumentKind::drawing;
#endif
    default:
      return DocumentKind::other;
  }
}

PixelFormat pixelFormat(
#if NFV_USE_COLLABORA_COKIT
    COKitTileMode rawFormat
#else
    int rawFormat
#endif
) {
#if NFV_USE_COLLABORA_COKIT
  return rawFormat == COKitTileMode::RGBA ? PixelFormat::rgba8888
                                          : PixelFormat::bgra8888;
#else
  return rawFormat == LOK_TILEMODE_RGBA ? PixelFormat::rgba8888
                                        : PixelFormat::bgra8888;
#endif
}

}  // namespace

struct Document::Impl {
  std::shared_ptr<OfficeState> state;
  NativeDocument* document = nullptr;
  int viewId = -1;
  DocumentInfo cachedInfo;
  std::vector<PageRectangle> pageRectangles;
  std::size_t maxTileBytes = 0;
  std::mutex callbackMutex;
  std::condition_variable callbackCondition;
  bool searchActive = false;
  bool searchCallbackReceived = false;
  bool searchResultTooLarge = false;
  std::string searchResultJson;
  bool cellSelectionActive = false;
  bool cellCursorReceived = false;
  bool cellAddressReceived = false;
  bool cellFormulaReceived = false;
  std::optional<PageRectangle> cellCursor;
  int cellColumn = 0;
  int cellRow = 0;
  std::string cellAddress;
  std::string cellFormula;
  std::optional<PageRectangle> cachedCellCursor;
  int cachedCellColumn = 0;
  int cachedCellRow = 0;
  std::string cachedCellAddress;
  std::string cachedCellFormula;
  bool textSelectionActive = false;
  bool textSelectionReceived = false;
  bool textSelectionTooLarge = false;
  std::string textSelectionRectangles;
  bool hyperlinkActive = false;
  bool hyperlinkReceived = false;
  bool hyperlinkTooLarge = false;
  std::string hyperlinkUri;
  std::filesystem::path temporarySourcePath;

  void activateView() const {
    if (document == nullptr || viewId < 0) {
      return;
    }
#if NFV_USE_COLLABORA_COKIT
    document->setView(viewId);
#else
    document->pClass->setView(document, viewId);
#endif
  }

  int partNumberForIndex(int index) const {
#if NFV_USE_COLLABORA_COKIT
    if (cachedInfo.kind == DocumentKind::presentation ||
        cachedInfo.kind == DocumentKind::drawing) {
      const auto identifier = document->getPartUniqueId(index, document->getEditMode());
      if (identifier == 0 ||
          identifier > static_cast<unsigned long long>(std::numeric_limits<int>::max())) {
        return -1;
      }
      return static_cast<int>(identifier);
    }
#endif
    return index;
  }

  int partIndexForNumber(int number) const {
#if NFV_USE_COLLABORA_COKIT
    if (cachedInfo.kind == DocumentKind::presentation ||
        cachedInfo.kind == DocumentKind::drawing) {
      return document->getPartIndex(number, document->getEditMode());
    }
#endif
    return number;
  }

  static void callback(NativeCallbackType type, const char* payload, void* data) {
    auto* impl = static_cast<Impl*>(data);
    if (impl == nullptr) {
      return;
    }
#if NFV_USE_COLLABORA_COKIT
    const bool isResult = type == COKitCallbackType::SEARCH_RESULT_SELECTION;
    const bool isNotFound = type == COKitCallbackType::SEARCH_NOT_FOUND;
    const bool isCellCursor = type == COKitCallbackType::CELL_CURSOR;
    const bool isCellJump = type == COKitCallbackType::SC_FOLLOW_JUMP;
    const bool isCellAddress = type == COKitCallbackType::CELL_ADDRESS;
    const bool isCellFormula = type == COKitCallbackType::CELL_FORMULA;
    const bool isTextSelection = type == COKitCallbackType::TEXT_SELECTION;
    const bool isHyperlink = type == COKitCallbackType::HYPERLINK_CLICKED;
#else
    const bool isResult = type == LOK_CALLBACK_SEARCH_RESULT_SELECTION;
    const bool isNotFound = type == LOK_CALLBACK_SEARCH_NOT_FOUND;
    const bool isCellCursor = type == LOK_CALLBACK_CELL_CURSOR;
    const bool isCellJump = type == LOK_CALLBACK_SC_FOLLOW_JUMP;
    const bool isCellAddress = type == LOK_CALLBACK_CELL_ADDRESS;
    const bool isCellFormula = type == LOK_CALLBACK_CELL_FORMULA;
    const bool isTextSelection = type == LOK_CALLBACK_TEXT_SELECTION;
    const bool isHyperlink = type == LOK_CALLBACK_HYPERLINK_CLICKED;
#endif
    if (!isResult && !isNotFound && !isCellCursor && !isCellJump && !isCellAddress &&
        !isCellFormula && !isTextSelection && !isHyperlink) {
      return;
    }

    std::scoped_lock lock(impl->callbackMutex);
    if ((isResult || isNotFound) && impl->searchActive) {
      impl->searchResultJson.clear();
      impl->searchResultTooLarge = false;
      if (isResult && payload != nullptr) {
        const auto length = strnlen(payload, kMaximumSearchResultBytes + 1);
        if (length > kMaximumSearchResultBytes) {
          impl->searchResultTooLarge = true;
        } else {
          impl->searchResultJson.assign(payload, length);
        }
      }
      impl->searchCallbackReceived = true;
      impl->callbackCondition.notify_all();
      return;
    }

    if (isTextSelection && impl->textSelectionActive) {
      impl->textSelectionRectangles.clear();
      impl->textSelectionTooLarge = false;
      if (payload != nullptr) {
        const auto length = strnlen(payload, kMaximumTextSelectionBytes + 1);
        if (length > kMaximumTextSelectionBytes) {
          impl->textSelectionTooLarge = true;
        } else {
          impl->textSelectionRectangles.assign(payload, length);
        }
      }
      impl->textSelectionReceived = true;
      impl->callbackCondition.notify_all();
      return;
    }

    if (isHyperlink && impl->hyperlinkActive) {
      impl->hyperlinkUri.clear();
      impl->hyperlinkTooLarge = false;
      if (payload != nullptr) {
        const auto length = strnlen(payload, kMaximumHyperlinkBytes + 1);
        if (length > kMaximumHyperlinkBytes) {
          impl->hyperlinkTooLarge = true;
        } else {
          impl->hyperlinkUri.assign(payload, length);
        }
      }
      impl->hyperlinkReceived = true;
      impl->callbackCondition.notify_all();
      return;
    }

    if (payload == nullptr) {
      return;
    }
    if (isCellCursor || isCellJump) {
      const auto parsed = parseCellCursor(payload);
      if (parsed) {
        impl->cachedCellCursor = std::get<0>(*parsed);
        impl->cachedCellColumn = std::get<1>(*parsed);
        impl->cachedCellRow = std::get<2>(*parsed);
      } else {
        impl->cachedCellCursor.reset();
      }
      if (impl->cellSelectionActive) {
        impl->cellCursor = impl->cachedCellCursor;
        impl->cellColumn = impl->cachedCellColumn;
        impl->cellRow = impl->cachedCellRow;
        impl->cellCursorReceived = true;
        impl->callbackCondition.notify_all();
      }
    } else if (isCellAddress) {
      const auto length = strnlen(payload, kMaximumCellReferenceBytes + 1);
      if (length <= kMaximumCellReferenceBytes) {
        impl->cachedCellAddress.assign(payload, length);
      } else {
        impl->cachedCellAddress.clear();
      }
      if (impl->cellSelectionActive) {
        impl->cellAddress = impl->cachedCellAddress;
        impl->cellAddressReceived = true;
        impl->callbackCondition.notify_all();
      }
    } else if (isCellFormula) {
      const auto length = strnlen(payload, kMaximumCellTextBytes + 1);
      if (length <= kMaximumCellTextBytes) {
        impl->cachedCellFormula.assign(payload, length);
      } else {
        impl->cachedCellFormula.clear();
      }
      if (impl->cellSelectionActive) {
        impl->cellFormula = impl->cachedCellFormula;
        impl->cellFormulaReceived = true;
        impl->callbackCondition.notify_all();
      }
    }
  }

  ~Impl() {
    if (document != nullptr) {
      std::scoped_lock lock(state->operationMutex);
      activateView();
#if NFV_USE_COLLABORA_COKIT
      document->registerCallback(nullptr, nullptr);
#else
      if (LIBREOFFICEKIT_DOCUMENT_HAS(document, registerCallback) &&
          document->pClass->registerCallback != nullptr) {
        document->pClass->registerCallback(document, nullptr, nullptr);
      }
#endif
      destroyDocument(document);
      document = nullptr;
    }
    if (!temporarySourcePath.empty()) {
      std::error_code ignored;
      std::filesystem::remove(temporarySourcePath, ignored);
      temporarySourcePath.clear();
    }
  }

  void refreshInfo() {
    activateView();
#if NFV_USE_COLLABORA_COKIT
    cachedInfo.kind = documentKind(document->getDocumentType());
    cachedInfo.partCount = std::max(1, document->getParts());
    cachedInfo.pageCount = 0;
    cachedInfo.currentPart = std::max(0, partIndexForNumber(document->getPart()));

    long width = 0;
    long height = 0;
    document->getDocumentSize(&width, &height);
    cachedInfo.widthTwips = std::max<long>(0, width);
    cachedInfo.heightTwips = std::max<long>(0, height);
    cachedInfo.pixelFormat = pixelFormat(document->getTileMode());
#else
    cachedInfo.kind = documentKind(document->pClass->getDocumentType(document));
    cachedInfo.partCount = std::max(1, document->pClass->getParts(document));
    cachedInfo.pageCount = 0;
    cachedInfo.currentPart = std::max(0, document->pClass->getPart(document));

    long width = 0;
    long height = 0;
    document->pClass->getDocumentSize(document, &width, &height);
    cachedInfo.widthTwips = std::max<long>(0, width);
    cachedInfo.heightTwips = std::max<long>(0, height);
    cachedInfo.pixelFormat = pixelFormat(document->pClass->getTileMode(document));
#endif

    pageRectangles.clear();
    if (cachedInfo.kind != DocumentKind::text) {
      return;
    }
#if NFV_USE_COLLABORA_COKIT
    char* rawRectangles = document->getPartPageRectangles();
#else
    char* rawRectangles = nullptr;
    if (LIBREOFFICEKIT_DOCUMENT_HAS(document, getPartPageRectangles) &&
        document->pClass->getPartPageRectangles != nullptr) {
      rawRectangles = document->pClass->getPartPageRectangles(document);
    }
#endif
    if (rawRectangles == nullptr) {
      return;
    }
    std::string_view remaining(rawRectangles);
    while (!remaining.empty() && pageRectangles.size() < kMaximumPageRectangles) {
      const auto separator = remaining.find(';');
      const auto candidate = separator == std::string_view::npos
          ? remaining
          : remaining.substr(0, separator);
      if (const auto rectangle = parsePageRectangle(candidate)) {
        pageRectangles.push_back(*rectangle);
      }
      if (separator == std::string_view::npos) {
        break;
      }
      remaining.remove_prefix(separator + 1);
    }
    std::free(rawRectangles);
    cachedInfo.pageCount = static_cast<int>(pageRectangles.size());
  }

  void beginCellSelection() {
    std::scoped_lock lock(callbackMutex);
    cellSelectionActive = true;
    cellCursorReceived = false;
    cellAddressReceived = false;
    cellFormulaReceived = false;
    cellCursor.reset();
    cellColumn = 0;
    cellRow = 0;
    cellAddress.clear();
    cellFormula.clear();
  }

  bool beginCachedCellSelection(std::string_view address) {
    std::scoped_lock lock(callbackMutex);
    const auto normalizedCachedAddress =
        normalizeCellReference(cachedCellAddress, false);
    if (!cachedCellCursor || !normalizedCachedAddress ||
        *normalizedCachedAddress != address) {
      return false;
    }
    cellSelectionActive = true;
    cellCursorReceived = true;
    cellAddressReceived = true;
    cellFormulaReceived = true;
    cellCursor = cachedCellCursor;
    cellColumn = cachedCellColumn;
    cellRow = cachedCellRow;
    cellAddress = cachedCellAddress;
    cellFormula = cachedCellFormula;
    return true;
  }

  void clearCachedCellSelection() {
    std::scoped_lock lock(callbackMutex);
    cachedCellCursor.reset();
    cachedCellAddress.clear();
    cachedCellFormula.clear();
  }

  void beginTextSelection() {
    std::scoped_lock lock(callbackMutex);
    textSelectionActive = true;
    textSelectionReceived = false;
    textSelectionTooLarge = false;
    textSelectionRectangles.clear();
  }

  void beginHyperlink() {
    std::scoped_lock lock(callbackMutex);
    hyperlinkActive = true;
    hyperlinkReceived = false;
    hyperlinkTooLarge = false;
    hyperlinkUri.clear();
  }

  void finishHyperlink(std::string& uri, bool waitForCallback) {
    std::unique_lock lock(callbackMutex);
    if (waitForCallback) {
      callbackCondition.wait_for(
          lock,
          std::chrono::milliseconds(350),
          [this] { return hyperlinkReceived; });
    }
    hyperlinkActive = false;
    uri = hyperlinkReceived && !hyperlinkTooLarge
        ? std::move(hyperlinkUri)
        : std::string{};
  }

  Error finishTextSelection(std::string& resultJson) {
    std::unique_lock lock(callbackMutex);
    const bool received = callbackCondition.wait_for(
        lock,
        std::chrono::seconds(2),
        [this] { return textSelectionReceived; });
    textSelectionActive = false;
    const bool tooLarge = textSelectionTooLarge;
    std::string rawRectangles = std::move(textSelectionRectangles);
    lock.unlock();

    if (!received) {
      return {ErrorCode::renderFailed,
              "LibreOfficeKit text selection timed out."};
    }
    if (tooLarge) {
      return {ErrorCode::renderFailed,
              "LibreOfficeKit text selection exceeded the native limit."};
    }
    const auto rectangles = parseRectangleList(rawRectangles);
    if (!rectangles) {
      return {ErrorCode::renderFailed,
              "LibreOfficeKit returned malformed text-selection geometry."};
    }

    char* usedMimeType = nullptr;
    char* rawText = getDocumentTextSelection(document, &usedMimeType);
    std::string selectedText;
    if (rawText != nullptr) {
      const auto length = strnlen(rawText, kMaximumTextSelectionBytes + 1);
      if (length > kMaximumTextSelectionBytes) {
        std::free(rawText);
        std::free(usedMimeType);
        return {ErrorCode::renderFailed,
                "Selected document text exceeded the native limit."};
      }
      selectedText.assign(rawText, length);
      removeTransferableLineEnding(selectedText);
    }
    std::free(rawText);
    std::free(usedMimeType);

    resultJson = "{\"text\":" + jsonString(selectedText) +
                 ",\"rectangles\":[";
    for (std::size_t index = 0; index < rectangles->size(); ++index) {
      if (index != 0)
        resultJson.push_back(',');
      const auto& rectangle = rectangles->at(index);
      resultJson += "[" + std::to_string(rectangle.xTwips) + "," +
                    std::to_string(rectangle.yTwips) + "," +
                    std::to_string(rectangle.widthTwips) + "," +
                    std::to_string(rectangle.heightTwips) + "]";
    }
    resultJson += "]}";
    return {};
  }

  Error finishCellSelection(
      const std::string& fallbackAddress,
      std::string& resultJson,
      bool captureHyperlink = false,
      std::chrono::milliseconds callbackTimeout = std::chrono::seconds(2)) {
    std::unique_lock lock(callbackMutex);
    const bool received = callbackCondition.wait_for(
        lock,
        callbackTimeout,
        [this] { return cellCursorReceived; });
    if (received) {
      // COKit emits cursor, address and formula as separate callbacks with no
      // documented ordering. Keep the callback gate open briefly after the
      // required cursor arrives so a later address/formula is not discarded.
      // The wait normally ends immediately once both metadata callbacks land.
      callbackCondition.wait_for(
          lock,
          std::chrono::milliseconds(150),
          [this] { return cellAddressReceived && cellFormulaReceived; });
    }
    cellSelectionActive = false;
    const auto rectangle = cellCursor;
    const int column = cellColumn;
    const int row = cellRow;
    std::string address = cellAddress.empty() ? fallbackAddress : cellAddress;
    std::string formula = cellFormula.starts_with('=') ? cellFormula : std::string{};
    std::string linkUri;
    if (captureHyperlink) {
      hyperlinkActive = false;
      if (hyperlinkReceived && !hyperlinkTooLarge) {
        linkUri = std::move(hyperlinkUri);
      }
    }
    lock.unlock();

    if (!received || !rectangle) {
      return {ErrorCode::renderFailed, "LibreOfficeKit cell selection timed out."};
    }

    char* usedMimeType = nullptr;
    char* rawText = getDocumentTextSelection(document, &usedMimeType);
    std::string displayValue;
    if (rawText != nullptr) {
      const auto length = strnlen(rawText, kMaximumCellTextBytes + 1);
      if (length > kMaximumCellTextBytes) {
        std::free(rawText);
        std::free(usedMimeType);
        return {ErrorCode::renderFailed, "Selected spreadsheet text exceeded the native limit."};
      }
      displayValue.assign(rawText, length);
      removeTransferableLineEnding(displayValue);
    }
    std::free(rawText);
    std::free(usedMimeType);

    resultJson =
        "{\"address\":" + jsonString(address) +
        ",\"displayValue\":" + jsonString(displayValue) +
        ",\"formula\":" + jsonString(formula) +
        ",\"rectangle\":[" + std::to_string(rectangle->xTwips) + "," +
        std::to_string(rectangle->yTwips) + "," +
        std::to_string(rectangle->widthTwips) + "," +
        std::to_string(rectangle->heightTwips) +
        "],\"linkUri\":" + jsonString(linkUri) +
        ",\"column\":" + std::to_string(column) +
        ",\"row\":" + std::to_string(row) + "}";
    return {};
  }
};

struct Engine::Impl {
  std::shared_ptr<OfficeState> state;
  std::size_t maxTileBytes = 0;
  std::filesystem::path temporaryDirectoryPath;
  std::uint64_t maxSourceBytes = 0U;
  std::uint32_t maxDecryptionTimeMilliseconds = 0U;
};

Document::Document(std::unique_ptr<Impl> impl) : impl_(std::move(impl)) {}
Document::~Document() = default;
Document::Document(Document&&) noexcept = default;
Document& Document::operator=(Document&&) noexcept = default;

DocumentInfo Document::info() const {
  if (!impl_) {
    return {};
  }
  std::scoped_lock lock(impl_->state->operationMutex);
  return impl_->cachedInfo;
}

Error Document::partName(int part, std::string& output) const {
  output.clear();
  if (!impl_) {
    return {ErrorCode::invalidTile, "Document part is outside the available range."};
  }
  std::scoped_lock lock(impl_->state->operationMutex);
  impl_->activateView();
  if (part < 0 || part >= impl_->cachedInfo.partCount) {
    return {ErrorCode::invalidTile, "Document part is outside the available range."};
  }
#if NFV_USE_COLLABORA_COKIT
  char* rawName = impl_->document->getPartName(part);
#else
  if (!LIBREOFFICEKIT_DOCUMENT_HAS(impl_->document, getPartName) ||
      impl_->document->pClass->getPartName == nullptr) {
    return {};
  }
  char* rawName = impl_->document->pClass->getPartName(impl_->document, part);
#endif
  if (rawName != nullptr) {
    output.assign(rawName);
    std::free(rawName);
  }
  return {};
}

Error Document::partInfo(int part, PartInfo& output) const {
  output = {};
  if (!impl_) {
    return {ErrorCode::invalidTile,
            "Document part is outside the available range."};
  }
  std::scoped_lock lock(impl_->state->operationMutex);
  impl_->activateView();
  if (part < 0 || part >= impl_->cachedInfo.partCount) {
    return {ErrorCode::invalidTile,
            "Document part is outside the available range."};
  }
  char* rawInfo = nullptr;
#if NFV_USE_COLLABORA_COKIT
  rawInfo = impl_->document->getPartInfo(part);
#else
  if (!LIBREOFFICEKIT_DOCUMENT_HAS(impl_->document, getPartInfo) ||
      impl_->document->pClass->getPartInfo == nullptr) {
    return {};
  }
  rawInfo = impl_->document->pClass->getPartInfo(impl_->document, part);
#endif
  if (rawInfo == nullptr)
    return {};
  constexpr std::size_t kMaximumPartInfoBytes = 4096;
  const auto length = strnlen(rawInfo, kMaximumPartInfoBytes + 1);
  if (length > kMaximumPartInfoBytes) {
    std::free(rawInfo);
    return {ErrorCode::invalidTile,
            "LibreOfficeKit part metadata exceeds the adapter limit."};
  }
  const auto parsed = detail::parsePartInfo(std::string_view(rawInfo, length));
  std::free(rawInfo);
  if (!parsed) {
    return {ErrorCode::invalidTile,
            "LibreOfficeKit returned malformed part metadata."};
  }
  output = *parsed;
  return {};
}

Error Document::pageRectangle(int page, PageRectangle& output) const {
  output = {};
  if (!impl_) {
    return {ErrorCode::invalidTile, "Document page is outside the available range."};
  }
  std::scoped_lock lock(impl_->state->operationMutex);
  if (page < 0 || static_cast<std::size_t>(page) >= impl_->pageRectangles.size()) {
    return {ErrorCode::invalidTile, "Document page is outside the available range."};
  }
  output = impl_->pageRectangles[static_cast<std::size_t>(page)];
  return {};
}

Error Document::search(
    const std::string& query,
    bool allTables,
    std::string& resultJson) {
  resultJson.clear();
  if (!impl_) {
    return {ErrorCode::renderFailed, "LibreOfficeKit document is closed."};
  }
  if (query.empty() || query.size() > kMaximumSearchQueryBytes ||
      query.find('\0') != std::string::npos) {
    return {ErrorCode::invalidConfiguration, "Search query is empty or exceeds the native limit."};
  }

  const std::string arguments =
      "{\"SearchItem.SearchString\":{\"type\":\"string\",\"value\":" +
      jsonString(query) +
      "},\"SearchItem.Backward\":{\"type\":\"boolean\",\"value\":\"false\"}" +
      ",\"SearchItem.Command\":{\"type\":\"unsigned short\",\"value\":\"1\"}" +
      ",\"SearchItem.AllTables\":{\"type\":\"boolean\",\"value\":\"" +
      (allTables ? "true" : "false") + "\"}}";

  std::scoped_lock operationLock(impl_->state->operationMutex);
  impl_->activateView();
  {
    std::scoped_lock callbackLock(impl_->callbackMutex);
    impl_->searchActive = true;
    impl_->searchCallbackReceived = false;
    impl_->searchResultTooLarge = false;
    impl_->searchResultJson.clear();
  }
#if NFV_USE_COLLABORA_COKIT
  impl_->document->postUnoCommand(".uno:ExecuteSearch", arguments.c_str(), false);
#else
  if (!LIBREOFFICEKIT_DOCUMENT_HAS(impl_->document, postUnoCommand) ||
      impl_->document->pClass->postUnoCommand == nullptr) {
    std::scoped_lock callbackLock(impl_->callbackMutex);
    impl_->searchActive = false;
    return {ErrorCode::engineUnavailable, "LibreOfficeKit search API is unavailable."};
  }
  impl_->document->pClass->postUnoCommand(
      impl_->document, ".uno:ExecuteSearch", arguments.c_str(), false);
#endif

  std::unique_lock callbackLock(impl_->callbackMutex);
  const bool received = impl_->callbackCondition.wait_for(
      callbackLock,
      std::chrono::seconds(2),
      [this] { return impl_->searchCallbackReceived; });
  impl_->searchActive = false;
  if (!received) {
    return {ErrorCode::renderFailed, "LibreOfficeKit search timed out."};
  }
  if (impl_->searchResultTooLarge) {
    return {ErrorCode::renderFailed, "LibreOfficeKit search results exceeded the native limit."};
  }
  resultJson = std::move(impl_->searchResultJson);
  return {};
}

Error Document::clearSearch() {
  if (!impl_) {
    return {ErrorCode::renderFailed, "LibreOfficeKit document is closed."};
  }
  std::scoped_lock operationLock(impl_->state->operationMutex);
  impl_->activateView();
#if NFV_USE_COLLABORA_COKIT
  impl_->document->resetSelection();
#else
  if (!LIBREOFFICEKIT_DOCUMENT_HAS(impl_->document, resetSelection) ||
      impl_->document->pClass->resetSelection == nullptr) {
    return {ErrorCode::engineUnavailable, "LibreOfficeKit selection API is unavailable."};
  }
  impl_->document->pClass->resetSelection(impl_->document);
#endif
  return {};
}

Error Document::selectCellReference(
    const std::string& reference,
    bool allowRange,
    std::string& resultJson) {
  resultJson.clear();
  if (!impl_) {
    return {ErrorCode::renderFailed, "LibreOfficeKit document is closed."};
  }
  const auto normalized = normalizeCellReference(reference, allowRange);
  if (!normalized) {
    return {ErrorCode::invalidConfiguration, "Spreadsheet reference must be a bounded A1 cell or range."};
  }

  std::scoped_lock operationLock(impl_->state->operationMutex);
  impl_->activateView();
  if (impl_->cachedInfo.kind != DocumentKind::spreadsheet) {
    return {ErrorCode::invalidConfiguration, "Cell selection requires a spreadsheet document."};
  }
  if (!allowRange && impl_->beginCachedCellSelection(*normalized)) {
    return impl_->finishCellSelection(*normalized, resultJson);
  }
  const auto select = [this](
                          const std::string& destination,
                          std::string& output) {
    impl_->beginCellSelection();
    const std::string arguments =
        "{\"Bookmark\":{\"type\":\"string\",\"value\":" +
        jsonString(destination) + "}}";
#if NFV_USE_COLLABORA_COKIT
    impl_->document->postUnoCommand(".uno:JumpToMark", arguments.c_str(), false);
#else
    if (!LIBREOFFICEKIT_DOCUMENT_HAS(impl_->document, postUnoCommand) ||
        impl_->document->pClass->postUnoCommand == nullptr) {
      std::scoped_lock callbackLock(impl_->callbackMutex);
      impl_->cellSelectionActive = false;
      return Error{ErrorCode::engineUnavailable,
                   "LibreOfficeKit cell-selection API is unavailable."};
    }
    impl_->document->pClass->postUnoCommand(
        impl_->document, ".uno:JumpToMark", arguments.c_str(), false);
#endif
    return impl_->finishCellSelection(destination, output);
  };
  return select(*normalized, resultJson);
}

Error Document::selectCellAt(
    int xTwips,
    int yTwips,
    std::string& resultJson) {
  resultJson.clear();
  if (!impl_) {
    return {ErrorCode::renderFailed, "LibreOfficeKit document is closed."};
  }
  if (xTwips < 0 || yTwips < 0) {
    return {ErrorCode::invalidConfiguration, "Spreadsheet selection coordinates are invalid."};
  }
  std::scoped_lock operationLock(impl_->state->operationMutex);
  impl_->activateView();
  if (impl_->cachedInfo.kind != DocumentKind::spreadsheet) {
    return {ErrorCode::invalidConfiguration, "Cell selection requires a spreadsheet document."};
  }
  impl_->beginCellSelection();
  impl_->beginHyperlink();
#if NFV_USE_COLLABORA_COKIT
  impl_->document->postMouseEvent(
      COKitMouseEventType::BUTTONDOWN, xTwips, yTwips, 1, 1, 0);
  impl_->document->postMouseEvent(
      COKitMouseEventType::BUTTONUP, xTwips, yTwips, 1, 1, 0);
#else
  if (!LIBREOFFICEKIT_DOCUMENT_HAS(impl_->document, postMouseEvent) ||
      impl_->document->pClass->postMouseEvent == nullptr) {
    std::scoped_lock callbackLock(impl_->callbackMutex);
    impl_->cellSelectionActive = false;
    impl_->hyperlinkActive = false;
    return {ErrorCode::engineUnavailable, "LibreOfficeKit pointer-selection API is unavailable."};
  }
  impl_->document->pClass->postMouseEvent(
      impl_->document, LOK_MOUSEEVENT_MOUSEBUTTONDOWN, xTwips, yTwips, 1, 1, 0);
  impl_->document->pClass->postMouseEvent(
      impl_->document, LOK_MOUSEEVENT_MOUSEBUTTONUP, xTwips, yTwips, 1, 1, 0);
#endif
  return impl_->finishCellSelection("", resultJson, true);
}

Error Document::selectTextAt(
    int xTwips,
    int yTwips,
    std::string& resultJson) {
  resultJson.clear();
  if (!impl_) {
    return {ErrorCode::renderFailed, "LibreOfficeKit document is closed."};
  }
  if (xTwips < 0 || yTwips < 0) {
    return {ErrorCode::invalidConfiguration,
            "Text-selection coordinates are invalid."};
  }
  std::scoped_lock operationLock(impl_->state->operationMutex);
  impl_->activateView();
  if (impl_->cachedInfo.kind != DocumentKind::text) {
    return {ErrorCode::invalidConfiguration,
            "Text selection requires a Writer document."};
  }
  impl_->beginTextSelection();
#if NFV_USE_COLLABORA_COKIT
  impl_->document->postMouseEvent(
      COKitMouseEventType::BUTTONDOWN, xTwips, yTwips, 2, 1, 0);
  impl_->document->postMouseEvent(
      COKitMouseEventType::BUTTONUP, xTwips, yTwips, 2, 1, 0);
#else
  if (!LIBREOFFICEKIT_DOCUMENT_HAS(impl_->document, postMouseEvent) ||
      impl_->document->pClass->postMouseEvent == nullptr) {
    std::scoped_lock callbackLock(impl_->callbackMutex);
    impl_->textSelectionActive = false;
    return {ErrorCode::engineUnavailable,
            "LibreOfficeKit pointer-selection API is unavailable."};
  }
  impl_->document->pClass->postMouseEvent(
      impl_->document, LOK_MOUSEEVENT_MOUSEBUTTONDOWN, xTwips, yTwips, 2, 1, 0);
  impl_->document->pClass->postMouseEvent(
      impl_->document, LOK_MOUSEEVENT_MOUSEBUTTONUP, xTwips, yTwips, 2, 1, 0);
#endif
  return impl_->finishTextSelection(resultJson);
}

Error Document::activateLinkAt(
    int xTwips,
    int yTwips,
    std::string& uri) {
  uri.clear();
  if (!impl_) {
    return {ErrorCode::renderFailed, "LibreOfficeKit document is closed."};
  }
  if (xTwips < 0 || yTwips < 0) {
    return {ErrorCode::invalidConfiguration,
            "Hyperlink coordinates are invalid."};
  }
  std::scoped_lock operationLock(impl_->state->operationMutex);
  impl_->activateView();
  impl_->beginHyperlink();
#if NFV_USE_COLLABORA_COKIT
  impl_->document->postMouseEvent(
      COKitMouseEventType::BUTTONDOWN, xTwips, yTwips, 1, 1, 0);
  impl_->document->postMouseEvent(
      COKitMouseEventType::BUTTONUP, xTwips, yTwips, 1, 1, 0);
#else
  if (!LIBREOFFICEKIT_DOCUMENT_HAS(impl_->document, postMouseEvent) ||
      impl_->document->pClass->postMouseEvent == nullptr) {
    std::scoped_lock callbackLock(impl_->callbackMutex);
    impl_->hyperlinkActive = false;
    return {ErrorCode::engineUnavailable,
            "LibreOfficeKit hyperlink pointer API is unavailable."};
  }
  impl_->document->pClass->postMouseEvent(
      impl_->document, LOK_MOUSEEVENT_MOUSEBUTTONDOWN,
      xTwips, yTwips, 1, 1, 0);
  impl_->document->pClass->postMouseEvent(
      impl_->document, LOK_MOUSEEVENT_MOUSEBUTTONUP,
      xTwips, yTwips, 1, 1, 0);
#endif
  impl_->finishHyperlink(uri, true);
  // Internal Impress links may change the active part without emitting an
  // external URI. Refresh only after the bounded worker-side pointer wait so
  // platform chrome can follow that engine-owned navigation.
  impl_->refreshInfo();
  return {};
}

Error Document::clearSelection() {
  if (!impl_) {
    return {ErrorCode::renderFailed, "LibreOfficeKit document is closed."};
  }
  std::scoped_lock operationLock(impl_->state->operationMutex);
  impl_->activateView();
#if NFV_USE_COLLABORA_COKIT
  impl_->document->resetSelection();
#else
  if (!LIBREOFFICEKIT_DOCUMENT_HAS(impl_->document, resetSelection) ||
      impl_->document->pClass->resetSelection == nullptr) {
    return {ErrorCode::engineUnavailable,
            "LibreOfficeKit selection API is unavailable."};
  }
  impl_->document->pClass->resetSelection(impl_->document);
#endif
  return {};
}

Error Document::setPartMode(PartMode mode) {
  if (!impl_) {
    return {ErrorCode::renderFailed, "LibreOfficeKit document is closed."};
  }
  std::scoped_lock lock(impl_->state->operationMutex);
  impl_->activateView();
  if (impl_->cachedInfo.kind != DocumentKind::presentation &&
      impl_->cachedInfo.kind != DocumentKind::drawing) {
    return {ErrorCode::invalidConfiguration,
            "Speaker notes require a presentation document."};
  }
#if NFV_USE_COLLABORA_COKIT
  impl_->document->setPartMode(
      mode == PartMode::notes ? COKitPartMode::NOTES : COKitPartMode::SLIDES);
#else
  if (!LIBREOFFICEKIT_DOCUMENT_HAS(impl_->document, setPartMode) ||
      impl_->document->pClass->setPartMode == nullptr) {
    return {ErrorCode::engineUnavailable,
            "LibreOfficeKit speaker-notes API is unavailable."};
  }
  impl_->document->pClass->setPartMode(
      impl_->document,
      mode == PartMode::notes ? LOK_PARTMODE_NOTES : LOK_PARTMODE_SLIDES);
#endif
  impl_->refreshInfo();
  return {};
}

Error Document::setPart(int part) {
  if (!impl_) {
    return {ErrorCode::invalidTile, "Document part is outside the available range."};
  }
  std::scoped_lock lock(impl_->state->operationMutex);
  impl_->activateView();
  if (part < 0 || part >= impl_->cachedInfo.partCount) {
    return {ErrorCode::invalidTile, "Document part is outside the available range."};
  }
#if NFV_USE_COLLABORA_COKIT
  const int partNumber = impl_->partNumberForIndex(part);
  if (partNumber < 0) {
    return {ErrorCode::invalidTile, "Document part identifier is unavailable."};
  }
  if (impl_->cachedInfo.kind == DocumentKind::spreadsheet) {
    impl_->clearCachedCellSelection();
  }
  impl_->document->setPart(partNumber);
#else
  if (impl_->cachedInfo.kind == DocumentKind::spreadsheet) {
    impl_->clearCachedCellSelection();
  }
  impl_->document->pClass->setPart(impl_->document, part);
#endif
  impl_->refreshInfo();
  return {};
}

Error Document::renderTile(const TileRequest& request, Tile& output) {
  const auto byteCount = request.pixelByteCount();
  if (!impl_ || !byteCount) {
    return {ErrorCode::invalidTile, "Tile dimensions or coordinates are invalid."};
  }
  if (*byteCount > impl_->maxTileBytes) {
    return {ErrorCode::tileLimitExceeded, "Tile exceeds the configured native memory limit."};
  }
  std::vector<std::uint8_t> pixels(*byteCount);
  std::scoped_lock lock(impl_->state->operationMutex);
  impl_->activateView();
  if (request.part >= impl_->cachedInfo.partCount) {
    return {ErrorCode::invalidTile, "Tile part is outside the available range."};
  }
  if (impl_->cachedInfo.currentPart != request.part) {
    if (impl_->cachedInfo.kind == DocumentKind::spreadsheet) {
      impl_->clearCachedCellSelection();
    }
#if NFV_USE_COLLABORA_COKIT
    const int partNumber = impl_->partNumberForIndex(request.part);
    if (partNumber < 0) {
      return {ErrorCode::invalidTile, "Document part identifier is unavailable."};
    }
    impl_->document->setPart(partNumber);
#else
    impl_->document->pClass->setPart(impl_->document, request.part);
#endif
    impl_->refreshInfo();
  }
#if NFV_USE_COLLABORA_COKIT
  impl_->document->paintTile(
      pixels.data(),
      request.pixelWidth,
      request.pixelHeight,
      request.xTwips,
      request.yTwips,
      request.widthTwips,
      request.heightTwips);
#else
  impl_->document->pClass->paintTile(
      impl_->document,
      pixels.data(),
      request.pixelWidth,
      request.pixelHeight,
      request.xTwips,
      request.yTwips,
      request.widthTwips,
      request.heightTwips);
#endif

  output = Tile{
      request.pixelWidth,
      request.pixelHeight,
      impl_->cachedInfo.pixelFormat,
      std::move(pixels),
  };
  return {};
}

Engine::Engine(std::unique_ptr<Impl> impl) : impl_(std::move(impl)) {}
Engine::~Engine() = default;
Engine::Engine(Engine&&) noexcept = default;
Engine& Engine::operator=(Engine&&) noexcept = default;

std::unique_ptr<Engine> Engine::create(EngineConfig config, Error& error) {
  error = {};
  if ((config.installPath.empty() && config.existingOffice == nullptr) ||
      config.maxTileBytes < kBytesPerPixel ||
      config.temporaryDirectoryPath.empty() || config.maxSourceBytes == 0U ||
      config.maxDecryptionTimeMilliseconds == 0U) {
    error = {ErrorCode::invalidConfiguration, "LibreOfficeKit paths and tile limit are invalid."};
    return nullptr;
  }
  std::error_code temporaryDirectoryError;
  if (!std::filesystem::is_directory(
          config.temporaryDirectoryPath, temporaryDirectoryError) ||
      temporaryDirectoryError) {
    error = {
        ErrorCode::invalidConfiguration,
        "LibreOfficeKit temporary directory is unavailable."};
    return nullptr;
  }

  auto state = std::make_shared<OfficeState>();
  if (config.existingOffice != nullptr) {
    state->office = static_cast<NativeOffice*>(config.existingOffice);
    state->ownsOffice = config.ownsExistingOffice;
  } else {
#if defined(__ANDROID__)
    error = {
        ErrorCode::invalidConfiguration,
        "Android requires the official AssetManager-aware LibreOfficeKit bootstrap."};
    return nullptr;
#else
    try {
      state->office = initializeOffice(
          config.installPath.c_str(),
          config.userProfileUrl.empty() ? nullptr : config.userProfileUrl.c_str());
    } catch (...) {
      error = {
          ErrorCode::engineUnavailable,
          "LibreOfficeKit initialization raised an internal exception."};
      return nullptr;
    }
    state->ownsOffice = true;
#endif
  }
  if (state->office == nullptr) {
    error = {ErrorCode::engineUnavailable, "LibreOfficeKit initialization failed."};
    return nullptr;
  }

#if !NFV_USE_COLLABORA_COKIT
  if (!LIBREOFFICEKIT_HAS(state->office, registerCallback) ||
      !LIBREOFFICEKIT_HAS(state->office, setOptionalFeatures) ||
      !LIBREOFFICEKIT_HAS(state->office, setDocumentPassword) ||
      !LIBREOFFICEKIT_HAS(state->office, documentLoadWithOptions) ||
      state->office->pClass->documentLoadWithOptions == nullptr) {
    error = {ErrorCode::engineUnavailable, "LibreOfficeKit lacks required secure-load APIs."};
    return nullptr;
  }
#endif

  registerOfficeCallback(state->office, &OfficeState::callback, state.get());
  enableRequiredFeatures(state->office);

  auto impl = std::make_unique<Impl>();
  impl->state = std::move(state);
  impl->maxTileBytes = config.maxTileBytes;
  impl->temporaryDirectoryPath = std::move(config.temporaryDirectoryPath);
  impl->maxSourceBytes = config.maxSourceBytes;
  impl->maxDecryptionTimeMilliseconds =
      config.maxDecryptionTimeMilliseconds;
  return std::unique_ptr<Engine>(new Engine(std::move(impl)));
}

OpenResult Engine::open(OpenRequest request) {
  if (!impl_ || !isLocalFileUrl(request.fileUrl)) {
    erasePassword(request.password);
    return {nullptr, {ErrorCode::invalidSource, "LibreOfficeKit accepts only local file URLs."}};
  }
  if (request.maxWorksheetCount == 0 || request.maxRowCount == 0 ||
      request.maxColumnCount == 0) {
    erasePassword(request.password);
    return {
        nullptr,
        {ErrorCode::invalidConfiguration,
         "Decrypted worksheet limits must be positive."}};
  }

  auto& state = *impl_->state;
  std::scoped_lock operationLock(state.operationMutex);
  const auto sourcePath = localPathFromFileUrl(request.fileUrl);
  if (!sourcePath) {
    erasePassword(request.password);
    return {
        nullptr,
        {ErrorCode::invalidSource, "The local document URL is malformed."}};
  }
  const auto passwordView = request.password
      ? std::optional<std::span<const char>>{
            std::span<const char>(request.password->data(),
                                  request.password->size())}
      : std::nullopt;
  auto legacyPpt = detail::decryptLegacyPptForRendering(
      *sourcePath, passwordView, impl_->temporaryDirectoryPath,
      {impl_->maxSourceBytes, impl_->maxDecryptionTimeMilliseconds});
  OwnedTemporarySource temporarySource;
  std::string loadUrl = request.fileUrl;
  switch (legacyPpt.code) {
    case detail::LegacyPptDecryptCode::notLegacyPpt:
    case detail::LegacyPptDecryptCode::notEncrypted:
      break;
    case detail::LegacyPptDecryptCode::decrypted:
      loadUrl = localFileUrl(legacyPpt.temporaryPath);
      temporarySource.reset(std::move(legacyPpt.temporaryPath));
      erasePassword(request.password);
      break;
    case detail::LegacyPptDecryptCode::passwordRequired:
      erasePassword(request.password);
      return {
          nullptr,
          {ErrorCode::passwordRequired,
           detail::legacyPptDecryptMessage(legacyPpt.code)}};
    case detail::LegacyPptDecryptCode::passwordRejected:
      erasePassword(request.password);
      return {
          nullptr,
          {ErrorCode::passwordRejected,
           detail::legacyPptDecryptMessage(legacyPpt.code)}};
    case detail::LegacyPptDecryptCode::unsupportedEncryption:
      erasePassword(request.password);
      return {
          nullptr,
          {ErrorCode::unsupportedEncryption,
           detail::legacyPptDecryptMessage(legacyPpt.code)}};
    case detail::LegacyPptDecryptCode::unsupportedDocumentSecurity:
      erasePassword(request.password);
      return {
          nullptr,
          {ErrorCode::unsupportedEncryptedDocument,
           "The document uses unsupported document encryption or rights management."}};
    case detail::LegacyPptDecryptCode::sourceLimitExceeded:
      erasePassword(request.password);
      return {
          nullptr,
          {ErrorCode::securityLimitExceeded,
           detail::legacyPptDecryptMessage(legacyPpt.code)}};
    case detail::LegacyPptDecryptCode::processingTimeout:
      erasePassword(request.password);
      return {
          nullptr,
          {ErrorCode::processingTimeout,
           detail::legacyPptDecryptMessage(legacyPpt.code)}};
    case detail::LegacyPptDecryptCode::corruptedContainer:
    case detail::LegacyPptDecryptCode::ioFailure:
      erasePassword(request.password);
      return {
          nullptr,
          {ErrorCode::loadFailed,
           detail::legacyPptDecryptMessage(legacyPpt.code)}};
  }
  PasswordAttempt attempt{
      .password = std::move(request.password),
      .documentUrl = loadUrl,
  };
  {
    std::scoped_lock callbackLock(state.callbackMutex);
    state.activePasswordAttempt = &attempt;
  }

  NativeDocument* rawDocument = loadDocument(
      state.office, loadUrl.c_str(), kInertLoadOptions);

  {
    std::scoped_lock callbackLock(state.callbackMutex);
    state.activePasswordAttempt = nullptr;
    erasePassword(attempt.password);
  }

  if (rawDocument == nullptr) {
    if (attempt.outcome == ErrorCode::passwordRequired) {
      return {nullptr, {ErrorCode::passwordRequired, "Document password is required."}};
    }
    // Some legacy filters request and consume a password once, then report only
    // a null load result when it is incorrect. Once a supplied password reached
    // the filter, that failure is a rejection rather than a generic load error.
    if (attempt.outcome == ErrorCode::passwordRejected || attempt.submitted) {
      return {nullptr, {ErrorCode::passwordRejected, "Document password was rejected."}};
    }
    return {nullptr, {ErrorCode::loadFailed, state.lastError()}};
  }

#if !NFV_USE_COLLABORA_COKIT
  if (!LIBREOFFICEKIT_DOCUMENT_HAS(rawDocument, initializeForRendering) ||
      !LIBREOFFICEKIT_DOCUMENT_HAS(rawDocument, paintTile) ||
      !LIBREOFFICEKIT_DOCUMENT_HAS(rawDocument, getDocumentSize) ||
      !LIBREOFFICEKIT_DOCUMENT_HAS(rawDocument, getParts) ||
      !LIBREOFFICEKIT_DOCUMENT_HAS(rawDocument, setPart) ||
      !LIBREOFFICEKIT_DOCUMENT_HAS(rawDocument, getView) ||
      !LIBREOFFICEKIT_DOCUMENT_HAS(rawDocument, setView)) {
    destroyDocument(rawDocument);
    return {nullptr, {ErrorCode::engineUnavailable, "LibreOfficeKit lacks required tiled-rendering APIs."}};
  }
#endif

  int viewId = -1;
#if NFV_USE_COLLABORA_COKIT
  rawDocument->initializeForRendering(nullptr);
  viewId = rawDocument->getView();
#else
  rawDocument->pClass->initializeForRendering(rawDocument, nullptr);
  viewId = rawDocument->pClass->getView(rawDocument);
#endif
  if (viewId < 0) {
    destroyDocument(rawDocument);
    return {nullptr,
            {ErrorCode::engineUnavailable,
             "LibreOfficeKit did not create an isolated document view."}};
  }
#if NFV_USE_COLLABORA_COKIT
  rawDocument->setViewReadOnly(viewId, true);
#else
  if (LIBREOFFICEKIT_DOCUMENT_HAS(rawDocument, setViewReadOnly)) {
    rawDocument->pClass->setViewReadOnly(rawDocument, viewId, true);
  }
#endif

  auto documentImpl = std::make_unique<Document::Impl>();
  documentImpl->state = impl_->state;
  documentImpl->document = rawDocument;
  documentImpl->viewId = viewId;
  documentImpl->maxTileBytes = impl_->maxTileBytes;
  if (!temporarySource.empty()) {
    documentImpl->temporarySourcePath = temporarySource.release();
  }
  documentImpl->refreshInfo();
#if NFV_USE_COLLABORA_COKIT
  const auto rejectLoadedDocument = [&](Error error) -> OpenResult {
    destroyDocument(rawDocument);
    documentImpl->document = nullptr;
    return {nullptr, std::move(error)};
  };
  if (documentImpl->cachedInfo.kind == DocumentKind::spreadsheet) {
    if (static_cast<std::uint64_t>(documentImpl->cachedInfo.partCount) >
        request.maxWorksheetCount) {
      return rejectLoadedDocument(
          {ErrorCode::decryptedCellLimitExceeded,
           "The decrypted workbook exceeds maxWorksheetCount."});
    }
    for (int part = 0; part < documentImpl->cachedInfo.partCount; ++part) {
      long lastColumn = -1;
      long lastRow = -1;
      rawDocument->getDataArea(part, &lastColumn, &lastRow);
      const auto violation = validateSpreadsheetDataArea(
          {lastColumn, lastRow}, request.maxRowCount, request.maxColumnCount);
      if (violation) {
        return rejectLoadedDocument(violation);
      }
    }
  }
  rawDocument->registerCallback(&Document::Impl::callback, documentImpl.get());
#else
  if (LIBREOFFICEKIT_DOCUMENT_HAS(rawDocument, registerCallback) &&
      rawDocument->pClass->registerCallback != nullptr) {
    rawDocument->pClass->registerCallback(
        rawDocument, &Document::Impl::callback, documentImpl.get());
  }
#endif
  return {std::unique_ptr<Document>(new Document(std::move(documentImpl))), {}};
}

void Engine::trimMemory() noexcept {
  if (!impl_) {
    return;
  }
  std::scoped_lock lock(impl_->state->operationMutex);
  trimOfficeMemory(impl_->state->office);
}

bool isCompiledWithLibreOfficeKit() noexcept {
  return true;
}

#else

struct Document::Impl {};
struct Engine::Impl {};

Document::Document(std::unique_ptr<Impl> impl) : impl_(std::move(impl)) {}
Document::~Document() = default;
Document::Document(Document&&) noexcept = default;
Document& Document::operator=(Document&&) noexcept = default;

DocumentInfo Document::info() const {
  return {};
}

Error Document::partName(int, std::string& output) const {
  output.clear();
  return {ErrorCode::engineUnavailable, "LibreOfficeKit is not compiled into this artifact."};
}

Error Document::partInfo(int, PartInfo& output) const {
  output = {};
  return {ErrorCode::engineUnavailable, "LibreOfficeKit is not compiled into this artifact."};
}

Error Document::pageRectangle(int, PageRectangle& output) const {
  output = {};
  return {ErrorCode::engineUnavailable, "LibreOfficeKit is not compiled into this artifact."};
}

Error Document::search(const std::string&, bool, std::string& resultJson) {
  resultJson.clear();
  return {ErrorCode::engineUnavailable, "LibreOfficeKit is not compiled into this artifact."};
}

Error Document::clearSearch() {
  return {ErrorCode::engineUnavailable, "LibreOfficeKit is not compiled into this artifact."};
}

Error Document::selectCellReference(
    const std::string&,
    bool,
    std::string& resultJson) {
  resultJson.clear();
  return {ErrorCode::engineUnavailable, "LibreOfficeKit is not compiled into this artifact."};
}

Error Document::selectCellAt(int, int, std::string& resultJson) {
  resultJson.clear();
  return {ErrorCode::engineUnavailable, "LibreOfficeKit is not compiled into this artifact."};
}

Error Document::selectTextAt(int, int, std::string& resultJson) {
  resultJson.clear();
  return {ErrorCode::engineUnavailable,
          "LibreOfficeKit is not compiled into this artifact."};
}

Error Document::activateLinkAt(int, int, std::string& uri) {
  uri.clear();
  return {ErrorCode::engineUnavailable,
          "LibreOfficeKit is not compiled into this artifact."};
}

Error Document::clearSelection() {
  return {ErrorCode::engineUnavailable,
          "LibreOfficeKit is not compiled into this artifact."};
}

Error Document::setPartMode(PartMode) {
  return {ErrorCode::engineUnavailable,
          "LibreOfficeKit is not compiled into this artifact."};
}

Error Document::setPart(int) {
  return {ErrorCode::engineUnavailable, "LibreOfficeKit is not compiled into this artifact."};
}

Error Document::renderTile(const TileRequest&, Tile&) {
  return {ErrorCode::engineUnavailable, "LibreOfficeKit is not compiled into this artifact."};
}

Engine::Engine(std::unique_ptr<Impl> impl) : impl_(std::move(impl)) {}
Engine::~Engine() = default;
Engine::Engine(Engine&&) noexcept = default;
Engine& Engine::operator=(Engine&&) noexcept = default;

std::unique_ptr<Engine> Engine::create(EngineConfig, Error& error) {
  error = {ErrorCode::engineUnavailable, "LibreOfficeKit is not compiled into this artifact."};
  return nullptr;
}

OpenResult Engine::open(OpenRequest request) {
  erasePassword(request.password);
  return {nullptr, {ErrorCode::engineUnavailable, "LibreOfficeKit is not compiled into this artifact."}};
}

void Engine::trimMemory() noexcept {}

bool isCompiledWithLibreOfficeKit() noexcept {
  return false;
}

#endif

}  // namespace margelo::nitro::fileviewer::libreoffice
