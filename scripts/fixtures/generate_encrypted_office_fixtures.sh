#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 5 ]]; then
  cat >&2 <<'USAGE'
usage: generate_encrypted_office_fixtures.sh \
  /absolute/path/to/soffice \
  /absolute/path/to/LibreOffice.app/Contents \
  /absolute/path/to/pinned/libreoffice/source \
  /absolute/path/to/base-fixture-dir \
  /absolute/path/to/output-dir
USAGE
  exit 64
fi

soffice_bin="$1"
libreoffice_contents="$2"
engine_source="$3"
base_dir="$4"
output_dir="$5"
fixture_password="nitro-viewer"
unicode_fixture_password="nitro-文書-🔐"
script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
host_build="$engine_source/instdir_for_build/Contents"
host_frameworks="$host_build/Frameworks"
host_unorc="$host_build/Resources/ure/etc/unorc"
udk_headers="$engine_source/workdir/UnoApiHeadersTarget/udkapi/comprehensive"
office_headers="$engine_source/workdir/UnoApiHeadersTarget/offapi/comprehensive"

for command_name in clang++ install_name_tool shasum; do
  if ! command -v "$command_name" >/dev/null 2>&1; then
    echo "missing encrypted fixture build command: $command_name" >&2
    exit 69
  fi
done

for path in \
  "$soffice_bin" \
  "$script_dir/encrypt_office_fixtures.cxx" \
  "$libreoffice_contents/Resources/fundamentalrc" \
  "$engine_source/config_build/config_global.h" \
  "$engine_source/include/cppuhelper/bootstrap.hxx" \
  "$udk_headers/com/sun/star/bridge/UnoUrlResolver.hpp" \
  "$office_headers/com/sun/star/frame/Desktop.hpp" \
  "$host_unorc" \
  "$host_frameworks/libcppuhelperlo.dylib" \
  "$host_frameworks/libcppulo.dylib" \
  "$host_frameworks/libsallo.dylib" \
  "$host_frameworks/libsalhelperlo.dylib" \
  "$base_dir/document.doc" \
  "$base_dir/document.docx" \
  "$base_dir/document.odt" \
  "$base_dir/spreadsheet.xls" \
  "$base_dir/spreadsheet.xlsx" \
  "$base_dir/spreadsheet.ods" \
  "$base_dir/presentation.pptx" \
  "$base_dir/presentation.ppsx" \
  "$base_dir/presentation.odp"; do
  if [[ ! -e "$path" ]]; then
    echo "missing encrypted fixture input: $path" >&2
    exit 66
  fi
done

mkdir -p "$output_dir"
if [[ -n "$(find "$output_dir" -mindepth 1 -print -quit)" ]]; then
  echo "encrypted fixture output directory must be empty: $output_dir" >&2
  exit 73
fi

temporary_dir="$(mktemp -d "${TMPDIR:-/tmp}/nfv-encrypted-fixtures.XXXXXX")"
office_pid=""
cleanup() {
  if [[ -n "$office_pid" ]]; then
    kill "$office_pid" 2>/dev/null || true
    wait "$office_pid" 2>/dev/null || true
  fi
  rm -rf "$temporary_dir"
}
trap cleanup EXIT

generator_bin="$temporary_dir/encrypt-office-fixtures"
profile_dir="$temporary_dir/profile"
mkdir -p "$profile_dir/cache"

clang++ -std=c++20 -O2 -Wall -Wextra -Werror -DMACOSX -DUNX \
  "$script_dir/encrypt_office_fixtures.cxx" \
  -I"$engine_source/config_build" \
  -I"$engine_source/include" \
  -I"$udk_headers" \
  -I"$office_headers" \
  "$host_frameworks/libcppuhelperlo.dylib" \
  "$host_frameworks/libcppulo.dylib" \
  "$host_frameworks/libsallo.dylib" \
  "$host_frameworks/libsalhelperlo.dylib" \
  -Wl,-headerpad_max_install_names \
  -o "$generator_bin"

for library_name in \
  libcppuhelperlo.dylib \
  libcppulo.dylib \
  libsallo.dylib \
  libsalhelperlo.dylib; do
  install_name_tool \
    -change "@__________________________________________________OOO/$library_name" \
    "$host_frameworks/$library_name" \
    "$generator_bin"
done

uno_port="$((23000 + ($$ % 10000)))"
uno_url="uno:socket,host=127.0.0.1,port=$uno_port;urp;StarOffice.ComponentContext"
HOME="$profile_dir" XDG_CACHE_HOME="$profile_dir/cache" \
  "$soffice_bin" --headless --nologo --nodefault --norestore \
  "-env:UserInstallation=file://$profile_dir" \
  "--accept=socket,host=127.0.0.1,port=$uno_port;urp" &
office_pid="$!"

URE_BOOTSTRAP="vnd.sun.star.pathname:$host_unorc" \
  "$generator_bin" \
  "$uno_url" \
  "$base_dir" \
  "$output_dir" \
  "$fixture_password"

URE_BOOTSTRAP="vnd.sun.star.pathname:$host_unorc" \
  "$generator_bin" \
  "$uno_url" \
  "$base_dir" \
  "$output_dir" \
  "$unicode_fixture_password" \
  "-unicode"

kill "$office_pid" 2>/dev/null || true
wait "$office_pid" 2>/dev/null || true
office_pid=""

for encrypted_path in "$output_dir"/*-password.*; do
  fixture_name="$(basename "$encrypted_path")"
  source_hash_before="$(shasum -a 256 "$encrypted_path")"
  rejection_root="$temporary_dir/passwordless-$fixture_name"
  rejection_profile="$rejection_root/profile"
  rejection_output="$rejection_root/output"
  mkdir -p "$rejection_profile/cache" "$rejection_output"

  if HOME="$rejection_profile" XDG_CACHE_HOME="$rejection_profile/cache" \
    "$soffice_bin" --headless --nologo --nodefault --norestore \
    "-env:UserInstallation=file://$rejection_profile" \
    --convert-to pdf \
    --outdir "$rejection_output" \
    "$encrypted_path" \
    >"$rejection_root/stdout.log" \
    2>"$rejection_root/stderr.log"; then
    echo "passwordless open unexpectedly succeeded: $fixture_name" >&2
    exit 1
  fi

  if [[ -n "$(find "$rejection_output" -mindepth 1 -print -quit)" ]]; then
    echo "passwordless open unexpectedly produced output: $fixture_name" >&2
    exit 1
  fi
  source_hash_after="$(shasum -a 256 "$encrypted_path")"
  if [[ "$source_hash_before" != "$source_hash_after" ]]; then
    echo "passwordless open mutated source bytes: $fixture_name" >&2
    exit 1
  fi
  echo "REJECTED-WITHOUT-PASSWORD|$fixture_name"
done

expected_count=18
actual_count="$(find "$output_dir" -maxdepth 1 -type f | wc -l | tr -d ' ')"
if [[ "$actual_count" -ne "$expected_count" ]]; then
  echo "expected $expected_count encrypted fixtures, found $actual_count" >&2
  exit 1
fi

echo "Verified $actual_count encrypted Office/ODF fixtures with correct-password, incorrect-password, and passwordless-rejection checks."
echo "Passwords: $fixture_password and $unicode_fixture_password"
