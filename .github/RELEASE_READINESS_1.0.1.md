# 1.0.1 registry candidate

**HOLD** — the split package has local build evidence and hosted core CI.
The [historical register](../docs/RELEASE_READINESS.md) remains unchanged.
Five of 42 checks pass. The remaining 37 include 32 partial results and
five open checks. A row marked PARTIAL identifies work done and the proof
still required.
Every row must pass before publication. A successful local build does
not establish a device result, legal approval or permission to publish.

Signed source pending

npm SHA-256 `062a130fc9677e2bf8507f9b96fab1202a1f963f7d19413e27d6d91166553892`

Office pins SHA-256 `8205f09640a766289980b1f6cac69b92f8358fd31ad4ec3801386594a9ae8208`

Pdfium pins SHA-256 `d634cf6ff71bbbe1a33c0429099e823b24ef74bfd8139453b2d44e82de58aa1e`

The two pin digests identify [the Office metadata](../third_party/libreoffice/runtime-artifacts.env)
and [the Pdfium metadata](../third_party/pdfium-android/revision.env).
Changes to any bound input require a new evidence review. Keep historical
records intact. The iOS ZIP preserves the original embedded build marker
and historical inventories. Use the external 1.0.1 bill of materials for
the actual ZIP contents and check source correspondence separately.

## Tracked 1.0.1 release gates

