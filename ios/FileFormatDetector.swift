import Foundation

func shouldStartLibreOfficePresentationMode(format: String) -> Bool {
  switch format.lowercased() {
  case "pps", "ppsx":
    return true
  default:
    return false
  }
}

func libreOfficePresentationAccessibilityValue(
  presentationMode: Bool,
  speakerNotesVisible: Bool
) -> String? {
  if speakerNotesVisible { return "Speaker notes" }
  return presentationMode ? "Presentation mode" : nil
}

func shouldAnimateNativeDocumentNavigation(reduceMotionEnabled: Bool) -> Bool {
  !reduceMotionEnabled
}

enum FileFormatDetectionError: Error {
  case empty
  case corrupted
  case securityLimit
  case unsupportedEncryption
  case signatureMismatch
  case unsupported
}

enum FileFormatDetector {
  private static let oleSignature: [UInt8] = [
    0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1,
  ]

  static func detect(
    url: URL,
    declared: SupportedFormat,
    displayName: String,
    textEncoding: TextEncoding,
    maxDecompressedSizeBytes: UInt64 = .max
  ) throws -> ResolvedFormat {
    let handle = try FileHandle(forReadingFrom: url)
    defer { try? handle.close() }

    let prefix = try handle.read(upToCount: 64 * 1024) ?? Data()
    guard !prefix.isEmpty else { throw FileFormatDetectionError.empty }

    let size = (try? handle.seekToEnd()) ?? UInt64(prefix.count)
    let tailSize = min(size, 1024 * 1024)
    try handle.seek(toOffset: size - tailSize)
    let tail = try handle.read(upToCount: Int(tailSize)) ?? Data()
    var searchable = prefix
    searchable.append(tail)

    let hint = declared == .auto
      ? (extensionHint(displayName) ?? extensionHint(url.lastPathComponent))
      : declared.resolved

    if prefix.starts(with: Data("%PDF-".utf8)) {
      try require(hint, in: [.pdf])
      return .pdf
    }

    if prefix.starts(with: Data("{\\rtf".utf8)) {
      try require(hint, in: [.rtf])
      return .rtf
    }

    if prefix.starts(with: Data(oleSignature)) {
      guard isStructurallyValidCompoundFile(prefix: prefix, size: size) else {
        throw FileFormatDetectionError.corrupted
      }
      if containsUTF16LE("EncryptionInfo", in: searchable),
         containsUTF16LE("EncryptedPackage", in: searchable) {
        guard let hint, encryptedOOXMLFormats.contains(hint) else {
          if hint != nil { throw FileFormatDetectionError.signatureMismatch }
          throw FileFormatDetectionError.unsupported
        }
        return hint
      }
      if containsUTF16LE("WordDocument", in: searchable) {
        try require(hint, in: [.doc])
        return .doc
      }
      if containsUTF16LE("Workbook", in: searchable)
        || containsUTF16LE("Book", in: searchable) {
        try require(hint, in: [.xls])
        return .xls
      }
      if containsUTF16LE("PowerPoint Document", in: searchable) {
        try require(hint, in: [.ppt, .pps])
        return hint == .pps ? .pps : .ppt
      }
      throw FileFormatDetectionError.unsupported
    }

    if prefix.starts(with: Data([0x50, 0x4B, 0x03, 0x04])) {
      guard let directory = try zipDirectory(handle: handle, size: size, tail: tail) else {
        throw FileFormatDetectionError.corrupted
      }
      try validateZipEntries(
        handle: handle,
        directory: directory,
        maxDecompressedSizeBytes: maxDecompressedSizeBytes
      )
      let marker = String(decoding: searchable, as: UTF8.self)
      let detected: ResolvedFormat?
      if marker.contains("word/") {
        detected = .docx
      } else if marker.contains("xl/") {
        detected = .xlsx
      } else if marker.contains("ppt/") {
        detected = hint == .ppsx ? .ppsx : .pptx
      } else if marker.contains("application/vnd.oasis.opendocument.text") {
        detected = .odt
      } else if marker.contains("application/vnd.oasis.opendocument.spreadsheet") {
        detected = .ods
      } else if marker.contains("application/vnd.oasis.opendocument.presentation") {
        detected = .odp
      } else {
        detected = nil
      }

      guard let detected else { throw FileFormatDetectionError.unsupported }
      try require(hint, in: [detected])
      return detected
    }

    guard let hint, [.txt, .markdown, .csv, .tsv].contains(hint) else {
      throw FileFormatDetectionError.unsupported
    }
    guard isDecodableTextPrefix(prefix, encoding: textEncoding) else {
      throw FileFormatDetectionError.unsupported
    }
    return hint
  }

  private static func require(
    _ hint: ResolvedFormat?,
    in allowed: [ResolvedFormat]
  ) throws {
    if let hint, !allowed.contains(hint) {
      throw FileFormatDetectionError.signatureMismatch
    }
  }

