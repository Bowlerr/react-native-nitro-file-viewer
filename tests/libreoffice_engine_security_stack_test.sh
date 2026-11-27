#!/usr/bin/env bash
set -euo pipefail

repository_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)
fixture_root=$(mktemp -d "${TMPDIR:-/tmp}/nfv-engine-security-stack.XXXXXX")
cleanup() {
  case "${fixture_root:-}" in
    "${TMPDIR:-/tmp}"/nfv-engine-security-stack.*) rm -rf -- "$fixture_root" ;;
  esac
}
trap cleanup EXIT

project_root="$fixture_root/project"
checkout="$fixture_root/checkout"
mkdir -p "$project_root/scripts/libreoffice" \
  "$project_root/third_party/libreoffice/patches" \
  "$checkout/engine/desktop/source/lib" \
  "$checkout/engine/external/curl"
cp "$repository_root/scripts/libreoffice/apply-security-patches.sh" \
  "$repository_root/scripts/libreoffice/write-security-build-metadata.sh" \
  "$project_root/scripts/libreoffice/"
printf '%s\n' 'base loader' > "$checkout/engine/desktop/source/lib/init.cxx"
printf '%s\n' 'old curl' > "$checkout/engine/download.lst"
printf '%s\n' 'old curl flags' > "$checkout/engine/external/curl/ExternalProject_curl.mk"
printf '%s\n' '# no obsolete curl backports' > \
  "$checkout/engine/external/curl/UnpackedTarball_curl.mk"
git -C "$checkout" init -q
git -C "$checkout" add .
git -C "$checkout" -c user.name='Security Stack Test' \
  -c user.email='test@example.invalid' commit -q -m base
revision=$(git -C "$checkout" rev-parse HEAD)
patch_root="$project_root/third_party/libreoffice/patches"

printf '%s\n' \
  'base loader' \
  'MacroExecMode::NEVER_EXECUTE' \
  'UpdateDocMode::NO_UPDATE' \
  'DisableMacrosExecution::set' \
  'makePropertyValue(u"ReadOnly"_ustr, true)' \
  'HostFilter::setAllowedHostsRegex("a^")' \
  > "$checkout/engine/desktop/source/lib/init.cxx"
git -C "$checkout" diff -- engine/desktop/source/lib/init.cxx > \
  "$patch_root/0001-force-inert-viewer-loads.patch"
git -C "$checkout" add engine/desktop/source/lib/init.cxx
printf '%s\n' 'DocumentImportBudget admission' >> \
  "$checkout/engine/desktop/source/lib/init.cxx"
mkdir -p "$checkout/engine/include/COKit"
printf '%s\n' 'DocumentImportBudget API' > \
  "$checkout/engine/include/COKit/COKitImportBudget.h"
git -C "$checkout" add -N engine/include/COKit/COKitImportBudget.h
git -C "$checkout" diff -- engine/desktop/source/lib/init.cxx \
  engine/include/COKit/COKitImportBudget.h > \
  "$patch_root/0016-document-import-budget-and-viewer-hardening.patch"
git -C "$checkout" add engine/desktop/source/lib/init.cxx \
  engine/include/COKit/COKitImportBudget.h

printf '%s\n' \
  'CURL_SHA256SUM := aa1b66a70eace83dc624508745646c08ae561de512ab403adffb93ac87fc72e6' \
  'CURL_TARBALL := curl-8.21.0.tar.xz' > "$checkout/engine/download.lst"
printf '%s\n' \
  '--with-apple-sectrust' \
  '--without-nghttp2' \
  '--disable-smb' > "$checkout/engine/external/curl/ExternalProject_curl.mk"
git -C "$checkout" diff -- engine/download.lst \
  engine/external/curl/ExternalProject_curl.mk > \
  "$patch_root/0004-curl-8.21.0.patch"
git -C "$checkout" add engine/download.lst \
  engine/external/curl/ExternalProject_curl.mk
printf '%s\n' 'iOS TLS backend disabled' >> \
  "$checkout/engine/external/curl/ExternalProject_curl.mk"
git -C "$checkout" diff -- engine/external/curl/ExternalProject_curl.mk > \
  "$patch_root/0005-curl-no-tls-backend.patch"

git -C "$checkout" read-tree HEAD
git -C "$checkout" apply --reverse "$patch_root/0005-curl-no-tls-backend.patch"
git -C "$checkout" apply --reverse \
  "$patch_root/0016-document-import-budget-and-viewer-hardening.patch"
git -C "$checkout" apply --reverse "$patch_root/0004-curl-8.21.0.patch"
git -C "$checkout" apply --reverse "$patch_root/0001-force-inert-viewer-loads.patch"

security_manifest="$project_root/third_party/libreoffice/security-patches.sha256"
ios_manifest="$project_root/third_party/libreoffice/ios-compatibility-patches.sha256"
for patch_name in \
  0001-force-inert-viewer-loads.patch \
  0004-curl-8.21.0.patch \
  0016-document-import-budget-and-viewer-hardening.patch; do
  printf '%s  patches/%s\n' \
    "$(shasum -a 256 "$patch_root/$patch_name" | awk '{print $1}')" \
    "$patch_name" >> "$security_manifest"
