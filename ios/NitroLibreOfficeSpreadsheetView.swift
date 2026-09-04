import UIKit

private final class NitroLibreOfficeWorksheetTabCell: UICollectionViewCell {
  static let reuseIdentifier = "NitroLibreOfficeWorksheetTabCell"

  let label = UILabel()

  override init(frame: CGRect) {
    super.init(frame: frame)
    label.font = .preferredFont(forTextStyle: .subheadline)
    label.adjustsFontForContentSizeCategory = true
    label.lineBreakMode = .byTruncatingTail
    label.numberOfLines = 1
    label.textAlignment = .center
    label.translatesAutoresizingMaskIntoConstraints = false
    contentView.addSubview(label)
    NSLayoutConstraint.activate([
      label.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: 14),
      label.trailingAnchor.constraint(equalTo: contentView.trailingAnchor, constant: -14),
      label.topAnchor.constraint(equalTo: contentView.topAnchor, constant: 6),
      label.bottomAnchor.constraint(equalTo: contentView.bottomAnchor, constant: -6),
    ])
    contentView.layer.cornerRadius = 6
    isAccessibilityElement = true
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  func update(name: String, position: Int, count: Int, selected: Bool) {
    label.text = name
    label.font = selected
      ? .boldSystemFont(ofSize: UIFont.preferredFont(forTextStyle: .subheadline).pointSize)
      : .preferredFont(forTextStyle: .subheadline)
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
  UICollectionViewDelegateFlowLayout {
  var onWorksheetSelected: ((Int) -> Void)?

  let tiledView: NitroLibreOfficeTiledDocumentView
  private let collectionView: UICollectionView
  private var parts: [NitroLibreOfficePartDescriptor]
  private var selectedPart: Int

  init(
    tiledView: NitroLibreOfficeTiledDocumentView,
    partCount: Int,
    selectedPart: Int
  ) {
    self.tiledView = tiledView
    self.selectedPart = min(max(0, selectedPart), max(0, partCount - 1))
    parts = (0..<partCount).map {
      NitroLibreOfficePartDescriptor(
        enginePart: $0,
        name: "Sheet \($0 + 1)",
        visible: true,
        rightToLeft: false,
        masterPageCount: 0,
        mode: 0
      )
    }

    let layout = UICollectionViewFlowLayout()
    layout.scrollDirection = .horizontal
    layout.minimumLineSpacing = 2
    layout.sectionInset = UIEdgeInsets(top: 4, left: 4, bottom: 4, right: 4)
    collectionView = UICollectionView(frame: .zero, collectionViewLayout: layout)
    super.init(frame: .zero)

    backgroundColor = .systemBackground
    collectionView.backgroundColor = .secondarySystemBackground
    collectionView.dataSource = self
    collectionView.delegate = self
    collectionView.register(
      NitroLibreOfficeWorksheetTabCell.self,
      forCellWithReuseIdentifier: NitroLibreOfficeWorksheetTabCell.reuseIdentifier
    )
    collectionView.accessibilityLabel = "Worksheets"
    addSubview(tiledView)
    addSubview(collectionView)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    let stripHeight = min(48, bounds.height)
    tiledView.frame = CGRect(x: 0, y: 0, width: bounds.width, height: bounds.height - stripHeight)
    collectionView.frame = CGRect(
      x: 0,
      y: bounds.height - stripHeight,
      width: bounds.width,
      height: stripHeight
    )
  }

  func collectionView(_: UICollectionView, numberOfItemsInSection _: Int) -> Int {
    parts.count
  }

  func collectionView(
    _ collectionView: UICollectionView,
    cellForItemAt indexPath: IndexPath
  ) -> UICollectionViewCell {
    let cell = collectionView.dequeueReusableCell(
      withReuseIdentifier: NitroLibreOfficeWorksheetTabCell.reuseIdentifier,
      for: indexPath
    ) as! NitroLibreOfficeWorksheetTabCell
    let descriptor = parts[indexPath.item]
    cell.update(
      name: descriptor.name,
      position: indexPath.item,
      count: parts.count,
      selected: descriptor.enginePart == selectedPart
    )
    return cell
  }

  func collectionView(
    _: UICollectionView,
    layout _: UICollectionViewLayout,
    sizeForItemAt indexPath: IndexPath
  ) -> CGSize {
    let font = UIFont.preferredFont(forTextStyle: .subheadline)
    let measured = (parts[indexPath.item].name as NSString)
      .size(withAttributes: [.font: font]).width
    return CGSize(width: min(220, max(88, ceil(measured) + 28)), height: 40)
  }

  func collectionView(_: UICollectionView, didSelectItemAt indexPath: IndexPath) {
    onWorksheetSelected?(parts[indexPath.item].enginePart)
  }

  func setParts(_ nextParts: [NitroLibreOfficePartDescriptor]) {
    parts = nextParts.filter(\.visible)
    collectionView.collectionViewLayout.invalidateLayout()
    collectionView.reloadData()
    if let position = position(of: selectedPart) {
      collectionView.scrollToItem(
        at: IndexPath(item: position, section: 0),
        at: .centeredHorizontally,
        animated: false
      )
    }
  }

  func setSelectedPart(_ part: Int) {
    guard part != selectedPart else { return }
    let previousPosition = position(of: selectedPart)
    selectedPart = part
    let nextPosition = position(of: part)
    let changed = [previousPosition, nextPosition].compactMap { $0 }
      .map { IndexPath(item: $0, section: 0) }
    if !changed.isEmpty {
      collectionView.reloadItems(at: changed)
    }
    guard let nextPosition else { return }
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
    collectionView.dataSource = nil
    collectionView.delegate = nil
    onWorksheetSelected = nil
    removeFromSuperview()
  }
}
