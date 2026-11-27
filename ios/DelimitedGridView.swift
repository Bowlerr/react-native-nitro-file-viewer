import UIKit

/// A two-dimensional, canvas-rendered grid with a byte-bounded visible-row cache.
final class DelimitedGridView: UIView {
  var onZoomChange: (() -> Void)?
  var zoomState: NitroRendererZoomState {
    NitroRendererZoomState(scale: Double(zoom), minimum: 0.5, maximum: 4)
  }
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
  private var lastAccessibilityViewport: DelimitedGridAccessibilityViewport?

  private let rowHeaderWidth = DelimitedGridGeometry.rowHeaderWidth
  private let columnHeaderHeight = DelimitedGridGeometry.columnHeaderHeight
  private var bodyFont: UIFont {
    let preferred = UIFont.preferredFont(forTextStyle: .body)
    return preferred.withSize(DelimitedGridGeometry.bodyFontSize(preferred.pointSize, zoom: zoom))
  }
  private var headerFont: UIFont {
    let preferred = UIFont.preferredFont(forTextStyle: .caption1)
    return preferred.withSize(DelimitedGridGeometry.headerFontSize(preferred.pointSize, lineHeight: preferred.lineHeight))
  }
  private var geometry: DelimitedGridGeometry {
    DelimitedGridGeometry(size: bounds.size, zoom: zoom, scaledBodyLineHeight: bodyFont.lineHeight)
  }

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
    setNeedsDisplay()
  }

  override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
    super.traitCollectionDidChange(previousTraitCollection)
    if previousTraitCollection?.preferredContentSizeCategory != traitCollection.preferredContentSizeCategory ||
      previousTraitCollection?.legibilityWeight != traitCollection.legibilityWeight {
      clampOffsets()
      setNeedsDisplay()
      updateAccessibilityElementsForCurrentViewport(force: true)
    }
  }

  override func draw(_ rect: CGRect) {
    guard let context = UIGraphicsGetCurrentContext(), document.rowCount > 0, document.columnCount > 0
    else { return }
    let grid = geometry
    let font = bodyFont
    let headings = headerFont
    context.setLineWidth(1 / UIScreen.main.scale)
    context.setStrokeColor(UIColor.separator.cgColor)
    UIColor.secondarySystemBackground.setFill()
    context.fill(CGRect(x: 0, y: 0, width: bounds.width, height: columnHeaderHeight))
    context.fill(CGRect(x: 0, y: 0, width: rowHeaderWidth, height: bounds.height))
    context.stroke(CGRect(x: 0, y: 0, width: rowHeaderWidth, height: columnHeaderHeight))
    let offset = CGPoint(x: horizontalOffset, y: verticalOffset)
    guard let window = grid.visibleWindow(rows: document.rowCount, columns: document.columnCount, offset: offset)
    else {
      accessibilityElements = []
      lastAccessibilityViewport = nil
      return
    }
    context.saveGState()
    context.clip(to: grid.body)
    for row in window.firstRow...window.lastRow {
      let values = rowCache.object(forKey: NSNumber(value: row))?.values
      if values == nil { requestRow(row) }
      for column in window.firstColumn...window.lastColumn {
        let cellRect = grid.cellFrame(row: row, column: column, offset: offset)
        if row == selectedRow, column == selectedColumn {
          UIColor.systemBlue.withAlphaComponent(0.14).setFill()
          context.fill(cellRect)
        } else if document.hasHeader, row == 0 {
          UIColor.secondarySystemBackground.setFill()
          context.fill(cellRect)
        }
        context.stroke(cellRect)
        if let value = values?[safe: column] {
          drawText(value, in: cellRect.insetBy(dx: 10 * zoom, dy: 5 * zoom), font: font)
        }
      }
    }
    context.restoreGState()
    context.saveGState()
    context.clip(to: CGRect(x: grid.body.minX, y: 0, width: grid.body.width, height: columnHeaderHeight))
    for column in window.firstColumn...window.lastColumn {
      let left = grid.cellFrame(row: 0, column: column, offset: offset).minX
      let headerRect = CGRect(x: left, y: 0, width: grid.cellWidth, height: columnHeaderHeight)
      context.stroke(headerRect)
      drawText(columnName(column), in: headerRect.insetBy(dx: 10, dy: 5), font: headings)
    }
    context.restoreGState()
    context.saveGState()
    context.clip(to: CGRect(x: 0, y: grid.body.minY, width: rowHeaderWidth, height: grid.body.height))
    for row in window.firstRow...window.lastRow {
      let top = grid.cellFrame(row: row, column: 0, offset: offset).minY
      let headerRect = CGRect(x: 0, y: top, width: rowHeaderWidth, height: grid.rowHeight)
      context.stroke(headerRect)
      drawText(String(row + 1), in: headerRect.insetBy(dx: 10, dy: 5), font: headings)
    }
    context.restoreGState()
    updateAccessibilityElements(window: window)
  }

  func goTo(row: Int, column: Int) {
    guard
      (0..<document.rowCount).contains(row),
      (0..<document.columnCount).contains(column)
    else { return }
    selectedRow = row
    selectedColumn = column
    horizontalOffset = CGFloat(column) * geometry.cellWidth
    verticalOffset = CGFloat(row) * geometry.rowHeight
    clampOffsets()
    requestRow(row)
    setNeedsDisplay()
    updateAccessibilityElementsForCurrentViewport(force: true)
  }

  func setZoom(_ scale: Double) {
    let previous = geometry
    zoom = DelimitedGridGeometry.boundedZoom(CGFloat(scale))
    let next = geometry.offsetKeepingFocus(CGPoint(x: bounds.midX, y: bounds.midY), from: previous,
      offset: CGPoint(x: horizontalOffset, y: verticalOffset))
    horizontalOffset = next.x
    verticalOffset = next.y
    clampOffsets()
    setNeedsDisplay()
    updateAccessibilityElementsForCurrentViewport(force: true)
    onZoomChange?()
  }

  func close() {
    closed = true
    pendingLock.withLock {
      cacheGeneration += 1
      pendingRows.removeAll(keepingCapacity: false)
    }
    rowCache.removeAllObjects()
    accessibilityElements = []
    lastAccessibilityViewport = nil
  }

  func purgeCaches() {
    guard !closed else { return }
    pendingLock.withLock {
      cacheGeneration += 1
      pendingRows.removeAll(keepingCapacity: false)
    }
    rowCache.removeAllObjects()
    accessibilityElements = []
    lastAccessibilityViewport = nil
  }

  func restoreAfterBackground() {
    guard !closed else { return }
    setNeedsDisplay()
    updateAccessibilityElementsForCurrentViewport(force: true)
  }

  override func accessibilityScroll(_ direction: UIAccessibilityScrollDirection) -> Bool {
    let previousX = horizontalOffset
    let previousY = verticalOffset
    let grid = geometry
    guard grid.body.width > 0, grid.body.height > 0 else { return false }
    let horizontalPage = max(grid.cellWidth, grid.body.width)
    let verticalPage = max(grid.rowHeight, grid.body.height)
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
      onZoomChange?()
    }
  }

  @objc private func handlePinch(_ recognizer: UIPinchGestureRecognizer) {
    if recognizer.state == .ended || recognizer.state == .cancelled {
      updateAccessibilityElementsForCurrentViewport(force: true)
      return
    }
    guard recognizer.state == .changed else { return }
    let location = recognizer.location(in: self)
    let previous = geometry
    zoom = DelimitedGridGeometry.boundedZoom(zoom * recognizer.scale)
    let next = geometry.offsetKeepingFocus(location, from: previous,
      offset: CGPoint(x: horizontalOffset, y: verticalOffset))
    horizontalOffset = next.x
    verticalOffset = next.y
    recognizer.scale = 1
    clampOffsets()
    setNeedsDisplay()
  }

  @objc private func handleTap(_ recognizer: UITapGestureRecognizer) {
    let point = recognizer.location(in: self)
    guard let coordinate = geometry.hit(point, rows: document.rowCount, columns: document.columnCount,
      offset: CGPoint(x: horizontalOffset, y: verticalOffset)) else { return }
    selectCell(row: coordinate.row, column: coordinate.column, announce: true)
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
    let grid = geometry
    guard grid.clippedCellFrame(row: row, column: column,
      offset: CGPoint(x: horizontalOffset, y: verticalOffset)) != nil else { return false }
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
      lastAccessibilityViewport = nil
      return
    }
    updateAccessibilityElements(window: window, force: force)
  }

  private func updateAccessibilityElements(
    window: DelimitedGridVisibleWindow,
    force: Bool = false
  ) {
    let grid = geometry
    let offset = CGPoint(x: horizontalOffset, y: verticalOffset)
    let viewport = DelimitedGridAccessibilityViewport(window: window, offset: offset,
      body: grid.body, cellSize: CGSize(width: grid.cellWidth, height: grid.rowHeight))
    guard force || viewport != lastAccessibilityViewport else { return }
    lastAccessibilityViewport = viewport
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
      guard let clippedFrame = grid.clippedCellFrame(row: coordinate.row, column: coordinate.column, offset: offset)
      else { return nil }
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
    geometry.visibleWindow(rows: document.rowCount, columns: document.columnCount,
      offset: CGPoint(x: horizontalOffset, y: verticalOffset))
  }

  private func accessibilityPageDescription() -> String {
    guard let window = visibleWindow() else { return "Empty spreadsheet" }
    return "Rows \(window.firstRow + 1) to \(window.lastRow + 1), columns \(columnName(window.firstColumn)) to \(columnName(window.lastColumn))"
  }

  private func drawText(_ value: String, in rect: CGRect, font: UIFont) {
    let paragraph = NSMutableParagraphStyle()
    paragraph.lineBreakMode = .byTruncatingTail
    paragraph.alignment = .left
    (value as NSString).draw(
      in: rect,
      withAttributes: [
        .font: font,
        .foregroundColor: UIColor.label,
        .paragraphStyle: paragraph,
      ]
    )
  }

  private func clampOffsets() {
    let offset = geometry.clampedOffset(CGPoint(x: horizontalOffset, y: verticalOffset),
      rows: document.rowCount, columns: document.columnCount)
    horizontalOffset = offset.x
    verticalOffset = offset.y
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

private struct DelimitedGridAccessibilityViewport: Equatable {
  let window: DelimitedGridVisibleWindow
  let offset: CGPoint
  let body: CGRect
  let cellSize: CGSize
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
