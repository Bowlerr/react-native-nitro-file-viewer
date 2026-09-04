# Nitro File Viewer 1.0.0-rc.1 release report

Status: **HOLD — unpublished, unsigned, and not approved**

Gate summary: **8 PASS / 30 PARTIAL / 4 OPEN (34 blockers)**

Last reconciled: 2026-09-04

This report summarizes the current candidate. The authoritative gate register
is [`RELEASE_READINESS.md`](RELEASE_READINESS.md); raw logs, manifests, capture
sets, and historical inventories remain under ignored `.artifacts/` paths.

## Frozen current candidate

| Artifact | Bytes | SHA-256 | State |
| --- | ---: | --- | --- |
| npm package, 354 files | 522,312 | `d028d1216794ac8b99716a9acb7f85698059a2e989a0d17fa6164982faa0b22e` | Frozen; two byte-identical packs |
| Core CycloneDX SBOM | 10,892 | `ef54b7cf11b4c9a0a8db7033be75127958ddb26b6e166373f0b08a2f1abc8bb0` | Frozen and package-bound |
| Android LibreOffice AAR | 444,325,056 | `5f1b5e4c23473ec691b25475e772f70bb3b18f10d0fad63cefaefa76d5c68694` | Four ABIs; API 24; NDK 27.1.12297006 |
| Android Pdfium AAR | 12,448,019 | `24539184a898162e50f0f2b5f433b1a5ba43ad4f2a0c76924d01a0571356f625` | Locally staged only |
| Android exact-file runtime SBOM | 2,303,474 | `9d3f779ffc161056e8d0e8f73fff7956616da7c8fdaaefa287e6d98824f9137c` | Four-ABI runtime-bound |
| iOS LibreOffice runtime archive | 244,179,247 | `7315a74dd013ae417ef050494944a5afbb45d37f3365253036d3a4a5d37bb7c3` | arm64 engine; Simulator unavailable-engine stubs |
| Corresponding-source archive | 499,816,167 | `08fb22a423c2293540e7c3a05a934ff3e150d1d9bb838522d40ac7d1f2347b84` | Local, immutable source offer input |

The current additive HOLD Manifest H is retained at
`.artifacts/release-evidence-current-r27b-profile-sec07-direct-20260901-h`.
Its manifest is `897446744a104064edfc3212cb9b6736d1793ee6749f123f4d53a006002b445c`;
its 16-row ledger is
`a4695b35e6a28c24539d7a0b97527f40ab6e2824e67e48e63ead4422e07a3869`.
It replays integrity only and grants no release or publication authority.

## Completed current-candidate evidence

- RN 0.87 Android build-only consumer: all 354 package files match; Release
  AAB `77463fdc…` and APK `c2079b5c…` pass manifest, R8/JNI, fixture exclusion,
  16 KiB, and strict r27b composite checks.
- RN 0.82.1 Android support-floor consumer: all 354 files match; AAB
  `5b68a71f…` and test-signed APK `9b5813b4…` pass the same static gates. Packet
  `f77a90be…` contains two byte-identical four-ABI strict-C++ reports and 12/12
  focused tests.
- RN 0.87 and RN 0.82.1 iOS build-only consumers pass offline generic arm64
  device plus arm64/x86_64 Simulator Debug/Release builds. No device was used.
- The exact-current RN 0.87 Android installable-static packet binds application
  `c4740898…`, password helper `ae662535…`, all 40 fixtures, and the frozen npm
  archive. It is test-signed and not production-signed.
- Source-bound 60-minute Android detector, iOS ASan detector, and UBSan bridge
  campaigns replay with zero findings or current reproducers.
- Exact-current vulnerability evidence replays five byte-identical
  online/offline report pairs. Seven unique CVEs are dispositioned with zero
  unresolved high/critical findings, but SEC-07 stays PARTIAL because the scan
  containers lack independent image-ID/HostConfig evidence and owner promotion.
- Two local Maven stagings, two corresponding-source packets, two unsigned
  Central preparations per coordinate, and two iOS release roots reopen
  independently. All publication roots contain zero production signatures.
- The post-hygiene `corepack yarn verify` passed once for the complete logical
  batch, including 57 isolated test files, four README examples, all 40
  fixtures, 55 Android dry-run flows, package-boundary checks, and disposable
  test-key signing checks. A detached clean checkout then passed 29 focused
  repository/package/readiness tests and independently verified all 40
  fixtures; generated `node_modules`, `lib`, and `nitrogen` output remained
  ignored.
