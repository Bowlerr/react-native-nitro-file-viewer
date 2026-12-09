# Performance budgets

Measure Release builds on representative low-/mid-range physical hardware. Debug, emulator, synthetic-swipe and ready-only memory samples are diagnostics. A published threshold requires three consecutive passes for every required renderer/device class; a median cannot hide one hard-limit failure. Bind the exact package, native runtime, fixture, built/installed app and tool identities.

| Initial metric | Limit |
| --- | ---: |
| JS-thread blocking per imperative call | <4 ms |
| First progress event after source replacement | <100 ms |
| First PDF page, 10 MB local file | <750 ms |
| First TXT viewport, 5 MB UTF-8 | <350 ms |
| First CSV/TSV viewport, 100k rows | <1,000 ms |
| Cached navigation | <100 ms |
| Steady 60 Hz scrolling | 55+ FPS |
| Cancellation acknowledgement | <100 ms |
| Native render cache | <= configured `maxCacheBytes` |

### 1.0 renderer-family acceptance budgets

Use visibly populated fixtures: Writer <=5 MiB/50 laid-out pages; Calc <=10 MiB/100,000 used cells; Impress <=10 MiB/100 slides; PDF 10 MiB/100 pages. Padding a small file does not qualify.

| Metric | PDF/text/delimited | Writer | Calc | Impress |
| --- | ---: | ---: | ---: | ---: |
| Cold source-to-ready | 1,000 ms | 3,000 ms | 4,000 ms | 3,000 ms |
| Warm source-to-ready | 600 ms | 1,500 ms | 2,000 ms | 1,500 ms |
| Search to final result | 1,000 ms | 1,000 ms | 1,500 ms | 1,000 ms |
| Cached page/sheet/slide navigation | 100 ms | 150 ms | 200 ms | 150 ms |
| First visible tile after navigation | 250 ms | 350 ms | 400 ms | 350 ms |
| Viewer-caused UI-thread stall | 100 ms | 100 ms | 100 ms | 100 ms |
| 60 Hz interaction | >=55 FPS | >=55 FPS | >=55 FPS | >=55 FPS |
| Frames over 16.67 ms | <=5% | <=5% | <=5% | <=5% |
| Peak viewer-attributed resident delta | <=192 MiB | <=512 MiB | <=512 MiB | <=512 MiB |
| Retained delta 10 s after close | <=24 MiB | <=32 MiB | <=32 MiB | <=32 MiB |

The standard Impress fixture is text-led: 100 visible slides, four text boxes each, Unicode and a unique final-slide search marker. Canonical size is 262,282 bytes, SHA-256 `a881077ab5b979c73ce328ebea04cf58ca9aa96b5f457f952c82cb4414ffc0d5`. Two isolated generations must match after normalizing ZIP timestamps/order and relationship, shape and slide IDs. The separate 286,227-byte stress deck (`ec4e198231b1077d2ba5403a057045688a95160bc3065d37439b563fcdfe2184`) has 99 tables/100 notes pages and diagnostic cold/warm ceilings of 4,000/3,500 ms. It cannot replace the standard fixture or redefine its 3,000/1,500 ms limits.

After 50 open/render/close cycles, require no surviving project session/store, crash, ANR or watchdog termination; retained memory <=32 MiB above the first warmed-and-closed cycle and least-squares growth <=1 MiB/cycle. Cache bytes must stay within the configured cap; temporary bytes must return to baseline after final close.

Source replacement/cancellation must detach the obsolete view within 100 ms, suppress all stale ready/result events and remove its temporary store within 10 seconds. Background/foreground and memory-pressure tests must restore position without reopening the source and reduce regenerable caches to the configured pressure target within five seconds.

Every provider needs cold open, first viewport, peak resident memory, search, measured scrolling/navigation frames, cancellation, cleanup and source-complexity results, repeated before/after optimization. A smaller fixture, emulator result, synthetic gesture or ready RSS/PSS snapshot is not peak sampling or physical-device FPS evidence.

### Current physical-iPhone Office diagnostic

This heading preserves the original anchor; the results are historical, not a current-candidate pass. The 2026-08-27 Release diagnostic on iPhone 12/iOS 18.5 recorded cold/warm source-to-ready milliseconds: Writer 666.51/295.85, Calc 1,085.43/506.64, standard Impress 1,430.21/541.15 and stress Impress 3,567.47/2,798.77. Complex import dominated the stress case; removing close-time trimming did not improve it and was reverted.

The app-scoped trace had 17 samples over 20.35 seconds, with 173.08 MiB peak physical footprint and 380.80 MiB peak resident size. Native LibreOffice work dominated the sampled trace. Retained raw exports/analyzer are under `.artifacts/performance/ios-time-profiler-candidate-i-20260827-a`. Fixture canonicalization and later source changes require a new exact packed candidate, three consecutive four-family runs, peak/post-close memory for every family, real frame measurements and the remaining 50-cycle matrix. Those requirements are still open.

### Required device and run matrix

- iOS 15.1 floor device or oldest supported hardware available, plus a current iPhone/iOS combination.
- Android API 24 low-range hardware, a representative middle API/device, and latest supported API on current mid-range hardware.
- Exact non-debuggable candidate binaries and installed hashes. Historical `1.0.0-rc.1` evidence does not qualify another RC.
- Three consecutive passes per renderer family, device class and published threshold after reboot/thermal-state checks.
- Cold runs reset only this app's process/cache state; warm runs reuse only documented in-app caches. Do not alter unrelated device state.

