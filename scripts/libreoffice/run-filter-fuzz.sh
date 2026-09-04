#!/usr/bin/env bash

set -euo pipefail

script_directory=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
repository_root=$(CDPATH= cd -- "$script_directory/../.." && pwd -P)
compiler=${CXX:-clang++}
install_path=${LIBREOFFICE_INSTALL_PATH:-}
include_root=${LIBREOFFICE_INCLUDE_ROOT:-}
engine_source_root=${LIBREOFFICE_SOURCE_ROOT:-}
runs=${NITRO_FILE_VIEWER_FILTER_FUZZ_RUNS:-100}
duration_seconds=${NITRO_FILE_VIEWER_FILTER_FUZZ_SECONDS:-0}
timeout_ms=${NITRO_FILE_VIEWER_FILTER_FUZZ_TIMEOUT_MS:-15000}
cpu_seconds=${NITRO_FILE_VIEWER_FILTER_FUZZ_CPU_SECONDS:-8}
address_bytes=${NITRO_FILE_VIEWER_FILTER_FUZZ_ADDRESS_BYTES:-8589934592}
max_findings=${NITRO_FILE_VIEWER_FILTER_FUZZ_MAX_FINDINGS:-256}

if [[ -z "$install_path" && -n "${LIBREOFFICE_CONTENTS:-}" ]]; then
  install_path=$(CDPATH= cd -- "${LIBREOFFICE_CONTENTS}/.." && pwd -P)
fi
if [[ -z "$install_path" || -z "$include_root" || -z "$engine_source_root" ]]; then
  cat >&2 <<'USAGE'
Set the pinned Collabora host runtime, exact source checkout, and COKit headers:
  LIBREOFFICE_INSTALL_PATH=/path/to/CollaboraOffice.app          # macOS
  LIBREOFFICE_INSTALL_PATH=/path/to/collabora/instdir             # Linux
  LIBREOFFICE_SOURCE_ROOT=/path/to/pinned/collabora-checkout
  LIBREOFFICE_INCLUDE_ROOT=/path/to/pinned/collabora-checkout/engine/include

For the 1.0 release campaign also set:
  NITRO_FILE_VIEWER_FILTER_FUZZ_SECONDS=3600
USAGE
  exit 64
fi

# shellcheck source=/dev/null
. "$repository_root/third_party/libreoffice/revision.env"
engine_source_root=$(CDPATH= cd -- "$engine_source_root" && pwd -P)
include_root=$(CDPATH= cd -- "$include_root" && pwd -P)
expected_include_root=$(CDPATH= cd -- "$engine_source_root/engine/include" && pwd -P)
if [[ "$include_root" != "$expected_include_root" ]]; then
  echo "LIBREOFFICE_INCLUDE_ROOT must be the pinned checkout's engine/include directory" >&2
  exit 65
fi
actual_engine_revision=$(git -C "$engine_source_root" rev-parse HEAD 2>/dev/null || true)
if [[ "$actual_engine_revision" != "$ENGINE_REVISION" ]]; then
  echo "filter-host engine revision mismatch: expected $ENGINE_REVISION, got $actual_engine_revision" >&2
  exit 65
fi
for security_patch in \
  "$repository_root/third_party/libreoffice/patches/0001-force-inert-viewer-loads.patch" \
  "$repository_root/third_party/libreoffice/patches/0004-curl-8.21.0.patch"; do
  if ! git -C "$engine_source_root" apply --reverse --check "$security_patch" >/dev/null 2>&1; then
    echo "required security patch is not applied to the filter-host source: $security_patch" >&2
    exit 65
  fi
done
if [[ "$(uname -s)" == "Darwin" ]]; then
  ios_compatibility_patch="$repository_root/third_party/libreoffice/patches/0005-curl-no-tls-backend.patch"
  if ! git -C "$engine_source_root" apply --reverse --check \
      "$ios_compatibility_patch" >/dev/null 2>&1; then
    echo "required iOS compatibility patch is not applied to the Darwin filter host" >&2
    exit 65
  fi
