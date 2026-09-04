# Screenshot assets

These screenshots are real captures of the repository example application
opening project-owned, offline fixtures. No mock document screen, stock device
frame, customer file, real password, or remote resource is used.

## Capture provenance

- **Android:** API 35 dedicated project AVD, React Native 0.87 Release app,
  optional pinned LibreOffice runtime attached. The DOCX, XLSX, PPTX, PDF, and
  encrypted-document states were reached through the repository's Maestro E2E
  flows before `adb screencap` capture.
- **iOS:** dedicated iOS 26.0 simulator, Release app, repository Markdown
  fixture copied to a neutral temporary local path. The same native surface was
  captured with explicit light and dark viewer themes.
- **Date:** 2026-08-14.

The Android password dialog uses a secure OS surface and is redacted by screen
capture. The public encrypted-flow image therefore shows the verified
`Password required` recovery state after that dialog was dismissed, including
retry and cancel controls, without depicting or exposing password input.

## Files

`original/` contains the high-resolution PNG masters:

- Android: 1280 × 2856 RGBA
- iOS: 1206 × 2622 RGB

`readme/` contains WebP variants resized to 1,000 px high at quality 84 for a
compact GitHub README without material loss at the displayed 220 px width.

The screenshot fixture corpus is CC0 and intentionally contains no embedded
images. Screenshot assets document the current example and are not a promise
that every file with the same extension has identical fidelity. Refer to
[format support](../../FORMAT_SUPPORT.md) and
[release readiness](../../RELEASE_READINESS.md) for the tested contract.
