import Foundation

@main struct MetadataTests {
  static var assertions = 0
  static func check(_ value: Bool, _ message: String) {
    assertions += 1
    if !value { fatalError(message) }
  }
  static func main() {
    let visible = NitroLibreOfficePartMetadata(visible: true, rightToLeft: false, masterPageCount: 0, mode: 0)
    let hidden = NitroLibreOfficePartMetadata(visible: false, rightToLeft: true, masterPageCount: 0, mode: 0)
    var names: [Int: String] = [0: "Summary", 1: "Hidden", 2: "Transient"]
    var infos: [Int: NitroLibreOfficePartMetadata] = [0: visible, 1: hidden, 3: visible]
    var nameReads = [0, 0, 0, 0], infoReads = [0, 0, 0, 0]
    var cache = NitroLibreOfficePartMetadataCache(partCount: 4, isWorksheet: true)
    let first = cache.load(
      readName: { nameReads[$0] += 1; return names[$0] },
      readInfo: { infoReads[$0] += 1; return infos[$0] }
    )
    check(first.parts.map(\.enginePart) == [0, 1], "no synthetic descriptor for unread info/name")
    check(first.parts.filter(\.visible).map(\.enginePart) == [0], "known visible only")
    check(!first.complete, "failed scan is never trustworthy complete cache")
    check(first.names[2] == "Transient" && first.names[3] == nil, "only actual read names")
    check(first.names[3] ?? "" == "", "unknown name is empty, not invented Sheet4")
    check(resolveLibreOfficeWorksheetTarget("hidden", names: first.names) == 1, "hidden explicit name")
    check(resolveLibreOfficeWorksheetTarget("Transient", names: first.names) == 2, "known name independent of unknown visibility")
    check(resolveLibreOfficeWorksheetTarget("LaterName", names: first.names) == nil, "failed name is not invented")
    check(first.parts[1].rightToLeft, "known hidden metadata retained")
    check(adjacentVisibleLibreOfficePart(currentPart: 0, direction: 1, parts: first.parts) == nil, "ordinary visible navigation excludes hidden/unknown")

    names[3] = "LaterName"
    infos[2] = hidden
    let second = cache.load(
      readName: { nameReads[$0] += 1; return names[$0] },
      readInfo: { infoReads[$0] += 1; return infos[$0] }
    )
    check(second.complete, "one transient failure can recover")
    check(second.parts.map(\.enginePart) == [0, 1, 2, 3], "raw part identities/count retained")
    check(second.parts.filter(\.visible).map(\.enginePart) == [0, 3], "real later visibility")
    check(second.names[3] == "LaterName", "actual later name published")
    check(nameReads == [1, 1, 1, 2], "only missing names retried once")
    check(infoReads == [1, 1, 2, 1], "only missing info retried once")
    check(resolveLibreOfficeWorksheetTarget("HIDDEN", names: second.names) == 1, "hidden case-insensitive target")
    check(resolveLibreOfficeWorksheetTarget("2", names: second.names) == 2, "hidden raw numeric identity")
    check(adjacentVisibleLibreOfficePart(currentPart: 0, direction: 1, parts: second.parts) == 3, "ordinary next skips real hidden")
    check(adjacentVisibleLibreOfficePart(currentPart: 3, direction: -1, parts: second.parts) == 0, "ordinary previous skips real hidden")
    let repeated = cache.load(readName: { _ in fatalError("cached name reread") }, readInfo: { _ in fatalError("cached metadata reread") })
    check(repeated === second && !second.retryAvailable, "same immutable completed snapshot")
    check(nameReads == [1, 1, 1, 2] && infoReads == [1, 1, 2, 1], "completed fields never reread")

    var unavailable = NitroLibreOfficePartMetadataCache(partCount: 1, isWorksheet: true)
    var failedNames = 0, failedInfos = 0
    for _ in 0..<10 {
      let s = unavailable.load(readName: { _ in failedNames += 1; return nil }, readInfo: { _ in failedInfos += 1; return nil })
      check(s.parts.isEmpty && s.names.isEmpty && !s.complete, "permanent unknown is not visible or complete")
    }
    check(failedNames == 2 && failedInfos == 2, "no polling/unbounded failed work")
    let exhausted = unavailable.load(readName: { _ in fatalError("exhausted reread") }, readInfo: { _ in fatalError("exhausted reread") })
    let exhaustedAgain = unavailable.load(readName: { _ in fatalError("exhausted reread") }, readInfo: { _ in fatalError("exhausted reread") })
    check(exhausted === exhaustedAgain && !exhausted.complete && !exhausted.retryAvailable,
          "exhausted snapshot reused without claiming complete")

    var emptyNames = NitroLibreOfficePartMetadataCache(partCount: 1, isWorksheet: true)
    var emptyReads = 0, verifiedInfoReads = 0
    let empty = emptyNames.load(readName: { _ in emptyReads += 1; return "" }, readInfo: { _ in verifiedInfoReads += 1; return visible })
    check(empty.parts.isEmpty && empty.names.isEmpty && !empty.complete && empty.retryAvailable,
          "empty native compatibility name is missing despite verified visible metadata")
    let recovered = emptyNames.load(readName: { _ in emptyReads += 1; return "Recovered" }, readInfo: { _ in fatalError("known visible info reread") })
    check(recovered.parts.first?.name == "Recovered" && recovered.complete && !recovered.retryAvailable,
          "empty to known recovers on one later requested read")
    check(emptyReads == 2 && verifiedInfoReads == 1, "only empty name retried")
    var permanentEmpty = NitroLibreOfficePartMetadataCache(partCount: 1, isWorksheet: true)
    var permanentReads = 0, permanentInfoReads = 0
    var lastEmpty: NitroLibreOfficePartMetadataSnapshot?
    for _ in 0..<6 {
      lastEmpty = permanentEmpty.load(readName: { _ in permanentReads += 1; return "" }, readInfo: { _ in permanentInfoReads += 1; return visible })
      check(lastEmpty!.parts.isEmpty && !lastEmpty!.complete, "permanent empty never selectable")
    }
    check(permanentReads == 2 && permanentInfoReads == 1 && !lastEmpty!.retryAvailable,
          "permanent empty is bounded and distinguished from complete")
    var spaceName = NitroLibreOfficePartMetadataCache(partCount: 1, isWorksheet: true)
    let spaces = spaceName.load(readName: { _ in " \t " }, readInfo: { _ in visible })
    check(spaces.names[0] == " \t " && spaces.parts.count == 1, "legitimate spaces not normalized away")
    let lazy = NitroLibreOfficePartMetadataCache(partCount: 4096, isWorksheet: false)
    let entries = Mirror(reflecting: lazy).children.first { $0.label == "entries" }!
    check(Mirror(reflecting: entries.value).children.isEmpty, "no eager per-part allocation on session/UI init")
    var slides = NitroLibreOfficePartMetadataCache(partCount: 1, isWorksheet: false)
    let slide = slides.load(readName: { _ in fatalError("presentation native name policy changed") }, readInfo: { _ in nil })
    check(slide.parts.count == 1 && slide.parts[0].visible, "existing nonworksheet compatibility visibility")
    check(slide.names[0] == "Slide 1" && !slide.complete, "presentation names deliberate, metadata unconfirmed")
    check(resolveLibreOfficeWorksheetTarget("Data", names: [0: "data", 1: "Data"]) == 1, "exact name before insensitive")
    check(resolveLibreOfficeWorksheetTarget("DATA", names: [1: "data", 0: "Data"]) == 0, "stable engine ordering")
    check(resolveLibreOfficeWorksheetTarget("missing", names: second.names) == nil, "invalid name remains absent")
    print("Actual Swift metadata assertions=\(assertions) failures=0")
    print("Native lookup closures are typed host inputs; no UIKit or native engine execution")
  }
}
