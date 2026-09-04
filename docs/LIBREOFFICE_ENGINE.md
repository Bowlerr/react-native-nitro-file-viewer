# LibreOffice/Collabora engine integration

## Selected free engine

The tiled mobile kit from the Collabora Office source tree is the selected
engine for Office and OpenDocument evaluation. It is free/open-source and can
render locally. It is not a small drop-in npm dependency: each platform needs a
large native engine build and a package-specific adapter.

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

## 1.0 binary distribution staging

ADR 0004 selects a public Maven AAR and a CocoaPods XCFramework archive as the
default production dependency path. The core npm package retains only pinned
integration metadata and stays below 512 KiB packed.

The Android packager requires a verified merged runtime containing exactly
`arm64-v8a`, `armeabi-v7a`, `x86_64`, and `x86`. It produces a deterministic
Maven layout containing the AAR, POM, Gradle module metadata, exact-file and
per-ABI source-link SBOMs, provenance, checksums, notices, complete resources,
and a header-only COKit Prefab module. The command is maintainer tooling from
the source repository and corresponding-source build-support packet; it is not
part of the consumer npm tarball:

```sh
scripts/libreoffice/package-android-runtime-aar.sh \
  /absolute/path/libreoffice-android-four-abi \
  /absolute/path/staged-maven \
  1.0.0-rc.1
```

Synthetic four-ABI inputs prove the AAR is byte-reproducible and that the
verifier rejects missing/unexpected ABIs, permissions, unsafe paths, stale
pins, bad alignment, and missing or stale source-link evidence. The current
`1.0.0-rc.1` API-24 four-ABI AAR is staged locally at 444,325,056 bytes with
SHA-256 `5f1b5e4c23473ec691b25475e772f70bb3b18f10d0fad63cefaefa76d5c68694`.
Its exact-file SBOM and provenance SHA-256 values are respectively
`9d3f779ffc161056e8d0e8f73fff7956616da7c8fdaaefa287e6d98824f9137c`
and `97f7961f9719646210addc8b551b03aaf16e19abfd64cb054f6f85716a78ff0f`.
Two independent staging directories are byte-identical, and both checksum
manifests and Maven-attestation replays pass. It uses compatibility identity
`2dfb255c110f2ed21b40e7c82750555752cc996f39d89154776f7bb700693da1`,
packaging identity
`5b7d223a6e7b66402c108d5780c52019a8fe03e28711d3e8698859f6724e6d68`,
and NDK `27.1.12297006`. It is unsigned and unpublished, and exact-current
consumer builds and device repetitions remain open. The earlier
333,927,787-byte AAR at SHA-256
`a5c68f0ddc8a0b9238f319a4bb2245a7372bc100b0d27bf4d6a001bcb1267b49`
is retained only as historical evidence.

Before approved publication, the release-only Central
bundle builder adds COKit source and documentation JARs, MD5/SHA-1/SHA-256/
SHA-512 sidecars, and an independently verified detached PGP signature for
every deployed file. It requires the exact immutable corresponding-source URL
and an approved local signing-key identity, refuses existing output, and never
uploads anything:

```sh
NFV_MAVEN_GPG_KEY_ID=APPROVED_KEY_ID \
NFV_CORRESPONDING_SOURCE_URL=https://github.com/chrisbowler/react-native-nitro-file-viewer/releases/download/v1.0.0-rc.1/CollaboraOnline-4fc9205507bc015076ef729ea33bde5fefff8c22.tar.gz \
corepack yarn package:libreoffice-maven-central \
  /absolute/path/staged-maven \
  1.0.0-rc.1 \
  /absolute/path/nitro-file-viewer-libreoffice-runtime-1.0.0-rc.1-central-bundle.zip
```

Exact approval-gated upload, status, publish, CocoaPods, npm, GitHub Release,
and tag commands are retained in the repository-only `docs/RELEASE_REPORT.md`.

The iOS packager merges the verified static engine inputs into one device
library, builds explicit arm64 and x86_64 Simulator-unavailable stubs, creates
the XCFramework and namespaced resource bundle, and emits a binary podspec,
exact-file and source-link SBOMs, provenance, privacy manifest, notices, and
checksums. Like the Android packager, it is maintainer tooling from the source
repository and corresponding-source build-support packet, not the consumer npm
tarball:

```sh
TMPDIR=/absolute/path/on-external-ssd/tmp \
scripts/libreoffice/package-ios-runtime-xcframework.sh \
  /absolute/path/libreoffice-ios-runtime \
  /absolute/path/staged-ios-runtime \
  1.0.0-rc.1
```

Two independent current assemblies and package stagings from the pinned curl
8.21.0 runtime produced the same 244,179,245-byte ZIP at SHA-256
`18d810cd51b7ce4db5d88a21b03ec66bb3aed1a1c2b4a6c4f370470f5a9c51d7`.
Both XCFramework slices use the canonical
`libNitroFileViewerLibreOfficeRuntime.a` basename; a generic Simulator
consumer gate caught and rejected the earlier mismatched-basename candidate
before publication.
The 2,593-file runtime has tree SHA-256
`4b1b09b0afbe69fcf3950642932a602ce252e7d0ef4f35e025ce758217425e88`.
Its source-link SBOM reconciles all 355 final static inputs to 94 observed
source archives and 58 linked sources with zero unattributed inputs; the SBOM
SHA-256 is
`425b4d78897ce72f5e991751386aa92a2f90981105b5e21064414692d518b50a`.
The archive contains the real iOS arm64 engine. Simulator slices deliberately
return engine unavailable because upstream provides no Simulator engine; they
keep normal React Native development builds working but are not counted as
Office runtime support. The exact archive is staged locally under
`.artifacts/ios-runtime-curl-8.21.0-1.0.0-rc.1-final-a` and has not been
signed or published.

CocoaPods 1.15.2 resolved the superseded curl 8.14.1 `1.0.0-rc.1` pod into the RN 0.87 New
Architecture example. Fresh unsigned Release builds passed for generic arm64
`iphoneos` and generic arm64/x86_64 `iphonesimulator` destinations. The
post-build verifier confirmed the real engine symbols only in the device app,
the explicit unavailable-engine hook in both Simulator slices, required system
linkage, and all 2,228 runtime-bundle files plus four notices byte-for-byte.
These SDK builds did not select, boot, install to, or change any device.

