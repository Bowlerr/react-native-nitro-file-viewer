import QuartzCore
import UIKit

private extension NSLock {
  func withLock<T>(_ body: () -> T) -> T {
    lock()
    defer { unlock() }
    return body()
  }
}

/// Keeps background tile work from racing search, navigation, or document close.
/// Interactive operations take priority over tiles that have not started.
final class NitroLibreOfficeDocumentOperationCoordinator {
  private let isLoadCurrent: () -> Bool
  private let condition = NSCondition()
  private var active = false
  private var interactiveWaiters = 0
  private var tilesCancelled = false
  private var partTransition = 0
  private var linkGeneration = 0

  init(isCurrent: @escaping () -> Bool = { true }) {
    isLoadCurrent = isCurrent
  }

  func isCurrent() -> Bool {
    guard isLoadCurrent() else { return false }
    condition.lock()
    defer { condition.unlock() }
    return !tilesCancelled
  }

  func advanceLinkGeneration() -> Int {
    condition.lock()
    defer { condition.unlock() }
    linkGeneration += 1
    return linkGeneration
  }

  func isCurrentLinkGeneration(_ generation: Int) -> Bool {
    guard isLoadCurrent() else { return false }
    condition.lock()
    defer { condition.unlock() }
    return !tilesCancelled && linkGeneration == generation
  }

  func beginPartTransition() -> Int {
    condition.lock()
    defer { condition.unlock() }
    partTransition += 1
    return partTransition
  }

  func isCurrentPartTransition(_ generation: Int) -> Bool {
    guard isLoadCurrent() else { return false }
    condition.lock()
    defer { condition.unlock() }
    return !tilesCancelled && partTransition == generation
  }

  func performTile<T>(_ body: () throws -> T) rethrows -> T? {
    guard isCurrent() else { return nil }
    condition.lock()
    while !tilesCancelled && (active || interactiveWaiters > 0) {
      condition.wait()
    }
    guard !tilesCancelled else {
      condition.unlock()
      return nil
    }
    active = true
    condition.unlock()
    defer { finishOperation() }
    guard isCurrent() else { return nil }
    return try body()
  }

  func performCurrentInteractive<T>(_ body: () throws -> T) rethrows -> T? {
    guard isCurrent() else { return nil }
    return try performInteractive {
      guard isCurrent() else { return nil }
      return try body()
    }
  }

  // Close must acquire the same slot even after the producing load is stale.
  func performInteractive<T>(_ body: () throws -> T) rethrows -> T {
    condition.lock()
    interactiveWaiters += 1
    while active {
      condition.wait()
    }
    interactiveWaiters -= 1
    active = true
    condition.unlock()
    defer { finishOperation() }
    return try body()
  }

  func cancelTiles() {
    condition.lock()
    tilesCancelled = true
    partTransition += 1
    condition.broadcast()
    condition.unlock()
  }

  private func finishOperation() {
    condition.lock()
    active = false
    condition.broadcast()
    condition.unlock()
  }
}

private final class NitroLibreOfficeTileLayer: CATiledLayer {
  override class func fadeDuration() -> CFTimeInterval { 0 }
}

/// A destructive content change replaces this surface. CATiledLayer.contents
/// must not be assigned directly: that disables its tiled-layer behavior.
private final class NitroLibreOfficeTileSurface: UIView {
  override class var layerClass: AnyClass { NitroLibreOfficeTileLayer.self }
  private let paint: (CGRect) -> Void

  init(maximumTilePixels: Int, paint: @escaping (CGRect) -> Void) {
    self.paint = paint
    super.init(frame: .zero)
    // A region with no tile is transparent, so the zoom placeholder beneath it
    // (or the white canvas) shows through. Painted tiles fill white first.
    isOpaque = false
    backgroundColor = .clear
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

  // Kept so UIKit treats this as a drawing view; tiles arrive through
  // draw(_:in:) below and never through this method.
  override func draw(_ rect: CGRect) { paint(rect) }

  // CATiledLayer asks for tiles on background threads. UIKit's draw(_:) path
  // wraps the call in per-view trait tracking, which is main-thread state:
  // built against the iOS 27 SDK that race corrupted the view and crashed on
  // first paint or on dealloc. Drawing from the layer callback keeps the same
  // context and clip without touching that state.
  override func draw(_ layer: CALayer, in context: CGContext) {
    UIGraphicsPushContext(context)
    defer { UIGraphicsPopContext() }
    paint(context.boundingBoxOfClipPath)
  }
}

private final class NitroLibreOfficeTileCanvas: UIView {

  var onFirstTileRendered: (() -> Void)?
  /// Main thread, after every tile the live surface accepted.
  var onTilePainted: (() -> Void)?
  /// Main thread, whenever the displayed surface is dropped. `true` when a new
  /// live surface replaced it; `false` when nothing can paint (suspended,
  /// failed or closed).
  var onSurfaceReplaced: ((Bool) -> Void)?
  var onRenderingFailure: ((NitroLibreOfficePaintFailureEvent) -> Void)?
  private let document: NFVLibreOfficeDocument
  private let operationCoordinator: NitroLibreOfficeDocumentOperationCoordinator
  private let stateLock = NSLock()
  private var documentInfo: NFVLibreOfficeDocumentInfo
  private var part: Int
  private var generation = 0
  private var renderingSuspended = false
  private var retainedDisplay = false
  private var deferredDisplayRect = CGRect.null
  private var surfaceRevision = 0
  private var tileSurface: NitroLibreOfficeTileSurface?
  private var searchHighlights: [Int: [CGRect]] = [:]
  private var cellSelection: CGRect?
  private var textSelection: [CGRect] = []
  private var closed = false
  private var hasRenderedTile = false
  private var documentFailed = false
  private var viewportRevision = 0
  private var failedViewportRevision: Int?
  private let maximumTilePixels: Int
  /// Canvas-space tiles the live surface has painted. Written on main under
  /// stateLock and cleared whenever the surface is replaced.
  private var paintedRects: [CGRect] = []
  private static let maximumPaintedRects = 1024
  /// The coarsest tile pixel density (pixels per canvas point) among those
  /// tiles; 0 until one is painted. Same lock and lifetime as paintedRects.
  private var paintedPixelScale: CGFloat = 0
  /// Screen-scale copies of the live surface's accepted tiles exactly as drawn
  /// (white, the part image, the overlays), for the part-change cover. The
  /// render server can drop an idle tile's backing while the screen still shows
  /// its last composite, so a capture of the tiled layer itself can come back
  /// with holes. Same lock and lifetime as paintedRects. `sequence` orders the
  /// draws, so an older copy accepted late never replaces a newer one.
  private var keptTiles: [(rect: CGRect, image: UIImage, bytes: Int, sequence: Int)] = []
  private var keptTileBytes = 0
  private var keptTileSequence = 0
  /// The visible canvas rect, set on main by the tiled view: copies outside it
  /// are dropped first when the byte budget is exceeded.
  private var keptTileViewport = CGRect.null
  private let keptTileByteBudget: Int
  /// Pixels per canvas point for those copies (the screen's, times the zoom);
  /// 0 keeps none. Set on main by the tiled view.
  private var keptTileScale: CGFloat = 0

