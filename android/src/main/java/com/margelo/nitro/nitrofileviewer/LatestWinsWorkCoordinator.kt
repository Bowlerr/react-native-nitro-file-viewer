package com.margelo.nitro.nitrofileviewer

/**
 * Keeps at most one in-flight drain and one replaceable pending value per
 * uninterrupted executor epoch.
 *
 * The caller owns the serial executor. Work submitted while its drain is
 * running replaces the older pending value instead of growing that executor's
 * queue with obsolete native operations. Queue barriers advance the epoch so
 * a drain queued before a native operation cannot consume work submitted after
 * that operation.
 */
internal class LatestWinsWorkCoordinator<Work : Any> {
  class DrainTicket internal constructor(
    internal val id: Long,
    internal val epoch: Long
  )

  private data class Pending<Work>(val work: Work, val epoch: Long)

  private val lock = Any()
  private var pending: Pending<Work>? = null
  private var scheduledTicket: DrainTicket? = null
  private var drainStarted = false
  private var cancelled = false
  private var epoch = 0L
  private var nextTicketId = 0L

  /** Returns a ticket only when the caller must schedule a drain. */
  fun submit(work: Work): DrainTicket? = synchronized(lock) {
    if (cancelled) return@synchronized null
    pending = Pending(work, epoch)
    val active = scheduledTicket
    if (active != null && active.epoch == epoch) return@synchronized null
    newTicket(epoch).also {
      scheduledTicket = it
      drainStarted = false
    }
  }

  /** Takes the newest pending value owned by this exact drain ticket. */
  fun takePending(ticket: DrainTicket): Work? = synchronized(lock) {
    if (cancelled || scheduledTicket != ticket) {
      return@synchronized null
    }
    val candidate = pending
    if (candidate == null || candidate.epoch != ticket.epoch) {
      return@synchronized null
    }
    drainStarted = true
    pending = null
    candidate.work
  }

  /** Returns a ticket when the caller must schedule one replacement drain. */
  fun finishDrain(ticket: DrainTicket): DrainTicket? = synchronized(lock) {
    if (scheduledTicket != ticket) return@synchronized null
    scheduledTicket = null
    drainStarted = false
    if (cancelled) {
      pending = null
      return@synchronized null
    }
    val replacement = pending ?: return@synchronized null
    newTicket(replacement.epoch).also {
      scheduledTicket = it
      drainStarted = false
    }
  }

  /**
   * Marks a FIFO boundary without discarding older work. Returns a ticket when
   * an in-flight drain has a pending replacement that must be queued before the
   * caller queues the barrier operation.
   */
  fun advanceBarrier(): DrainTicket? = synchronized(lock) {
    val beforeBarrier = if (!cancelled && drainStarted && pending != null) {
      newTicket(requireNotNull(pending).epoch).also {
        scheduledTicket = it
        drainStarted = false
      }
    } else {
      null
    }
    epoch += 1
    beforeBarrier
  }

  /** Discards pending work and invalidates any queued drain at a FIFO boundary. */
  fun clearPending() = synchronized(lock) {
    epoch += 1
    pending = null
    scheduledTicket = null
    drainStarted = false
  }

  fun cancel() = synchronized(lock) {
    cancelled = true
    pending = null
    scheduledTicket = null
    drainStarted = false
  }

  private fun newTicket(ticketEpoch: Long): DrainTicket =
    DrainTicket(++nextTicketId, ticketEpoch)
}
