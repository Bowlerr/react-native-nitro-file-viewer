# Known limitations

## Android limitations in 1.0.1

The following Android issues are targeted for 1.0.2.

- **Hidden XLSX worksheets.** Calling `goToWorksheet()` for a hidden sheet
  can stop the Office renderer. In the affected workbook, the viewer
  reported `RENDERING_FAILED` through `onError`. Use the visible worksheet
  tabs and avoid programmatic jumps to hidden sheets.
- **Search in protected presentations.** The PPTX, PPSX and ODP files
  tested with Unicode passwords opened and returned a search result. In
  each case, the Android test timed out after 150 seconds waiting for the
  updated slide to finish drawing. This leaves the final display unverified.
  If your app captures slides, do not use `onSearchResult` alone to decide
  when to capture the updated view.

## 1.0.0 phone checks

The following checks cover the 1.0.0 archive. Full device testing remains
incomplete.

On 21 December 2026 the 1.0.0 archive was checked on an iPhone 12 (iOS 18.5)
and a OnePlus 12 (Android 15). Every fixture format opened on both phones,
and the ASCII-password documents opened with both the native prompt and a
host-drawn prompt (`passwordPrompt: 'host'`). Speaker-notes text was confirmed
on the iPhone. Unicode passwords were not entered on either phone, and no
accessibility, performance, leak or hostile-content checks were run.

On the iPhone 12, the LibreOffice-based engine displayed Chinese text as
empty boxes. The same slide rendered correctly on the OnePlus 12. Japanese
and Korean were not checked. iOS draws speaker notes separately.

## Implementation limits and earlier test results

The earlier device suites below used different builds. Their results do
not extend the 21 December checks of the published archive.

- Office, OpenDocument and presentation families require the pinned
  LibreOfficeKit runtime. The 1.0.0 release archive carries it inside the
  package. A build from the repository source instead expects separate Gradle
  and CocoaPods runtime packages, which are not published. The documented lite
  flags are the explicit engine-free opt-out, not the default product.
- Android normalizes native Debug paths by configuring the autolinked
  `:react-native-nitro-modules` project before that project is evaluated.
  Gradle Isolated Projects are not supported by this cross-project integration;
  configuration-cache reuse remains an exact-consumer proof gate.
- Engine tooling applies and attests a source patch that forces read-only,
  macro-disabled, no-external-update loading. No real patched engine artifact
  has yet completed the hostile active-content runtime/device/network-capture
  matrix (the structural preflight fixture and limits now pass),
  so this is not yet production security evidence.
- The first LibreOffice provider renders visible tiles, zooms, performs bounded
  native search/highlighting, navigates Writer pages and named sheet/slide
  parts, supports bounded current-sheet A1/range/tap cell selection, and handles
  standard engine password callbacks, bounded Writer word selection/host-gated
  copy, host-controlled external-link callbacks, and native slide/speaker-notes
  switching that preserves the current slide. Draggable text ranges,
  internal-link fixture proof, transition playback, complete accessibility, and
  pinned mobile-engine/device proof for note rendering remain open.
  Presentation thumbnails are native and lazy on both platforms, use
  virtualized horizontal cells, render on one off-main queue, and share the
  configured cache budget with the main viewport.
- Native detection now rejects truncated ZIP-based OOXML/ODF containers before
  renderer dispatch. A shared streaming preflight then verifies actual inflate
  sizes/CRCs and enforces XML nesting/depth/DTD/entity, relationship, shared-string,
  style, formula syntax, common formula dependency, worksheet/table dimension, populated-cell,
  embedded-object and common raster-image pixel limits for unencrypted
  ZIP-based Office/ODF. Encrypted OOXML wrappers and legacy binary Office files
  cannot expose equivalent inner-package data before the engine opens them.
  Historical Package F bounds decrypted Calc sheet count and each sheet's
  zero-based last used row and column after authentication. The successor source
  also supplies typed import budgets for decrypted/expanded bytes, serialized/live
  cells, worksheets, source/storage copies and indices, directory entries, and
  processing time. Exact-RC parity for decrypted XML bytes and
  formula/shared-string/style/populated-cell/embedded-object/decoded-image limits
  remains unproven, as does support for exotic raster formats beyond
  PNG/JPEG/GIF/BMP/DIB/ICO/WebP/classic TIFF. These remain release gates.
  Recognized raster extensions now fail closed when their bounded
  header cannot yield dimensions, and signature checks catch supported raster
  types disguised by another media extension. Internal non-hyperlink
  relationship paths and cycles are now bounded and rejected before engine
  open; external/hyperlink targets are never traversed by that graph. A second
  bounded graph detects standard same-sheet, cross-sheet, 3D-sheet, range,
  whole-row/column, translated OOXML shared-formula, array/data-table, bounded
  table structured-reference and calculated/totals-column, case-insensitive
  global/sheet-local/explicitly-qualified defined-name, caller-specific nested
  implicit/current-row table-name dependencies, ODF
  repeated-relative-cell and ODF matrix-formula cycles without calculating formulas;
  external-workbook references are never opened. iOS LibreOffice remains in-process. iOS guards
  load and PDF-password work with a session-aware deadline and a two-worker
  concurrency cap, restoring the UI with recoverable `PARSING_TIMEOUT` and
  suppressing stale results. It cannot forcibly preempt a native framework call
  already executing; a stuck call may retain one slot until it returns and two
  stuck calls can exhaust the bounded queue. Android Office/ODF instead runs in
  a non-exported, same-UID worker process behind bounded Binder payloads and a
  two-worker/four-request client open queue. A deadline kills that worker with
  no in-process fallback. This contains crashes and hangs but is not a
  permission sandbox because the worker inherits the host app UID and
  permissions. Concurrent Office viewers share this worker, so terminating one
  wedged operation closes all active Office sessions; each viewer receives a
  bounded renderer error and can retry in a fresh worker. Pinned-engine runtime
  and hostile physical-device proof remain release gates for structurally valid
  hostile documents.
