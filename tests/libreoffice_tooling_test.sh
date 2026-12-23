#!/usr/bin/env bash
set -euo pipefail

repository_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)
temporary_root=$(mktemp -d "${TMPDIR:-/tmp}/nitro-file-viewer-tooling.XXXXXX")
test_gnupg_home=''
cleanup() {
  if [[ -n "$temporary_root" && "$temporary_root" == "${TMPDIR:-/tmp}"/nitro-file-viewer-tooling.* ]]; then
    rm -rf -- "$temporary_root"
  fi
  case "$test_gnupg_home" in
    /tmp/nfv-gpg-test.*) rm -rf -- "$test_gnupg_home" ;;
  esac
}
trap cleanup EXIT

# shellcheck source=/dev/null
. "$repository_root/third_party/libreoffice/revision.env"
if [[ ! "$ENGINE_REVISION" =~ ^[0-9a-f]{40}$ ]]; then
  echo "LibreOffice engine revision must be a full lowercase commit SHA." >&2
  exit 1
fi
if [[ ! "$ENGINE_SOURCE_DATE_EPOCH" =~ ^[0-9]+$ ]]; then
  echo "LibreOffice source-date epoch must be whole Unix seconds." >&2
  exit 1
fi
if [[ "$CURL_VERSION" != "8.21.0" ]]; then
  echo "LibreOffice curl security pin must be 8.21.0." >&2
  exit 1
fi
if [[ ! "$SECURITY_PATCH_SHA256" =~ ^[0-9a-f]{64}$ ]]; then
  echo "LibreOffice security patch checksum must be a lowercase SHA-256." >&2
  exit 1
fi
if [[ ! "$ANDROID_COMPAT_PATCH_SHA256" =~ ^[0-9a-f]{64}$ ]]; then
  echo "LibreOffice Android compatibility patch checksum must be a lowercase SHA-256." >&2
  exit 1
fi
if [[ ! "$ANDROID_PACKAGING_PATCH_SET_SHA256" =~ ^[0-9a-f]{64}$ ]]; then
  echo "LibreOffice Android packaging patch checksum must be a lowercase SHA-256." >&2
  exit 1
fi
if [[ ! "$ANDROID_PACKAGING_NDK_REVISION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ||
      "$ANDROID_PACKAGING_NDK_REVISION" != "$ANDROID_NDK_REVISION" ]]; then
  echo "LibreOffice Android packaging NDK must exactly match the engine NDK." >&2
  exit 1
fi
if [[ ! "$IOS_COMPAT_PATCH_SHA256" =~ ^[0-9a-f]{64}$ ]]; then
  echo "LibreOffice iOS compatibility patch checksum must be a lowercase SHA-256." >&2
  exit 1
fi
actual_patch_sha=$(shasum -a 256 \
  "$repository_root/third_party/libreoffice/security-patches.sha256" |
  sed 's/[[:space:]].*$//')
if [[ "$actual_patch_sha" != "$SECURITY_PATCH_SHA256" ]]; then
  echo "LibreOffice security patch checksum does not match revision.env." >&2
  exit 1
fi
if ! (cd "$repository_root/third_party/libreoffice" &&
      shasum -a 256 -c security-patches.sha256 >/dev/null); then
  echo "LibreOffice security patch manifest contains a checksum mismatch." >&2
  exit 1
fi
actual_compat_patch_sha=$(shasum -a 256 \
  "$repository_root/third_party/libreoffice/android-compatibility-patches.sha256" |
  sed 's/[[:space:]].*$//')
if [[ "$actual_compat_patch_sha" != "$ANDROID_COMPAT_PATCH_SHA256" ]]; then
  echo "LibreOffice Android compatibility patch-set checksum does not match revision.env." >&2
  exit 1
fi
if ! (cd "$repository_root/third_party/libreoffice" &&
      shasum -a 256 -c android-compatibility-patches.sha256 >/dev/null); then
  echo "LibreOffice Android compatibility patch manifest contains a checksum mismatch." >&2
  exit 1
fi
actual_packaging_patch_sha=$(shasum -a 256 \
  "$repository_root/third_party/libreoffice/android-packaging-patches.sha256" |
  sed 's/[[:space:]].*$//')
if [[ "$actual_packaging_patch_sha" != "$ANDROID_PACKAGING_PATCH_SET_SHA256" ]]; then
  echo "LibreOffice Android packaging patch-set checksum does not match revision.env." >&2
  exit 1
fi
if ! (cd "$repository_root/third_party/libreoffice" &&
      shasum -a 256 -c android-packaging-patches.sha256 >/dev/null); then
  echo "LibreOffice Android packaging patch manifest contains a checksum mismatch." >&2
  exit 1
fi
packaging_manifest="$repository_root/third_party/libreoffice/android-packaging-patches.sha256"
packaging_patch="$repository_root/third_party/libreoffice/patches/0014-collabora-android-pin-ndk-r27b.patch"
if [[ $(wc -l < "$packaging_manifest" | tr -d '[:space:]') -ne 1 ]] ||
   ! rg -q '^[0-9a-f]{64}  patches/0014-collabora-android-pin-ndk-r27b\.patch$' \
     "$packaging_manifest"; then
  echo "LibreOffice Android packaging manifest must contain only the reviewed NDK patch." >&2
  exit 1
fi
expected_packaging_numstat=$(printf '%s\n' \
  $'1\t1\tandroid/app/build.gradle' \
  $'1\t1\tandroid/lib/build.gradle')
if [[ "$(git apply --numstat "$packaging_patch")" != "$expected_packaging_numstat" ||
      $(grep -Fxc -- '-    ndkVersion "29.0.14206865"' "$packaging_patch") -ne 2 ||
      $(grep -Fxc -- "+    ndkVersion \"$ANDROID_PACKAGING_NDK_REVISION\"" "$packaging_patch") -ne 2 ]]; then
  echo "LibreOffice Android packaging patch exceeds its reviewed two-file NDK-pin scope." >&2
  exit 1
fi
actual_ios_compat_patch_sha=$(shasum -a 256 \
  "$repository_root/third_party/libreoffice/ios-compatibility-patches.sha256" |
  sed 's/[[:space:]].*$//')
if [[ "$actual_ios_compat_patch_sha" != "$IOS_COMPAT_PATCH_SHA256" ]]; then
  echo "LibreOffice iOS compatibility patch-set checksum does not match revision.env." >&2
  exit 1
fi
if ! (cd "$repository_root/third_party/libreoffice" &&
      shasum -a 256 -c ios-compatibility-patches.sha256 >/dev/null); then
  echo "LibreOffice iOS compatibility patch manifest contains a checksum mismatch." >&2
  exit 1
fi
if [[ "$ENGINE_REPOSITORY" != https://* || "$ENGINE_REPOSITORY" == *"@"* ]]; then
  echo "LibreOffice engine repository must be credential-free HTTPS." >&2
  exit 1
fi
if [[ "$ENGINE_MIRROR_REPOSITORY" != https://* ||
      "$ENGINE_MIRROR_REPOSITORY" == *"@"* ||
      "$ENGINE_MIRROR_REPOSITORY" == "$ENGINE_REPOSITORY" ]]; then
  echo "LibreOffice engine mirror must be distinct credential-free HTTPS." >&2
  exit 1
fi

for source_fetch_contract in \
  'NFV_ENGINE_FETCH_SOURCE' \
  'remote add origin "$ENGINE_REPOSITORY"' \
  'remote add mirror "$ENGINE_MIRROR_REPOSITORY"' \
  'mktemp -d "$target_parent/.${target_name}.fetch.XXXXXX"' \
  'checkout --detach FETCH_HEAD'; do
  if ! rg -Fq "$source_fetch_contract" \
    "$repository_root/scripts/libreoffice/fetch-engine.sh"; then
    echo "LibreOffice source fetch is missing: $source_fetch_contract" >&2
    exit 1
  fi
done

for curl_ios_compatibility_control in \
  'ifeq ($(ENABLE_OPENSSL),)' \
  '--without-apple-sectrust --without-ssl'; do
  if ! rg -Fq -- "$curl_ios_compatibility_control" \
    "$repository_root/third_party/libreoffice/patches/0005-curl-no-tls-backend.patch"; then
    echo "LibreOffice iOS curl compatibility patch is missing: $curl_ios_compatibility_control" >&2
    exit 1
  fi
done

for zxing_determinism_control in \
  'if test "$SYSTEM_ZXING" = TRUE; then' \
  'AC_MSG_RESULT([yes (internal)])' \
  'whether a prior interrupted build happened to unpack the tarball'; do
  if ! rg -Fq -- "$zxing_determinism_control" \
    "$repository_root/third_party/libreoffice/patches/0013-deterministic-internal-zxing-tosvg.patch"; then
    echo "LibreOffice bundled-ZXing determinism patch is missing: $zxing_determinism_control" >&2
    exit 1
  fi
done

android_page_size_patch="$repository_root/third_party/libreoffice/patches/0015-android-16kb-page-size-link-flags.patch"
expected_page_size_numstat=$(printf '%s\n' \
  $'2\t2\tengine/android/Bootstrap/Makefile.shared' \
  $'2\t1\tengine/external/nss/UnpackedTarball_nss.mk' \
  $'7\t0\tengine/external/nss/nss-android-16kb-page-size.patch.1')
if [[ "$(git apply --numstat "$android_page_size_patch")" != "$expected_page_size_numstat" ]]; then
  echo "LibreOffice Android page-size patch exceeds its reviewed three-file linker scope." >&2
  exit 1
fi
for android_page_size_patch_control in \
  '$(OBJLOCAL)/liblo-native-code.so : native-code.cxx $(ALL_STATIC_LIBS) $(SRCDIR)/android/Bootstrap/Makefile.shared' \
  '$(CXX) $(LDFLAGS) -Wl,--build-id=sha1' \
  'external/nss/nss-android-16kb-page-size.patch.1' \
  'DSO_LDOPTS += -Wl,-z,max-page-size=16384 -Wl,-z,common-page-size=16384'; do
  if ! rg -Fq -- "$android_page_size_patch_control" "$android_page_size_patch"; then
    echo "LibreOffice Android page-size patch is missing: $android_page_size_patch_control" >&2
    exit 1
  fi
done

for curl_security_control in \
  'CURL_TARBALL := curl-8.21.0.tar.xz' \
  'CURL_SHA256SUM := aa1b66a70eace83dc624508745646c08ae561de512ab403adffb93ac87fc72e6' \
  '--with-apple-sectrust' \
  '--without-nghttp2' \
  '--disable-smb'; do
  if ! rg -Fq -- "$curl_security_control" \
    "$repository_root/third_party/libreoffice/patches/0004-curl-8.21.0.patch"; then
    echo "LibreOffice curl security patch is missing: $curl_security_control" >&2
    exit 1
  fi
done

for script in "$repository_root"/scripts/libreoffice/*.sh; do
  if [[ ! -x "$script" ]]; then
    echo "LibreOffice tooling script is not executable: $script" >&2
    exit 1
  fi
done

cve_scanner_root="$repository_root/scripts/libreoffice/cve-bin-tool"
for scanner_file in \
  .dockerignore \
  LICENSE-NOTICE.md \
  README.md \
  Dockerfile \
  Dockerfile.nvd-api2 \
  Dockerfile.nvd-api2-bounded \
  Dockerfile.nvd-api2-sequential \
  Dockerfile.nvd-api2-sequential-logger \
  nvd-api2-metadata.patch \
  nvd-api2-bounded-retries.patch \
  nvd-api2-sequential-pages.patch \
  nvd-source-logger.patch \
  test-bounded-retries.py \
  test-nvd-source-formatter.py \
  test-sequential-pages.py; do
  if [[ ! -s "$cve_scanner_root/$scanner_file" ]]; then
    echo "LibreOffice CVE scanner input is missing or empty: $scanner_file" >&2
    exit 1
  fi
done
PYTHONPYCACHEPREFIX="$temporary_root/pycache" python3 -m py_compile \
  "$cve_scanner_root/test-bounded-retries.py" \
  "$cve_scanner_root/test-nvd-source-formatter.py" \
  "$cve_scanner_root/test-sequential-pages.py"
for scanner_contract in \
  'cve-bin-tool==3.4' \
  'FROM nitro-file-viewer-cve-bin-tool:3.4-nvd-api2-sequential' \
  'nvd-source-logger.patch' \
  "assert 'self.LOGGER.debug' in source" \
  "assert 'self.logger.debug' not in source"; do
  if ! rg -Fq -- "$scanner_contract" "$cve_scanner_root"; then
    echo "LibreOffice CVE scanner image chain is missing: $scanner_contract" >&2
    exit 1
  fi
done

for source_package_contract in \
  'git get-tar-commit-id' \
  'GIT_INDEX_FILE="$expected_index"' \
  'source checkout does not exactly match the approved ordered patch stack' \
  '.nitro-file-viewer-android-config.env' \
  'invalid retained Android configuration ABI' \
  'retained Android configuration guard contains unexpected data' \
  'source checkout contains changes outside the approved patch' \
  '0004-curl-8.21.0.patch' \
  '0005-curl-no-tls-backend.patch' \
  '0006-mobile-omit-vcl-demo-source-path.patch' \
  '0007-android-disable-network-features.patch' \
  '0008-android-build-without-curl.patch' \
  '0009-mobile-static-link-honor-disabled-curl.patch' \
  '0010-use-curl-feature-value.patch' \
  '0011-native-code-disable-languagetool-without-curl.patch' \
  '0012-android-reproducible-build-metadata.patch' \
  '0013-deterministic-internal-zxing-tosvg.patch' \
  '0014-collabora-android-pin-ndk-r27b.patch' \
  '0015-android-16kb-page-size-link-flags.patch' \
  '0016-document-import-budget-and-viewer-hardening.patch' \
  '0017-fontconfig-gperf-toolchain.patch' \
  '0018-ios-arial-narrow-open-sans-condensed-substitution.patch' \
  '0019-android-arial-narrow-open-sans-condensed-substitution.patch' \
  'nfv-presentation-query-source-projection.patch' \
  'security-patches.sha256' \
  'android-packaging-patches.sha256' \
  'ios-compatibility-patches.sha256' \
  'android-source-projection-patches.sha256' \
  'android-source-projection-postimages.sha256' \
  'ios-resource-patches.sha256' \
  'android-resource-patches.sha256' \
  'ios-simulator-joined-source/approved-transforms.sha256' \
  'patches/04-corrected-sd-engine-root.patch' \
  'patches/05-cjk-b-engine-root.patch' \
  'SOURCE_CORRESPONDENCE.md' \
  'ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256=$ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256' \
  'source-projection postimage is missing or unsafe' \
  'corresponding-source packet is missing a carried patch' \
  'corresponding-source packet is missing a manifest-listed patch' \
  'docs/DEPENDENCY_SECURITY.md' \
  'NitroFileViewerLibreOfficeRuntime-$runtime_version-build-support.zip' \
  'checksums.sha256'; do
  if ! rg -Fq -- "$source_package_contract" \
    "$repository_root/scripts/libreoffice/package-corresponding-source.sh"; then
    echo "Corresponding-source packager is missing: $source_package_contract" >&2
    exit 1
  fi
done
packager="$repository_root/scripts/libreoffice/package-corresponding-source.sh"
for carried_patch in "$repository_root/third_party/libreoffice/patches/"*.patch; do
  if ! rg -Fxq -- "  \"$(basename -- "$carried_patch")\" \\" "$packager"; then
    echo "Corresponding-source checksum list omits: $(basename -- "$carried_patch")" >&2
    exit 1
  fi
done
while IFS= read -r listed_member; do
  listed_base=${listed_member##*/}
  if ! rg -Fq -- "$listed_base\" \\" "$packager"; then
    echo "Corresponding-source checksum list omits SOURCE_CORRESPONDENCE member: $listed_member" >&2
    exit 1
  fi
done < <(sed -n '/^## The patch sets/,/^## Where each binary/p' \
    "$repository_root/third_party/libreoffice/SOURCE_CORRESPONDENCE.md" |
  rg -o '`[^`]+[.](sha256|patch|json)`' | tr -d '`' | LC_ALL=C sort -u)

missing_android="$temporary_root/missing-android"
mkdir -p "$missing_android"
if "$repository_root/scripts/libreoffice/verify-assembled-android-runtime.sh" \
  "$missing_android" arm64-v8a >/dev/null 2>&1; then
  echo "Android verifier accepted an empty runtime." >&2
  exit 1
fi

missing_ios="$temporary_root/missing-ios"
mkdir -p "$missing_ios"
if "$repository_root/scripts/libreoffice/verify-assembled-ios-runtime.sh" \
  "$missing_ios" >/dev/null 2>&1; then
  echo "iOS verifier accepted an empty runtime." >&2
  exit 1
fi
if "$repository_root/scripts/libreoffice/verify-ios-release-app.sh" \
  relative relative >/dev/null 2>&1; then
  echo "iOS Release app verifier accepted relative input paths." >&2
  exit 1
fi
if "$repository_root/scripts/libreoffice/verify-ios-release-app.sh" \
  /absolute/runtime /absolute/Application.app invalid >/dev/null 2>&1; then
  echo "iOS Release app verifier accepted an invalid target kind." >&2
  exit 1
fi

if "$repository_root/scripts/libreoffice/assemble-android-runtime.sh" \
  relative arm64-v8a "$temporary_root/output" >/dev/null 2>&1; then
  echo "Android assembler accepted a relative checkout path." >&2
  exit 1
fi

if "$repository_root/scripts/libreoffice/assemble-ios-runtime.sh" \
  relative "$temporary_root/output" >/dev/null 2>&1; then
  echo "iOS assembler accepted a relative checkout path." >&2
  exit 1
fi
if "$repository_root/scripts/libreoffice/package-ios-runtime-xcframework.sh" \
  relative relative 1.0.0-rc.1 >/dev/null 2>&1; then
  echo "iOS XCFramework packager accepted relative paths." >&2
  exit 1
fi
if "$repository_root/scripts/libreoffice/verify-ios-runtime-xcframework.sh" \
  relative 1.0.0-rc.1 >/dev/null 2>&1; then
  echo "iOS XCFramework verifier accepted a relative archive path." >&2
  exit 1
fi

if "$repository_root/scripts/libreoffice/apply-security-patches.sh" \
  relative >/dev/null 2>&1; then
  echo "Security patcher accepted a relative checkout path." >&2
  exit 1
fi
if "$repository_root/scripts/libreoffice/apply-android-compatibility-patches.sh" \
  relative >/dev/null 2>&1; then
  echo "Android compatibility patcher accepted a relative checkout path." >&2
  exit 1
fi
if "$repository_root/scripts/libreoffice/apply-ios-compatibility-patches.sh" \
  relative >/dev/null 2>&1; then
  echo "iOS compatibility patcher accepted a relative checkout path." >&2
  exit 1
fi
if ! rg -Fq '#include <stdint.h>' \
  "$repository_root/third_party/libreoffice/patches/0002-afdko-use-standard-uint32.patch"; then
  echo "Android compatibility patch does not remove AFDKO's private uint32_t typedef." >&2
  exit 1
fi
if ! rg -Fq '#elif LDBL_MANT_DIG == 64' \
  "$repository_root/third_party/libreoffice/patches/0003-boost-long-double-format-dispatch.patch"; then
  echo "Android compatibility patch does not dispatch Boost long double by format." >&2
  exit 1
fi
if ! rg -Fq '#if !defined(ANDROID) && !defined(IOS)' \
  "$repository_root/third_party/libreoffice/patches/0006-mobile-omit-vcl-demo-source-path.patch"; then
  echo "Android compatibility patch does not omit the VCL demo source path on mobile." >&2
  exit 1
fi
for android_offline_config in \
  '--disable-curl' \
  '--disable-libcmis' \
  '--disable-sdremote' \
  '--without-webdav'; do
  if ! rg -Fq -- "$android_offline_config" \
    "$repository_root/third_party/libreoffice/patches/0007-android-disable-network-features.patch"; then
    echo "Android compatibility patch does not disable $android_offline_config." >&2
    exit 1
  fi
done

ios_compat_checkout="$temporary_root/ios-compat-checkout"
ios_compat_makefile="$ios_compat_checkout/engine/external/curl/ExternalProject_curl.mk"
ios_compat_configure="$ios_compat_checkout/engine/configure.ac"
ios_compat_fontconfig_makefile="$ios_compat_checkout/engine/external/fontconfig/UnpackedTarball_fontconfig.mk"
mkdir -p "$(dirname -- "$ios_compat_makefile")" "$(dirname -- "$ios_compat_configure")" \
  "$(dirname -- "$ios_compat_fontconfig_makefile")"
cp "$repository_root/tests/libreoffice_patch_fixtures/engine/configure.ac" \
  "$ios_compat_configure"
# Pre-image excerpts for the Xcode 27 rebuild patches (0006, 0020-0024).
cat "$repository_root/tests/libreoffice_patch_fixtures/ios-compat-configure-xcode27.excerpt" \
  >> "$ios_compat_configure"
cp -R "$repository_root/tests/libreoffice_patch_fixtures/ios-compat/." "$ios_compat_checkout/"
printf '%s\n' \
  '# fixture' \
  '' \
  'endif' \
  '' \
  '# vim: set noet sw=4 ts=4:' > "$ios_compat_makefile"
printf '%s\n' \
  '$(eval $(call gb_UnpackedTarball_set_patchlevel,fontconfig,0))' \
  '$(eval $(call gb_UnpackedTarball_add_patches,fontconfig,\' \
  $'\texternal/fontconfig/fontconfig-2.12.1.patch.1 \\' \
  $'\texternal/fontconfig/nowarnnoconfig.patch.1 \\' \
  '))' \
  '' \
  'ifneq ($(OS),MACOSX)' > "$ios_compat_fontconfig_makefile"