- Private GitHub Actions run `33894267938` passes at implementation commit
  `5168e687b34904230dc3da5a903467db6b6f3531`: Android in 17m20s, iOS in
  6m39s, package verification in 4m11s, and lint/typecheck in 50s. The Android
  lane includes native tests, isolated offline detector fuzzing, permission and
  private-fixture exclusion checks, and Release lint. This proves the core
  hosted workflow, not controlled-runner reproduction of the frozen
  LibreOffice binaries or exact-current physical-device behavior.

## Immutable historical boundary

- Candidate P package `41c6450666f47c6a8eb690e0e650df4fe35aceea9f7d5f058de3f3eb0ea8cb5c`
  and LibreOffice AAR
  `4b2109b43510ac53bf6e642029589b8f668afc1b5b8c435e93da62820d02f2fd`
  retain their original physical Android evidence. Candidate P is not the fresh
  r27b candidate and must never be relabelled as one.
- Candidate K package
  `7a13f63402ebca745b44ca08222eb08246825b760508948b3a2c6a6ce8a5014f`
  retains the last physical iOS fixture/performance evidence.
- Manifests A–H and every sealed failure remain immutable historical evidence.
  New proof, if justified, is additive only.

## Remaining release blockers

- exact-current physical-device correctness, security, accessibility,
  performance, lifecycle, and compatibility matrices;
- qualified legal and redistribution approval for the exact binaries;
- controlled-runner native reproduction of the frozen native binaries;
- authentication-free public Maven and CocoaPods resolution;
- production signatures and verifiable release provenance;
- detached-signed release-owner size acceptance;
- explicit release, upload, tag, and publication approval.

## Publication commands — prohibited until explicit approval

The following commands are retained so the approved release is mechanical.
They have **not** been run. The package version is now `1.0.0-rc.1`, but the
repository has no approved release commit/tag, the native artifacts are only
locally staged and unsigned/unpublished, and legal sign-off is pending.

### Git tag and GitHub Release

