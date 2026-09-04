# Performance budgets

Performance is measured on release builds using representative low- and
mid-range physical devices. Debug numbers are diagnostic only. A published
threshold passes only when three consecutive runs pass on each required device
class; medians do not hide a single run above the hard limit.

| Metric                                   |                Initial target |
| ---------------------------------------- | ----------------------------: |
| JS-thread blocking per imperative call   |                        < 4 ms |
| First progress event after source change |                      < 100 ms |
| First PDF page, 10 MB local file         |                      < 750 ms |
| First text viewport, 5 MB UTF-8 file     |                      < 350 ms |
| First CSV/TSV viewport, 100k rows        |                    < 1,000 ms |
| Cached page/slide navigation             |                      < 100 ms |
| Steady scrolling                         |              55+ FPS at 60 Hz |
| Cancellation acknowledgement             |                      < 100 ms |
| Native render cache                      | <= configured `maxCacheBytes` |

### 1.0 renderer-family acceptance budgets

The standard Office scenarios are a Writer document no larger than 5 MiB and
50 laid-out pages, a Calc workbook no larger than 10 MiB and 100,000 used
cells, and an Impress document no larger than 10 MiB and 100 slides. The
standard PDF scenario is a visually populated 10 MiB, 100-page document. Test
fixtures must exercise real visible content; padding an otherwise small file
does not qualify.

| Metric                                       | PDF/text/delimited limit | Writer limit | Calc limit | Impress limit |
| -------------------------------------------- | -----------------------: | -----------: | ---------: | ------------: |
| Cold source-to-ready                         |                 1,000 ms |     3,000 ms |   4,000 ms |      3,000 ms |
| Warm source-to-ready                         |                   600 ms |     1,500 ms |   2,000 ms |      1,500 ms |
| Search to final result                       |                 1,000 ms |     1,000 ms |   1,500 ms |      1,000 ms |
| Cached page/sheet/slide navigation           |                   100 ms |       150 ms |     200 ms |        150 ms |
| First visible tile after navigation          |                   250 ms |       350 ms |     400 ms |        350 ms |
| UI-thread stall caused by viewer work        |                   100 ms |       100 ms |     100 ms |        100 ms |
| 60 Hz interaction frame rate                 |                 >=55 FPS |     >=55 FPS |   >=55 FPS |      >=55 FPS |
| Frames over 16.67 ms                         |                     <=5% |         <=5% |       <=5% |          <=5% |
| Peak viewer-attributed resident-memory delta |                <=192 MiB |    <=512 MiB |  <=512 MiB |     <=512 MiB |
| Post-close retained delta after 10 seconds   |                 <=24 MiB |     <=32 MiB |   <=32 MiB |      <=32 MiB |

The standard Impress threshold applies to a representative text-led deck, not
to every possible 100-slide presentation. The deterministic standard fixture
contains 100 visibly populated slides, four text boxes per slide, Unicode text,
and a unique final-slide search marker. Its canonical artifact is 262,282 bytes
with SHA-256
`a881077ab5b979c73ce328ebea04cf58ca9aa96b5f457f952c82cb4414ffc0d5`.
The generator normalizes ZIP timestamps, relationship IDs, shape creation IDs,
slide creation IDs, and archive entry order; two isolated generations must be
byte-for-byte identical. A separate 286,227-byte complex-object stress deck
(SHA-256
`ec4e198231b1077d2ba5403a057045688a95160bc3065d37439b563fcdfe2184`)
retains 99 tables and 100 notes pages. It uses explicit 4,000 ms cold and
3,500 ms warm diagnostic ceilings and cannot be substituted for the standard
fixture when publishing the 3,000/1,500 ms threshold.

### Current physical-iPhone Office diagnostic

On 2026-08-27, a Release build on a physical iPhone 12 running iOS 18.5
produced the following source-stage measurements. The standard and stress
fixtures both met their respective limits in the focused runs:

| Family and phase      | Source-to-ready | Preflight | Engine init | LibreOffice open |   Search |
| --------------------- | --------------: | --------: | ----------: | ---------------: | -------: |
| Writer cold           |       666.51 ms |         — |           — |                — |        — |
| Writer warm           |       295.85 ms |         — |           — |                — |        — |
| Calc cold             |     1,085.43 ms |         — |           — |                — |        — |
| Calc warm             |       506.64 ms |         — |           — |                — |        — |
| Impress standard cold |     1,430.21 ms |  88.44 ms |   540.38 ms |        756.29 ms | 34.63 ms |
| Impress standard warm |       541.15 ms |  87.46 ms |     0.01 ms |        405.88 ms | 21.97 ms |
| Impress stress cold   |     3,567.47 ms | 157.14 ms |   491.89 ms |      2,868.82 ms | 97.58 ms |
| Impress stress warm   |     2,798.77 ms | 150.72 ms |     0.03 ms |      2,603.43 ms | 74.97 ms |

