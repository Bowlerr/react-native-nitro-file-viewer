package com.margelo.nitro.nitrofileviewer

import java.io.ByteArrayInputStream
import java.io.File
import java.nio.charset.Charset
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import kotlin.system.measureTimeMillis

class FileFormatDetectorTest {
  private val ole = byteArrayOf(
    0xD0.toByte(), 0xCF.toByte(), 0x11, 0xE0.toByte(),
    0xA1.toByte(), 0xB1.toByte(), 0x1A, 0xE1.toByte(),
    0, 0, 0, 0
  )

  @Test
  fun `detects every checked-in real format fixture`() {
    val expected = mapOf(
      "document.pdf" to ResolvedFormat.PDF,
      "document-capabilities.pdf" to ResolvedFormat.PDF,
      "document-password-aes256.pdf" to ResolvedFormat.PDF,
      "document-password-restricted-aes256.pdf" to ResolvedFormat.PDF,
      "document.doc" to ResolvedFormat.DOC,
      "document-password.doc" to ResolvedFormat.DOC,
      "document-unicode-password.doc" to ResolvedFormat.DOC,
      "document.docx" to ResolvedFormat.DOCX,
      "document-password.docx" to ResolvedFormat.DOCX,
      "document-unicode-password.docx" to ResolvedFormat.DOCX,
      "document.rtf" to ResolvedFormat.RTF,
      "document.odt" to ResolvedFormat.ODT,
      "document-password.odt" to ResolvedFormat.ODT,
      "document-unicode-password.odt" to ResolvedFormat.ODT,
      "plain-text.txt" to ResolvedFormat.TXT,
      "markdown.md" to ResolvedFormat.MARKDOWN,
      "spreadsheet.xls" to ResolvedFormat.XLS,
      "spreadsheet-password.xls" to ResolvedFormat.XLS,
      "spreadsheet-unicode-password.xls" to ResolvedFormat.XLS,
      "spreadsheet.xlsx" to ResolvedFormat.XLSX,
      "spreadsheet-password.xlsx" to ResolvedFormat.XLSX,
      "spreadsheet-unicode-password.xlsx" to ResolvedFormat.XLSX,
      "spreadsheet.ods" to ResolvedFormat.ODS,
      "spreadsheet-password.ods" to ResolvedFormat.ODS,
      "spreadsheet-unicode-password.ods" to ResolvedFormat.ODS,
      "delimited.csv" to ResolvedFormat.CSV,
      "delimited.tsv" to ResolvedFormat.TSV,
      "presentation.ppt" to ResolvedFormat.PPT,
      "presentation.pptx" to ResolvedFormat.PPTX,
      "presentation-password.pptx" to ResolvedFormat.PPTX,
      "presentation-unicode-password.pptx" to ResolvedFormat.PPTX,
      "presentation.pps" to ResolvedFormat.PPS,
      "presentation.ppsx" to ResolvedFormat.PPSX,
      "presentation-password.ppsx" to ResolvedFormat.PPSX,
      "presentation-unicode-password.ppsx" to ResolvedFormat.PPSX,
      "presentation.odp" to ResolvedFormat.ODP,
      "presentation-password.odp" to ResolvedFormat.ODP,
      "presentation-unicode-password.odp" to ResolvedFormat.ODP
    )

    expected.forEach { (name, format) ->
      val fixture = fixture(name)
      val bytesBefore = fixture.readBytes()
      assertEquals(
        format,
        FileFormatDetector.detect(
          fixture.inputStream(),
          SupportedFormat.AUTO,
          name,
          fixture,
          Charsets.UTF_8
        )
      )
      assertArrayEquals(bytesBefore, fixture.readBytes())
    }
  }

