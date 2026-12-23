#!/usr/bin/env bash
set -euo pipefail

umask 077

physical_serial=${1:-}
app_apk=${2:-}
unicode_helper_apk=${3:-}
candidate_tarball=${4:-}
run_id=${5:-}
maestro_scope=${6:-android-office-documents}

required_adb_port=5041
required_adb_socket=tcp:127.0.0.1:5041
normal_adb_port=5037
normal_adb_socket=tcp:127.0.0.1:5037
required_forward_port=56001
required_device_tcp_port=5555
required_maestro_endpoint=localhost:56001
normal_owner_bridge=${NFV_E2E_NORMAL_ADB_BRIDGE:-0}
require_fresh_install=${NFV_E2E_REQUIRE_FRESH_INSTALL:-0}
expected_app_apk_sha256=${NFV_E2E_EXPECTED_APP_APK_SHA256:-}
expected_helper_apk_sha256=${NFV_E2E_EXPECTED_UNICODE_HELPER_APK_SHA256:-}
expected_candidate_sha256=${NFV_E2E_EXPECTED_CANDIDATE_TARBALL_SHA256:-}
expected_abi=${NFV_E2E_EXPECTED_ABI:-arm64-v8a}
adb_bin=${ADB_BIN:-}
maestro_bin=${MAESTRO_BIN:-}

if [[ -z "$physical_serial" ||
      ! "$physical_serial" =~ ^[A-Za-z0-9._-]+$ ||
      -z "$run_id" ||
      ! "$run_id" =~ ^[A-Za-z0-9._-]+$ ]]; then
  echo "usage: $0 <physical-usb-serial> /absolute/app-release.apk /absolute/unicode-helper.apk /absolute/react-native-nitro-file-viewer-<version>.tgz <run-id> [android-office-documents|android-release-all]" >&2
  exit 64
fi

case "$maestro_scope" in
  android-office-documents)
    expected_flow_count=7
    expected_flow_report_count=7
    expected_flow_screenshot_count=9
    expected_flow_evidence_file_count=16
    ;;
  android-release-all)
    expected_flow_count=55
    expected_flow_report_count=55
    expected_flow_screenshot_count=32
    expected_flow_evidence_file_count=87
    ;;
  *)
    echo "scope must be android-office-documents or android-release-all" >&2
    exit 64
    ;;
esac

case "$expected_abi" in
  arm64-v8a|armeabi-v7a|x86_64|x86) ;;
  *)
    echo "NFV_E2E_EXPECTED_ABI must be arm64-v8a, armeabi-v7a, x86_64, or x86" >&2
    exit 64
    ;;
esac

if [[ "${NFV_E2E_TOOLING_EDIT_FREEZE:-}" != 1 ]]; then
  echo 'NFV_E2E_TOOLING_EDIT_FREEZE=1 must confirm no runner-source edits through post-run verification' >&2
  exit 64
fi
if [[ "$normal_owner_bridge" != 0 && "$normal_owner_bridge" != 1 ]]; then
  echo 'NFV_E2E_NORMAL_ADB_BRIDGE must be 0 or 1' >&2
  exit 64
fi
if [[ "$require_fresh_install" != 0 && "$require_fresh_install" != 1 ]]; then
  echo 'NFV_E2E_REQUIRE_FRESH_INSTALL must be 0 or 1' >&2
  exit 64
fi
# Only the normal server may discover USB in bridge mode, including after an
# adbd restart. Keep this environment scoped away from the normal owner.
isolated_adb_usb=${ADB_USB-1}
isolated_adb_emu=${ADB_EMU-1}
if [[ "$normal_owner_bridge" == 1 ]]; then
  isolated_adb_usb=0
  isolated_adb_emu=0
fi
if [[ -n ${NFV_E2E_BRIDGE_DEVICE_ID:-} &&
      ${NFV_E2E_BRIDGE_DEVICE_ID} != "$required_maestro_endpoint" ]]; then
  echo "NFV_E2E_BRIDGE_DEVICE_ID must be $required_maestro_endpoint" >&2
  exit 64
fi
if [[ -n ${NFV_MAESTRO_ATTEMPT_DIAGNOSTICS:-} && ${NFV_MAESTRO_ATTEMPT_DIAGNOSTICS} != 1 ]]; then
  echo 'Guarded physical runs require NFV_MAESTRO_ATTEMPT_DIAGNOSTICS=1' >&2
  exit 64
fi

for expected_hash_name in \
  NFV_E2E_EXPECTED_APP_APK_SHA256 \
  NFV_E2E_EXPECTED_UNICODE_HELPER_APK_SHA256 \
  NFV_E2E_EXPECTED_CANDIDATE_TARBALL_SHA256; do
  expected_hash=${!expected_hash_name:-}
  if [[ ! "$expected_hash" =~ ^[0-9a-f]{64}$ ]]; then
    echo "$expected_hash_name must be an explicit lowercase 64-character SHA-256" >&2
    exit 64
  fi
done

