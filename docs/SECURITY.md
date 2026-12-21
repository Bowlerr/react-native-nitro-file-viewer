# Security model

## Trust boundary

Every source file, filename, MIME hint, embedded object, relationship, formula, link, and metadata field is attacker-controlled. The host app owns the source file. The viewer opens it read-only and never treats the extension as authoritative.

## Non-goals

- Downloading, uploading, picking, or sharing files
- Editing or saving source documents
- Executing macros, VBA, Office Scripts, PDF JavaScript, formulas as code, launch actions, or embedded programs
- Refreshing external data, fonts, templates, images, or linked workbooks
- Removing document permissions or DRM
- Guaranteed secure erasure on flash storage

## Enforced foundation controls

- JS and native rejection of HTTP/HTTPS sources
- Allowlisted local URI schemes
- Content signature and container-structure checks before renderer selection.
  Classic ZIP-based Office/OpenDocument files require a bounded, single-disk
  end-of-central-directory record and valid central-directory bounds. The
  central directory is scanned without decompression to reject ZIP64 sentinels,
  arithmetic overflow, traversal/absolute entry names, generic ZIP encryption,
  and declared expansion beyond `maxDecompressedSizeBytes`. Compound
  Office files require coherent CFB/OLE header geometry plus recognizable
  internal stream markers; an OLE signature and plausible extension alone are
  rejected. Encrypted OOXML requires both `EncryptionInfo` and
  `EncryptedPackage` markers before its type hint is accepted. Because the
  encrypted container hides its original family, the renderer also rejects a
  decrypted document whose Writer, Calc, or Impress family does not match the
  declared extension.
- Configurable source-size, page, slide, worksheet, cell, embedded-object, pixel, time, and cache limits in the public contract
- Background parsing/rendering work and generation IDs to discard stale results.
  Scheduling a replacement invalidates the prior generation immediately,
  before main-thread teardown. Only the newest queued source can start. The
  generation owns an immutable options snapshot, progress and ready callbacks,
  password requests/retries, renderer-provider events, link/cell/page events,
  and native UI attachment. Deterministic Swift/Kotlin tests cover replacement,
  cancellation-before-teardown, and concurrent monotonic token issuance.
  Application backgrounding and memory-pressure callbacks purge regenerable
  PDF, paged-text, CSV/TSV and optional-provider caches without changing the
  source document or current navigation state. Cache-specific generations also
  reject late page, row and thumbnail completions so purged data is not silently
  retained. iOS notification closures capture the viewer weakly and their
  observer tokens are explicitly removed; Android unregisters React lifecycle
  and application component callbacks during its idempotent disposal path
- iOS load preparation and built-in PDF password validation run on a two-slot
  native operation queue under a session-aware `maxProcessingTimeMs` watchdog.
  A timeout invalidates the generation, cancels queued/provider work, closes
  the session, releases security-scoped access, clears viewer state, emits
  recoverable `PARSING_TIMEOUT`, and permits replacement work when a slot is
  available. The deadline is paused while waiting for password input. This
  contains stale UI and bounds abandoned worker growth, but cannot terminate a
  native framework call already stuck inside the app process; see
  [iOS parser deadline containment](IOS_WATCHDOG.md)
- Android PDFs are parsed, searched, selected and rendered in a non-exported,
  permissionless isolated service. The host transfers a read-only descriptor
  and bounded requests over Binder; rendered pixels use read-only shared memory
  on API 27+ or a pipe on API 24-26. API 29+ creates a unique isolated service
  instance per viewer. API 24-28 retain an isolated UID but concurrent PDF
  viewers can share the component process. Parser or render deadlines tear down
  the binding and process rather than relying on an in-process elapsed-time
  check. Android still constructs the host `Application` in that process, so
  consumers must use the documented multi-process initialization guard
