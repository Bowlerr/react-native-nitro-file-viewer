import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { mkdtemp, realpath, rename, readFile, readdir, chmod, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createEvidenceWriter } from '../scripts/repository/android/retained-memory/evidence-writer.mjs';
import { completeOwnershipDiagnostic } from '../scripts/repository/android/retained-memory/ownership-completion.mjs';
import {
  collectRetainedRun,
  collectOwnershipDiagnosticRun,
  parseMemory,
  parseClosedProcessState,
  normalizeHierarchyOutput,
} from '../scripts/repository/android/retained-memory/collector.mjs';

const runId = 'synthetic';
const fixture = 'benchmark-text-5mb.txt';
const packageName = 'nitrofileviewer.example.performance';
const statFields = Array(20).fill('0');
statFields[0] = 'S';
statFields[19] = '123';
const stat = '11 (synthetic) ' + statFields.join(' ');
const table = 'PID NAME\n11 ' + packageName + '\n';

function fake({
  worker = false,
  loseAck = false,
  loseAckAt = 0,
  restart = false,
  malformedMemory = false,
  reopenDuringSample = false,
  changeDuringPersist = false,
  moveButtonDuringPersist = false,
  lateObservation = '',
  lateOpenPersistence = false,
  scenarioFixture = fixture,
  workerSurvives = false,
  workerReused = false,
  workerChangesDuringPersist = false,
  skipBaseline = false,
  delayBaselinePersistence = false,
  retainedDelta = 0,
  ownershipDiagnostic = false,
} = {}) {
  const totalCycles = ownershipDiagnostic ? 6 : 55;
  const fixture = scenarioFixture;
  const rendererWorker = /\.(docx|pdf)$/u.test(fixture);
  const workerName = packageName + (fixture.endsWith('.pdf') ? ':nitro_file_viewer_pdf' : ':nitro_file_viewer_office');
  let openPersisted = false;
  let cycle = 1;
  let phase = skipBaseline ? 'open' : 'baseline';
  let clock = 0;
  let captured = false;
  let persisted = false;
  let awaitingAck = false;
  const calls = [];
  const records = [];
  const legacyLine = () => {
    if(phase==='baseline') return `NFV_LIFECYCLE result=baseline run=synthetic fixture=${fixture} cycles=55 baseline_at_ms=100 process_pid=11 process_started_ms=1 staged_files=0 staged_bytes=0 staged_symlinks=0 known_cache_files=0 known_cache_bytes=0 known_cache_symlinks=0 acknowledged_cycles=0 ready=0 clear_calls=0 unmounts=0 fixture_cleanup_acks=0 cache_zero_acks=0 cleanup_failures=0 errors=0`;
    if (cycle === totalCycles + 1)
      return (
        'NFV_LIFECYCLE result=complete run=synthetic fixture=' +
        fixture +
        ' cycles=55 warmup_cycles=5 measured_cycles=50 acknowledged_cycles=55 ready=55 clear_calls=55 unmounts=55 fixture_cleanup_acks=55 cache_zero_acks=55 cleanup_failures=0 errors=0 process_pid=11 process_started_ms=1 duration_ms=1000000 native_cleanup_scope=known_viewer_cache_dirs'
      );
    return (
      'NFV_LIFECYCLE result=' + phase + ' run=synthetic fixture=' +
      fixture +
      ' cycle=' +
      cycle +
      ' cycles=55 sample_phase=' +
      (cycle <= 5 ? 'warmup' : 'measured') +
      (phase === 'open' ? ' opened_at_ms=' : ' closed_at_ms=') +
      cycle * 100_000 +
      ' process_pid=11 process_started_ms=1 acknowledged_cycles=' +
      (cycle - 1) +
      ' ready=' +
      cycle +
      ' clear_calls=' +
      (cycle - (phase === 'open' ? 1 : 0)) +
      ' unmounts=' +
      (cycle - (phase === 'open' ? 1 : 0)) +
      ' fixture_cleanup_acks=' +
      (cycle - (phase === 'open' ? 1 : 0)) +
      ' cache_zero_acks=' +
      (cycle - (phase === 'open' ? 1 : 0)) +
      ' cleanup_failures=0 errors=0'
    );
  };
  const line = () => {
    const text = legacyLine();
    return ownershipDiagnostic ? text
      .replace('NFV_LIFECYCLE ', 'NFV_LIFECYCLE protocol=ownership6 ')
      .replace(/\b(cycles|acknowledged_cycles|ready|clear_calls|unmounts|fixture_cleanup_acks|cache_zero_acks)=55\b/gu, '$1=6')
      .replace('warmup_cycles=5 measured_cycles=50', 'diagnostic_cycles=6')
      .replace(/sample_phase=(warmup|measured)/u, 'sample_phase=diagnostic') : text;
  };
  return {
    calls,
    records,
    options: {
      runId,
      fixture,
      expectedPid: 11,
      expectedStartTicks: 123,
      expectedUid: 10001,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
      persist: async (name, record) => {
        assert.equal(
          records.some((x) => x.name === name),
          false
        );
        records.push({ name, record });
        if(name==='baseline' && delayBaselinePersistence) clock+=120_000;
        if (/^open-\d/u.test(name)) openPersisted = true;
        if (lateOpenPersistence && name.startsWith('open-release-')) clock += 120_000;
        if (name.startsWith('sample-')) persisted = true;
      },
      client: {
        text: async (args) => {
          calls.push({ args, clock });
          if (args[0] === 'exec-out') {
            if (lateObservation === 'open' && phase === 'open' && !openPersisted) clock += 240_000;
            if (lateObservation === 'closed' && phase === 'closed' && !captured) clock += 240_000;
            if (lateObservation === 'ack' && awaitingAck) clock += 30_000;
            if (lateObservation === 'final' && cycle === totalCycles + 1 && !awaitingAck) clock += 30_000;
            awaitingAck = false;
            if (persisted && changeDuringPersist)
              return '<hierarchy><node text="NFV_LIFECYCLE result=failed run=synthetic" /></hierarchy>';
            if (captured && reopenDuringSample)
              return '<hierarchy><node text="NFV_LIFECYCLE result=failed run=synthetic" /></hierarchy>';
            const button =
              phase === 'baseline' ? '<node content-desc="NFV_BASELINE_ACK run=synthetic baseline_at_ms=100" clickable="true" enabled="true" bounds="[0,90][100,130]" />' : cycle > totalCycles
                ? ''
                : '<node content-desc="' + (phase === 'open' ? 'NFV_OPEN_ACK' : 'NFV_SAMPLE_ACK') + ' run=synthetic cycle=' +
                  cycle +
                  (phase === 'open' ? ' opened_at_ms=' : ' closed_at_ms=') +
                  cycle * 100_000 +
                  '" clickable="true" enabled="true" bounds="' +
                  (phase === 'open' ? '[0,50][100,90]' : persisted && moveButtonDuringPersist ? '[100,0][300,40]' : '[0,0][100,40]') + '" />';
            return (
              '<hierarchy><node text="' +
              line() +
              '" content-desc="' +
              line() +
              '" resource-id="lifecycle-result" />' +
              button +
              '</hierarchy>'
            );
          }
          if (args[1] === 'ps')
            return (
              table +
              (worker || rendererWorker && cycle <= totalCycles && (phase === 'open' || phase === 'closed' && workerSurvives)
                ? '12 ' + workerName + '\n'
                : rendererWorker && workerReused ? '12 unrelated\n' : '')
            );
          if (args[1] === 'cat') {
            const pid=Number(args[2].split('/')[2]);
            const uid=pid===12 && fixture.endsWith('.pdf') ? 99001:10001;
            if(args[2].endsWith('/status')) return `Pid: ${pid}\nUid: ${uid} ${uid} ${uid} ${uid}\n`;
            return (restart || pid===12 && openPersisted && workerChangesDuringPersist ? stat.replace(/123$/u,'124'):stat).replace(/^11/u,String(pid));
          }
          if (args[1] === 'dumpsys') {
            captured = phase === 'closed';
            return malformedMemory
              ? 'unknown'
              : `** MEMINFO in pid ${args[3]} [${args[3]==='12'?workerName:packageName}] **\n` +
                'Pss Private Private SwapPss Rss Heap Heap Heap\n' +
                'Total Dirty Clean Dirty Total Size Alloc Free\n' +
                `Native Heap 10 8 0 0 12 20 15 5\nTOTAL PSS: ${100+(phase==='closed'?retainedDelta:0)}\nTOTAL RSS: ${200+(phase==='closed'?retainedDelta:0)}\n`;
          }
          if (args[1] === 'input') {
            if (phase === 'baseline') {phase='open';return '';}
            if (phase === 'open') { phase = 'closed'; return ''; }
            awaitingAck = true;
            if (!loseAck && cycle !== loseAckAt) {
              cycle += 1;
              phase = 'open';
              openPersisted = false;
              captured = false;
              persisted = false;
            }
            return '';
          }
          throw new Error('Unexpected command');
        },
      },
    },
  };
}

