#!/usr/bin/env bash
set -euo pipefail

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
repository_root=$(CDPATH= cd -- "$script_dir/../.." && pwd -P)
mode=apply
case "${1:-}" in
  --verify-only)
    mode=verify
    shift
    ;;
  --apply-source-projection)
    mode=projection
    shift
    ;;
  --verify-native)
    mode=native
    shift
    ;;
esac
checkout_dir=${1:-}

if [[ -z "$checkout_dir" || $# -ne 1 || "$checkout_dir" != /* ]]; then
  echo "usage: $0 [--apply-source-projection|--verify-only|--verify-native] /absolute/path/to/collabora-office" >&2
  exit 64
fi

android_app_gradle="$checkout_dir/android/app/build.gradle"
android_lib_gradle="$checkout_dir/android/lib/build.gradle"
if [[ ! -d "$checkout_dir/.git" ||
      ! -f "$android_app_gradle" || ! -f "$android_lib_gradle" ]]; then
  echo "not a Collabora monorepo checkout: $checkout_dir" >&2
  exit 66
fi

# shellcheck source=/dev/null
. "$repository_root/third_party/libreoffice/revision.env"
if [[ "$ANDROID_PACKAGING_NDK_REVISION" != "$ANDROID_NDK_REVISION" ||
      ! "$ANDROID_PACKAGING_NDK_REVISION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "Android packaging NDK revision must exactly match the pinned engine NDK" >&2
  exit 65
fi

patch_root="$repository_root/third_party/libreoffice"
packaging_manifest="$patch_root/android-packaging-patches.sha256"
if [[ ! -f "$packaging_manifest" || -L "$packaging_manifest" ]]; then
  echo "required Android packaging manifest is missing or unsafe" >&2
  exit 66
fi
actual_packaging_manifest_sha=$(shasum -a 256 "$packaging_manifest" | sed 's/[[:space:]].*$//')
if [[ "$actual_packaging_manifest_sha" != "$ANDROID_PACKAGING_PATCH_SET_SHA256" ]] ||
   ! (cd "$patch_root" &&
      shasum -a 256 -c "$(basename -- "$packaging_manifest")" >/dev/null); then
  echo "Android packaging patch-set checksum mismatch" >&2
  exit 65
fi

packaging_patches=()
while read -r _ patch_path trailing; do
  if [[ -z "$patch_path" || -n "${trailing:-}" ||
        "$patch_path" != patches/* || "$patch_path" == *..* ]]; then
    echo "invalid Android packaging manifest entry" >&2
    exit 65
  fi
  packaging_patches+=("$patch_root/$patch_path")
done < "$packaging_manifest"
if [[ ${#packaging_patches[@]} -ne 1 ]]; then
  echo "the reviewed Android packaging patch set must contain exactly one patch" >&2
  exit 65
fi

packaging_patch=${packaging_patches[0]}
expected_numstat=$(printf '%s\n' \
  $'1\t1\tandroid/app/build.gradle' \
  $'1\t1\tandroid/lib/build.gradle')
actual_numstat=$(git -C "$checkout_dir" apply --numstat "$packaging_patch")
if [[ "$actual_numstat" != "$expected_numstat" ||
      $(grep -Fxc -- '-    ndkVersion "29.0.14206865"' "$packaging_patch") -ne 2 ||
      $(grep -Fxc -- "+    ndkVersion \"$ANDROID_PACKAGING_NDK_REVISION\"" "$packaging_patch") -ne 2 ]]; then
  echo "Android packaging patch exceeds the reviewed two-file NDK-pin scope" >&2
  exit 65
fi

packaging_applied=0
if git -C "$checkout_dir" apply --reverse --check "$packaging_patch" >/dev/null 2>&1; then
  packaging_applied=1
elif ! git -C "$checkout_dir" apply --check "$packaging_patch" >/dev/null 2>&1; then
  echo "Android packaging patch is neither cleanly unapplied nor exactly applied" >&2
  exit 65
fi

for gradle_file in "$android_app_gradle" "$android_lib_gradle"; do
  if [[ $(rg -c '^[[:space:]]*ndkVersion[[:space:]]+' "$gradle_file") -ne 1 ]]; then
    echo "Collabora Android Gradle NDK pin is ambiguous: $gradle_file" >&2
    exit 65
  fi
  if [[ "$packaging_applied" == 1 ]]; then
    if [[ $(grep -Fxc -- "    ndkVersion \"$ANDROID_PACKAGING_NDK_REVISION\"" "$gradle_file") -ne 1 ]] ||
       rg -Fq 'ndkVersion "29.0.14206865"' "$gradle_file"; then
      echo "Collabora Android Gradle packaging NDK pin is incomplete: $gradle_file" >&2
      exit 65
    fi
  elif [[ $(grep -Fxc -- '    ndkVersion "29.0.14206865"' "$gradle_file") -ne 1 ]]; then
    echo "Collabora Android Gradle source NDK pin is not pristine: $gradle_file" >&2
    exit 65
  fi
done

projection_manifest="$patch_root/android-source-projection-patches.sha256"
projection_postimages="$patch_root/android-source-projection-postimages.sha256"

# BEGIN PROJECTION INPUT BOUNDARY
nfv_verify_projection_inputs() {
  local patch_root=$1 manifest=$2 postimages=$3 expected_manifest=$4 expected_postimages=$5
  local digest relative trailing actual
  if [[ ! "$expected_manifest" =~ ^[0-9a-f]{64}$ ||
        ! "$expected_postimages" =~ ^[0-9a-f]{64}$ ||
        ! -f "$manifest" || -L "$manifest" ||
        ! -f "$postimages" || -L "$postimages" ]]; then
    echo "source-projection inputs are missing or unsafe" >&2
    return 65
  fi
  actual=$(shasum -a 256 "$manifest" | sed 's/[[:space:]].*$//')
  [[ "$actual" == "$expected_manifest" ]] || return 65
  actual=$(shasum -a 256 "$postimages" | sed 's/[[:space:]].*$//')
  [[ "$actual" == "$expected_postimages" ]] || return 65
  [[ $(wc -l < "$manifest" | tr -d '[:space:]') == 1 ]] || return 65
  read -r digest relative trailing < "$manifest"
  if [[ ! "$digest" =~ ^[0-9a-f]{64}$ ||
        "$relative" != patches/nfv-presentation-query-source-projection.patch ||
        -n "$trailing" || ! -f "$patch_root/$relative" || -L "$patch_root/$relative" ]]; then
    return 65
  fi
  (cd "$patch_root" && shasum -a 256 -c "$(basename -- "$manifest")" >/dev/null) || return 65
  local paths=() path
  while read -r digest path trailing; do
    [[ "$digest" =~ ^[0-9a-f]{64}$ && -z "$trailing" ]] || return 65
    paths+=("$path")
  done < "$postimages"
  [[ ${#paths[@]} == 4 ]] || return 65
  [[ "${paths[0]}" == engine/sd/source/ui/unoidl/unomodel.cxx &&
     "${paths[1]}" == engine/sd/source/ui/unoidl/nfvpresentationquery.hxx &&
     "${paths[2]}" == engine/sd/source/ui/unoidl/nfvquerypolicy.hxx &&
     "${paths[3]}" == engine/desktop/source/lib/init.cxx ]] || return 65
}

nfv_verify_projection_preimage() {
  local checkout=$1 model init header
  model="$checkout/engine/sd/source/ui/unoidl/unomodel.cxx"
  init="$checkout/engine/desktop/source/lib/init.cxx"
  [[ -f "$model" && ! -L "$model" && -f "$init" && ! -L "$init" ]] || return 65
  for header in nfvpresentationquery.hxx nfvquerypolicy.hxx; do
    [[ ! -e "$checkout/engine/sd/source/ui/unoidl/$header" &&
       ! -L "$checkout/engine/sd/source/ui/unoidl/$header" ]] || return 65
  done
  [[ $(wc -c < "$model" | tr -d '[:space:]') == 273658 &&
     $(wc -c < "$init" | tr -d '[:space:]') == 374481 ]] || return 65
  (cd "$checkout" && printf '%s\n' \
    '8f3e870d36d20ea926a33caddce3033f0faec1b779deee5f5c1be9456f4ffd79  engine/sd/source/ui/unoidl/unomodel.cxx' \
    'ad98cffb0e65295d9bdabf10ad2ee3398868e3f6d5ad13ea13cf426bee98bdee  engine/desktop/source/lib/init.cxx' |
    shasum -a 256 -c - >/dev/null)
}

nfv_verify_projection_postimages() {
  local checkout=$1 manifest=$2 digest path trailing
  while read -r digest path trailing; do
    [[ -f "$checkout/$path" && ! -L "$checkout/$path" ]] || return 65
  done < "$manifest"
  (cd "$checkout" && shasum -a 256 -c "$manifest" >/dev/null)
}
# END PROJECTION INPUT BOUNDARY

nfv_verify_projection_inputs "$patch_root" "$projection_manifest" "$projection_postimages" \
  "$ANDROID_SOURCE_PROJECTION_PATCH_SET_SHA256" "$ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256" ||
  { echo "approved Android source-projection inputs are invalid" >&2; exit 65; }
source_projection_patch="$patch_root/patches/nfv-presentation-query-source-projection.patch"
projection_numstat=$(git -C "$checkout_dir" apply --numstat "$source_projection_patch")
expected_projection_numstat=$(printf '%s\n' \
  $'11\t1\tengine/sd/source/ui/unoidl/unomodel.cxx' \
  $'643\t0\tengine/sd/source/ui/unoidl/nfvpresentationquery.hxx' \
  $'164\t0\tengine/sd/source/ui/unoidl/nfvquerypolicy.hxx')
if [[ "$projection_numstat" != "$expected_projection_numstat" ]]; then
  echo "Android source projection exceeds its reviewed three-file scope" >&2
  exit 65
fi

security_manifest="$patch_root/security-patches.sha256"
compatibility_manifest="$patch_root/android-compatibility-patches.sha256"
actual_security_manifest_sha=$(shasum -a 256 "$security_manifest" | sed 's/[[:space:]].*$//')
actual_compatibility_manifest_sha=$(shasum -a 256 "$compatibility_manifest" | sed 's/[[:space:]].*$//')
if [[ "$actual_security_manifest_sha" != "$SECURITY_PATCH_SHA256" ||
      "$actual_compatibility_manifest_sha" != "$ANDROID_COMPAT_PATCH_SHA256" ]] ||
   ! (cd "$patch_root" &&
      shasum -a 256 -c "$(basename -- "$security_manifest")" >/dev/null &&
      shasum -a 256 -c "$(basename -- "$compatibility_manifest")" >/dev/null); then
  echo "approved Android source patch manifests are stale" >&2
  exit 65
fi

native_patches=()
for approved_manifest in \
  "$security_manifest" \
  "$compatibility_manifest"; do
  while read -r _ patch_path trailing; do
    if [[ -z "$patch_path" || -n "${trailing:-}" ||
          "$patch_path" != patches/* || "$patch_path" == *..* ]]; then
      echo "invalid approved Android source patch manifest entry" >&2
      exit 65
    fi
    native_patches+=("$patch_root/$patch_path")
  done < "$approved_manifest"
done

android_config_guard="$checkout_dir/.nitro-file-viewer-android-config.env"
if [[ -e "$android_config_guard" || -L "$android_config_guard" ]]; then
  if [[ ! -f "$android_config_guard" || -L "$android_config_guard" ]]; then
    echo "retained Android configuration guard is not a regular file" >&2
    exit 65
  fi
  guard_builddir=$(sed -n 's/^LO_BUILDDIR=//p' "$android_config_guard")
  guard_abi=$(sed -n 's/^ANDROID_ABI=//p' "$android_config_guard")
  guard_packaging_patch_set=$(sed -n \
    's/^ANDROID_PACKAGING_PATCH_SET_SHA256=//p' "$android_config_guard")
  guard_packaging_ndk=$(sed -n \
    's/^ANDROID_PACKAGING_NDK_REVISION=//p' "$android_config_guard")
  case "$guard_abi" in
    arm64-v8a|armeabi-v7a|x86_64|x86) ;;
    *)
      echo "retained Android configuration guard has an invalid ABI" >&2
      exit 65
      ;;
  esac
  legacy_guard=$(printf '%s\n' \
    'ENABLE_ANDROIDAPP=true' \
    "LO_BUILDDIR=$checkout_dir/engine" \
    "ANDROID_ABI=$guard_abi")
  current_guard=$(printf '%s\n' \
    'ENABLE_ANDROIDAPP=true' \
    "LO_BUILDDIR=$checkout_dir/engine" \
    "ANDROID_ABI=$guard_abi" \
    "ANDROID_PACKAGING_PATCH_SET_SHA256=$ANDROID_PACKAGING_PATCH_SET_SHA256" \
    "ANDROID_PACKAGING_NDK_REVISION=$ANDROID_PACKAGING_NDK_REVISION")
  projected_guard=$(printf '%s\n' \
    'ENABLE_ANDROIDAPP=true' \
    "LO_BUILDDIR=$checkout_dir/engine" \
    "ANDROID_ABI=$guard_abi" \
    "ANDROID_PACKAGING_PATCH_SET_SHA256=$ANDROID_PACKAGING_PATCH_SET_SHA256" \
    "ANDROID_PACKAGING_NDK_REVISION=$ANDROID_PACKAGING_NDK_REVISION" \
    "ANDROID_SOURCE_PROJECTION_PATCH_SET_SHA256=$ANDROID_SOURCE_PROJECTION_PATCH_SET_SHA256" \
    "ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256=$ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256")
  retained_packaging_guard=$(printf '%s\n' \
    'ENABLE_ANDROIDAPP=true' \
    "LO_BUILDDIR=$checkout_dir/engine" \
    "ANDROID_ABI=$guard_abi" \
    "ANDROID_PACKAGING_PATCH_SET_SHA256=$guard_packaging_patch_set" \
    "ANDROID_PACKAGING_NDK_REVISION=$guard_packaging_ndk")
  if [[ "$guard_builddir" != "$checkout_dir/engine" ||
        ( "$(<"$android_config_guard")" != "$projected_guard" &&
          "$(<"$android_config_guard")" != "$legacy_guard" &&
          "$(<"$android_config_guard")" != "$current_guard" &&
          ( ! "$guard_packaging_patch_set" =~ ^[0-9a-f]{64}$ ||
            ! "$guard_packaging_ndk" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ||
            "$(<"$android_config_guard")" != "$retained_packaging_guard" ) ) ]]; then
    echo "retained Android configuration guard contains unexpected data" >&2
    exit 65
  fi
  if [[ "$mode" == verify && "$(<"$android_config_guard")" != "$projected_guard" ]]; then
    echo "final Android guard omits or mismatches source-projection provenance" >&2
    exit 65
  fi
fi

if [[ "$mode" == verify && ! -f "$android_config_guard" ]]; then
  echo "final Android configuration guard is missing" >&2
  exit 65
fi

validation_root=$(mktemp -d "${TMPDIR:-/tmp}/nfv-android-source-tree.XXXXXX")
cleanup() {
  case "${validation_root:-}" in
    "${TMPDIR:-/tmp}"/nfv-android-source-tree.*) rm -rf -- "$validation_root" ;;
  esac
}
trap cleanup EXIT
expected_index="$validation_root/expected.index"
actual_index="$validation_root/actual.index"
GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" read-tree HEAD
for approved_patch in "${native_patches[@]}"; do
  if ! GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" \
      apply --cached "$approved_patch"; then
    echo "approved native Android patch stack does not apply to the pinned source" >&2
    exit 65
  fi
done
base_native_tree=$(GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" write-tree)
for approved_patch in "${packaging_patches[@]}"; do
  if ! GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" \
      apply --cached "$approved_patch"; then
    echo "approved Android packaging patch stack does not apply after the native stack" >&2
    exit 65
  fi
done
base_combined_tree=$(GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" write-tree)
GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" read-tree "$base_native_tree"
GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" apply --cached "$source_projection_patch"
expected_native_tree=$(GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" write-tree)
GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" apply --cached "$packaging_patch"
expected_combined_tree=$(GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" write-tree)

# BEGIN PURE PROJECTION STATE
nfv_projection_state() {
  case "$1" in
    "$4") printf '%s\n' projected-native ;;
    "$5") printf '%s\n' projected-combined ;;
    "$2") printf '%s\n' base-native ;;
    "$3") printf '%s\n' base-combined ;;
    *) printf '%s\n' unknown ;;
  esac
}
nfv_projection_action() {
  case "$1:$2" in
    projection:base-native|projection:base-combined) printf '%s\n' apply-projection ;;
    apply:projected-native) printf '%s\n' apply-packaging ;;
    projection:projected-native|projection:projected-combined|native:projected-native|native:projected-combined|apply:projected-combined|verify:projected-combined)
      printf '%s\n' verify ;;
    *) printf '%s\n' stop ;;
  esac
}
# END PURE PROJECTION STATE

nfv_actual_android_tree() {
  GIT_INDEX_FILE="$actual_index" git -C "$checkout_dir" read-tree HEAD
  GIT_INDEX_FILE="$actual_index" git -C "$checkout_dir" add -A -- .
  if [[ -e "$android_config_guard" ]]; then
    GIT_INDEX_FILE="$actual_index" git -C "$checkout_dir" update-index --force-remove -- .nitro-file-viewer-android-config.env
  fi
  GIT_INDEX_FILE="$actual_index" git -C "$checkout_dir" write-tree
}
actual_tree=$(nfv_actual_android_tree)
state=$(nfv_projection_state "$actual_tree" "$base_native_tree" "$base_combined_tree" "$expected_native_tree" "$expected_combined_tree")
action=$(nfv_projection_action "$mode" "$state")
case "$action" in
  apply-projection)
    nfv_verify_projection_preimage "$checkout_dir" ||
      { echo "source projection requires the exact reviewed K preimages" >&2; exit 65; }
    git -C "$checkout_dir" apply --check "$source_projection_patch"
    git -C "$checkout_dir" apply "$source_projection_patch"
    nfv_verify_projection_postimages "$checkout_dir" "$projection_postimages" ||
      { echo "source projection did not produce the declared postimages" >&2; exit 65; }
    ;;
  apply-packaging)
    nfv_verify_projection_postimages "$checkout_dir" "$projection_postimages" ||
      { echo "packaging requires verified source-projection postimages" >&2; exit 65; }
    git -C "$checkout_dir" apply "$packaging_patch"
    ;;
  verify)
    nfv_verify_projection_postimages "$checkout_dir" "$projection_postimages" ||
      { echo "source-projection postimages do not match" >&2; exit 65; }
    ;;
  *)
    echo "source checkout is not an exact approved state for this Android phase" >&2
    exit 65
    ;;
esac
actual_tree=$(nfv_actual_android_tree)
state=$(nfv_projection_state "$actual_tree" "$base_native_tree" "$base_combined_tree" "$expected_native_tree" "$expected_combined_tree")
if [[ "$state" != projected-native && "$state" != projected-combined ]]; then
  echo "source projection is incomplete or outside the approved whole tree" >&2
  exit 65
fi
if [[ "$mode" == apply || "$mode" == verify ]]; then
  if [[ "$state" != projected-combined ]]; then
    echo "Android packaging is incomplete" >&2
    exit 65
  fi
fi
echo "Android source exactly matches the approved projected source state: $state"
