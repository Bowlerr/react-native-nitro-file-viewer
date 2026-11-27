#!/usr/bin/env bash
set -euo pipefail

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
repository_root=$(CDPATH= cd -- "$script_dir/../.." && pwd -P)
checkout_dir=${1:-}
android_abi=${2:-}
output_dir=${3:-}

if [[ -z "$checkout_dir" || -z "$android_abi" || -z "$output_dir" ||
      "$checkout_dir" != /* || "$output_dir" != /* ]]; then
  echo "usage: $0 /absolute/path/to/collabora-office <android-abi> /absolute/output/runtime" >&2
  exit 64
fi

if [[ -e "$output_dir" || -L "$output_dir" || -e "${output_dir}.cdx.json" || -L "${output_dir}.cdx.json" ]]; then
  echo "output runtime or SBOM already exists: $output_dir" >&2
  exit 73
fi

requested_output=$output_dir
output_parent=$(dirname -- "$requested_output")
output_name=$(basename -- "$requested_output")
mkdir -p "$output_parent"
temporary_output=$(mktemp -d "$output_parent/.${output_name}.assemble.XXXXXX")
temporary_sbom=$(mktemp "$output_parent/.${output_name}.sbom.XXXXXX")
cleanup() {
  case "$temporary_output" in
    "$output_parent/.${output_name}.assemble."*) rm -rf -- "$temporary_output" ;;
  esac
  case "$temporary_sbom" in
    "$output_parent/.${output_name}.sbom."*) rm -f -- "$temporary_sbom" ;;
  esac
}
trap cleanup EXIT
output_dir=$temporary_output

"$script_dir/verify-android-runtime.sh" "$checkout_dir" "$android_abi"

# shellcheck source=/dev/null
. "$repository_root/third_party/libreoffice/revision.env"
: "${ANDROID_NDK_ROOT:?ANDROID_NDK_ROOT must point to the Android NDK used for the build}"
ndk_properties="$ANDROID_NDK_ROOT/source.properties"
ndk_archive_attestation="$ANDROID_NDK_ROOT/.nitro-file-viewer-archive.env"
if [[ ! -f "$ndk_properties" ]]; then
  echo "cannot read NDK version from $ndk_properties" >&2
  exit 66
fi
if [[ ! -f "$ndk_archive_attestation" || -L "$ndk_archive_attestation" ]]; then
  echo "Android NDK archive attestation is missing or does not match the pinned archive" >&2
  exit 65
fi
if [[ $(wc -l < "$ndk_archive_attestation" | tr -d '[:space:]') -ne 6 ]]; then
  echo "Android NDK archive attestation is missing or does not match the pinned archive" >&2
  exit 65
fi
for ndk_key in \
  ANDROID_NDK_ARCHIVE_NAME \
  ANDROID_NDK_ARCHIVE_URL \
  ANDROID_NDK_ARCHIVE_BYTES \
  ANDROID_NDK_ARCHIVE_SHA1 \
  ANDROID_NDK_ARCHIVE_SHA256 \
  ANDROID_NDK_REVISION; do
  expected_ndk_value=${!ndk_key}
  actual_ndk_value=$(sed -n "s/^${ndk_key}=//p" "$ndk_archive_attestation")
  if [[ "$actual_ndk_value" != "$expected_ndk_value" ]]; then
    echo "Android NDK archive attestation does not match $ndk_key" >&2
    exit 65
  fi
done
ndk_revision=$(sed -n 's/^Pkg\.Revision[[:space:]]*=[[:space:]]*//p' "$ndk_properties" | sed -n '1p')
attested_ndk_revision=$(sed -n 's/^ANDROID_NDK_REVISION=//p' "$ndk_archive_attestation" | sed -n '1p')
if [[ "$ndk_revision" != "$attested_ndk_revision" ]]; then
  echo "installed Android NDK revision does not match its archive attestation: '$ndk_revision'" >&2
  exit 65
fi

engine_dir="$checkout_dir/engine"
engine_android_dir="$engine_dir/android"
android_source_dir="$checkout_dir/android/lib/src/main"
security_metadata="$engine_dir/workdir/NitroFileViewer/security-build.env"

if [[ ! "$ENGINE_SOURCE_DATE_EPOCH" =~ ^[0-9]+$ ]]; then
  echo "LibreOffice source-date epoch is invalid" >&2
  exit 65
fi
export SOURCE_DATE_EPOCH=$ENGINE_SOURCE_DATE_EPOCH
if [[ ! -s "$security_metadata" ]]; then
  echo "missing security build attestation; rebuild with build-android-engine.sh" >&2
  exit 65
fi
attested_patch=$(sed -n 's/^SECURITY_PATCH_SHA256=//p' "$security_metadata" | sed -n '1p')
attested_curl=$(sed -n 's/^CURL_VERSION=//p' "$security_metadata" | sed -n '1p')
attested_compat_patch=$(sed -n 's/^ANDROID_COMPAT_PATCH_SHA256=//p' "$security_metadata" | sed -n '1p')
attested_packaging_patch_set=$(sed -n 's/^ANDROID_PACKAGING_PATCH_SET_SHA256=//p' "$security_metadata" | sed -n '1p')
attested_packaging_ndk=$(sed -n 's/^ANDROID_PACKAGING_NDK_REVISION=//p' "$security_metadata" | sed -n '1p')
attested_projection=$(sed -n 's/^ANDROID_SOURCE_PROJECTION_PATCH_SET_SHA256=//p' "$security_metadata" | sed -n '1p')
attested_postimages=$(sed -n 's/^ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256=//p' "$security_metadata" | sed -n '1p')
attested_platform=$(sed -n 's/^PLATFORM=//p' "$security_metadata" | sed -n '1p')
attested_loader=$(sed -n 's/^PATCHED_LOADER_SHA256=//p' "$security_metadata" | sed -n '1p')
current_loader=$(shasum -a 256 "$engine_dir/desktop/source/lib/init.cxx" | sed 's/[[:space:]].*$//')
if [[ $(rg -c '^ANDROID_SOURCE_PROJECTION_(PATCH_SET|POSTIMAGES)_SHA256=' "$security_metadata") != 2 ||
        "$attested_patch" != "$SECURITY_PATCH_SHA256" ||
      "$attested_curl" != "$CURL_VERSION" ||
      "$attested_compat_patch" != "$ANDROID_COMPAT_PATCH_SHA256" ||
      "$attested_packaging_patch_set" != "$ANDROID_PACKAGING_PATCH_SET_SHA256" ||
      "$attested_packaging_ndk" != "$ANDROID_PACKAGING_NDK_REVISION" ||
      "$attested_projection" != "$ANDROID_SOURCE_PROJECTION_PATCH_SET_SHA256" ||
      "$attested_postimages" != "$ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256" ||
      "$attested_packaging_ndk" != "$ANDROID_NDK_REVISION" ||
      "$attested_platform" != "android-$android_abi" ||
      "$attested_loader" != "$current_loader" ]]; then
  echo "Android engine security build attestation is stale or invalid" >&2
  exit 65
fi
mkdir -p \
  "$output_dir/include" \
  "$output_dir/jniLibs/$android_abi" \
  "$output_dir/assets" \
  "$output_dir/abis" \
  "$output_dir/notices" \
  "$output_dir/source-link"

cp -R "$engine_dir/include/COKit" "$output_dir/include/"
cp "$engine_android_dir/jniLibs/$android_abi"/*.so "$output_dir/jniLibs/$android_abi/"
cp -R "$android_source_dir/assets/." "$output_dir/assets/"
for notice_file in COPYING instdir/LICENSE instdir/NOTICE instdir/LICENSE.html; do
  if [[ ! -s "$engine_dir/$notice_file" ]]; then
    echo "missing LibreOffice redistribution notice: $engine_dir/$notice_file" >&2
    exit 65
  fi
done
cp "$engine_dir/COPYING" "$output_dir/notices/LibreOffice-COPYING.txt"
cp "$engine_dir/instdir/LICENSE" "$output_dir/notices/LibreOffice-LICENSE.txt"
cp "$engine_dir/instdir/NOTICE" "$output_dir/notices/LibreOffice-NOTICE.txt"
cp "$engine_dir/instdir/LICENSE.html" "$output_dir/notices/LibreOffice-LICENSE.html"

# LibreOffice's generated chart UI contains one stale Glade author-machine
# path in an XML comment. It is nonfunctional metadata, but shipping it would
# violate the runtime artifact's private-path leakage gate. Match the pinned
# source line exactly and fail closed if upstream changes its shape.
chart_ui="$output_dir/assets/share/config/soffice.cfg/modules/schart/ui/steppedlinesdlg.ui"
author_home_segment=home
private_path_comment="  <!-- interface-local-resource-path /$author_home_segment/eric/Documents/computers/libreoffice/core/icon-themes/galaxy/chart2 -->"
if [[ ! -s "$chart_ui" ||
      "$(grep -Fxc -- "$private_path_comment" "$chart_ui")" != "1" ]]; then
  echo "expected exactly one pinned private-path comment in $chart_ui" >&2
  exit 65
fi
sanitized_chart_ui="$chart_ui.nitro-file-viewer-sanitized"
awk -v rejected="$private_path_comment" '$0 != rejected' "$chart_ui" > "$sanitized_chart_ui"
mv "$sanitized_chart_ui" "$chart_ui"
if grep -Fq -- "/$author_home_segment/eric/" "$chart_ui"; then
  echo "failed to sanitize the pinned private-path comment in $chart_ui" >&2
  exit 65
fi

if [[ -f "$output_dir/engine-metadata.env" ]]; then
  existing_revision=$(sed -n 's/^ENGINE_REVISION=//p' "$output_dir/engine-metadata.env" | sed -n '1p')
  existing_curl=$(sed -n 's/^CURL_VERSION=//p' "$output_dir/engine-metadata.env" | sed -n '1p')
  existing_patch=$(sed -n 's/^SECURITY_PATCH_SHA256=//p' "$output_dir/engine-metadata.env" | sed -n '1p')
  existing_compat_patch=$(sed -n 's/^ANDROID_COMPAT_PATCH_SHA256=//p' "$output_dir/engine-metadata.env" | sed -n '1p')
  existing_packaging_patch_set=$(sed -n 's/^ANDROID_PACKAGING_PATCH_SET_SHA256=//p' "$output_dir/engine-metadata.env" | sed -n '1p')
  existing_packaging_ndk=$(sed -n 's/^ANDROID_PACKAGING_NDK_REVISION=//p' "$output_dir/engine-metadata.env" | sed -n '1p')
existing_projection=$(sed -n 's/^ANDROID_SOURCE_PROJECTION_PATCH_SET_SHA256=//p' "$output_dir/engine-metadata.env" | sed -n '1p')
existing_postimages=$(sed -n 's/^ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256=//p' "$output_dir/engine-metadata.env" | sed -n '1p')
  if [[ $(rg -c '^ANDROID_SOURCE_PROJECTION_(PATCH_SET|POSTIMAGES)_SHA256=' "$output_dir/engine-metadata.env") != 2 ||
        "$existing_revision" != "$ENGINE_REVISION" ||
        "$existing_curl" != "$CURL_VERSION" ||
        "$existing_patch" != "$SECURITY_PATCH_SHA256" ||
        "$existing_compat_patch" != "$ANDROID_COMPAT_PATCH_SHA256" ||
        "$existing_packaging_patch_set" != "$ANDROID_PACKAGING_PATCH_SET_SHA256" ||
        "$existing_packaging_ndk" != "$ANDROID_PACKAGING_NDK_REVISION" ||
      "$existing_projection" != "$ANDROID_SOURCE_PROJECTION_PATCH_SET_SHA256" ||
      "$existing_postimages" != "$ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256" ]]; then
    echo "assembled runtime revision or security patch mismatch" >&2
    exit 65
  fi
else
  printf '%s\n' \
    "ENGINE_REPOSITORY=$ENGINE_REPOSITORY" \
    "ENGINE_REVISION=$ENGINE_REVISION" \
    "CURL_VERSION=$CURL_VERSION" \
    "SECURITY_PATCH_SHA256=$SECURITY_PATCH_SHA256" \
    "ANDROID_COMPAT_PATCH_SHA256=$ANDROID_COMPAT_PATCH_SHA256" \
    "ANDROID_PACKAGING_PATCH_SET_SHA256=$ANDROID_PACKAGING_PATCH_SET_SHA256" \
    "ANDROID_PACKAGING_NDK_REVISION=$ANDROID_PACKAGING_NDK_REVISION" \
    "ANDROID_SOURCE_PROJECTION_PATCH_SET_SHA256=$ANDROID_SOURCE_PROJECTION_PATCH_SET_SHA256" \
    "ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256=$ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256" > "$output_dir/engine-metadata.env"
fi
mkdir -p "$output_dir/assets/nitro-file-viewer"
cp "$output_dir/engine-metadata.env" \
  "$output_dir/assets/nitro-file-viewer/engine-metadata.env"
printf '%s\n' \
  "ENGINE_REVISION=$ENGINE_REVISION" \
  "CURL_VERSION=$CURL_VERSION" \
  "SECURITY_PATCH_SHA256=$SECURITY_PATCH_SHA256" \
  "ANDROID_COMPAT_PATCH_SHA256=$ANDROID_COMPAT_PATCH_SHA256" \
  "ANDROID_PACKAGING_PATCH_SET_SHA256=$ANDROID_PACKAGING_PATCH_SET_SHA256" \
  "ANDROID_PACKAGING_NDK_REVISION=$ANDROID_PACKAGING_NDK_REVISION" \
    "ANDROID_SOURCE_PROJECTION_PATCH_SET_SHA256=$ANDROID_SOURCE_PROJECTION_PATCH_SET_SHA256" \
    "ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256=$ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256" \
  "ANDROID_ABI=$android_abi" > "$output_dir/abis/$android_abi.env"
cat "$ndk_archive_attestation" >> "$output_dir/abis/$android_abi.env"

node "$script_dir/generate-source-link-sbom.mjs" \
  --engine "$engine_dir" \
  --runtime "$output_dir" \
  --platform android \
  --abi "$android_abi" \
  --output "$output_dir/source-link/$android_abi.cdx.json"
"$script_dir/verify-assembled-android-runtime.sh" "$output_dir" "$android_abi"
node "$script_dir/generate-runtime-sbom.mjs" \
  --runtime "$output_dir" \
  --platform android \
  --output "$temporary_sbom"

mv "$output_dir" "$requested_output"
temporary_output=''
mv "$temporary_sbom" "${requested_output}.cdx.json"
temporary_sbom=''
trap - EXIT
echo "Assembled Android LibreOffice runtime at $requested_output"
