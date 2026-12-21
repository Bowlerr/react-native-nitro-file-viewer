# Android Office containment assessment

## Assessment result

The Android Office/OpenDocument renderer has a real crash and hang containment
boundary, but it does **not** have a permission or confidentiality sandbox. The
non-exported worker runs in a dedicated process under the consuming
application's UID. It therefore inherits every permission and every app-private
filesystem capability granted to the host application.

This assessment completes the architecture and residual-risk analysis required
for 1.0. It does not accept that residual risk, convert the worker into an
isolated UID, or replace exact-release physical evidence. Version 1.0.0 was
released with neither of the outcomes below completed, so the residual risk
described here applies to 1.0.0.

## Scope and attacker model

The assessed path is the default LibreOfficeKit/COKit provider on Android API
24 and newer. The input is an attacker-controlled local Office or OpenDocument
file acquired and managed by the host application. The relevant attacker can:

- control every document byte, filename, relationship, embedded object,
  formula, metadata field, password container, and renderer operation induced
  by that document;
- attempt to crash, hang, exhaust, or exploit the native COKit process; and
- rely on the host application having permissions that the viewer did
  not request, including `INTERNET`, media, camera, location, contacts, or
  application-specific credentials and private files.

Malicious host-application code is outside this boundary: code already running
inside the host UID can access the same resources without exploiting the
viewer. File downloading, document picking, cloud conversion, editing, and
sharing remain outside the package contract.

The protected assets are host availability, the React Native process, other
open viewer sessions, app-private files and credentials, user-granted platform
permissions, source-file integrity, password material, and the expectation that
a local viewer does not execute active content or initiate network activity.

## Implemented boundary

The host UI communicates with `LibreOfficeWorkerService` through a bounded
Messenger/Binder protocol. The service is explicitly enabled, non-exported,
stops with the host task, and runs in `:nitro_file_viewer_office`. It owns the
process-wide COKit singleton and serializes native operations on one bounded
worker queue. The production provider has no in-process Office fallback.

An open request carries a bounded local `file:` URL, mutable UTF-8 password
bytes, and explicit worksheet/row/column limits. Responses contain bounded
metadata, search/selection payloads, or tile pixels. API 27 and newer use
read-only shared memory for tiles; API 24-26 use a pipe. A processing or render
deadline disconnects the client and kills only the dedicated Office process.
All Office sessions in that process are lost and may be reopened in a new
worker.

The adjacent PDF service is materially different: its manifest sets
`isolatedProcess="true"`, so Android assigns a permissionless isolated UID. The
Office service intentionally does not set that attribute because the pinned
COKit runtime currently requires its extracted package-private runtime tree and
writable private profile.

## Control and evidence matrix

| Threat | Implemented control | Current evidence | Residual |
|---|---|---|---|
| Native crash | Dedicated Office process; no host-process fallback | Physical arm64 fixture matrices and process-boundary source/tests | All concurrent Office sessions in the worker terminate |
| Native hang | Per-operation deadlines; client kills worker PID | Timeout/recovery implementation and unit/static regressions | All sessions fail; kernel-delayed teardown remains OS-owned |
| External component binds worker | `android:exported="false"`; exact service/process verification | Parsed final merged-manifest gate plus adversarial duplicate/export tests | Same-UID host code remains trusted |
| Binder exhaustion | One native executor, 32 pending operations, eight sessions, bounded strings/payloads/tiles | Kotlin limits and worker-protocol tests | Legitimate callers can still trigger bounded denial of service |
| Password overrun or retention | Public 4,096-UTF-16-unit limit; 16 KiB IPC byte cap; mutable buffers cleared after use | JS/native tests, source regression, password device matrices | JavaScript-provided passwords temporarily exist as immutable JS strings |
| Active content or external update | Streaming preflight plus checksum-pinned no-macro/no-script/no-update/no-network/read-only engine patch | Native hostile preflight, source attestation, physical ordinary/password matrices | Exact-RC hostile active-content runtime matrix remains open |
| Network access | Library declares no network permission; release example removes Internet/network-state permissions | Parsed library and final example merged-manifest gate; Android UID accounting | A normal consumer can grant `INTERNET`; the same-UID worker inherits it |
| Host data/permission access after native compromise | Separate process limits direct corruption of host memory | Process separation and kill recovery | Same UID can access app-private data and inherited platform permissions; this is the principal unresolved risk |
| Cross-viewer interference | Session IDs, bounded session count, serialized engine ownership | Multi-document host integration and lifecycle tests | One timeout or process crash closes every Office session |
| Source mutation and temporary collision | Read-only engine load, host-owned staged source, process-wide temporary ownership registry | Fixture hash matrices and registry tests | Exact-RC cancel/restart/simultaneous physical repetition remains open |

