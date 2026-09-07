#!/usr/bin/env bash
set -euo pipefail

project_dir="$(cd "$(dirname "$0")/.." && pwd -P)"
evidence_tool="$project_dir/scripts/verify-fuzz-evidence.mjs"
artifact_directory="$project_dir/.artifacts/fuzz/ios-detector"
temporary_parent="$project_dir/.artifacts/fuzz/tmp"
mkdir -p "$artifact_directory" "$temporary_parent"
build_dir="$(mktemp -d "$temporary_parent/ios-detector.XXXXXX")"
cleanup_workspace=0
cleanup() {
  local original_status=$?
  local cleanup_status=0
  trap - EXIT
  set +e
  if (( original_status == 0 && cleanup_workspace == 1 )); then
    case "$build_dir" in
      "$temporary_parent"/ios-detector.*)
        rm -rf -- "$build_dir"
        cleanup_status=$?
        ;;
      *) cleanup_status=65 ;;
    esac
    if (( cleanup_status != 0 )); then
      original_status=$cleanup_status
      echo "Could not remove completed iOS fuzz workspace at $build_dir" >&2
    fi
  else
    if (( original_status == 0 )); then original_status=65; fi
    echo "Retained failed iOS fuzz workspace at $build_dir" >&2
  fi
  exit "$original_status"
}
trap cleanup EXIT

runs="${NITRO_FILE_VIEWER_FUZZ_RUNS:-2000}"
if [[ ! "$runs" =~ ^[1-9][0-9]*$ ]]; then
  echo "NITRO_FILE_VIEWER_FUZZ_RUNS must be a positive integer" >&2
  exit 64
fi
duration_seconds="${NITRO_FILE_VIEWER_FUZZ_SECONDS:-0}"
if [[ ! "$duration_seconds" =~ ^[0-9]+$ ]] || (( duration_seconds > 86400 )); then
  echo "NITRO_FILE_VIEWER_FUZZ_SECONDS must be an integer from 0 through 86400" >&2
  exit 64
fi
default_sanitizer=none
if (( duration_seconds >= 3600 )); then
  default_sanitizer=address
fi
sanitizer="${NITRO_FILE_VIEWER_IOS_FUZZ_SANITIZER:-$default_sanitizer}"
# Guard optional expansions below: Bash 3.2 treats empty arrays as unset under -u.
swift_sanitizer_flags=()
clang_sanitizer_flags=()
case "$sanitizer" in
  none)
    if (( duration_seconds >= 3600 )); then
      echo "Release-duration iOS fuzzing requires AddressSanitizer" >&2
      exit 64
    fi
    ;;
  address)
    swift_sanitizer_flags=(-sanitize=address)
    clang_sanitizer_flags=(-fsanitize=address)
    ;;
  *)
    echo "NITRO_FILE_VIEWER_IOS_FUZZ_SANITIZER must be none or address" >&2
    exit 64
    ;;
esac

developer_dir_source=explicit-nitro-environment
if [[ -n "${NITRO_FILE_VIEWER_IOS_DEVELOPER_DIR:-}" ]]; then
  selected_developer_dir="$NITRO_FILE_VIEWER_IOS_DEVELOPER_DIR"
elif [[ -n "${DEVELOPER_DIR:-}" ]]; then
  selected_developer_dir="$DEVELOPER_DIR"
  developer_dir_source=explicit-developer-environment
elif [[ "$sanitizer" == address ]]; then
  selected_developer_dir=/Library/Developer/CommandLineTools
  developer_dir_source=repository-asan-compatible-clt-default
else
  selected_developer_dir="$(xcode-select -p)"
  developer_dir_source=xcode-select-default
