# Maestro E2E matrix

These flows exercise the example host entirely through local URIs. They never
download or pick a document. The normal release artifacts do not package the
repository fixtures.

Set `NFV_MAESTRO_DRY_RUN=1` to print the planned cases without running a
driver or creating evidence directories. Plans omit flow input values, and
their counts are not device passes. The legacy live matrix uses command-line
arguments for its repository-owned password fixtures; do not use it to pass
private credentials.

Set an explicit project-owned device ID and a URI root containing copies of
`fixtures/office`, then run:

```sh
NFV_MAESTRO_DEVICE_ID=<udid-or-serial> \
NFV_MAESTRO_FIXTURE_URI_ROOT=file:///absolute/device-visible/fixture/path \
NFV_MAESTRO_SCOPE=all \
NFV_MAESTRO_ARTIFACT_ROOT=.artifacts/maestro-<fresh-run-id> \
yarn e2e:maestro
```

`all` requires the optional LibreOfficeKit runtime and covers every
first-release unencrypted format, both encrypted PDFs, all eighteen encrypted
Office/ODF fixtures, search, PDF navigation/zoom, source replacement,
spreadsheet navigation, presentation mode, theme changes, reload, and cleanup.

Use `ios-builtin` for PDF, RTF, TXT, Markdown, CSV, and TSV on an engine-free
iOS build. Use `android-builtin` for PDF, TXT, Markdown, CSV, and TSV on an
engine-free Android build. Each run writes JUnit reports under
the supplied `NFV_MAESTRO_ARTIFACT_ROOT` (default `.artifacts/maestro`) and always
targets the exact ID supplied through `NFV_MAESTRO_DEVICE_ID`. Use a fresh
artifact root for each real run; existing canonical evidence is not overwritten.
For physical Android release evidence, use the guarded USB coordinator below,
which owns its unique evidence directory and verifies the approved device.

Transport retries preserve independent attempt logs, reports, and screenshots
under `debug/<flow>/attempt-*`. Only validated successful reports/screenshots
are promoted to canonical paths. Assertions, device-identity/ownership failures,
and unexplained app-launch failures or timeouts are not silently retried as
transport faults. A terminal failure remains failed even if cleanup succeeds;
retained diagnostics are not evidence that a flow passed.

Android Office runs require `NFV_E2E_TOOLING_EDIT_FREEZE=1`: do not edit the
runner, its local JavaScript dependencies, selected YAML flows/subflows, or
fixture/native revision manifests until post-run source verification finishes.
The physical coordinator captures that closure before starting its device
session; the inner runner captures it before installation. Both retain source
bytes and pinned pre/post hashes. Unsupported dependency syntax fails closed.
Equal endpoint hashes do not prove that a transient edit/revert never occurred,
so the no-edit discipline is mandatory. This is not a toolchain attestation.

Guarded Android runs also require bounded, selected-device diagnostics before
transport refresh and immediately before/after each Maestro invocation.
`attempt-evidence.json`, `attempt-evidence-sha256.txt`, and `attempt-evidence.env`
bind every attempt separately from the canonical flow manifest. Incomplete
required snapshots on a successful attempt prevent acceptance. Process state,
filtered activity state, PID-scoped crash-buffer observations, and package exit
history are sanitized; raw device logs are not retained by this collector.
Snapshot completeness does **not** prove a crash-free attempt, continuous hang
coverage, or attribution of historical exit records. Direct Unicode
instrumentation is outside this Maestro-only diagnostic scope. These additions
do not retrospectively upgrade earlier sealed runs.

Use `ios-office-documents` or `android-office-documents` for the dedicated DOC
and DOCX suite. Each platform scope opens the unencrypted DOC and DOCX fixtures,
waits for a successfully rasterized native LibreOffice tile, and searches for
the fixture-owned `NFV-SECOND-PAGE` marker. It also repeats those assertions for
the ordinary- and Unicode-password DOC/DOCX fixtures after first proving that a
wrong password is rejected. These scopes require a Release app built with the
matching optional LibreOfficeKit runtime.

Each flow writes a JUnit report, repository-local flattened debug output, and a
post-render screenshot under `.artifacts/maestro`; the final integrity flow
also captures its verified state. These artifacts supplement, rather than
replace, the native tile/search/password/source-hash assertions.

