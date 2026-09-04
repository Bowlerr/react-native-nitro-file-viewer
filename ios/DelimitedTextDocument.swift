import Foundation

struct DelimitedTextLimits {
  let maxRows: Int
  let maxColumns: Int
  let maxPopulatedCells: Int
  let maxFormulaLikeCells: Int
  let maxFieldLengthBytes: Int
  let maxLineLengthBytes: Int
  let maxDecodedTextBytes: Int64
  let maxProcessingTimeMilliseconds: Int
}

enum DelimitedTextError: Error {
  case corrupted(String)
  case limit(String)
  case cellLimit(String)
  case cancelled
  case timeout
}

/// A streaming, disk-backed CSV/TSV model. Only row offsets remain resident.
final class DelimitedTextDocument {
  let rowCount: Int
  let columnCount: Int
  let delimiter: UInt16
  let hasHeader: Bool

  private let backingURL: URL
  private let rowOffsets: [UInt64]
  private let handle: FileHandle
  private let readLock = NSLock()
  private var closed = false

  private init(
    backingURL: URL,
    rowOffsets: [UInt64],
    columnCount: Int,
    delimiter: UInt16,
    hasHeader: Bool
  ) throws {
    self.backingURL = backingURL
    self.rowOffsets = rowOffsets
    rowCount = rowOffsets.count
    self.columnCount = columnCount
    self.delimiter = delimiter
    self.hasHeader = hasHeader
    handle = try FileHandle(forReadingFrom: backingURL)
  }

  deinit { close() }

  /// Removes row stores left by a terminated process without touching stores
  /// owned by another live viewer in this process.
  @discardableResult
  static func cleanupAbandoned(in cacheDirectory: URL) -> Int {
    DelimitedCacheRegistry.cleanupAbandoned(in: cacheDirectory)
  }

  func readRow(_ index: Int) throws -> [String] {
    guard rowOffsets.indices.contains(index) else {
      throw DelimitedTextError.corrupted("Row index is outside the document.")
    }
    return try readLock.withLock {
      guard !closed else { throw DelimitedTextError.cancelled }
      try handle.seek(toOffset: rowOffsets[index])
      let fieldCount = Int(try readUInt32(handle))
      var fields: [String] = []
      fields.reserveCapacity(fieldCount)
      for _ in 0..<fieldCount {
        let length = Int(try readUInt32(handle))
        guard let data = try handle.read(upToCount: length), data.count == length else {
          throw DelimitedTextError.corrupted("The private row cache is truncated.")
        }
        guard let value = String(data: data, encoding: .utf8) else {
          throw DelimitedTextError.corrupted("The private row cache contains invalid UTF-8.")
        }
        fields.append(value)
      }
      return fields
    }
  }

  func close() {
    readLock.withLock {
      guard !closed else { return }
      closed = true
      try? handle.close()
      DelimitedCacheRegistry.release(backingURL)
      let directory = backingURL.deletingLastPathComponent()
      if (try? FileManager.default.contentsOfDirectory(atPath: directory.path).isEmpty) == true {
        try? FileManager.default.removeItem(at: directory)
      }
    }
  }

