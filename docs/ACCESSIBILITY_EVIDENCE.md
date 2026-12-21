# Accessibility release evidence

The commands below illustrate the earlier `1.0.0-rc.1` evidence process.
The [1.0.0 phone checks](KNOWN_LIMITATIONS.md) did not cover assistive
technology. Any new evidence must identify the app and engine builds tested.

`ACC-03` is not satisfied by a green unit test, one screenshot, or a single
screen-reader walkthrough. The release candidate needs repeatable evidence from
the exact Android and iOS artifacts on physical devices. The verifier at
`scripts/e2e/verify-accessibility-evidence.mjs` defines that fail-closed
contract.

The verifier does not enable assistive technology, drive a device, approve a
visual baseline, or convert missing evidence into a pass. It validates retained
evidence after the Android Maestro/instrumentation and iOS XCUITest/manual
assistive-technology capture runs have produced it.

## Required matrix

Every combination below must have two independently captured passes:

| Dimension            | Required values                                                                                             |
| -------------------- | ----------------------------------------------------------------------------------------------------------- |
| Platform             | Android physical device; iOS physical device                                                                |
| Assistive technology | Android TalkBack and Switch Access; iOS VoiceOver and Switch Control                                        |
| Viewer surface       | PDF password, Office/ODF password, PDF, TXT, Markdown, RTF, CSV, TSV, Writer, spreadsheet, and presentation |
| Pass                 | 1 and 2, each with a unique capture ID and retained artifacts                                               |

This produces exactly 88 cases. The representative fixture for each surface
must exercise the release behavior described in `docs/ACCESSIBILITY.md`.
Manual ACC-01 and ACC-02 coverage still owns cases that cannot be asserted
reliably from an automated tree, including spoken phrasing quality, multi-touch
ergonomics, rotor behavior, high contrast, and real Switch scanning usability.

## Evidence root

Stage a self-contained directory on the project SSD. It must contain
`manifest.json` plus every referenced file. References are relative POSIX paths;
absolute paths, parent traversal, empty files, and symlinks are rejected.

The manifest binds:

- release name and exact 40-character source commit;
- exact Android APK, Android LibreOffice AAR, iOS IPA, and iOS LibreOffice
  XCFramework ZIP SHA-256 values;
- a hashed device identifier, model, OS version, architecture, platform
  build/API identity, and a platform record that explicitly rejects
  QEMU/simulator targets;
- the two required assistive technologies on each platform;
- all 88 case records.

Each case binds the platform artifact hashes and retains:

- a platform accessibility-tree dump (`.xml` for Android and `.txt` for iOS);
- a structured interaction log covering focus order, labels/roles/states,
  announcements, activation, and crash-free completion;
- a real PNG screenshot;
- a distinct reviewed PNG baseline, reviewer identity, UTC review timestamp,
  and an explicit human-review marker;
- a PNG diff and JSON comparison report whose mismatch ratio passes a declared
  threshold no greater than 1%;
- fixture identity plus separate before/after source-hash records proving the
  input bytes remained equal to the expected fixture hash;
- a unique capture ID and UTC completion timestamp.

Pass 1 and pass 2 must use the same reviewed baseline for a given
platform/assistive-technology/surface tuple. Tree dumps, interaction logs, and
screenshots cannot be reused between cases.

The evidence directory inventory must exactly equal `manifest.json` plus its
referenced files. Extra files, missing files, symbolic links at any path
component, placeholder image bytes, and malformed ZIP-based app/engine
artifacts fail verification. PNG evidence must contain PNG signature, IHDR, and
IEND records; APK, AAR, IPA, and XCFramework ZIP inputs must contain ZIP header
and end-of-central-directory records. Platform-specific artifact verifiers
still own deeper APK/AAR/IPA/XCFramework validation.

## Interaction log

Every interaction-log JSON file has this exact shape. All five result fields
must be `true` and the identity fields must match the enclosing case:

```json
{
  "schemaVersion": 1,
  "platform": "android",
  "assistiveTechnology": "talkback",
  "surface": "pdf",
  "pass": 1,
  "focusOrder": true,
  "labelsRolesStates": true,
  "announcements": true,
  "activation": true,
  "noCrash": true
}
```

Source-hash records use this exact shape, with `phase` set to `before` or
`after`:

```json
{
  "schemaVersion": 1,
  "fixture": "fixtures/office/document.pdf",
  "phase": "before",
  "sha256": "<lowercase SHA-256>"
}
```

The screenshot-diff report must bind the actual, baseline, and diff-image
SHA-256 values as well as the measured and maximum mismatch ratios. The report
and enclosing case must agree exactly.

## Capture planning

Generate the deterministic capture plan only after the exact RC app and engine
artifacts exist. The generator re-hashes all four binaries, the fixture
manifest, and each of the eleven representative fixtures before writing the 88
capture IDs and expected output paths:

```sh
node scripts/e2e/create-accessibility-capture-plan.mjs \
  --output .artifacts/accessibility/plans/<run-id>.json \
  --run-id <run-id> \
  --release 1.0.0-rc.1 \
  --source-commit <40-character-git-commit> \
  --fixture-manifest fixtures/office/manifest.json \
  --android-app <release-apk> \
  --android-app-sha256 <release-apk-sha256> \
  --android-engine <release-aar> \
  --android-engine-sha256 <release-aar-sha256> \
  --ios-app <release-ipa> \
  --ios-app-sha256 <release-ipa-sha256> \
  --ios-engine <xcframework-zip> \
  --ios-engine-sha256 <xcframework-zip-sha256>
```

The output is created with mode `0600` beneath
`.artifacts/accessibility/plans` and is never overwritten. It deliberately
records `evidenceCaptured: false`, `publicationApproved: false`, and no device
serial or UDID. It is an execution checklist, not release evidence. Android
cases identify the guarded Maestro plus instrumentation path; iOS cases identify
the physical-device XCUITest path. Only captured outputs assembled into
`manifest.json` and accepted by the verifier below can satisfy ACC-03.

## Verification

Run against hashes obtained from the exact staged `1.0.0-rc.1` artifacts:

```sh
node scripts/e2e/verify-accessibility-evidence.mjs \
  --evidence-root .artifacts/accessibility/1.0.0-rc.1 \
  --release 1.0.0-rc.1 \
  --source-commit <40-character-git-commit> \
  --android-app-sha256 <release-apk-sha256> \
  --android-engine-sha256 <release-aar-sha256> \
  --ios-app-sha256 <release-ipa-sha256> \
  --ios-engine-sha256 <xcframework-zip-sha256>
```

The command exits 0 only when every artifact is present, every digest and
structured record agrees, and all 88 matrix cases pass. A successful result is
ACC-03 evidence; it is not permission to publish and the manifest must keep
`publicationApproved` set to `false`.

## Capture rules

- Use only the explicitly selected project device. Never rely on an implicit
  `adb` or Xcode destination.
- Hash the device identifier before retaining it. Do not store a raw serial or
  UDID in repository evidence.
- Capture the accessibility tree after the surface reaches its stable rendered
  state and again through a fresh second pass; do not copy pass-one artifacts.
- Use stable example-app test IDs where the host owns the control. Native
  document semantics must be asserted from the platform accessibility tree.
- Preserve Maestro/XCUITest result bundles and logs alongside, but do not treat
  their existence as a substitute for the manifest assertions.
- Hash the app-private fixture before opening and after closing. A changed,
  missing, or unexpected source hash fails the case.
- A human must review each baseline before it is marked `reviewType: "human"`.
  Automation must never assign that value on a reviewer's behalf.
