package com.margelo.nitro.nitrofileviewer

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class DelimitedGridAccessibilityTest {
  @Test
  fun `describes cells with row and column coordinates`() {
    assertEquals("A1", DelimitedGridAccessibility.cellReference(0, 0))
    assertEquals("AA12", DelimitedGridAccessibility.cellReference(11, 26))
    assertEquals(
      "Cell AA12, column AA, row 12",
      DelimitedGridAccessibility.cellLabel(11, 26)
    )
  }

  @Test
  fun `bounds spoken values without splitting a surrogate pair`() {
    assertEquals("Empty", DelimitedGridAccessibility.spokenValue(""))
    val longValue = "a".repeat(4_095) + "🔐tail"
    val spoken = DelimitedGridAccessibility.spokenValue(longValue)
    assertEquals("a".repeat(4_095) + "🔐…", spoken)
    assertEquals(
      DelimitedGridAccessibility.MAXIMUM_SPOKEN_VALUE_CHARACTERS + 1,
      spoken.codePointCount(0, spoken.length)
    )
  }

  @Test
  fun `visible virtual cells are row-major and bounded`() {
    val cells = DelimitedGridAccessibility.visibleCoordinates(
      rowCount = 10_000,
      columnCount = 10_000,
      firstRow = 0,
      lastRow = 9_999,
      firstColumn = 0,
      lastColumn = 9_999
    )
    assertEquals(DelimitedGridAccessibility.MAXIMUM_VISIBLE_CELLS, cells.size)
    assertEquals(DelimitedGridAccessibleCoordinate(0, 0), cells.first())
    assertEquals(DelimitedGridAccessibleCoordinate(0, 1), cells[1])
    assertEquals(DelimitedGridAccessibleCoordinate(0, 1_023), cells.last())
    assertTrue(
      DelimitedGridAccessibility.visibleCoordinates(5, 5, 4, 2, 0, 1).isEmpty()
    )
  }
}
