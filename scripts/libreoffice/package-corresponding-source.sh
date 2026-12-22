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
node "$repository_root/tools/libreoffice/ios-simulator-build-path-map.mjs" \
  --metadata >/dev/null

patch_path="$repository_root/third_party/libreoffice/patches/0001-force-inert-viewer-loads.patch"
curl_patch_path="$repository_root/third_party/libreoffice/patches/0004-curl-8.21.0.patch"
import_budget_patch_path="$repository_root/third_party/libreoffice/patches/0016-document-import-budget-and-viewer-hardening.patch"
fontconfig_gperf_patch_path="$repository_root/third_party/libreoffice/patches/0017-fontconfig-gperf-toolchain.patch"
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
projection_patch_path="$repository_root/third_party/libreoffice/patches/nfv-presentation-query-source-projection.patch"
projection_manifest_path="$repository_root/third_party/libreoffice/android-source-projection-patches.sha256"
projection_postimages_path="$repository_root/third_party/libreoffice/android-source-projection-postimages.sha256"
ios_resource_patch_path="$repository_root/third_party/libreoffice/patches/0018-ios-arial-narrow-open-sans-condensed-substitution.patch"
ios_resource_manifest_path="$repository_root/third_party/libreoffice/ios-resource-patches.sha256"
# revision.env has no iOS resource field; must equal apply-ios-resource-patches.sh
# and the identity recorded in SOURCE_CORRESPONDENCE.md.
ios_resource_manifest_sha256=1b5465ea0eaea3ff35df94025a52ac97f96ea275860fe8a62772abea061e272d
android_resource_patch_path="$repository_root/third_party/libreoffice/patches/0019-android-arial-narrow-open-sans-condensed-substitution.patch"
android_resource_manifest_path="$repository_root/third_party/libreoffice/android-resource-patches.sha256"
# revision.env has no Android resource field either; must equal the identity
# recorded in SOURCE_CORRESPONDENCE.md.
android_resource_manifest_sha256=82d03ffccb763b2a4307dd2c8879777a5f722c3e157a64c117b9646cefa7c8ee
joined_source_root="$repository_root/third_party/libreoffice/ios-simulator-joined-source"
# Same identity write-security-build-metadata.sh admits.
joined_transform_manifest_sha256=4655eded7836095687a690ad8e3f418a7df37459b22b23004c0c2fc6466a0589
joined_source_members=(
  approved-transforms.sha256
  ios-simulator-build-path-map.json
  ios-simulator-build-path-map.patch
  patches/04-corrected-sd-engine-root.patch
  patches/05-cjk-b-engine-root.patch
)
android_patch_stack=(
  "$patch_path"
  "$curl_patch_path"
  "$import_budget_patch_path"
  "$fontconfig_gperf_patch_path"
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
  "$projection_patch_path"
  "$packaging_ndk_patch_path"
)
ios_patch_stack=(
  "$patch_path"
  "$curl_patch_path"
  "$import_budget_patch_path"
  "$fontconfig_gperf_patch_path"
  "$ios_compat_patch_path"
  "$zxing_determinism_patch_path"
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
actual_projection_manifest_sha=$(shasum -a 256 "$projection_manifest_path" | sed 's/[[:space:]].*$//')
actual_projection_postimages_sha=$(shasum -a 256 "$projection_postimages_path" | sed 's/[[:space:]].*$//')
actual_ios_resource_manifest_sha=$(shasum -a 256 "$ios_resource_manifest_path" | sed 's/[[:space:]].*$//')
actual_android_resource_manifest_sha=$(shasum -a 256 "$android_resource_manifest_path" | sed 's/[[:space:]].*$//')
actual_joined_manifest_sha=$(shasum -a 256 "$joined_source_root/approved-transforms.sha256" | sed 's/[[:space:]].*$//')
if [[ ! "$ANDROID_SOURCE_PROJECTION_PATCH_SET_SHA256" =~ ^[0-9a-f]{64}$ ||
      "$actual_projection_manifest_sha" != "$ANDROID_SOURCE_PROJECTION_PATCH_SET_SHA256" ||
      ! "$ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256" =~ ^[0-9a-f]{64}$ ||
      "$actual_projection_postimages_sha" != "$ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256" ]]; then
  echo "Android source-projection manifests do not match revision.env" >&2
  exit 65
fi
if [[ "$actual_ios_resource_manifest_sha" != "$ios_resource_manifest_sha256" ||
      "$actual_android_resource_manifest_sha" != "$android_resource_manifest_sha256" ||
      "$actual_joined_manifest_sha" != "$joined_transform_manifest_sha256" ]]; then
  echo "iOS or Android resource, or Simulator joined-source, manifest does not match its pinned identity" >&2
  exit 65
fi
if ! (cd "$repository_root/third_party/libreoffice" &&
      shasum -a 256 -c android-source-projection-patches.sha256 ios-resource-patches.sha256 \
        android-resource-patches.sha256 >/dev/null) ||
   ! (cd "$joined_source_root" && shasum -a 256 -c approved-transforms.sha256 >/dev/null); then
  echo "projection, iOS or Android resource, or joined-source patch does not match its manifest" >&2
  exit 65
fi
for joined_source_member in "${joined_source_members[@]}"; do
  if [[ ! -f "$joined_source_root/$joined_source_member" || -L "$joined_source_root/$joined_source_member" ]]; then
    echo "Simulator joined-source member is missing or unsafe: $joined_source_member" >&2
    exit 65
  fi
done
if ! cmp -s "$joined_source_root/ios-simulator-build-path-map.patch" "$repository_root/tools/libreoffice/ios-simulator-build-path-map.patch" ||
   ! cmp -s "$joined_source_root/ios-simulator-build-path-map.json" "$repository_root/tools/libreoffice/ios-simulator-build-path-map.json"; then
  echo "recorded Simulator path map differs from the build tool copy" >&2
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
    "ANDROID_PACKAGING_NDK_REVISION=$ANDROID_PACKAGING_NDK_REVISION" \
    "ANDROID_SOURCE_PROJECTION_PATCH_SET_SHA256=$ANDROID_SOURCE_PROJECTION_PATCH_SET_SHA256" \
    "ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256=$ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256")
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
patched_files=()
GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" \
  diff --cached --name-only --no-renames -z HEAD \
  > "$patch_validation_root/patched-files.z"
