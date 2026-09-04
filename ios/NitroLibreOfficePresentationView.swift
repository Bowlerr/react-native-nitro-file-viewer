import UIKit

private final class NitroLibreOfficeSlideThumbnailCell: UICollectionViewCell {
  static let reuseIdentifier = "NitroLibreOfficeSlideThumbnailCell"

  let imageView = UIImageView()
  var representedPart = -1

  override init(frame: CGRect) {
    super.init(frame: frame)
    imageView.contentMode = .scaleAspectFit
    imageView.translatesAutoresizingMaskIntoConstraints = false
    contentView.addSubview(imageView)
    NSLayoutConstraint.activate([
      imageView.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: 6),
      imageView.trailingAnchor.constraint(equalTo: contentView.trailingAnchor, constant: -6),
      imageView.topAnchor.constraint(equalTo: contentView.topAnchor, constant: 6),
      imageView.bottomAnchor.constraint(equalTo: contentView.bottomAnchor, constant: -6),
    ])
    isAccessibilityElement = true
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func prepareForReuse() {
    super.prepareForReuse()
    representedPart = -1
    imageView.image = nil
  }

  func updateSelection(_ selected: Bool) {
    contentView.backgroundColor = selected ? .systemBlue : .clear
    contentView.layer.cornerRadius = 6
  }
}

/**
 * Virtualized presentation chrome. UICollectionView creates only visible
 * cells; thumbnails render on one utility queue and live in a cost-limited
 * cache shared by no other viewer.
 */
