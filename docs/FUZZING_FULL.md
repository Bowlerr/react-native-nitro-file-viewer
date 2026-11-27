# Parser mutation and fuzz testing

> **Repository-maintainer tooling:** the commands, runners, corpus generator,
> isolated Android fuzz build files, and evidence verifier documented here are
> repository-only release tooling. They are deliberately excluded from the npm
> package and are not required by package consumers.

## Release-evidence provenance

The three project-owned duration runners retain each campaign under
`.artifacts/fuzz/<target>/campaign-<UTC>/`. Preparation copies every production,
harness, runner, verifier, sealing tool, build definition, required generated
source, source manifest, exact seed source, seed transformation record, and seed
corpus entry into a read-only snapshot. It then exclusively creates
`input-tree-sha256.txt` and anchors that ledger digest in the immutable prepared
request before compilation starts. Compilation reads only that retained
snapshot, not the live checkout. The iOS pre-copy source-list check rejects
unsafe, duplicated, unsorted, missing, or hash-mismatched manifest entries
before any destination path is created.

Before a campaign executes, the verifier copies the exact executable or ordered
Android runtime classpath into `staged/`, hashes every staged byte, and writes
the exclusive execution manifest. That manifest binds a runner-specific
launcher, staged executable or byte-for-byte classpath order, entry point,
working-directory policy, temporary-directory environment, and argument
profile. The runner executes that staged path and records its artifact-set
digest in the campaign log. Finalization replays both the input ledger and
staged-artifact digest, retains output and full toolchain identity, parses every
runner-specific coverage, memory, duration, process-exit, finding, and
reproducer field, rejects sanitizer diagnostics case-insensitively (including
standard names and `ASan`, `LSan`, `UBSan`, `TSan`, `MSan`, and `HWASan`
forms), and seals the whole directory with
`evidence-tree-sha256.txt`. Verification fails closed on a missing, extra,
changed, linked, duplicated, short-duration, configuration-mismatched, or
security-result item. Failed target runs are also finalized as sealed `FAIL`
bundles containing their log, toolchain, exact input and staged anchors, and
retained failure artifacts; they remain valid diagnostic evidence but can never
satisfy a release-duration gate.

A compiler, dependency-resolution, or other pre-staging failure cannot be a
sealed campaign result because no executable or classpath exists to anchor.
The runner honestly retains that read-only `PREPARED` input snapshot and its
SSD workspace for diagnosis, but it is not a `PASS` or sealed `FAIL` campaign
and cannot satisfy an evidence gate. Once staging succeeds, target failures use
the sealed `FAIL` path described above.

All campaign evidence and temporary work must remain in the project
`.artifacts/fuzz` tree. Built artifacts, toolchain records, and campaign outputs
must originate inside the retained working root; the Android Gradle cache is
fixed under project `.artifacts` and cannot be redirected by an environment
override. Because the current Gradle wrapper no longer supports alternate
build-file flags, Android copies the two verified snapshot definitions to
read-only standard names inside that working root and compares their SHA-256
values before and after compilation. Release-duration preparation,
pre-execution staging,
post-execution finalization, and local replay additionally probe the mounted
hardware instead of trusting a path prefix. macOS resolves the exact mount and
device with absolute `df -P`, then cross-checks structured `diskutil`
property-list facts and requires an external, non-internal, solid-state volume;
Linux uses `findmnt` plus `lsblk`, rejects non-local or ambiguous filesystems,
and requires every physical device to be non-rotational on an external USB or
Thunderbolt transport. `NITRO_FILE_VIEWER_EXTERNAL_SSD_ROOT` may constrain the
expected root but cannot override a failed hardware probe. Each phase retains
and compares a normalized attestation digest, device identity, mount, and
volume identity. Each target process is also pinned to its retained workspace
for platform temporary APIs: Foundation and the C++ filesystem use `TMPDIR`,
while the JVM uses both `TMPDIR` and `java.io.tmpdir`. Failed workspaces and
sealed failure evidence remain on the SSD so crash, timeout, or sanitizer
reproducers are not removed by cleanup. Replay any completed campaign with:

```sh
node scripts/verify-fuzz-evidence.mjs verify \
  --evidence-root .artifacts/fuzz/<target>/campaign-<UTC> \
  --required-duration-seconds 3600
```

