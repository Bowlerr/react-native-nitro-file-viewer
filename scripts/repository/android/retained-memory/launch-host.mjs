import {parseScopeTable,parseProcessIdentity} from './process-scope.mjs';
const PACKAGE='nitrofileviewer.example.performance';
const fixtures=new Set(['benchmark-text-5mb.txt','benchmark-csv-100k.csv','benchmark-pdf-10mb.pdf','benchmark-document-50-pages.docx','benchmark-spreadsheet-100k-cells.xlsx','benchmark-presentation-100-slides.pptx']);
// Caller provides a bounded, explicit-device, server-guarded command executor.
// No install, data clear, server action or restoration. Force-stop affects only
// this test host; failed attempts must never be retried by the caller.
export async function launchRetainedHost({attempt,command,persist,signal}) {
  if(!attempt||!fixtures.has(attempt.fixture)||!/^[A-Za-z0-9_-]{1,64}$/u.test(attempt.runId)||typeof command!=='function'||typeof persist!=='function'||!signal)
    throw Error('invalid explicit host launch');
  let sequence=0;
  async function run(args){
    signal.throwIfAborted();
    const raw=await command(args,{signal});
    if(typeof raw!=='string'||raw.length>1024*1024)throw Error('invalid launch observation');
    await persist('launch-observation-'+String(++sequence).padStart(2,'0'),{args,raw});
    signal.throwIfAborted();
    return raw;
  }
  await run(['shell','am','force-stop',PACKAGE]);
  const stopped=parseScopeTable(await run(['shell','ps','-A','-o','PID,NAME']));
  if(stopped.some(p=>p.name===PACKAGE||p.name.startsWith(PACKAGE+':')))throw Error('test host did not stop');
  const launch=await run(['shell','am','start','-W','-n',PACKAGE+'/nitrofileviewer.example.MainActivity','--es','nitroPerformanceFixture',attempt.fixture,'--es','nitroPerformanceRunId',attempt.runId]);
  if(!/^Status: ok\s*$/mu.test(launch)||/^Error:|^Warning:/mu.test(launch))throw Error('host launch did not report clean success');
  const before=parseScopeTable(await run(['shell','ps','-A','-o','PID,NAME']));
  const related=before.filter(p=>p.name===PACKAGE||p.name.startsWith(PACKAGE+':'));
  if(related.length!==1||related[0].name!==PACKAGE)throw Error('unexpected startup process scope');
  const pid=related[0].pid;
  const stat=await run(['shell','cat',`/proc/${pid}/stat`]);
  const status=await run(['shell','cat',`/proc/${pid}/status`]);
  const identity=parseProcessIdentity(stat,status,pid);
  const after=parseScopeTable(await run(['shell','ps','-A','-o','PID,NAME'])).filter(p=>p.name===PACKAGE||p.name.startsWith(PACKAGE+':'));
  if(JSON.stringify(after)!==JSON.stringify(related))throw Error('startup scope changed');
  const finalIdentity=parseProcessIdentity(await run(['shell','cat',`/proc/${pid}/stat`]),await run(['shell','cat',`/proc/${pid}/status`]),pid);
  if(JSON.stringify(identity)!==JSON.stringify(finalIdentity))throw Error('startup generation changed');
  return {expectedPid:pid,expectedStartTicks:identity.startTicks,expectedUid:identity.uid,claim:'TEST_HOST_LAUNCH_IDENTITY_ONLY',releaseAcceptance:false};
}
