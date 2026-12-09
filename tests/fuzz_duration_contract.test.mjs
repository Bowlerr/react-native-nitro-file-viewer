import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('native fuzz runners use immutable inputs and pre-execution staging', async () => {
  const [iosScript, androidScript, bridgeScript, evidenceTool] =
    await Promise.all([
      read('scripts/run-ios-detector-fuzz.sh'),
      read('scripts/android/run-detector-fuzz.sh'),
      read('scripts/run-libreoffice-bridge-fuzz.sh'),
      read('scripts/verify-fuzz-evidence.mjs'),
    ]);

  for (const [name, script] of [
    ['iOS', iosScript],
    ['Android', androidScript],
    ['LibreOffice bridge', bridgeScript],
  ]) {
    for (const contract of [
      '.artifacts/fuzz/tmp',
      '--working-root',
      '--tooling ',
      '--seed-manifest ',
      ' verify-inputs ',
      ' stage ',
      'STAGED_ARTIFACTS_SHA256=',
      ' finalize ',
      '--required-duration-seconds "$duration_seconds"',
      'FUZZ_SECURITY_FINDINGS=',
      'FUZZ_CURRENT_REPRODUCERS=',
      'FUZZ_PROCESS_EXIT_CODE=',
      'FUZZ_RESULT=',
      '--status FAIL',
      'failure-artifacts=',
    ]) {
      assert.ok(script.includes(contract), `${name} missing ${contract}`);
    }
    assert.doesNotMatch(script, /\$\{TMPDIR:-\/tmp\}/u);
    assert.match(script, /inputs\/(?:production|seed-corpus)/u);
    assert.match(script, /campaign_directory\/staged/u);
    assert.ok(
      script.includes('TARGET_TEMP_POLICY=project-artifacts-workspace'),
      `${name} does not declare its target temporary-storage policy`
    );
  }

  assert.ok(
    androidScript.includes('TMPDIR="$runtime_temporary" java'),
    'Android does not pin native temporary files to the retained workspace'
  );
  assert.ok(
    androidScript.includes('-Djava.io.tmpdir="$runtime_temporary"'),
    'Android does not pin Java temporary files to the retained workspace'
  );
  assert.ok(
    iosScript.includes('TMPDIR="$runtime_temporary"'),
    'iOS does not pin Foundation temporary files to the retained workspace'
  );
  assert.ok(
    bridgeScript.includes('TMPDIR="$runtime_temporary"'),
    'bridge does not pin C++ temporary files to the retained workspace'
  );

  for (const contract of [
    'input-tree-sha256.txt',
    'anchoredTreeSha256',
    'makeTreeReadOnly',
    'stageFuzzArtifacts',
    'artifactSetSha256',
    'verifyStagedExecution',
    'release-duration iOS detector fuzzing requires AddressSanitizer',
    'hardware-verified external solid-state volume',
    'darwin-df-diskutil-plist-v2',
    'linux-findmnt-lsblk-v1',
    'preExecutionStorageAttestation',
    'postExecutionStorageAttestation',
    'EXECUTION_PROFILES',
  ]) {
    assert.ok(
      evidenceTool.includes(contract),
      `evidence tool missing ${contract}`
    );
  }
});

