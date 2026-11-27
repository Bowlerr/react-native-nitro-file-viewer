import assert from 'node:assert/strict';
import test from 'node:test';
import { createExample } from './helpers/example-page-fabric-harness.mjs';

function disabled(e, id, expected) {
  const props = e.button(id);
  assert.equal(props.accessibilityRole, 'button');
  assert.equal(props.disabled, expected);
  assert.equal(props.accessibilityState.disabled, expected);
  if (expected) assert.equal(props.style[1].opacity, 0.45);
}

test('replacement queued page3/count3 then current Ready2 stays unconfirmed through the real proxy', async (t) => {
  const e = await createExample();
  t.after(e.dispose);
  await e.setup(3, 3, 'A');
  const registered = e.native().onPageChange;
  const queuedPayload = { page: 3, pageCount: 3 };
  await e.replace();
  assert.notStrictEqual(e.native().onPageChange, registered);
  await e.commit(() => {
    e.load('B');
    registered.f(queuedPayload);
    e.ready(2, 'B');
  });
  assert.equal(e.pageLabel(), 'Page unconfirmed of 2');
  disabled(e, 'page-previous-button', true);
  disabled(e, 'page-next-button', true);
  await e.commit(() => {
    e.button('page-previous-button').onPress();
    e.button('page-next-button').onPress();
  });
  assert.deepEqual(e.calls, []);
  assert.deepEqual(e.lifecycle, { mounts: 1, unmounts: 0 });
});

test('replacement early page2/count2 is reconciled with the matching Ready2', async (t) => {
  const e = await createExample();
  t.after(e.dispose);
  await e.setup(3, 3, 'A');
  const registered = e.native().onPageChange;
  await e.replace();
  const current = e.native().onPageChange;
  assert.notStrictEqual(current, registered);
  await e.commit(() => {
    e.load('B');
    e.pageChanged(2, 2, current);
  });
  assert.equal(e.pageLabel(), undefined);
  await e.commit(() => e.ready(2, 'B'));
  assert.equal(e.pageLabel(), 'Page 2 of 2');
  disabled(e, 'page-previous-button', false);
  disabled(e, 'page-next-button', true);
  assert.deepEqual(e.calls, []);
  assert.deepEqual(e.lifecycle, { mounts: 1, unmounts: 0 });
});

test('a Ready from an earlier session cannot consume current provisional state', async (t) => {
  const e = await createExample();
  t.after(e.dispose);
  await e.setup(3, 3, 'A');
  await e.replace();
  await e.commit(() => {
    e.load('B');
    e.pageChanged(2, 2);
    e.ready(9, 'A');
  });
  assert.equal(e.pageLabel(), undefined);
  assert.equal(e.status(), 'Opening locally…');
  await e.commit(() => e.ready(2, 'B'));
  assert.equal(e.pageLabel(), 'Page 2 of 2');
});

test('same-count saved callbacks from a replaced source are retired, not authenticated by count', async (t) => {
  const e = await createExample();
  t.after(e.dispose);
  await e.setup(2, 2, 'A');
  const oldRegistered = e.native().onPageChange;
  await e.replace();
  await e.commit(() => {
    e.load('B');
    oldRegistered.f({ page: 2, pageCount: 2 });
    e.ready(2, 'B');
  });
  // The saved A registration is retired, independently of numerical equality.
  // A stale producer looking up B's callback is a separate native-provenance gap.
  assert.equal(e.pageLabel(), 'Page unconfirmed of 2');
  assert.deepEqual(e.lifecycle, { mounts: 1, unmounts: 0 });
});

test('ready metadata without a page event shows unknown and disables relative navigation', async (t) => {
  const e = await createExample();
  t.after(e.dispose);
  await e.commit(() => {
    e.load();
    e.ready(2);
  });
  assert.equal(e.pageLabel(), 'Page unconfirmed of 2');
  disabled(e, 'page-previous-button', true);
  disabled(e, 'page-next-button', true);
  await e.commit(() => {
    e.button('page-previous-button').onPress();
    e.button('page-next-button').onPress();
  });
  assert.deepEqual(e.calls, []);
  await e.commit(() => e.pageChanged(1));
  assert.equal(e.pageLabel(), 'Page 1 of 2');
  disabled(e, 'page-next-button', false);
});

test('a page event without any LoadStart cannot invent a current session', async (t) => {
  const e = await createExample();
  t.after(e.dispose);
  await e.commit(() => {
    e.pageChanged(2);
    e.ready(2, 'never-started');
  });
  assert.equal(e.pageLabel(), undefined);
  assert.equal(e.button('page-next-button'), undefined);
});

test('an event with a contradictory count after Ready clears page without promoting that count', async (t) => {
  const e = await createExample();
  t.after(e.dispose);
  await e.setup(1, 2);
  const next = e.button('page-next-button').onPress;
  await e.commit(() => {
    e.pageChanged(3, 3);
    next();
  });
  assert.equal(e.pageLabel(), 'Page unconfirmed of 2');
  assert.deepEqual(e.calls, []);
  disabled(e, 'page-next-button', true);
  disabled(e, 'page-previous-button', true);
  await e.commit(() => e.pageChanged(2, 2));
  assert.equal(e.pageLabel(), 'Page 2 of 2');
});

