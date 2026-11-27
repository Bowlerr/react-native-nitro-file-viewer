export const ANDROID_UNICODE_MILESTONES =
  'wrong-password-rejected,unicode-password-accepted,rendered,search';

export const ANDROID_UNICODE_ACCESSIBILITY =
  'secure-labelled-password-field,rejection-visible,retry-field-secure,rendered-viewport-described';

export const ANDROID_VIEWPORT_READINESS_KEY = 'NFV_UNICODE_VIEWPORT_READINESS';
export const ANDROID_VIEWPORT_READINESS_MAX_CHARACTERS = 16_384;

const MAX_SIGNED_LONG = 9_223_372_036_854_775_807n;
const INSTANCE_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const SIGNATURE_PATTERN = /^v1:[0-9a-f:-]{1,1020}$/u;
const CAPTURE_NAMES = [
  'beforeHierarchy',
  'afterHierarchy',
  'beforeScreenshot',
  'afterScreenshot',
];
const RECORD_KEYS = [
  'schemaVersion',
  'renderedScreenshotPath',
  'renderedHierarchyPath',
  'preAction',
  ...CAPTURE_NAMES,
];
const PRE_ACTION_KEYS = ['instanceId', 'revision', 'actionEpoch'];
const SNAPSHOT_KEYS = [
  'schemaVersion',
  'instanceId',
  'revision',
  'actionEpoch',
  'signature',
  'pendingActions',
  'complete',
  'failed',
  'closed',
  'requiredTiles',
  'drawnTiles',
];

function diagnosticRawValue(diagnostics, key) {
  const pattern = new RegExp(
    `(?:^|\\n)(?:INSTRUMENTATION_(?:RESULT|STATUS):[ \\t]*)?${key}=([^\\r\\n]*)`,
    'gu'
  );
  const match = pattern.exec(diagnostics);
  if (pattern.exec(diagnostics)) {
    throw new Error(
      `Android Unicode-password instrumentation returned duplicate ${key} diagnostics.`
    );
  }
  return match?.[1];
}

function diagnosticValue(diagnostics, key) {
  return diagnosticRawValue(diagnostics, key)?.trim();
}

function invalidReadiness(reason) {
  return new Error(
    `Android Unicode-password instrumentation returned invalid viewport readiness: ${reason}.`
  );
}

function rejectDuplicateJsonKeys(json) {
  // JSON.parse has already checked syntax. Scan strings without interpreting
  // their contents as structural tokens, and compare decoded object keys.
  const stack = [];
  for (let index = 0; index < json.length; index += 1) {
    const character = json[index];
    if (character === '{') {
      stack.push(new Set());
    } else if (character === '[') {
      stack.push(null);
    } else if (character === '}' || character === ']') {
      stack.pop();
    } else if (character === '"') {
      const start = index;
      index += 1;
      while (json[index] !== '"') {
        index += json[index] === '\\' ? 2 : 1;
      }
      let next = index + 1;
      while (/[ \t\r\n]/u.test(json[next] ?? '')) next += 1;
      if (json[next] === ':') {
        const key = JSON.parse(json.slice(start, index + 1));
        const keys = stack[stack.length - 1];
        if (keys.has(key)) {
          throw invalidReadiness(`duplicate JSON key ${key}`);
        }
        keys.add(key);
      }
    }
  }
}

function requireExactKeys(value, keys, name) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw invalidReadiness(`${name} must be an object`);
  }
  if (
    Object.keys(value).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(value, key))
  ) {
    throw invalidReadiness(`${name} must contain exactly the required keys`);
  }
}

function requireInstanceId(value, name) {
  if (typeof value !== 'string' || !INSTANCE_ID_PATTERN.test(value)) {
    throw invalidReadiness(`${name} must be a canonical lowercase UUID`);
  }
}

function requireLong(value, positive, name) {
  const pattern = positive ? /^[1-9][0-9]*$/u : /^(?:0|[1-9][0-9]*)$/u;
  if (typeof value !== 'string' || !pattern.test(value)) {
    throw invalidReadiness(`${name} must be a canonical decimal long string`);
  }
  if (value.length > 19 || BigInt(value) > MAX_SIGNED_LONG) {
    throw invalidReadiness(`${name} exceeds the signed long range`);
  }
  return BigInt(value);
}