while IFS= read -r -d '' patched_file; do
  patched_files+=("$patched_file")
done < "$patch_validation_root/patched-files.z"
if [[ ${#patched_files[@]} -eq 0 ]]; then
  echo "approved Android patch stack changes no files" >&2
  exit 65
fi

# Include both staged and unstaged tracked changes. Only the guarded Android
# build configuration may appear in addition to paths changed by the stack.
changed_files=()
git -C "$checkout_dir" diff HEAD --name-only --no-renames -z \
  > "$patch_validation_root/changed-files.z"
git -C "$checkout_dir" ls-files --others --exclude-standard -z \
  >> "$patch_validation_root/changed-files.z"
while IFS= read -r -d '' changed_file; do
  changed_files+=("$changed_file")
done < "$patch_validation_root/changed-files.z"
expected_changed_files=("${patched_files[@]}")
if [[ -e "$android_config_guard" ]]; then
  expected_changed_files+=('.nitro-file-viewer-android-config.env')
fi
if [[ ${#changed_files[@]} -ne ${#expected_changed_files[@]} ]]; then
  echo "source checkout contains changes outside the approved patch" >&2
  exit 65
fi
for changed_file in "${changed_files[@]}"; do
  found=false
  for expected_file in "${expected_changed_files[@]}"; do
    if [[ "$changed_file" == "$expected_file" ]]; then
      found=true
      break
    fi
  done
  if [[ "$found" != true ]]; then
    echo "source checkout contains changes outside the approved patch: $changed_file" >&2
    exit 65
  fi
done
expected_tree=$(GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" write-tree)
GIT_INDEX_FILE="$actual_index" git -C "$checkout_dir" read-tree HEAD
GIT_INDEX_FILE="$actual_index" git -C "$checkout_dir" add -A -- "${patched_files[@]}"
actual_tree=$(GIT_INDEX_FILE="$actual_index" git -C "$checkout_dir" write-tree)
if [[ "$actual_tree" != "$expected_tree" ]]; then
  echo "source checkout does not exactly match the approved ordered patch stack" >&2
  exit 65
fi
while read -r _ postimage_path trailing; do
  if [[ -n "${trailing:-}" || "$postimage_path" != engine/* ||
        ! -f "$checkout_dir/$postimage_path" || -L "$checkout_dir/$postimage_path" ]]; then
    echo "source-projection postimage is missing or unsafe: $postimage_path" >&2
    exit 65
  fi
done < "$projection_postimages_path"
if ! (cd "$checkout_dir" && shasum -a 256 -c "$projection_postimages_path" >/dev/null); then
  echo "source checkout does not hold the declared source-projection postimages" >&2
  exit 65
fi
ios_index="$patch_validation_root/ios.index"
GIT_INDEX_FILE="$ios_index" git -C "$checkout_dir" read-tree HEAD
for ios_patch in "${ios_patch_stack[@]}"; do
  if ! GIT_INDEX_FILE="$ios_index" git -C "$checkout_dir" apply --cached "$ios_patch"; then
    echo "approved iOS patch stack does not apply to the pinned source: $(basename -- "$ios_patch")" >&2
    exit 65
  fi
done
if ! node "$repository_root/tools/libreoffice/ios-simulator-build-path-map.mjs" --patch |
    GIT_INDEX_FILE="$ios_index" git -C "$checkout_dir" \
      apply --cached --whitespace=error -; then
  echo "approved Simulator path-map overlay does not apply after the iOS patch stack" >&2
  exit 65
fi
for joined_patch in 04-corrected-sd-engine-root.patch 05-cjk-b-engine-root.patch; do
  if ! GIT_INDEX_FILE="$ios_index" git -C "$checkout_dir" \
      apply --cached "$joined_source_root/patches/$joined_patch"; then
    echo "approved Simulator joined-source patch does not apply after the path map: $joined_patch" >&2
    exit 65
  fi
done
if ! GIT_INDEX_FILE="$ios_index" git -C "$checkout_dir" \
    apply --cached "$ios_resource_patch_path"; then
  echo "approved iOS resource patch does not apply after the iOS patch stack" >&2
  exit 65
fi
cleanup_patch_validation
trap - EXIT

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
cp "$import_budget_patch_path" \
  "$temporary_root/0016-document-import-budget-and-viewer-hardening.patch"
cp "$fontconfig_gperf_patch_path" \
  "$temporary_root/0017-fontconfig-gperf-toolchain.patch"
cp "$ios_resource_patch_path" \
  "$temporary_root/0018-ios-arial-narrow-open-sans-condensed-substitution.patch"
cp "$android_resource_patch_path" \
  "$temporary_root/0019-android-arial-narrow-open-sans-condensed-substitution.patch"
for ios_rebuild_patch in \
  0020-ios-xcode-27-minimum-ios-15.patch \
  0021-ios-presentation-query.patch \
  0022-ios-cjk-font-fallback.patch \
  0023-ios-xcode-27-coregraphics-flag-casts.patch \
  0024-ios-uniform-type-identifiers.patch \
  ios-explicit-hidden-worksheet.patch; do
  cp "$repository_root/third_party/libreoffice/patches/$ios_rebuild_patch" \
    "$temporary_root/$ios_rebuild_patch"
done
cp "$projection_patch_path" \
  "$temporary_root/nfv-presentation-query-source-projection.patch"
cp "$security_manifest_path" "$temporary_root/security-patches.sha256"
cp "$compat_manifest_path" "$temporary_root/android-compatibility-patches.sha256"
cp "$packaging_manifest_path" "$temporary_root/android-packaging-patches.sha256"
cp "$ios_compat_manifest_path" "$temporary_root/ios-compatibility-patches.sha256"
cp "$projection_manifest_path" "$temporary_root/android-source-projection-patches.sha256"
cp "$projection_postimages_path" "$temporary_root/android-source-projection-postimages.sha256"
cp "$ios_resource_manifest_path" "$temporary_root/ios-resource-patches.sha256"
cp "$android_resource_manifest_path" "$temporary_root/android-resource-patches.sha256"
for joined_source_member in "${joined_source_members[@]}"; do
  mkdir -p "$(dirname -- "$temporary_root/ios-simulator-joined-source/$joined_source_member")"
  cp "$joined_source_root/$joined_source_member" "$temporary_root/ios-simulator-joined-source/$joined_source_member"
done
cp "$repository_root/third_party/libreoffice/SOURCE_CORRESPONDENCE.md" "$temporary_root/SOURCE_CORRESPONDENCE.md"
cp "$repository_root/third_party/libreoffice/revision.env" \
  "$temporary_root/revision.env"
# Every carried patch and every manifest-listed patch must be a top-level member.
for carried_patch in "$repository_root/third_party/libreoffice/patches/"*.patch; do
  if ! cmp -s "$carried_patch" "$temporary_root/$(basename -- "$carried_patch")"; then
    echo "corresponding-source packet is missing a carried patch: $(basename -- "$carried_patch")" >&2
    exit 65
  fi
done
for patch_manifest in security-patches.sha256 android-compatibility-patches.sha256 \
    android-packaging-patches.sha256 android-source-projection-patches.sha256 \
    ios-compatibility-patches.sha256 ios-resource-patches.sha256 \
    android-resource-patches.sha256; do
  while read -r _ listed_patch trailing; do
    if [[ "$listed_patch" != patches/* || -n "${trailing:-}" || ! -f "$temporary_root/${listed_patch#patches/}" ]]; then
      echo "corresponding-source packet is missing a manifest-listed patch: $listed_patch" >&2
      exit 65
    fi
  done < "$temporary_root/$patch_manifest"
done
(cd "$temporary_root/ios-simulator-joined-source" && shasum -a 256 -c approved-transforms.sha256 >/dev/null)

support_root="$temporary_root/build-support"
mkdir -p \
  "$support_root/scripts" \
  "$support_root/third_party" \
  "$support_root/tools" \
  "$support_root/docs/adr"
cp -R "$repository_root/scripts/libreoffice" "$support_root/scripts/"
cp "$repository_root/scripts/rebuild-ios-worksheet-runtime.py" \
   "$repository_root/scripts/verify-registry-runtimes.py" "$support_root/scripts/"
cp -R "$repository_root/third_party/libreoffice" "$support_root/third_party/"
mkdir -p "$support_root/tools/libreoffice"
for simulator_overlay_file in \
  ios-runtime-resource-copy.mjs \
  ios-simulator-build-path-map.mjs \
  ios-simulator-build-path-map.json \
  ios-simulator-build-path-map.patch; do
  cp "$repository_root/tools/libreoffice/$simulator_overlay_file" \
    "$support_root/tools/libreoffice/"
done
cp "$repository_root/docs/DEPENDENCY_SECURITY.md" "$support_root/docs/"
cp "$repository_root/docs/dependency-audit-dispositions.json" "$support_root/docs/"
while read -r guide_name guide_bytes guide_sha256; do
  cp "$repository_root/docs/${guide_name}_FULL.md" "$support_root/docs/"
  cp "$support_root/docs/${guide_name}_FULL.md" "$support_root/docs/$guide_name.md"
  for guide_member in "$support_root/docs/${guide_name}_FULL.md" "$support_root/docs/$guide_name.md"; do
    if [[ $(wc -c < "$guide_member") -ne "$guide_bytes" ||
          "$(shasum -a 256 "$guide_member" | sed 's/[[:space:]].*$//')" != "$guide_sha256" ]]; then
      echo "complete build-support guide identity mismatch: $guide_name" >&2
      exit 65
    fi
  done
done <<'NFV_COMPLETE_GUIDE_PINS'
FUZZING 30147 bebab6a6ea6d6dbce0b2cd05452fad5222f9c147601f903338c54c58feb002d3
PERFORMANCE 20302 35e0b705ecc426a5bd1eef102071841ce95d7fc9fc31ab0fddd3dffb67bded01
LIBREOFFICE_ENGINE 52281 4d6856d875cbb3978c01b1658358dfacf20b6d29a275975a13adfe75f12201cd
NFV_COMPLETE_GUIDE_PINS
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
  "0016-document-import-budget-and-viewer-hardening.patch" \
  "0017-fontconfig-gperf-toolchain.patch" \
  "0018-ios-arial-narrow-open-sans-condensed-substitution.patch" \
  "0019-android-arial-narrow-open-sans-condensed-substitution.patch" \
  "0020-ios-xcode-27-minimum-ios-15.patch" \
  "0021-ios-presentation-query.patch" \
  "0022-ios-cjk-font-fallback.patch" \
  "0023-ios-xcode-27-coregraphics-flag-casts.patch" \
  "0024-ios-uniform-type-identifiers.patch" \
  "ios-explicit-hidden-worksheet.patch" \
  "nfv-presentation-query-source-projection.patch" \
  "security-patches.sha256" \
  "android-compatibility-patches.sha256" \
  "android-packaging-patches.sha256" \
  "ios-compatibility-patches.sha256" \
  "android-source-projection-patches.sha256" \
  "android-source-projection-postimages.sha256" \
  "ios-resource-patches.sha256" \
  "android-resource-patches.sha256" \
  "ios-simulator-joined-source/approved-transforms.sha256" \
  "ios-simulator-joined-source/ios-simulator-build-path-map.json" \
  "ios-simulator-joined-source/ios-simulator-build-path-map.patch" \
  "ios-simulator-joined-source/patches/04-corrected-sd-engine-root.patch" \
  "ios-simulator-joined-source/patches/05-cjk-b-engine-root.patch" \
  "SOURCE_CORRESPONDENCE.md" \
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
