#!/usr/bin/env bash
set -euo pipefail

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
repository_root=$(CDPATH= cd -- "$script_dir/../.." && pwd -P)
checkout_dir=${1:-}
output_dir=${2:-}
runtime_version=${3:-}

if [[ -z "$checkout_dir" || -z "$output_dir" || -z "$runtime_version" ||
      "$checkout_dir" != /* || "$output_dir" != /* ]]; then
  echo "usage: $0 /absolute/pinned/collabora-checkout /absolute/output-directory <version>" >&2
  exit 64
fi
if [[ ! "$runtime_version" =~ ^[0-9]+\.[0-9]+\.[0-9]+([.-][0-9A-Za-z.-]+)?$ ]]; then
  echo "invalid runtime version: $runtime_version" >&2
  exit 64
fi
if [[ ! -d "$checkout_dir/.git" || ! -x "$checkout_dir/engine/autogen.sh" ]]; then
  echo "not a Collabora monorepo checkout: $checkout_dir" >&2
  exit 66
fi
if [[ -e "$output_dir" || -L "$output_dir" ]]; then
  echo "corresponding-source output already exists: $output_dir" >&2
  exit 73
fi

# shellcheck source=/dev/null
. "$repository_root/third_party/libreoffice/revision.env"
actual_revision=$(git -C "$checkout_dir" rev-parse HEAD)
if [[ "$actual_revision" != "$ENGINE_REVISION" ]]; then
  echo "source revision mismatch: expected $ENGINE_REVISION, found $actual_revision" >&2
  exit 65
fi

patch_path="$repository_root/third_party/libreoffice/patches/0001-force-inert-viewer-loads.patch"
curl_patch_path="$repository_root/third_party/libreoffice/patches/0004-curl-8.21.0.patch"
security_manifest_path="$repository_root/third_party/libreoffice/security-patches.sha256"
compat_patch_path="$repository_root/third_party/libreoffice/patches/0002-afdko-use-standard-uint32.patch"
boost_compat_patch_path="$repository_root/third_party/libreoffice/patches/0003-boost-long-double-format-dispatch.patch"
compat_manifest_path="$repository_root/third_party/libreoffice/android-compatibility-patches.sha256"
packaging_manifest_path="$repository_root/third_party/libreoffice/android-packaging-patches.sha256"
ios_compat_patch_path="$repository_root/third_party/libreoffice/patches/0005-curl-no-tls-backend.patch"
mobile_path_patch_path="$repository_root/third_party/libreoffice/patches/0006-mobile-omit-vcl-demo-source-path.patch"
offline_features_patch_path="$repository_root/third_party/libreoffice/patches/0007-android-disable-network-features.patch"
no_curl_patch_path="$repository_root/third_party/libreoffice/patches/0008-android-build-without-curl.patch"
static_link_patch_path="$repository_root/third_party/libreoffice/patches/0009-mobile-static-link-honor-disabled-curl.patch"
curl_feature_patch_path="$repository_root/third_party/libreoffice/patches/0010-use-curl-feature-value.patch"
languagetool_patch_path="$repository_root/third_party/libreoffice/patches/0011-native-code-disable-languagetool-without-curl.patch"
reproducible_metadata_patch_path="$repository_root/third_party/libreoffice/patches/0012-android-reproducible-build-metadata.patch"
zxing_determinism_patch_path="$repository_root/third_party/libreoffice/patches/0013-deterministic-internal-zxing-tosvg.patch"
packaging_ndk_patch_path="$repository_root/third_party/libreoffice/patches/0014-collabora-android-pin-ndk-r27b.patch"
android_page_size_patch_path="$repository_root/third_party/libreoffice/patches/0015-android-16kb-page-size-link-flags.patch"
ios_compat_manifest_path="$repository_root/third_party/libreoffice/ios-compatibility-patches.sha256"
android_patch_stack=(
  "$patch_path"
  "$curl_patch_path"
  "$compat_patch_path"
  "$boost_compat_patch_path"
  "$mobile_path_patch_path"
  "$offline_features_patch_path"
  "$no_curl_patch_path"
  "$static_link_patch_path"
  "$curl_feature_patch_path"
  "$languagetool_patch_path"
  "$reproducible_metadata_patch_path"
  "$zxing_determinism_patch_path"
  "$android_page_size_patch_path"
  "$packaging_ndk_patch_path"
)
patched_files=(
  'engine/android/Bootstrap/Makefile.shared'
  'engine/configure.ac'
  'engine/desktop/source/lib/init.cxx'
  'engine/download.lst'
  'engine/external/curl/ExternalProject_curl.mk'
  'engine/external/curl/UnpackedTarball_curl.mk'
  'engine/external/curl/zlib.patch.0'
  'engine/external/afdko/UnpackedTarball_afdko.mk'
  'engine/external/afdko/android-stdint.patch.1'
  'engine/external/boost/UnpackedTarball_boost.mk'
  'engine/external/boost/boost.android-x86_64-ieee128-long-double.patch.0'
  'engine/external/nss/UnpackedTarball_nss.mk'
  'engine/external/nss/nss-android-16kb-page-size.patch.1'
  'engine/external/nss/nspr-source-date-epoch.patch.1'
  'engine/include/systools/curlinit.hxx'
  'engine/vcl/source/image/ImplImageTree.cxx'
  'engine/distro-configs/CPAndroidCommon.conf'
  'engine/svl/Library_svl.mk'
  'engine/svl/source/crypto/cryptosign.cxx'
  'engine/uui/Library_uui.mk'
  'engine/uui/source/iahndl-authentication.cxx'
  'engine/bin/lo-all-static-libs'
  'engine/solenv/bin/native-code.py'
  'engine/solenv/bin/pack_images.py'
  'android/app/build.gradle'
  'android/lib/build.gradle'
)
actual_security_manifest_sha=$(shasum -a 256 "$security_manifest_path" | sed 's/[[:space:]].*$//')
actual_compat_manifest_sha=$(shasum -a 256 "$compat_manifest_path" | sed 's/[[:space:]].*$//')
actual_packaging_manifest_sha=$(shasum -a 256 "$packaging_manifest_path" | sed 's/[[:space:]].*$//')
actual_ios_compat_manifest_sha=$(shasum -a 256 "$ios_compat_manifest_path" | sed 's/[[:space:]].*$//')
if [[ "$actual_security_manifest_sha" != "$SECURITY_PATCH_SHA256" ]]; then
  echo "security patch-set checksum does not match revision.env" >&2
  exit 65
fi
if [[ "$actual_compat_manifest_sha" != "$ANDROID_COMPAT_PATCH_SHA256" ]]; then
  echo "Android compatibility patch-set checksum does not match revision.env" >&2
  exit 65
fi
if [[ ! "$ANDROID_PACKAGING_PATCH_SET_SHA256" =~ ^[0-9a-f]{64}$ ||
      "$actual_packaging_manifest_sha" != "$ANDROID_PACKAGING_PATCH_SET_SHA256" ]]; then
  echo "Android packaging patch-set checksum does not match revision.env" >&2
  exit 65
fi
if [[ ! "$ANDROID_PACKAGING_NDK_REVISION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ||
      "$ANDROID_PACKAGING_NDK_REVISION" != "$ANDROID_NDK_REVISION" ]]; then
  echo "Android packaging NDK revision does not match revision.env" >&2
  exit 65
fi
if [[ "$actual_ios_compat_manifest_sha" != "$IOS_COMPAT_PATCH_SHA256" ]]; then
  echo "iOS compatibility patch-set checksum does not match revision.env" >&2
  exit 65
fi
if ! (cd "$repository_root/third_party/libreoffice" &&
      shasum -a 256 -c "$(basename -- "$security_manifest_path")" >/dev/null); then
  echo "security patch checksum does not match its manifest" >&2
  exit 65
fi
if ! (cd "$repository_root/third_party/libreoffice" &&
      shasum -a 256 -c "$(basename -- "$compat_manifest_path")" >/dev/null); then
  echo "Android compatibility patch checksum does not match its manifest" >&2
  exit 65
fi
if ! (cd "$repository_root/third_party/libreoffice" &&
      shasum -a 256 -c "$(basename -- "$packaging_manifest_path")" >/dev/null); then
  echo "Android packaging patch checksum does not match its manifest" >&2
  exit 65
fi
if ! (cd "$repository_root/third_party/libreoffice" &&
      shasum -a 256 -c "$(basename -- "$ios_compat_manifest_path")" >/dev/null); then
  echo "iOS compatibility patch checksum does not match its manifest" >&2
  exit 65
fi

# A completed Android build leaves one project-owned, untracked configuration
# guard at the checkout root. It is not part of the pristine Git archive, but
# accepting a retained build checkout requires validating the whole file rather
# than broadly ignoring dotfiles or build metadata.
android_config_guard="$checkout_dir/.nitro-file-viewer-android-config.env"
if [[ -e "$android_config_guard" ]]; then
  guard_builddir=$(sed -n 's/^LO_BUILDDIR=//p' "$android_config_guard")
  guard_abi=$(sed -n 's/^ANDROID_ABI=//p' "$android_config_guard")
  guard_packaging_patch_set=$(sed -n \
    's/^ANDROID_PACKAGING_PATCH_SET_SHA256=//p' "$android_config_guard")
  guard_packaging_ndk=$(sed -n \
    's/^ANDROID_PACKAGING_NDK_REVISION=//p' "$android_config_guard")
  case "$guard_abi" in
    arm64-v8a|armeabi-v7a|x86_64|x86) ;;
    *)
      echo "invalid retained Android configuration ABI: $guard_abi" >&2
      exit 65
      ;;
  esac
  if [[ "$guard_builddir" != /*/checkout/engine ]]; then
    echo "invalid retained Android LibreOffice build path: $guard_builddir" >&2
    exit 65
  fi
  expected_android_config_guard=$(printf '%s\n' \
    'ENABLE_ANDROIDAPP=true' \
    "LO_BUILDDIR=$guard_builddir" \
    "ANDROID_ABI=$guard_abi" \
    "ANDROID_PACKAGING_PATCH_SET_SHA256=$ANDROID_PACKAGING_PATCH_SET_SHA256" \
    "ANDROID_PACKAGING_NDK_REVISION=$ANDROID_PACKAGING_NDK_REVISION")
  if [[ "$guard_packaging_patch_set" != "$ANDROID_PACKAGING_PATCH_SET_SHA256" ||
        "$guard_packaging_ndk" != "$ANDROID_PACKAGING_NDK_REVISION" ]]; then
    echo "retained Android configuration guard has stale packaging provenance" >&2
    exit 65
  fi
  if [[ "$(<"$android_config_guard")" != "$expected_android_config_guard" ]]; then
    echo "retained Android configuration guard contains unexpected data" >&2
    exit 65
  fi
