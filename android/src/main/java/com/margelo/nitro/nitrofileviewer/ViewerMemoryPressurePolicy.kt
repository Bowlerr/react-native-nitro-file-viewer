package com.margelo.nitro.nitrofileviewer

import android.content.ComponentCallbacks2

/** Pure policy kept separate so lifecycle behavior remains unit-testable. */
@Suppress("DEPRECATION")
internal object ViewerMemoryPressurePolicy {
  fun shouldPurge(level: Int): Boolean =
    level >= ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW
}
