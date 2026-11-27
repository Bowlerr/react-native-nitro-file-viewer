import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { OFFICE_PART_CAPTURE_CASES, OFFICE_QA_APP_ID, readOfficePartCaptureBinding, exactMaestroTextPattern, expectedScreenshotsForCaptureFlow } from '../scripts/e2e/office-part-capture-contract.mjs';
import vm from 'node:vm';
import test, { after } from 'node:test';

const indexPath = process.env.NFV_WORKSHEET_REFERENCE_INDEX;
const runnerUrl = new URL('../scripts/e2e/run-maestro-matrix.mjs', import.meta.url);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

test('the integrated first group captures both parts, then the return, in the requested file order', () => {
  assert.deepEqual(OFFICE_PART_CAPTURE_CASES.map(item => item.key), ['xlsx', 'xls', 'ods', 'pptx']);
  for (const item of OFFICE_PART_CAPTURE_CASES) {
    assert.deepEqual(item.captures.map(visit => visit.partIndex), [0, 1, 0]);
    const flow = readFileSync(new URL('../.maestro/' + item.flow, import.meta.url), 'utf8');
    assert.deepEqual([...flow.matchAll(/^- takeScreenshot: '([^']+)'$/gm)].map(match => match[1] + '.png'),
      item.captures.map(visit => visit.name));
  }
});

test('capture requires a clean empty start, the exact URI and a stable selected part', () => {
  const fixtureUriRoot = 'file:///test-fixtures';
  for (const item of OFFICE_PART_CAPTURE_CASES) {
    const uri = fixtureUriRoot + '/' + item.file;
    const yaml = readFileSync(new URL('../.maestro/' + item.flow, import.meta.url), 'utf8');
    const params = { flow: item.flow, reportName: item.reportName, required: true, fixtureUriRoot,
      environment: { DOCUMENT_URI: uri, DOCUMENT_URI_REGEX: exactMaestroTextPattern(uri) } };
    assert.deepEqual(expectedScreenshotsForCaptureFlow({ ...params, yaml }), item.captures.map(c => c.name));
    assert.throws(() => expectedScreenshotsForCaptureFlow({ ...params,
      yaml: yaml.replace(OFFICE_QA_APP_ID, 'nitrofileviewer.example.sheetsqa20261102') }), /exact corrected QA app/);
    assert.throws(() => expectedScreenshotsForCaptureFlow({ ...params, yaml: yaml.replace("visible: 'No document open'", "visible: 'Rendered document viewport'") }));
    assert.throws(() => expectedScreenshotsForCaptureFlow({ ...params, yaml: yaml.replace("text: '^" + item.readyText + "$'", "text: '^Opening locally…$'") }));
    assert.throws(() => expectedScreenshotsForCaptureFlow({ ...params, yaml, environment: { ...params.environment, DOCUMENT_URI: uri + '.different' } }));
  }
});

