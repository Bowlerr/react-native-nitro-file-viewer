import UIKit
import XCTest

private func enterPassword(
  _ password: String,
  into field: XCUIElement,
  in app: XCUIApplication,
  file: StaticString,
  line: UInt
) {
  guard password.unicodeScalars.contains(where: { $0.value >= 0x80 }) else {
    field.tap()
    field.typeText(password)
    return
  }

  func waitForSecureLength(_ expected: Int) -> Bool {
    let ready = XCTNSPredicateExpectation(
      predicate: NSPredicate { _, _ in
        guard app.state == .runningForeground, field.exists, field.isHittable else {
          return false
        }
        guard let value = field.value else { return expected == 0 }
        return (value as? String)?.count == expected
      },
      object: nil
    )
    return XCTWaiter.wait(for: [ready], timeout: 5) == .completed
  }

  // The rejection message can appear before the new field is ready for input.
  guard waitForSecureLength(0) else {
    XCUIDevice.shared.press(.home)
    XCTFail("The retry field did not become ready and empty.", file: file, line: line)
    return
  }
  field.tap()
  field.press(forDuration: 1.0)
  let paste = app.menuItems["Paste"]
  XCTAssertTrue(
    paste.waitForExistence(timeout: 5),
    "The secure password field did not expose the system Paste action.",
    file: file,
    line: line
  )
  guard paste.exists else { return }
  let pasteFrame = paste.frame
  XCTAssertFalse(
    pasteFrame.isEmpty,
    "The system Paste action did not expose a tappable frame.",
    file: file,
    line: line
  )
  guard !pasteFrame.isEmpty else { return }
  // Tapping through the MenuItem element makes XCTest treat the app's own
  // password alert as an interruption and invoke its default Cancel handler.
  // A screen coordinate targets the same system menu without dismissing the
  // alert that owns the secure field.
  app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0))
    .withOffset(CGVector(dx: pasteFrame.midX, dy: pasteFrame.midY))
    .tap()

  let allowPaste = app.buttons["Allow Paste"]
  if allowPaste.waitForExistence(timeout: 2) {
    allowPaste.tap()
  }

  // Backgrounding clears the seeded pasteboard. Let the single paste finish
  // first and keep the cleanup step even when the input never settles.
  let pasteCompleted = waitForSecureLength(password.utf16.count)
  XCUIDevice.shared.press(.home)
  let backgrounded = XCTNSPredicateExpectation(
    predicate: NSPredicate { _, _ in
      app.state != .runningForeground
    },
    object: nil
  )
  XCTAssertEqual(
    XCTWaiter.wait(for: [backgrounded], timeout: 5),
    .completed,
    "The app did not background so it could clear the E2E password pasteboard.",
    file: file,
    line: line
  )
  app.activate()
  XCTAssertTrue(
    pasteCompleted,
    "The secure field did not reach the expected length before backgrounding.",
    file: file,
    line: line
  )
  XCTAssertTrue(
    field.waitForExistence(timeout: 5),
    "The secure password field did not survive E2E pasteboard clearing.",
    file: file,
    line: line
  )
  XCTAssertTrue(
    waitForSecureLength(password.utf16.count),
    "The secure field did not reach the expected length after activation.",
    file: file,
    line: line
  )
  XCTAssertEqual(
    (field.value as? String)?.count,
    password.utf16.count,
    "The secure password field did not retain the complete Unicode password.",
    file: file,
    line: line
  )
}

private func configureE2EPasswordPasteboard(
  _ password: String?,
  for app: XCUIApplication
) {
  guard
    let password,
    password.unicodeScalars.contains(where: { $0.value >= 0x80 })
  else { return }
  app.launchEnvironment["NFV_E2E_PASTEBOARD_PASSWORD_B64"] =
    Data(password.utf8).base64EncodedString()
}

// Only repairs test input before Open. It never retries a document operation.
private func deliverExactFixtureURI(
  _ expected: String,
  read: () -> String,
  clear: (Int) -> Void,
  type: (String) -> Void,
  wait: (String) -> Bool,
  reportMismatch: (Int, String) -> Void
) -> Bool {
  guard expected.hasPrefix("fixture://"), expected.utf16.count <= 256 else {
    return false
  }
  for attempt in 1...3 {
    let current = read()
    guard current.utf16.count <= 512 else {
      reportMismatch(attempt, current)
      return false
    }
    if current != expected {
      if !current.isEmpty {
        clear(current.utf16.count + expected.utf16.count)
        guard wait("") && read().isEmpty else {
          reportMismatch(attempt, read())
          continue
        }
      }
      type(expected)
    }
    if wait(expected) && read() == expected { return true }
    reportMismatch(attempt, read())
  }
  return false
}

private enum FixtureURIEntryFailure: Error {
  case mismatch
}

private func enterVerifiedFixtureURI(
  _ uri: String,
  into field: XCUIElement,
  file: StaticString,
  line: UInt
) throws {
  let read = {
    let value = field.value as? String ?? ""
    return value == field.placeholderValue ? "" : value
  }
  let reportMismatch: (Int, String) -> Void = { attempt, actual in
    XCTContext.runActivity(named: "Fixture URI entry mismatch \(attempt)") { activity in
      let attachment = XCTAttachment(string: "Expected: \(uri)\nActual: \(actual.prefix(512))")
      attachment.lifetime = .keepAlways
      activity.add(attachment)
    }
  }
  // Repeated taps can reposition the caret. Keep focus while clearing a failed
  // delivery, and prove the field is empty before typing again.
  field.tap()
  let initial = read()
  if !initial.isEmpty && initial != uri { reportMismatch(0, initial) }
  let delivered = deliverExactFixtureURI(
    uri,
    read: read,
    clear: { count in
      field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: count))
    },
    type: { field.typeText($0) },
    wait: { expected in
      let expectation = XCTNSPredicateExpectation(
        predicate: NSPredicate { _, _ in read() == expected },
        object: nil
      )
      return XCTWaiter.wait(for: [expectation], timeout: 2) == .completed
    },
    reportMismatch: reportMismatch
  )
  guard delivered else {
    XCTFail("Fixture URI entry failed before Open. Expected \(uri); actual \(read()).", file: file, line: line)
    throw FixtureURIEntryFailure.mismatch
  }
}

