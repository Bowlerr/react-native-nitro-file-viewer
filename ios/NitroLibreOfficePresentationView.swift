import UIKit

private final class NitroLibreOfficeSlideThumbnailCell: UICollectionViewCell {
  static let reuseIdentifier = "NitroLibreOfficeSlideThumbnailCell"

  let imageView = UIImageView()
  let numberLabel = UILabel()
  var representedPart = -1

  override init(frame: CGRect) {
    super.init(frame: frame)
    imageView.contentMode = .scaleAspectFit
    imageView.translatesAutoresizingMaskIntoConstraints = false
    contentView.addSubview(imageView)
    numberLabel.textAlignment = .center
    numberLabel.font = .preferredFont(forTextStyle: .title2)
    numberLabel.textColor = .secondaryLabel
    numberLabel.translatesAutoresizingMaskIntoConstraints = false
    contentView.addSubview(numberLabel)
    NSLayoutConstraint.activate([
      imageView.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: 6),
      imageView.trailingAnchor.constraint(equalTo: contentView.trailingAnchor, constant: -6),
      imageView.topAnchor.constraint(equalTo: contentView.topAnchor, constant: 6),
      imageView.bottomAnchor.constraint(equalTo: contentView.bottomAnchor, constant: -6),
      numberLabel.centerXAnchor.constraint(equalTo: contentView.centerXAnchor),
      numberLabel.centerYAnchor.constraint(equalTo: contentView.centerYAnchor),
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
    numberLabel.text = nil
  }

  func updateSelection(_ selected: Bool) {
    contentView.backgroundColor = selected ? .systemBlue : .clear
    contentView.layer.cornerRadius = 6
  }
}

/// The speaker-notes toggle: a tile the height of a thumbnail that keeps one
/// label and fills when the notes are showing, as a selected thumbnail does.
final class NitroLibreOfficeNotesToggleButton: UIButton {
  /// A short strip has room for the icon only.
  var showsTitle = true {
    didSet { if showsTitle != oldValue { setNeedsUpdateConfiguration() } }
  }

  override init(frame: CGRect) {
    super.init(frame: frame)
    configuration = .plain()
    configurationUpdateHandler = { button in
      guard let toggle = button as? NitroLibreOfficeNotesToggleButton else { return }
      var configuration = toggle.isSelected
        ? UIButton.Configuration.filled()
        : UIButton.Configuration.plain()
      configuration.image = UIImage(
        systemName: "note.text",
        withConfiguration: UIImage.SymbolConfiguration(pointSize: 20, weight: .regular)
      )
      configuration.imagePlacement = .top
      configuration.imagePadding = 4
      configuration.title = toggle.showsTitle ? "Notes" : nil
      configuration.titleLineBreakMode = .byTruncatingTail
      configuration.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { incoming in
        var outgoing = incoming
        outgoing.font = .preferredFont(forTextStyle: .caption1)
        return outgoing
      }
      configuration.contentInsets = NSDirectionalEdgeInsets(top: 4, leading: 6, bottom: 4, trailing: 6)
      configuration.cornerStyle = .fixed
      configuration.background.cornerRadius = 6
      toggle.configuration = configuration
    }
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }
}

/// Read-only notes text. It keeps authored paragraphs apart, because a long
/// note is easier to follow while presenting than one unbroken block, and it
/// remembers that new text has not yet shown its scroll indicator.
final class NitroLibreOfficeNotesTextView: UITextView {
  var scrollCuePending = false

