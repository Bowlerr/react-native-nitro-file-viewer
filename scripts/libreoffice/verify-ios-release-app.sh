#!/usr/bin/env bash
set -euo pipefail

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
runtime_dir=${1:-}
app_bundle=${2:-}
target_kind=${3:-device}

if [[ -z "$runtime_dir" || -z "$app_bundle" ||
      "$runtime_dir" != /* || "$app_bundle" != /* ]]; then
  echo "usage: $0 /absolute/path/to/runtime-or-staged-pod /absolute/path/to/Application.app [device|simulator]" >&2
  exit 64
fi
if [[ "$target_kind" != device && "$target_kind" != simulator ]]; then
  echo "iOS app target must be device or simulator, found: $target_kind" >&2
  exit 64
fi
simulator_support=$(sed -n 's/^SIMULATOR_SUPPORT=//p' "$runtime_dir/engine-metadata.env" 2>/dev/null | sed -n '1p')
if [[ -z "$simulator_support" &&
      "$(sed -n 's/^RUNTIME_VARIANT=//p' "$runtime_dir/engine-metadata.env" 2>/dev/null | sed -n '1p')" == ios-simulator-arm64 ]]; then
  simulator_support=arm64-real-x86_64-unavailable-stub
fi
if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "iOS app verification requires macOS and Xcode command-line tools" >&2
  exit 69
fi

for command in file lipo nm otool cmp find rg; do
  if ! command -v "$command" >/dev/null 2>&1; then
    echo "required verification command is unavailable: $command" >&2
    exit 69
  fi
done
if [[ ! -x /usr/libexec/PlistBuddy ]]; then
  echo "PlistBuddy is required to inspect the iOS application bundle" >&2
  exit 69
fi

binary_resource_bundle="$runtime_dir/NitroFileViewerLibreOfficeResources.bundle"
if [[ -d "$binary_resource_bundle" &&
      -d "$runtime_dir/NitroFileViewerLibreOfficeRuntime.xcframework" ]]; then
  runtime_layout=binary-pod
  source_resource_root="$binary_resource_bundle"
  destination_resource_root="$app_bundle/NitroFileViewerLibreOfficeResources.bundle"
  for required_input in \
    "$runtime_dir/NitroFileViewerLibreOfficeRuntime.xcframework/Info.plist" \
    "$source_resource_root/Info.plist" \
    "$source_resource_root/PrivacyInfo.xcprivacy" \
    "$source_resource_root/program/bootstraprc" \
    "$source_resource_root/services.rdb" \
    "$source_resource_root/notices/LibreOffice-COPYING.txt" \
    "$source_resource_root/notices/LibreOffice-LICENSE.txt" \
    "$source_resource_root/notices/LibreOffice-NOTICE.txt" \
    "$source_resource_root/notices/LibreOffice-LICENSE.html"; do
    if [[ ! -s "$required_input" ]]; then
      echo "staged iOS runtime pod is missing: $required_input" >&2
      exit 65
    fi
  done
elif [[ -d "$runtime_dir/resources" && -d "$runtime_dir/notices" ]]; then
  runtime_layout=assembled
  "$script_dir/verify-assembled-ios-runtime.sh" "$runtime_dir" >/dev/null
  source_resource_root="$runtime_dir/resources"
  destination_resource_root="$app_bundle"
else
  echo "iOS runtime input is neither an assembled runtime nor a staged binary pod: $runtime_dir" >&2
  exit 65
fi

info_plist="$app_bundle/Info.plist"
if [[ ! -s "$info_plist" ]]; then
  echo "iOS application Info.plist is missing: $info_plist" >&2
  exit 65
fi
executable_name=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$info_plist" 2>/dev/null || true)
if [[ -z "$executable_name" || "$executable_name" == */* || "$executable_name" == .* ]]; then
  echo "iOS application has an invalid CFBundleExecutable" >&2
  exit 65
fi
executable="$app_bundle/$executable_name"
if [[ ! -x "$executable" ]]; then
  echo "iOS executable is missing: $executable" >&2
  exit 65
fi

