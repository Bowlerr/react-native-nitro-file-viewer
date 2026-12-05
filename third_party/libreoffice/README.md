# Optional LibreOffice/Collabora engine

This directory records the source pin and this project's patches for the free
Office/OpenDocument engine. It contains no engine source or binary artifacts.
In the private embedded archive the engine binaries are under `native/`.

The React Native package is MIT licensed. LibreOffice/Collabora engine source,
modified engine files, binary artifacts, fonts, dictionaries, and transitive
dependencies retain their own licences and notice/source-availability
obligations. Do not describe an application containing the engine as
"MIT-only". Produce an SBOM and a complete notice bundle for every release and
obtain legal review before public binary distribution.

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
introduces that linker propagation. Android binaries built under the prior
identity are historical evidence only; a clean current-identity build is
required before packaging or release evidence can be accepted. The iOS
compatibility identity is unchanged.

The Android libraries in the 1.0.0 private archive record compatibility
identity `9e8954bf47987d2cd7dd821420dcb288d19debab98bd45574116e3195412aa6b`
(`native/android/libreoffice/abis/*.env`), the manifest with patch `0017`
added. They come from the incremental rebuild of 26 November 2026 on the
October build trees, not from a clean build; see `SOURCE_CORRESPONDENCE.md`.