- Android PDF processing uses the exact checksum-pinned Pdfium native runtime
  on API 24+. A project-owned C/JNI boundary caps file reads, passwords,
  metadata, outline traversal/depth/title sizes, links/URIs, page text, search
  matches/rectangles, selection text/rectangles and bitmap geometry. Gradle
  verifies the complete AAR and requested ABIs before every build. The runtime
  is assembled from attested PDFium 154.0.8021.0 binaries built for API 23 with
  V8/XFA disabled; independent verification rejects API 26+ libc imports,
  unexpected dynamic dependencies/symbol gaps, weak ELF hardening/alignment,
  incomplete notices, private paths, and credential markers. The exact
  non-diagnostic API 24 arm64 Release smoke opens and renders ordinary PDF with
  matching installed/local APK hashes and no package-attributed fatal/ANR
  marker. Low-API encrypted, hostile and long-running evidence remains open
- Android Office/OpenDocument parsing and rendering has no host-process
  fallback. A non-exported `:nitro_file_viewer_office` service owns COKit and
  accepts only bounded Binder operations; response data and pixels are capped,
  and deadlines kill the dedicated process. The client also bounds concurrent
  opens to two workers plus four queued requests and moves navigation/search/
  selection IPC off the main thread. This worker shares the host UID so COKit
  can access package-private runtime/profile files: it contains crashes and
  hangs but inherits host permissions and is not described as a permission
  sandbox. Concurrent Office viewers share the serialized worker; killing a
  timed-out operation closes all of their sessions, which report an error and
  can retry in a fresh process. The package-level no-network permission,
  inert-load patch and physical offline verification remain essential