private func normalizedSearchFieldValue(_ field: XCUIElement) -> String {
  let value = field.value as? String ?? ""
  return value == "Search" ? "" : value
}

private func waitForTextFieldValue(
  _ expectedValue: String,
  in field: XCUIElement,
  timeout: TimeInterval = 2
) -> Bool {
  let expectation = XCTNSPredicateExpectation(
    predicate: NSPredicate { object, _ in
      guard let field = object as? XCUIElement else { return false }
      return normalizedSearchFieldValue(field) == expectedValue
    },
    object: field
  )
  return XCTWaiter.wait(for: [expectation], timeout: timeout) == .completed
}

private func enterVerifiedSearchQuery(
  _ query: String,
  into field: XCUIElement,
  file: StaticString,
  line: UInt
) {
  for _ in 0..<3 {
    field.tap()
    let normalizedValue = normalizedSearchFieldValue(field)
    if normalizedValue != query {
      let existingCount = normalizedValue.count
      if existingCount > 0 {
        field.typeText(
          String(
            repeating: XCUIKeyboardKey.delete.rawValue,
            count: existingCount + query.count
          )
        )
        guard waitForTextFieldValue("", in: field) else { continue }
      }

      var deliveredPrefix = ""
      var deliveredExactly = true
      for character in query {
        field.typeText(String(character))
        deliveredPrefix.append(character)
        if !waitForTextFieldValue(deliveredPrefix, in: field) {
          deliveredExactly = false
          break
        }
      }
      guard deliveredExactly else { continue }
    }

    if waitForTextFieldValue(query, in: field) { return }
  }

  XCTAssertEqual(
    normalizedSearchFieldValue(field),
    query,
    "XCUITest did not deliver the complete search query.",
    file: file,
    line: line
  )
}

final class OfficeDocumentRenderingUITests: XCTestCase {
  override class func setUp() {
    super.setUp()
    let app = XCUIApplication()
    app.launchEnvironment["NFV_E2E_RESET_FIXTURES"] = "1"
    app.launch()
    XCTAssertTrue(
      app.textFields["source-uri-input"].waitForExistence(timeout: 15),
      "The example app did not complete its clean fixture staging pass."
    )
    app.terminate()
  }

  override class func tearDown() {
    let app = XCUIApplication()
    app.launch()
    XCTAssertTrue(
      app.staticTexts["e2e-fixture-integrity"].waitForExistence(timeout: 15),
      "The post-suite source-integrity check did not pass."
    )
    app.terminate()
    super.tearDown()
  }

  override func setUpWithError() throws {
    continueAfterFailure = false
  }

  override func tearDownWithError() throws {
    XCUIApplication().terminate()
  }

  func testDOC() throws {
    try assertWordDocument(fileName: "document.doc", format: "DOC")
  }

  func testDOCX() throws {
    try assertWordDocument(fileName: "document.docx", format: "DOCX")
  }

  func testRepeatedSourceReplacementAndClose() throws {
    let app = XCUIApplication()
    app.launch()
    defer { app.terminate() }

    let sourceInput = app.textFields["source-uri-input"]
    XCTAssertTrue(sourceInput.waitForExistence(timeout: 15))
    let fixtures = [
      (fileName: "document.docx", readyLabel: "Ready · DOCX"),
      (fileName: "spreadsheet.xlsx", readyLabel: "Worksheet · Summary"),
      (fileName: "presentation.pptx", readyLabel: "Slide 1 of 2"),
    ]

    // Reuse one process so replacement and close exercise native teardown.
    for _ in 0..<3 {
      for fixture in fixtures {
        try enterVerifiedFixtureURI(
          "fixture://\(fixture.fileName)",
          into: sourceInput,
          file: #filePath,
          line: #line
        )
        app.buttons["source-open-button"].tap()
        XCTAssertTrue(
          element(label: fixture.readyLabel, in: app).waitForExistence(timeout: 90),
          "Replacement source \(fixture.fileName) did not become ready."
        )
        XCTAssertTrue(
          element(label: "Rendered document viewport", in: app).waitForExistence(timeout: 90),
          "Replacement source \(fixture.fileName) did not render."
        )
      }

      sourceInput.tap()
      sourceInput.typeKey("a", modifierFlags: .command)
      sourceInput.typeKey(XCUIKeyboardKey.delete.rawValue, modifierFlags: [])
      sourceInput.typeText(" ")
      XCTAssertEqual(sourceInput.value as? String, " ")
      app.buttons["source-open-button"].tap()
      let viewerSurface = app.descendants(matching: .any)["viewer-surface"]
      let closed = XCTNSPredicateExpectation(
        predicate: NSPredicate(format: "exists == false"),
        object: viewerSurface
      )
      XCTAssertEqual(
        XCTWaiter.wait(for: [closed], timeout: 30),
        .completed,
        "Clearing the source did not close the native viewer session."
      )
    }
  }

  func testPasswordProtectedDOC() throws {
    try assertWordDocument(
      fileName: "document-password.doc",
      format: "DOC",
      password: "nitro-viewer"
    )
  }

  func testPasswordProtectedDOCX() throws {
    try assertWordDocument(
      fileName: "document-password.docx",
      format: "DOCX",
      password: "nitro-viewer"
    )
  }

  func testUnicodePasswordProtectedDOC() throws {
    try assertWordDocument(
      fileName: "document-unicode-password.doc",
      format: "DOC",
      password: "nitro-文書-🔐"
    )
  }

  func testUnicodePasswordProtectedDOCX() throws {
    try assertWordDocument(
      fileName: "document-unicode-password.docx",
      format: "DOCX",
      password: "nitro-文書-🔐"
    )
  }

  func testUnicodePasswordProtectedODT() throws {
    try assertWordDocument(
      fileName: "document-unicode-password.odt",
      format: "ODT",
      password: "nitro-文書-🔐"
    )
  }

  func testUnicodePasswordProtectedODS() throws {
    try assertWordDocument(
      fileName: "spreadsheet-unicode-password.ods",
      format: "ODS",
      password: "nitro-文書-🔐",
      searchQuery: "NFV-SHEET-SUMMARY",
      expectsReadyStatus: false
    )
  }

