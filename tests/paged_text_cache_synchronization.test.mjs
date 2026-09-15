import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(
  new URL(
    '../android/src/main/java/com/margelo/nitro/nitrofileviewer/PagedTextView.kt',
    import.meta.url
  ),
  'utf8'
);

// Source-contract guards complement the actual-source JVM scheduling regression.
// They do not claim Android runtime, scheduling, or memory-performance coverage.
function blockAfter(text, marker) {
  const markerIndex = text.indexOf(marker);
  assert.notEqual(markerIndex, -1, `Missing ${marker}`);
  const start = text.indexOf('{', markerIndex + marker.length);
  assert.notEqual(start, -1);
  let depth = 1;
  for (let index = start + 1; index < text.length; index += 1) {
    if (text[index] === '{') depth += 1;
    if (text[index] === '}') depth -= 1;
    if (depth === 0) return text.slice(start + 1, index);
  }
  assert.fail(`Unclosed block for ${marker}`);
}

const adapter = blockAfter(source, 'private class PageAdapter(');

test('page publication validates lifecycle and generation inside the teardown lock', () => {
  assert.match(adapter, /private val cacheLock = Any\(\)/);
  const request = blockAfter(adapter, 'private fun requestPage(');
  const publication = blockAfter(request, 'synchronized(cacheLock)');
  assert.match(
    publication,
    /if \(closed \|\|\s*taskGeneration != cacheGeneration\.get\(\)\s*\)\s*\{\s*return@execute\s*\}\s*pageCache\.put\(page, content\)/
  );
  assert.equal((request.match(/pageCache\.put\(/g) ?? []).length, 1);
});

test('close and purge invalidate and evict under the same publication lock', () => {
  const close = blockAfter(adapter, 'fun close()');
  const purge = blockAfter(adapter, 'fun purgeCaches()');
  assert.match(blockAfter(close, 'synchronized(cacheLock)'), /closed = true/);
  for (const method of [close, purge]) {
    assert.match(
      blockAfter(method, 'synchronized(cacheLock)'),
      /cacheGeneration\.incrementAndGet\(\)\s*pendingPages\.clear\(\)\s*pageCache\.evictAll\(\)/
    );
  }
});

test('disk reads and view callbacks stay outside the cache critical section', () => {
  const request = blockAfter(adapter, 'private fun requestPage(');
  const publication = blockAfter(request, 'synchronized(cacheLock)');
  assert.doesNotMatch(publication, /document\.readPage|holder\.content\.post/);
  assert.ok(
    request.indexOf('document.readPage(page)') <
      request.indexOf('synchronized(cacheLock)')
  );
  assert.ok(
    request.indexOf('holder.content.post') >
      request.indexOf('synchronized(cacheLock)')
  );
  const callback = blockAfter(request, 'holder.content.post');
  assert.match(callback, /!closed/);
  assert.match(callback, /taskGeneration == cacheGeneration\.get\(\)/);
  assert.match(callback, /holder\.page == page/);
});
