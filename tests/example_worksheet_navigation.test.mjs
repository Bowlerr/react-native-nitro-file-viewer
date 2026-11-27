import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const appSource = readFileSync(
  process.env.NFV_EXAMPLE_WORKSHEET_APP_SOURCE ??
    new URL('../example/src/App.tsx', import.meta.url),
  'utf8'
);
const compiledApp = ts.transpileModule(appSource, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
    jsx: ts.JsxEmit.ReactJSX,
  },
}).outputText;

// Evaluate the actual example JSX and event handlers without a native renderer.
// This hook model covers synchronous state/ref transitions only; it does not
// assert React scheduling, native rendering, accessibility or device behavior.
function createExample() {
  const slots = [];
  let cursor = 0;
  const calls = [];
  const react = {
    memo: (component) => component,
    useCallback(callback) {
      cursor += 1;
      return callback;
    },
    useEffect() {
      cursor += 1;
    },
    useMemo(factory) {
      cursor += 1;
      return factory();
    },
    useRef(value) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = { current: value };
      return slots[index];
    },
    useState(value) {
      const index = cursor++;
      if (!(index in slots)) {
        slots[index] = typeof value === 'function' ? value() : value;
      }
      return [
        slots[index],
        (next) => {
          slots[index] = typeof next === 'function' ? next(slots[index]) : next;
        },
      ];
    },
  };
  const native = {
    Keyboard: { dismiss() {} },
    Platform: { OS: 'android' },
    StatusBar: { currentHeight: 24 },
    StyleSheet: { create: (styles) => styles, hairlineWidth: 1 },
    ...Object.fromEntries(
      [
        'Pressable',
        'SafeAreaView',
        'ScrollView',
        'Text',
        'TextInput',
        'View',
      ].map((name) => [name, name])
    ),
  };
  const jsx = (type, props) => ({ type, props });
  const exports = {};
  new vm.Script(compiledApp, {
    filename: 'example/src/App.tsx',
  }).runInNewContext({
    exports,
    require(name) {
      switch (name) {
        case 'react':
          return react;
        case 'react/jsx-runtime':
          return { jsx, jsxs: jsx, Fragment: 'Fragment' };
        case 'react-native':
          return native;
        case 'react-native-nitro-file-viewer':
          return { NitroFileViewer: 'NitroFileViewer' };
        default:
          throw new Error(`Unexpected example dependency: ${name}`);
      }
    },
    setTimeout,
    clearTimeout,
  });
  const methods = {
    goToWorksheet: (index) => calls.push(['goToWorksheet', index]),
    goToCell: (reference) => calls.push(['goToCell', reference]),
    goToRange: (reference) => calls.push(['goToRange', reference]),
    reload: () => calls.push(['reload']),
    setZoom: (scale) => calls.push(['setZoom', scale]),
    resetZoom: () => calls.push(['resetZoom']),
  };
  let tree;

  function nodes(node) {
    if (Array.isArray(node)) return node.flatMap((child) => nodes(child));
    if (!node || typeof node !== 'object') return [];
    return [node, ...nodes(node.props?.children)];
  }

  function render() {
    cursor = 0;
    tree = exports.default({ benchmarkUri: 'file:///initial.xlsx' });
    const viewer = nodes(tree).find(({ type }) => type === 'NitroFileViewer');
    assert.ok(viewer, 'The example must retain its mounted viewer');
    viewer.props.ref.current = methods;
    return viewer.props;
  }

  function button(testID) {
    return nodes(tree).find((node) => node.props?.testID === testID)?.props;
  }

  function ready(format, worksheetCount, supportsWorksheets = true, resetsToFit = false) {
    const sessionId = 'worksheet-test-session';
    const viewer = render();
    viewer.onLoadStart({ sessionId, requestedFormat: format });
    viewer.onReady({
      sessionId,
      capabilities: { supportsWorksheets, zoomable: true, paginated: false },
      metadata: {
        format,
        title: '',
        author: '',
        pageCount: 0,
        slideCount: 0,
        worksheetCount,
      },
    });
    viewer.onZoomChange({ sessionId, scale: 1, minimum: 0.5, maximum: 4,
      canZoomOut: true, canZoomIn: true, resetsToFit });
    return render();
  }

  render();
  return { render, button, ready, calls };
}

