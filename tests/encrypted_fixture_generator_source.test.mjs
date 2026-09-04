import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('encrypted Office fixture generator uses its declared UNO namespace', async () => {
  const source = await readFile(
    new URL('../scripts/fixtures/encrypt_office_fixtures.cxx', import.meta.url),
    'utf8'
  );

  assert.match(source, /namespace css = com::sun::star;/u);
  assert.doesNotMatch(source, /\bcpo::/u);

  const unoNamespaces = new Set(
    [...source.matchAll(/\b([A-Za-z_]\w*)::uno::/gu)].map(
      ([, namespace]) => namespace
    )
  );
  assert.deepEqual([...unoNamespaces], ['css']);
});
