# 1.0 native runtime legal-review packet

Status: **release hold — legal sign-off has not been obtained**

This is the engineering evidence packet for review of the free
LibreOffice/Collabora and Pdfium runtimes distributed with Nitro File Viewer
1.0. It is not legal advice and it does not authorize publication. The release
remains held until a qualified reviewer signs off the actual Android and iOS
candidate artifacts and the maintainer records that decision here.

## Current candidate held for qualified legal review

| Item                          | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Upstream source               | Collabora Online commit `4fc9205507bc015076ef729ea33bde5fefff8c22`; canonical origin `https://gerrit.collaboraoffice.com/online`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Current project modifications | Cumulative security identity `4f9b066a1ade9adb48a63b8685255f7dcd7e9e6cb0bf47746362ebc97a3d0387` binds inert-loader hardening and curl 8.21.0. Android compatibility identity `2dfb255c110f2ed21b40e7c82750555752cc996f39d89154776f7bb700693da1` binds the AFDKO/Boost, mobile source-path, offline network/curl, LanguageTool, reproducible-build, bundled-ZXing, and 16 KiB page-size linker-flag changes; Android packaging identity `5b7d223a6e7b66402c108d5780c52019a8fe03e28711d3e8698859f6724e6d68` binds Collabora Android packaging to NDK r27b (`27.1.12297006`). iOS compatibility identity remains `2b4b1633271f5a1063a222b17f6f03402484d1d5f2636112dbffbf864afd6a8d`.                                                                       |
| Corresponding-source archive  | `.artifacts/corresponding-source-current-identity-20260901-b/CollaboraOnline-4fc9205507bc015076ef729ea33bde5fefff8c22.tar.gz`; 499,816,167 bytes; SHA-256 `08fb22a423c2293540e7c3a05a934ff3e150d1d9bb838522d40ac7d1f2347b84`; byte-identical to the `-a` packet archive, with 88,700 safe entries and the embedded Git identity resolving to the pinned commit.                                                                                                                                                                                                                                                                                                                                                                                         |
| Superseded source packet      | `.artifacts/corresponding-source-rc1-20260817-final4/checksums.sha256`; 757 bytes; SHA-256 `833e35d838057ae24ac0d2a29ed1f38ab641e4ad7619791208e3cf87d97b5f92`; internally valid for the old curl 8.14.1 build, but its support ZIP predates the curl 8.21.0 patch                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Previous source packet        | `.artifacts/corresponding-source-zxing-current-20260826-b/checksums.sha256`; 2,020 bytes; SHA-256 `f3396546d3193c246a47be51b1a3cb431a41029239665419d1e16360348bdbdb`; byte-identical to the independently regenerated `-a` packet and binds all thirteen project patches, all three patch manifests, the revision pin, the 161,842-byte deterministic build-support ZIP (SHA-256 `987a695679369935ade676a390bf3bbceb5bd47f9ffcb46b841ab72c918876a9`), and the pristine archive above                                                                                                                                                                                                                                                                    |
| Current source packet         | `.artifacts/corresponding-source-current-identity-20260901-b/checksums.sha256`; 2,338 bytes; SHA-256 `488b2fff784a2278810dc49488fa3d163577218a9653fcb168b56a64b9818722`; byte-identical to the regenerated `-a` packet and valid across all 22 entries. It binds all 15 project patches, all four patch manifests, revision and NDK r27b pins, the 178,589-byte deterministic build-support ZIP (81 safe entries; SHA-256 `a4f74d532756af857d3119f2f11500141df93c3b0b71ef613fe27ae84cf47df2`), current Maven-attestation tooling, and the pristine archive above.                                                                                                                                                                                       |
| Historical iOS binary         | `NitroFileViewerLibreOfficeRuntime-1.0.0-rc.1.zip`; 244,262,321 bytes; SHA-256 `dd31039e4a34084355b83c95b9c6354edc863bcca43ab03e04ada50bf023013a`; reproducible but held because it contains curl 8.14.1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Current iOS binary            | `.artifacts/ios-runtime-zxing-current-1.0.0-rc.1-20260825-a/NitroFileViewerLibreOfficeRuntime-1.0.0-rc.1.zip`; 244,179,247 bytes; SHA-256 `7315a74dd013ae417ef050494944a5afbb45d37f3365253036d3a4a5d37bb7c3`; curl 8.21.0, byte-reproducible, unsigned, unpublished, and still legally held                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| iOS binary inventory          | Exact-file SBOM SHA-256 `3f8db37ad2b2bad8b7ef5b192814b90667d15404bee0e74ee605658750c0a84a`; 2,593 files; runtime-tree SHA-256 `d3f95d2465f61e751849b183964796100560cff34adc26af87943ccd8129208e`; 355 native archives, 185 fonts, two dictionary-data files, 22 filter/service registries, one source-link SBOM, and four notice files                                                                                                                                                                                                                                                                                                                                                                                                                  |
| iOS linkage                   | Source-link SBOM SHA-256 `2486701d65988a562bb3963024d52062aad8ec464fb1e3bd29a92e27df1efa6b` reconciles all 355 final archive inputs to 94 observed source archives and 58 linked sources with zero unattributed inputs. Device arm64 contains the engine; package-owned arm64/x86_64 Simulator slices are explicit unavailable stubs. Fresh candidate-K RN 0.82 npm and RN 0.87 Yarn generic iOS SDK build/packaging gates passed against this exact archive; this does not establish Simulator Office rendering.                                                                                                                                                                                                                                       |
| Previous Android binary       | `.artifacts/maven-native-runtime-api24-pdfium-current-20260826/io/github/chrisbowler/nitro-file-viewer-libreoffice-runtime/1.0.0-rc.1/nitro-file-viewer-libreoffice-runtime-1.0.0-rc.1.aar`; 432,777,845 bytes; SHA-256 `4b2109b43510ac53bf6e642029589b8f668afc1b5b8c435e93da62820d02f2fd`; exact-file SBOM SHA-256 `86f1b9b87278fee7a7209493c6ab7db8f5f52407075ed02a121a37544b6868bd`; curl 8.21.0, byte-reproducible, exact-file/source-link reconciled, unsigned, unpublished, and still legally held                                                                                                                                                                                                                                                |
| Current Android binary        | `.artifacts/libreoffice-android-maven-current-identity-b-20260901/io/github/chrisbowler/nitro-file-viewer-libreoffice-runtime/1.0.0-rc.1/nitro-file-viewer-libreoffice-runtime-1.0.0-rc.1.aar`; 444,325,056 bytes; SHA-256 `5f1b5e4c23473ec691b25475e772f70bb3b18f10d0fad63cefaefa76d5c68694`; exact-file SBOM `9d3f779ffc161056e8d0e8f73fff7956616da7c8fdaaefa287e6d98824f9137c`; provenance `97f7961f9719646210addc8b551b03aaf16e19abfd64cb054f6f85716a78ff0f`; four ABIs, API 24, runtime tree `954128e6c1d8c381a334285ddeeeed8697f9079085c282209a1876d3098e6c57`. Local Maven A/B staging is byte-identical from the same merged inputs. The AAR is unsigned, unpublished, and still legally held; this is not an independent native rebuild claim. |
| Current Pdfium Android binary | `.artifacts/maven-current-identity-combined-a-20260901/io/github/chrisbowler/nitro-file-viewer-pdfium-runtime/1.0.0-rc.1/nitro-file-viewer-pdfium-runtime-1.0.0-rc.1.aar`; 12,448,019 bytes; SHA-256 `24539184a898162e50f0f2b5f433b1a5ba43ad4f2a0c76924d01a0571356f625`; CycloneDX SBOM SHA-256 `a65ef79607d0994f3ddfe212899f76823ec4690d2f645e72a9883bd4f1099f63`; provenance SHA-256 `470af3a9d8639f60c2844567fa0326e75e7fecf160cafc896efb111d398f120c`; Pdfium `154.0.8021.0`, source revision `784a524ddaa26d86c0f499625b97902095c26dfe`, four ABI archive and native-library hashes, and bundled third-party notices. The AAR is unsigned, unpublished, separately distributed, and still legally held.                                            |
| Previous Android NDK          | `.artifacts/android-ndk-provenance-r29-20260821/run-attested-a.json`; 1,264 bytes; SHA-256 `07360e4812087129f44a37ad0a3b95a9c95bc51a226281516cf328ad21b27e12`; binds NDK `29.0.14206865`, the 783,549,481-byte official archive, SHA-1 `87e2bb7e9be5d6a1c6cdf5ec40dd4e0c6d07c30b`, and observed SHA-256 `4abbbcdc842f3d4879206e9695d52709603e52dd68d3c1fff04b3b5e7a308ecf`. Its two `unresolved` entries record propagation/rebuild work outstanding when it was captured; the exact AAR provenance and all four then-current 2026-08-26 source-link SBOMs carried that identity. The attestation deliberately remains `releaseReady: false` and provides no legal approval.                                                                            |
| Current Android NDK           | The 1,278-byte Maven provenance at `.artifacts/libreoffice-android-maven-current-identity-b-20260901/io/github/chrisbowler/nitro-file-viewer-libreoffice-runtime/1.0.0-rc.1/nitro-file-viewer-libreoffice-runtime-1.0.0-rc.1-provenance.json`, SHA-256 `97f7961f9719646210addc8b551b03aaf16e19abfd64cb054f6f85716a78ff0f`, binds NDK r27b revision `27.1.12297006`, official 663,976,775-byte archive `android-ndk-r27b-linux.zip`, SHA-1 `6fc476b2e57d7c01ac0c95817746b927035b9749`, SHA-256 `33e16af1a6bbabe12cad54b2117085c07eab7e4fa67cdd831805f0e94fd826c1`, API 24, four ABIs, current patch identities, AAR, and runtime SBOM. This engineering provenance provides neither independent native reproducibility nor legal/publication approval.   |

