import Foundation

private struct DeterministicRandom {
  private var state: UInt64 = 0x4E_49_54_52_4F_46_55_5A

  mutating func next() -> UInt64 {
    state &*= 6_364_136_223_846_793_005
    state &+= 1_442_695_040_888_963_407
    return state
  }

  mutating func index(upperBound: Int) -> Int {
    guard upperBound > 0 else { return 0 }
    return Int(next() % UInt64(upperBound))
  }
}

private func fixture(_ name: String) throws -> URL {
  var directory = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
  for _ in 0..<8 {
    let candidate = directory
      .appendingPathComponent("fixtures/office", isDirectory: true)
      .appendingPathComponent(name)
    if FileManager.default.fileExists(atPath: candidate.path) {
      return candidate
    }
    directory.deleteLastPathComponent()
  }
  throw NSError(
    domain: "NitroFileViewerMutationTests",
    code: 1,
    userInfo: [NSLocalizedDescriptionKey: "Could not locate fixture \(name)"]
  )
}

private func mutate(
  _ source: Data,
  iteration: Int,
  random: inout DeterministicRandom
) -> Data {
  var output = source
  switch iteration % 4 {
  case 0:
    output = output.prefix(random.index(upperBound: output.count + 1))
  case 1:
    guard !output.isEmpty else { break }
    let changes = 1 + random.index(upperBound: min(8, output.count))
    for _ in 0..<changes {
      let offset = random.index(upperBound: output.count)
      output[offset] ^= UInt8(truncatingIfNeeded: random.next()) | 1
    }
  case 2:
    let appendedCount = random.index(upperBound: 65)
    for _ in 0..<appendedCount {
      output.append(UInt8(truncatingIfNeeded: random.next()))
    }
  default:
    guard !output.isEmpty else { break }
    let start = random.index(upperBound: output.count)
    let count = min(output.count - start, 1 + random.index(upperBound: 64))
    output.replaceSubrange(start..<(start + count), with: repeatElement(0, count: count))
  }
  return output
}

@main
private enum DetectorMutationMain {
  static func main() throws {
    let inputs = [
      "document.docx",
      "document.doc",
      "document.pdf",
      "plain-text.txt",
    ]
    let workspace = FileManager.default.temporaryDirectory
      .appendingPathComponent("nitro-detector-mutations-\(UUID().uuidString)", isDirectory: true)
    try FileManager.default.createDirectory(at: workspace, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: workspace) }

    var random = DeterministicRandom()
    var executions = 0
    let started = ProcessInfo.processInfo.systemUptime

    for name in inputs {
      let original = try Data(contentsOf: fixture(name))
      let target = workspace.appendingPathComponent(name)
      for iteration in 0..<128 {
        let candidate = mutate(original, iteration: iteration, random: &random)
        try candidate.write(to: target, options: .atomic)
        _ = try? FileFormatDetector.detect(
          url: target,
          declared: .auto,
          displayName: name,
          textEncoding: .utf8,
          maxDecompressedSizeBytes: 16 * 1024 * 1024
        )
        guard try Data(contentsOf: target) == candidate else {
          fatalError("Detector modified mutation \(iteration) of \(name)")
        }
        executions += 1
      }
    }

    let elapsed = ProcessInfo.processInfo.systemUptime - started
    guard elapsed < 20 else {
      fatalError("Mutation smoke suite exceeded its 20-second ceiling: \(elapsed)s")
    }
    print("Detector mutation smoke passed \(executions) inputs in \(String(format: "%.3f", elapsed))s")
  }
}