The phase split shows that complex-deck import inside LibreOffice, rather than
JavaScript or preflight, dominates the stress result. Removing close-time
engine trimming did not improve the warm import time and was reverted.

An app-scoped Activity Monitor trace of the complex-deck scenario contains 17
samples over 20.35 seconds. The analyzer reports a 173.08 MiB peak physical
footprint, 172.55 MiB while the viewer remained open, and a 380.80 MiB peak
resident size, below the 512 MiB Office ceiling. A Time Profiler capture also
attributes the dominant work to the native LibreOffice worker; sampled
JavaScript and main-thread work were small by comparison. The trace, raw
exports, and reproducible analyzer are under
`.artifacts/performance/ios-time-profiler-candidate-i-20260827-a`.

These are physical-device diagnostics, not the final published-threshold
acceptance record. Fixture canonicalization and later source changes require a
new exact packed candidate, three consecutive four-family runs, peak and
post-close memory capture for every family, measured frame performance, and the
remaining 50-cycle lifecycle matrix.

The 50-cycle lifecycle run has additional hard limits: no surviving project
session or temporary store, no crash/ANR/watchdog termination, final retained
memory no more than 32 MiB above the first warmed-and-closed cycle, and a
least-squares retained-memory slope no greater than 1 MiB per cycle. Cache
bytes must never exceed the configured cap. Temporary bytes must return to the
pre-run baseline after the final close.

Cancellation and source replacement must detach the obsolete view within 100
ms, suppress every stale ready/result event, and clean its temporary store
within 10 seconds. Background/foreground and memory-pressure runs must restore
the current position without reopening the source and must reduce regenerable
cache bytes to the configured pressure target within five seconds.

Every format provider must report cold open, first viewport, peak resident
memory, search latency, scroll/navigation frame rate, cancellation, cleanup,
and source size/complexity. Measurements must be repeated before and after
optimization. A smaller synthetic check does not prove a large-format budget.
Ready PSS/RSS snapshots, synthetic swipes, and emulator results are useful
diagnostics but cannot substitute for peak sampling and measured frame times
on physical devices.

### Required device and run matrix

- iOS 15.1 floor device or the oldest supported hardware available, plus one
  current iPhone/iOS combination.
- Android API 24 low-range hardware, one representative middle API/device,
  and the latest supported API on current mid-range hardware.
- Exact non-debuggable `1.0.0-rc.1` binaries with their hashes recorded.
- Three consecutive passing runs per renderer family, device class, and
  published threshold after a reboot/thermal-state check.
- Cold runs clear only this application's process/cache state; warm runs reuse
  only documented in-app caches. No unrelated device state is modified.

The ordinary four-ABI Android Release example is built with optimized R8 and
resource shrinking enabled. On 2026-08-11 that build produced a 76,078,265-byte
APK, retained all four pinned Pdfium and project JNI libraries, passed the
56-entry ZIP / 28-entry 64-bit ELF 16 KB alignment gate, and preserved the
name-bound `PdfiumNative` class according to the generated R8 mapping. This is
packaging evidence, not a device performance result and is not directly
comparable to the fixture-bearing single-ABI emulator APK below.

## Current exact-source Android cancellation diagnostic

On 2026-08-22, the repository collector ran the same five-launch scenario set
on the dedicated API 35 arm64 Nitro emulator against the current curl 8.21.0
runtime. The collector now stream-hashes both the local and installed APK, so
engine-bearing apps larger than its former 256 MiB subprocess buffer do not
cause evidence collection to fail. It also retains every individual run in a
mode-0600 JSON record and binds that record from the Markdown summary.

The first raw-data run used 370,249,504-byte APK SHA-256
`dc253c65b33e6e7cc43e28bcaa767fde9c10c9e09eab4867dd7d4bb3143e3b9a`.
Four cancellation observations were below 100 ms, but the fifth reached
220.84 ms, reproducing a 284.07 ms outlier from the immediately preceding
summary-only run. The Android viewer acknowledged cancellation only after
full renderer and temporary-store teardown on the main thread.

