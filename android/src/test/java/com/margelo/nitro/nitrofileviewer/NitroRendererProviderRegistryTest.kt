package com.margelo.nitro.nitrofileviewer

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class NitroRendererProviderRegistryTest {
  private val identifiers = mutableSetOf<String>()

  @After
  fun cleanUp() {
    identifiers.forEach(NitroRendererProviderRegistry::unregister)
  }

  @Test
  fun `newest capable provider wins and unregister restores previous provider`() {
    val first = provider("test-first", setOf("docx"))
    val second = provider("test-second", setOf("docx", "pptx"))

    NitroRendererProviderRegistry.register(first)
    NitroRendererProviderRegistry.register(second)

    assertEquals("test-second", NitroRendererProviderRegistry.providerFor("docx")?.identifier)
    assertEquals("test-second", NitroRendererProviderRegistry.providerFor("pptx")?.identifier)

    NitroRendererProviderRegistry.unregister("test-second")
    assertEquals("test-first", NitroRendererProviderRegistry.providerFor("docx")?.identifier)
    assertNull(NitroRendererProviderRegistry.providerFor("pptx"))
  }

  @Test
  fun `registering the same identifier atomically replaces its formats`() {
    NitroRendererProviderRegistry.register(provider("test-replace", setOf("docx")))
    NitroRendererProviderRegistry.register(provider("test-replace", setOf("odp")))

    assertNull(NitroRendererProviderRegistry.providerFor("docx"))
    assertEquals("test-replace", NitroRendererProviderRegistry.providerFor("odp")?.identifier)
  }

  private fun provider(
    identifier: String,
    formats: Set<String>
  ): NitroDocumentRendererProvider {
    identifiers += identifier
    return object : NitroDocumentRendererProvider {
      override val identifier = identifier

      override fun canRender(format: String): Boolean = format in formats

      override fun prepare(
        request: NitroRendererRequest,
        progress: (NitroRendererProgressStage, Double) -> Unit,
        completion: (NitroRendererResult) -> Unit
      ): NitroRendererTask = error("Preparation is not part of this registry test")
    }
  }
}
