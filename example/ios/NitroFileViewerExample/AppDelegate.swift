import React
import ReactAppDependencyProvider
import React_RCTAppDelegate
import UIKit

@main
class AppDelegate: UIResponder, UIApplicationDelegate {
  var window: UIWindow?

  var reactNativeDelegate: ReactNativeDelegate?
  var reactNativeFactory: RCTReactNativeFactory?
  private var e2eSeededPasswordPasteboard = false

  func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    let delegate = ReactNativeDelegate()
    let factory = RCTReactNativeFactory(delegate: delegate)
    delegate.dependencyProvider = RCTAppDependencyProvider()

    reactNativeDelegate = delegate
    reactNativeFactory = factory

    window = UIWindow(frame: UIScreen.main.bounds)

    let stagedFixtureRoot = stageBundledE2EFixtures()
    if stagedFixtureRoot != nil {
      seedE2EPasswordPasteboardIfRequested()
    }
    var initialProperties: [String: Any] = [:]
    if let stagedFixtureRoot {
      initialProperties["e2eFixtureUriRoot"] = stagedFixtureRoot.absoluteString
      initialProperties["e2eFixtureIntegrityVerified"] = true
    }
    if let benchmarkProperties = stageBundledPerformanceFixtureIfRequested() {
      initialProperties.merge(benchmarkProperties) { _, benchmarkValue in
        benchmarkValue
      }
    }
    factory.startReactNative(
      withModuleName: "NitroFileViewerExample",
      in: window,
      initialProperties: initialProperties.isEmpty ? nil : initialProperties,
      launchOptions: launchOptions
    )

