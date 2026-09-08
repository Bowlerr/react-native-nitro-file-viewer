import { execFile } from 'node:child_process';

const PACKAGE = 'nitrofileviewer.example.performance';
// Collector transport only: no explicit server lifecycle, pairing, install, launch,
// deletion, settings, arbitrary shell or fallback to another device.
// The SDK can auto-start a server if it disappears between guard and command;
// the post-command identity guard rejects that run. This is not an atomic
// guarantee against server lifecycle races.
export function createCollectorClient({adbPath,serial,port,guard,allowTap=false,execute=run}) {
  if(typeof adbPath !== 'string' || !adbPath.startsWith('/') ||
    typeof serial !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/u.test(serial) ||
    !Number.isInteger(port) || port<1024 || port>65535 || typeof allowTap !== 'boolean' || typeof guard!=='function')
    throw new Error('invalid explicit collector transport');
  let inFlight=false;
  let failed=false;
  return Object.freeze({
    async text(args) {
      if(failed) throw new Error('collector transport already failed');
      if(inFlight) {failed=true;throw new Error('concurrent collector commands rejected');}
      if(!Array.isArray(args) || !args.every(x=>typeof x==='string')) {
        failed=true;throw new Error('invalid collector command');
      }
      const encoded=JSON.stringify(args);
      const exact=[
        ['exec-out','uiautomator','dump','/dev/tty'],
        ['shell','ps','-A','-o','PID,NAME'],
      ].some(x=>JSON.stringify(x)===encoded);
      const proc=args.length===3 && args[0]==='shell' && args[1]==='cat' &&
        /^\/proc\/[1-9][0-9]{0,9}\/(stat|status)$/u.test(args[2]);
      const memory=args.length===4 && args[0]==='shell' && args[1]==='dumpsys' && args[2]==='meminfo' && /^[1-9][0-9]{0,9}$/u.test(args[3]);
      const tap=allowTap && args.length===5 && args.slice(0,3).join(' ')==='shell input tap' &&
        args.slice(3).every(x=>/^(0|[1-9][0-9]{0,4})$/u.test(x));
      if(!exact&&!proc&&!memory&&!tap) {failed=true;throw new Error('collector command not allowlisted');}
      inFlight=true;
      try {
        await guard();
        if(failed) throw new Error('collector transport invalidated during guard');
        const output=await execute(adbPath,['-P',String(port),'-s',serial,...args],{
          timeout:args[0]==='exec-out'?30000:15000,maxBuffer:2*1024*1024,
        });
        await guard();
        if(failed) throw new Error('collector transport invalidated');
        if(typeof output!=='string' || Buffer.byteLength(output)>2*1024*1024)
          throw new Error('invalid bounded collector output');
        return output;
      } catch {
        failed=true;
        // Underlying error may contain a private serial/address; callers retain
        // a sanitized failure, never execFile's reconstructed command string.
        throw new Error('collector command failed or exceeded its bound');
      } finally {inFlight=false;}
    },
    packageName:PACKAGE,
  });
}
function run(file,args,options) {
  return new Promise((resolve,reject)=>execFile(file,args,{
    ...options,encoding:'utf8',killSignal:'SIGKILL',shell:false,
  },(error,stdout)=>error?reject(error):resolve(stdout)));
}
