import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { OFFICE_PART_CAPTURE_CASES } from './office-part-capture-contract.mjs';

// QA only. The caller supplies a pinned private reference index and the
// existing PNG decoder. No evidence-folder paths are embedded in this module.
export function createWorksheetScaleReader({ catalog, decodePinnedOfficePng }) {
const WORKSHEET_SCALE_CATALOG = catalog;

// Reused file boundary: supplied capture pins establish byte identity, not
// provenance. The reference/fixture pins, unlike capture claims, are fixed.
function readPinned(pin) {
  const bytes = readFileSync(pin.path);
  assert.equal(bytes.length, pin.bytes, 'Pinned byte count: ' + pin.path);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), pin.sha256, 'Pinned SHA-256: ' + pin.path);
  return bytes;
}

function loadWorksheetScaleReferences() {
  const catalog = WORKSHEET_SCALE_CATALOG;
  for (const pin of catalog.referenceProvenance) readPinned(pin);
  readPinned(catalog.historical.sourceAssociation);
  for (const pin of catalog.dependencies) readPinned(pin);
  const parts = new Map();
  for (const part of catalog.parts) {
    const captureCase = OFFICE_PART_CAPTURE_CASES.find(item => item.key === part.format);
    assert.equal(captureCase.file, part.file);
    assert.equal(captureCase.bytes, part.fixture.bytes);
    assert.equal(captureCase.sha256, part.fixture.sha256);
    readPinned(part.fixture);
    const image = decodePinnedOfficePng(readFileSync(part.reference.path), part.reference);
    parts.set(part.key, { ...part, image });
  }
  const pin = catalog.historical.capture;
  return { parts, historicalImage: decodePinnedOfficePng(readFileSync(pin.path), pin) };
}

