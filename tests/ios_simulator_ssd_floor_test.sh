#!/usr/bin/env bash
set -euo pipefail

repository_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)
temporary_root=$(mktemp -d "${TMPDIR:-/private/tmp}/nfv-ios-ssd-floor.XXXXXX")
temporary_root=$(CDPATH= cd -- "$temporary_root" && pwd -P)
lifetime_guard_pid=
cleanup() {
  if [[ -n "$lifetime_guard_pid" ]]; then
    kill -TERM "$lifetime_guard_pid" 2>/dev/null || true
    wait "$lifetime_guard_pid" 2>/dev/null || true
    lifetime_guard_pid=
  fi
  case "$temporary_root" in
    */nfv-ios-ssd-floor.*) rm -rf -- "$temporary_root" ;;
  esac
}
trap cleanup EXIT
build_dir="$temporary_root/build"
mkdir -p "$build_dir"
guard="$repository_root/scripts/libreoffice/run-with-ssd-floor.sh"
for builder in build-ios-engine.sh build-ios-simulator-engine.sh; do
  if ! rg -Fq 'run-with-ssd-floor.sh' \
    "$repository_root/scripts/libreoffice/$builder"; then
    echo "iOS builder lost its live SSD floor guard: $builder" >&2
    exit 1
  fi
done

# Export a test-local df function so the real disk is never consumed to test
# the stop threshold. In trip mode the third probe crosses the reserve.
export NFV_SSD_TEST_COUNTER="$temporary_root/df-count"
export NFV_SSD_TEST_BUILD_DIR="$build_dir"
export NFV_SSD_TEST_MODE=high
export NFV_SSD_GUARD_INTERVAL_SECONDS=1
df() {
  local count=0 available=80000000
  if [[ -s "$NFV_SSD_TEST_COUNTER" ]]; then
    read -r count < "$NFV_SSD_TEST_COUNTER"
  fi
  count=$((count + 1))
  printf '%s\n' "$count" > "$NFV_SSD_TEST_COUNTER"
  if [[ "${NFV_SSD_LIFETIME_KIND:-}" == probe && "$count" == 2 ]]; then
    /bin/bash "$NFV_SSD_LIFETIME_WORKER"
  fi
  if [[ "$NFV_SSD_TEST_MODE" == lost-marker && "$count" -ge 3 ]]; then
    local test_guard_dir
    for test_guard_dir in "$NFV_SSD_TEST_BUILD_DIR"/.nfv-ssd-guard.*; do
      [[ -d "$test_guard_dir" ]] || continue
      rm -f -- "$test_guard_dir/ready"
      rmdir -- "$test_guard_dir"
    done
    printf 'synthetic df: volume and guard state are unavailable\n' >&2
    return 1
  fi
  # A short command can finish before the first live probe. The monitor
  # inherits the child PID, but the guard clears it before its final probe.
  if [[ "$NFV_SSD_TEST_MODE" == final-error && "$count" -gt 1 && -z "${child_pid:-}" ]] ||
     [[ "$NFV_SSD_TEST_MODE" == command-error && "$count" -ge 3 ]] ||
     [[ "$NFV_SSD_TEST_MODE" == preflight-error ]]; then
    printf 'synthetic df: volume is unavailable\n' >&2
    return 1
  fi
  if [[ "$NFV_SSD_TEST_MODE" == invalid && "$count" -ge 3 ]]; then
    printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\n'
    return
  fi
  if [[ "$NFV_SSD_TEST_MODE" == low ]] ||
     [[ "$NFV_SSD_TEST_MODE" == trip && "$count" -ge 3 ]]; then
    available=24000000
  fi
  printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\n'
  printf '/dev/fake 100000000 1 %s 1%% /fake\n' "$available"
}
export -f df

if bash "$guard" "$build_dir" 20 1 -- /usr/bin/true >/dev/null 2>&1; then
  echo "SSD guard accepted an unsafe reserve" >&2
  exit 1
fi
NFV_SSD_GUARD_INTERVAL_SECONDS=9 bash "$guard" "$build_dir" 20 8 -- \
  /usr/bin/true >/dev/null 2>&1 && {
  echo "SSD guard accepted an unsafe probe interval" >&2
  exit 1
}

bash "$guard" "$build_dir" 20 8 -- /bin/sleep 0.2 \
  > "$temporary_root/success.log" 2>&1
if [[ -s "$temporary_root/success.log" ]]; then
  sed -n '1,30p' "$temporary_root/success.log" >&2
  echo "successful SSD guard emitted an unexpected diagnostic" >&2
  exit 1
