import PDFKit
import UIKit

/// PDFKit chrome that stays entirely native and binds directly to the active
/// PDFView. PDFThumbnailView requests thumbnails lazily; it does not rasterize
/// the document up front.
final class NitroPDFDocumentView: UIView, UITableViewDataSource, UITableViewDelegate {
  private struct OutlineItem {
    let label: String
    let destination: PDFDestination
    let depth: Int
  }

  let pdfView: PDFView

  private let thumbnailView = PDFThumbnailView()
  private let chrome = UIView()
  private let outlineButton = UIButton(type: .system)
  private let outlineTable = UITableView(frame: .zero, style: .plain)
  private let outlineItems: [OutlineItem]
  private let onPageChange: (Int, Int) -> Void
  private var pageObserver: NSObjectProtocol?
  private var lastReportedPage = -1

  init(
    pdfView: PDFView,
    document: PDFDocument,
    maximumOutlineItems: Int,
    onPageChange: @escaping (Int, Int) -> Void
  ) {
    self.pdfView = pdfView
    self.onPageChange = onPageChange
    outlineItems = Self.collectOutlineItems(
      document.outlineRoot,
      maximumCount: max(0, maximumOutlineItems)
    )
    super.init(frame: .zero)

    backgroundColor = .systemBackground
    clipsToBounds = true
    configureLayout(pageCount: document.pageCount)

    pageObserver = NotificationCenter.default.addObserver(
      forName: .PDFViewPageChanged,
      object: pdfView,
      queue: .main
    ) { [weak self] _ in
      self?.reportCurrentPage()
    }
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  deinit {
    if let pageObserver {
      NotificationCenter.default.removeObserver(pageObserver)
    }
  }

  func reportCurrentPage() {
    guard
      let document = pdfView.document,
      let page = pdfView.currentPage
    else { return }
    let pageIndex = document.index(for: page)
    guard pageIndex != NSNotFound, pageIndex != lastReportedPage else { return }
    lastReportedPage = pageIndex
    onPageChange(pageIndex + 1, document.pageCount)
  }

  func applicationDidEnterBackground() {
    outlineTable.isHidden = true
    outlineButton.accessibilityValue = "Collapsed"
    thumbnailView.pdfView = nil
  }

  func applicationWillEnterForeground() {
    thumbnailView.pdfView = pdfView
    reportCurrentPage()
  }

  private func configureLayout(pageCount: Int) {
    pdfView.translatesAutoresizingMaskIntoConstraints = false
    addSubview(pdfView)

    let showsThumbnails = pageCount > 1
    let showsChrome = showsThumbnails || !outlineItems.isEmpty

    chrome.translatesAutoresizingMaskIntoConstraints = false
    chrome.backgroundColor = .secondarySystemBackground
    chrome.isHidden = !showsChrome
    addSubview(chrome)

    thumbnailView.translatesAutoresizingMaskIntoConstraints = false
    thumbnailView.pdfView = pdfView
    thumbnailView.layoutMode = .horizontal
    thumbnailView.thumbnailSize = CGSize(width: 48, height: 64)
    thumbnailView.contentInset = UIEdgeInsets(top: 4, left: 6, bottom: 4, right: 6)
    thumbnailView.backgroundColor = .clear
    thumbnailView.isHidden = !showsThumbnails
    thumbnailView.accessibilityLabel = "Page thumbnails"
    chrome.addSubview(thumbnailView)

    outlineButton.translatesAutoresizingMaskIntoConstraints = false
    outlineButton.setImage(UIImage(systemName: "list.bullet.indent"), for: .normal)
    outlineButton.accessibilityLabel = "Document outline"
    outlineButton.accessibilityHint = "Shows document headings and bookmarks"
    outlineButton.isHidden = outlineItems.isEmpty
    outlineButton.addTarget(self, action: #selector(toggleOutline), for: .touchUpInside)
    chrome.addSubview(outlineButton)

    outlineTable.translatesAutoresizingMaskIntoConstraints = false
    outlineTable.dataSource = self
    outlineTable.delegate = self
    outlineTable.backgroundColor = .secondarySystemBackground
    outlineTable.layer.borderColor = UIColor.separator.cgColor
    outlineTable.layer.borderWidth = 1 / UIScreen.main.scale
    outlineTable.isHidden = true
    outlineTable.accessibilityLabel = "Document outline"
    addSubview(outlineTable)

    let chromeHeight: CGFloat = showsChrome ? 76 : 0
    NSLayoutConstraint.activate([
      pdfView.leadingAnchor.constraint(equalTo: leadingAnchor),
      pdfView.trailingAnchor.constraint(equalTo: trailingAnchor),
      pdfView.topAnchor.constraint(equalTo: topAnchor),
      pdfView.bottomAnchor.constraint(equalTo: chrome.topAnchor),

      chrome.leadingAnchor.constraint(equalTo: leadingAnchor),
      chrome.trailingAnchor.constraint(equalTo: trailingAnchor),
      chrome.bottomAnchor.constraint(equalTo: safeAreaLayoutGuide.bottomAnchor),
      chrome.heightAnchor.constraint(equalToConstant: chromeHeight),

      outlineButton.leadingAnchor.constraint(equalTo: chrome.leadingAnchor, constant: 4),
      outlineButton.topAnchor.constraint(equalTo: chrome.topAnchor),
      outlineButton.bottomAnchor.constraint(equalTo: chrome.bottomAnchor),
      outlineButton.widthAnchor.constraint(equalToConstant: outlineItems.isEmpty ? 0 : 52),

      thumbnailView.leadingAnchor.constraint(equalTo: outlineButton.trailingAnchor),
      thumbnailView.trailingAnchor.constraint(equalTo: chrome.trailingAnchor),
      thumbnailView.topAnchor.constraint(equalTo: chrome.topAnchor),
      thumbnailView.bottomAnchor.constraint(equalTo: chrome.bottomAnchor),

      outlineTable.leadingAnchor.constraint(equalTo: leadingAnchor),
      outlineTable.trailingAnchor.constraint(equalTo: trailingAnchor),
      outlineTable.topAnchor.constraint(equalTo: safeAreaLayoutGuide.topAnchor),
      outlineTable.bottomAnchor.constraint(equalTo: chrome.topAnchor),
    ])
  }

  @objc private func toggleOutline() {
    outlineTable.isHidden.toggle()
    outlineButton.accessibilityValue = outlineTable.isHidden ? "Collapsed" : "Expanded"
    if !outlineTable.isHidden {
      outlineTable.reloadData()
      UIAccessibility.post(notification: .layoutChanged, argument: outlineTable)
    }
  }

  func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
    outlineItems.count
  }

  func tableView(
    _ tableView: UITableView,
    cellForRowAt indexPath: IndexPath
  ) -> UITableViewCell {
    let reuseIdentifier = "NitroPDFOutlineCell"
    let cell = tableView.dequeueReusableCell(withIdentifier: reuseIdentifier)
      ?? UITableViewCell(style: .default, reuseIdentifier: reuseIdentifier)
    let item = outlineItems[indexPath.row]
    var configuration = cell.defaultContentConfiguration()
    configuration.text = item.label
    configuration.directionalLayoutMargins.leading = CGFloat(min(item.depth, 8)) * 16
    cell.contentConfiguration = configuration
    cell.accessibilityLabel = item.label
    cell.accessibilityHint = "Navigates within the document"
    return cell
  }

  func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
    let item = outlineItems[indexPath.row]
    pdfView.go(to: item.destination)
    tableView.deselectRow(at: indexPath, animated: false)
    outlineTable.isHidden = true
    outlineButton.accessibilityValue = "Collapsed"
    UIAccessibility.post(notification: .screenChanged, argument: pdfView)
  }

  private static func collectOutlineItems(
    _ root: PDFOutline?,
    maximumCount: Int
  ) -> [OutlineItem] {
    guard let root, maximumCount > 0 else { return [] }
    var result: [OutlineItem] = []
    var visited = 0

    func appendChildren(of parent: PDFOutline, depth: Int) {
      guard depth < 64, visited < maximumCount else { return }
      let count = min(parent.numberOfChildren, maximumCount - visited)
      for index in 0..<count {
        guard visited < maximumCount, let child = parent.child(at: index) else { break }
        visited += 1
        if
          let destination = child.destination,
          let label = child.label?.trimmingCharacters(in: .whitespacesAndNewlines),
          !label.isEmpty
        {
          result.append(OutlineItem(
            label: String(label.prefix(512)),
            destination: destination,
            depth: depth
          ))
        }
        if child.numberOfChildren > 0 {
          appendChildren(of: child, depth: depth + 1)
          if visited >= maximumCount {
            break
          }
        }
      }
    }

    appendChildren(of: root, depth: 0)
    return result
  }
}
