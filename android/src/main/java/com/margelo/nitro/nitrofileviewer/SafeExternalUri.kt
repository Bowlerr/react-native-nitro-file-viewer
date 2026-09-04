package com.margelo.nitro.nitrofileviewer

import java.net.URI

internal object SafeExternalUri {
  private const val MAX_UTF8_BYTES = 8_192
  private val encodedControl = Regex("%(?:0[0-9a-f]|1[0-9a-f]|7f)", RegexOption.IGNORE_CASE)
  private val schemes = setOf("http", "https", "mailto", "tel")

  fun sanitize(value: String?): String? {
    if (value.isNullOrEmpty() || value.toByteArray(Charsets.UTF_8).size > MAX_UTF8_BYTES) return null
    if (value.any(Char::isISOControl) || encodedControl.containsMatchIn(value)) return null
    val uri = runCatching { URI(value) }.getOrNull() ?: return null
    val scheme = uri.scheme?.lowercase() ?: return null
    return value.takeIf { scheme in schemes }
  }
}
