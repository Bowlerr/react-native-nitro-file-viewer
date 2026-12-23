# Software bill of materials

## Shipped 1.0.0 archive

Use `native/manifest.json` inside the release archive for the shipped
inventory. The [third-party notices](THIRD_PARTY_NOTICES.md) explain which
resources and libraries changed after the platform SBOMs were generated.
The historical scans below predate the December rebuild.

## Core package from a source checkout

The checkout produces a CycloneDX 1.6 SBOM for a newly packed core
tarball. This workflow assumes separate native artifacts.

```sh
corepack yarn sbom
```

The command performs a real `npm pack`, applies the same package-boundary
policy as release verification, hashes the resulting archive with SHA-256, and
writes `.artifacts/sbom/react-native-nitro-file-viewer.cdx.json`. Set
`SOURCE_DATE_EPOCH` to whole Unix seconds when a reproducible metadata timestamp
is required.

The core SBOM records the npm package identity, repository, version and archive
hash. It includes the three host-supplied peers, Android CommonMark and GFM
tables 0.29.0, the Android PDFium AAR and source revision, the Collabora source
revision and patch checksums, and digests for the external Android and iOS
Office packages, SBOMs and provenance.

### Reading licence data for the split package

Read the `licenses` fields alongside the component properties and
[third-party notices](THIRD_PARTY_NOTICES.md).

- `nitro-file-viewer:license-scope` limits MIT to the package core and MPL-2.0
  to the Office engine core. The PDFium expression summarises the primary
  licences. Bundled libraries, fonts and data retain additional terms.
- `nitro-file-viewer:license-checked-version` identifies the development
  version checked for each npm peer. Verify the versions your app resolves.
- Each `nitro-file-viewer:npm-notice` gives a path relative to the installed
  npm package. Each `nitro-file-viewer:archive-notice` gives a path inside
  that component's AAR or ZIP. Preserve repeated properties, including the
  source instructions and the iOS worksheet patch.

For 1.0.1 these paths identify 18 files in PDFium, 13 in Android Office and
12 in iOS Office. File hashes in separate runtime inventories establish file
identity. Use the notice files to check applicable terms and acknowledgements.

### Native runtime references

The generator refuses to emit an SBOM when the npm tarball violates the package
boundary, contains forbidden native artifacts, or lacks required runtime
source.

The source build resolves the PDFium AAR through Gradle. The 1.0.0 release
archive includes it under `native/android/`. The staged AAR is
12,448,019 bytes with SHA-256
`24539184a898162e50f0f2b5f433b1a5ba43ad4f2a0c76924d01a0571356f625`.
Its own CycloneDX 1.6 sidecar inventories all four `libpdfium.so` hashes and
binds PDFium 154.0.8021.0 to source revision
`784a524ddaa26d86c0f499625b97902095c26dfe` and the attested binary-build
revision `9dd99a8991bed3a2f37658a31bcd5b403800fd03`. The Gradle pre-build verifier
fails if the downloaded artifact digest, build flags, API symbol contract,
notice set, or any required ABI differs. Release APK/AAB SBOM workflows must
still reconcile the final packaged/split native files to this component.

The 1.0.1 npm package references separate Office runtimes. Its
[runtime pins](../third_party/libreoffice/runtime-artifacts.env) give the
SHA-256 digests for the Android AAR, iOS ZIP and podspec, and each platform's
SBOM and provenance. Use the [source record](../third_party/libreoffice/SOURCE_CORRESPONDENCE.md)
to interpret the base builds and the iOS patch.

## Native engine inventories

The iOS and Android Office runtimes have their own CycloneDX 1.6 sidecars.
The following command regenerates the inventory of an assembled engine tree.

```sh
corepack yarn sbom:libreoffice-runtime \
  --runtime /absolute/path/to/assembled-runtime \
  --platform ios \
  --output /absolute/path/to/libreoffice-ios-arm64.cdx.json
```

Use `--platform android` for an assembled Android runtime. The output must be
outside the runtime directory so the SBOM cannot accidentally inventory itself.
Set `SOURCE_DATE_EPOCH` for a reproducible timestamp.

The generator fails closed unless the runtime metadata exactly matches the
repository's pinned engine repository, full revision and applicable patch
hashes. It also verifies the complete iOS static-library list or every declared
Android ABI, its packaged attestation, security/compatibility-patch identities,
and exact repository-pinned NDK archive and revision provenance (currently
NDK r27b, `27.1.12297006`), requires all four redistribution notices,
rejects symlinks and special files, and streams every distributable file through
SHA-256. The resulting SBOM contains:

