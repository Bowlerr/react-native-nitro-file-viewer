# Changelog

All notable changes to react-native-nitro-file-viewer are documented in this
file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

Nothing yet.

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
- Bounded parser and resource budgets, external links inert by default,
  Android PDF isolation, Android Office worker containment, and
  generation-owned temporary data.

### Licensing

- The package's own code is MIT-licensed. The embedded engines keep their own
  licences; [docs/THIRD_PARTY_NOTICES.md](docs/THIRD_PARTY_NOTICES.md) lists
  every component, what an app that ships them must carry, and where the
  corresponding engine source is published.

### Known limitations

- On iOS devices, Chinese text drawn by the LibreOffice-based engine appears
  as empty boxes; Japanese and Korean are likely affected too. Android is not
  affected. Found on 21 December 2026, after the archive was built.
- Physical-device, accessibility, performance, and hostile-content checks are
  not complete. See [docs/KNOWN_LIMITATIONS.md](docs/KNOWN_LIMITATIONS.md) and
  [docs/RELEASE_READINESS.md](docs/RELEASE_READINESS.md).

[Unreleased]: https://github.com/Bowlerr/react-native-nitro-file-viewer/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/Bowlerr/react-native-nitro-file-viewer/releases/tag/v1.0.0