test('collector records55 real adapter cycles, waits10seconds each and verifies55 acknowledgements', async () => {
  const fixture = fake();
  const result = await collectRetainedRun(fixture.options);
  assert.equal(result.warmupSamples, 5);
  assert.equal(result.measuredSamples, 50);
  assert.equal(result.pss.passed, true);
  assert.equal(result.releaseAcceptance, false);
  const samples = fixture.records.filter((x) => x.name.startsWith('sample-'));
  assert.equal(samples.length, 55);
  assert.equal(
    fixture.records.filter((x) => x.name.startsWith('ack-')).length,
    55
  );
  assert.equal(samples.filter((x) => x.record.phase === 'warmup').length, 5);
  for (const { record } of samples)
    assert.ok(record.sampleStartedAtMs - record.observedAtMs >= 10_000);
  assert.equal(fixture.calls.filter((x) => x.args[1] === 'input').length, 111);
  assert.equal(fixture.records.filter(x=>/^open-\d/u.test(x.name)).length,55);
  const observations = fixture.records.filter(x => x.name.startsWith('hierarchy-observation-'));
  assert.equal(observations.length, 443);
  assert.equal(observations.length, fixture.calls.filter(x => x.args[0] === 'exec-out').length);
  for (const [index, observation] of observations.entries()) {
    assert.equal(observation.name, 'hierarchy-observation-' + String(index + 1).padStart(6, '0'));
    assert.match(observation.name, /^[A-Za-z0-9_-]{1,64}$/u);
    assert.equal(observation.record.sequence, index + 1);
    assert.equal(observation.record.rawUtf8Bytes, Buffer.byteLength(observation.record.raw, 'utf8'));
    assert.ok(observation.record.observedAtMs >= observation.record.commandStartedAtMs);
    if (index > 0) assert.ok(observation.record.observedAtMs >= observations[index - 1].record.observedAtMs);
  }
});

