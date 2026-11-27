import Foundation

private var failures = 0

private func expect<T: Equatable>(
  _ actual: @autoclosure () throws -> T,
  _ expected: T,
  _ message: String
) {
  do {
    let value = try actual()
    if value == expected {
      print("PASS: \(message)")
    } else {
      failures += 1
      print("FAIL: \(message) — expected \(expected), got \(value)")
    }
  } catch {
    failures += 1
    print("FAIL: \(message) — threw \(error)")
  }
}

private func withWorkspace(_ body: (URL, URL) throws -> Void) throws {
  let root = FileManager.default.temporaryDirectory
    .appendingPathComponent("nitro-csv-tests-\(UUID().uuidString)", isDirectory: true)
  try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
  defer { try? FileManager.default.removeItem(at: root) }
  try body(root, root.appendingPathComponent("cache", isDirectory: true))
}

private let limits = DelimitedTextLimits(
  maxRows: 100,
  maxColumns: 20,
  maxPopulatedCells: 1_000,
  maxFormulaLikeCells: 100,
  maxFieldLengthBytes: 1_024,
  maxLineLengthBytes: 8_192,
  maxDecodedTextBytes: 64 * 1_024,
  maxProcessingTimeMilliseconds: 5_000
)

private let pagedTextLimits = PagedTextLimits(
  maxLineLengthBytes: 8 * 1024 * 1024,
  maxDecodedTextBytes: 32 * 1024 * 1024,
  maxProcessingTimeMilliseconds: 5_000
)

for format in ["pps", "PPS", "ppsx", "PPSX"] {
  expect(
    shouldStartLibreOfficePresentationMode(format: format),
    true,
    "presentation show format starts in presentation mode: \(format)"
  )
}
for format in ["ppt", "pptx", "odp", "docx", "unknown"] {
  expect(
    shouldStartLibreOfficePresentationMode(format: format),
    false,
    "non-show format does not start in presentation mode: \(format)"
  )
}
expect(
  libreOfficePresentationAccessibilityValue(
    presentationMode: true,
    speakerNotesVisible: false
  ),
  "Presentation mode",
  "presentation mode has an accessible state"
)
expect(
  shouldAnimateNativeDocumentNavigation(reduceMotionEnabled: false),
  true,
  "document navigation animates when Reduce Motion is disabled"
)
expect(
  shouldAnimateNativeDocumentNavigation(reduceMotionEnabled: true),
  false,
  "document navigation is immediate when Reduce Motion is enabled"
)
expect(
  libreOfficePresentationAccessibilityValue(
    presentationMode: false,
    speakerNotesVisible: true
  ),
  "Speaker notes",
  "speaker notes have an accessible state"
)
expect(
  libreOfficePresentationAccessibilityValue(
    presentationMode: false,
    speakerNotesVisible: false
  ),
  nil,
  "standard slide view has no misleading accessible mode state"
)

expect(DelimitedGridAccessibility.cellReference(row: 0, column: 0), "A1", "accessible A1 reference")
expect(
  DelimitedGridAccessibility.cellReference(row: 11, column: 26),
  "AA12",
  "accessible multi-letter column reference"
)
expect(
  DelimitedGridAccessibility.cellLabel(row: 11, column: 26),
  "Cell AA12, column AA, row 12",
  "accessible cell row and column description"
)
expect(DelimitedGridAccessibility.spokenValue(""), "Empty", "accessible empty-cell value")
let longAccessibleValue = String(repeating: "a", count: 4_095) + "🔐tail"
expect(
  DelimitedGridAccessibility.spokenValue(longAccessibleValue),
  String(repeating: "a", count: 4_095) + "🔐…",
  "accessible value bound preserves Unicode boundaries"
)
let accessibleCells = DelimitedGridAccessibility.visibleCoordinates(
  rowCount: 10_000,
  columnCount: 10_000,
  firstRow: 0,
  lastRow: 9_999,
  firstColumn: 0,
  lastColumn: 9_999
)
expect(
  accessibleCells.count,
  DelimitedGridAccessibility.maximumVisibleCells,
  "accessible visible-cell count is bounded"
)
expect(
  accessibleCells.last,
  DelimitedGridAccessibleCoordinate(row: 0, column: 1_023),
  "accessible visible cells preserve row-major order"
)
expect(
  DelimitedGridAccessibility.visibleCoordinates(
    rowCount: 5,
    columnCount: 5,
    firstRow: 4,
    lastRow: 2,
    firstColumn: 0,
    lastColumn: 1
  ).isEmpty,
  true,
  "accessible invalid windows are empty"
)