architecture=$(lipo -archs "$executable")
if [[ "$target_kind" == device ]]; then
  if [[ "$architecture" != "arm64" ]]; then
    echo "iOS device executable must contain only arm64, found: $architecture" >&2
    exit 65
  fi
  if ! file "$executable" | grep -Fq 'Mach-O 64-bit executable arm64'; then
    echo "iOS device executable is not an arm64 Mach-O application" >&2
    exit 65
  fi
else
  if [[ "$architecture" != "arm64 x86_64" && "$architecture" != "x86_64 arm64" &&
        !( "$architecture" == arm64 &&
           "$simulator_support" == arm64-real-x86_64-unavailable-stub ) ]]; then
    echo "iOS Simulator executable has an unsupported architecture/engine identity: $architecture / $simulator_support" >&2
    exit 65
  fi
fi

# Xcode's modern Debug build mode leaves a small launcher in CFBundleExecutable
# and links the application code into <CFBundleExecutable>.debug.dylib. Verify
# the exact image referenced by the launcher as part of the application rather
# than falsely treating the launcher stub as the only linked image. Release
# apps continue to take the single-executable path.
link_images=("$executable")
executable_linked_libraries=$(otool -L "$executable")
debug_dylib_name="$executable_name.debug.dylib"
debug_dylib="$app_bundle/$debug_dylib_name"
debug_dylib_reference="@rpath/$debug_dylib_name"
if grep -Fq "$debug_dylib_reference (" <<<"$executable_linked_libraries"; then
  if [[ ! -f "$debug_dylib" || -L "$debug_dylib" ]]; then
    echo "iOS Debug launcher references a missing or symbolic application dylib: $debug_dylib" >&2
    exit 65
  fi
  debug_architecture=$(lipo -archs "$debug_dylib")
  if [[ "$debug_architecture" != "$architecture" ]]; then
    if [[ "$target_kind" != simulator ||
          ( "$debug_architecture" != "arm64 x86_64" &&
            "$debug_architecture" != "x86_64 arm64" ) ]]; then
      echo "iOS Debug application dylib architectures do not match the executable: $debug_architecture versus $architecture" >&2
      exit 65
    fi
  fi
  if ! file "$debug_dylib" | grep -Fq 'Mach-O' ||
      ! file "$debug_dylib" | grep -Fq 'dynamically linked shared library'; then
    echo "iOS Debug application dylib is not a Mach-O dynamically linked shared library: $debug_dylib" >&2
    exit 65
  fi
  link_images+=("$debug_dylib")
elif [[ -e "$debug_dylib" ]]; then
  echo "iOS app contains an application Debug dylib that its executable does not load" >&2
  exit 65
fi

executable_parent=$(dirname -- "$executable")
temporary_root=$(mktemp -d "$executable_parent/.nitro-file-viewer-app-verify.XXXXXX")
cleanup() {
  case "$temporary_root" in
    "$executable_parent"/.nitro-file-viewer-app-verify.*) rm -rf -- "$temporary_root" ;;
  esac
}
trap cleanup EXIT

for arch in $architecture; do
  symbols_file="$temporary_root/$arch-symbols.txt"
  : > "$symbols_file"
  image_index=0
  for link_image in "${link_images[@]}"; do
    if [[ "$architecture" == "$arch" ]]; then
      architecture_image="$link_image"
    else
      architecture_image="$temporary_root/$arch-$image_index"
      lipo "$link_image" -thin "$arch" -output "$architecture_image"
    fi
    nm -gU "$architecture_image" >> "$symbols_file"
    image_index=$((image_index + 1))
  done
  for symbol in _cokit_hook_2 _nfv_lok_is_compiled; do
    if ! rg -q "[[:space:]]T[[:space:]]+$symbol$" "$symbols_file"; then
      echo "iOS app linked images for $arch are missing the runtime symbol: $symbol" >&2
      exit 65
    fi
  done
  if [[ "$target_kind" == device ]]; then
    required_device_symbols=(_BL_Init _SEED_InitContext)
    if [[ "$simulator_support" == arm64-real-x86_64-unavailable-stub ]]; then
      required_device_symbols+=(
        _cokit_document_load_with_import_budget_for_open
        _cokit_current_password_request_open_id
        _cokit_reply_current_password_request
      )
    fi
    for symbol in "${required_device_symbols[@]}"; do
      if ! rg -q "[[:space:]]T[[:space:]]+$symbol$" "$symbols_file"; then
        echo "iOS device app linked images are missing the engine symbol: $symbol" >&2
        exit 65
      fi
    done
  elif [[ "$arch" == arm64 &&
          "$simulator_support" == arm64-real-x86_64-unavailable-stub ]]; then
    for symbol in _BL_Init _SEED_InitContext \
      _cokit_document_load_with_import_budget_for_open \
      _cokit_current_password_request_open_id \
      _cokit_reply_current_password_request; do
      if ! rg -q "[[:space:]]T[[:space:]]+$symbol$" "$symbols_file"; then
        echo "iOS arm64 Simulator app is missing real engine symbol: $symbol" >&2
        exit 65
      fi
    done
  elif rg -q '[[:space:]]T[[:space:]]+_(BL_Init|SEED_InitContext|cokit_document_load_with_import_budget|cokit_document_load_with_import_budget_for_open|cokit_current_password_request_open_id|cokit_reply_current_password_request)$' \
      "$symbols_file"; then
    echo "iOS Simulator unavailable-stub app unexpectedly contains real engine code in $arch" >&2
    exit 65
  fi