fi

changed_files=$({
  git -C "$checkout_dir" diff --name-only
  git -C "$checkout_dir" ls-files --others --exclude-standard
} | LC_ALL=C sort)
expected_changed_files=$({
  if [[ -e "$android_config_guard" ]]; then
    printf '%s\n' '.nitro-file-viewer-android-config.env'
  fi
  printf '%s\n' "${patched_files[@]}"
} | LC_ALL=C sort)
if [[ "$changed_files" != "$expected_changed_files" ]]; then
  echo "source checkout contains changes outside the approved patch: $changed_files" >&2
  exit 65
fi
patch_validation_root=$(mktemp -d "${TMPDIR:-/tmp}/nfv-corresponding-source.XXXXXX")
cleanup_patch_validation() {
  rm -rf -- "$patch_validation_root"
}
trap cleanup_patch_validation EXIT
expected_index="$patch_validation_root/expected.index"
actual_index="$patch_validation_root/actual.index"
GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" read-tree HEAD
for android_patch in "${android_patch_stack[@]}"; do
  if ! GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" apply --cached "$android_patch"; then
    echo "approved patch stack does not apply to the pinned source: $(basename -- "$android_patch")" >&2
    exit 65
  fi
done
expected_tree=$(GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" write-tree)
GIT_INDEX_FILE="$actual_index" git -C "$checkout_dir" read-tree HEAD
GIT_INDEX_FILE="$actual_index" git -C "$checkout_dir" add -- "${patched_files[@]}"
actual_tree=$(GIT_INDEX_FILE="$actual_index" git -C "$checkout_dir" write-tree)
if [[ "$actual_tree" != "$expected_tree" ]]; then
  echo "source checkout does not exactly match the approved ordered patch stack" >&2
  exit 65
fi
cleanup_patch_validation
trap - EXIT
if ! git -C "$checkout_dir" apply --check "$ios_compat_patch_path"; then
  echo "iOS compatibility patch does not apply cleanly after the security patch set" >&2
  exit 65
fi

output_parent=$(dirname -- "$output_dir")
output_name=$(basename -- "$output_dir")
mkdir -p "$output_parent"
temporary_root=$(mktemp -d "$output_parent/.${output_name}.prepare.XXXXXX")
cleanup() {
  case "${temporary_root:-}" in
    "$output_parent"/."$output_name".prepare.*) rm -rf -- "$temporary_root" ;;
  esac
}
trap cleanup EXIT