  static func open(
    sourceURL: URL,
    cacheDirectory: URL,
    format: ResolvedFormat,
    encoding: TextEncoding,
    delimiterHint: String,
    hasHeader: Bool,
    limits: DelimitedTextLimits,
    isCancelled: () -> Bool
  ) throws -> DelimitedTextDocument {
    try FileManager.default.createDirectory(
      at: cacheDirectory,
      withIntermediateDirectories: true
    )
    var resourceValues = URLResourceValues()
    resourceValues.isExcludedFromBackup = true
    var mutableDirectory = cacheDirectory
    try? mutableDirectory.setResourceValues(resourceValues)

    let delimiter: UInt16
    if let hint = delimiterHint.utf16.first {
      delimiter = hint
    } else {
      delimiter = try detectDelimiter(
        sourceURL: sourceURL,
        encoding: encoding,
        format: format
      )
    }
    let outputURL = try DelimitedCacheRegistry.create(in: cacheDirectory)

    do {
      let output = try FileHandle(forWritingTo: outputURL)
      defer { try? output.close() }
      let input = try DelimitedUnitReader(url: sourceURL, encoding: encoding)
      let parser = StreamingDelimitedParser(
        reader: input,
        delimiter: delimiter,
        encoding: encoding,
        maxFieldLengthBytes: limits.maxFieldLengthBytes,
        maxLineLengthBytes: limits.maxLineLengthBytes
      )
      var offsets: [UInt64] = []
      offsets.reserveCapacity(min(limits.maxRows, 65_536))
      var maximumColumns = 0
      var populatedCells = 0
      var formulaLikeCells = 0
      var decodedBytes: Int64 = 0
      let started = DispatchTime.now().uptimeNanoseconds

      while let row = try parser.nextRow() {
        if isCancelled() { throw DelimitedTextError.cancelled }
        let elapsed = (DispatchTime.now().uptimeNanoseconds - started) / 1_000_000
        if elapsed > UInt64(limits.maxProcessingTimeMilliseconds) {
          throw DelimitedTextError.timeout
        }
        if offsets.count >= limits.maxRows {
          throw DelimitedTextError.cellLimit("CSV exceeds maxRowCount.")
        }
        if row.count > limits.maxColumns {
          throw DelimitedTextError.cellLimit("CSV exceeds maxColumnCount.")
        }

        var encodedFields: [Data] = []
        encodedFields.reserveCapacity(row.count)
        var lineBytes = 0
        for fieldData in row {
          guard let field = String(data: fieldData, encoding: encoding.stringEncoding) else {
            throw DelimitedTextError.corrupted("A CSV field does not match the configured encoding.")
          }
          let encoded = Data(field.utf8)
          if encoded.count > limits.maxFieldLengthBytes {
            throw DelimitedTextError.limit("CSV field exceeds maxFieldLengthBytes.")
          }
          lineBytes += encoded.count
          decodedBytes += Int64(encoded.count)
          if !field.isEmpty { populatedCells += 1 }
          if let first = field.first, "=+-@".contains(first) { formulaLikeCells += 1 }
          encodedFields.append(encoded)
        }
        if lineBytes > limits.maxLineLengthBytes {
          throw DelimitedTextError.limit("CSV row exceeds maxLineLengthBytes.")
        }
        if decodedBytes > limits.maxDecodedTextBytes {
          throw DelimitedTextError.limit("CSV exceeds maxDecodedTextBytes.")
        }
        if populatedCells > limits.maxPopulatedCells {
          throw DelimitedTextError.cellLimit("CSV exceeds maxPopulatedCells.")
        }
        if formulaLikeCells > limits.maxFormulaLikeCells {
          throw DelimitedTextError.limit("CSV exceeds maxFormulaCount.")
        }

        offsets.append(output.offsetInFile)
        try writeUInt32(UInt32(encodedFields.count), to: output)
        for encoded in encodedFields {
          try writeUInt32(UInt32(encoded.count), to: output)
          try output.write(contentsOf: encoded)
        }
        maximumColumns = max(maximumColumns, encodedFields.count)
      }

      guard !offsets.isEmpty else {
        throw DelimitedTextError.corrupted("The delimited document contains no rows.")
      }
      return try DelimitedTextDocument(
        backingURL: outputURL,
        rowOffsets: offsets,
        columnCount: maximumColumns,
        delimiter: delimiter,
        hasHeader: hasHeader
      )
    } catch {
      DelimitedCacheRegistry.release(outputURL)
      throw error
    }
  }

  private static func detectDelimiter(
    sourceURL: URL,
    encoding: TextEncoding,
    format: ResolvedFormat
  ) throws -> UInt16 {
    if format == .tsv { return 0x09 }
    let candidates: [UInt16] = [0x2C, 0x3B, 0x09, 0x7C]
    var counts = Dictionary(uniqueKeysWithValues: candidates.map { ($0, 0) })
    let reader = try DelimitedUnitReader(url: sourceURL, encoding: encoding)
    var quoted = false
    var characters = 0
    var rows = 0
    while characters < 131_072, rows < 64, let unit = try reader.readUnit() {
      characters += 1
      if unit == 0x22 {
        quoted.toggle()
      } else if !quoted {
        if unit == 0x0A { rows += 1 }
        if counts[unit] != nil { counts[unit, default: 0] += 1 }
      }
    }
    return counts.max { $0.value < $1.value }.flatMap { $0.value > 0 ? $0.key : nil } ?? 0x2C
  }
}

private enum DelimitedCacheRegistry {
  private static let lock = NSLock()
  private static var activePaths = Set<String>()

  static func create(in directory: URL) throws -> URL {
    try lock.withLock {
      _ = cleanupAbandonedLocked(in: directory)
      let file = directory.appendingPathComponent("table-\(UUID().uuidString).rows")
      guard FileManager.default.createFile(atPath: file.path, contents: nil) else {
        throw DelimitedTextError.corrupted("Could not create the private row cache.")
      }
      activePaths.insert(pathKey(file))
      return file
    }
  }

  static func cleanupAbandoned(in directory: URL) -> Int {
    lock.withLock { cleanupAbandonedLocked(in: directory) }
  }

  static func release(_ file: URL) {
    lock.withLock {
      _ = activePaths.remove(pathKey(file))
      _ = try? FileManager.default.removeItem(at: file)
    }
  }

  private static func cleanupAbandonedLocked(in directory: URL) -> Int {
    guard let contents = try? FileManager.default.contentsOfDirectory(
      at: directory,
      includingPropertiesForKeys: nil
    ) else { return 0 }
    var removed = 0
    for file in contents
    where file.lastPathComponent.hasPrefix("table-") && file.pathExtension == "rows" {
      guard !activePaths.contains(pathKey(file)) else { continue }
      if (try? FileManager.default.removeItem(at: file)) != nil { removed += 1 }
    }
    return removed
  }