// This function owns unknown JSON. The measurement functions receive only its
// validated result and decoded PNGs; they do not repeat object/type guards.
function parseWorksheetScaleObservation(raw) {
  assert.ok(raw && typeof raw === 'object' && !Array.isArray(raw), 'Observation object');
  assert.equal(raw.schemaVersion, 1);
  const part = WORKSHEET_SCALE_CATALOG.parts.find(item => item.key === raw.partKey);
  assert.ok(part, 'Exact format and worksheet reference required');
  assert.deepEqual(raw.fixture, { file: part.file, bytes: part.fixture.bytes, sha256: part.fixture.sha256 },
    'Filename alone cannot bind a source; exact original bytes and SHA-256 required');
  assert.equal(raw.referenceSha256, part.reference.sha256, 'Wrong format/part reference');
  assert.ok(['first', 'second', 'return'].includes(raw.visit), 'Capture-contract visit');
  const captureCase = OFFICE_PART_CAPTURE_CASES.find(item => item.key === part.format);
  assert.ok(captureCase.captures.some(item => item.visit === raw.visit && item.partIndex === part.partIndex),
    'Visit/part differs from the existing capture contract');
  assert.ok(['primary-document-viewport', 'thumbnail', 'other'].includes(raw.surface));
  assert.ok(['historical-original', 'claimed-phone-original', 'memory-test', 'source-reference'].includes(raw.originality));
  const pin = raw.capture;
  assert.ok(pin && typeof pin === 'object', 'PNG pin');
  assert.ok(isAbsolute(pin.path), 'Absolute PNG path');
  assert.ok(Number.isSafeInteger(pin.bytes) && pin.bytes > 0 && pin.bytes <= 64 * 1024 * 1024, 'Bounded PNG bytes');
  assert.match(pin.sha256, /^[a-f0-9]{64}$/);
  assert.ok(Number.isSafeInteger(pin.width) && pin.width > 0 && pin.width <= 8192);
  assert.ok(Number.isSafeInteger(pin.height) && pin.height > 0 && pin.height <= 16384);
  assert.ok(pin.width * pin.height <= 50_000_000, 'Bounded decoded screenshot');
  assert.equal(typeof raw.reviewedCellMapping, 'boolean', 'Manual cell/part mapping must be explicit');
  assert.equal(typeof raw.mappingEvidence, 'string');
  assert.ok(raw.mappingEvidence.length > 0 && raw.mappingEvidence.length <= 4096);
  const rects = [raw.bodyRect];
  assert.ok(Array.isArray(raw.landmarks) && raw.landmarks.length <= 24);
  const seen = new Set();
  for (const landmark of raw.landmarks) {
    assert.ok(part.landmarks[landmark.id], 'Unknown source landmark: ' + landmark.id);
    assert.ok(!seen.has(landmark.id), 'Repeated landmark');
    seen.add(landmark.id);
    const probe = landmark.probe;
    assert.ok(probe && typeof probe === 'object', 'Pixel probe');
    assert.ok(['horizontal', 'vertical'].includes(probe.direction));
    assert.ok(['center', 'start', 'end'].includes(probe.pick));
    const axis = probe.pick === 'center'
      ? (probe.direction === 'horizontal' ? 'y' : 'x')
      : (probe.direction === 'horizontal' ? 'x' : 'y');
    assert.equal(axis, part.landmarks[landmark.id].axis, 'Probe axis/cell landmark mismatch');
    assert.ok(Array.isArray(probe.rgb) && probe.rgb.length === 3);
    assert.ok(probe.rgb.every(value => Number.isInteger(value) && value >= 0 && value <= 255));
    assert.ok(Number.isFinite(probe.tolerance) && probe.tolerance >= 0 && probe.tolerance <= 30);
    assert.ok(Number.isFinite(probe.minimumCoverage) && probe.minimumCoverage >= 0.75 && probe.minimumCoverage <= 1);
    assert.equal(typeof probe.clipped, 'boolean', 'A clipped endpoint is not a cell boundary');
    rects.push(probe.rect);
  }
  assert.ok(Array.isArray(raw.inkRegions) && raw.inkRegions.length <= 12);
  for (const ink of raw.inkRegions) {
    assert.match(ink.cell, /^[A-E][1-8]$/);
    assert.equal(typeof ink.label, 'string');
    assert.ok(ink.label.length > 0 && ink.label.length <= 120);
    rects.push(ink.rect);
  }
  for (const rect of rects) {
    assert.ok(rect && typeof rect === 'object', 'Rectangle');
    assert.ok(['x', 'y', 'width', 'height'].every(key => Number.isSafeInteger(rect[key])), 'Integer pixel rectangle');
    assert.ok(rect.x >= 0 && rect.y >= 0 && rect.width > 0 && rect.height > 0);
    assert.ok(rect.x + rect.width <= pin.width && rect.y + rect.height <= pin.height, 'Rectangle outside original screenshot');
  }
  const body = raw.bodyRect;
  for (const rect of rects.slice(1)) {
    assert.ok(rect.x >= body.x && rect.y >= body.y &&
      rect.x + rect.width <= body.x + body.width &&
      rect.y + rect.height <= body.y + body.height, 'Probe outside reviewed main body');
  }
  if (raw.density !== null) {
    assert.ok(raw.density && typeof raw.density === 'object');
    assert.ok(Number.isFinite(raw.density.pixelsPerLogicalUnit) && raw.density.pixelsPerLogicalUnit > 0 &&
      raw.density.pixelsPerLogicalUnit <= 8);
    assert.ok(['dp', 'point'].includes(raw.density.logicalUnit));
    assert.equal(typeof raw.density.evidence, 'string');
    assert.ok(raw.density.evidence.length > 0);
  }
  return { ...raw, part };
}