Separately, the actual shared C++ adapter has been compiled against a macOS
LibreOfficeKit development runtime and exercised in-process. It opens and
tile-renders representative unencrypted Writer, Calc, and Impress documents,
then proves password-required, wrong-password rejection, correct-password
rendering, document-family metadata, and unchanged source bytes for all eighteen
ordinary and Unicode-password Office/ODF fixtures. Run this reproducibly with
`corepack yarn test:libreoffice-runtime` after setting `LIBREOFFICE_CONTENTS`
to the app's `Contents` directory and `LIBREOFFICE_INCLUDE_ROOT` to its matching
LibreOfficeKit or COKit headers. The runner selects the correct runtime hook,
uses a private profile, and executes under a macOS no-network sandbox. This
proves the adapter and password callback contract against a real engine, but
not the exact pinned mobile binary, mobile lifecycle, or physical-device
behavior.

## Packaging boundary

- Keep this package's API, lifecycle, security policy, and adapters under MIT.
- Build the engine from the exact commit in
  `third_party/libreoffice/revision.env` in a separate, reproducible pipeline.
- Do not commit the engine source or generated binaries to the core npm tarball.
- Publish engine artifacts only with their applicable MPL/LGPL and third-party
  notices, corresponding-source offer/access, SBOM, and vulnerability report.
- Treat the source pin and prebuilt artifacts as a matched set. The adapter
  must reject an ABI, revision, or security-patch mismatch.

