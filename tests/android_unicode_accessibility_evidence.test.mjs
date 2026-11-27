import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ANDROID_UNICODE_ACCESSIBILITY,
  ANDROID_UNICODE_MILESTONES,
  ANDROID_VIEWPORT_READINESS_KEY,
  ANDROID_VIEWPORT_READINESS_MAX_CHARACTERS,
  parseAndroidUnicodeAccessibilityEvidence,
} from '../scripts/e2e/android-unicode-accessibility-evidence.mjs';

const captureNames = [
  'beforeHierarchy',
  'afterHierarchy',
  'beforeScreenshot',
  'afterScreenshot',
];
const instanceId = '01234567-89ab-4cde-8f01-23456789abcd';
const renderedScreenshot = '/storage/emulated/0/rendered.png';
const hierarchy = '/storage/emulated/0/rendered.xml';

function makeReadiness() {
  const snapshot = {
    schemaVersion: 1,
    instanceId,
    revision: '42',
    actionEpoch: '7',
    signature: 'v1:2a:640:480:-1:0:abc',
    pendingActions: 0,
    complete: true,
    failed: false,
    closed: false,
    requiredTiles: 4,
    drawnTiles: 4,
  };
  return {
    schemaVersion: 1,
    renderedScreenshotPath: renderedScreenshot,
    renderedHierarchyPath: hierarchy,
    preAction: { instanceId, revision: '41', actionEpoch: '6' },
    ...Object.fromEntries(captureNames.map((name) => [name, { ...snapshot }])),
  };
}