fi
for numeric_contract in \
  "$runs:NITRO_FILE_VIEWER_FILTER_FUZZ_RUNS:1:1000000000" \
  "$duration_seconds:NITRO_FILE_VIEWER_FILTER_FUZZ_SECONDS:0:86400" \
  "$timeout_ms:NITRO_FILE_VIEWER_FILTER_FUZZ_TIMEOUT_MS:100:60000" \
  "$cpu_seconds:NITRO_FILE_VIEWER_FILTER_FUZZ_CPU_SECONDS:1:60" \
  "$address_bytes:NITRO_FILE_VIEWER_FILTER_FUZZ_ADDRESS_BYTES:536870912:68719476736" \
  "$max_findings:NITRO_FILE_VIEWER_FILTER_FUZZ_MAX_FINDINGS:1:10000"; do
  IFS=: read -r value name minimum maximum <<< "$numeric_contract"
  if [[ ! "$value" =~ ^(0|[1-9][0-9]*)$ ]] || (( value < minimum || value > maximum )); then
    echo "$name must be an integer from $minimum through $maximum" >&2
    exit 64
  fi
done
if ! command -v "$compiler" >/dev/null 2>&1; then
  echo "C++ compiler is unavailable: $compiler" >&2
  exit 69
fi
if [[ ! -f "$include_root/COKit/COKit.hxx" || \
      ! -f "$include_root/COKit/COKitInit.h" ]]; then
  echo "LIBREOFFICE_INCLUDE_ROOT does not contain the required COKit headers" >&2
  exit 66
fi
if [[ ! -d "$install_path" ]]; then
  echo "LIBREOFFICE_INSTALL_PATH is not a directory: $install_path" >&2
  exit 66
fi