  init(
    document: NFVLibreOfficeDocument,
    info: NFVLibreOfficeDocumentInfo,
    maxCacheBytes: Int64,
    operationCoordinator: NitroLibreOfficeDocumentOperationCoordinator
  ) {
    self.document = document
    self.operationCoordinator = operationCoordinator
    documentInfo = info
    part = info.currentPart
    maximumTilePixels = max(1, Int(min(maxCacheBytes / 4, 1024 * 1024)))
    let keptBudget: Int64 = min(max(maxCacheBytes / 4, 8 << 20), 32 << 20)
    keptTileByteBudget = Int(keptBudget)
    super.init(frame: .zero)
    isOpaque = true
    backgroundColor = .white
    replaceTileSurface()
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  private func drawTile(_ rect: CGRect, surfaceRevision expectedSurfaceRevision: Int) {
    guard operationCoordinator.isCurrent(), let context = UIGraphicsGetCurrentContext() else { return }
    var rendered = false
    var drawingGeneration: Int?
    defer {
      let retry = operationCoordinator.isCurrent() && stateLock.withLock { () -> Bool in
        guard !rendered, !closed, !documentFailed, surfaceRevision == expectedSurfaceRevision,
              failedViewportRevision != viewportRevision else { return false }
        if renderingSuspended, retainedDisplay {
          // CATiledLayer can request a new tile while paused, or finish a tile
          // queued before the pause. Request that region again after resume.
          deferredDisplayRect = deferredDisplayRect.union(rect)
          return false
        }
        return !renderingSuspended && drawingGeneration != nil && drawingGeneration != generation
      }
      if retry {
        DispatchQueue.main.async { [weak self] in
          guard let self, self.operationCoordinator.isCurrent() else { return }
          let invalidate = self.stateLock.withLock { () -> Bool in
            guard !self.closed, !self.documentFailed, self.surfaceRevision == expectedSurfaceRevision,
                  self.failedViewportRevision != self.viewportRevision else { return false }
            if self.renderingSuspended {
              self.deferredDisplayRect = self.deferredDisplayRect.union(rect)
              return false
            }
            return true
          }
          if invalidate, self.operationCoordinator.isCurrent() { self.tileSurface?.setNeedsDisplay(rect) }
        }
      }
    }
    let snapshot: (NFVLibreOfficeDocumentInfo, Int, [CGRect], CGRect?, [CGRect], Int, Int, CGFloat)? = stateLock.withLock {
      guard !closed, !documentFailed, surfaceRevision == expectedSurfaceRevision,
            failedViewportRevision != viewportRevision else { return nil }
      if renderingSuspended {
        if retainedDisplay { deferredDisplayRect = deferredDisplayRect.union(rect) }
        return nil
      }
      return (
        documentInfo,
        part,
        searchHighlights[part] ?? [],
        cellSelection,
        textSelection,
        generation,
        viewportRevision,
        keptTileScale
      )
    }
    guard let (info, currentPart, highlights, selection, selectedTextRectangles, expectedGeneration,
               expectedViewportRevision, keepScale) = snapshot,
          bounds.width > 0,
          bounds.height > 0,
          rect.width > 0,
          rect.height > 0 else { return }
    drawingGeneration = expectedGeneration

    let deviceScale = max(1, abs(context.ctm.a))
    let tilePixelScale = abs(context.ctm.a)
    var pixelWidth = max(1, Int((rect.width * deviceScale).rounded(.up)))
    var pixelHeight = max(1, Int((rect.height * deviceScale).rounded(.up)))
    let requestedPixels = pixelWidth.multipliedReportingOverflow(by: pixelHeight)
    if requestedPixels.overflow || requestedPixels.partialValue > maximumTilePixels {
      let ratio = sqrt(Double(maximumTilePixels) / Double(max(1, requestedPixels.partialValue)))
      pixelWidth = max(1, Int(Double(pixelWidth) * ratio))
      pixelHeight = max(1, Int(Double(pixelHeight) * ratio))
    }

    let geometry = NitroLibreOfficeCanvasGeometry(
      documentSize: CGSize(width: CGFloat(info.widthTwips), height: CGFloat(info.heightTwips)),
      canvasWidth: bounds.width
    )
    let tile = geometry.twipsRect(fromCanvas: rect)
    let xTwips = Int64(tile.minX)
    let yTwips = Int64(tile.minY)
    let widthTwips = Int64(tile.width)
    let heightTwips = Int64(tile.height)
    guard xTwips >= 0, yTwips >= 0,
          widthTwips > 0, heightTwips > 0,
          xTwips <= Int32.max, yTwips <= Int32.max,
          widthTwips <= Int32.max, heightTwips <= Int32.max else { return }

    let image: UIImage?
    do {
      image = try operationCoordinator.performTile { () -> UIImage? in
        // Recheck after waiting for an interactive operation, without holding
        // the UI state lock over the engine call.
        guard stateLock.withLock({
          !closed && !renderingSuspended && !documentFailed &&
            failedViewportRevision != viewportRevision && generation == expectedGeneration &&
            surfaceRevision == expectedSurfaceRevision
        }), operationCoordinator.isCurrent() else { return nil }
        return try document.renderPart(
          currentPart,
          pixelWidth: pixelWidth,
          pixelHeight: pixelHeight,
          xTwips: Int(xTwips),
          yTwips: Int(yTwips),
          widthTwips: Int(widthTwips),
          heightTwips: Int(heightTwips)
        )
      } ?? nil
    } catch {
      guard operationCoordinator.isCurrent() else { return }
      let failure = NitroLibreOfficePaintFailure(
        error: error as NSError, rendererDomain: NFVLibreOfficeErrorDomain
      )
      stateLock.withLock {
        if failure.isDocumentTerminal {
          documentFailed = true
        } else if generation == expectedGeneration && viewportRevision == expectedViewportRevision {
          failedViewportRevision = expectedViewportRevision
        }
        hasRenderedTile = false
      }
      // The owning session rechecks request/session identity when this is applied.
      // Document-wide failures survive pan/zoom/purge of this individual request.
      let event = NitroLibreOfficePaintFailureEvent(
        failure: failure, required: true, isCurrentRequest: { [weak self] in
          guard let self, self.operationCoordinator.isCurrent() else { return false }
          return self.stateLock.withLock {
            !self.closed && !self.renderingSuspended && self.generation == expectedGeneration &&
              self.viewportRevision == expectedViewportRevision
          }
        }
      )
      // Callback ownership is main-confined, including close() clearing it.
      DispatchQueue.main.async { [weak self] in
        guard let self, self.operationCoordinator.isCurrent() else { return }
        self.onRenderingFailure?(event)
      }
      return
    }
    guard let image, operationCoordinator.isCurrent() else { return }
    // The tile into UIKit's current context: the tile's own below, then an
    // offscreen copy for the part-change cover, so both hold the same pixels.
    func paintTile() {
      guard let context = UIGraphicsGetCurrentContext() else { return }
      // The surface is not opaque; keep every painted tile fully opaque.
      UIColor.white.setFill()
      context.fill(rect)
      image.draw(in: rect)
      UIColor.systemYellow.withAlphaComponent(0.35).setFill()
      for highlight in highlights {
        let mapped = geometry.canvasRect(fromTwips: highlight)
        if mapped.intersects(rect) {
          context.fill(mapped)
        }
      }
      if let selection {
        let mapped = geometry.canvasRect(fromTwips: selection)
        if mapped.intersects(rect) {
          context.setStrokeColor(UIColor.systemBlue.cgColor)
          context.setLineWidth(2)
          context.stroke(mapped.insetBy(dx: 1, dy: 1))
        }
      }
      UIColor.systemBlue.withAlphaComponent(0.33).setFill()
      for selection in selectedTextRectangles {
        let mapped = geometry.canvasRect(fromTwips: selection)
        if mapped.intersects(rect) {
          context.fill(mapped)
        }
      }
    }
    var drawSequence = 0
    let didDraw = stateLock.withLock { () -> Bool in
      guard operationCoordinator.isCurrent(), !closed, !renderingSuspended, !documentFailed,
            failedViewportRevision != viewportRevision, generation == expectedGeneration,
            surfaceRevision == expectedSurfaceRevision else { return false }
      paintTile()
      keptTileSequence += 1
      drawSequence = keptTileSequence
      return true
    }
    guard didDraw else { return }
    rendered = true
    // Off the lock; kept on main only if the tile is still accepted there.
    var keptCopy: UIImage?
    if keepScale > 0 {
      let format = UIGraphicsImageRendererFormat()
      format.scale = tilePixelScale > 0 ? min(keepScale, tilePixelScale) : keepScale
      // Not opaque: a pixel the tile only partly covers stays partly clear and
      // blends with the white canvas beneath when composed, never with black.
      format.opaque = false
      format.preferredRange = .standard
      keptCopy = UIGraphicsImageRenderer(bounds: rect, format: format).image { _ in paintTile() }
    }
    // Readiness is only a tile diagnostic, never whole-body visual acceptance.
    // Validate again on main because a transition can follow a completed draw.
    DispatchQueue.main.async { [weak self] in
      guard let self, self.operationCoordinator.isCurrent() else { return }
      let (painted, notify) = self.stateLock.withLock { () -> (Bool, Bool) in
        guard !self.closed, !self.renderingSuspended, !self.documentFailed,
              self.failedViewportRevision != self.viewportRevision,
              self.surfaceRevision == expectedSurfaceRevision else { return (false, false) }
        // These pixels stay on the live surface across later overlay or viewport
        // revisions; only a replaced surface (which clears the list) loses them.
        if self.paintedRects.count >= Self.maximumPaintedRects {
          self.paintedRects.removeFirst(Self.maximumPaintedRects / 2)
        }
        self.paintedRects.append(rect)
        self.paintedPixelScale = self.paintedPixelScale > 0
          ? min(self.paintedPixelScale, tilePixelScale) : tilePixelScale
        if let keptCopy { self.keepTile(rect, keptCopy, sequence: drawSequence) }
        guard self.viewportRevision == expectedViewportRevision,
              self.generation == expectedGeneration, !self.hasRenderedTile else { return (true, false) }
        self.hasRenderedTile = true
        return (true, true)
      }
      if notify { self.onFirstTileRendered?() }
      if painted { self.onTilePainted?() }
    }
  }

  /// Main thread: whether the live surface has painted every point of `rect`
  /// it can paint. CATiledLayer draws whole tile pixels, so a canvas that is not
  /// a whole number of them (a 16:9 slide 402 pt wide is 226.125 pt tall) keeps
  /// an undrawn sliver, under one tile pixel, along its far edges. The white
  /// canvas shows there however much is painted, so the sliver does not count.
  func hasPainted(_ rect: CGRect) -> Bool {
    guard tileSurface != nil, !rect.isNull, !rect.isEmpty else { return false }
    let state = stateLock.withLock { () -> (rects: [CGRect], pixelScale: CGFloat)? in
      guard !closed, !renderingSuspended, !documentFailed,
            failedViewportRevision != viewportRevision else { return nil }
      return (paintedRects, paintedPixelScale)
    }
    guard let state, !state.rects.isEmpty else { return false }
    let target = rect.intersection(Self.drawableExtent(of: bounds, pixelScale: state.pixelScale))
    guard !target.isNull, !target.isEmpty else { return false }
    return Self.covers(target, with: state.rects)
  }

  /// `bounds` with its far edges brought down to whole tile pixels at
  /// `pixelScale` (pixels per canvas point); unchanged when no scale is known.
  static func drawableExtent(of bounds: CGRect, pixelScale: CGFloat) -> CGRect {
    guard pixelScale > 0, pixelScale.isFinite else { return bounds }
    // The small allowance keeps an edge that is already whole from losing a
    // pixel to floating-point error.
    func whole(_ edge: CGFloat) -> CGFloat { floor(edge * pixelScale + 0.001) / pixelScale }
    return CGRect(x: bounds.minX, y: bounds.minY,
                  width: max(0, whole(bounds.maxX) - bounds.minX),
                  height: max(0, whole(bounds.maxY) - bounds.minY))
  }

  /// Exact rectangle subtraction; only floating-point slivers are ignored.
  static func covers(_ target: CGRect, with painted: [CGRect]) -> Bool {
    let tolerance: CGFloat = 0.01
    var uncovered = [target.standardized]
    for tile in painted where !tile.isNull && !tile.isEmpty {
      uncovered = uncovered.flatMap { piece -> [CGRect] in
        let overlap = piece.intersection(tile)
        guard !overlap.isNull, !overlap.isEmpty else { return [piece] }
        return [
          CGRect(x: piece.minX, y: piece.minY, width: piece.width, height: overlap.minY - piece.minY),
          CGRect(x: piece.minX, y: overlap.maxY, width: piece.width, height: piece.maxY - overlap.maxY),
          CGRect(x: piece.minX, y: overlap.minY, width: overlap.minX - piece.minX, height: overlap.height),
          CGRect(x: overlap.maxX, y: overlap.minY, width: piece.maxX - overlap.maxX, height: overlap.height),
        ].filter { $0.width > tolerance && $0.height > tolerance }
      }
      if uncovered.isEmpty { return true }
    }
    return uncovered.isEmpty
  }

  /// Under stateLock: keeps an accepted tile's copy, replacing older copies it
  /// contains (a redraw). Past the byte budget it drops copies outside the
  /// viewport first, then the oldest.
  private func keepTile(_ rect: CGRect, _ copy: UIImage, sequence: Int) {
    // A newer draw of the same rect was accepted first: keep that one.
    guard !keptTiles.contains(where: { $0.rect == rect && $0.sequence > sequence }) else { return }
    let bytes = max(1, Int(copy.size.width * copy.scale) * Int(copy.size.height * copy.scale) * 4)
    keptTiles.removeAll { kept in
      guard rect.contains(kept.rect), kept.sequence < sequence else { return false }
      keptTileBytes -= kept.bytes
      return true
    }
    keptTiles.append((rect, copy, bytes, sequence))
    keptTileBytes += bytes
    while keptTileBytes > keptTileByteBudget, keptTiles.count > 1 {
      let index = keptTiles.firstIndex { !$0.rect.intersects(keptTileViewport) } ?? 0
      keptTileBytes -= keptTiles.remove(at: index).bytes
    }
  }

  /// Main thread: pixels per canvas point for the cover's kept tile copies
  /// (0 keeps none and drops those kept), and the visible canvas rect.
  func setKeptTileScale(_ scale: CGFloat, viewport: CGRect = .null) {
    stateLock.withLock {
      keptTileViewport = viewport
      keptTileScale = scale.isFinite ? max(0, scale) : 0
      if keptTileScale == 0 {
        keptTiles.removeAll()
        keptTileBytes = 0
      }
    }
  }

  /// Main thread: the kept tile copies that draw `visible` (canvas
  /// coordinates), in draw order, or nil unless they cover every point of it
  /// the live surface can paint.
  func keptTiles(covering visible: CGRect) -> [(rect: CGRect, image: UIImage)]? {
    guard tileSurface != nil, !visible.isNull, !visible.isEmpty else { return nil }
    let state = stateLock.withLock { () -> (tiles: [(rect: CGRect, image: UIImage, bytes: Int, sequence: Int)], pixelScale: CGFloat)? in
      guard !closed, !renderingSuspended, !documentFailed,
            failedViewportRevision != viewportRevision else { return nil }
      return (keptTiles, paintedPixelScale)
    }
    guard let state else { return nil }
    let target = visible.intersection(Self.drawableExtent(of: bounds, pixelScale: state.pixelScale))
    guard !target.isNull, !target.isEmpty else { return nil }
    let needed = state.tiles.filter { $0.rect.intersects(target) }.sorted { $0.sequence < $1.sequence }
    guard !needed.isEmpty, Self.covers(target, with: needed.map(\.rect)) else { return nil }
    return needed.map { ($0.rect, $0.image) }
  }

  func viewportChanged() {
    stateLock.withLock { viewportRevision += 1; hasRenderedTile = false }
  }

  func update(part: Int, info: NFVLibreOfficeDocumentInfo) {
    stateLock.withLock {
      guard !closed else { return }
      generation += 1
      renderingSuspended = false
      hasRenderedTile = false
      self.part = part
      documentInfo = info
      cellSelection = nil
      textSelection = []
    }
    replaceTileSurface()
  }

  func suspendRendering(retainingDisplay: Bool = false) {
    let retainsSurface = stateLock.withLock { () -> Bool in
      retainedDisplay = retainingDisplay && !closed && !renderingSuspended && !documentFailed &&
        failedViewportRevision != viewportRevision
      generation += 1
      renderingSuspended = true
      hasRenderedTile = false
      return retainedDisplay
    }
    if !retainsSurface { replaceTileSurface() }
  }

  func resumeRenderingIfUnchanged(part: Int, info: NFVLibreOfficeDocumentInfo) -> Bool {
    let dirty = stateLock.withLock { () -> CGRect? in
      guard !closed, !documentFailed, renderingSuspended, retainedDisplay,
            failedViewportRevision != viewportRevision,
            self.part == part, documentInfo.widthTwips == info.widthTwips,
            documentInfo.heightTwips == info.heightTwips else { return nil }
      generation += 1
      renderingSuspended = false
      retainedDisplay = false
      documentInfo = info
      let dirty = deferredDisplayRect
      deferredDisplayRect = .null
      return dirty
    }
    guard let dirty else { return false }
    if !dirty.isNull, !dirty.isEmpty { tileSurface?.setNeedsDisplay(dirty) }
    return true
  }

  func purge() {
    stateLock.withLock {
      generation += 1
      hasRenderedTile = false
    }
    replaceTileSurface()
  }

  func updateSearchHighlights(_ highlights: [Int: [CGRect]]) {
    let rectangles = stateLock.withLock { () -> [CGRect] in
      let previous = searchHighlights[part] ?? []
      searchHighlights = highlights
      let next = highlights[part] ?? []
      guard previous != next else { return [] }
      generation += 1
      hasRenderedTile = false
      return previous + next
    }
    invalidateOverlayRects(rectangles)
  }

  func updateCellSelection(_ selection: CGRect?) {
    let rectangles = stateLock.withLock { () -> [CGRect] in
      guard cellSelection != selection else { return [] }
      let previous = cellSelection
      generation += 1
      cellSelection = selection
      hasRenderedTile = false
      return [previous, selection].compactMap { $0 }
    }
    invalidateOverlayRects(rectangles)
  }

  func updateTextSelection(_ selection: [CGRect]) {
    let rectangles = stateLock.withLock { () -> [CGRect] in
      guard textSelection != selection else { return [] }
      let previous = textSelection
      generation += 1
      textSelection = selection
      hasRenderedTile = false
      return previous + selection
    }
    invalidateOverlayRects(rectangles)
  }

  private func invalidateOverlayRects(_ rectangles: [CGRect]) {
    guard !rectangles.isEmpty else { return }
    let dirty = stateLock.withLock { () -> CGRect? in
      guard !closed else { return nil }
      let geometry = NitroLibreOfficeCanvasGeometry(
        documentSize: CGSize(width: CGFloat(documentInfo.widthTwips), height: CGFloat(documentInfo.heightTwips)),
        canvasWidth: bounds.width
      )
      // Include the cell-selection stroke at the old and new rectangles.
      let dirty = rectangles.reduce(CGRect.null) {
        $0.union(geometry.canvasRect(fromTwips: $1).insetBy(dx: -2, dy: -2))
      }.intersection(bounds)
      guard !dirty.isNull, !dirty.isEmpty else { return nil }
      if renderingSuspended {
        deferredDisplayRect = deferredDisplayRect.union(dirty)
        return nil
      }
      return dirty
    }
    if let dirty { tileSurface?.setNeedsDisplay(dirty) }
  }

  /// Main-confined layer ownership; background callbacks carry their surface
  /// revision, so a removed surface cannot paint a replacement's document.
  private func replaceTileSurface() {
    let revision = stateLock.withLock { () -> Int? in
      surfaceRevision += 1
      retainedDisplay = false
      deferredDisplayRect = .null
      paintedRects.removeAll(keepingCapacity: true)
      paintedPixelScale = 0
      keptTiles.removeAll()
      keptTileBytes = 0
      return closed || renderingSuspended || documentFailed ? nil : surfaceRevision
    }
    tileSurface?.removeFromSuperview()
    tileSurface = nil
    guard let revision, operationCoordinator.isCurrent() else {
      onSurfaceReplaced?(false)
      return
    }
    let surface = NitroLibreOfficeTileSurface(maximumTilePixels: maximumTilePixels) { [weak self] rect in
      self?.drawTile(rect, surfaceRevision: revision)
    }
    surface.frame = bounds
    surface.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    tileSurface = surface
    addSubview(surface)
    onSurfaceReplaced?(true)
  }

  func close() {
    stateLock.withLock { closed = true; generation += 1 }
    replaceTileSurface()
  }
}

final class NitroLibreOfficeTiledDocumentView: UIScrollView, UIScrollViewDelegate {
  var onZoomChange: (() -> Void)?
  var zoomState: NitroRendererZoomState {
    NitroRendererZoomState(scale: Double(zoomScale), minimum: Double(minimumZoomScale), maximum: Double(maximumZoomScale))
  }
  var widthFitPaperAspectRatio: CGFloat {
    CGFloat(info.heightTwips) / CGFloat(info.widthTwips)
  }
  var onPresentationSwipe: ((Int) -> Void)?
  var onCellTap: ((Int, Int) -> Void)?
  var onLinkTap: ((Int, Int) -> Void)?
  var onTextLongPress: ((Int, Int) -> Void)?
  var onTextSelectionDismiss: (() -> Void)?
  var onRenderingFailure: ((NitroLibreOfficePaintFailureEvent) -> Void)? {
    get { canvas.onRenderingFailure }
    set { canvas.onRenderingFailure = newValue }
  }
  private let canvas: NitroLibreOfficeTileCanvas
  private let operationCoordinator: NitroLibreOfficeDocumentOperationCoordinator
  var isCurrentLoad: Bool { operationCoordinator.isCurrent() }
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
  private var isTransitioning = false
  /// Spreadsheets and presentations keep the last fully painted viewport on
  /// screen across a requested part change until the new part has painted every
  /// visible tile.
  var retainsViewportAcrossParts = false {
    didSet { updateKeptTileScale() }
  }
  private static let transitionCoverTimeout: TimeInterval = 1
  /// CATiledLayer commits a tile after its draw returns; reveal a frame later.
  private static let revealDelay: TimeInterval = 1.0 / 60.0
  private var transitionCover: UIView?
  private var transitionCoverRevision = 0
  /// Copy of the visible viewport in canvas space, beneath the tile surface.
  /// Shows where CATiledLayer has no tile yet after a zoom step.
  private var zoomPlaceholder: UIView?
  private var zoomPlaceholderRevision = 0
  /// Set by an install, cleared on the next main-queue turn (after Core
  /// Animation has committed that step). Until then no capture is taken.
  private var zoomPlaceholderAwaitingCommit = false
  private static let zoomPlaceholderLifetime: TimeInterval = 2
  private var renderedLabelPending = false
  private var visibleContentReadyHandlers: [() -> Void] = []
  private var revealScheduled = false
  /// The live surface has painted the displayed part (the readiness label was
  /// earned). Cleared whenever that surface is dropped, so a retained, painted
  /// display can be relabelled as rendered without a new tile draw.
  private var displayedContentRendered = false
  /// A delivered rendering failure stands until a new live surface is
  /// installed; its label is never overwritten while it stands.
  private(set) var renderingFailed = false

