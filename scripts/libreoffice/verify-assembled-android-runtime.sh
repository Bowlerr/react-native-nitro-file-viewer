#!/usr/bin/env bash
set -euo pipefail

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
repository_root=$(CDPATH= cd -- "$script_dir/../.." && pwd -P)
runtime_dir=${1:-}
android_abi=${2:-}
if [[ -z "$runtime_dir" || -z "$android_abi" || "$runtime_dir" != /* ]]; then
  echo "usage: $0 /absolute/path/to/assembled/runtime <android-abi>" >&2
  exit 64
fi

required_paths=(
  "include/COKit/COKit.hxx"
  "include/COKit/COKitInit.h"
  "include/COKit/COKitImportBudget.h"
  "jniLibs/$android_abi/liblo-native-code.so"
  "assets/program/bootstraprc"
  "assets/program/services.rdb"
  "assets/share/registry/main.xcd"
  "assets/unpack/etc/fonts/fonts.conf"
  "assets/nitro-file-viewer/engine-metadata.env"
  "assets/license.html"
  "assets/notice.txt"
  "engine-metadata.env"
  "abis/$android_abi.env"
  "source-link/$android_abi.cdx.json"
  "notices/LibreOffice-COPYING.txt"
  "notices/LibreOffice-LICENSE.txt"
  "notices/LibreOffice-NOTICE.txt"
  "notices/LibreOffice-LICENSE.html"
)

missing=0
for relative_path in "${required_paths[@]}"; do
  if [[ ! -s "$runtime_dir/$relative_path" ]]; then
    echo "missing assembled runtime item: $runtime_dir/$relative_path" >&2
    missing=$((missing + 1))
  fi
done

if (( missing > 0 )); then
  echo "$missing assembled Android runtime items are missing" >&2
  exit 65
fi

# shellcheck source=/dev/null
. "$repository_root/third_party/libreoffice/revision.env"
actual_revision=$(sed -n 's/^ENGINE_REVISION=//p' "$runtime_dir/engine-metadata.env" | sed -n '1p')
actual_curl=$(sed -n 's/^CURL_VERSION=//p' "$runtime_dir/engine-metadata.env" | sed -n '1p')
actual_patch=$(sed -n 's/^SECURITY_PATCH_SHA256=//p' "$runtime_dir/engine-metadata.env" | sed -n '1p')
actual_compat_patch=$(sed -n 's/^ANDROID_COMPAT_PATCH_SHA256=//p' "$runtime_dir/engine-metadata.env" | sed -n '1p')
actual_packaging_patch_set=$(sed -n 's/^ANDROID_PACKAGING_PATCH_SET_SHA256=//p' "$runtime_dir/engine-metadata.env" | sed -n '1p')
actual_packaging_ndk=$(sed -n 's/^ANDROID_PACKAGING_NDK_REVISION=//p' "$runtime_dir/engine-metadata.env" | sed -n '1p')
actual_projection=$(sed -n 's/^ANDROID_SOURCE_PROJECTION_PATCH_SET_SHA256=//p' "$runtime_dir/engine-metadata.env" | sed -n '1p')
actual_postimages=$(sed -n 's/^ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256=//p' "$runtime_dir/engine-metadata.env" | sed -n '1p')
if [[ $(rg -c '^ANDROID_SOURCE_PROJECTION_(PATCH_SET|POSTIMAGES)_SHA256=' "$runtime_dir/engine-metadata.env") != 2 ||
        "$actual_revision" != "$ENGINE_REVISION" ||
      "$actual_curl" != "$CURL_VERSION" ||
      "$actual_patch" != "$SECURITY_PATCH_SHA256" ||
      "$actual_compat_patch" != "$ANDROID_COMPAT_PATCH_SHA256" ||
      "$actual_packaging_patch_set" != "$ANDROID_PACKAGING_PATCH_SET_SHA256" ||
      "$actual_packaging_ndk" != "$ANDROID_PACKAGING_NDK_REVISION" ||
      "$actual_projection" != "$ANDROID_SOURCE_PROJECTION_PATCH_SET_SHA256" ||
      "$actual_postimages" != "$ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256" ||
      "$actual_packaging_ndk" != "$ANDROID_NDK_REVISION" ]]; then
  echo "assembled Android runtime has untrusted engine metadata" >&2
  exit 65
fi

case "$android_abi" in
  arm64-v8a|armeabi-v7a|x86_64|x86) ;;
  *)
    echo "assembled Android runtime declares unsupported ABI: $android_abi" >&2
    exit 65
    ;;
esac

abi_metadata="$runtime_dir/abis/$android_abi.env"
abi_revision=$(sed -n 's/^ENGINE_REVISION=//p' "$abi_metadata" | sed -n '1p')
abi_curl=$(sed -n 's/^CURL_VERSION=//p' "$abi_metadata" | sed -n '1p')
abi_patch=$(sed -n 's/^SECURITY_PATCH_SHA256=//p' "$abi_metadata" | sed -n '1p')
abi_compat_patch=$(sed -n 's/^ANDROID_COMPAT_PATCH_SHA256=//p' "$abi_metadata" | sed -n '1p')
abi_packaging_patch_set=$(sed -n 's/^ANDROID_PACKAGING_PATCH_SET_SHA256=//p' "$abi_metadata" | sed -n '1p')
abi_packaging_ndk=$(sed -n 's/^ANDROID_PACKAGING_NDK_REVISION=//p' "$abi_metadata" | sed -n '1p')
abi_projection=$(sed -n 's/^ANDROID_SOURCE_PROJECTION_PATCH_SET_SHA256=//p' "$abi_metadata" | sed -n '1p')
abi_postimages=$(sed -n 's/^ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256=//p' "$abi_metadata" | sed -n '1p')
declared_abi=$(sed -n 's/^ANDROID_ABI=//p' "$abi_metadata" | sed -n '1p')
ndk_revision=$(sed -n 's/^ANDROID_NDK_REVISION=//p' "$abi_metadata" | sed -n '1p')
ndk_archive_name=$(sed -n 's/^ANDROID_NDK_ARCHIVE_NAME=//p' "$abi_metadata" | sed -n '1p')
ndk_archive_url=$(sed -n 's/^ANDROID_NDK_ARCHIVE_URL=//p' "$abi_metadata" | sed -n '1p')
ndk_archive_bytes=$(sed -n 's/^ANDROID_NDK_ARCHIVE_BYTES=//p' "$abi_metadata" | sed -n '1p')
ndk_archive_sha1=$(sed -n 's/^ANDROID_NDK_ARCHIVE_SHA1=//p' "$abi_metadata" | sed -n '1p')
ndk_archive_sha256=$(sed -n 's/^ANDROID_NDK_ARCHIVE_SHA256=//p' "$abi_metadata" | sed -n '1p')
if [[ $(rg -c '^ANDROID_SOURCE_PROJECTION_(PATCH_SET|POSTIMAGES)_SHA256=' "$abi_metadata") != 2 ||
        "$abi_revision" != "$ENGINE_REVISION" ||
      "$abi_curl" != "$CURL_VERSION" ||
      "$abi_patch" != "$SECURITY_PATCH_SHA256" ||
      "$abi_compat_patch" != "$ANDROID_COMPAT_PATCH_SHA256" ||
      "$abi_packaging_patch_set" != "$ANDROID_PACKAGING_PATCH_SET_SHA256" ||
      "$abi_packaging_ndk" != "$ANDROID_PACKAGING_NDK_REVISION" ||
      "$abi_projection" != "$ANDROID_SOURCE_PROJECTION_PATCH_SET_SHA256" ||
      "$abi_postimages" != "$ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256" ||
      "$abi_packaging_ndk" != "$ndk_revision" ||
      "$declared_abi" != "$android_abi" ||
      "$ndk_revision" != "$ANDROID_NDK_REVISION" ||
      "$ndk_archive_name" != "$ANDROID_NDK_ARCHIVE_NAME" ||
      "$ndk_archive_url" != "$ANDROID_NDK_ARCHIVE_URL" ||
      "$ndk_archive_bytes" != "$ANDROID_NDK_ARCHIVE_BYTES" ||
      "$ndk_archive_sha1" != "$ANDROID_NDK_ARCHIVE_SHA1" ||
      "$ndk_archive_sha256" != "$ANDROID_NDK_ARCHIVE_SHA256" ]]; then
  echo "assembled Android runtime has inconsistent ABI metadata for $android_abi" >&2
  exit 65
fi
if [[ $(rg -c '^ANDROID_NDK_(?:ARCHIVE_(?:NAME|URL|BYTES|SHA1|SHA256)|REVISION)=' "$abi_metadata") -ne 6 ]]; then
  echo "assembled Android runtime has duplicate or incomplete NDK provenance for $android_abi" >&2
  exit 65
fi
if ! cmp -s \
  "$runtime_dir/engine-metadata.env" \
  "$runtime_dir/assets/nitro-file-viewer/engine-metadata.env"; then
  echo "assembled Android runtime has inconsistent packaged engine metadata" >&2
  exit 65
fi

"$script_dir/verify-android-cokit-symbols.sh" \
  "$runtime_dir/jniLibs/$android_abi/liblo-native-code.so"
"$script_dir/verify-android-alignment.sh" \
  "$runtime_dir/jniLibs/$android_abi" "$android_abi"
node "$script_dir/verify-source-link-sbom.mjs" \
  --runtime "$runtime_dir" \
  --sbom "$runtime_dir/source-link/$android_abi.cdx.json" \
  --platform android \
  --abi "$android_abi"

artifact_leak_pattern='/Users/|/home/|/Volumes/[A-Za-z0-9._-]+/|/work/build/|[A-Za-z]:\\Users\\|NITRO_FILE_VIEWER_LIBREOFFICE_[A-Z_]*=|\b(AKIA|ASIA)[A-Z0-9]{16}\b|\bgh[pousr]_[A-Za-z0-9]{30,255}\b|\bgithub_pat_[A-Za-z0-9_]{50,255}\b|\bnpm_[A-Za-z0-9]{30,255}\b|\bxox[baprs]-[A-Za-z0-9-]{20,255}\b|https?://[^/[:space:]:@]+:[^/[:space:]@]+@'
private_key_block_pattern='-{5}BEGIN (RSA |EC |DSA |OPENSSH )?PRIVATE KEY-{5}[[:space:]A-Za-z0-9+/=,:()._-]+-{5}END (RSA |EC |DSA |OPENSSH )?PRIVATE KEY-{5}|-{5}BEGIN PGP PRIVATE KEY BLOCK-{5}[[:space:]A-Za-z0-9+/=,:()._-]+-{5}END PGP PRIVATE KEY BLOCK-{5}'
if rg -a -q "$artifact_leak_pattern" "$runtime_dir" ||
   rg -a -U -q -- "$private_key_block_pattern" "$runtime_dir"; then
  echo "assembled Android runtime exposes a private build path, environment setting, or credential material" >&2
  exit 65
fi
echo "Assembled Android runtime is complete for $android_abi."
