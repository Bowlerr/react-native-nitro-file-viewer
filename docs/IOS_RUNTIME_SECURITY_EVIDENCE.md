# iOS runtime crash and secret-scan evidence

iOS runtime evidence is collected around one explicitly selected physical-
device scenario. Two manifest-bound Apple `systemCrashLogs` snapshots establish
which captured reports are new or changed, while a concurrently captured device
log is scanned for app-attributed crash, watchdog, Jetsam, and exception
markers. Supplied password sentinels are scanned in memory and are never copied
into the report. If CoreDevice cannot copy the complete volatile domain, the
collector fails over to an inventoried, bounded selection of readable top-level
crash reports modified during the prior seven days and records that reduced
scope in both snapshot metadata and the final report.

This workflow is evidence for the exact Release app, device, time window,
formats, and interactions exercised. It is not a substitute for symbolication,
Instruments leak analysis, the 50-cycle lifecycle gate, or a separate reviewed
network capture.

## Prerequisites and privacy boundary

- Use a physical iPhone or iPad selected by its explicit UDID. Do not use a
  simulator, a device name, or an implicitly selected device.
- Build the exact Release `.app` under test and retain its build provenance.
- Install Xcode's `devicectl`. The device-log example also uses
  `idevicesyslog` from libimobiledevice.
- Keep the complete run under `.artifacts/ios-runtime-security`, which is
  ignored by Git. The exported system crash-log domain can contain reports for
  unrelated apps and personal device metadata. Never publish the raw snapshot,
  device log, installation log, packet capture, or sentinel file.
- Create a new run directory for every scenario. The snapshot command refuses
  to overwrite evidence, rejects links and special files, sets directories to
  mode `0700` and files to mode `0600`, and binds every file to a SHA-256
  manifest. A snapshot is capped at 8,192 files, 64 MiB per file, and 512 MiB
  total.
- A successful snapshot can be either a complete `systemCrashLogs` domain copy
  or the explicitly labelled recent-top-level fallback. Review the mode in the
  snapshot manifest and final report; never describe fallback evidence as a
  complete Apple crash-log export.

## Exact run

Set explicit, scenario-specific paths. `NFV_IOS_APP` must be the Release app
that will actually be installed and exercised.

```sh
export NFV_IOS_DEVICE_ID='<physical-device-udid>'
export NFV_IOS_BUNDLE_ID='nitrofileviewer.example'
export NFV_IOS_APP='/absolute/path/to/NitroFileViewerExample.app'
export NFV_IOS_RUN="$PWD/.artifacts/ios-runtime-security/rc1-writer-password-01"
umask 077
mkdir -p "$NFV_IOS_RUN"
chmod 700 "$NFV_IOS_RUN"
```

Install that app directly and retain Apple's machine-readable result. The
collector hashes the local bundle and executable and requires the installed
bundle identifier, short version, and build version to match.

```sh
xcrun devicectl device install app \
  --device "$NFV_IOS_DEVICE_ID" \
  "$NFV_IOS_APP" \
  --timeout 180 \
  --json-output "$NFV_IOS_RUN/install.json" \
  --log-output "$NFV_IOS_RUN/install.log"
chmod 600 "$NFV_IOS_RUN/install.json" "$NFV_IOS_RUN/install.log"
```

Capture the pre-scenario crash-log snapshot:

```sh
corepack yarn evidence:ios-crash-snapshot \
  --device "$NFV_IOS_DEVICE_ID" \
  --bundle-id "$NFV_IOS_BUNDLE_ID" \
  --output "$NFV_IOS_RUN/before"
```

Create the sentinel file without putting passwords in command arguments or the
shell history. Put each exact password or sensitive test marker on its own
line, then keep the file at mode `0600`:

