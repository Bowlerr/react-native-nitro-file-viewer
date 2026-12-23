# Changelog

All notable changes to react-native-nitro-file-viewer are documented in this
file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### 1.0.1 candidate

- Prepare a small npm package for npm and Yarn consumers. The native builds
  resolve the Office runtimes through CocoaPods and Maven, with a separate
  Maven dependency for Android Pdfium. These packages are not published yet.
- Use the same Nitro Modules and Nitrogen version (`0.37.1`) as the 1.0.0
  archive. The viewer API and Android engine binaries are unchanged.
- Allow explicit read-only navigation to hidden worksheets on iOS, including
  returning to the original visible sheet. The iOS device and Simulator
  libraries include the additional Calc patch in the source notice.
- Restore the iOS viewport's rendered accessibility label when scrolling
  interrupts the first tile notification and the visible content has painted.

### Known Android limitations in 1.0.1

- Explicit navigation to a hidden XLSX worksheet can stop the Office renderer.
- Android checks for PPTX, PPSX and ODP files protected with Unicode passwords
  timed out while verifying slide rendering after search. All three files
  opened and returned a search result.

Fixes are targeted for 1.0.2. See the
[Android guidance](docs/KNOWN_LIMITATIONS.md#android-limitations-in-101).

## [1.0.0] - 2026-12-09

First release. It is distributed as a release archive (`.tgz`) attached to the
[GitHub release](https://github.com/Bowlerr/react-native-nitro-file-viewer/releases/tag/v1.0.0),
with the LibreOffice-based engines embedded. It is not published to the npm
registry, and the engine runtimes are not published to Maven Central or
CocoaPods.

### Added

- Built-in iOS and Android viewers for PDF, text, Markdown, CSV, and TSV.
- LibreOfficeKit-based rendering for Word-family, spreadsheet, presentation,
  OpenDocument, and rich-text files.
- Native and host-controlled password flows, typed lifecycle events,
  capability-driven controls, search, navigation, zoom, and cleanup methods.
- Fixture, native-unit, package-boundary, security-tooling, and mobile
  end-to-end test suites.
- Documentation index, support and security policies, and issue and
  pull-request templates.

### Security

- Local-only sources: remote HTTP and HTTPS sources are rejected.
- Configurable parser and resource limits, external links inert by default,
  Android PDF isolation, a separate Android Office worker sharing the app UID, and
  generation-owned temporary data.

### Licensing

- The package's own code is MIT-licensed. The embedded engines keep their own
  licences; [docs/THIRD_PARTY_NOTICES.md](docs/THIRD_PARTY_NOTICES.md) lists
  every component, what an app that ships them must carry, and where the
  corresponding engine source is published.

### Known limitations

- On 21 December 2026 all fixture formats opened on an iPhone 12 and a
  OnePlus 12. The Office engine drew Chinese text as empty boxes on the
  iPhone. The same slide rendered correctly on the OnePlus. Japanese and
  Korean were not checked.
- Physical-device, accessibility, performance, and hostile-content checks are
  incomplete. See [known limitations](docs/KNOWN_LIMITATIONS.md).

[Unreleased]: https://github.com/Bowlerr/react-native-nitro-file-viewer/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/Bowlerr/react-native-nitro-file-viewer/releases/tag/v1.0.0