  private var canvasGeometry: NitroLibreOfficeCanvasGeometry {
    NitroLibreOfficeCanvasGeometry(
      documentSize: CGSize(width: CGFloat(info.widthTwips), height: CGFloat(info.heightTwips)),
      canvasWidth: canvas.bounds.width
    )
  }

  init(
    document: NFVLibreOfficeDocument,
    info: NFVLibreOfficeDocumentInfo,
    maxCacheBytes: Int64,
    operationCoordinator: NitroLibreOfficeDocumentOperationCoordinator
  ) {
    self.info = info
    self.operationCoordinator = operationCoordinator
    supportsPartSwipes = info.kind == .presentation
    supportsCellTaps = info.kind == .spreadsheet
    supportsTextSelection = info.kind == .text
    currentPart = info.currentPart
    canvas = NitroLibreOfficeTileCanvas(
      document: document,
      info: info,
      maxCacheBytes: maxCacheBytes,
      operationCoordinator: operationCoordinator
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
      self?.firstTileRendered()
    }
    canvas.onTilePainted = { [weak self] in
      self?.revealIfVisibleContentPainted()
    }
    canvas.onSurfaceReplaced = { [weak self] live in
      self?.displayedSurfaceReplaced(live: live)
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
    guard isCurrentLoad else { return }
    let documentSize = CGSize(width: CGFloat(info.widthTwips), height: CGFloat(info.heightTwips))
    let geometry = NitroLibreOfficeCanvasGeometry(
      documentSize: documentSize,
      canvasWidth: supportsCellTaps
        ? documentSize.width * NitroLibreOfficeCanvasGeometry.spreadsheetReadingPointsPerTwip
        : max(1, bounds.width)
    )
    if canvas.bounds.size != geometry.size {
      canvas.purge()
      // UIScrollView owns the zoom transform. Changing frame while zoomed would
      // feed that transform back into the base bounds and distort the next layout.
      canvas.bounds = CGRect(origin: .zero, size: geometry.size)
      contentSize = geometry.displayedSize(at: zoomScale)
      canvas.setNeedsLayout()
    }
    // The cover is pinned top-left at the size it was taken. A new width
    // (rotation) re-fits a slide, and presenter layout centres it vertically,
    // so then the held pixels no longer line up: drop them.
    if let size = (transitionCover as? UIImageView)?.image?.size,
       abs(size.width - bounds.width) > 0.5 ||
       (presentationMode && abs(size.height - bounds.height) > 0.5) {
      endTransitionCover()
    }
    // The screen scale is known once the view is in a window.
    updateKeptTileScale()
    centerCanvasIfNeeded()
  }

  func viewForZooming(in _: UIScrollView) -> UIView? { isCurrentLoad ? canvas : nil }

  override var canBecomeFirstResponder: Bool { true }

  override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
    isCurrentLoad && action == #selector(copy(_:)) && copyingEnabled && !selectedText.isEmpty
  }

