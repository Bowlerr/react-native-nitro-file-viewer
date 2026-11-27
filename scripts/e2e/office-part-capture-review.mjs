import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { decodePinnedOfficePng } from './office-pinned-png.mjs';
import { OFFICE_PART_CAPTURE_CASES, OFFICE_PART_CAPTURE_SCOPE, OFFICE_QA_APP_ID } from './office-part-capture-contract.mjs';
import { createWorksheetScaleReader } from './office-worksheet-scale.mjs';

const sheets = OFFICE_PART_CAPTURE_CASES.filter(item => ['xls', 'xlsx', 'ods'].includes(item.key));
const required = sheets.flatMap(item => item.captures.map(capture => ({
  captureKey: item.key + ':' + capture.visit, format: item.key,
  fixture: item.file, fixtureSha256: item.sha256, fixtureBytes: item.bytes,
  partKey: item.key + '#' + capture.partName, partIndex: capture.partIndex,
  partName: capture.partName, visit: capture.visit,
  relativePath: 'screenshots/' + item.reportName + '/' + capture.name,
})));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

function readPinnedBytes(pin) {
  assert.ok(pin && typeof pin === 'object', 'Pinned metadata required');
  assert.ok(isAbsolute(pin.path), 'Absolute metadata path');
  assert.ok(Number.isSafeInteger(pin.bytes) && pin.bytes > 0 && pin.bytes <= 262144, 'Bounded metadata bytes');
  assert.match(pin.sha256, /^[a-f0-9]{64}$/);
  const stat = lstatSync(pin.path);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.size === pin.bytes, 'Original metadata file required');
  const bytes = readFileSync(pin.path);
  assert.equal(hash(bytes), pin.sha256, 'Metadata digest mismatch');
  return bytes;
}

function readPinnedJson(pin) {
  return JSON.parse(readPinnedBytes(pin).toString('utf8'));
}

function requireId(value, label) {
  assert.equal(typeof value, 'string', label);
  assert.ok(value.length > 0 && value.length <= 256, label);
}

export function readOfficePartCurrentRun(pin) {
  const run = readPinnedJson(pin);
  assert.equal(run.schemaVersion, 1);
  assert.equal(run.kind, 'NFV_OFFICE_PART_CAPTURE_CURRENT_RUN');
  assert.equal(run.scope, OFFICE_PART_CAPTURE_SCOPE);
  for (const key of ['runId', 'deviceId', 'appId']) requireId(run[key], key);
  assert.equal(run.appId, OFFICE_QA_APP_ID, 'Wrong current QA app');
  assert.ok(isAbsolute(run.artifactRoot));
  assert.ok(Array.isArray(run.sources) && run.sources.length === 3);
  assert.ok(new Set(run.sources.map(item => item.file)).size === 3);
  for (const expected of sheets) {
    const source = run.sources.find(item => item.file === expected.file);
    assert.ok(source, 'Current-run source missing');
    assert.equal(source.bytes, expected.bytes);
    assert.equal(source.sha256, expected.sha256);
    assert.ok(typeof source.uri === 'string' && source.uri.startsWith('file://'));
  }
  assert.ok(Array.isArray(run.captures) && run.captures.length <= 12);
  const paths = new Set();
  for (const capture of run.captures) {
    assert.equal(typeof capture.relativePath, 'string');
    const path = resolve(run.artifactRoot, capture.relativePath);
    const child = relative(run.artifactRoot, path);
    assert.ok(child && child !== '..' && !child.startsWith('../') && !isAbsolute(child), 'Capture escapes current run');
    assert.ok(!paths.has(child), 'Duplicate run capture');
    paths.add(child);
    assert.match(capture.sha256, /^[a-f0-9]{64}$/);
  }
  return run;
}

