# Repository content policy

This file defines the public Git, npm, and local-only boundaries for Nitro File
Viewer. A path not covered by the public allowlist must remain untracked until a
maintainer deliberately classifies it.

## Public Git allowlist

The repository may track these root files:

- `.editorconfig`, `.gitattributes`, `.gitignore`, `.nvmrc`, `.watchmanconfig`,
  `.yarnrc.yml`;
- `CHANGELOG.md`, `CODE_OF_CONDUCT.md`, `CONTRIBUTING.md`, `LICENSE`,
  `README.md`, `SECURITY.md`, `SUPPORT.md`;
- `NitroFileViewer.podspec`, `babel.config.js`, `eslint.config.mjs`,
  `nitro.json`, `package.json`, `react-native.config.js`,
  `tsconfig.build.json`, `tsconfig.json`, `turbo.json`, and `yarn.lock`.

The repository may track source beneath these roots:

- `.github/`: issue and pull-request templates, reusable actions, CI policy
  data, workflows, draft release notes, and this policy;
- `.maestro/`: deterministic E2E source only;
- `.yarn/`: only the entries explicitly unignored by `.gitignore`;
- `android/`, `cpp/`, `ios/`, and `src/`: package implementation and native
  integration source;
- `example/`: example source and dependency locks, excluding generated builds,
  caches, Pods, and workspaces;
- `fixtures/`: compact inputs required by deterministic tests or documented
  examples, with hashes in `fixtures/office/manifest.json`;
- `tests/`: reproducible tests and compact checked-in corpora;
- `tools/`: native build helpers, source policies and their tests;
- `scripts/`: reusable build, fixture, test, audit, packaging, and release
  maintenance tooling; candidate-specific sealers and local run wrappers are
  not allowed;
- `third_party/`: licence text, immutable source/toolchain pins, patch sources,
  patch manifests, and corresponding-source instructions;
- `docs/`: maintainable consumer, architecture, security, legal, performance,
  and release-status documentation plus selected assets under `docs/assets/`.

Generated output, retained evidence, recordings, machine state, and signing
material are never admitted through one of these directory names.

## npm allowlist

For a source checkout, `package.json`'s `files` array defines the core package
allowlist. `scripts/verify-package-boundary.mjs` and
`tests/package_boundary.test.mjs` enforce the allowed top-level surface,
required runtime files, excluded repository-only areas, file-count and size
ceilings, safe regular-file shape, and sensitive-content checks.

The core package excludes `.github/`, `.maestro/`, `example/`,
`fixtures/`, `tests/`, `scripts/repository/`, `docs/assets/`, release
administration, native producer tooling, binaries, evidence, and local state.
Only the native inventory and Nitro preparation helpers ship from `scripts/`.
Keep engine patches, their checksum manifests and Simulator build inputs in
the checkout and corresponding source. The core package retains runtime
pins, notices and source correspondence documentation.

The [1.0.0 release archive](../README.md#installation) is distributed through
GitHub Releases. It includes engine binaries and resources under `native/`.
See [third-party notices](../docs/THIRD_PARTY_NOTICES.md) for that archive's
inventory and corresponding source.

## Local-only allowlist

The following classes must remain ignored and untracked:

- `.artifacts/`, `.engine/` and local workspace instructions;
- `.argent/`, recordings, temporary screenshots, device identifiers, and
  connection details;
- `node_modules/`, `lib/`, `nitrogen/`, native build directories, Gradle and
  Kotlin caches, DerivedData, Pods, generated `*.xcworkspace`, archives,
  results, and symbol bundles;
- logs, traces, profiles, crash dumps, temporary directories, and generated
  release packets;
- local environment overrides, credentials, private keys, signing certificates,
  keystores, provisioning profiles, and production signatures.

The tracked `example/ios/.xcode.env` contains portable Node setup. The
`third_party/` files ending in `.env` record public build pins. Keep
machine-specific values out of those files.

`.gitignore` is the executable local-only boundary. Uncertain material is moved
to `.artifacts/repository-hygiene/` for review instead of being deleted.

## Review rule

Use explicit path lists for staging; never use `git add .`. Before each commit,
inspect the diff and scan it for generated output, secrets, private absolute
paths, device identifiers, local network addresses, and unexpected binaries.
