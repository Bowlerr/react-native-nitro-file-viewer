import Foundation
import CoreGraphics

@main
struct DelimitedGridGeometryHostTest {
  static func main() throws {
    var assertions = 0
    var failures = 0
    func check(_ condition: Bool, _ label: String) {
      assertions += 1
      if !condition { failures += 1; print("FAIL \(label)") }
    }
    for zoom: CGFloat in [0.5, 1, 2, 4] {
      for preferred: CGFloat in [17, 34] {
        let size = DelimitedGridGeometry.bodyFontSize(preferred, zoom: zoom)
        let line = preferred * 1.3 * zoom
        let g = DelimitedGridGeometry(size: CGSize(width: 360, height: 220), zoom: zoom, scaledBodyLineHeight: line)
        check(size == preferred * zoom, "system-resolved body size scales exactly once")
        check(g.cellWidth == 160 * zoom, "160-point cells zoom uniformly")
        check(g.rowHeight >= line + 10 * zoom, "chosen scaled line has vertical room")
        if preferred == 17 { check(g.rowHeight == 44 * zoom, "default44-point rows retained") }
        check(DelimitedGridGeometry.headerFontSize(12, lineHeight: 14) == 12, "header size independent of document zoom")
        let offset = g.clampedOffset(CGPoint(x: 3 * g.cellWidth, y: 3 * g.rowHeight), rows: 4, columns: 4)
        let frame = g.clippedCellFrame(row: 3, column: 3, offset: offset)
        check(frame != nil, "go-to D4 reachable after zoom")
        if let frame {
          let hit = g.hit(CGPoint(x: frame.midX, y: frame.midY), rows: 4, columns: 4, offset: offset)
          check(hit == DelimitedGridAccessibleCoordinate(row: 3, column: 3), "draw/hit/AX agree on D4")
          check(frame.minX >= 64 && frame.minY >= 44 && frame.maxX <= 360 && frame.maxY <= 220,
            "D4 accessibility frame only in unobscured body")
        }
        let partial = g.clippedCellFrame(row: 0, column: 0, offset: CGPoint(x: 20, y: 10))
        check(partial == nil || (partial!.minX >= 64 && partial!.minY >= 44), "occluded cell cannot expose header area")
        check(g.hit(CGPoint(x: 63, y: 80), rows: 4, columns: 4, offset: .zero) == nil, "row header not a body hit")
      }
    }
    check(DelimitedGridGeometry.boundedZoom(0.1) == 0.5 && DelimitedGridGeometry.boundedZoom(9) == 4, "unchanged zoom clamp")
    for size in [CGSize(width: 64, height: 200), CGSize(width: 360, height: 44), CGSize(width: 4, height: 4), .zero] {
      let g = DelimitedGridGeometry(size: size, zoom: 1, scaledBodyLineHeight: 22)
      let offset = g.clampedOffset(CGPoint(x: 640, y: 176), rows: 4, columns: 4)
      check(offset == .zero, "no-body pan is zero")
      check(g.visibleWindow(rows: 4, columns: 4, offset: offset) == nil, "no-body visible window is nil, never4...3")
      check(g.hit(CGPoint(x: 65, y: 45), rows: 4, columns: 4, offset: offset) == nil, "no-body hit absent")
      check(g.clippedCellFrame(row: 0, column: 0, offset: offset) == nil, "no-body AX cell absent")
    }
    let restored = DelimitedGridGeometry(size: CGSize(width: 360, height: 220), zoom: 2, scaledBodyLineHeight: 44)
    let recovered = restored.clampedOffset(CGPoint(x: 960, y: 264), rows: 4, columns: 4)
    check(restored.visibleWindow(rows: 4, columns: 4, offset: recovered) != nil, "positive resize recovers")
    check(restored.clippedCellFrame(row: 3, column: 3, offset: recovered) != nil, "D4 recovers after header-only size")
    let beforePinch = DelimitedGridGeometry(size: CGSize(width: 360, height: 220), zoom: 1, scaledBodyLineHeight: 44)
    let afterPinch = DelimitedGridGeometry(size: CGSize(width: 360, height: 220), zoom: 2, scaledBodyLineHeight: 89)
    let focus = CGPoint(x: 150, y: 120), oldOffset = CGPoint(x: 50, y: 45)
    let nextOffset = afterPinch.offsetKeepingFocus(focus, from: beforePinch, offset: oldOffset)
    check(abs((oldOffset.y + focus.y - 44) / beforePinch.rowHeight - (nextOffset.y + focus.y - 44) / afterPinch.rowHeight) < 0.00001,
      "pinch anchors measured row geometry, not assumed line-height ratio")
    let fixtures = URL(fileURLWithPath: CommandLine.arguments[1])
    let cache = URL(fileURLWithPath: CommandLine.arguments[2])
    for format in [ResolvedFormat.csv, .tsv] {
      let document = try DelimitedTextDocument.open(sourceURL: fixtures.appendingPathComponent("delimited.\(format.rawValue)"),
        cacheDirectory: cache.appendingPathComponent(format.rawValue), format: format, encoding: .utf8,
        delimiterHint: "", hasHeader: true,
        limits: DelimitedTextLimits(maxRows: 100, maxColumns: 100, maxPopulatedCells: 1000,
          maxFormulaLikeCells: 1000, maxFieldLengthBytes: 1024, maxLineLengthBytes: 4096,
          maxDecodedTextBytes: 1048576, maxProcessingTimeMilliseconds: 5000), isCancelled: { false })
      check(document.rowCount == 4 && document.columnCount == 4, "exact4x4 native fixture parse")
      check(try document.readRow(3)[3] == "51.00", "D4 literal51.00 preserved")
      check(try document.readRow(1)[2] == "=1+1", "formula-like source stays inert text")
      if format == .csv { check(try document.readRow(1)[1] == "Alpha, quoted", "quoted comma preserved") }
      check(DelimitedGridAccessibility.cellReference(row: 3, column: 3) == "D4", "native AX identifies D4")
      document.close()
    }
    print("Swift delimited assertions=\(assertions) failures=\(failures)")
    if failures > 0 { exit(1) }
  }
}
