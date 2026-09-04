# Nitro File Viewer 1.0 release readiness

Status: **HOLD**

Candidate: `1.0.0-rc.1`

Gate summary: **8 PASS / 30 PARTIAL / 4 OPEN (34 blockers)**

Last reconciled: 2026-09-04

This is the authoritative 42-gate checklist. Detailed logs, raw captures,
historical inventories, and immutable candidate manifests remain under the
ignored `.artifacts/` tree. The current-candidate summary is in
[`RELEASE_REPORT.md`](RELEASE_REPORT.md). Historical Candidate P and Candidate
K evidence remains immutable; neither candidate is relabelled as the fresh
r27b runtime.

## Frozen current identity

| Artifact | Bytes | SHA-256 |
| --- | ---: | --- |
| npm package, 354 files | 522,312 | `d028d1216794ac8b99716a9acb7f85698059a2e989a0d17fa6164982faa0b22e` |
| Core CycloneDX SBOM | 10,892 | `ef54b7cf11b4c9a0a8db7033be75127958ddb26b6e166373f0b08a2f1abc8bb0` |
| Android LibreOffice AAR, four ABIs | 444,325,056 | `5f1b5e4c23473ec691b25475e772f70bb3b18f10d0fad63cefaefa76d5c68694` |
| Android Pdfium AAR | 12,448,019 | `24539184a898162e50f0f2b5f433b1a5ba43ad4f2a0c76924d01a0571356f625` |
| iOS LibreOffice runtime archive | 244,179,247 | `7315a74dd013ae417ef050494944a5afbb45d37f3365253036d3a4a5d37bb7c3` |

## Tracked 1.0.0 release gates

