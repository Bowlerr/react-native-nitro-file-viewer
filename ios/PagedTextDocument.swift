import Foundation

struct PagedTextLimits {
  let maxLineLengthBytes: Int
  let maxDecodedTextBytes: Int64
  let maxProcessingTimeMilliseconds: Int
}

struct PagedTextSearchHit: Equatable {
  let page: Int
  let range: NSRange
}

struct PagedTextSearchResult {
  let hits: [PagedTextSearchHit]
  let total: Int
}

enum PagedTextError: Error {
  case corrupted(String)
  case limit(String)
  case cancelled
  case timeout
}

/// Streaming, disk-backed plain-text model. Only page offsets remain resident.
final class PagedTextDocument {
  let pageCount: Int
  let lineCount: Int

  private let backingURL: URL
  private let pageOffsets: [UInt64]
  private let handle: FileHandle
  private let readLock = NSLock()
  private var closed = false

  private init(
    backingURL: URL,
    pageOffsets: [UInt64],
    lineCount: Int
  ) throws {
    self.backingURL = backingURL
    self.pageOffsets = pageOffsets
    pageCount = pageOffsets.count
    self.lineCount = lineCount
    handle = try FileHandle(forReadingFrom: backingURL)
  }

  deinit { close() }

  func readPage(_ index: Int) throws -> String {
    guard pageOffsets.indices.contains(index) else {
      throw PagedTextError.corrupted("Page index is outside the text document.")
    }
    readLock.lock()
    defer { readLock.unlock() }
    guard !closed else { throw PagedTextError.cancelled }
    try handle.seek(toOffset: pageOffsets[index])
    let length = Int(try readPagedUInt32(handle))
    guard let data = try handle.read(upToCount: length), data.count == length else {
      throw PagedTextError.corrupted("The private text cache is truncated.")
    }
    guard let text = String(data: data, encoding: .utf8) else {
      throw PagedTextError.corrupted("The private text cache contains invalid UTF-8.")
    }
    return text
  }

  func search(
    _ query: String,
    maximumStoredHits: Int = 10_000,
    maxProcessingTimeMilliseconds: Int,
    isCancelled: () -> Bool
  ) throws -> PagedTextSearchResult {
    guard !query.isEmpty else { return PagedTextSearchResult(hits: [], total: 0) }
    let started = DispatchTime.now().uptimeNanoseconds
    var hits: [PagedTextSearchHit] = []
    var total = 0
    for page in pageOffsets.indices {
      if isCancelled() { throw PagedTextError.cancelled }
      let elapsed = (DispatchTime.now().uptimeNanoseconds - started) / 1_000_000
      if elapsed > UInt64(maxProcessingTimeMilliseconds) { throw PagedTextError.timeout }
      let content = try readPage(page) as NSString
      var location = 0
      while location < content.length {
        let range = content.range(
          of: query,
          options: .caseInsensitive,
          range: NSRange(location: location, length: content.length - location)
        )
        guard range.location != NSNotFound else { break }
        total += 1
        if hits.count < maximumStoredHits {
          hits.append(PagedTextSearchHit(page: page, range: range))
        }
        location = max(NSMaxRange(range), location + 1)
      }
    }
    return PagedTextSearchResult(hits: hits, total: total)
  }

  func close() {
    readLock.lock()
    defer { readLock.unlock() }
    guard !closed else { return }
    closed = true
    try? handle.close()
    PagedTextCacheRegistry.release(backingURL)
    let directory = backingURL.deletingLastPathComponent()
    if (try? FileManager.default.contentsOfDirectory(atPath: directory.path).isEmpty) == true {
      try? FileManager.default.removeItem(at: directory)
    }
  }