test('a current capture binds the installed app, its own fixture copies and the selected Simulator', t => {
  const dir = mkdtempSync(join(tmpdir(), 'nfv-synthetic-receipts-'));
  t.after(() => rmSync(dir, { recursive: true }));
  let seq = 0;
  const save = value => {
    const path = join(dir, String(++seq) + '.json'), bytes = Buffer.from(JSON.stringify(value));
    writeFileSync(path, bytes, { flag: 'wx', mode: 0o600 });
    return { path, bytes: bytes.length, sha256: hash(bytes) };
  };
  const deviceId = 'SYNTHETIC-NO-DEVICE', container = '/synthetic/application/current';
  const stage = container + '/Documents/first-group', fixtureUriRoot = 'file://' + stage;
  const maestroBin = '/synthetic/maestro';
  const installed = ['NitroFileViewerExample', 'Info.plist', 'main.jsbundle'].map((path, i) => ({
    path, bytes: i + 1, actualBytes: i + 1, sha256: hash(path), actualSha256: hash(path), match: true,
  }));
  const core = installed.map(({ bytes, sha256 }, i) => ({ kind: ['executable', 'infoPlist', 'jsBundle'][i], bytes, sha256 }));
  const copies = OFFICE_PART_CAPTURE_CASES.map(({ file: name, bytes, sha256 }) => ({ name, bytes, sha256, destination: stage + '/' + name }));
  const install = { kind: 'NFV_QA_INSTALLED_SOURCE_BINDING', bundleId: 'nitrofileviewer.example.sheetsqa20261103',
    udid: deviceId, container, stage, installed, fixtures: copies };
  const entry = { schemaVersion: 1, kind: 'NFV_IOS_QA_PART_CAPTURE_ENTRY', appId: install.bundleId,
    canonicalReleaseAppId: 'nitrofileviewer.example', identityScope: 'LOCAL_WORKSHEET_QA_OVERLAY', platform: 'ios-simulator', deviceId,
    driver: { backend: 'maestro', executable: maestroBin, observedVersion: 'synthetic',
      existingRunnerCompatibilityReviewed: true, exactFieldValueReadbackReviewed: true, freshEmptyToPartTransitionReviewed: true,
      readyObservationMode: 'empty-to-stable-part', receipt: save({ synthetic: true }) },
    app: { finishedArtifact: true, installedIdentityMatched: true, producedCore: core, installedBeforeCore: core },
    fixtures: copies.map(({ name: file, bytes, sha256 }) => ({ file, uri: fixtureUriRoot + '/' + file,
      sourceBytes: bytes, copyBytes: bytes, sourceSha256: sha256, copySha256: sha256 })), fixtureBeforeReceipt: save({ synthetic: true }) };
  function check(installedBinding, root = fixtureUriRoot) {
    const pin = save({ ...entry, app: { ...entry.app, receipt: save(installedBinding) } });
    return readOfficePartCaptureBinding(pin.path, pin.sha256, { deviceId, fixtureUriRoot: root, maestroBin });
  }
  assert.equal(check(install).appId, install.bundleId);
  assert.throws(() => check({ ...install, bundleId: 'nitrofileviewer.example.sheetsqa20261102' }), /Install receipt/);
  assert.throws(() => check({ ...install, udid: 'OTHER-SIMULATOR' }), /Install receipt/);
  assert.throws(() => check(install, 'file:///synthetic/application/old/Documents/first-group'), /Install receipt/);
  assert.throws(() => check({ ...install, stage: container + '/Documents/../wrong' }), /Install receipt/);
  assert.throws(() => check({ ...install, installed: [{ ...installed[0], actualSha256: hash('old') }, ...installed.slice(1)] }), /core differs/);
  assert.throws(() => check({ ...install, fixtures: [{ ...copies[0], destination: '/stale/spreadsheet.xlsx' }, ...copies.slice(1)] }), /source\/copy\/URI mismatch/);
});

