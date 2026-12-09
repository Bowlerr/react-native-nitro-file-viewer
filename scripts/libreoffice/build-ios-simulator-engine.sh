#!/usr/bin/env bash
set -euo pipefail

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
repository_root=$(CDPATH= cd -- "$script_dir/../.." && pwd -P)
checkout_dir=${1:-}
build_dir=${2:-}
producer_phase=${3:-build}
joined_transform_manifest=${4:-}
if [[ ( "$producer_phase" == build && $# -gt 2 ) ||
      ( "$producer_phase" != build && "$producer_phase" != graph-input-v1 ) ||
      ( "$producer_phase" == graph-input-v1 && ( $# -ne 4 || "$joined_transform_manifest" != /* ) ) ]]; then
  echo "invalid Simulator producer phase or joined-source manifest" >&2
  exit 64
fi
jobs=${NITRO_BUILD_JOBS:-4}
minimum_free_gib=${NITRO_FILE_VIEWER_MIN_FREE_GIB:-20}
safety_reserve_gib=${NITRO_FILE_VIEWER_FREE_SPACE_RESERVE_GIB:-8}
# NFV_SIMULATOR_POLICY_BEGIN -- source-derived synthetic tests use this block.
minimum_free_bytes=${NITRO_FILE_VIEWER_MIN_FREE_BYTES:-}
simulator_resource_policy=${NITRO_FILE_VIEWER_SIMULATOR_RESOURCE_POLICY:-legacy-20-plus-8}
simulator_source_mode=${NITRO_FILE_VIEWER_SIMULATOR_SOURCE_MODE:-apply}
simulator_build_mode=${NITRO_FILE_VIEWER_SIMULATOR_BUILD_MODE:-fresh-v1}
nfv_simulator_validate_policy() {
  [[ "$jobs" =~ ^[1-4]$ ]] || return 64
  case "$simulator_build_mode" in
    fresh-v1) ;;
    continue-guarded-v1)
      [[ ( "$simulator_resource_policy" == observed-both-10gib-v1 ||
           "$simulator_resource_policy" == observed-both-1gb-v1 ) &&
         "$simulator_source_mode" == verify-only && "$jobs" == 4 ]] || return 64
      ;;
    *) return 64 ;;
  esac
  case "$simulator_resource_policy" in
    legacy-20-plus-8)
      [[ "$simulator_source_mode" == apply && "$minimum_free_gib" =~ ^[1-9][0-9]*$ &&
         "$safety_reserve_gib" =~ ^[1-9][0-9]*$ ]] || return 64
      (( minimum_free_gib >= 20 && minimum_free_gib <= 1024 &&
         safety_reserve_gib >= 8 && safety_reserve_gib <= 64 )) || return 64
      ;;
    observed-both-10gib-v1)
      # The prospective owned caller supplies both-volume monitoring; this
      # context check is not a substitute for its pinned one-use admission.
      [[ "$minimum_free_gib" == 10 && "$safety_reserve_gib" == 0 &&
         "$simulator_source_mode" == verify-only &&
         "${NITRO_FILE_VIEWER_STORAGE_POLICY:-}" == observed-10gib-v1 &&
         "${NFV_SIMULATOR_GUARD_PROTOCOL:-}" == owned-observed-both-v1 &&
         "${NFV_SIMULATOR_OWNED_ROOT_PID:-}" == "$$" &&
         "${NFV_SIMULATOR_VERIFIED_SOURCE_ROOT:-}" == "$checkout_dir" &&
         "${NFV_SIMULATOR_EXPECTED_BUILD_ROOT:-}" == "$build_dir" &&
         "${NFV_SSD_GUARD_REGISTRATION_HOOK:-}" == /* &&
         "${NFV_NATIVE_REGISTRATION_INTENT:-}" == /* ]] || return 64
      ;;
    observed-both-1gb-v1)
      [[ "$simulator_build_mode" == continue-guarded-v1 && "$minimum_free_bytes" == 1000000000 &&
         "$safety_reserve_gib" == 0 && "$simulator_source_mode" == verify-only && "$jobs" == 4 &&
         "${NITRO_FILE_VIEWER_STORAGE_POLICY:-}" == observed-1gb-v1 &&
         "${NFV_SIMULATOR_STORAGE_OVERRIDE_SHA256:-}" == 1f1ce268d0d9b8f835cc1ff0b5eb81da4f9a56c8bec359d1ee397a5208106443 &&
         "${NFV_SIMULATOR_SHARED_LINEAGE:-}" == nfv-simulator-post-floor-continuation-20261021T1454Z &&
         "${NFV_SIMULATOR_GUARD_PROTOCOL:-}" == owned-observed-both-v1 &&
         "${NFV_SIMULATOR_OWNED_ROOT_PID:-}" == "$$" &&
         "${NFV_SIMULATOR_VERIFIED_SOURCE_ROOT:-}" == "$checkout_dir" &&
         "${NFV_SIMULATOR_EXPECTED_BUILD_ROOT:-}" == "$build_dir" &&
         "${NFV_SSD_GUARD_REGISTRATION_HOOK:-}" == /* &&
         "${NFV_NATIVE_REGISTRATION_INTENT:-}" == /* ]] || return 64
      ;;
    *) return 64 ;;
  esac
}
nfv_simulator_source_policy() {
  if [[ "$simulator_source_mode" == verify-only ]]; then
    "$script_dir/apply-security-patches.sh" --verify-only "$checkout_dir" ios-arm64
    "$script_dir/apply-ios-compatibility-patches.sh" --verify-only "$checkout_dir"
    node "$repository_root/tools/libreoffice/ios-simulator-build-path-map.mjs" \
      --verify-only "$checkout_dir"
  else
    "$script_dir/apply-security-patches.sh" "$checkout_dir"
    "$script_dir/apply-ios-compatibility-patches.sh" "$checkout_dir"
    node "$repository_root/tools/libreoffice/ios-simulator-build-path-map.mjs" \
      --apply "$checkout_dir"
  fi
}
nfv_simulator_final_floor_allows() {
  [[ "${1:-}" =~ ^[0-9]+$ ]] || return 75
  if [[ "$simulator_resource_policy" == observed-both-1gb-v1 ]]; then
    [[ ${#1} -le 16 ]] || return 75
    (( 10#$1 > minimum_free_bytes / 1024 ))
  elif [[ "$simulator_resource_policy" == observed-both-10gib-v1 ]]; then
    (( $1 > minimum_free_gib * 1024 * 1024 ))
  else
    (( $1 >= minimum_free_gib * 1024 * 1024 ))
  fi
}
# NFV_SIMULATOR_POLICY_END
if [[ "$(uname -s)" != Darwin || "$(uname -m)" != arm64 ]]; then
  echo "arm64 iOS Simulator LibreOffice builds require Apple Silicon macOS" >&2
  exit 69
fi
if [[ -z "$checkout_dir" || -z "$build_dir" || "$checkout_dir" != /* ||
      "$build_dir" != /* || ! -x "$checkout_dir/engine/autogen.sh" ||
      -L "$checkout_dir" ]]; then
  echo "usage: $0 /absolute/collabora-checkout /absolute/separate/simulator-build" >&2
  exit 64
fi
if ! nfv_simulator_validate_policy; then
  echo "invalid Simulator policy/jobs/source mode or missing owned guard context (default remains20+8)" >&2
  exit 64
fi
checkout_dir=$(CDPATH= cd -- "$checkout_dir" && pwd -P)
if [[ -e "$build_dir" && ( ! -d "$build_dir" || -L "$build_dir" ) ]]; then
  echo "Simulator build path is not a real directory" >&2
  exit 73
fi
if [[ "$simulator_build_mode" == continue-guarded-v1 && ! -d "$build_dir" ]]; then
  echo "guarded Simulator continuation requires the retained build directory" >&2
  exit 73
fi
mkdir -p "$build_dir"
build_dir=$(CDPATH= cd -- "$build_dir" && pwd -P)
case "$build_dir/" in
  "$checkout_dir/"*)
    echo "Simulator build must be outside the engine checkout" >&2
    exit 64
    ;;
esac
repository_volume=$(df -Pk "$repository_root" | awk 'NR == 2 { print $1 }')
build_volume=$(df -Pk "$build_dir" | awk 'NR == 2 { print $1 }')
if [[ -z "$repository_volume" || "$build_volume" != "$repository_volume" ]]; then
  echo "Simulator build must remain on the repository's external volume" >&2
  exit 75
fi
if [[ "$simulator_resource_policy" == legacy-20-plus-8 ]]; then
  free_kib=$(df -Pk "$build_dir" | awk 'NR == 2 { print $4 }')
  if [[ ! "$free_kib" =~ ^[0-9]+$ ]] ||
      (( free_kib <= (minimum_free_gib + safety_reserve_gib) * 1024 * 1024 )); then
    echo "Simulator build would start at/below the ${minimum_free_gib}+${safety_reserve_gib} GiB stop threshold" >&2
    exit 75
  fi
fi


# Explicit source/graph-input phase: no autogen, cache-epoch completion, default
# engine make, static-input publication, normalization or package success.
if [[ "$producer_phase" == graph-input-v1 ]]; then
  [[ "$simulator_build_mode" == continue-guarded-v1 &&
     "$simulator_source_mode" == verify-only &&
     "$simulator_resource_policy" == observed-both-1gb-v1 &&
     -f "$build_dir/config_host.mk" && ! -L "$build_dir/config_host.mk" &&
     -f "$build_dir/autogen.input" && ! -L "$build_dir/autogen.input" &&
     -f "$checkout_dir/engine/Makefile.gbuild" && ! -L "$checkout_dir/engine/Makefile.gbuild" ]] || exit 64
  graph_expected_autogen=$(printf '%s\n' '--with-distro=CPiOS' '--enable-ios-simulator' \
    '--disable-symbols' '--disable-scripting' '--enable-werror' '--with-myspell-dicts' \
    '--with-parallelism=4' '--with-load-limit=4')
  [[ "$(<"$build_dir/autogen.input")" == "$graph_expected_autogen" ]] || exit 65
  [[ "${NFV_SIMULATOR_GRAPH_CONFIG_SHA256:-}" =~ ^[a-f0-9]{64}$ &&
     "${NFV_SIMULATOR_GRAPH_ENTRY_SHA256:-}" =~ ^[a-f0-9]{64}$ ]] || exit 65
  [[ "$(shasum -a 256 "$build_dir/config_host.mk" | sed 's/[[:space:]].*$//')" == "$NFV_SIMULATOR_GRAPH_CONFIG_SHA256" &&
     "$(shasum -a 256 "$checkout_dir/engine/Makefile.gbuild" | sed 's/[[:space:]].*$//')" == "$NFV_SIMULATOR_GRAPH_ENTRY_SHA256" ]] || exit 65
  graph_config=$(<"$build_dir/config_host.mk")
  [[ "$graph_config" == *iPhoneSimulator.platform/Developer/SDKs/iPhoneSimulator* &&
     "$graph_config" == *-mios-simulator-version-min=15.0* &&
     "$graph_config" != *iPhoneOS.platform/Developer/SDKs/iPhoneOS* ]] || exit 65
  . "$script_dir/joined-source-private-git.sh"
  nfv_joined_git_bind || exit 65
  if command -v brew >/dev/null; then
    make_prefix=$(brew --prefix make 2>/dev/null || true)
    if [[ -n "$make_prefix" && -d "$make_prefix/libexec/gnubin" ]]; then
      PATH="$make_prefix/libexec/gnubin:$PATH"
      export PATH
    fi
  fi
  make_version=$(make --version 2>/dev/null | sed -n '1p')
  if [[ "$make_version" != GNU\ Make\ 4.[2-9]* &&
        "$make_version" != GNU\ Make\ [5-9]* ]]; then
    echo "GNU Make 4.2 or newer is required: $make_version" >&2
    exit 69
  fi
  
  "$script_dir/write-security-build-metadata.sh" \
    "$checkout_dir" ios-simulator-arm64 "$build_dir" "$joined_transform_manifest"
  bash "$script_dir/run-with-ssd-floor.sh" "$build_dir" \
    1000000000 0 -- make -j "$jobs" -l "$jobs" \
      -f "$checkout_dir/engine/Makefile.gbuild" "BUILDDIR=$build_dir" \
      "MAKE=/usr/bin/false" \
      "gb_MKTEMP=/usr/bin/mktemp '$NFV_JOINED_GIT_PRIVATE_ROOT/tmp/gbuild.XXXXXXXXXX'" gbuildtojson
  nfv_joined_git_account || exit 65
  echo "Produced source/graph inputs only; whole affected union remains separately qualified."
  exit 0
fi

autogen_input="$build_dir/autogen.input"
expected_autogen_input=$(printf '%s\n' \
  '--with-distro=CPiOS' \
  '--enable-ios-simulator' \
  '--disable-symbols' \
  '--disable-scripting' \
  '--enable-werror' \
  '--with-myspell-dicts' \
  "--with-parallelism=$jobs" \
  "--with-load-limit=$jobs")
# Classify the actual cache before autogen or source-metadata stamping. A mode
# named fresh-v1 is not evidence that this retained directory was empty.
cache_epoch_admission=$(node "$repository_root/tools/libreoffice/ios-simulator-build-path-map.mjs" \
  --begin-cache-epoch "$checkout_dir" "$build_dir" "$simulator_build_mode" "$expected_autogen_input")
cache_epoch_origin=${cache_epoch_admission%%:*}
cache_epoch_id=${cache_epoch_admission#*:}
case "$cache_epoch_origin" in fresh|retained|migration) ;; *) exit 65 ;; esac
if [[ -e "$autogen_input" || -L "$autogen_input" ]]; then
  if [[ ! -f "$autogen_input" || -L "$autogen_input" ||
        "$(<"$autogen_input")" != "$expected_autogen_input" ]]; then
    echo "existing Simulator configuration differs from the guarded input" >&2
    exit 73
  fi
elif [[ "$simulator_build_mode" == continue-guarded-v1 ]]; then
  echo "guarded Simulator continuation requires the retained autogen.input" >&2
  exit 73
elif [[ "$cache_epoch_origin" != fresh ]]; then
  echo "nonempty Simulator build has no guarded autogen.input" >&2
  exit 73
else
  printf '%s\n' "$expected_autogen_input" > "$autogen_input"
fi
config_host="$build_dir/config_host.mk"
if [[ "$simulator_build_mode" == continue-guarded-v1 ]]; then
  if [[ ! -f "$config_host" || -L "$config_host" || ! -s "$config_host" ]]; then
    echo "guarded Simulator continuation requires the retained config_host.mk" >&2
    exit 73
  fi
  retained_config_host=$(<"$config_host")
  if [[ "$retained_config_host" != *iPhoneSimulator.platform/Developer/SDKs/iPhoneSimulator* ||
        "$retained_config_host" != *-mios-simulator-version-min=15.0* ||
        "$retained_config_host" == *iPhoneOS.platform/Developer/SDKs/iPhoneOS* ]]; then
    echo "retained Simulator configuration has a different platform" >&2
    exit 73
  fi
fi
if [[ -L "$build_dir/tmp" || ( -e "$build_dir/tmp" && ! -d "$build_dir/tmp" ) ]]; then
  echo "Simulator private temporary path must be an ordinary directory" >&2
  exit 73
fi

# Establish the strict canonical/volume/fresh configuration checkpoint before
# prerequisites can bootstrap the isolated HOME/TMPDIR inside this build.
command -v xcodebuild >/dev/null || { echo "Xcode is required" >&2; exit 69; }
command -v xcrun >/dev/null || { echo "xcrun is required" >&2; exit 69; }
if command -v brew >/dev/null; then
  make_prefix=$(brew --prefix make 2>/dev/null || true)
  if [[ -n "$make_prefix" && -d "$make_prefix/libexec/gnubin" ]]; then
    PATH="$make_prefix/libexec/gnubin:$PATH"
    export PATH
  fi
fi
make_version=$(make --version 2>/dev/null | sed -n '1p')
if [[ "$make_version" != GNU\ Make\ 4.[2-9]* &&
      "$make_version" != GNU\ Make\ [5-9]* ]]; then
  echo "GNU Make 4.2 or newer is required: $make_version" >&2
  exit 69
fi
sdk_version=$(xcrun --sdk iphonesimulator --show-sdk-version)
if [[ "$sdk_version" != 27.2 ]]; then
  echo "this pinned Simulator build requires iPhoneSimulator SDK 27.2" >&2
  exit 69
fi

# shellcheck source=/dev/null
. "$repository_root/third_party/libreoffice/revision.env"
if [[ "$(git -C "$checkout_dir" rev-parse HEAD)" != "$ENGINE_REVISION" ]]; then
  echo "Collabora checkout is not the pinned engine revision" >&2
  exit 65
fi
nfv_simulator_source_policy
# iOS resource set (0018) feeds main.xcd. Kept outside the hash-pinned
# NFV_SIMULATOR_POLICY block (tests/ios_simulator_cache_epoch.test.mjs).
if [[ "$simulator_source_mode" == verify-only ]]; then
  "$script_dir/apply-ios-resource-patches.sh" --verify-only "$checkout_dir"
else
  "$script_dir/apply-ios-resource-patches.sh" "$checkout_dir"
fi

guard_minimum=$minimum_free_gib
if [[ "$simulator_resource_policy" == observed-both-1gb-v1 ]]; then guard_minimum=$minimum_free_bytes; fi
mkdir -p "$build_dir/tmp" "$build_dir/workdir/NitroFileViewer"
export TMPDIR="$build_dir/tmp"
export LC_ALL=C
# Complete tracked-source attestation is a precondition, not only a post-build
# record. Continuations must already contain the separately pinned overlay.
"$script_dir/write-security-build-metadata.sh" \
  "$checkout_dir" ios-simulator-arm64 "$build_dir"
if [[ "$simulator_build_mode" == fresh-v1 ]]; then
  bash "$script_dir/run-with-ssd-floor.sh" "$build_dir" \
    "$guard_minimum" "$safety_reserve_gib" -- \
    "$checkout_dir/engine/autogen.sh"
fi
make_payload=(make -j "$jobs" -l "$jobs")
if [[ "$simulator_resource_policy" == observed-both-10gib-v1 || "$simulator_resource_policy" == observed-both-1gb-v1 ]]; then
  # A positional template bypasses Darwin mktemp -t's user-temp preference.
  # A make command-line variable also retains precedence in GNU submakes.
  private_mktemp_template="$build_dir/tmp/gbuild.XXXXXXXXXX"
  quoted_private_mktemp_template=${private_mktemp_template//\'/\'\\\'\'}
  make_payload+=("gb_MKTEMP=/usr/bin/mktemp '$quoted_private_mktemp_template'")
fi
bash "$script_dir/run-with-ssd-floor.sh" "$build_dir" \
  "$guard_minimum" "$safety_reserve_gib" -- \
  "${make_payload[@]}"

manifest="$build_dir/workdir/CustomTarget/ios/ios-all-static-libs.list"
if [[ ! -s "$config_host" || ! -s "$manifest" ]] ||
   ! rg -Fq 'iPhoneSimulator.platform/Developer/SDKs/iPhoneSimulator' "$config_host" ||
   ! rg -Fq -- '-mios-simulator-version-min=15.0' "$config_host" ||
   rg -Fq 'iPhoneOS.platform/Developer/SDKs/iPhoneOS' "$config_host"; then
  echo "built engine does not have the pinned arm64 Simulator configuration" >&2
  exit 65
fi
# NFV_SIMULATOR_POST_BUILD_REPORT_BEGIN
"$script_dir/verify-ios-simulator-static-inputs.sh" "$build_dir" \
  "$build_dir/workdir/NitroFileViewer/simulator-static-inputs.tsv" --publish-current
# NFV_SIMULATOR_POST_BUILD_REPORT_END
"$script_dir/write-security-build-metadata.sh" \
  "$checkout_dir" ios-simulator-arm64 "$build_dir"
free_kib=$(df -Pk "$build_dir" | awk 'NR == 2 { print $4 }')
if ! nfv_simulator_final_floor_allows "$free_kib"; then
  echo "Simulator build reached its ${simulator_resource_policy} final floor or unknown space" >&2
  exit 75
fi
if [[ "$cache_epoch_origin" == migration ]]; then
  # A warm make0 does not prove the targeted repair. Native supplies a separate
  # coordinator-accepted full-set completion receipt after actual verification.
  echo "Simulator cache migration remains pending independent repair verification."
else
  node "$repository_root/tools/libreoffice/ios-simulator-build-path-map.mjs" \
    --complete-cache-epoch "$checkout_dir" "$build_dir" "$cache_epoch_id"
fi
echo "Built arm64 iOS Simulator engine at $build_dir (static manifest: $manifest)"