// Find actual colored strokes inside small, independently mapped pixel regions.
// An endpoint probe must include the whole identifiable stroke; a cropped or
// panned view may instead use any two visible interior row/column grid lines.
function measureProbe(image, probe) {
  if (probe.clipped) return { state: 'INDETERMINATE', reason: 'Clipped stroke endpoint is not a source boundary' };
  const { rect, direction, rgb, tolerance, minimumCoverage, pick } = probe;
  const across = direction === 'horizontal' ? rect.width : rect.height;
  const along = direction === 'horizontal' ? rect.height : rect.width;
  let best = 0;
  const candidates = [];
  for (let a = 0; a < along; a += 1) {
    let count = 0, first = across, last = -1;
    for (let b = 0; b < across; b += 1) {
      const x = rect.x + (direction === 'horizontal' ? b : a);
      const y = rect.y + (direction === 'horizontal' ? a : b);
      const offset = (y * image.width + x) * 4;
      if (image.rgba[offset + 3] > 240 && rgb.every((value, channel) =>
        Math.abs(image.rgba[offset + channel] - value) <= tolerance)) {
        count += 1; first = Math.min(first, b); last = b;
      }
    }
    if (count > best) { best = count; candidates.length = 0; }
    if (count === best && count > 0) candidates.push({ a, first, last });
  }
  if (best / across < minimumCoverage) return { state: 'INDETERMINATE', reason: 'Insufficient stroke pixel support', coverage: best / across };
  if (candidates.at(-1).a - candidates[0].a > 3) return { state: 'INDETERMINATE', reason: 'Ambiguous multiple strokes in probe' };
  const centers = candidates.map(value => value.a);
  const starts = candidates.map(value => value.first);
  const ends = candidates.map(value => value.last);
  const values = pick === 'center' ? centers : pick === 'start' ? starts : ends;
  const base = pick === 'center'
    ? (direction === 'horizontal' ? rect.y : rect.x)
    : (direction === 'horizontal' ? rect.x : rect.y);
  return {
    state: 'MEASURED', pixel: base + values.reduce((a, b) => a + b, 0) / values.length,
    coverage: best / across, matchingStrokePixels: best, uncertaintyPx: 1,
  };
}

function fitAxis(points, axis) {
  const values = points.filter(point => point.axis === axis && point.state === 'MEASURED').sort((a, b) => a.referencePixel - b.referencePixel);
  if (values.length < 2) return { state: 'INDETERMINATE', reason: 'Two identifiable visible ' + axis + ' boundaries are required' };
  const meanReference = values.reduce((sum, item) => sum + item.referencePixel, 0) / values.length;
  const meanCapture = values.reduce((sum, item) => sum + item.pixel, 0) / values.length;
  const variance = values.reduce((sum, item) => sum + (item.referencePixel - meanReference) ** 2, 0);
  if (variance < 1) return { state: 'INDETERMINATE', reason: 'Source boundaries have no measurable span' };
  const scale = values.reduce((sum, item) => sum + (item.referencePixel - meanReference) * (item.pixel - meanCapture), 0) / variance;
  const offset = meanCapture - scale * meanReference;
  const residual = Math.max(...values.map(item => Math.abs(item.pixel - offset - scale * item.referencePixel)));
  if (scale <= 0 || residual > 3) return { state: 'INDETERMINATE', reason: 'Inconsistent or reversed source-to-capture landmarks', residualPx: residual };
  return { state: 'MEASURED', scale, offset, maxResidualPx: residual,
    spans: values.slice(1).map((item, index) => ({
      from: values[index].id, to: item.id, sourceReferencePixels: item.referencePixel - values[index].referencePixel,
      capturePixels: item.pixel - values[index].pixel,
    })) };
}

function measureInk(image, region) {
  const { rect } = region;
  let left = rect.x + rect.width, top = rect.y + rect.height, right = -1, bottom = -1, count = 0;
  for (let y = rect.y; y < rect.y + rect.height; y += 1) {
    for (let x = rect.x; x < rect.x + rect.width; x += 1) {
      const offset = (y * image.width + x) * 4;
      if (image.rgba[offset + 3] > 240 && Math.max(...image.rgba.subarray(offset, offset + 3)) < 150) {
        count += 1; left = Math.min(left, x); right = Math.max(right, x);
        top = Math.min(top, y); bottom = Math.max(bottom, y);
      }
    }
  }
  return { cell: region.cell, manuallyMappedLabel: region.label, darkPixelCount: count,
    bounds: count ? { x: left, y: top, width: right - left + 1, height: bottom - top + 1 } : null,
    meaning: 'Dark ink envelope in manually mapped text ROI; not OCR, font identity or a readability verdict' };
}

