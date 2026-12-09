# LibreOffice/Collabora engine integration

## Selected free engine

The selected Office/OpenDocument engine is a modified build of the Collabora Online / LibreOffice core, used through its native tiled kit, named `COKit` at the pinned revision. Package/provider names retain LibreOffice terminology. It renders local documents without a browser UI, WebView, server or cloud conversion. The MIT viewer/adapter and the separately licensed native engine are different distribution inputs.

The 1.0.0 archive carries the engine binaries and resources under `native/` and resolves nothing from Maven or CocoaPods for the engine. The paragraphs below about public Maven and CocoaPods artifacts describe a route with separate runtime artifacts that was planned and is not published.

Native candidates in this repository are staged locally; this guide does not approve publication or a combined successor. Historical builds, four-ABI packaging, Simulator stubs and device passes qualify only their recorded bytes. At the full guide's corrected-successor checkpoint, Android native proof covered arm64-v8a only; predecessor four-ABI packaging does not qualify other successor ABIs. Security, legal, accessibility, lifecycle, performance, corresponding-source and publication gates remain open wherever the release register says so.

## 1.0 binary distribution staging

The normal 1.x contract automatically resolves a pinned public Maven AAR on Android and a CocoaPods XCFramework archive on iOS. Consumers need no engine path or custom downloader. The source candidate's required native dependencies are not yet approved public artifacts: dependency resolution can fail until publication. A successful private local installation does not prove public resolution or production acceptance.

Install the exact viewer and the Nitro Modules peer required by its packed manifest, use the supported React Native New Architecture/iOS/Android floors, run the application's normal Pods/native dependency installation, then rebuild the app. Nitro does not run in Expo Go. Inspect `onReady` capability flags; filenames and successful dependency resolution are not rendering proof.

### Android consumers

`android/build.gradle` resolves `io.github.bowlerr:nitro-file-viewer-libreoffice-runtime` at the exact package pin and consumes its header-only Prefab module. Before `preBuild`, validation checks AAR SHA-256, engine revision, security/compatibility identities, all four release ABIs (`arm64-v8a`, `armeabi-v7a`, `x86_64`, `x86`), resources/notices, API 24 minimum and the permissionless manifest. Do not substitute a predecessor by version label or disable these checks.

The host `Application.onCreate()` runs in package services too. Call the packaged process guard immediately after `super.onCreate()` and before React Native or other main-process initialization; follow [Android process integration](ANDROID_ISOLATION.md). The PDF service is permissionless/isolated. Office's non-exported `:nitro_file_viewer_office` worker shares the host UID and is crash/hang containment, not a permission sandbox.

### iOS consumers