git -C "$ios_compat_checkout" init -q
git -C "$ios_compat_checkout" add .
git -C "$ios_compat_checkout" \
  -c user.name='Nitro File Viewer Test' \
  -c user.email='test@example.invalid' \
  commit -q -m fixture
"$repository_root/scripts/libreoffice/apply-ios-compatibility-patches.sh" \
  "$ios_compat_checkout" >/dev/null
"$repository_root/scripts/libreoffice/apply-ios-compatibility-patches.sh" \
  "$ios_compat_checkout" >/dev/null
if ! git -C "$ios_compat_checkout" apply --reverse --check \
  "$repository_root/third_party/libreoffice/patches/0005-curl-no-tls-backend.patch"; then
  echo "iOS curl compatibility patch is not exactly reversible after application." >&2
  exit 1
fi
if ! git -C "$ios_compat_checkout" apply --reverse --check \
  "$repository_root/third_party/libreoffice/patches/0013-deterministic-internal-zxing-tosvg.patch"; then
  echo "iOS bundled-ZXing determinism patch is not exactly reversible after application." >&2
  exit 1
fi
if ! rg -Fq 'if test "$SYSTEM_ZXING" = TRUE; then' "$ios_compat_configure" ||
   ! rg -Fq 'AC_MSG_RESULT([yes (internal)])' "$ios_compat_configure"; then
  echo "Applied iOS source does not deterministically select bundled ZXing ToSVG." >&2
  exit 1
fi

compat_checkout="$temporary_root/compat-checkout"
compat_makefile="$compat_checkout/engine/external/afdko/UnpackedTarball_afdko.mk"
compat_boost_makefile="$compat_checkout/engine/external/boost/UnpackedTarball_boost.mk"
compat_fontconfig_makefile="$compat_checkout/engine/external/fontconfig/UnpackedTarball_fontconfig.mk"
compat_nss_makefile="$compat_checkout/engine/external/nss/UnpackedTarball_nss.mk"
compat_android_bootstrap_makefile="$compat_checkout/engine/android/Bootstrap/Makefile.shared"
compat_pack_images="$compat_checkout/engine/solenv/bin/pack_images.py"
compat_vcl_file="$compat_checkout/engine/vcl/source/image/ImplImageTree.cxx"
compat_android_distro="$compat_checkout/engine/distro-configs/CPAndroidCommon.conf"
compat_svl_makefile="$compat_checkout/engine/svl/Library_svl.mk"
compat_crypto_source="$compat_checkout/engine/svl/source/crypto/cryptosign.cxx"
compat_uui_makefile="$compat_checkout/engine/uui/Library_uui.mk"
compat_uui_auth_source="$compat_checkout/engine/uui/source/iahndl-authentication.cxx"
compat_static_libs="$compat_checkout/engine/bin/lo-all-static-libs"
compat_native_code="$compat_checkout/engine/solenv/bin/native-code.py"
compat_configure="$compat_checkout/engine/configure.ac"
mkdir -p \
  "$(dirname -- "$compat_makefile")" \
  "$(dirname -- "$compat_boost_makefile")" \
  "$(dirname -- "$compat_fontconfig_makefile")" \
  "$(dirname -- "$compat_nss_makefile")" \
  "$(dirname -- "$compat_android_bootstrap_makefile")" \
  "$(dirname -- "$compat_pack_images")" \
  "$(dirname -- "$compat_vcl_file")" \
  "$(dirname -- "$compat_android_distro")" \
  "$(dirname -- "$compat_svl_makefile")" \
  "$(dirname -- "$compat_crypto_source")" \
  "$(dirname -- "$compat_uui_makefile")" \
  "$(dirname -- "$compat_uui_auth_source")" \
  "$(dirname -- "$compat_static_libs")" \
  "$(dirname -- "$compat_native_code")" \
  "$(dirname -- "$compat_configure")"
cp "$repository_root/tests/libreoffice_patch_fixtures/engine/configure.ac" \
  "$compat_configure"
cp "$repository_root/tests/libreoffice_patch_fixtures/engine/external/nss/UnpackedTarball_nss.mk" \
  "$compat_nss_makefile"
cp "$repository_root/tests/libreoffice_patch_fixtures/engine/android/Bootstrap/Makefile.shared" \
  "$compat_android_bootstrap_makefile"
cp "$repository_root/tests/libreoffice_patch_fixtures/engine/solenv/bin/pack_images.py" \
  "$compat_pack_images"
printf '%s\n' \
  '$(eval $(call gb_UnpackedTarball_set_patchlevel,fontconfig,0))' \
  '$(eval $(call gb_UnpackedTarball_add_patches,fontconfig,\' \
  $'\texternal/fontconfig/fontconfig-2.12.1.patch.1 \\' \
  $'\texternal/fontconfig/nowarnnoconfig.patch.1 \\' \
  '))' \
  '' \
  'ifneq ($(OS),MACOSX)' > "$compat_fontconfig_makefile"
printf '%s\n' \
  '# fixture' \
  '$(eval $(call gb_UnpackedTarball_add_patches,afdko, \' \
  '    external/afdko/classrec-fallback-ref.patch.0 \' \
  '    external/afdko/clang.patch.0 \' \
  '    external/afdko/warnings.patch.1 \' \
  '))' \
  '' \
  '# static replacement for the cmake-generated version files' \
  '$(eval $(call gb_UnpackedTarball_add_file,afdko,fixture,fixture))' > "$compat_makefile"
printf '%s\n' \
  'boost_patches :=' \
  '' \
  'boost_patches += Wundef.patch.0' \
  '' \
  'boost_patches += boost.spirit.noreturn.patch' \
  'boost_patches += unreachable_code.patch.1' \
  '' \
  '$(eval $(call gb_UnpackedTarball_UnpackedTarball,boost))' \
  '' \
  '$(eval $(call gb_UnpackedTarball_set_tarball,boost,$(BOOST_TARBALL)))' > "$compat_boost_makefile"
printf '%s\n' \
  'void ImplImageTree::setStyle(OUString const & style)' \
  '{' \
  '    assert(!style.isEmpty());' \
  '    if (style != maCurrentStyle)' \
  '    {' \
  '        maCurrentStyle = style;' \
  '        createStyle();' \
  '    }' \
  '}' \
  '' \
  '/**' \
  " * The vcldemo app doesn't set up all the config stuff that the main app does, so we need another" \
  ' * way of finding the cursor images.' \
  ' */' \
  'static bool isVclDemo()' \
  '{' \
  '    static const bool bVclDemoOverride = std::getenv("LIBO_VCL_DEMO") != nullptr;' \
  '    return bVclDemoOverride;' \
  '}' \
  '' \
  'void ImplImageTree::createStyle()' \
  '{' \
  '    if (maIconSets.find(maCurrentStyle) != maIconSets.end())' \
  '        return;' \
  '' \
  '    OUString sThemeUrl;' \
  '' \
  '    if (isVclDemo())' \
  '    {' \
  '        if (maCurrentStyle == "default")' \
  '            sThemeUrl = u"file://"_ustr SRC_ROOT "/icon-themes/colibre-svg";' \
  '        else' \
  '            sThemeUrl = "file://" SRC_ROOT "/icon-themes/" + maCurrentStyle;' \
  '    }' \
  '    else if (maCurrentStyle != "default")' \
  '    {' \
  '        OUString paths = vcl::IconThemeScanner::GetStandardIconThemePath();' \
  '        std::deque<OUString> aPaths;' \
  '        sal_Int32 nIndex = 0;' \
  '' \
  'bool ImplImageTree::checkPathAccess()' \
  '{' \
  '    IconSet& rIconSet = getCurrentIconSet();' \
  '    uno::Reference<container::XNameAccess> & rNameAccess = rIconSet.maNameAccess;' \
  '    if (rNameAccess.is())' \
  '        return true;' \
  '' \
  '    try' \
  '    {' \
  '        if (isVclDemo())' \
  '            rNameAccess = new FolderFileAccess(comphelper::getProcessComponentContext(), rIconSet.maURL);' \
  '        else' \
  '            rNameAccess = packages::zip::ZipFileAccess::createWithURL(comphelper::getProcessComponentContext(), rIconSet.maURL);' \
  '    }' \
  '    catch (const uno::RuntimeException &)' \
  '    {' > "$compat_vcl_file"
printf '%s\n' \
  '--build=x86_64-unknown-linux-gnu' \
  '--enable-android-kit' \
  '--with-android-api-level=21' \
  '--with-android-package-name=com.collabora.libreoffice' \
  '--with-vendor=Collabora Productivity Limited' \
  '--without-export-validation' \
  '--without-helppack-integration' \
  '--without-junit' \
  '--disable-largefile' \
  '--with-theme=colibre' \
  '--with-myspell-dicts' \
  '--with-docrepair-fonts' \
  '--enable-pdfimport' \
  '--disable-librelogo' \
  'INCLUDE:Langs' > "$compat_android_distro"
printf '%s\n' \
  '$(eval $(call gb_Library_Library,svl))' \
  '' \
  '$(eval $(call gb_Library_use_externals,svl,\' \
  '    boost_headers \' \
  '    $(if $(filter LINUX MACOSX ANDROID iOS %BSD SOLARIS HAIKU,$(OS)), \' \
  '        curl) \' \
  '    fast_float \' \
  '    icu_headers \' \
  '    icui18n \' > "$compat_svl_makefile"
printf '%s\n' \
  '#include <svl/cryptosign.hxx>' \
  '#include <svl/sigstruct.hxx>' \
  '#include <config_crypto.h>' \
  '#include <o3tl/numeric.hxx>' \
  '' \
  '#if USE_CRYPTO_NSS' \
  '#include <systools/curlinit.hxx>' \
  '#endif' \
  '' \
  '#include <cms.h>' \
  '#include <cmst.h>' \
  '' \
  '// We use curl for RFC3161 time stamp requests' \
  '#include <curl/curl.h>' \
  '' \
  '#include <com/sun/star/xml/crypto/DigestID.hpp>' \
  '#include <com/sun/star/xml/crypto/NSSInitializer.hpp>' \
  '' \
  'bool Signing::Sign(OStringBuffer& rCMSHexBuffer)' \
  '{' \
  '        return false;' \
  '    }' \
  '' \
  '    if( !m_aSignTSA.isEmpty() )' \
  '    {' \
  '        TimeStampReq src;' \
  '' \
  '        cms_output = *ts_cms_output;' \
  '    }' \
  '' \
  '    if (cms_output.len*2 > MAX_SIGNATURE_CONTENT_LENGTH)' \
  '    {' > "$compat_crypto_source"
printf '%s\n' \
  '$(eval $(call gb_Library_set_componentfile,uui,uui/util/uui,services))' \
  '' \
  '$(eval $(call gb_Library_use_external,uui,boost_headers))' \
  '$(eval $(call gb_Library_use_external,uui,curl))' \
  '' \
  '$(eval $(call gb_Library_use_custom_headers,uui,\' \
  '    officecfg/registry \' \
  '' \
  $'\tuui/source/iahndl-filter \\' \
  $'\tuui/source/iahndl-ioexceptions \\' \
  $'\tuui/source/iahndl-locking \\' \
  $'\tuui/source/iahndl-oauth2 \\' \
  $'\tuui/source/iahndl-ssl \\' \
  $'\tuui/source/interactionhandler \\' \
  $'\tuui/source/lockfailed \\' > "$compat_uui_makefile"
printf '%s\n' \
  '' \
  '#include <sal/config.h>' \
  '' \
  '#include <config_oauth2.h>' \
  '' \
  '#include <com/sun/star/task/DocumentPasswordRequest.hpp>' \
  '' \
  '#include "passworddlg.hxx"' \
  '' \
  '#include "iahndl.hxx"' \
  '#include "iahndl-oauth2.hxx"' \
  '' \
  '#include <memory>' \
  '' \
  'void' \
  'UUIInteractionHelper::handleAuthFallbackRequest( const OUString & instructions,' \
  '        cpo::uno::Sequence< uno::Reference< task::XInteractionContinuation > > const & rContinuations )' \
  '{' \
  '    OUString code;' \
  '    if (url.indexOf(OAUTH2_REDIRECT_URI_PREFIX) >= 0)' \
  '    {' \
  '        OAuth2Request request(url);' \
  '        request.run();' \
  '        code = request.getRetCode();' \
  '    }' \
  '    else' \
  '    {' \
  '        uno::Reference<awt::XWindow> xParent = getParentXWindow();' \
  '        AuthFallbackDlg dlg(Application::GetFrameWeld(xParent), instructions, url);' > "$compat_uui_auth_source"
printf '%s\n' \
  'done' \
  '' \
  'case $OS in' \
  'ANDROID)' \
  '    oslibs="$WORKDIR/UnpackedTarball/curl/lib/.libs/*.a"' \
  '    oslibs="$oslibs $WORKDIR/UnpackedTarball/fontconfig/src/.libs/libfontconfig.a"' \
  '    oslibs="$oslibs $WORKDIR/UnpackedTarball/freetype/objs/.libs/libfreetype.a"' \
  '    oslibs="$oslibs $WORKDIR/UnpackedTarball/pixman/builddir/pixman/libpixman-1.a"' > "$compat_static_libs"
printf '%s\n' \
  'core_constructor_list = [' \
  '# linguistic/source/spellcheck/MacOSXSpellMacOSXSpell.component' \
  '    ("lingucomponent_MacSpellChecker_get_implementation", "#ifdef IOS"),' \
  '# lingucomponent/source/spellcheck/languagetool/LanguageTool.component' \
  '    ("lingucomponent_LanguageToolGrammarChecker_get_implementation", "#if !ENABLE_FUZZERS"),' \
  '    ("lingucomponent_NumberText_get_implementation", "#if !ENABLE_FUZZERS"),' \
  '# lingucomponent/source/thesaurus/libnth/lnth.component' \
  '    "lingucomponent_Thesaurus_get_implementation",' > "$compat_native_code"
chmod 755 "$compat_static_libs" "$compat_native_code"
git -C "$compat_checkout" init -q
git -C "$compat_checkout" add .
git -C "$compat_checkout" \
  -c user.name='Nitro File Viewer Test' \
  -c user.email='test@example.invalid' \
  commit -q -m fixture
"$repository_root/scripts/libreoffice/apply-android-compatibility-patches.sh" \
  "$compat_checkout" >/dev/null
