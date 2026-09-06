package com.margelo.nitro.nitrofileviewer

import java.io.Closeable
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.EOFException
import java.io.File
import java.io.RandomAccessFile
import java.io.Reader
import java.nio.charset.Charset
import kotlin.math.max

internal data class DelimitedTextLimits(
  val maxRows: Int,
  val maxColumns: Int,
  val maxPopulatedCells: Int,
  val maxFormulaLikeCells: Int,
  val maxFieldLengthBytes: Int,
  val maxLineLengthBytes: Int,
  val maxDecodedTextBytes: Long,
  val maxProcessingTimeMilliseconds: Long
)

internal class DelimitedTextException(
  val kind: Kind,
  message: String
) : Exception(message) {
  enum class Kind { CORRUPTED, LIMIT, CELL_LIMIT, CANCELLED, TIMEOUT }
}

internal data class DelimitedTextSearchResult(
  val hits: List<Pair<Int, Int>>,
  val total: Long
)

/**
 * Disk-backed CSV/TSV model. Parsing is streaming; only row offsets remain in
 * memory. Fields are persisted as length-prefixed UTF-8 in app-private cache.
 */
internal class DelimitedTextDocument private constructor(
  private val backingFile: File,
  private val rowOffsets: LongArray,
  val columnCount: Int,
  val delimiter: Char,
  val hasHeader: Boolean
) : Closeable {
  private val reader = RandomAccessFile(backingFile, "r")
  private val readLock = Any()

  val rowCount: Int get() = rowOffsets.size

  fun readRow(index: Int): List<String> {
    require(index in rowOffsets.indices) { "Row index is outside the document." }
    return synchronized(readLock) {
      reader.seek(rowOffsets[index])
      val fieldCount = reader.readInt()
      List(fieldCount) {
        val byteCount = reader.readInt()
        if (byteCount < 0) throw EOFException("Negative field length.")
        val bytes = ByteArray(byteCount)
        reader.readFully(bytes)
        bytes.toString(Charsets.UTF_8)
      }
    }
  }

  /**
   * Searches the private row store in one buffered, sequential pass. This
   * avoids a seek and a row-list allocation for every row in large files.
   */
  fun search(
    query: String,
    maximumStoredResults: Int = 10_000,
    isCancelled: () -> Boolean = { false }
  ): DelimitedTextSearchResult? {
    require(query.isNotEmpty()) { "Search query must not be empty." }
    require(maximumStoredResults >= 0) { "Result limit must not be negative." }

    val hits = ArrayList<Pair<Int, Int>>(minOf(128, maximumStoredResults))
    var total = 0L
    backingFile.inputStream().buffered().let(::DataInputStream).use { input ->
      repeat(rowCount) { row ->
        if (isCancelled()) return null
        val fieldCount = input.readInt()
        if (fieldCount < 0) throw EOFException("Negative field count.")
        repeat(fieldCount) { column ->
          val byteCount = input.readInt()
          if (byteCount < 0) throw EOFException("Negative field length.")
          val value = ByteArray(byteCount).also(input::readFully).toString(Charsets.UTF_8)
          if (value.contains(query, ignoreCase = true)) {
            total += 1
            if (hits.size < maximumStoredResults) hits += row to column
          }
        }
      }
    }
    return DelimitedTextSearchResult(hits, total)
  }

  override fun close() {
    synchronized(readLock) { reader.close() }
    DelimitedCacheRegistry.release(backingFile)
    backingFile.parentFile?.takeIf { it.list()?.isEmpty() == true }?.delete()
  }

  companion object {
    /** Removes crash-abandoned row stores while preserving live viewers. */
    fun cleanupAbandoned(cacheDirectory: File): Int =
      DelimitedCacheRegistry.cleanupAbandoned(cacheDirectory)

    fun open(
      source: File,
      cacheDirectory: File,
      format: ResolvedFormat,
      encoding: Charset,
      delimiterHint: String,
      hasHeader: Boolean,
      limits: DelimitedTextLimits,
      isCancelled: () -> Boolean = { false }
    ): DelimitedTextDocument {
      if (!cacheDirectory.exists() && !cacheDirectory.mkdirs()) {
        throw DelimitedTextException(
          DelimitedTextException.Kind.CORRUPTED,
          "Could not create the private CSV cache."
        )
      }
      val delimiter = delimiterHint.firstOrNull()
        ?: detectDelimiter(source, encoding, format)
      val output = DelimitedCacheRegistry.create(cacheDirectory)

      try {
        val offsets = LongArrayBuilder()
        var maximumColumns = 0
        var populatedCells = 0L
        var formulaLikeCells = 0L
        var decodedBytes = 0L
        val started = System.nanoTime()

        source.inputStream().buffered().reader(encoding).buffered().use { input ->
          output.outputStream().buffered().let(::DataOutputStream).use { data ->
            val parser = StreamingDelimitedParser(
              input,
              delimiter,
              limits.maxFieldLengthBytes,
              limits.maxLineLengthBytes
            )
            while (true) {
              if (isCancelled()) throw DelimitedTextException(
                DelimitedTextException.Kind.CANCELLED,
                "CSV parsing was cancelled."
              )
              if (elapsedMilliseconds(started) > limits.maxProcessingTimeMilliseconds) {
                throw DelimitedTextException(
                  DelimitedTextException.Kind.TIMEOUT,
                  "CSV parsing exceeded maxProcessingTimeMs."
                )
              }
              val row = parser.nextRow() ?: break
              if (offsets.size >= limits.maxRows) cellLimit("CSV exceeds maxRowCount.")
              if (row.size > limits.maxColumns) cellLimit("CSV exceeds maxColumnCount.")

              var lineBytes = 0L
              val encoded = ArrayList<ByteArray>(row.size)
              row.forEach { field ->
                val bytes = field.toByteArray(Charsets.UTF_8)
                if (bytes.size > limits.maxFieldLengthBytes) {
                  limit("CSV field exceeds maxFieldLengthBytes.")
                }
                lineBytes += bytes.size
                decodedBytes += bytes.size
                if (field.isNotEmpty()) populatedCells += 1
                when (field.firstOrNull()) {
                  '=', '+', '-', '@' -> formulaLikeCells += 1
                  else -> Unit
                }
                encoded += bytes
              }
              if (lineBytes > limits.maxLineLengthBytes) limit("CSV row exceeds maxLineLengthBytes.")
              if (decodedBytes > limits.maxDecodedTextBytes) limit("CSV exceeds maxDecodedTextBytes.")
              if (populatedCells > limits.maxPopulatedCells) {
                cellLimit("CSV exceeds maxPopulatedCells.")
              }
              if (formulaLikeCells > limits.maxFormulaLikeCells) limit("CSV exceeds maxFormulaCount.")

              offsets.add(data.size().toLong())
              data.writeInt(encoded.size)
              encoded.forEach { bytes ->
                data.writeInt(bytes.size)
                data.write(bytes)
              }
              maximumColumns = max(maximumColumns, encoded.size)
            }
          }
        }

        if (offsets.size == 0) {
          throw DelimitedTextException(
            DelimitedTextException.Kind.CORRUPTED,
            "The delimited document contains no rows."
          )
        }
        return DelimitedTextDocument(
          output,
          offsets.toArray(),
          maximumColumns,
          delimiter,
          hasHeader
        )
      } catch (error: Throwable) {
        DelimitedCacheRegistry.release(output)
        cacheDirectory.takeIf { it.list()?.isEmpty() == true }?.delete()
        throw error
      }
    }

    private fun detectDelimiter(
      source: File,
      encoding: Charset,
      format: ResolvedFormat
    ): Char {
      if (format == ResolvedFormat.TSV) return '\t'
      val counts = linkedMapOf(',' to 0, ';' to 0, '\t' to 0, '|' to 0)
      source.inputStream().buffered().reader(encoding).buffered().use { reader ->
        var quoted = false
        var previousWasQuote = false
        var characters = 0
        var rows = 0
        while (characters < 131_072 && rows < 64) {
          val value = reader.read()
          if (value < 0) break
          val character = value.toChar()
          characters += 1
          if (character == '"') {
            if (quoted && previousWasQuote) {
              previousWasQuote = false
            } else {
              quoted = !quoted
              previousWasQuote = quoted
            }
          } else {
            previousWasQuote = false
            if (!quoted) {
              if (character == '\n') rows += 1
              if (character in counts) counts[character] = counts.getValue(character) + 1
            }
          }
        }
      }
      return counts.maxByOrNull { it.value }?.takeIf { it.value > 0 }?.key ?: ','
    }

    private fun elapsedMilliseconds(started: Long): Long =
      (System.nanoTime() - started) / 1_000_000

    private fun limit(message: String): Nothing = throw DelimitedTextException(
      DelimitedTextException.Kind.LIMIT,
      message
    )

    private fun cellLimit(message: String): Nothing = throw DelimitedTextException(
      DelimitedTextException.Kind.CELL_LIMIT,
      message
    )
  }
}