- Both native format detectors run reproducible truncation, bit-flip,
  appended-garbage, and zeroed-region mutation smoke suites over 1,024 total
  inputs in CI. Both detectors and the project-owned C++ bridge now also have
  source-bound 60-minute sanitizer/coverage campaigns with zero findings or
  current reproducers. Hostile renderer-engine/device corpora remain release
  gates: these campaigns do not cover LibreOffice import filters, PDFKit, or
  the pinned Android Pdfium renderer.
- Android enforces a byte-bounded bitmap LRU. iOS enforces per-tile allocation limits and purges `CATiledLayer` on memory pressure, but a hard measured global tile-cache ceiling is not yet proven.
- Android RTF requires the LibreOffice provider. Android Markdown now renders
  CommonMark headings, emphasis, strong text, code, block quotes, lists and
  allowlisted host-controlled links as native spans. It intentionally omits raw
  HTML, does not fetch Markdown images, and displays bounded image alt text
  instead. GitHub-flavored tables render as one line per row with a bold header
  row, matching iOS. No other GitHub-flavored extension is enabled.
- Android PDF password opening, metadata, outlines, links, search, word
  selection and permission-aware copy use the pinned Pdfium runtime on API 24+.
  The RN 0.87 API 35 and physical Pixel Release matrices now pass the
  ordinary/restricted AES-256, metadata, outline, link, search and navigation
  cases, and the Pixel baseline covers PDF open/search performance. The
  replacement PDFium 154 runtime now passes an exact-APK ordinary PDF smoke on
  a dedicated API 24 arm64 emulator, closing the prior native-loader failure.
  API 24 encrypted/search/gesture parity and the hostile, accessibility,
  multi-touch and leak matrices remain open.
- All built-in Android PDF parsing/rendering now runs under an isolated UID.
  API 29+ uses one isolated service instance per viewer; API 24-28 can share the
  isolated component process across concurrent PDF viewers. Android constructs
  the host `Application` in service processes, so consumers must use the
  documented `NitroFileViewerAndroid.isViewerServiceProcess` initialization
  guard. This is the smallest safe AAR integration point; removing it would
  require a separately installed companion application or abandoning the
  worker-process boundary. The optional Office worker uses the same host guard
  but a distinct same-UID security boundary.
  The complete residual-risk analysis and required release-owner decision are
  in the [Android Office containment assessment](ANDROID_OFFICE_CONTAINMENT_ASSESSMENT.md).
- Android PDF selection is limited to a single word on long press. Copy appears
  only after a user selection and only when both Pdfium's effective extraction
  permission and `allowCopy` permit it. General range handles and virtual
  text-line semantics are not yet implemented. Android has byte-bounded lazy
  thumbnail and outline navigation plus bounded page text semantics and up to
  512 virtual internal/external link nodes per visible page on API 24+. Their
  descriptions omit URL paths and query data, and their bounds follow the
  current page zoom/pan transform. Android
  implements bounded 1x-4x focal pinch/double-tap zoom and horizontal pan while
  preserving vertical page virtualization, with cache-budgeted sharp rerenders
  after a pinch. Programmatic zoom, double tap and single-finger pan are
  Release-emulator proven; physical-device multi-touch, gesture performance and
  accessibility remain unproven. iOS enforces PDF copy policy and external-link
  interception and now exposes PDFKit's lazy thumbnail navigator plus a
  bounded, internal-destination-only outline browser.