  private static func extensionHint(_ name: String) -> ResolvedFormat? {
    guard !name.isEmpty else { return nil }
    switch URL(fileURLWithPath: name).pathExtension.lowercased() {
    case "pdf": return .pdf
    case "doc": return .doc
    case "docx": return .docx
    case "rtf": return .rtf
    case "odt": return .odt
    case "txt": return .txt
    case "md", "markdown": return .markdown
    case "xls": return .xls
    case "xlsx": return .xlsx
    case "ods": return .ods
    case "csv": return .csv
    case "tsv": return .tsv
    case "ppt": return .ppt
    case "pptx": return .pptx
    case "pps": return .pps
    case "ppsx": return .ppsx
    case "odp": return .odp
    default: return nil
    }
  }

  private static func isDecodableTextPrefix(
    _ data: Data,
    encoding: TextEncoding
  ) -> Bool {
    let stringEncoding: String.Encoding
    switch encoding {
    case .utf8: stringEncoding = .utf8
    case .utf16le: stringEncoding = .utf16LittleEndian
    case .utf16be: stringEncoding = .utf16BigEndian
    case .windows1252: stringEncoding = .windowsCP1252
    case .iso88591: stringEncoding = .isoLatin1
    }

    // The sampled prefix can end in the middle of a UTF-8/UTF-16 scalar.
    for trim in 0...min(4, data.count) {
      let candidate = trim == 0 ? data : data.dropLast(trim)
      if String(data: Data(candidate), encoding: stringEncoding) != nil {
        return true
      }
    }
    return false
  }

  private static func containsUTF16LE(_ value: String, in data: Data) -> Bool {
    guard let marker = value.data(using: .utf16LittleEndian) else { return false }
    return data.range(of: marker) != nil
  }

  private struct ZipDirectory {
    let offset: UInt64
    let size: UInt64
    let entries: Int
  }

  private static func zipDirectory(
    handle: FileHandle,
    size: UInt64,
    tail: Data
  ) throws -> ZipDirectory? {
    let minimumEOCDSize = 22
    guard size >= UInt64(minimumEOCDSize), tail.count >= minimumEOCDSize else {
      return nil
    }

    let signature: [UInt8] = [0x50, 0x4B, 0x05, 0x06]
    let minimumIndex = max(0, tail.count - (65_535 + minimumEOCDSize))
    var index = tail.count - minimumEOCDSize
    var eocdIndex: Int?
    while index >= minimumIndex {
      if signature.indices.allSatisfy({ tail[index + $0] == signature[$0] }) {
        eocdIndex = index
        break
      }
      if index == minimumIndex { break }
      index -= 1
    }
    guard let eocdIndex else { return nil }

    let commentLength = Int(readUInt16LE(tail, at: eocdIndex + 20))
    let eocdOffset = size - UInt64(tail.count) + UInt64(eocdIndex)
    guard eocdOffset + UInt64(minimumEOCDSize + commentLength) == size else {
      return nil
    }

    let diskNumber = readUInt16LE(tail, at: eocdIndex + 4)
    let centralDirectoryDisk = readUInt16LE(tail, at: eocdIndex + 6)
    let entriesOnDisk = readUInt16LE(tail, at: eocdIndex + 8)
    let totalEntries = readUInt16LE(tail, at: eocdIndex + 10)
    let centralDirectorySize = readUInt32LE(tail, at: eocdIndex + 12)
    let centralDirectoryOffset = readUInt32LE(tail, at: eocdIndex + 16)
    guard diskNumber == 0,
          centralDirectoryDisk == 0,
          entriesOnDisk == totalEntries,
          totalEntries > 0,
          totalEntries != UInt16.max,
          centralDirectorySize != UInt32.max,
          centralDirectoryOffset != UInt32.max,
          UInt64(centralDirectoryOffset) + UInt64(centralDirectorySize) <= eocdOffset
    else {
      return nil
    }

    try handle.seek(toOffset: UInt64(centralDirectoryOffset))
    let centralSignature = try handle.read(upToCount: 4) ?? Data()
    guard centralSignature.elementsEqual([0x50, 0x4B, 0x01, 0x02]) else {
      return nil
    }
    return ZipDirectory(
      offset: UInt64(centralDirectoryOffset),
      size: UInt64(centralDirectorySize),
      entries: Int(totalEntries)
    )
  }

