# Third-party notices and what an app must carry

This file lists the third-party software and data that ship in the private
embedded package (`"nitroFileViewerNativeDistribution": "embedded-v1"`), the
licence each is used under, and where its licence text is in the package. It is
an engineering record prepared from the package's bills of materials,
`native/manifest.json` and, since 5 December 2026, checks of the shipped
binaries themselves. It is not legal advice and not a legal sign-off.

Nothing that is available only under the GNU GPL, the GNU LGPL or the LaTeX
Project Public License ships in the package, with one open point about ten
iOS font files that is described under "Fonts". Where a component offers one
of those licences as an option, the licence relied on is another one, as the
tables below show.

The package core is MIT licensed. An application that contains the native
engines is not "MIT-only": every component below keeps its own terms.

## Where the licence texts are

| Scope | Location in this package | Reaches the built app as |
| --- | --- | --- |
| Package core (MIT) | `LICENSE` | not copied automatically |
| Nitro 0.37.1 (MIT): generated bindings in `nitrogen/generated`, runtime peer dependency | `third_party/notices/Nitro-0.37.1-LICENSE.txt` | not copied automatically |
| LibreOffice/Collabora engine and everything linked into it, Android | `native/android/libreoffice/notices/` (four files) and `native/android/libreoffice/assets/license.html`, `notice.txt` | `assets/license.html`, `assets/notice.txt` |
| Supplements for the Android engine (CoinMP with its EPL solver parts, ICU, libpng, libtiff, libexttextcat, the components bundled with PDFium, the additional bundled components listed below, the Spanish dictionaries, NDK C++ runtime) | `third_party/libreoffice/notices/`, `third_party/notices/Android-NDK-r27b-libcxx-LICENSE.txt`; copies in `android/src/main/assets/nitro-file-viewer/licenses/` | `assets/nitro-file-viewer/licenses/` |
| LibreOffice/Collabora engine and everything linked into it, iOS | `native/ios/libreoffice/NitroFileViewerLibreOfficeResources.bundle/notices/` (four files) | `NitroFileViewerLibreOfficeResources.bundle/notices/` |
| Supplements for the iOS engine (ICU, libpng, libtiff, libexttextcat, the components bundled with PDFium, the additional bundled components listed below) | `third_party/libreoffice/notices/`; copies in the bundle's `notices/supplemental/` as `Supplement-<component>-LICENSE.txt` | `NitroFileViewerLibreOfficeResources.bundle/notices/supplemental/` |
| Source availability statement (the text under "Source code availability" below) | `third_party/notices/SOURCE-AVAILABILITY.txt`; copies in `android/src/main/assets/nitro-file-viewer/licenses/` and in the iOS bundle's `notices/` | `assets/nitro-file-viewer/licenses/SOURCE-AVAILABILITY.txt`; `NitroFileViewerLibreOfficeResources.bundle/notices/SOURCE-AVAILABILITY.txt` |
| PDFium Android runtime | 18 files inside `native/android/pdfium-runtime.aar` under `assets/nitro-file-viewer/pdfium/notices/`; summary in `android/src/main/assets/nitro-file-viewer/licenses/`; `third_party/pdfium-android/LICENSE` | `assets/nitro-file-viewer/pdfium/notices/`, `assets/nitro-file-viewer/licenses/` |
| commonmark-java 0.29.0 and its GFM tables extension (BSD-2-Clause; resolved by Gradle, not in this package) | `android/src/main/assets/nitro-file-viewer/licenses/commonmark-0.29.0-BSD-2-Clause.txt` | `assets/nitro-file-viewer/licenses/` |

Of the four engine notice files on each platform, `LibreOffice-LICENSE.txt`
and `.html` are the licence file the LibreOffice build generated for that
platform (the Android and iOS versions differ because different components
are linked), `LibreOffice-NOTICE.txt` holds the Apache-2.0 attributions, and
`LibreOffice-COPYING.txt` is the GNU GPL version 3 text that LibreOffice ships
as its top-level `COPYING` file. It is carried as shipped; no component in the
package is used under it.

The supplement files are byte-for-byte the same in each of their locations. The
iOS copies are named `Supplement-…` because the release-app verifier counts
exactly four `LibreOffice-*` notices in the resource bundle.

`LibreOffice-additional-bundled-components-LICENSE.txt` (iOS:
`Supplement-additional-bundled-components-LICENSE.txt`) was added on
5 December 2026. It carries the notices of code that is compiled into the
engine through another component and that the generated LibreOffice licence
file does not mention; see "Code bundled inside other components" below.
`LibreOffice-Spanish-dictionaries-LICENSE.txt` (Android only) was added the
same day.

