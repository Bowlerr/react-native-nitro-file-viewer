import { isDeepStrictEqual } from 'node:util';
import { evaluateRetainedMemoryTrend } from '../retained-memory-protocol.mjs';
import { evaluateRetainedBudget } from './budgets.mjs';

const families = Object.freeze({
  'benchmark-text-5mb.txt': 'text', 'benchmark-csv-100k.csv': 'delimited',
  'benchmark-pdf-10mb.pdf': 'pdf', 'benchmark-document-50-pages.docx': 'writer',
  'benchmark-spreadsheet-100k-cells.xlsx': 'calc',
  'benchmark-presentation-100-slides.pptx': 'impress',
});
const bindingKeys = ['packageSha256','hostSha256','protocolSha256','collectorSha256','deviceScopeSha256'];
const heapKeys = ['pssKiB','rssKiB','sizeKiB','allocatedKiB'];
function check(ok, message) { if (!ok) throw new Error(message); }
function object(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function dense(value, length) {
  return Array.isArray(value) && value.length === length &&
    Array.from({length}, (_,i)=>i).every(i=>Object.hasOwn(value,i));
}
function binding(value) {
  check(object(value) && Object.keys(value).length === bindingKeys.length &&
    bindingKeys.every(k=>Object.hasOwn(value,k) && typeof value[k]==='string' && /^[0-9a-f]{64}$/u.test(value[k])), 'invalid frozen bindings');
}
function memory(value) {
  check(object(value) && ['pssKiB','rssKiB'].every(k=>Number.isSafeInteger(value[k]) && value[k]>=0 && value[k]<=2**40), 'invalid memory');
}

// Input order is asserted by the caller, not independently authenticated here.
// All submitted attempts must pass; no sorting, filtering, or retry selection.
export function evaluateRetainedRunGroup({fixtureOrder, bindings, attempts}) {
  check(dense(fixtureOrder,6) && new Set(fixtureOrder).size===6 &&
    fixtureOrder.every(f=>typeof f==='string' && Object.hasOwn(families,f)), 'invalid preregistered fixture order');
  binding(bindings);
  check(dense(attempts,18), 'expected exactly three consecutive six-fixture runs');
  const ids = new Set();
  for (let index=0; index<18; index++) {
    const a=attempts[index];
    check(object(a) && a.sequence===index+1 && a.run===Math.floor(index/6)+1 &&
      a.fixture===fixtureOrder[index%6] && a.status==='complete', 'failed, missing, foreign or out-of-order attempt');
    check(typeof a.runId==='string' && /^[A-Za-z0-9_-]{1,64}$/u.test(a.runId) && !ids.has(a.runId), 'duplicate or invalid attempt identity');
    ids.add(a.runId);
    binding(a.bindings);
    check(isDeepStrictEqual(bindings,a.bindings), 'frozen bindings changed');
    memory(a.baselineMemory);
    check(dense(a.samples,55), 'expected all 55 retained samples');
    for (let i=0;i<55;i++) {
      const s=a.samples[i];
      check(object(s) && s.cycle===i+1 && s.phase===(i<5?'warmup':'measured'), 'invalid sample order or phase');
      memory(s.memory);
      check(object(s.memory.nativeHeap) && heapKeys.every(k=>Number.isSafeInteger(s.memory.nativeHeap[k]) && s.memory.nativeHeap[k]>=0 && s.memory.nativeHeap[k]<=2**40), 'invalid native heap measurement');
    }
    const r=a.result;
    check(object(r) && r.claim==='SINGLE_RUN_KNOWN_PROCESS_SCOPE_TIMING_AND_TREND_ONLY' &&
      r.releaseAcceptance===false && r.warmupSamples===5 && r.measuredSamples===50, 'invalid collector result');
    const measured=a.samples.slice(5);
    for (const [key, resultKey] of [['pssKiB','pss'],['rssKiB','rss']]) {
      const trend=evaluateRetainedMemoryTrend(measured.map(s=>s.memory[key]));
      const budget=evaluateRetainedBudget({family:families[a.fixture],baselineKiB:a.baselineMemory[key],samplesKiB:a.samples.map(s=>s.memory[key])});
      check(trend.passed && budget.passed && isDeepStrictEqual(r[resultKey],trend) &&
        object(r.familyBudgets) && isDeepStrictEqual(r.familyBudgets[key],budget), 'failed or inconsistent memory trend/budget');
    }
    check(object(r.nativeHeapTrends) && Object.keys(r.nativeHeapTrends).length===heapKeys.length, 'invalid native heap trends');
    for (const key of heapKeys) {
      const trend=evaluateRetainedMemoryTrend(measured.map(s=>s.memory.nativeHeap[key]));
      check(trend.passed && isDeepStrictEqual(r.nativeHeapTrends[key],trend), 'failed or inconsistent native heap trend');
    }
  }
  return Object.freeze({claim:'THREE_RUN_SIX_FAMILY_NUMERICAL_GROUP_ONLY',passed:true,
    releaseAcceptance:false,completeRuns:3,fixtureAttempts:18,totalSamples:990,
    warmupSamples:90,measuredSamples:900,fixtureOrder:[...fixtureOrder],bindings:{...bindings},
    limitations:'Caller-supplied chronology and hashes only; cannot prove preregistration, omitted attempts, artifact identity, physical timing, global sessions, device conditions, continuous peaks or release acceptance.'});
}