test('baseline is captured before first open after its10second observation delay',async()=>{
  const f=fake();const result=await collectRetainedRun(f.options);
  const baseline=f.records.find(x=>x.name==='baseline').record;
  assert.ok(baseline.capturedAtMs-baseline.observedAtMs>=10000);
  assert.equal(f.records[0].name,'hierarchy-observation-000001');
  assert.equal(f.records[1].name,'baseline');
  assert.equal(result.familyBudgets.rssKiB.passed,true);
});
for(const flag of ['skipBaseline','delayBaselinePersistence'])
  test(flag+' cannot launch cycles with an unverified baseline',async()=>{
    const f=fake({[flag]:true});await assert.rejects(collectRetainedRun(f.options));
    assert.equal(f.calls.filter(x=>x.args[1]==='input').length,0);
  });
test('integrated24MiB budget fails a flat but excessive retained plateau',async()=>{
  const f=fake({retainedDelta:24577});const result=await collectRetainedRun(f.options);
  assert.equal(result.pss.passed,true);
  assert.equal(result.familyBudgets.pssKiB.passed,false);
  assert.equal(result.familyBudgets.rssKiB.passed,false);
  assert.equal(result.releaseAcceptance,false);
});

for (const scenarioFixture of ['benchmark-document-50-pages.docx','benchmark-pdf-10mb.pdf']) {
  test(scenarioFixture + ' captures open worker and verifies exit for all55 cycles', async () => {
    const f=fake({scenarioFixture});
    await collectRetainedRun(f.options);
    const opens=f.records.filter(x=>/^open-\d/u.test(x.name));
    assert.equal(opens.length,55);
    assert.ok(opens.every(x=>x.record.openMemory.length===2));
    assert.ok(f.records.filter(x=>x.name.startsWith('sample-')).every(x=>x.record.raw.afterWorkerExit.observedWorkers===1));
  });
}
for(const failure of ['workerSurvives','workerReused','workerChangesDuringPersist']) {
  test(failure+' prevents closed sample acceptance',async()=>{
    const f=fake({scenarioFixture:'benchmark-document-50-pages.docx',[failure]:true});
    await assert.rejects(collectRetainedRun(f.options));
    assert.equal(f.records.some(x=>x.name==='final'),false);
    assert.equal(f.calls.filter(x=>x.args[1]==='input' && x.args[4]==='20').length,0);
  });
}

