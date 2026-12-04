#!/usr/bin/env bash
set -euo pipefail

project_dir="$(cd "$(dirname "$0")/../.." && pwd -P)"
evidence_tool="$project_dir/scripts/verify-fuzz-evidence.mjs"
artifact_root="$project_dir/.artifacts/fuzz/android-detector"
temporary_parent="$project_dir/.artifacts/fuzz/tmp"
gradle_user_home="${NITRO_FILE_VIEWER_FUZZ_GRADLE_USER_HOME:-$project_dir/.artifacts/android-gradle-home}"
if [[ -n "${NITRO_FILE_VIEWER_FUZZ_GRADLE_USER_HOME:-}" ]]; then
  gradle_user_home_kind=user-override
else
  gradle_user_home_kind=project-isolated-external-ssd
fi
mkdir -p "$artifact_root" "$temporary_parent" "$gradle_user_home"
workspace="$(mktemp -d "$temporary_parent/android-detector.XXXXXX")"
cleanup_workspace=0
cleanup() {
  if (( cleanup_workspace == 1 )); then
    case "$workspace" in
      "$temporary_parent"/android-detector.*) rm -rf -- "$workspace" ;;
    esac
  else
    echo "Retained failed Android fuzz workspace at $workspace" >&2
  fi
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

campaign_id="$(date -u +%Y%m%dT%H%M%SZ)"
campaign_directory="$artifact_root/campaign-$campaign_id"
summary="$campaign_directory/campaign.log"
seed_corpus="$workspace/seed-corpus"
seed_manifest="$workspace/seed-transformations.json"
runtime_corpus="$workspace/runtime-corpus"
runtime_temporary="$workspace/runtime-tmp"
compiled_classpath="$workspace/compiled-classpath"
toolchain_identity="$workspace/toolchain.txt"
mkdir -p "$seed_corpus" "$runtime_temporary"

node "$project_dir/scripts/android/build-detector-fuzz-corpus.mjs" \
  "$seed_corpus" \
  "$seed_manifest"

node "$evidence_tool" prepare \
  --evidence-root "$campaign_directory" \
  --working-root "$workspace" \
  --runner android-detector \
  --campaign-id "$campaign_id" \
  --requested-mutations "$runs" \
  --minimum-duration-seconds "$duration_seconds" \
  --engine Jazzer-0.30.0 \
  --sanitizer Jazzer-libFuzzer-security-hooks \
  --coverage Jazzer-libFuzzer \
  --production "$project_dir/android/src/main/java/com/margelo/nitro/nitrofileviewer/FileFormatDetector.kt" \
  --harness "$project_dir/android/src/test/java/com/margelo/nitro/nitrofileviewer/FileFormatDetectorFuzzer.kt" \
  --tooling "$project_dir/scripts/android/run-detector-fuzz.sh" \
  --tooling "$project_dir/scripts/android/build-detector-fuzz-corpus.mjs" \
  --tooling "$project_dir/scripts/android/detector-fuzz-build.gradle" \
  --tooling "$project_dir/scripts/android/detector-fuzz-settings.gradle" \
  --tooling "$project_dir/scripts/verify-fuzz-evidence.mjs" \
  --tooling "$project_dir/scripts/e2e/seal-evidence-tree.mjs" \
  --tooling "$project_dir/example/android/gradlew" \
  --tooling "$project_dir/example/android/gradle/wrapper/gradle-wrapper.jar" \
  --tooling "$project_dir/example/android/gradle/wrapper/gradle-wrapper.properties" \
  --generated "$project_dir/nitrogen/generated/android/kotlin/com/margelo/nitro/nitrofileviewer/SupportedFormat.kt" \
  --generated "$project_dir/nitrogen/generated/android/kotlin/com/margelo/nitro/nitrofileviewer/ResolvedFormat.kt" \
  --corpus-manifest "$project_dir/fixtures/office/manifest.json" \
  --seed-manifest "$seed_manifest" \
  --seed-corpus "$seed_corpus"

snapshot_tool="$campaign_directory/inputs/tooling/scripts/verify-fuzz-evidence.mjs"
snapshot_gradlew="$campaign_directory/inputs/tooling/example/android/gradlew"
snapshot_settings="$campaign_directory/inputs/tooling/scripts/android/detector-fuzz-settings.gradle"
snapshot_build="$campaign_directory/inputs/tooling/scripts/android/detector-fuzz-build.gradle"
snapshot_inputs="$campaign_directory/inputs"
node "$snapshot_tool" verify-inputs --evidence-root "$campaign_directory"

