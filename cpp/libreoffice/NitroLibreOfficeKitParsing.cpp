#include "NitroLibreOfficeKitParsing.hpp"

#include <algorithm>
#include <array>
#include <charconv>
#include <chrono>
#include <cctype>
#include <fstream>
#include <functional>
#include <limits>
#include <span>
#include <system_error>
#include <unordered_map>
#include <utility>
#include <variant>

#include <zlib.h>

namespace margelo::nitro::fileviewer::libreoffice::detail {

namespace {

using Clock = std::chrono::steady_clock;

constexpr std::uint32_t kLocalHeaderSignature = 0x04034b50U;
constexpr std::uint32_t kCentralHeaderSignature = 0x02014b50U;
constexpr std::uint32_t kEndOfCentralDirectorySignature = 0x06054b50U;
constexpr std::size_t kMaximumImageHeaderBytes = 256U * 1024U;
constexpr std::size_t kMaximumXmlTagBytes = 64U * 1024U;
constexpr std::size_t kMaximumRelationshipPathBytes = 8U * 1024U;
constexpr std::size_t kMaximumRelationshipGraphBytes = 16U * 1024U * 1024U;
constexpr std::size_t kMaximumFormulaGraphBytes = 64U * 1024U * 1024U;
constexpr std::size_t kMaximumFormulaReferencesPerFormula = 4096U;
constexpr std::size_t kMaximumFormulaGraphWorkItems = 8U * 1024U * 1024U;

struct ZipEntry {
  std::string name;
  std::uint16_t flags{0};
  std::uint16_t method{0};
  std::uint32_t crc{0};
  std::uint64_t compressedSize{0};
  std::uint64_t uncompressedSize{0};
  std::uint64_t localHeaderOffset{0};
};

struct ZipDirectory {
  std::uint64_t offset{0};
  std::uint64_t size{0};
  std::vector<ZipEntry> entries;
};

struct OfficeSourceReader {
  OfficeContainerSource source;
  const OfficePreflightLimits &limits;
  Clock::time_point started;
  bool failed{false};
};

bool timedOut(const Clock::time_point &started,
              const OfficePreflightLimits &limits) {
  return std::chrono::duration_cast<std::chrono::milliseconds>(Clock::now() -
                                                               started)
             .count() > limits.maxProcessingTimeMilliseconds;
}

bool validPreflightLimits(const OfficePreflightLimits &limits) {
  return limits.maxDecompressedSizeBytes != 0 && limits.maxXmlDepth != 0 &&
         limits.maxProcessingTimeMilliseconds != 0;
}

bool checkedAdd(std::uint64_t left, std::uint64_t right,
                std::uint64_t &output) {
  if (right > std::numeric_limits<std::uint64_t>::max() - left)
    return false;
  output = left + right;
  return true;
}

std::uint16_t little16(std::span<const std::uint8_t> bytes,
                       std::size_t offset) {
  return static_cast<std::uint16_t>(bytes[offset]) |
         static_cast<std::uint16_t>(bytes[offset + 1]) << 8U;
}

std::uint32_t little32(std::span<const std::uint8_t> bytes,
                       std::size_t offset) {
  return static_cast<std::uint32_t>(bytes[offset]) |
         static_cast<std::uint32_t>(bytes[offset + 1]) << 8U |
         static_cast<std::uint32_t>(bytes[offset + 2]) << 16U |
         static_cast<std::uint32_t>(bytes[offset + 3]) << 24U;
}

std::uint32_t big32(std::span<const std::uint8_t> bytes,
                    std::size_t offset) {
  return static_cast<std::uint32_t>(bytes[offset]) << 24U |
         static_cast<std::uint32_t>(bytes[offset + 1]) << 16U |
         static_cast<std::uint32_t>(bytes[offset + 2]) << 8U |
         static_cast<std::uint32_t>(bytes[offset + 3]);
}

std::uint16_t big16(std::span<const std::uint8_t> bytes,
                    std::size_t offset) {
  return static_cast<std::uint16_t>(bytes[offset]) << 8U |
         static_cast<std::uint16_t>(bytes[offset + 1]);
}

std::size_t readFileRange(void *context, std::uint64_t offset,
                          std::span<std::uint8_t> output) {
  auto &stream = *static_cast<std::ifstream *>(context);
  if (offset > static_cast<std::uint64_t>(
                   std::numeric_limits<std::streamoff>::max()) ||
      output.size() > static_cast<std::size_t>(
                          std::numeric_limits<std::streamsize>::max())) {
    return 0;
  }
  stream.clear();
  stream.seekg(static_cast<std::streamoff>(offset), std::ios::beg);
  if (!stream)
    return 0;
  stream.read(reinterpret_cast<char *>(output.data()),
              static_cast<std::streamsize>(output.size()));
  return static_cast<std::size_t>(stream.gcount());
}

bool readAt(OfficeSourceReader &reader, std::uint64_t offset,
            std::span<std::uint8_t> output) {
  const auto &source = reader.source;
  if (reader.failed || timedOut(reader.started, reader.limits) ||
      !source.readAt || offset > source.size ||
      output.size() > source.size - offset) {
    reader.failed = true;
    return false;
  }
  if (output.empty())
    return true;
  try {
    reader.failed = source.readAt(source.context, offset, output) != output.size() ||
                    timedOut(reader.started, reader.limits);
  } catch (...) {
    // Never leak engine/stream exception text, or continue on partial input.
    reader.failed = true;
  }
  return !reader.failed;
}

std::string lowerAscii(std::string_view value) {
  std::string result;
  result.reserve(value.size());
  for (const unsigned char byte : value) {
    result.push_back(static_cast<char>(std::tolower(byte)));
  }
  return result;
}

bool endsWith(std::string_view value, std::string_view suffix) {
  return value.size() >= suffix.size() &&
         value.substr(value.size() - suffix.size()) == suffix;
}

bool safeArchivePath(std::string_view path) {
  if (path.empty() || path.front() == '/' || path.front() == '\\' ||
      path.find('\0') != std::string_view::npos ||
      (path.size() >= 2 && path[1] == ':')) {
    return false;
  }
  std::size_t start = 0;
  while (start <= path.size()) {
    const auto end = path.find_first_of("/\\", start);
    const auto component = path.substr(
        start, end == std::string_view::npos ? path.size() - start
                                             : end - start);
    if (component == "..")
      return false;
    if (end == std::string_view::npos)
      break;
    start = end + 1;
  }
  return true;
}

std::optional<ZipDirectory> readZipDirectory(OfficeSourceReader &stream,
                                             std::uint64_t fileSize) {
  constexpr std::uint64_t minimumEocdSize = 22;
  constexpr std::uint64_t maximumTailSize = 65'535 + minimumEocdSize;
  if (fileSize < minimumEocdSize)
    return std::nullopt;
  const auto tailSize = static_cast<std::size_t>(
      std::min<std::uint64_t>(fileSize, maximumTailSize));
  std::vector<std::uint8_t> tail(tailSize);
  if (!readAt(stream, fileSize - tailSize, tail))
    return std::nullopt;

  std::optional<std::size_t> eocdIndex;
  for (std::size_t index = tail.size() - minimumEocdSize;; --index) {
    if (little32(tail, index) == kEndOfCentralDirectorySignature) {
      const auto commentLength = little16(tail, index + 20);
      if (index + minimumEocdSize + commentLength == tail.size()) {
        eocdIndex = index;
        break;
      }
    }
    if (index == 0)
      break;
  }
  if (!eocdIndex)
    return std::nullopt;

  const auto index = *eocdIndex;
  const auto disk = little16(tail, index + 4);
  const auto directoryDisk = little16(tail, index + 6);
  const auto entriesOnDisk = little16(tail, index + 8);
  const auto entryCount = little16(tail, index + 10);
  const auto directorySize = little32(tail, index + 12);
  const auto directoryOffset = little32(tail, index + 16);
  const auto eocdOffset = fileSize - tail.size() + index;
  std::uint64_t directoryEnd = 0;
  if (disk != 0 || directoryDisk != 0 || entryCount == 0 ||
      entriesOnDisk != entryCount || entryCount == 0xffffU ||
      directorySize == 0xffffffffU || directoryOffset == 0xffffffffU ||
      !checkedAdd(directoryOffset, directorySize, directoryEnd) ||
      directoryEnd > eocdOffset) {
    return std::nullopt;
  }

  ZipDirectory directory{directoryOffset, directorySize, {}};
  directory.entries.reserve(entryCount);
  std::uint64_t cursor = directory.offset;
  for (std::uint32_t entryIndex = 0; entryIndex < entryCount; ++entryIndex) {
    std::array<std::uint8_t, 46> header{};
    if (!readAt(stream, cursor, header) ||
        little32(header, 0) != kCentralHeaderSignature) {
      return std::nullopt;
    }
    const auto flags = little16(header, 8);
    const auto method = little16(header, 10);
    const auto crc = little32(header, 16);
    const auto compressedSize = little32(header, 20);
    const auto uncompressedSize = little32(header, 24);
    const auto nameLength = little16(header, 28);
    const auto extraLength = little16(header, 30);
    const auto commentLength = little16(header, 32);
    const auto diskStart = little16(header, 34);
    const auto localHeaderOffset = little32(header, 42);
    constexpr std::uint16_t encryptionFlags = 0x0001U | 0x0040U | 0x2000U;
    if (nameLength == 0 || diskStart != 0 || compressedSize == 0xffffffffU ||
        uncompressedSize == 0xffffffffU || localHeaderOffset == 0xffffffffU ||
        localHeaderOffset >= directory.offset || (flags & encryptionFlags) != 0 ||
        (method != 0 && method != 8)) {
      return std::nullopt;
    }
    std::uint64_t nameOffset = 0;
    std::uint64_t next = 0;
    if (!checkedAdd(cursor, header.size(), nameOffset) ||
        !checkedAdd(nameOffset, nameLength, next) ||
        !checkedAdd(next, extraLength, next) ||
        !checkedAdd(next, commentLength, next) || next > directoryEnd) {
      return std::nullopt;
    }
    std::string name(nameLength, '\0');
    if (!readAt(stream, nameOffset,
                std::span<std::uint8_t>(
                    reinterpret_cast<std::uint8_t *>(name.data()),
                    name.size())) ||
        !safeArchivePath(name)) {
      return std::nullopt;
    }
    directory.entries.push_back({name, flags, method, crc, compressedSize,
                                 uncompressedSize, localHeaderOffset});
    cursor = next;
  }
  if (cursor != directoryEnd)
    return std::nullopt;
  return directory;
}

std::string_view localName(std::string_view qualified) {
  const auto colon = qualified.rfind(':');
  return colon == std::string_view::npos ? qualified
                                         : qualified.substr(colon + 1);
}

std::optional<std::string_view> attributeValue(std::string_view tag,
                                               std::string_view wanted) {
  std::size_t cursor = 0;
  while (cursor < tag.size()) {
    while (cursor < tag.size() &&
           std::isspace(static_cast<unsigned char>(tag[cursor]))) {
      ++cursor;
    }
    const auto nameStart = cursor;
    while (cursor < tag.size() && tag[cursor] != '=' &&
           !std::isspace(static_cast<unsigned char>(tag[cursor])) &&
           tag[cursor] != '/' && tag[cursor] != '>') {
      ++cursor;
    }
    const auto name = tag.substr(nameStart, cursor - nameStart);
    while (cursor < tag.size() &&
           std::isspace(static_cast<unsigned char>(tag[cursor]))) {
      ++cursor;
    }
    if (cursor >= tag.size() || tag[cursor] != '=') {
      while (cursor < tag.size() &&
             !std::isspace(static_cast<unsigned char>(tag[cursor]))) {
        ++cursor;
      }
      continue;
    }
    ++cursor;
    while (cursor < tag.size() &&
           std::isspace(static_cast<unsigned char>(tag[cursor]))) {
      ++cursor;
    }
    if (cursor >= tag.size() || (tag[cursor] != '\'' && tag[cursor] != '"'))
      return std::nullopt;
    const auto quote = tag[cursor++];
    const auto valueStart = cursor;
    const auto valueEnd = tag.find(quote, cursor);
    if (valueEnd == std::string_view::npos)
      return std::nullopt;
    if (localName(name) == wanted)
      return tag.substr(valueStart, valueEnd - valueStart);
    cursor = valueEnd + 1;
  }
  return std::nullopt;
}

std::optional<std::uint64_t> positiveInteger(std::string_view value) {
  std::uint64_t parsed = 0;
  const auto result =
      std::from_chars(value.data(), value.data() + value.size(), parsed);
  if (result.ec != std::errc{} || result.ptr != value.data() + value.size() ||
      parsed == 0) {
    return std::nullopt;
  }
  return parsed;
}

std::optional<std::uint32_t> unsignedInteger32(std::string_view value) {
  std::uint64_t parsed = 0;
  const auto result =
      std::from_chars(value.data(), value.data() + value.size(), parsed);
  if (value.empty() || result.ec != std::errc{} ||
      result.ptr != value.data() + value.size() ||
      parsed > std::numeric_limits<std::uint32_t>::max()) {
    return std::nullopt;
  }
  return static_cast<std::uint32_t>(parsed);
}

std::optional<std::pair<std::uint32_t, std::uint32_t>> cellReference(
    std::string_view value) {
  if (!value.empty() && value.front() == '$')
    value.remove_prefix(1);
  std::uint32_t column = 0;
  std::size_t letters = 0;
  while (!value.empty()) {
    auto byte = static_cast<unsigned char>(value.front());
    if (!std::isalpha(byte))
      break;
    if (++letters > 7)
      return std::nullopt;
    byte = static_cast<unsigned char>(std::toupper(byte));
    if (column > (std::numeric_limits<std::uint32_t>::max() - 26U) / 26U)
      return std::nullopt;
    column = column * 26U + static_cast<std::uint32_t>(byte - 'A' + 1U);
    value.remove_prefix(1);
  }
  if (letters == 0)
    return std::nullopt;
  if (!value.empty() && value.front() == '$')
    value.remove_prefix(1);
  const auto row = positiveInteger(value);
  if (!row || *row > std::numeric_limits<std::uint32_t>::max())
    return std::nullopt;
  return std::pair{static_cast<std::uint32_t>(*row), column};
}

std::optional<std::string> relationshipSource(std::string_view path) {
  if (path == "_rels/.rels")
    return std::string{};
  constexpr std::string_view marker = "/_rels/";
  const auto markerIndex = path.rfind(marker);
  if (markerIndex == std::string_view::npos || !endsWith(path, ".rels"))
    return std::nullopt;
  const auto leafStart = markerIndex + marker.size();
  const auto leafLength = path.size() - leafStart - std::string_view(".rels").size();
  if (leafLength == 0)
    return std::nullopt;
  std::string source(path.substr(0, markerIndex));
  if (!source.empty())
    source.push_back('/');
  source.append(path.substr(leafStart, leafLength));
  if (source.size() > kMaximumRelationshipPathBytes)
    return std::nullopt;
  return source;
}

int hexadecimalDigit(char value) {
  if (value >= '0' && value <= '9')
    return value - '0';
  value = static_cast<char>(std::tolower(static_cast<unsigned char>(value)));
  return value >= 'a' && value <= 'f' ? value - 'a' + 10 : -1;
}

enum class RelationshipTargetKind { internal, ignored, invalid };

RelationshipTargetKind normalizeRelationshipTarget(
    std::string_view source, std::string_view rawTarget,
    std::string &normalized) {
  rawTarget = trimAscii(rawTarget);
  if (rawTarget.empty() || rawTarget.size() > kMaximumRelationshipPathBytes)
    return RelationshipTargetKind::invalid;

  std::string decoded;
  decoded.reserve(rawTarget.size());
  for (std::size_t index = 0; index < rawTarget.size(); ++index) {
    unsigned char value = static_cast<unsigned char>(rawTarget[index]);
    if (value == '%') {
      if (index + 2 >= rawTarget.size())
        return RelationshipTargetKind::invalid;
      const auto high = hexadecimalDigit(rawTarget[index + 1]);
      const auto low = hexadecimalDigit(rawTarget[index + 2]);
      if (high < 0 || low < 0)
        return RelationshipTargetKind::invalid;
      value = static_cast<unsigned char>((high << 4) | low);
      index += 2;
    }
    if (value == 0 || value < 0x20U || value == 0x7fU || value == '\\')
      return RelationshipTargetKind::invalid;
    decoded.push_back(static_cast<char>(value));
  }

  const auto suffix = decoded.find_first_of("?#");
  if (suffix == 0)
    return RelationshipTargetKind::ignored;
  if (suffix != std::string::npos)
    decoded.resize(suffix);
  if (decoded.empty())
    return RelationshipTargetKind::ignored;

  const auto firstSlash = decoded.find('/');
  const auto colon = decoded.find(':');
  if (colon != std::string::npos &&
      (firstSlash == std::string::npos || colon < firstSlash)) {
    return RelationshipTargetKind::invalid;
  }
  if (decoded.starts_with("//"))
    return RelationshipTargetKind::invalid;

  std::string combined;
  if (decoded.front() == '/') {
    const auto firstNonSlash = decoded.find_first_not_of('/');
    if (firstNonSlash == std::string::npos)
      return RelationshipTargetKind::invalid;
    combined = decoded.substr(firstNonSlash);
  } else {
    const auto slash = source.rfind('/');
    if (slash != std::string_view::npos) {
      combined.assign(source.substr(0, slash + 1));
    }
    combined.append(decoded);
  }

  std::vector<std::string_view> components;
  std::size_t cursor = 0;
  while (cursor <= combined.size()) {
    const auto end = combined.find('/', cursor);
    const auto component = std::string_view(combined).substr(
        cursor, end == std::string::npos ? combined.size() - cursor
                                         : end - cursor);
    if (component == "..") {
      if (components.empty())
        return RelationshipTargetKind::invalid;
      components.pop_back();
    } else if (!component.empty() && component != ".") {
      if (component.find(':') != std::string_view::npos)
        return RelationshipTargetKind::invalid;
      components.push_back(component);
    }
    if (end == std::string::npos)
      break;
    cursor = end + 1;
  }
  if (components.empty())
    return RelationshipTargetKind::invalid;

  normalized.clear();
  for (const auto component : components) {
    if (!normalized.empty())
      normalized.push_back('/');
    normalized.append(component);
  }
  if (normalized.size() > kMaximumRelationshipPathBytes)
    return RelationshipTargetKind::invalid;
  normalized = lowerAscii(normalized);
  return RelationshipTargetKind::internal;
}

bool isPresentationBackReference(std::string_view source,
                                 std::string_view target,
                                 std::string_view relationshipType) {
  // ECMA-376 presentation packages intentionally contain two ownership
  // back-references: a slide layout links to its slide master, and a notes
  // slide links to its slide. Their owners link in the opposite direction,
  // so including these schema-defined back-edges makes every ordinary PPTX
  // look recursively connected. Keep inventory/path validation for the
  // relationships, but exclude only these path-constrained reverse links from
  // the graph used to reject unexpected recursive traversal.
  return (source.starts_with("ppt/slidelayouts/") &&
          target.starts_with("ppt/slidemasters/") &&
          endsWith(relationshipType, "/slidemaster")) ||
      (source.starts_with("ppt/notesslides/") &&
       target.starts_with("ppt/slides/") &&
       endsWith(relationshipType, "/slide"));
}

class RelationshipGraph {
public:
  OfficePreflightCode add(std::string source, std::string target) {
    const auto sourceId = intern(std::move(source));
    if (!sourceId)
      return OfficePreflightCode::relationshipGraphLimit;
    const auto targetId = intern(std::move(target));
    if (!targetId)
      return OfficePreflightCode::relationshipGraphLimit;
    edges_.emplace_back(*sourceId, *targetId);
    return OfficePreflightCode::success;
  }

  OfficePreflightCode validate(const Clock::time_point &started,
                               const OfficePreflightLimits &limits) const {
    std::vector<std::uint32_t> outCounts(nodeIds_.size(), 0);
    std::vector<std::uint32_t> indegree(nodeIds_.size(), 0);
    for (std::size_t index = 0; index < edges_.size(); ++index) {
      if ((index & 1023U) == 0 && timedOut(started, limits))
        return OfficePreflightCode::processingTimeout;
      const auto [source, target] = edges_[index];
      if (outCounts[source] == std::numeric_limits<std::uint32_t>::max() ||
          indegree[target] == std::numeric_limits<std::uint32_t>::max()) {
        return OfficePreflightCode::relationshipLimit;
      }
      ++outCounts[source];
      ++indegree[target];
    }

    std::vector<std::size_t> offsets(nodeIds_.size() + 1, 0);
    for (std::size_t index = 0; index < outCounts.size(); ++index)
      offsets[index + 1] = offsets[index] + outCounts[index];
    auto cursors = offsets;
    std::vector<std::uint32_t> targets(edges_.size(), 0);
    for (const auto &[source, target] : edges_)
      targets[cursors[source]++] = target;

    std::vector<std::uint32_t> queue;
    queue.reserve(nodeIds_.size());
    for (std::uint32_t node = 0; node < indegree.size(); ++node) {
      if (indegree[node] == 0)
        queue.push_back(node);
    }
    std::size_t visited = 0;
    for (std::size_t queueIndex = 0; queueIndex < queue.size(); ++queueIndex) {
      if ((queueIndex & 1023U) == 0 && timedOut(started, limits))
        return OfficePreflightCode::processingTimeout;
      const auto source = queue[queueIndex];
      ++visited;
      for (auto edgeIndex = offsets[source]; edgeIndex < offsets[source + 1];
           ++edgeIndex) {
        const auto target = targets[edgeIndex];
        if (--indegree[target] == 0)
          queue.push_back(target);
      }
    }
    return visited == nodeIds_.size()
        ? OfficePreflightCode::success
        : OfficePreflightCode::relationshipCycle;
  }

private:
  std::optional<std::uint32_t> intern(std::string value) {
    if (const auto existing = nodeIds_.find(value); existing != nodeIds_.end())
      return existing->second;
    if (value.size() > kMaximumRelationshipGraphBytes - storedPathBytes_ ||
        nodeIds_.size() >= std::numeric_limits<std::uint32_t>::max()) {
      return std::nullopt;
    }
    storedPathBytes_ += value.size();
    const auto identifier = static_cast<std::uint32_t>(nodeIds_.size());
    nodeIds_.emplace(std::move(value), identifier);
    return identifier;
  }

