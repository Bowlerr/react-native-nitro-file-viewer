#pragma once

#include <cstddef>
#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <vector>

namespace margelo::nitro::fileviewer::libreoffice {

enum class ErrorCode {
  none,
  engineUnavailable,
  invalidConfiguration,
  invalidSource,
  passwordRequired,
  passwordRejected,
  unsupportedEncryption,
  loadFailed,
  securityLimitExceeded,
  processingTimeout,
  decryptedCellLimitExceeded,
  invalidTile,
  tileLimitExceeded,
  renderFailed,
  unsupportedEncryptedDocument,
};

struct Error {
  ErrorCode code = ErrorCode::none;
  std::string message;

  [[nodiscard]] explicit operator bool() const noexcept {
    return code != ErrorCode::none;
  }
};

enum class DocumentKind {
  text,
  spreadsheet,
  presentation,
  drawing,
  other,
};

enum class PixelFormat {
  rgba8888,
  bgra8888,
};

enum class PartMode {
  slides,
  notes,
};

struct EngineConfig {
  std::string installPath;
  std::string userProfileUrl;
  std::size_t maxTileBytes = 128U * 1024U * 1024U;
  /**
   * Mobile bootstrap code may initialize LibreOfficeKit before this bridge.
   * When non-null, the bridge uses this LibreOfficeKit* instead of lok_init_2.
   */
  void* existingOffice = nullptr;
  bool ownsExistingOffice = false;
  /** Private app-owned directory for ephemeral decrypted renderer inputs. */
  std::string temporaryDirectoryPath;
  std::uint64_t maxSourceBytes = 250U * 1024U * 1024U;
  std::uint32_t maxDecryptionTimeMilliseconds = 120'000U;
#if defined(__ANDROID__)
  /** Exact DSO path retained by the Java bootstrap; never an office pointer. */
  std::string initializedRuntimeLibraryPath;
#endif
};

/**
 * The password buffer is mutable so the bridge can erase its copy immediately
 * after LibreOfficeKit consumes it. Callers must not retain another mutable
 * copy longer than necessary.
 */
struct OpenRequest {
  std::string fileUrl;
  std::optional<std::vector<char>> password;
  std::uint32_t maxWorksheetCount = UINT32_MAX;
  std::uint32_t maxRowCount = UINT32_MAX;
  std::uint32_t maxColumnCount = UINT32_MAX;
  std::uint64_t maxPopulatedCells = UINT64_MAX;
  std::uint64_t maxDecompressedSizeBytes = UINT64_MAX;
  std::uint32_t maxRelationshipCount = UINT32_MAX;
  std::uint32_t maxProcessingTimeMilliseconds = UINT32_MAX;
};

struct SpreadsheetDataArea {
  std::int64_t lastColumnIndex = -1;
  std::int64_t lastRowIndex = -1;
};

/**
 * Validates the decrypted Calc data-area coordinates reported by COKit. The
 * coordinates are zero-based last-used indices, so an index equal to a
 * configured count is already outside the permitted range.
 */
[[nodiscard]] Error validateSpreadsheetDataArea(
    const SpreadsheetDataArea& area,
    std::uint32_t maxRowCount,
    std::uint32_t maxColumnCount);

struct DocumentInfo {
  DocumentKind kind = DocumentKind::other;
  int partCount = 0;
  int pageCount = 0;
  int currentPart = 0;
  std::int64_t widthTwips = 0;
  std::int64_t heightTwips = 0;
  PixelFormat pixelFormat = PixelFormat::bgra8888;
};

/** Bounded, renderer-owned metadata for a Calc sheet or Impress slide. */
struct PartInfo {
  bool visible = true;
  bool selected = false;
  bool rightToLeft = false;
  int masterPageCount = 0;
  int mode = 0;
};

struct PageRectangle {
  std::int64_t xTwips = 0;
  std::int64_t yTwips = 0;
  std::int64_t widthTwips = 0;
  std::int64_t heightTwips = 0;
};

/** Private, decoded read-only Impress query; unknown never permits fallback. */
enum class PresentationStatus { unknown = 0, inert = 1, link = 2, blocked = 3, authored = 4, empty = 5 };

struct PresentationQueryResult {
  PresentationStatus status = PresentationStatus::unknown;
  int targetPart = -1;
  int nextPart = -1;
  std::string uri;
  std::string text;
  /** The engine's validated reason word; empty when no reply was parsed. */
  std::string reason;
};

struct TileRequest {
  int part = 0;
  int pixelWidth = 0;
  int pixelHeight = 0;
  int xTwips = 0;
  int yTwips = 0;
  int widthTwips = 0;
  int heightTwips = 0;

