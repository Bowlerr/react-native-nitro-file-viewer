import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluateRetainedRunGroup} from '../scripts/repository/android/retained-memory/run-group.mjs';
import {evaluateRetainedBudget} from '../scripts/repository/android/retained-memory/budgets.mjs';
import {evaluateRetainedMemoryTrend} from '../scripts/repository/android/retained-memory-protocol.mjs';
const fixtures=['benchmark-text-5mb.txt','benchmark-csv-100k.csv','benchmark-pdf-10mb.pdf','benchmark-document-50-pages.docx','benchmark-spreadsheet-100k-cells.xlsx','benchmark-presentation-100-slides.pptx'];
const families=['text','delimited','pdf','writer','calc','impress'];
function input() {
  const bindings=Object.fromEntries(['packageSha256','hostSha256','protocolSha256','collectorSha256','deviceScopeSha256'].map(k=>[k,'a'.repeat(64)]));
  const trend=evaluateRetainedMemoryTrend(Array(50).fill(100));
  return {fixtureOrder:[...fixtures],bindings,attempts:Array.from({length:18},(_,i)=>({
    sequence:i+1,run:Math.floor(i/6)+1,runId:'attempt_'+i,fixture:fixtures[i%6],bindings:{...bindings},status:'complete',
    baselineMemory:{pssKiB:100,rssKiB:100},samples:Array.from({length:55},(_,j)=>({cycle:j+1,phase:j<5?'warmup':'measured',memory:{pssKiB:100,rssKiB:100,nativeHeap:{pssKiB:100,rssKiB:100,sizeKiB:100,allocatedKiB:100}}})),
    result:{claim:'SINGLE_RUN_KNOWN_PROCESS_SCOPE_TIMING_AND_TREND_ONLY',releaseAcceptance:false,warmupSamples:5,measuredSamples:50,pss:trend,rss:trend,
      nativeHeapTrends:Object.fromEntries(['pssKiB','rssKiB','sizeKiB','allocatedKiB'].map(k=>[k,trend])),
      familyBudgets:Object.fromEntries(['pssKiB','rssKiB'].map(k=>[k,evaluateRetainedBudget({family:families[i%6],baselineKiB:100,samplesKiB:Array(55).fill(100)})]))},
  }))};
}
test('all18 consecutive fixture attempts pass numerical-only grouping',()=>{
  const result=evaluateRetainedRunGroup(input());
  assert.equal(result.passed,true);assert.equal(result.totalSamples,990);assert.equal(result.releaseAcceptance,false);
});
for(const [name,mutate] of [
  ['failed attempt',x=>{x.attempts[7].status='failed';}],
  ['extra retry',x=>x.attempts.push(x.attempts[0])],
  ['missing attempt',x=>x.attempts.pop()],
  ['sparse attempt',x=>{delete x.attempts[2];}],
  ['duplicate identity',x=>{x.attempts[1].runId=x.attempts[0].runId;}],
  ['wrong order',x=>{x.attempts.reverse();}],
  ['wrong run',x=>{x.attempts[6].run=1;}],
  ['foreign fixture',x=>{x.attempts[0].fixture='unknown';}],
  ['missing family',x=>{x.fixtureOrder[1]=x.fixtureOrder[0];}],
  ['changed binding',x=>{x.attempts[8].bindings.hostSha256='b'.repeat(64);}],
  ['malformed binding',x=>{x.bindings.hostSha256='bad';}],
  ['missing sample',x=>x.attempts[0].samples.pop()],
  ['sparse sample',x=>{delete x.attempts[0].samples[3];}],
  ['wrong warmup phase',x=>{x.attempts[0].samples[4].phase='measured';}],
  ['wrong cycle',x=>{x.attempts[0].samples[1].cycle=1;}],
  ['NaN measurement',x=>{x.attempts[0].samples[0].memory.pssKiB=NaN;}],
  ['missing heap',x=>{delete x.attempts[0].samples[0].memory.nativeHeap;}],
  ['forged pass',x=>{x.attempts[0].samples[54].memory.pssKiB=200;}],
  ['heap growth',x=>{x.attempts[0].samples[54].memory.nativeHeap.allocatedKiB=200;}],
  ['warmup budget exceedance',x=>{x.attempts[0].samples[0].memory.rssKiB=100000;}],
  ['false summary',x=>{x.attempts[0].result.pss={passed:true};}],
  ['release claim',x=>{x.attempts[0].result.releaseAcceptance=true;}],
  ['null attempt',x=>{x.attempts[0]=null;}],
]) test('rejects '+name,()=>{const x=input();mutate(x);assert.throws(()=>evaluateRetainedRunGroup(x));});