On Android the main engine licence files sit at the root of the app's assets
under the generic names `license.html` and `notice.txt`. Do not add an asset
with either name at the root of the app's own assets: Android's asset merge
lets the app's file replace the engine's without an error.

The bills of materials were not regenerated after the changes below, so they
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
  4 December 2026.
- Android, `native/android/libreoffice.cdx.json` and
  `native/android/libreoffice/source-link/<abi>.cdx.json` (26 November 2026):
  they still list the four Liberation Sans Narrow font files, the French and
  Brazilian Portuguese dictionaries and the earlier `main.xcd`, all removed or
  replaced on 4 December 2026, and they do not list the four Open Sans
  Condensed files added then. `native/android/runtime-binding.json` records
  the digest of the runtime tree as it now ships.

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
   and 3.6; for example hunspell, hyphen, cairo and the Spanish
   dictionaries). The statement also names the Common Public License 1.0 and
   the Eclipse Public License 1.0 as a precaution, for CoinMP (see note 1
   under the component table). The exact patches
   are in `third_party/libreoffice/` and are described in
   `third_party/libreoffice/SOURCE_CORRESPONDENCE.md`. The complete
   corresponding source (pristine engine archive, dependency archives,
   build support, and the complete modified files of the iOS Simulator
   library) is a separate set, not inside this package. The normal build
   packages the statement as `SOURCE-AVAILABILITY.txt` (locations in the
   table above), but a file inside an app is not shown to anyone: **show the
   statement's text on the app's licences screen.**
3. **If the app is distributed under its own licence agreement** (for
   example an end-user licence or app store terms), that agreement must
   leave the open-source terms intact, on both platforms:
   - Mozilla Public License 2.0, section 3.2(b) (the engine and most of its
     libraries): the app may be under different terms, provided they do not
     attempt to limit or alter the recipients' rights in the source code
     form under that licence.
   - Mozilla Public License 1.1, section 3.6 (hunspell and hyphen on both
     platforms; cairo and the Spanish dictionaries on Android): the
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
   Collabora names only to state what the app contains. The engine is a
   modified build. LibreOffice, The Document Foundation, Collabora and
   Collabora Office are names and marks of their respective owners; this
   package is not affiliated with, endorsed by or supported by them. See
   "Names, logos and sample content" below.
5. **If you modify a font**, follow its licence's reserved-name rules (for
   example SIL OFL 1.1 condition 3).
6. **Answer the store questions yourself.** The engine contains
   cryptography and uses three "required reason" API categories on iOS; see
   "Cryptography, export questions and the iOS privacy manifest" in
   `docs/CONSUMER_GUIDE.md`.

## Source code availability

> The source code of the components listed in this file that are licensed
> under the Mozilla Public License 2.0, the Mozilla Public License 1.1, the
> Common Public License 1.0 or the Eclipse Public License 1.0, including this
> project's modifications to LibreOffice/Collabora Online, is available under
> the terms of those licences for at least three years after this version was
> last distributed, at no charge beyond the cost of supplying it.
>
> Offeror: Chris Bowler
>
> Download: SOURCE-DOWNLOAD-URL-NOT-SET
>
> Contact: https://github.com/Bowlerr/react-native-nitro-file-viewer/issues

**The download location is not filled in yet.** Replace the marker above,
in the text for the licences screen below, and in the three copies of
`SOURCE-AVAILABILITY.txt` (`third_party/notices/`, the Android licence
assets and the iOS bundle's `notices/`; the iOS copy is listed in
`native/manifest.json`, so that file and its pin in `package.json` and
`docs/PRIVATE_QUICKSTART.md` change with it) with the address where the
source set is published. Put the source archive's file name and SHA-256
next to the address, and test the download from a signed-out session before
shipping. The contact mailbox must be monitored for the
whole period. `scripts/verify-package-boundary.mjs` refuses
the package while either marker is present anywhere in it. The download
location is required, not optional: the Mozilla Public License 1.1 (section
3.2) asks for the source to be available by electronic distribution, so a
contact address alone does not meet it.

Keep the published source set, together with the patches in
`third_party/libreoffice/`, available for as long as the statement says. If
the package itself is passed to another organisation, this file carries the
statement to them.

Text for the app's open-source licences screen:

> This app includes open-source software. The source code of the components
> under the Mozilla Public License, the Common Public License and the Eclipse
> Public License is available under the terms of those licences from
> Chris Bowler at SOURCE-DOWNLOAD-URL-NOT-SET, or on request from
> https://github.com/Bowlerr/react-native-nitro-file-viewer/issues, for at least three years after this version
> was last distributed.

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
  `LibreOffice-NOTICE.txt` (`assets/notice.txt` in an Android app).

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
in the engine's `download.lst`) is not in the corresponding-source set; the
engine build downloads it. The source of everything else in this table is
inside the POCO, zxing-cpp, NSS and engine archives in that set.