- Explicit cancellation and native resource teardown
- Native password prompts by default
- No analytics, telemetry, or network dependency in the package's own code,
  and no network feature is enabled or reachable through the viewer API. The
  engine libraries do contain network code that the pinned configuration
  never starts; see
  [Cryptography, export questions and the iOS privacy manifest](#cryptography-export-questions-and-the-ios-privacy-manifest)
- The Android library manifest declares no Internet or network-state
  permission. The example retains Internet only in Debug for Metro; its Release
  overlay removes it, and CI inspects the final merged Release manifest
- A repository collector binds an observed Android run to the installed Release
  APK without buffering the complete artifact, requires airplane mode, checks
  Android's per-UID network history for the host and active isolated renderer
  processes, hashes an optional device-wide PCAP, and scans Logcat for
  caller-supplied secret sentinels and package-attributed fatal/ANR markers.
  Installed APK bytes are streamed through an exact byte-count boundary and
  the local input is hashed before and after that stream. It deliberately does
  not claim that a device-wide PCAP can attribute background traffic; see
  [Android runtime security evidence](ANDROID_RUNTIME_SECURITY_EVIDENCE.md)
- A separate fail-closed iOS collector compares SHA-256-bound before/after
  `devicectl systemCrashLogs` snapshots from one explicit physical device,
  binds the local Release app/executable hashes to the installed bundle,
  version, and build identity, and scans only new or changed reports plus a
  concurrent device log for app-attributed crash, watchdog, Jetsam, exception,
  and caller-supplied secret markers. Snapshot paths, counts, individual and
  aggregate bytes, hashes, permissions, chronology, bundle, and device identity
  are validated before analysis; supplied secrets never enter the report. The
  exact physical RC matrix remains open; see
  [iOS runtime security evidence](IOS_RUNTIME_SECURITY_EVIDENCE.md)
- No base64 document transport through JavaScript
- iOS PDF URL annotations and attributed-text links (including Markdown/RTF)
  replace platform default openers with inert delegates. They emit a host event
  only for allowlisted schemes when `allowExternalLinks` is enabled; the package
  never opens the destination itself
- Android PDF annotations expose only a bounded set of visible-page hitboxes
  on API 24+: internal destinations stay inside the viewer and allowlisted
  external schemes can emit the same host event, without launching an intent
- Android Markdown uses the pinned BSD-2-Clause CommonMark parser only to
  produce an AST, then builds native text spans without HTML or a WebView. Raw
  HTML nodes are omitted. Markdown image destinations are never resolved or
  fetched; only bounded alt text is displayed. Link destinations must pass the
  same absolute-scheme, control-character, and 8 KiB checks as PDF links, and
  remain inert unless the host explicitly enables link events. Source text is
  capped at 8 MiB even when `maxDecodedTextBytes` is higher; rendered output
  and AST depth/traversal are bounded. The processing deadline is checked after
  parsing and during traversal, but cannot forcibly preempt the in-process
  parser call; parser isolation therefore remains a release gate
- Android Pdfium page and selected text are normalized and bounded before being
  attached to accessibility state. A selected word reaches
  `ClipboardManager` only after the user invokes Copy, the host enabled
  `allowCopy`, and the PDF's effective extraction permission permits it
- Optional Writer word selection accepts only bounded native callback geometry
  and UTF-8 text, runs through the serialized Office worker, and resets on
  dismissal. It reaches `UIPasteboard`/`ClipboardManager` only after a user
  invokes the native Copy action and the host explicitly enabled `allowCopy`
- Optional Office/ODF hyperlink activation accepts only the official bounded
  native callback payload, decodes it as UTF-8 off the UI thread, and reuses
  the same 8 KiB absolute-scheme/control-character allowlist as PDF and
  Markdown. With `allowExternalLinks` disabled the callback is discarded; when
  enabled it is emitted to the host but never opened by the package
- Optional presentation speaker notes use only the engine's native slide/notes
  part mode on the existing serialized worker. Note content remains in native
  tile buffers, stale search results and mode-specific thumbnail caches are
  discarded, and no note text or document model crosses JavaScript
- External-link event values are restricted to `http`, `https`, `mailto`, or
  `tel`, reject control characters, and are capped at 8 KiB before crossing the
  native/JavaScript boundary
- Typed errors that separate wrong passwords, unsupported encryption, corruption, and limits
- Session/generation-bound imperative errors: workbook and presentation action
  failures use stable recoverable codes without closing the active renderer or
  exposing provider exception text. Stale action failures are discarded after
  source replacement.
- The supported React component is the only public view export; the raw
  generated Nitro view remains internal so consumers cannot bypass source,
  option, or method normalization. Swift and Kotlin still enforce matching
  source, search, worksheet, cell/range, password-request, numeric-navigation,
  and zoom bounds before renderer work as defense in depth
- Android `content://` inputs are copied with a hard byte limit into the app's
  private cache so native renderers receive a seekable source. A process-wide
  ownership registry prevents simultaneous viewers from deleting each other's
  active copies. Staged files are removed on failure, reload, unmount, and
  explicit temporary-data cleanup; unregistered artifacts left by a terminated
  process are removed when the next viewer starts
- Android treats the isolated PDF process as an untrusted parser boundary. The
  host revalidates page dimensions, exact bitmap metadata, bounded finite
  rectangles, parallel link arrays, allowlisted external URIs, search geometry,
  and bounded accessibility text before exposing renderer results to the UI.
  PDF link accessibility uses at most 512 virtual nodes per visible page and
  never includes a URL path or query in its spoken description
- iOS attributed-text link activation and clipboard permission are separate.
  Enabling external Markdown/RTF links does not enable Copy, Cut, Paste,
  Select, or Select All actions; the policy combinations are native-unit-tested
  and link callbacks remain generation-bound and scheme/size filtered
- iOS security-scoped access is generation-bound. A source-replacement race
  cannot retain a stale access grant or overwrite the current grant, and access
  is stopped on failure, cancellation, replacement, or viewer destruction
- CSV/TSV parsing streams into length-prefixed rows in application-private,
  backup-excluded cache storage. Only row offsets and bounded visible-row caches
  stay resident; stores are deleted on close, and startup, explicit cleanup, or
  the next open removes abandoned stores without touching stores owned by
  another active viewer. Both the paged-text and CSV/TSV registries normalize
  iOS symlink/standardized URL aliases before comparing ownership so `/var` and
  `/private/var` cannot split ownership state
- CSV/TSV accessibility never mirrors the complete attacker-controlled grid.
  Each platform exposes at most 1,024 visible virtual cells, reads values through
  the existing byte-bounded row cache, and limits each spoken value to 4,096
  Unicode characters before attaching it to accessibility state
- Spreadsheet-looking CSV/TSV values, including leading `=`, `+`, `-`, and `@`,
  are inert display text and are never evaluated or exported
- Optional LibreOffice builds apply a checksum-pinned source hardening patch
  before compilation. It forces macros off on every platform, sets external
  document updates to `NO_UPDATE`, denies every network host, clears host
  exemptions, and opens read-only. The bridge additionally requests Collabora
  batch mode so malformed inputs cannot wait for unavailable dialog UI.
  Build/runtime metadata binds that patch to the engine revision, and
  Gradle/CocoaPods reject a mismatch. The guarded iOS
  build also disables scripting at configure time
  (`HAVE_FEATURE_SCRIPTING=0`) and excludes scripting factories from the
  generated native registry as defense in depth. Physical-device
  hostile-document and network-capture proof remains a release gate rather
  than an assumed consequence of configuration.
- The shared streaming Office preflight treats VBA projects/data, ActiveX,
  custom UI, macro and script parts as active content and charges every one to
  `maxEmbeddedObjectCount` before engine initialization. External relationship
  targets are counted but never normalized, traversed, or opened. A
  deterministic hostile OOXML native test covers six active-content parts, an
  embedded OLE object, two external targets, and the configured rejection
  ceiling; runtime proof that the patched engine keeps those parts inert still
  belongs in the physical-device matrix.

## Password handling

Native prompts do not put passwords in React state. Passwords are passed
directly to the selected native engine, are never logged or persisted, and are
released after the attempt. Both native prompts clear their secure input
control on submission. Native and host submissions are limited to 4,096 UTF-16
code units and rejected before renderer dispatch when longer; Android's secure
input control applies the same bound while typing. Android claims each request ID exactly once, converts
PDF prompt characters directly to bounded mutable UTF-8 without an immutable
Kotlin password string, passes mutable arrays over Binder/JNI, and erases the
character, Kotlin and C++ buffers on stale, success and failure paths. A
password submitted with `providePassword` necessarily exists as an immutable
JavaScript string temporarily; complete zeroization cannot be guaranteed.

LibreOffice password callbacks are correlated to the exact local load URL held
by the active serialized request rather than trusting the callback's display
name. Some legacy filters do not emit a second callback for a wrong password;
if a supplied password reached such a filter and the load fails, the bridge
returns the typed password-rejected result instead of a generic load error.
For legacy encrypted PPT, the bridge derives RC4 CryptoAPI keys only after a
bounded compound-file parse. Password-derived buffers use scope-bound wiping,
including exceptional paths; missing, rejected, unsupported-encryption,
source-limit, and processing-time outcomes remain distinct typed failures.

The former platform Android API 35 PDF path was exercised in a Release
emulator build with the repository AES-256 fixture after process isolation was
enabled. Android's platform parser blocked on the incorrect password; the
15-second password-validation ceiling removed that isolated process and
returned a cleared retry prompt. The documented password then opened and
rendered both pages in a newly assigned isolated UID. This is functional
password-flow and process-boundary evidence, not proof of secure erasure or
physical-device behavior. The replacement pinned Pdfium path is compile, unit,
deterministic fixture and packaging verified but has not reused that emulator
evidence; it requires a fresh runtime matrix.

Before renderer dispatch, both platforms validate the classic ZIP
end-of-central-directory record and every central entry for ZIP-based
OOXML/ODF. Truncated, traversal-bearing, ZIP64, and generic ZIP-encrypted
containers are rejected, and declared uncompressed bytes are bounded before
LibreOffice sees the source. The LibreOffice provider then performs a second,
shared C++ streaming preflight. It inflates every stored/deflated entry without
extracting it, verifies actual byte counts and CRCs, applies the processing
deadline, and rejects unsupported ZIP features.

For unencrypted ZIP-based OOXML/ODF, that preflight also rejects DTD/entity
declarations, malformed element nesting/stream framing, and deep XML, and enforces relationship, shared-string,
style, formula-count, formula-syntax-depth, OOXML/ODF table-dimension,
populated-cell and embedded-object ceilings. PNG, JPEG, GIF, BMP/DIB, ICO,
VP8X/VP8/VP8L WebP and classic TIFF headers in standard Office/ODF media
directories are checked against `maxDecodedImagePixels` before engine decoding;
recognized raster extensions with malformed or uninspectable headers fail
closed, and signature detection also covers raster content disguised by an
unknown extension. Cell/dimension violations map
to `CELL_LIMIT_EXCEEDED`; timeout, corruption and other security ceilings
remain distinct typed failures. The implementation uses bounded 32 KiB
inflate buffers and at most 256 KiB of header data for one embedded image.
Internal non-hyperlink relationship targets are percent-decoded, normalized
against their source part and rejected if they escape the package root. The
preflight interns paths into an additional 16 MiB graph budget, caps each path
at 8 KiB, applies the same processing deadline, and rejects dependency cycles.
External and hyperlink relationships are counted but never traversed by this
graph; engine hardening independently disables external updates and network
hosts.

The same streaming pass builds a formula-cell and defined-name dependency graph
without calculating formulas or materializing referenced value cells. Standard OOXML
A1 references (same-sheet, named cross-sheet, 3D sheet spans, rectangular
ranges, whole rows and whole columns), shared-formula masters/followers,
array/data-table output ranges, OOXML table structured references (including
data, header, totals, current-row and bounded column spans), calculated/totals
column expansion, case-insensitive global and sheet-local workbook-defined
names (including local shadowing, explicitly sheet-qualified local names,
deterministic explicit table references, and caller-specific implicit/current-
row table references propagated through nested names),
ODF bracketed cell/range references,
repeated-relative cells and matrix output ranges are resolved and expanded
under the configured sheet dimensions. Relative and `$`-absolute row/column
semantics are preserved. Sheet names are resolved case-insensitively for ASCII.
External-workbook
references are intentionally ignored and never opened. The graph has a 64 MiB
storage ceiling, accepts at most 4,096 parsed references per formula, limits
range inspection to 8,388,608 formula cells, shares the container processing
deadline, and rejects both dependency cycles and chains deeper than
`maxFormulaRecursionDepth`.

Legacy binary Office files and encrypted OOXML compound-file wrappers cannot
expose their inner XML before the engine authenticates/decrypts them, so this
ZIP/XML preflight deliberately returns “not a ZIP container” for those inputs.
They remain in the password-aware LibreOffice path. After authentication, the
mobile COKit bridge identifies decrypted Calc documents, rejects workbooks over
`maxWorksheetCount`, and calls COKit's zero-based `getDataArea()` for every
sheet before registering callbacks or returning a native document handle. It
therefore enforces `maxRowCount` and `maxColumnCount` for encrypted OOXML/ODF
and legacy binary spreadsheets as a typed `CELL_LIMIT_EXCEEDED` failure. The
view-only COKit API does not expose decrypted XML byte totals, formula,
shared-string, style, populated-cell, embedded-object, or decoded-image counts;
parity for those inner structures is still a release gate. Formula syntax and common explicit
dependencies, translated shared formulas, array/data-table output ranges,
repeated-relative ODF cells and ODF matrix ranges are bounded before load.
Defined-name evaluation contexts are represented by bounded per-caller graph
nodes, preserving dependency depth without merging unrelated table rows. This
is a fast structural gate, not a
replacement for parser isolation: a structurally valid hostile document can
still block the iOS in-process engine. Android terminates its dedicated Office
worker at the deadline, but that same-UID worker is not a permission sandbox.

The built-in renderers do not create decrypted copies. The legacy encrypted-PPT
compatibility path creates a mode-0600 renderer input under an app-private
temporary directory, never writes the encrypted source, deletes the copy after
LibreOffice destroys the document, and removes abandoned copies when the
Android worker or iOS renderer profile next starts. Simultaneous viewers use
independently randomized files. Focused no-network host-bridge cleanup proof
passes for the three pinned encrypted-PPT vectors and their three byte-identical
PPS show-extension variants; Android and iOS Release
cleanup proof remains a release gate. Large-TXT and CSV/TSV parser caches contain source-derived
plaintext, so they use application-private storage, are excluded from iOS
backup, are deleted on close/source replacement, and have startup/explicit
abandoned-artifact cleanup.

## Cryptography, export questions and the iOS privacy manifest

This section lists facts about the shipped binaries so that an app publisher
can answer the store questions. It does not classify any app and is not
advice that an exemption applies; each publisher answers App Store Connect's
encryption questions and Google Play's export declarations for their own app.

**Cryptography in the package.** Found in the shipped binaries on
5 December 2026:

- NSS 3.126 and NSPR 4.39 on both platforms (Android: `libnss3`, `libssl3`,
  `libsmime3`, `libfreebl3`, `libsoftokn3`, `libnssckbi` and related
  libraries; iOS: linked statically). NSS includes symmetric ciphers, hashes,
  public-key algorithms and a TLS implementation. The viewer uses it to
  decrypt password-protected documents; it makes no TLS connections.
  `libssl3.so` cannot simply be deleted: `liblo-native-code.so` lists it as
  a required library.
- xmlsec with its NSS back end, and Argon2 (key derivation for encrypted
  OpenDocument files).
- LibreOffice's own code for encrypted Office and OpenDocument files.
- PDFium's AES and RC4 for encrypted PDFs (in the engine on both platforms
  and in `libpdfium.so` on Android).