test('delayed open-release persistence never authorizes a tap', async () => {
  const fixture = fake({lateOpenPersistence:true});
  await assert.rejects(collectRetainedRun(fixture.options), /arrived after deadline/);
  assert.equal(fixture.calls.filter(x=>x.args[1]==='input' && x.args[4]!=='110').length,0);
});

for (const failure of [
  'worker',
  'restart',
  'malformedMemory',
  'reopenDuringSample',
  'loseAck',
  'changeDuringPersist',
]) {
  test(failure + ' fails without producing final acceptance', async () => {
    const fixture = fake({ [failure]: true });
    await assert.rejects(collectRetainedRun(fixture.options));
    assert.equal(
      fixture.records.some((x) => x.name === 'final'),
      false
    );
    assert.equal(fixture.records.at(-1).name, 'failure');
    assert.equal(
      fixture.calls.filter((x) => x.args[1] === 'input' && x.args[4] === '20').length,
      failure === 'loseAck' ? 1 : 0
    );
  });
}

test('ACK uses freshly observed coordinates after evidence persistence', async () => {
  const fixture = fake({ moveButtonDuringPersist: true });
  await collectRetainedRun(fixture.options);
  const taps = fixture.calls.filter((x) => x.args[1] === 'input' && x.args[4] === '20');
  assert.equal(taps.length, 55);
  assert.ok(taps.every((x) => x.args[3] === '200' && x.args[4] === '20'));
});

for (const phase of ['open', 'closed', 'ack', 'final']) {
  test('rejects valid ' + phase + ' observation returned after deadline', async () => {
    const fixture = fake({ lateObservation: phase });
    await assert.rejects(collectRetainedRun(fixture.options), /arrived after deadline/);
    assert.equal(fixture.records.some((x) => x.name === 'final'), false);
    assert.equal(fixture.records.at(-1).name, 'failure');
  });
}

test('strict process and memory records reject partial/duplicate input', () => {
  assert.throws(() => parseClosedProcessState('', stat, 11, 123));
  assert.throws(() =>
    parseClosedProcessState(table + '11 duplicate\n', stat, 11, 123)
  );
  assert.throws(() => parseMemory('TOTAL PSS: 1\nTOTAL PSS: 2\nTOTAL RSS: 3'));
  assert.throws(() => parseMemory('TOTAL PSS: -1\nTOTAL RSS: 3'));
  assert.throws(() => parseMemory('TOTAL PSS: 1,,00\nTOTAL RSS: 3'));
  assert.throws(() => parseMemory('TOTAL PSS: 123junk\nTOTAL RSS: 3'));
});

