import { performance } from 'node:perf_hooks';
import { isDeepStrictEqual } from 'node:util';
import {
  createRetainedMemoryBarrier,
  createOwnershipDiagnosticBarrier,
  evaluateRetainedMemoryTrend,
} from '../retained-memory-protocol.mjs';
import { parseRetainedHierarchy, parseOwnershipDiagnosticHierarchy } from './hierarchy.mjs';
import { parseScopeTable, observeOpenScope, verifyObservedWorkersExited } from './process-scope.mjs';
import { evaluateRetainedBudget } from './budgets.mjs';

const PACKAGE = 'nitrofileviewer.example.performance';
function requireValue(ok, message) {
  if (!ok) throw new Error(message);
}

export function normalizeHierarchyOutput(raw) {
  requireValue(
    typeof raw === 'string' && raw.length <= 2 * 1024 * 1024,
    'invalid hierarchy output'
  );
  // Exact footer observed in retained UIAutomator stdout; preserve raw output
  // in evidence and let the strict XML parser reject all other surrounding text.
  return raw.replace(
    /(<\/hierarchy>)\s*UI hierchary dumped to: \/dev\/tty\s*$/u,
    '$1'
  );
}

export function parseClosedProcessState(
  table,
  stat,
  expectedPid,
  expectedStartTicks
) {
  const related = parseScopeTable(table).filter(
    process => process.name === PACKAGE || process.name.startsWith(PACKAGE + ':')
  );
  requireValue(
    related.length === 1 &&
      related[0].pid === expectedPid &&
      related[0].name === PACKAGE,
    'main changed or package worker survived close'
  );
  requireValue(
    typeof stat === 'string' && stat.length <= 65536,
    'invalid process stat'
  );
  const match = /^(\d+)\s+\([\s\S]*\)\s+(\S[\s\S]*)$/u.exec(stat.trim());
  requireValue(
    match !== null && Number(match[1]) === expectedPid,
    'stat PID changed'
  );
  const fields = match[2].split(/\s+/u);
  const start = Number(fields[19]);
  requireValue(
    Number.isSafeInteger(start) && start > 0 && start === expectedStartTicks,
    'process generation changed'
  );
  return { pid: expectedPid, startTicks: start, knownPackageWorkers: 0 };
}

export function parseMemory(raw, expectedPid, expectedName = PACKAGE) {
  requireValue(
    typeof raw === 'string' && raw.length <= 1024 * 1024,
    'invalid meminfo'
  );
  const output = {};
  const identities = [...raw.matchAll(/^\*\* MEMINFO in pid ([1-9][0-9]*) \[([^\]\r\n]+)\] \*\*\s*$/gmu)];
  requireValue(identities.length === 1 && identities[0][2] === expectedName &&
    Number.isSafeInteger(Number(identities[0][1])) &&
    (expectedPid === undefined || Number(identities[0][1]) === expectedPid),
    'missing or foreign meminfo identity');
  requireValue(/Pss[ \t]+Private[ \t]+Private[ \t]+SwapPss[ \t]+Rss[ \t]+Heap[ \t]+Heap[ \t]+Heap\r?\n[ \t]*Total[ \t]+Dirty[ \t]+Clean[ \t]+Dirty[ \t]+Total[ \t]+Size[ \t]+Alloc[ \t]+Free\b/u.test(raw),
    'unsupported native heap column schema');
  const heapRows = [...raw.matchAll(/^[ \t]*Native Heap[ \t]+([^\r\n]+)$/gmu)];
  requireValue(heapRows.length === 1, 'missing or duplicate native heap row');
  const columns = heapRows[0][1].trim().split(/[ \t]+/u);
  requireValue(columns.length === 8 && columns.every(x => /^[0-9]+$/u.test(x) &&
    Number.isSafeInteger(Number(x)) && Number(x) <= 2 ** 40), 'invalid native heap columns');
  const names = ['pssKiB', 'privateDirtyKiB', 'privateCleanKiB', 'swapPssKiB', 'rssKiB', 'sizeKiB', 'allocatedKiB', 'freeKiB'];
  output.nativeHeap = Object.fromEntries(names.map((name, i) => [name, Number(columns[i])]));
  for (const [key, pattern] of [
    ['pssKiB', /TOTAL PSS:\s*([0-9][0-9,]*)(?=\s|$)/gu],
    ['rssKiB', /TOTAL RSS:\s*([0-9][0-9,]*)(?=\s|$)/gu],
  ]) {
    const matches = [...raw.matchAll(pattern)];
    requireValue(matches.length === 1, 'missing or duplicate memory total');
    requireValue(
      /^(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)$/u.test(matches[0][1]),
      'malformed memory grouping'
    );
    const value = Number(matches[0][1].replaceAll(',', ''));
    requireValue(
      Number.isSafeInteger(value) && value >= 0 && value <= 2 ** 40,
      'invalid memory total'
    );
    output[key] = value;
  }
  return output;
}

