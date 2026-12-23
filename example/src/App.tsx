import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
} from 'react';
import {
  Keyboard,
  Pressable,
  Platform,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  StatusBar,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  NitroFileViewer,
  type NitroFileViewerRef,
  type CellSelectEvent,
  type LoadStartEvent,
  type PageChangeEvent,
  type PdfDisplayMode,
  type PasswordRequiredEvent,
  type ProgressEvent,
  type ReadyEvent,
  type SearchResultEvent,
  type SlideChangeEvent,
  type ViewerCapabilities,
  type ViewerErrorEvent,
  type ViewerMetadata,
  type ViewerTheme,
  type WorksheetChangeEvent,
  type ZoomChangeEvent,
} from 'react-native-nitro-file-viewer';

const EMPTY_URI = '';
const ANDROID_STATUS_BAR_FALLBACK = 48;
const ENABLED_BUTTON_STATE = { disabled: false };
const DISABLED_BUTTON_STATE = { disabled: true };
const PALETTE = {
  background: '#0b1020',
  border: '#334155',
  divider: '#26304a',
  input: '#172033',
  muted: '#94a3b8',
  positive: '#86efac',
  primaryText: '#e2e8f0',
  resultText: '#cbd5e1',
  surface: '#111827',
  toolbarButton: '#1e293b',
  title: '#f8fafc',
} as const;

type ExampleAppProps = {
  benchmarkUri?: string;
  benchmarkRunId?: string;
  benchmarkAction?: 'open-search' | 'cancel';
  benchmarkQuery?: string;
  benchmarkSourceBytes?: number;
  e2eFixtureUriRoot?: string;
  e2eFixtureIntegrityVerified?: boolean;
};

type BenchmarkTiming = {
  loadStartedAt?: number;
  providerStartedAt?: number;
  firstProgressMs?: number;
  preflightMs?: number;
  engineInitMs?: number;
  libreOfficeOpenMs?: number;
  openMs?: number;
  searchStartedAt?: number;
  cancelStartedAt?: number;
};

