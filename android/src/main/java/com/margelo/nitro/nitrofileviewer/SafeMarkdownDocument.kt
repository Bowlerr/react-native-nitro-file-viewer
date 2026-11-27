package com.margelo.nitro.nitrofileviewer

import org.commonmark.ext.gfm.tables.TableBlock
import org.commonmark.ext.gfm.tables.TableHead
import org.commonmark.ext.gfm.tables.TablesExtension
import org.commonmark.node.AbstractVisitor
import org.commonmark.node.BlockQuote
import org.commonmark.node.BulletList
import org.commonmark.node.Code
import org.commonmark.node.CustomBlock
import org.commonmark.node.Emphasis
import org.commonmark.node.FencedCodeBlock
import org.commonmark.node.HardLineBreak
import org.commonmark.node.Heading
import org.commonmark.node.HtmlBlock
import org.commonmark.node.HtmlInline
import org.commonmark.node.Image
import org.commonmark.node.IndentedCodeBlock
import org.commonmark.node.Link
import org.commonmark.node.ListItem
import org.commonmark.node.Node
import org.commonmark.node.OrderedList
import org.commonmark.node.Paragraph
import org.commonmark.node.SoftLineBreak
import org.commonmark.node.StrongEmphasis
import org.commonmark.node.Text
import org.commonmark.node.ThematicBreak
import org.commonmark.parser.Parser

internal enum class MarkdownStyleKind {
  STRONG,
  EMPHASIS,
  CODE,
  HEADING,
  BLOCK_QUOTE
}

internal data class MarkdownStyleRange(
  val start: Int,
  val endExclusive: Int,
  val kind: MarkdownStyleKind,
  val level: Int = 0
)

internal data class MarkdownLinkRange(
  val start: Int,
  val endExclusive: Int,
  val uri: String
)