  static func open(
    sourceURL: URL,
    cacheDirectory: URL,
    encoding: TextEncoding,
    showLineNumbers: Bool,
    limits: PagedTextLimits,
    isCancelled: () -> Bool
  ) throws -> PagedTextDocument {
    try FileManager.default.createDirectory(
      at: cacheDirectory,
      withIntermediateDirectories: true
    )
    var resourceValues = URLResourceValues()
    resourceValues.isExcludedFromBackup = true
    var mutableDirectory = cacheDirectory
    try? mutableDirectory.setResourceValues(resourceValues)
    let outputURL = try PagedTextCacheRegistry.create(in: cacheDirectory)

    do {
      let output = try FileHandle(forWritingTo: outputURL)
      defer { try? output.close() }
      let input = try PagedTextUnitReader(url: sourceURL, encoding: encoding)
      var offsets: [UInt64] = []
      offsets.reserveCapacity(256)
      var pageUnits: [UInt16] = []
      pageUnits.reserveCapacity(64 * 1024)
      var lineNumber = 1
      var linesInPage = 0
      var currentLineBytes = 0
      var decodedBytes: Int64 = 0
      var previousWasCarriageReturn = false
      var finalUnitWasNewline = false
      var pageStartsAtLineStart = true
      var pageStartLineNumber = 1
      var utf8ContinuationBytes = 0
      let started = DispatchTime.now().uptimeNanoseconds

      func checkState() throws {
        if isCancelled() { throw PagedTextError.cancelled }
        let elapsed = (DispatchTime.now().uptimeNanoseconds - started) / 1_000_000
        if elapsed > UInt64(limits.maxProcessingTimeMilliseconds) {
          throw PagedTextError.timeout
        }
      }

      func flushPage() throws {
        if pageUnits.isEmpty, !offsets.isEmpty { return }
        guard let decoded = encoding.decode(units: pageUnits) else {
          throw PagedTextError.corrupted("The text does not match the configured encoding.")
        }
        decodedBytes += Int64(decoded.utf8.count)
        if decodedBytes > limits.maxDecodedTextBytes {
          throw PagedTextError.limit("The text document exceeds maxDecodedTextBytes.")
        }
        let rendered: String
        if showLineNumbers {
          rendered = numberPage(
            decoded,
            startingAt: pageStartLineNumber,
            startsAtLineStart: pageStartsAtLineStart
          )
        } else {
          rendered = decoded
        }
        let data = Data(rendered.utf8)
        offsets.append(output.offsetInFile)
        try writePagedUInt32(UInt32(data.count), to: output)
        try output.write(contentsOf: data)
        pageUnits.removeAll(keepingCapacity: true)
        linesInPage = 0
        pageStartsAtLineStart = currentLineBytes == 0
        pageStartLineNumber = lineNumber
      }

      while let rawUnit = try input.readUnit() {
        try checkState()
        var unit = rawUnit
        if previousWasCarriageReturn {
          previousWasCarriageReturn = false
          if unit == 0x0A { continue }
        }
        if unit == 0x0D {
          unit = 0x0A
          previousWasCarriageReturn = true
        }
        pageUnits.append(unit)
        encoding.updateUTF8ContinuationCount(unit: unit, count: &utf8ContinuationBytes)
        currentLineBytes += encoding.decodedByteWidth(of: unit)
        if currentLineBytes > limits.maxLineLengthBytes {
          throw PagedTextError.limit("A text line exceeds maxLineLengthBytes.")
        }
        if unit == 0x0A {
          finalUnitWasNewline = true
          lineNumber += 1
          linesInPage += 1
          currentLineBytes = 0
          if pageUnits.count >= 64 * 1024 || linesInPage >= 256 {
            try flushPage()
          }
        } else {
          finalUnitWasNewline = false
          if pageUnits.count >= 64 * 1024,
             encoding.isSafePageBoundary(after: unit, utf8ContinuationBytes: utf8ContinuationBytes) {
            try flushPage()
          }
        }
      }
      if !pageUnits.isEmpty || offsets.isEmpty { try flushPage() }
      if showLineNumbers, finalUnitWasNewline {
        // A terminal newline represents an accessible final empty line, matching
        // the small-text renderer's line-number behavior.
        try output.seekToEnd()
        offsets.append(output.offsetInFile)
        let final = Data("\(lineNumber)\t".utf8)
        try writePagedUInt32(UInt32(final.count), to: output)
        try output.write(contentsOf: final)
      }
      return try PagedTextDocument(
        backingURL: outputURL,
        pageOffsets: offsets,
        lineCount: lineNumber
      )
    } catch {
      PagedTextCacheRegistry.release(outputURL)
      throw error
    }
  }

  @discardableResult
  static func cleanupAbandoned(in cacheDirectory: URL) -> Int {
    PagedTextCacheRegistry.cleanup(cacheDirectory)
  }
}

private enum PagedTextCacheRegistry {
  private static let lock = NSLock()
  private static var activePaths = Set<String>()

  static func create(in directory: URL) throws -> URL {
    lock.lock()
    defer { lock.unlock() }
    _ = cleanupLocked(directory)
    let file = directory.appendingPathComponent("text-\(UUID().uuidString).pages")
    guard FileManager.default.createFile(atPath: file.path, contents: nil) else {
      throw PagedTextError.corrupted("Could not create the private text cache.")
    }
    activePaths.insert(pathKey(file))
    return file
  }

  static func cleanup(_ directory: URL) -> Int {
    lock.lock()
    defer { lock.unlock() }
    return cleanupLocked(directory)
  }

  private static func cleanupLocked(_ directory: URL) -> Int {
    guard let contents = try? FileManager.default.contentsOfDirectory(
      at: directory,
      includingPropertiesForKeys: nil
    ) else { return 0 }
    var removed = 0
    for file in contents
    where file.lastPathComponent.hasPrefix("text-") && file.pathExtension == "pages" {
      guard !activePaths.contains(pathKey(file)) else { continue }
      if (try? FileManager.default.removeItem(at: file)) != nil { removed += 1 }
    }
    return removed
  }