  private func assertWordDocument(
    fileName: String,
    format: String,
    password: String? = nil,
    searchQuery: String = "NFV-SECOND-PAGE",
    expectsReadyStatus: Bool = true,
    file: StaticString = #filePath,
    line: UInt = #line
  ) throws {
    let app = XCUIApplication()
    configureE2EPasswordPasteboard(password, for: app)
    app.launch()

    let sourceInput = app.textFields["source-uri-input"]
    XCTAssertTrue(
      sourceInput.waitForExistence(timeout: 15),
      "The example app did not expose its local-source input.",
      file: file,
      line: line
    )
    try enterVerifiedFixtureURI("fixture://\(fileName)", into: sourceInput, file: file, line: line)
    app.buttons["source-open-button"].tap()

    if let password {
      try unlockDocument(app: app, password: password, file: file, line: line)
    }

    if expectsReadyStatus {
      XCTAssertTrue(
        element(label: "Ready · \(format)", in: app).waitForExistence(timeout: 90),
        "The document did not reach the expected ready state.",
        file: file,
        line: line
      )
    }
    XCTAssertTrue(
      element(label: "Rendered document viewport", in: app)
        .waitForExistence(timeout: 90),
      "LibreOffice did not rasterize a real document tile.",
      file: file,
      line: line
    )
    XCTAssertEqual(
      app.keyboards.count,
      0,
      "Opening the document should dismiss the source keyboard.",
      file: file,
      line: line
    )

    try searchFixtureMarker(app: app, query: searchQuery, file: file, line: line)
    XCTAssertTrue(
      app.descendants(matching: .any)["viewer-surface"].exists,
      "The native viewer surface disappeared after search.",
      file: file,
      line: line
    )
  }

  private func unlockDocument(
    app: XCUIApplication,
    password: String,
    file: StaticString,
    line: UInt
  ) throws {
    let initialAlert = app.alerts["Password required"]
    XCTAssertTrue(
      initialAlert.waitForExistence(timeout: 90),
      "The encrypted document did not request a password.",
      file: file,
      line: line
    )
    let initialField = initialAlert.secureTextFields["Document password"]
    XCTAssertTrue(initialField.waitForExistence(timeout: 5), file: file, line: line)
    initialField.tap()
    initialField.typeText("definitely-wrong-password")
    initialAlert.buttons["Open"].tap()

    let rejectedMessage = element(
      label: "That password was not accepted.",
      in: app.alerts["Password required"]
    )
    XCTAssertTrue(
      rejectedMessage.waitForExistence(timeout: 90),
      "The wrong password was not rejected.",
      file: file,
      line: line
    )
    let retryAlert = app.alerts["Password required"]
    let retryField = retryAlert.secureTextFields["Document password"]
    enterPassword(password, into: retryField, in: app, file: file, line: line)
    retryAlert.buttons["Open"].tap()
  }

  private func searchFixtureMarker(
    app: XCUIApplication,
    query: String,
    file: StaticString,
    line: UInt
  ) throws {
    let searchInput = app.textFields["search-input"]
    XCTAssertTrue(
      searchInput.waitForExistence(timeout: 30),
      "The document did not expose search controls.",
      file: file,
      line: line
    )
    let toolbar = app.scrollViews["viewer-toolbar"]
    for _ in 0..<4 where !searchInput.isHittable {
      toolbar.swipeLeft()
    }
    XCTAssertTrue(searchInput.isHittable, file: file, line: line)
    enterVerifiedSearchQuery(query, into: searchInput, file: file, line: line)

    let findButton = app.buttons["search-find-button"]
    for _ in 0..<4 where !findButton.isHittable {
      toolbar.swipeLeft()
    }
    XCTAssertTrue(findButton.isHittable, file: file, line: line)
    findButton.tap()
    XCTAssertTrue(
      element(label: "Search result 1 of 1", in: app)
        .waitForExistence(timeout: 30),
      "Native full-document search did not find the fixture marker.",
      file: file,
      line: line
    )
  }

  private func element(label: String, in root: XCUIElement) -> XCUIElement {
    root.descendants(matching: .any)
      .matching(NSPredicate(format: "label == %@", label))
      .firstMatch
  }
}

class OfficeFormatMatrixUITests: XCTestCase {
  private class var completedFixtureDirectory: URL {
    FileManager.default.temporaryDirectory.appendingPathComponent(
      "nitro-file-viewer-e2e-completed-\(String(describing: self))",
      isDirectory: true
    )
  }

  class var expectedFixtureNames: Set<String> {
    [
      "delimited.csv", "delimited.tsv", "document-capabilities.pdf",
      "document-password-aes256.pdf", "document-password-restricted-aes256.pdf",
      "document-password.doc", "document-password.docx", "document-password.odt",
      "document-unicode-password.doc", "document-unicode-password.docx",
      "document-unicode-password.odt", "document.doc", "document.docx", "document.odt",
      "document.pdf", "document.rtf", "markdown.md", "plain-text.txt",
      "presentation-hidden.pptx", "presentation-password.odp",
      "presentation-password.ppsx", "presentation-password.pptx",
      "presentation-unicode-password.odp", "presentation-unicode-password.ppsx",
      "presentation-unicode-password.pptx", "presentation.odp", "presentation.pps",
      "presentation.ppsx", "presentation.ppt", "presentation.pptx",
      "spreadsheet-hidden.xlsx", "spreadsheet-password.ods", "spreadsheet-password.xls",
      "spreadsheet-password.xlsx", "spreadsheet-unicode-password.ods",
      "spreadsheet-unicode-password.xls", "spreadsheet-unicode-password.xlsx",
      "spreadsheet.ods", "spreadsheet.xls", "spreadsheet.xlsx",
    ]
  }

  fileprivate struct Fixture {
    let fileName: String
    let format: String
    let family: Family
    let password: String?

    enum Family: Equatable {
      case writer
      case spreadsheet
      case presentation
      case pdf
      case delimited
      case nativeText
    }
  }

  override class func setUp() {
    super.setUp()
    try? FileManager.default.removeItem(at: completedFixtureDirectory)
    try? FileManager.default.createDirectory(
      at: completedFixtureDirectory,
      withIntermediateDirectories: true
    )
    let app = XCUIApplication()
    app.launchEnvironment["NFV_E2E_RESET_FIXTURES"] = "1"
    app.launch()
    XCTAssertTrue(
      app.textFields["source-uri-input"].waitForExistence(timeout: 15),
      "The example app did not complete its clean full-matrix staging pass."
    )
    app.terminate()
  }

