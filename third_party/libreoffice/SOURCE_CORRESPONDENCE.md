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
One of them, `0018`, changes a configuration file in the iOS resource bundle
rather than an engine binary; see "The iOS resource bundle" below.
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
| iOS resource bundle, both slices: `native/ios/libreoffice/NitroFileViewerLibreOfficeResources.bundle/share/registry/main.xcd` | iOS resources |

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
| iOS resources | `ios-resource-patches.sha256` (`1b5465ea0eaea3ff35df94025a52ac97f96ea275860fe8a62772abea061e272d`) | `patches/0018` |

`04-corrected-sd-engine-root.patch` and
`patches/nfv-presentation-query-source-projection.patch` are two renderings of
the same change: both produce the three files whose hashes are the first
three lines of `android-source-projection-postimages.sha256`.

To check that every patch named by a manifest is present and unaltered:

```sh
cd third_party/libreoffice
shasum -a 256 -c security-patches.sha256 android-compatibility-patches.sha256 \
  android-packaging-patches.sha256 android-source-projection-patches.sha256 \
  ios-compatibility-patches.sha256 ios-resource-patches.sha256
(cd ios-simulator-joined-source && shasum -a 256 -c approved-transforms.sha256)
```

## Where each binary records its patch sets

- Android: `native/android/libreoffice/engine-metadata.env` and
  `native/android/libreoffice/abis/<abi>.env`.
- iOS: `native/ios/libreoffice/engine-metadata.env` records the security and
  iOS compatibility identities for both slices. It has no field for the three
  Simulator-only patch sets or for the iOS resources set; this file is their
  record.
- `revision.env` in this directory is the pin the package's build checks
  compare against.

## The iOS resource bundle

`main.xcd` is LibreOffice's compiled configuration. Its font substitution
table comes from `engine/officecfg/registry/data/org/openoffice/VCL.xcu`.
On 4 December 2026 the iOS copy was changed so that Arial Narrow, Helvetica
Narrow, Swiss Narrow and Liberation Sans Narrow resolve to the bundled Open
Sans Condensed: Liberation Sans Narrow was removed from the iOS bundle on
27 November 2026, and without it Arial Narrow text fell back to a serif face.
`patches/0018-ios-arial-narrow-open-sans-condensed-substitution.patch` is that
change to `VCL.xcu`; the iOS `main.xcd` was edited to match it after the
runtime was assembled (SHA-256
`cf2d99493b57eeeb5b66b51336075ac37e3f8911d1444071356801995a00d548`
before, `a814f6174ed5502f6ade8f1dd374a3a916419958df5418e3a40f47a1dbc86449` after).
The substitution table of the shipped file and of `VCL.xcu` with `0018`
applied are identical, entry for entry. The Android `main.xcd` is unchanged,
so the two platforms' copies now differ on purpose. The iOS build scripts do
not apply `0018` yet: the next iOS runtime assembly must apply it, or the
regenerated `main.xcd` loses the change.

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
manifests are supplied here. The set also predates `0018` and its manifest,
which are likewise supplied here.

`sourceBindings.availability` records that this set exists locally only and
that no hosted or public location is asserted. Whoever distributes an
application built with this package must make that set obtainable and say
where; see `docs/THIRD_PARTY_NOTICES.md`.