The three 2026-08-14 logs cited below predate this provenance format. Their
recorded durations and results remain useful historical evidence only because
they do not prove which exact sources, harness, corpus, or binary ran. The
source-bound 2026-08-28 campaigns below supersede that provenance gap; current
and retained verifier replays pass at the required 3,600 seconds, so SEC-06 is
`PASS`.

The repository runs deterministic mutation smoke tests against both native
format detectors. The checked-in DOCX, DOC, PDF, and UTF-8 text fixtures seed
four mutation strategies:

- truncation at a deterministic offset;
- one to eight deterministic bit flips;
- zero to 64 bytes of appended garbage; and
- zeroing a bounded contiguous region.

Each platform processes 512 mutated inputs with a 16 MiB declared ZIP
expansion ceiling and a 20-second suite ceiling. Every detector outcome is
accepted—successful identification or a typed rejection—but a crash, hang,
out-of-bounds access, or source-byte modification fails the suite. The random
sequence is fixed, so a failure is reproducible.

Run the suites locally with:

```sh
corepack yarn test:ios-detector-mutations
corepack yarn test:android
```

`test:ios-native` includes the iOS mutation suite. GitHub CI runs the Swift
suite on macOS and the Kotlin suite on Linux as part of the platform jobs.

The Swift detector also has a deterministic coverage-guided target. It uses
LLVM instrumentation-profile counters from the production
`FileFormatDetector.swift` object, retains a candidate in its in-memory corpus
only when that candidate executes a previously unseen counter, and covers all
supported extension and text-encoding selectors. Its mutations include bit
flips, insertion, deletion, overwrites, truncation, corpus splicing, and format
or encoding changes. Every execution reasserts the view-only source-byte
invariant. Source fixtures, selector-prefixed seed executions, mutations, and
the production entry point all enforce the same 2 MiB input ceiling; an
oversized source is rejected before compilation. The exact transformation
manifest also binds the five inline
header/control seeds generated by the Swift harness. Run the default
2,000-mutation gate with:

```sh
corepack yarn test:ios-detector-fuzz
```

Override `NITRO_FILE_VIEWER_FUZZ_RUNS` for a larger mutation minimum. Set
`NITRO_FILE_VIEWER_FUZZ_SECONDS=3600` for the release campaign: the runner
continues until both the mutation and duration minimums are met. Release-length
runs automatically enable AddressSanitizer and reject an explicit
`NITRO_FILE_VIEWER_IOS_FUZZ_SANITIZER=none`; short developer runs may still use
`none`, or opt into `address`. Before compiling the full ASan target, the runner
builds the retained minimal C probe with `xcrun clang -fsanitize=address` and
requires it to reach `main` within 10 seconds. The staged Swift target is then
Node-supervised and must emit its retained-source startup marker within 15
seconds; a pre-`main` runtime hang is killed and cannot masquerade as campaign
duration. The selected Apple developer toolchain is fixed before compilation,
every invoked tool is resolved from it with `xcrun`, and release fuzzing fails
closed rather than dropping ASan when that runtime is incompatible. On this
host, the explicit default for address-sanitized runs is
`/Library/Developer/CommandLineTools`; override that single selection with
`NITRO_FILE_VIEWER_IOS_DEVELOPER_DIR` or `DEVELOPER_DIR`. The runner never
retries a failed selected toolchain with a different one. Its identity record
binds the canonical developer directory, selection source, SDK
path/version/build and settings hash, CLT receipt when applicable, resolved
Swift frontend/compiler, Clang, linker and LLVM tool paths and hashes, the
selected ASan runtime path and hash, and the exact Node executable used for the
retained startup supervisor. `xcodebuild -version` is recorded only for a full
Xcode selection because it correctly rejects the standalone Command Line
Tools. The runner records compiler, sanitizer,
coverage, requested and measured duration evidence under
`.artifacts/fuzz/ios-detector/campaign-*/campaign.log`, requires at least 60
instrumented counters and one mutation-discovered counter, then emits an
`llvm-cov` report. A two-second per-input process alarm also converts a detector
hang into a failed run. Each execution has an explicit autorelease pool because
the command-line process has no AppKit/UIKit event-loop pool; the runner also
fails if peak RSS exceeds 512 MiB. A successful run removes its private
temporary input. A crash or timeout leaves the complete selector-prefixed
`current-input.bin` under the process-specific
`nitro-file-viewer-detector-fuzz-*` temporary directory for exact
reproduction.

