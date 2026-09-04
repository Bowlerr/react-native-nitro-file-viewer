#!/usr/bin/env bash
set -euo pipefail

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
repository_root=$(CDPATH= cd -- "$script_dir/../.." && pwd -P)
archive_path=${1:-}
podspec_path=${2:-}
output_dir=${3:-}

if [[ -z "$archive_path" || -z "$podspec_path" || -z "$output_dir" ||
      "$archive_path" != /* || "$podspec_path" != /* || "$output_dir" != /* ]]; then
  echo "usage: $0 /absolute/runtime.zip /absolute/runtime.podspec /absolute/output" >&2
  exit 64
fi
if [[ -e "$output_dir" || -L "$output_dir" ]]; then
  echo "staged iOS runtime pod output already exists: $output_dir" >&2
  exit 73
fi
if [[ ! -f "$podspec_path" || -L "$podspec_path" ]]; then
  echo "iOS runtime podspec is missing or is a symlink: $podspec_path" >&2
  exit 66
fi

# shellcheck source=/dev/null
. "$repository_root/third_party/libreoffice/distribution.env"
# shellcheck source=/dev/null
. "$repository_root/third_party/libreoffice/runtime-artifacts.env"
"$script_dir/verify-ios-runtime-xcframework.sh" \
  "$archive_path" "$RUNTIME_VERSION" >/dev/null

actual_archive_sha=$(shasum -a 256 "$archive_path" | sed 's/[[:space:]].*$//')
actual_podspec_sha=$(shasum -a 256 "$podspec_path" | sed 's/[[:space:]].*$//')
if [[ "$actual_archive_sha" != "$IOS_ARCHIVE_SHA256" ||
      "$actual_podspec_sha" != "$IOS_PODSPEC_SHA256" ]]; then
  echo "iOS runtime archive or podspec does not match the checked-in RC pin." >&2
  exit 65
fi

output_parent=$(dirname -- "$output_dir")
mkdir -p "$output_parent"
temporary_root=$(mktemp -d "$output_parent/.nitro-file-viewer-local-pod.XXXXXX")
cleanup() {
  case "$temporary_root" in
    "$output_parent"/.nitro-file-viewer-local-pod.*) rm -rf -- "$temporary_root" ;;
  esac
}
trap cleanup EXIT
unzip -q "$archive_path" -d "$temporary_root"
cp "$podspec_path" "$temporary_root/$IOS_RUNTIME_POD.podspec"
if find "$temporary_root" -type l -print -quit | rg -q .; then
  echo "staged iOS runtime pod contains a symbolic link." >&2
  exit 65
fi
mv "$temporary_root" "$output_dir"
temporary_root=''
trap - EXIT
echo "Staged local iOS runtime pod at $output_dir"

