package com.margelo.nitro.nitrofileviewer

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class LatestWinsWorkCoordinatorTest {
  @Test
  fun `a burst retains only its newest pending value`() {
    val coordinator = LatestWinsWorkCoordinator<Int>()

    val ticket = assertNotNullValue(coordinator.submit(1))
    assertNull(coordinator.submit(2))
    assertNull(coordinator.submit(3))
    assertEquals(3, coordinator.takePending(ticket))
    assertNull(coordinator.finishDrain(ticket))
  }

  @Test
  fun `a replacement submitted during work schedules one more drain`() {
    val coordinator = LatestWinsWorkCoordinator<String>()

    val first = assertNotNullValue(coordinator.submit("first"))
    assertEquals("first", coordinator.takePending(first))
    assertNull(coordinator.submit("replacement"))
    val replacement = assertNotNullValue(coordinator.finishDrain(first))
    assertEquals("replacement", coordinator.takePending(replacement))
    assertNull(coordinator.finishDrain(replacement))
  }

  @Test
  fun `writer selection clearing is coalesced with the retained search`() {
    val coordinator = LatestWinsWorkCoordinator<String>()
    val ticket = assertNotNullValue(coordinator.submit("A"))
    assertNull(coordinator.submit("B"))
    assertNull(coordinator.submit("C"))
    val operations = mutableListOf<String>()

    coordinator.takePending(ticket)?.let { query ->
      operations += "clearSelection"
      operations += "search:$query"
    }

    assertEquals(listOf("clearSelection", "search:C"), operations)
    assertNull(coordinator.finishDrain(ticket))
  }

  @Test
  fun `a queue barrier prevents an old drain from taking a newer search`() {
    val coordinator = LatestWinsWorkCoordinator<String>()
    val queued = ArrayDeque<() -> Unit>()
    val operations = mutableListOf<String>()
    lateinit var schedule: (LatestWinsWorkCoordinator.DrainTicket) -> Unit
    schedule = { ticket ->
      queued.addLast {
        coordinator.takePending(ticket)?.let { operations += "search:$it" }
        coordinator.finishDrain(ticket)?.let(schedule)
      }
    }
    fun search(query: String) {
      coordinator.submit(query)?.let(schedule)
    }
    fun barrier(name: String) {
      coordinator.advanceBarrier()?.let(schedule)
      queued.addLast { operations += name }
    }

    search("A")
    barrier("clear")
    search("B")
    while (queued.isNotEmpty()) queued.removeFirst().invoke()

    assertEquals(listOf("clear", "search:B"), operations)
  }

  @Test
  fun `a barrier without a replacement preserves earlier work`() {
    val coordinator = LatestWinsWorkCoordinator<Int>()
    val ticket = assertNotNullValue(coordinator.submit(1))

    assertNull(coordinator.advanceBarrier())

    assertEquals(1, coordinator.takePending(ticket))
    assertNull(coordinator.finishDrain(ticket))
  }

  @Test
  fun `an in flight replacement is queued before a later barrier`() {
    val coordinator = LatestWinsWorkCoordinator<String>()
    val first = assertNotNullValue(coordinator.submit("A"))
    assertEquals("A", coordinator.takePending(first))
    assertNull(coordinator.submit("B"))

    val beforeBarrier = assertNotNullValue(coordinator.advanceBarrier())

    assertNull(coordinator.finishDrain(first))
    assertEquals("B", coordinator.takePending(beforeBarrier))
    assertNull(coordinator.finishDrain(beforeBarrier))
  }

  @Test
  fun `clear and cancel invalidate queued tickets deterministically`() {
    val coordinator = LatestWinsWorkCoordinator<Int>()

    val cleared = assertNotNullValue(coordinator.submit(1))
    coordinator.clearPending()
    assertNull(coordinator.takePending(cleared))
    assertNull(coordinator.finishDrain(cleared))

    val cancelled = assertNotNullValue(coordinator.submit(2))
    coordinator.cancel()
    assertNull(coordinator.takePending(cancelled))
    assertNull(coordinator.finishDrain(cancelled))
    assertNull(coordinator.submit(3))
  }

  private fun <T : Any> assertNotNullValue(value: T?): T {
    assertNotNull(value)
    return requireNotNull(value)
  }
}
