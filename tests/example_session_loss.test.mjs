import assert from 'node:assert/strict';
import test from 'node:test';
import { createExample } from './helpers/example-page-fabric-harness.mjs';

// Actual example/public wrapper under the installed React/Fabric reconciler.
// Native getter snapshots are controlled inputs, not teardown or crash proof.
function workbook(sessionId, worksheetCount = 2) {
  return {
    sessionId,
    capabilities: {
      paginated: false,
      searchable: true,
      selectable: false,
      zoomable: true,
      encrypted: false,
      passwordRequired: false,
      encryptionSupported: true,
      copyingPermitted: false,
      supportsThumbnails: false,
      supportsTextReflow: false,
      supportsWorksheets: true,
      supportsCellSelection: true,
      supportsCharts: true,
      supportsSlides: false,
      supportsSpeakerNotes: false,
      supportsPresentationMode: false,
      supportsAnimations: false,
    },
    metadata: {
      format: 'xlsx',
      displayName: 'spreadsheet-hidden.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      fileSizeBytes: 5827,
      title: '',
      author: '',
      pageCount: 0,
      slideCount: 0,
      worksheetCount,
      isEncrypted: false,
    },
  };
}

async function readyWorkbook(t, sessionId = 'A', count = 2) {
  const state = { current: workbook(sessionId, count) };
  const getterCalls = [];
  const e = await createExample(undefined, {
    nativeMethods: {
      getMetadata() {
        getterCalls.push('getMetadata');
        return state.current.metadata;
      },
      getCapabilities() {
        getterCalls.push('getCapabilities');
        return state.current.capabilities;
      },
    },
  });
  t.after(e.dispose);
  await e.commit(() => {
    e.deliver('onLoadStart', { sessionId, requestedFormat: 'xlsx' });
    e.deliver('onReady', state.current);
  });
  return { e, state, getterCalls };
}

test('terminal-loss input retires stale workbook toolbar controls', async (t) => {
  const { e, state, getterCalls } = await readyWorkbook(t);
  const savedSheet1 = e.button('worksheet-first-button').onPress;
  state.current = {
    ...state.current,
    capabilities: Object.fromEntries(
      Object.keys(state.current.capabilities).map((name) => [name, false])
    ),
    metadata: { ...state.current.metadata, worksheetCount: 0 },
  };
  await e.commit(() => {
    e.deliver('onError', {
      sessionId: 'A',
      code: 'RENDERING_FAILED',
      message: 'The offline document renderer failed.',
      recoverable: true,
    });
    savedSheet1();
  });
  const controls = [
    'worksheet-first-button',
    'worksheet-second-button',
    'cell-a1-button',
    'range-a1-b3-button',
  ].map((id) => ({
    id,
    present: e.button(id) !== undefined,
    disabled: e.button(id)?.disabled ?? false,
  }));
  t.diagnostic(JSON.stringify({
    controlledNativeSnapshot: 'no active workbook capability; zero worksheets',
    status: e.status(), controls, getterCalls, nativeBoundaryCalls: e.calls,
    nativeTeardownObserved: false,
    fatalExceptionObserved: false,
    limit: 'Native stub logs dispatch; it does not execute the missing-provider throw.',
  }));
  assert.ok(
    controls.every((control) => !control.present || control.disabled),
    'Current-session loss must remove or disable stale workbook controls.'
  );
  // A retained pre-commit JS handler may reach native entry. This adapter cannot
  // prove its native no-op, rejection, generation guard, or lack of app fatal.
});

test('saved A error cannot overwrite Ready B after source replacement', async (t) => {
  const { e, state } = await readyWorkbook(t);
  const oldError = e.native().onError;
  const oldWorksheet = e.native().onWorksheetChange;
  await e.replace('file:///replacement.xlsx');
  state.current = workbook('B', 1);
  await e.commit(() => {
    e.deliver('onLoadStart', { sessionId: 'B', requestedFormat: 'xlsx' });
    e.deliver('onReady', state.current);
  });
  const readyBStatus = e.status();
  await e.commit(() => e.deliver('onWorksheetChange', {
    index: 1, name: 'A retired hidden sheet', worksheetCount: 2,
  }, oldWorksheet));
  assert.equal(e.status(), readyBStatus, 'Old worksheet registration is retired.');
  await e.commit(() => {
    e.deliver('onError', {
      sessionId: 'A',
      code: 'WORKSHEET_NOT_FOUND',
      message: 'The requested worksheet was not found.',
      recoverable: true,
    }, oldError);
    e.press('worksheet-first-button');
  });
  t.diagnostic(JSON.stringify({
    readyBStatus, afterLateAStatus: e.status(),
    oldWorksheetRegistrationRetired: true,
    currentSourceUri: e.native().source.uri,
    currentNativeBoundaryCalls: e.calls,
    currentSheet1Present: e.button('worksheet-first-button') !== undefined,
    lifecycle: e.lifecycle,
  }));
  assert.equal(e.status(), readyBStatus, 'A session error must not poison B status.');
  assert.deepEqual(e.calls, [['goToWorksheet', '0']]);
  assert.deepEqual(e.lifecycle, { mounts: 1, unmounts: 0 });
});

test('live recoverable target and rendering action errors retain worksheet retries', async (t) => {
  const { e, getterCalls } = await readyWorkbook(t);
  for (const [code, message] of [
    ['WORKSHEET_NOT_FOUND', 'The requested worksheet was not found.'],
    ['RENDERING_FAILED', 'The renderer could not complete the action.'],
  ]) {
    await e.commit(() => e.deliver('onError', {
      sessionId: 'A', code, message, recoverable: true,
    }));
    assert.equal(e.status(), `${code}: ${message}`);
    assert.ok(e.button('worksheet-first-button'));
    assert.ok(e.button('worksheet-second-button'));
    assert.equal(e.button('worksheet-first-button').disabled, false);
    assert.equal(e.button('worksheet-second-button').disabled, false);
    await e.commit(() => {
      e.press('worksheet-second-button');
      e.press('worksheet-first-button');
    });
  }
  assert.deepEqual(e.calls, [
    ['goToWorksheet', '1'], ['goToWorksheet', '0'],
    ['goToWorksheet', '1'], ['goToWorksheet', '0'],
  ]);
  t.diagnostic(JSON.stringify({ nativeBoundaryCalls: e.calls, getterCalls,
    limit: 'Controlled live native snapshot; native invalid-target classification is not executed.' }));
});

test('live two-part workbook sends explicit hidden engine index 1 through public normalization', async (t) => {
  const { e } = await readyWorkbook(t);
  assert.ok(e.button('worksheet-second-button'));
  await e.commit(() => e.press('worksheet-second-button'));
  assert.deepEqual(e.calls, [['goToWorksheet', '1']]);
  assert.equal(e.status(), 'Ready · XLSX');
  t.diagnostic(JSON.stringify({
    publicNumericTarget: 1,
    normalizedNativeTarget: e.calls[0][1],
    fixtureSource: 'spreadsheet-hidden.xlsx: Summary visible index 0; Data 2026 hidden index 1',
    nativeHiddenSelectionOrPaintObserved: false,
    limit: 'Proves JS dispatch preserves engine index 1; native tabs and hidden body are null hosts.',
  }));
});
