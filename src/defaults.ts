import type {
  NativeFileViewerSource,
  ResolvedFormat,
  ViewerCapabilities,
  ViewerMetadata,
  ViewerOptions,
} from './NitroFileViewer.nitro';

export const MAX_SOURCE_URI_LENGTH_UTF16 = 16_384;
export const MAX_DISPLAY_NAME_LENGTH_UTF16 = 4_096;
export const MAX_MIME_TYPE_LENGTH_UTF16 = 256;
export const MAX_PASSWORD_LENGTH_UTF16 = 4_096;
export const MAX_SEARCH_QUERY_LENGTH_UTF16 = 8_192;
export const MAX_WORKSHEET_TARGET_LENGTH_UTF16 = 4_096;
export const MAX_CELL_REFERENCE_LENGTH_UTF16 = 256;
export const MAX_PASSWORD_REQUEST_ID_LENGTH_UTF16 = 128;
const MAX_NATIVE_INTEGER = 2_147_483_647;

export const DEFAULT_VIEWER_OPTIONS: Readonly<ViewerOptions> = {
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
};

export const EMPTY_METADATA: Readonly<ViewerMetadata> = {
  format: 'txt',
  displayName: '',
  mimeType: '',
  fileSizeBytes: 0,
  title: '',
  author: '',
  pageCount: 0,
  worksheetCount: 0,
  slideCount: 0,
  isEncrypted: false,
};

export const EMPTY_CAPABILITIES: Readonly<ViewerCapabilities> = {
  paginated: false,
  searchable: false,
  selectable: false,
  zoomable: false,
  encrypted: false,
  passwordRequired: false,
  encryptionSupported: false,
  copyingPermitted: false,
  supportsThumbnails: false,
  supportsTextReflow: false,
  supportsWorksheets: false,
  supportsCellSelection: false,
  supportsCharts: false,
  supportsSlides: false,
  supportsSpeakerNotes: false,
  supportsPresentationMode: false,
  supportsAnimations: false,
};

export const SUPPORTED_FORMATS: readonly ResolvedFormat[] = [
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
] as const;

export function normalizeSource(
  source: Readonly<{
    uri: string;
    type?: NativeFileViewerSource['type'];
    displayName?: string;
    mimeType?: string;
  }>
): NativeFileViewerSource {
  const uri = source.uri.trim();
  if (uri.length === 0) {
    throw new Error('NitroFileViewer source.uri must not be empty.');
  }
  if (uri.length > MAX_SOURCE_URI_LENGTH_UTF16) {
    throw new Error('NitroFileViewer source.uri exceeds the supported length.');
  }
  if (uri.includes('\0')) {
    throw new Error('NitroFileViewer source.uri must not contain NUL bytes.');
  }

  if (/^https?:\/\//i.test(uri)) {
    throw new Error(
      'NitroFileViewer only accepts local files; HTTP and HTTPS sources are forbidden.'
    );
  }

  const hasScheme = /^[a-z][a-z\d+.-]*:/i.test(uri);
  if (hasScheme && !/^(file|content):/i.test(uri)) {
    throw new Error(
      'NitroFileViewer does not support the supplied URI scheme.'
    );
  }

  const type = source.type ?? 'auto';
  if (type !== 'auto' && !SUPPORTED_FORMATS.includes(type)) {
    throw new Error(`NitroFileViewer source.type "${type}" is unsupported.`);
  }

  return {
    uri,
    type,
    displayName: normalizeSourceHint(
      'displayName',
      source.displayName,
      MAX_DISPLAY_NAME_LENGTH_UTF16
    ),
    mimeType: normalizeSourceHint(
      'mimeType',
      source.mimeType,
      MAX_MIME_TYPE_LENGTH_UTF16
    ),
  };
}

export function validatePasswordInput(password: string): void {
  if (password.length > MAX_PASSWORD_LENGTH_UTF16) {
    throw new Error('NitroFileViewer password exceeds the supported length.');
  }
}

export function validateSearchInput(query: string): void {
  validateImperativeString(
    'search query',
    query,
    MAX_SEARCH_QUERY_LENGTH_UTF16,
    true
  );
}

export function validateWorksheetTarget(value: number | string): string {
  if (typeof value === 'number') {
    if (
      !Number.isSafeInteger(value) ||
      value < 0 ||
      value > MAX_NATIVE_INTEGER
    ) {
      throw new Error(
        'NitroFileViewer worksheet index must be a non-negative integer.'
      );
    }
    return String(value);
  }
  validateImperativeString(
    'worksheet target',
    value,
    MAX_WORKSHEET_TARGET_LENGTH_UTF16,
    false
  );
  return value;
}

export function validateCellReference(
  name: 'cell reference' | 'range reference',
  value: string
): void {
  validateImperativeString(name, value, MAX_CELL_REFERENCE_LENGTH_UTF16, false);
}

export function validateOneBasedPosition(
  name: 'page' | 'slide',
  value: number
): void {
  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_NATIVE_INTEGER) {
    throw new Error(`NitroFileViewer ${name} must be a positive integer.`);
  }
}

