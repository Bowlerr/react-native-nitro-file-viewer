import assert from 'node:assert/strict';
import test from 'node:test';
import {
  collectRetainedRun,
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
} = {}) {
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
  const line = () => {
    if(phase==='baseline') return `NFV_LIFECYCLE result=baseline run=synthetic fixture=${fixture} cycles=55 baseline_at_ms=100 process_pid=11 process_started_ms=1 staged_files=0 staged_bytes=0 staged_symlinks=0 known_cache_files=0 known_cache_bytes=0 known_cache_symlinks=0 acknowledged_cycles=0 ready=0 clear_calls=0 unmounts=0 fixture_cleanup_acks=0 cache_zero_acks=0 cleanup_failures=0 errors=0`;
    if (cycle === 56)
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
            if (lateObservation === 'final' && cycle === 56 && !awaitingAck) clock += 30_000;
            awaitingAck = false;
            if (persisted && changeDuringPersist)
              return '<hierarchy><node text="NFV_LIFECYCLE result=failed run=synthetic" /></hierarchy>';
            if (captured && reopenDuringSample)
              return '<hierarchy><node text="NFV_LIFECYCLE result=failed run=synthetic" /></hierarchy>';
            const button =
              phase === 'baseline' ? '<node content-desc="NFV_BASELINE_ACK run=synthetic baseline_at_ms=100" clickable="true" enabled="true" bounds="[0,90][100,130]" />' : cycle > 55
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
              (worker || rendererWorker && cycle <= 55 && (phase === 'open' || phase === 'closed' && workerSurvives)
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
            if (!loseAck) {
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
});

test('baseline is captured before first open after its10second observation delay',async()=>{
  const f=fake();const result=await collectRetainedRun(f.options);
  const baseline=f.records.find(x=>x.name==='baseline').record;
  assert.ok(baseline.capturedAtMs-baseline.observedAtMs>=10000);
  assert.equal(f.records[0].name,'baseline');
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
