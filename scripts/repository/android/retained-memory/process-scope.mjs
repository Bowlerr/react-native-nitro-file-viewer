const PACKAGE = 'nitrofileviewer.example.performance';
function requireValue(ok, message) { if (!ok) throw new Error(message); }
export function parseScopeTable(raw) {
  requireValue(typeof raw === 'string' && raw.length <= 1024 * 1024, 'invalid process table');
  const lines = raw.trim().split(/\r?\n/u);
  requireValue(/^\s*PID\s+NAME\s*$/u.test(lines.shift() ?? ''), 'invalid process header');
  const seen = new Set();
  return lines.map(line => {
    // Android ps can render kernel-thread names as bracketed, space-separated
    // words. Keep ordinary app names single-token and preserve the full name.
    const m = /^[ \t]*([1-9][0-9]*)[ \t]+([^\s[\]]+|\[[A-Za-z0-9_./:+,@-]+(?: +[A-Za-z0-9_./:+,@-]+)*\])[ \t]*$/u.exec(line);
    requireValue(m && Number.isSafeInteger(Number(m[1])) && !seen.has(Number(m[1])), 'invalid process row');
    const pid = Number(m[1]); seen.add(pid);
    return {pid, name:m[2]};
  });
}
export function parseProcessIdentity(stat, status, pid) {
  requireValue(typeof stat === 'string' && stat.length < 65536 &&
    typeof status === 'string' && status.length < 65536, 'missing process metadata');
  const m = /^(\d+)\s+\([^\r\n]*\)\s+(\S[^\r\n]*)\s*$/u.exec(stat.trim());
  requireValue(m && Number(m[1]) === pid, 'stat PID mismatch');
  const fields = m[2].trim().split(/\s+/u);
  const ids = [...status.matchAll(/^Pid:\s*([0-9]+)\s*$/gmu)];
  const uids = [...status.matchAll(/^Uid:[ \t]*([0-9]+)[ \t]+([0-9]+)[ \t]+([0-9]+)[ \t]+([0-9]+)[ \t]*$/gmu)];
  requireValue(ids.length === 1 && Number(ids[0][1]) === pid && uids.length === 1 &&
    /^[RSDTtWPI]$/u.test(fields[0]) && /^[0-9]+$/u.test(fields[19] ?? ''), 'incomplete or dead process identity');
  const startTicks = Number(fields[19]);
  const uid = Number(uids[0][1]);
  requireValue(Number.isSafeInteger(startTicks) && startTicks > 0 &&
    Number.isSafeInteger(uid) && uid >= 0 && uids[0].slice(1).every(x => Number(x) === uid), 'unsafe process identity');
  return {pid, startTicks, uid};
}
// This is a declared renderer-process observation, not a global session-count
// assertion. The owner must capture while the explicit open barrier is held.
export async function observeOpenScope(client, renderer, expectedMain) {
  requireValue(['in-process','office','pdf'].includes(renderer), 'unknown renderer');
  const before = await client.text(['shell','ps','-A','-o','PID,NAME']);
  const related = parseScopeTable(before).filter(x => x.name === PACKAGE || x.name.startsWith(PACKAGE + ':'));
  const main = related.filter(x => x.name === PACKAGE);
  const workers = related.filter(x => x.name !== PACKAGE);
  const workerName = renderer === 'office' ? PACKAGE + ':nitro_file_viewer_office' : PACKAGE + ':nitro_file_viewer_pdf';
  requireValue(main.length === 1 && main[0].pid === expectedMain.pid &&
    workers.length === (renderer === 'in-process' ? 0 : 1) && workers.every(x =>
      x.name === workerName || renderer === 'pdf' && x.name.startsWith(workerName + ':')), 'missing or unexpected renderer process');
  const processes = [];
  for (const process of related) {
    const stat = await client.text(['shell','cat',`/proc/${process.pid}/stat`]);
    const status = await client.text(['shell','cat',`/proc/${process.pid}/status`]);
    processes.push({...process, ...parseProcessIdentity(stat,status,process.pid), raw:{stat,status}});
  }
  const primary = processes.find(x => x.pid === expectedMain.pid);
  requireValue(primary.startTicks === expectedMain.startTicks && primary.uid === expectedMain.uid, 'main generation or UID changed');
  for (const worker of processes.filter(x => x.pid !== primary.pid))
    requireValue(renderer === 'office' ? worker.uid === primary.uid : worker.uid !== primary.uid, 'worker UID contradicts manifest');
  const after = await client.text(['shell','ps','-A','-o','PID,NAME']);
  const final = parseScopeTable(after).filter(x => x.name === PACKAGE || x.name.startsWith(PACKAGE + ':'));
  requireValue(JSON.stringify(final.sort((a,b)=>a.pid-b.pid)) === JSON.stringify([...related].sort((a,b)=>a.pid-b.pid)), 'process scope changed during observation');
  for (const process of processes) {
    const stat = await client.text(['shell','cat',`/proc/${process.pid}/stat`]);
    const status = await client.text(['shell','cat',`/proc/${process.pid}/status`]);
    const identity = parseProcessIdentity(stat,status,process.pid);
    requireValue(identity.startTicks === process.startTicks && identity.uid === process.uid, 'process generation changed during observation');
    process.raw.after = {stat,status};
  }
  return {renderer, processes, raw:{before,after}, claim:'DECLARED_OPEN_PROCESS_SCOPE_ONLY'};
}
export function verifyObservedWorkersExited(raw, openScope) {
  const all = parseScopeTable(raw);
  const workers = openScope.processes.filter(x => x.name !== PACKAGE);
  requireValue(workers.every(x => !all.some(y => y.pid === x.pid)), 'observed worker PID still present');
  requireValue(!all.some(x => x.name.startsWith(PACKAGE + ':')), 'viewer worker survives close');
  return {observedWorkers:workers.length, absentWorkerPids:workers.map(x=>x.pid)};
}