private let oleSignature = Data([
  0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1, 0, 0, 0, 0,
])

private func expectDetectionFailure(
  _ body: () throws -> Void,
  _ message: String
) {
  do {
    try body()
    failures += 1
    print("FAIL: \(message) — unexpectedly succeeded")
  } catch {
    print("PASS: \(message)")
  }
}

private func projectFixture(_ name: String) throws -> URL {
  var directory = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
  for _ in 0..<8 {
    let candidate = directory
      .appendingPathComponent("fixtures", isDirectory: true)
      .appendingPathComponent("office", isDirectory: true)
      .appendingPathComponent(name)
    if FileManager.default.fileExists(atPath: candidate.path) {
      return candidate
    }
    directory.deleteLastPathComponent()
  }
  throw NSError(
    domain: "NitroFileViewerFixtureTests",
    code: 1,
    userInfo: [NSLocalizedDescriptionKey: "Could not locate fixture \(name)"]
  )
}

for (name, expected) in [
  ("document.pdf", ResolvedFormat.pdf),
  ("document-capabilities.pdf", .pdf),
  ("document-password-aes256.pdf", .pdf),
  ("document-password-restricted-aes256.pdf", .pdf),
  ("document.doc", .doc),
  ("document-password.doc", .doc),
  ("document-unicode-password.doc", .doc),
  ("document.docx", .docx),
  ("document-password.docx", .docx),
  ("document-unicode-password.docx", .docx),
  ("document.rtf", .rtf),
  ("document.odt", .odt),
  ("document-password.odt", .odt),
  ("document-unicode-password.odt", .odt),
  ("plain-text.txt", .txt),
  ("markdown.md", .markdown),
  ("spreadsheet.xls", .xls),
  ("spreadsheet-password.xls", .xls),
  ("spreadsheet-unicode-password.xls", .xls),
  ("spreadsheet.xlsx", .xlsx),
  ("spreadsheet-password.xlsx", .xlsx),
  ("spreadsheet-unicode-password.xlsx", .xlsx),
  ("spreadsheet.ods", .ods),
  ("spreadsheet-password.ods", .ods),
  ("spreadsheet-unicode-password.ods", .ods),
  ("delimited.csv", .csv),
  ("delimited.tsv", .tsv),
  ("presentation.ppt", .ppt),
  ("presentation.pptx", .pptx),
  ("presentation-password.pptx", .pptx),
  ("presentation-unicode-password.pptx", .pptx),
  ("presentation.pps", .pps),
  ("presentation.ppsx", .ppsx),
  ("presentation-password.ppsx", .ppsx),
  ("presentation-unicode-password.ppsx", .ppsx),
  ("presentation.odp", .odp),
  ("presentation-password.odp", .odp),
  ("presentation-unicode-password.odp", .odp),
] {
  let source = try projectFixture(name)
  let bytesBefore = try Data(contentsOf: source)
  expect(
    try FileFormatDetector.detect(
      url: source,
      declared: .auto,
      displayName: name,
      textEncoding: .utf8
    ),
    expected,
    "real fixture detection for \(name)"
  )
  expect(
    try Data(contentsOf: source),
    bytesBefore,
    "real fixture source bytes remain unchanged for \(name)"
  )
}

private func expectAutoLabels(_ source: URL, _ expected: ResolvedFormat) {
  for label in ["", "Field notes", "Field notes.unknown"] {
    expect(
      try FileFormatDetector.detect(
        url: source, declared: .auto, displayName: label, textEncoding: .utf8
      ),
      expected,
      "auto format for \(source.lastPathComponent) with label \(label.debugDescription)"
    )
  }
}

for (name, expected) in [
  ("plain-text.txt", ResolvedFormat.txt),
  ("markdown.md", .markdown),
  ("delimited.csv", .csv),
  ("delimited.tsv", .tsv),
  ("presentation.pps", .pps),
  ("presentation.ppsx", .ppsx),
  ("presentation-password.ppsx", .ppsx),
] {
  expectAutoLabels(try projectFixture(name), expected)
}