LibreOffice is distributed under MPL 2.0 and contains dependencies under other
open-source licences. This document is an engineering policy, not legal advice;
binary distribution needs licence review. The exact candidate inventory,
corresponding-source archive, linkage facts, unresolved questions, and release
hold are recorded in
[the 1.0 legal-review packet](https://github.com/chrisbowler/react-native-nitro-file-viewer/blob/main/docs/LEGAL_REVIEW.md).

## Native architecture

The adapter uses the pinned engine's C++ tiled-rendering API directly. At the
selected revision that ABI is named `COKit`; older and current upstream
documentation often calls the same integration boundary LibreOfficeKit. The
package/provider names retain “LibreOffice” for conceptual continuity, while
the adapter compiles against the exact pinned `COKit` headers. It does
not embed the Collabora browser UI and does not introduce a WebView or server.

The shared implementation layer lives in `cpp/libreoffice`. It provides
RAII ownership, a stable C ABI for Swift/Objective-C++ and JNI, serialized
engine/document access, read-only views, bounded tile allocation, local-URL
validation, and password callbacks. Without the optional engine build flag it
fails closed as unavailable, so installing the MIT core never creates false
Office-format support.

The Android tiled UI and renderer session depend on a process-neutral
`LibreOfficeDocumentBackend` rather than directly owning JNI document/tile
handles. Production registration now uses a Binder-backed backend only: COKit
initialization, document parsing, search, selection and tile rendering occur in
the non-exported `:nitro_file_viewer_office` process. Requests, response bytes,
tile dimensions, sessions and queues are bounded; processing/rendering
deadlines kill the worker with no in-process fallback. The service shares the
host UID to access upstream's private extracted runtime/profile, so this is
crash/hang containment rather than a permission sandbox. The Linux-built
arm64 runtime now exists; the hostile physical-device matrix remains required
proof. Concurrent
Android Office viewers share the serialized worker; killing a timed-out request
therefore closes all active Office sessions, which receive an error and may
retry in a newly created process.

The pinned `COKit` office handle is a process singleton. Each platform creates
exactly one engine owner and one app-private runtime profile, then shares that
owner across document sessions. Individual sessions release only their own
document and tile cache; destroying the office handle while another viewer is
active, or trying to recreate it later in the same process, is forbidden. The
iOS profile is backup-excluded and abandoned profile data is removed before
the provider is installed on the next process launch. Android keeps the same
singleton inside its package-owned bootstrap and app-private data directory.

The iOS provider uses a `CATiledLayer` viewport and zero-copy Core Graphics
data providers. The Android provider uses an explicit native tile worker and a
byte-bounded bitmap LRU. Both use generation tokens, lazy visible-area paints,
pinch/double-tap zoom, native Writer page-rectangle navigation, named
sheet/slide-part navigation, COKit find-all with bounded native callback
payloads and viewport highlights, and deterministic native handle release.
Spreadsheet sessions wrap the tiled viewport in a horizontal native
`UICollectionView`/`RecyclerView` worksheet tab strip. Only visible cells are
created; COKit part names and bounded `getPartInfo()` visibility metadata are
read once on the existing native worker. Hidden worksheets are omitted from
ordinary chrome while explicit index/name calls retain raw part numbering. API
or tab selection updates the same selected/accessibility state without calling
LibreOfficeKit from the UI thread.
Android transfers that metadata through a dedicated batched Binder operation,
not one client round trip per name and part-info field. Named worksheet batches
are capped at 32 to bound worst-case UTF-16 Bundle size; presentation batches
are capped at 1,024 because they carry only fixed-width metadata. At the
configured 512-sheet and 10,000-slide limits this is 16 and 10 client calls,
respectively. The worker validates the requested range, field count, boolean
encoding, engine-part identity, and integer bounds before the UI caches the
result.
Presentation sessions additionally expose a virtualized horizontal thumbnail
navigator. A single low-priority/utility queue renders visible slide previews,
generation checks suppress stale work, and a costed cache receives one eighth
of `maxCacheBytes` up to 8 MiB. Hidden slides keep their original thumbnail/API
position and are labelled as hidden; entering presentation mode hides the strip
and next/previous stepping skips excluded slides. Outside presentation mode, an
accessible native Notes/Slide control switches the exact COKit document between
`COKitPartMode::SLIDES` and `COKitPartMode::NOTES` on the same serialized
worker. The current slide index and bounded document metadata are revalidated,
search state and cached thumbnails are purged, and notes pixels remain native.
Android carries the operation through the bounded Binder worker protocol; iOS
keeps it behind the Objective-C++ adapter mutex. The bridge compiles against
the exact pinned COKit headers, and the host integration test now checks that
notes render differently, retain navigation, preserve source bytes, and return
to slides. That expanded real-engine test has not been rerun in this workspace
because no host LibreOfficeKit runtime is installed; pinned mobile runtime and
device fidelity proof therefore remain open.
Calc additionally supports bounded A1 cell/range navigation and tap selection:
the bridge uses view-only `.uno:GoToCell`/pointer input, captures the native
cell-cursor rectangle plus bounded displayed text/formula callbacks, paints a
native selection outline, and emits `onCellSelect`. References are restricted
to the current sheet and Excel-compatible A1 bounds so an API call cannot be
repurposed as an external or named-range expression.
Writer sessions use the official double-click pointer input and
`TEXT_SELECTION` callback to select one word on long press. Callback geometry
is capped at 1 MiB/10,000 rectangles, selected UTF-8 is capped at 1 MiB, and
all engine waits remain on the serialized worker. The native overlay is
selectable regardless of clipboard policy, while iOS/Android offer Copy only
when the host enabled `allowCopy`; dismissal resets the engine selection.
Single taps also use the official `HYPERLINK_CLICKED` callback contract. URI
payloads are capped at 8 KiB in C++, stay on the serialized worker/Binder
boundary, and are decoded as strict UTF-8. They reach `onLinkPress` only when
the host enabled `allowExternalLinks`, after the existing platform URI
allowlist rejects file, script, control-character, oversized, and unknown
schemes. The package never opens the destination. Calc folds the callback into
the existing cell pointer operation so a link cannot be activated twice.
Draggable multi-word ranges, general LibreOffice invalidation callbacks,
internal-link device proof, speaker-note content/accessibility device proof, and
a measured global iOS tile-cache ceiling remain release work.

The public API addresses slides by their position. Current COKit addresses
Impress and Draw parts by stable per-session page identifiers, so the bridge
translates indexes through `getPartUniqueId()`/`getPartIndex()` for every
selection and tile paint. It never exposes those engine identifiers through
the TypeScript contract.

1. Before engine initialization, the platform provider runs the shared C++
   streaming container preflight against the staged local file. It verifies
   stored/deflated ZIP entries and CRCs and enforces the configured structural
   limits without extracting the package. Internal relationship targets are
   normalized into a byte-bounded graph and dependency cycles are rejected;
   external/hyperlink targets are counted but never traversed. Standard OOXML
   and ODF formula references are separately reduced to a bounded graph of
   formula cells; cycles and dependency chains beyond
   `maxFormulaRecursionDepth` are rejected without calculation or expansion of
   ordinary value-cell ranges. Legacy binary and encrypted OOXML
   wrappers continue to the password-aware engine because their inner package
   is not visible before decryption. Once authentication succeeds, the mobile
   COKit bridge rejects a decrypted Calc workbook over `maxWorksheetCount` and
   checks COKit's zero-based last-used row and column for every sheet against
   `maxRowCount`/`maxColumnCount` before callbacks are registered or a native
   document handle is returned. Other decrypted structural counts are not
   available through the view-only COKit API and remain an explicit release
   gate rather than being inferred from the worksheet bounding rectangle.
2. The platform provider opens only the local file supplied by the host and
   requests read-only rendering.
3. Engine initialization, document loading, callbacks, search, and tile paints
   run on a dedicated serialized native executor. They never run on the JS or
   UI thread.
4. The UI requests visible tiles only. Android bitmap memory is bounded by
   `maxCacheBytes`; iOS currently enforces the per-tile ceiling and purges on
   memory pressure, while a measured global `CATiledLayer` bound remains a
   release gate.
5. Tile results cross the adapter as native pixel buffers/surfaces, never as
   base64 or JavaScript document models.
6. Each open/cancel/close operation has a generation token so late callbacks
   cannot update a replaced viewer.
7. Password callbacks bridge to the package's existing request-ID flow. A
   password is supplied only to the matching load request, is never persisted,
   and is cleared from mutable native buffers as soon as practical.

Mobile bootstrap code may pass an already initialized `COKit*` into
the bridge. This is required on Android, where upstream initialization wires
the APK `AssetManager`, app data directory, cache directory, and packaged
runtime resources before returning the office handle.

The pinned source exports the Android `org.libreoffice.kit.COKit` JNI symbols
but does not ship a matching Java class. The package therefore owns a minimal
bootstrap shim. It loads only the engine library, copies the version-attested
`unpack/` tree into app-private storage with path containment checks and
returns the direct native handle. It does not import the upstream Android
editor activity, WebView, networking code, or document-picker behavior.

LibreOfficeKit's tiled API is an unstable upstream boundary. All calls remain
behind an internal adapter compiled against the pinned headers; none appear in
the package's public TypeScript, Swift, or Kotlin API.

## Inert-load hardening

The pinned upstream mobile loader is not safe enough for this package without a
small source patch: its Android path delegates macro execution to mutable
profile configuration, and its external-update load property is left as a
TODO. `fetch-engine.sh` therefore applies the checksum-pinned patch in
`third_party/libreoffice/patches` before any build. The guarded hardening path:

- forces `MacroExecMode::NEVER_EXECUTE` for every platform;
- the guarded iOS configuration additionally uses `--disable-scripting`, so
  script execution is compiled out (`HAVE_FEATURE_SCRIPTING=0`) and scripting
  factories are excluded from the generated native component registry;
- sets LibreOffice's global disable-macros flag and macro security level 3;
- loads with `UpdateDocMode::NO_UPDATE` so linked data/templates are not
  refreshed;
- installs an impossible network-host allowlist and clears host exemptions
  before each load;
- loads the document read-only from the outset.

The build records the cumulative security-manifest checksum, platform
compatibility-manifest checksum, curl version, and patched-loader checksum only
after the engine finishes. Runtime assembly refuses missing or stale build
attestation, and Gradle/CocoaPods compare the runtime security, compatibility,
and curl identities with `revision.env`.
Android source attestation verifies the complete approved compatibility stack
as one ordered Git tree. The patch applicator's `--verify-only` mode applies
every manifest entry to an isolated expected index, stages the actual versions
of exactly the files touched by that stack in a second isolated index, and
requires the resulting tree hashes to match. This accepts intentional overlap
where a later approved patch changes lines introduced by an earlier approved
patch, while still rejecting any extra source change. Both patch application
and the final security-metadata writer use this verifier, and the tooling suite
proves that a twice-applied approved stack passes while a post-patch source
tamper fails closed.
The adapter additionally requires `documentLoadWithOptions`; it will not fall
back to the less constrained load API.

Android also applies the independently checksummed
`0002-afdko-use-standard-uint32.patch`. The pinned upstream AFDKO SHA-1 source
declares a private `uint32_t`, which conflicts with the pinned NDK headers on 32-bit targets;
the compatibility patch selects `<stdint.h>` only for Android and is applied
through LibreOffice's normal external-project patch list. Its checksum is part
of the managed build-volume identity, build attestation, ABI manifests, AAR,
runtime SBOM, Gradle validation, and corresponding-source packet. It is not
misrepresented as security hardening or attributed to iOS artifacts.

iOS independently applies `0005-curl-no-tls-backend.patch`. The guarded CPiOS
build intentionally disables OpenSSL because the viewer performs no network
loads; curl 8.21.0 therefore requires explicit `--without-ssl` and
`--without-apple-sectrust` configuration. The separate iOS compatibility
manifest is recorded in the build attestation, assembled runtime, exact-file
and source-link SBOMs, XCFramework metadata, provenance, npm core SBOM, and
corresponding-source packet. It does not alter the Android security-patch
identity or claim to be an additional vulnerability fix.
The iOS assembler also forces deterministic Apple archive timestamps, writes a
relocatable static-link manifest, and removes one exact pinned Glade XML
comment containing an upstream author-machine path. The complete staged
archive then passes the private-path and credential leakage gate.

These controls establish the build policy but do not replace hostile fixture,
network-capture, or physical-device proof. A release artifact remains blocked
until macro-bearing documents, external images/data/templates, hyperlinks, and
embedded programs are verified inert on both platforms.

They also do not make an affected dependency version acceptable. The retained
pre-refresh RC inventories expose curl 8.14.1. A cve-bin-tool 3.4 NVD-only scan
found the 33 entries in curl's own 8.14.1 vulnerability table, including 16
rated critical/high by NVD. Android's missing `INTERNET` permission and the iOS
host/update deny policy make every described network-transfer path unreachable
in the supported viewer, but the version match placed those artifacts on hold.
The source pin now applies LibreOffice's upstream curl 8.21.0 integration and
records `CURL_VERSION=8.21.0` in every build/runtime/SBOM attestation. The four
Android ABIs and iOS arm64 runtime are now rebuilt, source-linked, inventoried,
and reproducibly packaged under this identity. Current Android and iOS
vulnerability scans remain required before the hold can be lifted.
The exact historical evidence and false-positive dispositions are in
[Dependency security](DEPENDENCY_SECURITY.md).

## Build workflow

Fetch the audited source into an external absolute path:

```sh
scripts/libreoffice/fetch-engine.sh /opt/src/collabora-office
```

Fetching fails if the reviewed patch checksum changes or the patch no longer
applies cleanly to the exact pinned source. The fetch is staged beside the
requested output and moved into place only after its commit, COKit headers, and
security patch pass validation, so an interrupted fetch cannot be consumed as
a checkout.

The canonical source remains Collabora Gerrit. If that endpoint is temporarily
unable to serve the pinned pack, the checked-in official read-only mirror may
be selected explicitly; the same full commit SHA remains mandatory:

```sh
NFV_ENGINE_FETCH_SOURCE=mirror \
  scripts/libreoffice/fetch-engine.sh /opt/src/collabora-office
```

Build Android on Linux, using a clean checkout for each ABI. Although the
upstream instructions document an older tested NDK, this project pins exact
NDK r27b (`27.1.12297006`) to match both supported React Native endpoints.
The build script supplies `-Wl,-z,max-page-size=16384` and
`-Wl,-z,common-page-size=16384`. Compatibility patch
`0015-android-16kb-page-size-link-flags.patch` makes the final
`liblo-native-code.so` rule consume `LDFLAGS`, makes that rule depend on its
included makefile for stale-safe relinking, and appends the same flags to
NSS's separate `DSO_LDOPTS` link path. A changed compatibility identity uses
a fresh native work and cache volume because an already unpacked NSS tree
cannot establish clean patch replay. The assembled and final-package gates
still verify every 64-bit ELF segment rather than assuming the toolchain
default is sufficient:

```sh
ANDROID_SDK_ROOT=/opt/android-sdk \
ANDROID_NDK_ROOT=/opt/android-sdk/ndk/27.1.12297006 \
scripts/libreoffice/build-android-engine.sh \
  /opt/src/collabora-office-arm64 arm64-v8a
```

The supported Android OS floor is API 24. It is enforced by the package
`minSdk`, the runtime AAR manifest generated from `ANDROID_MIN_API=24`, and the
AAR verifier. LibreOffice's NDK configuration currently compiles against the
older API 21 native surface; that is a conservative symbol-availability floor,
not permission to install or run the package below API 24. Raising the native
compile floor is unnecessary unless the bridge begins using API 24-only NDK
symbols.

On macOS, use the guarded Docker wrapper rather than attempting to run Linux
NDK host tools directly. It builds an exact `linux/amd64` image with Node 22,
JDK 17, SDK Platform/Build Tools 36, and NDK 27.1.12297006. The base image,
Android command-line tools, and NDK download are checksum pinned. The NDK layer
requires the exact 663,976,775-byte archive, Google-published SHA-1
`6fc476b2e57d7c01ac0c95817746b927035b9749`, and locally captured SHA-256
`33e16af1a6bbabe12cad54b2117085c07eab7e4fa67cdd831805f0e94fd826c1`
before extraction, then writes a six-field attestation
inside the installed NDK. Runtime assembly refuses an absent, linked, duplicate,
or changed attestation. The wrapper
clones the exact committed source (not host working-tree edits) into a
project-labelled Linux Docker volume, so case-sensitive filesystem semantics
and interrupted-build reuse are preserved. Volume identity includes the exact
engine revision, both Android patch checksums, the NDK archive SHA-256, and the
ABI, so changed build inputs never resume an older work tree. The repository and host source are
mounted read-only; the container receives no device, Docker socket, privileged
mode, or unrelated host output directory.

The build is large. Provision the sparse container disk with 220 GiB capacity,
and put both Docker storage and runtime output on the external SSD. The
project-only Colima wrapper currently enforces a 20 GiB hard free-space floor
and a slightly higher stopped-profile start floor; the inner build wrapper
inherits that hard floor instead of reverting to its conservative 180 GiB
first-build default. For an external SSD, enable the guard shown below. With
Docker Desktop, the wrapper checks its
configured data folder. With another Docker context, set
`NFV_DOCKER_STORAGE_ROOT` to the external root that contains its Unix socket.
Both paths fail closed if storage escapes `/Volumes` or the output is on a
different filesystem. The wrapper requires an Android SDK licence already
accepted by the developer through Android Studio; that host licence is passed
as a BuildKit secret and the script never accepts new terms automatically.

```sh
NFV_REQUIRE_EXTERNAL_SSD=1 \
NITRO_BUILD_JOBS=2 \
scripts/libreoffice/build-android-engine-on-macos.sh \
  /Volumes/External/source/collabora-office \
  arm64-v8a \
  /Volumes/External/artifacts/nitro-file-viewer-libreoffice-arm64
```

For an independent reproducibility build, set a unique
`NFV_BUILD_INSTANCE`. The validated 1-32 character suffix creates a separate
managed work volume without deleting or resuming the primary ABI build. The
download/Gradle/ccache volume remains identity-pinned and shared. Set
`NFV_DISABLE_CCACHE=1` when the comparison must exercise the compiler rather
than accept content-addressed ccache hits:

```sh
NFV_BUILD_INSTANCE=repro-c \
NFV_DISABLE_CCACHE=1 \
NFV_REQUIRE_EXTERNAL_SSD=1 \
NITRO_BUILD_JOBS=4 \
scripts/libreoffice/build-android-engine-on-macos.sh \
  /Volumes/External/source/collabora-office \
  arm64-v8a \
  /Volumes/External/artifacts/nitro-file-viewer-libreoffice-arm64-repro-c
```

The pinned upstream configure logic previously probed bundled ZXing headers
under `workdir/UnpackedTarball` before the first build had unpacked them. A
clean configure therefore disabled `HAVE_ZXING_TOSVG`, while a configure
resumed after unpacking enabled it and changed `QrCodeGenDialog.o` and the
final native library. Patch
`0013-deterministic-internal-zxing-tosvg.patch` retains the compile probe for a
system ZXing installation but directly enables the known capability for the
pinned bundled source. Android and iOS share this patch, and the Android build
fails closed unless `config_host/config_zxing.h` contains the enabled macro.
The retained pre-fix A/B/C artifacts are diagnostic evidence only; two new
clean isolated builds under the current compatibility identity must match
byte-for-byte before any ABI is accepted.

Each named work volume is retained for interruption recovery and forensic
comparison. Account for it separately when enforcing `NFV_MIN_FREE_GIB`; do
not remove an accepted build volume until its exported runtime, SBOM, and
reproducibility evidence have been sealed.

Docker Desktop is not required. On Apple Silicon, the checked-in Colima entry
point creates or resumes a project-only VZ/Rosetta Docker profile. Its VM,
220 GiB sparse container disk, cache, Docker configuration, socket, managed
build volumes, and output all remain on the external SSD. The isolated Docker
configuration does not replace the developer's normal Docker context, and the
VM mounts only this repository. Colima, the Docker CLI, and Docker Buildx must
already be installed; the script never installs host software or accepts
licences.

```sh
NFV_COLIMA_CPUS=8 \
NFV_COLIMA_MEMORY_GIB=16 \
NITRO_BUILD_JOBS=4 \
scripts/libreoffice/build-android-engine-with-colima-on-macos.sh \
  /Volumes/External/source/collabora-office \
  armeabi-v7a \
  /Volumes/External/artifacts/nitro-file-viewer-libreoffice-armeabi-v7a
```

The defaults are six VM CPUs, 12 GiB RAM, a 220 GiB container disk, a 30 GiB
root disk, and two compile jobs. They can be overridden with
`NFV_COLIMA_CPUS`, `NFV_COLIMA_MEMORY_GIB`, `NFV_COLIMA_DISK_GIB`,
`NFV_COLIMA_ROOT_DISK_GIB`, and `NITRO_BUILD_JOBS`; the helper enforces ranges
of 2-16 CPUs, 8-64 GiB RAM, 180-1024 GiB for the container disk, and 20-128 GiB
for the root disk. The default project paths are `.artifacts/c`,
`.artifacts/colima-cache`, and `.artifacts/dc`; keeping the first path short
avoids the macOS Unix-socket path limit. An explicit `NFV_COLIMA_HOME` must also
be an absolute external-SSD path. The completed four-ABI RC build used the
larger 8-CPU/16-GiB profile and four compile jobs for ABIs built after x86_64;
that measured setting is shown above and is the recommended starting point when
the host has enough capacity.

Before a stopped profile starts, the wrapper requires at least 22,020,096 KiB
free on its external filesystem and 2,097,152 KiB free on macOS's internal
Data volume. Once a profile is already running, it leaves that build alone but
refuses to launch another phase below the 20,971,520 KiB external hard floor.
The defaults can be tightened with `NFV_COLIMA_START_FLOOR_KIB`,
`NFV_INTERNAL_DATA_START_FLOOR_KIB`, and `NFV_COLIMA_HARD_FLOOR_KIB`; the start
floor cannot be configured below the hard floor. Free space is checked again
after startup, and a profile started by that invocation is stopped if startup
itself crosses the hard floor.

`NITRO_BUILD_JOBS` is also passed as `NPROC` to Collabora's mobile-assets
makefile. That upstream makefile otherwise derives a fresh `-j`/`-l` pair from
all visible VM CPUs and can silently exceed the requested job budget. The
project tooling test pins this nested-build contract.

For Docker Desktop on Apple Silicon, enable its Rosetta support instead. The
first run under either engine downloads the pinned toolchain and upstream
source dependencies and may take hours. A failed compile can be rerun with the
same command; the source/build tree remains in its revision/patch/ABI-specific
Docker volume. The final runtime is fully offline and contains no Docker or
Colima dependency. They are build tooling only and are not shipped by this npm
package.

ABI work trees remain separate, while a second managed cache volume shares
only Gradle downloads and ccache objects across builds with the same exact
engine revision, both patch checksums, and NDK archive SHA-256. Compiler command lines remain part of
ccache's key, so ABI-specific results cannot alias one another. A changed source,
patch, or NDK archive pin selects a new cache volume rather than trusting stale
objects.

Android engine compilation also applies deterministic `-ffile-prefix-map`,
`-fmacro-prefix-map`, and `-fdebug-prefix-map` mappings from the managed checkout
to `/usr/src/nitro-file-viewer/libreoffice`. The Android compatibility patch
omits LibreOffice's desktop-only VCL-demo `SRC_ROOT` fallback from mobile
binaries, and runtime assembly removes the one pinned Glade author-path comment
with an exact fail-closed match. The assembled-runtime verifier byte-scans the
result for host paths, build-volume paths, environment settings, private keys,
and common credential shapes before an ABI can be merged.

Assemble each successfully built ABI into its own external partial runtime.
Each partial records the exact engine revision, security-patch checksum,
Android compatibility-patch checksum, ABI, and exact NDK archive filename, URL,
byte count, SHA-1, SHA-256, and revision used for that native build:

```sh
scripts/libreoffice/assemble-android-runtime.sh \
  /opt/src/collabora-office-arm64 arm64-v8a \
  /opt/artifacts/nitro-file-viewer-libreoffice-arm64
```

Merge clean partials only after every release ABI has passed verification:

```sh
ANDROID_NDK_ROOT=/opt/android-sdk/ndk/27.1.12297006 \
scripts/libreoffice/merge-android-runtimes.sh \
  /opt/artifacts/nitro-file-viewer-libreoffice \
  /opt/artifacts/nitro-file-viewer-libreoffice-arm64 \
  /opt/artifacts/nitro-file-viewer-libreoffice-armeabi-v7a \
  /opt/artifacts/nitro-file-viewer-libreoffice-x86_64 \
  /opt/artifacts/nitro-file-viewer-libreoffice-x86
```

The merger fails closed on duplicate or undeclared ABIs, symlinks and special
files, different shared headers/assets/notices, different engine metadata,
stale NDKs, or mixed NDK archive identities. It builds in a private temporary directory,
revalidates every final ABI and writes a new SBOM over the merged tree. It never
adds files to an existing publishable runtime.

For a 1.x consumer, `android/build.gradle` resolves the exact public
`io.github.chrisbowler:nitro-file-viewer-libreoffice-runtime` AAR automatically,
consumes its header-only Prefab module, and verifies the resolved AAR SHA-256,
four ABI set, engine revision, security-patch digest, resources, notices,
minimum API, and permissionless manifest before `preBuild`. The checked-in
runtime pin now identifies the verified current r27b AAR; predecessor AARs that
predate the current compatibility and packaging identities remain historical
engineering evidence only. A normal consumer install still cannot resolve an
approved artifact until it is published. Set
`nitroFileViewerLite=true` only for the explicit engine-free 1.x opt-out.

The absolute runtime-directory path below is a maintainer source-build fallback
only; it is not part of the stable consumer installation:

```properties
# android/gradle.properties or a CI -P argument; use an absolute path
nitroFileViewerLibreOfficeRuntimeDir=/opt/artifacts/nitro-file-viewer-libreoffice
```

The Gradle property adds the pinned runtime assets and JNI libraries, verifies
the engine revision and security-patch attestation, then compiles the bridge
against the matching `COKit` headers. The package-owned bootstrap validates
the same metadata from the APK before extracting private runtime files.
Omitting the property produces the small fail-closed core build.

The manual `Build Android LibreOffice runtime` GitHub Actions workflow encodes
the same four-ABI process. It intentionally runs only through
`workflow_dispatch` on a maintainer-controlled runner labelled
`libreoffice-android`; it must never run source-building jobs from pull-request
code. The Linux x64 runner must use Actions Runner 2.327.1 or newer, export
`ANDROID_SDK_ROOT` and exact NDK r27b `ANDROID_NDK_ROOT`, provide JDK 17
and the upstream LibreOffice build dependencies, and have enough private disk
for a clean checkout per ABI. The repository workflow is a reproducible
four-ABI build contract and has not yet run on that controlled runner. The same
scripts have separately completed all four ABIs, the fail-closed merge, and
byte-reproducible local Maven staging in the isolated SSD-backed builder
workflow described above. A fresh exact-tarball RN 0.87 consumer installed
offline and pins the replacement AAR. A disposable Gradle launcher selected
Gradle's bundled single-process paths to avoid the workspace's blanket socket
denial; exact-AAR verification and four-ABI Debug/R8 Release builds passed
without modifying the consumer or package. The unmodified-Gradle repeat and
hosted provenance from the declared Actions runner remain mandatory.

Build iOS on macOS:

```sh
scripts/libreoffice/build-ios-engine.sh /opt/src/collabora-office-ios
scripts/libreoffice/assemble-ios-runtime.sh \
  /opt/src/collabora-office-ios \
  /opt/artifacts/nitro-file-viewer-libreoffice-ios
NITRO_FILE_VIEWER_LIBREOFFICE_IOS_RUNTIME_DIR=\
/opt/artifacts/nitro-file-viewer-libreoffice-ios \
  bundle exec pod install
xcodebuild -workspace example/ios/NitroFileViewerExample.xcworkspace \
  -scheme NitroFileViewerExample -configuration Release \
  -sdk iphoneos -destination generic/platform=iOS \
  -derivedDataPath /opt/artifacts/nitro-file-viewer-ios-release \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO build
scripts/libreoffice/verify-ios-release-app.sh \
  /opt/artifacts/nitro-file-viewer-libreoffice-ios \
  /opt/artifacts/nitro-file-viewer-ios-release/Build/Products/Release-iphoneos/NitroFileViewerExample.app
```

The same verifier accepts the exact staged binary pod as its first argument.
Pass `device` (the default) for the real arm64 engine, or `simulator` for the
explicit arm64/x86_64 unavailable-engine stubs. It supports both Release apps,
where application code is linked into `CFBundleExecutable`, and modern Xcode
Debug apps, where the launcher loads the exact
`<CFBundleExecutable>.debug.dylib` image. It rejects an unreferenced, missing,
symbolic, non-Mach-O, or architecture-mismatched application Debug dylib. The
verifier byte-compares the complete namespaced resource bundle and
independently checks the expected symbols and system linkage across every
loaded application slice:

```sh
scripts/libreoffice/verify-ios-release-app.sh \
  /opt/artifacts/NitroFileViewerLibreOfficeRuntime-local-pod \
  /opt/artifacts/device/Build/Products/Release-iphoneos/NitroFileViewerExample.app \
  device
scripts/libreoffice/verify-ios-release-app.sh \
  /opt/artifacts/NitroFileViewerLibreOfficeRuntime-local-pod \
  /opt/artifacts/simulator/Build/Products/Release-iphonesimulator/NitroFileViewerExample.app \
  simulator
```

The iOS assembler consumes the official static-library file list, generated
static UNO component registry, runtime resources, matching headers and source
metadata into a relocatable external directory. Loose upstream objects are
wrapped as conventional `lib*.a` archives for CocoaPods. The upstream manifest
contains both NSS's dynamic `libfreebl` facade and the direct
`Darwin_SINGLE_SHLIB` objects. A single Mach-O cannot safely contain both: the
facade's function table can bind back to its own public `BL_Init` wrapper and
recurse. Assembly therefore omits exactly that inapplicable dynamic facade,
retains the direct static initialization and SEED symbols, records
`NSS_FREEBL_LINKAGE=direct-static`, and fails if the expected layout changes.
The runtime verifier independently rejects a facade archive, duplicate/missing
direct initialization, hidden SEED entry points, or mismatched linkage
metadata. Release assembly also removes DWARF sections from every archive by
default; this preserves executable code and global link symbols while reducing
the external developer artifact substantially. Set
`NITRO_FILE_VIEWER_KEEP_ENGINE_DEBUG_SYMBOLS=1` only for retained-source
symbolication builds. The podspec verifies
the pinned revision and security-patch attestation, compiles the generated
registry once, links every listed archive plus the required system SQLite,
copies each top-level engine resource entry exactly once while preserving its
relative layout, and enables the real bridge only when
`NITRO_FILE_VIEWER_LIBREOFFICE_IOS_RUNTIME_DIR` is present.
The post-build verifier rejects a non-arm64 executable, missing static COKit or
package bridge symbols, missing system linkage, dynamic LibreOffice libraries,
changed or omitted runtime resources/notices, and loose static build inputs in
the application bundle.
The assembler requires LibreOffice's generated plain-text and HTML third-party
licence inventories plus Apache NOTICE and COPYING; CocoaPods copies those
prefixed notice files into the consuming app. Android already packages its
generated licence/notice assets and also retains the same complete files at the
external runtime root for release automation. Both assemblers then emit an
adjacent CycloneDX 1.6 `<runtime>.cdx.json` sidecar. Generation revalidates the
pinned revision and applicable patch set, checks the platform's library/ABI
manifest, and hashes every native binary, font, dictionary, registry, notice
and other runtime file. See [Software bill of materials](SBOM.md) for the exact
coverage and the remaining source-level attribution gate.

Default stripped release assembly reduces the external engine runtime from
roughly 12 GB of build inputs to 782 MB: 633 MB of static libraries, 148 MB of
resources and 680 KB of notices. A compressed diagnostic archive of that
external runtime is 231 MiB. The example Release `.app` measures 380 MB
unstripped (175 MB executable), and a diagnostic symbol strip reduces the
executable to 120 MB. These numbers are not final App Store sizes or isolated
package overhead. Resource/code pruning remains blocked on
physical-device fixtures because removing filters, fonts, registries, or UI
definitions without opening the complete required format matrix can silently
break fidelity or password flows.

The upstream iOS engine currently targets physical arm64 iOS devices, not the
iOS Simulator. Simulator development must continue using built-in formats or a
test double until an audited simulator engine is produced.

Android packaging must include more than `liblo-native-code.so`. The assembled
upstream runtime and its AAR include the matching NSS libraries,
`libc++_shared.so`, registry and filter data, bootstrap files, type/service
databases, fallback fonts, and licence notices. The npm library deliberately
excludes transitive `libc++_shared.so` entries so that the final application
contains exactly one app-owned shared C++ runtime rather than colliding AAR
copies. `build-android-engine.sh` prepares the complete upstream runtime,
`verify-android-runtime.sh` rejects an incomplete build, and
`verify-assembled-android-runtime.sh` validates the exact directory consumed
by Gradle before alignment is checked. Its ABI manifest also binds each native
directory to the pinned engine, security patch, Android compatibility patch,
and NDK revision; the merged release SBOM exposes both patch and NDK
provenance.

One STL in the final app is necessary but does not by itself prove that native
libraries built by different NDK releases are compatible. Each supported
React Native endpoint must therefore be checked from the final APK/AAB: record
which `libc++_shared.so` was selected, retain the NDK identity of the package
bridge and engine, verify that their dynamic C++ requirements resolve, and run
the release fixture matrix at the supported Android floor and latest target.
An untested consumer STL/NDK combination remains outside the evidence boundary;
successful runtime-AAR verification must not be presented as universal
final-app C++ ABI compatibility.

The next-source gate is
`scripts/android/verify-final-cxx-runtime-compatibility.mjs`. It reads the APK
or AAB central directory without unpacking the whole artifact, rejects unsafe,
duplicated, case-colliding, symlinked, overlapping, encrypted, or oversized
entries, and requires one `libc++_shared.so`, `libnitrofileviewer.so`, and
`liblo-native-code.so` for every requested ABI. It decodes
`.note.android.ident`, checks the ELF machine/SONAME/`DT_NEEDED` contract, and
matches versioned strong C++ runtime imports against the selected STL. Mixed
selected-STL, bridge, and engine NDK identities fail with
`NDK_IDENTITY_MISMATCH`; there is deliberately no command-line bypass. The
only non-identical compatibility profile is the exact, role-bound official
r27b composite described below. Any release, build-number, or role mismatch
still fails closed.

Run the strict check separately on the release AAB and the APK produced from
it, always pinning the artifact digest in retained evidence:

```sh
node scripts/android/verify-final-cxx-runtime-compatibility.mjs \
  --artifact /opt/artifacts/app-release.aab \
  --expected-sha256 <64-lowercase-hex> \
  --expected-stl-ndk r27-beta1 \
  --expected-bridge-ndk r27b \
  --expected-engine-ndk r27b \
  --output /opt/evidence/final-aab-cxx-runtime.json
```

The package bridge now explicitly inherits the consumer root project's
`ndkVersion`, with `27.1.12297006` only as the supported-range fallback. This
prevents an ambient newer SDK from silently changing the bridge producer.
That source correction is not evidence for an already-built artifact; a fresh
next candidate must still pass this verifier and the device matrices.

Both retained React Native endpoint consumers select Android NDK
`27.1.12297006`. The official r27b package is a composite identity: its shipped
`libc++_shared.so` records release `r27-beta1`, build `11883388`, while the
bridge and engine built with that NDK record release `r27b`, build `12297006`.
The strict verifier names only that exact role/build tuple
`android-ndk-r27b-official-composite`; it does not generalize across other r27
patches or producer roles. That aligned four-ABI engine rebuild and local Maven
staging have now completed. The retained r29 engine is historical and remains
blocked from release; the resulting exact-current consumer APK/AAB, device
matrices, hosted provenance, and publication gates are still open.

After Android packaging, verify every shared library and the final APK/AAB. The
included script requires 16 KB ELF `LOAD` alignment for the 64-bit
`arm64-v8a` and `x86_64` ABIs. Android devices with 16 KB pages execute 64-bit
processes, so the 32-bit `armeabi-v7a` and `x86` inputs are instead required to
contain valid ELF `LOAD` segments. Android's `zipalign -P 16` check remains
mandatory for every native-library entry in the final package.

```sh
ANDROID_NDK_ROOT=/opt/android-sdk/ndk/27.1.12297006 \
scripts/libreoffice/verify-android-alignment.sh \
  /opt/artifacts/android/arm64-v8a arm64-v8a
```

## Pinned host-runtime validation

Filter-security and renderer-lifecycle evidence uses a clean macOS host build
from the same Collabora revision and patch identities as the mobile runtime.
`scripts/libreoffice/build-filter-host-runtime.sh` verifies the source state,
builds COKit, checks the `cokit_hook_2` export, and writes a hash-bound
`filter-host-runtime.env` record before any campaign can run.

The 2026-08-20 host build pins Collabora revision
`4fc9205507bc015076ef729ea33bde5fefff8c22`. Its
`Contents/Frameworks/libmergedlo.dylib` has SHA-256
`302e115d9ecdb1c8ea7c35bfcc79dfbab4942faec22831ccb3586fee495d361c`;
the generated runtime metadata has SHA-256
`478ffbb2ab8cb77f8b18a76315d77cfb8c9e611131adf3a4f2371e0db6c998cf`.
The build records security-patch SHA-256
`4f9b066a1ade9adb48a63b8685255f7dcd7e9e6cb0bf47746362ebc97a3d0387`
and the exact COKit header hashes consumed by the package bridge.

The first 3,601.992-second real-engine campaign retained one unsupported XML
encoding import abort. The exact input reproduced three times, shared
production preflight now rejects it before engine initialization, and the
reproducer is part of the permanent bridge corpus. A 32-input post-fix replay
passes with zero findings and unchanged fixtures. The corrected campaign then
completed 5,211 mutations in 3,600.380 seconds: 3,522 raw, 818 structured ZIP,
and 871 structured CFB mutations, with zero findings/reproducers and unchanged
fixtures. Its 3,580-byte log has SHA-256
`1c89667db3445267e4ba27b4a413911d8d63e8ca25e8a1e412abdf2f27f9659c`.
The exact same pinned host runtime subsequently verified all 32
renderer-backed fixtures, simultaneous Writer/Calc/Impress isolation, and 50
open/render/close cycles per family. Peak RSS growth was 3,620,864 bytes for
Writer, 229,376 bytes for Calc, and 5,652,480 bytes for Impress; the 1,632-byte
stdout has SHA-256
`4c5f6c05d943c03ea26696619f0061643246152f2ad2423886947688199f3077`.
UBSan instruments the project-owned bridge and worker; this ordinary host
engine is not represented as a sanitized LibreOffice binary.

## Formats to prove

The first-release fixture suite covers `.doc`, `.docx`, `.rtf`, `.odt`, `.xls`,
`.xlsx`, `.ods`, `.ppt`, `.pptx`, `.pps`, `.ppsx`, and `.odp`. Each family needs
known-good, encrypted, wrong-password, corrupt, truncated, oversized, embedded
object, external-relationship, cancellation, source-immutability, and airplane-
mode tests. Rendering a filename once is not sufficient evidence.

References:

- [LibreOffice licensing](https://www.libreoffice.org/licenses/)
- [LibreOfficeKit API](https://docs.libreoffice.org/libreofficekit.html)
- [Collabora iOS build](https://www.collaboraoffice.org/post/build-code-ios/)
- [Collabora Android build](https://www.collaboraoffice.org/post/build-code-android/)
- [Android 16 KB page-size guidance](https://developer.android.com/guide/practices/page-sizes)
