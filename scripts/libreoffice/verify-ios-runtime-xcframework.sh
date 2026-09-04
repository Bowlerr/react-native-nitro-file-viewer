#!/usr/bin/env bash
set -euo pipefail

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
repository_root=$(CDPATH= cd -- "$script_dir/../.." && pwd -P)
archive_path=${1:-}
expected_version=${2:-}

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "iOS runtime verification requires macOS and Xcode." >&2
  exit 69
fi
if [[ -z "$archive_path" || -z "$expected_version" || "$archive_path" != /* ]]; then
  echo "usage: $0 /absolute/path/runtime.zip <version>" >&2
  exit 64
fi
if [[ ! -f "$archive_path" || -L "$archive_path" ]]; then
  echo "iOS runtime archive is missing or is a symlink: $archive_path" >&2
  exit 66
fi

# shellcheck source=/dev/null
. "$repository_root/third_party/libreoffice/revision.env"
# shellcheck source=/dev/null
. "$repository_root/third_party/libreoffice/distribution.env"

archive_parent=$(dirname -- "$archive_path")
# Runtime archives are hundreds of megabytes. Keep extraction beside the
# caller-selected archive (the external SSD in release workflows), never in a
# small system temporary volume.
temporary_root=$(mktemp -d "$archive_parent/.nitro-file-viewer-xcframework-verify.XXXXXX")
cleanup() {
  case "$temporary_root" in
    "$archive_parent"/.nitro-file-viewer-xcframework-verify.*) rm -rf -- "$temporary_root" ;;
  esac
}
trap cleanup EXIT

if ! unzip -tqq "$archive_path"; then
  echo "iOS runtime archive is not a valid ZIP archive." >&2
  exit 65
fi
unzip -Z1 "$archive_path" > "$temporary_root/entries.txt"
if [[ -n "$(LC_ALL=C sort "$temporary_root/entries.txt" | uniq -d)" ]]; then
  echo "iOS runtime archive contains duplicate ZIP entries." >&2
  exit 65
fi
LC_ALL=C tr '[:upper:]' '[:lower:]' < "$temporary_root/entries.txt" | \
  LC_ALL=C sort | uniq -d > "$temporary_root/case-colliding-entries.txt"
if [[ -s "$temporary_root/case-colliding-entries.txt" ]]; then
  echo "iOS runtime archive contains case-colliding ZIP entries." >&2
  exit 65
fi
unzip -Z -l "$archive_path" > "$temporary_root/entries-long.txt"
if awk 'substr($1, 1, 1) == "l" { found=1 } END { exit found ? 0 : 1 }' \
  "$temporary_root/entries-long.txt"; then
  echo "iOS runtime archive contains a symbolic link." >&2
  exit 65
fi
while IFS= read -r entry; do
  if [[ -z "$entry" || "$entry" == /* || "$entry" == *\\* ||
        "$entry" == ../* || "$entry" == */../* || "$entry" == */.. ]]; then
    echo "iOS runtime archive contains an unsafe path: $entry" >&2
    exit 65
  fi
  lower_entry=$(printf '%s' "$entry" | tr '[:upper:]' '[:lower:]')
  case "$lower_entry" in
    .git/*|*/.git/*|fixtures/*|*/fixtures/*|tests/*|*/tests/*|source/*|*/source/*|*.mobileprovision|*.p12|*.pem|*.key)
      echo "iOS runtime archive contains forbidden material: $entry" >&2
      exit 65
      ;;
  esac
done < "$temporary_root/entries.txt"

unzip -q "$archive_path" -d "$temporary_root/unpacked"
payload="$temporary_root/unpacked"
xcframework="$payload/NitroFileViewerLibreOfficeRuntime.xcframework"
resources="$payload/NitroFileViewerLibreOfficeResources.bundle"
metadata="$payload/engine-metadata.env"
for path in \
  "$xcframework/Info.plist" \
  "$resources/Info.plist" \
  "$resources/PrivacyInfo.xcprivacy" \
  "$resources/program/bootstraprc" \
  "$resources/services.rdb" \
  "$resources/share/registry/main.xcd" \
  "$resources/ICU.dat" \
  "$resources/notices/LibreOffice-COPYING.txt" \
  "$resources/notices/LibreOffice-LICENSE.txt" \
  "$resources/notices/LibreOffice-NOTICE.txt" \
  "$resources/notices/LibreOffice-LICENSE.html" \
  "$metadata"; do
  if [[ ! -s "$path" ]]; then
    echo "iOS runtime archive is missing $path" >&2
    exit 65
  fi
done
if find "$payload" -type l -print -quit | rg -q .; then
  echo "iOS runtime archive contains a symbolic link." >&2
  exit 65
fi

verify_unique_public_symbols() {
  local library=$1
  local architecture=$2
  local label=$3
  local symbol_details="$temporary_root/$label-$architecture-symbol-details.txt"
  local duplicates="$temporary_root/$label-$architecture-duplicate-public-symbols.txt"

  xcrun nm -arch "$architecture" -m "$library" > "$symbol_details"
  LC_ALL=C sed -n \
    '/(undefined)/d; s/.*) external \([^ ]*\)$/\1/p' \
    "$symbol_details" | LC_ALL=C sort | uniq -d > "$duplicates"
  if [[ -s "$duplicates" ]]; then
    echo "XCFramework $label $architecture slice contains duplicate public external symbols:" >&2
    sed -n '1,20p' "$duplicates" >&2
    exit 65
  fi
}

plist_output=$(plutil -p "$xcframework/Info.plist")
if ! rg -Fq '"LibraryIdentifier" => "ios-arm64"' <<< "$plist_output" ||
   ! rg -Fq '"SupportedPlatformVariant" => "simulator"' <<< "$plist_output" ||
   ! rg -Fq '"arm64"' <<< "$plist_output" ||
   ! rg -Fq '"x86_64"' <<< "$plist_output"; then
  echo "XCFramework does not declare device arm64 and arm64/x86_64 Simulator slices." >&2
  exit 65
fi

device_library=$(find "$xcframework/ios-arm64" -maxdepth 1 -type f -name '*.a' -print)
simulator_library=$(find "$xcframework" -path '*simulator*' -maxdepth 2 -type f -name '*.a' -print)
if [[ $(printf '%s\n' "$device_library" | sed '/^$/d' | wc -l | tr -d ' ') != 1 ||
      $(printf '%s\n' "$simulator_library" | sed '/^$/d' | wc -l | tr -d ' ') != 1 ]]; then
  echo "XCFramework must contain exactly one device and one Simulator library." >&2
  exit 65
fi
expected_library_name=libNitroFileViewerLibreOfficeRuntime.a
if [[ "$(basename -- "$device_library")" != "$expected_library_name" ||
      "$(basename -- "$simulator_library")" != "$expected_library_name" ]]; then
  echo "XCFramework device and Simulator slices must share the canonical static-library basename." >&2
  exit 65
fi
if [[ "$(xcrun lipo -archs "$device_library")" != "arm64" ]]; then
  echo "iOS runtime device library is not arm64-only." >&2
  exit 65
fi
simulator_archs=$(xcrun lipo -archs "$simulator_library")
if [[ "$simulator_archs" != "x86_64 arm64" && "$simulator_archs" != "arm64 x86_64" ]]; then
  echo "iOS runtime Simulator library does not contain arm64 and x86_64." >&2
  exit 65
fi
verify_unique_public_symbols "$device_library" arm64 device
verify_unique_public_symbols "$simulator_library" arm64 simulator
verify_unique_public_symbols "$simulator_library" x86_64 simulator
device_symbols="$temporary_root/device-symbols.txt"
simulator_symbols="$temporary_root/simulator-symbols.txt"
xcrun nm -gU "$device_library" > "$device_symbols"
xcrun nm -gU "$simulator_library" > "$simulator_symbols"
for symbol in _cokit_hook_2 _BL_Init _SEED_InitContext; do
  if ! rg -q "[[:space:]]T[[:space:]]$symbol$" "$device_symbols"; then
    echo "iOS device runtime is missing $symbol" >&2
    exit 65
  fi
done
if ! rg -q '[[:space:]]T[[:space:]]_cokit_hook_2$' "$simulator_symbols" ||
   rg -q '[[:space:]]T[[:space:]]_(BL_Init|SEED_InitContext)$' "$simulator_symbols"; then
  echo "iOS Simulator slice is not the explicit unavailable-engine stub." >&2
  exit 65
fi

actual_revision=$(sed -n 's/^ENGINE_REVISION=//p' "$metadata" | sed -n '1p')
actual_curl=$(sed -n 's/^CURL_VERSION=//p' "$metadata" | sed -n '1p')
actual_patch=$(sed -n 's/^SECURITY_PATCH_SHA256=//p' "$metadata" | sed -n '1p')
actual_ios_compat=$(sed -n 's/^IOS_COMPAT_PATCH_SHA256=//p' "$metadata" | sed -n '1p')
actual_version=$(sed -n 's/^RUNTIME_VERSION=//p' "$metadata" | sed -n '1p')
simulator_support=$(sed -n 's/^SIMULATOR_SUPPORT=//p' "$metadata" | sed -n '1p')
if [[ "$actual_revision" != "$ENGINE_REVISION" ||
      "$actual_curl" != "$CURL_VERSION" ||
      "$actual_patch" != "$SECURITY_PATCH_SHA256" ||
      "$actual_ios_compat" != "$IOS_COMPAT_PATCH_SHA256" ||
      "$actual_version" != "$expected_version" ||
      "$simulator_support" != "explicit-unavailable-stub" ]]; then
  echo "iOS runtime archive metadata does not match the pinned distribution." >&2
  exit 65
fi

artifact_leak_pattern='/Users/|/home/|/Volumes/[A-Za-z0-9._-]+/|[A-Za-z]:\\Users\\|NITRO_FILE_VIEWER_LIBREOFFICE_[A-Z_]*=|\b(AKIA|ASIA)[A-Z0-9]{16}\b|\bgh[pousr]_[A-Za-z0-9]{30,255}\b|\bgithub_pat_[A-Za-z0-9_]{50,255}\b|\bnpm_[A-Za-z0-9]{30,255}\b|\bxox[baprs]-[A-Za-z0-9-]{20,255}\b|https?://[^/[:space:]:@]+:[^/[:space:]@]+@'
private_key_block_pattern='-{5}BEGIN (RSA |EC |DSA |OPENSSH )?PRIVATE KEY-{5}[[:space:]A-Za-z0-9+/=,:()._-]+-{5}END (RSA |EC |DSA |OPENSSH )?PRIVATE KEY-{5}|-{5}BEGIN PGP PRIVATE KEY BLOCK-{5}[[:space:]A-Za-z0-9+/=,:()._-]+-{5}END PGP PRIVATE KEY BLOCK-{5}'
if rg -a -q "$artifact_leak_pattern" "$payload" ||
   rg -a -U -q -- "$private_key_block_pattern" "$payload"; then
  echo "iOS runtime archive exposes a private build path, environment setting, or credential material." >&2
  exit 65
fi

echo "iOS LibreOffice XCFramework verified: device arm64 plus explicit arm64/x86_64 Simulator stubs."
