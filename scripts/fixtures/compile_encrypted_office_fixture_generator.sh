#!/usr/bin/env bash
set -euo pipefail

engine_source=${1:-}
if [[ $# -ne 1 || -z "$engine_source" || "$engine_source" != /* ]]; then
  echo "usage: $0 /absolute/path/to/pinned/libreoffice/engine" >&2
  exit 64
fi

if ! command -v clang++ >/dev/null 2>&1; then
  echo "clang++ is required to compile-check the encrypted fixture generator" >&2
  exit 69
fi

script_directory=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
generator_source="$script_directory/encrypt_office_fixtures.cxx"
config_include="$engine_source/config_build"
source_include="$engine_source/include"
udk_include="$engine_source/workdir/UnoApiHeadersTarget/udkapi/comprehensive"
office_include="$engine_source/workdir/UnoApiHeadersTarget/offapi/comprehensive"

for required_path in \
  "$generator_source" \
  "$config_include/config_global.h" \
  "$source_include/cppuhelper/bootstrap.hxx" \
  "$udk_include/com/sun/star/bridge/UnoUrlResolver.hpp" \
  "$office_include/com/sun/star/frame/Desktop.hpp"; do
  if [[ ! -f "$required_path" ]]; then
    echo "missing encrypted fixture compile input: $required_path" >&2
    exit 66
  fi
done

clang++ \
  -std=c++20 \
  -O2 \
  -Wall \
  -Wextra \
  -Werror \
  -DMACOSX \
  -DUNX \
  -fsyntax-only \
  -I"$config_include" \
  -I"$source_include" \
  -I"$udk_include" \
  -I"$office_include" \
  "$generator_source"

echo "Encrypted Office fixture generator passed the compiler syntax gate."
