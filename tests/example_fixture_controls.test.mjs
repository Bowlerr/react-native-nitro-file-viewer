import assert from 'node:assert/strict';
import test from 'node:test';
import { createExample } from './helpers/example-page-fabric-harness.mjs';

test('blank paths leave a normal viewer open without fixture controls', async (t) => {
  const app = await createExample();
  t.after(app.dispose);
  await app.setup();
  assert.equal(app.button('source-close-button'), undefined);
  await app.replace(' ');
  assert.equal(app.status(), 'Enter a local document URI');
  assert.deepEqual(app.lifecycle, { mounts: 1, unmounts: 0 });
});

test('fixture close unmounts the viewer and permits reopening the same source', async (t) => {
  const app = await createExample(undefined, {
    e2eFixtureUriRoot: 'file:///test-fixtures',
  });
  t.after(app.dispose);
  await app.replace('fixture://document.docx');
  await app.commit(() => app.press('source-close-button'));
  assert.deepEqual(app.lifecycle, { mounts: 1, unmounts: 1 });
  assert.equal(app.host('source-uri-input', 'TextInput').value, '');
  await app.replace('fixture://document.docx');
  assert.deepEqual(app.lifecycle, { mounts: 2, unmounts: 1 });
  assert.equal(app.viewer().source.uri, 'file:///test-fixtures/document.docx');
});

test('the search input preserves spelling and capitalization', async (t) => {
  const app = await createExample();
  t.after(app.dispose);
  await app.setup();
  const input = app.host('search-input', 'TextInput');
  assert.equal(input.autoCorrect, false);
  assert.equal(input.autoCapitalize, 'none');
});
