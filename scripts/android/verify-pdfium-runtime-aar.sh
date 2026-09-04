#!/usr/bin/env bash
set -euo pipefail

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
repository_root=$(CDPATH= cd -- "$script_dir/../.." && pwd -P)
aar_path=${1:-}
runtime_version=${2:-}

if [[ -z "$aar_path" || -z "$runtime_version" || "$aar_path" != /* ]]; then
  echo "usage: $0 /absolute/path/pdfium-runtime.aar <version>" >&2
  exit 64
fi
if [[ ! -f "$aar_path" || -L "$aar_path" ]]; then
  echo "Pdfium runtime AAR is missing or is a symlink: $aar_path" >&2
  exit 66
fi

# shellcheck source=/dev/null
. "$repository_root/third_party/pdfium-android/revision.env"
if [[ "$runtime_version" != "$ARTIFACT_VERSION" ]]; then
  echo "Pdfium runtime version mismatch: expected $ARTIFACT_VERSION, found $runtime_version" >&2
  exit 65
fi

expected_sha256=${NFV_EXPECTED_PDFIUM_AAR_SHA256:-$ARTIFACT_SHA256}
if [[ ! "$expected_sha256" =~ ^[0-9a-f]{64}$ ]]; then
  echo "expected Pdfium AAR SHA-256 is invalid" >&2
  exit 65
fi
actual_sha256=$(shasum -a 256 "$aar_path" | sed 's/[[:space:]].*$//')
if [[ "$actual_sha256" != "$expected_sha256" ]]; then
  echo "Pdfium AAR checksum mismatch: expected $expected_sha256, found $actual_sha256" >&2
  exit 65
fi

find_latest_tool() {
  local tool_name=$1
  shift
  local candidates=()
  local pattern
  for pattern in "$@"; do
    while IFS= read -r candidate; do
      [[ -x "$candidate" ]] && candidates+=("$candidate")
    done < <(compgen -G "$pattern" || true)
  done
  if [[ ${#candidates[@]} -eq 0 ]]; then
    return 1
  fi
  printf '%s\n' "${candidates[@]}" | LC_ALL=C sort -V | tail -n 1
}

if [[ -n "${LLVM_READELF:-}" && -x "$LLVM_READELF" ]]; then
  readelf_bin=$LLVM_READELF
elif command -v llvm-readelf >/dev/null 2>&1; then
  readelf_bin=$(command -v llvm-readelf)
else
  android_sdk=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}
  patterns=()
  [[ -n "${ANDROID_NDK_HOME:-}" ]] &&
    patterns+=("$ANDROID_NDK_HOME/toolchains/llvm/prebuilt/*/bin/llvm-readelf")
  [[ -n "$android_sdk" ]] &&
    patterns+=("$android_sdk/ndk/*/toolchains/llvm/prebuilt/*/bin/llvm-readelf")
  readelf_bin=$(find_latest_tool llvm-readelf "${patterns[@]}") || {
    echo "llvm-readelf was not found; configure an Android NDK" >&2
    exit 69
  }
fi
for command_name in unzip zipinfo strings shasum; do
  command -v "$command_name" >/dev/null 2>&1 || {
    echo "required command is unavailable: $command_name" >&2
    exit 69
  }
done

while IFS= read -r entry; do
  case "$entry" in
    ''|/*|../*|*/../*|*/..|*'//'*)
      echo "unsafe Pdfium AAR entry: $entry" >&2
      exit 65
      ;;
  esac
done < <(zipinfo -1 "$aar_path")

temporary_root=$(mktemp -d "${TMPDIR:-/tmp}/nitro-pdfium-aar.XXXXXX")
cleanup() {
  case "$temporary_root" in
    "${TMPDIR:-/tmp}"/nitro-pdfium-aar.*) rm -rf -- "$temporary_root" ;;
  esac
}
trap cleanup EXIT
unzip -q "$aar_path" -d "$temporary_root"
if find "$temporary_root" -type l -print -quit | grep -q .; then
  echo "Pdfium AAR contains a symlink" >&2
  exit 65
fi

