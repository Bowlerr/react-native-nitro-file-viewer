package nitrofileviewer.example

import android.app.Application
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost
import com.margelo.nitro.nitrofileviewer.NitroFileViewerAndroid
import java.io.File
import java.io.FileNotFoundException
import java.io.IOException

class MainApplication : Application(), ReactApplication {

  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          // Packages that cannot be autolinked yet can be added manually here, for example:
          // add(MyReactNativePackage())
        },
    )
  }

  override fun onCreate() {
    super.onCreate()
    if (NitroFileViewerAndroid.isViewerServiceProcess(this)) return
    stageBundledViewerFixtures()
    loadReactNative(this)
  }

  private fun stageBundledViewerFixtures() {
    val destination = File(filesDir, "nitro-viewer-fixtures")
    val names = listOf(
      "delimited.csv",
      "delimited.tsv",
      "document-capabilities.pdf",
      "document-password-aes256.pdf",
      "document-password-restricted-aes256.pdf",
      "document.doc",
      "document.docx",
      "document-password.doc",
      "document-password.docx",
      "document-password.odt",
      "document-unicode-password.doc",
      "document-unicode-password.docx",
      "document-unicode-password.odt",
      "document.odt",
      "document.pdf",
      "document.rtf",
      "markdown.md",
      "plain-text.txt",
      "presentation-hidden.pptx",
      "presentation-password.odp",
      "presentation-password.ppsx",
      "presentation-password.pptx",
      "presentation-unicode-password.odp",
      "presentation-unicode-password.ppsx",
      "presentation-unicode-password.pptx",
      "presentation.odp",
      "presentation.pps",
      "presentation.ppsx",
      "presentation.ppt",
      "presentation.pptx",
      "spreadsheet-hidden.xlsx",
      "spreadsheet-password.ods",
      "spreadsheet-password.xls",
      "spreadsheet-password.xlsx",
      "spreadsheet-unicode-password.ods",
      "spreadsheet-unicode-password.xls",
      "spreadsheet-unicode-password.xlsx",
      "spreadsheet.ods",
      "spreadsheet.xls",
      "spreadsheet.xlsx",
    )
    names.forEach { name ->
      try {
        val target = File(destination, name)
        // Do not refresh a source between E2E process launches: the isolated
        // runner clears app data once. Every later launch compares these same
        // bytes with the immutable APK asset before React Native starts.
        assets.open(name).use { input ->
          destination.mkdirs()
          val expected = input.readBytes()
          if (target.isFile) {
            check(target.readBytes().contentEquals(expected)) {
              "A staged E2E source changed after it was opened."
            }
          } else {
            target.outputStream().use { it.write(expected) }
          }
        }
      } catch (_: FileNotFoundException) {
        if (BuildConfig.INCLUDE_REPOSITORY_VIEWER_FIXTURES) {
          throw IllegalStateException("An attested E2E source asset is missing.")
        }
        // Repository fixtures are included only in opt-in local test builds.
      } catch (error: IOException) {
        if (BuildConfig.INCLUDE_REPOSITORY_VIEWER_FIXTURES) {
          throw IllegalStateException("An attested E2E source could not be verified.", error)
        }
        // Fixture staging must never prevent the example application from starting.
      }
    }
  }
}
