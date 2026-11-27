import Foundation
import CoreGraphics

@main
struct LibreOfficeCanvasGeometryRegression {
  static var assertions = 0
  static var failures = 0

  static func check(_ condition: Bool, _ message: String) {
    assertions += 1
    if !condition {
      failures += 1
      print("FAIL: \(message)")
    }
  }

  static func equal(_ actual: CGFloat, _ expected: CGFloat, _ message: String) {
    check(abs(actual - expected) < 0.000001, "\(message): \(actual) != \(expected)")
  }

  static func size(_ actual: CGSize, _ expected: CGSize, _ message: String) {
    equal(actual.width, expected.width, "\(message) width")
    equal(actual.height, expected.height, "\(message) height")
  }

  static func point(_ actual: CGPoint, _ expected: CGPoint, _ message: String) {
    equal(actual.x, expected.x, "\(message) x")
    equal(actual.y, expected.y, "\(message) y")
  }

  static func rectangle(_ actual: CGRect, _ expected: CGRect, _ message: String) {
    point(actual.origin, expected.origin, message)
    size(actual.size, expected.size, message)
  }

  static func main() {
    let cases: [(String, CGSize, CGSize)] = [
      ("landscape slide", CGSize(width: 16000, height: 9000), CGSize(width: 320, height: 180)),
      ("non-sheet wide aspect control", CGSize(width: 20000, height: 5000), CGSize(width: 320, height: 80)),
      ("portrait document", CGSize(width: 12000, height: 36000), CGSize(width: 320, height: 960)),
    ]
    for (name, document, expected) in cases {
      let view = CanvasLayoutHarness(document: document, viewport: CGSize(width: 320, height: 600))
      view.layoutSubviews()
      size(view.canvas.bounds.size, expected, "\(name) production base canvas")
      equal(view.canvas.bounds.width / document.width,
            view.canvas.bounds.height / document.height, "\(name) uniform scale")
      for zoom in [CGFloat(0.5), 1, 2] {
        view.zoomScale = zoom
        view.layoutSubviews()
        size(view.canvas.bounds.size, expected, "\(name) zoom keeps untransformed bounds")
        size(view.contentSize, CGSize(width: expected.width * zoom, height: expected.height * zoom),
             "\(name) zoom applied once")
        let before = view.canvas.frame
        view.layoutSubviews()
        rectangle(view.canvas.frame, before, "\(name) repeated layout stable")
      }
    }

    let slide = CanvasLayoutHarness(document: CGSize(width: 16000, height: 9000),
                                    viewport: CGSize(width: 320, height: 600))
    slide.presentationMode = true
    slide.layoutSubviews()
    point(slide.canvas.frame.origin, CGPoint(x: 0, y: 210), "letterbox outside slide canvas")
    slide.textSelection = [CGRect(x: 1600, y: 1800, width: 3200, height: 900)]
    rectangle(slide.textSelectionSourceRect() ?? .null,
              CGRect(x: 32, y: 246, width: 64, height: 18), "production menu canvas conversion")
    slide.contentOffset = CGPoint(x: 40, y: 250)
    rectangle(slide.textSelectionSourceRect() ?? .null,
              CGRect(x: 40, y: 250, width: 56, height: 14), "production menu viewport clipping")
    slide.contentOffset = .zero
    slide.zoomScale = 2
    slide.bounds.size.width = 400
    slide.layoutSubviews()
    size(slide.canvas.bounds.size, CGSize(width: 400, height: 225), "resize at zoom2 base")
    size(slide.contentSize, CGSize(width: 800, height: 450), "resize at zoom2 displayed")
    point(slide.canvas.frame.origin, CGPoint(x: 0, y: 75), "zoom2 vertical centering")
    rectangle(slide.textSelectionSourceRect() ?? .null,
              CGRect(x: 80, y: 165, width: 160, height: 45), "production menu at zoom2 resize")
    slide.bounds.size.height = 800
    slide.layoutSubviews()
    size(slide.canvas.bounds.size, CGSize(width: 400, height: 225), "height-only resize base")
    point(slide.canvas.frame.origin, CGPoint(x: 0, y: 175), "height-only resize letterbox")
    slide.zoomScale = 0.5
    slide.layoutSubviews()
    point(slide.canvas.frame.origin, CGPoint(x: 100, y: 343.75), "zoom0.5 outside padding")
    slide.contentOffset = CGPoint(x: 25, y: 60)
    slide.setPart(1, info: NFVLibreOfficeDocumentInfo(widthTwips: 12000, heightTwips: 36000))
    slide.layoutSubviews()
    equal(slide.zoomScale, 1, "part navigation resets zoom")
    point(slide.contentOffset, .zero, "part navigation resets offset")
    size(slide.canvas.bounds.size, CGSize(width: 400, height: 1200), "new portrait part dimensions")
    slide.setPart(2, info: NFVLibreOfficeDocumentInfo(widthTwips: 16000, heightTwips: 9000))
    slide.layoutSubviews()
    size(slide.canvas.bounds.size, CGSize(width: 400, height: 225), "return landscape dimensions")

    let geometry = NitroLibreOfficeCanvasGeometry(
      documentSize: CGSize(width: 16000, height: 9000), canvasWidth: 320)
    let twips = CGRect(x: 1600, y: 1800, width: 3200, height: 900)
    let mapped = geometry.canvasRect(fromTwips: twips)
    rectangle(mapped, CGRect(x: 32, y: 36, width: 64, height: 18), "shared overlay mapping")
    rectangle(geometry.twipsRect(fromCanvas: mapped), twips, "tile/overlay inverse rectangle")
    rectangle(mapped.insetBy(dx: 1, dy: 1), CGRect(x: 33, y: 37, width: 62, height: 16),
              "existing selection stroke insets")
    for zoom in [CGFloat(0.5), 1, 2] {
      let pan = CGPoint(x: 17, y: 23)
      let origin = CGPoint(x: 40, y: 210)
      let source = CGPoint(x: 2345.75, y: 3456.25)
      let canvasPoint = geometry.canvasPoint(fromTwips: source)
      let viewportPoint = CGPoint(x: canvasPoint.x * zoom + origin.x - pan.x,
                                  y: canvasPoint.y * zoom + origin.y - pan.y)
      let localPoint = CGPoint(x: (viewportPoint.x + pan.x - origin.x) / zoom,
                              y: (viewportPoint.y + pan.y - origin.y) / zoom)
      if let roundtrip = geometry.twipsPoint(fromCanvas: localPoint) {
        check(abs(CGFloat(Int(roundtrip.x)) - source.x) <= 1, "zoom/pan x twip truncation")
        check(abs(CGFloat(Int(roundtrip.y)) - source.y) <= 1, "zoom/pan y twip truncation")
      } else {
        check(false, "document point must remain inside canvas after zoom/pan")
      }
    }
    for outside in [CGPoint(x: -1, y: 20), CGPoint(x: 20, y: -1),
                    CGPoint(x: 321, y: 20), CGPoint(x: 20, y: 181)] {
      check(geometry.twipsPoint(fromCanvas: outside) == nil,
            "letterbox/outside point cannot dispatch document hit")
    }
    let scroll = CanvasLayoutHarness(document: CGSize(width: 12000, height: 36000),
                                     viewport: CGSize(width: 320, height: 600))
    scroll.layoutSubviews()
    scroll.zoomScale = 2
    scroll.scrollToTwips(x: 6000, y: 35000, animated: false)
    point(scroll.contentOffset, CGPoint(x: 320, y: 1320), "zoomed tall document scroll reachability")

    // 100% sheet reading uses 96 logical view units per inch / 1440 twips per inch.
    // These extents are synthetic, not measured LOK dimensions of the fixture sheets.
    for document in [CGSize(width: 28800, height: 5000),
                     CGSize(width: 288000, height: 4000000),
                     CGSize(width: 2000000, height: 4000000),
                     CGSize(width: CGFloat(Int32.max), height: CGFloat(Int32.max))] {
      let sheet = CanvasLayoutHarness(document: document,
                                      viewport: CGSize(width: 320, height: 600), spreadsheet: true)
      sheet.layoutSubviews()
      let expected = CGSize(width: document.width / 15, height: document.height / 15)
      size(sheet.canvas.bounds.size, expected, "sheet extent does not fit-to-width")
      equal(sheet.zoomScale, 1, "sheet opens at reading100%")
      let ordinaryCell = sheet.canvasGeometry.canvasRect(
        fromTwips: CGRect(x: 1200, y: 480, width: 2400, height: 480))
      equal(ordinaryCell.height, 32, "24pt source row is32 view points")
      let referenceCell = sheet.canvasGeometry.canvasRect(
        fromTwips: CGRect(x: 0, y: 0, width: 1440, height: 300))
      size(referenceCell.size, CGSize(width: 96, height: 20),
           "same cell stays96x20 on narrow/wide/extreme sheets")
      equal(sheet.canvasGeometry.canvasRect(
        fromTwips: CGRect(x: 0, y: 0, width: 220, height: 220)).height,
        44 / 3, "11pt cell text nominal14.67 view points across all extents")
      equal(sheet.canvas.bounds.width / document.width,
            sheet.canvas.bounds.height / document.height, "sheet scale remains uniform")
      sheet.setZoom(2)
      sheet.layoutSubviews()
      size(CGSize(width: referenceCell.width * sheet.zoomScale,
                  height: referenceCell.height * sheet.zoomScale),
           CGSize(width: 192, height: 40), "same cell displays192x40 at explicit2x")
      size(sheet.canvas.bounds.size, expected, "sheet explicit zoom does not alter base scale")
      size(sheet.contentSize, CGSize(width: expected.width * 2, height: expected.height * 2),
           "sheet explicit zoom applied once")
      sheet.bounds.size = CGSize(width: 844, height: 390)
      sheet.layoutSubviews()
      equal(sheet.zoomScale, 2, "rotation does not override explicit sheet zoom")
      size(sheet.canvas.bounds.size, expected, "sheet cell size independent of viewport width")
      sheet.layoutSubviews()
      equal(sheet.zoomScale, 2, "ordinary relayout does not override explicit zoom")
      check(sheet.contentSize.width.isFinite && sheet.contentSize.height.isFinite,
            "very large sheet scroll extent stays finite")
    }

    let sheet = CanvasLayoutHarness(document: CGSize(width: 100000, height: 150000),
                                    viewport: CGSize(width: 320, height: 600), spreadsheet: true)
    sheet.layoutSubviews()
    check(sheet.contentSize.width > 320 && sheet.contentSize.height > 600,
          "sheet supports horizontal and vertical pan")
    sheet.setZoom(2)
    sheet.scrollToTwips(x: 48000, y: 80000, animated: false)
    point(sheet.contentOffset, CGPoint(x: 6400, y: 32000.0 / 3),
          "goToCell uses document scale and preserves pan reachability")
    equal(sheet.zoomScale, 2, "goToCell does not reset explicit sheet zoom")
    let selected = CGRect(x: 48000, y: 80000, width: 1200, height: 480)
    let selectedCanvas = sheet.canvasGeometry.canvasRect(fromTwips: selected)
    rectangle(selectedCanvas, CGRect(x: 3200, y: 16000.0 / 3, width: 80, height: 32),
              "cell selection and tile geometry share readable scale")
    rectangle(sheet.canvasGeometry.twipsRect(fromCanvas: selectedCanvas), selected,
              "selected sheet rectangle roundtrips to native twips")
    let viewportTap = CGPoint(x: 40, y: 24)
    let localTap = CGPoint(x: (viewportTap.x + sheet.contentOffset.x) / sheet.zoomScale,
                           y: (viewportTap.y + sheet.contentOffset.y) / sheet.zoomScale)
    if let hit = sheet.canvasGeometry.twipsPoint(fromCanvas: localTap) {
      equal(hit.x, 48300, "panned/zoomed sheet tap maps x to same cell")
      equal(hit.y, 80180, "panned/zoomed sheet tap maps y to same cell")
    } else {
      check(false, "panned visible sheet cell must be hittable")
    }
    sheet.setZoom(0.5)
    sheet.layoutSubviews()
    equal(sheet.zoomScale, 0.5, "pinch-out remains available below opening scale")
    equal(sheet.canvasGeometry.canvasRect(fromTwips:
      CGRect(x: 0, y: 0, width: 220, height: 220)).height * sheet.zoomScale,
      22 / 3, "user-controlled zoom scales cell text")

    // Mirror Summary -> Data 2026 -> Summary navigation using deliberately different
    // synthetic extents, so a sheet-wide fit cannot pass as a stable opening scale.
    sheet.setZoom(1)
    for (part, document) in [(0, CGSize(width: 20000, height: 15000)),
                             (1, CGSize(width: 2000000, height: 4000000)),
                             (0, CGSize(width: 20000, height: 15000))] {
      sheet.contentOffset = CGPoint(x: 45, y: 90)
      sheet.setPart(part, info: NFVLibreOfficeDocumentInfo(
        widthTwips: Int64(document.width), heightTwips: Int64(document.height)))
      sheet.layoutSubviews()
      equal(sheet.zoomScale, 1, "default worksheet switch keeps reading100%")
      point(sheet.contentOffset, .zero, "worksheet switch opens at its origin")
      equal(sheet.canvasGeometry.canvasRect(fromTwips:
        CGRect(x: 0, y: 0, width: 220, height: 220)).height,
        44 / 3, "Summary/Data2026 default text size does not depend on sheet width")
    }

    // NitroFileViewer configures initialZoom before initialWorksheet. Preserve an
    // explicit zoom on both the startup setPart and later worksheet transitions.
    let configuredSheet = CanvasLayoutHarness(document: CGSize(width: 28800, height: 15000),
                                              viewport: CGSize(width: 320, height: 600),
                                              spreadsheet: true)
    configuredSheet.setZoom(2)
    for part in [1, 0] {
      configuredSheet.contentOffset = CGPoint(x: 60, y: 100)
      configuredSheet.setPart(part, info:
        NFVLibreOfficeDocumentInfo(widthTwips: part == 1 ? 288000 : 28800, heightTwips: 15000))
      configuredSheet.layoutSubviews()
      equal(configuredSheet.zoomScale, 2, "initialZoom2 survives initial/subsequent worksheet selection")
      point(configuredSheet.contentOffset, .zero, "zoom-preserving sheet switch resets offset only")
      let cell = configuredSheet.canvasGeometry.canvasRect(fromTwips:
        CGRect(x: 0, y: 0, width: 1440, height: 300))
      size(CGSize(width: cell.width * configuredSheet.zoomScale,
                  height: cell.height * configuredSheet.zoomScale),
           CGSize(width: 192, height: 40), "worksheet switch keeps explicit cell magnification")
      configuredSheet.bounds.size = CGSize(width: 844, height: 390)
      configuredSheet.layoutSubviews()
      equal(configuredSheet.zoomScale, 2, "post-switch relayout keeps initialZoom2")
    }
    print("Canvas geometry: \(assertions) assertions, \(failures) failures")
    if failures > 0 { exit(1) }
  }
}
