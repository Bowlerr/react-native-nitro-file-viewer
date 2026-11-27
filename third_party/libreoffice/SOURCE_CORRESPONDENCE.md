# Source that corresponds to the embedded engines

This file states, for each LibreOffice/Collabora engine binary embedded under
`native/`, the upstream revision it was built from and the project patches
applied to it, and where each of those patches is in this package. It is an
engineering record, not legal advice.

All three engines are built from Collabora Online commit
`4fc9205507bc015076ef729ea33bde5fefff8c22`
(`https://gerrit.collaboraoffice.com/online`, mirror
`https://github.com/CollaboraOnline/online.mirror.git`), LibreOffice core
version 26.4.4.0. The patches are this project's only changes to that source.
Each patch file names the upstream files it changes. Most change
LibreOffice/Collabora files. `0002`, `0003`, `0004`, `0005`, `0013` and `0017`
change how the bundled AFDKO, Boost, curl, ZXing and fontconfig sources are
fetched, patched or configured.

## Which patches each engine carries

| Engine binary | Patch sets, in the order applied |
| --- | --- |
| Android, four ABIs: `native/android/libreoffice/jniLibs/<abi>/liblo-native-code.so` and the NSS libraries beside it | security, Android compatibility, Android packaging, Android source projection |
| iOS device, arm64: `native/ios/libreoffice/NitroFileViewerLibreOfficeRuntime.xcframework/ios-arm64/libNitroFileViewerLibreOfficeRuntime.a` | security, iOS compatibility |
| iOS Simulator, arm64: `…/ios-arm64-simulator/libNitroFileViewerLibreOfficeRuntime.a` | security, iOS compatibility, Simulator path map, presentation queries, CJK font fallback |

The iOS device library was built in October 2026 and does not contain the
presentation-query or CJK font-fallback changes. The Simulator library and the
Android libraries do contain the presentation queries.

## The patch sets

Paths are relative to this directory. Each manifest is a `shasum -a 256` list;
its own SHA-256 is the identity recorded in the engine metadata.

| Patch set | Manifest (identity) | Patches, in manifest order |
| --- | --- | --- |
| Security | `security-patches.sha256` (`a2e99009bcde0c3c1ce403dbf571e2904104b49ebf75d9254012dc186fedaaa3`) | `patches/0001`, `0004`, `0016` |
| Android compatibility | `android-compatibility-patches.sha256` (`9e8954bf47987d2cd7dd821420dcb288d19debab98bd45574116e3195412aa6b`) | `patches/0017`, `0002`, `0003`, `0006` to `0013`, `0015` |
| Android packaging | `android-packaging-patches.sha256` (`5b7d223a6e7b66402c108d5780c52019a8fe03e28711d3e8698859f6724e6d68`) | `patches/0014` |
| Android source projection | `android-source-projection-patches.sha256` (`ba8888912afd4c75c2b7dede9b2adce18a958c810cf84b69c261f80e47cbc9dc`); resulting files in `android-source-projection-postimages.sha256` (`81da9f4ec48f86223d0f3afb9f4e52e647d5076fe59a14fec6ed63015886edc1`) | `patches/nfv-presentation-query-source-projection.patch` |
| iOS compatibility | `ios-compatibility-patches.sha256` (`325bf46c4f85b51c40133fa1811d266ab29868480d15edc9fc60a574767c50e1`) | `patches/0017`, `0005`, `0013` |
| Simulator path map | `ios-simulator-joined-source/ios-simulator-build-path-map.json` | `ios-simulator-joined-source/ios-simulator-build-path-map.patch` |
| Presentation queries and CJK font fallback (Simulator) | `ios-simulator-joined-source/approved-transforms.sha256` | `ios-simulator-joined-source/patches/04-corrected-sd-engine-root.patch`, `05-cjk-b-engine-root.patch` |

`04-corrected-sd-engine-root.patch` and
`patches/nfv-presentation-query-source-projection.patch` are two renderings of
the same change: both produce the three files whose hashes are the first
three lines of `android-source-projection-postimages.sha256`.

To check that every patch named by a manifest is present and unaltered:

```sh
cd third_party/libreoffice
shasum -a 256 -c security-patches.sha256 android-compatibility-patches.sha256 \
  android-packaging-patches.sha256 android-source-projection-patches.sha256 \
  ios-compatibility-patches.sha256
(cd ios-simulator-joined-source && shasum -a 256 -c approved-transforms.sha256)
```

## Where each binary records its patch sets

- Android: `native/android/libreoffice/engine-metadata.env` and
  `native/android/libreoffice/abis/<abi>.env`.
- iOS: `native/ios/libreoffice/engine-metadata.env` records the security and
  iOS compatibility identities for both slices. It has no field for the three
  Simulator-only patch sets; this file is their record.
- `revision.env` in this directory is the pin the package's build checks
  compare against.

## What is not in this package

The patches above, applied to the pinned upstream commit, give the engine
source. The complete corresponding-source set is separate and much larger: the
pristine upstream archive
(`CollaboraOnline-4fc9205507bc015076ef729ea33bde5fefff8c22.tar.gz`, 499,816,167
bytes, SHA-256
`08fb22a423c2293540e7c3a05a934ff3e150d1d9bb838522d40ac7d1f2347b84`), the source
archives of every linked dependency and packaged font, the PDFium source
archive, the editable Liberation Sans Narrow source, the two uncombined
`libcppunit.a` libraries with the CppUnit source, and the build-support
scripts. `native/manifest.json` → `sourceBindings` identifies that set by size
and hash (225 members, 672,170,017 bytes). It was sealed on 19 November 2026,
before the Android engine was rebuilt on 26 November. It contains the
presentation-query change as `04-corrected-sd-engine-root.patch` and as the
three resulting source files, not under the name
`nfv-presentation-query-source-projection.patch`; that file and its two
manifests are supplied here.

`sourceBindings.availability` records that this set exists locally only and
that no hosted or public location is asserted. Whoever distributes an
application built with this package must make that set obtainable and say
where; see `docs/THIRD_PARTY_NOTICES.md`.