The guarded Android runner places those artifacts inside a unique evidence
directory alongside device/API/ABI identity, APK and engine provenance,
fixture SHA-256 values, and an explicit result record. Set `NFV_E2E_RUN_ID` to
a unique filesystem-safe identifier when a CI system supplies the run ID.
Android shell input is ASCII-only, so Unicode-password cases run through a
separate signed E2E instrumentation APK. It exercises the full real flow with
accessibility actions: launch, local URI entry, wrong-password rejection,
Unicode password entry, native render, search, and screenshots of both the
rejected-password dialog and final rendered result. The guarded runner requires
the helper's exact functional and accessibility milestone sets before counting
the flow, preserves both images, and records the sets in JUnit. The helper has
no activity, service, receiver, or exported entry point in the application
under test, and it is never packaged in the published library or example
release APK. Maestro owns every ASCII-capable flow and the final matrix count;
the runner folds the native Unicode cases into that same count and JUnit/evidence
directory because both Maestro and Argent document Android shell input as
printable-ASCII-only.

Use `ios-office-all` or `android-office-all` for the 39-flow Office/ODF
release gate. It covers every unencrypted Writer, Calc, and Impress format,
all eighteen encrypted Office/ODF fixtures with wrong-password rejection,
engine-produced tile evidence, family-scoped marker search, true second-sheet
and cell/range navigation for XLS/XLSX/ODS, slide and presentation-mode
navigation for PPT/PPTX/PPS/PPSX/ODP, direct presentation-mode startup plus
host exit/re-entry for PPS/PPSX, and a final source-integrity assertion.
RTF uses the native renderer on iOS and the optional engine on Android.

Use `android-release-all` for the guarded 55-flow physical Android release
gate. It opens every one of the 40 manifest fixtures, including all built-in
formats and passwords plus explicit PDF metadata/outline/link, hidden-sheet,
and hidden-slide behavior. It also runs search, navigation, theme/reload,
source-replacement, and the final byte-integrity assertion. The guarded runner
passes the expected count into the matrix and fails if any flow is omitted.

For a prepared project-only Android emulator, validate the engine-bearing APK,
install it, and run the dedicated local Maestro scope with:

```sh
NFV_E2E_TOOLING_EDIT_FREEZE=1 \
bash scripts/e2e/run-office-document-e2e.sh \
  emulator-5556 \
  /absolute/path/to/office-runtime-release.apk \
  NitroFileViewer_E2E_API35_20260812_0150
```

The Android Release APK must be built with both
`-PincludeViewerFixtures=true` and the absolute
`-PnitroFileViewerLibreOfficeRuntimeDir=...` runtime property. The selected
runner verifies the exact AVD name and clears data only for the example
package. The non-debuggable Release test app compares all six app-private Word
sources byte-for-byte with the manifest-verified APK assets on every launch;
the final flow asserts that the post-matrix comparison passed.

For an explicitly connected physical Android device, pass its exact ADB serial
as the first argument and `physical` as the third argument:

```sh
NFV_E2E_TOOLING_EDIT_FREEZE=1 \
bash scripts/e2e/run-office-document-e2e.sh \
  <physical-adb-serial> \
  /absolute/path/to/office-runtime-release.apk \
  physical \
  android-office-documents
```

The physical guard verifies that ADB reports the same serial and that the
target is not QEMU before installation. It never falls back to another device.

The USB coordinator accepts the `1.0.1` candidate or the historical
`1.0.0-rc.1` archive. It checks the app, Unicode helper and archive before
any ADB action. See the [1.0.0 phone checks](../docs/KNOWN_LIMITATIONS.md)
for results from the published archive.

```sh
NFV_E2E_EXPECTED_APP_APK_SHA256=<verified-test-harness-sha256> \
NFV_E2E_EXPECTED_UNICODE_HELPER_APK_SHA256=<verified-helper-sha256> \
NFV_E2E_EXPECTED_CANDIDATE_TARBALL_SHA256=<verified-frozen-npm-sha256> \
NFV_E2E_TOOLING_EDIT_FREEZE=1 \
ADB_BIN=/absolute/path/to/adb \
MAESTRO_BIN=/absolute/path/to/maestro \
bash scripts/e2e/run-physical-android-office-documents-e2e.sh \
  <approved-physical-usb-serial> \
  /absolute/path/to/verified-test-harness.apk \
  /absolute/path/to/verified-unicode-helper.apk \
  /absolute/path/to/react-native-nitro-file-viewer-1.0.1.tgz \
  <unique-run-id> \
  android-release-all
```

All three expected hashes are mandatory lowercase SHA-256 values. Missing,
malformed, mismatched, changed, or semantically inconsistent inputs fail
closed. The coordinator requires the separately documented physical-device
approval before even the read-only ADB 5041 discovery step.