function parseViewportReadiness(diagnostics, renderedScreenshot, hierarchy) {
  const json = diagnosticRawValue(diagnostics, ANDROID_VIEWPORT_READINESS_KEY);
  if (json === undefined || json.length === 0) {
    throw invalidReadiness('missing readiness JSON');
  }
  if (json.length > ANDROID_VIEWPORT_READINESS_MAX_CHARACTERS) {
    throw invalidReadiness('readiness JSON exceeds the character limit');
  }

  let readiness;
  try {
    readiness = JSON.parse(json);
  } catch {
    throw invalidReadiness('malformed readiness JSON');
  }
  rejectDuplicateJsonKeys(json);
  requireExactKeys(readiness, RECORD_KEYS, 'record');
  if (readiness.schemaVersion !== 1) {
    throw invalidReadiness('record.schemaVersion must be the number 1');
  }
  for (const [key, expected] of [
    ['renderedScreenshotPath', renderedScreenshot],
    ['renderedHierarchyPath', hierarchy],
  ]) {
    const path = readiness[key];
    if (
      typeof path !== 'string' ||
      !path.startsWith('/') ||
      path !== expected
    ) {
      throw invalidReadiness(`${key} must match the absolute diagnostics path`);
    }
  }

  const preAction = readiness.preAction;
  requireExactKeys(preAction, PRE_ACTION_KEYS, 'preAction');
  requireInstanceId(preAction.instanceId, 'preAction.instanceId');
  const preActionRevision = requireLong(
    preAction.revision,
    true,
    'preAction.revision'
  );
  const preActionEpoch = requireLong(
    preAction.actionEpoch,
    false,
    'preAction.actionEpoch'
  );

  let firstSnapshot;
  for (const name of CAPTURE_NAMES) {
    const snapshot = readiness[name];
    requireExactKeys(snapshot, SNAPSHOT_KEYS, name);
    if (snapshot.schemaVersion !== 1) {
      throw invalidReadiness(`${name}.schemaVersion must be the number 1`);
    }
    requireInstanceId(snapshot.instanceId, `${name}.instanceId`);
    const revision = requireLong(snapshot.revision, true, `${name}.revision`);
    const actionEpoch = requireLong(
      snapshot.actionEpoch,
      false,
      `${name}.actionEpoch`
    );
    if (
      typeof snapshot.signature !== 'string' ||
      !SIGNATURE_PATTERN.test(snapshot.signature)
    ) {
      throw invalidReadiness(
        `${name}.signature is not a canonical v1 signature`
      );
    }
    if (
      !Number.isInteger(snapshot.pendingActions) ||
      snapshot.pendingActions !== 0
    ) {
      throw invalidReadiness(`${name} must have zero pending actions`);
    }
    if (
      snapshot.complete !== true ||
      snapshot.failed !== false ||
      snapshot.closed !== false
    ) {
      throw invalidReadiness(
        `${name} must be complete, nonfailed, and nonclosed`
      );
    }
    if (
      !Number.isInteger(snapshot.requiredTiles) ||
      snapshot.requiredTiles < 1 ||
      snapshot.requiredTiles > 4096 ||
      !Number.isInteger(snapshot.drawnTiles) ||
      snapshot.drawnTiles !== snapshot.requiredTiles
    ) {
      throw invalidReadiness(
        `${name} must have all 1..4096 required tiles drawn`
      );
    }
    if (snapshot.instanceId !== preAction.instanceId) {
      throw invalidReadiness(`${name} must share the preAction instance`);
    }
    if (revision <= preActionRevision || actionEpoch <= preActionEpoch) {
      throw invalidReadiness(
        `${name} revision and actionEpoch must be later than preAction`
      );
    }
    if (
      firstSnapshot &&
      SNAPSHOT_KEYS.some((key) => snapshot[key] !== firstSnapshot[key])
    ) {
      throw invalidReadiness('all four capture snapshots must be identical');
    }
    firstSnapshot ??= snapshot;
  }

  return readiness;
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

  const viewportReadiness = parseViewportReadiness(
    diagnostics,
    renderedScreenshot,
    hierarchy
  );

  return {
    accessibility: ANDROID_UNICODE_ACCESSIBILITY,
    hierarchy,
    keyboardWindowShown: false,
    milestones: ANDROID_UNICODE_MILESTONES,
    passwordScreenshot,
    renderedViewportDescription,
    renderedScreenshot,
    viewportReadiness,
  };
}
