export function parseInstalledBaseApk(raw) {
  if(typeof raw!=='string'||raw.length>65536)throw Error('invalid installed APK observation');
  const lines=raw.trim().split(/\r?\n/u);
  if(lines.length!==1)throw Error('single installed base APK required');
  const m=/^package:(\/data\/app\/[A-Za-z0-9_~+=.\/-]+\/base\.apk)$/u.exec(lines[0]);
  if(!m||m[1].split('/').some(x=>x==='.'||x==='..'))throw Error('invalid installed base APK path');
  return m[1];
}
