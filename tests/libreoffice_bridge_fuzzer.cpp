#if __has_include("../cpp/libreoffice/NitroLibreOfficeKitBridge.hpp")
#include "../cpp/libreoffice/NitroLibreOfficeKitBridge.hpp"
#include "../cpp/libreoffice/NitroLibreOfficeKitParsing.hpp"
#else
#include "NitroLibreOfficeKitBridge.hpp"
#include "NitroLibreOfficeKitParsing.hpp"
#endif

#include <array>
#include <cassert>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <limits>
#include <string>
#include <string_view>
#include <tuple>
#include <vector>

#include <unistd.h>
#include <zlib.h>

namespace bridge = margelo::nitro::fileviewer::libreoffice;
namespace parsing = margelo::nitro::fileviewer::libreoffice::detail;

namespace {

std::int32_t integerAt(const std::uint8_t *data, std::size_t size,
                       std::size_t offset) {
  std::uint32_t value = 0;
  for (std::size_t index = 0; index < 4; ++index) {
    if (offset + index < size)
      value |= std::uint32_t{data[offset + index]} << (index * 8U);
  }
  std::int32_t result = 0;
  std::memcpy(&result, &value, sizeof(result));
  return result;
}

void assertJsonStringIsEscaped(const std::string &value) {
  assert(value.size() >= 2);
  assert(value.front() == '"' && value.back() == '"');
  bool escaped = false;
  for (std::size_t index = 1; index + 1 < value.size(); ++index) {
    const unsigned char byte = static_cast<unsigned char>(value[index]);
    if (escaped) {
      escaped = false;
      continue;
    }
    if (byte == '\\') {
      escaped = true;
      continue;
    }
    assert(byte >= 0x20 && byte != '"');
  }
  assert(!escaped);
}

void append16(std::vector<std::uint8_t> &bytes, std::uint16_t value) {
  bytes.push_back(static_cast<std::uint8_t>(value));
  bytes.push_back(static_cast<std::uint8_t>(value >> 8U));
}

void append32(std::vector<std::uint8_t> &bytes, std::uint32_t value) {
  append16(bytes, static_cast<std::uint16_t>(value));
  append16(bytes, static_cast<std::uint16_t>(value >> 16U));
}

std::vector<std::uint8_t> storedZip(std::string_view name,
                                    std::string_view contents) {
  const auto checksum = static_cast<std::uint32_t>(crc32(
      0L, reinterpret_cast<const Bytef *>(contents.data()),
      static_cast<uInt>(contents.size())));
  std::vector<std::uint8_t> archive;
  append32(archive, 0x04034b50U);
  append16(archive, 20);
  append16(archive, 0);
  append16(archive, 0);
  append16(archive, 0);
  append16(archive, 0);
  append32(archive, checksum);
  append32(archive, static_cast<std::uint32_t>(contents.size()));
  append32(archive, static_cast<std::uint32_t>(contents.size()));
  append16(archive, static_cast<std::uint16_t>(name.size()));
  append16(archive, 0);
  archive.insert(archive.end(), name.begin(), name.end());
  archive.insert(archive.end(), contents.begin(), contents.end());

  const auto directoryOffset = static_cast<std::uint32_t>(archive.size());
  append32(archive, 0x02014b50U);
  append16(archive, 20);
  append16(archive, 20);
  append16(archive, 0);
  append16(archive, 0);
  append16(archive, 0);
  append16(archive, 0);
  append32(archive, checksum);
  append32(archive, static_cast<std::uint32_t>(contents.size()));
  append32(archive, static_cast<std::uint32_t>(contents.size()));
  append16(archive, static_cast<std::uint16_t>(name.size()));
  append16(archive, 0);
  append16(archive, 0);
  append16(archive, 0);
  append16(archive, 0);
  append32(archive, 0);
  append32(archive, 0);
  archive.insert(archive.end(), name.begin(), name.end());
  const auto directorySize =
      static_cast<std::uint32_t>(archive.size()) - directoryOffset;

  append32(archive, 0x06054b50U);
  append16(archive, 0);
  append16(archive, 0);
  append16(archive, 1);
  append16(archive, 1);
  append32(archive, directorySize);
  append32(archive, directoryOffset);
  append16(archive, 0);
  return archive;
}

void exerciseContainerPreflight(const std::uint8_t *data, std::size_t size) {
  if (size < 2)
    return;
  const std::array<std::string_view, 6> paths{
      "xl/worksheets/sheet1.xml", "xl/_rels/workbook.xml.rels",
      "content.xml", "xl/media/image.png", "xl/tables/table1.xml",
      "xl/worksheets/_rels/sheet1.xml.rels"};
  const auto path = data[1] == static_cast<std::uint8_t>('6')
      ? std::string_view{"xl/workbook.xml"}
      : data[1] == static_cast<std::uint8_t>('7')
      ? std::string_view{"word/vbaProject.bin"}
      : paths[data[1] % paths.size()];
  const std::string_view contents(
      reinterpret_cast<const char *>(data + 2), size - 2);
  const auto archive = storedZip(path, contents);
  const auto temporaryPath = std::filesystem::temp_directory_path() /
      ("nitro-office-preflight-fuzz-" +
       std::to_string(static_cast<unsigned long long>(::getpid())) + ".zip");
  {
    std::ofstream output(temporaryPath, std::ios::binary | std::ios::trunc);
    output.write(reinterpret_cast<const char *>(archive.data()),
                 static_cast<std::streamsize>(archive.size()));
    assert(output.good());
  }
  const parsing::OfficePreflightLimits limits{
      .maxDecompressedSizeBytes = 64U * 1024U,
      .maxXmlDepth = 32,
      .maxRelationshipCount = 256,
      .maxSharedStringCount = 256,
      .maxStyleCount = 256,
      .maxFormulaCount = 256,
      .maxFormulaDepth = 16,
      .maxRowCount = 4096,
      .maxColumnCount = 1024,
      .maxPopulatedCellCount = 4096,
      .maxEmbeddedObjectCount = 32,
      .maxDecodedImagePixels = 4U * 1024U * 1024U,
      .maxProcessingTimeMilliseconds = 1000,
  };
  static_cast<void>(
      parsing::preflightOfficeContainer(temporaryPath, limits));
  std::ifstream input(temporaryPath, std::ios::binary);
  const std::vector<std::uint8_t> after{
      std::istreambuf_iterator<char>(input), std::istreambuf_iterator<char>()};
  assert(after == archive);
  std::error_code removalError;
  std::filesystem::remove(temporaryPath, removalError);
  assert(!removalError);
}

} // namespace

extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t *data,
                                      std::size_t size) {
  if (size == 0 || size > 8192)
    return 0;
  const std::vector<std::uint8_t> original(data, data + size);
  const std::string payload(reinterpret_cast<const char *>(data + 1), size - 1);
  switch (data[0] % 9U) {
  case 0: {
    const bridge::TileRequest request{
        .part = integerAt(data, size, 1),
        .pixelWidth = integerAt(data, size, 5),
        .pixelHeight = integerAt(data, size, 9),
        .xTwips = integerAt(data, size, 13),
        .yTwips = integerAt(data, size, 17),
        .widthTwips = integerAt(data, size, 21),
        .heightTwips = integerAt(data, size, 25),
    };
    const auto bytes = request.pixelByteCount();
    if (bytes) {
      assert(request.part >= 0 && request.pixelWidth > 0 &&
             request.pixelHeight > 0);
      assert(request.xTwips >= 0 && request.yTwips >= 0);
      assert(request.widthTwips > 0 && request.heightTwips > 0);
      assert(*bytes % 4U == 0);
    }
    break;
  }
  case 1: {
    if (const auto rectangle = parsing::parsePageRectangle(payload)) {
      assert(rectangle->xTwips >= 0 && rectangle->yTwips >= 0);
      assert(rectangle->widthTwips > 0 && rectangle->heightTwips > 0);
    }
    break;
  }
  case 2: {
    if (const auto cell =
            parsing::normalizeCellReference(payload, (data[0] & 0x40U) != 0)) {
      assert(!cell->empty() && cell->size() <= 64);
      for (const unsigned char byte : *cell) {
        assert((byte >= 'A' && byte <= 'Z') || (byte >= '0' && byte <= '9') ||
               byte == ':');
      }
    }
    break;
  }
  case 3: {
    if (const auto cursor = parsing::parseCellCursor(payload)) {
      const auto &rectangle = std::get<0>(*cursor);
      assert(rectangle.xTwips >= 0 && rectangle.yTwips >= 0);
      assert(rectangle.widthTwips > 0 && rectangle.heightTwips > 0);
      assert(std::get<1>(*cursor) >= 0 && std::get<2>(*cursor) >= 0);
    }
    break;
  }
  case 4:
    assertJsonStringIsEscaped(parsing::jsonString(payload));
    break;
  case 5: {
    auto value = payload;
    const auto originalSize = value.size();
    parsing::removeTransferableLineEnding(value);
    assert(value.size() <= originalSize && originalSize - value.size() <= 2);
    break;
  }
  case 6: {
    if (const auto rectangles = parsing::parseRectangleList(payload)) {
      assert(rectangles->size() <= 10'000);
      for (const auto &rectangle : *rectangles) {
        assert(rectangle.xTwips >= 0 && rectangle.yTwips >= 0);
        assert(rectangle.widthTwips > 0 && rectangle.heightTwips > 0);
      }
    }
    break;
  }
  case 7: {
    if (const auto info = parsing::parsePartInfo(payload)) {
      assert(info->masterPageCount >= 0 && info->mode >= 0);
    }
    break;
  }
  case 8:
    exerciseContainerPreflight(data, size);
    break;
  }
  assert(std::memcmp(data, original.data(), size) == 0);
  return 0;
}