fi
if [[ "$selected_developer_dir" != /* ]] ||
  [[ "$selected_developer_dir" == *[$'\r\n']* ]] ||
  [[ ! -d "$selected_developer_dir" ]]; then
  echo "The selected Apple developer toolchain must be an existing absolute directory" >&2
  exit 64
fi
selected_developer_dir="$(cd "$selected_developer_dir" && pwd -P)"
export DEVELOPER_DIR="$selected_developer_dir"
node_executable="$(node -p 'process.execPath')"
if [[ "$node_executable" != /* ]] ||
  [[ "$node_executable" == *[$'\r\n']* ]] ||
  [[ ! -x "$node_executable" ]]; then
  echo "The selected Node.js executable is not an executable absolute path" >&2
  exit 64
fi

campaign_id="$(date -u +%Y%m%dT%H%M%SZ)"
campaign_directory="$artifact_directory/campaign-$campaign_id"
summary="$campaign_directory/campaign.log"
module_cache="$build_dir/module-cache"
seed_corpus="$build_dir/seed-corpus"
seed_manifest="$build_dir/seed-transformations.json"
toolchain_identity="$build_dir/toolchain.txt"
runtime_temporary="$build_dir/runtime-tmp"
seed_names_file="$build_dir/source-seed-paths.txt"
mkdir -p "$seed_corpus" "$runtime_temporary"

"$node_executable" "$evidence_tool" source-list \
  --manifest "$project_dir/fixtures/office/manifest.json" \
  --source-root "$project_dir/fixtures/office" > "$seed_names_file"
seed_names=()
while IFS= read -r seed_name; do
  seed_names+=("$seed_name")
done < "$seed_names_file"
seed_source_arguments=()
for seed_name in "${seed_names[@]}"; do
  seed_destination="$seed_corpus/$seed_name"
  mkdir -p "$(dirname "$seed_destination")"
  cp "$project_dir/fixtures/office/$seed_name" "$seed_destination"
  seed_source_arguments+=(
    --seed-source "$seed_name=$project_dir/fixtures/office/$seed_name"
  )
done

"$node_executable" "$evidence_tool" seed-manifest \
  --runner ios-detector \
  --seed-corpus "$seed_corpus" \
  --output "$seed_manifest" \
  "${seed_source_arguments[@]}"

"$node_executable" "$evidence_tool" prepare \
  --evidence-root "$campaign_directory" \
  --working-root "$build_dir" \
  --runner ios-detector \
  --campaign-id "$campaign_id" \
  --requested-mutations "$runs" \
  --minimum-duration-seconds "$duration_seconds" \
  --engine swift-coverage-guided \
  --sanitizer "$sanitizer" \
  --coverage llvm-instrumentation-profile \
  --production "$project_dir/ios/FileFormatDetector.swift" \
  --harness "$project_dir/ios/tests/TestTypes.swift" \
  --harness "$project_dir/ios/tests/asan_runtime_probe.c" \
  --harness "$project_dir/ios/tests/detector_fuzzer.swift" \
  --harness "$project_dir/ios/tests/detector_coverage_fuzz.swift" \
  --harness "$project_dir/ios/tests/detector_fuzz_coverage.c" \
  --tooling "$project_dir/scripts/run-ios-detector-fuzz.sh" \
  --tooling "$project_dir/scripts/run-fuzz-process-with-startup-watchdog.mjs" \
  --tooling "$project_dir/scripts/verify-fuzz-evidence.mjs" \
  --tooling "$project_dir/scripts/e2e/seal-evidence-tree.mjs" \
  --corpus-manifest "$project_dir/fixtures/office/manifest.json" \
  --seed-manifest "$seed_manifest" \
  --seed-corpus "$seed_corpus"

snapshot_tool="$campaign_directory/inputs/tooling/scripts/verify-fuzz-evidence.mjs"
snapshot_watchdog="$campaign_directory/inputs/tooling/scripts/run-fuzz-process-with-startup-watchdog.mjs"
snapshot_production="$campaign_directory/inputs/production/ios/FileFormatDetector.swift"
snapshot_harness="$campaign_directory/inputs/harness"
"$node_executable" "$snapshot_tool" verify-inputs --evidence-root "$campaign_directory"

seed_arguments=()
for seed_name in "${seed_names[@]}"; do
  seed_arguments+=("$campaign_directory/inputs/seed-corpus/$seed_name")
done

sdk_path="$(xcrun --sdk macosx --show-sdk-path)"
sdk_version="$(xcrun --sdk macosx --show-sdk-version)"
sdk_build_version="$(xcrun --sdk macosx --show-sdk-build-version)"
clang_resource_directory="$(xcrun --sdk macosx clang -print-resource-dir)"
asan_runtime_path="$clang_resource_directory/lib/darwin/libclang_rt.asan_osx_dynamic.dylib"
if [[ ! -f "$sdk_path/SDKSettings.json" ]]; then
  echo "The selected Apple developer toolchain has no hashable macOS SDK settings" >&2
  exit 69
fi
if [[ "$sanitizer" == address && ! -f "$asan_runtime_path" ]]; then
  echo "The selected Apple developer toolchain has no macOS AddressSanitizer runtime" >&2
  exit 69
fi
{
  printf '%s\n' \
    "NODE_VERSION=$("$node_executable" --version)" \
    "NODE_EXECUTABLE_PATH=$node_executable" \
    "NODE_EXECUTABLE_SHA256=$(shasum -a 256 "$node_executable" | awk '{print $1}')" \
    "APPLE_DEVELOPER_DIR=$selected_developer_dir" \
    "APPLE_DEVELOPER_DIR_SELECTION=$developer_dir_source" \
    "MACOS_SDK_PATH=$sdk_path" \
    "MACOS_SDK_VERSION=$sdk_version" \
    "MACOS_SDK_BUILD_VERSION=$sdk_build_version" \
    "MACOS_SDK_SETTINGS_SHA256=$(shasum -a 256 "$sdk_path/SDKSettings.json" | awk '{print $1}')" \
    "CLANG_RESOURCE_DIRECTORY=$clang_resource_directory" \
    "SWIFT_SANITIZER=$sanitizer"
  xcrun --sdk macosx swiftc --version
  xcrun --sdk macosx clang --version
  xcrun --sdk macosx llvm-profdata --version
  xcrun --sdk macosx llvm-cov --version
  if [[ "$selected_developer_dir" == */Contents/Developer ]]; then
    xcodebuild -version
  else
    printf '%s\n' 'XCODEBUILD_VERSION=NOT_APPLICABLE_COMMAND_LINE_TOOLS'
  fi
  if [[ "$selected_developer_dir" == /Library/Developer/CommandLineTools ]]; then
    pkgutil --pkg-info=com.apple.pkg.CLTools_Executables
  else
    printf '%s\n' 'CLT_PACKAGE_RECEIPT=NOT_SELECTED'
  fi
  sw_vers
  for tool in swiftc swift-frontend clang ld llvm-profdata llvm-cov; do
    tool_path="$(xcrun --sdk macosx --find "$tool")"
    printf 'APPLE_TOOL_PATH[%s]=%s\n' "$tool" "$tool_path"
    printf 'APPLE_TOOL_SHA256[%s]=%s\n' \
      "$tool" "$(shasum -a 256 "$tool_path" | awk '{print $1}')"
  done
  if [[ "$sanitizer" == address ]]; then
    printf '%s\n' \
      "ASAN_RUNTIME_PATH=$asan_runtime_path" \
      "ASAN_RUNTIME_SHA256=$(shasum -a 256 "$asan_runtime_path" | awk '{print $1}')"
  else
    printf '%s\n' 'ASAN_RUNTIME_PATH=NOT_REQUIRED' 'ASAN_RUNTIME_SHA256=NOT_REQUIRED'
  fi
} > "$toolchain_identity"