The asset syntax below follows the official
[GitHub CLI release-create reference](https://cli.github.com/manual/gh_release_create).
Before any GitHub upload credential is configured, qualified legal review,
release approval, production-signing approval, the exact authorization file,
both matching approval-evidence files, and the authorized GPG key must exist.
In a dedicated approval shell, create and independently reopen the signature
overlay against one of the two byte-identical exact roots:

```sh
unset GH_TOKEN GITHUB_TOKEN COCOAPODS_TRUNK_TOKEN

export NFV_IOS_RELEASE_SOURCE_ROOT="$PWD/.artifacts/ios-runtime-zxing-current-1.0.0-rc.1-20260825-a"
export NFV_IOS_SIGNATURE_OVERLAY='/absolute/path/to/new-reviewed-ios-signature-overlay'
export NFV_IOS_SIGNING_AUTHORIZATION='/absolute/path/to/approved-ios-signing-authorization.json'
export NFV_IOS_LEGAL_APPROVAL='/absolute/path/to/legal-approval-evidence'
export NFV_IOS_RELEASE_APPROVAL='/absolute/path/to/release-approval-evidence'
export NFV_IOS_RELEASE_GPG_KEY_FINGERPRINT='<FULL_40_HEX_SIGNING_FINGERPRINT>'
export NFV_IOS_RELEASE_SIGNING_AUTHORIZATION_SHA256='<SHA256_OF_APPROVED_AUTHORIZATION_JSON>'

node scripts/repository/cocoapods/sign-ios-runtime-release-root.mjs \
  --root "$NFV_IOS_RELEASE_SOURCE_ROOT" \
  --authorization "$NFV_IOS_SIGNING_AUTHORIZATION" \
  --legal-approval "$NFV_IOS_LEGAL_APPROVAL" \
  --release-approval "$NFV_IOS_RELEASE_APPROVAL" \
  --output "$NFV_IOS_SIGNATURE_OVERLAY"

node scripts/repository/cocoapods/sign-ios-runtime-release-root.mjs \
  --root "$NFV_IOS_RELEASE_SOURCE_ROOT" \
  --authorization "$NFV_IOS_SIGNING_AUTHORIZATION" \
  --legal-approval "$NFV_IOS_LEGAL_APPROVAL" \
  --release-approval "$NFV_IOS_RELEASE_APPROVAL" \
  --verify-existing "$NFV_IOS_SIGNATURE_OVERLAY"

unset NFV_IOS_RELEASE_GPG_KEY_FINGERPRINT
unset NFV_IOS_RELEASE_SIGNING_AUTHORIZATION_SHA256
unset NFV_IOS_SIGNING_AUTHORIZATION NFV_IOS_LEGAL_APPROVAL NFV_IOS_RELEASE_APPROVAL
```

Review the overlay receipt and its local `SHA256SUMS` before proceeding. The
approved global `$NFV_RELEASE_ROOT/SHA256SUMS` must bind every file uploaded
below and the retained overlay ledger. The exact source root must still reopen
as `UNSIGNED_NON_PUBLISHABLE`; signatures live only in the separate overlay.
The publication-facing draft note is `.github/releases/1.0.0-rc.1.md`. It is
excluded from the npm package so it can be reconciled with final exact-current
evidence without changing the frozen 354-file archive. The npm-included
`docs/RELEASE_NOTES_1.0.0_RC1.md` remains unchanged historical candidate
content and is not the GitHub publication note.

After the exact RC commit, final manifest, signed overlay, and complete asset
ledger are approved, configure GitHub authentication and run:

```sh
git tag -s v1.0.0-rc.1 -m "react-native-nitro-file-viewer 1.0.0-rc.1"
git push origin v1.0.0-rc.1

gh release create v1.0.0-rc.1 \
  --draft \
  --prerelease \
  --latest=false \
  --verify-tag \
  --title "react-native-nitro-file-viewer 1.0.0-rc.1" \
  --notes-file "$PWD/.github/releases/1.0.0-rc.1.md" \
  "$NFV_IOS_RELEASE_SOURCE_ROOT/NitroFileViewerLibreOfficeRuntime-1.0.0-rc.1.zip" \
  "$NFV_IOS_RELEASE_SOURCE_ROOT/NitroFileViewerLibreOfficeRuntime-1.0.0-rc.1.zip.sha256" \
  "$NFV_IOS_SIGNATURE_OVERLAY/NitroFileViewerLibreOfficeRuntime-1.0.0-rc.1.zip.asc" \
  "$NFV_IOS_RELEASE_SOURCE_ROOT/NitroFileViewerLibreOfficeRuntime.podspec" \
  "$NFV_IOS_RELEASE_SOURCE_ROOT/NitroFileViewerLibreOfficeRuntime.podspec.sha256" \
  "$NFV_IOS_SIGNATURE_OVERLAY/NitroFileViewerLibreOfficeRuntime.podspec.asc" \
  "$NFV_IOS_RELEASE_SOURCE_ROOT/NitroFileViewerLibreOfficeRuntime-1.0.0-rc.1-sbom.cdx.json" \
  "$NFV_IOS_RELEASE_SOURCE_ROOT/NitroFileViewerLibreOfficeRuntime-1.0.0-rc.1-sbom.cdx.json.sha256" \
  "$NFV_IOS_SIGNATURE_OVERLAY/NitroFileViewerLibreOfficeRuntime-1.0.0-rc.1-sbom.cdx.json.asc" \
  "$NFV_IOS_RELEASE_SOURCE_ROOT/NitroFileViewerLibreOfficeRuntime-1.0.0-rc.1-source-link-sbom.cdx.json" \
  "$NFV_IOS_RELEASE_SOURCE_ROOT/NitroFileViewerLibreOfficeRuntime-1.0.0-rc.1-source-link-sbom.cdx.json.sha256" \
  "$NFV_IOS_SIGNATURE_OVERLAY/NitroFileViewerLibreOfficeRuntime-1.0.0-rc.1-source-link-sbom.cdx.json.asc" \
  "$NFV_IOS_RELEASE_SOURCE_ROOT/NitroFileViewerLibreOfficeRuntime-1.0.0-rc.1-provenance.json" \
  "$NFV_IOS_RELEASE_SOURCE_ROOT/NitroFileViewerLibreOfficeRuntime-1.0.0-rc.1-provenance.json.sha256" \
  "$NFV_IOS_SIGNATURE_OVERLAY/NitroFileViewerLibreOfficeRuntime-1.0.0-rc.1-provenance.json.asc" \
  "$NFV_IOS_RELEASE_SOURCE_ROOT/checksums.sha256" \
  "$NFV_IOS_SIGNATURE_OVERLAY/signing-receipt.json" \
  "$NFV_RELEASE_ROOT/corresponding-source/CollaboraOnline-4fc9205507bc015076ef729ea33bde5fefff8c22.tar.gz" \
  "$NFV_RELEASE_ROOT/corresponding-source/NitroFileViewerLibreOfficeRuntime-1.0.0-rc.1-build-support.zip" \
  "$NFV_RELEASE_ROOT/SHA256SUMS"

# This next command makes the GitHub assets public and needs a separate final approval.
gh release edit v1.0.0-rc.1 --draft=false --prerelease
```

### Maven Central

Sonatype's current official requirements mandate sources/Javadoc JARs for
non-POM projects, MD5 and SHA-1 checksums, PGP signatures, and complete POM
metadata. The Portal Publisher API accepts a multipart bundle and defaults to
`USER_MANAGED`, which validates without automatically publishing. See the
[Central requirements](https://central.sonatype.org/publish/requirements/) and
[Portal Publisher API](https://central.sonatype.org/publish/publish-portal-api/).

The retained LibreOffice/Pdfium ZIPs `9748d133…`/`514f40be…` are intentionally
below this threshold: each contains seven exact-current primaries and all
required checksum sidecars, but zero PGP signatures. Both receipts are
`UNSIGNED_NON_PUBLISHABLE`. An audited local signing implementation now exists
for both coordinates, but its checked-in example is deliberately
non-authorizing. Neither frozen packet may be signed, uploaded, validated,
assigned to `CENTRAL_BUNDLE`, or presented as publicly resolvable until
qualified legal and release approval, a production-key identity, an exact
hash-pinned authorization record, and the applicable explicit external-write
approval exist. Both actual approval evidence files must be supplied and must
match the hashes in that authorization during creation and independent reopen.
The approved signer would still produce a local
`SIGNED_VALIDATION_ONLY_NON_PUBLISHABLE` packet; it has no upload or publication
path.

Only after the local approvals above exist, use the command documented in
`scripts/repository/maven/README.md` for one coordinate at a time. Do not use
the older LibreOffice-only packager as 1.0.0 authorization evidence. The
authorization SHA-256 must be supplied separately from the authorization file,
the approval-evidence paths are never written into the receipt, and both
`NFV_MAVEN_*` values must be unset when the approved local operation finishes.

For the exact LibreOffice coordinate, the approved local create/reopen sequence
is:

```sh
unset CENTRAL_AUTH CENTRAL_TOKEN_USERNAME CENTRAL_TOKEN_PASSWORD

export NFV_MAVEN_GPG_KEY_FINGERPRINT='<FULL_40_HEX_SIGNING_FINGERPRINT>'
export NFV_MAVEN_SIGNING_AUTHORIZATION_SHA256='<SHA256_OF_APPROVED_AUTHORIZATION_JSON>'

node scripts/repository/maven/sign-prepared-central-bundle.mjs \
  --coordinate libreoffice \
  --prepared "$PWD/.artifacts/libreoffice-central-unsigned-current-r27b-profile-20260902-a" \
  --authorization '/absolute/path/to/approved-libreoffice-signing-authorization.json' \
  --legal-approval '/absolute/path/to/legal-approval-evidence' \
  --release-approval '/absolute/path/to/release-approval-evidence' \
  --output '/absolute/path/to/new-libreoffice-signed-validation-only-evidence'

node scripts/repository/maven/sign-prepared-central-bundle.mjs \
  --coordinate libreoffice \
  --prepared "$PWD/.artifacts/libreoffice-central-unsigned-current-r27b-profile-20260902-a" \
  --authorization '/absolute/path/to/approved-libreoffice-signing-authorization.json' \
  --legal-approval '/absolute/path/to/legal-approval-evidence' \
  --release-approval '/absolute/path/to/release-approval-evidence' \
  --verify-existing '/absolute/path/to/new-libreoffice-signed-validation-only-evidence'

unset NFV_MAVEN_GPG_KEY_FINGERPRINT NFV_MAVEN_SIGNING_AUTHORIZATION_SHA256
```

Repeat the same create/reopen sequence for Pdfium only after its separate exact
authorization is approved, changing `--coordinate` to `pdfium`, `--prepared`
to `.artifacts/pdfium-central-unsigned-current-r27b-profile-20260901-a`, and
using its separately reviewed authorization and output paths.

Even the validation-only upload is an external write and requires explicit
approval:

```sh
export CENTRAL_AUTH="$(printf '%s:%s' "$CENTRAL_TOKEN_USERNAME" "$CENTRAL_TOKEN_PASSWORD" | base64 | tr -d '\n')"
export CENTRAL_BUNDLE='/absolute/path/to/reviewed-signed-validation-only-bundle.zip'
export CENTRAL_DEPLOYMENT_NAME='nitro-file-viewer-libreoffice-runtime-1.0.0-rc.1'

export CENTRAL_DEPLOYMENT_ID="$(curl --fail-with-body --silent --show-error \
  --request POST \
  --header "Authorization: Bearer $CENTRAL_AUTH" \
  --form "bundle=@$CENTRAL_BUNDLE;type=application/octet-stream" \
  "https://central.sonatype.com/api/v1/publisher/upload?name=$CENTRAL_DEPLOYMENT_NAME&publishingType=USER_MANAGED")"

curl --fail-with-body --silent --show-error \
  --request POST \
  --header "Authorization: Bearer $CENTRAL_AUTH" \
  "https://central.sonatype.com/api/v1/publisher/status?id=$CENTRAL_DEPLOYMENT_ID"

# Run only after validation, clean-consumer testing from the deployment, and final approval.
curl --fail-with-body --silent --show-error \
  --request POST \
  --header "Authorization: Bearer $CENTRAL_AUTH" \
  "https://central.sonatype.com/api/v1/publisher/deployment/$CENTRAL_DEPLOYMENT_ID"
```

Repeat only after separate approval for Pdfium, setting
`CENTRAL_DEPLOYMENT_NAME` to
`nitro-file-viewer-pdfium-runtime-1.0.0-rc.1` and selecting its reviewed signed
bundle. Unset `CENTRAL_AUTH`, `CENTRAL_BUNDLE`, `CENTRAL_DEPLOYMENT_NAME`,
`CENTRAL_DEPLOYMENT_ID`, and the token variables when each approved operation
finishes. Do not save them in evidence logs.

### CocoaPods

The GitHub runtime archive and corresponding source must already be public at
their immutable URLs. The commands below follow the official
[CocoaPods Trunk guide](https://guides.cocoapods.org/making/getting-setup-with-trunk.html).
Validate the exact signed podspec from the independently reopened source root
before the separately approved push:

```sh
pod spec lint \
  "$NFV_IOS_RELEASE_SOURCE_ROOT/NitroFileViewerLibreOfficeRuntime.podspec" \
  --fail-fast \
  --verbose

pod trunk push \
  "$NFV_IOS_RELEASE_SOURCE_ROOT/NitroFileViewerLibreOfficeRuntime.podspec" \
  --verbose
```

### npm

After Maven Central and CocoaPods resolution pass fresh consumers and the RC
tarball hash still matches the approved manifest, configure npm trusted
publishing for `.github/workflows/publish-npm.yml` and protect the
`npm-release` GitHub environment with required reviewers. npm provenance must
be produced on a supported cloud-hosted CI runner; do not run the publish
command locally. See npm's
[provenance requirements](https://docs.npmjs.com/generating-provenance-statements/)
and [trusted-publisher setup](https://docs.npmjs.com/trusted-publishers/).

After a separate final approval, dispatch the manual workflow with the signed
tag and exact approved tarball digest. The confirmation value is deliberately
bound to both:

```sh
gh workflow run publish-npm.yml \
  --ref v1.0.0-rc.1 \
  -f release_ref=v1.0.0-rc.1 \
  -f expected_sha256=REPLACE_WITH_APPROVED_64_CHARACTER_SHA256 \
  -f dist_tag=next \
  -f confirmation=publish:v1.0.0-rc.1:REPLACE_WITH_APPROVED_64_CHARACTER_SHA256
```

The job rechecks the exact tag and package version, installs the immutable
lockfile without a dependency cache, runs the full release verifier, rebuilds
the npm tarball, compares its SHA-256 to the approved manifest, and only then
invokes `npm publish --provenance`. Dispatching the workflow and approving its
protected environment are external writes and are not authorized by this
report.

The stable `1.0.0` sequence repeats the entire artifact build, manifest,
consumer, fixture, device, and approval process with version `1.0.0`; it must
not merely retag RC bytes.

Repository-only test `tests/release_publication_commands.test.mjs` checks the
approval boundaries, exact iOS create/reopen commands, signed asset list,
Maven/CocoaPods/npm coverage, stable-version warning, non-authorizing checked-in
inputs, and package-excluded draft note. It syntax-checks all six shell blocks
with `bash -n`; it executes none of the commands.

## Approval record

| Approval | State |
| --- | --- |
| Exact `1.0.0-rc.1` manifest accepted | Pending |
| Security, accessibility, performance, and compatibility gates accepted | Pending |
| Legal review of exact Android/iOS binaries | Not approved |
| npm trusted publisher and protected environment | Pending |
| Permission to upload a validation deployment | Not granted |
| Permission to publish GitHub, CocoaPods, Maven, npm, or a tag | Not granted |