  private static func pathKey(_ file: URL) -> String {
    file.standardizedFileURL.resolvingSymlinksInPath().path
  }
}

private final class StreamingDelimitedParser {
  private let reader: DelimitedUnitReader
  private let delimiter: UInt16
  private let encoding: TextEncoding
  private let maxFieldLengthBytes: Int
  private let maxLineLengthBytes: Int
  private var pending: UInt16?
  private var finished = false

  init(
    reader: DelimitedUnitReader,
    delimiter: UInt16,
    encoding: TextEncoding,
    maxFieldLengthBytes: Int,
    maxLineLengthBytes: Int
  ) {
    self.reader = reader
    self.delimiter = delimiter
    self.encoding = encoding
    self.maxFieldLengthBytes = maxFieldLengthBytes
    self.maxLineLengthBytes = maxLineLengthBytes
  }

  func nextRow() throws -> [Data]? {
    if finished { return nil }
    var row: [Data] = []
    var field = Data()
    var quoted = false
    var atFieldStart = true
    var sawInput = false
    var completedBytes = 0

    while true {
      let unit: UInt16?
      if let pending {
        unit = pending
        self.pending = nil
      } else {
        unit = try reader.readUnit()
      }

      guard let unit else {
        finished = true
        if !sawInput, row.isEmpty, field.isEmpty { return nil }
        if quoted {
          throw DelimitedTextError.corrupted("CSV ended inside a quoted field.")
        }
        row.append(field)
        return row
      }
      sawInput = true

      if quoted {
        if unit == 0x22 {
          let next = try reader.readUnit()
          if next == 0x22 {
            try append(0x22, to: &field, completedBytes: completedBytes)
          } else {
            quoted = false
            pending = next
          }
        } else if unit == 0x0D {
          try append(0x0A, to: &field, completedBytes: completedBytes)
          let next = try reader.readUnit()
          if next != 0x0A { pending = next }
        } else {
          try append(unit, to: &field, completedBytes: completedBytes)
        }
        continue
      }

      switch unit {
      case 0x22 where atFieldStart:
        quoted = true
        atFieldStart = false
      case delimiter:
        row.append(field)
        completedBytes += field.count
        if completedBytes > maxLineLengthBytes {
          throw DelimitedTextError.limit("CSV row exceeds maxLineLengthBytes.")
        }
        field.removeAll(keepingCapacity: true)
        atFieldStart = true
      case 0x0A:
        row.append(field)
        return row
      case 0x0D:
        let next = try reader.readUnit()
        if next != 0x0A { pending = next }
        row.append(field)
        return row
      default:
        try append(unit, to: &field, completedBytes: completedBytes)
        atFieldStart = false
      }
    }
  }

  private func append(
    _ unit: UInt16,
    to field: inout Data,
    completedBytes: Int
  ) throws {
    encoding.append(unit: unit, to: &field)
    if field.count > maxFieldLengthBytes {
      throw DelimitedTextError.limit("CSV field exceeds maxFieldLengthBytes.")
    }
    if completedBytes + field.count > maxLineLengthBytes {
      throw DelimitedTextError.limit("CSV row exceeds maxLineLengthBytes.")
    }
  }
}

private final class DelimitedUnitReader {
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
      let needed = encoding.isUTF16 ? 2 : 1
      if buffer.count - index < needed {
        if reachedEnd {
          if buffer.count != index {
            throw DelimitedTextError.corrupted("The text ends with an incomplete code unit.")
          }
          return nil
        }
        let remaining = buffer[index...]
        buffer = Data(remaining)
        index = 0
        let next = try handle.read(upToCount: 64 * 1024) ?? Data()
        if next.isEmpty { reachedEnd = true } else { buffer.append(next) }
        continue
      }

      let unit: UInt16
      if encoding.isUTF16 {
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
  var isUTF16: Bool { self == .utf16le || self == .utf16be }

  var stringEncoding: String.Encoding {
    switch self {
    case .utf8: return .utf8
    case .utf16le: return .utf16LittleEndian
    case .utf16be: return .utf16BigEndian
    case .windows1252: return .windowsCP1252
    case .iso88591: return .isoLatin1
    }
  }

  func append(unit: UInt16, to data: inout Data) {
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
}

private func writeUInt32(_ value: UInt32, to handle: FileHandle) throws {
  var bigEndian = value.bigEndian
  try withUnsafeBytes(of: &bigEndian) { bytes in
    try handle.write(contentsOf: Data(bytes))
  }
}

private func readUInt32(_ handle: FileHandle) throws -> UInt32 {
  guard let data = try handle.read(upToCount: 4), data.count == 4 else {
    throw DelimitedTextError.corrupted("The private row cache is truncated.")
  }
  return data.reduce(UInt32(0)) { ($0 << 8) | UInt32($1) }
}

private extension NSLock {
  func withLock<T>(_ body: () throws -> T) rethrows -> T {
    lock()
    defer { unlock() }
    return try body()
  }
}
