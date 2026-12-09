# react-native-nitro-file-viewer documentation

This index separates consumer API guidance, platform integration, architecture,
security evidence, and release status. The root [README](../README.md) is the
recommended starting point.

## Use the package

- [Public API](API.md) — sources, options, events, capabilities, errors, and
  imperative methods.
- [Format support](FORMAT_SUPPORT.md) — per-platform format, renderer, password,
  and device evidence.
- [Encryption support](ENCRYPTION_SUPPORT.md) — supported password containers,
  native/host flows, and algorithm limits.
- [Rendering fidelity](RENDERING_FIDELITY.md) — expected behavior by document
  family.
- [Accessibility](ACCESSIBILITY.md) — current semantics and open assistive-
  technology validation.
- [Performance](PERFORMANCE.md) — budgets, measurement method, and evidence.
- [Known limitations](KNOWN_LIMITATIONS.md) — unsupported behavior and open
  platform gaps.
- [Troubleshooting](TROUBLESHOOTING.md) — installation, build, runtime, and
  renderer diagnosis.
- [Migration guide](MIGRATION.md) — contract changes during pre-release work.

## Integrate native renderers

- [LibreOffice engine](LIBREOFFICE_ENGINE.md) — pinned optional runtime,
  integration, hardening, licensing, and artifact expectations.
- [Renderer providers](RENDERER_PROVIDERS.md) — native provider contract and
  lifecycle.
- [Android isolation](ANDROID_ISOLATION.md) — PDF/Office process boundaries and
  required host `Application` guard.
- [Android Office containment assessment](ANDROID_OFFICE_CONTAINMENT_ASSESSMENT.md)
  — same-UID threat model, implemented controls, residual risk, and the required
  release decision.
- [iOS watchdog](IOS_WATCHDOG.md) — parser deadline and concurrency behavior.

## Security and supply chain

- [Security model](SECURITY.md) — threat model, source handling, parser limits,
  passwords, links, temporary data, and native boundaries.
- [Dependency security](DEPENDENCY_SECURITY.md) — reviewed dependency evidence
  workflow.
- [Fuzzing](FUZZING.md) — detector mutation/fuzz scopes and remaining engine
  coverage.
- [SBOM](SBOM.md) — package and optional-runtime software bills of materials.
- [Third-party notices](THIRD_PARTY_NOTICES.md) — every bundled component, its
  licence, and what an app that contains the engines must carry and show.
- [Native runtime legal review](LEGAL_REVIEW.md) — exact source/binary evidence,
  unresolved obligations, sign-off fields, and publication hold.
- [Android runtime security evidence](ANDROID_RUNTIME_SECURITY_EVIDENCE.md) —
  process, network, log, crash, and package observations.
- [iOS runtime security evidence](IOS_RUNTIME_SECURITY_EVIDENCE.md) — physical-
  device crash snapshots, device-log scanning, secret sentinels, and exact-app
  identity.
- [Private vulnerability reporting](../SECURITY.md) — public repository policy.

## Decisions and release evidence

- [Release readiness](RELEASE_READINESS.md) — current gates and production
  claim boundary.
- [1.0 release report](https://github.com/Bowlerr/react-native-nitro-file-viewer/blob/HEAD/docs/RELEASE_REPORT.md) — repository-only artifact inventory, retained
  evidence, release holds, and approval-gated publication commands.
- [1.0.0-rc.1 draft release notes](RELEASE_NOTES_1.0.0_RC1.md) — proposed
  candidate announcement with an explicit hold until all gates pass.
- [SDK comparison](SDK_COMPARISON.md) — renderer alternatives and trade-offs.
- [ADR 0001: rendering engine](adr/0001-rendering-engine.md)
- [ADR 0002: Android Office process boundary](adr/0002-android-office-process-boundary.md)
- [ADR 0003: Android Pdfium runtime](adr/0003-android-pdfium-runtime.md)
- [ADR 0004: default LibreOffice runtime distribution](adr/0004-default-libreoffice-runtime-distribution.md)

## Repository presentation assets

- [Brand assets](assets/brand/README.md) — original mark, lockups, hero, palette,
  and GitHub social preview.
- [Screenshot assets](assets/screenshots/README.md) — capture provenance,
  high-resolution masters, and optimized README variants.

The media under `docs/assets` and complete historical guides below are excluded
from npm; the implementation and compact consumer guides remain included.

## Complete historical guides (repository only)

- [Complete fuzzing history](FUZZING_FULL.md)
- [Complete performance history](PERFORMANCE_FULL.md)
- [Complete engine/build-support guide](LIBREOFFICE_ENGINE_FULL.md)
