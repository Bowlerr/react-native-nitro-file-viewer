package com.margelo.nitro.nitrofileviewer

internal data class DelimitedGridAccessibleCoordinate(
  val row: Int,
  val column: Int
)

internal object DelimitedGridAccessibility {
  const val MAXIMUM_VISIBLE_CELLS = 1_024
  const val MAXIMUM_SPOKEN_VALUE_CHARACTERS = 4_096

  fun coordinateKey(row: Int, column: Int): Long =
    (row.toLong() shl 32) or (column.toLong() and 0xffffffffL)

  fun cellReference(row: Int, column: Int): String = "${columnName(column)}${row + 1}"

  fun cellLabel(row: Int, column: Int): String {
    val name = columnName(column)
    return "Cell $name${row + 1}, column $name, row ${row + 1}"
  }

  fun spokenValue(value: String): String {
    if (value.isEmpty()) return "Empty"
    var end = 0
    var count = 0
    while (end < value.length && count < MAXIMUM_SPOKEN_VALUE_CHARACTERS) {
      end += Character.charCount(value.codePointAt(end))
      count += 1
    }
    return if (end == value.length) value else value.substring(0, end) + "…"
  }

  fun visibleCoordinates(
    rowCount: Int,
    columnCount: Int,
    firstRow: Int,
    lastRow: Int,
    firstColumn: Int,
    lastColumn: Int
  ): List<DelimitedGridAccessibleCoordinate> {
    if (rowCount <= 0 || columnCount <= 0) return emptyList()
    val rows = firstRow.coerceAtLeast(0)..lastRow.coerceAtMost(rowCount - 1)
    val columns = firstColumn.coerceAtLeast(0)..lastColumn.coerceAtMost(columnCount - 1)
    val boundedRows = rows.count().coerceAtMost(MAXIMUM_VISIBLE_CELLS)
    val boundedColumns = columns.count().coerceAtMost(MAXIMUM_VISIBLE_CELLS)
    val result = ArrayList<DelimitedGridAccessibleCoordinate>(
      (boundedRows * boundedColumns).coerceAtMost(MAXIMUM_VISIBLE_CELLS)
    )
    for (row in rows) {
      for (column in columns) {
        result += DelimitedGridAccessibleCoordinate(row, column)
        if (result.size == MAXIMUM_VISIBLE_CELLS) return result
      }
    }
    return result
  }

  private fun columnName(index: Int): String {
    var value = index.coerceAtLeast(0) + 1
    val result = StringBuilder()
    while (value > 0) {
      result.append(('A'.code + (value - 1) % 26).toChar())
      value = (value - 1) / 26
    }
    return result.reverse().toString()
  }
}
