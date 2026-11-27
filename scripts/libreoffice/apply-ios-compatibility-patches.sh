#!/usr/bin/env bash
set -euo pipefail

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
repository_root=$(CDPATH= cd -- "$script_dir/../.." && pwd -P)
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

curl_makefile="$checkout_dir/engine/external/curl/ExternalProject_curl.mk"
configure_source="$checkout_dir/engine/configure.ac"
fontconfig_makefile="$checkout_dir/engine/external/fontconfig/UnpackedTarball_fontconfig.mk"
fontconfig_patch="$checkout_dir/engine/external/fontconfig/use-selected-gperf-for-type-probe.patch.1"
if [[ ! -f "$curl_makefile" || ! -f "$configure_source" ||
      ! -f "$fontconfig_makefile" ]]; then
  echo "not a Collabora monorepo checkout: $checkout_dir" >&2
  exit 66
fi

compatibility_root="$repository_root/third_party/libreoffice"
manifest_file="$compatibility_root/ios-compatibility-patches.sha256"
security_manifest="$compatibility_root/security-patches.sha256"
if [[ ! -f "$manifest_file" ]]; then
  echo "required iOS compatibility manifest is missing: $manifest_file" >&2
  exit 66
fi
if [[ ! -f "$security_manifest" ]]; then
  echo "required security manifest is missing: $security_manifest" >&2
  exit 66
fi
patch_files=()
while read -r checksum compatibility_patch_path trailing; do
  if [[ ! "$checksum" =~ ^[0-9a-f]{64}$ ||
        "$compatibility_patch_path" != patches/* ||
        "$compatibility_patch_path" == *..* || -n "${trailing:-}" ]]; then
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
security_patch_files=()
while read -r checksum security_patch_path trailing; do
  if [[ ! "$checksum" =~ ^[0-9a-f]{64}$ ||
        "$security_patch_path" != patches/* ||
        "$security_patch_path" == *..* || -n "${trailing:-}" ]]; then
    echo "invalid security manifest entry" >&2
    exit 65
  fi
  security_patch_files+=("$compatibility_root/$security_patch_path")
done < "$security_manifest"
if [[ ${#security_patch_files[@]} -eq 0 ]]; then
  echo "security manifest is empty" >&2
  exit 65
fi

# shellcheck source=/dev/null
. "$compatibility_root/revision.env"
if [[ "$mode" == verify &&
      "$(git -C "$checkout_dir" rev-parse HEAD)" != "$ENGINE_REVISION" ]]; then
  echo "iOS compatibility checkout is not the pinned engine revision" >&2
  exit 65
fi
actual_manifest_sha=$(shasum -a 256 "$manifest_file" | sed 's/[[:space:]].*$//')
actual_security_manifest_sha=$(shasum -a 256 "$security_manifest" | sed 's/[[:space:]].*$//')
if [[ "$actual_manifest_sha" != "$IOS_COMPAT_PATCH_SHA256" ||
      "$actual_security_manifest_sha" != "$SECURITY_PATCH_SHA256" ]]; then
  echo "iOS compatibility patch-set checksum mismatch; refusing to modify the engine" >&2
  exit 65
fi
if ! (cd "$compatibility_root" &&
      shasum -a 256 -c "$(basename -- "$manifest_file")" >/dev/null &&
      shasum -a 256 -c "$(basename -- "$security_manifest")" >/dev/null); then
  echo "iOS compatibility patch checksum mismatch; refusing to modify the engine" >&2
  exit 65
fi

if [[ "$mode" == apply ]]; then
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
fi

rg -Fq -- 'gb_CONFIGURE_PLATFORMS += --without-apple-sectrust --without-ssl' "$curl_makefile"
rg -Fq 'if test "$SYSTEM_ZXING" = TRUE; then' "$configure_source"
rg -Fq 'AC_MSG_RESULT([yes (internal)])' "$configure_source"
if [[ ! -f "$fontconfig_patch" ]] ||
   ! rg -Fq 'external/fontconfig/use-selected-gperf-for-type-probe.patch.1' "$fontconfig_makefile" ||
   ! rg -Fq '"$GPERF" -L ANSI-C' "$fontconfig_patch"; then
  echo "iOS fontconfig selected-gperf compatibility patch is missing" >&2
  exit 65
fi

# Verify only the compatibility-touched paths against the ordered security +
# iOS compatibility stack. The curl patch extends a file already changed by
# shared security patch 0004, so a HEAD + compatibility-only comparison would
# reject the correct source or accept the wrong predecessor.
if [[ "$mode" != verify ]]; then
  exit 0
fi
validation_root=$(mktemp -d "${TMPDIR:-/tmp}/nfv-ios-compat-source.XXXXXX")
cleanup() {
  case "${validation_root:-}" in
    "${TMPDIR:-/tmp}"/nfv-ios-compat-source.*) rm -rf -- "$validation_root" ;;
  esac
}
trap cleanup EXIT
expected_index="$validation_root/expected.index"
actual_index="$validation_root/actual.index"
GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" read-tree HEAD
for security_patch in "${security_patch_files[@]}"; do
  GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" apply --cached "$security_patch"
done
security_tree=$(GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" write-tree)
for patch_file in "${patch_files[@]}"; do
  GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" apply --cached "$patch_file"
done
expected_tree=$(GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" write-tree)
compatibility_files=()
while IFS= read -r -d '' compatibility_file; do
  compatibility_files+=("$compatibility_file")
done < <(git -C "$checkout_dir" diff --name-only -z "$security_tree" "$expected_tree")
if [[ ${#compatibility_files[@]} -eq 0 ]]; then
  echo "approved iOS compatibility patch stack changes no files" >&2
  exit 65
fi
GIT_INDEX_FILE="$actual_index" git -C "$checkout_dir" read-tree "$security_tree"
GIT_INDEX_FILE="$actual_index" git -C "$checkout_dir" add -A -- "${compatibility_files[@]}"
actual_tree=$(GIT_INDEX_FILE="$actual_index" git -C "$checkout_dir" write-tree)
if [[ "$actual_tree" != "$expected_tree" ]]; then
  echo "source checkout does not exactly match the approved ordered iOS compatibility patch stack" >&2
  exit 65
fi

echo "iOS source exactly matches the approved ordered compatibility patch stack."