source_archive="CollaboraOnline-$ENGINE_REVISION.tar.gz"
git -C "$checkout_dir" archive \
  --format=tar.gz \
  --prefix="collabora-online-$ENGINE_REVISION/" \
  --output="$temporary_root/$source_archive" \
  "$ENGINE_REVISION"
gzip -t "$temporary_root/$source_archive"
# get-tar-commit-id intentionally stops after the archive header, so gzip can
# receive SIGPIPE after the identity has been read. The prior full gzip test
# preserves fail-closed archive integrity while avoiding that expected 141.
embedded_revision=$(
  set +o pipefail
  gzip -dc "$temporary_root/$source_archive" | git get-tar-commit-id
)
if [[ "$embedded_revision" != "$ENGINE_REVISION" ]]; then
  echo "source archive embedded revision mismatch: $embedded_revision" >&2
  exit 65
fi

cp "$patch_path" "$temporary_root/0001-force-inert-viewer-loads.patch"
cp "$compat_patch_path" "$temporary_root/0002-afdko-use-standard-uint32.patch"
cp "$boost_compat_patch_path" "$temporary_root/0003-boost-long-double-format-dispatch.patch"
cp "$curl_patch_path" "$temporary_root/0004-curl-8.21.0.patch"
cp "$ios_compat_patch_path" "$temporary_root/0005-curl-no-tls-backend.patch"
cp "$mobile_path_patch_path" "$temporary_root/0006-mobile-omit-vcl-demo-source-path.patch"
cp "$offline_features_patch_path" "$temporary_root/0007-android-disable-network-features.patch"
cp "$no_curl_patch_path" "$temporary_root/0008-android-build-without-curl.patch"
cp "$static_link_patch_path" "$temporary_root/0009-mobile-static-link-honor-disabled-curl.patch"
cp "$curl_feature_patch_path" "$temporary_root/0010-use-curl-feature-value.patch"
cp "$languagetool_patch_path" "$temporary_root/0011-native-code-disable-languagetool-without-curl.patch"
cp "$reproducible_metadata_patch_path" \
  "$temporary_root/0012-android-reproducible-build-metadata.patch"
