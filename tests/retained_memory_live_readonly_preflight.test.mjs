import test from 'node:test';
import assert from 'node:assert/strict';
import {realpath} from 'node:fs/promises';
import {createLiveReadonlyPreflight} from '../scripts/repository/android/retained-memory/live-readonly-preflight.mjs';
const policy={model:'Pixel 7a',sdk:36,expectedFingerprint:'synthetic-build',minimumBatteryPercent:30,maximumBatteryTemperatureTenthsC:400,maximumThermalStatus:1,minimumUptimeSeconds:10};
const outputs=['Pixel 7a','36','synthetic-build','12345678-1234-1234-1234-123456789abc','100 200',
  'level: 80\nscale: 100\ntemperature: 300','Thermal Status: 0',
  '  mWakefulness=Awake',
  '    KeyguardServiceDelegate\n      showing=false\n      inputRestricted=false\n        mIsShowing=false\n        mInputRestricted=false\n      screenState=SCREEN_STATE_ON\n      interactiveState=INTERACTIVE_STATE_AWAKE\n', '1', '0'];
async function setup(overrides={}) {
  const records=[],calls=[];let index=0,guards=0;
  const options={adbPath:await realpath(process.execPath),serial:'synthetic-device',port:5500,
    guard:async()=>{guards++;},execute:async(file,args,opts)=>{calls.push({file,args,opts});return outputs[index++];},
    persist:async(name,value)=>{records.push({name,value});},...overrides};
  return {client:await createLiveReadonlyPreflight(options),records,calls,guards:()=>guards};
}
test('named readonly commands bind transport and persist all raw before result',async()=>{
  const x=await setup();const r=await x.client.collect(policy);
  assert.equal(r.releaseAcceptance,false);assert.equal(x.guards(),22);assert.equal(x.calls.length,11);
  assert.equal(x.records.at(-1).name,'device-conditions');
  for(const call of x.calls){assert.deepEqual(call.args.slice(0,4),['-P','5500','-s','synthetic-device']);assert.equal(call.opts.shell,false);assert.equal(call.opts.timeout,15000);}
  assert.deepEqual(x.calls.at(-1).args.slice(4),['shell','settings','get','global','wifi_on']);
});
test('identity mismatch preserves all observations and sanitized failure',async()=>{
  const x=await setup();await assert.rejects(x.client.collect({...policy,expectedFingerprint:'foreign'}));
  assert.equal(x.records.length,12);assert.equal(x.records.at(-1).name,'device-preflight-failure');
});
test('changed post guard retains output and stops further commands',async()=>{
  let guards=0;const x=await setup({guard:async()=>{if(++guards===2)throw Error('private serial');}});
  await assert.rejects(x.client.collect(policy),e=>!e.message.includes('private'));
  assert.equal(x.calls.length,1);assert.equal(x.records[0].value.postGuardSucceeded,false);
});
test('command failure retains bounded partial stdout but never error text',async()=>{
  const x=await setup({execute:async()=>{throw Object.assign(Error('private serial'),{stdout:'partial'});}});
  await assert.rejects(x.client.collect(policy));assert.equal(x.records[0].value.raw,'partial');assert.equal(x.guards(),2);
  assert.ok(!JSON.stringify(x.records).includes('private'));
});
test('overlap invalidates pending collection before executing',async()=>{
  let release;const x=await setup({guard:()=>new Promise(r=>{release=r;})});
  const pending=x.client.collect(policy);await assert.rejects(x.client.collect(policy));release();
  await assert.rejects(pending);assert.equal(x.calls.length,0);
});
test('failed persistence stops collection',async()=>{
  const x=await setup({persist:async()=>{throw Error('storage');}});await assert.rejects(x.client.collect(policy));assert.equal(x.calls.length,1);
});
test('noncanonical binary rejected without executing',async()=>{
  await assert.rejects(createLiveReadonlyPreflight({adbPath:'/missing/../binary',serial:'synthetic',port:5500,guard:async()=>{},execute:async()=>'',persist:async()=>{}}));
});