R8/resource shrinking, retained native libraries, 16 KiB alignment, runtime verification and successful builds are packaging facts, not device performance passes.

## Current exact-source Android cancellation diagnostic

This anchor also names a historical diagnostic. On 2026-08-22 the API 35 arm64 emulator produced cancellation outliers of 220.84 ms and an earlier 284.07 ms because acknowledgement waited for renderer/store teardown on the main thread. The source fix invalidated the generation, detached the obsolete view, queued teardown and acknowledged immediately.

The rebuilt 370,249,504-byte Release APK (`9e3940bc140df43d4d6f430558fb18645a73200d8008604af954a94d5b3826e3`) recorded five acknowledgements at 21.81-63.41 ms (35.61 ms median). TXT/CSV/PDF initial timings stayed below their limits, but several synthetic-swipe jank results exceeded 5%. The collector now stream-hashes large local/installed APKs and retains each run in mode-0600 JSON. Raw/report/before-change hashes remain in the offline full text under the original `.artifacts/performance/android-release-api35-rc1-current-20260822-*` names.

This proves acknowledgement ordering and collector behavior for that emulator/artifact only: it closes no physical low-/mid-range, Office, peak/retained-memory, real-frame or three-run publication gate.

## Historical diagnostics

The full guide points to a separate release-report history for August 11 emulator, August 13 physical and August 14 React/Perfetto measurements; copying the guide does not preserve those separate measurements. It also describes later source-bound host/unit/build records. These are not current release-budget passes. In particular:

- The 2026-08-26 lifecycle/search/callback unit/host ledger and 95-test Android JVM run are source-bound unit evidence, not physical rapid-search, teardown, leak or memory proof.
- The exact-candidate-P performance APK was installed and hash-matched on a physical Pixel, but its 50-cycle collector had not run; installation proves no timing, frame, memory, cleanup or threshold result.
- Host Writer/Calc/Impress 50-cycle measurements do not replace the physical mobile matrix.
- Runtime/app sizes and a diagnostic executable strip are not signed download/installed-size budgets or isolated package overhead. Pruning filters/fonts/registries/resources needs the complete physical fixture suite first.

## Running the repository collector

The opt-in harness, generators and collector are repository-only. From the matching full checkout, generate private fixtures, build a Release arm64 APK with the exact absolute fixture directory, then collect:

```sh
corepack yarn prepare:android-performance-fixtures
cd example/android
./gradlew :app:assembleRelease --no-daemon --console=plain \
  -PreactNativeArchitectures=arm64-v8a \
  -PbenchmarkFixturesDir=/absolute/project/.artifacts/performance/android-fixtures
cd ../..
corepack yarn evidence:android-performance \
  --serial emulator-5554 --runs 5 \
  --apk example/android/app/build/outputs/apk/release/app-release.apk
```

That example is diagnostic emulator collection; choose the required physical target for acceptance. Retain `.artifacts/performance` reports and raw individual runs bound to both installed and local APK hashes. Collection must not record source paths, filenames, document text or search queries. Keep content-free diagnostics and exact fixture identities.

Implementation boundaries explain what to measure, not what already passed:

- PDF uses native virtualized views and a bounded renderer/cache; Android parsing is in a permissionless worker and iOS uses PDFKit. Historical zoom/pan emulator results predate the Pdfium switch.
- CSV/TSV streams into a private disk store with offset-only indexes and visible-cell native grids. TXT >=2 MiB uses off-thread, disk-backed pages and `maxCacheBytes`; neither design establishes large-file physical latency/FPS.
- Office work is serialized natively; document models/pixels do not traverse JS. Android has a byte-bounded multi-tile LRU. iOS has per-tile limits/purge behavior; a measured global `CATiledLayer` ceiling remains open.
- Generation checks and latest-wins search/barriers reject specific generation-bound search/render completions; view detachment is immediate and native destruction is serialized. Same-URI/untagged reload handling and physical lifecycle correctness remain unproved. Android retained-close work is bounded to one worker plus 16 queued sessions; batched sheet/slide metadata reduces calls. Unit/build coverage is not rapid-search, concurrent teardown, background/foreground or leak profiling.
- Background/pressure purge retains the active position/model and rejects late worker completions. Repeated physical cycles and peak/post-close measurements are still required.

Keep normal release engine debug sections separate for symbolication. Default iOS assembly strips DWARF while retaining executable code/global link symbols; `NITRO_FILE_VIEWER_KEEP_ENGINE_DEBUG_SYMBOLS=1` is a source-build symbolication option, not the ordinary dependency download.

## Offline full text

The full historical text of `docs/PERFORMANCE.md` (**20,302 bytes**, SHA-256 `35e0b705ecc426a5bd1eef102071841ce95d7fc9fc31ab0fddd3dffb67bded01`) is a maintainer document in the repository. Earlier drafts of this guide said the corresponding-source packet must hold it inside `NitroFileViewerLibreOfficeRuntime-<version>-build-support.zip`; the source set prepared for 1.0.0 does not. It holds `BUILDING.md` and the build scripts under `build/` instead. That full text retains the original phase tables, collector/architecture details and APK/report/ledger identities and locations. It does not bundle raw traces/reports or the separate release-report historical measurements. This guide does not include the repository-only tools. All current device gates remain unchanged.
