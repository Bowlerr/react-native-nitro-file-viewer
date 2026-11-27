package com.margelo.nitro.nitrofileviewer

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Authored/unrun against actual production methods; no maintained helper copy. */
class LibreOfficePaintFailureDeliveryTest {
  @Test fun `final owner check protects same-generation replacement and ordinary loads`() {
    val generations = ViewerLoadGeneration()
    val generation = generations.schedule()
    val old = Any()
    val replacement = Any()
    var active: Any? = old
    var activeId: String? = "old"
    var teardowns = 0
    val queued = {
      if (generations.isCurrent(generation) &&
        viewerFailureMatchesRenderer(old, active, "old", activeId)) teardowns++
    }
    active = replacement
    activeId = "replacement"
    queued()
    assertEquals(0, teardowns)
    assertTrue(generations.isCurrent(generation))
    assertFalse(viewerFailureMatchesRenderer(old, replacement, "same", "same"))
    assertTrue(viewerFailureMatchesRenderer<Any>(null, null, "ordinary-load", null))
    assertTrue(viewerFailureMatchesRenderer(replacement, replacement, "replacement", "replacement"))
  }

  @Test fun `actual IPC native mapping separates local byte budget and document security`() {
    assertEquals(LibreOfficeWorkerProtocol.ERROR_TILE_LIMIT, LibreOfficeWorkerProtocol.nativeErrorCode(9))
    assertEquals(LibreOfficeWorkerProtocol.ERROR_SECURITY_LIMIT, LibreOfficeWorkerProtocol.nativeErrorCode(12))
    assertEquals(LibreOfficeWorkerProtocol.ERROR_CELL_LIMIT, LibreOfficeWorkerProtocol.nativeErrorCode(15))
    assertEquals(LibreOfficeWorkerProtocol.ERROR_FAILURE, LibreOfficeWorkerProtocol.nativeErrorCode(10))
    assertEquals(LibreOfficePaintFailure.TILE_BUDGET,
      LibreOfficePaintFailure.from(LibreOfficeWorkerTileLimitException("private-uri")))
    assertEquals(LibreOfficePaintFailure.CELL_LIMIT,
      LibreOfficePaintFailure.from(LibreOfficeWorkerCellLimitException("private-uri")))
    assertEquals(LibreOfficePaintFailure.SECURITY_LIMIT,
      LibreOfficePaintFailure.from(LibreOfficeWorkerSecurityLimitException("private-uri")))
    assertEquals(LibreOfficePaintFailure.RENDERER,
      LibreOfficePaintFailure.from(LibreOfficeWorkerProtocolException("private-uri")))
    assertTrue(libreOfficePaintFailureError(LibreOfficePaintFailure.CELL_LIMIT) is NitroRendererError.CellLimitExceeded)
    assertTrue(libreOfficePaintFailureError(LibreOfficePaintFailure.RENDERER) is NitroRendererError.RenderingFailed)
  }

  @Test fun `required current byte refusal reports existing typed policy`() {
    val sink = LibreOfficePaintFailureDelivery()
    val seen = mutableListOf<LibreOfficePaintFailure>()
    val event = LibreOfficePaintFailureEvent(LibreOfficePaintFailure.TILE_BUDGET, true) { true }
    assertTrue(sink.apply(event, true, seen::add))
    assertEquals(listOf(LibreOfficePaintFailure.TILE_BUDGET), seen)
  }

  @Test fun `obsolete byte refusal checks request at actual delivery`() {
    val sink = LibreOfficePaintFailureDelivery()
    var current = true
    val event = LibreOfficePaintFailureEvent(LibreOfficePaintFailure.TILE_BUDGET, true) { current }
    val queued = { sink.apply(event, true) { throw AssertionError("obsolete budget") } }
    current = false
    assertFalse(queued())
    val quota = LibreOfficePaintFailureEvent(LibreOfficePaintFailure.CELL_LIMIT, false) { false }
    assertTrue(sink.apply(quota, true) { assertEquals(LibreOfficePaintFailure.CELL_LIMIT, it) })
  }

  @Test fun `optional budget can be omitted but not unknown failure`() {
    val sink = LibreOfficePaintFailureDelivery()
    assertFalse(sink.apply(LibreOfficePaintFailureEvent(LibreOfficePaintFailure.TILE_BUDGET, false) { true },
      true) { throw AssertionError("optional budget") })
    assertTrue(sink.apply(LibreOfficePaintFailureEvent(LibreOfficePaintFailure.RENDERER, false) { false },
      true) { assertEquals(LibreOfficePaintFailure.RENDERER, it) })
  }

  @Test fun `purged thumbnail quota survives and racing main reports exactly once`() {
    val sink = LibreOfficePaintFailureDelivery()
    var count = 0
    assertTrue(sink.apply(LibreOfficePaintFailureEvent(LibreOfficePaintFailure.CELL_LIMIT, false) { false },
      true) { count++ })
    assertFalse(sink.apply(LibreOfficePaintFailureEvent(LibreOfficePaintFailure.CELL_LIMIT, true) { false },
      true) { count++ })
    assertEquals(1, count)
  }

  @Test fun `closed old session cannot consume replacement sink`() {
    val old = LibreOfficePaintFailureDelivery()
    val replacement = LibreOfficePaintFailureDelivery()
    var oldOwned = true
    val event = LibreOfficePaintFailureEvent(LibreOfficePaintFailure.RENDERER, true) { true }
    val queued = { old.apply(event, oldOwned) { throw AssertionError("old owner") } }
    oldOwned = false
    assertFalse(queued())
    assertTrue(replacement.apply(event, true) { assertEquals(LibreOfficePaintFailure.RENDERER, it) })
  }

  @Test fun `real viewport ticket rejects after pan and stays failed after a required refusal`() {
    val readiness = LibreOfficeViewportReadiness("owned-source")
    val old = readiness.stateTicket()
    assertTrue(readiness.isCurrentState(old))
    readiness.invalidateViewport()
    assertFalse(readiness.isCurrentState(old))
    assertFalse(readiness.failState(old))
    val current = readiness.stateTicket()
    assertTrue(readiness.failState(current))
    assertTrue(readiness.snapshot().failed)
    assertFalse(readiness.snapshot().complete)
    readiness.close()
    assertFalse(readiness.isCurrentState(current))
  }
}
