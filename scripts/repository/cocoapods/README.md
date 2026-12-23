# iOS runtime release verification

## Preparing the 1.0.1 registry package

Start with the complete unsigned registry stage, including `SHA256SUMS`.
Set `STAGE` to its absolute path and `REVIEW` to a private directory
outside the checkout. Use a new file for each draft.

```sh
umask 077
set -C
node scripts/repository/cocoapods/sign-ios-runtime-release-root.mjs \
  --prepare-registry "$STAGE/ios" > "$REVIEW/ios-pending.json"
```

The command verifies the pinned manifest and stage ledger, runs the
cross-platform archive verifier, then reopens the ZIP, podspec, runtime
SBOM and provenance. The ZIP contains both arm64 source-link inventories.
The draft carries no approval or signing identity. Preparation uses no
signing key. A failed verification can leave an empty redirected file.

For an independently approved 1.0.1 authorization, use
`--registry-root "$STAGE/ios"` in place of `--root` in the signing and
reopening instructions below. This selects four detached signatures.
The authorization digest, signing fingerprint and separate evidence
requirements still apply. Changing a staged file requires verification
and review of the new manifest and ledger before signing.

The 1.0.1 archive targets arm64 on iOS devices and Apple Silicon
Simulators. Check the actual app link flags. Forcing every archive member
into the link with `-all_load` or `-force_load` can select both ICU data
definitions of `_icudt78_dat`. Retain normal archive selection and test
the final consumer app.

## Legacy 1.0.0-rc.1 layout

`verify-ios-runtime-release-root.mjs` independently reopens a completed
LibreOffice iOS runtime staging root. It does not build an engine, modify the
root, resolve a pod, contact GitHub or CocoaPods, sign an artifact, or publish.

The verifier is anchored to
`ios-runtime-1.0.0-rc.1-exact-current.json`. It requires exactly 11 regular,
non-symlink files and verifies:

- the runtime ZIP, podspec, exact-file SBOM, source-link SBOM, provenance, five
  SHA-256 sidecars, and five-entry primary ledger;
- every pinned byte count and SHA-256;
- the HTTPS GitHub Release asset URL and archive digest in the podspec;
- the iOS 15.1 floor, canonical XCFramework/resource paths, licence notice,
  absence of pod dependencies, credentials, and local or insecure URLs;
- CycloneDX identities, component counts, runtime-tree binding, 355 link
  inputs, 94 observed sources, and zero unmapped link inputs;
- engine revision, curl and patch identities, device/stub slices, and source
  linkage in provenance; and
- the complete XCFramework/archive structure through the existing native
  archive verifier, including slices, symbols, resources, notices, privacy,
  unsafe paths, symlinks, forbidden material, and build-path/secret leakage.

Run from the repository root against either retained exact-current root:

```sh
node scripts/repository/cocoapods/verify-ios-runtime-release-root.mjs \
  --verify-existing \
  "$PWD/.artifacts/ios-runtime-zxing-current-1.0.0-rc.1-20260825-a"
```

The result must remain `UNSIGNED_NON_PUBLISHABLE`, with zero signature files
and `releaseReady`, `productionSigned`, `legalApproved`, network, upload, and
publication fields all false. A passing local replay does not prove that the
GitHub Release asset or CocoaPods pod is public, authentication-free, signed,
legally approved, remotely resolvable, or authorized for publication.

## Approval-gated signature overlay

`sign-ios-runtime-release-root.mjs` is a local, offline signing boundary for a
future approval window. It does not modify or copy the 247,619,465-byte release
root. After independently reopening that root, it can create a separate
seven-file overlay containing five armored detached signatures, a canonical
signing receipt, and `SHA256SUMS`.

Signing fails closed unless all of these inputs agree:

- the exact-current manifest and all five primary release-asset identities;
- a separate authorization JSON whose SHA-256 is independently supplied in
  `NFV_IOS_RELEASE_SIGNING_AUTHORIZATION_SHA256`;
- a full uppercase 40-hex GPG fingerprint supplied in
  `NFV_IOS_RELEASE_GPG_KEY_FINGERPRINT` and repeated by the authorization;
- approved legal-review and release-approval records with canonical
  timestamps, named approvers, and matching regular-file evidence; and
- explicit `false` values for upload and publication authorization.

The frozen non-approving legal handoff cannot be reused as approved evidence.
`ios-signing-authorization.example.json` is deliberately non-authorizing and
cannot enable signing.

After the required approval evidence exists, create a local validation-only
overlay with:

```sh
NFV_IOS_RELEASE_GPG_KEY_FINGERPRINT='<40-hex fingerprint>' \
NFV_IOS_RELEASE_SIGNING_AUTHORIZATION_SHA256='<authorization sha256>' \
node scripts/repository/cocoapods/sign-ios-runtime-release-root.mjs \
  --root '/absolute/path/to/exact-current-release-root' \
  --authorization '/absolute/path/to/approved-authorization.json' \
  --legal-approval '/absolute/path/to/legal-approval-evidence' \
  --release-approval '/absolute/path/to/release-approval-evidence' \
  --output '/absolute/path/to/new-signature-overlay'
```

The tool verifies each signature immediately, reopens the entire result before
an atomic rename, removes temporary output on failure, and never records local
input paths in the receipt. The result remains
`SIGNED_VALIDATION_ONLY_NON_PUBLISHABLE`: it is not a release, upload, remote
resolution proof, or publication authorization.

Independently reopen a retained overlay using only the public GPG key by
repeating the command with `--verify-existing` instead of `--output`. Reopen
rechecks the exact source root, separately anchored authorization digest,
approval evidence, ledger, receipt, and all five detached signatures. GitHub,
CocoaPods, and Maven credentials must be unset for either CLI mode.

The current exact RC roots remain unsigned. Only synthetic fixture roots and a
disposable test key have exercised this signing path.
