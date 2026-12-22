# 1.0.1 registry candidate

**HOLD** — three groups failed in the [iPhone fixture run](#iphone-fixture-runs).
The [historical register](../docs/RELEASE_READINESS.md) remains unchanged.
Five of 42 checks pass. The remaining 37 include 33 partial results and
four open checks. A row marked PARTIAL identifies work done and the proof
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
| DIST-04 | Android AAR and staged Maven repository | PARTIAL | Both Maven POMs matched the staged coordinates. All six Gradle digests and both file sizes matched the AARs. The earlier signing tools pin a different combined Maven tree. Prepare and review the Central classifiers, checksums and signing inputs, then test public resolution. |
| DIST-05 | Default iOS install | PARTIAL | CocoaPods 1.16.2 resolved the packaged spec with a local ZIP mirror. Confirm the actual HTTPS source with an empty cache and a signed device build. |
| DIST-06 | iOS XCFramework and resource archive | PARTIAL | Both arm64 slices passed platform and entry point checks. Release apps passed device-target linkage and resource checks. Review the whole-archive linker limitation below and complete the new signing packet, hosting and runtime tests. |
| DIST-07 | npm package boundary | PARTIAL | 350 files, 579,019 packed and 2,878,254 unpacked bytes. The Nitro licence and runtime podspec ship in the package. Hosted staging and release-owner acceptance remain. |
| DIST-08 | Clean npm and Yarn consumers | PARTIAL | The npm and Yarn installs matched the 350 package files. Both clients built both platforms with React Native 0.82.1 and 0.87.0. Repeat the supported matrix with published dependencies. |
| DIST-09 | Offline cached native builds | PARTIAL | Gradle ran offline and Xcode used locally installed pods with automatic package resolution disabled. Demonstrate repeatable clean builds with the host fully disconnected for each required combination. |
| API-01 | Public TypeScript API freeze | PASS | The current TypeScript API contract tests and four compiled examples pass. The public wrapper and native bindings are unchanged. |
| COR-01 | Android exact RC fixture matrix | PARTIAL | The 40 fixtures pass integrity checks. Run the full Android device suite on this exact package and retain first attempts, retries and device logs. |
| COR-02 | iOS exact RC fixture matrix | PARTIAL | The [iPhone 12 run](#iphone-fixture-runs) failed on hidden worksheet navigation, encrypted Writer input and ODT rendering. Require all 11 groups, 40 completed fixtures and the integrity checks to pass in a single full run on the final candidate. |
| COR-03 | DOC/DOCX cross-platform gate | PARTIAL | Compare DOC and DOCX fidelity on the same fixtures in current iOS and Android builds. Earlier results provide context only. |
| COR-04 | Full encrypted-format matrix | PARTIAL | The [six external PPT and PPS cases](#legacy-presentation-checks) passed twice in the standalone host test. Run the renderer and both physical device matrices, including failure handling and decrypted limits. |
| COR-05 | Decrypted-inner structural limits | PARTIAL | All 28 host checks in the [decrypted Office limits suite](../tests/decrypted_office_limits.test.mjs) passed with the local engine sources. Resolve counts unavailable to the integration and confirm behavior on both platforms. |
| COR-06 | Source immutability | PARTIAL | All 40 files copied back from the iPhone matched the manifest after each full run and the focused recovery. All six external presentation inputs retained their original hashes across both host runs. Complete the before and after comparisons of device files and stores, including cancellation and Android coverage. |
| SEC-01 | Active content remains inert | PARTIAL | Existing loader and preflight tests cover active content. Complete the physical inert-content review for the current engines. |
| SEC-02 | Zero runtime network traffic | PARTIAL | Earlier Android observations covered a subset of traffic. Collect independent device-wide evidence across formats and platforms. |
| SEC-03 | Android Office containment | PARTIAL | Review [the shared-UID worker boundary](../docs/ANDROID_OFFICE_CONTAINMENT_ASSESSMENT.md). Obtain explicit residual-risk acceptance or implement stronger isolation in a separate change. |
| SEC-04 | Password secrecy and cleanup | PARTIAL | The standalone presentation test checked rejected inputs and mode 0600 temporary copies. Both runs left the output directory empty. Complete cleanup, logging, traffic and concurrent viewer checks across encrypted formats on both devices. |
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
| CI-01 | Core hosted CI | PASS | [CI run 6](https://github.com/Bowlerr/react-native-nitro-file-viewer/actions/runs/51036436931) passed lint, package verification and both Lite builds for `d249e830534036cb80dfbd8a5fefc530e99d7a5d`. All four jobs checked out the same [test merge](#hosted-and-local-test-coverage). Repeat on the final source. Full engine checks remain under CI-02. |
| CI-02 | Controlled engine CI | OPEN | No self-hosted runner was registered during the review. The manual engine job requires a Linux x64 runner labelled `libreoffice-android` with the SDK and attested NDK. Controlled CI and an independent clean native reproduction remain outstanding. |
| CI-03 | Binary integrity automation | PARTIAL | All 29 staged checksums passed. The [Android inventory comparison](#android-inventory-comparison) accounted for all Office AAR files and the four Pdfium libraries. Both iOS slices and final Android C++ runtime checks passed locally. Complete hosted verification, trusted signatures and public download comparisons. |
| RC-01 | Exact `1.0.1` artifacts | PARTIAL | The identities above bind the local tarball and native pins. Complete the source, release evidence, signed tag, signed packages and external receipts for the same bytes. |
| RC-02 | Size ceilings | PARTIAL | Rebuilt both 0.87 clients and measured nine retained artifacts per client. The [size proposals](../scripts/repository/release/README.md#preparing-the-101-measurements) allow zero growth and await review. Bind final measurements to the release evidence and obtain detached owner approval. |
| RC-03 | Publication commands and release report | PARTIAL | The `npm-release` environment restricts deployments to `main` and requires owner approval with administrator bypass disabled. The public certificate and fingerprint match the local export. Confirm independent review, registry permissions, Central capacity and the first npm publication method. Complete the report and approvals before dispatch. |

## iPhone fixture runs

On 22 December 2026 a development-signed React Native 0.87 Release app
ran on an iPhone 12 with the npm tarball above and a local runtime mirror.
The first full run completed 37 of 40 fixtures. The Unicode PPSX input
check failed and the test stopped before Unicode ODP. Both passed in a
separate recovery run. The hidden workbook test looked for a button
where the worksheet strip exposed a collection view cell.

The full rerun at `190c8fa` passed eight of 11 groups with no skips.
The completion check recorded 35 of 40 fixtures. All 350 installed
package files matched the tarball before and after the test.

The [corrected test](../example/ios/NitroFileViewerExampleUITests/OfficeDocumentRenderingUITests.swift#L681)
found the single visible Summary tab and verified cell A1.
After the app called `goToWorksheet(1)` the viewer reported
`RENDERING_FAILED`. The test stopped before verifying Data 2026 or
returning to Summary. The [API](../docs/API.md#L159) allows explicit
navigation to a hidden worksheet. The failure needs investigation.

The encrypted Writer group stopped on Unicode DOCX. After the app returned
to the foreground the secure field's masked length differed from the
expected length. The test stopped before submitting the retry and did
not reach Unicode ODT. This result does not establish a decryption failure.

The unencrypted Writer group timed out waiting 90 seconds for the ODT
viewport. RTF did not run. Both Writer groups passed in the first full
run. Keep each run's results separate.

## Legacy presentation checks

On macOS arm64, the [standalone test](../tests/legacy_ppt_crypto_test.cpp)
passed all six cases in each of two runs. The implementation and header
matched the npm tarball above byte for byte. Inputs were read-only copies
of three [Apache POI slideshows](https://github.com/apache/poi/tree/ecfbf38970c73cc48e33dab65238af509dfbe74a/test-data/slideshow)
and three identical copies with the PPS extension. These are three
distinct documents. They remain separate from the 40 tracked fixtures.

The following SHA-256 digests identify the originals in test order.

```text
b2f7f4881af9b3ac11a941b4496478ff4b219288774a268741785f88a29b6cb1
8d0dd9f53317a720687cf5234af0c021fab665194b09b9bb56a3f71b495bf45a
c722abeb35a155040e49dd0963a360928050aca2419d46e3210e7fbd18f120d3
```

The test checked size and time limits, temporary file permissions and
source preservation. It exercised missing, incorrect and valid passwords.
The test itself removes each successful output. Application cleanup after
a viewer closes still needs verification. No compatible desktop renderer
was available for the [host bridge run](../scripts/fixtures/run_host_bridge_integration.sh).
Rendering, slide fidelity and mobile behavior remain unverified for these cases.

## Hosted and local test coverage

GitHub tested merge commit `7d6e803bb7c6b4b05a1162ecef1acfc09db6fd51`
for [PR 1](https://github.com/Bowlerr/react-native-nitro-file-viewer/pull/1).
Its file tree matched the CI-01 commit. Hosted unit tests reported 1,515 passes,
five skips and no failures. The four affected suites were rerun locally
with the cached JSON dependency, patched engine sources, iOS verifier
copies and worksheet reference index. All 55 tests passed with no skips
using Node 24.22.3 and `--experimental-vm-modules`. The supplied index
enables multiple cases in place of one skipped test. The local count
overlaps the hosted total.

At `190c8fa`, 1,530 cases passed locally across 127 files in batches
and isolated reruns. The first unit command stopped on a timeout.
Two timing failures passed in isolation at their original limits.
Tests requiring additional local inputs or a disposable signing agent
also passed separately. These tests provide no release signatures.
Type checking, lint, all four README examples and the package check passed.

## Android inventory comparison

The Office runtime inventory describes inputs before AAR packaging.
Of its 1,944 entries, 1,930 matched by content after path mapping. One
additional entry duplicated the engine metadata. The remaining 13 hashes
matched the original UI files in the iOS archive. Reapplying the
[editor comment filter](../scripts/libreoffice/package-android-runtime-aar.sh#L103-L111)
reproduced each Android file exactly. The packager also generates the
Android manifest, distribution metadata and two Prefab files. This accounts
for all 1,947 files in the Office AAR.

The four Pdfium library hashes matched their ABI entries. Both AARs
declared minimum API 24. These local checks do not establish Central
acceptance or independent build provenance.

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

Repacking all 350 files with mode 0644 reproduced the npm digest above.
A private checkout with file mode 0600 changed the archive digest despite
identical file contents. Use a private parent directory and the original
checkout modes when comparing archives.

The CycloneDX inventory generated locally for the
[run 5 commit](https://github.com/Bowlerr/react-native-nitro-file-viewer/actions/runs/50946730884)
had SHA-256
`cfd257cb6f17b0b27442581177aea0cecdd4095b8515425c05e1bae4ffb1d764`.
Regenerating it with the run 6 commit time
(`2026-12-22T10:32:29.000Z`) changed only its timestamp. The resulting
SHA-256 was `f4de94e158b94511e58e1fc5ebf1c05757411fb0fbbd90a2fc14e37ffddfbb64`.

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