  override func copy(_ sender: Any?) {
    guard isCurrentLoad, copyingEnabled, !selectedText.isEmpty else { return }
    UIPasteboard.general.string = selectedText
    onTextSelectionDismiss?()
  }

  func scrollViewDidZoom(_: UIScrollView) {
    guard isCurrentLoad else { return }
    canvas.viewportChanged()
    updateKeptTileScale()
    centerCanvasIfNeeded()
    onZoomChange?()
    revealIfVisibleContentPainted()
  }

  func scrollViewDidScroll(_: UIScrollView) {
    guard isCurrentLoad else { return }
    canvas.viewportChanged()
    updateKeptTileScale()
    // The cover is pinned to the viewport, not to scrolled or zoomed content.
    transitionCover?.frame = bounds
    revealIfVisibleContentPainted()
  }

  private func firstTileRendered() {
    guard isCurrentLoad else { return }
    // "Rendered" must never describe a viewport that still shows the previous part.
    guard transitionCover == nil else {
      renderedLabelPending = true
      return
    }
    markFirstTileRendered()
  }

  /// Calls `ready` once on main when the current part has painted every visible
  /// tile, or when rendering fails. Dropped if the view closes first.
  func whenVisibleContentReady(_ ready: @escaping () -> Void) {
    guard isCurrentLoad else { return }
    visibleContentReadyHandlers.append(ready)
    revealIfVisibleContentPainted()
  }