| ID | Gate | State | Current evidence or required proof |
| --- | --- | --- | --- |
| DIST-01 | Distribution ADR | PASS | [`adr/0004-default-libreoffice-runtime-distribution.md`](adr/0004-default-libreoffice-runtime-distribution.md) records the accepted public Maven plus CocoaPods architecture and lite opt-out. |
| DIST-02 | Default Android install | PARTIAL | Exact-current RN 0.87 and RN 0.82.1 build-only consumers bind all 354 npm files and pass static AAB/APK checks. Public resolution, exact-current device execution, production signatures, and legal approval remain. |
| DIST-03 | Four-ABI Android runtime | PASS | AAR `5f1b5e4c…` contains arm64-v8a, armeabi-v7a, x86, and x86_64 for API 24 under NDK 27.1.12297006; same-input merge/staging replays are byte-identical. |
| DIST-04 | Android AAR and staged Maven repository | PARTIAL | Local LibreOffice/Pdfium Maven roots and unsigned Central preparations reopen successfully with zero signatures. Public resolution, signing, owner acceptance, and approval remain. |
| DIST-05 | Default iOS install | PARTIAL | Podspec integration and exact-current RN 0.82.1/0.87 generic device/Simulator Debug/Release builds pass offline. Public CocoaPods resolution, signing, device execution, and approval remain. |
| DIST-06 | iOS XCFramework and resource archive | PARTIAL | Archive `7315a74d…` passes slice, resource, privacy, notice, path, symbol, and collision checks; Simulator slices are explicit unavailable-engine stubs. Public hosting, signing, device matrices, and approval remain. |
| DIST-07 | npm package boundary | PARTIAL | Frozen 354-file package `d028d121…` is below 512 KiB and binds SBOM `ef54b7cf…`. Hosted provenance, owner size acceptance, and public registry staging remain. |
| DIST-08 | Clean npm and Yarn consumers | PARTIAL | Exact-current RN 0.82.1 and RN 0.87 npm consumers pass Android/iOS build-only lanes. Exact-current Yarn, public native resolution, device, and hosted lanes remain. |
| DIST-09 | Offline cached native builds | PASS | Retained Candidate K npm/Yarn consumers pass lock-driven offline Android and generic iOS builds without package, lock, or runtime changes. |
| API-01 | Public TypeScript API freeze | PASS | Compiler-backed tests freeze exports, defaults, capabilities, metadata, errors, indexing, and README examples. |
| COR-01 | Android exact RC fixture matrix | PASS | Immutable Candidate P passes 55/55 physical-device flows and the API 35 replay with all 40 inputs unchanged. This evidence is not represented as fresh-r27b authority; exact-current rebinding remains under RC-01 and COMP-02. |
| COR-02 | iOS exact RC fixture matrix | PARTIAL | Candidate K retains the last physical 40-fixture evidence; the current npm archive has build-only proof but no exact-current physical replay. |
| COR-03 | DOC/DOCX cross-platform gate | PARTIAL | Android render/search/password and API 24 smoke evidence is retained. Exact-current physical iOS execution and final fidelity comparison remain. |
| COR-04 | Full encrypted-format matrix | PARTIAL | Android standard and Unicode password matrices and historical iPhone coverage are retained. Exact-current iOS, encrypted PPS, decrypted-inner parity, and security captures remain. |
| COR-05 | Decrypted-inner structural limits | PARTIAL | Post-authentication Calc sheet/row/column limits are wired and compile-tested. Counts not exposed by COKit and hostile exact-device proof remain. |
| COR-06 | Source immutability | PARTIAL | Retained Android matrices preserve all fixture hashes. Exact-current iOS, simultaneous-viewer, restart, and lifecycle proofs remain. |
| SEC-01 | Active content remains inert | PARTIAL | Loader hardening and hostile preflight tests cover macros, scripts, ActiveX, OLE, custom UI, and external relationships. Physical hostile-renderer execution remains. |
| SEC-02 | Zero runtime network traffic | PARTIAL | Scoped Android captures pass. Complete exact-current physical Android Office and iOS zero-packet matrices remain. |
| SEC-03 | Android Office containment | PARTIAL | The private killable same-UID worker and merged-manifest checks pass; [`ANDROID_OFFICE_CONTAINMENT_ASSESSMENT.md`](ANDROID_OFFICE_CONTAINMENT_ASSESSMENT.md) records residual host-permission risk. Owner acceptance or stronger isolation remains. |
| SEC-04 | Password secrecy and cleanup | PARTIAL | Password correctness and scoped crash/secret capture evidence is retained. Exact-current log, packet, cancellation, and simultaneous-viewer cleanup proof remains. |
| SEC-05 | Malformed/oversized/encrypted corpus | PARTIAL | Deterministic mutations, adversarial native tests, and decrypted Calc bounds pass. Reviewed hostile-engine device runs and remaining decrypted-count parity remain. |
| SEC-06 | Sixty-minute fuzz campaigns | PASS | Source-bound 60-minute Android detector, iOS ASan detector, and UBSan bridge campaigns replay with zero findings or current reproducers. |
| SEC-07 | Runtime vulnerability gate | PARTIAL | Exact-current online/offline report pairs and 7/7 source dispositions replay with zero unresolved high/critical findings. Scan-container image/HostConfig attestation and owner promotion criteria remain. |
| LEGAL-01 | Complete licence inventory | PARTIAL | Android/iOS source-link SBOMs map final inputs with no unattributed link inputs. Qualified review of components, fonts, dictionaries, artwork, and resources remains. |
| LEGAL-02 | Corresponding source and relinking obligations | PARTIAL | Byte-identical source packets bind the pristine archive, build support, 15 patches, and manifests. Public immutable URLs, relinking conclusions, and legal approval remain. |
| LEGAL-03 | Documented legal review | OPEN | Qualified legal sign-off for the exact Android and iOS binary set is required before publication. |
| ACC-01 | iOS physical accessibility matrix | OPEN | VoiceOver, Switch Control, focus, password, renderer, Dynamic Type, theme, and contrast evidence is incomplete. |
| ACC-02 | Android physical accessibility matrix | OPEN | TalkBack, Switch Access, focus, password, renderer, font scaling, theme, and contrast evidence is incomplete. |
| ACC-03 | Automated accessibility regressions | PARTIAL | Stable semantics, deterministic flows, and a fail-closed 88-case evidence contract exist. The two-pass physical evidence set and reviewed baselines remain uncaptured. |
| PERF-01 | Explicit budgets | PASS | [`PERFORMANCE.md`](PERFORMANCE.md) defines latency, frame, memory, lifecycle, cleanup, exact-RC, and three-consecutive-run thresholds. |
| PERF-02 | Android built-in performance | PARTIAL | Five scoped Pixel runs pass TXT/CSV/PDF/cancellation targets. Exact-current device, memory, complex-PDF, and representative lower-end hardware results remain. |
| PERF-03 | iOS and Office performance | PARTIAL | Candidate K retains 12/12 physical iPhone Writer/Calc/Impress benchmark passes. Exact-current Android/iOS, memory/frame, broader format, and lifecycle evidence remains. |
| LIFE-01 | Fifty-cycle renderer-family lifecycle | PARTIAL | Host Writer/Calc/Impress 50-cycle checks pass and an exact Android collector is prepared. Physical exact-current zero-leak/session/store proof remains. |
| LIFE-02 | Cancellation/concurrency/recovery | PARTIAL | Unit and consumer regressions cover bounded coordination. Exact-current rapid-search, simultaneous-viewer, restart, memory-pressure, and recovery device evidence remains. |
| COMP-01 | React Native version matrix | PARTIAL | Frozen package passes RN 0.82.1 and RN 0.87 Android/iOS build-only checks within declared range `>=0.82.1 <0.88.0`. Hosted and exact-current runtime lanes remain. |
| COMP-02 | OS/device matrix | PARTIAL | Retained Android 16 physical, API 35 emulator, API 24 smoke, and historical iPhone evidence exists. Exact-current physical Android/iOS and broader device coverage remain. |
| CI-01 | Core hosted CI | PASS | Private GitHub Actions run `33894267938` passes Android, iOS, package verification, lint/typecheck, native tests, offline detector fuzzing, permission/fixture checks, and Android Release lint at implementation commit `5168e687b34904230dc3da5a903467db6b6f3531`. This core run is not represented as controlled-runner reproduction of the frozen LibreOffice binaries. |
| CI-02 | Controlled engine CI | OPEN | The SSD-backed four-ABI build and same-input replay pass locally. Controlled-runner execution and an independent clean native reproduction remain. |
| CI-03 | Binary integrity automation | PARTIAL | Core hosted package, manifest, fixture-exclusion, native-test, detector-fuzz, and platform-build checks pass. Exact frozen-runtime binding on a controlled runner, approved signatures, public resolution, and exact-current devices remain. |
| RC-01 | Exact `1.0.0-rc.1` artifacts | PARTIAL | HOLD Manifest H `89744674…` binds the frozen npm/SBOM, fresh r27b runtimes, build-only consumers, and predecessor manifests. Exact-current devices, hosted provenance, public resolution, approvals, and final signatures remain. |
| RC-02 | Size ceilings | PARTIAL | Nine exact-current measurements fit proposed ceilings and npm has 1,976 bytes headroom. Detached-signed release-owner acceptance is absent. |
| RC-03 | Publication commands and release report | PARTIAL | [`RELEASE_REPORT.md`](RELEASE_REPORT.md) retains guarded commands and current identities, and core hosted CI passes. Legal/release/signing/publication approval, controlled native reproduction, public resolution, and all remaining gates are absent. |

## Current blockers

- exact-current physical Android and iOS correctness, security, accessibility,
  performance, lifecycle, and compatibility matrices;
- qualified legal and redistribution approval;
- controlled-runner native reproduction;
- authentication-free public Maven and CocoaPods resolution;
- production signatures and verifiable release provenance;
- detached-signed release-owner size acceptance;
- explicit release, upload, tag, and publication approval.

## Evidence and update policy

- Preserve Candidate P, Candidate K, Manifests A–H, failed attempts, and sealed
  evidence exactly as recorded under `.artifacts/`; do not rewrite or relabel
  them.
- Repository-only documentation changes require documentation/package-boundary
  checks only. They do not trigger native builds or consumer matrices.
- Run targeted checks per change, one complete `corepack yarn verify` per
  logical batch, clean consumers only for a frozen package identity, and full
  device matrices only against the exact frozen RC.
- No publish, tag, upload, production signing, public validation deployment, or
  release is authorized by this document.
