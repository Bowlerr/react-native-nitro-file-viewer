# react-native-nitro-file-viewer 1.0.0-rc.1

> **Draft — do not publish while this notice remains.** The Android LibreOffice
> and API-24-compatible PDFium runtimes are staged locally, but exact-RC clean
> consumers and device matrices, signed/public native distribution,
> accessibility/performance gates, and legal approval are not complete.

`1.0.0-rc.1` is the first release candidate for Nitro File Viewer: a native,
read-only, offline document viewer for React Native's New Architecture.

## Included formats

- PDF: `.pdf`
- Documents: `.doc`, `.docx`, `.rtf`, `.odt`
- Text: `.txt`, `.md`, `.markdown`
- Spreadsheets: `.xls`, `.xlsx`, `.ods`, `.csv`, `.tsv`
- Presentations: `.ppt`, `.pptx`, `.pps`, `.ppsx`, `.odp`

Supported password-encrypted PDF, Office, and OpenDocument files can be
unlocked through the native password flow. The package never acquires,
uploads, converts, edits, or saves documents.

## Highlights

- Local in-app rendering with no cloud service, WebView, or external-app
  hand-off.
- Native Swift/Kotlin rendering surfaces behind a typed Nitro Modules API.
- Android PDF rendering uses a four-ABI, attested PDFium runtime whose package
  verifier rejects incompatible API-symbol floors, missing notices, incorrect
  ABI inventory, and weakened binary hardening before the app build proceeds.
- PDF search, navigation, zoom, thumbnails, outlines, safe links, selection,
  copy policy, and password handling.
- Paginated text, native Markdown, and virtualized CSV/TSV cells.
- LibreOffice-backed Writer, Calc, and Impress rendering with search,
  page/worksheet/slide navigation, hidden-part handling, speaker notes,
  presentation mode, selection, and host-controlled links.
- Generation-bound cancellation and source replacement, bounded parser/tile
  work, worker recovery, private temporary stores, and source immutability
  checks.
- Light, dark, and system appearance without inverting document pixels.

## Installation

```sh
npm install react-native-nitro-file-viewer react-native-nitro-modules
cd ios && pod install
```

The stable 1.x contract resolves the matching free LibreOffice runtime through
Maven Central on Android and CocoaPods on iOS. Consumers do not build or
manually copy an engine. An explicit engine-free install remains available:

```properties
# android/gradle.properties
nitroFileViewerLite=true
```

```sh
# iOS
NITRO_FILE_VIEWER_LITE=1 pod install
```

## Security and privacy

- Rendering is local and read-only.
- The library declares no Android Internet permission.
- Macros, scripts, ActiveX, OLE activation, external updates, and arbitrary
  remote resources remain inert.
- Passwords and decrypted content are not logged, persisted, analyzed, or
  transmitted.
- Android PDF parsing runs in a permissionless isolated process. Android
  Office parsing runs in a non-exported, killable same-UID worker for
  crash/hang containment.
- iOS renderer calls remain in process; documented watchdog limitations apply.

See `docs/SECURITY.md`, `docs/ANDROID_ISOLATION.md`, and
`docs/IOS_WATCHDOG.md` for the exact boundaries.

## Candidate limitations

- Historical Package F has a real arm64 iOS device engine and arm64/x86_64
  Simulator-unavailable stubs. The successor targets real arm64 device and
  Simulator engines plus an x86_64 stub; combined acceptance is pending.
- Android Office containment is not a permission sandbox because the worker
  shares the host UID.
- Forms are view-only. Editing, saving, tracked-change review, animation,
  interactive controls, and active content are not supported.
- Encrypted legacy PPT and its byte-identical PPS show-extension path are
  host-proven but remain unclaimed until exact Android and iOS Release matrices
  pass. Independent encrypted-PPS producer samples, enterprise DRM, and
  server-authorized documents are not claimed.
- Font substitution can change pagination or visual fidelity.

The complete list is in `docs/KNOWN_LIMITATIONS.md`.

## Public API

The 1.0 candidate freezes the component props, normalized option defaults,
capability and metadata shapes, imperative controls, index bases, password
ownership, and typed error union documented in `docs/API.md`. Breaking
pre-1.0 changes and migration examples are in `docs/MIGRATION.md`.

## Candidate validation

The recorded repository verification, two byte-identical Node 24 package/SBOM
generations, and ordinary PDF/DOC/DOCX API 24 arm64 smoke results belong to
historical candidates. Frozen Package F has one recorded pack; independent
F pack reproducibility is not claimed. The successor RC and its exact-current
consumer/device matrices remain pending. Historical arm64 candidates have passed
55/55 Android Release flows on a dedicated API 35 emulator and a physical Pixel 7a,
plus all 40 fixtures in 11 iOS Release groups on an iPhone 12.
Those results include ordinary and Unicode passwords, search/navigation,
hidden sheets/slides, speaker notes, presentation mode, keyboard dismissal,
and unchanged source hashes.

They are not the final RC proof. Publication requires the complete matrix to
pass again against the exact npm tarball, signed four-ABI AAR/Maven bundle, and
iOS binary pod hashes listed in the repository-only `docs/RELEASE_REPORT.md`.

## Free runtime and source

The native Office runtime is built from the pinned Collabora/LibreOffice source
and remains free for downstream developers. Runtime packages carry notices,
SBOMs, provenance, patch identity, and corresponding-source instructions.
Binary publication remains prohibited until the exact artifacts receive the
documented redistribution/legal approval in `docs/LEGAL_REVIEW.md`.