  std::size_t storedPathBytes_{0};
  std::unordered_map<std::string, std::uint32_t> nodeIds_;
  std::vector<std::pair<std::uint32_t, std::uint32_t>> edges_;
};

std::uint32_t formulaDepth(std::string_view formula) {
  std::uint32_t depth = 0;
  std::uint32_t maximum = 0;
  bool quoted = false;
  for (std::size_t index = 0; index < formula.size(); ++index) {
    const auto byte = formula[index];
    if (byte == '"') {
      if (quoted && index + 1 < formula.size() && formula[index + 1] == '"') {
        ++index;
      } else {
        quoted = !quoted;
      }
    } else if (!quoted && byte == '(') {
      if (depth < std::numeric_limits<std::uint32_t>::max())
        ++depth;
      maximum = std::max(maximum, depth);
    } else if (!quoted && byte == ')' && depth > 0) {
      --depth;
    }
  }
  return maximum;
}

enum class FormulaDialect { ooxml, odf };

struct FormulaCoordinate {
  enum class Kind { cell, column, row } kind;
  struct Endpoint {
    std::uint32_t row;
    std::uint32_t column;
    bool rowAbsolute;
    bool columnAbsolute;
  } first, last;
};

struct FormulaRectangle {
  std::uint32_t firstRow;
  std::uint32_t lastRow;
  std::uint32_t firstColumn;
  std::uint32_t lastColumn;
};

struct PendingFormulaReference {
  std::string firstSheet;
  std::string lastSheet;
  FormulaCoordinate coordinate;
};

struct FormulaAddress {
  std::uint32_t sheet;
  std::uint32_t row;
  std::uint32_t column;
};

bool operator<(const FormulaAddress &left, const FormulaAddress &right) {
  return std::tie(left.sheet, left.row, left.column) <
      std::tie(right.sheet, right.row, right.column);
}

bool operator==(const FormulaAddress &left, const FormulaAddress &right) {
  return left.sheet == right.sheet && left.row == right.row &&
      left.column == right.column;
}

struct FormulaDependency {
  FormulaAddress source;
  std::uint32_t firstSheet;
  std::uint32_t lastSheet;
  std::uint32_t firstRow;
  std::uint32_t lastRow;
  std::uint32_t firstColumn;
  std::uint32_t lastColumn;
};

struct InternedFormulaReference {
  std::uint32_t firstSheet;
  std::uint32_t lastSheet;
  FormulaCoordinate coordinate;
};

struct PendingSymbolicFormulaReference {
  enum class Kind { name, structured } kind;
  std::string name;
  std::string selector;
  std::string qualifiedSheet;
};

struct SymbolicFormulaDependency {
  FormulaAddress source;
  PendingSymbolicFormulaReference reference;
};

struct OoxmlTableRelationship {
  std::uint32_t sheet;
  std::uint32_t table;
};

struct OoxmlDefinedName {
  std::string name;
  std::optional<std::uint32_t> localSheetIndex;
  std::string formula;
};

struct OoxmlTableDefinition {
  std::string path;
  std::string name;
  std::string displayName;
  FormulaRectangle range;
  std::uint32_t headerRows;
  std::uint32_t totalsRows;
  std::uint32_t sheet;
  std::vector<std::string> columns;
  bool finished;
};

struct OoxmlStructuredSelection {
  enum class Scope { data, all, headers, totals, thisRow } scope{Scope::data};
  std::optional<std::string> firstColumn;
  std::optional<std::string> lastColumn;
};

std::optional<OoxmlStructuredSelection> parseOoxmlStructuredSelection(
    std::string_view raw) {
  auto normalized = lowerAscii(trimAscii(raw));
  if (normalized.empty())
    return std::nullopt;
  for (auto &byte : normalized) {
    if (byte == '[' || byte == ']')
      byte = ' ';
  }

  OoxmlStructuredSelection selection;
  const auto has = [&](std::string_view value) {
    return normalized.find(value) != std::string::npos;
  };
  const auto specialCount = static_cast<unsigned>(has("#all")) +
      static_cast<unsigned>(has("#data")) +
      static_cast<unsigned>(has("#headers")) +
      static_cast<unsigned>(has("#totals")) +
      static_cast<unsigned>(has("#this row"));
  if (specialCount > 1) {
    selection.scope = OoxmlStructuredSelection::Scope::all;
  } else if (has("#all")) {
    selection.scope = OoxmlStructuredSelection::Scope::all;
  } else if (has("#headers")) {
    selection.scope = OoxmlStructuredSelection::Scope::headers;
  } else if (has("#totals")) {
    selection.scope = OoxmlStructuredSelection::Scope::totals;
  } else if (has("#this row")) {
    selection.scope = OoxmlStructuredSelection::Scope::thisRow;
  } else if (has("#data")) {
    selection.scope = OoxmlStructuredSelection::Scope::data;
  }

  std::vector<std::string> columns;
  std::size_t start = 0;
  while (start <= normalized.size()) {
    const auto comma = normalized.find(',', start);
    auto token = trimAscii(std::string_view(normalized).substr(
        start, comma == std::string::npos ? std::string::npos : comma - start));
    if (!token.empty() && token.front() == '@') {
      selection.scope = OoxmlStructuredSelection::Scope::thisRow;
      token.remove_prefix(1);
      token = trimAscii(token);
    }
    if (!token.empty() && token.front() != '#') {
      const auto colon = token.find(':');
      const auto first = trimAscii(token.substr(0, colon));
      const auto last = colon == std::string_view::npos
          ? first
          : trimAscii(token.substr(colon + 1));
      if (first.empty() || last.empty())
        return std::nullopt;
      columns.emplace_back(first);
      if (last != first)
        columns.emplace_back(last);
    }
    if (comma == std::string::npos)
      break;
    start = comma + 1;
  }
  if (columns.size() > 2)
    return std::nullopt;
  if (!columns.empty()) {
    selection.firstColumn = columns.front();
    selection.lastColumn = columns.back();
  }
  return selection;
}

std::optional<FormulaCoordinate> formulaCoordinate(
    std::string_view token, const OfficePreflightLimits &limits,
    bool allowWholeAxis) {
  if (token.empty())
    return std::nullopt;
  const bool columnAbsolute = token.front() == '$';
  if (columnAbsolute)
    token.remove_prefix(1);

  std::uint32_t column = 0;
  std::size_t letters = 0;
  while (!token.empty() &&
         std::isalpha(static_cast<unsigned char>(token.front()))) {
    const auto byte = static_cast<unsigned char>(
        std::toupper(static_cast<unsigned char>(token.front())));
    if (++letters > 7 ||
        column > (std::numeric_limits<std::uint32_t>::max() - 26U) / 26U) {
      return std::nullopt;
    }
    column = column * 26U + static_cast<std::uint32_t>(byte - 'A' + 1U);
    token.remove_prefix(1);
  }
  const bool rowAbsolute = !token.empty() && token.front() == '$';
  if (rowAbsolute)
    token.remove_prefix(1);

  std::uint32_t row = 0;
  std::size_t digits = 0;
  while (!token.empty() &&
         std::isdigit(static_cast<unsigned char>(token.front()))) {
    const auto digit = static_cast<std::uint32_t>(token.front() - '0');
    if (row > (std::numeric_limits<std::uint32_t>::max() - digit) / 10U)
      return std::nullopt;
    row = row * 10U + digit;
    ++digits;
    token.remove_prefix(1);
  }
  if (!token.empty())
    return std::nullopt;

  if (letters > 0 && digits > 0 && row > 0 &&
      row <= limits.maxRowCount && column <= limits.maxColumnCount) {
    const FormulaCoordinate::Endpoint endpoint{row, column, rowAbsolute,
                                                columnAbsolute};
    return FormulaCoordinate{FormulaCoordinate::Kind::cell, endpoint,
                             endpoint};
  }
  if (!allowWholeAxis)
    return std::nullopt;
  if (letters > 0 && digits == 0 && column <= limits.maxColumnCount) {
    const FormulaCoordinate::Endpoint endpoint{0, column, true,
                                                columnAbsolute};
    return FormulaCoordinate{FormulaCoordinate::Kind::column, endpoint,
                             endpoint};
  }
  if (letters == 0 && digits > 0 && row > 0 && row <= limits.maxRowCount) {
    const FormulaCoordinate::Endpoint endpoint{row, 0, rowAbsolute, true};
    return FormulaCoordinate{FormulaCoordinate::Kind::row, endpoint,
                             endpoint};
  }
  return std::nullopt;
}

std::optional<FormulaCoordinate> combineFormulaCoordinates(
    const FormulaCoordinate &first, const FormulaCoordinate &last) {
  if (first.kind != last.kind)
    return std::nullopt;
  return FormulaCoordinate{first.kind, first.first, last.first};
}

std::optional<std::uint32_t> translateFormulaAxis(std::uint32_t value,
                                                  bool absolute,
                                                  std::int64_t offset,
                                                  std::uint32_t limit) {
  const auto translated = static_cast<std::int64_t>(value) +
      (absolute ? 0 : offset);
  if (translated <= 0 || translated > limit)
    return std::nullopt;
  return static_cast<std::uint32_t>(translated);
}

std::optional<FormulaRectangle> translateFormulaCoordinate(
    const FormulaCoordinate &coordinate, std::int64_t rowOffset,
    std::int64_t columnOffset, const OfficePreflightLimits &limits) {
  if (coordinate.kind == FormulaCoordinate::Kind::column) {
    const auto first = translateFormulaAxis(
        coordinate.first.column, coordinate.first.columnAbsolute, columnOffset,
        limits.maxColumnCount);
    const auto last = translateFormulaAxis(
        coordinate.last.column, coordinate.last.columnAbsolute, columnOffset,
        limits.maxColumnCount);
    if (!first || !last)
      return std::nullopt;
    return FormulaRectangle{1, limits.maxRowCount, std::min(*first, *last),
                            std::max(*first, *last)};
  }
  if (coordinate.kind == FormulaCoordinate::Kind::row) {
    const auto first = translateFormulaAxis(
        coordinate.first.row, coordinate.first.rowAbsolute, rowOffset,
        limits.maxRowCount);
    const auto last = translateFormulaAxis(
        coordinate.last.row, coordinate.last.rowAbsolute, rowOffset,
        limits.maxRowCount);
    if (!first || !last)
      return std::nullopt;
    return FormulaRectangle{std::min(*first, *last), std::max(*first, *last),
                            1, limits.maxColumnCount};
  }

  const auto firstRow = translateFormulaAxis(
      coordinate.first.row, coordinate.first.rowAbsolute, rowOffset,
      limits.maxRowCount);
  const auto lastRow = translateFormulaAxis(
      coordinate.last.row, coordinate.last.rowAbsolute, rowOffset,
      limits.maxRowCount);
  const auto firstColumn = translateFormulaAxis(
      coordinate.first.column, coordinate.first.columnAbsolute, columnOffset,
      limits.maxColumnCount);
  const auto lastColumn = translateFormulaAxis(
      coordinate.last.column, coordinate.last.columnAbsolute, columnOffset,
      limits.maxColumnCount);
  if (!firstRow || !lastRow || !firstColumn || !lastColumn)
    return std::nullopt;
  return FormulaRectangle{
      std::min(*firstRow, *lastRow), std::max(*firstRow, *lastRow),
      std::min(*firstColumn, *lastColumn),
      std::max(*firstColumn, *lastColumn)};
}

std::optional<FormulaRectangle> formulaCellRange(
    std::string_view value, const OfficePreflightLimits &limits) {
  value = trimAscii(value);
  const auto separator = value.find(':');
  const auto firstToken = separator == std::string_view::npos
      ? value
      : value.substr(0, separator);
  const auto lastToken = separator == std::string_view::npos
      ? value
      : value.substr(separator + 1);
  if (separator != std::string_view::npos &&
      lastToken.find(':') != std::string_view::npos) {
    return std::nullopt;
  }
  const auto first = formulaCoordinate(firstToken, limits, false);
  const auto last = formulaCoordinate(lastToken, limits, false);
  if (!first || !last || first->kind != FormulaCoordinate::Kind::cell ||
      last->kind != FormulaCoordinate::Kind::cell) {
    return std::nullopt;
  }
  return FormulaRectangle{
      std::min(first->first.row, last->first.row),
      std::max(first->first.row, last->first.row),
      std::min(first->first.column, last->first.column),
      std::max(first->first.column, last->first.column)};
}

std::string unquoteFormulaSheet(std::string_view value) {
  if (!value.empty() && value.front() == '$')
    value.remove_prefix(1);
  if (value.size() < 2 || value.front() != '\'' || value.back() != '\'')
    return std::string(value);
  value.remove_prefix(1);
  value.remove_suffix(1);
  std::string result;
  result.reserve(value.size());
  for (std::size_t index = 0; index < value.size(); ++index) {
    if (value[index] == '\'' && index + 1 < value.size() &&
        value[index + 1] == '\'') {
      ++index;
    }
    result.push_back(value[index]);
  }
  return result;
}

std::size_t formulaTokenEnd(std::string_view formula, std::size_t start) {
  auto cursor = start;
  if (cursor < formula.size() && formula[cursor] == '$')
    ++cursor;
  while (cursor < formula.size() &&
         std::isalpha(static_cast<unsigned char>(formula[cursor]))) {
    ++cursor;
  }
  if (cursor < formula.size() && formula[cursor] == '$')
    ++cursor;
  while (cursor < formula.size() &&
         std::isdigit(static_cast<unsigned char>(formula[cursor]))) {
    ++cursor;
  }
  return cursor;
}

bool formulaTokenBoundary(std::string_view formula, std::size_t start,
                          std::size_t end) {
  const auto identifier = [](char byte) {
    const auto value = static_cast<unsigned char>(byte);
    return std::isalnum(value) || byte == '_' || byte == '.';
  };
  return (start == 0 || !identifier(formula[start - 1])) &&
      (end == formula.size() || !identifier(formula[end]));
}

void splitSheetSpan(std::string_view qualifier, std::string &first,
                    std::string &last) {
  const auto unquoted = unquoteFormulaSheet(qualifier);
  const auto separator = unquoted.find(':');
  if (separator == std::string::npos) {
    first = unquoted;
    last = first;
    return;
  }
  first = unquoted.substr(0, separator);
  last = unquoted.substr(separator + 1);
}

OfficePreflightCode parseOoxmlFormulaReferences(
    std::string_view formula, std::string_view currentSheet,
    const OfficePreflightLimits &limits,
    std::vector<PendingFormulaReference> &references,
    std::vector<PendingSymbolicFormulaReference> &symbolicReferences) {
  bool quotedText = false;
  for (std::size_t index = 0; index < formula.size();) {
    if (formula[index] == '"') {
      if (quotedText && index + 1 < formula.size() &&
          formula[index + 1] == '"') {
        index += 2;
        continue;
      }
      quotedText = !quotedText;
      ++index;
      continue;
    }
    if (quotedText) {
      ++index;
      continue;
    }

    const auto candidateStart = index;
    std::string qualifier;
    auto referenceStart = index;
    auto candidateScanEnd = index + 1;
    if (formula[index] == '\'') {
      auto cursor = index + 1;
      while (cursor < formula.size()) {
        if (formula[cursor] != '\'') {
          ++cursor;
          continue;
        }
        if (cursor + 1 < formula.size() && formula[cursor + 1] == '\'') {
          cursor += 2;
          continue;
        }
        break;
      }
      candidateScanEnd = cursor < formula.size() ? cursor + 1 : cursor;
      if (cursor < formula.size() && cursor + 1 < formula.size() &&
          formula[cursor + 1] == '!') {
        qualifier.assign(formula.substr(index, cursor - index + 1));
        referenceStart = cursor + 2;
        candidateScanEnd = referenceStart;
      } else {
        index = std::max(candidateScanEnd, candidateStart + 1);
        continue;
      }
    } else {
      auto cursor = index;
      while (cursor < formula.size() && formula[cursor] != '!' &&
             std::string_view(" \t\r\n+-*/^&=<>(),;{}\"").find(
                 formula[cursor]) == std::string_view::npos) {
        ++cursor;
      }
      candidateScanEnd = cursor;
      if (cursor < formula.size() && formula[cursor] == '!' && cursor > index) {
        qualifier.assign(formula.substr(index, cursor - index));
        referenceStart = cursor + 1;
        candidateScanEnd = referenceStart;
      }
    }

    const auto firstEnd = formulaTokenEnd(formula, referenceStart);
    auto first = formulaCoordinate(
        formula.substr(referenceStart, firstEnd - referenceStart), limits,
        true);
    if (!first || (!qualifier.empty() && referenceStart == firstEnd)) {
      index = std::max({candidateStart + 1, candidateScanEnd, firstEnd});
      continue;
    }

    auto end = firstEnd;
    FormulaCoordinate combined = *first;
    if (end < formula.size() && formula[end] == ':') {
      const auto lastStart = end + 1;
      const auto lastEnd = formulaTokenEnd(formula, lastStart);
      const auto last = formulaCoordinate(
          formula.substr(lastStart, lastEnd - lastStart), limits, true);
      const auto range = last ? combineFormulaCoordinates(*first, *last)
                              : std::nullopt;
      if (!range) {
        index = std::max(lastEnd, end + 1);
        continue;
      }
      combined = *range;
      end = lastEnd;
    } else if (first->kind != FormulaCoordinate::Kind::cell) {
      index = std::max(end, candidateStart + 1);
      continue;
    }
    if (qualifier.empty() && end < formula.size() && formula[end] == '(') {
      index = std::max(end, candidateStart + 1);
      continue;
    }
    if (qualifier.empty() &&
        !formulaTokenBoundary(formula, candidateStart, end)) {
      index = std::max(end, candidateStart + 1);
      continue;
    }

    if (qualifier.find('[') == std::string::npos &&
        qualifier.find(']') == std::string::npos) {
      std::string firstSheet;
      std::string lastSheet;
      if (qualifier.empty()) {
        firstSheet.assign(currentSheet);
        lastSheet = firstSheet;
      } else {
        splitSheetSpan(qualifier, firstSheet, lastSheet);
        firstSheet = "ooxml-name:" + lowerAscii(firstSheet);
        lastSheet = "ooxml-name:" + lowerAscii(lastSheet);
      }
      if (references.size() >= kMaximumFormulaReferencesPerFormula)
        return OfficePreflightCode::formulaGraphLimit;
      references.push_back(
          {std::move(firstSheet), std::move(lastSheet), combined});
    }
    index = std::max(end, candidateStart + 1);
  }

  quotedText = false;
  const auto identifierStart = [](char byte) {
    const auto value = static_cast<unsigned char>(byte);
    return std::isalpha(value) || byte == '_' || byte == '\\';
  };
  const auto identifierPart = [&](char byte) {
    const auto value = static_cast<unsigned char>(byte);
    return std::isalnum(value) || byte == '_' || byte == '.' || byte == '\\';
  };
  const auto appendSymbol = [&](PendingSymbolicFormulaReference::Kind kind,
                                std::string_view name,
                                std::string_view selector,
                                std::string_view qualifiedSheet = {}) {
    if (symbolicReferences.size() + references.size() >=
        kMaximumFormulaReferencesPerFormula) {
      return false;
    }
    symbolicReferences.push_back({kind, lowerAscii(name),
                                  std::string(selector),
                                  std::string(qualifiedSheet)});
    return true;
  };
  for (std::size_t index = 0; index < formula.size();) {
    if (formula[index] == '"') {
      if (quotedText && index + 1 < formula.size() &&
          formula[index + 1] == '"') {
        index += 2;
        continue;
      }
      quotedText = !quotedText;
      ++index;
      continue;
    }
    if (quotedText) {
      ++index;
      continue;
    }

    // A worksheet-local name can be referenced from any sheet as
    // Sheet1!LocalName or 'Sheet 1'!LocalName. Consume the complete qualified
    // token here so neither the qualifier nor a qualified cell reference is
    // also misclassified as an unqualified defined name.
    std::string qualifiedSheet;
    auto qualifiedTarget = std::string_view::npos;
    if (formula[index] == '\'') {
      auto cursor = index + 1;
      while (cursor < formula.size()) {
        if (formula[cursor] != '\'') {
          ++cursor;
          continue;
        }
        if (cursor + 1 < formula.size() && formula[cursor + 1] == '\'') {
          cursor += 2;
          continue;
        }
        break;
      }
      if (cursor < formula.size() && cursor + 1 < formula.size() &&
          formula[cursor + 1] == '!') {
        qualifiedSheet = unquoteFormulaSheet(
            formula.substr(index, cursor - index + 1));
        qualifiedTarget = cursor + 2;
      }
    } else if (identifierStart(formula[index]) &&
               (index == 0 || !identifierPart(formula[index - 1]))) {
      auto cursor = index + 1;
      while (cursor < formula.size() && identifierPart(formula[cursor]))
        ++cursor;
      if (cursor < formula.size() && formula[cursor] == '!') {
        qualifiedSheet.assign(formula.substr(index, cursor - index));
        qualifiedTarget = cursor + 1;
      }
    }
    if (qualifiedTarget != std::string_view::npos) {
      auto end = qualifiedTarget;
      if (qualifiedTarget < formula.size() &&
          identifierStart(formula[qualifiedTarget])) {
        ++end;
        while (end < formula.size() && identifierPart(formula[end]))
          ++end;
        const auto target = formula.substr(qualifiedTarget,
                                           end - qualifiedTarget);
        const auto coordinate = formulaCoordinate(target, limits, true);
        if (!coordinate &&
            (end >= formula.size() || formula[end] != '(') &&
            qualifiedSheet.find(':') == std::string::npos &&
            qualifiedSheet.find('[') == std::string::npos &&
            qualifiedSheet.find(']') == std::string::npos) {
          const auto sheetKey =
              "ooxml-name:" + lowerAscii(qualifiedSheet);
          if (!appendSymbol(PendingSymbolicFormulaReference::Kind::name,
                            target, {}, sheetKey)) {
            return OfficePreflightCode::formulaGraphLimit;
          }
        }
      }
      index = std::max(end, qualifiedTarget + 1);
      continue;
    }

    std::string_view identifier;
    auto selectorStart = index;
    if (identifierStart(formula[index]) &&
        (index == 0 || !identifierPart(formula[index - 1]))) {
      auto end = index + 1;
      while (end < formula.size() && identifierPart(formula[end]))
        ++end;
      identifier = formula.substr(index, end - index);
      selectorStart = end;
      if (selectorStart >= formula.size() || formula[selectorStart] != '[') {
        const auto coordinate = formulaCoordinate(identifier, limits, true);
        if (!coordinate &&
            (selectorStart >= formula.size() || formula[selectorStart] != '(')) {
          if (!appendSymbol(PendingSymbolicFormulaReference::Kind::name,
                            identifier, {})) {
            return OfficePreflightCode::formulaGraphLimit;
          }
        }
        index = end;
        continue;
      }
    } else if (formula[index] != '[') {
      ++index;
      continue;
    }

    std::size_t depth = 0;
    auto end = selectorStart;
    for (; end < formula.size(); ++end) {
      if (formula[end] == '[') {
        ++depth;
      } else if (formula[end] == ']') {
        if (depth == 0)
          break;
        --depth;
        if (depth == 0) {
          ++end;
          break;
        }
      }
    }
    if (depth != 0 || end <= selectorStart + 1) {
      index = selectorStart + 1;
      continue;
    }
    if (!appendSymbol(PendingSymbolicFormulaReference::Kind::structured,
                      identifier,
                      formula.substr(selectorStart + 1,
                                     end - selectorStart - 2))) {
      return OfficePreflightCode::formulaGraphLimit;
    }
    index = end;
  }
  return OfficePreflightCode::success;
}

std::optional<std::size_t> odfRangeSeparator(std::string_view value) {
  bool quoted = false;
  for (std::size_t index = 0; index < value.size(); ++index) {
    if (value[index] == '\'') {
      if (quoted && index + 1 < value.size() && value[index + 1] == '\'') {
        ++index;
      } else {
        quoted = !quoted;
      }
    } else if (!quoted && value[index] == ':') {
      return index;
    }
  }
  return std::nullopt;
}

struct OdfFormulaEndpoint {
  std::string sheet;
  FormulaCoordinate coordinate;
};

std::optional<OdfFormulaEndpoint> parseOdfFormulaEndpoint(
    std::string_view value, std::string_view currentSheet,
    const OfficePreflightLimits &limits, bool allowWholeAxis) {
  value = trimAscii(value);
  if (value.empty())
    return std::nullopt;

  std::string sheet(currentSheet);
  std::string_view coordinate = value;
  if (value.front() == '.') {
    coordinate.remove_prefix(1);
  } else {
    bool quoted = false;
    std::optional<std::size_t> separator;
    for (std::size_t index = 0; index < value.size(); ++index) {
      if (value[index] == '\'') {
        if (quoted && index + 1 < value.size() && value[index + 1] == '\'') {
          ++index;
        } else {
          quoted = !quoted;
        }
      } else if (!quoted && value[index] == '.') {
        separator = index;
      }
    }
    if (separator) {
      auto sheetName = unquoteFormulaSheet(value.substr(0, *separator));
      if (sheetName.empty())
        return std::nullopt;
      sheet = "odf-name:" + lowerAscii(sheetName);
      coordinate = value.substr(*separator + 1);
    }
  }
  const auto parsed = formulaCoordinate(coordinate, limits, allowWholeAxis);
  if (!parsed)
    return std::nullopt;
  return OdfFormulaEndpoint{std::move(sheet), *parsed};
}

OfficePreflightCode parseOdfFormulaReferences(
    std::string_view formula, std::string_view currentSheet,
    const OfficePreflightLimits &limits,
    std::vector<PendingFormulaReference> &references) {
  bool quotedText = false;
  for (std::size_t index = 0; index < formula.size();) {
    if (formula[index] == '"') {
      if (quotedText && index + 1 < formula.size() &&
          formula[index + 1] == '"') {
        index += 2;
        continue;
      }
      quotedText = !quotedText;
      ++index;
      continue;
    }
    if (quotedText || formula[index] != '[') {
      ++index;
      continue;
    }
    const auto close = formula.find(']', index + 1);
    if (close == std::string_view::npos)
      break;
    const auto body = formula.substr(index + 1, close - index - 1);
    if (body.find('#') == std::string_view::npos) {
      const auto separator = odfRangeSeparator(body);
      const auto firstBody = separator ? body.substr(0, *separator) : body;
      const auto lastBody = separator ? body.substr(*separator + 1) : body;
      const auto first = parseOdfFormulaEndpoint(
          firstBody, currentSheet, limits, separator.has_value());
      // OpenFormula abbreviates the second endpoint's sheet with a leading
      // dot. In a cross-sheet range such as [$'Data'.B2:.B6], that endpoint
      // inherits Data from the first endpoint, not the formula cell's sheet.
      // Assigning it to currentSheet turns the range into a 3D sheet span and
      // can create a false self-cycle in an otherwise ordinary workbook.
      const auto lastCurrentSheet = first && !lastBody.empty() &&
              trimAscii(lastBody).starts_with(".")
          ? std::string_view(first->sheet)
          : currentSheet;
      const auto last = parseOdfFormulaEndpoint(
          lastBody, lastCurrentSheet, limits, separator.has_value());
      if (first && last) {
        const auto coordinate =
            combineFormulaCoordinates(first->coordinate, last->coordinate);
        if (coordinate) {
          if (references.size() >= kMaximumFormulaReferencesPerFormula)
            return OfficePreflightCode::formulaGraphLimit;
          references.push_back(
              {first->sheet, last->sheet, *coordinate});
        }
      }
    }
    index = close + 1;
  }
  return OfficePreflightCode::success;
}

class FormulaGraph {
public:
  OfficePreflightCode addWorkbookSheet(std::string_view name,
                                       std::string_view relationshipId) {
    if (name.empty() || relationshipId.empty() ||
        name.size() > kMaximumRelationshipPathBytes ||
        relationshipId.size() > kMaximumRelationshipPathBytes) {
      return OfficePreflightCode::corruptedContainer;
    }
    const auto sheetKey = "ooxml-name:" + lowerAscii(name);
    const auto sheet = internSheet(sheetKey);
    if (!sheet ||
        !reserve(sizeof(WorkbookRecord) + relationshipId.size() +
                 sizeof(std::string) + sheetKey.size()))
      return OfficePreflightCode::formulaGraphLimit;
    workbookSheets_.push_back({std::string(relationshipId), *sheet});
    if (!reserve(sizeof(std::uint32_t)))
      return OfficePreflightCode::formulaGraphLimit;
    ooxmlSheetOrder_.push_back(*sheet);
    ooxmlSheetKeys_.push_back(sheetKey);
    return OfficePreflightCode::success;
  }

