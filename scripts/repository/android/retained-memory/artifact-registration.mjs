import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {lstat,realpath,open} from 'node:fs/promises';
import {resolve,relative,sep} from 'node:path';
import {verifyRunArtifacts} from './preflight.mjs';

// Creates a fresh identity inventory before a run. It does not assert that the
// caller's collectorFiles list is a complete dependency closure; review that list
// before preregistration. Never updates an existing manifest or device state.
export async function registerArtifacts({root, output, paths, collectorFiles}) {
  const canonical=await realpath(root);
  if (!Array.isArray(collectorFiles) || collectorFiles.length===0 || new Set(collectorFiles).size!==collectorFiles.length)
    throw Error('invalid collector source inventory');
  async function identity(input) {
    if(typeof input!=='string')throw Error('invalid artifact path');
    const file=resolve(canonical,input);
    if(!file.startsWith(canonical+sep)||await realpath(file)!==file)throw Error('artifact path escape or symlink');
    const before=await lstat(file);
    if(!before.isFile()||before.size<=0||before.size>4*1024**3)throw Error('invalid artifact size/type');
    const hash=createHash('sha256');
    for await(const chunk of createReadStream(file,{start:0,end:before.size-1}))hash.update(chunk);
    const after=await lstat(file);
    if(before.ino!==after.ino||before.dev!==after.dev||before.size!==after.size||before.mtimeMs!==after.mtimeMs)throw Error('artifact changed during registration');
    return {path:relative(canonical,file),bytes:before.size,sha256:hash.digest('hex')};
  }
  const target=resolve(canonical,output);
  const parent=resolve(target,'..');
  if(!target.startsWith(canonical+sep)||await realpath(parent)!==parent)throw Error('manifest destination escapes root');
  const sources=[];
  for(const file of [...collectorFiles].sort())sources.push(await identity(file));
  const sourceBytes=Buffer.from(JSON.stringify({schemaVersion:1,sources})+'\n');
  const sourceManifest=target+'.collector.json';
  async function exclusive(file,bytes){const handle=await open(file,'wx',0o400);try{await handle.writeFile(bytes);await handle.sync();}finally{await handle.close();}}
  await exclusive(sourceManifest,sourceBytes);
  const artifacts={};
  for(const [name,file] of Object.entries(paths))artifacts[name]=await identity(file);
  artifacts.collectorManifest=await identity(sourceManifest);
  const verified=await verifyRunArtifacts(canonical,artifacts);
  // Revalidate source bytes after artifact hashing to reject concurrent edits.
  for(const source of sources){const current=await identity(source.path);if(current.sha256!==source.sha256||current.bytes!==source.bytes)throw Error('collector source changed');}
  const value={schemaVersion:1,artifacts,verified,claim:'LOCAL_ARTIFACT_IDENTITY_ONLY',releaseAcceptance:false};
  await exclusive(target,Buffer.from(JSON.stringify(value,null,2)+'\n'));
  return value;
}
