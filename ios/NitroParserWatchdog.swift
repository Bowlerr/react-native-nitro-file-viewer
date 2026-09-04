import Foundation

/// A replaceable, session-aware deadline used to recover the viewer UI when
/// an in-process parser stops returning. Cancelling a DispatchWorkItem alone
/// does not guarantee that its closure will not run, so every scheduled item
/// must atomically claim its private token before invoking the timeout handler.
final class NitroParserWatchdog {
  private let queue: DispatchQueue
  private let lock = NSLock()
  private var pending: DispatchWorkItem?
  private var pendingSessionId = ""
  private var pendingToken: UUID?

  init(queue: DispatchQueue = .main) {
    self.queue = queue
  }

  deinit {
    cancel()
  }

  func arm(
    sessionId: String,
    maximumMilliseconds: Double,
    onTimeout: @escaping () -> Void
  ) {
    let token = UUID()
    let delaySeconds = min(max(maximumMilliseconds / 1_000, 0.001), 86_400)
    let item = DispatchWorkItem { [weak self] in
      guard self?.claim(token: token) == true else { return }
      onTimeout()
    }

    withLock {
      pending?.cancel()
      pending = item
      pendingSessionId = sessionId
      pendingToken = token
    }
    queue.asyncAfter(deadline: .now() + delaySeconds, execute: item)
  }

  func cancel(sessionId: String? = nil) {
    withLock {
      if let sessionId, sessionId != pendingSessionId { return }
      pending?.cancel()
      pending = nil
      pendingSessionId = ""
      pendingToken = nil
    }
  }

  private func claim(token: UUID) -> Bool {
    withLock {
      guard token == pendingToken else { return false }
      pending = nil
      pendingSessionId = ""
      pendingToken = nil
      return true
    }
  }

  private func withLock<T>(_ body: () -> T) -> T {
    lock.lock()
    defer { lock.unlock() }
    return body()
  }
}