Use normal CocoaPods integration (and the project's pinned Bundler where applicable), then rebuild. Keep Pods settings consistent when regenerating them. The binary package must supply the exact device/Simulator slices needed, namespaced resources, notices, privacy metadata and matching COKit integration. Historical archives had real device code with unavailable Simulator stubs. A generic SDK build or a Simulator stub does not prove Office rendering; a real arm64 Simulator engine must be separately attested and match the device source/patch inputs. Do not infer availability from architecture names alone.

Full iOS uses the registered Writer/Office provider for RTF; attributed-text fallback is used only when that provider is unavailable, never as a retry after its error. See the [format matrix](FORMAT_SUPPORT.md) and [fidelity limits](RENDERING_FIDELITY.md); historical RTF render/search evidence is not corrected two-page/footer fidelity proof.

### Explicit Lite mode and local overrides

With manual runtime overrides absent, Lite is the intentional engine-free opt-out, retaining built-in PDF/text/Markdown/CSV/TSV capabilities. Before selecting it, remove `nitroFileViewerLibreOfficeRuntimeDir` entirely from Gradle properties and `-P`/inherited build arguments, and unset `NITRO_FILE_VIEWER_LIBREOFFICE_IOS_RUNTIME_DIR`. Android rejects Lite plus a manual runtime. The current iOS podspec can still choose the manual runtime when both are set; it does not reject that combination, and Lite alone then does not guarantee an engine-free app. Office/ODF availability remains capability-driven; there is no external-app/cloud fallback.

```properties
# android/gradle.properties
nitroFileViewerLite=true
```

```sh
env -u NITRO_FILE_VIEWER_LIBREOFFICE_IOS_RUNTIME_DIR \
  NITRO_FILE_VIEWER_LITE=1 bundle exec pod install
```

An absolute directory override is a maintainer/private source-build route, not the stable public installation. Supply the complete verified runtime, matching headers/resources/notices and all revision/patch attestations; a lone shared/static library is insufficient.

```properties
# android/gradle.properties or a CI -P argument
nitroFileViewerLibreOfficeRuntimeDir=/absolute/verified-android-runtime
```

```sh
NITRO_FILE_VIEWER_LIBREOFFICE_IOS_RUNTIME_DIR=/absolute/verified-ios-runtime \
  bundle exec pod install
```

Android validates the same metadata before private resource extraction and JNI bootstrap. iOS verifies the runtime, compiles the generated registry once and links the listed archives/system libraries. Do not alter pins to accept a mismatch. Absence of a manual override is not a substitute for the explicit Lite setting in the default 1.x path.

### Offline installation and use

Viewing uses only the host-staged local document and does not fetch linked content. Dependency acquisition is separate: before an offline native build, obtain the exact npm/Yarn, Maven, CocoaPods and native runtime inputs plus required toolchain/dependency caches from an approved source, retain their checksums/locks and verify them locally. An unpublished artifact requires the separately reviewed matching local route, not an invented public URL. Run the offline build with network disabled and the actual locked/private caches; missing inputs fail closed. Do not weaken verification or silently fetch another engine.

The runtime must retain complete filters, registries, bootstrap files, fonts, dictionaries, NSS/system dependencies and notices. Pruning them requires the full physical fixture/fidelity/password matrix; a smaller package or one successful open is not proof. Docker/Colima are build tools only, never application/runtime dependencies.

## Packaging boundary

- Keep the viewer API, lifecycle/security policy and adapters under MIT; do not put engine source or generated engine binaries in the core npm tarball. The 1.0.0 archive with the engines embedded is the exception: it carries the engine binaries under `native/`, and with them the obligations in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- Match engine revision, exact COKit headers, security/compatibility/packaging patch manifests and binary attestations from `third_party/libreoffice/revision.env`. Reject ABI, revision or patch mismatch.
- Distribute the applicable MPL-2.0, MPL-1.1 and third-party licence/notice material, the exact corresponding-source access/offer, complete patches/build support, SBOMs and vulnerability report with the engine. Nothing that is only under the LGPL or GPL ships; [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) is the list.
- No qualified legal review was done; the owner decided on 6 December 2026 to release without one. Engineering reviews of the licences were done between 27 November and 6 December 2026; they are not a legal sign-off. Relinking and object-file requirements came from LGPL-only code, which no longer ships (CppUnit was removed from the iOS libraries on 4 December 2026). This engineering guide grants no legal or release clearance.
- Use immutable tested source/notice URLs when publishing. The download address of the source set for 1.0.0 is in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md); it works without signing in once the repository is public.

The npm installation is not a native engine source checkout. The corresponding source for this version is one separate archive, `nitro-file-viewer-1.0.0-corresponding-source.tar`: the pristine engine archive at the pinned revision, the source archives of the linked dependencies and packaged fonts, this project's patches and manifests, the build scripts under `build/`, `BUILDING.md` and the licence material. Where to get it and whom to contact are stated in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Check it against its own `SHA256SUMS`. Missing source, notices or a working way to obtain them is a distribution gap, not something the MIT licence of this wrapper cures. See [SBOM coverage](SBOM.md) and [dependency security](DEPENDENCY_SECURITY.md).

## Native architecture

One process-wide COKit owner and app-private profile serves serialized document sessions. Sessions release their own document/cache only; destroying or recreating the engine while another session is active is forbidden. iOS backup-excludes profiles and removes abandoned profile data at next provider installation; Android bootstraps exact attested resources in app-private storage. Engine/JNI/C ABI details remain internal, never public TypeScript APIs.

Engine initialization, loading, callbacks, search and tile painting run on serialized native workers, not JS/UI threads. Visible-area scheduling and generation checks reject bound obsolete tile/search completions; same-URI/untagged reload and full physical lifecycle correctness remain unproved. Native pixels/document models never pass through JS/base64. Android uses a byte-bounded bitmap LRU. iOS enforces per-tile allocation limits and pressure purges; a measured global `CATiledLayer` cache ceiling is still a release requirement.