| ID | Gate | State | Evidence and remaining work |
| --- | --- | --- | --- |
| DIST-01 | Distribution ADR | PASS | The owner accepted the [1.0.1 distribution plan](../docs/adr/0004-default-libreoffice-runtime-distribution.md#101-candidate). iOS apps explicitly declare the bundled runtime podspec in their Podfile and run `pod install`. This requires no Trunk publication. Public installation checks remain under DIST-05. |
| DIST-02 | Default Android install | PARTIAL | Four clean clients resolved both Android dependencies locally and built arm64 Release APKs and App Bundles. Repeat from Maven Central with no repository override and exercise the app. |
| DIST-03 | Four-ABI Android runtime | PASS | The pinned AAR contains the same 1.0.0 libraries for arm64-v8a, armeabi-v7a, x86 and x86_64. The staging replay and archive check verified all four ABIs. Runtime device coverage is tracked separately. |
| DIST-04 | Android AAR and staged Maven repository | PARTIAL | Both Maven roots pass local integrity checks. The earlier signing tools pin a different combined Maven tree. Prepare and review the new Central classifiers, checksums and signing inputs, then test public resolution. |
| DIST-05 | Default iOS install | PARTIAL | CocoaPods 1.16.2 resolved the packaged spec with a local ZIP mirror. Confirm the actual HTTPS source with an empty cache and a signed device build. |
| DIST-06 | iOS XCFramework and resource archive | PARTIAL | Both arm64 slices passed platform and entry point checks. Release apps passed device-target linkage and resource checks. Review the whole-archive linker limitation below and complete the new signing packet, hosting and runtime tests. |
| DIST-07 | npm package boundary | PARTIAL | 350 files, 579,019 packed and 2,878,254 unpacked bytes. The Nitro licence and runtime podspec ship in the package. Hosted staging and release-owner acceptance remain. |
| DIST-08 | Clean npm and Yarn consumers | PARTIAL | The npm and Yarn installs matched the 350 package files. Both clients built both platforms with React Native 0.82.1 and 0.87.0. Repeat the supported matrix with published dependencies. |
| DIST-09 | Offline cached native builds | PARTIAL | Gradle ran offline and Xcode used locally installed pods with automatic package resolution disabled. Demonstrate repeatable clean builds with the host fully disconnected for each required combination. |
| API-01 | Public TypeScript API freeze | PASS | The current TypeScript API contract tests and four compiled examples pass. The public wrapper and native bindings are unchanged. |
| COR-01 | Android exact RC fixture matrix | PARTIAL | The 40 fixtures pass integrity checks. Run the full Android device suite on this exact package and retain first attempts, retries and device logs. |
| COR-02 | iOS exact RC fixture matrix | OPEN | The historical iPhone result belongs to another package. Bind all 11 groups and 40 fixtures to the current app and device. |
| COR-03 | DOC/DOCX cross-platform gate | PARTIAL | Compare DOC and DOCX fidelity on the same fixtures in current iOS and Android builds. Earlier results provide context only. |
| COR-04 | Full encrypted-format matrix | PARTIAL | Host checks cover encrypted documents. The 40-file manifest lacks the six additional encrypted Apache POI PPT and PPS cases. Obtain approved fixtures and complete both device matrices, including failure handling and decrypted limits. |
| COR-05 | Decrypted-inner structural limits | PARTIAL | Retain the host limit checks. Resolve counts unavailable to the engine integration and verify behavior on hostile inputs on both platforms. |
| COR-06 | Source immutability | PARTIAL | The fixture manifest passes locally. Compare externally observed source bytes and stores before and after device use, recovery and cancellation. |
| SEC-01 | Active content remains inert | PARTIAL | Existing loader and preflight tests cover active content. Complete the physical inert-content review for the current engines. |
| SEC-02 | Zero runtime network traffic | PARTIAL | Earlier Android observations covered a subset of traffic. Collect independent device-wide evidence across formats and platforms. |
| SEC-03 | Android Office containment | PARTIAL | Review [the shared-UID worker boundary](../docs/ANDROID_OFFICE_CONTAINMENT_ASSESSMENT.md). Obtain explicit residual-risk acceptance or implement stronger isolation in a separate change. |
| SEC-04 | Password secrecy and cleanup | PARTIAL | Repeat the complete encrypted-format cleanup, logging and traffic checks on both platforms, including wrong input and concurrent viewers. |
| SEC-05 | Malformed/oversized/encrypted corpus | PARTIAL | Retain the malformed-input host checks. Complete the reviewed device corpus and decrypted limit coverage. |
| SEC-06 | Sixty-minute fuzz campaigns | PARTIAL | All eight harness files matched the August 2026 records. Both detector sources and all six bridge production files differed from the archived inputs. The three earlier results do not establish coverage for these bytes. |
| SEC-07 | Runtime vulnerability gate | PARTIAL | Reconcile current native inventories with dated advisory reports, scan-environment evidence and reviewed dispositions. Prior reports do not cover the new packages. |
| LEGAL-01 | Complete licence inventory | PARTIAL | Matched all 18 Pdfium notices, the engine notices and the source links for 34 Android and 171 iOS fonts. The historical iOS inventories retain 14 removed fonts. Review the complete third-party inventory and terms for this distribution. |
| LEGAL-02 | Corresponding source and relinking obligations | PARTIAL | All 307 [1.0.0 source archive](https://github.com/Bowlerr/react-native-nitro-file-viewer/releases/tag/v1.0.0) ledger entries and 39 local engine inputs matched. The bundled source statement references 1.0.0. Confirm availability terms for 1.0.1, reconstruction and relinking instructions before distribution. |
| LEGAL-03 | Documented legal review | OPEN | No qualified legal review was done. Obtain and retain the required qualified review for this exact distribution. The 1.0.0 owner decision applies only to that release. |
| ACC-01 | iOS physical accessibility matrix | OPEN | Complete the physical iOS VoiceOver, Switch Control, focus, protected-input, theme, contrast and Dynamic Type review across renderers. |
| ACC-02 | Android physical accessibility matrix | OPEN | Complete the physical Android TalkBack, Switch Access, focus, protected-input, theme, contrast and font-scale review across renderers. |
| ACC-03 | Automated accessibility regressions | PARTIAL | Capture tooling recognizes this version. Review 44 baselines and collect two independent passes per case, for [88 captures in total](../docs/ACCESSIBILITY_EVIDENCE.md#required-matrix). Verify them against this candidate. |
| PERF-01 | Explicit budgets | PASS | [Performance budgets](../docs/PERFORMANCE.md) define the thresholds. This row covers the definitions only. |
| PERF-02 | Android built-in performance | PARTIAL | Measure built-in Android formats on current lower-end and reference devices, including complex PDFs, frames and peak memory. |
| PERF-03 | iOS and Office performance | PARTIAL | Measure iOS and Office workloads, including cache pressure and peak memory. Retain three consecutive passing runs under the documented budgets. |
| LIFE-01 | Fifty-cycle renderer-family lifecycle | PARTIAL | Run 50 cycles per renderer family on both platforms with independent memory, worker, session and teardown observations. |
| LIFE-02 | Cancellation/concurrency/recovery | PARTIAL | Host tests cover cancellation and late callbacks. Repeat simultaneous use, cancellation, cache pressure, restore and recovery on the required devices. |
| COMP-01 | React Native version matrix | PARTIAL | Local builds covered React Native 0.82.1 with React 19.1.1 and 0.87.0 with React 19.2.8. Both used Nitro Modules 0.37.1. Complete the declared matrix and runtime checks. |
| COMP-02 | OS/device matrix | PARTIAL | Complete the OS, architecture, device and simulator matrix, including minimum supported versions. Unsigned builds establish no device result. |
| CI-01 | Core hosted CI | PASS | [CI run 5](https://github.com/Bowlerr/react-native-nitro-file-viewer/actions/runs/50946730884) passed lint, package verification and the Android and iOS Lite jobs for `722127bc6dd8823562bb00fafcf1ebdeb8343037`. The PR test merge had the same tree as the candidate. Repeat for any change to the release source. Full engine checks remain under CI-02. |
| CI-02 | Controlled engine CI | OPEN | No self-hosted runner was registered during the review. The manual engine job requires a Linux x64 runner labelled `libreoffice-android` with the SDK and attested NDK. Controlled CI and an independent clean native reproduction remain outstanding. |
| CI-03 | Binary integrity automation | PARTIAL | The offline verifiers checked 29 staged checksums, both Android artifacts, iOS, ledgers and notices. Final APKs and App Bundles passed the C++ runtime checks. Complete hosted verification, trusted signatures and public download comparisons. |
| RC-01 | Exact `1.0.1` artifacts | PARTIAL | The identities above bind the local tarball and native pins. Complete the source, release evidence, signed tag, signed packages and external receipts for the same bytes. |
| RC-02 | Size ceilings | PARTIAL | Rebuilt both 0.87 clients and measured nine retained artifacts per client. The [size proposals](../scripts/repository/release/README.md#preparing-the-101-measurements) allow zero growth and await review. Bind final measurements to the release evidence and obtain detached owner approval. |
| RC-03 | Publication commands and release report | PARTIAL | The `npm-release` environment restricts deployments to `main` and requires owner approval with administrator bypass disabled. The public certificate and fingerprint match the local export. Confirm independent review, registry permissions, Central capacity and the first npm publication method. Complete the report and approvals before dispatch. |

## Rechecking the candidate

The npm 11 and Yarn 4 clients each built both React Native versions in
COMP-01 with the New Architecture and the full engines. The builds used
a local Maven repository and a copy of the packaged podspec with only
the ZIP URL replaced by a local file URL. All apps were unsigned. These
checks establish neither public resolution nor device behavior.

The Android clients used compile SDK 36 for 0.82.1 and 37 for 0.87.0.
Each arm64 APK passed ZIP alignment and 16 KB ELF checks on 27 libraries.
Release manifests omitted network permissions. The PDF service is
isolated and the Office worker shares the app UID. These checks do not
measure runtime traffic.

All four generic arm64 iOS Release apps passed the linkage and resource
checks, including 2,219 runtime files per app. Xcode 27.2 returned success
for both 0.87.0 builds in quiet mode but logged two Swift compiler
diagnostics per build reporting exit code zero. The 0.82.1 builds
completed without those diagnostics. Repeat with full logging before
signing.

An isolated linker check on each arm64 slice resolved `_icudt78_dat`
with normal archive selection and with `-ObjC`. Forcing the whole archive
into the link with `-force_load` produced 3,074 duplicate symbol reports
per slice. Both `stubdata.ao` and `icudt78l_dat.o` define `_icudt78_dat`.
The older XCFramework check omits a definition marked `[no dead strip]`
and expects a different Simulator layout. Review the actual slices and
linker flags before accepting the archive.

Repacking reproduced the npm digest above. Regenerating the CycloneDX
inventory with the CI-01 commit time (`2026-12-22T01:38:40.000Z`) changed
only its timestamp. Its SHA-256 was
`cfd257cb6f17b0b27442581177aea0cecdd4095b8515425c05e1bae4ffb1d764`.
Reopening the retained 0.87.0 outputs and remeasuring them reproduced
all 18 sizes and digests and both pending proposals. Repeat against the
final signed inputs.

Use the [staging instructions](../CONTRIBUTING.md#reproducing-the-101-package-candidate).
Keep the unsigned Maven directories, iOS directory, runtime-artifacts.env,
npm tarball and its CycloneDX inventory together. Place the extracted
native working tree elsewhere. Generate a sorted SHA256SUMS over all
regular files except the root ledger. Review that inventory against the
expected artifacts before verifying. Set `STAGE` to this directory and
`SOURCE_TAR` to the downloaded `nitro-file-viewer-1.0.0-corresponding-source.tar`
from the [1.0.0 release](https://github.com/Bowlerr/react-native-nitro-file-viewer/releases/tag/v1.0.0).

```sh
python3 -B tests/test_registry_runtimes.py
python3 -B tests/test_split_notices.py
python3 -B scripts/verify-registry-runtimes.py "$STAGE"
python3 -B scripts/verify-split-notices.py "$STAGE" --source-tar "$SOURCE_TAR"
digest=$(shasum -a 256 "$STAGE/react-native-nitro-file-viewer-1.0.1.tgz" | awk '{print $1}')
node scripts/verify-release-readiness.mjs --file .github/RELEASE_READINESS_1.0.1.md --npm-sha256 "$digest"
```

The last command must fail until every gate passes. Verify the digest
independently against both staging runs. The register records required
evidence. Its state alone cannot authenticate an approval.

## Publication dependencies

1. Confirm the npm account, its second factor and the available name. Verify
   the exact `io.github.bowlerr` namespace in the [Central Portal](https://central.sonatype.org/register/namespace/).
   Check the [Usage Center](https://central.sonatype.org/publish/maven-central-publishing-limits/)
   before arranging a release. The two AARs total 450,181,783 bytes before
   classifiers, checksums, signatures or other metadata.
2. Complete legal and source review, local and controlled checks, and
   independent release-owner review. Prepare new Maven and iOS signing
   inputs. The rc.1 signing tools and approvals cannot be reused as proof.
   Apply the [Central requirements](https://central.sonatype.org/publish/requirements/)
   and the project's separate authorization requirements. Record signed
   size acceptance against all required measurements.
3. After approval of the release inputs, create a signed annotated tag
   on the reviewed source. With separate explicit approval for each
   external change, make the native artifacts available first. The iOS podspec in the npm package
   selects a checksum-pinned ZIP hosted on the 1.0.1 GitHub release.
   No Trunk upload is involved. Repeat public resolution with empty caches,
   no mirrors and no local Maven repository. Retain the resulting digests.
4. Finish the matrix and release report against those exact bytes. In a
   reviewed follow-up on `main`, replace `pending` on the signed source
   line with the tagged commit's full 40-character SHA and record the
   evidence. The workflow reads this register from the dispatch commit
   and uses the tagged verifier, package and native pins. Leave the
   signed tag unchanged. Use independent reviewers and protected release
   environments. Configure `NFV_TAG_PUBLIC_KEY` (armored public key)
   and `NFV_TAG_FINGERPRINT` (40 uppercase hexadecimal characters) as
   variables in the protected `npm-release` environment. Confirm the
   signing identity independently. Stage and compare the
   approved package before publication.
5. Confirm the [npm publishing method](https://docs.npmjs.com/trusted-publishers/)
   for the first version. Package-level trusted publisher setup requires
   access to package settings. The manual workflow assumes that trust is
   already configured for this repository, `publish-npm.yml` and the
   `npm-release` environment. It deliberately has no fallback credential.
   Do not run [npm stage publish](https://docs.npmjs.com/staged-publishing/)
   as a test. For a new name, it creates a public placeholder.
   Review the intended distribution tag. The default is `next`.
   Recheck public installation with both package managers after release.