test('iOS release fuzzing preflights ASan and supervises bounded staged inputs', async () => {
  const [script, coverageRunner, target, asanProbe, watchdog] =
    await Promise.all([
      read('scripts/run-ios-detector-fuzz.sh'),
      read('ios/tests/detector_coverage_fuzz.swift'),
      read('ios/tests/detector_fuzzer.swift'),
      read('ios/tests/asan_runtime_probe.c'),
      read('scripts/run-fuzz-process-with-startup-watchdog.mjs'),
    ]);
  for (const contract of [
    'NITRO_FILE_VIEWER_FUZZ_SECONDS',
    'NITRO_FILE_VIEWER_IOS_FUZZ_SANITIZER',
    'duration_seconds >= 3600',
    'default_sanitizer=address',
    'swift_sanitizer_flags=(-sanitize=address)',
    'clang_sanitizer_flags=(-fsanitize=address)',
    'snapshot_production=',
    'snapshot_harness=',
    'staged_binary=',
    '--launcher node-supervised-native-executable',
    'startup_watchdog_seconds=15',
    'asan_probe_timeout_seconds=10',
    'ASAN_RUNTIME_PROBE_RESULT=FAIL',
    '--diagnostic-prefix IOS_FUZZ',
    'NITRO_FILE_VIEWER_IOS_DEVELOPER_DIR',
    'repository-asan-compatible-clt-default',
    'selected_developer_dir=/Library/Developer/CommandLineTools',
    'APPLE_DEVELOPER_DIR_SELECTION=',
    'NODE_EXECUTABLE_SHA256=',
    'MACOS_SDK_SETTINGS_SHA256=',
    'APPLE_TOOL_SHA256[%s]=%s',
    'ASAN_RUNTIME_SHA256=',
    'NOT_APPLICABLE_COMMAND_LINE_TOOLS',
    'Select a compatible pinned toolchain with NITRO_FILE_VIEWER_IOS_DEVELOPER_DIR or DEVELOPER_DIR',
    'ios/tests/asan_runtime_probe.c',
    'xcrun --sdk macosx swiftc',
    '--output "ios-coverage-profile=',
    'source-list',
    'MAX_INPUT_BYTES=2097152',
  ]) {
    assert.ok(script.includes(contract), `iOS missing ${contract}`);
  }
  assert.doesNotMatch(
    script,
    /swiftc[\s\S]{0,900}"\$project_dir\/ios\/FileFormatDetector\.swift"/u
  );
  assert.ok(
    script.indexOf('source-list') < script.indexOf('cp "$project_dir/fixtures'),
    'iOS must validate source paths and identities before copying seeds'
  );
  assert.match(coverageRunner, /maximumInputBytes = 2 \* 1024 \* 1024/u);
  assert.match(coverageRunner, /guard input\.count <= maximumInputBytes/u);
  assert.match(coverageRunner, /let maxLength = maximumInputBytes/u);
  assert.match(target, /maximumFuzzInputBytes = 2 \* 1024 \* 1024/u);
  assert.match(target, /count <= maximumFuzzInputBytes/u);
  assert.match(coverageRunner, /IOS_FUZZ_RUNTIME_READY=1/u);
  assert.match(asanProbe, /NFV_ASAN_RUNTIME_READY/u);
  assert.match(watchdog, /STARTUP_TIMEOUT_MILLISECONDS/u);
  assert.match(watchdog, /child\.kill\('SIGKILL'\)/u);
  assert.ok(
    script.indexOf('export DEVELOPER_DIR="$selected_developer_dir"') <
      script.indexOf('"$node_executable" "$evidence_tool" source-list'),
    'iOS must select one developer toolchain before preparing evidence'
  );
  assert.match(
    script,
    /if \[\[ "\$selected_developer_dir" == \*\/Contents\/Developer \]\]; then\s+xcodebuild -version/u
  );
  assert.doesNotMatch(script, /^\s*swiftc\s/mu);
});

