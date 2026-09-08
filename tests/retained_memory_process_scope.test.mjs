import test from 'node:test';
import assert from 'node:assert/strict';
import {observeOpenScope, parseProcessIdentity, verifyObservedWorkersExited} from '../scripts/repository/android/retained-memory/process-scope.mjs';
const name = 'nitrofileviewer.example.performance';
const stat = (pid,start=123) => pid + ' (synthetic) S ' + Array(18).fill('0').join(' ') + ' ' + start;
const status = (pid,uid=10001) => `Pid:\t${pid}\nUid:\t${uid}\t${uid}\t${uid}\t${uid}\n`;
function client({worker=true, uid=10001, unreadable=false, restart=false, unexpected=false, workerName=name+':nitro_file_viewer_office', tableChanges=false}={}) {
  let workerReads=0;
  let tableReads=0;
  return {text: async args => {
    if(args[1]==='ps') {tableReads++;return `PID NAME\n11 ${name}\n` + (worker ? `${tableChanges && tableReads>1 ? 14:12} ${workerName}\n` : '') + (unexpected? `13 ${name}:unknown\n`:'');}
    const pid=Number(args[2].split('/')[2]);
    if (unreadable && pid===12) throw Error('metadata unavailable');
    if(args[2].endsWith('/stat')) {
      if(pid===12) workerReads++;
      return stat(pid, restart && workerReads>1 && pid===12 ? 124:123);
    }
    return status(pid,pid===12?uid:10001);
  }};
}
const main={pid:11,startTicks:123,uid:10001};
test('observes same-UID Office worker and verifies subsequent absence',async()=>{
  const scope=await observeOpenScope(client(),'office',main);
  assert.equal(scope.processes.length,2);
  assert.equal(verifyObservedWorkersExited(`PID NAME\n11 ${name}\n`,scope).observedWorkers,1);
  assert.throws(()=>verifyObservedWorkersExited(`PID NAME\n11 ${name}\n12 unrelated\n`,scope));
});
for(const suffix of ['',':nfv_pdf_0123456789abcdef0123456789abcdef'])
  test('PDF declared process'+suffix+' requires different UID',async()=>{
    const workerName=name+':nitro_file_viewer_pdf'+suffix;
    const scope=await observeOpenScope(client({workerName,uid:99001}),'pdf',main);
    assert.equal(scope.processes[1].uid,99001);
    await assert.rejects(observeOpenScope(client({workerName}),'pdf',main));
  });
test('PDF lookalike process and changing scope are rejected',async()=>{
  await assert.rejects(observeOpenScope(client({workerName:name+':nitro_file_viewer_pdf_other',uid:99001}),'pdf',main));
  await assert.rejects(observeOpenScope(client({tableChanges:true}),'office',main));
  await assert.rejects(observeOpenScope(client(),'office',{...main,startTicks:124}));
});
test('replacement worker after close is not mistaken for exit',async()=>{
  const scope=await observeOpenScope(client(),'office',main);
  assert.throws(()=>verifyObservedWorkersExited(`PID NAME\n11 ${name}\n14 ${name}:nitro_file_viewer_office\n`,scope));
});
for(const [label,options] of [['missing',{worker:false}],['UID mismatch',{uid:10002}],['unreadable',{unreadable:true}],['restart',{restart:true}],['unexpected',{unexpected:true}]])
  test(label+' worker is not treated as complete coverage',async()=>assert.rejects(observeOpenScope(client(options),'office',main)));
test('in-process renderer requires no worker',async()=>{
  assert.equal((await observeOpenScope(client({worker:false}),'in-process',main)).processes.length,1);
  await assert.rejects(observeOpenScope(client(),'in-process',main));
});
test('metadata rejects duplicate identity, zombies and missing UID',()=>{
  assert.throws(()=>parseProcessIdentity(stat(11),status(11)+'Pid: 11\n',11));
  assert.throws(()=>parseProcessIdentity(stat(11).replace(' S ',' Z '),status(11),11));
  assert.throws(()=>parseProcessIdentity(stat(11),'Pid: 11\n',11));
});