test('normalizes only the exact observed UIAutomator footer', () => {
  const xml = '<hierarchy><node /></hierarchy>';
  assert.equal(
    normalizeHierarchyOutput(xml + 'UI hierchary dumped to: /dev/tty'),
    xml
  );
  assert.equal(
    normalizeHierarchyOutput(xml + 'unrecognized diagnostic'),
    xml + 'unrecognized diagnostic'
  );
});

test('invalid XML after baseline release is persisted exactly before parsing fails with zero samples', async () => {
  const f = fake(), text = f.options.client.text;
  const invalid = '<hierarchy><node text="\u0000" /></hierarchy>UI hierchary dumped to: /dev/tty';
  f.options.client.text = async args => {
    const raw = await text(args);
    return args[0] === 'exec-out' && f.records.some(record => record.name === 'baseline-release') ? invalid : raw;
  };
  await assert.rejects(collectRetainedRun(f.options));
  const raw = f.records.find(record => record.name === 'hierarchy-observation-000003');
  assert.equal(raw.record.raw, invalid);
  assert.equal(raw.record.rawUtf8Bytes, Buffer.byteLength(invalid, 'utf8'));
  assert.equal(f.records.at(-2), raw);
  assert.equal(f.records.at(-1).name, 'failure');
  assert.equal(f.records.at(-1).record.completedSamples, 0);
  assert.equal(f.records.some(record => record.name.startsWith('sample-')), false);
  assert.equal(f.records.some(record => record.name === 'final'), false);
  assert.equal(f.calls.filter(call => call.args[1] === 'input').length, 1);
  assert.equal(f.calls.filter(call => call.args[0] === 'exec-out').length, 3);
});

test('raw hierarchy persistence failure stops before parsing, further observations or acknowledgements', async () => {
  const f = fake(), persist = f.options.persist;
  const failure = new Error('synthetic raw hierarchy persistence failure');
  const invalid = '<hierarchy><node text="\u0000" /></hierarchy>';
  let attempts = 0;
  const text = f.options.client.text;
  f.options.client.text = async args => {await text(args); return invalid;};
  f.options.persist = async (name, record) => {
    if (name.startsWith('hierarchy-observation-')) {
      attempts++;
      assert.equal(record.raw, invalid);
      throw failure;
    }
    return persist(name, record);
  };
  await assert.rejects(collectRetainedRun(f.options), error => error === failure);
  assert.equal(attempts, 1);
  assert.equal(f.calls.length, 1);
  assert.equal(f.records.length, 1);
  assert.equal(f.records[0].name, 'failure');
  assert.equal(f.records[0].record.message, failure.message);
  assert.equal(f.records[0].record.completedSamples, 0);
});

test('failure-report persistence cannot replace the original collector error', async () => {
  const f = fake();
  const original = Object.assign(new Error('synthetic command timeout'), { code: 'ETIMEDOUT' });
  const reporting = Object.assign(new Error('synthetic unavailable evidence volume'), { code: 'ENOSPC' });
  const writes = [];
  f.options.client.text = async () => { throw original; };
  f.options.persist = async (name, record) => {
    writes.push({ name, record });
    throw reporting;
  };
  await assert.rejects(collectRetainedRun(f.options), error => error === original);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].name, 'failure');
  assert.equal(writes[0].record.completedSamples, 0);
  assert.equal(writes[0].record.barrier.phase, 'failed');
});

async function diskWriter(t) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'nfv-collector-disk-')));
  const writer = await createEvidenceWriter({ root, runId });
  t.after(async () => {
    // Only the fresh synthetic test directory is writable/removable here.
    for (const name of await readdir(root)) await chmod(path.join(root, name), 0o700);
    await rm(root, { recursive: true });
  });
  return writer;
}

async function replayDiskSeal(writer, seal) {
  const bytes = await readFile(path.join(writer.directory, 'ledger.json'));
  const hash = value => createHash('sha256').update(value).digest('hex');
  assert.equal(hash(bytes), seal.ledgerSha256);
  const ledger = JSON.parse(bytes);
  assert.equal(ledger.status, seal.status);
  for (const record of ledger.records) {
    const saved = await readFile(path.join(writer.directory, record.name));
    assert.equal(saved.length, record.bytes);
    assert.equal(hash(saved), record.sha256);
  }
  assert.deepEqual((await readdir(writer.directory)).sort(),
    [...ledger.records.map(record => record.name), 'ledger.json', 'seal.json'].sort());
  return ledger;
}

