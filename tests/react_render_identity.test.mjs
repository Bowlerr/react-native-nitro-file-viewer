import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

import babel from '@babel/core';
import transformModulesCommonJs from '@babel/plugin-transform-modules-commonjs';
import transformReactJsx from '@babel/plugin-transform-react-jsx';
import presetTypeScript from '@babel/preset-typescript';
import React from 'react';
import * as ReactJsxRuntime from 'react/jsx-runtime';

const { transformSync } = babel;
const PROJECT = resolve('.');

test('Nitro event wrappers dispatch only to the latest committed handler', () => {
  const wrappedCallbacks = [];
  const NitroFileViewer = loadNitroFileViewer((handler) => {
    const wrapped = { f: handler };
    wrappedCallbacks.push(wrapped);
    return wrapped;
  });
  const harness = createHookHarness();
  const calls = [];
  const forwardedRef = { current: null };
  const firstHandler = (event) => calls.push(['first', event]);
  const secondHandler = (event) => calls.push(['second', event]);
  const thirdHandler = (event) => calls.push(['third', event]);

  const first = harness.render(
    NitroFileViewer.render,
    viewerProps(firstHandler),
    forwardedRef
  );
  harness.commit();
  first.props.onProgress.f('first-commit');

  const second = harness.render(
    NitroFileViewer.render,
    viewerProps(secondHandler),
    forwardedRef
  );
  assert.equal(second.props.onProgress, first.props.onProgress);
  second.props.onProgress.f('before-second-commit');
  harness.commit();
  second.props.onProgress.f('second-commit');

  const absent = harness.render(
    NitroFileViewer.render,
    viewerProps(undefined),
    forwardedRef
  );
  assert.equal(absent.props.onProgress, undefined);
  // onReady is always registered: the viewer needs it to release a zoom
  // change held until the session is ready, whether or not the app listens.
  assert.equal(absent.props.onReady, first.props.onReady);
  assert.notEqual(absent.props.onReady, undefined);
  harness.commit();

  const third = harness.render(
    NitroFileViewer.render,
    viewerProps(thirdHandler),
    forwardedRef
  );
  assert.notEqual(third.props.onProgress, first.props.onProgress);
  third.props.onProgress.f('before-third-commit');
  harness.commit();
  third.props.onProgress.f('third-commit');

  assert.deepEqual(calls, [
    ['first', 'first-commit'],
    ['first', 'before-second-commit'],
    ['second', 'second-commit'],
    ['third', 'third-commit'],
  ]);
  assert.equal(
    wrappedCallbacks.filter((wrapped) => wrapped === first.props.onProgress)
      .length,
    1
  );
});

// onProgress is forwarded as given; onReady and onLoadStart are wrapped by the
// viewer itself, so they cannot show the absent-handler identity.
function viewerProps(onProgress) {
  return {
    source: { uri: 'file:///tmp/render-identity.docx' },
    onProgress,
  };
}

function loadNitroFileViewer(callback) {
  const filename = resolve(PROJECT, 'src/NitroFileViewer.tsx');
  const source = readFileSync(filename, 'utf8');
  const transformed = transformSync(source, {
    babelrc: false,
    configFile: false,
    filename,
    plugins: [
      [transformReactJsx, { runtime: 'automatic' }],
      transformModulesCommonJs,
    ],
    presets: [[presetTypeScript, { allExtensions: true, isTSX: true }]],
  });
  assert.ok(transformed && transformed.code);

  const module = { exports: {} };
  const mockRequire = (specifier) => {
    if (specifier === 'react') return React;
    if (specifier === 'react/jsx-runtime') return ReactJsxRuntime;
    if (specifier === 'react-native-nitro-modules') return { callback };
    if (specifier === './NitroFileViewerView') {
      return { NitroFileViewerView: 'NitroFileViewerView' };
    }
    if (specifier === './defaults') {
      return {
        normalizeOptions: (options) => options || {},
        normalizeSource: (sourceValue) => Object.assign({}, sourceValue),
        validateCellReference: () => {},
        validateOneBasedPosition: () => {},
        validatePasswordInput: () => {},
        validatePasswordRequestId: () => {},
        validateSearchInput: () => {},
        validateWorksheetTarget: (value) => String(value),
        validateZoomInput: () => {},
      };
    }
    throw new Error(`Unexpected module in render-identity test: ${specifier}`);
  };

  vm.runInNewContext(transformed.code, {
    exports: module.exports,
    module,
    require: mockRequire,
  });
  return module.exports.NitroFileViewer;
}

function createHookHarness() {
  const internals =
    React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const hooks = [];
  let cursor = 0;
  let pendingLayoutEffects = [];

  const dispatcher = {
    useImperativeHandle(ref, create, dependencies) {
      dispatcher.useLayoutEffect(
        () => {
          const value = create();
          assignRef(ref, value);
          return () => assignRef(ref, null);
        },
        (dependencies === undefined ? [] : dependencies).concat([ref])
      );
    },
    useLayoutEffect(create, dependencies) {
      const index = cursor++;
      const previous = hooks[index];
      if (
        previous === undefined ||
        dependenciesChanged(previous.dependencies, dependencies)
      ) {
        hooks[index] = {
          cleanup: previous === undefined ? undefined : previous.cleanup,
          dependencies,
          kind: 'effect',
        };
        pendingLayoutEffects.push({ create, index });
      }
    },
    useMemo(create, dependencies) {
      const index = cursor++;
      const previous = hooks[index];
      if (
        previous === undefined ||
        dependenciesChanged(previous.dependencies, dependencies)
      ) {
        const value = create();
        hooks[index] = { dependencies, kind: 'memo', value };
        return value;
      }
      return previous.value;
    },
    useRef(initialValue) {
      const index = cursor++;
      if (hooks[index] === undefined) {
        hooks[index] = { kind: 'ref', value: { current: initialValue } };
      }
      return hooks[index].value;
    },
  };

  return {
    commit() {
      const effects = pendingLayoutEffects;
      pendingLayoutEffects = [];
      for (const { create, index } of effects) {
        if (typeof hooks[index].cleanup === 'function') {
          hooks[index].cleanup();
        }
        hooks[index].cleanup = create();
      }
    },
    render(component, props, ref) {
      cursor = 0;
      pendingLayoutEffects = [];
      const previousDispatcher = internals.H;
      internals.H = dispatcher;
      try {
        return component(props, ref);
      } finally {
        internals.H = previousDispatcher;
      }
    },
  };
}

function dependenciesChanged(previous, next) {
  if (previous === undefined || next === undefined) return true;
  return (
    previous.length !== next.length ||
    previous.some((value, index) => !Object.is(value, next[index]))
  );
}

function assignRef(ref, value) {
  if (typeof ref === 'function') {
    ref(value);
  } else if (ref != null) {
    ref.current = value;
  }
}
