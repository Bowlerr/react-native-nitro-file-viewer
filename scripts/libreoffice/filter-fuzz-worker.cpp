#include "../../cpp/libreoffice/NitroLibreOfficeKitBridge.hpp"
#include "../../cpp/libreoffice/NitroLibreOfficeKitParsing.hpp"

#include <algorithm>
#include <cerrno>
#include <chrono>
#include <csignal>
#include <cstdint>
#include <cstdlib>
#include <filesystem>
#include <iostream>
#include <limits>
#include <optional>
#include <string>
#include <thread>
#include <vector>

#include <sys/resource.h>
#include <unistd.h>

#if defined(__APPLE__)
#include <mach/mach.h>
#endif

using margelo::nitro::fileviewer::libreoffice::Engine;
using margelo::nitro::fileviewer::libreoffice::EngineConfig;
using margelo::nitro::fileviewer::libreoffice::Error;
using margelo::nitro::fileviewer::libreoffice::ErrorCode;
using margelo::nitro::fileviewer::libreoffice::OpenRequest;
using margelo::nitro::fileviewer::libreoffice::Tile;
using margelo::nitro::fileviewer::libreoffice::TileRequest;
namespace parsing = margelo::nitro::fileviewer::libreoffice::detail;

namespace {

constexpr int kHarnessFailure = 70;
constexpr std::size_t kMaximumPasswordBytes = 4096;
constexpr parsing::OfficePreflightLimits kProductionPreflightLimits{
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

void timeoutHandler(int) {
  constexpr char message[] = "FILTER_FUZZ_WORKER_TIMEOUT\n";
  (void)::write(STDERR_FILENO, message, sizeof(message) - 1U);
  ::_exit(124);
}

bool parsePositiveLimit(const char* value, rlim_t& output) {
  if (value == nullptr || *value == '\0' || *value == '-') {
    return false;
  }
  char* end = nullptr;
  errno = 0;
  const auto parsed = std::strtoull(value, &end, 10);
  if (errno != 0 || end == value || *end != '\0' || parsed == 0 ||
      parsed > std::numeric_limits<rlim_t>::max()) {
    return false;
  }
  output = static_cast<rlim_t>(parsed);
  return true;
}

bool applyLimit(int resource, rlim_t value, const char* name) {
  const rlimit limit{value, value};
  if (::setrlimit(resource, &limit) == 0) {
    return true;
  }
  std::cerr << "FILTER_FUZZ_WORKER_LIMIT_FAILURE|" << name << '|'
            << errno << '\n';
  return false;
}

std::string fileUrl(const std::filesystem::path& path) {
  return "file://" + std::filesystem::absolute(path).string();
}

void erase(std::string& value) noexcept {
  volatile char* bytes = value.data();
  for (std::size_t index = 0; index < value.size(); ++index) {
    bytes[index] = 0;
  }
  value.clear();
}

bool isHarnessError(ErrorCode code) {
  return code == ErrorCode::engineUnavailable ||
      code == ErrorCode::invalidConfiguration;
}

#if defined(__APPLE__)
void startResidentMemoryWatchdog(std::uint64_t maximumBytes) {
  std::thread([maximumBytes]() {
    while (true) {
      mach_task_basic_info_data_t info{};
      mach_msg_type_number_t count = MACH_TASK_BASIC_INFO_COUNT;
      const auto result = task_info(
          mach_task_self(), MACH_TASK_BASIC_INFO,
          reinterpret_cast<task_info_t>(&info), &count);
      if (result != KERN_SUCCESS) {
        constexpr char message[] = "FILTER_FUZZ_WORKER_MEMORY_PROBE_FAILURE\n";
        (void)::write(STDERR_FILENO, message, sizeof(message) - 1U);
        ::_exit(kHarnessFailure);
      }
      if (static_cast<std::uint64_t>(info.resident_size) > maximumBytes) {
        constexpr char message[] = "FILTER_FUZZ_WORKER_MEMORY_LIMIT_EXCEEDED\n";
        (void)::write(STDERR_FILENO, message, sizeof(message) - 1U);
        ::_exit(125);
      }
      std::this_thread::sleep_for(std::chrono::milliseconds(50));
    }
  }).detach();
}
#endif

}  // namespace

int main(int argc, char** argv) {
  if (argc != 7) {
    std::cerr
        << "usage: libreoffice-filter-fuzz-worker INSTALL_PATH PROFILE_URL "
           "INPUT_PATH CPU_SECONDS ADDRESS_BYTES PASSWORD_STDIN\n";
    return 64;
  }

  rlim_t cpuSeconds = 0;
  rlim_t addressBytes = 0;
  if (!parsePositiveLimit(argv[4], cpuSeconds) ||
      !parsePositiveLimit(argv[5], addressBytes) ||
      (std::string(argv[6]) != "0" && std::string(argv[6]) != "1")) {
    std::cerr << "FILTER_FUZZ_WORKER_INVALID_LIMITS\n";
    return 64;
  }

  const bool addressLimitReady =
#if defined(__APPLE__)
      true;  // The parent enforces a process-group RSS ceiling on Darwin.
#else
      applyLimit(RLIMIT_AS, addressBytes, "address-space");
#endif
  if (!applyLimit(RLIMIT_CPU, cpuSeconds, "cpu") || !addressLimitReady ||
      !applyLimit(RLIMIT_FSIZE, 64U * 1024U * 1024U, "file-size") ||
      !applyLimit(RLIMIT_NOFILE, 256U, "file-descriptors") ||
      !applyLimit(RLIMIT_CORE, 0U, "core")) {
    std::cerr << "FILTER_FUZZ_WORKER_RESOURCE_LIMIT_FAILURE\n";
    return kHarnessFailure;
  }
#if defined(__APPLE__)
  startResidentMemoryWatchdog(static_cast<std::uint64_t>(addressBytes));
#endif

  std::signal(SIGALRM, timeoutHandler);
  alarm(static_cast<unsigned int>(std::min<rlim_t>(cpuSeconds * 2U, 60U)));

  // Match the mobile providers' production boundary: malformed ZIP-based
  // Office containers are rejected before they can enter LibreOfficeKit.
  const auto preflight = parsing::preflightOfficeContainer(
      std::filesystem::path(argv[3]), kProductionPreflightLimits);
  if (!preflight.allowed()) {
    std::cout << "FILTER_PREFLIGHT_REJECTED|"
              << static_cast<int>(preflight.code) << '\n';
    std::cout.flush();
    ::_exit(EXIT_SUCCESS);
  }

  std::optional<std::vector<char>> password;
  if (std::string(argv[6]) == "1") {
    std::string suppliedPassword;
    if (!std::getline(std::cin, suppliedPassword) ||
        suppliedPassword.size() > kMaximumPasswordBytes) {
      erase(suppliedPassword);
      std::cerr << "FILTER_FUZZ_WORKER_INVALID_PASSWORD_INPUT\n";
      return 64;
    }
    password.emplace(suppliedPassword.begin(), suppliedPassword.end());
    erase(suppliedPassword);
  }

  Error createError;
  auto engine = Engine::create(
      EngineConfig{
          .installPath = argv[1],
          .userProfileUrl = argv[2],
          .maxTileBytes = 4U * 1024U * 1024U,
      },
      createError);
  if (engine == nullptr) {
    std::cerr << "FILTER_FUZZ_WORKER_ENGINE_FAILURE|"
              << static_cast<int>(createError.code) << '|' << createError.message
              << '\n';
    return kHarnessFailure;
  }

  auto result = engine->open(OpenRequest{
      .fileUrl = fileUrl(argv[3]),
      .password = std::move(password),
      .maxWorksheetCount = 256,
      .maxRowCount = 1'048'576,
      .maxColumnCount = 16'384,
  });
  if (!result.ready()) {
    if (isHarnessError(result.error.code)) {
      std::cerr << "FILTER_FUZZ_WORKER_OPEN_HARNESS_FAILURE|"
                << static_cast<int>(result.error.code) << '|'
                << result.error.message << '\n';
      return kHarnessFailure;
    }
    std::cout << "FILTER_REJECTED|" << static_cast<int>(result.error.code)
              << '\n';
    engine.reset();
    std::cout.flush();
    ::_exit(EXIT_SUCCESS);
  }

  const auto info = result.document->info();
  if (info.partCount > 0 && info.widthTwips > 0 && info.heightTwips > 0) {
    Tile tile;
    const TileRequest request{
        .part = std::max(0, info.currentPart),
        .pixelWidth = 32,
        .pixelHeight = 32,
        .xTwips = 0,
        .yTwips = 0,
        .widthTwips = static_cast<int>(
            std::min<std::int64_t>(info.widthTwips, 1920)),
        .heightTwips = static_cast<int>(
            std::min<std::int64_t>(info.heightTwips, 1920)),
    };
    const auto renderError = result.document->renderTile(request, tile);
    if (isHarnessError(renderError.code)) {
      std::cerr << "FILTER_FUZZ_WORKER_RENDER_HARNESS_FAILURE|"
                << static_cast<int>(renderError.code) << '|'
                << renderError.message << '\n';
      return kHarnessFailure;
    }
  }

  std::cout << "FILTER_OPENED\n";
  result.document.reset();
  engine.reset();
  std::cout.flush();
  ::_exit(EXIT_SUCCESS);
}