The first duration attempt on 2026-08-14 was correctly rejected after the OS
terminated the runner with signal 9 before 3,600 seconds. It had no sanitizer
diagnostic, but exposed command-line Foundation temporary objects surviving too
long without a per-input autorelease pool. The failed 1,214-byte log is retained
at `.artifacts/fuzz/ios-detector/campaign-20260814T151152Z.log`, SHA-256
`e5135d0fb7c1ecfe0847418ba770186c8662c205e77c1ec5976682d8ec60eea9`;
its last payload is retained separately for diagnostic review and is not
claimed as a crashing detector input. After the lifetime fix, a 30.002-second
regression completed 28,604 mutations at 19,169,280 bytes peak RSS, retained 28
novel inputs, reached 105/157 counters, and reported 77.62% line / 72.51%
region coverage. Its 1,576-byte log is
`.artifacts/fuzz/ios-detector/campaign-20260814T155441Z.log`, SHA-256
`db8cfd2616a23539780146d6047d7ae604cc0d63bd63442a1deae24916afdd89`.
This short regression validates the harness fix; it is not the required
60-minute result.

On macOS 26.6.2 arm64, Xcode 26.0.1's ASan runtime hangs inside its own
initialization before `main` for both minimal C and Swift programs. The bounded
probe reports and retains that selected-toolchain blocker within 10 seconds.
The already-installed Apple Command Line Tools 26.6 toolchain (Clang 21.0.0,
Swift 6.3.3 and macOS 26.5 SDK) passes the same retained probe and a bounded
address-sanitized detector smoke, so no sanitizer downgrade or toolchain
installation is needed. The completed source-bound campaign below uses this
exact CLT path.

The corrected release-duration campaign then completed 2,899,494 mutations in
3,600.082 seconds at 19,906,560 bytes peak RSS. It retained 31 novel inputs in
a 51-input corpus, reached 108/157 production counters, and reported 79.04%
line / 73.93% region coverage. It left no current-input, crash, timeout, leak,
or out-of-memory reproducer. The 1,584-byte log is retained at
`.artifacts/fuzz/ios-detector/campaign-20260814T155713Z.log`, SHA-256
`7c185b83662fb85b553d58b8960c4f53ac3f9c9b99a08a36e4714c901349501a`.
This historical run met the duration/result threshold, but predates exact
source-bound evidence and remains supporting history. It also does not prove
PDFKit or LibreOffice filters safe.

The source-bound 2026-08-28 ASan campaign at
`.artifacts/fuzz/ios-detector/campaign-20260828T213302Z` completed 2,468,751
mutations in 3,600.001 seconds, retained 30 novel inputs in a 52-input corpus,
reached 110/158 edges, and stayed below its 512 MiB RSS cap at 530,186,240
bytes. It reported 79.32% line, 75.83% region, and 68.75% function coverage
with zero findings or current reproducers. Its manifest and 100-row sealed
evidence-ledger hashes are inventoried in the repository-only
release-readiness audit.

Android uses the pinned Apache-2.0 Jazzer 0.30.0 runtime in a repository-only
standalone Kotlin/JVM build. Neither the runner nor Jazzer enters the library
AAR, npm package, or a consuming application. The generator emits a bytewise-
sorted manifest that binds every transformed seed to the exact source fixture,
selector, encoding selector, and stream/file-backed byte, with exactly one
`fileBacked=0` and one `fileBacked=1` seed per source. The isolated build
compiles the retained production detector, harness, and generated enums, stages
one explicitly ordered runtime classpath, and runs Jazzer only from that staged
copy. Jazzer applies its coverage-guided custom mutator and JVM security hooks,
enforces a two-second per-input timeout and a 2 MiB input ceiling, and leaves
failure artifacts in the retained SSD workspace. Passing evidence requires one
exact terminal line and validates its mutation, coverage, feature, corpus-byte,
current input-limit, executions-per-second, and peak-RSS fields.

The default campaign uses a fixed random seed and 2,000 executions:

```sh
corepack yarn test:android-detector-fuzz
```

