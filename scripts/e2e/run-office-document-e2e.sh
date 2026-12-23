#!/usr/bin/env bash
set -euo pipefail

device_id=${1:-}
apk_path=${2:-}
expected_target=${3:-}
maestro_scope=${4:-android-office-documents}
maestro_android_endpoint_override=${NFV_MAESTRO_ANDROID_ENDPOINT:-}
static_only=${NFV_E2E_STATIC_ONLY:-0}
preinstalled_exact=${NFV_E2E_PREINSTALLED_EXACT:-0}
require_fresh_install=${NFV_E2E_REQUIRE_FRESH_INSTALL:-0}
maestro_prestarted_driver=${NFV_MAESTRO_PRESTARTED_DRIVER:-0}
normal_owner_bridge=${NFV_E2E_NORMAL_ADB_BRIDGE:-0}
bridge_device_id=${NFV_E2E_BRIDGE_DEVICE_ID:-}
expected_runtime_abi=${NFV_E2E_EXPECTED_ABI:-arm64-v8a}
expected_physical_serial=${NFV_E2E_EXPECTED_PHYSICAL_SERIAL:-}
unicode_input_apk_override=${NFV_E2E_UNICODE_INPUT_APK:-}
candidate_tarball=${NFV_E2E_CANDIDATE_TARBALL:-}
adb_bin=${ADB_BIN:-}
adb_server_port=${NFV_ADB_SERVER_PORT:-}
adb_server_socket=${ADB_SERVER_SOCKET:-}
required_adb_server_port=5041
required_adb_server_socket=tcp:127.0.0.1:5041
required_physical_maestro_endpoint=localhost:56001
adb_command=()