Android parsing/rendering deadlines kill the Office worker with no in-process fallback. Concurrent Office sessions share that worker, so a timeout closes all active sessions with an error; a later explicit retry creates a new process. This is not a permission boundary or proof of hostile-device containment.

Before opening, streaming preflight verifies stored/deflated ZIP entries/CRCs, structural limits, internal relationship graphs and `maxFormulaRecursionDepth` without extraction or calculation. External targets are counted, never traversed. Legacy/encrypted wrappers require password-aware loading. After authentication, Calc sheet count and each sheet's last-used row/column are checked against `maxWorksheetCount`, `maxRowCount` and `maxColumnCount` before a handle is returned; other decrypted structural counts are not exposed by view-only COKit and remain a gate.

Writer selection uses native word callbacks: geometry <=1 MiB/10,000 rectangles and selected UTF-8 <=1 MiB. Copy requires host `allowCopy`. Links require host `allowExternalLinks`, strict UTF-8, an 8 KiB payload ceiling and the platform URI allowlist; file/script/control/unknown destinations are rejected and the package never opens a URL itself. Passwords are request-bound, never persisted and cleared from mutable buffers as practical.

Calc A1 navigation is restricted to the current sheet and Excel bounds; it cannot become an external/named expression. Sheet tabs and slide thumbnails are virtualized; hidden parts preserve raw API numbering. Android metadata batches are capped at 32 named sheets or 1,024 slide records (16/10 calls at the configured 512-sheet/10,000-slide maxima). The thumbnail cache receives one eighth of `maxCacheBytes`, capped at 8 MiB. Notes/Slide changes use the same serialized document and invalidate search/preview state. General invalidation, multi-word selection, internal-link and notes/accessibility device proof remain separate work.

## Inert-load hardening

The upstream loader needs the checksum-pinned project patch set; upstream/profile defaults alone are insufficient. Loads force `MacroExecMode::NEVER_EXECUTE`, global macro disable/security level 3, `UpdateDocMode::NO_UPDATE`, an impossible network-host allowlist with exemptions cleared, and read-only mode. The guarded iOS configuration also compiles scripting out. The adapter requires `documentLoadWithOptions` and never retries the less constrained load API. Batch/silent loading cancels unsupported dialogs instead of hanging on unavailable UI.

Build/assembly/native integration must compare the cumulative security, platform compatibility and packaging identities, loader hash and dependency metadata. The approved ordered patch tree must match, including intentional overlaps; additional source tampering fails. Android AFDKO/NDK compatibility and iOS no-TLS configuration are compatibility inputs, not extra vulnerability fixes. Keep them correctly attributed in source-link SBOMs and corresponding source.

Historical pre-refresh curl 8.14.1 inventories matched 33 vulnerability-table entries, including 16 NVD critical/high entries, and were held despite unreachable supported network paths. The recorded curl 8.21.0 refresh does not itself lift the hold: exact current Android/iOS inventories and vulnerability scans remain required. Retain false-positive dispositions and source/binary linkage; do not waive affected versions because viewing is offline.

Retained host filter testing also found a reproducible unsupported XML-encoding import abort. Production preflight rejects that input before engine initialization, with a permanent corpus regression; the corrected host campaign's zero findings do not prove mobile safety. [Fuzzing](FUZZING.md) explains scope and remaining PDF/filter work.

These controls are build policy, not hostile-fixture or network-capture proof. Macro-bearing files, external images/data/templates, hyperlinks and embedded programs must be verified inert on both exact platform artifacts. Device containment, source immutability, callback and lifecycle evidence remain required.

## Build workflow

These are source-maintainer/rebuilder instructions, not commands required for ordinary npm installation. Use the matching full source checkout/corresponding-source support packet and exact toolchain. Initial fetch/build acquisition can need network; an offline rebuild needs the complete verified source and external dependency/toolchain caches, not merely the npm tarball.

```sh
scripts/libreoffice/fetch-engine.sh /absolute/collabora-checkout
# Explicit official mirror selection, with the same full commit pin:
NFV_ENGINE_FETCH_SOURCE=mirror scripts/libreoffice/fetch-engine.sh /absolute/collabora-checkout
```