    return true
  }

  func applicationDidEnterBackground(_ application: UIApplication) {
    clearE2EPasswordPasteboardIfNeeded()
  }

  func applicationWillTerminate(_ application: UIApplication) {
    clearE2EPasswordPasteboardIfNeeded()
  }

  private func seedE2EPasswordPasteboardIfRequested() {
    guard
      let encodedPassword = ProcessInfo.processInfo.environment[
        "NFV_E2E_PASTEBOARD_PASSWORD_B64"
      ],
      encodedPassword.count <= 1_024,
      let passwordData = Data(base64Encoded: encodedPassword),
      passwordData.count <= 512,
      let password = String(data: passwordData, encoding: .utf8)
    else { return }

    // This branch is reachable only in an explicitly fixture-enabled E2E app.
    // Reading the existing items here can deadlock a physical-device XCTest
    // launch inside _UIConcretePasteboard, so never inspect or retain them.
    UIPasteboard.general.string = password
    e2eSeededPasswordPasteboard = true
  }

  private func clearE2EPasswordPasteboardIfNeeded() {
    guard e2eSeededPasswordPasteboard else { return }
    UIPasteboard.general.items = []
    e2eSeededPasswordPasteboard = false
  }

  private func stageBundledE2EFixtures() -> URL? {
    // The Xcode build phase creates this bundle directory only when the
    // explicit NFV_INCLUDE_VIEWER_FIXTURES=YES build setting is supplied.
    // Ordinary Debug and Release artifacts therefore contain no fixtures.
    guard
      let bundledFixtures = Bundle.main.resourceURL?
        .appendingPathComponent("nitro-viewer-e2e", isDirectory: true),
      FileManager.default.fileExists(atPath: bundledFixtures.path),
      let documents = FileManager.default.urls(
        for: .documentDirectory,
        in: .userDomainMask
      ).first
    else { return nil }
    let fixtureDirectory =
      documents
      .appendingPathComponent("nitro-viewer-fixtures", isDirectory: true)
    do {
      // The UI suite requests one clean staging pass at suite start. Later app
      // launches preserve the same files so post-suite hashes can detect any
      // renderer mutation instead of silently replacing the source bytes.
      if ProcessInfo.processInfo.environment["NFV_E2E_RESET_FIXTURES"] == "1",
        FileManager.default.fileExists(atPath: fixtureDirectory.path)
      {
        try FileManager.default.removeItem(at: fixtureDirectory)
      }
      try FileManager.default.createDirectory(
        at: fixtureDirectory,
        withIntermediateDirectories: true
      )
      for fileName in Self.e2eFixtureNames {
        let source = bundledFixtures.appendingPathComponent(fileName)
        let destination = fixtureDirectory.appendingPathComponent(fileName)
        let bytes = try Data(contentsOf: source, options: .mappedIfSafe)
        if FileManager.default.fileExists(atPath: destination.path) {
          guard try Data(contentsOf: destination, options: .mappedIfSafe) == bytes
          else { return nil }
          continue
        }
        try bytes.write(
          to: destination,
          options: .atomic
        )
      }
      return fixtureDirectory
    } catch {
      return nil
    }
  }

  private func stageBundledPerformanceFixtureIfRequested() -> [String: Any]? {
    let environment = ProcessInfo.processInfo.environment
    guard let fixtureName = environment["NFV_BENCHMARK_FIXTURE"] else {
      return nil
    }
    guard
      let query = Self.benchmarkFixtureQueries[fixtureName],
      let runID = environment["NFV_BENCHMARK_RUN_ID"],
      runID.range(
        of: #"^[A-Za-z0-9_-]{1,64}$"#,
        options: .regularExpression
      ) != nil
    else {
      fatalError("Invalid iOS benchmark fixture or run identifier.")
    }
    let action = environment["NFV_BENCHMARK_ACTION"] ?? "open-search"
    guard action == "open-search" || action == "cancel" else {
      fatalError("Invalid iOS benchmark action.")
    }
    guard
      let bundledFixture = Bundle.main.resourceURL?
        .appendingPathComponent("nitro-viewer-benchmark", isDirectory: true)
        .appendingPathComponent(fixtureName),
      FileManager.default.fileExists(atPath: bundledFixture.path),
      let cachesDirectory = FileManager.default.urls(
        for: .cachesDirectory,
        in: .userDomainMask
      ).first
    else {
      fatalError("The requested iOS benchmark fixture is not bundled.")
    }

    let fixtureDirectory =
      cachesDirectory
      .appendingPathComponent("nitro-file-viewer-benchmark", isDirectory: true)
    let stagedFixture = fixtureDirectory.appendingPathComponent(fixtureName)
    do {
      if FileManager.default.fileExists(atPath: fixtureDirectory.path) {
        try FileManager.default.removeItem(at: fixtureDirectory)
      }
      try FileManager.default.createDirectory(
        at: fixtureDirectory,
        withIntermediateDirectories: true
      )
      let bytes = try Data(contentsOf: bundledFixture, options: .mappedIfSafe)
      guard !bytes.isEmpty else {
        fatalError("The requested iOS benchmark fixture is empty.")
      }
      try bytes.write(to: stagedFixture, options: .atomic)
      guard try Data(contentsOf: stagedFixture, options: .mappedIfSafe) == bytes
      else {
        fatalError("The staged iOS benchmark fixture failed verification.")
      }
      return [
        "benchmarkUri": stagedFixture.absoluteString,
        "benchmarkRunId": runID,
        "benchmarkAction": action,
        "benchmarkQuery": query,
        "benchmarkSourceBytes": bytes.count,
      ]
    } catch {
      fatalError("Could not stage the iOS benchmark fixture: \(error)")
    }
  }

  private static let e2eFixtureNames = [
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
  ]

  private static let benchmarkFixtureQueries = [
    "benchmark-document-50-pages.docx": "NFV-PERF-PAGE-050",
    "benchmark-spreadsheet-100k-cells.xlsx": "NFV-PERF-SHEET-100K",
    "benchmark-presentation-100-slides.pptx": "NFV-PERF-SLIDE-100",
    "benchmark-presentation-100-slides-standard.pptx": "NFV-STANDARD-SLIDE-100",
  ]
}

class ReactNativeDelegate: RCTDefaultReactNativeFactoryDelegate {
  override func sourceURL(for bridge: RCTBridge) -> URL? {
    self.bundleURL()
  }

  override func bundleURL() -> URL? {
    #if DEBUG
      RCTBundleURLProvider.sharedSettings().jsBundleURL(forBundleRoot: "index")
    #else
      Bundle.main.url(forResource: "main", withExtension: "jsbundle")
    #endif
  }
}
