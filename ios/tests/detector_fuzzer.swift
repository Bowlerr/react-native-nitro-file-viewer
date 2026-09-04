import Foundation

private let fuzzWorkspace: URL = {
  let url = FileManager.default.temporaryDirectory
    .appendingPathComponent(
      "nitro-file-viewer-detector-fuzz-\(ProcessInfo.processInfo.processIdentifier)",
      isDirectory: true
    )
  try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
  return url
}()

@_cdecl("NitroFileViewerFuzzerCleanup")
public func NitroFileViewerFuzzerCleanup() {
  try? FileManager.default.removeItem(at: fuzzWorkspace)
}

private let fuzzNames = [
  "input.pdf", "input.doc", "input.docx", "input.rtf", "input.odt",
  "input.txt", "input.md", "input.xls", "input.xlsx", "input.ods",
  "input.csv", "input.tsv", "input.ppt", "input.pptx", "input.pps",
  "input.ppsx", "input.odp", "input.unknown",
]

private let fuzzEncodings: [TextEncoding] = [
  .utf8, .utf16le, .utf16be, .windows1252, .iso88591,
]

private let maximumFuzzInputBytes = 2 * 1024 * 1024

/// Coverage-guided entry point for the security-sensitive format detector.
///
/// The first two input bytes select the extension and text encoding so the
/// fuzzer reaches every declared-format branch while the remaining bytes are
/// interpreted as the untrusted local file. The production detector is always
/// invoked in automatic mode, exactly as it is for the public default API.
@_cdecl("LLVMFuzzerTestOneInput")
public func LLVMFuzzerTestOneInput(
  _ bytes: UnsafePointer<UInt8>?,
  _ count: Int
) -> Int32 {
  guard count >= 0, count <= maximumFuzzInputBytes else { return 0 }
  let input = bytes.map { Data(bytes: $0, count: count) } ?? Data()
  let nameSelector = input.first.map(Int.init) ?? 0
  let encodingSelector = input.dropFirst().first.map(Int.init) ?? 0
  let payload = input.count > 2 ? Data(input.dropFirst(2)) : Data()
  let displayName = fuzzNames[nameSelector % fuzzNames.count]
  let encoding = fuzzEncodings[encodingSelector % fuzzEncodings.count]
  let target = fuzzWorkspace.appendingPathComponent("input.bin")
  let reproducer = fuzzWorkspace.appendingPathComponent("current-input.bin")

  do {
    // The project keeps release evidence and temporary work on an external
    // volume. Foundation's atomic-write helper can reject otherwise writable
    // external-volume destinations, while this single-threaded harness does
    // not need a rename-based transaction between iterations.
    // Preserve the complete selector-prefixed input before invoking production
    // code. If the per-input alarm or a sanitizer terminates the subprocess,
    // the abandoned workspace is an exact standalone reproducer; a successful
    // campaign removes it through NitroFileViewerFuzzerCleanup.
    try input.write(to: reproducer)
    try payload.write(to: target)
    _ = try? FileFormatDetector.detect(
      url: target,
      declared: .auto,
      displayName: displayName,
      textEncoding: encoding,
      maxDecompressedSizeBytes: 16 * 1024 * 1024
    )

    // Detection is view-only: every fuzz iteration also asserts that parsing
    // cannot modify the hostile source bytes.
    if try Data(contentsOf: target) != payload {
      fatalError("FileFormatDetector modified its source")
    }
  } catch {
    fatalError("Detector fuzz workspace I/O failed")
  }
  return 0
}
