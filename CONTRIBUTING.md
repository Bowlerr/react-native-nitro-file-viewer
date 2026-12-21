# Contributing to react-native-nitro-file-viewer

Thank you for helping improve this package. Contributions to code,
documentation, fixtures, tests, accessibility, security hardening, and platform
evidence are welcome.

By participating, you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).
For sensitive findings, stop here and use the private process in
[SECURITY.md](SECURITY.md); do not open a public issue.

## Before you begin

- Search existing issues and discussions.
- Use a discussion for support, design exploration, or a broad feature idea.
- Open an issue before a large API, renderer, dependency, or architecture
  change so the scope can be agreed first.
- Keep pull requests focused. Unrelated cleanup makes native security and
  lifecycle changes harder to review.

## Repository layout

| Path               | Purpose                                                    |
| ------------------ | ---------------------------------------------------------- |
| `src/`             | Public React/TypeScript API and Nitro specification        |
| `ios/`             | Swift/Objective-C++ viewer implementation and native tests |
| `android/`         | Kotlin/C++ viewer implementation and native tests          |
| `cpp/`             | Shared native bridges and preflight logic                  |
| `example/`         | React Native New Architecture example and test host        |
| `fixtures/office/` | Deterministic CC0, no-image fixture corpus                 |
| `.maestro/`        | Android and shared UI-flow definitions                     |
| `scripts/`         | Build, evidence, fixture, E2E, SBOM, and package gates     |
| `docs/`            | API, security, architecture, and release evidence          |

## Toolchain

Use the versions pinned by the repository where available:

- Node.js from [`.nvmrc`](.nvmrc)
- Yarn through Corepack (`packageManager` in `package.json`)
- React Native New Architecture enabled
- Xcode and CocoaPods/Bundler for iOS work
- JDK 17 for core `test:unit` and `verify` checks, with `JAVA_HOME` pointing
  to the JDK and `javac`/`java` available under its `bin` directory
- Configured Android SDK/NDK for Android work

Pure-Java helper regressions compile and run on the host JDK; they do not
require the Android SDK/NDK. Missing or invalid Java tooling fails these
required checks rather than skipping them. One unit test,
`tests/android_sheet_world_precision.test.mjs`, also needs an `org.json` jar
that is not in the repository: set `NFV_ANDROID_WORLD_JSON_JAR` to its path to
run it. It is skipped, with that reason, when the variable is unset. Two tests
in `tests/decrypted_office_limits.test.mjs` read the patched engine sources
and are skipped when there is no engine checkout under `.engine/`.

Install dependencies from the repository root:

```sh
corepack enable
corepack yarn install
```

This is a Yarn workspace. Do not generate an npm lockfile.

## Generated Nitro code

Run Nitrogen when a `*.nitro.ts` contract changes or on the first native build:

```sh
corepack yarn nitrogen
```

Generated output is validated by the normal verification suite. Review it as
carefully as handwritten bridge code.

## Run the example

The example consumes the local workspace package. JavaScript changes can
refresh through Metro; native and Nitro-contract changes require a rebuild.

```sh
corepack yarn example start
corepack yarn example ios
corepack yarn example android
```

Open `example/ios/NitroFileViewerExample.xcworkspace` in Xcode after installing
pods. Open `example/android` in Android Studio for Android native work.

A build from this repository does not include the Office engine: the separate
engine artifacts it would resolve are not published. Build the example in
Lite mode (`NITRO_FILE_VIEWER_LITE=1 pod install` on iOS,
`nitroFileViewerLite=true` in `example/android/gradle.properties` on Android),
which keeps PDF, text, Markdown, CSV and TSV. On Android, also stage the
pinned Pdfium runtime into a local Maven folder and pass it with the
`nitroFileViewerLocalNativeRuntimeRepository` Gradle property; the
`build-android` job in [`.github/workflows/ci.yml`](.github/workflows/ci.yml)
shows the exact steps. To try Office formats, install the
[1.0.0 release archive](README.md#installation) into an app instead.

The example intentionally has no downloader or picker. Supply a local path,
`file://` URL, or Android `content://` URI. Never add network fetching to make a
fixture test pass.

## Validation

Run the repository gate before submitting:

```sh
corepack yarn verify
```

That command runs TypeScript, ESLint, JavaScript unit tests, fixture integrity,
E2E-tooling checks, the shared native bridge/tooling tests, and npm-package
boundary validation.

Run the platform scopes affected by your change:

```sh
corepack yarn test:android
corepack yarn test:android-lint
corepack yarn test:ios-native
corepack yarn test:libreoffice-bridge
corepack yarn test:libreoffice-tooling
```

Use the documented scripts under `scripts/e2e/` for device evidence. Report the
exact build configuration, OS/API level, device or simulator identity, flow
count, and fixture-integrity result. A simulator pass must not be described as
physical-device evidence.

## Fixtures and screenshots

- Use synthetic or project-owned content only. Never commit a customer,
  employer, or otherwise confidential document.
- Add every fixture through the manifest and integrity workflow in
  `fixtures/office`.
- Keep fixtures deterministic, minimal, and free of remote resources.
- Do not commit a real password. Fixture passwords are public test data and
  must be documented as such.
- Public screenshots must not contain personal paths, notifications,
  credentials, tokens, or third-party copyrighted documents.
- Keep high-resolution screenshot masters under
  `docs/assets/screenshots/original` and optimized README variants under
  `docs/assets/screenshots/readme`. These assets are intentionally excluded
  from the npm package.

## Code expectations

- Preserve the local-only, read-only source contract.
- Treat renderer input as untrusted and keep work bounded by the public options
  snapshot.
- Keep errors typed, deterministic, and free of source content, paths, native
  exception text, passwords, cell values, and slide text.
- Bind asynchronous work and callbacks to a viewer session/load generation.
- Close native sessions, release security-scoped access, and remove temporary
  sources on every success, error, cancel, replacement, and destruction path.
- Build UI controls from native capability flags, not from filename guesses.
- Add regression coverage for behavior changes on every affected platform.
- Update the API, format, security, limitation, and release-readiness documents
  when a contract or evidence statement changes.

## Commit and pull-request guidance

- Write a concise, imperative commit subject.
- Explain the user-visible behavior and the security/lifecycle impact.
- Include the commands you ran and their outcomes.
- Link the issue or discussion when one exists.
- Attach only scrubbed logs and synthetic fixtures.
- Call out generated code, new dependencies, binary/runtime changes, licensing
  obligations, and package-size changes explicitly.
- Complete the pull-request template and keep all applicable checklist items
  honest; an unchecked release gate is useful information.

Maintainers may ask to split a pull request when independent changes require
different reviewers or evidence.

## Documentation-only changes

Documentation changes still need:

```sh
corepack yarn lint
corepack yarn test:package
git diff --check
```

Verify every relative link and inspect rendered assets at their intended GitHub
size.

## Licence

Contributions to the package's own code use the [MIT License](LICENSE).
Upstream files retain their own terms. For example, the
[LibreOffice patches](third_party/libreoffice/README.md) use MPL-2.0.
Do not add third-party code, fonts,
documents, or binary runtimes without compatible licensing, required notices,
and source-availability documentation.
