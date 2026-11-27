import Foundation

/// Additive opt-in. Existing provider/session event ABIs stay intact.
public protocol NitroZoomableRendererSession: NitroRendererSession {
  var zoomState: NitroRendererZoomState { get }
  func zoomIn() throws
  func zoomOut() throws
  func resetZoom() throws
  func setZoomChangeListener(_ listener: ((NitroRendererZoomState) -> Void)?)
}

/// Applied renderer scale; relative commands and gestures share this state.
public struct NitroRendererZoomState {
  public let scale: Double
  public let minimum: Double
  public let maximum: Double
  public let resetsToFit: Bool

  public init(scale: Double, minimum: Double, maximum: Double, resetsToFit: Bool = false) {
    self.scale = scale
    self.minimum = minimum
    self.maximum = maximum
    self.resetsToFit = resetsToFit
  }

  public var canZoomOut: Bool { scale > minimum + 0.0001 }
  public var canZoomIn: Bool { scale < maximum - 0.0001 }
}

func adjacentNativeZoom(_ state: NitroRendererZoomState, direction: Int) -> Double {
  let stops = [0.1, 0.125, 0.167, 0.2, 0.25, 0.333, 0.5, 0.667, 0.75,
               1, 1.25, 1.5, 2, 3, 4, 6, 8, 12, 16]
  if direction > 0 {
    return min(state.maximum, stops.first { $0 > state.scale + 0.0001 } ?? state.maximum)
  }
  return max(state.minimum, stops.last { $0 < state.scale - 0.0001 } ?? state.minimum)
}
