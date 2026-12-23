<p align="center">
  <img src="docs/assets/brand/readme-hero.svg" alt="react-native-nitro-file-viewer — offline document, spreadsheet, and presentation viewer for React Native" width="100%" />
</p>

<p align="center">
  <a href="https://github.com/Bowlerr/react-native-nitro-file-viewer/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/Bowlerr/react-native-nitro-file-viewer/actions/workflows/ci.yml/badge.svg" /></a>
  <img alt="Version 1.0.0" src="https://img.shields.io/badge/version-1.0.0-22d3ee" />
  <a href="docs/THIRD_PARTY_NOTICES.md"><img alt="MIT core; bundled native engines under their own licences" src="https://img.shields.io/badge/license-MIT_core_%2B_engine_licences-34d399" /></a>
  <img alt="iOS 15.1 or newer" src="https://img.shields.io/badge/iOS-15.1%2B-0b1020" />
  <img alt="Android API 24 or newer" src="https://img.shields.io/badge/Android-API_24%2B-0b1020" />
  <img alt="React Native New Architecture" src="https://img.shields.io/badge/React_Native-New_Architecture-61dafb" />
</p>

**`react-native-nitro-file-viewer`** is a free, open-source, offline-first document viewer
for React Native. It renders PDFs, text, Markdown, spreadsheets, presentations,
Word-family files, OpenDocument files, and password-protected documents inside
your app through a Nitro View.

The host app supplies a local file. The package does not pick, download,
upload, edit, save, or redirect documents to another app.

