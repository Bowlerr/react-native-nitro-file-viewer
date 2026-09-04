import QuartzCore
import UIKit

private extension NSLock {
  func withLock<T>(_ body: () -> T) -> T {
    lock()
    defer { unlock() }
    return body()
  }
}

private final class NitroLibreOfficeTileCanvas: UIView {
  override class var layerClass: AnyClass { CATiledLayer.self }

  var onFirstTileRendered: (() -> Void)?
  private let document: NFVLibreOfficeDocument
  private let stateLock = NSLock()
  private var documentInfo: NFVLibreOfficeDocumentInfo
  private var part = 0
  private var searchHighlights: [Int: [CGRect]] = [:]
  private var cellSelection: CGRect?
  private var textSelection: [CGRect] = []
  private var closed = false
  private var hasRenderedTile = false
  private let maximumTilePixels: Int

  init(
    document: NFVLibreOfficeDocument,
    info: NFVLibreOfficeDocumentInfo,
    maxCacheBytes: Int64
  ) {
    self.document = document
    documentInfo = info
    maximumTilePixels = max(1, Int(min(maxCacheBytes / 4, 1024 * 1024)))
    super.init(frame: .zero)
    isOpaque = true
    backgroundColor = .white
    contentMode = .redraw

    if let tiledLayer = layer as? CATiledLayer {
      let edge = max(64, min(1024, Int(Double(maximumTilePixels).squareRoot())))
      tiledLayer.tileSize = CGSize(width: edge, height: edge)
      tiledLayer.levelsOfDetail = 1
      tiledLayer.levelsOfDetailBias = 4
    }
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func draw(_ rect: CGRect) {
    guard let context = UIGraphicsGetCurrentContext() else { return }
    let snapshot: (NFVLibreOfficeDocumentInfo, Int, [CGRect], CGRect?, [CGRect])? = stateLock.withLock {
      closed ? nil : (
        documentInfo,
        part,
        searchHighlights[part] ?? [],
        cellSelection,
        textSelection
      )
    }
    guard let (info, currentPart, highlights, selection, selectedTextRectangles) = snapshot,
          bounds.width > 0,
          bounds.height > 0,
          rect.width > 0,
          rect.height > 0 else { return }

    let deviceScale = max(1, abs(context.ctm.a))
    var pixelWidth = max(1, Int((rect.width * deviceScale).rounded(.up)))
    var pixelHeight = max(1, Int((rect.height * deviceScale).rounded(.up)))
    let requestedPixels = pixelWidth.multipliedReportingOverflow(by: pixelHeight)
    if requestedPixels.overflow || requestedPixels.partialValue > maximumTilePixels {
      let ratio = sqrt(Double(maximumTilePixels) / Double(max(1, requestedPixels.partialValue)))
      pixelWidth = max(1, Int(Double(pixelWidth) * ratio))
      pixelHeight = max(1, Int(Double(pixelHeight) * ratio))
    }

    let xTwips = Int64((rect.minX / bounds.width) * CGFloat(info.widthTwips))
    let yTwips = Int64((rect.minY / bounds.height) * CGFloat(info.heightTwips))
    let widthTwips = Int64((rect.width / bounds.width) * CGFloat(info.widthTwips))
    let heightTwips = Int64((rect.height / bounds.height) * CGFloat(info.heightTwips))
    guard xTwips >= 0, yTwips >= 0,
          widthTwips > 0, heightTwips > 0,
          xTwips <= Int32.max, yTwips <= Int32.max,
          widthTwips <= Int32.max, heightTwips <= Int32.max else { return }

    guard let image = try? document.renderPart(
      currentPart,
      pixelWidth: pixelWidth,
      pixelHeight: pixelHeight,
      xTwips: Int(xTwips),
      yTwips: Int(yTwips),
      widthTwips: Int(widthTwips),
      heightTwips: Int(heightTwips)
    ) else { return }
    image.draw(in: rect)
    // Expose completion only after a real engine tile has reached Core
    // Graphics; E2E tests must not treat metadata readiness as rendering.
    let shouldNotifyFirstTile = stateLock.withLock { () -> Bool in
      guard !closed, !hasRenderedTile else { return false }
      hasRenderedTile = true
      return true
    }
    if shouldNotifyFirstTile {
      DispatchQueue.main.async { [weak self] in
        self?.onFirstTileRendered?()
      }
    }

    UIColor.systemYellow.withAlphaComponent(0.35).setFill()
    for highlight in highlights {
      let mapped = CGRect(
        x: (highlight.minX / CGFloat(info.widthTwips)) * bounds.width,
        y: (highlight.minY / CGFloat(info.heightTwips)) * bounds.height,
        width: (highlight.width / CGFloat(info.widthTwips)) * bounds.width,
        height: (highlight.height / CGFloat(info.heightTwips)) * bounds.height
      )
      if mapped.intersects(rect) {
        context.fill(mapped)
      }
    }
    if let selection {
      let mapped = CGRect(
        x: (selection.minX / CGFloat(info.widthTwips)) * bounds.width,
        y: (selection.minY / CGFloat(info.heightTwips)) * bounds.height,
        width: (selection.width / CGFloat(info.widthTwips)) * bounds.width,
        height: (selection.height / CGFloat(info.heightTwips)) * bounds.height
      )
      if mapped.intersects(rect) {
        context.setStrokeColor(UIColor.systemBlue.cgColor)
        context.setLineWidth(2)
        context.stroke(mapped.insetBy(dx: 1, dy: 1))
      }
    }
    UIColor.systemBlue.withAlphaComponent(0.33).setFill()
    for selection in selectedTextRectangles {
      let mapped = CGRect(
        x: (selection.minX / CGFloat(info.widthTwips)) * bounds.width,
        y: (selection.minY / CGFloat(info.heightTwips)) * bounds.height,
        width: (selection.width / CGFloat(info.widthTwips)) * bounds.width,
        height: (selection.height / CGFloat(info.heightTwips)) * bounds.height
      )
      if mapped.intersects(rect) {
        context.fill(mapped)
      }
    }
  }

  func update(part: Int, info: NFVLibreOfficeDocumentInfo) {
    stateLock.withLock {
      self.part = part
      documentInfo = info
    }
    layer.setNeedsDisplay()
  }

  func updateSearchHighlights(_ highlights: [Int: [CGRect]]) {
    stateLock.withLock { searchHighlights = highlights }
    layer.setNeedsDisplay()
  }

  func updateCellSelection(_ selection: CGRect?) {
    stateLock.withLock { cellSelection = selection }
    layer.setNeedsDisplay()
  }

  func updateTextSelection(_ selection: [CGRect]) {
    stateLock.withLock { textSelection = selection }
    layer.setNeedsDisplay()
  }

  func close() {
    stateLock.withLock { closed = true }
    layer.contents = nil
  }
}

final class NitroLibreOfficeTiledDocumentView: UIScrollView, UIScrollViewDelegate {
  var onPresentationSwipe: ((Int) -> Void)?
  var onCellTap: ((Int, Int) -> Void)?
  var onLinkTap: ((Int, Int) -> Void)?
  var onTextLongPress: ((Int, Int) -> Void)?
  var onTextSelectionDismiss: (() -> Void)?
  private let canvas: NitroLibreOfficeTileCanvas
  private var info: NFVLibreOfficeDocumentInfo
  private(set) var currentPart: Int
  private var presentationMode = false
  private let supportsPartSwipes: Bool
  private let supportsCellTaps: Bool
  private let supportsTextSelection: Bool
  private var searchHighlights: [Int: [CGRect]] = [:]
  private var textSelection: [CGRect] = []
  private var selectedText = ""
  private var copyingEnabled = false

