import Foundation
import UIKit
import XCTest

/// Compiles the exact production NitroTextDocument.swift in the isolated test
/// bundle. These are authored regression assertions, not recorded runtime proof.
final class AttributedTextRenderingTests: XCTestCase {
  @MainActor
  func testNativeRTFAttributesSurviveScalingAndTextViewAssignment() throws {
    let source = #"{\rtf1\ansi\deff0{\fonttbl{\f0\fswiss Helvetica;}{\f1\fmodern Courier;}}{\colortbl;\red180\green24\blue72;\red24\green96\blue180;}\pard\f0\fs24\cf1 Base\par\fs40\b\i\ul\cf2 Styled\ulnone\b0\i0\par\f1\fs28\cf1 Mono}"#
    let imported = try NSAttributedString(
      data: Data(source.utf8),
      options: [.documentType: NSAttributedString.DocumentType.rtf],
      documentAttributes: nil
    )
    let importedStyle: UIFont = try attribute(.font, at: "Styled", in: imported)
    let importedBase: UIFont = try attribute(.font, at: "Base", in: imported)
    let importedMono: UIFont = try attribute(.font, at: "Mono", in: imported)
    XCTAssertEqual(Set([importedBase.pointSize, importedStyle.pointSize, importedMono.pointSize]).count, 3)
    XCTAssertTrue(importedStyle.fontDescriptor.symbolicTraits.contains(.traitBold))
    XCTAssertTrue(importedStyle.fontDescriptor.symbolicTraits.contains(.traitItalic))
    let importedUnderline: NSNumber = try attribute(.underlineStyle, at: "Styled", in: imported)
    XCTAssertNotEqual(importedUnderline.intValue, 0)
    let authoredBlue: UIColor = try attribute(.foregroundColor, at: "Styled", in: imported)
    assertColorsEqual(
      authoredBlue,
      UIColor(red: 24 / 255.0, green: 96 / 255.0, blue: 180 / 255.0, alpha: 1)
    )

    let document = NitroTextDocument(imported)
    let baseFont = UIFont.systemFont(ofSize: 18)
    let rendered = document.rendered(baseFont: baseFont, textScale: 1.5)
    XCTAssertEqual(rendered.string, imported.string)
    try assertRTFRunsPreserved(from: imported, in: rendered, scale: 1.5)

    let textView = UITextView(frame: .zero)
    textView.isEditable = false
    textView.attributedText = rendered
    let assigned = try XCTUnwrap(textView.attributedText)
    try assertRTFRunsPreserved(from: imported, in: assigned, scale: 1.5)

    // Re-rendering must start from the imported sizes, not rescale shared input.
    let repeated = document.rendered(baseFont: baseFont, textScale: 1.5)
    try assertRTFRunsPreserved(from: imported, in: repeated, scale: 1.5)
    let unchangedStyle: UIFont = try attribute(.font, at: "Styled", in: imported)
    XCTAssertEqual(unchangedStyle.pointSize, importedStyle.pointSize, accuracy: 0.001)
    XCTAssertFalse(document.containsLinks)
  }

  @MainActor
  func testTXTReceivesScaledFontAndDynamicDefaultColor() throws {
    let source = NSAttributedString(string: "Plain café 🧪 中文")
    let baseFont = UIFont.systemFont(ofSize: 18)
    let document = NitroTextDocument(source)
    let rendered = document.rendered(baseFont: baseFont, textScale: 1.5)

    XCTAssertEqual(rendered.string, source.string)
    let font: UIFont = try attribute(.font, at: "Plain", in: rendered)
    XCTAssertEqual(font.pointSize, 27, accuracy: 0.001)
    XCTAssertEqual(font.fontName, baseFont.fontName)
    let color: UIColor = try attribute(.foregroundColor, at: "Plain", in: rendered)
    assertColorsEqual(color, .label)
    XCTAssertNil(source.attribute(.font, at: 0, effectiveRange: nil))
    XCTAssertNil(source.attribute(.foregroundColor, at: 0, effectiveRange: nil))
    XCTAssertFalse(document.containsLinks)
  }

