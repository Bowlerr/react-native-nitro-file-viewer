#include "NitroLegacyPptCrypto.hpp"

#include <algorithm>
#include <array>
#include <cerrno>
#include <chrono>
#include <cstring>
#include <fcntl.h>
#include <fstream>
#include <functional>
#include <limits>
#include <map>
#include <set>
#include <stdexcept>
#include <string>
#include <string_view>
#include <system_error>
#include <unistd.h>
#include <utility>
#include <vector>

#include <sys/stat.h>

namespace margelo::nitro::fileviewer::libreoffice::detail {

namespace {

using Clock = std::chrono::steady_clock;

constexpr std::array<std::uint8_t, 8> kCompoundFileSignature{
    0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1};
constexpr std::uint32_t kFreeSector = 0xffffffffU;
constexpr std::uint32_t kEndOfChain = 0xfffffffeU;
constexpr std::uint32_t kFatSector = 0xfffffffdU;
constexpr std::uint32_t kDifatSector = 0xfffffffcU;
constexpr std::uint32_t kMaximumPptEncryptionRecordBytes = 64U * 1024U;
constexpr std::uint32_t kMaximumPptPersistDirectoryBytes = 16U * 1024U * 1024U;
constexpr std::size_t kMaximumPptPersistObjects = 262'144U;
constexpr std::size_t kMaximumPptUserEdits = 4'096U;
constexpr std::size_t kCopyBufferBytes = 64U * 1024U;
constexpr std::uint32_t kUnencryptedCurrentUserToken = 0xe391c05fU;
constexpr std::uint32_t kEncryptedCurrentUserToken = 0xf3d1c4dfU;
constexpr std::uint16_t kUserEditRecordType = 4085U;
constexpr std::uint16_t kPersistDirectoryFullRecordType = 6001U;
constexpr std::uint16_t kPersistDirectoryIncrementalRecordType = 6002U;
constexpr std::uint16_t kEncryptionRecordType = 12052U;

class CorruptedContainer final : public std::runtime_error {
 public:
  CorruptedContainer() : std::runtime_error("corrupted legacy PowerPoint") {}
};

class InputOutputFailure final : public std::runtime_error {
 public:
  InputOutputFailure() : std::runtime_error("legacy PowerPoint I/O failure") {}
};

class ProcessingTimeout final : public std::runtime_error {
 public:
  ProcessingTimeout() : std::runtime_error("legacy PowerPoint processing timed out") {}
};

class SourceLimitExceeded final : public std::runtime_error {
 public:
  SourceLimitExceeded()
      : std::runtime_error("legacy PowerPoint source limit exceeded") {}
};

class UnsupportedEncryption final : public std::runtime_error {
 public:
  UnsupportedEncryption() : std::runtime_error("unsupported legacy PowerPoint encryption") {}
};

class UnsupportedDocumentSecurity final : public std::runtime_error {
 public:
  UnsupportedDocumentSecurity()
      : std::runtime_error("unsupported document rights management") {}
};

void requireContainer(bool condition) {
  if (!condition) {
    throw CorruptedContainer();
  }
}

std::uint16_t little16(std::span<const std::uint8_t> bytes,
                       std::size_t offset) {
  requireContainer(offset <= bytes.size() && bytes.size() - offset >= 2U);
  return static_cast<std::uint16_t>(bytes[offset]) |
         static_cast<std::uint16_t>(bytes[offset + 1U]) << 8U;
}

std::uint32_t little32(std::span<const std::uint8_t> bytes,
                       std::size_t offset) {
  requireContainer(offset <= bytes.size() && bytes.size() - offset >= 4U);
  return static_cast<std::uint32_t>(bytes[offset]) |
         static_cast<std::uint32_t>(bytes[offset + 1U]) << 8U |
         static_cast<std::uint32_t>(bytes[offset + 2U]) << 16U |
         static_cast<std::uint32_t>(bytes[offset + 3U]) << 24U;
}

std::uint64_t little64(std::span<const std::uint8_t> bytes,
                       std::size_t offset) {
  return static_cast<std::uint64_t>(little32(bytes, offset)) |
         static_cast<std::uint64_t>(little32(bytes, offset + 4U)) << 32U;
}

void putLittle32(std::span<std::uint8_t> bytes,
                 std::size_t offset,
                 std::uint32_t value) {
  requireContainer(offset <= bytes.size() && bytes.size() - offset >= 4U);
  bytes[offset] = static_cast<std::uint8_t>(value);
  bytes[offset + 1U] = static_cast<std::uint8_t>(value >> 8U);
  bytes[offset + 2U] = static_cast<std::uint8_t>(value >> 16U);
  bytes[offset + 3U] = static_cast<std::uint8_t>(value >> 24U);
}

void putLittle16(std::span<std::uint8_t> bytes,
                 std::size_t offset,
                 std::uint16_t value) {
  requireContainer(offset <= bytes.size() && bytes.size() - offset >= 2U);
  bytes[offset] = static_cast<std::uint8_t>(value);
  bytes[offset + 1U] = static_cast<std::uint8_t>(value >> 8U);
}

void putLittle64(std::span<std::uint8_t> bytes,
                 std::size_t offset,
                 std::uint64_t value) {
  requireContainer(offset <= bytes.size() && bytes.size() - offset >= 8U);
  putLittle32(bytes, offset, static_cast<std::uint32_t>(value));
  putLittle32(bytes, offset + 4U, static_cast<std::uint32_t>(value >> 32U));
}

bool checkedAdd(std::uint64_t left,
                std::uint64_t right,
                std::uint64_t& output) {
  if (right > std::numeric_limits<std::uint64_t>::max() - left) {
    return false;
  }
  output = left + right;
  return true;
}

void wipe(std::span<std::uint8_t> bytes) noexcept {
  volatile std::uint8_t* cursor = bytes.data();
  for (std::size_t index = 0; index < bytes.size(); ++index) {
    cursor[index] = 0;
  }
}

class WipeOnExit final {
 public:
  explicit WipeOnExit(std::span<std::uint8_t> bytes) noexcept
      : bytes_(bytes) {}
  WipeOnExit(const WipeOnExit&) = delete;
  WipeOnExit& operator=(const WipeOnExit&) = delete;
  ~WipeOnExit() { wipe(bytes_); }

 private:
  std::span<std::uint8_t> bytes_;
};

class Deadline final {
 public:
  explicit Deadline(std::uint32_t milliseconds)
      : started_(Clock::now()), milliseconds_(milliseconds) {}

  void check() const {
    if (milliseconds_ == 0U ||
        std::chrono::duration_cast<std::chrono::milliseconds>(
            Clock::now() - started_).count() > milliseconds_) {
      throw ProcessingTimeout();
    }
  }

