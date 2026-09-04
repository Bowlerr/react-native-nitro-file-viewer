package com.margelo.nitro.nitrofileviewer

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class LibreOfficeWorkerProtocolTest {
  @Test
  fun `keeps untrusted IPC payloads below bounded transport ceilings`() {
    assertEquals(16, LibreOfficeWorkerProtocol.SET_PART_MODE)
    assertTrue(LibreOfficeWorkerProtocol.MAXIMUM_PENDING_REQUESTS in 1..64)
    assertTrue(LibreOfficeWorkerProtocol.MAXIMUM_SESSIONS in 1..16)
    assertTrue(LibreOfficeWorkerProtocol.MAXIMUM_QUERY_CHARACTERS <= 8_192)
    assertTrue(LibreOfficeWorkerProtocol.MAXIMUM_HYPERLINK_BYTES <= 8_192)
    assertEquals(4_096, LibreOfficeWorkerProtocol.MAXIMUM_PASSWORD_UTF16_UNITS)
    assertEquals(16_384, LibreOfficeWorkerProtocol.MAXIMUM_PASSWORD_BYTES)
    assertEquals(4_096, IsolatedPdfProtocol.MAXIMUM_PASSWORD_UTF16_UNITS)
    assertEquals(16_384, IsolatedPdfProtocol.MAXIMUM_PASSWORD_BYTES)
    assertTrue(LibreOfficeWorkerProtocol.MAXIMUM_PAYLOAD_BYTES < 1024 * 1024)
    assertEquals(
      LibreOfficeWorkerProtocol.MAXIMUM_BITMAP_BYTES / 4,
      LibreOfficeWorkerProtocol.MAXIMUM_BITMAP_PIXELS
    )
    assertTrue(LibreOfficeWorkerProtocol.MAXIMUM_BITMAP_BYTES <= 16 * 1024 * 1024)
    assertEquals(250L * 1_024L * 1_024L, LibreOfficeWorkerProtocol.MAXIMUM_SOURCE_BYTES)
    assertTrue(
      LibreOfficeWorkerProtocol.MAXIMUM_DECRYPTION_TIME_MILLISECONDS in
        1_000L..120_000L
    )
  }
}
