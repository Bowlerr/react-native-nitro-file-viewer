#!/usr/bin/env bash
set -euo pipefail

artifact_dir=${1:-}
android_abi=${2:-}
if [[ -z "$artifact_dir" || -z "$android_abi" || "$artifact_dir" != /* ]]; then
  echo "usage: $0 /absolute/path/containing/android/shared-libraries <android-abi>" >&2
  exit 64
fi

case "$android_abi" in
  arm64-v8a|x86_64) require_16kb_elf_alignment=1 ;;
  armeabi-v7a|x86) require_16kb_elf_alignment=0 ;;
  *)
    echo "unsupported Android ABI: $android_abi" >&2
    exit 64
    ;;
esac

objdump=''
if [[ -n "${ANDROID_NDK_ROOT:-}" ]]; then
  host_tag=linux-x86_64
  if [[ "$(uname -s)" == "Darwin" ]]; then
    host_tag=darwin-x86_64
  fi
  objdump="$ANDROID_NDK_ROOT/toolchains/llvm/prebuilt/$host_tag/bin/llvm-objdump"
  if [[ ! -x "$objdump" ]]; then
    echo "llvm-objdump not found at $objdump" >&2
    exit 69
  fi
elif command -v llvm-objdump >/dev/null 2>&1; then
  objdump=$(command -v llvm-objdump)
elif [[ "$(uname -s)" == "Darwin" ]] && xcrun --find llvm-objdump >/dev/null 2>&1; then
  objdump=$(xcrun --find llvm-objdump)
else
  echo "llvm-objdump is required; set ANDROID_NDK_ROOT or install an LLVM toolchain" >&2
  exit 69
fi

library_count=0
failure_count=0
while IFS= read -r -d '' library; do
  library_count=$((library_count + 1))
  library_failed=0
  segment_count=0
  while IFS= read -r load_line; do
    segment_count=$((segment_count + 1))
    if [[ "$load_line" =~ align[[:space:]]+2\*\*([0-9]+)([[:space:]]|$) ]]; then
      alignment_power=${BASH_REMATCH[1]}
      if (( require_16kb_elf_alignment == 1 && alignment_power < 14 )); then
        echo "UNALIGNED: $library ($load_line)" >&2
        library_failed=1
      fi
    else
      echo "INVALID ELF: $library has an unparseable LOAD alignment ($load_line)" >&2
      library_failed=1
    fi
  done < <("$objdump" -p "$library" | sed -n '/LOAD/p')
  if (( segment_count == 0 )); then
    echo "INVALID ELF: $library has no LOAD segments" >&2
    library_failed=1
  fi
  if (( library_failed == 0 )); then
    if (( require_16kb_elf_alignment == 1 )); then
      echo "ALIGNED: $library"
    else
      echo "VALID 32-BIT ELF: $library"
    fi
  else
    failure_count=$((failure_count + 1))
  fi
done < <(find "$artifact_dir" -type f -name '*.so' -print0)

if (( library_count == 0 )); then
  echo "no .so files found under $artifact_dir" >&2
  exit 66
fi

if (( failure_count > 0 )); then
  if (( require_16kb_elf_alignment == 1 )); then
    echo "$failure_count of $library_count libraries failed 16 KB ELF alignment" >&2
  else
    echo "$failure_count of $library_count 32-bit libraries failed ELF validation" >&2
  fi
  exit 65
fi

if (( require_16kb_elf_alignment == 1 )); then
  echo "All $library_count shared libraries meet the 16 KB ELF segment-alignment gate."
else
  echo "All $library_count 32-bit shared libraries contain valid ELF LOAD segments; 16 KB ELF alignment is required only for 64-bit Android ABIs."
fi
