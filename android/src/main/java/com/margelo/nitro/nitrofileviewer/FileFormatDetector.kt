package com.margelo.nitro.nitrofileviewer

import java.io.File
import java.io.InputStream
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.CharBuffer
import java.nio.charset.Charset
import java.util.Locale

internal class FileFormatDetectionException(
  val kind: Kind
) : Exception() {
  enum class Kind {
    EMPTY,
    CORRUPTED,
    LIMIT,
    UNSUPPORTED_ENCRYPTION,
    MISMATCH,
    UNSUPPORTED
  }
}

internal object FileFormatDetector {
  private val oleSignature = byteArrayOf(
    0xD0.toByte(), 0xCF.toByte(), 0x11, 0xE0.toByte(),
    0xA1.toByte(), 0xB1.toByte(), 0x1A, 0xE1.toByte()
  )

  fun detect(
    stream: InputStream,
    declared: SupportedFormat,
    displayName: String,
    fallbackFile: File?,
    textEncoding: Charset,
    maxDecompressedSizeBytes: Long = Long.MAX_VALUE,
    originalDirectFileName: String? = null
  ): ResolvedFormat {
    val prefix = stream.use { it.readUpTo(1024 * 1024) }
    if (prefix.isEmpty()) {
      throw FileFormatDetectionException(FileFormatDetectionException.Kind.EMPTY)
    }

    val tail = if (fallbackFile != null && fallbackFile.length() > prefix.size) {
      val tailSize = minOf(fallbackFile.length(), 1024L * 1024L).toInt()
      val bytes = ByteArray(tailSize)
      RandomAccessFile(fallbackFile, "r").use {
        it.seek(fallbackFile.length() - tailSize)
        it.readFully(bytes)
      }
      bytes
    } else {
      prefix
    }
    val searchable = if (tail === prefix) prefix else prefix + tail

    val hint = if (declared == SupportedFormat.AUTO) {
      extensionHint(displayName) ?: originalDirectFileName?.let(::extensionHint)
    } else {
      declared.toResolved()
    }

    if (prefix.startsWith("%PDF-".encodeToByteArray())) {
      requireHint(hint, setOf(ResolvedFormat.PDF))
      return ResolvedFormat.PDF
    }
    if (prefix.startsWith("{\\rtf".encodeToByteArray())) {
      requireHint(hint, setOf(ResolvedFormat.RTF))
      return ResolvedFormat.RTF
    }
    if (prefix.startsWith(oleSignature)) {
      val sourceSize = fallbackFile?.length() ?: prefix.size.toLong()
      if (!isStructurallyValidCompoundFile(prefix, sourceSize)) {
        throw FileFormatDetectionException(FileFormatDetectionException.Kind.CORRUPTED)
      }
      if (searchable.containsUtf16Le("EncryptionInfo") &&
        searchable.containsUtf16Le("EncryptedPackage")) {
        if (hint in encryptedOoxmlFormats) {
          return requireNotNull(hint)
        }
        if (hint != null) {
          throw FileFormatDetectionException(FileFormatDetectionException.Kind.MISMATCH)
        }
        throw FileFormatDetectionException(FileFormatDetectionException.Kind.UNSUPPORTED)
      }
      if (searchable.containsUtf16Le("WordDocument")) {
        requireHint(hint, setOf(ResolvedFormat.DOC))
        return ResolvedFormat.DOC
      }
      if (searchable.containsUtf16Le("Workbook") || searchable.containsUtf16Le("Book")) {
        requireHint(hint, setOf(ResolvedFormat.XLS))
        return ResolvedFormat.XLS
      }
      if (searchable.containsUtf16Le("PowerPoint Document")) {
        requireHint(hint, setOf(ResolvedFormat.PPT, ResolvedFormat.PPS))
        if (hint == ResolvedFormat.PPS) {
          return ResolvedFormat.PPS
        }
        return ResolvedFormat.PPT
      }
      throw FileFormatDetectionException(FileFormatDetectionException.Kind.UNSUPPORTED)
    }
    if (prefix.startsWith(byteArrayOf(0x50, 0x4B, 0x03, 0x04))) {
      val sourceSize = fallbackFile?.length() ?: prefix.size.toLong()
      val directory = zipDirectory(prefix, tail, sourceSize, fallbackFile)
      if (directory == null) {
        throw FileFormatDetectionException(FileFormatDetectionException.Kind.CORRUPTED)
      }
      validateZipEntries(
        prefix,
        sourceSize,
        fallbackFile,
        directory,
        maxDecompressedSizeBytes
      )
      val markers = searchable.toString(Charsets.ISO_8859_1)
      val detected = when {
        "word/" in markers -> ResolvedFormat.DOCX
        "xl/" in markers -> ResolvedFormat.XLSX
        "ppt/" in markers -> if (hint == ResolvedFormat.PPSX) {
          ResolvedFormat.PPSX
        } else {
          ResolvedFormat.PPTX
        }
        "application/vnd.oasis.opendocument.text" in markers -> ResolvedFormat.ODT
        "application/vnd.oasis.opendocument.spreadsheet" in markers -> ResolvedFormat.ODS
        "application/vnd.oasis.opendocument.presentation" in markers -> ResolvedFormat.ODP
        else -> null
      } ?: throw FileFormatDetectionException(FileFormatDetectionException.Kind.UNSUPPORTED)
      requireHint(hint, setOf(detected))
      return detected
    }

    if (hint in setOf(
        ResolvedFormat.TXT,
        ResolvedFormat.MARKDOWN,
        ResolvedFormat.CSV,
        ResolvedFormat.TSV
      )) {
      if (!isDecodablePrefix(prefix, textEncoding)) {
        throw FileFormatDetectionException(FileFormatDetectionException.Kind.UNSUPPORTED)
      }
      return requireNotNull(hint)
    }
    throw FileFormatDetectionException(FileFormatDetectionException.Kind.UNSUPPORTED)
  }

