import Foundation

struct DelimitedGridAccessibleCoordinate: Equatable {
  let row: Int
  let column: Int
}

enum DelimitedGridAccessibility {
  static let maximumVisibleCells = 1_024
  static let maximumSpokenValueCharacters = 4_096

  static func cellReference(row: Int, column: Int) -> String {
    "\(columnName(column))\(row + 1)"
  }

  static func cellLabel(row: Int, column: Int) -> String {
    let name = columnName(column)
    return "Cell \(name)\(row + 1), column \(name), row \(row + 1)"
  }

  static func spokenValue(_ value: String) -> String {
    guard !value.isEmpty else { return "Empty" }
    guard let end = value.index(
      value.startIndex,
      offsetBy: maximumSpokenValueCharacters,
      limitedBy: value.endIndex
    ), end != value.endIndex else {
      return value
    }
    return String(value[..<end]) + "…"
  }

  static func visibleCoordinates(
    rowCount: Int,
    columnCount: Int,
    firstRow: Int,
    lastRow: Int,
    firstColumn: Int,
    lastColumn: Int
  ) -> [DelimitedGridAccessibleCoordinate] {
    guard rowCount > 0, columnCount > 0 else { return [] }
    let lowerRow = max(0, firstRow)
    let upperRow = min(rowCount - 1, lastRow)
    let lowerColumn = max(0, firstColumn)
    let upperColumn = min(columnCount - 1, lastColumn)
    guard lowerRow <= upperRow, lowerColumn <= upperColumn else { return [] }
    let rows = lowerRow...upperRow
    let columns = lowerColumn...upperColumn
    var result: [DelimitedGridAccessibleCoordinate] = []
    let boundedRows = min(maximumVisibleCells, rows.count)
    let boundedColumns = min(maximumVisibleCells, columns.count)
    result.reserveCapacity(min(maximumVisibleCells, boundedRows * boundedColumns))
    for row in rows {
      for column in columns {
        result.append(DelimitedGridAccessibleCoordinate(row: row, column: column))
        if result.count == maximumVisibleCells { return result }
      }
    }
    return result
  }

  private static func columnName(_ index: Int) -> String {
    var value = max(0, index) + 1
    var characters: [Character] = []
    while value > 0 {
      characters.append(Character(UnicodeScalar(65 + (value - 1) % 26)!))
      value = (value - 1) / 26
    }
    return String(characters.reversed())
  }
}
