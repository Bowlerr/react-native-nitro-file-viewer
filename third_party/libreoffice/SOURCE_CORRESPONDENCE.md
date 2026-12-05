# Source that corresponds to the embedded engines

This file states, for each LibreOffice/Collabora engine binary embedded under
`native/`, the upstream revision it was built from and the project patches
applied to it, and where each of those patches is in this package. It is an
engineering record, not legal advice.

All three engines are built from Collabora Online commit
`4fc9205507bc015076ef729ea33bde5fefff8c22`
(`https://gerrit.collaboraoffice.com/online`, mirror
`https://github.com/CollaboraOnline/online.mirror.git`), LibreOffice core
version 26.4.4.0. The patches are this project's only changes to that source,
except in the iOS Simulator library: it was built from complete copies of 14
engine files whose changes go beyond the two Simulator patches in this
package (see "The iOS Simulator source" below).
Two of them, `0018` and `0019`, change configuration files in the iOS
resource bundle and in the Android runtime assets rather than an engine
binary; see "The font substitution table" below.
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
| Android runtime assets, all ABIs: `native/android/libreoffice/assets/share/registry/main.xcd` | Android resources |

The iOS device library was built in October 2026 and does not contain the
presentation-query or CJK font-fallback changes. The Simulator library and the
Android libraries do contain the presentation queries.

On 4 December 2026 the CppUnit 1.15.1 objects (the engine's unit-test
framework, GNU LGPL 2.1 or later) were removed from both iOS static libraries.
Each library was merged again from its original per-component libraries
without `libcppunit.a`; every other member is byte-identical and in the same
order, and no remaining member refers to a CppUnit symbol. This changes no
source file, so the patch sets above are unchanged. `native/manifest.json` →
`sourceBindings.iosRuntimeLibraryChanges20261204` records the old and new
library hashes.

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
| Android resources | `android-resource-patches.sha256` (`82d03ffccb763b2a4307dd2c8879777a5f722c3e157a64c117b9646cefa7c8ee`) | `patches/0019` |

`04-corrected-sd-engine-root.patch` and
`patches/nfv-presentation-query-source-projection.patch` are two renderings of
the same change: both produce the three files whose hashes are the first
three lines of `android-source-projection-postimages.sha256`.

To check that every patch named by a manifest is present and unaltered:

```sh
cd third_party/libreoffice
shasum -a 256 -c security-patches.sha256 android-compatibility-patches.sha256 \
  android-packaging-patches.sha256 android-source-projection-patches.sha256 \
  ios-compatibility-patches.sha256 ios-resource-patches.sha256 \
  android-resource-patches.sha256
(cd ios-simulator-joined-source && shasum -a 256 -c approved-transforms.sha256)
```

## Where each binary records its patch sets

- Android: `native/android/libreoffice/engine-metadata.env` and
  `native/android/libreoffice/abis/<abi>.env`.
- iOS: `native/ios/libreoffice/engine-metadata.env` records the security and
  iOS compatibility identities for both slices. It has no field for the three
  Simulator-only patch sets or for the iOS resources set; this file is their
  record.
- Neither `engine-metadata.env` records the Android resources set; this file
  is its record.
- `revision.env` in this directory is the pin the package's build checks
  compare against.

## The iOS Simulator source

`04-corrected-sd-engine-root.patch` and `05-cjk-b-engine-root.patch` record
the presentation-query and CJK font-fallback parts of the Simulator change.
The Simulator library was built from complete copies of 14 engine files (two
new files, `sd/source/ui/unoidl/nfvpresentationquery.hxx` and
`nfvquerypolicy.hxx`; eleven modified files under `sd/`, `vcl/` and
`sc/source/ui/view/viewfun2.cxx`; and `vcl/ios/iosinst.cxx`, unchanged). They
contain further changes to the same font files and a spreadsheet find-all
change in `viewfun2.cxx` that neither patch has. Those files, and one patch
(`ios-simulator-modified-files.patch`) that produces them after the security,
iOS compatibility and Simulator path-map sets, are not in this package. They
are in the corresponding-source publication copy described under "What is
not in this package", in
`build/third_party/libreoffice/ios-simulator-joined-source/`.

## The font substitution table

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
applied are identical, entry for entry. The shipped bundle was edited in
place; the repository's iOS build scripts apply `0018` through
`apply-ios-resource-patches.sh`, so a rebuilt bundle keeps the change.