  [[nodiscard]] std::optional<std::size_t> pixelByteCount() const noexcept;
};

struct Tile {
  int width = 0;
  int height = 0;
  PixelFormat pixelFormat = PixelFormat::bgra8888;
  std::vector<std::uint8_t> pixels;
};

class Document final {
 public:
  ~Document();

  Document(const Document&) = delete;
  Document& operator=(const Document&) = delete;
  Document(Document&&) noexcept;
  Document& operator=(Document&&) noexcept;

  [[nodiscard]] DocumentInfo info() const;
  [[nodiscard]] Error partName(int part, std::string& output) const;
  [[nodiscard]] Error partInfo(int part, PartInfo& output) const;
  [[nodiscard]] Error partInfo(int part, PartInfo& output,
                               bool requireWorksheetVisibility) const;
  [[nodiscard]] Error pageRectangle(int page, PageRectangle& output) const;
  [[nodiscard]] Error search(
      const std::string& query,
      bool allTables,
      std::string& resultJson);
  [[nodiscard]] Error clearSearch();
  /**
   * Selects a Calc cell/range without enabling editing. The result is a
   * bounded JSON snapshot containing the address, displayed text, formula,
   * and active-cell rectangle in twips.
   */
  [[nodiscard]] Error selectCellReference(
      const std::string& reference,
      bool allowRange,
      std::string& resultJson);
  [[nodiscard]] Error selectCellAt(
      int xTwips,
      int yTwips,
      std::string& resultJson);
  /** Selects the Writer word at a bounded twips coordinate for host-gated copy. */
  [[nodiscard]] Error selectTextAt(
      int xTwips,
      int yTwips,
      std::string& resultJson);
  /**
   * Posts one read-only pointer activation and returns only a bounded URI
   * emitted by LibreOfficeKit's hyperlink callback. An empty URI means the
   * coordinate did not activate an external link.
   */
  [[nodiscard]] Error activateLinkAt(
      int xTwips,
      int yTwips,
      std::string& uri);
  [[nodiscard]] Error presentationPoint(
      int part, bool notesMode, int xTwips, int yTwips,
      PresentationQueryResult& output);
  [[nodiscard]] Error presentationNotes(
      int part, int expectedCurrentPart, bool notesMode,
      PresentationQueryResult& output);
  [[nodiscard]] Error clearSelection();
  /** Switches an Impress document between slide and speaker-notes pages. */
  [[nodiscard]] Error setPartMode(PartMode mode);
  [[nodiscard]] Error setPart(int part);
  [[nodiscard]] Error renderTile(const TileRequest& request, Tile& output);

 private:
  struct Impl;
  explicit Document(std::unique_ptr<Impl> impl);

  std::unique_ptr<Impl> impl_;
  friend class Engine;
};

struct OpenResult {
  std::unique_ptr<Document> document;
  Error error;

  [[nodiscard]] bool ready() const noexcept {
    return document != nullptr && !error;
  }
};

/**
 * Thin, view-only LibreOfficeKit owner. Every operation is serialized inside
 * the bridge because a LibreOfficeKit process is not a general concurrent
 * document service. Platform adapters must still invoke these methods away
 * from the JavaScript and UI threads.
 */
class Engine final {
 public:
  static std::unique_ptr<Engine> create(EngineConfig config, Error& error);

  ~Engine();

  Engine(const Engine&) = delete;
  Engine& operator=(const Engine&) = delete;
  Engine(Engine&&) noexcept;
  Engine& operator=(Engine&&) noexcept;

  [[nodiscard]] OpenResult open(OpenRequest request);

  /** Requests aggressive release of engine-owned caches after memory pressure. */
  void trimMemory() noexcept;

 private:
  struct Impl;
  explicit Engine(std::unique_ptr<Impl> impl);

  std::unique_ptr<Impl> impl_;
};

[[nodiscard]] bool isCompiledWithLibreOfficeKit() noexcept;

}  // namespace margelo::nitro::fileviewer::libreoffice
