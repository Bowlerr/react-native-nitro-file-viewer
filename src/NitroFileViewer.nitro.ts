import type {
  HybridView,
  HybridViewMethods,
  HybridViewProps,
} from 'react-native-nitro-modules';

export type SupportedFormat =
  | 'auto'
  | 'pdf'
  | 'doc'
  | 'docx'
  | 'rtf'
  | 'odt'
  | 'txt'
  | 'markdown'
  | 'xls'
  | 'xlsx'
  | 'ods'
  | 'csv'
  | 'tsv'
  | 'ppt'
  | 'pptx'
  | 'pps'
  | 'ppsx'
  | 'odp';

export type ResolvedFormat = Exclude<SupportedFormat, 'auto'>;
export type ViewerTheme = 'system' | 'light' | 'dark';
export type PdfDisplayMode = 'continuous' | 'single-page';
export type PasswordPromptMode = 'native' | 'host';
export type TextEncoding =
  'utf-8' | 'utf-16le' | 'utf-16be' | 'windows-1252' | 'iso-8859-1';
export type SearchScope = 'document' | 'worksheet' | 'workbook' | 'slides';
export type PasswordRequestReason = 'PASSWORD_REQUIRED' | 'PASSWORD_REJECTED';
export type LoadingStage =
  | 'validating'
  | 'copying'
  | 'detecting-format'
  | 'decrypting'
  | 'parsing'
  | 'laying-out'
  | 'rendering'
  | 'ready';

export type ViewerErrorCode =
  | 'FILE_NOT_FOUND'
  | 'FILE_ACCESS_DENIED'
  | 'INVALID_SOURCE'
  | 'UNSUPPORTED_FORMAT'
  | 'CORRUPTED_DOCUMENT'
  | 'PASSWORD_REQUIRED'
  | 'PASSWORD_REJECTED'
  | 'PASSWORD_ENTRY_CANCELLED'
  | 'ENCRYPTED_DOCUMENT_UNSUPPORTED'
  | 'UNSUPPORTED_ENCRYPTION_ALGORITHM'
  | 'DECRYPTION_FAILED'
  | 'DOCUMENT_PERMISSION_RESTRICTED'
  | 'SECURITY_LIMIT_EXCEEDED'
  | 'PARSING_TIMEOUT'
  | 'OUT_OF_MEMORY'
  | 'CANCELLED'
  | 'RENDERING_FAILED'
  | 'WORKSHEET_NOT_FOUND'
  | 'CELL_LIMIT_EXCEEDED'
  | 'UNSUPPORTED_WORKBOOK_FEATURE'
  | 'SLIDE_NOT_FOUND'
  | 'SLIDE_LIMIT_EXCEEDED'
  | 'UNSUPPORTED_PRESENTATION_FEATURE';

export interface NativeFileViewerSource {
  uri: string;
  type: SupportedFormat;
  displayName: string;
  mimeType: string;
}

export interface ViewerOptions {
  theme: ViewerTheme;
  passwordPrompt: PasswordPromptMode;
  allowCopy: boolean;
  allowExternalLinks: boolean;
  maximumPasswordAttemptsPerSession: number;
  maxFileSizeBytes: number;
  maxDecompressedSizeBytes: number;
  maxPageCount: number;
  maxWorksheetCount: number;
  maxSlideCount: number;
  maxRowCount: number;
  maxColumnCount: number;
  maxPopulatedCells: number;
  maxFormulaCount: number;
  maxFormulaRecursionDepth: number;
  maxXmlDepth: number;
  maxRelationshipCount: number;
  maxSharedStringCount: number;
  maxStyleCount: number;
  maxEmbeddedObjectCount: number;
  maxDecodedImagePixels: number;
  maxFieldLengthBytes: number;
  maxLineLengthBytes: number;
  maxDecodedTextBytes: number;
  maxProcessingTimeMs: number;
  maxRenderingTimeMs: number;
  maxCacheBytes: number;
  textEncoding: TextEncoding;
  csvDelimiter: string;
  csvHasHeader: boolean;
  showLineNumbers: boolean;
  wrapText: boolean;
  textScale: number;
  initialPage: number;
  initialWorksheet: number;
  initialSlide: number;
  initialZoom: number;
  pdfDisplayMode: PdfDisplayMode;
}

