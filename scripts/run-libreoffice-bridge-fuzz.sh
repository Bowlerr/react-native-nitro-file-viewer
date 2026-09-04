#!/usr/bin/env bash
set -euo pipefail

script_dir="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)"
repository_root="$(CDPATH= cd -- "$script_dir/.." && pwd -P)"
compiler="${CXX:-clang++}"
evidence_tool="$repository_root/scripts/verify-fuzz-evidence.mjs"
artifact_directory="$repository_root/.artifacts/fuzz/libreoffice-bridge"
temporary_parent="$repository_root/.artifacts/fuzz/tmp"
mkdir -p "$artifact_directory" "$temporary_parent"
temporary_root="$(mktemp -d "$temporary_parent/libreoffice-bridge.XXXXXX")"
cleanup_workspace=0
cleanup() {
  if (( cleanup_workspace == 1 )); then
    case "$temporary_root" in
      "$temporary_parent"/libreoffice-bridge.*) rm -rf -- "$temporary_root" ;;
    esac
  else
    echo "Retained failed bridge fuzz workspace at $temporary_root" >&2
  fi
}
trap cleanup EXIT

runs="${NITRO_FILE_VIEWER_BRIDGE_FUZZ_RUNS:-5000}"
if [[ ! "$runs" =~ ^[1-9][0-9]*$ ]]; then
  echo "NITRO_FILE_VIEWER_BRIDGE_FUZZ_RUNS must be a positive integer" >&2
  exit 64
fi
duration_seconds="${NITRO_FILE_VIEWER_BRIDGE_FUZZ_SECONDS:-0}"
if [[ ! "$duration_seconds" =~ ^[0-9]+$ ]] || (( duration_seconds > 86400 )); then
  echo "NITRO_FILE_VIEWER_BRIDGE_FUZZ_SECONDS must be an integer from 0 through 86400" >&2
  exit 64
fi
if ! command -v "$compiler" >/dev/null 2>&1; then
  echo "C++ compiler is unavailable: $compiler" >&2
  exit 69
fi

campaign_id="$(date -u +%Y%m%dT%H%M%SZ)"
campaign_directory="$artifact_directory/campaign-$campaign_id"
summary="$campaign_directory/campaign.log"
retained_corpus="$temporary_root/retained-corpus"
runtime_temporary="$temporary_root/runtime-tmp"
toolchain_identity="$temporary_root/toolchain.txt"
mkdir -p "$runtime_temporary" "$retained_corpus"

node "$evidence_tool" prepare \
  --evidence-root "$campaign_directory" \
  --working-root "$temporary_root" \
  --runner libreoffice-bridge \
  --campaign-id "$campaign_id" \
  --requested-mutations "$runs" \
  --minimum-duration-seconds "$duration_seconds" \
  --engine deterministic-coverage-guided \
  --sanitizer undefined \
  --coverage trace-pc-guard \
  --production "$repository_root/cpp/libreoffice/NitroLegacyPptCrypto.cpp" \
  --production "$repository_root/cpp/libreoffice/NitroLegacyPptCrypto.hpp" \
  --production "$repository_root/cpp/libreoffice/NitroLibreOfficeKitBridge.cpp" \
  --production "$repository_root/cpp/libreoffice/NitroLibreOfficeKitBridge.hpp" \
  --production "$repository_root/cpp/libreoffice/NitroLibreOfficeKitParsing.cpp" \
  --production "$repository_root/cpp/libreoffice/NitroLibreOfficeKitParsing.hpp" \
  --harness "$repository_root/tests/libreoffice_bridge_fuzzer.cpp" \
  --harness "$repository_root/tests/libreoffice_bridge_fuzz_runner.cpp" \
  --tooling "$repository_root/scripts/run-libreoffice-bridge-fuzz.sh" \
  --tooling "$repository_root/scripts/verify-fuzz-evidence.mjs" \
  --tooling "$repository_root/scripts/e2e/seal-evidence-tree.mjs" \
  --corpus-manifest "$repository_root/tests/corpora/libreoffice_bridge.manifest.json" \
  --seed-manifest "$repository_root/tests/corpora/libreoffice_bridge.manifest.json" \
  --seed-corpus "$repository_root/tests/corpora/libreoffice_bridge"

snapshot_tool="$campaign_directory/inputs/tooling/scripts/verify-fuzz-evidence.mjs"
snapshot_production="$campaign_directory/inputs/production"
snapshot_harness="$campaign_directory/inputs/harness"
node "$snapshot_tool" verify-inputs --evidence-root "$campaign_directory"

set +e
{
  printf '%s\n' \
    "NODE_VERSION=$(node --version)" \
    "CXX_COMMAND=$compiler" \
    'UBSAN_RECOVERY=disabled' \
    'COVERAGE_SCOPE=production-bridge-and-parser'
  "$compiler" --version
  compiler_path="$(command -v "$compiler")"
  shasum -a 256 "$compiler_path"
  uname -a
} > "$toolchain_identity"

bridge_object="$temporary_root/bridge.o"
legacy_crypto_object="$temporary_root/legacy-ppt-crypto.o"
parsing_object="$temporary_root/parsing.o"
target_object="$temporary_root/target.o"
runner_object="$temporary_root/runner.o"
binary="$temporary_root/libreoffice-bridge-fuzzer"
production_flags=(
  -std=c++20
  -O1
  -g
  -Wall
  -Wextra
  -Werror
  -fno-omit-frame-pointer
  -fno-sanitize-recover=undefined
  -fsanitize=undefined
  -fsanitize-coverage=trace-pc-guard
)
harness_flags=(
  -std=c++20
  -O1
  -g
  -Wall
  -Wextra
  -Werror
  -fno-omit-frame-pointer
  -fno-sanitize-recover=undefined
  -fsanitize=undefined
)
"$compiler" "${production_flags[@]}" -c \
  "$snapshot_production/cpp/libreoffice/NitroLegacyPptCrypto.cpp" \
  -o "$legacy_crypto_object"