- TXT files at or above 2 MiB use streaming decoding, private disk-backed pages,
  reusable native page views and byte-bounded page caches on both platforms.
  Search is page-aware and runs off the UI thread. Native selection works within
  each bounded page, but a selection cannot span two page boundaries. Markdown
  is still materialized as a complete native string; Android caps its input at
  the lower of `maxDecodedTextBytes` and 8 MiB, bounds rendered output and AST
  depth/traversal, and checks `maxProcessingTimeMs` around traversal. The parser
  call cannot be forcibly preempted in-process, so incremental Markdown parsing
  and parser isolation remain release gates.
- CSV/TSV grids intentionally do not evaluate formulas or expose general text copying. Search navigation stores at most 10,000 positions while still reporting the total count.
- CSV/TSV accessibility exposes a bounded virtual semantic tree for the visible
  viewport rather than materializing every cell. Physical-device screen-reader,
  Switch Access, focus-order and very-large-grid accessibility performance proof
  remain open.
- Android staged-source crash recovery and simultaneous-viewer ownership are
  unit-tested, and iOS stale security-scoped acquisitions are generation-bound.
  Both platform viewers now purge regenerable render/content caches on
  background or memory pressure, reject late cache fills by generation, restore
  visible surfaces on foreground, and unregister lifecycle observers on
  disposal. Application-restart, repeated background/foreground, simultaneous-
  viewer and leak behavior still need physical runtime/profile evidence.
- The project has a local direct-linked iOS build-size baseline and physical
  Android RN 0.87 performance evidence. Exact-current Pixel/API 36 TXT,
  encrypted-PDF, and encrypted-DOCX renderer-family flows pass installed-APK,
  UID-network, password-log, crash, and ANR checks. It has not published
  signed-package size, iOS physical performance or broad crash-scan proof,
  peak memory, a physical packet capture, or complete device fuzzing evidence.
- The historical four-ABI, engine-free Release APK passed automated 16 KB ZIP/ELF
  checks. The historical arm64 RN 0.87 Office fixture APK independently passes
  those checks for all 27 packaged native libraries, including its then-pinned
  LibreOfficeKit runtime. The historical Package F r27b LibreOffice AAR passed
  the four-ABI checks: all 14 libraries in each 64-bit ABI have 16 KB ELF
  `LOAD` alignment, and both 32-bit ABIs contain valid parseable `LOAD`
  segments. It remains locally staged, unsigned, unpublished, and unbound to a
  final exact-current consumer APK/AAB or device matrix; those final artifacts
  must repeat the integrated ZIP/ELF checks.
- The Android API 35 Release-emulator evidence covers TXT, Markdown (including
  native styles and search), CSV, ordinary PDF,
  continuous and single-page PDF navigation, PDF search, single-word
  selection/highlight, programmatic
  zoom/horizontal pan and an AES-256 PDF password retry. Ordinary and encrypted
  PDF parsing/rendering were observed under isolated UIDs; a native wrong-
  password hang was contained by killing that viewer process at 15 seconds.
  The earlier RN 0.87 matrix passed all 55 built-in and LibreOffice-backed
  flows on both the dedicated API 35 emulator and a physical Pixel 7a, opening
  all 40 fixtures and preserving their hashes. An additional exact arm64
  Release smoke test opened ordinary PDF, DOC and DOCX on API 24 with source
  integrity and rendered screenshots. It still does not prove physical
  multi-touch pinch, TalkBack, complete older-Android format/password parity,
  iOS screen-reader behavior, or physical iOS performance, leak and
  hostile-content bounds.
- Renderer fidelity depends on bundled/installed fonts and the pinned engine. No format whose engine is absent is advertised as supported.
- The DOC/DOCX Release E2E suites are implemented for both platforms, including
  ordinary and Unicode passwords, wrong-password rejection, real tile proof,
  native search, keyboard dismissal, and post-run source integrity. All seven
  cases passed on a Pixel 7a with the RN 0.87 Release APK and unchanged
  source hashes. The signed iOS suite passed all six cases on the
  paired iPhone 12 / iOS 18.5, and app-private copies of the six inputs matched
  the repository SHA-256 values after rendering. The RN 0.87 Fabric assertion
  found by the first physical launch is guarded by a deterministic post-Nitrogen
  patch and regression test. An engine-free APK is intentionally rejected
  before device selection rather than being counted as a pass.
- The earlier physical iPhone Release matrix passed 11/11 grouped XCUITests for
  all 40 fixtures, including PDF, text, Markdown, delimited data, RTF, every
  Office/ODF family, all eighteen ordinary/Unicode password fixtures, hidden
  parts, format-specific navigation, search, keyboard dismissal, and a
  byte-for-byte post-run source audit. This does not replace the still-open
  accessibility, peak-memory, leak, performance and hostile-content gates.
