import UIKit

/// A virtualized native text surface. Each reusable cell loads one bounded
/// page from the disk-backed document and retains native selection/copying.
final class NitroPagedTextView: UIView, UITableViewDataSource, UITableViewDelegate {
  private let document: PagedTextDocument
  private let loader: DispatchQueue
  private let allowCopy: Bool
  private let wrapText: Bool
  private var font: UIFont
  private var zoom: Double = 1
  var zoomState: NitroRendererZoomState { NitroRendererZoomState(scale: zoom, minimum: 0.5, maximum: 4) }
  private let tableView = UITableView(frame: .zero, style: .plain)
  private let pageCache = NSCache<NSNumber, NSString>()
  private let cacheLock = NSLock()
  private var pendingPages = Set<Int>()
  private var heightCache: [Int: CGFloat] = [:]
  private var searchByPage: [Int: [(index: Int, hit: PagedTextSearchHit)]] = [:]
  private var currentSearchIndex = -1
  private var cacheGeneration = 0
  private var closed = false

  init(
    document: PagedTextDocument,
    maxCacheBytes: Int,
    allowCopy: Bool,
    wrapText: Bool,
    textScale: Double
  ) {
    self.document = document
    self.allowCopy = allowCopy
    self.wrapText = wrapText
    let base = UIFont.preferredFont(forTextStyle: .body)
    font = base.withSize(base.pointSize * textScale)
    loader = DispatchQueue(
      label: "com.margelo.nitro.fileviewer.text-pages.\(UUID().uuidString)",
      qos: .userInitiated
    )
    super.init(frame: .zero)
    pageCache.totalCostLimit = max(maxCacheBytes, 256 * 1024)
    tableView.dataSource = self
    tableView.delegate = self
    tableView.separatorStyle = .none
    tableView.estimatedRowHeight = 320
    tableView.backgroundColor = .systemBackground
    tableView.register(NitroPagedTextCell.self, forCellReuseIdentifier: "page")
    tableView.translatesAutoresizingMaskIntoConstraints = false
    addSubview(tableView)
    NSLayoutConstraint.activate([
      tableView.leadingAnchor.constraint(equalTo: leadingAnchor),
      tableView.trailingAnchor.constraint(equalTo: trailingAnchor),
      tableView.topAnchor.constraint(equalTo: topAnchor),
      tableView.bottomAnchor.constraint(equalTo: bottomAnchor),
    ])
    isAccessibilityElement = false
    accessibilityLabel = "Read-only text document"
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

  func setZoom(_ requested: Double) {
    let next = min(4, max(0.5, requested))
    guard !closed, next != zoom else { return }
    let first = tableView.indexPathsForVisibleRows?.min()
    let oldCell = first.flatMap { tableView.cellForRow(at: $0) as? NitroPagedTextCell }
    let pageOffset = first.map { tableView.contentOffset.y - tableView.rectForRow(at: $0).minY } ?? 0
    let oldText = oldCell?.textView
    let oldHorizontalOffset = oldCell?.horizontalContentOffset ?? 0
    let glyph = oldText.map { $0.layoutManager.glyphIndex(for: CGPoint(
      x: max(0, oldHorizontalOffset - $0.textContainerInset.left), y: max(0, pageOffset - 12)), in: $0.textContainer) }
    let before = oldText.flatMap { view in glyph.map { index in
      view.layoutManager.boundingRect(forGlyphRange: NSRange(location: index,
        length: index < view.layoutManager.numberOfGlyphs ? 1 : 0), in: view.textContainer)
    } } ?? .zero
    let character = oldText.flatMap { view in glyph.map { index in
      index < view.layoutManager.numberOfGlyphs ? view.layoutManager.characterIndexForGlyph(at: index) : 0
    } }
    let selected = Dictionary(uniqueKeysWithValues: tableView.visibleCells.compactMap { cell -> (Int, NSRange)? in
      guard let cell = cell as? NitroPagedTextCell else { return nil }
      return (cell.boundPage, cell.textView.selectedRange)
    })
    font = font.withSize(font.pointSize * CGFloat(next / zoom))
    zoom = next
    heightCache.removeAll(keepingCapacity: true)
    for case let cell as NitroPagedTextCell in tableView.visibleCells {
      guard let content = pageCache.object(forKey: NSNumber(value: cell.boundPage)) as String? else { continue }
      configure(cell, content: content, page: cell.boundPage)
      heightCache[cell.boundPage] = measuredHeight(for: content)
    }
    UIView.performWithoutAnimation {
      tableView.beginUpdates()
      tableView.endUpdates()
      guard let first else { return }
      tableView.scrollToRow(at: first, at: .top, animated: false)
      tableView.layoutIfNeeded()
      if let cell = tableView.cellForRow(at: first) as? NitroPagedTextCell, let character {
        let layout = cell.textView.layoutManager
        layout.ensureLayout(for: cell.textView.textContainer)
        let index = layout.glyphIndexForCharacter(at: min(character, cell.textView.textStorage.length))
        let rect = layout.boundingRect(forGlyphRange: NSRange(location: index,
          length: index < layout.numberOfGlyphs ? 1 : 0), in: cell.textView.textContainer)
        tableView.contentOffset.y = max(0, tableView.rectForRow(at: first).minY + rect.minY + pageOffset - before.minY)
        cell.horizontalContentOffset = rect.minX + oldHorizontalOffset - before.minX
      }
      for case let cell as NitroPagedTextCell in tableView.visibleCells {
        if let range = selected[cell.boundPage] { cell.textView.selectedRange = range }
      }
    }
  }

  func setSearchResults(_ hits: [PagedTextSearchHit], currentIndex: Int) {
    searchByPage = Dictionary(grouping: hits.enumerated().map { (index: $0.offset, hit: $0.element) }) {
      $0.hit.page
    }
    currentSearchIndex = currentIndex
    tableView.reloadData()
    if let hit = hits.indices.contains(currentIndex) ? hits[currentIndex] : nil {
      tableView.scrollToRow(
        at: IndexPath(row: hit.page, section: 0),
        at: .middle,
        animated: shouldAnimateNativeDocumentNavigation(
          reduceMotionEnabled: UIAccessibility.isReduceMotionEnabled
        )
      )
    }
  }

  func close() {
    closed = true
    cacheLock.withLock { cacheGeneration += 1 }
    pendingPages.removeAll()
    heightCache.removeAll()
    searchByPage.removeAll()
    pageCache.removeAllObjects()
    tableView.dataSource = nil
    tableView.delegate = nil
  }

  func purgeCaches() {
    guard !closed else { return }
    cacheLock.withLock { cacheGeneration += 1 }
    pendingPages.removeAll(keepingCapacity: false)
    heightCache.removeAll(keepingCapacity: false)
    pageCache.removeAllObjects()
  }

  func restoreAfterBackground() {
    guard !closed else { return }
    tableView.reloadData()
  }

  func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
    document.pageCount
  }