 private:
  Clock::time_point started_;
  std::uint32_t milliseconds_;
};

struct StreamEntry {
  std::u16string name;
  std::uint32_t startSector{kEndOfChain};
  std::uint64_t size{0};
  bool mini{false};
  std::vector<std::uint32_t> chain;
  std::size_t directoryIndex{0U};
};

class CompoundFile final {
 public:
  CompoundFile(const std::filesystem::path& path,
               std::uint64_t maximumBytes,
               const Deadline& deadline)
      : input_(path, std::ios::binary), deadline_(deadline) {
    if (!input_) {
      throw InputOutputFailure();
    }
    std::error_code sizeError;
    fileSize_ = std::filesystem::file_size(path, sizeError);
    if (sizeError || fileSize_ < 512U) {
      throw CorruptedContainer();
    }
    if (fileSize_ > maximumBytes) {
      throw SourceLimitExceeded();
    }

    std::array<std::uint8_t, 512> header{};
    readPhysical(0U, header);
    requireContainer(std::equal(
        kCompoundFileSignature.begin(), kCompoundFileSignature.end(),
        header.begin()));
    requireContainer(little16(header, 28U) == 0xfffeU);
    const auto majorVersion = little16(header, 26U);
    const auto sectorShift = little16(header, 30U);
    const auto miniSectorShift = little16(header, 32U);
    requireContainer(
        (majorVersion == 3U && sectorShift == 9U) ||
        (majorVersion == 4U && sectorShift == 12U));
    requireContainer(miniSectorShift == 6U);
    majorVersion_ = majorVersion;
    sectorSize_ = std::uint64_t{1U} << sectorShift;
    miniSectorSize_ = std::uint64_t{1U} << miniSectorShift;
    requireContainer(fileSize_ >= sectorSize_ &&
                     fileSize_ % sectorSize_ == 0U);
    sectorCount_ = fileSize_ / sectorSize_ - 1U;
    requireContainer(sectorCount_ > 0U &&
                     sectorCount_ <= std::numeric_limits<std::uint32_t>::max());

    const auto directorySectorCount = little32(header, 40U);
    const auto fatSectorCount = little32(header, 44U);
    firstDirectorySector_ = little32(header, 48U);
    miniStreamCutoff_ = little32(header, 56U);
    const auto firstMiniFatSector = little32(header, 60U);
    const auto miniFatSectorCount = little32(header, 64U);
    const auto firstDifatSector = little32(header, 68U);
    const auto difatSectorCount = little32(header, 72U);
    requireContainer(
        miniStreamCutoff_ == 4096U && fatSectorCount > 0U &&
        fatSectorCount <= sectorCount_ &&
        miniFatSectorCount <= sectorCount_ &&
        difatSectorCount <= sectorCount_ &&
        (majorVersion_ == 3U ? directorySectorCount == 0U
                            : directorySectorCount > 0U &&
                                  directorySectorCount <= sectorCount_));

    fatSectorIds_.reserve(fatSectorCount);
    for (std::size_t offset = 76U; offset < header.size(); offset += 4U) {
      const auto sector = little32(header, offset);
      if (sector != kFreeSector) {
        requireContainer(fatSectorIds_.size() < fatSectorCount);
        fatSectorIds_.push_back(sector);
      }
    }

    std::set<std::uint32_t> visitedDifat;
    auto difatSector = firstDifatSector;
    for (std::uint32_t index = 0; index < difatSectorCount; ++index) {
      deadline_.check();
      requireContainer(
          difatSector < sectorCount_ && visitedDifat.insert(difatSector).second);
      auto bytes = readSector(difatSector);
      const auto entriesPerSector = sectorSize_ / 4U - 1U;
      for (std::uint64_t entry = 0; entry < entriesPerSector; ++entry) {
        const auto sector = little32(bytes, static_cast<std::size_t>(entry * 4U));
        if (sector != kFreeSector) {
          requireContainer(fatSectorIds_.size() < fatSectorCount);
          fatSectorIds_.push_back(sector);
        }
      }
      difatSector = little32(bytes, bytes.size() - 4U);
    }
    requireContainer(
        (difatSectorCount == 0U && firstDifatSector == kEndOfChain) ||
        (difatSectorCount > 0U && difatSector == kEndOfChain));
    requireContainer(fatSectorIds_.size() == fatSectorCount);

    std::set<std::uint32_t> uniqueFatSectors;
    const auto fatEntriesPerSector = sectorSize_ / 4U;
    // Producers can retain surplus FAT sectors. Coverage is a minimum, not
    // an upper bound; retain only entries for actual physical sectors so
    // surplus tables cannot enlarge the in-memory allocation map.
    requireContainer(
        fatSectorCount >=
        (sectorCount_ + fatEntriesPerSector - 1U) / fatEntriesPerSector &&
        sectorCount_ <= fat_.max_size());
    fat_.reserve(static_cast<std::size_t>(sectorCount_));
    for (const auto sector : fatSectorIds_) {
      deadline_.check();
      requireContainer(
          sector < sectorCount_ && uniqueFatSectors.insert(sector).second);
      const auto bytes = readSector(sector);
      for (std::size_t offset = 0; offset < bytes.size(); offset += 4U) {
        const auto entry = little32(bytes, offset);
        if (fat_.size() < sectorCount_) {
          fat_.push_back(entry);
        } else {
          // MS-CFB 2.3: entries past EOF must be FREESECT. Still inspect
          // every listed table, including wholly redundant FAT sectors.
          requireContainer(entry == kFreeSector);
        }
      }
    }
    requireContainer(fat_.size() == sectorCount_);

    directoryChain_ = chain(firstDirectorySector_, fat_, sectorCount_);
    if (majorVersion_ == 4U) {
      requireContainer(directoryChain_.size() == directorySectorCount);
    }
    auto directoryBytes = readMainChain(directoryChain_);
    requireContainer(directoryBytes.size() % 128U == 0U);

    std::optional<StreamEntry> root;
    for (std::size_t offset = 0; offset < directoryBytes.size(); offset += 128U) {
      deadline_.check();
      const auto entry = std::span<const std::uint8_t>(directoryBytes).subspan(
          offset, 128U);
      const auto type = entry[66U];
      if (type != 2U && type != 5U) {
        continue;
      }
      const auto nameLength = little16(entry, 64U);
      requireContainer(nameLength >= 2U && nameLength <= 64U &&
                       nameLength % 2U == 0U);
      std::u16string name;
      name.reserve(nameLength / 2U - 1U);
      for (std::size_t index = 0; index + 2U < nameLength; index += 2U) {
        const auto codeUnit = little16(entry, index);
        requireContainer(codeUnit > 0U);
        name.push_back(static_cast<char16_t>(codeUnit));
      }
      requireContainer(little16(entry, nameLength - 2U) == 0U);
      auto size = little64(entry, 120U);
      if (majorVersion_ == 3U) {
        requireContainer((size >> 32U) == 0U);
        size &= 0xffffffffU;
      }
      StreamEntry parsed{
          std::move(name), little32(entry, 116U), size, false, {},
          offset / 128U};
      if (type == 5U) {
        requireContainer(!root.has_value());
        root = std::move(parsed);
      } else {
        directoryEntries_.push_back(std::move(parsed));
      }
    }
    requireContainer(root.has_value() && root->directoryIndex == 0U);
    // Inspect actual root/path ownership, not flattened stream names or payload
    // text. Excluded DRM must stop before leaf-chain materialization, password
    // handling, temporary output, or any LibreOffice provider can run.
    if (hasExcludedDocumentSecurity(directoryBytes, root->directoryIndex)) {
      throw UnsupportedDocumentSecurity();
    }
    root_ = std::move(*root);
    requireContainer(root_.size <= fileSize_);
    root_.chain = sizedChain(
        root_.startSector, root_.size, sectorSize_, fat_, sectorCount_);

    std::vector<std::uint32_t> miniFatChain;
    if (miniFatSectorCount > 0U) {
      miniFatChain = chain(firstMiniFatSector, fat_, sectorCount_);
      requireContainer(miniFatChain.size() == miniFatSectorCount);
      auto miniFatBytes = readMainChain(miniFatChain);
      miniFat_.reserve(miniFatBytes.size() / 4U);
      for (std::size_t offset = 0; offset < miniFatBytes.size(); offset += 4U) {
        miniFat_.push_back(little32(miniFatBytes, offset));
      }
    } else {
      requireContainer(firstMiniFatSector == kEndOfChain);
    }

    for (auto& entry : directoryEntries_) {
      requireContainer(entry.size <= fileSize_);
      if (entry.size == 0U) {
        requireContainer(entry.startSector == kEndOfChain ||
                         entry.startSector == kFreeSector);
        continue;
      }
      entry.mini = entry.size < miniStreamCutoff_;
      if (entry.mini) {
        requireContainer(!miniFat_.empty() && root_.size > 0U);
        entry.chain = sizedChain(
            entry.startSector, entry.size, miniSectorSize_, miniFat_,
            (root_.size + miniSectorSize_ - 1U) / miniSectorSize_);
        for (const auto miniSector : entry.chain) {
          std::uint64_t miniOffset = 0;
          requireContainer(
              checkedAdd(0U, static_cast<std::uint64_t>(miniSector) *
                                  miniSectorSize_, miniOffset) &&
              miniOffset < root_.size);
        }
      } else {
        entry.chain = sizedChain(
            entry.startSector, entry.size, sectorSize_, fat_, sectorCount_);
      }
    }

    std::set<std::uint32_t> claimedMainSectors;
    const auto claimMainSectors = [&claimedMainSectors](const auto& sectors) {
      for (const auto sector : sectors) {
        requireContainer(claimedMainSectors.insert(sector).second);
      }
    };
    claimMainSectors(fatSectorIds_);
    claimMainSectors(visitedDifat);
    claimMainSectors(directoryChain_);
    claimMainSectors(miniFatChain);
    claimMainSectors(root_.chain);
    std::set<std::uint32_t> claimedMiniSectors;
    for (const auto& entry : directoryEntries_) {
      if (entry.mini) {
        for (const auto miniSector : entry.chain) {
          requireContainer(claimedMiniSectors.insert(miniSector).second);
        }
      } else {
        claimMainSectors(entry.chain);
      }
    }
  }

  [[nodiscard]] const StreamEntry* stream(std::string_view name) const {
    const auto iterator = std::find_if(
        directoryEntries_.begin(), directoryEntries_.end(),
        [name](const auto& entry) {
          return entry.name.size() == name.size() &&
              std::equal(
                  entry.name.begin(), entry.name.end(), name.begin(),
                  [](char16_t left, char right) {
                    return left == static_cast<unsigned char>(right);
                  });
        });
    return iterator == directoryEntries_.end() ? nullptr : &*iterator;
  }

  [[nodiscard]] std::vector<std::uint8_t> read(
      const StreamEntry& stream,
      std::uint64_t offset,
      std::size_t length) {
    std::uint64_t end = 0;
    requireContainer(checkedAdd(offset, length, end) && end <= stream.size);
    std::vector<std::uint8_t> output(length);
    read(stream, offset, output);
    return output;
  }

  void read(const StreamEntry& stream,
            std::uint64_t offset,
            std::span<std::uint8_t> output) {
    transfer(stream, offset, output, nullptr);
  }

  void write(std::fstream& output,
             const StreamEntry& stream,
             std::uint64_t offset,
             std::span<const std::uint8_t> input) {
    transfer(
        stream, offset, {},
        [&output, input](std::uint64_t physical,
                         std::size_t sourceOffset,
                         std::size_t count) {
          output.clear();
          output.seekp(static_cast<std::streamoff>(physical), std::ios::beg);
          if (!output) {
            throw InputOutputFailure();
          }
          output.write(
              reinterpret_cast<const char*>(input.data() + sourceOffset),
              static_cast<std::streamsize>(count));
          if (!output) {
            throw InputOutputFailure();
          }
        },
        input.size());
  }

  void read(std::fstream& input,
            const StreamEntry& stream,
            std::uint64_t offset,
            std::span<std::uint8_t> output) {
    transfer(
        stream, offset, {},
        [&input, output](std::uint64_t physical,
                         std::size_t destinationOffset,
                         std::size_t count) {
          input.clear();
          input.seekg(static_cast<std::streamoff>(physical), std::ios::beg);
          if (!input) {
            throw InputOutputFailure();
          }
          input.read(
              reinterpret_cast<char*>(output.data() + destinationOffset),
              static_cast<std::streamsize>(count));
          if (input.gcount() != static_cast<std::streamsize>(count)) {
            throw InputOutputFailure();
          }
        },
        output.size());
  }

  void resizeMainStream(std::fstream& output,
                        const StreamEntry& stream,
                        std::uint64_t newSize) {
    requireContainer(
        !stream.mini && newSize >= miniStreamCutoff_ &&
        newSize <= stream.size);
    const auto requiredUnits = static_cast<std::size_t>(
        (newSize + sectorSize_ - 1U) / sectorSize_);
    requireContainer(requiredUnits > 0U && requiredUnits <= stream.chain.size());

    zeroStreamRange(output, stream, newSize, stream.size - newSize);
    if (requiredUnits < stream.chain.size()) {
      writeFatEntry(output, stream.chain[requiredUnits - 1U], kEndOfChain);
      for (std::size_t index = requiredUnits; index < stream.chain.size(); ++index) {
        writeFatEntry(output, stream.chain[index], kFreeSector);
      }
    }

    std::array<std::uint8_t, 8> encodedSize{};
    putLittle64(encodedSize, 0U, newSize);
    writeDirectoryField(output, stream.directoryIndex, 120U, encodedSize);
  }

