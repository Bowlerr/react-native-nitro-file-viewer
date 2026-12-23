# Third-party notices and what an app must carry

The MIT licence covers the project's own code. The document engines,
fonts, data and dependencies keep their own terms. This engineering
inventory describes the embedded 1.0.0 archive and the split 1.0.1 packages.
No qualified legal review was done. The owner's decision on 6 December
2026 to distribute 1.0.0 without one applied to that release alone.

## Where to find the 1.0.1 notices

The npm package includes `LICENSE`,
`third_party/notices/Nitro-0.37.1-LICENSE.txt`, the
[source statement](../third_party/notices/SOURCE-AVAILABILITY.txt) and the
[source correspondence record](../third_party/libreoffice/SOURCE_CORRESPONDENCE.md).
Both versions use Nitro Modules 0.37.1. Add both MIT notices to the app's
licences screen. The build does not copy them automatically.

| Distribution | Paths inside the app |
| --- | --- |
| Android Office AAR | `assets/nitro-file-viewer/notices/` contains the four engine notices and `SOURCE-AVAILABILITY.txt`. Its `supplemental/` directory contains the seven engine supplements and the Android NDK licence. |
| Android wrapper | `assets/nitro-file-viewer/licenses/` contains the source statement, supplements, NDK, CommonMark notice and PDFium summary. |
| Android PDFium AAR | `assets/nitro-file-viewer/pdfium/notices/` contains 18 notices. |
| iOS runtime | `NitroFileViewerLibreOfficeResources.bundle/notices/` contains the four engine notices, source statement and `ios-explicit-hidden-worksheet.patch`. Six supplements are in `supplemental/`. |

Use `assets/nitro-file-viewer/notices/LibreOffice-LICENSE.html` and
`assets/nitro-file-viewer/notices/LibreOffice-NOTICE.txt` on Android
1.0.1. The generic names `assets/license.html` and `assets/notice.txt`
can be replaced by other app assets. Keep the namespaced copies.

## Source checkout and embedded 1.0.0 archive

The paths in the historical table below refer to the 1.0.0 archive.
The Git checkout omits `native/`. The tables describe the licence options
used for the identified components. A generated licence file may include
additional terms for software omitted from a given build.

