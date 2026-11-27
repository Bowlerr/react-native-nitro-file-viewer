#!/usr/bin/env bash
set -euo pipefail

build_dir=${1:-}
minimum_free_value=${2:-}
reserve_gib=${3:-}
storage_policy=${NITRO_FILE_VIEWER_STORAGE_POLICY:-legacy}
if [[ $# -lt 5 || "$build_dir" != /* || ! -d "$build_dir" ||
      -L "$build_dir" || ! "$minimum_free_value" =~ ^[1-9][0-9]*$ ||
      ! "$reserve_gib" =~ ^(0|[1-9][0-9]*)$ || ${4:-} != -- ]]; then
  echo "usage: $0 /absolute/build-dir minimum-free-value reserve-gib -- command [args...] (observed-1gb-v1 uses bytes; old policies use GiB)" >&2
  exit 64
fi
shift 4
if [[ "$(CDPATH= cd -- "$build_dir" && pwd -P)" != "$build_dir" ]]; then
  echo "SSD guard requires a canonical build directory" >&2
  exit 64
fi
# NFV_SSD_STORAGE_POLICY_BEGIN -- pure functions only; synthetic tests extract this block.
nfv_ssd_configure_policy() {
  case "$storage_policy" in
    legacy)
      minimum_free_gib=$minimum_free_value
      if (( minimum_free_gib < 20 || minimum_free_gib > 1024 ||
            reserve_gib < 8 || reserve_gib > 64 )); then
        echo "legacy SSD guard requires floor >=20 GiB and reserve 8-64 GiB" >&2
        return 64
      fi
      trip_kib=$(( (minimum_free_gib + reserve_gib) * 1024 * 1024 ))
      floor_kib=$(( minimum_free_gib * 1024 * 1024 ))
      final_stop_kib=$(( floor_kib - 1 ))
      stop_description="${minimum_free_gib}+${reserve_gib} GiB"
      ;;
    observed-10gib-v1)
      minimum_free_gib=$minimum_free_value
      if (( minimum_free_gib != 10 || reserve_gib != 0 )); then
        echo "observed-10gib-v1 requires explicit 10 GiB trigger and zero stacked reserve" >&2
        return 64
      fi
      trip_kib=$(( minimum_free_gib * 1024 * 1024 ))
      floor_kib=$trip_kib; final_stop_kib=$floor_kib
      stop_description="${minimum_free_gib}+${reserve_gib} GiB"
      ;;
    observed-1gb-v1)
      if [[ "$minimum_free_value" != 1000000000 || "$reserve_gib" != 0 ||
            "${NFV_SIMULATOR_STORAGE_OVERRIDE_SHA256:-}" != 1f1ce268d0d9b8f835cc1ff0b5eb81da4f9a56c8bec359d1ee397a5208106443 ||
            "${NFV_SIMULATOR_SHARED_LINEAGE:-}" != nfv-simulator-post-floor-continuation-20261021T1454Z ||
            "${NITRO_FILE_VIEWER_SIMULATOR_BUILD_MODE:-}" != continue-guarded-v1 ||
            "${NITRO_FILE_VIEWER_SIMULATOR_SOURCE_MODE:-}" != verify-only ||
            "${NITRO_FILE_VIEWER_SIMULATOR_RESOURCE_POLICY:-}" != observed-both-1gb-v1 ]]; then
        echo "observed-1gb-v1 requires the exact post99338 decimal1GB override context" >&2
        return 64
      fi
      # df reports whole KiB:976562KiB<=1000000000B;976563KiB>1000000000B.
      trip_kib=$(( minimum_free_value / 1024 ))
      floor_kib=$trip_kib; final_stop_kib=$trip_kib
      stop_description="1000000000 bytes (decimal1GB)"
      ;;
    *) echo "unknown SSD storage policy: $storage_policy" >&2; return 64 ;;
  esac
}
nfv_ssd_space_allows() {
  local available=${1:-} threshold=$trip_kib
  [[ "$available" =~ ^[0-9]+$ && ${#available} -le 16 ]] || return 75
  if [[ "${2:-trip}" == final ]]; then threshold=$final_stop_kib; fi
  (( 10#$available > threshold ))
}
# NFV_SSD_STORAGE_POLICY_END
if ! nfv_ssd_configure_policy; then exit 64; fi

interval_seconds=${NFV_SSD_GUARD_INTERVAL_SECONDS:-2}
registration_hook=${NFV_SSD_GUARD_REGISTRATION_HOOK:-}
if [[ -n "$registration_hook" && ( "$registration_hook" != /* ||
      ! -f "$registration_hook" || -L "$registration_hook" ||
      ! -x "$registration_hook" ) ]]; then
  echo "SSD guard registration hook must be an absolute executable regular file" >&2
  exit 64
fi
if [[ ! "$interval_seconds" =~ ^[12]$ ]]; then
  echo "SSD guard interval must be 1-2 seconds" >&2
  exit 64
fi
available_kib=$(df -Pk "$build_dir" | awk 'NR == 2 { print $4 }') || available_kib=
if ! nfv_ssd_space_allows "$available_kib"; then
  echo "SSD guard cannot start: free space is unknown or at/below the ${stop_description} stop threshold" >&2
  exit 75
fi

guard_dir=$(mktemp -d "$build_dir/.nfv-ssd-guard.XXXXXX")
guard_owner_pid=$$
guard_owner_subshell=$BASH_SUBSHELL
child_pid=
monitor_pid=
cleanup() {
  if [[ "$$" != "$guard_owner_pid" || "$BASH_SUBSHELL" != "$guard_owner_subshell" ]]; then
    return
  fi
  if [[ -n "$monitor_pid" ]]; then
    kill -TERM "$monitor_pid" 2>/dev/null || true
    wait "$monitor_pid" 2>/dev/null || true
    monitor_pid=
  fi
  if [[ -n "$child_pid" ]]; then
    kill -TERM -- "-$child_pid" 2>/dev/null ||
      kill -TERM "$child_pid" 2>/dev/null || true
    wait "$child_pid" 2>/dev/null || true
    child_pid=
  fi
  rm -f -- "$guard_dir/ready" "$guard_dir/stop-reason"
  rmdir -- "$guard_dir" 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# The child is its own session/process group, so a threshold stop affects only
# this guarded command and its descendants, never another build on the host.
(
  cd "$build_dir"
  exec perl -MPOSIX -e 'my $ready = shift @ARGV; POSIX::setsid() >= 0 or die "setsid failed: $!"; my $hook = $ENV{NFV_SSD_GUARD_REGISTRATION_HOOK} // ""; if (length($hook)) { my $status = system { $hook } $hook, $$, getppid(), POSIX::getpgrp(), $ready, @ARGV; $status == 0 or die "owned group registration failed: $status"; } open(my $out, ">", $ready) or die "ready marker failed: $!"; close($out) or die "ready marker close failed: $!"; exec { $ARGV[0] } @ARGV or die "exec failed: $!"' -- "$guard_dir/ready" "$@"
) &
child_pid=$!
ready=0
for (( attempt = 0; attempt < 50; attempt++ )); do
  if [[ -e "$guard_dir/ready" ]]; then
    ready=1
    break
  fi
  if ! kill -0 "$child_pid" 2>/dev/null; then
    break
  fi
  sleep 0.1
done
if (( ready == 0 )); then
  echo "SSD guard could not establish an isolated command process group" >&2
  exit 75
fi
(
  # A trapped signal is deferred while Bash waits for its foreground sleep or
  # probe pipeline. Reap that work before exiting, so waiting for this monitor
  # also closes its subprocess lifetime; do not orphan it or add a cooldown.
  monitor_exit_status=143
  trap 'exit "$monitor_exit_status"' INT TERM
  while kill -0 "$child_pid" 2>/dev/null; do
    available_kib=$(df -Pk "$build_dir" | awk 'NR == 2 { print $4 }') || available_kib=
    if [[ ! "$available_kib" =~ ^[0-9]+$ ]]; then
      # Set the primary failure before signaling the payload: its parent can
      # immediately request monitor shutdown when that payload exits.
      monitor_exit_status=75
      # The volume may have disappeared, so recording a reason must never
      # prevent terminating the isolated command group.
      printf '%s\n' 'free-space probe failed' > "$guard_dir/stop-reason" 2>/dev/null || true
      kill -TERM -- "-$child_pid" 2>/dev/null ||
        kill -TERM "$child_pid" 2>/dev/null || true
      exit 75
    fi
    if ! nfv_ssd_space_allows "$available_kib"; then
      monitor_exit_status=75
      printf 'free space reached %s KiB, at/below %s KiB stop threshold\n' \
        "$available_kib" "$trip_kib" > "$guard_dir/stop-reason" 2>/dev/null || true
      kill -TERM -- "-$child_pid" 2>/dev/null ||
        kill -TERM "$child_pid" 2>/dev/null || true
      exit 75
    fi
    sleep "$interval_seconds"
  done
) &
monitor_pid=$!

child_status=0
wait "$child_pid" || child_status=$?
child_pid=
kill -TERM "$monitor_pid" 2>/dev/null || true
monitor_status=0
wait "$monitor_pid" 2>/dev/null || monitor_status=$?
monitor_pid=
if (( monitor_status == 75 )) || [[ -s "$guard_dir/stop-reason" ]]; then
  stop_reason='free-space probe failed (guard state unavailable)'
  if [[ -s "$guard_dir/stop-reason" ]]; then
    stop_reason=$(<"$guard_dir/stop-reason")
  fi
  printf 'SSD guard stopped command: %s\n' "$stop_reason" >&2
  exit 75
fi
available_kib=$(df -Pk "$build_dir" | awk 'NR == 2 { print $4 }') || available_kib=
if ! nfv_ssd_space_allows "$available_kib" final; then
  echo "SSD guard ended with unknown free space or at the ${storage_policy} final stop threshold" >&2
  exit 75
fi
exit "$child_status"