  void renameStreamPreservingOrder(std::fstream& output,
                                   const StreamEntry& stream,
                                   std::u16string_view replacement) {
    requireContainer(replacement.size() == stream.name.size());
    for (const auto& entry : directoryEntries_) {
      if (&entry == &stream) {
        continue;
      }
      const auto oldOrder = compareDirectoryNames(stream.name, entry.name);
      const auto newOrder = compareDirectoryNames(replacement, entry.name);
      requireContainer(newOrder != 0 && oldOrder == newOrder);
    }

    std::array<std::uint8_t, 64> encodedName{};
    requireContainer((replacement.size() + 1U) * 2U <= encodedName.size());
    for (std::size_t index = 0; index < replacement.size(); ++index) {
      putLittle16(
          encodedName, index * 2U,
          static_cast<std::uint16_t>(replacement[index]));
    }
    writeDirectoryField(output, stream.directoryIndex, 0U, encodedName);
  }

 private:
  using Writer = std::function<void(std::uint64_t, std::size_t, std::size_t)>;

  [[nodiscard]] bool hasExcludedDocumentSecurity(
      std::span<const std::uint8_t> directory, std::size_t rootIndex) const {
    deadline_.check();
    const auto count = directory.size() / 128U;
    requireContainer(rootIndex < count);
    // A directory ID has only one owner. Share visitation across the selected
    // sibling trees to reject cycles and cross-parent aliases without recursion.
    std::vector<bool> visited(count, false);
    visited[rootIndex] = true;
    std::vector<std::uint32_t> pending;
    struct Match {
      std::u16string_view name;
      std::uint8_t type;
      std::optional<std::uint32_t> id;
    };
    const auto visitChildren = [&](std::size_t parent, std::span<Match> matches) {
      const auto push = [&](std::uint32_t id) {
        if (id == kFreeSector) {
          return; // CFB NOSTREAM, not the sector-chain end sentinel.
        }
        requireContainer(id < count && !visited[id]);
        visited[id] = true;
        pending.push_back(id);
      };
      requireContainer(pending.empty());
      push(little32(directory, parent * 128U + 76U));
      while (!pending.empty()) {
        deadline_.check();
        const auto id = pending.back();
        pending.pop_back();
        const auto entry = directory.subspan(static_cast<std::size_t>(id) * 128U, 128U);
        const auto type = entry[66U];
        requireContainer(type == 1U || type == 2U);
        const auto nameBytes = little16(entry, 64U);
        requireContainer(nameBytes >= 2U && nameBytes <= 64U &&
                         nameBytes % 2U == 0U &&
                         little16(entry, nameBytes - 2U) == 0U);
        std::array<char16_t, 31> name{};
        const auto length = static_cast<std::size_t>(nameBytes / 2U - 1U);
        for (std::size_t index = 0; index < length; ++index) {
          name[index] = static_cast<char16_t>(little16(entry, index * 2U));
          requireContainer(name[index] != 0U);
        }
        for (auto& match : matches) {
          if (type == match.type && matchesExcludedDirectoryName(
                  std::u16string_view(name.data(), length), match.name)) {
            requireContainer(!match.id.has_value());
            match.id = id;
          }
        }
        push(little32(entry, 68U));
        push(little32(entry, 72U));
      }
      deadline_.check();
    };
    std::array<Match, 2> rootMatches{{
        {u"\011DRMContent", 2U, std::nullopt},
        {u"\006DataSpaces", 1U, std::nullopt},
    }};
    visitChildren(rootIndex, rootMatches);
    if (rootMatches[0].id) {
      return true;
    }
    if (!rootMatches[1].id) {
      return false;
    }
    std::array<Match, 1> information{{{u"DataSpaceInfo", 1U, std::nullopt}}};
    visitChildren(*rootMatches[1].id, information);
    if (!information[0].id) {
      return false;
    }
    std::array<Match, 1> descriptor{{{u"\011DRMDataSpace", 2U, std::nullopt}}};
    visitChildren(*information[0].id, descriptor);
    return descriptor[0].id.has_value();
  }

  static bool matchesExcludedDirectoryName(std::u16string_view actual,
                                           std::u16string_view expected) {
    if (actual.size() != expected.size()) {
      return false;
    }
    for (std::size_t index = 0; index < actual.size(); ++index) {
      // Sot uses Unicode uppercasing. These are the additional single-unit
      // uppercase equivalents of ASCII letters occurring in our fixed names.
      const auto unit = actual[index] == u'\u017f' ? u'S'
          : actual[index] == u'\u0131' ? u'I' : actual[index];
      if (foldedDirectoryCodeUnit(unit) !=
          foldedDirectoryCodeUnit(expected[index])) {
        return false;
      }
    }
    return true;
  }

  [[nodiscard]] std::uint64_t sectorOffset(std::uint32_t sector) const {
    requireContainer(sector < sectorCount_);
    return (static_cast<std::uint64_t>(sector) + 1U) * sectorSize_;
  }

  static char16_t foldedDirectoryCodeUnit(char16_t value) {
    if (value >= u'a' && value <= u'z') {
      return static_cast<char16_t>(value - u'a' + u'A');
    }
    return value;
  }

  static int compareDirectoryNames(std::u16string_view left,
                                   std::u16string_view right) {
    if (left.size() != right.size()) {
      return left.size() < right.size() ? -1 : 1;
    }
    for (std::size_t index = 0; index < left.size(); ++index) {
      const auto foldedLeft = foldedDirectoryCodeUnit(left[index]);
      const auto foldedRight = foldedDirectoryCodeUnit(right[index]);
      if (foldedLeft != foldedRight) {
        return foldedLeft < foldedRight ? -1 : 1;
      }
    }
    return 0;
  }

  void writePhysical(std::fstream& output,
                     std::uint64_t offset,
                     std::span<const std::uint8_t> bytes) {
    requireContainer(offset <= fileSize_ && bytes.size() <= fileSize_ - offset);
    output.clear();
    output.seekp(static_cast<std::streamoff>(offset), std::ios::beg);
    if (!output) {
      throw InputOutputFailure();
    }
    output.write(
        reinterpret_cast<const char*>(bytes.data()),
        static_cast<std::streamsize>(bytes.size()));
    if (!output) {
      throw InputOutputFailure();
    }
  }

  void writeDirectoryField(std::fstream& output,
                           std::size_t directoryIndex,
                           std::size_t fieldOffset,
                           std::span<const std::uint8_t> bytes) {
    requireContainer(
        fieldOffset <= 128U && bytes.size() <= 128U - fieldOffset);
    const auto logicalOffset = directoryIndex * 128U + fieldOffset;
    const auto chainIndex = logicalOffset / sectorSize_;
    const auto withinSector = logicalOffset % sectorSize_;
    requireContainer(
        chainIndex < directoryChain_.size() &&
        bytes.size() <= sectorSize_ - withinSector);
    writePhysical(
        output,
        sectorOffset(directoryChain_[chainIndex]) + withinSector,
        bytes);
  }

  void writeFatEntry(std::fstream& output,
                     std::uint32_t sector,
                     std::uint32_t value) {
    const auto entriesPerSector = sectorSize_ / 4U;
    const auto fatSectorIndex = sector / entriesPerSector;
    requireContainer(fatSectorIndex < fatSectorIds_.size());
    std::array<std::uint8_t, 4> encoded{};
    putLittle32(encoded, 0U, value);
    writePhysical(
        output,
        sectorOffset(fatSectorIds_[fatSectorIndex]) +
            (sector % entriesPerSector) * 4U,
        encoded);
  }

  void zeroStreamRange(std::fstream& output,
                       const StreamEntry& stream,
                       std::uint64_t offset,
                       std::uint64_t length) {
    std::array<std::uint8_t, kCopyBufferBytes> zeros{};
    std::uint64_t completed = 0U;
    while (completed < length) {
      deadline_.check();
      const auto count = static_cast<std::size_t>(std::min<std::uint64_t>(
          zeros.size(), length - completed));
      write(
          output, stream, offset + completed,
          std::span<const std::uint8_t>(zeros).first(count));
      completed += count;
    }
  }

  void readPhysical(std::uint64_t offset, std::span<std::uint8_t> output) {
    requireContainer(offset <= fileSize_ && output.size() <= fileSize_ - offset);
    input_.clear();
    input_.seekg(static_cast<std::streamoff>(offset), std::ios::beg);
    if (!input_) {
      throw InputOutputFailure();
    }
    input_.read(reinterpret_cast<char*>(output.data()),
                static_cast<std::streamsize>(output.size()));
    if (input_.gcount() != static_cast<std::streamsize>(output.size())) {
      throw InputOutputFailure();
    }
  }

  [[nodiscard]] std::vector<std::uint8_t> readSector(
      std::uint32_t sector) {
    std::vector<std::uint8_t> bytes(static_cast<std::size_t>(sectorSize_));
    readPhysical(sectorOffset(sector), bytes);
    return bytes;
  }

  [[nodiscard]] std::vector<std::uint32_t> chain(
      std::uint32_t first,
      const std::vector<std::uint32_t>& allocationTable,
      std::uint64_t maximumUnits) const {
    requireContainer(first < allocationTable.size());
    std::vector<std::uint32_t> result;
    std::set<std::uint32_t> visited;
    auto current = first;
    while (current != kEndOfChain) {
      deadline_.check();
      requireContainer(
          current < allocationTable.size() && current < maximumUnits &&
          current != kFreeSector && current != kFatSector &&
          current != kDifatSector && visited.insert(current).second);
      result.push_back(current);
      requireContainer(result.size() <= maximumUnits);
      current = allocationTable[current];
    }
    return result;
  }

