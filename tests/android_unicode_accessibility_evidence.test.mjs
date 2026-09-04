import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ANDROID_UNICODE_ACCESSIBILITY,
  ANDROID_UNICODE_MILESTONES,
  parseAndroidUnicodeAccessibilityEvidence,
} from '../scripts/e2e/android-unicode-accessibility-evidence.mjs';

const passingDiagnostics = [
  'INSTRUMENTATION_RESULT: NFV_UNICODE_INPUT=PASSED',
  `INSTRUMENTATION_RESULT: NFV_UNICODE_MILESTONES=${ANDROID_UNICODE_MILESTONES}`,
  `INSTRUMENTATION_STATUS: NFV_UNICODE_ACCESSIBILITY=${ANDROID_UNICODE_ACCESSIBILITY}`,
  'NFV_UNICODE_PASSWORD_SCREENSHOT=/storage/emulated/0/password-rejected.png',
  'INSTRUMENTATION_RESULT: NFV_UNICODE_SCREENSHOT=/storage/emulated/0/rendered.png',
  'INSTRUMENTATION_RESULT: NFV_UNICODE_HIERARCHY=/storage/emulated/0/rendered.xml',
  'INSTRUMENTATION_RESULT: NFV_UNICODE_KEYBOARD_WINDOW_SHOWN=false',
  'INSTRUMENTATION_RESULT: NFV_UNICODE_RENDERED_VIEWPORT_DESCRIPTION=Rendered document viewport',
  'INSTRUMENTATION_CODE: -1',
].join('\n');

test('parses prefixed Android instrumentation accessibility evidence', () => {
  assert.deepEqual(
    parseAndroidUnicodeAccessibilityEvidence(passingDiagnostics),
    {
      accessibility: ANDROID_UNICODE_ACCESSIBILITY,
      hierarchy: '/storage/emulated/0/rendered.xml',
      keyboardWindowShown: false,
      milestones: ANDROID_UNICODE_MILESTONES,
      passwordScreenshot: '/storage/emulated/0/password-rejected.png',
      renderedViewportDescription: 'Rendered document viewport',
      renderedScreenshot: '/storage/emulated/0/rendered.png',
    }
  );
});

test('rejects incomplete or weakened Android accessibility evidence', () => {
  for (const [pattern, replacement, message] of [
    ['NFV_UNICODE_INPUT=PASSED', 'NFV_UNICODE_INPUT=FAILED', /did not pass/u],
    [
      ANDROID_UNICODE_MILESTONES,
      'unicode-password-accepted,rendered,search',
      /incomplete milestones/u,
    ],
    [
      ANDROID_UNICODE_ACCESSIBILITY,
      'secure-labelled-password-field,rendered-viewport-described',
      /incomplete accessibility evidence/u,
    ],
    [
      '/storage/emulated/0/password-rejected.png',
      'relative-password.png',
      /no rejected-password screenshot/u,
    ],
    [
      '/storage/emulated/0/rendered.png',
      'relative-rendered.png',
      /no rendered screenshot/u,
    ],
    [
      '/storage/emulated/0/rendered.xml',
      'relative-rendered.xml',
      /no accessibility hierarchy/u,
    ],
    [
      'NFV_UNICODE_KEYBOARD_WINDOW_SHOWN=false',
      'NFV_UNICODE_KEYBOARD_WINDOW_SHOWN=true',
      /did not prove that the software keyboard was hidden/u,
    ],
    [
      'NFV_UNICODE_KEYBOARD_WINDOW_SHOWN=false',
      'NFV_UNICODE_KEYBOARD_WINDOW_STATE=false',
      /did not prove that the software keyboard was hidden/u,
    ],
    [
      'NFV_UNICODE_RENDERED_VIEWPORT_DESCRIPTION=Rendered document viewport',
      'NFV_UNICODE_RENDERED_VIEWPORT_DESCRIPTION=Document viewport',
      /no rendered-viewport description/u,
    ],
    [
      'NFV_UNICODE_RENDERED_VIEWPORT_DESCRIPTION=Rendered document viewport',
      'NFV_UNICODE_RENDERED_VIEWPORT_STATE=Rendered document viewport',
      /no rendered-viewport description/u,
    ],
  ]) {
    assert.throws(
      () =>
        parseAndroidUnicodeAccessibilityEvidence(
          passingDiagnostics.replace(pattern, replacement)
        ),
      message
    );
  }
});
