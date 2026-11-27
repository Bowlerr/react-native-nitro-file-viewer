import UIKit

/// Content that is attached before its first visible pixels exist.
protocol NitroDeferredRevealContent: AnyObject {
  /// Calls `ready` once, on main, when the visible content has painted (or has
  /// visibly failed). It is never called after the content is closed.
  func whenVisibleContentReady(_ ready: @escaping () -> Void)
}

final class NitroViewerContainerView: UIView {
  /// A cover is never fully opaque, so the compositor keeps compositing (and
  /// requesting tiles for) the content beneath it. 1% bleed is not visible.
  static let coverOpacity: CGFloat = 0.99
  /// Upper bound on how long outgoing content may cover unpainted content.
  private static let revealTimeout: TimeInterval = 2
  private weak var contentView: UIView?
  /// The previous content, kept above deferred content until that content paints.
  private var revealCover: UIView?
  private var revealRevision = 0
  /// The text of the message currently shown, if the content is a message.
  private(set) var displayedMessage: String?

  override init(frame: CGRect) {
    super.init(frame: frame)
    backgroundColor = .systemBackground
    clipsToBounds = true
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  func show(_ child: UIView) {
    revealRevision += 1
    let revision = revealRevision
    let outgoing = revealCover ?? contentView
    let unrevealed = revealCover == nil ? nil : contentView
    revealCover = nil
    contentView = nil
    displayedMessage = nil
    unrevealed?.removeFromSuperview()
    child.frame = bounds
    child.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    contentView = child
    guard let deferred = child as? NitroDeferredRevealContent,
          let outgoing, outgoing.superview === self else {
      outgoing?.removeFromSuperview()
      addSubview(child)
      return
    }
    // Keep what is on screen until the new content has painted its visible
    // region. The cover is visual only: touches and accessibility go to `child`.
    insertSubview(child, belowSubview: outgoing)
    outgoing.alpha = min(outgoing.alpha, Self.coverOpacity)
    outgoing.isUserInteractionEnabled = false
    outgoing.accessibilityElementsHidden = true
    revealCover = outgoing
    deferred.whenVisibleContentReady { [weak self] in self?.endReveal(revision) }
    DispatchQueue.main.asyncAfter(deadline: .now() + Self.revealTimeout) { [weak self] in
      self?.endReveal(revision)
    }
  }

  func showMessage(_ message: String) {
    let label = UILabel()
    label.text = message
    label.textAlignment = .center
    label.numberOfLines = 0
    label.textColor = .secondaryLabel
    label.font = .preferredFont(forTextStyle: .body)
    label.accessibilityTraits = .staticText

    let wrapper = UIView(frame: bounds)
    // Same color as the container; opaque so it can also cover unpainted content.
    wrapper.backgroundColor = .systemBackground
    label.translatesAutoresizingMaskIntoConstraints = false
    wrapper.addSubview(label)
    NSLayoutConstraint.activate([
      label.leadingAnchor.constraint(greaterThanOrEqualTo: wrapper.leadingAnchor, constant: 24),
      label.trailingAnchor.constraint(lessThanOrEqualTo: wrapper.trailingAnchor, constant: -24),
      label.centerXAnchor.constraint(equalTo: wrapper.centerXAnchor),
      label.centerYAnchor.constraint(equalTo: wrapper.centerYAnchor),
    ])
    show(wrapper)
    displayedMessage = message
  }

  func removeContent() {
    revealRevision += 1
    let cover = revealCover
    let content = contentView
    revealCover = nil
    contentView = nil
    displayedMessage = nil
    cover?.removeFromSuperview()
    content?.removeFromSuperview()
  }

  // A renderer can detach its own view (session close). Never leave outgoing
  // content covering an otherwise empty container.
  override func willRemoveSubview(_ subview: UIView) {
    super.willRemoveSubview(subview)
    guard subview === contentView, let cover = revealCover else { return }
    revealRevision += 1
    revealCover = nil
    cover.isHidden = true
    DispatchQueue.main.async { cover.removeFromSuperview() }
  }

  private func endReveal(_ revision: Int) {
    guard revision == revealRevision, let cover = revealCover else { return }
    revealCover = nil
    cover.removeFromSuperview()
  }
}
