#include "../cpp/libreoffice/NitroLibreOfficeKitBridge.hpp"
#include "../cpp/libreoffice/NitroLibreOfficeKitC.h"
#include "../cpp/libreoffice/NitroLibreOfficeKitParsing.hpp"
#include "excluded_document_security_tests.hpp"

#include <algorithm>
#include <cassert>
#include <cerrno>
#include <chrono>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <limits>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

#if defined(__unix__) || defined(__APPLE__)
#include <signal.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <unistd.h>
#endif

#include <zlib.h>

#if defined(NFV_TEST_C_ABI_FAULT_INJECTION)
extern "C" void nfv_lok_test_inject_invalid_argument_exception(int32_t enabled);
#endif

using margelo::nitro::fileviewer::libreoffice::Engine;
using margelo::nitro::fileviewer::libreoffice::EngineConfig;
using margelo::nitro::fileviewer::libreoffice::Error;
using margelo::nitro::fileviewer::libreoffice::ErrorCode;
using margelo::nitro::fileviewer::libreoffice::isCompiledWithLibreOfficeKit;
using margelo::nitro::fileviewer::libreoffice::OpenRequest;
using margelo::nitro::fileviewer::libreoffice::SpreadsheetDataArea;
using margelo::nitro::fileviewer::libreoffice::TileRequest;
using margelo::nitro::fileviewer::libreoffice::validateSpreadsheetDataArea;
namespace parsing = margelo::nitro::fileviewer::libreoffice::detail;

namespace {

struct TestZipEntry {
  TestZipEntry(std::string entryName, std::vector<std::uint8_t> entryContent,
               bool useDeflate = false)
      : name(std::move(entryName)), content(std::move(entryContent)),
        deflated(useDeflate) {}

  std::string name;
  std::vector<std::uint8_t> content;
  std::uint32_t crc{0};
  std::uint32_t offset{0};
  bool deflated{false};
  std::vector<std::uint8_t> encoded;
};

void append16(std::vector<std::uint8_t> &bytes, std::uint16_t value) {
  bytes.push_back(static_cast<std::uint8_t>(value));
  bytes.push_back(static_cast<std::uint8_t>(value >> 8U));
}

void append32(std::vector<std::uint8_t> &bytes, std::uint32_t value) {
  bytes.push_back(static_cast<std::uint8_t>(value));
  bytes.push_back(static_cast<std::uint8_t>(value >> 8U));
  bytes.push_back(static_cast<std::uint8_t>(value >> 16U));
  bytes.push_back(static_cast<std::uint8_t>(value >> 24U));
}

std::vector<std::uint8_t> bytes(std::string_view value) {
  return {value.begin(), value.end()};
}

std::vector<std::uint8_t> rawDeflate(std::span<const std::uint8_t> input) {
  z_stream stream{};
  assert(deflateInit2(&stream, Z_BEST_SPEED, Z_DEFLATED, -MAX_WBITS, 8,
                      Z_DEFAULT_STRATEGY) == Z_OK);
  std::vector<std::uint8_t> output(compressBound(input.size()));
  stream.next_in = const_cast<Bytef *>(input.data());
  stream.avail_in = static_cast<uInt>(input.size());
  stream.next_out = output.data();
  stream.avail_out = static_cast<uInt>(output.size());
  assert(deflate(&stream, Z_FINISH) == Z_STREAM_END);
  output.resize(stream.total_out);
  deflateEnd(&stream);
  return output;
}

void writeStoredZip(const std::filesystem::path &path,
                    std::vector<TestZipEntry> entries) {
  std::vector<std::uint8_t> archive;
  for (auto &entry : entries) {
    entry.offset = static_cast<std::uint32_t>(archive.size());
    entry.crc = static_cast<std::uint32_t>(
        crc32(0L, entry.content.data(), static_cast<uInt>(entry.content.size())));
    entry.encoded = entry.deflated ? rawDeflate(entry.content) : entry.content;
    append32(archive, 0x04034b50U);
    append16(archive, 20);
    append16(archive, 0);
    append16(archive, entry.deflated ? 8 : 0);
    append16(archive, 0);
    append16(archive, 0);
    append32(archive, entry.crc);
    append32(archive, static_cast<std::uint32_t>(entry.encoded.size()));
    append32(archive, static_cast<std::uint32_t>(entry.content.size()));
    append16(archive, static_cast<std::uint16_t>(entry.name.size()));
    append16(archive, 0);
    archive.insert(archive.end(), entry.name.begin(), entry.name.end());
    archive.insert(archive.end(), entry.encoded.begin(), entry.encoded.end());
  }
  const auto directoryOffset = static_cast<std::uint32_t>(archive.size());
  for (const auto &entry : entries) {
    append32(archive, 0x02014b50U);
    append16(archive, 20);
    append16(archive, 20);
    append16(archive, 0);
    append16(archive, entry.deflated ? 8 : 0);
    append16(archive, 0);
    append16(archive, 0);
    append32(archive, entry.crc);
    append32(archive, static_cast<std::uint32_t>(entry.encoded.size()));
    append32(archive, static_cast<std::uint32_t>(entry.content.size()));
    append16(archive, static_cast<std::uint16_t>(entry.name.size()));
    append16(archive, 0);
    append16(archive, 0);
    append16(archive, 0);
    append16(archive, 0);
    append32(archive, 0);
    append32(archive, entry.offset);
    archive.insert(archive.end(), entry.name.begin(), entry.name.end());
  }
  const auto directorySize =
      static_cast<std::uint32_t>(archive.size()) - directoryOffset;
  append32(archive, 0x06054b50U);
  append16(archive, 0);
  append16(archive, 0);
  append16(archive, static_cast<std::uint16_t>(entries.size()));
  append16(archive, static_cast<std::uint16_t>(entries.size()));
  append32(archive, directorySize);
  append32(archive, directoryOffset);
  append16(archive, 0);

  std::ofstream output(path, std::ios::binary | std::ios::trunc);
  output.write(reinterpret_cast<const char *>(archive.data()),
               static_cast<std::streamsize>(archive.size()));
  assert(output.good());
}

void corruptByte(const std::filesystem::path &path, std::uint64_t offset) {
  std::fstream file(path, std::ios::binary | std::ios::in | std::ios::out);
  file.seekg(static_cast<std::streamoff>(offset));
  char value = 0;
  file.get(value);
  assert(file.good());
  file.seekp(static_cast<std::streamoff>(offset));
  file.put(static_cast<char>(value ^ 1));
  assert(file.good());
}

std::vector<std::uint8_t> readBinaryFile(const std::filesystem::path &path) {
  std::ifstream input(path, std::ios::binary | std::ios::ate);
  assert(input.good());
  const auto size = input.tellg();
  assert(size >= 0);
  std::vector<std::uint8_t> content(static_cast<std::size_t>(size));
  input.seekg(0);
  input.read(reinterpret_cast<char *>(content.data()),
             static_cast<std::streamsize>(content.size()));
  assert(input.good());
  return content;
}

struct MemoryOfficeSource {
  enum class Failure { none, shortRead, overreportedRead, throwingRead };

  explicit MemoryOfficeSource(std::span<const std::uint8_t> bytes)
      : content(bytes) {}

  std::span<const std::uint8_t> content;
  Failure failure{Failure::none};
  std::size_t failOnRead{0};
  std::size_t slowOnRead{0};
  std::size_t readCount{0};
  bool failed{false};

  parsing::OfficeContainerSource source() {
    return {.context = this, .size = content.size(), .readAt = read};
  }