Random123 (BSD-3-Clause) and libfixmath (MIT) are also compiled into the
engine; their notices are in the generated LibreOffice licence file.

The engine's PDFium is built from `pdfium-7988.tar.bz2`, which also carries
Anti-Grain Geometry 2.3 (permissive AGG notice), OpenJPEG 2.5.4 (BSD-2-Clause),
Abseil headers (Apache-2.0) and FreeType (FTL). The first three are compiled
into the engine on both platforms and PDFium's FreeType on iOS only. They are
not separate entries in the source-link bills of materials. Their notices are
in the PDFium bundled-components supplement.

`glm` 1.0.3 and `meson` 1.8.3 are used at build time only and are not shipped.
SQLite on Android comes from the NSS build (`libsqlite3.so`). On iOS the
engine links the system SQLite, zlib and iconv.

The Android engine is one shared library per ABI (`liblo-native-code.so`) plus
the NSS/NSPR libraries, `libsqlite3.so` and `libc++_shared.so`. The iOS engine
is one static library per slice (device arm64 and Simulator arm64).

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
| DejaVu (Sans, Serif, Mono, Condensed, Light, Math TeX Gyre) | – | yes | Bitstream-Vera |
| Gentium Basic and Gentium Book Basic | yes | yes | OFL-1.1 |
| Karla | – | yes | OFL-1.1 |
| Liberation Sans, Serif and Mono 2.1.5 | yes | yes | OFL-1.1 |
| Linux Libertine G and Linux Biolinum G (ten files) | – | yes | The fonts state "GPL AND OFL"; the carried text is the GNU GPL version 2 with a font exception and the SIL Open Font License 1.0. Open point, see below |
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
| OpenSymbol (part of LibreOffice) | yes | yes | MPL-2.0 |

No font that is only under the GNU GPL ships. One point is open: the ten
Linux Libertine G and Linux Biolinum G files in the iOS bundle give their
licence in the font files as "GPL- General Public License AND OFL-Open Font
License". The notice that travels with them (in `LibreOffice-LICENSE.txt`)
says the fonts are under the GNU GPL with a font exception and
"additionally" under the SIL Open Font License 1.0, and reproduces that
version 1.0 text. Whether the Open Font License alone can be relied on is a
question for a qualified person. The alternative is to remove the ten files
and map the two families to another bundled font, which needs a new iOS
resource bundle. Earlier versions of this file listed these fonts as
OFL-1.1; that was not what the fonts or the carried text say.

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

## Dictionaries and other data (Android only)

| Data | Licence relied on |
| --- | --- |
| Spanish spelling dictionaries, 23 locales (RLA-ES 2.9) | MPL-1.1 (also offered under GPL-3.0 and LGPL-3.0, or later versions). Upstream licence file and attribution: `LibreOffice-Spanish-dictionaries-LICENSE.txt` |
| Spanish hyphenation patterns | MIT (stated in the file) |

The French and Brazilian Portuguese spelling and hyphenation dictionaries were
removed from the Android runtime on 4 December 2026, so French and Brazilian
Portuguese text gets no spelling marks or automatic hyphenation.

The iOS resource bundle carries no spelling or hyphenation dictionaries. Both
platforms carry ICU data, the Colibre icon theme (CC0-1.0), and LibreOffice
gallery, palette, template, registry and UI files (MPL-2.0).

One palette, `share/palette/freecolour-hlc.soc`, is third-party data:
"Palette from freieFarben e.V. / freecolour.org" (stated in the file).
Copyright (c) freieFarbe e.V. The file is shipped unchanged from the engine
source. The file itself states no licence. freieFarbe's licence page
(freiefarbe.de/en/licence, read 5 December 2026) says it publishes its
database products under the zlib licence and its atlas PDF files under
CC BY-ND 4.0; which of those covers this palette file was not established.

## Names, logos and sample content

The engine is a modified build of Collabora Office / LibreOffice and still
carries some of their product identity. This is recorded here because the
names and logos are governed by their owners' trademark policies, not by the
software licences above, and those policies have not been reviewed by a
qualified person for this package.

- Both platforms: `share/registry/main.xcd` names the product "Collabora
  Office" and the vendor "Collabora Productivity Limited";
  `share/config/images_colibre.zip` contains the Collabora application mark
  (`res/main128.png`, `res/mainapp_*.png`) and LibreOffice module and
  document icons.
- iOS only: `welcome.odt`, an upstream LibreOffice sample document with
  promotional text and application icons. Nothing in the package refers to
  it. Its own licence is not stated in the notices.

The package's own code does not refer to any of them by name. Removing or
replacing them changes the engine resource files and has not been done.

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
