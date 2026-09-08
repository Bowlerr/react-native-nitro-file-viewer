import {lstat,realpath} from 'node:fs/promises';
import path from 'node:path';
import {parseDisplayConditions,validateDeviceConditions} from './device-conditions.mjs';

const commands=Object.freeze({
  model:['shell','getprop','ro.product.model'],
  sdk:['shell','getprop','ro.build.version.sdk'],
  fingerprint:['shell','getprop','ro.build.fingerprint'],
  bootId:['shell','cat','/proc/sys/kernel/random/boot_id'],
  uptime:['shell','cat','/proc/uptime'],
  battery:['shell','dumpsys','battery'],
  thermal:['shell','dumpsys','thermalservice'],
  power:['shell','dumpsys','power'],
  windowPolicy:['shell','dumpsys','window','policy'],
  airplaneMode:['shell','settings','get','global','airplane_mode_on'],
  wifiSetting:['shell','settings','get','global','wifi_on'],
});
const bounded=value=>typeof value==='string' && Buffer.byteLength(value)<=1024*1024;
// Inject a bounded shell:false execFile adapter; no execution or server lifecycle
// implementation is supplied here. Guard before/after cannot atomically prevent
// ADB auto-start if an owned server disappears between observation and command.
export async function createLiveReadonlyPreflight({adbPath,serial,port,guard,execute,persist}) {
  if(typeof adbPath!=='string' || !path.isAbsolute(adbPath) ||
    typeof serial!=='string' || !/^[A-Za-z0-9._:-]{1,128}$/u.test(serial) ||
    !Number.isInteger(port) || port<1024 || port>65535 ||
    [guard,execute,persist].some(x=>typeof x!=='function')) throw Error('invalid readonly preflight configuration');
  try {
    const info=await lstat(adbPath);
    if(!info.isFile() || info.isSymbolicLink() || !(info.mode&0o111) ||
      await realpath(adbPath)!==adbPath) throw Error();
  } catch {throw Error('preflight executable is not canonical regular executable');}
  let used=false,failed=false;
  return Object.freeze({
    async collect(policy) {
      if(used) {failed=true;throw Error('readonly preflight already used');}
      used=true;
      const raw={};
      try {
        const registeredPolicy=structuredClone(policy);
        for(const [name,args] of Object.entries(commands)) {
          await guard();
          if(failed) throw Error();
          let output,commandFailed=false,guardFailed=false;
          try {
            output=await execute(adbPath,['-P',String(port),'-s',serial,...args],
              {timeout:15000,maxBuffer:1024*1024,encoding:'utf8',shell:false,killSignal:'SIGKILL'});
          } catch(error) {
            commandFailed=true;
            // Preserve bounded partial stdout only, never reconstructed commands
            // or stderr that may expose the selected transport identifier.
            if(bounded(error?.stdout)) output=error.stdout;
          }
          try {await guard();} catch {guardFailed=true;}
          if(bounded(output)) {
            await persist('device-'+name,{raw:output,commandSucceeded:!commandFailed,postGuardSucceeded:!guardFailed});
            raw[name]=output;
          }
          if(commandFailed || guardFailed || failed || !bounded(output)) throw Error();
        }
        // All eleven raw observations are durable before semantic validation.
        const display=parseDisplayConditions(raw);
        const result=validateDeviceConditions({...raw,...display},registeredPolicy);
        await persist('device-conditions',{result});
        if(failed) throw Error();
        return result;
      } catch {
        failed=true;
        try {await persist('device-preflight-failure',{message:'readonly device preflight failed',observations:Object.keys(raw)});} catch {}
        throw Error('readonly device preflight failed');
      }
    },
  });
}
