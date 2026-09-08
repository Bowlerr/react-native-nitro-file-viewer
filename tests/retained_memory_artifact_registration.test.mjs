import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,symlink,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {registerArtifacts} from '../scripts/repository/android/retained-memory/artifact-registration.mjs';
async function setup(){const root=await realpath(await mkdtemp(join(tmpdir(),'nfv-registration-')));await writeFile(join(root,'source.mjs'),'export {};');return root;}
test('rejects empty and duplicate source inventories without publication',async()=>{const root=await setup();for(const collectorFiles of [[],['source.mjs','source.mjs']])await assert.rejects(registerArtifacts({root,output:'manifest.json',paths:{},collectorFiles}));await assert.rejects(readFile(join(root,'manifest.json')));});
test('rejects symlink inventory entries',async()=>{const root=await setup();await symlink(join(root,'source.mjs'),join(root,'link.mjs'));await assert.rejects(registerArtifacts({root,output:'manifest.json',paths:{},collectorFiles:['link.mjs']}),/symlink/);});
test('incomplete frozen identities preserve source inventory but never publish artifact manifest',async()=>{const root=await setup();await assert.rejects(registerArtifacts({root,output:'manifest.json',paths:{},collectorFiles:['source.mjs']}),/incomplete artifact manifest/);const bytes=await readFile(join(root,'manifest.json.collector.json'));assert.equal(JSON.parse(bytes).sources.length,1);await assert.rejects(readFile(join(root,'manifest.json')));await assert.rejects(registerArtifacts({root,output:'manifest.json',paths:{},collectorFiles:['source.mjs']}),/EEXIST/);assert.deepEqual(await readFile(join(root,'manifest.json.collector.json')),bytes);});
