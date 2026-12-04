#!/usr/bin/env bash
set -euo pipefail

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
repository_root=$(CDPATH= cd -- "$script_dir/../.." && pwd -P)

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "Collabora's iOS engine build requires macOS and Xcode." >&2
  exit 69
fi

checkout_dir=${1:-}
if [[ -z "$checkout_dir" ]]; then
  echo "usage: $0 /absolute/path/to/collabora-office" >&2
  exit 64
fi

if [[ "$checkout_dir" != /* || ! -d "$checkout_dir" || -L "$checkout_dir" ]]; then
  echo "checkout path must be absolute" >&2
  exit 64
fi
checkout_dir=$(CDPATH= cd -- "$checkout_dir" && pwd -P)
minimum_free_gib=${NITRO_FILE_VIEWER_MIN_FREE_GIB:-20}
safety_reserve_gib=${NITRO_FILE_VIEWER_FREE_SPACE_RESERVE_GIB:-8}
storage_policy=${NITRO_FILE_VIEWER_STORAGE_POLICY:-legacy}
build_jobs=${NITRO_BUILD_JOBS:-4}
if [[ ! "$minimum_free_gib" =~ ^[1-9][0-9]*$ ||
      ! "$safety_reserve_gib" =~ ^(0|[1-9][0-9]*)$ ||
      ! "$build_jobs" =~ ^[1-4]$ ]]; then
  echo "iOS device build requires 1-4 jobs and integer storage thresholds" >&2
  exit 64
fi
case "$storage_policy" in
  legacy)
    if (( minimum_free_gib < 20 || minimum_free_gib > 1024 ||
          safety_reserve_gib < 8 || safety_reserve_gib > 64 )); then
      echo "legacy iOS device build requires floor >=20 GiB and reserve 8-64 GiB" >&2
      exit 64
    fi
    ;;
  observed-10gib-v1)
    if (( minimum_free_gib != 10 || safety_reserve_gib != 0 )); then
      echo "observed-10gib-v1 requires explicit 10 GiB trigger and zero stacked reserve" >&2
      exit 64
    fi
    ;;
  *) echo "unknown iOS device storage policy: $storage_policy" >&2; exit 64 ;;
esac

command -v xcodebuild >/dev/null || {
  echo "xcodebuild is required" >&2
  exit 69
}

# Homebrew installs GNU Make as gmake and exposes an opt-in `make` shim. The
# engine's host-tools configure step requires GNU Make 4.2 or newer.
if command -v brew >/dev/null; then
  gnu_make_prefix=$(brew --prefix make 2>/dev/null || true)
  if [[ -n "$gnu_make_prefix" && -d "$gnu_make_prefix/libexec/gnubin" ]]; then
    PATH="$gnu_make_prefix/libexec/gnubin:$PATH"
    export PATH
  fi
fi

engine_dir="$checkout_dir/engine"
if [[ ! -x "$engine_dir/autogen.sh" ]]; then
  echo "not a Collabora monorepo checkout: $checkout_dir" >&2
  exit 66
fi

# The device build is in-tree, but must stay on the project's external SSD.
repository_volume=$(df -Pk "$repository_root" | awk 'NR == 2 { print $1 }')
engine_volume=$(df -Pk "$engine_dir" | awk 'NR == 2 { print $1 }')
if [[ -z "$repository_volume" || "$engine_volume" != "$repository_volume" ]]; then
  echo "iOS device engine build must remain on the repository's external volume" >&2
  exit 75
fi
# shellcheck source=/dev/null
. "$repository_root/third_party/libreoffice/revision.env"
if [[ "$(git -C "$checkout_dir" rev-parse HEAD)" != "$ENGINE_REVISION" ]]; then
  echo "Collabora checkout is not the pinned engine revision" >&2
  exit 65
fi

"$script_dir/apply-security-patches.sh" "$checkout_dir"
"$script_dir/apply-ios-compatibility-patches.sh" "$checkout_dir"
"$script_dir/apply-ios-resource-patches.sh" "$checkout_dir"

autogen_input="$engine_dir/autogen.input"
expected_autogen_input=$(printf '%s\n' \
  '--with-distro=CPiOS' \
  '--disable-scripting' \
  '--enable-werror' \
  '--with-myspell-dicts')
if [[ -e "$autogen_input" ]]; then
  if [[ "$(<"$autogen_input")" != "$expected_autogen_input" ]]; then
    echo "existing $autogen_input does not match the guarded iOS configuration" >&2
    exit 73
  fi
  echo "Reusing the matching guarded iOS configuration."
else
  printf '%s\n' "$expected_autogen_input" > "$autogen_input"
fi

echo "Building the arm64 iOS device engine with a live SSD floor guard."
bash "$script_dir/run-with-ssd-floor.sh" "$engine_dir" \
  "$minimum_free_gib" "$safety_reserve_gib" -- ./autogen.sh \
  --with-distro=CPiOS --disable-scripting --enable-werror --with-myspell-dicts \
  --with-parallelism=no --with-load-limit=no
bash "$script_dir/run-with-ssd-floor.sh" "$engine_dir" \
  "$minimum_free_gib" "$safety_reserve_gib" -- make -j "$build_jobs" -l "$build_jobs" \
  PARALLELISM=0 LOADLIMIT=

static_list="$engine_dir/workdir/CustomTarget/ios/ios-all-static-libs.list"
if [[ ! -f "$static_list" ]]; then
  echo "build completed without the expected iOS static-library manifest: $static_list" >&2
  exit 65
fi

"$script_dir/write-security-build-metadata.sh" "$checkout_dir" "ios-arm64"

echo "Build finished. Static-library manifest: $static_list"