  OfficePreflightCode addOoxmlDefinedName(
      std::string_view name, std::optional<std::uint32_t> localSheetIndex,
      std::string_view formula) {
    name = trimAscii(name);
    formula = trimAscii(formula);
    if (name.empty() || formula.empty() ||
        name.size() > kMaximumRelationshipPathBytes ||
        formula.size() > kMaximumXmlTagBytes ||
        !reserve(sizeof(OoxmlDefinedName) + name.size() + formula.size())) {
      return name.empty() || formula.empty() ||
              name.size() > kMaximumRelationshipPathBytes ||
              formula.size() > kMaximumXmlTagBytes
          ? OfficePreflightCode::corruptedContainer
          : OfficePreflightCode::formulaGraphLimit;
    }
    definedNames_.push_back(
        {lowerAscii(name), localSheetIndex, std::string(formula)});
    return OfficePreflightCode::success;
  }

  OfficePreflightCode addWorkbookRelationship(
      std::string_view relationshipId, std::string_view normalizedTarget) {
    if (relationshipId.empty() ||
        relationshipId.size() > kMaximumRelationshipPathBytes)
      return OfficePreflightCode::corruptedContainer;
    const auto sheet =
        internSheet("ooxml-path:" + std::string(normalizedTarget));
    if (!sheet || !reserve(sizeof(WorkbookRecord) + relationshipId.size()))
      return OfficePreflightCode::formulaGraphLimit;
    workbookTargets_.push_back({std::string(relationshipId), *sheet});
    return OfficePreflightCode::success;
  }

  OfficePreflightCode addOoxmlTableRelationship(
      std::string_view normalizedSource, std::string_view normalizedTarget) {
    if (normalizedSource.empty() || normalizedTarget.empty() ||
        normalizedSource.size() > kMaximumRelationshipPathBytes ||
        normalizedTarget.size() > kMaximumRelationshipPathBytes) {
      return OfficePreflightCode::corruptedContainer;
    }
    const auto sheet =
        internSheet("ooxml-path:" + std::string(normalizedSource));
    const auto table =
        internSheet("ooxml-table:" + std::string(normalizedTarget));
    if (!sheet || !table || !reserve(sizeof(OoxmlTableRelationship)))
      return OfficePreflightCode::formulaGraphLimit;
    tableRelationships_.push_back({*sheet, *table});
    return OfficePreflightCode::success;
  }

  OfficePreflightCode registerOoxmlTable(
      std::string_view path, std::string_view name,
      std::string_view displayName, const FormulaRectangle &range,
      std::uint32_t headerRows, std::uint32_t totalsRows) {
    if (path.empty() || name.empty() || displayName.empty() ||
        path.size() > kMaximumRelationshipPathBytes ||
        name.size() > kMaximumRelationshipPathBytes ||
        displayName.size() > kMaximumRelationshipPathBytes ||
        headerRows > range.lastRow - range.firstRow + 1U ||
        totalsRows > range.lastRow - range.firstRow + 1U - headerRows) {
      return OfficePreflightCode::corruptedContainer;
    }
    const auto pathKey = lowerAscii(path);
    const auto nameKey = lowerAscii(name);
    const auto displayKey = lowerAscii(displayName);
    if (tablePaths_.contains(pathKey) || tableNames_.contains(nameKey) ||
        tableNames_.contains(displayKey)) {
      return OfficePreflightCode::corruptedContainer;
    }
    const auto sheet = internSheet("ooxml-table:" + pathKey);
    if (!sheet ||
        !reserve(sizeof(OoxmlTableDefinition) + pathKey.size() + nameKey.size() +
                 displayKey.size())) {
      return OfficePreflightCode::formulaGraphLimit;
    }
    const auto index = tables_.size();
    tables_.push_back({pathKey, nameKey, displayKey, range, headerRows,
                       totalsRows, *sheet, {}, false});
    tablePaths_.emplace(pathKey, index);
    tableNames_.emplace(nameKey, index);
    if (displayKey != nameKey)
      tableNames_.emplace(displayKey, index);
    return OfficePreflightCode::success;
  }

  OfficePreflightCode addOoxmlTableColumn(std::string_view path,
                                          std::string_view name) {
    const auto table = tablePaths_.find(lowerAscii(path));
    if (table == tablePaths_.end() || name.empty() ||
        name.size() > kMaximumRelationshipPathBytes) {
      return OfficePreflightCode::corruptedContainer;
    }
    auto &definition = tables_[table->second];
    const auto width = definition.range.lastColumn -
        definition.range.firstColumn + 1U;
    if (definition.finished || definition.columns.size() >= width ||
        !reserve(name.size() + sizeof(std::string))) {
      return definition.columns.size() >= width
          ? OfficePreflightCode::worksheetDimensionLimit
          : OfficePreflightCode::formulaGraphLimit;
    }
    definition.columns.push_back(lowerAscii(name));
    return OfficePreflightCode::success;
  }

  OfficePreflightCode finishOoxmlTable(std::string_view path) {
    const auto table = tablePaths_.find(lowerAscii(path));
    if (table == tablePaths_.end())
      return OfficePreflightCode::corruptedContainer;
    auto &definition = tables_[table->second];
    const auto width = definition.range.lastColumn -
        definition.range.firstColumn + 1U;
    if (definition.finished || definition.columns.size() != width)
      return OfficePreflightCode::corruptedContainer;
    auto columns = definition.columns;
    std::sort(columns.begin(), columns.end());
    if (std::adjacent_find(columns.begin(), columns.end()) != columns.end())
      return OfficePreflightCode::corruptedContainer;
    definition.finished = true;
    return OfficePreflightCode::success;
  }

  std::optional<FormulaRectangle> ooxmlTableDataRange(
      std::string_view path) const {
    const auto table = tablePaths_.find(lowerAscii(path));
    if (table == tablePaths_.end())
      return std::nullopt;
    const auto &definition = tables_[table->second];
    const auto firstRow = definition.range.firstRow + definition.headerRows;
    const auto lastRow = definition.range.lastRow - definition.totalsRows;
    if (firstRow > lastRow)
      return std::nullopt;
    return FormulaRectangle{firstRow, lastRow, definition.range.firstColumn,
                            definition.range.lastColumn};
  }

  OfficePreflightCode registerOdfSheet(std::string_view name,
                                       std::string &sheetKey) {
    if (name.empty() || name.size() > kMaximumRelationshipPathBytes)
      return OfficePreflightCode::corruptedContainer;
    sheetKey = "odf-name:" + lowerAscii(name);
    const auto sheet = internSheet(sheetKey);
    if (!sheet || !reserve(sizeof(std::uint32_t)))
      return OfficePreflightCode::formulaGraphLimit;
    odfSheetOrder_.push_back(*sheet);
    return OfficePreflightCode::success;
  }

  OfficePreflightCode addFormula(
      std::string_view sourceSheet, std::uint32_t row, std::uint32_t column,
      std::string_view formula, FormulaDialect dialect,
      const OfficePreflightLimits &limits, const Clock::time_point &started) {
    return addRepeatedFormula(sourceSheet, row, 1, column, 1, formula, dialect,
                              limits, started);
  }

  OfficePreflightCode addRepeatedFormula(
      std::string_view sourceSheet, std::uint32_t firstRow,
      std::uint32_t rowCount, std::uint32_t firstColumn,
      std::uint32_t columnCount, std::string_view formula,
      FormulaDialect dialect, const OfficePreflightLimits &limits,
      const Clock::time_point &started) {
    const auto sourceSheetId = internSheet(std::string(sourceSheet));
    if (!sourceSheetId)
      return OfficePreflightCode::formulaGraphLimit;
    std::vector<InternedFormulaReference> references;
    std::vector<PendingSymbolicFormulaReference> symbolicReferences;
    const auto parseCode = parseAndInternReferences(
        formula, sourceSheet, dialect, limits, references,
        symbolicReferences);
    if (parseCode != OfficePreflightCode::success)
      return parseCode;

    std::size_t work = 0;
    for (std::uint32_t rowOffset = 0; rowOffset < rowCount; ++rowOffset) {
      for (std::uint32_t columnOffset = 0; columnOffset < columnCount;
           ++columnOffset) {
        if ((work++ & 1023U) == 0 && timedOut(started, limits))
          return OfficePreflightCode::processingTimeout;
        const FormulaAddress source{*sourceSheetId, firstRow + rowOffset,
                                    firstColumn + columnOffset};
        const auto code = appendFormula(
            source, references, symbolicReferences,
            static_cast<std::int64_t>(rowOffset),
            static_cast<std::int64_t>(columnOffset), true, limits, started);
        if (code != OfficePreflightCode::success)
          return code;
      }
    }
    return OfficePreflightCode::success;
  }

  OfficePreflightCode addArrayFormula(
      std::string_view sourceSheet, std::uint32_t masterRow,
      std::uint32_t masterColumn, const FormulaRectangle &range,
      std::string_view formula, FormulaDialect dialect,
      const OfficePreflightLimits &limits, const Clock::time_point &started) {
    if (masterRow != range.firstRow || masterColumn != range.firstColumn)
      return OfficePreflightCode::corruptedContainer;
    const auto sourceSheetId = internSheet(std::string(sourceSheet));
    if (!sourceSheetId)
      return OfficePreflightCode::formulaGraphLimit;
    std::vector<InternedFormulaReference> references;
    std::vector<PendingSymbolicFormulaReference> symbolicReferences;
    const auto parseCode = parseAndInternReferences(
        formula, sourceSheet, dialect, limits, references,
        symbolicReferences);
    if (parseCode != OfficePreflightCode::success)
      return parseCode;

    std::size_t work = 0;
    for (auto row = range.firstRow;; ++row) {
      for (auto column = range.firstColumn;; ++column) {
        if ((work++ & 1023U) == 0 && timedOut(started, limits))
          return OfficePreflightCode::processingTimeout;
        const auto code = appendFormula(
            FormulaAddress{*sourceSheetId, row, column}, references,
            symbolicReferences, 0, 0, false, limits, started);
        if (code != OfficePreflightCode::success)
          return code;
        if (column == range.lastColumn)
          break;
      }
      if (row == range.lastRow)
        break;
    }
    return OfficePreflightCode::success;
  }

  OfficePreflightCode addSharedOoxmlFormula(
      std::string_view sourceSheet, std::uint32_t row, std::uint32_t column,
      std::uint32_t sharedIndex,
      const std::optional<FormulaRectangle> &masterRange,
      std::string_view formula, const OfficePreflightLimits &limits,
      const Clock::time_point &started) {
    const auto sourceSheetId = internSheet(std::string(sourceSheet));
    if (!sourceSheetId)
      return OfficePreflightCode::formulaGraphLimit;
    const auto key = static_cast<std::uint64_t>(*sourceSheetId) << 32U |
        sharedIndex;
    auto group = sharedFormulaGroups_.find(key);
    if (group == sharedFormulaGroups_.end()) {
      if (!reserve(sizeof(SharedFormulaGroup) + 64U))
        return OfficePreflightCode::formulaGraphLimit;
      group = sharedFormulaGroups_.emplace(key, SharedFormulaGroup{}).first;
    }
    const FormulaAddress source{*sourceSheetId, row, column};
    if (masterRange) {
      if (formula.empty() || group->second.hasMaster ||
          row != masterRange->firstRow ||
          column != masterRange->firstColumn) {
        return OfficePreflightCode::corruptedContainer;
      }
      std::vector<InternedFormulaReference> references;
      std::vector<PendingSymbolicFormulaReference> symbolicReferences;
      const auto parseCode = parseAndInternReferences(
          formula, sourceSheet, FormulaDialect::ooxml, limits, references,
          symbolicReferences);
      if (parseCode != OfficePreflightCode::success)
        return parseCode;
      if (!reserve(references.size() * sizeof(InternedFormulaReference)))
        return OfficePreflightCode::formulaGraphLimit;
      group->second.hasMaster = true;
      group->second.master = source;
      group->second.range = *masterRange;
      group->second.references = std::move(references);
      group->second.symbolicReferences = std::move(symbolicReferences);
      auto code = appendFormula(source, group->second.references,
                                group->second.symbolicReferences, 0, 0, true,
                                limits, started);
      if (code != OfficePreflightCode::success)
        return code;
      for (const auto &follower : group->second.pendingFollowers) {
        code = appendSharedFollower(group->second, follower, limits, started);
        if (code != OfficePreflightCode::success)
          return code;
      }
      group->second.pendingFollowers.clear();
      return OfficePreflightCode::success;
    }

    if (group->second.hasMaster)
      return appendSharedFollower(group->second, source, limits, started);
    if (!reserve(sizeof(FormulaAddress)))
      return OfficePreflightCode::formulaGraphLimit;
    group->second.pendingFollowers.push_back(source);
    return OfficePreflightCode::success;
  }

  OfficePreflightCode finishOoxmlSheet(std::string_view sourceSheet) {
    const auto sheet = sheetIds_.find(std::string(sourceSheet));
    if (sheet == sheetIds_.end())
      return OfficePreflightCode::success;
    for (auto iterator = sharedFormulaGroups_.begin();
         iterator != sharedFormulaGroups_.end();) {
      const auto groupSheet = static_cast<std::uint32_t>(iterator->first >> 32U);
      if (groupSheet != sheet->second) {
        ++iterator;
        continue;
      }
      if (!iterator->second.hasMaster ||
          !iterator->second.pendingFollowers.empty()) {
        return OfficePreflightCode::corruptedContainer;
      }
      iterator = sharedFormulaGroups_.erase(iterator);
    }
    return OfficePreflightCode::success;
  }

