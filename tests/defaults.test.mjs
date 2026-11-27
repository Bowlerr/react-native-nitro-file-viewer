import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_VIEWER_OPTIONS,
  MAX_DISPLAY_NAME_LENGTH_UTF16,
  MAX_MIME_TYPE_LENGTH_UTF16,
  MAX_PASSWORD_LENGTH_UTF16,
  MAX_PASSWORD_REQUEST_ID_LENGTH_UTF16,
  MAX_SEARCH_QUERY_LENGTH_UTF16,
  MAX_SOURCE_URI_LENGTH_UTF16,
  MAX_CELL_REFERENCE_LENGTH_UTF16,
  MAX_WORKSHEET_TARGET_LENGTH_UTF16,
  SUPPORTED_FORMATS,
  normalizeOptions,
  normalizeSource,
  validateCellReference,
  validateOneBasedPosition,
  validatePasswordInput,
  validatePasswordRequestId,
  validateSearchInput,
  validateWorksheetTarget,
  validateZoomInput,
} from '../lib/module/defaults.js';

test('normalizes a local source without weakening defaults', () => {
  assert.deepEqual(normalizeSource({ uri: '  file:///tmp/report.pdf  ' }), {
    uri: 'file:///tmp/report.pdf',
    type: 'auto',
    displayName: '',
    mimeType: '',
  });
});

test('allows Android content URIs', () => {
  assert.equal(
    normalizeSource({ uri: 'content://documents/report/42' }).uri,
    'content://documents/report/42'
  );
});

test('rejects network and unknown URI schemes', () => {
  assert.throws(
    () => normalizeSource({ uri: 'https://example.com/report.pdf' }),
    /only accepts local files/
  );
  assert.throws(
    () => normalizeSource({ uri: 'ftp://example.com/report.pdf' }),
    /does not support the supplied URI scheme/
  );
});

test('rejects empty sources', () => {
  assert.throws(() => normalizeSource({ uri: '   ' }), /must not be empty/);
  assert.throws(
    () => normalizeSource({ uri: 'file:///tmp/a\0.pdf' }),
    /must not contain NUL/
  );
  assert.throws(
    () => normalizeSource({ uri: '/tmp/report.exe', type: 'exe' }),
    /source.type.*unsupported/
  );
});

test('bounds untrusted source hints without echoing a rejected URI', () => {
  assert.throws(
    () => normalizeSource({ uri: `file://${'a'.repeat(MAX_SOURCE_URI_LENGTH_UTF16)}` }),
    /source\.uri exceeds/
  );
  assert.throws(
    () => normalizeSource({ uri: '/tmp/report.pdf', displayName: 'bad\0name' }),
    /displayName.*NUL/
  );
  assert.throws(
    () => normalizeSource({
      uri: '/tmp/report.pdf',
      displayName: 'a'.repeat(MAX_DISPLAY_NAME_LENGTH_UTF16 + 1),
    }),
    /displayName exceeds/
  );
  assert.throws(
    () => normalizeSource({
      uri: '/tmp/report.pdf',
      mimeType: 'a'.repeat(MAX_MIME_TYPE_LENGTH_UTF16 + 1),
    }),
    /mimeType exceeds/
  );

  const secretUri = 'ftp://private.example/secret-report.docx';
  assert.throws(
    () => normalizeSource({ uri: secretUri }),
    (error) => error instanceof Error && !error.message.includes(secretUri)
  );
});

test('bounds host-controlled password submissions before native parsing', () => {
  assert.doesNotThrow(() => validatePasswordInput('a'.repeat(MAX_PASSWORD_LENGTH_UTF16)));
  assert.throws(
    () => validatePasswordInput('a'.repeat(MAX_PASSWORD_LENGTH_UTF16 + 1)),
    /password exceeds/
  );
});

test('bounds every host-controlled imperative renderer input', () => {
  assert.doesNotThrow(() =>
    validateSearchInput('a'.repeat(MAX_SEARCH_QUERY_LENGTH_UTF16))
  );
  assert.throws(
    () => validateSearchInput('a'.repeat(MAX_SEARCH_QUERY_LENGTH_UTF16 + 1)),
    /search query exceeds/
  );
  assert.equal(validateWorksheetTarget(0), '0');
  assert.equal(validateWorksheetTarget('Sheet 1'), 'Sheet 1');
  assert.throws(() => validateWorksheetTarget(-1), /worksheet index/);
  assert.throws(() => validateWorksheetTarget(0.5), /worksheet index/);
  assert.throws(
    () => validateWorksheetTarget(2_147_483_648),
    /worksheet index/
  );
  assert.throws(
    () =>
      validateWorksheetTarget(
        'a'.repeat(MAX_WORKSHEET_TARGET_LENGTH_UTF16 + 1)
      ),
    /worksheet target exceeds/
  );
  assert.doesNotThrow(() =>
    validateCellReference(
      'range reference',
      'a'.repeat(MAX_CELL_REFERENCE_LENGTH_UTF16)
    )
  );
  assert.throws(
    () =>
      validateCellReference(
        'cell reference',
        'a'.repeat(MAX_CELL_REFERENCE_LENGTH_UTF16 + 1)
      ),
    /cell reference exceeds/
  );
  assert.throws(
    () => validateCellReference('cell reference', 'A1\0B2'),
    /NUL/
  );
  assert.doesNotThrow(() => validateOneBasedPosition('page', 1));
  assert.throws(() => validateOneBasedPosition('page', 0), /positive integer/);
  assert.throws(
    () => validateOneBasedPosition('slide', Number.POSITIVE_INFINITY),
    /positive integer/
  );
  assert.throws(
    () => validateOneBasedPosition('slide', 2_147_483_648),
    /positive integer/
  );
  assert.doesNotThrow(() => validateZoomInput(16));
  assert.throws(() => validateZoomInput(Number.NaN), /zoom/);
  assert.throws(() => validateZoomInput(16.01), /zoom/);
  assert.doesNotThrow(() =>
    validatePasswordRequestId('a'.repeat(MAX_PASSWORD_REQUEST_ID_LENGTH_UTF16))
  );
  assert.throws(
    () =>
      validatePasswordRequestId(
        'a'.repeat(MAX_PASSWORD_REQUEST_ID_LENGTH_UTF16 + 1)
      ),
    /password request ID exceeds/
  );
});

