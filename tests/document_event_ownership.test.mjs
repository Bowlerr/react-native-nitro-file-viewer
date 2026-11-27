import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createExample,
  createViewer,
} from './helpers/example-page-fabric-harness.mjs';

const untagged = [
  'onPageChange',
  'onWorksheetChange',
  'onSlideChange',
  'onCellSelect',
  'onLinkPress',
  'onSearchResult',
];

for (const name of untagged) {
  test(
    name +
      ': saved source callbacks retire across A -> B -> A; current handler remains live',
    async (t) => {
      const seen = [];
      const props = (uri, owner) => ({
        source: { uri },
        [name]: (event) => seen.push([owner, event]),
      });
      const viewer = await createViewer(props('file:///a.xlsx', 'A'));
      t.after(viewer.dispose);
      const oldA = viewer.native()[name];
      oldA.f('A-LIVE');
      await viewer.commit(props('file:///b.pdf', 'B'));
      const currentB = viewer.native()[name];
      assert.notStrictEqual(currentB, oldA);
      oldA.f('QUEUED-A');
      currentB.f('B-LIVE');
      await viewer.commit(props('file:///a.xlsx', 'A-RETURN'));
      const returnedA = viewer.native()[name];
      assert.notStrictEqual(returnedA, oldA);
      oldA.f('A-PRIOR-VISIT');
      currentB.f('QUEUED-B');
      returnedA.f('A-NEW-LIVE');
      assert.deepEqual(seen, [
        ['A', 'A-LIVE'],
        ['B', 'B-LIVE'],
        ['A-RETURN', 'A-NEW-LIVE'],
      ]);
    }
  );
}

test('untagged registrations retire on real React unmount', async () => {
  const seen = [];
  const handlers = Object.fromEntries(
    untagged.map((name) => [name, (event) => seen.push([name, event])])
  );
  const viewer = await createViewer({
    source: { uri: 'file:///a.xlsx' },
    ...handlers,
  });
  const saved = viewer.native();
  await viewer.dispose();
  for (const name of untagged) saved[name].f('QUEUED-AFTER-UNMOUNT');
  assert.deepEqual(seen, []);
  assert.equal(viewer.ref.current, null);
});

test('same live registration retains callback/ref identity and uses only committed handler updates', async (t) => {
  const seen = [];
  let sendBeforeParentCommit = false;
  const first = (event) => seen.push(['first', event]);
  const second = (event) => seen.push(['second', event]);
  const viewer = await createViewer(
    { source: { uri: 'file:///a.xlsx' }, onCellSelect: first },
    {
      onNativeCommit(props) {
        if (sendBeforeParentCommit) props.onCellSelect.f('DURING-CHILD-LAYOUT');
      },
    }
  );
  t.after(viewer.dispose);
  const saved = viewer.native().onCellSelect,
    ref = viewer.ref.current;
  sendBeforeParentCommit = true;
  await viewer.commit({
    source: { uri: 'file:///a.xlsx' },
    onCellSelect: second,
  });
  assert.strictEqual(viewer.native().onCellSelect, saved);
  assert.strictEqual(viewer.ref.current, ref);
  saved.f('AFTER-COMMIT');
  assert.deepEqual(seen, [
    ['first', 'DURING-CHILD-LAYOUT'],
    ['second', 'AFTER-COMMIT'],
  ]);
  viewer.ref.current.goToPage(2);
  assert.deepEqual(viewer.calls, [['goToPage', 2]]);
});

test('genuine setup callbacks are not dropped before the wrapper layout effect', async (t) => {
  const seen = [],
    handler = (event) => seen.push(event);
  const viewer = await createViewer(
    { source: { uri: 'file:///a.pdf' }, onPageChange: handler },
    {
      onNativeCommit(props) {
        props.onPageChange.f(props.source.uri);
      },
    }
  );
  t.after(viewer.dispose);
  await viewer.commit({
    source: { uri: 'file:///b.pdf' },
    onPageChange: handler,
  });
  assert.deepEqual(seen, ['file:///a.pdf', 'file:///b.pdf']);
});

