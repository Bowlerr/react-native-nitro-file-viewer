#pragma once

#include <cstdint>
#include <filesystem>
#include <optional>
#include <span>

namespace margelo::nitro::fileviewer::libreoffice::detail {

enum class LegacyPptDecryptCode {
  notLegacyPpt,
  notEncrypted,
  decrypted,
  passwordRequired,
  passwordRejected,
  unsupportedEncryption,
  sourceLimitExceeded,
  corruptedContainer,
  ioFailure,
  processingTimeout,
  unsupportedDocumentSecurity,
};

struct LegacyPptDecryptLimits {
  std::uint64_t maxSourceBytes;
  std::uint32_t maxProcessingTimeMilliseconds;
};

struct LegacyPptDecryptResult {
  LegacyPptDecryptCode code{LegacyPptDecryptCode::notLegacyPpt};
  std::filesystem::path temporaryPath;

  [[nodiscard]] bool ready() const noexcept {
    return code == LegacyPptDecryptCode::decrypted &&
           !temporaryPath.empty();
  }
};

/**
 * Decrypts an Office Binary RC4 CryptoAPI PowerPoint document into an
 * owner-supplied private temporary directory. The source is opened read-only
 * and is never modified. A successful temporary file remains owned by the
 * caller; every failure path removes any partial output before returning.
 * The shared compound-file preflight also rejects the documented, excluded
 * DRM container structures before password handling or engine dispatch.
 */
[[nodiscard]] LegacyPptDecryptResult decryptLegacyPptForRendering(
    const std::filesystem::path& sourcePath,
    std::optional<std::span<const char>> password,
    const std::filesystem::path& temporaryDirectory,
    const LegacyPptDecryptLimits& limits);

[[nodiscard]] const char* legacyPptDecryptMessage(
    LegacyPptDecryptCode code) noexcept;

}  // namespace margelo::nitro::fileviewer::libreoffice::detail