internal data class SafeMarkdownDocument(
  val text: String,
  val styles: List<MarkdownStyleRange>,
  val links: List<MarkdownLinkRange>
) {
  companion object {
    const val MAX_SOURCE_CHARACTERS = 8 * 1024 * 1024
    private const val MAX_AST_NODES = 250_000
    private const val MAX_AST_DEPTH = 256

    fun parse(
      source: String,
      maxProcessingTimeMilliseconds: Long = Long.MAX_VALUE
    ): SafeMarkdownDocument {
      if (source.length > MAX_SOURCE_CHARACTERS) {
        throw MarkdownSecurityLimitException(
          "Markdown input exceeds the ${MAX_SOURCE_CHARACTERS}-character parser limit."
        )
      }
      if (maxProcessingTimeMilliseconds <= 0) {
        throw MarkdownParsingTimeoutException("Markdown parsing exceeded maxProcessingTimeMs.")
      }
      val startedAt = System.nanoTime()
      val root = Parser.builder()
        .extensions(listOf(TablesExtension.create()))
        .build()
        .parse(source)
      checkDeadline(startedAt, maxProcessingTimeMilliseconds)
      validateTree(root, startedAt, maxProcessingTimeMilliseconds)
      return Renderer(
        source.length,
        MAX_AST_NODES,
        startedAt,
        maxProcessingTimeMilliseconds
      ).render(root)
    }

    internal fun safeExternalUri(value: String): String? {
      return SafeExternalUri.sanitize(value)
    }

    private fun checkDeadline(startedAt: Long, maximumMilliseconds: Long) {
      if (maximumMilliseconds == Long.MAX_VALUE) return
      val elapsedMilliseconds = (System.nanoTime() - startedAt) / 1_000_000
      if (elapsedMilliseconds > maximumMilliseconds) {
        throw MarkdownParsingTimeoutException("Markdown parsing exceeded maxProcessingTimeMs.")
      }
    }

    private fun validateTree(
      root: Node,
      startedAt: Long,
      maximumMilliseconds: Long
    ) {
      val pending = ArrayDeque<Pair<Node, Int>>()
      pending.addLast(root to 0)
      var count = 0
      while (pending.isNotEmpty()) {
        val (node, depth) = pending.removeLast()
        count += 1
        if (count > MAX_AST_NODES) {
          throw MarkdownSecurityLimitException("Markdown document exceeds the AST node limit.")
        }
        if (depth > MAX_AST_DEPTH) {
          throw MarkdownSecurityLimitException("Markdown document exceeds the AST depth limit.")
        }
        if (count % 256 == 0) checkDeadline(startedAt, maximumMilliseconds)
        var child = node.lastChild
        while (child != null) {
          pending.addLast(child to depth + 1)
          child = child.previous
        }
      }
    }
  }

  private class Renderer(
    sourceLength: Int,
    private val maxNodes: Int,
    private val startedAt: Long,
    private val maxProcessingTimeMilliseconds: Long
  ) : AbstractVisitor() {
    private val output = StringBuilder(sourceLength.coerceAtMost(MAX_SOURCE_CHARACTERS))
    private val styles = ArrayList<MarkdownStyleRange>()
    private val links = ArrayList<MarkdownLinkRange>()
    private val listContexts = ArrayDeque<ListContext>()
    private var nodeCount = 0

    fun render(root: Node): SafeMarkdownDocument {
      root.accept(this)
      while (output.endsWith("\n")) output.setLength(output.length - 1)
      val length = output.length
      return SafeMarkdownDocument(
        output.toString(),
        styles.mapNotNull {
          val end = it.endExclusive.coerceAtMost(length)
          it.copy(endExclusive = end).takeIf { range -> range.start < range.endExclusive }
        },
        links.mapNotNull {
          val end = it.endExclusive.coerceAtMost(length)
          it.copy(endExclusive = end).takeIf { range -> range.start < range.endExclusive }
        }
      )
    }

    private fun countNode() {
      nodeCount += 1
      if (nodeCount > maxNodes) {
        throw MarkdownSecurityLimitException("Markdown document exceeds the AST node limit.")
      }
      if (nodeCount % 256 == 0) {
        checkDeadline(startedAt, maxProcessingTimeMilliseconds)
      }
    }

    private inline fun styled(kind: MarkdownStyleKind, level: Int = 0, body: () -> Unit) {
      countNode()
      val start = output.length
      body()
      if (start < output.length) styles += MarkdownStyleRange(start, output.length, kind, level)
    }

    private fun append(value: String) {
      if (output.length.toLong() + value.length > MAX_SOURCE_CHARACTERS.toLong() + 1_048_576L) {
        throw MarkdownSecurityLimitException("Rendered Markdown exceeds the output limit.")
      }
      output.append(value)
    }

    /** List items sit on consecutive lines, as on iOS. */
    private fun collapseToSingleNewline() {
      if (output.isEmpty()) return
      while (output.endsWith("\n")) output.setLength(output.length - 1)
      output.append('\n')
    }

    private fun appendBlockBreak() {
      if (output.isEmpty()) return
      if (!output.endsWith("\n")) output.append('\n')
      if (!output.endsWith("\n\n")) output.append('\n')
    }

    override fun visit(text: Text) {
      countNode()
      append(text.literal)
    }

    // A soft break is a space, so a paragraph reflows to the viewport as on iOS.
    override fun visit(softLineBreak: SoftLineBreak) {
      countNode()
      append(" ")
    }

    override fun visit(hardLineBreak: HardLineBreak) {
      countNode()
      append("\n")
    }

    override fun visit(paragraph: Paragraph) {
      countNode()
      visitChildren(paragraph)
      appendBlockBreak()
    }

    override fun visit(heading: Heading) {
      styled(MarkdownStyleKind.HEADING, heading.level) { visitChildren(heading) }
      appendBlockBreak()
    }

    override fun visit(emphasis: Emphasis) {
      styled(MarkdownStyleKind.EMPHASIS) { visitChildren(emphasis) }
    }

    override fun visit(strongEmphasis: StrongEmphasis) {
      styled(MarkdownStyleKind.STRONG) { visitChildren(strongEmphasis) }
    }

    override fun visit(code: Code) {
      countNode()
      val start = output.length
      append(code.literal)
      styles += MarkdownStyleRange(start, output.length, MarkdownStyleKind.CODE)
    }

    override fun visit(fencedCodeBlock: FencedCodeBlock) {
      countNode()
      appendBlockBreak()
      val start = output.length
      append(fencedCodeBlock.literal.trimEnd('\n', '\r'))
      styles += MarkdownStyleRange(start, output.length, MarkdownStyleKind.CODE)
      appendBlockBreak()
    }

    override fun visit(indentedCodeBlock: IndentedCodeBlock) {
      countNode()
      appendBlockBreak()
      val start = output.length
      append(indentedCodeBlock.literal.trimEnd('\n', '\r'))
      styles += MarkdownStyleRange(start, output.length, MarkdownStyleKind.CODE)
      appendBlockBreak()
    }

    override fun visit(link: Link) {
      countNode()
      val start = output.length
      visitChildren(link)
      safeExternalUri(link.destination)?.let { links += MarkdownLinkRange(start, output.length, it) }
    }

    override fun visit(image: Image) {
      countNode()
      val alt = descendantText(image).trim().take(512)
      append(if (alt.isEmpty()) "[Image]" else "[Image: $alt]")
    }

    override fun visit(htmlInline: HtmlInline) {
      countNode()
    }

    override fun visit(htmlBlock: HtmlBlock) {
      countNode()
      appendBlockBreak()
    }

    override fun visit(blockQuote: BlockQuote) {
      styled(MarkdownStyleKind.BLOCK_QUOTE) { visitChildren(blockQuote) }
      appendBlockBreak()
    }

    override fun visit(bulletList: BulletList) {
      countNode()
      if (listContexts.isNotEmpty()) collapseToSingleNewline()
      listContexts.addLast(ListContext(false, 1))
      visitChildren(bulletList)
      listContexts.removeLast()
      appendBlockBreak()
    }

    override fun visit(orderedList: OrderedList) {
      countNode()
      if (listContexts.isNotEmpty()) collapseToSingleNewline()
      listContexts.addLast(ListContext(true, orderedList.markerStartNumber ?: 1))
      visitChildren(orderedList)
      listContexts.removeLast()
      appendBlockBreak()
    }

    override fun visit(listItem: ListItem) {
      countNode()
      if (output.isNotEmpty() && !output.endsWith("\n")) append("\n")
      append("  ".repeat((listContexts.size - 1).coerceAtLeast(0)))
      val list = listContexts.lastOrNull()
      if (list?.ordered == true) {
        append("${list.nextNumber}. ")
        list.nextNumber += 1
      } else {
        append("• ")
      }
      visitChildren(listItem)
      collapseToSingleNewline()
    }

    // Tables render as iOS renders them: one line per row, cells separated by
    // "  |  ", a bold header row, and no delimiter row.
    override fun visit(customBlock: CustomBlock) {
      countNode()
      if (customBlock !is TableBlock) {
        visitChildren(customBlock)
        return
      }
      var firstRow = true
      var section = customBlock.firstChild
      while (section != null) {
        val header = section is TableHead
        var row = section.firstChild
        while (row != null) {
          countNode()
          if (!firstRow) append("\n")
          firstRow = false
          val cells = row
          if (header) styled(MarkdownStyleKind.STRONG) { appendTableCells(cells) } else appendTableCells(cells)
          row = row.next
        }
        section = section.next
      }
      appendBlockBreak()
    }

    private fun appendTableCells(row: Node) {
      var cell = row.firstChild
      var firstCell = true
      while (cell != null) {
        countNode()
        if (!firstCell) append("  |  ")
        firstCell = false
        visitChildren(cell)
        cell = cell.next
      }
    }

    override fun visit(thematicBreak: ThematicBreak) {
      countNode()
      appendBlockBreak()
      append("────────")
      appendBlockBreak()
    }

    private fun descendantText(parent: Node): String {
      val result = StringBuilder()
      val pending = ArrayDeque<Node>()
      var child = parent.lastChild
      while (child != null) {
        pending.addLast(child)
        child = child.previous
      }
      while (pending.isNotEmpty() && result.length < 512) {
        val node = pending.removeLast()
        when (node) {
          is Text -> result.append(node.literal)
          is Code -> result.append(node.literal)
          is SoftLineBreak, is HardLineBreak -> result.append(' ')
          else -> {
            var nested = node.lastChild
            while (nested != null) {
              pending.addLast(nested)
              nested = nested.previous
            }
          }
        }
      }
      return result.toString()
    }

    private data class ListContext(val ordered: Boolean, var nextNumber: Int)
  }
}

internal class MarkdownSecurityLimitException(message: String) : Exception(message)

internal class MarkdownParsingTimeoutException(message: String) : Exception(message)