The 2026-08-13 RN 0.87 local run grew coverage from 221 seeded edges to 256
edges and 452 features without a crash or source-byte mutation. Set
`NITRO_FILE_VIEWER_FUZZ_RUNS` for a larger fixed campaign, or set
`NITRO_FILE_VIEWER_FUZZ_SECONDS=3600` for the release campaign. Duration mode
lets Jazzer run until `max_total_time`, fails if the independently measured
duration is shorter, and retains the complete campaign plus any failed
workspace under `.artifacts/fuzz`. Both short targets are bounded to five
minutes in CI.

The 2026-08-14 release-duration Android campaign completed 1,985,799 Jazzer
executions in 3,601 engine seconds and 3,609.153 measured seconds. It reached
324 coverage edges and 689 features, retained 143 corpus inputs, and left no
crash, timeout, leak, or out-of-memory reproducer. The 229,487-byte log is
retained at
`.artifacts/fuzz/android-detector/campaign-20260814T151208Z.log`, SHA-256
`a600f355cea04eda5528e2a1a896e903d6846c9ec634bc2014ca05c946f7f5cc`.
This historical run met the duration/result threshold, but predates exact
source-bound evidence and remains supporting history. It also does not prove
the renderer engine safe.

The source-bound 2026-08-28 Jazzer 0.30.0 campaign at
`.artifacts/fuzz/android-detector/campaign-20260828T213302Z` completed 2,493,963
executions in 3,606.197 measured seconds (3,601 engine seconds), reached 324
edges and 690 features, and retained 145 corpus inputs / 8,193,024 bytes. Peak
RSS was 1,084,227,584 bytes under the 2 GiB cap; findings and current
reproducers were zero. Its manifest and 523-row sealed evidence-ledger hashes
are inventoried in the repository-only release-readiness audit.

The project-owned C++ LibreOfficeKit bridge boundary has a third deterministic,
coverage-guided campaign. Production container preflight, ZIP/XML streaming,
relationship/formula graphs, tile-size arithmetic and the exact rectangle, Calc
reference/cursor, transferable-text, and JSON-string routines used by the
engine bridge are compiled with LLVM trace-PC-guard instrumentation and
UndefinedBehaviorSanitizer. The immutable production inventory includes the
legacy PowerPoint crypto implementation used by the bridge, and the retained
harness resolves headers only from that production snapshot. The mutation loop retains only inputs that
execute a new production guard and covers bit flips, insertion, deletion,
overwrite, truncation, splicing, and operation changes. Run:

```sh
corepack yarn test:libreoffice-bridge-fuzz
```

The default is 5,000 mutations with an 8 KiB input ceiling and a fixed seed.
Seed paths are loaded in explicit UTF-8 bytewise order, so filesystem iteration
order cannot change the deterministic campaign. The corpus manifest records an
exact identity transformation for every source seed. Set
`NITRO_FILE_VIEWER_BRIDGE_FUZZ_RUNS` for a larger mutation minimum. Set
`NITRO_FILE_VIEWER_BRIDGE_FUZZ_SECONDS=3600` for the release campaign: the
runner continues until both the requested mutation count and minimum duration
have been satisfied. It records the requested duration, sanitizer, coverage
mode, compiler identity, executed mutations, measured elapsed time, and final
coverage in `.artifacts/fuzz/libreoffice-bridge/campaign-*/campaign.log`; a sanitizer
failure retains both that log and the current reproducer. The 2026-08-13
run expanded coverage from 1,994 seeded counters to 2,359 of 10,179
instrumented counters and retained 146 new inputs without a crash or source
mutation. The
checked-in seed corpus includes shared/array OOXML and repeated/matrix ODF
formula containers and is persistent. Each candidate is also written under
the SSD-backed failed workspace before execution and removed only after a
successful return, so a sanitizer failure leaves the exact reproducer. CI can
upload that retained workspace when the campaign fails.

### Reproducer review and minimization

Never promote an unreviewed crash artifact directly into the checked-in
corpus. First record the failing campaign log, compiler identity, source commit,
original artifact SHA-256, and the shortest content-free diagnostic line that
uniquely identifies the failure. Then minimize against a freshly compiled
UBSan replay target:

```sh
scripts/minimize-libreoffice-bridge-reproducer.sh \
  .artifacts/fuzz/tmp/libreoffice-bridge.FAILED_RUN/retained-corpus/current-input-12345 \
  .artifacts/fuzz/libreoffice-bridge/minimized-issue-123.bin \
  'NitroLibreOfficeKitParsing.cpp:123: runtime error:'
```

