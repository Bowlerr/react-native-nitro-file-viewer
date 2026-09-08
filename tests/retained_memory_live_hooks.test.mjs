import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createLiveHooks} from '../scripts/repository/android/retained-memory/live-hooks.mjs';
import {createBoundedAdbExecutor} from '../scripts/repository/android/retained-memory/bounded-executor.mjs';
import {realpath} from 'node:fs/promises';
const bindings={packageSha256:'a'.repeat(64),hostSha256:'b'.repeat(64),protocolSha256:'c'.repeat(64),collectorSha256:'d'.repeat(64),deviceScopeSha256:'e'.repeat(64)};
function setup(patch={}){const events=[];const c={attempt:{runId:'synthetic_a01'},registration:{bindings},signal:new AbortController().signal,persist:async name=>events.push(name)};const h=createLiveHooks({adbPath:'/synthetic/adb',serial:'synthetic',port:5037,serverGuard:async()=>{},policy:{synthetic:true},bindings,verifyIdentity:async()=>({bindings,installedApkSha256:bindings.hostSha256,verified:true}),executorFactory:()=>async()=>'',preflightFactory:async()=>({collect:async()=>{events.push('conditions');return {releaseAcceptance:false};}}),launch:async()=>{events.push('launch');return {expectedPid:42,expectedStartTicks:10,expectedUid:10001};},clientFactory:opts=>{assert.equal(opts.allowTap,true);events.push('client');return {text:async()=>''};},...patch});return {h,c,events};}
test('verified identity precedes conditions, launch and collector composition',async()=>{const {h,c,events}=setup();const p=await h.preflight(c);assert.deepEqual(p.bindings,bindings);await h.launch(c);await h.createClient(c);assert.deepEqual(events,['live-artifact-identity','conditions','launch','client']);await assert.rejects(h.launch(c));await assert.rejects(h.preflight(c));});
test('installed identity mismatch persists observation and prevents launch',async()=>{const {h,c,events}=setup({verifyIdentity:async()=>({bindings,installedApkSha256:'f'.repeat(64),verified:true})});await assert.rejects(h.preflight(c));await assert.rejects(h.launch(c));assert.deepEqual(events,['live-artifact-identity']);});
test('abort, foreign bindings, missing preflight and changed signal reject launch',async()=>{for(const mode of ['abort','foreign','missing','signal']){const {h,c}=setup();if(mode==='signal'){await h.preflight(c);c.signal=new AbortController().signal;}if(mode==='abort'){const ctrl=new AbortController();ctrl.abort();c.signal=ctrl.signal;}if(mode==='foreign')c.registration={bindings:{...bindings,hostSha256:'f'.repeat(64)}};await assert.rejects(h.launch(c));}});
test('real helper composition executes only injected fake transport through preflight launch and collector',async()=>{
  const adbPath=await realpath(process.execPath),records=[];let tables=0,commands=0;
  const raw={
    'getprop ro.product.model':'Pixel 7a','getprop ro.build.version.sdk':'36','getprop ro.build.fingerprint':'synthetic/build',
    'cat /proc/sys/kernel/random/boot_id':'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee','cat /proc/uptime':'130.20 90.00',
    'dumpsys battery':'level: 80\nscale: 100\ntemperature: 300','dumpsys thermalservice':'Thermal Status: 0',
    'dumpsys power':'  mWakefulness=Awake\n',
    'dumpsys window policy':'    KeyguardServiceDelegate\n      showing=false\n      inputRestricted=false\n      screenState=SCREEN_STATE_ON\n      interactiveState=INTERACTIVE_STATE_AWAKE\n      KeyguardStateMonitor\n        mIsShowing=false\n        mInputRestricted=false\n    Looper state:\n',
    'settings get global airplane_mode_on':'1',
    'settings get global wifi_on':'0',
  };
  const run=async(file,args)=>{commands++;assert.equal(file,adbPath);assert.deepEqual(args.slice(0,4),['-P','5037','-s','synthetic']);const a=args.slice(5),key=a.join(' ');if(Object.hasOwn(raw,key))return raw[key];if(a[0]==='am')return a[1]==='start'?'Status: ok\n':'';if(a[0]==='ps')return ++tables===1?'PID NAME\n':'PID NAME\n42 nitrofileviewer.example.performance\n';if(a[0]==='cat')return a[1].endsWith('/stat')?`42 (host) S ${Array(18).fill('0').join(' ')} 12345\n`:'Pid: 42\nUid: 10001 10001 10001 10001\n';throw Error('Unexpected fake command');};
  const h=createLiveHooks({adbPath,serial:'synthetic',port:5037,serverGuard:async()=>{},bindings,
    policy:{model:'Pixel 7a',sdk:36,expectedFingerprint:'synthetic/build',minimumBatteryPercent:30,maximumBatteryTemperatureTenthsC:350,maximumThermalStatus:0,minimumUptimeSeconds:120},
    verifyIdentity:async()=>({bindings,installedApkSha256:bindings.hostSha256,verified:true}),executorFactory:options=>createBoundedAdbExecutor({...options,run})});
  const c={attempt:{runId:'synthetic_a01',fixture:'benchmark-text-5mb.txt'},registration:{bindings},signal:new AbortController().signal,persist:async(name,value)=>records.push({name,value})};
  const p=await h.preflight(c);assert.equal(p.conditions.unlocked,true);
  const identity=await h.launch({...c,preflight:p});assert.equal(identity.expectedPid,42);
  const client=await h.createClient({...c,preflight:p,launch:identity});await client.text(['shell','ps','-A','-o','PID,NAME']);
  assert.equal(commands,21);assert.equal(records.length,22);assert.equal(records[0].name,'live-artifact-identity');
});