- The package's own SHA-1 and RC4 code for legacy PowerPoint decryption
  (`cpp/`), compiled into every app that uses the package.

OpenSSL is a build input of the Android engine, but no OpenSSL code was
found in the shipped Android libraries. All of the above is used to open
documents the user supplies with a password; the package does not encrypt
user data or communications.

**Network code in the engine.** No network feature is enabled or reachable
through the viewer API, and remote sources are rejected before the engine is
involved. The engine libraries nevertheless contain network code that the
pinned configuration never starts. On iOS: libcurl, POCO Net (HTTP, FTP and
SMTP clients and an HTTP server), the LanguageTool and translation clients,
an OAuth2 loopback listener and the Impress remote-control service. On
Android the engine was built without curl, POCO and the Impress remote, but
still imports the system socket calls, and the Office worker runs with the
host app's permissions, including `INTERNET` if the app has it. The
device network-capture check listed under "Open at 1.0.0" is still
open.

**Process and loader calls in the iOS engine library.** The iOS engine
static library also imports `fork`, `execve`, `popen` and `dlopen`. This is
recorded as a fact about the binary; this guide makes no statement about
whether the viewer reaches them.

**iOS privacy manifest.** Apple requires an SDK to declare the "required
reason" API categories its code calls. The engine's static library calls
`stat`, `fstat`, `lstat` and `fstatat` (file timestamps),
`mach_absolute_time` (system boot time) and `statfs` (disk space). Since
5 December 2026 the resource bundle's `PrivacyInfo.xcprivacy` declares:

