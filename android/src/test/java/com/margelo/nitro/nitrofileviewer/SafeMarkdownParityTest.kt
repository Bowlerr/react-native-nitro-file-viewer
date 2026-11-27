package com.margelo.nitro.nitrofileviewer

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

/** Markdown output that must match the iOS renderer. */
class SafeMarkdownParityTest {
  @Test
  fun `tables render as rows with a bold header and no delimiter row`() {
    val document = SafeMarkdownDocument.parse(
      """
      | Format | Expected behavior |
      | --- | --- |
      | Markdown | Local, inert text rendering |
      | Links | Host-controlled interception only |
      """.trimIndent()
    )

    assertEquals(
      "Format  |  Expected behavior\n" +
        "Markdown  |  Local, inert text rendering\n" +
        "Links  |  Host-controlled interception only",
      document.text
    )
    assertFalse(document.text.contains("---"))
    val header = document.styles.single { it.kind == MarkdownStyleKind.STRONG }
    assertEquals("Format  |  Expected behavior", document.text.substring(header.start, header.endExclusive))
  }

  @Test
  fun `table cells keep inline styles and links`() {
    val document = SafeMarkdownDocument.parse(
      """
      | Name | Link |
      | --- | --- |
      | *first* | [site](https://example.com/a) |
      """.trimIndent()
    )

    assertEquals("Name  |  Link\nfirst  |  site", document.text)
    assertEquals(listOf("https://example.com/a"), document.links.map { it.uri })
    val emphasis = document.styles.single { it.kind == MarkdownStyleKind.EMPHASIS }
    assertEquals("first", document.text.substring(emphasis.start, emphasis.endExclusive))
  }

  @Test
  fun `soft line breaks reflow as spaces and hard breaks stay`() {
    val document = SafeMarkdownDocument.parse("one\ntwo  \nthree")
    assertEquals("one two\nthree", document.text)
  }

  @Test
  fun `list items sit on consecutive lines`() {
    val tight = SafeMarkdownDocument.parse("1. Open locally.\n2. Render read-only.\n3. Preserve the source bytes.\n\nAfter")
    assertEquals("1. Open locally.\n2. Render read-only.\n3. Preserve the source bytes.\n\nAfter", tight.text)

    val nested = SafeMarkdownDocument.parse("- parent\n  - child\n- sibling")
    assertEquals("• parent\n  • child\n• sibling", nested.text)
  }

  @Test
  fun `text around a table keeps paragraph spacing`() {
    val document = SafeMarkdownDocument.parse("Before\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\nAfter")
    assertEquals("Before\n\nA  |  B\n1  |  2\n\nAfter", document.text)
  }
}
