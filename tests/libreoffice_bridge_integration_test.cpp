#include "../cpp/libreoffice/NitroLibreOfficeKitBridge.hpp"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <csignal>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <iterator>
#include <limits>
#include <optional>
#include <set>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>

#include <dlfcn.h>
#include <mach/mach.h>
#include <unistd.h>

#if __has_include(<COKit/COKit.hxx>)
#define NFV_HOST_BRIDGE_USES_COKIT 1
#else
#define NFV_HOST_BRIDGE_USES_COKIT 0
#endif

using margelo::nitro::fileviewer::libreoffice::DocumentKind;
using margelo::nitro::fileviewer::libreoffice::Document;
using margelo::nitro::fileviewer::libreoffice::Engine;
using margelo::nitro::fileviewer::libreoffice::EngineConfig;
using margelo::nitro::fileviewer::libreoffice::Error;
using margelo::nitro::fileviewer::libreoffice::ErrorCode;
using margelo::nitro::fileviewer::libreoffice::OpenRequest;
using margelo::nitro::fileviewer::libreoffice::PartMode;
using margelo::nitro::fileviewer::libreoffice::Tile;
using margelo::nitro::fileviewer::libreoffice::TileRequest;

namespace {

struct FixtureSpec {
  const char* name;
  DocumentKind kind;
  const char* password;
};

const std::vector<FixtureSpec> kUnencryptedFixtures{
    {"document.doc", DocumentKind::text, nullptr},
    {"document.docx", DocumentKind::text, nullptr},
    {"document.odt", DocumentKind::text, nullptr},
    {"document.rtf", DocumentKind::text, nullptr},
    {"spreadsheet.ods", DocumentKind::spreadsheet, nullptr},
    {"spreadsheet.xls", DocumentKind::spreadsheet, nullptr},
    {"spreadsheet.xlsx", DocumentKind::spreadsheet, nullptr},
    {"presentation.odp", DocumentKind::presentation, nullptr},
    {"presentation.pps", DocumentKind::presentation, nullptr},
    {"presentation.ppsx", DocumentKind::presentation, nullptr},
    {"presentation.ppt", DocumentKind::presentation, nullptr},
    {"presentation.pptx", DocumentKind::presentation, nullptr},
};

const std::vector<FixtureSpec> kEncryptedFixtures{
    {"document-password.doc", DocumentKind::text, "nitro-viewer"},
    {"document-password.docx", DocumentKind::text, "nitro-viewer"},
    {"document-password.odt", DocumentKind::text, "nitro-viewer"},
    {"spreadsheet-password.xls", DocumentKind::spreadsheet, "nitro-viewer"},
    {"spreadsheet-password.xlsx", DocumentKind::spreadsheet, "nitro-viewer"},
    {"spreadsheet-password.ods", DocumentKind::spreadsheet, "nitro-viewer"},
    {"presentation-password.pptx", DocumentKind::presentation, "nitro-viewer"},
    {"presentation-password.ppsx", DocumentKind::presentation, "nitro-viewer"},
    {"presentation-password.odp", DocumentKind::presentation, "nitro-viewer"},
    {"document-unicode-password.doc", DocumentKind::text, "nitro-文書-🔐"},
    {"document-unicode-password.docx", DocumentKind::text, "nitro-文書-🔐"},
    {"document-unicode-password.odt", DocumentKind::text, "nitro-文書-🔐"},
    {"spreadsheet-unicode-password.xls", DocumentKind::spreadsheet, "nitro-文書-🔐"},
    {"spreadsheet-unicode-password.xlsx", DocumentKind::spreadsheet, "nitro-文書-🔐"},
    {"spreadsheet-unicode-password.ods", DocumentKind::spreadsheet, "nitro-文書-🔐"},
    {"presentation-unicode-password.pptx", DocumentKind::presentation, "nitro-文書-🔐"},
    {"presentation-unicode-password.ppsx", DocumentKind::presentation, "nitro-文書-🔐"},
    {"presentation-unicode-password.odp", DocumentKind::presentation, "nitro-文書-🔐"},
};

std::vector<char> bytes(std::string_view value) {
  return {value.begin(), value.end()};
}

std::vector<char> fileBytes(const std::filesystem::path& path) {
  std::ifstream stream(path, std::ios::binary);
  if (!stream) {
    throw std::runtime_error("Could not read fixture: " + path.string());
  }
  return {std::istreambuf_iterator<char>(stream), std::istreambuf_iterator<char>()};
}

void writeFile(const std::filesystem::path& path, const std::vector<char>& contents) {
  std::ofstream stream(path, std::ios::binary | std::ios::trunc);
  if (!stream) {
    throw std::runtime_error("Could not write test input: " + path.string());
  }
  stream.write(contents.data(), static_cast<std::streamsize>(contents.size()));
  if (!stream) {
    throw std::runtime_error("Could not finish test input: " + path.string());
  }
}

std::string fileUrl(const std::filesystem::path& path) {
  return "file://" + std::filesystem::absolute(path).string();
}

void require(bool condition, const std::string& message) {
  if (!condition) {
    throw std::runtime_error(message);
  }
}

std::uint64_t residentBytes() {
  mach_task_basic_info_data_t info{};
  mach_msg_type_number_t count = MACH_TASK_BASIC_INFO_COUNT;
  const auto status = task_info(
      mach_task_self(), MACH_TASK_BASIC_INFO,
      reinterpret_cast<task_info_t>(&info), &count);
  require(status == KERN_SUCCESS, "Could not sample host resident memory");
  return static_cast<std::uint64_t>(info.resident_size);
}

struct LifecycleMemoryStats {
  std::uint64_t baselineBytes;
  std::uint64_t peakBytes;
  std::int64_t slopeBytesPerCycle;
};

LifecycleMemoryStats lifecycleMemoryStats(
    const std::vector<std::uint64_t>& samples) {
  require(!samples.empty(), "Lifecycle memory samples must not be empty");
  const auto baselineBytes = samples.front();
  const auto peakBytes = *std::max_element(samples.begin(), samples.end());
  const double meanX = static_cast<double>(samples.size() - 1U) / 2.0;
  double meanY = 0.0;
  for (const auto sample : samples) {
    meanY += static_cast<double>(sample);
  }
  meanY /= static_cast<double>(samples.size());

  double numerator = 0.0;
  double denominator = 0.0;
  for (std::size_t index = 0; index < samples.size(); ++index) {
    const double deltaX = static_cast<double>(index) - meanX;
    numerator += deltaX * (static_cast<double>(samples[index]) - meanY);
    denominator += deltaX * deltaX;
  }
  require(denominator > 0.0, "Lifecycle memory slope needs multiple samples");
  return {
      baselineBytes,
      peakBytes,
      static_cast<std::int64_t>(std::llround(numerator / denominator)),
  };
}

void requireRendererFixtureCoverage(const std::filesystem::path& fixtureDirectory) {
  std::set<std::string> expected{
      "presentation-hidden.pptx",
      "spreadsheet-hidden.xlsx",
  };
  for (const auto& fixture : kUnencryptedFixtures) {
    expected.emplace(fixture.name);
  }
  for (const auto& fixture : kEncryptedFixtures) {
    expected.emplace(fixture.name);
  }

  const std::set<std::string> rendererExtensions{
      ".doc", ".docx", ".odt", ".rtf", ".xls", ".xlsx", ".ods",
      ".ppt", ".pptx", ".pps", ".ppsx", ".odp",
  };
  std::set<std::string> actual;
  for (const auto& entry : std::filesystem::directory_iterator(fixtureDirectory)) {
    if (entry.is_regular_file() && rendererExtensions.contains(entry.path().extension().string())) {
      actual.emplace(entry.path().filename().string());
    }
  }
  require(actual == expected,
          "LibreOfficeKit fixture coverage no longer matches the verified manifest corpus");
}

void timeoutHandler(int) {
  constexpr char message[] = "FAIL: LibreOfficeKit bridge integration timed out\n";
  (void)::write(STDERR_FILENO, message, sizeof(message) - 1);
  ::_exit(124);
}

void requireRendered(
    Document& document,
    const std::string& fixtureName,
    DocumentKind expectedKind) {
  const auto info = document.info();
  require(info.kind == expectedKind, "Wrong document kind for " + fixtureName);
  require(info.partCount > 0, "No document parts for " + fixtureName);
  require(info.widthTwips > 0 && info.heightTwips > 0,
          "Invalid layout bounds for " + fixtureName);

  Tile tile;
  const TileRequest request{
      .part = info.currentPart,
      .pixelWidth = 64,
      .pixelHeight = 64,
      .xTwips = 0,
      .yTwips = 0,
      .widthTwips = static_cast<int>(std::min<std::int64_t>(info.widthTwips, 3840)),
      .heightTwips = static_cast<int>(std::min<std::int64_t>(info.heightTwips, 3840)),
  };
  const Error error = document.renderTile(request, tile);
  require(!error, "Could not render " + fixtureName + ": " + error.message);
  require(tile.pixels.size() == 64U * 64U * 4U,
          "Unexpected tile size for " + fixtureName);
}

void requireOpen(
    Engine& engine,
    const std::filesystem::path& path,
    DocumentKind expectedKind,
    std::optional<std::vector<char>> password,
    bool renderTile) {
  auto result = engine.open({fileUrl(path), std::move(password)});
  require(result.ready(), "Could not open " + path.filename().string() + ": " + result.error.message);
  const auto info = result.document->info();
  require(info.kind == expectedKind, "Wrong document kind for " + path.filename().string());
  require(info.partCount > 0, "No document parts for " + path.filename().string());
  require(info.widthTwips > 0 && info.heightTwips > 0,
          "Invalid layout bounds for " + path.filename().string());

  if (renderTile) {
    requireRendered(*result.document, path.filename().string(), expectedKind);
  }
}

void requireEncryptedOpen(
    Engine& engine,
    const std::filesystem::path& path,
    DocumentKind expectedKind,
    std::string_view password) {
  const auto originalBytes = fileBytes(path);

  auto passwordless = engine.open({fileUrl(path), std::nullopt});
  require(!passwordless.ready() &&
              passwordless.error.code == ErrorCode::passwordRequired,
          "Passwordless open did not request a password for " +
              path.filename().string());

  auto emptyPassword = engine.open({fileUrl(path), bytes("")});
  require(!emptyPassword.ready() &&
              emptyPassword.error.code == ErrorCode::passwordRejected,
          "Explicit empty password result for " + path.filename().string() +
              " was code " +
              std::to_string(static_cast<int>(emptyPassword.error.code)) +
              ": " + emptyPassword.error.message);

  auto rejected = engine.open({fileUrl(path), bytes("definitely-wrong")});
  require(!rejected.ready() && rejected.error.code == ErrorCode::passwordRejected,
          "Incorrect password result for " + path.filename().string() +
              " was code " +
              std::to_string(static_cast<int>(rejected.error.code)) + ": " +
              rejected.error.message);

  requireOpen(engine, path, expectedKind, bytes(password), true);
  require(fileBytes(path) == originalBytes,
          "Bridge attempts mutated source bytes for " +
              path.filename().string());
}

void requirePasswordAttemptIsolation(
    Engine& engine,
    const std::filesystem::path& fixtureDirectory) {
  require(NFV_HOST_BRIDGE_USES_COKIT == 1,
          "Password-attempt isolation requires the typed COKit runtime");
  const auto ordinaryBytes = fileBytes(fixtureDirectory / "document-password.docx");
  const auto unicodeBytes = fileBytes(
      fixtureDirectory / "document-unicode-password.docx");
  const auto workingDirectory = fixtureDirectory.parent_path() / "password-isolation";
  std::filesystem::create_directories(workingDirectory);
  const auto sameUrl = workingDirectory / "same-url.docx";
  const auto firstUrl = workingDirectory / "first-url.docx";
  const auto secondUrl = workingDirectory / "second-url.docx";
  constexpr std::string_view ordinaryPassword = "nitro-viewer";
  constexpr std::string_view unicodePassword = "nitro-文書-🔐";

  const auto requireRejectedPassword = [&](const std::filesystem::path& path,
                                           std::string_view password,
                                           const char* caseName) {
    auto rejected = engine.open({fileUrl(path), bytes(password)});
    require(!rejected.ready() &&
                rejected.error.code == ErrorCode::passwordRejected,
            std::string("A prior open supplied the wrong password to ") + caseName);
  };
  const auto requireMissingPassword = [&](const std::filesystem::path& path,
                                          const char* caseName) {
    auto missing = engine.open({fileUrl(path), std::nullopt});
    require(!missing.ready() &&
                missing.error.code == ErrorCode::passwordRequired,
            std::string("A prior open supplied a password to ") + caseName);
  };

  writeFile(sameUrl, ordinaryBytes);
  requireOpen(engine, sameUrl, DocumentKind::text, bytes(ordinaryPassword), true);
  requireRejectedPassword(sameUrl, unicodePassword, "same-URL first document");
  writeFile(sameUrl, unicodeBytes);
  requireRejectedPassword(sameUrl, ordinaryPassword, "same-URL replacement");
  requireOpen(engine, sameUrl, DocumentKind::text, bytes(unicodePassword), true);
  requireMissingPassword(sameUrl, "same-URL passwordless retry");
  requireOpen(engine, sameUrl, DocumentKind::text, bytes(unicodePassword), true);

  writeFile(firstUrl, ordinaryBytes);
  writeFile(secondUrl, unicodeBytes);
  requireOpen(engine, firstUrl, DocumentKind::text, bytes(ordinaryPassword), true);
  requireRejectedPassword(secondUrl, ordinaryPassword, "different-URL document");
  requireOpen(engine, secondUrl, DocumentKind::text, bytes(unicodePassword), true);
  requireRejectedPassword(firstUrl, unicodePassword, "different-URL return");
  requireMissingPassword(firstUrl, "different-URL passwordless retry");
  requireOpen(engine, firstUrl, DocumentKind::text, bytes(ordinaryPassword), true);

  require(fileBytes(sameUrl) == unicodeBytes &&
              fileBytes(firstUrl) == ordinaryBytes &&
              fileBytes(secondUrl) == unicodeBytes,
          "Password-attempt isolation changed a test source file");
  std::cout << "VERIFIED_PASSWORD_ATTEMPT_ISOLATION|same_url=6|different_url=6\n"
            << std::flush;
}

void requireEncryptedSpreadsheetCellBudget(
    Engine& engine,
    const std::filesystem::path& fixtureDirectory) {
  for (const auto* name : {"spreadsheet-password.xls", "spreadsheet-password.xlsx"}) {
    const auto path = fixtureDirectory / name;
    const auto originalBytes = fileBytes(path);

    OpenRequest admitted{fileUrl(path), bytes("nitro-viewer")};
    admitted.maxPopulatedCells = 1'000;
    auto success = engine.open(std::move(admitted));
    require(success.ready(),
            "Authenticated spreadsheet open failed for " +
                path.filename().string() + ": " + success.error.message);
    require(success.document->info().kind == DocumentKind::spreadsheet,
            "Authenticated spreadsheet kind changed for " +
                path.filename().string());
    success.document.reset();

    OpenRequest rejected{fileUrl(path), bytes("nitro-viewer")};
    rejected.maxPopulatedCells = 1;
    auto failure = engine.open(std::move(rejected));
    require(!failure.ready() &&
                failure.error.code == ErrorCode::decryptedCellLimitExceeded,
            "Authenticated spreadsheet cell limit was not enforced for " +
                path.filename().string() + ": code " +
                std::to_string(static_cast<int>(failure.error.code)) +
                ", detail " + failure.error.message);
    require(fileBytes(path) == originalBytes,
            "Cell-budget test mutated source bytes for " +
                path.filename().string());
    std::cout << "VERIFIED_ENCRYPTED_CELL_BUDGET|" << name << '\n' << std::flush;
  }
}

void requireNoLegacyPptTemporaryFiles(
    const std::filesystem::path& temporaryDirectory) {
  for (const auto& entry :
       std::filesystem::directory_iterator(temporaryDirectory)) {
    if (entry.is_regular_file() &&
        entry.path().filename().string().starts_with("nfv-decrypted-ppt-")) {
      throw std::runtime_error(
          "Legacy encrypted PPT temporary file survived document close: " +
          entry.path().filename().string());
    }
  }
}

std::size_t requireExternalEncryptedPresentations(
    Engine& engine,
    const std::filesystem::path& temporaryDirectory) {
  const char* externalDirectoryValue =
      std::getenv("NFV_EXTERNAL_ENCRYPTED_PPT_DIRECTORY");
  require(
      externalDirectoryValue != nullptr && externalDirectoryValue[0] != '\0',
      "NFV_EXTERNAL_ENCRYPTED_PPT_DIRECTORY is required");
  const std::filesystem::path externalDirectory(externalDirectoryValue);
  require(std::filesystem::is_directory(externalDirectory),
          "NFV_EXTERNAL_ENCRYPTED_PPT_DIRECTORY is not a directory");
  const std::vector<FixtureSpec> fixtures{
      {"Password_Protected-56-hello.ppt", DocumentKind::presentation,
       "hello"},
      {"Password_Protected-hello.ppt", DocumentKind::presentation, "hello"},
      {"Password_Protected-np-hello.ppt", DocumentKind::presentation,
       "hello"},
      {"Password_Protected-56-hello.pps", DocumentKind::presentation,
       "hello"},
      {"Password_Protected-hello.pps", DocumentKind::presentation, "hello"},
      {"Password_Protected-np-hello.pps", DocumentKind::presentation,
       "hello"},
  };
  std::vector<std::string> failures;
  std::size_t verifiedCount = 0U;
  for (const auto& fixture : fixtures) {
    const auto path = externalDirectory / fixture.name;
    require(std::filesystem::is_regular_file(path),
            "Missing external encrypted PPT fixture: " +
                path.filename().string());
    const auto originalBytes = fileBytes(path);
    try {
      requireEncryptedOpen(engine, path, fixture.kind, fixture.password);
      ++verifiedCount;
      const auto label = path.extension() == ".pps"
                             ? "VERIFIED_EXTERNAL_ENCRYPTED_PPS|"
                             : "VERIFIED_EXTERNAL_ENCRYPTED_PPT|";
      std::cout << label << fixture.name << '\n' << std::flush;
    } catch (const std::exception& exception) {
      std::string failure =
          std::string(fixture.name) + ": " + exception.what();
      if (fileBytes(path) != originalBytes) {
        failure += "; source bytes changed during compatibility audit";
      }
      failures.push_back(failure);
      const auto label = path.extension() == ".pps"
                             ? "UNSUPPORTED_EXTERNAL_ENCRYPTED_PPS|"
                             : "UNSUPPORTED_EXTERNAL_ENCRYPTED_PPT|";
      std::cout << label << fixture.name << "|reason=" << exception.what()
                << '\n' << std::flush;
    }
    requireNoLegacyPptTemporaryFiles(temporaryDirectory);
  }
  if (!failures.empty()) {
    std::string summary =
        "External encrypted legacy presentation compatibility failures (" +
        std::to_string(failures.size()) + "/" +
        std::to_string(fixtures.size()) + ")";
    for (const auto& failure : failures) {
      summary += "\n - " + failure;
    }
    throw std::runtime_error(summary);
  }
  return verifiedCount;
}

void requireSimultaneousDocumentIsolation(
    Engine& engine,
    const std::filesystem::path& fixtureDirectory) {
  const auto writerPath = fixtureDirectory / "document.docx";
  const auto sheetPath = fixtureDirectory / "spreadsheet.xlsx";
  const auto slidesPath = fixtureDirectory / "presentation.pptx";
  const auto writerBytes = fileBytes(writerPath);
  const auto sheetBytes = fileBytes(sheetPath);
  const auto slidesBytes = fileBytes(slidesPath);

  auto writer = engine.open({fileUrl(writerPath), std::nullopt});
  auto sheet = engine.open({fileUrl(sheetPath), std::nullopt});
  auto slides = engine.open({fileUrl(slidesPath), std::nullopt});
  require(writer.ready() && sheet.ready() && slides.ready(),
          "Could not keep Writer, Calc, and Impress documents open together");

  requireRendered(*writer.document, writerPath.filename().string(), DocumentKind::text);
  requireRendered(*sheet.document, sheetPath.filename().string(), DocumentKind::spreadsheet);
  requireRendered(*slides.document, slidesPath.filename().string(), DocumentKind::presentation);

  std::string writerSearch;
  require(!writer.document->search("NFV-SECOND-PAGE", false, writerSearch) &&
              !writerSearch.empty(),
          "Writer search failed while multiple documents were open");
  std::string selectedCell;
  require(!sheet.document->selectCellReference("A1", false, selectedCell) &&
              selectedCell.find("\"address\":\"A1\"") != std::string::npos,
          "Calc selection failed for the initially active cell");
  selectedCell.clear();
  require(!sheet.document->selectCellReference("A1", false, selectedCell) &&
              selectedCell.find("\"address\":\"A1\"") != std::string::npos,
          "Calc selection was not idempotent for the active cell");
  selectedCell.clear();
  require(!sheet.document->selectCellReference("B4", false, selectedCell) &&
              !selectedCell.empty(),
          "Calc selection failed while multiple documents were open");
  std::string slideSearch;
  require(!slides.document->search("NFV-SLIDE-TABLE", false, slideSearch) &&
              !slideSearch.empty(),
          "Impress search failed while multiple documents were open");

  requireRendered(*writer.document, writerPath.filename().string(), DocumentKind::text);
  requireRendered(*sheet.document, sheetPath.filename().string(), DocumentKind::spreadsheet);
  requireRendered(*slides.document, slidesPath.filename().string(), DocumentKind::presentation);
  require(fileBytes(writerPath) == writerBytes && fileBytes(sheetPath) == sheetBytes &&
              fileBytes(slidesPath) == slidesBytes,
          "Simultaneous document operations mutated a source file");
}

void requireRepeatedOpenClose(
    Engine& engine,
    const std::filesystem::path& fixtureDirectory) {
  const std::vector<FixtureSpec> cycleFixtures{
      {"document.docx", DocumentKind::text, nullptr},
      {"spreadsheet.xlsx", DocumentKind::spreadsheet, nullptr},
      {"presentation.pptx", DocumentKind::presentation, nullptr},
  };
  std::vector<std::vector<char>> originalBytes;
  originalBytes.reserve(cycleFixtures.size());
  for (const auto& fixture : cycleFixtures) {
    originalBytes.push_back(fileBytes(fixtureDirectory / fixture.name));
  }

  constexpr int kCyclesPerFamily = 50;
  constexpr std::uint64_t kMaxPeakGrowthBytes = 32U * 1024U * 1024U;
  constexpr std::int64_t kMaxSlopeBytesPerCycle = 1 * 1024 * 1024;
  for (const auto& fixture : cycleFixtures) {
    const auto path = fixtureDirectory / fixture.name;
    std::vector<std::uint64_t> residentSamples;
    residentSamples.reserve(kCyclesPerFamily);
    for (int cycle = 0; cycle < kCyclesPerFamily; ++cycle) {
      auto result = engine.open({fileUrl(path), std::nullopt});
      require(
          result.ready(),
          "Repeated open failed for " + path.filename().string() +
              " at cycle " + std::to_string(cycle + 1));
      requireRendered(*result.document, path.filename().string(), fixture.kind);
      result.document.reset();
      residentSamples.push_back(residentBytes());
    }
    const auto memory = lifecycleMemoryStats(residentSamples);
    const auto peakGrowthBytes = memory.peakBytes > memory.baselineBytes
        ? memory.peakBytes - memory.baselineBytes
        : 0U;
    require(
        peakGrowthBytes <= kMaxPeakGrowthBytes,
        "Repeated open/close peak RSS growth exceeded 32 MiB for " +
            path.filename().string() + ": " +
            std::to_string(peakGrowthBytes) + " bytes");
    require(
        memory.slopeBytesPerCycle <= kMaxSlopeBytesPerCycle,
        "Repeated open/close RSS slope exceeded 1 MiB/cycle for " +
            path.filename().string() + ": " +
            std::to_string(memory.slopeBytesPerCycle) + " bytes/cycle");
    std::cout << "LIFECYCLE|" << path.filename().string()
              << "|cycles=" << kCyclesPerFamily
              << "|baseline_rss_bytes=" << memory.baselineBytes
              << "|peak_rss_bytes=" << memory.peakBytes
              << "|peak_growth_bytes=" << peakGrowthBytes
              << "|slope_bytes_per_cycle=" << memory.slopeBytesPerCycle
              << '\n' << std::flush;
  }

  for (std::size_t index = 0; index < cycleFixtures.size(); ++index) {
    const auto path = fixtureDirectory / cycleFixtures[index].name;
    require(fileBytes(path) == originalBytes[index],
            "Repeated open/close mutated " + path.filename().string());
  }
}

void requireHiddenPart(
    Engine& engine,
    const std::filesystem::path& path,
    DocumentKind expectedKind) {
  const auto originalBytes = fileBytes(path);
  auto result = engine.open({fileUrl(path), std::nullopt});
  require(result.ready(), "Could not open " + path.filename().string() +
                              ": " + result.error.message);
  const auto info = result.document->info();
  require(info.kind == expectedKind,
          "Wrong hidden-part document kind for " + path.filename().string());
  require(info.partCount == 2,
          "Hidden-part fixture must expose two stable engine parts: " +
              path.filename().string());
  margelo::nitro::fileviewer::libreoffice::PartInfo first;
  margelo::nitro::fileviewer::libreoffice::PartInfo second;
  require(!result.document->partInfo(0, first),
          "Could not read first-part metadata for " + path.filename().string());
  require(!result.document->partInfo(1, second),
          "Could not read hidden-part metadata for " + path.filename().string());
  require(first.visible && !second.visible,
          "LibreOfficeKit did not preserve expected hidden-part state for " +
              path.filename().string());
  require(fileBytes(path) == originalBytes,
          "Hidden-part rendering mutated the source file: " + path.filename().string());
}

void requireSpeakerNotes(
    Engine& engine,
    const std::filesystem::path& path) {
  const auto originalBytes = fileBytes(path);
  auto result = engine.open({fileUrl(path), std::nullopt});
  require(result.ready(), "Could not open speaker-notes fixture: " +
                              result.error.message);
  const auto slideInfo = result.document->info();
  require(slideInfo.kind == DocumentKind::presentation &&
              slideInfo.partCount == 2,
          "Speaker-notes fixture reported invalid slide metadata");

  const auto renderCurrentPage = [&](const auto& info) {
    Tile tile;
    const TileRequest request{
        .part = info.currentPart,
        .pixelWidth = 128,
        .pixelHeight = 128,
        .xTwips = 0,
        .yTwips = 0,
        .widthTwips = static_cast<int>(
            std::min<std::int64_t>(info.widthTwips, std::numeric_limits<int>::max())),
        .heightTwips = static_cast<int>(
            std::min<std::int64_t>(info.heightTwips, std::numeric_limits<int>::max())),
    };
    require(!result.document->renderTile(request, tile),
            "Could not render presentation part mode");
    return tile.pixels;
  };

  const auto slidePixels = renderCurrentPage(slideInfo);
  require(!result.document->setPartMode(PartMode::notes),
          "Could not enter speaker-notes mode");
  const auto notesInfo = result.document->info();
  require(notesInfo.kind == DocumentKind::presentation &&
              notesInfo.partCount == slideInfo.partCount &&
              notesInfo.currentPart == slideInfo.currentPart &&
              notesInfo.widthTwips > 0 && notesInfo.heightTwips > 0,
          "Speaker-notes mode reported invalid metadata");
  const auto notesPixels = renderCurrentPage(notesInfo);
  require(notesPixels != slidePixels,
          "Speaker-notes mode rendered the unchanged slide surface");
  require(!result.document->setPart(1),
          "Could not navigate speaker notes by slide index");
  require(result.document->info().currentPart == 1,
          "Speaker-notes navigation lost the slide index");
  require(!result.document->setPartMode(PartMode::slides),
          "Could not return to slide mode");
  const auto restoredInfo = result.document->info();
  require(restoredInfo.currentPart == 1 &&
              restoredInfo.partCount == slideInfo.partCount,
          "Returning from speaker notes lost slide navigation state");
  require(fileBytes(path) == originalBytes,
          "Speaker-notes rendering mutated the source file");
}

}  // namespace

