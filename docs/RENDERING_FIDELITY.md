# Rendering fidelity

This document defines what “view” means for each first-release format. It
separates implemented behavior from engine-dependent behavior and from results
that have actually been observed on a release device. Detection, successful
parsing, or a host LibreOfficeKit tile does not by itself prove mobile visual
fidelity.

The viewer targets static, read-only display. The engine configuration
restricts macros and external updates. Hostile-document checks remain open.
The viewer offers no transition, animation or embedded application playback.
Links are inert unless the host opts in to a bounded callback.
Standalone image formats are not accepted.

In the [1.0.0 phone checks](KNOWN_LIMITATIONS.md), the Office engine
displayed Chinese text as empty boxes on an iPhone 12. The same slide
rendered correctly on a OnePlus 12.

## Fidelity levels

- **Source fidelity:** the original file is never edited or rewritten. A
  SHA-256 check in the E2E corpus verifies this after rendering.
- **Visual fidelity:** text, geometry, styles, and static embedded content are
  painted as closely as the selected native engine and installed fonts allow.
- **Interaction fidelity:** navigation, search, selection, copy policy,
  worksheet/slide switching, and presentation mode are native viewer features;
  they are not an editing surface.
- **Semantic fidelity:** accessibility exposes bounded native document,
  page, cell, tab, slide, and control semantics. It does not reconstruct a
  complete editable Office accessibility tree.

## Format matrix