> [!IMPORTANT]
> **Status (1.0.0):** PDF, text, Markdown, CSV, TSV, Office, OpenDocument and
> presentation rendering are implemented on iOS and Android. Install the
> [1.0.0 archive](#installation) from GitHub Releases. It includes the
> LibreOffice-based engines. The viewer is unavailable on npm and the
> engines are unavailable separately on Maven Central or CocoaPods. No
> qualified legal review of the package was done; the owner decided on
> 6 December 2026 to release it without one. The physical-device,
> accessibility, performance and hostile-content checks are not complete.
> Read the
> [third-party notices and what an app must carry](docs/THIRD_PARTY_NOTICES.md),
> [format support](docs/FORMAT_SUPPORT.md) and
> [known limitations](docs/KNOWN_LIMITATIONS.md) before adoption.

## Why this package?

- **Offline by design** — remote HTTP and HTTPS sources are rejected.
- **In-app and read-only** — no external viewer hand-off and no editing surface.
- **Native data path** — document pages, cells, slides, and passwords do not
  need to cross the React Native bridge as serialized content.
- **Viewing defaults** — copy and external links are off. The viewer sets
  parser and cache limits and uses native password prompts.
- **One API across document families** — metadata, capabilities, search,
  navigation, zoom, lifecycle events, and typed errors.
- **New Architecture first** — implemented as a Nitro View for iOS and Android.
- **Free and open source** — the package core is MIT licensed; native engine
  components retain their own open-source licence obligations, listed in
  [docs/THIRD_PARTY_NOTICES.md](docs/THIRD_PARTY_NOTICES.md).

## Screenshots

Every screen below comes from the repository example app opening project-owned,
offline fixtures. The Android captures use the API 35 runtime-enabled Release
build; the iOS captures use a Release simulator build.

<table>
  <tr>
    <td align="center"><img src="docs/assets/screenshots/readme/android-docx-search.webp" alt="DOCX search on Android" width="220" /><br /><sub>DOCX · native search</sub></td>
    <td align="center"><img src="docs/assets/screenshots/readme/android-xlsx.webp" alt="XLSX worksheets on Android" width="220" /><br /><sub>XLSX · worksheet navigation</sub></td>
    <td align="center"><img src="docs/assets/screenshots/readme/android-pptx.webp" alt="PPTX slide navigation on Android" width="220" /><br /><sub>PPTX · slides and notes</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/assets/screenshots/readme/android-pdf.webp" alt="PDF navigation, zoom, and search on Android" width="220" /><br /><sub>PDF · zoom, thumbnails, search</sub></td>
    <td align="center"><img src="docs/assets/screenshots/readme/android-encrypted-flow.webp" alt="Encrypted document flow on Android" width="220" /><br /><sub>Encrypted DOCX · password retry</sub></td>
    <td align="center"><img src="docs/assets/screenshots/readme/ios-markdown-light.webp" alt="Markdown in light mode on iOS" width="220" /><br /><sub>iOS · native Markdown · light</sub></td>
  </tr>
  <tr>
    <td></td>
    <td align="center"><img src="docs/assets/screenshots/readme/ios-markdown-dark.webp" alt="Markdown in dark mode on iOS" width="220" /><br /><sub>iOS · native Markdown · dark</sub></td>
    <td></td>
  </tr>
</table>

High-resolution source captures and their provenance are in
[docs/assets/screenshots](docs/assets/screenshots/README.md).

## Supported formats

The public API recognizes 17 resolved formats. Capability flags from `onReady`
remain authoritative because native engine availability and document policy
can change what a particular file supports.

| Family         | Extensions                               | Renderer availability                                                  |
| -------------- | ---------------------------------------- | ---------------------------------------------------------------------- |
| PDF            | `.pdf`                                   | Built in on iOS and Android                                            |
| Documents      | `.doc`, `.docx`, `.odt`                  | Embedded LibreOfficeKit engine; unavailable in Lite mode               |
| Rich text      | `.rtf`                                   | Full iOS uses the registered Writer/Office provider; attributed-text fallback only when unavailable and never after a provider error; automatic LibreOfficeKit runtime on Android |
| Plain text     | `.txt`                                   | Built in; configurable encodings, wrapping, scaling, and virtual pages |
| Markdown       | `.md`, `.markdown`                       | Built in; local inert rendering, no remote image loading               |
| Spreadsheets   | `.xls`, `.xlsx`, `.ods`                  | Embedded LibreOfficeKit engine; unavailable in Lite mode               |
| Delimited data | `.csv`, `.tsv`                           | Built in; streaming, virtualized native grid                           |
| Presentations  | `.ppt`, `.pptx`, `.pps`, `.ppsx`, `.odp` | Embedded LibreOfficeKit engine; unavailable in Lite mode               |

On an iPhone 12, the 1.0.0 Office engine displayed Chinese text as empty
boxes. The same slide rendered correctly on a OnePlus 12. See the
[phone checks and known limitations](docs/KNOWN_LIMITATIONS.md) and the
[detailed format and encryption matrix](docs/FORMAT_SUPPORT.md) for
platform evidence, password variants, and known fidelity limits. Standalone
images, arbitrary HTML/SVG, archives, audio, and video are intentionally out of
scope.

## Requirements

- React Native `>=0.82.1 <0.88.0` with the New Architecture enabled
- iOS 15.1 or newer (arm64 device or arm64 Simulator for the bundled engine)
- Android API 24 or newer
- `react-native-nitro-modules` exactly `0.37.1`
- A native rebuild after installation; Nitro modules do not run in Expo Go
- About 880 MB of download for the release archive, which carries the
  document engines for both platforms

These are declared requirements. The full React Native and device matrix
has not been tested with 1.0.0. The 1.0.1 candidate uses the same Nitro
Modules version as the 1.0.0 release archive.

## Installation

The 1.0.1 npm and Yarn package is in preparation. Android requires two
Maven Central artifacts and iOS requires a hosted runtime ZIP. Until these
are available, use the complete 1.0.0 archive below.

In the 1.0.1 candidate on Android, navigating to a hidden XLSX sheet can
stop the Office renderer. For PPTX, PPSX and ODP files protected with
Unicode passwords, tests could not confirm that slides finished drawing
after search. See [Android limitations](docs/KNOWN_LIMITATIONS.md#android-limitations-in-101).

<details>
<summary>1.0.1 candidate only — planned iOS setup</summary>

[CocoaPods Trunk is read-only](https://blog.cocoapods.org/Future-of-Xcodeproj/).
The npm package includes the runtime podspec. For a standard React Native
app, add this declaration inside the app target in `ios/Podfile` before
`use_native_modules!` and run `pod install`. Adjust the path if your
workspace hoists `node_modules`.

```ruby
pod 'NitroFileViewerLibreOfficeRuntime',
    :podspec => '../node_modules/react-native-nitro-file-viewer/third_party/libreoffice/NitroFileViewerLibreOfficeRuntime.podspec'
```

CocoaPods downloads the ZIP at build setup and checks its SHA-256. Skip
this declaration for the embedded 1.0.0 archive and for Lite builds.

</details>

Version 1.0.0 is installed from the archive attached to the
[v1.0.0 release](https://github.com/Bowlerr/react-native-nitro-file-viewer/releases/tag/v1.0.0).
It is not on the npm registry, so `npm install react-native-nitro-file-viewer`
does not install it.

1. Download the [viewer package](https://github.com/Bowlerr/react-native-nitro-file-viewer/releases/download/v1.0.0/react-native-nitro-file-viewer-1.0.0.tgz)
   and [SHA256SUMS.txt](https://github.com/Bowlerr/react-native-nitro-file-viewer/releases/download/v1.0.0/SHA256SUMS.txt)
   into your app directory, or run this GitHub CLI command there.

   ```sh
   gh release download v1.0.0 --repo Bowlerr/react-native-nitro-file-viewer \
     --pattern 'react-native-nitro-file-viewer-1.0.0.tgz' --pattern 'SHA256SUMS.txt'
   ```

2. Verify that the check reports `OK` for the viewer package before installing.

   ```sh
   shasum -a 256 -c SHA256SUMS.txt --ignore-missing
   ```

3. Install the file with the exact Nitro Modules version.

   ```sh
   # npm
   npm install --save-exact ./react-native-nitro-file-viewer-1.0.0.tgz react-native-nitro-modules@0.37.1

   # or Yarn Classic (1.x). Newer Yarn versions can run out of memory on this archive.
   yarn add "file:./react-native-nitro-file-viewer-1.0.0.tgz" react-native-nitro-modules@0.37.1
   ```

4. On iOS, install the pods.

   ```sh
   (cd ios && pod install)
   ```

5. On Android, add the one-line guard described under
   [Android application initialization](#android-application-initialization).

6. Rebuild the native app after completing the setup for each target platform.

Before shipping an app that contains the package, read
[what an app must carry](docs/THIRD_PARTY_NOTICES.md) (licence notices and
where the engine source is published) and the
[cryptography and iOS privacy-manifest notes](docs/SECURITY.md#cryptography-export-questions-and-the-ios-privacy-manifest).

> [!NOTE]
> The release archive carries the LibreOffice-based engines inside the
> package, under `native/`; they are not published to Maven Central or
> CocoaPods, and a consumer does not configure an engine path, repository or
> downloader. A build from this repository's source instead expects separate
> engine artifacts that are not published. It builds in
> [Lite mode](#lite-mode); on Android it also needs the Pdfium runtime staged
> locally, as the CI workflow does with
> `.github/scripts/stage-ci-pdfium-runtime.sh`.
> `UNSUPPORTED_FORMAT` applies to an installed app without an available
> renderer, including Lite mode. See the
> [LibreOffice engine guide](docs/LIBREOFFICE_ENGINE.md); the viewer never falls
> back to cloud conversion or another app.

### Lite mode

Both platforms reject Lite mode when a manual Office runtime or explicit
binary runtime is also selected. Remove those overrides before enabling
Lite mode. See the [engine settings](docs/LIBREOFFICE_ENGINE.md#explicit-lite-mode-and-local-overrides).

```properties
# android/gradle.properties
nitroFileViewerLite=true
```

```sh
# iOS: keep this setting consistent whenever Pods are regenerated
NITRO_FILE_VIEWER_LITE=1 pod install
```

Lite mode retains the built-in PDF, text, Markdown, CSV, and TSV renderers and
deterministically reports Office/ODF formats as unavailable.

### Android application initialization

Android PDF parsing runs in a permissionless isolated service. The default
Office engine runs in a separate non-exported, same-UID worker. Android creates
the host `Application` in both service processes, so consumers must guard React
Native and other main-process-only `Application.onCreate()` work. Follow the
[Android process-boundary integration guide](docs/ANDROID_ISOLATION.md) before
shipping. Both services fail immediately with a fixed actionable diagnostic if
the packaged guard helper was not called in their process; the check must still
be placed immediately after `super.onCreate()` so earlier host initialization
cannot fail first:

```kotlin
import com.margelo.nitro.nitrofileviewer.NitroFileViewerAndroid

override fun onCreate() {
  super.onCreate()
  if (NitroFileViewerAndroid.isViewerServiceProcess(this)) return

  // Normal host-process initialization follows.
  loadReactNative(this)
}
```

## Quick start

Your file provider, picker, download manager, encrypted store, or attachment
package obtains the file. Pass the viewer an existing local URI and keep
that file available while the viewer is mounted.

```tsx
import { useRef } from 'react';
import {
  NitroFileViewer,
  type NitroFileViewerRef,
  type ViewerOptions,
} from 'react-native-nitro-file-viewer';

const viewerOptions = {
  passwordPrompt: 'native',
  allowCopy: false,
  allowExternalLinks: false,
  maxFileSizeBytes: 250 * 1024 * 1024,
} satisfies Partial<ViewerOptions>;

export function DocumentScreen({ localUri }: { localUri: string }) {
  const viewerRef = useRef<NitroFileViewerRef>(null);

  return (
    <NitroFileViewer
      ref={viewerRef}
      source={{ uri: localUri, type: 'auto' }}
      options={viewerOptions}
      onReady={({ metadata, capabilities }) => {
        console.log(metadata.format, capabilities.searchable);
      }}
      onError={({ code, message, recoverable }) => {
        console.warn(code, message, recoverable);
      }}
      style={{ flex: 1 }}
    />
  );
}
```

The parent view must give the viewer a non-zero size.

### Source contract

```ts
type FileViewerSource = {
  uri: string;
  type?: SupportedFormat;
  displayName?: string;
  mimeType?: string;
};
```

Accepted URI forms:

- an absolute local path;
- a `file://` URL;
- an Android `content://` URI.

HTTP, HTTPS, NUL-containing paths, and unknown schemes are rejected. Native
signature checks are authoritative even when `type`, `displayName`, or
`mimeType` hints are supplied. Android may stage bounded `content://` streams
in private cache when a seekable source is required. iOS scopes file access to
the active load generation.

## Password-protected documents

The default `passwordPrompt: 'native'` presents a masked native field and keeps
the password out of React state. Dismissing the prompt leaves a recoverable
request that can be shown again:

```ts
viewerRef.current?.retryPasswordPrompt();
```

For a custom host UI, set `passwordPrompt: 'host'`, handle
`onPasswordRequired`, and submit the current request ID:

```ts
viewerRef.current?.providePassword(requestId, password);
viewerRef.current?.cancelPasswordRequest(requestId);
```

A password sent by the host necessarily exists temporarily as a JavaScript
string. Passwords are bounded before native dispatch and are never intended to
be logged or persisted by the package. Encryption availability depends on the
active renderer and algorithm; see [encryption support](docs/ENCRYPTION_SUPPORT.md).

## API at a glance

### Options

Every option is optional at the React component boundary and normalized before
native dispatch.

| Group                  | Options                                                                                              |
| ---------------------- | ---------------------------------------------------------------------------------------------------- |
| Appearance             | `theme`, `initialZoom`, `pdfDisplayMode`, `textScale`, `wrapText`, `showLineNumbers`                 |
| Passwords              | `passwordPrompt`, `maximumPasswordAttemptsPerSession`                                                |
| Policy                 | `allowCopy`, `allowExternalLinks`                                                                    |
| Initial position       | `initialPage`, `initialWorksheet`, `initialSlide`                                                    |
| Text and CSV           | `textEncoding`, `csvDelimiter`, `csvHasHeader`                                                       |
| Security and resources | file, decompression, page, sheet, slide, cell, XML, image, processing, rendering, and cache ceilings |

Important defaults include `theme: 'system'`, `passwordPrompt: 'native'`,
`allowCopy: false`, `allowExternalLinks: false`, a 250 MiB file ceiling, and a
128 MiB cache budget. See [`DEFAULT_VIEWER_OPTIONS`](src/defaults.ts) and the
[complete API reference](docs/API.md) before changing resource limits.

Appearance options update live. Call `reload()` after changing parser, policy,
password-attempt, or cache options for the current source.

### Events

| Area           | Callbacks                                            |
| -------------- | ---------------------------------------------------- |
| Load lifecycle | `onLoadStart`, `onProgress`, `onReady`, `onError`    |
| Passwords      | `onPasswordRequired`, `onPasswordRejected`           |
| Navigation     | `onPageChange`, `onWorksheetChange`, `onSlideChange` |
| Interaction    | `onCellSelect`, `onLinkPress`, `onSearchResult`, `onZoomChange` |

`onReady` returns both metadata and capability flags. Build controls from those
flags instead of guessing from the filename.

### Imperative controls

| Task           | Methods                                                                                    |
| -------------- | ------------------------------------------------------------------------------------------ |
| Search         | `search`, `clearSearch`, `nextSearchResult`, `previousSearchResult`                        |
| Pages and zoom | `goToPage`, `setZoom`, `zoomIn`, `zoomOut`, `resetZoom`                                     |
| Worksheets     | `goToWorksheet`, `goToCell`, `goToRange`                                                   |
| Presentations  | `goToSlide`, `nextSlide`, `previousSlide`, `enterPresentationMode`, `exitPresentationMode` |
| Metadata       | `getMetadata`, `getCapabilities`                                                           |
| Passwords      | `providePassword`, `cancelPasswordRequest`, `retryPasswordPrompt`                          |
| Lifecycle      | `cancel`, `reload`, `clearTemporaryData`                                                   |

Positions for pages and slides are one-based. A worksheet target can be a
zero-based index or its displayed name. Search scopes are `document`,
`worksheet`, `workbook`, and `slides`. Unsupported actions are safe no-ops or
recoverable typed errors depending on the invalid target. The
[API reference](docs/API.md) documents bounds and family-specific behavior.

## Family-specific behavior

- **PDF:** continuous or single-page display, lazy pages and thumbnails,
  outlines, search highlighting, links, selection/copy policy, and zoom.
- **Text and Markdown:** native inert text, search, text scaling, wrapping, and
  encoding controls; large TXT files use disk-backed virtual pages.
- **CSV and TSV:** streaming parser, native virtualized 2D grid, search, cell
  and range navigation, and bounded visible-cell accessibility semantics.
- **Spreadsheets:** native worksheet tabs plus indexed/named worksheet and A1
  cell/range navigation when the LibreOffice provider is available.
- **Presentations:** slide navigation, lazy thumbnails, hidden-slide handling,
  presentation mode, and speaker-notes controls when supported by the provider.

Copy and external links are separate policies. The package never opens an
external document link itself; when enabled, `onLinkPress` reports an allowlisted
URI for the host to validate and handle.

## Security and privacy model

The package is designed for local, read-only viewing, not as a complete
sandbox for hostile files.

- The viewer API provides no downloader, uploader, analytics or cloud
  conversion. The engine libraries contain network code. Device network
  capture is still pending. See
  [Cryptography, export questions and the iOS privacy manifest](docs/SECURITY.md#cryptography-export-questions-and-the-ios-privacy-manifest).
- Remote source URLs are rejected and external document links are inert by
  default.
- JavaScript and native checks limit source size, metadata, passwords,
  queries and navigation. Parser and cache coverage varies by renderer.
- Android PDF work runs under an isolated UID. The Android Office worker is
  killable but shares the host UID and permissions; it is containment, not a
  permission sandbox.
- iOS parser deadlines restore the UI but cannot forcibly preempt a native
  framework call that is already executing.
- The viewer uses app-private storage for staged sources and caches.
  Closing the viewer triggers cleanup. A crash can interrupt it.
- Macros, scripts, external document updates, and network hosts are disabled in
  the pinned engine configuration; physical hostile-content proof
  is still open.

Read the [threat model and controls](docs/SECURITY.md),
[known limitations](docs/KNOWN_LIMITATIONS.md), and
[security reporting policy](SECURITY.md). Never attach a confidential document
or real password to a public issue.

## Performance and accessibility

Rendering, parsing, search, page models, cell models, and slide models stay
native. Large TXT and delimited files use disk-backed stores and bounded visible
caches. PDF and presentation pages and thumbnails load on demand.
Memory-pressure handlers purge regenerable content. Each load captures the
configured limits. A global ceiling for iOS tile memory remains unverified.

The project maintains deterministic performance budgets and physical Android
baseline evidence, but device-specific peak-memory, iOS performance, broad leak,
and hostile-content measurements are still open. See
[performance](docs/PERFORMANCE.md) and [accessibility](docs/ACCESSIBILITY.md) for
the measured evidence and outstanding assistive-technology matrix.
The Office and PDF viewing surfaces have not been verified with assistive
technology on physical devices. An app that has to meet an accessibility
standard should test those surfaces itself.

## Errors and recovery

`onError` receives a stable `code`, content-free `message`, `sessionId`, and
`recoverable` flag. Common codes include:

- source failures: `FILE_NOT_FOUND`, `FILE_ACCESS_DENIED`, `INVALID_SOURCE`;
- format failures: `UNSUPPORTED_FORMAT`, `CORRUPTED_DOCUMENT`;
- password failures: `PASSWORD_REQUIRED`, `PASSWORD_REJECTED`,
  `UNSUPPORTED_ENCRYPTION_ALGORITHM`;
- safety limits: `SECURITY_LIMIT_EXCEEDED`, `PARSING_TIMEOUT`,
  `OUT_OF_MEMORY`;
- navigation limits: `WORKSHEET_NOT_FOUND`, `CELL_LIMIT_EXCEEDED`,
  `SLIDE_NOT_FOUND`.

Recoverable failures can use the relevant password/navigation control or
`reload()`. `clearTemporaryData()` purges regenerable provider caches and
abandoned private stores without deleting a source owned by a live viewer. See
[troubleshooting](docs/TROUBLESHOOTING.md) for build and runtime diagnosis.

## Example app and validation

The [`example`](example) project deliberately has no picker or downloader. It
accepts only a host-supplied local URI and exposes viewer controls for the E2E
fixture matrix.

Follow [Run the example](CONTRIBUTING.md#run-the-example) to generate the
Nitro bindings, set up Lite mode and stage Android Pdfium before building.
The checked-out example uses the workspace source. For Office rendering,
use the [release archive](#installation) in a host app.

The Android Release example removes the normal Internet permission and checks
that boundary in CI. The repository also contains deterministic, CC0,
no-image fixtures and cross-platform E2E flows for built-in, Office,
spreadsheet, presentation, password, search, navigation, lifecycle, and source
integrity behavior.

## Development

```sh
corepack yarn install
corepack yarn verify
corepack yarn test:android
corepack yarn test:android-lint
corepack yarn test:ios-native
corepack yarn test:libreoffice-tooling
corepack yarn evidence:dependency-audit --output-dir .artifacts/dependency-audit
corepack yarn sbom
```

`corepack yarn verify` covers types, lint, unit tests, fixture integrity, E2E
tooling, the native LibreOffice bridge/tooling, generated output, and the npm
package boundary. Native or Nitro-spec changes require a rebuilt example app.

Read [CONTRIBUTING.md](CONTRIBUTING.md) for toolchain setup, validation scopes,
fixture rules, and pull-request expectations.

## Documentation

- [Documentation index](docs/README.md)
- [Public API](docs/API.md)
- [Format support](docs/FORMAT_SUPPORT.md)
- [Rendering fidelity](docs/RENDERING_FIDELITY.md)
- [Encryption support](docs/ENCRYPTION_SUPPORT.md)
- [Security model](docs/SECURITY.md)
- [Performance](docs/PERFORMANCE.md)
- [Accessibility](docs/ACCESSIBILITY.md)
- [Troubleshooting](docs/TROUBLESHOOTING.md)
- [Migration guide](docs/MIGRATION.md)
- [Software bill of materials](docs/SBOM.md)
- [Third-party notices and what an app must carry](docs/THIRD_PARTY_NOTICES.md)
- [Source that corresponds to the embedded engines](third_party/libreoffice/SOURCE_CORRESPONDENCE.md)

## Project status and roadmap

The [v1.0.0 release](https://github.com/Bowlerr/react-native-nitro-file-viewer/releases/tag/v1.0.0)
includes the viewer package, checksums and a separate
[corresponding source archive](https://github.com/Bowlerr/react-native-nitro-file-viewer/releases/download/v1.0.0/nitro-file-viewer-1.0.0-corresponding-source.tar)
for the engines and their dependencies. All three downloads are public.

The [1.0.0 phone checks](docs/KNOWN_LIMITATIONS.md) covered opening every
fixture format on two phones. Broader device, accessibility, performance,
memory leak, hostile-content and network-capture checks remain incomplete.
The 1.0.0 release assets are unsigned.

## Community and support

- Read [SUPPORT.md](SUPPORT.md) before opening a question or bug.
- Report reproducible defects through
  [GitHub Issues](https://github.com/Bowlerr/react-native-nitro-file-viewer/issues).
- Discuss usage and ideas in
  [GitHub Discussions](https://github.com/Bowlerr/react-native-nitro-file-viewer/discussions).
- Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md).
- All participation follows the [Code of Conduct](CODE_OF_CONDUCT.md).

## Licence

The package core is available under the [MIT License](LICENSE). Android's
pinned CommonMark parser is BSD-2-Clause. The Android PDF runtime is assembled
from the MIT-licensed `bblanchon/pdfium-binaries` distribution and retains
PDFium's BSD-3-Clause, Apache-2.0, and other permissive third-party notices
inside the resolved AAR and Android assets. The LibreOffice/Collabora engine
and the libraries, fonts and data built into it keep their own licences:
mainly the Mozilla Public License 2.0, with Mozilla Public License 1.1,
Apache-2.0, BSD, MIT, SIL Open Font License and other permissive terms.
Nothing that is only under the GNU GPL or LGPL ships. An app that contains the
engines is therefore not "MIT-only": it must carry the notices and tell its
users where the engine source can be obtained.
[docs/THIRD_PARTY_NOTICES.md](docs/THIRD_PARTY_NOTICES.md) lists every
component and what an app must do. That document is an engineering record.
No qualified legal review of this package was done; the owner decided on
6 December 2026 to release it without one.

The engine is a modified build of the Collabora Online / LibreOffice core.
LibreOffice, The Document Foundation and Collabora are names and marks of
their respective owners; this package is not affiliated with, endorsed by or
supported by them.

"Nitro" in the package name refers to Nitro Modules, the framework for React
Native by Margelo that the package is built on. The package is not
affiliated with, endorsed by or connected to Nitro Software, the publisher
of the Nitro PDF products, or Margelo. NITRO is a trademark of its owner in
the field of PDF software.