  private static func validateZipEntries(
    handle: FileHandle,
    directory: ZipDirectory,
    maxDecompressedSizeBytes: UInt64
  ) throws {
    try handle.seek(toOffset: directory.offset)
    let endOffset = directory.offset + directory.size
    var totalUncompressed: UInt64 = 0

    for _ in 0..<directory.entries {
      let header = try handle.read(upToCount: 46) ?? Data()
      guard header.count == 46,
            header.starts(with: Data([0x50, 0x4B, 0x01, 0x02]))
      else {
        throw FileFormatDetectionError.corrupted
      }

      let flags = readUInt16LE(header, at: 8)
      if flags & 0x0001 != 0 {
        throw FileFormatDetectionError.unsupportedEncryption
      }
      let compressedSize = readUInt32LE(header, at: 20)
      let uncompressedSize = readUInt32LE(header, at: 24)
      let nameLength = Int(readUInt16LE(header, at: 28))
      let extraLength = Int(readUInt16LE(header, at: 30))
      let commentLength = Int(readUInt16LE(header, at: 32))
      let localHeaderOffset = readUInt32LE(header, at: 42)
      guard compressedSize != UInt32.max,
            uncompressedSize != UInt32.max,
            localHeaderOffset != UInt32.max,
            UInt64(localHeaderOffset) < directory.offset,
            nameLength > 0
      else {
        throw FileFormatDetectionError.corrupted
      }

      let name = try handle.read(upToCount: nameLength) ?? Data()
      guard name.count == nameLength, isSafeArchivePath(name) else {
        throw FileFormatDetectionError.corrupted
      }
      let skip = UInt64(extraLength + commentLength)
      let nextOffset = try handle.offset() + skip
      guard nextOffset <= endOffset else {
        throw FileFormatDetectionError.corrupted
      }
      try handle.seek(toOffset: nextOffset)

      let (nextTotal, overflow) = totalUncompressed.addingReportingOverflow(
        UInt64(uncompressedSize)
      )
      guard !overflow else { throw FileFormatDetectionError.securityLimit }
      totalUncompressed = nextTotal
      guard totalUncompressed <= maxDecompressedSizeBytes else {
        throw FileFormatDetectionError.securityLimit
      }
    }

    guard try handle.offset() == endOffset else {
      throw FileFormatDetectionError.corrupted
    }
  }

  private static func isSafeArchivePath(_ data: Data) -> Bool {
    guard !data.isEmpty,
          data.first != 0x2F,
          data.first != 0x5C,
          !data.contains(0)
    else {
      return false
    }
    let path = String(decoding: data, as: UTF8.self)
    if path.count >= 2 {
      let second = path.index(after: path.startIndex)
      if path[second] == ":" { return false }
    }
    return !path
      .split(omittingEmptySubsequences: false, whereSeparator: { $0 == "/" || $0 == "\\" })
      .contains("..")
  }

  private static func isStructurallyValidCompoundFile(
    prefix: Data,
    size: UInt64
  ) -> Bool {
    guard prefix.count >= 512 else { return false }
    let majorVersion = readUInt16LE(prefix, at: 26)
    let byteOrder = readUInt16LE(prefix, at: 28)
    let sectorShift = readUInt16LE(prefix, at: 30)
    let miniSectorShift = readUInt16LE(prefix, at: 32)
    let directorySectorCount = readUInt32LE(prefix, at: 40)
    let fatSectorCount = readUInt32LE(prefix, at: 44)
    let firstDirectorySector = readUInt32LE(prefix, at: 48)
    let miniStreamCutoff = readUInt32LE(prefix, at: 56)

    guard byteOrder == 0xFFFE,
          miniSectorShift == 6,
          miniStreamCutoff == 4096,
          (majorVersion == 3 || majorVersion == 4),
          (majorVersion != 3 || sectorShift == 9),
          (majorVersion != 4 || sectorShift == 12)
    else {
      return false
    }

    let sectorSize = UInt64(1) << sectorShift
    guard size >= sectorSize * 2,
          size % sectorSize == 0,
          (majorVersion != 3 || directorySectorCount == 0)
    else {
      return false
    }
    let sectorCount = size / sectorSize - 1
    return fatSectorCount > 0
      && UInt64(fatSectorCount) <= sectorCount
      && firstDirectorySector < 0xFFFFFFFA
      && UInt64(firstDirectorySector) < sectorCount
  }

  private static func readUInt16LE(_ data: Data, at offset: Int) -> UInt16 {
    UInt16(data[offset]) | (UInt16(data[offset + 1]) << 8)
  }

  private static func readUInt32LE(_ data: Data, at offset: Int) -> UInt32 {
    UInt32(data[offset])
      | (UInt32(data[offset + 1]) << 8)
      | (UInt32(data[offset + 2]) << 16)
      | (UInt32(data[offset + 3]) << 24)
  }

  private static let encryptedOOXMLFormats: Set<ResolvedFormat> = [
    .docx, .xlsx, .pptx, .ppsx,
  ]
}

private extension SupportedFormat {
  var resolved: ResolvedFormat? {
    ResolvedFormat(fromString: stringValue)
  }
}