  @MainActor
  func testMarkdownAdjacentHeadingsAndInlineSplitParagraphKeepBoundaries() throws {
    let rendered = try markdown("""
      # First heading
      # Second heading

      Alpha **bold** and *italic* omega.

      Next paragraph.
      """)

    XCTAssertEqual(nonemptyLines(rendered.string), [
      "First heading",
      "Second heading",
      "Alpha bold and italic omega.",
      "Next paragraph.",
    ])
    let first: UIFont = try attribute(.font, at: "First heading", in: rendered)
    let second: UIFont = try attribute(.font, at: "Second heading", in: rendered)
    let body: UIFont = try attribute(.font, at: "Alpha", in: rendered)
    XCTAssertGreaterThan(first.pointSize, body.pointSize)
    XCTAssertEqual(first.pointSize, second.pointSize, accuracy: 0.001)
    XCTAssertTrue(first.fontDescriptor.symbolicTraits.contains(.traitBold))
  }

  @MainActor
  func testMarkdownSoftAndHardBreaksDoNotConcatenateWords() throws {
    let rendered = try markdown("Soft\nwrapped.\n\nHard  \nbreak.")
    let words = rendered.string.components(separatedBy: .whitespacesAndNewlines)
      .filter { !$0.isEmpty }
    XCTAssertEqual(words, ["Soft", "wrapped.", "Hard", "break."])
    let lines = nonemptyLines(rendered.string)
    XCTAssertTrue(lines.contains("Hard"), "An explicit hard break must end the line.")
    XCTAssertTrue(lines.contains("break."), "Text after a hard break must start a new line.")
  }

  @MainActor
  func testMarkdownNestedListOrdinalsAndContinuationMarkerAppearOnce() throws {
    let rendered = try markdown("""
      3. Outer three.

         7. Nested seven.
         8. Nested eight.
      4. Outer four.

         Continuation for outer four.
      """)
    let lines = nonemptyLines(rendered.string)
    XCTAssertEqual(lines.count, 5)
    for (marker, token) in [
      ("3.", "Outer three."),
      ("7.", "Nested seven."),
      ("8.", "Nested eight."),
      ("4.", "Outer four."),
    ] {
      let line = try XCTUnwrap(lines.first { $0.contains(token) })
      XCTAssertTrue(line.hasPrefix(marker), "Incorrect marker for \(token): \(line)")
    }
    XCTAssertEqual(lines.last, "Continuation for outer four.")
    XCTAssertEqual(lines.filter { $0.hasPrefix("4.") }.count, 1)
  }

  @MainActor
  func testMarkdownNonInterruptingOrderedMarkersRemainLiteralParagraphText() throws {
    let source = """
      3. Outer three.
         7. Nested seven.
         8. Nested eight.
      4. Outer four.

         Continuation for outer four.
      """
    let parsed = try AttributedString(
      markdown: source,
      options: .init(interpretedSyntax: .full)
    )
    let literalRun = try XCTUnwrap(parsed.runs.first {
      String(parsed[$0.range].characters).contains("7. Nested seven.")
    })
    let intent = try XCTUnwrap(literalRun.presentationIntent)
    XCTAssertEqual(intent.components.map(\.kind), [
      .paragraph,
      .listItem(ordinal: 3),
      .orderedList,
    ])
    XCTAssertEqual(intent.indentationLevel, 1)
    let itemOrdinals = parsed.runs.flatMap { run in
      run.presentationIntent?.components.compactMap { component -> Int? in
        guard case .listItem(let ordinal) = component.kind else { return nil }
        return ordinal
      } ?? []
    }
    XCTAssertEqual(Set(itemOrdinals), Set([3, 4]))

    let rendered = NitroTextDocument(markdown: parsed).rendered(
      baseFont: UIFont.systemFont(ofSize: 18),
      textScale: 1
    )
    XCTAssertEqual(nonemptyLines(rendered.string), [
      "3. Outer three. 7. Nested seven. 8. Nested eight.",
      "4. Outer four.",
      "Continuation for outer four.",
    ])
  }

