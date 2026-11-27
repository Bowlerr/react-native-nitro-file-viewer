import assert from 'node:assert/strict';
import {after,test} from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';

const root=new URL('../',import.meta.url).pathname;
const canonical=path.join(root,'scripts/libreoffice/verify-ios-release-app.sh');
const underTest=process.env.NFV_CONSUMER_VERIFIER??canonical;
const darwin=process.platform==='darwin';
fs.mkdirSync(path.join(root,'.artifacts'),{recursive:true});
const scratch=fs.mkdtempSync(path.join(root,'.artifacts/ios-app-contract-'));
const current=['_cokit_hook_2','_nfv_lok_is_compiled','_BL_Init','_SEED_InitContext','_cokit_document_load_with_import_budget_for_open','_cokit_current_password_request_open_id','_cokit_reply_current_password_request'];
const legacy='_cokit_document_load_with_import_budget';
let sequence=0;
const put=(p,text,mode=0o600)=>{fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,text,{flag:'wx',mode});};
function fixture({missing,stub=false,legacyInStub=false}={}){
  const dir=path.join(scratch,String(++sequence)),runtime=path.join(dir,'runtime'),app=path.join(dir,'Mock.app'),bin=path.join(dir,'bin');
  put(path.join(runtime,'NitroFileViewerLibreOfficeRuntime.xcframework/Info.plist'),'synthetic xcframework');
  put(path.join(runtime,'engine-metadata.env'),'SIMULATOR_SUPPORT='+(stub?'unavailable-stub':'arm64-real-x86_64-unavailable-stub')+'\n');
  const resources=['Info.plist','PrivacyInfo.xcprivacy','program/bootstraprc','services.rdb',...['COPYING.txt','LICENSE.txt','NOTICE.txt','LICENSE.html'].map(x=>'notices/LibreOffice-'+x)];
  for(const file of resources){put(path.join(runtime,'NitroFileViewerLibreOfficeResources.bundle',file),'synthetic '+file+'\n');put(path.join(app,'NitroFileViewerLibreOfficeResources.bundle',file),'synthetic '+file+'\n');}
  put(path.join(app,'Info.plist'),'<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>mock-app</string></dict></plist>');
  put(path.join(app,'mock-app'),'synthetic, not a compiled executable\n',0o700);
  const symbols=(stub?current.slice(0,2):current).filter(x=>x!==missing);if(legacyInStub)symbols.push(legacy);
  put(path.join(dir,'symbols.txt'),symbols.join('\n')+'\n');
  put(path.join(bin,'file'),'#!/usr/bin/env bash\nprintf "%s\\n" "Mach-O 64-bit executable arm64"\n',0o700);
  put(path.join(bin,'lipo'),'#!/usr/bin/env bash\nif [[ "$1" == -archs ]]; then printf "%s\\n" "$NFV_MOCK_ARCHS"; else /bin/cp "$1" "$5"; fi\n',0o700);
  put(path.join(bin,'nm'),'#!/usr/bin/env bash\nwhile IFS= read -r symbol; do printf "0000000000001000 T %s\\n" "$symbol"; done < "$NFV_MOCK_SYMBOLS"\n',0o700);
  put(path.join(bin,'otool'),'#!/usr/bin/env bash\nprintf "%s\\n" "mock-app:" " /usr/lib/libiconv.2.dylib (compatibility version 1.0.0)" " /usr/lib/libsqlite3.dylib (compatibility version 1.0.0)" " /usr/lib/libz.1.dylib (compatibility version 1.0.0)"\n',0o700);
  return{runtime,app,env:{...process.env,PATH:bin+path.delimiter+process.env.PATH,NFV_MOCK_SYMBOLS:path.join(dir,'symbols.txt'),NFV_MOCK_ARCHS:stub?'arm64 x86_64':'arm64'}};
}
function run(options,target='simulator'){
  const f=fixture(options),r=spawnSync(process.env.NFV_TEST_BASH??'bash',[underTest,f.runtime,f.app,target],{encoding:'utf8',env:f.env,timeout:10000,maxBuffer:65536});
  assert.ifError(r.error);return r;
}
for(const target of ['simulator','device'])test('synthetic '+target+' real-engine fixture may omit only unused compatibility wrapper',{skip:!darwin},()=>{
  const r=run({},target);assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/Verified .* static LibreOffice app linkage/);
});
for(const symbol of current)test('synthetic real-engine fixture still rejects missing current '+symbol,{skip:!darwin},()=>{
  const r=run({missing:symbol});assert.equal(r.status,65,r.stdout+r.stderr);assert.ok(r.stderr.includes(symbol),r.stderr);
});
test('synthetic unavailable stub still rejects legacy real-engine wrapper',{skip:!darwin},()=>{
  const r=run({stub:true,legacyInStub:true});assert.equal(r.status,65,r.stdout+r.stderr);assert.match(r.stderr,/unavailable-stub app unexpectedly contains real engine code/);
});
test('distributed XCFramework archive ABI still mandates the compatibility wrapper',()=>{
  const text=fs.readFileSync(path.join(root,'scripts/libreoffice/verify-ios-runtime-xcframework.sh'),'utf8');
  assert.match(text,/\n    _cokit_document_load_with_import_budget \\\n/);
  assert.ok(text.includes('_cokit_document_load_with_import_budget_for_open'));
});
test('canonical-to-consumer equality and frozen preimage; only two mandatory-list removals',t=>{
  if(!process.env.NFV_CONSUMER_VERIFIER||!process.env.NFV_FROZEN_VERIFIER){t.skip('Exact external/frozen copy paths are supplied by scoped evidence run.');return;}
  const before=fs.readFileSync(process.env.NFV_FROZEN_VERIFIER),now=fs.readFileSync(canonical),copy=fs.readFileSync(underTest);
  assert.equal(before.length,11094);assert.equal(crypto.createHash('sha256').update(before).digest('hex'),'12369e30f8f2732ee6ad55ae3257b69f2541afced5f30d38c2bdc620c0f3c7df');
  const expected=before.toString().replace('        _cokit_document_load_with_import_budget\n','').replace('      _cokit_document_load_with_import_budget \\\n','');
  assert.equal(now.toString(),expected);assert.deepEqual(copy,now);
  assert.match(now.toString(),/BL_Init\|SEED_InitContext\|cokit_document_load_with_import_budget\|cokit_document_load_with_import_budget_for_open/);
});
after(()=>{
  let bytes=0;const walk=p=>{for(const e of fs.readdirSync(p,{withFileTypes:true})){const file=path.join(p,e.name);if(e.isDirectory())walk(file);else bytes+=fs.statSync(file).size;}};walk(scratch);
  assert.ok(bytes<=16*1024*1024,'Synthetic scratch exceeded16MiB');
  assert.ok(scratch.startsWith(path.join(root,'.artifacts/ios-app-contract-')));fs.rmSync(scratch,{recursive:true,force:true});
});
