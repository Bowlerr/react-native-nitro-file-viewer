# ADR 0002: Android Office process boundary

- Status: accepted; same-UID containment implemented and assessed. Version 1.0.0 was released with the isolated-UID alternative not implemented and the physical hostile-content matrices not run
- Date: 2026-08-11

## Context

LibreOfficeKit parses complex, attacker-controlled Office and OpenDocument
formats. An elapsed-time check around an in-process native call cannot recover
the host when that call blocks. The Android PDF implementation demonstrates
the required control shape: a bounded IPC protocol, renderer-owned process and
process teardown at a deadline.

LibreOfficeKit has an additional constraint. Its Android bootstrap extracts a
large runtime tree and creates a writable profile/cache below application data.
An Android `isolatedProcess` UID intentionally cannot use the host app's data
directory. Passing a document descriptor alone is therefore insufficient, and
claiming that a normal `android:process` service is a permission sandbox would
be false because it retains the consuming app's UID and permissions.

## Decision

The Android UI/session must depend only on the process-neutral
`LibreOfficeDocumentBackend`. JNI document and tile handles may not escape the
backend. Bootstrap accepts an application `Context` and no longer requires a
React Activity, allowing a future service-owned engine lifecycle.

Office/ODF support remains a release gate until the pinned Linux/NDK runtime is
available to prove one of these boundaries, in preference order:

1. a true `isolatedProcess` worker with an audited engine change that consumes
   read-only packaged resources and an explicitly brokered ephemeral profile;
2. a separately installed, no-permission companion renderer under its own UID;
3. a same-UID private worker only for crash/watchdog containment, clearly
   documented as not a permission sandbox and backed by the pinned no-network,
   no-macro, no-update engine patch plus physical network capture.

No fallback may silently run after a worker timeout, and no Office format may
be advertised merely because the in-process development backend is compiled.

The repository implements option 3. The non-exported service owns the COKit
singleton in `:nitro_file_viewer_office`; bounded Binder messages carry local
source URLs, mutable password bytes, document operations and tile transports.
Processing/rendering timeouts kill the worker PID, and the provider has no
in-process fallback. This decision does not claim the worker is permissionless:
it inherits every host-app permission until option 1 or 2 is proven viable.
The complete threat, control, evidence, and residual-risk analysis is retained
in the [Android Office containment assessment](../ANDROID_OFFICE_CONTAINMENT_ASSESSMENT.md).

## Consequences

- The same-UID backend and protocol can be compiled and unit-tested without
  claiming an unproven isolated-UID resource-brokering scheme.
- Android engine assembly must preserve the runtime/profile behavior needed by
  the selected worker design, not just provide linkable libraries.
- The implemented same-UID worker improves host availability but does not
  satisfy the final permission-isolation objective.
- Package documentation and capabilities continue to fail closed until mobile
  runtime, password, hostile-file, lifecycle and offline-capture evidence pass.
