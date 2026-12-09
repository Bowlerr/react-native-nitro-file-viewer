# PDFium Android runtime pin

Android PDF rendering uses the version-locked
`io.github.bowlerr:nitro-file-viewer-pdfium-runtime:1.0.0-rc.1` AAR. It is
assembled without modification from the four attested Android archives in
[`bblanchon/pdfium-binaries`](https://github.com/bblanchon/pdfium-binaries),
release `chromium/8021`, whose PDFium source is revision
`784a524ddaa26d86c0f499625b97902095c26dfe`.

The AAR contains only the four `libpdfium.so` binaries and their immutable
build arguments, provenance, attestation, and complete upstream notice set. It
has no Java/Kotlin API and requests no Android permissions. A package-owned JNI
adapter calls the stable PDFium C API inside Nitro File Viewer's non-exported
isolated PDF process.

The runtime intentionally replaces `io.legere:pdfiumandroid-core:2.0.3`. That
artifact advertises Android 24 compatibility but imports `strtof_l@LIBC_O` and
`strtod_l@LIBC_O`, which are unavailable before Android 26. The replacement is
built with PDFium's `default_min_sdk_version = 23`, imports no `LIBC_O`-or-newer
symbols, disables V8 and XFA, and is integrated at Nitro File Viewer's Android
24 minimum.

## Maintainer workflow

1. Download the four immutable upstream archives and the GitHub attestation
   listed in `revision.env` to one directory.
2. Verify the upstream attestations against the pinned repository, workflow,
   release tag, and build revision.
3. Stage the deterministic local Maven artifact:

   ```sh
   scripts/android/package-pdfium-runtime-aar.sh \
     /absolute/pdfium-upstream-inputs \
     /absolute/local-maven-repository \
     1.0.0-rc.1
   ```

4. Re-verify the staged AAR independently:

   ```sh
   scripts/android/verify-pdfium-runtime-aar.sh \
     /absolute/local-maven-repository/io/github/bowlerr/\
   ```

nitro-file-viewer-pdfium-runtime/1.0.0-rc.1/\
nitro-file-viewer-pdfium-runtime-1.0.0-rc.1.aar \
1.0.0-rc.1

```

The verifier enforces the exact AAR digest, exactly four ABIs, Android 24
manifest contract, PDFium build flags, adapter symbol coverage, dynamic
dependencies, API-level symbol versions, ELF hardening and 16 KiB alignment,
notice completeness, and private-path/credential absence. Gradle repeats the
portable build-time subset before staging the requested ABI libraries and
runtime metadata into generated Android sources.

Dependency updates must refresh every immutable digest in `revision.env`,
review upstream security and licence changes, stage corresponding source,
regenerate the SBOM, and rerun the encrypted, malformed, API 24, Release/R8,
and full fixture matrices. No qualified legal review was done; the owner
decided on 6 December 2026 to release without one.
```