export default function App({
  benchmarkUri,
  benchmarkRunId,
  benchmarkAction,
  benchmarkQuery,
  benchmarkSourceBytes,
  e2eFixtureUriRoot,
  e2eFixtureIntegrityVerified,
}: ExampleAppProps) {
  const viewerRef = useRef<NitroFileViewerRef>(null);
  const uriInputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const benchmarkTiming = useRef<BenchmarkTiming>({});
  const benchmarkActionTimer = useRef<
    ReturnType<typeof setTimeout> | undefined
  >(undefined);
  const benchmarkActionGeneration = useRef(0);
  const benchmarkIteration = useRef(0);
  const benchmarkMode =
    benchmarkUri !== undefined && benchmarkRunId !== undefined;
  const [benchmarkResult, setBenchmarkResult] = useState(
    benchmarkMode ? 'NFV_BENCHMARK result=starting' : ''
  );
  const [draftUri, setDraftUri] = useState(benchmarkUri ?? EMPTY_URI);
  const draftUriRef = useRef(benchmarkUri ?? EMPTY_URI);
  const [activeUri, setActiveUri] = useState(benchmarkUri ?? EMPTY_URI);
  // Track the last accepted request, including before React commits its state.
  const requestedSourceUriRef = useRef(benchmarkUri ?? EMPTY_URI);
  const [searchQuery, setSearchQuery] = useState('');
  const searchQueryRef = useRef('');
  const [status, setStatus] = useState(
    benchmarkMode
      ? 'Release benchmark starting…'
      : 'Paste an existing local file URI'
  );
  const [capabilities, setCapabilities] = useState<ViewerCapabilities>();
  const [zoom, setZoom] = useState<ZoomChangeEvent>();
  const [metadata, setMetadata] = useState<ViewerMetadata>();
  const [page, setPage] = useState<number>();
  // Preserve the paginated layout during reload without retaining authority
  // from the retired native capabilities or page position.
  const [reloadPaginationVisible, setReloadPaginationVisible] = useState(false);
  const pageNavigationRef = useRef({
    sessionId: undefined as string | undefined,
    page: undefined as number | undefined,
    pageCount: 0,
    ready: false,
    pending: undefined as PageChangeEvent | undefined,
  });
  const [slide, setSlide] = useState(1);
  const [slideCount, setSlideCount] = useState(0);
  const [pdfDisplayMode, setPdfDisplayMode] =
    useState<PdfDisplayMode>('continuous');
  const [viewerTheme, setViewerTheme] = useState<ViewerTheme>('system');
  const [passwordRetryAvailable, setPasswordRetryAvailable] = useState(false);

  const cancelScheduledBenchmarkAction = useCallback(() => {
    benchmarkActionGeneration.current += 1;
    if (benchmarkActionTimer.current !== undefined) {
      clearTimeout(benchmarkActionTimer.current);
      benchmarkActionTimer.current = undefined;
    }
  }, []);
  const scheduleBenchmarkAction = useCallback(
    (action: () => void) => {
      cancelScheduledBenchmarkAction();
      const generation = benchmarkActionGeneration.current;
      benchmarkActionTimer.current = setTimeout(() => {
        benchmarkActionTimer.current = undefined;
        if (benchmarkActionGeneration.current === generation) action();
      }, 0);
    },
    [cancelScheduledBenchmarkAction]
  );
  useEffect(
    () => () => {
      cancelScheduledBenchmarkAction();
    },
    [cancelScheduledBenchmarkAction]
  );

  const resetPageNavigation = useCallback(() => {
    pageNavigationRef.current = {
      sessionId: undefined,
      page: undefined,
      pageCount: 0,
      ready: false,
      pending: undefined,
    };
    setPage(undefined);
  }, []);

  const replaceSource = useCallback(
    (resolvedUri: string) => {
      requestedSourceUriRef.current = resolvedUri;
      cancelScheduledBenchmarkAction();
      setCapabilities(undefined);
      setMetadata(undefined);
      setReloadPaginationVisible(false);
      resetPageNavigation();
      setSlide(1);
      setSlideCount(0);
      setPasswordRetryAvailable(false);
      setActiveUri(resolvedUri);
    },
    [cancelScheduledBenchmarkAction, resetPageNavigation]
  );

  const openDraftUri = useCallback(() => {
    uriInputRef.current?.blur();
    Keyboard.dismiss();
    const requestedUri = draftUriRef.current.trim();
    const resolvedUri = resolveFixtureUri(requestedUri, e2eFixtureUriRoot);
    if (resolvedUri === undefined) {
      setStatus('This fixture URI is only available in an opt-in E2E build.');
      return;
    }
    if (resolvedUri.length === 0) {
      setStatus('Enter a local document URI');
      return;
    }
    if (resolvedUri === requestedSourceUriRef.current) {
      setStatus('Same source retained');
      return;
    }
    replaceSource(resolvedUri);
  }, [e2eFixtureUriRoot, replaceSource]);

  const closeFixture = useCallback(() => {
    replaceSource(EMPTY_URI);
    draftUriRef.current = EMPTY_URI;
    setDraftUri(EMPTY_URI);
    searchQueryRef.current = '';
    setSearchQuery('');
    setZoom(undefined);
    setStatus('No document open');
  }, [replaceSource]);

  const handleDraftUriChange = useCallback((uri: string) => {
    draftUriRef.current = uri;
    setDraftUri(uri);
  }, []);

  const searchDocument = useCallback(() => {
    Keyboard.dismiss();
    const scope = capabilities?.supportsWorksheets
      ? 'workbook'
      : capabilities?.supportsSlides
        ? 'slides'
        : 'document';
    viewerRef.current?.search(searchQueryRef.current, scope);
  }, [capabilities?.supportsSlides, capabilities?.supportsWorksheets]);

  const handleSearchQueryChange = useCallback((query: string) => {
    searchQueryRef.current = query;
    setSearchQuery(query);
  }, []);

  const handleError = useCallback(
    (error: ViewerErrorEvent) => {
      const current = pageNavigationRef.current;
      if (current.sessionId !== error.sessionId) return;
      setReloadPaginationVisible(false);
      // Recoverability does not say whether a native renderer is still live.
      // Reconcile the current session with its canonical native snapshot.
      const currentCapabilities = viewerRef.current?.getCapabilities();
      const currentMetadata = viewerRef.current?.getMetadata();
      setCapabilities(currentCapabilities);
      setMetadata(currentMetadata);
      setSlideCount(currentMetadata?.slideCount ?? 0);
      if (currentCapabilities?.supportsSlides !== true) setSlide(1);
      setPasswordRetryAvailable(currentCapabilities?.passwordRequired === true);
      if (
        currentCapabilities?.paginated !== true ||
        currentMetadata?.pageCount !== current.pageCount
      ) {
        current.ready = false;
        current.page = undefined;
        current.pageCount = currentMetadata?.pageCount ?? 0;
        current.pending = undefined;
        setPage(undefined);
      }
      cancelScheduledBenchmarkAction();
      if (benchmarkMode) {
        const now = nowMilliseconds();
        const cancelMs =
          benchmarkTiming.current.cancelStartedAt === undefined
            ? undefined
            : now - benchmarkTiming.current.cancelStartedAt;
        const expectedCancellation =
          benchmarkAction === 'cancel' && error.code === 'CANCELLED';
        setBenchmarkResult(
          [
            'NFV_BENCHMARK',
            `result=${expectedCancellation ? 'cancelled' : 'error'}`,
            `run=${benchmarkRunId}`,
            `iteration=${String(benchmarkIteration.current)}`,
            `code=${error.code}`,
            cancelMs === undefined ? '' : `cancel_ms=${formatMetric(cancelMs)}`,
            `source_bytes=${String(Math.trunc(benchmarkSourceBytes ?? 0))}`,
          ]
            .filter(Boolean)
            .join(' ')
        );
      }
      setStatus(`${error.code}: ${error.message}`);
    },
    [
      benchmarkAction,
      benchmarkMode,
      benchmarkRunId,
      benchmarkSourceBytes,
      cancelScheduledBenchmarkAction,
    ]
  );

  const togglePdfDisplayMode = useCallback(() => {
    if (!pageNavigationRef.current.ready) return;
    setPdfDisplayMode((current) =>
      current === 'continuous' ? 'single-page' : 'continuous'
    );
  }, []);
  const goToPreviousPage = useCallback(() => {
    const current = pageNavigationRef.current;
    if (
      !current.ready ||
      current.page === undefined ||
      current.page <= 1 ||
      current.page > current.pageCount
    )
      return;
    viewerRef.current?.goToPage(current.page - 1);
  }, []);
  const goToNextPage = useCallback(() => {
    const current = pageNavigationRef.current;
    if (
      !current.ready ||
      current.page === undefined ||
      current.page < 1 ||
      current.page >= current.pageCount
    )
      return;
    viewerRef.current?.goToPage(current.page + 1);
  }, []);
  const goToFirstWorksheet = useCallback(() => {
    viewerRef.current?.goToWorksheet(0);
  }, []);
  const goToSecondWorksheet = useCallback(() => {
    viewerRef.current?.goToWorksheet(1);
  }, []);
  const goToCellA1 = useCallback(() => {
    viewerRef.current?.goToCell('A1');
  }, []);
  const goToRangeA1B3 = useCallback(() => {
    viewerRef.current?.goToRange('A1:B3');
  }, []);
  const goToPreviousSlide = useCallback(() => {
    viewerRef.current?.previousSlide();
  }, []);
  const goToNextSlide = useCallback(() => {
    viewerRef.current?.nextSlide();
  }, []);
  const enterPresentationMode = useCallback(() => {
    viewerRef.current?.enterPresentationMode();
  }, []);
  const exitPresentationMode = useCallback(() => {
    viewerRef.current?.exitPresentationMode();
  }, []);
  const cycleViewerTheme = useCallback(() => {
    setViewerTheme(nextViewerTheme);
  }, []);
  const resetZoom = useCallback(() => {
    viewerRef.current?.resetZoom();
  }, []);
  const zoomIn = useCallback(() => {
    viewerRef.current?.zoomIn();
  }, []);
  const zoomOut = useCallback(() => {
    viewerRef.current?.zoomOut();
  }, []);
  const retryPasswordPrompt = useCallback(() => {
    viewerRef.current?.retryPasswordPrompt();
  }, []);
  const cancelViewer = useCallback(() => {
    viewerRef.current?.cancel();
  }, []);
  const reloadViewer = useCallback(() => {
    viewerRef.current?.reload();
  }, []);
  const clearTemporaryData = useCallback(() => {
    viewerRef.current?.clearTemporaryData();
  }, []);
  const previousSearchResult = useCallback(() => {
    viewerRef.current?.previousSearchResult();
  }, []);
  const nextSearchResult = useCallback(() => {
    viewerRef.current?.nextSearchResult();
  }, []);
  const handleCellSelect = useCallback(
    ({ reference, displayValue }: CellSelectEvent) => {
      setStatus(`${reference}: ${displayValue}`);
    },
    []
  );
  const handleLoadStart = useCallback(
    (event: LoadStartEvent) => {
      cancelScheduledBenchmarkAction();
      const retainPagination =
        pageNavigationRef.current.ready &&
        requestedSourceUriRef.current === activeUri;
      setReloadPaginationVisible((previous) => previous || retainPagination);
      setCapabilities(undefined);
      setZoom(undefined);
      setMetadata(undefined);
      resetPageNavigation();
      pageNavigationRef.current.sessionId = event.sessionId;
      if (benchmarkMode) benchmarkIteration.current += 1;
      benchmarkTiming.current = {
        loadStartedAt: nowMilliseconds(),
      };
      setPasswordRetryAvailable(false);
      setStatus('Opening locally…');
      if (benchmarkMode && benchmarkAction === 'cancel') {
        scheduleBenchmarkAction(() => {
          benchmarkTiming.current.cancelStartedAt = nowMilliseconds();
          viewerRef.current?.cancel();
        });
      }
    },
    [
      activeUri,
      benchmarkAction,
      benchmarkMode,
      cancelScheduledBenchmarkAction,
      resetPageNavigation,
      scheduleBenchmarkAction,
    ]
  );
  const handlePageChange = useCallback((event: PageChangeEvent) => {
    const current = pageNavigationRef.current;
    if (current.sessionId === undefined) return;
    // Counts keep the display coherent; they cannot prove event provenance.
    if (!current.ready) {
      // PageChange has no session ID. Hold setup events until Ready supplies
      // the count for the current LoadStart/Ready session pair.
      current.pending = event;
      return;
    }
    current.page =
      event.pageCount === current.pageCount &&
      event.page >= 1 &&
      event.page <= current.pageCount
        ? event.page
        : undefined;
    setPage(current.page);
  }, []);
  const handleZoomChange = useCallback((event: ZoomChangeEvent) => {
    if (pageNavigationRef.current.sessionId === event.sessionId) setZoom(event);
  }, []);
  const handlePasswordRequired = useCallback(
    ({ attempt, reason }: PasswordRequiredEvent) => {
      setPasswordRetryAvailable(true);
      setStatus(
        reason === 'PASSWORD_REJECTED'
          ? `Password rejected · attempt ${attempt}`
          : 'Password required'
      );
    },
    []
  );
  const handlePasswordRejected = useCallback(
    ({ attempt }: PasswordRequiredEvent) => {
      setPasswordRetryAvailable(true);
      setStatus(`Password rejected · attempt ${attempt}`);
    },
    []
  );
  const handleProgress = useCallback((event: ProgressEvent) => {
    const timing = benchmarkTiming.current;
    const now = nowMilliseconds();
    if (
      timing.firstProgressMs === undefined &&
      timing.loadStartedAt !== undefined
    ) {
      timing.firstProgressMs = now - timing.loadStartedAt;
    }
    if (
      event.stage === 'parsing' &&
      event.progress >= 0.25 &&
      timing.providerStartedAt === undefined
    ) {
      timing.providerStartedAt = now;
    }
    if (
      event.stage === 'parsing' &&
      event.progress >= 0.4 &&
      timing.preflightMs === undefined &&
      timing.providerStartedAt !== undefined
    ) {
      timing.preflightMs = now - timing.providerStartedAt;
    }
    if (
      event.stage === 'parsing' &&
      event.progress >= 0.5 &&
      timing.engineInitMs === undefined &&
      timing.providerStartedAt !== undefined &&
      timing.preflightMs !== undefined
    ) {
      timing.engineInitMs = now - timing.providerStartedAt - timing.preflightMs;
    }
    if (
      event.stage === 'laying-out' &&
      timing.libreOfficeOpenMs === undefined &&
      timing.providerStartedAt !== undefined &&
      timing.preflightMs !== undefined &&
      timing.engineInitMs !== undefined
    ) {
      timing.libreOfficeOpenMs =
        now -
        timing.providerStartedAt -
        timing.preflightMs -
        timing.engineInitMs;
    }
    setStatus(`${event.stage} · ${Math.round(event.progress * 100)}%`);
  }, []);
  const handleReady = useCallback(
    (event: ReadyEvent) => {
      const current = pageNavigationRef.current;
      if (current.sessionId !== event.sessionId) return;
      setReloadPaginationVisible(false);
      uriInputRef.current?.blur();
      Keyboard.dismiss();
      const pending = current.pending;
      const confirmedPage =
        pending !== undefined &&
        pending.pageCount === event.metadata.pageCount &&
        pending.page >= 1 &&
        pending.page <= event.metadata.pageCount
          ? pending.page
          : undefined;
      pageNavigationRef.current = {
        sessionId: event.sessionId,
        page: confirmedPage,
        pageCount: event.metadata.pageCount,
        ready: event.capabilities.paginated,
        pending: undefined,
      };
      setPage(confirmedPage);
      setCapabilities(event.capabilities);
      setMetadata(event.metadata);
      setSlideCount(event.metadata.slideCount);
      setPasswordRetryAvailable(false);
      setStatus(`Ready · ${event.metadata.format.toUpperCase()}`);
      if (benchmarkMode) {
        const timing = benchmarkTiming.current;
        timing.openMs =
          timing.loadStartedAt === undefined
            ? undefined
            : nowMilliseconds() - timing.loadStartedAt;
        if (benchmarkAction === 'open-search' && benchmarkQuery !== undefined) {
          const scope = event.capabilities.supportsWorksheets
            ? 'workbook'
            : event.capabilities.supportsSlides
              ? 'slides'
              : 'document';
          timing.searchStartedAt = nowMilliseconds();
          scheduleBenchmarkAction(() => {
            viewerRef.current?.search(benchmarkQuery, scope);
          });
        } else {
          setBenchmarkResult(
            benchmarkResultLine({
              result: 'ready',
              runId: benchmarkRunId,
              format: event.metadata.format,
              timing,
              iteration: benchmarkIteration.current,
              sourceBytes: benchmarkSourceBytes,
            })
          );
        }
      }
    },
    [
      benchmarkAction,
      benchmarkMode,
      benchmarkQuery,
      benchmarkRunId,
      benchmarkSourceBytes,
      scheduleBenchmarkAction,
    ]
  );
  const handleSearchResult = useCallback(
    ({ query, current, total }: SearchResultEvent) => {
      if (query.length === 0) {
        setStatus((previous) =>
          previous.startsWith('Search result ') ? 'Search cleared' : previous
        );
        benchmarkTiming.current.searchStartedAt = undefined;
        return;
      }
      setStatus(`Search result ${current} of ${total}`);
      const timing = benchmarkTiming.current;
      if (benchmarkMode && timing.searchStartedAt !== undefined) {
        setBenchmarkResult(
          benchmarkResultLine({
            result: 'search',
            runId: benchmarkRunId,
            timing,
            iteration: benchmarkIteration.current,
            searchMs: nowMilliseconds() - timing.searchStartedAt,
            sourceBytes: benchmarkSourceBytes,
            hits: total,
          })
        );
        timing.searchStartedAt = undefined;
      }
    },
    [benchmarkMode, benchmarkRunId, benchmarkSourceBytes]
  );
  const handleSlideChange = useCallback((event: SlideChangeEvent) => {
    setSlide(event.slide);
    setSlideCount(event.slideCount);
  }, []);
  const handleWorksheetChange = useCallback(
    ({ name }: WorksheetChangeEvent) => {
      setStatus(`Worksheet · ${name}`);
    },
    []
  );
  const viewerOptions = useMemo(
    () => ({
      theme: viewerTheme,
      passwordPrompt: 'native' as const,
      allowExternalLinks: false,
      csvHasHeader: true,
      pdfDisplayMode,
    }),
    [pdfDisplayMode, viewerTheme]
  );
  const viewerSource = useMemo(
    () => ({ uri: activeUri, type: 'auto' as const }),
    [activeUri]
  );

  const pageCount = metadata?.pageCount ?? 0;
  const confirmedPage =
    page !== undefined && page >= 1 && page <= pageCount ? page : undefined;
  const hasPages =
    capabilities?.paginated === true &&
    pageCount > 0 &&
    confirmedPage !== undefined;
  const canGoToPreviousPage =
    hasPages &&
    viewerRef.current !== null &&
    confirmedPage !== undefined &&
    confirmedPage > 1;
  const canGoToNextPage =
    hasPages &&
    viewerRef.current !== null &&
    confirmedPage !== undefined &&
    confirmedPage < pageCount;

  return (
    <View style={styles.screen}>
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.sourcePanel}>
          <Text style={styles.title}>File Viewer</Text>
          <Text style={styles.helper}>
            Local paths, file:// URLs, and Android content:// URLs only
          </Text>
          <View style={styles.inputRow}>
            <TextInput
              accessibilityLabel="Local document URI"
              autoCapitalize="none"
              autoCorrect={false}
              onChangeText={handleDraftUriChange}
              onSubmitEditing={openDraftUri}
              placeholder="file:///private/path/report.pdf"
              placeholderTextColor="#64748b"
              ref={uriInputRef}
              selectTextOnFocus
              style={styles.uriInput}
              testID="source-uri-input"
              value={draftUri}
            />
            <ToolbarButton
              label="Open"
              testID="source-open-button"
              onPress={openDraftUri}
            />
            {e2eFixtureUriRoot !== undefined && !benchmarkMode && activeUri ? (
              <ToolbarButton
                label="Close"
                testID="source-close-button"
                onPress={closeFixture}
              />
            ) : null}
          </View>
          <Text
            accessibilityLiveRegion="polite"
            style={styles.status}
            testID="viewer-status"
          >
            {status}
          </Text>
          {metadata &&
          (metadata.title.length > 0 || metadata.author.length > 0) ? (
            <Text style={styles.status} testID="metadata-status">
              {[metadata.title, metadata.author].filter(Boolean).join(' · ')}
            </Text>
          ) : null}
          {capabilities?.supportsSlides ? (
            <Text
              accessibilityLiveRegion="polite"
              style={styles.status}
              testID="slide-status"
            >
              {`Slide ${slide} of ${slideCount}`}
            </Text>
          ) : null}
          {capabilities?.paginated && metadata ? (
            <Text
              accessibilityLiveRegion="polite"
              style={styles.status}
              testID="page-status"
            >
              {pageCount <= 0
                ? 'Page count unavailable'
                : confirmedPage === undefined
                  ? `Page unconfirmed of ${pageCount}`
                  : `Page ${confirmedPage} of ${pageCount}`}
            </Text>
          ) : null}
          {e2eFixtureIntegrityVerified ? (
            <Text
              accessibilityLabel="E2E fixture integrity verified"
              style={styles.integrityStatus}
              testID="e2e-fixture-integrity"
            >
              E2E fixture integrity verified
            </Text>
          ) : null}
          {benchmarkMode ? (
            <>
              <Text
                accessibilityLiveRegion="polite"
                testID="benchmark-result"
                style={styles.benchmarkResult}
              >
                {benchmarkResult}
              </Text>
              <ToolbarButton
                label="Rerun benchmark"
                testID="benchmark-rerun-button"
                onPress={reloadViewer}
              />
            </>
          ) : null}
        </View>

        {activeUri.length > 0 ? (
          <>
            {capabilities?.zoomable ? (
              <View style={styles.zoomToolbar} testID="zoom-toolbar">
                <ToolbarButton
                  label="−"
                  accessibilityLabel="Zoom out"
                  testID="zoom-out-button"
                  onPress={zoomOut}
                  disabled={!zoom?.canZoomOut}
                />
                <ToolbarButton
                  label={zoom?.resetsToFit ? 'Fit' : '100%'}
                  testID="zoom-fit-button"
                  onPress={resetZoom}
                  disabled={zoom === undefined}
                />
                <Text
                  accessibilityLiveRegion="polite"
                  testID="zoom-percentage"
                  style={styles.buttonText}
                >
                  {zoom ? `${Math.round(zoom.scale * 100)}%` : '—'}
                </Text>
                <ToolbarButton
                  label="+"
                  accessibilityLabel="Zoom in"
                  testID="zoom-in-button"
                  onPress={zoomIn}
                  disabled={!zoom?.canZoomIn}
                />
              </View>
            ) : null}
            <ScrollView
              contentContainerStyle={styles.toolbar}
              horizontal
              keyboardShouldPersistTaps="handled"
              showsHorizontalScrollIndicator={false}
              style={styles.toolbarScroll}
              testID="viewer-toolbar"
            >
              {capabilities?.paginated || reloadPaginationVisible ? (
                <>
                  <ToolbarButton
                    label={
                      pdfDisplayMode === 'continuous'
                        ? 'Continuous'
                        : 'One page'
                    }
                    testID="pdf-display-mode-button"
                    disabled={capabilities?.paginated !== true}
                    onPress={togglePdfDisplayMode}
                  />
                  <ToolbarButton
                    label="‹ Page"
                    testID="page-previous-button"
                    disabled={!canGoToPreviousPage}
                    onPress={goToPreviousPage}
                  />
                  <ToolbarButton
                    label="Page ›"
                    testID="page-next-button"
                    disabled={!canGoToNextPage}
                    onPress={goToNextPage}
                  />
                </>
              ) : null}

              {capabilities?.supportsWorksheets ? (
                <>
                  <ToolbarButton
                    label="Sheet 1"
                    testID="worksheet-first-button"
                    onPress={goToFirstWorksheet}
                  />
                  {(metadata?.worksheetCount ?? 0) > 1 ? (
                    <ToolbarButton
                      label="Sheet 2"
                      testID="worksheet-second-button"
                      onPress={goToSecondWorksheet}
                    />
                  ) : null}
                  <ToolbarButton
                    label="Cell A1"
                    testID="cell-a1-button"
                    onPress={goToCellA1}
                  />
                  <ToolbarButton
                    label="Range A1:B3"
                    testID="range-a1-b3-button"
                    onPress={goToRangeA1B3}
                  />
                </>
              ) : null}

              {capabilities?.supportsSlides ? (
                <>
                  <ToolbarButton
                    label="‹ Slide"
                    testID="slide-previous-button"
                    onPress={goToPreviousSlide}
                  />
                  <ToolbarButton
                    label="Slide ›"
                    testID="slide-next-button"
                    onPress={goToNextSlide}
                  />
                  {capabilities.supportsPresentationMode ? (
                    <>
                      <ToolbarButton
                        label="Present"
                        testID="presentation-enter-button"
                        onPress={enterPresentationMode}
                      />
                      <ToolbarButton
                        label="Exit presentation"
                        testID="presentation-exit-button"
                        onPress={exitPresentationMode}
                      />
                    </>
                  ) : null}
                </>
              ) : null}

              <ToolbarButton
                label={`Theme: ${viewerTheme}`}
                testID="theme-button"
                onPress={cycleViewerTheme}
              />

              {passwordRetryAvailable ? (
                <ToolbarButton
                  label="Retry password"
                  testID="password-retry-button"
                  onPress={retryPasswordPrompt}
                />
              ) : null}

              <ToolbarButton
                label="Cancel"
                testID="cancel-button"
                onPress={cancelViewer}
              />
              <ToolbarButton
                label="Reload"
                testID="reload-button"
                onPress={reloadViewer}
              />
              <ToolbarButton
                label="Clear temp"
                testID="clear-temporary-data-button"
                onPress={clearTemporaryData}
              />
            </ScrollView>

            {capabilities?.searchable ? (
              <View style={styles.searchToolbar} testID="viewer-search-toolbar">
                <TextInput
                  accessibilityLabel="Search document"
                  autoCapitalize="none"
                  autoCorrect={false}
                  onChangeText={handleSearchQueryChange}
                  onSubmitEditing={searchDocument}
                  placeholder="Search"
                  placeholderTextColor="#64748b"
                  style={styles.searchInput}
                  testID="search-input"
                  value={searchQuery}
                />
                <ToolbarButton
                  label="Find"
                  testID="search-find-button"
                  onPress={searchDocument}
                />
                <ToolbarButton
                  label="‹ Result"
                  testID="search-previous-button"
                  onPress={previousSearchResult}
                />
                <ToolbarButton
                  label="Result ›"
                  testID="search-next-button"
                  onPress={nextSearchResult}
                />
              </View>
            ) : null}

            <View
              collapsable={false}
              style={styles.viewer}
              testID="viewer-surface"
            >
              <NitroFileViewer
                key={pdfDisplayMode}
                ref={viewerRef}
                options={viewerOptions}
                source={viewerSource}
                style={styles.viewerContent}
                onCellSelect={handleCellSelect}
                onLoadStart={handleLoadStart}
                onPageChange={handlePageChange}
                onPasswordRequired={handlePasswordRequired}
                onPasswordRejected={handlePasswordRejected}
                onProgress={handleProgress}
                onReady={handleReady}
                onZoomChange={handleZoomChange}
                onSearchResult={handleSearchResult}
                onSlideChange={handleSlideChange}
                onWorksheetChange={handleWorksheetChange}
                onError={handleError}
              />
            </View>
          </>
        ) : (
          <View style={styles.emptyState} testID="empty-state">
            <Text style={styles.emptyTitle}>No document open</Text>
          </View>
        )}
      </SafeAreaView>
    </View>
  );
}