function readSessionContext(pin) {
  const value = readPinnedJson(pin);
  assert.equal(value.schemaVersion, 1);
  assert.equal(value.kind, 'NFV_OFFICE_PART_SESSION_CONTEXT');
  for (const key of ['runId', 'deviceId', 'appId']) requireId(value[key], key);
  assert.ok(Array.isArray(value.opens) && value.opens.length <= 3);
  assert.ok(new Set(value.opens.map(item => item.fixture)).size === value.opens.length);
  for (const open of value.opens) {
    const source = sheets.find(item => item.file === open.fixture);
    assert.ok(source, 'Session context source is outside first sheet group');
    requireId(open.sessionId, 'Current native open session');
    assert.ok(open.priorSessionId === null || typeof open.priorSessionId === 'string');
    assert.notEqual(open.sessionId, open.priorSessionId, 'Prior open session replay');
    let observedUri = null;
    for (const [field, phase] of [['loadStart', 'load-start'], ['ready', 'ready']]) {
      const event = readPinnedJson(open[field]);
      assert.equal(event.kind, 'NFV_OFFICE_PART_RAW_SESSION_EVENT');
      assert.equal(event.phase, phase);
      assert.equal(event.runId, value.runId);
      assert.equal(event.deviceId, value.deviceId);
      assert.equal(event.fixtureSha256, source.sha256);
      assert.ok((typeof event.payload.sessionId === 'string' && event.payload.sessionId.length > 0) ||
        (Number.isSafeInteger(event.payload.sessionId) && event.payload.sessionId >= 0), 'Native session ID type');
      assert.equal(String(event.payload.sessionId), open.sessionId);
      if (phase === 'load-start') assert.equal(event.payload.requestedFormat, source.key);
      else assert.equal(event.payload.metadata.format, source.key);
      assert.equal(typeof event.uri, 'string');
      if (observedUri !== null) assert.equal(event.uri, observedUri, 'LoadStart/Ready source URI differs');
      observedUri = event.uri;
    }
    open.observedUri = observedUri;
  }
  return value;
}

function readReviewPacket(pin) {
  const packet = readPinnedJson(pin);
  assert.equal(packet.schemaVersion, 1);
  assert.equal(packet.kind, 'NFV_OFFICE_PART_WORKSHEET_REVIEW');
  assert.ok(['ACTUAL_CLAIMS_PENDING_AUTHENTICATION', 'HISTORICAL_NEGATIVE_CONTROL',
    'SYNTHETIC_OFFLINE_TEST_ONLY'].includes(packet.evidenceMode));
  assert.ok(Array.isArray(packet.captures) && packet.captures.length <= 9);
  const keys = new Set();
  for (const capture of packet.captures) {
    assert.ok(required.some(item => item.captureKey === capture.captureKey), 'Unknown required capture/visit');
    assert.ok(!keys.has(capture.captureKey), 'Duplicate worksheet visit');
    keys.add(capture.captureKey);
    requireId(capture.partKey, 'Selected worksheet part');
    for (const key of ['runId', 'sessionId']) {
      assert.ok(capture[key] === null || typeof capture[key] === 'string', key);
    }
    for (const key of ['observationPin', 'captureEventPin', 'independentReviewPin']) {
      capture[key] ??= null;
    }
  }
  return packet;
}

