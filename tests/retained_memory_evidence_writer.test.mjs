import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,stat,symlink,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {realpath} from 'node:fs/promises';
import {createEvidenceWriter} from '../scripts/repository/android/retained-memory/evidence-writer.mjs';
async function setup() {const root=await realpath(await mkdtemp(path.join(tmpdir(),'nfv-evidence-test-')));return {root,writer:await createEvidenceWriter({root,runId:'attempt'})};}
test('snapshots deterministic JSON and seals exclusive records readonly',async()=>{
  const {writer}=await setup();const input={z:1,a:{x:2}};
  const pending=writer.persist('final',input);input.a.x=9;await pending;
  assert.equal(await readFile(path.join(writer.directory,'final.json'),'utf8'),'{"a":{"x":2},"z":1}\n');
  const seal=await writer.seal({status:'complete'});assert.equal(seal.recordCount,1);
  assert.equal((await stat(writer.directory)).mode&0o777,0o500);
  assert.equal((await stat(path.join(writer.directory,'final.json'))).mode&0o777,0o400);
  await assert.rejects(writer.persist('later',{}));
});
test('existing attempt and symlink root rejected',async()=>{
  const {root}=await setup();await assert.rejects(createEvidenceWriter({root,runId:'attempt'}));
  await symlink(root,path.join(root,'alias'));await assert.rejects(createEvidenceWriter({root:path.join(root,'alias'),runId:'other'}));
});
test('overlap poisons pending write but failed seal preserves partial record',async()=>{
  const {writer}=await setup();const first=writer.persist('sample',{});
  await assert.rejects(writer.persist('other',{}));await assert.rejects(first);
  await assert.rejects(writer.seal({status:'complete'}));
  const result=await writer.seal({status:'failed'});assert.equal(result.status,'failed');
});
test('duplicate never overwrites and failure can be sealed',async()=>{
  const {writer}=await setup();await writer.persist('sample',{x:1});await assert.rejects(writer.persist('sample',{x:2}));
  assert.equal(await readFile(path.join(writer.directory,'sample.json'),'utf8'),'{"x":1}\n');await writer.seal({status:'failed'});
});
test('hash tampering prevents seal',async()=>{
  const {writer}=await setup();await writer.persist('final',{});await writeFile(path.join(writer.directory,'final.json'),'changed');await assert.rejects(writer.seal({status:'complete'}));
});
for(const value of [undefined,NaN,Array(2),new Date(),{x:undefined}]) test('rejects noncanonical JSON '+String(value),async()=>{
  const {writer}=await setup();await assert.rejects(writer.persist('bad',value));await writer.seal({status:'failed'});
});
test('complete requires final and no failure record',async()=>{
  const {writer}=await setup();await writer.persist('failure',{message:'synthetic'});await writer.persist('final',{});await assert.rejects(writer.seal({status:'complete'}));await writer.seal({status:'failed'});
});