function formatMetric(value: number): string {
  return Math.max(0, value).toFixed(2);
}

function nowMilliseconds(): number {
  const runtime = globalThis as unknown as {
    performance?: { now: () => number };
  };
  return runtime.performance?.now() ?? Date.now();
}

function benchmarkResultLine({
  result,
  runId,
  format,
  timing,
  iteration,
  searchMs,
  sourceBytes,
  hits,
}: {
  result: 'ready' | 'search';
  runId?: string;
  format?: string;
  timing: BenchmarkTiming;
  iteration: number;
  searchMs?: number;
  sourceBytes?: number;
  hits?: number;
}): string {
  return [
    'NFV_BENCHMARK',
    `result=${result}`,
    `run=${runId ?? 'unknown'}`,
    `iteration=${String(Math.max(0, Math.trunc(iteration)))}`,
    format === undefined ? '' : `format=${format}`,
    timing.openMs === undefined ? '' : `open_ms=${formatMetric(timing.openMs)}`,
    timing.firstProgressMs === undefined
      ? ''
      : `first_progress_ms=${formatMetric(timing.firstProgressMs)}`,
    timing.preflightMs === undefined
      ? ''
      : `preflight_ms=${formatMetric(timing.preflightMs)}`,
    timing.engineInitMs === undefined
      ? ''
      : `engine_init_ms=${formatMetric(timing.engineInitMs)}`,
    timing.libreOfficeOpenMs === undefined
      ? ''
      : `libreoffice_open_ms=${formatMetric(timing.libreOfficeOpenMs)}`,
    searchMs === undefined ? '' : `search_ms=${formatMetric(searchMs)}`,
    hits === undefined ? '' : `hits=${String(Math.max(0, Math.trunc(hits)))}`,
    `source_bytes=${String(Math.max(0, Math.trunc(sourceBytes ?? 0)))}`,
  ]
    .filter(Boolean)
    .join(' ');
}