The signature is matched literally, not as a shell or regular expression. The
tool requires three identical baseline reproductions, uses bounded delta
debugging with a five-second per-replay timeout and 2,000-execution ceiling,
then requires three minimized confirmations. It refuses to overwrite output
and emits a sidecar report containing the original, minimized, and replay-
binary SHA-256 values. Review both inputs, the diagnostic, and the relevant
production change before copying the minimized file into
`tests/corpora/libreoffice_bridge`; add a named regression assertion, run the
bridge unit and short fuzz suites, and retain the reviewed report with the
release evidence. A changed diagnostic, non-reproducible input, timeout, or
exhausted execution budget is not an approved minimization.

## What this proves

The mutation suites catch deterministic boundary regressions in the project-owned signature,
CFB/OLE-header, classic-ZIP central-directory, and text-prefix inspection code.
The coverage-guided Swift, Kotlin, and C++ bridge targets additionally prove that corpus
retention is driven by production-code execution feedback. All targets continuously verify
that detection leaves input bytes unchanged.

The latest release-duration C++ bridge campaign includes persistent OOXML
structured-reference, table calculated/totals-formula, workbook-defined-name,
qualified-local-name, caller-context table-name, active-content and external-
relationship seeds. On 2026-08-14 its UBSan and trace-PC-guard run completed
3,600.000 seconds and 8,284,193 mutations, grew coverage from 1,994 to 3,219 of
10,179 guards, and retained 451 new coverage inputs without leaving a crash
reproducer. The 308-byte campaign log is retained at
`.artifacts/fuzz/libreoffice-bridge/campaign-20260814T130155Z.log` with SHA-256
`97f5c83fcd02cd6052ef79d4a1e1eff107dab2f5c18bb04fa0bdc2de66eb3b4a`.
It met the historical duration/result threshold but predates the source-bound
evidence format and remains supporting history.

The source-bound 2026-08-28 UBSan campaign at
`.artifacts/fuzz/libreoffice-bridge/campaign-20260828T213302Z` completed
5,443,653 mutations in 3,600.000 seconds, grew coverage from 1,867 to 3,047 of
13,671 counters, retained 450 novel inputs, and left zero findings or current
reproducers. Its manifest and 508-row sealed evidence-ledger hashes are
inventoried in the repository-only release-readiness audit.
All three 2026-08-28 roots bind and reverify their exact inputs and staged
artifacts, the same hardware-backed external-SSD attestation, and independently
replay with the current and retained verifier at 3,600 seconds.

This closes the project-owned detector/bridge duration-and-provenance
requirement in SEC-06; it does not establish LibreOffice/PDF renderer-engine
safety, hostile physical-device behavior, containment, network silence, or any
other security gate.

Reproduce the three source-bound release campaigns with:

```sh
NITRO_FILE_VIEWER_FUZZ_SECONDS=3600 \
  corepack yarn test:ios-detector-fuzz

NITRO_FILE_VIEWER_FUZZ_SECONDS=3600 \
  corepack yarn test:android-detector-fuzz

NITRO_FILE_VIEWER_BRIDGE_FUZZ_SECONDS=3600 \
  corepack yarn test:libreoffice-bridge-fuzz
```

### Pinned LibreOffice filter campaign

The project-owned bridge campaign above does not execute LibreOffice's import
filters. A separate host-runtime harness now opens and minimally tile-renders
mutated Writer, Calc, and Impress inputs through the production bridge. It uses
all 32 manifest-verified Office/OpenDocument fixtures, including the encrypted
and Unicode-password variants. Passwords are sent over the worker's standard
input rather than exposed in its command line.

