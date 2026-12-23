# Public API

`NitroFileViewer` accepts only host-owned local sources. The package does not pick, download, upload, edit, or save documents.

## Source

```ts
type FileViewerSource = {
  uri: string;
  type?: SupportedFormat;
  displayName?: string;
  mimeType?: string;
};
```

`uri` may be an absolute path, `file://` URL, or Android `content://` URI. HTTP,
HTTPS, NUL-containing paths, and non-allowlisted URI schemes are rejected.
Before crossing into native code, `uri` is limited to 16,384 UTF-16 code units,
`displayName` to 4,096, and `mimeType` to 256; both optional hints also reject
NUL. Rejected unknown schemes are not echoed into errors. `type` defaults to
`auto`; native signature checks remain authoritative.

Android copies `content://` streams into bounded application-private cache when
a seekable file is required. Active copies are isolated between viewer
instances, failure/close paths remove them, and the next viewer removes
unregistered artifacts left by a terminated process. iOS retains
security-scoped access only for the current load generation and releases it on
failure, cancellation, replacement, or destruction.

The mounted viewer keeps the active document and navigation state across an
ordinary background/foreground transition. On backgrounding or native memory
pressure it drops regenerable PDF pages/thumbnails, paged-text pages,
CSV/TSV rows, and optional-provider tiles; foregrounding restores the visible
native surfaces on demand. Cache generations prevent work started before a
purge from repopulating those caches. Unmount and host destruction additionally
cancel work, close native sessions, remove lifecycle listeners, and release
temporary sources.

Each source open captures one immutable native options snapshot after queued
React prop updates have settled. A later options assignment can update viewer
chrome, but it cannot weaken parser limits, copy/link policy, password attempt
handling, or cache bounds for work already in flight; call `reload()` to apply
non-appearance options to the current source. Rapid source assignments are
coalesced by generation, and an empty replacement cancels and clears the active
document.

## Options

All options are optional at the React component boundary and are normalized before crossing into native code.

| Group | Options |
|---|---|
| Appearance | `theme`, `initialZoom`, `pdfDisplayMode`, `textScale`, `wrapText`, `showLineNumbers` |
| Passwords | `passwordPrompt`, `maximumPasswordAttemptsPerSession` |
| Policy | `allowCopy`, `allowExternalLinks` |
| Initial position | `initialPage`, `initialWorksheet`, `initialSlide` |
| Text/CSV | `textEncoding`, `csvDelimiter`, `csvHasHeader` |
| File/parser limits | `maxFileSizeBytes`, `maxDecompressedSizeBytes`, `maxPageCount`, `maxWorksheetCount`, `maxSlideCount`, `maxRowCount`, `maxColumnCount`, `maxPopulatedCells`, `maxFormulaCount`, `maxFormulaRecursionDepth`, `maxXmlDepth`, `maxRelationshipCount`, `maxSharedStringCount`, `maxStyleCount`, `maxEmbeddedObjectCount`, `maxDecodedImagePixels`, `maxFieldLengthBytes`, `maxLineLengthBytes`, `maxDecodedTextBytes` |
| Runtime limits | `maxProcessingTimeMs`, `maxRenderingTimeMs`, `maxCacheBytes` |

`allowCopy` defaults to `false`. For Writer-family documents handled by the
optional tiled engine, a long press selects one bounded word and paints the
engine-provided rectangles. iOS/Android expose their native Copy action only
when `allowCopy` is `true`; otherwise the selection can be inspected and
dismissed but never reaches the clipboard. Draggable multi-word selection
handles are not implemented yet.

`allowExternalLinks` is independent of `allowCopy`. On iOS attributed-text
surfaces such as Markdown and RTF, opting into links enables only the native
link interaction needed to emit `onLinkPress`; the text view still suppresses
clipboard and selection-menu actions unless `allowCopy` is also enabled.

Android PDF follows the same explicit gesture policy, with one additional
gate: Pdfium's effective extraction permission must also allow copying. A
restricted PDF can still expose a visible selection, but the Copy action is
absent even when the host enabled `allowCopy`.