function nextViewerTheme(current: ViewerTheme): ViewerTheme {
  if (current === 'system') return 'light';
  if (current === 'light') return 'dark';
  return 'system';
}

function resolveFixtureUri(
  requestedUri: string,
  fixtureUriRoot: string | undefined
): string | undefined {
  const fixtureScheme = 'fixture://';
  if (!requestedUri.startsWith(fixtureScheme)) return requestedUri;
  if (fixtureUriRoot === undefined) return undefined;
  const fileName = requestedUri.slice(fixtureScheme.length);
  if (!/^[A-Za-z0-9._-]+$/u.test(fileName)) return undefined;
  return `${fixtureUriRoot.replace(/\/+$/u, '')}/${fileName}`;
}

const ToolbarButton = memo(function ToolbarButtonComponent({
  disabled = false,
  accessibilityLabel,
  label,
  onPress,
  testID,
}: {
  disabled?: boolean;
  accessibilityLabel?: string;
  label: string;
  onPress: () => void;
  testID?: string;
}) {
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityRole="button"
      accessibilityState={
        disabled ? DISABLED_BUTTON_STATE : ENABLED_BUTTON_STATE
      }
      disabled={disabled}
      onPress={onPress}
      style={disabled ? disabledToolbarButtonStyle : toolbarButtonStyle}
      testID={testID}
    >
      <Text style={styles.buttonText}>{label}</Text>
    </Pressable>
  );
});