  init(
    document: NFVLibreOfficeDocument,
    info: NFVLibreOfficeDocumentInfo,
    maxCacheBytes: Int64
  ) {
    self.info = info
    supportsPartSwipes = info.kind == .presentation
    supportsCellTaps = info.kind == .spreadsheet
    supportsTextSelection = info.kind == .text
    currentPart = info.currentPart
    canvas = NitroLibreOfficeTileCanvas(
      document: document,
      info: info,
      maxCacheBytes: maxCacheBytes
    )
    super.init(frame: .zero)
    delegate = self
    minimumZoomScale = 0.5
    maximumZoomScale = 8
    zoomScale = 1
    bouncesZoom = true
    alwaysBounceVertical = true
    delaysContentTouches = false
    isAccessibilityElement = true
    accessibilityLabel = "Document viewport"
    addSubview(canvas)
    canvas.onFirstTileRendered = { [weak self] in
      self?.accessibilityLabel = "Rendered document viewport"
    }

    for direction in [
      UISwipeGestureRecognizer.Direction.left,
      .right,
    ] {
      let recognizer = UISwipeGestureRecognizer(target: self, action: #selector(handleSwipe(_:)))
      recognizer.direction = direction
      addGestureRecognizer(recognizer)
    }
    let tapRecognizer = UITapGestureRecognizer(target: self, action: #selector(handleTap(_:)))
    tapRecognizer.cancelsTouchesInView = false
    addGestureRecognizer(tapRecognizer)
    let longPressRecognizer = UILongPressGestureRecognizer(
      target: self,
      action: #selector(handleLongPress(_:))
    )
    addGestureRecognizer(longPressRecognizer)

    NotificationCenter.default.addObserver(
      self,
      selector: #selector(memoryWarning),
      name: UIApplication.didReceiveMemoryWarningNotification,
      object: nil
    )
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  deinit {
    NotificationCenter.default.removeObserver(self)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    let width = max(1, bounds.width)
    let aspect = CGFloat(info.heightTwips) / CGFloat(max(1, info.widthTwips))
    let height = max(bounds.height, width * aspect)
    if canvas.bounds.size != CGSize(width: width, height: height) {
      canvas.frame = CGRect(x: 0, y: 0, width: width, height: height)
      contentSize = canvas.bounds.size
      canvas.layer.setNeedsDisplay()
    }
    centerCanvasIfNeeded()
  }

  func viewForZooming(in _: UIScrollView) -> UIView? { canvas }

  override var canBecomeFirstResponder: Bool { true }

  override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
    action == #selector(copy(_:)) && copyingEnabled && !selectedText.isEmpty
  }

  override func copy(_ sender: Any?) {
    guard copyingEnabled, !selectedText.isEmpty else { return }
    UIPasteboard.general.string = selectedText
    onTextSelectionDismiss?()
  }

  func scrollViewDidZoom(_: UIScrollView) {
    centerCanvasIfNeeded()
  }

  func setPart(_ part: Int, info: NFVLibreOfficeDocumentInfo) {
    currentPart = part
    self.info = info
    zoomScale = 1
    contentOffset = .zero
    setNeedsLayout()
    canvas.update(part: part, info: info)
  }

  func setZoom(_ scale: CGFloat) {
    setZoomScale(
      min(maximumZoomScale, max(minimumZoomScale, scale)),
      animated: shouldAnimateNativeDocumentNavigation(
        reduceMotionEnabled: UIAccessibility.isReduceMotionEnabled
      )
    )
  }

  func scrollToTwips(x: CGFloat, y: CGFloat, animated: Bool) {
    layoutIfNeeded()
    let documentWidth = max(1, CGFloat(info.widthTwips))
    let documentHeight = max(1, CGFloat(info.heightTwips))
    let target = CGPoint(
      x: (max(0, x) / documentWidth) * canvas.bounds.width * zoomScale,
      y: (max(0, y) / documentHeight) * canvas.bounds.height * zoomScale
    )
    let maximum = CGPoint(
      x: max(0, contentSize.width - bounds.width),
      y: max(0, contentSize.height - bounds.height)
    )
    setContentOffset(
      CGPoint(x: min(maximum.x, target.x), y: min(maximum.y, target.y)),
      animated: animated
    )
  }

  func setPresentationMode(_ enabled: Bool) {
    presentationMode = enabled
    backgroundColor = enabled ? .black : .systemBackground
    alwaysBounceVertical = !enabled
    setNeedsLayout()
  }

  func setSearchHighlights(_ highlights: [Int: [CGRect]]) {
    searchHighlights = highlights
    canvas.updateSearchHighlights(highlights)
  }

  func setCellSelection(_ selection: CGRect?) {
    canvas.updateCellSelection(selection)
  }

  func setTextSelection(_ selection: [CGRect], text: String, allowCopy: Bool) {
    textSelection = selection
    selectedText = text
    copyingEnabled = allowCopy
    canvas.updateTextSelection(selection)
    accessibilityLabel = selection.isEmpty
      ? "Document viewport"
      : "Document viewport, text selected"
    if selection.isEmpty {
      UIMenuController.shared.hideMenu()
      return
    }
    guard allowCopy, !text.isEmpty, let sourceRect = textSelectionSourceRect() else { return }
    becomeFirstResponder()
    UIMenuController.shared.showMenu(from: self, rect: sourceRect)
  }

  func clearSearchHighlights() {
    setSearchHighlights([:])
  }

  func purgeTiles() {
    canvas.layer.contents = nil
    canvas.layer.setNeedsDisplay()
  }

  func close() {
    delegate = nil
    canvas.onFirstTileRendered = nil
    canvas.close()
    UIMenuController.shared.hideMenu()
    removeFromSuperview()
  }

  @objc private func memoryWarning() {
    purgeTiles()
  }

  @objc private func handleSwipe(_ recognizer: UISwipeGestureRecognizer) {
    guard supportsPartSwipes else { return }
    onPresentationSwipe?(recognizer.direction == .left ? 1 : -1)
  }

  @objc private func handleTap(_ recognizer: UITapGestureRecognizer) {
    guard recognizer.state == .ended else { return }
    if supportsTextSelection, !textSelection.isEmpty {
      onTextSelectionDismiss?()
      return
    }
    guard canvas.bounds.width > 0, canvas.bounds.height > 0 else { return }
    let location = recognizer.location(in: canvas)
    guard canvas.bounds.contains(location) else { return }
    let xTwips = Int((location.x / canvas.bounds.width) * CGFloat(info.widthTwips))
    let yTwips = Int((location.y / canvas.bounds.height) * CGFloat(info.heightTwips))
    guard xTwips >= 0, yTwips >= 0,
          xTwips <= Int32.max, yTwips <= Int32.max else { return }
    if supportsCellTaps {
      onCellTap?(xTwips, yTwips)
    } else {
      onLinkTap?(xTwips, yTwips)
    }
  }

  @objc private func handleLongPress(_ recognizer: UILongPressGestureRecognizer) {
    guard supportsTextSelection, recognizer.state == .began,
          canvas.bounds.width > 0, canvas.bounds.height > 0 else { return }
    let location = recognizer.location(in: canvas)
    guard canvas.bounds.contains(location) else { return }
    let xTwips = Int((location.x / canvas.bounds.width) * CGFloat(info.widthTwips))
    let yTwips = Int((location.y / canvas.bounds.height) * CGFloat(info.heightTwips))
    guard xTwips >= 0, yTwips >= 0,
          xTwips <= Int32.max, yTwips <= Int32.max else { return }
    onTextLongPress?(xTwips, yTwips)
  }

  private func textSelectionSourceRect() -> CGRect? {
    guard !textSelection.isEmpty else { return nil }
    let documentWidth = max(1, CGFloat(info.widthTwips))
    let documentHeight = max(1, CGFloat(info.heightTwips))
    let mapped = textSelection.map { rectangle in
      CGRect(
        x: (rectangle.minX / documentWidth) * canvas.bounds.width,
        y: (rectangle.minY / documentHeight) * canvas.bounds.height,
        width: (rectangle.width / documentWidth) * canvas.bounds.width,
        height: (rectangle.height / documentHeight) * canvas.bounds.height
      )
    }.reduce(CGRect.null) { $0.union($1) }
    return canvas.convert(mapped, to: self).intersection(bounds)
  }

  private func centerCanvasIfNeeded() {
    let horizontal = max(0, (bounds.width - contentSize.width) / 2)
    let vertical = presentationMode ? max(0, (bounds.height - contentSize.height) / 2) : 0
    canvas.center = CGPoint(
      x: contentSize.width / 2 + horizontal,
      y: contentSize.height / 2 + vertical
    )
  }
}
