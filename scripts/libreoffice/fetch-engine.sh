#!/usr/bin/env bash
set -euo pipefail

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
repository_root=$(CDPATH= cd -- "$script_dir/../.." && pwd -P)
revision_file="$repository_root/third_party/libreoffice/revision.env"

# shellcheck source=/dev/null
. "$revision_file"

target_dir=${1:-}
if [[ -z "$target_dir" ]]; then
  echo "usage: $0 /absolute/path/to/collabora-office" >&2
  exit 64
fi

if [[ "$target_dir" != /* ]]; then
  echo "target must be an absolute path" >&2
  exit 64
fi

if [[ -e "$target_dir" && ! -d "$target_dir" ]]; then
  echo "target exists and is not a directory: $target_dir" >&2
  exit 73
fi

if [[ -d "$target_dir" ]] && [[ -n "$(find "$target_dir" -mindepth 1 -maxdepth 1 -print -quit 2>/dev/null)" ]]; then
  echo "target exists and is not empty: $target_dir" >&2
  exit 73
fi

fetch_source=${NFV_ENGINE_FETCH_SOURCE:-canonical}
case "$fetch_source" in
  canonical)
    fetch_remote=origin
    fetch_repository=$ENGINE_REPOSITORY
    ;;
  mirror)
    fetch_remote=mirror
    fetch_repository=$ENGINE_MIRROR_REPOSITORY
    ;;
  *)
    echo "NFV_ENGINE_FETCH_SOURCE must be canonical or mirror" >&2
    exit 64
    ;;
esac

target_parent=$(dirname -- "$target_dir")
target_name=$(basename -- "$target_dir")
mkdir -p "$target_parent"
staging_dir=$(mktemp -d "$target_parent/.${target_name}.fetch.XXXXXX")
cleanup() {
  case "${staging_dir:-}" in
    "$target_parent/.${target_name}.fetch."*) rm -rf -- "$staging_dir" ;;
  esac
}
trap cleanup EXIT

git -C "$staging_dir" init
git -C "$staging_dir" remote add origin "$ENGINE_REPOSITORY"
if [[ "$fetch_remote" == mirror ]]; then
  git -C "$staging_dir" remote add mirror "$ENGINE_MIRROR_REPOSITORY"
fi
echo "Fetching the pinned source from $fetch_source: $fetch_repository"
git -C "$staging_dir" fetch --depth=1 "$fetch_remote" "$ENGINE_REVISION"
git -C "$staging_dir" checkout --detach FETCH_HEAD

actual_revision=$(git -C "$staging_dir" rev-parse HEAD)
if [[ "$actual_revision" != "$ENGINE_REVISION" ]]; then
  echo "revision mismatch: expected $ENGINE_REVISION, got $actual_revision" >&2
  exit 65
fi

if [[ ! -f "$staging_dir/engine/include/COKit/COKit.hxx" ||
      ! -f "$staging_dir/engine/include/COKit/COKitInit.h" ]]; then
  echo "pinned checkout does not contain the expected COKit headers" >&2
  exit 65
fi

"$script_dir/apply-security-patches.sh" "$staging_dir"

if [[ -d "$target_dir" ]]; then
  rmdir "$target_dir"
fi
mv "$staging_dir" "$target_dir"
staging_dir=''
trap - EXIT

echo "Checked out $ENGINE_REVISION from $fetch_source at $target_dir"
