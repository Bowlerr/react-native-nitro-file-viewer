import assert from 'node:assert/strict';
import test from 'node:test';
import { parseMemory } from '../scripts/repository/android/retained-memory/collector.mjs';
const raw = '** MEMINFO in pid 11 [nitrofileviewer.example.performance] **\n' +
  ' Pss Private Private SwapPss Rss Heap Heap Heap\n' +
  ' Total Dirty Clean Dirty Total Size Alloc Free\n' +
  ' Native Heap 8813 8788 4 19 9844 20340 14374 1912\n' +
  ' Native Heap: 8788 9844\nTOTAL PSS: 101680 TOTAL RSS: 206136\n';
test('captures eight native heap columns without confusing App Summary', () => {
  const m = parseMemory(raw, 11);
  assert.equal(m.nativeHeap.allocatedKiB, 14374);
  assert.equal(m.nativeHeap.rssKiB, 9844);
  assert.equal(m.nativeHeap.sizeKiB, 20340);
  assert.equal(m.pssKiB, 101680);
});
for (const [name, alter] of [
  ['foreign PID', x => x.replace('pid 11', 'pid 12')],
  ['foreign package', x => x.replace('example.performance', 'example.other')],
  ['duplicate header', x => x + x.split('\n')[0] + '\n'],
  ['missing heap', x => x.replace(/^ Native Heap \d.*\n/mu, '')],
  ['duplicate heap', x => x + ' Native Heap 1 1 1 1 1 1 1 1\n'],
  ['shifted schema', x => x.replace('Size Alloc Free', 'Alloc Size Free')],
  ['missing column', x => x.replace(' 1912', '')],
  ['negative heap', x => x.replace(' 1912', ' -1')],
  ['overflow heap', x => x.replace(' 1912', ' 9007199254740992')],
  ['duplicate total', x => x + 'TOTAL PSS: 12\n'],
  ['negative total', x => x.replace('101680', '-1')],
  ['malformed grouped total', x => x.replace('101680', '1,,680')],
  ['trailing total garbage', x => x.replace('101680', '101680junk')],
]) test(name + ' fails closed', () => assert.throws(() => parseMemory(alter(raw), 11)));
