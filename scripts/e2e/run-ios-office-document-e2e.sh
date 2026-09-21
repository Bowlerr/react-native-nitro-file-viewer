#!/usr/bin/env bash
set -euo pipefail

device_id=${1:-}
xcode_device_id=${NFV_IOS_XCODE_DEVICE_ID:-$device_id}
runtime_dir=${NITRO_FILE_VIEWER_LIBREOFFICE_IOS_RUNTIME_DIR:-}
development_team=${NITRO_FILE_VIEWER_DEVELOPMENT_TEAM:-}
development_provisioning_updates=${NFV_IOS_ALLOW_DEVELOPMENT_PROVISIONING_UPDATES:-NO}
test_suite=${NFV_IOS_OFFICE_TEST_SUITE:-OfficeDocumentRenderingUITests}
project_root_input=${NFV_IOS_E2E_PROJECT_ROOT:-}
npm_tarball=${NFV_IOS_E2E_NPM_TARBALL:-}
expected_npm_sha=${NFV_IOS_E2E_EXPECTED_NPM_SHA256:-}
staged_runtime_pod=${NFV_IOS_STAGED_RUNTIME_POD_PATH:-}
runtime_archive=${NFV_IOS_RUNTIME_ARCHIVE_PATH:-}
runtime_podspec=${NFV_IOS_RUNTIME_PODSPEC_PATH:-}
performance_fixture_dir=${NFV_IOS_PERFORMANCE_FIXTURE_DIR:-}
performance_runs=${NFV_IOS_PERFORMANCE_RUNS:-3}
derived_data_override=${NFV_IOS_E2E_DERIVED_DATA_PATH:-}

if [[ -z "$device_id" || ! "$device_id" =~ ^[A-Fa-f0-9-]+$ ]]; then
  echo "usage: $0 <project-owned-physical-ios-device-id>" >&2
  exit 64
fi
if [[ -z "$xcode_device_id" || ! "$xcode_device_id" =~ ^[A-Fa-f0-9-]+$ ]]; then
  echo "NFV_IOS_XCODE_DEVICE_ID must identify the same explicit physical device for Xcode" >&2
  exit 64
fi
if [[ "$test_suite" != OfficeDocumentRenderingUITests &&
      "$test_suite" != OfficeFormatMatrixUITests &&
      "$test_suite" != OfficePerformanceBenchmarkUITests ]]; then
  echo "NFV_IOS_OFFICE_TEST_SUITE must be OfficeDocumentRenderingUITests, OfficeFormatMatrixUITests, or OfficePerformanceBenchmarkUITests" >&2
  exit 64
fi
if [[ -z "$development_team" || ! "$development_team" =~ ^[A-Za-z0-9]+$ ]]; then
  echo "Set NITRO_FILE_VIEWER_DEVELOPMENT_TEAM to the Apple development team ID used for test signing" >&2
  exit 64
fi
# Development provisioning may contact Apple and change account/device profiles.
# Keep existing-profile-only signing as the default; require owner approval for YES.
development_provisioning_args=()
case "$development_provisioning_updates" in
  NO) ;;
  YES) development_provisioning_args=(-allowProvisioningUpdates) ;;
  *)
    echo "NFV_IOS_ALLOW_DEVELOPMENT_PROVISIONING_UPDATES must be YES or NO" >&2
    exit 64
    ;;
esac
for command in awk cmp date diff du find grep mkdir node rg rm sed shasum sort tar tee unzip xcodebuild xcrun; do
  if ! command -v "$command" >/dev/null 2>&1; then
    echo "required iOS DOC/DOCX E2E command is unavailable: $command" >&2
    exit 69
  fi
done

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
repository_root=$(CDPATH= cd -- "$script_dir/../.." && pwd -P)
xcode_failure_reporter="$script_dir/report-ios-xcode-failure.sh"
lock_state_verifier="$script_dir/verify-ios-device-lock-state.mjs"
for required_e2e_tool in "$xcode_failure_reporter" "$lock_state_verifier"; do
  if [[ ! -f "$required_e2e_tool" || -L "$required_e2e_tool" ]]; then
    echo "required iOS E2E tool is missing or symbolic: $required_e2e_tool" >&2
    exit 66
  fi