test('worksheet controls wait for metadata and stay absent without capability', () => {
  const example = createExample();
  assert.equal(example.button('worksheet-first-button'), undefined);
  assert.equal(example.button('worksheet-second-button'), undefined);

  example.ready('pdf', 2, false);
  assert.equal(example.button('worksheet-first-button'), undefined);
  assert.equal(example.button('worksheet-second-button'), undefined);
});

test('zoom reset label follows the applied native reset policy, not a guessed non-sheet Fit', () => {
  for (const format of [
    'csv',
    'tsv',
    'xls',
    'xlsx',
    'ods',
    'pdf',
    'docx',
    'pptx',
  ]) {
    const example = createExample();
    const worksheets = ['csv', 'tsv', 'xls', 'xlsx', 'ods'].includes(format);
    example.ready(format, worksheets ? 1 : 0, worksheets, format === 'pdf');
    const reset = example.button('zoom-fit-button');
    assert.equal(reset?.label, format === 'pdf' ? 'Fit' : '100%', format);
    reset.onPress();
    assert.deepEqual(example.calls, [['resetZoom']], format);
  }
});

test('one-sheet files retain useful controls without advertising Sheet 2', () => {
  for (const format of ['csv', 'tsv', 'xls', 'xlsx', 'ods']) {
    const example = createExample();
    example.ready(format, 1);
    assert.equal(example.button('worksheet-second-button'), undefined, format);
    assert.equal(example.button('worksheet-first-button')?.label, 'Sheet 1');

    example.button('worksheet-first-button').onPress();
    example.button('cell-a1-button').onPress();
    example.button('range-a1-b3-button').onPress();
    assert.deepEqual(example.calls, [
      ['goToWorksheet', 0],
      ['goToCell', 'A1'],
      ['goToRange', 'A1:B3'],
    ]);
  }
});

test('multi-sheet controls preserve testIDs and zero-based worksheet targets', () => {
  for (const format of ['xls', 'xlsx', 'ods']) {
    const example = createExample();
    example.ready(format, 2);
    assert.equal(example.button('worksheet-second-button')?.label, 'Sheet 2');
    example.button('worksheet-first-button').onPress();
    example.button('worksheet-second-button').onPress();
    assert.deepEqual(example.calls, [
      ['goToWorksheet', 0],
      ['goToWorksheet', 1],
    ]);
  }
});

test('zero worksheets do not advertise a second destination', () => {
  const example = createExample();
  example.ready('xlsx', 0);
  assert.equal(example.button('worksheet-second-button'), undefined);
});

test('reload readiness uses the new worksheet count in both directions', () => {
  const example = createExample();
  example.ready('xlsx', 2);
  example.button('reload-button').onPress();
  example
    .render()
    .onLoadStart({ sessionId: 'worksheet-reload', requestedFormat: 'xlsx' });
  example.render();
  assert.deepEqual(example.calls, [['reload']]);

  example.ready('xlsx', 1);
  assert.equal(example.button('worksheet-second-button'), undefined);

  example.button('reload-button').onPress();
  example
    .render()
    .onLoadStart({ sessionId: 'worksheet-reload', requestedFormat: 'xlsx' });
  example.ready('xlsx', 3);
  assert.equal(example.button('worksheet-second-button')?.label, 'Sheet 2');
  example.button('worksheet-second-button').onPress();
  assert.deepEqual(example.calls, [
    ['reload'],
    ['reload'],
    ['goToWorksheet', 1],
  ]);
});

test('source replacement clears old worksheet controls and preserves URI refs', () => {
  const example = createExample();
  example.ready('xlsx', 2);
  const input = example.button('source-uri-input');
  const open = example.button('source-open-button');
  input.onChangeText('file:///replacement.csv');
  // Press the already-rendered Open action: the existing URI ref fix must
  // preserve the latest input before a React render has committed its state.
  open.onPress();
  const replacement = example.render();
  assert.equal(replacement.source.uri, 'file:///replacement.csv');
  assert.equal(example.button('worksheet-second-button'), undefined);
  assert.equal(example.button('worksheet-first-button'), undefined);

  example.ready('csv', 1);
  assert.equal(example.button('worksheet-first-button')?.label, 'Sheet 1');
  assert.equal(example.button('worksheet-second-button'), undefined);
});