// No install, launch, device selection or cleanup occurs in this adapter. The
// owner must supply an already guarded, bounded, isolated client and exact host
// binding. Failure never authorizes another run or device mutation.
export function collectRetainedRun(options) {
  return collectRun(options, false);
}

// This entry point is deliberately separate from the 5+50 acceptance collector.
// It cannot evaluate trend/family acceptance or authorize a release gate.
export function collectOwnershipDiagnosticRun(options) {
  return collectRun(options, true);
}

async function collectRun({
  client,
  runId,
  fixture,
  expectedPid,
  expectedStartTicks,
  expectedUid,
  persist,
  now = () => Math.floor(performance.now()),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}, ownershipDiagnostic) {
  requireValue(!ownershipDiagnostic || fixture === 'benchmark-text-5mb.txt',
    'ownership diagnostic requires registered text fixture');
  const cycles = ownershipDiagnostic ? 6 : 55;
  const parseHierarchy = ownershipDiagnostic ? parseOwnershipDiagnosticHierarchy : parseRetainedHierarchy;
  requireValue(
    Number.isSafeInteger(expectedPid) &&
      expectedPid > 0 &&
      Number.isSafeInteger(expectedStartTicks) &&
      expectedStartTicks > 0 && Number.isSafeInteger(expectedUid) && expectedUid >= 0,
    'invalid expected process identity'
  );
  requireValue(
    typeof persist === 'function',
    'exclusive evidence writer required'
  );
  const identity = {
    runId,
    processIdentity: String(expectedPid) + ':' + String(expectedStartTicks),
  };
  const barrier = ownershipDiagnostic ? createOwnershipDiagnosticBarrier(identity) : createRetainedMemoryBarrier(identity);
  const samples = [];
  const renderer = fixture === 'benchmark-pdf-10mb.pdf' ? 'pdf' :
    /\.(docx|xlsx|pptx)$/u.test(fixture) ? 'office' : 'in-process';
  const family = ({'benchmark-text-5mb.txt':'text','benchmark-csv-100k.csv':'delimited',
    'benchmark-pdf-10mb.pdf':'pdf','benchmark-document-50-pages.docx':'writer',
    'benchmark-spreadsheet-100k-cells.xlsx':'calc','benchmark-presentation-100-slides.pptx':'impress'})[fixture];
  requireValue(family !== undefined, 'unregistered fixture family');
  const expectedMain = {pid:expectedPid, startTicks:expectedStartTicks, uid:expectedUid};
  let hostStartedAt;
  let lastClock = -1;
  const clock = () => {
    const value = now();
    requireValue(
      Number.isSafeInteger(value) && value >= 0 && value >= lastClock,
      'invalid collector monotonic clock'
    );
    lastClock = value;
    return value;
  };
  let hierarchyObservationSequence = 0;
  const read = async () => {
    const commandStartedAtMs = clock();
    const raw = await client.text([
      'exec-out',
      'uiautomator',
      'dump',
      '/dev/tty',
    ]);
    const observedAtMs = clock();
    requireValue(
      typeof raw === 'string' && Buffer.byteLength(raw, 'utf8') <= 2 * 1024 * 1024,
      'invalid bounded hierarchy output'
    );
    const sequence = ++hierarchyObservationSequence;
    requireValue(Number.isSafeInteger(sequence), 'hierarchy observation sequence exhausted');
    // Private evidence must retain the exact contemporaneous command output
    // before normalization or XML/lifecycle parsing can reject it. Persistence
    // is awaited and never retried; its latency remains inside existing bounds.
    await persist('hierarchy-observation-' + String(sequence).padStart(6, '0'), {
      sequence, commandStartedAtMs, observedAtMs,
      rawUtf8Bytes: Buffer.byteLength(raw, 'utf8'), raw,
      claim: 'RAW_UIAUTOMATOR_OBSERVATION_ONLY',
    });
    return {
      raw,
      value: parseHierarchy(normalizeHierarchyOutput(raw), {
        runId,
        fixture,
      }),
    };
  };
  const closedIdentity = (value) => ({
    cycle: value.cycle,
    closedAt: value.closed_at_ms,
    pid: value.process_pid,
    startedAt: value.process_started_ms,
  });
  const processState = async () => {
    const table = await client.text(['shell', 'ps', '-A', '-o', 'PID,NAME']);
    const stat = await client.text([
      'shell',
      'cat',
      '/proc/' + expectedPid + '/stat',
    ]);
    return {
      table,
      stat,
      parsed: parseClosedProcessState(
        table,
        stat,
        expectedPid,
        expectedStartTicks
      ),
    };
  };
  try {
    const startupDeadline = clock() + 240_000;
    let baselineView;
    while(clock() < startupDeadline) {
      const view=await read();
      requireValue(clock()<startupDeadline,'baseline observation arrived after deadline');
      if(view.value?.result==='baseline') {baselineView=view;break;}
      requireValue(view.value===null || view.value?.result==='starting','baseline missing before first open');
      await sleep(100);
    }
    requireValue(baselineView!==undefined,'baseline observation timeout');
    const baselineObservedAtMs=clock();
    hostStartedAt=baselineView.value.process_started_ms;
    requireValue(baselineView.value.process_pid===expectedPid,'baseline host PID changed');
    while(clock()-baselineObservedAtMs<10_000) await sleep(Math.min(1000,10_000-(clock()-baselineObservedAtMs)));
    const baselineScope=await observeOpenScope(client,'in-process',expectedMain);
    const baselineRaw=await client.text(['shell','dumpsys','meminfo',String(expectedPid)]);
    const baselineMemory=parseMemory(baselineRaw,expectedPid);
    const baselineCapturedAtMs=clock();
    await persist('baseline',{memory:baselineMemory,scope:baselineScope,raw:baselineRaw,
      hierarchy:baselineView.raw,observedAtMs:baselineObservedAtMs,capturedAtMs:baselineCapturedAtMs});
    const baselineFinalScope=await observeOpenScope(client,'in-process',expectedMain);
    const baselineRelease=await read();
    const baselineIdentity=value=>({pid:value.process_pid,startedAt:value.process_started_ms,at:value.baseline_at_ms});
    requireValue(baselineRelease.value?.result==='baseline' &&
      isDeepStrictEqual(baselineIdentity(baselineRelease.value),baselineIdentity(baselineView.value)), 'baseline changed before acknowledgement');
    requireValue(clock()-baselineObservedAtMs<120_000,'baseline acknowledgement observation arrived after deadline');
    const baselineDispatchedAtMs=clock();
    await client.text(['shell','input','tap',String(baselineRelease.value.ack.x),String(baselineRelease.value.ack.y)]);
    await persist('baseline-release',{scope:baselineFinalScope,raw:baselineRelease.raw,
      dispatchedAtMs:baselineDispatchedAtMs,commandCompletedAtMs:clock(),
      claim:'ACK_DISPATCH_ONLY_HOST_ADVANCE_VERIFIED_BY_NEXT_OPEN'});
    for (let cycle = 1; cycle <= cycles; cycle += 1) {
      const openDeadline = clock() + 240_000;
      let open;
      while (clock() < openDeadline) {
        const view = await read();
        requireValue(clock() < openDeadline, 'open observation arrived after deadline');
        if (view.value?.result === 'open') {
          requireValue(view.value.cycle === cycle, 'missed or foreign open boundary');
          open = view;
          break;
        }
        requireValue(!['closed','complete'].includes(view.value?.result), 'open boundary missing before close');
        await sleep(100);
      }
      requireValue(open !== undefined, 'open boundary timeout');
      const openObservedAtMs = clock();
      const observationDeadline = openObservedAtMs + 120_000;
      requireValue(open.value.process_pid === expectedPid, 'open host PID changed');
      if (hostStartedAt === undefined) hostStartedAt = open.value.process_started_ms;
      requireValue(open.value.process_started_ms === hostStartedAt, 'open host generation changed');
      const openIdentity = value => ({cycle:value.cycle, openedAt:value.opened_at_ms,
        pid:value.process_pid, startedAt:value.process_started_ms});
      const scope = await observeOpenScope(client, renderer, expectedMain);
      const openMemory = [];
      for (const process of scope.processes) {
        const raw = await client.text(['shell','dumpsys','meminfo',String(process.pid)]);
        openMemory.push({pid:process.pid,name:process.name,raw,
          memory:parseMemory(raw,process.pid,process.name)});
      }
      await persist('open-' + String(cycle).padStart(2,'0'), {scope,openMemory,raw:open.raw,observedAtMs:clock()});
      const freshScope = await observeOpenScope(client, renderer, expectedMain);
      const scopeIdentity = s => s.processes.map(({pid,name,startTicks,uid})=>({pid,name,startTicks,uid})).sort((a,b)=>a.pid-b.pid);
      requireValue(isDeepStrictEqual(scopeIdentity(scope),scopeIdentity(freshScope)), 'worker changed while saving open observation');
      const openRelease = await read();
      requireValue(openRelease.value?.result === 'open' &&
        isDeepStrictEqual(openIdentity(openRelease.value),openIdentity(open.value)), 'host changed before open acknowledgement');
      await persist('open-release-' + String(cycle).padStart(2,'0'), {
        scope:freshScope, raw:openRelease.raw, openObservedAtMs, releaseObservedAtMs:clock(),
      });
      // Persistence may be delayed. Refresh the exact control once more and
      // never issue an ACK after our observation window has expired.
      const openTap = await read();
      requireValue(openTap.value?.result === 'open' &&
        isDeepStrictEqual(openIdentity(openTap.value),openIdentity(open.value)), 'host changed while persisting open release');
      requireValue(clock() < observationDeadline, 'open acknowledgement observation arrived after deadline');
      await client.text(['shell','input','tap',String(openTap.value.ack.x),String(openTap.value.ack.y)]);
      await persist('open-dispatch-' + String(cycle).padStart(2,'0'), {
        raw:openTap.raw,commandCompletedAtMs:clock(),claim:'ACK_DISPATCH_ONLY_HOST_CLOSE_VERIFIED_BY_NEXT_BOUNDARY',
      });
      const deadline = clock() + 240_000;
      let initial;
      while (clock() < deadline) {
        const observed = await read();
        requireValue(clock() < deadline, 'closed observation arrived after deadline');
        const value = observed.value;
        if (value?.result === 'complete')
          throw new Error('premature host completion');
        if (value?.result === 'closed') {
          requireValue(
            value.cycle === cycle || value.cycle === cycle - 1,
            'missed or foreign close boundary'
          );
          if (value.cycle === cycle) {
            initial = observed;
            break;
          }
        }
        await sleep(100);
      }
      requireValue(initial !== undefined, 'closed boundary timeout');
      const observedAtMs = clock();
      const value = initial.value;
      requireValue(value.process_pid === expectedPid, 'host PID changed');
      if (hostStartedAt === undefined) hostStartedAt = value.process_started_ms;
      requireValue(
        value.process_started_ms === hostStartedAt,
        'host generation changed'
      );
      barrier.close({
        ...identity,
        cycle,
        atMs: observedAtMs,
        cleanupComplete: true,
      });
      while (true) {
        const remaining = 10_000 - (clock() - observedAtMs);
        if (remaining <= 0) break;
        await sleep(Math.min(1000, remaining));
      }
      const before = await read();
      requireValue(
        before.value?.result === 'closed' &&
          isDeepStrictEqual(
            closedIdentity(before.value),
            closedIdentity(value)
          ),
        'host reopened or close identity changed before sample'
      );
      const beforeProcess = await processState();
      const beforeWorkerExit = verifyObservedWorkersExited(beforeProcess.table,scope);
      const sampleStartedAtMs = clock();
      barrier.beginSample({
        ...identity,
        cycle,
        atMs: sampleStartedAtMs,
        hostStillClosed: true,
      });
      const meminfo = await client.text([
        'shell',
        'dumpsys',
        'meminfo',
        String(expectedPid),
      ]);
      const memory = parseMemory(meminfo, expectedPid);
      const sampleCompletedAtMs = clock();
      const afterProcess = await processState();
      const afterWorkerExit = verifyObservedWorkersExited(afterProcess.table,scope);
      const after = await read();
      requireValue(
        after.value?.result === 'closed' &&
          isDeepStrictEqual(closedIdentity(after.value), closedIdentity(value)),
        'host reopened or close identity changed during sample'
      );
      // Coverage here is deliberately limited to the verified package-name
      // process scope; a separate attribution audit is required for release.
      barrier.completeSample({
        ...identity,
        cycle,
        atMs: clock(),
        hostStillClosed: true,
        coverageComplete: true,
      });
      const record = {
        cycle,
        phase: ownershipDiagnostic ? 'diagnostic' : cycle <= 5 ? 'warmup' : 'measured',
        observedAtMs,
        sampleStartedAtMs,
        sampleCompletedAtMs,
        hostCloseIdentity: closedIdentity(value),
        memory,
        raw: {
          initial: initial.raw,
          before: before.raw,
          after: after.raw,
          beforeProcess,
          afterProcess,
          beforeWorkerExit,
          afterWorkerExit,
          meminfo,
        },
      };
      await persist('sample-' + String(cycle).padStart(2, '0'), record);
      const releaseView = await read();
      requireValue(
        releaseView.value?.result === 'closed' &&
          isDeepStrictEqual(closedIdentity(releaseView.value), closedIdentity(value)),
        'host changed while persisting sample'
      );
      const button = releaseView.value.ack;
      // Revalidate exact label against current hierarchy; never reuse coordinates
      // from an earlier cycle. The native host also rejects early/stale ACKs.
      const release = barrier.acknowledge({
        ...identity,
        cycle,
        atMs: clock(),
        hostStillClosed: true,
      });
      await client.text([
        'shell',
        'input',
        'tap',
        String(button.x),
        String(button.y),
      ]);
      const ackDeadline = clock() + 30_000;
      let confirmed;
      while (clock() < ackDeadline) {
        const next = await read();
        requireValue(clock() < ackDeadline, 'acknowledgement observation arrived after deadline');
        if (
          next.value?.acknowledged_cycles === cycle &&
          (cycle === cycles
            ? next.value.result === 'complete'
            : ['running', 'open'].includes(next.value.result) &&
              next.value.cycle === cycle + 1)
        ) {
          // An ACK is evidence from this process generation, not merely a
          // matching cycle counter. Do not mask a foreign terminal observation
          // by accepting a later hierarchy from the expected process.
          if (['open', 'complete'].includes(next.value.result)) {
            requireValue(next.value.process_pid === expectedPid &&
              next.value.process_started_ms === hostStartedAt,
            'host acknowledgement identity changed');
          }
          confirmed = next;
          break;
        }
        await sleep(100);
      }
      requireValue(
        confirmed !== undefined,
        'host did not acknowledge captured cycle'
      );
      await persist('ack-' + String(cycle).padStart(2, '0'), {
        collectorRelease: release,
        hostAdvanceObservedAtMs: clock(),
        raw: confirmed.raw,
      });
      samples.push(record);
    }
    const deadline = clock() + 30_000;
    let final;
    while (clock() < deadline) {
      final = await read();
      requireValue(clock() < deadline, 'final observation arrived after deadline');
      if (final.value?.result === 'complete') break;
      await sleep(100);
    }
    requireValue(
      final?.value?.result === 'complete' &&
        final.value.acknowledged_cycles === cycles &&
        final.value.process_pid === expectedPid &&
        final.value.process_started_ms === hostStartedAt,
      'final acknowledgement missing'
    );
    await processState();
    const measured = samples.slice(5);
    const result = ownershipDiagnostic ? {
      claim: 'SIX_CYCLE_OWNERSHIP_DIAGNOSTIC_ONLY',
      diagnosticCycles: 6,
      completedSamples: samples.length,
      releaseAcceptance: false,
      limitations: 'Completed short workload only; no trend or budget evaluation, ownership attribution, heap-capture eligibility, artifact binding, or release acceptance is established by this adapter.',
    } : {
      claim: 'SINGLE_RUN_KNOWN_PROCESS_SCOPE_TIMING_AND_TREND_ONLY',
      warmupSamples: 5,
      measuredSamples: 50,
      pss: evaluateRetainedMemoryTrend(
        measured.map((sample) => sample.memory.pssKiB)
      ),
      rss: evaluateRetainedMemoryTrend(
        measured.map((sample) => sample.memory.rssKiB)
      ),
      nativeHeapTrends: Object.fromEntries(
        ['pssKiB', 'rssKiB', 'sizeKiB', 'allocatedKiB'].map(key => [key,
          evaluateRetainedMemoryTrend(measured.map(sample => sample.memory.nativeHeap[key]))])
      ),
      familyBudgets:Object.fromEntries(['pssKiB','rssKiB'].map(key=>[key,
        evaluateRetainedBudget({family,baselineKiB:baselineMemory[key],samplesKiB:samples.map(sample=>sample.memory[key])})])),
      releaseAcceptance: false,
      limitations:
        'Declared process observations and baseline-relative numerical budgets only. No artifact/device preflight, global session proof, continuous peak memory, crash assessment or three-run grouping supplied by this adapter.',
    };
    await persist('final', { result, raw: final.raw });
    return result;
  } catch (error) {
    barrier.abort();
    try {
      await persist('failure', {
        message: error instanceof Error ? error.message : String(error),
        completedSamples: samples.length,
        barrier: barrier.snapshot(),
      });
    } catch {
      // A failed write poisons the evidence writer. Preserve the original
      // collection/storage error even when its failure record cannot be saved.
      // The caller still owns failed sealing; never resume or report success.
    }
    throw error;
  }
}
