# Maven Central preparation

## Split package 1.0.1

The 1.0.1 package uses two Maven coordinates.

- `io.github.bowlerr:nitro-file-viewer-libreoffice-runtime:1.0.1`
- `io.github.bowlerr:nitro-file-viewer-pdfium-runtime:1.0.0-rc.1`

Use the staged release directory containing the npm tarball, native
artifacts, runtime pins and top-level `SHA256SUMS`. Supply the separately
verified npm digest. The PDFium input directory must contain the four
archives and the attestation from the
[PDFium pin](../../../third_party/pdfium-android/README.md). Keep its
original audited directory name. Choose a new output directory outside
both input trees. All three paths must be absolute.

```sh
export NFV_EXPECTED_NPM_SHA256='<independently verified SHA-256>'
node scripts/repository/maven/prepare-unsigned-registry-central-bundles.mjs \
  --candidate "$CANDIDATE" --upstream-root "$PDFIUM_INPUTS" --output "$OUTPUT"

node scripts/repository/maven/prepare-unsigned-registry-central-bundles.mjs \
  --verify-existing "$OUTPUT"
```

The preparer verifies the staged candidate offline against
[`registry-1.0.1.json`](registry-1.0.1.json) and the runtime pins. Each
output directory contains a separate unsigned ZIP, receipt and checksums.
Each ZIP contains the AAR, POM, Gradle metadata, SBOM, provenance, sources
JAR and Javadoc JAR, plus four checksums per file. The sources include
public native headers and the source references. The Javadoc index
describes the native interface because neither AAR exposes a Java API.
See the [Central requirements](https://central.sonatype.org/publish/requirements/)
and [bundle layout](https://central.sonatype.org/publish/publish-portal-upload/).

These packets contain no signatures. For the [approval-gated signer](#approval-gated-signing),
use `--coordinate registry-libreoffice --prepared "$OUTPUT/libreoffice"`
or `--coordinate registry-pdfium --prepared "$OUTPUT/pdfium"`. Use the same
selector for independent verification. Each authorization must bind the
new manifest, its own unsigned ZIP and its own preparation receipt. The
older PDFium packet has the same Maven coordinate but different classifiers
and a different manifest. Its approval cannot be reused.

## Historical 1.0.0-rc.1 packets

The following commands apply only to the frozen combined Maven repository
and its original auxiliary files.

### LibreOffice

`prepare-unsigned-libreoffice-central-bundle.mjs` prepares the default engine
coordinate:

`io.github.bowlerr:nitro-file-viewer-libreoffice-runtime:1.0.0-rc.1`

Its anchored exact-current manifest pins the complete combined Maven root, the
five LibreOffice primaries, current AAR/SBOM/provenance identities, COKit
headers, corresponding-source archive/ledger/build-support identities,
additive Manifest I, and the non-approving legal handoff. Manifest H remains
an immutable predecessor. The existing
`scripts/libreoffice/package-maven-central-bundle.sh` is hard-retired at entry:
it exits before input inspection or signing and redirects maintainers to the
shared exact-packet signer described below. Its former signing implementation
has been removed from the wrapper. The frozen npm `package.json` still names
that excluded path; changing the package-script entry would change the frozen
RC identity, so the small fail-closed wrapper preserves the package while
removing the bypass. This preparer does not sign or weaken that requirement.

Run from the repository root using only absolute paths:

```sh
node scripts/repository/maven/prepare-unsigned-libreoffice-central-bundle.mjs \
  --maven-root "$PWD/.artifacts/maven-bowlerr-identity-combined-a-20260904" \
  --release-evidence-manifest "$PWD/.artifacts/release-evidence-bowlerr-identity-20260904-i/manifest.json" \
  --legal-handoff "$PWD/.artifacts/legal-review-bowlerr-identity-20260904-a/legal-review-handoff.json" \
  --output "$PWD/.artifacts/maven-central-libreoffice-bowlerr-identity-unsigned-20260904-a"

node scripts/repository/maven/prepare-unsigned-libreoffice-central-bundle.mjs \
  --verify-existing \
  "$PWD/.artifacts/maven-central-libreoffice-bowlerr-identity-unsigned-20260904-a"
```

Exact preparation invokes the existing AAR and Maven-attestation verifiers with
temporary extraction constrained to the external-SSD project artifacts root.
The retained A/B output is byte-identical, has 35 entries and zero signatures,
and records `UNSIGNED_NON_PUBLISHABLE` in its receipt.

### Pdfium

`prepare-unsigned-pdfium-central-bundle.mjs` prepares maintainer evidence for
exactly one frozen coordinate:

`io.github.bowlerr:nitro-file-viewer-pdfium-runtime:1.0.0-rc.1`

It is intentionally not a publishing tool. It has no signing or upload path,
rejects `NFV_MAVEN_GPG_KEY_ID`, emits no `.asc` entries, and records the legal
and release holds in a deterministic receipt. A Central publication still
requires a separately reviewed process after legal approval and production
signing authorization.

The checked-in `pdfium-1.0.0-rc.1-exact-current.json` pins the complete Maven
ledger, the five existing Pdfium Maven primaries, AAR/native structure,
retained upstream archives and decoded DSSE Android subjects, additive
Manifest I, and the legal-review handoff. Its SHA-256 is also anchored in the
executable. The
Sigstore bundle is replayed only by pinned file hash, decoded subjects, and
binary revision; this tool does not perform cryptographic Sigstore identity or
transparency-log verification.

Run from the repository root, using only absolute paths:

```sh
node scripts/repository/maven/prepare-unsigned-pdfium-central-bundle.mjs \
  --maven-root "$PWD/.artifacts/maven-bowlerr-identity-combined-a-20260904" \
  --upstream-root "$PWD/.artifacts/pdfium-android-154.0.8021.0-upstream-20260826" \
  --release-evidence-manifest "$PWD/.artifacts/release-evidence-bowlerr-identity-20260904-i/manifest.json" \
  --legal-handoff "$PWD/.artifacts/legal-review-bowlerr-identity-20260904-a/legal-review-handoff.json" \
  --output "$PWD/.artifacts/maven-central-pdfium-bowlerr-identity-unsigned-20260904-a"
```

Use the independent reopen path after moving or sealing an output:

```sh
node scripts/repository/maven/prepare-unsigned-pdfium-central-bundle.mjs \
  --verify-existing "$PWD/.artifacts/maven-central-pdfium-bowlerr-identity-unsigned-20260904-a"
```

The output directory is created by atomic rename and contains:

- the deterministic unsigned ZIP;
- its SHA-256 sidecar;
- a SHA-256 ledger for all 35 Maven ZIP entries;
- `preparation-receipt.json`; and
- a root `SHA256SUMS` binding the other four output files.

The ZIP contains the five frozen primaries plus deterministic sources and
javadoc JARs. Each of those seven primaries has MD5, SHA-1, SHA-256, and
SHA-512 checksum sidecars. Checksum algorithms required by Central are emitted
as transport metadata; they are not signatures and do not authorize upload.

This directory is excluded from the consumer npm package by the existing
`scripts/repository/` package-boundary rule. Do not relocate the tool into an
npm-included path.

## Approval-gated signing

`sign-prepared-central-bundle.mjs` is the shared LibreOffice/Pdfium signing
path. It does not prepare a coordinate from loose Maven files. Before it can
sign, it independently reopens the selected exact-current unsigned packet with
that coordinate's verifier and checks its bundle, receipt, ledgers, primaries,
and four checksum companions.

The signer also requires all of the following:

- a separate authorization JSON whose SHA-256 is independently supplied in
  `NFV_MAVEN_SIGNING_AUTHORIZATION_SHA256`;
- exact manifest, unsigned bundle, and unsigned preparation-receipt hashes;
- approved legal-review and release-approval evidence files whose stable,
  regular-file SHA-256 values match the authorization, plus their approvers and
  canonical timestamps;
- a full uppercase 40-hex production signing fingerprint supplied separately
  in `NFV_MAVEN_GPG_KEY_FINGERPRINT`; and
- explicit `false` values for upload and publication authorization.

The frozen non-approving legal handoff cannot be reused as approved evidence.
`signing-authorization.example.json` is deliberately non-authorizing and will
fail validation. Do not turn it into an approval record without qualified
legal review, release-owner approval, and the required explicit production
signing authorization.

After approval, choose the selector and path for the intended packet.
The following command illustrates the historical LibreOffice packet.

```sh
export NFV_MAVEN_GPG_KEY_FINGERPRINT='<FULL_40_HEX_SIGNING_FINGERPRINT>'
export NFV_MAVEN_SIGNING_AUTHORIZATION_SHA256='<SHA256_OF_APPROVED_AUTHORIZATION_JSON>'

node scripts/repository/maven/sign-prepared-central-bundle.mjs \
  --coordinate libreoffice \
  --prepared "$PWD/.artifacts/maven-central-libreoffice-bowlerr-identity-unsigned-20260904-a" \
  --authorization '/absolute/path/to/approved-authorization.json' \
  --legal-approval '/absolute/path/to/legal-approval-evidence' \
  --release-approval '/absolute/path/to/release-approval-evidence' \
  --output '/absolute/path/to/new-signed-validation-only-evidence'
```

Use `--coordinate pdfium` with the exact-current Pdfium packet for that
coordinate. Independently reopen the result with the same public fingerprint,
authorization digest, unsigned packet, authorization file, and both approval
evidence files:

```sh
node scripts/repository/maven/sign-prepared-central-bundle.mjs \
  --coordinate libreoffice \
  --prepared "$PWD/.artifacts/maven-central-libreoffice-bowlerr-identity-unsigned-20260904-a" \
  --authorization '/absolute/path/to/approved-authorization.json' \
  --legal-approval '/absolute/path/to/legal-approval-evidence' \
  --release-approval '/absolute/path/to/release-approval-evidence' \
  --verify-existing '/absolute/path/to/signed-validation-only-evidence'
```

Creation rejects Central credentials, disables GPG automatic key retrieval,
forces the exact signing-capable fingerprint, adds and verifies exactly seven
detached signatures, and emits a 42-entry bundle plus ledgers and a signing
receipt. Reopen needs the authorized public key, not the secret key, and
replays both the original coordinate-specific packet and the signed output.
Both modes reject missing, changed, or symlinked approval evidence. The receipt
binds each approval file by byte size and SHA-256 but deliberately omits local
absolute paths.
The output status remains
`SIGNED_VALIDATION_ONLY_NON_PUBLISHABLE`: it has no network, remote validation,
upload, or publication implementation. Those external writes require separate
approval after the signed packet is reviewed and clean consumers pass.

Unset both `NFV_MAVEN_*` variables after the approved local operation. Do not
save private-key material or credentials in evidence logs.