  override class func tearDown() {
    let app = XCUIApplication()
    app.launch()
    XCTAssertTrue(
      app.staticTexts["e2e-fixture-integrity"].waitForExistence(timeout: 15),
      "The full-matrix post-suite source-integrity check did not pass."
    )
    app.terminate()
    let completedFixtures = Set(
      (try? FileManager.default.contentsOfDirectory(atPath: completedFixtureDirectory.path)) ?? []
    )
    XCTAssertEqual(
      completedFixtures,
      expectedFixtureNames,
      "The full-matrix suite did not successfully exercise every manifest fixture."
    )
    try? FileManager.default.removeItem(at: completedFixtureDirectory)
    super.tearDown()
  }

  override func setUpWithError() throws {
    continueAfterFailure = false
  }

  override func tearDownWithError() throws {
    XCUIApplication().terminate()
  }

  func testUnencryptedWriterAndRTF() throws {
    try assertFixtures([
      Fixture(fileName: "document.doc", format: "DOC", family: .writer, password: nil),
      Fixture(fileName: "document.docx", format: "DOCX", family: .writer, password: nil),
      Fixture(fileName: "document.odt", format: "ODT", family: .writer, password: nil),
      Fixture(fileName: "document.rtf", format: "RTF", family: .writer, password: nil),
    ])
  }

  func testUnencryptedSpreadsheets() throws {
    try assertFixtures([
      Fixture(fileName: "spreadsheet.xls", format: "XLS", family: .spreadsheet, password: nil),
      Fixture(fileName: "spreadsheet.xlsx", format: "XLSX", family: .spreadsheet, password: nil),
      Fixture(fileName: "spreadsheet.ods", format: "ODS", family: .spreadsheet, password: nil),
    ])
  }

  func testUnencryptedPresentations() throws {
    try assertFixtures([
      Fixture(fileName: "presentation.ppt", format: "PPT", family: .presentation, password: nil),
      Fixture(fileName: "presentation.pptx", format: "PPTX", family: .presentation, password: nil),
      Fixture(fileName: "presentation.pps", format: "PPS", family: .presentation, password: nil),
      Fixture(fileName: "presentation.ppsx", format: "PPSX", family: .presentation, password: nil),
      Fixture(fileName: "presentation.odp", format: "ODP", family: .presentation, password: nil),
    ])
  }

  func testBuiltInDocumentsAndDelimitedSpreadsheets() throws {
    try assertFixtures([
      Fixture(fileName: "document.pdf", format: "PDF", family: .pdf, password: nil),
      Fixture(fileName: "plain-text.txt", format: "TXT", family: .nativeText, password: nil),
      Fixture(fileName: "markdown.md", format: "MARKDOWN", family: .nativeText, password: nil),
      Fixture(fileName: "delimited.csv", format: "CSV", family: .delimited, password: nil),
      Fixture(fileName: "delimited.tsv", format: "TSV", family: .delimited, password: nil),
    ])
  }

  func testEncryptedPDFs() throws {
    try assertFixtures([
      Fixture(
        fileName: "document-password-aes256.pdf",
        format: "PDF",
        family: .pdf,
        password: "nitro-viewer"
      ),
      Fixture(
        fileName: "document-password-restricted-aes256.pdf",
        format: "PDF",
        family: .pdf,
        password: "nitro-viewer"
      ),
    ])
  }

  func testPDFCapabilityFixture() throws {
    let app = try openFixture(
      fileName: "document-capabilities.pdf",
      readyLabel: "Ready · PDF"
    )
    defer { app.terminate() }

    XCTAssertTrue(
      element(
        label: "Nitro File Viewer PDF capability fixture · Nitro File Viewer contributors",
        in: app
      ).waitForExistence(timeout: 30)
    )
    let outline = element(label: "Document outline", in: app)
    XCTAssertTrue(outline.waitForExistence(timeout: 30))
    outline.tap()
    XCTAssertTrue(element(label: "Overview", in: app).waitForExistence(timeout: 15))
    XCTAssertTrue(element(label: "Details", in: app).waitForExistence(timeout: 15))
    element(label: "Details", in: app).tap()
    XCTAssertTrue(element(label: "Page 2 of 2", in: app).waitForExistence(timeout: 30))
    markFixtureCompleted("document-capabilities.pdf")
  }