  @MainActor
  func testMarkdownParserComponentsAreLeafFirstForNestedLists() throws {
    let parsed = try AttributedString(
      markdown: "3. Outer\n\n   7. Inner",
      options: .init(interpretedSyntax: .full)
    )
    let innerRun = try XCTUnwrap(parsed.runs.first {
      String(parsed[$0.range].characters) == "Inner"
    })
    let intent = try XCTUnwrap(innerRun.presentationIntent)
    XCTAssertEqual(intent.components.map(\.kind), [
      .paragraph,
      .listItem(ordinal: 7),
      .orderedList,
      .listItem(ordinal: 3),
      .orderedList,
    ])
    XCTAssertEqual(Set(intent.components.map(\.identity)).count, intent.components.count)
    XCTAssertEqual(intent.indentationLevel, 2)
  }

  @MainActor
  func testMarkdownTablePreservesHeaderRowsAndEmptyCellPositions() throws {
    let rendered = try markdown("""
      | Name | Empty | Value |
      | --- | --- | --- |
      | Alpha | | 7 |
      | Beta | middle | |
      | | first-empty | tail |
      """)
    // Deliberately preserve spaces: they represent empty first/middle/last cells.
    let lines = rendered.string.components(separatedBy: .newlines).filter { !$0.isEmpty }
    XCTAssertEqual(lines, [
      "Name  |  Empty  |  Value",
      "Alpha  |    |  7",
      "Beta  |  middle  |  ",
      "  |  first-empty  |  tail",
    ])
    let header: UIFont = try attribute(.font, at: "Name", in: rendered)
    let body: UIFont = try attribute(.font, at: "Alpha", in: rendered)
    XCTAssertTrue(header.fontDescriptor.symbolicTraits.contains(.traitBold))
    XCTAssertFalse(body.fontDescriptor.symbolicTraits.contains(.traitBold))
  }

  @MainActor
  func testMarkdownInlineTraitsMonospaceLinkAndUnicodeSurvive() throws {
    let parsed = try AttributedString(
      markdown: "Plain **bold** *italic* ***both*** `code` [link](https://example.invalid/local) café 🧪 中文.",
      options: .init(interpretedSyntax: .full)
    )
    let document = NitroTextDocument(markdown: parsed)
    let rendered = document.rendered(baseFont: UIFont.systemFont(ofSize: 18), textScale: 1)
    XCTAssertEqual(
      rendered.string.trimmingCharacters(in: .newlines),
      "Plain bold italic both code link café 🧪 中文."
    )
    let bold: UIFont = try attribute(.font, at: "bold", in: rendered)
    let italic: UIFont = try attribute(.font, at: "italic", in: rendered)
    let both: UIFont = try attribute(.font, at: "both", in: rendered)
    let code: UIFont = try attribute(.font, at: "code", in: rendered)
    XCTAssertTrue(bold.fontDescriptor.symbolicTraits.contains(.traitBold))
    XCTAssertTrue(italic.fontDescriptor.symbolicTraits.contains(.traitItalic))
    XCTAssertTrue(both.fontDescriptor.symbolicTraits.contains([.traitBold, .traitItalic]))
    XCTAssertTrue(code.fontDescriptor.symbolicTraits.contains(.traitMonoSpace))
    let link: URL = try attribute(.link, at: "link", in: rendered)
    XCTAssertEqual(link.absoluteString, "https://example.invalid/local")
    XCTAssertTrue(document.containsLinks)
    XCTAssertTrue(NitroTextDocument(NSAttributedString(
      string: "Native link",
      attributes: [.link: link]
    )).containsLinks)
  }

  @MainActor
  func testMarkdownUnicodeStyledRangesPreserveScalarsAndAttributes() throws {
    let token = "👩🏽‍💻 e\u{301}"
    let rendered = try markdown("Before **\(token)** after.")
    let expected = "Before \(token) after."
    XCTAssertEqual(
      Array(rendered.string.trimmingCharacters(in: .newlines).unicodeScalars),
      Array(expected.unicodeScalars)
    )
    let font: UIFont = try attribute(.font, at: token, in: rendered)
    XCTAssertTrue(font.fontDescriptor.symbolicTraits.contains(.traitBold))
    let after: UIFont = try attribute(.font, at: "after.", in: rendered)
    XCTAssertFalse(after.fontDescriptor.symbolicTraits.contains(.traitBold))
  }