function toolbarButtonStyle({ pressed }: { pressed: boolean }) {
  return [styles.button, pressed && styles.buttonPressed];
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: PALETTE.background,
    paddingTop:
      Platform.OS === 'android'
        ? Math.max(StatusBar.currentHeight ?? 0, ANDROID_STATUS_BAR_FALLBACK)
        : 0,
  },
  safeArea: {
    flex: 1,
  },
  sourcePanel: {
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomColor: PALETTE.divider,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  title: {
    color: PALETTE.title,
    fontSize: 18,
    fontWeight: '700',
  },
  helper: {
    color: PALETTE.muted,
    fontSize: 12,
  },
  inputRow: {
    flexDirection: 'row',
    gap: 8,
  },
  uriInput: {
    flex: 1,
    minHeight: 40,
    paddingHorizontal: 12,
    color: PALETTE.primaryText,
    backgroundColor: PALETTE.input,
    borderColor: PALETTE.border,
    borderRadius: 8,
    borderWidth: 1,
  },
  searchInput: {
    flex: 1,
    minWidth: 120,
    height: 38,
    paddingHorizontal: 10,
    color: PALETTE.primaryText,
    backgroundColor: PALETTE.input,
    borderColor: PALETTE.border,
    borderRadius: 8,
    borderWidth: 1,
  },
  status: {
    color: PALETTE.muted,
    fontSize: 13,
  },
  integrityStatus: {
    color: PALETTE.positive,
    fontSize: 10,
  },
  benchmarkResult: {
    color: PALETTE.resultText,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    fontSize: 10,
  },
  toolbar: {
    alignItems: 'center',
    gap: 8,
    minHeight: 54,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  zoomToolbar: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 56,
    paddingHorizontal: 12,
    paddingVertical: 6,
    gap: 8,
  },
  toolbarScroll: {
    flexGrow: 0,
    flexShrink: 0,
  },
  searchToolbar: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    minHeight: 54,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  button: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 12,
    backgroundColor: PALETTE.toolbarButton,
    borderColor: PALETTE.border,
    borderRadius: 8,
    borderWidth: 1,
  },
  buttonDisabled: {
    opacity: 0.45,
  },
  buttonPressed: {
    backgroundColor: PALETTE.border,
  },
  buttonText: {
    color: PALETTE.primaryText,
    fontSize: 13,
    fontWeight: '600',
  },
  viewer: {
    flex: 1,
    backgroundColor: PALETTE.surface,
  },
  viewerContent: {
    flex: 1,
  },
  emptyState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
  },
  emptyTitle: {
    color: PALETTE.primaryText,
    fontSize: 20,
    fontWeight: '700',
  },
});

const disabledToolbarButtonStyle = [styles.button, styles.buttonDisabled];