  static std::size_t read(void *context, std::uint64_t offset,
                          std::span<std::uint8_t> output) {
    auto &reader = *static_cast<MemoryOfficeSource *>(context);
    // Verify the public source wrapper bounds-checks before invoking us, and
    // never reuses a reader after it has reported a failed read.
    assert(!reader.failed);
    assert(offset <= reader.content.size());
    assert(output.size() <= reader.content.size() - offset);
    assert(!output.empty());
    ++reader.readCount;
    if (reader.readCount == reader.slowOnRead)
      std::this_thread::sleep_for(std::chrono::milliseconds(10));
    const auto input = reader.content.subspan(
        static_cast<std::size_t>(offset), output.size());
    if (reader.readCount == reader.failOnRead) {
      reader.failed = true;
      switch (reader.failure) {
      case Failure::shortRead:
        std::copy_n(input.begin(), output.size() - 1, output.begin());
        return output.size() - 1;
      case Failure::overreportedRead:
        std::copy(input.begin(), input.end(), output.begin());
        return output.size() + 1;
      case Failure::throwingRead:
        throw std::runtime_error("test source read failure");
      case Failure::none:
        assert(false);
      }
    }
    std::copy(input.begin(), input.end(), output.begin());
    return output.size();
  }
};

void assertSamePreflightResult(const parsing::OfficePreflightResult &actual,
                               const parsing::OfficePreflightResult &expected) {
  assert(actual.code == expected.code);
  assert(actual.decompressedBytes == expected.decompressedBytes);
  assert(actual.relationshipCount == expected.relationshipCount);
  assert(actual.sharedStringCount == expected.sharedStringCount);
  assert(actual.styleCount == expected.styleCount);
  assert(actual.formulaCount == expected.formulaCount);
  assert(actual.populatedCellCount == expected.populatedCellCount);
  assert(actual.embeddedObjectCount == expected.embeddedObjectCount);
  assert(actual.activeContentCount == expected.activeContentCount);
  assert(actual.externalRelationshipCount == expected.externalRelationshipCount);
}

void assertMemoryPreflightParity(const std::filesystem::path &path,
                                const parsing::OfficePreflightLimits &limits) {
  const auto content = readBinaryFile(path);
  MemoryOfficeSource reader(content);
  assertSamePreflightResult(
      parsing::preflightOfficeContainer(reader.source(), limits),
      parsing::preflightOfficeContainer(path, limits));
}

void replace32(std::vector<std::uint8_t> &content, std::size_t offset,
               std::uint32_t value) {
  assert(offset <= content.size() && content.size() - offset >= 4);
  for (std::size_t index = 0; index < 4; ++index)
    content[offset + index] = static_cast<std::uint8_t>(value >> (8U * index));
}

parsing::OfficePreflightLimits generousPreflightLimits() {
  return {
      .maxDecompressedSizeBytes = 1024U * 1024U,
      .maxXmlDepth = 32,
      .maxRelationshipCount = 32,
      .maxSharedStringCount = 32,
      .maxStyleCount = 32,
      .maxFormulaCount = 32,
      .maxFormulaDepth = 8,
      .maxRowCount = 100,
      .maxColumnCount = 100,
      .maxPopulatedCellCount = 100,
      .maxEmbeddedObjectCount = 10,
      .maxDecodedImagePixels = 1'000'000,
      .maxProcessingTimeMilliseconds = 10'000,
  };
}

void testMemoryOfficeSource(std::span<const std::uint8_t> validZip) {
  const auto limits = generousPreflightLimits();
  MemoryOfficeSource healthy(validZip);
  const auto expected = parsing::preflightOfficeContainer(healthy.source(), limits);
  assert(expected.code == parsing::OfficePreflightCode::success);
  assert(healthy.readCount > 1);

  // Fail each read position, including directory/header/content reads. A valid
  // prefix, or a filled buffer with an invalid count, must never be accepted.
  for (const auto failure : {MemoryOfficeSource::Failure::shortRead,
                             MemoryOfficeSource::Failure::overreportedRead,
                             MemoryOfficeSource::Failure::throwingRead}) {
    for (std::size_t position = 1; position <= healthy.readCount; ++position) {
      MemoryOfficeSource reader(validZip);
      reader.failure = failure;
      reader.failOnRead = position;
      assert(parsing::preflightOfficeContainer(reader.source(), limits).code ==
             parsing::OfficePreflightCode::corruptedContainer);
      assert(reader.failed && reader.readCount == position);
      MemoryOfficeSource recovery(validZip);
      assertSamePreflightResult(
          parsing::preflightOfficeContainer(recovery.source(), limits), expected);
      assert(reader.readCount == position);
    }
  }

  const parsing::OfficeContainerSource missingReader{
      .context = nullptr, .size = validZip.size(), .readAt = nullptr};
  assert(parsing::preflightOfficeContainer(missingReader, limits).code ==
         parsing::OfficePreflightCode::corruptedContainer);

  for (const auto &content : {std::vector<std::uint8_t>{}, bytes("P"), bytes("PK"),
                             bytes("PK\x03"), bytes("PK\x03\x04"),
                             bytes("PK\x03\x04truncated")}) {
    MemoryOfficeSource reader(content);
    assert(parsing::preflightOfficeContainer(reader.source(), limits).code ==
           parsing::OfficePreflightCode::corruptedContainer);
    if (content.size() < 4)
      assert(reader.readCount == 0);
  }
  const auto nonZip = bytes("legacy-binary-document");
  MemoryOfficeSource legacy(nonZip);
  assert(parsing::preflightOfficeContainer(legacy.source(), limits).code ==
         parsing::OfficePreflightCode::notZipContainer);
  assert(legacy.readCount == 1);

  for (const auto content : {validZip, std::span<const std::uint8_t>(nonZip)}) {
    MemoryOfficeSource slow(content);
    slow.slowOnRead = 1;
    auto shortDeadline = limits;
    shortDeadline.maxProcessingTimeMilliseconds = 1;
    assert(parsing::preflightOfficeContainer(slow.source(), shortDeadline).code ==
           parsing::OfficePreflightCode::processingTimeout);
    assert(slow.readCount == 1);
  }

  assert(validZip.size() >= 22);
  const auto eocdOffset = validZip.size() - 22;
  const auto directoryOffset =
      static_cast<std::uint32_t>(validZip[eocdOffset + 16]) |
      (static_cast<std::uint32_t>(validZip[eocdOffset + 17]) << 8U) |
      (static_cast<std::uint32_t>(validZip[eocdOffset + 18]) << 16U) |
      (static_cast<std::uint32_t>(validZip[eocdOffset + 19]) << 24U);
  assert(directoryOffset > 0 && directoryOffset < eocdOffset);
  for (const std::size_t length : {std::size_t{4}, std::size_t{21},
                                   std::size_t{directoryOffset - 1},
                                   std::size_t{directoryOffset + 10},
                                   eocdOffset, validZip.size() - 1}) {
    MemoryOfficeSource truncated(validZip.first(length));
    assert(parsing::preflightOfficeContainer(truncated.source(), limits).code ==
           parsing::OfficePreflightCode::corruptedContainer);
  }

  // Corrupt central-directory bounds and local-header offsets. The callback's
  // range assertions above must still hold for every rejected input.
  for (const auto offset : {eocdOffset + 12, eocdOffset + 16,
                            std::size_t{directoryOffset + 42}}) {
    std::vector<std::uint8_t> corrupted(validZip.begin(), validZip.end());
    replace32(corrupted, offset, 0xfffffffeU);
    MemoryOfficeSource reader(corrupted);
    assert(parsing::preflightOfficeContainer(reader.source(), limits).code ==
           parsing::OfficePreflightCode::corruptedContainer);
  }

  std::vector<std::uint8_t> outOfBoundsHeader(validZip.begin(), validZip.end());
  replace32(outOfBoundsHeader, eocdOffset + 12, 1);
  replace32(outOfBoundsHeader, eocdOffset + 16,
            static_cast<std::uint32_t>(eocdOffset - 1));
  MemoryOfficeSource bounded(outOfBoundsHeader);
  assert(parsing::preflightOfficeContainer(bounded.source(), limits).code ==
         parsing::OfficePreflightCode::corruptedContainer);
  // Signature and tail are in range; the 46-byte header would cross EOF and
  // must be rejected without passing that request to the callback.
  assert(bounded.readCount == 2);
}

void testNonRegularOfficeSource() {
#if defined(__unix__) || defined(__APPLE__)
  const auto directoryPattern =
      (std::filesystem::temp_directory_path() /
       "nitro-office-preflight-fifo-XXXXXX").string();
  std::vector<char> directoryName(directoryPattern.begin(), directoryPattern.end());
  directoryName.push_back('\0');
  const auto createdDirectory = mkdtemp(directoryName.data());
  assert(createdDirectory != nullptr);
  const std::filesystem::path directory(createdDirectory);
  const auto fifoPath = directory / "input.fifo";
  assert(mkfifo(fifoPath.c_str(), 0600) == 0);

  // Opening a FIFO before rejecting its unavailable file size would block.
  // Isolate the call so this regression can fail without hanging the suite.
  const auto child = fork();
  assert(child >= 0);
  if (child == 0) {
    const auto result = parsing::preflightOfficeContainer(
        fifoPath, generousPreflightLimits());
    _exit(result.code == parsing::OfficePreflightCode::corruptedContainer ? 0 : 1);
  }
  const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(2);
  int status = 0;
  pid_t observed = 0;
  do {
    observed = waitpid(child, &status, WNOHANG);
    if (observed == -1 && errno == EINTR) {
      observed = 0;
      continue;
    }
    if (observed != 0)
      break;
    std::this_thread::sleep_for(std::chrono::milliseconds(1));
  } while (std::chrono::steady_clock::now() < deadline);
  const bool completed = observed == child;
  if (observed == 0) {
    kill(child, SIGKILL);
    while (waitpid(child, &status, 0) == -1 && errno == EINTR) {}
  }
  assert(std::filesystem::remove(fifoPath));
  assert(std::filesystem::remove(directory));
  assert(completed && WIFEXITED(status) && WEXITSTATUS(status) == 0);
#endif
}

parsing::OfficePreflightLimits productionFixturePreflightLimits() {
  return {
      .maxDecompressedSizeBytes = 1024ULL * 1024ULL * 1024ULL,
      .maxXmlDepth = 128,
      .maxRelationshipCount = 100'000,
      .maxSharedStringCount = 5'000'000,
      .maxStyleCount = 250'000,
      .maxFormulaCount = 1'000'000,
      .maxFormulaDepth = 64,
      .maxRowCount = 1'048'576,
      .maxColumnCount = 16'384,
      .maxPopulatedCellCount = 5'000'000,
      .maxEmbeddedObjectCount = 2'000,
      .maxDecodedImagePixels = 100'000'000,
      .maxProcessingTimeMilliseconds = 120'000,
  };
}

std::vector<std::uint8_t> pngHeader(std::uint32_t width,
                                    std::uint32_t height) {
  std::vector<std::uint8_t> result{
      0x89, 'P', 'N', 'G', 0x0d, 0x0a, 0x1a, 0x0a,
      0,    0,   0,   13,  'I',  'H',  'D',  'R',
  };
  result.push_back(static_cast<std::uint8_t>(width >> 24U));
  result.push_back(static_cast<std::uint8_t>(width >> 16U));
  result.push_back(static_cast<std::uint8_t>(width >> 8U));
  result.push_back(static_cast<std::uint8_t>(width));
  result.push_back(static_cast<std::uint8_t>(height >> 24U));
  result.push_back(static_cast<std::uint8_t>(height >> 16U));
  result.push_back(static_cast<std::uint8_t>(height >> 8U));
  result.push_back(static_cast<std::uint8_t>(height));
  return result;
}

std::vector<std::uint8_t> webpHeader(std::string_view encoding,
                                     std::uint32_t width,
                                     std::uint32_t height) {
  assert(encoding == "VP8X" || encoding == "VP8 " || encoding == "VP8L");
  std::vector<std::uint8_t> result(30, 0);
  std::copy_n("RIFF", 4, result.begin());
  std::copy_n("WEBP", 4, result.begin() + 8);
  std::copy(encoding.begin(), encoding.end(), result.begin() + 12);
  if (encoding == "VP8X") {
    --width;
    --height;
    result[24] = static_cast<std::uint8_t>(width);
    result[25] = static_cast<std::uint8_t>(width >> 8U);
    result[26] = static_cast<std::uint8_t>(width >> 16U);
    result[27] = static_cast<std::uint8_t>(height);
    result[28] = static_cast<std::uint8_t>(height >> 8U);
    result[29] = static_cast<std::uint8_t>(height >> 16U);
  } else if (encoding == "VP8 ") {
    result[23] = 0x9d;
    result[24] = 0x01;
    result[25] = 0x2a;
    result[26] = static_cast<std::uint8_t>(width);
    result[27] = static_cast<std::uint8_t>(width >> 8U);
    result[28] = static_cast<std::uint8_t>(height);
    result[29] = static_cast<std::uint8_t>(height >> 8U);
  } else {
    --width;
    --height;
    result[20] = 0x2f;
    result[21] = static_cast<std::uint8_t>(width);
    result[22] = static_cast<std::uint8_t>(
        ((width >> 8U) & 0x3fU) | ((height & 0x03U) << 6U));
    result[23] = static_cast<std::uint8_t>(height >> 2U);
    result[24] = static_cast<std::uint8_t>((height >> 10U) & 0x0fU);
  }
  return result;
}

std::vector<std::uint8_t> tiffHeader(std::uint32_t width,
                                     std::uint32_t height) {
  std::vector<std::uint8_t> result{'I', 'I'};
  append16(result, 42);
  append32(result, 8);
  append16(result, 2);
  append16(result, 256);
  append16(result, 4);
  append32(result, 1);
  append32(result, width);
  append16(result, 257);
  append16(result, 4);
  append32(result, 1);
  append32(result, height);
  append32(result, 0);
  return result;
}

std::vector<std::uint8_t> dibHeader(std::uint32_t width,
                                    std::uint32_t height) {
  std::vector<std::uint8_t> result;
  append32(result, 40);
  append32(result, width);
  append32(result, height);
  result.resize(40, 0);
  return result;
}

std::vector<std::uint8_t> icoHeader(std::uint8_t width,
                                    std::uint8_t height) {
  std::vector<std::uint8_t> result;
  append16(result, 0);
  append16(result, 1);
  append16(result, 1);
  result.push_back(width);
  result.push_back(height);
  result.resize(22, 0);
  return result;
}

// Ticks in nanoseconds so a unit mistake against the 50 ms budget shows up.
struct FakeQueryClock {
  using rep = std::int64_t;
  using period = std::nano;
  using duration = std::chrono::duration<rep, period>;
  using time_point = std::chrono::time_point<FakeQueryClock>;
  static inline time_point current{};
  static time_point now() noexcept { return current; }
};

void testPresentationPointRetry() {
  using margelo::nitro::fileviewer::libreoffice::PresentationQueryResult;
  using margelo::nitro::fileviewer::libreoffice::PresentationStatus;
  const parsing::PresentationQueryBinding binding{
      false, "1", 0, 0, 0, 0, 2, 3, 19201, 10801, 9600, 5408};
  // Replies captured from the engine on the iOS simulator (2026-11-13): a
  // normal slide tap, and the same tap with the query thread stalled 120 ms.
  const auto inert = parsing::parsePresentationQuery(
      R"({ "commandName": ".uno:NFVPresentationPoint", "commandValues": { "schema": 1, "status": "inert", "reason": "paper", "request": "1", "view": 0, "currentPart": 0, "mode": 0, "part": 0, "x": 9600, "y": 5408, "slideId": 3, "version": 36, "widthTwips": 19201, "heightTwips": 10801, "hidden": false, "nextPart": 1}})",
      binding);
  assert(inert && inert->status == PresentationStatus::inert && inert->nextPart == 1 &&
         inert->reason == "paper");
  const auto spent = parsing::parsePresentationQuery(
      R"({ "commandName": ".uno:NFVPresentationPoint", "commandValues": { "schema": 1, "status": "unknown", "reason": "work-limit", "request": "1", "view": 0, "currentPart": 0, "mode": 0, "part": 0, "x": 9600, "y": 5408, "slideId": 3, "version": 36, "widthTwips": 19201, "heightTwips": 10801, "hidden": false}})",
      binding);
  assert(spent && spent->status == PresentationStatus::unknown && spent->nextPart == -1 &&
         spent->reason == "work-limit");

  struct Reply {
    Error error;
    PresentationQueryResult result;
    std::int64_t nanoseconds;
  };
  constexpr std::int64_t ms = 1'000'000;
  const auto reply = [](PresentationStatus status, const char* reason, std::int64_t nanoseconds, int next = -1) {
    PresentationQueryResult result;
    result.status = status;
    result.reason = reason;
    result.nextPart = next;
    return Reply{{}, result, nanoseconds};
  };
  // Each fake attempt advances the fake clock by its own duration.
  const auto run = [](std::vector<Reply> replies, PresentationQueryResult& output) {
    std::size_t calls = 0;
    const Error error = parsing::queryPresentationPointWithRetry<FakeQueryClock>(
        [&](PresentationQueryResult& value) {
          assert(calls < replies.size());
          FakeQueryClock::current += std::chrono::nanoseconds(replies[calls].nanoseconds);
          value = replies[calls].result;
          return replies[calls++].error;
        },
        output);
    return std::pair<Error, std::size_t>{error, calls};
  };
  const auto unknown = PresentationStatus::unknown;
  const auto inertStatus = PresentationStatus::inert;
  PresentationQueryResult output;

  // A slow unknown is asked exactly once more, and the second answer is used.
  auto [error, calls] = run({reply(unknown, "work-limit", 124 * ms), reply(inertStatus, "paper", 1 * ms, 1)}, output);
  assert(!error && calls == 2 && output.status == inertStatus && output.nextPart == 1 && output.reason == "paper");
  // Any slow engine unknown is repeated whatever its reason: the engine reports
  // a spent budget as work-limit, navigation-work-limit or (while bounding a
  // custom shape) unsupported-custom-geometry, and a slow fixed answer only
  // repeats once.
  for (const char* reason : {"navigation-work-limit", "unsupported-custom-geometry", "unresolved-bookmark", "unsupported-hit"}) {
    std::tie(error, calls) = run({reply(unknown, reason, 60 * ms), reply(inertStatus, "content", 1 * ms, 1)}, output);
    assert(!error && calls == 2 && output.status == inertStatus && output.reason == "content");
  }
  // Exactly the budget counts as spent; one nanosecond less does not.
  std::tie(error, calls) = run({reply(unknown, "work-limit", 50 * ms), reply(inertStatus, "paper", 1 * ms, 1)}, output);
  assert(!error && calls == 2 && output.status == inertStatus);
  std::tie(error, calls) = run({reply(unknown, "work-limit", 50 * ms - 1), reply(inertStatus, "paper", 1 * ms, 1)}, output);
  assert(!error && calls == 1 && output.status == unknown);
  // A faster unknown cannot be a spent budget (the engine's clock starts
  // inside the call), so it is a fixed limit and is not repeated.
  for (const char* fixed : {"work-limit", "navigation-work-limit", "view-work-limit", "uncached-bounds"}) {
    std::tie(error, calls) = run({reply(unknown, fixed, 49 * ms), reply(inertStatus, "paper", 1 * ms, 1)}, output);
    assert(!error && calls == 1 && output.status == unknown && output.reason == fixed);
  }
  // Only once: a second slow unknown still leaves the caller still.
  std::tie(error, calls) = run({reply(unknown, "work-limit", 120 * ms), reply(unknown, "work-limit", 120 * ms), reply(inertStatus, "paper", 1 * ms, 1)}, output);
  assert(!error && calls == 2 && output.status == unknown && output.reason == "work-limit");
  // Determinate replies are never repeated, however slow.
  std::tie(error, calls) = run({reply(inertStatus, "paper", 200 * ms, 1), reply(unknown, "work-limit", 1 * ms)}, output);
  assert(!error && calls == 1 && output.status == inertStatus);
  std::tie(error, calls) = run({reply(PresentationStatus::link, "slide-link", 200 * ms), reply(inertStatus, "paper", 1 * ms, 1)}, output);
  assert(!error && calls == 1 && output.status == PresentationStatus::link);
  std::tie(error, calls) = run({reply(PresentationStatus::blocked, "object-macro", 200 * ms), reply(inertStatus, "paper", 1 * ms, 1)}, output);
  assert(!error && calls == 1 && output.status == PresentationStatus::blocked);
  // A bridge guard exit carries no engine reason and is not repeated.
  std::tie(error, calls) = run({reply(unknown, "", 200 * ms), reply(inertStatus, "paper", 1 * ms, 1)}, output);
  assert(!error && calls == 1 && output.status == unknown && output.reason.empty());
  // A first-call error is returned at once; a second-call error is returned.
  Reply failed = reply(unknown, "work-limit", 200 * ms);
  failed.error = Error{ErrorCode::renderFailed, "closed"};
  std::tie(error, calls) = run({failed, reply(inertStatus, "paper", 1 * ms, 1)}, output);
  assert(error && error.code == ErrorCode::renderFailed && calls == 1);
  Reply laterFailure = reply(unknown, "", 1 * ms);
  laterFailure.error = Error{ErrorCode::decryptedCellLimitExceeded, "limit"};
  std::tie(error, calls) = run({reply(unknown, "work-limit", 200 * ms), laterFailure}, output);
  assert(error && error.code == ErrorCode::decryptedCellLimitExceeded && calls == 2);
}

} // namespace

