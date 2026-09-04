package com.margelo.nitro.nitrofileviewer

import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class StagedSourceRegistryTest {
  @Test
  fun `cleans abandoned copies without touching active viewers or unrelated files`() {
    val root = Files.createTempDirectory("nitro-staged-source-test").toFile()
    try {
      val abandoned = root.resolve("source-abandoned.bin").apply { writeText("abandoned") }
      val unrelated = root.resolve("host-owned.txt").apply { writeText("keep") }

      val first = StagedSourceRegistry.create(root).apply { writeText("first") }
      assertFalse(abandoned.exists())
      val second = StagedSourceRegistry.create(root).apply { writeText("second") }

      assertEquals(0, StagedSourceRegistry.cleanupAbandoned(root))
      assertTrue(first.exists())
      assertTrue(second.exists())
      assertTrue(unrelated.exists())

      assertTrue(StagedSourceRegistry.release(first))
      assertFalse(first.exists())
      assertTrue(second.exists())
      assertTrue(unrelated.exists())

      assertTrue(StagedSourceRegistry.release(second))
      assertFalse(second.exists())
      assertTrue(unrelated.exists())
    } finally {
      root.listFiles()?.forEach { it.delete() }
      root.delete()
    }
  }

  @Test
  fun `ignores similarly named directories during abandoned-file cleanup`() {
    val root = Files.createTempDirectory("nitro-staged-source-directory-test").toFile()
    try {
      val directory = root.resolve("source-not-a-file.bin").apply { mkdirs() }

      assertEquals(0, StagedSourceRegistry.cleanupAbandoned(root))
      assertTrue(directory.isDirectory)
    } finally {
      root.listFiles()?.forEach { it.delete() }
      root.delete()
    }
  }
}
