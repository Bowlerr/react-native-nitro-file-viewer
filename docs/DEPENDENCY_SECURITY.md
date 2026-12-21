# Dependency security

The Yarn audit dates from 23 August 2026 and covers an earlier lockfile.
The separate CommonMark queries date from 26 November. The native scans
predate the December engine rebuild. None establishes the current
advisory status of the checkout or release. The NSS libraries in both
engines are debug builds (they report `NSS 3.126 (debug)`; assertions and
the `SSLKEYLOGFILE`/`SSLTRACE` debugging switches are compiled in); an
optimised NSS build is planned for the next engine rebuild.

## Published package boundary

The core package has no npm runtime `dependencies`. React, React Native, and
Nitro Modules are peer dependencies. The 1.0.0 release archive requires
`react-native-nitro-modules` exactly `0.37.1`. The checkout declares `^0.36.5`.
Android pins `org.commonmark:commonmark:0.29.0` and
`org.commonmark:commonmark-ext-gfm-tables:0.29.0` as Gradle runtime
dependencies for local Markdown AST parsing. The tables extension depends only
on the core artifact, which has no transitive runtime dependencies. Both come
from the commonmark-java project and are BSD-2-Clause licensed. Because Android packaging strips
dependency `META-INF` resources, the exact licence from the pinned JAR is also
shipped as
`assets/nitro-file-viewer/licenses/commonmark-0.29.0-BSD-2-Clause.txt` and the
npm package-boundary test requires that asset. The core package built from
the checkout contains the TypeScript/JavaScript wrapper, native source,
integration metadata and documentation. The public 1.0.0 archive also
contains the engine libraries and resources under `native/`. The
[third-party notices](THIRD_PARTY_NOTICES.md) describe the bundled
components, their licences and the separate engine source archive.
Gradle also resolves
`androidx.recyclerview:recyclerview:1.4.0` (with its AndroidX dependencies)
and the Kotlin standard library, both Apache-2.0.

Android also pins the free
`io.github.bowlerr:nitro-file-viewer-pdfium-runtime:1.0.0-rc.1` AAR. It is
deterministically assembled from the four attested Android archives for
PDFium 154.0.8021.0 published by `bblanchon/pdfium-binaries`. The AAR contains
only native binaries plus immutable build arguments, source/build provenance,
the upstream attestation, and the complete notice set; it has no Java/Kotlin
API or transitive dependencies. Gradle verifies the exact AAR SHA-256, API 24
permissionless manifest, four ABI entries, pinned build flags, absence of API
26+ libc symbol versions, and notice inventory before staging only the
requested binaries and metadata. PDFium runs only in the permissionless PDF
worker.

The previously selected `io.legere:pdfiumandroid-core:2.0.3` binary is rejected:
despite its advertised floor, every inspected ABI imports `strtof_l@LIBC_O`
and `strtod_l@LIBC_O`, producing `UnsatisfiedLinkError` on Android API 24. The
reviewed 3.0.4-alpha01 binary has the same incompatibility. The replacement
uses `default_min_sdk_version = 23`, disables V8/XFA, and imports no
`LIBC_O`-or-newer symbols. The independent verifier also requires exact adapter
symbols/dependencies, ELF hardening and alignment, and no private path or
credential marker. Exact pins, MIT/BSD-3-Clause/Apache-2.0 notices, and the
update contract live under `third_party/pdfium-android`; the AAR retains all
18 upstream notice files and the package ships a readable Android notice
summary. The owner released 1.0.0 without qualified legal review.

The repository lockfile also covers the example application, Metro, the React
Native CLI, code generation, linting, tests, and packaging tools. Findings in
that graph are still tracked because they can affect maintainers and CI even
when they are not shipped as viewer runtime code.