  [[nodiscard]] std::vector<std::uint32_t> sizedChain(
      std::uint32_t first,
      std::uint64_t size,
      std::uint64_t unitSize,
      const std::vector<std::uint32_t>& allocationTable,
      std::uint64_t maximumUnits) const {
    requireContainer(size > 0U);
    auto result = chain(first, allocationTable, maximumUnits);
    const auto required = (size + unitSize - 1U) / unitSize;
    requireContainer(result.size() == required);
    return result;
  }

  [[nodiscard]] std::vector<std::uint8_t> readMainChain(
      const std::vector<std::uint32_t>& chain) {
    requireContainer(
        chain.size() <=
        std::numeric_limits<std::size_t>::max() /
            static_cast<std::size_t>(sectorSize_));
    std::vector<std::uint8_t> output(
        chain.size() * static_cast<std::size_t>(sectorSize_));
    for (std::size_t index = 0; index < chain.size(); ++index) {
      deadline_.check();
      readPhysical(
          sectorOffset(chain[index]),
          std::span<std::uint8_t>(output).subspan(
              index * static_cast<std::size_t>(sectorSize_),
              static_cast<std::size_t>(sectorSize_)));
    }
    return output;
  }

  [[nodiscard]] std::uint64_t physicalOffset(
      const StreamEntry& stream,
      std::uint64_t logicalOffset,
      std::uint64_t& available) const {
    if (!stream.mini) {
      const auto chainIndex = logicalOffset / sectorSize_;
      requireContainer(chainIndex < stream.chain.size());
      const auto within = logicalOffset % sectorSize_;
      available = sectorSize_ - within;
      return sectorOffset(stream.chain[static_cast<std::size_t>(chainIndex)]) +
             within;
    }

    const auto miniChainIndex = logicalOffset / miniSectorSize_;
    requireContainer(miniChainIndex < stream.chain.size());
    const auto withinMini = logicalOffset % miniSectorSize_;
    const auto rootLogical =
        static_cast<std::uint64_t>(
            stream.chain[static_cast<std::size_t>(miniChainIndex)]) *
            miniSectorSize_ +
        withinMini;
    requireContainer(rootLogical < root_.size);
    const auto rootChainIndex = rootLogical / sectorSize_;
    requireContainer(rootChainIndex < root_.chain.size());
    const auto withinRoot = rootLogical % sectorSize_;
    available = std::min(miniSectorSize_ - withinMini,
                         sectorSize_ - withinRoot);
    return sectorOffset(root_.chain[static_cast<std::size_t>(rootChainIndex)]) +
           withinRoot;
  }

  void transfer(const StreamEntry& stream,
                std::uint64_t offset,
                std::span<std::uint8_t> readOutput,
                const Writer& writer,
                std::size_t writeSize = 0U) {
    const auto total = writer ? writeSize : readOutput.size();
    std::uint64_t end = 0;
    requireContainer(checkedAdd(offset, total, end) && end <= stream.size);
    std::size_t completed = 0;
    while (completed < total) {
      deadline_.check();
      std::uint64_t available = 0;
      const auto physical = physicalOffset(
          stream, offset + static_cast<std::uint64_t>(completed), available);
      const auto count = static_cast<std::size_t>(std::min<std::uint64_t>(
          available, static_cast<std::uint64_t>(total - completed)));
      if (writer) {
        writer(physical, completed, count);
      } else {
        readPhysical(physical, readOutput.subspan(completed, count));
      }
      completed += count;
    }
  }

  std::ifstream input_;
  const Deadline& deadline_;
  std::uint16_t majorVersion_{0};
  std::uint64_t fileSize_{0};
  std::uint64_t sectorSize_{0};
  std::uint64_t miniSectorSize_{0};
  std::uint64_t sectorCount_{0};
  std::uint32_t firstDirectorySector_{kEndOfChain};
  std::uint32_t miniStreamCutoff_{0};
  std::vector<std::uint32_t> fat_;
  std::vector<std::uint32_t> fatSectorIds_;
  std::vector<std::uint32_t> directoryChain_;
  std::vector<std::uint32_t> miniFat_;
  StreamEntry root_;
  std::vector<StreamEntry> directoryEntries_;
};

class Sha1 final {
 public:
  Sha1() = default;

  void update(std::span<const std::uint8_t> bytes) {
    requireContainer(bytes.size() <=
                     std::numeric_limits<std::uint64_t>::max() / 8U -
                         bitCount_ / 8U);
    bitCount_ += static_cast<std::uint64_t>(bytes.size()) * 8U;
    for (const auto byte : bytes) {
      buffer_[bufferSize_++] = byte;
      if (bufferSize_ == buffer_.size()) {
        transform(buffer_);
        bufferSize_ = 0U;
      }
    }
  }

  [[nodiscard]] std::array<std::uint8_t, 20> finish() {
    const auto originalBitCount = bitCount_;
    const std::array<std::uint8_t, 1> marker{0x80U};
    update(marker);
    const std::array<std::uint8_t, 1> zero{0U};
    while (bufferSize_ != 56U) {
      update(zero);
    }
    std::array<std::uint8_t, 8> length{};
    for (std::size_t index = 0; index < length.size(); ++index) {
      length[length.size() - 1U - index] =
          static_cast<std::uint8_t>(originalBitCount >> (index * 8U));
    }
    update(length);

    std::array<std::uint8_t, 20> digest{};
    for (std::size_t word = 0; word < state_.size(); ++word) {
      digest[word * 4U] = static_cast<std::uint8_t>(state_[word] >> 24U);
      digest[word * 4U + 1U] = static_cast<std::uint8_t>(state_[word] >> 16U);
      digest[word * 4U + 2U] = static_cast<std::uint8_t>(state_[word] >> 8U);
      digest[word * 4U + 3U] = static_cast<std::uint8_t>(state_[word]);
    }
    return digest;
  }

  [[nodiscard]] static std::array<std::uint8_t, 20> digest(
      std::span<const std::uint8_t> bytes) {
    Sha1 hash;
    hash.update(bytes);
    return hash.finish();
  }

 private:
  static std::uint32_t rotateLeft(std::uint32_t value, unsigned amount) {
    return (value << amount) | (value >> (32U - amount));
  }

  void transform(std::span<const std::uint8_t, 64> block) {
    std::array<std::uint32_t, 80> words{};
    for (std::size_t index = 0; index < 16U; ++index) {
      const auto offset = index * 4U;
      words[index] = static_cast<std::uint32_t>(block[offset]) << 24U |
                     static_cast<std::uint32_t>(block[offset + 1U]) << 16U |
                     static_cast<std::uint32_t>(block[offset + 2U]) << 8U |
                     static_cast<std::uint32_t>(block[offset + 3U]);
    }
    for (std::size_t index = 16U; index < words.size(); ++index) {
      words[index] = rotateLeft(
          words[index - 3U] ^ words[index - 8U] ^ words[index - 14U] ^
              words[index - 16U],
          1U);
    }

    auto a = state_[0];
    auto b = state_[1];
    auto c = state_[2];
    auto d = state_[3];
    auto e = state_[4];
    for (std::size_t index = 0; index < words.size(); ++index) {
      std::uint32_t function = 0U;
      std::uint32_t constant = 0U;
      if (index < 20U) {
        function = (b & c) | ((~b) & d);
        constant = 0x5a827999U;
      } else if (index < 40U) {
        function = b ^ c ^ d;
        constant = 0x6ed9eba1U;
      } else if (index < 60U) {
        function = (b & c) | (b & d) | (c & d);
        constant = 0x8f1bbcdcU;
      } else {
        function = b ^ c ^ d;
        constant = 0xca62c1d6U;
      }
      const auto next = rotateLeft(a, 5U) + function + e + constant +
                        words[index];
      e = d;
      d = c;
      c = rotateLeft(b, 30U);
      b = a;
      a = next;
    }
    state_[0] += a;
    state_[1] += b;
    state_[2] += c;
    state_[3] += d;
    state_[4] += e;
    wipe(std::span<std::uint8_t>(
        reinterpret_cast<std::uint8_t*>(words.data()),
        words.size() * sizeof(words[0])));
  }

  std::array<std::uint32_t, 5> state_{
      0x67452301U, 0xefcdab89U, 0x98badcfeU, 0x10325476U,
      0xc3d2e1f0U};
  std::array<std::uint8_t, 64> buffer_{};
  std::size_t bufferSize_{0};
  std::uint64_t bitCount_{0};
};

class Rc4 final {
 public:
  explicit Rc4(std::span<const std::uint8_t> key) {
    requireContainer(!key.empty());
    for (std::size_t index = 0; index < state_.size(); ++index) {
      state_[index] = static_cast<std::uint8_t>(index);
    }
    std::uint8_t swapIndex = 0U;
    for (std::size_t index = 0; index < state_.size(); ++index) {
      swapIndex = static_cast<std::uint8_t>(
          swapIndex + state_[index] + key[index % key.size()]);
      std::swap(state_[index], state_[swapIndex]);
    }
  }

  Rc4(const Rc4&) = delete;
  Rc4& operator=(const Rc4&) = delete;

  ~Rc4() {
    wipe(state_);
    first_ = 0U;
    second_ = 0U;
  }

  void apply(std::span<std::uint8_t> bytes) {
    for (auto& byte : bytes) {
      first_ = static_cast<std::uint8_t>(first_ + 1U);
      second_ = static_cast<std::uint8_t>(second_ + state_[first_]);
      std::swap(state_[first_], state_[second_]);
      const auto keyByte = state_[static_cast<std::uint8_t>(
          state_[first_] + state_[second_])];
      byte ^= keyByte;
    }
  }

