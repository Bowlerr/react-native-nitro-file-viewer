import Foundation

/// Keeps at most one in-flight drain and one replaceable pending value per
/// uninterrupted executor epoch.
///
/// Callers perform the actual work on their existing serial executor. A value
/// submitted while a drain is running replaces the older pending value, so a
/// burst cannot create an unbounded queue of obsolete native operations. Queue
/// barriers advance the epoch so a drain queued before a native operation
/// cannot consume work submitted after that operation.
final class NitroLatestWinsWorkCoordinator<Work> {
  struct DrainTicket: Equatable {
    fileprivate let id: UInt64
    fileprivate let epoch: UInt64
  }

  private struct Pending {
    let work: Work
    let epoch: UInt64
  }

  private let lock = NSLock()
  private var pending: Pending?
  private var scheduledTicket: DrainTicket?
  private var drainStarted = false
  private var cancelled = false
  private var epoch: UInt64 = 0
  private var nextTicketId: UInt64 = 0

  /// Returns a ticket only when the caller must schedule a drain.
  func submit(_ work: Work) -> DrainTicket? {
    lock.withLock {
      guard !cancelled else { return nil }
      pending = Pending(work: work, epoch: epoch)
      if let scheduledTicket, scheduledTicket.epoch == epoch {
        return nil
      }
      let ticket = newTicket(epoch: epoch)
      scheduledTicket = ticket
      drainStarted = false
      return ticket
    }
  }

  /// Takes the newest pending value owned by this exact drain ticket.
  func takePending(for ticket: DrainTicket) -> Work? {
    lock.withLock {
      guard !cancelled, scheduledTicket == ticket,
            let candidate = pending, candidate.epoch == ticket.epoch else { return nil }
      drainStarted = true
      defer { pending = nil }
      return candidate.work
    }
  }

  /// Finishes a drain and returns a ticket when another drain is needed.
  func finishDrain(_ ticket: DrainTicket) -> DrainTicket? {
    lock.withLock {
      guard scheduledTicket == ticket else { return nil }
      scheduledTicket = nil
      drainStarted = false
      guard !cancelled, let pending else { return nil }
      let next = newTicket(epoch: pending.epoch)
      scheduledTicket = next
      drainStarted = false
      return next
    }
  }

  /// Marks a FIFO boundary without discarding older work. Returns a ticket when
  /// a pending replacement must be queued before the caller queues the barrier.
  func advanceBarrier() -> DrainTicket? {
    lock.withLock {
      let beforeBarrier: DrainTicket?
      if !cancelled, drainStarted, let pending {
        let ticket = newTicket(epoch: pending.epoch)
        scheduledTicket = ticket
        drainStarted = false
        beforeBarrier = ticket
      } else {
        beforeBarrier = nil
      }
      epoch &+= 1
      return beforeBarrier
    }
  }

  /// Discards pending work and invalidates a queued drain at a FIFO boundary.
  func clearPending() {
    lock.withLock {
      epoch &+= 1
      pending = nil
      scheduledTicket = nil
      drainStarted = false
    }
  }

  func cancel() {
    lock.withLock {
      cancelled = true
      pending = nil
      scheduledTicket = nil
      drainStarted = false
    }
  }

  private func newTicket(epoch: UInt64) -> DrainTicket {
    nextTicketId &+= 1
    return DrainTicket(id: nextTicketId, epoch: epoch)
  }
}

private extension NSLock {
  func withLock<T>(_ body: () -> T) -> T {
    lock()
    defer { unlock() }
    return body()
  }
}