test('a matching count with an out-of-range page is unknown, never clamped', async (t) => {
  const e = await createExample();
  t.after(e.dispose);
  await e.setup();
  for (const page of [0, 3]) {
    await e.commit(() => e.pageChanged(page, 2));
    assert.equal(e.pageLabel(), 'Page unconfirmed of 2');
    disabled(e, 'page-next-button', true);
    disabled(e, 'page-previous-button', true);
  }
  assert.deepEqual(e.calls, []);
});

test('unknown Ready count cannot be authenticated or promoted by untagged page metadata', async (t) => {
  const e = await createExample();
  t.after(e.dispose);
  await e.commit(() => {
    e.load();
    e.ready(0);
    e.pageChanged(1, 2);
  });
  assert.equal(e.pageLabel(), 'Page count unavailable');
  disabled(e, 'page-next-button', true);
  disabled(e, 'page-previous-button', true);
  assert.deepEqual(e.calls, []);
});

test('last page disables and independently guards Next', async (t) => {
  const e = await createExample();
  t.after(e.dispose);
  await e.setup(2, 2);
  disabled(e, 'page-next-button', true);
  await e.commit(() => {
    e.press('page-next-button');
    e.button('page-next-button').onPress();
  });
  assert.deepEqual(e.calls, []);
  assert.equal(e.pageLabel(), 'Page 2 of 2');
});

test('first page disables and independently guards Previous', async (t) => {
  const e = await createExample();
  t.after(e.dispose);
  await e.setup();
  disabled(e, 'page-previous-button', true);
  disabled(e, 'page-next-button', false);
  await e.commit(() => {
    e.press('page-previous-button');
    e.button('page-previous-button').onPress();
  });
  assert.deepEqual(e.calls, []);
  assert.equal(e.pageLabel(), 'Page 1 of 2');
});

test('requests do not advance the label; events confirm bounded forward and backward navigation', async (t) => {
  const e = await createExample();
  t.after(e.dispose);
  await e.setup(1, 3);
  await e.commit(() => e.press('page-next-button'));
  assert.deepEqual(e.calls, [['goToPage', 2]]);
  assert.equal(e.pageLabel(), 'Page 1 of 3');
  await e.commit(() => e.pageChanged(2, 3));
  await e.commit(() => e.press('page-next-button'));
  assert.deepEqual(e.calls, [
    ['goToPage', 2],
    ['goToPage', 3],
  ]);
  assert.equal(e.pageLabel(), 'Page 2 of 3');
  await e.commit(() => e.pageChanged(3, 3));
  disabled(e, 'page-next-button', true);
  await e.commit(() => e.press('page-previous-button'));
  assert.deepEqual(e.calls.at(-1), ['goToPage', 2]);
  assert.equal(e.pageLabel(), 'Page 3 of 3');
});

test('recoverable asynchronous rendering rejection leaves confirmed page and permits retry', async (t) => {
  const e = await createExample();
  t.after(e.dispose);
  await e.setup();
  await e.commit(() => {
    e.press('page-next-button');
    e.deliver('onError', {
      sessionId: 'current',
      code: 'RENDERING_FAILED',
      message: 'The renderer could not complete the action.',
      recoverable: true,
    });
  });
  assert.equal(e.pageLabel(), 'Page 1 of 2');
  await e.commit(() => e.press('page-next-button'));
  assert.deepEqual(e.calls, [
    ['goToPage', 2],
    ['goToPage', 2],
  ]);
  assert.equal(e.pageLabel(), 'Page 1 of 2');
  await e.commit(() => e.pageChanged(2));
  assert.equal(e.pageLabel(), 'Page 2 of 2');
});

test('missing public viewer ref cannot advance status even through an already rendered action', async (t) => {
  const e = await createExample();
  t.after(e.dispose);
  await e.setup();
  const next = e.button('page-next-button').onPress;
  await e.commit(() => {
    e.available(false);
    next();
  });
  assert.deepEqual(e.calls, []);
  assert.equal(e.pageLabel(), 'Page 1 of 2');
  // Force a real App state render to refresh ref-derived disabled properties.
  await e.commit(() =>
    e.deliver('onProgress', {
      sessionId: 'current',
      stage: 'rendering',
      progress: 0.5,
    })
  );
  disabled(e, 'page-previous-button', true);
  disabled(e, 'page-next-button', true);
});