On 4 December 2026 Liberation Sans Narrow was also removed from the Android
runtime and replaced by the same four Open Sans Condensed files, and the
Android `main.xcd` was given the same edit (SHA-256 `cf2d9949…d548` before,
`a814f617…6449` after). The Android `main.xcd` is now byte-identical to the
iOS one. `patches/0019-android-arial-narrow-open-sans-condensed-substitution.patch`
is that change: a short Android header, a diff identical to `0018`, and a
diff to `engine/android/source/fonts.conf`. On Android the engine asks
fontconfig before it consults the `VCL.xcu` table, so the table edit alone
had no effect there; the `fonts.conf` diff adds fontconfig aliases mapping
Arial Narrow, Helvetica Narrow, Swiss Narrow and Liberation Sans Narrow to
Open Sans Condensed. The shipped `assets/unpack/etc/fonts/fonts.conf`
(SHA-256 `003d0968…23ea` before, `473f3828…f5a9` after) is the patched file
with `@@APPLICATION_ID@@` replaced in the cache directory line, as before.
The Android build scripts do not apply `0019` yet either.

The French (`dict-fr`) and Brazilian Portuguese (`dict-pt-BR`) dictionary
extensions were removed from the Android runtime assets on the same day. No
registry file named them, so no source change was needed; the Spanish
dictionaries remain.

## What is not in this package

The patches above, applied to the pinned upstream commit, give the engine
source. The complete corresponding-source set is separate and much larger: the
pristine upstream archive
(`CollaboraOnline-4fc9205507bc015076ef729ea33bde5fefff8c22.tar.gz`, 499,816,167
bytes, SHA-256
`08fb22a423c2293540e7c3a05a934ff3e150d1d9bb838522d40ac7d1f2347b84`), the source
archives of every linked dependency and packaged font, the PDFium source
archive and the build-support scripts. Because it was sealed before
4 December 2026 it also holds sources for components that no longer ship
(Liberation Sans Narrow, and CppUnit with its two uncombined `libcppunit.a`
libraries). `native/manifest.json` → `sourceBindings` identifies that set by size
and hash (225 members, 672,170,017 bytes). It was sealed on 19 November 2026,
before the Android engine was rebuilt on 26 November. It contains the
presentation-query change as `04-corrected-sd-engine-root.patch` and as the
three resulting source files, not under the name
`nfv-presentation-query-source-projection.patch`; that file and its two
manifests are supplied here. The set also predates `0018`, `0019` and their
manifests, which are likewise supplied here.

A separate set for distribution was prepared on 4 December 2026 and revised
on 5 December 2026: `nitro-file-viewer-1.0.0-corresponding-source/`, supplied
as one archive, `nitro-file-viewer-1.0.0-corresponding-source.tar`. It holds
the same pristine engine archive and the dependency archives of the
components that ship, without Liberation Sans Narrow and CppUnit; every
patch and manifest in this directory, including `0018`, `0019` and
`nfv-presentation-query-source-projection.patch`; the 14 complete Simulator
files and `ios-simulator-modified-files.patch`; the build scripts; the
notices; and a `SHA256SUMS` file covering every other file. It does not hold
six build inputs that the engine build downloads itself, among them the
ANTLR 4 C++ runtime that is compiled into the engine; `BUILDING.md` in the
set lists them with their checksums. It is not recorded in
`native/manifest.json`.

`sourceBindings.availability` in `native/manifest.json` describes the older
sealed set and asserts no hosted or public location. The download location
of the set for distribution, and the contact for it, are stated in
`docs/THIRD_PARTY_NOTICES.md`; that file is the one place to look. Whoever
distributes an application built with this package must make the set
obtainable and say where.

## How the shipped libraries were produced

The libraries were not all produced by one clean build, and nothing in this
package claims they were.

- iOS device library: built in October 2026 from the pinned revision with
  the device patch series.
- iOS Simulator library: a later build with the Simulator series and the 14
  complete files described above.
- Both iOS libraries were merged again on 4 December 2026 without the
  CppUnit objects (`native/manifest.json` →
  `sourceBindings.iosRuntimeLibraryChanges20261204`).
- Android libraries: rebuilt on 26 November 2026 by patching two source
  files in the October build trees and relinking, not by a clean build
  (`sourceBindings.androidEngineRebuild`). No file-by-file comparison of
  those build trees against the pristine archive plus patches was recorded.
  The patch series applies cleanly to the pristine archive and reproduces
  the four recorded post-images.

The libjpeg-turbo objects report "libjpeg-turbo version 3.1.0 (build
20230315)": the engine's build files hard-code that banner. The source used
is libjpeg-turbo 3.1.3, as listed in `docs/THIRD_PARTY_NOTICES.md`.
