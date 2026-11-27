import assert from 'node:assert/strict';
import test from 'node:test';
import { createExample } from './helpers/example-page-fabric-harness.mjs';

// The saved Notes and return frames show the actual symptom. This independent
// regression exercises the working example/public wrapper. Only the native
// event producer and command recipient are controlled, not the status handler.
async function openDeck(t, nativeMethods = {}) {
  const requests = [];
  const e = await createExample(undefined, {
    nativeMethods: {
      search: (query, scope) => requests.push({ query, scope }),
      ...nativeMethods,
    },
  });
  t.after(e.dispose);
  await e.commit(() => {
    e.deliver('onLoadStart', { sessionId: 'deck', requestedFormat: 'pptx' });
    e.deliver('onReady', {
      sessionId: 'deck',
      metadata: {
        format: 'pptx', displayName: 'notes.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        fileSizeBytes: 1, title: '', author: '', pageCount: 0, slideCount: 2, worksheetCount: 0, isEncrypted: false,
      },
      capabilities: {
        paginated: false, searchable: true, selectable: false, zoomable: true, encrypted: false,
        passwordRequired: false, encryptionSupported: true, copyingPermitted: false,
        supportsThumbnails: true, supportsTextReflow: false, supportsWorksheets: false,
        supportsCellSelection: false, supportsCharts: false, supportsSlides: true,
        supportsSpeakerNotes: true, supportsPresentationMode: true, supportsAnimations: false,
      },
    });
  });
  assert.equal(e.status(), 'Ready · PPTX');
  return { e, requests };
}

test('the empty search reset emitted on a Notes/Slide switch is not reported as a user search', async (t) => {
  const { e, requests } = await openDeck(t);
  await e.commit(() => e.deliver('onSearchResult', { query: '', current: 0, total: 0 }));
  assert.deepEqual(requests, []);
  assert.ok(e.status());
  assert.doesNotMatch(e.status(), /search result|no matches|no results/iu);
});

test('a real Find request with no hits still reports that no match was found', async (t) => {
  const { e, requests } = await openDeck(t);
  const query = 'absent-from-slide';
  await e.commit(() => e.host('search-input', 'TextInput').onChangeText(query));
  await e.commit(() => e.press('search-find-button'));
  assert.deepEqual(requests.map(r => r.query), [query]);
  await e.commit(() => e.deliver('onSearchResult', { query, current: 0, total: 0 }));
  assert.match(e.status(), /0 of 0|no matches|no results/iu);
});

test('a Notes reset after a real hit also retires the previous search status', async (t) => {
  const { e } = await openDeck(t);
  const query = 'fixture';
  await e.commit(() => e.host('search-input', 'TextInput').onChangeText(query));
  await e.commit(() => e.press('search-find-button'));
  await e.commit(() => e.deliver('onSearchResult', { query, current: 1, total: 2 }));
  assert.match(e.status(), /1 of 2/u);
  await e.commit(() => e.deliver('onSearchResult', { query: '', current: 0, total: 0 }));
  assert.ok(e.status());
  assert.doesNotMatch(e.status(), /search result|no matches|no results|\b[01] of [02]\b/iu);
});

for (const [direction, button, method] of [
  ['entry', 'presentation-enter-button', 'enterPresentationMode'],
  ['exit', 'presentation-exit-button', 'exitPresentationMode'],
]) {
  test(`presentation ${direction} preserves meaningful document status without claiming completion`, async (t) => {
    let calls = 0;
    const { e } = await openDeck(t, { [method]: () => { calls += 1; } });
    await e.commit(() => e.press(button));
    assert.equal(calls, 1, 'the actual public method is forwarded exactly once');
    assert.equal(e.status(), 'Ready · PPTX');
    await e.commit(() => e.deliver('onSlideChange', { slide: 1, slideCount: 2 }));
    assert.equal(e.status(), 'Ready · PPTX', 'a slide event is not a mode-completion acknowledgement');
    assert.doesNotMatch(e.status(), /Entering|Exiting|completed|success/iu);
  });
}