  static func release(_ file: URL) {
    lock.lock()
    defer { lock.unlock() }
    _ = activePaths.remove(pathKey(file))
    try? FileManager.default.removeItem(at: file)
  }

  private static func pathKey(_ file: URL) -> String {
    file.standardizedFileURL.resolvingSymlinksInPath().path
  }
}

private final class PagedTextUnitReader {
  private let handle: FileHandle
  private let encoding: TextEncoding
  private var buffer = Data()
  private var index = 0
  private var reachedEnd = false
  private var firstUnit = true

  init(url: URL, encoding: TextEncoding) throws {
    handle = try FileHandle(forReadingFrom: url)
    self.encoding = encoding
  }

  deinit { try? handle.close() }

  func readUnit() throws -> UInt16? {
    while true {
      let needed = encoding.isPagedUTF16 ? 2 : 1
      if buffer.count - index < needed {
        if reachedEnd {
          if buffer.count != index {
            throw PagedTextError.corrupted("The text ends with an incomplete code unit.")
          }
          return nil
        }
        buffer = Data(buffer[index...])
        index = 0
        let next = try handle.read(upToCount: 64 * 1024) ?? Data()
        if next.isEmpty { reachedEnd = true } else { buffer.append(next) }
        continue
      }

      let unit: UInt16
      if encoding.isPagedUTF16 {
        let first = UInt16(buffer[index])
        let second = UInt16(buffer[index + 1])
        unit = encoding == .utf16le ? first | (second << 8) : (first << 8) | second
        index += 2
      } else {
        unit = UInt16(buffer[index])
        index += 1
      }
      if firstUnit {
        firstUnit = false
        if unit == 0xFEFF || unit == 0xFFFE { continue }
      }
      return unit
    }
  }
}

private extension TextEncoding {
  var isPagedUTF16: Bool { self == .utf16le || self == .utf16be }

  var pagedStringEncoding: String.Encoding {
    switch self {
    case .utf8: return .utf8
    case .utf16le: return .utf16LittleEndian
    case .utf16be: return .utf16BigEndian
    case .windows1252: return .windowsCP1252
    case .iso88591: return .isoLatin1
    }
  }

  func decode(units: [UInt16]) -> String? {
    var data = Data()
    data.reserveCapacity(units.count * (isPagedUTF16 ? 2 : 1))
    for unit in units {
      if self == .utf16le {
        data.append(UInt8(unit & 0xFF))
        data.append(UInt8(unit >> 8))
      } else if self == .utf16be {
        data.append(UInt8(unit >> 8))
        data.append(UInt8(unit & 0xFF))
      } else {
        data.append(UInt8(truncatingIfNeeded: unit))
      }
    }
    return String(data: data, encoding: pagedStringEncoding)
  }

  func decodedByteWidth(of unit: UInt16) -> Int {
    if isPagedUTF16 { return 2 }
    if self == .utf8 { return 1 }
    return unit <= 0x7F ? 1 : String(UnicodeScalar(unit)!).utf8.count
  }

  func updateUTF8ContinuationCount(unit: UInt16, count: inout Int) {
    guard self == .utf8 else { return }
    let byte = UInt8(truncatingIfNeeded: unit)
    if count > 0 {
      if (0x80...0xBF).contains(byte) { count -= 1 } else { count = 0 }
      return
    }
    switch byte {
    case 0xC2...0xDF: count = 1
    case 0xE0...0xEF: count = 2
    case 0xF0...0xF4: count = 3
    default: count = 0
    }
  }

  func isSafePageBoundary(after unit: UInt16, utf8ContinuationBytes: Int) -> Bool {
    if self == .utf8 { return utf8ContinuationBytes == 0 }
    if isPagedUTF16 { return !(0xD800...0xDBFF).contains(unit) }
    return true
  }
}

private func numberPage(
  _ text: String,
  startingAt firstLine: Int,
  startsAtLineStart: Bool
) -> String {
  var rendered = ""
  rendered.reserveCapacity(text.utf8.count + 64)
  var lineNumber = firstLine
  var atLineStart = startsAtLineStart
  for character in text {
    if atLineStart {
      rendered.append("\(lineNumber)\t")
      atLineStart = false
    }
    rendered.append(character)
    if character == "\n" {
      lineNumber += 1
      atLineStart = true
    }
  }
  return rendered
}

private func writePagedUInt32(_ value: UInt32, to handle: FileHandle) throws {
  var bigEndian = value.bigEndian
  try withUnsafeBytes(of: &bigEndian) { bytes in
    try handle.write(contentsOf: Data(bytes))
  }
}

private func readPagedUInt32(_ handle: FileHandle) throws -> UInt32 {
  guard let data = try handle.read(upToCount: 4), data.count == 4 else {
    throw PagedTextError.corrupted("The private text cache is truncated.")
  }
  return data.reduce(UInt32(0)) { ($0 << 8) | UInt32($1) }
}
