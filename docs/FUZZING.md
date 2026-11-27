# Parser mutation and fuzz testing

This consumer guide states the fuzzing scope, findings and remaining limits. Fuzz runners, harnesses, seed generators and evidence verifiers are repository-maintainer tools, excluded from npm and unnecessary for ordinary viewer installation. Commands below require the matching full source checkout and its toolchains; installing the npm package does not supply them.

## Release-evidence provenance

A passing campaign must bind its exact production sources, harness, generated inputs, ordered seeds and transformations, build definitions, tools and executable/classpath. Project-owned duration runners retain read-only inputs under `.artifacts/fuzz/<target>/campaign-<UTC>/`, anchor `input-tree-sha256.txt` before compilation, stage the exact executable or ordered Android classpath, and seal logs, tool identities and results with `evidence-tree-sha256.txt`. Replay rejects missing, extra, changed, linked, duplicated, mismatched or short-duration evidence and sanitizer/security findings. A pre-staging failure is only `PREPARED`; a staged failing target is a sealed `FAIL`, never a release pass.

Keep evidence, temporary work and failure inputs in the project `.artifacts/fuzz` tree on a hardware-attested external SSD. macOS/Linux runners check the actual mount/device; a path prefix or `NITRO_FILE_VIEWER_EXTERNAL_SSD_ROOT` cannot override failure. JVM temporary APIs use both `TMPDIR` and `java.io.tmpdir`; the Android Gradle cache remains project-isolated. Retain failed workspaces and reproducers rather than deleting them.

```sh
node scripts/verify-fuzz-evidence.mjs verify \
  --evidence-root .artifacts/fuzz/<target>/campaign-<UTC> \
  --required-duration-seconds 3600
```

The retained 2026-08-28 source-bound ASan Swift, Jazzer Android and UBSan bridge campaigns replay at 3,600 seconds and satisfy only the project-owned SEC-06 duration/provenance requirement for their bound inputs. Earlier August 14 logs lack that source provenance. Neither those passes nor this guide qualify a different package, engine, harness or native binary.

Run the deterministic detector smoke and short coverage-guided targets from the source checkout:

```sh
corepack yarn test:ios-detector-mutations
corepack yarn test:android
corepack yarn test:ios-detector-fuzz
corepack yarn test:android-detector-fuzz
corepack yarn test:libreoffice-bridge-fuzz
```

The detector smoke runs 512 mutations per platform, with a 16 MiB declared ZIP-expansion ceiling and 20-second suite ceiling. Identification and typed rejection are acceptable; crashes, hangs, out-of-bounds access or source-byte modification fail.

| Coverage-guided target | Default minimum and input ceiling | Required boundary |
| --- | --- | --- |
| Swift production detector | 2,000 mutations; 2 MiB, including seeds/selectors | Production-counter feedback, two-second per-input alarm, per-input autorelease pool, 512 MiB peak RSS cap |
| Android production detector | Jazzer 0.30.0; 2,000 executions; 2 MiB | Ordered staged Kotlin/JVM classpath, transformed stream/file seed pairs, security hooks, two-second per-input timeout, 2 GiB RSS cap |
| Project C++ bridge/preflight | 5,000 mutations; 8 KiB | Production trace-PC-guard feedback and UBSan; exact ordered corpus; retain the current candidate before executing it |

All targets assert unchanged source bytes. Detector count override: `NITRO_FILE_VIEWER_FUZZ_RUNS`; bridge count override: `NITRO_FILE_VIEWER_BRIDGE_FUZZ_RUNS`. Duration runs must satisfy both count and time minimums:

```sh
NITRO_FILE_VIEWER_FUZZ_SECONDS=3600 corepack yarn test:ios-detector-fuzz
NITRO_FILE_VIEWER_FUZZ_SECONDS=3600 corepack yarn test:android-detector-fuzz
NITRO_FILE_VIEWER_BRIDGE_FUZZ_SECONDS=3600 corepack yarn test:libreoffice-bridge-fuzz
```

Release Swift runs require ASan and fail if explicitly disabled. The selected Apple toolchain is fixed before compilation: a retained minimal ASan probe must reach `main` within 10 seconds and the supervised Swift target must emit its startup marker within 15 seconds. The runner never retries another toolchain or downgrades sanitization after a failure. `NITRO_FILE_VIEWER_IOS_DEVELOPER_DIR` or `DEVELOPER_DIR` selects the toolchain; the recorded host's ASan default is `/Library/Developer/CommandLineTools`. Xcode 26.0.1's pre-main ASan hang on the recorded macOS host is a toolchain blocker, not useful fuzz duration. Short CI targets are bounded to five minutes.

### Reproducer review and minimization

Do not promote an unreviewed finding into the corpus. Retain campaign/source/tool identities, original input SHA-256 and the shortest content-free diagnostic signature, then minimize against a freshly compiled UBSan replay target:

```sh
scripts/minimize-libreoffice-bridge-reproducer.sh \
  .artifacts/fuzz/tmp/<failed-run>/retained-corpus/<input> \
  .artifacts/fuzz/libreoffice-bridge/<reviewed-output>.bin \
  'NitroLibreOfficeKitParsing.cpp:123: runtime error:'
```

