# Nitro File Viewer 1.0.0-rc.1 release report

Status: **HOLD — unpublished, not production-signed, and not release-approved**

Gate summary: **6 PASS / 32 PARTIAL / 4 OPEN (36 unresolved gates)**

Last reconciled: 2026-10-03 (Writer/ODS host corrections, changed-runtime matrix and one full verification pass; native mobile successors pending; gate counts unchanged)

This report summarizes frozen Package F and retained historical evidence. The
authoritative gate register is [`RELEASE_READINESS.md`](RELEASE_READINESS.md);
raw logs, manifests, capture
sets, and historical inventories remain under ignored `.artifacts/` paths.

## Current local verification and successor host preparation — 2026-10-03

One complete `corepack yarn verify` after the coherent Writer/ODS batch passes 1,153 unit tests
across 99 isolated files with zero failures, skips or cancellations, plus the 55-flow dry-run
matrix, engine-free bridge, tooling and package checks. The working-tree boundary
is 350 files, 521,339 packed bytes and
2,491,018 unpacked bytes. The preceding 1,147-test bridge/KDF run retains its
original scope. Frozen Package F and its SBOM retain their original hashes; no
successor RC or mobile runtime acceptance is frozen yet.

A bounded regression reproduced a live SSD-guard defect: a nonzero `df` probe
could exit the monitor before stopping the build. The repaired guard handles
command errors and missing guard-state files, terminates its own process group,
and preserves the 20 GiB floor with an 8 GiB stopping reserve. Current guarded
verification completed on the expected SSD volume without a probe/space failure.
The September interruptions remain preserved historical evidence.

The first October full run found lifecycle marker logging in two production
Office sources. Production tracing and trace IPC fields were removed, and the
original numeric markers are retained in an excluded diagnostic patch. All 13
focused logging/lifecycle/helper tests pass; the patch reproduces the original
three instrumented sources. Its helper restricts application to isolated
diagnostic consumers, checks with zero fuzz, and rejects the differing frozen F
timeout source. Existing staged F diagnostics retain their original scope.

A fresh pinned-source host preparation passed under the repaired guard,
including equality with tree `12023e2a7a65788e055dacf32ff35d1cb25a0158` and fresh
out-of-tree configuration. Linked host Curl 8.21.0 passes load/entry-point checks
with no unresolved internal Curl symbols. The approved cached command limit is
restricted to Curl; five other host dependencies were repaired using normal
kernel probes, not cached overrides. Missing Fontconfig host packaging was then
resolved with the upstream package targets.

The genuine linked shared-budget suite passes 53/53 cases and SOT passes 23/23.
ZIP initially ran 24 cases with one missing `TempFile` service-context error.
Registering `unotools/util/utl` in the ZIP test makefile fixes the focused case and
the full suite passes 24/24. The failed run is preserved. At that stage, the sole test-build
declaration changed the ordered iOS source tree to
`0f7a54a06f501ca6817385ab9dd28f97e573c98d` and Android to
`21ab80505747e7216dc64f11233f01b8cede8d0c`; no functional engine or fixture source
changed. Prior source bundles and baseline-specific test evidence remain intact.

Calc test linkage was repaired using upstream-style private core/filter objects
and bundled fonts, without adding production exports. The genuine suite then
ran 25 cases with three failures: duplicate/packed cell admission rejected early,
and encrypted XLS reported ten live-cell charges for five actual cells. The
importer precheck and canonical cell-store path both charged the same cells.
The functional fix removes charging from the importer precheck and preserves
canonical, pre-mutation scalar/range admission. All three affected cases and
the complete 25-case suite now pass with unchanged exact/one-over assertions.
The failed runs remain retained. This private-object proof does not establish
the shared COKit ABI or release-device acceptance.

Current fully attested ordered source identities include the KDF/ODF/ODS
corrections, shared Writer input-owner restoration and strengthened regressions:
iOS `d616c68e86df79094d2bb10abf7518de0bcb8c5f` and Android
`22f06f84841aebe63f4d2d2c72a9ea24cf9c7375`; patch `0016` SHA-256 is
`81a2225a4656d5ee92fc3823d1ec77c8fc2c3c2f2c861472e7cae7931b949561`
(1,052,973 bytes; 123 unique source paths). The entire isolated
iOS host source matches the final ordered stack. Earlier d83/ead910/45f5 and
f40/eb50731/7b8bca4 source identities and their evidence remain historical. Repository
fixtures and the encrypted-XLS producer remain unchanged. Generated ciphertext
has random document IDs/salts and therefore different cross-run hashes; each
import asserts that its own original ciphertext is unchanged.

ODF tests exposed a genuine transport defect: the storage factory dropped the
private budget property. Even an actual `content.xml` read recorded no expanded
work. One-property forwarding fixes the four genuine ODF cases, retaining the
accounting assertion and adding a valid one-byte rejection ceiling. Original
fixtures and failed attempts are preserved. All 19 focused repository contracts
pass. The first full verification failed at a stale 108-file inventory assertion;
the exact expected count is now 109 with factory-path and uniqueness assertions.
Full verification after that test-only reconciliation passes 1,143/1,143 tests
in 99 files and all downstream checks. The failed attempt remains retained.

The unsigned host runtime closure completed with empty signing/provisioning
identities and its bootstrap resources present. Both the upstream XLSX control
and required budgeted post-import spill now pass with unchanged assertions.
The earlier loading failures remain preserved; the successful changed setup
does not isolate their exact cause. Genuine COKit password isolation passes
all twelve same/different-URL checks, and encrypted XLS/XLSX admission and
cell-limit rejection pass for both fixtures. These are host proofs only.

The bounded Agile experiment first exposed a separate bridge compatibility
defect: compound preflight treated minimum FAT coverage as a maximum, rejecting
the pinned valid MSO2013 encrypted DOCX. The bridge now accepts surplus FAT
sectors while retaining only physical-sector entries and validating every
table, padding, chain, ownership and DRM boundary. Thirty-five structural
cases, fourteen existing Office preflight fixtures, all six upstream encrypted
PPT/PPS fixtures and 21 focused repository contracts pass. A test-setup failure
is retained; the unchanged final deadline control again uses a valid source.

After that correction, the actual public Agile baseline opens and finds its
expected text. The negative control returns exact `processingTimeout` after
12,487.431 ms against the predeclared 1,000 ms cap plus 250 ms scheduling grace.
The first pre-baseline failure and second late-return result are both retained,
with unchanged input hashes. The actual runtime and four typed exports load
with `RTLD_NOW`, and no concurrent heavy task was present in the recorded
preflight. This is a demonstrated late host return, not device performance
acceptance or general worst-case proof. Explicit owned-budget propagation now
retains the same original policy through the encryption service, both Agile
derivations, Standard iterations and hash iterations. Genuine hash tests pass
56/56 and crypto tests pass 10/10. The first crypto run's AES-192 compatibility
failure occurred before any budgeted call: the upstream encryption-only helper
supplied an unpadded 24-byte key. The test now independently wraps a valid padded
key and checks exact expected HMAC recovery with fresh, plaintext-empty legacy
and budgeted consumers. No production encryption logic changed. Failed runtime
and compile-only attempts remain preserved; this test is key/HMAC-value recovery,
not an AES-192 document payload/integrity proof.

Final bounded attempt 3 opens the same valid upstream Writer baseline and finds
its expected text, then returns exact `processingTimeout` in 1,000.725 ms within
the unchanged 1,000 + 250 ms criterion. Actual rebuilt KDF dependencies are bound
in the evidence; all 64 relevant old public host exports remain present. This
closes the focused late-host finding, not general worst-case, deterministic
second-pass interruption, mobile ABI or device-performance acceptance. There is
no attempt 4. At that preceding stage, all 27 targeted repository contracts and
complete verification pass. The retained pre-ODF-correction host Office matrix passed DOC and DOCX, then
stopped on ODT with typed import failure. Direct COKit controls open ODT
without a budget, but both default and finite-budget loads fail with typed
`InputOutput`. A genuine Sfx storage-before-`IsStorage` regression reproduces
the blanket cached-storage policy rejection (one case, expected failure).
The two-file correction authenticates the original shared policy and exact weak
storage identity, including descriptor replacement/removal, terminal/error
priority, trusted inner-package transfer and explicit close cleanup. It rejects
the legacy unbudgeted version-extraction path. All 29 focused repository
contracts and all nine genuine Sfx cases pass. The unchanged one-byte expansion
ceiling now fails during version-list package inspection at storage acquisition;
the test requires exact `IOException` and `ExpandedBytes`, rather than waiting
for a later member read. The earlier eight-of-nine run and invalid-selector
setup failure remain preserved. All eight relevant old host Sfx exports remain.
All six fresh ordinary/default/finite-budgeted DOCX/ODT controls pass with
unchanged runtime and fixture identities. A nested-sandbox setup restriction
prevented an earlier control launch; no document executed in that attempt. The
reviewed host-only escalation retains the harness's own no-network and
owner-home-write sandbox. The retained pre-ODS-correction matrix passes DOC/DOCX/ODT/RTF,
then terminates during ODS loading: an uncaught UNO exception in noexcept
document teardown masks the original load failure. Complete logs and all
runtime-library identities remain retained; no lifecycle result is claimed.
That matrix does not establish a final source freeze. Hidden setters and the wholesome encrypted-inner
transition have source review only, not dedicated runtime acceptance.
The failed matrix and all control outputs remain retained. Affected native
rebuilds, consumer/device binding and external approvals remain required; old
native binaries and source-specific results are not relabelled current.
The excluded host-harness change preserves inherited `HOME`, retains
temporary profile/cache paths and denies owner-home writes. Its four sandbox
boundary probes and the earlier combined full verification pass. The host tests
reuse the genuine full service registry; no heavy workloads run concurrently. No device
has been used and no release gate is promoted.

The ODS failure was a genuine sequential-component lifetime conflict: the first
component sealed the original policy before later components could attach it.
One existing Calc import owner now spans the complete load and postprocessing.
Cleanup uses a hidden, non-creating cached-storage identity peek instead of
authenticated storage acquisition in a noexcept destructor. Three genuine
shared-service Calc cases and three fresh ordinary/default/finite-budgeted ODS
controls pass, including exact retained quota and low-LiveCells rejection.

A stronger real Writer model teardown regression then exposed retained storage
and policy owners in the module-singleton Reader. A per-call scope guard restores
all five original input owners on normal, early-failure and exception exits.
All ten genuine Sfx cases pass, including immediate weak-owner release in five
teardown conditions without event pumping. Five instrumented real SwReader
orchestration cases and the unchanged genuine DOC RC4 budget case pass 6/6;
same-reader recursion, independent readers, direct input, setup failure and
read exceptions preserve identities, counters, resource limits and first outcome.
The instrumented Reader is not XML parser/model proof. Its first setup run
failed five cases because the focused test registry lacked the ODT revision-list
service; adding the existing xmloff component fixes setup without weakening
production checks or assertions. All earlier runtime and compile-only failures
remain preserved. Twenty-eight final targeted repository contracts pass.

The changed-runtime final host matrix passes 38 renderer fixtures, 150
Writer/Calc/Impress open-render-close cycles, 12 password-isolation checks and
six external encrypted PPT/PPS cases. All actual library/source/metadata
bindings are identical before and after. Original fixture hashes remain valid.
The deny-network sandbox prevents successful access; it does not prove zero
attempted sockets. This is host evidence, not exact-RC mobile/security/performance
acceptance. Fresh corresponding source, affected native successors and
consumer/device binding are next; the 42 gate states and external holds do not change.

Evidence: `.artifacts/repository-hygiene/current/verify-writer-owner-20261003-h.log`
and `.artifacts/engine-linked-host-successor-20261002-a`; the concise current
checkpoint records exact hashes, attempt scopes and remaining actions.

## Historical successor preflight and verification hold — 2026-09-25

The current uncommitted source is newer than the 21 September parser snapshot
described below. Successor patches `0016` (document/import/viewer hardening) and
`0017` (fontconfig host-tool compatibility) now form part of the checked iOS
device/Simulator and Android source orders. Clean source-stack application,
metadata attestation, and corresponding-source-bundle checks pass. The
working-tree npm boundary passes at 350 files, 521,245 packed bytes and
2,493,654 unpacked bytes. These are **prebuild checks**, not a frozen successor
package, linked engine regression, native runtime, clean consumer, or device
acceptance result. The frozen 354-file Package F archive and core SBOM retain
their original hashes; historical Candidate P and its sealed evidence are not
relabeled as the current source.

