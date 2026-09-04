import {
  forwardRef,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
} from 'react';
import type { ViewProps } from 'react-native';
import {
  callback,
  type HybridRef,
  type NitroViewWrappedCallback,
} from 'react-native-nitro-modules';

import type {
  CellSelectEvent,
  LinkPressEvent,
  LoadStartEvent,
  NitroFileViewerMethods,
  NitroFileViewerProps as NativeProps,
  PageChangeEvent,
  PasswordRequiredEvent,
  ProgressEvent,
  ReadyEvent,
  SearchResultEvent,
  SearchScope,
  SlideChangeEvent,
  SupportedFormat,
  ViewerErrorEvent,
  ViewerOptions,
  WorksheetChangeEvent,
} from './NitroFileViewer.nitro';
import {
  normalizeOptions,
  normalizeSource,
  validateCellReference,
  validateOneBasedPosition,
  validatePasswordInput,
  validatePasswordRequestId,
  validateSearchInput,
  validateWorksheetTarget,
  validateZoomInput,
} from './defaults';
import { NitroFileViewerView } from './NitroFileViewerView';

export interface FileViewerSource {
  uri: string;
  type?: SupportedFormat;
  displayName?: string;
  mimeType?: string;
}

export interface NitroFileViewerComponentProps extends ViewProps {
  source: FileViewerSource;
  options?: Partial<ViewerOptions>;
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
  onError?: (event: ViewerErrorEvent) => void;
}

export type NitroFileViewerRef = Omit<
  NitroFileViewerMethods,
  'search' | 'goToWorksheet'
> & {
  search(query: string, scope?: SearchScope): void;
  goToWorksheet(indexOrName: number | string): void;
};
type NativeRef = HybridRef<NativeProps, NitroFileViewerMethods>;

function wrapEvent<T>(handler: ((event: T) => void) | undefined) {
  return handler == null
    ? undefined
    : (callback(handler) as NitroViewWrappedCallback<(event: T) => void>);
}

function useWrappedEvent<T>(handler: ((event: T) => void) | undefined) {
  const committedHandler = useRef(handler);
  const hasHandler = handler != null;

  useLayoutEffect(() => {
    committedHandler.current = handler;
  }, [handler]);

  return useMemo(
    () =>
      hasHandler
        ? wrapEvent((event: T) => committedHandler.current?.(event))
        : undefined,
    [hasHandler]
  );
}

function useStableNormalizedOptions(
  options: Partial<ViewerOptions> | undefined
): ViewerOptions {
  const {
    theme,
    passwordPrompt,
    allowCopy,
    allowExternalLinks,
    maximumPasswordAttemptsPerSession,
    maxFileSizeBytes,
    maxDecompressedSizeBytes,
    maxPageCount,
    maxWorksheetCount,
    maxSlideCount,
    maxRowCount,
    maxColumnCount,
    maxPopulatedCells,
    maxFormulaCount,
    maxFormulaRecursionDepth,
    maxXmlDepth,
    maxRelationshipCount,
    maxSharedStringCount,
    maxStyleCount,
    maxEmbeddedObjectCount,
    maxDecodedImagePixels,
    maxFieldLengthBytes,
    maxLineLengthBytes,
    maxDecodedTextBytes,
    maxProcessingTimeMs,
    maxRenderingTimeMs,
    maxCacheBytes,
    textEncoding,
    csvDelimiter,
    csvHasHeader,
    showLineNumbers,
    wrapText,
    textScale,
    initialPage,
    initialWorksheet,
    initialSlide,
    initialZoom,
    pdfDisplayMode,
  } = normalizeOptions(options);

  return useMemo(
    () => ({
      theme,
      passwordPrompt,
      allowCopy,
      allowExternalLinks,
      maximumPasswordAttemptsPerSession,
      maxFileSizeBytes,
      maxDecompressedSizeBytes,
      maxPageCount,
      maxWorksheetCount,
      maxSlideCount,
      maxRowCount,
      maxColumnCount,
      maxPopulatedCells,
      maxFormulaCount,
      maxFormulaRecursionDepth,
      maxXmlDepth,
      maxRelationshipCount,
      maxSharedStringCount,
      maxStyleCount,
      maxEmbeddedObjectCount,
      maxDecodedImagePixels,
      maxFieldLengthBytes,
      maxLineLengthBytes,
      maxDecodedTextBytes,
      maxProcessingTimeMs,
      maxRenderingTimeMs,
      maxCacheBytes,
      textEncoding,
      csvDelimiter,
      csvHasHeader,
      showLineNumbers,
      wrapText,
      textScale,
      initialPage,
      initialWorksheet,
      initialSlide,
      initialZoom,
      pdfDisplayMode,
    }),
    [
      theme,
      passwordPrompt,
      allowCopy,
      allowExternalLinks,
      maximumPasswordAttemptsPerSession,
      maxFileSizeBytes,
      maxDecompressedSizeBytes,
      maxPageCount,
      maxWorksheetCount,
      maxSlideCount,
      maxRowCount,
      maxColumnCount,
      maxPopulatedCells,
      maxFormulaCount,
      maxFormulaRecursionDepth,
      maxXmlDepth,
      maxRelationshipCount,
      maxSharedStringCount,
      maxStyleCount,
      maxEmbeddedObjectCount,
      maxDecodedImagePixels,
      maxFieldLengthBytes,
      maxLineLengthBytes,
      maxDecodedTextBytes,
      maxProcessingTimeMs,
      maxRenderingTimeMs,
      maxCacheBytes,
      textEncoding,
      csvDelimiter,
      csvHasHeader,
      showLineNumbers,
      wrapText,
      textScale,
      initialPage,
      initialWorksheet,
      initialSlide,
      initialZoom,
      pdfDisplayMode,
    ]
  );
}