int main() {
  excluded_document_security_tests::run();
  const TileRequest valid{
      .part = 0,
      .pixelWidth = 256,
      .pixelHeight = 128,
      .xTwips = 0,
      .yTwips = 0,
      .widthTwips = 3840,
      .heightTwips = 1920,
  };
  assert(valid.pixelByteCount() == 256U * 128U * 4U);

  auto invalid = valid;
  invalid.pixelWidth = 0;
  assert(!invalid.pixelByteCount());

  invalid = valid;
  invalid.xTwips = -1;
  assert(!invalid.pixelByteCount());

  invalid = valid;
  invalid.pixelWidth = std::numeric_limits<int>::max();
  invalid.pixelHeight = std::numeric_limits<int>::max();
  const auto hugeByteCount = invalid.pixelByteCount();
  if (hugeByteCount) {
    assert(*hugeByteCount > 128U * 1024U * 1024U);
  }

  assert(!validateSpreadsheetDataArea(
      SpreadsheetDataArea{.lastColumnIndex = 9, .lastRowIndex = 19}, 20, 10));
  assert(validateSpreadsheetDataArea(
             SpreadsheetDataArea{.lastColumnIndex = 9, .lastRowIndex = 20},
             20, 10)
             .code == ErrorCode::decryptedCellLimitExceeded);
  assert(validateSpreadsheetDataArea(
             SpreadsheetDataArea{.lastColumnIndex = 10, .lastRowIndex = 19},
             20, 10)
             .code == ErrorCode::decryptedCellLimitExceeded);
  assert(validateSpreadsheetDataArea(
             SpreadsheetDataArea{.lastColumnIndex = -1, .lastRowIndex = 0},
             20, 10)
             .code == ErrorCode::loadFailed);
  assert(validateSpreadsheetDataArea(
             SpreadsheetDataArea{.lastColumnIndex = 0, .lastRowIndex = 0},
             0, 10)
             .code == ErrorCode::invalidConfiguration);

  const auto page = parsing::parsePageRectangle(" 0, 15, 12240, 15840 ");
  assert(page && page->xTwips == 0 && page->yTwips == 15);
  assert(page->widthTwips == 12240 && page->heightTwips == 15840);
  assert(!parsing::parsePageRectangle("0,0,-1,20"));
  assert(!parsing::parsePageRectangle("0,0,20,20,extra"));
  const auto selectionRectangles = parsing::parseRectangleList(
      "0,0,20,30; 40,50,60,70");
  assert(selectionRectangles && selectionRectangles->size() == 2);
  assert(selectionRectangles->at(1).xTwips == 40);
  assert(parsing::parseRectangleList("0,0,20,30;")->size() == 1);
  assert(parsing::parseRectangleList("EMPTY")->empty());
  assert(!parsing::parseRectangleList("0,0,20,30;broken"));

  const auto sheetInfo = parsing::parsePartInfo(
      R"({ "visible": "0", "selected": "1", "rtllayout": "1" })");
  assert(sheetInfo && !sheetInfo->visible && sheetInfo->selected &&
         sheetInfo->rightToLeft);
  const auto slideInfo = parsing::parsePartInfo(
      R"({ "visible": "1", "selected": "0", "masterPageCount": "3", "mode": "0" })");
  assert(slideInfo && slideInfo->visible && slideInfo->masterPageCount == 3 &&
         slideInfo->mode == 0);
  assert(!parsing::parsePartInfo(R"({ "visible": "maybe" })"));
  assert(!parsing::parsePartInfo(R"({ "selected": "1" })"));

  const auto preflightPath =
      std::filesystem::temp_directory_path() / "nitro-office-preflight-test.zip";
  writeStoredZip(
      preflightPath,
      {
          {"xl/_rels/workbook.xml.rels",
           bytes("<Relationships><Relationship Id=\"rId1\" "
                 "Type=\"http://schemas.openxmlformats.org/officeDocument/"
                 "2006/relationships/worksheet\" "
                 "Target=\"worksheets/sheet1.xml\"/></Relationships>")},
          {"xl/sharedStrings.xml",
           bytes("<sst><si><t>one</t></si><si><t>two</t></si></sst>")},
          {"xl/styles.xml", bytes("<styleSheet><cellXfs><xf/><xf/></cellXfs></styleSheet>")},
          {"xl/worksheets/sheet1.xml",
           bytes("<worksheet><sheetData><row r=\"2\"><c r=\"B2\"><f>SUM((1))</f>"
                 "</c><c r=\"C2\"/></row></sheetData></worksheet>")},
          {"xl/media/image1.png", pngHeader(640, 480)},
          {"xl/embeddings/object1.bin", bytes("inert")},
      });
  auto preflight = parsing::preflightOfficeContainer(
      preflightPath, generousPreflightLimits());
  assert(preflight.code == parsing::OfficePreflightCode::success);
  assert(preflight.relationshipCount == 1);
  assert(preflight.sharedStringCount == 2);
  assert(preflight.styleCount == 2);
  assert(preflight.formulaCount == 1);
  assert(preflight.populatedCellCount == 2);
  assert(preflight.embeddedObjectCount == 1);
  assertMemoryPreflightParity(preflightPath, generousPreflightLimits());
  testMemoryOfficeSource(readBinaryFile(preflightPath));
  testNonRegularOfficeSource();
  testPresentationPointRetry();

  auto constrained = generousPreflightLimits();
  constrained.maxRelationshipCount = 0;
  assert(parsing::preflightOfficeContainer(preflightPath, constrained).code ==
         parsing::OfficePreflightCode::relationshipLimit);
  constrained = generousPreflightLimits();
  constrained.maxSharedStringCount = 1;
  assert(parsing::preflightOfficeContainer(preflightPath, constrained).code ==
         parsing::OfficePreflightCode::sharedStringLimit);
  constrained = generousPreflightLimits();
  constrained.maxFormulaCount = 0;
  assert(parsing::preflightOfficeContainer(preflightPath, constrained).code ==
         parsing::OfficePreflightCode::formulaLimit);
  assertMemoryPreflightParity(preflightPath, constrained);
  constrained = generousPreflightLimits();
  constrained.maxPopulatedCellCount = 1;
  assert(parsing::preflightOfficeContainer(preflightPath, constrained).code ==
         parsing::OfficePreflightCode::populatedCellLimit);
  assertMemoryPreflightParity(preflightPath, constrained);
  constrained = generousPreflightLimits();
  constrained.maxStyleCount = 1;
  assert(parsing::preflightOfficeContainer(preflightPath, constrained).code ==
         parsing::OfficePreflightCode::styleLimit);
  constrained = generousPreflightLimits();
  constrained.maxFormulaDepth = 1;
  assert(parsing::preflightOfficeContainer(preflightPath, constrained).code ==
         parsing::OfficePreflightCode::formulaDepthLimit);

  writeStoredZip(
      preflightPath,
      {{"[Content_Types].xml",
        bytes("<Types><Override PartName=\"/word/document.xml\" "
              "ContentType=\"application/vnd.ms-word.document.macroEnabled."
              "main+xml\"/></Types>")},
       {"word/document.xml", bytes("<document><body><p/></body></document>")},
       {"word/_rels/document.xml.rels",
        bytes("<Relationships>"
              "<Relationship Id=\"externalImage\" "
              "Type=\"http://schemas.openxmlformats.org/officeDocument/2006/"
              "relationships/image\" Target=\"https://example.invalid/"
              "remote.png\" TargetMode=\"External\"/>"
              "<Relationship Id=\"externalTemplate\" "
              "Type=\"http://schemas.openxmlformats.org/officeDocument/2006/"
              "relationships/attachedTemplate\" "
              "Target=\"https://example.invalid/template.dotm\" "
              "TargetMode=\"External\"/>"
              "<Relationship Id=\"macroProject\" "
              "Type=\"http://schemas.microsoft.com/office/2006/relationships/"
              "vbaProject\" Target=\"vbaProject.bin\"/>"
              "</Relationships>")},
       {"word/vbaProject.bin", bytes("NFV-INERT-VBA-PROJECT")},
       {"word/vbaData.xml", bytes("<vbaData/>")},
       {"word/activeX/activeX1.bin", bytes("NFV-INERT-ACTIVEX")},
       {"customUI/customUI.xml", bytes("<customUI/>")},
       {"word/macros/project.bin", bytes("NFV-INERT-MACRO-PROJECT")},
       {"word/scripts/script.xml", bytes("<script>must-not-run</script>")},
       {"word/embeddings/oleObject1.bin", bytes("NFV-INERT-OLE-OBJECT")}});
  preflight = parsing::preflightOfficeContainer(
      preflightPath, generousPreflightLimits());
  assert(preflight.code == parsing::OfficePreflightCode::success);
  assert(preflight.relationshipCount == 3);
  assert(preflight.externalRelationshipCount == 2);
  assert(preflight.activeContentCount == 6);
  assert(preflight.embeddedObjectCount == 7);
  assertMemoryPreflightParity(preflightPath, generousPreflightLimits());
  constrained = generousPreflightLimits();
  constrained.maxEmbeddedObjectCount = 6;
  assert(parsing::preflightOfficeContainer(preflightPath, constrained).code ==
         parsing::OfficePreflightCode::embeddedObjectLimit);

  writeStoredZip(
      preflightPath,
      {{"xl/worksheets/sheet1.xml",
        bytes("<worksheet><sheetData><row r=\"1\"><c r=\"A1\">"
              "<f>A1</f></c></row></sheetData></worksheet>")}});
  assert(parsing::preflightOfficeContainer(preflightPath,
                                           generousPreflightLimits())
             .code == parsing::OfficePreflightCode::formulaCycle);

  const auto tableRelationship = bytes(
      "<Relationships><Relationship Id=\"rIdTable1\" "
      "Type=\"http://schemas.openxmlformats.org/officeDocument/2006/"
      "relationships/table\" Target=\"../tables/table1.xml\"/>"
      "</Relationships>");
  const auto oneSheetRelationships = bytes(
      "<Relationships><Relationship Id=\"rId1\" "
      "Type=\"http://schemas.openxmlformats.org/officeDocument/2006/"
      "relationships/worksheet\" Target=\"worksheets/sheet1.xml\"/>"
      "</Relationships>");
  const auto twoSheetRelationships = bytes(
      "<Relationships>"
      "<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/"
      "officeDocument/2006/relationships/worksheet\" "
      "Target=\"worksheets/sheet1.xml\"/>"
      "<Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/"
      "officeDocument/2006/relationships/worksheet\" "
      "Target=\"worksheets/sheet2.xml\"/>"
      "</Relationships>");

  writeStoredZip(
      preflightPath,
      {{"xl/workbook.xml",
        bytes("<workbook><sheets>"
              "<sheet name=\"Sheet1\" r:id=\"rId1\"/>"
              "<sheet name=\"Sheet2\" r:id=\"rId2\"/>"
              "<sheet name=\"Sheet3\" r:id=\"rId3\"/>"
              "</sheets></workbook>")},
       {"xl/_rels/workbook.xml.rels",
        bytes("<Relationships>"
              "<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/"
              "officeDocument/2006/relationships/worksheet\" "
              "Target=\"worksheets/sheet1.xml\"/>"
              "<Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/"
              "officeDocument/2006/relationships/worksheet\" "
              "Target=\"worksheets/sheet2.xml\"/>"
              "<Relationship Id=\"rId3\" Type=\"http://schemas.openxmlformats.org/"
              "officeDocument/2006/relationships/worksheet\" "
              "Target=\"worksheets/sheet3.xml\"/>"
              "</Relationships>")},
       {"xl/worksheets/sheet1.xml",
        bytes("<worksheet><sheetData><row r=\"1\"><c r=\"A1\">"
              "<f>SUM('Sheet2:Sheet3'!A1)</f>"
              "</c></row></sheetData></worksheet>")},
       {"xl/worksheets/sheet2.xml",
        bytes("<worksheet><sheetData><row r=\"1\"><c r=\"A1\">"
              "<f>1</f></c></row></sheetData></worksheet>")},
       {"xl/worksheets/sheet3.xml",
        bytes("<worksheet><sheetData><row r=\"1\"><c r=\"A1\">"
              "<f>Sheet1!A1</f></c></row></sheetData></worksheet>")}});
  assert(parsing::preflightOfficeContainer(preflightPath,
                                           generousPreflightLimits())
             .code == parsing::OfficePreflightCode::formulaCycle);

  writeStoredZip(
      preflightPath,
      {{"content.xml",
        bytes("<document>"
              "<table table:name=\"Summary\"><table-row/>"
              "<table-row><table-cell "
              "table:formula=\"of:=COUNTIF([$'Data 2026'.A1:.A2];1)\"/>"
              "</table-row></table>"
              "<table table:name=\"Data 2026\"><table-row>"
              "<table-cell office:value-type=\"float\"/>"
              "</table-row><table-row>"
              "<table-cell office:value-type=\"float\"/>"
              "</table-row></table>"
              "</document>")}});
  assert(parsing::preflightOfficeContainer(preflightPath,
                                           generousPreflightLimits())
             .code == parsing::OfficePreflightCode::success);

  writeStoredZip(
      preflightPath,
      {{"xl/workbook.xml",
        bytes("<workbook><sheets>"
              "<sheet name=\"Sheet1\" r:id=\"rId1\"/>"
              "<sheet name=\"Sheet Two\" r:id=\"rId2\"/>"
              "</sheets><definedNames>"
              "<definedName name=\"Scoped\">1</definedName>"
              "<definedName name=\"Scoped\" localSheetId=\"1\">"
              "Sheet1!$A$1</definedName>"
              "</definedNames></workbook>")},
       {"xl/_rels/workbook.xml.rels", twoSheetRelationships},
       {"xl/worksheets/sheet1.xml",
        bytes("<worksheet><sheetData><row r=\"1\"><c r=\"A1\">"
              "<f>'sHeEt TwO'!Scoped</f>"
              "</c></row></sheetData></worksheet>")},
       {"xl/worksheets/sheet2.xml", bytes("<worksheet/>")}});
  preflight = parsing::preflightOfficeContainer(preflightPath,
                                                generousPreflightLimits());
  assert(preflight.code == parsing::OfficePreflightCode::formulaCycle);
  assert(preflight.formulaCount == 3);

  writeStoredZip(
      preflightPath,
      {{"xl/workbook.xml",
        bytes("<workbook><sheets>"
              "<sheet name=\"Sheet1\" r:id=\"rId1\"/>"
              "<sheet name=\"Sheet Two\" r:id=\"rId2\"/>"
              "</sheets><definedNames>"
              "<definedName name=\"Bridge\">'Sheet Two'!LocalOnly"
              "</definedName>"
              "<definedName name=\"LocalOnly\" localSheetId=\"1\">"
              "Bridge</definedName>"
              "</definedNames></workbook>")},
       {"xl/_rels/workbook.xml.rels", twoSheetRelationships}});
  preflight = parsing::preflightOfficeContainer(preflightPath,
                                                generousPreflightLimits());
  assert(preflight.code == parsing::OfficePreflightCode::formulaCycle);
  assert(preflight.formulaCount == 2);

  writeStoredZip(
      preflightPath,
      {{"xl/workbook.xml",
        bytes("<workbook><sheets><sheet name=\"Sheet1\" r:id=\"rId1\"/>"
              "</sheets><definedNames><definedName name=\"Sheet1\">"
              "Sheet1!$B$1</definedName></definedNames></workbook>")},
       {"xl/_rels/workbook.xml.rels", oneSheetRelationships},
       {"xl/worksheets/sheet1.xml",
        bytes("<worksheet><sheetData><row r=\"1\"><c r=\"B1\">"
              "<f>Sheet1!$A$1</f>"
              "</c></row></sheetData></worksheet>")}});
  preflight = parsing::preflightOfficeContainer(preflightPath,
                                                generousPreflightLimits());
  assert(preflight.code == parsing::OfficePreflightCode::success);
  assert(preflight.formulaCount == 2);

  writeStoredZip(
      preflightPath,
      {{"xl/workbook.xml",
        bytes("<workbook><sheets><sheet name=\"Sheet1\" r:id=\"rId1\"/>"
              "</sheets><definedNames>"
              "<definedName name=\"Outer\">Inner</definedName>"
              "<definedName name=\"Inner\">Table1[@Amount]</definedName>"
              "</definedNames></workbook>")},
       {"xl/_rels/workbook.xml.rels", oneSheetRelationships},
       {"xl/worksheets/_rels/sheet1.xml.rels", tableRelationship},
       {"xl/worksheets/sheet1.xml",
        bytes("<worksheet><sheetData><row r=\"2\">"
              "<c r=\"A2\"><f>B2</f></c>"
              "<c r=\"B2\"><f>Outer</f></c>"
              "</row></sheetData></worksheet>")},
       {"xl/tables/table1.xml",
        bytes("<table name=\"Table1\" displayName=\"Table1\" "
              "ref=\"A1:B3\" headerRowCount=\"1\" totalsRowCount=\"0\">"
              "<tableColumns count=\"2\">"
              "<tableColumn id=\"1\" name=\"Amount\"/>"
              "<tableColumn id=\"2\" name=\"Calculated\"/>"
              "</tableColumns></table>")}});
  preflight = parsing::preflightOfficeContainer(preflightPath,
                                                generousPreflightLimits());
  assert(preflight.code == parsing::OfficePreflightCode::formulaCycle);
  assert(preflight.formulaCount == 4);
  assertMemoryPreflightParity(preflightPath, generousPreflightLimits());

  // Keep the short-column regression above, and also force selector tokens
  // beyond small-string storage. Nested names must retain the selected column
  // after tokenization for both cyclic and valid acyclic dependency graphs.
  const std::string longStructuredColumn =
      "AmountColumnWithANameLongEnoughToRequireHeapAllocationDuringTokenization";
  for (const auto &selector : {"Table1[@" + longStructuredColumn + "]",
                               "Table1[[#This Row],[" + longStructuredColumn +
                                   "]]"}) {
    for (const bool cyclic : {true, false}) {
      writeStoredZip(
          preflightPath,
          {{"xl/workbook.xml",
            bytes("<workbook><sheets><sheet name=\"Sheet1\" r:id=\"rId1\"/>"
                  "</sheets><definedNames>"
                  "<definedName name=\"Outer\">Inner</definedName>"
                  "<definedName name=\"Inner\">" + selector +
                  "</definedName></definedNames></workbook>")},
           {"xl/_rels/workbook.xml.rels", oneSheetRelationships},
           {"xl/worksheets/_rels/sheet1.xml.rels", tableRelationship},
           {"xl/worksheets/sheet1.xml",
            bytes(std::string("<worksheet><sheetData><row r=\"2\">"
                              "<c r=\"A2\"><f>") +
                  (cyclic ? "B2" : "1") +
                  "</f></c><c r=\"B2\"><f>Outer</f></c>"
                  "</row></sheetData></worksheet>")},
           {"xl/tables/table1.xml",
            bytes("<table name=\"Table1\" displayName=\"Table1\" "
                  "ref=\"A1:B3\" headerRowCount=\"1\" totalsRowCount=\"0\">"
                  "<tableColumns count=\"2\">"
                  "<tableColumn id=\"1\" name=\"" + longStructuredColumn +
                  "\"/><tableColumn id=\"2\" name=\"Calculated\"/>"
                  "</tableColumns></table>")}});
      preflight = parsing::preflightOfficeContainer(
          preflightPath, generousPreflightLimits());
      assert(preflight.code == (cyclic ? parsing::OfficePreflightCode::formulaCycle
                                       : parsing::OfficePreflightCode::success));
      assert(preflight.formulaCount == 4);
      assertMemoryPreflightParity(preflightPath, generousPreflightLimits());
    }
  }

  writeStoredZip(
      preflightPath,
      {{"xl/workbook.xml",
        bytes("<workbook><sheets><sheet name=\"Sheet1\" r:id=\"rId1\"/>"
              "</sheets><definedNames>"
              "<definedName name=\"CurrentAmount\">[@Amount]</definedName>"
              "</definedNames></workbook>")},
       {"xl/_rels/workbook.xml.rels", oneSheetRelationships},
       {"xl/worksheets/_rels/sheet1.xml.rels", tableRelationship},
       {"xl/worksheets/sheet1.xml",
        bytes("<worksheet><sheetData>"
              "<row r=\"2\"><c r=\"A2\"><f>1</f></c>"
              "<c r=\"B2\"><f>CurrentAmount</f></c></row>"
              "<row r=\"3\"><c r=\"A3\"><f>B2</f></c></row>"
              "</sheetData></worksheet>")},
       {"xl/tables/table1.xml",
        bytes("<table name=\"Table1\" displayName=\"Table1\" "
              "ref=\"A1:B3\" headerRowCount=\"1\" totalsRowCount=\"0\">"
              "<tableColumns count=\"2\">"
              "<tableColumn id=\"1\" name=\"Amount\"/>"
              "<tableColumn id=\"2\" name=\"Calculated\"/>"
              "</tableColumns></table>")}});
  preflight = parsing::preflightOfficeContainer(preflightPath,
                                                generousPreflightLimits());
  assert(preflight.code == parsing::OfficePreflightCode::success);
  assert(preflight.formulaCount == 4);
  assertMemoryPreflightParity(preflightPath, generousPreflightLimits());
  constrained = generousPreflightLimits();
  constrained.maxFormulaDepth = 3;
  assert(parsing::preflightOfficeContainer(preflightPath, constrained).code ==
         parsing::OfficePreflightCode::formulaDepthLimit);

  writeStoredZip(
      preflightPath,
      {{"xl/worksheets/sheet1.xml",
        bytes("<worksheet><sheetData><row r=\"1\">"
              "<c r=\"A1\"><f>B1</f></c>"
              "<c r=\"B1\"><f>C1</f></c>"
              "<c r=\"C1\"><f>1</f></c>"
              "</row></sheetData></worksheet>")}});
  constrained = generousPreflightLimits();
  constrained.maxFormulaDepth = 2;
  assert(parsing::preflightOfficeContainer(preflightPath, constrained).code ==
         parsing::OfficePreflightCode::formulaDepthLimit);

  writeStoredZip(
      preflightPath,
      {{"xl/worksheets/sheet1.xml",
        bytes("<worksheet><sheetData><row r=\"1\">"
              "<c r=\"A1\"><f>SUM(B1:B3)</f></c>"
              "</row><row r=\"2\"><c r=\"B2\"><f>A1</f></c>"
              "</row></sheetData></worksheet>")}});
  assert(parsing::preflightOfficeContainer(preflightPath,
                                           generousPreflightLimits())
             .code == parsing::OfficePreflightCode::formulaCycle);

  writeStoredZip(
      preflightPath,
      {{"xl/worksheets/sheet1.xml",
        bytes("<worksheet><sheetData><row r=\"1\">"
              "<c r=\"A1\"><f>SUM(B:B)</f></c>"
              "</row><row r=\"2\"><c r=\"B2\"><f>A1</f></c>"
              "</row></sheetData></worksheet>")}});
  assert(parsing::preflightOfficeContainer(preflightPath,
                                           generousPreflightLimits())
             .code == parsing::OfficePreflightCode::formulaCycle);

  writeStoredZip(
      preflightPath,
      {{"xl/workbook.xml",
        bytes("<workbook><sheets>"
              "<sheet name=\"Sheet One\" r:id=\"rId1\"/>"
              "<sheet name=\"Sheet2\" r:id=\"rId2\"/>"
              "</sheets></workbook>")},
       {"xl/_rels/workbook.xml.rels",
        bytes("<Relationships>"
              "<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/"
              "officeDocument/2006/relationships/worksheet\" "
              "Target=\"worksheets/sheet1.xml\"/>"
              "<Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/"
              "officeDocument/2006/relationships/worksheet\" "
              "Target=\"worksheets/sheet2.xml\"/>"
              "</Relationships>")},
       {"xl/worksheets/sheet1.xml",
        bytes("<worksheet><sheetData><row r=\"1\"><c r=\"A1\">"
              "<f>Sheet2!A1</f></c></row></sheetData></worksheet>")},
       {"xl/worksheets/sheet2.xml",
        bytes("<worksheet><sheetData><row r=\"1\"><c r=\"A1\">"
              "<f>'Sheet One'!A1</f></c></row></sheetData></worksheet>")}});
  assert(parsing::preflightOfficeContainer(preflightPath,
                                           generousPreflightLimits())
             .code == parsing::OfficePreflightCode::formulaCycle);

  writeStoredZip(
      preflightPath,
      {{"xl/worksheets/sheet1.xml",
        bytes("<worksheet><sheetData><row r=\"1\">"
              "<c r=\"A1\"><f>\"A1\"</f></c>"
              "<c r=\"B1\"><f>[Book.xlsx]Sheet1!B1</f></c>"
              "</row></sheetData></worksheet>")}});
  assert(parsing::preflightOfficeContainer(preflightPath,
                                           generousPreflightLimits())
             .code == parsing::OfficePreflightCode::success);

  writeStoredZip(
      preflightPath,
      {{"xl/worksheets/sheet1.xml",
        bytes("<worksheet><sheetData><row r=\"10\"><c r=\"LOG10\">"
              "<f>LOG10(A1)</f></c></row></sheetData></worksheet>")}});
  constrained = generousPreflightLimits();
  constrained.maxColumnCount = 16'384;
  assert(parsing::preflightOfficeContainer(preflightPath, constrained).code ==
         parsing::OfficePreflightCode::success);

  std::string excessiveFormulaReferences =
      "<worksheet><sheetData><row r=\"1\"><c r=\"A1\"><f>";
  for (std::size_t index = 0; index < 4'097; ++index)
    excessiveFormulaReferences += "B1+";
  excessiveFormulaReferences +=
      "1</f></c></row></sheetData></worksheet>";
  writeStoredZip(preflightPath,
                 {{"xl/worksheets/sheet1.xml",
                   bytes(excessiveFormulaReferences)}});
  assert(parsing::preflightOfficeContainer(preflightPath,
                                           generousPreflightLimits())
             .code == parsing::OfficePreflightCode::formulaGraphLimit);

  writeStoredZip(
      preflightPath,
      {{"xl/worksheets/sheet1.xml",
        bytes("<worksheet><sheetData>"
              "<row r=\"1\"><c r=\"A1\"><f t=\"shared\" si=\"0\" "
              "ref=\"A1:A2\">B1</f></c></row>"
              "<row r=\"2\"><c r=\"A2\"><f t=\"shared\" si=\"0\"/></c>"
              "<c r=\"B2\"><f>A2</f></c></row>"
              "</sheetData></worksheet>")}});
  assert(parsing::preflightOfficeContainer(preflightPath,
                                           generousPreflightLimits())
             .code == parsing::OfficePreflightCode::formulaCycle);

  writeStoredZip(
      preflightPath,
      {{"xl/worksheets/sheet1.xml",
        bytes("<worksheet><sheetData><row r=\"1\">"
              "<c r=\"A1\"><f t=\"shared\" si=\"1\" "
              "ref=\"A1:B1\">$C$1</f></c>"
              "<c r=\"B1\"><f t=\"shared\" si=\"1\"/></c>"
              "<c r=\"C1\"><f>B1</f></c>"
              "</row></sheetData></worksheet>")}});
  assert(parsing::preflightOfficeContainer(preflightPath,
                                           generousPreflightLimits())
             .code == parsing::OfficePreflightCode::formulaCycle);

  writeStoredZip(
      preflightPath,
      {{"xl/worksheets/sheet1.xml",
        bytes("<worksheet><sheetData><row r=\"1\">"
              "<c r=\"B1\"><f t=\"shared\" si=\"7\"/></c>"
              "<c r=\"A1\"><f t=\"shared\" si=\"7\" "
              "ref=\"A1:B1\">C1</f></c>"
              "<c r=\"D1\"><f>B1</f></c>"
              "</row></sheetData></worksheet>")}});
  assert(parsing::preflightOfficeContainer(preflightPath,
                                           generousPreflightLimits())
             .code == parsing::OfficePreflightCode::formulaCycle);

  writeStoredZip(
      preflightPath,
      {{"xl/worksheets/sheet1.xml",
        bytes("<worksheet><sheetData><row r=\"1\"><c r=\"A1\">"
              "<f t=\"shared\" si=\"3\"/>"
              "</c></row></sheetData></worksheet>")}});
  assert(parsing::preflightOfficeContainer(preflightPath,
                                           generousPreflightLimits())
             .code == parsing::OfficePreflightCode::corruptedContainer);

  writeStoredZip(
      preflightPath,
      {{"xl/worksheets/_rels/sheet1.xml.rels", tableRelationship},
       {"xl/worksheets/sheet1.xml",
        bytes("<worksheet><sheetData><row r=\"2\">"
              "<c r=\"A2\"><f>B2</f></c>"
              "<c r=\"B2\"><f>Table1[Amount]</f></c>"
              "</row></sheetData></worksheet>")},
       {"xl/tables/table1.xml",
        bytes("<table name=\"Table1\" displayName=\"Table1\" "
              "ref=\"A1:B3\" headerRowCount=\"1\" totalsRowCount=\"0\">"
              "<tableColumns count=\"2\">"
              "<tableColumn id=\"1\" name=\"Amount\"/>"
              "<tableColumn id=\"2\" name=\"Calculated\"/>"
              "</tableColumns></table>")}});
  preflight = parsing::preflightOfficeContainer(preflightPath,
                                                generousPreflightLimits());
  assert(preflight.code == parsing::OfficePreflightCode::formulaCycle);
  assert(preflight.formulaCount == 2);

  writeStoredZip(
      preflightPath,
      {{"xl/worksheets/_rels/sheet1.xml.rels", tableRelationship},
       {"xl/worksheets/sheet1.xml",
        bytes("<worksheet><sheetData><row r=\"2\">"
              "<c r=\"A2\"><f>B2</f></c>"
              "</row></sheetData></worksheet>")},
       {"xl/tables/table1.xml",
        bytes("<table name=\"Table1\" displayName=\"Table1\" "
              "ref=\"A1:B3\" headerRowCount=\"1\" totalsRowCount=\"0\">"
              "<tableColumns count=\"2\">"
              "<tableColumn id=\"1\" name=\"Amount\"/>"
              "<tableColumn id=\"2\" name=\"Calculated\">"
              "<calculatedColumnFormula>=[@Amount]</calculatedColumnFormula>"
              "</tableColumn></tableColumns></table>")}});
  preflight = parsing::preflightOfficeContainer(preflightPath,
                                                generousPreflightLimits());
  assert(preflight.code == parsing::OfficePreflightCode::formulaCycle);
  assert(preflight.formulaCount == 3);
  constrained = generousPreflightLimits();
  constrained.maxFormulaCount = 2;
  assert(parsing::preflightOfficeContainer(preflightPath, constrained).code ==
         parsing::OfficePreflightCode::formulaLimit);

  writeStoredZip(
      preflightPath,
      {{"xl/worksheets/sheet1.xml",
        bytes("<worksheet><sheetData><row r=\"2\">"
              "<c r=\"A2\"><f>Table1[Amount]</f></c>"
              "</row></sheetData></worksheet>")},
       {"xl/tables/table1.xml",
        bytes("<table name=\"Table1\" displayName=\"Table1\" "
              "ref=\"A1:A3\"><tableColumns count=\"1\">"
              "<tableColumn id=\"1\" name=\"Amount\"/>"
              "</tableColumns></table>")}});
  assert(parsing::preflightOfficeContainer(preflightPath,
                                           generousPreflightLimits())
             .code == parsing::OfficePreflightCode::corruptedContainer);

  writeStoredZip(
      preflightPath,
      {{"xl/workbook.xml",
        bytes("<workbook><definedNames>"
              "<definedName name=\"Alpha\">Beta</definedName>"
              "<definedName name=\"Beta\">Alpha</definedName>"
              "</definedNames></workbook>")}});
  preflight = parsing::preflightOfficeContainer(preflightPath,
                                                generousPreflightLimits());
  assert(preflight.code == parsing::OfficePreflightCode::formulaCycle);
  assert(preflight.formulaCount == 2);
  constrained = generousPreflightLimits();
  constrained.maxFormulaCount = 1;
  assert(parsing::preflightOfficeContainer(preflightPath, constrained).code ==
         parsing::OfficePreflightCode::formulaLimit);

  writeStoredZip(
      preflightPath,
      {{"xl/workbook.xml",
        bytes("<workbook><definedNames>"
              "<definedName name=\"Alpha\">Beta</definedName>"
              "<definedName name=\"Beta\">Gamma</definedName>"
              "<definedName name=\"Gamma\">1</definedName>"
              "</definedNames></workbook>")}});
  constrained = generousPreflightLimits();
  constrained.maxFormulaDepth = 2;
  assert(parsing::preflightOfficeContainer(preflightPath, constrained).code ==
         parsing::OfficePreflightCode::formulaDepthLimit);

  writeStoredZip(
      preflightPath,
      {{"xl/workbook.xml",
        bytes("<workbook><definedNames>"
              "<definedName name=\"Duplicate\">1</definedName>"
              "<definedName name=\"duplicate\">2</definedName>"
              "</definedNames></workbook>")}});
  assert(parsing::preflightOfficeContainer(preflightPath,
                                           generousPreflightLimits())
             .code == parsing::OfficePreflightCode::corruptedContainer);

  writeStoredZip(
      preflightPath,
      {{"xl/workbook.xml",
        bytes("<workbook><sheets><sheet name=\"Sheet1\" r:id=\"rId1\"/>"
              "</sheets><definedNames><definedName name=\"LoopName\">"
              "Sheet1!$A$1</definedName></definedNames></workbook>")},
       {"xl/_rels/workbook.xml.rels", oneSheetRelationships},
       {"xl/worksheets/sheet1.xml",
        bytes("<worksheet><sheetData><row r=\"1\"><c r=\"A1\">"
              "<f>LoopName</f></c></row></sheetData></worksheet>")}});
  preflight = parsing::preflightOfficeContainer(preflightPath,
                                                generousPreflightLimits());
  assert(preflight.code == parsing::OfficePreflightCode::formulaCycle);
  assert(preflight.formulaCount == 2);

  writeStoredZip(
      preflightPath,
      {{"xl/workbook.xml",
        bytes("<workbook><sheets>"
              "<sheet name=\"Sheet1\" r:id=\"rId1\"/>"
              "<sheet name=\"Sheet2\" r:id=\"rId2\"/>"
              "</sheets><definedNames>"
              "<definedName name=\"Scoped\">1</definedName>"
              "<definedName name=\"Scoped\" localSheetId=\"1\">"
              "Sheet2!$A$1</definedName>"
              "</definedNames></workbook>")},
       {"xl/_rels/workbook.xml.rels", twoSheetRelationships},
       {"xl/worksheets/sheet1.xml",
        bytes("<worksheet><sheetData><row r=\"1\"><c r=\"A1\">"
              "<f>Scoped</f></c></row></sheetData></worksheet>")},
       {"xl/worksheets/sheet2.xml",
        bytes("<worksheet><sheetData><row r=\"1\"><c r=\"A1\">"
              "<f>Scoped</f></c></row></sheetData></worksheet>")}});
  preflight = parsing::preflightOfficeContainer(preflightPath,
                                                generousPreflightLimits());
  assert(preflight.code == parsing::OfficePreflightCode::formulaCycle);
  assert(preflight.formulaCount == 4);

  writeStoredZip(
      preflightPath,
      {{"xl/workbook.xml",
        bytes("<workbook><sheets><sheet name=\"Sheet1\" r:id=\"rId1\"/>"
              "</sheets><definedNames><definedName name=\"InvalidScope\" "
              "localSheetId=\"1\">1</definedName></definedNames></workbook>")},
       {"xl/_rels/workbook.xml.rels", oneSheetRelationships}});
  assert(parsing::preflightOfficeContainer(preflightPath,
                                           generousPreflightLimits())
             .code == parsing::OfficePreflightCode::corruptedContainer);

  writeStoredZip(
      preflightPath,
      {{"xl/workbook.xml",
        bytes("<workbook><sheets>"
              "<sheet name=\"Sheet1\" r:id=\"rId1\"/>"
              "<sheet name=\"Sheet2\" r:id=\"rId2\"/>"
              "</sheets><definedNames>"
              "<definedName name=\"LocalOnly\" localSheetId=\"0\">1"
              "</definedName>"
              "<definedName name=\"localonly\" localSheetId=\"1\">2"
              "</definedName>"
              "</definedNames></workbook>")},
       {"xl/_rels/workbook.xml.rels", twoSheetRelationships}});
  preflight = parsing::preflightOfficeContainer(preflightPath,
                                                generousPreflightLimits());
  assert(preflight.code == parsing::OfficePreflightCode::success);
  assert(preflight.formulaCount == 2);

  writeStoredZip(
      preflightPath,
      {{"xl/workbook.xml",
        bytes("<workbook><sheets><sheet name=\"Sheet1\" r:id=\"rId1\"/>"
              "</sheets><definedNames><definedName name=\"AmountRange\">"
              "Table1[Amount]</definedName></definedNames></workbook>")},
       {"xl/_rels/workbook.xml.rels", oneSheetRelationships},
       {"xl/worksheets/_rels/sheet1.xml.rels", tableRelationship},
       {"xl/worksheets/sheet1.xml",
        bytes("<worksheet><sheetData><row r=\"2\"><c r=\"A2\">"
              "<f>AmountRange</f></c></row></sheetData></worksheet>")},
       {"xl/tables/table1.xml",
        bytes("<table name=\"Table1\" displayName=\"Table1\" "
              "ref=\"A1:A3\"><tableColumns count=\"1\">"
              "<tableColumn id=\"1\" name=\"Amount\"/>"
              "</tableColumns></table>")}});
  assert(parsing::preflightOfficeContainer(preflightPath,
                                           generousPreflightLimits())
             .code == parsing::OfficePreflightCode::formulaCycle);

  writeStoredZip(
      preflightPath,
      {{"xl/worksheets/sheet1.xml",
        bytes("<worksheet><sheetData>"
              "<row r=\"1\"><c r=\"A1\"><f t=\"shared\" si=\"4\" "
              "ref=\"A1:A2\">B1</f></c></row>"
              "<row r=\"3\"><c r=\"A3\"><f t=\"shared\" si=\"4\"/>"
              "</c></row></sheetData></worksheet>")}});
  assert(parsing::preflightOfficeContainer(preflightPath,
                                           generousPreflightLimits())
             .code == parsing::OfficePreflightCode::corruptedContainer);

  writeStoredZip(
      preflightPath,
      {{"xl/worksheets/sheet1.xml",
        bytes("<worksheet><sheetData>"
              "<row r=\"1\"><c r=\"A1\"><f t=\"array\" "
              "ref=\"A1:A2\">B1</f></c><c r=\"B1\"><f>A2</f></c></row>"
              "</sheetData></worksheet>")}});
  preflight = parsing::preflightOfficeContainer(preflightPath,
                                                generousPreflightLimits());
  assert(preflight.code == parsing::OfficePreflightCode::formulaCycle);
  assert(preflight.formulaCount == 3);

  writeStoredZip(
      preflightPath,
      {{"xl/worksheets/sheet1.xml",
        bytes("<worksheet><sheetData><row r=\"1\"><c r=\"A1\">"
              "<f t=\"array\" ref=\"A1:A2\">1</f>"
              "</c></row></sheetData></worksheet>")}});
  constrained = generousPreflightLimits();
  constrained.maxFormulaCount = 1;
  assert(parsing::preflightOfficeContainer(preflightPath, constrained).code ==
         parsing::OfficePreflightCode::formulaLimit);

  writeStoredZip(
      preflightPath,
      {{"xl/worksheets/sheet1.xml",
        bytes("<worksheet><sheetData><row r=\"1\"><c r=\"A1\">"
              "<f t=\"dataTable\" ref=\"A1:A2\"/>"
              "</c></row></sheetData></worksheet>")}});
  preflight = parsing::preflightOfficeContainer(preflightPath,
                                                generousPreflightLimits());
  assert(preflight.code == parsing::OfficePreflightCode::success);
  assert(preflight.formulaCount == 2);

  writeStoredZip(
      preflightPath,
      {{"xl/worksheets/sheet1.xml",
        bytes("<worksheet><sheetData><row r=\"1\"><c r=\"A1\">"
              "<f t=\"futureFormula\">1</f>"
              "</c></row></sheetData></worksheet>")}});
  assert(parsing::preflightOfficeContainer(preflightPath,
                                           generousPreflightLimits())
             .code == parsing::OfficePreflightCode::corruptedContainer);

  writeStoredZip(
      preflightPath,
      {{"xl/_rels/workbook.xml.rels",
        bytes("<Relationships><Relationship Id=\"rId1\" "
              "Type=\"http://schemas.openxmlformats.org/officeDocument/"
              "2006/relationships/worksheet\" "
              "Target=\"worksheets/sheet1.xml\"/></Relationships>")},
       {"xl/sharedStrings.xml",
        bytes("<sst><si><t>one</t></si><si><t>two</t></si></sst>")},
       {"xl/styles.xml",
        bytes("<styleSheet><cellXfs><xf/><xf/></cellXfs></styleSheet>")},
       {"xl/worksheets/sheet1.xml",
        bytes("<worksheet><sheetData><row r=\"2\"><c r=\"B2\"><f>SUM((1))</f>"
              "</c><c r=\"C2\"/></row></sheetData></worksheet>")},
       {"xl/media/image1.png", pngHeader(640, 480)},
       {"xl/embeddings/object1.bin", bytes("inert")}});

  constrained = generousPreflightLimits();
  constrained.maxColumnCount = 2;
  assert(parsing::preflightOfficeContainer(preflightPath, constrained).code ==
         parsing::OfficePreflightCode::worksheetDimensionLimit);
  constrained = generousPreflightLimits();
  constrained.maxPopulatedCellCount = 1;
  assert(parsing::preflightOfficeContainer(preflightPath, constrained).code ==
         parsing::OfficePreflightCode::populatedCellLimit);
  constrained = generousPreflightLimits();
  constrained.maxEmbeddedObjectCount = 0;
  assert(parsing::preflightOfficeContainer(preflightPath, constrained).code ==
         parsing::OfficePreflightCode::embeddedObjectLimit);
  constrained = generousPreflightLimits();
  constrained.maxDecodedImagePixels = 100;
  assert(parsing::preflightOfficeContainer(preflightPath, constrained).code ==
         parsing::OfficePreflightCode::imagePixelLimit);

  writeStoredZip(
      preflightPath,
      {{"word/media/extended.webp", webpHeader("VP8X", 640, 480)},
       {"word/media/lossy.webp", webpHeader("VP8 ", 320, 200)},
       {"word/media/lossless.webp", webpHeader("VP8L", 321, 123)},
       {"word/media/image.tiff", tiffHeader(800, 600)},
       {"word/media/image.dib", dibHeader(100, 50)},
       {"word/media/image.ico", icoHeader(32, 16)}});
  assert(parsing::preflightOfficeContainer(preflightPath,
                                           generousPreflightLimits())
             .code == parsing::OfficePreflightCode::success);

  writeStoredZip(preflightPath,
                 {{"word/media/image.tif", tiffHeader(2'000, 2'000)}});
  assert(parsing::preflightOfficeContainer(preflightPath,
                                           generousPreflightLimits())
             .code == parsing::OfficePreflightCode::imagePixelLimit);

  writeStoredZip(preflightPath,
                 {{"word/media/disguised.bin", pngHeader(2'000, 2'000)}});
  assert(parsing::preflightOfficeContainer(preflightPath,
                                           generousPreflightLimits())
             .code == parsing::OfficePreflightCode::imagePixelLimit);

  writeStoredZip(preflightPath,
                 {{"word/media/image.png", bytes("not-a-png")}});
  assert(parsing::preflightOfficeContainer(preflightPath,
                                           generousPreflightLimits())
             .code == parsing::OfficePreflightCode::corruptedContainer);
  writeStoredZip(preflightPath,
                 {{"word/payload.bin", bytes(std::string(64, 'a'))}});
  constrained = generousPreflightLimits();
  constrained.maxDecompressedSizeBytes = 32;
  assert(parsing::preflightOfficeContainer(preflightPath, constrained).code ==
         parsing::OfficePreflightCode::decompressedSizeLimit);

  writeStoredZip(
      preflightPath,
      {{"word/_rels/document.xml.rels",
        bytes("<Relationships><Relationship Id=\"rId1\" "
              "Type=\"http://schemas.openxmlformats.org/officeDocument/"
              "2006/relationships/header\" "
              "Target=\"Header1.xml\"/></Relationships>")},
       {"word/_rels/header1.xml.rels",
        bytes("<Relationships><Relationship Id=\"rId1\" "
              "Type=\"http://schemas.openxmlformats.org/officeDocument/"
              "2006/relationships/officeDocument\" "
              "Target=\"document.xml\"/></Relationships>")}});
  assert(parsing::preflightOfficeContainer(preflightPath,
                                           generousPreflightLimits())
             .code == parsing::OfficePreflightCode::relationshipCycle);

  writeStoredZip(
      preflightPath,
      {{"ppt/slideMasters/_rels/slideMaster1.xml.rels",
        bytes("<Relationships><Relationship Id=\"rId1\" "
              "Type=\"http://schemas.openxmlformats.org/officeDocument/"
              "2006/relationships/slideLayout\" "
              "Target=\"../slideLayouts/slideLayout1.xml\"/>"
              "</Relationships>")},
       {"ppt/slideLayouts/_rels/slideLayout1.xml.rels",
        bytes("<Relationships><Relationship Id=\"rId1\" "
              "Type=\"http://schemas.openxmlformats.org/officeDocument/"
              "2006/relationships/slideMaster\" "
              "Target=\"../slideMasters/slideMaster1.xml\"/>"
              "</Relationships>")},
       {"ppt/slides/_rels/slide1.xml.rels",
        bytes("<Relationships><Relationship Id=\"rId1\" "
              "Type=\"http://schemas.openxmlformats.org/officeDocument/"
              "2006/relationships/notesSlide\" "
              "Target=\"../notesSlides/notesSlide1.xml\"/>"
              "</Relationships>")},
       {"ppt/notesSlides/_rels/notesSlide1.xml.rels",
        bytes("<Relationships><Relationship Id=\"rId1\" "
              "Type=\"http://schemas.openxmlformats.org/officeDocument/"
              "2006/relationships/slide\" "
              "Target=\"../slides/slide1.xml\"/>"
              "</Relationships>")}});
  preflight = parsing::preflightOfficeContainer(
      preflightPath, generousPreflightLimits());
  assert(preflight.code == parsing::OfficePreflightCode::success);
  assert(preflight.relationshipCount == 4);
  const auto fixtureDirectory =
      std::filesystem::path(__FILE__).parent_path().parent_path() /
      "fixtures/office";
  for (const auto fixture : {
           "document.docx",
           "document.odt",
           "spreadsheet.xlsx",
           "spreadsheet-hidden.xlsx",
           "spreadsheet.ods",
           "presentation.pptx",
           "presentation-hidden.pptx",
           "presentation.ppsx",
           "presentation.odp",
       }) {
    const auto fixturePath = fixtureDirectory / fixture;
    assert(std::filesystem::is_regular_file(fixturePath));
    const auto fixturePreflight = parsing::preflightOfficeContainer(
        fixturePath, productionFixturePreflightLimits());
    assert(fixturePreflight.code == parsing::OfficePreflightCode::success);
    assertMemoryPreflightParity(fixturePath, productionFixturePreflightLimits());
  }

  writeStoredZip(
      preflightPath,
      {{"_rels/.rels",
        bytes("<Relationships><Relationship Id=\"rId1\" "
              "Type=\"http://schemas.openxmlformats.org/officeDocument/"
              "2006/relationships/officeDocument\" "
              "Target=\"%2e%2e/%2e%2e/evil.xml\"/></Relationships>")}});
  assert(parsing::preflightOfficeContainer(preflightPath,
                                           generousPreflightLimits())
             .code == parsing::OfficePreflightCode::corruptedContainer);

  writeStoredZip(
      preflightPath,
      {{"word/_rels/document.xml.rels",
        bytes("<Relationships><Relationship Id=\"rId1\" "
              "Type=\"http://schemas.openxmlformats.org/officeDocument/"
              "2006/relationships/hyperlink\" "
              "Target=\"https://example.invalid/document.xml\" "
              "TargetMode=\"External\"/></Relationships>")}});
  assert(parsing::preflightOfficeContainer(preflightPath,
                                           generousPreflightLimits())
             .code == parsing::OfficePreflightCode::success);

  writeStoredZip(preflightPath,
                 {{"word/document.xml", bytes("<a><b><c/></b></a>")}});
  constrained = generousPreflightLimits();
  constrained.maxXmlDepth = 1;
  assert(parsing::preflightOfficeContainer(preflightPath, constrained).code ==
         parsing::OfficePreflightCode::xmlDepthLimit);
  writeStoredZip(
      preflightPath,
      {{"word/document.xml",
        bytes("<!DOCTYPE a [<!ENTITY x SYSTEM 'file:///etc/passwd'>]><a>&x;</a>")}});
  assert(parsing::preflightOfficeContainer(preflightPath,
                                           generousPreflightLimits())
             .code == parsing::OfficePreflightCode::externalEntity);

  // A one-byte structured mutation of the presentation fixture changed the
  // declared encoding from utf-8 to vtf-8. Collabora aborts while importing
  // that otherwise well-formed ZIP, so production preflight must reject the
  // unsupported declaration before the document reaches the engine.
  writeStoredZip(
      preflightPath,
      {{"docProps/app.xml",
        bytes("<?xml version=\"1.0\" encoding=\"UTF-8\"?><Properties/>"),
        true}});
  assert(parsing::preflightOfficeContainer(preflightPath,
                                           generousPreflightLimits())
             .code == parsing::OfficePreflightCode::success);
  writeStoredZip(
      preflightPath,
      {{"docProps/app.xml",
        bytes("<?xml version=\"1.0\" encoding=\"vtf-8\"?><Properties/>"),
        true}});
  assert(parsing::preflightOfficeContainer(preflightPath,
                                           generousPreflightLimits())
             .code == parsing::OfficePreflightCode::corruptedContainer);

  writeStoredZip(preflightPath,
                 {{"word/document.xml", bytes("<document><body></document>")}});
  assert(parsing::preflightOfficeContainer(preflightPath,
                                           generousPreflightLimits())
             .code == parsing::OfficePreflightCode::corruptedContainer);

  writeStoredZip(preflightPath,
                 {{"Object 1/content.xml", bytes("<office><body/></office>")}});
  constrained = generousPreflightLimits();
  constrained.maxEmbeddedObjectCount = 0;
  assert(parsing::preflightOfficeContainer(preflightPath, constrained).code ==
         parsing::OfficePreflightCode::embeddedObjectLimit);

  writeStoredZip(
      preflightPath,
      {{"content.xml",
        bytes("<document><table table:name=\"Sheet1\">"
              "<table-row table:number-rows-repeated=\"2\">"
              "<table-cell table:number-columns-repeated=\"3\" "
              "office:value-type=\"float\" table:formula=\"of:=SUM((1))\"/>"
              "<table-cell table:number-columns-repeated=\"50\"/>"
              "</table-row></table></document>")}});
  preflight = parsing::preflightOfficeContainer(preflightPath,
                                                generousPreflightLimits());
  assert(preflight.code == parsing::OfficePreflightCode::success);
  assert(preflight.populatedCellCount == 6);
  assert(preflight.formulaCount == 6);
  constrained = generousPreflightLimits();
  constrained.maxPopulatedCellCount = 5;
  assert(parsing::preflightOfficeContainer(preflightPath, constrained).code ==
         parsing::OfficePreflightCode::populatedCellLimit);

  writeStoredZip(
      preflightPath,
      {{"content.xml",
        bytes("<document><table table:name=\"Sheet1\"><table-row>"
              "<table-cell table:formula=\"of:=[.B1]\"/>"
              "<table-cell table:formula=\"of:=[.A1]\"/>"
              "</table-row></table></document>")}});
  assert(parsing::preflightOfficeContainer(preflightPath,
                                           generousPreflightLimits())
             .code == parsing::OfficePreflightCode::formulaCycle);

  writeStoredZip(
      preflightPath,
      {{"content.xml",
        bytes("<document>"
              "<table table:name=\"Sheet1\"><table-row>"
              "<table-cell table:formula=\"of:=[Sheet2.A1]\"/>"
              "</table-row></table>"
              "<table table:name=\"Sheet2\"><table-row>"
              "<table-cell table:formula=\"of:=[Sheet1.A1]\"/>"
              "</table-row></table>"
              "</document>")}});
  assert(parsing::preflightOfficeContainer(preflightPath,
                                           generousPreflightLimits())
             .code == parsing::OfficePreflightCode::formulaCycle);

  writeStoredZip(
      preflightPath,
      {{"content.xml",
        bytes("<document><table table:name=\"Sheet1\"><table-row>"
              "<table-cell table:number-columns-repeated=\"2\" "
              "table:formula=\"of:=[.C1]\"/>"
              "<table-cell table:formula=\"of:=1\"/>"
              "<table-cell table:formula=\"of:=[.B1]\"/>"
              "</table-row></table></document>")}});
  assert(parsing::preflightOfficeContainer(preflightPath,
                                           generousPreflightLimits())
             .code == parsing::OfficePreflightCode::formulaCycle);

  writeStoredZip(
      preflightPath,
      {{"content.xml",
        bytes("<document><table table:name=\"Sheet1\"><table-row>"
              "<table-cell table:number-columns-repeated=\"2\" "
              "table:formula=\"of:=[.$C$1]\"/>"
              "<table-cell table:formula=\"of:=[.B1]\"/>"
              "</table-row></table></document>")}});
  assert(parsing::preflightOfficeContainer(preflightPath,
                                           generousPreflightLimits())
             .code == parsing::OfficePreflightCode::formulaCycle);

  writeStoredZip(
      preflightPath,
      {{"content.xml",
        bytes("<document><table table:name=\"Sheet1\"><table-row>"
              "<table-cell table:number-matrix-columns-spanned=\"2\" "
              "table:number-matrix-rows-spanned=\"1\" "
              "table:formula=\"of:=[.C1]\"/>"
              "<covered-table-cell/>"
              "<table-cell table:formula=\"of:=[.B1]\"/>"
              "</table-row></table></document>")}});
  preflight = parsing::preflightOfficeContainer(preflightPath,
                                                generousPreflightLimits());
  assert(preflight.code == parsing::OfficePreflightCode::formulaCycle);
  assert(preflight.formulaCount == 3);

  writeStoredZip(
      preflightPath,
      {{"content.xml",
        bytes("<document><table table:name=\"Sheet1\"><table-row>"
              "<table-cell table:number-matrix-columns-spanned=\"2\" "
              "table:number-matrix-rows-spanned=\"2\" "
              "table:formula=\"of:=1\"/>"
              "</table-row></table></document>")}});
  constrained = generousPreflightLimits();
  constrained.maxFormulaCount = 3;
  assert(parsing::preflightOfficeContainer(preflightPath, constrained).code ==
         parsing::OfficePreflightCode::formulaLimit);

  writeStoredZip(preflightPath,
                 {{"word/document.xml", bytes("<document><body/></document>"),
                   true}});
  assert(parsing::preflightOfficeContainer(preflightPath,
                                           generousPreflightLimits())
             .code == parsing::OfficePreflightCode::success);

  writeStoredZip(preflightPath,
                 {{"word/document.xml", bytes("<document/>")}});
  corruptByte(preflightPath, 30U + std::string_view("word/document.xml").size());
  assert(parsing::preflightOfficeContainer(preflightPath,
                                           generousPreflightLimits())
             .code == parsing::OfficePreflightCode::corruptedContainer);

  writeStoredZip(preflightPath,
                 {{"word/document.xml", bytes("<document/>")}});
  corruptByte(preflightPath, 14U);
  assert(parsing::preflightOfficeContainer(preflightPath,
                                           generousPreflightLimits())
             .code == parsing::OfficePreflightCode::corruptedContainer);

  writeStoredZip(preflightPath,
                 {{"../word/document.xml", bytes("<document/>")}});
  assert(parsing::preflightOfficeContainer(preflightPath,
                                           generousPreflightLimits())
             .code == parsing::OfficePreflightCode::corruptedContainer);

  {
    std::ofstream nonZip(preflightPath, std::ios::binary | std::ios::trunc);
    nonZip << "legacy-binary-document";
  }
  assert(parsing::preflightOfficeContainer(preflightPath,
                                           generousPreflightLimits())
             .code == parsing::OfficePreflightCode::notZipContainer);
  std::error_code removalError;
  std::filesystem::remove(preflightPath, removalError);

  assert(parsing::normalizeCellReference("$xfd$1048576", false) ==
         "XFD1048576");
  assert(parsing::normalizeCellReference("a1:$B$2", true) == "A1:B2");
  assert(!parsing::normalizeCellReference("XFE1", false));
  assert(!parsing::normalizeCellReference("A1048577", false));
  assert(!parsing::normalizeCellReference("A1:B2", false));

  const auto cursor = parsing::parseCellCursor("30,60,900,450,3,4");
  assert(cursor && std::get<1>(*cursor) == 3 && std::get<2>(*cursor) == 4);
  assert(!parsing::parseCellCursor("EMPTY"));
  assert(!parsing::parseCellCursor("30,60,0,450,3,4"));
  assert(parsing::jsonString("\"\\\n\x01") == "\"\\\"\\\\\\n\\u0001\"");
  std::string transferable = "selected value\r\n";
  parsing::removeTransferableLineEnding(transferable);
  assert(transferable == "selected value");

  assert(!isCompiledWithLibreOfficeKit());
  Error error;
  auto engine = Engine::create(EngineConfig{}, error);
  assert(engine == nullptr);
  assert(error.code == ErrorCode::engineUnavailable);

  NFVLOError cError{};
  const NFVLOEngineConfig cConfig{
      .install_path = "/not/used",
      .user_profile_url = "file:///not/used",
      .max_tile_bytes = 1024,
      .existing_office = nullptr,
      .owns_existing_office = 0,
      .temporary_directory_path = nullptr,
      .max_source_bytes = 250U * 1024U * 1024U,
      .max_decryption_time_milliseconds = 120'000U,
  };
  assert(nfv_lok_is_compiled() == 0);
  auto *cEngine = nfv_lok_engine_create(&cConfig, &cError);
  assert(cEngine == nullptr);
  assert(cError.code == NFV_LOK_ERROR_ENGINE_UNAVAILABLE);

  NFVLODocumentInfo cInfo{};
  assert(nfv_lok_document_get_info(nullptr, &cInfo, &cError) == 0);
  assert(cError.code == NFV_LOK_ERROR_INVALID_CONFIGURATION);
  NFVLOPartInfo partInfo{};
  assert(nfv_lok_document_get_part_info(nullptr, 0, &partInfo, &cError) == 0);
  assert(cError.code == NFV_LOK_ERROR_INVALID_CONFIGURATION);
  auto *searchResult = nfv_lok_document_search(nullptr, "query", 0, &cError);
  assert(searchResult == nullptr);
  assert(cError.code == NFV_LOK_ERROR_INVALID_CONFIGURATION);
  assert(nfv_lok_document_clear_search(nullptr, &cError) == 0);
  assert(cError.code == NFV_LOK_ERROR_INVALID_CONFIGURATION);
  assert(nfv_lok_document_clear_selection(nullptr, &cError) == 0);
  assert(cError.code == NFV_LOK_ERROR_INVALID_CONFIGURATION);
  assert(nfv_lok_document_set_part_mode(
      nullptr, NFV_LOK_PART_MODE_NOTES, &cError) == 0);
  assert(cError.code == NFV_LOK_ERROR_INVALID_CONFIGURATION);
  assert(nfv_lok_document_set_part_mode(
      nullptr, static_cast<NFVLOPartMode>(99), &cError) == 0);
  assert(cError.code == NFV_LOK_ERROR_INVALID_CONFIGURATION);
  char hyperlink[NFV_LOK_HYPERLINK_CAPACITY]{};
  assert(nfv_lok_document_activate_link_at(
      nullptr, 0, 0, hyperlink, sizeof(hyperlink), &cError) == 0);
  assert(cError.code == NFV_LOK_ERROR_INVALID_CONFIGURATION);
  auto *textSelection = nfv_lok_document_select_text_at(
      nullptr, 0, 0, &cError);
  assert(textSelection == nullptr);
  assert(cError.code == NFV_LOK_ERROR_INVALID_CONFIGURATION);
  char partName[NFV_LOK_PART_NAME_CAPACITY]{};
  assert(nfv_lok_document_get_part_name(nullptr, 0, partName, sizeof(partName),
                                        &cError) == 0);
  assert(cError.code == NFV_LOK_ERROR_INVALID_CONFIGURATION);
  NFVLOPageRectangle pageRectangle{};
  assert(nfv_lok_document_get_page_rectangle(nullptr, 0, &pageRectangle,
                                             &cError) == 0);
  assert(cError.code == NFV_LOK_ERROR_INVALID_CONFIGURATION);

#if defined(NFV_TEST_C_ABI_FAULT_INJECTION)
  // Inject bad_alloc in the common invalid-argument builder. Every error-
  // bearing C export must return a fixed failure without an escaping throw.
  nfv_lok_test_inject_invalid_argument_exception(1);
  NFVLOError boundaryError{};
  assert(nfv_lok_engine_create(nullptr, &boundaryError) == nullptr);
  assert(boundaryError.code == NFV_LOK_ERROR_ENGINE_UNAVAILABLE);
  assert(nfv_lok_engine_create(nullptr, nullptr) == nullptr);
  assert(nfv_lok_engine_open(nullptr, nullptr, nullptr, 0, 0, nullptr,
                             &boundaryError) == nullptr);
  assert(boundaryError.code == NFV_LOK_ERROR_LOAD_FAILED);
  const auto assertRenderFailure = [&]() {
    assert(boundaryError.code == NFV_LOK_ERROR_RENDER_FAILED);
    assert(boundaryError.message[0] != '\0');
  };
  assert(nfv_lok_document_get_info(nullptr, &cInfo, &boundaryError) == 0);
  assertRenderFailure();
  assert(nfv_lok_document_get_page_rectangle(nullptr, 0, &pageRectangle,
                                             &boundaryError) == 0);
  assertRenderFailure();
  assert(nfv_lok_document_get_part_name(nullptr, 0, partName, sizeof(partName),
                                        &boundaryError) == 0);
  assertRenderFailure();
  assert(nfv_lok_document_get_part_info(nullptr, 0, &partInfo,
                                        &boundaryError) == 0);
  assertRenderFailure();
  assert(nfv_lok_document_set_part(nullptr, 0, &boundaryError) == 0);
  assertRenderFailure();
  assert(nfv_lok_document_set_part_mode(nullptr, NFV_LOK_PART_MODE_SLIDES,
                                       &boundaryError) == 0);
  assertRenderFailure();
  assert(nfv_lok_document_search(nullptr, "query", 0, &boundaryError) == nullptr);
  assertRenderFailure();
  assert(nfv_lok_document_clear_search(nullptr, &boundaryError) == 0);
  assertRenderFailure();
  assert(nfv_lok_document_select_cell_reference(nullptr, "A1", 0,
                                                &boundaryError) == nullptr);
  assertRenderFailure();
  assert(nfv_lok_document_select_cell_at(nullptr, 0, 0,
                                         &boundaryError) == nullptr);
  assertRenderFailure();
  assert(nfv_lok_document_select_text_at(nullptr, 0, 0,
                                         &boundaryError) == nullptr);
  assertRenderFailure();
  assert(nfv_lok_document_activate_link_at(nullptr, 0, 0, hyperlink,
                                           sizeof(hyperlink), &boundaryError) == 0);
  assertRenderFailure();
  assert(nfv_lok_document_clear_selection(nullptr, &boundaryError) == 0);
  assertRenderFailure();
  assert(nfv_lok_document_render_tile(nullptr, nullptr,
                                      &boundaryError) == nullptr);
  assertRenderFailure();
  nfv_lok_test_inject_invalid_argument_exception(0);
#endif

  // The engine-free artifact must fail closed and remain safe to install.
  EngineConfig config{
      .installPath = "/not/used",
      .userProfileUrl = "file:///not/used",
      .maxTileBytes = 1024,
      .existingOffice = nullptr,
      .ownsExistingOffice = false,
      .temporaryDirectoryPath = {},
      .maxSourceBytes = 250U * 1024U * 1024U,
      .maxDecryptionTimeMilliseconds = 120'000U,
  };
  engine = Engine::create(std::move(config), error);
  assert(engine == nullptr);
  assert(error.code == ErrorCode::engineUnavailable);

  OpenRequest request{
      .fileUrl = "file:///tmp/private.docx",
      .password = std::vector<char>{'s', 'e', 'c', 'r', 'e', 't'},
  };
  (void)request;
  return 0;
}
