#include "../cpp/libreoffice/NitroLegacyPptCrypto.hpp"

#include <filesystem>
#include <fstream>
#include <iostream>
#include <iterator>
#include <stdexcept>
#include <string_view>
#include <vector>

#include <sys/stat.h>

using margelo::nitro::fileviewer::libreoffice::detail::LegacyPptDecryptCode;
using margelo::nitro::fileviewer::libreoffice::detail::LegacyPptDecryptLimits;
using margelo::nitro::fileviewer::libreoffice::detail::decryptLegacyPptForRendering;

namespace {

void require(bool condition, std::string_view message) {
  if (!condition) {
    throw std::runtime_error(std::string(message));
  }
}

std::vector<char> fileBytes(const std::filesystem::path& path) {
  std::ifstream input(path, std::ios::binary);
  require(input.good(), "could not read test input");
  return {std::istreambuf_iterator<char>(input),
          std::istreambuf_iterator<char>()};
}

std::span<const char> passwordSpan(const std::vector<char>& password) {
  return {password.data(), password.size()};
}

bool containsUtf16Le(const std::vector<char>& bytes, std::string_view value) {
  if (value.empty() || bytes.size() < value.size() * 2U) {
    return false;
  }
  for (std::size_t offset = 0U;
       offset + value.size() * 2U <= bytes.size(); ++offset) {
    bool matches = true;
    for (std::size_t index = 0U; index < value.size(); ++index) {
      if (static_cast<unsigned char>(bytes[offset + index * 2U]) !=
              static_cast<unsigned char>(value[index]) ||
          bytes[offset + index * 2U + 1U] != 0) {
        matches = false;
        break;
      }
    }
    if (matches) {
      return true;
    }
  }
  return false;
}

void requireNoTemporaryFiles(const std::filesystem::path& directory) {
  for (const auto& entry : std::filesystem::directory_iterator(directory)) {
    require(
        !entry.path().filename().string().starts_with("nfv-decrypted-ppt-"),
        "a failed password attempt retained a temporary PPT copy");
  }
}

}  // namespace

int main(int argc, char** argv) {
  if (argc != 3) {
    std::cerr << "usage: legacy-ppt-crypto-test FIXTURE_DIRECTORY TEMP_DIRECTORY\n";
    return 64;
  }
  try {
    const std::filesystem::path fixtureDirectory(argv[1]);
    const std::filesystem::path temporaryDirectory(argv[2]);
    const LegacyPptDecryptLimits limits{
        16U * 1024U * 1024U,
        10'000U,
    };
    const std::vector<std::string> names{
        "Password_Protected-56-hello.ppt",
        "Password_Protected-hello.ppt",
        "Password_Protected-np-hello.ppt",
        "Password_Protected-56-hello.pps",
        "Password_Protected-hello.pps",
        "Password_Protected-np-hello.pps",
    };
    const std::vector<char> emptyPassword;
    const std::vector<char> wrongPassword{
        'd', 'e', 'f', 'i', 'n', 'i', 't', 'e', 'l', 'y', '-', 'w', 'r', 'o',
        'n', 'g'};
    const std::vector<char> correctPassword{'h', 'e', 'l', 'l', 'o'};

    for (const auto& name : names) {
      const auto source = fixtureDirectory / name;
      const auto original = fileBytes(source);
      require(
          decryptLegacyPptForRendering(
              source, std::nullopt, temporaryDirectory,
              {original.size() - 1U, 10'000U}).code ==
              LegacyPptDecryptCode::sourceLimitExceeded,
          "encrypted PPT did not enforce the source byte limit");
      require(
          decryptLegacyPptForRendering(
              source, passwordSpan(correctPassword), temporaryDirectory,
              {limits.maxSourceBytes, 0U}).code ==
              LegacyPptDecryptCode::processingTimeout,
          "encrypted PPT did not enforce the processing deadline");
      requireNoTemporaryFiles(temporaryDirectory);
      require(
          decryptLegacyPptForRendering(
              source, std::nullopt, temporaryDirectory, limits).code ==
              LegacyPptDecryptCode::passwordRequired,
          "encrypted PPT did not require a password");
      require(
          decryptLegacyPptForRendering(
              source, passwordSpan(emptyPassword), temporaryDirectory,
              limits).code == LegacyPptDecryptCode::passwordRejected,
          "encrypted PPT did not reject an empty password");
      require(
          decryptLegacyPptForRendering(
              source, passwordSpan(wrongPassword), temporaryDirectory,
              limits).code == LegacyPptDecryptCode::passwordRejected,
          "encrypted PPT did not reject an incorrect password");
      requireNoTemporaryFiles(temporaryDirectory);

      auto decrypted = decryptLegacyPptForRendering(
          source, passwordSpan(correctPassword), temporaryDirectory, limits);
      require(decrypted.ready(), "encrypted PPT did not accept its password");
      require(std::filesystem::is_regular_file(decrypted.temporaryPath),
              "decrypted PPT copy was not created");
      struct stat metadata {};
      require(::stat(decrypted.temporaryPath.c_str(), &metadata) == 0,
              "could not inspect decrypted PPT permissions");
      require((metadata.st_mode & 0777) == 0600,
              "decrypted PPT permissions were not mode 0600");
      require(fileBytes(source) == original,
              "password attempts mutated the encrypted source");
      const auto decryptedBytes = fileBytes(decrypted.temporaryPath);
      require(decryptedBytes != original,
              "decrypted PPT copy was byte-identical to ciphertext");
      require(
          !containsUtf16Le(decryptedBytes, "EncryptedSummary"),
          "decrypted PPT retained the reserved encrypted-summary stream name");
      if (containsUtf16Le(original, "EncryptedSummary")) {
        require(
            containsUtf16Le(decryptedBytes, "EncryptedSummarz"),
            "decrypted PPT did not preserve the inert encrypted-summary payload");
      }
      require(
          decryptLegacyPptForRendering(
              decrypted.temporaryPath, std::nullopt, temporaryDirectory,
              limits).code == LegacyPptDecryptCode::notEncrypted,
          "decrypted PPT copy still advertised encryption");
      require(std::filesystem::remove(decrypted.temporaryPath),
              "could not remove decrypted PPT copy");
      std::cout << "VERIFIED_LEGACY_ENCRYPTED_PPT|" << name << '\n';
    }
    return 0;
  } catch (const std::exception& error) {
    std::cerr << "FAIL: " << error.what() << '\n';
    return 1;
  }
}