let labeledDocx = try projectFixture("document.docx")
expect(
  try FileFormatDetector.detect(
    url: labeledDocx, declared: .docx, displayName: "Report.xlsx", textEncoding: .utf8
  ),
  .docx,
  "explicit DOCX ignores a contradictory recognized label"
)
for (declared, label) in [(SupportedFormat.auto, "Report.xlsx"), (.xlsx, "Report.docx")] {
  do {
    _ = try FileFormatDetector.detect(
      url: labeledDocx, declared: declared, displayName: label, textEncoding: .utf8
    )
    failures += 1
    print("FAIL: \(declared) must retain typed mismatch")
  } catch FileFormatDetectionError.signatureMismatch {
    print("PASS: \(declared) retains typed mismatch")
  } catch {
    failures += 1
    print("FAIL: \(declared) returned the wrong detection error — \(error)")
  }
}

try withWorkspace { root, _ in
  let markdown = try projectFixture("markdown.md")
  let alias = root.appendingPathComponent("notes.markdown")
  try FileManager.default.copyItem(at: markdown, to: alias)
  expectAutoLabels(alias, .markdown)

  let opaque = root.appendingPathComponent("opaque.bin")
  try FileManager.default.copyItem(at: markdown, to: opaque)
  do {
    _ = try FileFormatDetector.detect(
      url: opaque, declared: .auto, displayName: "Field notes", textEncoding: .utf8
    )
    failures += 1
    print("FAIL: opaque text has no recognized auto hint")
  } catch FileFormatDetectionError.unsupported {
    print("PASS: opaque text has no recognized auto hint")
  } catch {
    failures += 1
    print("FAIL: opaque text returned the wrong detection error — \(error)")
  }
}

try withWorkspace { root, _ in
  let bare = root.appendingPathComponent("bare.doc")
  try oleSignature.write(to: bare)
  expectDetectionFailure({
    _ = try FileFormatDetector.detect(
      url: bare,
      declared: .auto,
      displayName: bare.lastPathComponent,
      textEncoding: .utf8
    )
  }, "bare OLE signature is not enough to claim an Office format")

  let misleading = root.appendingPathComponent("renamed.xls")
  try Data(contentsOf: projectFixture("document.doc")).write(to: misleading)
  expectDetectionFailure({
    _ = try FileFormatDetector.detect(
      url: misleading,
      declared: .auto,
      displayName: misleading.lastPathComponent,
      textEncoding: .utf8
    )
  }, "legacy OLE stream markers override a misleading extension")

  let truncated = root.appendingPathComponent("truncated.docx")
  let validDocx = try Data(contentsOf: projectFixture("document.docx"))
  try validDocx.prefix(512).write(to: truncated)
  do {
    _ = try FileFormatDetector.detect(
      url: truncated,
      declared: .auto,
      displayName: truncated.lastPathComponent,
      textEncoding: .utf8
    )
    failures += 1
    print("FAIL: truncated OOXML is rejected as corrupted — unexpectedly succeeded")
  } catch FileFormatDetectionError.corrupted {
    print("PASS: truncated OOXML is rejected as corrupted")
  } catch {
    failures += 1
    print("FAIL: truncated OOXML returned the wrong detection error — \(error)")
  }

  do {
    _ = try FileFormatDetector.detect(
      url: projectFixture("document.docx"),
      declared: .auto,
      displayName: "document.docx",
      textEncoding: .utf8,
      maxDecompressedSizeBytes: 1
    )
    failures += 1
    print("FAIL: ZIP declared expansion limit — unexpectedly succeeded")
  } catch FileFormatDetectionError.securityLimit {
    print("PASS: ZIP declared expansion limit")
  } catch {
    failures += 1
    print("FAIL: ZIP expansion returned the wrong detection error — \(error)")
  }

  let centralSignature = Data([0x50, 0x4B, 0x01, 0x02])
  guard let centralRange = validDocx.range(of: centralSignature) else {
    throw NSError(domain: "NitroFileViewerFixtureTests", code: 2)
  }

  var traversingDocx = validDocx
  let nameOffset = centralRange.lowerBound + 46
  traversingDocx[nameOffset] = 0x2E
  traversingDocx[nameOffset + 1] = 0x2E
  traversingDocx[nameOffset + 2] = 0x2F
  let traversing = root.appendingPathComponent("traversing.docx")
  try traversingDocx.write(to: traversing)
  do {
    _ = try FileFormatDetector.detect(
      url: traversing,
      declared: .auto,
      displayName: traversing.lastPathComponent,
      textEncoding: .utf8
    )
    failures += 1
    print("FAIL: ZIP traversal entry rejection — unexpectedly succeeded")
  } catch FileFormatDetectionError.corrupted {
    print("PASS: ZIP traversal entry rejection")
  } catch {
    failures += 1
    print("FAIL: ZIP traversal returned the wrong detection error — \(error)")
  }

  var genericallyEncryptedDocx = validDocx
  genericallyEncryptedDocx[centralRange.lowerBound + 8] |= 0x01
  let genericEncryption = root.appendingPathComponent("generic-zip-encryption.docx")
  try genericallyEncryptedDocx.write(to: genericEncryption)
  do {
    _ = try FileFormatDetector.detect(
      url: genericEncryption,
      declared: .auto,
      displayName: genericEncryption.lastPathComponent,
      textEncoding: .utf8
    )
    failures += 1
    print("FAIL: generic ZIP encryption rejection — unexpectedly succeeded")
  } catch FileFormatDetectionError.unsupportedEncryption {
    print("PASS: generic ZIP encryption rejection")
  } catch {
    failures += 1
    print("FAIL: generic ZIP encryption returned the wrong detection error — \(error)")
  }
}

