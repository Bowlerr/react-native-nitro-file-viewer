import Foundation

@_silgen_name("LLVMFuzzerTestOneInput")
private func fuzzOneInput(_ bytes: UnsafePointer<UInt8>?, _ count: Int) -> Int32

@_silgen_name("NitroFileViewerFuzzerCleanup")
private func cleanupFuzzWorkspace()

@_silgen_name("nfv_coverage_reset_current")
private func resetCurrentCoverage()

@_silgen_name("nfv_coverage_commit_current")
private func commitCurrentCoverage() -> Int

@_silgen_name("nfv_coverage_seen_count")
private func seenCoverageCount() -> Int

@_silgen_name("nfv_coverage_guard_count")
private func coverageGuardCount() -> Int

@_silgen_name("nfv_coverage_finalize_profile")
private func finalizeCoverageProfile()

@_silgen_name("nfv_fuzz_deadline_arm")
private func armFuzzDeadline()

@_silgen_name("nfv_fuzz_deadline_disarm")
private func disarmFuzzDeadline()

@_silgen_name("nfv_fuzz_max_rss_bytes")
private func maxResidentSetSizeBytes() -> UInt

private struct DeterministicRandom {
  private var state: UInt64 = 0x4E_46_56_43_4F_56_46_5A

  mutating func next() -> UInt64 {
    state &*= 6_364_136_223_846_793_005
    state &+= 1_442_695_040_888_963_407
    return state
  }

  mutating func index(_ upperBound: Int) -> Int {
    guard upperBound > 0 else { return 0 }
    return Int(next() % UInt64(upperBound))
  }

  mutating func byte() -> UInt8 {
    UInt8(truncatingIfNeeded: next())
  }
}

private let formatSelectors: [String: UInt8] = [
  "pdf": 0, "doc": 1, "docx": 2, "rtf": 3, "odt": 4,
  "txt": 5, "md": 6, "markdown": 6, "xls": 7, "xlsx": 8,
  "ods": 9, "csv": 10, "tsv": 11, "ppt": 12, "pptx": 13,
  "pps": 14, "ppsx": 15, "odp": 16,
]

private let maximumInputBytes = 2 * 1024 * 1024

private func execute(_ input: Data) -> Int {
  autoreleasepool {
    // A duration-backed campaign performs millions of Foundation operations.
    // This command-line runner has no AppKit/UIKit event-loop pool, so without
    // a per-input pool temporary NSData/URL/parser objects survive too long.
    resetCurrentCoverage()
    armFuzzDeadline()
    input.withUnsafeBytes { rawBuffer in
      let bytes = rawBuffer.bindMemory(to: UInt8.self)
      _ = fuzzOneInput(bytes.baseAddress, bytes.count)
    }
    disarmFuzzDeadline()
    return commitCurrentCoverage()
  }
}

private func seededInput(path: String) throws -> Data {
  let url = URL(fileURLWithPath: path)
  let selector = formatSelectors[url.pathExtension.lowercased()] ?? 17
  var input = Data([selector, 0])
  input.append(try Data(contentsOf: url))
  guard input.count <= maximumInputBytes else {
    throw NSError(
      domain: "NitroFileViewerCoverageFuzz",
      code: 3,
      userInfo: [
        NSLocalizedDescriptionKey:
          "seed exceeds the \(maximumInputBytes)-byte input limit: \(path)"
      ]
    )
  }
  return input
}

