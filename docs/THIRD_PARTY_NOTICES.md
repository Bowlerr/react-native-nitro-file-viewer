# Third-party notices and what an app must carry

This file lists the third-party software and data that ship in the private
embedded package (`"nitroFileViewerNativeDistribution": "embedded-v1"`), the
licence each is used under, and where its licence text is in the package. It is
an engineering record prepared from the package's own bills of materials. It is
not legal advice and not a legal sign-off.

The package core is MIT licensed. An application that contains the native
engines is not "MIT-only": every component below keeps its own terms.

## Where the licence texts are

| Scope | Location in this package | Reaches the built app as |
| --- | --- | --- |
| Package core (MIT) | `LICENSE` | not copied automatically |
| Nitro 0.37.1 (MIT): generated bindings in `nitrogen/generated`, runtime peer dependency | `third_party/notices/Nitro-0.37.1-LICENSE.txt` | not copied automatically |
| LibreOffice/Collabora engine and everything linked into it, Android | `native/android/libreoffice/notices/` (four files) and `native/android/libreoffice/assets/license.html`, `notice.txt` | `assets/license.html`, `assets/notice.txt` |
| Supplements for the Android engine (CoinMP with its EPL solver parts, ICU, libpng, libtiff, libexttextcat, Liberation Sans Narrow, the components bundled with PDFium, NDK C++ runtime) | `third_party/libreoffice/notices/`, `third_party/notices/Android-NDK-r27b-libcxx-LICENSE.txt`; copies in `android/src/main/assets/nitro-file-viewer/licenses/` | `assets/nitro-file-viewer/licenses/` |
| LibreOffice/Collabora engine and everything linked into it, iOS | `native/ios/libreoffice/NitroFileViewerLibreOfficeResources.bundle/notices/` (four files) | `NitroFileViewerLibreOfficeResources.bundle/notices/` |
| Supplements for the iOS engine (CppUnit, ICU, libpng, libtiff, libexttextcat, the components bundled with PDFium) | `third_party/libreoffice/notices/`; copies in the bundle's `notices/supplemental/` as `Supplement-<component>-LICENSE.txt` | `NitroFileViewerLibreOfficeResources.bundle/notices/supplemental/` |
| PDFium Android runtime | 18 files inside `native/android/pdfium-runtime.aar` under `assets/nitro-file-viewer/pdfium/notices/`; summary in `android/src/main/assets/nitro-file-viewer/licenses/`; `third_party/pdfium-android/LICENSE` | `assets/nitro-file-viewer/pdfium/notices/`, `assets/nitro-file-viewer/licenses/` |
| commonmark-java 0.29.0 and its GFM tables extension (BSD-2-Clause; resolved by Gradle, not in this package) | `android/src/main/assets/nitro-file-viewer/licenses/commonmark-0.29.0-BSD-2-Clause.txt` | `assets/nitro-file-viewer/licenses/` |

The supplement files are byte-for-byte the same in each of their locations. The
iOS copies are named `Supplement-…` because the release-app verifier counts
exactly four `LibreOffice-*` notices in the resource bundle.

The iOS runtime bills of materials under `native/ios/libreoffice/sbom/` were
generated on 19 November 2026 and are unchanged. They do not list the six
supplement files, and they still list the four Liberation Sans Narrow font
files that were removed from the iOS bundle on 27 November 2026, and the iOS
`share/registry/main.xcd` as it was before its font substitution table was
changed on 4 December 2026.
`native/manifest.json` is the inventory of what ships.

## What an application that embeds this package must do

1. **Keep the notices in the app.** The Android assets and the iOS resource
   bundle listed above are packaged by the normal build. Do not strip them.
   Give users a way to read them, for example an "Open-source licences" screen
   that shows or links these files. Several licences ask for the notice in the
   documentation or other materials provided with the distribution
   (BSD-3-Clause clause 2, FreeType Project Licence section 2, libpng, IJG).
2. **Tell users where the source is.** The Mozilla Public License 2.0, section
   3.2(a), requires that recipients of the executable are told how to obtain
   the source of the MPL-covered files, including this project's modified
   LibreOffice files, at no more than the cost of distribution. The same
   statement covers CoinMP (Common Public License 1.0 section 3 and Eclipse
   Public License 1.0 section 3, Android only), the dictionaries and
   Liberation Sans Narrow (GNU GPL version 2 section 3, with the font
   exceptions in its licence file; Android only). The exact patches are in
   `third_party/libreoffice/` and are described in
   `third_party/libreoffice/SOURCE_CORRESPONDENCE.md`. The complete
   corresponding source (pristine engine archive, dependency archives, font
   sources and build support) is a separate set bound to this package by
   `native/manifest.json` → `sourceBindings`. It is not inside this package.
   It is supplied on request under the written offer below, and the app must
   carry that offer too.