try withWorkspace { root, _ in
  let source = root.appendingPathComponent("legacy.txt")
  try Data([0x70, 0x72, 0x69, 0x63, 0x65, 0x20, 0xA3]).write(to: source)
  expect(
    try FileFormatDetector.detect(
      url: source,
      declared: .txt,
      displayName: source.lastPathComponent,
      textEncoding: .windows1252
    ),
    .txt,
    "configured Windows-1252 text detection"
  )
}

try withWorkspace { root, cache in
  let source = root.appendingPathComponent("quoted.csv")
  try Data(
    "name,note,value\nAlice,\"hello, world\",=1+1\nBob,\"two\nlines and \"\"quotes\"\"\",42\n".utf8
  ).write(to: source)
  let document = try DelimitedTextDocument.open(
    sourceURL: source,
    cacheDirectory: cache,
    format: .csv,
    encoding: .utf8,
    delimiterHint: "",
    hasHeader: true,
    limits: limits,
    isCancelled: { false }
  )
  expect(document.rowCount, 3, "quoted CSV row count")
  expect(document.columnCount, 3, "quoted CSV column count")
  expect(try document.readRow(1), ["Alice", "hello, world", "=1+1"], "quoted comma")
  expect(
    try document.readRow(2),
    ["Bob", "two\nlines and \"quotes\"", "42"],
    "embedded line break and escaped quotes"
  )
  document.close()
  expect(
    (try? FileManager.default.contentsOfDirectory(atPath: cache.path).isEmpty) ?? true,
    true,
    "private row cache cleanup"
  )
}

try withWorkspace { root, cache in
  let source = root.appendingPathComponent("utf16.tsv")
  try "city\tnote\nZürich\tcafé\n".data(using: .utf16LittleEndian)!.write(to: source)
  let document = try DelimitedTextDocument.open(
    sourceURL: source,
    cacheDirectory: cache,
    format: .tsv,
    encoding: .utf16le,
    delimiterHint: "",
    hasHeader: true,
    limits: limits,
    isCancelled: { false }
  )
  expect(try document.readRow(1), ["Zürich", "café"], "UTF-16LE TSV decoding")
  document.close()
}

try withWorkspace { root, cache in
  let source = root.appendingPathComponent("cell-limit.csv")
  try Data("a,b\n1,2\n".utf8).write(to: source)
  let cellLimits = DelimitedTextLimits(
    maxRows: 1,
    maxColumns: 20,
    maxPopulatedCells: 1_000,
    maxFormulaLikeCells: 100,
    maxFieldLengthBytes: 1_024,
    maxLineLengthBytes: 8_192,
    maxDecodedTextBytes: 64 * 1_024,
    maxProcessingTimeMilliseconds: 5_000
  )
  do {
    _ = try DelimitedTextDocument.open(
      sourceURL: source,
      cacheDirectory: cache,
      format: .csv,
      encoding: .utf8,
      delimiterHint: "",
      hasHeader: false,
      limits: cellLimits,
      isCancelled: { false }
    )
    failures += 1
    print("FAIL: CSV cell-dimension limit classification — unexpectedly succeeded")
  } catch DelimitedTextError.cellLimit {
    print("PASS: CSV cell-dimension limit classification")
  }
}