  @Test
  fun `uses only the original direct filename as the auto fallback`() {
    fun detectFile(
      file: File,
      type: SupportedFormat,
      label: String,
      originalName: String? = file.name
    ) = FileFormatDetector.detect(
      file.inputStream(),
      type,
      label,
      file,
      Charsets.UTF_8,
      originalDirectFileName = originalName
    )

    fun expectAutoLabels(file: File, expected: ResolvedFormat) {
      for (label in listOf("", "Field notes", "Field notes.unknown")) {
        assertEquals(
          "${file.name} displayName=$label",
          expected,
          detectFile(file, SupportedFormat.AUTO, label)
        )
      }
    }

    for ((name, expected) in listOf(
      "plain-text.txt" to ResolvedFormat.TXT,
      "markdown.md" to ResolvedFormat.MARKDOWN,
      "delimited.csv" to ResolvedFormat.CSV,
      "delimited.tsv" to ResolvedFormat.TSV,
      "presentation.pps" to ResolvedFormat.PPS,
      "presentation.ppsx" to ResolvedFormat.PPSX,
      "presentation-password.ppsx" to ResolvedFormat.PPSX
    )) {
      expectAutoLabels(fixture(name), expected)
    }

    val markdown = fixture("markdown.md")
    val alias = File.createTempFile("nitro-markdown-", ".markdown")
    try {
      markdown.copyTo(alias, overwrite = true)
      expectAutoLabels(alias, ResolvedFormat.MARKDOWN)
    } finally {
      check(alias.delete()) { "Could not remove the test-owned Markdown alias" }
    }

    val noOriginalName = assertThrows(FileFormatDetectionException::class.java) {
      detectFile(markdown, SupportedFormat.AUTO, "", originalName = null)
    }
    assertEquals(FileFormatDetectionException.Kind.UNSUPPORTED, noOriginalName.kind)

    val docx = fixture("document.docx")
    val mismatch = assertThrows(FileFormatDetectionException::class.java) {
      detectFile(docx, SupportedFormat.AUTO, "Report.xlsx")
    }
    assertEquals(FileFormatDetectionException.Kind.MISMATCH, mismatch.kind)
    assertEquals(ResolvedFormat.DOCX, detectFile(docx, SupportedFormat.DOCX, "Report.xlsx"))
    val explicitMismatch = assertThrows(FileFormatDetectionException::class.java) {
      detectFile(docx, SupportedFormat.XLSX, "Report.docx")
    }
    assertEquals(FileFormatDetectionException.Kind.MISMATCH, explicitMismatch.kind)
  }

  @Test
  fun `rejects an OLE container without an office family hint`() {
    val error = assertThrows(FileFormatDetectionException::class.java) {
      detect(ole, SupportedFormat.AUTO, "renamed.bin", Charsets.UTF_8)
    }
    assertEquals(FileFormatDetectionException.Kind.CORRUPTED, error.kind)
  }

  @Test
  fun `rejects a misleading legacy OLE extension`() {
    val error = assertThrows(FileFormatDetectionException::class.java) {
      detect(fixture("document.doc").readBytes(), SupportedFormat.AUTO, "renamed.xls", Charsets.UTF_8)
    }
    assertEquals(FileFormatDetectionException.Kind.MISMATCH, error.kind)
  }

  @Test
  fun `rejects truncated OOXML as corrupted before renderer dispatch`() {
    val source = File.createTempFile("nitro-truncated-", ".docx")
    try {
      source.writeBytes(fixture("document.docx").readBytes().copyOf(512))
      val error = assertThrows(FileFormatDetectionException::class.java) {
        FileFormatDetector.detect(
          source.inputStream(),
          SupportedFormat.AUTO,
          source.name,
          source,
          Charsets.UTF_8
        )
      }
      assertEquals(FileFormatDetectionException.Kind.CORRUPTED, error.kind)
    } finally {
      source.delete()
    }
  }

  @Test
  fun `enforces declared ZIP expansion limit before renderer dispatch`() {
    val source = fixture("document.docx")
    val error = assertThrows(FileFormatDetectionException::class.java) {
      FileFormatDetector.detect(
        source.inputStream(),
        SupportedFormat.AUTO,
        source.name,
        source,
        Charsets.UTF_8,
        1
      )
    }
    assertEquals(FileFormatDetectionException.Kind.LIMIT, error.kind)
  }

  @Test
  fun `rejects ZIP traversal entries and generic ZIP encryption`() {
    val original = fixture("document.docx").readBytes()
    val centralOffset = original.indexOfSequence(byteArrayOf(0x50, 0x4B, 0x01, 0x02))
    require(centralOffset >= 0)

    val traversing = original.copyOf().apply {
      this[centralOffset + 46] = '.'.code.toByte()
      this[centralOffset + 47] = '.'.code.toByte()
      this[centralOffset + 48] = '/'.code.toByte()
    }
    val traversalError = assertThrows(FileFormatDetectionException::class.java) {
      detect(traversing, SupportedFormat.AUTO, "traversing.docx", Charsets.UTF_8)
    }
    assertEquals(FileFormatDetectionException.Kind.CORRUPTED, traversalError.kind)

    val genericallyEncrypted = original.copyOf().apply {
      this[centralOffset + 8] = (this[centralOffset + 8].toInt() or 0x01).toByte()
    }
    val encryptionError = assertThrows(FileFormatDetectionException::class.java) {
      detect(genericallyEncrypted, SupportedFormat.AUTO, "generic-encryption.docx", Charsets.UTF_8)
    }
    assertEquals(
      FileFormatDetectionException.Kind.UNSUPPORTED_ENCRYPTION,
      encryptionError.kind
    )
  }