done
printf '%s  patches/%s\n' \
  "$(shasum -a 256 "$patch_root/0005-curl-no-tls-backend.patch" | awk '{print $1}')" \
  '0005-curl-no-tls-backend.patch' > "$ios_manifest"
printf '%s\n' \
  "ENGINE_REVISION=$revision" \
  'CURL_VERSION=8.21.0' \
  "SECURITY_PATCH_SHA256=$(shasum -a 256 "$security_manifest" | awk '{print $1}')" \
  "IOS_COMPAT_PATCH_SHA256=$(shasum -a 256 "$ios_manifest" | awk '{print $1}')" \
  > "$project_root/third_party/libreoffice/revision.env"

patcher="$project_root/scripts/libreoffice/apply-security-patches.sh"
metadata="$project_root/scripts/libreoffice/write-security-build-metadata.sh"
"$patcher" "$checkout" >/dev/null
"$patcher" "$checkout" >/dev/null
"$patcher" --verify-only "$checkout" test-host >/dev/null
"$metadata" "$checkout" test-host >/dev/null
if ! rg -Fq 'PATCHED_LOADER_SHA256=' \
  "$checkout/engine/workdir/NitroFileViewer/security-build.env"; then
  echo 'security metadata was not written after exact attestation' >&2
  exit 1
fi

cp "$checkout/engine/desktop/source/lib/init.cxx" "$fixture_root/loader.saved"
printf '%s\n' 'tampered loader' >> "$checkout/engine/desktop/source/lib/init.cxx"
if "$patcher" --verify-only "$checkout" test-host >/dev/null 2>&1 ||
   "$metadata" "$checkout" test-host >/dev/null 2>&1; then
  echo 'security stack accepted a tampered overlapping loader' >&2
  exit 1
fi
cp "$fixture_root/loader.saved" "$checkout/engine/desktop/source/lib/init.cxx"

printf '%s\n' 'tampered unrelated tracked source' >> \
  "$checkout/engine/external/curl/UnpackedTarball_curl.mk"
if "$metadata" "$checkout" test-host >/dev/null 2>&1; then
  echo 'security metadata accepted unrelated tracked source edits' >&2
  exit 1
fi
git -C "$checkout" show HEAD:engine/external/curl/UnpackedTarball_curl.mk > \
  "$checkout/engine/external/curl/UnpackedTarball_curl.mk"

git -C "$checkout" apply --reverse \
  "$patch_root/0016-document-import-budget-and-viewer-hardening.patch"
"$patcher" "$checkout" >/dev/null
"$patcher" --verify-only "$checkout" test-host >/dev/null

git -C "$checkout" apply "$patch_root/0005-curl-no-tls-backend.patch"
"$patcher" "$checkout" >/dev/null
"$patcher" --verify-only "$checkout" ios-arm64 >/dev/null
if "$patcher" --verify-only "$checkout" test-host >/dev/null 2>&1; then
  echo 'host security attestation accepted an iOS-only curl overlay' >&2
  exit 1
fi

cp "$security_manifest" "$fixture_root/security-manifest.saved"
cp "$project_root/third_party/libreoffice/revision.env" \
  "$fixture_root/revision.saved"
printf '%s\n' 'stale manifest' >> "$security_manifest"
if "$patcher" --verify-only "$checkout" ios-arm64 >/dev/null 2>&1; then
  echo 'security attestation accepted a stale manifest' >&2
  exit 1
fi
cp "$fixture_root/security-manifest.saved" "$security_manifest"

{
  sed -n '2p' "$fixture_root/security-manifest.saved"
  sed -n '1p' "$fixture_root/security-manifest.saved"
  sed -n '3p' "$fixture_root/security-manifest.saved"
} > "$security_manifest"
printf '%s\n' \
  "ENGINE_REVISION=$revision" \
  'CURL_VERSION=8.21.0' \
  "SECURITY_PATCH_SHA256=$(shasum -a 256 "$security_manifest" | awk '{print $1}')" \
  "IOS_COMPAT_PATCH_SHA256=$(shasum -a 256 "$ios_manifest" | awk '{print $1}')" \
  > "$project_root/third_party/libreoffice/revision.env"
if "$patcher" --verify-only "$checkout" ios-arm64 >/dev/null 2>&1; then
  echo 'security attestation accepted a reordered manifest with a valid hash' >&2
  exit 1
fi
cp "$fixture_root/security-manifest.saved" "$security_manifest"
cp "$fixture_root/revision.saved" \
  "$project_root/third_party/libreoffice/revision.env"

cp "$checkout/engine/external/curl/ExternalProject_curl.mk" \
  "$fixture_root/curl.saved"
printf '%s\n' 'tampered curl' >> \
  "$checkout/engine/external/curl/ExternalProject_curl.mk"
if "$patcher" "$checkout" >/dev/null 2>&1; then
  echo 'security patch rerun accepted a dirty iOS overlap' >&2
  exit 1
fi
cp "$fixture_root/curl.saved" \
  "$checkout/engine/external/curl/ExternalProject_curl.mk"

echo 'LibreOffice engine security stack application and attestation passed.'