export interface ViewerMetadata {
  format: ResolvedFormat;
  displayName: string;
  mimeType: string;
  fileSizeBytes: number;
  title: string;
  author: string;
  pageCount: number;
  worksheetCount: number;
  slideCount: number;
  isEncrypted: boolean;
}

export interface ViewerCapabilities {
  paginated: boolean;
  searchable: boolean;
  selectable: boolean;
  zoomable: boolean;
  encrypted: boolean;
  passwordRequired: boolean;
  encryptionSupported: boolean;
  copyingPermitted: boolean;
  supportsThumbnails: boolean;
  supportsTextReflow: boolean;
  supportsWorksheets: boolean;
  supportsCellSelection: boolean;
  supportsCharts: boolean;
  supportsSlides: boolean;
  supportsSpeakerNotes: boolean;
  supportsPresentationMode: boolean;
  supportsAnimations: boolean;
}

export interface LoadStartEvent {
  sessionId: string;
  requestedFormat: SupportedFormat;
}

export interface ProgressEvent {
  sessionId: string;
  stage: LoadingStage;
  progress: number;
}

export interface PasswordRequiredEvent {
  requestId: string;
  format: ResolvedFormat;
  attempt: number;
  reason: PasswordRequestReason;
}

export interface ReadyEvent {
  sessionId: string;
  metadata: ViewerMetadata;
  capabilities: ViewerCapabilities;
}

export interface ViewerErrorEvent {
  sessionId: string;
  code: ViewerErrorCode;
  message: string;
  recoverable: boolean;
}

export interface PageChangeEvent {
  page: number;
  pageCount: number;
}

export interface WorksheetChangeEvent {
  index: number;
  name: string;
  worksheetCount: number;
}

export interface SlideChangeEvent {
  slide: number;
  slideCount: number;
}

export interface CellSelectEvent {
  worksheet: string;
  reference: string;
  displayValue: string;
  formula: string;
}

export interface LinkPressEvent {
  uri: string;
  external: boolean;
}

export interface SearchResultEvent {
  query: string;
  current: number;
  total: number;
}

export interface ZoomChangeEvent {
  sessionId: string;
  scale: number;
  minimum: number;
  maximum: number;
  canZoomOut: boolean;
  canZoomIn: boolean;
  /** Whether resetZoom fits the viewport instead of restoring reading scale. */
  resetsToFit: boolean;
}

export interface NitroFileViewerProps extends HybridViewProps {
  source: NativeFileViewerSource;
  options: ViewerOptions;
  onLoadStart?: (event: LoadStartEvent) => void;
  onProgress?: (event: ProgressEvent) => void;
  onPasswordRequired?: (event: PasswordRequiredEvent) => void;
  onPasswordRejected?: (event: PasswordRequiredEvent) => void;
  onReady?: (event: ReadyEvent) => void;
  onPageChange?: (event: PageChangeEvent) => void;
  onWorksheetChange?: (event: WorksheetChangeEvent) => void;
  onSlideChange?: (event: SlideChangeEvent) => void;
  onCellSelect?: (event: CellSelectEvent) => void;
  onLinkPress?: (event: LinkPressEvent) => void;
  onSearchResult?: (event: SearchResultEvent) => void;
  onZoomChange?: (event: ZoomChangeEvent) => void;
  onError?: (event: ViewerErrorEvent) => void;
}

export interface NitroFileViewerMethods extends HybridViewMethods {
  search(query: string, scope: SearchScope): void;
  clearSearch(): void;
  nextSearchResult(): void;
  previousSearchResult(): void;
  goToPage(page: number): void;
  goToWorksheet(indexOrName: string): void;
  goToCell(cellReference: string): void;
  goToRange(rangeReference: string): void;
  goToSlide(slide: number): void;
  nextSlide(): void;
  previousSlide(): void;
  enterPresentationMode(): void;
  exitPresentationMode(): void;
  setZoom(scale: number): void;
  zoomIn(): void;
  zoomOut(): void;
  resetZoom(): void;
  getMetadata(): ViewerMetadata;
  getCapabilities(): ViewerCapabilities;
  providePassword(requestId: string, password: string): void;
  cancelPasswordRequest(requestId: string): void;
  retryPasswordPrompt(): void;
  cancel(): void;
  reload(): void;
  clearTemporaryData(): void;
}

export type NitroFileViewer = HybridView<
  NitroFileViewerProps,
  NitroFileViewerMethods
>;
