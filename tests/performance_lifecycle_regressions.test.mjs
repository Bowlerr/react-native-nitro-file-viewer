import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { instrumentedWorkerSources } from './helpers/worker_exit_marker_fixture.mjs';

const PROJECT = resolve(import.meta.dirname, '..');

function source(path) {
  return readFileSync(resolve(PROJECT, path), 'utf8');
}

test('the public wrapper keeps native callback and imperative identities stable', () => {
  const wrapper = source('src/NitroFileViewer.tsx');
  assert.match(wrapper, /function useWrappedEvent<T>/u);
  assert.match(wrapper, /function useStableNormalizedOptions\(/u);
  assert.doesNotMatch(wrapper, /on[A-Z][A-Za-z]+\s*=\s*\{wrapEvent\(/u);
  assert.doesNotMatch(
    wrapper,
    /useMemo\(\(\) => normalizeOptions\(options\), \[options\]\)/u
  );
  assert.match(
    wrapper,
    /useImperativeHandle\([\s\S]*?clearTemporaryData:[\s\S]*?\}\),\s*\[\]\s*\);/u
  );
});

test('Office searches coalesce bursts before entering the native engine', () => {
  const ios = source('ios/NitroLibreOfficeRendererProvider.swift');
  const iosTake = ios.indexOf('latestSearch.takePending(for: ticket)');
  const iosSearch = ios.indexOf('document.search(request.query');
  assert.match(ios, /latestSearch\.submit\(request\)/u);
  assert.match(ios, /latestSearch\.advanceBarrier\(\)/u);
  assert.ok(iosTake >= 0 && iosTake < iosSearch);

  const android = source(
    'android/src/main/java/com/margelo/nitro/nitrofileviewer/LibreOfficeRendererProvider.kt'
  );
  const androidTake = android.indexOf('latestSearch.takePending(ticket)');
  const androidSearch = android.indexOf('document.search(request.query');
  assert.match(android, /latestSearch\.submit\(request\)/u);
  assert.match(android, /latestSearch\.advanceBarrier\(\)/u);
  assert.ok(androidTake >= 0 && androidTake < androidSearch);
});

test('iOS Office event callbacks weakly identify their session', () => {
  const viewer = source('ios/NitroFileViewer.swift');
  const handlers = viewer.slice(
    viewer.indexOf('session.setEventHandlers(NitroRendererSessionEvents('),
    viewer.indexOf('container.show(session.view)')
  );
  // Seven session event handlers plus the zoom-change listener set beside them.
  assert.match(
    handlers,
    /setZoomChangeListener \{ \[weak self, weak session\] _ in/u
  );
  assert.equal(
    (handlers.match(/\[weak self, weak session\]/gu) ?? []).length,
    8
  );
});

test('iOS Office close breaks callbacks and moves native destruction off main', () => {
  const ios = source('ios/NitroLibreOfficeRendererProvider.swift');
  const close = ios.indexOf('  func close() {');
  const reset = ios.indexOf('events = NitroRendererSessionEvents()', close);
  const enqueue = ios.indexOf('searchWorker.async {', reset);
  const nativeClose = ios.indexOf('closingDocument.close()', close);
  assert.ok(
    close >= 0 && reset > close && enqueue > reset && nativeClose > enqueue
  );
});

test('Android bounds close retention and batches part metadata over Binder', () => {
  const remote = source(
    'android/src/main/java/com/margelo/nitro/nitrofileviewer/RemoteLibreOfficeDocumentBackend.kt'
  );
  const protocol = source(
    'android/src/main/java/com/margelo/nitro/nitrofileviewer/LibreOfficeWorkerProtocol.kt'
  );
  const provider = source(
    'android/src/main/java/com/margelo/nitro/nitrofileviewer/LibreOfficeRendererProvider.kt'
  );

  assert.match(
    remote,
    /ArrayBlockingQueue\(LIBREOFFICE_CLOSE_QUEUE_CAPACITY\)/u
  );
  assert.match(remote, /sendCloseWithoutWaiting\(closingSession\)/u);
  assert.match(
    remote,
    /operation != LibreOfficeWorkerProtocol\.CLOSE[\s\S]*?if \(shouldTerminateLibreOfficeWorkerOnTimeout\(operation\)\) terminateWorker\(\)/u
  );
  assert.match(protocol, /const val PART_DESCRIPTORS = 17/u);
  assert.match(protocol, /MAXIMUM_NAMED_PART_METADATA_BATCH = 32/u);
  assert.match(protocol, /MAXIMUM_UNNAMED_PART_METADATA_BATCH = 1_024/u);
  assert.match(provider, /document\.partDescriptors\(0, info\.partCount\)/u);
});

test('excluded Android diagnostic overlays retain bounded, privacy-safe worker intent markers', () => {
  const instrumented = instrumentedWorkerSources();
  const service = instrumented['LibreOfficeWorkerService.kt'];
  const remote = instrumented['RemoteLibreOfficeDocumentBackend.kt'];
  const serviceDestroy = service.slice(
    service.indexOf('  override fun onDestroy()')
  );
  const clientTerminate = remote.slice(
    remote.indexOf('  private fun terminateWorker(')
  );
  assert.match(
    serviceDestroy,
    /event=service_kill_intent workerPid=\$\{Process\.myPid\(\)\}/u
  );
  assert.ok(
    serviceDestroy.indexOf('event=service_kill_intent') <
      serviceDestroy.indexOf('Process.killProcess(Process.myPid())')
  );
  assert.match(
    clientTerminate,
    /logExitEvent\("client_kill_intent", operation, requestId, pid\)/u
  );
  assert.ok(
    clientTerminate.indexOf('logExitEvent("client_kill_intent"') <
      clientTerminate.indexOf('Process.killProcess(pid)')
  );
  assert.match(
    remote,
    /logExitEvent\("client_timeout", operation, requestId\)/u
  );
  assert.match(
    remote,
    /if \(bound\) \{\s*logExitEvent\("client_timeout", LibreOfficeWorkerProtocol\.OPEN\)/u
  );
  assert.match(remote, /logExitEvent\("client_close"\)/u);
  assert.match(remote, /logExitEvent\("client_unbind"\)/u);
  const markerBody = remote.slice(
    remote.indexOf('  private fun logExitEvent('),
    remote.indexOf('  private fun releaseBinding()')
  );
  assert.match(
    markerBody,
    /workerPid=\$\{workerPid\.coerceAtLeast\(0\)\} clientPid=\$\{Process\.myPid\(\)\} backendId=\$traceBackendId operation=\$operation requestId=\$requestId elapsedMs=\$\{SystemClock\.elapsedRealtime\(\)\}/u
  );
  assert.doesNotMatch(
    markerBody.split('\n').find((line) => line.includes('"v=1 event=')),
    /password|sourceUri|sessionId|documentInfo/u
  );
  const workerMarker = service.slice(
    service.indexOf('  private fun logRequestEvent('),
    service.indexOf('  private fun session(')
  );
  assert.match(workerMarker, /TRACE_CLIENT_PID/u);
  assert.match(workerMarker, /TRACE_BACKEND_ID/u);
  assert.doesNotMatch(
    workerMarker.split('\n').find((line) => line.includes('"v=1 event=')),
    /password|sourceUri|sessionId|documentInfo/u
  );
  assert.match(remote, /nextTraceBackendId\.getAndIncrement\(\)/u);
  assert.equal(
    (
      remote.match(
        /putLong\(LibreOfficeWorkerProtocol\.TRACE_BACKEND_ID, traceBackendId\)/gu
      ) ?? []
    ).length,
    3,
    'OPEN, awaited CLOSE, and one-way CLOSE must all carry the backend ID'
  );
  for (const event of [
    'worker_open_start',
    'worker_open_complete',
    'worker_close_start',
    'worker_close_complete',
  ]) {
    assert.match(service, new RegExp(`logRequestEvent\\("${event}"`, 'u'));
  }
  const clientEvents = [...remote.matchAll(/logExitEvent\("([a-z_]+)"/gu)].map(
    (match) => match[1]
  );
  assert.deepEqual([...new Set(clientEvents)].sort(), [
    'client_binding_died',
    'client_close',
    'client_disconnect',
    'client_kill_intent',
    'client_timeout',
    'client_unbind',
  ]);
});

test('the benchmark harness owns and cancels its deferred actions', () => {
  const app = source('example/src/App.tsx');
  const iosDelegate = source(
    'example/ios/NitroFileViewerExample/AppDelegate.swift'
  );
  const iosProject = source(
    'example/ios/NitroFileViewerExample.xcodeproj/project.pbxproj'
  );
  const iosTests = source(
    'example/ios/NitroFileViewerExampleUITests/OfficeDocumentRenderingUITests.swift'
  );
  const iosRunner = source('scripts/e2e/run-ios-office-document-e2e.sh');
  assert.match(app, /cancelScheduledBenchmarkAction/u);
  assert.match(app, /preflight_ms=/u);
  assert.match(app, /engine_init_ms=/u);
  assert.match(app, /libreoffice_open_ms=/u);
  assert.match(app, /useEffect\([\s\S]*?cancelScheduledBenchmarkAction/u);
  assert.equal((app.match(/setTimeout\(/gu) ?? []).length, 1);
  assert.match(
    app,
    /event\.capabilities\.supportsWorksheets[\s\S]*?'workbook'[\s\S]*?event\.capabilities\.supportsSlides[\s\S]*?'slides'/u
  );
  assert.match(iosDelegate, /stageBundledPerformanceFixtureIfRequested/u);
  assert.match(iosDelegate, /NFV_BENCHMARK_FIXTURE/u);
  assert.match(iosDelegate, /NFV_BENCHMARK_RUN_ID/u);
  assert.match(iosDelegate, /\^\[A-Za-z0-9_-\]\{1,64\}\$/u);
  assert.match(iosDelegate, /benchmark-document-50-pages\.docx/u);
  assert.match(iosDelegate, /benchmark-spreadsheet-100k-cells\.xlsx/u);
  assert.match(iosDelegate, /benchmark-presentation-100-slides\.pptx/u);
  assert.match(
    iosDelegate,
    /benchmark-presentation-100-slides-standard\.pptx/u
  );
  assert.doesNotMatch(iosDelegate, /NFV_BENCHMARK_(?:URI|PATH)/u);
  assert.match(iosProject, /NFV_INCLUDE_PERFORMANCE_FIXTURES/u);
  assert.match(
    iosProject,
    /NFV_PERFORMANCE_FIXTURE_DIR must be an absolute path/u
  );
  assert.match(iosTests, /final class OfficePerformanceBenchmarkUITests/u);
  assert.match(iosTests, /testImpressComplexObjectStressPerformance/u);
  assert.doesNotMatch(iosTests, /XCTMemoryMetric\(application: app\)/u);
  assert.doesNotMatch(iosTests, /XCTCPUMetric\(application: app\)/u);
  assert.match(
    iosTests,
    /options\.invocationOptions = \[\.manuallyStart, \.manuallyStop\]/u
  );
  assert.match(iosRunner, /NFV_IOS_PERFORMANCE_RUNS:-3/u);
  assert.match(iosRunner, /NFV_IOS_PERFORMANCE_RUNS must be exactly 3/u);
  assert.match(iosRunner, /TestResults-pass-\$performance_pass\.xcresult/u);
});

test('the standard 100-slide benchmark generator canonicalizes every unstable identifier', () => {
  const generator = source(
    'scripts/fixtures/generate_standard_performance_presentation_fixture.mjs'
  );
  const iosTests = source(
    'example/ios/NitroFileViewerExampleUITests/OfficeDocumentRenderingUITests.swift'
  );

  assert.match(generator, /const TARGET_SLIDE_COUNT = 100/u);
  assert.match(generator, /NFV-STANDARD-SLIDE-100/u);
  assert.match(generator, /FIXED_ARCHIVE_DATE/u);
  assert.match(generator, /relationshipOwnerPath/u);
  assert.match(generator, /deterministicGuid/u);
  assert.match(generator, /deterministicUnsignedInteger/u);
  assert.match(generator, /Object\.keys\(sourceArchive\.files\)\.sort\(\)/u);
  assert.match(
    iosTests,
    /fixture: "benchmark-presentation-100-slides-standard\.pptx",[\s\S]*?expectedBytes: 262_282/u
  );
});

test('Android acknowledges cancellation before full renderer cleanup', () => {
  const viewer = source(
    'android/src/main/java/com/margelo/nitro/nitrofileviewer/NitroFileViewer.kt'
  );
  const cancel = viewer.slice(
    viewer.indexOf('  override fun cancel() {'),
    viewer.indexOf('  override fun reload()')
  );
  const detach = cancel.indexOf('container.showMessage("Loading cancelled")');
  const queuedCleanup = cancel.indexOf('main.post(::releaseRenderer)');
  const acknowledgement = cancel.indexOf(
    'emitError(previous, ViewerErrorCode.CANCELLED'
  );
  assert.ok(
    detach >= 0 && queuedCleanup > detach && acknowledgement > queuedCleanup
  );
  assert.doesNotMatch(cancel, /^\s*releaseRenderer\(\)/mu);
});

test('Android uses its AssetManager-aware COKit bootstrap without init-header linkage', () => {
  const bridge = source('cpp/libreoffice/NitroLibreOfficeKitBridge.cpp');
  assert.match(
    bridge,
    /#if !defined\(__ANDROID__\)[\s\S]*?#include <COKit\/COKitInit\.h>[\s\S]*?#endif/u
  );
  assert.match(bridge, /Android requires the official AssetManager-aware/u);
});

test('Android Office APK verification can finish before device access', () => {
  const runner = source('scripts/e2e/run-office-document-e2e.sh');
  const staticExit = runner.indexOf('if [[ "$static_only" == 1 ]]');
  const deviceAccess = runner.indexOf(
    '"${adb_command[@]}" -s "$adb_device_id" get-state'
  );

  assert.match(runner, /NFV_E2E_STATIC_ONLY/u);
  assert.match(runner, /NFV_ADB_SERVER_PORT/u);
  assert.match(runner, /ADB_SERVER_SOCKET/u);
  assert.match(runner, /adb_command=\("\$adb_bin" -P "\$adb_server_port"\)/u);
  assert.match(runner, /NFV_E2E_EXPECTED_ABI/u);
  assert.match(runner, /adb_device_id=/u);
  assert.match(
    runner,
    /lib\/\$\{expected_runtime_abi\}\/liblo-native-code\.so/u
  );
  assert.match(runner, /ro\.product\.cpu\.abilist/u);
  assert.match(runner, /ANDROID_COMPAT_PATCH_SHA256/u);
  assert.match(runner, /apkanalyzer dex packages --defined-only/u);
  for (const retainedClass of [
    'LibreOfficeNative',
    'LibreOfficeNativeException',
    'PdfiumNative',
  ]) {
    assert.match(runner, new RegExp(`\\b${retainedClass}\\b`, 'u'));
  }
  assert.ok(staticExit >= 0 && deviceAccess > staticExit);
});