if (!indexPath) {
  test('private source-reference checks require NFV_WORKSHEET_REFERENCE_INDEX', { skip: true }, () => {});
} else {
  const index = JSON.parse(readFileSync(indexPath, 'utf8'));
  const catalog = JSON.parse(readFileSync(index.referenceCatalog.path, 'utf8'));
  const historical = JSON.parse(readFileSync(index.historicalObservation.path, 'utf8'));
  const scratch = mkdtempSync(join(tmpdir(), 'nfv-worksheet-capture-'));
  const observations = [];
  const clone = value => structuredClone(value);
  let sequence = 0;
  const pin = path => { const bytes = readFileSync(path); return { path, bytes: bytes.length, sha256: hash(bytes) }; };
  const put = (name, value) => {
    const path = join(scratch, (++sequence) + '-' + name + '.json');
    writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    return pin(path);
  };

  const runner = readFileSync(runnerUrl, 'utf8');

  async function invoke(request) {
    let stdout = '', writes = 0, spawns = 0;
    const requestPin = request === null ? null : put('request', request);
    const fakeProcess = {
      env: {
        NFV_MAESTRO_PART_REVIEW_ONLY: '1',
        ...(requestPin ? { NFV_MAESTRO_PART_REVIEW_REQUEST: requestPin.path,
          NFV_MAESTRO_PART_REVIEW_REQUEST_SHA256: requestPin.sha256 } : {}),
      },
      platform: process.platform, argv: ['node', fileURLToPath(runnerUrl)],
      stdout: { write: value => { stdout += value; } }, stderr: { write: () => {} },
      exitCode: null,
    };
    const context = vm.createContext({ process: fakeProcess, console, Buffer, URL, URLSearchParams });
    const module = new vm.SourceTextModule(runner, {
      context, identifier: runnerUrl.href,
      initializeImportMeta(meta) { meta.url = runnerUrl.href; },
    });
    await module.link(async specifier => {
      let imported;
      if (specifier.startsWith('node:')) imported = { ...await import(specifier) };
      else imported = { ...await import(new URL(specifier, runnerUrl).href) };
      if (specifier === 'node:child_process') {
        imported.spawnSync = () => { spawns += 1; throw new Error('Driver/process entry forbidden in offline review'); };
      }
      if (specifier === 'node:fs') {
        for (const key of ['writeFileSync', 'mkdirSync', 'mkdtempSync', 'renameSync']) {
          imported[key] = () => { writes += 1; throw new Error('Capture-path write forbidden in offline review'); };
        }
      }
      return new vm.SyntheticModule(Object.keys(imported), function () {
        for (const [key, value] of Object.entries(imported)) this.setExport(key, value);
      }, { context });
    });
    await module.evaluate();
    assert.equal(spawns, 0); assert.equal(writes, 0);
    return { exitCode: fakeProcess.exitCode, report: JSON.parse(stdout), spawns, capturePathWrites: writes };
  }

  function requestFor(observationPin, override = {}) {
    const record = { captureKey: 'xlsx:first', partKey: 'xlsx#Summary', runId: null, sessionId: null,
      observationPin, captureEventPin: null, independentReviewPin: null, ...override };
    return { schemaVersion: 1, kind: 'NFV_OFFICE_PART_REVIEW_REQUEST',
      referenceIndexPin: pin(indexPath), currentRunPin: null, sessionContextPin: null,
      reviewPacketPin: put('review-packet', { schemaVersion: 1, kind: 'NFV_OFFICE_PART_WORKSHEET_REVIEW',
        evidenceMode: 'HISTORICAL_NEGATIVE_CONTROL', captures: [record] }) };
  }

  function missingCurrentCapture() {
    const artifactRoot = join(scratch, 'future-run-' + (++sequence));
    mkdirSync(artifactRoot, { mode: 0o700 });
    const relativePath = 'screenshots/qa-office-parts-xlsx/qa-xlsx-summary-first-body.png';
    const runId = 'SYNTHETIC-OFFLINE-RUN', sessionId = 'SYNTHETIC-CURRENT-SESSION';
    const fixture = historical.fixture;
    const run = { schemaVersion: 1, kind: 'NFV_OFFICE_PART_CAPTURE_CURRENT_RUN',
      scope: 'ios-office-part-capture', runId, deviceId: 'SYNTHETIC-NO-DEVICE', appId: OFFICE_QA_APP_ID,
      artifactRoot, sources: ['xls', 'xlsx', 'ods'].map(format => {
        const part = catalog.parts.find(value => value.format === format);
        return { file: part.file, uri: 'file:///SYNTHETIC-NO-DEVICE/' + part.file,
          bytes: part.fixture.bytes, sha256: part.fixture.sha256 };
      }), captures: [{ relativePath, sha256: historical.capture.sha256 }] };
    const uri = run.sources.find(value => value.file === fixture.file).uri;
    const loadStart = put('load-start', { kind: 'NFV_OFFICE_PART_RAW_SESSION_EVENT', phase: 'load-start',
      runId, deviceId: run.deviceId, fixtureSha256: fixture.sha256, uri,
      payload: { sessionId, requestedFormat: 'xlsx' } });
    const ready = put('ready', { kind: 'NFV_OFFICE_PART_RAW_SESSION_EVENT', phase: 'ready',
      runId, deviceId: run.deviceId, fixtureSha256: fixture.sha256, uri,
      payload: { sessionId, metadata: { format: 'xlsx' } } });
    const sessions = { schemaVersion: 1, kind: 'NFV_OFFICE_PART_SESSION_CONTEXT',
      runId, deviceId: run.deviceId, appId: run.appId,
      opens: [{ fixture: fixture.file, sessionId, priorSessionId: 'SYNTHETIC-PRIOR', loadStart, ready }] };
    const event = { kind: 'NFV_OFFICE_PART_ORIGINAL_CAPTURE_EVENT', id: 'SYNTHETIC-CAPTURE-1', ordinal: 1,
      runId, sessionId, fixtureSha256: fixture.sha256, partIndex: 0, partName: 'Summary', visit: 'first',
      relativePath, pngSha256: historical.capture.sha256, method: 'maestro.takeScreenshot',
      frameKind: 'ORIGINAL_FULL_DRIVER_FRAME', transforms: [] };
    const observation = clone(historical);
    observation.capture.path = join(artifactRoot, relativePath);
    observation.originality = 'claimed-phone-original';
    const observationPin = put('unavailable-original-observation', observation);
    const request = requestFor(observationPin, { runId, sessionId, captureEventPin: put('capture-event', event) });
    request.currentRunPin = put('current-run', run); request.sessionContextPin = put('sessions', sessions);
    return { request, run, sessions, event, observation, runId, sessionId };
  }

  function record(name, result, full = false, request = undefined) {
    observations.push({ name, exitCode: result.exitCode, report: full ? result.report : {
      visualVerdict: result.report.visualVerdict, acceptedPhoneCaptures: result.report.acceptedPhoneCaptures,
      measuredCaptureVisits: result.report.measuredCaptureVisits,
      captures: result.report.captures.map(item => ({ captureKey: item.captureKey, status: item.status, reasons: item.reasons })),
    }, request, spawns: result.spawns, capturePathWrites: result.capturePathWrites });
  }

  // The installed runner is tested directly below; no patch or preimage is needed.

  test('same runner review-only entry leaves nine unavailable visits pending with no device or writes', async () => {
    const result = await invoke(null);
    assert.equal(result.exitCode, 3);
    assert.equal(result.report.visualVerdict, 'PENDING');
    assert.equal(result.report.captures.length, 9);
    assert.equal(result.report.measuredCaptureVisits, 0);
    assert.equal(result.report.acceptedPhoneCaptures, 0);
    record('unavailable-all-nine', result);
  });

  test('same runner entry measures and rejects the real historical tiny original', async () => {
    const request = requestFor(index.historicalObservation);
    request.reviewPacketPin = index.historicalReviewPacket;
    const result = await invoke(request);
    const capture = result.report.captures.find(item => item.captureKey === 'xlsx:first');
    assert.equal(result.exitCode, 2);
    assert.equal(capture.status, 'REJECTED_TINY_BODY');
    assert.equal(capture.measurement.historicalBody.ordinaryRowPixels, 16);
    assert.equal(capture.measurement.historicalBody.tableABSpanPixels, 258);
    assert.deepEqual(capture.measurement.historicalBody.labelInkHeights, [9, 11, 11]);
    assert.equal(result.report.measuredCaptureVisits, 1);
    assert.equal(result.report.acceptedPhoneCaptures, 0);
    assert.equal(result.report.captures.filter(item => item.status.startsWith('PENDING')).length, 8);
    record('genuine-historical-tiny', result, true, request);
  });

  test('historical Summary relabelled as Data cannot qualify through that entry', async () => {
    const result = await invoke(requestFor(index.historicalObservation, { partKey: 'xlsx#Data 2026' }));
    const capture = result.report.captures.find(item => item.captureKey === 'xlsx:first');
    assert.equal(capture.status, 'REJECTED_BINDING');
    assert.ok(capture.reasons.some(reason => reason.includes('different worksheet part')));
    assert.equal(result.report.acceptedPhoneCaptures, 0);
    record('relabelled-part', result);
  });

  test('missing genuine PNG stays pending even with coherent synthetic current/session/event claims', async () => {
    const fixture = missingCurrentCapture();
    const result = await invoke(fixture.request);
    const capture = result.report.captures.find(item => item.captureKey === 'xlsx:first');
    assert.equal(capture.status, 'PENDING_CAPTURE');
    assert.equal(result.report.visualVerdict, 'PENDING');
    assert.equal(result.report.measuredCaptureVisits, 0);
    assert.equal(result.report.acceptedPhoneCaptures, 0);
    record('missing-real-frame-coherent-claims', result);
  });

  test('unrelated current session is rejected before a missing frame can qualify', async () => {
    const fixture = missingCurrentCapture();
    const packet = JSON.parse(readFileSync(fixture.request.reviewPacketPin.path, 'utf8'));
    packet.captures[0].sessionId = 'SYNTHETIC-STALE-SESSION';
    fixture.request.reviewPacketPin = put('stale-session-packet', packet);
    const result = await invoke(fixture.request);
    const capture = result.report.captures.find(item => item.captureKey === 'xlsx:first');
    assert.equal(capture.status, 'REJECTED_BINDING');
    assert.ok(capture.reasons.some(reason => reason.includes('current native open session')));
    assert.equal(result.exitCode, 2);
    record('wrong-current-session', result);
  });

  test('unrelated current run cannot qualify', async () => {
    const fixture = missingCurrentCapture();
    const packet = JSON.parse(readFileSync(fixture.request.reviewPacketPin.path, 'utf8'));
    packet.captures[0].runId = 'SYNTHETIC-OTHER-RUN';
    fixture.request.reviewPacketPin = put('other-run-packet', packet);
    const result = await invoke(fixture.request);
    const capture = result.report.captures.find(item => item.captureKey === 'xlsx:first');
    assert.equal(capture.status, 'REJECTED_BINDING');
    assert.ok(capture.reasons.some(reason => reason.includes('unrelated current run')));
    record('wrong-current-run', result);
  });

  test('a relabelled return visit cannot stand in for Summary first', async () => {
    const raw = clone(historical); raw.visit = 'return';
    const result = await invoke(requestFor(put('wrong-visit', raw)));
    const capture = result.report.captures.find(item => item.captureKey === 'xlsx:first');
    assert.equal(capture.status, 'REJECTED_BINDING');
    assert.ok(capture.reasons.some(reason => reason.includes('source/part/visit')));
    record('wrong-visit', result);
  });

  test('exit-zero source-reference measurement and synthetic positive review are never visual passes', async () => {
    const part = catalog.parts.find(value => value.key === 'xlsx#Summary');
    const raw = clone(historical);
    raw.originality = 'claimed-phone-original'; raw.capture = part.reference;
    raw.bodyRect = { x: 0, y: 0, width: part.reference.width, height: part.reference.height };
    const top = { x: 41, y: 83, width: 376, height: 5 };
    const probe = (rect, pick, rgb) => ({ rect, direction: 'horizontal', pick, rgb,
      tolerance: 0, minimumCoverage: 1, clipped: false });
    raw.landmarks = [
      { id: 'col:A.start', probe: probe(top, 'start', [183, 193, 208]) },
      { id: 'col:B.end', probe: probe(top, 'end', [183, 193, 208]) },
      { id: 'row:3.start', probe: probe(top, 'center', [183, 193, 208]) },
      { id: 'row:7.start', probe: probe({ ...top, y: 163 }, 'center', [187, 196, 209]) },
    ];
    raw.inkRegions = [
      { cell: 'A4', label: 'Total revenue', rect: { x: 42, y: 106, width: 210, height: 18 } },
      { cell: 'A5', label: 'Average order', rect: { x: 42, y: 126, width: 210, height: 18 } },
    ];
    const request = requestFor(put('reference-positive-measurement', raw), {
      independentReviewPin: put('synthetic-positive-review', { kind: 'SYNTHETIC_OFFLINE_TEST_ONLY', verdict: 'PASS' }),
    });
    const result = await invoke(request);
    const capture = result.report.captures.find(item => item.captureKey === 'xlsx:first');
    assert.equal(capture.measurement.state, 'MEASURED_PENDING_CAPTURE_AND_READABILITY_REVIEW');
    assert.equal(capture.status, 'REJECTED_BINDING');
    assert.ok(capture.reasons.some(reason => reason.includes('source reference')));
    assert.equal(result.report.acceptedPhoneCaptures, 0);
    record('reference-measurement-not-visual-pass', result);
  });

  test('Ready from a different native generation fails the same entry boundary', async () => {
    const fixture = missingCurrentCapture();
    const ready = JSON.parse(readFileSync(fixture.sessions.opens[0].ready.path, 'utf8'));
    ready.payload.sessionId = 'SYNTHETIC-OTHER-GENERATION';
    fixture.sessions.opens[0].ready = put('wrong-ready-generation', ready);
    fixture.request.sessionContextPin = put('wrong-generation-context', fixture.sessions);
    await assert.rejects(() => invoke(fixture.request), /CURRENT-SESSION/);
  });

  test('existing PNG reader and fixture/reference files are reused, without shipped evidence-path imports', () => {
    for (const name of ['office-part-capture-review.mjs', 'office-worksheet-scale.mjs']) {
      const source = readFileSync(new URL('../scripts/e2e/' + name, import.meta.url), 'utf8');
      assert.ok(!source.includes('.artifacts/'));
      assert.ok(!source.includes('../../../../'));
      assert.ok(!source.includes('function decodePinnedOfficePng('));
    }
    assert.match(readFileSync(new URL('../scripts/e2e/office-worksheet-scale.mjs', import.meta.url), 'utf8'),
      /from '\.\/office-part-capture-contract.mjs'/);
  });

  test('a directory cannot substitute for the private decoder provenance file', async () => {
    const request = requestFor(null);
    request.referenceIndexPin = put('reader-is-directory', {
      ...index, pngReader: { ...index.pngReader, path: scratch },
    });
    await assert.rejects(() => invoke(request), /Original metadata file required/u);
  });

  after(() => {
    process.stdout.write('NFV_OFFLINE_ENTRY_RESULTS=' + JSON.stringify({
      kind: 'EXACT_SAME_RUNNER_OFFLINE_ENTRY_RESULTS', historicalOriginal: index.historicalObservation,
      index: pin(indexPath), cases: observations, acceptedPhoneCaptures: 0,
      scratchMetadataOnly: true, imageFilesCreated: 0, runnerCopiesWritten: 0,
    }) + '\n');
    rmSync(scratch, { recursive: true, force: true });
  });
}