The disposable signing-test fixture passed 14/14 outside the sandbox under
test-only approval; nothing was production-signed. An isolated Android
integrated-evidence test passed 3/3, but two attempted full `corepack yarn
verify` runs ended without a reported test assertion and **do not count as a
full-suite pass**. During the second attempt macOS recorded the external SSD's
USB/APFS disk disappearing at 15:15:53 BST and remounting shortly afterward.
The first interruption remains unexplained. Write-heavy build and full-suite
work is paused pending a stable SSD connection; the older retained Calc host
workdir also uses Curl 8.14.1 and cannot prove the successor source, which pins
8.21.0. No new engine ABI, device matrix, gate pass, commit, push, or publication
is claimed. The concise current handoff is
`.artifacts/repository-hygiene/current/RELEASE_STATE_CURRENT.json`; complete
interrupted logs are beside it as `verify-successor-patch-stack-20260925-{a,b}.log`.

## Historical working-source parser fix and reader prerequisite — 2026-09-21

The working source now differs from frozen F in four npm-included files.
A pre-existing dangling `string_view` in structured table-column parsing is
fixed. A synchronous, non-owning reader overload shares the existing container
preflight and rejects invalid ranges, incomplete reads and callback failures.
It is preparation for authenticated engine streams, not implemented encrypted
import-budget enforcement. Callback work and decryption allocations still need
their own bounds before the reader is exposed.

Ordinary and optimized UBSan native suites pass, including file/reader parity,
fault injection, deadline, FIFO and structured-reference regressions. One full
verification passes 1,007 tests across 87 files with zero failures. The package
boundary check passes at 354 files, 524,126 packed bytes and 2,508,272 unpacked
bytes against the unchanged 512 KiB ceiling. Build-history paragraphs below
were moved verbatim out of the npm-included guide to retain that ceiling.

Evidence: `.artifacts/preflight-stream-reader-20260921-c/outcome.json`.
The original optimized assertion failure, a misregistered pre-fix probe and
the first over-limit package check remain preserved, not relabeled as passes.
F's archive, SBOM, inventory and sealed manifest remain unchanged. No successor
RC is frozen, no engine is rebuilt and no device acceptance is claimed for this
source. Complete the engine/import policy before new package/SBOM, affected
consumer and exact-RC device binding. COR-05 and SEC-05 remain unresolved.

## Historical engine integration record

The following build-history narrative was relocated verbatim from the
consumer engine guide to preserve the npm size ceiling. It is historical
context, not an update to gate states or exact-current runtime acceptance.

The cross-platform bridge and platform tile providers are implemented, and
prior pinned arm64 runtimes passed the full Android and iOS physical-device
fixture matrices. Android compatibility identity
`2dfb255c110f2ed21b40e7c82750555752cc996f39d89154776f7bb700693da1`
supersedes that Android runtime evidence. Fresh r27b builds now pass for
`arm64-v8a`, `armeabi-v7a`, `x86_64`, and `x86`; two deterministic merges of
the same verified inputs are byte-identical across 2,008 files and 56 native
libraries, with runtime-tree SHA-256
`954128e6c1d8c381a334285ddeeeed8697f9079085c282209a1876d3098e6c57`
and exact-file SBOM SHA-256
`9d3f779ffc161056e8d0e8f73fff7956616da7c8fdaaefa287e6d98824f9137c`.
Earlier Android results below remain historical unless explicitly rebound to
this identity. This still does **not** make the target formats
production-supported: the native candidates are not public, and the remaining
distribution, legal, security, accessibility, performance, and lifecycle gates
are tracked in `docs/RELEASE_READINESS.md`.

The pinned arm64 iOS engine has completed a fresh local Xcode 26.0.1 build,
security attestation, zero-unattributed-input source-link reconciliation,
runtime assembly, CocoaPods integration, generic device Release link, and the
complete physical iPhone fixture matrix. The following Android paragraph is
retained as explicitly historical device and regression evidence: the earlier
pinned arm64 engine completed a Linux/amd64 container build hosted on macOS
with its data on the external SSD, followed by full Release matrices on the
project-owned emulator and physical Pixel 7a. That historical build used NDK 29,
SDK/build-tools 36, JDK 17, and Node 22.22.1; its relocatable runtime contains
1,959 files, has runtime-tree SHA-256
`d3e9111d32cd52a68e15bce1cc59c348668b6e83536ea6742fc3f2e68845b012`,
includes a CycloneDX sidecar, and independently passes the 16 KB ELF gate for
all 14 arm64 libraries. The isolated builder previously completed all four
Android ABIs at NDK 29 and cumulative compatibility patch
`05cde9ed8ec564592b949dc4ace0f4782d25c2004945a249d9d08dba5a93dde5`.
Their verified merge contains 2,008 files and 56 native libraries, with four
embedded source-link SBOMs and runtime-tree SHA-256
`95211c0fa01d679a96227beb1c67147676e0dfc5807e1aa6af27fe3000894ae2`.
Those artifacts are superseded by the current offline-feature and source-path
hardening identity and are retained only as historical evidence. Exact rebuilt
binary-package physical-device reruns remain open.

## Cache integration fix and frozen Package F — 2026-09-15

A deterministic JVM regression compiling the actual production text-view code
reproduced late cache insertion after both close and purge. A shared-lock fix now
passes the same two schedules with zero stale entries, no stale callback updates,
and successful fresh-generation loading after purge. Three source-contract checks
also pass. The JVM fixture uses platform stubs: it is not Android device or memory
performance acceptance. Evidence: `.artifacts/paged-text-cache-race-20260915-a`.

This is a genuine integration-change exception to the freeze. Only
`PagedTextView.kt` changes within the npm payload. Full verification passes 992
tests across 85 files with zero failures. The new 354-file archive and its SBOM
are frozen; 353 extracted files remain byte-identical to E. Final RC consolidation
and remaining downstream binding are required. DIST-09 and CI-01 are
PARTIAL pending F-specific cached builds and hosted CI, not inherited E passes.
The historical E sealed evidence remains unchanged; LibreOffice,
NDK and other native-runtime identities do not need rebuilding for this fix.
The canonical PSS/RSS growth cause remains unresolved.

| Artifact                         |   Bytes | SHA-256                                                            |
| -------------------------------- | ------: | ------------------------------------------------------------------ |
| Package F npm archive, 354 files | 524,084 | `0168f05c1d52b0517ada9ca5ee1d339ff61d8b2d5374962fd12efdadc5f61d8c` |
| Package F CycloneDX SBOM         |  10,844 | `4e480f2cc675e1faa9b2329a7b366f312f359190de01a68848f03c9faafffd06` |

The one-pack result and exact extracted inventory are retained under
`.artifacts/package-cache-fix-f-20260915-a/frozen`. The archive is 204 bytes below
the unchanged 512 KiB limit; separate pack reproducibility is not claimed.
Historical consumer/device evidence below keeps its original candidate scope.
The new F proof is separately identified; no release or publication approval is implied.

## Exact Package F Yarn/RN 0.82 Android consumer — 2026-09-15

The isolated Yarn 4.11.0/RN 0.82.1 consumer passes exact-F installation and a
subsequent network-disabled immutable lock/cache check. All 354 installed files
match before and after compilation; 836 generated Android files are counted
separately. The lockfile changes only NFV's E-to-F binding, with no transitive
dependency changes. An initial cache-naming configuration failure is retained;
the successful retry uses the existing copied cache without downloads.

The unsigned, offline four-ABI build passes in 6m50s with all 223 tasks executed.
Both outputs pass manifest checks, R8/name-bound JNI, fixture-name exclusion,
packaged-source binding, and strict r27b composite C++ runtime verification.
Each contains 112 native libraries across four ABIs. APK ZIP alignment and all
64-bit ELF LOAD alignment checks pass. The actual F AAB manifest is separately
decoded; 12 fields agree with the APK and merged manifest. No engine is rebuilt.

| Unsigned output |         Bytes | SHA-256                                                            |
| --------------- | ------------: | ------------------------------------------------------------------ |
| APK             | 1,382,481,668 | `aa178e17fcf53865af6913314b4ad6f6a015ba1f357063da1af9c0cec16009d6` |
| AAB             |   479,810,445 | `0a4c3768c4d5aa81810df9b4c42110e67a8ae6b3f8163ab8747e37987465426c` |

All 48 focused adapter tests pass, followed by one full verification: 992 tests
across 85 files, zero failures. The 867-record read-only seal independently
replays 2,857,467,476 retained bytes at
`.artifacts/clean-consumer-yarn-rn082-package-f-20260915-a-evidence/sealed-success`,
ledger `140c38ffc8b8a1fd5b1a37bc98f91ce2e32642436c889fa9ee01798c576db139`.
It binds F npm/SBOM, installed/source files, consumer configuration, APK/AAB,
unchanged AAR/Maven artifacts, and four corresponding-source/provenance files.
Manifest AD supplies unchanged native provenance only, not F runtime acceptance.

This is build-only proof. Remaining exact-F consumer/device lanes,
public native resolution, legal/signing/release approval and final RC
consolidation remain pending. Hosted CI run `35005751856` for source
`711818f4…` stopped before any job step because of the account billing/spending
limit; owner action is required, not an unchanged retry. That build-only batch left the gate states at
**5 PASS / 33 PARTIAL / 4 OPEN**.

## Exact Package F npm/RN 0.87 iOS consumer — 2026-09-15

The fresh npm 10.9.4/RN 0.87 consumer installs F offline with lifecycle scripts
disabled. All 354 installed files match the archive; no transitive dependency
changes occur. Four sequential generic builds pass with network operations
denied to build children and production signing disabled. Static checks cover
architectures, linkage, resources, notices and unsigned-device/ad-hoc-Simulator
status. Release bundles are present; Debug explicitly skips JS bundling.

| Configuration | SDK             | App files | Principal SHA-256 prefix |
| ------------- | --------------- | --------: | ------------------------ |
| Release       | iphoneos        |     2,329 | `d6da23fa…`              |
| Release       | iphonesimulator |     2,351 | `e2a20b37…`              |
| Debug         | iphoneos        |     2,331 | `cc3fd051…`              |
| Debug         | iphonesimulator |     2,352 | `52677cbc…`              |

The final host comparison and all 354 package files remain exact within the
recorded generated-code/Hermes-mode boundary. Runtime archive `32525c29…`
and pinned native dependencies are reused unchanged. No engine rebuild,
phone installation, Simulator boot or public dependency-resolution proof occurs.
Simulator engine slices remain explicitly unavailable-engine stubs.

All 59 focused checks and one full verification pass: 992 tests across 85 files,
zero failures. The read-only seal at
`.artifacts/clean-consumer-npm-rn087-package-f-ios-buildonly-20260915-c-evidence/sealed-success`
independently replays 10,232 records / 2,496,798,189 bytes; its ledger is
`3cf047f08ce7029d2bdb3757ee46a51fe59a4a2c8bb9795685e39d75cfb1a095`.
Attempt A's copied symlink-mode failure and B's missing host package-name
metadata failure remain preserved. Successful C adds only excluded test-host
configuration and verifies the actual React Native configuration before compiling.

