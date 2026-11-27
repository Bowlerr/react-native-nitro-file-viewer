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

if [[ -z "$checkout_dir" || $# -ne 1 ]]; then
  echo "usage: $0 [--verify-only] /absolute/path/to/collabora-office" >&2
  exit 64
fi
if [[ "$checkout_dir" != /* ]]; then
  echo "checkout path must be absolute" >&2
  exit 64
fi

afdko_makefile="$checkout_dir/engine/external/afdko/UnpackedTarball_afdko.mk"
boost_makefile="$checkout_dir/engine/external/boost/UnpackedTarball_boost.mk"
fontconfig_makefile="$checkout_dir/engine/external/fontconfig/UnpackedTarball_fontconfig.mk"
fontconfig_patch="$checkout_dir/engine/external/fontconfig/use-selected-gperf-for-type-probe.patch.1"
nss_makefile="$checkout_dir/engine/external/nss/UnpackedTarball_nss.mk"
pack_images_script="$checkout_dir/engine/solenv/bin/pack_images.py"
android_distro_config="$checkout_dir/engine/distro-configs/CPAndroidCommon.conf"
svl_makefile="$checkout_dir/engine/svl/Library_svl.mk"
svl_crypto_source="$checkout_dir/engine/svl/source/crypto/cryptosign.cxx"
uui_makefile="$checkout_dir/engine/uui/Library_uui.mk"
uui_auth_source="$checkout_dir/engine/uui/source/iahndl-authentication.cxx"
configure_source="$checkout_dir/engine/configure.ac"
android_bootstrap_makefile="$checkout_dir/engine/android/Bootstrap/Makefile.shared"
if [[ ! -f "$afdko_makefile" || ! -f "$boost_makefile" ||
      ! -f "$fontconfig_makefile" ||
      ! -f "$nss_makefile" || ! -f "$pack_images_script" ||
      ! -f "$android_distro_config" || ! -f "$svl_makefile" ||
      ! -f "$svl_crypto_source" || ! -f "$uui_makefile" ||
      ! -f "$uui_auth_source" || ! -f "$configure_source" ||
      ! -f "$android_bootstrap_makefile" ]]; then
  echo "not a Collabora monorepo checkout: $checkout_dir" >&2
  exit 66
fi

compatibility_root="$repository_root/third_party/libreoffice"
manifest_file="$compatibility_root/android-compatibility-patches.sha256"
if [[ ! -f "$manifest_file" ]]; then
  echo "required Android compatibility manifest is missing: $manifest_file" >&2
  exit 66
fi
patch_files=()
while read -r _ compatibility_patch_path trailing; do
  if [[ -z "$compatibility_patch_path" || -n "${trailing:-}" ]]; then
    echo "invalid Android compatibility manifest entry" >&2
    exit 65
  fi
  patch_files+=("$compatibility_root/$compatibility_patch_path")
done < "$manifest_file"
if [[ ${#patch_files[@]} -eq 0 ]]; then
  echo "Android compatibility manifest is empty" >&2
  exit 65
fi
for patch_file in "${patch_files[@]}"; do
  if [[ ! -f "$patch_file" ]]; then
    echo "required Android compatibility patch is missing: $patch_file" >&2
    exit 66
  fi
done

# shellcheck source=/dev/null
. "$repository_root/third_party/libreoffice/revision.env"
actual_manifest_sha=$(shasum -a 256 "$manifest_file" | sed 's/[[:space:]].*$//')
if [[ "$actual_manifest_sha" != "$ANDROID_COMPAT_PATCH_SHA256" ]]; then
  echo "Android compatibility patch-set checksum mismatch; refusing to modify the engine" >&2
  exit 65
fi
if ! (cd "$compatibility_root" &&
      shasum -a 256 -c "$(basename -- "$manifest_file")" >/dev/null); then
  echo "Android compatibility patch checksum mismatch; refusing to modify the engine" >&2
  exit 65
fi
if [[ "$mode" == apply ]]; then
  for patch_file in "${patch_files[@]}"; do
    patch_name=$(basename -- "$patch_file")
    if [[ "$patch_name" == 0008-android-build-without-curl.patch ]] &&
       rg -Fq '$(if $(ENABLE_CURL),curl)' "$svl_makefile" &&
       rg -Fq '$(if $(ENABLE_CURL),$(eval $(call gb_Library_use_external,uui,curl)))' "$uui_makefile" &&
       rg -Fq '#if USE_CRYPTO_NSS && HAVE_FEATURE_CURL' "$svl_crypto_source" &&
       rg -Fq '#if HAVE_FEATURE_CURL' "$uui_auth_source"; then
      echo "LibreOffice Android compatibility patch is already applied: $patch_name"
    elif [[ "$patch_name" == 0012-android-reproducible-build-metadata.patch ]] &&
         rg -Fq 'external/nss/nspr-source-date-epoch.patch.1' "$nss_makefile" &&
         rg -Fq 'SH_NOW = $(SOURCE_DATE_EPOCH)000000' \
           "$checkout_dir/engine/external/nss/nspr-source-date-epoch.patch.1" &&
         rg -Fq 'os.utime(path, (source_date_epoch, source_date_epoch))' \
           "$pack_images_script"; then
      echo "LibreOffice Android compatibility patch is already applied: $patch_name"
    elif git -C "$checkout_dir" apply --reverse --check "$patch_file" >/dev/null 2>&1; then
      echo "LibreOffice Android compatibility patch is already applied: $patch_name"
    elif git -C "$checkout_dir" apply --check "$patch_file"; then
      git -C "$checkout_dir" apply "$patch_file"
      echo "Applied LibreOffice Android compatibility patch: $patch_name"
    else
      echo "Android compatibility patch does not apply cleanly to the pinned engine: $patch_name" >&2
      exit 65
    fi
  done
fi

rg -Fq 'external/afdko/android-stdint.patch.1' "$afdko_makefile"
rg -Fq '#include <stdint.h>' "$checkout_dir/engine/external/afdko/android-stdint.patch.1"
rg -Fq 'boost.android-x86_64-ieee128-long-double.patch.0' "$boost_makefile"
rg -Fq '#elif LDBL_MANT_DIG == 64' \
  "$checkout_dir/engine/external/boost/boost.android-x86_64-ieee128-long-double.patch.0"
if [[ ! -f "$fontconfig_patch" ]] ||
   ! rg -Fq 'external/fontconfig/use-selected-gperf-for-type-probe.patch.1' "$fontconfig_makefile" ||
   ! rg -Fq '"$GPERF" -L ANSI-C' "$fontconfig_patch"; then
  echo "Android fontconfig selected-gperf compatibility patch is missing" >&2
  exit 65
fi
rg -Fq 'external/nss/nspr-source-date-epoch.patch.1' "$nss_makefile"
rg -Fq 'SH_NOW = $(SOURCE_DATE_EPOCH)000000' \
  "$checkout_dir/engine/external/nss/nspr-source-date-epoch.patch.1"
rg -Fq 'external/nss/nss-android-16kb-page-size.patch.1' "$nss_makefile"
rg -Fq \
  'DSO_LDOPTS += -Wl,-z,max-page-size=16384 -Wl,-z,common-page-size=16384' \
  "$checkout_dir/engine/external/nss/nss-android-16kb-page-size.patch.1"
rg -Fq \
  '$(OBJLOCAL)/liblo-native-code.so : native-code.cxx $(ALL_STATIC_LIBS) $(SRCDIR)/android/Bootstrap/Makefile.shared' \
  "$android_bootstrap_makefile"
rg -Fq '$(CXX) $(LDFLAGS) -Wl,--build-id=sha1' \
  "$android_bootstrap_makefile"
rg -Fq "os.utime(path, (source_date_epoch, source_date_epoch))" \
  "$pack_images_script"
if rg -Fq 'SRC_ROOT "/icon-themes/' \
  "$checkout_dir/engine/vcl/source/image/ImplImageTree.cxx" &&
  ! rg -Fq '#if !defined(ANDROID) && !defined(IOS)' \
    "$checkout_dir/engine/vcl/source/image/ImplImageTree.cxx"; then
  echo "mobile VCL source-root path guard is missing" >&2
  exit 65
fi
for disabled_network_feature in \
  '--disable-curl' \
  '--disable-libcmis' \
  '--disable-sdremote' \
  '--without-webdav'; do
  if ! rg -Fxq -- "$disabled_network_feature" "$android_distro_config"; then
    echo "Android offline feature guard is missing: $disabled_network_feature" >&2
    exit 65
  fi
done
if ! rg -Fq '$(if $(ENABLE_CURL),curl)' "$svl_makefile" ||
   ! rg -Fq '$(if $(ENABLE_CURL),$(eval $(call gb_Library_use_external,uui,curl)))' "$uui_makefile" ||
   ! rg -Fq '#if USE_CRYPTO_NSS && HAVE_FEATURE_CURL' "$svl_crypto_source" ||
   ! rg -Fq '#if HAVE_FEATURE_CURL' "$uui_auth_source" ||
   ! rg -Fq '#if HAVE_FEATURE_CURL && !ENABLE_FUZZERS' \
     "$checkout_dir/engine/solenv/bin/native-code.py" ||
   ! rg -Fq 'if [ "$ENABLE_CURL" = "TRUE" ]; then' \
     "$checkout_dir/engine/bin/lo-all-static-libs"; then
  echo "Android no-curl build guards are missing" >&2
  exit 65
fi
if ! rg -Fq 'if test "$SYSTEM_ZXING" = TRUE; then' "$configure_source" ||
   ! rg -Fq 'AC_MSG_RESULT([yes (internal)])' "$configure_source"; then
  echo "deterministic bundled-ZXing configure guard is missing" >&2
  exit 65
fi

validation_root=$(mktemp -d "${TMPDIR:-/tmp}/nfv-android-compat-source.XXXXXX")
cleanup() {
  case "${validation_root:-}" in
    "${TMPDIR:-/tmp}"/nfv-android-compat-source.*) rm -rf -- "$validation_root" ;;
  esac
}
trap cleanup EXIT

expected_index="$validation_root/expected.index"
actual_index="$validation_root/actual.index"
GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" read-tree HEAD
for patch_file in "${patch_files[@]}"; do
  if ! GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" \
      apply --cached "$patch_file"; then
    echo "approved Android compatibility patch stack does not apply to the pinned source: $(basename -- "$patch_file")" >&2
    exit 65
  fi
done

patched_files=()
while IFS= read -r patched_file; do
  [[ -n "$patched_file" ]] && patched_files+=("$patched_file")
done < <(
  GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" \
    diff --cached --name-only --diff-filter=ACDMRTUXB
)
if [[ ${#patched_files[@]} -eq 0 ]]; then
  echo "approved Android compatibility patch stack changes no files" >&2
  exit 65
fi

expected_tree=$(GIT_INDEX_FILE="$expected_index" git -C "$checkout_dir" write-tree)
GIT_INDEX_FILE="$actual_index" git -C "$checkout_dir" read-tree HEAD
GIT_INDEX_FILE="$actual_index" git -C "$checkout_dir" \
  add -A -- "${patched_files[@]}"
actual_tree=$(GIT_INDEX_FILE="$actual_index" git -C "$checkout_dir" write-tree)
if [[ "$actual_tree" != "$expected_tree" ]]; then
  echo "source checkout does not exactly match the approved ordered Android compatibility patch stack" >&2
  exit 65
fi

echo "Android source exactly matches the approved ordered compatibility patch stack."