test('normalized source fields own the registration, not source-object or handler identity', async (t) => {
  const seen = [],
    handler = (event) => seen.push(event);
  const viewer = await createViewer({
    source: { uri: 'file:///a.pdf', type: 'auto' },
    onLinkPress: handler,
  });
  t.after(viewer.dispose);
  const first = viewer.native().onLinkPress;
  await viewer.commit({
    source: { uri: 'file:///a.pdf', type: 'auto' },
    onLinkPress: (event) => seen.push(event),
  });
  assert.strictEqual(viewer.native().onLinkPress, first);
  await viewer.commit({
    source: { uri: 'file:///a.pdf', type: 'pdf' },
    onLinkPress: handler,
  });
  assert.notStrictEqual(viewer.native().onLinkPress, first);
  first.f('OLD-HINTS');
  viewer.native().onLinkPress.f('CURRENT-HINTS');
  assert.deepEqual(seen, ['CURRENT-HINTS']);
});

test('tagged lifecycle/error callbacks retain prior-session outcomes instead of broad source filtering', async (t) => {
  const tagged = ['onLoadStart', 'onProgress', 'onReady', 'onError'];
  const seen = [];
  const props = (uri, label) => ({
    source: { uri },
    ...Object.fromEntries(
      tagged.map((name) => [
        name,
        (event) => seen.push([label, name, event.sessionId]),
      ])
    ),
  });
  const viewer = await createViewer(props('file:///a.pdf', 'first'));
  t.after(viewer.dispose);
  const saved = viewer.native();
  await viewer.commit(props('file:///b.pdf', 'second'));
  for (const name of tagged) {
    assert.strictEqual(viewer.native()[name], saved[name]);
    saved[name].f({ sessionId: 'A' });
  }
  assert.deepEqual(
    seen,
    tagged.map((name) => ['second', name, 'A'])
  );
});

test('public listener receives a tagged prior-session cancellation exactly once', async (t) => {
  const seen = [];
  const onError = (event) => seen.push(event);
  const viewer = await createViewer({
    source: { uri: 'file:///a.pdf' },
    onError,
  });
  t.after(viewer.dispose);
  const saved = viewer.native().onError;
  await viewer.commit({ source: { uri: 'file:///b.pdf' }, onError });
  assert.strictEqual(viewer.native().onError, saved);
  const cancellation = {
    sessionId: 'A',
    code: 'CANCELLED',
    message: 'Synthetic prior request cancelled.',
    recoverable: true,
  };
  saved.f(cancellation);
  assert.deepEqual(seen, [cancellation]);
});

test('same-source reload retains an indistinguishable queued untagged event (OPEN native transport gap)', async (t) => {
  const seen = [];
  const viewer = await createViewer({
    source: { uri: 'file:///a.xlsx' },
    onCellSelect: (event) => seen.push(event),
  });
  t.after(viewer.dispose);
  const saved = viewer.native().onCellSelect;
  viewer.ref.current.reload();
  await viewer.commit({
    source: { uri: 'file:///a.xlsx' },
    onCellSelect: (event) => seen.push(event),
  });
  assert.strictEqual(viewer.native().onCellSelect, saved);
  saved.f('SYNTHETIC-OLD-LOAD');
  assert.deepEqual(seen, ['SYNTHETIC-OLD-LOAD']);
  // No generation is attached to this payload. This assertion records the
  // unresolved ambiguity, not a successful stale-generation filter.
});

async function readyWorkbook(e, sessionId) {
  await e.commit(() => {
    e.deliver('onLoadStart', { sessionId, requestedFormat: 'xlsx' });
    e.deliver('onReady', {
      sessionId,
      capabilities: {
        paginated: false,
        searchable: true,
        selectable: true,
        zoomable: true,
        encrypted: false,
        passwordRequired: false,
        encryptionSupported: true,
        copyingPermitted: true,
        supportsThumbnails: false,
        supportsTextReflow: false,
        supportsWorksheets: true,
        supportsCellSelection: true,
        supportsCharts: false,
        supportsSlides: false,
        supportsSpeakerNotes: false,
        supportsPresentationMode: false,
        supportsAnimations: false,
      },
      metadata: {
        format: 'xlsx',
        displayName: 'fixture-a.xlsx',
        mimeType:
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        fileSizeBytes: 1,
        title: '',
        author: '',
        pageCount: 0,
        slideCount: 0,
        worksheetCount: 2,
        isEncrypted: false,
      },
    });
  });
}

const cell = {
  worksheet: 'Fixture Sheet A',
  reference: 'B2',
  displayValue: 'SYNTHETIC-A-ONLY',
  formula: '',
};