The additive manifest
`.artifacts/release-evidence-package-f-20260915-a/manifest.json`
is 25,730 bytes, SHA-256
`093c2f4c561ef91771da938ceeb1256b3e0be9ca8a641d538f31c36789ce58da`.
All 66 identity references bind to the Android/iOS seals or their independently
checked replay records. It connects frozen npm/SBOM, consumer outputs,
APK/AAB, Maven/AAR, iOS runtime, corresponding source and provenance.
Historical AD supplies unchanged provenance only; E/K/P evidence is not F
runtime acceptance. That build-only manifest left all 42 gate states unchanged: **5 PASS / 33 PARTIAL /
4 OPEN**. iPhone use and test-only use of the existing development team are
approved. Its development certificate is available, but matching local test-app
and runner profiles were absent at preflight. The owner has now approved creating
or refreshing development profiles for those two test targets only; both profiles
were subsequently provisioned. The fresh physical test host has been staged and its
Pods/autolinking regenerated offline. All 354 F package files match before and
after setup; none of the pre-existing host source files changed. The 89 installed
pods use pinned local Release inputs, with network access denied and writes
restricted to the isolated host/evidence directories. Installed CocoaPods was
used directly; this is not a new Bundler/Gemfile resolution or a clean dependency
installation. The staged LibreOffice runtime matches its pinned archive.
Evidence: `.artifacts/physical-ios-package-f-20260915-a-evidence`.
The fresh Release test build succeeded. Both app and runner pass deep/strict
signature verification with development-only profiles for the approved iPhone.
The first launch was rejected because the developer certificate was not yet
trusted. That historical result records one infrastructure launch failure and
zero fixture tests. The failed result and compiled artifacts remain preserved.
The 2,374-file app tree hashes to
`eb23adb28d4acddf48ebddb31c91c8c1726dd1804f036f2f9fc9983748730edd`;
the 40-file runner tree hashes to
`246a8bd69bbcd2992529ac2c892407bee0275bf4f3e663a7733038dbc74a4c27`.
These are tree-inventory hashes, not packaged archive hashes. Evidence:
`.artifacts/physical-ios-package-f-20260915-a-evidence/physical-attempt-20260921.json`.

Device trust subsequently succeeded. Test-only attempt B stopped before any
fixture when authentication was accidentally cancelled; the owner explicitly
requested a fresh attempt C. No build, provisioning or signing was repeated.
C ran all 11 method groups: 10 passed, one failed, with 38/40 fixture completion
markers. The failed Unicode-encrypted PPSX check had actually entered
`fixture://presentation-unicode-password.ppsxa`. Its retained UI snapshot and
recording show `FILE_NOT_FOUND`, not a password/engine failure. The source of the
extra character is undetermined; the subsequent Unicode-encrypted ODP case was
not reached. The full-matrix completion guard correctly failed.

All 40 device source fixtures match their manifest hashes. All 354 package files,
the app and runner trees, and historical bindings remain unchanged. C's sealed
packet contains 729 files / 150,296,607 bytes, with manifest SHA-256
`8d6a7cf782f5db6dc9f28a4c864e72392d9e4c3f0f3acdd70d930a8f15617eec` at
`.artifacts/physical-ios-package-f-testonly-20260921-c/evidence-manifest.json`.
The excluded XCTest hardening now passes six targeted controls, full iOS SDK
typechecking and one full verification (1,005 tests / 87 files, zero failures).
The frozen package still matches all 354 files. Evidence:
`.artifacts/ios-uri-entry-20260921-a`. The separate D test host subsequently
passed an offline development build using existing profiles, then the focused
two-fixture proof and full physical matrix. The full run passed 11/11 groups and
40/40 fixtures with zero failures, skips or URI-entry mismatches. All 40 copied
device source files match the original manifest and preserved signed-bundle
baseline. The original exact-40 completion guard, all 354 F package files and
both signed app trees remain unchanged. No independent pre-run device copy was
taken. No engine rebuild, repack or provisioning update was required.

Full evidence: `.artifacts/physical-ios-package-f-20260921-d-full`.
Its outcome is 28,239 bytes, SHA-256
`cc4954e4465411aa13d62b824b9ca41eb4c78dc2445f8aa05755b3cce7b16d2c`;
its seal is 48,646 bytes, SHA-256
`9056e63363ca7e77f0eda19bfe7220d9ac932782c0ea2bbc1282c613c671aa62`.
The D app tree hashes to `23ebc411a9d70b308a4f7b84c580abff1f8cb20d25fed57b1ca39679717749f0`;
the runner tree hashes to `b21c3cad4c56a7f8a1aa9e76a31aaf2244b636dced3e3b1b470fb2a59a327f28`.
These are inventory hashes, not archive hashes. Only COR-02 moves to PASS;
the current total is **6 PASS / 32 PARTIAL / 4 OPEN (36 unresolved gates)**.
Failed C is not relabelled as passing. No standalone offline-network, broader
security, accessibility, performance or release approval is claimed.

The current additive HOLD manifest is
`.artifacts/release-evidence-package-f-ios-20260921-d/manifest.json`,
31,498 bytes, SHA-256
`3a11630dd65a648fef5615b96be5df5380a3622f4b0e1c47f40772a300f14a36`.
It binds the D physical proof and retains the previous manifest's unchanged
consumer, npm/SBOM, native/Maven, corresponding-source and provenance identities.
Those older bindings retain their original verification scope; no blanket fresh
rebuild or re-execution is claimed. Final release consolidation remains required.

The excluded iOS test runner now defaults to existing-profile-only signing,
requires explicit opt-in for provisioning updates, handles empty optional arrays
on macOS Bash, and retains build outputs. Seven focused regressions pass, plus
ten related lifecycle checks. One full verification passed 999 tests across 86
files with zero failures. Package/native identities and gate states are unchanged;
test-host preparation is not physical runtime acceptance.

## Historical Package E and unchanged native identities

| Artifact                        |       Bytes | SHA-256                                                            | State                                                                       |
| ------------------------------- | ----------: | ------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| npm package, 354 files          |     523,975 | `81d6359e11970a172dc68ca4cb582727c0ac2377a68fc7404547bc86860c3682` | Frozen Package E; reproducible local pack; 313 bytes local headroom         |
| Core CycloneDX SBOM             |      10,844 | `28208a42a4264fb39d075f4a209e491ab68ac2e24b53f8e7a31410f477811ed2` | Frozen and Package E-bound                                                  |
| Android LibreOffice AAR         | 444,325,053 | `ece87a692c22646c3020598664107a32ddfe21272327ae59f23257059e73424c` | `io.github.bowlerr`; four ABIs; API 24; NDK 27.1.12297006                   |
| Android Pdfium AAR              |  12,448,019 | `24539184a898162e50f0f2b5f433b1a5ba43ad4f2a0c76924d01a0571356f625` | Locally staged only                                                         |
| Android exact-file runtime SBOM |   2,303,474 | `9d3f779ffc161056e8d0e8f73fff7956616da7c8fdaaefa287e6d98824f9137c` | Four-ABI runtime-bound                                                      |
| iOS LibreOffice runtime archive | 244,179,244 | `32525c29898f1b802d0eb13ebdfe079d40dd2636f5b032f8203c5f303713884c` | `Bowlerr` bundle identity; arm64 engine; Simulator unavailable-engine stubs |
| Corresponding-source archive    | 499,816,167 | `08fb22a423c2293540e7c3a05a934ff3e150d1d9bb838522d40ac7d1f2347b84` | Local, immutable source offer input                                         |

The inherited HOLD Manifest AC `ebef589a…` is retained at
`.artifacts/release-evidence-bowlerr-identity-20260907-ac`. It preserves
immutable Manifest AB `81bc50f0…`, Manifest AA `a32c41fc…`, and Manifest Z
`6eb1fced…`, which bind Package E, its SBOM, the unchanged
Maven/AAR/source/provenance set, exact RN 0.87 Android AAB/APK, four unsigned iOS
build-only configurations, and all prior exact-current and historical evidence.
Manifest AC adds the exact Package E 354-file arm64 fixture host APK `40de78f7…`,
its 17-file ledger `7ff045b2…`, the Pixel 7a Writer/Calc 100-cycle result
`5cc06a39…`, and the exact-single-package Writer/Calc/Impress 150-cycle additive
result `9521852e…`. Its 23-artifact manifest ledger is `88cbd295…` and its root
ledger is `8bdf1fdf…`. All earlier manifests, mixed-identity summaries, and
failed attempts remain immutable history; Candidate P is not relabelled as the
fresh r27b runtime. Manifest AC grants no release, signing, upload, or
publication authority.

The historical Package E additive HOLD Manifest AD `46fa3d84…` is retained at
`.artifacts/release-evidence-bowlerr-identity-20260908-ad`. It preserves AC and
the inherited native/Maven/source/provenance references, adding cached AAB/APK
proof C with default settings and exact-source core CI at `4ec7238e…`.
Seventeen small references, the frozen npm/SBOM bytes and ten committed source
files pass bounded verification; its six-file root ledger is `3c23a171…`.
The new consumer outputs remain byte-identical to the explicitly reused static
evidence. This is not a full predecessor binary replay or new device acceptance.
AD retains HOLD, 7 PASS / 31 PARTIAL / 4 OPEN, and every approval boundary.

## Exact Package E Yarn/RN 0.82 Android consumer — 2026-09-15

A source-only isolated React Native 0.82.1 consumer installs frozen Package E
with Yarn 4.11.0. All 354 installed files match before and after the build;
836 generated Android files are counted separately. Only the intended Package
A-to-E descriptor, resolution and checksum changed in the copied lockfile.
The subsequent network-disabled immutable lock/cache installation check passes.

Public dependency hydration is recorded separately from the offline build.
An initial offline attempt stopped before app compilation because release-lint
was uncached; a tool-hydration attempt then exposed an ambiguous Java variant.
Both failures are retained. Explicit desktop-Java tool resolution and the pinned
native packaging CLI complete the cache; the separate offline build passes in
7m13s, with 213 executed and ten up-to-date tasks. No engine is rebuilt.

| Unsigned output |         Bytes | SHA-256                                                            |
| --------------- | ------------: | ------------------------------------------------------------------ |
| APK             | 1,382,481,668 | `3e1c855308bfbd6936dc2b5040b479eb71d89233fde18f837544382822c7d2e9` |
| AAB             |   479,809,771 | `616af4a503f18fe31fc0a614d821ac2664d94cf1a76fb7bd11a3552386c8b1c6` |

Both outputs pass declared-fixture filename exclusion, R8/name-bound JNI,
packaged Hermes/source binding and strict r27b composite verification across
four ABIs. The APK passes ZIP alignment for 112 native libraries and ELF LOAD
alignment for all 56 64-bit libraries. The merged and actual APK manifests pass
offline checks. A separate bundletool audit now decodes the exact AAB manifest
and passes the existing offline validator. Twelve package, SDK, application and
permission/service-count fields match both the APK and merged manifest; all
five related validator tests pass. The 19-record static addendum is retained at
`.artifacts/aab-manifest-yarn-rn082-package-e-20260915-a/sealed-success`,
ledger `00e3e2e1e3a5f995d43f2658c891422fa9c153cc619cb794bd047b743467f554`.
The original 99-record proof and its historical decoding limitation are
preserved unchanged. No build, device or signing operation was repeated.
Unsigned status is verified for both outputs. Tooling peer warnings concern
unchanged template development dependencies, not NFV's required peers.

The 99-record proof is retained at
`.artifacts/clean-consumer-yarn-rn082-package-e-20260915-a-evidence/sealed-success`,
ledger `31b33ee1080e795f575845562132f5324dc84ba16e4d90cb12ada493785ce584`.
It binds the frozen npm/SBOM and private local Maven artifacts, inheriting
unchanged source/provenance references from Manifest AD. This is build-only
evidence, not public native resolution, physical-device acceptance, a full
package-manager/platform matrix, or release approval. Gate states are unchanged.

## Latest bounded Android result — 2026-09-15

The fresh exit-diagnostics C run passed all seven DOC/DOCX checks: ordinary
render/search, standard and Unicode passwords, and fixture-source integrity.
All seven reports have zero failures, errors or skips. Five Maestro flows
passed on their first attempt; two Unicode flows use separate instrumentation.
Nine screenshots and 16 flow-evidence files are retained. Two inspected Word
screenshots visibly show the documents and highlighted search results; neither
complete raster fidelity nor the earlier black PDF-capture issue is resolved.
Exact installed APK/helper hashes, frozen npm identity, six unchanged fixture
sources and 16 pre/post tooling-source bindings passed.

The inner result is PASSED, but the overall run is **FAILED / exit 74**:
USB-only cleanup did not observe the device return. The original 57-record
outer seal and 78-record inner seal independently replay. They must remain
unchanged. Additive recovery now verifies USB-only/offline state without any
device-setting changes and archives three exact-owner stale locks recoverably.
No passed document checks were repeated. Its 11-record seal independently
replays at `.artifacts/android-docx-exit-v2-20260915-c-cleanup-recovery`, ledger
`604536be1296c230b6cbc6b719df053d981931340ae8615c9614777fd91b3b26`.
The eight-record dispatch audit is retained at
`.artifacts/android-docx-exit-v2-20260915-c-dispatch`, ledger
`89911777caa1115fecb0477bd7d4a89a7dcc1a43578face5e762ef5d2f465352`.
Live connection and retained-lock status belong in the primary checkpoint.

