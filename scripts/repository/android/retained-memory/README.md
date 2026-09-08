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

The top-level `tests/retained_memory_*.test.mjs` tests use synthetic/local inputs
and are included in the repository's isolated unit-test runner.