test('complete fake host composes with real durable writer and replays all 55 samples and acknowledgements', async t => {
  const f = fake(), writer = await diskWriter(t), persist = f.options.persist;
  f.options.persist = async (name, record) => {
    await writer.persist(name, record);
    await persist(name, record);
  };
  const result = await collectRetainedRun(f.options);
  assert.equal(result.warmupSamples, 5);
  assert.equal(result.measuredSamples, 50);
  assert.equal(result.releaseAcceptance, false);
  const seal = await writer.seal({ status: 'complete' });
  const ledger = await replayDiskSeal(writer, seal);
  assert.equal(ledger.records.filter(record => /^sample-\d+\.json$/.test(record.name)).length, 55);
  assert.equal(ledger.records.filter(record => /^ack-\d+\.json$/.test(record.name)).length, 55);
  assert.equal(ledger.records.filter(record => record.name === 'final.json').length, 1);
  assert.equal(ledger.records.some(record => record.name === 'failure.json'), false);
});

test('ownership diagnostic completes six real-writer sample/ACK pairs with no acceptance evaluator or warmup labels', async t => {
  const f = fake({ ownershipDiagnostic: true, retainedDelta: 1_000_000 });
  const writer = await diskWriter(t), persist = f.options.persist;
  f.options.persist = async (name, record) => { await writer.persist(name, record); await persist(name, record); };
  const result = await collectOwnershipDiagnosticRun(f.options);
  assert.equal(result.claim, 'SIX_CYCLE_OWNERSHIP_DIAGNOSTIC_ONLY');
  assert.equal(result.diagnosticCycles, 6);
  assert.equal(result.completedSamples, 6);
  assert.equal(result.releaseAcceptance, false);
  for (const key of ['passed', 'pss', 'rss', 'familyBudgets', 'nativeHeapTrends', 'warmupSamples', 'measuredSamples']) {
    assert.equal(Object.hasOwn(result, key), false, key);
  }
  const ledger = await replayDiskSeal(writer, await writer.seal({ status: 'complete' }));
  assert.equal(ledger.records.filter(r => /^sample-\d+\.json$/u.test(r.name)).length, 6);
  assert.equal(ledger.records.filter(r => /^ack-\d+\.json$/u.test(r.name)).length, 6);
  assert.equal(f.calls.filter(r => r.args[1] === 'input').length, 13);
  for (const { record } of f.records.filter(r => r.name.startsWith('sample-'))) {
    assert.equal(record.phase, 'diagnostic');
    assert(record.sampleStartedAtMs - record.observedAtMs >= 10_000);
  }
  for (const { record } of f.records.filter(r => /^ack-\d/u.test(r.name))) assert.equal(record.collectorRelease.phase, 'diagnostic');
});

