package com.margelo.nitro.nitrofileviewer

import java.nio.charset.Charset
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class PagedTextDocumentTest {
  @Test
  fun `streams large text into independently readable pages`() = withWorkspace {
    val source = resolve("large.txt")
    source.bufferedWriter().use { writer ->
      repeat(2_000) { writer.append("line $it: ${"x".repeat(64)}\n") }
    }

    val document = open(source)
    try {
      assertTrue(document.pageCount > 1)
      assertEquals(2_001, document.lineCount)
      assertTrue(document.readPage(0).startsWith("line 0:"))
      assertTrue(document.readPage(document.pageCount - 1).contains("line 1999:"))
    } finally {
      document.close()
    }
    assertTrue(cache.listFiles().isNullOrEmpty())
  }

  @Test
  fun `adds stable line numbers while retaining bounded pages`() = withWorkspace {
    val source = resolve("numbered.txt").apply { writeText("alpha\r\nbeta\rgamma\n") }
    val document = open(source, showLineNumbers = true)
    try {
      assertEquals("1\talpha\n2\tbeta\n3\tgamma\n4\t", document.readPage(0))
      assertEquals(4, document.lineCount)
    } finally {
      document.close()
    }
  }

  @Test
  fun `splits a long unicode line without duplicating its line number`() = withWorkspace {
    val original = "é".repeat(100_000)
    val source = resolve("long-line.txt").apply { writeText(original) }
    val document = open(source, showLineNumbers = true)
    try {
      assertTrue(document.pageCount > 1)
      val rendered = (0 until document.pageCount).joinToString("") { document.readPage(it) }
      assertEquals("1\t$original", rendered)
    } finally {
      document.close()
    }
  }

  @Test
  fun `decodes legacy text and searches without loading the document at once`() = withWorkspace {
    val source = resolve("legacy.txt")
    source.writeBytes("first\ncafé\nlast".toByteArray(Charset.forName("windows-1252")))
    val document = open(source, encoding = Charset.forName("windows-1252"))
    try {
      val result = document.search("CAFÉ", maxProcessingTimeMilliseconds = 5_000)
      assertEquals(1, result.total)
      assertEquals("café", document.readPage(result.hits.single().page).substring(
        result.hits.single().start,
        result.hits.single().endExclusive
      ))
    } finally {
      document.close()
    }
  }

  @Test
  fun `enforces decoded text line timeout and cancellation limits`() = withWorkspace {
    val source = resolve("limits.txt").apply { writeText("abcdefghij") }
    val lineError = assertThrows(PagedTextException::class.java) {
      open(source, limits = limits.copy(maxLineLengthBytes = 4))
    }
    assertEquals(PagedTextException.Kind.LIMIT, lineError.kind)

    val sizeError = assertThrows(PagedTextException::class.java) {
      open(source, limits = limits.copy(maxDecodedTextBytes = 4))
    }
    assertEquals(PagedTextException.Kind.LIMIT, sizeError.kind)

    val cancelled = assertThrows(PagedTextException::class.java) {
      PagedTextDocument.open(
        source,
        cache,
        Charsets.UTF_8,
        false,
        limits,
        isCancelled = { true }
      )
    }
    assertEquals(PagedTextException.Kind.CANCELLED, cancelled.kind)
  }

  @Test
  fun `rejects malformed configured encoding and removes abandoned caches`() = withWorkspace {
    cache.mkdirs()
    val abandoned = cache.resolve("text-abandoned.pages").apply { writeText("stale") }
    val malformed = resolve("bad.txt").apply { writeBytes(byteArrayOf(0xC3.toByte(), 0x28)) }
    val error = assertThrows(PagedTextException::class.java) { open(malformed) }
    assertEquals(PagedTextException.Kind.CORRUPTED, error.kind)
    assertFalse(abandoned.exists())
  }

  @Test
  fun `explicit cleanup removes abandoned pages but preserves a live viewer`() = withWorkspace {
    val source = resolve("active.txt").apply { writeText("first\nsecond") }
    val document = open(source)
    try {
      val activeStore = cache.listFiles().orEmpty().single { it.name.endsWith(".pages") }
      val abandoned = cache.resolve("text-abandoned.pages").apply { writeText("stale") }

      assertEquals(1, PagedTextDocument.cleanupAbandoned(cache))
      assertFalse(abandoned.exists())
      assertTrue(activeStore.exists())
      assertEquals("first\nsecond", document.readPage(0))
    } finally {
      document.close()
    }
  }

  private val limits
    get() = PagedTextLimits(
      maxLineLengthBytes = 8 * 1024 * 1024,
      maxDecodedTextBytes = 32 * 1024 * 1024,
      maxProcessingTimeMilliseconds = 5_000
    )

  private fun TestWorkspace.open(
    source: java.io.File,
    encoding: Charset = Charsets.UTF_8,
    showLineNumbers: Boolean = false,
    limits: PagedTextLimits = this@PagedTextDocumentTest.limits
  ) = PagedTextDocument.open(
    source,
    cache,
    encoding,
    showLineNumbers,
    limits
  )

  private fun withWorkspace(block: TestWorkspace.() -> Unit) {
    val root = Files.createTempDirectory("nitro-text-test").toFile()
    try {
      TestWorkspace(root, root.resolve("cache")).block()
    } finally {
      root.deleteRecursively()
    }
  }

  private data class TestWorkspace(
    val root: java.io.File,
    val cache: java.io.File
  ) {
    fun resolve(name: String) = root.resolve(name)
  }
}