export const NitroFileViewer = forwardRef<
  NitroFileViewerRef,
  NitroFileViewerComponentProps
>(function NitroFileViewerComponent(
  {
    source,
    options,
    onLoadStart,
    onProgress,
    onPasswordRequired,
    onPasswordRejected,
    onReady,
    onPageChange,
    onWorksheetChange,
    onSlideChange,
    onCellSelect,
    onLinkPress,
    onSearchResult,
    onError,
    ...viewProps
  },
  forwardedRef
) {
  const nativeRef = useRef<NativeRef | null>(null);
  const sourceUri = source.uri;
  const sourceType = source.type;
  const sourceDisplayName = source.displayName;
  const sourceMimeType = source.mimeType;
  const nativeSource = useMemo(
    () =>
      normalizeSource({
        uri: sourceUri,
        type: sourceType,
        displayName: sourceDisplayName,
        mimeType: sourceMimeType,
      }),
    [sourceDisplayName, sourceMimeType, sourceType, sourceUri]
  );
  const nativeOptions = useStableNormalizedOptions(options);
  const nativeOnLoadStart = useWrappedEvent(onLoadStart);
  const nativeOnProgress = useWrappedEvent(onProgress);
  const nativeOnPasswordRequired = useWrappedEvent(onPasswordRequired);
  const nativeOnPasswordRejected = useWrappedEvent(onPasswordRejected);
  const nativeOnReady = useWrappedEvent(onReady);
  const nativeOnPageChange = useWrappedEvent(onPageChange);
  const nativeOnWorksheetChange = useWrappedEvent(onWorksheetChange);
  const nativeOnSlideChange = useWrappedEvent(onSlideChange);
  const nativeOnCellSelect = useWrappedEvent(onCellSelect);
  const nativeOnLinkPress = useWrappedEvent(onLinkPress);
  const nativeOnSearchResult = useWrappedEvent(onSearchResult);
  const nativeOnError = useWrappedEvent(onError);

  useImperativeHandle(
    forwardedRef,
    () => ({
      search: (query, scope = 'document') => {
        validateSearchInput(query);
        nativeRef.current?.search(query, scope);
      },
      clearSearch: () => nativeRef.current?.clearSearch(),
      nextSearchResult: () => nativeRef.current?.nextSearchResult(),
      previousSearchResult: () => nativeRef.current?.previousSearchResult(),
      goToPage: (page) => {
        validateOneBasedPosition('page', page);
        nativeRef.current?.goToPage(page);
      },
      goToWorksheet: (value) => {
        nativeRef.current?.goToWorksheet(validateWorksheetTarget(value));
      },
      goToCell: (reference) => {
        validateCellReference('cell reference', reference);
        nativeRef.current?.goToCell(reference);
      },
      goToRange: (reference) => {
        validateCellReference('range reference', reference);
        nativeRef.current?.goToRange(reference);
      },
      goToSlide: (slide) => {
        validateOneBasedPosition('slide', slide);
        nativeRef.current?.goToSlide(slide);
      },
      nextSlide: () => nativeRef.current?.nextSlide(),
      previousSlide: () => nativeRef.current?.previousSlide(),
      enterPresentationMode: () => nativeRef.current?.enterPresentationMode(),
      exitPresentationMode: () => nativeRef.current?.exitPresentationMode(),
      setZoom: (scale) => {
        validateZoomInput(scale);
        nativeRef.current?.setZoom(scale);
      },
      getMetadata: () => {
        if (nativeRef.current == null) {
          throw new Error('NitroFileViewer is not mounted.');
        }
        return nativeRef.current.getMetadata();
      },
      getCapabilities: () => {
        if (nativeRef.current == null) {
          throw new Error('NitroFileViewer is not mounted.');
        }
        return nativeRef.current.getCapabilities();
      },
      providePassword: (requestId, password) => {
        validatePasswordRequestId(requestId);
        validatePasswordInput(password);
        nativeRef.current?.providePassword(requestId, password);
      },
      cancelPasswordRequest: (requestId) => {
        validatePasswordRequestId(requestId);
        nativeRef.current?.cancelPasswordRequest(requestId);
      },
      retryPasswordPrompt: () => nativeRef.current?.retryPasswordPrompt(),
      cancel: () => nativeRef.current?.cancel(),
      reload: () => nativeRef.current?.reload(),
      clearTemporaryData: () => nativeRef.current?.clearTemporaryData(),
    }),
    []
  );

  const hybridRef = useMemo(
    () =>
      callback((instance: NativeRef) => {
        nativeRef.current = instance;
      }),
    []
  );

  return (
    <NitroFileViewerView
      {...viewProps}
      hybridRef={hybridRef}
      source={nativeSource}
      options={nativeOptions}
      onLoadStart={nativeOnLoadStart}
      onProgress={nativeOnProgress}
      onPasswordRequired={nativeOnPasswordRequired}
      onPasswordRejected={nativeOnPasswordRejected}
      onReady={nativeOnReady}
      onPageChange={nativeOnPageChange}
      onWorksheetChange={nativeOnWorksheetChange}
      onSlideChange={nativeOnSlideChange}
      onCellSelect={nativeOnCellSelect}
      onLinkPress={nativeOnLinkPress}
      onSearchResult={nativeOnSearchResult}
      onError={nativeOnError}
    />
  );
});

NitroFileViewer.displayName = 'NitroFileViewer';
