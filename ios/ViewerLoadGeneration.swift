import Foundation

/// Issues monotonically increasing ownership tokens for viewer loads.
///
/// Scheduling a replacement invalidates the active load immediately, before
/// main-thread teardown runs. Only the newest queued token can start, and every
/// asynchronous result must still own that token before touching viewer state.
final class ViewerLoadGeneration {
  private let lock = NSLock()
  private var value = 0

  @discardableResult
  func schedule() -> Int {
    lock.lock()
    defer { lock.unlock() }
    value += 1
    return value
  }

  @discardableResult
  func invalidate() -> Int {
    schedule()
  }

  func current() -> Int {
    lock.lock()
    defer { lock.unlock() }
    return value
  }

  func isCurrent(_ expected: Int) -> Bool {
    lock.lock()
    defer { lock.unlock() }
    return value == expected
  }
}

/** Final queued failure ownership; a load failure without a provider keeps its existing path. */
func viewerFailureMatchesRenderer(
  _ expected: AnyObject?, current: AnyObject?,
  sessionId: String, activeSessionId: String?
) -> Bool {
  guard let expected else { return true }
  return expected === current && sessionId == activeSessionId
}
