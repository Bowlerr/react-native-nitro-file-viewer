#include <algorithm>
#include <array>
#include <cassert>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <iterator>
#include <random>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>

#include <unistd.h>

extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t *data,
                                      std::size_t size);

namespace {

constexpr std::size_t kMaximumGuards = 65536;
std::array<std::uint8_t, kMaximumGuards> covered{};
std::uint32_t guardCount = 0;
std::size_t coveredCount = 0;

std::vector<std::uint8_t> readFile(const std::filesystem::path &path) {
  std::ifstream input(path, std::ios::binary);
  return {std::istreambuf_iterator<char>(input),
          std::istreambuf_iterator<char>()};
}

void writeFile(const std::filesystem::path &path,
               const std::vector<std::uint8_t> &bytes) {
  std::ofstream output(path, std::ios::binary | std::ios::trunc);
  output.write(reinterpret_cast<const char *>(bytes.data()),
               static_cast<std::streamsize>(bytes.size()));
  if (!output)
    throw std::runtime_error("failed to persist fuzz input");
}

std::uint64_t inputHash(const std::vector<std::uint8_t> &bytes) {
  std::uint64_t hash = 1469598103934665603ULL;
  for (const auto byte : bytes) {
    hash ^= byte;
    hash *= 1099511628211ULL;
  }
  return hash;
}

std::vector<std::uint8_t>
mutate(const std::vector<std::vector<std::uint8_t>> &corpus,
       std::mt19937_64 &random) {
  auto candidate = corpus[static_cast<std::size_t>(random() % corpus.size())];
  if (candidate.empty())
    candidate.push_back(0);
  switch (random() % 7U) {
  case 0:
    candidate[static_cast<std::size_t>(random() % candidate.size())] ^=
        static_cast<std::uint8_t>(1U << (random() % 8U));
    break;
  case 1:
    if (candidate.size() < 8192) {
      candidate.insert(
          candidate.begin() +
              static_cast<std::ptrdiff_t>(random() % (candidate.size() + 1)),
          static_cast<std::uint8_t>(random()));
    }
    break;
  case 2:
    if (candidate.size() > 1) {
      candidate.erase(candidate.begin() +
                      static_cast<std::ptrdiff_t>(random() % candidate.size()));
    }
    break;
  case 3:
    candidate[static_cast<std::size_t>(random() % candidate.size())] =
        static_cast<std::uint8_t>(random());
    break;
  case 4:
    candidate.resize(1 + static_cast<std::size_t>(random() % candidate.size()));
    break;
  case 5: {
    const auto &donor =
        corpus[static_cast<std::size_t>(random() % corpus.size())];
    if (!donor.empty() && candidate.size() < 8192) {
      const auto available =
          std::min<std::size_t>(donor.size(), 8192 - candidate.size());
      const auto length = 1 + static_cast<std::size_t>(random() % available);
      const auto start =
          static_cast<std::size_t>(random() % (donor.size() - length + 1));
      candidate.insert(
          candidate.end(), donor.begin() + static_cast<std::ptrdiff_t>(start),
          donor.begin() + static_cast<std::ptrdiff_t>(start + length));
    }
    break;
  }
  case 6:
    candidate[0] = static_cast<std::uint8_t>(random());
    break;
  }
  return candidate;
}

} // namespace

extern "C" __attribute__((no_sanitize("coverage"))) void
__sanitizer_cov_trace_pc_guard_init(std::uint32_t *start, std::uint32_t *stop) {
  if (start == stop || *start != 0)
    return;
  for (auto *guard = start; guard < stop; ++guard) {
    if (guardCount + 1 >= kMaximumGuards)
      std::abort();
    *guard = ++guardCount;
  }
}

extern "C" __attribute__((no_sanitize("coverage"))) void
__sanitizer_cov_trace_pc_guard(std::uint32_t *guard) {
  const auto identifier = *guard;
  if (identifier != 0 && covered[identifier] == 0) {
    covered[identifier] = 1;
    ++coveredCount;
  }
}

int main(int argumentCount, char **arguments) {
  if (argumentCount != 5) {
    std::cerr
        << "usage: bridge-fuzz-runner <corpus-dir> <artifact-dir> <runs> "
           "<minimum-duration-seconds>\n";
    return 64;
  }
  const auto corpusDirectory = std::filesystem::path(arguments[1]);
  const auto artifactDirectory = std::filesystem::path(arguments[2]);
  const auto runs = std::stoull(arguments[3]);
  const auto minimumDurationSeconds = std::stoull(arguments[4]);
  std::filesystem::create_directories(artifactDirectory);
  std::vector<std::vector<std::uint8_t>> corpus;
  std::vector<std::filesystem::path> seedPaths;
  for (const auto &entry :
       std::filesystem::directory_iterator(corpusDirectory)) {
    if (entry.is_regular_file())
      seedPaths.push_back(entry.path());
  }
  std::sort(seedPaths.begin(), seedPaths.end(),
            [](const auto &left, const auto &right) {
              return left.generic_u8string() < right.generic_u8string();
            });
  for (const auto &path : seedPaths) {
    auto bytes = readFile(path);
    if (bytes.empty() || bytes.size() > 8192)
      throw std::runtime_error("bridge fuzz seed violates the size contract");
    corpus.push_back(std::move(bytes));
  }
  if (corpus.empty())
    throw std::runtime_error("bridge fuzz corpus is empty");
  const auto currentInput =
      artifactDirectory /
      ("current-input-" +
       std::to_string(static_cast<unsigned long long>(::getpid())));
  const auto execute = [&](const std::vector<std::uint8_t> &input) {
    writeFile(currentInput, input);
    const auto before = coveredCount;
    LLVMFuzzerTestOneInput(input.data(), input.size());
    std::filesystem::remove(currentInput);
    return coveredCount > before;
  };
  for (const auto &seed : corpus)
    execute(seed);
  const auto initialCoverage = coveredCount;
  std::mt19937_64 random(1313232458ULL);
  std::size_t novelInputs = 0;
  std::size_t executedMutations = 0;
  const auto started = std::chrono::steady_clock::now();
  while (executedMutations < runs ||
         (minimumDurationSeconds > 0 &&
          std::chrono::steady_clock::now() - started <
              std::chrono::seconds(minimumDurationSeconds))) {
    auto candidate = mutate(corpus, random);
    if (execute(candidate)) {
      ++novelInputs;
      std::ostringstream name;
      name << "coverage-" << std::hex << std::setw(16) << std::setfill('0')
           << inputHash(candidate);
      writeFile(artifactDirectory / name.str(), candidate);
      corpus.push_back(std::move(candidate));
    }
    ++executedMutations;
  }
  const auto elapsed = std::chrono::duration<double>(
                           std::chrono::steady_clock::now() - started)
                           .count();
  std::cout << "Bridge fuzz coverage: " << initialCoverage << " -> "
            << coveredCount << "/" << guardCount << " counters; retained "
            << novelInputs << " new inputs from " << executedMutations
            << " mutations; elapsed " << std::fixed << std::setprecision(3)
            << elapsed << " seconds\n";
  if (initialCoverage == 0 || novelInputs == 0) {
    std::cerr
        << "bridge fuzzing did not execute or expand production coverage\n";
    return 1;
  }
  return 0;
}