- one component per native archive/shared library, font, dictionary, filter or
  service registry, header, notice, metadata file and other runtime resource;
- the size, relative path, artifact category and SHA-256 of every file;
- a deterministic whole-tree digest over each path, size and file digest; and
- the exact platform, source revision, applicable patch checksums, source
  repository, and Android NDK revision where applicable.

A combined Android runtime may contain only supported ABI directories declared
by its ABI manifests, and all ABIs must use the same NDK revision. The
multi-ABI merger re-generates the sidecar after it has compared shared assets
and revalidated every ABI; partial-runtime SBOMs are build evidence, not a
substitute for the final merged inventory.

Every fresh engine assembly also emits a fail-closed source-link SBOM while the
original build records, linker inputs, object manifests, dependency files, and
source archives still exist. It can be regenerated explicitly with:

```sh
corepack yarn sbom:libreoffice-source-link \
  --engine /absolute/path/to/collabora-checkout/engine \
  --runtime /absolute/path/to/assembled-runtime \
  --platform android \
  --abi arm64-v8a \
  --output /absolute/path/to/arm64-v8a.cdx.json
```

Use `--platform ios` without `--abi` for the iOS device runtime. The source-link
generator hashes every observed upstream archive, evaluates LibreOffice's final
mobile linker manifest, attributes direct and generated archives through
object lists and compiler dependency files, maps packaged fonts to their
source, and fails when any final native input is unattributed. Assembly pins
its timestamp to `ENGINE_SOURCE_DATE_EPOCH`. The matching verifier recomputes
the final native hashes and checks the complete CycloneDX dependency graph;
runtime-SBOM generation and Android AAR verification both invoke it.

For scanners that accept only CycloneDX 1.5, derive a scan inventory from a
verified source-link SBOM rather than weakening the release SBOM:

```sh
corepack yarn sbom:libreoffice-vulnerability-input \
  --input /absolute/path/to/arm64-v8a.cdx.json \
  --output /absolute/path/to/arm64-v8a-scan-input.cdx.json
```

The converter requires zero unattributed link inputs, selects only linked code
and packaged runtime resources, requires scanner-compatible component versions,
binds the output to the source-link SBOM SHA-256, and preserves the original
component references as properties. It maps the Collabora monorepo component
to LibreOffice for vulnerability matching but does not guess CPEs or suppress
findings. Pin the scanner and database, retain their hashes and update time,
triage every result against the exact source archive, and repeat the scan with
networking disabled before accepting release evidence.

Release-maintainer scanner definitions live under
`scripts/libreoffice/cve-bin-tool` and are excluded from the npm consumer
tarball. They pin the latest stable cve-bin-tool release verified on
2026-08-17, version 3.4, and apply tested compatibility fixes for the current
NVD API 2.0 count endpoint, bounded public-rate-limit retries, sequential page
collection, and future NVD records without a numeric CVSS score. The final
container must run as a non-root user with a read-only root filesystem and
input mount, all capabilities dropped, and `no-new-privileges`. The online run
uses a fresh cache; accepted Android evidence must replay byte-for-byte with
Docker networking disabled, `--offline`, and `--update never`, and iOS must be
scanned offline from that same retained database. This is deliberately an
**NVD-only** result; it neither suppresses findings nor claims coverage from the
disabled `CURL`, `EPSS`, `GAD`, `OSV`, `PURL2CPE`, `REDHAT`, or `RSD` sources.

The exact-file and source-link SBOMs are complementary. The analysis of the
Android and iOS builds using curl 8.21.0 attributed every input it examined.
The iOS CycloneDX 1.5 scanner input contained 95 components, measured
87,189 bytes and had SHA-256
`7850d0609671766db90012cf549974155b9e074217c9f0589be3e43da95c5d7e`.
The retained pre-refresh cve-bin-tool 3.4 NVD-only Android scan contains 40
candidates and replays byte-for-byte with networking disabled; the iOS scan
from the same read-only database contains 38. Seven candidates are
dispositioned as wrong product, unshipped utility, or uncompiled optional
SQLite FTS5 code. The other 33 match the retained curl 8.14.1 binaries,
including 16 rated critical/high by NVD. The source pin now requires curl
8.21.0 through the cumulative security manifest. Both platforms still need
fresh online and network-disabled scans in the hardened container. Exact historical
report, database, input, scanner, and triage evidence is recorded in
[Dependency security](DEPENDENCY_SECURITY.md). Do not describe an
engine-enabled 1.0 binary as fully SBOM-complete until the rebuilt artifacts,
generated licence inventory, corresponding-source publication, and final
external RC manifest all agree.
