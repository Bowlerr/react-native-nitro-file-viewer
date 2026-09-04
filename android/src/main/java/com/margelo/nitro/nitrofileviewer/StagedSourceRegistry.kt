package com.margelo.nitro.nitrofileviewer

import java.io.File

/**
 * Owns private copies made for Android content URIs.
 *
 * Active paths are process-wide so one viewer cannot remove another viewer's
 * source. Files left by a terminated process are unregistered and are removed
 * the next time a viewer starts or stages a source.
 */
internal object StagedSourceRegistry {
  private const val PREFIX = "source-"
  private const val SUFFIX = ".bin"
  private val activePaths = mutableSetOf<String>()

  @Synchronized
  fun cleanupAbandoned(directory: File): Int {
    if (!directory.isDirectory) return 0
    val removed = cleanupAbandonedLocked(directory)
    deleteDirectoryIfEmpty(directory)
    return removed
  }

  @Synchronized
  fun create(directory: File): File {
    if (!directory.exists() && !directory.mkdirs()) {
      throw SecurityException("Could not create the private viewer cache.")
    }
    if (!directory.isDirectory) {
      throw SecurityException("The private viewer cache path is not a directory.")
    }
    cleanupAbandonedLocked(directory)
    return File.createTempFile(PREFIX, SUFFIX, directory).also {
      activePaths += it.canonicalPath
    }
  }

  @Synchronized
  fun release(file: File): Boolean {
    activePaths -= file.canonicalPath
    val removed = !file.exists() || file.delete()
    deleteDirectoryIfEmpty(file.parentFile)
    return removed
  }

  private fun cleanupAbandonedLocked(directory: File): Int {
    var removed = 0
    directory.listFiles { file ->
      file.isFile && file.name.startsWith(PREFIX) && file.name.endsWith(SUFFIX)
    }?.forEach { file ->
      if (file.canonicalPath !in activePaths && file.delete()) removed += 1
    }
    return removed
  }

  private fun deleteDirectoryIfEmpty(directory: File?) {
    if (directory?.isDirectory == true && directory.list()?.isEmpty() == true) {
      directory.delete()
    }
  }
}
