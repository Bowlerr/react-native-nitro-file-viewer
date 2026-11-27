# Android retained-memory verification tooling

Repository-only tooling for an instrumented offline test host. These files and
their tests are excluded from the npm package; changing them does not require
rebuilding the native document engines.

## Registration and execution

`run-cli.mjs` requires an explicit private run configuration, frozen artifact
manifest, complete source inventory, registered existing ADB server, and selected
approved Pixel 7a running API 36. There is no default device or automatic server
setup. This is a release-specific test harness, not a general device runner.
Host inspection currently targets macOS/POSIX (`lsof`, `ps`, Unix ownership and
permissions); Windows execution is not supported by this runner.

```sh
node scripts/repository/android/retained-memory/run-cli.mjs --config /absolute/path/to/private-config.json --validate-only
node scripts/repository/android/retained-memory/run-cli.mjs --config /absolute/path/to/private-config.json
```

Validation-only checks local registration and artifact identities. It does not
prove installation, device readiness, or performance. Configuration must be a
canonical, current-user-owned regular file with no group/other permissions
(use mode `0600`); keep it and all run
evidence in ignored storage. Never commit real device identifiers or connection
details. `artifact-registration.mjs` supplies the registration primitive; it is
not a machine-specific configuration generator.
That older helper is pinned to Package E. Do not use it for the Package F
held-phase diagnostic; use the one-shot owner-pair registration below.

Relocating or editing a runner changes its source identity. Create a fresh
source inventory and configuration for these tracked copies. Do not point an
existing sealed registration at them, overwrite historical evidence, or replace
sources used by an active run.

## Measurement scope

The runner preregisters 18 ordered attempts: three runs of each of six fixture
families. Each attempt has five warm-up and 50 measured open/close cycles, with
host/observer barriers and retained-memory sampling after closure. Failures stop
the group and remain in its evidence; automatic retries do not turn a failed
group into a passing one.

Live preflight checks identity, battery, thermal state, unlocked display, airplane
mode, and Wi-Fi state. It does not change those settings. The runner can launch
and stop only its fixed test host; it does not install it or clear its app data.

A passing group is not release acceptance. It does not establish visual fidelity,
all-format coverage, continuous peak memory, frame timing, global session cleanup,
or continuous network isolation. Settings checks are point-in-time observations.
Evidence checksums and read-only permissions detect changes; they do not provide
hardware-backed immutability. Existing-server checks also cannot eliminate the
ADB SDK's server-autostart race between a guard and a command.

## Prospective paired owner-memory diagnostic

`owner-pair-phase-capture.mjs` is host-only preparation for a **new** six-cycle
paired registration. Its caller must supply the selected, approved and
per-command-bounded ADB client; exact APK/fixture/source binding; and a
`readBoundary` function that proves the test host is holding the same
run/arm/cycle/phase ACK barrier before and after each capture. For each arm,
capture one baseline followed by ready and post-ten-second-close phases for
cycles 1–6, then replay all 13 records through
`validateOwnerPairPhaseSeries`. The adapter brackets `dumpsys meminfo` with
PID/UID/start-tick checks and stable native owner counters, saves only one
phase record, and never sends an ACK, starts ADB, launches an app, or retries a
failed registration. The caller owns terminal sealing and separate root/heap
attribution capture after the measured series; profiling must not contaminate
the memory samples. The adapter and its synthetic tests do **not** explain the
sealed E1 historical counters, prove a memory leak, or pass a release budget.
It rejects impossible begin/end/outcome counter relations before sampling and
rejects any counter regression across the thirteen phase-bound records. Every
record also carries the preregistered SHA-256 identities of the host APK, npm
package, fixed fixture, and collector source manifest. Missing or changed
bindings reject capture or replay; hash-shaped strings alone do not attest to
file bytes, so the caller must independently verify those files against the
fresh registration before device use.

`owner-pair-phase-runner.mjs` is a one-shot host-side sequence for one arm and
one process generation. It waits for each of the 13 held phases, captures and
persists that phase, checks cross-phase clocks and counters, then calls the
injected ACK hook exactly once. The complete replay must pass before the final
ACK. An error or twenty-minute deadline spends that registration and never
resumes it. It has no install, launch, or root-capture implementation.

