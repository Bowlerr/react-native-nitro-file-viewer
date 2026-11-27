package com.margelo.nitro.nitrofileviewer

import java.util.concurrent.atomic.AtomicInteger

/**
 * Issues monotonically increasing ownership tokens for viewer loads.
 *
 * Scheduling a replacement invalidates the active load immediately, before
 * main-thread teardown runs. Only the newest queued token can start, and every
 * asynchronous result must still own that token before touching viewer state.
 */
internal class ViewerLoadGeneration {
  private val value = AtomicInteger(0)

  fun schedule(): Int = value.incrementAndGet()

  fun invalidate(): Int = value.incrementAndGet()

  fun current(): Int = value.get()

  fun isCurrent(expected: Int): Boolean = value.get() == expected
}

/** Checked on the UI executor immediately before destructive renderer teardown. */
internal fun <T : Any> viewerFailureMatchesRenderer(
  expected: T?, current: T?, sessionId: String, activeSessionId: String?
): Boolean = expected == null || (expected === current && sessionId == activeSessionId)
