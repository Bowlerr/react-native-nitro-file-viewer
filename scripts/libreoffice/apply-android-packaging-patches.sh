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
  --verify-native)
    mode=native
    shift
    ;;
esac
checkout_dir=${1:-}

if [[ -z "$checkout_dir" || $# -ne 1 || "$checkout_dir" != /* ]]; then
  echo "usage: $0 [--verify-only|--verify-native] /absolute/path/to/collabora-office" >&2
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

if [[ "$mode" == apply ]]; then
  if [[ "$packaging_applied" == 1 ]]; then
    echo "Collabora Android packaging patch is already applied: $(basename -- "$packaging_patch")"
  else
    git -C "$checkout_dir" apply "$packaging_patch"
    packaging_applied=1
    echo "Applied Collabora Android packaging patch: $(basename -- "$packaging_patch")"
  fi
fi

if [[ "$mode" != native && "$packaging_applied" != 1 ]]; then
  echo "Android packaging patch is not exactly applied" >&2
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
  retained_packaging_guard=$(printf '%s\n' \
    'ENABLE_ANDROIDAPP=true' \
    "LO_BUILDDIR=$checkout_dir/engine" \
    "ANDROID_ABI=$guard_abi" \
    "ANDROID_PACKAGING_PATCH_SET_SHA256=$guard_packaging_patch_set" \
    "ANDROID_PACKAGING_NDK_REVISION=$guard_packaging_ndk")
  if [[ "$guard_builddir" != "$checkout_dir/engine" ||
        ( "$(<"$android_config_guard")" != "$legacy_guard" &&
          "$(<"$android_config_guard")" != "$current_guard" &&
          ( ! "$guard_packaging_patch_set" =~ ^[0-9a-f]{64}$ ||
            ! "$guard_packaging_ndk" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ||
            "$(<"$android_config_guard")" != "$retained_packaging_guard" ) ) ]]; then
    echo "retained Android configuration guard contains unexpected data" >&2
    exit 65
  fi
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
expected_native_tree=$(GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" write-tree)
for approved_patch in "${packaging_patches[@]}"; do
  if ! GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" \
      apply --cached "$approved_patch"; then
    echo "approved Android packaging patch stack does not apply after the native stack" >&2
    exit 65
  fi
done
expected_combined_tree=$(GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" write-tree)

GIT_INDEX_FILE="$actual_index" git -C "$checkout_dir" read-tree HEAD
GIT_INDEX_FILE="$actual_index" git -C "$checkout_dir" add -A -- .
if [[ -e "$android_config_guard" ]]; then
  GIT_INDEX_FILE="$actual_index" git -C "$checkout_dir" \
    update-index --force-remove -- .nitro-file-viewer-android-config.env
fi
actual_tree=$(GIT_INDEX_FILE="$actual_index" git -C "$checkout_dir" write-tree)
if [[ "$mode" == native ]]; then
  if [[ "$actual_tree" != "$expected_native_tree" &&
        "$actual_tree" != "$expected_combined_tree" ]]; then
    echo "source checkout does not exactly match an approved pre-native Android tree" >&2
    exit 65
  fi
  echo "Android source exactly matches an approved pre-native patch tree."
elif [[ "$actual_tree" != "$expected_combined_tree" ]]; then
  echo "source checkout does not exactly match the combined approved Android patch stacks" >&2
  exit 65
else
  echo "Android source exactly matches the approved security, native compatibility, and packaging patch stacks."
fi