  func testHiddenWorksheetFixture() throws {
    let app = try openFixture(
      fileName: "spreadsheet-hidden.xlsx",
      readyLabel: "Rendered document viewport"
    )
    defer { app.terminate() }

    let toolbar = app.scrollViews["viewer-toolbar"]
    let viewport = element(label: "Rendered document viewport", in: app)
    let worksheetTabs = app.collectionViews["Worksheets"].cells
    let summaryTab = worksheetTabs["Summary, worksheet 1 of 1"]
    let renderFailure = app.staticTexts.matching(
      NSPredicate(format: "label BEGINSWITH %@", "RENDERING_FAILED:")
    ).firstMatch

    func requireLiveViewport() throws {
      let usable = app.state == .runningForeground && viewport.exists && !renderFailure.exists
      _ = try XCTUnwrap(usable ? viewport : nil, "Renderer unavailable; no further worksheet commands are safe.")
    }

    func tap(_ id: String, direction: SwipeDirection) throws {
      let button = app.buttons[id]
      for _ in 0..<8 where !button.isHittable {
        try requireLiveViewport()
        if direction == .left { toolbar.swipeLeft() } else { toolbar.swipeRight() }
      }
      try requireLiveViewport()
      try XCTUnwrap(button.isHittable && button.isEnabled ? button : nil, id).tap()
    }

    func requireStatus(_ expected: String) throws {
      let match = element(label: expected, in: app)
      let outcome = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
        app.state != .runningForeground || renderFailure.exists || (match.exists && viewport.exists)
      }, object: nil)
      let settled = XCTWaiter.wait(for: [outcome], timeout: 30)
      try requireLiveViewport()
      _ = try XCTUnwrap(settled == .completed && match.exists ? match : nil, expected)
    }

    func navigate(_ id: String, to sheet: String, direction: SwipeDirection) throws {
      try tap(id, direction: direction)
      try requireStatus("Worksheet · \(sheet)")
    }

    func verifyBody(_ value: String, visit: String) throws {
      try requireLiveViewport()
      XCTAssertTrue(summaryTab.waitForExistence(timeout: 15))
      XCTAssertEqual(worksheetTabs.count, 1)
      try tap("cell-a1-button", direction: .left)
      try requireStatus("A1: \(value)")
      // Cell readback and navigation are functional evidence. Keep the actual
      // viewport for independent comparison against the source sheet.
      let image = XCTAttachment(screenshot: viewport.screenshot())
      image.name = "hidden-worksheet-\(visit)"
      image.lifetime = .keepAlways
      add(image)
    }

    try verifyBody("Nitro File Viewer spreadsheet fixture", visit: "summary-first")
    try navigate("worksheet-second-button", to: "Data 2026", direction: .left)
    try verifyBody("Date", visit: "data-hidden")
    try navigate("worksheet-first-button", to: "Summary", direction: .right)
    try verifyBody("Nitro File Viewer spreadsheet fixture", visit: "summary-return")
    XCTAssertTrue(summaryTab.isSelected)
    markFixtureCompleted("spreadsheet-hidden.xlsx")
  }

  func testHiddenSlideFixture() throws {
    let app = try openFixture(
      fileName: "presentation-hidden.pptx",
      readyLabel: "Rendered document viewport"
    )
    defer { app.terminate() }

    XCTAssertTrue(element(label: "Slide 2 of 2, hidden", in: app).waitForExistence(timeout: 30))
    let toolbar = app.scrollViews["viewer-toolbar"]
    let present = app.buttons["presentation-enter-button"]
    makeHittable(present, in: toolbar, direction: .left)
    XCTAssertTrue(present.isHittable)
    present.tap()
    let next = app.buttons["slide-next-button"]
    makeHittable(next, in: toolbar, direction: .right)
    XCTAssertTrue(next.isHittable)
    next.tap()
    XCTAssertTrue(element(label: "Slide 1 of 2", in: app).exists)
    let exit = app.buttons["presentation-exit-button"]
    makeHittable(exit, in: toolbar, direction: .left)
    XCTAssertTrue(exit.isHittable)
    exit.tap()
    makeHittable(next, in: toolbar, direction: .right)
    XCTAssertTrue(next.isHittable)
    next.tap()
    XCTAssertTrue(element(label: "Slide 2 of 2", in: app).waitForExistence(timeout: 30))
    XCTAssertEqual(element(label: "Slide 2 of 2, hidden", in: app).value as? String, "Selected")
    markFixtureCompleted("presentation-hidden.pptx")
  }

  func testEncryptedWriterFormats() throws {
    try assertFixtures(encryptedFixtures(
      stems: ["document-password", "document-unicode-password"],
      extensions: ["doc", "docx", "odt"],
      family: .writer
    ))
  }

  func testEncryptedSpreadsheetFormats() throws {
    try assertFixtures(encryptedFixtures(
      stems: ["spreadsheet-password", "spreadsheet-unicode-password"],
      extensions: ["xls", "xlsx", "ods"],
      family: .spreadsheet
    ))
  }

  func testEncryptedPresentationFormats() throws {
    try assertFixtures(encryptedFixtures(
      stems: ["presentation-password", "presentation-unicode-password"],
      extensions: ["pptx", "ppsx", "odp"],
      family: .presentation
    ))
  }

  fileprivate func encryptedFixtures(
    stems: [String],
    extensions: [String],
    family: Fixture.Family
  ) -> [Fixture] {
    stems.flatMap { stem in
      extensions.map { extension_ in
        Fixture(
          fileName: "\(stem).\(extension_)",
          format: extension_.uppercased(),
          family: family,
          password: stem.contains("unicode") ? "nitro-文書-🔐" : "nitro-viewer"
        )
      }
    }
  }

  fileprivate func assertFixtures(
    _ fixtures: [Fixture],
    file: StaticString = #filePath,
    line: UInt = #line
  ) throws {
    for fixture in fixtures {
      try XCTContext.runActivity(named: fixture.fileName) { _ in
        try assertFixture(fixture, file: file, line: line)
      }
    }
  }

  private func assertFixture(
    _ fixture: Fixture,
    file: StaticString,
    line: UInt
  ) throws {
    let app = XCUIApplication()
    configureE2EPasswordPasteboard(fixture.password, for: app)
    app.launch()
    defer { app.terminate() }

    let sourceInput = app.textFields["source-uri-input"]
    XCTAssertTrue(sourceInput.waitForExistence(timeout: 15), file: file, line: line)
    try enterVerifiedFixtureURI("fixture://\(fixture.fileName)", into: sourceInput, file: file, line: line)
    app.buttons["source-open-button"].tap()

    if let password = fixture.password {
      try unlockDocument(app: app, password: password, file: file, line: line)
    }

    if fixture.family == .delimited {
      XCTAssertTrue(
        element(label: "Worksheet · Sheet1", in: app)
          .waitForExistence(timeout: 90),
        "The delimited-text renderer did not expose its worksheet.",
        file: file,
        line: line
      )
    } else if [.nativeText, .pdf].contains(fixture.family) {
      XCTAssertTrue(
        element(label: "Ready · \(fixture.format)", in: app)
          .waitForExistence(timeout: 90),
        "The native RTF renderer did not become ready.",
        file: file,
        line: line
      )
    } else {
      XCTAssertTrue(
        element(label: "Rendered document viewport", in: app)
          .waitForExistence(timeout: 90),
        "The optional engine did not publish a rendered tile for \(fixture.fileName).",
        file: file,
        line: line
      )
    }
    XCTAssertEqual(
      app.keyboards.count,
      0,
      "Opening \(fixture.fileName) should dismiss the keyboard.",
      file: file,
      line: line
    )

    switch fixture.family {
    case .spreadsheet:
      try assertSpreadsheetNavigation(app: app, file: file, line: line)
    case .presentation:
      try assertPresentationNavigation(
        app: app,
        startsInPresentationMode: fixture.fileName.hasSuffix(".pps") ||
          fixture.fileName.hasSuffix(".ppsx"),
        file: file,
        line: line
      )
    case .pdf:
      try assertNextPageNavigation(app: app, file: file, line: line)
    case .writer:
      XCTAssertTrue(
        element(label: "Page 1 of 2", in: app).waitForExistence(timeout: 30),
        file: file,
        line: line
      )
      try assertNextPageNavigation(app: app, file: file, line: line)
      let toolbar = app.scrollViews["viewer-toolbar"]
      let previousPage = app.buttons["page-previous-button"]
      makeHittable(previousPage, in: toolbar, direction: .right)
      XCTAssertTrue(previousPage.isHittable, file: file, line: line)
      previousPage.tap()
      XCTAssertTrue(
        element(label: "Page 1 of 2", in: app).waitForExistence(timeout: 30),
        file: file,
        line: line
      )
    case .nativeText, .delimited:
      break
    }
    try searchFixtureMarker(
      app: app,
      query: searchQuery(for: fixture),
      file: file,
      line: line
    )
    XCTAssertTrue(
      app.descendants(matching: .any)["viewer-surface"].exists,
      "The native viewer surface disappeared while testing \(fixture.fileName).",
      file: file,
      line: line
    )
    markFixtureCompleted(fixture.fileName)
  }

  private func markFixtureCompleted(_ fileName: String) {
    XCTAssertTrue(Self.expectedFixtureNames.contains(fileName))
    XCTAssertTrue(
      FileManager.default.createFile(
        atPath: Self.completedFixtureDirectory.appendingPathComponent(fileName).path,
        contents: Data()
      )
    )
  }

  private func openFixture(
    fileName: String,
    readyLabel: String,
    file: StaticString = #filePath,
    line: UInt = #line
  ) throws -> XCUIApplication {
    let app = XCUIApplication()
    app.launch()
    let sourceInput = app.textFields["source-uri-input"]
    XCTAssertTrue(sourceInput.waitForExistence(timeout: 15), file: file, line: line)
    try enterVerifiedFixtureURI("fixture://\(fileName)", into: sourceInput, file: file, line: line)
    app.buttons["source-open-button"].tap()
    XCTAssertTrue(
      element(label: readyLabel, in: app).waitForExistence(timeout: 90),
      "The fixture did not reach \(readyLabel).",
      file: file,
      line: line
    )
    XCTAssertEqual(app.keyboards.count, 0, file: file, line: line)
    return app
  }

  private func unlockDocument(
    app: XCUIApplication,
    password: String,
    file: StaticString,
    line: UInt
  ) throws {
    let initialAlert = app.alerts["Password required"]
    XCTAssertTrue(initialAlert.waitForExistence(timeout: 90), file: file, line: line)
    let initialField = initialAlert.secureTextFields["Document password"]
    XCTAssertTrue(initialField.waitForExistence(timeout: 5), file: file, line: line)
    initialField.tap()
    initialField.typeText("definitely-wrong-password")
    initialAlert.buttons["Open"].tap()

    let retryAlert = app.alerts["Password required"]
    XCTAssertTrue(
      element(label: "That password was not accepted.", in: retryAlert)
        .waitForExistence(timeout: 90),
      "The wrong password was not rejected.",
      file: file,
      line: line
    )
    let retryField = retryAlert.secureTextFields["Document password"]
    enterPassword(password, into: retryField, in: app, file: file, line: line)
    retryAlert.buttons["Open"].tap()
  }

  private func assertSpreadsheetNavigation(
    app: XCUIApplication,
    file: StaticString,
    line: UInt
  ) throws {
    let toolbar = app.scrollViews["viewer-toolbar"]
    let secondSheet = app.buttons["worksheet-second-button"]
    makeHittable(secondSheet, in: toolbar, direction: .left)
    XCTAssertTrue(secondSheet.isHittable, file: file, line: line)
    secondSheet.tap()
    XCTAssertTrue(
      element(label: "Worksheet · Data 2026", in: app).waitForExistence(timeout: 30),
      file: file,
      line: line
    )

    let firstSheet = app.buttons["worksheet-first-button"]
    makeHittable(firstSheet, in: toolbar, direction: .right)
    XCTAssertTrue(firstSheet.isHittable, file: file, line: line)
    firstSheet.tap()
    XCTAssertTrue(
      element(label: "Worksheet · Summary", in: app).waitForExistence(timeout: 30),
      file: file,
      line: line
    )

    let cell = app.buttons["cell-a1-button"]
    makeHittable(cell, in: toolbar, direction: .left)
    XCTAssertTrue(cell.isHittable, file: file, line: line)
    cell.tap()
    XCTAssertTrue(
      element(label: "A1: Nitro File Viewer spreadsheet fixture", in: app)
        .waitForExistence(timeout: 30),
      file: file,
      line: line
    )

    let range = app.buttons["range-a1-b3-button"]
    makeHittable(range, in: toolbar, direction: .left)
    XCTAssertTrue(range.isHittable, file: file, line: line)
    range.tap()
  }

  private func assertPresentationNavigation(
    app: XCUIApplication,
    startsInPresentationMode: Bool,
    file: StaticString,
    line: UInt
  ) throws {
    XCTAssertTrue(
      element(label: "Slide 1 of 2", in: app).waitForExistence(timeout: 30),
      file: file,
      line: line
    )
    let toolbar = app.scrollViews["viewer-toolbar"]
    let thumbnails = element(label: "Slide thumbnails", in: app)
    let viewport = element(label: "Rendered document viewport", in: app)
    if startsInPresentationMode {
      XCTAssertFalse(
        thumbnails.waitForExistence(timeout: 1),
        "PPS/PPSX must open directly in presentation mode.",
        file: file,
        line: line
      )
      XCTAssertEqual(
        viewport.value as? String,
        "Presentation mode",
        "PPS/PPSX must announce their initial presentation state.",
        file: file,
        line: line
      )
    } else {
      XCTAssertTrue(
        thumbnails.waitForExistence(timeout: 30),
        "PPT/PPTX/ODP must open in the standard slide view.",
        file: file,
        line: line
      )
      XCTAssertNotEqual(
        viewport.value as? String,
        "Presentation mode",
        "Ordinary slide decks must not announce presentation mode before entry.",
        file: file,
        line: line
      )
    }
    let nextSlide = app.buttons["slide-next-button"]
    makeHittable(nextSlide, in: toolbar, direction: .left)
    XCTAssertTrue(nextSlide.isHittable, file: file, line: line)
    nextSlide.tap()
    XCTAssertTrue(
      element(label: "Slide 2 of 2", in: app).waitForExistence(timeout: 30),
      file: file,
      line: line
    )

    if !startsInPresentationMode {
      let present = app.buttons["presentation-enter-button"]
      makeHittable(present, in: toolbar, direction: .left)
      XCTAssertTrue(present.isHittable, file: file, line: line)
      present.tap()
      XCTAssertFalse(
        thumbnails.waitForExistence(timeout: 1),
        "Entering presentation mode must hide slide thumbnails.",
        file: file,
        line: line
      )
      XCTAssertEqual(viewport.value as? String, "Presentation mode", file: file, line: line)
    }
    let exit = app.buttons["presentation-exit-button"]
    makeHittable(exit, in: toolbar, direction: .left)
    XCTAssertTrue(exit.isHittable, file: file, line: line)
    exit.tap()
    XCTAssertTrue(
      thumbnails.waitForExistence(timeout: 30),
      "The host must be able to exit presentation mode.",
      file: file,
      line: line
    )
    XCTAssertNotEqual(viewport.value as? String, "Presentation mode", file: file, line: line)
  }

  private func assertNextPageNavigation(
    app: XCUIApplication,
    file: StaticString,
    line: UInt
  ) throws {
    let toolbar = app.scrollViews["viewer-toolbar"]
    let nextPage = app.buttons["page-next-button"]
    makeHittable(nextPage, in: toolbar, direction: .left)
    XCTAssertTrue(nextPage.isHittable, file: file, line: line)
    nextPage.tap()
    XCTAssertTrue(
      element(label: "Page 2 of 2", in: app).waitForExistence(timeout: 30),
      file: file,
      line: line
    )
  }

  private func searchFixtureMarker(
    app: XCUIApplication,
    query: String,
    file: StaticString,
    line: UInt
  ) throws {
    let toolbar = app.scrollViews["viewer-toolbar"]
    let searchInput = app.textFields["search-input"]
    XCTAssertTrue(searchInput.waitForExistence(timeout: 30), file: file, line: line)
    makeHittable(searchInput, in: toolbar, direction: .right)
    XCTAssertTrue(searchInput.isHittable, file: file, line: line)
    enterVerifiedSearchQuery(query, into: searchInput, file: file, line: line)
    let find = app.buttons["search-find-button"]
    makeHittable(find, in: toolbar, direction: .left)
    XCTAssertTrue(find.isHittable, file: file, line: line)
    find.tap()
    XCTAssertTrue(
      element(label: "Search result 1 of 1", in: app).waitForExistence(timeout: 30),
      "The family-scoped native search did not find \(query).",
      file: file,
      line: line
    )
  }

  private enum SwipeDirection: Equatable {
    case left
    case right
  }

  private func makeHittable(
    _ element: XCUIElement,
    in toolbar: XCUIElement,
    direction: SwipeDirection
  ) {
    for _ in 0..<8 where !element.isHittable {
      if direction == .left {
        toolbar.swipeLeft()
      } else {
        toolbar.swipeRight()
      }
    }
  }

  private func searchQuery(for fixture: Fixture) -> String {
    switch fixture.family {
    case .spreadsheet: return "NFV-SHEET-SUMMARY"
    case .presentation: return "NFV-SLIDE-TABLE"
    case .pdf: return "Typography"
    case .delimited: return "Alpha"
    case .nativeText:
      if fixture.fileName == "plain-text.txt" { return "NFV-TEXT-PLAIN" }
      if fixture.fileName == "markdown.md" { return "NFV-MARKDOWN-LOCAL" }
      return "NFV-SECOND-PAGE"
    case .writer: return "NFV-SECOND-PAGE"
    }
  }

  private func element(label: String, in root: XCUIElement) -> XCUIElement {
    root.descendants(matching: .any)
      .matching(NSPredicate(format: "label == %@", label))
      .firstMatch
  }
}

