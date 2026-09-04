export const ANDROID_UNICODE_MILESTONES =
  'wrong-password-rejected,unicode-password-accepted,rendered,search';

export const ANDROID_UNICODE_ACCESSIBILITY =
  'secure-labelled-password-field,rejection-visible,retry-field-secure,rendered-viewport-described';

function diagnosticValue(diagnostics, key) {
  const match = new RegExp(
    `(?:^|\\n)(?:INSTRUMENTATION_(?:RESULT|STATUS):[ \\t]*)?${key}=([^\\r\\n]+)`,
    'u'
  ).exec(diagnostics);
  return match?.[1].trim();
}

export function parseAndroidUnicodeAccessibilityEvidence(diagnostics) {
  if (diagnosticValue(diagnostics, 'NFV_UNICODE_INPUT') !== 'PASSED') {
    throw new Error('Android Unicode-password instrumentation did not pass.');
  }
  if (
    diagnosticValue(diagnostics, 'NFV_UNICODE_MILESTONES') !==
    ANDROID_UNICODE_MILESTONES
  ) {
    throw new Error(
      'Android Unicode-password instrumentation returned incomplete milestones.'
    );
  }
  if (
    diagnosticValue(diagnostics, 'NFV_UNICODE_ACCESSIBILITY') !==
    ANDROID_UNICODE_ACCESSIBILITY
  ) {
    throw new Error(
      'Android Unicode-password instrumentation returned incomplete accessibility evidence.'
    );
  }

  const passwordScreenshot = diagnosticValue(
    diagnostics,
    'NFV_UNICODE_PASSWORD_SCREENSHOT'
  );
  const renderedScreenshot = diagnosticValue(
    diagnostics,
    'NFV_UNICODE_SCREENSHOT'
  );
  const hierarchy = diagnosticValue(diagnostics, 'NFV_UNICODE_HIERARCHY');
  const keyboardWindowShown = diagnosticValue(
    diagnostics,
    'NFV_UNICODE_KEYBOARD_WINDOW_SHOWN'
  );
  const renderedViewportDescription = diagnosticValue(
    diagnostics,
    'NFV_UNICODE_RENDERED_VIEWPORT_DESCRIPTION'
  );
  if (!passwordScreenshot?.startsWith('/')) {
    throw new Error(
      'Android Unicode-password instrumentation returned no rejected-password screenshot.'
    );
  }
  if (!renderedScreenshot?.startsWith('/')) {
    throw new Error(
      'Android Unicode-password instrumentation returned no rendered screenshot.'
    );
  }
  if (!hierarchy?.startsWith('/')) {
    throw new Error(
      'Android Unicode-password instrumentation returned no accessibility hierarchy.'
    );
  }
  if (keyboardWindowShown !== 'false') {
    throw new Error(
      'Android Unicode-password instrumentation did not prove that the software keyboard was hidden.'
    );
  }
  if (renderedViewportDescription !== 'Rendered document viewport') {
    throw new Error(
      'Android Unicode-password instrumentation returned no rendered-viewport description.'
    );
  }

  return {
    accessibility: ANDROID_UNICODE_ACCESSIBILITY,
    hierarchy,
    keyboardWindowShown: false,
    milestones: ANDROID_UNICODE_MILESTONES,
    passwordScreenshot,
    renderedViewportDescription,
    renderedScreenshot,
  };
}