final class NitroLibreOfficePresentationView: UIView,
  UICollectionViewDataSource,
  UICollectionViewDelegate {
  var onSlideSelected: ((Int) -> Void)?
  var onSpeakerNotesRequested: ((Bool) -> Void)?

  let tiledView: NitroLibreOfficeTiledDocumentView
  private let document: NFVLibreOfficeDocument
  private let info: NFVLibreOfficeDocumentInfo
  private let collectionView: UICollectionView
  private let notesButton = UIButton(type: .system)
  private let cache = NSCache<NSNumber, UIImage>()
  private let renderQueue = DispatchQueue(
    label: "com.margelo.nitro.fileviewer.libreoffice.thumbnails",
    qos: .utility
  )
  private let stateLock = NSLock()
  private var pending: Set<Int> = []
  private var generation = 0
  private var closed = false
  private var parts: [NitroLibreOfficePartDescriptor]
  private var selectedPart: Int
  private var presentationMode = false
  private var speakerNotesVisible = false

  init(
    tiledView: NitroLibreOfficeTiledDocumentView,
    document: NFVLibreOfficeDocument,
    info: NFVLibreOfficeDocumentInfo,
    maxCacheBytes: Int64
  ) {
    self.tiledView = tiledView
    self.document = document
    self.info = info
    parts = (0..<info.partCount).map {
      NitroLibreOfficePartDescriptor(
        enginePart: $0,
        name: "Slide \($0 + 1)",
        visible: true,
        rightToLeft: false,
        masterPageCount: 0,
        mode: 0
      )
    }
    selectedPart = info.currentPart

    let layout = UICollectionViewFlowLayout()
    layout.scrollDirection = .horizontal
    layout.itemSize = CGSize(width: 132, height: 96)
    layout.minimumLineSpacing = 4
    layout.sectionInset = UIEdgeInsets(top: 4, left: 4, bottom: 4, right: 4)
    collectionView = UICollectionView(frame: .zero, collectionViewLayout: layout)
    super.init(frame: .zero)

    cache.totalCostLimit = Int(min(max(1, maxCacheBytes), Int64(Int.max)))
    backgroundColor = .systemBackground
    collectionView.backgroundColor = .secondarySystemBackground
    collectionView.dataSource = self
    collectionView.delegate = self
    collectionView.register(
      NitroLibreOfficeSlideThumbnailCell.self,
      forCellWithReuseIdentifier: NitroLibreOfficeSlideThumbnailCell.reuseIdentifier
    )
    collectionView.accessibilityLabel = "Slide thumbnails"
    addSubview(tiledView)
    addSubview(collectionView)
    notesButton.setTitle("Notes", for: .normal)
    notesButton.accessibilityLabel = "Show speaker notes"
    notesButton.backgroundColor = .secondarySystemBackground
    notesButton.layer.cornerRadius = 8
    notesButton.addTarget(self, action: #selector(toggleSpeakerNotes), for: .touchUpInside)
    addSubview(notesButton)

    NotificationCenter.default.addObserver(
      self,
      selector: #selector(memoryWarning),
      name: UIApplication.didReceiveMemoryWarningNotification,
      object: nil
    )
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  deinit {
    NotificationCenter.default.removeObserver(self)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    let stripHeight: CGFloat = presentationMode || speakerNotesVisible
      ? 0
      : min(104, bounds.height)
    tiledView.frame = CGRect(x: 0, y: 0, width: bounds.width, height: bounds.height - stripHeight)
    collectionView.frame = CGRect(
      x: 0,
      y: bounds.height - stripHeight,
      width: bounds.width,
      height: stripHeight
    )
    notesButton.sizeToFit()
    notesButton.bounds.size.width += 24
    notesButton.bounds.size.height += 16
    notesButton.frame.origin = CGPoint(
      x: max(12, bounds.width - notesButton.bounds.width - 12),
      y: safeAreaInsets.top + 12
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
      withReuseIdentifier: NitroLibreOfficeSlideThumbnailCell.reuseIdentifier,
      for: indexPath
    ) as! NitroLibreOfficeSlideThumbnailCell
    let descriptor = parts[indexPath.item]
    let part = descriptor.enginePart
    let selected = part == selectedPart
    cell.representedPart = part
    cell.updateSelection(selected)
    cell.contentView.alpha = descriptor.visible ? 1 : 0.55
    cell.accessibilityLabel = "Slide \(part + 1) of \(info.partCount)" +
      (descriptor.visible ? "" : ", hidden")
    cell.accessibilityValue = selected ? "Selected" : nil
    cell.accessibilityTraits = selected ? [.button, .selected] : .button

    if let image = cache.object(forKey: NSNumber(value: part)) {
      cell.imageView.image = image
    } else {
      cell.imageView.image = nil
      requestThumbnail(part: part, cell: cell, displayScale: window?.screen.scale ?? 1)
    }
    return cell
  }

  func collectionView(_: UICollectionView, didSelectItemAt indexPath: IndexPath) {
    onSlideSelected?(parts[indexPath.item].enginePart)
  }

  func setSelectedPart(_ part: Int) {
    guard part != selectedPart else { return }
    let previousPosition = position(of: selectedPart)
    selectedPart = part
    if speakerNotesVisible {
      tiledView.accessibilityLabel = "Speaker notes for slide \(part + 1)"
    }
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

  func setParts(_ nextParts: [NitroLibreOfficePartDescriptor]) {
    parts = nextParts
    collectionView.reloadData()
    if let position = position(of: selectedPart) {
      collectionView.scrollToItem(
        at: IndexPath(item: position, section: 0),
        at: .centeredHorizontally,
        animated: false
      )
    }
  }

  func setSpeakerNotesVisible(_ enabled: Bool) {
    speakerNotesVisible = enabled
    notesButton.isEnabled = true
    notesButton.setTitle(enabled ? "Slide" : "Notes", for: .normal)
    notesButton.accessibilityLabel = enabled
      ? "Show current slide"
      : "Show speaker notes"
    notesButton.isSelected = enabled
    tiledView.accessibilityLabel = enabled
      ? "Speaker notes for slide \(selectedPart + 1)"
      : "Document viewport"
    tiledView.accessibilityValue = libreOfficePresentationAccessibilityValue(
      presentationMode: presentationMode,
      speakerNotesVisible: enabled
    )
    purgeThumbnails()
    collectionView.isHidden = presentationMode || enabled
    setNeedsLayout()
  }

  func finishSpeakerNotesRequest() {
    notesButton.isEnabled = true
  }

  func setPresentationMode(_ enabled: Bool) {
    presentationMode = enabled
    notesButton.isHidden = enabled
    collectionView.isHidden = enabled || speakerNotesVisible
    backgroundColor = enabled ? .black : .systemBackground
    tiledView.setPresentationMode(enabled)
    tiledView.accessibilityValue = libreOfficePresentationAccessibilityValue(
      presentationMode: enabled,
      speakerNotesVisible: speakerNotesVisible
    )
    setNeedsLayout()
  }

  func purgeThumbnails() {
    stateLock.lock()
    generation += 1
    pending.removeAll()
    stateLock.unlock()
    cache.removeAllObjects()
    collectionView.reloadData()
  }

  func close() {
    stateLock.lock()
    guard !closed else {
      stateLock.unlock()
      return
    }
    closed = true
    generation += 1
    pending.removeAll()
    stateLock.unlock()
    collectionView.dataSource = nil
    collectionView.delegate = nil
    cache.removeAllObjects()
    onSlideSelected = nil
    onSpeakerNotesRequested = nil
    tiledView.close()
    removeFromSuperview()
  }

  @objc private func memoryWarning() {
    purgeThumbnails()
  }

  @objc private func toggleSpeakerNotes() {
    notesButton.isEnabled = false
    onSpeakerNotesRequested?(!speakerNotesVisible)
  }

  private func requestThumbnail(
    part: Int,
    cell: NitroLibreOfficeSlideThumbnailCell,
    displayScale: CGFloat
  ) {
    stateLock.lock()
    guard !closed, !pending.contains(part) else {
      stateLock.unlock()
      return
    }
    pending.insert(part)
    let expectedGeneration = generation
    stateLock.unlock()

    let requestedWidth = max(1, Int((120 * max(1, displayScale)).rounded()))
    renderQueue.async { [weak self, weak cell] in
      guard let self else { return }
      defer {
        self.stateLock.lock()
        self.pending.remove(part)
        self.stateLock.unlock()
      }
      self.stateLock.lock()
      let shouldRender = !self.closed && self.generation == expectedGeneration
      self.stateLock.unlock()
      guard shouldRender else { return }

      let aspect = CGFloat(self.info.heightTwips) / CGFloat(max(1, self.info.widthTwips))
      let maximumPixels = max(1, self.cache.totalCostLimit / 4)
      let maximumEdge = min(1024, max(1, Int(sqrt(Double(maximumPixels)))))
      var pixelWidth = min(requestedWidth, maximumEdge)
      var pixelHeight = max(1, Int(min(
        CGFloat(maximumEdge),
        max(1, CGFloat(pixelWidth) * aspect)
      ).rounded()))
      if pixelWidth * pixelHeight > maximumPixels {
        let ratio = sqrt(CGFloat(maximumPixels) / CGFloat(pixelWidth * pixelHeight))
        pixelWidth = max(1, Int((CGFloat(pixelWidth) * ratio).rounded()))
        pixelHeight = max(1, Int((CGFloat(pixelHeight) * ratio).rounded()))
      }
      let widthTwips = Int(min(max(1, self.info.widthTwips), Int64(Int32.max)))
      let heightTwips = Int(min(max(1, self.info.heightTwips), Int64(Int32.max)))
      guard let image = try? self.document.renderPart(
        part,
        pixelWidth: pixelWidth,
        pixelHeight: pixelHeight,
        xTwips: 0,
        yTwips: 0,
        widthTwips: widthTwips,
        heightTwips: heightTwips
      ) else { return }

      self.stateLock.lock()
      let shouldPublish = !self.closed && self.generation == expectedGeneration
      self.stateLock.unlock()
      guard shouldPublish else { return }
      self.cache.setObject(image, forKey: NSNumber(value: part), cost: pixelWidth * pixelHeight * 4)
      DispatchQueue.main.async { [weak self, weak cell] in
        guard let self, let cell, cell.representedPart == part else { return }
        self.stateLock.lock()
        let current = !self.closed && self.generation == expectedGeneration
        self.stateLock.unlock()
        if current { cell.imageView.image = image }
      }
    }
  }

  private func position(of part: Int) -> Int? {
    parts.firstIndex { $0.enginePart == part }
  }
}