Repository-only tooling has separate terms. The checkout includes the
pinned Yarn CLI in `.yarn/releases/`, the Gradle wrapper JAR with its
`META-INF/LICENSE` in `example/android/gradle/wrapper/`, and
[scanner patches](https://github.com/Bowlerr/react-native-nitro-file-viewer/blob/main/scripts/libreoffice/cve-bin-tool/LICENSE-NOTICE.md)
under GPL-3.0-or-later. These tools are outside the mobile package.

## Where the licence texts are

| Scope | Location in this package | Reaches the built app as |
| --- | --- | --- |
| Package core (MIT) | `LICENSE` | not copied automatically |
| Nitro 0.37.1 (MIT): generated bindings in `nitrogen/generated`, runtime peer dependency | `third_party/notices/Nitro-0.37.1-LICENSE.txt` | not copied automatically |
| LibreOffice/Collabora engine and everything linked into it, Android | `native/android/libreoffice/notices/` (four files); `native/android/libreoffice/assets/license.html`, `notice.txt`; since 6 December 2026 the same two files also as `android/src/main/assets/nitro-file-viewer/licenses/LibreOffice-LICENSE.html` and `LibreOffice-NOTICE.txt` | `assets/nitro-file-viewer/licenses/LibreOffice-LICENSE.html`, `LibreOffice-NOTICE.txt`; also `assets/license.html`, `assets/notice.txt` |
| Supplements for the Android engine (CoinMP with its EPL solver parts, ICU, libpng, libtiff, libexttextcat, the components bundled with PDFium, the additional bundled components listed below, NDK C++ runtime) | `third_party/libreoffice/notices/`, `third_party/notices/Android-NDK-r27b-libcxx-LICENSE.txt`; copies in `android/src/main/assets/nitro-file-viewer/licenses/` | `assets/nitro-file-viewer/licenses/` |
| LibreOffice/Collabora engine and everything linked into it, iOS | `native/ios/libreoffice/NitroFileViewerLibreOfficeResources.bundle/notices/` (four files) | `NitroFileViewerLibreOfficeResources.bundle/notices/` |
| Supplements for the iOS engine (ICU, libpng, libtiff, libexttextcat, the components bundled with PDFium, the additional bundled components listed below) | `third_party/libreoffice/notices/`; copies in the bundle's `notices/supplemental/` as `Supplement-<component>-LICENSE.txt` | `NitroFileViewerLibreOfficeResources.bundle/notices/supplemental/` |
| 1.0.0 source availability statement (retained in that release) | `third_party/notices/SOURCE-AVAILABILITY.txt`; copies in `android/src/main/assets/nitro-file-viewer/licenses/` and in the iOS bundle's `notices/` | `assets/nitro-file-viewer/licenses/SOURCE-AVAILABILITY.txt`; `NitroFileViewerLibreOfficeResources.bundle/notices/SOURCE-AVAILABILITY.txt` |
| PDFium Android runtime | 18 files inside `native/android/pdfium-runtime.aar` under `assets/nitro-file-viewer/pdfium/notices/`: PDFium, the `bblanchon/pdfium-binaries` MIT notice, and the parts built into the runtime (Abseil, Anti-Grain Geometry, Catapult, cpu_features, fast_float, FreeType, ICU, Little CMS, libjpeg-turbo (two files), OpenJPEG, libpng, libunwind, llvm-libc, simdutf, zlib); summary in `android/src/main/assets/nitro-file-viewer/licenses/`; `third_party/pdfium-android/LICENSE` | `assets/nitro-file-viewer/pdfium/notices/`, `assets/nitro-file-viewer/licenses/` |
| commonmark-java 0.29.0 and its GFM tables extension (BSD-2-Clause; resolved by Gradle, not in this package) | `android/src/main/assets/nitro-file-viewer/licenses/commonmark-0.29.0-BSD-2-Clause.txt` | `assets/nitro-file-viewer/licenses/` |

Of the four engine notice files on each platform, `LibreOffice-LICENSE.txt`
and `.html` are the licence file the LibreOffice build generated for that
platform (the Android and iOS versions differ because different components
are linked), `LibreOffice-NOTICE.txt` holds the Apache-2.0 attributions, and
`LibreOffice-COPYING.txt` is the GNU GPL version 3 text that LibreOffice ships
as its engine-level `COPYING` file. The component table records the
licence choices for the identified code.

The generated licence file lists more than ships. It also holds the texts
for spelling dictionaries, for items under the LaTeX Project Public License
and for items under Creative Commons BY-SA licences that are not in this
package, and its "Jump to GPL" and "Jump to LGPL" links have no targets in
the file. The tables in this document say what ships.

The supplement files are byte-for-byte the same in each of their locations. The
iOS copies are named `Supplement-…` because the release-app verifier counts
exactly four `LibreOffice-*` notices in the resource bundle.

`LibreOffice-additional-bundled-components-LICENSE.txt` (iOS:
`Supplement-additional-bundled-components-LICENSE.txt`) was added on
5 December 2026. It carries the notices of code that is compiled into the
engine through another component and that the generated LibreOffice licence
file does not mention; see "Code bundled inside other components" below.
Since 6 December 2026 it also carries the notice paragraphs that belong to
the DejaVu Math TeX Gyre font (TeX Gyre and American Mathematical Society)
and the Unicode notice for the CLDR data files that ship with liblangtag;
see the supplement itself for everything it covers.
`LibreOffice-Spanish-dictionaries-LICENSE.txt` (Android only), added on
5 December 2026, was removed on 6 December 2026 together with the Spanish
dictionaries.

For the embedded 1.0.0 archive only, the namespaced Android copies are
under `assets/nitro-file-viewer/licenses/`. For 1.0.1 follow the table
at the top of this document.

The embedded 1.0.0 bills of materials predate the changes below and
describe more than ships. `native/manifest.json` is the inventory of what
ships.

- Both platforms: "linked" in a source-link bill of materials records that a
  library was built and offered to the final link, not that its code is in
  the shipped library; the component table below gives what was found in the
  binaries. None of the bills of materials lists the ANTLR 4 C++ runtime or
  the code bundled inside POCO, NSS, NSPR and zxing-cpp.
- iOS, `native/ios/libreoffice/sbom/` (19 November 2026): they do not list the
  supplement files or `notices/SOURCE-AVAILABILITY.txt`, and they list the
  `PrivacyInfo.xcprivacy` from before 5 December 2026. They still list the four Liberation Sans Narrow font
  files removed from the bundle on 27 November 2026, the `main.xcd` from before
  its font substitution change of 4 December 2026, and the CppUnit library and
  source archive, whose objects were removed from both static libraries on
  4 December 2026. The runtime bills of materials also still list
  `welcome.odt`, the ten Linux Libertine G and Linux Biolinum G font files
  and `share/palette/freecolour-hlc.soc`, all removed on 6 December 2026, and
  the `main.xcd`, `bootstraprc`, `widgettestdialog.ui` and
  `images_colibre.zip` from before their changes of that day.
- Android, `native/android/libreoffice.cdx.json` and
  `native/android/libreoffice/source-link/<abi>.cdx.json` (26 November 2026):
  they still list the four Liberation Sans Narrow font files, the French and
  Brazilian Portuguese dictionaries and the earlier `main.xcd`, all removed or
  replaced on 4 December 2026, and they do not list the four Open Sans
  Condensed files added then. `native/android/libreoffice.cdx.json` also
  still lists the Spanish dictionary extension (`dict-es`) and
  `share/palette/freecolour-hlc.soc`, both removed on 6 December 2026, and
  the `main.xcd`, `bootstraprc`, `widgettestdialog.ui` and
  `images_colibre.zip` from before their changes of that day.
  `native/android/runtime-binding.json` records the digest of the runtime
  tree as it now ships.

## What an application that embeds this package must do

1. **Keep the notices in the app and show them.** The Android assets and
   the iOS resource bundle listed above are packaged by the normal build. Do
   not strip them. Give users a way to read them, for example an "Open-source
   licences" screen that shows or links these files. Several licences ask for
   the notice in the documentation or other materials provided with the
   distribution (BSD-3-Clause clause 2, FreeType Project Licence section 2,
   libpng, IJG). The package's own MIT notice (`LICENSE`) and the Nitro MIT
   notice (`third_party/notices/Nitro-0.37.1-LICENSE.txt`) are not packaged
   by the build: add both to that screen yourself.
2. **Tell users where the source is.** Recipients of the executable must be
   told how to obtain the source of the components under the Mozilla Public
   License 2.0 (section 3.2(a)), including this project's modified
   LibreOffice files, and under the Mozilla Public License 1.1 (sections 3.2
   and 3.6: hunspell and hyphen on both platforms, cairo on Android). The
   statement also names the Common Public License 1.0 and
   the Eclipse Public License 1.0 as a precaution, for CoinMP (see note 1
   under the component table). Use the base archive and, on iOS 1.0.1,
   the additional Calc patch. Display the source statement below in the app
   and keep the links accessible to recipients.
3. **If the app is distributed under its own licence agreement** (for
   example an end-user licence or app store terms), that agreement must
   leave the open-source terms intact, on both platforms:
   - Mozilla Public License 2.0, section 3.2(b) (the engine and most of its
     libraries): the app may be under different terms, provided they do not
     attempt to limit or alter the recipients' rights in the source code
     form under that licence.
   - Mozilla Public License 1.1, section 3.6 (hunspell and hyphen on both
     platforms; cairo on Android): the
     agreement must not attempt to limit or alter the recipient's rights in
     the source code, must make clear that any terms that differ from the
     licence are offered by the app's distributor alone and not by the
     components' developers or contributors, and the distributor takes on
     any liability those differing terms create for them.
   - Common Public License 1.0 and Eclipse Public License 1.0, section 3(b)
     (CoinMP, Android, as a precaution; see note 1): the agreement disclaims
     all warranties and excludes all liability on behalf of the
     contributors, states that any differing terms are offered by the
     distributor alone, and states that the source code is available and
     how to obtain it.

   A starting point to give to whoever writes the agreement (not legal
   advice):

   > This app contains open-source components. Nothing in this agreement
   > limits or alters your rights under the licences of those components.
   > Terms in this agreement that differ from those licences are offered by
   > [app publisher] alone, not by the components' developers or
   > contributors, who provide the components without warranties and
   > without liability. The source code of the components under the Mozilla
   > Public License, the Common Public License and the Eclipse Public
   > License is available as described on the open-source licences screen.
4. **Do not describe the app as MIT-only**, and use the LibreOffice and
   Collabora names only to state what the app contains, for example "based
   on LibreOffice" or "contains a modified build of the Collabora Online /
   LibreOffice core". Do not use those names or their logos as the name or
   branding of the app. The engine is a
   modified build. LibreOffice, The Document Foundation, Collabora and
   Collabora Office are names and marks of their respective owners; this
   package is not affiliated with, endorsed by or supported by them. See
   "Names, logos and sample content" below.
5. **If you modify a font**, follow its licence's reserved-name rules (for
   example SIL OFL 1.1 condition 3). **Do not sell the fonts on their own.**
   SIL OFL 1.1 condition 1 and the Bitstream Vera terms (the DejaVu fonts)
   allow the fonts to be bundled and sold with software, but say a font may
   not be sold by itself.
