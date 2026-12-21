# Example app

This example demonstrates passing an existing local URI to
react-native-nitro-file-viewer.
It deliberately contains no downloader or document picker.

Follow [Run the example](../CONTRIBUTING.md#run-the-example) for the
workspace setup, Lite settings and Android Pdfium staging steps.
The main screen is [src/App.tsx](src/App.tsx). Use a local file on the
device or simulator. Rebuild after native or Nitro contract changes.

## Maintainer-only Android Release benchmarks

Ordinary builds contain no fixtures. A maintainer can opt into deterministic,
private benchmark assets by first running
`corepack yarn prepare:android-performance-fixtures` from the repository root,
then supplying the generated absolute directory through the
`benchmarkFixturesDir` Gradle property. The resulting APK accepts only three
allowlisted benchmark fixture names through explicit activity extras. See
[the performance report](../docs/PERFORMANCE.md) for the complete build and
collector commands. Never publish the fixture-bearing example APK.