  /// Main-thread part-request boundary, before the canvas drops its surface.
  /// A requested spreadsheet part change keeps (or takes) a static snapshot of
  /// the fully painted viewport. Every other suspension (failure, invalid
  /// geometry, pause) drops it, so old pixels are never offered as current.
  func prepareTransitionCover(keepingViewport: Bool) {
    renderedLabelPending = false
    guard keepingViewport, retainsViewportAcrossParts else {
      endTransitionCover()
      return
    }
    transitionCoverRevision += 1
    let revision = transitionCoverRevision
    if transitionCover == nil {
      // Hold only a wholly painted viewport; never freeze a blank or partial one.
      guard visibleContentPainted(), let snapshot = viewportBitmap(in: bounds) else { return }
      snapshot.frame = bounds
      snapshot.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      // Pinned, never scaled: if the viewport height changes under it (a Notes
      // reader resizing), the old part stays where it was drawn.
      snapshot.contentMode = .topLeft
      snapshot.clipsToBounds = true
      snapshot.alpha = NitroViewerContainerView.coverOpacity
      snapshot.isUserInteractionEnabled = false
      snapshot.isAccessibilityElement = false
      snapshot.accessibilityElementsHidden = true
      addSubview(snapshot)
      transitionCover = snapshot
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + Self.transitionCoverTimeout) { [weak self] in
      guard let self, self.transitionCoverRevision == revision else { return }
      self.endTransitionCover()
    }
  }

