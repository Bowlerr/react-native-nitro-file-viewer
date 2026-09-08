import {test} from 'node:test';
import assert from 'node:assert/strict';
import {launchRetainedHost} from '../scripts/repository/android/retained-memory/launch-host.mjs';
const attempt={fixture:'benchmark-text-5mb.txt',runId:'synthetic_a01'};
test('launch records fixed host operations and stable process generation',async()=>{
  const argsSeen=[],records=[];let tables=0;
  const stat=`42 (host) S ${Array(18).fill('0').join(' ')} 12345\n`;
  const command=async args=>{argsSeen.push(args);if(args[1]==='am')return args[2]==='start'?'Status: ok\n':'';if(args[1]==='ps')return ++tables===1?'PID NAME\n':'PID NAME\n42 nitrofileviewer.example.performance\n';return args[2].endsWith('/stat')?stat:'Pid: 42\nUid: 10001 10001 10001 10001\n';};
  const r=await launchRetainedHost({attempt,command,persist:async(n,v)=>records.push([n,v]),signal:new AbortController().signal});
  assert.equal(r.expectedStartTicks,12345);assert.equal(r.releaseAcceptance,false);assert.equal(records.length,9);assert.equal(argsSeen[0][2],'force-stop');assert.ok(!argsSeen.some(a=>a.includes('clear')||a.includes('install')));
});
test('invalid or cancelled launch never calls a device',async()=>{let count=0;const command=async()=>{count++;};const c=new AbortController();c.abort();await assert.rejects(launchRetainedHost({attempt,command,persist:async()=>{},signal:c.signal}));await assert.rejects(launchRetainedHost({attempt:{...attempt,fixture:'foreign'},command,persist:async()=>{},signal:new AbortController().signal}));assert.equal(count,0);});
test('surviving process prevents start and is preserved as evidence',async()=>{const records=[];let calls=0;await assert.rejects(launchRetainedHost({attempt,command:async()=>++calls===1?'':'PID NAME\n42 nitrofileviewer.example.performance\n',persist:async(n,v)=>records.push(v),signal:new AbortController().signal}),/did not stop/);assert.equal(calls,2);assert.equal(records.length,2);});