The core npm package is MIT licensed. That does not make an application which
contains the native engine “MIT-only”; each engine component and data asset
retains its own terms.

## Material requiring review

The packaged upstream licence inventory contains MPL-2.0 plus third-party
terms including LGPL variants, Apache-2.0, BSD-style licences, SIL Open Font
License, Creative Commons terms, LPPL, and component-specific notices. The
reviewer must reconcile the inventory to files actually present in each final
binary package rather than assuming every entry is included or absent.

The following questions require an explicit recorded answer:

- Does publication of the modified source files with the exact patch set and
  complete corresponding-source archive satisfy the applicable MPL-2.0
  obligations?
- Which linked objects are offered only under LGPL terms, if any, and what
  relinking mechanism, object-file delivery, or alternative licence path is
  required for the statically linked iOS application?
- Do the Android shared-library arrangement and its Prefab headers create any
  additional source, relinking, reverse-engineering-notice, or installation
  obligations?
- Are all 185 packaged fonts, the dictionary data, hyphenation data, artwork,
  registries, and other resources redistributable in the exact mobile package,
  with required attribution and licence text?
- Does the notice bundle satisfy component-specific statements, including the
  Independent JPEG Group attribution noted by the upstream inventory?
- Do the separately distributed Pdfium AAR, its binary-source provenance,
  bundled third-party notices, declared aggregate licence expression, and
  source links satisfy all redistribution and attribution obligations?
