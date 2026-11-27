var assertions = 0, failures = 0
func check(_ value: Bool, _ message: String) { assertions += 1; if !value { failures += 1; print("FAIL: " + message) } }
let owner = Probe()
owner.bounds = CGRect(x: 0, y: 0, width: 0.4, height: 0.4)
owner.tiledView.accessibilityHint = "Original document hint."
owner.parts = (0..<33).map { NitroLibreOfficePartDescriptor(enginePart: $0, name: "Sheet \($0)", visible: true, rightToLeft: false, masterPageCount: 0, mode: 0) }
owner.installRoot()
owner.layoutSubviews()
let interaction = owner.documentMenuInteraction!
let oldHint = "Original document hint."
let gestures = owner.tiledView.gestureStates
let configuration = owner.contextMenuInteraction(interaction, configurationForMenuAtLocation: .zero)!
let root = owner.worksheetPickerButton.menu!
let nested = (owner.worksheetMenuElements()[0] as! UIMenu).children[0] as! UIDeferredMenuElement
let staleAction = owner.worksheetMenuElements(in: 0..<1)[0] as! UIAction
owner.close()
check(owner.tiledView.interactions.isEmpty, "close removes only owned interaction")
check(owner.tiledView.accessibilityHint == oldHint, "close restores previous hint")
owner.layoutSubviews()
check(owner.tiledView.interactions.isEmpty, "pending layout cannot reinstall interaction")
check(owner.tiledView.accessibilityHint == oldHint, "postclose layout cannot rewrite hint")
check(owner.contextMenuInteraction(interaction, configurationForMenuAtLocation: .zero) == nil, "held delegate is terminal")
check(configuration.provider([]) == nil, "cached configuration provider terminal")
check((root.children[0] as! UIDeferredMenuElement).resolve().isEmpty, "cached root provider terminal")
check(nested.resolve().isEmpty, "cached nested provider terminal")
check(owner.worksheetMenuElements().isEmpty, "direct lazy menu terminal")
var selections = 0
owner.onWorksheetSelected = { _ in selections += 1 }
staleAction.invoke()
owner.collectionView(owner.collectionView, didSelectItemAt: IndexPath(item: 0, section: 0))
check(selections == 0, "stale menu/tab actions cannot select after close")
owner.setParts([NitroLibreOfficePartDescriptor(enginePart: 7, name: "Late", visible: true, rightToLeft: false, masterPageCount: 0, mode: 0)])
owner.setSelectedPart(7)
check(owner.parts.isEmpty && owner.selectedPart == 0, "late metadata and selection ignored")
owner.close()
check(owner.removeCount == 1 && owner.tiledView.interactions.isEmpty, "terminal close is idempotent")
check(owner.tiledView.gestureStates == gestures, "other gestures unchanged")
if CommandLine.arguments.last != "before" {
  for size in [CGSize(width: 39, height: 120), CGSize(width: 120, height: 39)] {
    let f = NitroLibreOfficeWorksheetTabLayout.frames(fonts: (Font(), Font()), bounds: CGRect(origin: .zero, size: size), safeAreaInsets: .zero, rightToLeft: false, hasParts: true, displayScale: 2)
    check(f.mode.showsPicker && !f.picker.isEmpty && f.document.width > 0 && f.document.height > 0, "persistent tiny navigation \(size)")
    check(f.document.intersection(f.picker).isEmpty, "tiny body/button do not overlap")
  }
}
print("Exact worksheet lifecycle/2 tiny geometry assertions=\(assertions) failures=\(failures)")
print("Actual production method bodies; controlled UI/font/menu doubles, NOT UIKit")
if failures > 0 { exit(1) }