6. **Answer the store questions yourself.** The engine contains
   cryptography and uses three "required reason" API categories on iOS; see
   "Cryptography, export questions and the iOS privacy manifest" in
   `docs/SECURITY.md` (in the release archive, the same section is in
   `docs/CONSUMER_GUIDE.md`).
7. **Read the patent clauses if they matter to you.** Several of the
   licences, among them Apache-2.0, MPL-2.0 and MPL-1.1, contain patent
   grants and conditions under which those grants end. This file does not
   summarise them.

## Source code availability

For 1.0.1, show the following text on the app's open-source licences
screen. Render the links as selectable or clickable text. The iOS bundle
also includes the patch next to the statement.

> Source code availability for react-native-nitro-file-viewer 1.0.1
>
> This software includes the document engines of the
> react-native-nitro-file-viewer package, which contain open-source software.
> The source code of the components that are licensed under the Mozilla Public
> License 2.0, the Mozilla Public License 1.1, the Common Public License 1.0 or
> the Eclipse Public License 1.0, including the modifications made to
> LibreOffice/Collabora Online for this package, is available under the terms
> of those licences for at least three years after version 1.0.1 of
> react-native-nitro-file-viewer was last distributed by its publisher, at no
> charge beyond the cost of supplying it.
>
> Offeror: Chris Bowler
>
> Both platforms use the 1.0.0 base source and its platform-specific patches.
> Start with BUILDING.md in this archive.
> https://github.com/Bowlerr/react-native-nitro-file-viewer/releases/download/v1.0.0/nitro-file-viewer-1.0.0-corresponding-source.tar
> SHA-256 76027a104879901fa26d82b4db12057783ba3c07c3a540f5797193722bcd7a48
>
> iOS 1.0.1 also requires this MPL-2.0 patch after the base patches.
> https://github.com/Bowlerr/react-native-nitro-file-viewer/blob/f784d8e3cac51921732bf726a152e88901180820/third_party/libreoffice/patches/ios-explicit-hidden-worksheet.patch
> SHA-256 84a2ed80b98272a35231d86ce84bb9362c253e2d592b4c68e5826d714c1e429e
>
> The source record lists the patch order. The iOS rebuild script uses the
> configured base build trees and original libraries and applies the patch itself.
> https://github.com/Bowlerr/react-native-nitro-file-viewer/blob/f784d8e3cac51921732bf726a152e88901180820/third_party/libreoffice/SOURCE_CORRESPONDENCE.md
> https://github.com/Bowlerr/react-native-nitro-file-viewer/blob/f784d8e3cac51921732bf726a152e88901180820/scripts/rebuild-ios-worksheet-runtime.py
>
> Contact: https://github.com/Bowlerr/react-native-nitro-file-viewer/issues
>
> See the accompanying third-party notices for the licence texts.