fi
if compgen -G "$build_dir/.nfv-ssd-guard.*" >/dev/null; then
  echo "successful SSD guard left temporary state" >&2
  exit 1
fi

if bash "$guard" "$build_dir" 20 8 -- /usr/bin/false >/dev/null 2>&1; then
  echo "SSD guard hid command failure" >&2
  exit 1
else
  status=$?
fi
if (( status != 1 )); then
  echo "SSD guard changed command failure to $status" >&2
  exit 1
fi

export NFV_SSD_TEST_MODE=low
if bash "$guard" "$build_dir" 20 8 -- /usr/bin/touch \
  "$temporary_root/started-while-low" >/dev/null 2>&1; then
  echo "SSD guard started below its reserve threshold" >&2
  exit 1
else
  status=$?
fi
if (( status != 75 )) || [[ -e "$temporary_root/started-while-low" ]]; then
  echo "SSD guard preflight did not fail closed" >&2
  exit 1
fi

export NFV_SSD_TEST_MODE=trip
export NFV_SSD_TEST_STARTED="$temporary_root/started"
export NFV_SSD_TEST_TERMINATED="$temporary_root/terminated"
export NFV_SSD_TEST_DESCENDANT_TERMINATED="$temporary_root/descendant-terminated"
export NFV_SSD_TEST_COMPLETED="$temporary_root/completed"
guarded_descendant() {
  trap 'printf descendant-terminated > "$NFV_SSD_TEST_DESCENDANT_TERMINATED"; exit 143' TERM
  while :; do sleep 1; done
}
guarded_parent() {
  trap 'printf terminated > "$NFV_SSD_TEST_TERMINATED"; exit 143' TERM
  printf started > "$NFV_SSD_TEST_STARTED"
  guarded_descendant &
  wait "$!"
  printf completed > "$NFV_SSD_TEST_COMPLETED"
}
export -f guarded_descendant guarded_parent
printf '%s\n' 0 > "$NFV_SSD_TEST_COUNTER"
if bash "$guard" "$build_dir" 20 8 -- /bin/bash -c 'guarded_parent' \
  > "$temporary_root/trip.log" 2>&1; then
  echo "SSD guard let a command run past its reserve threshold" >&2
  exit 1
else
  status=$?
fi
for (( attempt = 0; attempt < 30; attempt++ )); do
  [[ -s "$NFV_SSD_TEST_DESCENDANT_TERMINATED" ]] && break
  sleep 0.1
done
if (( status != 75 )) || [[ ! -s "$NFV_SSD_TEST_STARTED" ]] ||
   [[ ! -s "$NFV_SSD_TEST_TERMINATED" ]] ||
   [[ ! -s "$NFV_SSD_TEST_DESCENDANT_TERMINATED" ]] ||
   [[ -e "$NFV_SSD_TEST_COMPLETED" ]] ||
   ! rg -Fq 'SSD guard stopped command' "$temporary_root/trip.log"; then
  sed -n '1,30p' "$temporary_root/trip.log" >&2
  echo "SSD guard did not stop only its synthetic child at the threshold" >&2
  exit 1
fi
if compgen -G "$build_dir/.nfv-ssd-guard.*" >/dev/null; then
  echo "threshold stop left temporary guard state" >&2
  exit 1
fi

export NFV_SSD_TEST_MODE=invalid
export NFV_SSD_TEST_STARTED="$temporary_root/invalid-started"
export NFV_SSD_TEST_TERMINATED="$temporary_root/invalid-terminated"
export NFV_SSD_TEST_DESCENDANT_TERMINATED="$temporary_root/invalid-descendant-terminated"
export NFV_SSD_TEST_COMPLETED="$temporary_root/invalid-completed"
printf '%s\n' 0 > "$NFV_SSD_TEST_COUNTER"
if bash "$guard" "$build_dir" 20 8 -- /bin/bash -c 'guarded_parent' \
  > "$temporary_root/invalid.log" 2>&1; then
  echo "SSD guard continued after its free-space probe failed" >&2
  exit 1
else
  status=$?
fi
if (( status != 75 )) || [[ ! -s "$NFV_SSD_TEST_STARTED" ]] ||
   [[ -e "$NFV_SSD_TEST_COMPLETED" ]] ||
   ! rg -Fq 'free-space probe failed' "$temporary_root/invalid.log"; then
  sed -n '1,30p' "$temporary_root/invalid.log" >&2
  echo "SSD guard did not fail closed on an invalid live probe" >&2
  exit 1
