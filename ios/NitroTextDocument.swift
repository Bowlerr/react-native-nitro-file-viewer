import Foundation
import UIKit

// Foundation parses Markdown semantics but does not turn them into UIKit
// layout. Keep that document work off-main; resolve UIFont/UIColor on main
// when the current document is accepted by the viewer.
struct NitroTextDocument {
  private struct MarkdownStyle {
    let range: NSRange
    let headingLevel: Int?
    let inlineIntent: InlinePresentationIntent
    let codeBlock: Bool
    let tableHeader: Bool
    let listDepth: Int
    let quoteDepth: Int
    let listMarker: Bool
  }

  private let source: NSAttributedString
  private let markdownStyles: [MarkdownStyle]

  init(_ attributed: NSAttributedString) {
    source = NSAttributedString(attributedString: attributed)
    markdownStyles = []
  }

  init(markdown parsed: AttributedString) {
    let output = NSMutableAttributedString(string: "")
    var styles: [MarkdownStyle] = []
    var previousLeaf: Int?
    var previousCell: Int?
    var previousRow: Int?
    var previousColumn = 0
    var previousColumnCount = 0
    var previousItem: Int?
    var markedItems = Set<Int>()
    var blockHasMarker = false

    for run in parsed.runs {
      // Foundation stores the innermost intent first. Parser regressions pin
      // that ordering, particularly for nested lists and continuation blocks.
      let components = run.presentationIntent?.components ?? []
      let leaf = components.first?.identity
      var cell: Int?
      var row: Int?
      var column = 0
      var columnCount = 0
      var item: Int?
      var ordinal = 0
      var ordered = false
      var foundList = false
      var headingLevel: Int?
      var codeBlock = false
      var tableHeader = false
      var listDepth = 0
      var quoteDepth = 0
      for component in components {
        switch component.kind {
        case .header(let level):
          headingLevel = level
        case .codeBlock:
          codeBlock = true
        case .listItem(let number):
          if item == nil {
            item = component.identity
            ordinal = number
          }
        case .orderedList, .unorderedList:
          listDepth += 1
          if !foundList {
            ordered = component.kind == .orderedList
            foundList = true
          }
        case .blockQuote:
          quoteDepth += 1
        case .table(let columns):
          columnCount = columns.count
        case .tableHeaderRow:
          row = component.identity
          tableHeader = true
        case .tableRow:
          row = component.identity
        case .tableCell(let index):
          cell = component.identity
          column = index
        default:
          break
        }
      }

      let startsBlock = leaf != previousLeaf || cell != previousCell
      if startsBlock {
        blockHasMarker = false
        if output.length > 0 {
          if cell != nil && cell == previousCell {
            // Multiple paragraphs can belong to one table cell.
            output.append(NSAttributedString(string: "\n"))
          } else if cell != nil && previousCell != nil && row == previousRow {
            output.append(NSAttributedString(
              string: String(repeating: "  |  ", count: column - previousColumn)
            ))
          } else {
            if previousCell != nil {
              output.append(NSAttributedString(string: String(
                repeating: "  |  ",
                count: previousColumnCount - previousColumn - 1
              )))
            }
            let separator =
              (row != nil && previousRow != nil) ||
              (item != nil && previousItem != nil) ? "\n" : "\n\n"
            output.append(NSAttributedString(string: separator))
            if cell != nil {
              output.append(NSAttributedString(
                string: String(repeating: "  |  ", count: column)
              ))
            }
          }
        } else if cell != nil {
          output.append(NSAttributedString(
            string: String(repeating: "  |  ", count: column)
          ))
        }
      }

      let start = output.length
      if startsBlock, let item, markedItems.insert(item).inserted {
        output.append(NSAttributedString(string: ordered ? "\(ordinal). " : "• "))
        blockHasMarker = true
      }
      var fragment = AttributedString(parsed[run.range])
      // UIKit receives concrete styles below, not unresolved semantic keys.
      // Links and all other inert source attributes are preserved.
      fragment.presentationIntent = nil
      fragment.inlinePresentationIntent = nil
      output.append(NSAttributedString(fragment))
      let length = output.length - start
      if length > 0 {
        styles.append(MarkdownStyle(
          range: NSRange(location: start, length: length),
          headingLevel: headingLevel,
          inlineIntent: run.inlinePresentationIntent ?? [],
          codeBlock: codeBlock,
          tableHeader: tableHeader,
          listDepth: listDepth,
          quoteDepth: quoteDepth,
          listMarker: blockHasMarker
        ))
      }
      previousLeaf = leaf
      previousCell = cell
      previousRow = row
      previousColumn = column
      previousColumnCount = columnCount
      previousItem = item
    }
    if previousCell != nil {
      output.append(NSAttributedString(string: String(
        repeating: "  |  ",
        count: previousColumnCount - previousColumn - 1
      )))
    }
    source = NSAttributedString(attributedString: output)
    markdownStyles = styles
  }