| Category | Reasons declared |
| --- | --- |
| `NSPrivacyAccessedAPICategoryFileTimestamp` | `C617.1` (files inside the app's container), `3B52.1` (files the user granted access to) |
| `NSPrivacyAccessedAPICategorySystemBootTime` | `35F9.1` (measuring elapsed time inside the app) |
| `NSPrivacyAccessedAPICategoryDiskSpace` | `E174.1` (checking for enough space to write files) |

The package collects no data and does no tracking. Apple reports a missing
declaration against the app, so check the privacy report Xcode generates
for your archive. An earlier build of this package declared no categories.

Apple's documentation does not say that a `PrivacyInfo.xcprivacy` inside the
resource bundle of a statically linked library is read. Add the same four
entries (file timestamp `C617.1` and `3B52.1`, system boot time `35F9.1`,
disk space `E174.1`) to your app's own privacy manifest.

## Open at 1.0.0

Version 1.0.0 was released with the items below still open.

- Parser isolation implementation for every remaining Office/ODF engine and a
  killable boundary assessment for iOS. The
  [Android Office containment assessment](ANDROID_OFFICE_CONTAINMENT_ASSESSMENT.md)
  now records its attacker model, controls, alternatives, and principal
  same-UID confidentiality risk without calling that worker a sandbox. Android's
  built-in PDF path has a permissionless process boundary. iOS now has bounded,
  unit-tested deadline recovery for load/password work, but a stuck in-process
  framework call can retain one of its two worker slots until it returns.
  Android Office now has a killable same-UID containment process, but true
  permission isolation or an explicit release-owner risk decision plus the
  exact pinned-engine physical-device evidence remain open
- Remaining decrypted-inner-package limits for encrypted OOXML/ODF and legacy
  binary Office inputs. Decrypted Calc worksheet, row, and column bounds are
  enforced after authentication; decompressed bytes, formulas, shared strings,
  styles, populated cells, embedded objects, and decoded-image counts are not
  exposed by the view-only COKit API. Exotic
  embedded raster formats beyond the preflight's bounded PNG/JPEG/GIF/BMP/DIB/
  ICO/VP8X/VP8/VP8L WebP/classic-TIFF header set
- Coverage-guided malformed-input corpora for every renderer. The project-owned
  iOS and Android detectors still run 512 deterministic mutations plus short
  production-instrumented coverage-guided campaigns in CI. Fresh source-bound
  60-minute Android detector, iOS ASan detector, and project-owned C++ bridge
  campaigns now pass with zero findings or current reproducers under the three
  `campaign-20260828T213302Z` roots documented in
  [Parser mutation and fuzz testing](FUZZING.md), closing SEC-06 only. They do
  not replace renderer/engine campaigns, hostile mobile execution, decrypted-
  inner-limit work, or persistent minimized corpora. The
  pinned LibreOffice filter harness now provides a bounded disposable process,
  no-network boundary, structured ZIP/CFB mutations, exact failure retention,
  and duration-backed evidence. Its first 60-minute isolated-host campaign
  retained a deterministic unsupported-XML-encoding import abort. The shared
  mobile preflight now rejects that input before engine initialization, the
  exact reproducer is promoted to the bridge corpus, and a 32-input pinned
  runtime replay passes. The corrected campaign then completed 5,211 mutations
  in 3,600.380 seconds with zero findings/reproducers and unchanged fixtures;
  the matching no-network host integration verified all 32 renderer-backed
  fixtures plus 50 Writer/Calc/Impress open/render/close cycles per family.
  UBSan covers the project bridge and worker rather than an ordinary prebuilt
  engine
- Physical-device network-capture and UID-accounting proof for every renderer,
  including the optional Office/ODF engine. API 35 Release-emulator TXT and
  isolated-PDF runs now have passing packet-capture/zero-UID-history evidence;
  the enhanced TXT capture's only packet was an inbound link-local IPv6 router
  advertisement, while the PDF capture contained no packets
- Complete runtime crash-report and device-log secret scanning. The API 35
  TXT/PDF runs scan known fixture passwords and package fatal/ANR markers, and a
  repository gate rejects logging sinks and known fixture passwords in
  published runtime source. The iOS before/after snapshot, bounded crash-report,
  device-log, app-identity, and secret-safe report tooling now has adversarial
  regression coverage, but exact physical-device RC captures and review remain
- Temporary-file recovery tests
- Android 16 KB alignment verification for every final ABI and optional engine
  library; the current four-ABI, R8-shrunk engine-free Release APK passes the
  automated ZIP-placement and 64-bit ELF `LOAD` checks. The fresh r27b engine
  AAR also passes all four ABI checks: its 64-bit libraries have 16 KB `LOAD`
  alignment and its 32-bit libraries have valid parseable `LOAD` segments. The
  exact-current integrated APK/AAB, device matrices, and final signed artifacts
  still require the same package-level proof
- Dependency SBOM and vulnerability response policy

The current repository dependency findings and mitigations are recorded in
[Dependency security](DEPENDENCY_SECURITY.md). They are not hidden by audit
ignore rules.

Report security issues privately to the repository maintainers. Do not include confidential documents or passwords in reports.