  /// The viewport as painted, composed now from the canvas's kept tile copies
  /// (its background, the white canvas, then each tile as drawn), before this
  /// turn drops the tile surface. Nothing is read back from the render server:
  /// it can drop an idle tile's backing, and both drawHierarchy and
  /// snapshotView then show holes. `capture` is in scroll-view coordinates;
  /// nil unless kept copies cover its visible canvas. A zoom crop caps its scale.
  private func viewportBitmap(in capture: CGRect, maximumScale: CGFloat? = nil) -> UIImageView? {
    guard capture.width > 0, capture.height > 0 else { return nil }
    let visible = canvas.convert(capture, from: self).intersection(canvas.bounds)
    guard !visible.isNull, !visible.isEmpty,
          let tiles = canvas.keptTiles(covering: visible) else { return nil }
    let format = UIGraphicsImageRendererFormat(for: traitCollection)
    format.preferredRange = .standard // SDR tiles; avoids an extended-range buffer
    if let maximumScale {
      format.scale = min(traitCollection.displayScale, maximumScale)
    }
    let background = (backgroundColor ?? .systemBackground).resolvedColor(with: traitCollection)
    // Edges on whole bitmap pixels, so abutting tiles meet without a seam.
    let origin = capture.origin, scale = format.scale
    func onPixels(_ rect: CGRect) -> CGRect {
      func edge(_ value: CGFloat, _ base: CGFloat) -> CGFloat { base + ((value - base) * scale).rounded() / scale }
      let minX = edge(rect.minX, origin.x), maxX = edge(rect.maxX, origin.x)
      let minY = edge(rect.minY, origin.y), maxY = edge(rect.maxY, origin.y)
      return CGRect(x: minX, y: minY, width: maxX - minX, height: maxY - minY)
    }
    let canvasRect = onPixels(canvas.convert(canvas.bounds, to: self))
    let image = UIGraphicsImageRenderer(bounds: capture, format: format).image { context in
      background.setFill()
      context.fill(capture)
      UIColor.white.setFill()
      context.fill(canvasRect)
      for tile in tiles {
        tile.image.draw(in: onPixels(canvas.convert(tile.rect, to: self)))
      }
    }
    return UIImageView(image: image)
  }

  /// The cover's kept tile copies follow the screen at the current zoom; only
  /// views that cover part changes keep any.
  private func updateKeptTileScale() {
    canvas.setKeptTileScale(
      retainsViewportAcrossParts ? max(1, traitCollection.displayScale) * zoomScale : 0,
      viewport: canvas.convert(bounds, from: self).intersection(canvas.bounds)
    )
  }

  /// Before a zoom step: copies the visible viewport into the canvas, beneath
  /// the tile surface, so a region CATiledLayer has not drawn at the new scale
  /// shows the magnified previous pixels instead of the white canvas. Painted
  /// tiles are opaque and hide it. Dropped with the surface. Programmatic steps
  /// (setZoom) only: a pinch gets no placeholder.
  private func installZoomPlaceholder() {
    guard isCurrentLoad, displayedContentRendered, !isTransitioning, transitionCover == nil,
          !renderingFailed, window != nil, bounds.width > 0, bounds.height > 0 else { return }
    if zoomPlaceholderAwaitingCommit {
      // A further step before the first one is committed: the screen still
      // shows the frame from before the first step, so a capture now would put
      // it at the post-step rect. Keep the first placeholder (canvas space, so
      // it still covers a zoom-in) and restart its lifetime. If it was dropped
      // meanwhile, this step goes without one.
      guard zoomPlaceholder != nil else { return }
      zoomPlaceholderRevision += 1
    } else {
      let visible = canvas.convert(bounds, from: self).intersection(canvas.bounds)
      guard !visible.isNull, !visible.isEmpty else { return }
      let source = canvas.convert(visible, to: self)
      let placeholder: UIImageView
      if retainsViewportAcrossParts {
        // These families keep accepted tile pixels. Read no CATiledLayer
        // backing, and install nothing unless the kept copies cover this crop.
        guard let composed = viewportBitmap(in: source, maximumScale: 2) else { return }
        placeholder = composed
      } else {
        let format = UIGraphicsImageRendererFormat(for: traitCollection)
        format.preferredRange = .standard // SDR tiles; avoids an extended-range buffer
        format.opaque = false // what the capture leaves undrawn shows the white canvas, not black
        format.scale = min(traitCollection.displayScale, 2) // a transient, soft stand-in
        var drawn = false
        let image = UIGraphicsImageRenderer(bounds: source, format: format).image { _ in
          drawn = drawHierarchy(in: bounds, afterScreenUpdates: false)
        }
        guard drawn else { return }
        placeholder = UIImageView(image: image)
      }
      removeZoomPlaceholder()
      placeholder.frame = visible // canvas space: scales with the zoom transform
      placeholder.contentMode = .scaleToFill
      placeholder.isUserInteractionEnabled = false
      placeholder.isAccessibilityElement = false
      placeholder.accessibilityElementsHidden = true
      canvas.insertSubview(placeholder, at: 0) // beneath the tile surface
      zoomPlaceholder = placeholder
      zoomPlaceholderAwaitingCommit = true
      DispatchQueue.main.async { [weak self] in
        self?.zoomPlaceholderAwaitingCommit = false
      }
    }
    let revision = zoomPlaceholderRevision
    DispatchQueue.main.asyncAfter(deadline: .now() + Self.zoomPlaceholderLifetime) { [weak self] in
      guard let self, self.zoomPlaceholderRevision == revision else { return }
      self.removeZoomPlaceholder()
    }
  }

