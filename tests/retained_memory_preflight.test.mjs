import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { verifyArtifactFile, createServerGuard } from '../scripts/repository/android/retained-memory/preflight.mjs';
test('artifact verification matches bytes/hash and rejects symlink or wrong identity',async()=>{
  const root=await mkdtemp(join(tmpdir(),'nfv-preflight-'));
  const file=join(root,'artifact');await writeFile(file,'synthetic',{flag:'wx'});
  const expected={bytes:9,sha256:createHash('sha256').update('synthetic').digest('hex')};
  assert.deepEqual(await verifyArtifactFile(file,expected),expected);
  await assert.rejects(verifyArtifactFile(file,{...expected,bytes:10}));
  await assert.rejects(verifyArtifactFile(file,{...expected,sha256:'0'.repeat(64)}));
  await symlink(file,join(root,'link'));await assert.rejects(verifyArtifactFile(join(root,'link'),expected));
});
test('server guard only accepts same registered process generation and executable',async()=>{
  const expected={port:5500,expectedPid:11,expectedStart:'synthetic-start',adbPath:'/synthetic/adb'};
  const snapshot={pid:11,start:'synthetic-start',executablePaths:['/synthetic/adb']};
  await createServerGuard({...expected,inspect:async()=>snapshot})();
  for(const change of [{pid:12},{start:'restarted'},{executablePaths:['/other/adb']}])
    await assert.rejects(createServerGuard({...expected,inspect:async()=>({...snapshot,...change})})());
  await assert.rejects(createServerGuard({...expected,inspect:async()=>{throw Error('no listener');}})());
});
