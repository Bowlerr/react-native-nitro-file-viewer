#!/usr/bin/env bash
set -euo pipefail

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
repository_root=$(CDPATH= cd -- "$script_dir/../.." && pwd -P)
checkout_dir=${1:-}

if [[ -z "$checkout_dir" || "$checkout_dir" != /* ]]; then
  echo "usage: $0 /absolute/path/to/collabora-office" >&2
  exit 64
fi

curl_makefile="$checkout_dir/engine/external/curl/ExternalProject_curl.mk"
configure_source="$checkout_dir/engine/configure.ac"
if [[ ! -f "$curl_makefile" || ! -f "$configure_source" ]]; then
  echo "not a Collabora monorepo checkout: $checkout_dir" >&2
  exit 66
fi

compatibility_root="$repository_root/third_party/libreoffice"
manifest_file="$compatibility_root/ios-compatibility-patches.sha256"
if [[ ! -f "$manifest_file" ]]; then
  echo "required iOS compatibility manifest is missing: $manifest_file" >&2
  exit 66
fi
patch_files=()
while read -r _ compatibility_patch_path trailing; do
  if [[ -z "$compatibility_patch_path" || -n "${trailing:-}" ]]; then
    echo "invalid iOS compatibility manifest entry" >&2
    exit 65
  fi
  patch_files+=("$compatibility_root/$compatibility_patch_path")
done < "$manifest_file"
if [[ ${#patch_files[@]} -eq 0 ]]; then
  echo "iOS compatibility manifest is empty" >&2
  exit 65
fi
for patch_file in "${patch_files[@]}"; do
  if [[ ! -f "$patch_file" ]]; then
    echo "required iOS compatibility patch is missing: $patch_file" >&2
    exit 66
  fi
done

# shellcheck source=/dev/null
. "$compatibility_root/revision.env"
actual_manifest_sha=$(shasum -a 256 "$manifest_file" | sed 's/[[:space:]].*$//')
if [[ "$actual_manifest_sha" != "$IOS_COMPAT_PATCH_SHA256" ]]; then
  echo "iOS compatibility patch-set checksum mismatch; refusing to modify the engine" >&2
  exit 65
fi
if ! (cd "$compatibility_root" &&
      shasum -a 256 -c "$(basename -- "$manifest_file")" >/dev/null); then
  echo "iOS compatibility patch checksum mismatch; refusing to modify the engine" >&2
  exit 65
fi

for patch_file in "${patch_files[@]}"; do
  patch_name=$(basename -- "$patch_file")
  if git -C "$checkout_dir" apply --reverse --check "$patch_file" >/dev/null 2>&1; then
    echo "LibreOffice iOS compatibility patch is already applied: $patch_name"
  elif git -C "$checkout_dir" apply --check "$patch_file"; then
    git -C "$checkout_dir" apply "$patch_file"
    echo "Applied LibreOffice iOS compatibility patch: $patch_name"
  else
    echo "iOS compatibility patch does not apply cleanly to the pinned engine: $patch_name" >&2
    exit 65
  fi
done

rg -Fq -- 'gb_CONFIGURE_PLATFORMS += --without-apple-sectrust --without-ssl' "$curl_makefile"
rg -Fq 'if test "$SYSTEM_ZXING" = TRUE; then' "$configure_source"
rg -Fq 'AC_MSG_RESULT([yes (internal)])' "$configure_source"