The signature is literal. The tool refuses overwrite, requires three identical baseline reproductions and three minimized confirmations, limits each replay to five seconds and the search to 2,000 executions, and records original/minimized/replay-binary hashes. Review both inputs and the production fix, add a named regression and run bridge unit/short-fuzz suites before promoting to `tests/corpora/libreoffice_bridge`. A changed signature, timeout, exhausted budget or non-reproducible input is not an approved minimization.

## What this proves

These targets exercise project signature/CFB/ZIP/text detectors and bridge container, XML, relationship/formula, tile-arithmetic, selection and JSON boundaries. Coverage-driven retention is production feedback; zero findings is not complete path coverage. Source immutability is checked, not inferred.

Recorded source-bound campaigns completed 2,468,751 Swift mutations in 3,600.001 seconds, 2,493,963 Jazzer executions in 3,606.197 measured seconds, and 5,443,653 bridge mutations in 3,600.000 seconds, with zero current findings/reproducers. The full guide retains campaign summaries and root locations. Exact input/staged manifests, evidence ledgers and raw logs remain separate repository-local campaign/audit artifacts, not contents of this Markdown guide. This closes no renderer-engine, physical hostile-input, containment, network-silence or other security gate.

### Pinned LibreOffice filter campaign

Bridge fuzzing does not execute LibreOffice import filters. The separate host campaign opens and minimally tile-renders mutations of all 32 manifest-verified Office/ODF fixtures, including encrypted and Unicode-password variants, through the production bridge. Supply passwords on worker stdin, never command arguments. Each mutation uses a fresh process/profile with CPU, memory, file-size, descriptor, wall-time, sheet/row/column, input and output limits. macOS uses a no-network sandbox and resident-memory watchdog; Linux requires a bubblewrap network namespace or a loopback-only dedicated container. Isolation failure stops the run.

```sh
NITRO_BUILD_JOBS=4 NITRO_FILE_VIEWER_MIN_FREE_GIB=50 \
  bash scripts/libreoffice/build-filter-host-runtime.sh /absolute/pinned-checkout

NITRO_FILE_VIEWER_FILTER_FUZZ_SECONDS=3600 \
LIBREOFFICE_INSTALL_PATH=/absolute/CollaboraOffice.app \
LIBREOFFICE_SOURCE_ROOT=/absolute/pinned-checkout \
LIBREOFFICE_INCLUDE_ROOT=/absolute/pinned-checkout/engine/include \
  corepack yarn test:libreoffice-filter-fuzz
```

On Linux use the installation root containing `program`. Runtime library/header hashes, source revision, security patches, generated metadata and platform attestation must agree. The archived repository host-fuzz recipe used NITRO_FILE_VIEWER_MIN_FREE_GIB=50. This is that historical runner condition, not a consumer or current Mac delivery storage requirement. Duration and mutation budgets are both minimums. The worker destroys its document/engine before successful exit; signals, nonzero exits, timeouts, output excess and input changes remain findings. Logs bind actual dirty/clean inputs and tool identities under `.artifacts/fuzz/libreoffice-filters`. Retention defaults to 256 distinct findings; lower it with `NITRO_FILE_VIEWER_FILTER_FUZZ_MAX_FINDINGS`. UBSan instruments the bridge/worker, not an ordinary prebuilt engine.

Security finding retained: an unsupported XML declaration (`vtf-8` instead of `utf-8`) caused a reproducible import abort in the first 3,601.992-second pinned campaign. Shared production preflight now rejects it before engine initialization; `office-container-invalid-xml-encoding` is a permanent corpus regression. After the fix, 5,211 mutations in 3,600.380 seconds produced zero findings and unchanged fixture hashes. The matching host integration checked all 32 renderer-backed fixtures, simultaneous Writer/Calc/Impress isolation and 50 open/render/close cycles per family. These historical host results do not establish mobile engine safety. Earlier malformed-document idle timeouts were fixed with non-interactive `Batch=true`/`Silent=true` loading; the short regression is not the duration campaign.

## What remains before 1.0

- Review/minimize every future bridge finding before corpus promotion.
- Run malformed-PDF campaigns against each platform implementation.
- Expand structured ZIP/CFB seeds when coverage or findings expose shallow paths.
- Run short campaigns per change and scheduled multi-hour campaigns with coverage, sanitizers, timeouts and crash evidence retained.
- Complete exact-artifact hostile-device, containment and network evidence separately. No mutation result proves LibreOfficeKit, PDFKit or Android `PdfRenderer` memory-safe.

## Offline full text

The matching corresponding-source packet must retain the full historical guide as `docs/FUZZING.md` inside `NitroFileViewerLibreOfficeRuntime-<version>-build-support.zip`: **30,147 bytes**, SHA-256 `bebab6a6ea6d6dbce0b2cd05452fad5222f9c147601f903338c54c58feb002d3`. It preserves log identities/locations, campaign summaries and command details abbreviated here, not the raw campaign logs or evidence bundles. The npm guide is not that archive or a full source checkout. Obtain and verify the matching offline packet before relying on archived history; do not substitute a private web link. A source-only draft is not evidence that this companion packet is delivered or publicly available.