startup_watchdog_seconds=15
asan_probe_timeout_seconds=10
if [[ "$sanitizer" == address ]]; then
  asan_probe_binary="$build_dir/asan-runtime-probe"
  asan_probe_log="$build_dir/asan-runtime-probe.log"
  xcrun --sdk macosx clang \
    -Wall \
    -Wextra \
    -Werror \
    -fno-omit-frame-pointer \
    -fsanitize=address \
    "$snapshot_harness/ios/tests/asan_runtime_probe.c" \
    -o "$asan_probe_binary"
  set +e
  ASAN_OPTIONS='abort_on_error=1:halt_on_error=1' \
  TMPDIR="$runtime_temporary" \
    "$node_executable" "$snapshot_watchdog" \
    --binary "$asan_probe_binary" \
    --cwd "$build_dir" \
    --marker NFV_ASAN_RUNTIME_READY \
    --timeout-milliseconds "$((asan_probe_timeout_seconds * 1000))" \
    --diagnostic-prefix ASAN_RUNTIME_PROBE \
    -- \
    2>&1 | tee "$asan_probe_log"
  asan_probe_exit_code="${PIPESTATUS[0]}"
  set -e
  if (( asan_probe_exit_code != 0 )); then
    printf '%s\n' \
      'ASAN_RUNTIME_PROBE_RESULT=FAIL' \
      "ASAN_RUNTIME_PROBE_TIMEOUT_SECONDS=$asan_probe_timeout_seconds" \
      >> "$toolchain_identity"
    echo "The selected Apple developer toolchain AddressSanitizer runtime cannot start reliably on this host." >&2
    echo "Select a compatible pinned toolchain with NITRO_FILE_VIEWER_IOS_DEVELOPER_DIR or DEVELOPER_DIR; ASan remains mandatory for release-duration fuzzing." >&2
    echo "Retained the prepared input snapshot at $campaign_directory" >&2
    echo "Retained the ASan preflight log and binary in $build_dir" >&2
    exit 69
  fi
  printf '%s\n' \
    'ASAN_RUNTIME_PROBE_RESULT=PASS' \
    "ASAN_RUNTIME_PROBE_SHA256=$(shasum -a 256 "$asan_probe_binary" | awk '{print $1}')" \
    >> "$toolchain_identity"
