#!/usr/bin/env bash
set -euo pipefail

apk_path="${1:-example/android/app/build/outputs/apk/release/app-release.apk}"

if [[ ! -f "$apk_path" ]]; then
  echo "Release APK not found: $apk_path" >&2
  exit 1
fi

find_latest_tool() {
  local tool_name="$1"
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
  printf '%s\n' "${candidates[@]}" | sort -V | tail -n 1
}

android_sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"

if command -v zipalign >/dev/null 2>&1; then
  zipalign_bin="$(command -v zipalign)"
elif [[ -n "$android_sdk" ]]; then
  zipalign_bin="$(find_latest_tool zipalign "$android_sdk/build-tools/*/zipalign")" || {
    echo "zipalign was not found under $android_sdk/build-tools." >&2
    exit 1
  }
else
  echo "Set ANDROID_HOME/ANDROID_SDK_ROOT or place zipalign on PATH." >&2
  exit 1
fi

if [[ -n "${LLVM_READELF:-}" && -x "$LLVM_READELF" ]]; then
  readelf_bin="$LLVM_READELF"
elif command -v llvm-readelf >/dev/null 2>&1; then
  readelf_bin="$(command -v llvm-readelf)"
else
  readelf_patterns=()
  [[ -n "${ANDROID_NDK_HOME:-}" ]] &&
    readelf_patterns+=("$ANDROID_NDK_HOME/toolchains/llvm/prebuilt/*/bin/llvm-readelf")
  [[ -n "$android_sdk" ]] &&
    readelf_patterns+=("$android_sdk/ndk/*/toolchains/llvm/prebuilt/*/bin/llvm-readelf")
  readelf_bin="$(find_latest_tool llvm-readelf "${readelf_patterns[@]}")" || {
    echo "llvm-readelf was not found. Set LLVM_READELF or configure an Android NDK." >&2
    exit 1
  }
fi

"$zipalign_bin" -c -P 16 4 "$apk_path"

packaged_library_count=0
checked_64_bit_library_count=0
while IFS= read -r library_path; do
  [[ "$library_path" =~ ^lib/[^/]+/[^/]+\.so$ ]] || continue
  packaged_library_count=$((packaged_library_count + 1))
  # Android devices that use 16 KB pages execute 64-bit ABIs. A 32-bit
  # armeabi-v7a/x86 library can legitimately retain 4 KB ELF alignment and is
  # not selected by those processes. zipalign above still validates every APK
  # entry; inspect every packaged 64-bit library's ELF LOAD segments here.
  [[ "$library_path" =~ ^lib/(arm64-v8a|x86_64)/[^/]+\.so$ ]] || continue
  checked_64_bit_library_count=$((checked_64_bit_library_count + 1))
  program_headers="$(
    unzip -p "$apk_path" "$library_path" |
      "$readelf_bin" -lW -
  )" || {
    echo "Could not inspect ELF headers for $library_path." >&2
    exit 1
  }
  segment_count=0
  while IFS= read -r alignment; do
    [[ -z "$alignment" ]] && continue
    segment_count=$((segment_count + 1))
    if (( alignment < 0x4000 )); then
      echo "$library_path has a LOAD segment aligned to $alignment, below 0x4000." >&2
      exit 1
    fi
  done < <(printf '%s\n' "$program_headers" | awk '$1 == "LOAD" { print $NF }')
  if (( segment_count == 0 )); then
    echo "$library_path has no ELF LOAD segments." >&2
    exit 1
  fi
done < <(zipinfo -1 "$apk_path")

if (( packaged_library_count == 0 )); then
  echo "No native libraries were found in $apk_path." >&2
  exit 1
fi
if (( checked_64_bit_library_count == 0 )); then
  echo "No 64-bit native libraries were found in $apk_path." >&2
  exit 1
fi

echo "Verified 16 KB ZIP alignment for $packaged_library_count native libraries and ELF LOAD alignment for $checked_64_bit_library_count 64-bit libraries."
