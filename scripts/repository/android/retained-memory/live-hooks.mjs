import {isDeepStrictEqual} from 'node:util';
import {createBoundedAdbExecutor} from './bounded-executor.mjs';
import {createLiveReadonlyPreflight} from './live-readonly-preflight.mjs';
import {launchRetainedHost} from './launch-host.mjs';
import {createCollectorClient} from './adb-client.mjs';

// Composition only: installation and artifact/source registration must already
// be complete. verifyIdentity must recheck the installed APK, frozen bindings,
// source/tool identities and available storage, not merely echo these values.
export function createLiveHooks({adbPath,serial,port,serverGuard,policy,bindings,verifyIdentity,
  executorFactory=createBoundedAdbExecutor,preflightFactory=createLiveReadonlyPreflight,
  launch=launchRetainedHost,clientFactory=createCollectorClient}) {
  if([serverGuard,verifyIdentity,executorFactory,preflightFactory,launch,clientFactory].some(f=>typeof f!=='function'))throw Error('missing live hook dependency');
  const expected=structuredClone(bindings),registeredPolicy=structuredClone(policy);
  const states=new Map();
  const checkContext=c=>{if(!c?.attempt?.runId||!c.signal||typeof c.persist!=='function'||!isDeepStrictEqual(c.registration?.bindings,expected))throw Error('foreign live hook context');c.signal.throwIfAborted();};
  function state(c,phase){checkContext(c);const s=states.get(c.attempt.runId);if(!s||s.phase!==phase||s.signal!==c.signal)throw Error('out-of-order live hook');return s;}
  return Object.freeze({
    async preflight(c){
      checkContext(c);if(states.has(c.attempt.runId))throw Error('duplicate live preflight');
      const s={phase:'checking',signal:c.signal};states.set(c.attempt.runId,s);
      try{
        const guard=async()=>{c.signal.throwIfAborted();await serverGuard();c.signal.throwIfAborted();};
        await guard();
        const identity=await verifyIdentity(c);
        await c.persist('live-artifact-identity',identity);
        if(!isDeepStrictEqual(identity?.bindings,expected)||identity.installedApkSha256!==expected.hostSha256||identity.verified!==true)throw Error('live identity verification failed');
        await guard();
        s.guard=guard;s.execute=executorFactory({adbPath,serial,port,guard,signal:c.signal});
        const preflight=await preflightFactory({adbPath,serial,port,guard,execute:s.execute,persist:c.persist});
        const conditions=await preflight.collect(registeredPolicy);
        await guard();s.phase='ready';
        return {bindings:structuredClone(expected),identity,conditions,releaseAcceptance:false};
      }catch{ s.phase='failed';throw Error('live preflight failed'); }
    },
    async launch(c){
      const s=state(c,'ready');s.phase='launching';
      try{
        const command=args=>s.execute(adbPath,['-P',String(port),'-s',serial,...args],{timeout:15000,maxBuffer:1024*1024});
        const result=await launch({attempt:c.attempt,command,persist:c.persist,signal:c.signal});
        await s.guard();s.phase='launched';return result;
      }catch{s.phase='failed';throw Error('live launch failed');}
    },
    async createClient(c){
      const s=state(c,'launched');s.phase='collecting';
      try{return clientFactory({adbPath,serial,port,guard:s.guard,execute:s.execute,allowTap:true});}
      catch{s.phase='failed';throw Error('live collector creation failed');}
    },
  });
}