Android coverage-guided tests pin
[`com.code-intelligence:jazzer:0.30.0`](https://repo1.maven.org/maven2/com/code-intelligence/jazzer/0.30.0/)
as a Gradle `testRuntimeOnly` dependency. [Jazzer](https://github.com/CodeIntelligenceTesting/jazzer)
is Apache-2.0 licensed and runs only in
the JVM unit-test process; it is excluded from Release runtime classpaths and
the published AAR. Its transitive graph remains part of maintainer/CI audit
scope even though it is not a viewer dependency.

## Recorded dependency checks

The 23 August audit used `yarn npm audit --all --recursive --json`
under Node 24.13.0, Corepack 0.34.5, and Yarn 4.11.0.
The retained local evidence under
`.artifacts/dependency-audit-20260823` binds raw output SHA-256
`3ec1ba8a06a5325cdb084a184e0118f76ff8ead84eb746414881c1e2118636b7`
to lockfile SHA-256
`6842f1aed4abf6a0002a85db120f522b6a5aeac4ba5e4c33665117e23fc60c6e`.
The normalized summary SHA-256 is
`dd849dd12b83ee6a3ec9c04b864ace880cb40f8d71fe040aaf9c6c8d48320a0d`.

- GitHub Advisory Database queries for the Maven coordinates
  `org.commonmark:commonmark` and `org.commonmark:commonmark-ext-gfm-tables`
  (the latter added on 26 November 2026), run on 2026-11-26 at 23:47 UTC for
  version 0.29.0 and again for all versions, returned no published
  vulnerabilities. OSV.dev queries for the same two coordinates, ecosystem
  `Maven`, version 0.29.0 and all versions, also returned none. A control
  query in the same form for `org.apache.logging.log4j:log4j-core` 2.14.1
  returned eight advisories from each source, so an empty answer is a
  database result and not a failed lookup. Only the public Maven coordinates
  were sent. These are
  point-in-time database results, not proof that the parser is vulnerability
  free; the viewer still applies independent source, AST, output, link, and
  deadline controls.

- Updating React Native CLI 20.1.0 to 20.2.0 removed the
  `fast-xml-parser` advisory. CLI 20.2.0 uses the patched parser major.
- Metro 0.87.0 depended on `image-size` 1.2.1. The August review recorded two
  high-severity advisories for malformed ICNS, JXL and HEIF inputs,
  [GHSA-w3rx-r6r6-pgpr](https://github.com/advisories/GHSA-w3rx-r6r6-pgpr)
  and
  [GHSA-5p2g-fcmc-qvqq](https://github.com/advisories/GHSA-5p2g-fcmc-qvqq).
  At review time the advisory range included releases through 2.0.2.
  The review found no patched version in Metro's declared range of
  `^1.0.2`.
- The former example Jest preset brought in `test-exclude`, deprecated
  `glob` 7.2.3 and `inflight` 1.0.6 through its coverage tools.
- The audit reported ESLint 9.39.5 as a moderate deprecation because the
  [ESLint 9 release line reached end of life](https://eslint.org/version-support/).
  It is a direct development-only linter and
  is absent from the viewer runtime. Check compatibility with the pinned
  React Native lint config and plugins before upgrading to ESLint 10.

No audit finding is suppressed in project configuration.
The remaining August disposition for ESLint is recorded in
[`dependency-audit-dispositions.json`](dependency-audit-dispositions.json).
Run the fail-closed collector for each release candidate:

```sh
corepack yarn evidence:dependency-audit \
  --output-dir .artifacts/dependency-audit
```

It writes the exact Yarn NDJSON, stderr, and a normalized summary containing
the command status, hashes, severity totals, dependency paths, and reviewed
dispositions. It rejects malformed output, duplicate or unknown findings,
changed severity/version scope, stale dispositions, and registry/transport
failures. Yarn's expected status 1 is accepted only when all reported findings
exactly match the reviewed registry.

## Exposure and mitigations

The December 2026 lockfile review covered existing Dependabot alerts. Metro
0.87.1 processes build assets without `image-size`. Removing the unused
example Jest preset removed the old coverage dependencies. Applications
resolve their own React Native and Metro versions.

The repository pins `glob` 14.0.9 specifically for `react-native-builder-bob`
0.43.0, whose declared range still selects 13.x. Bob uses it to enumerate
sources and declarations. Remove the override when Bob supports a patched
version, then compare both file sets and the packed output.

The example uses CocoaPods Core 1.15.2, which requires ActiveSupport below 8.
Its locked ActiveSupport 7.2.3.2 is affected by
[GHSA-8474-xrp6-wh69](https://github.com/advisories/GHSA-8474-xrp6-wh69).
The first fixed version, 8.0.5.2, is outside that range. Check the CocoaPods
constraint before upgrading and verify the example's iOS installation. The
example's Ruby bundle is separate from the viewer package.

- CI and release builds must use only reviewed repository assets.
- Pull-request builds from untrusted contributors must run with bounded time
  and memory and without release credentials.
- The lockfile remains committed and dependency updates must rerun both the
  complete audit and the package verification suite.

The checkout's [SBOM tooling](SBOM.md) generates a CycloneDX 1.6 inventory
for the core tarball, including the Pdfium AAR digest and source revision.
For the embedded 1.0.0 engines, use `native/manifest.json` in the release
archive and the [third-party notices](THIRD_PARTY_NOTICES.md).

## Native engine vulnerability review

The 2026-08-17 RC review starts from the verified source-link SBOMs rather than
guessing dependencies from a native binary. The first canonical run used the
now-superseded curl 8.14.1 artifacts. All four retained Android reference inputs
have the same 71 component name/version identities; the retained iOS reference
input has 95:

| Platform              | CycloneDX 1.5 scan-input SHA-256                                   |
| --------------------- | ------------------------------------------------------------------ |
| Android `arm64-v8a`   | `4d34f1bfe60fe4c1a9015be899c8415ac7fe4c1971b3cf36809d6faabc31e21d` |
| Android `armeabi-v7a` | `2c99f54888a9a5befd198ba5a8f69f20b4a73eeaf8c98ed51a52ac3b7919f0a4` |
| Android `x86`         | `4273cbe2c1d4b54d86c2d19e8b92b93038269e994b1b20df08ad358391685b95` |
| Android `x86_64`      | `6e2d2d0ed4e6edf0049a5bd48597105e7528bee5fe93c602bd11aef8dc0f838d` |
| iOS arm64             | `3e258229b84666559da70ba06ddfa6f74fb9e8ed4481b40afac4663f915d5f44` |

Current curl 8.21.0 scan inputs have now been deterministically generated from
the exact refreshed source-link SBOMs. For every platform, the sole component
identity change from its retained reference input is `curl@8.14.1` to
`curl@8.21.0`:

| Platform              | Current CycloneDX 1.5 scan-input SHA-256                           |
| --------------------- | ------------------------------------------------------------------ |
| Android `arm64-v8a`   | `85e887d1a20b279a4cb285edece07526fcbe7a44eb6d8355f2c37c497ea61532` |
| Android `armeabi-v7a` | `590c7ad223a33b4515d611a3fb9652854d1eea740252220a00543dff30f54362` |
| Android `x86`         | `6ccd4fa91aad50754ff00c41a28897e8ee985d4b2a90ac28b7f43b882251941f` |
| Android `x86_64`      | `48dc9d990a8ab6c283ba6f37d12cad492b55b84d47631e8cd0194d6b1a52ad8d` |
| iOS arm64             | `7850d0609671766db90012cf549974155b9e074217c9f0589be3e43da95c5d7e` |

The differential evidence is retained in
`.artifacts/cve-bin-tool-3.4/curl-8.21.0-differential-evidence/manifest.json`.
These inputs do not close the gate by themselves: the patched canonical
scanner must still run online against a fresh NVD cache and then reproduce its
accepted result with networking disabled.

The scan uses cve-bin-tool 3.4, the latest stable upstream release checked on
2026-08-17. Its final patched image is
`sha256:769dac815882787b41658a72aff429d1a5428558f9d2eaa173df01adfb2860e6`
(`linux/amd64`, 1,807,948,346 bytes). The final-stage Dockerfile SHA-256 is
`8fc2b45203167669ba947f06525168775e4f5772d4639cb6080b94d202afe5a2`;
the NVD formatter patch and regression-test SHA-256 values are respectively
`a4505cb6e7adcd04027161be6b439809876a4c8479985b588e6519bae98d9d5c`
and
`c1f8edd8439277e007528457b36f5a63f025e443a3de6d551e6bcfed729a4ccd`.
Although the image build config uses root to install the pinned scanner, every
accepted scan invocation overrides it with UID:GID `502:20`, uses a read-only
root filesystem and input mount, drops all capabilities, sets
`no-new-privileges`, and writes only to the dedicated SSD evidence/cache
mounts.

The online Android run queried NVD API 2.0 only and disabled `CURL`, `EPSS`,
`GAD`, `OSV`, `PURL2CPE`, `REDHAT`, and `RSD`. Its freshly collected database
contains 378,627 NVD severity rows, has SQLite integrity result `ok`, was last
modified at `2026-08-17T21:59:49+0100`, is 508,305,408 bytes, and has SHA-256
`69a23aae509879728bc821501340c1c8e95872c1cb1095d0740cf72aa02addb4`.
The 33,627-byte online Android result has SHA-256
`3ec564c0bd24dd81ad3ec82c6dd2142c6eb8a31ead84b99e5e4ff78d369ea48c`.
A second run used that cache read-only with Docker networking disabled,
`--offline`, and `--update never`; its result is byte-for-byte identical and
the database digest did not change. The 31,742-byte iOS result was produced
offline from the same read-only database and has SHA-256
`b84846271e34ef717868448cea70263d6cdbc818a14af49130ea0ebbc1ba3d1a`.

### Finding disposition

The Android report contains 40 candidates: 6 critical, 15 high, 16 medium, 1
low, and 2 unknown under NVD scoring. The iOS report contains the same
candidates except for two Android-only SQLite findings: 6 critical, 13 high,
16 medium, 1 low, and 2 unknown. Candidate counts are not vulnerability counts
until product identity, version range, build configuration, and runtime
reachability have all been reviewed.

Seven candidates do not apply to the shipped runtime:

- `CVE-2009-3654` is for the Drupal Boost module, not Boost C++ 1.91.0.
- `CVE-2023-39427` and `CVE-2023-39936` are for Ashlar-Vellum
  Graphite/CAD products, not SIL Graphite2 1.3.15.
- `CVE-2006-5201` describes old Sun/Solaris products and versions, not Mozilla
  NSS 3.126.
- `CVE-2026-11979` affects the interactive `xmlcatalog --shell` utility. The
  runtime links libxml2 but neither packages nor invokes that executable.
- Android-only `CVE-2026-11822` and `CVE-2026-11824` require SQLite's optional
  FTS5 extension. The retained build records contain no
  `SQLITE_ENABLE_FTS5`, and the packaged `libsqlite3.so` has no FTS5 API,
  implementation symbol, or compile-option string. The affected extension is
  not compiled into the candidate.

The remaining 33 candidates all match the retained pre-refresh curl 8.14.1
binaries. The NVD report rates these 16 as critical or high, so those binaries
remain release blockers:

- `CVE-2025-9086`;
- `CVE-2026-10536`, `CVE-2026-11856`, and `CVE-2026-12064`;
- `CVE-2026-3805`, `CVE-2026-5773`, `CVE-2026-6276`, and `CVE-2026-8286`;
- `CVE-2026-8924`, `CVE-2026-8926`, `CVE-2026-8927`, and `CVE-2026-8932`;
- `CVE-2026-9079`, `CVE-2026-9080`, `CVE-2026-9545`, and `CVE-2026-9547`.

The other 17 version-matched curl candidates are also retained, not
suppressed:

- `CVE-2025-10148`, `CVE-2025-10966`, `CVE-2025-13034`,
  `CVE-2025-14017`, `CVE-2025-14524`, `CVE-2025-14819`,
  `CVE-2025-15079`, and `CVE-2025-15224`;
- `CVE-2026-1965`, `CVE-2026-3783`, `CVE-2026-3784`,
  `CVE-2026-4873`, `CVE-2026-5545`, `CVE-2026-6253`,
  `CVE-2026-6429`, `CVE-2026-7168`, and `CVE-2026-8458`.

The review associated the curl findings with transfers or configured curl
options. The Android library declares no `INTERNET` permission, but the
Office worker inherits the host app's permissions, including network access
when granted. The iOS loader restricts remote hosts and external updates.
These controls limit exposure. The review did not prove that every
affected path was unreachable. The
[8.14.1 vulnerability table](https://curl.se/docs/vuln-8.14.1.html) was the
basis for the 33 historical version matches. The shipped Android engine
omits curl. The source tree pins curl 8.21.0 for iOS with the
official LibreOffice integration from upstream commit
[`57d226bd2153174508b1801f34aeb9caf45dd8c1`](https://github.com/LibreOffice/core/commit/57d226bd2153174508b1801f34aeb9caf45dd8c1),
tarball SHA-256
`aa1b66a70eace83dc624508745646c08ae561de512ab403adffb93ac87fc72e6`,
project patch SHA-256
`6c00989dc800d25232089c57cfb556ae2acaaca0c1a0886e46d48e3044783460`,
and cumulative security-manifest identity
`4f9b066a1ade9adb48a63b8685255f7dcd7e9e6cb0bf47746362ebc97a3d0387`.
The offline iOS build also binds the target-specific no-TLS compatibility
patch SHA-256
`3ac0a66e6e188c5321e6b0ccc274dd7036d8142dc088edebe0a7b74d73d23165`
through iOS compatibility-manifest identity
`2b4b1633271f5a1063a222b17f6f03402484d1d5f2636112dbffbf864afd6a8d`;
this keeps the Android security identity unchanged while making curl 8.21.0's
intentional CPiOS no-OpenSSL configuration explicit and reproducible. The iOS
identity also binds the shared deterministic bundled-ZXing configure patch.
The August analysis attributed the inputs it examined for four Android
ABIs and the iOS arm64 runtime. The historical `SEC-07` gate remains
`PARTIAL` until the current Android and iOS artifacts
pass online and network-disabled scans with zero unresolved critical/high
findings. A future qualified,
approved VEX may add reachability context, but it must not erase the raw scan.

A post-restart reproduction on 2026-08-26 reran the pinned scanner image
against all five August inputs with Docker networking disabled and the
database/input mounts read-only. The four Android reports are byte-identical,
and all five normalized reports reproduce the independently retained 21 August
results exactly. The database remains byte-identical and passes SQLite
integrity checking. Exact-AAR probes also reconfirm zero FTS5 symbols, strings,
or compile options in every ABI library, and neither exact mobile archive
contains an `xmlcatalog`/`usershell` entry. The self-contained manifest is
`.artifacts/cve-bin-tool-3.4/curl-8.21.0-offline-current-20260826/manifest.json`
(SHA-256
`fbe3bc031ba2ad1af26b7d1993d1dbd104d794fe136f0282323f7d51cc1b89b4`);
its 22-entry evidence ledger has SHA-256
`4b64976bc50dff7625ff1dbdf726f72fbb569c7e2e26a5a282ebb96bb81ee10c`.
This does not close the gate because the retained database is dated 17 August
and a fresh online refresh would externally disclose unpublished SBOM component
metadata; that step was not attempted without explicit approval.

This evidence is deliberately NVD-only and point-in-time. It does not claim
coverage from disabled databases, prove the absence of unknown defects, or
turn imperfect name matching into source analysis. Raw inputs, database, and
reports remain outside the npm package under `.artifacts/cve-bin-tool-3.4` and
must be bound into the final external RC manifest.
