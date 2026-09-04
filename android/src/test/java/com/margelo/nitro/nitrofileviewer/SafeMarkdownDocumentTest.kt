package com.margelo.nitro.nitrofileviewer

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class SafeMarkdownDocumentTest {
  @Test
  fun `renders commonmark structure into bounded native text ranges`() {
    val document = SafeMarkdownDocument.parse(
      """
      # Heading

      Plain **strong** and *emphasized* with `code`.

      > Quoted
      """.trimIndent()
    )

    assertEquals("Heading\n\nPlain strong and emphasized with code.\n\nQuoted", document.text)
    assertEquals(
      "Heading",
      document.text.substring(range(document, MarkdownStyleKind.HEADING))
    )
    assertEquals(
      "strong",
      document.text.substring(range(document, MarkdownStyleKind.STRONG))
    )
    assertEquals(
      "emphasized",
      document.text.substring(range(document, MarkdownStyleKind.EMPHASIS))
    )
    assertEquals(
      "code",
      document.text.substring(range(document, MarkdownStyleKind.CODE))
    )
    assertEquals(
      "Quoted",
      document.text.substring(range(document, MarkdownStyleKind.BLOCK_QUOTE)).trim()
    )
  }

  @Test
  fun `omits raw html and never resolves markdown images`() {
    val document = SafeMarkdownDocument.parse(
      """
      Safe <img src="https://tracker.invalid/pixel"> text.

      ![bounded alt](https://tracker.invalid/image.png)

      <script>
      dangerous()
      </script>
      """.trimIndent()
    )

    assertEquals("Safe  text.\n\n[Image: bounded alt]", document.text)
    assertFalse(document.text.contains("tracker.invalid"))
    assertFalse(document.text.contains("dangerous"))
    assertTrue(document.links.isEmpty())
  }

  @Test
  fun `retains only allowlisted absolute links for host callbacks`() {
    val document = SafeMarkdownDocument.parse(
      "[web](https://example.com/a) [mail](mailto:team@example.com) " +
        "[script](javascript:alert(1)) [relative](../secret)"
    )

    assertEquals(listOf("https://example.com/a", "mailto:team@example.com"), document.links.map { it.uri })
    assertEquals(listOf("web", "mail"), document.links.map { document.text.substring(it.start, it.endExclusive) })
    assertTrue(document.text.contains("script"))
    assertTrue(document.text.contains("relative"))
  }

  @Test
  fun `renders list markers and code blocks without markup syntax`() {
    val document = SafeMarkdownDocument.parse(
      """
      3. Three
      4. Four

      - Child

      ```kotlin
      val safe = true
      ```
      """.trimIndent()
    )

    assertTrue(document.text.contains("3. Three"))
    assertTrue(document.text.contains("4. Four"))
    assertTrue(document.text.contains("• Child"))
    assertTrue(document.text.contains("val safe = true"))
    assertTrue(document.styles.any {
      it.kind == MarkdownStyleKind.CODE && document.text.substring(it.start, it.endExclusive) == "val safe = true"
    })
  }

  @Test
  fun `rejects markdown beyond the parser source limit`() {
    val source = "a".repeat(SafeMarkdownDocument.MAX_SOURCE_CHARACTERS + 1)
    assertThrows(MarkdownSecurityLimitException::class.java) {
      SafeMarkdownDocument.parse(source)
    }
  }

  @Test
  fun `rejects an already exhausted processing deadline`() {
    assertThrows(MarkdownParsingTimeoutException::class.java) {
      SafeMarkdownDocument.parse("safe", 0)
    }
  }

  @Test
  fun `rejects excessive markdown AST depth before recursive rendering`() {
    val source = "> ".repeat(300) + "deep"
    assertThrows(MarkdownSecurityLimitException::class.java) {
      SafeMarkdownDocument.parse(source)
    }
  }

  @Test
  fun `rejects oversized and unsafe external uris`() {
    assertEquals(null, SafeMarkdownDocument.safeExternalUri("javascript:alert(1)"))
    assertEquals(null, SafeMarkdownDocument.safeExternalUri("https://example.com/\u0000bad"))
    assertEquals(null, SafeMarkdownDocument.safeExternalUri("mailto:a@example.com?body=ok%0d%0aBcc:evil@example.com"))
    assertEquals(null, SafeMarkdownDocument.safeExternalUri("relative/path"))
    assertEquals(null, SafeMarkdownDocument.safeExternalUri("https://example.com/${"a".repeat(8_192)}"))
    assertEquals("tel:+441234", SafeMarkdownDocument.safeExternalUri("tel:+441234"))
  }

  private fun range(document: SafeMarkdownDocument, kind: MarkdownStyleKind): IntRange {
    val match = document.styles.first { it.kind == kind }
    return match.start until match.endExclusive
  }
}