The [Android 1.0.1 limitations](KNOWN_LIMITATIONS.md#android-limitations-in-101)
apply to hidden XLSX worksheets and verification of the displayed slide
after search in protected PPTX, PPSX and ODP files.

| Family                        | Static content target                                                                                                                                                             | Native viewer behavior                                                                                                                                   | Deliberate differences and limits                                                                                                                                                                                                                                              | Current proof                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| PDF                           | Page geometry, text, vector art, raster content, metadata, outlines, and safe internal links                                                                                      | Continuous or single-page display, zoom/pan, thumbnails, page navigation, search, bounded selection, and policy-gated copy                               | Forms are view-only. JavaScript, launch actions, attachments, multimedia, and unapproved external links never execute. Missing device fonts can substitute. Android selection is word-based rather than an arbitrary range.                                                    | iOS PDFKit paths and Android Pdfium implementation, fixtures, compilation, and tests exist. Fresh physical-device Pdfium visual, accessibility, and memory evidence remains a release gate.                                                                                                                                                                                                                                                                                                                                                      |
| DOC / DOCX / ODT              | LibreOfficeKit's final paginated Writer layout: text, styles, lists, tables, sections, columns, headers/footers, notes, static drawings, and embedded raster content              | Tiled pages, zoom/pan, page navigation, search highlights, bounded word selection, and policy-gated links/copy                                           | Font substitution can change line and page breaks. Tracked-change review, editing, fields that require refresh, macros, OLE, external content, and interactive controls are not supported.                                                                                     | Shared bridge and host-runtime rendering are covered. The pinned iOS engine links and the pinned Android arm64 runtime builds, attests, packages, and passes 16 KB alignment; the complete physical-device fidelity matrix is not yet proven.                                                                                                                                                                                                                                                                                                    |
| RTF                           | Paginated RTF through the registered Writer/Office provider on full iOS; attributed-text fallback provides basic paragraph styling, lists, and safe links | Registered Writer/Office tiled provider on full iOS; native attributed-text fallback only when that provider is unavailable; LibreOfficeKit tiled document target on Android | The attributed-text fallback does not promise exact headers, footers, floating objects, complex tables, or page breaks. A registered provider error is reported without retrying through that fallback. Active or external content remains inert. | Historical physical iPhone 12/iOS 18.5 render/search evidence applies only to its original artifacts; corrected RTF two-page/footer fidelity remains pending. The Android arm64 engine is packaged; device fidelity remains open. |
| TXT                           | Decoded plain text exactly as text, subject to the configured character encoding                                                                                                  | Wrapping, scale, optional line numbers, search, selection, and disk-backed virtual pages for large files                                                 | No styling, layout, embedded content, or encoding auto-repair is inferred beyond the documented options. Selection does not cross virtual-page boundaries.                                                                                                                     | Implemented and unit/integration tested on both platforms; physical accessibility and peak-memory evidence remains open.                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Markdown                      | Supported CommonMark structure rendered as native styled text                                                                                                                     | Headings, emphasis, strong text, code, block quotes, lists, search, selection, and opt-in safe links                                                     | Raw HTML is omitted. Images are not loaded; only bounded alt text may be retained. GFM tables, diagrams, remote assets, and browser layout are not promised.                                                                                                                   | Implemented on both platforms; the Android styled/search path has Release-emulator evidence. Physical-device parity remains open.                                                                                                                                                                                                                                                                                                                                                                                                                |
| XLS / XLSX / ODS              | LibreOfficeKit's static Calc view: displayed values, cached formula results, cell formats, borders, alignment, dimensions, merged cells, hidden parts, and static charts/drawings | Virtualized named worksheet tabs, explicit hidden-sheet navigation on iOS, zoom/pan, workbook search, A1 and range navigation/selection, and policy-gated links | No editing, recalculation guarantee, external data refresh, macros, scripts, data connections, or live embedded objects. Results can differ when a workbook lacks cached values or depends on unavailable fonts/data.                                                          | Structural preflight, bridge behavior, deterministic fixtures, and host tests exist. Full iOS/Android engine-device rendering and memory evidence remains open.                                                                                                                                                                                                                                                                                                                                                                                  |
| CSV / TSV                     | Parsed inert cell strings                                                                                                                                                         | Streaming parser, virtualized two-dimensional grid, visible-cell accessibility, search, and cell/range navigation                                        | There is no styling, formula evaluation, merge, chart, workbook, or type-inference fidelity. Formula-looking strings remain text.                                                                                                                                              | Implemented and tested on both platforms; physical screen-reader and performance evidence remains open.                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| PPT / PPTX / PPS / PPSX / ODP | LibreOfficeKit's final static slide painting: layouts, masters, text, shapes, tables, charts, layers, transparency, static drawings, and available speaker notes                  | Lazy thumbnails, hidden-slide-aware navigation, slide search, notes mode, zoom/pan, and presentation chrome; PPS/PPSX starts in presentation mode        | Transitions, builds, animations, narration, video/audio playback, macros, external links/data, OLE, and interactive slide actions never run. Font substitution can reflow text. Unsupported media is inert or represented only if the engine paints a safe static placeholder. | Bridge/navigation/notes behavior and deterministic fixtures exist. PPTX/PPSX/ODP password host proof exists. The bounded legacy-PPT preprocessor matches Apache POI's core streams and passes required/rejected/correct-password, tile-render, source-integrity, and cleanup checks for three PPT source vectors and three byte-identical PPS show-extension variants through the no-network host bridge. Exact mobile legacy-presentation proof, independent encrypted-PPS producer samples, and the complete mobile engine matrix remain open. |

## Embedded raster content

Standalone image input is outside scope, but supported document containers can
include raster content. Office/ODF preflight recognizes and bounds PNG, JPEG,
GIF, BMP/DIB, WebP, TIFF, and ICO dimensions before engine initialization.
Passing preflight means only that the container is within configured limits;
the final pixels and color treatment remain engine-dependent and need the same
device visual review as the surrounding document.

## Fonts, color, and pagination

Exact layout requires the fonts used by the source document. Neither platform
downloads fonts. If a font is absent, the platform or LibreOfficeKit selects a
local substitute, which can alter glyph metrics, line wrapping, pagination,
chart labels, and slide overflow. Color management, antialiasing, and raster
scaling can also differ by OS version, screen scale, and engine build. These
differences are compatibility limits, not permission to mutate the source.

## Memory and cache fidelity

`maxCacheBytes` sets a budget for viewer-managed caches. Android bounds its
bitmap cache by byte count. iOS limits individual tile allocations and
purges tiles under memory pressure. A global iOS tile-cache ceiling remains
unverified. PDFKit, Pdfium, LibreOfficeKit, fonts, graphics drivers and the
operating system also allocate memory outside the viewer's cache budget.
Peak resident memory, repeated-open cleanup and multi-instance behavior
still need measurement across the supported devices.

## Release evidence rule

A format is “device proven” only after the release build opens the project
fixture offline, displays a real native page/tile/grid, completes its relevant
navigation and search assertions, preserves the source hash, passes the
password retry path where applicable, and leaves no sensitive logs or retained
temporary plaintext. See the [format support matrix](FORMAT_SUPPORT.md)
for results by build and [known limitations](KNOWN_LIMITATIONS.md) for
the scope of the 1.0.0 phone checks.
