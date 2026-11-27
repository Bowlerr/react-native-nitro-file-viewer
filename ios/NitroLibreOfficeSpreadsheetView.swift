import UIKit

enum NitroLibreOfficeWorksheetTabLayout {
  typealias Fonts = (normal: UIFont, selected: UIFont)

  static let horizontalInset: CGFloat = 14
  static let verticalInset: CGFloat = 6
  static let sectionInset: CGFloat = 4

  static func fonts(compatibleWith traits: UITraitCollection) -> Fonts {
    let normal = UIFont.preferredFont(forTextStyle: .subheadline, compatibleWith: traits)
    let descriptor = normal.fontDescriptor.withSymbolicTraits(
      normal.fontDescriptor.symbolicTraits.union(.traitBold)
    )
    let selected = descriptor.map { UIFont(descriptor: $0, size: normal.pointSize) }
      ?? UIFont.boldSystemFont(ofSize: normal.pointSize)
    return (normal, selected)
  }

  static func rowHeight(fonts: Fonts) -> CGFloat {
    max(44, ceil(max(fonts.normal.lineHeight, fonts.selected.lineHeight)) + 2 * verticalInset)
  }

  static let pickerSide: CGFloat = 40

  struct Frames: Equatable {
    enum Mode {
      case hidden, tabs, pickerSide, pickerBottom, documentMenu

      var showsPicker: Bool {
        self == .pickerSide || self == .pickerBottom
      }
    }

    let mode: Mode
    let document: CGRect
    let tabs: CGRect
    let picker: CGRect
  }

  static func frames(
    fonts: Fonts,
    bounds: CGRect,
    safeAreaInsets: UIEdgeInsets,
    rightToLeft: Bool,
    hasParts: Bool,
    displayScale: CGFloat = 1
  ) -> Frames {
    // Clamp physical insets once, at the boundary that owns the host allocation.
    let left = min(bounds.width, max(0, safeAreaInsets.left))
    let right = min(bounds.width - left, max(0, safeAreaInsets.right))
    let top = min(bounds.height, max(0, safeAreaInsets.top))
    let bottom = min(bounds.height - top, max(0, safeAreaInsets.bottom))
    let usable = CGRect(
      x: bounds.minX + left, y: bounds.minY + top,
      width: bounds.width - left - right, height: bounds.height - top - bottom
    )
    let hidden = Frames(mode: .hidden, document: usable, tabs: .zero, picker: .zero)
    guard hasParts, usable.width > 0, usable.height > 0 else { return hidden }

    let stripHeight = rowHeight(fonts: fonts) + 2 * sectionInset
    // Keep a positive document height; an exactly full-height tab row must collapse.
    if usable.width >= 88 + 2 * sectionInset && usable.height > stripHeight {
      return Frames(
        mode: .tabs,
        document: CGRect(
          x: usable.minX, y: usable.minY,
          width: usable.width, height: usable.height - stripHeight
        ),
        tabs: CGRect(
          x: usable.minX, y: usable.maxY - stripHeight,
          width: usable.width, height: stripHeight
        ),
        picker: .zero
      )
    }

    // Use wholly contained physical pixels for distinct, nonoverlapping hit regions.
    // Unattached views can have an unspecified scale; use a conservative 1x budget then.
    let scale = max(1, displayScale)
    let minPixelX = ceil(usable.minX * scale)
    let maxPixelX = floor(usable.maxX * scale)
    let minPixelY = ceil(usable.minY * scale)
    let maxPixelY = floor(usable.maxY * scale)
    let columns = max(0, maxPixelX - minPixelX)
    let rows = max(0, maxPixelY - minPixelY)
    let side = usable.width >= usable.height
    let longPixels = side ? columns : rows
    let shortPixels = side ? rows : columns
    guard longPixels >= 2, shortPixels >= 1 else {
      // Keep the document; a native context menu shares its surface without an overlay.
      return Frames(mode: .documentMenu, document: usable, tabs: .zero, picker: .zero)
    }

    // At most40pt for the button and at least half the long axis for the document.
    let buttonLongPixels = min(floor(pickerSide * scale), floor(longPixels / 2))
    let buttonShortPixels = min(floor(pickerSide * scale), shortPixels)
    let buttonLong = buttonLongPixels / scale
    let buttonShort = buttonShortPixels / scale
    if side {
      let pickerX = (rightToLeft ? maxPixelX - buttonLongPixels : minPixelX) / scale
      let pickerY = (minPixelY + floor((rows - buttonShortPixels) / 2)) / scale
      let documentX = rightToLeft ? usable.minX : pickerX + buttonLong
      let documentRight = rightToLeft ? pickerX : usable.maxX
      return Frames(
        mode: .pickerSide,
        document: CGRect(
          x: documentX, y: usable.minY,
          width: documentRight - documentX, height: usable.height
        ),
        tabs: .zero,
        picker: CGRect(
          x: pickerX, y: pickerY, width: buttonLong, height: buttonShort
        )
      )
    }

    let pickerX = (rightToLeft ? maxPixelX - buttonShortPixels : minPixelX) / scale
    let pickerY = (maxPixelY - buttonLongPixels) / scale
    return Frames(
      mode: .pickerBottom,
      document: CGRect(
        x: usable.minX, y: usable.minY,
        width: usable.width, height: pickerY - usable.minY
      ),
      tabs: .zero,
      picker: CGRect(x: pickerX, y: pickerY, width: buttonShort, height: buttonLong)
    )
  }

