# react-native-nitro-file-viewer 1.0 release readiness

> **Historical record.** This is the gate checklist for the `1.0.0-rc.1`
> route, in which the engines were to be published as separate Maven and
> CocoaPods artifacts. It was last updated in October 2026 and that route was
> not completed. Version 1.0.0 was released on 9 December 2026 as an archive
> with the engines embedded, by the owner's decision of 6 December 2026. The
> gate states below were not updated for that release: read every PARTIAL or
> OPEN gate as a check that was not completed for 1.0.0 unless another
> document says otherwise. "HOLD", "Candidate" and the closing statement that
> no release is authorized describe the rc.1 route as it stood. Candidate
> letters (Package E/F, Candidate K/P) and `.artifacts/…` paths name local
> builds and evidence folders that are not published.

Status: **HOLD**

Candidate: `1.0.0-rc.1`

Gate summary: **6 PASS / 32 PARTIAL / 4 OPEN (36 unresolved gates)**

Last gate-state reconciliation: 2026-09-21 (F physical iOS matrix: 11/11 groups and 40/40 fixtures pass; COR-02 promoted)

Current-source host verification was reconciled on 2026-10-03 after the Writer/ODS
corrections, changed-runtime matrix and one full verification in
[`RELEASE_REPORT.md`](https://github.com/Bowlerr/react-native-nitro-file-viewer/blob/v1.0.0/docs/RELEASE_REPORT.md); it changes no gate state. The uncommitted
successor source is not frozen Package F or exact-RC mobile runtime proof.

This is the authoritative 42-gate checklist. Detailed logs, raw captures,
historical inventories, and immutable candidate manifests remain under the
ignored `.artifacts/` tree. The current-candidate summary is in
[`RELEASE_REPORT.md`](https://github.com/Bowlerr/react-native-nitro-file-viewer/blob/v1.0.0/docs/RELEASE_REPORT.md). Historical Candidate P and Candidate
K evidence remains immutable; neither candidate is relabelled as the fresh
r27b runtime.

## Current frozen identity — Package F

The actual-source JVM regression reproduced a close/purge late-cache-publication
race; the focused lock fix passes both schedules and three source-contract checks.
It changes one npm-included Android view source. Full verification passes 992
tests across 85 files. Package F contains the fix; all other 353 files match E.
Its archive and SBOM are frozen below. Remaining consumer/device binding and
final RC consolidation remain required. DIST-09 and CI-01 remain PARTIAL
until Package F has its own cached builds and hosted CI; their E passes are retained.
No device/memory acceptance or gate promotion follows from the stubbed JVM test.
Evidence: `.artifacts/paged-text-cache-race-20260915-a`. Native engines are unchanged.

| Artifact               |   Bytes | SHA-256                                                            |
| ---------------------- | ------: | ------------------------------------------------------------------ |
| npm package, 354 files | 524,084 | `0168f05c1d52b0517ada9ca5ee1d339ff61d8b2d5374962fd12efdadc5f61d8c` |
| Core CycloneDX SBOM    |  10,844 | `4e480f2cc675e1faa9b2329a7b366f312f359190de01a68848f03c9faafffd06` |

Identity and extracted-file verification:
`.artifacts/package-cache-fix-f-20260915-a/frozen/result.json`.
This was one pack, not a separate reproducibility run. It is 204 bytes below
the unchanged 512 KiB limit.

> Owner decision 2026-11-12: the npm packed-size ceiling is now 576 KiB
> (589,824 bytes), raised from 512 KiB after native product growth. Rows below
> that cite 512 KiB describe the limit in force when that evidence was recorded. Historical device and consumer results below retain
their named candidate; the new F build-only proof is separately identified.

## Exact Package F Yarn/RN 0.82 Android consumer — 2026-09-15

Yarn 4.11.0/RN 0.82.1 passes offline installation, immutable lock/cache checking,
and unsigned four-ABI compilation against frozen F. All 354 installed files
match before and after; 836 generated Android files are separate. Only NFV's
lock binding changes, with zero transitive dependency changes. All 223 build
tasks execute successfully in 6m50s; no native engine rebuild is performed.

APK `aa178e17…` and AAB `0a4c3768…` pass offline manifests, R8/JNI, fixture-name
exclusion, packaged-source and strict r27b C++ checks across 112 native libraries
each. APK ZIP and all 64-bit ELF LOAD alignment checks pass. The actual AAB
manifest is separately decoded and matches 12 APK/merged-manifest fields.
All 48 focused adapter tests and the full 992-test/85-file verification pass.

The 867-record seal independently replays at
`.artifacts/clean-consumer-yarn-rn082-package-f-20260915-a-evidence/sealed-success`,
ledger `140c38ffc8b8a1fd5b1a37bc98f91ce2e32642436c889fa9ee01798c576db139`.
It binds F npm/SBOM, consumer/source files, APK/AAB and unchanged native/Maven/
corresponding-source inputs. Prior failures and E evidence remain unchanged.
Other exact-F consumer combinations, runtime matrices and release approvals remain;
this build-only proof does not promote any gate. Source CI run `35005751856`
stopped before job steps because of an account-level Actions limit, not a
test failure.

## Exact Package F npm/RN 0.87 iOS consumer — 2026-09-15

All four fresh, unsigned generic Release/Debug `iphoneos` and `iphonesimulator`
builds pass, with network operations denied to build children. All 354 installed
files match F before and after; host inputs remain stable apart from recorded
generated code and the pinned Debug Hermes directory mode. Cached pinned Pods
and the unchanged runtime archive are reused, not rebuilt or publicly resolved.

All 59 focused checks and one full 992-test/85-file verification pass. The
10,232-record seal independently replays 2,496,798,189 bytes at
`.artifacts/clean-consumer-npm-rn087-package-f-ios-buildonly-20260915-c-evidence/sealed-success`,
ledger `3cf047f08ce7029d2bdb3757ee46a51fe59a4a2c8bb9795685e39d75cfb1a095`.
Failed attempts A and B remain intact; C fixes excluded test-host metadata only.

The additive exact-F HOLD manifest at
`.artifacts/release-evidence-package-f-20260915-a/manifest.json`
(`093c2f4c561ef91771da938ceeb1256b3e0be9ca8a641d538f31c36789ce58da`)
binds npm/SBOM, both consumer seals, APK/AAB, Maven/AAR, iOS runtime,
corresponding source and provenance. Its 66 identity references and all 42
unchanged gate states are checked. It is not final RC acceptance.
No phone or booted Simulator was used; Simulator engine slices remain explicit
unavailable-engine stubs. Physical matrices, matching development provisioning,
remaining consumer lanes and external approvals are still required. Device use
and test-only use of the existing development team are approved. The owner also
approved creating or refreshing profiles for the test app and runner only;
both test profiles were subsequently provisioned. Device certificate trust and
UI-test authentication have now been confirmed by actual test execution.

The fresh physical-test host now contains all 354 frozen F package files and
freshly generated, host-local autolinking. Offline CocoaPods setup installed
89 pods from pinned local inputs, with network access denied and writes scoped
to the isolated host/evidence directories. This uses the installed CocoaPods
toolchain, not a new Bundler/Gemfile resolution or clean dependency installation.
The staged LibreOffice runtime still matches its pinned archive. The subsequent
Release test build succeeded, and both app/runner signatures verify with
development-only profiles. The first launch was rejected because the developer
certificate was not yet trusted: one infrastructure launch failure, zero fixture
tests executed. Built artifacts and that original failed result are preserved:
`.artifacts/physical-ios-package-f-20260915-a-evidence/physical-attempt-20260921.json`.
After owner confirmation, test-only attempt B stopped at an accidentally
cancelled authentication prompt, before any fixture. The explicitly requested
fresh attempt C reused the exact preserved app, runner and package without
rebuilding. It completed 10/11 groups and 38/40 fixtures. The failed presentation
case's retained UI snapshot shows `fixture://presentation-unicode-password.ppsxa`
(an extra trailing `a`) and `FILE_NOT_FOUND`, before password handling. The
character's origin is not established. In C, Unicode-encrypted PPSX was unproved
and the following Unicode-encrypted ODP case was not reached. No engine/password
defect or acceptance is inferred from that failed run.

All 40 device source files are byte-for-byte unchanged, as are all 354 package
files and both signed app trees. C is sealed at
`.artifacts/physical-ios-package-f-testonly-20260921-c/evidence-manifest.json`
(729 files, 150,296,607 bytes; manifest SHA-256
`8d6a7cf782f5db6dc9f28a4c864e72392d9e4c3f0f3acdd70d930a8f15617eec`).
Excluded XCTest input verification and a focused two-fixture recovery suite
are now implemented. Six targeted controls, full iOS SDK typechecking and one
full verification (1,005 tests / 87 files, zero failures) pass. All 354 package
files remain unchanged. Evidence: `.artifacts/ios-uri-entry-20260921-a`.
The separate D test host then passed its offline development build using existing
profiles, followed by the two-fixture focused proof and the full physical matrix:
11/11 groups, 40/40 fixtures, zero failures, skips or URI-entry mismatches. The
original exact-40 completion guard remains unchanged. All 40 copied device source
files match the original manifest and preserved signed-bundle baseline; all 354
package files and both signed app trees remain unchanged. No independent pre-run
device copy was taken. The full proof is sealed at
`.artifacts/physical-ios-package-f-20260921-d-full/evidence-manifest.json`
(manifest SHA-256 `9056e63363ca7e77f0eda19bfe7220d9ac932782c0ea2bbc1282c613c671aa62`).
Only COR-02 moves to PASS. This is not standalone offline-network, security,
accessibility, performance or complete release acceptance. Failed C remains sealed.
The additive HOLD manifest
`.artifacts/release-evidence-package-f-ios-20260921-d/manifest.json`
(`3a11630dd65a648fef5615b96be5df5380a3622f4b0e1c47f40772a300f14a36`)
connects this proof to the unchanged build-only/native/source bindings. It preserves
the previous manifest and does not certify remaining consumer or runtime lanes.
The test runner now requires explicit opt-in for development provisioning
updates and retains build outputs for exact-artifact binding. Its seven focused
regression tests pass. The single full verification for this excluded-tooling
earlier batch passed 999 tests across 86 files without changing any gate.

## Historical Package E and unchanged native identities

| Artifact                           |       Bytes | SHA-256                                                            |
| ---------------------------------- | ----------: | ------------------------------------------------------------------ |
| npm package, 354 files             |     523,975 | `81d6359e11970a172dc68ca4cb582727c0ac2377a68fc7404547bc86860c3682` |
| Core CycloneDX SBOM                |      10,844 | `28208a42a4264fb39d075f4a209e491ab68ac2e24b53f8e7a31410f477811ed2` |
| Android LibreOffice AAR, four ABIs | 444,325,053 | `ece87a692c22646c3020598664107a32ddfe21272327ae59f23257059e73424c` |
| Android Pdfium AAR                 |  12,448,019 | `24539184a898162e50f0f2b5f433b1a5ba43ad4f2a0c76924d01a0571356f625` |
| iOS LibreOffice runtime archive    | 244,179,244 | `32525c29898f1b802d0eb13ebdfe079d40dd2636f5b032f8203c5f303713884c` |

## Exact Package E Yarn/RN 0.82 Android consumer — 2026-09-15

The isolated Yarn 4.11.0/RN 0.82.1 consumer passes clean installation,
354-file exact-E binding before/after build, a network-disabled immutable
installation check, and unsigned offline four-ABI APK/AAB compilation.
The APK `3e1c8553…` and AAB `616af4a5…` pass fixture-name exclusion,
R8/JNI, bundled-source and strict r27b composite checks. All 112 APK native
libraries pass ZIP alignment; all 56 64-bit libraries pass ELF LOAD alignment.
The merged and actual APK manifests pass offline checks. A separate cached
bundletool audit now decodes the exact AAB manifest and passes the same offline
validator; all 12 compared fields match the APK and merged manifest. Its
19-record addendum is retained at
`.artifacts/aab-manifest-yarn-rn082-package-e-20260915-a/sealed-success`,
ledger `00e3e2e1e3a5f995d43f2658c891422fa9c153cc619cb794bd047b743467f554`.
Five related validator tests pass. This adds static evidence only.

The 99-record seal is
`.artifacts/clean-consumer-yarn-rn082-package-e-20260915-a-evidence/sealed-success`,
ledger `31b33ee1080e795f575845562132f5324dc84ba16e4d90cb12ada493785ce584`.
Dependency hydration and its two historical preparation failures are retained
separately from successful offline execution. Local Maven use does not prove
public installation availability. Other package-manager/platform and device
lanes remain; no gate state or frozen npm/native identity changes.

## Latest bounded Android evidence — 2026-09-15

- The fresh exit-diagnostics C run completed 7/7 DOC/DOCX, standard-password,
  Unicode-password and fixture-integrity checks: seven reports, nine screenshots,
  five first-attempt Maestro passes and two separate instrumented Unicode flows.
  The installed APK/helper, frozen npm and 16 tooling-source bindings passed.
  Two inspected Word screenshots show document content and highlighted search
  results; this is not a complete raster-fidelity or PDF-capture assessment.
- The inner 78-record seal passed, but the outer 57-record seal remains
  **FAILED / exit 74** because USB-only cleanup could not reverify the device.
  Additive recovery now verifies USB-only/offline state without changing device
  settings, and archives the three exact-owner stale locks recoverably. Its
  11-record seal replays at
  `.artifacts/android-docx-exit-v2-20260915-c-cleanup-recovery`, ledger
  `604536be1296c230b6cbc6b719df053d981931340ae8615c9614777fd91b3b26`.
  Both original seals remain unchanged. No document checks were repeated.
- Four worker signal-9 exit records were newly observed across the successful
  password flows' before/after snapshots. Ten frozen-source comparisons support an
  intentional failed-open teardown path, but do not prove the initiating branch
  for those exits. Host/device clocks are not aligned by timezone alone, and the
  bounded snapshots do not establish complete crash-free execution.
- Evidence references: `.artifacts/android-docx-exit-v2-20260915-c-dispatch`
  and `.artifacts/android-password-exit-attribution-20260915-c`. Historical
  failures, all 42 gate states, frozen artifacts and release holds are unchanged.

Confirmed USB-only interruptions do not invalidate completed, saved product
assertions. The owner explicitly excludes fresh document proof for cleanup alone.
Retained unexplained findings remain labelled as such; do not invent a USB cause
or rerun successful flows merely to reconstruct missing historical causality.
The primary checkpoint maps the 36 unresolved gates to shared blockers and owners;
Unresolved gates are not a count of confirmed product defects.

The excluded memory collector's secondary-write error masking is corrected:
97 focused tests and one full verification (923 tests across 83 files) pass.
The source-bound batch is retained at
`.artifacts/memory-collector-error-preservation-20260915-a/sealed-success`.
This does not resolve product memory growth, establish historical SSD causality,
or promote a gate. No physical-device tests or native/consumer rebuilds were run;
all frozen package payloads and npm/SBOM identities remain unchanged.

The separate six-cycle ownership diagnostic completed in an isolated host.
Its fixed protocol cannot count as the unchanged 55-cycle memory acceptance
protocol. Collector acknowledgement checks now reject a different process
identity before persisting success; terminal handling verifies six durable
sample/acknowledgement pairs and journal/post-run checks before one seal attempt.
Focused verification passed 230 tests; full verification passed 989 tests across
84 files. An earlier disposable-key test failure is preserved; the unchanged
test and full suite passed with approved host permissions. The exact original
failure cause is not established. Source-bound tooling evidence is retained at
`.artifacts/ownership-six-cycle-20260915-a/sealed-success`.
This tooling batch includes no diagnostic APK build or physical-device run.
The subsequent isolated APK build/static proof is retained separately at
`.artifacts/ownership-six-cycle-20260915-a/sealed-diagnostic-apk` (32 records,
ledger `f5ff20fbf0aa872ddf75f7bbdcb73162f4ad1c37ec79b97e076275b9106a12b5`).
The separately registered Pixel run completed six sample/acknowledgement pairs,
31 journal records and a 269-record seal (`ad90eac6…`). Two separately approved
managed-heap snapshots completed with unchanged process/APK identity and a
1,186-record capture seal (`a0e766ed…`); independent offline replay passed.
Each heap shows six detached containers and text views strongly reachable through
`JNI_GLOBAL -> HybridNitroFileViewer.container`, with all three positive controls
and no unrepresented targets. The native owner behind that reference and the
cause of canonical memory growth remain unresolved. Exact paths/hashes are in
the primary checkpoint's `activeWork.currentPairedCapture`. The run and captures
are spent; they must not be retried or interpreted as acceptance runs.
No memory-growth fix or gate promotion is established. All 354 package payloads
and native identities remain frozen; no engine was rebuilt.

An additional offline field inspection of the same heaps found six closed text
adapters, logically empty page caches/pending maps and closed readers with invalid
descriptors in each snapshot. The six distinct page-offset arrays total 14,688
element bytes per snapshot. This narrows the memory investigation: large retained
page contents are not supported by these fields, while native ownership and
causal memory-growth attribution remain open. Evidence is retained at
`.artifacts/closed-text-payload-20260915-a`; no new device test or gate change.

A further bounded inspection of both saved heaps found zero exact PageHolder
instances. Each snapshot's six recycling pools contain only empty buckets;
450 backing-array slots were checked without finding holder or child references.
The six viewer callback queues are allocated but empty. This excludes those
named retention routes in these historical snapshots, not native/JavaScript
ownership or canonical memory-growth causality. All thresholds and gate states
remain unchanged. Evidence: `.artifacts/rendered-text-payload-20260915-a`.

The next ownership diagnostic has local-only counter controls: 16 C++ cases pass
with UBSan, 30 source-adapter/protocol checks pass, and a host shared-library probe
confirms one counter store. These distinguish callback submission, invocation and
closure destruction without retaining viewer objects. Five Android arm64 syntax
checks pass with the existing NDK and real dependency headers; APK linking,
Kotlin/runtime registration and the fresh paired device experiment remain pending.
Full repository verification passes 999 tests across 86 files. This is not a
memory fix or exact-F acceptance. Host ASan startup timeouts are preserved
without claiming sanitizer coverage. Package/native identities and all gates
remain unchanged. Evidence: `.artifacts/native-owner-counters-20260921-a`.

## Exact-current evidence refresh — 2026-09-10

- Pixel 7a exact-current diagnostic: 55 cycles, 758 sealed records, ledger
  `1453fa8fa99c6a247b7b62efbf2d00a596fcbff8fc1e6f29a475addb2b57feec`, with
  installed diagnostic APK `43457d6d…` bound to frozen Package E plus the
  isolated weak-wrapper overlay.
  PSS/RSS family and lifecycle caps passed, but both conservative no-growth
  trends failed; attribution remains unresolved and no release gate is promoted.
- Prospective exact-current DOC/DOCX follow-up (`physical-usb-coordinator-docx-followup-20260910-d`)
  sealed and replayed 7/7 flows, 7 reports, 9 screenshots, and 16 flow-evidence
  files. Five scoped attempt diagnostics all passed with no timeout; exact APK,
  helper, and frozen npm bindings, tooling-source capture, and cleanup passed.
  This is additive evidence only and cannot retrospectively explain the two
  historical F launch timeouts, so COR-01 remains PARTIAL.
- Fresh offline iOS build-only proof:
  `.artifacts/fresh-ios-buildonly-20260910-a-evidence/result.json`, result
  `b93758c1c2512e4044b440d283ec4d137b2f93d1a653adb5e8c2bc7ac6ce093e`.
  All four generic Release/Debug device/simulator configurations passed with
  354/354 installed package files; no physical device or booted simulator was
  used.
- Source-bound Android Kotlin unit coverage is sealed at 98 tests across 25 XML
  suites with zero failures, errors, or skips. The supporting source manifest
  and frozen runtime identities are bound in
  `.artifacts/android-source-unit-tests-kotlin-20260910-142933`.
- Source-bound Android `lintRelease` is sealed PASS with Android Lint 9.2.1:
  zero issues, errors, or warnings. The earlier offline tool-cache miss remains
  immutable diagnostic history; the online verification packet is
  `.artifacts/android-source-lint-online-20260910-143738`.
- Three exact-current `android-release-all` coordinator packets were sealed as
  interrupted diagnostics, not product results. Packet `e` stopped at isolated
  ADB preflight (ledger `5808458f…`); packet `f` exposed a copied Maestro
  wrapper classpath failure before any flow (ledger `ed251e834…`); packet `g`
  reached `open-document.pdf` but all five attempts failed at the Maestro gRPC
  transport and isolated-ADB USB cleanup re-verification (ledger
  `8f6c230f…`). Inputs were bound before/after, no valid product assertion was
  established, and normal ADB was restored. The complete packets and hashes
  are recorded in the primary checkpoint; no 55-flow retry is accepted until
  the runner transport/cleanup path is reviewed.
- A later no-mutation transport smoke stopped before `tcpip`, forwarding,
  install, or launch: a newly started isolated ADB server could not see the
  USB device while the normal ADB server still reported the Pixel online.
  The isolated server was stopped and normal ADB stayed healthy. This is
  server-ownership infrastructure evidence, not a product result; packet
  `.artifacts/transport-smoke-20260910-9e3SCT` is recorded in the checkpoint.
- The npm-excluded coordinator now supports an explicit normal-ADB-owner
  bridge: normal ADB 5037 keeps USB ownership, exposes a bounded `56001`
  forward, and isolated ADB 5041 uses `localhost:56001` for the runner. Local
  regression coverage passes (22/22 coordinator, 27/27 transport recovery,
  and 10/10 lifecycle tests), and the 7/39/55 dry-run scopes pass. The first
  two exact-current bridge DOC/DOCX attempts stopped before flow execution
  (one connect timeout and one forward-visibility failure); a manual endpoint
  trace was interrupted during USB re-enumeration. After adding a bounded
  normal-owner USB re-enumeration wait, attempt C stopped before flow
  execution at the same forward race, and attempt E stopped during baseline
  normalization because the phone had been left in temporary TCP mode and did
  not re-enumerate USB within the guard window. These packets are
  non-accepting diagnostics, not a repair of Package E run F. The Sep10
  read-only probe found no Pixel in USB or normal ADB; the current connection
  and later bridge proof are recorded in the primary checkpoint.
- The primary checkpoint is
  `.artifacts/repository-hygiene/current/RELEASE_STATE.json`; historical
  candidates and sealed failures remain immutable.

## Tracked 1.0.0 release gates

| ID       | Gate                                           | State   | Current evidence or required proof                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| -------- | ---------------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DIST-01  | Distribution ADR                               | PASS    | [`adr/0004-default-libreoffice-runtime-distribution.md`](adr/0004-default-libreoffice-runtime-distribution.md) records the accepted public Maven plus CocoaPods architecture and lite opt-out.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| DIST-02  | Default Android install                        | PARTIAL | Exact Package E RN 0.87 installed binding matches all 354 files. Cached proof C removes the resource override and observes AGP 9.2.1 default/effective=true with explicitlySet=false for actual unsigned four-ABI AAB/APK packaging. AAB 177a15bc… and APK 3903251e… match prior verified identities; R8/JNI, unsigned, APK 16 KiB and strict r27b evidence is reused explicitly. Actual packaged AAB manifest and 43-name archive checks add coverage. C is sealed at ledger 4fdde487…; original failed attempts remain unchanged. Fresh default installation, public resolution and device acceptance remain.                                                                                                                                                                                                                                                 |
| DIST-03  | Four-ABI Android runtime                       | PASS    | AAR `ece87a69…` contains arm64-v8a, armeabi-v7a, x86, and x86_64 for API 24 under NDK 27.1.12297006; same-input `io.github.bowlerr` merge/staging replays are byte-identical.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| DIST-04  | Android AAR and staged Maven repository        | PARTIAL | Local LibreOffice/Pdfium Maven roots and unsigned Central preparations reopen successfully with zero signatures. Public resolution, signing, owner acceptance, and approval remain.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| DIST-05  | Default iOS install                            | PARTIAL | Exact-F npm/RN 0.87 offline Release/Debug generic iphoneos and Simulator builds pass; seal 3cf047f0… binds all 354 package files, pinned runtime and static outputs. Cached Pods are reused. Separate development-signed iPhone proof passes 40/40 fixtures (seal 9056e633…). Public CocoaPods resolution, production signing and external approvals remain unproved.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| DIST-06  | iOS XCFramework and resource archive           | PARTIAL | Archive `32525c29…` passes slice, resource, privacy, notice, path, symbol, collision, and fresh consumer build checks; Simulator slices are explicit unavailable-engine stubs. Public hosting, signing, physical-device matrices, and approval remain.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| DIST-07  | npm package boundary                           | PARTIAL | Frozen F 0168f05c… contains 354 files at 524,084 bytes, 204 bytes below the 512 KiB limit; SBOM 4e480f2c… binds the exact archive. All extracted files match the worktree and 353 match E. Exact-F Yarn/RN 0.82 Android and npm/RN 0.87 iOS build-only bindings pass. Additive HOLD manifest 093c2f4c… connects both seals. Remaining consumers, hosted CI, signed owner acceptance and public staging remain; E reproducibility/CI are historical.                                                                                                                                                                                                                                                                                                                                                                                                             |
| DIST-08  | Clean npm and Yarn consumers                   | PARTIAL | Exact-F Yarn 4.11/RN 0.82.1 Android passes 354-file binding, offline immutable installation and unsigned four-ABI compilation (seal 140c38ff…). Exact-F npm/RN 0.87 iOS passes four generic unsigned configurations and 354-file binding (seal 3cf047f0…). Manifest 093c2f4c… binds both with unchanged native/source inputs. Remaining declared package-manager/platform, physical-device, public-resolution and controlled hosted-native lanes remain.                                                                                                                                                                                                                                                                                                                                                                                                        |
| DIST-09  | Offline cached native builds                   | PARTIAL | Exact-F Yarn/RN 0.82 Android and npm/RN 0.87 four generic iOS configurations pass cached offline builds with immutable input/output bindings. Seals 140c38ff… and 3cf047f0… independently replay. Remaining declared package-manager/platform combinations are pending. Engines are reused unchanged, not rebuilt. Public dependency resolution, physical execution and historical E evidence retain separate scopes.                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| API-01   | Public TypeScript API freeze                   | PASS    | Compiler-backed tests freeze exports, defaults, capabilities, metadata, errors, indexing, and README examples.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| COR-01   | Android exact RC fixture matrix                | PARTIAL | Package E run F seals 55 final passing flows (46 Maestro and nine Unicode), 32 screenshots and 87 flow-evidence files; exact inputs, cleanup and ledgers pass. Seven retries include two DOCX launch timeouts without a fresh transport diagnosis. The prospective exact-current seven-flow DOC/DOCX follow-up passes with five scoped attempt diagnostics and no timeout, but cannot retrospectively explain F. Acceptance remains PARTIAL pending the historical caveat; eventual passes do not erase it. Historical Package D and sealed E attempts D/E remain unchanged.                                                                                                                                                                                                                                                                                    |
| COR-02   | iOS exact RC fixture matrix                    | PASS    | Exact-F physical iPhone matrix D passes 11/11 groups and 40/40 fixtures with zero failures, skips or URI-entry mismatches. Original exact-40 completion guard passes; all 40 post-run source files match the manifest and preserved signed-bundle baseline, and all 354 package files plus app/runner trees remain unchanged. Seal 9056e633… independently replays 199 files. No independent pre-run device copy or standalone offline-network proof is claimed. Failed C (38/40) and historical K/P remain immutable.                                                                                                                                                                                                                                                                                                                                          |
| COR-03   | DOC/DOCX cross-platform gate                   | PARTIAL | Historical E Android run F records final passing DOC/DOCX render/search, standard-password and Unicode-password flows, including wrong-password rejection. Two earlier DOCX launch timeouts remain unexplained. Exact-F iPhone D passes its DOC/DOCX cases within the 40-fixture matrix. Affected exact-F Android binding and final cross-platform fidelity comparison remain; predecessor API-24 smoke evidence is historical.                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| COR-04   | Full encrypted-format matrix                   | PARTIAL | Package E Android run F records final passing 11 standard-password and nine Unicode-password PDF, document, spreadsheet and presentation fixtures. Its run-level retry caveat remains in COR-01. Exact-F iPhone D passes its 20 encrypted PDF/Office cases, including Unicode passwords. Encrypted legacy PPT/PPS, broader decrypted-inner parity, exact-F Android binding and complete-format security captures remain. Earlier D/E evidence keeps its historical scope.                                                                                                                                                                                                                                                                                                                                                                                       |
| COR-05   | Decrypted-inner structural limits              | PARTIAL | Post-authentication Calc sheet/row/column limits are wired and compile-tested. Counts not exposed by COKit and hostile exact-device proof remain.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| COR-06   | Source immutability                            | PARTIAL | Package E Android run F passes fixture-source integrity and pins npm plus app/helper APK identities before and after execution. Package D retains broader historical lifecycle, resilience and restored-host evidence. Broader externally observed source/store immutability proof remains; fixture-source hashes do not identify the matrix JavaScript runner.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| SEC-01   | Active content remains inert                   | PARTIAL | Loader hardening and hostile preflight tests cover macros, scripts, ActiveX, OLE, custom UI, and external relationships. Physical hostile-renderer execution remains.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| SEC-02   | Zero runtime network traffic                   | PARTIAL | Exact Package D passes direct Pixel/API-36 airplane-mode and zero-matching-netstats evidence for TXT, encrypted PDF, and encrypted DOCX; every scenario matches installed APK `245e4987…`, and the isolated PDF UID is observed. Device-wide zero-packet proof, complete Android format coverage, and iOS remain; the stock Pixel supplied no usable packet-capture binary.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| SEC-03   | Android Office containment                     | PARTIAL | The private killable same-UID worker and merged-manifest checks pass; [`ANDROID_OFFICE_CONTAINMENT_ASSESSMENT.md`](ANDROID_OFFICE_CONTAINMENT_ASSESSMENT.md) records residual host-permission risk. Owner acceptance or stronger isolation remains.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| SEC-04   | Password secrecy and cleanup                   | PARTIAL | Exact Package D wrong/correct-password execution passes 11 standard and nine Unicode-password fixtures on the Pixel. Direct focused evidence finds both supplied sentinels absent from Logcat and DropBox for encrypted PDF/DOCX, no package crash/ANR markers, and restores original radios, USB-only transport, no forward/listener, no sentinel file, and no retained lock. Six-renderer resilience, six built-in TXT/CSV/PDF cancellations, six Office DOCX/XLSX/PPTX cancellations, and four simultaneous two-viewer combinations complete with zero crash/ANR markers. iOS, legacy encrypted PPT/PPS, complete-format cleanup/security, and packet-capture proof remain.                                                                                                                                                                                  |
| SEC-05   | Malformed/oversized/encrypted corpus           | PARTIAL | Deterministic mutations, adversarial native tests, and decrypted Calc bounds pass. Reviewed hostile-engine device runs and remaining decrypted-count parity remain.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| SEC-06   | Sixty-minute fuzz campaigns                    | PASS    | Source-bound 60-minute Android detector, iOS ASan detector, and UBSan bridge campaigns replay with zero findings or current reproducers.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| SEC-07   | Runtime vulnerability gate                     | PARTIAL | Exact-current online/offline report pairs and 7/7 source dispositions replay with zero unresolved high/critical findings. Scan-container image/HostConfig attestation and owner promotion criteria remain.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| LEGAL-01 | Complete licence inventory                     | PARTIAL | Android/iOS source-link SBOMs map final inputs with no unattributed link inputs. Qualified review of components, fonts, dictionaries, artwork, and resources remains.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| LEGAL-02 | Corresponding source and relinking obligations | PARTIAL | Byte-identical source packets bind the pristine archive, build support, 15 patches, and manifests. Public immutable URLs, relinking conclusions, and legal approval remain.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| LEGAL-03 | Documented legal review                        | OPEN    | Qualified legal sign-off for the exact Android and iOS binary set is required before publication.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ACC-01   | iOS physical accessibility matrix              | OPEN    | VoiceOver, Switch Control, focus, password, renderer, Dynamic Type, theme, and contrast evidence is incomplete.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ACC-02   | Android physical accessibility matrix          | OPEN    | Exact Package D Unicode-password accessibility instrumentation passes nine physical-device document, spreadsheet, and presentation fixtures. TalkBack, Switch Access, full focus/announcement review, PDF/text/grid/sheet/slide coverage, font scaling, theme, and contrast evidence remain incomplete.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ACC-03   | Automated accessibility regressions            | PARTIAL | Stable semantics, deterministic flows, and a fail-closed 88-case evidence contract exist; exact Package D passes one physical nine-fixture instrumentation set. The required second pass and reviewed baselines remain uncaptured.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| PERF-01  | Explicit budgets                               | PASS    | [`PERFORMANCE.md`](PERFORMANCE.md) defines latency, frame, memory, lifecycle, cleanup, exact-RC, and three-consecutive-run thresholds.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| PERF-02  | Android built-in performance                   | PARTIAL | Exact Package D Pixel 7a/API-36 CSV latency diagnostics pass with a 122.36 ms median versus Package C's 1,749.94 ms median, a 14.3× improvement, and all samples below one second. Memory, frame, complex-PDF, representative lower-end hardware, and broader renderer coverage remain.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| PERF-03  | iOS and Office performance                     | PARTIAL | Exact Package E physical Android Writer, Calc, and Impress retained-memory proof passes 150/150 additive close-reopen cycles with 150 cache-zero and fixture-cleanup acknowledgements and zero errors or crash/ANR markers. Writer/Calc final PSS growth is 9,463/19,691 KiB with 162.20/198.46 KiB-per-cycle slopes; Impress is 2,921 KiB and -102.34 KiB/cycle. All pass the 32 MiB and 1 MiB/cycle budgets. Impress cache pressure warms 2,766,212 bytes and reaches zero in 45 ms against the 512 KiB/five-second target. Candidate K retains 12/12 historical iPhone benchmarks. Exact-current iOS, real frame/peak-memory, built-in/lower-API/multi-run, broader cache pressure, and three consecutive runs remain.                                                                                                                                       |
| LIFE-01  | Fifty-cycle renderer-family lifecycle          | PARTIAL | Exact Package D passes six physical Pixel/API-36 fixtures at 50 cycles each: 300/300 ready, clear, unmount, fixture-cleanup, and cache-zero acknowledgements, with stable main-process identity, expected renderer observation, zero lifecycle errors, cleanup failures, crash/ANR markers, surviving workers, or app-specific teardown residue. Independent memory-retention and broader session/store proof remain.                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| LIFE-02  | Cancellation/concurrency/recovery              | PARTIAL | F fixes close/purge late cache publication: two actual-source JVM schedules and three source contracts pass; device lifecycle acceptance remains. Unit and consumer regressions cover bounded coordination. Package D passes six physical Pixel/API-36 renderer-family scenarios, built-in and Office cancellation/recovery, and four simultaneous-viewer pairs. Exact Package E now passes Writer, Calc, and Impress close-reopen coverage for 150/150 additive cycles with zero lifecycle errors, cleanup failures, or crash/ANR markers; a timed-out best-effort close no longer kills the shared worker used by a newer session. Exact Package E also passes one externally observable Impress cache-pressure target with its process preserved. Built-in, simultaneous-viewer, cancellation/recovery, lower-API, and multi-run exact-E repetition remains. |
| COMP-01  | React Native version matrix                    | PARTIAL | Frozen F passes Yarn 4.11/RN 0.82.1 Android and npm/RN 0.87 iOS build-only checks within the declared range >=0.82.1 <0.88.0. Seals 140c38ff… and 3cf047f0… bind exact package/native inputs; HOLD manifest 093c2f4c… connects them. Remaining package-manager/platform combinations, controlled hosted-native, runtime and broader physical-device lanes remain.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| COMP-02  | OS/device matrix                               | PARTIAL | Historical E Pixel 7a/API 36 has 55 final correctness passes with two unexplained DOCX launch timeouts, 150 additive Office retained-memory cycles and one Impress cache-pressure pass. Predecessor API-35 emulator, API-24 smoke and iPhone evidence remain historical. Exact-F physical iOS, affected Android binding and broader device coverage remain.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| CI-01    | Core hosted CI                                 | PARTIAL | Exact-F source run 35005751856 at 711818f4e63b4de9e4170dbf53fb6bd1428971d0 stopped before any job step because of an account-level Actions limit; owner action is required and no unchanged retry is planned. Local full verification passes 992 tests in 85 files but does not substitute for hosted CI. Private E run 34169925460 at 4ec7238e… and its four passing jobs remain historical, not F acceptance.                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| CI-02    | Controlled engine CI                           | OPEN    | The SSD-backed four-ABI build and same-input replay pass locally. Controlled-runner execution and an independent clean native reproduction remain.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| CI-03    | Binary integrity automation                    | PARTIAL | Exact-F Yarn/RN 0.82 Android passes 354-file binding, actual APK/AAB offline manifests, fixture-name exclusion, R8/JNI, APK ZIP and 64-bit ELF LOAD alignment, strict r27b C++ and unsigned-output checks; seal 140c38ff… independently replays. Exact-F iOS build-only and 40-fixture physical seals pass. Historical E consumer/device proofs and Manifest AC retain E scope. Remaining exact-F consumers and broader device matrices, controlled frozen-runtime reproduction, approved signatures and public resolution remain.                                                                                                                                                                                                                                                                                                                              |
| RC-01    | Exact `1.0.0-rc.1` artifacts                   | PARTIAL | F npm 0168f05c… and SBOM 4e480f2c… are frozen. Exact-F Yarn/RN 0.82 Android seal 140c38ff… binds consumer, APK/AAB, native/Maven and source/provenance inputs; npm/RN 0.87 iOS build-only and physical 40-fixture seals add F evidence. Final consolidated F release acceptance, remaining consumers and broader affected device matrices remain pending. Historical E HOLD Manifest AD 46fa3d84… and immutable predecessors retain their scope. Complete security/performance coverage, public resolution, controlled reproduction, approvals and signatures remain.                                                                                                                                                                                                                                                                                           |
| RC-02    | Size ceilings                                  | PARTIAL | Package F's one recorded pack contains 354 files at 524,084 bytes, 204 bytes below the unchanged 512 KiB ceiling. Independent F pack reproducibility is not claimed. E's 523,975-byte reproducible local/Ubuntu pack remains historical. Detached-signed release-owner acceptance is absent; other artifact ceilings retain their separately scoped evidence.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| RC-03    | Publication commands and release report        | PARTIAL | [`RELEASE_REPORT.md`](https://github.com/Bowlerr/react-native-nitro-file-viewer/blob/v1.0.0/docs/RELEASE_REPORT.md) retains guarded commands, current frozen F identities and its exact Yarn/RN 0.82 Android build-only seal, plus separately scoped historical candidates. Exact-F source CI is blocked before steps by an account-level Actions limit. Legal/release/signing/publication approval, controlled native reproduction, public resolution and all remaining gates are absent.                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

## Current blockers

- The latest exact-current Pixel weak-target diagnostic completed and replayed
  successfully: PSS/RSS family and lifecycle caps passed, but the conservative
  no-growth trends failed. Later weak-host heaps show 14 detached instances
  of each custom view class becoming zero after an explicit managed-GC request,
  with three validated live positive controls. This supports reclaimability in
  that diagnostic host, not the growth cause, a production fix, or release
  acceptance. Its full evidence path and hashes are in the primary checkpoint.
- The earlier 55-cycle Package E text acceptance attempt remains a historical
  family-budget and trend failure. The baseline-versus-weak ownership comparison
  (55 versus 14 detached instances per custom class) has probe and
  collector/transport differences, so it cannot isolate wrapper causality.
  The new completed six-cycle baseline supplies managed-root evidence: both
  heaps show six detached containers/text views rooted through JNI global
  references to `HybridNitroFileViewer`. Native-owner and causal growth
  attribution remain open. Separate instrumented ownership diagnostics are
  not release acceptance evidence.
  See the retained-memory limitation in
  [`RELEASE_REPORT.md`](https://github.com/Bowlerr/react-native-nitro-file-viewer/blob/v1.0.0/docs/RELEASE_REPORT.md#remaining-release-blockers) and the
  primary checkpoint for sealed evidence and current recovery status. PERF-02
  and LIFE-01 remain PARTIAL; no frozen package/native identity has changed.
- exact Package E run F has 55 final passes but two unexplained DOCX launch
  timeouts; investigate those retained attempts before accepting a clean matrix.
  The later exact-current `android-release-all` packets e/f/g and the first two
  normal-owner bridge attempts are separately sealed transport/tooling
  interruptions and do not repair or contradict F. The bridge implementation
  remains limited to npm-excluded tooling. On 2026-09-14 the approved Pixel
  passed USB, unlocked and offline preflight, but the isolated server acquired
  USB during the temporary TCP restart, removing the normal owner's transport.
  The attempt stopped before installation or flow execution; cleanup could
  not verify TCP port zero; its failed cleanup seal remains immutable.
  Bridge clients now disable USB/emulator discovery (`ADB_USB=0`, `ADB_EMU=0`)
  without changing the normal owner's environment. Ownership regressions cover
  the coordinator, standalone runner and Maestro children. Supplemental recovery
  B restored USB-only state and quarantined the dead-owner locks. Fresh attempt
  B connected and installed both exact APKs, then failed Maestro initialization
  before product assertions. Its retry omitted bridge reconnect and cleanup
  used the lost endpoint. Supplemental recovery C restored USB-only state and
  quarantined B's stale locks without rewriting either failed seal. New
  excluded-tooling fixes reconnect and recheck the pinned identity and clean up
  through the normal USB owner; seven focused regressions and full verification
  (858 tests across 83 files, plus package/fixture/native/dry-run checks) pass.
  Check for unrelated active Maestro sessions before the
  next run; never stop them. See the report for the likely upstream trigger.
  Guarded D began with no active sessions, but another iOS Maestro test started
  before its first flow. Five initialization failures supplied no product
  assertions; four bridge recoveries, final USB-only cleanup and lock release
  passed. Preserve the sealed attempt and obtain a dedicated Maestro window
  before retrying; an idle-gap preflight alone cannot prevent a later overlap.
  After that iOS job and its launcher ended, fresh bridge E passed all seven
  inner flows with five first-attempt Maestro passes, seven reports and nine
  screenshots. Exact installed app/helper, source/input checks and USB-only
  cleanup passed; 72 host observations recorded no iOS overlap. The outer seal
  remains FAILED: its final log comparison expected the hardware serial instead
  of the correctly reported bridge endpoint. The excluded coordinator fix and
  additive reconciliation are tracked in the checkpoint; do not rewrite that
  original seal or rerun the device solely for this metadata mismatch.
  The corrected binding function independently replays the saved seven-flow
  proof in an additive packet with a read-only inner copy; original bytes and
  modes remain unchanged. This closes the bounded bridge-proof prerequisite,
  not COR-01 or the full matrix. Four worker `signaled` exit-history records
  remain unattributed; bounded snapshots are not complete crash-free evidence.
  Sealed attempts D/E and all F retries remain immutable. The later Sep15
  exit-diagnostics C run also passed seven inner checks, but its outer cleanup
  failed; additive USB-only cleanup now passes, as detailed above. Preserve the
  completed document assertions and historical uncertainty. Only a distinct
  missing acceptance case or observed product failure justifies a new test.
  Remaining
  Android device-wide packet capture,
  complete-format runtime security, broader accessibility, real
  frame/complex-PDF and built-in/lower-API/multi-run thresholded performance,
  Writer/Calc and built-in cache-pressure coverage, and compatibility matrices;
- exact Package E iOS correctness, security, accessibility, performance,
  lifecycle, and compatibility device matrices;
- qualified legal and redistribution approval;
- controlled-runner native reproduction;
- authentication-free public Maven and CocoaPods resolution;
- production signatures and verifiable release provenance;
- detached-signed release-owner size acceptance;
- explicit release, upload, tag, and publication approval.

## Evidence and update policy

- Preserve Candidate P, Candidate K, Manifests A–O, Q through AD, failed attempts,
  and sealed evidence exactly as recorded under `.artifacts/`; do not rewrite or
  relabel them. Manifest AD is additive current Package E evidence; no Manifest P
  was created.
- Repository-only documentation changes require documentation/package-boundary
  checks only. They do not trigger native builds or consumer matrices.
- Run targeted checks per change, one complete `corepack yarn verify` per
  logical batch, clean consumers only for a frozen package identity, and full
  device matrices only against the exact frozen RC.
- No publish, tag, upload, production signing, public validation deployment, or
  release is authorized by this document.
