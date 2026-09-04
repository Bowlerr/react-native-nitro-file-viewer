package com.margelo.nitro.nitrofileviewer

import java.io.Closeable
import java.io.DataOutputStream
import java.io.EOFException
import java.io.File
import java.io.InputStreamReader
import java.io.RandomAccessFile
import java.nio.charset.Charset
import java.nio.charset.CodingErrorAction

internal data class PagedTextLimits(
  val maxLineLengthBytes: Int,
  val maxDecodedTextBytes: Long,
  val maxProcessingTimeMilliseconds: Long
)

internal data class PagedTextSearchHit(
  val page: Int,
  val start: Int,
  val endExclusive: Int
)

internal data class PagedTextSearchResult(
  val hits: List<PagedTextSearchHit>,
  val total: Long
)

internal class PagedTextException(
  val kind: Kind,
  message: String
) : Exception(message) {
  enum class Kind { CORRUPTED, LIMIT, CANCELLED, TIMEOUT }
}

/**
 * Streaming, disk-backed plain-text model. Source text is decoded in bounded
 * chunks and persisted as length-prefixed UTF-8 pages in app-private cache.
 * Only page offsets remain resident; page content is loaded on demand.
 */
internal class PagedTextDocument private constructor(
  private val backingFile: File,
  private val pageOffsets: LongArray,
  val lineCount: Int
) : Closeable {
  private val reader = RandomAccessFile(backingFile, "r")
  private val readLock = Any()

  val pageCount: Int get() = pageOffsets.size

  fun readPage(index: Int): String {
    require(index in pageOffsets.indices) { "Page index is outside the text document." }
    return synchronized(readLock) {
      reader.seek(pageOffsets[index])
      val byteCount = reader.readInt()
      if (byteCount < 0) throw EOFException("Negative text-page length.")
      val bytes = ByteArray(byteCount)
      reader.readFully(bytes)
      bytes.toString(Charsets.UTF_8)
    }
  }

  fun search(
    query: String,
    maximumStoredHits: Int = 10_000,
    maxProcessingTimeMilliseconds: Long,
    isCancelled: () -> Boolean = { false }
  ): PagedTextSearchResult {
    if (query.isEmpty()) return PagedTextSearchResult(emptyList(), 0)
    val started = System.nanoTime()
    val hits = ArrayList<PagedTextSearchHit>()
    var total = 0L
    for (page in pageOffsets.indices) {
      if (isCancelled()) throw PagedTextException(
        PagedTextException.Kind.CANCELLED,
        "Text search was cancelled."
      )
      if ((System.nanoTime() - started) / 1_000_000 > maxProcessingTimeMilliseconds) {
        throw PagedTextException(
          PagedTextException.Kind.TIMEOUT,
          "Text search exceeded maxProcessingTimeMs."
        )
      }
      val content = readPage(page)
      var location = 0
      while (location < content.length) {
        val found = content.indexOf(query, location, ignoreCase = true)
        if (found < 0) break
        total += 1
        if (hits.size < maximumStoredHits) {
          hits += PagedTextSearchHit(page, found, found + query.length)
        }
        location = maxOf(found + query.length, location + 1)
      }
    }
    return PagedTextSearchResult(hits, total)
  }

  override fun close() {
    synchronized(readLock) { reader.close() }
    PagedTextCacheRegistry.release(backingFile)
    backingFile.parentFile?.takeIf { it.list()?.isEmpty() == true }?.delete()
  }

  companion object {
    private const val TARGET_PAGE_CHARACTERS = 64 * 1024
    private const val TARGET_PAGE_LINES = 256

    fun cleanupAbandoned(cacheDirectory: File): Int =
      PagedTextCacheRegistry.cleanup(cacheDirectory)

    fun open(
      source: File,
      cacheDirectory: File,
      encoding: Charset,
      showLineNumbers: Boolean,
      limits: PagedTextLimits,
      isCancelled: () -> Boolean = { false }
    ): PagedTextDocument {
      if (!cacheDirectory.exists() && !cacheDirectory.mkdirs()) {
        throw PagedTextException(
          PagedTextException.Kind.CORRUPTED,
          "Could not create the private text cache."
        )
      }
      val output = PagedTextCacheRegistry.create(cacheDirectory)
      try {
        val offsets = PagedLongArrayBuilder()
        val page = StringBuilder(TARGET_PAGE_CHARACTERS)
        var generatedPrefixBytes = 0L
        var decodedBytes = 0L
        var lineNumber = 1
        var linesInPage = 0
        var currentLineBytes = 0
        var atLineStart = true
        var previousWasCarriageReturn = false
        var firstCharacter = true
        val started = System.nanoTime()

        fun checkState() {
          if (isCancelled()) throw PagedTextException(
            PagedTextException.Kind.CANCELLED,
            "Text indexing was cancelled."
          )
          if ((System.nanoTime() - started) / 1_000_000 > limits.maxProcessingTimeMilliseconds) {
            throw PagedTextException(
              PagedTextException.Kind.TIMEOUT,
              "Text indexing exceeded maxProcessingTimeMs."
            )
          }
        }

        output.outputStream().buffered().let(::DataOutputStream).use { data ->
          fun flushPage() {
            if (page.isEmpty() && offsets.size > 0) return
            val bytes = page.toString().toByteArray(Charsets.UTF_8)
            decodedBytes += bytes.size - generatedPrefixBytes
            if (decodedBytes > limits.maxDecodedTextBytes) {
              throw PagedTextException(
                PagedTextException.Kind.LIMIT,
                "The text document exceeds maxDecodedTextBytes."
              )
            }
            offsets.add(data.size().toLong())
            data.writeInt(bytes.size)
            data.write(bytes)
            page.setLength(0)
            generatedPrefixBytes = 0
            linesInPage = 0
          }

          fun appendPrefixIfNeeded() {
            if (!atLineStart || !showLineNumbers) return
            val prefix = "$lineNumber\t"
            page.append(prefix)
            generatedPrefixBytes += prefix.toByteArray(Charsets.UTF_8).size
            atLineStart = false
          }

          val decoder = encoding.newDecoder()
            .onMalformedInput(CodingErrorAction.REPORT)
            .onUnmappableCharacter(CodingErrorAction.REPORT)
          InputStreamReader(source.inputStream().buffered(), decoder).use { input ->
            val buffer = CharArray(16 * 1024)
            while (true) {
              checkState()
              val count = input.read(buffer)
              if (count < 0) break
              for (index in 0 until count) {
                var character = buffer[index]
                if (firstCharacter) {
                  firstCharacter = false
                  if (character == '\uFEFF') continue
                }
                if (previousWasCarriageReturn) {
                  previousWasCarriageReturn = false
                  if (character == '\n') continue
                }
                if (character == '\r') {
                  character = '\n'
                  previousWasCarriageReturn = true
                }

                appendPrefixIfNeeded()
                page.append(character)
                currentLineBytes += utf8Length(character)
                if (currentLineBytes > limits.maxLineLengthBytes) {
                  throw PagedTextException(
                    PagedTextException.Kind.LIMIT,
                    "A text line exceeds maxLineLengthBytes."
                  )
                }
                if (character == '\n') {
                  lineNumber += 1
                  linesInPage += 1
                  currentLineBytes = 0
                  atLineStart = true
                }
                if (
                  page.length >= TARGET_PAGE_CHARACTERS &&
                  !Character.isHighSurrogate(character)
                ) {
                  flushPage()
                } else if (linesInPage >= TARGET_PAGE_LINES) {
                  flushPage()
                }
              }
            }
          }

          if (showLineNumbers && atLineStart) {
            val prefix = "$lineNumber\t"
            page.append(prefix)
            generatedPrefixBytes += prefix.length
          }
          if (page.isNotEmpty() || offsets.size == 0) flushPage()
        }

        return PagedTextDocument(output, offsets.toArray(), lineNumber)
      } catch (error: java.nio.charset.CharacterCodingException) {
        PagedTextCacheRegistry.release(output)
        throw PagedTextException(
          PagedTextException.Kind.CORRUPTED,
          "The text does not match the configured encoding."
        )
      } catch (error: Throwable) {
        PagedTextCacheRegistry.release(output)
        throw error
      }
    }

    private fun utf8Length(character: Char): Int = when {
      character.code <= 0x7F -> 1
      character.code <= 0x7FF -> 2
      else -> 3
    }
  }
}

private object PagedTextCacheRegistry {
  private val activePaths = mutableSetOf<String>()

  @Synchronized
  fun create(directory: File): File {
    cleanupLocked(directory)
    return File.createTempFile("text-", ".pages", directory).also {
      activePaths += it.canonicalPath
    }
  }

  @Synchronized
  fun cleanup(directory: File): Int = cleanupLocked(directory)

  private fun cleanupLocked(directory: File): Int {
    var removed = 0
    directory.listFiles { file ->
      file.name.startsWith("text-") && file.name.endsWith(".pages")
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

private class PagedLongArrayBuilder(initialCapacity: Int = 64) {
  private var values = LongArray(initialCapacity)
  var size: Int = 0
    private set

  fun add(value: Long) {
    if (size == values.size) values = values.copyOf(values.size * 2)
    values[size++] = value
  }

  fun toArray(): LongArray = values.copyOf(size)
}
