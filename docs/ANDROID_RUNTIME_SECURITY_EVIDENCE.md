# Android runtime security evidence

The Release manifest gate proves that the final application does not request
Internet or network-state permissions. Runtime evidence is a separate check:
it verifies Android's per-UID network accounting and scans device logs after a
specific local viewer scenario.

## Evidence run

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
- hashes Android's installed `base.apk` and fails unless it exactly matches the
  local Release APK supplied to the collector;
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

## Current API 35 emulator evidence

On 2026-08-11, the opt-in fixture-bearing arm64 Release example was installed
on a Pixel 9 Pro API 35 emulator. The collector verified that Android's
installed `base.apk` exactly matched the local 21,700,508-byte artifact at
SHA-256
`f3fff64bd04c8f155e05d07fa63257389bbdfaaacf49a75b89e020b416d7946d`.

Two airplane-mode scenarios passed:

- native TXT reached `Ready · TXT`; host UID `10417` had no network history;
- ordinary PDF reached `Ready · PDF`; host UID `10417` and active unique
  isolated renderer UID `99011` had no network history.

The PDF PCAP was a complete 24-byte, zero-packet capture with SHA-256
`acc530668c8bc60b2d229281130b1899bfc81d70fdada5c34b3236c628f739c8`.
The enhanced TXT PCAP contained one inbound link-local IPv6 router
advertisement (`fe80::2` to `ff02::1`) and has SHA-256
`b9d61119134d10ddabd7b636fa7c7bf844eac738655f9bf975a0c93b1faad60a`;
the app UID still had no Android network history. Both runs scanned two
fixture-password sentinels without finding either in Logcat or retained Android
crash/ANR DropBox entries, and found no package-attributed fatal/ANR marker.
Reports and captures are retained only as ignored local artifacts under
`.artifacts/runtime-network`.

These results cover the built-in TXT and isolated PDF paths on one emulator.
They do not cover physical devices, iOS, the optional LibreOfficeKit engine,
or other formats.

## Current RN 0.87 physical Office evidence

On 2026-08-13, the fixture-bearing RN 0.87 arm64 Release APK was exercised on a
physical Pixel 7a running Android API 36 with airplane mode enabled and Wi-Fi
disabled. Pressing Open dismissed the keyboard, an ordinary local DOCX reached
`Ready · DOCX`, and the private same-UID
`nitro_file_viewer_office` process remained active while evidence was
collected. The installed APK matched the 255,006,622-byte local artifact at
SHA-256
`ffad6f75de6e7606be47ab7398db3571f1c59c47467adedf6f2697b28004ffaf`.

Android netstats contained zero entries for the observed package/process UID.
Two fixture-password sentinels were absent from Logcat and retained
crash/ANR/tombstone records, which also contained no package-attributed fatal,
native-signal, or ANR marker. No device-wide PCAP was supplied, so the result
is app-UID accounting and log/crash evidence rather than packet-capture proof.
It covers one ordinary DOCX interaction and does not prove hostile active
content, every Office/ODF format, iOS, or true permission isolation; the Office
worker deliberately shares the host UID.