test('rejects option values that could disable or overflow native limits', () => {
  assert.throws(
    () => normalizeOptions({ maxPageCount: 0 }),
    /maxPageCount must be an integer/
  );
  assert.throws(
    () => normalizeOptions({ maxRowCount: Number.POSITIVE_INFINITY }),
    /maxRowCount must be an integer/
  );
  assert.throws(
    () => normalizeOptions({ initialSlide: 20, maxSlideCount: 10 }),
    /initialSlide must be an integer/
  );
  assert.throws(
    () => normalizeOptions({ csvDelimiter: '\n' }),
    /csvDelimiter/
  );
});

test('accepts explicit text and CSV display options', () => {
  const normalized = normalizeOptions({
    textEncoding: 'windows-1252',
    csvDelimiter: ';',
    csvHasHeader: true,
    showLineNumbers: true,
    wrapText: false,
    textScale: 1.25,
  });
  assert.equal(normalized.textEncoding, 'windows-1252');
  assert.equal(normalized.csvDelimiter, ';');
  assert.equal(normalized.csvHasHeader, true);
  assert.equal(normalized.showLineNumbers, true);
  assert.equal(normalized.wrapText, false);
  assert.equal(normalized.textScale, 1.25);
});

test('defaults to continuous PDF viewing and accepts single-page mode', () => {
  assert.equal(normalizeOptions(undefined).pdfDisplayMode, 'continuous');
  assert.equal(
    normalizeOptions({ pdfDisplayMode: 'single-page' }).pdfDisplayMode,
    'single-page'
  );
  assert.throws(
    () => normalizeOptions({ pdfDisplayMode: 'two-up' }),
    /pdfDisplayMode is invalid/
  );
});

test('undefined optional properties behave like omission without hiding invalid values', () => {
  const supplied = Object.freeze({
    pdfDisplayMode: undefined,
    initialZoom: undefined,
    maxPageCount: undefined,
    wrapText: false,
  });
  assert.deepEqual(normalizeOptions(supplied), normalizeOptions({ wrapText: false }));
  assert.throws(() => normalizeOptions({ pdfDisplayMode: null }), /pdfDisplayMode is invalid/);
  assert.throws(() => normalizeOptions({ maxPageCount: 0 }), /maxPageCount must be an integer/);
});

test('normalizes options from immutable security defaults', () => {
  const normalized = normalizeOptions({ maxPageCount: 12 });
  assert.equal(normalized.maxPageCount, 12);
  assert.equal(normalized.allowExternalLinks, false);
  assert.equal(normalized.allowCopy, false);
  assert.equal(normalized.passwordPrompt, 'native');
  assert.equal(DEFAULT_VIEWER_OPTIONS.maxPageCount, 10_000);
});

test('freezes the 1.0 option defaults and navigation index bases', () => {
  assert.deepEqual(DEFAULT_VIEWER_OPTIONS, {
    theme: 'system',
    passwordPrompt: 'native',
    allowCopy: false,
    allowExternalLinks: false,
    maximumPasswordAttemptsPerSession: 5,
    maxFileSizeBytes: 250 * 1024 * 1024,
    maxDecompressedSizeBytes: 1024 * 1024 * 1024,
    maxPageCount: 10_000,
    maxWorksheetCount: 512,
    maxSlideCount: 10_000,
    maxRowCount: 1_048_576,
    maxColumnCount: 16_384,
    maxPopulatedCells: 5_000_000,
    maxFormulaCount: 1_000_000,
    maxFormulaRecursionDepth: 64,
    maxXmlDepth: 128,
    maxRelationshipCount: 100_000,
    maxSharedStringCount: 5_000_000,
    maxStyleCount: 250_000,
    maxEmbeddedObjectCount: 2_000,
    maxDecodedImagePixels: 100_000_000,
    maxFieldLengthBytes: 1024 * 1024,
    maxLineLengthBytes: 8 * 1024 * 1024,
    maxDecodedTextBytes: 512 * 1024 * 1024,
    maxProcessingTimeMs: 120_000,
    maxRenderingTimeMs: 30_000,
    maxCacheBytes: 128 * 1024 * 1024,
    textEncoding: 'utf-8',
    csvDelimiter: '',
    csvHasHeader: false,
    showLineNumbers: false,
    wrapText: true,
    textScale: 1,
    initialPage: 1,
    initialWorksheet: 0,
    initialSlide: 1,
    initialZoom: 1,
    pdfDisplayMode: 'continuous',
  });
});

test('publishes the complete first-release format allowlist', () => {
  assert.deepEqual(SUPPORTED_FORMATS, [
    'pdf',
    'doc',
    'docx',
    'rtf',
    'odt',
    'txt',
    'markdown',
    'xls',
    'xlsx',
    'ods',
    'csv',
    'tsv',
    'ppt',
    'pptx',
    'pps',
    'ppsx',
    'odp',
  ]);
});
