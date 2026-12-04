#!/usr/bin/env bash
set -euo pipefail

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
repository_root=$(CDPATH= cd -- "$script_dir/../.." && pwd -P)
checkout_dir=${1:-}
output_dir=${2:-}
runtime_variant=${3:-ios-device-arm64}
simulator_build_dir=${4:-}
keep_debug_symbols=${NITRO_FILE_VIEWER_KEEP_ENGINE_DEBUG_SYMBOLS:-0}
if [[ -z "$checkout_dir" || -z "$output_dir" ||
      "$checkout_dir" != /* || "$output_dir" != /* ]]; then
  echo "usage: $0 /absolute/collabora-checkout /absolute/output/ios-runtime [ios-device-arm64 | ios-simulator-arm64 /absolute/simulator-build]" >&2
  exit 64
fi
if [[ "$keep_debug_symbols" != "0" && "$keep_debug_symbols" != "1" ]]; then
  echo "NITRO_FILE_VIEWER_KEEP_ENGINE_DEBUG_SYMBOLS must be 0 or 1" >&2
  exit 64
fi

if [[ -L "$output_dir" ]] ||
   [[ -e "$output_dir" && ( ! -d "$output_dir" ||
      -n "$(find "$output_dir" -mindepth 1 -maxdepth 1 -print -quit 2>/dev/null)" ) ]]; then
  echo "output directory must not exist or must be empty: $output_dir" >&2
  exit 73
fi

engine_dir="$checkout_dir/engine"
case "$runtime_variant" in
  ios-device-arm64)
    if [[ -n "$simulator_build_dir" ]]; then
      echo "device runtime does not accept a Simulator build directory" >&2
      exit 64
    fi
    build_dir="$engine_dir"
    expected_attested_platform=ios-arm64
    ;;
  ios-simulator-arm64)
    if [[ "$simulator_build_dir" != /* || ! -d "$simulator_build_dir" ||
          -L "$simulator_build_dir" || "$simulator_build_dir" == "$engine_dir" ]]; then
      echo "Simulator runtime requires a separate absolute build directory" >&2
      exit 64
    fi
    if [[ "$(CDPATH= cd -- "$simulator_build_dir" && pwd -P)" != "$simulator_build_dir" ]]; then
      echo "Simulator build directory must be canonical" >&2
      exit 64
    fi
    build_dir="$simulator_build_dir"
    expected_attested_platform=ios-simulator-arm64
    ;;
  *)
    echo "unknown iOS runtime variant: $runtime_variant" >&2
    exit 64
    ;;
esac
generated_dir="$build_dir/workdir/CustomTarget/ios"
source_file_list="$generated_dir/ios-all-static-libs.list"
resource_dir="$generated_dir/resources"
if [[ ! -s "$source_file_list" || ! -d "$resource_dir" ]]; then
  echo "the pinned $runtime_variant engine build is incomplete" >&2
  exit 65
fi
simulator_input_report="$build_dir/workdir/NitroFileViewer/simulator-static-inputs.tsv"
if [[ "$runtime_variant" == ios-simulator-arm64 && ! -s "$simulator_input_report" ]]; then
  echo "missing exhaustive Simulator static-input verification report" >&2
  exit 65
fi
if [[ "$runtime_variant" == ios-simulator-arm64 ]]; then
  exec 3< "$simulator_input_report"
  IFS= read -r report_header <&3 || true
  if [[ "$report_header" != $'input\tsha256\tarchitecture\tplatform\tmembers' ]]; then
    echo "invalid Simulator static-input report header" >&2
    exit 65
  fi
  simulator_input_count=0
  while IFS= read -r input || [[ -n "$input" ]]; do
    [[ -z "$input" ]] && continue
    # NFV_SIMULATOR_INPUT_PATH_POLICY_BEGIN
    if [[ "$input" != "$build_dir"/* ||
          "$input/" == */./* || "$input/" == */../* ||
          ! -s "$input" || -L "$input" ]]; then
      echo "Simulator static input escapes its isolated build" >&2
      exit 65
    fi
    # Fold separators only for comparison; retain the raw manifest/report token.
    comparison_input=$input
    while [[ "$comparison_input" == *//* ]]; do
      comparison_input=${comparison_input//\/\//\/}
    done
    input_parent=$(CDPATH= cd -- "$(dirname -- "$input")" && pwd -P)
    if [[ "$input_parent/$(basename -- "$input")" != "$comparison_input" ]]; then
      echo "Simulator static input is not a canonical build path" >&2
      exit 65
    fi
    # NFV_SIMULATOR_INPUT_PATH_POLICY_END
    IFS=$'\t' read -r reported_input reported_sha reported_arch reported_platform reported_members <&3 || {
      echo "Simulator static-input report is truncated" >&2
      exit 65
    }
    actual_sha=$(shasum -a 256 "$input" | sed 's/[[:space:]].*$//')
    if [[ "$reported_input" != "$input" || "$reported_sha" != "$actual_sha" ||
          "$reported_arch" != arm64 || "$reported_platform" != IOSSIMULATOR ||
          ! "$reported_members" =~ ^[1-9][0-9]*$ ]]; then
      echo "Simulator static-input report does not bind the current manifest" >&2
      exit 65
    fi
    simulator_input_count=$((simulator_input_count + 1))
  done < "$source_file_list"
  if IFS= read -r extra_report_line <&3 || (( simulator_input_count == 0 )); then
    echo "Simulator static-input report has an extra or empty inventory" >&2
    exit 65
  fi
  exec 3<&-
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
security_metadata="$build_dir/workdir/NitroFileViewer/security-build.env"
if [[ ! -s "$security_metadata" ]]; then
  echo "missing security build attestation for $runtime_variant" >&2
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
      "$attested_platform" != "$expected_attested_platform" ||
      "$attested_loader" != "$current_loader" ]]; then
  echo "iOS engine security build attestation is missing, stale, or invalid" >&2
  exit 65
fi

simulator_path_map_fields=''
simulator_path_map_metadata=()
if [[ "$runtime_variant" == ios-simulator-arm64 ]]; then
  simulator_path_map_tool="$repository_root/tools/libreoffice/ios-simulator-build-path-map.mjs"
  node "$simulator_path_map_tool" --verify-only "$checkout_dir" >/dev/null
  simulator_path_map_fields=$(node "$simulator_path_map_tool" \
    --verify-metadata "$security_metadata")
  # Keep verified records in this shell: pipelines lose array mutations, and
  # Bash 3.2 here-strings require a temporary file even for these short fields.
  simulator_path_map_remaining=$simulator_path_map_fields
  for simulator_path_map_key in \
    IOS_SIMULATOR_PATH_MAP_POLICY \
    IOS_SIMULATOR_PATH_MAP_MANIFEST_SHA256 \
    IOS_SIMULATOR_PATH_MAP_PATCH_SHA256 \
    IOS_SIMULATOR_PATH_MAP_SOURCE_SHA256; do
    if [[ "$simulator_path_map_remaining" == *$'\n'* ]]; then
      simulator_path_map_field=${simulator_path_map_remaining%%$'\n'*}
      simulator_path_map_remaining=${simulator_path_map_remaining#*$'\n'}
    else
      simulator_path_map_field=$simulator_path_map_remaining
      simulator_path_map_remaining=''
    fi
    if [[ "$simulator_path_map_field" != "$simulator_path_map_key="* ||
          -z "${simulator_path_map_field#*=}" ]]; then
      echo "Simulator path-map metadata is incomplete or out of order" >&2
      exit 65
    fi
    simulator_path_map_metadata+=("$simulator_path_map_field")
  done
  if [[ -n "$simulator_path_map_remaining" ||
        ${#simulator_path_map_metadata[@]} -ne 4 ]]; then
    echo "Simulator path-map metadata must contain exactly four verified fields" >&2
    exit 65
  fi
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
cp "$build_dir/config_host/config_crypto.h" "$output_dir/include/config_crypto.h"
cp "$build_dir/config_host/config_features.h" "$output_dir/include/config_features.h"
cp "$build_dir/config_host/config_fuzzers.h" "$output_dir/include/config_fuzzers.h"
cp "$build_dir/config_host/config_locales.h" "$output_dir/include/config_locales.h"
cp "$engine_dir/include/osl/detail/component-mapping.h" \
  "$output_dir/include/osl/detail/component-mapping.h"
cp -R "$resource_dir/." "$output_dir/resources/"
# main.xcd is compiled from VCL.xcu; refuse build output that predates 0018.
main_registry="$output_dir/resources/share/registry/main.xcd"
for ios_font_substitution in \
  '<node oor:name="arialnarrow" oor:op="replace"><prop oor:name="SubstFonts"><value>arialnarrowmt;liberationsansnarrow;opensanscondensed;helveticanarrow;' \
  '<node oor:name="liberationsansnarrow" oor:op="replace"><prop oor:name="SubstFonts"><value>arialnarrow;opensanscondensed;helveticanarrow;' \
  '<node oor:name="helveticanarrow" oor:op="replace"><prop oor:name="SubstFonts"><value>liberationsansnarrow;arialnarrow;opensanscondensed;' \
  '<node oor:name="swissnarrow" oor:op="replace"><prop oor:name="SubstFonts"><value>dejavuserifcondensed;liberationsansnarrow;arialnarrow;opensanscondensed;'; do
  if [[ ! -s "$main_registry" ]] || ! rg -Fq -- "$ios_font_substitution" "$main_registry"; then
    echo "assembled main.xcd lacks the iOS resource patch (0018) font substitution" >&2
    exit 65
  fi
done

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

# Keep both the root and program bootstrap files self-relocating inside the
# namespaced runtime bundle. The provider still creates a private profile and
# explicit bootstrap configuration before initializing the process singleton.
bash "$script_dir/write-relocatable-ios-bootstrap.sh" "$output_dir/resources"

library_index=0
nss_freebl_loader_count=0
cppunit_library_count=0
while IFS= read -r library || [[ -n "$library" ]]; do
  if [[ -z "$library" ]]; then
    continue
  fi
  if [[ "$library" != /* || ! -s "$library" ]]; then
    echo "invalid iOS static library in file list: $library" >&2
    exit 65
  fi
  if [[ "$runtime_variant" == ios-simulator-arm64 &&
        ( "$library" != "$build_dir"/* || -L "$library" ) ]]; then
    echo "Simulator static input escapes its isolated build: $library" >&2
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
  if [[ "$(basename -- "$library")" == libcppunit.a ]]; then
    # CppUnit (LGPL-2.1) is LibreOffice's unit-test framework. No runtime
    # member references it, so keep it out of the shipped engine archive.
    cppunit_library_count=$((cppunit_library_count + 1))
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
if (( cppunit_library_count > 1 )); then
  echo "expected at most one CppUnit library in the upstream iOS manifest" >&2
  exit 65
fi

if [[ ! -s "$engine_dir/COPYING" ]]; then
  echo "missing LibreOffice redistribution notice: $engine_dir/COPYING" >&2
  exit 65
fi
for notice_file in LICENSE NOTICE LICENSE.html; do
  if [[ ! -s "$build_dir/instdir/$notice_file" ]]; then
    echo "missing LibreOffice redistribution notice: $build_dir/instdir/$notice_file" >&2
    exit 65
  fi
done
cp "$engine_dir/COPYING" "$output_dir/notices/LibreOffice-COPYING.txt"
cp "$build_dir/instdir/LICENSE" "$output_dir/notices/LibreOffice-LICENSE.txt"
cp "$build_dir/instdir/NOTICE" "$output_dir/notices/LibreOffice-NOTICE.txt"
cp "$build_dir/instdir/LICENSE.html" "$output_dir/notices/LibreOffice-LICENSE.html"

simulator_metadata=()
if [[ "$runtime_variant" == ios-simulator-arm64 ]]; then
  # The source-link generator consumes build records and the source form of
  # OpenSymbol through one build-root argument. Project only these two
  # immutable provenance inputs into the separate Simulator build root.
  open_symbol_source="$engine_dir/extras/source/truetype/symbol"
  open_symbol_projection="$build_dir/extras/source/truetype/symbol"
  mkdir -p "$open_symbol_projection"
  if [[ "$(CDPATH= cd -- "$open_symbol_projection" && pwd -P)" != "$open_symbol_projection" ]]; then
    echo "Simulator OpenSymbol projection is not a real build directory" >&2
    exit 65
  fi
  for open_symbol_file in OpenSymbol.sfd README; do
    if [[ ! -s "$open_symbol_source/$open_symbol_file" ]]; then
      echo "missing OpenSymbol source provenance: $open_symbol_file" >&2
      exit 65
    fi
    if [[ -L "$open_symbol_projection/$open_symbol_file" ]]; then
      echo "linked OpenSymbol projection is not permitted" >&2
      exit 65
    fi
    if [[ -e "$open_symbol_projection/$open_symbol_file" ]] &&
       ! cmp -s "$open_symbol_source/$open_symbol_file" \
         "$open_symbol_projection/$open_symbol_file"; then
      echo "Simulator OpenSymbol projection differs from the source" >&2
      exit 65
    fi
    cp "$open_symbol_source/$open_symbol_file" \
      "$open_symbol_projection/$open_symbol_file"
  done
  simulator_input_report_sha256=$(shasum -a 256 "$simulator_input_report" | sed 's/[[:space:]].*$//')
  simulator_metadata=(
    'RUNTIME_VARIANT=ios-simulator-arm64'
    'MACH_O_PLATFORM=IOSSIMULATOR'
    'MINIMUM_OS=14.5'
    'SDK=26.0'
    "STATIC_INPUT_PLATFORM_REPORT_SHA256=$simulator_input_report_sha256"
  )
  simulator_metadata+=("${simulator_path_map_metadata[@]}")
  if [[ ${#simulator_metadata[@]} -ne 9 ]]; then
    echo "Simulator runtime metadata must contain all nine derived fields" >&2
    exit 65
  fi
fi

printf '%s\n' \
  "ENGINE_REPOSITORY=$ENGINE_REPOSITORY" \
  "ENGINE_REVISION=$ENGINE_REVISION" \
  "CURL_VERSION=$CURL_VERSION" \
  "SECURITY_PATCH_SHA256=$SECURITY_PATCH_SHA256" \
  "IOS_COMPAT_PATCH_SHA256=$IOS_COMPAT_PATCH_SHA256" \
  "ENGINE_DEBUG_SYMBOLS=$([[ "$keep_debug_symbols" == "1" ]] && printf kept || printf stripped)" \
  'NSS_FREEBL_LINKAGE=direct-static' \
  "PLATFORM=$expected_attested_platform" \
  ${simulator_metadata[@]+"${simulator_metadata[@]}"} > "$output_dir/engine-metadata.env"

node "$script_dir/generate-source-link-sbom.mjs" \
  --engine "$build_dir" \
  --runtime "$output_dir" \
  --platform ios \
  --output "$output_dir/source-link/ios-arm64.cdx.json"
"$script_dir/verify-assembled-ios-runtime.sh" "$output_dir"
node "$script_dir/generate-runtime-sbom.mjs" \
  --runtime "$output_dir" \
  --platform ios \
  --output "${output_dir}.cdx.json"
echo "Assembled $runtime_variant LibreOffice runtime at $output_dir"