else
  printf '%s\n' 'ASAN_RUNTIME_PROBE_RESULT=NOT_REQUIRED' >> "$toolchain_identity"
fi

xcrun --sdk macosx swiftc \
  -swift-version 5 \
  -module-cache-path "$module_cache" \
  -parse-as-library \
  -whole-module-optimization \
  -profile-generate \
  -profile-coverage-mapping \
  ${swift_sanitizer_flags[@]+"${swift_sanitizer_flags[@]}"} \
  -emit-object \
  "$snapshot_production" \
  "$snapshot_harness/ios/tests/TestTypes.swift" \
  "$snapshot_harness/ios/tests/detector_fuzzer.swift" \
  -o "$build_dir/detector-target.o"

xcrun --sdk macosx clang \
  -Wall \
  -Wextra \
  -Werror \
  -fno-omit-frame-pointer \
  ${clang_sanitizer_flags[@]+"${clang_sanitizer_flags[@]}"} \
  -c "$snapshot_harness/ios/tests/detector_fuzz_coverage.c" \
  -o "$build_dir/coverage.o"

xcrun --sdk macosx swiftc \
  -swift-version 5 \
  -module-cache-path "$module_cache" \
  -parse-as-library \
  ${swift_sanitizer_flags[@]+"${swift_sanitizer_flags[@]}"} \
  "$snapshot_harness/ios/tests/detector_coverage_fuzz.swift" \
  -emit-object \
  -o "$build_dir/runner.o"

xcrun --sdk macosx swiftc \
  -profile-generate \
  ${swift_sanitizer_flags[@]+"${swift_sanitizer_flags[@]}"} \
  "$build_dir/runner.o" \
  "$build_dir/detector-target.o" \
  "$build_dir/coverage.o" \
  -o "$build_dir/detector-coverage-fuzz"

stage_output="$("$node_executable" "$snapshot_tool" stage \
  --evidence-root "$campaign_directory" \
  --launcher node-supervised-native-executable \
  --entrypoint detector-coverage-fuzz \
  --binary "ios-detector-fuzz=$build_dir/detector-coverage-fuzz")"
staged_digest="${stage_output##*STAGED_ARTIFACTS_SHA256=}"
if [[ ! "$staged_digest" =~ ^[0-9a-f]{64}$ ]]; then
  echo "Failed to obtain the staged iOS fuzz-binary digest" >&2
  exit 65
fi
staged_binary="$campaign_directory/staged/ios-detector-fuzz/detector-coverage-fuzz"

