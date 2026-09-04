package com.margelo.nitro.nitrofileviewer

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class IsolatedPdfResultPolicyTest {
  @Test
  fun `accepts bounded internally consistent renderer results`() {
    IsolatedPdfResultPolicy.requirePageDimensions(612f, 792f)
    IsolatedPdfResultPolicy.requireParallelLinkMetadata(2, 2, 2, 4)
    IsolatedPdfResultPolicy.requireSearchGeometry(intArrayOf(2, 0, 1), 3)
    IsolatedPdfResultPolicy.requireRectangleValues(
      floatArrayOf(0f, 1f, 2f, 3f, 4f, 5f, 6f, 7f),
      maximumRectangles = 2
    )
    assertEquals(40_000L, IsolatedPdfResultPolicy.expectedBitmapBytes(100, 100, 40_000))
  }

  @Test
  fun `rejects malformed or oversized link and search metadata`() {
    assertProtocolFailure {
      IsolatedPdfResultPolicy.requireParallelLinkMetadata(2, 1, 2, 4)
    }
    assertProtocolFailure {
      IsolatedPdfResultPolicy.requireParallelLinkMetadata(5, 5, 5, 4)
    }
    assertProtocolFailure {
      IsolatedPdfResultPolicy.requireSearchGeometry(intArrayOf(2, -1), 1)
    }
    assertProtocolFailure {
      IsolatedPdfResultPolicy.requireSearchGeometry(intArrayOf(1, 1), 1)
    }
  }

  @Test
  fun `rejects non-finite geometry and inconsistent bitmap metadata`() {
    assertProtocolFailure { IsolatedPdfResultPolicy.requirePageDimensions(Float.NaN, 792f) }
    assertProtocolFailure {
      IsolatedPdfResultPolicy.requireRectangleValues(
        floatArrayOf(4f, 1f, 2f, 3f),
        maximumRectangles = 1
      )
    }
    assertProtocolFailure {
      IsolatedPdfResultPolicy.requireRectangleValues(
        floatArrayOf(0f, 1f, Float.POSITIVE_INFINITY, 3f),
        maximumRectangles = 1
      )
    }
    assertProtocolFailure { IsolatedPdfResultPolicy.expectedBitmapBytes(100, 100, 39_999) }
    assertProtocolFailure {
      IsolatedPdfResultPolicy.expectedBitmapBytes(
        IsolatedPdfProtocol.MAXIMUM_BITMAP_DIMENSION,
        IsolatedPdfProtocol.MAXIMUM_BITMAP_DIMENSION,
        Int.MAX_VALUE
      )
    }
  }

  private fun assertProtocolFailure(block: () -> Unit) {
    assertThrows(PdfBackendProtocolException::class.java) { block() }
  }
}
