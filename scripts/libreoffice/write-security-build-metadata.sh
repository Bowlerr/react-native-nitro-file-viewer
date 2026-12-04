#!/usr/bin/env bash
set -euo pipefail

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
repository_root=$(CDPATH= cd -- "$script_dir/../.." && pwd -P)
checkout_dir=${1:-}
platform=${2:-}
build_root=${3:-}
joined_transform_manifest=${4:-}
if [[ $# -gt 4 ]]; then
  echo "unexpected metadata-writer arguments" >&2
  exit 64
fi

if [[ -z "$checkout_dir" || -z "$platform" || "$checkout_dir" != /* ]]; then
  echo "usage: $0 /absolute/path/to/collabora-office <platform> [/absolute/out-of-tree/build]" >&2
  exit 64
fi
if [[ -z "$build_root" ]]; then
  build_root="$checkout_dir/engine"
elif [[ "$build_root" != /* || ! -d "$build_root" || -L "$build_root" ]]; then
  echo "out-of-tree build root must be an absolute, existing real directory" >&2
  exit 64
fi


# Optional exact Simulator joined-source transform set. The default three-layer
# attestation and metadata remain unchanged when no fourth argument is supplied.
joined_patch_root=
joined_transform_sha=
if [[ -n "$joined_transform_manifest" ]]; then
  if [[ "$platform" != ios-simulator-arm64 || "$joined_transform_manifest" != /* ||
        ! -f "$joined_transform_manifest" || -L "$joined_transform_manifest" ]]; then
    echo "invalid Simulator joined-source manifest" >&2
    exit 65
  fi
  joined_transform_sha=$(shasum -a 256 "$joined_transform_manifest" | sed 's/[[:space:]].*$//')
  if [[ "$joined_transform_sha" != "4655eded7836095687a690ad8e3f418a7df37459b22b23004c0c2fc6466a0589" ]]; then
    echo "unapproved Simulator joined-source transform manifest" >&2
    exit 65
  fi
  joined_patch_root=$(CDPATH= cd -- "$(dirname -- "$joined_transform_manifest")" && pwd -P)
  if [[ ! -d "$joined_patch_root/patches" || -L "$joined_patch_root/patches" ]]; then
    echo "invalid joined-source patch directory" >&2
    exit 65
  fi
  for joined_patch in 04-corrected-sd-engine-root.patch 05-cjk-b-engine-root.patch; do
    if [[ ! -f "$joined_patch_root/patches/$joined_patch" ||
          -L "$joined_patch_root/patches/$joined_patch" ]]; then
      echo "joined-source patch must be an ordinary file" >&2
      exit 65
    fi
  done
  if ! (cd "$joined_patch_root" &&
        shasum -a 256 -c "$(basename -- "$joined_transform_manifest")" >/dev/null); then
    echo "joined-source transform checksum mismatch" >&2
    exit 65
  fi
fi

if [[ -n "$joined_transform_manifest" ]]; then
  . "$script_dir/joined-source-private-git.sh"
  nfv_joined_git_bind || { echo "invalid/private Git admission binding" >&2; exit 65; }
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
"$script_dir/apply-security-patches.sh" --verify-only "$checkout_dir" "$platform"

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
    "ANDROID_SOURCE_PROJECTION_PATCH_SET_SHA256=$ANDROID_SOURCE_PROJECTION_PATCH_SET_SHA256"
    "ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256=$ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256"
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
  "$script_dir/apply-ios-compatibility-patches.sh" --verify-only "$checkout_dir"
  # The iOS resource set (0018) belongs to the two iOS engine builds only; the
  # macOS filter host (ios-filter-host-darwin-arm64) does not carry it.
  ios_resource_manifest=
  if [[ "$platform" == ios-arm64 || "$platform" == ios-simulator-arm64 ]]; then
    "$script_dir/apply-ios-resource-patches.sh" --verify-only "$checkout_dir"
    ios_resource_manifest="$repository_root/third_party/libreoffice/ios-resource-patches.sha256"
  fi
  ios_compat_metadata+=("IOS_COMPAT_PATCH_SHA256=$IOS_COMPAT_PATCH_SHA256")
fi

simulator_path_map_tool="$repository_root/tools/libreoffice/ios-simulator-build-path-map.mjs"
simulator_path_map_metadata=()
if [[ "$platform" == ios-simulator-arm64 ]]; then
  node "$simulator_path_map_tool" --verify-only "$checkout_dir" >/dev/null
  simulator_path_map_fields=$(node "$simulator_path_map_tool" --metadata)
  while IFS= read -r field; do
    simulator_path_map_metadata+=("$field")
  done <<< "$simulator_path_map_fields"
fi

# Attest the complete tracked source tree against the ordered, pinned platform
# patch stack. Build outputs may be untracked, but edits to any tracked source
# outside this stack (or to any file added by it) must fail closed.
validation_root=$(mktemp -d "${TMPDIR:-/tmp}/nfv-security-attestation.XXXXXX")
cleanup() {
  case "${validation_root:-}" in
    "${TMPDIR:-/tmp}"/nfv-security-attestation.*) rm -rf -- "$validation_root" ;;
  esac
}
trap cleanup EXIT
expected_index="$validation_root/expected.index"
actual_index="$validation_root/actual.index"
GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" read-tree HEAD
apply_manifest_to_expected_index() {
  local manifest_file=$1
  local patch_root=${2:-"$repository_root/third_party/libreoffice"}
  local patch_digest patch_path trailing
  while read -r patch_digest patch_path trailing; do
    if [[ -z "$patch_path" || -n "${trailing:-}" ||
          "$patch_path" != patches/* || "$patch_path" == *..* ]]; then
      echo "invalid attested patch manifest entry: $manifest_file" >&2
      exit 65
    fi
    if ! GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" \
        apply --cached "$patch_root/$patch_path"; then
      echo "approved ordered patch stack does not apply to pinned source: $patch_path" >&2
      exit 65
    fi
  done < "$manifest_file"
}
apply_manifest_to_expected_index "$security_manifest"
if [[ "$platform" == android-* ]]; then
  apply_manifest_to_expected_index "$android_manifest"
  apply_manifest_to_expected_index \
    "$repository_root/third_party/libreoffice/android-source-projection-patches.sha256"
  apply_manifest_to_expected_index \
    "$repository_root/third_party/libreoffice/android-packaging-patches.sha256"
elif [[ "$platform" == ios-* ]]; then
  apply_manifest_to_expected_index "$ios_manifest"
  [[ -z "$ios_resource_manifest" ]] || apply_manifest_to_expected_index "$ios_resource_manifest"
fi
if [[ "$platform" == ios-simulator-arm64 ]]; then
  if ! node "$simulator_path_map_tool" --patch |
      GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" \
        apply --cached --whitespace=error -; then
    echo "approved Simulator path-map overlay does not apply to pinned source" >&2
    exit 65
  fi
fi
if [[ -n "$joined_transform_manifest" ]]; then
  # The exact manifest orders corrected SD3 before B9, after the path-map layer.
  apply_manifest_to_expected_index "$joined_transform_manifest" "$joined_patch_root"
fi
expected_tree=$(GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" write-tree)
GIT_INDEX_FILE="$actual_index" git -C "$checkout_dir" read-tree HEAD
GIT_INDEX_FILE="$actual_index" git -C "$checkout_dir" add -u
while IFS= read -r -d '' added_file; do
  if [[ -e "$checkout_dir/$added_file" || -L "$checkout_dir/$added_file" ]]; then
    GIT_INDEX_FILE="$actual_index" git -C "$checkout_dir" add -- "$added_file"
  fi
done < <(GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" \
  diff --cached --name-only -z --diff-filter=A)
actual_tree=$(GIT_INDEX_FILE="$actual_index" git -C "$checkout_dir" write-tree)
if [[ "$actual_tree" != "$expected_tree" ]]; then
  echo "tracked source checkout does not exactly match the approved ordered platform patch stack" >&2
  exit 65
fi

if [[ -n "$joined_transform_manifest" ]]; then
  nfv_joined_git_account || { echo "private Git output budget exceeded/unknown" >&2; exit 65; }
fi

source_sha=$(shasum -a 256 "$source_file" | sed 's/[[:space:]].*$//')
metadata_dir="$build_root/workdir/NitroFileViewer"
mkdir -p "$metadata_dir"
metadata_fields=(
  "ENGINE_REVISION=$ENGINE_REVISION"
  "SECURITY_PATCH_SHA256=$SECURITY_PATCH_SHA256"
  "CURL_VERSION=$CURL_VERSION"
)
# Bash 3.2 treats an empty array as unset under nounset. Only expand the
# populated platform array, keeping the common output array nonempty.
if [[ "$platform" == android-* ]]; then
  metadata_fields+=("${android_compat_metadata[@]}")
elif [[ "$platform" == ios-* ]]; then
  metadata_fields+=("${ios_compat_metadata[@]}")
fi
if [[ "$platform" == ios-simulator-arm64 ]]; then
  metadata_fields+=("${simulator_path_map_metadata[@]}")
fi
if [[ -n "$joined_transform_manifest" ]]; then
  metadata_fields+=(
    "IOS_SIMULATOR_JOINED_SOURCE_MANIFEST_SHA256=$joined_transform_sha"
    "IOS_SIMULATOR_JOINED_SOURCE_TREE=$expected_tree"
  )
fi
metadata_fields+=("PATCHED_LOADER_SHA256=$source_sha" "PLATFORM=$platform")
printf '%s\n' "${metadata_fields[@]}" > "$metadata_dir/security-build.env"

echo "Recorded security build metadata for $platform."
