#pragma once

#include "../cpp/libreoffice/NitroLegacyPptCrypto.hpp"

#include <algorithm>
#include <array>
#include <cassert>
#include <cstdint>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <string>
#include <vector>
#include <unistd.h>

namespace excluded_document_security_tests {
namespace detail = margelo::nitro::fileviewer::libreoffice::detail;
constexpr std::uint32_t noEntry = 0xffffffffU;
constexpr std::uint32_t endChain = 0xfffffffeU;

struct Node {
  std::u16string name;
  std::uint8_t type = 2;
  std::uint32_t left = noEntry, right = noEntry, child = noEntry;
};

inline void put16(std::vector<std::uint8_t>& bytes, std::size_t offset,
                  std::uint16_t value) {
  bytes.at(offset) = static_cast<std::uint8_t>(value);
  bytes.at(offset + 1) = static_cast<std::uint8_t>(value >> 8);
}
inline void put32(std::vector<std::uint8_t>& bytes, std::size_t offset,
                  std::uint32_t value) {
  for (unsigned i = 0; i < 4; ++i) {
    bytes.at(offset + i) = static_cast<std::uint8_t>(value >> (8 * i));
  }
}

// Real CFB bytes: one FAT, one or more directory sectors, and a small root
// mini-stream. Zero-length leaf streams need no payload or mini-FAT. Tests may
// deliberately supply invalid sibling/child links; no renderer is invoked.
inline std::vector<std::uint8_t> compound(const std::vector<Node>& nodes,
                                        std::size_t extraFatSectors = 0) {
  const auto directories = (nodes.size() + 3U) / 4U;
  assert(!nodes.empty() && directories + 2U + extraFatSectors <= 128U &&
         extraFatSectors < 109U);
  const auto rootSector = static_cast<std::uint32_t>(directories + 1U);
  std::vector<std::uint8_t> bytes((directories + 3U + extraFatSectors) * 512U, 0);
  const std::array<std::uint8_t, 8> magic{0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1};
  std::copy(magic.begin(), magic.end(), bytes.begin());
  put16(bytes, 24, 0x3e); put16(bytes, 26, 3); put16(bytes, 28, 0xfffe);
  put16(bytes, 30, 9); put16(bytes, 32, 6);
  put32(bytes, 44, static_cast<std::uint32_t>(1U + extraFatSectors));
  put32(bytes, 48, 1); put32(bytes, 56, 4096);
  put32(bytes, 60, endChain); put32(bytes, 68, endChain);
  for (std::size_t offset = 76; offset < 512; offset += 4) put32(bytes, offset, noEntry);
  put32(bytes, 76, 0);
  for (std::size_t offset = 512; offset < 1024; offset += 4) put32(bytes, offset, noEntry);
  put32(bytes, 512, 0xfffffffdU);
  for (std::size_t sector = 1; sector <= directories; ++sector) {
    put32(bytes, 512 + sector * 4,
          sector == directories ? endChain : static_cast<std::uint32_t>(sector + 1));
  }
  put32(bytes, 512 + rootSector * 4, endChain);
  // A producer may retain additional FAT sectors. They still have unique
  // physical ownership, and every logical entry beyond EOF is FREESECT.
  for (std::size_t i = 0; i < extraFatSectors; ++i) {
    const auto sector = static_cast<std::uint32_t>(directories + 2U + i);
    put32(bytes, 76 + (i + 1U) * 4U, sector);
    put32(bytes, 512 + sector * 4U, 0xfffffffdU);
    const auto start = (static_cast<std::size_t>(sector) + 1U) * 512U;
    std::fill(bytes.begin() + start, bytes.begin() + start + 512U, 0xffU);
  }
  for (std::size_t i = 0; i < nodes.size(); ++i) {
    const auto& node = nodes[i];
    assert(!node.name.empty() && node.name.size() <= 31);
    const auto at = 1024 + i * 128;
    for (std::size_t j = 0; j < node.name.size(); ++j) put16(bytes, at + j * 2, node.name[j]);
    put16(bytes, at + 64, static_cast<std::uint16_t>((node.name.size() + 1) * 2));
    bytes.at(at + 66) = node.type; bytes.at(at + 67) = 1;
    put32(bytes, at + 68, node.left); put32(bytes, at + 72, node.right);
    put32(bytes, at + 76, node.child);
    put32(bytes, at + 116, node.type == 5 ? rootSector : endChain);
    put32(bytes, at + 120, node.type == 5 ? 64 : 0);
  }
  return bytes;
}

inline std::vector<Node> rootWith(std::u16string name, std::uint8_t type = 2) {
  return {{u"Root Entry", 5, noEntry, noEntry, 1}, {std::move(name), type}};
}
inline std::vector<Node> descriptor(std::u16string name = u"\011DRMDataSpace") {
  return {{u"Root Entry", 5, noEntry, noEntry, 1},
          {u"\006DataSpaces", 1, noEntry, noEntry, 2},
          {u"DataSpaceInfo", 1, noEntry, noEntry, 3}, {std::move(name), 2}};
}
inline std::vector<std::uint8_t> read(const std::filesystem::path& path) {
  std::ifstream input(path, std::ios::binary);
  assert(input.good());
  return {std::istreambuf_iterator<char>(input), std::istreambuf_iterator<char>()};
}

inline void run() {
  using Code = detail::LegacyPptDecryptCode;
  std::string pattern = (std::filesystem::temp_directory_path() / "nfv-drm-boundary-XXXXXX").string();
  std::vector<char> templateName(pattern.begin(), pattern.end());
  templateName.push_back('\0');
  char* created = ::mkdtemp(templateName.data());
  assert(created);
  const std::filesystem::path directory(created);
  const auto source = directory / "synthetic.doc";
  const auto forbiddenOutput = directory / "must-not-create";
  const detail::LegacyPptDecryptLimits limits{16U * 1024U * 1024U, 10'000U};
  std::size_t cases = 0;
  const auto check = [&](const std::vector<std::uint8_t>& bytes, Code expected) {
    { std::ofstream output(source, std::ios::binary | std::ios::trunc);
      output.write(reinterpret_cast<const char*>(bytes.data()), static_cast<std::streamsize>(bytes.size()));
      assert(output.good()); }
    const std::array<char, 3> syntheticPassword{'x', 'y', 'z'};
    for (bool supplied : {false, true}) {
      const auto password = supplied ? std::optional<std::span<const char>>(syntheticPassword) : std::nullopt;
      const auto result = detail::decryptLegacyPptForRendering(source, password, forbiddenOutput, limits);
      assert(result.code == expected && result.temporaryPath.empty() && !result.ready());
      assert(!std::filesystem::exists(forbiddenOutput));
      assert(read(source) == bytes);
    }
    ++cases;
  };
  check(compound(rootWith(u"\011DRMContent")), Code::unsupportedDocumentSecurity);
  check(compound(rootWith(u"\011drmcontent")), Code::unsupportedDocumentSecurity);
  check(compound(descriptor()), Code::unsupportedDocumentSecurity);
  auto unicode = descriptor(u"\011drmdata\u017fpace");
  unicode[1].name = u"\006data\u017fpaces";
  unicode[2].name = u"dataspace\u0131nfo";
  check(compound(unicode), Code::unsupportedDocumentSecurity);
  auto noPayload = compound(rootWith(u"\011DRMContent"));
  put32(noPayload, 1024 + 116, endChain); put32(noPayload, 1024 + 120, 0);
  check(noPayload, Code::unsupportedDocumentSecurity); // Before root/leaf materialization.

  check(compound(rootWith(u"WordDocument")), Code::notLegacyPpt);
  check(compound(rootWith(u"Workbook")), Code::notLegacyPpt);
  check(compound(descriptor(u"StrongEncryptionDataSpace")), Code::notLegacyPpt);
  auto ordinaryEncryption = rootWith(u"EncryptionInfo");
  ordinaryEncryption[1].right = 2; ordinaryEncryption.push_back({u"EncryptedPackage", 2});
  check(compound(ordinaryEncryption), Code::notLegacyPpt);
  check(compound(rootWith(u"\006DataSpaces", 1)), Code::notLegacyPpt);
  check(compound(rootWith(u"\011DRMContent", 1)), Code::notLegacyPpt);
  auto wrongType = descriptor(); wrongType[1].type = 2;
  check(compound(wrongType), Code::notLegacyPpt);
  auto embedded = rootWith(u"ObjectPool", 1);
  embedded[1].child = 2; embedded.push_back({u"\011DRMContent", 2});
  check(compound(embedded), Code::notLegacyPpt);
  auto embeddedPath = descriptor();
  embeddedPath[0].child = 4; embeddedPath.push_back({u"Embedded", 1, noEntry, noEntry, 1});
  check(compound(embeddedPath), Code::notLegacyPpt);
  auto unreachable = rootWith(u"WordDocument"); unreachable.push_back({u"\011DRMContent", 2});
  check(compound(unreachable), Code::notLegacyPpt);
  auto payload = compound(rootWith(u"WordDocument"));
  const std::u16string marker = u"\011DRMContent";
  for (std::size_t i = 0; i < marker.size(); ++i) put16(payload, payload.size() - 512 + i * 2, marker[i]);
  check(payload, Code::notLegacyPpt);

  auto cycle = rootWith(u"WordDocument"); cycle[1].right = 1;
  check(compound(cycle), Code::corruptedContainer);
  auto range = rootWith(u"WordDocument"); range[1].left = 900;
  check(compound(range), Code::corruptedContainer);
  range[1].left = endChain;
  check(compound(range), Code::corruptedContainer);
  auto reused = rootWith(u"WordDocument"); reused[1].left = 2; reused[1].right = 2;
  reused.push_back({u"Workbook", 2});
  check(compound(reused), Code::corruptedContainer);
  auto crossParent = descriptor(); crossParent[1].right = 2;
  check(compound(crossParent), Code::corruptedContainer);
  auto duplicate = rootWith(u"\006DataSpaces", 1); duplicate[1].right = 2;
  duplicate.push_back({u"\006DATASPACES", 1});
  check(compound(duplicate), Code::corruptedContainer);
  auto badName = compound(rootWith(u"\006DataSpaces", 1)); put16(badName, 1024 + 128 + 64, 66);
  check(badName, Code::corruptedContainer);
  auto wrongRoot = rootWith(u"WordDocument"); std::swap(wrongRoot[0], wrongRoot[1]);
  check(compound(wrongRoot), Code::corruptedContainer);

  auto many = rootWith(u"Item", 2);
  for (std::uint32_t i = 1; i <= 400; ++i) {
    const auto text = std::to_string(i);
    if (i > 1) many.push_back({std::u16string(text.begin(), text.end()), 2});
    many[i].right = i == 400 ? noEntry : i + 1;
  }
  check(compound(many), Code::notLegacyPpt); // Iterative directory traversal.
  check(compound(ordinaryEncryption, 1), Code::notLegacyPpt);
  check(compound(ordinaryEncryption, 2), Code::notLegacyPpt);
  check(compound(descriptor(), 2), Code::unsupportedDocumentSecurity);

  auto duplicateFat = compound(ordinaryEncryption, 2);
  put32(duplicateFat, 80, 0); // Extra FAT must not alias the first table.
  check(duplicateFat, Code::corruptedContainer);
  auto outsideFat = compound(ordinaryEncryption, 2);
  put32(outsideFat, 80, static_cast<std::uint32_t>(outsideFat.size() / 512U - 1U));
  check(outsideFat, Code::corruptedContainer);
  auto overlappingFat = compound(ordinaryEncryption, 2);
  put32(overlappingFat, 80, 2); // Root mini-stream sector cannot also be a FAT table.
  std::fill(overlappingFat.begin() + 1536U, overlappingFat.begin() + 2048U, 0xffU);
  check(overlappingFat, Code::corruptedContainer);
  auto badFirstPadding = compound(ordinaryEncryption, 2);
  const auto physicalSectors = badFirstPadding.size() / 512U - 1U;
  put32(badFirstPadding, 512 + physicalSectors * 4U, endChain);
  check(badFirstPadding, Code::corruptedContainer);
  auto badExtraPadding = compound(ordinaryEncryption, 2);
  put32(badExtraPadding, badExtraPadding.size() - 512U, endChain);
  check(badExtraPadding, Code::corruptedContainer);
  auto missingCoverage = compound(ordinaryEncryption);
  missingCoverage.resize(130U * 512U); // 129 physical sectors, only 128 FAT entries.
  check(missingCoverage, Code::corruptedContainer);
  // Leave a valid source for the unchanged common source/deadline controls.
  check(compound(rootWith(u"WordDocument"), 12), Code::notLegacyPpt);
  assert(cases == 35);
  const auto original = read(source);
  assert(detail::decryptLegacyPptForRendering(source, std::nullopt, forbiddenOutput,
      {original.size() - 1U, 10'000U}).code == Code::sourceLimitExceeded);
  assert(detail::decryptLegacyPptForRendering(source, std::nullopt, forbiddenOutput,
      {limits.maxSourceBytes, 0U}).code == Code::processingTimeout);
  assert(read(source) == original && !std::filesystem::exists(forbiddenOutput));

  // Existing project-owned ordinary/Unicode password containers remain routed
  // to their renderer. This is preflight compatibility, not a decryption test.
  for (const auto* name : {"document.doc", "document-password.doc", "document-unicode-password.doc",
       "spreadsheet.xls", "spreadsheet-password.xls", "spreadsheet-unicode-password.xls",
       "document-password.docx", "document-unicode-password.docx",
       "spreadsheet-password.xlsx", "spreadsheet-unicode-password.xlsx",
       "presentation-password.pptx", "presentation-unicode-password.pptx",
       "presentation-password.ppsx", "presentation-unicode-password.ppsx"}) {
    const auto fixture = std::filesystem::path("fixtures/office") / name;
    const auto before = read(fixture);
    const auto result = detail::decryptLegacyPptForRendering(fixture, std::nullopt, forbiddenOutput, limits);
    assert(result.code == Code::notLegacyPpt && result.temporaryPath.empty());
    assert(read(fixture) == before && !std::filesystem::exists(forbiddenOutput));
  }
  assert(std::filesystem::remove(source));
  assert(std::filesystem::remove(directory));
}
} // namespace excluded_document_security_tests