final class BuiltInFormatMatrixUITests: OfficeFormatMatrixUITests {
  override class var expectedFixtureNames: Set<String> {
    [
      "delimited.csv", "delimited.tsv", "document-capabilities.pdf",
      "document-password-aes256.pdf", "document-password-restricted-aes256.pdf",
      "document.pdf", "markdown.md", "plain-text.txt",
    ]
  }
}

// Select this class's testEncryptedPresentationFormats method explicitly,
// just as the built-in-only subclass uses explicit method selection. Running
// inherited unrelated methods fails the exact fixture-set guard, not silently
// broadens this two-fixture proof. The full matrix above still requires all40.
final class UnicodePresentationRecoveryUITests: OfficeFormatMatrixUITests {
  override class var expectedFixtureNames: Set<String> {
    ["presentation-unicode-password.ppsx", "presentation-unicode-password.odp"]
  }

  override func testEncryptedPresentationFormats() throws {
    try assertFixtures(encryptedFixtures(
      stems: ["presentation-unicode-password"],
      extensions: ["ppsx", "odp"],
      family: .presentation
    ))
  }
}

final class OfficePerformanceBenchmarkUITests: XCTestCase {
  override func setUpWithError() throws {
    continueAfterFailure = true
  }

  override func tearDownWithError() throws {
    XCUIApplication().terminate()
  }