cp "$zxing_determinism_patch_path" \
  "$temporary_root/0013-deterministic-internal-zxing-tosvg.patch"
cp "$packaging_ndk_patch_path" \
  "$temporary_root/0014-collabora-android-pin-ndk-r27b.patch"
cp "$android_page_size_patch_path" \
  "$temporary_root/0015-android-16kb-page-size-link-flags.patch"
cp "$security_manifest_path" "$temporary_root/security-patches.sha256"
cp "$compat_manifest_path" "$temporary_root/android-compatibility-patches.sha256"
cp "$packaging_manifest_path" "$temporary_root/android-packaging-patches.sha256"
cp "$ios_compat_manifest_path" "$temporary_root/ios-compatibility-patches.sha256"
cp "$repository_root/third_party/libreoffice/revision.env" \
  "$temporary_root/revision.env"

support_root="$temporary_root/build-support"
mkdir -p \
  "$support_root/scripts" \
  "$support_root/third_party" \
  "$support_root/docs/adr"
cp -R "$repository_root/scripts/libreoffice" "$support_root/scripts/"
cp -R "$repository_root/third_party/libreoffice" "$support_root/third_party/"
cp "$repository_root/docs/DEPENDENCY_SECURITY.md" "$support_root/docs/"
cp "$repository_root/docs/LIBREOFFICE_ENGINE.md" "$support_root/docs/"
cp "$repository_root/docs/SBOM.md" "$support_root/docs/"
cp "$repository_root/docs/adr/0004-default-libreoffice-runtime-distribution.md" \
  "$support_root/docs/adr/"
find "$support_root" -type f -exec touch -t 202001010000 {} +

support_archive="NitroFileViewerLibreOfficeRuntime-$runtime_version-build-support.zip"
(
  cd "$support_root"
  LC_ALL=C find . -type f -print |
    sed 's#^./##' |
    LC_ALL=C sort |
    zip -X -9 -q "$temporary_root/$support_archive" -@
)
rm -rf -- "$support_root"

for artifact in \
  "$source_archive" \
  "0001-force-inert-viewer-loads.patch" \
  "0002-afdko-use-standard-uint32.patch" \
  "0003-boost-long-double-format-dispatch.patch" \
  "0004-curl-8.21.0.patch" \
  "0005-curl-no-tls-backend.patch" \
  "0006-mobile-omit-vcl-demo-source-path.patch" \
  "0007-android-disable-network-features.patch" \
  "0008-android-build-without-curl.patch" \
  "0009-mobile-static-link-honor-disabled-curl.patch" \
  "0010-use-curl-feature-value.patch" \
  "0011-native-code-disable-languagetool-without-curl.patch" \
  "0012-android-reproducible-build-metadata.patch" \
  "0013-deterministic-internal-zxing-tosvg.patch" \
  "0014-collabora-android-pin-ndk-r27b.patch" \
  "0015-android-16kb-page-size-link-flags.patch" \
  "security-patches.sha256" \
  "android-compatibility-patches.sha256" \
  "android-packaging-patches.sha256" \
  "ios-compatibility-patches.sha256" \
  "revision.env" \
  "$support_archive"; do
  digest=$(shasum -a 256 "$temporary_root/$artifact" |
    sed 's/[[:space:]].*$//')
  printf '%s  %s\n' "$digest" "$artifact" >> "$temporary_root/checksums.sha256"
done

mv "$temporary_root" "$output_dir"
temporary_root=''
trap - EXIT

echo "Staged corresponding source at $output_dir"
echo "Embedded source revision: $embedded_revision"