  /// Drops the zoom placeholder now (surface replaced, overlay change, failure,
  /// close or lifetime end).
  private func removeZoomPlaceholder() {
    zoomPlaceholderRevision += 1
    zoomPlaceholder?.removeFromSuperview()
    zoomPlaceholder = nil
  }

  /// Removes the transition snapshot now (reveal, timeout, failure or close).
  func endTransitionCover() {
    transitionCoverRevision += 1
    guard let cover = transitionCover else { return }
    transitionCover = nil
    cover.removeFromSuperview()
    if renderedLabelPending {
      renderedLabelPending = false
      markFirstTileRendered()
    }
  }

  private func visibleContentPainted() -> Bool {
    guard isCurrentLoad, !isTransitioning, window != nil,
          bounds.width > 0, bounds.height > 0 else { return false }
    let visible = canvas.convert(bounds, from: self).intersection(canvas.bounds)
    return canvas.hasPainted(visible)
  }

  private func revealIfVisibleContentPainted() {
    // A scroll or zoom can invalidate the first tile notification while its
    // pixels remain on the live surface. Recover only from full coverage of
    // the current viewport, keeping any transition cover in control of reveal.
    let needsFirstTile = !displayedContentRendered && !renderedLabelPending && !renderingFailed
    let needsReveal = transitionCover != nil || !visibleContentReadyHandlers.isEmpty
    guard needsFirstTile || (needsReveal && !revealScheduled),
          visibleContentPainted() else { return }
    if needsFirstTile { firstTileRendered() }
    guard needsReveal, !revealScheduled else { return }
    revealScheduled = true
    DispatchQueue.main.asyncAfter(deadline: .now() + Self.revealDelay) { [weak self] in
      guard let self else { return }
      self.revealScheduled = false
      // Recheck: a newer part request, scroll or failure may have intervened.
      guard self.visibleContentPainted() else { return }
      self.endTransitionCover()
      self.finishVisibleContentReady()
    }
  }

  private func finishVisibleContentReady() {
    let handlers = visibleContentReadyHandlers
    visibleContentReadyHandlers.removeAll()
    handlers.forEach { $0() }
  }

  private func markFirstTileRendered() {
    guard isCurrentLoad, !renderingFailed else { return }
    displayedContentRendered = true
    // Painting reports readiness, not a new semantic identity. In Notes the
    // label owns the selected slide and must survive asynchronous tile work.
    if accessibilityLabel == "Document viewport" {
      accessibilityLabel = "Rendered document viewport"
    }
    accessibilityHint = "Rendered document viewport"
  }

  /// Main thread: the canvas dropped the displayed surface. Nothing painted on
  /// it may still be described as rendered. A failure ends only once a new
  /// live surface exists (a terminal failure never installs one).
  private func displayedSurfaceReplaced(live: Bool) {
    removeZoomPlaceholder()
    displayedContentRendered = false
    renderedLabelPending = false
    guard live, renderingFailed else { return }
    renderingFailed = false
    if accessibilityLabel == "Document viewport rendering failed" {
      accessibilityLabel = "Document viewport"
      accessibilityHint = nil
    }
  }

  /// Re-labels the viewport after chrome (Notes off, presenter exit, a
  /// dismissed text selection) reset it over a display it did not replace.
  /// "Rendered" is restored only while the live surface still holds this
  /// part's painted content; a standing rendering failure keeps its label.
  func restoreViewportAccessibilityLabel() {
    guard isCurrentLoad, !renderingFailed,
          accessibilityLabel != "Document viewport rendering failed" else { return }
    accessibilityLabel = "Document viewport"
    guard displayedContentRendered, !isTransitioning, transitionCover == nil else { return }
    markFirstTileRendered()
  }

  /// Chrome-owned viewport identity (slide or speaker-notes label). A standing
  /// rendering failure keeps its label.
  func setViewportAccessibilityLabel(_ label: String) {
    guard isCurrentLoad, !renderingFailed,
          accessibilityLabel != "Document viewport rendering failed" else { return }
    accessibilityLabel = label
  }

  func setPart(_ part: Int, info: NFVLibreOfficeDocumentInfo) {
    guard isCurrentLoad else { return }
    // The engine can change part without a request (a slide link it followed).
    // Nothing was suspended, so the old part is still painted: keep it on
    // screen the way a requested change does.
    if !isTransitioning, part != currentPart {
      prepareTransitionCover(keepingViewport: true)
    }
    isTransitioning = false
    currentPart = part
    self.info = info
    // Startup applies initialZoom before initialWorksheet. Keep sheet magnification
    // across parts as well as ordinary layout; other document families retain fit.
    if !supportsCellTaps {
      zoomScale = 1
    }
    contentOffset = .zero
    setNeedsLayout()
    canvas.update(part: part, info: info)
    onZoomChange?()
  }

  func suspendRendering(retainingDisplay: Bool = false, coveringTransition: Bool = false) {
    guard isCurrentLoad else { return }
    // A retained display (a same-slide Notes request over a live surface) stays
    // on screen by itself and takes no cover: one held across the Notes relayout
    // would only freeze it. A cover still up from an earlier, committed request
    // ends as a reveal would, so readiness its part earned under it is kept.
    // While an earlier request is still pending its surface is already gone,
    // so nothing can be retained and its cover stays.
    let retainsLiveDisplay = retainingDisplay && !isTransitioning
    if retainsLiveDisplay {
      endTransitionCover()
    }
    prepareTransitionCover(keepingViewport: coveringTransition && !retainsLiveDisplay)
    isTransitioning = true
    canvas.suspendRendering(retainingDisplay: retainingDisplay)
    // A standing rendering failure keeps its label until rendering resumes.
    guard !renderingFailed else { return }
    accessibilityLabel = "Document viewport"
    accessibilityHint = nil
  }

  func refresh(info: NFVLibreOfficeDocumentInfo) {
    guard isCurrentLoad else { return }
    isTransitioning = false
    self.info = info
    currentPart = info.currentPart
    canvas.update(part: info.currentPart, info: info)
    setNeedsLayout()
  }

  func hasDisplayedGeometry(_ nextInfo: NFVLibreOfficeDocumentInfo) -> Bool {
    !isTransitioning && currentPart == nextInfo.currentPart &&
      info.widthTwips == nextInfo.widthTwips && info.heightTwips == nextInfo.heightTwips
  }

  func resumeRenderingIfUnchanged(info nextInfo: NFVLibreOfficeDocumentInfo) -> Bool {
    guard isCurrentLoad, currentPart == nextInfo.currentPart,
          info.widthTwips == nextInfo.widthTwips, info.heightTwips == nextInfo.heightTwips else { return false }
    if isTransitioning {
      guard canvas.resumeRenderingIfUnchanged(part: currentPart, info: nextInfo) else { return false }
      isTransitioning = false
      info = nextInfo
    }
    return hasDisplayedGeometry(nextInfo)
  }