// The request is a pinned private index of metadata, not a driver/controller.
// Current-run identity supplied by the live runner overrides the request's pin.
export function reviewOfficePartCaptures(requestPin, currentRun = null) {
  const result = {
    schemaVersion: 1, kind: 'NFV_OFFICE_WORKSHEET_CAPTURE_REVIEW',
    visualVerdict: 'PENDING', acceptedPhoneCaptures: 0,
    currentRunId: currentRun?.runId ?? null,
    requiredWorksheetParts: 6, requiredCaptureVisits: 9, measuredCaptureVisits: 0,
    independentObservationVerification: 'UNVERIFIED_PENDING_EXTERNAL_EVIDENCE_REVIEW',
    notes: [
      'Measurement success, reference renders and synthetic positives are never visual passes.',
      'Matching metadata checks claims; authentic current-run/session observations and independent visible-cell review still need external acceptance.',
      'Only sheets are reviewed here; slide/Writer/UI-test ownership and verdicts are unchanged.',
    ],
    captures: required.map(item => ({ ...item, status: 'PENDING_CAPTURE', reasons: ['Original capture/review input unavailable'] })),
  };
  if (requestPin === null) return result;
  const request = readPinnedJson(requestPin);
  assert.equal(request.schemaVersion, 1);
  assert.equal(request.kind, 'NFV_OFFICE_PART_REVIEW_REQUEST');
  if (currentRun === null && request.currentRunPin !== null) currentRun = readOfficePartCurrentRun(request.currentRunPin);
  result.currentRunId = currentRun?.runId ?? null;
  if (request.referenceIndexPin === null) {
    result.notes.push('Explicit private reference index unavailable'); return result;
  }
  const index = readPinnedJson(request.referenceIndexPin);
  assert.equal(index.schemaVersion, 1);
  assert.equal(index.kind, 'NFV_PRIVATE_WORKSHEET_SCALE_REFERENCE_INDEX');
  // These are the reviewed existing assets. Paths come exclusively from the
  // private index, never from embedded sibling evidence-directory imports.
  assert.equal(index.referenceCatalog.sha256, 'aecb900693209af815aa0da3b4cc948bfba2b7701593b640735694502b153d5c');
  assert.equal(index.pngReader.sha256, 'dafe4f9d7fce78b6e87311acec9e3a79f21f523cb82b20621e8cfd322d32497a');
  const catalog = readPinnedJson(index.referenceCatalog);
  // Bind the old private index as provenance only. The decoder executed by
  // this runner is the static repository module, never code from the index.
  readPinnedBytes(index.pngReader);
  const scale = createWorksheetScaleReader({ catalog, decodePinnedOfficePng });
  const references = scale.loadReferences();
  const sessions = request.sessionContextPin === null ? null : readSessionContext(request.sessionContextPin);
  const packet = request.reviewPacketPin === null ? null : readReviewPacket(request.reviewPacketPin);
  if (packet === null) return result;
  const globalMismatch = [];
  if (currentRun && sessions) {
    for (const key of ['runId', 'deviceId', 'appId']) {
      if (sessions[key] !== currentRun[key]) globalMismatch.push('Session context belongs to another current ' + key);
    }
  }
  const seenEvents = new Set();
  const priorOrdinal = new Map();
  for (const item of result.captures) {
    const record = packet.captures.find(value => value.captureKey === item.captureKey);
    if (!record) continue;
    item.reasons = [...globalMismatch];
    if (record.partKey !== item.partKey) item.reasons.push('Capture relabelled to a different worksheet part');
    if (record.observationPin === null || !existsSync(record.observationPin.path)) {
      item.status = 'PENDING_OBSERVATION'; item.reasons.push('Scale observation unavailable'); continue;
    }
    const observation = scale.parseObservation(readPinnedJson(record.observationPin));
    if (observation.partKey !== item.partKey || observation.visit !== item.visit ||
        observation.fixture.sha256 !== item.fixtureSha256) {
      item.reasons.push('Scale input belongs to another source/part/visit');
    }
    const knownReference = catalog.parts.find(part => part.reference.sha256 === observation.capture.sha256);
    const knownHistorical = observation.capture.sha256 === catalog.historical.capture.sha256;
    if (knownReference) item.reasons.push('Independent source reference is not an original phone capture');
    if (knownHistorical && item.partKey !== 'xlsx#Summary') item.reasons.push('Reviewed historical image is Summary, regardless of new labels');
    const open = sessions?.opens.find(value => value.fixture === item.fixture);
    if (currentRun) {
      if (record.runId !== currentRun.runId) item.reasons.push('Capture belongs to an unrelated current run');
      const source = currentRun.sources.find(value => value.file === item.fixture);
      const frame = currentRun.captures.find(value => value.relativePath === item.relativePath);
      if (!frame || frame.sha256 !== observation.capture.sha256 ||
          resolve(currentRun.artifactRoot, item.relativePath) !== observation.capture.path) {
        item.reasons.push('PNG is not the file recorded for this current run/worksheet visit');
      }
      if (open && source) {
        if (open.observedUri !== source.uri) item.reasons.push('Open session URI differs from the current source');
      }
    }
    if (open && record.sessionId !== open.sessionId) item.reasons.push('Capture session differs from the current native open session');
    if (record.captureEventPin !== null) {
      const event = readPinnedJson(record.captureEventPin);
      assert.equal(event.kind, 'NFV_OFFICE_PART_ORIGINAL_CAPTURE_EVENT');
      requireId(event.id, 'Capture event identity');
      assert.ok(Number.isSafeInteger(event.ordinal) && event.ordinal >= 0);
      if (seenEvents.has(record.captureEventPin.sha256)) item.reasons.push('Replayed capture event');
      seenEvents.add(record.captureEventPin.sha256);
      if (event.ordinal <= (priorOrdinal.get(item.fixture) ?? -1)) item.reasons.push('Capture visit chronology is reversed/replayed');
      priorOrdinal.set(item.fixture, event.ordinal);
      const expected = {
        runId: currentRun?.runId ?? record.runId, sessionId: open?.sessionId ?? record.sessionId,
        fixtureSha256: item.fixtureSha256, partIndex: item.partIndex, partName: item.partName,
        visit: item.visit, relativePath: item.relativePath, pngSha256: observation.capture.sha256,
      };
      for (const [key, value] of Object.entries(expected)) {
        if (event[key] !== value) item.reasons.push('Capture event differs for ' + key);
      }
      if (event.method !== 'maestro.takeScreenshot' || event.frameKind !== 'ORIGINAL_FULL_DRIVER_FRAME' ||
          !Array.isArray(event.transforms) || event.transforms.length !== 0) {
        item.reasons.push('Crop, transform, thumbnail or unsupported capture method');
      }
      item.captureEventId = event.id;
    }
    const bindingMismatch = item.reasons.length > 0;
    if (!existsSync(observation.capture.path)) {
      item.status = bindingMismatch ? 'REJECTED_BINDING' : 'PENDING_CAPTURE';
      item.reasons.push('Genuine original PNG unavailable'); continue;
    }
    const image = decodePinnedOfficePng(readFileSync(observation.capture.path), observation.capture);
    const measurement = scale.measure(image, observation, references);
    item.measurement = measurement;
    item.measurementSha256 = hash(Buffer.from(JSON.stringify(measurement)));
    result.measuredCaptureVisits += 1;
    if (bindingMismatch) {
      item.status = 'REJECTED_BINDING'; continue;
    }
    if (['CONFIRMED_REVIEWED_HISTORICAL_TINY_BODY', 'ENLARGED_HISTORICAL_TINY_RASTER_SIGNATURE'].includes(measurement.state)) {
      item.status = 'REJECTED_TINY_BODY';
      item.reasons.push('Original body is the reviewed tiny negative or a measured enlarged copy'); continue;
    }
    if (observation.originality !== 'claimed-phone-original' || packet.evidenceMode !== 'ACTUAL_CLAIMS_PENDING_AUTHENTICATION') {
      item.status = 'REJECTED_NON_PHONE_CONTROL';
      item.reasons.push('Historical, reference or synthetic controls cannot be corrected-phone positives'); continue;
    }
    if (measurement.state !== 'MEASURED_PENDING_CAPTURE_AND_READABILITY_REVIEW' ||
        measurement.ink.length < 2 || measurement.ink.some(ink => !ink.bounds)) {
      item.status = 'PENDING_MEASUREMENT'; item.reasons.push('Per-part row/column and ink measurement incomplete'); continue;
    }
    if (!currentRun || !sessions || !open || record.captureEventPin === null) {
      item.status = 'PENDING_CURRENT_SESSION';
      item.reasons.push('Authentic current source/open-session/frame correlation unavailable'); continue;
    }
    if (record.independentReviewPin === null) {
      item.status = 'PENDING_INDEPENDENT_BODY_REVIEW'; continue;
    }
    const review = readPinnedJson(record.independentReviewPin);
    assert.equal(review.kind, 'NFV_OFFICE_PART_INDEPENDENT_BODY_REVIEW');
    const reviewExpected = {
      runId: currentRun.runId, sessionId: open.sessionId, partKey: item.partKey,
      visit: item.visit, captureEventId: item.captureEventId, fixtureSha256: item.fixtureSha256,
      pngSha256: observation.capture.sha256, referenceSha256: observation.referenceSha256,
      measurementSha256: item.measurementSha256,
    };
    for (const [key, value] of Object.entries(reviewExpected)) {
      assert.equal(review[key], value, 'Independent body review belongs to another ' + key);
    }
    assert.equal(review.method, 'original-full-visible-main-body-pixel-review');
    assert.deepEqual(review.region, observation.bodyRect);
    requireId(review.reviewer, 'Independent reviewer');
    assert.equal(review.independentOfCaptureProducer, true);
    assert.ok(['PASS', 'FAIL', 'PENDING'].includes(review.verdict));
    if (review.verdict === 'FAIL') { item.status = 'REJECTED_INDEPENDENT_REVIEW'; continue; }
    if (review.verdict !== 'PASS') { item.status = 'PENDING_INDEPENDENT_BODY_REVIEW'; continue; }
    for (const key of ['paintedPart', 'ordinaryCellReadability', 'glyphProportions', 'visibleCellClipping']) {
      assert.equal(review[key], 'PASS', 'Independent visible-cell review incomplete: ' + key);
    }
    item.status = 'CLAIMS_COMPLETE_PENDING_EXTERNAL_ACCEPTANCE';
    item.reasons.push('Pinned review integrity is checked; producer authenticity and independent observation acceptance remain external');
  }
  if (result.captures.some(item => item.status.startsWith('REJECTED_'))) result.visualVerdict = 'REJECTED';
  else if (result.captures.every(item => item.status === 'CLAIMS_COMPLETE_PENDING_EXTERNAL_ACCEPTANCE')) {
    result.visualVerdict = 'UNVERIFIED_PENDING_EXTERNAL_ACCEPTANCE';
  }
  return result;
}

export function officePartReviewExitCode(report) {
  return report.visualVerdict === 'REJECTED' ? 2 : 3;
}
