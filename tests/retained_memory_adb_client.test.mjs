import test from 'node:test';
import assert from 'node:assert/strict';
import {createCollectorClient} from '../scripts/repository/android/retained-memory/adb-client.mjs';
const base={adbPath:'/synthetic/adb',serial:'synthetic-device',port:5500,guard:async()=>{}};
test('every command binds explicit transport and bounded execution',async()=>{
  const calls=[];const c=createCollectorClient({...base,execute:async(...args)=>{calls.push(args);return 'ok';}});
  assert.equal(await c.text(['shell','ps','-A','-o','PID,NAME']),'ok');
  assert.deepEqual(calls[0][1].slice(0,4),['-P','5500','-s','synthetic-device']);
  assert.equal(calls[0][2].timeout,15000);
});
for(const args of [['kill-server'],['shell','rm','-rf','/data'],['shell','cat','/proc/1/stat;echo'],['shell','input','tap','1','2'],['install','fixture.apk']])
  test('rejects non-collector operation '+args[0],async()=>{
    let called=false;const c=createCollectorClient({...base,execute:async()=>{called=true;}});
    await assert.rejects(c.text(args));assert.equal(called,false);
    await assert.rejects(c.text(['shell','ps','-A','-o','PID,NAME']),/already failed/);
  });
test('tap requires explicit enabled context and bounded integer coordinates',async()=>{
  const c=createCollectorClient({...base,allowTap:true,execute:async()=>''});
  assert.equal(await c.text(['shell','input','tap','20','30']),'');
  await assert.rejects(c.text(['shell','input','tap','-1','30']));
});
test('underlying command errors do not expose device identities',async()=>{
  const c=createCollectorClient({...base,execute:async()=>{throw Error('secret serial');}});
  await assert.rejects(c.text(['shell','cat','/proc/11/stat']),e=>!e.message.includes('secret'));
});
test('concurrency invalidates the pending command as well',async()=>{
  let release;const c=createCollectorClient({...base,execute:()=>new Promise(r=>{release=r;})});
  const first=c.text(['shell','cat','/proc/11/stat']);
  await Promise.resolve();
  await assert.rejects(c.text(['shell','cat','/proc/11/status']),/concurrent/);
  release('ok');await assert.rejects(first);
});
test('failed guard prevents execution and guard races fail before command',async()=>{
  let executed=0;
  const c=createCollectorClient({...base,guard:async()=>{throw Error('server missing');},execute:async()=>{executed++;return '';}});
  await assert.rejects(c.text(['shell','ps','-A','-o','PID,NAME']));assert.equal(executed,0);
  let release;const d=createCollectorClient({...base,guard:()=>new Promise(r=>{release=r;}),execute:async()=>{executed++;return '';}});
  const pending=d.text(['shell','ps','-A','-o','PID,NAME']);
  await assert.rejects(d.text(['shell','ps','-A','-o','PID,NAME']));
  release();await assert.rejects(pending);assert.equal(executed,0);
});