  private fun InputStream.readUpTo(maximumBytes: Int): ByteArray {
    require(maximumBytes >= 0)
    val bytes = ByteArray(maximumBytes)
    var offset = 0
    while (offset < maximumBytes) {
      val count = read(bytes, offset, maximumBytes - offset)
      if (count < 0) break
      if (count == 0) {
        val byte = read()
        if (byte < 0) break
        bytes[offset++] = byte.toByte()
      } else {
        offset += count
      }
    }
    return if (offset == bytes.size) bytes else bytes.copyOf(offset)
  }

  private fun requireHint(hint: ResolvedFormat?, allowed: Set<ResolvedFormat>) {
    if (hint != null && hint !in allowed) {
      throw FileFormatDetectionException(FileFormatDetectionException.Kind.MISMATCH)
    }
  }

  private fun extensionHint(name: String): ResolvedFormat? = when (
    name.substringAfterLast('.', "").lowercase(Locale.ROOT)
  ) {
    "pdf" -> ResolvedFormat.PDF
    "doc" -> ResolvedFormat.DOC
    "docx" -> ResolvedFormat.DOCX
    "rtf" -> ResolvedFormat.RTF
    "odt" -> ResolvedFormat.ODT
    "txt" -> ResolvedFormat.TXT
    "md", "markdown" -> ResolvedFormat.MARKDOWN
    "xls" -> ResolvedFormat.XLS
    "xlsx" -> ResolvedFormat.XLSX
    "ods" -> ResolvedFormat.ODS
    "csv" -> ResolvedFormat.CSV
    "tsv" -> ResolvedFormat.TSV
    "ppt" -> ResolvedFormat.PPT
    "pptx" -> ResolvedFormat.PPTX
    "pps" -> ResolvedFormat.PPS
    "ppsx" -> ResolvedFormat.PPSX
    "odp" -> ResolvedFormat.ODP
    else -> null
  }

  private fun SupportedFormat.toResolved(): ResolvedFormat? = when (this) {
    SupportedFormat.AUTO -> null
    else -> ResolvedFormat.entries.firstOrNull { it.name == name }
  }

  private fun ByteArray.startsWith(prefix: ByteArray): Boolean =
    size >= prefix.size && prefix.indices.all { this[it] == prefix[it] }

  private fun ByteArray.containsUtf16Le(value: String): Boolean {
    val marker = value.toByteArray(Charsets.UTF_16LE)
    if (marker.size > size) return false
    for (offset in 0..size - marker.size) {
      if (marker.indices.all { this[offset + it] == marker[it] }) return true
    }
    return false
  }

  private fun isDecodablePrefix(bytes: ByteArray, charset: Charset): Boolean {
    val decoder = charset.newDecoder()
    val output = CharBuffer.allocate(bytes.size * 2 + 2)
    return !decoder.decode(ByteBuffer.wrap(bytes), output, false).isError
  }

