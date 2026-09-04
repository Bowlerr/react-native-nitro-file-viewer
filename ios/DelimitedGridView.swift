import UIKit

/// A two-dimensional, canvas-rendered grid with a byte-bounded visible-row cache.
final class DelimitedGridView: UIView {
  private let document: DelimitedTextDocument
  private let onCellSelected: (Int, Int, String) -> Void
  private let rowLoader = DispatchQueue(
    label: "com.margelo.nitro.fileviewer.csv.rows",
    qos: .userInitiated,
    attributes: .concurrent
  )
  private let rowCache = NSCache<NSNumber, DelimitedRowBox>()
  private let pendingLock = NSLock()
  private var pendingRows = Set<Int>()
  private var cacheGeneration = 0
  private var horizontalOffset: CGFloat = 0
  private var verticalOffset: CGFloat = 0
  private var zoom: CGFloat = 1
  private var selectedRow = -1
  private var selectedColumn = -1
  private var closed = false
  private var lastAccessibilityWindow: DelimitedGridVisibleWindow?

  private let baseCellWidth: CGFloat = 160
  private let baseRowHeight: CGFloat = 44
  private let rowHeaderWidth: CGFloat = 64
  private let columnHeaderHeight: CGFloat = 44

  init(
    frame: CGRect,
    document: DelimitedTextDocument,
    maxCacheBytes: Int,
    onCellSelected: @escaping (Int, Int, String) -> Void
  ) {
    self.document = document
    self.onCellSelected = onCellSelected
    super.init(frame: frame)
    rowCache.totalCostLimit = max(256 * 1024, maxCacheBytes)
    backgroundColor = .systemBackground
    isMultipleTouchEnabled = true
    isAccessibilityElement = false
    shouldGroupAccessibilityChildren = false

    addGestureRecognizer(UIPanGestureRecognizer(target: self, action: #selector(handlePan(_:))))
    addGestureRecognizer(UIPinchGestureRecognizer(target: self, action: #selector(handlePinch(_:))))
    addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(handleTap(_:))))
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    clampOffsets()
    updateAccessibilityElementsForCurrentViewport(force: true)
  }

  override func draw(_ rect: CGRect) {
    guard
      let context = UIGraphicsGetCurrentContext(),
      document.rowCount > 0,
      document.columnCount > 0
    else { return }

    let cellWidth = baseCellWidth * zoom
    let rowHeight = baseRowHeight * zoom
    let firstRow = max(0, Int(floor(verticalOffset / rowHeight)))
    let lastRow = min(document.rowCount - 1, firstRow + Int(bounds.height / rowHeight) + 2)
    let firstColumn = max(0, Int(floor(horizontalOffset / cellWidth)))
    let lastColumn = min(
      document.columnCount - 1,
      firstColumn + Int(bounds.width / cellWidth) + 2
    )

    context.setLineWidth(1 / UIScreen.main.scale)
    context.setStrokeColor(UIColor.separator.cgColor)
    for row in firstRow...lastRow {
      let top = columnHeaderHeight + CGFloat(row) * rowHeight - verticalOffset
      let values = rowCache.object(forKey: NSNumber(value: row))?.values
      if values == nil { requestRow(row) }
      for column in firstColumn...lastColumn {
        let left = rowHeaderWidth + CGFloat(column) * cellWidth - horizontalOffset
        let cellRect = CGRect(x: left, y: top, width: cellWidth, height: rowHeight)
        if row == selectedRow, column == selectedColumn {
          UIColor.systemBlue.withAlphaComponent(0.14).setFill()
          context.fill(cellRect)
        } else if document.hasHeader, row == 0 {
          UIColor.secondarySystemBackground.setFill()
          context.fill(cellRect)
        }
        context.stroke(cellRect)
        if let value = values?[safe: column] {
          drawText(value, in: cellRect.insetBy(dx: 10, dy: 5))
        }
      }
    }

    UIColor.secondarySystemBackground.setFill()
    context.fill(CGRect(x: 0, y: 0, width: bounds.width, height: columnHeaderHeight))
    context.fill(CGRect(x: 0, y: 0, width: rowHeaderWidth, height: bounds.height))
    for column in firstColumn...lastColumn {
      let left = rowHeaderWidth + CGFloat(column) * cellWidth - horizontalOffset
      let headerRect = CGRect(x: left, y: 0, width: cellWidth, height: columnHeaderHeight)
      context.stroke(headerRect)
      drawText(columnName(column), in: headerRect.insetBy(dx: 10, dy: 5))
    }
    for row in firstRow...lastRow {
      let top = columnHeaderHeight + CGFloat(row) * rowHeight - verticalOffset
      let headerRect = CGRect(x: 0, y: top, width: rowHeaderWidth, height: rowHeight)
      context.stroke(headerRect)
      drawText(String(row + 1), in: headerRect.insetBy(dx: 10, dy: 5))
    }
    context.stroke(CGRect(x: 0, y: 0, width: rowHeaderWidth, height: columnHeaderHeight))
    updateAccessibilityElements(
      window: DelimitedGridVisibleWindow(
        firstRow: firstRow,
        lastRow: lastRow,
        firstColumn: firstColumn,
        lastColumn: lastColumn
      )
    )
  }

  func goTo(row: Int, column: Int) {
    guard
      (0..<document.rowCount).contains(row),
      (0..<document.columnCount).contains(column)
    else { return }
    selectedRow = row
    selectedColumn = column
    horizontalOffset = CGFloat(column) * baseCellWidth * zoom
    verticalOffset = CGFloat(row) * baseRowHeight * zoom
    clampOffsets()
    requestRow(row)
    setNeedsDisplay()
    updateAccessibilityElementsForCurrentViewport(force: true)
  }

  func setZoom(_ scale: Double) {
    zoom = CGFloat(scale).clamped(to: 0.5...4)
    clampOffsets()
    setNeedsDisplay()
    updateAccessibilityElementsForCurrentViewport(force: true)
  }

  func close() {
    closed = true
    pendingLock.withLock {
      cacheGeneration += 1
      pendingRows.removeAll(keepingCapacity: false)
    }
    rowCache.removeAllObjects()
    accessibilityElements = []
    lastAccessibilityWindow = nil
  }

  func purgeCaches() {
    guard !closed else { return }
    pendingLock.withLock {
      cacheGeneration += 1
      pendingRows.removeAll(keepingCapacity: false)
    }
    rowCache.removeAllObjects()
    accessibilityElements = []
    lastAccessibilityWindow = nil
  }

  func restoreAfterBackground() {
    guard !closed else { return }
    setNeedsDisplay()
    updateAccessibilityElementsForCurrentViewport(force: true)
  }

  override func accessibilityScroll(_ direction: UIAccessibilityScrollDirection) -> Bool {
    let previousX = horizontalOffset
    let previousY = verticalOffset
    let horizontalPage = max(baseCellWidth * zoom, bounds.width - rowHeaderWidth)
    let verticalPage = max(baseRowHeight * zoom, bounds.height - columnHeaderHeight)
    switch direction {
    case .left:
      horizontalOffset -= horizontalPage
    case .right:
      horizontalOffset += horizontalPage
    case .up:
      verticalOffset -= verticalPage
    case .down:
      verticalOffset += verticalPage
    default:
      return false
    }
    clampOffsets()
    guard previousX != horizontalOffset || previousY != verticalOffset else { return false }
    setNeedsDisplay()
    updateAccessibilityElementsForCurrentViewport(force: true)
    UIAccessibility.post(notification: .pageScrolled, argument: accessibilityPageDescription())
    return true
  }

  @objc private func handlePan(_ recognizer: UIPanGestureRecognizer) {
    let translation = recognizer.translation(in: self)
    horizontalOffset -= translation.x
    verticalOffset -= translation.y
    recognizer.setTranslation(.zero, in: self)
    clampOffsets()
    setNeedsDisplay()
    if recognizer.state == .ended || recognizer.state == .cancelled {
      updateAccessibilityElementsForCurrentViewport(force: true)
    }
  }

  @objc private func handlePinch(_ recognizer: UIPinchGestureRecognizer) {
    if recognizer.state == .ended || recognizer.state == .cancelled {
      updateAccessibilityElementsForCurrentViewport(force: true)
      return
    }
    guard recognizer.state == .changed else { return }
    let location = recognizer.location(in: self)
    let previous = zoom
    zoom = (zoom * recognizer.scale).clamped(to: 0.5...4)
    let factor = zoom / previous
    horizontalOffset = max(
      0,
      (horizontalOffset + location.x - rowHeaderWidth) * factor -
        (location.x - rowHeaderWidth)
    )
    verticalOffset = max(
      0,
      (verticalOffset + location.y - columnHeaderHeight) * factor -
        (location.y - columnHeaderHeight)
    )
    recognizer.scale = 1
    clampOffsets()
    setNeedsDisplay()
  }

  @objc private func handleTap(_ recognizer: UITapGestureRecognizer) {
    let point = recognizer.location(in: self)
    guard point.x >= rowHeaderWidth, point.y >= columnHeaderHeight else { return }
    let column = Int(
      floor((point.x - rowHeaderWidth + horizontalOffset) / (baseCellWidth * zoom))
    )
    let row = Int(
      floor((point.y - columnHeaderHeight + verticalOffset) / (baseRowHeight * zoom))
    )
    guard
      (0..<document.rowCount).contains(row),
      (0..<document.columnCount).contains(column)
    else { return }
    selectCell(row: row, column: column, announce: true)
  }

  private func requestRow(_ row: Int) {
    guard !closed, rowCache.object(forKey: NSNumber(value: row)) == nil else { return }
    let (inserted, generation) = pendingLock.withLock {
      (pendingRows.insert(row).inserted, cacheGeneration)
    }
    guard inserted else { return }
    rowLoader.async { [weak self] in
      guard let self else { return }
      let values = try? self.document.readRow(row)
      let current = self.pendingLock.withLock {
        self.pendingRows.remove(row)
        return self.cacheGeneration == generation
      }
      guard !self.closed, current, let values else { return }
      let cost = max(1, values.reduce(0) { $0 + $1.utf16.count * 2 })
      self.rowCache.setObject(DelimitedRowBox(values), forKey: NSNumber(value: row), cost: cost)
      DispatchQueue.main.async { [weak self] in
        self?.setNeedsDisplay()
        self?.updateAccessibilityElementsForCurrentViewport(force: true)
      }
    }
  }

  fileprivate func selectAccessibilityCell(row: Int, column: Int) -> Bool {
    guard
      (0..<document.rowCount).contains(row),
      (0..<document.columnCount).contains(column)
    else { return false }
    selectCell(row: row, column: column, announce: false)
    updateAccessibilityElementsForCurrentViewport(force: true)
    if let element = (accessibilityElements as? [DelimitedGridCellAccessibilityElement])?
      .first(where: { $0.row == row && $0.column == column }) {
      UIAccessibility.post(notification: .layoutChanged, argument: element)
    }
    return true
  }

  private func selectCell(row: Int, column: Int, announce: Bool) {
    selectedRow = row
    selectedColumn = column
    let value = rowCache.object(forKey: NSNumber(value: row))?.values[safe: column] ?? ""
    onCellSelected(row, column, value)
    if announce {
      UIAccessibility.post(
        notification: .announcement,
        argument: DelimitedGridAccessibility.cellLabel(row: row, column: column)
      )
    }
    setNeedsDisplay()
  }

  private func updateAccessibilityElementsForCurrentViewport(force: Bool = false) {
    guard let window = visibleWindow() else {
      accessibilityElements = []
      lastAccessibilityWindow = nil
      return
    }
    updateAccessibilityElements(window: window, force: force)
  }

  private func updateAccessibilityElements(
    window: DelimitedGridVisibleWindow,
    force: Bool = false
  ) {
    guard force || window != lastAccessibilityWindow else { return }
    lastAccessibilityWindow = window
    let cellWidth = baseCellWidth * zoom
    let rowHeight = baseRowHeight * zoom
    accessibilityElements = DelimitedGridAccessibility.visibleCoordinates(
      rowCount: document.rowCount,
      columnCount: document.columnCount,
      firstRow: window.firstRow,
      lastRow: window.lastRow,
      firstColumn: window.firstColumn,
      lastColumn: window.lastColumn
    ).compactMap { coordinate in
      let element = DelimitedGridCellAccessibilityElement(
        container: self,
        row: coordinate.row,
        column: coordinate.column
      )
      let left = rowHeaderWidth + CGFloat(coordinate.column) * cellWidth - horizontalOffset
      let top = columnHeaderHeight + CGFloat(coordinate.row) * rowHeight - verticalOffset
      let clippedFrame = CGRect(
        x: left,
        y: top,
        width: cellWidth,
        height: rowHeight
      ).intersection(bounds)
      guard !clippedFrame.isNull, clippedFrame.width > 0, clippedFrame.height > 0 else {
        return nil
      }
      element.accessibilityFrameInContainerSpace = clippedFrame
      element.accessibilityLabel = DelimitedGridAccessibility.cellLabel(
        row: coordinate.row,
        column: coordinate.column
      )
      let value = rowCache.object(forKey: NSNumber(value: coordinate.row))?
        .values[safe: coordinate.column] ?? ""
      element.accessibilityValue = DelimitedGridAccessibility.spokenValue(value)
      var traits: UIAccessibilityTraits = [.button]
      if document.hasHeader, coordinate.row == 0 { traits.insert(.header) }
      if coordinate.row == selectedRow, coordinate.column == selectedColumn {
        traits.insert(.selected)
      }
      element.accessibilityTraits = traits
      let reference = DelimitedGridAccessibility.cellReference(
        row: coordinate.row,
        column: coordinate.column
      )
      element.accessibilityIdentifier = "delimited-cell-\(reference)"
      return element
    }
  }

  private func visibleWindow() -> DelimitedGridVisibleWindow? {
    guard bounds.width > 0, bounds.height > 0, document.rowCount > 0, document.columnCount > 0
    else { return nil }
    let cellWidth = baseCellWidth * zoom
    let rowHeight = baseRowHeight * zoom
    let firstRow = max(0, Int(floor(verticalOffset / rowHeight)))
    let firstColumn = max(0, Int(floor(horizontalOffset / cellWidth)))
    return DelimitedGridVisibleWindow(
      firstRow: firstRow,
      lastRow: min(document.rowCount - 1, firstRow + Int(bounds.height / rowHeight) + 2),
      firstColumn: firstColumn,
      lastColumn: min(
        document.columnCount - 1,
        firstColumn + Int(bounds.width / cellWidth) + 2
      )
    )
  }

  private func accessibilityPageDescription() -> String {
    guard let window = visibleWindow() else { return "Empty spreadsheet" }
    return "Rows \(window.firstRow + 1) to \(window.lastRow + 1), columns \(columnName(window.firstColumn)) to \(columnName(window.lastColumn))"
  }

  private func drawText(_ value: String, in rect: CGRect) {
    let paragraph = NSMutableParagraphStyle()
    paragraph.lineBreakMode = .byTruncatingTail
    paragraph.alignment = .left
    (value as NSString).draw(
      in: rect,
      withAttributes: [
        .font: UIFont.preferredFont(forTextStyle: .body),
        .foregroundColor: UIColor.label,
        .paragraphStyle: paragraph,
      ]
    )
  }

  private func clampOffsets() {
    let maximumX = max(
      0,
      CGFloat(document.columnCount) * baseCellWidth * zoom -
        max(0, bounds.width - rowHeaderWidth)
    )
    let maximumY = max(
      0,
      CGFloat(document.rowCount) * baseRowHeight * zoom -
        max(0, bounds.height - columnHeaderHeight)
    )
    horizontalOffset = horizontalOffset.clamped(to: 0...maximumX)
    verticalOffset = verticalOffset.clamped(to: 0...maximumY)
  }

  private func columnName(_ index: Int) -> String {
    var value = index + 1
    var characters: [Character] = []
    while value > 0 {
      characters.append(Character(UnicodeScalar(65 + (value - 1) % 26)!))
      value = (value - 1) / 26
    }
    return String(characters.reversed())
  }
}

private struct DelimitedGridVisibleWindow: Equatable {
  let firstRow: Int
  let lastRow: Int
  let firstColumn: Int
  let lastColumn: Int
}

private final class DelimitedGridCellAccessibilityElement: UIAccessibilityElement {
  weak var grid: DelimitedGridView?
  let row: Int
  let column: Int

  init(container: DelimitedGridView, row: Int, column: Int) {
    grid = container
    self.row = row
    self.column = column
    super.init(accessibilityContainer: container)
  }

  override func accessibilityActivate() -> Bool {
    grid?.selectAccessibilityCell(row: row, column: column) ?? false
  }
}

private final class DelimitedRowBox {
  let values: [String]
  init(_ values: [String]) { self.values = values }
}

private extension Collection {
  subscript(safe index: Index) -> Element? {
    indices.contains(index) ? self[index] : nil
  }
}

private extension Comparable {
  func clamped(to range: ClosedRange<Self>) -> Self {
    min(max(self, range.lowerBound), range.upperBound)
  }
}

private extension NSLock {
  func withLock<T>(_ body: () -> T) -> T {
    lock()
    defer { unlock() }
    return body()
  }
}