  OfficePreflightCode validate(const Clock::time_point &started,
                               const OfficePreflightLimits &limits) {
    const auto hasDuplicateSheet = [](const std::vector<std::uint32_t> &sheets) {
      auto sorted = sheets;
      std::sort(sorted.begin(), sorted.end());
      return std::adjacent_find(sorted.begin(), sorted.end()) != sorted.end();
    };
    if (hasDuplicateSheet(ooxmlSheetOrder_) ||
        hasDuplicateSheet(odfSheetOrder_)) {
      return OfficePreflightCode::corruptedContainer;
    }

    const auto byRelationship = [](const WorkbookRecord &left,
                                   const WorkbookRecord &right) {
      return left.relationshipId < right.relationshipId;
    };
    std::sort(workbookSheets_.begin(), workbookSheets_.end(), byRelationship);
    std::sort(workbookTargets_.begin(), workbookTargets_.end(), byRelationship);
    for (std::size_t index = 1; index < workbookSheets_.size(); ++index) {
      if (workbookSheets_[index - 1].relationshipId ==
          workbookSheets_[index].relationshipId) {
        return OfficePreflightCode::corruptedContainer;
      }
    }
    for (std::size_t index = 1; index < workbookTargets_.size(); ++index) {
      if (workbookTargets_[index - 1].relationshipId ==
          workbookTargets_[index].relationshipId) {
        return OfficePreflightCode::corruptedContainer;
      }
    }
    std::vector<std::uint32_t> workbookTargetSheets;
    workbookTargetSheets.reserve(workbookTargets_.size());
    for (const auto &target : workbookTargets_)
      workbookTargetSheets.push_back(target.sheet);
    if (hasDuplicateSheet(workbookTargetSheets))
      return OfficePreflightCode::corruptedContainer;
    auto sheetIndex = std::size_t{0};
    auto targetIndex = std::size_t{0};
    while (sheetIndex < workbookSheets_.size() &&
           targetIndex < workbookTargets_.size()) {
      if (workbookSheets_[sheetIndex].relationshipId <
          workbookTargets_[targetIndex].relationshipId) {
        ++sheetIndex;
      } else if (workbookTargets_[targetIndex].relationshipId <
                 workbookSheets_[sheetIndex].relationshipId) {
        ++targetIndex;
      } else {
        unite(workbookSheets_[sheetIndex].sheet,
              workbookTargets_[targetIndex].sheet);
        ++sheetIndex;
        ++targetIndex;
      }
    }

    std::vector<std::uint32_t> relatedTables;
    relatedTables.reserve(tableRelationships_.size());
    for (const auto &relationship : tableRelationships_)
      relatedTables.push_back(relationship.table);
    if (hasDuplicateSheet(relatedTables))
      return OfficePreflightCode::corruptedContainer;
    for (const auto &relationship : tableRelationships_)
      unite(relationship.sheet, relationship.table);
    for (auto &table : tables_) {
      if (!table.finished ||
          std::find(relatedTables.begin(), relatedTables.end(), table.sheet) ==
              relatedTables.end()) {
        return OfficePreflightCode::corruptedContainer;
      }
      table.sheet = find(table.sheet);
    }

    for (auto &cell : formulaCells_)
      cell.sheet = find(cell.sheet);
    std::sort(formulaCells_.begin(), formulaCells_.end());
    formulaCells_.erase(
        std::unique(formulaCells_.begin(), formulaCells_.end()),
        formulaCells_.end());

    if (ooxmlSheetKeys_.size() != ooxmlSheetOrder_.size() ||
        definedNames_.size() >
            std::numeric_limits<std::uint32_t>::max() - formulaCells_.size()) {
      return OfficePreflightCode::formulaGraphLimit;
    }
    const auto definedNameKey = [](std::optional<std::uint32_t> sheet,
                                   std::string_view name) {
      return sheet ? "local:" + std::to_string(*sheet) + ":" +
              std::string(name)
                   : "global:" + std::string(name);
    };
    std::vector<ResolvedDefinedName> resolvedDefinedNames;
    resolvedDefinedNames.reserve(definedNames_.size());
    std::unordered_map<std::string, std::uint32_t> definedNameNodes;
    definedNameNodes.reserve(definedNames_.size());
    for (std::size_t index = 0; index < definedNames_.size(); ++index) {
      if ((index & 1023U) == 0 && timedOut(started, limits))
        return OfficePreflightCode::processingTimeout;
      const auto &definedName = definedNames_[index];
      std::optional<std::uint32_t> localSheet;
      std::string sourceSheet;
      if (definedName.localSheetIndex) {
        if (*definedName.localSheetIndex >= ooxmlSheetOrder_.size())
          return OfficePreflightCode::corruptedContainer;
        localSheet = find(ooxmlSheetOrder_[*definedName.localSheetIndex]);
        sourceSheet = ooxmlSheetKeys_[*definedName.localSheetIndex];
      } else if (!ooxmlSheetOrder_.empty()) {
        sourceSheet = ooxmlSheetKeys_.front();
      } else {
        sourceSheet = "ooxml-name:#defined-global";
      }
      const auto defaultSheet = localSheet
          ? *localSheet
          : !ooxmlSheetOrder_.empty()
          ? find(ooxmlSheetOrder_.front())
          : internSheet(sourceSheet).value_or(
                std::numeric_limits<std::uint32_t>::max());
      if (defaultSheet == std::numeric_limits<std::uint32_t>::max())
        return OfficePreflightCode::formulaGraphLimit;
      const auto node = static_cast<std::uint32_t>(formulaCells_.size() + index);
      if (!definedNameNodes
               .emplace(definedNameKey(localSheet, definedName.name), node)
               .second) {
        return OfficePreflightCode::corruptedContainer;
      }
      std::vector<InternedFormulaReference> references;
      std::vector<PendingSymbolicFormulaReference> symbolicReferences;
      const auto parseCode = parseAndInternReferences(
          definedName.formula, sourceSheet, FormulaDialect::ooxml, limits,
          references, symbolicReferences);
      if (parseCode != OfficePreflightCode::success)
        return parseCode;
      std::size_t symbolicBytes = 0;
      for (const auto &reference : symbolicReferences) {
        symbolicBytes += reference.name.size() + reference.selector.size() +
            reference.qualifiedSheet.size();
      }
      if (!reserve(sizeof(ResolvedDefinedName) +
                   references.size() * sizeof(InternedFormulaReference) +
                   symbolicReferences.size() *
                       sizeof(PendingSymbolicFormulaReference) +
                   symbolicBytes)) {
        return OfficePreflightCode::formulaGraphLimit;
      }
      resolvedDefinedNames.push_back(
          {definedName.name, localSheet, defaultSheet, std::move(references),
           std::move(symbolicReferences)});
    }

    const auto canonicalizeOrder = [&](std::vector<std::uint32_t> &order) {
      for (auto &sheet : order)
        sheet = find(sheet);
      order.erase(std::unique(order.begin(), order.end()), order.end());
    };
    canonicalizeOrder(ooxmlSheetOrder_);
    canonicalizeOrder(odfSheetOrder_);

    const auto resolveDefinedName = [&](std::string_view name,
                                        std::uint32_t sheet,
                                        bool allowGlobalFallback) {
      sheet = find(sheet);
      auto resolved = definedNameNodes.find(definedNameKey(sheet, name));
      if (resolved == definedNameNodes.end() && allowGlobalFallback) {
        resolved =
            definedNameNodes.find(definedNameKey(std::nullopt, name));
      }
      return resolved == definedNameNodes.end()
          ? std::optional<std::uint32_t>{}
          : std::optional<std::uint32_t>{resolved->second};
    };
    const auto resolveSymbolicName = [&](const auto &reference,
                                         std::optional<std::uint32_t> sheet,
                                         bool globalOnly) {
      if (!reference.qualifiedSheet.empty()) {
        const auto qualified = sheetIds_.find(reference.qualifiedSheet);
        if (qualified == sheetIds_.end())
          return std::optional<std::uint32_t>{};
        return resolveDefinedName(reference.name, qualified->second, false);
      }
      if (globalOnly || !sheet) {
        const auto global = definedNameNodes.find(
            definedNameKey(std::nullopt, reference.name));
        return global == definedNameNodes.end()
            ? std::optional<std::uint32_t>{}
            : std::optional<std::uint32_t>{global->second};
      }
      return resolveDefinedName(reference.name, *sheet, true);
    };

    struct ContextualNameInvocation {
      std::uint32_t source;
      FormulaAddress context;
      std::uint32_t nameIndex;
    };
    std::vector<ContextualNameInvocation> contextualInvocations;
    std::unordered_map<std::uint64_t, std::uint32_t> contextualNodes;
    const auto baseNodeCount =
        formulaCells_.size() + resolvedDefinedNames.size();
    const auto contextualKey = [](std::uint32_t source,
                                  std::uint32_t nameIndex) {
      return (static_cast<std::uint64_t>(source) << 32U) | nameIndex;
    };
    const auto enqueueContext = [&](std::uint32_t source,
                                    const FormulaAddress &context,
                                    std::uint32_t nameNode) {
      if (nameNode < formulaCells_.size() ||
          nameNode >= baseNodeCount) {
        return OfficePreflightCode::corruptedContainer;
      }
      const auto nameIndex = static_cast<std::uint32_t>(
          nameNode - formulaCells_.size());
      const auto key = contextualKey(source, nameIndex);
      if (contextualNodes.contains(key))
        return OfficePreflightCode::success;
      if (baseNodeCount + contextualInvocations.size() >=
              std::numeric_limits<std::uint32_t>::max() ||
          !reserve(sizeof(ContextualNameInvocation) + 64U)) {
        return OfficePreflightCode::formulaGraphLimit;
      }
      const auto node = static_cast<std::uint32_t>(
          baseNodeCount + contextualInvocations.size());
      contextualNodes.emplace(key, node);
      contextualInvocations.push_back({source, context, nameIndex});
      return OfficePreflightCode::success;
    };

    std::size_t contextualWork = 0;
    for (const auto &symbolic : symbolicDependencies_) {
      if (++contextualWork > kMaximumFormulaGraphWorkItems)
        return OfficePreflightCode::formulaGraphLimit;
      if (symbolic.reference.kind !=
          PendingSymbolicFormulaReference::Kind::name) {
        continue;
      }
      auto sourceAddress = symbolic.source;
      sourceAddress.sheet = find(sourceAddress.sheet);
      const auto source = std::lower_bound(
          formulaCells_.begin(), formulaCells_.end(), sourceAddress);
      if (source == formulaCells_.end() || !(*source == sourceAddress))
        return OfficePreflightCode::corruptedContainer;
      const auto sourceId =
          static_cast<std::uint32_t>(source - formulaCells_.begin());
      const auto target = resolveSymbolicName(
          symbolic.reference, sourceAddress.sheet, false);
      if (target) {
        const auto code = enqueueContext(sourceId, sourceAddress, *target);
        if (code != OfficePreflightCode::success)
          return code;
      }
    }
    for (std::size_t invocationIndex = 0;
         invocationIndex < contextualInvocations.size(); ++invocationIndex) {
      if (++contextualWork > kMaximumFormulaGraphWorkItems)
        return OfficePreflightCode::formulaGraphLimit;
      if ((invocationIndex & 1023U) == 0 && timedOut(started, limits))
        return OfficePreflightCode::processingTimeout;
      const auto invocation = contextualInvocations[invocationIndex];
      const auto &definedName =
          resolvedDefinedNames[invocation.nameIndex];
      for (const auto &symbolic : definedName.symbolicReferences) {
        if (++contextualWork > kMaximumFormulaGraphWorkItems)
          return OfficePreflightCode::formulaGraphLimit;
        if (symbolic.kind !=
            PendingSymbolicFormulaReference::Kind::name) {
          continue;
        }
        const auto target = resolveSymbolicName(
            symbolic,
            definedName.localSheet
                ? std::optional<std::uint32_t>{definedName.defaultSheet}
                : std::nullopt,
            !definedName.localSheet);
        if (target) {
          const auto code = enqueueContext(
              invocation.source, invocation.context, *target);
          if (code != OfficePreflightCode::success)
            return code;
        }
      }
    }

    const auto nodeCount = baseNodeCount + contextualInvocations.size();
    if (nodeCount == 0)
      return OfficePreflightCode::success;

    std::vector<std::pair<std::uint32_t, std::uint32_t>> edges;
    const auto appendEdge = [&](std::uint32_t source, std::uint32_t target) {
      if (source >= nodeCount || target >= nodeCount ||
          edges.size() >=
              (kMaximumFormulaGraphBytes - storedBytes_) /
                  sizeof(std::pair<std::uint32_t, std::uint32_t>)) {
        return OfficePreflightCode::formulaGraphLimit;
      }
      edges.emplace_back(source, target);
      return OfficePreflightCode::success;
    };
    std::size_t inspected = 0;
    const auto addSheetRange = [&](std::uint32_t source,
                                   std::uint32_t sheet,
                                   const FormulaDependency &dependency) {
      const FormulaAddress lower{sheet, dependency.firstRow, 0};
      auto iterator = std::lower_bound(formulaCells_.begin(),
                                       formulaCells_.end(), lower);
      for (; iterator != formulaCells_.end() && iterator->sheet == sheet &&
             iterator->row <= dependency.lastRow;
           ++iterator) {
        if (++inspected > kMaximumFormulaGraphWorkItems)
          return OfficePreflightCode::formulaGraphLimit;
        if ((inspected & 1023U) == 0 && timedOut(started, limits))
          return OfficePreflightCode::processingTimeout;
        if (iterator->column < dependency.firstColumn ||
            iterator->column > dependency.lastColumn) {
          continue;
        }
        const auto code = appendEdge(
            source, static_cast<std::uint32_t>(iterator - formulaCells_.begin()));
        if (code != OfficePreflightCode::success)
          return code;
      }
      return OfficePreflightCode::success;
    };

    const auto visitSheetSpan = [&](std::uint32_t firstSheet,
                                    std::uint32_t lastSheet,
                                    const auto &visitor) {
      if (firstSheet == lastSheet)
        return visitor(firstSheet);
      for (const auto *order : {&ooxmlSheetOrder_, &odfSheetOrder_}) {
        const auto first = std::find(order->begin(), order->end(), firstSheet);
        const auto last = std::find(order->begin(), order->end(), lastSheet);
        if (first == order->end() || last == order->end())
          continue;
        const auto begin = std::min(first, last);
        const auto end = std::max(first, last);
        for (auto iterator = begin; iterator <= end; ++iterator) {
          const auto code = visitor(*iterator);
          if (code != OfficePreflightCode::success)
            return code;
        }
        return OfficePreflightCode::success;
      }
      auto code = visitor(firstSheet);
      if (code == OfficePreflightCode::success)
        code = visitor(lastSheet);
      return code;
    };

    const auto appendStructuredReference = [&](
        std::uint32_t sourceId,
        const PendingSymbolicFormulaReference &symbolic,
        std::optional<FormulaAddress> context) {
      const OoxmlTableDefinition *table = nullptr;
      if (!symbolic.name.empty()) {
        const auto named = tableNames_.find(symbolic.name);
        if (named != tableNames_.end())
          table = &tables_[named->second];
      } else if (context) {
        for (const auto &candidate : tables_) {
          if (candidate.sheet == context->sheet &&
              context->row >= candidate.range.firstRow &&
              context->row <= candidate.range.lastRow &&
              context->column >= candidate.range.firstColumn &&
              context->column <= candidate.range.lastColumn) {
            if (table)
              return OfficePreflightCode::corruptedContainer;
            table = &candidate;
          }
        }
      }
      // Unknown explicit identifiers can be unsupported future functions;
      // implicit brackets outside a table can be external-workbook syntax.
      if (!table)
        return OfficePreflightCode::success;

      const auto selection =
          parseOoxmlStructuredSelection(symbolic.selector);
      if (!selection)
        return OfficePreflightCode::corruptedContainer;
      if (selection->scope == OoxmlStructuredSelection::Scope::thisRow &&
          !context) {
        return OfficePreflightCode::success;
      }

      auto firstColumn = table->range.firstColumn;
      auto lastColumn = table->range.lastColumn;
      if (selection->firstColumn) {
        const auto first = std::find(table->columns.begin(),
                                     table->columns.end(),
                                     *selection->firstColumn);
        const auto last = std::find(table->columns.begin(),
                                    table->columns.end(),
                                    *selection->lastColumn);
        if (first == table->columns.end() || last == table->columns.end())
          return OfficePreflightCode::corruptedContainer;
        firstColumn = table->range.firstColumn + static_cast<std::uint32_t>(
            std::min(first, last) - table->columns.begin());
        lastColumn = table->range.firstColumn + static_cast<std::uint32_t>(
            std::max(first, last) - table->columns.begin());
      }

      auto firstRow = table->range.firstRow;
      auto lastRow = table->range.lastRow;
      switch (selection->scope) {
      case OoxmlStructuredSelection::Scope::all:
        break;
      case OoxmlStructuredSelection::Scope::headers:
        if (table->headerRows == 0)
          return OfficePreflightCode::success;
        lastRow = firstRow + table->headerRows - 1U;
        break;
      case OoxmlStructuredSelection::Scope::totals:
        if (table->totalsRows == 0)
          return OfficePreflightCode::success;
        firstRow = lastRow - table->totalsRows + 1U;
        break;
      case OoxmlStructuredSelection::Scope::data:
        firstRow += table->headerRows;
        lastRow -= table->totalsRows;
        if (firstRow > lastRow)
          return OfficePreflightCode::success;
        break;
      case OoxmlStructuredSelection::Scope::thisRow:
        if (!context ||
            context->row < table->range.firstRow + table->headerRows ||
            context->row > table->range.lastRow - table->totalsRows) {
          return OfficePreflightCode::corruptedContainer;
        }
        firstRow = context->row;
        lastRow = context->row;
        break;
      }
      const FormulaDependency dependency{
          context.value_or(FormulaAddress{}), table->sheet, table->sheet,
          firstRow, lastRow, firstColumn, lastColumn};
      return addSheetRange(sourceId, table->sheet, dependency);
    };

    for (std::size_t index = 0; index < dependencies_.size(); ++index) {
      if ((index & 1023U) == 0 && timedOut(started, limits))
        return OfficePreflightCode::processingTimeout;
      auto dependency = dependencies_[index];
      dependency.source.sheet = find(dependency.source.sheet);
      dependency.firstSheet = find(dependency.firstSheet);
      dependency.lastSheet = find(dependency.lastSheet);
      const auto source = std::lower_bound(
          formulaCells_.begin(), formulaCells_.end(), dependency.source);
      if (source == formulaCells_.end() || !(*source == dependency.source))
        return OfficePreflightCode::corruptedContainer;
      const auto sourceId =
          static_cast<std::uint32_t>(source - formulaCells_.begin());
      const auto code = visitSheetSpan(
          dependency.firstSheet, dependency.lastSheet,
          [&](std::uint32_t sheet) {
            return addSheetRange(sourceId, sheet, dependency);
          });
      if (code != OfficePreflightCode::success)
        return code;
    }

    for (std::size_t nameIndex = 0;
         nameIndex < resolvedDefinedNames.size(); ++nameIndex) {
      if ((nameIndex & 1023U) == 0 && timedOut(started, limits))
        return OfficePreflightCode::processingTimeout;
      const auto sourceId = static_cast<std::uint32_t>(
          formulaCells_.size() + nameIndex);
      for (const auto &reference :
           resolvedDefinedNames[nameIndex].references) {
        const auto rectangle =
            translateFormulaCoordinate(reference.coordinate, 0, 0, limits);
        if (!rectangle)
          continue;
        const FormulaDependency dependency{
            {}, find(reference.firstSheet), find(reference.lastSheet),
            rectangle->firstRow, rectangle->lastRow, rectangle->firstColumn,
            rectangle->lastColumn};
        const auto code = visitSheetSpan(
            dependency.firstSheet, dependency.lastSheet,
            [&](std::uint32_t sheet) {
              return addSheetRange(sourceId, sheet, dependency);
            });
        if (code != OfficePreflightCode::success)
          return code;
      }
    }

    for (std::size_t index = 0; index < symbolicDependencies_.size(); ++index) {
      if ((index & 1023U) == 0 && timedOut(started, limits))
        return OfficePreflightCode::processingTimeout;
      const auto &symbolic = symbolicDependencies_[index];
      auto sourceAddress = symbolic.source;
      sourceAddress.sheet = find(sourceAddress.sheet);
      const auto source = std::lower_bound(
          formulaCells_.begin(), formulaCells_.end(), sourceAddress);
      if (source == formulaCells_.end() || !(*source == sourceAddress))
        return OfficePreflightCode::corruptedContainer;
      const auto sourceId =
          static_cast<std::uint32_t>(source - formulaCells_.begin());
      if (symbolic.reference.kind ==
          PendingSymbolicFormulaReference::Kind::name) {
        const auto target = resolveSymbolicName(
            symbolic.reference, sourceAddress.sheet, false);
        if (target) {
          auto code = appendEdge(sourceId, *target);
          if (code != OfficePreflightCode::success)
            return code;
          const auto nameIndex = static_cast<std::uint32_t>(
              *target - formulaCells_.size());
          const auto contextual = contextualNodes.find(
              contextualKey(sourceId, nameIndex));
          if (contextual == contextualNodes.end())
            return OfficePreflightCode::corruptedContainer;
          code = appendEdge(sourceId, contextual->second);
          if (code != OfficePreflightCode::success)
            return code;
        }
        continue;
      }
      const auto code = appendStructuredReference(
          sourceId, symbolic.reference, sourceAddress);
      if (code != OfficePreflightCode::success)
        return code;
    }

    for (std::size_t nameIndex = 0;
         nameIndex < resolvedDefinedNames.size(); ++nameIndex) {
      if ((nameIndex & 1023U) == 0 && timedOut(started, limits))
        return OfficePreflightCode::processingTimeout;
      const auto &definedName = resolvedDefinedNames[nameIndex];
      const auto sourceId = static_cast<std::uint32_t>(
          formulaCells_.size() + nameIndex);
      for (const auto &symbolic : definedName.symbolicReferences) {
        if (symbolic.kind == PendingSymbolicFormulaReference::Kind::name) {
          const auto target = resolveSymbolicName(
              symbolic,
              definedName.localSheet
                  ? std::optional<std::uint32_t>{definedName.defaultSheet}
                  : std::nullopt,
              !definedName.localSheet);
          if (target) {
            const auto code = appendEdge(sourceId, *target);
            if (code != OfficePreflightCode::success)
              return code;
          }
          continue;
        }
        const auto code = appendStructuredReference(
            sourceId, symbolic, std::nullopt);
        if (code != OfficePreflightCode::success)
          return code;
      }
    }

    for (std::size_t invocationIndex = 0;
         invocationIndex < contextualInvocations.size(); ++invocationIndex) {
      if ((invocationIndex & 1023U) == 0 && timedOut(started, limits))
        return OfficePreflightCode::processingTimeout;
      const auto &invocation = contextualInvocations[invocationIndex];
      const auto &definedName =
          resolvedDefinedNames[invocation.nameIndex];
      const auto sourceId = static_cast<std::uint32_t>(
          baseNodeCount + invocationIndex);

      for (const auto &reference : definedName.references) {
        const auto rectangle =
            translateFormulaCoordinate(reference.coordinate, 0, 0, limits);
        if (!rectangle)
          continue;
        const FormulaDependency dependency{
            invocation.context, find(reference.firstSheet),
            find(reference.lastSheet), rectangle->firstRow,
            rectangle->lastRow, rectangle->firstColumn,
            rectangle->lastColumn};
        const auto code = visitSheetSpan(
            dependency.firstSheet, dependency.lastSheet,
            [&](std::uint32_t sheet) {
              return addSheetRange(sourceId, sheet, dependency);
            });
        if (code != OfficePreflightCode::success)
          return code;
      }

      for (const auto &symbolic : definedName.symbolicReferences) {
        if (symbolic.kind == PendingSymbolicFormulaReference::Kind::name) {
          const auto target = resolveSymbolicName(
              symbolic,
              definedName.localSheet
                  ? std::optional<std::uint32_t>{definedName.defaultSheet}
                  : std::nullopt,
              !definedName.localSheet);
          if (!target)
            continue;
          const auto targetNameIndex = static_cast<std::uint32_t>(
              *target - formulaCells_.size());
          const auto contextual = contextualNodes.find(
              contextualKey(invocation.source, targetNameIndex));
          if (contextual == contextualNodes.end())
            return OfficePreflightCode::corruptedContainer;
          const auto code = appendEdge(sourceId, contextual->second);
          if (code != OfficePreflightCode::success)
            return code;
          continue;
        }
        const auto code = appendStructuredReference(
            sourceId, symbolic, invocation.context);
        if (code != OfficePreflightCode::success)
          return code;
      }
    }

    std::sort(edges.begin(), edges.end());
    edges.erase(std::unique(edges.begin(), edges.end()), edges.end());
    std::vector<std::uint32_t> outCounts(nodeCount, 0);
    std::vector<std::uint32_t> indegree(nodeCount, 0);
    for (const auto &[source, target] : edges) {
      if (outCounts[source] == std::numeric_limits<std::uint32_t>::max() ||
          indegree[target] == std::numeric_limits<std::uint32_t>::max()) {
        return OfficePreflightCode::formulaGraphLimit;
      }
      ++outCounts[source];
      ++indegree[target];
    }
    std::vector<std::size_t> offsets(nodeCount + 1, 0);
    for (std::size_t index = 0; index < outCounts.size(); ++index)
      offsets[index + 1] = offsets[index] + outCounts[index];
    auto cursors = offsets;
    std::vector<std::uint32_t> targets(edges.size(), 0);
    for (const auto &[source, target] : edges)
      targets[cursors[source]++] = target;

    std::vector<std::uint32_t> queue;
    queue.reserve(nodeCount);
    std::vector<std::uint32_t> depth(nodeCount, 1);
    for (std::uint32_t node = 0; node < indegree.size(); ++node) {
      if (indegree[node] == 0)
        queue.push_back(node);
    }
    std::uint32_t maximumDepth = nodeCount == 0 ? 0 : 1;
    std::size_t visited = 0;
    for (std::size_t queueIndex = 0; queueIndex < queue.size(); ++queueIndex) {
      if ((queueIndex & 1023U) == 0 && timedOut(started, limits))
        return OfficePreflightCode::processingTimeout;
      const auto source = queue[queueIndex];
      ++visited;
      for (auto edgeIndex = offsets[source]; edgeIndex < offsets[source + 1];
           ++edgeIndex) {
        const auto target = targets[edgeIndex];
        if (depth[source] < std::numeric_limits<std::uint32_t>::max()) {
          depth[target] = std::max(depth[target], depth[source] + 1);
          maximumDepth = std::max(maximumDepth, depth[target]);
        }
        if (--indegree[target] == 0)
          queue.push_back(target);
      }
    }
    if (visited != nodeCount)
      return OfficePreflightCode::formulaCycle;
    return maximumDepth > limits.maxFormulaDepth
        ? OfficePreflightCode::formulaDepthLimit
        : OfficePreflightCode::success;
  }

private:
  struct WorkbookRecord {
    std::string relationshipId;
    std::uint32_t sheet;
  };

