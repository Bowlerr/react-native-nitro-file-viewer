#!/usr/bin/env bash
set -euo pipefail

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
repository_root=$(CDPATH= cd -- "$script_dir/../.." && pwd -P)

# shellcheck source=/dev/null
. "$repository_root/third_party/libreoffice/revision.env"
if [[ ! "$ENGINE_SOURCE_DATE_EPOCH" =~ ^[0-9]+$ ]]; then
  echo "ENGINE_SOURCE_DATE_EPOCH must contain whole Unix seconds" >&2
  exit 65
fi
export SOURCE_DATE_EPOCH="$ENGINE_SOURCE_DATE_EPOCH"
export TZ=UTC
export LC_ALL=C

if [[ "$(uname -s)" != "Linux" ]]; then
  echo "Collabora's Android native engine build requires Linux." >&2
  exit 69
fi

checkout_dir=${1:-}
android_abi=${2:-}
if [[ -z "$checkout_dir" || -z "$android_abi" ]]; then
  echo "usage: $0 /absolute/path/to/collabora-office <arm64-v8a|armeabi-v7a|x86_64|x86>" >&2
  exit 64
fi

if [[ "$checkout_dir" != /* ]]; then
  echo "checkout path must be absolute" >&2
  exit 64
fi

: "${ANDROID_SDK_ROOT:?ANDROID_SDK_ROOT must point to the Android SDK}"
: "${ANDROID_NDK_ROOT:?ANDROID_NDK_ROOT must point to the exact pinned Android NDK}"

engine_dir="$checkout_dir/engine"
if [[ ! -x "$engine_dir/autogen.sh" ]]; then
  echo "not a Collabora monorepo checkout: $checkout_dir" >&2
  exit 66
fi

"$script_dir/apply-security-patches.sh" "$checkout_dir"
"$script_dir/apply-android-compatibility-patches.sh" "$checkout_dir"
"$script_dir/apply-android-packaging-patches.sh" --apply-source-projection "$checkout_dir"
"$script_dir/apply-android-packaging-patches.sh" --verify-native "$checkout_dir"

ndk_properties="$ANDROID_NDK_ROOT/source.properties"
ndk_archive_attestation="$ANDROID_NDK_ROOT/.nitro-file-viewer-archive.env"
if [[ ! -f "$ndk_properties" ]]; then
  echo "cannot read NDK version from $ndk_properties" >&2
  exit 66
fi
if [[ ! -f "$ndk_archive_attestation" || -L "$ndk_archive_attestation" ||
      $(wc -l < "$ndk_archive_attestation" | tr -d '[:space:]') -ne 6 ]]; then
  echo "Android NDK archive attestation is missing or malformed" >&2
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
if [[ "$ndk_revision" != "$ANDROID_NDK_REVISION" ]]; then
  echo "exact Android NDK $ANDROID_NDK_REVISION is required; found '$ndk_revision'." >&2
  exit 65
fi

case "$android_abi" in
  arm64-v8a) distro=CPAndroidAarch64 ;;
  armeabi-v7a) distro=CPAndroid ;;
  x86_64) distro=CPAndroidX86_64 ;;
  x86) distro=CPAndroidX86 ;;
  *)
    echo "unsupported ABI: $android_abi" >&2
    exit 64
    ;;
esac

autogen_input="$engine_dir/autogen.input"
build_jobs=${NITRO_BUILD_JOBS:-}
if [[ -z "$build_jobs" ]]; then
  build_jobs=$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 1)
fi
if [[ ! "$build_jobs" =~ ^[1-9][0-9]*$ ]]; then
  echo "NITRO_BUILD_JOBS must be a positive integer" >&2
  exit 64
fi

expected_autogen_input=$(printf '%s\n' \
  '--build=x86_64-unknown-linux-gnu' \
  "--with-android-ndk=$ANDROID_NDK_ROOT" \
  "--with-android-sdk=$ANDROID_SDK_ROOT" \
  "--with-distro=$distro" \
  "--with-parallelism=$build_jobs" \
  "--with-load-limit=$build_jobs" \
  '--enable-werror' \
  '--with-myspell-dicts')
if [[ -e "$autogen_input" ]]; then
  if [[ "$(<"$autogen_input")" != "$expected_autogen_input" ]]; then
    previous_guarded_input=$(printf '%s\n' \
      '--build=x86_64-unknown-linux-gnu' \
      "--with-android-ndk=$ANDROID_NDK_ROOT" \
      "--with-android-sdk=$ANDROID_SDK_ROOT" \
      "--with-distro=$distro" \
      '--enable-werror' \
      '--with-myspell-dicts')
    if [[ "$(<"$autogen_input")" == "$previous_guarded_input" ]]; then
      printf '%s\n' "$expected_autogen_input" > "$autogen_input"
      echo "Added bounded nested make settings to the existing guarded configuration."
    else
      echo "existing $autogen_input does not match the guarded $android_abi configuration" >&2
      exit 73
    fi
  else
    echo "Reusing the matching guarded $android_abi configuration."
  fi
else
  printf '%s\n' "$expected_autogen_input" > "$autogen_input"
fi

echo "Building pinned engine for $android_abi with NDK $ndk_revision"
(
  cd "$engine_dir"
  reproducible_source_root=/usr/src/nitro-file-viewer/libreoffice
  path_map_flags="-ffile-prefix-map=$checkout_dir=$reproducible_source_root -fmacro-prefix-map=$checkout_dir=$reproducible_source_root -fdebug-prefix-map=$checkout_dir=$reproducible_source_root"
  export CFLAGS="${CFLAGS:+$CFLAGS }$path_map_flags"
  export CXXFLAGS="${CXXFLAGS:+$CXXFLAGS }$path_map_flags"
  export LDFLAGS="${LDFLAGS:+$LDFLAGS }-Wl,-z,max-page-size=16384 -Wl,-z,common-page-size=16384"
  ./autogen.sh
  if ! rg -Fq -- "-ffile-prefix-map=$checkout_dir=$reproducible_source_root" config_host.mk ||
     ! rg -Fq -- "-fmacro-prefix-map=$checkout_dir=$reproducible_source_root" config_host.mk ||
     ! rg -Fq -- "-fdebug-prefix-map=$checkout_dir=$reproducible_source_root" config_host.mk; then
    echo "LibreOffice configuration did not retain the reproducible source-path mappings" >&2
    exit 65
  fi
  for android_page_size_link_flag in \
    '-Wl,-z,max-page-size=16384' \
    '-Wl,-z,common-page-size=16384'; do
    if ! rg -Fq -- "$android_page_size_link_flag" config_host.mk; then
      echo "LibreOffice configuration did not retain Android page-size linker flag: $android_page_size_link_flag" >&2
      exit 65
    fi
  done
  if ! rg -Fxq '#define HAVE_ZXING_TOSVG 1' config_host/config_zxing.h; then
    echo "LibreOffice configuration did not deterministically enable bundled ZXing ToSVG" >&2
    exit 65
  fi
  for disabled_network_feature in \
    ENABLE_CURL \
    ENABLE_LIBCMIS \
    ENABLE_SDREMOTE \
    WITH_WEBDAV; do
    if ! rg -Fxq "export $disabled_network_feature=" config_host.mk; then
      echo "LibreOffice configuration retained network feature $disabled_network_feature" >&2
      exit 65
    fi
  done
  make -j "$build_jobs"
)

# Keep the Collabora Gradle toolchain pin outside the native engine phase. This
# lets the native work volume and ccache remain keyed only by engine-affecting
# inputs while the independently attested packaging patch is still mandatory
# before any Android configure, asset, or Gradle task runs.
"$script_dir/apply-android-packaging-patches.sh" "$checkout_dir"

android_project="$checkout_dir/android"
if [[ ! -x "$android_project/gradlew" ]]; then
  echo "checkout does not contain the expected Android Gradle project: $android_project" >&2
  exit 65
fi

top_level_guard="$checkout_dir/.nitro-file-viewer-android-config.env"
expected_top_level_guard=$(printf '%s\n' \
  'ENABLE_ANDROIDAPP=true' \
  "LO_BUILDDIR=$engine_dir" \
  "ANDROID_ABI=$android_abi" \
  "ANDROID_PACKAGING_PATCH_SET_SHA256=$ANDROID_PACKAGING_PATCH_SET_SHA256" \
  "ANDROID_PACKAGING_NDK_REVISION=$ANDROID_PACKAGING_NDK_REVISION" \
  "ANDROID_SOURCE_PROJECTION_PATCH_SET_SHA256=$ANDROID_SOURCE_PROJECTION_PATCH_SET_SHA256" \
  "ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256=$ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256")
previous_top_level_guard=$(printf '%s\n' \
  'ENABLE_ANDROIDAPP=true' \
  "LO_BUILDDIR=$engine_dir" \
  "ANDROID_ABI=$android_abi" \
  "ANDROID_PACKAGING_PATCH_SET_SHA256=$ANDROID_PACKAGING_PATCH_SET_SHA256" \
  "ANDROID_PACKAGING_NDK_REVISION=$ANDROID_PACKAGING_NDK_REVISION")
legacy_top_level_guard=$(printf '%s\n' \
  'ENABLE_ANDROIDAPP=true' \
  "LO_BUILDDIR=$engine_dir" \
  "ANDROID_ABI=$android_abi")
configure_android_assets=0
if [[ -e "$top_level_guard" ]]; then
  if [[ "$(<"$top_level_guard")" == "$legacy_top_level_guard" ]]; then
    configure_android_assets=1
    echo "Refreshing the guarded Collabora Android configuration for the attested packaging NDK pin."
  elif [[ "$(<"$top_level_guard")" == "$previous_top_level_guard" ]]; then
    printf '%s\n' "$expected_top_level_guard" > "$top_level_guard"
    echo "Recorded verified source-projection provenance without reconfiguring matching assets."
  elif [[ "$(<"$top_level_guard")" != "$expected_top_level_guard" ]]; then
    retained_guard_patch=$(sed -n \
      's/^ANDROID_PACKAGING_PATCH_SET_SHA256=//p' "$top_level_guard")
    retained_guard_ndk=$(sed -n \
      's/^ANDROID_PACKAGING_NDK_REVISION=//p' "$top_level_guard")
    retained_top_level_guard=$(printf '%s\n' \
      'ENABLE_ANDROIDAPP=true' \
      "LO_BUILDDIR=$engine_dir" \
      "ANDROID_ABI=$android_abi" \
      "ANDROID_PACKAGING_PATCH_SET_SHA256=$retained_guard_patch" \
      "ANDROID_PACKAGING_NDK_REVISION=$retained_guard_ndk")
    if [[ "$retained_guard_patch" =~ ^[0-9a-f]{64}$ &&
          "$retained_guard_ndk" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ &&
          "$(<"$top_level_guard")" == "$retained_top_level_guard" ]]; then
      configure_android_assets=1
      echo "Refreshing stale guarded Collabora Android packaging provenance."
    else
      echo "existing Collabora Android configuration does not match $android_abi" >&2
      exit 73
    fi
  fi
  if [[ "$configure_android_assets" == 0 &&
        ( ! -x "$checkout_dir/config.status" ||
          ! -s "$android_project/lib/libSettings.gradle" ) ]]; then
    echo "guarded Collabora Android configuration is incomplete" >&2
    exit 65
  fi
  if [[ "$configure_android_assets" == 0 ]]; then
    echo "Reusing the matching guarded Collabora Android asset configuration."
  fi
else
  configure_android_assets=1
fi
if [[ "$configure_android_assets" == 1 ]]; then
  (
    cd "$checkout_dir"
    ./autogen.sh
    ./configure \
      --enable-androidapp \
      --with-lo-builddir="$engine_dir" \
      --with-android-abi="$android_abi"
  )
  printf '%s\n' "$expected_top_level_guard" > "$top_level_guard"
fi

echo "Building Collabora Android mobile assets"
(
  cd "$checkout_dir"
  # Collabora's mobile-assets Makefile derives its own -j/-l flags from
  # NPROC when the incoming MAKEFLAGS do not expose them. Override NPROC so
  # this nested build cannot exceed the caller's explicit job budget.
  make -j "$build_jobs" NPROC="$build_jobs"
)

echo "Preparing LibreOffice registry, filter, font, bootstrap, and licence assets"
"$script_dir/apply-android-packaging-patches.sh" --verify-only "$checkout_dir"
(
  cd "$android_project"
  ./gradlew \
    :lib:createRCfiles \
    :lib:createFullConfig
)

"$script_dir/verify-android-runtime.sh" "$checkout_dir" "$android_abi"
"$script_dir/write-security-build-metadata.sh" "$checkout_dir" "android-$android_abi"
echo "Build finished. Do not publish artifacts until the full release fixture suite passes."