  private data class ZipDirectory(val offset: Long, val size: Long, val entries: Int)

  private fun zipDirectory(
    prefix: ByteArray,
    tail: ByteArray,
    sourceSize: Long,
    sourceFile: File?
  ): ZipDirectory? {
    val minimumEocdSize = 22
    if (sourceSize < minimumEocdSize || tail.size < minimumEocdSize) return null

    val minimumIndex = maxOf(0, tail.size - (65_535 + minimumEocdSize))
    var index = tail.size - minimumEocdSize
    var eocdIndex = -1
    while (index >= minimumIndex) {
      if (tail[index] == 0x50.toByte() && tail[index + 1] == 0x4B.toByte() &&
        tail[index + 2] == 0x05.toByte() && tail[index + 3] == 0x06.toByte()) {
        eocdIndex = index
        break
      }
      index--
    }
    if (eocdIndex < 0) return null

    val commentLength = tail.readUInt16Le(eocdIndex + 20)
    val eocdOffset = sourceSize - tail.size + eocdIndex
    if (eocdOffset + minimumEocdSize + commentLength != sourceSize) return null

    val diskNumber = tail.readUInt16Le(eocdIndex + 4)
    val centralDirectoryDisk = tail.readUInt16Le(eocdIndex + 6)
    val entriesOnDisk = tail.readUInt16Le(eocdIndex + 8)
    val totalEntries = tail.readUInt16Le(eocdIndex + 10)
    val centralDirectorySize = tail.readUInt32Le(eocdIndex + 12)
    val centralDirectoryOffset = tail.readUInt32Le(eocdIndex + 16)
    if (diskNumber != 0 || centralDirectoryDisk != 0 || entriesOnDisk != totalEntries ||
      totalEntries == 0 || totalEntries == 0xFFFF || centralDirectorySize == 0xFFFF_FFFFL ||
      centralDirectoryOffset == 0xFFFF_FFFFL ||
      centralDirectoryOffset + centralDirectorySize > eocdOffset) {
      return null
    }

    val signature = readSourceBytes(
      prefix,
      tail,
      sourceSize,
      sourceFile,
      centralDirectoryOffset,
      4
    ) ?: return null
    if (!signature.contentEquals(byteArrayOf(0x50, 0x4B, 0x01, 0x02))) return null
    return ZipDirectory(centralDirectoryOffset, centralDirectorySize, totalEntries)
  }

  private fun validateZipEntries(
    prefix: ByteArray,
    sourceSize: Long,
    sourceFile: File?,
    directory: ZipDirectory,
    maxDecompressedSizeBytes: Long
  ) {
    val validator: ((Long, Int) -> ByteArray?) -> Unit = { read ->
      var cursor = directory.offset
      val end = directory.offset + directory.size
      var totalUncompressed = 0L
      repeat(directory.entries) {
        val header = read(cursor, 46)
        if (header == null || header.size != 46 ||
          !header.startsWith(byteArrayOf(0x50, 0x4B, 0x01, 0x02))) {
          throw FileFormatDetectionException(FileFormatDetectionException.Kind.CORRUPTED)
        }
        val flags = header.readUInt16Le(8)
        if (flags and 0x0001 != 0) {
          throw FileFormatDetectionException(FileFormatDetectionException.Kind.UNSUPPORTED_ENCRYPTION)
        }
        val compressedSize = header.readUInt32Le(20)
        val uncompressedSize = header.readUInt32Le(24)
        val nameLength = header.readUInt16Le(28)
        val extraLength = header.readUInt16Le(30)
        val commentLength = header.readUInt16Le(32)
        val localHeaderOffset = header.readUInt32Le(42)
        if (compressedSize == 0xFFFF_FFFFL || uncompressedSize == 0xFFFF_FFFFL ||
          localHeaderOffset == 0xFFFF_FFFFL || localHeaderOffset >= directory.offset ||
          nameLength <= 0) {
          throw FileFormatDetectionException(FileFormatDetectionException.Kind.CORRUPTED)
        }
        cursor += 46
        val name = read(cursor, nameLength)
        if (name == null || name.size != nameLength || !isSafeArchivePath(name)) {
          throw FileFormatDetectionException(FileFormatDetectionException.Kind.CORRUPTED)
        }
        cursor += nameLength + extraLength + commentLength
        if (cursor > end) {
          throw FileFormatDetectionException(FileFormatDetectionException.Kind.CORRUPTED)
        }
        if (uncompressedSize > maxDecompressedSizeBytes - totalUncompressed) {
          throw FileFormatDetectionException(FileFormatDetectionException.Kind.LIMIT)
        }
        totalUncompressed += uncompressedSize
      }
      if (cursor != end) {
        throw FileFormatDetectionException(FileFormatDetectionException.Kind.CORRUPTED)
      }
    }

    if (sourceFile != null) {
      RandomAccessFile(sourceFile, "r").use { file ->
        validator { offset, count ->
          runCatching {
            file.seek(offset)
            ByteArray(count).also { file.readFully(it) }
          }.getOrNull()
        }
      }
    } else {
      validator { offset, count ->
        if (sourceSize != prefix.size.toLong() || offset < 0 || offset + count > prefix.size) {
          null
        } else {
          prefix.copyOfRange(offset.toInt(), offset.toInt() + count)
        }
      }
    }
  }