  struct SharedFormulaGroup {
    bool hasMaster{false};
    FormulaAddress master{};
    FormulaRectangle range{};
    std::vector<InternedFormulaReference> references;
    std::vector<PendingSymbolicFormulaReference> symbolicReferences;
    std::vector<FormulaAddress> pendingFollowers;
  };

  struct ResolvedDefinedName {
    std::string name;
    std::optional<std::uint32_t> localSheet;
    std::uint32_t defaultSheet;
    std::vector<InternedFormulaReference> references;
    std::vector<PendingSymbolicFormulaReference> symbolicReferences;
  };

  OfficePreflightCode parseAndInternReferences(
      std::string_view formula, std::string_view sourceSheet,
      FormulaDialect dialect, const OfficePreflightLimits &limits,
      std::vector<InternedFormulaReference> &interned,
      std::vector<PendingSymbolicFormulaReference> &symbolic) {
    std::vector<PendingFormulaReference> references;
    OfficePreflightCode parseCode;
    if (dialect == FormulaDialect::ooxml) {
      parseCode = parseOoxmlFormulaReferences(
          formula, sourceSheet, limits, references, symbolic);
    } else {
      parseCode = parseOdfFormulaReferences(
          formula, sourceSheet, limits, references);
    }
    if (parseCode != OfficePreflightCode::success)
      return parseCode;
    interned.reserve(references.size());
    for (const auto &reference : references) {
      const auto firstSheet = internSheet(reference.firstSheet);
      const auto lastSheet = internSheet(reference.lastSheet);
      if (!firstSheet || !lastSheet)
        return OfficePreflightCode::formulaGraphLimit;
      interned.push_back(
          {*firstSheet, *lastSheet, reference.coordinate});
    }
    return OfficePreflightCode::success;
  }

  OfficePreflightCode appendFormula(
      const FormulaAddress &source,
      const std::vector<InternedFormulaReference> &references,
      const std::vector<PendingSymbolicFormulaReference> &symbolicReferences,
      std::int64_t rowOffset, std::int64_t columnOffset,
      bool translateRelativeReferences, const OfficePreflightLimits &limits,
      const Clock::time_point &started) {
    if (!reserve(sizeof(FormulaAddress)))
      return OfficePreflightCode::formulaGraphLimit;
    formulaCells_.push_back(source);
    for (std::size_t index = 0; index < references.size(); ++index) {
      if ((index & 1023U) == 0 && timedOut(started, limits))
        return OfficePreflightCode::processingTimeout;
      const auto &reference = references[index];
      const auto rectangle = translateFormulaCoordinate(
          reference.coordinate, translateRelativeReferences ? rowOffset : 0,
          translateRelativeReferences ? columnOffset : 0, limits);
      if (!rectangle)
        continue;
      if (!reserve(sizeof(FormulaDependency)))
        return OfficePreflightCode::formulaGraphLimit;
      dependencies_.push_back(
          {source, reference.firstSheet, reference.lastSheet,
           rectangle->firstRow, rectangle->lastRow, rectangle->firstColumn,
           rectangle->lastColumn});
    }
    for (const auto &reference : symbolicReferences) {
      if (!reserve(sizeof(SymbolicFormulaDependency) + reference.name.size() +
                   reference.selector.size() +
                   reference.qualifiedSheet.size())) {
        return OfficePreflightCode::formulaGraphLimit;
      }
      symbolicDependencies_.push_back({source, reference});
    }
    return OfficePreflightCode::success;
  }

  OfficePreflightCode appendSharedFollower(
      const SharedFormulaGroup &group, const FormulaAddress &follower,
      const OfficePreflightLimits &limits, const Clock::time_point &started) {
    if (follower.row < group.range.firstRow ||
        follower.row > group.range.lastRow ||
        follower.column < group.range.firstColumn ||
        follower.column > group.range.lastColumn) {
      return OfficePreflightCode::corruptedContainer;
    }
    const auto rowOffset = static_cast<std::int64_t>(follower.row) -
        static_cast<std::int64_t>(group.master.row);
    const auto columnOffset = static_cast<std::int64_t>(follower.column) -
        static_cast<std::int64_t>(group.master.column);
    return appendFormula(follower, group.references, group.symbolicReferences,
                         rowOffset, columnOffset, true, limits, started);
  }

  bool reserve(std::size_t bytes) {
    if (bytes > kMaximumFormulaGraphBytes - storedBytes_)
      return false;
    storedBytes_ += bytes;
    return true;
  }

  std::optional<std::uint32_t> internSheet(std::string value) {
    if (const auto existing = sheetIds_.find(value); existing != sheetIds_.end())
      return existing->second;
    if (value.empty() || value.size() > kMaximumRelationshipPathBytes ||
        sheetParents_.size() >= std::numeric_limits<std::uint32_t>::max() ||
        !reserve(value.size() + sizeof(std::uint32_t) * 2U + 64U)) {
      return std::nullopt;
    }
    const auto identifier = static_cast<std::uint32_t>(sheetParents_.size());
    sheetParents_.push_back(identifier);
    sheetIds_.emplace(std::move(value), identifier);
    return identifier;
  }

  std::uint32_t find(std::uint32_t sheet) {
    auto root = sheet;
    while (sheetParents_[root] != root)
      root = sheetParents_[root];
    while (sheetParents_[sheet] != sheet) {
      const auto parent = sheetParents_[sheet];
      sheetParents_[sheet] = root;
      sheet = parent;
    }
    return root;
  }

  void unite(std::uint32_t left, std::uint32_t right) {
    left = find(left);
    right = find(right);
    if (left != right)
      sheetParents_[left] = right;
  }

  std::size_t storedBytes_{0};
  std::unordered_map<std::string, std::uint32_t> sheetIds_;
  std::vector<std::uint32_t> sheetParents_;
  std::vector<WorkbookRecord> workbookSheets_;
  std::vector<WorkbookRecord> workbookTargets_;
  std::vector<OoxmlTableRelationship> tableRelationships_;
  std::vector<OoxmlTableDefinition> tables_;
  std::unordered_map<std::string, std::size_t> tablePaths_;
  std::unordered_map<std::string, std::size_t> tableNames_;
  std::vector<OoxmlDefinedName> definedNames_;
  std::vector<std::uint32_t> ooxmlSheetOrder_;
  std::vector<std::string> ooxmlSheetKeys_;
  std::vector<std::uint32_t> odfSheetOrder_;
  std::unordered_map<std::uint64_t, SharedFormulaGroup> sharedFormulaGroups_;
  std::vector<FormulaAddress> formulaCells_;
  std::vector<FormulaDependency> dependencies_;
  std::vector<SymbolicFormulaDependency> symbolicDependencies_;
};

class XmlAnalyzer {
public:
  XmlAnalyzer(std::string path, const OfficePreflightLimits &limits,
              OfficePreflightResult &result,
              RelationshipGraph &relationshipGraph, FormulaGraph &formulaGraph,
              const Clock::time_point &started)
      : path_(std::move(path)), limits_(limits), result_(result),
        relationshipGraph_(relationshipGraph),
        formulaGraph_(formulaGraph), started_(started),
        relationshipFile_(endsWith(path_, ".rels")),
        sharedStringsFile_(endsWith(path_, "/sharedstrings.xml")),
        stylesFile_(endsWith(path_, "/styles.xml") || path_ == "styles.xml"),
        workbookFile_(path_ == "xl/workbook.xml"),
        workbookRelationshipsFile_(path_ == "xl/_rels/workbook.xml.rels"),
        worksheetFile_(path_.find("xl/worksheets/") == 0 &&
                       endsWith(path_, ".xml")),
        tableFile_(path_.find("xl/tables/") == 0 &&
                   endsWith(path_, ".xml")),
        openDocumentContent_(path_ == "content.xml"),
        ooxmlSheetKey_(worksheetFile_ ? "ooxml-path:" + path_ : "") {}

  OfficePreflightCode feed(std::span<const std::uint8_t> bytes) {
    for (const auto byte : bytes) {
      if (!encodingChecked_) {
        prefix_.push_back(static_cast<char>(byte));
        if (prefix_.size() == 2) {
          encodingChecked_ = true;
          if ((static_cast<unsigned char>(prefix_[0]) == 0xffU &&
               static_cast<unsigned char>(prefix_[1]) == 0xfeU) ||
              (static_cast<unsigned char>(prefix_[0]) == 0xfeU &&
               static_cast<unsigned char>(prefix_[1]) == 0xffU)) {
            return OfficePreflightCode::corruptedContainer;
          }
          for (const auto prefixByte : prefix_) {
            const auto code = consume(prefixByte);
            if (code != OfficePreflightCode::success)
              return code;
          }
          prefix_.clear();
        }
      } else {
        const auto code = consume(static_cast<char>(byte));
        if (code != OfficePreflightCode::success)
          return code;
      }
    }
    return OfficePreflightCode::success;
  }

  OfficePreflightCode finish() {
    if (!encodingChecked_) {
      encodingChecked_ = true;
      for (const auto byte : prefix_) {
        const auto code = consume(byte);
        if (code != OfficePreflightCode::success)
          return code;
      }
    }
    if (state_ != State::text || !elementStack_.empty() || formulaActive_)
      return OfficePreflightCode::corruptedContainer;
    if (worksheetFile_) {
      const auto code = formulaGraph_.finishOoxmlSheet(ooxmlSheetKey_);
      if (code != OfficePreflightCode::success)
        return code;
    }
    if (tableFile_) {
      const auto code = formulaGraph_.finishOoxmlTable(path_);
      if (code != OfficePreflightCode::success)
        return code;
    }
    return OfficePreflightCode::success;
  }

private:
  enum class State { text, tag, comment, cdata, processingInstruction };
  enum class OoxmlFormulaKind { normal, shared, array, dataTable };
  enum class FormulaCaptureSource {
    ignored,
    worksheet,
    tableCalculated,
    tableTotals,
    definedName,
  };

  OfficePreflightCode dispatchOoxmlFormula() {
    if (formulaCaptureSource_ == FormulaCaptureSource::ignored)
      return OfficePreflightCode::success;
    if (formulaCaptureSource_ == FormulaCaptureSource::definedName) {
      if (!workbookFile_ || definedName_.empty())
        return OfficePreflightCode::corruptedContainer;
      return formulaGraph_.addOoxmlDefinedName(
          definedName_, definedNameLocalSheetIndex_, formulaText_);
    }
    if (formulaCaptureSource_ == FormulaCaptureSource::tableCalculated ||
        formulaCaptureSource_ == FormulaCaptureSource::tableTotals) {
      if (!tableFile_ || !tableRange_ || !currentTableColumn_ ||
          trimAscii(formulaText_).empty()) {
        return OfficePreflightCode::corruptedContainer;
      }
      std::uint32_t firstRow = 0;
      std::uint32_t rowCount = 0;
      if (formulaCaptureSource_ == FormulaCaptureSource::tableCalculated) {
        firstRow = tableRange_->firstRow + tableHeaderRows_;
        const auto lastRow = tableRange_->lastRow - tableTotalsRows_;
        if (firstRow > lastRow)
          return OfficePreflightCode::corruptedContainer;
        rowCount = lastRow - firstRow + 1U;
      } else {
        if (tableTotalsRows_ == 0)
          return OfficePreflightCode::corruptedContainer;
        firstRow = tableRange_->lastRow - tableTotalsRows_ + 1U;
        rowCount = tableTotalsRows_;
      }
      return formulaGraph_.addRepeatedFormula(
          "ooxml-table:" + lowerAscii(path_), firstRow, rowCount,
          *currentTableColumn_, 1, formulaText_, FormulaDialect::ooxml,
          limits_, started_);
    }
    if (!worksheetFile_ || !formulaCell_)
      return OfficePreflightCode::corruptedContainer;
    const auto [row, column] = *formulaCell_;
    switch (formulaKind_) {
    case OoxmlFormulaKind::normal:
      return formulaGraph_.addFormula(
          ooxmlSheetKey_, row, column, formulaText_, FormulaDialect::ooxml,
          limits_, started_);
    case OoxmlFormulaKind::shared:
      if (!formulaSharedIndex_)
        return OfficePreflightCode::corruptedContainer;
      return formulaGraph_.addSharedOoxmlFormula(
          ooxmlSheetKey_, row, column, *formulaSharedIndex_, formulaRange_,
          formulaText_, limits_, started_);
    case OoxmlFormulaKind::array:
      if (!formulaRange_ || trimAscii(formulaText_).empty())
        return OfficePreflightCode::corruptedContainer;
      return formulaGraph_.addArrayFormula(
          ooxmlSheetKey_, row, column, *formulaRange_, formulaText_,
          FormulaDialect::ooxml, limits_, started_);
    case OoxmlFormulaKind::dataTable:
      if (!formulaRange_)
        return OfficePreflightCode::corruptedContainer;
      return formulaGraph_.addArrayFormula(
          ooxmlSheetKey_, row, column, *formulaRange_, formulaText_,
          FormulaDialect::ooxml, limits_, started_);
    }
    return OfficePreflightCode::corruptedContainer;
  }

  void resetOoxmlFormula() {
    formulaText_.clear();
    formulaActive_ = false;
    formulaCell_.reset();
    formulaKind_ = OoxmlFormulaKind::normal;
    formulaSharedIndex_.reset();
    formulaRange_.reset();
    formulaCaptureSource_ = FormulaCaptureSource::ignored;
    formulaElement_.clear();
    definedName_.clear();
    definedNameLocalSheetIndex_.reset();
  }

  OfficePreflightCode processProcessingInstruction() {
    if (tag_.size() < 2 || !endsWith(tag_, "?>"))
      return OfficePreflightCode::corruptedContainer;
    const auto instruction = trimAscii(
        std::string_view(tag_).substr(0, tag_.size() - 2));
    const auto targetEnd = instruction.find_first_of(" \t\r\n");
    const auto target = instruction.substr(0, targetEnd);
    if (target != "xml")
      return OfficePreflightCode::success;
    if (targetEnd == std::string_view::npos)
      return OfficePreflightCode::corruptedContainer;
    const auto attributes = instruction.substr(targetEnd + 1);
    const auto encoding = attributeValue(attributes, "encoding");
    if (encoding && lowerAscii(trimAscii(*encoding)) != "utf-8")
      return OfficePreflightCode::corruptedContainer;
    return OfficePreflightCode::success;
  }

  OfficePreflightCode consume(char byte) {
    switch (state_) {
    case State::text:
      if (byte == '<') {
        tag_.assign(1, byte);
        state_ = State::tag;
      } else if (formulaActive_) {
        formulaText_.push_back(byte);
        if (formulaText_.size() > kMaximumXmlTagBytes)
          return OfficePreflightCode::formulaDepthLimit;
      }
      return OfficePreflightCode::success;
    case State::comment:
      rolling_.push_back(byte);
      if (rolling_.size() > 3)
        rolling_.erase(rolling_.begin());
      if (rolling_ == "-->") {
        rolling_.clear();
        state_ = State::text;
      }
      return OfficePreflightCode::success;
    case State::cdata:
      rolling_.push_back(byte);
      if (rolling_.size() > 3)
        rolling_.erase(rolling_.begin());
      if (rolling_ == "]]>") {
        rolling_.clear();
        state_ = State::text;
      } else if (formulaActive_) {
        formulaText_.push_back(byte);
        if (formulaText_.size() > kMaximumXmlTagBytes)
          return OfficePreflightCode::formulaDepthLimit;
      }
      return OfficePreflightCode::success;
    case State::processingInstruction:
      tag_.push_back(byte);
      if (tag_.size() > kMaximumXmlTagBytes)
        return OfficePreflightCode::corruptedContainer;
      if (endsWith(tag_, "?>")) {
        const auto code = processProcessingInstruction();
        tag_.clear();
        state_ = State::text;
        return code;
      }
      return OfficePreflightCode::success;
    case State::tag:
      tag_.push_back(byte);
      if (tag_.size() > kMaximumXmlTagBytes)
        return OfficePreflightCode::corruptedContainer;
      if (tag_ == "<!--") {
        tag_.clear();
        state_ = State::comment;
        return OfficePreflightCode::success;
      }
      if (tag_ == "<![CDATA[") {
        tag_.clear();
        state_ = State::cdata;
        return OfficePreflightCode::success;
      }
      if (tag_ == "<?") {
        tag_.clear();
        state_ = State::processingInstruction;
        return OfficePreflightCode::success;
      }
      if (tag_.size() >= 9) {
        const auto lowerPrefix = lowerAscii(
            std::string_view(tag_).substr(0, std::min<std::size_t>(10, tag_.size())));
        if (lowerPrefix.find("<!doctype") == 0 ||
            lowerPrefix.find("<!entity") == 0) {
          return OfficePreflightCode::externalEntity;
        }
      }
      if (byte == '>') {
        state_ = State::text;
        return processTag();
      }
      return OfficePreflightCode::success;
    }
    return OfficePreflightCode::corruptedContainer;
  }

  OfficePreflightCode increment(std::uint32_t &value, std::uint32_t limit,
                                OfficePreflightCode code) {
    if (value == std::numeric_limits<std::uint32_t>::max() || ++value > limit)
      return code;
    return OfficePreflightCode::success;
  }

  OfficePreflightCode incrementBy(std::uint32_t &value, std::uint64_t count,
                                  std::uint32_t limit,
                                  OfficePreflightCode code) {
    if (count > limit || value > limit - count)
      return code;
    value += static_cast<std::uint32_t>(count);
    return OfficePreflightCode::success;
  }