Fetch stages beside the destination and accepts only the pinned commit, headers and reviewed patches; interrupted or mismatched output is not a checkout. Build Android on Linux with exact NDK r27b `27.1.12297006`; API 24 is the supported install floor even where upstream compiles against native API 21.

```sh
ANDROID_SDK_ROOT=/absolute/android-sdk \
ANDROID_NDK_ROOT=/absolute/android-sdk/ndk/27.1.12297006 \
  scripts/libreoffice/build-android-engine.sh /absolute/clean-arm64-checkout arm64-v8a
scripts/libreoffice/assemble-android-runtime.sh \
  /absolute/clean-arm64-checkout arm64-v8a /absolute/partial-arm64-runtime
```

Keep clean, separate revision/patch/NDK/ABI work trees. On macOS use `build-android-engine-on-macos.sh` or the project-only `build-android-engine-with-colima-on-macos.sh`, not Linux NDK host binaries. Pin tools/downloads, accept the Android SDK licence yourself, use the external SSD guard, and preserve failed/reproducibility work volumes. The managed Colima profile uses a 220 GiB sparse container disk and 20 GiB external hard floor plus higher stopped-profile/internal start floors; the scripts enforce their exact limits. It never installs host tools, accepts terms, mounts the Docker socket or permits privileged builds. `NFV_BUILD_INSTANCE` selects an independent reproduction; `NFV_DISABLE_CCACHE=1` forces compiler work.

Merge only verified clean partials for all four release ABIs with `merge-android-runtimes.sh`; reject duplicate/mixed ABIs, headers/assets/notices, source/patch/NDK identities, links and special files. Package with `package-android-runtime-aar.sh`, then verify staged checksums, exact-file/source-link SBOMs, provenance, notices, Prefab/resources and reproducibility. The final native package must select exactly one app-owned `libc++_shared.so`, not collide transitive AAR copies.

Build/assemble iOS on macOS with `build-ios-engine.sh` and `assemble-ios-runtime.sh`; package verified device and any separately verified real arm64 Simulator inputs with `package-ios-runtime-xcframework.sh`. Its x86_64 unavailable stub is not an Office engine. Matching slices must share source/patch identities. Assembly retains the generated static registry and relocatable archive list, exact resources/headers/notices, and direct-static NSS/SEED linkage while excluding the incompatible dynamic `libfreebl` facade. Changed layout fails verification. Default DWARF stripping retains code/global symbols; `NITRO_FILE_VIEWER_KEEP_ENGINE_DEBUG_SYMBOLS=1` is the separate symbolication-build option.

### Verify the final application

Runtime validation is necessary but does not prove a final app's ABI/resource behavior. From the matching repository/support tools, verify iOS loaded slices, static COKit/bridge and system symbols, complete resource/notice bytes and absence of loose/dynamic engine inputs. Debug verification must inspect the actually referenced `<CFBundleExecutable>.debug.dylib` and reject unsafe or mismatched images.

```sh
scripts/libreoffice/verify-ios-release-app.sh \
  /absolute/verified-runtime-or-binary-pod /absolute/built.app device
```

Use the release's matching Simulator verifier expectation for a Simulator build; inspect whether the actual slice is real or an unavailable stub. Never turn a stub check into rendering evidence.

On Android, run `verify-android-runtime.sh` and `verify-assembled-android-runtime.sh` for the built/assembled runtime, then check every final shared library's alignment and the final APK/AAB's selected C++ runtime. The bridge inherits the consumer root `ndkVersion` (supported fallback `27.1.12297006`), avoiding ambient producer changes. One STL alone is not ABI compatibility. The final APK/AAB command below requires the matching **full source checkout**: `scripts/android/verify-final-cxx-runtime-compatibility.mjs` is excluded from npm and is not in the build-support ZIP. Archiving these complete guides does not deliver every QA tool.

