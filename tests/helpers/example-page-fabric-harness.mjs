import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';

// The renderer, hooks, scheduler, working TSX wrapper, normalizers and Nitro callback
// factory are installed implementations. Only native host/OS boundaries are
// replaced. No handwritten React hook dispatcher or copied App handler is used.
// This is a null-native-host React test, not a Fabric native-view/device test.
const here = path.dirname(fileURLToPath(import.meta.url));
export const repo = process.env.NFV_TEST_REPO ?? path.resolve(here, '../..');
const require = createRequire(path.join(repo, 'package.json'));
const React = require(
  path.join(repo, 'node_modules/react/cjs/react.production.js')
);
const Scheduler = require(
  path.join(repo, 'node_modules/scheduler/cjs/scheduler.production.js')
);
const jsxRuntime = require(
  path.join(repo, 'node_modules/react/cjs/react-jsx-runtime.production.js')
);
const rendererPath = path.join(
  repo,
  'node_modules/react-native/Libraries/Renderer/implementations/ReactFabric-prod.js'
);
const wrapperPath = path.join(repo, 'src/NitroFileViewer.tsx');
const defaultsPath = path.join(repo, 'src/defaults.ts');
const callbackPath = path.join(
  repo,
  'node_modules/react-native-nitro-modules/lib/commonjs/views/getHostComponent.js'
);
export const runtime = {
  react: React.version,
  reactNative: require('react-native/package.json').version,
  rendererPath,
  wrapperPath,
  defaultsPath,
  callbackPath,
  scope:
    'Installed React/Fabric reconciler and scheduler; null native hosts; controlled event delivery',
};

function evaluate(
  source,
  filename,
  dependencies,
  transpile = false,
  globals = {}
) {
  const compiled = transpile
    ? ts.transpileModule(source, {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.ReactJSX,
        },
        fileName: filename,
        reportDiagnostics: true,
      })
    : { outputText: source, diagnostics: [] };
  assert.deepEqual(
    compiled.diagnostics.filter(
      (d) => d.category === ts.DiagnosticCategory.Error
    ),
    []
  );
  const exports = {};
  new vm.Script(compiled.outputText, { filename }).runInNewContext({
    exports,
    require(name) {
      assert.ok(
        Object.hasOwn(dependencies, name),
        'Unexpected dependency: ' + name
      );
      return dependencies[name];
    },
    console,
    setTimeout,
    clearTimeout,
    setImmediate,
    clearImmediate,
    queueMicrotask,
    performance,
    ...globals,
  });
  return exports;
}

const forbiddenHost = () => {
  throw new Error('A real Fabric host node was requested');
};
const fabric = evaluate(
  readFileSync(rendererPath, 'utf8'),
  rendererPath,
  {
    'react': React,
    'scheduler': Scheduler,
    'react-native/Libraries/ReactPrivate/ReactNativePrivateInitializeCore': {},
    'react-native/Libraries/ReactPrivate/ReactNativePrivateInterface': {
      ReactNativeViewConfigRegistry: { get: forbiddenHost },
      createPublicRootInstance: (containerTag) => ({ containerTag }),
      ReactFiberErrorDialog: { showErrorDialog: () => false },
    },
  },
  false,
  {
    nativeFabricUIManager: {
      createNode: forbiddenHost,
      createChildSet: () => [],
      appendChildToSet: forbiddenHost,
      completeRoot() {},
      registerEventHandler() {},
    },
  }
);
let nextContainerTag = 3001;