int main(int argc, char** argv) {
  if (argc != 4) {
    std::cerr << "usage: libreoffice-bridge-integration LIBREOFFICE_CONTENTS PROFILE_URL FIXTURE_DIR\n";
    return 64;
  }

  std::signal(SIGALRM, timeoutHandler);
  alarm(600);

  try {
    const std::filesystem::path contentsPath(argv[1]);
    auto libraryPath = contentsPath / "Frameworks" / "libsofficeapp.dylib";
    if (!std::filesystem::exists(libraryPath) ||
        std::filesystem::file_size(libraryPath) <= 1000U) {
      libraryPath = contentsPath / "Frameworks" / "libmergedlo.dylib";
    }
    void* library = dlopen(libraryPath.c_str(), RTLD_LAZY | RTLD_GLOBAL);
    if (library == nullptr) {
      const char* detail = dlerror();
      throw std::runtime_error(
          std::string("Could not load host LibreOfficeKit runtime ") +
          libraryPath.string() + ": " +
          (detail == nullptr ? "unknown dynamic-loader error" : detail));
    }
    using Hook = void* (*)(const char*, const char*);
    constexpr const char* hookName =
#if NFV_HOST_BRIDGE_USES_COKIT
        "cokit_hook_2";
    const auto programPath = (contentsPath / "Frameworks").string();
#else
        "libreofficekit_hook_2";
    const auto programPath = (contentsPath / "MacOS").string();
#endif
    auto* hook = reinterpret_cast<Hook>(dlsym(library, hookName));
    require(hook != nullptr, std::string("Could not find ") + hookName);
    void* office = hook(programPath.c_str(), argv[2]);
    require(office != nullptr, "LibreOfficeKit hook initialization failed");

    const std::filesystem::path fixtureDirectory(argv[3]);
    Error error;
    // Desktop LibreOfficeKit is a process singleton and is not designed to be
    // torn down and initialized repeatedly in one test process. Keep it alive
    // until _Exit, matching the mobile app's process-lifetime COKit singleton.
    Engine* engine = Engine::create(
        EngineConfig{
            .maxTileBytes = 4U * 1024U * 1024U,
            .existingOffice = office,
            .ownsExistingOffice = false,
            .temporaryDirectoryPath = fixtureDirectory.parent_path().string(),
            .maxSourceBytes = 250U * 1024U * 1024U,
            .maxDecryptionTimeMilliseconds = 120'000U,
        },
        error).release();
    require(engine != nullptr, "LibreOfficeKit initialization failed: " + error.message);

    if (const char* scope = std::getenv("NFV_HOST_BRIDGE_SCOPE");
        scope != nullptr &&
        std::string_view(scope) == "external-encrypted-ppt") {
      const auto verified = requireExternalEncryptedPresentations(
          *engine, fixtureDirectory.parent_path());
      require(verified == 6U,
              "Focused encrypted presentation bridge run did not verify six fixtures");
      std::cout << "LibreOfficeKit bridge verified all focused encrypted PPT/PPS "
                   "fixtures.\n"
                << std::flush;
      alarm(0);
      std::_Exit(0);
    }

    if (const char* scope = std::getenv("NFV_HOST_BRIDGE_SCOPE");
        scope != nullptr &&
        std::string_view(scope) == "encrypted-cell-budget") {
      requireEncryptedSpreadsheetCellBudget(*engine, fixtureDirectory);
      std::cout << "LibreOfficeKit bridge verified focused encrypted spreadsheet "
                   "cell-budget rejection.\n"
                << std::flush;
      alarm(0);
      std::_Exit(0);
    }

    if (const char* scope = std::getenv("NFV_HOST_BRIDGE_SCOPE");
        scope != nullptr &&
        std::string_view(scope) == "password-isolation") {
      requirePasswordAttemptIsolation(*engine, fixtureDirectory);
      alarm(0);
      std::_Exit(0);
    }

    requireRendererFixtureCoverage(fixtureDirectory);
    for (const auto& fixture : kUnencryptedFixtures) {
      const auto path = fixtureDirectory / fixture.name;
      const auto originalBytes = fileBytes(path);
      requireOpen(*engine, path, fixture.kind, std::nullopt, true);
      require(fileBytes(path) == originalBytes,
              "Bridge rendering mutated source bytes for " + path.filename().string());
      std::cout << "VERIFIED|" << fixture.name << '\n' << std::flush;
    }
    requireHiddenPart(
        *engine, fixtureDirectory / "spreadsheet-hidden.xlsx",
        DocumentKind::spreadsheet);
    requireHiddenPart(
        *engine, fixtureDirectory / "presentation-hidden.pptx",
        DocumentKind::presentation);
    requireSpeakerNotes(
        *engine, fixtureDirectory / "presentation-hidden.pptx");
    requireSimultaneousDocumentIsolation(*engine, fixtureDirectory);
    requireRepeatedOpenClose(*engine, fixtureDirectory);

    for (const auto& fixture : kEncryptedFixtures) {
      const auto path = fixtureDirectory / fixture.name;
      requireEncryptedOpen(*engine, path, fixture.kind, fixture.password);
      std::cout << "VERIFIED|" << fixture.name << '\n' << std::flush;
    }
    if constexpr (NFV_HOST_BRIDGE_USES_COKIT == 1) {
      requirePasswordAttemptIsolation(*engine, fixtureDirectory);
    }

    std::size_t externalEncryptedFixtureCount = 0U;
    if (const char* externalDirectoryValue =
            std::getenv("NFV_EXTERNAL_ENCRYPTED_PPT_DIRECTORY");
        externalDirectoryValue != nullptr && externalDirectoryValue[0] != '\0') {
      externalEncryptedFixtureCount = requireExternalEncryptedPresentations(
          *engine, fixtureDirectory.parent_path());
    }

    const auto adversarialDirectory = fixtureDirectory.parent_path() / "adversarial";
    std::filesystem::create_directories(adversarialDirectory);

    const auto misleadingPath = adversarialDirectory / "misleading-encrypted.xlsx";
    const auto encryptedDocxBytes = fileBytes(fixtureDirectory / "document-password.docx");
    writeFile(misleadingPath, encryptedDocxBytes);
    auto misleadingPasswordless = engine->open({fileUrl(misleadingPath), std::nullopt});
    require(!misleadingPasswordless.ready() &&
                misleadingPasswordless.error.code == ErrorCode::passwordRequired,
            "Misleading encrypted OOXML did not request its intrinsic password");
    auto misleadingEmptyPassword = engine->open({fileUrl(misleadingPath), bytes("")});
    require(!misleadingEmptyPassword.ready() &&
                misleadingEmptyPassword.error.code == ErrorCode::passwordRejected,
            "Misleading encrypted OOXML did not reject an explicit empty password");
    auto misleadingRejected = engine->open({fileUrl(misleadingPath), bytes("definitely-wrong")});
    require(!misleadingRejected.ready() &&
                misleadingRejected.error.code == ErrorCode::passwordRejected,
            "Misleading encrypted OOXML did not reject an incorrect password");
    requireOpen(*engine, misleadingPath, DocumentKind::text, bytes("nitro-viewer"), true);
    require(fileBytes(misleadingPath) == encryptedDocxBytes,
            "Misleading encrypted OOXML source bytes changed");

    // Desktop LibreOfficeKit's trimMemory requires its application event loop.
    // Mobile COKit memory-pressure behavior is covered by platform/device tests.
    std::cout << "LibreOfficeKit bridge integration verified "
              << (kUnencryptedFixtures.size() + kEncryptedFixtures.size() + 2U +
                  externalEncryptedFixtureCount)
              << " renderer-backed fixtures, simultaneous document isolation, "
              << "50 open/render/close cycles per Writer/Calc/Impress family, "
              << "and misleading encrypted input.\n" << std::flush;
    alarm(0);
  } catch (const std::exception& exception) {
    std::cerr << "FAIL: " << exception.what() << '\n' << std::flush;
    std::_Exit(1);
  }
  std::_Exit(0);
}