`diagnostic-host/App.tsx.template` (copied as `App.tsx` into the isolated
consumer) and `owner-phase-protocol.mjs` now provide the
prospective held producer: baseline without a viewer, ready with the viewer
still mounted, and closed at least ten seconds after its committed unmount.
The host requests each counter refresh and issues each ACK through explicit
buttons. The viewer is memoized so refreshing the control UI does not itself
rerender the diagnostic viewer. The app retains a separate terminal marker
after the final ACK for later root/heap capture. Its fixed private text source,
run ID and two render arms are checked against the native fixture host.
These are excluded test sources, not changes to the frozen npm package or
evidence that an APK has been built or run.

`owner-pair-phase-ui.mjs` parses a bounded UI hierarchy and rejects ambiguous,
disabled or conflicting controls. `owner-pair-phase-live-hooks.mjs` uses only
the selected bounded client's hierarchy and tap commands: it waits for the
held phase, requests a newer native counter read before and after each memory
sample, checks the recorded boundary before ACK, and requires a distinct
terminal marker after the thirteenth ACK. Synthetic end-to-end tests cover the
13 phases, 26 refreshes and 13 ACKs, but do not prove device UI accessibility,
APK/source provenance, memory budgets, or causal root attribution. A fresh
exact-source APK, independent byte binding, installed identity and device
preflight are required before live use. Terminal root attribution and final
evidence sealing remain separate responsibilities.

For a held-phase registration, pass `ownerPhaseHostRootRelative` and the exact
32 paths from `ownerPhaseHostSourcePaths(...)` to the artifact preflight. This
binds the copied app, native host files, every deliberately instrumented
Nitro counter override, and the three installed-package worker-marker Kotlin
files in addition to the frozen npm archive. The overrides make this an
**instrumented diagnostic consumer**, not a byte-identical npm installation
or an exact-RC release matrix. A build log and installed-APK check must still
connect those source bytes to the APK used on the device.

Production package sources have no logging sinks or tracing IPC fields. For a
fresh diagnostic consumer of the successor source, use
`diagnostic-host/apply-worker-exit-markers.sh` with `--check` and then `--apply`
and the absolute installed package directory under
that host's `.artifacts/.../node_modules/react-native-nitro-file-viewer`. The
excluded patch adds only numeric lifecycle/request markers, applies with zero
fuzz, and rejects an already instrumented or drifting source. The helper refuses
the main package tree and consumers outside this repository's `.artifacts`.
Retain the emitted patch/source hashes in the diagnostic build log and bind the
three instrumented Kotlin files in the 32-file registration closure.
The patch is checked against the current successor source. Frozen Package F has
different timeout code and is rejected by its preflight; retained Package F
diagnostic overrides and their prior evidence remain separate historical input.

After a diagnostic APK exists, `registerOwnerPairArtifacts(...)` in
`owner-pair-artifact-registration.mjs` hashes the exact APK, frozen package,
fixture and required source closure, verifies explicit expected package and
fixture hashes, and writes a one-shot local source manifest and registration.
It never builds, installs, launches or contacts a device. Existing output is
never overwritten. The generated registration passes the same local byte
preflight used by the runner, but a reviewed build log and installed-APK
identity check are still needed to establish what actually ran.

Before its first held phase, the runner now calls
`owner-pair-artifact-preflight.mjs`. Its fresh registration must provide
canonical files and byte lengths for the diagnostic APK, npm package, fixed
fixture, and source manifest, plus an explicit diagnostic-host source list.
The verifier hashes those files against the four preregistered bindings,
requires the collector's static import closure and host source list exactly,
and rechecks the small sources after the APK read. A mismatch spends the run
before device sampling or ACK. This is local byte identity only: it cannot
prove that an APK was built from the listed sources, that those sources are a
complete app build closure, or that the APK is installed on the selected
device. Those remain separate build-provenance and live-preflight checks.
The sealed E1 app auto-advances between phases and cannot satisfy this held
ACK contract; build a new combined diagnostic host instead of editing E1.

The top-level `tests/retained_memory_*.test.mjs` tests use synthetic/local inputs
and are included in the repository's isolated unit-test runner.
