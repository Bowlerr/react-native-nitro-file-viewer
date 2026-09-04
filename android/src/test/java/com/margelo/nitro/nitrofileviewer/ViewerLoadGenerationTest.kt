package com.margelo.nitro.nitrofileviewer

import java.util.concurrent.Callable
import java.util.concurrent.Executors
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ViewerLoadGenerationTest {
  @Test
  fun `only the newest queued load owns viewer state`() {
    val generation = ViewerLoadGeneration()
    val first = generation.schedule()
    val replacement = generation.schedule()

    assertFalse(generation.isCurrent(first))
    assertTrue(generation.isCurrent(replacement))
  }

  @Test
  fun `cancellation invalidates a queued load before teardown`() {
    val generation = ViewerLoadGeneration()
    val queued = generation.schedule()

    generation.invalidate()

    assertFalse(generation.isCurrent(queued))
  }

  @Test
  fun `concurrent replacements issue unique monotonic ownership tokens`() {
    val generation = ViewerLoadGeneration()
    val executor = Executors.newFixedThreadPool(4)
    try {
      val tokens = executor.invokeAll(
        (1..128).map { Callable { generation.schedule() } }
      ).map { it.get() }

      assertEquals(128, tokens.toSet().size)
      assertEquals(tokens.maxOrNull(), generation.current())
      assertTrue(generation.isCurrent(generation.current()))
    } finally {
      executor.shutdownNow()
    }
  }
}