  func setZoom(_ scale: CGFloat) {
    guard isCurrentLoad else { return }
    layoutIfNeeded()
    guard isCurrentLoad else { return }
    let center = canvas.convert(CGPoint(x: bounds.midX, y: bounds.midY), from: self)
    let target = min(maximumZoomScale, max(minimumZoomScale, scale))
    if abs(target - zoomScale) > 0.0001 {
      installZoomPlaceholder()
    }
    setZoomScale(target, animated: false)
    layoutIfNeeded()
    guard isCurrentLoad else { return }
    let after = canvas.convert(center, to: self)
    contentOffset = CGPoint(
      x: min(max(-adjustedContentInset.left, after.x - bounds.width / 2),
             max(-adjustedContentInset.left, contentSize.width - bounds.width + adjustedContentInset.right)),
      y: min(max(-adjustedContentInset.top, after.y - bounds.height / 2),
             max(-adjustedContentInset.top, contentSize.height - bounds.height + adjustedContentInset.bottom))
    )
    onZoomChange?()
  }

  func scrollToTwips(x: CGFloat, y: CGFloat, animated: Bool) {
    guard isCurrentLoad else { return }
    layoutIfNeeded()
    guard isCurrentLoad else { return }
    let point = canvasGeometry.canvasPoint(fromTwips: CGPoint(x: max(0, x), y: max(0, y)))
    let target = CGPoint(
      x: point.x * zoomScale,
      y: point.y * zoomScale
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
    guard isCurrentLoad else { return }
    // Presenter layout centres the slide on black (and back): pixels held from
    // the other layout would not line up.
    endTransitionCover()
    presentationMode = enabled
    backgroundColor = enabled ? .black : .systemBackground
    alwaysBounceVertical = !enabled
    setNeedsLayout()
  }

  func setSearchHighlights(_ highlights: [Int: [CGRect]]) {
    guard isCurrentLoad else { return }
    // The placeholder holds the previous overlay; never show it under a new one.
    removeZoomPlaceholder()
    searchHighlights = highlights
    canvas.updateSearchHighlights(highlights)
  }

  func setCellSelection(_ selection: CGRect?) {
    guard isCurrentLoad else { return }
    removeZoomPlaceholder()
    canvas.updateCellSelection(selection)
  }

  func setTextSelection(_ selection: [CGRect], text: String, allowCopy: Bool) {
    guard isCurrentLoad else { return }
    removeZoomPlaceholder()
    textSelection = selection
    selectedText = text
    copyingEnabled = allowCopy
    canvas.updateTextSelection(selection)
    if selection.isEmpty {
      // Dismissal changes an overlay, not the painted surface.
      restoreViewportAccessibilityLabel()
      UIMenuController.shared.hideMenu()
      return
    }
    setViewportAccessibilityLabel("Document viewport, text selected")
    guard allowCopy, !text.isEmpty, let sourceRect = textSelectionSourceRect() else { return }
    becomeFirstResponder()
    UIMenuController.shared.showMenu(from: self, rect: sourceRect)
  }

  func clearSearchHighlights() {
    setSearchHighlights([:])
  }

  func purgeTiles() {
    guard isCurrentLoad else { return }
    canvas.purge()
  }

  func markRenderingFailed() {
    guard isCurrentLoad else { return }
    renderedLabelPending = false
    removeZoomPlaceholder()
    endTransitionCover()
    isTransitioning = true
    renderingFailed = true
    displayedContentRendered = false
    accessibilityLabel = "Document viewport rendering failed"
    canvas.suspendRendering()
    // The failed body is the final visible state; do not hold a placeholder over it.
    finishVisibleContentReady()
  }

  func close() {
    delegate = nil
    visibleContentReadyHandlers.removeAll()
    renderedLabelPending = false
    displayedContentRendered = false
    removeZoomPlaceholder()
    endTransitionCover()
    textSelection = []
    selectedText = ""
    copyingEnabled = false
    canvas.onRenderingFailure = nil
    canvas.onFirstTileRendered = nil
    canvas.close()
    UIMenuController.shared.hideMenu()
    removeFromSuperview()
  }

  @objc private func memoryWarning() {
    purgeTiles()
  }

  @objc private func handleSwipe(_ recognizer: UISwipeGestureRecognizer) {
    guard isCurrentLoad, supportsPartSwipes else { return }
    onPresentationSwipe?(recognizer.direction == .left ? 1 : -1)
  }

  @objc private func handleTap(_ recognizer: UITapGestureRecognizer) {
    // While the previous part is still covering the viewport, a tap would select
    // a cell the user cannot see.
    guard isCurrentLoad, !isTransitioning, transitionCover == nil,
          recognizer.state == .ended else { return }
    if supportsTextSelection, !textSelection.isEmpty {
      onTextSelectionDismiss?()
      return
    }
    let location = recognizer.location(in: canvas)
    guard let point = canvasGeometry.twipsPoint(fromCanvas: location) else { return }
    let xTwips = Int(point.x)
    let yTwips = Int(point.y)
    guard xTwips >= 0, yTwips >= 0,
          xTwips <= Int32.max, yTwips <= Int32.max else { return }
    if supportsCellTaps {
      onCellTap?(xTwips, yTwips)
    } else {
      onLinkTap?(xTwips, yTwips)
    }
  }

  @objc private func handleLongPress(_ recognizer: UILongPressGestureRecognizer) {
    guard isCurrentLoad, !isTransitioning, supportsTextSelection, recognizer.state == .began else { return }
    let location = recognizer.location(in: canvas)
    guard let point = canvasGeometry.twipsPoint(fromCanvas: location) else { return }
    let xTwips = Int(point.x)
    let yTwips = Int(point.y)
    guard xTwips >= 0, yTwips >= 0,
          xTwips <= Int32.max, yTwips <= Int32.max else { return }
    onTextLongPress?(xTwips, yTwips)
  }

  private func textSelectionSourceRect() -> CGRect? {
    guard !textSelection.isEmpty else { return nil }
    let mapped = textSelection.map { rectangle in
      canvasGeometry.canvasRect(fromTwips: rectangle)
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

/// The workbook view is attached while its first worksheet is still unpainted.
/// The viewer container keeps its loading placeholder above it until every
/// visible tile exists. Declared here, beside the tiled view it forwards to.
extension NitroLibreOfficeSpreadsheetView: NitroDeferredRevealContent {
  func whenVisibleContentReady(_ ready: @escaping () -> Void) {
    tiledView.whenVisibleContentReady(ready)
  }
}

/// Likewise a presentation is attached while its first slide is unpainted. The
/// placeholder stays above the whole view (slide, thumbnails, Notes chrome)
/// until every visible slide tile exists.
extension NitroLibreOfficePresentationView: NitroDeferredRevealContent {
  func whenVisibleContentReady(_ ready: @escaping () -> Void) {
    tiledView.whenVisibleContentReady(ready)
  }
}