private object DelimitedCacheRegistry {
  private val activePaths = mutableSetOf<String>()

  @Synchronized
  fun create(directory: File): File {
    cleanupAbandonedLocked(directory)
    return File.createTempFile("table-", ".rows", directory).also {
      activePaths += it.canonicalPath
    }
  }

  @Synchronized
  fun cleanupAbandoned(directory: File): Int = cleanupAbandonedLocked(directory)

  private fun cleanupAbandonedLocked(directory: File): Int {
    var removed = 0
    directory.listFiles { file ->
      file.name.startsWith("table-") && file.name.endsWith(".rows")
    }?.forEach { file ->
      if (file.canonicalPath !in activePaths && file.delete()) removed += 1
    }
    return removed
  }

  @Synchronized
  fun release(file: File) {
    activePaths -= file.canonicalPath
    file.delete()
  }
}

private class StreamingDelimitedParser(
  private val reader: Reader,
  private val delimiter: Char,
  private val maxFieldCharacters: Int,
  private val maxRowCharacters: Int
) {
  private var pending = -1
  private var finished = false

  fun nextRow(): List<String>? {
    if (finished) return null
    val row = ArrayList<String>()
    val field = StringBuilder()
    var quoted = false
    var atFieldStart = true
    var sawInput = false
    var completedCharacters = 0

    while (true) {
      val value = if (pending >= 0) pending.also { pending = -1 } else reader.read()
      if (value < 0) {
        finished = true
        if (!sawInput && row.isEmpty() && field.isEmpty()) return null
        if (quoted) throw DelimitedTextException(
          DelimitedTextException.Kind.CORRUPTED,
          "CSV ended inside a quoted field."
        )
        row += field.toString()
        return row
      }

      sawInput = true
      val character = value.toChar()
      if (quoted) {
        if (character == '"') {
          val next = reader.read()
          if (next == '"'.code) {
            appendChecked(field, '"', completedCharacters)
          } else {
            quoted = false
            pending = next
          }
        } else {
          appendChecked(field, if (character == '\r') '\n' else character, completedCharacters)
          if (character == '\r') {
            val next = reader.read()
            if (next != '\n'.code) pending = next
          }
        }
        continue
      }

      when {
        character == '"' && atFieldStart -> {
          quoted = true
          atFieldStart = false
        }
        character == delimiter -> {
          row += field.toString()
          completedCharacters += field.length
          checkRowLength(completedCharacters)
          field.setLength(0)
          atFieldStart = true
        }
        character == '\n' -> {
          row += field.toString()
          return row
        }
        character == '\r' -> {
          val next = reader.read()
          if (next != '\n'.code) pending = next
          row += field.toString()
          return row
        }
        else -> {
          appendChecked(field, character, completedCharacters)
          atFieldStart = false
        }
      }
    }
  }

  private fun appendChecked(field: StringBuilder, character: Char, completed: Int) {
    field.append(character)
    if (field.length > maxFieldCharacters) throw DelimitedTextException(
      DelimitedTextException.Kind.LIMIT,
      "CSV field exceeds maxFieldLengthBytes."
    )
    checkRowLength(completed + field.length)
  }

  private fun checkRowLength(characters: Int) {
    if (characters > maxRowCharacters) throw DelimitedTextException(
      DelimitedTextException.Kind.LIMIT,
      "CSV row exceeds maxLineLengthBytes."
    )
  }
}

private class LongArrayBuilder(initialCapacity: Int = 1024) {
  private var values = LongArray(initialCapacity)
  var size: Int = 0
    private set

  fun add(value: Long) {
    if (size == values.size) values = values.copyOf(values.size * 2)
    values[size++] = value
  }

  fun toArray(): LongArray = values.copyOf(size)
}