The viewer now invalidates the load generation and detaches the obsolete view,
queues full renderer cleanup for the next main-loop turn, and emits the typed
`CANCELLED` acknowledgement immediately. The rebuilt non-debuggable Release
APK is 370,249,504 bytes with SHA-256
`9e3940bc140df43d4d6f430558fb18645a73200d8008604af954a94d5b3826e3`;
it passes no-network/private-service and 27-library 16 KiB ZIP/ELF gates. All
five post-change cancellation observations were below 100 ms at
21.81–63.41 ms (35.61 ms median). The TXT, CSV, and PDF open/search timings
also stayed below their initial latency limits, while emulator synthetic-swipe
jank remained above 5% in several cases and is not accepted as physical FPS
evidence.

Post-change report:
`.artifacts/performance/android-release-api35-rc1-current-20260822-cancel-ack.md`
(SHA-256
`c56a8d72f62f9e9962602624699756c48e50d264caec1e7630373f64331aaa96`).
Raw evidence:
`.artifacts/performance/android-release-api35-rc1-current-20260822-cancel-ack.json`
(SHA-256
`0ea39bbcac74dfd1e904a1e10e92b2c686a5fcf7fd5eb77e90b6ddfe67368c63`).
The before-change raw record is
`.artifacts/performance/android-release-api35-rc1-current-20260822-repeat.json`
(SHA-256
`2465370b6ac9c088dc9b7566c132911b5bf5e51997a881d1e830ad09bd4e7afb`).

This validates the Android acknowledgement ordering and collector fix on one
emulator. It does not satisfy the physical low-/mid-range device set, Office
families, peak/retained memory, real frame performance, or three-consecutive-
run publication gates.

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

The opt-in harness and collector implementation are repository-only. From a
full checkout, generate the private fixtures, build an arm64 Release APK with
the absolute fixture directory supplied to `benchmarkFixturesDir`, and run the
collector:

```sh
corepack yarn prepare:android-performance-fixtures

cd example/android
./gradlew :app:assembleRelease --no-daemon --console=plain \
  -PreactNativeArchitectures=arm64-v8a \
  -PbenchmarkFixturesDir=/absolute/project/.artifacts/performance/android-fixtures
cd ../..

corepack yarn evidence:android-performance \
  --serial emulator-5554 \
  --runs 5 \
  --apk example/android/app/build/outputs/apk/release/app-release.apk
```

The generated local report is retained under `.artifacts/performance` and binds
the results to the installed/local APK hashes without recording source paths,
file names, document text or search queries.

The Android PDF foundation uses a RecyclerView, a single renderer executor,
recycled page views, a bounded bitmap LRU, and the pinned Pdfium C runtime in a
permissionless worker. JNI returns only bounded metadata/text/geometry and
renders directly into Android bitmaps; document bytes never traverse JS or
Binder. Its 1x-4x zoom path grows only
the virtualized row geometry, applies focal horizontal offsets with image
matrices, reuses cached pixels during an active pinch, and commits a
cache-budgeted sharp render when the gesture ends. Release-emulator zoom/pan
evidence predates the Pdfium switch and is not a physical-device frame-time or
peak-memory result.
iOS delegates PDF viewport behavior to PDFKit.

CSV/TSV parsing is streaming and writes length-prefixed rows into a private disk store. The in-memory index contains row offsets rather than cell objects. Both platforms draw a two-dimensional grid directly and request only visible rows through bounded caches, so cell count does not translate into a view hierarchy or JavaScript payload. Parsing, search, and row reads run away from the UI thread; lifecycle generation checks prevent stale results from replacing a newer source.

TXT files below 2 MiB retain the single native text-control path. Larger TXT
files are decoded off the UI thread into bounded, length-prefixed UTF-8 pages;
only page offsets remain in the model, and reusable iOS/Android native views
load visible pages through caches capped by `maxCacheBytes`. Page-aware search
also remains native and off the UI thread. This is structural evidence for
bounded memory, not proof of the 5 MB physical-device latency/FPS budget.

Both platform viewers now purge those regenerable caches during backgrounding
and native memory pressure while retaining the active document, position and
search/navigation model. Android's threshold policy is unit-tested, and both
platforms use cache generations to reject late worker completions after a
purge. Foreground restoration and listener teardown compile in fresh Release
device-SDK builds. This is lifecycle design/build evidence; repeated
background/foreground cycles, peak RSS/PSS, and leak behavior still require
physical-device profiling.

The selected LibreOfficeKit adapter uses direct tiled rendering on native workers. Only visible tiles are requested; decoded pixels remain native and no document model or bitmap is base64-encoded or serialized through JSI. Android uses a byte-bounded bitmap LRU. iOS transfers tiles into Core Graphics without a Swift-side pixel copy, applies a hard per-tile ceiling and purges on memory pressure; proving a global `CATiledLayer` cache ceiling remains a release gate.