 private:
  std::array<std::uint8_t, 256> state_{};
  std::uint8_t first_{0U};
  std::uint8_t second_{0U};
};

std::optional<std::vector<std::uint8_t>> utf16LittleEndianPassword(
    std::span<const char> utf8) {
  std::vector<std::uint8_t> output;
  output.reserve(std::min<std::size_t>(utf8.size(), 255U) * 2U);
  const auto reject = [&output]() ->
      std::optional<std::vector<std::uint8_t>> {
    wipe(output);
    return std::nullopt;
  };
  std::size_t cursor = 0U;
  std::size_t codeUnits = 0U;
  while (cursor < utf8.size() && codeUnits < 255U) {
    const auto first = static_cast<std::uint8_t>(utf8[cursor++]);
    std::uint32_t scalar = 0U;
    std::size_t continuationCount = 0U;
    if (first < 0x80U) {
      scalar = first;
    } else if ((first & 0xe0U) == 0xc0U) {
      scalar = first & 0x1fU;
      continuationCount = 1U;
    } else if ((first & 0xf0U) == 0xe0U) {
      scalar = first & 0x0fU;
      continuationCount = 2U;
    } else if ((first & 0xf8U) == 0xf0U) {
      scalar = first & 0x07U;
      continuationCount = 3U;
    } else {
      return reject();
    }
    if (continuationCount > 0U) {
      if (cursor > utf8.size() ||
          continuationCount > utf8.size() - cursor) {
        return reject();
      }
      for (std::size_t index = 0; index < continuationCount; ++index) {
        const auto byte = static_cast<std::uint8_t>(utf8[cursor++]);
        if ((byte & 0xc0U) != 0x80U) {
          return reject();
        }
        scalar = scalar << 6U | (byte & 0x3fU);
      }
      const std::array<std::uint32_t, 4> minima{0U, 0x80U, 0x800U, 0x10000U};
      if (scalar < minima[continuationCount] || scalar > 0x10ffffU ||
          (scalar >= 0xd800U && scalar <= 0xdfffU)) {
        return reject();
      }
    }

    if (scalar <= 0xffffU) {
      output.push_back(static_cast<std::uint8_t>(scalar));
      output.push_back(static_cast<std::uint8_t>(scalar >> 8U));
      ++codeUnits;
    } else {
      if (codeUnits + 2U > 255U) {
        break;
      }
      scalar -= 0x10000U;
      const auto high = static_cast<std::uint16_t>(0xd800U + (scalar >> 10U));
      const auto low = static_cast<std::uint16_t>(0xdc00U + (scalar & 0x3ffU));
      output.push_back(static_cast<std::uint8_t>(high));
      output.push_back(static_cast<std::uint8_t>(high >> 8U));
      output.push_back(static_cast<std::uint8_t>(low));
      output.push_back(static_cast<std::uint8_t>(low >> 8U));
      codeUnits += 2U;
    }
  }
  return output;
}

struct EncryptionParameters {
  std::uint32_t keyBits{0U};
  std::array<std::uint8_t, 16> salt{};
  std::array<std::uint8_t, 16> encryptedVerifier{};
  std::array<std::uint8_t, 20> encryptedVerifierHash{};
};

EncryptionParameters parseEncryptionParameters(
    std::span<const std::uint8_t> record) {
  requireContainer(record.size() >= 8U + 12U + 32U + 56U);
  requireContainer(little16(record, 2U) == kEncryptionRecordType);
  const auto recordLength = little32(record, 4U);
  requireContainer(recordLength == record.size() - 8U &&
                   recordLength <= kMaximumPptEncryptionRecordBytes);
  const auto major = little16(record, 8U);
  const auto minor = little16(record, 10U);
  if (major < 2U || major > 4U || minor != 2U) {
    throw UnsupportedEncryption();
  }
  const auto outerFlags = little32(record, 12U);
  const auto headerSize = little32(record, 16U);
  requireContainer(headerSize >= 32U);
  std::uint64_t verifierOffset64 = 0U;
  requireContainer(checkedAdd(20U, headerSize, verifierOffset64) &&
                   verifierOffset64 <= record.size());
  const auto verifierOffset = static_cast<std::size_t>(verifierOffset64);
  requireContainer(record.size() - verifierOffset >= 56U);
  const auto headerFlags = little32(record, 20U);
  const auto algorithm = little32(record, 28U);
  const auto hash = little32(record, 32U);
  auto keyBits = little32(record, 36U);
  const auto provider = little32(record, 40U);
  if (keyBits == 0U) {
    keyBits = 40U;
  }
  constexpr std::uint32_t cryptoApi = 0x04U;
  constexpr std::uint32_t externalOrAes = 0x10U | 0x20U;
  if ((outerFlags & cryptoApi) == 0U ||
      (headerFlags & cryptoApi) == 0U ||
      (outerFlags & externalOrAes) != 0U ||
      (headerFlags & externalOrAes) != 0U || algorithm != 0x6801U ||
      hash != 0x8004U || provider != 1U || keyBits < 40U ||
      keyBits > 128U || keyBits % 8U != 0U) {
    throw UnsupportedEncryption();
  }

  requireContainer(little32(record, verifierOffset) == 16U);
  EncryptionParameters parameters;
  parameters.keyBits = keyBits;
  std::copy_n(record.begin() + static_cast<std::ptrdiff_t>(verifierOffset + 4U),
              parameters.salt.size(), parameters.salt.begin());
  std::copy_n(record.begin() + static_cast<std::ptrdiff_t>(verifierOffset + 20U),
              parameters.encryptedVerifier.size(),
              parameters.encryptedVerifier.begin());
  requireContainer(little32(record, verifierOffset + 36U) == 20U);
  std::copy_n(record.begin() + static_cast<std::ptrdiff_t>(verifierOffset + 40U),
              parameters.encryptedVerifierHash.size(),
              parameters.encryptedVerifierHash.begin());
  return parameters;
}

std::array<std::uint8_t, 20> passwordHash(
    const EncryptionParameters& parameters,
    std::span<const std::uint8_t> utf16Password) {
  Sha1 hash;
  hash.update(parameters.salt);
  hash.update(utf16Password);
  return hash.finish();
}

std::vector<std::uint8_t> blockKey(
    std::span<const std::uint8_t, 20> baseHash,
    std::uint32_t block,
    std::uint32_t keyBits) {
  std::array<std::uint8_t, 4> blockBytes{
      static_cast<std::uint8_t>(block),
      static_cast<std::uint8_t>(block >> 8U),
      static_cast<std::uint8_t>(block >> 16U),
      static_cast<std::uint8_t>(block >> 24U),
  };
  Sha1 hash;
  hash.update(baseHash);
  hash.update(blockBytes);
  auto digest = hash.finish();
  WipeOnExit digestWiper(digest);
  const auto keyBytes = static_cast<std::size_t>(keyBits / 8U);
  std::vector<std::uint8_t> key(
      digest.begin(), digest.begin() + static_cast<std::ptrdiff_t>(keyBytes));
  if (keyBits == 40U) {
    key.resize(16U, 0U);
  }
  return key;
}

bool verifyPassword(const EncryptionParameters& parameters,
                    std::span<const std::uint8_t, 20> baseHash) {
  auto key = blockKey(baseHash, 0U, parameters.keyBits);
  WipeOnExit keyWiper(key);
  Rc4 cipher(key);
  auto verifier = parameters.encryptedVerifier;
  WipeOnExit verifierWiper(verifier);
  auto verifierHash = parameters.encryptedVerifierHash;
  WipeOnExit verifierHashWiper(verifierHash);
  cipher.apply(verifier);
  cipher.apply(verifierHash);
  auto calculated = Sha1::digest(verifier);
  WipeOnExit calculatedWiper(calculated);
  std::uint8_t difference = 0U;
  for (std::size_t index = 0; index < calculated.size(); ++index) {
    difference |= static_cast<std::uint8_t>(calculated[index] ^
                                            verifierHash[index]);
  }
  return difference == 0U;
}

class TemporaryPath final {
 public:
  explicit TemporaryPath(std::filesystem::path path) : path_(std::move(path)) {}
  TemporaryPath(const TemporaryPath&) = delete;
  TemporaryPath& operator=(const TemporaryPath&) = delete;
  ~TemporaryPath() {
    if (!path_.empty()) {
      std::error_code ignored;
      std::filesystem::remove(path_, ignored);
    }
  }
  std::filesystem::path release() { return std::exchange(path_, {}); }

 private:
  std::filesystem::path path_;
};

class OwnedDescriptor final {
 public:
  explicit OwnedDescriptor(int descriptor) noexcept : descriptor_(descriptor) {}
  OwnedDescriptor(const OwnedDescriptor&) = delete;
  OwnedDescriptor& operator=(const OwnedDescriptor&) = delete;
  ~OwnedDescriptor() {
    if (descriptor_ >= 0) {
      (void)::close(descriptor_);
    }
  }
  [[nodiscard]] int get() const noexcept { return descriptor_; }
  [[nodiscard]] bool closeChecked() noexcept {
    if (descriptor_ < 0) {
      return true;
    }
    const int descriptor = std::exchange(descriptor_, -1);
    return ::close(descriptor) == 0;
  }