for (const failureAt of [null, 'journal', 'identity']) {
  test(`six-cycle collector and durable terminal composition: ${failureAt ?? 'complete'}`, async t => {
    const f = fake({ ownershipDiagnostic: true }), writer = await diskWriter(t);
    const fakePersist = f.options.persist, primary = new Error('synthetic post-workload failure');
    let report;
    const operation = completeOwnershipDiagnostic({
      writer,
      workload: ({ persist }) => collectOwnershipDiagnosticRun({ ...f.options,
        persist: async (name, value) => { await persist(name, value); await fakePersist(name, value); },
      }),
      verifyJournal: async () => {
        if (failureAt === 'journal') throw primary;
        return { verified: true, records: 31, claim: 'SYNTHETIC_JOURNAL_CHECK_ONLY' };
      },
      verifyPostIdentity: async () => {
        if (failureAt === 'identity') throw primary;
        return { verified: true, pid: 11, startTicks: 123, uid: 10001, claim: 'SYNTHETIC_IDENTITY_CHECK_ONLY' };
      },
      report: async value => { report = value; throw new Error('synthetic reporter failure'); },
    });
    if (failureAt) await assert.rejects(operation, error => error === primary);
    else assert.equal((await operation).status, 'complete');
    const seal = JSON.parse(await readFile(path.join(writer.directory, 'seal.json')));
    const ledger = await replayDiskSeal(writer, seal);
    assert.equal(seal.status, failureAt ? 'failed' : 'complete');
    assert.equal(ledger.records.filter(r => /^sample-\d+\.json$/u.test(r.name)).length, 6);
    assert.equal(ledger.records.filter(r => /^ack-\d+\.json$/u.test(r.name)).length, 6);
    assert.equal(ledger.records.some(r => r.name === 'diagnostic-summary.json'), failureAt === null);
    assert.equal(report.releaseAcceptance, false);
    assert.equal(report.heapCaptureEligible, false);
  });
}

test('explicit collectors reject opposite host protocols without advancing baseline', async () => {
  for (const [collect, ownershipDiagnostic] of [[collectRetainedRun, true], [collectOwnershipDiagnosticRun, false]]) {
    const f = fake({ ownershipDiagnostic });
    await assert.rejects(collect({ ...f.options, ownershipDiagnostic, cycles: 6 }));
    assert.equal(f.calls.some(r => r.args[1] === 'input'), false);
    assert.equal(f.records.some(r => r.name === 'final'), false);
  }
});

test('ownership collector rejects any fixture other than its fixed text workload before device access', async () => {
  const f = fake({ ownershipDiagnostic: true, scenarioFixture: 'benchmark-pdf-10mb.pdf' });
  await assert.rejects(collectOwnershipDiagnosticRun(f.options), /registered text fixture/u);
  assert.equal(f.calls.length, 0);
});

for (const options of [{ loseAck: true }, { restart: true }, { worker: true }, { skipBaseline: true },
  { reopenDuringSample: true }, { lateObservation: 'final' }, { changeDuringPersist: true }]) {
  test(`ownership diagnostic never completes after ${Object.keys(options)[0]}`, async () => {
    const f = fake({ ownershipDiagnostic: true, ...options });
    await assert.rejects(collectOwnershipDiagnosticRun(f.options));
    assert.equal(f.records.some(r => r.name === 'final'), false);
    assert.equal(f.records.at(-1).name, 'failure');
    assert.equal(f.records.at(-1).record.barrier.phase, 'failed');
  });
}

test('ownership diagnostic preserves original failure when reporting also fails', async () => {
  const f = fake({ ownershipDiagnostic: true });
  const original = new Error('synthetic original');
  f.options.client.text = async () => { throw original; };
  f.options.persist = async () => { throw new Error('synthetic reporting'); };
  await assert.rejects(collectOwnershipDiagnosticRun(f.options), error => error === original);
});

test('ownership diagnostic missing sixth ACK never turns a five-cycle prefix into completion', async () => {
  const f = fake({ ownershipDiagnostic: true, loseAckAt: 6 });
  await assert.rejects(collectOwnershipDiagnosticRun(f.options), /did not acknowledge/u);
  assert.equal(f.records.filter(r => r.name.startsWith('sample-')).length, 6);
  assert.equal(f.records.filter(r => /^ack-\d/u.test(r.name)).length, 5);
  assert.equal(f.records.some(r => r.name === 'final'), false);
  assert.equal(f.records.at(-1).record.completedSamples, 5);
  assert.equal(f.records.at(-1).record.barrier.phase, 'failed');
});

