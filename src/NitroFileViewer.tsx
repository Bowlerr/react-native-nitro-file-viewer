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
  ZoomChangeEvent,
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
  onZoomChange?: (event: ZoomChangeEvent) => void;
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

function useWrappedEvent<T>(
  handler: ((event: T) => void) | undefined,
  registration?: { active: boolean }
) {
  const committedHandler = useRef(handler);
  const hasHandler = handler != null;

  useLayoutEffect(() => {
    committedHandler.current = handler;
  }, [handler]);

  return useMemo(
    () =>
      hasHandler
        ? wrapEvent((event: T) => {
            if (registration !== undefined && !registration.active) return;
            committedHandler.current?.(event);
          })
        : undefined,
    [hasHandler, registration]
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
    onZoomChange,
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
  // Retire already-queued untagged callbacks with their source registration,
  // including unmount and A -> B -> A. This is not a native load-generation
  // receipt: a same-source reload still needs originating native provenance.
  type ZoomOwner = {
    sessionId?: string;
    ready: boolean;
    pending?: ZoomChangeEvent;
  };
  const zoomSession = useRef<ZoomOwner>({ ready: false });
  const zoomLoadSequence = useRef(0);
  const sourceEvents = useMemo(
    () => ({
      active: true,
      source: nativeSource,
      zoomLoadSequenceAtRender: zoomLoadSequence.current,
    }),
    [nativeSource]
  );
  useLayoutEffect(() => {
    sourceEvents.active = true;
    // A native child may have delivered setup in its earlier layout effect.
    // Only retire the old owner if this commit received no new setup. This
    // preserves early child events while tagged lifecycle callbacks stay stable.
    if (zoomLoadSequence.current === sourceEvents.zoomLoadSequenceAtRender) {
      zoomSession.current = { ready: false };
    }
    return () => {
      sourceEvents.active = false;
    };
  }, [sourceEvents]);
  const nativeOnLoadStart = useWrappedEvent((event: LoadStartEvent) => {
    zoomLoadSequence.current++;
    zoomSession.current = { sessionId: event.sessionId, ready: false };
    onLoadStart?.(event);
  });
  const nativeOnProgress = useWrappedEvent(onProgress);
  const nativeOnPasswordRequired = useWrappedEvent(onPasswordRequired);
  const nativeOnPasswordRejected = useWrappedEvent(onPasswordRejected);
  const nativeOnReady = useWrappedEvent((event: ReadyEvent) => {
    const owner = zoomSession.current;
    if (owner.sessionId === event.sessionId) owner.ready = true;
    onReady?.(event);
    if (zoomSession.current === owner && owner.ready && owner.pending) {
      const pending = owner.pending;
      owner.pending = undefined;
      onZoomChange?.(pending);
    }
  });
  const nativeOnPageChange = useWrappedEvent(onPageChange, sourceEvents);
  const nativeOnWorksheetChange = useWrappedEvent(
    onWorksheetChange,
    sourceEvents
  );
  const nativeOnSlideChange = useWrappedEvent(onSlideChange, sourceEvents);
  const nativeOnCellSelect = useWrappedEvent(onCellSelect, sourceEvents);
  const nativeOnLinkPress = useWrappedEvent(onLinkPress, sourceEvents);
  const nativeOnSearchResult = useWrappedEvent(onSearchResult, sourceEvents);
  const nativeOnZoomChange = useWrappedEvent((event: ZoomChangeEvent) => {
    const owner = zoomSession.current;
    if (owner.sessionId !== event.sessionId) return;
    if (!owner.ready) {
      owner.pending = event;
      return;
    }
    onZoomChange?.(event);
  }, sourceEvents);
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
      zoomIn: () => nativeRef.current?.zoomIn(),
      zoomOut: () => nativeRef.current?.zoomOut(),
      resetZoom: () => nativeRef.current?.resetZoom(),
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
      cancel: () => {
        zoomSession.current = { ready: false };
        nativeRef.current?.cancel();
      },
      reload: () => {
        zoomSession.current = { ready: false };
        nativeRef.current?.reload();
      },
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
      onZoomChange={nativeOnZoomChange}
      onError={nativeOnError}
    />
  );
});

NitroFileViewer.displayName = 'NitroFileViewer';
