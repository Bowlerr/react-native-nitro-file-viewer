package com.margelo.nitro.nitrofileviewer

import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class NitroFileViewerAndroidTest {
  @Test
  fun `recognizes exact renderer process names`() {
    assertTrue(NitroFileViewerAndroid.isViewerServiceProcessName(
      "example.app:nitro_file_viewer_pdf"
    ))
    assertTrue(NitroFileViewerAndroid.isViewerServiceProcessName(
      "example.app:nitro_file_viewer_office"
    ))
  }

  @Test
  fun `recognizes Android dynamic isolated process instance names`() {
    assertTrue(NitroFileViewerAndroid.isViewerServiceProcessName(
      "example.app:nitro_file_viewer_pdf:com.example.IsolatedService:nfv_pdf_abc123"
    ))
  }

  @Test
  fun `does not classify main or lookalike processes as renderer services`() {
    assertFalse(NitroFileViewerAndroid.isViewerServiceProcessName("example.app"))
    assertFalse(NitroFileViewerAndroid.isViewerServiceProcessName(
      "example.app:nitro_file_viewer_pdf_malicious"
    ))
    assertFalse(NitroFileViewerAndroid.isViewerServiceProcessName(
      "example.app:other:nitro_file_viewer_office"
    ))
  }

  @Test
  fun `diagnoses a missing Application guard only in renderer processes`() {
    assertNotNull(NitroFileViewerAndroid.viewerServiceProcessGuardError(
      isServiceProcess = true,
      guardObserved = false
    ))
    assertNull(NitroFileViewerAndroid.viewerServiceProcessGuardError(
      isServiceProcess = true,
      guardObserved = true
    ))
    assertNull(NitroFileViewerAndroid.viewerServiceProcessGuardError(
      isServiceProcess = false,
      guardObserved = false
    ))
  }

  @Test
  fun `legacy process lookup falls back after an isolated UID security denial`() {
    assertNull(NitroFileViewerAndroid.legacyActivityManagerProcessName(
      currentPid = 42,
      runningProcesses = { throw SecurityException("isolated UID") }
    ))
  }
}
