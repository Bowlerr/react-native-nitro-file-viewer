#!/usr/bin/env bash
set -euo pipefail

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
repository_root=$(CDPATH= cd -- "$script_dir/../.." && pwd -P)
checkout_dir=${1:-}
output_dir=${2:-}
keep_debug_symbols=${NITRO_FILE_VIEWER_KEEP_ENGINE_DEBUG_SYMBOLS:-0}
if [[ -z "$checkout_dir" || -z "$output_dir" ||
      "$checkout_dir" != /* || "$output_dir" != /* ]]; then
  echo "usage: $0 /absolute/path/to/collabora-office /absolute/output/ios-runtime" >&2
  exit 64
fi
if [[ "$keep_debug_symbols" != "0" && "$keep_debug_symbols" != "1" ]]; then
  echo "NITRO_FILE_VIEWER_KEEP_ENGINE_DEBUG_SYMBOLS must be 0 or 1" >&2
  exit 64
fi

if [[ -e "$output_dir" ]] && [[ ! -d "$output_dir" ||
      -n "$(find "$output_dir" -mindepth 1 -maxdepth 1 -print -quit 2>/dev/null)" ]]; then
  echo "output directory must not exist or must be empty: $output_dir" >&2
  exit 73
fi

engine_dir="$checkout_dir/engine"
generated_dir="$engine_dir/workdir/CustomTarget/ios"
source_file_list="$generated_dir/ios-all-static-libs.list"
resource_dir="$generated_dir/resources"
if [[ ! -s "$source_file_list" || ! -d "$resource_dir" ]]; then
  echo "the pinned iOS engine build is incomplete; run build-ios-engine.sh first" >&2
  exit 65
fi

# shellcheck source=/dev/null
. "$repository_root/third_party/libreoffice/revision.env"
if [[ ! "$ENGINE_SOURCE_DATE_EPOCH" =~ ^[0-9]+$ ]]; then
  echo "LibreOffice source-date epoch is invalid" >&2
  exit 65
fi
export SOURCE_DATE_EPOCH=$ENGINE_SOURCE_DATE_EPOCH
# Apple strip rewrites static-archive tables of contents. Without ZERO_AR_DATE
# those members receive the wall-clock time, so identical assemblies differ at
# the byte level. LC_ALL also keeps archive ordering and tool output stable.
export ZERO_AR_DATE=1
export LC_ALL=C
security_metadata="$engine_dir/workdir/NitroFileViewer/security-build.env"
if [[ ! -s "$security_metadata" ]]; then
  echo "missing security build attestation; rebuild with build-ios-engine.sh" >&2
  exit 65
fi
attested_patch=$(sed -n 's/^SECURITY_PATCH_SHA256=//p' "$security_metadata" 2>/dev/null | sed -n '1p')
attested_ios_compat=$(sed -n 's/^IOS_COMPAT_PATCH_SHA256=//p' "$security_metadata" 2>/dev/null | sed -n '1p')
attested_curl=$(sed -n 's/^CURL_VERSION=//p' "$security_metadata" 2>/dev/null | sed -n '1p')
attested_platform=$(sed -n 's/^PLATFORM=//p' "$security_metadata" 2>/dev/null | sed -n '1p')
attested_loader=$(sed -n 's/^PATCHED_LOADER_SHA256=//p' "$security_metadata" 2>/dev/null | sed -n '1p')
current_loader=$(shasum -a 256 "$engine_dir/desktop/source/lib/init.cxx" | sed 's/[[:space:]].*$//')
if [[ "$attested_patch" != "$SECURITY_PATCH_SHA256" ||
      "$attested_ios_compat" != "$IOS_COMPAT_PATCH_SHA256" ||
      "$attested_curl" != "$CURL_VERSION" ||
      "$attested_platform" != "ios-arm64" ||
      "$attested_loader" != "$current_loader" ]]; then
  echo "iOS engine security build attestation is missing, stale, or invalid" >&2
  exit 65
fi

mkdir -p \
  "$output_dir/include" \
  "$output_dir/libraries" \
  "$output_dir/resources" \
  "$output_dir/notices" \
  "$output_dir/source-link"
cp -R "$engine_dir/include/COKit" "$output_dir/include/"
mkdir -p "$output_dir/include/osl/detail"
cp "$generated_dir/native-code.h" "$output_dir/include/native-code.h"
cp "$engine_dir/config_host/config_crypto.h" "$output_dir/include/config_crypto.h"
cp "$engine_dir/config_host/config_features.h" "$output_dir/include/config_features.h"
cp "$engine_dir/config_host/config_fuzzers.h" "$output_dir/include/config_fuzzers.h"
cp "$engine_dir/config_host/config_locales.h" "$output_dir/include/config_locales.h"
cp "$engine_dir/include/osl/detail/component-mapping.h" \
  "$output_dir/include/osl/detail/component-mapping.h"
cp -R "$resource_dir/." "$output_dir/resources/"

# LibreOffice's generated chart UI contains one stale Glade author-machine
# path in an XML comment. It is nonfunctional metadata, but shipping it would
# violate the runtime artifact's private-path leakage gate. Match the pinned
# source line exactly and fail closed if upstream changes its shape.
chart_ui="$output_dir/resources/share/config/soffice.cfg/modules/schart/ui/steppedlinesdlg.ui"
author_home_segment=home
private_path_comment="  <!-- interface-local-resource-path /$author_home_segment/eric/Documents/computers/libreoffice/core/icon-themes/galaxy/chart2 -->"
if [[ ! -s "$chart_ui" ||
      "$(grep -Fxc -- "$private_path_comment" "$chart_ui")" != "1" ]]; then
  echo "expected exactly one pinned private-path comment in $chart_ui" >&2
  exit 65
fi
sanitized_chart_ui="$chart_ui.nitro-file-viewer-sanitized"
awk -v rejected="$private_path_comment" '$0 != rejected' "$chart_ui" > "$sanitized_chart_ui"
mv "$sanitized_chart_ui" "$chart_ui"
if grep -Fq -- "/$author_home_segment/eric/" "$chart_ui"; then
  echo "failed to sanitize the pinned private-path comment in $chart_ui" >&2
  exit 65
fi

# COKit's iOS bootstrap looks for the ICU payload at the fixed bundle name
# `ICU.dat` (see LIBREOFFICE_ICU_DATA in sofficeapp). The upstream resource
# staging keeps ICU's versioned build name, so preserve that source file and
# add the runtime alias expected by the statically linked engine.
icu_data_files=("$resource_dir"/icudt*l.dat)
if (( ${#icu_data_files[@]} != 1 )) || [[ ! -s "${icu_data_files[0]}" ]]; then
  echo "expected exactly one versioned iOS ICU data file in $resource_dir" >&2
  exit 65
fi
cp "${icu_data_files[0]}" "$output_dir/resources/ICU.dat"

# A non-null user profile is required so each app process gets an isolated,
# disposable LibreOffice profile. LibreOffice then expects the install path to
# be the program directory, whose bootstrap entry points live beside
# bootstraprc. Upstream's iOS staging keeps rc/fundamentalrc at the bundle root,
# so add the two small program aliases without removing the root copies used by
# the upstream null-profile bootstrap path.
cp "$resource_dir/rc" "$output_dir/resources/program/rc"
cp "$resource_dir/fundamentalrc" "$output_dir/resources/program/fundamentalrc"

library_index=0
nss_freebl_loader_count=0
while IFS= read -r library || [[ -n "$library" ]]; do
  if [[ -z "$library" ]]; then
    continue
  fi
  if [[ "$library" != /* || ! -s "$library" ]]; then
    echo "invalid iOS static library in file list: $library" >&2
    exit 65
  fi
  if [[ "$library" == */nss/nss/lib/freebl/out/libfreebl.a ]]; then
    # This archive is NSS's dynamic-loader facade. The same upstream manifest
    # also contains the directly linked Darwin_SINGLE_SHLIB implementation.
    # Linking both into one Mach-O makes the facade's FREEBL vector resolve
    # back to its own public wrappers (BL_Init -> vector.BL_Init -> BL_Init),
    # causing unbounded recursion as soon as an OOXML ZIP needs crypto.
    # iOS cannot load the freebl DSO, so retain only the direct static objects.
    nss_freebl_loader_count=$((nss_freebl_loader_count + 1))
    continue
  fi
  library_index=$((library_index + 1))
  # Keep the conventional lib*.a prefix. CocoaPods turns vendored archives
  # into -l flags, and ld resolves those flags only against lib<name>.a.
  source_name=$(basename -- "$library")
  if [[ "$source_name" == *.a ]]; then
    destination_relative=$(printf 'libraries/lib%05d-%s' \
      "$library_index" "$source_name")
    destination="$output_dir/$destination_relative"
    cp "$library" "$destination"
  elif [[ "$source_name" == *.o ]]; then
    destination_relative=$(printf 'libraries/lib%05d-%s.a' \
      "$library_index" "${source_name%.o}")
    destination="$output_dir/$destination_relative"
    xcrun ar -rcs "$destination" "$library"
  else
    echo "unsupported iOS static input in file list: $library" >&2
    exit 65
  fi
  if [[ "$keep_debug_symbols" == "0" ]]; then
    # Upstream archives contain full DWARF sections and can exceed 12 GB as a
    # distribution input. Removing debug sections preserves link/runtime code
    # and global symbols while making the external developer artifact viable.
    # Set NITRO_FILE_VIEWER_KEEP_ENGINE_DEBUG_SYMBOLS=1 for symbolication builds.
    xcrun strip -S "$destination"
  fi
  printf '%s\n' "$destination_relative" >> "$output_dir/ios-all-static-libs.list"