try withWorkspace { root, cache in
  let source = root.appendingPathComponent("active.csv")
  try Data("a,b\n1,2\n".utf8).write(to: source)
  let document = try DelimitedTextDocument.open(
    sourceURL: source,
    cacheDirectory: cache,
    format: .csv,
    encoding: .utf8,
    delimiterHint: "",
    hasHeader: false,
    limits: limits,
    isCancelled: { false }
  )
  let activeStore = try FileManager.default.contentsOfDirectory(
    at: cache,
    includingPropertiesForKeys: nil
  ).first { $0.pathExtension == "rows" }!
  let abandoned = cache.appendingPathComponent("table-abandoned.rows")
  try Data("stale".utf8).write(to: abandoned)

  expect(
    DelimitedTextDocument.cleanupAbandoned(in: cache),
    1,
    "explicit abandoned row-cache cleanup count"
  )
  expect(
    FileManager.default.fileExists(atPath: abandoned.path),
    false,
    "explicit abandoned row-cache cleanup"
  )
  expect(
    FileManager.default.fileExists(atPath: activeStore.path),
    true,
    "explicit cleanup preserves live row cache"
  )
  expect(try document.readRow(1), ["1", "2"], "live row cache remains readable")
  document.close()
}

try withWorkspace { root, cache in
  try FileManager.default.createDirectory(at: cache, withIntermediateDirectories: true)
  let abandoned = cache.appendingPathComponent("table-abandoned.rows")
  try Data("stale".utf8).write(to: abandoned)
  let source = root.appendingPathComponent("fresh.csv")
  try Data("a,b\n1,2\n".utf8).write(to: source)
  let document = try DelimitedTextDocument.open(
    sourceURL: source,
    cacheDirectory: cache,
    format: .csv,
    encoding: .utf8,
    delimiterHint: "",
    hasHeader: false,
    limits: limits,
    isCancelled: { false }
  )
  expect(FileManager.default.fileExists(atPath: abandoned.path), false, "abandoned cache cleanup")
  document.close()
}

try withWorkspace { root, cache in
  let source = root.appendingPathComponent("large.txt")
  let content = (0..<2_000).map { "line \($0): \(String(repeating: "x", count: 64))" }
    .joined(separator: "\n")
  try Data(content.utf8).write(to: source)
  let document = try PagedTextDocument.open(
    sourceURL: source,
    cacheDirectory: cache,
    encoding: .utf8,
    showLineNumbers: false,
    limits: pagedTextLimits,
    isCancelled: { false }
  )
  expect(document.pageCount > 1, true, "large text is split into disk-backed pages")
  expect(document.lineCount, 2_000, "large text line count")
  expect(try document.readPage(0).hasPrefix("line 0:"), true, "first text page")
  let search = try document.search(
    "LINE 1999",
    maxProcessingTimeMilliseconds: 5_000,
    isCancelled: { false }
  )
  expect(search.total, 1, "paged case-insensitive text search")
  document.close()
  expect(
    (try? FileManager.default.contentsOfDirectory(atPath: cache.path).isEmpty) ?? true,
    true,
    "private text cache cleanup"
  )
}

try withWorkspace { root, cache in
  let source = root.appendingPathComponent("numbered.txt")
  try Data("alpha\r\nbeta\rgamma\n".utf8).write(to: source)
  let document = try PagedTextDocument.open(
    sourceURL: source,
    cacheDirectory: cache,
    encoding: .utf8,
    showLineNumbers: true,
    limits: pagedTextLimits,
    isCancelled: { false }
  )
  expect(try document.readPage(0), "1\talpha\n2\tbeta\n3\tgamma\n", "paged line numbers")
  expect(try document.readPage(1), "4\t", "terminal numbered line")
  expect(document.lineCount, 4, "numbered text line count")
  document.close()
}