  @MainActor
  private func markdown(_ source: String) throws -> NSAttributedString {
    let parsed = try AttributedString(
      markdown: source,
      options: .init(interpretedSyntax: .full)
    )
    return NitroTextDocument(markdown: parsed).rendered(
      baseFont: UIFont.systemFont(ofSize: 18),
      textScale: 1
    )
  }

  private func nonemptyLines(_ text: String) -> [String] {
    text.components(separatedBy: .newlines)
      .map { $0.trimmingCharacters(in: .whitespaces) }
      .filter { !$0.isEmpty }
  }

  private func attribute<Value>(
    _ key: NSAttributedString.Key,
    at token: String,
    in text: NSAttributedString,
    file: StaticString = #filePath,
    line: UInt = #line
  ) throws -> Value {
    let range = (text.string as NSString).range(of: token)
    let location = try XCTUnwrap(
      range.location == NSNotFound ? nil : range.location,
      "Missing token: \(token)",
      file: file,
      line: line
    )
    return try XCTUnwrap(
      text.attribute(key, at: location, effectiveRange: nil) as? Value,
      "Missing or unexpected \(key.rawValue) at \(token)",
      file: file,
      line: line
    )
  }

  @MainActor
  private func assertRTFRunsPreserved(
    from original: NSAttributedString,
    in rendered: NSAttributedString,
    scale: CGFloat,
    file: StaticString = #filePath,
    line: UInt = #line
  ) throws {
    for token in ["Base", "Styled", "Mono"] {
      let before: UIFont = try attribute(.font, at: token, in: original, file: file, line: line)
      let after: UIFont = try attribute(.font, at: token, in: rendered, file: file, line: line)
      XCTAssertEqual(after.pointSize, before.pointSize * scale, accuracy: 0.001, file: file, line: line)
      XCTAssertEqual(after.fontName, before.fontName, file: file, line: line)
      XCTAssertEqual(
        after.fontDescriptor.symbolicTraits,
        before.fontDescriptor.symbolicTraits,
        file: file,
        line: line
      )
      let beforeColor: UIColor = try attribute(.foregroundColor, at: token, in: original, file: file, line: line)
      let afterColor: UIColor = try attribute(.foregroundColor, at: token, in: rendered, file: file, line: line)
      assertColorsEqual(afterColor, beforeColor, file: file, line: line)
    }
    let beforeUnderline: NSNumber = try attribute(.underlineStyle, at: "Styled", in: original, file: file, line: line)
    let afterUnderline: NSNumber = try attribute(.underlineStyle, at: "Styled", in: rendered, file: file, line: line)
    XCTAssertEqual(afterUnderline, beforeUnderline, file: file, line: line)
  }

  @MainActor
  private func assertColorsEqual(
    _ actual: UIColor,
    _ expected: UIColor,
    file: StaticString = #filePath,
    line: UInt = #line
  ) {
    for style in [UIUserInterfaceStyle.light, .dark] {
      let traits = UITraitCollection(userInterfaceStyle: style)
      var actualRed: CGFloat = 0, actualGreen: CGFloat = 0, actualBlue: CGFloat = 0, actualAlpha: CGFloat = 0
      var expectedRed: CGFloat = 0, expectedGreen: CGFloat = 0, expectedBlue: CGFloat = 0, expectedAlpha: CGFloat = 0
      XCTAssertTrue(actual.resolvedColor(with: traits).getRed(
        &actualRed, green: &actualGreen, blue: &actualBlue, alpha: &actualAlpha
      ), file: file, line: line)
      XCTAssertTrue(expected.resolvedColor(with: traits).getRed(
        &expectedRed, green: &expectedGreen, blue: &expectedBlue, alpha: &expectedAlpha
      ), file: file, line: line)
      XCTAssertEqual(actualRed, expectedRed, accuracy: 0.001, file: file, line: line)
      XCTAssertEqual(actualGreen, expectedGreen, accuracy: 0.001, file: file, line: line)
      XCTAssertEqual(actualBlue, expectedBlue, accuracy: 0.001, file: file, line: line)
      XCTAssertEqual(actualAlpha, expectedAlpha, accuracy: 0.001, file: file, line: line)
    }
  }
}
