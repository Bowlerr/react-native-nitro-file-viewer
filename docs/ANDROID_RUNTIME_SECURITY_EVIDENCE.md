# Android runtime security evidence

The Release manifest check verifies that the example app omits Internet
and network-state permissions. Host apps control their own permissions.
The runtime check examines Android's per-UID network accounting and scans
device logs after a specific local viewer scenario.

## Evidence run

Run these release-maintainer checks from a repository checkout. The collector
is retained in the repository, not distributed in the npm package.

1. Build the Release example with only the intended opt-in local fixtures.
2. Uninstall or clear the example application's data so Android netstats cannot
   include an earlier scenario.
3. Clear Logcat, enable airplane mode, start a device-wide packet capture, then
   open and interact with the intended local formats in the Release app.
4. Leave the tested renderer open. This lets the collector discover any active
   isolated renderer-process UID in addition to the package UID.
5. Put every password or other sensitive sentinel used by the scenario on its
   own line in a temporary file readable only by the current user. Do not pass
   secret values directly on the command line.
6. Stop the packet capture and run:

```sh
chmod 600 /private/path/to/runtime-secret-sentinels.txt
yarn evidence:android-runtime-security \
  --secret-file /private/path/to/runtime-secret-sentinels.txt \
  --serial emulator-5554 \
  --apk example/android/app/build/outputs/apk/release/app-release.apk \
  --pcap /private/path/to/capture.pcap
```

The default report is written to
`.artifacts/runtime-network/android-runtime-security-evidence.md`. The
collector:

- resolves the installed package UID dynamically;
- streams Android's installed `base.apk` into SHA-256 through an exact local
  byte-count boundary, re-hashes the local input after the stream, and fails
  unless both identities match without buffering or retaining the installed
  APK;
- discovers UIDs of currently running package and isolated processes;
- requires airplane mode;
- forces Android netstats to poll and fails if the `UID stats:` section has an
  entry for any observed UID;
- scans Logcat in memory for every supplied sentinel and for package-attributed
  fatal exceptions, native fatal signals, and ANRs;
- scans retained Android `data_app_crash`, `data_app_anr`, and
  `SYSTEM_TOMBSTONE` DropBox entries for the package and every supplied
  sentinel;
- hashes the netstats, Logcat, and DropBox inputs without copying their raw
  contents into the report; and
- hashes and counts packets in a supplied classic PCAP capture.

The sentinel file is never copied to the report and the report records only the
number of scanned values. Delete the sentinel file immediately after the run.

## Interpretation

A passing report is evidence for the exact build, device, renderer processes,
formats, and interactions exercised. It is not a global guarantee. Device-wide
captures normally contain unrelated Android or Google background packets and
cannot attribute them to this package. Android's UID accounting is the
app-specific signal.

Collect while isolated renderers remain open: Android can reuse an isolated UID
after its process exits, and the collector cannot reliably reconstruct a dead
process's UID from `ps`. DropBox can retain entries from older runs, so a
package match is conservatively reported as a failure even when it predates the
current scenario. These scans still require repetition and review on physical
devices, plus a separate iOS crash-report audit.

## Current evidence scope

The release repository retains reviewed runs for an API 35 emulator and a
physical Pixel 7a/API 36. The latest physical run covers representative TXT,
encrypted PDF, and encrypted DOCX flows across the built-in, isolated-PDF, and
LibreOffice renderers. Installed/local APK identity, airplane mode, observed
UID network history, password sentinels, and crash/ANR markers all passed.

No physical-device PCAP was available. These results are renderer-family
UID/log/crash evidence, not device-wide zero-packet or every-format proof. The
release report records exact artifact hashes and remaining matrices.