export function validateZoomInput(scale: number): void {
  if (!Number.isFinite(scale) || scale < 0.1 || scale > 16) {
    throw new Error('NitroFileViewer zoom must be between 0.1 and 16.');
  }
}

export function validatePasswordRequestId(requestId: string): void {
  validateImperativeString(
    'password request ID',
    requestId,
    MAX_PASSWORD_REQUEST_ID_LENGTH_UTF16,
    false
  );
}

function normalizeSourceHint(
  name: 'displayName' | 'mimeType',
  value: string | undefined,
  maximumLength: number
): string {
  const hint = value ?? '';
  if (hint.includes('\0')) {
    throw new Error(
      `NitroFileViewer source.${name} must not contain NUL bytes.`
    );
  }
  if (hint.length > maximumLength) {
    throw new Error(
      `NitroFileViewer source.${name} exceeds the supported length.`
    );
  }
  return hint;
}

function validateImperativeString(
  name: string,
  value: string,
  maximumLength: number,
  allowEmpty: boolean
): void {
  if (!allowEmpty && value.length === 0) {
    throw new Error(`NitroFileViewer ${name} must not be empty.`);
  }
  if (value.includes('\0')) {
    throw new Error(`NitroFileViewer ${name} must not contain NUL bytes.`);
  }
  if (value.length > maximumLength) {
    throw new Error(`NitroFileViewer ${name} exceeds the supported length.`);
  }
}

export function normalizeOptions(
  options: Partial<ViewerOptions> | undefined
): ViewerOptions {
  const provided = { ...options };
  for (const key of Object.keys(provided) as (keyof ViewerOptions)[]) {
    if (provided[key] === undefined) delete provided[key];
  }
  const value = { ...DEFAULT_VIEWER_OPTIONS, ...provided };
  const countKeys = [
    'maximumPasswordAttemptsPerSession',
    'maxPageCount',
    'maxWorksheetCount',
    'maxSlideCount',
    'maxRowCount',
    'maxColumnCount',
    'maxPopulatedCells',
    'maxFormulaCount',
    'maxFormulaRecursionDepth',
    'maxXmlDepth',
    'maxRelationshipCount',
    'maxSharedStringCount',
    'maxStyleCount',
    'maxEmbeddedObjectCount',
    'maxDecodedImagePixels',
  ] as const;
  const byteAndTimeKeys = [
    'maxFileSizeBytes',
    'maxDecompressedSizeBytes',
    'maxFieldLengthBytes',
    'maxLineLengthBytes',
    'maxDecodedTextBytes',
    'maxProcessingTimeMs',
    'maxRenderingTimeMs',
    'maxCacheBytes',
  ] as const;

  for (const key of countKeys) {
    assertIntegerInRange(key, value[key], 1, 2_147_483_647);
  }
  for (const key of byteAndTimeKeys) {
    assertIntegerInRange(key, value[key], 1, Number.MAX_SAFE_INTEGER);
  }

  assertIntegerInRange('initialPage', value.initialPage, 1, value.maxPageCount);
  assertIntegerInRange(
    'initialWorksheet',
    value.initialWorksheet,
    0,
    value.maxWorksheetCount - 1
  );
  assertIntegerInRange(
    'initialSlide',
    value.initialSlide,
    1,
    value.maxSlideCount
  );
  assertNumberInRange('initialZoom', value.initialZoom, 0.1, 16);
  assertNumberInRange('textScale', value.textScale, 0.5, 4);

  if (!['system', 'light', 'dark'].includes(value.theme)) {
    throw new Error('NitroFileViewer options.theme is invalid.');
  }
  if (!['native', 'host'].includes(value.passwordPrompt)) {
    throw new Error('NitroFileViewer options.passwordPrompt is invalid.');
  }
  if (!['continuous', 'single-page'].includes(value.pdfDisplayMode)) {
    throw new Error('NitroFileViewer options.pdfDisplayMode is invalid.');
  }
  if (
    !['utf-8', 'utf-16le', 'utf-16be', 'windows-1252', 'iso-8859-1'].includes(
      value.textEncoding
    )
  ) {
    throw new Error('NitroFileViewer options.textEncoding is invalid.');
  }
  if (value.csvDelimiter.length > 1 || /[\r\n\0]/u.test(value.csvDelimiter)) {
    throw new Error(
      'NitroFileViewer options.csvDelimiter must be empty or one non-line-break character.'
    );
  }
  for (const key of [
    'allowCopy',
    'allowExternalLinks',
    'csvHasHeader',
    'showLineNumbers',
    'wrapText',
  ] as const) {
    if (typeof value[key] !== 'boolean') {
      throw new Error(`NitroFileViewer options.${key} must be a boolean.`);
    }
  }

  return value;
}

function assertIntegerInRange(
  name: string,
  value: number,
  minimum: number,
  maximum: number
) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new Error(
      `NitroFileViewer options.${name} must be an integer between ${minimum} and ${maximum}.`
    );
  }
}

function assertNumberInRange(
  name: string,
  value: number,
  minimum: number,
  maximum: number
) {
  if (!Number.isFinite(value) || value < minimum || value > maximum) {
    throw new Error(
      `NitroFileViewer options.${name} must be between ${minimum} and ${maximum}.`
    );
  }
}