Every input runs in a fresh process and profile with fixed CPU, memory,
file-size, descriptor, wall-time, worksheet, row, column, input-size, and
captured-output limits. Linux uses `RLIMIT_AS`; macOS uses an in-worker Mach
resident-memory watchdog because Darwin rejects finite `RLIMIT_AS` values.
macOS workers run under a `sandbox-exec` no-network policy. Linux workers run in
a bubblewrap network namespace, or in a dedicated container whose only network
interface is loopback; the runner fails closed if it cannot establish either
boundary. A timeout, signal, nonzero exit, excessive output, or input
modification is a finding. The campaign reconstructs and retains the exact
original mutation supplied to the worker plus a JSON report containing the
post-execution readability and hash, continues until both its mutation and duration budgets are met,
and exits nonzero after emitting the complete summary. Retention is bounded to
256 uniquely campaign-named findings by default and can be lowered with
`NITRO_FILE_VIEWER_FILTER_FUZZ_MAX_FINDINGS`. Successful inputs and all private
profiles are removed. Manifest hashes are checked before and after the
campaign. The worker explicitly destroys its document and bridge engine before
using `_exit(0)` on successful outcomes; this avoids an upstream macOS
process-global clipboard destructor fault without hiding parser, render,
bridge-cleanup, sanitizer, signal, output, timeout, or memory-limit failures.

The deterministic mutator combines raw changes with rebuilt, CRC-correct ZIP
containers and geometry-preserving CFB sector mutations. The ZIP path
decompresses an XML or relationship entry, changes one textual byte, and
rebuilds both directories so more candidates reach the actual filter. The CFB
path preserves the complete header and avoids known FAT and directory sectors.
Neither strategy proves that a candidate reaches every internal parser path.

Build a clean macOS host runtime from the same pinned Collabora revision and
security patch set used by the mobile artifacts:

```sh
NITRO_BUILD_JOBS=4 \
NITRO_FILE_VIEWER_MIN_FREE_GIB=50 \
bash scripts/libreoffice/build-filter-host-runtime.sh \
  /absolute/path/to/clean-pinned-collabora-checkout
```

The builder refuses a mismatched revision or configuration, applies the same
audited security and no-TLS compatibility patch sets as the iOS runtime,
preserves the 50 GiB SSD floor, verifies the `cokit_hook_2` export, and writes
a hash-bound `filter-host-runtime.env` provenance record. Run a short local
campaign with that runtime and its exact COKit headers:

```sh
LIBREOFFICE_INSTALL_PATH=/path/to/CollaboraOffice.app \
LIBREOFFICE_SOURCE_ROOT=/path/to/pinned/collabora-checkout \
LIBREOFFICE_INCLUDE_ROOT=/path/to/pinned/collabora-checkout/engine/include \
corepack yarn test:libreoffice-filter-fuzz
```

On Linux, `LIBREOFFICE_INSTALL_PATH` is the installation root containing the
`program` directory. For release evidence, use:

```sh
NITRO_FILE_VIEWER_FILTER_FUZZ_SECONDS=3600 \
LIBREOFFICE_INSTALL_PATH=/path/to/libreoffice/instdir \
LIBREOFFICE_SOURCE_ROOT=/path/to/pinned/collabora-checkout \
LIBREOFFICE_INCLUDE_ROOT=/path/to/pinned/collabora-checkout/engine/include \
corepack yarn test:libreoffice-filter-fuzz
```

The duration and mutation count are both minimums. Evidence is retained under
`.artifacts/fuzz/libreoffice-filters/campaign-*.log` with the source revision,
runtime and worker SHA-256 values, compiler and Node identities, isolation mode,
resource limits, mutation counts, and measured duration. It also records
clean/dirty worktree state plus individual SHA-256 values for the exact bridge,
parser, project headers, worker, JavaScript driver, shell wrapper, and fixture
manifest, so a dirty local campaign is still bound to its actual test inputs.
UBSan instruments the
project-owned worker and bridge, not an ordinary prebuilt LibreOffice runtime;
an engine sanitizer claim requires a separately attested sanitized runtime.

The harness rejects a runtime unless its library hash, exact COKit header
hashes, source revision, applied security patch set, platform attestation, and
generated build metadata agree. The pinned-header compile,
structured-mutator tests, failure retention, and fail-closed evidence contract
pass locally. The production bridge also supplies `Batch=true` alongside its
macros-off options, causing Collabora to set `Silent=true` and cancel dialogs
instead of waiting for unavailable UI on malformed documents.