export async function createExample(
  sourcePath = path.join(repo, 'example/src/App.tsx'),
  { wrapperSourcePath = wrapperPath, nativeMethods = {} } = {}
) {
  const hosts = new Map();
  const calls = [];
  const lifecycle = { mounts: 0, unmounts: 0 };
  let nativeProps;
  let appViewerProps;
  let publicRef;
  let savedRef;
  let pageFailure;
  // Default native getter inputs describe the last supplied Ready snapshot.
  // Tests override them explicitly for terminal loss or other native states.
  let nativeSnapshot;
  const methods = {
    getMetadata: () => nativeSnapshot.metadata,
    getCapabilities: () => nativeSnapshot.capabilities,
    goToPage(page) {
      calls.push(['goToPage', page]);
      if (pageFailure) throw pageFailure;
    },
    goToWorksheet: (value) => calls.push(['goToWorksheet', value]),
    goToCell: (value) => calls.push(['goToCell', value]),
    goToRange: (value) => calls.push(['goToRange', value]),
    reload: () => calls.push(['reload']),
    setZoom: (value) => calls.push(['setZoom', value]),
    zoomIn: () => calls.push(['zoomIn']),
    zoomOut: () => calls.push(['zoomOut']),
    resetZoom: () => calls.push(['resetZoom']),
    ...nativeMethods,
  };
  const hostComponents = Object.fromEntries(
    [
      'Pressable',
      'SafeAreaView',
      'ScrollView',
      'Text',
      'TextInput',
      'View',
    ].map((name) => [
      name,
      React.forwardRef(function NullNativeHost(props, ref) {
        React.useImperativeHandle(ref, () => ({ blur() {} }), []);
        React.useLayoutEffect(() => {
          if (props.testID) hosts.set(props.testID, { type: name, props });
          return () => {
            if (props.testID) hosts.delete(props.testID);
          };
        });
        return ['View', 'SafeAreaView', 'ScrollView', 'Pressable'].includes(
          name
        )
          ? props.children
          : null;
      }),
    ])
  );
  const native = {
    ...hostComponents,
    Keyboard: { dismiss() {} },
    Platform: { OS: 'android' },
    StatusBar: { currentHeight: 24 },
    StyleSheet: { create: (styles) => styles, hairlineWidth: 1 },
  };
  function NullNitroNativeView(props) {
    React.useLayoutEffect(() => {
      lifecycle.mounts++;
      return () => {
        lifecycle.unmounts++;
      };
    }, []);
    React.useLayoutEffect(() => {
      nativeProps = props;
      props.hybridRef.f(methods);
    });
    return null;
  }
  const wrapper = loadViewer(native, NullNitroNativeView, wrapperSourcePath);
  const Viewer = React.forwardRef(function CapturedViewer(props, ref) {
    React.useLayoutEffect(() => {
      appViewerProps = props;
      publicRef = ref;
    });
    return React.createElement(wrapper.NitroFileViewer, { ...props, ref });
  });
  const app = evaluate(
    readFileSync(sourcePath, 'utf8'),
    sourcePath,
    {
      'react': React,
      'react/jsx-runtime': jsxRuntime,
      'react-native': native,
      'react-native-nitro-file-viewer': { NitroFileViewer: Viewer },
    },
    true
  );
  const tag = nextContainerTag++;
  const element = React.createElement(app.default, {
    benchmarkUri: 'file:///initial.pdf',
  });
  async function commit(action) {
    action?.();
    await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('No React commit within 3 seconds')),
        3000
      );
      const fail = (error) => {
        clearTimeout(timer);
        reject(error);
      };
      fabric.render(
        element,
        tag,
        () => {
          clearTimeout(timer);
          resolve();
        },
        false,
        {
          onUncaughtError: fail,
          onCaughtError: fail,
          onRecoverableError: fail,
        }
      );
    });
  }
  function host(id, type) {
    const entry = hosts.get(id);
    return !type || entry?.type === type ? entry?.props : undefined;
  }
  function button(id) {
    return host(id, 'Pressable');
  }
  function press(id) {
    const props = button(id);
    assert.ok(props, id + ' exists');
    if (!props.disabled) props.onPress();
  }
  function deliver(name, event, proxy = nativeProps[name]) {
    if (name === 'onReady') nativeSnapshot = event;
    proxy.f(event);
  }
  function load(sessionId = 'current') {
    deliver('onLoadStart', { sessionId, requestedFormat: 'pdf' });
  }
  function ready(
    pageCount = 2,
    sessionId = 'current',
    fields = {},
    paginated = true
  ) {
    deliver('onReady', {
      sessionId,
      capabilities: {
        paginated,
        searchable: true,
        selectable: false,
        zoomable: true,
        encrypted: false,
        passwordRequired: false,
        encryptionSupported: true,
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
      },
      metadata: {
        format: 'pdf',
        displayName: 'initial.pdf',
        mimeType: 'application/pdf',
        fileSizeBytes: 1,
        title: '',
        author: '',
        pageCount,
        slideCount: 0,
        worksheetCount: 0,
        isEncrypted: false,
        ...fields,
      },
    });
  }
  function pageChanged(page, pageCount = 2, proxy) {
    deliver('onPageChange', { page, pageCount }, proxy);
  }
  async function setup(page = 1, count = 2, session = 'current') {
    await commit(() => {
      load(session);
      pageChanged(page, count);
      ready(count, session);
    });
  }
  async function replace(uri = 'file:///replacement.pdf') {
    await commit(() => {
      host('source-uri-input', 'TextInput').onChangeText(uri);
      press('source-open-button');
    });
  }
  await commit();
  assert.equal(lifecycle.mounts, 1);
  return {
    commit,
    host,
    button,
    press,
    deliver,
    load,
    ready,
    pageChanged,
    setup,
    replace,
    calls,
    lifecycle,
    runtime,
    viewer: () => appViewerProps,
    native: () => nativeProps,
    pageLabel: () => host('page-status', 'Text')?.children,
    status: () => host('viewer-status', 'Text')?.children,
    available(value) {
      if (!value) {
        savedRef = publicRef.current;
        publicRef.current = null;
      } else publicRef.current = savedRef;
    },
    rejectSynchronously(error) {
      pageFailure = error;
    },
    dispose: () =>
      new Promise((resolve) => fabric.render(null, tag, resolve, false)),
  };
}