"$repository_root/scripts/libreoffice/apply-android-compatibility-patches.sh" \
  "$compat_checkout" >/dev/null
"$repository_root/scripts/libreoffice/apply-android-compatibility-patches.sh" \
  --verify-only "$compat_checkout" >/dev/null
if ! git -C "$compat_checkout" apply --reverse --check \
  "$repository_root/third_party/libreoffice/patches/0002-afdko-use-standard-uint32.patch"; then
  echo "Android compatibility patch is not exactly reversible after application." >&2
  exit 1
fi
if ! git -C "$compat_checkout" apply --reverse --check \
  "$repository_root/third_party/libreoffice/patches/0007-android-disable-network-features.patch"; then
  echo "Android offline compatibility patch is not exactly reversible after application." >&2
  exit 1
fi
if [[ $(rg -c 'if \(isVclDemo\(\)\)' "$compat_vcl_file") -ne 2 ||
      $(rg -c '#if !defined\(ANDROID\) && !defined\(IOS\)' "$compat_vcl_file") -ne 3 ]]; then
  echo "Every mobile-excluded VCL demo call site must remain guarded." >&2
  exit 1
fi
for android_offline_config in \
  '--disable-curl' \
  '--disable-libcmis' \
  '--disable-sdremote' \
  '--without-webdav'; do
  if ! rg -Fxq -- "$android_offline_config" "$compat_android_distro"; then
    echo "Applied Android configuration does not disable $android_offline_config." >&2
    exit 1
  fi
done
if ! git -C "$compat_checkout" apply --reverse --check \
  "$repository_root/third_party/libreoffice/patches/0003-boost-long-double-format-dispatch.patch"; then
  echo "Boost compatibility patch is not exactly reversible after application." >&2
  exit 1
fi
if ! git -C "$compat_checkout" apply --reverse --check \
  "$repository_root/third_party/libreoffice/patches/0006-mobile-omit-vcl-demo-source-path.patch"; then
  echo "Mobile source-path compatibility patch is not exactly reversible after application." >&2
  exit 1
fi
if ! git -C "$compat_checkout" apply --reverse --check \
  "$repository_root/third_party/libreoffice/patches/0009-mobile-static-link-honor-disabled-curl.patch"; then
  echo "Android no-curl static-link patch is not exactly reversible after application." >&2
  exit 1
fi
if ! git -C "$compat_checkout" apply --reverse --check \
  "$repository_root/third_party/libreoffice/patches/0010-use-curl-feature-value.patch"; then
  echo "Android curl feature-value patch is not exactly reversible after application." >&2
  exit 1
fi
if ! git -C "$compat_checkout" apply --reverse --check \
  "$repository_root/third_party/libreoffice/patches/0011-native-code-disable-languagetool-without-curl.patch"; then
  echo "Android LanguageTool native-code patch is not exactly reversible after application." >&2
  exit 1
fi
git -C "$compat_checkout" apply --reverse \
  "$repository_root/third_party/libreoffice/patches/0015-android-16kb-page-size-link-flags.patch"
if ! git -C "$compat_checkout" apply --reverse --check \
  "$repository_root/third_party/libreoffice/patches/0012-android-reproducible-build-metadata.patch"; then
  echo "Android reproducible-metadata patch is not exactly reversible after application." >&2
  exit 1
fi
git -C "$compat_checkout" apply \
  "$repository_root/third_party/libreoffice/patches/0015-android-16kb-page-size-link-flags.patch"
if ! git -C "$compat_checkout" apply --reverse --check \
  "$repository_root/third_party/libreoffice/patches/0013-deterministic-internal-zxing-tosvg.patch"; then
  echo "Android bundled-ZXing determinism patch is not exactly reversible after application." >&2
  exit 1
fi
if ! git -C "$compat_checkout" apply --reverse --check \
  "$repository_root/third_party/libreoffice/patches/0015-android-16kb-page-size-link-flags.patch"; then
  echo "Android page-size linker patch is not exactly reversible after application." >&2
  exit 1
fi
if ! rg -Fq \
  '$(OBJLOCAL)/liblo-native-code.so : native-code.cxx $(ALL_STATIC_LIBS) $(SRCDIR)/android/Bootstrap/Makefile.shared' \
  "$compat_android_bootstrap_makefile" ||
   ! rg -Fq '$(CXX) $(LDFLAGS) -Wl,--build-id=sha1' \
     "$compat_android_bootstrap_makefile"; then
  echo "Applied Android source does not route final native linking through the attested flags." >&2
  exit 1
fi

nss_repro_checkout="$temporary_root/nss-repro-checkout"
mkdir -p "$nss_repro_checkout"
cp -R "$repository_root/tests/libreoffice_patch_fixtures/nss/." \
  "$nss_repro_checkout/"
(
  cd "$nss_repro_checkout"
  git apply -p1 --whitespace=nowarn \
    "$compat_checkout/engine/external/nss/nspr-source-date-epoch.patch.1"
  git apply -p1 --whitespace=nowarn \
    "$compat_checkout/engine/external/nss/nss-android-16kb-page-size.patch.1"
)
if ! rg -Fxq \
  'DSO_LDOPTS += -Wl,-z,max-page-size=16384 -Wl,-z,common-page-size=16384' \
  "$nss_repro_checkout/nss/coreconf/Android.mk"; then
  echo "Patched NSS Android linker does not enforce 16 KiB page-size flags." >&2
  exit 1
fi
for nss_makefile in \
  "$nss_repro_checkout/nspr/pr/src/Makefile.in" \
  "$nss_repro_checkout/nspr/lib/ds/Makefile.in" \
  "$nss_repro_checkout/nspr/lib/libc/src/Makefile.in"; do
  if ! rg -Fq 'SH_DATE = $(shell date -u -d "@$(SOURCE_DATE_EPOCH)" "+%Y-%m-%d %T")' \
      "$nss_makefile" ||
     ! rg -Fq 'SH_NOW = $(SOURCE_DATE_EPOCH)000000' "$nss_makefile"; then
    echo "Patched NSPR makefile does not honor SOURCE_DATE_EPOCH: $nss_makefile" >&2
    exit 1
  fi
done

image_repro_root="$temporary_root/image-repro"
mkdir -p \
  "$image_repro_root/global/res" \
  "$image_repro_root/module" \
  "$image_repro_root/custom"
printf '%s\n' '<svg xmlns="http://www.w3.org/2000/svg"/>' > \
  "$image_repro_root/global/res/icon.svg"
printf '%s\n' '%GLOBALRES%/icon.svg' > "$image_repro_root/images.ilst"
printf '%s\n' "$image_repro_root/images.ilst" > "$image_repro_root/imagelists"
: > "$image_repro_root/links.txt"
: > "$image_repro_root/sort.txt"
for output_name in one two; do
  if [[ "$output_name" == one ]]; then
    image_touch_time=202601010101
  else
    image_touch_time=202602010101
  fi
  touch -t "$image_touch_time" \
    "$image_repro_root/global/res/icon.svg"
  SOURCE_DATE_EPOCH="$ENGINE_SOURCE_DATE_EPOCH" TZ=UTC \
    python3 "$compat_pack_images" \
      -o "$image_repro_root/$output_name.zip" \
      -l "$image_repro_root/imagelists" \
      -L "$image_repro_root/links.txt" \
      -s "$image_repro_root/sort.txt" \
      -c "$image_repro_root/custom" \
      -g "$image_repro_root/global" \
      -m "$image_repro_root/module"
done
if ! cmp -s "$image_repro_root/one.zip" "$image_repro_root/two.zip"; then
  echo "Patched image archives vary with source-file mtimes." >&2
  exit 1
fi
if SOURCE_DATE_EPOCH=invalid TZ=UTC \
    python3 "$compat_pack_images" \
      -o "$image_repro_root/invalid.zip" \
      -l "$image_repro_root/imagelists" \
      -L "$image_repro_root/links.txt" \
      -s "$image_repro_root/sort.txt" \
      -c "$image_repro_root/custom" \
      -g "$image_repro_root/global" \
      -m "$image_repro_root/module" >/dev/null 2>&1; then
  echo "Image packer accepted an invalid SOURCE_DATE_EPOCH." >&2
  exit 1
fi
if rg -Fxq '$(eval $(call gb_Library_use_external,uui,curl))' "$compat_uui_makefile" ||
   ! rg -Fq '$(if $(ENABLE_CURL),curl)' "$compat_svl_makefile" ||
   ! rg -Fq '$(if $(ENABLE_CURL),$(eval $(call gb_Library_use_external,uui,curl)))' "$compat_uui_makefile" ||
   ! rg -Fq '#if USE_CRYPTO_NSS && HAVE_FEATURE_CURL' "$compat_crypto_source" ||
   ! rg -Fq '#if HAVE_FEATURE_CURL' "$compat_uui_auth_source" ||
   ! rg -Fq '#if HAVE_FEATURE_CURL && !ENABLE_FUZZERS' \
     "$compat_checkout/engine/solenv/bin/native-code.py" ||
   ! rg -Fq 'if [ "$ENABLE_CURL" = "TRUE" ]; then' \
     "$compat_checkout/engine/bin/lo-all-static-libs"; then
  echo "Applied Android source does not conditionally remove curl-only paths." >&2
  exit 1
fi
if ! rg -Fq 'if test "$SYSTEM_ZXING" = TRUE; then' "$compat_configure" ||
   ! rg -Fq 'AC_MSG_RESULT([yes (internal)])' "$compat_configure"; then
  echo "Applied Android source does not deterministically select bundled ZXing ToSVG." >&2
  exit 1
fi
printf '%s\n' '// compatibility-stack tamper' >> "$compat_uui_auth_source"
if "$repository_root/scripts/libreoffice/apply-android-compatibility-patches.sh" \
  --verify-only "$compat_checkout" >/dev/null 2>&1; then
  echo "Android compatibility source verifier accepted a modified patched file." >&2
  exit 1
fi

for android_reproducible_path_control in \
  '-ffile-prefix-map=' \
  '-fmacro-prefix-map=' \
  '-fdebug-prefix-map=' \
  'ENGINE_SOURCE_DATE_EPOCH' \
  'export SOURCE_DATE_EPOCH="$ENGINE_SOURCE_DATE_EPOCH"' \
  'export TZ=UTC' \
  'export LC_ALL=C' \
  'LibreOffice configuration did not retain the reproducible source-path mappings' \
  '#define HAVE_ZXING_TOSVG 1' \
  'LibreOffice configuration did not deterministically enable bundled ZXing ToSVG'; do
  if ! rg -Fq -- "$android_reproducible_path_control" \
    "$repository_root/scripts/libreoffice/build-android-engine.sh"; then
    echo "Android build is missing reproducible path control: $android_reproducible_path_control" >&2
    exit 1
  fi
done
for android_disabled_config_variable in \
  ENABLE_CURL \
  ENABLE_LIBCMIS \
  ENABLE_SDREMOTE \
  WITH_WEBDAV; do
  if ! rg -Fq -- "$android_disabled_config_variable" \
    "$repository_root/scripts/libreoffice/build-android-engine.sh"; then
    echo "Android build does not verify $android_disabled_config_variable is disabled." >&2
    exit 1
  fi
done
if ! rg -Fq 'export $disabled_network_feature=' \
  "$repository_root/scripts/libreoffice/build-android-engine.sh"; then
  echo "Android build does not fail closed on retained network features." >&2
  exit 1
fi
for android_assembled_path_control in \
  'interface-local-resource-path' \
  '/work/build/' \
  'assembled Android runtime exposes a private build path'; do
  if ! rg -Fq -- "$android_assembled_path_control" \
    "$repository_root/scripts/libreoffice/assemble-android-runtime.sh" \
    "$repository_root/scripts/libreoffice/verify-assembled-android-runtime.sh"; then
    echo "Android runtime is missing private-path control: $android_assembled_path_control" >&2
    exit 1
  fi
done

for required_control in \
  'MacroExecMode::NEVER_EXECUTE' \
  'UpdateDocMode::NO_UPDATE' \
  'DisableMacrosExecution::set' \
  'makePropertyValue(u"ReadOnly"_ustr, true)' \
  'HostFilter::setAllowedHostsRegex("a^")'; do
  if ! rg -Fq "$required_control" \
    "$repository_root/third_party/libreoffice/patches/0001-force-inert-viewer-loads.patch"; then
    echo "LibreOffice security patch is missing: $required_control" >&2
    exit 1
  fi
done

for current_android_contract in \
  'include/COKit/COKit.hxx' \
  'include/COKit/COKitImportBudget.h' \
  ':lib:createRCfiles' \
  'android/lib/src/main/assets'; do
  if ! rg -Fq "$current_android_contract" \
    "$repository_root/scripts/libreoffice" \
    "$repository_root/android/build.gradle"; then
    echo "Android engine tooling is missing current COKit contract: $current_android_contract" >&2
    exit 1
  fi
done

if ! rg -Fq -- '--disable-scripting' \
  "$repository_root/scripts/libreoffice/build-ios-engine.sh"; then
  echo "The guarded iOS engine build must compile without scripting support." >&2
  exit 1
fi

encrypted_fixture_compile_gate="$repository_root/scripts/fixtures/compile_encrypted_office_fixture_generator.sh"
filter_host_builder="$repository_root/scripts/libreoffice/build-filter-host-runtime.sh"
for encrypted_fixture_compile_contract in \
  'clang++' \
  '-std=c++20' \
  '-O2' \
  '-Wall' \
  '-Wextra' \
  '-Werror' \
  '-DMACOSX' \
  '-DUNX' \
  '-fsyntax-only' \
  'config_include="$engine_source/config_build"' \
  'source_include="$engine_source/include"' \
  'udk_include="$engine_source/workdir/UnoApiHeadersTarget/udkapi/comprehensive"' \
  'office_include="$engine_source/workdir/UnoApiHeadersTarget/offapi/comprehensive"' \
  '-I"$config_include"' \
  '-I"$source_include"' \
  '-I"$udk_include"' \
  '-I"$office_include"' \
  'encrypt_office_fixtures.cxx'; do
  if ! rg -Fq -- "$encrypted_fixture_compile_contract" \
    "$encrypted_fixture_compile_gate"; then
    echo "Encrypted fixture compiler gate is missing: $encrypted_fixture_compile_contract" >&2
    exit 1
  fi
done
if rg -q -- '\.dylib|install_name_tool|^[[:space:]]*-o([[:space:]]|$)' \
  "$encrypted_fixture_compile_gate"; then
  echo "Encrypted fixture compiler gate must remain compile-only." >&2
  exit 1
fi
if ! rg -Fq \
  'bash "$repository_root/scripts/fixtures/compile_encrypted_office_fixture_generator.sh"' \
  "$filter_host_builder"; then
  echo "Pinned host runtime build does not invoke the encrypted fixture compiler gate." >&2
  exit 1
fi
host_make_line=$(rg -n -F 'make -j "$build_jobs"' "$filter_host_builder" | cut -d: -f1)
fixture_gate_line=$(rg -n -F \
  'bash "$repository_root/scripts/fixtures/compile_encrypted_office_fixture_generator.sh"' \
  "$filter_host_builder" | cut -d: -f1)
if [[ ! "$host_make_line" =~ ^[0-9]+$ || ! "$fixture_gate_line" =~ ^[0-9]+$ ||
      "$fixture_gate_line" -le "$host_make_line" ]]; then
  echo "Encrypted fixture compiler gate must run after the pinned host runtime make." >&2
  exit 1
fi

android_packaging_patcher="$repository_root/scripts/libreoffice/apply-android-packaging-patches.sh"
for android_packaging_contract in \
  'android-packaging-patches.sha256' \
  'ANDROID_PACKAGING_PATCH_SET_SHA256' \
  'ANDROID_PACKAGING_NDK_REVISION' \
  'git -C "$checkout_dir" apply --numstat' \
  'Android packaging patch exceeds the reviewed two-file NDK-pin scope' \
  'security-patches.sha256' \
  'android-compatibility-patches.sha256' \
  'native_patches+=' \
  'expected_native_tree=' \
  'expected_combined_tree=' \
  'GIT_INDEX_FILE="$expected_index"' \
  'git -C "$checkout_dir" add -A -- .' \
  'update-index --force-remove -- .nitro-file-viewer-android-config.env' \
  'retained Android configuration guard contains unexpected data' \
  'source checkout is not an exact approved state for this Android phase'; do
  if ! rg -Fq -- "$android_packaging_contract" "$android_packaging_patcher"; then
    echo "Android packaging patcher is missing: $android_packaging_contract" >&2
    exit 1
  fi
done

macos_android_runner="$repository_root/scripts/libreoffice/build-android-engine-on-macos.sh"
macos_colima_runner="$repository_root/scripts/libreoffice/build-android-engine-with-colima-on-macos.sh"
macos_android_container="$repository_root/scripts/libreoffice/docker/build-android-runtime.sh"
macos_android_dockerfile="$repository_root/scripts/libreoffice/docker/android-engine.Dockerfile"
for macos_build_contract in \
  '--platform linux/amd64' \
  'NFV_REQUIRE_EXTERNAL_SSD' \
  '--cap-drop ALL' \
  '--security-opt no-new-privileges' \
  'dst=/host-source,readonly' \
  'dst=/project,readonly' \
  'android_sdk_license' \
  'ANDROID_NDK_ARCHIVE_NAME=$ANDROID_NDK_ARCHIVE_NAME' \
  'ANDROID_NDK_UNPACKED_DIRECTORY=$ndk_unpacked_directory' \
  'ANDROID_NDK_SHA256=$ANDROID_NDK_ARCHIVE_SHA256' \
  'ANDROID_NDK_REVISION=$ANDROID_NDK_REVISION' \
  'ANDROID_PACKAGING_PATCH_SET_SHA256' \
  'ANDROID_PACKAGING_NDK_REVISION' \
  'nitro-file-viewer-lo-${ENGINE_REVISION:0:12}-${SECURITY_PATCH_SHA256:0:12}-${ANDROID_COMPAT_PATCH_SHA256:0:12}-${ANDROID_NDK_ARCHIVE_SHA256:0:12}' \
  'nitro-file-viewer-lo-cache-${ENGINE_REVISION:0:12}-${SECURITY_PATCH_SHA256:0:12}-${ANDROID_COMPAT_PATCH_SHA256:0:12}-${ANDROID_NDK_ARCHIVE_SHA256:0:12}' \
  'gradle_cache_root="/cache/gradle-home/$ANDROID_PACKAGING_PATCH_SET_SHA256-$ANDROID_PACKAGING_NDK_REVISION$gradle_instance_suffix"' \
  'dst=/cache' \
  'GRADLE_USER_HOME=$gradle_cache_root' \
  'CCACHE_DIR=/cache/ccache' \
  'NFV_BUILD_INSTANCE' \
  'org.react-native-nitro-file-viewer.build-instance' \
  'NFV_DISABLE_CCACHE' \
  'CCACHE_DISABLE=1' \
  'security-patch-sha256' \
  'android-compat-patch-sha256' \
  'android-ndk-archive-sha256'; do
  if ! rg -Fq -- "$macos_build_contract" "$macos_android_runner"; then
    echo "macOS Android engine runner is missing: $macos_build_contract" >&2
    exit 1
  fi
