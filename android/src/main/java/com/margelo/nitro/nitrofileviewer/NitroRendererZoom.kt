package com.margelo.nitro.nitrofileviewer

/** Additive opt-in; original session and seven-lambda events ABI is unchanged. */
interface NitroZoomableRendererSession : NitroRendererSession {
  val zoomState: NitroRendererZoomState
  fun zoomIn()
  fun zoomOut()
  fun resetZoom()
  fun setZoomChangeListener(listener: ((NitroRendererZoomState) -> Unit)?)
}

/** Applied renderer scale shared by gestures and native relative commands. */
data class NitroRendererZoomState(
  val scale: Double,
  val minimum: Double,
  val maximum: Double,
  val resetsToFit: Boolean = false
) {
  val canZoomOut: Boolean get() = scale > minimum + 0.0001
  val canZoomIn: Boolean get() = scale < maximum - 0.0001
}

internal fun adjacentNativeZoom(state: NitroRendererZoomState, direction: Int): Double {
  val stops = doubleArrayOf(0.1, 0.125, 0.167, 0.2, 0.25, 0.333, 0.5, 0.667, 0.75,
    1.0, 1.25, 1.5, 2.0, 3.0, 4.0, 6.0, 8.0, 12.0, 16.0)
  return if (direction > 0) {
    minOf(state.maximum, stops.firstOrNull { it > state.scale + 0.0001 } ?: state.maximum)
  } else {
    maxOf(state.minimum, stops.lastOrNull { it < state.scale - 0.0001 } ?: state.minimum)
  }
}
