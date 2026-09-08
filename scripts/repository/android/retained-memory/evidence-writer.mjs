import {lstat,realpath,mkdir,open,readFile,readdir,chmod} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const safe = value => typeof value==='string' && /^[A-Za-z0-9_-]{1,64}$/u.test(value);
function check(ok,message) {if(!ok) throw new Error(message);}
function canonical(value, seen=new Set()) {
  if(value===null || typeof value==='string' || typeof value==='boolean') return value;
  if(typeof value==='number') {check(Number.isFinite(value),'nonfinite JSON');return value;}
  check(typeof value==='object' && !seen.has(value),'invalid or cyclic JSON');
  seen.add(value);
  let result;
  if(Array.isArray(value)) {
    check(Array.from({length:value.length},(_,i)=>i).every(i=>Object.hasOwn(value,i)), 'sparse JSON array');
    result=value.map(v=>canonical(v,seen));
  } else {
    check(Object.getPrototypeOf(value)===Object.prototype || Object.getPrototypeOf(value)===null,'nonplain JSON');
    result=Object.create(null);
    for(const key of Object.keys(value).sort()) {
      const descriptor=Object.getOwnPropertyDescriptor(value,key);
      check(descriptor && 'value' in descriptor,'JSON accessor');
      result[key]=canonical(descriptor.value,seen);
    }
  }
  seen.delete(value);return result;
}
const encode = value => Buffer.from(JSON.stringify(canonical(value))+'\n');
async function syncDirectory(directory) {const handle=await open(directory,'r');try{await handle.sync();}finally{await handle.close();}}

// Caller owns preflight and the existing root. No cleanup or overwrite occurs.
export async function createEvidenceWriter({root,runId}) {
  check(typeof root==='string' && path.isAbsolute(root) && safe(runId),'invalid evidence destination');
  const info=await lstat(root);
  check(info.isDirectory() && !info.isSymbolicLink() && await realpath(root)===path.resolve(root),'root must be canonical nonsymlink directory');
  const directory=path.join(root,runId);
  await mkdir(directory,{mode:0o700}); // Existing targets, including symlinks, fail.
  await syncDirectory(root);
  let busy=false, failed=false, sealed=false;
  const records=[];
  async function exclusive(name,bytes) {
    const handle=await open(path.join(directory,name),'wx',0o600);
    try {await handle.writeFile(bytes);await handle.sync();} finally {await handle.close();}
    await syncDirectory(directory);
  }
  function enter(allowFailed=false) {
    check(!sealed,'evidence already sealed');
    if(busy) {failed=true;throw new Error('overlapping evidence operations');}
    check(allowFailed || !failed,'evidence writer failed');busy=true;
  }
  return Object.freeze({directory,
    async persist(name,value) {
      enter();
      try {
        check(safe(name) && !['ledger','seal'].includes(name),'invalid record name');
        const bytes=encode(value); // Snapshot before the first await.
        await exclusive(name+'.json',bytes);
        check(!failed,'evidence invalidated during write');
        records.push({name:name+'.json',sha256:digest(bytes),bytes:bytes.length});
      } catch(error) {failed=true;throw error;} finally {busy=false;}
    },
    async seal({status}) {
      enter(status==='failed');
      try {
        check(status==='complete' || status==='failed','invalid seal status');
        check(status!=='complete' || (!failed && records.some(r=>r.name==='final.json') && !records.some(r=>r.name==='failure.json')),'complete seal lacks clean final record');
        const names=(await readdir(directory)).sort();
        // Failure after a partial exclusive write is preserved, never hidden.
        const replay=[];
        for(const name of names) {
          check(/^[A-Za-z0-9_-]{1,64}\.json$/u.test(name) && !['ledger.json','seal.json'].includes(name),'unexpected evidence file');
          const info=await lstat(path.join(directory,name));
          check(info.isFile() && !info.isSymbolicLink(),'nonregular evidence');
          const bytes=await readFile(path.join(directory,name));
          const entry={name,sha256:digest(bytes),bytes:bytes.length};
          const recorded=records.find(r=>r.name===name);
          check(!recorded || recorded.sha256===entry.sha256 && recorded.bytes===entry.bytes,'record hash changed');
          check(status==='failed' || recorded,'unrecorded evidence');
          replay.push({...entry,completedWrite:!!recorded});
        }
        check(records.every(r=>names.includes(r.name)),'record disappeared');
        const ledger=encode({runId,status,records:replay});
        await exclusive('ledger.json',ledger);
        for(const entry of replay) check(digest(await readFile(path.join(directory,entry.name)))===entry.sha256,'seal replay mismatch');
        check(digest(await readFile(path.join(directory,'ledger.json')))===digest(ledger),'ledger replay mismatch');
        check(status==='failed' || !failed,'seal invalidated by overlapping operation');
        await exclusive('seal.json',encode({runId,status,ledgerSha256:digest(ledger),recordCount:replay.length,claim:'LOCAL_RECORD_HASH_REPLAY_ONLY'}));
        for(const name of [...names,'ledger.json','seal.json']) await chmod(path.join(directory,name),0o400);
        await syncDirectory(directory);
        await chmod(directory,0o500);
        await syncDirectory(root);
        check(status==='failed' || !failed,'seal invalidated by overlapping operation');
        sealed=true;
        return {directory,status,ledgerSha256:digest(ledger),recordCount:replay.length};
      } catch(error) {failed=true;throw error;} finally {busy=false;}
    },
  });
}
