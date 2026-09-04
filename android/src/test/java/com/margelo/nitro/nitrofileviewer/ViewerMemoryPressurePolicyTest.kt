package com.margelo.nitro.nitrofileviewer

import android.content.ComponentCallbacks2
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

@Suppress("DEPRECATION")
class ViewerMemoryPressurePolicyTest {
  @Test
  fun `purges for low memory, hidden UI, and background pressure`() {
    assertFalse(
      ViewerMemoryPressurePolicy.shouldPurge(
        ComponentCallbacks2.TRIM_MEMORY_RUNNING_MODERATE
      )
    )
    assertTrue(
      ViewerMemoryPressurePolicy.shouldPurge(
        ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW
      )
    )
    assertTrue(
      ViewerMemoryPressurePolicy.shouldPurge(
        ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN
      )
    )
    assertTrue(
      ViewerMemoryPressurePolicy.shouldPurge(
        ComponentCallbacks2.TRIM_MEMORY_COMPLETE
      )
    )
  }
}