On 2026-08-20 a deterministic 32-input pre-fix campaign completed its full
115.957-second budget and retained six idle timeout findings across Writer,
Calc, and Impress. Replaying the same deterministic seed/iteration sequence
after adding the non-interactive batch option completed all 32 mutations in
30.338 seconds with zero findings and unchanged fixture hashes. The passing
1,608-byte log is retained at
`.artifacts/fuzz/libreoffice-filters/campaign-20260820T154056Z.log`, SHA-256
`6a1405881d6c440c1523b7e4560a70f0b7d862bf1c5b1233a6b2dde4dcf9142e`.
This is a bounded regression run, not the required 60-minute result.

The first full pinned-runtime campaign started at `20260820T162950Z` and ran
3,987 mutations for 3,601.992 measured seconds. It retained one structured-ZIP
finding at iteration 1,014 and left all 40 fixture hashes unchanged. The
14,765-byte reproducer has SHA-256
`613617504343266c0c4524d76b2c29a936eeeee132a62eb331b17c0338dd2179`;
its 4,108-byte sidecar has SHA-256
`645318762eb56c0ec7b20fb6440f9c20b339d6d4eaad829ec4914052cb912c36`.
The 3,441-byte campaign log has SHA-256
`3a45b44a35035e7fbdfcc724b9b22d1ffdf4604e6f7dfbadfe6f92680bbec6ac`.
The finding changes one decompressed byte in `docProps/app.xml`, turning
`encoding="utf-8"` into unsupported `encoding="vtf-8"`; Collabora aborted in
`SfxObjectShell::ImportFrom` instead of returning a document error. Three
network-denied replays produced the same import signature and exit code 1; the
10,395-byte replay log has SHA-256
`36bdb167d448df6ebd92ddc79be5a896590ba9cfb62b0d3819dcce9bb6038449`.

The production preflight now rejects unsupported XML encoding declarations as
corrupted containers before engine initialization, and the filter worker uses
that same boundary. The exact retained input now exits 0 with
`FILTER_PREFLIGHT_REJECTED`; its 40-byte post-fix log has SHA-256
`2c9d60d38bdb0cde3e6f9904301c4c22c1a01ed5bf8e7d58a2eb66644c0e60c6`.
The reproducer is promoted as
`tests/corpora/libreoffice_bridge/office-container-invalid-xml-encoding`, and
the native test covers both accepted `UTF-8` and rejected `vtf-8` declarations
inside deflated XML parts. A post-fix 32-input pinned-runtime replay completed
in 23.233 seconds with zero findings and unchanged fixtures; its 2,323-byte log
has SHA-256
`9e1a23faa14b0e66fbb4206106d2578e7f621094249d5409e915b882ff61919c`.
The corrected pinned-runtime campaign completed 5,211 mutations in 3,600.380
seconds: 3,522 raw, 818 structured ZIP, and 871 structured CFB mutations. It
reported zero findings, retained zero reproducers, kept all 40 fixture hashes
unchanged, and emitted `FILTER_FUZZ_RESULT=pass` with empty terminal stderr.
The 3,580-byte campaign log has SHA-256
`1c89667db3445267e4ba27b4a413911d8d63e8ca25e8a1e412abdf2f27f9659c`;
the 3,763-byte terminal stdout has SHA-256
`e22d61388e08c344202cca8b291b4a5b333b5d708060e8994eb0ef59851910fc`.
The matching no-network host integration then verified all 32 renderer-backed
fixtures, simultaneous Writer/Calc/Impress isolation, and 50
open/render/close cycles per family. Its 1,632-byte stdout has SHA-256
`4c5f6c05d943c03ea26696619f0061643246152f2ad2423886947688199f3077`;
stderr contains only three bounded Fontconfig cache warnings from the
disposable profile and has SHA-256
`4ee2c027769b988771396bd57ea0f6a3d450c3865c81f530b4cade0119a1c3dc`.

## What remains before 1.0

The native detector and bridge targets are coverage-guided, but they are not
complete parser or engine assurance. Release work still requires:

- execution of the documented review/minimization procedure for any future
  native-bridge crash before it is promoted into the regression corpus;
- malformed PDF campaigns against each platform PDF implementation;
- review and expansion of the structured ZIP/CFB seed corpus when campaign
  coverage or retained filter diagnostics expose shallow paths;
- per-change short runs and scheduled multi-hour runs with archived coverage,
  sanitizer, timeout, and crash results.

No mutation result is evidence that LibreOfficeKit, PDFKit, or Android
`PdfRenderer` is memory-safe. Those engines need their own process-boundary and
hostile-input evidence.