// This is a narrow known-raster control, not a general upscaling detector.
// Compare both dark strokes and adjacent light pixels, with the measured
// translation/scale. A new native redraw is never certified by a non-match.
function compareHistoricalRaster(image, xFit, yFit, historicalImage) {
  const known = WORKSHEET_SCALE_CATALOG.historical.knownScale;
  const oldY = (known.observedY[1] - known.observedY[0]) / (known.referenceY[1] - known.referenceY[0]);
  const oldOffsetY = known.observedY[0] - oldY * known.referenceY[0];
  // X probes select the first/last stroke pixels (inclusive), whereas Y
  // probes select a stroke center. Account for the duplicated edge pixels
  // when matching raster resampling; do not change the reported cell spans.
  const transformX = (xFit.scale * (known.referenceX[1] - known.referenceX[0]) + 1) /
    (known.observedX[1] - known.observedX[0] + 1);
  const transformY = yFit.scale / oldY;
  const dx = xFit.offset + xFit.scale * known.referenceX[0] - transformX * known.observedX[0];
  const dy = yFit.offset - transformY * oldOffsetY - (transformY - 1) / 2;
  let samples = 0, darkSamples = 0, agreeing = 0, totalError = 0;
  for (let y = 1026; y < 1072; y += 1) {
    for (let x = 1; x < 258; x += 1) {
      const origin = (y * historicalImage.width + x) * 4;
      const isDark = Math.max(...historicalImage.rgba.subarray(origin, origin + 3)) < 150;
      if (!isDark && (x % 3 !== 0 || y % 2 !== 0)) continue;
      const tx = Math.floor(dx + transformX * (x + 0.5));
      const ty = Math.floor(dy + transformY * (y + 0.5));
      if (tx < 0 || ty < 0 || tx >= image.width || ty >= image.height) continue;
      const target = (ty * image.width + tx) * 4;
      const error = [0, 1, 2].reduce((sum, channel) =>
        sum + Math.abs(image.rgba[target + channel] - historicalImage.rgba[origin + channel]), 0) / 3;
      samples += 1; darkSamples += Number(isDark); totalError += error;
      agreeing += Number(error <= 3);
    }
  }
  const agreement = samples ? agreeing / samples : null;
  return { transformX, transformY, samples, darkSamples, sampleAgreement: agreement,
    meanAbsoluteChannelError: samples ? totalError / samples : null,
    enlargedHistoricalRasterSignature: darkSamples >= 400 && agreement >= 0.985 &&
      (transformX >= 1.2 || transformY >= 1.2),
    limitation: 'Detects close resampling of this reviewed tiny Summary only. Non-match does not prove fresh native rasterization.' };
}