Four new worker signal-9 exit records appear across the successful standard-password
flows' before/after snapshots; different workers survived successful rendering.
The ten-file frozen-source audit supports intentional failed-open service
teardown as a compatible explanation, not proven kill initiation or PID-to-request
attribution. Timezone conversion alone demonstrably fails to align the host and
device clocks. The bounded snapshots do not cover every intermediate worker's
crash buffer and cannot establish complete crash-free execution. The three-record
audit is `.artifacts/android-password-exit-attribution-20260915-c`, ledger
`c0742ad35a28df27fac7dbd195143eed907dd7a4db542f0027dc5ef50b928835`.

Historical DOCX timeouts and failed/interrupted memory runs remain unresolved.
The owner permits preserved historical findings with prospective acceptance,
without waiving new failures or relaxing thresholds, and explicitly requires
no fresh document proof for confirmed USB-only interruptions. Completed, saved
assertions retain their scope. Missing kill attribution alone does not justify
repeating successful password flows; any new test must address a distinct
product failure or required missing acceptance case. The primary checkpoint
holds the deduplicated actionable backlog and decision dependencies.
No gate is promoted, no artifact is repacked or rebuilt, and no signing or
publication approval is implied by this documentation-only refresh.

## Collector reliability correction — 2026-09-15

The excluded retained-memory collector now preserves the original collection or
storage error if saving its failure report also fails. Four regression tests
cover error masking, complete collection with the real evidence writer, and
early/final destination loss without a false complete seal. Focused verification
passed 97 tests; the single full verification passed 923 tests across 83 files,
with zero failures. Logs and source-bound results are retained at
`.artifacts/memory-collector-error-preservation-20260915-a/sealed-success`.

This is a test-tooling correction, not a product memory-growth fix or proof of
the historical SSD failure cause. No device tests were repeated. All 354 frozen
package payloads, npm/SBOM identities and gate states remain unchanged; no engine
or consumer rebuild is required.

## Six-cycle diagnostic tooling — 2026-09-15

A separate, fixed six-cycle text ownership protocol and isolated host overlay
were prepared to investigate unresolved memory growth. This is not a USB recovery
retest or a shortened acceptance run: the existing 55-cycle protocol and all
memory thresholds remain unchanged. The collector now rejects a terminal
acknowledgement with a different process identity before saving it. Two failing
regressions demonstrated that tooling gap before the correction; they do not
establish that it caused an earlier device failure.

The one-shot completion helper checks the six durable sample/acknowledgement
pairs and final result, requires journal and post-run identity verification,
and attempts one terminal seal. Reporting failures cannot change its outcome.
Device dispatch, cancellation/draining and heap-capture eligibility remain
separate guards; a successful short diagnostic cannot grant release acceptance.

Focused verification passed 230 tests. Full verification passed 989 tests across
84 files, with zero failures or skips. The earlier sandbox run failed while a
test generated a disposable synthetic signing key; its logs remain preserved.
The unchanged scoped test and full suite passed with approved host permissions.
This supports an environment-related explanation, but the original test did not
retain enough diagnostics to establish the cause. No production signing occurred.

The tooling batch is retained at
`.artifacts/ownership-six-cycle-20260915-a/sealed-success`. All 354 frozen npm
payloads, npm/SBOM hashes and 42 gate states remain unchanged. No device run or
diagnostic APK build is claimed by this tooling batch. A subsequent isolated
diagnostic APK build and static binding are retained separately at
`.artifacts/ownership-six-cycle-20260915-a/sealed-diagnostic-apk` (32 records,
ledger `f5ff20fbf0aa872ddf75f7bbdcb73162f4ad1c37ec79b97e076275b9106a12b5`).
The separately registered Pixel run subsequently completed all six cycles,
with six durable sample/acknowledgement pairs, 31 journal records and unchanged
process/APK identity. Its 269-record seal (`ad90eac6…`) independently replays.
Two separately approved managed heaps then completed and passed independent
1,186-record capture replay (`a0e766ed…`). The capture's successful outer return
was verified; neither the run nor the captures may be retried.

In each heap, all six detached `NitroViewerLayout` instances have a reported
strong path from `JNI_GLOBAL` through `HybridNitroFileViewer.container`; all six
detached `PagedTextView` instances follow through `ViewGroup.mChildren[0]`.
All targets are represented and all three live positive controls have paths.
The analyzer matches its retained nine-file checksum inventory and eight prior
control dependencies. This establishes a managed retaining path, not the native
owner behind the JNI reference, Hermes/GC completion, or the cause of canonical
PSS/RSS growth. No memory-growth fix or gate promotion is claimed.
Exact hashes and evidence paths are in the primary checkpoint's
`activeWork.currentPairedCapture`; local analyses are under
`.artifacts/ownership-six-root-analysis-20260915-a`. Engines and frozen Package E
are unchanged, and the completed DOC/DOCX checks were not repeated.

Further offline field inspection of those same two heaps found all six retained
text adapters closed, with logically empty page caches and pending-page maps.
Their readers were closed and file descriptors invalid. Each document retained
306 page offsets (2,448 element bytes); the six distinct arrays total 14,688
element bytes per snapshot. RecyclerView adapters were null, with no children,
cached views or attached scrap. This does not account for backing-array contents,
all holder references, native allocations or the complete retained subgraph.
It does not support large retained page contents as the memory-growth explanation
in these snapshots. Evidence: `.artifacts/closed-text-payload-20260915-a`.
No additional device run, product fix, package change or gate promotion occurred.

The next bounded inspection covers physical backing slots and detached callback
queues in those same historical heaps. Each has zero exact PageHolder instances,
six empty recycling-pool buckets and six empty viewer callback queues. All 450
inspected backing-array slots per snapshot contain no child or holder reference.
The analyzer checks unique class definitions and independently binds each heap's
target identities to its earlier root analysis. Twenty-eight focused checks and
two negative CLI checks pass; no heap was retried. This rules out the inspected
pool/holder routes in those snapshots without establishing native ownership,
canonical memory-growth cause or exact-F acceptance. Evidence:
`.artifacts/rendered-text-payload-20260915-a`; all gate states are unchanged.

Local preparation for the next ownership discriminator passes 16 synthetic C++
controls with UBSan, 30 source-adapter/protocol checks and a two-library host
readout probe. The counters distinguish lifetime envelopes, callback submission,
actual invocation and closure destruction; they do not identify shared-pointer
owners or explain memory growth. Five Android arm64 syntax checks also pass with
the existing NDK and real dependency headers; APK linking, Kotlin/runtime loading
and the fresh paired device run remain pending. One full repository verification
passes 999 tests across 86 files. Host ASan startup timeouts and an earlier
log-summary parsing failure are retained; neither is release acceptance evidence.
No product or native-engine source changed, and no gate is promoted. Evidence:
`.artifacts/native-owner-counters-20260921-a`.

## Exact-current refresh — 2026-09-10

- The approved Pixel 7a diagnostic used an isolated weak-wrapper host based on
  frozen Package E and an isolated ADB server with airplane mode enabled and
  Wi-Fi disabled. It completed 55 cycles and sealed 758 records at
  `.artifacts/weak-target-live-20260910-a/diag_30f9c8c0261341af8a1b288bffb42a2b`.
  The ledger SHA-256 is
  `1453fa8fa99c6a247b7b62efbf2d00a596fcbff8fc1e6f29a475addb2b57feec`.
  The installed APK was `43457d6d…` / 403,922,865 bytes; its registration
  retained the frozen 354-file npm archive `81d6359e…` as an input alongside
  the diagnostic overlay. Post-run seal replay passed. PSS/RSS family and
  lifecycle caps passed, but the conservative no-growth trends failed. This
  remains diagnostic failure evidence, not release acceptance; the growth
  cause remains unestablished and no gate was promoted.
- A fresh APFS-cloned RN 0.87 consumer produced the exact-current offline iOS
  build-only packet at `.artifacts/fresh-ios-buildonly-20260910-a-evidence`.
  Release/Debug `iphoneos` and `iphonesimulator` generic builds all passed,
  the installed package matched all 354 frozen files, no simulator or device
  was used, and no signing/archive/export occurred. The result SHA-256 is
  `b93758c1c2512e4044b440d283ec4d137b2f93d1a653adb5e8c2bc7ac6ce093e`.
- Source-bound Android Kotlin unit coverage is sealed at 98 tests across 25 XML
  suites with zero failures, errors, or skips. This is repository-source
  evidence only and does not replace exact-consumer, device, native-publication,
  security, accessibility, or performance acceptance. The packet is
  `.artifacts/android-source-unit-tests-kotlin-20260910-142933`.
- Source-bound Android `lintRelease` is sealed PASS with Android Lint 9.2.1:
  zero issues, errors, or warnings. The online build-tool resolution packet is
  `.artifacts/android-source-lint-online-20260910-143738`; no package, engine,
  device, signing, or publication identity changed.
- The prospective bounded DOC/DOCX follow-up
  (`physical-usb-coordinator-docx-followup-20260910-d`) sealed and replayed 7/7
  flows, 7 reports, 9 screenshots, and 16 flow-evidence files. Five scoped
  attempt diagnostics passed with no timeout, exact APK/helper/npm bindings
  remained intact, tooling-source and cleanup checks passed, and normal ADB
  was restored. The packet is additive evidence; it does not retrospectively
  explain the two historical F timeouts, so COR-01 remains PARTIAL. Full packet
  paths and ledgers are in the primary checkpoint.
- Three later exact-current `android-release-all` coordinator packets are
  preserved as interrupted evidence only: `e` failed isolated-ADB preflight
  (ledger `5808458f…`), `f` failed before flow execution because a copied
  Maestro wrapper lost its classpath (ledger `ed251e834…`), and `g` reached
  `open-document.pdf` but exhausted five Maestro gRPC transport retries and
  could not reverify USB through the isolated server during cleanup (ledger
  `8f6c230f…`). All input bindings passed; no valid product assertion was
  established. Normal ADB was restored and no app data or device settings were
  changed. These packets do not promote COR-01 or justify a blind 55-flow
  rerun; the primary checkpoint is authoritative for their full paths and
  hashes.
- A subsequent bounded transport smoke made no device mutation and stopped
  before `tcpip`, forwarding, install, or launch because a new isolated ADB
  server could not see the USB device while normal ADB owned it. The isolated
  server was stopped and normal ADB remained healthy. This confirms an ADB
  server-ownership/tooling blocker only; it does not change any release gate.