The default install clears the example's data. On a physical device that
blocks `pm clear`, set `NFV_E2E_REQUIRE_FRESH_INSTALL=1` before starting
the coordinator. The example must have backups disabled and no installed
or retained package record for Android user 0. This mode refuses to replace
an existing example, verifies both installed APK hashes and records
`EXAMPLE_INITIAL_STATE=verified-fresh-install`. It never uninstalls an app.

Keep the device unlocked and idle with Wi-Fi and hotspot off. The coordinator
temporarily enables ADB on TCP port 5555. Check the cleanup result, USB-only
state and absence of the temporary forward before reconnecting to a network.

To build that attested APK and run it in one command:

```sh
NFV_E2E_TOOLING_EDIT_FREEZE=1 \
bash scripts/e2e/build-and-run-android-office-document-e2e.sh \
  emulator-5556 \
  NitroFileViewer_E2E_API35_20260812_0150 \
  /absolute/path/to/assembled-android-runtime \
  android-release-all
```

The build runs Gradle offline, validates the pinned arm64 runtime, verifies the
final no-network manifest and 16 KB alignment, and only then installs to the
named project emulator or explicitly guarded physical device. It uses the installed Android SDK 36.0.0 `aapt2` by
default; set `NFV_ANDROID_AAPT2` to another absolute installed executable when
needed. The selected
free iOS engine currently targets physical arm64 iOS devices, so the iOS Office
scope cannot run on an iOS Simulator. Local Maestro cannot control a physical
iOS device, so the free local iOS execution path is the equivalent Release
XCUITest suite:

```sh
NITRO_FILE_VIEWER_LIBREOFFICE_IOS_RUNTIME_DIR=/absolute/path/to/ios-runtime \
NITRO_FILE_VIEWER_DEVELOPMENT_TEAM=<apple-team-id> \
bash scripts/e2e/run-ios-office-document-e2e.sh <physical-device-id>
```

The focused XCUITest target has eight test methods over the six Word fixture
files and the corresponding rendering/password assertions. Set
`NFV_IOS_OFFICE_TEST_SUITE=OfficeFormatMatrixUITests` to execute
the complete 40-fixture release suite on the physical device. That suite
actively opens every manifest fixture, including built-in PDF/text/Markdown/
delimited formats, both encrypted PDFs, PDF metadata and outline navigation,
the hidden worksheet and slide, and every Office/ODF password variant. Its
example app build stages opt-in bundle fixtures behind `fixture://` URIs. A
normal build excludes the fixture directory. The runner pulls the app-private
sources after the suite and independently verifies either six Word files or
all forty corpus files against their SHA-256 values. The runner first performs a signed
`build-for-testing` against the generic physical-iOS SDK, then checks that the
explicit device is unlocked immediately before `test-without-building`. This
keeps compilation and provisioning outside the device-unlock window while the
result bundle and DerivedData remain under `.artifacts` on the project drive.
Automatic signing may create or refresh the two development provisioning
profiles through the Xcode account configured for the supplied team ID. If
Maestro Cloud is available,
`.maestro/ios-office-word-matrix.yaml` runs the same six cases on a real iOS
device against an app built with `NFV_INCLUDE_VIEWER_FIXTURES=YES`.

On Android, stage fixtures into app-private storage or expose them through a
test-only local `content://` provider. Never point a runner at an unspecified
or shared simulator/emulator.

## Accessibility release evidence

Maestro flow success is functional evidence, not the complete ACC-03 release
gate. After the exact Android and iOS release-candidate artifacts are staged,
retain the two-pass physical-device accessibility matrix described in
`docs/ACCESSIBILITY_EVIDENCE.md`. Android captures can reuse the guarded Maestro
matrix and Unicode instrumentation transport, while physical iOS uses the
equivalent XCUITest path because local Maestro cannot drive a physical iPhone.

The evidence verifier requires stable, case-specific tree dumps, interaction
logs, and screenshots; pass-one artifacts cannot be reused as pass two. It also
requires human-reviewed visual baselines and exact before/after fixture hashes.
Do not mark the matrix complete from screenshots alone.

After exact RC binaries exist, generate the non-passing 88-case execution
checklist with `scripts/e2e/create-accessibility-capture-plan.mjs`. It separates
encrypted PDF from encrypted Office/ODF coverage, hashes every selected binary
and representative fixture, and assigns deterministic output paths without
retaining a raw Android serial or iOS UDID. See
`docs/ACCESSIBILITY_EVIDENCE.md` for the complete command and evidence schema.
