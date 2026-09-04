#!/usr/bin/env bash
set -euo pipefail

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
repository_root=$(CDPATH= cd -- "$script_dir/../.." && pwd -P)
checkout_dir=${1:-}
platform=${2:-}

if [[ -z "$checkout_dir" || -z "$platform" || "$checkout_dir" != /* ]]; then
  echo "usage: $0 /absolute/path/to/collabora-office <platform>" >&2
  exit 64
fi

# shellcheck source=/dev/null
. "$repository_root/third_party/libreoffice/revision.env"
actual_revision=$(git -C "$checkout_dir" rev-parse HEAD)
if [[ "$actual_revision" != "$ENGINE_REVISION" ]]; then
  echo "engine revision mismatch while recording build metadata" >&2
  exit 65
fi

security_manifest="$repository_root/third_party/libreoffice/security-patches.sha256"
actual_manifest_sha=$(shasum -a 256 "$security_manifest" | sed 's/[[:space:]].*$//')
if [[ "$actual_manifest_sha" != "$SECURITY_PATCH_SHA256" ]] ||
   ! (cd "$(dirname -- "$security_manifest")" &&
      shasum -a 256 -c "$(basename -- "$security_manifest")" >/dev/null); then
  echo "security-patch manifest is stale; refusing to attest the build" >&2
  exit 65
fi
for security_patch in \
  "$repository_root/third_party/libreoffice/patches/0001-force-inert-viewer-loads.patch" \
  "$repository_root/third_party/libreoffice/patches/0004-curl-8.21.0.patch"; do
  if ! git -C "$checkout_dir" apply --reverse --check "$security_patch"; then
    echo "security patch is not applied; refusing to attest the build: $security_patch" >&2
    exit 65
  fi
done

source_file="$checkout_dir/engine/desktop/source/lib/init.cxx"
if ! rg -Fq "CURL_TARBALL := curl-$CURL_VERSION.tar.xz" \
  "$checkout_dir/engine/download.lst"; then
  echo "curl 8.21.0 pin is missing; refusing to attest the build" >&2
  exit 65
fi

android_compat_metadata=()
if [[ "$platform" == android-* ]]; then
  android_manifest="$repository_root/third_party/libreoffice/android-compatibility-patches.sha256"
  actual_android_manifest_sha=$(shasum -a 256 "$android_manifest" | sed 's/[[:space:]].*$//')
  if [[ "$actual_android_manifest_sha" != "$ANDROID_COMPAT_PATCH_SHA256" ]] ||
     ! (cd "$(dirname -- "$android_manifest")" &&
        shasum -a 256 -c "$(basename -- "$android_manifest")" >/dev/null); then
    echo "Android compatibility-patch manifest is stale; refusing to attest the build" >&2
    exit 65
  fi
  "$script_dir/apply-android-compatibility-patches.sh" \
    --verify-only "$checkout_dir"
  "$script_dir/apply-android-packaging-patches.sh" \
    --verify-only "$checkout_dir"
  android_compat_metadata+=(
    "ANDROID_COMPAT_PATCH_SHA256=$ANDROID_COMPAT_PATCH_SHA256"
    "ANDROID_PACKAGING_PATCH_SET_SHA256=$ANDROID_PACKAGING_PATCH_SET_SHA256"
    "ANDROID_PACKAGING_NDK_REVISION=$ANDROID_PACKAGING_NDK_REVISION"
  )
fi

ios_compat_metadata=()
if [[ "$platform" == ios-* ]]; then
  ios_manifest="$repository_root/third_party/libreoffice/ios-compatibility-patches.sha256"
  actual_ios_manifest_sha=$(shasum -a 256 "$ios_manifest" | sed 's/[[:space:]].*$//')
  if [[ "$actual_ios_manifest_sha" != "$IOS_COMPAT_PATCH_SHA256" ]] ||
     ! (cd "$(dirname -- "$ios_manifest")" &&
        shasum -a 256 -c "$(basename -- "$ios_manifest")" >/dev/null); then
    echo "iOS compatibility-patch manifest is stale; refusing to attest the build" >&2
    exit 65
  fi
  ios_patch="$repository_root/third_party/libreoffice/patches/0005-curl-no-tls-backend.patch"
  if ! git -C "$checkout_dir" apply --reverse --check "$ios_patch"; then
    echo "iOS compatibility patch is not applied; refusing to attest the build" >&2
    exit 65
  fi
  ios_compat_metadata+=("IOS_COMPAT_PATCH_SHA256=$IOS_COMPAT_PATCH_SHA256")
fi

source_sha=$(shasum -a 256 "$source_file" | sed 's/[[:space:]].*$//')
metadata_dir="$checkout_dir/engine/workdir/NitroFileViewer"
mkdir -p "$metadata_dir"
printf '%s\n' \
  "ENGINE_REVISION=$ENGINE_REVISION" \
  "SECURITY_PATCH_SHA256=$SECURITY_PATCH_SHA256" \
  "CURL_VERSION=$CURL_VERSION" \
  "${android_compat_metadata[@]}" \
  "${ios_compat_metadata[@]}" \
  "PATCHED_LOADER_SHA256=$source_sha" \
  "PLATFORM=$platform" > "$metadata_dir/security-build.env"

echo "Recorded security build metadata for $platform."