done
if [[ "$test_suite" == OfficePerformanceBenchmarkUITests ]]; then
  if [[ "$performance_fixture_dir" != /* ||
        ! -d "$performance_fixture_dir" || -L "$performance_fixture_dir" ]]; then
    echo "NFV_IOS_PERFORMANCE_FIXTURE_DIR must identify the real absolute performance fixture directory" >&2
    exit 64
  fi
  performance_fixture_dir=$(CDPATH= cd -- "$performance_fixture_dir" && pwd -P)
  case "$performance_fixture_dir" in
    "$repository_root"/.artifacts/performance/*) ;;
    *)
      echo "NFV_IOS_PERFORMANCE_FIXTURE_DIR must remain in the project SSD performance-artifact tree" >&2
      exit 64
      ;;
  esac
  if [[ "$performance_runs" != 3 ]]; then
    echo "NFV_IOS_PERFORMANCE_RUNS must be exactly 3 for release evidence" >&2
    exit 64
  fi
  for performance_fixture in \
    benchmark-document-50-pages.docx \
    benchmark-spreadsheet-100k-cells.xlsx \
    benchmark-presentation-100-slides.pptx \
    benchmark-presentation-100-slides-standard.pptx; do
    performance_fixture_path="$performance_fixture_dir/$performance_fixture"
    if [[ ! -f "$performance_fixture_path" || -L "$performance_fixture_path" ]]; then
      echo "required performance fixture is missing or symbolic: $performance_fixture" >&2
      exit 66
    fi
  done
fi
project_root_input=${project_root_input:-"$repository_root/example"}
if [[ "$project_root_input" != /* || ! -d "$project_root_input/ios" ]]; then
  echo "NFV_IOS_E2E_PROJECT_ROOT must identify an absolute React Native project containing ios/" >&2
  exit 64
fi
project_root=$(CDPATH= cd -- "$project_root_input" && pwd -P)
case "$project_root" in
  "$repository_root"/*) ;;
  *)
    echo "NFV_IOS_E2E_PROJECT_ROOT must remain on the project SSD under $repository_root" >&2
    exit 64
    ;;
esac
ios_directory="$project_root/ios"
workspace="$ios_directory/NitroFileViewerExample.xcworkspace"
installed_package="$project_root/node_modules/react-native-nitro-file-viewer"
pod_settings="$ios_directory/Pods/Target Support Files/NitroFileViewer/NitroFileViewer.release.xcconfig"
pod_lock="$ios_directory/Podfile.lock"
for required_project_path in "$workspace" "$installed_package" "$pod_settings" "$pod_lock"; do
  if [[ ! -e "$required_project_path" || -L "$required_project_path" ]]; then
    echo "isolated iOS E2E project input is missing or symbolic: $required_project_path" >&2
    exit 66
  fi
done
if [[ -z "$npm_tarball" || "$npm_tarball" != /* ||
      ! -f "$npm_tarball" || -L "$npm_tarball" ]]; then
  echo "NFV_IOS_E2E_NPM_TARBALL must identify the exact absolute npm tarball" >&2
  exit 64
fi
if [[ ! "$expected_npm_sha" =~ ^[0-9a-f]{64}$ ]]; then
  echo "NFV_IOS_E2E_EXPECTED_NPM_SHA256 must pin the exact npm tarball" >&2
  exit 64
fi

run_id=${NFV_E2E_RUN_ID:-$(date -u +%Y%m%dT%H%M%SZ)-$$}
if [[ ! "$run_id" =~ ^[A-Za-z0-9_.-]+$ ]]; then
  echo "NFV_E2E_RUN_ID contains unsupported characters" >&2
  exit 64
fi
evidence_prefix=ios-office-document
if [[ "$test_suite" == OfficePerformanceBenchmarkUITests ]]; then
  evidence_prefix=ios-performance
fi
evidence_root="$repository_root/.artifacts/$evidence_prefix-$device_id-$run_id"
if [[ -e "$evidence_root" || -L "$evidence_root" ]]; then
  echo "Refusing to overwrite existing iOS E2E evidence for run $run_id" >&2
  exit 73
fi
mkdir -p "$evidence_root"
derived_data="$evidence_root/DerivedData"
if [[ -n "$derived_data_override" ]]; then
  if [[ "$test_suite" != OfficePerformanceBenchmarkUITests ||
        "$derived_data_override" != /* ||
        ! -d "$derived_data_override" || -L "$derived_data_override" ]]; then
    echo "NFV_IOS_E2E_DERIVED_DATA_PATH must identify a real prior performance DerivedData directory" >&2
    exit 64
  fi
  derived_data=$(CDPATH= cd -- "$derived_data_override" && pwd -P)
  case "$derived_data" in
    "$repository_root"/.artifacts/ios-performance-*/DerivedData) ;;
    *)
      echo "NFV_IOS_E2E_DERIVED_DATA_PATH must remain in a project performance evidence directory" >&2
      exit 64
      ;;
  esac