set +e
{
  printf '%s\n' \
    "CAMPAIGN_STARTED_UTC=$campaign_id" \
    "REQUESTED_MUTATIONS=$runs" \
    "MINIMUM_DURATION_SECONDS=$duration_seconds" \
    "FUZZ_ENGINE=swift-coverage-guided" \
    "SANITIZER=$sanitizer" \
    "COVERAGE=llvm-instrumentation-profile" \
    "STAGED_ARTIFACTS_SHA256=$staged_digest" \
    "RANDOM_SEED=4e4656434f56465a" \
    "MAX_INPUT_BYTES=2097152" \
    "PER_INPUT_TIMEOUT_SECONDS=2" \
    "MAX_PEAK_RSS_BYTES=536870912" \
    "SOURCE_INVARIANT=byte-for-byte" \
    "TARGET_TEMP_POLICY=project-artifacts-workspace"
  xcrun --sdk macosx swiftc --version | sed -n '1p'
  (
    cd "$build_dir"
    ASAN_OPTIONS='abort_on_error=1:halt_on_error=1' \
    TMPDIR="$runtime_temporary" \
    LLVM_PROFILE_FILE="$build_dir/detector.profraw" \
      "$node_executable" "$snapshot_watchdog" \
      --binary "$staged_binary" \
      --cwd "$build_dir" \
      --marker IOS_FUZZ_RUNTIME_READY=1 \
      --timeout-milliseconds "$((startup_watchdog_seconds * 1000))" \
      --diagnostic-prefix IOS_FUZZ \
      -- "$runs" "$duration_seconds" "${seed_arguments[@]}"
    target_exit_code="$?"
    if (( target_exit_code != 0 )); then exit "$target_exit_code"; fi

    xcrun --sdk macosx llvm-profdata merge \
      -sparse "$build_dir/detector.profraw" \
      -o "$build_dir/detector.profdata"

    xcrun --sdk macosx llvm-cov report \
      "$staged_binary" \
      -instr-profile="$build_dir/detector.profdata" \
      "$snapshot_production"
  )
} 2>&1 | tee "$summary"
fuzz_exit_code="${PIPESTATUS[0]}"
set -e

reproducer_count="$(find "$runtime_temporary" -type f \
  -name 'current-input.bin' -print | wc -l | tr -d ' ')"
if (( fuzz_exit_code != 0 || reproducer_count != 0 )); then
  security_findings="$reproducer_count"
  if (( security_findings == 0 )); then security_findings=1; fi
  printf '%s\n' \
    "FUZZ_PROCESS_EXIT_CODE=$fuzz_exit_code" \
    "FUZZ_SECURITY_FINDINGS=$security_findings" \
    "FUZZ_CURRENT_REPRODUCERS=$reproducer_count" \
    'FUZZ_RESULT=FAIL' | tee -a "$summary"
  failure_artifacts="$build_dir/failure-artifacts"
  mkdir -p "$failure_artifacts/runtime-tmp"
  printf '%s\n' "$fuzz_exit_code" > "$failure_artifacts/process-exit-code.txt"
  cp -R "$runtime_temporary/." "$failure_artifacts/runtime-tmp/"
  if [[ -f "$build_dir/detector.profraw" ]]; then
    cp "$build_dir/detector.profraw" "$failure_artifacts/detector.profraw"
  fi
  if [[ -f "$build_dir/detector.profdata" ]]; then
    cp "$build_dir/detector.profdata" "$failure_artifacts/detector.profdata"
  fi
  "$node_executable" "$snapshot_tool" finalize \
    --evidence-root "$campaign_directory" \
    --status FAIL \
    --log "$summary" \
    --toolchain "$toolchain_identity" \
    --output "failure-artifacts=$failure_artifacts"
  "$node_executable" "$snapshot_tool" verify \
    --evidence-root "$campaign_directory" \
    --required-duration-seconds 0
  echo "Retained sealed failed iOS fuzz evidence at $campaign_directory" >&2
  exit 65
fi
printf '%s\n' \
  'FUZZ_PROCESS_EXIT_CODE=0' \
  'FUZZ_SECURITY_FINDINGS=0' \
  'FUZZ_CURRENT_REPRODUCERS=0' \
  'FUZZ_RESULT=PASS' | tee -a "$summary"

"$node_executable" "$snapshot_tool" finalize \
  --evidence-root "$campaign_directory" \
  --log "$summary" \
  --toolchain "$toolchain_identity" \
  --output "ios-coverage-profile=$build_dir/detector.profdata"
"$node_executable" "$snapshot_tool" verify \
  --evidence-root "$campaign_directory" \
  --required-duration-seconds "$duration_seconds"
cleanup_workspace=1
echo "Retained immutable-input iOS detector fuzz evidence at $campaign_directory"