  override var text: String! {
    didSet {
      let paragraph = NSMutableParagraphStyle()
      paragraph.paragraphSpacing = 8
      textStorage.addAttribute(
        .paragraphStyle,
        value: paragraph,
        range: NSRange(location: 0, length: textStorage.length)
      )
      scrollCuePending = true
    }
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
  var onRenderingFailure: ((NitroLibreOfficePaintFailureEvent) -> Void)?

  let tiledView: NitroLibreOfficeTiledDocumentView
  private let document: NFVLibreOfficeDocument
  private let operationCoordinator: NitroLibreOfficeDocumentOperationCoordinator
  private let info: NFVLibreOfficeDocumentInfo
  private let collectionView: UICollectionView
  private let thumbnailLayout: UICollectionViewFlowLayout
  private let notesButton = NitroLibreOfficeNotesToggleButton(frame: .zero)
  private let stripBackground = UIView()
  private let stripSeparator = UIView()
  private let stripTopSeparator = UIView()
  private let notesPreviewLabel = UILabel()
  private let cache = NSCache<NSNumber, UIImage>()
  private let renderQueue = DispatchQueue(
    label: "com.margelo.nitro.fileviewer.libreoffice.thumbnails",
    qos: .utility
  )
  private let stateLock = NSLock()
  private var pending: Set<Int> = []
  private var generation = 0
  private var closed = false
  private var renderingSuspended = false
  private var parts: [NitroLibreOfficePartDescriptor]
  private var selectedPart: Int
  private var presentationMode = false
  private var speakerNotesVisible = false
  private var resolvedSpeakerNotes: NFVLibreOfficePresentationQuery?
  private var notesPreviewMode = false
  private var notesPending = false
  private let notesReader = NitroLibreOfficeNotesTextView()

  init(
    tiledView: NitroLibreOfficeTiledDocumentView,
    document: NFVLibreOfficeDocument,
    info: NFVLibreOfficeDocumentInfo,
    maxCacheBytes: Int64,
    operationCoordinator: NitroLibreOfficeDocumentOperationCoordinator
  ) {
    self.tiledView = tiledView
    self.document = document
    self.operationCoordinator = operationCoordinator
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
    thumbnailLayout = layout
    collectionView = UICollectionView(frame: .zero, collectionViewLayout: layout)
    super.init(frame: .zero)

    cache.totalCostLimit = Int(min(max(1, maxCacheBytes), Int64(Int.max)))
    backgroundColor = .systemBackground
    collectionView.dataSource = self
    collectionView.delegate = self
    collectionView.register(
      NitroLibreOfficeSlideThumbnailCell.self,
      forCellWithReuseIdentifier: NitroLibreOfficeSlideThumbnailCell.reuseIdentifier
    )
    collectionView.accessibilityLabel = "Slide thumbnails"
    addSubview(tiledView)
    // One continuous band: the thumbnails and the Notes toggle share it.
    stripBackground.backgroundColor = .secondarySystemBackground
    stripBackground.isUserInteractionEnabled = false
    addSubview(stripBackground)
    collectionView.backgroundColor = .clear
    addSubview(collectionView)
    stripSeparator.backgroundColor = .separator
    stripSeparator.isUserInteractionEnabled = false
    addSubview(stripSeparator)
    // Keeps the notes text and the slide area visibly apart from the strip.
    stripTopSeparator.backgroundColor = .separator
    stripTopSeparator.isUserInteractionEnabled = false
    addSubview(stripTopSeparator)
    notesButton.accessibilityLabel = "Show speaker notes"
    notesButton.addTarget(self, action: #selector(toggleSpeakerNotes), for: .touchUpInside)
    addSubview(notesButton)
    notesPreviewLabel.text = "Notes-page preview. May include editor placeholders."
    notesPreviewLabel.accessibilityHint = "Authored text cannot be separately verified in this preview."
    notesPreviewLabel.font = .preferredFont(forTextStyle: .footnote)
    notesPreviewLabel.textColor = .secondaryLabel
    notesPreviewLabel.numberOfLines = 0
    notesPreviewLabel.isHidden = true
    addSubview(notesPreviewLabel)
    notesReader.isEditable = false
    notesReader.isSelectable = false
    notesReader.dataDetectorTypes = []
    notesReader.font = .preferredFont(forTextStyle: .body)
    notesReader.adjustsFontForContentSizeCategory = true
    notesReader.textColor = .label
    notesReader.backgroundColor = .secondarySystemBackground
    notesReader.textContainerInset = UIEdgeInsets(top: 12, left: 12, bottom: 12, right: 12)
    notesReader.isHidden = true
    addSubview(notesReader)

    NotificationCenter.default.addObserver(
      self,
      selector: #selector(memoryWarning),
      name: UIApplication.didReceiveMemoryWarningNotification,
      object: nil
    )
    NotificationCenter.default.addObserver(
      self,
      selector: #selector(contentSizeCategoryChanged),
      name: UIContentSizeCategory.didChangeNotification,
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
    guard operationCoordinator.isCurrent() else { return }
    let readable = speakerNotesVisible && !presentationMode && (resolvedSpeakerNotes != nil || notesPending)
    let lineHeight = (notesReader.font ?? .preferredFont(forTextStyle: .body)).lineHeight
    let compactReader = readable && bounds.height < 104 + lineHeight + 24 + 24
    let verticalInset: CGFloat = compactReader ? 4 : 12
    if notesReader.textContainerInset.top != verticalInset || notesReader.textContainerInset.bottom != verticalInset {
      notesReader.textContainerInset.top = verticalInset
      notesReader.textContainerInset.bottom = verticalInset
    }
    let minimumReaderHeight = lineHeight + verticalInset * 2
    let stripHeight: CGFloat = presentationMode
      ? 0
      : readable ? min(bounds.height, min(104, max(44, bounds.height - minimumReaderHeight - 24)))
        : min(104, bounds.height)
    if stripHeight > 0 && thumbnailLayout.itemSize.height != max(1, stripHeight - 8) {
      thumbnailLayout.itemSize.height = max(1, stripHeight - 8)
    }
    collectionView.frame = CGRect(
      x: 0,
      y: bounds.height - stripHeight,
      width: bounds.width,
      height: stripHeight
    )
    // Chrome shares the existing thumbnail strip, never the zoomable slide.
    // The toggle is a tile the height of a thumbnail, at the end of the strip.
    stripBackground.frame = collectionView.frame
    let tileHeight = max(0, stripHeight - 8)
    notesButton.showsTitle = tileHeight >= 56
    let fitting = notesButton.sizeThatFits(
      CGSize(width: CGFloat.greatestFiniteMagnitude, height: tileHeight)
    )
    let tileWidth = min(104, max(64, ceil(fitting.width)), max(0, bounds.width - 8))
    notesButton.frame = CGRect(
      x: bounds.width - tileWidth - 4,
      y: collectionView.frame.minY + 4,
      width: tileWidth,
      height: tileHeight
    )
    collectionView.frame.size.width = max(0, notesButton.frame.minX - 5)
    let hairline = 1 / max(1, traitCollection.displayScale)
    stripTopSeparator.frame = CGRect(
      x: 0,
      y: stripBackground.frame.minY,
      width: bounds.width,
      height: stripHeight > 0 ? hairline : 0
    )
    stripSeparator.frame = CGRect(
      x: collectionView.frame.maxX,
      y: collectionView.frame.minY + 12,
      width: hairline,
      height: max(0, stripHeight - 24)
    )
    let labelWidth = max(1, bounds.width - 24)
    let labelSize = notesPreviewLabel.sizeThatFits(CGSize(width: labelWidth, height: .greatestFiniteMagnitude))
    notesPreviewLabel.frame = CGRect(x: 12, y: safeAreaInsets.top + 12, width: labelWidth, height: labelSize.height)
    let availableHeight = max(0, bounds.height - stripHeight)
    var measuredReaderHeight: CGFloat = 0
    var readerHeight: CGFloat = 0
    if readable {
      measuredReaderHeight = ceil(notesReader.sizeThatFits(
        CGSize(width: bounds.width, height: .greatestFiniteMagnitude)
      ).height)
      let visibleLineHeight = min(measuredReaderHeight, minimumReaderHeight)
      let paperHeight = bounds.width * tiledView.widthFitPaperAspectRatio
      let roomAfterPaper = max(0, availableHeight - paperHeight)
      // Content-sized status/short notes; long text scrolls without needlessly
      // clipping width-fit paper. If both cannot fit, retain a usable slide area.
      let readerCap = roomAfterPaper >= visibleLineHeight ? roomAfterPaper
        : availableHeight >= visibleLineHeight + 24 ? visibleLineHeight
        : min(availableHeight * 0.4, visibleLineHeight)
      readerHeight = min(measuredReaderHeight, readerCap)
    }
    notesReader.isScrollEnabled = measuredReaderHeight > readerHeight
    if notesReader.scrollCuePending && readable {
      notesReader.scrollCuePending = false
      if notesReader.isScrollEnabled {
        // Long notes scroll; show the indicator once so that is evident.
        DispatchQueue.main.async { [weak self] in self?.notesReader.flashScrollIndicators() }
      }
    }
    let previewInset = speakerNotesVisible && !presentationMode && !readable
      ? notesPreviewLabel.frame.maxY + 8 : 0
    tiledView.frame = CGRect(x: 0, y: previewInset, width: bounds.width,
                             height: max(0, bounds.height - stripHeight - previewInset - readerHeight))
    notesReader.frame = CGRect(x: 0, y: tiledView.frame.maxY, width: bounds.width, height: readerHeight)
  }

  @objc private func contentSizeCategoryChanged() {
    guard operationCoordinator.isCurrent() else { return }
    setNeedsLayout()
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
    guard operationCoordinator.isCurrent(), parts.indices.contains(indexPath.item) else { return cell }
    configureThumbnailCell(cell, descriptor: parts[indexPath.item])
    return cell
  }

  func collectionView(
    _ collectionView: UICollectionView,
    willDisplay cell: UICollectionViewCell,
    forItemAt indexPath: IndexPath
  ) {
    guard operationCoordinator.isCurrent(), let cell = cell as? NitroLibreOfficeSlideThumbnailCell,
      parts.indices.contains(indexPath.item) else { return }
    stateLock.lock()
    let current = !closed && !presentationMode
    stateLock.unlock()
    guard current else { return }
    // UIKit can prepare this cell before it is visible. A completed raster may
    // now be cached (or evicted), without another cellForItemAt callback.
    configureThumbnailCell(cell, descriptor: parts[indexPath.item])
  }

  func collectionView(_: UICollectionView, didSelectItemAt indexPath: IndexPath) {
    guard operationCoordinator.isCurrent(), parts.indices.contains(indexPath.item) else { return }
    onSlideSelected?(parts[indexPath.item].enginePart)
  }

  func setSelectedPart(_ part: Int) {
    guard operationCoordinator.isCurrent(), part != selectedPart else { return }
    let previousPosition = position(of: selectedPart)
    selectedPart = part
    if speakerNotesVisible {
      tiledView.setViewportAccessibilityLabel("Speaker notes for slide \(part + 1)")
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
    guard operationCoordinator.isCurrent() else { return }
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
    guard operationCoordinator.isCurrent() else { return }
    stateLock.lock()
    speakerNotesVisible = enabled
    notesPreviewMode = enabled && resolvedSpeakerNotes == nil
    stateLock.unlock()
    notesButton.isEnabled = true
    notesButton.accessibilityLabel = enabled
      ? "Show current slide"
      : "Show speaker notes"
    notesButton.isSelected = enabled
    if enabled {
      tiledView.setViewportAccessibilityLabel("Speaker notes for slide \(selectedPart + 1)")
    } else {
      // Leaving Notes (or presenter mode) over a retained display that is
      // already painted must not drop the readiness label.
      tiledView.restoreViewportAccessibilityLabel()
    }
    tiledView.accessibilityValue = libreOfficePresentationAccessibilityValue(
      presentationMode: presentationMode,
      speakerNotesVisible: enabled
    )
    notesPreviewLabel.isHidden = !enabled || presentationMode || resolvedSpeakerNotes != nil || notesPending
    notesReader.isHidden = !enabled || presentationMode || (resolvedSpeakerNotes == nil && !notesPending)
    collectionView.isHidden = presentationMode
    setNeedsLayout()
  }

  func setResolvedSpeakerNotes(_ result: NFVLibreOfficePresentationQuery?, pending: Bool = false) {
    guard operationCoordinator.isCurrent() else { return }
    stateLock.lock()
    resolvedSpeakerNotes = result
    notesPending = pending
    if !pending { notesPreviewMode = speakerNotesVisible && result == nil }
    stateLock.unlock()
    if let result {
      notesReader.text = result.status == .empty ? "No speaker notes for this slide." : result.text
      notesReader.setContentOffset(.zero, animated: false)
      notesReader.accessibilityLabel = "Speaker notes for slide \(selectedPart + 1)"
      tiledView.setViewportAccessibilityLabel("Slide \(selectedPart + 1)")
    } else {
      notesReader.text = pending ? "Loading speaker notes…" : ""
      notesPreviewLabel.text = "Notes-page preview. May include editor placeholders."
    }
    notesReader.isHidden = !speakerNotesVisible || presentationMode || (result == nil && !pending)
    notesPreviewLabel.isHidden = !speakerNotesVisible || presentationMode || result != nil || pending
    if !pending { resumeThumbnails() }
    setNeedsLayout()
  }

  func finishSpeakerNotesRequest() {
    guard operationCoordinator.isCurrent() else { return }
    notesButton.isEnabled = true
  }

  func setPresentationMode(_ enabled: Bool) {
    guard operationCoordinator.isCurrent() else { return }
    stateLock.lock()
    presentationMode = enabled
    generation += 1
    pending.removeAll()
    stateLock.unlock()
    notesButton.isHidden = enabled
    stripBackground.isHidden = enabled
    stripSeparator.isHidden = enabled
    stripTopSeparator.isHidden = enabled
    collectionView.isHidden = enabled
    notesPreviewLabel.isHidden = enabled || !speakerNotesVisible || resolvedSpeakerNotes != nil || notesPending
    notesReader.isHidden = enabled || !speakerNotesVisible || (resolvedSpeakerNotes == nil && !notesPending)
    backgroundColor = enabled ? .black : .systemBackground
    tiledView.setPresentationMode(enabled)
    tiledView.accessibilityValue = libreOfficePresentationAccessibilityValue(
      presentationMode: enabled,
      speakerNotesVisible: speakerNotesVisible
    )
    setNeedsLayout()
  }

  func purgeThumbnails() {
    guard operationCoordinator.isCurrent() else { return }
    stateLock.lock()
    generation += 1
    pending.removeAll()
    cache.removeAllObjects()
    stateLock.unlock()
    collectionView.reloadData()
  }

  func suspendThumbnails() {
    guard operationCoordinator.isCurrent() else { return }
    stateLock.lock()
    renderingSuspended = true
    // Ordinary selection retires pending work, not valid same-document pixels.
    // Previews always represent normal slides, so Notes/show mode does not
    // invalidate cached pixels. Never paint a missing preview in Notes mode.
    generation += 1
    pending.removeAll()
    stateLock.unlock()
  }

  func resumeThumbnails() {
    guard operationCoordinator.isCurrent() else { return }
    stateLock.lock()
    guard !closed, !notesPending else { stateLock.unlock(); return }
    renderingSuspended = false
    stateLock.unlock()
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
    cache.removeAllObjects()
    stateLock.unlock()
    collectionView.dataSource = nil
    collectionView.delegate = nil
    onSlideSelected = nil
    onSpeakerNotesRequested = nil
    resolvedSpeakerNotes = nil
    notesReader.text = ""
    tiledView.close()
    removeFromSuperview()
  }

  @objc private func memoryWarning() {
    purgeThumbnails()
  }

  @objc private func toggleSpeakerNotes() {
    guard operationCoordinator.isCurrent() else { return }
    notesButton.isEnabled = false
    onSpeakerNotesRequested?(!speakerNotesVisible)
  }

  private func configureThumbnailCell(
    _ cell: NitroLibreOfficeSlideThumbnailCell,
    descriptor: NitroLibreOfficePartDescriptor
  ) {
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
      cell.numberLabel.text = nil
    } else {
      cell.imageView.image = nil
      cell.numberLabel.text = "\(part + 1)"
      requestThumbnail(part: part, displayScale: window?.screen.scale ?? 1)
    }
  }

  private func requestThumbnail(
    part: Int,
    displayScale: CGFloat
  ) {
    guard operationCoordinator.isCurrent() else { return }
    stateLock.lock()
    guard !closed, !renderingSuspended, !notesPreviewMode,
      !presentationMode, !pending.contains(part) else {
      stateLock.unlock()
      return
    }
    pending.insert(part)
    let expectedGeneration = generation
    stateLock.unlock()

    let requestedWidth = max(1, Int((120 * max(1, displayScale)).rounded()))
    renderQueue.async { [weak self] in
      guard let self else { return }
      var ownsPendingEntry = true
      defer {
        if ownsPendingEntry {
          self.stateLock.lock()
          if self.generation == expectedGeneration { self.pending.remove(part) }
          self.stateLock.unlock()
        }
      }
      self.stateLock.lock()
      let shouldRender = !self.closed && !self.renderingSuspended && self.generation == expectedGeneration
      self.stateLock.unlock()
      guard shouldRender, self.operationCoordinator.isCurrent() else { return }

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
      let image: UIImage?
      do {
        image = try self.operationCoordinator.performTile { () -> UIImage? in
          self.stateLock.lock()
          let current = !self.closed && !self.renderingSuspended && self.generation == expectedGeneration
          self.stateLock.unlock()
          guard current, self.operationCoordinator.isCurrent() else { return nil }
          return try self.document.renderPart(
            part,
            pixelWidth: pixelWidth,
            pixelHeight: pixelHeight,
            xTwips: 0,
            yTwips: 0,
            widthTwips: widthTwips,
            heightTwips: heightTwips
          )
        } ?? nil
      } catch {
        guard self.operationCoordinator.isCurrent() else { return }
        let failure = NitroLibreOfficePaintFailure(
          error: error as NSError, rendererDomain: NFVLibreOfficeErrorDomain
        )
        let event = NitroLibreOfficePaintFailureEvent(
          failure: failure, required: false, isCurrentRequest: { [weak self] in
            guard let self, self.operationCoordinator.isCurrent() else { return false }
            self.stateLock.lock()
            defer { self.stateLock.unlock() }
            return !self.closed && !self.renderingSuspended && self.generation == expectedGeneration
          }
        )
        // Main owns callback installation/removal; never race it from renderQueue.
        DispatchQueue.main.async { [weak self] in
          guard let self, self.operationCoordinator.isCurrent() else { return }
          self.onRenderingFailure?(event)
        }
        return
      }
      guard let image else { return }

      self.stateLock.lock()
      let shouldPublish = self.operationCoordinator.isCurrent() && !self.closed &&
        !self.renderingSuspended && self.generation == expectedGeneration
      if shouldPublish {
        // Publication and purge share one lock, so a purged generation cannot
        // reinsert an image between its validity check and cache mutation.
        self.cache.setObject(image, forKey: NSNumber(value: part), cost: pixelWidth * pixelHeight * 4)
        // A queued main publication can run before this worker returns. Retire
        // its pending ownership now, not in a later defer that could erase a
        // replacement request for the same part and generation.
        self.pending.remove(part)
        ownsPendingEntry = false
      }
      self.stateLock.unlock()
      guard shouldPublish else { return }
      DispatchQueue.main.async { [weak self] in
        self?.publishThumbnail(image, part: part, generation: expectedGeneration)
      }
    }
  }

  private func publishThumbnail(_ image: UIImage, part: Int, generation expectedGeneration: Int) {
    guard operationCoordinator.isCurrent() else { return }
    stateLock.lock()
    let current = !closed && !renderingSuspended && generation == expectedGeneration
    stateLock.unlock()
    guard current, operationCoordinator.isCurrent() else { return }
    // The original cell may have been recycled while this shared raster was
    // pending. Deliver only to current matching clients, retiring their fallback.
    for case let cell as NitroLibreOfficeSlideThumbnailCell in collectionView.visibleCells
      where cell.representedPart == part {
      cell.imageView.image = image
      cell.numberLabel.text = nil
    }
  }

  private func position(of part: Int) -> Int? {
    parts.firstIndex { $0.enginePart == part }
  }
}