gradle_project="$workspace/gradle-project"
gradle_settings="$gradle_project/settings.gradle"
gradle_build="$gradle_project/build.gradle"
mkdir -p "$runtime_corpus" "$gradle_project"
cp -R "$campaign_directory/inputs/seed-corpus/." "$runtime_corpus"
cp "$snapshot_settings" "$gradle_settings"
cp "$snapshot_build" "$gradle_build"
chmod 0444 "$gradle_settings" "$gradle_build"
snapshot_settings_sha256="$(shasum -a 256 "$snapshot_settings" | awk '{print $1}')"
snapshot_build_sha256="$(shasum -a 256 "$snapshot_build" | awk '{print $1}')"
verify_gradle_definition_copies() {
  local settings_sha256 build_sha256
  if [[ -L "$gradle_settings" || -L "$gradle_build" ]]; then
    echo "Gradle definition copy became a symbolic link" >&2
    return 1
  fi
  settings_sha256="$(shasum -a 256 "$gradle_settings" | awk '{print $1}')"
  build_sha256="$(shasum -a 256 "$gradle_build" | awk '{print $1}')"
  if [[ "$settings_sha256" != "$snapshot_settings_sha256" || \
    "$build_sha256" != "$snapshot_build_sha256" ]]; then
    echo "Gradle definition copy no longer matches the verified input snapshot" >&2
    return 1
  fi
}
verify_gradle_definition_copies

GRADLE_USER_HOME="$gradle_user_home" "$snapshot_gradlew" \
  --offline \
  --no-daemon \
  --project-dir "$gradle_project" \
  -PfuzzSnapshotRoot="$snapshot_inputs" \
  -PfuzzOutputRoot="$compiled_classpath" \
  assembleFuzzClasspath
verify_gradle_definition_copies

{
  printf '%s\n' \
    "NODE_VERSION=$(node --version)" \
    "JAVA_COMMAND=$(command -v java)" \
    "GRADLE_USER_HOME_KIND=$gradle_user_home_kind" \
    "GRADLE_SETTINGS_SHA256=$snapshot_settings_sha256" \
    "GRADLE_BUILD_SHA256=$snapshot_build_sha256" \
    "KOTLIN_VERSION=2.2.0" \
    "JAZZER_COORDINATE=com.code-intelligence:jazzer:0.30.0"
  java -version 2>&1
  GRADLE_USER_HOME="$gradle_user_home" "$snapshot_gradlew" \
    --offline \
    --no-daemon \
    --project-dir "$gradle_project" \
    --version
  find "$gradle_user_home/caches/modules-2/files-2.1/org.jetbrains.kotlin" \
    -type f -name '*.jar' -print | LC_ALL=C sort | while IFS= read -r jar; do
      shasum -a 256 "$jar"
    done
  find \
    "$gradle_user_home/caches/modules-2/files-2.1/androidx.annotation/annotation-jvm" \
    "$gradle_user_home/caches/modules-2/files-2.1/com.facebook.yoga/proguard-annotations" \
    -type f -name '*.jar' -print | LC_ALL=C sort | while IFS= read -r jar; do
      shasum -a 256 "$jar"
    done
} > "$toolchain_identity"
verify_gradle_definition_copies

stage_output="$(node "$snapshot_tool" stage \
  --evidence-root "$campaign_directory" \
  --launcher java-classpath \
  --entrypoint com.code_intelligence.jazzer.Jazzer \
  --binary "android-runtime-classpath=$compiled_classpath")"
staged_digest="${stage_output##*STAGED_ARTIFACTS_SHA256=}"
if [[ ! "$staged_digest" =~ ^[0-9a-f]{64}$ ]]; then
  echo "Failed to obtain the staged Android classpath digest" >&2
  exit 65
fi

staged_classpath="$campaign_directory/staged/android-runtime-classpath"
classpath=""
while IFS= read -r entry; do
  if [[ ! "$entry" =~ ^[A-Za-z0-9._-]+$ ]] || [[ ! -e "$staged_classpath/$entry" ]]; then
    echo "Invalid staged Android classpath entry: $entry" >&2
    exit 65
  fi
  if [[ -z "$classpath" ]]; then
    classpath="$staged_classpath/$entry"
  else
    classpath="$classpath:$staged_classpath/$entry"
  fi
done < "$staged_classpath/classpath-order.txt"
if [[ -z "$classpath" ]]; then
  echo "Staged Android classpath is empty" >&2
  exit 65
fi

jazzer_runs="$runs"
jazzer_duration=()
if (( duration_seconds > 0 )); then
  jazzer_runs=2147483647
  jazzer_duration=("-max_total_time=$duration_seconds")
