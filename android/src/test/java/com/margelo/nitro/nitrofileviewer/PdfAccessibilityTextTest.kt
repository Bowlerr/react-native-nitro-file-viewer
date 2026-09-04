package com.margelo.nitro.nitrofileviewer

import org.junit.Assert.assertEquals
import org.junit.Test

class PdfAccessibilityTextTest {
  @Test
  fun `normalizes page text and appends meaningful image alternatives`() {
    assertEquals(
      "Heading Body text Chart showing quarterly revenue",
      PdfAccessibilityText.boundedDescription(
        listOf("  Heading\n", "Body   text"),
        listOf("", "Chart showing quarterly revenue")
      )
    )
  }

  @Test
  fun `bounds untrusted page semantics`() {
    assertEquals(
      "abc de",
      PdfAccessibilityText.boundedDescription(
        listOf("abc", "defgh"),
        listOf("ignored"),
        maximumCharacters = 6
      )
    )
    assertEquals("", PdfAccessibilityText.boundedDescription(listOf("text"), emptyList(), 0))
  }

  @Test
  fun `removes control characters from accessibility state`() {
    assertEquals(
      "firstsecond line",
      PdfAccessibilityText.boundedDescription(
        listOf("first\u0000second\nline"),
        emptyList()
      )
    )
  }

  @Test
  fun `describes internal and allowlisted external PDF links without exposing paths`() {
    assertEquals(
      "Internal link to page 3",
      PdfLinkAccessibility.description(2, "https://ignored.example/private?q=secret")
    )
    assertEquals(
      "External link to docs.example.com",
      PdfLinkAccessibility.description(null, "https://docs.example.com/private?q=secret")
    )
    assertEquals("Email link", PdfLinkAccessibility.description(null, "mailto:user@example.com"))
    assertEquals("Telephone link", PdfLinkAccessibility.description(null, "tel:+441234567890"))
    assertEquals("Document link", PdfLinkAccessibility.description(null, "file:///private/source"))
  }

  @Test
  fun `bounds virtual PDF link count and spoken descriptions`() {
    assertEquals(0, PdfLinkAccessibility.boundedCount(-1))
    assertEquals(512, PdfLinkAccessibility.boundedCount(Int.MAX_VALUE))
    assertEquals(
      "External",
      PdfLinkAccessibility.description(
        null,
        "https://${"a".repeat(300)}.example",
        maximumCharacters = 8
      )
    )
    assertEquals("", PdfLinkAccessibility.description(0, null, maximumCharacters = 0))
    assertEquals(
      "Internal link to page 2147483648",
      PdfLinkAccessibility.description(Int.MAX_VALUE, null)
    )
  }
}
