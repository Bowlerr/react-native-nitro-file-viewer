# Third-party notices and what an app must carry

This file lists the third-party software and data that ship in the private
embedded package (`"nitroFileViewerNativeDistribution": "embedded-v1"`), the
licence each is used under, and where its licence text is in the package. It is
an engineering record prepared from the package's bills of materials and
`native/manifest.json`. It is not legal advice and not a legal sign-off.

Nothing that is available only under the GNU GPL, the GNU LGPL or the LaTeX
Project Public License ships in the package. Where a component offers one of
those licences as an option, the licence relied on is another one, as the
tables below show.

The package core is MIT licensed. An application that contains the native
engines is not "MIT-only": every component below keeps its own terms.

## Where the licence texts are

| Scope | Location in this package | Reaches the built app as |
| --- | --- | --- |
| Package core (MIT) | `LICENSE` | not copied automatically |
| Nitro 0.37.1 (MIT): generated bindings in `nitrogen/generated`, runtime peer dependency | `third_party/notices/Nitro-0.37.1-LICENSE.txt` | not copied automatically |
| LibreOffice/Collabora engine and everything linked into it, Android | `native/android/libreoffice/notices/` (four files) and `native/android/libreoffice/assets/license.html`, `notice.txt` | `assets/license.html`, `assets/notice.txt` |
| Supplements for the Android engine (CoinMP with its EPL solver parts, ICU, libpng, libtiff, libexttextcat, the components bundled with PDFium, NDK C++ runtime) | `third_party/libreoffice/notices/`, `third_party/notices/Android-NDK-r27b-libcxx-LICENSE.txt`; copies in `android/src/main/assets/nitro-file-viewer/licenses/` | `assets/nitro-file-viewer/licenses/` |
| LibreOffice/Collabora engine and everything linked into it, iOS | `native/ios/libreoffice/NitroFileViewerLibreOfficeResources.bundle/notices/` (four files) | `NitroFileViewerLibreOfficeResources.bundle/notices/` |
| Supplements for the iOS engine (ICU, libpng, libtiff, libexttextcat, the components bundled with PDFium) | `third_party/libreoffice/notices/`; copies in the bundle's `notices/supplemental/` as `Supplement-<component>-LICENSE.txt` | `NitroFileViewerLibreOfficeResources.bundle/notices/supplemental/` |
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

The bills of materials were not regenerated after the changes below, so they
describe more than ships. `native/manifest.json` is the inventory of what
ships.

- iOS, `native/ios/libreoffice/sbom/` (19 November 2026): they do not list the
  five supplement files. They still list the four Liberation Sans Narrow font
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

1. **Keep the notices in the app.** The Android assets and the iOS resource
   bundle listed above are packaged by the normal build. Do not strip them.
   Give users a way to read them, for example an "Open-source licences" screen
   that shows or links these files. Several licences ask for the notice in the
   documentation or other materials provided with the distribution
   (BSD-3-Clause clause 2, FreeType Project Licence section 2, libpng, IJG).
2. **Tell users where the source is.** Recipients of the executable must be
   told how to obtain the source of the components under the Mozilla Public
   License 2.0 (section 3.2(a)), including this project's modified
   LibreOffice files, and under the Mozilla Public License 1.1 (sections 3.2
   and 3.6; for example hunspell, hyphen, cairo and the Spanish
   dictionaries). On Android the same applies to CoinMP (Common Public License
   1.0 section 3 and Eclipse Public License 1.0 section 3). The exact patches
   are in `third_party/libreoffice/` and are described in
   `third_party/libreoffice/SOURCE_CORRESPONDENCE.md`. The complete
   corresponding source (pristine engine archive, dependency archives,
   build support, and the complete modified files of the iOS Simulator
   library) is a separate set, not inside this package. The app must carry
   the source availability statement below.
3. **If the app is distributed under its own licence agreement** (for
   example an end-user licence or app store terms), on Android that
   agreement must meet Common Public License 1.0 and Eclipse Public License
   1.0 section 3(a) for CoinMP: it disclaims all warranties and excludes all
   liability on behalf of the CoinMP contributors, states that any terms
   that differ from those licences are offered by the app's distributor
   alone, and states that the source code is available and how to obtain it.
4. **Do not describe the app as MIT-only**, and use the LibreOffice and
   Collabora names only to state what the app contains.
5. **If you modify a font**, follow its licence's reserved-name rules (for
   example SIL OFL 1.1 condition 3).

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
and in the text for the licences screen below, with the address where the
source set is published. The contact mailbox must be monitored for the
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
linkage come from the source-link bills of materials in `native/`.