  OfficePreflightCode processTag() {
    if (tag_.size() < 3)
      return OfficePreflightCode::corruptedContainer;
    std::string completeTag;
    completeTag.swap(tag_);
    auto inner = trimAscii(
        std::string_view(completeTag).substr(1, completeTag.size() - 2));
    if (inner.empty())
      return OfficePreflightCode::corruptedContainer;
    if (inner.front() == '!')
      return OfficePreflightCode::corruptedContainer;
    const bool closing = inner.front() == '/';
    if (closing) {
      inner.remove_prefix(1);
      inner = trimAscii(inner);
    }
    const bool selfClosing = !closing && !inner.empty() && inner.back() == '/';
    if (selfClosing) {
      inner.remove_suffix(1);
      inner = trimAscii(inner);
    }
    const auto nameEnd = inner.find_first_of(" \t\r\n/");
    const auto qualifiedName = lowerAscii(inner.substr(0, nameEnd));
    const auto name = std::string(localName(qualifiedName));
    if (name.empty())
      return OfficePreflightCode::corruptedContainer;

    if (closing) {
      if (elementStack_.empty() || elementStack_.back() != name)
        return OfficePreflightCode::corruptedContainer;
      elementStack_.pop_back();
      if (formulaActive_ && name == formulaElement_) {
        if (formulaDepth(formulaText_) > limits_.maxFormulaDepth)
          return OfficePreflightCode::formulaDepthLimit;
        const auto code = dispatchOoxmlFormula();
        resetOoxmlFormula();
        if (code != OfficePreflightCode::success)
          return code;
      }
      if (worksheetFile_ && name == "c")
        currentCell_.reset();
      if (tableFile_ && name == "tablecolumn")
        currentTableColumn_.reset();
      return OfficePreflightCode::success;
    }

    if (!selfClosing) {
      elementStack_.push_back(name);
      if (elementStack_.size() > limits_.maxXmlDepth)
        return OfficePreflightCode::xmlDepthLimit;
    }

    const auto attributes = nameEnd == std::string_view::npos
        ? std::string_view{}
        : inner.substr(nameEnd + 1);

    OfficePreflightCode code = OfficePreflightCode::success;
    if (relationshipFile_ && name == "relationship") {
      code = increment(result_.relationshipCount, limits_.maxRelationshipCount,
                       OfficePreflightCode::relationshipLimit);
      if (code == OfficePreflightCode::success) {
        const auto target = attributeValue(attributes, "Target");
        const auto type = attributeValue(attributes, "Type");
        const auto identifier = attributeValue(attributes, "Id");
        const auto targetMode = attributeValue(attributes, "TargetMode");
        if (!target || !type || !identifier)
          return OfficePreflightCode::corruptedContainer;
        const auto mode = targetMode ? lowerAscii(trimAscii(*targetMode)) : "internal";
        if (mode != "external" && mode != "internal")
          return OfficePreflightCode::corruptedContainer;
        const auto relationshipType = lowerAscii(trimAscii(*type));
        if (mode == "external") {
          // relationshipCount already bounded this entry, so the subset count
          // cannot overflow. External targets are inventoried but never
          // normalized, opened, or added to the traversal graph.
          ++result_.externalRelationshipCount;
        }
        if (mode == "internal" && !endsWith(relationshipType, "/hyperlink")) {
          const auto source = relationshipSource(path_);
          if (!source)
            return OfficePreflightCode::corruptedContainer;
          std::string normalizedTarget;
          const auto kind = normalizeRelationshipTarget(
              *source, *target, normalizedTarget);
          if (kind == RelationshipTargetKind::invalid)
            return OfficePreflightCode::corruptedContainer;
          if (kind == RelationshipTargetKind::internal) {
            if (!isPresentationBackReference(
                    *source, normalizedTarget, relationshipType)) {
              code = relationshipGraph_.add(*source, normalizedTarget);
            }
            if (code == OfficePreflightCode::success &&
                workbookRelationshipsFile_ &&
                endsWith(relationshipType, "/worksheet")) {
              code = formulaGraph_.addWorkbookRelationship(
                  *identifier, normalizedTarget);
            } else if (code == OfficePreflightCode::success &&
                       endsWith(relationshipType, "/table")) {
              code = formulaGraph_.addOoxmlTableRelationship(
                  *source, normalizedTarget);
            }
          }
        }
      }
    } else if (sharedStringsFile_ && name == "si") {
      code = increment(result_.sharedStringCount, limits_.maxSharedStringCount,
                       OfficePreflightCode::sharedStringLimit);
    }
    if (code != OfficePreflightCode::success)
      return code;

    if (stylesFile_ && (name == "xf" || name == "dxf" ||
                        name == "cellstyle" || name == "style" ||
                        name == "default-style" || name == "page-layout")) {
      code = increment(result_.styleCount, limits_.maxStyleCount,
                       OfficePreflightCode::styleLimit);
      if (code != OfficePreflightCode::success)
        return code;
    }

    if (name == "f" || (workbookFile_ && name == "definedname") ||
        (tableFile_ && (name == "calculatedcolumnformula" ||
                        name == "totalsrowformula"))) {
      if (formulaActive_)
        return OfficePreflightCode::corruptedContainer;
      formulaElement_ = name;
      formulaCaptureSource_ = name == "calculatedcolumnformula"
          ? FormulaCaptureSource::tableCalculated
          : name == "totalsrowformula"
          ? FormulaCaptureSource::tableTotals
          : name == "definedname"
          ? FormulaCaptureSource::definedName
          : worksheetFile_ ? FormulaCaptureSource::worksheet
                           : FormulaCaptureSource::ignored;
      formulaKind_ = OoxmlFormulaKind::normal;
      formulaSharedIndex_.reset();
      formulaRange_.reset();
      definedName_.clear();
      definedNameLocalSheetIndex_.reset();
      if (formulaCaptureSource_ == FormulaCaptureSource::definedName) {
        const auto definedName = attributeValue(attributes, "name");
        if (!definedName)
          return OfficePreflightCode::corruptedContainer;
        definedName_ = std::string(trimAscii(*definedName));
        const auto localSheet = attributeValue(attributes, "localSheetId");
        if (localSheet) {
          definedNameLocalSheetIndex_ =
              unsignedInteger32(trimAscii(*localSheet));
          if (!definedNameLocalSheetIndex_)
            return OfficePreflightCode::corruptedContainer;
        }
      }
      if (worksheetFile_) {
        if (!currentCell_)
          return OfficePreflightCode::corruptedContainer;
        const auto typeAttribute = attributeValue(attributes, "t");
        const auto type = typeAttribute
            ? lowerAscii(trimAscii(*typeAttribute))
            : std::string{"normal"};
        if (type == "shared") {
          formulaKind_ = OoxmlFormulaKind::shared;
        } else if (type == "array") {
          formulaKind_ = OoxmlFormulaKind::array;
        } else if (type == "datatable") {
          formulaKind_ = OoxmlFormulaKind::dataTable;
        } else if (type != "normal") {
          return OfficePreflightCode::corruptedContainer;
        }

        const auto sharedIndex = attributeValue(attributes, "si");
        if (sharedIndex) {
          formulaSharedIndex_ = unsignedInteger32(trimAscii(*sharedIndex));
          if (!formulaSharedIndex_)
            return OfficePreflightCode::corruptedContainer;
        }
        const auto range = attributeValue(attributes, "ref");
        if (range) {
          formulaRange_ = formulaCellRange(*range, limits_);
          if (!formulaRange_)
            return OfficePreflightCode::worksheetDimensionLimit;
        }
        if ((formulaKind_ == OoxmlFormulaKind::shared) !=
                formulaSharedIndex_.has_value() ||
            ((formulaKind_ == OoxmlFormulaKind::array ||
              formulaKind_ == OoxmlFormulaKind::dataTable) &&
             !formulaRange_) ||
            (formulaKind_ == OoxmlFormulaKind::normal && formulaRange_)) {
          return OfficePreflightCode::corruptedContainer;
        }
      }

      std::uint64_t formulaCount = 1;
      if (worksheetFile_ && formulaRange_ &&
          (formulaKind_ == OoxmlFormulaKind::array ||
           formulaKind_ == OoxmlFormulaKind::dataTable)) {
        formulaCount =
            (static_cast<std::uint64_t>(formulaRange_->lastRow) -
             formulaRange_->firstRow + 1U) *
            (static_cast<std::uint64_t>(formulaRange_->lastColumn) -
             formulaRange_->firstColumn + 1U);
      } else if (formulaCaptureSource_ ==
                 FormulaCaptureSource::tableCalculated) {
        if (!tableRange_ || !currentTableColumn_)
          return OfficePreflightCode::corruptedContainer;
        const auto firstRow = tableRange_->firstRow + tableHeaderRows_;
        const auto lastRow = tableRange_->lastRow - tableTotalsRows_;
        if (firstRow > lastRow)
          return OfficePreflightCode::corruptedContainer;
        formulaCount = lastRow - firstRow + 1U;
      } else if (formulaCaptureSource_ == FormulaCaptureSource::tableTotals) {
        if (!tableRange_ || !currentTableColumn_ || tableTotalsRows_ == 0)
          return OfficePreflightCode::corruptedContainer;
        formulaCount = tableTotalsRows_;
      }
      code = incrementBy(result_.formulaCount, formulaCount,
                         limits_.maxFormulaCount,
                         OfficePreflightCode::formulaLimit);
      if (code != OfficePreflightCode::success)
        return code;
      formulaActive_ = !selfClosing;
      formulaText_.clear();
      formulaCell_ = currentCell_;
      if (selfClosing) {
        code = dispatchOoxmlFormula();
        resetOoxmlFormula();
        if (code != OfficePreflightCode::success)
          return code;
      }
    }
    if (worksheetFile_) {
      if (name == "row") {
        if (const auto row = attributeValue(attributes, "r")) {
          const auto parsed = positiveInteger(*row);
          if (!parsed || *parsed > limits_.maxRowCount)
            return OfficePreflightCode::worksheetDimensionLimit;
        }
      } else if (name == "c") {
        if (result_.populatedCellCount ==
                std::numeric_limits<std::uint64_t>::max() ||
            ++result_.populatedCellCount > limits_.maxPopulatedCellCount) {
          return OfficePreflightCode::populatedCellLimit;
        }
        if (const auto reference = attributeValue(attributes, "r")) {
          const auto parsed = cellReference(*reference);
          if (!parsed || parsed->first > limits_.maxRowCount ||
              parsed->second > limits_.maxColumnCount) {
            return OfficePreflightCode::worksheetDimensionLimit;
          }
          currentCell_ = *parsed;
        } else {
          currentCell_.reset();
        }
      }
    }

    if (workbookFile_ && name == "sheet") {
      const auto sheetName = attributeValue(attributes, "name");
      const auto relationshipId = attributeValue(attributes, "id");
      if (!sheetName || !relationshipId)
        return OfficePreflightCode::corruptedContainer;
      code = formulaGraph_.addWorkbookSheet(*sheetName, *relationshipId);
      if (code != OfficePreflightCode::success)
        return code;
    }

    if (tableFile_) {
      if (name == "table") {
        if (tableRegistered_)
          return OfficePreflightCode::corruptedContainer;
        const auto tableName = attributeValue(attributes, "name");
        const auto displayName = attributeValue(attributes, "displayName");
        const auto reference = attributeValue(attributes, "ref");
        if (!tableName || !displayName || !reference)
          return OfficePreflightCode::corruptedContainer;
        const auto range = formulaCellRange(*reference, limits_);
        if (!range)
          return OfficePreflightCode::worksheetDimensionLimit;
        const auto headerAttribute = attributeValue(attributes, "headerRowCount");
        const auto totalsAttribute = attributeValue(attributes, "totalsRowCount");
        const auto headerRows = headerAttribute
            ? unsignedInteger32(trimAscii(*headerAttribute))
            : std::optional<std::uint32_t>{1};
        const auto totalsRows = totalsAttribute
            ? unsignedInteger32(trimAscii(*totalsAttribute))
            : std::optional<std::uint32_t>{0};
        if (!headerRows || !totalsRows)
          return OfficePreflightCode::corruptedContainer;
        code = formulaGraph_.registerOoxmlTable(
            path_, *tableName, *displayName, *range, *headerRows, *totalsRows);
        if (code != OfficePreflightCode::success)
          return code;
        tableRegistered_ = true;
        tableRange_ = *range;
        tableHeaderRows_ = *headerRows;
        tableTotalsRows_ = *totalsRows;
      } else if (name == "tablecolumn") {
        if (!tableRegistered_)
          return OfficePreflightCode::corruptedContainer;
        const auto columnName = attributeValue(attributes, "name");
        if (!columnName)
          return OfficePreflightCode::corruptedContainer;
        code = formulaGraph_.addOoxmlTableColumn(path_, *columnName);
        if (code != OfficePreflightCode::success)
          return code;
        if (!tableRange_ ||
            tableColumnCount_ >= tableRange_->lastColumn -
                    tableRange_->firstColumn + 1U) {
          return OfficePreflightCode::worksheetDimensionLimit;
        }
        currentTableColumn_ = tableRange_->firstColumn + tableColumnCount_;
        ++tableColumnCount_;
      }
    }

    if (openDocumentContent_) {
      if (name == "table") {
        const auto sheetName = attributeValue(attributes, "name");
        if (sheetName) {
          code = formulaGraph_.registerOdfSheet(*sheetName, odfSheetKey_);
          if (code != OfficePreflightCode::success)
            return code;
        } else {
          odfSheetKey_ = "odf-name:#unnamed";
        }
        odfRowCount_ = 0;
        odfRowRepeat_ = 1;
        odfColumnCount_ = 0;
      } else if (name == "table-row") {
        const auto repeated = attributeValue(attributes, "number-rows-repeated");
        const auto count = repeated ? positiveInteger(*repeated).value_or(0) : 1;
        if (count == 0 || count > limits_.maxRowCount - odfRowCount_)
          return OfficePreflightCode::worksheetDimensionLimit;
        odfRowCount_ += static_cast<std::uint32_t>(count);
        odfRowRepeat_ = static_cast<std::uint32_t>(count);
        odfColumnCount_ = 0;
      } else if (name == "table-cell" || name == "covered-table-cell") {
        const auto repeated = attributeValue(attributes, "number-columns-repeated");
        const auto count = repeated ? positiveInteger(*repeated).value_or(0) : 1;
        if (count == 0 || count > limits_.maxColumnCount - odfColumnCount_)
          return OfficePreflightCode::worksheetDimensionLimit;
        odfColumnCount_ += static_cast<std::uint32_t>(count);
        const auto formula = attributeValue(attributes, "formula");
        const auto matrixColumnsAttribute =
            attributeValue(attributes, "number-matrix-columns-spanned");
        const auto matrixRowsAttribute =
            attributeValue(attributes, "number-matrix-rows-spanned");
        const auto matrixColumns = matrixColumnsAttribute
            ? positiveInteger(*matrixColumnsAttribute).value_or(0)
            : 1;
        const auto matrixRows = matrixRowsAttribute
            ? positiveInteger(*matrixRowsAttribute).value_or(0)
            : 1;
        if (matrixColumns == 0 || matrixRows == 0 ||
            matrixColumns > limits_.maxColumnCount ||
            matrixRows > limits_.maxRowCount ||
            ((matrixColumnsAttribute || matrixRowsAttribute) &&
             (name != "table-cell" || !formula))) {
          return OfficePreflightCode::worksheetDimensionLimit;
        }
        const bool matrixFormula =
            formula && (matrixColumnsAttribute || matrixRowsAttribute);
        if (matrixFormula && (count != 1 || odfRowRepeat_ != 1))
          return OfficePreflightCode::corruptedContainer;
        const auto firstRow =
            odfRowCount_ - static_cast<std::uint32_t>(odfRowRepeat_) + 1U;
        const auto firstColumn =
            odfColumnCount_ - static_cast<std::uint32_t>(count) + 1U;
        if (matrixFormula &&
            (matrixRows > limits_.maxRowCount - firstRow + 1U ||
             matrixColumns > limits_.maxColumnCount - firstColumn + 1U)) {
          return OfficePreflightCode::worksheetDimensionLimit;
        }
        const bool populated = name == "table-cell" &&
            (!selfClosing || formula || attributeValue(attributes, "value-type") ||
             attributeValue(attributes, "value") ||
             attributeValue(attributes, "string-value") ||
             attributeValue(attributes, "boolean-value") ||
             attributeValue(attributes, "date-value") ||
             attributeValue(attributes, "time-value"));
        const auto expandedCount = matrixFormula
            ? matrixColumns * matrixRows
            : count * odfRowRepeat_;
        if (populated) {
          if (expandedCount >
              limits_.maxPopulatedCellCount - result_.populatedCellCount) {
            return OfficePreflightCode::populatedCellLimit;
          }
          result_.populatedCellCount += expandedCount;
        }
        if (formula) {
          code = incrementBy(result_.formulaCount, expandedCount,
                             limits_.maxFormulaCount,
                             OfficePreflightCode::formulaLimit);
          if (code != OfficePreflightCode::success)
            return code;
          if (formulaDepth(*formula) > limits_.maxFormulaDepth)
            return OfficePreflightCode::formulaDepthLimit;
          if (odfSheetKey_.empty())
            odfSheetKey_ = "odf-name:#unnamed";
          if (matrixFormula) {
            const FormulaRectangle matrixRange{
                firstRow,
                firstRow + static_cast<std::uint32_t>(matrixRows) - 1U,
                firstColumn,
                firstColumn + static_cast<std::uint32_t>(matrixColumns) - 1U};
            code = formulaGraph_.addArrayFormula(
                odfSheetKey_, firstRow, firstColumn, matrixRange, *formula,
                FormulaDialect::odf, limits_, started_);
          } else {
            code = formulaGraph_.addRepeatedFormula(
                odfSheetKey_, firstRow,
                static_cast<std::uint32_t>(odfRowRepeat_), firstColumn,
                static_cast<std::uint32_t>(count), *formula,
                FormulaDialect::odf, limits_, started_);
          }
          if (code != OfficePreflightCode::success)
            return code;
        }
      }
    }

    if (selfClosing && worksheetFile_ && name == "c")
      currentCell_.reset();
    if (selfClosing && tableFile_ && name == "tablecolumn")
      currentTableColumn_.reset();
    return OfficePreflightCode::success;
  }