3. **On iOS, link the engine normally.** The static library
   `libNitroFileViewerLibreOfficeRuntime.a` contains the CppUnit 1.15.1
   objects (GNU LGPL 2.1 or later). Nothing else in the library refers to
   them, so an ordinary link with `-ObjC`, which is what the podspec produces,
   leaves them out of the app executable. Do not add `-all_load` or
   `-force_load` for this library. If you do, the app contains LGPL code and
   LGPL 2.1 section 6 applies to the app: you must then give users what they
   need to relink it with a modified CppUnit.
4. **Do not describe the app as MIT-only**, and use the LibreOffice and
   Collabora names only to state what the app contains.
5. **If you modify a font**, follow its reserved-name rules (SIL OFL 1.1
   condition 3; the Liberation licence, section 2).

## Written offer for the corresponding source

Decided on 27 November 2026: the source is made available by written offer,
not at a public address.

> For at least three years from the date this software was last distributed,
> the offeror named below will give any recipient of the software, on request,
> a complete machine-readable copy of the corresponding source code for the
> components listed in this file that are licensed under the Mozilla Public
> License, the GNU General Public License, the GNU Lesser General Public
> License, the Common Public License or the Eclipse Public License, including
> this project's modifications to LibreOffice/Collabora Online and the
> editable source of the Liberation Sans Narrow font, for a charge no more
> than the cost of physically performing the distribution.
>
> Offeror and contact: SOURCE-OFFER-CONTACT-NOT-SET

**The contact is not filled in.** Replace the marker on the line above with the
legal entity making the offer and an email or postal address that will be
monitored for the whole period. `scripts/verify-package-boundary.mjs` refuses
the package while the marker is present anywhere in it.

The offer has to be honoured. Keep the corresponding-source set identified in
`native/manifest.json` → `sourceBindings`, together with the patches in
`third_party/libreoffice/`, for as long as the offer runs, and send it when
asked. If the package itself is passed to another organisation, this file
carries the offer to them.

Text for the app's open-source licences screen, with the same contact:

> This app includes open-source software. The source code for the components
> under the Mozilla Public License, GNU GPL, GNU LGPL, Common Public License
> and Eclipse Public License is available on request, for at least three
> years after this version was last distributed, at no more than the cost of
> supplying it. Write to: SOURCE-OFFER-CONTACT-NOT-SET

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
| cppunit | 1.15.1 | – | yes | LGPL-2.1-or-later | LGPL-2.1-or-later |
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
| Liberation Sans Narrow 1.07.6 | yes | – | GPL-2.0-only WITH exceptions |
| Linux Libertine G and Linux Biolinum G | – | yes | OFL-1.1 |
| David Libre, Frank Ruhl Hofshi, Miriam Libre, Rubik | – | yes | OFL-1.1 |
| Lugrasimo | – | yes | OFL-1.1 |
| Lumanosimo | – | yes | OFL-1.1 |
| Lunasima | – | yes | OFL-1.1 |
| OpenDyslexic | – | yes | OFL-1.1 |
| Open Sans | – | yes | OFL-1.1 |
| Reem Kufi | – | yes | OFL-1.1 |
| Scheherazade | – | yes | OFL-1.1 |
| Source Sans Pro | – | yes | OFL-1.1 |
| Noto (14 families: Sans, Serif, Kufi Arabic, Naskh Arabic, Sans Arabic, Armenian, Georgian, Hebrew, Lao, Lisu) | – | yes | OFL-1.1 |
| OpenSymbol (part of LibreOffice) | yes | yes | MPL-2.0 |

Liberation Sans Narrow 1.07.6 is the one font under the GNU GPL version 2 with
the Liberation font exceptions. It ships in the Android engine only: its four
files were removed from the iOS resource bundle on 27 November 2026, so
nothing that is available only under the GPL ships on iOS. On iOS, the
engine's font substitution table maps Arial Narrow, Helvetica Narrow, Swiss
Narrow and Liberation Sans Narrow to the bundled Open Sans Condensed (OFL-1.1),
in all four styles. It is about 6 % narrower than Arial Narrow, so lines can
break slightly differently than on Android. That table change is this
project's patch `0018` to an MPL-2.0 LibreOffice file; see
`third_party/libreoffice/SOURCE_CORRESPONDENCE.md`. Its full
licence text, including the GPL, is in the Liberation Sans Narrow supplement.
Its editable source is part of the separate corresponding-source set.

## Dictionaries and other data (Android only)

| Data | Licence relied on |
| --- | --- |
| Spanish spelling dictionaries, 22 locales (RLA-ES 2.9) | MPL-1.1 (also offered under GPL-3.0 and LGPL-3.0, or later versions) |
| Spanish hyphenation patterns | MIT (stated in the file) |
| French spelling dictionary (Dicollecte/Grammalecte 7.0) | MPL-2.0 (stated in the file) |
| French hyphenation patterns | LPPL for the TeX patterns, LGPL-2.1-or-later for the adaptation |
| Brazilian Portuguese spelling dictionary and hyphenation patterns (VERO 3.2) | LGPL-3.0 and MPL, as stated in the files |

The iOS resource bundle carries no spelling or hyphenation dictionaries. Both
platforms carry ICU data, the Colibre icon theme (CC0-1.0), and LibreOffice
gallery, palette, template, registry and UI files (MPL-2.0).
