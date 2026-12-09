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
platform=${2:-}

if [[ -z "$checkout_dir" || $# -gt 2 ||
      ( "$mode" == apply && $# -ne 1 ) ||
      ( "$mode" == verify && $# -ne 2 ) ]]; then
  echo "usage: $0 /absolute/path/to/collabora-office | $0 --verify-only /absolute/path/to/collabora-office <platform>" >&2
  exit 64
fi

if [[ "$checkout_dir" != /* ]]; then
  echo "checkout path must be absolute" >&2
  exit 64
fi

target="$checkout_dir/engine/desktop/source/lib/init.cxx"
if [[ ! -f "$target" ||
      ( ! -d "$checkout_dir/.git" &&
        ( "${NFV_JOINED_GIT_PRIVATE_ROUTE:-}" != private-v1 ||
          ! -f "$checkout_dir/.git" || -L "$checkout_dir/.git" ) ) ]]; then
  echo "not a Collabora monorepo checkout: $checkout_dir" >&2
  exit 66
fi

security_manifest="$repository_root/third_party/libreoffice/security-patches.sha256"
if [[ ! -f "$security_manifest" ]]; then
  echo "required security-patch manifest is missing: $security_manifest" >&2
  exit 66
fi

# shellcheck source=/dev/null
. "$repository_root/third_party/libreoffice/revision.env"
if [[ "$(git -C "$checkout_dir" rev-parse HEAD)" != "$ENGINE_REVISION" ]]; then
  echo "engine revision mismatch; refusing to use the security patch stack" >&2
  exit 65
fi
actual_manifest_sha=$(shasum -a 256 "$security_manifest" | sed 's/[[:space:]].*$//')
if [[ "$actual_manifest_sha" != "$SECURITY_PATCH_SHA256" ]]; then
  echo "security-patch manifest checksum mismatch; refusing to modify the engine" >&2
  exit 65
fi
if ! (cd "$(dirname -- "$security_manifest")" &&
      shasum -a 256 -c "$(basename -- "$security_manifest")" >/dev/null); then
  echo "security patch checksum does not match its manifest" >&2
  exit 65
fi

patch_names=(
  0001-force-inert-viewer-loads.patch
  0004-curl-8.21.0.patch
  0016-document-import-budget-and-viewer-hardening.patch
)
manifest_names=()
while read -r _ patch_path trailing; do
  if [[ -z "$patch_path" || -n "${trailing:-}" ||
        "$patch_path" != patches/* ]]; then
    echo "invalid security-patch manifest entry" >&2
    exit 65
  fi
  manifest_names+=("${patch_path#patches/}")
done < "$security_manifest"
if [[ ${#manifest_names[@]} -ne ${#patch_names[@]} ]]; then
  echo "security-patch manifest does not contain the approved ordered stack" >&2
  exit 65
fi
for ((i = 0; i < ${#patch_names[@]}; ++i)); do
  if [[ "${manifest_names[i]}" != "${patch_names[i]}" ]]; then
    echo "security-patch manifest does not contain the approved ordered stack" >&2
    exit 65
  fi
done

validation_root=$(mktemp -d "${TMPDIR:-/tmp}/nfv-security-stack.XXXXXX")
cleanup() {
  case "${validation_root:-}" in
    "${TMPDIR:-/tmp}"/nfv-security-stack.*) rm -rf -- "$validation_root" ;;
  esac
}
trap cleanup EXIT

expected_index="$validation_root/expected.index"
actual_index="$validation_root/actual.index"
GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" read-tree HEAD
prefix_trees=()
prefix_trees+=("$(GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" write-tree)")
for patch_name in "${patch_names[@]}"; do
  patch_file="$repository_root/third_party/libreoffice/patches/$patch_name"
  if ! GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" \
      apply --cached "$patch_file"; then
    echo "approved security patch does not apply to the pinned source: $patch_name" >&2
    exit 65
  fi
  prefix_trees+=("$(GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" write-tree)")
done

patched_files=()
while IFS= read -r -d '' patched_file; do
  patched_files+=("$patched_file")
done < <(GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" \
  diff --cached --name-only -z --diff-filter=ACDMRTUXB)
if [[ ${#patched_files[@]} -eq 0 ]]; then
  echo "approved security patch stack changes no source files" >&2
  exit 65
fi

# Stage only approved source paths in a disposable index. This detects edits to
# either patch, including additions from 0016, without reversing overlapping
# hunks from 0001 out of the finished stack.
GIT_INDEX_FILE="$actual_index" git -C "$checkout_dir" read-tree HEAD
for patched_file in "${patched_files[@]}"; do
  if [[ -e "$checkout_dir/$patched_file" || -L "$checkout_dir/$patched_file" ]] ||
     GIT_INDEX_FILE="$actual_index" git -C "$checkout_dir" \
       ls-files --error-unmatch -- "$patched_file" >/dev/null 2>&1; then
    GIT_INDEX_FILE="$actual_index" git -C "$checkout_dir" \
      add -A -- "$patched_file"
  fi
done
actual_tree=$(GIT_INDEX_FILE="$actual_index" git -C "$checkout_dir" write-tree)

# The iOS source tree carries the full approved iOS compatibility stack on top
# of the security stack. Some of those patches (for example 0005 curl and 0023
# CoreGraphics casts in init.cxx) edit files the security stack also edits, so
# compare the security-touched paths against the security stack followed by
# each ordered prefix of the checksum-pinned iOS stack. Verification requires
# the complete stack; apply mode also accepts a prefix so an interrupted iOS
# build can be resumed after the iOS stack grows.
ios_overlay_trees=()
ios_overlay_tree=''
if [[ "$mode" == apply || "$platform" == ios-* ]]; then
  ios_manifest="$repository_root/third_party/libreoffice/ios-compatibility-patches.sha256"
  if [[ -f "$ios_manifest" ]] &&
     [[ "$(shasum -a 256 "$ios_manifest" | sed 's/[[:space:]].*$//')" == "$IOS_COMPAT_PATCH_SHA256" ]] &&
     (cd "$(dirname -- "$ios_manifest")" &&
       shasum -a 256 -c "$(basename -- "$ios_manifest")" >/dev/null); then
    overlay_index="$validation_root/ios-overlay.index"
    restricted_index="$validation_root/ios-restricted.index"
    cp "$expected_index" "$overlay_index"
    ios_overlay_complete=1
    while read -r _ ios_patch_path trailing; do
      if [[ -z "$ios_patch_path" || -n "${trailing:-}" ||
            "$ios_patch_path" != patches/* || "$ios_patch_path" == *..* ]]; then
        echo "invalid iOS compatibility manifest entry" >&2
        exit 65
      fi
      if ! GIT_INDEX_FILE="$overlay_index" git -C "$checkout_dir" \
          apply --cached "$repository_root/third_party/libreoffice/$ios_patch_path" 2>/dev/null; then
        ios_overlay_complete=0
        break
      fi
      GIT_INDEX_FILE="$restricted_index" git -C "$checkout_dir" read-tree HEAD
      printf '%s\0' "${patched_files[@]}" |
        GIT_INDEX_FILE="$restricted_index" git -C "$checkout_dir" \
          update-index --force-remove -z --stdin
      GIT_INDEX_FILE="$overlay_index" git -C "$checkout_dir" --literal-pathspecs \
        ls-files -s -z -- "${patched_files[@]}" |
        GIT_INDEX_FILE="$restricted_index" git -C "$checkout_dir" \
          update-index -z --index-info
      ios_overlay_trees+=("$(GIT_INDEX_FILE="$restricted_index" git -C "$checkout_dir" write-tree)")
    done < "$ios_manifest"
    if [[ "$ios_overlay_complete" -eq 1 && ${#ios_overlay_trees[@]} -gt 0 ]]; then
      ios_overlay_tree=${ios_overlay_trees[${#ios_overlay_trees[@]}-1]}
    elif [[ "$mode" == verify ]]; then
      echo "approved iOS compatibility stack does not apply over the security stack" >&2
      exit 65
    fi
  elif [[ "$mode" == verify && "$platform" == ios-* ]]; then
    echo "iOS compatibility manifest is stale; refusing security attestation" >&2
    exit 65
  fi
fi

if [[ "$mode" == verify ]]; then
  expected_tree=${prefix_trees[3]}
  if [[ "$platform" == ios-* ]]; then
    expected_tree=$ios_overlay_tree
  fi
  if [[ "$actual_tree" != "$expected_tree" ]]; then
    echo "source checkout does not exactly match the approved ordered security patch stack" >&2
    exit 65
  fi
else
  matched_prefix=''
  for ((i = ${#patch_names[@]}; i >= 0; --i)); do
    if [[ "$actual_tree" == "${prefix_trees[i]}" ]]; then
      matched_prefix=$i
      break
    fi
  done
  if [[ -z "$matched_prefix" ]]; then
    for overlay_tree in ${ios_overlay_trees[@]+"${ios_overlay_trees[@]}"}; do
      if [[ "$actual_tree" == "$overlay_tree" ]]; then
        matched_prefix=${#patch_names[@]}
        break
      fi
    done
  fi
  if [[ -z "$matched_prefix" ]]; then
    echo "source checkout is not an approved pinned security-stack prefix or final iOS overlay" >&2
    exit 65
  fi
  for ((i = matched_prefix; i < ${#patch_names[@]}; ++i)); do
    patch_name=${patch_names[i]}
    if ! git -C "$checkout_dir" apply --check \
        "$repository_root/third_party/libreoffice/patches/$patch_name"; then
      echo "security patch does not apply cleanly to the pinned engine: $patch_name" >&2
      exit 65
    fi
    git -C "$checkout_dir" apply \
      "$repository_root/third_party/libreoffice/patches/$patch_name"
    echo "Applied LibreOffice security patch: $patch_name"
  done
  if [[ "$matched_prefix" -eq ${#patch_names[@]} ]]; then
    echo "LibreOffice security patch stack is already applied."
  fi
fi

rg -q 'MacroExecMode::NEVER_EXECUTE' "$target"
rg -q 'UpdateDocMode::NO_UPDATE' "$target"
rg -q 'DisableMacrosExecution::set' "$target"
rg -q 'makePropertyValue\(u"ReadOnly"_ustr, true\)' "$target"
rg -Fq 'HostFilter::setAllowedHostsRegex("a^")' "$target"
rg -Fq 'CURL_SHA256SUM := aa1b66a70eace83dc624508745646c08ae561de512ab403adffb93ac87fc72e6' \
  "$checkout_dir/engine/download.lst"
rg -Fq "CURL_TARBALL := curl-$CURL_VERSION.tar.xz" \
  "$checkout_dir/engine/download.lst"
rg -Fq -- '--with-apple-sectrust' \
  "$checkout_dir/engine/external/curl/ExternalProject_curl.mk"
rg -Fq -- '--without-nghttp2' \
  "$checkout_dir/engine/external/curl/ExternalProject_curl.mk"
rg -Fq -- '--disable-smb' \
  "$checkout_dir/engine/external/curl/ExternalProject_curl.mk"
if rg -q 'external/curl/0001-' \
  "$checkout_dir/engine/external/curl/UnpackedTarball_curl.mk"; then
  echo "curl 8.21.0 integration still applies obsolete vulnerability backports" >&2
  exit 65
fi