case "$(uname -s)" in
  Darwin)
    network_guard=macos-sandbox
    memory_limit_mode=worker-Mach-resident-watchdog
    runtime_library=
    for candidate in \
      "$install_path/Contents/Frameworks/libsofficeapp.dylib" \
      "$install_path/Contents/Frameworks/libmergedlo.dylib"; do
      if [[ -f "$candidate" ]] && \
         nm -gU "$candidate" 2>/dev/null | \
           awk '$NF == "_cokit_hook_2" { found = 1 } END { exit(found ? 0 : 1) }'; then
        runtime_library=$candidate
        break
      fi
    done
    if [[ ! -x /usr/bin/sandbox-exec || -z "$runtime_library" ]]; then
      echo "A macOS LibreOffice app runtime and sandbox-exec are required" >&2
      exit 69
    fi
    /usr/bin/sandbox-exec -p '(version 1) (allow default) (deny network*)' /usr/bin/true
    link_flags=()
    ;;
  Linux)
    memory_limit_mode=worker-RLIMIT_AS
    runtime_library="$install_path/program/libsofficeapp.so"
    [[ -f "$runtime_library" ]] || runtime_library="$install_path/program/libmergedlo.so"
    if [[ ! -f "$runtime_library" ]]; then
      echo "The Linux LibreOffice runtime library is missing under $install_path/program" >&2
      exit 69
    fi
    mapfile -t non_loopback_interfaces < <(
      find /sys/class/net -mindepth 1 -maxdepth 1 -type l -printf '%f\n' 2>/dev/null | \
        sed '/^lo$/d'
    )
    if (( ${#non_loopback_interfaces[@]} == 0 )); then
      network_guard=external-none
    elif command -v bwrap >/dev/null 2>&1 && \
        bwrap --unshare-net --die-with-parent --dev-bind / / --proc /proc \
          --dev /dev -- /bin/true >/dev/null 2>&1; then
      network_guard=bubblewrap
    else
      cat >&2 <<'NETWORK'
No enforceable no-network boundary is available. Run this script inside the
dedicated builder container with `--network none`, or install usable bubblewrap.
The script will accept a container only when /sys/class/net contains `lo` alone.
NETWORK
      exit 77
    fi
    link_flags=(-ldl)
    ;;
  *)
    echo "LibreOffice filter fuzzing supports macOS and Linux hosts" >&2
    exit 69
    ;;
esac

runtime_metadata=${NITRO_FILE_VIEWER_FILTER_RUNTIME_METADATA:-$engine_source_root/engine/workdir/NitroFileViewer/filter-host-runtime.env}
if [[ ! -f "$runtime_metadata" ]]; then
  echo "Pinned filter-host runtime metadata is missing: $runtime_metadata" >&2
  exit 66
fi
runtime_sha256=$(shasum -a 256 "$runtime_library" | awk '{print $1}')
runtime_library_relative_path=${runtime_library#"$install_path"/}
engine_install_path=$(dirname "$runtime_library")
engine_install_path_relative=${engine_install_path#"$install_path"/}
cokit_header_sha256=$(shasum -a 256 "$include_root/COKit/COKit.hxx" | awk '{print $1}')
cokit_init_header_sha256=$(shasum -a 256 "$include_root/COKit/COKitInit.h" | awk '{print $1}')
for required_metadata in \
  "ENGINE_REVISION=$ENGINE_REVISION" \
  "SECURITY_PATCH_SHA256=$SECURITY_PATCH_SHA256" \
  "RUNTIME_LIBRARY_RELATIVE_PATH=$runtime_library_relative_path" \
  "RUNTIME_LIBRARY_SHA256=$runtime_sha256" \
  "COKIT_HEADER_SHA256=$cokit_header_sha256" \
  "COKIT_INIT_HEADER_SHA256=$cokit_init_header_sha256"; do
  if ! grep -Fxq "$required_metadata" "$runtime_metadata"; then
    echo "filter-host runtime provenance mismatch: $required_metadata" >&2
    exit 65
  fi
done
if [[ "$(uname -s)" == "Darwin" ]] && \
   ! grep -Fxq "IOS_COMPAT_PATCH_SHA256=$IOS_COMPAT_PATCH_SHA256" "$runtime_metadata"; then
  echo "filter-host runtime provenance is missing the iOS compatibility patch" >&2
  exit 65
fi
if ! grep -Eq '^PLATFORM=filter-host-(darwin|linux)-' "$runtime_metadata"; then
  echo "filter-host runtime metadata has an unsupported platform attestation" >&2
  exit 65
fi

fixture_directory="$repository_root/fixtures/office"
python3 "$repository_root/scripts/fixtures/verify_fixture_manifest.py" \
  "$fixture_directory/manifest.json"

artifact_directory="$repository_root/.artifacts/fuzz/libreoffice-filters"
build_directory="$artifact_directory/build"
mkdir -p "$build_directory"
worker="$build_directory/libreoffice-filter-fuzz-worker"

"$compiler" \
  -std=c++20 \
  -O1 \
  -g \
  -Wall \
  -Wextra \
  -Werror \
  -fno-omit-frame-pointer \
  -fno-sanitize-recover=undefined \
  -fsanitize=undefined \
  -DNITRO_FILE_VIEWER_ENABLE_LIBREOFFICEKIT \
  -I"$include_root" \
  "$repository_root/cpp/libreoffice/NitroLegacyPptCrypto.cpp" \
  "$repository_root/cpp/libreoffice/NitroLibreOfficeKitBridge.cpp" \
  "$repository_root/cpp/libreoffice/NitroLibreOfficeKitParsing.cpp" \
  "$repository_root/scripts/libreoffice/filter-fuzz-worker.cpp" \
  -lz \
  "${link_flags[@]}" \
  -o "$worker"

campaign_id=$(date -u +%Y%m%dT%H%M%SZ)
summary="$artifact_directory/campaign-$campaign_id.log"
worker_sha256=$(shasum -a 256 "$worker" | awk '{print $1}')
source_revision=$(git -C "$repository_root" rev-parse HEAD)
if [[ -n "$(git -C "$repository_root" status --porcelain --untracked-files=normal)" ]]; then
  package_worktree_state=dirty
else
  package_worktree_state=clean
fi
bridge_source_sha256=$(shasum -a 256 "$repository_root/cpp/libreoffice/NitroLibreOfficeKitBridge.cpp" | awk '{print $1}')
bridge_header_sha256=$(shasum -a 256 "$repository_root/cpp/libreoffice/NitroLibreOfficeKitBridge.hpp" | awk '{print $1}')
legacy_ppt_crypto_source_sha256=$(shasum -a 256 "$repository_root/cpp/libreoffice/NitroLegacyPptCrypto.cpp" | awk '{print $1}')
legacy_ppt_crypto_header_sha256=$(shasum -a 256 "$repository_root/cpp/libreoffice/NitroLegacyPptCrypto.hpp" | awk '{print $1}')
parsing_source_sha256=$(shasum -a 256 "$repository_root/cpp/libreoffice/NitroLibreOfficeKitParsing.cpp" | awk '{print $1}')
parsing_header_sha256=$(shasum -a 256 "$repository_root/cpp/libreoffice/NitroLibreOfficeKitParsing.hpp" | awk '{print $1}')
worker_source_sha256=$(shasum -a 256 "$repository_root/scripts/libreoffice/filter-fuzz-worker.cpp" | awk '{print $1}')
runner_source_sha256=$(shasum -a 256 "$repository_root/scripts/libreoffice/run-filter-fuzz.mjs" | awk '{print $1}')
shell_source_sha256=$(shasum -a 256 "$repository_root/scripts/libreoffice/run-filter-fuzz.sh" | awk '{print $1}')
fixture_manifest_sha256=$(shasum -a 256 "$fixture_directory/manifest.json" | awk '{print $1}')
runtime_metadata_sha256=$(shasum -a 256 "$runtime_metadata" | awk '{print $1}')
if [[ "$network_guard" == external-none ]]; then
  export NFV_FILTER_FUZZ_EXTERNAL_NETWORK_NONE=1
fi

{
  printf '%s\n' \
    "CAMPAIGN_STARTED_UTC=$campaign_id" \
    "PACKAGE_SOURCE_REVISION=$source_revision" \
    "PACKAGE_WORKTREE_STATE=$package_worktree_state" \
    "ENGINE_REVISION=$ENGINE_REVISION" \
    "SECURITY_PATCH_SHA256=$SECURITY_PATCH_SHA256" \
    "REQUESTED_MUTATIONS=$runs" \
    "MINIMUM_DURATION_SECONDS=$duration_seconds" \
    "PER_INPUT_TIMEOUT_MS=$timeout_ms" \
    "PER_INPUT_CPU_SECONDS=$cpu_seconds" \
    "PER_INPUT_ADDRESS_BYTES=$address_bytes" \
    "MAXIMUM_RETAINED_FINDINGS=$max_findings" \
    "MEMORY_LIMIT_MODE=$memory_limit_mode" \
    "DISPOSABLE_PROCESS_PER_INPUT=true" \
    "SUCCESSFUL_WORKER_EXIT=explicit-document-and-engine-cleanup-then-_exit" \
    "NETWORK_GUARD=$network_guard" \
    "SANITIZER=undefined" \
    "SANITIZER_SCOPE=project-owned-worker-and-bridge" \
    "ENGINE_SANITIZER_ATTESTATION=${NITRO_FILE_VIEWER_ENGINE_SANITIZER_ATTESTATION:-unverified-prebuilt-runtime}" \
    "ENGINE_INSTALL_PATH_RELATIVE=$engine_install_path_relative" \
    "RUNTIME_LIBRARY_SHA256=$runtime_sha256" \
    "RUNTIME_METADATA_SHA256=$runtime_metadata_sha256" \
    "COKIT_HEADER_SHA256=$cokit_header_sha256" \
    "COKIT_INIT_HEADER_SHA256=$cokit_init_header_sha256" \
    "BRIDGE_SOURCE_SHA256=$bridge_source_sha256" \
    "BRIDGE_HEADER_SHA256=$bridge_header_sha256" \
    "LEGACY_PPT_CRYPTO_SOURCE_SHA256=$legacy_ppt_crypto_source_sha256" \
    "LEGACY_PPT_CRYPTO_HEADER_SHA256=$legacy_ppt_crypto_header_sha256" \
    "PARSING_SOURCE_SHA256=$parsing_source_sha256" \
    "PARSING_HEADER_SHA256=$parsing_header_sha256" \
    "WORKER_SOURCE_SHA256=$worker_source_sha256" \
    "RUNNER_SOURCE_SHA256=$runner_source_sha256" \
    "SHELL_SOURCE_SHA256=$shell_source_sha256" \
    "FIXTURE_MANIFEST_SHA256=$fixture_manifest_sha256" \
    "WORKER_SHA256=$worker_sha256"
  "$compiler" --version | sed -n '1p'
  node --version
  node "$repository_root/scripts/libreoffice/run-filter-fuzz.mjs" \
    --worker "$worker" \
    --program "$engine_install_path" \
    --fixtures "$fixture_directory" \
    --artifacts "$artifact_directory" \
    --runs "$runs" \
    --seconds "$duration_seconds" \
    --timeout-ms "$timeout_ms" \
    --cpu-seconds "$cpu_seconds" \
    --address-bytes "$address_bytes" \
    --max-findings "$max_findings" \
    --campaign-id "$campaign_id" \
    --network-guard "$network_guard"
  python3 "$repository_root/scripts/fixtures/verify_fixture_manifest.py" \
    "$fixture_directory/manifest.json"
} 2>&1 | tee "$summary"

echo "Retained LibreOffice filter fuzz evidence at $summary"
