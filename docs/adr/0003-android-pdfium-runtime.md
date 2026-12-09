# ADR 0003: pinned Pdfium runtime for Android PDF viewing

- Status: Accepted
- Date: 2026-08-11

## Context

Android's platform `PdfRenderer` is incomplete for this package's Android 7+
contract. Passwords, text search, selection and links are API 35 additions, and
the API still does not expose document metadata, outlines or effective copy
permissions. A free package cannot depend on a commercial document SDK, and
maintaining a PDF parser or encryption implementation in this repository would
create an unacceptable security surface.

## Decision

Android uses the native `libpdfium.so` runtime from the exact
`io.github.bowlerr:nitro-file-viewer-pdfium-runtime:1.0.0-rc.1` AAR pinned
in `third_party/pdfium-android/revision.env`. The deterministic AAR is assembled
from the four attested, unmodified Android archives published by
`bblanchon/pdfium-binaries` for PDFium 154.0.8021.0 (`chromium/8021`). It
contains no Java/Kotlin wrapper or transitive dependency, so it cannot constrain
the consuming application's Kotlin toolchain.

The originally selected `io.legere:pdfiumandroid-core:2.0.3` runtime is
rejected. Static ELF inspection found `strtof_l@LIBC_O` and
`strtod_l@LIBC_O`; Android introduced those versioned symbols in API 26, so the
library fails to load on the package's API 24 floor. The latest upstream alpha
available during the review, 3.0.4-alpha01, has the same imports. The replacement
declares `default_min_sdk_version = 23`, disables V8 and XFA, and has no
`LIBC_O`-or-newer imports on any supported ABI.

A small project-owned C++ adapter resolves only the required stable PDFium C
symbols and exposes bounded JNI operations. It opens seekable read-only file
descriptors, renders directly into Android bitmaps, and returns bounded
metadata, outline, link, text, search and selection values. Passwords cross the
Android boundary as mutable UTF-8 byte arrays and are wiped after use. Copying
requires both the PDF extraction permission bit and the host's `allowCopy`
policy.

All Pdfium calls execute in the existing non-exported
`android:isolatedProcess="true"` PDF service. The service has no host
permissions, all work is serialized off the UI thread, pixel/string/collection
sizes are capped, and the configured deadlines recover by disconnecting the
isolated process. No source bytes or native handles cross into JavaScript.

Every Android build resolves the single non-transitive AAR in a dedicated
Gradle build-input configuration and verifies its complete SHA-256, API 24
permissionless manifest, all four ABI entries, pinned PDFium/source/build
revisions, API/build flags, absence of API 26+ libc symbol versions, and the
complete notice set. It stages only the requested native binaries plus
provenance and notices into generated Android sources. The AAR has no classes
or upstream JNI wrapper. The independent maintainer verifier additionally
checks exact machines, adapter symbol coverage, dynamic dependencies, RELRO,
immediate binding, non-executable stacks, 16 KiB 64-bit LOAD alignment, and
private-path/credential absence.

The AAR embeds the upstream MIT, BSD-3-Clause, Apache-2.0, and other permissive
third-party notices. Its CycloneDX SBOM, immutable archive hashes, GitHub build
attestation, exact PDFium source revision, build-script revision, and
corresponding-source location are staged beside the artifact. When this
record was written, final redistribution was held for a legal review. That
review was not done: the owner decided on 6 December 2026 to release
without one.

## Consequences

- Password-protected PDF, metadata, outlines, internal/external links, search,
  selection and permission-aware copy are available from Android API 24.
- The deterministic four-ABI AAR is 12,448,019 bytes. Its uncompressed native
  libraries range from 4,215,260 to 6,566,776 bytes per ABI before APK/AAB
  compression and splitting.
- Upgrading Pdfium is a security-sensitive change requiring checksum, licence,
  attestation, API-symbol, ABI, 16 KiB alignment, malformed/encrypted fixture,
  Release build and SBOM review.
- The exact non-diagnostic arm64 Release APK at SHA-256
  `9dbcf4a3267dbd6ee8ff6e330b7db69c989f734b3d47ede8ad7f098ba57f4a5e`
  passes ordinary PDF, DOC, and DOCX rendering on a dedicated API 24 arm64
  emulator, including installed/local APK equality, source integrity, keyboard
  dismissal, screenshots and package-fatal scanning. The complete encrypted,
  hostile-corpus, physical-device and long-running leak matrices remain
  separate release gates.