 private:
  int descriptor_;
};

std::filesystem::path privateCopy(
    const std::filesystem::path& source,
    const std::filesystem::path& directory,
    const Deadline& deadline,
    std::uint64_t maximumBytes) {
  std::error_code directoryError;
  requireContainer(std::filesystem::is_directory(directory, directoryError) &&
                   !directoryError);
  auto templatePath = directory / "nfv-decrypted-ppt-XXXXXX.ppt";
  auto templateString = templatePath.string();
  std::vector<char> mutableTemplate(templateString.begin(), templateString.end());
  mutableTemplate.push_back('\0');
  const int outputDescriptor = ::mkstemps(mutableTemplate.data(), 4);
  if (outputDescriptor < 0) {
    throw InputOutputFailure();
  }
  OwnedDescriptor outputFile(outputDescriptor);
  const std::filesystem::path outputPath(mutableTemplate.data());
  TemporaryPath cleanup(outputPath);
  if (::fchmod(outputFile.get(), S_IRUSR | S_IWUSR) != 0) {
    throw InputOutputFailure();
  }
  const int inputDescriptor = ::open(source.c_str(), O_RDONLY | O_CLOEXEC);
  if (inputDescriptor < 0) {
    throw InputOutputFailure();
  }
  OwnedDescriptor inputFile(inputDescriptor);

  std::array<std::uint8_t, kCopyBufferBytes> buffer{};
  WipeOnExit bufferWiper(buffer);
  bool failed = false;
  std::uint64_t copied = 0U;
  while (!failed) {
    deadline.check();
    ssize_t count = 0;
    do {
      count = ::read(inputFile.get(), buffer.data(), buffer.size());
    } while (count < 0 && errno == EINTR);
    if (count == 0) {
      break;
    }
    if (count < 0) {
      failed = true;
      break;
    }
    if (static_cast<std::uint64_t>(count) > maximumBytes - copied) {
      throw SourceLimitExceeded();
    }
    ssize_t written = 0;
    while (written < count) {
      ssize_t result = 0;
      do {
        result = ::write(
            outputFile.get(), buffer.data() + written,
            static_cast<std::size_t>(count - written));
      } while (result < 0 && errno == EINTR);
      if (result <= 0) {
        failed = true;
        break;
      }
      written += result;
    }
    copied += static_cast<std::uint64_t>(count);
  }
  if (!inputFile.closeChecked()) {
    failed = true;
  }
  if (!outputFile.closeChecked()) {
    failed = true;
  }
  if (failed) {
    throw InputOutputFailure();
  }
  return cleanup.release();
}

struct PptEncryptionLayout {
  const StreamEntry* currentUser{nullptr};
  const StreamEntry* powerPointDocument{nullptr};
  const StreamEntry* pictures{nullptr};
  const StreamEntry* encryptedSummary{nullptr};
  std::vector<std::uint64_t> userEditOffsets;
  std::set<std::uint64_t> persistDirectoryOffsets;
  std::vector<std::pair<std::uint64_t, std::uint64_t>>
      unencryptedDocumentRanges;
  std::uint64_t latestPersistDirectoryOffset{0U};
  std::uint32_t encryptionPersistId{0U};
  std::map<std::uint32_t, std::uint64_t> persistOffsets;
  EncryptionParameters parameters;
};

PptEncryptionLayout encryptedPptLayout(CompoundFile& compound) {
  const auto* currentUser = compound.stream("Current User");
  const auto* powerPointDocument = compound.stream("PowerPoint Document");
  requireContainer(currentUser != nullptr && powerPointDocument != nullptr &&
                   currentUser->size >= 28U);

  const auto current = compound.read(*currentUser, 0U, 28U);
  requireContainer(little16(current, 2U) == 4086U);
  auto userEditOffset = static_cast<std::uint64_t>(little32(current, 16U));
  requireContainer(userEditOffset > 0U);

  std::vector<std::uint64_t> userEditOffsets;
  std::set<std::uint64_t> seenUserEditOffsets;
  std::set<std::uint64_t> persistDirectoryOffsets;
  std::vector<std::pair<std::uint64_t, std::uint64_t>>
      unencryptedDocumentRanges;
  std::map<std::uint32_t, std::uint64_t> persistOffsets;
  std::uint64_t totalPersistDirectoryBytes = 0U;
  std::uint32_t encryptionPersistId = 0U;
  std::uint64_t latestPersistDirectoryOffset = 0U;
  bool acceptPersistMappings = true;
  while (userEditOffset != 0U) {
    if (userEditOffsets.size() >= kMaximumPptUserEdits) {
      throw SourceLimitExceeded();
    }
    requireContainer(
        userEditOffset <= powerPointDocument->size &&
        powerPointDocument->size - userEditOffset >= 36U &&
        seenUserEditOffsets.insert(userEditOffset).second);
    const auto userEditHeader =
        compound.read(*powerPointDocument, userEditOffset, 8U);
    const auto userEditLength = little32(userEditHeader, 4U);
    requireContainer(
        little16(userEditHeader, 2U) == kUserEditRecordType &&
        (userEditLength == 28U || userEditLength == 32U) &&
        userEditLength <= powerPointDocument->size - userEditOffset - 8U);
    const auto userEdit = compound.read(
        *powerPointDocument, userEditOffset,
        static_cast<std::size_t>(userEditLength) + 8U);
    const auto isLatestUserEdit = userEditOffsets.empty();
    userEditOffsets.push_back(userEditOffset);
    unencryptedDocumentRanges.emplace_back(
        userEditOffset, userEditOffset + 8U + userEditLength);
    const auto previousUserEditOffset = little32(userEdit, 16U);
    const auto persistDirectoryOffset =
        static_cast<std::uint64_t>(little32(userEdit, 20U));
    if (isLatestUserEdit) {
      latestPersistDirectoryOffset = persistDirectoryOffset;
    }
    if (userEditLength == 32U) {
      const auto candidateEncryptionPersistId = little32(userEdit, 36U);
      requireContainer(candidateEncryptionPersistId > 0U);
      if (encryptionPersistId == 0U) {
        encryptionPersistId = candidateEncryptionPersistId;
      } else if (candidateEncryptionPersistId != encryptionPersistId) {
        throw UnsupportedEncryption();
      }
    }
    requireContainer(
        persistDirectoryOffset <= powerPointDocument->size &&
        powerPointDocument->size - persistDirectoryOffset >= 8U &&
        persistDirectoryOffsets.insert(persistDirectoryOffset).second);

    const auto persistHeader = compound.read(
        *powerPointDocument, persistDirectoryOffset, 8U);
    const auto persistType = little16(persistHeader, 2U);
    const auto persistLength = little32(persistHeader, 4U);
    std::uint64_t nextTotalPersistDirectoryBytes = 0U;
    if (!checkedAdd(
            totalPersistDirectoryBytes, persistLength,
            nextTotalPersistDirectoryBytes) ||
        nextTotalPersistDirectoryBytes > kMaximumPptPersistDirectoryBytes) {
      throw SourceLimitExceeded();
    }
    totalPersistDirectoryBytes = nextTotalPersistDirectoryBytes;
    requireContainer(
        (persistType == kPersistDirectoryFullRecordType ||
         persistType == kPersistDirectoryIncrementalRecordType) &&
        persistLength <=
            powerPointDocument->size - persistDirectoryOffset - 8U);
    const auto persistBody = compound.read(
        *powerPointDocument, persistDirectoryOffset + 8U, persistLength);
    unencryptedDocumentRanges.emplace_back(
        persistDirectoryOffset,
        persistDirectoryOffset + 8U + persistLength);
    std::size_t cursor = 0U;
    while (cursor < persistBody.size()) {
      requireContainer(persistBody.size() - cursor >= 4U);
      const auto descriptor = little32(persistBody, cursor);
      cursor += 4U;
      const auto firstId = descriptor & 0x000fffffU;
      const auto count = descriptor >> 20U;
      requireContainer(firstId > 0U && count > 0U &&
                       count <= (persistBody.size() - cursor) / 4U &&
                       firstId <= 0x000fffffU - count + 1U);
      for (std::uint32_t index = 0U; index < count; ++index) {
        if (acceptPersistMappings &&
            persistOffsets.size() >= kMaximumPptPersistObjects &&
            !persistOffsets.contains(firstId + index)) {
          throw SourceLimitExceeded();
        }
        const auto offset = little32(persistBody, cursor);
        cursor += 4U;
        requireContainer(offset < powerPointDocument->size);
        // The chain is traversed newest-to-oldest, so the first mapping for a
        // persist ID is the effective object and older mappings stay inert.
        if (acceptPersistMappings) {
          persistOffsets.try_emplace(firstId + index, offset);
        }
      }
    }
    if (persistType == kPersistDirectoryFullRecordType) {
      acceptPersistMappings = false;
    }
    userEditOffset = previousUserEditOffset;
  }
  requireContainer(encryptionPersistId > 0U);

  const auto encryptionOffset = persistOffsets.find(encryptionPersistId);
  requireContainer(encryptionOffset != persistOffsets.end() &&
                   encryptionOffset->second <= powerPointDocument->size &&
                   powerPointDocument->size - encryptionOffset->second >= 8U);
  const auto encryptionHeader = compound.read(
      *powerPointDocument, encryptionOffset->second, 8U);
  requireContainer(little16(encryptionHeader, 2U) == kEncryptionRecordType);
  const auto encryptionLength = little32(encryptionHeader, 4U);
  requireContainer(
      encryptionLength <= kMaximumPptEncryptionRecordBytes &&
      encryptionLength <=
          powerPointDocument->size - encryptionOffset->second - 8U);
  const auto encryptionRecord = compound.read(
      *powerPointDocument, encryptionOffset->second,
      static_cast<std::size_t>(encryptionLength) + 8U);
  unencryptedDocumentRanges.emplace_back(
      encryptionOffset->second,
      encryptionOffset->second + 8U + encryptionLength);
  std::sort(
      unencryptedDocumentRanges.begin(), unencryptedDocumentRanges.end());
  for (std::size_t index = 1U;
       index < unencryptedDocumentRanges.size(); ++index) {
    requireContainer(
        unencryptedDocumentRanges[index - 1U].second <=
        unencryptedDocumentRanges[index].first);
  }

  return {
      currentUser,
      powerPointDocument,
      compound.stream("Pictures"),
      compound.stream("EncryptedSummary"),
      std::move(userEditOffsets),
      std::move(persistDirectoryOffsets),
      std::move(unencryptedDocumentRanges),
      latestPersistDirectoryOffset,
      encryptionPersistId,
      std::move(persistOffsets),
      parseEncryptionParameters(encryptionRecord),
  };
}

void decryptRange(CompoundFile& compound,
                  std::fstream& output,
                  const StreamEntry& stream,
                  std::uint64_t offset,
                  std::uint64_t length,
                  Rc4& cipher,
                  const Deadline& deadline) {
  std::vector<std::uint8_t> buffer(static_cast<std::size_t>(
      std::min<std::uint64_t>(length, kCopyBufferBytes)));
  std::uint64_t completed = 0U;
  while (completed < length) {
    deadline.check();
    const auto count = static_cast<std::size_t>(std::min<std::uint64_t>(
        buffer.size(), length - completed));
    auto bytes = std::span<std::uint8_t>(buffer).first(count);
    compound.read(stream, offset + completed, bytes);
    cipher.apply(bytes);
    compound.write(output, stream, offset + completed, bytes);
    completed += count;
  }
  wipe(buffer);
}

std::vector<std::uint8_t> decryptIndependentRange(
    CompoundFile& compound,
    std::fstream& output,
    const StreamEntry& stream,
    std::uint64_t offset,
    std::size_t length,
    std::span<const std::uint8_t, 20> baseHash,
    std::uint32_t keyBits,
    const Deadline& deadline) {
  deadline.check();
  auto bytes = compound.read(stream, offset, length);
  auto key = blockKey(baseHash, 0U, keyBits);
  WipeOnExit keyWiper(key);
  Rc4 cipher(key);
  cipher.apply(bytes);
  compound.write(output, stream, offset, bytes);
  return bytes;
}

void decryptIndependentToOutput(
    CompoundFile& compound,
    std::fstream& output,
    const StreamEntry& stream,
    std::uint64_t offset,
    std::uint64_t length,
    std::span<const std::uint8_t, 20> baseHash,
    std::uint32_t keyBits,
    const Deadline& deadline) {
  auto key = blockKey(baseHash, 0U, keyBits);
  WipeOnExit keyWiper(key);
  Rc4 cipher(key);
  decryptRange(
      compound, output, stream, offset, length, cipher, deadline);
}

void moveStreamRange(CompoundFile& compound,
                     std::fstream& file,
                     const StreamEntry& stream,
                     std::uint64_t sourceOffset,
                     std::uint64_t destinationOffset,
                     std::uint64_t length,
                     const Deadline& deadline) {
  requireContainer(destinationOffset <= sourceOffset);
  if (destinationOffset == sourceOffset || length == 0U) {
    return;
  }
  std::vector<std::uint8_t> buffer(static_cast<std::size_t>(
      std::min<std::uint64_t>(length, kCopyBufferBytes)));
  std::uint64_t completed = 0U;
  while (completed < length) {
    deadline.check();
    const auto count = static_cast<std::size_t>(std::min<std::uint64_t>(
        buffer.size(), length - completed));
    auto bytes = std::span<std::uint8_t>(buffer).first(count);
    compound.read(file, stream, sourceOffset + completed, bytes);
    compound.write(file, stream, destinationOffset + completed, bytes);
    completed += count;
  }
  wipe(buffer);
}

void appendLittle32(std::vector<std::uint8_t>& bytes, std::uint32_t value) {
  const auto offset = bytes.size();
  bytes.resize(offset + 4U);
  putLittle32(bytes, offset, value);
}

std::uint64_t decryptPowerPointDocument(
    CompoundFile& compound,
    std::fstream& output,
    const PptEncryptionLayout& layout,
    std::span<const std::uint8_t, 20> baseHash,
    const Deadline& deadline) {
  struct EncryptedRecord {
    std::uint32_t persistId;
    std::uint64_t offset;
    std::uint64_t length;
  };
  std::vector<EncryptedRecord> records;
  records.reserve(layout.persistOffsets.size());
  std::set<std::uint64_t> recordOffsets;
  const std::set<std::uint64_t> userEditOffsetSet(
      layout.userEditOffsets.begin(), layout.userEditOffsets.end());
  for (const auto& [persistId, offset] : layout.persistOffsets) {
    deadline.check();
    if (persistId == layout.encryptionPersistId) {
      continue;
    }
    requireContainer(!userEditOffsetSet.contains(offset) &&
                     !layout.persistDirectoryOffsets.contains(offset) &&
                     recordOffsets.insert(offset).second &&
                     layout.powerPointDocument->size - offset >= 8U);
    auto encryptedHeader = compound.read(
        *layout.powerPointDocument, offset, 8U);
    auto key = blockKey(baseHash, persistId, layout.parameters.keyBits);
    WipeOnExit keyWiper(key);
    Rc4 headerCipher(key);
    headerCipher.apply(encryptedHeader);
    const auto payloadLength = little32(encryptedHeader, 4U);
    const auto totalLength = static_cast<std::uint64_t>(payloadLength) + 8U;
    requireContainer(totalLength <= layout.powerPointDocument->size - offset);
    records.push_back({persistId, offset, totalLength});
    wipe(encryptedHeader);
  }

  std::sort(records.begin(), records.end(), [](const auto& left,
                                               const auto& right) {
    return left.offset < right.offset;
  });
  std::uint64_t previousEnd = 0U;
  for (const auto& record : records) {
    requireContainer(record.offset >= previousEnd);
    const auto recordEnd = record.offset + record.length;
    const auto nextUnencryptedRange = std::lower_bound(
        layout.unencryptedDocumentRanges.begin(),
        layout.unencryptedDocumentRanges.end(), record.offset,
        [](const auto& range, std::uint64_t offset) {
          return range.second <= offset;
        });
    requireContainer(
        nextUnencryptedRange == layout.unencryptedDocumentRanges.end() ||
        recordEnd <= nextUnencryptedRange->first);
    previousEnd = recordEnd;
  }
  for (const auto& record : records) {
    auto key = blockKey(baseHash, record.persistId, layout.parameters.keyBits);
    WipeOnExit keyWiper(key);
    Rc4 cipher(key);
    decryptRange(
        compound, output, *layout.powerPointDocument, record.offset,
        record.length, cipher, deadline);
  }

  output.flush();
  if (!output) {
    throw InputOutputFailure();
  }

  std::map<std::uint32_t, std::uint64_t> normalizedOffsets;
  std::uint64_t normalizedCursor = 0U;
  for (const auto& record : records) {
    deadline.check();
    requireContainer(normalizedCursor <= record.offset);
    moveStreamRange(
        compound, output, *layout.powerPointDocument, record.offset,
        normalizedCursor, record.length, deadline);
    normalizedOffsets.emplace(record.persistId, normalizedCursor);
    requireContainer(checkedAdd(
        normalizedCursor, record.length, normalizedCursor));
  }
  requireContainer(!normalizedOffsets.empty());

  auto persistHeader = compound.read(
      *layout.powerPointDocument, layout.latestPersistDirectoryOffset, 8U);
  const auto persistType = little16(persistHeader, 2U);
  requireContainer(
      persistType == kPersistDirectoryFullRecordType ||
      persistType == kPersistDirectoryIncrementalRecordType);
  std::vector<std::uint8_t> persistBody;
  persistBody.reserve(normalizedOffsets.size() * 8U);
  auto mapping = normalizedOffsets.begin();
  while (mapping != normalizedOffsets.end()) {
    deadline.check();
    const auto firstId = mapping->first;
    requireContainer(firstId > 0U && firstId <= 0x000fffffU);
    auto end = mapping;
    std::uint32_t count = 0U;
    while (end != normalizedOffsets.end() && count < 0x00000fffU &&
           end->first == firstId + count) {
      ++end;
      ++count;
    }
    appendLittle32(persistBody, (count << 20U) | firstId);
    for (; mapping != end; ++mapping) {
      requireContainer(mapping->second <= 0xffffffffU);
      appendLittle32(
          persistBody, static_cast<std::uint32_t>(mapping->second));
    }
  }
  requireContainer(
      persistBody.size() <= kMaximumPptPersistDirectoryBytes &&
      persistBody.size() <= 0xffffffffU);
  putLittle32(
      persistHeader, 4U, static_cast<std::uint32_t>(persistBody.size()));
  const auto normalizedPersistOffset = normalizedCursor;
  compound.write(
      output, *layout.powerPointDocument, normalizedCursor, persistHeader);
  normalizedCursor += persistHeader.size();
  compound.write(
      output, *layout.powerPointDocument, normalizedCursor, persistBody);
  normalizedCursor += persistBody.size();

  requireContainer(!layout.userEditOffsets.empty());
  const auto latestUserEditOffset = layout.userEditOffsets.front();
  const auto latestUserEditHeader = compound.read(
      *layout.powerPointDocument, latestUserEditOffset, 8U);
  requireContainer(
      little16(latestUserEditHeader, 2U) == kUserEditRecordType &&
      little32(latestUserEditHeader, 4U) == 32U);
  auto normalizedUserEdit = compound.read(
      *layout.powerPointDocument, latestUserEditOffset, 36U);
  putLittle32(normalizedUserEdit, 4U, 28U);
  putLittle32(normalizedUserEdit, 16U, 0U);
  requireContainer(normalizedPersistOffset <= 0xffffffffU);
  putLittle32(
      normalizedUserEdit, 20U,
      static_cast<std::uint32_t>(normalizedPersistOffset));
  putLittle32(normalizedUserEdit, 28U, normalizedOffsets.rbegin()->first);
  const auto normalizedUserEditOffset = normalizedCursor;
  compound.write(
      output, *layout.powerPointDocument, normalizedCursor,
      normalizedUserEdit);
  normalizedCursor += normalizedUserEdit.size();
  requireContainer(normalizedCursor <= layout.powerPointDocument->size);

  std::array<std::uint8_t, 8> currentUserUpdates{};
  putLittle32(currentUserUpdates, 0U, kUnencryptedCurrentUserToken);
  requireContainer(normalizedUserEditOffset <= 0xffffffffU);
  putLittle32(
      currentUserUpdates, 4U,
      static_cast<std::uint32_t>(normalizedUserEditOffset));
  compound.write(output, *layout.currentUser, 12U, currentUserUpdates);
  const std::array<std::uint8_t, 2> currentUserReservedBytes{};
  compound.write(
      output, *layout.currentUser, 26U, currentUserReservedBytes);
  compound.resizeMainStream(
      output, *layout.powerPointDocument, normalizedCursor);
  if (layout.encryptedSummary != nullptr) {
    compound.renameStreamPreservingOrder(
        output, *layout.encryptedSummary, u"EncryptedSummarz");
  }
  wipe(persistBody);
  wipe(normalizedUserEdit);
  return normalizedCursor;
}

void decryptPictures(CompoundFile& compound,
                     std::fstream& output,
                     const PptEncryptionLayout& layout,
                     std::span<const std::uint8_t, 20> baseHash,
                     const Deadline& deadline) {
  if (layout.pictures == nullptr || layout.pictures->size == 0U) {
    return;
  }
  const auto& pictures = *layout.pictures;
  std::uint64_t position = 0U;
  while (position + 8U <= pictures.size) {
    deadline.check();
    auto header = decryptIndependentRange(
        compound, output, pictures, position, 8U, baseHash,
        layout.parameters.keyBits, deadline);
    auto recordInstance =
        static_cast<std::uint16_t>((little16(header, 0U) & 0xfff0U) >> 4U);
    auto recordType = little16(header, 2U);
    const auto payloadLength = little32(header, 4U);
    const auto payloadStart = position + 8U;
    std::uint64_t end = 0U;
    requireContainer(checkedAdd(payloadStart, payloadLength, end) &&
                     end <= pictures.size);
    if (recordType != 0xf007U &&
        (recordType < 0xf018U || recordType > 0xf117U)) {
      wipe(header);
      break;
    }
    wipe(header);
    auto cursor = payloadStart;

    if (recordType == 0xf007U) {
      constexpr std::array<std::size_t, 11> parts{
          1U, 1U, 16U, 2U, 4U, 4U, 4U, 1U, 1U, 1U, 1U};
      std::vector<std::uint8_t> fixed;
      fixed.reserve(36U);
      for (const auto part : parts) {
        requireContainer(cursor <= end && part <= end - cursor);
        auto decrypted = decryptIndependentRange(
            compound, output, pictures, cursor, part, baseHash,
            layout.parameters.keyBits, deadline);
        fixed.insert(fixed.end(), decrypted.begin(), decrypted.end());
        wipe(decrypted);
        cursor += part;
      }
      requireContainer(fixed.size() == 36U);
      const auto nameLength = little16(fixed, 33U);
      wipe(fixed);
      if (nameLength > 0U) {
        requireContainer(cursor <= end && nameLength <= end - cursor);
        auto name = decryptIndependentRange(
            compound, output, pictures, cursor, nameLength, baseHash,
            layout.parameters.keyBits, deadline);
        wipe(name);
        cursor += nameLength;
      }
      if (cursor == end) {
        position = end;
        continue;
      }
      requireContainer(cursor <= end && end - cursor >= 8U);
      auto embeddedHeader = decryptIndependentRange(
          compound, output, pictures, cursor, 8U, baseHash,
          layout.parameters.keyBits, deadline);
      recordInstance = static_cast<std::uint16_t>(
          (little16(embeddedHeader, 0U) & 0xfff0U) >> 4U);
      recordType = little16(embeddedHeader, 2U);
      wipe(embeddedHeader);
      cursor += 8U;
    }

    const bool twoUniqueIds =
        recordInstance == 0x217U || recordInstance == 0x3d5U ||
        recordInstance == 0x46bU || recordInstance == 0x543U ||
        recordInstance == 0x6e1U || recordInstance == 0x6e3U ||
        recordInstance == 0x6e5U || recordInstance == 0x7a9U;
    for (int index = 0; index < (twoUniqueIds ? 2 : 1); ++index) {
      requireContainer(cursor <= end && 16U <= end - cursor);
      auto identifier = decryptIndependentRange(
          compound, output, pictures, cursor, 16U, baseHash,
          layout.parameters.keyBits, deadline);
      wipe(identifier);
      cursor += 16U;
    }

    const auto metadataLength =
        recordType == 0xf01aU || recordType == 0xf01bU ||
                recordType == 0xf01cU
            ? 34U
            : 1U;
    requireContainer(cursor <= end && metadataLength <= end - cursor);
    auto metadata = decryptIndependentRange(
        compound, output, pictures, cursor, metadataLength, baseHash,
        layout.parameters.keyBits, deadline);
    wipe(metadata);
    cursor += metadataLength;
    if (cursor < end) {
      decryptIndependentToOutput(
          compound, output, pictures, cursor, end - cursor, baseHash,
          layout.parameters.keyBits, deadline);
    }
    position = end;
  }
}

bool hasCompoundFileSignature(const std::filesystem::path& source) {
  std::ifstream input(source, std::ios::binary);
  if (!input) {
    throw InputOutputFailure();
  }
  std::array<std::uint8_t, 8> signature{};
  input.read(reinterpret_cast<char*>(signature.data()),
             static_cast<std::streamsize>(signature.size()));
  return input.gcount() == static_cast<std::streamsize>(signature.size()) &&
         signature == kCompoundFileSignature;
}

}  // namespace

LegacyPptDecryptResult decryptLegacyPptForRendering(
    const std::filesystem::path& sourcePath,
    std::optional<std::span<const char>> password,
    const std::filesystem::path& temporaryDirectory,
    const LegacyPptDecryptLimits& limits) {
  try {
    if (!hasCompoundFileSignature(sourcePath)) {
      return {LegacyPptDecryptCode::notLegacyPpt, {}};
    }
    Deadline deadline(limits.maxProcessingTimeMilliseconds);
    CompoundFile compound(sourcePath, limits.maxSourceBytes, deadline);
    const auto* currentUser = compound.stream("Current User");
    const auto* powerPointDocument = compound.stream("PowerPoint Document");
    if (currentUser == nullptr && powerPointDocument == nullptr) {
      return {LegacyPptDecryptCode::notLegacyPpt, {}};
    }
    requireContainer(currentUser != nullptr && powerPointDocument != nullptr &&
                     currentUser->size >= 28U);
    const auto current = compound.read(*currentUser, 0U, 28U);
    const auto token = little32(current, 12U);
    if (token == kUnencryptedCurrentUserToken) {
      return {LegacyPptDecryptCode::notEncrypted, {}};
    }
    requireContainer(token == kEncryptedCurrentUserToken);
    if (!password.has_value()) {
      return {LegacyPptDecryptCode::passwordRequired, {}};
    }

    auto initialLayout = encryptedPptLayout(compound);
    auto encodedPassword = utf16LittleEndianPassword(*password);
    if (!encodedPassword) {
      return {LegacyPptDecryptCode::passwordRejected, {}};
    }
    WipeOnExit encodedPasswordWiper(*encodedPassword);
    {
      auto initialBaseHash =
          passwordHash(initialLayout.parameters, *encodedPassword);
      WipeOnExit initialBaseHashWiper(initialBaseHash);
      if (!verifyPassword(initialLayout.parameters, initialBaseHash)) {
        return {LegacyPptDecryptCode::passwordRejected, {}};
      }
    }

    const auto outputPath = privateCopy(
        sourcePath, temporaryDirectory, deadline, limits.maxSourceBytes);
    TemporaryPath temporary(outputPath);
    CompoundFile stagedCompound(outputPath, limits.maxSourceBytes, deadline);
    const auto* stagedCurrentUser = stagedCompound.stream("Current User");
    const auto* stagedPowerPointDocument =
        stagedCompound.stream("PowerPoint Document");
    requireContainer(stagedCurrentUser != nullptr &&
                     stagedPowerPointDocument != nullptr &&
                     stagedCurrentUser->size >= 28U);
    const auto stagedCurrent =
        stagedCompound.read(*stagedCurrentUser, 0U, 28U);
    requireContainer(
        little32(stagedCurrent, 12U) == kEncryptedCurrentUserToken);

    auto layout = encryptedPptLayout(stagedCompound);
    auto baseHash = passwordHash(layout.parameters, *encodedPassword);
    WipeOnExit baseHashWiper(baseHash);
    if (!verifyPassword(layout.parameters, baseHash)) {
      return {LegacyPptDecryptCode::passwordRejected, {}};
    }

    std::fstream output(
        outputPath, std::ios::binary | std::ios::in | std::ios::out);
    if (!output) {
      throw InputOutputFailure();
    }
    decryptPowerPointDocument(
        stagedCompound, output, layout, baseHash, deadline);
    decryptPictures(stagedCompound, output, layout, baseHash, deadline);
    output.flush();
    if (!output) {
      throw InputOutputFailure();
    }
    output.close();
    return {LegacyPptDecryptCode::decrypted, temporary.release()};
  } catch (const UnsupportedDocumentSecurity&) {
    return {LegacyPptDecryptCode::unsupportedDocumentSecurity, {}};
  } catch (const UnsupportedEncryption&) {
    return {LegacyPptDecryptCode::unsupportedEncryption, {}};
  } catch (const ProcessingTimeout&) {
    return {LegacyPptDecryptCode::processingTimeout, {}};
  } catch (const SourceLimitExceeded&) {
    return {LegacyPptDecryptCode::sourceLimitExceeded, {}};
  } catch (const CorruptedContainer&) {
    return {LegacyPptDecryptCode::corruptedContainer, {}};
  } catch (const InputOutputFailure&) {
    return {LegacyPptDecryptCode::ioFailure, {}};
  } catch (...) {
    return {LegacyPptDecryptCode::corruptedContainer, {}};
  }
}

const char* legacyPptDecryptMessage(LegacyPptDecryptCode code) noexcept {
  switch (code) {
    case LegacyPptDecryptCode::notLegacyPpt:
    case LegacyPptDecryptCode::notEncrypted:
    case LegacyPptDecryptCode::decrypted:
      return "";
    case LegacyPptDecryptCode::passwordRequired:
      return "Document password is required.";
    case LegacyPptDecryptCode::passwordRejected:
      return "Document password was rejected.";
    case LegacyPptDecryptCode::unsupportedEncryption:
      return "The legacy PowerPoint encryption method is unsupported.";
    case LegacyPptDecryptCode::unsupportedDocumentSecurity:
      return "The document uses unsupported document encryption or rights management.";
    case LegacyPptDecryptCode::sourceLimitExceeded:
      return "The legacy PowerPoint file exceeds the configured source limit.";
    case LegacyPptDecryptCode::corruptedContainer:
      return "The legacy PowerPoint container is malformed.";
    case LegacyPptDecryptCode::ioFailure:
      return "The legacy PowerPoint document could not be staged securely.";
    case LegacyPptDecryptCode::processingTimeout:
      return "Legacy PowerPoint decryption exceeded the processing limit.";
  }
  return "Legacy PowerPoint decryption failed.";
}

}  // namespace margelo::nitro::fileviewer::libreoffice::detail
