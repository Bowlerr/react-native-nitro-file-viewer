# Troubleshooting

## The viewer reports `UNSUPPORTED_FORMAT`

The 1.0.0 release archive includes the LibreOffice engine. The source
checkout expects separate runtime artifacts that have not been published.
A Lite build omits the Office engine. Check the [format matrix](FORMAT_SUPPORT.md),
the active provider and the runtime slice for the device. A missing build
dependency fails during installation or compilation. At runtime, the viewer
needs a supported document and an available renderer.

## A local file is reported as corrupt

The declared type or extension may disagree with its signature, the configured text encoding may be wrong, or the container may be truncated. Do not bypass detection; correct the source hint or encoding and retry.

## Android cannot open a `content://` URI

The host must retain or grant read permission and keep it valid through loading. The viewer stages the stream into private cache with a hard size limit. Revoked grants correctly produce `FILE_ACCESS_DENIED`.

## Password PDF behavior differs on Android

The pinned built-in Pdfium password path supports Android API 24 and newer. An
`UNSUPPORTED_ENCRYPTION_ALGORITHM` result means the PDF uses a security handler that this
Pdfium build does not support; use a reviewed PDF provider only when that
additional algorithm is required.

## Android API 24 reports a PDF native-loader failure

Version 1.0 pins
`io.github.bowlerr:nitro-file-viewer-pdfium-runtime:1.0.0-rc.1` (the runtime
keeps its own version number; it was not renumbered for the 1.0.0 release). Its
PDFium 154 binaries are built for API 23 and verified to import no API 26+
`LIBC_O` symbols. Do not substitute `io.legere:pdfiumandroid-core:2.0.3` or
3.0.4-alpha01: the reviewed binaries import `strtof_l@LIBC_O` and
`strtod_l@LIBC_O` and fail to load at the package's API 24 floor. A Gradle
checksum or provenance failure means the resolved AAR does not match the
supported runtime. The 1.0.0 release archive carries the exact AAR inside the
package; it is not published to a public Maven repository. Do not bypass the
verifier or
raise the application's minimum SDK as a package workaround.

## Native methods are unavailable

Nitro requires a rebuilt New Architecture application and does not run in Expo Go. Install pods after dependency changes and rebuild both native targets.

## Android renderer service reports a missing `Application` guard

Android creates the host `Application` in the PDF and Office renderer
processes. Put the following check immediately after `super.onCreate()` and
before React Native, dependency injection, databases, analytics, or other
main-process initialization:

```kotlin
if (NitroFileViewerAndroid.isViewerServiceProcess(this)) return
```

Import `NitroFileViewerAndroid` from
`com.margelo.nitro.nitrofileviewer`. Do not replace this with an
isolated-process check: the Office worker deliberately uses the host UID. The
renderer services automatically reject startup when they do not observe the
packaged helper call. See [Android renderer process boundaries](ANDROID_ISOLATION.md).

## A control does nothing

Read `onReady.capabilities` and only expose supported actions. Provider-dependent methods cannot manufacture a missing renderer.

## Large documents fail with a limit error

Raise only the specific limit after assessing device memory and the source's trust. Do not disable limits globally. `SECURITY_LIMIT_EXCEEDED` is intentionally not treated as corruption.

## iOS reports `PARSING_TIMEOUT`

The document did not finish load or password validation within
`maxProcessingTimeMs`. The viewer invalidated that session and can accept a new
source, but iOS cannot kill a native framework call already stuck in the app
process. Do not automatically retry the same untrusted file. See
[iOS parser deadline containment](IOS_WATCHDOG.md) for the bounded two-worker
behavior and remaining release gate.