```sh
node scripts/android/verify-final-cxx-runtime-compatibility.mjs \
  --artifact /absolute/app-release.aab --expected-sha256 <64-lowercase-hex> \
  --expected-stl-ndk r27-beta1 --expected-bridge-ndk r27b --expected-engine-ndk r27b \
  --output /absolute/evidence/final-aab-cxx-runtime.json
ANDROID_NDK_ROOT=/absolute/android-sdk/ndk/27.1.12297006 \
  scripts/libreoffice/verify-android-alignment.sh /absolute/runtime/arm64-v8a arm64-v8a
```

Repeat the strict C++ check on the APK produced from the AAB and retain each artifact digest. It checks safe archive/ELF layout, required libraries per ABI, SONAME/`DT_NEEDED`, versioned strong imports and NDK identities; there is no bypass. The only non-identical admitted profile is official r27b's exact role/build tuple: selected STL `r27-beta1`/11883388, bridge and engine `r27b`/12297006. Other mismatches fail. Require 16 KiB ELF LOAD alignment for arm64/x86_64, valid LOAD segments for 32-bit ABIs and final `zipalign -P 16` native-library checks. Run the supported RN endpoint/floor/latest device fixtures too.

### Troubleshooting without weakening the contract

- Missing default AAR/pod: check the exact pin and publication status; obtain the reviewed complete local runtime or choose explicit Lite mode. Do not relabel another artifact.
- Office unavailable: inspect capabilities, Lite setting, actual slice, registration and attested resources. A provider error is an error, not permission for cloud conversion or RTF fallback retry.
- Revision/header/patch/resource, JNI/bootstrap, static-link/NSS or STL/alignment failure: rebuild the matched input set and rerun verification; do not edit metadata or disable a guard.
- Changed fonts/filters or acceptable-looking first page: run the full fidelity/password matrix before pruning or claiming compatibility.
- Hangs, cancellation or memory growth: retain content-free exact-artifact diagnostics and apply the [performance/lifecycle budgets](PERFORMANCE.md); host/unit results do not waive physical profiling.

## Pinned host-runtime validation

The retained host build uses the same pinned revision/patch/header identities as its mobile inputs, a verified `cokit_hook_2` export and `filter-host-runtime.env`. Set `LIBREOFFICE_CONTENTS` to the app's `Contents` and `LIBREOFFICE_INCLUDE_ROOT` to matching COKit/LibreOfficeKit headers, then run `corepack yarn test:libreoffice-runtime` from the full repository. It uses a private profile and no-network sandbox.

The 2026-08-20 runtime at revision `4fc9205507bc015076ef729ea33bde5fefff8c22` completed the corrected 5,211-mutation/3,600.380-second filter campaign with zero findings and unchanged fixtures, then checked all 32 renderer-backed fixtures, simultaneous families and 50 open/render/close cycles per family. Exact library/header/log hashes and the earlier XML finding remain in the offline full text. UBSan covers the project bridge/worker, not an ordinary prebuilt engine. Host rendering/password/lifecycle evidence does not qualify a different mobile binary, physical-device behavior or current RC.

## Formats to prove

Cover `.doc`, `.docx`, `.rtf`, `.odt`, `.xls`, `.xlsx`, `.ods`, `.ppt`, `.pptx`, `.pps`, `.ppsx` and `.odp`: known-good, encrypted/Unicode-password/wrong-password, corrupt, truncated, oversized, embedded-object, external-relationship, cancellation, unchanged-source and airplane-mode cases. Verify real pages/sheets/slides and required interaction/fidelity, not a filename/open alone. Internal links, notes/accessibility, global iOS tile-cache bounds and exact-device lifecycle/security remain evidence limits where not proven.

## Offline full text and source delivery

The complete historical engine guide (`docs/LIBREOFFICE_ENGINE.md`, 52,281 bytes, SHA-256 `4d6856d875cbb3978c01b1658358dfacf20b6d29a275975a13adfe75f12201cd`) is a maintainer document in the repository. Earlier drafts of this guide said the corresponding-source set must contain it inside a build-support ZIP; the set prepared for 1.0.0 does not, and the licences do not require it. The build instructions that accompany the source are `BUILDING.md` and the scripts under `build/` in the corresponding-source set described under [Packaging boundary](#packaging-boundary). The same applies to the full `docs/FUZZING.md` and `docs/PERFORMANCE.md` mentioned in their guides: they are in the repository, not in the source set. Where the source set can be downloaded is stated in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). No qualified legal review of it was done.