if [[ -z "$device_id" || ! "$device_id" =~ ^[A-Za-z0-9._:-]+$ ||
      -z "$apk_path" || "$apk_path" != /* ||
      -z "$expected_target" || ! "$expected_target" =~ ^[A-Za-z0-9_.-]+$ ]]; then
  echo "usage: $0 <project-owned-android-serial> /absolute/path/to/office-runtime-release.apk <expected-avd-name|physical> [android-office-documents|android-office-all|android-release-all]" >&2
  exit 64
fi
if [[ "$maestro_scope" != android-office-documents &&
      "$maestro_scope" != android-office-all &&
      "$maestro_scope" != android-release-all ]]; then
  echo "scope must be android-office-documents, android-office-all, or android-release-all" >&2
  exit 64
fi
if [[ "$static_only" != 0 && "$static_only" != 1 ]]; then
  echo "NFV_E2E_STATIC_ONLY must be 0 or 1" >&2
  exit 64
fi
if [[ "$static_only" == 0 && "${NFV_E2E_TOOLING_EDIT_FREEZE:-}" != 1 ]]; then
  echo "NFV_E2E_TOOLING_EDIT_FREEZE=1 must confirm an edit freeze through post-run source verification" >&2
  exit 64
fi
if [[ "$preinstalled_exact" != 0 && "$preinstalled_exact" != 1 ]]; then
  echo "NFV_E2E_PREINSTALLED_EXACT must be 0 or 1" >&2
  exit 64
fi
if [[ "$static_only" == 1 && "$preinstalled_exact" == 1 ]]; then
  echo "NFV_E2E_PREINSTALLED_EXACT cannot be combined with NFV_E2E_STATIC_ONLY" >&2
  exit 64
fi
if [[ "$require_fresh_install" != 0 && ( "$require_fresh_install" != 1 ||
      "$preinstalled_exact" != 0 || "$static_only" != 0 || "$expected_target" != physical ) ]]; then
  echo "NFV_E2E_REQUIRE_FRESH_INSTALL=1 requires a live physical APK install" >&2
  exit 64
fi
if [[ "$static_only" == 0 && "$expected_target" == physical &&
      ( -z "$expected_physical_serial" ||
        ! "$expected_physical_serial" =~ ^[A-Za-z0-9._-]+$ ) ]]; then
  echo "NFV_E2E_EXPECTED_PHYSICAL_SERIAL is required for a physical-device run" >&2
  exit 64
fi
if [[ "$maestro_prestarted_driver" != 0 && "$maestro_prestarted_driver" != 1 ]]; then
  echo "NFV_MAESTRO_PRESTARTED_DRIVER must be 0 or 1" >&2
  exit 64
fi
if [[ "$normal_owner_bridge" != 0 && "$normal_owner_bridge" != 1 ]]; then
  echo "NFV_E2E_NORMAL_ADB_BRIDGE must be 0 or 1" >&2
  exit 64
fi
if [[ "$normal_owner_bridge" == 1 ]]; then
  if [[ "$expected_target" != physical ||
        "$bridge_device_id" != "$required_physical_maestro_endpoint" ]]; then
    echo "NFV_E2E_NORMAL_ADB_BRIDGE=1 requires the physical localhost:56001 bridge" >&2
    exit 64
  fi
  # This process and its children use only the isolated localhost transport.
  # Prevent an implicit server start from competing with the USB owner.
  export ADB_USB=0 ADB_EMU=0
else
  bridge_device_id=
fi
adb_device_id=${bridge_device_id:-$device_id}
if [[ "$static_only" == 0 ]]; then
  if [[ "$adb_bin" != /* || ! -f "$adb_bin" || ! -x "$adb_bin" ]]; then
    echo "ADB_BIN must be an absolute executable file for Android device E2E" >&2
    exit 69
  fi
  if [[ "$expected_target" == physical &&
        "$adb_server_port" != "$required_adb_server_port" ]]; then
    echo "NFV_ADB_SERVER_PORT must be $required_adb_server_port for Android device E2E" >&2
    exit 64
  fi
  if [[ ! "$adb_server_port" =~ ^[1-9][0-9]{3,4}$ ]] ||
      (( 10#$adb_server_port < 1024 || 10#$adb_server_port > 65535 )); then
    echo "NFV_ADB_SERVER_PORT must be a decimal port from 1024 through 65535 for Android emulator E2E" >&2
    exit 64
  fi
  required_adb_server_socket="tcp:127.0.0.1:$adb_server_port"
  if [[ "$adb_server_socket" != "$required_adb_server_socket" ]]; then
    echo "ADB_SERVER_SOCKET must be $required_adb_server_socket for Android device E2E" >&2
    exit 64
  fi
  if [[ "$expected_target" == physical &&
        "$maestro_android_endpoint_override" != "$required_physical_maestro_endpoint" ]]; then
    echo "NFV_MAESTRO_ANDROID_ENDPOINT must be $required_physical_maestro_endpoint for a physical-device run" >&2
    exit 64
  fi
  adb_command=("$adb_bin" -P "$adb_server_port")
fi
case "$expected_runtime_abi" in
  arm64-v8a|armeabi-v7a|x86_64|x86) ;;
  *)
    echo "NFV_E2E_EXPECTED_ABI must be arm64-v8a, armeabi-v7a, x86_64, or x86" >&2
    exit 64
    ;;
esac
case "$maestro_scope" in
  android-office-documents) expected_flow_count=7 ;;
  android-office-all) expected_flow_count=39 ;;
  android-release-all) expected_flow_count=55 ;;
esac
if [[ ! -s "$apk_path" || "$apk_path" != *.apk ]]; then
  echo "Android app path must be an existing APK: $apk_path" >&2
  exit 66
fi
required_commands=(apkanalyzer awk cp grep node rg sed shasum tr unzip)
for command in "${required_commands[@]}"; do
  if ! command -v "$command" >/dev/null 2>&1; then
    echo "required Android DOC/DOCX E2E command is unavailable: $command" >&2
    exit 69
  fi
done
script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
repository_root=$(CDPATH= cd -- "$script_dir/../.." && pwd -P)
unicode_input_apk=${unicode_input_apk_override:-"$repository_root/example/android/unicode-password-e2e/build/outputs/apk/release/unicode-password-e2e-release.apk"}
if [[ "$unicode_input_apk" != /* || "$unicode_input_apk" != *.apk ||
      ! -s "$unicode_input_apk" ]]; then
  echo "Android Unicode-password E2E helper APK is unavailable: $unicode_input_apk" >&2
  exit 66
fi
candidate_name=${candidate_tarball##*/}
if [[ -n "$candidate_tarball" &&
      ( "$candidate_tarball" != /* || ! -f "$candidate_tarball" ||
        -L "$candidate_tarball" || ! -s "$candidate_tarball" ||
        ( "$candidate_name" != react-native-nitro-file-viewer-1.0.0-rc.1.tgz &&
          "$candidate_name" != react-native-nitro-file-viewer-1.0.1.tgz ) ) ]]; then
  echo "Android E2E candidate tarball is unavailable or unsafe: $candidate_tarball" >&2
  exit 66
fi
if [[ "$maestro_scope" == android-release-all && -z "$candidate_tarball" ]]; then
  echo "NFV_E2E_CANDIDATE_TARBALL is required for android-release-all" >&2
  exit 66
fi
if [[ "$(apkanalyzer manifest debuggable "$apk_path")" != "false" ]]; then
  echo "Android DOC/DOCX E2E refuses a debuggable APK" >&2
  exit 65
fi
apk_permissions=$(apkanalyzer manifest permissions "$apk_path")
if grep -Eq '^android\.permission\.(INTERNET|ACCESS_NETWORK_STATE)$' <<<"$apk_permissions"; then
  echo "Android DOC/DOCX E2E refuses an APK with network permissions" >&2
  exit 65
fi
apk_listing=$(unzip -Z1 "$apk_path")
if [[ "$maestro_scope" == android-office-all ||
      "$maestro_scope" == android-release-all ]]; then
  required_fixtures=()
  while IFS= read -r fixture; do
    required_fixtures+=("$fixture")
  done < <(node -e \
    'const m=require(process.argv[1]); for (const item of m.files) console.log(item.file)' \
    "$repository_root/fixtures/office/manifest.json")
else
  required_fixtures=(
    document.doc
    document.docx
    document-password.doc
    document-password.docx
    document-unicode-password.doc
    document-unicode-password.docx
  )
fi

for fixture in "${required_fixtures[@]}"; do
  if ! grep -Fxq "assets/$fixture" <<<"$apk_listing"; then
    echo "Android APK is missing opt-in fixture asset: $fixture" >&2
    exit 65
  fi
  expected_hash=$(shasum -a 256 "$repository_root/fixtures/office/$fixture" | awk '{print $1}')
  packaged_hash=$(unzip -p "$apk_path" "assets/$fixture" | shasum -a 256 | awk '{print $1}')
  if [[ "$packaged_hash" != "$expected_hash" ]]; then
    echo "Android APK fixture does not match the manifest-verified source: $fixture" >&2
    exit 65
  fi
done
for runtime_entry in \
  assets/nitro-file-viewer/engine-metadata.env \
  assets/program/bootstraprc \
  "lib/${expected_runtime_abi}/liblo-native-code.so"; do
  if ! grep -Fxq "$runtime_entry" <<<"$apk_listing"; then
    echo "Android APK is missing LibreOffice runtime entry: $runtime_entry" >&2
    exit 65
  fi
done
apk_engine_metadata=$(unzip -p "$apk_path" assets/nitro-file-viewer/engine-metadata.env)
expected_packaging_ndk=$(sed -n 's/^ANDROID_PACKAGING_NDK_REVISION=//p' \
  "$repository_root/third_party/libreoffice/revision.env" | sed -n '1p')
expected_engine_ndk=$(sed -n 's/^ANDROID_NDK_REVISION=//p' \
  "$repository_root/third_party/libreoffice/revision.env" | sed -n '1p')
if [[ ! "$expected_packaging_ndk" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ||
      "$expected_packaging_ndk" != "$expected_engine_ndk" ]]; then
  echo "Pinned Android packaging NDK identity is missing or inconsistent" >&2
  exit 65
fi
for trust_key in \
  ENGINE_REVISION \
  CURL_VERSION \
  SECURITY_PATCH_SHA256 \
  ANDROID_COMPAT_PATCH_SHA256 \
  ANDROID_PACKAGING_PATCH_SET_SHA256 \
  ANDROID_PACKAGING_NDK_REVISION; do
  expected_count=$(sed -n "/^${trust_key}=/p" \
    "$repository_root/third_party/libreoffice/revision.env" | wc -l | tr -d '[:space:]')
  actual_count=$(sed -n "/^${trust_key}=/p" <<<"$apk_engine_metadata" | wc -l | tr -d '[:space:]')
  expected_value=$(sed -n "s/^${trust_key}=//p" \
    "$repository_root/third_party/libreoffice/revision.env" | sed -n '1p')
  actual_value=$(sed -n "s/^${trust_key}=//p" <<<"$apk_engine_metadata" | sed -n '1p')
  if [[ "$expected_count" != 1 || "$actual_count" != 1 ||
        -z "$expected_value" || "$actual_value" != "$expected_value" ]]; then
    echo "Android APK has untrusted LibreOffice metadata: $trust_key" >&2
    exit 65
  fi
done
apk_defined_packages=$(apkanalyzer dex packages --defined-only "$apk_path")
for retained_jni_class in \
  LibreOfficeNative \
  LibreOfficeNativeException \
  PdfiumNative; do
  if ! rg -q \
      "^C .*com[.]margelo[.]nitro[.]nitrofileviewer[.]${retained_jni_class}$" \
      <<<"$apk_defined_packages"; then
    echo "Android APK is missing the R8-retained JNI class: $retained_jni_class" >&2
    exit 65
  fi
done
if [[ "$static_only" == 1 ]]; then
  echo "Android $maestro_scope APK passed static fixture, runtime identity, permission, and R8/JNI checks."
  exit 0
fi
if ! "${adb_command[@]}" -s "$adb_device_id" get-state 2>/dev/null | grep -Fxq device; then
  echo "the explicit Android target is not connected: $device_id" >&2
  exit 69
fi
device_abis=$("${adb_command[@]}" -s "$adb_device_id" shell getprop ro.product.cpu.abilist | tr -d '\r\n')
if [[ ",${device_abis}," != *",${expected_runtime_abi},"* ]]; then
  echo "the explicit Android target does not support the attested runtime ABI: ${expected_runtime_abi}" >&2
  exit 69
fi
active_android_user=$("${adb_command[@]}" -s "$adb_device_id" \
  shell cmd activity get-current-user | tr -d '\r\n')
if [[ "$active_android_user" != 0 ]]; then
  echo "Android office E2E requires active Android user 0" >&2
  exit 69
fi
if [[ "$device_id" == emulator-* ]]; then
  if [[ "$expected_target" == physical ]]; then
    echo "refusing Android target: an emulator cannot satisfy the physical-device guard" >&2
    exit 69
  fi
  actual_avd_name=$("${adb_command[@]}" -s "$adb_device_id" emu avd name 2>/dev/null | tr -d '\r' | sed -n '1p')
  if [[ "$actual_avd_name" != "$expected_target" ]]; then
    echo "refusing Android target: expected AVD $expected_target, found ${actual_avd_name:-unknown}" >&2
    exit 69
  fi
  maestro_android_endpoint="localhost:$((10#${device_id#emulator-} + 1))"
else
  if [[ "$expected_target" != physical ]]; then
    echo "refusing physical Android target without the explicit 'physical' guard" >&2
    exit 69
  fi
  actual_serial=$("${adb_command[@]}" -s "$adb_device_id" get-serialno 2>/dev/null | tr -d '\r' | sed -n '1p')
  physical_serial=$("${adb_command[@]}" -s "$adb_device_id" shell getprop ro.serialno 2>/dev/null | tr -d '\r' | sed -n '1p')
  boot_serial=$("${adb_command[@]}" -s "$adb_device_id" shell getprop ro.boot.serialno 2>/dev/null | tr -d '\r' | sed -n '1p')
  qemu_marker=$("${adb_command[@]}" -s "$adb_device_id" shell getprop ro.kernel.qemu 2>/dev/null | tr -d '\r' | sed -n '1p')
  if [[ "$actual_serial" != "$adb_device_id" || "$qemu_marker" == 1 ||
        "$physical_serial" != "$expected_physical_serial" ||
        ( -n "$boot_serial" && "$boot_serial" != "$expected_physical_serial" ) ]]; then
    echo "refusing Android target: the explicit serial was not verified as physical" >&2
    exit 69
  fi
  maestro_android_endpoint="$maestro_android_endpoint_override"
  if [[ -n "$maestro_android_endpoint" ]]; then
    if [[ ! "$maestro_android_endpoint" =~ ^(localhost|([0-9]{1,3}\.){3}[0-9]{1,3}):[1-9][0-9]{0,4}$ ]]; then
      echo "refusing physical Android target: invalid explicit Maestro TCP endpoint" >&2
      exit 69
    fi
    endpoint_device_id=${maestro_android_endpoint%:*}
    if [[ "$endpoint_device_id" != localhost ]]; then
      endpoint_serial=$("${adb_command[@]}" -s "$endpoint_device_id:${maestro_android_endpoint##*:}" \
        shell getprop ro.serialno 2>/dev/null | tr -d '\r' | sed -n '1p')
      physical_serial=$("${adb_command[@]}" -s "$adb_device_id" shell getprop ro.serialno 2>/dev/null | \
        tr -d '\r' | sed -n '1p')
      if [[ -z "$endpoint_serial" || "$endpoint_serial" != "$physical_serial" ]]; then
        echo "refusing physical Android target: Maestro TCP endpoint was not verified as the same device" >&2
        exit 69
      fi
    fi
  fi
fi

run_id=${NFV_E2E_RUN_ID:-$(date -u +%Y%m%dT%H%M%SZ)-$$}
if [[ ! "$run_id" =~ ^[A-Za-z0-9_.-]+$ ]]; then
  echo "NFV_E2E_RUN_ID contains unsupported characters" >&2
  exit 64
fi
device_token=${device_id//:/_}
evidence_root="$repository_root/.artifacts/android-office-document-$device_token-$run_id"
if [[ -e "$evidence_root" || -L "$evidence_root" ]]; then
  echo "Refusing to overwrite existing Android E2E evidence for run $run_id" >&2
  exit 73
fi
mkdir -p "$evidence_root"
result_file="$evidence_root/result.env"
printf '%s\n' \
  'SCHEMA_VERSION=1' \
  "ADB_BIN_SHA256=$(shasum -a 256 "$adb_bin" | awk '{print $1}')" \
  "ADB_SERVER_SOCKET=$adb_server_socket" \
  "ADB_SERVER_PORT=$adb_server_port" \
  "DEVICE_SERIAL=$device_id" \
  "ADB_TRANSPORT_DEVICE=$adb_device_id" \
  "NORMAL_OWNER_BRIDGE=$normal_owner_bridge" \
  "MAESTRO_ANDROID_ENDPOINT=$maestro_android_endpoint" \
  "MAESTRO_PRESTARTED_DRIVER=$maestro_prestarted_driver" \
  > "$evidence_root/adb-transport.env"
printf '%s\n' \
  'SCHEMA_VERSION=1' \
  'INITIAL_STATE=INCOMPLETE' \
  "STARTED_UTC=$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  "DEVICE_SERIAL=$device_id" \
  "TARGET_KIND=$([[ "$device_id" == emulator-* ]] && printf emulator || printf physical)" \
  "EXPECTED_PHYSICAL_SERIAL=$expected_physical_serial" \
  "DEVICE_HARDWARE_SERIAL=${physical_serial:-}" \
  "DEVICE_BOOT_SERIAL=${boot_serial:-}" \
  "DEVICE_MANUFACTURER=$("${adb_command[@]}" -s "$adb_device_id" shell getprop ro.product.manufacturer | tr -d '\r\n')" \
  "DEVICE_MODEL=$("${adb_command[@]}" -s "$adb_device_id" shell getprop ro.product.model | tr -d '\r\n')" \
  "ANDROID_API=$("${adb_command[@]}" -s "$adb_device_id" shell getprop ro.build.version.sdk | tr -d '\r\n')" \
  "ACTIVE_ANDROID_USER=$active_android_user" \
  "ANDROID_ABIS=$device_abis" \
  "EXPECTED_RUNTIME_ABI=$expected_runtime_abi" \
  "BUILD_FINGERPRINT=$("${adb_command[@]}" -s "$adb_device_id" shell getprop ro.build.fingerprint | tr -d '\r\n')" \
  "APK_SHA256=$(shasum -a 256 "$apk_path" | awk '{print $1}')" \
  "UNICODE_HELPER_APK_SHA256=$(shasum -a 256 "$unicode_input_apk" | awk '{print $1}')" \
  "ENGINE_REVISION=$(sed -n 's/^ENGINE_REVISION=//p' <<<"$apk_engine_metadata" | sed -n '1p')" \
  "CURL_VERSION=$(sed -n 's/^CURL_VERSION=//p' <<<"$apk_engine_metadata" | sed -n '1p')" \
  "SECURITY_PATCH_SHA256=$(sed -n 's/^SECURITY_PATCH_SHA256=//p' <<<"$apk_engine_metadata" | sed -n '1p')" \
  "MAESTRO_SCOPE=$maestro_scope" \
  "MAESTRO_PRESTARTED_DRIVER=$maestro_prestarted_driver" \
  "EXPECTED_FLOW_COUNT=$expected_flow_count" \
  > "$result_file"
if [[ -n "$candidate_tarball" ]]; then
  mkdir -p "$evidence_root/npm"
  cp -- "$candidate_tarball" "$evidence_root/npm/$candidate_name"
  printf '%s\n' \
    "CANDIDATE_TARBALL_SHA256=$(shasum -a 256 "$evidence_root/npm/$candidate_name" | awk '{print $1}')" \
    >> "$result_file"
fi
for fixture in "${required_fixtures[@]}"; do
  fixture_hash=$(shasum -a 256 \
    "$repository_root/fixtures/office/$fixture" | awk '{print $1}')
  printf '%s  %s\n' "$fixture_hash" "$fixture"
done > "$evidence_root/source-sha256.txt"
printf '%s\n' \
  "APK_DEBUGGABLE=false" \
  "APK_INTERNET_PERMISSION=absent" \
  > "$evidence_root/release-security.env"
printf '%s\n' "$apk_permissions" > "$evidence_root/apk-permissions.txt"
e2e_complete=0
tooling_source_capture_complete=0
tooling_source_checked=0
tooling_source_check_status=65
tooling_source_pre_sha256=
tooling_source_verifier=
tooling_source_sealer="$script_dir/seal-evidence-tree.mjs"
verify_tooling_sources() {
  if (( tooling_source_checked == 1 )); then
    return "$tooling_source_check_status"
  fi
  tooling_source_checked=1
  if (( tooling_source_capture_complete == 0 )); then
    printf '%s\n' 'TOOLING_SOURCE_RESULT=INCOMPLETE' >> "$result_file"
    return 65
  fi
  if node "$tooling_source_verifier" verify "$repository_root" "$evidence_root" "$tooling_source_pre_sha256" \
      >> "$result_file" 2> "$evidence_root/tooling-source-verify.log"; then
    tooling_source_check_status=0
  else
    tooling_source_check_status=65
    if [[ ! -s "$evidence_root/tooling-source/result.env" ]]; then
      printf '%s\n' 'TOOLING_SOURCE_RESULT=INCOMPLETE' >> "$result_file"
    fi
  fi
  return "$tooling_source_check_status"
}
finish_evidence() {
  local original_status=$?
  local seal_status=0
  if (( e2e_complete == 0 )); then
    trap - EXIT
    set +e
    if ! verify_tooling_sources && (( original_status == 0 )); then
      original_status=65
    fi
    printf '%s\n' \
      'RESULT=FAILED_OR_INTERRUPTED' \
      "FINISHED_UTC=$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
      >> "$result_file"
    node "$tooling_source_sealer" "$evidence_root"
    seal_status=$?
    if (( seal_status != 0 && original_status == 0 )); then
      original_status=65
    fi
    exit "$original_status"
  fi
}
trap finish_evidence EXIT

tooling_source_pre_sha256=$(node "$script_dir/capture-office-tooling-source.mjs" capture \
  "$repository_root" "$evidence_root" "$maestro_scope")
if [[ ! "$tooling_source_pre_sha256" =~ ^[0-9a-f]{64}$ ]]; then
  echo 'Invalid tooling-source capture digest.' >&2
  exit 65
fi
printf '%s\n' "TOOLING_SOURCE_CAPTURE_SHA256=$tooling_source_pre_sha256" >> "$result_file"
tooling_source_capture_complete=1
tooling_source_verifier="$evidence_root/tooling-source/source/scripts/e2e/capture-office-tooling-source.mjs"
tooling_source_sealer="$evidence_root/tooling-source/source/scripts/e2e/seal-evidence-tree.mjs"

verify_installed_apk() {
  local package_name=$1
  local expected_apk=$2
  local package_listing
  local remote_apk
  local installed_hash
  local expected_hash

  package_listing=$("${adb_command[@]}" -s "$adb_device_id" shell pm path --user 0 "$package_name" | tr -d '\r')
  remote_apk=$(sed -n 's/^package://p' <<<"$package_listing")
  if [[ -z "$remote_apk" || "$remote_apk" == *$'\n'* ||
        ! "$remote_apk" =~ ^/data/app/[A-Za-z0-9._~+/=-]+/base[.]apk$ ]]; then
    echo "Android E2E requires exactly one safe installed base APK for $package_name" >&2
    return 65
  fi

  installed_hash=$("${adb_command[@]}" -s "$adb_device_id" shell sha256sum "$remote_apk" | \
    tr -d '\r' | awk 'NR == 1 { print $1 }')
  expected_hash=$(shasum -a 256 "$expected_apk" | awk '{print $1}')
  if [[ ! "$installed_hash" =~ ^[0-9a-f]{64}$ ||
        "$installed_hash" != "$expected_hash" ]]; then
    echo "Installed Android APK does not match the supplied exact artifact: $package_name" >&2
    return 65
  fi
  printf '%s\n' "$installed_hash"
}

install_mode=streamed-and-verified
if [[ "$require_fresh_install" == 1 ]]; then
  # Some devices deny pm clear. Require an empty starting state and make
  # Package Manager reject replacement, including a race after the query.
  if [[ "$(apkanalyzer manifest application-id "$apk_path")" != nitrofileviewer.example ]] ||
     ! apkanalyzer manifest print "$apk_path" | grep -F 'android:allowBackup="false"' >/dev/null; then
    echo "Fresh installation requires the example APK with backups disabled" >&2
    exit 65
  fi
  previous=$("${adb_command[@]}" -s "$adb_device_id" shell pm list packages -u --user 0 nitrofileviewer.example)
  if [[ -n "$previous" ]]; then
    echo "Fresh installation requires an absent example with no retained package data" >&2
    exit 65
  fi
  "${adb_command[@]}" -s "$adb_device_id" install --user 0 -R "$apk_path"
elif [[ "$preinstalled_exact" == 0 ]]; then
  "${adb_command[@]}" -s "$adb_device_id" install --user 0 -r "$apk_path"
fi
if [[ "$preinstalled_exact" == 0 ]]; then
  "${adb_command[@]}" -s "$adb_device_id" install --user 0 -r "$unicode_input_apk"
else
  install_mode=preinstalled-exact-hash-verified
fi
installed_app_hash=$(verify_installed_apk nitrofileviewer.example "$apk_path")
installed_helper_hash=$(verify_installed_apk \
  nitrofileviewer.unicodeinput.test "$unicode_input_apk")
printf '%s\n' \
  "INSTALL_MODE=$install_mode" \
  "INSTALLED_APK_SHA256=$installed_app_hash" \
  "INSTALLED_UNICODE_HELPER_SHA256=$installed_helper_hash" \
  >> "$result_file"
if [[ "$require_fresh_install" == 1 ]]; then
  echo 'EXAMPLE_INITIAL_STATE=verified-fresh-install' >> "$result_file"
else
  "${adb_command[@]}" -s "$adb_device_id" shell pm clear --user 0 nitrofileviewer.example >/dev/null
  echo 'EXAMPLE_INITIAL_STATE=cleared' >> "$result_file"
fi
"${adb_command[@]}" -s "$adb_device_id" shell am force-stop --user 0 nitrofileviewer.example
initial_launch_status=0
initial_launch_output=$("${adb_command[@]}" -s "$adb_device_id" shell am start --user 0 -W \
  -n nitrofileviewer.example/.MainActivity 2>&1) || initial_launch_status=$?
printf '%s\n' 'SCHEMA_VERSION=1' "COMMAND_EXIT_STATUS=$initial_launch_status" \
  'COVERAGE=INITIAL_FIXED_ACTIVITY_COMMAND_ONLY' > "$evidence_root/initial-launch.env"
# Retain only fixed vocabulary and numeric timings, never intent/URI output.
awk '/^Status: (ok|timeout)$/ { print "OBSERVED_STATUS=" $2 }
     /^(ThisTime|TotalTime|WaitTime): [0-9]+$/ { sub(":", "", $1); print $1 "_MS=" $2 }
     /^LaunchState: (COLD|WARM|HOT)$/ { print "OBSERVED_LAUNCH_STATE=" $2 }' \
  <<<"$initial_launch_output" >> "$evidence_root/initial-launch.env"
unset initial_launch_output
if (( initial_launch_status != 0 )); then exit "$initial_launch_status"; fi

NFV_MAESTRO_DEVICE_ID="$adb_device_id" \
NFV_MAESTRO_ANDROID_ENDPOINT="$maestro_android_endpoint" \
NFV_MAESTRO_FIXTURE_URI_ROOT="file:///data/user/0/nitrofileviewer.example/files/nitro-viewer-fixtures" \
NFV_MAESTRO_SCOPE="$maestro_scope" \
NFV_MAESTRO_EXPECTED_FLOW_COUNT="$expected_flow_count" \
NFV_MAESTRO_ARTIFACT_ROOT="$evidence_root/maestro" \
NFV_MAESTRO_PRESTARTED_DRIVER="$maestro_prestarted_driver" \
NFV_MAESTRO_NORMAL_ADB_BRIDGE="$normal_owner_bridge" \
NFV_MAESTRO_ATTEMPT_DIAGNOSTICS=1 \
NFV_ANDROID_UNICODE_INPUT_INSTALLED=1 \
ADB_BIN="$adb_bin" \
NFV_ADB_SERVER_PORT="$adb_server_port" \
ADB_SERVER_SOCKET="$adb_server_socket" \
  node "$script_dir/run-maestro-matrix.mjs"

flow_evidence_env="$evidence_root/maestro/flow-evidence.env"
flow_evidence_manifest="$evidence_root/maestro/flow-evidence-sha256.txt"
if [[ ! -s "$flow_evidence_env" || -L "$flow_evidence_env" ||
      ! -s "$flow_evidence_manifest" || -L "$flow_evidence_manifest" ]]; then
  echo "Android E2E flow evidence manifest is missing or unsafe" >&2
  exit 65
fi
if ! (
    cd "$evidence_root/maestro"
    shasum -a 256 -c flow-evidence-sha256.txt
  ); then
  echo "Android E2E flow evidence manifest replay failed" >&2
  exit 65
fi
flow_evidence_field() {
  local name=$1
  local value
  local count
  count=$(grep -Ec "^${name}=" "$flow_evidence_env" || true)
  if [[ "$count" != 1 ]]; then
    return 1
  fi
  value=$(sed -n "s/^${name}=//p" "$flow_evidence_env")
  printf '%s\n' "$value"
}
flow_evidence_result=$(flow_evidence_field FLOW_EVIDENCE_RESULT)
flow_count=$(flow_evidence_field FLOW_COUNT)
flow_report_count=$(flow_evidence_field FLOW_REPORT_COUNT)
flow_screenshot_count=$(flow_evidence_field FLOW_SCREENSHOT_COUNT)
flow_evidence_file_count=$(flow_evidence_field FLOW_EVIDENCE_FILE_COUNT)
flow_evidence_manifest_sha256=$(flow_evidence_field FLOW_EVIDENCE_MANIFEST_SHA256)
actual_flow_manifest_sha256=$(shasum -a 256 "$flow_evidence_manifest" | awk '{print $1}')
actual_flow_manifest_rows=$(wc -l < "$flow_evidence_manifest" | tr -d ' ')
if [[ "$flow_evidence_result" != PASS ||
      "$flow_count" != "$expected_flow_count" ||
      "$flow_report_count" != "$expected_flow_count" ||
      ! "$flow_screenshot_count" =~ ^[0-9]+$ ||
      ! "$flow_evidence_file_count" =~ ^[0-9]+$ ||
      "$flow_evidence_file_count" != "$actual_flow_manifest_rows" ||
      ! "$flow_evidence_manifest_sha256" =~ ^[0-9a-f]{64}$ ||
      "$flow_evidence_manifest_sha256" != "$actual_flow_manifest_sha256" ]]; then
  echo "Android E2E flow evidence summary is inconsistent" >&2
  exit 65
fi
if (( 10#$flow_evidence_file_count !=
      10#$flow_report_count + 10#$flow_screenshot_count )); then
  echo "Android E2E flow evidence file count is inconsistent" >&2
  exit 65
fi
if [[ "$maestro_scope" == android-office-documents &&
      ( "$flow_screenshot_count" != 9 || "$flow_evidence_file_count" != 16 ) ]]; then
  echo "Android DOC/DOCX E2E requires exactly 7 reports and 9 screenshots" >&2
  exit 65
fi
printf '%s\n' \
  "FLOW_EVIDENCE_RESULT=$flow_evidence_result" \
  "FLOW_COUNT=$flow_count" \
  "FLOW_REPORT_COUNT=$flow_report_count" \
  "FLOW_SCREENSHOT_COUNT=$flow_screenshot_count" \
  "FLOW_EVIDENCE_FILE_COUNT=$flow_evidence_file_count" \
  "FLOW_EVIDENCE_MANIFEST_SHA256=$flow_evidence_manifest_sha256" \
  >> "$result_file"

attempt_evidence_summary="$evidence_root/maestro/attempt-evidence.json"
if [[ ! -s "$attempt_evidence_summary" || -L "$attempt_evidence_summary" ]]; then
  echo 'Required Android attempt evidence is missing.' >&2
  exit 65
fi
attempt_evidence_sha256=$(shasum -a 256 "$attempt_evidence_summary" | awk '{print $1}')
node "$evidence_root/tooling-source/source/scripts/e2e/android-attempt-evidence.mjs" verify \
  "$evidence_root/maestro" "$maestro_scope" "$attempt_evidence_sha256" >> "$result_file"
verify_tooling_sources
printf '%s\n' \
  'RESULT=PASSED' \
  "FINISHED_UTC=$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  >> "$result_file"
node "$tooling_source_sealer" "$evidence_root"
e2e_complete=1
trap - EXIT
echo "Android $maestro_scope E2E preserved ${#required_fixtures[@]} source files byte-for-byte."
echo "Android E2E evidence: $evidence_root"
