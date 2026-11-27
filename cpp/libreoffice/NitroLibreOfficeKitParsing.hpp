#pragma once

#include "NitroLibreOfficeKitBridge.hpp"

#include <chrono>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <tuple>
#include <vector>

namespace margelo::nitro::fileviewer::libreoffice::detail {

enum class OfficePreflightCode {
  success,
  notZipContainer,
  corruptedContainer,
  decompressedSizeLimit,
  xmlDepthLimit,
  relationshipLimit,
  relationshipGraphLimit,
  relationshipCycle,
  sharedStringLimit,
  styleLimit,
  formulaLimit,
  formulaGraphLimit,
  formulaCycle,
  formulaDepthLimit,
  worksheetDimensionLimit,
  populatedCellLimit,
  embeddedObjectLimit,
  imagePixelLimit,
  externalEntity,
  processingTimeout,
};

struct OfficePreflightLimits {
  std::uint64_t maxDecompressedSizeBytes;
  std::uint32_t maxXmlDepth;
  std::uint32_t maxRelationshipCount;
  std::uint32_t maxSharedStringCount;
  std::uint32_t maxStyleCount;
  std::uint32_t maxFormulaCount;
  std::uint32_t maxFormulaDepth;
  std::uint32_t maxRowCount;
  std::uint32_t maxColumnCount;
  std::uint64_t maxPopulatedCellCount;
  std::uint32_t maxEmbeddedObjectCount;
  std::uint64_t maxDecodedImagePixels;
  std::uint32_t maxProcessingTimeMilliseconds;
};

struct OfficePreflightResult {
  OfficePreflightCode code{OfficePreflightCode::success};
  std::uint64_t decompressedBytes{0};
  std::uint32_t relationshipCount{0};
  std::uint32_t sharedStringCount{0};
  std::uint32_t styleCount{0};
  std::uint32_t formulaCount{0};
  std::uint64_t populatedCellCount{0};
  std::uint32_t embeddedObjectCount{0};
  std::uint32_t activeContentCount{0};
  std::uint32_t externalRelationshipCount{0};

  [[nodiscard]] bool allowed() const {
    return code == OfficePreflightCode::success ||
           code == OfficePreflightCode::notZipContainer;
  }
};

/**
 * Streams an unencrypted ZIP-based OOXML/ODF container without extracting it.
 * Legacy binary documents and encrypted OOXML compound-file wrappers return
 * `notZipContainer` and remain subject to the isolated renderer's checks.
 */
[[nodiscard]] OfficePreflightResult preflightOfficeContainer(
    const std::filesystem::path &path, const OfficePreflightLimits &limits);

/**
 * Non-owning, synchronous access to an immutable container (for example, an
 * authenticated engine stream). readAt fills the entire span and returns its
 * size; short/invalid reads and exceptions fail closed. The parser validates
 * each requested range before calling it and does not retain the callback.
 * The callback must bound its own work: parser deadlines cannot preempt it.
 * Decryption/output allocation must be bounded before exposing this source.
 */
struct OfficeContainerSource {
  void *context{nullptr};
  std::uint64_t size{0};
  std::size_t (*readAt)(void *, std::uint64_t, std::span<std::uint8_t>){nullptr};
};

[[nodiscard]] OfficePreflightResult preflightOfficeContainer(
    const OfficeContainerSource &source, const OfficePreflightLimits &limits);

/** Fixed, content-free text safe to expose through public native errors. */
[[nodiscard]] const char *officePreflightMessage(OfficePreflightCode code);

[[nodiscard]] std::string_view trimAscii(std::string_view value);
[[nodiscard]] bool parseInteger(std::string_view value, std::int64_t &output);
[[nodiscard]] std::optional<PageRectangle>
parsePageRectangle(std::string_view value);
[[nodiscard]] std::optional<std::vector<PageRectangle>>
parseRectangleList(std::string_view value);
[[nodiscard]] std::optional<PartInfo> parsePartInfo(std::string_view value);
/** Worksheet callers require explicit metadata; legacy non-sheet fallback is unchanged. */
[[nodiscard]] std::optional<PartInfo> parsePartInfo(std::string_view value,
                                                bool requireVisibility);
/**
 * Returns the contents of the root object's "searchResultSelection" array,
 * without its brackets, so per-sheet search results can be merged. Returns
 * nullopt when the payload is not an object with that array.
 */
[[nodiscard]] std::optional<std::string>
searchResultSelectionBody(std::string_view json);

struct PresentationQueryBinding {
  bool notes;
  std::string request;
  int view;
  int currentPart;
  int mode;
  int part;
  int partCount;
  std::uint64_t standardSlideId;
  std::int64_t widthTwips;
  std::int64_t heightTwips;
  int xTwips;
  int yTwips;
};

inline constexpr std::size_t maximumPresentationQueryBytes = 102400;
[[nodiscard]] std::optional<PresentationQueryResult> parsePresentationQuery(
    std::string_view value, const PresentationQueryBinding& binding);
/**
 * The engine's per-query hit-test budget (wall-clock time, measured inside
 * the engine command after it takes SolarMutex).
 */
inline constexpr std::chrono::milliseconds presentationQueryBudget{50};
/**
 * Runs a slide point query and repeats it exactly once when the engine
 * answered unknown and the first attempt took at least the engine's budget.
 *
 * The engine reports a spent budget as unknown, usually as work-limit but
 * also under other reasons (for example while bounding a custom shape), and
 * a descheduled query on a busy host can spend it. The engine starts its clock
 * inside this call, so a first attempt shorter than the budget cannot have run
 * out of time; its unknown comes from a fixed limit and is not repeated.
 * A slow unknown that is fixed after all repeats once at bounded cost.
 * Errors, determinate replies and bridge guard exits (no engine reason) are
 * returned from the first call.
 */
template <typename Clock = std::chrono::steady_clock, typename Query>
[[nodiscard]] Error queryPresentationPointWithRetry(Query&& query, PresentationQueryResult& output) {
  const auto started = Clock::now();
  Error error = query(output);
  if (!error && output.status == PresentationStatus::unknown && !output.reason.empty()
      && Clock::now() - started >= presentationQueryBudget)
    error = query(output);
  return error;
}
[[nodiscard]] std::optional<std::string>
normalizeCellReference(std::string_view value, bool allowRange);
[[nodiscard]] std::optional<std::tuple<PageRectangle, int, int>>
parseCellCursor(std::string_view value);
void removeTransferableLineEnding(std::string &value);
[[nodiscard]] std::string jsonString(const std::string &value);

} // namespace margelo::nitro::fileviewer::libreoffice::detail