try withWorkspace { root, cache in
  let source = root.appendingPathComponent("active.txt")
  try Data("first\nsecond".utf8).write(to: source)
  let document = try PagedTextDocument.open(
    sourceURL: source,
    cacheDirectory: cache,
    encoding: .utf8,
    showLineNumbers: false,
    limits: pagedTextLimits,
    isCancelled: { false }
  )
  let activeStore = try FileManager.default.contentsOfDirectory(
    at: cache,
    includingPropertiesForKeys: nil
  ).first { $0.pathExtension == "pages" }!
  let abandoned = cache.appendingPathComponent("text-abandoned.pages")
  try Data("stale".utf8).write(to: abandoned)

  expect(
    PagedTextDocument.cleanupAbandoned(in: cache),
    1,
    "explicit abandoned page-cache cleanup count"
  )
  expect(
    FileManager.default.fileExists(atPath: abandoned.path),
    false,
    "explicit abandoned page-cache cleanup"
  )
  expect(
    FileManager.default.fileExists(atPath: activeStore.path),
    true,
    "explicit cleanup preserves live page cache"
  )
  expect(try document.readPage(0), "first\nsecond", "live page cache remains readable")
  document.close()
}

try withWorkspace { root, cache in
  let original = String(repeating: "é", count: 100_000)
  let source = root.appendingPathComponent("long-unicode-line.txt")
  try Data(original.utf8).write(to: source)
  let document = try PagedTextDocument.open(
    sourceURL: source,
    cacheDirectory: cache,
    encoding: .utf8,
    showLineNumbers: true,
    limits: pagedTextLimits,
    isCancelled: { false }
  )
  expect(document.pageCount > 1, true, "long Unicode line uses bounded pages")
  let rendered = try (0..<document.pageCount).map { try document.readPage($0) }.joined()
  expect(rendered, "1\t\(original)", "long Unicode line numbering across pages")
  document.close()
}

try withWorkspace { root, cache in
  try FileManager.default.createDirectory(at: cache, withIntermediateDirectories: true)
  let abandoned = cache.appendingPathComponent("text-abandoned.pages")
  try Data("stale".utf8).write(to: abandoned)
  let source = root.appendingPathComponent("malformed.txt")
  try Data([0xC3, 0x28]).write(to: source)
  do {
    _ = try PagedTextDocument.open(
      sourceURL: source,
      cacheDirectory: cache,
      encoding: .utf8,
      showLineNumbers: false,
      limits: pagedTextLimits,
      isCancelled: { false }
    )
    failures += 1
    print("FAIL: malformed paged UTF-8 rejection — unexpectedly succeeded")
  } catch PagedTextError.corrupted {
    print("PASS: malformed paged UTF-8 rejection")
  }
  expect(
    FileManager.default.fileExists(atPath: abandoned.path),
    false,
    "abandoned text cache cleanup"
  )
}

do {
  let generation = ViewerLoadGeneration()
  let first = generation.schedule()
  let replacement = generation.schedule()
  expect(
    generation.isCurrent(first),
    false,
    "only the newest queued load owns viewer state"
  )
  expect(
    generation.isCurrent(replacement),
    true,
    "replacement load owns its generation"
  )
  generation.invalidate()
  expect(
    generation.isCurrent(replacement),
    false,
    "cancellation invalidates a queued load before teardown"
  )

  let concurrentGeneration = ViewerLoadGeneration()
  let tokenLock = NSLock()
  var tokens = Set<Int>()
  DispatchQueue.concurrentPerform(iterations: 128) { _ in
    let token = concurrentGeneration.schedule()
    tokenLock.lock()
    tokens.insert(token)
    tokenLock.unlock()
  }
  expect(tokens.count, 128, "concurrent load generations are unique")
  expect(
    tokens.max(),
    concurrentGeneration.current(),
    "concurrent load generations remain monotonic"
  )
}