manifest="$temporary_root/AndroidManifest.xml"
distribution="$temporary_root/assets/nitro-file-viewer/pdfium/distribution.env"
attestation="$temporary_root/assets/nitro-file-viewer/pdfium/pdfium-attestation.json"
for required_file in "$manifest" "$distribution" "$attestation"; do
  if [[ ! -s "$required_file" || -L "$required_file" ]]; then
    echo "Pdfium AAR is missing required metadata: $required_file" >&2
    exit 65
  fi
done
if ! grep -Fq 'android:minSdkVersion="24"' "$manifest" ||
   grep -Eq 'uses-permission|android.permission.|<service|<provider|<receiver' "$manifest"; then
  echo "Pdfium AAR manifest is not a permissionless API-24 runtime manifest" >&2
  exit 65
fi
for contract in \
  "RUNTIME_VERSION=$ARTIFACT_VERSION" \
  "PDFIUM_VERSION=$PDFIUM_VERSION" \
  "SOURCE_REVISION=$SOURCE_REVISION" \
  "BINARY_REVISION=$BINARY_REVISION" \
  "MIN_ANDROID_API=$MIN_ANDROID_API"; do
  grep -Fqx "$contract" "$distribution" || {
    echo "Pdfium distribution metadata mismatch: $contract" >&2
    exit 65
  }
done
if [[ "$(shasum -a 256 "$attestation" | sed 's/[[:space:]].*$//')" != \
      "$ATTESTATION_SHA256" ]]; then
  echo "Pdfium attestation checksum mismatch inside AAR" >&2
  exit 65
fi

expected_abis=(arm64-v8a armeabi-v7a x86_64 x86)
actual_abis=$(find "$temporary_root/jni" -mindepth 1 -maxdepth 1 -type d -print |
  sed 's#.*/##' | LC_ALL=C sort | tr '\n' ' ' | sed 's/[[:space:]]*$//')
if [[ "$actual_abis" != "arm64-v8a armeabi-v7a x86 x86_64" ]]; then
  echo "Pdfium AAR requires exactly four ABIs; found: $actual_abis" >&2
  exit 65
fi
extra_libraries=$(find "$temporary_root/jni" -type f -name '*.so' ! -name libpdfium.so -print)
if [[ -n "$extra_libraries" ]]; then
  echo "Pdfium AAR contains unexpected native libraries" >&2
  exit 65
fi

required_symbols=(
  FPDFAction_GetDest FPDFAction_GetType FPDFAction_GetURIPath
  FPDFBitmap_CreateEx FPDFBitmap_Destroy FPDFBitmap_FillRect
  FPDFBookmark_GetDest FPDFBookmark_GetFirstChild FPDFBookmark_GetNextSibling
  FPDFBookmark_GetTitle FPDF_CloseDocument FPDF_ClosePage FPDF_CountNamedDests
  FPDF_GetDocUserPermissions FPDF_GetLastError FPDF_GetMetaText
  FPDF_GetPageCount FPDF_GetPageHeightF FPDF_GetPageWidthF
  FPDF_GetSecurityHandlerRevision FPDF_InitLibrary FPDFLink_Enumerate
  FPDFLink_GetAction FPDFLink_GetAnnotRect FPDFLink_GetDest
  FPDF_LoadCustomDocument FPDF_LoadPage FPDF_RenderPageBitmap
  FPDFText_ClosePage FPDFText_CountChars FPDFText_CountRects
  FPDFText_FindClose FPDFText_FindNext FPDFText_FindStart
  FPDFText_GetCharIndexAtPos FPDFText_GetRect FPDFText_GetSchCount
  FPDFText_GetSchResultIndex FPDFText_GetText FPDFText_GetUnicode
  FPDFText_LoadPage FPDF_DeviceToPage FPDF_PageToDevice
)

