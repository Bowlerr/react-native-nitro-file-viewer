#!/usr/bin/env bash
set -euo pipefail
# Applies the iOS resource patch set (ios-resource-patches.sha256, patches/0018)
# before the iOS engine build compiles officecfg into share/registry/main.xcd.
# Android does not use this set. Mirrors apply-ios-compatibility-patches.sh.
# Only the ios-arm64 and ios-simulator-arm64 engine builds carry this set; the
# macOS filter host (ios-filter-host-darwin-arm64) does not.
#
# Runbook: Simulator runs in verify-only source mode never modify the source,
# and the graph-input-v1 phase exits before the builder's own apply step, yet
# both now verify this set (directly and through
# write-security-build-metadata.sh). A retained Simulator checkout prepared
# before this set existed (e.g. for graph-input-v1) therefore fails until this
# script has been run on it once by hand, in apply mode:
#   scripts/libreoffice/apply-ios-resource-patches.sh /absolute/path/to/collabora-office
script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
repository_root=$(CDPATH= cd -- "$script_dir/../.." && pwd -P)
# revision.env has no field for this set. Keep equal to package-corresponding-source.sh
# and SOURCE_CORRESPONDENCE.md.
ios_resource_manifest_sha256=1b5465ea0eaea3ff35df94025a52ac97f96ea275860fe8a62772abea061e272d
mode=apply
if [[ "${1:-}" == --verify-only ]]; then
  mode=verify
  shift
fi
checkout_dir=${1:-}
if [[ -z "$checkout_dir" || $# -ne 1 || "$checkout_dir" != /* ]]; then
  echo "usage: $0 [--verify-only] /absolute/path/to/collabora-office" >&2
  exit 64
fi
vcl_source="$checkout_dir/engine/officecfg/registry/data/org/openoffice/VCL.xcu"
if [[ ! -f "$vcl_source" || -L "$vcl_source" ]]; then
  echo "not a Collabora monorepo checkout: $checkout_dir" >&2
  exit 66
fi
resource_root="$repository_root/third_party/libreoffice"
manifest_file="$resource_root/ios-resource-patches.sha256"
if [[ ! -f "$manifest_file" || -L "$manifest_file" ]]; then
  echo "required iOS resource manifest is missing or unsafe: $manifest_file" >&2
  exit 66
fi
actual_manifest_sha=$(shasum -a 256 "$manifest_file" | sed 's/[[:space:]].*$//')
if [[ "$actual_manifest_sha" != "$ios_resource_manifest_sha256" ]] ||
   ! (cd "$resource_root" && shasum -a 256 -c "$(basename -- "$manifest_file")" >/dev/null); then
  echo "iOS resource patch-set checksum mismatch; refusing to modify the engine" >&2
  exit 65
fi
patch_files=()
while read -r checksum resource_patch_path trailing; do
  if [[ ! "$checksum" =~ ^[0-9a-f]{64}$ || "$resource_patch_path" != patches/* ||
        "$resource_patch_path" == *..* || -n "${trailing:-}" ||
        ! -f "$resource_root/$resource_patch_path" || -L "$resource_root/$resource_patch_path" ]]; then
    echo "invalid iOS resource manifest entry" >&2
    exit 65
  fi
  patch_files+=("$resource_root/$resource_patch_path")
done < "$manifest_file"
if [[ ${#patch_files[@]} -eq 0 ]]; then
  echo "iOS resource manifest is empty" >&2
  exit 65
fi
for patch_file in "${patch_files[@]}"; do
  while IFS=$'\t' read -r _ _ touched; do
    if [[ "$touched" != engine/officecfg/registry/data/* ]]; then
      echo "iOS resource patch exceeds the officecfg registry scope: $touched" >&2
      exit 65
    fi
  done < <(git -C "$checkout_dir" apply --numstat "$patch_file")
done
# shellcheck source=/dev/null
. "$resource_root/revision.env"
if [[ "$mode" == verify && "$(git -C "$checkout_dir" rev-parse HEAD)" != "$ENGINE_REVISION" ]]; then
  echo "iOS resource checkout is not the pinned engine revision" >&2
  exit 65
fi
if [[ "$mode" == apply ]]; then
  for patch_file in "${patch_files[@]}"; do
    patch_name=$(basename -- "$patch_file")
    if git -C "$checkout_dir" apply --reverse --check "$patch_file" >/dev/null 2>&1; then
      echo "LibreOffice iOS resource patch is already applied: $patch_name"
    elif git -C "$checkout_dir" apply --check "$patch_file"; then
      git -C "$checkout_dir" apply "$patch_file"
      echo "Applied LibreOffice iOS resource patch: $patch_name"
    else
      echo "iOS resource patch does not apply cleanly to the pinned engine: $patch_name" >&2
      exit 65
    fi
  done
fi
# Each touched registry file must equal HEAD plus the ordered set (no other
# patch touches officecfg registry data).
validation_root=$(mktemp -d "${TMPDIR:-/tmp}/nfv-ios-resource-source.XXXXXX")
trap 'rm -rf -- "$validation_root"' EXIT
expected_index="$validation_root/expected.index"
GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" read-tree HEAD
for patch_file in "${patch_files[@]}"; do
  GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" apply --cached "$patch_file"
done
while IFS= read -r -d '' resource_file; do
  expected_blob=$(GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" rev-parse ":$resource_file")
  actual_blob=$(git -C "$checkout_dir" hash-object -- "$resource_file")
  if [[ "$actual_blob" != "$expected_blob" ]]; then
    echo "iOS resource source does not match the approved patch set: $resource_file" >&2
    exit 65
  fi
done < <(GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" diff --cached --name-only -z HEAD)
if ! rg -Fq '<value>arialnarrowmt;liberationsansnarrow;opensanscondensed;' "$vcl_source"; then
  echo "iOS resource source lacks the Arial Narrow -> Open Sans Condensed mapping" >&2
  exit 65
fi
echo "iOS resource source exactly matches the approved patch set."