test('Android creates an exact transformation manifest and stages one ordered classpath', async () => {
  const [script, builder, gradleBuild] = await Promise.all([
    read('scripts/android/run-detector-fuzz.sh'),
    read('scripts/android/build-detector-fuzz-corpus.mjs'),
    read('scripts/android/detector-fuzz-build.gradle'),
  ]);
  for (const contract of [
    '"$seed_corpus"',
    '"$seed_manifest"',
    'detector-fuzz-build.gradle',
    'detector-fuzz-settings.gradle',
    'nitrogen/generated/android/kotlin',
    '--binary "android-runtime-classpath=',
    'classpath-order.txt',
    'com.code_intelligence.jazzer.Jazzer',
    '--output "android-runtime-corpus=',
    'target_exit_code="$?"',
    'if (( target_exit_code != 0 )); then exit "$target_exit_code"; fi',
    'gradle_user_home="${NITRO_FILE_VIEWER_FUZZ_GRADLE_USER_HOME:-$project_dir/.artifacts/android-gradle-home}"',
    'gradle_settings="$gradle_project/settings.gradle"',
    'gradle_build="$gradle_project/build.gradle"',
    'chmod 0444 "$gradle_settings" "$gradle_build"',
    'verify_gradle_definition_copies',
    'GRADLE_SETTINGS_SHA256=',
    'GRADLE_BUILD_SHA256=',
  ]) {
    assert.ok(script.includes(contract), `Android missing ${contract}`);
  }
  for (const contract of [
    'schemaVersion: 2',
    "kind: 'android-detector-envelope-v1'",
    "ordering: 'utf8-bytewise-path'",
    "flag: 'wx'",
  ]) {
    assert.ok(builder.includes(contract), `builder missing ${contract}`);
  }
  assert.match(gradleBuild, /sourceSets\.main\.runtimeClasspath/u);
  assert.match(gradleBuild, /runtimeClasspath\.files\.findAll/u);
  assert.match(gradleBuild, /retainedNames\.add/u);
  assert.match(
    gradleBuild,
    /compileOnly "androidx\.annotation:annotation-jvm:1\.9\.1"/u
  );
  assert.match(
    gradleBuild,
    /compileOnly "com\.facebook\.yoga:proguard-annotations:1\.19\.0"/u
  );
  assert.doesNotMatch(script, /\$\{GRADLE_USER_HOME:-/u);
  assert.doesNotMatch(script, /--settings-file|--build-file/u);
  assert.ok(
    script.indexOf('target_exit_code="$?"') <
      script.indexOf('ended_ns="$(node'),
    'Android must capture Java status before elapsed-time reporting'
  );
});

test('bridge seed loading is deterministic and every bridge target links legacy PPT crypto', async () => {
  const [script, runner, packageJson] = await Promise.all([
    read('scripts/run-libreoffice-bridge-fuzz.sh'),
    read('tests/libreoffice_bridge_fuzz_runner.cpp'),
    read('package.json'),
  ]);
  for (const contract of [
    'snapshot_production=',
    'snapshot_harness=',
    'NitroLegacyPptCrypto.cpp',
    'NitroLegacyPptCrypto.hpp',
    'legacy_crypto_object=',
    '-I"$snapshot_production/cpp/libreoffice"',
    'harness_flags=(',
    '-fno-sanitize-recover=undefined',
    '-fsanitize=undefined',
    'staged_binary=',
    '"$staged_binary"',
    '--output "bridge-retained-corpus=',
  ]) {
    assert.ok(script.includes(contract), `bridge missing ${contract}`);
  }
  assert.match(runner, /std::sort\(seedPaths\.begin\(\), seedPaths\.end\(\)/u);
  assert.match(runner, /generic_u8string\(\)/u);
  const packageCommand =
    JSON.parse(packageJson).scripts['test:libreoffice-bridge'];
  assert.equal(
    packageCommand.match(/cpp\/libreoffice\/NitroLegacyPptCrypto\.cpp/gu)
      ?.length,
    2,
    'both package bridge binaries must link legacy PowerPoint crypto'
  );
});

test('all source generators, runners, sealers, and generated compilation units are retained', async () => {
  const [iosScript, androidScript, bridgeScript] = await Promise.all([
    read('scripts/run-ios-detector-fuzz.sh'),
    read('scripts/android/run-detector-fuzz.sh'),
    read('scripts/run-libreoffice-bridge-fuzz.sh'),
  ]);
  for (const path of [
    'scripts/run-ios-detector-fuzz.sh',
    'scripts/run-fuzz-process-with-startup-watchdog.mjs',
    'scripts/verify-fuzz-evidence.mjs',
    'scripts/e2e/seal-evidence-tree.mjs',
  ]) {
    assert.ok(iosScript.includes(path), `iOS does not retain ${path}`);
  }
  assert.ok(
    iosScript.includes('ios/tests/asan_runtime_probe.c'),
    'iOS does not retain its ASan runtime probe source'
  );
  for (const path of [
    'scripts/android/run-detector-fuzz.sh',
    'scripts/android/build-detector-fuzz-corpus.mjs',
    'scripts/android/detector-fuzz-build.gradle',
    'scripts/android/detector-fuzz-settings.gradle',
    'scripts/verify-fuzz-evidence.mjs',
    'scripts/e2e/seal-evidence-tree.mjs',
    'SupportedFormat.kt',
    'ResolvedFormat.kt',
  ]) {
    assert.ok(androidScript.includes(path), `Android does not retain ${path}`);
  }
  for (const path of [
    'scripts/run-libreoffice-bridge-fuzz.sh',
    'scripts/verify-fuzz-evidence.mjs',
    'scripts/e2e/seal-evidence-tree.mjs',
    'tests/libreoffice_bridge_fuzzer.cpp',
    'tests/libreoffice_bridge_fuzz_runner.cpp',
  ]) {
    assert.ok(bridgeScript.includes(path), `bridge does not retain ${path}`);
  }
});
