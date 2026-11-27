import CoreGraphics

/// Document dimensions are validated by the renderer session before view creation.
/// Viewport padding belongs outside this uniformly scaled document coordinate space.
struct NitroLibreOfficeCanvasGeometry {
  // At 100% sheet reading, use 96 logical view units/inch rather than fitting
  // the whole sheet: 11pt text is 14.67 view points and a 24pt row is 32 points.
  static let spreadsheetReadingPointsPerTwip: CGFloat = 96.0 / 1440.0

  let pointsPerTwip: CGFloat
  let size: CGSize

  init(documentSize: CGSize, canvasWidth: CGFloat) {
    pointsPerTwip = canvasWidth / documentSize.width
    size = CGSize(width: canvasWidth, height: documentSize.height * pointsPerTwip)
  }

  func displayedSize(at zoomScale: CGFloat) -> CGSize {
    CGSize(width: size.width * zoomScale, height: size.height * zoomScale)
  }

  func canvasPoint(fromTwips point: CGPoint) -> CGPoint {
    CGPoint(x: point.x * pointsPerTwip, y: point.y * pointsPerTwip)
  }

  func canvasRect(fromTwips rectangle: CGRect) -> CGRect {
    CGRect(
      origin: canvasPoint(fromTwips: rectangle.origin),
      size: CGSize(
        width: rectangle.width * pointsPerTwip,
        height: rectangle.height * pointsPerTwip
      )
    )
  }

  func twipsRect(fromCanvas rectangle: CGRect) -> CGRect {
    CGRect(
      x: rectangle.minX / pointsPerTwip,
      y: rectangle.minY / pointsPerTwip,
      width: rectangle.width / pointsPerTwip,
      height: rectangle.height / pointsPerTwip
    )
  }

  func twipsPoint(fromCanvas point: CGPoint) -> CGPoint? {
    guard CGRect(origin: .zero, size: size).contains(point) else { return nil }
    return CGPoint(x: point.x / pointsPerTwip, y: point.y / pointsPerTwip)
  }
}
