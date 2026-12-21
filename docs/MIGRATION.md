# Migration guidance

The published archive is 1.0.0. The 1.0.1 candidate moves native engines to separate packages. Pin an exact version in production builds, and treat any new release as potentially containing native integration changes.

## From system preview or “open in” flows

Keep file acquisition in the host application and pass the resulting local URI to `NitroFileViewer`. Remove assumptions that another application owns navigation. Build viewer controls from `onReady.capabilities`, and handle typed errors rather than relying on intent/preview-controller completion.

## From WebView-based viewers

Do not pass base64 or HTML through React Native. Pass the local URI, move password handling to the native or request-ID flow, intercept links through `onLinkPress`, and verify that raw HTML/remote-resource behavior is no longer expected.

## From pre-1.0 source snapshots

The raw generated `NitroFileViewerView` is intentionally no longer exported.
Use `NitroFileViewer` and `NitroFileViewerRef`; this preserves the documented
normalization and native security-limit boundary. Imperative calls now reject
oversized strings, NUL characters, non-integral navigation positions, and zoom
outside `0.1...16` instead of forwarding them to a renderer.

`TextEncoding` is now an explicit public type export. The complete intended
1.0 export set, option/capability/metadata shapes, imperative method set, and
stable error-code union are protected by a compiler-backed API regression
test. Pages and slides remain one-based; worksheet indexes remain zero-based.
Those index bases are part of the 1.0 contract.

1. Compare `ViewerOptions`, `ViewerCapabilities` and `ViewerErrorCode` declarations.
2. Regenerate Nitro bindings and rebuild iOS/Android.
3. Re-run encrypted, malformed and large-file fixtures for every enabled provider.
4. Re-check the provider ABI, pinned runtime version/checksum and native-library
   alignment. The default free LibreOffice provider does not use a licence key.
5. Never infer a new capability from an extension; use the capability event.
