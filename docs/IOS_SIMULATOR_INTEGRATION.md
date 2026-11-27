# Apple Silicon iOS Simulator integration — current working state

Status: **source/tooling integration in progress; not a release artifact**.
The frozen 1.0.0 candidate, its iOS device runtime, and their sealed evidence
remain unchanged. No combined successor XCFramework has been built or tested.

## Dated input and current overlap

The 27 August 2026 isolated Simulator spike passed an
11-group, 40-document Simulator matrix and a nine-replacement/three-close
lifecycle test. Its final experimental archive is SHA-256
`8edd432e4ee23e81181107fab18876ce85efef374bb4d03f60bf77669f8c7aa0`.
That archive has a real arm64 Simulator engine and an x86_64 stub, but **no
device slice**. It is reference/input only.

Since the spike, the main repository introduced the production iOS renderer,
C++ bridge, runtime distribution scripts, and release candidate on 4 September;
added exact-URI XCTest input/integrity handling on 21 September; and changed
native encrypted-document policy on 21–22 September. The current uncommitted
native work also adds a typed authenticated-import budget API and per-open
password-reply API to COKit. Neither the August Simulator engine nor the
frozen device engine exports these new symbols. Both real slices must be
rebuilt from one reviewed successor source identity before a current consumer
can link against a combined artifact.

Patch 0001's macro/read-only/network restrictions and curl/ZXing compatibility
are already represented by the main repository's pinned security and iOS
compatibility patch sets; the dated patch was not applied wholesale to the
dirty engine checkout. Patch 0002's ICU/bootstrap setup and exact XCTest
text-entry helpers already have equivalent or stronger current implementations.
Its broad C ABI exception boundary has now been ported as a source draft:
all 16 error-bearing C exports catch escaping C++ exceptions, use bounded
allocation-free fallback diagnostics, and the open path scrubs its password
and owns the raw document during unwinding. A focused fault-injection bridge
test and enabled-mode C++ syntax check pass. The password callback is also a
`noexcept` source draft with per-open handler routing, a null-response fallback,
and an in-flight attempt lease; secret termination is prepared in a scrubbed
buffer before callback entry. Delayed same-URL and different-URL callback
regressions still need linked runtime proof. None of this has been linked into
a successor mobile runtime or accepted by a device matrix. Its Objective-C exception
boundary has also been ported to the iOS bootstrap with a generic
engine-unavailable error. Its other still-useful intent has been ported into
the current source: synchronized source/search refs, a
10-second callback wait with one bounded search retry, priority coordination
between interactive operations and queued tiles/thumbnails, cancellation of
pending tiles before close, and the repeated lifecycle UI test.

## Current successor tooling

The iOS assembler writes four self-relocating `$ORIGIN` bootstrap files; a
byte-for-byte comparison against the verified spike passed. Existing namespaced
`ICU.dat` setup remains in place. The iOS packager accepts an optional,
distinct, real arm64 Simulator runtime while retaining the device runtime and
compiling only the x86_64 unavailable stub. It refuses a combined artifact
unless both real archives export `cokit_hook_2`, `BL_Init`,
`SEED_InitContext`, and the newer authenticated-import symbol. The archive
metadata and provenance distinguish all three slice identities and bind the
Simulator runtime/source-link SBOMs. The archive and app verifiers now accept
the real arm64 identity only when the evidence matches and reject device
members relabelled as Simulator objects.

The out-of-tree arm64 Simulator build and assembly route has now been ported
as a current-source draft. It pins the iPhoneSimulator 26.0 SDK, uses a
separate build root on the external volume, and guards autogen and make with
a live two-second free-space probe. The default 8 GiB safety reserve stops
only the task-owned build process group at or below 28 GiB free, ahead of
the preserved 20 GiB floor. The in-tree iOS device builder now uses the same
guard and pinned source-revision check. The Simulator route verifies each
static input's Mach-O
members as arm64 `IOSSIMULATOR`, binds those input hashes into an assembly
report, and writes variant-specific security and source-link provenance.
The assembler keeps the existing device route intact and labels the real
Simulator runtime `ios-simulator-arm64`; x86_64 remains the unavailable stub.
Focused synthetic input tests reject device objects and path escapes; a
separate guard test covers successful/failed commands, preflight refusal,
and live termination of a parent and descendant without touching another
build. The long-running builder has **not** been run against the current
native source. The guard reduces floor-crossing risk but cannot guarantee
against extraordinary simultaneous writes by other processes; source and
storage review are still required before that heavy build starts.