for abi in "${expected_abis[@]}"; do
  library="$temporary_root/jni/$abi/libpdfium.so"
  args="$temporary_root/assets/nitro-file-viewer/pdfium/abis/$abi/args.gn"
  if [[ ! -s "$library" || -L "$library" || ! -s "$args" || -L "$args" ]]; then
    echo "Pdfium AAR is missing the $abi library or build arguments" >&2
    exit 65
  fi
  grep -Fqx 'default_min_sdk_version = 23' "$args" || {
    echo "$abi Pdfium build does not declare API 23 compatibility" >&2
    exit 65
  }
  grep -Fqx 'pdf_enable_v8 = false' "$args" || {
    echo "$abi Pdfium unexpectedly enables V8" >&2
    exit 65
  }
  grep -Fqx 'pdf_enable_xfa = false' "$args" || {
    echo "$abi Pdfium unexpectedly enables XFA" >&2
    exit 65
  }

  headers=$("$readelf_bin" -h -lW -d --version-info -Ws "$library")
  case "$abi:$headers" in
    arm64-v8a:*'Machine:                           AArch64'*) ;;
    armeabi-v7a:*'Machine:                           ARM'*) ;;
    x86_64:*'Machine:                           Advanced Micro Devices X86-64'*) ;;
    x86:*'Machine:                           Intel 80386'*) ;;
    *) echo "$abi Pdfium ELF machine does not match its directory" >&2; exit 65 ;;
  esac
  if grep -Eq 'Name: LIBC_(O|P|Q|R|S|T|U|V|W|X|Y|Z)([[:space:]]|$)' <<<"$headers"; then
    echo "$abi Pdfium imports Android API 26-or-newer libc symbols" >&2
    exit 65
  fi
  needed=$(awk '/\(NEEDED\)/ {gsub(/.*\[|\].*/, "", $0); print}' <<<"$headers" |
    LC_ALL=C sort | tr '\n' ' ' | sed 's/[[:space:]]*$//')
  if [[ "$needed" != "libc.so libdl.so libm.so" ]]; then
    echo "$abi Pdfium has unexpected dynamic dependencies: $needed" >&2
    exit 65
  fi
  grep -q 'BIND_NOW' <<<"$headers" || {
    echo "$abi Pdfium is not linked with immediate binding" >&2
    exit 65
  }
  grep -q 'GNU_RELRO' <<<"$headers" || {
    echo "$abi Pdfium is missing GNU RELRO" >&2
    exit 65
  }
  stack=$(awk '$1 == "GNU_STACK" {print}' <<<"$headers")
  if [[ -z "$stack" || "$stack" == *RWE* ]]; then
    echo "$abi Pdfium has a missing or executable GNU stack declaration" >&2
    exit 65
  fi

  segment_count=0
  while IFS= read -r alignment; do
    [[ -z "$alignment" ]] && continue
    segment_count=$((segment_count + 1))
    if [[ "$abi" == arm64-v8a || "$abi" == x86_64 ]]; then
      if (( alignment < 0x4000 )); then
        echo "$abi Pdfium LOAD alignment $alignment is below 0x4000" >&2
        exit 65
      fi
    fi
  done < <(awk '$1 == "LOAD" {print $NF}' <<<"$headers")
  if (( segment_count == 0 )); then
    echo "$abi Pdfium has no ELF LOAD segments" >&2
    exit 65
  fi

  symbols=$(awk '$7 != "UND" {print $8}' <<<"$headers")
  for symbol in "${required_symbols[@]}"; do
    grep -Fqx "$symbol" <<<"$symbols" || {
      echo "$abi Pdfium is missing required symbol $symbol" >&2
      exit 65
    }
  done
  if strings -a "$library" |
     grep -Eq '/Users/[^/[:space:]]+|/home/[^/[:space:]]+|[A-Za-z]:\\Users\\|github_pat_|gh[pousr]_|npm_'; then
    echo "$abi Pdfium contains a private build path or credential marker" >&2
    exit 65
  fi
done

notice_root="$temporary_root/assets/nitro-file-viewer/pdfium/notices"
if [[ ! -s "$notice_root/bblanchon-pdfium-binaries-MIT.txt" ||
      ! -s "$notice_root/pdfium.txt" ||
      $(find "$notice_root" -type f | wc -l | tr -d '[:space:]') -lt 18 ]]; then
  echo "Pdfium AAR redistribution notices are incomplete" >&2
  exit 65
fi

echo "Verified four-ABI API 24 Pdfium runtime AAR: $actual_sha256"