fi
jazzer_artifacts="$workspace/jazzer-artifacts"
mkdir -p "$jazzer_artifacts"

set +e
{
  printf '%s\n' \
    "CAMPAIGN_STARTED_UTC=$campaign_id" \
    "REQUESTED_MUTATIONS=$runs" \
    "MINIMUM_DURATION_SECONDS=$duration_seconds" \
    "FUZZ_ENGINE=Jazzer-0.30.0" \
    "SANITIZER=Jazzer-libFuzzer-security-hooks" \
    "COVERAGE=Jazzer-libFuzzer" \
    "STAGED_ARTIFACTS_SHA256=$staged_digest" \
    "RANDOM_SEED=1313232458" \
    "MAX_INPUT_BYTES=2097152" \
    "PER_INPUT_TIMEOUT_SECONDS=2" \
    "MAX_PEAK_RSS_BYTES=2147483648" \
    "SOURCE_INVARIANT=byte-for-byte" \
    "TARGET_TEMP_POLICY=project-artifacts-workspace"
  started_ns="$(node -e 'process.stdout.write(process.hrtime.bigint().toString())')"
  (
    cd "$jazzer_artifacts"
    TMPDIR="$runtime_temporary" java \
      -Djava.io.tmpdir="$runtime_temporary" \
      -Xmx768m \
      -cp "$classpath" \
      com.code_intelligence.jazzer.Jazzer \
      --target_class=com.margelo.nitro.nitrofileviewer.FileFormatDetectorFuzzer \
      '--instrumentation_includes=com.margelo.nitro.nitrofileviewer.FileFormatDetector*' \
      "-runs=$jazzer_runs" \
      -seed=1313232458 \
      -max_len=2097152 \
      -timeout=2 \
      "-artifact_prefix=$jazzer_artifacts/" \
      "${jazzer_duration[@]}" \
      "$runtime_corpus"
  )
  target_exit_code="$?"
  ended_ns="$(node -e 'process.stdout.write(process.hrtime.bigint().toString())')"
  node -e \
    'const elapsed=(BigInt(process.argv[2])-BigInt(process.argv[1]))/1000000n; process.stdout.write(`Android detector fuzz elapsed ${(Number(elapsed)/1000).toFixed(3)} seconds (minimum ${process.argv[3]} seconds)\n`)' \
    "$started_ns" "$ended_ns" "$duration_seconds"
  if (( target_exit_code != 0 )); then exit "$target_exit_code"; fi
} 2>&1 | tee "$summary"
fuzz_exit_code="${PIPESTATUS[0]}"
set -e

reproducer_count="$(find "$jazzer_artifacts" -type f \( \
  -name 'crash-*' -o -name 'timeout-*' -o -name 'oom-*' -o \
  -name 'leak-*' -o -name 'slow-unit-*' \) -print | wc -l | tr -d ' ')"
if (( fuzz_exit_code != 0 || reproducer_count != 0 )); then
  security_findings="$reproducer_count"
  if (( security_findings == 0 )); then security_findings=1; fi
  printf '%s\n' \
    "FUZZ_PROCESS_EXIT_CODE=$fuzz_exit_code" \
    "FUZZ_SECURITY_FINDINGS=$security_findings" \
    "FUZZ_CURRENT_REPRODUCERS=$reproducer_count" \
    "FUZZ_RESULT=FAIL" | tee -a "$summary"
  failure_artifacts="$workspace/failure-artifacts"
  mkdir -p "$failure_artifacts/jazzer-artifacts" \
    "$failure_artifacts/runtime-corpus"
  printf '%s\n' "$fuzz_exit_code" > "$failure_artifacts/process-exit-code.txt"
  cp -R "$jazzer_artifacts/." "$failure_artifacts/jazzer-artifacts/"
  cp -R "$runtime_corpus/." "$failure_artifacts/runtime-corpus/"
  node "$snapshot_tool" finalize \
    --evidence-root "$campaign_directory" \
    --status FAIL \
    --log "$summary" \
    --toolchain "$toolchain_identity" \
    --output "failure-artifacts=$failure_artifacts"
  node "$snapshot_tool" verify \
    --evidence-root "$campaign_directory" \
    --required-duration-seconds 0
  echo "Retained sealed failed Android fuzz evidence at $campaign_directory" >&2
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
  --output "android-runtime-corpus=$runtime_corpus"
node "$snapshot_tool" verify \
  --evidence-root "$campaign_directory" \
  --required-duration-seconds "$duration_seconds"
cleanup_workspace=1
echo "Retained immutable-input Android detector fuzz evidence at $campaign_directory"