The repository verifier parses the final merged Release manifest; matching a
service name as text is insufficient. It fails if either renderer service is
missing or duplicated, exported, disabled, in the wrong process, or does not
stop with the task. It also fails if PDF loses its isolated UID, if Office
incorrectly claims isolated-UID operation, or if the library/example Release
manifest requests Internet or network-state access.

## Alternatives assessed

### True isolated-UID Office worker

This is the preferred boundary. It requires an audited runtime change that can
consume all engine resources through read-only package access or brokered file
descriptors and can create an ephemeral writable profile without access to the
host application's data directory. Passing only the document descriptor is not
enough. No such compatible, tested resource/profile path exists in the pinned
runtime today, so setting `isolatedProcess="true"` would create a false security
claim and a runtime installation failure.

### Permissionless companion application

A separately installed renderer could own its own UID and no permissions, but
it adds a second application, lifecycle/version coordination, Binder API
surface, installation prompts, and store/distribution obligations. It also
violates the 1.0 requirement that a normal npm/Gradle installation work without
an additional manual install. It is not selected for the default package.

### In-process renderer

Rejected. It makes a native crash or uninterruptible filter call a host-process
failure and cannot enforce a real deadline. The production provider contains no
fallback to this path.

## Required release decision

The same-UID design is acceptable only as an availability boundary. It must
never be described as sandboxing untrusted documents from host data or
permissions.

This assessment set out two outcomes to reach before a stable 1.0:

1. implement and prove the true isolated-UID resource/profile architecture; or
2. explicitly accept the documented same-UID confidentiality risk after the
   exact `1.0.0-rc.1` hostile active-content, password, crash/recovery,
   app-attributed zero-network, simultaneous-viewer, and 50-cycle physical
   matrices pass on the final four-ABI artifact.

The second outcome is a security-risk acceptance and cannot be inferred from a
green unit test or ordinary DOCX rendering. Neither outcome was completed
before 1.0.0 was released on 9 December 2026: the isolated-UID architecture is
not implemented, and the physical matrices in the second outcome were not
run. This assessment therefore remains evidence for the implementation
boundary, not permission-isolation approval, and an application that opens
untrusted Office files on Android should treat the same-UID confidentiality
risk above as present.

## Reproduction

Run the local source and final-manifest regressions:

```sh
node --test tests/android_office_containment.test.mjs
bash scripts/android/verify-release-offline-manifest.sh \
  example/android/app/build/intermediates/merged_manifests/release/processReleaseManifest/AndroidManifest.xml
```

Run the Android library unit suite against the exact release source and runtime
before accepting an artifact:

```sh
cd example/android
GRADLE_USER_HOME=/absolute/ssd/path/gradle-home \
  ./gradlew :react-native-nitro-file-viewer:testDebugUnitTest \
  --offline --no-daemon
```

Physical proof must additionally retain the APK/AAR hashes, merged manifest,
installed/local APK identity, device/API identity, fixture/source hashes,
packet and UID-accounting evidence, crash/ANR/log scans, and lifecycle results.
