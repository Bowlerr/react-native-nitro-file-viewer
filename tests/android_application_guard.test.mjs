import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const helper = readFileSync(
  'android/src/main/java/com/margelo/nitro/nitrofileviewer/NitroFileViewerAndroid.kt',
  'utf8'
);
const pdfService = readFileSync(
  'android/src/main/java/com/margelo/nitro/nitrofileviewer/IsolatedPdfRenderService.kt',
  'utf8'
);
const officeService = readFileSync(
  'android/src/main/java/com/margelo/nitro/nitrofileviewer/LibreOfficeWorkerService.kt',
  'utf8'
);
const exampleApplication = readFileSync(
  'example/android/app/src/main/java/nitrofileviewer/example/MainApplication.kt',
  'utf8'
);

test('both renderer services enforce the Application guard before binding', () => {
  for (const service of [pdfService, officeService]) {
    const onCreate = service.indexOf('override fun onCreate()');
    const diagnostic = service.indexOf(
      'NitroFileViewerAndroid.requireViewerServiceProcessGuard(this)'
    );
    const onBind = service.indexOf('override fun onBind(');
    assert.ok(onCreate >= 0);
    assert.ok(diagnostic > onCreate);
    assert.ok(onBind > diagnostic);
  }
});

test('the diagnostic requires an observed renderer-process guard call', () => {
  assert.match(helper, /viewerServiceProcessGuardObserved = true/u);
  assert.match(helper, /isServiceProcess && !guardObserved/u);
  assert.match(helper, /Host Application\.onCreate\(\) must call/u);
  assert.match(
    helper,
    /NitroFileViewerAndroid\.isViewerServiceProcess\(this\)/u
  );
  assert.match(helper, /File\("\/proc\/self\/cmdline"\)/u);
  assert.match(helper, /MAXIMUM_PROCESS_NAME_BYTES = 1_024/u);
  assert.match(
    helper,
    /legacyActivityManagerProcessName\(Process\.myPid\(\)\)/u
  );
  assert.match(helper, /catch \(_: SecurityException\)/u);
});

test('the example returns before fixture or React Native initialization', () => {
  const onCreate = exampleApplication.indexOf('override fun onCreate()');
  const guard = exampleApplication.indexOf(
    'if (NitroFileViewerAndroid.isViewerServiceProcess(this)) return'
  );
  const fixtureInitialization = exampleApplication.indexOf(
    'stageBundledViewerFixtures()'
  );
  const reactInitialization = exampleApplication.indexOf(
    'loadReactNative(this)'
  );
  assert.ok(onCreate >= 0);
  assert.ok(guard > onCreate);
  assert.ok(fixtureInitialization > guard);
  assert.ok(reactInitialization > guard);
});