done

linked_libraries=
for link_image in "${link_images[@]}"; do
  linked_libraries+="$(otool -L "$link_image")"$'\n'
done
for library in /usr/lib/libiconv.2.dylib /usr/lib/libsqlite3.dylib /usr/lib/libz.1.dylib; do
  if ! grep -Fq "$library" <<<"$linked_libraries"; then
    echo "iOS app linked images are missing required system linkage: $library" >&2
    exit 65
  fi
done
for dynamic_engine in libsofficeapp.dylib libmergedlo.dylib; do
  if grep -Fq "$dynamic_engine" <<<"$linked_libraries"; then
    echo "iOS app unexpectedly depends on $dynamic_engine" >&2
    exit 65
  fi
done

verified_resources=0
while IFS= read -r -d '' source; do
  relative_path=${source#"$source_resource_root/"}
  destination="$destination_resource_root/$relative_path"
  if [[ ! -f "$destination" ]] || ! cmp -s "$source" "$destination"; then
    echo "iOS app has a missing or changed engine resource: $relative_path" >&2
    exit 65
  fi
  verified_resources=$((verified_resources + 1))
done < <(find "$source_resource_root" -type f -print0)
if (( verified_resources == 0 )); then
  echo "iOS runtime has no resources to verify" >&2
  exit 65
fi

if [[ "$runtime_layout" == binary-pod ]]; then
  source_file_count=$(find "$source_resource_root" -type f | wc -l | tr -d '[:space:]')
  destination_file_count=$(find "$destination_resource_root" -type f | wc -l | tr -d '[:space:]')
  if [[ "$source_file_count" != "$destination_file_count" ]]; then
    echo "iOS app resource bundle has unexpected or missing files: expected $source_file_count, found $destination_file_count" >&2
    exit 65
  fi
  verified_notices=$(find "$source_resource_root/notices" -type f -name 'LibreOffice-*' | wc -l | tr -d '[:space:]')
else
  verified_notices=0
  while IFS= read -r -d '' source; do
    notice_name=$(basename -- "$source")
    destination="$app_bundle/$notice_name"
    if [[ ! -f "$destination" ]] || ! cmp -s "$source" "$destination"; then
      echo "iOS app has a missing or changed redistribution notice: $notice_name" >&2
      exit 65
    fi
    verified_notices=$((verified_notices + 1))
  done < <(find "$runtime_dir/notices" -type f -print0)
fi
if (( verified_notices != 4 )); then
  echo "iOS app must contain exactly four verified LibreOffice notices" >&2
  exit 65
fi

if find "$app_bundle" -type f \( -name '*.a' -o -name 'ios-all-static-libs.list' \) \
  -print -quit | grep -q .; then
  echo "iOS app contains a loose static engine build input" >&2
  exit 65
fi

echo "Verified $target_kind $architecture static LibreOffice app linkage across ${#link_images[@]} loaded image(s) from the $runtime_layout runtime, $verified_resources runtime files, and $verified_notices redistribution notices."
