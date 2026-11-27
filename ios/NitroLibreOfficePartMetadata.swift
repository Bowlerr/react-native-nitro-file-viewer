import Foundation

struct NitroLibreOfficePartDescriptor {
  let enginePart: Int
  let name: String
  let visible: Bool
  let rightToLeft: Bool
  let masterPageCount: Int
  let mode: Int
}

struct NitroLibreOfficePartMetadata {
  let visible: Bool
  let rightToLeft: Bool
  let masterPageCount: Int
  let mode: Int
}

final class NitroLibreOfficePartMetadataSnapshot {
  let parts: [NitroLibreOfficePartDescriptor]
  let names: [Int: String]
  let complete: Bool
  let retryAvailable: Bool

  init(parts: [NitroLibreOfficePartDescriptor], names: [Int: String],
       complete: Bool, retryAvailable: Bool) {
    self.parts = parts
    self.names = names
    self.complete = complete
    self.retryAvailable = retryAvailable
  }
}

/** Worker-owned cache. Missing fields get at most one later, explicitly requested retry. */
struct NitroLibreOfficePartMetadataCache {
  private struct Entry {
    var name: String?
    var info: NitroLibreOfficePartMetadata?
    var attempts = 0
  }

  private let isWorksheet: Bool
  private let partCount: Int
  private var entries: [Entry] = []
  private var settledSnapshot: NitroLibreOfficePartMetadataSnapshot?

  init(partCount: Int, isWorksheet: Bool) {
    self.isWorksheet = isWorksheet
    self.partCount = partCount
  }

  mutating func load(
    readName: (Int) -> String?,
    readInfo: (Int) -> NitroLibreOfficePartMetadata?
  ) -> NitroLibreOfficePartMetadataSnapshot {
    if let settledSnapshot { return settledSnapshot }
    if entries.isEmpty {
      entries = Array(repeating: Entry(), count: partCount)
    }
    for part in entries.indices {
      guard entries[part].attempts < 2,
            entries[part].name == nil || entries[part].info == nil else { continue }
      entries[part].attempts += 1
      if entries[part].name == nil {
        entries[part].name = isWorksheet
          ? readName(part).flatMap { $0.isEmpty ? nil : $0 }
          : "Slide \(part + 1)"
      }
      if entries[part].info == nil {
        entries[part].info = readInfo(part)
      }
    }

    var names: [Int: String] = [:]
    var parts: [NitroLibreOfficePartDescriptor] = []
    for (part, entry) in entries.enumerated() {
      guard let name = entry.name else { continue }
      names[part] = name
      // Retain the existing presentation compatibility fallback, never for worksheets.
      let info = entry.info ?? (isWorksheet ? nil : NitroLibreOfficePartMetadata(
        visible: true, rightToLeft: false, masterPageCount: 0, mode: 0
      ))
      guard let info else { continue }
      parts.append(NitroLibreOfficePartDescriptor(
        enginePart: part, name: name, visible: info.visible,
        rightToLeft: info.rightToLeft, masterPageCount: info.masterPageCount, mode: info.mode
      ))
    }
    let snapshot = NitroLibreOfficePartMetadataSnapshot(
      parts: parts, names: names,
      complete: entries.allSatisfy { $0.name != nil && $0.info != nil },
      retryAvailable: entries.contains {
        $0.attempts < 2 && ($0.name == nil || $0.info == nil)
      }
    )
    if !snapshot.retryAvailable { settledSnapshot = snapshot }
    return snapshot
  }
}

func resolveLibreOfficeWorksheetTarget(
  _ indexOrName: String,
  names: [Int: String]
) -> Int? {
  if let index = Int(indexOrName) {
    return names[index] == nil ? nil : index
  }
  let orderedNames = names.sorted { $0.key < $1.key }
  if let exact = orderedNames.first(where: { $0.value == indexOrName }) {
    return exact.key
  }
  return orderedNames.first {
    $0.value.caseInsensitiveCompare(indexOrName) == .orderedSame
  }?.key
}

func adjacentVisibleLibreOfficePart(
  currentPart: Int,
  direction: Int,
  parts: [NitroLibreOfficePartDescriptor]
) -> Int? {
  if direction > 0 {
    return parts.first { $0.visible && $0.enginePart > currentPart }?.enginePart
  }
  if direction < 0 {
    return parts.last { $0.visible && $0.enginePart < currentPart }?.enginePart
  }
  return nil
}
