# ADR 0004: default LibreOffice runtime distribution

- Status: Superseded for the 1.0.0 release (see publication status); accepted for the `1.0.0-rc.1` implementation
- Date: 2026-08-14
- Publication status: the separate runtime artifacts this record describes
  were not published. The owner decided on 6 December 2026 to distribute
  1.0.0 with embedded engines. Use the [archive installation instructions](../../README.md#installation).

## 1.0.1 candidate

The candidate reuses the split distribution described below. Android
resolves the Office and Pdfium AARs through Maven Central. Since
[CocoaPods Trunk became read-only](https://blog.cocoapods.org/Future-of-Xcodeproj/),
the npm package carries the runtime podspec. The [Podfile declaration](../../README.md#installation)
selects that local spec. CocoaPods checks the pinned archive digest.
The ZIP contains arm64 device and Simulator libraries based on 1.0.0.
Each includes two rebuilt Calc objects for explicit navigation to hidden
worksheets. The [source record](../../third_party/libreoffice/SOURCE_CORRESPONDENCE.md)
identifies the additional iOS patch. There is no Intel Simulator slice.
The inventory and provenance for this ZIP are separate files. The older
integration details below describe the original release candidate.

## Context

The package promises offline, in-app rendering for Office and
OpenDocument formats. The native providers and pinned Collabora/LibreOffice
runtime have passed arm64 Android and iOS device matrices, but the package
currently enables them only when a developer supplies a locally assembled
runtime directory. That is a development hook, not a production installation
contract.

The original proposal called for automatic engine installation through the
npm registry and the host application's native dependency managers.

The npm tarball must remain at most 576 KiB packed (raised from 512 KiB by
owner decision on 2026-11-12 after native product growth). The runtime is hundreds of
megabytes before application-store thinning, so it cannot live in the npm
package. Runtime downloads must use standard authenticated and integrity-aware
native dependency resolution rather than an npm lifecycle script. The engine
must remain free for downstream developers and must carry complete licence,
source, SBOM, and provenance material.

## Options considered

| Option | Advantages | Rejected costs or risks |
|---|---|---|
| Embed engines in npm | One registry and one version | Violates the package-size ceiling; makes every JavaScript install download every platform and ABI; npm does not perform native slice selection |
| npm `postinstall` downloader | Small npm tarball | Adds executable installation-time network code, proxy/cache complexity, weak offline ergonomics, and another supply-chain boundary |
| Commit or generate binaries in the core repository | Simple local paths | Bloats source checkouts, obscures provenance, and mixes MIT package review with large copyleft binary updates |
| Immutable GitHub Release archives consumed directly by both build systems | Authentication-free and checksumable | Gradle consumers need custom repository/artifact wiring and metadata; this is not the normal Android dependency path |
| Public Maven AAR plus CocoaPods binary pod | Standard consumer resolution, version locks, caches, checksums, ABI/slice metadata, and established publication controls | Requires separately built native artifacts and public publication before the default dependency can resolve |
| Source build during consumer installation | Maximum transparency | Requires a very large toolchain, many hours, substantial disk, accepted SDK licences, and upstream-host-specific build machinery |

## Decision

Use separately versioned native runtime packages, pinned exactly by the core
package:

- Android runtime coordinate:
  `io.github.bowlerr:nitro-file-viewer-libreoffice-runtime:<version>` from
  Maven Central.
- iOS runtime pod: `NitroFileViewerLibreOfficeRuntime`, whose immutable podspec
  source archive contains `NitroFileViewerLibreOfficeRuntime.xcframework`, the
  engine resource bundle, notices, metadata, checksum manifest, SBOM, and
  provenance.
- The runtime version initially matches the core package version. A runtime
  update is a reviewed release even if the TypeScript API is unchanged.
- The core npm package contains only integration sources, public declarations,
  pinned coordinates and digests, build-time validation, documentation, and
  licences. It contains no `.aar`, `.a`, `.so`, `.xcframework`, or engine
  resource payload.
- Maven Central and CocoaPods are the production resolution paths. Immutable
  GitHub Release archives may host the CocoaPods payload and corresponding
  source, but consumers do not run a project-owned downloader.
- Reproducible source builds remain a maintainer and disaster-recovery path,
  not a consumer installation step.

The exact runtime coordinate, engine revision, hardening-patch digest, artifact
digest, source archive digest, SBOM digest, toolchain identity, ABI/slice list,
and minimum OS/API are recorded together in a checked-in release pin. The core
build fails before compilation when resolved metadata contradicts that pin.

### Android artifact contract

The AAR contains:

- `jni/<abi>/*.so` for `arm64-v8a`, `armeabi-v7a`, `x86_64`, and `x86`;
- the complete, deduplicated engine assets under `assets/`;
- package metadata under `assets/nitro-file-viewer/`;
- all redistribution notices;
- a header-only Prefab module containing the exact pinned `COKit` headers.

The core library depends on the AAR normally, consumes the Prefab headers for
its narrow JNI bridge, and verifies the resolved AAR SHA-256 before `preBuild`.
The verifier rejects missing or extra ABIs, stale engine or patch metadata,
unsafe ZIP paths, symlinks, test fixtures, source trees, credentials, build
machine paths, an Internet permission, missing resources, missing notices,
and non-16-KiB-compatible native libraries.

The AAR does not contain React Native, Nitro, application classes, an Activity,
a document picker, a WebView, or networking code. The existing package-owned
minimal `COKit` bootstrap and bounded worker protocol remain the only mobile
entry points.

### iOS artifact contract

The XCFramework presents one narrow package-owned runtime framework interface.
The device implementation statically incorporates the pinned engine while the
core pod continues to own the React Native view, policy, and lifecycle code.
Engine resources live in a separately copied resource bundle so they are not
duplicated by CocoaPods.

The successor production artifact targets three explicit identities:

- iOS device arm64: genuine in-process engine;
- iOS Simulator arm64: genuine in-process engine;
- iOS Simulator x86_64: explicit unavailable-engine stub.

The frozen 1.0.0 candidate still has arm64/x86_64 Simulator stubs. The
27 August 2026 isolated Apple Silicon spike proves the real arm64 Simulator
route, but its experimental package has no device slice and predates later
native import-budget changes. It is a verified reference, not a replacement
for the device runtime or release evidence. A combined successor must pass
exhaustive member-platform checks, clean consumers, the full Simulator
matrix, and a renewed device matrix before the arm64 Simulator identity can
be promoted. The x86_64 stub must never be counted as Office-format support.

The binary pod source uses CocoaPods' archive SHA-256 support. Verification
also checks Mach-O platforms/architectures, relocatability, exported package
symbols, duplicate symbols, engine resources, privacy manifests, notices, and
the absence of loose static archives or absolute build paths.

### Default and lite modes

The `1.0.0` default is engine-enabled. A consumer does not set an environment
variable, Gradle property, or custom repository to receive Office support.

An advanced engine-free mode may be exposed explicitly for applications that
only need PDF/text/delimited formats. It must have a distinct, documented
dependency choice and must fail Office capability checks deterministically.
Internal absolute-runtime-directory hooks may remain for maintainers, but they
are not documented as the stable consumer installation.

### Integrity, provenance, and legal payload

Every native release publishes and retains:

- SHA-256 checksums for the distributable and every sidecar;
- a complete exact-file CycloneDX binary SBOM;
- a reconciled source-level component/version SBOM;
- the exact Collabora/LibreOffice revision and package hardening patch;
- the build scripts, container/toolchain digests, NDK/Xcode/SDK versions, and
  `SOURCE_DATE_EPOCH`;
- all MPL/LGPL and transitive notices, font/dictionary licences, and relinking
  or corresponding-source instructions;
- the exact corresponding source and applied patches;
- vulnerability and security-patch attestations;
- signatures or verifiable publication provenance.

Publishing is prohibited until the actual binary linkage and contents receive
documented licence review. Maven, CocoaPods, GitHub, npm, and Git tag commands
must be prepared and tested in staging, then held for explicit approval.

### Offline behavior

Native registries may be contacted only while resolving build dependencies.
After dependencies are cached, normal Gradle and CocoaPods offline builds must
succeed. At application runtime the package performs no network operation and
the final Android manifest requests no Internet or network-state permission.

## Consequences

- A normal production install can provide every promised renderer without a
  custom engine build once the approved native packages are public.
- The core npm package remains small and platform-neutral.
- Native releases become security- and licence-sensitive artifacts with a
  longer review cycle than ordinary JavaScript changes.
- Application download size remains large. Store ABI/slice thinning and
  measured resource pruning are required, but speculative removal of filters,
  registries, fonts, or dictionaries is forbidden.
- The project must operate and fund public Maven/CocoaPods/GitHub publication.
  If a free sustainable public path cannot be established, release stops for a
  maintainer decision rather than falling back to a private registry or paid
  SDK.
- Until the exact native packages are built, legally approved, staged, and
  resolved by clean consumers, the package remains pre-1.0 and the current
  local-runtime hooks remain development-only.

## Release validation

The decision is implemented only when all of the following pass against exact
`1.0.0-rc.1` hashes:

1. Four-ABI AAR assembly, verification, SBOM, notices, and staged Maven
   resolution.
2. XCFramework/resource archive assembly, slice verification, SBOM, notices,
   and staged CocoaPods resolution.
3. Fresh npm and Yarn React Native consumers with no runtime-directory
   override.
4. Android Debug/Release/R8 and iOS Debug/Release device and supported
   simulator builds.
5. Real DOCX, XLSX, PPTX, ODT, ODS, and ODP opens from the default install.
6. All release security, accessibility, performance, lifecycle, compatibility,
   and legal gates in `docs/RELEASE_READINESS.md`.