The exhaustive platform verifier checked the retained device archive's
11,564 members as `IOS`, the spike's real arm64 Simulator archive's 11,564
members as `IOSSIMULATOR`, and the spike x86_64 stub's one member as
`IOSSIMULATOR`. These are **separate historical inputs**, not proof of a
combined successor. The frozen device-plus-stubs archive SHA-256
`32525c29898f1b802d0eb13ebdfe079d40dd2636f5b032f8203c5f303713884c`
still passes the strengthened verifier.

On 23 September, the current assembled-runtime verifier also passed against
the isolated arm64 Simulator input: 355 pinned static libraries, all 11,564
members identified as `IOSSIMULATOR`, and source-link SBOM coverage of 355
link inputs and 94 observed source archives. This validates the dated input
against the current verifier, not a rebuilt or combined production artifact.

A storage read error appeared during one archive-inventory scan while the old
shell loop returned success. That run is invalid. The verifier now reads the
whole entry inventory with an I/O-error-raising parser, and the exact frozen
archive passed a clean rerun. Preserve the failed diagnostic as a warning;
do not infer SSD health from one successful rerun.

## Verification and unresolved work

Completed source checks: TypeScript typecheck; Swift parse of changed iOS/UI
test files; Objective-C++ arm64 Simulator syntax check; focused
authenticated-limit tests 9/9; Simulator source-contract tests 3/3;
LibreOffice tooling guard suite; shell syntax, lint, package-boundary, and
diff hygiene. The current package boundary is 353 files, 522,322 packed bytes
(not a frozen package); the build-only Simulator builder, static-input
verifier, SSD floor guard, and runtime-SBOM generator are excluded from the
npm tarball.
Earlier 23 September checks stopped at a CMake child-spawn failure under
ambient Node 23 and a disposable signing-fixture GPG-agent failure under
sandboxed Node 24; see
`.artifacts/ios-simulator-integration-20260923/node24-verify.log`.
An earlier working-source batch passed the full offline pinned-Node-24
`corepack yarn verify` with `NFV_UNIT_TEST_FORCE_EXIT=1`: 89 isolated test
files, 55 dry-run Android flows, and a 352-file/521,771-byte npm boundary.
Its log is `.artifacts/password-callback-verify-20260924-a/verify.log`.
The later Simulator tooling draft passed the focused test and LibreOffice
tooling suite; a new full `verify` run stopped at a sandbox-denied disposable
GPG-agent socket and has not been retried without an authorized test-only
environment. No release gate has been promoted; host checks do not replace
an engine compile, clean consumer, or runtime matrix.

Next, review the ported build and assembly drafts and seal the current
authenticated-import engine/API changes. Review the new live floor guard
and establish a measured storage plan. Then build both successor real
slices, assemble their resource and source-link evidence, and package them
with the x86_64 stub. Then run exhaustive combined member/symbol verification,
an unsigned clean Release arm64 Simulator consumer, the complete format and
encrypted-document matrix, lifecycle/cleanup and offline checks, and a renewed
physical-device release matrix. Only that exact combined identity can be
considered for release gates.

An earlier checkpoint estimated the isolated Simulator build tree at about
649 GiB. A read-only allocation check on 24 September 2026 instead measured
6,805,784 KiB (about 6.5 GiB) for its current `build` directory; the preserved
source snapshot measured 34,661,052 KiB (about 33 GiB). After earlier
superseded intermediate and cache cleanup, the SSD had about 76 GiB free on
24 September. One retained isolated Gradle transform cache uses 2,888,564 KiB;
it is regenerable, but no cleanup is presently needed. The historical estimate
needs reconciliation, not a cleanup based
on an assumed 649 GiB target. With the preserved 20 GiB floor, a fresh
out-of-tree engine build still needs a reviewed storage plan. Do not mutate the
sealed spike or delete its evidence to make room. A physical iPhone is not
being used; ask the owner to connect/approve it before renewed device validation.
