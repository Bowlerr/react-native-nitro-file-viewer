import Foundation
import CoreGraphics

struct DelimitedGridVisibleWindow: Equatable {
  let firstRow: Int
  let lastRow: Int
  let firstColumn: Int
  let lastColumn: Int
}

/// Shared body coordinates, including zero-area embeddings. All units are logical points.
struct DelimitedGridGeometry {
  static let rowHeaderWidth: CGFloat = 64
  static let columnHeaderHeight: CGFloat = 44
  let body: CGRect
  let cellWidth: CGFloat
  let rowHeight: CGFloat

  static func boundedZoom(_ scale: CGFloat) -> CGFloat { min(4, max(0.5, scale)) }
  static func bodyFontSize(_ preferredSize: CGFloat, zoom: CGFloat) -> CGFloat {
    preferredSize * zoom
  }
  static func headerFontSize(_ preferredSize: CGFloat, lineHeight: CGFloat) -> CGFloat {
    preferredSize * min(1, (columnHeaderHeight - 10) / lineHeight)
  }

  init(size: CGSize, zoom: CGFloat, scaledBodyLineHeight: CGFloat) {
    let scale = zoom
    body = CGRect(x: Self.rowHeaderWidth, y: Self.columnHeaderHeight,
      width: max(0, size.width - Self.rowHeaderWidth),
      height: max(0, size.height - Self.columnHeaderHeight))
    cellWidth = 160 * scale
    rowHeight = max(44 * scale, scaledBodyLineHeight + 10 * scale)
  }

  func clampedOffset(_ offset: CGPoint, rows: Int, columns: Int) -> CGPoint {
    guard body.width > 0, body.height > 0 else { return .zero }
    return CGPoint(x: min(max(0, offset.x), max(0, CGFloat(columns) * cellWidth - body.width)),
      y: min(max(0, offset.y), max(0, CGFloat(rows) * rowHeight - body.height)))
  }

  func offsetKeepingFocus(_ point: CGPoint, from previous: DelimitedGridGeometry, offset: CGPoint) -> CGPoint {
    CGPoint(x: (offset.x + point.x - previous.body.minX) * (cellWidth / previous.cellWidth) - (point.x - body.minX),
      y: (offset.y + point.y - previous.body.minY) * (rowHeight / previous.rowHeight) - (point.y - body.minY))
  }

  func visibleWindow(rows: Int, columns: Int, offset: CGPoint) -> DelimitedGridVisibleWindow? {
    guard body.width > 0, body.height > 0, rows > 0, columns > 0 else { return nil }
    let firstRow = max(0, Int(floor(offset.y / rowHeight)))
    let firstColumn = max(0, Int(floor(offset.x / cellWidth)))
    let lastRow = min(rows - 1, Int(ceil((offset.y + body.height) / rowHeight)) - 1)
    let lastColumn = min(columns - 1, Int(ceil((offset.x + body.width) / cellWidth)) - 1)
    guard firstRow <= lastRow, firstColumn <= lastColumn else { return nil }
    return DelimitedGridVisibleWindow(firstRow: firstRow, lastRow: lastRow,
      firstColumn: firstColumn, lastColumn: lastColumn)
  }

  func cellFrame(row: Int, column: Int, offset: CGPoint) -> CGRect {
    CGRect(x: body.minX + CGFloat(column) * cellWidth - offset.x,
      y: body.minY + CGFloat(row) * rowHeight - offset.y, width: cellWidth, height: rowHeight)
  }

  func clippedCellFrame(row: Int, column: Int, offset: CGPoint) -> CGRect? {
    guard body.width > 0, body.height > 0 else { return nil }
    let frame = cellFrame(row: row, column: column, offset: offset).intersection(body)
    return frame.isNull || frame.isEmpty ? nil : frame
  }

  func hit(_ point: CGPoint, rows: Int, columns: Int, offset: CGPoint) -> DelimitedGridAccessibleCoordinate? {
    guard body.width > 0, body.height > 0, body.contains(point) else { return nil }
    let column = Int(floor((point.x - body.minX + offset.x) / cellWidth))
    let row = Int(floor((point.y - body.minY + offset.y) / rowHeight))
    guard row >= 0, column >= 0, row < rows, column < columns else { return nil }
    return DelimitedGridAccessibleCoordinate(row: row, column: column)
  }
}