done
for colima_build_contract in \
  'COLIMA_HOME' \
  'COLIMA_CACHE_HOME' \
  'DOCKER_CONFIG' \
  '--vm-type vz' \
  '--vz-rosetta' \
  '--mount-type virtiofs' \
  'NFV_DOCKER_STORAGE_ROOT' \
  'exec "$script_dir/build-android-engine-on-macos.sh"'; do
  if ! rg -Fq -- "$colima_build_contract" "$macos_colima_runner"; then
    echo "macOS Colima Android engine runner is missing: $colima_build_contract" >&2
    exit 1
  fi
done
for container_build_contract in \
  'git clone --no-local --no-checkout' \
  'checkout --detach "$ENGINE_REVISION"' \
  'build-android-engine.sh' \
  'assemble-android-runtime.sh'; do
  if ! rg -Fq -- "$container_build_contract" "$macos_android_container"; then
    echo "Android engine container runner is missing: $container_build_contract" >&2
    exit 1
  fi
done
for pinned_toolchain_contract in \
  'node:22.22.1-bookworm@sha256:7e666ec0738ec90cb03de9fa817b8d35c63f84544f35def65dafff79d6a0977e' \
  'commandlinetools-linux-15859902_latest.zip' \
  '4e4c464f145a7512b57d088ac6c278c03c9eea610886b35a5e0804e74eedf583' \
  'android-ndk-r27b-linux.zip' \
  '6fc476b2e57d7c01ac0c95817746b927035b9749' \
  '33e16af1a6bbabe12cad54b2117085c07eab7e4fa67cdd831805f0e94fd826c1' \
  '663976775' \
  '.nitro-file-viewer-archive.env' \
  'platforms;android-36' \
  'build-tools;36.0.0'; do
  if ! rg -Fq -- "$pinned_toolchain_contract" "$macos_android_dockerfile"; then
    echo "Android engine Dockerfile is missing: $pinned_toolchain_contract" >&2
    exit 1
  fi
done
if rg -q -- '--privileged|docker\.sock|--device' \
  "$macos_android_runner" "$macos_android_container"; then
  echo "macOS Android engine build must not mount devices, the Docker socket, or privileged mode." >&2
  exit 1
fi
if ! rg -Fq 'make -j "$build_jobs" NPROC="$build_jobs"' \
  "$repository_root/scripts/libreoffice/build-android-engine.sh"; then
  echo "Android engine build must cap Collabora's configured mobile-assets build." >&2
  exit 1
fi
native_volume_assignment=$(rg -F \
  'volume_name="nitro-file-viewer-lo-${ENGINE_REVISION:0:12}' \
  "$macos_android_runner")
native_cache_assignment=$(rg -F \
  'cache_volume_name="nitro-file-viewer-lo-cache-${ENGINE_REVISION:0:12}' \
  "$macos_android_runner")
gradle_cache_assignment=$(rg -F \
  'gradle_cache_root="/cache/gradle-home/$ANDROID_PACKAGING_PATCH_SET_SHA256' \
  "$macos_android_runner")
if [[ "$native_volume_assignment" == *ANDROID_PACKAGING* ||
      "$native_cache_assignment" == *ANDROID_PACKAGING* ]]; then
  echo "Android packaging identity must not invalidate retained native work or ccache." >&2
  exit 1
fi
for build_instance_isolation_contract in \
  'volume_instance_suffix="-$build_instance"' \
  'gradle_instance_suffix="-$build_instance"' \
  'cache_build_instance=$(docker volume inspect' \
  'cache_create_args+=(' \
  '"$cache_build_instance" != "$build_instance"'; do
  if ! rg -Fq -- "$build_instance_isolation_contract" "$macos_android_runner"; then
    echo "macOS Android build-instance isolation is missing: $build_instance_isolation_contract" >&2
    exit 1
  fi
done
if [[ "$native_volume_assignment" != *'$volume_instance_suffix"' ||
      "$native_cache_assignment" != *'$volume_instance_suffix"' ||
      "$gradle_cache_assignment" != *'$gradle_instance_suffix"' ]]; then
  echo "Build instances must isolate native work, ccache volumes, and Gradle state." >&2
  exit 1
fi
build_instance_label_uses=$(rg -F -c \
  'org.react-native-nitro-file-viewer.build-instance' \
  "$macos_android_runner")
if [[ ! "$build_instance_label_uses" =~ ^[0-9]+$ ||
      "$build_instance_label_uses" -lt 4 ]]; then
  echo "Both managed work and ccache volumes must attest their build instance." >&2
  exit 1
fi

volume_abi=arm64_v8a
default_namespace=$(
  volume_instance_suffix=''
  gradle_instance_suffix=''
  eval "$native_volume_assignment"
  eval "$native_cache_assignment"
  eval "$gradle_cache_assignment"
  printf '%s\n%s\n%s' "$volume_name" "$cache_volume_name" "$gradle_cache_root"
)
expected_default_namespace=$(printf '%s\n%s\n%s' \
  "nitro-file-viewer-lo-${ENGINE_REVISION:0:12}-${SECURITY_PATCH_SHA256:0:12}-${ANDROID_COMPAT_PATCH_SHA256:0:12}-${ANDROID_NDK_ARCHIVE_SHA256:0:12}-arm64_v8a" \
  "nitro-file-viewer-lo-cache-${ENGINE_REVISION:0:12}-${SECURITY_PATCH_SHA256:0:12}-${ANDROID_COMPAT_PATCH_SHA256:0:12}-${ANDROID_NDK_ARCHIVE_SHA256:0:12}" \
  "/cache/gradle-home/$ANDROID_PACKAGING_PATCH_SET_SHA256-$ANDROID_PACKAGING_NDK_REVISION")
if [[ "$default_namespace" != "$expected_default_namespace" ]]; then
  echo "An empty build instance must preserve the default build namespaces." >&2
  exit 1
fi

first_instance_namespace=$(
  volume_instance_suffix='-fresh-one'
  gradle_instance_suffix='-fresh-one'
  eval "$native_volume_assignment"
  eval "$native_cache_assignment"
  eval "$gradle_cache_assignment"
  printf '%s\n%s\n%s' "$volume_name" "$cache_volume_name" "$gradle_cache_root"
)
second_instance_namespace=$(
  volume_instance_suffix='-fresh-two'
  gradle_instance_suffix='-fresh-two'
  eval "$native_volume_assignment"
  eval "$native_cache_assignment"
  eval "$gradle_cache_assignment"
  printf '%s\n%s\n%s' "$volume_name" "$cache_volume_name" "$gradle_cache_root"
)
expected_first_instance_namespace=$(printf '%s\n%s\n%s' \
  "nitro-file-viewer-lo-${ENGINE_REVISION:0:12}-${SECURITY_PATCH_SHA256:0:12}-${ANDROID_COMPAT_PATCH_SHA256:0:12}-${ANDROID_NDK_ARCHIVE_SHA256:0:12}-arm64_v8a-fresh-one" \
  "nitro-file-viewer-lo-cache-${ENGINE_REVISION:0:12}-${SECURITY_PATCH_SHA256:0:12}-${ANDROID_COMPAT_PATCH_SHA256:0:12}-${ANDROID_NDK_ARCHIVE_SHA256:0:12}-fresh-one" \
  "/cache/gradle-home/$ANDROID_PACKAGING_PATCH_SET_SHA256-$ANDROID_PACKAGING_NDK_REVISION-fresh-one")
expected_second_instance_namespace=$(printf '%s\n%s\n%s' \
  "nitro-file-viewer-lo-${ENGINE_REVISION:0:12}-${SECURITY_PATCH_SHA256:0:12}-${ANDROID_COMPAT_PATCH_SHA256:0:12}-${ANDROID_NDK_ARCHIVE_SHA256:0:12}-arm64_v8a-fresh-two" \
  "nitro-file-viewer-lo-cache-${ENGINE_REVISION:0:12}-${SECURITY_PATCH_SHA256:0:12}-${ANDROID_COMPAT_PATCH_SHA256:0:12}-${ANDROID_NDK_ARCHIVE_SHA256:0:12}-fresh-two" \
  "/cache/gradle-home/$ANDROID_PACKAGING_PATCH_SET_SHA256-$ANDROID_PACKAGING_NDK_REVISION-fresh-two")
if [[ "$first_instance_namespace" != "$expected_first_instance_namespace" ||
      "$second_instance_namespace" != "$expected_second_instance_namespace" ||
      "$first_instance_namespace" == "$default_namespace" ||
      "$second_instance_namespace" == "$default_namespace" ||
      "$first_instance_namespace" == "$second_instance_namespace" ]]; then
  echo "Distinct build instances must resolve to distinct build namespaces." >&2
  exit 1
fi
for bounded_parallelism_contract in \
  '--with-parallelism=$build_jobs' \
  '--with-load-limit=$build_jobs' \
  '-Wl,-z,max-page-size=16384' \
  '-Wl,-z,common-page-size=16384' \
  'exact Android NDK $ANDROID_NDK_REVISION is required' \
  '.nitro-file-viewer-archive.env'; do
  if ! rg -Fq -- "$bounded_parallelism_contract" \
    "$repository_root/scripts/libreoffice/build-android-engine.sh"; then
    echo "Android engine build is missing nested make bound: $bounded_parallelism_contract" >&2
    exit 1
  fi
done

android_engine_builder="$repository_root/scripts/libreoffice/build-android-engine.sh"
native_make_line=$(rg -n '^[[:space:]]+make -j "\$build_jobs"$' \
  "$android_engine_builder" | cut -d: -f1)
pre_native_verify_line=$(rg -n -F \
  '"$script_dir/apply-android-packaging-patches.sh" --verify-native "$checkout_dir"' \
  "$android_engine_builder" | cut -d: -f1)
packaging_apply_line=$(rg -n -F \
  '"$script_dir/apply-android-packaging-patches.sh" "$checkout_dir"' \
  "$android_engine_builder" | cut -d: -f1)
