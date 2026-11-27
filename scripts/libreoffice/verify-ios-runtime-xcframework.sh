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
# A shell while/read loop can silently treat an underlying EIO as EOF. Read
# the complete inventory atomically into memory so an SSD read error fails the
# archive rather than producing a false successful partial scan.
python3 - "$temporary_root/entries.txt" <<'PY'
import sys

try:
    with open(sys.argv[1], "r", encoding="utf-8", errors="strict") as source:
        entries = source.read().splitlines()
except (OSError, UnicodeError) as error:
    raise SystemExit(f"iOS runtime archive entry inventory could not be read: {error}")

if not entries:
    raise SystemExit("iOS runtime archive entry inventory is empty")
for entry in entries:
    parts = entry.lower().split("/")
    if (not entry or entry.startswith("/") or "\\" in entry or
            ".." in parts or ".git" in parts or
            any(part in {"fixtures", "tests", "source"} for part in parts) or
            entry.lower().endswith((".mobileprovision", ".p12", ".pem", ".key"))):
        raise SystemExit(f"iOS runtime archive contains an unsafe or forbidden path: {entry}")
PY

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

verify_platform() {
  local label=$1
  shift
  local report="$temporary_root/$label-platform-report.txt"
  if ! "$script_dir/verify-ios-static-platform.sh" "$@" > "$report" 2>&1; then
    echo "XCFramework $label member-platform verification failed:" >&2
    sed -n '1,10p' "$report" >&2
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
verify_platform device "$device_library" arm64 IOS
simulator_support=$(sed -n 's/^SIMULATOR_SUPPORT=//p' "$metadata" | sed -n '1p')
if [[ "$simulator_support" != explicit-unavailable-stub &&
      "$simulator_support" != arm64-real-x86_64-unavailable-stub ]]; then
  echo "iOS runtime archive has an unknown Simulator identity" >&2
  exit 65
fi
arm64_simulator_library="$temporary_root/simulator-arm64.a"
x86_64_simulator_library="$temporary_root/simulator-x86_64.a"
xcrun lipo "$simulator_library" -thin arm64 -output "$arm64_simulator_library"
xcrun lipo "$simulator_library" -thin x86_64 -output "$x86_64_simulator_library"
if [[ "$simulator_support" == arm64-real-x86_64-unavailable-stub ]]; then
  verify_platform simulator-arm64-real \
    "$arm64_simulator_library" arm64 IOSSIMULATOR 14.5
else
  verify_platform simulator-arm64-stub \
    "$arm64_simulator_library" arm64 IOSSIMULATOR 15.1
fi
verify_platform simulator-x86_64-stub \
  "$x86_64_simulator_library" x86_64 IOSSIMULATOR 15.1
device_symbols="$temporary_root/device-symbols.txt"
arm64_simulator_symbols="$temporary_root/simulator-arm64-symbols.txt"
x86_64_simulator_symbols="$temporary_root/simulator-x86_64-symbols.txt"
xcrun nm -gU "$device_library" > "$device_symbols"
xcrun nm -gU "$arm64_simulator_library" > "$arm64_simulator_symbols"
xcrun nm -gU "$x86_64_simulator_library" > "$x86_64_simulator_symbols"
for symbol in _cokit_hook_2 _BL_Init _SEED_InitContext; do
  if ! rg -q "[[:space:]]T[[:space:]]$symbol$" "$device_symbols"; then
    echo "iOS device runtime is missing $symbol" >&2
    exit 65
  fi
done
if ! rg -q '[[:space:]]T[[:space:]]_cokit_hook_2$' "$x86_64_simulator_symbols" ||
   rg -q '[[:space:]]T[[:space:]]_(BL_Init|SEED_InitContext|cokit_document_load_with_import_budget|cokit_document_load_with_import_budget_for_open|cokit_current_password_request_open_id|cokit_reply_current_password_request)$' "$x86_64_simulator_symbols"; then
  echo "iOS x86_64 Simulator slice is not the explicit unavailable-engine stub." >&2
  exit 65
fi
if [[ "$simulator_support" == arm64-real-x86_64-unavailable-stub ]]; then
  for symbol in _cokit_hook_2 _BL_Init _SEED_InitContext \
    _cokit_document_load_with_import_budget \
    _cokit_document_load_with_import_budget_for_open \
    _cokit_current_password_request_open_id \
    _cokit_reply_current_password_request; do
    if ! rg -q "[[:space:]]T[[:space:]]$symbol$" "$device_symbols" ||
       ! rg -q "[[:space:]]T[[:space:]]$symbol$" "$arm64_simulator_symbols"; then
      echo "combined runtime is missing real device or arm64 Simulator symbol $symbol" >&2
      exit 65
    fi
  done
elif ! rg -q '[[:space:]]T[[:space:]]_cokit_hook_2$' "$arm64_simulator_symbols" ||
     rg -q '[[:space:]]T[[:space:]]_(BL_Init|SEED_InitContext|cokit_document_load_with_import_budget|cokit_document_load_with_import_budget_for_open|cokit_current_password_request_open_id|cokit_reply_current_password_request)$' "$arm64_simulator_symbols"; then
  echo "iOS arm64 Simulator slice is not the explicit unavailable-engine stub." >&2
  exit 65
fi

actual_revision=$(sed -n 's/^ENGINE_REVISION=//p' "$metadata" | sed -n '1p')
actual_curl=$(sed -n 's/^CURL_VERSION=//p' "$metadata" | sed -n '1p')
actual_patch=$(sed -n 's/^SECURITY_PATCH_SHA256=//p' "$metadata" | sed -n '1p')
actual_ios_compat=$(sed -n 's/^IOS_COMPAT_PATCH_SHA256=//p' "$metadata" | sed -n '1p')
actual_version=$(sed -n 's/^RUNTIME_VERSION=//p' "$metadata" | sed -n '1p')
if [[ "$actual_revision" != "$ENGINE_REVISION" ||
      "$actual_curl" != "$CURL_VERSION" ||
      "$actual_patch" != "$SECURITY_PATCH_SHA256" ||
      "$actual_ios_compat" != "$IOS_COMPAT_PATCH_SHA256" ||
      "$actual_version" != "$expected_version" ||
      ( "$simulator_support" != "explicit-unavailable-stub" &&
        "$simulator_support" != "arm64-real-x86_64-unavailable-stub" ) ]]; then
  echo "iOS runtime archive metadata does not match the pinned distribution." >&2
  exit 65
fi

artifact_leak_pattern='/Users/|/home/|/Volumes/[A-Za-z0-9._-]+/|[A-Za-z]:\\Users\\|NITRO_FILE_VIEWER_LIBREOFFICE_[A-Z_]*=|\b(AKIA|ASIA)[A-Z0-9]{16}\b|\bgh[pousr]_[A-Za-z0-9]{30,255}\b|\bgithub_pat_[A-Za-z0-9_]{50,255}\b|\bnpm_[A-Za-z0-9]{30,255}\b|\bxox[baprs]-[A-Za-z0-9-]{20,255}\b|https?://[^/[:space:]:@]+:[^/[:space:]@]+@'
private_key_block_pattern='-{5}BEGIN (RSA |EC |DSA |OPENSSH )?PRIVATE KEY-{5}[[:space:]A-Za-z0-9+/=,:()._-]+-{5}END (RSA |EC |DSA |OPENSSH )?PRIVATE KEY-{5}|-{5}BEGIN PGP PRIVATE KEY BLOCK-{5}[[:space:]A-Za-z0-9+/=,:()._-]+-{5}END PGP PRIVATE KEY BLOCK-{5}'
privacy_scanner_failure() {
  printf '%s\n' 'iOS runtime archive privacy scanner failed.' >&2 || true
  exit 74
}
privacy_scan_filenames() (
  local pattern=$1 output=$2
  shift 2
  # Open separately: a failed redirection can otherwise masquerade as rg exit1.
  { exec 3> "$output"; } 2>/dev/null || exit 74
  cd -- "$payload" 2>/dev/null || exit 74
  local status=0
  rg --no-config -a -l -0 "$@" -- "$pattern" . >&3 2>/dev/null || status=$?
  { exec 3>&-; } 2>/dev/null || exit 74
  exit "$status"
)

# Never short-circuit or use quiet mode: a match must not hide another error.
artifact_scan_status=0
private_key_scan_status=0
privacy_scan_filenames "$artifact_leak_pattern" \
  "$temporary_root/privacy-artifact-filenames.nul" 2>/dev/null || artifact_scan_status=$?
privacy_scan_filenames "$private_key_block_pattern" \
  "$temporary_root/privacy-private-key-filenames.nul" -U 2>/dev/null || private_key_scan_status=$?
if [[ ( "$artifact_scan_status" != 0 && "$artifact_scan_status" != 1 ) ||
      ( "$private_key_scan_status" != 0 && "$private_key_scan_status" != 1 ) ]]; then
  privacy_scanner_failure
fi

privacy_report_status=0
privacy_report=$(python3 - \
  "$artifact_scan_status" "$temporary_root/privacy-artifact-filenames.nul" \
  "$private_key_scan_status" "$temporary_root/privacy-private-key-filenames.nul" \
  2>/dev/null <<'PY'
import re
import sys
from pathlib import Path

try:
    diagnostics = []
    matched = False
    credential_name = re.compile(
        rb"AKIA|ASIA|gh[pousr]_|github_pat_|npm_|xox[baprs]-|NITRO_FILE_VIEWER_LIBREOFFICE_",
        re.IGNORECASE,
    )
    for rule, status, path in (
        ("artifact-leak", int(sys.argv[1]), sys.argv[2]),
        ("private-key-block", int(sys.argv[3]), sys.argv[4]),
    ):
        # Read completely: an EIO must not be mistaken for a clean EOF.
        names = Path(path).read_bytes()
        if status == 1:
            if names:
                raise ValueError("Inconsistent scanner output")
            continue
        if not names or not names.endswith(b"\0") or names.startswith(b"\0") or b"\0\0" in names:
            raise ValueError("Malformed scanner output")
        matched = True
        start = 0
        while start < len(names):
            end = names.index(b"\0", start)
            if len(diagnostics) < 8 and end - start <= 162:
                name = names[start:end]
                if name.startswith(b"./"):
                    name = name[2:]
                parts = name.split(b"/")
                if (0 < len(name) <= 160 and re.fullmatch(rb"[A-Za-z0-9._/-]+", name)
                        and all(part not in (b"", b".", b"..") for part in parts)
                        and not credential_name.search(name)):
                    diagnostics.append("archive-privacy/" + rule + ": " + name.decode("ascii"))
            start = end + 1
    if matched:
        sys.stdout.write(
            "iOS runtime archive exposes a private build path, environment setting, or credential material.\n"
            + "".join(line + "\n" for line in diagnostics)
        )
        sys.stdout.flush()
        raise SystemExit(65)
except (OSError, ValueError):
    raise SystemExit(74)
PY
) || privacy_report_status=$?
case "$privacy_report_status" in
  0) [[ -z "$privacy_report" ]] || privacy_scanner_failure ;;
  65)
    [[ -n "$privacy_report" ]] || privacy_scanner_failure
    printf '%s\n' "$privacy_report" >&2 || privacy_scanner_failure
    exit 65
    ;;
  *) privacy_scanner_failure ;;
esac

echo "iOS LibreOffice XCFramework verified: device arm64; Simulator $simulator_support."
