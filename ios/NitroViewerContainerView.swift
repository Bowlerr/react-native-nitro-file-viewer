import UIKit

final class NitroViewerContainerView: UIView {
  private weak var contentView: UIView?

  override init(frame: CGRect) {
    super.init(frame: frame)
    backgroundColor = .systemBackground
    clipsToBounds = true
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  func show(_ child: UIView) {
    contentView?.removeFromSuperview()
    child.frame = bounds
    child.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    addSubview(child)
    contentView = child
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
    label.translatesAutoresizingMaskIntoConstraints = false
    wrapper.addSubview(label)
    NSLayoutConstraint.activate([
      label.leadingAnchor.constraint(greaterThanOrEqualTo: wrapper.leadingAnchor, constant: 24),
      label.trailingAnchor.constraint(lessThanOrEqualTo: wrapper.trailingAnchor, constant: -24),
      label.centerXAnchor.constraint(equalTo: wrapper.centerXAnchor),
      label.centerYAnchor.constraint(equalTo: wrapper.centerYAnchor),
    ])
    show(wrapper)
  }

  func removeContent() {
    contentView?.removeFromSuperview()
    contentView = nil
  }
}