android_configure_line=$(rg -n -F '    ./configure \' \
  "$android_engine_builder" | cut -d: -f1)
asset_make_line=$(rg -n -F 'make -j "$build_jobs" NPROC="$build_jobs"' \
  "$android_engine_builder" | cut -d: -f1)
packaging_verify_line=$(rg -n -F \
  '"$script_dir/apply-android-packaging-patches.sh" --verify-only "$checkout_dir"' \
  "$android_engine_builder" | cut -d: -f1)
gradle_line=$(rg -n -F '  ./gradlew \' "$android_engine_builder" | cut -d: -f1)
security_metadata_line=$(rg -n -F \
  '"$script_dir/write-security-build-metadata.sh" "$checkout_dir" "android-$android_abi"' \
  "$android_engine_builder" | cut -d: -f1)
for phase_line in \
  "$pre_native_verify_line" \
  "$native_make_line" \
  "$packaging_apply_line" \
  "$android_configure_line" \
  "$asset_make_line" \
  "$packaging_verify_line" \
  "$gradle_line" \
  "$security_metadata_line"; do
  if [[ ! "$phase_line" =~ ^[0-9]+$ ]]; then
    echo "Android packaging build boundary contains an ambiguous phase marker." >&2
    exit 1
  fi
done
if (( pre_native_verify_line >= native_make_line ||
      native_make_line >= packaging_apply_line ||
      packaging_apply_line >= android_configure_line ||
      android_configure_line >= asset_make_line ||
      asset_make_line >= packaging_verify_line ||
      packaging_verify_line >= gradle_line ||
      gradle_line >= security_metadata_line )); then
  echo "Android packaging patch must run after native make and before configure, assets, Gradle, and metadata." >&2
  exit 1
fi

for bridge_fuzz_duration_contract in \
  'NITRO_FILE_VIEWER_BRIDGE_FUZZ_SECONDS' \
  'MINIMUM_DURATION_SECONDS=' \
  'std::chrono::seconds(minimumDurationSeconds)' \
  'executedMutations < runs ||' \
  'campaign_directory="$artifact_directory/campaign-$campaign_id"' \
  'summary="$campaign_directory/campaign.log"'; do
  if ! rg -Fq -- "$bridge_fuzz_duration_contract" \
    "$repository_root/scripts/run-libreoffice-bridge-fuzz.sh" \
    "$repository_root/tests/libreoffice_bridge_fuzz_runner.cpp"; then
    echo "LibreOffice bridge fuzz duration evidence is missing: $bridge_fuzz_duration_contract" >&2
    exit 1
  fi
done

bootstrap="$repository_root/android/src/main/java/org/libreoffice/kit/COKit.java"
for bootstrap_control in \
  'findLibrary("lo-native-code")' \
  'System.load(path)' \
  'runtimeLibraryPath = path' \
  'applicationContext.getPackageResourcePath()' \
  'copyAssetTree(assets, ASSET_ROOT, dataDirectory, dataDirectory)' \
  'CONFIGURATION_LAYERS=' \
  'configurePrivateFontCache(dataDirectory)' \
  'handle.isDirect()'; do
  if ! rg -Fq "$bootstrap_control" "$bootstrap"; then
    echo "Android COKit bootstrap is missing: $bootstrap_control" >&2
    exit 1
  fi
done
if rg -Fq 'redirectStdio' "$bootstrap"; then
  echo "Android production bootstrap must not redirect document-engine output to Logcat." >&2
  exit 1
fi

android_consumer_rules="$repository_root/android/consumer-rules.pro"
for release_jni_contract in \
  'com.margelo.nitro.nitrofileviewer.LibreOfficeNative {' \
  'com.margelo.nitro.nitrofileviewer.LibreOfficeNativeException {' \
  '<init>(int, java.lang.String);'; do
  if ! rg -Fq "$release_jni_contract" "$android_consumer_rules"; then
    echo "Android consumer rules do not preserve the Release JNI ABI: $release_jni_contract" >&2
    exit 1
  fi
done

ios_provider="$repository_root/ios/NitroLibreOfficeRendererProvider.swift"
for singleton_control in \
  'private var sharedEngine: NFVLibreOfficeEngine?' \
  'if let sharedEngine {' \
  'engine.trimMemory()'; do
  if ! rg -Fq "$singleton_control" "$ios_provider"; then
    echo "iOS COKit singleton ownership is missing: $singleton_control" >&2
    exit 1
  fi
done

android_office_provider="$repository_root/android/src/main/java/com/margelo/nitro/nitrofileviewer/LibreOfficeRendererProvider.kt"
for worker_control in \
  'RemoteLibreOfficeDocumentBackend.open' \
  'LIBREOFFICE_OPEN_WORKERS = 2' \
  'LIBREOFFICE_OPEN_QUEUE_CAPACITY = 4' \
  'ParsingTimedOut("The Office renderer process exceeded its deadline.")'; do
  if ! rg -Fq "$worker_control" "$android_office_provider"; then
    echo "Android Office provider is missing worker containment: $worker_control" >&2
    exit 1
  fi
done
if rg -Fq 'InProcessLibreOfficeDocumentBackend(document' "$android_office_provider"; then
  echo "Android Office provider must not silently fall back to in-process parsing." >&2
  exit 1
fi
for worker_boundary in \
  'android:process=":nitro_file_viewer_office"' \
  'android:exported="false"' \
  'Process.killProcess(pid)' \
  'MAXIMUM_PAYLOAD_BYTES = 512 * 1_024'; do
  if ! rg -Fq "$worker_boundary" \
    "$repository_root/android/src/main/AndroidManifest.xml" \
    "$repository_root/android/src/main/java/com/margelo/nitro/nitrofileviewer/RemoteLibreOfficeDocumentBackend.kt" \
    "$repository_root/android/src/main/java/com/margelo/nitro/nitrofileviewer/LibreOfficeWorkerProtocol.kt"; then
    echo "Android Office worker boundary is missing: $worker_boundary" >&2
    exit 1
  fi
done
if rg -Fq 'engine.close()' "$ios_provider"; then
  echo "An iOS document session must not destroy the process-wide COKit engine." >&2
  exit 1
fi

bridge="$repository_root/cpp/libreoffice/NitroLibreOfficeKitBridge.cpp"
bridge_integration="$repository_root/tests/libreoffice_bridge_integration_test.cpp"
host_bridge_runner="$repository_root/scripts/fixtures/run_host_bridge_integration.sh"
if ! rg -Fq \
  'MacroSecurityLevel=3,EnableMacrosExecution=false,Batch=true' "$bridge"; then
  echo "LibreOfficeKit loads must force inert, non-interactive batch mode." >&2
  exit 1
fi
for host_cokit_control in \
  'libmergedlo.dylib' \
  '_cokit_hook_2' \
  '/usr/bin/sandbox-exec' \
  '(deny network*)' \
  'pwd -P' \
  'HOST_BRIDGE_SCOPE="${NFV_HOST_BRIDGE_SCOPE:-}"' \
  'NFV_HOST_BRIDGE_SCOPE="${HOST_BRIDGE_SCOPE}"' \
  'XDG_CACHE_HOME="${PROFILE_ROOT}/cache"' \
  'TMPDIR="${PROFILE_ROOT}"' \
  '"file://${PROFILE_ROOT}/profile"' \
  '-D "NFV_OWNER_HOME=${NFV_HOST_OWNER_HOME}"' \
  '(deny file-write* (subpath (param "NFV_OWNER_HOME")))'; do
  if ! rg -Fq -- "$host_cokit_control" "$host_bridge_runner"; then
    echo "Host integration is missing the COKit runtime-path control: $host_cokit_control" >&2
    exit 1
  fi
done
if rg -q '^[[:space:]]*(export[[:space:]]+)?(HOME|home|CODEX_HOME)=' "$host_bridge_runner"; then
  echo "Host integration must preserve the inherited owner home." >&2
  exit 1
fi
if NFV_HOST_BRIDGE_SCOPE=misspelled \
  LIBREOFFICE_CONTENTS="$repository_root" \
  LIBREOFFICE_INCLUDE_ROOT="$repository_root" \
  bash "$host_bridge_runner" >/dev/null 2>&1; then
  echo "Host integration accepted an unsupported focused scope." >&2
  exit 1
fi
for legacy_ppt_build_input in \
  "$repository_root/android/CMakeLists.txt" \
  "$host_bridge_runner" \
  "$repository_root/scripts/libreoffice/run-filter-fuzz.sh"; do
  if ! rg -Fq 'NitroLegacyPptCrypto.cpp' "$legacy_ppt_build_input"; then
    echo "Legacy PPT compatibility source is missing from: $legacy_ppt_build_input" >&2
    exit 1
  fi
done
for host_cokit_control in \
  'NFV_HOST_BRIDGE_USES_COKIT' \
  '"cokit_hook_2"' \
  'contentsPath / "Frameworks"'; do
  if ! rg -Fq "$host_cokit_control" "$bridge_integration"; then
    echo "Host bridge test is missing its COKit bootstrap: $host_cokit_control" >&2
    exit 1
  fi
done
for multi_document_control in \
  'int viewId = -1;' \
  'document->setView(viewId);' \
  'rawDocument->setViewReadOnly(viewId, true);' \
  'LibreOfficeKit did not create an isolated document view.' \
  'requireSimultaneousDocumentIsolation' \
  'requireRepeatedOpenClose'; do
  if ! rg -Fq "$multi_document_control" "$bridge" "$bridge_integration"; then
    echo "LibreOfficeKit multi-document isolation is missing: $multi_document_control" >&2
    exit 1
  fi
done

for ios_static_link_control in \
  'IOS=1 DISABLE_DYNLOADING=1' \
  "'sqlite3'" \
  'NITRO_FILE_VIEWER_INCLUDE_LIBREOFFICE_NATIVE_CODE' \
  'LibreOffice iOS runtime compatibility patch mismatch' \
  'LibreOffice iOS runtime curl mismatch' \
  'LibreOffice iOS runtime library path must be relative' \
  'runtime_relative.match?(%r{\Alibraries/lib[^/]+\.a\z})' \
  'File.join(runtime, "resources", "*")' \
  'File.join(runtime, "notices", "LibreOffice-*")' \
  '#include <native-code.h>'; do
  if ! rg -Fq "$ios_static_link_control" \
    "$repository_root/NitroFileViewer.podspec" \
    "$repository_root/ios/NitroLibreOfficeNativeCode.mm"; then
    echo "iOS static COKit link contract is missing: $ios_static_link_control" >&2
    exit 1
  fi
done

for ios_binary_distribution_control in \
  'xcrun libtool -static' \
  'xcodebuild -create-xcframework' \
  'arm64 x86_64' \
  'runtime_library_name=libNitroFileViewerLibreOfficeRuntime.a' \
  'expected_library_name=libNitroFileViewerLibreOfficeRuntime.a' \
  'simulator_support=explicit-unavailable-stub' \
  'simulator_support=arm64-real-x86_64-unavailable-stub' \
  'NitroFileViewerLibreOfficeResources.bundle' \
  'PrivacyInfo.xcprivacy' \
  's.vendored_frameworks' \
  'checksums.sha256'; do
  if ! rg -Fq "$ios_binary_distribution_control" \
    "$repository_root/scripts/libreoffice/package-ios-runtime-xcframework.sh" \
    "$repository_root/scripts/libreoffice/verify-ios-runtime-xcframework.sh"; then
    echo "iOS binary runtime distribution is missing: $ios_binary_distribution_control" >&2
    exit 1
  fi
done
for ios_duplicate_symbol_control in \
  'nm -arch "$architecture" -m' \
  '/(undefined)/d' \
  'uniq -d' \
  'duplicate public external symbols'; do
  if ! rg -Fq "$ios_duplicate_symbol_control" \
    "$repository_root/scripts/libreoffice/verify-ios-runtime-xcframework.sh"; then
    echo "iOS duplicate-symbol gate is missing: $ios_duplicate_symbol_control" >&2
    exit 1
  fi
done

if [[ "$(uname -s)" == "Darwin" ]]; then
  ios_symbol_root="$temporary_root/ios-symbols"
  ios_symbol_build="$ios_symbol_root/build"
  ios_symbol_payload="$ios_symbol_root/payload"
  ios_symbol_xcframework="$ios_symbol_payload/NitroFileViewerLibreOfficeRuntime.xcframework"
  ios_symbol_resources="$ios_symbol_payload/NitroFileViewerLibreOfficeResources.bundle"
  ios_symbol_device_library="$ios_symbol_xcframework/ios-arm64/libNitroFileViewerLibreOfficeRuntime.a"
  ios_symbol_simulator_library="$ios_symbol_xcframework/ios-arm64_x86_64-simulator/libNitroFileViewerLibreOfficeRuntime.a"
  mkdir -p \
    "$ios_symbol_build" \
    "$(dirname -- "$ios_symbol_device_library")" \
    "$(dirname -- "$ios_symbol_simulator_library")" \
    "$ios_symbol_resources/program" \
    "$ios_symbol_resources/share/registry" \
    "$ios_symbol_resources/notices"

  printf '%s\n' \
    'extern int nfv_shared_undefined(void);' \
    '__attribute__((weak)) int nfv_weak_repeat(void) { return 1; }' \
    'int cokit_hook_2(void) { return nfv_shared_undefined(); }' \
    'int BL_Init(void) { return 0; }' \
    'int cokit_document_load_with_import_budget(void) { return 0; }' \
    'int cokit_document_load_with_import_budget_for_open(void) { return 0; }' \
    'int cokit_current_password_request_open_id(void) { return 0; }' \
    'int cokit_reply_current_password_request(void) { return 0; }' \
    'int nfv_unique_one(void) { return nfv_weak_repeat(); }' \
    > "$ios_symbol_build/one.c"
  printf '%s\n' \
    'extern int nfv_shared_undefined(void);' \
    '__attribute__((weak)) int nfv_weak_repeat(void) { return 2; }' \
    'int SEED_InitContext(void) { return 0; }' \
    'int nfv_unique_two(void) { return nfv_shared_undefined(); }' \
    > "$ios_symbol_build/two.c"
  printf '%s\n' \
    'int cokit_hook_2(void) { return 0; }' \
    > "$ios_symbol_build/stub.c"
  printf '%s\n' \
    'int nfv_unique_one(void) { return 9; }' \
    > "$ios_symbol_build/duplicate.c"

  # These header-free C fixtures model the release SDK in LC_BUILD_VERSION
  # independently of the Xcode version installed on the test runner.
  ios_symbol_sdk=(-Xclang -target-sdk-version=27.2)
  (
    cd "$ios_symbol_build"
    xcrun --sdk iphoneos clang -target arm64-apple-ios15.0 \
      "${ios_symbol_sdk[@]}" -c one.c -o one.o
    xcrun --sdk iphoneos clang -target arm64-apple-ios15.0 \
      "${ios_symbol_sdk[@]}" -c two.c -o two.o
    xcrun --sdk iphoneos clang -target arm64-apple-ios15.0 \
      "${ios_symbol_sdk[@]}" -c duplicate.c -o duplicate.o
    xcrun libtool -static -o "$ios_symbol_device_library" one.o two.o

    xcrun --sdk iphoneos clang -target arm64-apple-ios15.0 \
      -Xclang -target-sdk-version=27.1 -c two.c -o wrong-sdk.o
    xcrun libtool -static -o wrong-sdk.a one.o wrong-sdk.o
    if "$repository_root/scripts/libreoffice/verify-ios-static-platform.sh" \
      "$ios_symbol_build/wrong-sdk.a" arm64 IOS >wrong-sdk.log 2>&1 ||
      ! rg -Fq 'wrong_sdk=1' wrong-sdk.log; then
      echo "iOS platform verifier did not reject the member with the wrong SDK." >&2
      exit 1
    fi

    for architecture in arm64 x86_64; do
      xcrun --sdk iphonesimulator clang \
        -target "$architecture-apple-ios15.1-simulator" \
        "${ios_symbol_sdk[@]}" -c stub.c -o "stub-$architecture.o"
      xcrun libtool -static \
        -o "stub-$architecture.a" "stub-$architecture.o"
    done
    xcrun lipo -create stub-arm64.a stub-x86_64.a \
      -output "$ios_symbol_simulator_library"
  )

  ios_symbol_plist="$ios_symbol_xcframework/Info.plist"
  plutil -create xml1 "$ios_symbol_plist"
  plutil -insert XCFrameworkFormatVersion -string 1.0 "$ios_symbol_plist"
  plutil -insert AvailableLibraries -json \
    '[{"LibraryIdentifier":"ios-arm64","LibraryPath":"libNitroFileViewerLibreOfficeRuntime.a","SupportedArchitectures":["arm64"],"SupportedPlatform":"ios"},{"LibraryIdentifier":"ios-arm64_x86_64-simulator","LibraryPath":"libNitroFileViewerLibreOfficeRuntime.a","SupportedArchitectures":["arm64","x86_64"],"SupportedPlatform":"ios","SupportedPlatformVariant":"simulator"}]' \
    "$ios_symbol_plist"
  plutil -create xml1 "$ios_symbol_resources/Info.plist"
  plutil -create xml1 "$ios_symbol_resources/PrivacyInfo.xcprivacy"
  for ios_symbol_resource in \
    "$ios_symbol_resources/program/bootstraprc" \
    "$ios_symbol_resources/services.rdb" \
    "$ios_symbol_resources/share/registry/main.xcd" \
    "$ios_symbol_resources/ICU.dat" \
    "$ios_symbol_resources/notices/LibreOffice-COPYING.txt" \
    "$ios_symbol_resources/notices/LibreOffice-LICENSE.txt" \
    "$ios_symbol_resources/notices/LibreOffice-NOTICE.txt" \
    "$ios_symbol_resources/notices/LibreOffice-LICENSE.html"; do
    printf 'synthetic verifier fixture\n' > "$ios_symbol_resource"
  done
  printf '%s\n' \
    "ENGINE_REVISION=$ENGINE_REVISION" \
    "CURL_VERSION=$CURL_VERSION" \
    "SECURITY_PATCH_SHA256=$SECURITY_PATCH_SHA256" \
    "IOS_COMPAT_PATCH_SHA256=$IOS_COMPAT_PATCH_SHA256" \
    'RUNTIME_VERSION=1.0.0-rc.1' \
    'SIMULATOR_SUPPORT=explicit-unavailable-stub' \
    > "$ios_symbol_payload/engine-metadata.env"

  ios_symbol_valid_archive="$ios_symbol_root/valid.zip"
  (cd "$ios_symbol_payload" && zip -q -X -r "$ios_symbol_valid_archive" .)
  if ! "$repository_root/scripts/libreoffice/verify-ios-runtime-xcframework.sh" \
    "$ios_symbol_valid_archive" 1.0.0-rc.1 >/dev/null; then
    echo "iOS XCFramework verifier rejected valid weak/undefined symbol repetition." >&2
    exit 1
  fi
  cp "$ios_symbol_device_library" "$ios_symbol_build/valid-device.a"
  cp "$ios_symbol_simulator_library" "$ios_symbol_build/valid-simulator.a"

  # A device object inside a Simulator-labelled archive must fail the
  # exhaustive Mach-O platform gate even when its architecture and symbols fit.
  (
    cd "$ios_symbol_build"
    xcrun --sdk iphoneos clang -target arm64-apple-ios15.0 \
      "${ios_symbol_sdk[@]}" -c stub.c -o stub-device-arm64.o
    xcrun libtool -static -o stub-device-arm64.a stub-device-arm64.o
    xcrun lipo -create stub-device-arm64.a stub-x86_64.a \
      -output mislabelled-simulator.a
  )
  cp "$ios_symbol_build/mislabelled-simulator.a" "$ios_symbol_simulator_library"
  ios_symbol_mislabelled_archive="$ios_symbol_root/mislabelled-device-member.zip"
  (cd "$ios_symbol_payload" && zip -q -X -r "$ios_symbol_mislabelled_archive" .)
  ios_symbol_mislabelled_log="$ios_symbol_root/mislabelled-device-member.log"
  if "$repository_root/scripts/libreoffice/verify-ios-runtime-xcframework.sh" \
    "$ios_symbol_mislabelled_archive" 1.0.0-rc.1 \
    >"$ios_symbol_mislabelled_log" 2>&1; then
    echo "iOS XCFramework verifier accepted a device member as Simulator." >&2
    exit 1
  fi
  if ! rg -Fq 'wrong_platform=1' "$ios_symbol_mislabelled_log"; then
    echo "iOS XCFramework verifier failed before its member-platform gate." >&2
    exit 1
  fi
  cp "$ios_symbol_build/valid-simulator.a" "$ios_symbol_simulator_library"

  printf '%s\n' \
    'int cokit_hook_2(void) { return 0; }' \
    'int BL_Init(void) { return 0; }' \
    'int SEED_InitContext(void) { return 0; }' \
    'int cokit_document_load_with_import_budget(void) { return 0; }' \
    'int cokit_document_load_with_import_budget_for_open(void) { return 0; }' \
    'int cokit_current_password_request_open_id(void) { return 0; }' \
    'int cokit_reply_current_password_request(void) { return 0; }' \
    > "$ios_symbol_build/real-simulator.c"
  (
    cd "$ios_symbol_build"
    xcrun --sdk iphonesimulator clang \
      -target arm64-apple-ios15.0-simulator \
      "${ios_symbol_sdk[@]}" -c real-simulator.c -o real-simulator.o
    xcrun libtool -static -o real-simulator.a real-simulator.o
    xcrun lipo -create real-simulator.a stub-x86_64.a \
      -output real-and-stub-simulator.a
  )
  cp "$ios_symbol_build/real-and-stub-simulator.a" "$ios_symbol_simulator_library"
  cp "$ios_symbol_payload/engine-metadata.env" "$ios_symbol_build/stub-metadata.env"
  sed 's/SIMULATOR_SUPPORT=explicit-unavailable-stub/SIMULATOR_SUPPORT=arm64-real-x86_64-unavailable-stub/' \
    "$ios_symbol_build/stub-metadata.env" > "$ios_symbol_payload/engine-metadata.env"
  ios_symbol_real_archive="$ios_symbol_root/real-arm64-simulator.zip"
  (cd "$ios_symbol_payload" && zip -q -X -r "$ios_symbol_real_archive" .)
  if ! "$repository_root/scripts/libreoffice/verify-ios-runtime-xcframework.sh" \
    "$ios_symbol_real_archive" 1.0.0-rc.1 >/dev/null; then
    echo "iOS XCFramework verifier rejected a real arm64 Simulator plus x86_64 stub." >&2
    exit 1
  fi
  cp "$ios_symbol_build/valid-simulator.a" "$ios_symbol_simulator_library"
  cp "$ios_symbol_build/stub-metadata.env" "$ios_symbol_payload/engine-metadata.env"

  (
    cd "$ios_symbol_build"
    xcrun libtool -static -o duplicate-device.a one.o two.o duplicate.o
  )
  cp "$ios_symbol_build/duplicate-device.a" "$ios_symbol_device_library"
  ios_symbol_duplicate_archive="$ios_symbol_root/duplicate.zip"
  (cd "$ios_symbol_payload" && zip -q -X -r "$ios_symbol_duplicate_archive" .)
  ios_symbol_duplicate_log="$ios_symbol_root/duplicate.log"
  if "$repository_root/scripts/libreoffice/verify-ios-runtime-xcframework.sh" \
    "$ios_symbol_duplicate_archive" 1.0.0-rc.1 \
    >"$ios_symbol_duplicate_log" 2>&1; then
    echo "iOS XCFramework verifier accepted a duplicate public symbol." >&2
    exit 1
  fi
  if ! rg -Fq 'duplicate public external symbols' \
    "$ios_symbol_duplicate_log"; then
    echo "iOS XCFramework verifier failed before its duplicate-symbol gate." >&2
    exit 1
  fi

  cp "$ios_symbol_build/valid-device.a" "$ios_symbol_device_library"
  ios_symbol_case_archive="$ios_symbol_root/case-collision.zip"
  python3 - "$ios_symbol_valid_archive" "$ios_symbol_case_archive" <<'PY'
import shutil
import sys
import zipfile

source, target = sys.argv[1:]
original = (
    'NitroFileViewerLibreOfficeResources.bundle/notices/'
    'LibreOffice-NOTICE.txt'
)
collision = (
    'NitroFileViewerLibreOfficeResources.bundle/notices/'
    'LibreOffice-NOTICE.TXT'
)
shutil.copyfile(source, target)
with zipfile.ZipFile(target, 'a') as archive:
    archive.writestr(collision, archive.read(original))
PY
  ios_symbol_case_log="$ios_symbol_root/case-collision.log"
  if "$repository_root/scripts/libreoffice/verify-ios-runtime-xcframework.sh" \
    "$ios_symbol_case_archive" 1.0.0-rc.1 \
    >"$ios_symbol_case_log" 2>&1; then
    echo "iOS XCFramework verifier accepted case-colliding entries." >&2
    exit 1
  fi
  if ! rg -Fq 'case-colliding ZIP entries' "$ios_symbol_case_log"; then
    echo "iOS XCFramework verifier failed before its case-collision gate." >&2
    exit 1
  fi

  ios_symbol_link="$ios_symbol_resources/notices/synthetic-link"
  ln -s LibreOffice-NOTICE.txt "$ios_symbol_link"
  ios_symbol_symlink_archive="$ios_symbol_root/symlink.zip"
  (cd "$ios_symbol_payload" && zip -q -X -y -r "$ios_symbol_symlink_archive" .)
  ios_symbol_symlink_log="$ios_symbol_root/symlink.log"
  if "$repository_root/scripts/libreoffice/verify-ios-runtime-xcframework.sh" \
    "$ios_symbol_symlink_archive" 1.0.0-rc.1 \
    >"$ios_symbol_symlink_log" 2>&1; then
    echo "iOS XCFramework verifier accepted a symbolic link." >&2
    exit 1
  fi
  if ! rg -Fq 'contains a symbolic link' "$ios_symbol_symlink_log"; then
    echo "iOS XCFramework verifier failed before its pre-extraction symlink gate." >&2
    exit 1
  fi
  unlink "$ios_symbol_link"

  printf 'ghp_%036d\n' 0 >> \
    "$ios_symbol_resources/notices/LibreOffice-NOTICE.txt"
  ios_symbol_credential_archive="$ios_symbol_root/credential.zip"
  (cd "$ios_symbol_payload" && zip -q -X -r "$ios_symbol_credential_archive" .)
  ios_symbol_credential_log="$ios_symbol_root/credential.log"
  if "$repository_root/scripts/libreoffice/verify-ios-runtime-xcframework.sh" \
    "$ios_symbol_credential_archive" 1.0.0-rc.1 \
    >"$ios_symbol_credential_log" 2>&1; then
    echo "iOS XCFramework verifier accepted embedded credential material." >&2
    exit 1
  fi
  if ! rg -Fq 'credential material' "$ios_symbol_credential_log"; then
    echo "iOS XCFramework verifier failed before its credential-content gate." >&2
    exit 1
  fi
fi

for native_artifact_leak_control in \
  '/Volumes/[A-Za-z0-9._-]+/' \
  'PRIVATE KEY' \
  'github_pat_' \
  'credential material'; do
  if ! rg -Fq "$native_artifact_leak_control" \
    "$repository_root/scripts/libreoffice/verify-android-runtime-aar.sh" \
    "$repository_root/scripts/libreoffice/verify-ios-runtime-xcframework.sh"; then
    echo "Native artifact content-leak gate is missing: $native_artifact_leak_control" >&2
    exit 1
  fi
done
for simulator_stub_control in \
  'extern "C" COKit* cokit_hook_2' \
  'return nullptr;'; do
  if ! rg -Fq "$simulator_stub_control" \
    "$repository_root/scripts/libreoffice/ios-runtime-stub/cokit_stub.cpp"; then
    echo "iOS Simulator runtime stub is missing: $simulator_stub_control" >&2
    exit 1
  fi
done
if ! rg -Fq 'NitroFileViewerLibreOfficeResources' \
  "$repository_root/ios/NitroLibreOfficeRendererProvider.swift"; then
  echo "iOS provider does not resolve the binary pod resource bundle." >&2
  exit 1
fi

for ios_release_app_control in \
  '_cokit_hook_2' \
  '_nfv_lok_is_compiled' \
  '_BL_Init' \
  '_SEED_InitContext' \
  'debug_dylib_name="$executable_name.debug.dylib"' \
  'grep -Fq "$debug_dylib_reference ("' \
  'link_images+=("$debug_dylib")' \
  'iOS app contains an application Debug dylib that its executable does not load' \
  'nm -gU "$architecture_image"' \
  'device|simulator' \
  'NitroFileViewerLibreOfficeResources.bundle' \
  'source_file_count' \
  '/usr/lib/libiconv.2.dylib' \
  '/usr/lib/libsqlite3.dylib' \
  '/usr/lib/libz.1.dylib' \
  'cmp -s "$source" "$destination"' \
  "-name '*.a'"; do
  if ! rg -Fq -- "$ios_release_app_control" \
    "$repository_root/scripts/libreoffice/verify-ios-release-app.sh"; then
    echo "iOS Release app verification is missing: $ios_release_app_control" >&2
    exit 1
  fi
done

for ios_assembly_control in \
  'cp "$generated_dir/native-code.h"' \
  'icu_data_files=("$resource_dir"/icudt*l.dat)' \
  '"$output_dir/resources/ICU.dat"' \
  '"$resource_dir/program/rc"' \
  '"$resource_dir/program/fundamentalrc"' \
  'write-relocatable-ios-bootstrap.sh' \
  'lib%05d-%s' \
  'nss/nss/lib/freebl/out/libfreebl.a' \
  'NSS_FREEBL_LINKAGE=direct-static' \
  'xcrun ar -rcs' \
  'xcrun strip -S "$destination"'; do
  if ! rg -Fq "$ios_assembly_control" \
    "$repository_root/scripts/libreoffice/assemble-ios-runtime.sh" \
    "$repository_root/scripts/libreoffice/write-relocatable-ios-bootstrap.sh"; then
    echo "iOS runtime assembly contract is missing: $ios_assembly_control" >&2
    exit 1
  fi
done

for ios_bootstrap_resource in \
  '"resources/ICU.dat"' \
  '"resources/program/rc"' \
  '"resources/program/fundamentalrc"'; do
  if ! rg -Fq "$ios_bootstrap_resource" \
    "$repository_root/scripts/libreoffice/verify-assembled-ios-runtime.sh"; then
    echo "iOS runtime verifier does not require $ios_bootstrap_resource." >&2
    exit 1
  fi
done

for ios_static_crypto_contract in \
  'nss_dynamic_freebl_count != 0' \
  'nss_static_init_count != 1' \
  'nss_static_seed_count != 1' \
  'freebl_linkage" != "direct-static'; do
  if ! rg -Fq "$ios_static_crypto_contract" \
    "$repository_root/scripts/libreoffice/verify-assembled-ios-runtime.sh"; then
    echo "iOS runtime verifier is missing NSS static-link control: $ios_static_crypto_contract" >&2
    exit 1
  fi
done

for notice_contract in \
  'LibreOffice-COPYING.txt' \
  'LibreOffice-LICENSE.txt' \
  'LibreOffice-NOTICE.txt' \
  'LibreOffice-LICENSE.html'; do
  if ! rg -Fq "$notice_contract" \
    "$repository_root/scripts/libreoffice/assemble-ios-runtime.sh" \
    "$repository_root/scripts/libreoffice/assemble-android-runtime.sh" \
    "$repository_root/scripts/libreoffice/verify-assembled-ios-runtime.sh" \
    "$repository_root/scripts/libreoffice/verify-assembled-android-runtime.sh"; then
    echo "LibreOffice redistribution notice contract is missing: $notice_contract" >&2
    exit 1
  fi
done

for runtime_sbom_contract in \
  'generate-runtime-sbom.mjs' \
  '--platform ios' \
  '--platform android'; do
  if ! rg -Fq -- "$runtime_sbom_contract" \
    "$repository_root/scripts/libreoffice/assemble-ios-runtime.sh" \
    "$repository_root/scripts/libreoffice/assemble-android-runtime.sh"; then
    echo "LibreOffice runtime assembly is missing SBOM generation: $runtime_sbom_contract" >&2
    exit 1
  fi
done

for source_link_contract in \
  'generate-source-link-sbom.mjs' \
  'verify-source-link-sbom.mjs' \
  'source-link/$android_abi.cdx.json' \
  'source-link/ios-arm64.cdx.json'; do
  if ! rg -Fq -- "$source_link_contract" \
    "$repository_root/scripts/libreoffice/assemble-android-runtime.sh" \
    "$repository_root/scripts/libreoffice/assemble-ios-runtime.sh" \
    "$repository_root/scripts/libreoffice/verify-assembled-android-runtime.sh" \
    "$repository_root/scripts/libreoffice/verify-assembled-ios-runtime.sh"; then
    echo "LibreOffice assembly is missing source-link evidence: $source_link_contract" >&2
    exit 1
  fi
done

android_runtime_workflow="$repository_root/.github/workflows/libreoffice-android-runtime.yml"
for workflow_contract in \
  'workflow_dispatch:' \
  'runs-on: [self-hosted, linux, x64, libreoffice-android]' \
  'abi: [arm64-v8a, armeabi-v7a, x86_64, x86]' \
  'test "$ndk_revision" = "$ANDROID_NDK_REVISION"' \
  'scripts/libreoffice/merge-android-runtimes.sh' \
  'actions/upload-artifact@043fb46d1a93c77aae656e7c1c64a875d1fc6a0a' \
  'actions/download-artifact@3e5f45b2cfb9172054b4087a40e8e0b5a5461e7c'; do
  if ! rg -Fq "$workflow_contract" "$android_runtime_workflow"; then
    echo "Android engine workflow is missing: $workflow_contract" >&2
    exit 1
  fi
done
if rg -q '^[[:space:]]+(push|pull_request|merge_group):' "$android_runtime_workflow"; then
  echo "Android engine workflow must not run for untrusted repository events." >&2
  exit 1
fi

android_word_runner="$repository_root/scripts/e2e/run-office-document-e2e.sh"
android_word_builder="$repository_root/scripts/e2e/build-and-run-android-office-document-e2e.sh"
ios_word_runner="$repository_root/scripts/e2e/run-ios-office-document-e2e.sh"
for word_e2e_contract in \
  'android-office-documents' \
  'android-release-all' \
  'EXPECTED_FLOW_COUNT=' \
  'NFV_E2E_EXPECTED_ABI' \
  'lib/${expected_runtime_abi}/liblo-native-code.so' \
  'ro.product.cpu.abilist' \
  'apkanalyzer manifest debuggable' \
  'apkanalyzer manifest permissions' \
  'emu avd name' \
  'get-serialno' \
  'ro.kernel.qemu' \
  'refusing physical Android target without' \
  'APK_SHA256=' \
  'ADB_BIN must be an absolute executable file' \
  'NFV_ADB_SERVER_PORT must be' \
  'ADB_SERVER_SOCKET must be' \
  'adb_command=("$adb_bin" -P "$adb_server_port")' \
  'adb-transport.env' \
  'NFV_MAESTRO_ARTIFACT_ROOT=' \
  'NFV_MAESTRO_ANDROID_ENDPOINT=' \
  'localhost:56001' \
  'RESULT=PASSED' \
  'pm clear --user 0 nitrofileviewer.example'; do
  if ! rg -Fq "$word_e2e_contract" "$android_word_runner"; then
    echo "Android Word E2E runner is missing: $word_e2e_contract" >&2
    exit 1
  fi
done
for word_build_contract in \
  'verify-assembled-android-runtime.sh' \
  '--offline' \
  '-PincludeViewerFixtures=true' \
  '-PnitroFileViewerLibreOfficeRuntimeDir=' \
  'verify-release-offline-manifest.sh' \
  'verify-apk-16kb-alignment.sh'; do
  if ! rg -Fq -- "$word_build_contract" "$android_word_builder"; then
    echo "Android Word E2E builder is missing: $word_build_contract" >&2
    exit 1
  fi
done
for ios_word_contract in \
  "-destination 'generic/platform=iOS'" \
  'build-for-testing' \
  'platform=iOS,id=' \
  'test-without-building' \
  'NFV_IOS_E2E_PROJECT_ROOT' \
  'NFV_IOS_XCODE_DEVICE_ID' \
  'NFV_IOS_E2E_NPM_TARBALL' \
  'NFV_IOS_E2E_EXPECTED_NPM_SHA256' \
  'NFV_IOS_STAGED_RUNTIME_POD_PATH' \
  'NFV_IOS_RUNTIME_ARCHIVE_PATH' \
  'NFV_IOS_RUNTIME_PODSPEC_PATH' \
  'must remain on the project SSD' \
  'selected-xcode-destination.txt' \
  'verify-ios-runtime-xcframework.sh' \
  'third_party/libreoffice/distribution.env' \
  'diff -qr -- "$runtime_compare" "$staged_runtime_pod"' \
  'diff -qr -- "$extraction_root/package" "$installed_package"' \
  'verify-ios-release-app.sh' \
  'npm-tree-before-build.sha256' \
  'npm-tree-after-build.sha256' \
  'xcodebuild-build-for-testing.log' \
  'xcodebuild-test-without-building.log' \
  'run_xcodebuild_with_log' \
  'report-ios-xcode-failure.sh' \
  'verify-ios-device-lock-state.mjs' \
  'EVIDENCE_LOG_WRITE_FAILED' \
  'result.env' \
  'built-app-tree.sha256' \
  'RESULT=%s' \
  'NFV_INCLUDE_VIEWER_FIXTURES=YES' \
  'OfficeDocumentRenderingUITests' \
  'device info lockState' \
  'verify_device_unlocked' \
  'device-lock-state-$file_stem.json' \
  'device-lock-state-$file_stem.log' \
  'device-lock-state-$file_stem-verification.txt' \
  'device-preflight-before-build' \
  'device-preflight-before-test' \
  'LOCK_STATE_BEFORE_BUILD' \
  'LOCK_STATE_BEFORE_TEST' \
  'IOS_DEVICE_LOCK_STATE_UNAVAILABLE' \
  'IOS_DEVICE_LOCK_STATE_INVALID' \
  'IOS_DEVICE_LOCKED' \
  'device copy from' \
  'appDataContainer'; do
  if ! rg -Fq -- "$ios_word_contract" "$ios_word_runner"; then
    echo "iOS Word E2E runner is missing: $ios_word_contract" >&2
    exit 1
  fi
done

lock_before_build_line=$(rg -n '^verify_device_unlocked \\$' "$ios_word_runner" |
  sed -n '1s/:.*//p')
lock_before_test_line=$(rg -n '^verify_device_unlocked \\$' "$ios_word_runner" |
  sed -n '2s/:.*//p')
build_for_testing_line=$(rg -n '^[[:space:]]*run_xcodebuild_with_log \\$' "$ios_word_runner" |
  sed -n '1s/:.*//p')
test_without_building_line=$(rg -n '^[[:space:]]*run_xcodebuild_with_log \\$' "$ios_word_runner" |
  sed -n '2s/:.*//p')
fallback_test_without_building_line=$(rg -n '^[[:space:]]*run_xcodebuild_with_log \\$' "$ios_word_runner" |
  sed -n '3s/:.*//p')
if [[ ! "$lock_before_build_line" =~ ^[0-9]+$ ||
      ! "$lock_before_test_line" =~ ^[0-9]+$ ||
      ! "$build_for_testing_line" =~ ^[0-9]+$ ||
      ! "$test_without_building_line" =~ ^[0-9]+$ ||
      ! "$fallback_test_without_building_line" =~ ^[0-9]+$ ||
      "$lock_before_build_line" -ge "$build_for_testing_line" ||
      "$build_for_testing_line" -ge "$lock_before_test_line" ||
      "$lock_before_test_line" -ge "$test_without_building_line" ||
      "$lock_before_test_line" -ge "$fallback_test_without_building_line" ]]; then
  echo "iOS physical lock-state verification must precede both build and test phases" >&2
  exit 1
fi

ios_xcode_failure_reporter="$repository_root/scripts/e2e/report-ios-xcode-failure.sh"
ios_xcode_failure_test_dir="$temporary_root/ios-xcode-failure"
mkdir -p "$ios_xcode_failure_test_dir"
printf 'EVIDENCE_SCHEMA=1\n' > "$ios_xcode_failure_test_dir/result.env"
printf '%s\n' \
  'Unable to launch because its profile has not been explicitly trusted by the user.' \
  > "$ios_xcode_failure_test_dir/untrusted.log"
untrusted_message=$(bash "$ios_xcode_failure_reporter" \
  test-without-building \
  "$ios_xcode_failure_test_dir/untrusted.log" \
  "$ios_xcode_failure_test_dir/result.env" \
  65 2>&1)
for expected_untrusted_record in \
  'FAILURE_PHASE=test-without-building' \
  'FAILURE_KIND=IOS_DEVELOPMENT_PROFILE_NOT_TRUSTED' \
  'XCODE_EXIT_STATUS=65'; do
  if ! rg -Fq "$expected_untrusted_record" "$ios_xcode_failure_test_dir/result.env"; then
    echo "iOS Xcode failure reporter omitted: $expected_untrusted_record" >&2
    exit 1
  fi
done
if ! printf '%s\n' "$untrusted_message" | rg -Fq \
  'Settings > General > VPN & Device Management > Developer App'; then
  echo "iOS Xcode failure reporter omitted the on-device trust remediation" >&2
  exit 1
fi

printf 'EVIDENCE_SCHEMA=1\n' > "$ios_xcode_failure_test_dir/result.env"
printf '%s\n' 'Testing failed for an unrelated reason.' \
  > "$ios_xcode_failure_test_dir/generic.log"
generic_message=$(bash "$ios_xcode_failure_reporter" \
  build-for-testing \
  "$ios_xcode_failure_test_dir/generic.log" \
  "$ios_xcode_failure_test_dir/result.env" \
  70 2>&1)
if ! rg -Fq 'FAILURE_KIND=XCODE_BUILD_FOR_TESTING_FAILED' \
  "$ios_xcode_failure_test_dir/result.env" ||
   printf '%s\n' "$generic_message" | rg -Fq 'VPN & Device Management'; then
  echo "iOS Xcode failure reporter misclassified a generic build failure" >&2
  exit 1
fi

printf 'EVIDENCE_SCHEMA=1\n' > "$ios_xcode_failure_test_dir/result.env"
printf '%s\n' 'invalid code signature, inadequate entitlements' \
  > "$ios_xcode_failure_test_dir/signing.log"
signing_message=$(bash "$ios_xcode_failure_reporter" \
  test-without-building \
  "$ios_xcode_failure_test_dir/signing.log" \
  "$ios_xcode_failure_test_dir/result.env" \
  65 2>&1)
if ! rg -Fq 'FAILURE_KIND=IOS_CODE_SIGN_OR_ENTITLEMENT_REJECTED' \
  "$ios_xcode_failure_test_dir/result.env" ||
   printf '%s\n' "$signing_message" | rg -Fq 'VPN & Device Management'; then
  echo "iOS Xcode failure reporter misclassified a signing rejection" >&2
  exit 1
fi

printf 'EVIDENCE_SCHEMA=1\n' > "$ios_xcode_failure_test_dir/result.env"
printf '%s\n' 'The destination device is locked.' \
  > "$ios_xcode_failure_test_dir/locked.log"
bash "$ios_xcode_failure_reporter" \
  test-without-building \
  "$ios_xcode_failure_test_dir/locked.log" \
  "$ios_xcode_failure_test_dir/result.env" \
  65 >/dev/null 2>&1
if ! rg -Fq 'FAILURE_KIND=IOS_DEVICE_LOCKED' \
  "$ios_xcode_failure_test_dir/result.env"; then
  echo "iOS Xcode failure reporter misclassified a locked device" >&2
  exit 1
fi

if bash "$ios_xcode_failure_reporter" \
  invalid-phase \
  "$ios_xcode_failure_test_dir/generic.log" \
  "$ios_xcode_failure_test_dir/result.env" \
  70 >/dev/null 2>&1; then
  echo "iOS Xcode failure reporter accepted an invalid phase" >&2
  exit 1
fi
for merge_contract in \
  'partial runtime must declare exactly one ABI' \
  'different shared' \
  'duplicate Android ABI' \
  'source-link/$abi.cdx.json' \
  'generate-runtime-sbom.mjs'; do
  if ! rg -Fq "$merge_contract" \
    "$repository_root/scripts/libreoffice/merge-android-runtimes.sh"; then
    echo "Android runtime merge contract is missing: $merge_contract" >&2
    exit 1
  fi
done

for aar_packaging_contract in \
  'prefab/modules/cokit/include' \
  'assets/nitro-file-viewer/distribution.env' \
  'nitro-file-viewer-libreoffice-runtime' \
  'checksums.sha256' \
  'verify-runtime-sbom.mjs' \
  'RUNTIME_SBOM_SHA256' \
  'runtimeSbomSha256' \
  'verify-android-runtime-aar.sh'; do
  if ! rg -Fq "$aar_packaging_contract" \
    "$repository_root/scripts/libreoffice/package-android-runtime-aar.sh" \
    "$repository_root/scripts/libreoffice/verify-android-runtime-aar.sh" \
    "$repository_root/third_party/libreoffice/distribution.env"; then
    echo "Android runtime AAR packaging is missing: $aar_packaging_contract" >&2
    exit 1
  fi
done

for central_bundle_contract in \
  'RETIRED: this LibreOffice-only Maven signer is not an authorized 1.0.0 release path.' \
  'legacy LibreOffice-only Maven signer is retired and never signs' \
  'sign-prepared-central-bundle.mjs' \
  'separately pinned authorization digest' \
  'exit 64'; do
  if ! rg -Fq -- "$central_bundle_contract" \
    "$repository_root/scripts/libreoffice/package-maven-central-bundle.sh"; then
    echo "Maven Central bundle packager is missing: $central_bundle_contract" >&2
    exit 1
  fi
done
for android_binary_integration_contract in \
  'nitroFileViewerLite' \
  'nitroFileViewerUseBinaryRuntime' \
  'useLibreOfficeBinaryRuntime' \
  'implementation libreOfficeRuntimeCoordinate' \
  'verifyLibreOfficeRuntimeArtifact' \
  'def abiMetadataEntry = "assets/nitro-file-viewer/abis/${abi}.env".toString()' \
  'getExpectedPackagingPatchSet()' \
  'getExpectedPackagingNdk()' \
  'ANDROID_PACKAGING_PATCH_SET_SHA256' \
  'ANDROID_PACKAGING_NDK_REVISION' \
  'ANDROID_NDK_REVISION' \
  'LibreOffice runtime ABI provenance is stale or inconsistent' \
  'LibreOffice runtime checksum mismatch' \
  'NITRO_FILE_VIEWER_USE_LIBREOFFICE_PREFAB=ON' \
  'find_package(nitro_file_viewer_libreoffice_runtime REQUIRED CONFIG)' \
  'nitro_file_viewer_libreoffice_runtime::cokit'; do
  if ! rg -Fq "$android_binary_integration_contract" \
    "$repository_root/android/build.gradle" \
    "$repository_root/android/CMakeLists.txt"; then
    echo "Android default binary runtime integration is missing: $android_binary_integration_contract" >&2
    exit 1
  fi
done

fake_ndk="$temporary_root/fake-ndk"
for host_tag in linux-x86_64 darwin-x86_64; do
  objdump_dir="$fake_ndk/toolchains/llvm/prebuilt/$host_tag/bin"
  mkdir -p "$objdump_dir"
  printf '%s\n' \
    '#!/usr/bin/env bash' \
    'printf "%s\\n" "    LOAD off 0x000000 align 2**14"' > "$objdump_dir/llvm-objdump"
  chmod +x "$objdump_dir/llvm-objdump"
  printf '%s\n' \
    '#!/usr/bin/env bash' \
    'printf "%s\\n" "cokit_hook_2@@dummy T 0 1" "cokit_document_load_with_import_budget@@dummy T 0 1" "cokit_document_load_with_import_budget_for_open@@dummy T 0 1" "cokit_current_password_request_open_id@@dummy T 0 1"' \
    'if [[ "${NFV_FAKE_NM_DROP_PASSWORD_SYMBOL:-0}" != "1" ]]; then' \
    '  printf "%s\\n" "cokit_reply_current_password_request@@dummy T 0 1"' \
    'fi' > "$objdump_dir/llvm-nm"
  chmod +x "$objdump_dir/llvm-nm"
done
printf '%s\n' 'Pkg.Revision = 27.1.12297006' > "$fake_ndk/source.properties"
export ANDROID_NDK_ROOT="$fake_ndk"

alignment_fixture="$temporary_root/alignment-fixture"
mkdir -p "$alignment_fixture"
printf '%s\n' 'synthetic ELF fixture' > "$alignment_fixture/libfixture.so"
"$repository_root/scripts/libreoffice/verify-android-cokit-symbols.sh" \
  "$alignment_fixture/libfixture.so" >/dev/null
if NFV_FAKE_NM_DROP_PASSWORD_SYMBOL=1 \
  "$repository_root/scripts/libreoffice/verify-android-cokit-symbols.sh" \
  "$alignment_fixture/libfixture.so" >/dev/null 2>&1; then
  echo "Android COKit verifier accepted a library missing the password responder." >&2
  exit 1
fi
for host_tag in linux-x86_64 darwin-x86_64; do
  objdump="$fake_ndk/toolchains/llvm/prebuilt/$host_tag/bin/llvm-objdump"
  printf '%s\n' \
    '#!/usr/bin/env bash' \
    'printf "%s\\n" "    LOAD off 0x000000 align 2**12"' > "$objdump"
done
"$repository_root/scripts/libreoffice/verify-android-alignment.sh" \
  "$alignment_fixture" armeabi-v7a >/dev/null
if "$repository_root/scripts/libreoffice/verify-android-alignment.sh" \
  "$alignment_fixture" arm64-v8a >/dev/null 2>&1; then
  echo "Android alignment verifier accepted 4 KB ELF segments for a 64-bit ABI." >&2
  exit 1
fi
for host_tag in linux-x86_64 darwin-x86_64; do
  objdump="$fake_ndk/toolchains/llvm/prebuilt/$host_tag/bin/llvm-objdump"
  printf '%s\n' \
    '#!/usr/bin/env bash' \
    'printf "%s\\n" "    LOAD off 0x000000 align 2**14" "    LOAD off 0x004000 align malformed"' > "$objdump"
done
for android_abi in arm64-v8a armeabi-v7a; do
  if "$repository_root/scripts/libreoffice/verify-android-alignment.sh" \
    "$alignment_fixture" "$android_abi" >/dev/null 2>&1; then
    echo "Android alignment verifier accepted an unparseable LOAD alignment for $android_abi." >&2
    exit 1
  fi
done
for host_tag in linux-x86_64 darwin-x86_64; do
  objdump="$fake_ndk/toolchains/llvm/prebuilt/$host_tag/bin/llvm-objdump"
  printf '%s\n' \
    '#!/usr/bin/env bash' \
    'printf "%s\\n" "    LOAD off 0x000000 align 2**14"' > "$objdump"
done

make_android_partial() {
  local runtime=$1
  local abi=$2
  local ndk_revision=${3:-27.1.12297006}
  mkdir -p \
    "$runtime/include/COKit" \
    "$runtime/jniLibs/$abi" \
    "$runtime/assets/program" \
    "$runtime/assets/share/registry" \
    "$runtime/assets/unpack/etc/fonts" \
    "$runtime/assets/nitro-file-viewer" \
    "$runtime/abis" \
    "$runtime/notices"
  printf '%s\n' 'COKit header' > "$runtime/include/COKit/COKit.hxx"
  printf '%s\n' 'COKit init header' > "$runtime/include/COKit/COKitInit.h"
  printf '%s\n' 'COKit import-budget header' > "$runtime/include/COKit/COKitImportBudget.h"
  printf '%s\n' 'synthetic ELF fixture' > "$runtime/jniLibs/$abi/liblo-native-code.so"
  printf '%s\n' 'bootstrap' > "$runtime/assets/program/bootstraprc"
  printf '%s\n' 'services' > "$runtime/assets/program/services.rdb"
  printf '%s\n' 'registry' > "$runtime/assets/share/registry/main.xcd"
  printf '%s\n' '<!-- interface-local-resource-path fixture -->' '<interface/>' > "$runtime/assets/fixture.ui"
  printf '%s\n' 'fonts' > "$runtime/assets/unpack/etc/fonts/fonts.conf"
  printf '%s\n' 'licence asset' > "$runtime/assets/license.html"
  printf '%s\n' 'notice asset' > "$runtime/assets/notice.txt"
  printf '%s\n' \
    "ENGINE_REPOSITORY=$ENGINE_REPOSITORY" \
    "ENGINE_REVISION=$ENGINE_REVISION" \
    "CURL_VERSION=$CURL_VERSION" \
    "SECURITY_PATCH_SHA256=$SECURITY_PATCH_SHA256" \
    "ANDROID_COMPAT_PATCH_SHA256=$ANDROID_COMPAT_PATCH_SHA256" \
    "ANDROID_PACKAGING_PATCH_SET_SHA256=$ANDROID_PACKAGING_PATCH_SET_SHA256" \
    "ANDROID_PACKAGING_NDK_REVISION=$ANDROID_PACKAGING_NDK_REVISION" \
    "ANDROID_SOURCE_PROJECTION_PATCH_SET_SHA256=$ANDROID_SOURCE_PROJECTION_PATCH_SET_SHA256" \
    "ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256=$ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256" > "$runtime/engine-metadata.env"
  cp "$runtime/engine-metadata.env" \
    "$runtime/assets/nitro-file-viewer/engine-metadata.env"
  printf '%s\n' \
    "ENGINE_REVISION=$ENGINE_REVISION" \
    "CURL_VERSION=$CURL_VERSION" \
    "SECURITY_PATCH_SHA256=$SECURITY_PATCH_SHA256" \
    "ANDROID_COMPAT_PATCH_SHA256=$ANDROID_COMPAT_PATCH_SHA256" \
    "ANDROID_PACKAGING_PATCH_SET_SHA256=$ANDROID_PACKAGING_PATCH_SET_SHA256" \
    "ANDROID_PACKAGING_NDK_REVISION=$ANDROID_PACKAGING_NDK_REVISION" \
    "ANDROID_SOURCE_PROJECTION_PATCH_SET_SHA256=$ANDROID_SOURCE_PROJECTION_PATCH_SET_SHA256" \
    "ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256=$ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256" \
    "ANDROID_ABI=$abi" \
    'ANDROID_NDK_ARCHIVE_NAME=android-ndk-r27b-linux.zip' \
    'ANDROID_NDK_ARCHIVE_URL=https://dl.google.com/android/repository/android-ndk-r27b-linux.zip' \
    'ANDROID_NDK_ARCHIVE_BYTES=663976775' \
    'ANDROID_NDK_ARCHIVE_SHA1=6fc476b2e57d7c01ac0c95817746b927035b9749' \
    'ANDROID_NDK_ARCHIVE_SHA256=33e16af1a6bbabe12cad54b2117085c07eab7e4fa67cdd831805f0e94fd826c1' \
    "ANDROID_NDK_REVISION=$ndk_revision" > "$runtime/abis/$abi.env"
  printf '%s\n' 'copying' > "$runtime/notices/LibreOffice-COPYING.txt"
  printf '%s\n' 'licence' > "$runtime/notices/LibreOffice-LICENSE.txt"
  printf '%s\n' 'notice' > "$runtime/notices/LibreOffice-NOTICE.txt"
  printf '%s\n' 'licence html' > "$runtime/notices/LibreOffice-LICENSE.html"
  node "$repository_root/tests/helpers/write-source-link-fixture.mjs" "$runtime" "$abi"
}

partial_arm64="$temporary_root/android-arm64"
partial_x86_64="$temporary_root/android-x86_64"
merged_android="$temporary_root/android-merged"
make_android_partial "$partial_arm64" arm64-v8a
make_android_partial "$partial_x86_64" x86_64
"$repository_root/scripts/libreoffice/merge-android-runtimes.sh" \
  "$merged_android" "$partial_arm64" "$partial_x86_64" >/dev/null
for merged_item in \
  "$merged_android/jniLibs/arm64-v8a/liblo-native-code.so" \
  "$merged_android/jniLibs/x86_64/liblo-native-code.so" \
  "$merged_android/abis/arm64-v8a.env" \
  "$merged_android/abis/x86_64.env" \
  "$merged_android/source-link/arm64-v8a.cdx.json" \
  "$merged_android/source-link/x86_64.cdx.json" \
  "${merged_android}.cdx.json"; do
  if [[ ! -s "$merged_item" ]]; then
    echo "Android runtime merger omitted: $merged_item" >&2
    exit 1
  fi
done
if ! rg -Fq 'android-arm64-v8a+x86_64' "${merged_android}.cdx.json" ||
   ! rg -Fq 'nitro-file-viewer:android-ndk-revision' "${merged_android}.cdx.json"; then
  echo "Merged Android runtime SBOM is missing ABI or NDK provenance." >&2
  exit 1
fi

partial_tampered_native="$temporary_root/android-tampered-native"
make_android_partial "$partial_tampered_native" x86
printf '%s\n' 'tampered after source-link generation' >> \
  "$partial_tampered_native/jniLibs/x86/liblo-native-code.so"
if "$repository_root/scripts/libreoffice/verify-assembled-android-runtime.sh" \
  "$partial_tampered_native" x86 >/dev/null 2>&1; then
  echo "Android runtime verifier accepted a binary changed after source-link generation." >&2
  exit 1
fi

if "$repository_root/scripts/libreoffice/merge-android-runtimes.sh" \
  "$temporary_root/android-duplicate" "$partial_arm64" "$partial_arm64" \
  >/dev/null 2>&1; then
  echo "Android runtime merger accepted a duplicate ABI." >&2
  exit 1
fi

partial_mismatch="$temporary_root/android-mismatch"
make_android_partial "$partial_mismatch" armeabi-v7a
printf '%s\n' 'different registry' > "$partial_mismatch/assets/share/registry/main.xcd"
if "$repository_root/scripts/libreoffice/merge-android-runtimes.sh" \
  "$temporary_root/android-shared-mismatch" "$partial_arm64" "$partial_mismatch" \
  >/dev/null 2>&1; then
  echo "Android runtime merger accepted different shared assets." >&2
  exit 1
fi

partial_semantic_arm64="$temporary_root/android-semantic-arm64"
partial_semantic_armv7="$temporary_root/android-semantic-armv7"
semantic_merged="$temporary_root/android-semantic-merged"
semantic_zip_source="$temporary_root/android-semantic-icon.txt"
make_android_partial "$partial_semantic_arm64" arm64-v8a
make_android_partial "$partial_semantic_armv7" armeabi-v7a
mkdir -p \
  "$partial_semantic_arm64/assets/share/config" \
  "$partial_semantic_armv7/assets/share/config"
printf '%s\n' 'icon payload' > "$semantic_zip_source"
touch -t 202001010000 "$semantic_zip_source"
zip -j -q -X \
  "$partial_semantic_arm64/assets/share/config/images_colibre.zip" \
  "$semantic_zip_source"
touch -t 202101010000 "$semantic_zip_source"
zip -j -q -X \
  "$partial_semantic_armv7/assets/share/config/images_colibre.zip" \
  "$semantic_zip_source"
printf '%s\n' \
  '<oor:data xmlns:oor="http://openoffice.org/2001/registry">' \
  '</oor:data>' > "$partial_semantic_arm64/assets/share/registry/main.xcd"
printf '%s\n' \
  '<oor:data xmlns:oor="http://openoffice.org/2001/registry">' \
  '<oor:component-data xmlns:install="http://openoffice.org/2004/installation" oor:name="Common" oor:package="org.openoffice.Office"/>' \
  '</oor:data>' > "$partial_semantic_armv7/assets/share/registry/main.xcd"
if cmp -s \
  "$partial_semantic_arm64/assets/share/config/images_colibre.zip" \
  "$partial_semantic_armv7/assets/share/config/images_colibre.zip"; then
  echo "Semantic ZIP fixture did not vary its container metadata." >&2
  exit 1
fi
"$repository_root/scripts/libreoffice/merge-android-runtimes.sh" \
  "$semantic_merged" "$partial_semantic_arm64" "$partial_semantic_armv7" >/dev/null
if ! cmp -s \
  "$semantic_merged/assets/share/config/images_colibre.zip" \
  "$partial_semantic_arm64/assets/share/config/images_colibre.zip"; then
  echo "Android runtime merger did not preserve the canonical first shared asset tree." >&2
  exit 1
fi

partial_zip_mismatch="$temporary_root/android-zip-mismatch"
make_android_partial "$partial_zip_mismatch" x86
mkdir -p "$partial_zip_mismatch/assets/share/config"
printf '%s\n' 'different icon payload' > "$semantic_zip_source"
zip -j -q -X \
  "$partial_zip_mismatch/assets/share/config/images_colibre.zip" \
  "$semantic_zip_source"
cp "$partial_semantic_arm64/assets/share/registry/main.xcd" \
  "$partial_zip_mismatch/assets/share/registry/main.xcd"
if "$repository_root/scripts/libreoffice/merge-android-runtimes.sh" \
  "$temporary_root/android-zip-mismatch-output" \
  "$partial_semantic_arm64" "$partial_zip_mismatch" >/dev/null 2>&1; then
  echo "Android runtime merger accepted a different Colibre archive payload." >&2
  exit 1
fi

partial_stale_ndk="$temporary_root/android-stale-ndk"
make_android_partial "$partial_stale_ndk" x86 29.0.14206865
if "$repository_root/scripts/libreoffice/verify-assembled-android-runtime.sh" \
  "$partial_stale_ndk" x86 >/dev/null 2>&1; then
  echo "Android runtime verifier accepted stale NDK provenance." >&2
  exit 1
fi

partial_tampered_ndk_archive="$temporary_root/android-tampered-ndk-archive"
make_android_partial "$partial_tampered_ndk_archive" x86
sed -i.bak \
  's/^ANDROID_NDK_ARCHIVE_SHA256=.*/ANDROID_NDK_ARCHIVE_SHA256=0000000000000000000000000000000000000000000000000000000000000000/' \
  "$partial_tampered_ndk_archive/abis/x86.env"
rm "$partial_tampered_ndk_archive/abis/x86.env.bak"
if "$repository_root/scripts/libreoffice/verify-assembled-android-runtime.sh" \
  "$partial_tampered_ndk_archive" x86 >/dev/null 2>&1; then
  echo "Android runtime verifier accepted a tampered NDK archive digest." >&2
  exit 1
fi

partial_mixed_ndk="$temporary_root/android-mixed-ndk"
make_android_partial "$partial_mixed_ndk" armeabi-v7a 28.0.13004108
if "$repository_root/scripts/libreoffice/merge-android-runtimes.sh" \
  "$temporary_root/android-mixed-output" "$partial_arm64" "$partial_mixed_ndk" \
  >/dev/null 2>&1; then
  echo "Android runtime merger accepted different NDK revisions." >&2
  exit 1
fi
if [[ -e "$temporary_root/android-mixed-output" ||
      -e "$temporary_root/android-mixed-output.cdx.json" ]]; then
  echo "Failed Android runtime merge left a publishable output behind." >&2
  exit 1
fi

partial_armv7="$temporary_root/android-armv7"
partial_x86="$temporary_root/android-x86"
release_runtime="$temporary_root/android-release-runtime"
make_android_partial "$partial_armv7" armeabi-v7a
make_android_partial "$partial_x86" x86
"$repository_root/scripts/libreoffice/merge-android-runtimes.sh" \
  "$release_runtime" \
  "$partial_arm64" "$partial_armv7" "$partial_x86_64" "$partial_x86" >/dev/null

maven_repository_one="$temporary_root/maven-one"
maven_repository_two="$temporary_root/maven-two"
runtime_version=1.0.0-rc.1
"$repository_root/scripts/libreoffice/package-android-runtime-aar.sh" \
  "$release_runtime" "$maven_repository_one" "$runtime_version" >/dev/null
"$repository_root/scripts/libreoffice/package-android-runtime-aar.sh" \
  "$release_runtime" "$maven_repository_two" "$runtime_version" >/dev/null
# shellcheck source=/dev/null
. "$repository_root/third_party/libreoffice/distribution.env"
group_path=${ANDROID_RUNTIME_GROUP//./\/}
artifact_relative="$group_path/$ANDROID_RUNTIME_ARTIFACT/$runtime_version"
aar_name="$ANDROID_RUNTIME_ARTIFACT-$runtime_version.aar"
aar_one="$maven_repository_one/$artifact_relative/$aar_name"
aar_two="$maven_repository_two/$artifact_relative/$aar_name"
"$repository_root/scripts/libreoffice/verify-android-runtime-aar.sh" \
  "$aar_one" "$runtime_version" >/dev/null
sensitive_aar_root="$temporary_root/android-sensitive-aar"
sensitive_aar="$temporary_root/android-sensitive.aar"
mkdir -p "$sensitive_aar_root"
unzip -q "$aar_one" -d "$sensitive_aar_root"
printf 'ghp_%036d\n' 0 >> \
  "$sensitive_aar_root/assets/nitro-file-viewer/notices/LibreOffice-NOTICE.txt"
(cd "$sensitive_aar_root" && zip -q -X -r "$sensitive_aar" .)
if "$repository_root/scripts/libreoffice/verify-android-runtime-aar.sh" \
  "$sensitive_aar" "$runtime_version" >/dev/null 2>&1; then
  echo "Android runtime AAR verifier accepted embedded credential material." >&2
  exit 1
fi
printf '%s\n' '-----BEGIN PRIVATE KEY-----' > \
  "$sensitive_aar_root/assets/nitro-file-viewer/notices/LibreOffice-NOTICE.txt"
private_key_marker_aar="$temporary_root/android-private-key-marker.aar"
(cd "$sensitive_aar_root" && zip -q -X -r "$private_key_marker_aar" .)
if ! "$repository_root/scripts/libreoffice/verify-android-runtime-aar.sh" \
  "$private_key_marker_aar" "$runtime_version" >/dev/null; then
  echo "Android runtime AAR verifier rejected an isolated parser marker." >&2
  exit 1
fi
printf '%s\n' \
  '-----BEGIN PRIVATE KEY-----' \
  'QUJDREVGR0g=' \
  '-----END PRIVATE KEY-----' > \
  "$sensitive_aar_root/assets/nitro-file-viewer/notices/LibreOffice-NOTICE.txt"
private_key_aar="$temporary_root/android-private-key.aar"
(cd "$sensitive_aar_root" && zip -q -X -r "$private_key_aar" .)
if "$repository_root/scripts/libreoffice/verify-android-runtime-aar.sh" \
  "$private_key_aar" "$runtime_version" >/dev/null 2>&1; then
  echo "Android runtime AAR verifier accepted a complete private key block." >&2
  exit 1
fi
symlink_aar_root="$temporary_root/android-symlink-aar"
symlink_aar="$temporary_root/android-symlink.aar"
mkdir -p "$symlink_aar_root"
unzip -q "$aar_one" -d "$symlink_aar_root"
ln -s LibreOffice-NOTICE.txt \
  "$symlink_aar_root/assets/nitro-file-viewer/notices/synthetic-link"
(cd "$symlink_aar_root" && zip -q -X -y -r "$symlink_aar" .)
symlink_aar_log="$temporary_root/android-symlink.log"
if "$repository_root/scripts/libreoffice/verify-android-runtime-aar.sh" \
  "$symlink_aar" "$runtime_version" >"$symlink_aar_log" 2>&1; then
  echo "Android runtime AAR verifier accepted a symbolic link." >&2
  exit 1
fi
if ! rg -Fq 'contains a symbolic link' "$symlink_aar_log"; then
  echo "Android runtime AAR verifier failed before its pre-extraction symlink gate." >&2
  exit 1
fi
unlink "$symlink_aar_root/assets/nitro-file-viewer/notices/synthetic-link"
case_aar="$temporary_root/android-case-collision.aar"
python3 - "$aar_one" "$case_aar" <<'PY'
import shutil
import sys
import zipfile

source, target = sys.argv[1:]
original = 'assets/nitro-file-viewer/notices/LibreOffice-NOTICE.txt'
collision = 'assets/nitro-file-viewer/notices/LibreOffice-NOTICE.TXT'
shutil.copyfile(source, target)
with zipfile.ZipFile(target, 'a') as archive:
    archive.writestr(collision, archive.read(original))
PY
case_aar_log="$temporary_root/android-case-collision.log"
if "$repository_root/scripts/libreoffice/verify-android-runtime-aar.sh" \
  "$case_aar" "$runtime_version" >"$case_aar_log" 2>&1; then
  echo "Android runtime AAR verifier accepted case-colliding entries." >&2
  exit 1
fi
if ! rg -Fq 'case-colliding ZIP entries' "$case_aar_log"; then
  echo "Android runtime AAR verifier failed before its case-collision gate." >&2
  exit 1
fi
if ! unzip -p "$aar_one" prefab/prefab.json | rg -Fq '"version": "1.0.0"'; then
  echo "Android runtime AAR did not map its prerelease to a CMake-compatible Prefab version." >&2
  exit 1
fi
for abi in arm64-v8a armeabi-v7a x86_64 x86; do
  if ! unzip -Z1 "$aar_one" | \
    rg -Fxq "assets/nitro-file-viewer/source-link/$abi.cdx.json"; then
    echo "Android runtime AAR omitted source-link evidence for $abi." >&2
    exit 1
  fi
done
if ! cmp -s "$aar_one" "$aar_two"; then
  echo "Identical Android runtime inputs did not produce a reproducible AAR." >&2
  exit 1
fi

# Standalone Maven recipients must get the source statement and supplements.
# The shipped inventory must describe the sanitised UI, even on a fresh stage.
"$repository_root/scripts/libreoffice/package-android-runtime-aar.sh" \
  "$release_runtime" "$maven_repository_one" 1.0.1 >/dev/null
split_runtime="$maven_repository_one/$group_path/$ANDROID_RUNTIME_ARTIFACT/1.0.1/$ANDROID_RUNTIME_ARTIFACT-1.0.1"
python3 - "$repository_root" "$aar_one" "$split_runtime" <<'PY'
import hashlib
import json
import sys
from pathlib import Path
from zipfile import ZipFile

root, legacy, stem = sys.argv[1:]
third_party = Path(root) / 'third_party'
notices = 'assets/nitro-file-viewer/notices/'
with ZipFile(legacy) as archive:
    assert notices + 'SOURCE-AVAILABILITY.txt' not in archive.namelist()
with ZipFile(stem + '.aar') as archive:
    files = {'notices/SOURCE-AVAILABILITY.txt': third_party / 'notices/SOURCE-AVAILABILITY.txt'}
    supplements = list((third_party / 'libreoffice/notices').glob('LibreOffice-*-LICENSE.txt'))
    assert len(supplements) == 7
    supplements.append(third_party / 'notices/Android-NDK-r27b-libcxx-LICENSE.txt')
    files.update(('notices/supplemental/' + path.name, path) for path in supplements)
    inventory = json.loads(Path(stem + '-sbom.cdx.json').read_bytes())
    hashes = {row['name']: row['hashes'][0]['content'] for row in inventory['components']}
    for name, path in files.items():
        data = archive.read('assets/nitro-file-viewer/' + name)
        assert data == path.read_bytes() and data, name
        assert hashes[name] == hashlib.sha256(data).hexdigest(), name
    ui = archive.read('assets/fixture.ui')
    assert ui == b'<interface/>\n'
    assert hashes['assets/fixture.ui'] == hashlib.sha256(ui).hexdigest()
PY

for staged_file in \
  "$aar_one" \
  "$maven_repository_one/$artifact_relative/$ANDROID_RUNTIME_ARTIFACT-$runtime_version.pom" \
  "$maven_repository_one/$artifact_relative/$ANDROID_RUNTIME_ARTIFACT-$runtime_version.module" \
  "$maven_repository_one/$artifact_relative/$ANDROID_RUNTIME_ARTIFACT-$runtime_version-sbom.cdx.json" \
  "$maven_repository_one/$artifact_relative/$ANDROID_RUNTIME_ARTIFACT-$runtime_version-provenance.json" \
  "$maven_repository_one/$artifact_relative/checksums.sha256"; do
  if [[ ! -s "$staged_file" ]]; then
    echo "Android Maven staging omitted: $staged_file" >&2
    exit 1
  fi
done
android_provenance="$maven_repository_one/$artifact_relative/$ANDROID_RUNTIME_ARTIFACT-$runtime_version-provenance.json"
if ! rg -Fq "\"androidCompatPatchSha256\": \"$ANDROID_COMPAT_PATCH_SHA256\"" \
  "$android_provenance"; then
  echo "Android Maven provenance omitted the compatibility patch pin." >&2
  exit 1
fi
if ! rg -Fq "\"androidPackagingPatchSetSha256\": \"$ANDROID_PACKAGING_PATCH_SET_SHA256\"" \
  "$android_provenance"; then
  echo "Android Maven provenance omitted the packaging patch-set pin." >&2
  exit 1
fi
if ! rg -Fq "\"androidPackagingNdkRevision\": \"$ANDROID_PACKAGING_NDK_REVISION\"" \
  "$android_provenance"; then
  echo "Android Maven provenance omitted the packaging NDK pin." >&2
  exit 1
fi
android_sbom="$maven_repository_one/$artifact_relative/$ANDROID_RUNTIME_ARTIFACT-$runtime_version-sbom.cdx.json"
node "$repository_root/scripts/libreoffice/verify-android-maven-attestation.mjs" \
  --aar "$aar_one" \
  --sbom "$android_sbom" \
  --provenance "$android_provenance" \
  --version "$runtime_version" >/dev/null

rewrite_staged_android_checksums() {
  local staged_directory=$1
  local artifact_stem="$ANDROID_RUNTIME_ARTIFACT-$runtime_version"
  local checksum_manifest="$staged_directory/checksums.sha256"
  : > "$checksum_manifest"
  for staged_name in \
    "$artifact_stem.aar" \
    "$artifact_stem.pom" \
    "$artifact_stem.module" \
    "$artifact_stem-sbom.cdx.json" \
    "$artifact_stem-provenance.json"; do
    staged_digest=$(shasum -a 256 "$staged_directory/$staged_name" |
      sed 's/[[:space:]].*$//')
    printf '%s\n' "$staged_digest" > "$staged_directory/$staged_name.sha256"
    printf '%s  %s\n' "$staged_digest" "$staged_name" >> "$checksum_manifest"
  done
}

tampered_sbom_directory="$temporary_root/maven-tampered-sbom"
cp -R "$maven_repository_one/$artifact_relative" "$tampered_sbom_directory"
tampered_sbom="$tampered_sbom_directory/$ANDROID_RUNTIME_ARTIFACT-$runtime_version-sbom.cdx.json"
sed 's/nitro-file-viewer:file-inventory-completeness/nitro-file-viewer:file-inventory-tampered/' \
  "$tampered_sbom" > "$tampered_sbom.tmp"
mv "$tampered_sbom.tmp" "$tampered_sbom"
rewrite_staged_android_checksums "$tampered_sbom_directory"
if node "$repository_root/scripts/libreoffice/verify-android-maven-attestation.mjs" \
  --aar "$tampered_sbom_directory/$ANDROID_RUNTIME_ARTIFACT-$runtime_version.aar" \
  --sbom "$tampered_sbom" \
  --provenance "$tampered_sbom_directory/$ANDROID_RUNTIME_ARTIFACT-$runtime_version-provenance.json" \
  --version "$runtime_version" >/dev/null 2>&1; then
  echo "Android Maven verifier accepted a self-consistently rehashed stale runtime SBOM." >&2
  exit 1
fi

tampered_provenance_directory="$temporary_root/maven-tampered-provenance"
cp -R "$maven_repository_one/$artifact_relative" "$tampered_provenance_directory"
tampered_provenance="$tampered_provenance_directory/$ANDROID_RUNTIME_ARTIFACT-$runtime_version-provenance.json"
sed 's/"androidPackagingNdkRevision": "27.1.12297006"/"androidPackagingNdkRevision": "29.0.14206865"/' \
  "$tampered_provenance" > "$tampered_provenance.tmp"
mv "$tampered_provenance.tmp" "$tampered_provenance"
rewrite_staged_android_checksums "$tampered_provenance_directory"
if node "$repository_root/scripts/libreoffice/verify-android-maven-attestation.mjs" \
  --aar "$tampered_provenance_directory/$ANDROID_RUNTIME_ARTIFACT-$runtime_version.aar" \
  --sbom "$tampered_provenance_directory/$ANDROID_RUNTIME_ARTIFACT-$runtime_version-sbom.cdx.json" \
  --provenance "$tampered_provenance" \
  --version "$runtime_version" >/dev/null 2>&1; then
  echo "Android Maven verifier accepted self-consistently rehashed stale provenance." >&2
  exit 1
fi
if [[ -e "$maven_repository_one/$artifact_relative/aar" ]]; then
  echo "Android Maven staging leaked its unpacked AAR workspace." >&2
  exit 1
fi
legacy_signer_help=$(
  "$repository_root/scripts/libreoffice/package-maven-central-bundle.sh" --help
)
if [[ "$legacy_signer_help" != *'RETIRED:'* ||
      "$legacy_signer_help" != *'sign-prepared-central-bundle.mjs'* ]]; then
  echo "Retired Maven signer help does not redirect to the shared signer." >&2
  exit 1
fi
if NFV_MAVEN_GPG_KEY_ID='AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' \
  NFV_CORRESPONDING_SOURCE_URL='https://example.invalid/source.tar.gz' \
  "$repository_root/scripts/libreoffice/package-maven-central-bundle.sh" \
  "$maven_repository_one" "$runtime_version" \
  "$temporary_root/legacy-signed-central-bundle.zip" >/dev/null 2>&1; then
  echo "Retired Maven signer accepted a configured signing identity." >&2
  exit 1
fi
if [[ -e "$temporary_root/legacy-signed-central-bundle.zip" ||
      -e "$temporary_root/legacy-signed-central-bundle.zip.sha256" ]]; then
  echo "Retired Maven signer left a publishable output behind." >&2
  exit 1
fi

if [[ "${NFV_TEST_MAVEN_SIGNING:-0}" == 1 ]]; then
  echo "NFV_TEST_MAVEN_SIGNING is retired; shared-signer GPG coverage runs in maven_central_authorized_signing.test.mjs."
fi

bash -n "$repository_root/tests/ios_simulator_tooling_test.sh"
bash "$repository_root/tests/ios_simulator_tooling_test.sh"
bash "$repository_root/tests/ios_simulator_ssd_floor_test.sh"

echo "LibreOffice tooling guard tests passed"
