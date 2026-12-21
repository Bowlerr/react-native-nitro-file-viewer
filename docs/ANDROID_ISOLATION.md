# Android renderer process boundaries

## Permissionless PDF worker

Every Android PDF is opened, parsed, searched, selected and rasterized by the
package's non-exported `IsolatedPdfRenderService`. The merged manifest marks
that service `isolatedProcess=true`, so Android assigns it an isolated UID with
none of the host application's permissions. The host passes only a read-only
file descriptor and bounded request values over Binder. Pixels return through
read-only `SharedMemory` on API 27 and newer, with a pipe fallback on API 24-26.
No source bytes or page models cross JavaScript.

The worker loads the exact free `libpdfium.so` runtime pinned as
`io.github.bowlerr:nitro-file-viewer-pdfium-runtime:1.0.0-rc.1`, with its
source/build revisions and AAR SHA-256 in
`third_party/pdfium-android/revision.env`. The AAR is assembled from attested
PDFium 154.0.8021.0 binaries built for API 23 with V8/XFA disabled and no API
26+ libc imports. A project-owned JNI adapter exposes only bounded PDFium C
operations. It supplies passwords, metadata, outlines, copy permissions,
links, page text, search rectangles, word selection and pixels on Android API
24+ without an upstream Java/Kotlin wrapper. The Gradle pre-build gate verifies
the complete AAR, build/API contract, notice set and every required ABI, then
stages only the requested `libpdfium.so` plus provenance/notices.

The exact non-diagnostic arm64 Release APK at SHA-256
`9dbcf4a3267dbd6ee8ff6e330b7db69c989f734b3d47ede8ad7f098ba57f4a5e`
passes ordinary PDF rendering on the dedicated API 24 arm64 emulator. The
installed base APK matched the local SHA-256 and byte count; the fixture
reported `Ready · PDF`, rendered both pages with outline/thumbnails and
accessibility text, preserved source integrity, dismissed the keyboard, and
produced no package-attributed fatal/ANR marker. This is a low-API smoke result,
not encrypted/hostile/physical-device release completion.

API 29 and newer use `bindIsolatedService` with a unique instance name for each
viewer. A parser failure or deadline therefore terminates that viewer's process
without taking down another viewer. API 24-28 still run the non-exported service
under an isolated UID, but Android provides only the component-level bind API;
concurrent PDF viewers can consequently share one service process on those
versions.

The normal processing and rendering deadlines apply to Binder operations. A
supplied-password open has an additional 15-second ceiling. A Pdfium password
error produces a rejected attempt immediately; a genuine deadline is reported
as a parsing timeout and disconnects the isolated worker so native code cannot
hang the host.

## Host Application requirement

Android creates the host application's `Application` class before it creates
the service. `Application.onCreate()` must therefore be multi-process safe and
must not unconditionally initialize React Native, databases, analytics or
other single-process SDKs in the isolated viewer process. Use the packaged
helper before any such initialization:

```kotlin
import com.margelo.nitro.nitrofileviewer.NitroFileViewerAndroid

override fun onCreate() {
  super.onCreate()
  if (NitroFileViewerAndroid.isViewerServiceProcess(this)) return

  // Normal host-process initialization follows.
  loadReactNative(this)
}
```

Keep the check immediately after `super.onCreate()` and before accessing a
React host, dependency-injection graph, database, analytics SDK, or other
main-process initializer. The example application implements this exact order.
An isolated-UID-only check is not equivalent because the Office containment
worker intentionally shares the host UID.

This one-line return is the smallest safe integration point available to an
Android library AAR. A manifest component can observe that it is running in a
renderer process, but it cannot skip arbitrary code in the consumer's
`Application.onCreate()`. Replacing the consumer's `Application` or
`AppComponentFactory` through manifest merging would conflict with host
framework initialization. Eliminating the guard would therefore require a
separately installed companion application or moving renderer work back into
the main process; both materially change the distribution or containment
model. The package instead supplies the bounded helper, automatic fail-closed
diagnostic, tested example ordering, and this copyable template.

Both renderer services automatically verify that this helper was called in
their process before creating renderer state. A missing call stops service
startup with this fixed, content-free diagnostic:

```text
Host Application.onCreate() must call NitroFileViewerAndroid.isViewerServiceProcess(this) and return when true before React Native or other main-process initialization. See docs/ANDROID_ISOLATION.md.
```

Android 9 and newer use the platform process name; older releases fall back to
the current PID from `ActivityManager` and then a bounded
`/proc/self/cmdline` read. The diagnostic detects a missing helper call. It
cannot prove that the host actually returned after receiving `true`, and code
that crashes earlier in `Application.onCreate()` can fail before the service
gets an opportunity to report it. The ordered template remains mandatory.

## Office and OpenDocument containment worker

The optional LibreOfficeKit provider never initializes or parses documents in
the React Native host process. It binds the non-exported
`LibreOfficeWorkerService` in `:nitro_file_viewer_office`, passes only bounded
local file URLs, mutable password bytes and operation parameters over Binder,
and receives bounded metadata or pixels through read-only `SharedMemory` on
API 27+ with a pipe fallback on API 24-26. The protocol caps sessions, queued
requests, query/reference sizes, result payloads, tile dimensions and tile
bytes. Document open work is also bounded to two client workers with four
queued loads.

Every Binder operation uses the configured processing or rendering deadline.
A deadline kills the dedicated Office process and never falls back to the
in-process backend. Normal final unbind also ends the process because the
upstream COKit handle is a process singleton that cannot be safely recreated.
Navigation, search, selection and cleanup IPC is dispatched away from the
Android main thread; visible tiles remain lazy and cache-bounded in the host UI.
All concurrent Office viewers in the consuming application share this one
component process and serialized engine. Consequently, terminating a wedged
operation also closes every other active Office viewer; each reports a bounded
renderer error and can be opened again in a fresh worker.

This second boundary is crash and hang containment, **not a permission
sandbox**. Upstream COKit currently needs access to package-private extracted
assets and its private profile, so the service uses the consuming app's UID and
inherits the host's permissions. The library still declares no Internet
permission, applies the checksum-pinned no-network/no-macro/no-update/read-only
engine patch, and requires offline network evidence. A future true isolated-UID
engine worker or separately installed permissionless companion would be
stronger. The worker has compiled and passed static/unit/lint gates, and the
pinned Android arm64 engine now builds and packages with the integration. The
hostile physical-device matrix has not yet executed; this is implementation
and build evidence, not release proof.

The complete attacker model, control/evidence matrix, alternative analysis,
and the outcomes that were still open at 1.0.0 are recorded in the
[Android Office containment assessment](ANDROID_OFFICE_CONTAINMENT_ASSESSMENT.md).
