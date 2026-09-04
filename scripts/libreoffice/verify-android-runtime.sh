#!/usr/bin/env bash
set -euo pipefail

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
checkout_dir=${1:-}
android_abi=${2:-}
if [[ -z "$checkout_dir" || -z "$android_abi" || "$checkout_dir" != /* ]]; then
  echo "usage: $0 /absolute/path/to/collabora-office <android-abi>" >&2
  exit 64
fi

engine_android="$checkout_dir/engine/android"
jni_dir="$engine_android/jniLibs/$android_abi"
asset_dir="$checkout_dir/android/lib/src/main/assets"

required_libraries=(
  libc++_shared.so
  libfreebl3.so
  liblo-native-code.so
  libnspr4.so
  libnss3.so
  libnssckbi.so
  libnssdbm3.so
  libnssutil3.so
  libplc4.so
  libplds4.so
  libsmime3.so
  libsoftokn3.so
  libsqlite3.so
  libssl3.so
)

required_assets=(
  "$asset_dir/program/bootstraprc"
  "$asset_dir/program/fundamentalrc"
  "$asset_dir/program/services.rdb"
  "$asset_dir/program/unorc"
  "$asset_dir/program/versionrc"
  "$asset_dir/unpack/etc/fonts/fonts.conf"
  "$asset_dir/unpack/program/offapi.rdb"
  "$asset_dir/unpack/program/oovbaapi.rdb"
  "$asset_dir/unpack/program/sofficerc"
  "$asset_dir/unpack/program/udkapi.rdb"
  "$asset_dir/share/registry/main.xcd"
  "$asset_dir/share/registry/res/registry_en-US.xcd"
  "$asset_dir/license.html"
  "$asset_dir/notice.txt"
)

missing=0
for library in "${required_libraries[@]}"; do
  if [[ ! -s "$jni_dir/$library" ]]; then
    echo "missing Android engine library: $jni_dir/$library" >&2
    missing=$((missing + 1))
  fi
done

for asset in "${required_assets[@]}"; do
  if [[ ! -s "$asset" ]]; then
    echo "missing Android engine runtime asset: $asset" >&2
    missing=$((missing + 1))
  fi
done

if [[ ! -d "$asset_dir/share/filter" || ! -d "$asset_dir/share/registry" ]]; then
  echo "missing LibreOffice filter or registry runtime directories under $asset_dir/share" >&2
  missing=$((missing + 1))
fi

font_file=$(find "$asset_dir/unpack/user/fonts" -type f -name '*.ttf' -print -quit 2>/dev/null || true)
if [[ -z "$font_file" ]]; then
  echo "missing bundled fallback fonts under $asset_dir/unpack/user/fonts" >&2
  missing=$((missing + 1))
fi

if (( missing > 0 )); then
  echo "$missing required Android LibreOffice runtime items are missing" >&2
  exit 65
fi

"$script_dir/verify-android-alignment.sh" "$jni_dir" "$android_abi"
echo "Android LibreOffice runtime bundle is complete for $android_abi."
