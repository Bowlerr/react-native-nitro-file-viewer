#!/usr/bin/env bash
set -euo pipefail

project_root=/project
host_source=/host-source
work_root=/work/build
checkout_dir="$work_root/checkout"
output_dir=/output/runtime
android_abi=${NFV_ANDROID_ABI:-}
host_uid=${NFV_HOST_UID:-}
host_gid=${NFV_HOST_GID:-}

if [[ "$(uname -s)" != Linux || "$(uname -m)" != x86_64 ]]; then
  echo "the Android engine container must run as linux/amd64" >&2
  exit 69
fi

case "$android_abi" in
  arm64-v8a|armeabi-v7a|x86_64|x86) ;;
  *)
    echo "unsupported or missing NFV_ANDROID_ABI: $android_abi" >&2
    exit 64
    ;;
esac

if [[ ! "$host_uid" =~ ^[0-9]+$ || ! "$host_gid" =~ ^[0-9]+$ ]]; then
  echo "NFV_HOST_UID and NFV_HOST_GID must be numeric" >&2
  exit 64
fi
if [[ "$(id -u)" != "$host_uid" || "$(id -g)" != "$host_gid" ]]; then
  echo "container must run as the requesting host user" >&2
  exit 69
fi

for writable_directory in "$work_root" "$HOME" "${GRADLE_USER_HOME:?}" "${CCACHE_DIR:?}"; do
  if [[ ! -d "$writable_directory" || ! -w "$writable_directory" ]]; then
    echo "managed build directory is not writable: $writable_directory" >&2
    exit 69
  fi
done

# shellcheck source=/dev/null
. "$project_root/third_party/libreoffice/revision.env"

if [[ ! -d "$checkout_dir/.git" ]]; then
  if [[ -e "$checkout_dir" ]]; then
    echo "incomplete managed checkout at $checkout_dir; refusing to overwrite it" >&2
    exit 73
  fi
  prepare_dir=$(mktemp -d "$work_root/.checkout.prepare.XXXXXX")
  cleanup_prepare() {
    if [[ -n "${prepare_dir:-}" && "$prepare_dir" == "$work_root"/.checkout.prepare.* ]]; then
      rm -rf -- "$prepare_dir"
    fi
  }
  trap cleanup_prepare EXIT

  git config --global --add safe.directory "$host_source"
  git clone --no-local --no-checkout "$host_source" "$prepare_dir/checkout"
  git -C "$prepare_dir/checkout" checkout --detach "$ENGINE_REVISION"
  actual_revision=$(git -C "$prepare_dir/checkout" rev-parse HEAD)
  if [[ "$actual_revision" != "$ENGINE_REVISION" ]]; then
    echo "container checkout revision mismatch: $actual_revision" >&2
    exit 65
  fi
  mv "$prepare_dir/checkout" "$checkout_dir"
  rmdir "$prepare_dir"
  prepare_dir=''
  trap - EXIT
else
  actual_revision=$(git -C "$checkout_dir" rev-parse HEAD)
  if [[ "$actual_revision" != "$ENGINE_REVISION" ]]; then
    echo "managed Docker volume contains the wrong engine revision: $actual_revision" >&2
    exit 65
  fi
  echo "Resuming the pinned $android_abi build from the managed Docker volume."
fi

"$project_root/scripts/libreoffice/build-android-engine.sh" \
  "$checkout_dir" "$android_abi"
"$project_root/scripts/libreoffice/assemble-android-runtime.sh" \
  "$checkout_dir" "$android_abi" "$output_dir"

echo "Container build and runtime assembly finished for $android_abi."