  @Test
  fun `validates text with the caller configured encoding`() {
    val bytes = "price £10".toByteArray(Charset.forName("windows-1252"))
    assertEquals(
      ResolvedFormat.TXT,
      detect(bytes, SupportedFormat.TXT, "ignored.bin", Charset.forName("windows-1252"))
    )

    val error = assertThrows(FileFormatDetectionException::class.java) {
      detect(bytes, SupportedFormat.TXT, "ignored.bin", Charsets.UTF_8)
    }
    assertEquals(FileFormatDetectionException.Kind.UNSUPPORTED, error.kind)
  }

  @Test
  fun `bounded deterministic mutations do not crash or alter their input`() {
    val random = DeterministicRandom()
    var executions = 0
    val elapsed = measureTimeMillis {
      listOf("document.docx", "document.doc", "document.pdf", "plain-text.txt")
        .forEach { name ->
          val original = fixture(name).readBytes()
          repeat(128) { iteration ->
            val candidate = mutate(original, iteration, random)
            val before = candidate.copyOf()
            try {
              FileFormatDetector.detect(
                ByteArrayInputStream(candidate),
                SupportedFormat.AUTO,
                name,
                null,
                Charsets.UTF_8,
                16L * 1024L * 1024L
              )
            } catch (_: FileFormatDetectionException) {
              // A typed rejection is an expected outcome for a mutated input.
            }
            assertArrayEquals(before, candidate)
            executions += 1
          }
        }
    }
    assertEquals(512, executions)
    check(elapsed < 20_000) {
      "Mutation smoke suite exceeded its 20-second ceiling: ${elapsed}ms"
    }
  }

  private fun detect(
    bytes: ByteArray,
    declared: SupportedFormat,
    name: String,
    charset: Charset
  ) = FileFormatDetector.detect(
    ByteArrayInputStream(bytes),
    declared,
    name,
    null,
    charset
  )

  private fun fixture(name: String): File {
    val workingDirectory = requireNotNull(System.getProperty("user.dir"))
    var directory = File(workingDirectory).canonicalFile
    repeat(8) {
      val candidate = directory.resolve("fixtures/office/$name")
      if (candidate.isFile) return candidate
      directory = directory.parentFile ?: error("Reached filesystem root locating $name")
    }
    error("Could not locate fixture $name from $workingDirectory")
  }

  private fun ByteArray.indexOfSequence(sequence: ByteArray): Int {
    if (sequence.isEmpty() || sequence.size > size) return -1
    for (offset in 0..size - sequence.size) {
      if (sequence.indices.all { this[offset + it] == sequence[it] }) return offset
    }
    return -1
  }

  private fun mutate(
    source: ByteArray,
    iteration: Int,
    random: DeterministicRandom
  ): ByteArray = when (iteration % 4) {
    0 -> source.copyOf(random.index(source.size + 1))
    1 -> source.copyOf().also { output ->
      if (output.isNotEmpty()) {
        repeat(1 + random.index(minOf(8, output.size))) {
          val offset = random.index(output.size)
          output[offset] = (output[offset].toInt() xor (random.next().toInt() or 1)).toByte()
        }
      }
    }
    2 -> source + ByteArray(random.index(65)) { random.next().toByte() }
    else -> source.copyOf().also { output ->
      if (output.isNotEmpty()) {
        val start = random.index(output.size)
        val count = minOf(output.size - start, 1 + random.index(64))
        output.fill(0, start, start + count)
      }
    }
  }

  private class DeterministicRandom {
    private var state = 0x4E49_5452_4F46_555AL

    fun next(): Long {
      state = state * 6_364_136_223_846_793_005L + 1_442_695_040_888_963_407L
      return state
    }

    fun index(upperBound: Int): Int {
      if (upperBound <= 0) return 0
      return java.lang.Long.remainderUnsigned(next(), upperBound.toLong()).toInt()
    }
  }
}
