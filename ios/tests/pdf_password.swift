import Foundation
import PDFKit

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
    domain: "NitroFileViewerPDFPasswordTests",
    code: 1,
    userInfo: [NSLocalizedDescriptionKey: "Could not locate fixture \(name)"]
  )
}

private func require(_ condition: @autoclosure () -> Bool, _ message: String) {
  guard condition() else {
    fputs("FAIL: \(message)\n", stderr)
    exit(1)
  }
  print("PASS: \(message)")
}

let fixture = try projectFixture("document-password-aes256.pdf")
let bytesBefore = try Data(contentsOf: fixture)
guard let document = PDFDocument(url: fixture) else {
  fputs("FAIL: PDFKit could not create the encrypted document\n", stderr)
  exit(1)
}

require(document.isEncrypted, "PDFKit reports intrinsic encryption")
require(document.isLocked, "PDFKit initially locks the encrypted document")
require(!document.unlock(withPassword: "definitely-wrong-password"), "wrong password is rejected")
require(document.isLocked, "document remains locked after a wrong password")
require(document.unlock(withPassword: "nitro-viewer"), "documented password is accepted")
require(!document.isLocked, "document unlocks only after the documented password")
require(document.pageCount == 2, "unlocked PDF exposes both expected pages")

let bytesAfter = try Data(contentsOf: fixture)
require(bytesBefore == bytesAfter, "password attempts do not mutate source bytes")
print("All PDFKit password tests passed")