const legacyDiagnostics = [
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

function diagnosticsWithReadiness(readiness = makeReadiness()) {
  const json =
    typeof readiness === 'string' ? readiness : JSON.stringify(readiness);
  return `${legacyDiagnostics}\nINSTRUMENTATION_RESULT: ${ANDROID_VIEWPORT_READINESS_KEY}=${json}`;
}

function assertInvalidReadiness(
  readiness,
  pattern = /viewport readiness/u,
  message
) {
  assert.throws(
    () =>
      parseAndroidUnicodeAccessibilityEvidence(
        diagnosticsWithReadiness(readiness)
      ),
    pattern,
    message
  );
}

function setAllSnapshots(readiness, changes) {
  for (const name of captureNames) Object.assign(readiness[name], changes);
}

const passingDiagnostics = diagnosticsWithReadiness();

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
      viewportReadiness: makeReadiness(),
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

test('accepts unprefixed, status-prefixed, and CRLF readiness diagnostics', () => {
  for (const prefix of ['', 'INSTRUMENTATION_STATUS:\t']) {
    const diagnostics = passingDiagnostics.replace(
      `INSTRUMENTATION_RESULT: ${ANDROID_VIEWPORT_READINESS_KEY}=`,
      `${prefix}${ANDROID_VIEWPORT_READINESS_KEY}=`
    );
    assert.deepEqual(
      parseAndroidUnicodeAccessibilityEvidence(
        diagnostics.replaceAll('\n', '\r\n')
      ).viewportReadiness,
      makeReadiness()
    );
  }
});

test('accepts exact decimal increments beyond safe-number precision', () => {
  const readiness = makeReadiness();
  readiness.preAction.revision = '9223372036854775806';
  readiness.preAction.actionEpoch = '9223372036854775806';
  setAllSnapshots(readiness, {
    revision: '9223372036854775807',
    actionEpoch: '9223372036854775807',
    requiredTiles: 4096,
    drawnTiles: 4096,
    signature: `v1:${'a'.repeat(1020)}`,
  });
  assert.deepEqual(
    parseAndroidUnicodeAccessibilityEvidence(
      diagnosticsWithReadiness(readiness)
    ).viewportReadiness,
    readiness
  );
});

test('accepts the minimum counters, one required tile, and the frozen signature alphabet', () => {
  const readiness = makeReadiness();
  readiness.preAction.revision = '1';
  readiness.preAction.actionEpoch = '0';
  setAllSnapshots(readiness, {
    revision: '2',
    actionEpoch: '1',
    requiredTiles: 1,
    drawnTiles: 1,
    signature: 'v1:-',
  });
  assert.deepEqual(
    parseAndroidUnicodeAccessibilityEvidence(
      diagnosticsWithReadiness(readiness)
    ).viewportReadiness,
    readiness
  );
});

test('compares snapshot fields independently of JSON key order', () => {
  const readiness = makeReadiness();
  for (const [index, name] of captureNames.entries()) {
    const entries = Object.entries(readiness[name]);
    readiness[name] = Object.fromEntries([
      ...entries.slice(index + 1),
      ...entries.slice(0, index + 1),
    ]);
  }
  readiness.preAction = Object.fromEntries(
    Object.entries(readiness.preAction).reverse()
  );
  const json = JSON.stringify(
    Object.fromEntries(Object.entries(readiness).reverse())
  );
  assert.deepEqual(
    parseAndroidUnicodeAccessibilityEvidence(diagnosticsWithReadiness(json))
      .viewportReadiness,
    readiness
  );
});

test('accepts escaped object keys and structural characters inside matching paths', () => {
  const readiness = makeReadiness();
  readiness.renderedScreenshotPath =
    '/storage/emulated/0/{"revision":1}\\rendered.png';
  readiness.renderedHierarchyPath =
    '/storage/emulated/0/[{"signature":2}]\\rendered.xml';
  const json = JSON.stringify(readiness).replace(
    '"schemaVersion"',
    '"\\u0073chemaVersion"'
  );
  const diagnostics = diagnosticsWithReadiness(json)
    .replace(
      `NFV_UNICODE_SCREENSHOT=${renderedScreenshot}`,
      `NFV_UNICODE_SCREENSHOT=${readiness.renderedScreenshotPath}`
    )
    .replace(
      `NFV_UNICODE_HIERARCHY=${hierarchy}`,
      `NFV_UNICODE_HIERARCHY=${readiness.renderedHierarchyPath}`
    );
  assert.deepEqual(
    parseAndroidUnicodeAccessibilityEvidence(diagnostics).viewportReadiness,
    readiness
  );
});

test('enforces the raw readiness JSON character limit, including surrounding whitespace', () => {
  assert.equal(
    ANDROID_VIEWPORT_READINESS_KEY,
    'NFV_UNICODE_VIEWPORT_READINESS'
  );
  assert.equal(ANDROID_VIEWPORT_READINESS_MAX_CHARACTERS, 16384);
  const json = JSON.stringify(makeReadiness());
  assert.deepEqual(
    parseAndroidUnicodeAccessibilityEvidence(
      diagnosticsWithReadiness(json.padEnd(16384, ' '))
    ).viewportReadiness,
    makeReadiness()
  );
  assertInvalidReadiness(json.padEnd(16385, ' '), /character limit/u);
  assertInvalidReadiness(
    `${' '.repeat(16385 - json.length)}${json}`,
    /character limit/u
  );
});

test('requires readiness even when every original accessibility marker passes', () => {
  assert.throws(
    () => parseAndroidUnicodeAccessibilityEvidence(legacyDiagnostics),
    /missing readiness JSON/u
  );
  assertInvalidReadiness('', /missing readiness JSON/u);
});

test('rejects duplicate readiness diagnostics, including empty and conflicting duplicates', () => {
  for (const value of [
    JSON.stringify(makeReadiness()),
    '',
    '{"schemaVersion":2}',
  ]) {
    assert.throws(
      () =>
        parseAndroidUnicodeAccessibilityEvidence(
          `${passingDiagnostics}\nINSTRUMENTATION_STATUS: ${ANDROID_VIEWPORT_READINESS_KEY}=${value}`
        ),
      /duplicate NFV_UNICODE_VIEWPORT_READINESS diagnostics/u
    );
  }
});

test('rejects ambiguous duplicate original diagnostics and capture paths', () => {
  for (const key of [
    'NFV_UNICODE_INPUT',
    'NFV_UNICODE_MILESTONES',
    'NFV_UNICODE_ACCESSIBILITY',
    'NFV_UNICODE_PASSWORD_SCREENSHOT',
    'NFV_UNICODE_SCREENSHOT',
    'NFV_UNICODE_HIERARCHY',
    'NFV_UNICODE_KEYBOARD_WINDOW_SHOWN',
    'NFV_UNICODE_RENDERED_VIEWPORT_DESCRIPTION',
  ]) {
    assert.throws(
      () =>
        parseAndroidUnicodeAccessibilityEvidence(
          `${passingDiagnostics}\n${key}=conflicting`
        ),
      new RegExp(`duplicate ${key} diagnostics`, 'u')
    );
  }
});

test('rejects malformed JSON without accepting a partial or extra record', () => {
  const json = JSON.stringify(makeReadiness());
  for (const malformed of [
    ' ',
    '{',
    json.slice(0, -1),
    `${json}{}`,
    `${json} trailing`,
    json.replace('"schemaVersion":1', '"schemaVersion":NaN'),
    json.replace('"schemaVersion":1', '"schemaVersion":1,'),
  ]) {
    assertInvalidReadiness(malformed, /malformed readiness JSON/u);
  }
});

test('rejects duplicate JSON keys at record, preAction, and every capture depth', () => {
  const json = JSON.stringify(makeReadiness());
  const duplicateRecords = [
    json.replace('"schemaVersion":1', '"schemaVersion":1,"schemaVersion":1'),
    json.replace(
      '"schemaVersion":1',
      '"schemaVersion":1,"\\u0073chemaVersion":1'
    ),
    json.replace('"preAction":{', '"preAction":{"revision":"41",'),
    ...captureNames.map((name) =>
      json.replace(`"${name}":{`, `"${name}":{"signature":"v1:0",`)
    ),
  ];
  for (const duplicate of duplicateRecords) {
    assertInvalidReadiness(duplicate, /duplicate JSON key/u);
  }
});

test('rejects missing record, preAction, and capture fields', () => {
  for (const target of ['record', 'preAction', ...captureNames]) {
    const sample = makeReadiness();
    const keys = Object.keys(target === 'record' ? sample : sample[target]);
    for (const key of keys) {
      const readiness = makeReadiness();
      delete (target === 'record' ? readiness : readiness[target])[key];
      assertInvalidReadiness(
        readiness,
        /exactly the required keys/u,
        `${target}.${key}`
      );
    }
  }
});

test('rejects unknown fields in every readiness object', () => {
  for (const target of ['record', 'preAction', ...captureNames]) {
    const readiness = makeReadiness();
    (target === 'record' ? readiness : readiness[target]).unexpected = {
      schemaVersion: 1,
    };
    assertInvalidReadiness(readiness, /exactly the required keys/u, target);
  }
  assertInvalidReadiness(
    JSON.stringify(makeReadiness()).replace('{', '{"__proto__":{},'),
    /exactly the required keys/u
  );
});

test('requires JSON objects at every readiness depth', () => {
  for (const value of [null, [], true, 1, 'ready']) {
    assertInvalidReadiness(JSON.stringify(value), /record must be an object/u);
    for (const target of ['preAction', ...captureNames]) {
      const readiness = makeReadiness();
      readiness[target] = value;
      assertInvalidReadiness(readiness, /must be an object/u, target);
    }
  }
});

test('requires numeric schema version 1 at the record and all captures', () => {
  for (const target of ['record', ...captureNames]) {
    for (const value of [0, 2, '1', true, null]) {
      const readiness = makeReadiness();
      (target === 'record' ? readiness : readiness[target]).schemaVersion =
        value;
      assertInvalidReadiness(
        readiness,
        /schemaVersion must be the number 1/u,
        target
      );
    }
  }
});

test('requires canonical lowercase UUIDs in preAction and all captures', () => {
  for (const target of ['preAction', ...captureNames]) {
    for (const value of [
      instanceId.toUpperCase(),
      instanceId.replaceAll('-', ''),
      `${instanceId} `,
      'g1234567-89ab-4cde-8f01-23456789abcd',
      '',
      null,
      1,
    ]) {
      const readiness = makeReadiness();
      readiness[target].instanceId = value;
      assertInvalidReadiness(readiness, /canonical lowercase UUID/u, target);
    }
  }
});

test('requires canonical bounded decimal strings for both counters at every depth', () => {
  const invalidCounters = [
    '',
    '00',
    '01',
    '+1',
    '-1',
    '1.0',
    '1e1',
    ' 1',
    '1 ',
    '0x1',
    '１',
    '9223372036854775808',
    '10000000000000000000',
    1,
    null,
  ];
  for (const target of ['preAction', ...captureNames]) {
    for (const key of ['revision', 'actionEpoch']) {
      for (const value of [
        ...invalidCounters,
        ...(key === 'revision' ? ['0'] : []),
      ]) {
        const readiness = makeReadiness();
        readiness[target][key] = value;
        assertInvalidReadiness(
          readiness,
          /decimal long|signed long/u,
          `${target}.${key}=${value}`
        );
      }
    }
  }
});

test('requires every capture to share the preAction instance', () => {
  for (const target of captureNames) {
    const readiness = makeReadiness();
    readiness[target].instanceId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    assertInvalidReadiness(readiness, /share the preAction instance/u, target);
  }
  const readiness = makeReadiness();
  readiness.preAction.instanceId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  assertInvalidReadiness(readiness, /share the preAction instance/u);
});

test('rejects captures unless both revision and actionEpoch are strictly later', () => {
  for (const target of captureNames) {
    for (const [key, value] of [
      ['revision', '41'],
      ['revision', '40'],
      ['actionEpoch', '6'],
      ['actionEpoch', '5'],
    ]) {
      const readiness = makeReadiness();
      readiness[target][key] = value;
      assertInvalidReadiness(
        readiness,
        /revision and actionEpoch must be later/u,
        `${target}.${key}`
      );
    }
  }
  for (const key of ['revision', 'actionEpoch']) {
    const readiness = makeReadiness();
    readiness.preAction[key] = '9223372036854775807';
    setAllSnapshots(readiness, { [key]: '9223372036854775806' });
    assertInvalidReadiness(
      readiness,
      /revision and actionEpoch must be later/u,
      key
    );
  }
});

test('rejects valid-looking revision, epoch, signature, and tile drift between captures', () => {
  for (const target of captureNames) {
    for (const changes of [
      { revision: '43' },
      { actionEpoch: '8' },
      { signature: 'v1:abc:1' },
      { requiredTiles: 3, drawnTiles: 3 },
    ]) {
      const readiness = makeReadiness();
      Object.assign(readiness[target], changes);
      assertInvalidReadiness(
        readiness,
        /all four capture snapshots must be identical/u,
        target
      );
    }
  }
});

test('requires the exact frozen signature syntax and length in every capture', () => {
  for (const target of captureNames) {
    for (const value of [
      '',
      'v1:',
      'v2:a',
      'v1:A',
      'v1:a ',
      'v1:a/b',
      'v1:é',
      `v1:${'a'.repeat(1021)}`,
      null,
      1,
    ]) {
      const readiness = makeReadiness();
      readiness[target].signature = value;
      assertInvalidReadiness(readiness, /canonical v1 signature/u, target);
    }
  }
});

test('rejects pending, incomplete, failed, closed, and incorrectly typed capture states', () => {
  for (const target of captureNames) {
    for (const [key, value] of [
      ['pendingActions', 1],
      ['pendingActions', -1],
      ['pendingActions', 0.5],
      ['pendingActions', '0'],
      ['complete', false],
      ['complete', 'true'],
      ['complete', 1],
      ['failed', true],
      ['failed', 'false'],
      ['failed', null],
      ['closed', true],
      ['closed', 'false'],
      ['closed', null],
    ]) {
      const readiness = makeReadiness();
      readiness[target][key] = value;
      assertInvalidReadiness(
        readiness,
        /zero pending actions|complete, nonfailed, and nonclosed/u,
        `${target}.${key}`
      );
    }
  }
});

test('rejects missing, partial, excessive, or incorrectly typed tiles in every capture', () => {
  for (const target of captureNames) {
    for (const changes of [
      { requiredTiles: 0, drawnTiles: 0 },
      { requiredTiles: -1, drawnTiles: -1 },
      { requiredTiles: 4097, drawnTiles: 4097 },
      { requiredTiles: 1.5, drawnTiles: 1.5 },
      { requiredTiles: '4' },
      { drawnTiles: '4' },
      { drawnTiles: 0 },
      { drawnTiles: 3 },
      { drawnTiles: 5 },
      { drawnTiles: 4.5 },
      { drawnTiles: null },
    ]) {
      const readiness = makeReadiness();
      Object.assign(readiness[target], changes);
      assertInvalidReadiness(
        readiness,
        /all 1\.\.4096 required tiles drawn/u,
        target
      );
    }
  }
});

test('ties both readiness paths exactly to their absolute capture diagnostics', () => {
  for (const [key, expected] of [
    ['renderedScreenshotPath', renderedScreenshot],
    ['renderedHierarchyPath', hierarchy],
  ]) {
    for (const value of [
      `${expected} `,
      `/other${expected}`,
      expected.slice(1),
      `file://${expected}`,
      null,
      1,
    ]) {
      const readiness = makeReadiness();
      readiness[key] = value;
      assertInvalidReadiness(
        readiness,
        /match the absolute diagnostics path/u,
        key
      );
    }
  }
});
