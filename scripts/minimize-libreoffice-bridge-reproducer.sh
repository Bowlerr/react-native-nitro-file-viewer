#!/usr/bin/env bash
set -euo pipefail

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
repository_root=$(CDPATH= cd -- "$script_dir/.." && pwd -P)
if [[ $# -ne 3 ]]; then
  echo "usage: minimize-libreoffice-bridge-reproducer.sh <input> <output> <literal-signature>" >&2
  exit 64
fi

input=$1
output=$2
signature=$3
compiler=${CXX:-clang++}
if [[ ! -f "$input" || ! -r "$input" ]]; then
  echo "The reproducer must be a readable regular file." >&2
  exit 66
fi
if [[ -e "$output" || -e "$output.report.json" ]]; then
  echo "Refusing to overwrite an existing minimized reproducer or report." >&2
  exit 73
fi
if [[ -z "$signature" || ${#signature} -gt 512 || "$signature" == *$'\n'* ]]; then
  echo "The literal diagnostic signature must contain 1 through 512 characters on one line." >&2
  exit 64
fi
if ! command -v "$compiler" >/dev/null 2>&1; then
  echo "C++ compiler is unavailable: $compiler" >&2
  exit 69
fi

temporary_root=$(mktemp -d "${TMPDIR:-/tmp}/nitro-libreoffice-reproducer.XXXXXX")
cleanup() {
  if [[ -n "$temporary_root" && "$temporary_root" == "${TMPDIR:-/tmp}"/nitro-libreoffice-reproducer.* ]]; then
    rm -rf -- "$temporary_root"
  fi
}
trap cleanup EXIT

binary="$temporary_root/libreoffice-bridge-fuzz-replay"
instrumented_flags=(
  -std=c++20
  -O1
  -g
  -Wall
  -Wextra
  -Werror
  -fno-omit-frame-pointer
  -fno-sanitize-recover=undefined
  -fsanitize=undefined
)
"$compiler" "${instrumented_flags[@]}" \
  "$repository_root/cpp/libreoffice/NitroLegacyPptCrypto.cpp" \
  "$repository_root/cpp/libreoffice/NitroLibreOfficeKitBridge.cpp" \
  "$repository_root/cpp/libreoffice/NitroLibreOfficeKitParsing.cpp" \
  "$repository_root/tests/libreoffice_bridge_fuzzer.cpp" \
  "$repository_root/tests/libreoffice_bridge_fuzz_replay.cpp" \
  -lz \
  -o "$binary"

node "$repository_root/scripts/minimize-fuzz-reproducer.mjs" \
  "$binary" "$input" "$output" "$signature"