require_absolute_regular_file() {
  local label=$1
  local candidate=$2
  if [[ "$candidate" != /* || ! -f "$candidate" || -L "$candidate" ||
        ! -s "$candidate" ]]; then
    echo "$label must be an existing non-symbolic absolute regular file" >&2
    exit 66
  fi
}

require_absolute_executable() {
  local label=$1
  local candidate=$2
  if [[ "$candidate" != /* || ! -f "$candidate" || -L "$candidate" ||
        ! -x "$candidate" ]]; then
    echo "$label must be an existing non-symbolic absolute executable file" >&2
    exit 69
  fi
}

require_absolute_executable ADB_BIN "$adb_bin"
require_absolute_executable MAESTRO_BIN "$maestro_bin"
require_absolute_regular_file "Android app APK" "$app_apk"
require_absolute_regular_file "Android Unicode helper APK" "$unicode_helper_apk"
require_absolute_regular_file "npm release-candidate tarball" "$candidate_tarball"

if [[ "$app_apk" != *.apk || "$unicode_helper_apk" != *.apk ]]; then
  echo "Android app and Unicode helper inputs must be APK files" >&2
  exit 66
fi
candidate_name=${candidate_tarball##*/}
if [[ "$candidate_name" != react-native-nitro-file-viewer-1.0.0-rc.1.tgz &&
      "$candidate_name" != react-native-nitro-file-viewer-1.0.1.tgz ]]; then
  echo "the candidate input must be the exact 1.0.0-rc.1 or 1.0.1 package archive" >&2
  exit 66
fi
if [[ -n ${NFV_ADB_SERVER_PORT:-} &&
      ${NFV_ADB_SERVER_PORT} != "$required_adb_port" ]]; then
  echo "NFV_ADB_SERVER_PORT must be $required_adb_port" >&2
  exit 64
fi
if [[ -n ${ADB_SERVER_SOCKET:-} &&
      ${ADB_SERVER_SOCKET} != "$required_adb_socket" ]]; then
  echo "ADB_SERVER_SOCKET must be $required_adb_socket" >&2
  exit 64
fi
if [[ -n ${NFV_MAESTRO_ANDROID_ENDPOINT:-} &&
      ${NFV_MAESTRO_ANDROID_ENDPOINT} != "$required_maestro_endpoint" ]]; then
  echo "NFV_MAESTRO_ANDROID_ENDPOINT must be $required_maestro_endpoint" >&2
  exit 64
fi
if [[ -n ${NFV_MAESTRO_PRESTARTED_DRIVER:-} &&
      ${NFV_MAESTRO_PRESTARTED_DRIVER} != 1 ]]; then
  echo "NFV_MAESTRO_PRESTARTED_DRIVER must be 1" >&2
  exit 64
fi
if [[ -n ${NFV_MAESTRO_ALLOW_ISOLATED_ADB_RESTART:-} &&
      ${NFV_MAESTRO_ALLOW_ISOLATED_ADB_RESTART} != 1 ]]; then
  echo "NFV_MAESTRO_ALLOW_ISOLATED_ADB_RESTART must be 1" >&2
  exit 64
fi

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
repository_root=$(CDPATH= cd -- "$script_dir/../.." && pwd -P)
artifacts_root="$repository_root/.artifacts"
default_machine_lock_root=/private/tmp/nitro-file-viewer-android-physical-e2e-locks
test_mode=${NFV_E2E_TEST_MODE:-0}
if [[ "$test_mode" != 0 && "$test_mode" != 1 ]]; then
  echo "NFV_E2E_TEST_MODE must be 0 or 1" >&2
  exit 64
fi
if [[ "$test_mode" == 0 ]]; then
  if [[ -n ${NFV_E2E_INNER_RUNNER+x} || -n ${NFV_E2E_SEALER+x} ||
        -n ${NFV_E2E_NODE_BIN+x} || -n ${NFV_E2E_LSOF_BIN+x} ||
        -n ${NFV_E2E_SHASUM_BIN+x} || -n ${NFV_E2E_LOCK_ROOT+x} ||
        -n ${NFV_E2E_WAIT_ATTEMPTS+x} ||
        -n ${NFV_E2E_WAIT_INTERVAL_SECONDS+x} ||
        -n ${NFV_E2E_TEST_LAUNCH_DELAY_SECONDS+x} ]]; then
    echo "NFV_E2E tool, lock, wait, and launch overrides require explicit test mode" >&2
    exit 64
  fi
  inner_runner="$script_dir/run-office-document-e2e.sh"
  sealer="$script_dir/seal-evidence-tree.mjs"
  node_bin=$(command -v node || true)
  lsof_bin=/usr/sbin/lsof
  shasum_bin=/usr/bin/shasum
  lock_root=$default_machine_lock_root
  wait_attempts=60
  wait_interval_seconds=1
  test_launch_delay_seconds=0
else
  if [[ "$run_id" != physical-usb-coordinator-* ]]; then
    echo "test mode requires an unmistakable physical-usb-coordinator-* run id" >&2
    exit 64
  fi
  inner_runner=${NFV_E2E_INNER_RUNNER:-"$script_dir/run-office-document-e2e.sh"}
  sealer=${NFV_E2E_SEALER:-"$script_dir/seal-evidence-tree.mjs"}
  node_bin=${NFV_E2E_NODE_BIN:-$(command -v node || true)}
  lsof_bin=${NFV_E2E_LSOF_BIN:-/usr/sbin/lsof}
  shasum_bin=${NFV_E2E_SHASUM_BIN:-/usr/bin/shasum}
  lock_root=${NFV_E2E_LOCK_ROOT:-$default_machine_lock_root}
  wait_attempts=${NFV_E2E_WAIT_ATTEMPTS:-60}
  wait_interval_seconds=${NFV_E2E_WAIT_INTERVAL_SECONDS:-1}
  test_launch_delay_seconds=${NFV_E2E_TEST_LAUNCH_DELAY_SECONDS:-0}
fi

require_absolute_executable NFV_E2E_INNER_RUNNER "$inner_runner"
require_absolute_regular_file NFV_E2E_SEALER "$sealer"
require_absolute_executable NFV_E2E_NODE_BIN "$node_bin"
require_absolute_executable NFV_E2E_LSOF_BIN "$lsof_bin"
require_absolute_executable NFV_E2E_SHASUM_BIN "$shasum_bin"

sha256_file() {
  "$shasum_bin" -a 256 "$1" | awk 'NR == 1 { print $1 }'
}

verify_exact_release_inputs() {
  observed_app_apk_sha256=$(sha256_file "$app_apk")
  observed_helper_apk_sha256=$(sha256_file "$unicode_helper_apk")
  observed_candidate_sha256=$(sha256_file "$candidate_tarball")
  [[ "$observed_app_apk_sha256" == "$expected_app_apk_sha256" &&
     "$observed_helper_apk_sha256" == "$expected_helper_apk_sha256" &&
     "$observed_candidate_sha256" == "$expected_candidate_sha256" ]]
}

if ! verify_exact_release_inputs; then
  echo "the supplied release inputs do not match the explicit expected release identities" >&2
  exit 65
fi
initial_app_apk_sha256=$observed_app_apk_sha256
initial_helper_apk_sha256=$observed_helper_apk_sha256
initial_candidate_sha256=$observed_candidate_sha256

if [[ ! "$wait_attempts" =~ ^[1-9][0-9]*$ ||
      ! "$wait_interval_seconds" =~ ^[0-9]+([.][0-9]+)?$ ]] ||
   (( 10#$wait_attempts > 120 )); then
  echo "the selected-device wait policy is invalid" >&2
  exit 64
fi
if [[ ! "$test_launch_delay_seconds" =~ ^[0-9]+([.][0-9]+)?$ ]]; then
  echo "the test-only runner launch delay is invalid" >&2
  exit 64
fi
if [[ "$lock_root" != "$default_machine_lock_root" &&
      "$lock_root" != "$artifacts_root"/* ]] ||
   [[ "$lock_root" == *'/../'* ||
      "$lock_root" == *'/./'* ||
      "$lock_root" == */.. ||
      "$lock_root" == */. ]]; then
  echo "NFV_E2E_LOCK_ROOT must be the machine-wide default or an absolute test child of repository .artifacts" >&2
  exit 64
fi

inner_evidence_root="$artifacts_root/android-office-document-${physical_serial}-${run_id}"
outer_final_root="$artifacts_root/android-physical-usb-coordinator-${physical_serial}-${run_id}"
outer_evidence_root="${outer_final_root}.partial-$$"
if [[ -e "$inner_evidence_root" || -L "$inner_evidence_root" ]]; then
  echo "refusing to reuse existing inner Android evidence: $inner_evidence_root" >&2
  exit 73
fi
if [[ -e "$outer_final_root" || -L "$outer_final_root" ]]; then
  echo "refusing to reuse existing outer Android evidence: $outer_final_root" >&2
  exit 73
fi
for prior_partial in "${outer_final_root}.partial-"*; do
  if [[ -e "$prior_partial" || -L "$prior_partial" ]]; then
    echo "refusing to continue while prior partial outer evidence requires inspection: $prior_partial" >&2
    exit 73
  fi
done

mkdir -p "$artifacts_root" "$lock_root"
if [[ -L "$artifacts_root" || -L "$lock_root" ]]; then
  echo "Android physical E2E evidence and lock roots must not be symbolic links" >&2
  exit 73
fi
canonical_lock_root=$(CDPATH= cd -- "$lock_root" && pwd -P)
if [[ "$canonical_lock_root" != "$lock_root" ]]; then
  echo "Android physical E2E lock root or an ancestor is redirected" >&2
  exit 73
fi
mkdir "$outer_evidence_root"
mkdir "$outer_evidence_root/preflight"
events_log="$outer_evidence_root/events.log"
touch "$events_log"

export ADB_SERVER_SOCKET=$required_adb_socket

acquired_locks=()
identity_verified=0
device_mutation_started=0
session_started=0
bridge_connected=0
runner_started=0
runner_active=0
runner_pid=
runner_status=-1
runner_termination_failed=0
queued_signal_name=
queued_signal_status=0
inner_binding_status=NOT_RUN
inner_ledger_sha256=
inner_result_sha256=
cleanup_result=NOT_RUN
locks_released=0
lock_release_result=NOT_RUN
signal_name=
input_pre_run_status=NOT_RUN
input_post_run_status=NOT_RUN
tooling_source_capture_complete=0
tooling_source_pre_sha256=
tooling_source_result=NOT_RUN
tooling_source_verifier=

verify_outer_tooling_sources() {
  if (( tooling_source_capture_complete == 0 )); then
    tooling_source_result=INCOMPLETE
    return 65
  fi
  if "$node_bin" "$tooling_source_verifier" verify "$repository_root" "$outer_evidence_root" \
      "$tooling_source_pre_sha256" > "$outer_evidence_root/tooling-source-verify.env" \
      2> "$outer_evidence_root/tooling-source-verify.log"; then
    tooling_source_result=PASS
    return 0
  fi
  tooling_source_result=FAILED
  return 65
}

log_event() {
  printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" >> "$events_log"
}

adb_global() {
  ADB_USB="$isolated_adb_usb" ADB_EMU="$isolated_adb_emu" \
    "$adb_bin" -P "$required_adb_port" "$@"
}

adb_owner_global() {
  "$adb_bin" -P "$normal_adb_port" "$@"
}

adb_owner_selected() {
  "$adb_bin" -P "$normal_adb_port" -s "$physical_serial" "$@"
}

adb_selected() {
  if [[ "$normal_owner_bridge" == 1 ]]; then
    if (( bridge_connected == 1 )); then
      adb_global -s "$required_maestro_endpoint" "$@"
    else
      adb_owner_selected "$@"
    fi
  else
    adb_global -s "$physical_serial" "$@"
  fi
}

adb_usb_selected() {
  if [[ "$normal_owner_bridge" == 1 ]]; then
    adb_owner_selected "$@"
  else
    adb_selected "$@"
  fi
}

adb_forward_global() {
  if [[ "$normal_owner_bridge" == 1 ]]; then
    adb_owner_global "$@"
  else
    adb_global "$@"
  fi
}

adb_reconnect_global() {
  if [[ "$normal_owner_bridge" == 1 ]]; then
    adb_owner_global "$@"
  else
    adb_global "$@"
  fi
}

adb_forward_selected() {
  if [[ "$normal_owner_bridge" == 1 ]]; then
    adb_owner_selected "$@"
  else
    adb_selected "$@"
  fi
}

release_locks() {
  local release_failed=0
  local index
  for ((index=${#acquired_locks[@]} - 1; index >= 0; index -= 1)); do
    if ! rm -f -- "${acquired_locks[$index]}/owner.env"; then
      release_failed=1
    fi
    if ! rmdir -- "${acquired_locks[$index]}"; then
      release_failed=1
    fi
  done
  if (( release_failed == 0 )); then
    acquired_locks=()
    locks_released=1
    return 0
  fi
  return 1
}

make_evidence_readonly() {
  local evidence_root=$1
  local wrong_file_mode
  local wrong_directory_mode
  /usr/bin/find "$evidence_root" -type f -exec /bin/chmod 0444 {} + || return 1
  /usr/bin/find "$evidence_root" -depth -type d -exec /bin/chmod 0555 {} + || return 1
  wrong_file_mode=$(/usr/bin/find "$evidence_root" -type f ! -perm 0444 -print -quit)
  wrong_directory_mode=$(/usr/bin/find "$evidence_root" -type d ! -perm 0555 -print -quit)
  [[ -z "$wrong_file_mode" && -z "$wrong_directory_mode" ]]
}

write_outer_result() {
  local verdict=$1
  local primary_status=$2
  local final_status=$3
  printf '%s\n' \
    'SCHEMA_VERSION=1' \
    'INPUT_IDENTITY_POLICY=EXPLICIT_CALLER_PINNED_SHA256' \
    'EVIDENCE_POLICY=READONLY_CHECKSUM_SEALED_AT_ATOMIC_FINAL_PATH' \
    "TEST_MODE=$test_mode" \
    "RESULT=$verdict" \
    "PRIMARY_EXIT_STATUS=$primary_status" \
    "FINAL_EXIT_STATUS=$final_status" \
    "SIGNAL=${signal_name}" \
    "RUNNER_STARTED=$runner_started" \
    "RUNNER_EXIT_STATUS=$runner_status" \
    "RUNNER_TERMINATION_FAILED=$runner_termination_failed" \
    "INNER_BINDING_STATUS=$inner_binding_status" \
    "INNER_LEDGER_SHA256=$inner_ledger_sha256" \
    "INNER_RESULT_SHA256=$inner_result_sha256" \
    "INPUT_PRE_RUN_STATUS=$input_pre_run_status" \
    "INPUT_POST_RUN_STATUS=$input_post_run_status" \
    "TOOLING_SOURCE_RESULT=$tooling_source_result" \
    "TOOLING_SOURCE_CAPTURE_SHA256=$tooling_source_pre_sha256" \
    "CLEANUP_RESULT=$cleanup_result" \
    "LOCKS_RELEASED=$locks_released" \
    "LOCK_RELEASE_RESULT=$lock_release_result" \
    "FINISHED_UTC=$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
    > "$outer_evidence_root/result.env"
}

wait_for_exact_usb_serial() {
  local attempt
  local observed_state
  local observed_serial
  local stable_samples=0
  for ((attempt=1; attempt <= 10#$wait_attempts; attempt += 1)); do
    observed_state=$(adb_usb_selected get-state 2>/dev/null || true)
    observed_serial=$(adb_usb_selected get-serialno 2>/dev/null | tr -d '\r\n' || true)
    if [[ "$observed_state" == device && "$observed_serial" == "$physical_serial" ]]; then
      stable_samples=$((stable_samples + 1))
      if (( stable_samples >= 3 )); then
        return 0
      fi
    else
      stable_samples=0
    fi
    sleep "$wait_interval_seconds"
  done
  return 1
}

verify_selected_identity() {
  local observed_state
  local observed_serial
  local hardware_serial
  local boot_serial
  local qemu_marker
  local device_abis
  local expected_transport_serial

  observed_state=$(adb_selected get-state 2>/dev/null || true)
  observed_serial=$(adb_selected get-serialno 2>/dev/null | tr -d '\r\n' || true)
  hardware_serial=$(adb_selected shell getprop ro.serialno | tr -d '\r\n')
  boot_serial=$(adb_selected shell getprop ro.boot.serialno | tr -d '\r\n')
  qemu_marker=$(adb_selected shell getprop ro.kernel.qemu | tr -d '\r\n')
  device_abis=$(adb_selected shell getprop ro.product.cpu.abilist | tr -d '\r\n')

  expected_transport_serial=$physical_serial
  if [[ "$normal_owner_bridge" == 1 && "$bridge_connected" == 1 ]]; then
    expected_transport_serial=$required_maestro_endpoint
  fi

  if [[ "$observed_state" != device ||
        "$observed_serial" != "$expected_transport_serial" ||
        "$hardware_serial" != "$physical_serial" ||
        "$boot_serial" != "$physical_serial" ||
        "$qemu_marker" == 1 ||
        ",${device_abis}," != *",${expected_abi},"* ]]; then
    return 1
  fi

  verified_hardware_serial=$hardware_serial
  verified_boot_serial=$boot_serial
  verified_qemu_marker=${qemu_marker:-0}
  verified_device_abis=$device_abis
  return 0
}

wait_for_bridge_device() {
  local attempt
  local observed_state
  local max_attempts=${1:-$wait_attempts}
  for ((attempt=1; attempt <= 10#$max_attempts; attempt += 1)); do
    observed_state=$(adb_selected get-state 2>/dev/null || true)
    if [[ "$observed_state" == device ]] && verify_selected_identity; then
      return 0
    fi
    sleep "$wait_interval_seconds"
  done
  return 1
}

wait_for_owner_forward() {
  local attempt
  local bridge_forward_listing
  for ((attempt=1; attempt <= 10; attempt += 1)); do
    bridge_forward_listing=$(adb_forward_global forward --list 2>/dev/null || true)
    selected_forward_state "$bridge_forward_listing"
    if (( selected_forward_present == 1 && selected_forward_conflict == 0 )); then
      return 0
    fi
    sleep 1
  done
  return 1
}

ensure_owner_forward() {
  local attempt
  for ((attempt=1; attempt <= 3; attempt += 1)); do
    if wait_for_owner_forward; then
      return 0
    fi
    if ! adb_owner_selected forward --no-rebind \
        "tcp:${required_forward_port}" "tcp:${required_device_tcp_port}" \
        >> "$outer_evidence_root/normal-owner-forward-retry.log" 2>&1; then
      return 1
    fi
  done
  wait_for_owner_forward
}

connect_isolated_bridge() {
  local attempt
  local connect_status
  local bridge_forward_listing
  : > "$outer_evidence_root/isolated-bridge-connect.log"
  for ((attempt=1; attempt <= 3; attempt += 1)); do
    printf 'ATTEMPT=%s\n' "$attempt" >> "$outer_evidence_root/isolated-bridge-connect.log"
    if ! ensure_owner_forward; then
      printf 'FORWARD_RESULT=FAILED\n' >> "$outer_evidence_root/isolated-bridge-connect.log"
      return 1
    fi
    if adb_global connect "$required_maestro_endpoint" \
        >> "$outer_evidence_root/isolated-bridge-connect.log" 2>&1; then
      connect_status=0
    else
      connect_status=$?
    fi
    printf 'CONNECT_STATUS=%s\n' "$connect_status" >> "$outer_evidence_root/isolated-bridge-connect.log"
    if (( connect_status == 0 )); then
      bridge_connected=1
      if wait_for_bridge_device 10; then
        printf 'BRIDGE_RESULT=PASS\n' >> "$outer_evidence_root/isolated-bridge-connect.log"
        return 0
      fi
      bridge_connected=0
      adb_global disconnect "$required_maestro_endpoint" \
        >> "$outer_evidence_root/isolated-bridge-connect.log" 2>&1 || true
    fi
    if (( attempt < 3 )); then sleep 1; fi
  done
  printf 'BRIDGE_RESULT=FAILED\n' >> "$outer_evidence_root/isolated-bridge-connect.log"
  return 1
}

selected_forward_state() {
  local forward_listing=$1
  local forward_serial
  local local_endpoint
  local remote_endpoint
  local extra
  selected_forward_present=0
  selected_forward_conflict=0
  while IFS=' ' read -r forward_serial local_endpoint remote_endpoint extra; do
    [[ -z "$forward_serial" ]] && continue
    if [[ "$local_endpoint" == "tcp:${required_forward_port}" ]]; then
      if [[ "$forward_serial" == "$physical_serial" &&
            "$remote_endpoint" == "tcp:${required_device_tcp_port}" &&
            -z "$extra" ]]; then
        selected_forward_present=1
      else
        selected_forward_conflict=1
      fi
    fi
  done < <(printf '%s\n' "$forward_listing")
}

assert_forward_port_unowned() {
  local phase=$1
  local lsof_status
  local forward_listing
  local forward_status
  local lsof_output="$outer_evidence_root/preflight/lsof-${phase}.txt"

  if "$lsof_bin" -nP -iTCP:"$required_forward_port" -sTCP:LISTEN \
      > "$lsof_output" 2>&1; then
    lsof_status=0
  else
    lsof_status=$?
  fi
  if (( lsof_status == 0 )); then
    echo "refusing localhost:${required_forward_port}: an existing process owns the selected port" >&2
    return 73
  fi
  if (( lsof_status != 1 )); then
    echo "could not prove localhost:${required_forward_port} is unowned" >&2
    return 69
  fi

  if forward_listing=$(adb_forward_global forward --list 2>/dev/null); then
    forward_status=0
  else
    forward_status=$?
  fi
  if (( forward_status != 0 )); then
    echo "could not inspect isolated ADB forwards" >&2
    return 69
  fi
  selected_forward_state "$forward_listing"
  if (( selected_forward_present == 1 || selected_forward_conflict == 1 )); then
    echo "refusing localhost:${required_forward_port}: an ADB forward already owns the selected port" >&2
    return 73
  fi
  return 0
}

bind_inner_evidence() {
  local replay_status
  local pass_count
  local failed_count
  local ledger_entries
  local inner_result_value
  local flow_manifest_sha256=''
  local flow_manifest_rows
  local flow_report_count
  local flow_screenshot_count
  local evidence_relative_path
  local report_name
  local required_line
  local expected_state=cleared
  local matrix_device_id=$physical_serial
  if [[ "$normal_owner_bridge" == 1 ]]; then
    matrix_device_id=$required_maestro_endpoint
  fi
  if [[ ! -d "$inner_evidence_root" || -L "$inner_evidence_root" ||
        ! -f "$inner_evidence_root/evidence-tree-sha256.txt" ||
        -L "$inner_evidence_root/evidence-tree-sha256.txt" ||
        ! -f "$inner_evidence_root/result.env" ||
        -L "$inner_evidence_root/result.env" ]]; then
    inner_binding_status=MISSING
    return 1
  fi
  if (
      cd "$inner_evidence_root"
      "$shasum_bin" -a 256 -c evidence-tree-sha256.txt
    ) > "$outer_evidence_root/inner-ledger-replay.log" 2>&1; then
    replay_status=0
  else
    replay_status=$?
  fi
  if (( replay_status != 0 )); then
    inner_binding_status=REPLAY_FAILED
    return 1
  fi
  pass_count=$(grep -Ec '^RESULT=PASSED$' "$inner_evidence_root/result.env" || true)
  if [[ $(grep -Ec '^RESULT=' "$inner_evidence_root/result.env" || true) != 1 ]]; then
    inner_binding_status=RESULT_FAILED
    return 1
  fi
  if (( runner_status == 0 )); then
    if [[ "$pass_count" != 1 ]]; then
      inner_binding_status=RESULT_FAILED
      return 1
    fi
    if [[ "$require_fresh_install" == 1 ]]; then
      expected_state=verified-fresh-install
    fi
    for required_line in \
      "DEVICE_SERIAL=$physical_serial" \
      'TARGET_KIND=physical' \
      "EXPECTED_PHYSICAL_SERIAL=$physical_serial" \
      "DEVICE_HARDWARE_SERIAL=$physical_serial" \
      "DEVICE_BOOT_SERIAL=$physical_serial" \
      'ACTIVE_ANDROID_USER=0' \
      "APK_SHA256=$expected_app_apk_sha256" \
      "UNICODE_HELPER_APK_SHA256=$expected_helper_apk_sha256" \
      "CANDIDATE_TARBALL_SHA256=$expected_candidate_sha256" \
      'INSTALL_MODE=streamed-and-verified' \
      "EXAMPLE_INITIAL_STATE=$expected_state" \
      "INSTALLED_APK_SHA256=$expected_app_apk_sha256" \
      "INSTALLED_UNICODE_HELPER_SHA256=$expected_helper_apk_sha256" \
      "MAESTRO_SCOPE=$maestro_scope" \
      "EXPECTED_FLOW_COUNT=$expected_flow_count" \
      'FLOW_EVIDENCE_RESULT=PASS' \
      "FLOW_COUNT=$expected_flow_count" \
      "FLOW_REPORT_COUNT=$expected_flow_report_count" \
      "FLOW_SCREENSHOT_COUNT=$expected_flow_screenshot_count" \
      "FLOW_EVIDENCE_FILE_COUNT=$expected_flow_evidence_file_count"; do
      if [[ $(grep -Ec "^${required_line%%=*}=" "$inner_evidence_root/result.env" || true) != 1 ||
            $(grep -Fxc "$required_line" "$inner_evidence_root/result.env" || true) != 1 ]]; then
        inner_binding_status=SEMANTIC_MISMATCH
        return 1
      fi
    done
    # Replay independent proof with the outer capture's verifier and pre-run pin.
    # Do not write to a sealed inner tree or accept a reduced inner source inventory.
    if [[ $(grep -Fxc "TOOLING_SOURCE_CAPTURE_SHA256=$tooling_source_pre_sha256" \
          "$inner_evidence_root/result.env" || true) != 1 ]] ||
       ! "$node_bin" "$tooling_source_verifier" retained "$inner_evidence_root" \
          "$tooling_source_pre_sha256" > "$outer_evidence_root/inner-tooling-source-replay.env" \
          2> "$outer_evidence_root/inner-tooling-source-replay.log"; then
      inner_binding_status=TOOLING_SOURCE_PROOF_FAILED
      return 1
    fi
    local attempt_digest
    attempt_digest=$(sed -n 's/^ATTEMPT_EVIDENCE_SUMMARY_SHA256=//p' "$inner_evidence_root/result.env")
    if [[ ! "$attempt_digest" =~ ^[0-9a-f]{64}$ ]] ||
       ! "$node_bin" "$outer_evidence_root/tooling-source/source/scripts/e2e/android-attempt-evidence.mjs" verify \
          "$inner_evidence_root/maestro" "$maestro_scope" "$attempt_digest" \
          > "$outer_evidence_root/inner-attempt-evidence-replay.env" \
          2> "$outer_evidence_root/inner-attempt-evidence-replay.log"; then
      inner_binding_status=ATTEMPT_EVIDENCE_PROOF_FAILED
      return 1
    fi
    local proof_file proof_key
    for proof_file in inner-tooling-source-replay.env inner-attempt-evidence-replay.env; do
      while IFS= read -r required_line; do
        [[ -n "$required_line" ]] || continue
        proof_key=${required_line%%=*}
        if [[ $(grep -Ec "^${proof_key}=" "$inner_evidence_root/result.env" || true) != 1 ||
              $(grep -Fxc "$required_line" "$inner_evidence_root/result.env" || true) != 1 ]]; then
          inner_binding_status=PROOF_SUMMARY_MISMATCH
          return 1
        fi
      done < "$outer_evidence_root/$proof_file"
    done
    if [[ ! -s "$inner_evidence_root/maestro/flow-evidence.env" ||
          -L "$inner_evidence_root/maestro/flow-evidence.env" ||
          ! -s "$inner_evidence_root/maestro/flow-evidence-sha256.txt" ||
          -L "$inner_evidence_root/maestro/flow-evidence-sha256.txt" ]]; then
      inner_binding_status=FLOW_EVIDENCE_MISSING
      return 1
    fi
    if ! (
        cd "$inner_evidence_root/maestro"
        "$shasum_bin" -a 256 -c flow-evidence-sha256.txt
      ) > "$outer_evidence_root/flow-evidence-replay.log" 2>&1; then
      inner_binding_status=FLOW_EVIDENCE_REPLAY_FAILED
      return 1
    fi
    flow_manifest_sha256=$(sha256_file \
      "$inner_evidence_root/maestro/flow-evidence-sha256.txt")
    flow_manifest_rows=$(wc -l < \
      "$inner_evidence_root/maestro/flow-evidence-sha256.txt" | tr -d ' ')
    flow_report_count=$(/usr/bin/find "$inner_evidence_root/maestro" \
      -maxdepth 1 -type f -name '*.xml' | wc -l | tr -d ' ')
    flow_screenshot_count=$(/usr/bin/find \
      "$inner_evidence_root/maestro/screenshots" -type f -name '*.png' | \
      wc -l | tr -d ' ')
    if [[ "$flow_manifest_rows" != "$expected_flow_evidence_file_count" ||
          "$flow_report_count" != "$expected_flow_report_count" ||
          "$flow_screenshot_count" != "$expected_flow_screenshot_count" ||
          $(grep -Fxc "FLOW_EVIDENCE_MANIFEST_SHA256=$flow_manifest_sha256" \
            "$inner_evidence_root/result.env" || true) != 1 ||
          $(grep -Fxc "FLOW_EVIDENCE_MANIFEST_SHA256=$flow_manifest_sha256" \
            "$inner_evidence_root/maestro/flow-evidence.env" || true) != 1 ]]; then
      inner_binding_status=FLOW_EVIDENCE_SUMMARY_MISMATCH
      return 1
    fi
    for report_name in \
      open-document.doc \
      open-document.docx \
      password-document-password.doc \
      password-document-password.docx \
      fixture-source-integrity \
      password-document-unicode-password.doc \
      password-document-unicode-password.docx; do
      evidence_relative_path="${report_name}.xml"
      if [[ ! -s "$inner_evidence_root/maestro/$evidence_relative_path" ||
            -L "$inner_evidence_root/maestro/$evidence_relative_path" ||
            $(grep -Ec '<testcase([[:space:]>])' \
              "$inner_evidence_root/maestro/$evidence_relative_path" || true) != 1 ||
            $(grep -Ec '<(failure|error)([[:space:]>])' \
              "$inner_evidence_root/maestro/$evidence_relative_path" || true) != 0 ||
            $(grep -F "  $evidence_relative_path" \
              "$inner_evidence_root/maestro/flow-evidence-sha256.txt" | wc -l | tr -d ' ') != 1 ]]; then
        inner_binding_status=FLOW_REPORT_INVENTORY_MISMATCH
        return 1
      fi
    done
    for evidence_relative_path in \
      screenshots/open-document.doc/screenshots/word-rendered-and-searchable.png \
      screenshots/open-document.docx/screenshots/word-rendered-and-searchable.png \
      screenshots/password-document-password.doc/screenshots/password-word-rendered-and-searchable.png \
      screenshots/password-document-password.docx/screenshots/password-word-rendered-and-searchable.png \
      screenshots/fixture-source-integrity/screenshots/fixture-source-integrity-verified.png \
      screenshots/password-document-unicode-password.doc/password-document-unicode-password.doc-password-rejected.png \
      screenshots/password-document-unicode-password.doc/password-document-unicode-password.doc-rendered.png \
      screenshots/password-document-unicode-password.docx/password-document-unicode-password.docx-password-rejected.png \
      screenshots/password-document-unicode-password.docx/password-document-unicode-password.docx-rendered.png; do
      if [[ ! -s "$inner_evidence_root/maestro/$evidence_relative_path" ||
            -L "$inner_evidence_root/maestro/$evidence_relative_path" ||
            $(grep -F "  $evidence_relative_path" \
              "$inner_evidence_root/maestro/flow-evidence-sha256.txt" | wc -l | tr -d ' ') != 1 ]]; then
        inner_binding_status=FLOW_SCREENSHOT_INVENTORY_MISMATCH
        return 1
      fi
    done
    if [[ $(grep -Fxc \
        "Maestro matrix passed $expected_flow_count flows on $matrix_device_id with scope $maestro_scope." \
        "$outer_evidence_root/inner-runner.log" || true) != 1 ]]; then
      inner_binding_status=FLOW_COUNT_MISMATCH
      return 1
    fi
    inner_binding_status=PASS
    inner_result_value=PASSED
  else
    failed_count=$(grep -Ec '^RESULT=FAILED_OR_INTERRUPTED$' \
      "$inner_evidence_root/result.env" || true)
    if [[ "$pass_count" != 0 || "$failed_count" != 1 ]]; then
      inner_binding_status=FAILED_RESULT_MISMATCH
      return 1
    fi
    inner_binding_status=FAILURE_BOUND
    inner_result_value=FAILED_OR_INTERRUPTED
  fi
  ledger_entries=$(wc -l < "$inner_evidence_root/evidence-tree-sha256.txt" | tr -d ' ')
  inner_ledger_sha256=$(sha256_file "$inner_evidence_root/evidence-tree-sha256.txt")
  inner_result_sha256=$(sha256_file "$inner_evidence_root/result.env")
  if ! make_evidence_readonly "$inner_evidence_root"; then
    inner_binding_status=READONLY_SEAL_FAILED
    return 1
  fi
  if ! printf '%s\n' \
    'SCHEMA_VERSION=1' \
    "INNER_BINDING_STATUS=$inner_binding_status" \
    "INNER_EVIDENCE_ROOT=$inner_evidence_root" \
    "INNER_LEDGER_ENTRIES=$ledger_entries" \
    "INNER_LEDGER_SHA256=$inner_ledger_sha256" \
    "INNER_RESULT_SHA256=$inner_result_sha256" \
    "FLOW_EVIDENCE_MANIFEST_SHA256=$flow_manifest_sha256" \
    'INNER_LEDGER_REPLAY=PASS' \
    "INNER_RESULT=$inner_result_value" \
    'INNER_READONLY_SEAL=PASS' \
    > "$outer_evidence_root/inner-evidence-binding.env"; then
    inner_binding_status=BINDING_WRITE_FAILED
    return 1
  fi
  return 0
}

write_failed_inner_binding() {
  printf '%s\n' \
    'SCHEMA_VERSION=1' \
    "INNER_BINDING_STATUS=$inner_binding_status" \
    "INNER_EVIDENCE_ROOT=$inner_evidence_root" \
    "INNER_LEDGER_SHA256=$inner_ledger_sha256" \
    "INNER_RESULT_SHA256=$inner_result_sha256" \
    > "$outer_evidence_root/inner-evidence-binding.env"
}

verify_pass_evidence_inventory() {
  local required_file
  local required_line
  for required_file in \
    cleanup.env \
    inner-evidence-binding.env \
    inner-runner.log \
    input-pre-run.env \
    input-post-run.env \
    tooling-source/result.env \
    inner-tooling-source-replay.env \
    inner-attempt-evidence-replay.env; do
    if [[ ! -f "$outer_evidence_root/$required_file" ||
          -L "$outer_evidence_root/$required_file" ]]; then
      return 1
    fi
  done
  for required_line in \
    'CLEANUP_RESULT=PASS:cleanup.env' \
    'SELECTED_FORWARD_ABSENT=true:cleanup.env' \
    'FORWARD_PORT_LISTENER_ABSENT=true:cleanup.env' \
    'INNER_BINDING_STATUS=PASS:inner-evidence-binding.env' \
    'INNER_LEDGER_REPLAY=PASS:inner-evidence-binding.env' \
    'INNER_READONLY_SEAL=PASS:inner-evidence-binding.env' \
    'INPUT_PRE_RUN_STATUS=PASS:input-pre-run.env' \
    'INPUT_POST_RUN_STATUS=PASS:input-post-run.env' \
    'TOOLING_SOURCE_RESULT=PASS:tooling-source/result.env' \
    'TOOLING_SOURCE_RESULT=PASS:inner-tooling-source-replay.env' \
    'ATTEMPT_EVIDENCE_RESULT=PASS:inner-attempt-evidence-replay.env'; do
    local expected=${required_line%%:*}
    local file=${required_line#*:}
    if [[ $(grep -Fxc "$expected" "$outer_evidence_root/$file" || true) != 1 ]]; then
      return 1
    fi
  done
}

cleanup_selected_device() {
  local cleanup_failed=0
  local forward_listing
  local forward_status
  local package_name
  local command_status
  local final_tcp_port=
  local forward_absent=0
  local lsof_status

  if (( identity_verified == 0 )); then
    if (( device_mutation_started == 0 )); then
      cleanup_result=NOT_REQUIRED
      if ! printf '%s\n' \
        'SCHEMA_VERSION=1' \
        'CLEANUP_RESULT=NOT_REQUIRED' \
        'DEVICE_MUTATION_STARTED=false' \
        > "$outer_evidence_root/cleanup.env"; then
        cleanup_result=FAILED
        return 1
      fi
      return 0
    fi
    cleanup_result=FAILED
    if ! printf '%s\n' \
      'SCHEMA_VERSION=1' \
      'CLEANUP_RESULT=FAILED' \
      'FAILURE=IDENTITY_NOT_VERIFIED_AFTER_DEVICE_MUTATION' \
      > "$outer_evidence_root/cleanup.env"; then
      return 1
    fi
    return 1
  fi

  log_event cleanup-forward-check
  if forward_listing=$(adb_forward_global forward --list 2>/dev/null); then
    forward_status=0
  else
    forward_status=$?
  fi
  if (( forward_status != 0 )); then
    cleanup_failed=1
  else
    selected_forward_state "$forward_listing"
    if (( selected_forward_conflict == 1 )); then
      cleanup_failed=1
    elif (( selected_forward_present == 1 )); then
      log_event cleanup-forward-remove
      if adb_forward_selected forward --remove "tcp:${required_forward_port}" \
          > "$outer_evidence_root/forward-remove.log" 2>&1; then
        command_status=0
      else
        command_status=$?
      fi
      if (( command_status != 0 )); then
        cleanup_failed=1
      fi
    fi
  fi

  if forward_listing=$(adb_forward_global forward --list 2>/dev/null); then
    selected_forward_state "$forward_listing"
    if (( selected_forward_present == 0 && selected_forward_conflict == 0 )); then
      forward_absent=1
    else
      cleanup_failed=1
    fi
  else
    cleanup_failed=1
  fi

  if (( session_started == 1 )); then
    for package_name in \
      nitrofileviewer.example \
      nitrofileviewer.unicodeinput.test \
      dev.mobile.maestro \
      dev.mobile.maestro.test; do
      log_event "cleanup-force-stop:${package_name}"
      # Inner recovery can drop the bridge endpoint. The exact USB owner remains
      # the cleanup transport even when the forward/isolated connection is gone.
      if adb_usb_selected shell am force-stop --user 0 "$package_name" \
          >> "$outer_evidence_root/force-stop.log" 2>&1; then
        command_status=0
      else
        command_status=$?
      fi
      if (( command_status != 0 )); then
        cleanup_failed=1
      fi
    done
  fi

  if (( device_mutation_started == 1 )); then
    local bridge_was_connected=$bridge_connected
    log_event cleanup-adb-usb
    if adb_usb_selected usb > "$outer_evidence_root/adb-usb-cleanup.log" 2>&1; then
      command_status=0
    else
      command_status=$?
    fi
    if (( command_status != 0 )); then
      cleanup_failed=1
    elif [[ "$normal_owner_bridge" == 1 ]]; then
      bridge_connected=0
      if (( bridge_was_connected == 1 )); then
        if ! adb_global disconnect "$required_maestro_endpoint" \
            > "$outer_evidence_root/adb-disconnect-cleanup.log" 2>&1; then
          cleanup_failed=1
        fi
      else
        printf 'bridge endpoint was never connected; disconnect not required\n' \
          > "$outer_evidence_root/adb-disconnect-cleanup.log"
      fi
      if ! wait_for_exact_usb_serial; then
        cleanup_failed=1
      elif ! verify_selected_identity; then
        cleanup_failed=1
      fi
      if (( cleanup_failed == 0 )); then
        log_event cleanup-usb-reverified
        final_tcp_port=$(adb_usb_selected shell getprop service.adb.tcp.port | tr -d '\r\n')
        if [[ "$final_tcp_port" != 0 ]]; then
          cleanup_failed=1
        else
          log_event cleanup-tcp-port-zero
        fi
      fi
    elif ! wait_for_exact_usb_serial; then
      cleanup_failed=1
    elif ! verify_selected_identity; then
      cleanup_failed=1
    else
      log_event cleanup-usb-reverified
      final_tcp_port=$(adb_usb_selected shell getprop service.adb.tcp.port | tr -d '\r\n')
      if [[ "$final_tcp_port" != 0 ]]; then
        cleanup_failed=1
      else
        log_event cleanup-tcp-port-zero
      fi
    fi
  elif ! verify_selected_identity; then
    cleanup_failed=1
  else
    final_tcp_port=$(adb_usb_selected shell getprop service.adb.tcp.port | tr -d '\r\n')
    if [[ "$final_tcp_port" != 0 ]]; then
      cleanup_failed=1
    else
      log_event cleanup-no-mutation-usb-port-zero
    fi
  fi

  if "$lsof_bin" -nP -iTCP:"$required_forward_port" -sTCP:LISTEN \
      > "$outer_evidence_root/lsof-after-cleanup.txt" 2>&1; then
    lsof_status=0
  else
    lsof_status=$?
  fi
  if (( lsof_status != 1 )); then
    cleanup_failed=1
  fi

  if [[ "$normal_owner_bridge" == 1 ]]; then
    log_event cleanup-isolated-adb-stop
    if ! adb_global kill-server > "$outer_evidence_root/adb-kill-server-cleanup.log" 2>&1; then
      cleanup_failed=1
    fi
  fi

  if (( cleanup_failed == 0 )); then
    cleanup_result=PASS
  else
    cleanup_result=FAILED
  fi
  if ! printf '%s\n' \
    'SCHEMA_VERSION=1' \
    "CLEANUP_RESULT=$cleanup_result" \
    "DEVICE_MUTATION_STARTED=$([[ $device_mutation_started == 1 ]] && printf true || printf false)" \
    "SESSION_STARTED=$([[ $session_started == 1 ]] && printf true || printf false)" \
    "FINAL_USB_SERIAL=${verified_hardware_serial:-}" \
    "FINAL_BOOT_SERIAL=${verified_boot_serial:-}" \
    "FINAL_ADB_TCP_PORT=$final_tcp_port" \
    "SELECTED_FORWARD_ABSENT=$([[ $forward_absent == 1 ]] && printf true || printf false)" \
    "FORWARD_PORT_LISTENER_ABSENT=$([[ $lsof_status == 1 ]] && printf true || printf false)" \
    > "$outer_evidence_root/cleanup.env"; then
    cleanup_result=FAILED
    return 1
  fi
  (( cleanup_failed == 0 ))
}

finalize_coordinator() {
  local primary_status=$?
  local cleanup_status=0
  local binding_status=0
  local final_status=$primary_status
  local verdict=FAILED
  local seal_status=0
  local seal_output
  local write_status
  local replay_output

  trap - EXIT
  trap '' INT TERM HUP
  set +e
  log_event finalization-begin
  if (( runner_termination_failed == 1 )); then
    cleanup_result=FAILED
    if ! printf '%s\n' \
      'SCHEMA_VERSION=1' \
      'CLEANUP_RESULT=FAILED' \
      'FAILURE=RUNNER_PROCESS_GROUP_TERMINATION_NOT_PROVED' \
      > "$outer_evidence_root/cleanup.env"; then
      cleanup_result=FAILED
    fi
    cleanup_status=1
  else
    cleanup_selected_device
    cleanup_status=$?
  fi
  bind_inner_evidence
  binding_status=$?
  if (( binding_status != 0 )); then
    if ! write_failed_inner_binding; then
      inner_binding_status=BINDING_WRITE_FAILED
      binding_status=1
    fi
  fi
  if verify_exact_release_inputs; then
    input_post_run_status=PASS
  else
    input_post_run_status=FAILED
    binding_status=1
  fi
  if ! printf '%s\n' \
    'SCHEMA_VERSION=1' \
    "INPUT_POST_RUN_STATUS=$input_post_run_status" \
    "APP_APK_SHA256=$observed_app_apk_sha256" \
    "UNICODE_HELPER_APK_SHA256=$observed_helper_apk_sha256" \
    "CANDIDATE_TARBALL_SHA256=$observed_candidate_sha256" \
    > "$outer_evidence_root/input-post-run.env"; then
    input_post_run_status=WRITE_FAILED
    binding_status=1
  fi

  if ! verify_outer_tooling_sources; then
    binding_status=1
  fi

  if (( cleanup_status == 0 )); then
    log_event cleanup-proof-complete
    log_event locks-release
    release_locks
    if (( $? != 0 )); then
      locks_released=0
      lock_release_result=FAILED
      cleanup_status=1
    else
      lock_release_result=PASS
    fi
  else
    lock_release_result=RETAINED
    log_event locks-retained-cleanup-incomplete
  fi

  if (( primary_status == 0 && cleanup_status == 0 && binding_status == 0 )) &&
     [[ "$inner_binding_status" == PASS &&
        "$input_pre_run_status" == PASS &&
        "$input_post_run_status" == PASS ]]; then
    if verify_pass_evidence_inventory; then
      if [[ "$test_mode" == 0 ]]; then
        verdict=PASSED
      else
        verdict=TEST_PASSED
      fi
      final_status=0
    else
      inner_binding_status=MANDATORY_EVIDENCE_INVENTORY_FAILED
      final_status=74
    fi
  elif (( final_status == 0 )); then
    final_status=74
  fi

  log_event outer-evidence-seal-begin
  write_outer_result "$verdict" "$primary_status" "$final_status"
  write_status=$?
  if (( write_status != 0 )); then
    echo "could not write the final outer Android evidence result" >&2
    seal_status=65
  else
    seal_output=$("$node_bin" "$sealer" "$outer_evidence_root" 2>&1)
    seal_status=$?
  fi
  if (( seal_status == 0 )); then
    if ! make_evidence_readonly "$outer_evidence_root"; then
      seal_status=65
      seal_output='could not apply and verify the read-only outer evidence policy'
    elif ! replay_output=$(cd "$outer_evidence_root" && \
        "$shasum_bin" -a 256 -c evidence-tree-sha256.txt 2>&1); then
      seal_status=65
      seal_output=$replay_output
    elif [[ -e "$outer_final_root" || -L "$outer_final_root" ]]; then
      seal_status=73
      seal_output='the accepted final outer evidence path appeared before atomic rename'
    elif ! /bin/mv "$outer_evidence_root" "$outer_final_root"; then
      seal_status=73
      seal_output='could not atomically publish the read-only outer evidence path'
    else
      outer_evidence_root=$outer_final_root
    fi
  fi
  if (( seal_status != 0 )); then
    printf '%s\n' "$seal_output" >&2
    final_status=65
  else
    printf '%s\n' "$seal_output"
  fi
  if [[ "$verdict" == PASSED && $seal_status == 0 ]]; then
    echo "Physical Android DOC/DOCX coordinator evidence: $outer_final_root"
  fi
  exit "$final_status"
}

terminate_runner_group() {
  local attempt
  if [[ ! "$runner_pid" =~ ^[1-9][0-9]*$ ]]; then
    return 1
  fi
  kill -TERM -- "-$runner_pid" 2>/dev/null || true
  for ((attempt=1; attempt <= 20; attempt += 1)); do
    if ! kill -0 -- "-$runner_pid" 2>/dev/null; then
      wait "$runner_pid" 2>/dev/null || true
      return 0
    fi
    sleep 0.25
  done
  kill -KILL -- "-$runner_pid" 2>/dev/null || true
  for ((attempt=1; attempt <= 20; attempt += 1)); do
    if ! kill -0 -- "-$runner_pid" 2>/dev/null; then
      wait "$runner_pid" 2>/dev/null || true
      return 0
    fi
    sleep 0.25
  done
  return 1
}

handle_signal() {
  local name=$1
  local exit_status=$2
  signal_name=$name
  trap '' INT TERM HUP
  if (( runner_active == 1 )) && [[ "$runner_pid" =~ ^[1-9][0-9]*$ ]]; then
    if terminate_runner_group; then
      runner_active=0
    else
      runner_termination_failed=1
    fi
    runner_status=$exit_status
  fi
  exit "$exit_status"
}

queue_runner_launch_signal() {
  queued_signal_name=$1
  queued_signal_status=$2
}

trap finalize_coordinator EXIT
trap 'handle_signal HUP 129' HUP
trap 'handle_signal INT 130' INT
trap 'handle_signal TERM 143' TERM

acquire_lock() {
  local lock_name=$1
  local lock_directory="$lock_root/$lock_name.lock"
  if ! mkdir "$lock_directory"; then
    echo "could not acquire exclusive Android physical E2E lock: $lock_name" >&2
    return 73
  fi
  acquired_locks+=("$lock_directory")
  printf '%s\n' \
    'SCHEMA_VERSION=1' \
    "PID=$$" \
    "RUN_ID=$run_id" \
    "PHYSICAL_SERIAL=$physical_serial" \
    "ACQUIRED_UTC=$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
    > "$lock_directory/owner.env"
  log_event "lock-acquired:${lock_name}"
}

acquire_lock "serial-${physical_serial}"
acquire_lock "adb-port-${required_adb_port}"
acquire_lock "forward-port-${required_forward_port}"

source_app_apk=$app_apk
source_unicode_helper_apk=$unicode_helper_apk
source_candidate_tarball=$candidate_tarball
candidate_tarball="$outer_evidence_root/inputs/$candidate_name"
mkdir "$outer_evidence_root/inputs"
if [[ "$test_mode" == 1 ]]; then
  run_inputs_policy=PRIVATE_TEST_FILE_COPIES
  /bin/cp "$source_app_apk" "$outer_evidence_root/inputs/app-release.apk"
  /bin/cp "$source_unicode_helper_apk" \
    "$outer_evidence_root/inputs/unicode-password-e2e-release.apk"
  /bin/cp "$source_candidate_tarball" "$candidate_tarball"
else
  run_inputs_policy=PRIVATE_APFS_COW_SNAPSHOTS
  /bin/cp -c "$source_app_apk" "$outer_evidence_root/inputs/app-release.apk"
  /bin/cp -c "$source_unicode_helper_apk" \
    "$outer_evidence_root/inputs/unicode-password-e2e-release.apk"
  /bin/cp -c "$source_candidate_tarball" "$candidate_tarball"
fi
chmod 0444 "$outer_evidence_root/inputs/app-release.apk" \
  "$outer_evidence_root/inputs/unicode-password-e2e-release.apk" \
  "$candidate_tarball"
app_apk="$outer_evidence_root/inputs/app-release.apk"
unicode_helper_apk="$outer_evidence_root/inputs/unicode-password-e2e-release.apk"
if ! verify_exact_release_inputs; then
  echo "the private COW release-input snapshots differ from the explicit expected release identities" >&2
  exit 65
fi

printf '%s\n' \
  'SCHEMA_VERSION=1' \
  'INPUT_IDENTITY_POLICY=EXPLICIT_CALLER_PINNED_SHA256' \
  "STARTED_UTC=$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  "PHYSICAL_USB_SERIAL=$physical_serial" \
  "EXPECTED_ABI=$expected_abi" \
  "ADB_SERVER_PORT=$required_adb_port" \
  "ADB_SERVER_SOCKET=$required_adb_socket" \
  "NORMAL_ADB_SERVER_PORT=$normal_adb_port" \
  "NORMAL_ADB_SERVER_SOCKET=$normal_adb_socket" \
  "NORMAL_OWNER_BRIDGE=$normal_owner_bridge" \
  "MAESTRO_ENDPOINT=$required_maestro_endpoint" \
  "MAESTRO_SCOPE=$maestro_scope" \
  "EXPECTED_FLOW_COUNT=$expected_flow_count" \
  "TEST_MODE=$test_mode" \
  "DEVICE_TCP_PORT=$required_device_tcp_port" \
  "LOCK_ROOT=$lock_root" \
  "SOURCE_APP_APK=$source_app_apk" \
  "REQUIRE_FRESH_INSTALL=$require_fresh_install" \
  "SOURCE_UNICODE_HELPER_APK=$source_unicode_helper_apk" \
  "SOURCE_CANDIDATE_TARBALL=$source_candidate_tarball" \
  "RUN_INPUTS=$run_inputs_policy" \
  "ADB_BIN_SHA256=$(sha256_file "$adb_bin")" \
  "MAESTRO_BIN_SHA256=$(sha256_file "$maestro_bin")" \
  "INNER_RUNNER_SHA256=$(sha256_file "$inner_runner")" \
  "APP_APK_SHA256=$initial_app_apk_sha256" \
  "EXPECTED_APP_APK_SHA256=$expected_app_apk_sha256" \
  "UNICODE_HELPER_APK_SHA256=$initial_helper_apk_sha256" \
  "EXPECTED_UNICODE_HELPER_APK_SHA256=$expected_helper_apk_sha256" \
  "CANDIDATE_TARBALL_SHA256=$initial_candidate_sha256" \
  "EXPECTED_CANDIDATE_TARBALL_SHA256=$expected_candidate_sha256" \
  > "$outer_evidence_root/coordinator-inputs.env"

tooling_source_pre_sha256=$("$node_bin" "$script_dir/capture-office-tooling-source.mjs" capture \
  "$repository_root" "$outer_evidence_root" "$maestro_scope")
if [[ ! "$tooling_source_pre_sha256" =~ ^[0-9a-f]{64}$ ]]; then
  echo 'Invalid outer tooling-source capture digest.' >&2
  exit 65
fi
tooling_source_capture_complete=1
tooling_source_verifier="$outer_evidence_root/tooling-source/source/scripts/e2e/capture-office-tooling-source.mjs"
if [[ "$test_mode" == 0 || -z ${NFV_E2E_SEALER:-} ]]; then
  sealer="$outer_evidence_root/tooling-source/source/scripts/e2e/seal-evidence-tree.mjs"
fi
printf '%s\n' "TOOLING_SOURCE_CAPTURE_SHA256=$tooling_source_pre_sha256" \
  >> "$outer_evidence_root/coordinator-inputs.env"
log_event tooling-source-captured-before-device-session
log_event isolated-adb-start-server
adb_global start-server > "$outer_evidence_root/adb-start-server.log" 2>&1
if [[ "$normal_owner_bridge" == 1 ]]; then
  log_event normal-adb-owner-start-server
  adb_owner_global start-server > "$outer_evidence_root/normal-adb-start-server.log" 2>&1
fi
assert_forward_port_unowned before-device

log_event selected-usb-identity-check
if ! verify_selected_identity; then
  echo "the explicit Android USB serial failed physical identity or ABI verification" >&2
  exit 69
fi
identity_verified=1

initial_tcp_port=$(adb_selected shell getprop service.adb.tcp.port | tr -d '\r\n')
printf '%s\n' \
  'SCHEMA_VERSION=1' \
  "INITIAL_ADB_TCP_PORT=$initial_tcp_port" \
  > "$outer_evidence_root/usb-baseline.env"
if [[ "$initial_tcp_port" != 0 ]]; then
  log_event baseline-adb-usb
  device_mutation_started=1
  adb_selected usb > "$outer_evidence_root/adb-usb-baseline.log" 2>&1
  if ! wait_for_exact_usb_serial || ! verify_selected_identity; then
    # Some Android builds acknowledge `adb usb` but leave the host transport
    # offline. Ask the current ADB owner to reconnect USB once, then repeat the
    # same pinned-serial guard before failing the session.
    log_event baseline-adb-reconnect-usb
    if ! adb_reconnect_global reconnect device \
        > "$outer_evidence_root/adb-usb-baseline-reconnect.log" 2>&1; then
      echo "the exact Android USB serial did not return after baseline normalization" >&2
      exit 69
    fi
    if ! wait_for_exact_usb_serial || ! verify_selected_identity; then
      echo "the exact Android USB serial did not return after baseline USB reconnect" >&2
      exit 69
    fi
  fi
fi
baseline_tcp_port=$(adb_selected shell getprop service.adb.tcp.port | tr -d '\r\n')
if [[ "$baseline_tcp_port" != 0 ]]; then
  echo "the exact Android USB serial did not reach the required clean tcp port 0 baseline" >&2
  exit 69
fi
printf '%s\n' \
  "BASELINE_ADB_TCP_PORT=$baseline_tcp_port" \
  'BASELINE_USB_ONLY=PASS' \
  >> "$outer_evidence_root/usb-baseline.env"
log_event baseline-usb-port-zero

power_dump=$(adb_selected shell dumpsys power)
window_policy_dump=$(adb_selected shell dumpsys window policy)
trust_dump=$(adb_selected shell dumpsys trust)
lock_state_dump="${window_policy_dump}"$'\n'"${trust_dump}"
awake_state_pattern='(^|[[:space:]])mWakefulness=Awake([[:space:]]|$)|(^|[[:space:]])Wakefulness:[[:space:]]*Awake([[:space:]]|$)'
# Android trust dumps can list multiple fields on a comma-separated line.
locked_state_pattern='(^|[[:space:],])(mShowingLockscreen|mDreamingLockscreen|isStatusBarKeyguard|deviceLocked|mKeyguardShowing)=(true|1)([[:space:],]|$)'
unlocked_state_pattern='(^|[[:space:],])(mShowingLockscreen|isStatusBarKeyguard|deviceLocked|mKeyguardShowing)=(false|0)([[:space:],]|$)'
printf '%s\n' "$power_dump" | \
  grep -E 'mWakefulness=|Wakefulness:' \
  > "$outer_evidence_root/preflight/power-state.txt" || true
printf '%s\n%s\n' "$window_policy_dump" "$trust_dump" | \
  grep -E 'mShowingLockscreen=|mDreamingLockscreen=|isStatusBarKeyguard=|deviceLocked=|mKeyguardShowing=' \
  > "$outer_evidence_root/preflight/unlock-state.txt" || true
if [[ ! "$power_dump" =~ $awake_state_pattern ]]; then
  echo "the explicit Android device is not awake" >&2
  exit 75
fi
if [[ "$lock_state_dump" =~ $locked_state_pattern ]]; then
  echo "the explicit Android device is locked" >&2
  exit 75
fi
if [[ ! "$lock_state_dump" =~ $unlocked_state_pattern ]]; then
  echo "the explicit Android device has no affirmative unlocked-state proof" >&2
  exit 75
fi

active_android_user=$(adb_selected shell cmd activity get-current-user | tr -d '\r\n')
if [[ "$active_android_user" != 0 ]]; then
  echo "the exact Android device must have user 0 active for this isolated E2E lane" >&2
  exit 69
fi

for driver_package in dev.mobile.maestro dev.mobile.maestro.test; do
  package_listing=$(adb_selected shell pm list packages --user 0 "$driver_package")
  if ! printf '%s\n' "$package_listing" | \
      grep -Fxq "package:${driver_package}"; then
    echo "the exact Maestro driver package is missing for Android user 0: $driver_package" >&2
    exit 69
  fi
done

device_manufacturer=$(adb_selected shell getprop ro.product.manufacturer | tr -d '\r\n')
device_model=$(adb_selected shell getprop ro.product.model | tr -d '\r\n')
android_api=$(adb_selected shell getprop ro.build.version.sdk | tr -d '\r\n')
build_fingerprint=$(adb_selected shell getprop ro.build.fingerprint | tr -d '\r\n')
printf '%s\n' \
  'SCHEMA_VERSION=1' \
  'PREFLIGHT_RESULT=PASS' \
  "HARDWARE_SERIAL=$verified_hardware_serial" \
  "BOOT_SERIAL=$verified_boot_serial" \
  "QEMU_MARKER=$verified_qemu_marker" \
  "DEVICE_ABIS=$verified_device_abis" \
  "DEVICE_MANUFACTURER=$device_manufacturer" \
  "DEVICE_MODEL=$device_model" \
  "ANDROID_API=$android_api" \
  "BUILD_FINGERPRINT=$build_fingerprint" \
  'DEVICE_AWAKE=true' \
  'DEVICE_UNLOCKED=true' \
  "ACTIVE_ANDROID_USER=$active_android_user" \
  'MAESTRO_DRIVER_USER_0=true' \
  'MAESTRO_DRIVER_TEST_USER_0=true' \
  > "$outer_evidence_root/device-preflight.env"

log_event normalize-system-ui
if ! adb_selected shell cmd statusbar collapse \
    > "$outer_evidence_root/system-ui-normalization.log" 2>&1; then
  echo "the exact Android device notification shade could not be collapsed" >&2
  exit 75
fi
if ! adb_selected shell sleep 2 \
    >> "$outer_evidence_root/system-ui-normalization.log" 2>&1; then
  echo "the exact Android device did not settle after collapsing the notification shade" >&2
  exit 75
fi
if ! adb_selected shell input keyevent KEYCODE_HOME \
    >> "$outer_evidence_root/system-ui-normalization.log" 2>&1; then
  echo "the exact Android device could not return to a neutral Home state" >&2
  exit 75
fi

assert_forward_port_unowned before-tcpip
log_event temporary-tcpip-5555
device_mutation_started=1
session_started=1
if [[ "$normal_owner_bridge" == 1 ]]; then
  adb_owner_selected tcpip "$required_device_tcp_port" \
    > "$outer_evidence_root/adb-tcpip.log" 2>&1
  # `adb tcpip` can briefly drop and re-enumerate the USB transport.  The
  # normal owner must observe the pinned physical serial again before the
  # forward command; otherwise a valid device can race into "not found".
  if ! wait_for_exact_usb_serial; then
    echo "the normal ADB owner did not retain the exact USB serial after TCP mode" >&2
    exit 69
  fi
  if ! adb_owner_selected forward --no-rebind \
      "tcp:${required_forward_port}" "tcp:${required_device_tcp_port}" \
      > "$outer_evidence_root/normal-owner-forward-create.log" 2>&1; then
    echo "the normal ADB owner could not create the isolated bridge forward" >&2
    exit 69
  fi
  if ! ensure_owner_forward; then
    echo "the normal ADB owner did not expose the exact isolated bridge forward" >&2
    exit 69
  fi
  log_event normal-owner-forward-created
  sleep 1
  if ! connect_isolated_bridge; then
    echo "the isolated ADB server could not connect to the normal-owner bridge" >&2
    exit 69
  fi
  log_event isolated-bridge-connected
  active_tcp_port=$(adb_selected shell getprop service.adb.tcp.port | tr -d '\r\n')
else
  adb_selected tcpip "$required_device_tcp_port" \
    > "$outer_evidence_root/adb-tcpip.log" 2>&1
  if ! wait_for_exact_usb_serial || ! verify_selected_identity; then
    echo "the exact Android USB serial did not remain available in temporary TCP mode" >&2
    exit 69
  fi
  active_tcp_port=$(adb_selected shell getprop service.adb.tcp.port | tr -d '\r\n')
fi
if [[ "$active_tcp_port" != "$required_device_tcp_port" ]]; then
  echo "the exact Android device did not enter the required temporary TCP mode" >&2
  exit 69
fi
printf '%s\n' \
  'SCHEMA_VERSION=1' \
  "TRANSPORT_MODE=$([[ "$normal_owner_bridge" == 1 ]] && printf NORMAL_OWNER_ISOLATED_BRIDGE || printf ISOLATED_DEVICE_FORWARD)" \
  "TEMPORARY_ADB_TCP_PORT=$active_tcp_port" \
  "MAESTRO_ENDPOINT=$required_maestro_endpoint" \
  'TEMPORARY_TCP_MODE=PASS' \
  > "$outer_evidence_root/temporary-transport.env"

if verify_exact_release_inputs; then
  input_pre_run_status=PASS
else
  input_pre_run_status=FAILED
  echo "the exact release inputs changed before the physical-device runner" >&2
  exit 65
fi
printf '%s\n' \
  'SCHEMA_VERSION=1' \
  "INPUT_PRE_RUN_STATUS=$input_pre_run_status" \
  "APP_APK_SHA256=$observed_app_apk_sha256" \
  "UNICODE_HELPER_APK_SHA256=$observed_helper_apk_sha256" \
  "CANDIDATE_TARBALL_SHA256=$observed_candidate_sha256" \
  > "$outer_evidence_root/input-pre-run.env"

log_event inner-runner-start
runner_started=1
set +e
set -m
trap 'queue_runner_launch_signal HUP 129' HUP
trap 'queue_runner_launch_signal INT 130' INT
trap 'queue_runner_launch_signal TERM 143' TERM
ADB_BIN="$adb_bin" \
ADB_USB="$isolated_adb_usb" \
ADB_EMU="$isolated_adb_emu" \
ADB_SERVER_SOCKET="$required_adb_socket" \
MAESTRO_BIN="$maestro_bin" \
NFV_ADB_SERVER_PORT="$required_adb_port" \
NFV_E2E_CANDIDATE_TARBALL="$candidate_tarball" \
NFV_E2E_EXPECTED_ABI="$expected_abi" \
NFV_E2E_EXPECTED_PHYSICAL_SERIAL="$physical_serial" \
NFV_E2E_NORMAL_ADB_BRIDGE="$normal_owner_bridge" \
NFV_E2E_BRIDGE_DEVICE_ID="$required_maestro_endpoint" \
NFV_E2E_PREINSTALLED_EXACT=0 \
NFV_E2E_REQUIRE_FRESH_INSTALL="$require_fresh_install" \
NFV_E2E_TOOLING_EDIT_FREEZE=1 \
NFV_E2E_RUN_ID="$run_id" \
NFV_E2E_UNICODE_INPUT_APK="$unicode_helper_apk" \
NFV_MAESTRO_ANDROID_ENDPOINT="$required_maestro_endpoint" \
NFV_MAESTRO_ALLOW_ISOLATED_ADB_RESTART=1 \
NFV_MAESTRO_PRESTARTED_DRIVER="$([[ "$normal_owner_bridge" == 1 ]] && printf 0 || printf 1)" \
NFV_MAESTRO_ATTEMPT_DIAGNOSTICS=1 \
  "$inner_runner" "$physical_serial" "$app_apk" physical "$maestro_scope" \
  > "$outer_evidence_root/inner-runner.log" 2>&1 &
if [[ "$test_launch_delay_seconds" != 0 ]]; then
  sleep "$test_launch_delay_seconds"
fi
runner_pid=$!
runner_active=1
trap 'handle_signal HUP 129' HUP
trap 'handle_signal INT 130' INT
trap 'handle_signal TERM 143' TERM
if [[ -n "$queued_signal_name" ]]; then
  handle_signal "$queued_signal_name" "$queued_signal_status"
fi
wait "$runner_pid"
runner_status=$?
runner_active=0
set +m
set -e
log_event "inner-runner-finished:${runner_status}"
if (( runner_status != 0 )); then
  exit "$runner_status"
fi

exit 0