The [base release](https://github.com/Bowlerr/react-native-nitro-file-viewer/releases/tag/v1.0.0)
supplies the 1,193,619,456-byte archive. Before distributing an app, verify
the download and the applicable patch without signing in. Check both hashes.
Retain the matching source and preserve users' rights if you redistribute or
modify covered files. The three-year period above is the publisher's offer.

[MPL 2.0 section 3.2](https://www.mozilla.org/en-US/MPL/2.0/) addresses access
to covered source. [MPL 1.1 sections 3.2 and 3.6](https://www.mozilla.org/en-US/MPL/1.1/)
address notices and delivery of modifications, including same-media and
electronic distribution options. A contact address by itself does not
supply those modifications. If distributing the original 1.0.0 package,
retain the statement from that archive.

## Acknowledgements that specific licences ask for

Repeat these wherever the app lists its open-source licences.

- This software is based in part on the work of the Independent JPEG Group.
  (libjpeg-turbo, in the LibreOffice engine on both platforms and in PDFium on
  Android.)
- Portions of this software are copyright © The FreeType Project
  (www.freetype.org). All rights reserved. (FreeType 2.14.2 in the Android
  LibreOffice engine; the FreeType bundled with PDFium in the iOS engine and
  in the Android PDF runtime.)
- The Apache-2.0 attribution notices that travel with the engine are in
  `LibreOffice-NOTICE.txt` (in an Android app:
  `assets/nitro-file-viewer/notices/LibreOffice-NOTICE.txt` for 1.0.1 or
  `assets/nitro-file-viewer/licenses/LibreOffice-NOTICE.txt` for 1.0.0).

## Engine components

"Licence relied on" is the option this distribution uses where the upstream
project offers a choice. Where a weak-copyleft and an LGPL or GPL option are
both offered, the MPL, Apache or BSD option is the one relied on. Versions and
build inputs come from the source-link bills of materials in `native/`. The
Android and iOS columns were corrected on 5 December 2026 from checks of the
shipped binaries (see the notes under the table).

| Component | Version | Android | iOS | Licence offered | Licence relied on |
| --- | --- | --- | --- | --- | --- |
| afdko | 5.0.1 | yes | yes | Apache-2.0 | Apache-2.0 |
| android-ndk | 27.1.12297006 | yes | – | Apache-2.0 WITH LLVM-exception (libc++, libc++abi, libunwind in libc++_shared.so) | Apache-2.0 WITH LLVM-exception |
| argon2 | 20190702 | yes | yes | CC0-1.0 OR Apache-2.0 | Apache-2.0 (the option the carried LibreOffice licence file points to) |
| boost | 1.91.0 | yes | yes | BSL-1.0 | BSL-1.0 |
| cairo | 1.18.4 | yes | – | LGPL-2.1-only OR MPL-1.1 | MPL-1.1 |
| coinmp | 1.8.4 | not found¹ | – | CPL-1.0 (CoinMP) AND EPL-1.0 (CoinUtils, Clp, Osi, Cgl, Cbc) | CPL-1.0 AND EPL-1.0 |
| collabora-online | 26.4.4.0 | yes | yes | MPL-2.0 (LibreOffice core; portions Apache-2.0 and others listed in the bundled licence file) | MPL-2.0 |
| curl | 8.21.0 | – | yes | curl | curl |
| dragonbox | 1.1.3 | yes | yes | Apache-2.0 WITH LLVM-exception OR BSL-1.0 | BSL-1.0 |
| expat | 2.8.2 | yes | yes | MIT | MIT |
| fast_float | 8.2.2 | yes | yes | Apache-2.0 OR MIT OR BSL-1.0 | MIT |
| fontconfig | 2.17.1 | yes | – | MIT-style (fontconfig licence) | MIT-style |
| freetype | 2.14.2 | yes | – | FTL OR GPL-2.0-or-later | FTL |
| frozen | 1.2.0 | yes | yes | Apache-2.0 | Apache-2.0 |
| graphite | 1.3.15 | yes | yes | LGPL-2.1-or-later OR MPL OR GPL-2.0-or-later | MPL |
| harfbuzz | 13.1.1 | yes | yes | MIT (Old MIT) | MIT |
| hunspell | 1.7.3 | yes | yes | MPL-1.1 OR GPL-2.0-or-later OR LGPL-2.1-or-later | MPL-1.1 |
| hyphen | 2.8.9 | yes | yes | MPL-1.1 OR GPL-2.0-or-later OR LGPL-2.1-or-later | MPL-1.1 |
| icu | 78.2 | yes | yes | Unicode-3.0 and the other terms in the ICU LICENSE file | Unicode-3.0 |
| lcms2 | 2.19 | yes | yes | MIT | MIT |
| libabw | 0.1.4 | not found¹ | yes | MPL-2.0 | MPL-2.0 |
| libcdr | 0.1.9 | not found¹ | yes | MPL-2.0 | MPL-2.0 |
| libebook | 0.1.4 | not found¹ | not linked² | MPL-2.0 | MPL-2.0 |
| libepubgen | 0.1.1 | yes | yes | MPL-2.0 | MPL-2.0 |
| libetonyek | 0.1.13 | not found¹ | not linked² | MPL-2.0 | MPL-2.0 |
| libexttextcat | 3.4.8 | yes | yes | BSD-3-Clause | BSD-3-Clause |
| libfreehand | 0.1.3 | not found¹ | not linked² | MPL-2.0 | MPL-2.0 |
| libjpeg-turbo | 3.1.3 | yes | yes | IJG AND BSD-3-Clause AND Zlib | IJG AND BSD-3-Clause AND Zlib |
| liblangtag | 0.6.8 | yes | yes | LGPL-3.0-or-later OR MPL-2.0 | MPL-2.0 |
| libmspub | 0.1.5 | not found¹ | yes | MPL-2.0 | MPL-2.0 |
| libmwaw | 0.3.23 | not found¹ | yes | LGPL-2.1-or-later OR MPL-2.0 | MPL-2.0 |
| libnumbertext | 1.0.11 | yes | yes | LGPL-3.0-or-later OR BSD-3-Clause | BSD-3-Clause |
| libodfgen | 0.1.8 | yes | yes | LGPL-2.1-or-later OR MPL-2.0 | MPL-2.0 |
| liborcus | 0.21.0 | yes | yes | MPL-2.0 | MPL-2.0 |
| libpagemaker | 0.0.4 | not found¹ | not linked² | MPL-2.0 | MPL-2.0 |
| libpng | 1.6.58 | yes | yes | libpng-2.0 | libpng-2.0 |
| libqxp | 0.0.3 | not found¹ | not linked² | MPL-2.0 | MPL-2.0 |
| librevenge | 0.0.6 | yes | yes | LGPL-2.1-or-later OR MPL-2.0 | MPL-2.0 |
| libstaroffice | 0.0.8 | not found¹ | not linked² | LGPL-2.1-or-later OR MPL-2.0 | MPL-2.0 |
| libtiff | 4.7.2 | yes | yes | libtiff | libtiff |
| libvisio | 0.1.11 | yes | yes | MPL-2.0 | MPL-2.0 |
| libwebp | 1.6.0 | yes | yes | BSD-3-Clause | BSD-3-Clause |
| libwpd | 0.10.3 | not found¹ | yes | LGPL-2.1-or-later OR MPL-2.0 | MPL-2.0 |
| libwpg | 0.3.4 | not found¹ | yes | LGPL-2.1-or-later OR MPL-2.0 | MPL-2.0 |
| libwps | 0.4.14 | not found¹ | yes | LGPL-2.1-or-later OR MPL-2.0 | MPL-2.0 |
| libxml2 | 2.15.3 | yes | yes | MIT | MIT |
| libxslt | 1.1.45 | yes | yes | MIT | MIT |
| libzmf | 0.0.2 | not found¹ | not linked² | MPL-2.0 | MPL-2.0 |
| md4c | 0.5.3 | yes | yes | MIT | MIT |
| mdds | 3.1.0 | yes | yes | MIT | MIT |
| mythes | 1.2.6 | yes | yes | BSD-style (MyThes licence) | BSD-style |
| nspr | 4.39 | yes | yes | MPL-2.0; bundles other code, see below | MPL-2.0 |
| nss | 3.126 | yes | yes | MPL-2.0; bundles other code, see below | MPL-2.0 |
| openssl | 3.5.7 | not found¹ | – | Apache-2.0 | Apache-2.0 |
| pdfium | 7988 | yes | yes | BSD-3-Clause AND Apache-2.0 | BSD-3-Clause AND Apache-2.0 |
| pixman | 0.46.4 | yes | – | MIT | MIT |
| poco | 1.15.3 | not found¹ | yes | BSL-1.0 | BSL-1.0 |
| raptor | 2.0.16 | yes | yes | LGPL-2.1-or-later OR GPL-2.0-or-later OR Apache-2.0 | Apache-2.0 |
| rasqal | 0.9.33 | yes | yes | LGPL-2.1-or-later OR GPL-2.0-or-later OR Apache-2.0 | Apache-2.0 |
| redland | 1.0.17 | yes | yes | LGPL-2.1-or-later OR GPL-2.0-or-later OR Apache-2.0 | Apache-2.0 |
| sqlite | 3.53.0 | yes | – | Public domain (SQLite blessing) | Public domain |
| xmlsec | 1.3.12 | yes | yes | MIT | MIT |
| zstd | 1.5.7 | not found¹ | yes | BSD-3-Clause OR GPL-2.0-only | BSD-3-Clause |
| zxcvbn-c | 2.6 | yes | yes | MIT | MIT |
| zxing | 2.3.0 | yes | yes | Apache-2.0 | Apache-2.0 |

¹ Android, "not found": the library is built and offered to the final link
of `liblo-native-code.so`, but no code from it was found in that library on
any of the four ABIs. The check looked for the library's type names, strings
and UNO constructor names in the stripped binaries; there is no linker map,
so it is strong but indirect evidence. The licence texts and the source
archives are kept regardless. CoinMP's solver service is still registered in
`services.rdb` although its code is absent. For the import filters, only
Visio import and EPUB export (libvisio, libepubgen, librevenge, libodfgen)
are in the Android library.

² iOS, "not linked": no object from the library is in either static
library. The writerperfect filter objects that refer to it are present with
unresolved references, so an app must not force those objects into its link.

### Code bundled inside other components

These are compiled in through the component named in the second column.
The generated LibreOffice licence file does not mention them, so their
notices are in the additional-bundled-components supplement.

| Code | Compiled in through | Android | iOS | Licence |
| --- | --- | --- | --- | --- |
| ANTLR 4 C++ runtime 4.13.2 | afdko | yes | yes | BSD-3-Clause |
| PCRE2 10.47 | POCO | – | yes | BSD-3-Clause (PCRE2 licence) |
| utf8proc 2.11.3 | POCO | – | yes | MIT; contains data derived from the Unicode data files |
| Tessil ordered-map 1.2.0 | POCO | – | yes | MIT |
| double-conversion 3.4.0 | POCO | – | yes | BSD-3-Clause |
| MD4 and MD5 message-digest code | POCO | – | yes | RSA Data Security notice (RSA-MD) |
| pdjson | POCO | – | yes | Public domain (as stated by POCO) |
| libzueci 1.0.1 | zxing-cpp | yes | yes | BSD-3-Clause; one function MIT |
| Berkeley DB 1.85 hash code (dbm) | NSS | yes | yes | BSD-3-Clause (University of California) |
| HACL* verified cryptography | NSS | yes | yes | MIT |
| libcrux ML-KEM and SHA-3 code | NSS | yes | yes | MIT OR Apache-2.0; Apache-2.0 relied on |
| Kyber reference implementation | NSS | not found in the library; listed as a precaution | yes | Apache-2.0 OR CC0-1.0; Apache-2.0 relied on |
| dtoa and inet_aton code | NSPR | yes | yes | dtoa licence (Lucent); BSD-3-Clause, DEC and ISC notices |
| Hammer.JS 2.0.7 | LibreOffice SVG export script | yes | yes | MIT |
| JessyInk (parts) | LibreOffice SVG export script | yes | yes | MPL-2.0 OR GPL-3.0-or-later; MPL-2.0 relied on |
| Dojo (part of dojox.gfx) | LibreOffice SVG export script | yes | yes | BSD-3-Clause |
| SVGPathSeg polyfill | LibreOffice SVG export script | yes | yes | BSD-3-Clause |

The ANTLR 4 runtime's source archive
(`antlr4-cpp-runtime-4.13.2-source.zip`, SHA-256
`0ed13668906e86dbc0dcddf30fdee68c10203dea4e83852b4edb810821bee3c4`, the pin
in the engine's `download.lst`) is in the corresponding-source set since
6 December 2026, together with the five other inputs that the engine build
would otherwise download: the ICU data archive, the language subtag
registry, the prebuilt OpenSymbol font file, glm and meson. The source of
everything else in this table is inside the POCO, zxing-cpp, NSS and engine
archives in that set.

Random123 (BSD-3-Clause) and libfixmath (MIT) are also compiled into the
engine; their notices are in the generated LibreOffice licence file.

The engine's PDFium is built from `pdfium-7988.tar.bz2`, which also carries
Anti-Grain Geometry 2.3 (permissive AGG notice), OpenJPEG 2.5.4 (BSD-2-Clause),
Abseil headers (Apache-2.0) and FreeType (FTL). The first three are compiled
into the engine on both platforms and PDFium's FreeType on iOS only. They are
not separate entries in the source-link bills of materials. Their notices are
in the PDFium bundled-components supplement.

`glm` 1.0.3 and `meson` 1.8.3 are used at build time only and are not shipped.
Their archives are in the corresponding-source set.
SQLite on Android comes from the NSS build (`libsqlite3.so`). On iOS the
engine links the system SQLite, zlib and iconv.

The Android engine is one shared library per ABI (`liblo-native-code.so`) plus
the NSS/NSPR libraries, `libsqlite3.so` and `libc++_shared.so`. The iOS engine
is one static library per slice (device arm64 and Simulator arm64).
`android/build.gradle` excludes `**/libc++_shared.so` from the library's own
packaging, so the `libc++_shared.so` in a built app is normally the copy the
app's build supplies (React Native's), not the one in this package; both are
the NDK C++ runtime under the licence in the table above.

## Fonts

| Font | Android | iOS | Licence relied on |
| --- | --- | --- | --- |
| Agdasima | – | yes | OFL-1.1 |
| Alef | – | yes | OFL-1.1 |
| Amiri and Amiri Quran | – | yes | OFL-1.1 |
| Bacasime Antique | – | yes | OFL-1.1 |
| Belanosima | – | yes | OFL-1.1 |
| Caladea | yes | yes | Apache-2.0 |
| Caprasimo | – | yes | OFL-1.1 |
| Carlito | yes | yes | OFL-1.1 |
| DejaVu (Sans, Serif, Mono, Condensed, Light, Math TeX Gyre) | – | yes | Bitstream-Vera; DejaVu Math TeX Gyre also carries TeX Gyre and American Mathematical Society notices (see the additional-bundled-components supplement) |
| Gentium Basic and Gentium Book Basic | yes | yes | OFL-1.1 |
| Karla | – | yes | OFL-1.1 |
| Liberation Sans, Serif and Mono 2.1.5 | yes | yes | OFL-1.1 |
| David Libre, Frank Ruhl Hofshi, Miriam Libre, Rubik | – | yes | OFL-1.1 |
| Lugrasimo | – | yes | OFL-1.1 |
| Lumanosimo | – | yes | OFL-1.1 |
| Lunasima | – | yes | OFL-1.1 |
| OpenDyslexic | – | yes | OFL-1.1 |
| Open Sans (Android: Open Sans Condensed Regular, Bold, Italic and Bold Italic only) | yes | yes | OFL-1.1 |
| Reem Kufi | – | yes | OFL-1.1 |
| Scheherazade | – | yes | OFL-1.1 |
| Source Sans Pro | – | yes | OFL-1.1 |
| Noto (14 families: Sans, Serif, Kufi Arabic, Naskh Arabic, Sans Arabic, Armenian, Georgian, Hebrew, Lao, Lisu) | – | yes | OFL-1.1 |
| OpenSymbol 102.12 | yes | yes | MPL-2.0 based on the project-level evidence below |

The [pinned build rule](https://github.com/CollaboraOnline/online.mirror/blob/4fc9205507bc015076ef729ea33bde5fefff8c22/engine/extras/CustomTarget_opensymbol.mk#L12-L23)
uses either `OpenSymbol.sfd` or the
[pinned prebuilt font](https://github.com/CollaboraOnline/online.mirror/blob/4fc9205507bc015076ef729ea33bde5fefff8c22/engine/download.lst#L720-L721).
Both copies on each platform have SHA-256
`f543e6e2d7275557a839a164941c0a86e5f2c3f2a0042bfc434c88c6dde9e140`.
The base archive contains the font, its matching source under
`engine/extras/source/truetype/symbol/` and the
[upstream MPL notice](https://github.com/CollaboraOnline/online.mirror/blob/4fc9205507bc015076ef729ea33bde5fefff8c22/COPYING).
[Mozilla's FAQ, Q22](https://www.mozilla.org/en-US/MPL/2.0/FAQ/) explains
where licence notices may appear. The font and its source lack a separate
licence statement. Confirm the project notice covers this font when
assessing redistribution. The OFL text in `OpenSymbol2.sfd` applies to
the separate OpenSymbolMath font.

The ten Linux Libertine G and Linux Biolinum G font files were removed from
the iOS bundle's `share/fonts/truetype/` on 6 December 2026 by the owner's
decision. The font files give their licence as "GPL- General Public License
AND OFL-Open Font License", and the notice that travelled with them says
they are under the GNU GPL with a font exception and "additionally" under
the SIL Open Font License 1.0. Whether the Open Font License alone could be
relied on was not settled. No substitution entry was added for the two
families: a document that names either one is shown in another bundled
serif or sans face, so its line breaks can differ.
The generated `LibreOffice-LICENSE.txt` in the iOS bundle still contains the
notice text for these fonts. Earlier versions of this file listed them as
OFL-1.1, and the version of 5 December 2026 as an open point.

Liberation Sans Narrow 1.07.6 (GNU GPL
version 2 with font exceptions) was removed from the iOS bundle on 27 November
2026 and from the Android runtime on 4 December 2026. On both platforms the
engine's font substitution table (and, on Android, its fontconfig
configuration) maps Arial Narrow, Helvetica Narrow, Swiss Narrow and
Liberation Sans Narrow to the bundled Open Sans Condensed
(OFL-1.1), in all four styles. It is about 6 % narrower than Arial Narrow, so
lines can break slightly differently. Those changes are this project's
patches `0018` (iOS) and `0019` (Android, the same table change plus the
fontconfig aliases) to MPL-2.0 LibreOffice files; see `third_party/libreoffice/SOURCE_CORRESPONDENCE.md`.

## Dictionaries and other data

No spelling or hyphenation dictionary ships on either platform. The Spanish
spelling dictionaries (RLA-ES 2.9, 23 locales) and hyphenation patterns, the
Android runtime's `share/extensions/dict-es`, were removed on 6 December
2026 with their licence file. The French and Brazilian Portuguese
dictionaries had been removed from the Android runtime on 4 December 2026.
The iOS resource bundle carries none either. Text in any language
therefore gets no spelling marks and no automatic hyphenation. The hunspell
and hyphen libraries themselves are still compiled into the engine on both
platforms (see the component table).

Both platforms carry ICU data, the Colibre icon theme (CC0-1.0), and
LibreOffice gallery, palette, template, registry and UI files (MPL-2.0).

One palette, `share/palette/freecolour-hlc.soc`, was removed from both
platforms on 6 December 2026. It was third-party data ("Palette from
freieFarben e.V. / freecolour.org", stated in the file), the file stated no
licence, and which of freieFarbe's published licences covered it was not
established.

## Names, logos and sample content

The engine is a modified build of the Collabora Online / LibreOffice core.
Names and logos are governed by their owners' trademark policies, not by the
software licences above. This package uses the names only to describe what
it contains: "based on LibreOffice", or "a modified build of the Collabora
Online / LibreOffice core". LibreOffice, The Document Foundation, Collabora
and Collabora Office are names and marks of their respective owners; this
package is not affiliated with, endorsed by or supported by them.

Collabora's published trademark policy was read for this package on
6 December 2026, as part of the engineering review. It says that a modified
version that is distributed must have Collabora's marks removed. The Document Foundation's trademark policy page could not be
opened with the tools used that day, so its current wording was not
confirmed. No qualified person reviewed either policy for this package.

Changed in the engine resource files on 6 December 2026, on both platforms
unless stated:

- `share/registry/main.xcd` names the product "NFV Document Engine" and the
  vendor "Nitro File Viewer project". Before, it named them "Collabora
  Office" and "Collabora Productivity Limited". The information and help
  addresses in that file are unchanged.
- `program/bootstraprc`: the product key is "NFV Document Engine 26.26" on
  Android and "NFV Document Engine 26.04" on iOS.
- `share/config/soffice.cfg/cui/ui/widgettestdialog.ui`: "Collabora Office"
  was replaced by "NFV Document Engine".
- `share/config/images_colibre.zip`: the ten application and module brand
  images (`res/main128.png`, `res/mainapp_16_8.png`, `res/mainapp_32_8.png`,
  `res/mainapp_48_8.png`, `res/writer128.png`, `res/calc128.png`,
  `res/impress128.png`, `res/draw128.png`, `res/base128.png` and
  `res/math128.png`) were replaced by blank transparent images of the same
  pixel size under the same names. The generic Colibre document icons stay.
- iOS only: `welcome.odt`, an upstream LibreOffice sample document with
  promotional text and application icons, was removed from the resource
  bundle. Nothing in the package referred to it.

Still present: upstream names compiled into the engine libraries, such as
"Collabora Office" (the Android shared libraries and both iOS static
libraries; no patch changes them, so the iOS libraries rebuilt on
8 December 2026 still contain them), and the upstream names in file
headers, identifiers, addresses and licence texts. The package's own code does not refer to any of them by
name.

"Nitro" in this package's name refers to Nitro Modules, the framework for
React Native by Margelo that the package is built on. The package is not
affiliated with, endorsed by or connected to Nitro Software, the publisher
of the Nitro PDF products, or Margelo. NITRO is a trademark of its owner in
the field of PDF software.

## Android dependencies resolved at build time

These are not in the package. Gradle resolves them when the app is built and
they end up in the app, so the app's own licence listing should cover them
(most React Native apps already carry all of them).

| Dependency | Version | Licence |
| --- | --- | --- |
| `androidx.recyclerview:recyclerview` and the AndroidX libraries it brings in (core, annotation, collection, customview and others) | 1.4.0 | Apache-2.0 |
| Kotlin standard library | follows the app's Kotlin plugin; the package builds with 2.2.0 | Apache-2.0 |
| `org.commonmark:commonmark` and `commonmark-ext-gfm-tables` | 0.29.0 | BSD-2-Clause (text shipped, see the table at the top) |
| `com.facebook.react:react-android` | the app's React Native version | MIT |
| `react-native-nitro-modules` | 0.37.1 | MIT (`third_party/notices/Nitro-0.37.1-LICENSE.txt`) |
