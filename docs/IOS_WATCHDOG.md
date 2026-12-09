# iOS parser deadline containment

iOS document preparation runs away from the main thread. Each load and each
built-in PDF password-validation attempt is guarded by the public
`maxProcessingTimeMs` deadline. The deadline is suspended while the viewer is
waiting for a password and is rearmed for the actual retry.

When the deadline expires, the viewer:

1. invalidates the load generation so late results cannot replace current UI;
2. cancels queued operations and the active renderer-provider task;
3. closes the active renderer session and releases security-scoped access;
4. clears password and temporary viewer state; and
5. emits recoverable `PARSING_TIMEOUT` and remains available for another
   source.

The deadline primitive is replaceable and session-aware. A stale load cannot
cancel a newer load's deadline, and a cancelled/replaced dispatch item must
atomically claim its private token before its timeout handler can run. The
standalone Swift suite covers firing, cancellation, replacement, and stale
session cancellation.

## Deliberate concurrency bound

Load work uses an `OperationQueue` with at most two executing operations. This
leaves capacity for a replacement load if one framework call wedges while
preventing repeated hostile inputs from creating an unbounded number of native
threads. Search uses a separate serial worker so an abandoned load does not
block built-in search scheduling.

## Security limitation

This is UI and resource containment, not a process sandbox. Apple does not
provide a supported API for killing one stuck in-process native thread, and
`Operation.cancel()` cannot preempt a framework call that does not cooperate.
Such a call can retain one worker and framework-owned memory until it returns.
Two simultaneously wedged calls can occupy both load slots, causing later
loads to time out while queued.

The owner decided on 6 December 2026 to release version 1.0.0 with
hostile-input tests, physical-device memory/leak measurements, and an
app-extension or other viable killable process boundary assessment still
open. Host applications should treat
`PARSING_TIMEOUT` as a failed document, avoid automatically reopening the same
source, and may choose to recreate the containing screen or application
process according to their risk model.