"$compiler" "${production_flags[@]}" -c \
  "$snapshot_production/cpp/libreoffice/NitroLibreOfficeKitBridge.cpp" \
  -o "$bridge_object"
"$compiler" "${production_flags[@]}" -c \
  "$snapshot_production/cpp/libreoffice/NitroLibreOfficeKitParsing.cpp" \
  -o "$parsing_object"
"$compiler" "${harness_flags[@]}" -c \
  -I"$snapshot_production/cpp/libreoffice" \
  "$snapshot_harness/tests/libreoffice_bridge_fuzzer.cpp" \
  -o "$target_object"
"$compiler" "${harness_flags[@]}" -c \
  "$snapshot_harness/tests/libreoffice_bridge_fuzz_runner.cpp" \
  -o "$runner_object"
"$compiler" \
  -fno-sanitize-recover=undefined \
  -fsanitize=undefined \
  "$legacy_crypto_object" "$bridge_object" "$parsing_object" \
  "$target_object" "$runner_object" \
  -lz \
  -o "$binary"

stage_output="$(node "$snapshot_tool" stage \
  --evidence-root "$campaign_directory" \
  --launcher native-executable \
  --entrypoint libreoffice-bridge-fuzzer \
  --binary "libreoffice-bridge-fuzzer=$binary")"
staged_digest="${stage_output##*STAGED_ARTIFACTS_SHA256=}"
if [[ ! "$staged_digest" =~ ^[0-9a-f]{64}$ ]]; then
  echo "Failed to obtain the staged bridge fuzz-binary digest" >&2
  exit 65
fi
staged_binary="$campaign_directory/staged/libreoffice-bridge-fuzzer/libreoffice-bridge-fuzzer"

{
  printf '%s\n' \
    "CAMPAIGN_STARTED_UTC=$campaign_id" \
    "REQUESTED_MUTATIONS=$runs" \
    "MINIMUM_DURATION_SECONDS=$duration_seconds" \
    'FUZZ_ENGINE=deterministic-coverage-guided' \
    'SANITIZER=undefined' \
    'COVERAGE=trace-pc-guard' \
    "STAGED_ARTIFACTS_SHA256=$staged_digest" \
    'RANDOM_SEED=1313232458' \
    'MAX_INPUT_BYTES=8192' \
    'SANITIZER_RECOVERY=disabled' \
    'SOURCE_INVARIANT=immutable-input-buffer' \
    'TARGET_TEMP_POLICY=project-artifacts-workspace'
  "$compiler" --version | sed -n '1p'
  (
    cd "$temporary_root"
    TMPDIR="$runtime_temporary" "$staged_binary" \
      "$campaign_directory/inputs/seed-corpus" \
      "$retained_corpus" \
      "$runs" \
      "$duration_seconds"
  )
} 2>&1 | tee "$summary"
fuzz_exit_code="${PIPESTATUS[0]}"
set -e

current_reproducers="$(find "$retained_corpus" -type f \
  -name 'current-input-*' -print | wc -l | tr -d ' ')"
if (( fuzz_exit_code != 0 || current_reproducers != 0 )); then
  security_findings="$current_reproducers"
  if (( security_findings == 0 )); then security_findings=1; fi
  printf '%s\n' \
    "FUZZ_PROCESS_EXIT_CODE=$fuzz_exit_code" \
    "FUZZ_SECURITY_FINDINGS=$security_findings" \
    "FUZZ_CURRENT_REPRODUCERS=$current_reproducers" \
    'FUZZ_RESULT=FAIL' | tee -a "$summary"
  failure_artifacts="$temporary_root/failure-artifacts"
  mkdir -p "$failure_artifacts/retained-corpus" \
    "$failure_artifacts/runtime-tmp"
  printf '%s\n' "$fuzz_exit_code" > "$failure_artifacts/process-exit-code.txt"
  cp -R "$retained_corpus/." "$failure_artifacts/retained-corpus/"
  cp -R "$runtime_temporary/." "$failure_artifacts/runtime-tmp/"
  node "$snapshot_tool" finalize \
    --evidence-root "$campaign_directory" \
    --status FAIL \
    --log "$summary" \
    --toolchain "$toolchain_identity" \
    --output "failure-artifacts=$failure_artifacts"
  node "$snapshot_tool" verify \
    --evidence-root "$campaign_directory" \
    --required-duration-seconds 0
  echo "Retained sealed failed bridge fuzz evidence at $campaign_directory" >&2
  exit 65
fi
printf '%s\n' \
  'FUZZ_PROCESS_EXIT_CODE=0' \
  'FUZZ_SECURITY_FINDINGS=0' \
  'FUZZ_CURRENT_REPRODUCERS=0' \
  'FUZZ_RESULT=PASS' | tee -a "$summary"

node "$snapshot_tool" finalize \
  --evidence-root "$campaign_directory" \
  --log "$summary" \
  --toolchain "$toolchain_identity" \
  --output "bridge-retained-corpus=$retained_corpus"
node "$snapshot_tool" verify \
  --evidence-root "$campaign_directory" \
  --required-duration-seconds "$duration_seconds"
cleanup_workspace=1
echo "Retained immutable-input LibreOffice bridge fuzz evidence at $campaign_directory"