fi

# A failing df command must stop the isolated group, even with errexit and
# pipefail enabled. Bound the child lifetime so a fail-open regression cannot
# leave this test hanging or retain an orphan process.
guarded_bounded_descendant() {
  trap 'printf descendant-terminated > "$NFV_SSD_TEST_DESCENDANT_TERMINATED"; exit 143' TERM
  sleep 4
}
guarded_bounded_parent() {
  trap 'printf terminated > "$NFV_SSD_TEST_TERMINATED"; exit 143' TERM
  printf started > "$NFV_SSD_TEST_STARTED"
  guarded_bounded_descendant &
  wait "$!"
  printf completed > "$NFV_SSD_TEST_COMPLETED"
}
export -f guarded_bounded_descendant guarded_bounded_parent
for probe_mode in command-error lost-marker; do
export NFV_SSD_TEST_MODE="$probe_mode"
export NFV_SSD_TEST_STARTED="$temporary_root/$probe_mode-started"
export NFV_SSD_TEST_TERMINATED="$temporary_root/$probe_mode-terminated"
export NFV_SSD_TEST_DESCENDANT_TERMINATED="$temporary_root/$probe_mode-descendant-terminated"
export NFV_SSD_TEST_COMPLETED="$temporary_root/$probe_mode-completed"
printf '%s\n' 0 > "$NFV_SSD_TEST_COUNTER"
if bash "$guard" "$build_dir" 20 8 -- /bin/bash -c 'guarded_bounded_parent' \
  > "$temporary_root/$probe_mode.log" 2>&1; then
  echo "SSD guard continued after df returned an error" >&2
  exit 1
else
  status=$?
fi
for (( attempt = 0; attempt < 30; attempt++ )); do
  [[ -s "$NFV_SSD_TEST_DESCENDANT_TERMINATED" ]] && break
  sleep 0.1
done
if (( status != 75 )) || [[ ! -s "$NFV_SSD_TEST_STARTED" ]] ||
   [[ ! -s "$NFV_SSD_TEST_TERMINATED" ]] ||
   [[ ! -s "$NFV_SSD_TEST_DESCENDANT_TERMINATED" ]] ||
   [[ -e "$NFV_SSD_TEST_COMPLETED" ]] ||
   ! rg -Fq 'free-space probe failed' "$temporary_root/$probe_mode.log"; then
  sed -n '1,30p' "$temporary_root/$probe_mode.log" >&2
  echo "SSD guard failed to stop its process group after df command failure" >&2
  exit 1
fi
done

export NFV_SSD_TEST_MODE=final-error
printf '%s\n' 0 > "$NFV_SSD_TEST_COUNTER"
if bash "$guard" "$build_dir" 20 8 -- /usr/bin/true \
  > "$temporary_root/final-probe-error.log" 2>&1; then
  echo "SSD guard reported success without a final free-space result" >&2
  exit 1
else
  status=$?
fi
if (( status != 75 )) ||
   ! rg -Fxq 'SSD guard ended with unknown free space or at the legacy final stop threshold' \
     "$temporary_root/final-probe-error.log"; then
  sed -n '1,30p' "$temporary_root/final-probe-error.log" >&2
  echo "SSD guard did not fail closed on final df command failure" >&2
  exit 1
fi

export NFV_SSD_TEST_MODE=preflight-error
if bash "$guard" "$build_dir" 20 8 -- /usr/bin/touch \
  "$temporary_root/started-without-volume" \
  > "$temporary_root/preflight-error.log" 2>&1; then
  echo "SSD guard started while df returned an error" >&2
  exit 1
else
  status=$?
fi
if (( status != 75 )) || [[ -e "$temporary_root/started-without-volume" ]]; then
  echo "SSD guard did not fail closed on preflight df command failure" >&2
  exit 1
fi

# Exercise a foreground monitor operation, not an elapsed-time grace period.
# The payload waits until the operation starts, then completes/fails/is stopped.
# Its completion marker and exited PID must already exist/be gone when the guard
# returns. Both a sleep child and the df/awk command-substitution chain are used.
# The one-second fixture workload matches the existing monitor interval; no
# production delay, timeout extension or supervisor exception is introduced.
export NFV_SSD_LIFETIME_WORKER="$temporary_root/monitor-worker.sh"
printf '%s\n' \
  '#!/bin/bash' \
  'set -euo pipefail' \
  'printf "%s\n" "$$" > "$NFV_SSD_LIFETIME_START"' \
  'for (( attempt = 0; attempt < 200; attempt++ )); do' \
  '  [[ -s "$NFV_SSD_LIFETIME_PAYLOAD" ]] && break' \
  '  /bin/sleep 0.01' \
  'done' \
  '[[ -s "$NFV_SSD_LIFETIME_PAYLOAD" ]] || exit 81' \
  '/bin/sleep 1' \
  'printf completed > "$NFV_SSD_LIFETIME_DONE"' \
  > "$NFV_SSD_LIFETIME_WORKER"
