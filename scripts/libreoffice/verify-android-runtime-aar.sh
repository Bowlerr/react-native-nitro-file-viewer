#!/usr/bin/env bash
set -euo pipefail

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
repository_root=$(CDPATH= cd -- "$script_dir/../.." && pwd -P)
aar_path=${1:-}
expected_version=${2:-}

if [[ -z "$aar_path" || -z "$expected_version" || "$aar_path" != /* ]]; then
  echo "usage: $0 /absolute/path/runtime.aar <version>" >&2
  exit 64
fi
if [[ ! -f "$aar_path" || -L "$aar_path" ]]; then
  echo "Android runtime AAR is missing or is a symlink: $aar_path" >&2
  exit 66
fi
if [[ ! "$expected_version" =~ ^([0-9]+\.[0-9]+\.[0-9]+)([.-][0-9A-Za-z.-]+)?$ ]]; then
  echo "invalid runtime version: $expected_version" >&2
  exit 64
fi
expected_prefab_version=${BASH_REMATCH[1]}

# shellcheck source=/dev/null
. "$repository_root/third_party/libreoffice/revision.env"
# shellcheck source=/dev/null
. "$repository_root/third_party/libreoffice/distribution.env"

android_packaging_manifest="$repository_root/third_party/libreoffice/android-packaging-patches.sha256"
if [[ ! "$ANDROID_PACKAGING_PATCH_SET_SHA256" =~ ^[0-9a-f]{64}$ ||
      ! "$ANDROID_PACKAGING_NDK_REVISION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ||
      "$ANDROID_PACKAGING_NDK_REVISION" != "$ANDROID_NDK_REVISION" ]]; then
  echo "Android packaging identity is missing or inconsistent in revision.env" >&2
  exit 65
fi
if [[ ! -f "$android_packaging_manifest" || -L "$android_packaging_manifest" ]]; then
  echo "Android packaging patch manifest is missing or unsafe" >&2
  exit 66
fi
actual_android_packaging_manifest_sha=$(shasum -a 256 \
  "$android_packaging_manifest" | sed 's/[[:space:]].*$//')
if [[ "$actual_android_packaging_manifest_sha" != "$ANDROID_PACKAGING_PATCH_SET_SHA256" ]] ||
   ! (cd "$(dirname -- "$android_packaging_manifest")" &&
      shasum -a 256 -c "$(basename -- "$android_packaging_manifest")" >/dev/null); then
  echo "Android packaging patch manifest does not match revision.env" >&2
  exit 65
fi

temporary_root=$(mktemp -d "${TMPDIR:-/tmp}/nitro-file-viewer-aar-verify.XXXXXX")
cleanup() {
  case "$temporary_root" in
    "${TMPDIR:-/tmp}"/nitro-file-viewer-aar-verify.*) rm -rf -- "$temporary_root" ;;
  esac
}
trap cleanup EXIT

if ! unzip -tqq "$aar_path"; then
  echo "Android runtime AAR is not a valid ZIP archive." >&2
  exit 65
fi
unzip -Z1 "$aar_path" > "$temporary_root/entries.txt"
if [[ -n "$(LC_ALL=C sort "$temporary_root/entries.txt" | uniq -d)" ]]; then
  echo "Android runtime AAR contains duplicate ZIP entries." >&2
  exit 65
fi
LC_ALL=C tr '[:upper:]' '[:lower:]' < "$temporary_root/entries.txt" | \
  LC_ALL=C sort | uniq -d > "$temporary_root/case-colliding-entries.txt"
if [[ -s "$temporary_root/case-colliding-entries.txt" ]]; then
  echo "Android runtime AAR contains case-colliding ZIP entries." >&2
  exit 65
fi
unzip -Z -l "$aar_path" > "$temporary_root/entries-long.txt"
if awk 'substr($1, 1, 1) == "l" { found=1 } END { exit found ? 0 : 1 }' \
  "$temporary_root/entries-long.txt"; then
  echo "Android runtime AAR contains a symbolic link." >&2
  exit 65
fi
while IFS= read -r entry; do
  if [[ -z "$entry" || "$entry" == /* || "$entry" == *\\* ||
        "$entry" == ../* || "$entry" == */../* || "$entry" == */.. ]]; then
    echo "Android runtime AAR contains an unsafe path: $entry" >&2
    exit 65
  fi
  lower_entry=$(printf '%s' "$entry" | tr '[:upper:]' '[:lower:]')
  case "$lower_entry" in
    .git/*|*/.git/*|fixtures/*|*/fixtures/*|tests/*|*/tests/*|source/*|*/source/*|*.keystore|*.jks|*.p12|*.pem|*.key)
      echo "Android runtime AAR contains forbidden material: $entry" >&2
      exit 65
      ;;
  esac
done < "$temporary_root/entries.txt"

required_entries=(
  "AndroidManifest.xml"
  "assets/program/bootstraprc"
  "assets/program/services.rdb"
  "assets/share/registry/main.xcd"
  "assets/nitro-file-viewer/engine-metadata.env"
  "assets/nitro-file-viewer/distribution.env"
  "assets/nitro-file-viewer/notices/LibreOffice-COPYING.txt"
  "assets/nitro-file-viewer/notices/LibreOffice-LICENSE.txt"
  "assets/nitro-file-viewer/notices/LibreOffice-NOTICE.txt"
  "assets/nitro-file-viewer/notices/LibreOffice-LICENSE.html"
  "prefab/prefab.json"
  "prefab/modules/cokit/module.json"
  "prefab/modules/cokit/include/COKit/COKit.hxx"
  "prefab/modules/cokit/include/COKit/COKitInit.h"
  "prefab/modules/cokit/include/COKit/COKitImportBudget.h"
)
for entry in "${required_entries[@]}"; do
  if ! rg -Fxq "$entry" "$temporary_root/entries.txt"; then
    echo "Android runtime AAR is missing $entry" >&2
    exit 65
  fi
done

expected_abis=(arm64-v8a armeabi-v7a x86_64 x86)
for abi in "${expected_abis[@]}"; do
  if ! rg -q "^jni/$abi/[^/]+[.]so$" "$temporary_root/entries.txt"; then
    echo "Android runtime AAR has no native libraries for $abi" >&2
    exit 65
  fi
  if ! rg -Fxq "assets/nitro-file-viewer/abis/$abi.env" "$temporary_root/entries.txt"; then
    echo "Android runtime AAR has no provenance for $abi" >&2
    exit 65
  fi
  if ! rg -Fxq "assets/nitro-file-viewer/source-link/$abi.cdx.json" \
    "$temporary_root/entries.txt"; then
    echo "Android runtime AAR has no source-link SBOM for $abi" >&2
    exit 65
  fi
done
unexpected_abis=$(sed -n 's#^jni/\([^/]*\)/.*[.]so$#\1#p' "$temporary_root/entries.txt" |
  LC_ALL=C sort -u |
  while IFS= read -r abi; do
    if [[ "$abi" != arm64-v8a && "$abi" != armeabi-v7a &&
      "$abi" != x86_64 && "$abi" != x86 ]]; then
      printf '%s\n' "$abi"
    fi
  done)
if [[ -n "$unexpected_abis" ]]; then
  echo "Android runtime AAR contains unexpected ABIs: $unexpected_abis" >&2
  exit 65
fi

unzip -q "$aar_path" -d "$temporary_root/unpacked"
if find "$temporary_root/unpacked" -type l -print -quit | rg -q .; then
  echo "Android runtime AAR contains a symbolic link." >&2
  exit 65
fi
if rg -qi 'uses-permission|android[.]permission[.](INTERNET|ACCESS_NETWORK_STATE)' \
  "$temporary_root/unpacked/AndroidManifest.xml"; then
  echo "Android runtime AAR must not request Android permissions." >&2
  exit 65
fi

metadata="$temporary_root/unpacked/assets/nitro-file-viewer/engine-metadata.env"
actual_revision=$(sed -n 's/^ENGINE_REVISION=//p' "$metadata" | sed -n '1p')
actual_curl=$(sed -n 's/^CURL_VERSION=//p' "$metadata" | sed -n '1p')
actual_patch=$(sed -n 's/^SECURITY_PATCH_SHA256=//p' "$metadata" | sed -n '1p')
actual_compat_patch=$(sed -n 's/^ANDROID_COMPAT_PATCH_SHA256=//p' "$metadata" | sed -n '1p')
actual_packaging_patch=$(sed -n 's/^ANDROID_PACKAGING_PATCH_SET_SHA256=//p' "$metadata" | sed -n '1p')
actual_packaging_ndk=$(sed -n 's/^ANDROID_PACKAGING_NDK_REVISION=//p' "$metadata" | sed -n '1p')
distribution="$temporary_root/unpacked/assets/nitro-file-viewer/distribution.env"
actual_version=$(sed -n 's/^RUNTIME_VERSION=//p' "$distribution" | sed -n '1p')
actual_group=$(sed -n 's/^ANDROID_RUNTIME_GROUP=//p' "$distribution" | sed -n '1p')
actual_artifact=$(sed -n 's/^ANDROID_RUNTIME_ARTIFACT=//p' "$distribution" | sed -n '1p')
actual_min_api=$(sed -n 's/^ANDROID_MIN_API=//p' "$distribution" | sed -n '1p')
distribution_curl=$(sed -n 's/^CURL_VERSION=//p' "$distribution" | sed -n '1p')
distribution_compat_patch=$(sed -n 's/^ANDROID_COMPAT_PATCH_SHA256=//p' "$distribution" | sed -n '1p')
distribution_packaging_patch=$(sed -n 's/^ANDROID_PACKAGING_PATCH_SET_SHA256=//p' "$distribution" | sed -n '1p')
distribution_packaging_ndk=$(sed -n 's/^ANDROID_PACKAGING_NDK_REVISION=//p' "$distribution" | sed -n '1p')
distribution_runtime_sbom=$(sed -n 's/^RUNTIME_SBOM_SHA256=//p' "$distribution" | sed -n '1p')
if [[ "$actual_revision" != "$ENGINE_REVISION" ||
      "$actual_curl" != "$CURL_VERSION" ||
      "$actual_patch" != "$SECURITY_PATCH_SHA256" ||
      "$actual_compat_patch" != "$ANDROID_COMPAT_PATCH_SHA256" ||
      "$actual_packaging_patch" != "$ANDROID_PACKAGING_PATCH_SET_SHA256" ||
      "$actual_packaging_ndk" != "$ANDROID_PACKAGING_NDK_REVISION" ||
      "$actual_version" != "$expected_version" ||
      "$actual_group" != "$ANDROID_RUNTIME_GROUP" ||
      "$actual_artifact" != "$ANDROID_RUNTIME_ARTIFACT" ||
      "$actual_min_api" != "$ANDROID_MIN_API" ||
      "$distribution_curl" != "$CURL_VERSION" ||
      "$distribution_compat_patch" != "$ANDROID_COMPAT_PATCH_SHA256" ||
      "$distribution_packaging_patch" != "$ANDROID_PACKAGING_PATCH_SET_SHA256" ||
      "$distribution_packaging_ndk" != "$ANDROID_PACKAGING_NDK_REVISION" ||
      ! "$distribution_runtime_sbom" =~ ^[0-9a-f]{64}$ ||
      $(rg -c '^ANDROID_PACKAGING_(?:PATCH_SET_SHA256|NDK_REVISION)=' "$metadata") -ne 2 ||
      $(rg -c '^ANDROID_PACKAGING_(?:PATCH_SET_SHA256|NDK_REVISION)=' "$distribution") -ne 2 ||
      $(rg -c '^RUNTIME_SBOM_SHA256=' "$distribution") -ne 1 ]]; then
  echo "Android runtime AAR metadata does not match the pinned distribution." >&2
  exit 65
fi

if ! rg -Fq "\"version\": \"$expected_prefab_version\"" \
  "$temporary_root/unpacked/prefab/prefab.json"; then
  echo "Android runtime AAR Prefab version is stale or incompatible with CMake." >&2
  exit 65
fi

for abi in "${expected_abis[@]}"; do
  abi_metadata="$temporary_root/unpacked/assets/nitro-file-viewer/abis/$abi.env"
  abi_revision=$(sed -n 's/^ENGINE_REVISION=//p' "$abi_metadata" | sed -n '1p')
  abi_curl=$(sed -n 's/^CURL_VERSION=//p' "$abi_metadata" | sed -n '1p')
  abi_security_patch=$(sed -n 's/^SECURITY_PATCH_SHA256=//p' "$abi_metadata" | sed -n '1p')
  abi_compat_patch=$(sed -n 's/^ANDROID_COMPAT_PATCH_SHA256=//p' "$abi_metadata" | sed -n '1p')
  abi_packaging_patch=$(sed -n 's/^ANDROID_PACKAGING_PATCH_SET_SHA256=//p' "$abi_metadata" | sed -n '1p')
  abi_packaging_ndk=$(sed -n 's/^ANDROID_PACKAGING_NDK_REVISION=//p' "$abi_metadata" | sed -n '1p')
  declared_abi=$(sed -n 's/^ANDROID_ABI=//p' "$abi_metadata" | sed -n '1p')
  ndk_revision=$(sed -n 's/^ANDROID_NDK_REVISION=//p' "$abi_metadata" | sed -n '1p')
  ndk_archive_name=$(sed -n 's/^ANDROID_NDK_ARCHIVE_NAME=//p' "$abi_metadata" | sed -n '1p')
  ndk_archive_url=$(sed -n 's/^ANDROID_NDK_ARCHIVE_URL=//p' "$abi_metadata" | sed -n '1p')
  ndk_archive_bytes=$(sed -n 's/^ANDROID_NDK_ARCHIVE_BYTES=//p' "$abi_metadata" | sed -n '1p')
  ndk_archive_sha1=$(sed -n 's/^ANDROID_NDK_ARCHIVE_SHA1=//p' "$abi_metadata" | sed -n '1p')
  ndk_archive_sha256=$(sed -n 's/^ANDROID_NDK_ARCHIVE_SHA256=//p' "$abi_metadata" | sed -n '1p')
  if [[ "$abi_revision" != "$ENGINE_REVISION" ||
        "$abi_curl" != "$CURL_VERSION" ||
        "$abi_security_patch" != "$SECURITY_PATCH_SHA256" ||
        "$abi_compat_patch" != "$ANDROID_COMPAT_PATCH_SHA256" ||
        "$abi_packaging_patch" != "$ANDROID_PACKAGING_PATCH_SET_SHA256" ||
        "$abi_packaging_ndk" != "$ANDROID_PACKAGING_NDK_REVISION" ||
        "$declared_abi" != "$abi" ||
        "$ndk_revision" != "$ANDROID_NDK_REVISION" ||
        "$ndk_archive_name" != "$ANDROID_NDK_ARCHIVE_NAME" ||
        "$ndk_archive_url" != "$ANDROID_NDK_ARCHIVE_URL" ||
        "$ndk_archive_bytes" != "$ANDROID_NDK_ARCHIVE_BYTES" ||
        "$ndk_archive_sha1" != "$ANDROID_NDK_ARCHIVE_SHA1" ||
        "$ndk_archive_sha256" != "$ANDROID_NDK_ARCHIVE_SHA256" ||
        $(rg -c '^ANDROID_PACKAGING_(?:PATCH_SET_SHA256|NDK_REVISION)=' "$abi_metadata") -ne 2 ||
        $(rg -c '^ANDROID_NDK_(?:ARCHIVE_(?:NAME|URL|BYTES|SHA1|SHA256)|REVISION)=' "$abi_metadata") -ne 6 ]]; then
    echo "Android runtime AAR has invalid provenance for $abi." >&2
    exit 65
  fi
  "$script_dir/verify-android-cokit-symbols.sh" \
    "$temporary_root/unpacked/jni/$abi/liblo-native-code.so" >/dev/null
  "$script_dir/verify-android-alignment.sh" \
    "$temporary_root/unpacked/jni/$abi" "$abi" >/dev/null
  node "$script_dir/verify-source-link-sbom.mjs" \
    --runtime "$temporary_root/unpacked" \
    --sbom "$temporary_root/unpacked/assets/nitro-file-viewer/source-link/$abi.cdx.json" \
    --platform android \
    --abi "$abi" \
    --engine-metadata "$metadata" \
    --abi-metadata "$abi_metadata" \
    --native-dir "$temporary_root/unpacked/jni/$abi" >/dev/null
done

artifact_leak_pattern='/Users/|/home/|/Volumes/[A-Za-z0-9._-]+/|[A-Za-z]:\\Users\\|NITRO_FILE_VIEWER_LIBREOFFICE_[A-Z_]*=|\b(AKIA|ASIA)[A-Z0-9]{16}\b|\bgh[pousr]_[A-Za-z0-9]{30,255}\b|\bgithub_pat_[A-Za-z0-9_]{50,255}\b|\bnpm_[A-Za-z0-9]{30,255}\b|\bxox[baprs]-[A-Za-z0-9-]{20,255}\b|https?://[^/[:space:]:@]+:[^/[:space:]@]+@'
private_key_block_pattern='-{5}BEGIN (RSA |EC |DSA |OPENSSH )?PRIVATE KEY-{5}[[:space:]A-Za-z0-9+/=,:()._-]+-{5}END (RSA |EC |DSA |OPENSSH )?PRIVATE KEY-{5}|-{5}BEGIN PGP PRIVATE KEY BLOCK-{5}[[:space:]A-Za-z0-9+/=,:()._-]+-{5}END PGP PRIVATE KEY BLOCK-{5}'
if rg -a -q "$artifact_leak_pattern" "$temporary_root/unpacked" ||
   rg -a -U -q -- "$private_key_block_pattern" "$temporary_root/unpacked"; then
  echo "Android runtime AAR exposes a private build path, environment setting, or credential material." >&2
  exit 65
fi

echo "Android LibreOffice runtime AAR verified for four ABIs and API $ANDROID_MIN_API."
