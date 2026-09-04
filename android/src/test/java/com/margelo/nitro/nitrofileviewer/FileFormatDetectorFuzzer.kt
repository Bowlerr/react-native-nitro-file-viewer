package com.margelo.nitro.nitrofileviewer

import java.io.ByteArrayInputStream
import java.io.File
import java.nio.charset.Charset

/** Standalone Jazzer entry point for the production Android format detector. */
class FileFormatDetectorFuzzer private constructor() {
  companion object {
    private val names = arrayOf(
      "input.pdf", "input.doc", "input.docx", "input.rtf", "input.odt",
      "input.txt", "input.md", "input.xls", "input.xlsx", "input.ods",
      "input.csv", "input.tsv", "input.ppt", "input.pptx", "input.pps",
      "input.ppsx", "input.odp", "input.unknown"
    )

    private val encodings = arrayOf(
      Charsets.UTF_8,
      Charsets.UTF_16LE,
      Charsets.UTF_16BE,
      Charset.forName("windows-1252"),
      Charsets.ISO_8859_1
    )

    @JvmStatic
    fun fuzzerTestOneInput(input: ByteArray) {
      if (input.size > MAX_INPUT_BYTES) return

      val nameSelector = input.getOrNull(0)?.toUByte()?.toInt() ?: 0
      val encodingSelector = input.getOrNull(1)?.toUByte()?.toInt() ?: 0
      val useFallbackFile = input.getOrNull(2)?.toInt()?.and(1) == 1
      val payload = if (input.size > CONTROL_BYTES) {
        input.copyOfRange(CONTROL_BYTES, input.size)
      } else {
        byteArrayOf()
      }
      val original = payload.copyOf()
      val displayName = names[nameSelector % names.size]
      val encoding = encodings[encodingSelector % encodings.size]

      if (useFallbackFile) {
        detectFileBacked(payload, original, displayName, encoding)
      } else {
        detectStreamBacked(payload, original, displayName, encoding)
      }
    }

    private fun detectStreamBacked(
      payload: ByteArray,
      original: ByteArray,
      displayName: String,
      encoding: Charset
    ) {
      try {
        FileFormatDetector.detect(
          ByteArrayInputStream(payload),
          SupportedFormat.AUTO,
          displayName,
          null,
          encoding,
          MAX_DECOMPRESSED_BYTES
        )
      } catch (_: FileFormatDetectionException) {
        // Every typed detector rejection is a valid fuzz outcome.
      }
      check(payload.contentEquals(original)) { "stream-backed detection modified source bytes" }
    }

    private fun detectFileBacked(
      payload: ByteArray,
      original: ByteArray,
      displayName: String,
      encoding: Charset
    ) {
      val source = File.createTempFile("nitro-detector-fuzz-", ".bin")
      source.deleteOnExit()
      try {
        source.writeBytes(payload)
        try {
          FileFormatDetector.detect(
            source.inputStream(),
            SupportedFormat.AUTO,
            displayName,
            source,
            encoding,
            MAX_DECOMPRESSED_BYTES
          )
        } catch (_: FileFormatDetectionException) {
          // Every typed detector rejection is a valid fuzz outcome.
        }
        check(source.readBytes().contentEquals(original)) {
          "file-backed detection modified source bytes"
        }
      } finally {
        source.delete()
      }
    }

    private const val CONTROL_BYTES = 3
    private const val MAX_INPUT_BYTES = 2 * 1024 * 1024
    private const val MAX_DECOMPRESSED_BYTES = 16L * 1024 * 1024
  }
}
