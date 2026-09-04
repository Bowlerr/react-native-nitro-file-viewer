package com.margelo.nitro.nitrofileviewer

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SafeExternalUriTest {
  @Test
  fun acceptsSupportedExternalSchemes() {
    assertEquals("https://example.com/report", SafeExternalUri.sanitize("https://example.com/report"))
    assertEquals("mailto:test@example.com", SafeExternalUri.sanitize("mailto:test@example.com"))
  }

  @Test
  fun rejectsMissingAndUnsafeValues() {
    assertNull(SafeExternalUri.sanitize(null))
    assertNull(SafeExternalUri.sanitize(""))
    assertNull(SafeExternalUri.sanitize("file:///private/report.pdf"))
    assertNull(SafeExternalUri.sanitize("https://example.com/%0aheader"))
  }
}
