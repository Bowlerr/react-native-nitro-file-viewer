# Optional LibreOffice/Collabora engine

This directory records the source pin for the Office/OpenDocument engine.
The repository includes the patches and their manifests. The core package
keeps the pins, notices and [source record](SOURCE_CORRESPONDENCE.md).
The 1.0.0 release archive includes the engine binaries under `native/`.

The React Native package core is MIT licensed. LibreOffice/Collabora engine source,
modified engine files, binary artifacts, fonts, dictionaries, and transitive
dependencies retain their own licences and notice/source-availability
obligations. Do not describe an application containing the engine as
"MIT-only". Produce an SBOM and a complete notice bundle for every release.
No qualified legal review of the 1.0.0 package was done; the owner decided
on 6 December 2026 to release it without one.

The patches in `patches/` are modifications of MPL-2.0 files and are licensed
under the Mozilla Public License 2.0. The components, their licences and what
an application must carry are listed in `docs/THIRD_PARTY_NOTICES.md`.

The commit in `revision.env` is an integration pin, not a claim of long-term
support. Upgrade it only through a reviewed pull request after rebuilding all
ABIs and rerunning the physical-device fixture matrix.

This revision exposes its mobile tiled API under `engine/include/COKit`.
“LibreOfficeKit” remains the package's conceptual provider name, but build and
runtime validation intentionally require the exact pinned `COKit` headers.

All checksum-manifested project patches in `patches/` are mandatory for the
platforms they target. `security-patches.sha256` binds the inert-loader hardening and the curl
8.21.0 refresh into the cumulative security identity recorded by
`revision.env`; `android-compatibility-patches.sha256` independently binds the
AFDKO and Boost fixes required by the pinned Android toolchain, the mobile source-path removal, and
the explicit removal of curl, its OAuth2 and signing-timestamp call sites,
CMIS, WebDAV, and Impress remote from Android builds. It also binds the
`SOURCE_DATE_EPOCH` controls that remove NSPR wall-clock build strings and
image-archive mtimes from Android artifacts. It also binds the Android 16 KiB
linker propagation for LibreOffice's final `liblo-native-code.so` link and
NSS's separate `DSO_LDOPTS` path, while
`ios-compatibility-patches.sha256` binds the explicit no-TLS configuration
required by curl 8.21.0 for the offline CPiOS build. Build and runtime assembly
fail if the source is unpatched or an attestation is stale. The curl refresh
follows LibreOffice's upstream 8.21.0 integration and removes obsolete 8.14.1
backports; the iOS-only patch disables both TLS and Apple SecTrust because the
guarded CPiOS configuration intentionally compiles without OpenSSL and the
viewer performs no network loads. Do not assemble or distribute an engine
built outside that guarded workflow.

Android compatibility identity
`2dfb255c110f2ed21b40e7c82750555752cc996f39d89154776f7bb700693da1`
introduced that linker propagation; the iOS compatibility identity was not
changed by it. Android binaries built under the identity before `2dfb255c…`
are historical evidence only. `2dfb255c…` has since been replaced by the
identity in the next paragraph, and the shipped libraries were not produced
by a clean build.

The Android libraries in the 1.0.0 archive record compatibility
identity `9e8954bf47987d2cd7dd821420dcb288d19debab98bd45574116e3195412aa6b`
(`native/android/libreoffice/abis/*.env`), the manifest with patch `0017`
added. They come from the incremental rebuild of 26 November 2026 on the
October build trees, not from a clean build; see `SOURCE_CORRESPONDENCE.md`.