```sh
install -m 600 /dev/null "$NFV_IOS_RUN/secret-sentinels.txt"
"${EDITOR:-vi}" "$NFV_IOS_RUN/secret-sentinels.txt"
chmod 600 "$NFV_IOS_RUN/secret-sentinels.txt"
```

Start a device-wide, unfiltered system log before launching the app. Filtering
only by the application process can hide Jetsam or watchdog messages emitted by
the operating system.

```sh
idevicesyslog \
  --udid "$NFV_IOS_DEVICE_ID" \
  --no-colors \
  --output "$NFV_IOS_RUN/device.log" &
export NFV_IOS_SYSLOG_PID=$!
```

Now launch the installed Release app and execute the named offline scenario.
For a password scenario, include prompt display, one rejected password, a
successful retry, rendering, interaction, close, reopen, and final close. For
the release matrix, run separate named captures for PDF, text/delimited,
Writer, Calc, and Impress families, plus hostile active-content and rapid
cancel/replacement scenarios. Record the fixture manifest hash and source hash
before and after each run.

Stop the log only after the app has closed and cleanup has had time to finish:

```sh
kill -INT "$NFV_IOS_SYSLOG_PID"
wait "$NFV_IOS_SYSLOG_PID" || true
chmod 600 "$NFV_IOS_RUN/device.log"
```

Capture the post-scenario snapshot and produce the secret-safe report:

```sh
corepack yarn evidence:ios-crash-snapshot \
  --device "$NFV_IOS_DEVICE_ID" \
  --bundle-id "$NFV_IOS_BUNDLE_ID" \
  --output "$NFV_IOS_RUN/after"

corepack yarn evidence:ios-runtime-security \
  --before "$NFV_IOS_RUN/before" \
  --after "$NFV_IOS_RUN/after" \
  --app "$NFV_IOS_APP" \
  --device-log "$NFV_IOS_RUN/device.log" \
  --secret-file "$NFV_IOS_RUN/secret-sentinels.txt" \
  --output "$NFV_IOS_RUN/report.md"
```

If raw device syslog is unavailable and the retained input is instead the
bounded Xcode UI-test transcript, add
`--device-log-kind xcodebuild-test-transcript`. The report will label it as
such and will not overstate it as raw device-log coverage. Omitting `--pcap`
is reported as **NOT SUPPLIED**, never as a packet-capture pass.

The command exits nonzero unless both snapshots are intact, belong to the same
device and bundle, are chronological, the installed version/build matches the
local bundle, all new or changed crash reports are within the enforced bounds,
no report is attributed to the app, no app-attributed crash/watchdog/Jetsam
marker appears in the device log, and none of the supplied UTF-8 or UTF-16
sentinels appears in either source. The report contains only counts, app
identity, limitations, and cryptographic hashes; review any failure from the
protected raw evidence.

## Optional device-wide packet capture

If a classic PCAP was captured through Apple's Remote Virtual Interface, pass
it with `--pcap`. The collector bounds it to 256 MiB, verifies that every record
is complete, and records its byte count, packet count, and SHA-256. A malformed
or truncated supplied capture fails the report.

The PCAP is device-wide. Background packets from another process cannot be
attributed to the viewer, and a zero-packet capture is not by itself
proof that every renderer is network inert. Retain the RVI/tcpdump commands,
interface identity, device state, packet review, and app scenario as a separate
network-evidence record.

## Acceptance and retention

The earlier `1.0.0-rc.1` checklist required reports for the exact candidate.
To evaluate the published 1.0.0 archive, collect fresh reports from apps
built with that archive on the required physical devices. Cover each renderer
family and the password, hostile-content and cancellation scenarios.
Retain the report, both snapshot manifests, install result, app/executable
hashes, fixture/source hashes, device
and OS identity, and reviewer decision. Keep raw logs and secrets private.

After review, remove the plaintext sentinel file through the team's approved
evidence-retention process. Deleting a file does not guarantee secure erasure on
flash storage, so use synthetic non-user secrets created solely for this run.
