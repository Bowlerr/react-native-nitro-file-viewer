import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, realpath } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { execFile } from 'node:child_process';

export async function verifyArtifactFile(path, expected) {
  if(!expected || !/^[0-9a-f]{64}$/u.test(expected.sha256) ||
    !Number.isSafeInteger(expected.bytes) || expected.bytes<=0 || expected.bytes>4*1024**3)
    throw new Error('invalid preregistered artifact identity');
  const before=await lstat(path);
  if(!before.isFile() || before.isSymbolicLink() || before.size!==expected.bytes)
    throw new Error('artifact is not the expected regular file');
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(path,{start:0,end:before.size-1})) hash.update(chunk);
  const after=await lstat(path);
  if(before.ino!==after.ino || before.dev!==after.dev || before.size!==after.size ||
    before.mtimeMs!==after.mtimeMs || hash.digest('hex')!==expected.sha256)
    throw new Error('artifact changed or hash mismatch');
  return {sha256:expected.sha256,bytes:expected.bytes};
}

// Manifest is preregistered by the runner before any device mutation. Hashing
// files proves identity only, not safety, provenance, licensing or approval.
export async function verifyRunArtifacts(root, artifacts) {
  const canonical=await realpath(root);
  const required=['npm','sbom','libreofficeAar','pdfiumAar','hostApk','fixtureManifest','collectorManifest'];
  if(!artifacts || required.some(key=>!Object.hasOwn(artifacts,key))) throw new Error('incomplete artifact manifest');
  const results={};
  for(const [key,entry] of Object.entries(artifacts)) {
    if(!/^[A-Za-z][A-Za-z0-9]{0,63}$/u.test(key) || typeof entry?.path!=='string') throw new Error('invalid artifact entry');
    const path=resolve(canonical,entry.path);
    if(!path.startsWith(canonical+sep) || await realpath(path)!==path) throw new Error('artifact escapes canonical repository');
    results[key]=await verifyArtifactFile(path,entry);
  }
  if(results.npm.sha256!=='81d6359e11970a172dc68ca4cb582727c0ac2377a68fc7404547bc86860c3682' ||
    results.sbom.sha256!=='28208a42a4264fb39d075f4a209e491ab68ac2e24b53f8e7a31410f477811ed2' ||
    results.libreofficeAar.sha256!=='ece87a692c22646c3020598664107a32ddfe21272327ae59f23257059e73424c' ||
    results.pdfiumAar.sha256!=='24539184a898162e50f0f2b5f433b1a5ba43ad4f2a0c76924d01a0571356f625')
    throw new Error('artifact manifest is not frozen Package E');
  return results;
}

function command(file,args) {
  return new Promise((resolve,reject)=>execFile(file,args,{encoding:'utf8',timeout:5000,maxBuffer:1024*1024,shell:false},
    (error,stdout)=>error?reject(new Error('server inspection unavailable')):resolve(stdout)));
}
export async function inspectExistingServer(port) {
  if(!Number.isInteger(port)||port<1024||port>65535) throw new Error('invalid ADB server port');
  const raw=await command('/usr/sbin/lsof',['-nP',`-iTCP:${port}`,'-sTCP:LISTEN','-Fpcun']);
  let current;const records=[];
  for(const line of raw.split('\n')) {
    if(line.startsWith('p')) {current={pid:Number(line.slice(1)),addresses:[]};records.push(current);}
    else if(current && line.startsWith('c')) current.command=line.slice(1);
    else if(current && line.startsWith('u')) current.uid=Number(line.slice(1));
    else if(current && line.startsWith('n')) current.addresses.push(line.slice(1));
  }
  if(records.length!==1 || records[0].command!=='adb' || records[0].uid!==process.getuid() ||
    records[0].addresses.length===0 || records[0].addresses.some(x=>!['127.0.0.1:'+port,'[::1]:'+port].includes(x)))
    throw new Error('ADB listener is not a unique current-user loopback server');
  const server=records[0];
  const start=await command('/bin/ps',['-p',String(server.pid),'-o','lstart=']);
  const executable=await command('/usr/sbin/lsof',['-a','-p',String(server.pid),'-d','txt','-Fn']);
  const paths=executable.split('\n').filter(x=>x.startsWith('n')).map(x=>x.slice(1));
  return {...server,start:start.trim(),executablePaths:paths};
}

export function createServerGuard({port,expectedPid,expectedStart,adbPath,inspect=inspectExistingServer}) {
  if(!Number.isSafeInteger(expectedPid)||expectedPid<=0||typeof expectedStart!=='string'||!expectedStart ||
    typeof adbPath!=='string'||!adbPath.startsWith('/')) throw new Error('invalid registered server identity');
  return async()=>{
    const server=await inspect(port);
    if(server.pid!==expectedPid || server.start!==expectedStart || !server.executablePaths.includes(adbPath))
      throw new Error('registered ADB server changed or disappeared');
  };
}
