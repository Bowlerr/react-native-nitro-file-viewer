import {execFile} from 'node:child_process';
const PKG='nitrofileviewer.example.performance';
const fixtures=new Set(['benchmark-text-5mb.txt','benchmark-csv-100k.csv','benchmark-pdf-10mb.pdf','benchmark-document-50-pages.docx','benchmark-spreadsheet-100k-cells.xlsx','benchmark-presentation-100-slides.pptx']);
function allowed(a) {
  const exact=[['shell','ps','-A','-o','PID,NAME'],['shell','am','force-stop',PKG],
    ['exec-out','uiautomator','dump','/dev/tty'],
    ...['ro.product.model','ro.build.version.sdk','ro.build.fingerprint'].map(x=>['shell','getprop',x]),
    ...['/proc/sys/kernel/random/boot_id','/proc/uptime'].map(x=>['shell','cat',x]),
    ...['battery','thermalservice','power'].map(x=>['shell','dumpsys',x]),
    ['shell','dumpsys','window','policy'],['shell','settings','get','global','airplane_mode_on'],['shell','settings','get','global','wifi_on']];
  if(exact.some(x=>JSON.stringify(x)===JSON.stringify(a)))return true;
  if(a.length===3&&a[0]==='shell'&&a[1]==='cat'&&/^\/proc\/[1-9][0-9]{0,9}\/(stat|status)$/u.test(a[2]))return true;
  if(a.length===4&&a.slice(0,3).join(' ')==='shell dumpsys meminfo'&&/^[1-9][0-9]{0,9}$/u.test(a[3]))return true;
  if(a.length===5&&a.slice(0,3).join(' ')==='shell input tap'&&a.slice(3).every(x=>/^(0|[1-9][0-9]{0,4})$/u.test(x)))return true;
  return a.length===12&&a.slice(0,6).join(' ')==='shell am start -W -n '+PKG+'/nitrofileviewer.example.MainActivity'&&
    a[6]==='--es'&&a[7]==='nitroPerformanceFixture'&&fixtures.has(a[8])&&a[9]==='--es'&&a[10]==='nitroPerformanceRunId'&&/^[A-Za-z0-9_-]{1,64}$/u.test(a[11]);
}
function execute(file,args,options){return new Promise((resolve,reject)=>execFile(file,args,options,(error,stdout)=>{if(error){const safe=Error('bounded ADB command failed');if(typeof stdout==='string'&&Buffer.byteLength(stdout)<=options.maxBuffer)safe.stdout=stdout;reject(safe);}else resolve(stdout);}));}

// Explicit existing transport only. No install, pairing, arbitrary shell,
// settings mutation, device fallback or explicit server lifecycle commands.
// Pre/post guards cannot eliminate the SDK's server auto-start race.
export function createBoundedAdbExecutor({adbPath,serial,port,guard,signal,run=execute}) {
  if(typeof adbPath!=='string'||!adbPath.startsWith('/')||typeof serial!=='string'||!/^[A-Za-z0-9._:-]{1,128}$/u.test(serial)||
    !Number.isInteger(port)||port<1024||port>65535||typeof guard!=='function'||typeof run!=='function'||!signal||typeof signal.throwIfAborted!=='function')throw Error('invalid bounded executor');
  let busy=false,failed=false;
  return async(file,args,options={})=>{
    if(busy){failed=true;throw Error('overlapping ADB execution');}
    if(failed)throw Error('ADB execution already failed');
    busy=true;
    try{
      signal.throwIfAborted();
      if(file!==adbPath||!Array.isArray(args)||!args.every(x=>typeof x==='string')||
        JSON.stringify(args.slice(0,4))!==JSON.stringify(['-P',String(port),'-s',serial])||!allowed(args.slice(4)))throw Error('command not allowed');
      args=[...args]; // Bind arguments before the first guard await.
      const timeout=options.timeout??15000,maxBuffer=options.maxBuffer??1024*1024;
      if(!Number.isInteger(timeout)||timeout<=0||timeout>30000||!Number.isInteger(maxBuffer)||maxBuffer<=0||maxBuffer>2*1024*1024)throw Error('invalid bounds');
      await guard();signal.throwIfAborted();if(failed)throw Error();
      let result,error;
      try{result=await run(file,args,{timeout,maxBuffer,signal,encoding:'utf8',shell:false,killSignal:'SIGKILL'});}catch(e){error=e;}
      await guard();signal.throwIfAborted();
      if(failed||error||typeof result!=='string'||Buffer.byteLength(result)>maxBuffer)throw error??Error('invalid output');
      return result;
    }catch(error){failed=true;const safe=Error('bounded explicit-device execution failed');if(typeof error?.stdout==='string'&&Buffer.byteLength(error.stdout)<=1024*1024)safe.stdout=error.stdout;throw safe;}
    finally{busy=false;}
  };
}
