#!/usr/bin/env bash
set -euo pipefail

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
repository_root=$(CDPATH= cd -- "$script_dir/../.." && pwd -P)
checkout_dir=${1:-}

if [[ -z "$checkout_dir" ]]; then
  echo "usage: $0 /absolute/path/to/collabora-office" >&2
  exit 64
fi

if [[ "$checkout_dir" != /* ]]; then
  echo "checkout path must be absolute" >&2
  exit 64
fi

target="$checkout_dir/engine/desktop/source/lib/init.cxx"
if [[ ! -f "$target" ]]; then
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

for patch_name in \
  0001-force-inert-viewer-loads.patch \
  0004-curl-8.21.0.patch; do
  patch_file="$repository_root/third_party/libreoffice/patches/$patch_name"
  if git -C "$checkout_dir" apply --reverse --check "$patch_file" >/dev/null 2>&1; then
    echo "LibreOffice security patch is already applied: $patch_name"
  elif git -C "$checkout_dir" apply --check "$patch_file"; then
    git -C "$checkout_dir" apply "$patch_file"
    echo "Applied LibreOffice security patch: $patch_name"
  else
    echo "security patch does not apply cleanly to the pinned engine: $patch_name" >&2
    exit 65
  fi
done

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