function measureWorksheetScale(image, observation, references) {
  const part = references.parts.get(observation.partKey);
  const report = {
    kind: 'OFFLINE_WORKSHEET_BODY_SCALE_MEASUREMENT', partKey: part.key,
    fixture: observation.fixture, capture: observation.capture, visit: observation.visit,
    reference: part.reference, originalityClaim: observation.originality,
    usedRangeFitRequired: false, acceptedPhoneCapture: false,
    captureBinding: 'UNVERIFIED; existing capture contract and independent run/source/session review still apply',
    state: 'INDETERMINATE', reasons: [], referenceAspectMeaning: part.aspectMeaning,
  };
  if (observation.surface !== 'primary-document-viewport') {
    report.reasons.push('Thumbnail/other surface is not the main document body'); return report;
  }
  if (!observation.reviewedCellMapping) {
    report.reasons.push('Visible cell/row/column identity has not been independently mapped'); return report;
  }
  report.landmarks = observation.landmarks.map(item => ({
    id: item.id, axis: part.landmarks[item.id].axis,
    referencePixel: part.landmarks[item.id].pixel, ...measureProbe(image, item.probe),
  }));
  const x = fitAxis(report.landmarks, 'x'), y = fitAxis(report.landmarks, 'y');
  report.axes = { x, y };
  report.ink = observation.inkRegions.map(region => measureInk(image, region));
  if (x.state !== 'MEASURED' || y.state !== 'MEASURED') {
    report.reasons.push(...[x, y].filter(axis => axis.state !== 'MEASURED').map(axis => axis.reason));
    return report;
  }
  report.state = 'MEASURED_PENDING_CAPTURE_AND_READABILITY_REVIEW';
  report.scale = {
    physicalPixelsPerReferencePixel: { x: x.scale, y: y.scale },
    physicalPixelsPer96EquivalentReferenceRenderUnit: {
      x: x.scale * part.referencePixelsPer96Logical, y: y.scale * part.referencePixelsPer96Logical,
    },
    referenceRelativeAspect: x.scale / y.scale,
    referenceAspectDiagnostic: Math.abs(x.scale / y.scale - 1) <= 0.08
      ? 'WITHIN_REFERENCE_RELATIVE_TOLERANCE' : 'DIFFERS_FROM_THIS_RENDERERS_REFERENCE_ASPECT',
    nativeSourceAspect: 'INDETERMINATE; a different renderer/font metric can change source layout. See referenceAspectMeaning.',
    logicalScale: observation.density === null
      ? { state: 'INDETERMINATE', reason: 'Actual capture density/points-per-pixel not independently retained' }
      : { state: 'CLAIMED_DENSITY_MEASUREMENT_ONLY', densityEvidence: observation.density.evidence,
        logicalUnit: observation.density.logicalUnit,
        meaning: 'Capture logical units per normalized reference-render unit; not native default zoom or font-width calibration',
        x: x.scale * part.referencePixelsPer96Logical / observation.density.pixelsPerLogicalUnit,
        y: y.scale * part.referencePixelsPer96Logical / observation.density.pixelsPerLogicalUnit },
  };
  if (part.format === 'xlsx' && part.partName === 'Summary') {
    report.historicalRasterComparison = compareHistoricalRaster(image, x, y, references.historicalImage);
    const known = WORKSHEET_SCALE_CATALOG.historical;
    const ordinaryRows = y.spans.find(span => span.from === 'row:3.start' && span.to === 'row:7.start');
    const tableWidth = x.spans.find(span => span.from === 'col:A.start' && span.to === 'col:B.end');
    const historicalPixels = image.pngSha256 === known.capture.sha256 &&
      ordinaryRows && Math.abs(ordinaryRows.capturePixels - 64) <= 1 &&
      tableWidth && Math.abs(tableWidth.capturePixels - 258) <= 1 &&
      report.ink.length === 3 && report.ink.map(item => item.bounds?.height).join(',') === '9,11,11';
    if (historicalPixels) {
      report.state = 'CONFIRMED_REVIEWED_HISTORICAL_TINY_BODY';
      report.historicalBody = { ordinaryRowPixels: ordinaryRows.capturePixels / 4,
        tableABSpanPixels: tableWidth.capturePixels, labelInkHeights: [9, 11, 11],
        interpretation: known.reviewedNegative };
    } else if (report.historicalRasterComparison.enlargedHistoricalRasterSignature) {
      report.state = 'ENLARGED_HISTORICAL_TINY_RASTER_SIGNATURE';
      report.reasons.push('Larger row/cell dimensions reproduce the reviewed tiny ink samples; enlargement is not a fresh readable phone pass');
    }
  }
  if (!report.ink.length || report.ink.some(item => !item.bounds)) {
    report.reasons.push('Visible text ink review is incomplete');
  }
  report.reasons.push('Geometry alone cannot establish readable glyphs, original capture provenance, current app identity or a corrected phone result');
  if (observation.originality !== 'claimed-phone-original') {
    report.reasons.push('Historical/reference/memory-only controls cannot be admitted as corrected phone captures');
  }
  return report;
}

return { loadReferences: loadWorksheetScaleReferences, parseObservation: parseWorksheetScaleObservation, measure: measureWorksheetScale };
}