  func testWriterPerformance() {
    runBenchmark(
      family: "writer",
      fixture: "benchmark-document-50-pages.docx",
      expectedBytes: 39_000,
      maximumOpenMilliseconds: 3_000,
      maximumWarmOpenMilliseconds: 1_500,
      maximumSearchMilliseconds: 1_000
    )
  }

  func testCalcPerformance() {
    runBenchmark(
      family: "calc",
      fixture: "benchmark-spreadsheet-100k-cells.xlsx",
      expectedBytes: 631_350,
      maximumOpenMilliseconds: 4_000,
      maximumWarmOpenMilliseconds: 2_000,
      maximumSearchMilliseconds: 1_500
    )
  }

  func testImpressPerformance() {
    runBenchmark(
      family: "impress-standard",
      fixture: "benchmark-presentation-100-slides-standard.pptx",
      expectedBytes: 262_282,
      maximumOpenMilliseconds: 3_000,
      maximumWarmOpenMilliseconds: 1_500,
      maximumSearchMilliseconds: 1_000
    )
  }

  func testImpressComplexObjectStressPerformance() {
    runBenchmark(
      family: "impress-complex-stress",
      fixture: "benchmark-presentation-100-slides.pptx",
      expectedBytes: 286_227,
      maximumOpenMilliseconds: 4_000,
      maximumWarmOpenMilliseconds: 3_500,
      maximumSearchMilliseconds: 1_000
    )
  }