fi
result_bundle="$evidence_root/TestResults.xcresult"
source_evidence="$evidence_root/source-files"
result_env="$evidence_root/result.env"
verification_log="$evidence_root/verification.log"
result_state=FAILED
finish() {
  exit_status=$?
  rm -rf -- \
    "$evidence_root/runtime-archive-compare" \
    "$evidence_root/npm-tarball-before-build" \
    "$evidence_root/npm-tarball-after-build"
  {
    printf 'RESULT=%s\n' "$result_state"
    printf 'EXIT_STATUS=%s\n' "$exit_status"
    printf 'FINISHED_AT_UTC=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  } >> "$result_env"
}
trap finish EXIT

{
  printf 'EVIDENCE_SCHEMA=1\n'
  printf 'RUN_ID=%s\n' "$run_id"
  printf 'STARTED_AT_UTC=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  printf 'DEVICE_ID=%s\n' "$device_id"
  printf 'XCODE_DEVICE_ID=%s\n' "$xcode_device_id"
  printf 'TEST_SUITE=%s\n' "$test_suite"
  printf 'PROJECT_ROOT=%s\n' "$project_root"
  printf 'CONFIGURATION=Release\n'
  printf 'DEVELOPMENT_PROVISIONING_UPDATES=%s\n' "$development_provisioning_updates"
  if [[ "$test_suite" == OfficePerformanceBenchmarkUITests ]]; then
    printf 'PERFORMANCE_RUNS=%s\n' "$performance_runs"
    printf 'REUSED_DERIVED_DATA=%s\n' "$([[ -n "$derived_data_override" ]] && printf YES || printf NO)"
  fi
} > "$result_env"

verify_device_unlocked() {
  local phase=$1
  local file_stem=$2
  local success_record=$3
  local lock_state_json="$evidence_root/device-lock-state-$file_stem.json"
  local lock_state_command_status
  local lock_state_verification_status
  local lock_failure_kind

  set +e
  xcrun devicectl device info lockState \
    --device "$device_id" \
    --timeout 60 \
    --json-output "$lock_state_json" \
    --log-output "$evidence_root/device-lock-state-$file_stem.log" \
    --quiet
  lock_state_command_status=$?
  set -e
  if (( lock_state_command_status != 0 )); then
    printf 'FAILURE_PHASE=%s\nFAILURE_KIND=IOS_DEVICE_LOCK_STATE_UNAVAILABLE\nDEVICECTL_EXIT_STATUS=%s\n' \
      "$phase" "$lock_state_command_status" >> "$result_env"
    echo "the explicit physical iOS lock state is unavailable during $phase" >&2
    exit 69
  fi

  set +e
  node "$lock_state_verifier" "$lock_state_json" "$device_id" \
    > "$evidence_root/device-lock-state-$file_stem-verification.txt" 2>&1
  lock_state_verification_status=$?
  set -e
  if (( lock_state_verification_status != 0 )); then
    sed -n '1,20p' \
      "$evidence_root/device-lock-state-$file_stem-verification.txt" >&2
    lock_failure_kind=IOS_DEVICE_LOCK_STATE_INVALID
    if (( lock_state_verification_status == 75 )); then
      lock_failure_kind=IOS_DEVICE_LOCKED
    fi
    printf 'FAILURE_PHASE=%s\nFAILURE_KIND=%s\nLOCK_STATE_VERIFIER_EXIT_STATUS=%s\n' \
      "$phase" "$lock_failure_kind" "$lock_state_verification_status" \
      >> "$result_env"
    exit 69
  fi

  printf '%s=UNLOCKED\n' "$success_record" >> "$result_env"
}

if ! xcrun devicectl device info details --device "$device_id" --quiet > "$evidence_root/device-details.txt"; then
  echo "the explicit physical iOS CoreDevice target is unavailable: $device_id" >&2
  exit 69
fi
if ! xcodebuild -workspace "$workspace" -scheme NitroFileViewerExample -showdestinations 2>/dev/null |
  grep -F "id:$xcode_device_id," > "$evidence_root/selected-xcode-destination.txt"; then
  echo "the explicit physical iOS Xcode destination is unavailable: $xcode_device_id" >&2
  exit 69
fi

verify_device_unlocked \
  device-preflight-before-build \
  before-build \
  LOCK_STATE_BEFORE_BUILD

reject_symbolic_tree() {
  local tree=$1
  local label=$2
  if [[ -L "$tree" ]] || find "$tree" -type l -print -quit | rg -q .; then
    echo "$label contains a symbolic link" >&2
    exit 65
  fi
}

write_tree_manifest() {
  local tree=$1
  local output=$2
  (
    cd "$tree"
    LC_ALL=C find . -type f -print | LC_ALL=C sort | while IFS= read -r file; do
      file_hash=$(shasum -a 256 "$file" | awk '{print $1}')
      printf '%s  %s\n' "$file_hash" "${file#./}"
    done
  ) > "$output"
}

compare_npm_tarball() {
  local phase=$1
  local extraction_root="$evidence_root/npm-tarball-$phase"
  while IFS= read -r entry; do
    if [[ -z "$entry" || "$entry" != package/* || "$entry" == *\\* ||
          "$entry" == */../* || "$entry" == */.. ]]; then
      echo "npm tarball contains an unsafe or non-package path: $entry" >&2
      exit 65
    fi
  done < <(tar -tzf "$npm_tarball")
  if tar -tvzf "$npm_tarball" | awk 'substr($1, 1, 1) == "l" { found=1 } END { exit found ? 0 : 1 }'; then
    echo "npm tarball contains a symbolic link" >&2
    exit 65
  fi
  mkdir -p "$extraction_root"
  tar -xzf "$npm_tarball" -C "$extraction_root"
  reject_symbolic_tree "$installed_package" "installed npm package"
  reject_symbolic_tree "$extraction_root/package" "extracted npm package"
  if ! diff -qr -- "$extraction_root/package" "$installed_package" > "$evidence_root/npm-tree-$phase.diff"; then
    echo "installed react-native-nitro-file-viewer differs from the exact npm tarball during $phase" >&2
    exit 65
  fi
  write_tree_manifest "$installed_package" "$evidence_root/npm-tree-$phase.sha256"
  rm -rf -- "$extraction_root"
}

run_xcodebuild_with_log() {
  local phase=$1
  local log_file=$2
  shift 2
  local -a pipeline_status

  set +e
  xcodebuild "$@" 2>&1 | tee "$log_file"
  pipeline_status=("${PIPESTATUS[@]}")
  set -e

  if (( pipeline_status[1] != 0 )); then
    printf 'FAILURE_PHASE=%s\nFAILURE_KIND=EVIDENCE_LOG_WRITE_FAILED\nTEE_EXIT_STATUS=%s\n' \
      "$phase" "${pipeline_status[1]}" >> "$result_env"
    echo "failed to retain the complete Xcode $phase log" >&2
    return "${pipeline_status[1]}"
  fi
  if (( pipeline_status[0] != 0 )); then
    bash "$xcode_failure_reporter" \
      "$phase" "$log_file" "$result_env" "${pipeline_status[0]}"
    return "${pipeline_status[0]}"
  fi
}

# shellcheck source=/dev/null
. "$repository_root/third_party/libreoffice/runtime-artifacts.env"
# shellcheck source=/dev/null
. "$repository_root/third_party/libreoffice/distribution.env"
if [[ -n "$staged_runtime_pod" || -n "$runtime_archive" || -n "$runtime_podspec" ]]; then
  for binary_input in "$staged_runtime_pod" "$runtime_archive" "$runtime_podspec"; do
    if [[ -z "$binary_input" || "$binary_input" != /* || ! -e "$binary_input" || -L "$binary_input" ]]; then
      echo "binary-pod iOS E2E requires absolute, non-symbolic staged pod, archive, and podspec inputs" >&2
      exit 64
    fi
  done
  reject_symbolic_tree "$staged_runtime_pod" "staged iOS runtime pod"
  actual_archive_sha=$(shasum -a 256 "$runtime_archive" | awk '{print $1}')
  actual_podspec_sha=$(shasum -a 256 "$runtime_podspec" | awk '{print $1}')
  if [[ "$actual_archive_sha" != "$IOS_ARCHIVE_SHA256" ||
        "$actual_podspec_sha" != "$IOS_PODSPEC_SHA256" ]]; then
    echo "iOS runtime archive or podspec does not match the checked-in RC pin" >&2
    exit 65
  fi
  "$repository_root/scripts/libreoffice/verify-ios-runtime-xcframework.sh" \
    "$runtime_archive" "$RUNTIME_VERSION" | tee -a "$verification_log"
  runtime_compare="$evidence_root/runtime-archive-compare"
  mkdir -p "$runtime_compare"
  unzip -q "$runtime_archive" -d "$runtime_compare"
  cp "$runtime_podspec" "$runtime_compare/$IOS_RUNTIME_POD.podspec"
  reject_symbolic_tree "$runtime_compare" "extracted iOS runtime pod"
  if ! diff -qr -- "$runtime_compare" "$staged_runtime_pod" > "$evidence_root/runtime-tree.diff"; then
    echo "staged iOS runtime pod differs from the pinned archive and podspec" >&2
    exit 65
  fi
  write_tree_manifest "$staged_runtime_pod" "$evidence_root/runtime-tree.sha256"
  rm -rf -- "$runtime_compare"
  if ! grep -Fq 'NITRO_FILE_VIEWER_ENABLE_LIBREOFFICEKIT=1' "$pod_settings" ||
     ! grep -Fq '${PODS_XCFRAMEWORKS_BUILD_DIR}/NitroFileViewerLibreOfficeRuntime/Headers' "$pod_settings" ||
     ! grep -Fq "NitroFileViewerLibreOfficeRuntime ($RUNTIME_VERSION)" "$pod_lock"; then
    echo "CocoaPods is not locked and configured for the pinned binary iOS runtime" >&2
    exit 65
  fi
  runtime_verification_input=$staged_runtime_pod
  printf 'RUNTIME_MODE=binary-pod\nRUNTIME_VERSION=%s\nRUNTIME_ARCHIVE_SHA256=%s\nRUNTIME_PODSPEC_SHA256=%s\n' \
    "$RUNTIME_VERSION" "$actual_archive_sha" "$actual_podspec_sha" >> "$result_env"
else
  if [[ -z "$runtime_dir" || "$runtime_dir" != /* || ! -d "$runtime_dir" || -L "$runtime_dir" ]]; then
    echo "Set the three NFV_IOS_RUNTIME_* binary-pod inputs, or NITRO_FILE_VIEWER_LIBREOFFICE_IOS_RUNTIME_DIR for legacy assembled-runtime testing" >&2
    exit 64
  fi
  "$repository_root/scripts/libreoffice/verify-assembled-ios-runtime.sh" "$runtime_dir" | tee -a "$verification_log"
  expected_revision=$(sed -n 's/^ENGINE_REVISION=//p' \
    "$repository_root/third_party/libreoffice/revision.env" | sed -n '1p')
  runtime_revision=$(sed -n 's/^ENGINE_REVISION=//p' \
    "$runtime_dir/engine-metadata.env" | sed -n '1p')
  if [[ "$runtime_revision" != "$expected_revision" ]]; then
    echo "the iOS LibreOffice runtime revision is not trusted by this checkout" >&2
    exit 65
  fi
  if ! grep -Fq 'NITRO_FILE_VIEWER_ENABLE_LIBREOFFICEKIT=1' "$pod_settings" ||
     ! grep -Fq "$runtime_dir/include" "$pod_settings"; then
    echo "CocoaPods is not configured for this assembled iOS runtime" >&2
    exit 65
  fi
  runtime_verification_input=$runtime_dir
  export NITRO_FILE_VIEWER_LIBREOFFICE_IOS_RUNTIME_DIR="$runtime_dir"
  printf 'RUNTIME_MODE=assembled\nENGINE_REVISION=%s\n' "$runtime_revision" >> "$result_env"
fi

npm_tarball_sha=$(shasum -a 256 "$npm_tarball" | awk '{print $1}')
if [[ "$npm_tarball_sha" != "$expected_npm_sha" ]]; then
  echo "iOS E2E npm tarball does not match NFV_IOS_E2E_EXPECTED_NPM_SHA256" >&2
  exit 65
fi
printf 'NPM_TARBALL_SHA256=%s\n' "$npm_tarball_sha" >> "$result_env"
compare_npm_tarball before-build

performance_build_settings=()
if [[ "$test_suite" == OfficePerformanceBenchmarkUITests ]]; then
  performance_build_settings=(
    NFV_INCLUDE_PERFORMANCE_FIXTURES=YES
    "NFV_PERFORMANCE_FIXTURE_DIR=$performance_fixture_dir"
  )
fi

run_xcodebuild_with_log \
  build-for-testing \
  "$evidence_root/xcodebuild-build-for-testing.log" \
  -workspace "$workspace" \
  -scheme NitroFileViewerExample \
  -configuration Release \
  -destination 'generic/platform=iOS' \
  -derivedDataPath "$derived_data" \
  NFV_INCLUDE_VIEWER_FIXTURES=YES \
  DEVELOPMENT_TEAM="$development_team" \
  CODE_SIGN_STYLE=Automatic \
  ${development_provisioning_args[@]+"${development_provisioning_args[@]}"} \
  ${performance_build_settings[@]+"${performance_build_settings[@]}"} \
  "-only-testing:NitroFileViewerExampleUITests/$test_suite" \
  build-for-testing

built_app="$derived_data/Build/Products/Release-iphoneos/NitroFileViewerExample.app"
if [[ ! -d "$built_app" || -L "$built_app" ]]; then
  echo "Release device application was not produced at the expected isolated path" >&2
  exit 65
fi
"$repository_root/scripts/libreoffice/verify-ios-release-app.sh" \
  "$runtime_verification_input" "$built_app" device | tee -a "$verification_log"
if [[ "$test_suite" == OfficePerformanceBenchmarkUITests ]]; then
  bundled_performance_dir="$built_app/nitro-viewer-benchmark"
  if [[ ! -d "$bundled_performance_dir" || -L "$bundled_performance_dir" ]]; then
    echo "Release performance app does not contain the isolated benchmark directory" >&2
    exit 65
  fi
  : > "$evidence_root/benchmark-fixtures.sha256"
  for performance_fixture in \
    benchmark-document-50-pages.docx \
    benchmark-spreadsheet-100k-cells.xlsx \
    benchmark-presentation-100-slides.pptx \
    benchmark-presentation-100-slides-standard.pptx; do
    expected_performance_hash=$(shasum -a 256 \
      "$performance_fixture_dir/$performance_fixture" | awk '{print $1}')
    bundled_performance_hash=$(shasum -a 256 \
      "$bundled_performance_dir/$performance_fixture" | awk '{print $1}')
    if [[ "$bundled_performance_hash" != "$expected_performance_hash" ]]; then
      echo "bundled iOS performance fixture differs: $performance_fixture" >&2
      exit 65
    fi
    printf '%s  %s\n' "$bundled_performance_hash" "$performance_fixture" \
      >> "$evidence_root/benchmark-fixtures.sha256"
  done
fi
compare_npm_tarball after-build
if ! cmp -s "$evidence_root/npm-tree-before-build.sha256" "$evidence_root/npm-tree-after-build.sha256"; then
  echo "installed npm package changed during the iOS build" >&2
  exit 65
fi

verify_device_unlocked \
  device-preflight-before-test \
  before-test \
  LOCK_STATE_BEFORE_TEST

if [[ "$test_suite" == OfficePerformanceBenchmarkUITests ]]; then
  for performance_pass in 1 2 3; do
    printf 'ACTIVE_PERFORMANCE_PASS=%s\n' "$performance_pass" >> "$result_env"
    run_xcodebuild_with_log \
      test-without-building \
      "$evidence_root/xcodebuild-test-without-building-pass-$performance_pass.log" \
      -workspace "$workspace" \
      -scheme NitroFileViewerExample \
      -configuration Release \
      -destination "platform=iOS,id=$xcode_device_id" \
      -derivedDataPath "$derived_data" \
      -resultBundlePath "$evidence_root/TestResults-pass-$performance_pass.xcresult" \
      -collect-test-diagnostics never \
      NFV_INCLUDE_VIEWER_FIXTURES=YES \
      ${performance_build_settings[@]+"${performance_build_settings[@]}"} \
      DEVELOPMENT_TEAM="$development_team" \
      CODE_SIGN_STYLE=Automatic \
      "-only-testing:NitroFileViewerExampleUITests/$test_suite" \
      test-without-building
  done
else
  run_xcodebuild_with_log \
    test-without-building \
    "$evidence_root/xcodebuild-test-without-building.log" \
    -workspace "$workspace" \
    -scheme NitroFileViewerExample \
    -configuration Release \
    -destination "platform=iOS,id=$xcode_device_id" \
    -derivedDataPath "$derived_data" \
    -resultBundlePath "$result_bundle" \
    -collect-test-diagnostics never \
    NFV_INCLUDE_VIEWER_FIXTURES=YES \
    DEVELOPMENT_TEAM="$development_team" \
    CODE_SIGN_STYLE=Automatic \
    "-only-testing:NitroFileViewerExampleUITests/$test_suite" \
    test-without-building
fi

xcrun devicectl device copy from \
  --device "$device_id" \
  --domain-type appDataContainer \
  --domain-identifier nitrofileviewer.example \
  --source Documents/nitro-viewer-fixtures \
  --destination "$source_evidence" \
  --quiet

if [[ "$test_suite" == OfficeFormatMatrixUITests ]]; then
  required_fixtures=()
  while IFS= read -r fixture; do
    required_fixtures+=("$fixture")
  done < <(node -e \
    'const m=require(process.argv[1]); for (const item of m.files) console.log(item.file)' \
    "$repository_root/fixtures/office/manifest.json")
elif [[ "$test_suite" == OfficeDocumentRenderingUITests ]]; then
  required_fixtures=(
    document.doc
    document.docx
    document-password.doc
    document-password.docx
    document-unicode-password.doc
    document-unicode-password.docx
  )
else
  required_fixtures=()
fi

for fixture in ${required_fixtures[@]+"${required_fixtures[@]}"}; do
  expected_hash=$(shasum -a 256 "$repository_root/fixtures/office/$fixture" | awk '{print $1}')
  copied_file=$(find "$source_evidence" -type f -name "$fixture" -print)
  if [[ -z "$copied_file" || "$copied_file" == *$'\n'* ]]; then
    echo "iOS source-integrity evidence is missing or ambiguous: $fixture" >&2
    exit 65
  fi
  actual_hash=$(shasum -a 256 "$copied_file" | awk '{print $1}')
  if [[ "$actual_hash" != "$expected_hash" ]]; then
    echo "iOS source-integrity check failed: $fixture" >&2
    exit 65
  fi
  printf '%s  %s\n' "$actual_hash" "$fixture" >> "$evidence_root/source-files.sha256"
done

printf 'SOURCE_FILE_COUNT=%s\n' "${#required_fixtures[@]}" >> "$result_env"
write_tree_manifest "$built_app" "$evidence_root/built-app-tree.sha256"
printf 'BUILT_APP_BYTES=%s\n' "$(du -sk "$built_app" | awk '{print $1 * 1024}')" >> "$result_env"
printf 'BUILD_OUTPUTS_RETAINED=YES\n' >> "$result_env"
result_state=PASSED
echo "iOS $test_suite E2E preserved ${#required_fixtures[@]} source files byte-for-byte."
