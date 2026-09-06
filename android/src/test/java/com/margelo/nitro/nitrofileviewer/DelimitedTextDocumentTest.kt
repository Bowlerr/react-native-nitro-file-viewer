package com.margelo.nitro.nitrofileviewer

import java.nio.charset.Charset
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class DelimitedTextDocumentTest {
  @Test
  fun `streams quoted fields escaped quotes and embedded line breaks`() = withWorkspace {
    val source = resolve("quoted.csv")
    source.writeText(
      "name,note,value\nAlice,\"hello, world\",=1+1\nBob,\"two\nlines and \"\"quotes\"\"\",42\n"
    )

    val document = open(source)
    try {
      assertEquals(3, document.rowCount)
      assertEquals(3, document.columnCount)
      assertEquals(',', document.delimiter)
      assertEquals(listOf("name", "note", "value"), document.readRow(0))
      assertEquals(listOf("Alice", "hello, world", "=1+1"), document.readRow(1))
      assertEquals(listOf("Bob", "two\nlines and \"quotes\"", "42"), document.readRow(2))
    } finally {
      document.close()
    }
  }

  @Test
  fun `detects delimiters and decodes configured legacy text`() = withWorkspace {
    val source = resolve("legacy.csv")
    source.writeBytes("city;note\nZürich;café\n".toByteArray(Charset.forName("windows-1252")))

    val document = open(source, encoding = Charset.forName("windows-1252"))
    try {
      assertEquals(';', document.delimiter)
      assertEquals(listOf("Zürich", "café"), document.readRow(1))
    } finally {
      document.close()
    }
  }

  @Test
  fun `enforces row column field and formula-like cell limits`() = withWorkspace {
    val source = resolve("limits.csv")
    source.writeText("a,b\n=1,toolong\n")

    val error = assertThrows(DelimitedTextException::class.java) {
      open(
        source,
        limits = limits.copy(maxFieldLengthBytes = 4)
      )
    }
    assertEquals(DelimitedTextException.Kind.LIMIT, error.kind)

    val formulaError = assertThrows(DelimitedTextException::class.java) {
      open(
        source,
        limits = limits.copy(maxFormulaLikeCells = 0)
      )
    }
    assertEquals(DelimitedTextException.Kind.LIMIT, formulaError.kind)
  }

  @Test
  fun `classifies worksheet dimensions as cell limits`() = withWorkspace {
    val source = resolve("cell-limit.csv")
    source.writeText("a,b\n1,2\n")

    val error = assertThrows(DelimitedTextException::class.java) {
      open(source, limits = limits.copy(maxRows = 1))
    }
    assertEquals(DelimitedTextException.Kind.CELL_LIMIT, error.kind)
  }

  @Test
  fun `rejects truncated quoted data`() = withWorkspace {
    val source = resolve("truncated.csv")
    source.writeText("a,\"unterminated")

    val error = assertThrows(DelimitedTextException::class.java) { open(source) }
    assertEquals(DelimitedTextException.Kind.CORRUPTED, error.kind)
  }

  @Test
  fun `removes abandoned private row stores on the next open`() = withWorkspace {
    cache.mkdirs()
    val abandoned = cache.resolve("table-abandoned.rows").apply { writeText("stale") }
    val source = resolve("fresh.csv").apply { writeText("a,b\n1,2\n") }

    val document = open(source)
    try {
      assertEquals(false, abandoned.exists())
    } finally {
      document.close()
    }
  }

  @Test
  fun `explicit cleanup removes abandoned stores but preserves a live viewer`() = withWorkspace {
    val source = resolve("active.csv").apply { writeText("a,b\n1,2\n") }
    val document = open(source)
    try {
      val activeStore = cache.listFiles().orEmpty().single { it.name.endsWith(".rows") }
      val abandoned = cache.resolve("table-abandoned.rows").apply { writeText("stale") }

      assertEquals(1, DelimitedTextDocument.cleanupAbandoned(cache))
      assertEquals(false, abandoned.exists())
      assertEquals(true, activeStore.exists())
      assertEquals(listOf("1", "2"), document.readRow(1))
    } finally {
      document.close()
    }
  }

  @Test
  fun `search streams every row while bounding retained results`() = withWorkspace {
    val source = resolve("search.csv").apply {
      writeText("name,note\nAlpha,first\nbeta,ALPHA\nAlpha,alpha\n")
    }
    val document = open(source)
    try {
      val result = document.search("alpha", maximumStoredResults = 2)

      assertEquals(4L, result?.total)
      assertEquals(listOf(1 to 0, 2 to 1), result?.hits)
    } finally {
      document.close()
    }
  }

  @Test
  fun `search can be cancelled between rows`() = withWorkspace {
    val source = resolve("cancel-search.csv").apply {
      writeText("name\nAlpha\nBeta\n")
    }
    val document = open(source)
    try {
      var checks = 0
      val result = document.search("alpha") { checks++ > 0 }

      assertEquals(null, result)
    } finally {
      document.close()
    }
  }

  private val limits
    get() = DelimitedTextLimits(
      maxRows = 100,
      maxColumns = 20,
      maxPopulatedCells = 1_000,
      maxFormulaLikeCells = 100,
      maxFieldLengthBytes = 1_024,
      maxLineLengthBytes = 8_192,
      maxDecodedTextBytes = 64 * 1_024,
      maxProcessingTimeMilliseconds = 5_000
    )

  private fun TestWorkspace.open(
    source: java.io.File,
    encoding: Charset = Charsets.UTF_8,
    limits: DelimitedTextLimits = this@DelimitedTextDocumentTest.limits
  ) = DelimitedTextDocument.open(
    source = source,
    cacheDirectory = cache,
    format = ResolvedFormat.CSV,
    encoding = encoding,
    delimiterHint = "",
    hasHeader = true,
    limits = limits
  )

  private fun withWorkspace(block: TestWorkspace.() -> Unit) {
    val root = Files.createTempDirectory("nitro-csv-test").toFile()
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
