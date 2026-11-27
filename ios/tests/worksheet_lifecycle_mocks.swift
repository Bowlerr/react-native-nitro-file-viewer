import Foundation
import CoreGraphics
// Controlled UI/font/menu values only: no UIKit touch, focus, layout or engine proof.
struct UIEdgeInsets { var top: CGFloat = 0; var left: CGFloat = 0; var bottom: CGFloat = 0; var right: CGFloat = 0; static let zero = UIEdgeInsets() }
struct Font { var lineHeight: CGFloat = 17 }
struct UITraitCollection { var displayScale: CGFloat = 1 }
struct Screen { var scale: CGFloat = 1 }
struct Window { var screen = Screen() }
class UIView {
  var frame = CGRect.zero
  var bounds: CGRect { get { CGRect(origin: .zero, size: frame.size) } set { frame = newValue } }
  var safeAreaInsets = UIEdgeInsets.zero
  var traitCollection = UITraitCollection()
  var window: Window?
  enum Direction { case leftToRight, rightToLeft }
  var effectiveUserInterfaceLayoutDirection = Direction.leftToRight
  var isHidden = false, accessibilityElementsHidden = false
  var accessibilityHint: String?, accessibilityValue: String?
  var removeCount = 0, layoutRequests = 0
  var interactions: [UIContextMenuInteraction] = []
  var gestureStates = [true, false, true]
  func layoutSubviews() {}
  func setNeedsLayout() { layoutRequests += 1 }
  func removeFromSuperview() { removeCount += 1 }
  func addInteraction(_ i: UIContextMenuInteraction) { interactions.append(i) }
  func removeInteraction(_ i: UIContextMenuInteraction) { interactions.removeAll { $0 === i } }
}
class UICollectionViewFlowLayout {
  var sectionInset = UIEdgeInsets.zero
  func invalidateLayout() {}
}
enum Position { case centeredHorizontally }
class UICollectionView: UIView {
  var collectionViewLayout = UICollectionViewFlowLayout()
  var dataSource: AnyObject?, delegate: AnyObject?
  func reloadData() {}
  func layoutIfNeeded() {}
  func reloadItems(at: [IndexPath]) {}
  func scrollToItem(at: IndexPath, at position: Position, animated: Bool) {}
}
enum ControlState { case normal }
enum UIImage { struct SymbolConfiguration { enum Weight { case regular }; init(pointSize: CGFloat, weight: Weight) {} } }
class UIButton: UIView {
  var menu: UIMenu?
  func setPreferredSymbolConfiguration(_ c: UIImage.SymbolConfiguration, forImageIn state: ControlState) {}
}
class UIMenuElement {}
class UIMenu: UIMenuElement {
  var title: String; var children: [UIMenuElement]
  init(title: String, children: [UIMenuElement]) { self.title = title; self.children = children }
}
class UIAction: UIMenuElement {
  enum State { case on, off }
  let handler: (UIAction) -> Void
  init(title: String, state: State, handler: @escaping (UIAction) -> Void) { self.handler = handler }
  func invoke() { handler(self) }
}
class UIDeferredMenuElement: UIMenuElement {
  let provider: (@escaping ([UIMenuElement]) -> Void) -> Void
  init(_ p: @escaping (@escaping ([UIMenuElement]) -> Void) -> Void) { provider = p }
  static func uncached(_ p: @escaping (@escaping ([UIMenuElement]) -> Void) -> Void) -> UIDeferredMenuElement { UIDeferredMenuElement(p) }
  func resolve() -> [UIMenuElement] { var result: [UIMenuElement] = []; provider { result = $0 }; return result }
}
class UIContextMenuInteraction { weak var delegate: AnyObject?; init(delegate: AnyObject) { self.delegate = delegate } }
class UIContextMenuConfiguration {
  let provider: ([Int]) -> UIMenu?
  init(identifier: String?, previewProvider: (() -> Void)?, actionProvider: @escaping ([Int]) -> UIMenu?) { provider = actionProvider }
}
enum UIAccessibility { static let isReduceMotionEnabled = true }
func shouldAnimateNativeDocumentNavigation(reduceMotionEnabled: Bool) -> Bool { !reduceMotionEnabled }
extension IndexPath { init(item: Int, section: Int) { self.init(indexes: [section, item]) }; var item: Int { self[1] } }
