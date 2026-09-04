package com.margelo.nitro.nitrofileviewer

import android.app.ActivityManager
import android.app.Application
import android.content.Context
import android.os.Build
import android.os.Process
import java.io.File

/** Android host helpers needed before React Native is initialized. */
object NitroFileViewerAndroid {
  /**
   * Returns true from the permissionless PDF service process. Host
   * applications with expensive or single-process-only Application.onCreate
   * work should return early when this method is true.
   */
  @JvmStatic
  fun isIsolatedViewerProcess(context: Context): Boolean {
    val result = if (Build.VERSION.SDK_INT >= 28) {
      Process.isIsolated()
    } else {
      isPdfViewerProcessName(currentProcessName(context))
    }
    if (result) viewerServiceProcessGuardObserved = true
    return result
  }

  /**
   * Returns true in either package-owned renderer service process. Host
   * Application implementations should return before React Native, analytics,
   * dependency injection, or other main-process initialization in this case.
   */
  @JvmStatic
  fun isViewerServiceProcess(context: Context): Boolean {
    val name = currentProcessName(context)
    val result = if (name != null) {
      isViewerServiceProcessName(name)
    } else {
      Build.VERSION.SDK_INT >= 28 && Process.isIsolated()
    }
    if (result) viewerServiceProcessGuardObserved = true
    return result
  }

  /**
   * Called by package-owned services before creating renderer state. A fixed,
   * actionable exception replaces silent duplicate React Native/application
   * initialization when the host omitted the documented process guard.
   */
  internal fun requireViewerServiceProcessGuard(context: Context) {
    val name = currentProcessName(context)
    val isServiceProcess = if (name != null) {
      isViewerServiceProcessName(name)
    } else {
      Build.VERSION.SDK_INT >= 28 && Process.isIsolated()
    }
    viewerServiceProcessGuardError(
      isServiceProcess = isServiceProcess,
      guardObserved = viewerServiceProcessGuardObserved
    )?.let { throw IllegalStateException(it) }
  }

  internal fun viewerServiceProcessGuardError(
    isServiceProcess: Boolean,
    guardObserved: Boolean
  ): String? = if (isServiceProcess && !guardObserved) {
    VIEWER_PROCESS_GUARD_ERROR
  } else {
    null
  }

  internal fun isViewerServiceProcessName(name: String): Boolean =
    isPdfViewerProcessName(name) || hasProcessSuffix(name, OFFICE_PROCESS_SUFFIX)

  private fun isPdfViewerProcessName(name: String?): Boolean =
    name != null && hasProcessSuffix(name, PDF_PROCESS_SUFFIX)

  private fun hasProcessSuffix(name: String, suffix: String): Boolean {
    val index = name.indexOf(suffix)
    if (index < 0 || index != name.indexOf(':')) return false
    val boundary = index + suffix.length
    return boundary == name.length || name[boundary] == ':'
  }

  private fun currentProcessName(context: Context): String? {
    val platformName = if (Build.VERSION.SDK_INT >= 28) {
      Application.getProcessName()
    } else {
      val manager = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
      legacyActivityManagerProcessName(Process.myPid()) {
        manager?.runningAppProcesses
      }
    }
    return platformName?.takeIf(String::isNotEmpty) ?: procProcessName()
  }

  /**
   * Android 7 denies getRunningAppProcesses() to an isolated UID. Treat that
   * denial as an unavailable platform process name so the bounded
   * /proc/self/cmdline fallback can identify the renderer process instead.
   */
  internal fun legacyActivityManagerProcessName(
    currentPid: Int,
    runningProcesses: () -> List<ActivityManager.RunningAppProcessInfo>?
  ): String? = try {
    runningProcesses()
      ?.firstOrNull { it.pid == currentPid }
      ?.processName
  } catch (_: SecurityException) {
    null
  }

  private fun procProcessName(): String? = try {
    File("/proc/self/cmdline").inputStream().use { input ->
      val bytes = ByteArray(MAXIMUM_PROCESS_NAME_BYTES)
      val count = input.read(bytes)
      if (count <= 0) return@use null
      var terminator = 0
      while (terminator < count && bytes[terminator] != 0.toByte()) terminator += 1
      if (terminator == 0) null else String(bytes, 0, terminator, Charsets.UTF_8)
    }
  } catch (_: Exception) {
    null
  }

  private const val PDF_PROCESS_SUFFIX = ":nitro_file_viewer_pdf"
  private const val OFFICE_PROCESS_SUFFIX = ":nitro_file_viewer_office"
  private const val MAXIMUM_PROCESS_NAME_BYTES = 1_024
  private const val VIEWER_PROCESS_GUARD_ERROR =
    "Host Application.onCreate() must call " +
      "NitroFileViewerAndroid.isViewerServiceProcess(this) and return when true " +
      "before React Native or other main-process initialization. See " +
      "docs/ANDROID_ISOLATION.md."

  @Volatile
  private var viewerServiceProcessGuardObserved = false
}