  func tableView(
    _ tableView: UITableView,
    heightForRowAt indexPath: IndexPath
  ) -> CGFloat {
    if let height = heightCache[indexPath.row] { return height }
    // Only cached bounded pages are measured; zoom never scans/loads the file.
    guard let text = pageCache.object(forKey: NSNumber(value: indexPath.row)) as String? else { return 96 }
    let height = measuredHeight(for: text)
    heightCache[indexPath.row] = height
    return height
  }

  func tableView(
    _ tableView: UITableView,
    cellForRowAt indexPath: IndexPath
  ) -> UITableViewCell {
    let cell = tableView.dequeueReusableCell(withIdentifier: "page", for: indexPath)
      as! NitroPagedTextCell
    cell.boundPage = indexPath.row
    cell.configure(
      text: "Loading text…",
      font: font,
      allowCopy: allowCopy,
      wrapText: wrapText,
      contentWidth: bounds.width
    )
    if let cached = pageCache.object(forKey: NSNumber(value: indexPath.row)) as String? {
      configure(cell, content: cached, page: indexPath.row)
    } else {
      requestPage(indexPath.row)
    }
    return cell
  }

  private func requestPage(_ page: Int) {
    guard !closed, pendingPages.insert(page).inserted else { return }
    let generation = cacheLock.withLock { cacheGeneration }
    loader.async { [weak self] in
      guard let self, !self.closed,
            self.cacheLock.withLock({ self.cacheGeneration == generation }) else { return }
      let content = try? self.document.readPage(page)
      DispatchQueue.main.async { [weak self] in
        guard let self else { return }
        self.pendingPages.remove(page)
        guard !self.closed,
              self.cacheLock.withLock({ self.cacheGeneration == generation }),
              let content else { return }
        self.pageCache.setObject(content as NSString, forKey: NSNumber(value: page), cost: content.utf16.count * 2)
        self.heightCache[page] = self.measuredHeight(for: content)
        let indexPath = IndexPath(row: page, section: 0)
        if self.tableView.indexPathsForVisibleRows?.contains(indexPath) == true {
          self.tableView.reloadRows(at: [indexPath], with: .none)
        }
      }
    }
  }