  private fun isSafeArchivePath(name: ByteArray): Boolean {
    if (name.isEmpty() || name[0] == '/'.code.toByte() || name[0] == '\\'.code.toByte() ||
      name.any { it == 0.toByte() }) {
      return false
    }
    val path = name.toString(Charsets.ISO_8859_1)
    if (path.length >= 2 && path[1] == ':') return false
    return path.split('/', '\\').none { it == ".." }
  }

  private fun isStructurallyValidCompoundFile(prefix: ByteArray, sourceSize: Long): Boolean {
    if (prefix.size < 512) return false
    val majorVersion = prefix.readUInt16Le(26)
    val byteOrder = prefix.readUInt16Le(28)
    val sectorShift = prefix.readUInt16Le(30)
    val miniSectorShift = prefix.readUInt16Le(32)
    val directorySectorCount = prefix.readUInt32Le(40)
    val fatSectorCount = prefix.readUInt32Le(44)
    val firstDirectorySector = prefix.readUInt32Le(48)
    val miniStreamCutoff = prefix.readUInt32Le(56)
    if (byteOrder != 0xFFFE || miniSectorShift != 6 || miniStreamCutoff != 4096L ||
      majorVersion !in setOf(3, 4) || (majorVersion == 3 && sectorShift != 9) ||
      (majorVersion == 4 && sectorShift != 12)) {
      return false
    }

    val sectorSize = 1L shl sectorShift
    if (sourceSize < sectorSize * 2 || sourceSize % sectorSize != 0L ||
      (majorVersion == 3 && directorySectorCount != 0L)) {
      return false
    }
    val sectorCount = sourceSize / sectorSize - 1
    return fatSectorCount > 0 && fatSectorCount <= sectorCount &&
      firstDirectorySector < 0xFFFF_FFFAL && firstDirectorySector < sectorCount
  }

  private fun readSourceBytes(
    prefix: ByteArray,
    tail: ByteArray,
    sourceSize: Long,
    sourceFile: File?,
    offset: Long,
    count: Int
  ): ByteArray? {
    if (offset >= 0 && offset + count <= prefix.size) {
      return prefix.copyOfRange(offset.toInt(), offset.toInt() + count)
    }
    val tailOffset = sourceSize - tail.size
    if (offset >= tailOffset && offset + count <= sourceSize) {
      val index = (offset - tailOffset).toInt()
      return tail.copyOfRange(index, index + count)
    }
    if (sourceFile == null) return null
    return runCatching {
      RandomAccessFile(sourceFile, "r").use { file ->
        file.seek(offset)
        ByteArray(count).also { file.readFully(it) }
      }
    }.getOrNull()
  }

  private fun ByteArray.readUInt16Le(offset: Int): Int =
    (this[offset].toInt() and 0xFF) or ((this[offset + 1].toInt() and 0xFF) shl 8)

  private fun ByteArray.readUInt32Le(offset: Int): Long =
    (this[offset].toLong() and 0xFF) or
      ((this[offset + 1].toLong() and 0xFF) shl 8) or
      ((this[offset + 2].toLong() and 0xFF) shl 16) or
      ((this[offset + 3].toLong() and 0xFF) shl 24)

  private val encryptedOoxmlFormats = setOf(
    ResolvedFormat.DOCX,
    ResolvedFormat.XLSX,
    ResolvedFormat.PPTX,
    ResolvedFormat.PPSX
  )
}