- Are the GitHub Release, CocoaPods, and Maven Central distribution locations
  acceptable ways to provide durable corresponding source and notices for the
  required period?
- Are trademark references and Collabora/LibreOffice names used only in a
  factual, non-endorsing manner?

## Engineering checks before sign-off

- [x] Exact upstream commit is pinned and recoverable without credentials.
- [x] Every project source modification is represented by the checksum-pinned
      security, Android compatibility, Android packaging, and iOS compatibility
      manifests; the current packet contains all 15 project patch files.
- [x] A complete pristine Git archive is staged and its embedded commit ID,
      byte size, and SHA-256 are verified.
- [x] iOS binary archive, provenance, exact-file SBOM, notices, slices, and
      resource bundle are staged and checksum-bound.
- [x] The iOS package is identified as static linkage rather than described as
      a dynamic framework.
- [x] Current four-ABI Android AAR, POM/module metadata, provenance, notices,
      and exact-file SBOM are staged locally in byte-identical A/B Maven
      directories and checksum-verified; they remain unsigned, unpublished,
      and legally held.
- [x] Current four-ABI Pdfium Android AAR, CycloneDX SBOM, immutable source and
      binary revisions, per-ABI upstream archive and native-library hashes, and
      third-party notices are checksum-bound; the separately distributed AAR
      remains unsigned, unpublished, and legally held.
- [x] Corresponding-source A/B packets are byte-identical and checksum-valid;
      each binds the current 15-patch set, four patch manifests, revision/NDK
      pins, pristine archive, and 178,589-byte build-support ZIP.
- [x] Android source-level inventories reconcile 258 final linker inputs per
      ABI and all 14 native runtime files per ABI to 99 exact observed source
      archives, 101 source components, and 64 linked sources, including nested
      NSS/NSPR/SQLite identities, NDK r27b, and 34 source-linked font
      identities; every ABI reports zero unattributed inputs. The exact-file
      runtime SBOM separately inventories 2,008 files, including 56 native
      binaries and 35 font files.
- [x] Fresh iOS source-level reconciliation maps every one of the 355 final
      static archive inputs to 94 observed source archives and 58 linked sources,
      with zero unattributed inputs; the exact source-link SBOM is hash-bound above.
- [ ] Android's 35 exact packaged font files (34 source-linked font identities)
      are reconciled to licence terms, and remaining iOS fonts, dictionaries,
      artwork, and data files are mapped to exact paths.
- [ ] The final notice and corresponding-source URLs are immutable and tested
      without authentication.
- [ ] A qualified reviewer signs the exact hashes below.

## Required sign-off record

Do not fill this section speculatively.

| Field                                     | Required value   |
| ----------------------------------------- | ---------------- |
| Reviewer and qualification                | Pending          |
| Review date                               | Pending          |
| Approved iOS archive SHA-256              | Pending          |
| Approved Android AAR SHA-256              | Pending          |
| Approved Pdfium Android AAR SHA-256       | Pending          |
| Approved corresponding-source SHA-256     | Pending          |
| Approved source-ledger SHA-256            | Pending          |
| Approved build-support ZIP SHA-256        | Pending          |
| Required notice/source wording            | Pending          |
| Required relinking mechanism or rationale | Pending          |
| Exceptions or conditions                  | Pending          |
| Decision                                  | **Not approved** |

No npm, Maven, CocoaPods, GitHub Release, or application binary containing
either native runtime may be published while the decision remains **Not
approved**.

Regenerate the source packet from a verified patched checkout with:

```sh
corepack yarn package:libreoffice-source \
  /absolute/path/to/pinned-collabora-checkout \
  /absolute/path/to/corresponding-source-rc1 \
  1.0.0-rc.1
```

The output is created atomically and the command refuses a wrong commit,
unexpected source modification, non-reversible project patch, existing output,
or mismatched patch checksum.