`theme` accepts `system` (the default), `light`, or `dark`. iOS applies the
choice through a viewer-scoped interface-style override. Android resolves one
contrast-tested native palette and applies it to status, password, text,
Markdown, paged-text, CSV/TSV, PDF-navigation, and surrounding viewer chrome.
PDF and Office document pixels are not colour-inverted because that would
change document fidelity. A live theme change recolours the active built-in
surface without reopening or modifying the source.

Supported text encodings are `utf-8`, `utf-16le`, `utf-16be`, `windows-1252`, and `iso-8859-1`. An empty `csvDelimiter` enables detection; otherwise it must be exactly one non-line-break character.

`pdfDisplayMode` is `continuous` by default. Set it to `single-page` for
page-at-a-time native navigation; both modes keep PDF parsing and rendering
inside the same platform-specific security boundary.

See `DEFAULT_VIEWER_OPTIONS` for the concrete defaults. A provider must enforce every relevant limit itself; accepting an option in the public contract does not make a pending format available.

## Events

- Lifecycle: `onLoadStart`, `onProgress`, `onReady`, `onError`
- Passwords: `onPasswordRequired`, `onPasswordRejected`
- Navigation: `onPageChange`, `onWorksheetChange`, `onSlideChange`
- Interaction: `onCellSelect`, `onLinkPress`, `onSearchResult`, `onZoomChange`

`onReady` supplies both metadata and capability flags. Hosts should show controls from those flags rather than inferring support from a filename.

External document links are never opened by the package. With
`allowExternalLinks: false` they are inert. When it is `true`, a supported
renderer may emit `onLinkPress`; the host must validate the URI and explicitly
decide whether to open it. The built-in PDF renderer emits only `http`,
`https`, `mailto`, and `tel` destinations; file, script, launch, and unknown
schemes remain blocked. The optional Office/ODF renderer applies the same
policy to bounded LibreOfficeKit hyperlink callbacks from Writer, Calc, and
Impress taps. Its callback wait stays on the native worker, and no URI is
opened by the package. Internal PDF destinations continue to navigate inside
the viewer; Office/ODF internal-link fidelity still requires engine/device
fixture proof.

## Imperative methods

```ts
search(query, scope?)
clearSearch()
nextSearchResult()
previousSearchResult()
goToPage(page)
goToWorksheet(indexOrName)
goToCell(cellReference)
goToRange(rangeReference)
goToSlide(slide)
nextSlide()
previousSlide()
enterPresentationMode()
exitPresentationMode()
setZoom(scale)
zoomIn()
zoomOut()
resetZoom()
getMetadata()
getCapabilities()
providePassword(requestId, password)
cancelPasswordRequest(requestId)
retryPasswordPrompt()
cancel()
reload()
clearTemporaryData()
```

`zoomIn()` and `zoomOut()` use progressive native stops from the active
renderer’s applied scale, including after a pinch. `setZoom(scale)` remains
absolute. `resetZoom()` fits PDF to its viewport; other first-party renderers
restore reading scale 1. Text zoom composes with `textScale`. Office uses
0.5–8, text/grids 0.5–4, Android PDF 1–4, and iOS PDF its live PDFKit bounds.

`onZoomChange` reports `sessionId`, `scale`, `minimum`, `maximum`,
`canZoomOut`, `canZoomIn`, and `resetsToFit`. The last field describes the
reset action, not whether the current view is fitted. Use these native limits
for button state; do not maintain a guessed JavaScript zoom counter. The
wrapper retires zoom state on replacement/reload and holds initial state until
the matching Ready. Legacy custom providers retain absolute zoom; relative
commands/state require the additive native zoom opt-in.

`goToWorksheet(indexOrName)` accepts either a zero-based worksheet index or
the displayed worksheet name. Name matching prefers an exact match and then a
case-insensitive match; unknown names and out-of-range indexes are rejected.
The native XLS/XLSX/ODS viewer also exposes a horizontally virtualized tab
strip populated with the same bounded worksheet-name metadata. Hidden sheets
retain their original zero-based engine index and name and stay out of
the tab strip. The 1.0.1 iOS runtime supports explicit navigation to
them. Calc treats both `hidden` and `veryHidden` sheets as hidden.
Sheet visibility does not restrict access to the data. Earlier runtimes
may reject navigation to a hidden sheet. In 1.0.1 on Android, use visible
tabs. A direct jump to a hidden XLSX sheet can stop the Office renderer
and trigger `onError` with `RENDERING_FAILED`.

