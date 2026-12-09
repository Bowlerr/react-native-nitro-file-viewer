import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const readProjectFile = (path) =>
  readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('native password prompts preserve the secure accessibility contract', async () => {
  const [android, ios] = await Promise.all([
    readProjectFile(
      'android/src/main/java/com/margelo/nitro/nitrofileviewer/NitroFileViewer.kt'
    ),
    readProjectFile('ios/NitroFileViewer.swift'),
  ]);

  for (const source of [android, ios]) {
    assert.match(source, /Password required/);
    assert.match(source, /Document password/);
    assert.match(source, /That password was not accepted\./);
    assert.match(source, /Cancel/);
    assert.match(source, /Open/);
  }

  assert.match(android, /contentDescription = "Document password"/);
  assert.match(android, /hint = "Document password"/);
  assert.match(android, /TYPE_TEXT_VARIATION_PASSWORD/);
  assert.match(
    android,
    /importantForAutofill = View\.IMPORTANT_FOR_AUTOFILL_YES/
  );
  assert.match(android, /setAutofillHints\(View\.AUTOFILL_HINT_PASSWORD\)/);
  assert.match(android, /filterTouchesWhenObscured = true/);
  assert.match(
    android,
    /InputFilter\.LengthFilter\(MAXIMUM_PASSWORD_LENGTH_UTF16\)/
  );
  assert.match(android, /WindowManager\.LayoutParams\.FLAG_SECURE/);
  assert.match(android, /input\.requestFocus\(\)/);
  assert.match(android, /editable\.clear\(\)/);
  assert.ok(android.includes("password.fill('\\u0000')"));

  assert.match(ios, /field\.accessibilityIdentifier = "password-input"/);
  assert.match(ios, /field\.accessibilityLabel = "Document password"/);
  assert.match(ios, /field\.isSecureTextEntry = true/);
  assert.match(ios, /field\.textContentType = \.password/);
  assert.match(ios, /field\.autocorrectionType = \.no/);
  assert.match(ios, /field\.autocapitalizationType = \.none/);
  assert.match(ios, /field\?\.text = nil/);
});