  private func runBenchmark(
    family: String,
    fixture: String,
    expectedBytes: Int,
    maximumOpenMilliseconds: Double,
    maximumWarmOpenMilliseconds: Double,
    maximumSearchMilliseconds: Double
  ) {
    let app = XCUIApplication()
    let runID = "ios-\(family)-\(UUID().uuidString)"
    app.launchEnvironment["NFV_BENCHMARK_FIXTURE"] = fixture
    app.launchEnvironment["NFV_BENCHMARK_RUN_ID"] = runID
    app.launchEnvironment["NFV_BENCHMARK_ACTION"] = "open-search"
    app.launch()

    guard
      let coldLine = waitForBenchmarkResult(
        app: app,
        runID: runID,
        iteration: 1,
        family: family
      )
    else { return }
    assertBenchmarkResult(
      coldLine,
      phase: "cold",
      family: family,
      runID: runID,
      expectedBytes: expectedBytes,
      expectedMinimumIteration: 1,
      maximumOpenMilliseconds: maximumOpenMilliseconds,
      maximumSearchMilliseconds: maximumSearchMilliseconds
    )

    let rerunButton = app.buttons["benchmark-rerun-button"]
    guard rerunButton.waitForExistence(timeout: 10) else {
      XCTFail("The \(family) benchmark rerun control did not appear.")
      return
    }

    let options = XCTMeasureOptions()
    options.iterationCount = 1
    options.invocationOptions = [.manuallyStart, .manuallyStop]
    var warmLine = ""
    var lastIteration = Int(parseBenchmarkFields(coldLine)["iteration"] ?? "") ?? 1
    measure(
      metrics: [
        XCTClockMetric(),
      ],
      options: options
    ) {
      let expectedIteration = lastIteration + 1
      startMeasuring()
      rerunButton.tap()
      let measuredLine = waitForBenchmarkResult(
        app: app,
        runID: runID,
        iteration: expectedIteration,
        family: family
      )
      stopMeasuring()
      if let measuredLine {
        warmLine = measuredLine
        lastIteration = expectedIteration
      }
    }

    assertBenchmarkResult(
      warmLine,
      phase: "warm",
      family: family,
      runID: runID,
      expectedBytes: expectedBytes,
      expectedMinimumIteration: 2,
      maximumOpenMilliseconds: maximumWarmOpenMilliseconds,
      maximumSearchMilliseconds: maximumSearchMilliseconds
    )

    let screenshotAttachment = XCTAttachment(screenshot: app.screenshot())
    screenshotAttachment.name = "NFV benchmark \(family) viewport"
    screenshotAttachment.lifetime = .keepAlways
    add(screenshotAttachment)
    app.terminate()
  }

  private func waitForBenchmarkResult(
    app: XCUIApplication,
    runID: String,
    iteration: Int,
    family: String
  ) -> String? {
    let result = app.staticTexts["benchmark-result"]
    let completion = XCTNSPredicateExpectation(
      predicate: NSPredicate { object, _ in
        guard let result = object as? XCUIElement else { return false }
        return result.label.contains("result=search")
          && result.label.contains("run=\(runID)")
          && result.label.contains("iteration=\(iteration)")
      },
      object: result
    )
    let outcome = XCTWaiter.wait(for: [completion], timeout: 120)
    XCTAssertEqual(
      outcome,
      .completed,
      "The \(family) benchmark did not publish iteration \(iteration)."
    )
    return outcome == .completed ? result.label : nil
  }

  private func assertBenchmarkResult(
    _ benchmarkLine: String,
    phase: String,
    family: String,
    runID: String,
    expectedBytes: Int,
    expectedMinimumIteration: Int,
    maximumOpenMilliseconds: Double,
    maximumSearchMilliseconds: Double
  ) {
    let fields = parseBenchmarkFields(benchmarkLine)
    XCTAssertEqual(fields["result"], "search")
    XCTAssertEqual(fields["run"], runID)
    XCTAssertGreaterThanOrEqual(
      Int(fields["iteration"] ?? "") ?? 0,
      expectedMinimumIteration
    )
    XCTAssertEqual(Int(fields["source_bytes"] ?? ""), expectedBytes)
    XCTAssertGreaterThan(Int(fields["hits"] ?? "") ?? 0, 0)
    XCTAssertLessThanOrEqual(
      benchmarkMetric(fields, named: "first_progress_ms"),
      100
    )
    XCTAssertLessThanOrEqual(
      benchmarkMetric(fields, named: "open_ms"),
      maximumOpenMilliseconds
    )
    XCTAssertLessThanOrEqual(
      benchmarkMetric(fields, named: "search_ms"),
      maximumSearchMilliseconds
    )

    let resultAttachment = XCTAttachment(string: benchmarkLine)
    resultAttachment.name = "NFV benchmark \(family) \(phase) result"
    resultAttachment.lifetime = .keepAlways
    add(resultAttachment)
    print(
      "NFV_BENCHMARK_EVIDENCE family=\(family) phase=\(phase) \(benchmarkLine)"
    )
  }

  private func parseBenchmarkFields(_ line: String) -> [String: String] {
    Dictionary(
      uniqueKeysWithValues: line.split(separator: " ").dropFirst().compactMap {
        field in
        guard let separator = field.firstIndex(of: "=") else { return nil }
        return (
          String(field[..<separator]),
          String(field[field.index(after: separator)...])
        )
      }
    )
  }

  private func benchmarkMetric(
    _ fields: [String: String],
    named name: String
  ) -> Double {
    guard let value = fields[name], let metric = Double(value), metric >= 0 else {
      XCTFail("The benchmark result omitted or invalidated \(name).")
      return .infinity
    }
    return metric
  }
}