  var containsLinks: Bool {
    var found = false
    source.enumerateAttribute(
      .link,
      in: NSRange(location: 0, length: source.length),
      options: [.longestEffectiveRangeNotRequired]
    ) { value, _, stop in
      if value != nil {
        found = true
        stop.pointee = true
      }
    }
    return found
  }

  func rendered(baseFont: UIFont, textScale: CGFloat) -> NSAttributedString {
    let output = NSMutableAttributedString(attributedString: source)
    source.enumerateAttributes(
      in: NSRange(location: 0, length: source.length),
      options: []
    ) { attributes, range, _ in
      // NSAttributedString's untyped font attribute is owned at this boundary.
      // Preserve imported RTF families/traits; fill only genuinely absent data.
      let font = attributes[.font] as? UIFont ?? baseFont
      output.addAttribute(
        .font,
        value: font.withSize(font.pointSize * textScale),
        range: range
      )
      if attributes[.foregroundColor] == nil {
        output.addAttribute(.foregroundColor, value: UIColor.label, range: range)
      }
    }

    for style in markdownStyles {
      var size = baseFont.pointSize * textScale
      if let level = style.headingLevel {
        switch level {
        case 1: size *= 2
        case 2: size *= 1.7
        case 3: size *= 1.4
        case 4: size *= 1.2
        default: size *= 1.1
        }
      }
      let isCode = style.codeBlock || style.inlineIntent.contains(.code)
      var font = isCode
        ? UIFont.monospacedSystemFont(ofSize: size, weight: .regular)
        : baseFont.withSize(size)
      var traits = font.fontDescriptor.symbolicTraits
      if style.headingLevel != nil || style.tableHeader ||
        style.inlineIntent.contains(.stronglyEmphasized) {
        traits.insert(.traitBold)
      }
      if style.inlineIntent.contains(.emphasized) {
        traits.insert(.traitItalic)
      }
      if let descriptor = font.fontDescriptor.withSymbolicTraits(traits) {
        font = UIFont(descriptor: descriptor, size: size)
      }
      output.addAttribute(.font, value: font, range: style.range)
      if isCode {
        output.addAttribute(
          .backgroundColor,
          value: UIColor.secondarySystemBackground,
          range: style.range
        )
      }
      if style.inlineIntent.contains(.strikethrough) {
        output.addAttribute(
          .strikethroughStyle,
          value: NSUnderlineStyle.single.rawValue,
          range: style.range
        )
      }
      let paragraph = NSMutableParagraphStyle()
      let indent = baseFont.pointSize * textScale * 1.3
      paragraph.headIndent = CGFloat(style.listDepth + style.quoteDepth) * indent
      paragraph.firstLineHeadIndent = paragraph.headIndent - (style.listMarker ? indent : 0)
      output.addAttribute(.paragraphStyle, value: paragraph, range: style.range)
    }
    return NSAttributedString(attributedString: output)
  }
}