private func mutate(
  corpus: [Data],
  random: inout DeterministicRandom,
  maxLength: Int
) -> Data {
  var output = corpus[random.index(corpus.count)]
  switch random.index(7) {
  case 0:
    if !output.isEmpty {
      output[random.index(output.count)] ^= random.byte() | 1
    }
  case 1:
    let insertionCount = 1 + random.index(32)
    let offset = random.index(output.count + 1)
    let inserted = (0..<insertionCount).map { _ in random.byte() }
    output.insert(contentsOf: inserted, at: offset)
  case 2:
    if !output.isEmpty {
      let start = random.index(output.count)
      let count = min(output.count - start, 1 + random.index(64))
      output.removeSubrange(start..<(start + count))
    }
  case 3:
    if !output.isEmpty {
      let start = random.index(output.count)
      let count = min(output.count - start, 1 + random.index(64))
      for index in start..<(start + count) {
        output[index] = random.byte()
      }
    }
  case 4:
    output = output.prefix(random.index(output.count + 1))
  case 5:
    let donor = corpus[random.index(corpus.count)]
    if !donor.isEmpty {
      let donorStart = random.index(donor.count)
      let donorCount = min(donor.count - donorStart, 1 + random.index(128))
      let insertion = donor[donorStart..<(donorStart + donorCount)]
      output.insert(contentsOf: insertion, at: random.index(output.count + 1))
    }
  default:
    if output.count >= 2 {
      output[0] = UInt8(random.index(18))
      output[1] = UInt8(random.index(5))
    }
  }
  if output.count > maxLength {
    output = output.prefix(maxLength)
  }
  return output
}

@main
private enum DetectorCoverageFuzzMain {
  static func main() throws {
    FileHandle.standardOutput.write(Data("IOS_FUZZ_RUNTIME_READY=1\n".utf8))
    let arguments = Array(CommandLine.arguments.dropFirst())
    guard let runsArgument = arguments.first,
          let runs = Int(runsArgument),
          runs > 0,
          arguments.count > 2,
          let durationSeconds = Int(arguments[1]),
          durationSeconds >= 0,
          durationSeconds <= 86_400
    else {
      throw NSError(
        domain: "NitroFileViewerCoverageFuzz",
        code: 2,
        userInfo: [
          NSLocalizedDescriptionKey:
            "usage: detector-coverage-fuzz <runs> <minimum-duration-seconds> <seed>..."
        ]
      )
    }

    let maxLength = maximumInputBytes
    var corpus = try arguments.dropFirst(2).map(seededInput)
    corpus.append(contentsOf: [
      Data([0, 0]),
      Data([0, 0]) + Data("%PDF-".utf8),
      Data([3, 0]) + Data("{\\rtf".utf8),
      Data([2, 0, 0x50, 0x4B, 0x03, 0x04]),
      Data([1, 0, 0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]),
    ])

    var retained: [Data] = []
    for seed in corpus where execute(seed) > 0 {
      retained.append(seed)
    }
    if retained.isEmpty { retained = corpus }

    var random = DeterministicRandom()
    var novelInputs = 0
    var executedMutations = 0
    let started = ProcessInfo.processInfo.systemUptime
    while executedMutations < runs
      || (durationSeconds > 0
        && ProcessInfo.processInfo.systemUptime - started < Double(durationSeconds))
    {
      let candidate = mutate(corpus: retained, random: &random, maxLength: maxLength)
      if execute(candidate) > 0 {
        retained.append(candidate)
        novelInputs += 1
      }
      executedMutations += 1
    }
    let elapsed = ProcessInfo.processInfo.systemUptime - started
    let seen = seenCoverageCount()
    let guards = coverageGuardCount()
    let peakRSSBytes = maxResidentSetSizeBytes()
    let maximumPeakRSSBytes: UInt = 512 * 1024 * 1024
    guard seen >= 60, guards >= seen, novelInputs > 0 else {
      fatalError(
        "Coverage instrumentation did not report detector edges: "
          + "seen=\(seen), guards=\(guards), novel=\(novelInputs), "
          + "mutations=\(executedMutations)"
      )
    }
    guard peakRSSBytes > 0, peakRSSBytes <= maximumPeakRSSBytes else {
      fatalError(
        "Coverage fuzz harness exceeded its peak RSS budget: "
          + "peak=\(peakRSSBytes), maximum=\(maximumPeakRSSBytes), "
          + "mutations=\(executedMutations)"
      )
    }
    finalizeCoverageProfile()
    cleanupFuzzWorkspace()

    print(
      "Coverage-guided detector fuzz passed \(executedMutations) mutations "
        + "(requested >=\(runs), duration >=\(durationSeconds)s); "
        + "corpus=\(retained.count), novel=\(novelInputs), "
        + "edges=\(seen)/\(guards), peakRSSBytes=\(peakRSSBytes), "
        + "elapsed=\(String(format: "%.3f", elapsed))s"
    )
  }
}