done < "$source_file_list"

if (( library_index == 0 )); then
  echo "iOS static-library file list is empty" >&2
  exit 65
fi
if (( nss_freebl_loader_count != 1 )); then
  echo "expected exactly one NSS dynamic freebl facade in the upstream iOS manifest" >&2
  exit 65
fi

for notice_file in COPYING instdir/LICENSE instdir/NOTICE instdir/LICENSE.html; do
  if [[ ! -s "$engine_dir/$notice_file" ]]; then
    echo "missing LibreOffice redistribution notice: $engine_dir/$notice_file" >&2
    exit 65
  fi
done
cp "$engine_dir/COPYING" "$output_dir/notices/LibreOffice-COPYING.txt"
cp "$engine_dir/instdir/LICENSE" "$output_dir/notices/LibreOffice-LICENSE.txt"
cp "$engine_dir/instdir/NOTICE" "$output_dir/notices/LibreOffice-NOTICE.txt"
cp "$engine_dir/instdir/LICENSE.html" "$output_dir/notices/LibreOffice-LICENSE.html"

printf '%s\n' \
  "ENGINE_REPOSITORY=$ENGINE_REPOSITORY" \
  "ENGINE_REVISION=$ENGINE_REVISION" \
  "CURL_VERSION=$CURL_VERSION" \
  "SECURITY_PATCH_SHA256=$SECURITY_PATCH_SHA256" \
  "IOS_COMPAT_PATCH_SHA256=$IOS_COMPAT_PATCH_SHA256" \
  "ENGINE_DEBUG_SYMBOLS=$([[ "$keep_debug_symbols" == "1" ]] && printf kept || printf stripped)" \
  'NSS_FREEBL_LINKAGE=direct-static' \
  'PLATFORM=ios-arm64' > "$output_dir/engine-metadata.env"

node "$script_dir/generate-source-link-sbom.mjs" \
  --engine "$engine_dir" \
  --runtime "$output_dir" \
  --platform ios \
  --output "$output_dir/source-link/ios-arm64.cdx.json"
"$script_dir/verify-assembled-ios-runtime.sh" "$output_dir"
node "$script_dir/generate-runtime-sbom.mjs" \
  --runtime "$output_dir" \
  --platform ios \
  --output "${output_dir}.cdx.json"
echo "Assembled arm64 iOS LibreOffice runtime at $output_dir"
