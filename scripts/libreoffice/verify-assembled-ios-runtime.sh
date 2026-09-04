#!/usr/bin/env bash
set -euo pipefail

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
repository_root=$(CDPATH= cd -- "$script_dir/../.." && pwd -P)

runtime_dir=${1:-}
if [[ -z "$runtime_dir" || "$runtime_dir" != /* ]]; then
  echo "usage: $0 /absolute/path/to/assembled/ios-runtime" >&2
  exit 64
fi

required_paths=(
  "include/COKit/COKit.hxx"
  "include/COKit/COKitInit.h"
  "include/native-code.h"
  "include/config_features.h"
  "include/osl/detail/component-mapping.h"
  "resources/rc"
  "resources/ICU.dat"
  "resources/fundamentalrc"
  "resources/program/fundamentalrc"
  "resources/program/rc"
  "resources/program/bootstraprc"
  "resources/services.rdb"
  "resources/share/registry/main.xcd"
  "ios-all-static-libs.list"
  "engine-metadata.env"
  "source-link/ios-arm64.cdx.json"
  "notices/LibreOffice-COPYING.txt"
  "notices/LibreOffice-LICENSE.txt"
  "notices/LibreOffice-NOTICE.txt"
  "notices/LibreOffice-LICENSE.html"
)

missing=0
for relative_path in "${required_paths[@]}"; do
  if [[ ! -s "$runtime_dir/$relative_path" ]]; then
    echo "missing assembled iOS runtime item: $runtime_dir/$relative_path" >&2
    missing=$((missing + 1))
  fi
done

library_count=0
nss_dynamic_freebl_count=0
nss_static_init_count=0
nss_static_seed_count=0
while IFS= read -r library_relative || [[ -n "$library_relative" ]]; do
  [[ -z "$library_relative" ]] && continue
  library_count=$((library_count + 1))
  if [[ "$library_relative" != libraries/lib*.a ||
        "$library_relative" == *../* ||
        ! -s "$runtime_dir/$library_relative" ]]; then
    echo "invalid assembled iOS library path: $library_relative" >&2
    missing=$((missing + 1))
    continue
  fi
  library="$runtime_dir/$library_relative"
  case "$(basename -- "$library_relative")" in
    lib*-libfreebl.a)
      nss_dynamic_freebl_count=$((nss_dynamic_freebl_count + 1))
      ;;
    lib*-blinit.a)
      if xcrun nm -gU "$library" | grep -Eq '[[:space:]]T[[:space:]]_BL_Init$'; then
        nss_static_init_count=$((nss_static_init_count + 1))
      fi
      ;;
    lib*-seed.a)
      if xcrun nm -gU "$library" | grep -Eq '[[:space:]]T[[:space:]]_SEED_InitContext$'; then
        nss_static_seed_count=$((nss_static_seed_count + 1))
      fi
      ;;
  esac
done < "$runtime_dir/ios-all-static-libs.list"

if (( library_count == 0 )); then
  echo "assembled iOS static-library list is empty" >&2
  missing=$((missing + 1))
fi
if (( nss_dynamic_freebl_count != 0 || nss_static_init_count != 1 ||
      nss_static_seed_count != 1 )); then
  echo "assembled iOS runtime has an unsafe NSS freebl static-link layout" >&2
  missing=$((missing + 1))
fi
if (( missing > 0 )); then
  echo "$missing assembled iOS runtime items are missing or invalid" >&2
  exit 65
fi

# shellcheck source=/dev/null
. "$repository_root/third_party/libreoffice/revision.env"
actual_revision=$(sed -n 's/^ENGINE_REVISION=//p' "$runtime_dir/engine-metadata.env" | sed -n '1p')
actual_curl=$(sed -n 's/^CURL_VERSION=//p' "$runtime_dir/engine-metadata.env" | sed -n '1p')
actual_patch=$(sed -n 's/^SECURITY_PATCH_SHA256=//p' "$runtime_dir/engine-metadata.env" | sed -n '1p')
actual_ios_compat=$(sed -n 's/^IOS_COMPAT_PATCH_SHA256=//p' "$runtime_dir/engine-metadata.env" | sed -n '1p')
debug_symbols=$(sed -n 's/^ENGINE_DEBUG_SYMBOLS=//p' "$runtime_dir/engine-metadata.env" | sed -n '1p')
freebl_linkage=$(sed -n 's/^NSS_FREEBL_LINKAGE=//p' "$runtime_dir/engine-metadata.env" | sed -n '1p')
if [[ "$actual_revision" != "$ENGINE_REVISION" ||
      "$actual_curl" != "$CURL_VERSION" ||
      "$actual_patch" != "$SECURITY_PATCH_SHA256" ||
      "$actual_ios_compat" != "$IOS_COMPAT_PATCH_SHA256" ]]; then
  echo "assembled iOS runtime has untrusted engine metadata" >&2
  exit 65
fi
if [[ "$debug_symbols" != "stripped" && "$debug_symbols" != "kept" ]]; then
  echo "assembled iOS runtime has invalid debug-symbol metadata" >&2
  exit 65
fi
if [[ "$freebl_linkage" != "direct-static" ]]; then
  echo "assembled iOS runtime has invalid NSS freebl linkage metadata" >&2
  exit 65
fi
node "$script_dir/verify-source-link-sbom.mjs" \
  --runtime "$runtime_dir" \
  --sbom "$runtime_dir/source-link/ios-arm64.cdx.json" \
  --platform ios
echo "Assembled iOS runtime contains $library_count pinned static libraries."
