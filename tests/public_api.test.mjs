import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import ts from 'typescript';

const projectRoot = dirname(dirname(fileURLToPath(import.meta.url)));

function getPublicModule() {
  const entrypoint = join(projectRoot, 'src', 'index.tsx');
  const program = ts.createProgram([entrypoint], {
    jsx: ts.JsxEmit.ReactJSX,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    skipLibCheck: true,
    strict: true,
    target: ts.ScriptTarget.ESNext,
  });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(entrypoint);
  assert.ok(source, 'TypeScript did not load the public entrypoint');
  const moduleSymbol = checker.getSymbolAtLocation(source);
  assert.ok(moduleSymbol, 'TypeScript did not resolve the public module');
  const exports = checker.getExportsOfModule(moduleSymbol);
  return { checker, exports };
}

function resolveExport(checker, exports, name) {
  const exported = exports.find((symbol) => symbol.getName() === name);
  assert.ok(exported, `missing public export: ${name}`);
  return exported.flags & ts.SymbolFlags.Alias
    ? checker.getAliasedSymbol(exported)
    : exported;
}

function publicPropertyNames(checker, exports, name) {
  const symbol = resolveExport(checker, exports, name);
  return checker
    .getPropertiesOfType(checker.getDeclaredTypeOfSymbol(symbol))
    .map((property) => property.getName())
    .sort();
}

function stringLiteralUnion(checker, exports, name) {
  const symbol = resolveExport(checker, exports, name);
  const declaration = symbol.declarations?.find(ts.isTypeAliasDeclaration);
  assert.ok(declaration, `${name} is not a type alias`);
  assert.ok(ts.isUnionTypeNode(declaration.type), `${name} is not a union`);
  return declaration.type.types.map((member) => {
    assert.ok(
      ts.isLiteralTypeNode(member) && ts.isStringLiteral(member.literal),
      `${name} contains a non-string member`
    );
    return member.literal.text;
  });
}

test('freezes the intentional public TypeScript export surface', () => {
  const publicModule = getPublicModule();
  const exports = publicModule.exports.map((symbol) => symbol.getName()).sort();

  assert.deepEqual(exports, [
    'CellSelectEvent',
    'DEFAULT_VIEWER_OPTIONS',
    'FileViewerSource',
    'LinkPressEvent',
    'LoadStartEvent',
    'LoadingStage',
    'NativeFileViewerSource',
    'NitroFileViewer',
    'NitroFileViewerComponentProps',
    'NitroFileViewerRef',
    'PageChangeEvent',
    'PasswordPromptMode',
    'PasswordRequestReason',
    'PasswordRequiredEvent',
    'PdfDisplayMode',
    'ProgressEvent',
    'ReadyEvent',
    'ResolvedFormat',
    'SUPPORTED_FORMATS',
    'SearchResultEvent',
    'SearchScope',
    'SlideChangeEvent',
    'SupportedFormat',
    'TextEncoding',
    'ViewerCapabilities',
    'ViewerErrorCode',
    'ViewerErrorEvent',
    'ViewerMetadata',
    'ViewerOptions',
    'ViewerTheme',
    'WorksheetChangeEvent',
    'ZoomChangeEvent',
    'normalizeOptions',
    'normalizeSource',
  ]);
});

test('freezes public options, metadata, capabilities, controls, and errors', () => {
  const { checker, exports } = getPublicModule();

  assert.deepEqual(publicPropertyNames(checker, exports, 'ViewerOptions'), [
    'allowCopy',
    'allowExternalLinks',
    'csvDelimiter',
    'csvHasHeader',
    'initialPage',
    'initialSlide',
    'initialWorksheet',
    'initialZoom',
    'maxCacheBytes',
    'maxColumnCount',
    'maxDecodedImagePixels',
    'maxDecodedTextBytes',
    'maxDecompressedSizeBytes',
    'maxEmbeddedObjectCount',
    'maxFieldLengthBytes',
    'maxFileSizeBytes',
    'maxFormulaCount',
    'maxFormulaRecursionDepth',
    'maxLineLengthBytes',
    'maxPageCount',
    'maxPopulatedCells',
    'maxProcessingTimeMs',
    'maxRelationshipCount',
    'maxRenderingTimeMs',
    'maxRowCount',
    'maxSharedStringCount',
    'maxSlideCount',
    'maxStyleCount',
    'maxWorksheetCount',
    'maxXmlDepth',
    'maximumPasswordAttemptsPerSession',
    'passwordPrompt',
    'pdfDisplayMode',
    'showLineNumbers',
    'textEncoding',
    'textScale',
    'theme',
    'wrapText',
  ]);
  assert.deepEqual(publicPropertyNames(checker, exports, 'ViewerMetadata'), [
    'author',
    'displayName',
    'fileSizeBytes',
    'format',
    'isEncrypted',
    'mimeType',
    'pageCount',
    'slideCount',
    'title',
    'worksheetCount',
  ]);
  assert.deepEqual(
    publicPropertyNames(checker, exports, 'ViewerCapabilities'),
    [
      'copyingPermitted',
      'encrypted',
      'encryptionSupported',
      'paginated',
      'passwordRequired',
      'searchable',
      'selectable',
      'supportsAnimations',
      'supportsCellSelection',
      'supportsCharts',
      'supportsSlides',
      'supportsSpeakerNotes',
      'supportsTextReflow',
      'supportsThumbnails',
      'supportsWorksheets',
      'supportsPresentationMode',
      'zoomable',
    ].sort()
  );
  assert.deepEqual(publicPropertyNames(checker, exports, 'NitroFileViewerRef'), [
    'cancel',
    'cancelPasswordRequest',
    'clearSearch',
    'clearTemporaryData',
    'enterPresentationMode',
    'exitPresentationMode',
    'getCapabilities',
    'getMetadata',
    'goToCell',
    'goToPage',
    'goToRange',
    'goToSlide',
    'goToWorksheet',
    'nextSearchResult',
    'nextSlide',
    'previousSearchResult',
    'previousSlide',
    'providePassword',
    'reload',
    'resetZoom',
    'retryPasswordPrompt',
    'search',
    'setZoom',
    'zoomIn',
    'zoomOut',
  ]);
  assert.deepEqual(stringLiteralUnion(checker, exports, 'ViewerErrorCode'), [
    'FILE_NOT_FOUND',
    'FILE_ACCESS_DENIED',
    'INVALID_SOURCE',
    'UNSUPPORTED_FORMAT',
    'CORRUPTED_DOCUMENT',
    'PASSWORD_REQUIRED',
    'PASSWORD_REJECTED',
    'PASSWORD_ENTRY_CANCELLED',
    'ENCRYPTED_DOCUMENT_UNSUPPORTED',
    'UNSUPPORTED_ENCRYPTION_ALGORITHM',
    'DECRYPTION_FAILED',
    'DOCUMENT_PERMISSION_RESTRICTED',
    'SECURITY_LIMIT_EXCEEDED',
    'PARSING_TIMEOUT',
    'OUT_OF_MEMORY',
    'CANCELLED',
    'RENDERING_FAILED',
    'WORKSHEET_NOT_FOUND',
    'CELL_LIMIT_EXCEEDED',
    'UNSUPPORTED_WORKBOOK_FEATURE',
    'SLIDE_NOT_FOUND',
    'SLIDE_LIMIT_EXCEEDED',
    'UNSUPPORTED_PRESENTATION_FEATURE',
  ]);
});