do {
  let coordinator = NitroLatestWinsWorkCoordinator<Int>()
  let first = coordinator.submit(1)
  expect(first != nil, true, "first latest-wins value schedules a drain")
  expect(coordinator.submit(2) == nil, true, "a running drain is not duplicated")
  expect(coordinator.submit(3) == nil, true, "a burst replaces pending work")
  if let first {
    expect(coordinator.takePending(for: first), 3, "only the newest burst value is retained")
    expect(coordinator.submit(4) == nil, true, "replacement remains owned by active drain")
    let replacement = coordinator.finishDrain(first)
    expect(replacement != nil, true, "replacement schedules one follow-up drain")
    if let replacement {
      expect(
        coordinator.takePending(for: replacement),
        4,
        "follow-up drain receives the replacement"
      )
      expect(
        coordinator.finishDrain(replacement) == nil,
        true,
        "an empty coordinator becomes idle"
      )
    }
  }

  let cleared = coordinator.submit(5)
  expect(cleared != nil, true, "an idle coordinator can be reused")
  coordinator.clearPending()
  if let cleared {
    expect(coordinator.takePending(for: cleared), nil, "clearing invalidates queued native work")
    expect(
      coordinator.finishDrain(cleared) == nil,
      true,
      "cleared work does not reschedule"
    )
  }

  let cancelled = coordinator.submit(6)
  expect(cancelled != nil, true, "work can be scheduled before cancellation")
  coordinator.cancel()
  if let cancelled {
    expect(coordinator.takePending(for: cancelled), nil, "cancellation discards pending work")
    expect(
      coordinator.finishDrain(cancelled) == nil,
      true,
      "cancellation suppresses replacement drains"
    )
  }
  expect(coordinator.submit(7) == nil, true, "a cancelled session rejects new work")
}

do {
  typealias Coordinator = NitroLatestWinsWorkCoordinator<String>
  let coordinator = Coordinator()
  var queued: [() -> Void] = []
  var operations: [String] = []
  var schedule: ((Coordinator.DrainTicket) -> Void)!
  schedule = { ticket in
    queued.append {
      if let query = coordinator.takePending(for: ticket) {
        operations.append("search:\(query)")
      }
      if let replacement = coordinator.finishDrain(ticket) {
        schedule(replacement)
      }
    }
  }
  let first = coordinator.submit("A")
  if let first { schedule(first) }
  if let beforeBarrier = coordinator.advanceBarrier() { schedule(beforeBarrier) }
  queued.append { operations.append("clear") }
  let second = coordinator.submit("B")
  if let second { schedule(second) }
  while !queued.isEmpty { queued.removeFirst()() }
  expect(
    operations,
    ["clear", "search:B"],
    "a queued drain cannot move a replacement ahead of a FIFO barrier"
  )
}

do {
  let coordinator = NitroLatestWinsWorkCoordinator<String>()
  let ticket = coordinator.submit("A")
  expect(coordinator.submit("B") == nil, true, "Writer burst reuses its active drain")
  expect(coordinator.submit("C") == nil, true, "Writer burst retains only its newest query")
  var operations: [String] = []
  if let ticket, let query = coordinator.takePending(for: ticket) {
    operations.append("clearSelection")
    operations.append("search:\(query)")
    expect(
      coordinator.finishDrain(ticket) == nil,
      true,
      "retained Writer search completes without another drain"
    )
  }
  expect(
    operations,
    ["clearSelection", "search:C"],
    "Writer selection clearing is coalesced with the retained search"
  )
}

do {
  let coordinator = NitroLatestWinsWorkCoordinator<Int>()
  let queued = coordinator.submit(1)
  expect(coordinator.advanceBarrier() == nil, true, "an idle barrier needs no extra drain")
  if let queued {
    expect(
      coordinator.takePending(for: queued),
      1,
      "a barrier without a replacement preserves earlier pending work"
    )
    expect(
      coordinator.finishDrain(queued) == nil,
      true,
      "preserved work completes its original drain"
    )
  }
}

do {
  let coordinator = NitroLatestWinsWorkCoordinator<String>()
  let first = coordinator.submit("A")
  if let first {
    expect(coordinator.takePending(for: first), "A", "the first search enters native work")
    expect(coordinator.submit("B") == nil, true, "the replacement remains pending")
    let beforeBarrier = coordinator.advanceBarrier()
    expect(beforeBarrier != nil, true, "a pending replacement is flushed before a barrier")
    expect(
      coordinator.finishDrain(first) == nil,
      true,
      "the superseded in-flight ticket cannot schedule past the barrier"
    )
    if let beforeBarrier {
      expect(
        coordinator.takePending(for: beforeBarrier),
        "B",
        "the replacement is owned by the pre-barrier drain"
      )
      expect(
        coordinator.finishDrain(beforeBarrier) == nil,
        true,
        "the pre-barrier replacement completes without another drain"
      )
    }
  }
}

