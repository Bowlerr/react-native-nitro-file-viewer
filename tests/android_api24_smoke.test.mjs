import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import {
  API24_ENCRYPTED_FIXTURES,
  API24_FIXTURES,
  API24_ORDINARY_FIXTURES,
  API24_UNICODE_ENCRYPTED_FIXTURES,
  buildUnicodeInstrumentationArguments,
  nodeAttributesByResourceId,
  packageFatalMarkers,
  parseArguments,
  parseBounds,
  readyStatusMatches,
  unicodeInstrumentationPassed,
  unicodeInstrumentationRetryable,
} from '../scripts/e2e/run-android-api24-smoke.mjs';

const hierarchy = `<?xml version='1.0' encoding='UTF-8'?>
<hierarchy>
  <node text="Ready · DOCX" resource-id="viewer-status" content-desc="" bounds="[42,487][1038,534]" />
  <node text="" resource-id="viewer-surface" content-desc="Rendered document viewport &amp; page" bounds="[0,966][1080,1794]" />
</hierarchy>`;

test('API 24 Unicode retries require an explicit accessibility transport result', async () => {
  const runner = await readFile(
    new URL('../scripts/e2e/run-android-api24-smoke.mjs', import.meta.url),
    'utf8'
  );

  assert.match(runner, /unicodeInstrumentationRetryable\(diagnostics\)/);
  assert.match(runner, /finalInstrumentationResultValue/);
  assert.doesNotMatch(
    runner,
    /transientAccessibilityFailure = diagnostics\.includes\(\s*'The expected foreground accessibility node was not found\.'/u
  );
});

test('API 24 Unicode evidence is captured before instrumentation exits', async () => {
  const runner = await readFile(
    new URL('../scripts/e2e/run-android-api24-smoke.mjs', import.meta.url),
    'utf8'
  );

  assert.match(runner, /unicodeEvidence\.hierarchy/u);
  assert.match(runner, /unicodeEvidence\.keyboardWindowShown/u);
  assert.match(runner, /unicodeEvidence\.renderedViewportDescription/u);
  assert.doesNotMatch(runner, /waitForUnicodeSearchResult/u);
});

test('API 24 Unicode instrumentation accepts only a clean final pass', () => {
  assert.equal(
    unicodeInstrumentationPassed(
      'INSTRUMENTATION_RESULT: NFV_UNICODE_INPUT=PASSED\nINSTRUMENTATION_CODE: -1\n'
    ),
    true
  );
  assert.equal(
    unicodeInstrumentationPassed(
      'INSTRUMENTATION_STATUS: NFV_UNICODE_INPUT=PASSED\nINSTRUMENTATION_RESULT: NFV_UNICODE_INPUT=FAILED\nINSTRUMENTATION_CODE: 0\n'
    ),
    false
  );
  assert.equal(
    unicodeInstrumentationPassed(
      'INSTRUMENTATION_RESULT: NFV_UNICODE_INPUT=PASSED\nINSTRUMENTATION_RESULT: shortMsg=Process crashed\nINSTRUMENTATION_CODE: 0\n'
    ),
    false
  );
});

test('API 24 Unicode instrumentation retries only a final transport failure', () => {
  assert.equal(
    unicodeInstrumentationRetryable(
      'INSTRUMENTATION_RESULT: NFV_UNICODE_INPUT=FAILED\n' +
        'INSTRUMENTATION_RESULT: NFV_UNICODE_FAILURE_KIND=accessibility-transport\n' +
        'INSTRUMENTATION_RESULT: NFV_UNICODE_RETRYABLE=true\n' +
        'INSTRUMENTATION_CODE: 0\n'
    ),
    true
  );
  assert.equal(
    unicodeInstrumentationRetryable(
      'INSTRUMENTATION_STATUS: NFV_UNICODE_FAILURE_KIND=accessibility-transport\n' +
        'INSTRUMENTATION_STATUS: NFV_UNICODE_RETRYABLE=true\n' +
        'INSTRUMENTATION_RESULT: NFV_UNICODE_INPUT=FAILED\n' +
        'INSTRUMENTATION_RESULT: NFV_UNICODE_FAILURE_KIND=flow-failure\n' +
        'INSTRUMENTATION_RESULT: NFV_UNICODE_RETRYABLE=false\n' +
        'INSTRUMENTATION_CODE: 0\n'
    ),
    false
  );
});

test('API 24 smoke matrix covers PDF, DOC, and DOCX', () => {
  assert.deepEqual(
    API24_FIXTURES.map(({ file, format }) => [file, format]),
    [
      ['document.pdf', 'PDF'],
      ['document.doc', 'DOC'],
      ['document.docx', 'DOCX'],
    ]
  );
});

test('API 24 ordinary-all matrix covers every unencrypted release format', () => {
  assert.deepEqual(
    API24_ORDINARY_FIXTURES.map(({ file, format }) => [file, format]),
    [
      ['document.pdf', 'PDF'],
      ['document.doc', 'DOC'],
      ['document.docx', 'DOCX'],
      ['document.rtf', 'RTF'],
      ['document.odt', 'ODT'],
      ['plain-text.txt', 'TXT'],
      ['markdown.md', 'MARKDOWN'],
      ['spreadsheet.xls', 'XLS'],
      ['spreadsheet.xlsx', 'XLSX'],
      ['spreadsheet.ods', 'ODS'],
      ['delimited.csv', 'CSV'],
      ['delimited.tsv', 'TSV'],
      ['presentation.ppt', 'PPT'],
      ['presentation.pptx', 'PPTX'],
      ['presentation.pps', 'PPS'],
      ['presentation.ppsx', 'PPSX'],
      ['presentation.odp', 'ODP'],
    ]
  );
  assert.equal(
    new Set(API24_ORDINARY_FIXTURES.map(({ file }) => file)).size,
    17
  );
  assert.deepEqual(
    API24_ORDINARY_FIXTURES.filter(({ paginated }) => paginated === false).map(
      ({ file }) => file
    ),
    [
      'plain-text.txt',
      'markdown.md',
      'spreadsheet.xls',
      'spreadsheet.xlsx',
      'spreadsheet.ods',
      'delimited.csv',
      'delimited.tsv',
      'presentation.ppt',
      'presentation.pptx',
      'presentation.pps',
      'presentation.ppsx',
      'presentation.odp',
    ]
  );
  assert.deepEqual(
    API24_ORDINARY_FIXTURES.filter(({ worksheet }) => worksheet === true).map(
      ({ file }) => file
    ),
    [
      'spreadsheet.xls',
      'spreadsheet.xlsx',
      'spreadsheet.ods',
      'delimited.csv',
      'delimited.tsv',
    ]
  );
});

test('API 24 encrypted-all matrix covers every ASCII-password release fixture', () => {
  assert.deepEqual(
    API24_ENCRYPTED_FIXTURES.map(({ file, format }) => [file, format]),
    [
      ['document-password-aes256.pdf', 'PDF'],
      ['document-password-restricted-aes256.pdf', 'PDF'],
      ['document-password.doc', 'DOC'],
      ['document-password.docx', 'DOCX'],
      ['document-password.odt', 'ODT'],
      ['spreadsheet-password.xls', 'XLS'],
      ['spreadsheet-password.xlsx', 'XLSX'],
      ['spreadsheet-password.ods', 'ODS'],
      ['presentation-password.pptx', 'PPTX'],
      ['presentation-password.ppsx', 'PPSX'],
      ['presentation-password.odp', 'ODP'],
    ]
  );
  assert.equal(API24_ENCRYPTED_FIXTURES.length, 11);
  assert.equal(
    API24_ENCRYPTED_FIXTURES.every(
      ({ password }) => password === 'nitro-viewer'
    ),
    true
  );
  assert.deepEqual(
    API24_ENCRYPTED_FIXTURES.filter(({ worksheet }) => worksheet === true).map(
      ({ format }) => format
    ),
    ['XLS', 'XLSX', 'ODS']
  );
  assert.deepEqual(
    API24_ENCRYPTED_FIXTURES.filter(
      ({ presentation }) => presentation === true
    ).map(({ format }) => format),
    ['PPTX', 'PPSX', 'ODP']
  );
});

test('API 24 unicode-encrypted-all matrix covers every Unicode-password Office fixture', () => {
  assert.deepEqual(
    API24_UNICODE_ENCRYPTED_FIXTURES.map(({ file, format }) => [file, format]),
    [
      ['document-unicode-password.doc', 'DOC'],
      ['document-unicode-password.docx', 'DOCX'],
      ['document-unicode-password.odt', 'ODT'],
      ['spreadsheet-unicode-password.xls', 'XLS'],
      ['spreadsheet-unicode-password.xlsx', 'XLSX'],
      ['spreadsheet-unicode-password.ods', 'ODS'],
      ['presentation-unicode-password.pptx', 'PPTX'],
      ['presentation-unicode-password.ppsx', 'PPSX'],
      ['presentation-unicode-password.odp', 'ODP'],
    ]
  );
  assert.equal(API24_UNICODE_ENCRYPTED_FIXTURES.length, 9);
  assert.equal(
    new Set(API24_UNICODE_ENCRYPTED_FIXTURES.map(({ file }) => file)).size,
    9
  );
  assert.equal(
    API24_UNICODE_ENCRYPTED_FIXTURES.every(
      ({ password }) => password === 'nitro-文書-🔐'
    ),
    true
  );
  assert.equal(
    API24_UNICODE_ENCRYPTED_FIXTURES.every(({ password }) =>
      /[^\x20-\x7e]/u.test(password)
    ),
    true
  );
  assert.deepEqual(
    API24_UNICODE_ENCRYPTED_FIXTURES.filter(
      ({ worksheet }) => worksheet === true
    ).map(({ format }) => format),
    ['XLS', 'XLSX', 'ODS']
  );
  assert.deepEqual(
    API24_UNICODE_ENCRYPTED_FIXTURES.filter(
      ({ presentation }) => presentation === true
    ).map(({ format }) => format),
    ['PPTX', 'PPSX', 'ODP']
  );
  assert.equal(
    API24_UNICODE_ENCRYPTED_FIXTURES.some(({ file }) =>
      API24_ENCRYPTED_FIXTURES.some(
        ({ file: asciiFixture }) => asciiFixture === file
      )
    ),
    false
  );
  assert.deepEqual(
    API24_UNICODE_ENCRYPTED_FIXTURES.map(({ searchQuery }) => searchQuery),
    [
      'NFV-SECOND-PAGE',
      'NFV-SECOND-PAGE',
      'NFV-SECOND-PAGE',
      'NFV-SHEET-SUMMARY',
      'NFV-SHEET-SUMMARY',
      'NFV-SHEET-SUMMARY',
      'NFV-SLIDE-TABLE',
      'NFV-SLIDE-TABLE',
      'NFV-SLIDE-TABLE',
    ]
  );
});

test('Unicode instrumentation receives only base64 transport arguments', () => {
  const fixture = API24_UNICODE_ENCRYPTED_FIXTURES[0];
  const argumentsList = buildUnicodeInstrumentationArguments(fixture);
  const decodedValue = (name) => {
    const index = argumentsList.indexOf(name);
    assert.notEqual(index, -1);
    return Buffer.from(argumentsList[index + 1], 'base64').toString('utf8');
  };

  assert.equal(decodedValue('password_base64'), 'nitro-文書-🔐');
  assert.equal(
    decodedValue('document_uri_base64'),
    'fixture://document-unicode-password.doc'
  );
  assert.equal(decodedValue('ready_text_base64'), 'Ready · DOC');
  assert.equal(decodedValue('search_query_base64'), 'NFV-SECOND-PAGE');
  assert.equal(decodedValue('search_result_base64'), 'Search result 1 of 1');
  assert.deepEqual(argumentsList.slice(0, 7), [
    'shell',
    'am',
    'instrument',
    '--user',
    '0',
    '-w',
    '-r',
  ]);
  assert.equal(
    argumentsList[argumentsList.indexOf('case_id') + 1],
    'password-document-unicode-password.doc'
  );
  assert.equal(
    argumentsList.at(-1),
    'nitrofileviewer.unicodeinput.test/nitrofileviewer.unicodeinput.UnicodePasswordInstrumentation'
  );
  assert.equal(argumentsList.includes(fixture.password), false);
  assert.throws(
    () =>
      buildUnicodeInstrumentationArguments({
        ...fixture,
        password: 'nitro-viewer',
      }),
    /non-ASCII password/u
  );
});

test('Unicode helper APK is required only by the Unicode scope', () => {
  const common = [
    '--serial',
    'emulator-5582',
    '--apk',
    '/tmp/example.apk',
    '--output-dir',
    '/tmp/evidence',
  ];
  assert.throws(
    () => parseArguments([...common, '--scope', 'unicode-encrypted-all']),
    /--helper-apk is required/u
  );
  assert.throws(
    () =>
      parseArguments([
        ...common,
        '--scope',
        'encrypted-all',
        '--helper-apk',
        '/tmp/helper.apk',
      ]),
    /supported only/u
  );
  assert.equal(
    parseArguments([
      ...common,
      '--scope',
      'unicode-encrypted-all',
      '--helper-apk',
      '/tmp/helper.apk',
    ]).scope,
    'unicode-encrypted-all'
  );
});

test('accepts exact ready state or a stable worksheet state', () => {
  const writer = API24_ORDINARY_FIXTURES.find(
    ({ file }) => file === 'document.docx'
  );
  const worksheet = API24_ORDINARY_FIXTURES.find(
    ({ file }) => file === 'spreadsheet.xls'
  );
  assert.equal(readyStatusMatches('Ready · DOCX', writer), true);
  assert.equal(readyStatusMatches('Worksheet · Summary', worksheet), true);
  assert.equal(readyStatusMatches('parsing · 95%', worksheet), false);
  assert.equal(readyStatusMatches('Worksheet · ', worksheet), false);
});

test('extracts Android UI attributes and interaction coordinates', () => {
  assert.deepEqual(nodeAttributesByResourceId(hierarchy, 'viewer-status'), {
    'bounds': '[42,487][1038,534]',
    'content-desc': '',
    'resource-id': 'viewer-status',
    'text': 'Ready · DOCX',
  });
  assert.equal(
    nodeAttributesByResourceId(hierarchy, 'viewer-surface')['content-desc'],
    'Rendered document viewport & page'
  );
  assert.deepEqual(parseBounds('[42,360][867,472]'), {
    bottom: 472,
    centerX: 454,
    centerY: 416,
    left: 42,
    right: 867,
    top: 360,
  });
  assert.throws(() => parseBounds('[5,5][5,6]'), /empty/u);
  assert.throws(() => parseBounds('not-bounds'), /invalid/u);
});

test('attributes only package fatal, native fatal, and ANR markers', () => {
  const logcat = `FATAL EXCEPTION: renderer
Process: nitrofileviewer.example, PID: 42
FATAL EXCEPTION: unrelated
Process: another.package, PID: 43
Fatal signal 11 (SIGSEGV)
>>> nitrofileviewer.example <<<
ANR in nitrofileviewer.example
ANR in another.package
`;
  assert.equal(
    packageFatalMarkers(logcat, 'nitrofileviewer.example').length,
    3
  );
  assert.equal(
    packageFatalMarkers(
      'ordinary renderer lifecycle',
      'nitrofileviewer.example'
    ).length,
    0
  );
});
