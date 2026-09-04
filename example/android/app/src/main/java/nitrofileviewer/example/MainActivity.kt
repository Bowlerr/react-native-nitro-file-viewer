package nitrofileviewer.example

import android.net.Uri
import android.os.Bundle
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultReactActivityDelegate
import java.io.File

class MainActivity : ReactActivity() {

  /**
   * Returns the name of the main component registered from JavaScript. This is used to schedule
   * rendering of the component.
   */
  override fun getMainComponentName(): String = "NitroFileViewerExample"

  /**
   * Returns the React Native 0.87 default delegate. The New Architecture is
   * configured by the application entry point, so deprecated constructor flags
   * are intentionally not passed here.
   */
  override fun createReactActivityDelegate(): ReactActivityDelegate =
      object : DefaultReactActivityDelegate(this, mainComponentName) {
        override fun getLaunchOptions(): Bundle? {
          val options = benchmarkLaunchOptions() ?: Bundle()
          if (BuildConfig.INCLUDE_REPOSITORY_VIEWER_FIXTURES) {
            options.putString(
              "e2eFixtureUriRoot",
              Uri.fromFile(File(filesDir, "nitro-viewer-fixtures")).toString()
            )
            options.putBoolean("e2eFixtureIntegrityVerified", true)
          }
          return options.takeIf { !it.isEmpty }
        }
      }

  /**
   * Opt-in Release benchmark support for repository verification only. Normal
   * builds do not package fixtures and cannot activate this path.
   */
  private fun benchmarkLaunchOptions(): Bundle? {
    if (!BuildConfig.INCLUDE_VIEWER_FIXTURES) return null
    val fixture = intent.getStringExtra(EXTRA_BENCHMARK_FIXTURE) ?: return null
    require(BENCHMARK_FIXTURES.contains(fixture)) { "Unsupported benchmark fixture." }
    val runId = intent.getStringExtra(EXTRA_BENCHMARK_RUN_ID).orEmpty()
    require(runId.matches(Regex("[A-Za-z0-9_-]{1,64}"))) { "Invalid benchmark run identifier." }
    val action = intent.getStringExtra(EXTRA_BENCHMARK_ACTION) ?: ACTION_OPEN_SEARCH
    require(action == ACTION_OPEN_SEARCH || action == ACTION_CANCEL) {
      "Unsupported benchmark action."
    }

    val directory = File(noBackupFilesDir, "nitro-file-viewer-benchmark")
    check(directory.exists() || directory.mkdirs()) { "Could not create benchmark directory." }
    directory.listFiles()?.forEach { existing ->
      if (existing.isFile && existing.name != fixture) check(existing.delete())
    }
    val source = File(directory, fixture)
    assets.open(fixture).use { input ->
      source.outputStream().buffered().use { output -> input.copyTo(output) }
    }
    check(source.isFile && source.length() > 0L) { "Benchmark fixture staging failed." }

    return Bundle().apply {
      putString("benchmarkUri", Uri.fromFile(source).toString())
      putString("benchmarkRunId", runId)
      putString("benchmarkAction", action)
      putString("benchmarkQuery", BENCHMARK_QUERIES.getValue(fixture))
      putDouble("benchmarkSourceBytes", source.length().toDouble())
    }
  }

  private companion object {
    const val EXTRA_BENCHMARK_FIXTURE = "nitroBenchmarkFixture"
    const val EXTRA_BENCHMARK_RUN_ID = "nitroBenchmarkRunId"
    const val EXTRA_BENCHMARK_ACTION = "nitroBenchmarkAction"
    const val ACTION_OPEN_SEARCH = "open-search"
    const val ACTION_CANCEL = "cancel"

    val BENCHMARK_FIXTURES = setOf(
      "benchmark-text-5mb.txt",
      "benchmark-csv-100k.csv",
      "benchmark-pdf-10mb.pdf"
    )
    val BENCHMARK_QUERIES = mapOf(
      "benchmark-text-5mb.txt" to "NFV-BENCHMARK-TEXT-LAST",
      "benchmark-csv-100k.csv" to "NFV-BENCHMARK-CSV-LAST",
      "benchmark-pdf-10mb.pdf" to "NFV-PDF-BENCHMARK"
    )
  }
}
