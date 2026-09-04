#!/usr/bin/env bash
set -euo pipefail

phase=${1:-}
log_file=${2:-}
result_env=${3:-}
xcode_status=${4:-}

if [[ "$phase" != build-for-testing && "$phase" != test-without-building ]]; then
  echo "usage: $0 <build-for-testing|test-without-building> <xcode-log> <result-env> <xcode-exit-status>" >&2
  exit 64
fi
if [[ -z "$log_file" || ! -f "$log_file" || -L "$log_file" ||
      -z "$result_env" || ! -f "$result_env" || -L "$result_env" ]]; then
  echo "iOS Xcode failure classification requires regular log and result files" >&2
  exit 66
fi
if [[ ! "$xcode_status" =~ ^[1-9][0-9]*$ || "$xcode_status" -gt 255 ]]; then
  echo "iOS Xcode failure classification requires an exit status from 1 through 255" >&2
  exit 64
fi

failure_kind=XCODE_BUILD_FOR_TESTING_FAILED
message="Xcode build-for-testing failed; inspect the retained Xcode log."
if [[ "$phase" == test-without-building ]]; then
  failure_kind=XCODE_TEST_WITHOUT_BUILDING_FAILED
  message="Xcode test-without-building failed; inspect the retained Xcode log."
fi

if grep -Fq 'profile has not been explicitly trusted by the user' "$log_file" ||
   grep -Fq 'Developer App Certificate is not trusted' "$log_file"; then
  failure_kind=IOS_DEVELOPMENT_PROFILE_NOT_TRUSTED
  message="The explicitly selected iPhone rejected the development-signed app because its profile is not trusted. On that device open Settings > General > VPN & Device Management > Developer App, trust the profile, keep the device connected and unlocked, then start a fresh evidence run."
elif grep -Fq 'invalid code signature, inadequate entitlements' "$log_file"; then
  failure_kind=IOS_CODE_SIGN_OR_ENTITLEMENT_REJECTED
  message="The explicitly selected iPhone rejected the app signature or entitlements. Inspect the retained Xcode log and signing configuration; do not treat this run as runtime evidence."
elif grep -Fq 'device is locked' "$log_file" ||
     grep -Fq 'DeviceLocked' "$log_file"; then
  failure_kind=IOS_DEVICE_LOCKED
  message="The explicitly selected iPhone was locked. Unlock it, keep it connected, then start a fresh evidence run."
fi

{
  printf 'FAILURE_PHASE=%s\n' "$phase"
  printf 'FAILURE_KIND=%s\n' "$failure_kind"
  printf 'XCODE_EXIT_STATUS=%s\n' "$xcode_status"
} >> "$result_env"
printf '%s\n' "$message" >&2