test('black-box suites assert password focus, rejection, retry, and recovery', async () => {
  const [
    wordFlow,
    officeFlow,
    localFlow,
    iosUiTests,
    androidInstrumentation,
    matrixRunner,
    evidenceParser,
  ] = await Promise.all([
    readProjectFile('.maestro/password-word-document-rendering.yaml'),
    readProjectFile('.maestro/password-office-document-rendering.yaml'),
    readProjectFile('.maestro/password-local-document.yaml'),
    readProjectFile(
      'example/ios/NitroFileViewerExampleUITests/OfficeDocumentRenderingUITests.swift'
    ),
    readProjectFile(
      'example/android/unicode-password-e2e/src/main/java/nitrofileviewer/unicodeinput/UnicodePasswordInstrumentation.java'
    ),
    readProjectFile('scripts/e2e/run-maestro-matrix.mjs'),
    readProjectFile('scripts/e2e/android-unicode-accessibility-evidence.mjs'),
  ]);

  for (const flow of [wordFlow, officeFlow, localFlow]) {
    assert.match(flow, /visible: ['"]Password required['"]/);
    assert.match(flow, /tapOn: ['"]Document password['"]/);
    assert.match(flow, /inputText: ['"]definitely-wrong-password['"]/);
    assert.match(flow, /visible: ['"]That password was not accepted\.['"]/);
    assert.match(flow, /id: ['"]viewer-surface['"]/);
  }

  assert.match(iosUiTests, /app\.alerts\["Password required"\]/);
  assert.match(iosUiTests, /secureTextFields\["Document password"\]/);
  assert.match(iosUiTests, /That password was not accepted\./);
  assert.match(iosUiTests, /retryField/);
  assert.match(iosUiTests, /buttons\["Open"\]\.tap\(\)/);

  assert.match(androidInstrumentation, /node\.isPassword\(\)/);
  assert.match(androidInstrumentation, /Document password/);
  assert.match(androidInstrumentation, /retryPasswordField/);
  assert.match(androidInstrumentation, /NFV_UNICODE_ACCESSIBILITY/);
  assert.match(androidInstrumentation, /NFV_UNICODE_PASSWORD_SCREENSHOT/);
  assert.match(androidInstrumentation, /rendered-viewport-described/);
  assert.match(
    androidInstrumentation,
    /captureScreenshot\(caseId \+ "-password-rejected\.png", true\)/
  );
  assert.match(androidInstrumentation, /secureWindowMayBlock/);
  assert.match(
    androidInstrumentation,
    /Android 7 returns null when FLAG_SECURE/
  );
  assert.match(androidInstrumentation, /NFV_UNICODE_FIELD_UTF16_LENGTH/);
  assert.match(
    androidInstrumentation,
    /RENDER_TIMEOUT_MILLISECONDS = 150_000L/
  );
  assert.match(androidInstrumentation, /NFV_UNICODE_FAILURE_KIND/);
  assert.match(androidInstrumentation, /NFV_UNICODE_FAILURE_SCREENSHOT/);
  assert.match(androidInstrumentation, /NFV_UNICODE_HIERARCHY/);
  assert.match(androidInstrumentation, /NFV_UNICODE_KEYBOARD_WINDOW_SHOWN/);
  assert.match(
    androidInstrumentation,
    /NFV_UNICODE_RENDERED_VIEWPORT_DESCRIPTION/
  );
  assert.match(androidInstrumentation, /captureAccessibilityHierarchy/);
  assert.match(
    androidInstrumentation,
    /AccessibilityWindowInfo\.TYPE_INPUT_METHOD/
  );
  assert.match(androidInstrumentation, /NFV_UNICODE_RETRYABLE/);
  assert.match(androidInstrumentation, /FLAG_RETRIEVE_INTERACTIVE_WINDOWS/);
  assert.match(androidInstrumentation, /getUiAutomation\(\)\.getWindows\(\)/);
  assert.match(androidInstrumentation, /NFV_UNICODE_ACTIVE_ROOT_PACKAGE/);
  assert.match(androidInstrumentation, /NFV_UNICODE_WINDOW_PACKAGES/);
  assert.match(androidInstrumentation, /AccessibilityTransportException/);
  assert.match(androidInstrumentation, /UiAutomation not connected/);
  assert.match(androidInstrumentation, /Build\.VERSION_CODES\.N/);
  assert.match(androidInstrumentation, /mUiAutomation/);
  assert.match(androidInstrumentation, /VIEWER_ERROR_STATUS/);
  assert.match(androidInstrumentation, /waitForReadyState\(readyText\)/);
  assert.match(
    androidInstrumentation,
    /waitForNode\(\s+RENDER_TIMEOUT_MILLISECONDS,\s+node -> "Password required"/u
  );
  assert.match(
    androidInstrumentation,
    /waitForNode\(\s+RENDER_TIMEOUT_MILLISECONDS,\s+node -> "That password was not accepted\."/u
  );
  assert.match(
    androidInstrumentation,
    /The Unicode password was rejected after accessibility input\./
  );

  assert.match(matrixRunner, /parseAndroidUnicodeAccessibilityEvidence/);
  assert.match(evidenceParser, /NFV_UNICODE_MILESTONES/);
  assert.match(evidenceParser, /NFV_UNICODE_ACCESSIBILITY/);
  assert.match(evidenceParser, /NFV_UNICODE_PASSWORD_SCREENSHOT/);
  assert.match(evidenceParser, /incomplete milestones/);
  assert.match(evidenceParser, /incomplete accessibility evidence/);
});

test('release matrix binds every isolated Unicode flow to the tracked helper source', async () => {
  const helperPath =
    'example/android/unicode-password-e2e/src/main/java/nitrofileviewer/unicodeinput/UnicodePasswordInstrumentation.java';
  const [releaseHelper, releaseMatrixSource] = await Promise.all([
    readProjectFile(helperPath),
    readProjectFile('scripts/e2e/android-release-all-scenarios.json'),
  ]);
  const releaseMatrix = JSON.parse(releaseMatrixSource);
  const helperDefinitions = releaseMatrix.flowDefinitions.filter(
    ({ kind }) => kind === 'android-instrumentation'
  );

  assert.deepEqual(helperDefinitions, [
    {
      kind: 'android-instrumentation',
      path: helperPath,
      sha256: createHash('sha256').update(releaseHelper).digest('hex'),
    },
  ]);
  const unicodeScenarios = releaseMatrix.scenarios.filter(({ id }) =>
    id.includes('unicode-password')
  );
  assert.ok(unicodeScenarios.length > 0);
  for (const scenario of unicodeScenarios) {
    assert.equal(scenario.definition, helperPath);
  }
});

test('example Open and ready actions blur the URI input before dismissing the keyboard', async () => {
  const app = await readProjectFile('example/src/App.tsx');

  assert.match(
    app,
    /const uriInputRef = useRef<ComponentRef<typeof TextInput>>\(null\)/
  );
  assert.match(app, /ref=\{uriInputRef\}/);
  assert.match(
    app,
    /const openDraftUri = useCallback\(\(\) => \{\s+uriInputRef\.current\?\.blur\(\);\s+Keyboard\.dismiss\(\);/u
  );
  assert.match(
    app,
    /const handleReady = useCallback\(\s+\(event: ReadyEvent\) => \{\s+const current = pageNavigationRef\.current;\s+if \(current\.sessionId !== event\.sessionId\) return;\s+setReloadPaginationVisible\(false\);\s+uriInputRef\.current\?\.blur\(\);\s+Keyboard\.dismiss\(\);/u
  );
});
