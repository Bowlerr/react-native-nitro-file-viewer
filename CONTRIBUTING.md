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

The example uses the local workspace. Install the dependencies and generate
Nitro code as above. Run the commands below from the repository root.
For a fresh checkout, use Lite mode for PDF, text, Markdown, CSV and TSV.
The separate Office runtimes expected by the source build are unpublished.
To try Office formats, install the [1.0.0 archive](README.md#installation)
in a host app.

Start Metro in one terminal and leave it running.

```sh
corepack yarn example start
```

In another terminal, follow the steps for your platform.

### iOS

Keep the Lite setting exported when running the CLI because it can
automatically reinstall Pods. Unset any local Office runtime override first.

```sh
unset NITRO_FILE_VIEWER_LIBREOFFICE_IOS_RUNTIME_DIR NITRO_FILE_VIEWER_USE_BINARY_RUNTIME
unset NFV_IOS_STAGED_RUNTIME_POD_PATH
export NITRO_FILE_VIEWER_LITE=1
(cd example && bundle install && bundle exec pod install --project-directory=ios)
corepack yarn example ios
```

For Xcode, open `example/ios/NitroFileViewerExample.xcworkspace` after
installing Pods.

### Android

Remove any [Office runtime overrides](docs/LIBREOFFICE_ENGINE.md#explicit-lite-mode-and-local-overrides).
Lite mode still needs Pdfium. The [CI staging script](.github/scripts/stage-ci-pdfium-runtime.sh)
downloads the pinned upstream inputs, verifies them and builds a local
Maven repository. It requires the GitHub CLI with attestation support,
an Android NDK with `llvm-readelf`, and two new absolute output paths.

```sh
mkdir -p .tmp
stage=$(mktemp -d "$PWD/.tmp/pdfium.XXXXXX")
.github/scripts/stage-ci-pdfium-runtime.sh "$stage/inputs" "$stage/maven"
export ORG_GRADLE_PROJECT_nitroFileViewerLite=true
export ORG_GRADLE_PROJECT_nitroFileViewerLocalNativeRuntimeRepository="$stage/maven"
corepack yarn example android
```

Keep the staged directory and both Gradle properties available for subsequent
builds. If using Android Studio, supply the same properties to the Gradle
build and open `example/android`.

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

## Reproducing the 1.0.1 package candidate

Use a clean macOS checkout with Python 3, the toolchain above and Android
NDK 27.1.12297006. Set `ANDROID_NDK_ROOT` to that NDK. Use the original
[1.0.0 release tarball and corresponding source](https://github.com/Bowlerr/react-native-nitro-file-viewer/releases/tag/v1.0.0).
Set `VIEWER_TGZ` to the tarball path and `FONT_ZIP` to
`dependencies/Open_Sans.zip` from the extracted corresponding source.

For iOS, use Xcode 27.2 with the 27.2 SDKs. Prepare the arm64 device and
Simulator builds described in the [engine source record](third_party/libreoffice/SOURCE_CORRESPONDENCE.md)
through the 1.0.0 patch series. Keep the generated headers and unpacked
build dependencies. Set `DEVICE_SOURCE` and `SIMULATOR_SOURCE` to the two
`engine` directories and `DEVICE_BUILD` and `SIMULATOR_BUILD` to the
respective directories containing `config_host` and `workdir`. For an
in-tree build, the source and build directories are the same. Leave the
1.0.1 patch unapplied. The rebuild script applies it to temporary copies.

```sh
corepack yarn install --immutable
corepack yarn verify
work=$(mktemp -d)
tar -xzf "$VIEWER_TGZ" -C "$work" package/native/ios/libreoffice
python3 scripts/rebuild-ios-worksheet-runtime.py \
  --device-source "$DEVICE_SOURCE" --device-build "$DEVICE_BUILD" \
  --simulator-source "$SIMULATOR_SOURCE" --simulator-build "$SIMULATOR_BUILD" \
  --framework "$work/package/native/ios/libreoffice/NitroFileViewerLibreOfficeRuntime.xcframework" \
  --output "$work/ios-rebuild"
python3 scripts/stage-registry-runtimes.py "$VIEWER_TGZ" "$FONT_ZIP" "$work/stage" \
  --ios-rebuild "$work/ios-rebuild"
npm pack --ignore-scripts --pack-destination "$work/stage"
SOURCE_DATE_EPOCH=$(git show -s --format=%ct HEAD) \
  node scripts/generate-sbom.mjs --output "$work/stage/react-native-nitro-file-viewer-1.0.1.cdx.json"
```

The staging script verifies the 1.0.0 input, updates the four Android font
records to match the shipped files, and creates a Maven AAR and a CocoaPods
ZIP with both rebuilt iOS slices. It checks their digests against
`third_party/libreoffice/runtime-artifacts.env`. The package version is 1.0.1.
The rebuild must reproduce both original Calc objects for each platform
and restore each original archive byte for byte in the reversal check.
The ZIP includes the source patch in the bundle's notices. The old binding
under `base-1.0.0/` and the input inventories are historical records.
The npm package includes the exact podspec used for staging. Its ZIP
URL is a proposed location for a future release. Staging never uploads
files. Use the [1.0.1 Podfile declaration](README.md#installation) for
public resolution after hosting the ZIP. The local path override below
is for testing the extracted runtime before hosting.

For a full local build, stage the pinned Pdfium dependency separately with
`.github/scripts/stage-ci-pdfium-runtime.sh` into two new absolute directories
for the upstream inputs and Maven output. Copy its
`io/github/bowlerr/nitro-file-viewer-pdfium-runtime` subtree into the same
location under `$work/stage/maven`. Use that Maven root for the example's
`nitroFileViewerLocalNativeRuntimeRepository` Gradle property. Extract the
staged iOS ZIP into a new directory beside a copy of the generated podspec
and set `NFV_IOS_STAGED_RUNTIME_POD_PATH` to that directory for the example
Podfile.

Test the same viewer tarball in standalone npm and Yarn apps with Nitro
Modules 0.37.1. Use the `node-modules` linker for Yarn. Check that each
platform autolinks the installed package, then build without Lite mode.
For the offline inventory check, move `$work/stage/native` outside the
stage directory after verifying the extracted inputs. Supply the expected
npm tarball SHA-256 from the independent package build when checking the
stage with `scripts/verify-registry-runtimes.py` or `scripts/verify-split-notices.py`.
Set `NFV_EXPECTED_NPM_SHA256` to that value before running either check.
Repeat without staging overrides after the native dependencies are public
and before publishing the JavaScript package.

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
- Update the API, format, security and limitations documents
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