sleep() {
  if [[ "${NFV_SSD_LIFETIME_KIND:-}" == sleep && "${1:-}" == 1 ]]; then
    /bin/bash "$NFV_SSD_LIFETIME_WORKER"
  else
    /bin/sleep "$@"
  fi
}
monitor_lifetime_payload() {
  trap 'exit 143' TERM
  for (( attempt = 0; attempt < 200; attempt++ )); do
    [[ -s "$NFV_SSD_LIFETIME_START" ]] && break
    /bin/sleep 0.01
  done
  [[ -s "$NFV_SSD_LIFETIME_START" ]] || return 82
  printf reached > "$NFV_SSD_LIFETIME_PAYLOAD"
  case "$NFV_SSD_LIFETIME_COMPLETION" in
    success) return 0 ;;
    failure) return 23 ;;
    interruption) while :; do /bin/sleep 0.1; done ;;
    *) return 83 ;;
  esac
}
export -f sleep monitor_lifetime_payload
export NFV_SSD_TEST_MODE=high
for NFV_SSD_LIFETIME_KIND in sleep probe; do
  export NFV_SSD_LIFETIME_KIND
  for NFV_SSD_LIFETIME_COMPLETION in success failure interruption; do
    export NFV_SSD_LIFETIME_COMPLETION
    lifetime_case="$NFV_SSD_LIFETIME_KIND-$NFV_SSD_LIFETIME_COMPLETION"
    export NFV_SSD_LIFETIME_START="$temporary_root/$lifetime_case-start"
    export NFV_SSD_LIFETIME_PAYLOAD="$temporary_root/$lifetime_case-payload"
    export NFV_SSD_LIFETIME_DONE="$temporary_root/$lifetime_case-done"
    printf '%s\n' 0 > "$NFV_SSD_TEST_COUNTER"
    bash "$guard" "$build_dir" 20 8 -- /bin/bash -c monitor_lifetime_payload \
      > "$temporary_root/$lifetime_case.log" 2>&1 &
    lifetime_guard_pid=$!
    if [[ "$NFV_SSD_LIFETIME_COMPLETION" == interruption ]]; then
      for (( attempt = 0; attempt < 200; attempt++ )); do
        [[ -s "$NFV_SSD_LIFETIME_PAYLOAD" ]] && break
        /bin/sleep 0.01
      done
      [[ -s "$NFV_SSD_LIFETIME_PAYLOAD" ]] || { echo "monitor interruption fixture did not start" >&2; exit 1; }
      kill -TERM "$lifetime_guard_pid"
    fi
    if wait "$lifetime_guard_pid"; then status=0; else status=$?; fi
    lifetime_guard_pid=
    case "$NFV_SSD_LIFETIME_COMPLETION" in
      success) lifetime_expected=0 ;;
      failure) lifetime_expected=23 ;;
      interruption) lifetime_expected=143 ;;
    esac
    if (( status != lifetime_expected )) || [[ ! -s "$NFV_SSD_LIFETIME_START" || ! -s "$NFV_SSD_LIFETIME_DONE" ]]; then
      sed -n '1,30p' "$temporary_root/$lifetime_case.log" >&2
      echo "monitor $lifetime_case returned before its foreground work completed or changed primary status: $status" >&2
      exit 1
    fi
    read -r lifetime_worker_pid < "$NFV_SSD_LIFETIME_START"
    if [[ ! "$lifetime_worker_pid" =~ ^[1-9][0-9]*$ ]] || kill -0 "$lifetime_worker_pid" 2>/dev/null; then
      echo "monitor $lifetime_case left its foreground worker alive" >&2
      exit 1
    fi
    printf 'SSD monitor lifetime %s: status=%s, worker=%s complete and absent before guard return\n' \
      "$lifetime_case" "$status" "$lifetime_worker_pid"
  done
done
echo "iOS Simulator SSD floor guard passed synthetic success, failure, preflight, live-stop, and probe-failure cases"