  static func itemSize(name: String, fonts: Fonts, availableWidth: CGFloat) -> CGSize {
    let measured = max(
      (name as NSString).size(withAttributes: [.font: fonts.normal]).width,
      (name as NSString).size(withAttributes: [.font: fonts.selected]).width
    )
    // A very narrow host can scroll a minimally padded item; never make its label width negative.
    let maximumWidth = max(2 * horizontalInset + 1, min(320, availableWidth))
    let minimumWidth = min(88, maximumWidth)
    return CGSize(
      width: min(maximumWidth, max(minimumWidth, ceil(measured) + 2 * horizontalInset)),
      height: rowHeight(fonts: fonts)
    )
  }
}

private final class NitroLibreOfficeWorksheetTabCell: UICollectionViewCell {
  static let reuseIdentifier = "NitroLibreOfficeWorksheetTabCell"

  let label = UILabel()

  override init(frame: CGRect) {
    super.init(frame: frame)
    label.font = NitroLibreOfficeWorksheetTabLayout.fonts(compatibleWith: traitCollection).normal
    // The owner applies the scaled font and collection geometry in the same layout pass.
    label.adjustsFontForContentSizeCategory = false
    label.lineBreakMode = .byTruncatingTail
    label.numberOfLines = 1
    label.textAlignment = .center
    label.translatesAutoresizingMaskIntoConstraints = false
    contentView.addSubview(label)
    NSLayoutConstraint.activate([
      label.leadingAnchor.constraint(
        equalTo: contentView.leadingAnchor,
        constant: NitroLibreOfficeWorksheetTabLayout.horizontalInset
      ),
      label.trailingAnchor.constraint(
        equalTo: contentView.trailingAnchor,
        constant: -NitroLibreOfficeWorksheetTabLayout.horizontalInset
      ),
      label.topAnchor.constraint(
        equalTo: contentView.topAnchor,
        constant: NitroLibreOfficeWorksheetTabLayout.verticalInset
      ),
      label.bottomAnchor.constraint(
        equalTo: contentView.bottomAnchor,
        constant: -NitroLibreOfficeWorksheetTabLayout.verticalInset
      ),
    ])
    contentView.layer.cornerRadius = 6
    isAccessibilityElement = true
    showsLargeContentViewer = true
    addInteraction(UILargeContentViewerInteraction())
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  func update(
    name: String,
    position: Int,
    count: Int,
    selected: Bool,
    fonts: NitroLibreOfficeWorksheetTabLayout.Fonts
  ) {
    label.text = name
    label.font = selected ? fonts.selected : fonts.normal
    largeContentTitle = name
    label.textColor = selected ? .white : .label
    contentView.backgroundColor = selected ? .systemBlue : .clear
    accessibilityLabel = "\(name), worksheet \(position + 1) of \(count)"
    accessibilityValue = selected ? "Selected" : nil
    accessibilityTraits = selected ? [.button, .selected] : .button
  }
}

/**
 * Native, virtualized worksheet chrome around the tiled spreadsheet viewport.
 * Worksheet names are injected after the bounded worker-side metadata scan, so
 * UICollectionView never performs LibreOfficeKit I/O on UIKit's main thread.
 */
final class NitroLibreOfficeSpreadsheetView: UIView,
  UICollectionViewDataSource,
  UICollectionViewDelegateFlowLayout, UIContextMenuInteractionDelegate {
  var onWorksheetSelected: ((Int) -> Void)?

  let tiledView: NitroLibreOfficeTiledDocumentView
  private let collectionView: UICollectionView
  private var parts: [NitroLibreOfficePartDescriptor]
  private var selectedPart: Int
  private var partNames: [Int: String] = [:]
  private var tabFonts: NitroLibreOfficeWorksheetTabLayout.Fonts
  private let worksheetPickerButton = UIButton(type: .system)
  private var tabMode = NitroLibreOfficeWorksheetTabLayout.Frames.Mode.hidden
  private var tabsVisible: Bool { tabMode == .tabs }
  private var needsTabReload = true
  private var documentMenuInteraction: UIContextMenuInteraction?
  private var savedDocumentAccessibilityHint: String?
  private var closed = false
  private var isCurrent: Bool { !closed && tiledView.isCurrentLoad }
  private static let blankCellReuseIdentifier = "NitroLibreOfficeBlankWorksheetCell"

  init(
    tiledView: NitroLibreOfficeTiledDocumentView,
    partCount: Int,
    selectedPart: Int
  ) {
    self.tiledView = tiledView
    self.selectedPart = min(max(0, selectedPart), max(0, partCount - 1))
    // Visibility and names are authoritative only after the worker metadata scan.
    parts = []

    let layout = UICollectionViewFlowLayout()
    layout.scrollDirection = .horizontal
    layout.minimumLineSpacing = 2
    layout.sectionInset = UIEdgeInsets(
      top: NitroLibreOfficeWorksheetTabLayout.sectionInset,
      left: NitroLibreOfficeWorksheetTabLayout.sectionInset,
      bottom: NitroLibreOfficeWorksheetTabLayout.sectionInset,
      right: NitroLibreOfficeWorksheetTabLayout.sectionInset
    )
    let tabs = UICollectionView(frame: .zero, collectionViewLayout: layout)
    collectionView = tabs
    tabFonts = NitroLibreOfficeWorksheetTabLayout.fonts(compatibleWith: tabs.traitCollection)
    super.init(frame: .zero)

    backgroundColor = .systemBackground
    collectionView.backgroundColor = .secondarySystemBackground
    collectionView.dataSource = self
    collectionView.delegate = self
    collectionView.register(
      NitroLibreOfficeWorksheetTabCell.self,
      forCellWithReuseIdentifier: NitroLibreOfficeWorksheetTabCell.reuseIdentifier
    )
    collectionView.register(
      UICollectionViewCell.self,
      forCellWithReuseIdentifier: Self.blankCellReuseIdentifier
    )
    collectionView.accessibilityLabel = "Worksheets"
    // The wrapper budgets safe-area space explicitly; avoid frame-dependent automatic insets.
    collectionView.contentInsetAdjustmentBehavior = .never
    collectionView.isHidden = true
    collectionView.accessibilityElementsHidden = true
    worksheetPickerButton.setImage(
      UIImage(
        systemName: "list.bullet",
        withConfiguration: UIImage.SymbolConfiguration(pointSize: 20, weight: .regular)
      ),
      for: .normal
    )
    worksheetPickerButton.backgroundColor = .secondarySystemBackground
    worksheetPickerButton.layer.cornerRadius = 6
    worksheetPickerButton.clipsToBounds = true
    worksheetPickerButton.showsMenuAsPrimaryAction = true
    worksheetPickerButton.accessibilityLabel = "Worksheets"
    worksheetPickerButton.accessibilityHint = "Choose a worksheet"
    worksheetPickerButton.accessibilityIdentifier = "worksheet-picker"
    worksheetPickerButton.isHidden = true
    worksheetPickerButton.accessibilityElementsHidden = true
    // UIKit requests a fresh snapshot only when the menu is presented.
    worksheetPickerButton.menu = UIMenu(
      title: "Worksheets",
      children: [
        UIDeferredMenuElement.uncached { [weak self] completion in
          completion(self?.worksheetMenuElements() ?? [])
        },
      ]
    )
    updatePickerAccessibilityValue()
    addSubview(tiledView)
    addSubview(collectionView)
    addSubview(worksheetPickerButton)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func layoutSubviews() {
    guard isCurrent else { return }
    super.layoutSubviews()
    guard isCurrent else { return }
    let nextFonts = NitroLibreOfficeWorksheetTabLayout.fonts(
      compatibleWith: collectionView.traitCollection
    )
    let frames = NitroLibreOfficeWorksheetTabLayout.frames(
      fonts: nextFonts,
      bounds: bounds,
      safeAreaInsets: safeAreaInsets,
      rightToLeft: effectiveUserInterfaceLayoutDirection == .rightToLeft,
      hasParts: !parts.isEmpty,
      displayScale: window?.screen.scale ?? traitCollection.displayScale
    )
    let nextMode = frames.mode
    let rebuild = needsTabReload || tabMode != nextMode
      || collectionView.bounds.size != frames.tabs.size

    if rebuild {
      // Zero collection items BEFORE changing fonts, bounds or section insets.
      guard suspendTabs() else { return }
      tabFonts = nextFonts
      if let layout = collectionView.collectionViewLayout as? UICollectionViewFlowLayout {
        let inset = nextMode == .tabs ? NitroLibreOfficeWorksheetTabLayout.sectionInset : 0
        layout.sectionInset = UIEdgeInsets(top: inset, left: inset, bottom: inset, right: inset)
      }
    }

    guard isCurrent else { return }
    tiledView.frame = frames.document
    collectionView.frame = frames.tabs
    let pickerSizeChanged = worksheetPickerButton.bounds.size != frames.picker.size
    worksheetPickerButton.frame = frames.picker
    if pickerSizeChanged && nextMode.showsPicker {
      // Scale only the decorative icon; full worksheet text remains in the native menu.
      worksheetPickerButton.setPreferredSymbolConfiguration(
        UIImage.SymbolConfiguration(
          pointSize: min(20, min(frames.picker.width, frames.picker.height) / 2),
          weight: .regular
        ),
        forImageIn: .normal
      )
    }

    if rebuild {
      collectionView.collectionViewLayout.invalidateLayout()
      guard isCurrent else { return }
      collectionView.isHidden = nextMode != .tabs
      collectionView.accessibilityElementsHidden = nextMode != .tabs
      worksheetPickerButton.isHidden = !nextMode.showsPicker
      worksheetPickerButton.accessibilityElementsHidden = !nextMode.showsPicker
      guard isCurrent else { return }
      tabMode = nextMode
      needsTabReload = false
      if nextMode == .tabs {
        // Full-row geometry and cached fonts exist before restoring collection items.
        collectionView.reloadData()
        guard isCurrent else { return }
        collectionView.layoutIfNeeded()
        if isCurrent, let position = position(of: selectedPart) {
          collectionView.scrollToItem(
            at: IndexPath(item: position, section: 0),
            at: .centeredHorizontally,
            animated: false
          )
        }
      }
    }
    if isCurrent { updateDocumentMenuFallback(enabled: nextMode == .documentMenu) }
  }

  override func safeAreaInsetsDidChange() {
    guard isCurrent else { return }
    super.safeAreaInsetsDidChange()
    setNeedsLayout()
  }

  override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
    guard isCurrent else { return }
    super.traitCollectionDidChange(previousTraitCollection)
    guard previousTraitCollection?.preferredContentSizeCategory != traitCollection.preferredContentSizeCategory
      || previousTraitCollection?.legibilityWeight != traitCollection.legibilityWeight
      || previousTraitCollection?.displayScale != traitCollection.displayScale else { return }
    // Do not let FlowLayout ask for a newly scaled row against old bounds.
    needsTabReload = true
    setNeedsLayout()
  }

  private func suspendTabs() -> Bool {
    guard isCurrent else { return false }
    tabMode = .hidden
    collectionView.isHidden = true
    collectionView.accessibilityElementsHidden = true
    worksheetPickerButton.isHidden = true
    worksheetPickerButton.accessibilityElementsHidden = true
    collectionView.reloadData()
    return isCurrent
  }

  private func updateDocumentMenuFallback(enabled: Bool) {
    if enabled {
      guard isCurrent, documentMenuInteraction == nil else { return }
      // Do not enumerate or mutate document/host-owned gesture recognizers.
      savedDocumentAccessibilityHint = tiledView.accessibilityHint
      tiledView.accessibilityHint = [savedDocumentAccessibilityHint,
        "Worksheets available in the context menu."].compactMap { $0 }.joined(separator: " ")
      let interaction = UIContextMenuInteraction(delegate: self)
      tiledView.addInteraction(interaction)
      documentMenuInteraction = interaction
    } else if let interaction = documentMenuInteraction {
      tiledView.removeInteraction(interaction)
      documentMenuInteraction = nil
      tiledView.accessibilityHint = savedDocumentAccessibilityHint
      savedDocumentAccessibilityHint = nil
    }
  }

  func contextMenuInteraction(
    _: UIContextMenuInteraction,
    configurationForMenuAtLocation _: CGPoint
  ) -> UIContextMenuConfiguration? {
    guard isCurrent, tabMode == .documentMenu, !parts.isEmpty,
      tiledView.bounds.width > 0, tiledView.bounds.height > 0 else { return nil }
    return UIContextMenuConfiguration(identifier: nil, previewProvider: nil) { [weak self] _ in
      guard let self, self.isCurrent else { return nil }
      return self.worksheetPickerButton.menu
    }
  }

  private static let pickerPageSize = 32

  private func worksheetMenuElements(in requestedRange: Range<Int>? = nil) -> [UIMenuElement] {
    guard isCurrent else { return [] }
    // Read current filtered metadata and selection at each (possibly nested) presentation.
    let snapshot = parts
    let selectedPart = self.selectedPart
    let lower = min(requestedRange?.lowerBound ?? 0, snapshot.count)
    let upper = max(lower, min(requestedRange?.upperBound ?? snapshot.count, snapshot.count))
    let range = lower..<upper
    if range.count <= Self.pickerPageSize {
      return snapshot[range].map { part in
        UIAction(
          title: part.name,
          state: part.enginePart == selectedPart ? .on : .off
        ) { [weak self] _ in
          // Metadata may have changed while this system menu was open.
          guard let self, self.isCurrent, self.parts.contains(where: {
            $0.enginePart == part.enginePart
          }) else { return }
          self.onWorksheetSelected?(part.enginePart)
        }
      }
    }

    // A bounded hierarchy keeps every provider at <=32 elements for any sheet count.
    var span = Self.pickerPageSize
    while (range.count - 1) / span >= Self.pickerPageSize {
      span *= Self.pickerPageSize
    }
    return stride(from: lower, to: upper, by: span).map { start in
      let end = start + min(span, upper - start)
      return UIMenu(
        title: "Worksheets \(start + 1)–\(end)",
        children: [
          UIDeferredMenuElement.uncached { [weak self] completion in
            completion(self?.worksheetMenuElements(in: start..<end) ?? [])
          },
        ]
      )
    }
  }

  private func updatePickerAccessibilityValue() {
    guard isCurrent else { return }
    worksheetPickerButton.accessibilityValue = partNames[selectedPart]
  }

  func collectionView(_: UICollectionView, numberOfItemsInSection _: Int) -> Int {
    // UIKit's cached item count changes only with the main-thread model.
    !closed && tabsVisible ? parts.count : 0
  }

  func collectionView(
    _ collectionView: UICollectionView,
    cellForItemAt indexPath: IndexPath
  ) -> UICollectionViewCell {
    let currentItem = isCurrent && parts.indices.contains(indexPath.item)
    let cell = collectionView.dequeueReusableCell(
      withReuseIdentifier: currentItem
        ? NitroLibreOfficeWorksheetTabCell.reuseIdentifier : Self.blankCellReuseIdentifier,
      for: indexPath
    )
    guard currentItem, isCurrent else {
      (cell as? NitroLibreOfficeWorksheetTabCell)?.label.text = nil
      cell.isHidden = true
      cell.contentView.isHidden = true
      cell.isAccessibilityElement = false
      cell.accessibilityElementsHidden = true
      cell.accessibilityLabel = nil
      cell.accessibilityValue = nil
      cell.accessibilityHint = nil
      return cell
    }
    let worksheetCell = cell as! NitroLibreOfficeWorksheetTabCell
    worksheetCell.isHidden = false
    worksheetCell.contentView.isHidden = false
    worksheetCell.isAccessibilityElement = true
    worksheetCell.accessibilityElementsHidden = false
    let descriptor = parts[indexPath.item]
    worksheetCell.update(
      name: descriptor.name,
      position: indexPath.item,
      count: parts.count,
      selected: descriptor.enginePart == selectedPart,
      fonts: tabFonts
    )
    return worksheetCell
  }

  func collectionView(
    _: UICollectionView,
    layout _: UICollectionViewLayout,
    sizeForItemAt indexPath: IndexPath
  ) -> CGSize {
    guard !closed, tabsVisible, parts.indices.contains(indexPath.item) else { return .zero }
    let insets = collectionView.adjustedContentInset
    let availableWidth = collectionView.bounds.width - insets.left - insets.right
      - 2 * NitroLibreOfficeWorksheetTabLayout.sectionInset
    return NitroLibreOfficeWorksheetTabLayout.itemSize(
      name: parts[indexPath.item].name,
      fonts: tabFonts,
      availableWidth: availableWidth
    )
  }

  func collectionView(_: UICollectionView, didSelectItemAt indexPath: IndexPath) {
    guard isCurrent, tabsVisible, parts.indices.contains(indexPath.item) else { return }
    onWorksheetSelected?(parts[indexPath.item].enginePart)
  }

  func setParts(_ nextParts: [NitroLibreOfficePartDescriptor]) {
    guard suspendTabs() else { return }
    parts = nextParts.filter(\.visible)
    partNames = Dictionary(uniqueKeysWithValues: nextParts.map { ($0.enginePart, $0.name) })
    updatePickerAccessibilityValue()
    needsTabReload = true
    setNeedsLayout()
  }

  func setSelectedPart(_ part: Int) {
    guard isCurrent, part != selectedPart else { return }
    let previousPosition = position(of: selectedPart)
    selectedPart = part
    updatePickerAccessibilityValue()
    guard isCurrent, tabsVisible else { return }
    let nextPosition = position(of: part)
    let changed = [previousPosition, nextPosition].compactMap { $0 }
      .map { IndexPath(item: $0, section: 0) }
    if isCurrent, !changed.isEmpty {
      collectionView.reloadItems(at: changed)
    }
    guard isCurrent, let nextPosition else { return }
    collectionView.scrollToItem(
      at: IndexPath(item: nextPosition, section: 0),
      at: .centeredHorizontally,
      animated: shouldAnimateNativeDocumentNavigation(
        reduceMotionEnabled: UIAccessibility.isReduceMotionEnabled
      )
    )
  }

  private func position(of part: Int) -> Int? {
    parts.firstIndex { $0.enginePart == part }
  }

  func close() {
    guard !closed else { return }
    closed = true
    updateDocumentMenuFallback(enabled: false)
    parts.removeAll()
    partNames.removeAll()
    tabMode = .hidden
    needsTabReload = false
    collectionView.isHidden = true
    collectionView.accessibilityElementsHidden = true
    worksheetPickerButton.isHidden = true
    worksheetPickerButton.accessibilityElementsHidden = true
    worksheetPickerButton.accessibilityValue = nil
    collectionView.dataSource = nil
    collectionView.delegate = nil
    onWorksheetSelected = nil
    worksheetPickerButton.menu = nil
    removeFromSuperview()
  }
}
