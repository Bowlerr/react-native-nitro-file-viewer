# Release-owner size acceptance

## Preparing the 1.0.1 measurements

Keep the verified staging tree under `candidate/` in a private work directory.
Retain the npm and Yarn clients under `npm/` and `yarn/` with the lockfiles
and unsigned Release APK and AAB at their standard Gradle output paths.
Use `npm-derived/` and `yarn-derived/` for Xcode's corresponding Release
device build directories. Preserve the entire `NitroFileViewerExample.app`
for each client, including the executable and JavaScript bundle.

Run these commands with a new output directory per client. Keep each proposal
beside its own inputs and record the tested commit and toolchain separately.

```sh
node scripts/repository/release/measure-registry-client.mjs "$WORK" npm "$WORK/npm-sizes"
node scripts/repository/release/measure-registry-client.mjs "$WORK" yarn "$WORK/yarn-sizes"
```

Each run reads the nine artifacts and creates `candidate.json` and
`proposal.json`. The proposal permits zero growth and awaits owner review.
The fixed 576 KiB npm cap still applies. A measurement records the bytes
present on disk. Independently verify the package, provenance and native
dependencies, and confirm that both apps were built from the approved
inputs before authorizing anything. A new build requires a new measurement.

## Acceptance requirements

`accept-release-size-baseline.mjs` converts a reviewed pending size proposal
into an authenticated local baseline only after it verifies all of these
independent inputs:

- the unchanged pending proposal;
- its corresponding candidate size manifest;
- the final schema-v2-or-newer exact-release evidence manifest;
- a separately hash-pinned owner authorization;
- the authorization's detached GPG signature from the exact configured public
  key.

The authorization binds the release, proposal, candidate manifest, final
evidence, owner, canonical acceptance time, growth basis points, artifact
count, and exact signing-key fingerprint. Its `externalOperations` flags must
keep upload and publication unauthorized. The tool has no network, upload, or
publication implementation and does not require a secret key.

The checked-in `size-acceptance-authorization.example.json` is intentionally
`not-approved`, has no owner, time, evidence digest, or key, and cannot pass.
Do not edit that example into an approval. Create a separate reviewed file
outside the repository after the final release identity is frozen.

## Approved local sequence

Only after the release owner has approved the exact inputs, sign the separate
authorization and record its SHA-256:

```sh
export NFV_RELEASE_SIZE_OWNER_GPG_FINGERPRINT='<FULL_40_HEX_OWNER_FINGERPRINT>'
export NFV_RELEASE_SIZE_ACCEPTANCE_AUTHORIZATION_SHA256='<SHA256_OF_APPROVED_AUTHORIZATION_JSON>'

gpg --batch \
  --no-auto-key-retrieve \
  --auto-key-locate clear \
  --armor \
  --local-user "$NFV_RELEASE_SIZE_OWNER_GPG_FINGERPRINT!" \
  --detach-sign \
  --output '/absolute/path/to/approved-size-authorization.json.asc' \
  '/absolute/path/to/approved-size-authorization.json'

node scripts/repository/release/accept-release-size-baseline.mjs \
  --proposal '/absolute/path/to/accepted-size-baseline.proposal.json' \
  --candidate '/absolute/path/to/candidate-size-manifest.json' \
  --evidence '/absolute/path/to/final-evidence-manifest.json' \
  --authorization '/absolute/path/to/approved-size-authorization.json' \
  --authorization-signature '/absolute/path/to/approved-size-authorization.json.asc' \
  --output '/absolute/path/to/new-size-acceptance-packet'
```

Independently reopen the immutable packet with the same external inputs and
public key:

```sh
node scripts/repository/release/accept-release-size-baseline.mjs \
  --proposal '/absolute/path/to/accepted-size-baseline.proposal.json' \
  --candidate '/absolute/path/to/candidate-size-manifest.json' \
  --evidence '/absolute/path/to/final-evidence-manifest.json' \
  --authorization '/absolute/path/to/approved-size-authorization.json' \
  --authorization-signature '/absolute/path/to/approved-size-authorization.json.asc' \
  --verify-existing '/absolute/path/to/new-size-acceptance-packet'
```

The five-file output contains the accepted baseline, authorization, detached
signature, non-publishing receipt, and checksum ledger. Acceptance establishes
the size baseline only. It does not approve a release, tag, upload, signature
of distribution artifacts, or publication.

## npm approval

Keep working records and review evidence outside the checkout. After every
check passes, bind the record to the signed tag's commit and the approved
package and native digests. Generate a receipt locally.

```sh
node scripts/verify-release-readiness.mjs --file "$LOCAL_REVIEW" \
  --npm-sha256 "$NFV_EXPECTED_NPM_SHA256" --emit-approval
```

The receipt contains the commit, artifact digests, completed check names
and references to the local record. Only this receipt belongs in the
`NFV_RELEASE_APPROVAL` variable of the `npm-release` environment.
Never upload the working record. The publishing workflow requires a matching
receipt before it can install dependencies or publish.