  std::string path_;
  const OfficePreflightLimits &limits_;
  OfficePreflightResult &result_;
  RelationshipGraph &relationshipGraph_;
  FormulaGraph &formulaGraph_;
  const Clock::time_point &started_;
  bool relationshipFile_;
  bool sharedStringsFile_;
  bool stylesFile_;
  bool workbookFile_;
  bool workbookRelationshipsFile_;
  bool worksheetFile_;
  bool tableFile_;
  bool openDocumentContent_;
  bool encodingChecked_{false};
  bool formulaActive_{false};
  State state_{State::text};
  std::string prefix_;
  std::string tag_;
  std::string rolling_;
  std::string formulaText_;
  std::vector<std::string> elementStack_;
  std::optional<std::pair<std::uint32_t, std::uint32_t>> currentCell_;
  std::optional<std::pair<std::uint32_t, std::uint32_t>> formulaCell_;
  OoxmlFormulaKind formulaKind_{OoxmlFormulaKind::normal};
  std::optional<std::uint32_t> formulaSharedIndex_;
  std::optional<FormulaRectangle> formulaRange_;
  FormulaCaptureSource formulaCaptureSource_{FormulaCaptureSource::ignored};
  std::string formulaElement_;
  std::string definedName_;
  std::optional<std::uint32_t> definedNameLocalSheetIndex_;
  bool tableRegistered_{false};
  std::optional<FormulaRectangle> tableRange_;
  std::uint32_t tableHeaderRows_{0};
  std::uint32_t tableTotalsRows_{0};
  std::uint32_t tableColumnCount_{0};
  std::optional<std::uint32_t> currentTableColumn_;
  std::string ooxmlSheetKey_;
  std::string odfSheetKey_;
  std::uint32_t odfRowCount_{0};
  std::uint64_t odfRowRepeat_{1};
  std::uint32_t odfColumnCount_{0};
};

bool officeMediaPath(std::string_view path) {
  return path.find("/media/") != std::string_view::npos ||
         path.find("pictures/") == 0;
}

bool imagePath(std::string_view path) {
  return officeMediaPath(path) &&
         (endsWith(path, ".png") || endsWith(path, ".jpg") ||
          endsWith(path, ".jpeg") || endsWith(path, ".gif") ||
          endsWith(path, ".bmp") || endsWith(path, ".dib") ||
          endsWith(path, ".ico") || endsWith(path, ".webp") ||
          endsWith(path, ".tif") || endsWith(path, ".tiff"));
}

std::optional<std::pair<std::uint64_t, std::uint64_t>> imageDimensions(
    std::span<const std::uint8_t> bytes, std::string_view path) {
  if (bytes.size() >= 24 &&
      std::equal(bytes.begin(), bytes.begin() + 8,
                 std::array<std::uint8_t, 8>{0x89, 'P', 'N', 'G', 0x0d, 0x0a,
                                             0x1a, 0x0a}.begin()) &&
      std::equal(bytes.begin() + 12, bytes.begin() + 16,
                 std::array<std::uint8_t, 4>{'I', 'H', 'D', 'R'}.begin())) {
    return std::pair{big32(bytes, 16), big32(bytes, 20)};
  }
  if (bytes.size() >= 10 &&
      ((std::equal(bytes.begin(), bytes.begin() + 6,
                   std::array<std::uint8_t, 6>{'G', 'I', 'F', '8', '7', 'a'}.begin())) ||
       (std::equal(bytes.begin(), bytes.begin() + 6,
                   std::array<std::uint8_t, 6>{'G', 'I', 'F', '8', '9', 'a'}.begin())))) {
    return std::pair{little16(bytes, 6), little16(bytes, 8)};
  }
  if (bytes.size() >= 26 && bytes[0] == 'B' && bytes[1] == 'M') {
    const auto rawWidth = static_cast<std::int32_t>(little32(bytes, 18));
    const auto rawHeight = static_cast<std::int32_t>(little32(bytes, 22));
    if (rawWidth <= 0 || rawHeight == 0)
      return std::nullopt;
    const auto height = rawHeight < 0 ? -static_cast<std::int64_t>(rawHeight)
                                     : rawHeight;
    return std::pair{static_cast<std::uint64_t>(rawWidth),
                     static_cast<std::uint64_t>(height)};
  }
  if (endsWith(path, ".dib") && bytes.size() >= 12) {
    const auto headerSize = little32(bytes, 0);
    if (headerSize >= 40 && bytes.size() >= 12) {
      const auto rawWidth = static_cast<std::int32_t>(little32(bytes, 4));
      const auto rawHeight = static_cast<std::int32_t>(little32(bytes, 8));
      if (rawWidth > 0 && rawHeight != 0) {
        const auto height = rawHeight < 0
            ? -static_cast<std::int64_t>(rawHeight)
            : rawHeight;
        return std::pair{static_cast<std::uint64_t>(rawWidth),
                         static_cast<std::uint64_t>(height)};
      }
    }
  }
  if (bytes.size() >= 22 && little16(bytes, 0) == 0 &&
      little16(bytes, 2) == 1 && little16(bytes, 4) > 0) {
    const auto width = bytes[6] == 0 ? 256U : bytes[6];
    const auto height = bytes[7] == 0 ? 256U : bytes[7];
    return std::pair{width, height};
  }
  if (bytes.size() >= 20 &&
      std::equal(bytes.begin(), bytes.begin() + 4,
                 std::array<std::uint8_t, 4>{'R', 'I', 'F', 'F'}.begin()) &&
      std::equal(bytes.begin() + 8, bytes.begin() + 12,
                 std::array<std::uint8_t, 4>{'W', 'E', 'B', 'P'}.begin())) {
    if (bytes.size() >= 30 &&
        std::equal(bytes.begin() + 12, bytes.begin() + 16,
                   std::array<std::uint8_t, 4>{'V', 'P', '8', 'X'}.begin())) {
      const auto width = 1U + static_cast<std::uint32_t>(bytes[24]) +
                         (static_cast<std::uint32_t>(bytes[25]) << 8U) +
                         (static_cast<std::uint32_t>(bytes[26]) << 16U);
      const auto height = 1U + static_cast<std::uint32_t>(bytes[27]) +
                          (static_cast<std::uint32_t>(bytes[28]) << 8U) +
                          (static_cast<std::uint32_t>(bytes[29]) << 16U);
      return std::pair{width, height};
    }
    if (bytes.size() >= 30 &&
        std::equal(bytes.begin() + 12, bytes.begin() + 16,
                   std::array<std::uint8_t, 4>{'V', 'P', '8', ' '}.begin()) &&
        bytes[23] == 0x9dU && bytes[24] == 0x01U && bytes[25] == 0x2aU) {
      const auto width = little16(bytes, 26) & 0x3fffU;
      const auto height = little16(bytes, 28) & 0x3fffU;
      return std::pair{width, height};
    }
    if (bytes.size() >= 25 &&
        std::equal(bytes.begin() + 12, bytes.begin() + 16,
                   std::array<std::uint8_t, 4>{'V', 'P', '8', 'L'}.begin()) &&
        bytes[20] == 0x2fU) {
      const auto width = 1U + static_cast<std::uint32_t>(bytes[21]) +
                         ((static_cast<std::uint32_t>(bytes[22]) & 0x3fU) << 8U);
      const auto height = 1U +
          (static_cast<std::uint32_t>(bytes[22]) >> 6U) +
          (static_cast<std::uint32_t>(bytes[23]) << 2U) +
          ((static_cast<std::uint32_t>(bytes[24]) & 0x0fU) << 10U);
      return std::pair{width, height};
    }
  }
  if (bytes.size() >= 8 &&
      ((bytes[0] == 'I' && bytes[1] == 'I') ||
       (bytes[0] == 'M' && bytes[1] == 'M'))) {
    const bool littleEndian = bytes[0] == 'I';
    const auto read16 = [&](std::size_t offset) {
      return littleEndian ? little16(bytes, offset) : big16(bytes, offset);
    };
    const auto read32 = [&](std::size_t offset) {
      return littleEndian ? little32(bytes, offset) : big32(bytes, offset);
    };
    if (read16(2) != 42)
      return std::nullopt;
    const auto directoryOffset = static_cast<std::size_t>(read32(4));
    if (directoryOffset > bytes.size() ||
        bytes.size() - directoryOffset < 2) {
      return std::nullopt;
    }
    const auto entryCount = static_cast<std::size_t>(read16(directoryOffset));
    const auto entriesOffset = directoryOffset + 2;
    if (entryCount > (bytes.size() - entriesOffset) / 12U)
      return std::nullopt;
    std::optional<std::uint64_t> width;
    std::optional<std::uint64_t> height;
    for (std::size_t index = 0; index < entryCount; ++index) {
      const auto entryOffset = entriesOffset + index * 12U;
      const auto tag = read16(entryOffset);
      if (tag != 256 && tag != 257)
        continue;
      const auto type = read16(entryOffset + 2);
      const auto count = read32(entryOffset + 4);
      if (count != 1 || (type != 3 && type != 4))
        return std::nullopt;
      const auto value = type == 3
          ? static_cast<std::uint64_t>(read16(entryOffset + 8))
          : static_cast<std::uint64_t>(read32(entryOffset + 8));
      if (tag == 256)
        width = value;
      else
        height = value;
    }
    if (width && height)
      return std::pair{*width, *height};
  }
  if (bytes.size() >= 4 && bytes[0] == 0xffU && bytes[1] == 0xd8U) {
    std::size_t cursor = 2;
    while (cursor + 4 <= bytes.size()) {
      if (bytes[cursor] != 0xffU) {
        ++cursor;
        continue;
      }
      while (cursor < bytes.size() && bytes[cursor] == 0xffU)
        ++cursor;
      if (cursor >= bytes.size())
        break;
      const auto marker = bytes[cursor++];
      if (marker == 0xd8U || marker == 0xd9U || (marker >= 0xd0U && marker <= 0xd7U))
        continue;
      if (cursor + 2 > bytes.size())
        break;
      const auto length = static_cast<std::size_t>(bytes[cursor] << 8U | bytes[cursor + 1]);
      if (length < 2 || cursor + length > bytes.size())
        break;
      const bool startOfFrame =
          (marker >= 0xc0U && marker <= 0xc3U) ||
          (marker >= 0xc5U && marker <= 0xc7U) ||
          (marker >= 0xc9U && marker <= 0xcbU) ||
          (marker >= 0xcdU && marker <= 0xcfU);
      if (startOfFrame && length >= 7) {
        return std::pair{
            static_cast<std::uint64_t>(bytes[cursor + 5] << 8U | bytes[cursor + 6]),
            static_cast<std::uint64_t>(bytes[cursor + 3] << 8U | bytes[cursor + 4])};
      }
      cursor += length;
    }
  }
  return std::nullopt;
}

bool embeddedObjectPath(std::string_view path) {
  if (path.find("/embeddings/") != std::string_view::npos)
    return true;
  if (path.find("object ") != 0 || !endsWith(path, "/content.xml"))
    return false;
  const auto slash = path.find('/');
  return slash != std::string_view::npos && slash > std::string_view("object ").size();
}

bool activeContentPath(std::string_view path) {
  return endsWith(path, "/vbaproject.bin") ||
      endsWith(path, "/vbadata.xml") ||
      path.find("/activex/") != std::string_view::npos ||
      path.starts_with("customui/") ||
      path.find("/macros/") != std::string_view::npos ||
      path.find("/scripts/") != std::string_view::npos;
}

OfficePreflightCode streamEntry(
    OfficeSourceReader &stream, const ZipEntry &entry, std::uint64_t dataOffset,
    const Clock::time_point &started, const OfficePreflightLimits &limits,
    const std::function<OfficePreflightCode(std::span<const std::uint8_t>)>
        &consume,
    std::uint64_t &actualSize) {
  std::array<std::uint8_t, 32U * 1024U> input{};
  std::array<std::uint8_t, 32U * 1024U> output{};
  auto crc = crc32(0L, Z_NULL, 0);
  actualSize = 0;

  const auto accept = [&](std::span<const std::uint8_t> bytes) {
    if (bytes.size() > entry.uncompressedSize - actualSize)
      return OfficePreflightCode::corruptedContainer;
    actualSize += bytes.size();
    crc = crc32(crc, bytes.data(), static_cast<uInt>(bytes.size()));
    return consume(bytes);
  };

  if (entry.method == 0) {
    std::uint64_t remaining = entry.compressedSize;
    std::uint64_t cursor = dataOffset;
    while (remaining > 0) {
      if (timedOut(started, limits))
        return OfficePreflightCode::processingTimeout;
      const auto count = static_cast<std::size_t>(
          std::min<std::uint64_t>(remaining, input.size()));
      if (!readAt(stream, cursor, std::span(input).first(count)))
        return OfficePreflightCode::corruptedContainer;
      const auto code = accept(std::span(input).first(count));
      if (code != OfficePreflightCode::success)
        return code;
      cursor += count;
      remaining -= count;
    }
  } else {
    z_stream inflater{};
    if (inflateInit2(&inflater, -MAX_WBITS) != Z_OK)
      return OfficePreflightCode::corruptedContainer;
    const auto cleanup = [&] { inflateEnd(&inflater); };
    std::uint64_t remaining = entry.compressedSize;
    std::uint64_t cursor = dataOffset;
    int status = Z_OK;
    while (status != Z_STREAM_END) {
      if (timedOut(started, limits)) {
        cleanup();
        return OfficePreflightCode::processingTimeout;
      }
      if (inflater.avail_in == 0 && remaining > 0) {
        const auto count = static_cast<std::size_t>(
            std::min<std::uint64_t>(remaining, input.size()));
        if (!readAt(stream, cursor, std::span(input).first(count))) {
          cleanup();
          return OfficePreflightCode::corruptedContainer;
        }
        inflater.next_in = input.data();
        inflater.avail_in = static_cast<uInt>(count);
        cursor += count;
        remaining -= count;
      }
      inflater.next_out = output.data();
      inflater.avail_out = static_cast<uInt>(output.size());
      status = inflate(&inflater, Z_NO_FLUSH);
      if (status != Z_OK && status != Z_STREAM_END) {
        cleanup();
        return OfficePreflightCode::corruptedContainer;
      }
      const auto produced = output.size() - inflater.avail_out;
      if (produced > 0) {
        const auto code = accept(std::span(output).first(produced));
        if (code != OfficePreflightCode::success) {
          cleanup();
          return code;
        }
      }
      if (status != Z_STREAM_END && remaining == 0 && inflater.avail_in == 0 &&
          produced == 0) {
        cleanup();
        return OfficePreflightCode::corruptedContainer;
      }
    }
    if (remaining != 0 || inflater.avail_in != 0) {
      cleanup();
      return OfficePreflightCode::corruptedContainer;
    }
    cleanup();
  }

  if (actualSize != entry.uncompressedSize ||
      crc != static_cast<uLong>(entry.crc)) {
    return OfficePreflightCode::corruptedContainer;
  }
  return OfficePreflightCode::success;
}

OfficePreflightResult preflightOfficeSource(
    OfficeSourceReader &stream, const OfficePreflightLimits &limits,
    const Clock::time_point &started) {
  OfficePreflightResult result;
  if (!validPreflightLimits(limits)) {
    result.code = OfficePreflightCode::corruptedContainer;
    return result;
  }
  const auto fileSize = stream.source.size;
  if (!stream.source.readAt || fileSize < 4) {
    result.code = OfficePreflightCode::corruptedContainer;
    return result;
  }
  std::array<std::uint8_t, 4> signature{};
  if (!readAt(stream, 0, signature)) {
    result.code = OfficePreflightCode::corruptedContainer;
    return result;
  }
  if (little32(signature, 0) != kLocalHeaderSignature) {
    result.code = OfficePreflightCode::notZipContainer;
    return result;
  }
  const auto directory = readZipDirectory(stream, fileSize);
  if (!directory) {
    result.code = OfficePreflightCode::corruptedContainer;
    return result;
  }

  RelationshipGraph relationshipGraph;
  FormulaGraph formulaGraph;
  for (const auto &entry : directory->entries) {
    if (timedOut(started, limits)) {
      result.code = OfficePreflightCode::processingTimeout;
      return result;
    }
    if (entry.uncompressedSize >
        limits.maxDecompressedSizeBytes - result.decompressedBytes) {
      result.code = OfficePreflightCode::decompressedSizeLimit;
      return result;
    }
    const auto pathLower = lowerAscii(entry.name);
    const auto activeContent = activeContentPath(pathLower);
    if (activeContent) {
      if (result.activeContentCount ==
          std::numeric_limits<std::uint32_t>::max()) {
        result.code = OfficePreflightCode::embeddedObjectLimit;
        return result;
      }
      ++result.activeContentCount;
    }
    if (activeContent || embeddedObjectPath(pathLower)) {
      if (result.embeddedObjectCount ==
              std::numeric_limits<std::uint32_t>::max() ||
          ++result.embeddedObjectCount > limits.maxEmbeddedObjectCount) {
        result.code = OfficePreflightCode::embeddedObjectLimit;
        return result;
      }
    }

    std::array<std::uint8_t, 30> localHeader{};
    if (!readAt(stream, entry.localHeaderOffset, localHeader) ||
        little32(localHeader, 0) != kLocalHeaderSignature ||
        little16(localHeader, 6) != entry.flags ||
        little16(localHeader, 8) != entry.method) {
      result.code = OfficePreflightCode::corruptedContainer;
      return result;
    }
    const bool usesDataDescriptor = (entry.flags & 0x0008U) != 0;
    if (!usesDataDescriptor &&
        (little32(localHeader, 14) != entry.crc ||
         little32(localHeader, 18) != entry.compressedSize ||
         little32(localHeader, 22) != entry.uncompressedSize)) {
      result.code = OfficePreflightCode::corruptedContainer;
      return result;
    }
    const auto nameLength = little16(localHeader, 26);
    const auto extraLength = little16(localHeader, 28);
    std::uint64_t dataOffset = 0;
    std::uint64_t dataEnd = 0;
    if (!checkedAdd(entry.localHeaderOffset, localHeader.size(), dataOffset) ||
        !checkedAdd(dataOffset, nameLength, dataOffset) ||
        !checkedAdd(dataOffset, extraLength, dataOffset) ||
        !checkedAdd(dataOffset, entry.compressedSize, dataEnd) ||
        dataEnd > directory->offset) {
      result.code = OfficePreflightCode::corruptedContainer;
      return result;
    }
    std::string localNameValue(nameLength, '\0');
    if (!readAt(stream, entry.localHeaderOffset + localHeader.size(),
                std::span<std::uint8_t>(
                    reinterpret_cast<std::uint8_t *>(localNameValue.data()),
                    localNameValue.size())) ||
        localNameValue != entry.name) {
      result.code = OfficePreflightCode::corruptedContainer;
      return result;
    }

    const bool xml = endsWith(pathLower, ".xml") ||
                     endsWith(pathLower, ".rels");
    const bool image = imagePath(pathLower);
    const bool media = officeMediaPath(pathLower);
    std::optional<XmlAnalyzer> analyzer;
    if (xml)
      analyzer.emplace(pathLower, limits, result, relationshipGraph,
                       formulaGraph, started);
    std::vector<std::uint8_t> imageHeader;
    if (media)
      imageHeader.reserve(std::min<std::uint64_t>(entry.uncompressedSize,
                                                  kMaximumImageHeaderBytes));
    std::uint64_t actualSize = 0;
    const auto code = streamEntry(
        stream, entry, dataOffset, started, limits,
        [&](std::span<const std::uint8_t> bytes) {
          if (analyzer) {
            const auto xmlCode = analyzer->feed(bytes);
            if (xmlCode != OfficePreflightCode::success)
              return xmlCode;
          }
          if (media && imageHeader.size() < kMaximumImageHeaderBytes) {
            const auto count = std::min(bytes.size(),
                                        kMaximumImageHeaderBytes - imageHeader.size());
            imageHeader.insert(imageHeader.end(), bytes.begin(),
                               bytes.begin() + static_cast<std::ptrdiff_t>(count));
          }
          return OfficePreflightCode::success;
        },
        actualSize);
    if (code != OfficePreflightCode::success) {
      result.code = code;
      return result;
    }
    if (analyzer) {
      const auto xmlCode = analyzer->finish();
      if (xmlCode != OfficePreflightCode::success) {
        result.code = xmlCode;
        return result;
      }
    }
    if (media) {
      const auto dimensions = imageDimensions(imageHeader, pathLower);
      if (image && !dimensions) {
        result.code = OfficePreflightCode::corruptedContainer;
        return result;
      }
      if (dimensions &&
          (dimensions->first == 0 || dimensions->second == 0 ||
          dimensions->first > limits.maxDecodedImagePixels /
                                  dimensions->second)) {
        result.code = OfficePreflightCode::imagePixelLimit;
        return result;
      }
    }
    result.decompressedBytes += actualSize;
  }
  result.code = relationshipGraph.validate(started, limits);
  if (result.code == OfficePreflightCode::success)
    result.code = formulaGraph.validate(started, limits);
  return result;
}

OfficePreflightResult runPreflight(
    const OfficeContainerSource &source, const OfficePreflightLimits &limits,
    const Clock::time_point &started) {
  OfficeSourceReader reader{source, limits, started};
  auto result = preflightOfficeSource(reader, limits, started);
  // A callback can exhaust the deadline on the final read or a failure path.
  if (timedOut(started, limits))
    result.code = OfficePreflightCode::processingTimeout;
  return result;
}

} // namespace

OfficePreflightResult preflightOfficeContainer(
    const OfficeContainerSource &source, const OfficePreflightLimits &limits) {
  return runPreflight(source, limits, Clock::now());
}

OfficePreflightResult preflightOfficeContainer(
    const std::filesystem::path &path, const OfficePreflightLimits &limits) {
  const auto started = Clock::now();
  if (!validPreflightLimits(limits))
    return {OfficePreflightCode::corruptedContainer};
  std::error_code error;
  const auto size = std::filesystem::file_size(path, error);
  if (error || size < 4)
    return {OfficePreflightCode::corruptedContainer};
  std::ifstream stream(path, std::ios::binary);
  if (!stream)
    return {OfficePreflightCode::corruptedContainer};
  return runPreflight({&stream, size, &readFileRange}, limits, started);
}

const char *officePreflightMessage(OfficePreflightCode code) {
  switch (code) {
  case OfficePreflightCode::success:
  case OfficePreflightCode::notZipContainer:
    return "Office container preflight succeeded.";
  case OfficePreflightCode::corruptedContainer:
    return "The Office container is malformed or uses an unsupported ZIP feature.";
  case OfficePreflightCode::decompressedSizeLimit:
    return "The Office container exceeds maxDecompressedSizeBytes.";
  case OfficePreflightCode::xmlDepthLimit:
    return "The Office container exceeds maxXmlDepth.";
  case OfficePreflightCode::relationshipLimit:
    return "The Office container exceeds maxRelationshipCount.";
  case OfficePreflightCode::relationshipGraphLimit:
    return "The Office relationship graph exceeds its bounded memory budget.";
  case OfficePreflightCode::relationshipCycle:
    return "The Office container contains a recursive internal relationship.";
  case OfficePreflightCode::sharedStringLimit:
    return "The workbook exceeds maxSharedStringCount.";
  case OfficePreflightCode::styleLimit:
    return "The Office container exceeds maxStyleCount.";
  case OfficePreflightCode::formulaLimit:
    return "The workbook exceeds maxFormulaCount.";
  case OfficePreflightCode::formulaGraphLimit:
    return "The workbook formula dependency graph exceeds its bounded resource budget.";
  case OfficePreflightCode::formulaCycle:
    return "The workbook contains a recursive formula dependency.";
  case OfficePreflightCode::formulaDepthLimit:
    return "The workbook exceeds maxFormulaRecursionDepth.";
  case OfficePreflightCode::worksheetDimensionLimit:
    return "The workbook exceeds its configured row or column limit.";
  case OfficePreflightCode::populatedCellLimit:
    return "The workbook exceeds maxPopulatedCells.";
  case OfficePreflightCode::embeddedObjectLimit:
    return "The Office container exceeds maxEmbeddedObjectCount.";
  case OfficePreflightCode::imagePixelLimit:
    return "An embedded image exceeds maxDecodedImagePixels.";
  case OfficePreflightCode::externalEntity:
    return "XML document type and entity declarations are not permitted.";
  case OfficePreflightCode::processingTimeout:
    return "Office container preflight exceeded maxProcessingTimeMs.";
  }
  return "Office container preflight failed.";
}

std::string_view trimAscii(std::string_view value) {
  while (!value.empty() && (value.front() == ' ' || value.front() == '\t' ||
                            value.front() == '\r' || value.front() == '\n')) {
    value.remove_prefix(1);
  }
  while (!value.empty() && (value.back() == ' ' || value.back() == '\t' ||
                            value.back() == '\r' || value.back() == '\n')) {
    value.remove_suffix(1);
  }
  return value;
}

bool parseInteger(std::string_view value, std::int64_t &output) {
  value = trimAscii(value);
  if (value.empty())
    return false;
  const auto result =
      std::from_chars(value.data(), value.data() + value.size(), output);
  return result.ec == std::errc{} && result.ptr == value.data() + value.size();
}

std::optional<PageRectangle> parsePageRectangle(std::string_view value) {
  std::int64_t components[4]{};
  for (std::size_t index = 0; index < 4; ++index) {
    const auto comma = value.find(',');
    const auto component =
        comma == std::string_view::npos ? value : value.substr(0, comma);
    if (!parseInteger(component, components[index]))
      return std::nullopt;
    if (index < 3) {
      if (comma == std::string_view::npos)
        return std::nullopt;
      value.remove_prefix(comma + 1);
    } else if (comma != std::string_view::npos) {
      return std::nullopt;
    }
  }
  if (components[0] < 0 || components[1] < 0 || components[2] <= 0 ||
      components[3] <= 0) {
    return std::nullopt;
  }
  return PageRectangle{components[0], components[1], components[2],
                       components[3]};
}

std::optional<std::vector<PageRectangle>>
parseRectangleList(std::string_view value) {
  constexpr std::size_t kMaximumRectanglePayloadBytes = 1024U * 1024U;
  constexpr std::size_t kMaximumRectangles = 10'000;
  value = trimAscii(value);
  if (value.empty() || value == "EMPTY")
    return std::vector<PageRectangle>{};
  if (value.size() > kMaximumRectanglePayloadBytes)
    return std::nullopt;

  std::vector<PageRectangle> result;
  while (!value.empty()) {
    const auto separator = value.find(';');
    const auto candidate = separator == std::string_view::npos
        ? value
        : value.substr(0, separator);
    const auto rectangle = parsePageRectangle(candidate);
    if (!rectangle || result.size() >= kMaximumRectangles)
      return std::nullopt;
    result.push_back(*rectangle);
    if (separator == std::string_view::npos)
      break;
    value = trimAscii(value.substr(separator + 1));
    if (value.empty())
      break;
  }
  return result;
}

namespace {

std::optional<std::string_view> jsonScalar(std::string_view json,
                                           std::string_view key) {
  const std::string quotedKey = "\"" + std::string(key) + "\"";
  const auto keyOffset = json.find(quotedKey);
  if (keyOffset == std::string_view::npos)
    return std::nullopt;
  auto value = json.substr(keyOffset + quotedKey.size());
  const auto colon = value.find(':');
  if (colon == std::string_view::npos)
    return std::nullopt;
  value = trimAscii(value.substr(colon + 1));
  if (value.empty())
    return std::nullopt;
  if (value.front() == '"') {
    value.remove_prefix(1);
    const auto end = value.find('"');
    if (end == std::string_view::npos)
      return std::nullopt;
    return value.substr(0, end);
  }
  const auto end = value.find_first_of(",}");
  return trimAscii(value.substr(0, end));
}

std::optional<bool> jsonBoolean(std::string_view json, std::string_view key) {
  const auto scalar = jsonScalar(json, key);
  if (!scalar)
    return std::nullopt;
  if (*scalar == "1" || *scalar == "true")
    return true;
  if (*scalar == "0" || *scalar == "false")
    return false;
  return std::nullopt;
}

std::optional<int> jsonInteger(std::string_view json, std::string_view key) {
  const auto scalar = jsonScalar(json, key);
  if (!scalar)
    return std::nullopt;
  std::int64_t parsed = 0;
  if (!parseInteger(*scalar, parsed) || parsed < 0 ||
      parsed > std::numeric_limits<int>::max()) {
    return std::nullopt;
  }
  return static_cast<int>(parsed);
}


/** Whole-object validation for the opt-in worksheet boundary, never the legacy parser. */
class StrictPartInfoReader final {
 public:
  explicit StrictPartInfoReader(std::string_view input) : input_(input) {}

  std::optional<PartInfo> read() {
    if (input_.size() > 4096 || !consume('{'))
      return std::nullopt;
    PartInfo result;
    unsigned seen = 0;
    if (consume('}'))
      return std::nullopt;
    for (;;) {
      std::string key;
      if (!string(&key) || !consume(':'))
        return std::nullopt;
      const unsigned field = key == "visible" ? 1U : key == "selected" ? 2U
          : key == "rtllayout" ? 4U : key == "masterPageCount" ? 8U
          : key == "mode" ? 16U : 0U;
      if (field != 0) {
        if ((seen & field) != 0)
          return std::nullopt;
        seen |= field;
        std::string value;
        if (!scalar(value))
          return std::nullopt;
        if (field <= 4) {
          if (value != "true" && value != "false" && value != "1" && value != "0")
            return std::nullopt;
          const bool flag = value == "true" || value == "1";
          if (field == 1) result.visible = flag;
          else if (field == 2) result.selected = flag;
          else result.rightToLeft = flag;
        } else {
          std::int64_t integer = 0;
          if (!parseInteger(value, integer) || integer < 0 ||
              integer > std::numeric_limits<int>::max())
            return std::nullopt;
          if (field == 8) result.masterPageCount = static_cast<int>(integer);
          else result.mode = static_cast<int>(integer);
        }
      } else if (!skipValue(1)) {
        return std::nullopt;
      }
      if (consume('}'))
        break;
      if (!consume(','))
        return std::nullopt;
    }
    whitespace();
    return position_ == input_.size() && (seen & 1U) != 0
        ? std::optional<PartInfo>{result} : std::nullopt;
  }