test('deferred rapid presses repeat the confirmed destination and stop at the event boundary', async (t) => {
  const e = await createExample();
  t.after(e.dispose);
  await e.setup();
  const next = e.button('page-next-button').onPress;
  await e.commit(() => {
    for (let i = 0; i < 4; i++) next();
  });
  assert.deepEqual(
    e.calls,
    Array.from({ length: 4 }, () => ['goToPage', 2])
  );
  assert.equal(e.pageLabel(), 'Page 1 of 2');
  await e.commit(() => {
    e.pageChanged(2);
    next();
  });
  assert.equal(e.calls.length, 4);
  assert.equal(e.pageLabel(), 'Page 2 of 2');
});

test('synchronous method failure never publishes optimistic page state', async (t) => {
  const e = await createExample();
  t.after(e.dispose);
  await e.setup();
  e.rejectSynchronously(new Error('controlled rejection'));
  assert.throws(() => e.press('page-next-button'), /controlled rejection/u);
  await e.commit();
  assert.equal(e.pageLabel(), 'Page 1 of 2');
});

test('source acceptance immediately stops a captured relative action before React commits', async (t) => {
  const e = await createExample();
  t.after(e.dispose);
  await e.setup(5, 8);
  const next = e.button('page-next-button').onPress;
  const open = e.button('source-open-button').onPress;
  await e.commit(() => {
    e.host('source-uri-input', 'TextInput').onChangeText(
      'file:///replacement.pdf'
    );
    open();
    next();
  });
  assert.deepEqual(e.calls, []);
  assert.equal(e.viewer().source.uri, 'file:///replacement.pdf');
  assert.equal(e.pageLabel(), undefined);
  await e.commit(() => {
    e.load('B');
    e.ready(2, 'B');
  });
  assert.equal(e.pageLabel(), 'Page unconfirmed of 2');
});

test('reload clears old page and ignores an earlier Ready while preserving valid early page2', async (t) => {
  const e = await createExample();
  t.after(e.dispose);
  await e.setup(2, 3, 'old');
  const next = e.button('page-next-button').onPress;
  await e.commit(() => {
    e.press('reload-button');
    e.load('reload');
    next();
  });
  assert.deepEqual(e.calls, [['reload']]);
  assert.equal(e.pageLabel(), undefined);
  disabled(e, 'page-previous-button', true);
  disabled(e, 'page-next-button', true);
  disabled(e, 'pdf-display-mode-button', true);
  await e.commit(() => {
    e.pageChanged(2, 2);
    e.ready(3, 'old');
  });
  assert.equal(e.pageLabel(), undefined);
  await e.commit(() => e.ready(2, 'reload'));
  assert.equal(e.pageLabel(), 'Page 2 of 2');
  disabled(e, 'page-next-button', true);
  disabled(e, 'page-previous-button', false);
});

test('duplicate Open retains page and keeps the same native host lifetime', async (t) => {
  const e = await createExample();
  t.after(e.dispose);
  await e.setup(2, 2);
  const registered = e.native().onPageChange;
  await e.commit(() => {
    e.host('source-uri-input', 'TextInput').onChangeText(
      '  file:///initial.pdf  '
    );
    e.press('source-open-button');
    e.press('source-open-button');
  });
  assert.equal(e.status(), 'Same source retained');
  assert.equal(e.pageLabel(), 'Page 2 of 2');
  assert.strictEqual(e.native().onPageChange, registered);
  assert.deepEqual(e.lifecycle, { mounts: 1, unmounts: 0 });
  assert.deepEqual(e.calls, []);
});

test('nonpaginated readiness does not expose page controls', async (t) => {
  const e = await createExample();
  t.after(e.dispose);
  await e.commit(() => {
    e.load();
    e.ready(2, 'current', {}, false);
  });
  assert.equal(e.button('page-next-button'), undefined);
  assert.equal(e.button('page-previous-button'), undefined);
  assert.equal(e.pageLabel(), undefined);
});

for (const [name, title, author, expected] of [
  ['title only', 'Report', '', 'Report'],
  ['author only', '', 'python-docx', 'python-docx'],
  ['both fields', 'Report', 'python-docx', 'Report · python-docx'],
  ['both empty', '', '', undefined],
]) {
  test('metadata JSX joins only nonempty fields: ' + name, async (t) => {
    const e = await createExample();
    t.after(e.dispose);
    await e.commit(() => {
      e.load();
      e.ready(2, 'current', { title, author });
    });
    assert.equal(e.host('metadata-status', 'Text')?.children, expected);
  });
}

test('same-source reload cannot authenticate untagged page provenance (open transport limitation)', async (t) => {
  const e = await createExample();
  t.after(e.dispose);
  await e.setup(2, 2, 'old');
  const saved = e.native().onPageChange;
  await e.commit(() => {
    e.press('reload-button');
    e.load('reload');
  });
  assert.strictEqual(e.native().onPageChange, saved);
  await e.commit(() => {
    saved.f({ page: 2, pageCount: 2 });
    e.ready(2, 'reload');
  });
  // This is deliberately an unresolved counterexample, not a retirement pass.
  // The identical call could be the genuine reload's early page2 event.
  assert.equal(e.pageLabel(), 'Page 2 of 2');
});