| Component | Version | Android | iOS | Licence offered | Licence relied on |
| --- | --- | --- | --- | --- | --- |
| afdko | 5.0.1 | yes | yes | Apache-2.0 | Apache-2.0 |
| android-ndk | 27.1.12297006 | yes | – | Apache-2.0 WITH LLVM-exception (libc++, libc++abi, libunwind in libc++_shared.so) | Apache-2.0 WITH LLVM-exception |
| argon2 | 20190702 | yes | yes | CC0-1.0 OR Apache-2.0 | CC0-1.0 |
| boost | 1.91.0 | yes | yes | BSL-1.0 | BSL-1.0 |
| cairo | 1.18.4 | yes | – | LGPL-2.1-only OR MPL-1.1 | MPL-1.1 |
| coinmp | 1.8.4 | yes | – | CPL-1.0 (CoinMP) AND EPL-1.0 (CoinUtils, Clp, Osi, Cgl, Cbc) | CPL-1.0 AND EPL-1.0 |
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
| libabw | 0.1.4 | yes | yes | MPL-2.0 | MPL-2.0 |
| libcdr | 0.1.9 | yes | yes | MPL-2.0 | MPL-2.0 |
| libebook | 0.1.4 | yes | yes | MPL-2.0 | MPL-2.0 |
| libepubgen | 0.1.1 | yes | yes | MPL-2.0 | MPL-2.0 |
| libetonyek | 0.1.13 | yes | yes | MPL-2.0 | MPL-2.0 |
| libexttextcat | 3.4.8 | yes | yes | BSD-3-Clause | BSD-3-Clause |
| libfreehand | 0.1.3 | yes | yes | MPL-2.0 | MPL-2.0 |
| libjpeg-turbo | 3.1.3 | yes | yes | IJG AND BSD-3-Clause AND Zlib | IJG AND BSD-3-Clause AND Zlib |
| liblangtag | 0.6.8 | yes | yes | LGPL-3.0-or-later OR MPL-2.0 | MPL-2.0 |
| libmspub | 0.1.5 | yes | yes | MPL-2.0 | MPL-2.0 |
| libmwaw | 0.3.23 | yes | yes | LGPL-2.1-or-later OR MPL-2.0 | MPL-2.0 |
| libnumbertext | 1.0.11 | yes | yes | LGPL-3.0-or-later OR BSD-3-Clause | BSD-3-Clause |
| libodfgen | 0.1.8 | yes | yes | LGPL-2.1-or-later OR MPL-2.0 | MPL-2.0 |
| liborcus | 0.21.0 | yes | yes | MPL-2.0 | MPL-2.0 |
| libpagemaker | 0.0.4 | yes | yes | MPL-2.0 | MPL-2.0 |
| libpng | 1.6.58 | yes | yes | libpng-2.0 | libpng-2.0 |
| libqxp | 0.0.3 | yes | yes | MPL-2.0 | MPL-2.0 |
| librevenge | 0.0.6 | yes | yes | LGPL-2.1-or-later OR MPL-2.0 | MPL-2.0 |
| libstaroffice | 0.0.8 | yes | yes | LGPL-2.1-or-later OR MPL-2.0 | MPL-2.0 |
| libtiff | 4.7.2 | yes | yes | libtiff | libtiff |
| libvisio | 0.1.11 | yes | yes | MPL-2.0 | MPL-2.0 |
| libwebp | 1.6.0 | yes | yes | BSD-3-Clause | BSD-3-Clause |
| libwpd | 0.10.3 | yes | yes | LGPL-2.1-or-later OR MPL-2.0 | MPL-2.0 |
| libwpg | 0.3.4 | yes | yes | LGPL-2.1-or-later OR MPL-2.0 | MPL-2.0 |
| libwps | 0.4.14 | yes | yes | LGPL-2.1-or-later OR MPL-2.0 | MPL-2.0 |
| libxml2 | 2.15.3 | yes | yes | MIT | MIT |
| libxslt | 1.1.45 | yes | yes | MIT | MIT |
| libzmf | 0.0.2 | yes | yes | MPL-2.0 | MPL-2.0 |
| md4c | 0.5.3 | yes | yes | MIT | MIT |
| mdds | 3.1.0 | yes | yes | MIT | MIT |
| mythes | 1.2.6 | yes | yes | BSD-style (MyThes licence) | BSD-style |
| nspr | 4.39 | yes | yes | MPL-2.0 | MPL-2.0 |
| nss | 3.126 | yes | yes | MPL-2.0 | MPL-2.0 |
| openssl | 3.5.7 | yes | – | Apache-2.0 | Apache-2.0 |
| pdfium | 7988 | yes | yes | BSD-3-Clause AND Apache-2.0 | BSD-3-Clause AND Apache-2.0 |
| pixman | 0.46.4 | yes | – | MIT | MIT |
| poco | 1.15.3 | yes | yes | BSL-1.0 | BSL-1.0 |
| raptor | 2.0.16 | yes | yes | LGPL-2.1-or-later OR GPL-2.0-or-later OR Apache-2.0 | Apache-2.0 |
| rasqal | 0.9.33 | yes | yes | LGPL-2.1-or-later OR GPL-2.0-or-later OR Apache-2.0 | Apache-2.0 |
| redland | 1.0.17 | yes | yes | LGPL-2.1-or-later OR GPL-2.0-or-later OR Apache-2.0 | Apache-2.0 |
| sqlite | 3.53.0 | yes | – | Public domain (SQLite blessing) | Public domain |
| xmlsec | 1.3.12 | yes | yes | MIT | MIT |
| zstd | 1.5.7 | yes | yes | BSD-3-Clause OR GPL-2.0-only | BSD-3-Clause |
| zxcvbn-c | 2.6 | yes | yes | MIT | MIT |
| zxing | 2.3.0 | yes | yes | Apache-2.0 | Apache-2.0 |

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
| Linux Libertine G and Linux Biolinum G | – | yes | OFL-1.1 |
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

No font under the GNU GPL ships. Liberation Sans Narrow 1.07.6 (GNU GPL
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
| Spanish spelling dictionaries, 22 locales (RLA-ES 2.9) | MPL-1.1 (also offered under GPL-3.0 and LGPL-3.0, or later versions) |
| Spanish hyphenation patterns | MIT (stated in the file) |

The French and Brazilian Portuguese spelling and hyphenation dictionaries were
removed from the Android runtime on 4 December 2026, so French and Brazilian
Portuguese text gets no spelling marks or automatic hyphenation.

The iOS resource bundle carries no spelling or hyphenation dictionaries. Both
platforms carry ICU data, the Colibre icon theme (CC0-1.0), and LibreOffice
gallery, palette, template, registry and UI files (MPL-2.0).