  // A second fixed metadata schema reuses the existing strict JSON lexer,
  // not its permissive legacy part parser or string-substring lookups.
  std::optional<PresentationQueryResult> readPresentation(const PresentationQueryBinding& binding) {
    if (input_.size() > maximumPresentationQueryBytes || !consume('{')) return std::nullopt;
    unsigned rootSeen = 0;
    std::string command;
    PresentationFields fields;
    for (;;) {
      std::string key;
      if (!string(&key) || !consume(':')) return std::nullopt;
      const unsigned bit = key == "commandName" ? 1u : key == "commandValues" ? 2u : 0u;
      if (!bit || (rootSeen & bit)) return std::nullopt;
      rootSeen |= bit;
      if (bit == 1u) { if (!string(&command)) return std::nullopt; }
      else if (!presentationFields(fields)) return std::nullopt;
      if (consume('}')) break;
      if (!consume(',')) return std::nullopt;
    }
    whitespace();
    const auto expected = binding.notes ? ".uno:NFVPresentationNotes" : ".uno:NFVPresentationPoint";
    if (rootSeen != 3u || position_ != input_.size() || command != expected) return std::nullopt;
    const auto integer = [&](const char* name) -> const std::int64_t* {
      const auto it = fields.find(name);
      return it == fields.end() ? nullptr : std::get_if<std::int64_t>(&it->second);
    };
    const auto text = [&](const char* name) -> const std::string* {
      const auto it = fields.find(name);
      return it == fields.end() ? nullptr : std::get_if<std::string>(&it->second);
    };
    const auto equal = [&](const char* name, std::int64_t expectedValue) {
      const auto* value = integer(name); return value && *value == expectedValue;
    };
    static constexpr std::array<std::string_view, 19> allowed{
      "schema", "status", "reason", "request", "view", "currentPart", "mode", "part", "x", "y",
      "slideId", "version", "widthTwips", "heightTwips", "hidden", "nextPart", "targetPart", "uri", "text" };
    for (const auto& [key, value] : fields) {
      (void)value;
      if (std::find(allowed.begin(), allowed.end(), key) == allowed.end()) return std::nullopt;
    }
    const auto* request = text("request"), *status = text("status"), *reason = text("reason");
    if (!request || *request != binding.request || !status || !reason || reason->empty() || reason->size() > 64
        || !equal("schema", 1) || !equal("view", binding.view) || !equal("currentPart", binding.currentPart)
        || !equal("mode", binding.mode) || !equal("part", binding.part)) return std::nullopt;
    for (char byte : *reason) if ((byte < 'a' || byte > 'z') && byte != '-') return std::nullopt;
    if (binding.notes ? (fields.contains("x") || fields.contains("y"))
                      : (!equal("x", binding.xTwips) || !equal("y", binding.yTwips))) return std::nullopt;
    PresentationQueryResult result;
    result.reason = *reason;
    if (*status == "inert" && !binding.notes) result.status = PresentationStatus::inert;
    else if (*status == "link" && !binding.notes) result.status = PresentationStatus::link;
    else if (*status == "blocked" && !binding.notes) result.status = PresentationStatus::blocked;
    else if (*status == "authored" && binding.notes) result.status = PresentationStatus::authored;
    else if (*status == "empty" && binding.notes) result.status = PresentationStatus::empty;
    else if (*status != "unknown") return std::nullopt;
    const bool determinate = result.status != PresentationStatus::unknown && result.status != PresentationStatus::blocked;
    const bool metadata = fields.contains("slideId") || fields.contains("version") || fields.contains("widthTwips")
        || fields.contains("heightTwips") || fields.contains("hidden");
    if (determinate || metadata) {
      const auto* id = integer("slideId"), *version = integer("version"), *width = integer("widthTwips"), *height = integer("heightTwips");
      const auto hidden = fields.find("hidden");
      if (!id || *id <= 0 || static_cast<std::uint64_t>(*id) != binding.standardSlideId
          || !version || *version < 0 || !width || *width <= 0 || *width > INT32_MAX
          || !height || *height <= 0 || *height > INT32_MAX || hidden == fields.end()
          || !std::holds_alternative<bool>(hidden->second)) return std::nullopt;
      if (!binding.notes && (*width != binding.widthTwips || *height != binding.heightTwips)) return std::nullopt;
    }
    const auto* next = integer("nextPart"), *target = integer("targetPart");
    const auto* uri = text("uri"), *notes = text("text");
    if (result.status == PresentationStatus::inert) {
      if (!next || binding.mode != 0 || binding.currentPart != binding.part || *next < -1
          || *next >= binding.partCount || (*next >= 0 && *next <= binding.part)
          || fields.contains("targetPart") || fields.contains("uri") || fields.contains("text")) return std::nullopt;
      result.nextPart = static_cast<int>(*next);
    } else if (result.status == PresentationStatus::link) {
      if (!target || *target < -1 || *target >= binding.partCount || fields.contains("nextPart") || fields.contains("text")) return std::nullopt;
      result.targetPart = static_cast<int>(*target);
      if (fields.contains("uri")) {
        if (!uri || uri->empty() || uri->size() > 4096 || *target != -1) return std::nullopt;
        std::string prefix = uri->substr(0, 8);
        for (char& byte : prefix) byte = static_cast<char>(std::tolower(static_cast<unsigned char>(byte)));
        if (!prefix.starts_with("https://") && !prefix.starts_with("http://")
            && !prefix.starts_with("mailto:") && !prefix.starts_with("tel:")) return std::nullopt;
        for (unsigned char byte : *uri) if (byte <= 0x20 || byte == 0x7f) return std::nullopt;
        result.uri = *uri;
      }
    } else {
      if (fields.contains("nextPart") || fields.contains("targetPart") || fields.contains("uri")) return std::nullopt;
      if (result.status == PresentationStatus::authored) {
        if (!notes || notes->empty() || notes->size() > 16384) return std::nullopt;
        result.text = *notes;
      } else if (fields.contains("text")) return std::nullopt;
    }
    return result;
  }

 private:
  using PresentationScalar = std::variant<std::string, std::int64_t, bool>;
  using PresentationFields = std::unordered_map<std::string, PresentationScalar>;

  bool presentationFields(PresentationFields& fields) {
    if (!consume('{') || consume('}')) return false;
    for (;;) {
      std::string key;
      if (fields.size() >= 20 || !string(&key) || !consume(':') || fields.contains(key)) return false;
      whitespace();
      if (position_ == input_.size()) return false;
      if (input_[position_] == '"') {
        std::string value; if (!string(&value)) return false;
        fields.emplace(std::move(key), std::move(value));
      } else if (literal("true")) fields.emplace(std::move(key), true);
      else if (literal("false")) fields.emplace(std::move(key), false);
      else {
        std::string_view token;
        std::int64_t value = 0;
        if (!number(&token) || !parseInteger(token, value)) return false;
        fields.emplace(std::move(key), value);
      }
      if (consume('}')) return true;
      if (!consume(',')) return false;
    }
  }
  static constexpr unsigned maximumDepth = 32;
  std::string_view input_;
  std::size_t position_ = 0;

  void whitespace() {
    while (position_ < input_.size() &&
           (input_[position_] == ' ' || input_[position_] == '\t' ||
            input_[position_] == '\r' || input_[position_] == '\n'))
      ++position_;
  }

  bool consume(char value) {
    whitespace();
    if (position_ == input_.size() || input_[position_] != value)
      return false;
    ++position_;
    return true;
  }

  bool literal(std::string_view value) {
    if (input_.substr(position_, value.size()) != value)
      return false;
    position_ += value.size();
    return true;
  }

  bool hex4(std::uint32_t& value) {
    value = 0;
    for (int index = 0; index < 4; ++index) {
      if (position_ == input_.size()) return false;
      const char digit = input_[position_++];
      unsigned nibble = 0;
      if (digit >= '0' && digit <= '9') nibble = digit - '0';
      else if (digit >= 'a' && digit <= 'f') nibble = digit - 'a' + 10;
      else if (digit >= 'A' && digit <= 'F') nibble = digit - 'A' + 10;
      else return false;
      value = (value << 4) | nibble;
    }
    return true;
  }

  static void appendUtf8(std::string* output, std::uint32_t value) {
    if (output == nullptr) return;
    if (value <= 0x7f) output->push_back(static_cast<char>(value));
    else if (value <= 0x7ff) {
      output->push_back(static_cast<char>(0xc0 | (value >> 6)));
      output->push_back(static_cast<char>(0x80 | (value & 0x3f)));
    } else if (value <= 0xffff) {
      output->push_back(static_cast<char>(0xe0 | (value >> 12)));
      output->push_back(static_cast<char>(0x80 | ((value >> 6) & 0x3f)));
      output->push_back(static_cast<char>(0x80 | (value & 0x3f)));
    } else {
      output->push_back(static_cast<char>(0xf0 | (value >> 18)));
      output->push_back(static_cast<char>(0x80 | ((value >> 12) & 0x3f)));
      output->push_back(static_cast<char>(0x80 | ((value >> 6) & 0x3f)));
      output->push_back(static_cast<char>(0x80 | (value & 0x3f)));
    }
  }

  bool string(std::string* output) {
    if (!consume('"')) return false;
    if (output != nullptr) output->clear();
    while (position_ < input_.size()) {
      const std::size_t start = position_;
      const unsigned char byte = input_[position_++];
      if (byte == '"') return true;
      if (byte < 0x20) return false;
      if (byte == '\\') {
        if (position_ == input_.size()) return false;
        const char escape = input_[position_++];
        char decoded = 0;
        switch (escape) {
          case '"': case '\\': case '/': decoded = escape; break;
          case 'b': decoded = '\b'; break;
          case 'f': decoded = '\f'; break;
          case 'n': decoded = '\n'; break;
          case 'r': decoded = '\r'; break;
          case 't': decoded = '\t'; break;
          case 'u': {
            std::uint32_t codepoint = 0;
            if (!hex4(codepoint)) return false;
            if (codepoint >= 0xd800 && codepoint <= 0xdbff) {
              if (input_.substr(position_, 2) != "\\u") return false;
              position_ += 2;
              std::uint32_t low = 0;
              if (!hex4(low) || low < 0xdc00 || low > 0xdfff) return false;
              codepoint = 0x10000 + ((codepoint - 0xd800) << 10) + low - 0xdc00;
            } else if (codepoint >= 0xdc00 && codepoint <= 0xdfff) {
              return false;
            }
            appendUtf8(output, codepoint);
            continue;
          }
          default: return false;
        }
        if (output != nullptr) output->push_back(decoded);
        continue;
      }
      if (byte < 0x80) {
        if (output != nullptr) output->push_back(static_cast<char>(byte));
        continue;
      }
      // Validate UTF-8 once, including overlongs, surrogates and the Unicode ceiling.
      unsigned continuation = 0;
      std::uint32_t codepoint = 0, minimum = 0;
      if (byte >= 0xc2 && byte <= 0xdf) { continuation = 1; codepoint = byte & 0x1f; minimum = 0x80; }
      else if (byte >= 0xe0 && byte <= 0xef) { continuation = 2; codepoint = byte & 0x0f; minimum = 0x800; }
      else if (byte >= 0xf0 && byte <= 0xf4) { continuation = 3; codepoint = byte & 0x07; minimum = 0x10000; }
      else return false;
      for (unsigned index = 0; index < continuation; ++index) {
        if (position_ == input_.size()) return false;
        const unsigned char next = input_[position_++];
        if ((next & 0xc0) != 0x80) return false;
        codepoint = (codepoint << 6) | (next & 0x3f);
      }
      if (codepoint < minimum || codepoint > 0x10ffff ||
          (codepoint >= 0xd800 && codepoint <= 0xdfff))
        return false;
      if (output != nullptr) output->append(input_.substr(start, position_ - start));
    }
    return false;
  }

  bool number(std::string_view* output) {
    const std::size_t start = position_;
    if (position_ < input_.size() && input_[position_] == '-') ++position_;
    if (position_ == input_.size()) return false;
    if (input_[position_] == '0') ++position_;
    else {
      if (input_[position_] < '1' || input_[position_] > '9') return false;
      do { ++position_; } while (position_ < input_.size() &&
          input_[position_] >= '0' && input_[position_] <= '9');
    }
    if (position_ < input_.size() && input_[position_] == '.') {
      const auto fraction = ++position_;
      while (position_ < input_.size() && input_[position_] >= '0' && input_[position_] <= '9') ++position_;
      if (position_ == fraction) return false;
    }
    if (position_ < input_.size() && (input_[position_] == 'e' || input_[position_] == 'E')) {
      ++position_;
      if (position_ < input_.size() && (input_[position_] == '+' || input_[position_] == '-')) ++position_;
      const auto exponent = position_;
      while (position_ < input_.size() && input_[position_] >= '0' && input_[position_] <= '9') ++position_;
      if (position_ == exponent) return false;
    }
    if (output != nullptr) *output = input_.substr(start, position_ - start);
    return true;
  }

  bool scalar(std::string& output) {
    whitespace();
    if (position_ == input_.size()) return false;
    if (input_[position_] == '"') return string(&output);
    for (const auto token : {"true", "false", "null"}) {
      if (literal(token)) { output = token; return true; }
    }
    std::string_view token;
    if (!number(&token)) return false;
    output.assign(token);
    return true;
  }

  bool skipValue(unsigned depth) {
    whitespace();
    if (position_ == input_.size()) return false;
    const char value = input_[position_];
    if (value == '"') return string(nullptr);
    if (value == '{' || value == '[') {
      if (depth >= maximumDepth) return false;
      const bool object = value == '{';
      ++position_;
      const char end = object ? '}' : ']';
      if (consume(end)) return true;
      for (;;) {
        if (object && (!string(nullptr) || !consume(':'))) return false;
        if (!skipValue(depth + 1)) return false;
        if (consume(end)) return true;
        if (!consume(',')) return false;
      }
    }
    if (literal("true") || literal("false") || literal("null")) return true;
    return number(nullptr);
  }
};

} // namespace

std::optional<PartInfo> parsePartInfo(std::string_view value) {
  return parsePartInfo(value, false);
}

std::optional<std::string> searchResultSelectionBody(std::string_view json) {
  constexpr std::string_view key = "searchResultSelection";
  const auto skipSpace = [&json](std::size_t index) {
    while (index < json.size() &&
           (json[index] == ' ' || json[index] == '\t' || json[index] == '\n' ||
            json[index] == '\r')) {
      ++index;
    }
    return index;
  };
  // Returns the index just past the closing quote, or npos when unterminated.
  const auto skipString = [&json](std::size_t index) {
    for (++index; index < json.size(); ++index) {
      if (json[index] == '\\') {
        ++index;
      } else if (json[index] == '"') {
        return index + 1;
      }
    }
    return std::string_view::npos;
  };

  std::size_t index = skipSpace(0);
  if (index >= json.size() || json[index] != '{') return std::nullopt;
  int depth = 0;
  while (index < json.size()) {
    const char current = json[index];
    if (current == '"') {
      const std::size_t end = skipString(index);
      if (end == std::string_view::npos) return std::nullopt;
      const std::string_view token = json.substr(index + 1, end - index - 2);
      std::size_t next = skipSpace(end);
      if (depth == 1 && token == key && next < json.size() && json[next] == ':') {
        next = skipSpace(next + 1);
        if (next >= json.size() || json[next] != '[') return std::nullopt;
        const std::size_t bodyStart = next + 1;
        int arrayDepth = 1;
        for (std::size_t cursor = bodyStart; cursor < json.size();) {
          const char value = json[cursor];
          if (value == '"') {
            cursor = skipString(cursor);
            if (cursor == std::string_view::npos) return std::nullopt;
            continue;
          }
          if (value == '[' || value == '{') {
            ++arrayDepth;
          } else if (value == ']' || value == '}') {
            if (--arrayDepth == 0) {
              return std::string(trimAscii(json.substr(bodyStart, cursor - bodyStart)));
            }
          }
          ++cursor;
        }
        return std::nullopt;
      }
      index = end;
      continue;
    }
    if (current == '{' || current == '[') {
      ++depth;
    } else if (current == '}' || current == ']') {
      --depth;
    }
    ++index;
  }
  return std::nullopt;
}

std::optional<PresentationQueryResult> parsePresentationQuery(
    std::string_view value, const PresentationQueryBinding& binding) {
  return StrictPartInfoReader(value).readPresentation(binding);
}

std::optional<PartInfo> parsePartInfo(std::string_view value,
                                  bool requireVisibility) {
  if (requireVisibility)
    return StrictPartInfoReader(value).read();
  constexpr std::size_t kMaximumPartInfoBytes = 4096;
  value = trimAscii(value);
  if (value.empty())
    return PartInfo{};
  if (value.size() > kMaximumPartInfoBytes || value.front() != '{' ||
      value.back() != '}') {
    return std::nullopt;
  }
  const auto visible = jsonBoolean(value, "visible");
  if (!visible)
    return std::nullopt;
  PartInfo result;
  result.visible = *visible;
  if (value.find("\"selected\"") != std::string_view::npos) {
    const auto selected = jsonBoolean(value, "selected");
    if (!selected)
      return std::nullopt;
    result.selected = *selected;
  }
  if (value.find("\"rtllayout\"") != std::string_view::npos) {
    const auto rightToLeft = jsonBoolean(value, "rtllayout");
    if (!rightToLeft)
      return std::nullopt;
    result.rightToLeft = *rightToLeft;
  }
  if (value.find("\"masterPageCount\"") != std::string_view::npos) {
    const auto masterPageCount = jsonInteger(value, "masterPageCount");
    if (!masterPageCount)
      return std::nullopt;
    result.masterPageCount = *masterPageCount;
  }
  if (value.find("\"mode\"") != std::string_view::npos) {
    const auto mode = jsonInteger(value, "mode");
    if (!mode)
      return std::nullopt;
    result.mode = *mode;
  }
  return result;
}

std::optional<std::string> normalizeCellReference(std::string_view value,
                                                  bool allowRange) {
  constexpr std::size_t kMaximumCellReferenceBytes = 64;
  std::string output;
  output.reserve(value.size());
  const auto parseCell = [&value, &output]() -> bool {
    if (!value.empty() && value.front() == '$')
      value.remove_prefix(1);
    int column = 0;
    int letterCount = 0;
    while (!value.empty()) {
      const unsigned char byte = static_cast<unsigned char>(value.front());
      if ((byte < 'A' || byte > 'Z') && (byte < 'a' || byte > 'z'))
        break;
      if (++letterCount > 3)
        return false;
      const char upper =
          static_cast<char>(byte >= 'a' ? byte - ('a' - 'A') : byte);
      column = column * 26 + (upper - 'A' + 1);
      output.push_back(upper);
      value.remove_prefix(1);
    }
    if (letterCount == 0 || column > 16384)
      return false;
    if (!value.empty() && value.front() == '$')
      value.remove_prefix(1);
    int row = 0;
    int digitCount = 0;
    while (!value.empty() && value.front() >= '0' && value.front() <= '9') {
      if (++digitCount > 7)
        return false;
      row = row * 10 + (value.front() - '0');
      output.push_back(value.front());
      value.remove_prefix(1);
    }
    return digitCount > 0 && row >= 1 && row <= 1048576;
  };

  if (value.empty() || value.size() > kMaximumCellReferenceBytes ||
      !parseCell()) {
    return std::nullopt;
  }
  if (!value.empty() && value.front() == ':' && allowRange) {
    output.push_back(':');
    value.remove_prefix(1);
    if (!parseCell())
      return std::nullopt;
  }
  return value.empty() ? std::optional<std::string>(std::move(output))
                       : std::nullopt;
}

std::optional<std::tuple<PageRectangle, int, int>>
parseCellCursor(std::string_view value) {
  if (value == "EMPTY")
    return std::nullopt;
  std::int64_t components[6]{};
  for (std::size_t index = 0; index < 6; ++index) {
    const auto comma = value.find(',');
    const auto component =
        comma == std::string_view::npos ? value : value.substr(0, comma);
    if (!parseInteger(component, components[index]))
      return std::nullopt;
    if (index < 5) {
      if (comma == std::string_view::npos)
        return std::nullopt;
      value.remove_prefix(comma + 1);
    } else if (comma != std::string_view::npos) {
      return std::nullopt;
    }
  }
  if (components[0] < 0 || components[1] < 0 || components[2] <= 0 ||
      components[3] <= 0 || components[4] < 0 || components[5] < 0 ||
      components[4] > std::numeric_limits<int>::max() ||
      components[5] > std::numeric_limits<int>::max()) {
    return std::nullopt;
  }
  return std::tuple{
      PageRectangle{components[0], components[1], components[2], components[3]},
      static_cast<int>(components[4]), static_cast<int>(components[5])};
}

void removeTransferableLineEnding(std::string &value) {
  if (!value.empty() && value.back() == '\n') {
    value.pop_back();
    if (!value.empty() && value.back() == '\r')
      value.pop_back();
  }
}

std::string jsonString(const std::string &value) {
  constexpr char hex[] = "0123456789abcdef";
  std::string output;
  output.reserve(value.size() + 2);
  output.push_back('"');
  for (const unsigned char byte : value) {
    switch (byte) {
    case '"':
      output += "\\\"";
      break;
    case '\\':
      output += "\\\\";
      break;
    case '\b':
      output += "\\b";
      break;
    case '\f':
      output += "\\f";
      break;
    case '\n':
      output += "\\n";
      break;
    case '\r':
      output += "\\r";
      break;
    case '\t':
      output += "\\t";
      break;
    default:
      if (byte < 0x20) {
        output += "\\u00";
        output.push_back(hex[(byte >> 4U) & 0x0FU]);
        output.push_back(hex[byte & 0x0FU]);
      } else {
        output.push_back(static_cast<char>(byte));
      }
    }
  }
  output.push_back('"');
  return output;
}

} // namespace margelo::nitro::fileviewer::libreoffice::detail
