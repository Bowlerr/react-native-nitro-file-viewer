import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseInstalledBaseApk} from '../scripts/repository/android/retained-memory/installed-apk.mjs';
test('accepts observed Android package-name dots within data app path',()=>{assert.equal(parseInstalledBaseApk('package:/data/app/~~synthetic==/nitrofileviewer.example.performance-abc==/base.apk\n'),'/data/app/~~synthetic==/nitrofileviewer.example.performance-abc==/base.apk');});
test('rejects absent, split, traversal and shell syntax paths',()=>{for(const raw of ['','package:/data/app/x/base.apk\npackage:/data/app/x/split.apk','package:/data/app/../base.apk','package:/data/app/x;echo/base.apk','package:/sdcard/base.apk'])assert.throws(()=>parseInstalledBaseApk(raw));});