The implemented C++ bridge enforces overflow-safe tile geometry and a hard
per-tile byte ceiling before allocation. It serializes every Office/document
operation behind one native mutex and exposes owned pixel buffers through a C
ABI. The Swift and Kotlin views add visible-area scheduling, stale-generation
rejection and platform memory-pressure cleanup; the Android view additionally
provides an explicit bounded multi-tile LRU.

The lifecycle sweep gives both Office sessions a ticketed latest-wins search
coordinator: one native search may be in flight, only the newest same-epoch
replacement is retained, and epoch barriers keep clear-search and speaker-note
changes in FIFO order. Writer selection clearing is coalesced with the retained
search instead of queuing one native clear per keystroke. Swift and Kotlin unit
tests exercise replacement, follow-up drain, hard reset, cancellation, queued
barriers, and barriers that arrive while a search is in flight. iOS provider
events weakly identify their session, `close()` clears the event graph, closes
UIKit surfaces immediately, and serializes native document destruction off the
main thread.
Android bounds retained remote-close work to one worker plus sixteen queued
sessions with a best-effort nonblocking fallback. Its worker protocol now
fetches named worksheet metadata in batches of 32 and unnamed slide metadata
in batches of 1,024: the configured maxima require 16 Binder calls for 512
sheets and 10 calls for 10,000 slides instead of 1,024 and 10,000 individual
name/info calls. Android unit tests and a fresh dual-architecture iOS Release
consumer build pass. A current macOS host-runtime run also passes 50 independent
open/render/close cycles for Writer, Calc, and Impress: peak RSS growth is at
most 4,538,368 bytes and least-squares RSS slope is at most 93,846 bytes/cycle,
well below the predeclared 32 MiB and 1 MiB/cycle limits. Physical rapid-search
latency, simultaneous-viewer teardown, 50-cycle leak, and memory-growth
profiling remain required.

The focused current-source lifecycle/search/callback evidence is retained at
`.artifacts/lifecycle-search-callback-validation-20260826-a`; its replayable
evidence-tree ledger has SHA-256
`6bbaae9bec36a967eeaeca67813be639058f0bd11bf4214e195ba3e2f31f76ba`.
It binds the complete Swift native suite, seven focused Kotlin coordinator
tests, ten Node lifecycle/render-identity regressions, the exact tested source
hashes, and the commands used. This is host/unit evidence only and does not
replace any of the open physical-device lifecycle or performance gates above.

The exact-candidate-P Android arm64 performance host is separately retained at
`.artifacts/performance/android-exact-p-performance-host-20260829-a`. Its
373,247,986-byte side-by-side Release APK (`nitrofileviewer.example.performance`)
has SHA-256 `ef7eb47f9024662b942107c22d70bae2de328f5eb62222d388676b4f84c5198a`;
the static result has SHA-256
`3cd47b57d0270b64d3c3de0e6776f76325e072ab9f1fbcfbb7e6dc2337f8f439`,
and the 15-entry evidence ledger has SHA-256
`533c60f06d469912a0298cb100293b77b58b289367166a5d53285a9f0f5b39cb`.
The verified host accepts only six fixed fixtures and defines each requested
run as exactly 50 cycles in one process with explicit ready, clear, unmount,
fixture-cleanup, and cache-zero acknowledgements. The exact APK is installed on
the selected physical Pixel and its installed base APK stream-hash matches, but
the lifecycle collector has not run. It therefore supplies no device timing,
frame, memory, cleanup, or threshold result and closes no physical gate.

The separate full current-source Android JVM run is retained at
`.artifacts/android-current-unit-validation-20260826-a`; all 95 tests across
25 suites pass with zero failures, errors, or skips after all 45 Gradle tasks
were forced to execute offline from the project-isolated SSD cache. Its
replayable source/input/JUnit evidence ledger has SHA-256
`7724a76e3ff5f83dc8241abc08ef269077f503e914cc7bad21da2352d92dddde`.
This likewise remains host/unit evidence rather than a physical performance or
lifecycle result.

The current hardened, direct-linked iOS Release build establishes a size
baseline, not a budget pass: the distributable external runtime is 782 MB
instead of roughly 12 GB of unstripped build inputs (231 MiB as a compressed
diagnostic archive); the clean unsigned current-source example app is 343 MB,
its executable is 176 MB, and the unpruned engine resource tree is 148 MB. An
earlier diagnostic executable strip reached 120 MB, but that operation has not
been repeated on the current artifact and is not normal build output. Final
download/installed-size budgets and any pruning decision require signed archive
measurements plus the complete device fixture suite.

The iOS runtime assembler strips archive DWARF sections for distributable
developer artifacts while retaining code and global link symbols. Full engine
debug sections are an explicit symbolication-build option and must be stored
separately from normal dependency downloads.