- The npm-excluded coordinator now has an explicit normal-ADB-owner bridge:
  normal ADB 5037 retains USB ownership, a bounded forward exposes the device
  at `localhost:56001`, and isolated ADB 5041 runs the matrix through that
  endpoint. Its initial local regressions passed (22/22 coordinator, 27/27
  transport recovery, 10/10 lifecycle, plus 7/39/55 dry-run scopes). The first two
  exact-current bridge DOC/DOCX attempts stopped before flow execution
  (connect timeout and forward visibility), while a manual endpoint trace was
  interrupted during USB cleanup. After adding a bounded normal-owner USB
  re-enumeration wait, attempt C stopped at the same forward race and attempt
  E stopped during baseline normalization after the phone remained in
  temporary TCP mode. They are diagnostics only and do not explain or replace
  the two historical Package E DOCX timeouts. On 2026-09-14 the Pixel passed
  USB/unlocked/offline preflight, but ADB logs showed the isolated server
  acquiring USB during the temporary TCP restart. The attempt stopped before
  installation or product assertions; its unverified TCP-zero cleanup seal
  remains immutable. The bridge now disables USB/emulator discovery in
  isolated ADB and Maestro children while preserving the normal owner's USB
  environment. Regression coverage checks those boundaries, including the
  standalone runner. Supplemental recovery B subsequently verified USB-only
  state and quarantined the three dead-owner locks recoverably. Fresh attempt B
  connected the bridge and installed both exact APKs, but Maestro failed in
  `deviceInfo` before product assertions. Its retry omitted the explicit bridge
  reconnect; cleanup then tried the lost endpoint. Both original failure seals
  are preserved; supplemental recovery C restored USB-only state and quarantined
  B's three stale locks. New excluded-tooling fixes explicitly reconnect and
  recheck the pinned identity, and use the normal USB owner for cleanup. Seven
  focused regressions pass. Full verification passed 858 tests across 83 files,
  plus package, fixture, native and 7/39/55 dry-run checks. An unrelated
  active Maestro session may have prevented Android driver initialization:
  the installed 2.5.1 session logic matches the reported
  [cross-platform session defect](https://github.com/mobile-dev-inc/Maestro/issues/3065).
  This is a likely trigger, not a proven product failure. Do not interrupt other
  sessions or treat transport recovery as physical acceptance. A fresh bounded
  DOC/DOCX proof with successful cleanup remains required.
  Guarded attempt D subsequently started with no active Maestro sessions and
  installed both exact APKs, but a new unrelated iOS Maestro process started
  before its first flow. All five attempts failed at `deviceInfo`, before any
  product assertion. The repaired bridge recovered four times; final USB-only
  cleanup and lock release passed. Its inner/outer seals replay (57/52 records),
  and the seven-record launcher packet binds the observed overlap. This confirms
  overlap, not the exact driver-skip branch. A dedicated Maestro test window is
  required before another run; a brief idle gap between other tests is not enough.
  After the earlier job and launcher ended, fresh bridge E completed all seven
  inner flows: ordinary DOC/DOCX render/search, standard-password and Unicode
  password cases, and fixture-source integrity. All five Maestro attempts passed
  first time; seven reports and nine screenshots were retained. Exact installed
  APK/helper, frozen npm, tooling-source and pre/post inputs passed, as did final
  USB-only cleanup and lock release. The 72 read-only host observations recorded
  no iOS overlap. The original outer result is nevertheless FAILED/exit 74:
  its success-log check compared the bridge endpoint to the hardware serial.
  Keep that seal unchanged. The bridge-aware comparison fix and additive evidence
  reconciliation are recorded separately in the checkpoint; this metadata-only
  defect does not justify repeating the seven device flows or promote COR-01.
  The corrected binding function replays the retained proof successfully in an
  additive packet, including a read-only inner copy. Independent review verified
  every ledger entry and all nine screenshots. Four worker `signaled` exit-history
  records remain unattributed; the bounded snapshots exclude Unicode flows and
  cannot establish complete crash-free coverage.
- These refreshes update evidence only. The release remains HOLD at 7 PASS /
  31 PARTIAL / 4 OPEN; physical iOS matrices, broader Android matrices,
  licensing, public native resolution, signing and publication approval remain
  outstanding.

## Completed current and inherited evidence

- The current-gate audit distinguishes historical Package D passes from
  exact-current Package E requirements. COR-01 remains PARTIAL for unexplained
  launch timeouts. CI-01 is now PASS: private run `34169925460` verifies the
  excluded APK-resource verifier source at commit `4ec7238e…`, including the
  exact frozen Package E identity. This promotes only core hosted CI, not
  controlled native reproduction or complete release readiness. DIST-09 remains
  PASS using the sealed Package E cached-offline Android and iOS consumers.
  No historical artifact or result has been changed.
- Package E full Android matrix attempts D/E are sealed transport failures,
  with 26/55 and 34/55 completed XML passes respectively. Both preserve passing
  input pre/post checks, cleanup and lock release; neither is a complete matrix
  pass. Attempt F is now sealed with 55 final passing flows: 46 Maestro and nine
  direct Unicode-password instrumentation cases, 32 canonical screenshots, and
  87 flow-evidence files. Outer, inner and flow ledgers replay 26, 187 and 87
  entries respectively; exact inputs, cleanup and lock release pass. Seven
  retries include two DOCX launch timeouts without a fresh transport diagnosis.
  No concrete assertion mismatch was found, but these two failures remain
  unexplained: COR-01 stays PARTIAL. Outer result `5c65f8bc…` and ledger
  `856917c0…` bind the packet. MTP/data mode is no longer the blocker.
- F pins the inner shell runner, not the matrix JavaScript source. A concurrent
  retained baseline and independent post-run equality check establish a
  supplemental source observation (`bd4e8cc7…`), not a hash recorded by F.
  Subsequent excluded transport-tooling fixes are tested separately and are
  not represented as the code exercised by F.
- Package E `81d6359e…` and SBOM `28208a42…` are frozen. Two local packs are
  byte-identical, all 354 files bind exactly, and the 523,975-byte archive has
  313 bytes of local 512 KiB headroom. Private Ubuntu run `34164931261` records
  the exact same npm hash, 354 files, 523,975 packed bytes and 2,506,798 unpacked
  bytes. Detached-signed owner acceptance remains pending. Package D and Package B
  remain immutable predecessors.
- Fresh exact Package E RN 0.87 Android build-only consumer: all 354 `Bowlerr`
  package files match before and after build; unsigned Release AAB `177a15bc…`
  and APK `d5aad7b9…`
  pass offline manifest, R8/JNI, fixture exclusion, 16 KiB, and strict r27b
  composite checks. No device or signing identity was used.
  The RN 0.87/AGP 9.2.1 consumer used
  `android.enableResourceOptimizations=false`; R8 remained enabled. Default
  resource-optimization verification now has a concrete follow-up: optimization
  executes in 17 seconds, then unsigned APK packaging passes in 37 seconds with
  optimization enabled. APK `3903251e…` is 1,388,109,556 bytes and all 354 package
  files remain unchanged. Manifest, R8/JNI, fixture-sentinel and 16 KiB checks
  pass. The original strict verifier rejects ten case-only shortened `res/`
  pairs before ELF checks. All 112 native libraries, 1,979 assets and the DEX
  payload match the accepted prior APK. The shortening map identifies ordinary
  AppCompat/React Native resources, not conflicting LibreOffice payloads.
  Sealed packets `.artifacts/default-resource-optimization-package-e-20260907-b`
  and `-c` retain the successful tasks and original rejection. A bounded
  APK-resource naming correction now passes 18 targeted tests and independent
  review. Replay of the same APK passes strict r27b verification and explicitly
  reports all ten permitted groups. Generic ZIP/AAB inspection and native
  extraction protections remain strict; resource payloads are not verified by
  the C++ checker. The new replay is retained separately at
  `.artifacts/default-resource-cxx-replay-package-e-20260908-a`.
  The later no-override attempt B failed in the AGP observer before packaging;
  its failure and restored original configuration/outputs remain sealed.
  A configuration-only diagnostic confirms actual AGP 9.2.1 and its true
  default; B had compared a descriptive version label with a bare version.
  New cached proof C removes the override and passes actual unsigned AAB and
  APK packaging, observing default/effective=true and explicitlySet=false in
  both commands. All 354 installed files remain unchanged. AAB `177a15bc…`,
  APK `3903251e…` and R8 mapping `0a4336b0…` match prior verified identities,
  so their static R8/JNI, unsigned, APK 16 KiB and strict r27b evidence is reused
  explicitly, not described as a new verifier run. Additional checks inspect
  the actual packaged AAB manifest and find zero matches for 43 declared fixture
  names across 2,568 AAB and 2,561 APK entries. Name-only checks cannot exclude
  renamed, shortened or embedded fixture content. C's 407-file packet
  `.artifacts/default-resource-no-override-package-e-20260908-c` has ledger
  `4fdde487…` and root verification `9dc06f72…`; original consumer configuration
  is restored and prior outputs are preserved. No native engine was rebuilt
  and no physical device was used. Fresh default installation, public resolution and runtime
  acceptance remain outstanding; DIST-02 remains PARTIAL.
- Fresh exact Package E RN 0.87 Android lifecycle host APK `af79b7fe…` is
  arm64-only, test-only, non-debuggable, has no network permission, includes
  the six performance fixtures, and passes package binding, manifest,
  fixture-exclusion, R8/JNI, 16 KiB, strict r27b, and credential-content checks.
  No native engine was rebuilt.
- Fresh exact Package E RN 0.87 arm64 fixture host APK `40de78f7…` binds all
  354 package files after build and passes the 41-fixture Release static matrix,
  R8/JNI retention, 28/28 16 KiB alignment, strict official r27b composite,
  streamed credential-content scanning, and test-signing checks. Its ledger is
  `7ff045b2…`; no native engine was rebuilt and the host is not a production
  release artifact.
- Fresh exact Package E RN 0.87 offline iOS build-only proof passes Release and
  Debug for generic `iphoneos` and Simulator: four of four builds pass, all 354
  package files match before and after, every app contains the expected runtime
  and notices, and no physical device, booted Simulator, or production signing
  was used. Result `7a8c6b65…` and ledger `d3c96bf5…` replay cleanly.
- Exact Package E physical Pixel/API-36 Impress retained-memory proof passes
  50/50 close-reopen cycles with 50 samples, 50 cache-zero acknowledgements, 50
  fixture cleanups, zero lifecycle errors, zero cleanup failures, and zero
  crash/ANR markers. Final PSS growth is 2,921 KiB and the fitted PSS slope is
  -102.34 KiB/cycle, both within budget. Cleanup restores the exact baseline
  APKs and original device settings. Result `1973e788…` and ledger `0184f965…`
  replay cleanly.
- Exact Package E physical Pixel/API-36 Impress cache-pressure proof warms
  2,766,212 bytes across the tile and presentation-thumbnail caches, then
  reduces both to zero in 45 ms after `TRIM_MEMORY_RUNNING_LOW`, within the
  configured 512 KiB / five-second ceiling. The main process is preserved with
  zero crash/ANR markers; cleanup restores Candidate P, preserves the exact
  fixture APK, stops both packages, and restores device settings. Device ledger
  `0c7c80d8…` and independent replay ledger `13fd3e24…` replay cleanly. This is
  one current mid-range Impress run, so broader renderer/device and
  three-consecutive-run coverage remains pending.
- Exact Package E physical Pixel/API-36 Writer and Calc retained-memory proof
  passes 100/100 close-reopen cycles with 100 cache-zero acknowledgements, 100
  fixture cleanups, zero lifecycle errors, zero cleanup failures, and zero
  crash/ANR markers. Writer finishes with 9,463 KiB PSS growth and a 162.20
  KiB/cycle fitted slope; Calc finishes with 19,691 KiB growth and a 198.46
  KiB/cycle slope. Both remain within the 32 MiB and 1 MiB/cycle budgets, and
  cleanup restores the exact baseline and device settings. Result `5cc06a39…`
  and ledger `38c5810a…` replay cleanly.
- The exact-single-package Office retained-memory summary `9521852e…` combines
  the sealed Package E Writer/Calc packet with the sealed Package E Impress
  packet for 150/150 total cycles on the same lifecycle APK and Pixel build
  identity. It records 150 cache-zero and fixture-cleanup acknowledgements with
  zero errors or crash/ANR markers. Ledger `250083b9…` replays cleanly. This is
  additive evidence from two runs, not a three-consecutive-run benchmark.
- The predecessor exact Package D RN 0.87 arm64 fixture APK `245e4987…` remains
  immutable historical evidence; it is not relabelled as Package E.
- Exact Package D physical Android run F passes all 55/55 Release flows on a
  Pixel 7a running API 36/arm64-v8a. It retains 55 reports, 32 screenshots, and
  87 flow-evidence files and covers 17 ordinary formats; standard and Unicode
  passwords across documents, spreadsheets, and presentations; DOC/DOCX
  render/search; navigation; hidden content; PDF capabilities; source
  replacement/integrity; and theme/reload/cleanup. Package/APK/helper inputs
  match before and after execution. Outer result `05024f24…`, inner result
  `dc81d5c6…`, and their 26/187/87-file ledgers replay with zero failures;
  cleanup restored USB-only mode, TCP port `0`, no forward, and no retained
  lock.
- Predecessor exact Package D RN 0.87 offline iOS build-only proof passes all four
  Release/Debug generic `iphoneos` and Simulator configurations. CocoaPods
  installs 89 pods for 90 declared dependencies with prebuilt React Native
  Core, dependencies, and Hermes, no source fallback, and only six loopback
  HEAD requests. All 354 package files match, every app contains 2,228 exact
  runtime files and four redistribution notices, device products are unsigned,
  Simulator products have no authority or team, and no physical device or
  booted Simulator was used.
- Predecessor RN 0.82 npm Android build-only consumer: all 354 package
  files match before and after build; unsigned Release AAB `e86664ba…` and APK
  `bf0241d…` pass manifest, R8/JNI, fixture exclusion, 16 KiB, and strict r27b
  checks.
- Predecessor RN 0.82 npm iOS build-only consumer: all 354 package
  files match and four unsigned generic Release/Debug `iphoneos` and
  `iphonesimulator` builds pass. No physical device or booted Simulator was
  used.
- Predecessor RN 0.82 Yarn Android and iOS build-only consumers pass
  with Yarn 4.11 immutable/offline installation and all 354 package files
  unchanged. Android emits unsigned Release AAB `5286a7a6…` and APK
  `ef53bdc4…`, with manifest, R8/JNI, fixture exclusion, 16 KiB, and strict r27b
  checks passing before the SSD floor guard stopped later work; space was
  recovered before the evidence was sealed. iOS passes all four unsigned
  generic builds. No device or booted Simulator was used.
- Predecessor RN 0.87 Yarn Android and iOS build-only consumers pass
  with Yarn 4.11 immutable/offline installation and all 354 package files
  unchanged. Android emits unsigned Release AAB `6e20518f…` and APK
  `749d7171…`; iOS passes generic Release/Debug `iphoneos` and
  `iphonesimulator` builds. No device or booted Simulator was used.
- Predecessor Package A physical Android run F passes all 55/55 Release flows
  on a Pixel 7a running Android API 36/arm64-v8a. It retains 55 reports, 32
  screenshots, and 87 flow-evidence files; validates ordinary, password,
  Unicode-password accessibility, search, navigation, hidden-sheet/slide,
  presentation, replacement, theme/reload/cleanup, PDF-capability, and source
  integrity behavior; and preserves its npm `a3c1dfb4…`, app APK `185f4ae4…`, and
  helper APK `980a155c…` before and after execution. The sealed outer result is
  `a4dbc894…`, the inner result is `db6a095e…`, and cleanup restored USB-only
  mode with no isolated ADB listener or retained lock. Package D changed
  Android runtime integration, so this is not direct Package D evidence.
- Direct exact Package D focused physical Pixel/API-36 runtime-security proof
  passes 3/3 renderer families using TXT, encrypted PDF, and encrypted DOCX.
  Every scenario streams and matches installed APK `245e4987…`, runs with
  airplane mode and radios disabled, records zero matching netstats entries for
  observed UIDs, finds neither supplied password sentinel in Logcat or DropBox,
  and finds no package crash/ANR marker. The isolated PDF UID is observed, input
  identities match before and after, and cleanup restores the original radios,
  USB-only port `0`, no forward/listener, no sentinel file, and no retained
  lock. Result `48be6db9…` and its 32-entry ledger `bc680838…` replay cleanly.
  The stock Pixel supplied no usable capture binary, so this remains PARTIAL
  rather than device-wide zero-packet or every-format proof.
- Exact Package D Pixel 7a/API-36 CSV latency diagnostics pass with a 122.36 ms
  median versus Package C's 1,749.94 ms median, a 14.3× improvement, and every
  sample below one second. The performance gate remains PARTIAL because memory,
  frame, complex-PDF, broader-format, and lower-end-device evidence is absent.
- Exact Package D physical Pixel/API-36 lifecycle evidence passes TXT, CSV,
  PDF, Writer, Calc, and Impress at 50 cycles each: 300/300 ready, clear,
  unmount, fixture-cleanup, and cache-zero acknowledgements, stable main-process
  identity, expected renderer observation, and zero lifecycle errors, cleanup
  failures, crash/ANR markers, surviving workers, or app-specific teardown
  residue. Evidence `5ac96b59…`, its 44-entry ledger `086faa84…`, runner ledger
  `7b6a4bff…`, and coordinator ledger `0fe47a70…` replay cleanly. Candidate P and
  the original radio/power baseline were restored. Deterministic durations,
  including 3,243,482 ms for the 100-slide PPTX cycle set, are observations only;
  performance thresholds are explicitly `NOT_EVALUATED`.
- Exact Package D physical Pixel/API-36 resilience evidence passes TXT, CSV,
  PDF, Writer, Calc, and Impress. It completes 60 rapid-search requests and six
  background plus `RUNNING_LOW` recoveries with the same foreground process and
  viewer state preserved in all six scenarios, zero crash/ANR markers, and the
  installed fixture APK unchanged. Result `00eda1fa…`, its 58-entry ledger
  `d7911daf…`, and the one-file runner ledger `a1e5041a…` replay cleanly.
- Exact Package D physical Pixel/API-36 cancellation evidence passes two runs
  each for TXT, CSV, and PDF: 6/6 expected `CANCELLED` results, six temporary-data
  clears, six renderer-worker cleanup checks, six full process teardowns, and
  zero crash/ANR markers. Its enclosing immutable run A is accurately retained
  as failed because a later, unrelated restart phase exposed stale `singleTask`
  host state; only the already-complete cancellation subset is claimed.
- Exact Package D physical Pixel/API-36 recovery run C passes TXT, CSV, and PDF:
  3/3 old-process deaths, fresh-task relaunches, new processes, exact-source
  restages, and final render/search recoveries with zero crash/ANR markers.
  Result `3b8368d9…` and its 22-entry ledger `9d31b1f3…` replay cleanly. Failed
  run B is preserved separately as a pre-scenario Android 16 command-flag
  compatibility failure. Cancellation/recovery remains PARTIAL: exact Package
  E now has exact physical Writer, Calc, and Impress retained-memory plus
  externally observable Impress cache-pressure passes, while built-in,
  lower-API, and multi-run repetition remains.
- Exact Package D simultaneous-viewer run E passes 4/4 pairs on the physical
  Pixel/API-36: TXT+CSV, PDF+PDF, DOCX+XLSX, and PPTX+ODT. All 8/8 viewers become
  ready and all 8/8 known-hit searches pass while one main process is preserved.
  PDF+PDF uses two distinct isolated PDF workers; each Office pair uses one
  same-UID Office worker; no package crash/ANR marker occurs. Build result
  `ee0cbd3e…`, build ledger `96c70237…`, device result `0e0c278c…`, and 26-entry
  device ledger `ae466c25…` replay cleanly. The exact fixture APK `245e4987…`
  is restored and stopped with device settings unchanged. Four earlier
  test-host-control failures and their successful cleanup remain immutable.
- Exact Package D physical Pixel/API-36 Office cancellation/recovery run B
  passes DOCX, XLSX, and PPTX twice each: 6/6 expected `CANCELLED` results, six
  temporary-data clears, and six worker-cleanup observations. The maximum
  observed worker teardown is 2,157 ms within the bounded 180-second window.
  Forced process-death recovery then passes DOCX, XLSX, and PPTX 3/3 with old
  process death, new process identity, exact-source restage, and final
  render/search recovery. Build result `75f2427e…`, device result `02c4e861…`,
  and 52-entry device ledger `e3c87148…` replay cleanly with zero crash/ANR
  markers. The exact fixture APK `245e4987…` is restored and stopped, device
  settings are unchanged, and the earlier build-wrapper failures plus the
  initial two-second observation failure remain immutable.
- Historical installable-static and physical-device packets remain retained
  without being promoted to the `Bowlerr` exact-current identity.
- Source-bound 60-minute Android detector, iOS ASan detector, and UBSan bridge
  campaigns replay with zero findings or current reproducers.
- Exact-current vulnerability evidence replays five byte-identical
  online/offline report pairs. Seven unique CVEs are dispositioned with zero
  unresolved high/critical findings, but SEC-07 stays PARTIAL because the scan
  containers lack independent image-ID/HostConfig evidence and owner promotion.
- Two `io.github.bowlerr` Maven stagings, two corresponding-source packets,
  two unsigned Central preparations per coordinate, and two iOS release roots
  reopen independently. LibreOffice/Pdfium Central bundle hashes are
  `d0b1c579…`/`0d219e74…`; every publication root contains zero signatures.
- Private GitHub Actions run `34064295577` passes Android, iOS,
  package/fixture, and lint/typecheck jobs at Package D commit
  `24ac06495cca2711c947c908e071fc5785c3903c`; Ubuntu verifies 354 files,
  523,740 packed bytes, 2,506,172 unpacked bytes, and 548 bytes of headroom.
- Exact Package E private run `34164931261` at commit `9d589730…` reports four
  successful jobs, but the Swift detector-fuzz log contains an empty-array
  `unbound variable` failure and no finalized passing campaign. A local Bash
  3.2 reproduction confirms that the old EXIT handler can mask this failure.
  The audit is retained at `.artifacts/core-ci-package-e-20260907-b`.
  That historical run is not accepted as a complete core-CI pass. Its
  Android/iOS builds are Lite checks, not controlled frozen-engine
  reproduction. The exact npm/Ubuntu size measurement is independently useful;
  the run does not establish the frozen SBOM hash or full device coverage.
- Corrected private run `34167359986` at commit `3ae880ea…` passes all four
  jobs. The sealed audit `.artifacts/core-ci-package-e-20260907-d` replays 18
  files with ledger `c90aa474…`. Full verification passes 63 test files:
  538 tests pass, none fail, and the Bash-3.2-specific case is skipped on Ubuntu.
  Exact Package E SHA, 354 files and 523,975 packed bytes are directly logged.
  Both Android and corrected iOS short detector campaigns execute 2,000 cases,
  finalize evidence and verify PASS. This is core CI, not controlled engine
  reproduction, release-duration sanitizer coverage, public resolution or
  independent downloaded-artifact replay. The subsequent excluded verifier
  compatibility batch passes local verification: 63 test files and 545 tests,
  with zero failures or skips. This local result remains separate from the
  following hosted result.
- Private run `34169925460` at commit `4ec7238e…` passes all four jobs for the
  excluded APK-resource verifier source. The independently reviewed and replayed
  23-file audit `.artifacts/core-ci-resource-verifier-20260908-a` has ledger
  `cabbe59c…` and terminal result `645bd6ab…`. Hosted verification reports 63
  test files and 545 total tests: 544 pass, one expected Bash-3.2-only case is
  skipped on Ubuntu, and none fail. The 18-case C++ verifier suite executes;
  replay of the exact optimized APK remains separate local evidence. The
  exact Package E SHA, 354 files and 523,975 packed bytes remain unchanged.
  Android and Swift detectors execute 2,000 mutations each, and the UBSan
  bridge executes 5,000; all three short campaigns finalize and verify PASS.
  This closes CI-01 only. Lite Android arm64 and unsigned generic iOS builds
  do not establish controlled frozen-engine reproduction, full-runtime/device
  coverage, release-duration sanitizer coverage, public resolution, independent
  hosted-binary replay or release approval. Subsequent report reconciliation is
  documentation-only and does not require a new code-CI run.

## Immutable historical boundary

- Candidate P package `41c6450666f47c6a8eb690e0e650df4fe35aceea9f7d5f058de3f3eb0ea8cb5c`
  and LibreOffice AAR
  `4b2109b43510ac53bf6e642029589b8f668afc1b5b8c435e93da62820d02f2fd`
  retain their original physical Android evidence. Candidate P is not the fresh
  r27b candidate and must never be relabelled as one.
- Candidate K package
  `7a13f63402ebca745b44ca08222eb08246825b760508948b3a2c6a6ce8a5014f`
  retains the last physical iOS fixture/performance evidence.
- Manifests A–O, Manifests Q through AC, and every sealed failure remain
  immutable historical evidence. Manifest AC is the additive current Package E
  HOLD record; no Manifest P was created, and later proof, if justified, is
  additive only.

## Remaining release blockers

- The earlier Package E text retained-memory acceptance attempt completed 55
  cycles but failed the 24 MiB family budget and memory-trend criteria. Its
  maximum PSS/RSS deltas were 33,716/38,368 KiB. The sealed 758-record group
  remains historical failure evidence; lifecycle acknowledgements do not
  establish memory-retention acceptance.
  A separately instrumented diagnostic completed 55 cycles with 753 sealed
  records and observed 55 detached, weakly reachable `NitroViewerLayout` and
  `PagedTextView` instances each at the final close. Managed-GC requests did
  not reduce those observed counts; this does not identify the retaining root
  or establish that Hermes GC completed. An earlier isolated ref-cleanup
  comparison was diagnostic-only, not a replacement release candidate or a
  passing gate. It stopped after 34 samples without a final run seal; its
  partial evidence is preserved separately and supplies no complete-run verdict.
  The subsequent weak-target diagnostic completed all 55 cycles with 758 sealed
  records: family and lifecycle caps passed, while no-growth trends failed.
  On 2026-09-14, later weak-host heaps showed 14 detached `NitroViewerLayout`
  and 14 `PagedTextView` instances becoming zero after an explicit managed-GC
  request, with three live positive controls retaining valid root paths. This
  supports reclaimability in the weak-target diagnostic host, not the original
  PSS/RSS growth cause, a production fix, or proof of Hermes collection.
  The sealed baseline/weak comparison retains 55 versus 14 detached instances
  per custom class; probe and collector/transport differences prevent
  wrapper-only attribution. The new completed six-cycle baseline now supplies
  the missing managed-root observation: six containers/text views in each heap
  are strongly reachable through JNI-global-rooted `HybridNitroFileViewer`
  instances. This does not identify the native owner or establish a matched
  wrapper-only causal comparison. The historical comparison protocol/results
  remain unchanged under `.artifacts/retained-memory-baseline-comparison-20260914-a`;
  the primary checkpoint binds the new run, paired captures and analyses.
  Exact evidence paths, hashes, and current recovery status are recorded in
  `.artifacts/repository-hygiene/current/RELEASE_STATE.json`. PERF-02 and
  LIFE-01 remain PARTIAL; the frozen npm and native identities are unchanged.
- complete default Android resource-optimization acceptance: optimized APK
  packaging and corrected strict r27b replay pass; fresh default installation,
  AAB/default configuration and runtime proof remain distinct requirements;
- exact Package E run F has 55 final passes, but its two unexplained DOCX launch
  timeouts still prevent clean-matrix acceptance. Diagnose the retained failures
  before a justified narrow follow-up; do not blindly repeat all 55 flows. The
  later exact-current `android-release-all` packets e/f/g and the first bridge
  DOC/DOCX attempts are separately sealed transport/tooling interruptions and
  do not repair or contradict F. The bridge runner is now implemented and
  tested, including the bounded re-enumeration wait and owner reconnect
  fallback. The earlier retry/cleanup fixes and additive bridge proof are
  preserved. The later Sep15 exit-diagnostics C run passed all seven inner
  checks, but failed final USB-only re-verification. Additive cleanup now passes
  without rerunning those flows. The source/clock audit narrows the worker-exit
  evidence gap but does not prove kill initiation or repair historical failures.
  Exact current status and sealed recovery paths are in the primary checkpoint;
  confirmed USB-only interruptions require no fresh document proof.
  Remaining Android packet capture,
  complete-format runtime security, broader accessibility, real
  frame/complex-PDF and built-in/lower-API/multi-run thresholded performance,
  Writer/Calc and built-in cache-pressure coverage, and compatibility matrices;
- exact Package E iOS correctness, security, accessibility, performance,
  lifecycle, and compatibility device matrices;
- qualified legal and redistribution approval for the exact binaries;
- controlled-runner reproduction of the frozen native binaries;
- authentication-free public Maven and CocoaPods resolution;
- production signatures and verifiable release provenance;
- detached-signed release-owner size acceptance;
- explicit release, upload, tag, and publication approval.

## Publication commands — prohibited until explicit approval

The following commands are retained so the approved release is mechanical.
They have **not** been run. The package version is now `1.0.0-rc.1`, but the
repository has no approved release commit/tag, the native artifacts are only
locally staged and unsigned/unpublished, and legal sign-off is pending.

### Git tag and GitHub Release

The asset syntax below follows the official
[GitHub CLI release-create reference](https://cli.github.com/manual/gh_release_create).
Before any GitHub upload credential is configured, qualified legal review,
release approval, production-signing approval, the exact authorization file,
both matching approval-evidence files, and the authorized GPG key must exist.
In a dedicated approval shell, create and independently reopen the signature
overlay against one of the two byte-identical exact roots:

```sh
unset GH_TOKEN GITHUB_TOKEN COCOAPODS_TRUNK_TOKEN

export NFV_IOS_RELEASE_SOURCE_ROOT="$PWD/.artifacts/ios-runtime-bowlerr-identity-1.0.0-rc.1-20260904-a"
export NFV_IOS_SIGNATURE_OVERLAY='/absolute/path/to/new-reviewed-ios-signature-overlay'
export NFV_IOS_SIGNING_AUTHORIZATION='/absolute/path/to/approved-ios-signing-authorization.json'
export NFV_IOS_LEGAL_APPROVAL='/absolute/path/to/legal-approval-evidence'
export NFV_IOS_RELEASE_APPROVAL='/absolute/path/to/release-approval-evidence'
export NFV_IOS_RELEASE_GPG_KEY_FINGERPRINT='<FULL_40_HEX_SIGNING_FINGERPRINT>'
export NFV_IOS_RELEASE_SIGNING_AUTHORIZATION_SHA256='<SHA256_OF_APPROVED_AUTHORIZATION_JSON>'

node scripts/repository/cocoapods/sign-ios-runtime-release-root.mjs \
  --root "$NFV_IOS_RELEASE_SOURCE_ROOT" \
  --authorization "$NFV_IOS_SIGNING_AUTHORIZATION" \
  --legal-approval "$NFV_IOS_LEGAL_APPROVAL" \
  --release-approval "$NFV_IOS_RELEASE_APPROVAL" \
  --output "$NFV_IOS_SIGNATURE_OVERLAY"

node scripts/repository/cocoapods/sign-ios-runtime-release-root.mjs \
  --root "$NFV_IOS_RELEASE_SOURCE_ROOT" \
  --authorization "$NFV_IOS_SIGNING_AUTHORIZATION" \
  --legal-approval "$NFV_IOS_LEGAL_APPROVAL" \
  --release-approval "$NFV_IOS_RELEASE_APPROVAL" \
  --verify-existing "$NFV_IOS_SIGNATURE_OVERLAY"

unset NFV_IOS_RELEASE_GPG_KEY_FINGERPRINT
unset NFV_IOS_RELEASE_SIGNING_AUTHORIZATION_SHA256
unset NFV_IOS_SIGNING_AUTHORIZATION NFV_IOS_LEGAL_APPROVAL NFV_IOS_RELEASE_APPROVAL
```

Review the overlay receipt and its local `SHA256SUMS` before proceeding. The
approved global `$NFV_RELEASE_ROOT/SHA256SUMS` must bind every file uploaded
below and the retained overlay ledger. The exact source root must still reopen
as `UNSIGNED_NON_PUBLISHABLE`; signatures live only in the separate overlay.
The publication-facing draft note is `.github/releases/1.0.0-rc.1.md`. It is
excluded from the npm package so it can be reconciled with final exact-current
evidence without changing the frozen 354-file archive. The npm-included
`docs/RELEASE_NOTES_1.0.0_RC1.md` is the reviewed working successor draft,
not the GitHub publication note or an immutable artifact. Its corrected claims
require future successor package/SBOM/consumer binding; they do not requalify
historical binaries. The sealed Package F archive retains its original notes
at SHA-256 `be65fbf11ab4246f96fe3c645e438c16553ce60bebd6cad36c2d809fc9a25f8a`.

After the exact RC commit, final manifest, signed overlay, and complete asset
ledger are approved, configure GitHub authentication and run:

```sh
git tag -s v1.0.0-rc.1 -m "react-native-nitro-file-viewer 1.0.0-rc.1"
git push origin v1.0.0-rc.1

gh release create v1.0.0-rc.1 \
  --draft \
  --prerelease \
  --latest=false \
  --verify-tag \
  --title "react-native-nitro-file-viewer 1.0.0-rc.1" \
  --notes-file "$PWD/.github/releases/1.0.0-rc.1.md" \
  "$NFV_IOS_RELEASE_SOURCE_ROOT/NitroFileViewerLibreOfficeRuntime-1.0.0-rc.1.zip" \
  "$NFV_IOS_RELEASE_SOURCE_ROOT/NitroFileViewerLibreOfficeRuntime-1.0.0-rc.1.zip.sha256" \
  "$NFV_IOS_SIGNATURE_OVERLAY/NitroFileViewerLibreOfficeRuntime-1.0.0-rc.1.zip.asc" \
  "$NFV_IOS_RELEASE_SOURCE_ROOT/NitroFileViewerLibreOfficeRuntime.podspec" \
  "$NFV_IOS_RELEASE_SOURCE_ROOT/NitroFileViewerLibreOfficeRuntime.podspec.sha256" \
  "$NFV_IOS_SIGNATURE_OVERLAY/NitroFileViewerLibreOfficeRuntime.podspec.asc" \
  "$NFV_IOS_RELEASE_SOURCE_ROOT/NitroFileViewerLibreOfficeRuntime-1.0.0-rc.1-sbom.cdx.json" \
  "$NFV_IOS_RELEASE_SOURCE_ROOT/NitroFileViewerLibreOfficeRuntime-1.0.0-rc.1-sbom.cdx.json.sha256" \
  "$NFV_IOS_SIGNATURE_OVERLAY/NitroFileViewerLibreOfficeRuntime-1.0.0-rc.1-sbom.cdx.json.asc" \
  "$NFV_IOS_RELEASE_SOURCE_ROOT/NitroFileViewerLibreOfficeRuntime-1.0.0-rc.1-source-link-sbom.cdx.json" \
  "$NFV_IOS_RELEASE_SOURCE_ROOT/NitroFileViewerLibreOfficeRuntime-1.0.0-rc.1-source-link-sbom.cdx.json.sha256" \
  "$NFV_IOS_SIGNATURE_OVERLAY/NitroFileViewerLibreOfficeRuntime-1.0.0-rc.1-source-link-sbom.cdx.json.asc" \
  "$NFV_IOS_RELEASE_SOURCE_ROOT/NitroFileViewerLibreOfficeRuntime-1.0.0-rc.1-provenance.json" \
  "$NFV_IOS_RELEASE_SOURCE_ROOT/NitroFileViewerLibreOfficeRuntime-1.0.0-rc.1-provenance.json.sha256" \
  "$NFV_IOS_SIGNATURE_OVERLAY/NitroFileViewerLibreOfficeRuntime-1.0.0-rc.1-provenance.json.asc" \
  "$NFV_IOS_RELEASE_SOURCE_ROOT/checksums.sha256" \
  "$NFV_IOS_SIGNATURE_OVERLAY/signing-receipt.json" \
  "$NFV_RELEASE_ROOT/corresponding-source/CollaboraOnline-4fc9205507bc015076ef729ea33bde5fefff8c22.tar.gz" \
  "$NFV_RELEASE_ROOT/corresponding-source/NitroFileViewerLibreOfficeRuntime-1.0.0-rc.1-build-support.zip" \
  "$NFV_RELEASE_ROOT/SHA256SUMS"

# This next command makes the GitHub assets public and needs a separate final approval.
gh release edit v1.0.0-rc.1 --draft=false --prerelease
```

### Maven Central

Sonatype's current official requirements mandate sources/Javadoc JARs for
non-POM projects, MD5 and SHA-1 checksums, PGP signatures, and complete POM
metadata. The Portal Publisher API accepts a multipart bundle and defaults to
`USER_MANAGED`, which validates without automatically publishing. See the
[Central requirements](https://central.sonatype.org/publish/requirements/) and
[Portal Publisher API](https://central.sonatype.org/publish/publish-portal-api/).

The retained LibreOffice/Pdfium ZIPs `d0b1c579…`/`0d219e74…` are intentionally
below this threshold: each contains seven exact-current primaries and all
required checksum sidecars, but zero PGP signatures. Both receipts are
`UNSIGNED_NON_PUBLISHABLE`. An audited local signing implementation now exists
for both coordinates, but its checked-in example is deliberately
non-authorizing. Neither frozen packet may be signed, uploaded, validated,
assigned to `CENTRAL_BUNDLE`, or presented as publicly resolvable until
qualified legal and release approval, a production-key identity, an exact
hash-pinned authorization record, and the applicable explicit external-write
approval exist. Both actual approval evidence files must be supplied and must
match the hashes in that authorization during creation and independent reopen.
The approved signer would still produce a local
`SIGNED_VALIDATION_ONLY_NON_PUBLISHABLE` packet; it has no upload or publication
path.

Only after the local approvals above exist, use the command documented in
`scripts/repository/maven/README.md` for one coordinate at a time. Do not use
the older LibreOffice-only packager as 1.0.0 authorization evidence. The
authorization SHA-256 must be supplied separately from the authorization file,
the approval-evidence paths are never written into the receipt, and both
`NFV_MAVEN_*` values must be unset when the approved local operation finishes.

For the exact LibreOffice coordinate, the approved local create/reopen sequence
is:

```sh
unset CENTRAL_AUTH CENTRAL_TOKEN_USERNAME CENTRAL_TOKEN_PASSWORD

export NFV_MAVEN_GPG_KEY_FINGERPRINT='<FULL_40_HEX_SIGNING_FINGERPRINT>'
export NFV_MAVEN_SIGNING_AUTHORIZATION_SHA256='<SHA256_OF_APPROVED_AUTHORIZATION_JSON>'

node scripts/repository/maven/sign-prepared-central-bundle.mjs \
  --coordinate libreoffice \
  --prepared "$PWD/.artifacts/maven-central-libreoffice-bowlerr-identity-unsigned-20260904-a" \
  --authorization '/absolute/path/to/approved-libreoffice-signing-authorization.json' \
  --legal-approval '/absolute/path/to/legal-approval-evidence' \
  --release-approval '/absolute/path/to/release-approval-evidence' \
  --output '/absolute/path/to/new-libreoffice-signed-validation-only-evidence'

node scripts/repository/maven/sign-prepared-central-bundle.mjs \
  --coordinate libreoffice \
  --prepared "$PWD/.artifacts/maven-central-libreoffice-bowlerr-identity-unsigned-20260904-a" \
  --authorization '/absolute/path/to/approved-libreoffice-signing-authorization.json' \
  --legal-approval '/absolute/path/to/legal-approval-evidence' \
  --release-approval '/absolute/path/to/release-approval-evidence' \
  --verify-existing '/absolute/path/to/new-libreoffice-signed-validation-only-evidence'

unset NFV_MAVEN_GPG_KEY_FINGERPRINT NFV_MAVEN_SIGNING_AUTHORIZATION_SHA256
```

Repeat the same create/reopen sequence for Pdfium only after its separate exact
authorization is approved, changing `--coordinate` to `pdfium`, `--prepared`
to `.artifacts/maven-central-pdfium-bowlerr-identity-unsigned-20260904-a`, and
using its separately reviewed authorization and output paths.

Even the validation-only upload is an external write and requires explicit
approval:

```sh
export CENTRAL_AUTH="$(printf '%s:%s' "$CENTRAL_TOKEN_USERNAME" "$CENTRAL_TOKEN_PASSWORD" | base64 | tr -d '\n')"
export CENTRAL_BUNDLE='/absolute/path/to/reviewed-signed-validation-only-bundle.zip'
export CENTRAL_DEPLOYMENT_NAME='nitro-file-viewer-libreoffice-runtime-1.0.0-rc.1'

export CENTRAL_DEPLOYMENT_ID="$(curl --fail-with-body --silent --show-error \
  --request POST \
  --header "Authorization: Bearer $CENTRAL_AUTH" \
  --form "bundle=@$CENTRAL_BUNDLE;type=application/octet-stream" \
  "https://central.sonatype.com/api/v1/publisher/upload?name=$CENTRAL_DEPLOYMENT_NAME&publishingType=USER_MANAGED")"

curl --fail-with-body --silent --show-error \
  --request POST \
  --header "Authorization: Bearer $CENTRAL_AUTH" \
  "https://central.sonatype.com/api/v1/publisher/status?id=$CENTRAL_DEPLOYMENT_ID"

# Run only after validation, clean-consumer testing from the deployment, and final approval.
curl --fail-with-body --silent --show-error \
  --request POST \
  --header "Authorization: Bearer $CENTRAL_AUTH" \
  "https://central.sonatype.com/api/v1/publisher/deployment/$CENTRAL_DEPLOYMENT_ID"
```

Repeat only after separate approval for Pdfium, setting
`CENTRAL_DEPLOYMENT_NAME` to
`nitro-file-viewer-pdfium-runtime-1.0.0-rc.1` and selecting its reviewed signed
bundle. Unset `CENTRAL_AUTH`, `CENTRAL_BUNDLE`, `CENTRAL_DEPLOYMENT_NAME`,
`CENTRAL_DEPLOYMENT_ID`, and the token variables when each approved operation
finishes. Do not save them in evidence logs.

### CocoaPods

The GitHub runtime archive and corresponding source must already be public at
their immutable URLs. The commands below follow the official
[CocoaPods Trunk guide](https://guides.cocoapods.org/making/getting-setup-with-trunk.html).
Validate the exact signed podspec from the independently reopened source root
before the separately approved push:

```sh
pod spec lint \
  "$NFV_IOS_RELEASE_SOURCE_ROOT/NitroFileViewerLibreOfficeRuntime.podspec" \
  --fail-fast \
  --verbose

pod trunk push \
  "$NFV_IOS_RELEASE_SOURCE_ROOT/NitroFileViewerLibreOfficeRuntime.podspec" \
  --verbose
```

### npm

After Maven Central and CocoaPods resolution pass fresh consumers and the RC
tarball hash still matches the approved manifest, configure npm trusted
publishing for `.github/workflows/publish-npm.yml` and protect the
`npm-release` GitHub environment with required reviewers. npm provenance must
be produced on a supported cloud-hosted CI runner; do not run the publish
command locally. See npm's
[provenance requirements](https://docs.npmjs.com/generating-provenance-statements/)
and [trusted-publisher setup](https://docs.npmjs.com/trusted-publishers/).

After a separate final approval, dispatch the manual workflow with the signed
tag and exact approved tarball digest. The confirmation value is deliberately
bound to both:

```sh
gh workflow run publish-npm.yml \
  --ref v1.0.0-rc.1 \
  -f release_ref=v1.0.0-rc.1 \
  -f expected_sha256=REPLACE_WITH_APPROVED_64_CHARACTER_SHA256 \
  -f dist_tag=next \
  -f confirmation=publish:v1.0.0-rc.1:REPLACE_WITH_APPROVED_64_CHARACTER_SHA256
```

The job rechecks the exact tag and package version, installs the immutable
lockfile without a dependency cache, runs the full release verifier, rebuilds
the npm tarball, compares its SHA-256 to the approved manifest, and only then
invokes `npm publish --provenance`. Dispatching the workflow and approving its
protected environment are external writes and are not authorized by this
report.

The stable `1.0.0` sequence requires a new version-bound package identity,
manifest, consumer, fixture, device, and approval evidence; it must not merely
retag RC bytes. Define the RC-to-stable validation plan before staging. Reuse
unchanged native engines with explicit identity binding; rebuild only when
engine, patch, packaging, toolchain, NDK, or native identity changes. The
separate controlled native reproduction gate remains blocked until its
required evidence or an explicit verification-build exception exists.

Repository-only test `tests/release_publication_commands.test.mjs` checks the
approval boundaries, exact iOS create/reopen commands, signed asset list,
Maven/CocoaPods/npm coverage, stable-version warning, non-authorizing checked-in
inputs, and package-excluded draft note. It syntax-checks all six shell blocks
with `bash -n`; it executes none of the commands.

## Archived performance diagnostics

The following three sections were moved verbatim from `PERFORMANCE.md` to
keep historical measurement records outside the npm payload. Their headings
and claims describe the dates below, not the current release candidate.

## Earlier Android Release emulator baseline

On 2026-08-11, the repository collector ran five cold launches per scenario on
the Pixel 9 Pro API 35 arm64 emulator. It installed and then cryptographically
matched the exact fixture-bearing Release APK (21,751,529 bytes; SHA-256
`6f6da6853aabaa8725b4620100751ae51fa84ae662708eb434a9b018d7413e34`).
The same APK passed the Release no-network-permission manifest check and 16 KB
ZIP/ELF alignment check for all twelve native libraries.

| Scenario         |                              Source | Viewer-open median (range) |     Search median (range) | Cancellation median (range) | Ready PSS median | Synthetic-swipe jank median |
| ---------------- | ----------------------------------: | -------------------------: | ------------------------: | --------------------------: | ---------------: | --------------------------: |
| TXT              |                     5,242,908 bytes |   110.77 ms (98.01-140.15) |   94.61 ms (68.85-107.35) |                           — |       108.93 MiB |                       1.02% |
| CSV              | 100,000 data rows / 2,619,002 bytes |  145.94 ms (135.92-180.99) | 796.17 ms (792.96-859.91) |                           — |        50.65 MiB |                       5.59% |
| PDF              |          10,486,729 bytes / 2 pages |   102.36 ms (92.67-136.44) |    47.83 ms (38.48-58.80) |                           — |        67.49 MiB |                       1.03% |
| CSV cancellation |                   100,000 data rows |                          — |                         — |       14.36 ms (8.78-28.55) |        57.20 MiB |                       0.00% |

Across those runs, the first progress callback had a worst observed latency of
4.38 ms. The TXT, CSV, PDF and cancellation timing ranges are below the initial
latency targets on this emulator. They are not release-budget passes: ready PSS
is a snapshot rather than peak memory, `dumpsys gfxinfo` jank is not an FPS
measurement, and an emulator is not a representative low- or mid-range physical
device. The PDF is structurally valid and exceeds 10 MiB, but most of its size
is an inert unreferenced stream rather than complex visible page content.

## Current React Native 0.87 physical-device baseline

On 2026-08-13, the same repository collector ran five cold launches per
scenario on a physical Pixel 7a running Android API 36. It first matched the
installed app byte-for-byte to the non-debuggable, offline-permission-clean
23,524,440-byte RN 0.87 benchmark APK at SHA-256
`b683b0890d8af7d4cbe96527bd8b2abd3b6960bde8ab3994dc399ffb9904d735`.
That APK also passed 16 KB ZIP and ELF checks for all 14 packaged arm64 native
libraries.

| Scenario         |                              Source | Viewer-open median (range) |           Search median (range) | Cancellation median (range) | Ready PSS median | Synthetic-swipe jank median |
| ---------------- | ----------------------------------: | -------------------------: | ------------------------------: | --------------------------: | ---------------: | --------------------------: |
| TXT              |                     5,242,908 bytes |  140.15 ms (123.67-144.75) |       163.46 ms (134.53-184.94) |                           — |       154.51 MiB |                       1.58% |
| CSV              | 100,000 data rows / 2,619,002 bytes |  225.32 ms (221.09-241.01) | 1,753.76 ms (1,748.33-1,777.84) |                           — |       105.30 MiB |                       0.00% |
| PDF              |          10,486,729 bytes / 2 pages |  136.34 ms (100.03-139.88) |          44.84 ms (42.46-47.20) |                           — |       130.30 MiB |                       0.00% |
| CSV cancellation |                   100,000 data rows |                          — |                               — |        3.29 ms (2.39-14.75) |       105.57 MiB |                       0.00% |

First-progress medians were 0.09-0.11 ms and the worst observation was
3.49 ms. These physical-device diagnostics meet the initial open and
cancellation latency targets for their exact built-in scenarios. They remain
partial evidence: PSS is not peak memory, `gfxinfo` jank is not a measured FPS,
the PDF's extra bytes are inert, and Office/ODF, iOS, accessibility, leak, and
representative low-range-device matrices are still required.

## Current Argent React/Perfetto optimization evidence

On 2026-08-14, the Argent DOCX flow passed 13/13 on the project API 35 AVD.
Parallel React/Hermes and Perfetto captures measured toolbar memoization:

| Diagnostic                   |   Before |   After | Change |
| ---------------------------- | -------: | ------: | -----: |
| Captured React fiber renders |    2,055 |   1,082 | -47.3% |
| Toolbar renders              |      236 |      36 | -84.7% |
| Toolbar total render cost    | 260.1 ms | 38.5 ms | -85.2% |

Data is under `.artifacts/performance/argent`. This result is not
Release proof; physical Office memory, FPS and leak profiling remains required.

## Approval record

| Approval                                                               | State        |
| ---------------------------------------------------------------------- | ------------ |
| Exact `1.0.0-rc.1` manifest accepted                                   | Pending      |
| Security, accessibility, performance, and compatibility gates accepted | Pending      |
| Legal review of exact Android/iOS binaries                             | Not approved |
| npm trusted publisher and protected environment                        | Pending      |
| Permission to upload a validation deployment                           | Not granted  |
| Permission to publish GitHub, CocoaPods, Maven, npm, or a tag          | Not granted  |
