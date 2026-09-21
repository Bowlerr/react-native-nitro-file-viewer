#pragma once

#include "NitroLibreOfficeKitBridge.hpp"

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
[[nodiscard]] std::optional<std::string>
normalizeCellReference(std::string_view value, bool allowRange);
[[nodiscard]] std::optional<std::tuple<PageRectangle, int, int>>
parseCellCursor(std::string_view value);
void removeTransferableLineEnding(std::string &value);
[[nodiscard]] std::string jsonString(const std::string &value);

} // namespace margelo::nitro::fileviewer::libreoffice::detail