function loadViewer(native, NativeView, sourcePath = wrapperPath) {
  const callbackModule = evaluate(
    readFileSync(callbackPath, 'utf8'),
    callbackPath,
    {
      'react-native': native,
      'react-native/Libraries/NativeComponent/NativeComponentRegistry': {},
    }
  );
  const defaults = evaluate(
    readFileSync(defaultsPath, 'utf8'),
    defaultsPath,
    {},
    true
  );
  return evaluate(
    readFileSync(sourcePath, 'utf8'),
    sourcePath,
    {
      'react': React,
      'react/jsx-runtime': jsxRuntime,
      'react-native-nitro-modules': callbackModule,
      './defaults': defaults,
      './NitroFileViewerView': { NitroFileViewerView: NativeView },
    },
    true
  );
}

// Uses the same installed reconciler and actual working wrapper as the App
// tests. Controlled native delivery includes saved callback objects, not saved
// JSX props mistaken for the callbacks registered by Nitro.
export async function createViewer(
  initialProps,
  { wrapperSourcePath = wrapperPath, onNativeCommit } = {}
) {
  let nativeProps;
  let props = initialProps;
  const ref = React.createRef();
  const calls = [];
  const methods = {
    goToPage: (page) => calls.push(['goToPage', page]),
    reload: () => calls.push(['reload']),
  };
  function NativeView(value) {
    React.useLayoutEffect(() => {
      nativeProps = value;
      value.hybridRef.f(methods);
      onNativeCommit?.(value);
    });
    return null;
  }
  const wrapper = loadViewer(
    { Platform: { OS: 'android' } },
    NativeView,
    wrapperSourcePath
  );
  const tag = nextContainerTag++;
  async function commit(next = props) {
    props = next;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('No React commit within 3 seconds')),
        3000
      );
      const fail = (error) => {
        clearTimeout(timer);
        reject(error);
      };
      fabric.render(
        React.createElement(wrapper.NitroFileViewer, { ...props, ref }),
        tag,
        () => {
          clearTimeout(timer);
          resolve();
        },
        false,
        { onUncaughtError: fail, onCaughtError: fail, onRecoverableError: fail }
      );
    });
  }
  await commit();
  return {
    commit,
    calls,
    ref,
    native: () => nativeProps,
    dispose: () =>
      new Promise((resolve) => fabric.render(null, tag, resolve, false)),
  };
}