do {
  let secureLinkPolicy = NitroTextInteractionPolicy(
    copyingPermitted: false,
    externalLinksPermitted: true,
    containsLinks: true
  )
  expect(
    secureLinkPolicy.enablesLinkInteraction,
    true,
    "opted-in text links work while copying remains disabled"
  )
  expect(
    secureLinkPolicy.enablesSelection,
    true,
    "text view enables interaction for an opted-in attributed link"
  )
  expect(
    secureLinkPolicy.enablesCopyAction,
    false,
    "link interaction does not weaken clipboard policy"
  )

  let inertLinkPolicy = NitroTextInteractionPolicy(
    copyingPermitted: false,
    externalLinksPermitted: false,
    containsLinks: true
  )
  expect(inertLinkPolicy.enablesSelection, false, "disabled links remain inert")
  expect(inertLinkPolicy.enablesLinkInteraction, false, "disabled links cannot activate")

  let copyOnlyPolicy = NitroTextInteractionPolicy(
    copyingPermitted: true,
    externalLinksPermitted: false,
    containsLinks: false
  )
  expect(copyOnlyPolicy.enablesSelection, true, "copy policy enables text selection")
  expect(copyOnlyPolicy.enablesCopyAction, true, "copy policy enables the clipboard action")
}

do {
  expect(
    NitroImperativeActionFailure.defaultFailure(for: .goToWorksheet).kind.rawValue,
    "WORKSHEET_NOT_FOUND",
    "worksheet navigation failures use the stable typed code"
  )
  expect(
    NitroImperativeActionFailure.unsupportedFailure(for: .goToWorksheet).kind.rawValue,
    "UNSUPPORTED_WORKBOOK_FEATURE",
    "unsupported worksheet actions remain distinct from missing worksheets"
  )
  expect(
    NitroImperativeActionFailure.defaultFailure(for: .goToSlide).kind.rawValue,
    "SLIDE_NOT_FOUND",
    "slide navigation failures use the stable typed code"
  )
  expect(
    NitroImperativeActionFailure.unsupportedFailure(for: .enterPresentationMode).kind.rawValue,
    "UNSUPPORTED_PRESENTATION_FEATURE",
    "unsupported presentation mode uses the stable typed code"
  )
  let actionFailures = NitroImperativeAction.allCases.map {
    NitroImperativeActionFailure.defaultFailure(for: $0)
  }
  expect(
    actionFailures.allSatisfy { !$0.message.isEmpty && $0.message.utf16.count <= 128 },
    true,
    "imperative failures use bounded content-free messages"
  )
}

do {
  let queue = DispatchQueue(label: "com.margelo.nitro.fileviewer.tests.watchdog")
  let watchdog = NitroParserWatchdog(queue: queue)

  let fired = DispatchSemaphore(value: 0)
  watchdog.arm(sessionId: "fires", maximumMilliseconds: 10) {
    fired.signal()
  }
  expect(
    fired.wait(timeout: .now() + 1),
    .success,
    "parser watchdog fires at its deadline"
  )

  let cancelled = DispatchSemaphore(value: 0)
  watchdog.arm(sessionId: "cancelled", maximumMilliseconds: 40) {
    cancelled.signal()
  }
  watchdog.cancel(sessionId: "cancelled")
  expect(
    cancelled.wait(timeout: .now() + 0.1),
    .timedOut,
    "parser watchdog cancellation suppresses the handler"
  )

  let replacedFirst = DispatchSemaphore(value: 0)
  let replacement = DispatchSemaphore(value: 0)
  watchdog.arm(sessionId: "old", maximumMilliseconds: 20) {
    replacedFirst.signal()
  }
  watchdog.arm(sessionId: "new", maximumMilliseconds: 40) {
    replacement.signal()
  }
  expect(
    replacedFirst.wait(timeout: .now() + 0.1),
    .timedOut,
    "rearming the parser watchdog suppresses the previous handler"
  )
  expect(
    replacement.wait(timeout: .now() + 1),
    .success,
    "the replacement parser watchdog remains active"
  )

  let sessionScoped = DispatchSemaphore(value: 0)
  watchdog.arm(sessionId: "active", maximumMilliseconds: 10) {
    sessionScoped.signal()
  }
  watchdog.cancel(sessionId: "stale")
  expect(
    sessionScoped.wait(timeout: .now() + 1),
    .success,
    "a stale session cannot cancel the active parser watchdog"
  )
}

if failures > 0 {
  print("\(failures) Swift native test(s) failed")
  exit(1)
}
print("All Swift native tests passed")
