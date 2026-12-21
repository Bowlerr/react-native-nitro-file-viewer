# Native renderer providers

The package ships built-in PDF and text-family renderers plus a built-in
LibreOfficeKit provider that activates only when a matching engine artifact
is present. The 1.0.0 release archive includes the engine. The source build
needs a staged runtime or Lite mode.
Large document models, page bitmaps and cell matrices remain native. The
default native password prompt keeps the password out of JavaScript. Optional
host UI submits passwords through `providePassword` and JSI; its temporary
JavaScript string cannot be guaranteed fully zeroized. See the
[password API](API.md) and [security caveat](SECURITY.md).

## Registration

The bundled LibreOffice provider registers itself when its compiled engine and
Android bootstrap are available. Custom or commercial providers may register
once during native application startup, before mounting a `NitroFileViewer`.

### iOS

Implement `NitroDocumentRendererProvider`, `NitroRendererTask`, and
`NitroRendererSession` from the `NitroFileViewer` module, then register it:

```swift
NitroRendererProviderRegistry.shared.register(MyOfflineOfficeProvider())
```

### Android

Implement `NitroDocumentRendererProvider`, `NitroRendererTask`, and
`NitroRendererSession`, then register it:

```kotlin
NitroRendererProviderRegistry.register(MyOfflineOfficeProvider())
```

The most recently registered provider that returns `true` from `canRender` is
selected. Registration is process-wide and replacing a provider with the same
identifier is atomic.

## Provider contract

- Work entirely offline. Network fallback, remote fonts, telemetry containing
  document data, and cloud conversion are forbidden.
- Treat the supplied source as immutable. Android may provide a private staged
  file for a `content://` source; iOS provides the validated local URL.
- Enforce every limit supplied in the request while decrypting, decompressing,
  parsing, and decoding embedded content.
- Keep large models native and render incrementally. Do not return a document
  serialization through the bridge.
- Return accurate metadata and capabilities. A session must not advertise an
  operation that it cannot perform.
- Presentation providers that advertise `supportsSpeakerNotes` must keep note
  content native, preserve the current slide while switching modes, invalidate
  mode-specific tiles/search results, and expose an accessible native control
  or equivalent host integration. The bundled provider supplies that control.
- Honour cancellation promptly and close files, render workers, native views,
  caches, and decrypted buffers from `close()`.
- Do not log passwords. Android passwords arrive as a `CharArray` and the core
  zeroes it immediately after completion; providers must not retain it. iOS
  providers must likewise release the request and password when preparation
  completes.
- Return `PasswordRequired` or `PasswordRejected` without presenting provider
  UI. The core owns native or host-driven password prompting and attempt limits.
- Call completion exactly once. Progress and completion may originate on any
  thread; session operations are dispatched on the main thread.

Relative zoom is an additive opt-in: implement `NitroZoomableRendererSession`
with applied `zoomState`, `zoomIn`, `zoomOut`, `resetZoom`, and
`setZoomChangeListener`. Report applied gesture/part-change state too, and
clear the listener on close. Existing `NitroRendererSession` and its event
constructor are unchanged; a non-opt-in session keeps `setZoom` but does not
advertise relative zoom state or report relative-command success.

## Packaging engine adapters

The repository source keeps the selected free LibreOfficeKit engine in
separate CocoaPods/Gradle artifacts so that the core package stays small;
those artifacts are not published. The 1.0.0 release archive instead carries
the engine inside the package, under `native/`.
The adapter itself is included but fails closed when the engine is absent.
Engine binaries must be built from the audited source pin and ship with a matching SBOM,
notices, and corresponding-source path. See the
[LibreOffice engine integration](LIBREOFFICE_ENGINE.md) policy.

Future commercial adapters should remain separate packages. Never commit
licence keys or repository credentials; applications should inject any licence
values using their existing secret-management process at build or startup time.

A provider is release-ready only after the format/encryption fixture matrix,
offline traffic capture, cancellation, memory, malformed-input, physical-device,
and Android 16 KB page-size gates in the project documentation pass.