test('whole working App: retired workbook callbacks cannot overwrite PDF readiness, including A return', async (t) => {
  const e = await createExample();
  t.after(e.dispose);
  await e.replace('file:///fixture-a.xlsx');
  await readyWorkbook(e, 'A');
  assert.equal(e.status(), 'Ready · XLSX');
  const oldSheet = e.native().onWorksheetChange,
    oldCell = e.native().onCellSelect;
  await e.replace('file:///fixture-b.pdf');
  await e.commit(() => {
    e.load('B');
    e.ready(2, 'B');
  });
  await e.commit(() => {
    oldSheet.f({ index: 0, name: 'Fixture Sheet A', worksheetCount: 2 });
    oldCell.f(cell);
  });
  assert.equal(e.status(), 'Ready · PDF');
  assert.equal(e.button('worksheet-second-button'), undefined);
  // Source transitions use the wrapper's retirement, not remount as a proxy.
  assert.deepEqual(e.lifecycle, { mounts: 1, unmounts: 0 });
  await e.replace('file:///fixture-a.xlsx');
  await readyWorkbook(e, 'A-RETURN');
  await e.commit(() => oldCell.f(cell));
  assert.equal(e.status(), 'Ready · XLSX');
  await e.commit(() => e.native().onCellSelect.f(cell));
  assert.equal(e.status(), 'B2: SYNTHETIC-A-ONLY');
  await e.commit(() => e.deliver('onZoomChange', {
    sessionId: 'A-RETURN', scale: 1, minimum: 0.5, maximum: 8,
    canZoomIn: true, canZoomOut: true, resetsToFit: false,
  }));
  await e.commit(() => {
    e.press('worksheet-first-button');
    e.press('worksheet-second-button');
    e.press('zoom-fit-button');
    e.press('zoom-in-button');
  });
  assert.deepEqual(e.calls, [
    ['goToWorksheet', '0'],
    ['goToWorksheet', '1'],
    ['resetZoom'],
    ['zoomIn'],
  ]);
});

test('whole working App: display-mode remount retires the old callback while the parent survives', async (t) => {
  const e = await createExample();
  t.after(e.dispose);
  await e.setup();
  const old = e.native().onCellSelect,
    before = { ...e.lifecycle };
  await e.commit(() => e.press('pdf-display-mode-button'));
  assert.equal(e.lifecycle.unmounts, before.unmounts + 1);
  await e.commit(() => {
    e.load('mode');
    e.ready(2, 'mode');
    old.f(cell);
  });
  assert.equal(e.status(), 'Ready · PDF');
});

test('whole working App: prior cancellation cannot replace Ready B; current cancellation still surfaces', async (t) => {
  const e = await createExample();
  t.after(e.dispose);
  await e.setup(1, 2, 'A');
  const error = e.native().onError;
  await e.replace('file:///fixture-b.pdf');
  await e.commit(() => {
    e.load('B');
    e.pageChanged(1, 2);
    e.ready(2, 'B');
  });
  assert.strictEqual(e.native().onError, error);
  const currentPage = e.pageLabel();
  const controls = ['page-previous-button', 'page-next-button'].map((id) => ({
    id,
    disabled: e.button(id).disabled,
    accessibilityState: e.button(id).accessibilityState,
  }));
  await e.commit(() =>
    error.f({
      sessionId: 'A',
      code: 'CANCELLED',
      message: 'Synthetic prior request cancelled.',
      recoverable: true,
    })
  );
  // Public prior-session delivery is measured independently above. Receiving
  // it gives this example no authority to replace another session's UI.
  assert.equal(e.status(), 'Ready · PDF');
  assert.equal(e.pageLabel(), currentPage);
  for (const control of controls) {
    assert.equal(e.button(control.id).disabled, control.disabled);
    assert.deepEqual(
      e.button(control.id).accessibilityState,
      control.accessibilityState
    );
  }
  await e.commit(() => e.press('page-next-button'));
  assert.deepEqual(e.calls, [['goToPage', 2]]);
  await e.commit(() =>
    error.f({
      sessionId: 'B',
      code: 'CANCELLED',
      message: 'Synthetic current request cancelled.',
      recoverable: true,
    })
  );
  assert.equal(e.status(), 'CANCELLED: Synthetic current request cancelled.');
});

test('whole working App: same-URI reload stale cell counterexample stays explicitly unresolved', async (t) => {
  const e = await createExample();
  t.after(e.dispose);
  await e.replace('file:///fixture-a.xlsx');
  await readyWorkbook(e, 'A');
  const saved = e.native().onCellSelect;
  await e.commit(() => e.press('reload-button'));
  await readyWorkbook(e, 'A-RELOAD');
  assert.strictEqual(e.native().onCellSelect, saved);
  await e.commit(() => saved.f(cell));
  assert.equal(e.status(), 'B2: SYNTHETIC-A-ONLY');
});