`search(query, scope?)` defaults to the whole `document` scope when `scope` is
omitted. `goToWorksheet(indexOrName)` accepts the public numeric or string form
and converts it to the native representation after rejecting negative,
fractional, or values outside the native 32-bit positive-index range.

`onSearchResult` reports a match count and position. It does not confirm
that the updated slide has finished drawing. See the
[Android limitations in 1.0.1](KNOWN_LIMITATIONS.md#android-limitations-in-101)
for protected PPTX, PPSX and ODP files.

All imperative inputs are bounded before native work and then checked again by
Swift/Kotlin: search queries are limited to 8,192 UTF-16 code units, worksheet
names to 4,096, cell/range references to 256, and password request IDs to 128.
These values reject NUL; worksheet targets, references, and request IDs must not
be empty. Page and slide positions must be positive 32-bit integers, and zoom
must be finite and between `0.1` and `16`.

For CSV/TSV, `goToCell` and `goToRange` move the same native selection used by
the canvas and its virtual accessibility tree. Only visible cells are exposed
to accessibility services (up to 1,024 at once); cell values remain native and
are bounded before being announced.

`goToSlide(slide)` uses the presentation's one-based slide position and may
explicitly navigate to a hidden slide. In ordinary viewing, the thumbnail strip
keeps that slide in its original position and identifies it as hidden. While
presentation mode is active (including the initial PPS/PPSX mode),
`nextSlide()`, `previousSlide()`, and presentation swipes skip hidden slides.

When the optional LibreOffice/Collabora provider is active for a presentation,
`supportsSpeakerNotes` is `true` and the native presentation chrome exposes an
accessible **Notes** / **Slide** toggle. Switching modes is serialized on the
native engine worker, preserves the current one-based slide position, clears
stale search state, hides and purges slide thumbnails while notes are visible,
and never sends note content through JavaScript. Speaker notes are not shown in
full-screen presentation mode; entering that mode first restores slide pages.

Methods that the active renderer does not support are safe no-ops or emit a
recoverable typed error, depending on whether the requested target is invalid.
Provider-backed imperative failures never close an otherwise usable viewer.
They are bound to the renderer session and load generation that received the
action, so a late failure from a replaced source is discarded. Messages are
fixed and content-free; native exception text, paths, worksheet names, cell
values, and slide text are not forwarded.

Workbook navigation distinguishes `WORKSHEET_NOT_FOUND` from
`UNSUPPORTED_WORKBOOK_FEATURE`. Presentation navigation distinguishes
`SLIDE_NOT_FOUND` from `UNSUPPORTED_PRESENTATION_FEATURE`. CSV/TSV row,
column, and populated-cell ceilings use `CELL_LIMIT_EXCEEDED`; the same code is
used by the Office/ODF preflight for worksheet/table dimension and populated-cell
ceilings. Presentation
count ceilings use `SLIDE_LIMIT_EXCEEDED`. Other structural or memory ceilings
continue to use `SECURITY_LIMIT_EXCEEDED`.

`getMetadata()` and `getCapabilities()` throw if the view is not mounted.

`clearTemporaryData()` purges regenerable provider caches and removes
unregistered staged-source, paged-text, and CSV/TSV row stores. Registry-aware
cleanup preserves private stores still owned by another live viewer. The same
abandoned-store cleanup runs when a viewer is created after an interrupted
process.

For a native password flow, use the default `passwordPrompt: 'native'`. For a
custom host UI, set `passwordPrompt: 'host'`, handle `onPasswordRequired`, and
submit with `providePassword`. Passwords are limited to 4,096 UTF-16 code units
and are rejected before renderer dispatch when longer. Use the event's current
`requestId`; IDs are bounded as described above and stale request IDs are
rejected. `retryPasswordPrompt()`
re-presents or re-emits the active request after a dismissal.