for (const ownershipDiagnostic of [true, false]) test(`terminal ACK identity is checked before saving ${ownershipDiagnostic ? 'six' : '55'} completed acknowledgements`, async () => {
  const f = fake({ ownershipDiagnostic });
  const text = f.options.client.text;
  let changed = false;
  f.options.client.text = async args => {
    const raw = await text(args);
    if (!changed && args[0] === 'exec-out' && raw.includes('result=complete')) {
      changed = true;
      return raw.replaceAll('process_pid=11', 'process_pid=12');
    }
    return raw;
  };
  await assert.rejects((ownershipDiagnostic ? collectOwnershipDiagnosticRun : collectRetainedRun)(f.options), /acknowledgement identity/u);
  const cycles = ownershipDiagnostic ? 6 : 55;
  assert.equal(f.records.some(r => r.name === 'ack-' + String(cycles).padStart(2, '0')), false);
  assert.equal(f.records.some(r => r.name === 'final'), false);
  assert.equal(f.records.at(-1).record.completedSamples, cycles - 1);
});

for (const interruptedRecord of ['hierarchy-observation-000001', 'final']) {
  test(`real writer destination loss at ${interruptedRecord} preserves original error and never seals complete`, async t => {
    const f = fake(), writer = await diskWriter(t), persist = f.options.persist;
    const detached = writer.directory + '-detached';
    const names = [];
    let original;
    f.options.persist = async (name, record) => {
      names.push(name);
      if (name === interruptedRecord) await rename(writer.directory, detached);
      try { await writer.persist(name, record); }
      catch (error) { if (name === interruptedRecord) original = error; throw error; }
      await persist(name, record);
    };
    try {
      await assert.rejects(collectRetainedRun(f.options), error => error === original && error.code === 'ENOENT');
    } finally {
      await rename(detached, writer.directory);
    }
    assert.deepEqual(names.slice(-2), [interruptedRecord, 'failure']);
    if (interruptedRecord.startsWith('hierarchy-')) assert.equal(f.calls.length, 1);
    await assert.rejects(writer.seal({ status: 'complete' }));
    const seal = await writer.seal({ status: 'failed' });
    const ledger = await replayDiskSeal(writer, seal);
    assert.equal(ledger.records.some(record => record.name === 'final.json'), false);
    assert.equal(ledger.records.filter(record => /^sample-\d+\.json$/.test(record.name)).length,
      interruptedRecord === 'final' ? 55 : 0);
  });
}

test('delayed raw hierarchy persistence remains inside the existing open deadline', async () => {
  const f = fake(), persist = f.options.persist;
  f.options.persist = async (name, record) => {
    await persist(name, record);
    if (name === 'hierarchy-observation-000003') await f.options.sleep(240_000);
  };
  await assert.rejects(collectRetainedRun(f.options), /open observation arrived after deadline/);
  const observation = f.records.find(record => record.name === 'hierarchy-observation-000003');
  assert.equal(observation.record.observedAtMs, 10_000);
  assert.equal(f.calls.filter(call => call.args[1] === 'input').length, 1);
  assert.equal(f.records.some(record => record.name === 'open-01'), false);
});

test('raw hierarchy evidence is bounded in UTF-8 bytes before persistence', async () => {
  const f = fake(), text = f.options.client.text;
  f.options.client.text = async args => {await text(args); return '\u{1F600}'.repeat(524_289);};
  await assert.rejects(collectRetainedRun(f.options), /invalid bounded hierarchy output/);
  assert.equal(f.records.length, 1);
  assert.equal(f.records[0].name, 'failure');
  assert.equal(f.calls.length, 1);
});

test('closed process state accepts space-containing kernel names through the shared strict parser', () => {
  const withKernelThreads = 'PID NAME\n2 [kworker/u16:0 events_unbound]\n' +
    '3 [irq/42-synthetic test]\n11 ' + packageName + '\n';
  assert.deepEqual(parseClosedProcessState(withKernelThreads, stat, 11, 123),
    {pid: 11, startTicks: 123, knownPackageWorkers: 0});
  for (const bad of [
    withKernelThreads + '11 duplicate\n',
    withKernelThreads + '12 ' + packageName + ':unexpected\n',
    withKernelThreads.replace('11 ' + packageName, '12 ' + packageName),
    withKernelThreads + '4 unbracketed kernel words\n',
  ]) assert.throws(() => parseClosedProcessState(bad, stat, 11, 123));
});