  private func configure(_ cell: NitroPagedTextCell, content: String, page: Int) {
    let attributed = NSMutableAttributedString(
      string: content,
      attributes: [
        .font: font,
        .foregroundColor: UIColor.label,
      ]
    )
    for indexed in searchByPage[page] ?? []
    where NSMaxRange(indexed.hit.range) <= attributed.length {
      attributed.addAttribute(
        .backgroundColor,
        value: indexed.index == currentSearchIndex
          ? UIColor.systemOrange.withAlphaComponent(0.7)
          : UIColor.systemYellow.withAlphaComponent(0.45),
        range: indexed.hit.range
      )
    }
    cell.configure(
      attributedText: attributed,
      font: font,
      allowCopy: allowCopy,
      wrapText: wrapText,
      contentWidth: measuredContentWidth(for: content)
    )
  }

  private func measuredHeight(for content: String) -> CGFloat {
    if !wrapText {
      let lines = max(1, content.reduce(into: 1) { count, character in
        if character == "\n" { count += 1 }
      })
      return ceil(CGFloat(lines) * font.lineHeight + 24)
    }
    let width = max(1, bounds.width - 48)
    let rect = (content as NSString).boundingRect(
      with: CGSize(width: width, height: .greatestFiniteMagnitude),
      options: [.usesLineFragmentOrigin, .usesFontLeading],
      attributes: [.font: font],
      context: nil
    )
    return max(44, ceil(rect.height + 24))
  }

  private func measuredContentWidth(for content: String) -> CGFloat {
    guard !wrapText else { return bounds.width }
    var widest: CGFloat = 0
    content.enumerateLines { line, _ in
      widest = max(widest, (line as NSString).size(withAttributes: [.font: self.font]).width)
    }
    return max(bounds.width, ceil(widest + 48))
  }
}

private final class NitroPagedTextCell: UITableViewCell {
  let textView = UITextView()
  private let horizontalScroll = UIScrollView()
  var boundPage = -1
  private var contentWidth: CGFloat = 0
  var horizontalContentOffset: CGFloat {
    get { horizontalScroll.contentOffset.x }
    set {
      layoutIfNeeded()
      horizontalScroll.contentOffset.x = min(max(0, newValue),
        max(0, horizontalScroll.contentSize.width - horizontalScroll.bounds.width))
    }
  }

  override init(style: UITableViewCell.CellStyle, reuseIdentifier: String?) {
    super.init(style: style, reuseIdentifier: reuseIdentifier)
    selectionStyle = .none
    backgroundColor = .systemBackground
    horizontalScroll.showsHorizontalScrollIndicator = true
    horizontalScroll.alwaysBounceVertical = false
    contentView.addSubview(horizontalScroll)
    textView.isEditable = false
    textView.isScrollEnabled = false
    textView.backgroundColor = .systemBackground
    textView.textColor = .label
    textView.textContainerInset = UIEdgeInsets(top: 12, left: 20, bottom: 12, right: 20)
    textView.dataDetectorTypes = []
    horizontalScroll.addSubview(textView)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

  override func prepareForReuse() {
    super.prepareForReuse()
    boundPage = -1
    textView.attributedText = nil
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    horizontalScroll.frame = contentView.bounds
    let width = max(contentView.bounds.width, contentWidth)
    textView.frame = CGRect(x: 0, y: 0, width: width, height: contentView.bounds.height)
    horizontalScroll.contentSize = textView.frame.size
  }

  func configure(
    text: String,
    font: UIFont,
    allowCopy: Bool,
    wrapText: Bool,
    contentWidth: CGFloat
  ) {
    textView.text = text
    textView.font = font
    finishConfiguration(allowCopy: allowCopy, wrapText: wrapText, contentWidth: contentWidth)
  }

  func configure(
    attributedText: NSAttributedString,
    font: UIFont,
    allowCopy: Bool,
    wrapText: Bool,
    contentWidth: CGFloat
  ) {
    textView.attributedText = attributedText
    textView.font = font
    finishConfiguration(allowCopy: allowCopy, wrapText: wrapText, contentWidth: contentWidth)
  }

  private func finishConfiguration(allowCopy: Bool, wrapText: Bool, contentWidth: CGFloat) {
    textView.isSelectable = allowCopy
    textView.textContainer.widthTracksTextView = wrapText
    horizontalScroll.isScrollEnabled = !wrapText
    horizontalScroll.showsHorizontalScrollIndicator = !wrapText
    self.contentWidth = contentWidth
    setNeedsLayout()
  }
}
