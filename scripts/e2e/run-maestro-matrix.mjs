#!/usr/bin/env node

import {
  accessSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
  ANDROID_UNICODE_ACCESSIBILITY,
  ANDROID_UNICODE_MILESTONES,
  parseAndroidUnicodeAccessibilityEvidence,
} from './android-unicode-accessibility-evidence.mjs';
import { encodeMaestroUriPathComponent } from './maestro-uri.mjs';
import { classifyMaestroFailure } from './maestro-transport-policy.mjs';
import { captureAndroidAttemptDiagnostics } from './android-attempt-diagnostics.mjs';
import { writeAndroidAttemptEvidence } from './android-attempt-evidence.mjs';
import {
  OFFICE_PART_CAPTURE_SCOPE, OFFICE_PART_CAPTURE_CASES,
  expectedScreenshotsForCaptureFlow, exactMaestroTextPattern, readOfficePartCaptureBinding,
  officePartCaptureSummary,
} from './office-part-capture-contract.mjs';
import { reviewOfficePartCaptures, officePartReviewExitCode } from './office-part-capture-review.mjs';

// Reuse this runner for offline review without entering any device/driver path.
function worksheetReviewRequestPin() {
  const path = process.env.NFV_MAESTRO_PART_REVIEW_REQUEST;
  if (path === undefined) return null;
  const sha256 = process.env.NFV_MAESTRO_PART_REVIEW_REQUEST_SHA256;
  if (!sha256) throw new Error('NFV_MAESTRO_PART_REVIEW_REQUEST_SHA256 is required.');
  return { path, bytes: lstatSync(path).size, sha256 };
}

if (process.env.NFV_MAESTRO_PART_REVIEW_ONLY === '1') {
  const review = await reviewOfficePartCaptures(worksheetReviewRequestPin());
  process.stdout.write(JSON.stringify(review, null, 2) + '\n');
  process.exitCode = officePartReviewExitCode(review);
} else {


const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(scriptDirectory, '../..');
const maestroRoot = join(projectRoot, '.maestro');
const artifactRoot = resolve(
  process.env.NFV_MAESTRO_ARTIFACT_ROOT ??
    join(projectRoot, '.artifacts', 'maestro')
);
const relativeArtifactRoot = relative(projectRoot, artifactRoot);
if (
  relativeArtifactRoot === '' ||
  relativeArtifactRoot.startsWith(
    `..${process.platform === 'win32' ? '\\' : '/'}`
  ) ||
  relativeArtifactRoot === '..' ||
  isAbsolute(relativeArtifactRoot)
) {
  throw new Error(
    'NFV_MAESTRO_ARTIFACT_ROOT must resolve beneath the repository root.'
  );
}

const deviceId = requiredEnvironment('NFV_MAESTRO_DEVICE_ID');
const directAndroidEndpoint = parseDirectAndroidEndpoint(
  process.env.NFV_MAESTRO_ANDROID_ENDPOINT
);
const fixtureUriRoot = normalizeUriRoot(
  requiredEnvironment('NFV_MAESTRO_FIXTURE_URI_ROOT')
);
const scope = process.env.NFV_MAESTRO_SCOPE ?? 'all';
const dryRun = process.env.NFV_MAESTRO_DRY_RUN === '1';
const supportedScopes = [
  'all',
  'ios-builtin',
  'android-builtin',
  'ios-office-documents',
  'android-office-documents',
  'ios-office-all',
  'android-office-all',
  'android-release-all',
  OFFICE_PART_CAPTURE_SCOPE,
];
if (!supportedScopes.includes(scope)) {
  throw new Error(
    `NFV_MAESTRO_SCOPE must be one of: ${supportedScopes.join(', ')}.`
  );
}
const officePartCaptureScope = scope === OFFICE_PART_CAPTURE_SCOPE;
const configuredCount = process.env.NFV_MAESTRO_EXPECTED_FLOW_COUNT;
const expectedFlowCount = configuredCount === undefined
  ? (officePartCaptureScope ? 4 : undefined)
  : Number(configuredCount);
if (configuredCount !== undefined &&
    (!/^\d+$/u.test(configuredCount) || !Number.isSafeInteger(expectedFlowCount))) {
  throw new Error('NFV_MAESTRO_EXPECTED_FLOW_COUNT must be a nonnegative safe integer.');
}
if (officePartCaptureScope && configuredCount !== undefined && configuredCount !== '4') {
  throw new Error('The required Office capture cohort is exactly four flows.');
}
const officeDocumentScope = scope.endsWith('-office-documents');
const officeAllScope = scope.endsWith('-office-all');
const androidReleaseAllScope = scope === 'android-release-all';
const androidScope = scope.startsWith('android-');
const attemptDiagnostics = process.env.NFV_MAESTRO_ATTEMPT_DIAGNOSTICS === '1';
if (
  process.env.NFV_MAESTRO_ATTEMPT_DIAGNOSTICS !== undefined &&
  !['0', '1'].includes(process.env.NFV_MAESTRO_ATTEMPT_DIAGNOSTICS)
) {
  throw new Error('NFV_MAESTRO_ATTEMPT_DIAGNOSTICS must be 0 or 1.');
}
if (
  attemptDiagnostics &&
  ![
    'android-office-documents',
    'android-office-all',
    'android-release-all',
  ].includes(scope)
) {
  throw new Error('Attempt diagnostics need an Android office matrix scope.');
}
const prestartedAndroidDriver =
  process.env.NFV_MAESTRO_PRESTARTED_DRIVER === '1';
const normalOwnerBridge = process.env.NFV_MAESTRO_NORMAL_ADB_BRIDGE === '1';
const expectedPhysicalSerial = normalOwnerBridge
  ? process.env.NFV_E2E_EXPECTED_PHYSICAL_SERIAL
  : deviceId;
if (
  process.env.NFV_MAESTRO_NORMAL_ADB_BRIDGE !== undefined &&
  !['0', '1'].includes(process.env.NFV_MAESTRO_NORMAL_ADB_BRIDGE)
) {
  throw new Error('NFV_MAESTRO_NORMAL_ADB_BRIDGE must be 0 or 1.');
}
if (prestartedAndroidDriver && !androidScope) {
  throw new Error(
    'NFV_MAESTRO_PRESTARTED_DRIVER is supported only for Android scopes.'
  );
}
const requiredAdbServerPort = '5041';
const requiredAdbServerSocket = 'tcp:127.0.0.1:5041';
const requiredPhysicalAndroidEndpoint = 'localhost:56001';
const allowIsolatedAdbRestart =
  process.env.NFV_MAESTRO_ALLOW_ISOLATED_ADB_RESTART === '1';
if (
  process.env.NFV_MAESTRO_ALLOW_ISOLATED_ADB_RESTART !== undefined &&
  !['0', '1'].includes(process.env.NFV_MAESTRO_ALLOW_ISOLATED_ADB_RESTART)
) {
  throw new Error('NFV_MAESTRO_ALLOW_ISOLATED_ADB_RESTART must be 0 or 1.');
}
let adbBinary;
let adbServerPort;
if (androidScope && !dryRun) {
  adbBinary = requiredEnvironment('ADB_BIN');
  adbServerPort = requiredEnvironment('NFV_ADB_SERVER_PORT');
  if (
    !isAbsolute(adbBinary) ||
    !existsSync(adbBinary) ||
    !statSync(adbBinary).isFile()
  ) {
    throw new Error('ADB_BIN must be an existing absolute executable file.');
  }
  try {
    accessSync(adbBinary, constants.X_OK);
  } catch {
    throw new Error('ADB_BIN must be an existing absolute executable file.');
  }
  if (
    !deviceId.startsWith('emulator-') &&
    adbServerPort !== requiredAdbServerPort
  ) {
    throw new Error(
      `NFV_ADB_SERVER_PORT must be ${requiredAdbServerPort} for Android device E2E.`
    );
  }
  if (
    !/^[1-9][0-9]{3,4}$/u.test(adbServerPort) ||
    Number.parseInt(adbServerPort, 10) < 1024 ||
    Number.parseInt(adbServerPort, 10) > 65535
  ) {
    throw new Error(
      'NFV_ADB_SERVER_PORT must be a decimal port from 1024 through 65535 for Android emulator E2E.'
    );
  }
  const expectedAdbServerSocket = `tcp:127.0.0.1:${adbServerPort}`;
  if (process.env.ADB_SERVER_SOCKET !== expectedAdbServerSocket) {
    throw new Error(
      `ADB_SERVER_SOCKET must be ${expectedAdbServerSocket} for Android device E2E.`
    );
  }
  if (
    !deviceId.startsWith('emulator-') &&
    directAndroidEndpoint?.id !== requiredPhysicalAndroidEndpoint
  ) {
    throw new Error(
      `NFV_MAESTRO_ANDROID_ENDPOINT must be ${requiredPhysicalAndroidEndpoint} for a physical-device run.`
    );
  }
  if (
    normalOwnerBridge &&
    (deviceId !== requiredPhysicalAndroidEndpoint ||
      typeof expectedPhysicalSerial !== 'string' ||
      !/^[A-Za-z0-9._-]+$/u.test(expectedPhysicalSerial) ||
      expectedPhysicalSerial.startsWith('emulator-'))
  ) {
    throw new Error(
      `NFV_MAESTRO_NORMAL_ADB_BRIDGE requires device ${requiredPhysicalAndroidEndpoint} and a pinned NFV_E2E_EXPECTED_PHYSICAL_SERIAL.`
    );
  }
  if (allowIsolatedAdbRestart && deviceId.startsWith('emulator-')) {
    throw new Error(
      'NFV_MAESTRO_ALLOW_ISOLATED_ADB_RESTART is supported only for a physical-device run.'
    );
  }
}

if (normalOwnerBridge) {
  // Apply to ADB and Maestro children, including implicit server restarts.
  // The normal USB owner is managed by the parent coordinator, not this process.
  process.env.ADB_USB = '0';
  process.env.ADB_EMU = '0';
}

let physicalAndroidForwardCreated = false;
class SelectedAndroidTransportError extends Error {}
process.once('exit', () => {
  cleanupPhysicalAndroidForward();
});

const unencryptedMatrix = [
  ['document.pdf', 'PDF', 'builtin'],
  ['document.doc', 'DOC', 'office'],
  ['document.docx', 'DOCX', 'office'],
  ['document.rtf', 'RTF', 'ios'],
  ['document.odt', 'ODT', 'office'],
  ['plain-text.txt', 'TXT', 'builtin'],
  ['markdown.md', 'MARKDOWN', 'builtin'],
  ['spreadsheet.xls', 'XLS', 'office'],
  ['spreadsheet.xlsx', 'XLSX', 'office'],
  ['spreadsheet.ods', 'ODS', 'office'],
  ['delimited.csv', 'CSV', 'builtin'],
  ['delimited.tsv', 'TSV', 'builtin'],
  ['presentation.ppt', 'PPT', 'office'],
  ['presentation.pptx', 'PPTX', 'office'],
  ['presentation.pps', 'PPS', 'office'],
  ['presentation.ppsx', 'PPSX', 'office'],
  ['presentation.odp', 'ODP', 'office'],
];

const passwordMatrix = [
  ['document-password-aes256.pdf', 'PDF', 'nitro-viewer', 'builtin'],
  ['document-password-restricted-aes256.pdf', 'PDF', 'nitro-viewer', 'builtin'],
  ...[
    ['document-password.doc', 'DOC'],
    ['document-password.docx', 'DOCX'],
    ['document-password.odt', 'ODT'],
    ['spreadsheet-password.xls', 'XLS'],
    ['spreadsheet-password.xlsx', 'XLSX'],
    ['spreadsheet-password.ods', 'ODS'],
    ['presentation-password.pptx', 'PPTX'],
    ['presentation-password.ppsx', 'PPSX'],
    ['presentation-password.odp', 'ODP'],
  ].map(([file, format]) => [file, format, 'nitro-viewer', 'office']),
  ...[
    ['document-unicode-password.doc', 'DOC'],
    ['document-unicode-password.docx', 'DOCX'],
    ['document-unicode-password.odt', 'ODT'],
    ['spreadsheet-unicode-password.xls', 'XLS'],
    ['spreadsheet-unicode-password.xlsx', 'XLSX'],
    ['spreadsheet-unicode-password.ods', 'ODS'],
    ['presentation-unicode-password.pptx', 'PPTX'],
    ['presentation-unicode-password.ppsx', 'PPSX'],
    ['presentation-unicode-password.odp', 'ODP'],
  ].map(([file, format]) => [file, format, 'nitro-文書-🔐', 'office']),
];
const worksheetFormats = new Set(['XLS', 'XLSX', 'ODS', 'CSV', 'TSV']);
const openedFixtures = new Set();
const pendingAndroidUnicodePasswordFlows = [];
const validatedFlowNames = new Set();
const flowEvidenceRecords = [];
const androidAttemptRecords = [];

if (!dryRun) mkdirSync(artifactRoot, { recursive: true });
let passed = 0;

const officePartCaptureBinding = officePartCaptureScope && !dryRun
  ? readOfficePartCaptureBinding(
      requiredEnvironment('NFV_MAESTRO_CAPTURE_BINDING'),
      requiredEnvironment('NFV_MAESTRO_CAPTURE_BINDING_SHA256'),
      { deviceId, fixtureUriRoot, maestroBin: requiredEnvironment('MAESTRO_BIN') }
    )
  : null;
const officePartCaptureRunId = officePartCaptureScope ? randomBytes(16).toString('hex') : null;
if (officePartCaptureScope) {
  if (directAndroidEndpoint || normalOwnerBridge) {
    throw new Error('The iOS capture cohort cannot use an Android endpoint/bridge override.');
  }
  for (const captureCase of OFFICE_PART_CAPTURE_CASES) {
    const documentUri = fixtureUri(captureCase.file);
    runFlow(captureCase.flow, captureCase.reportName, {
      DOCUMENT_URI: documentUri,
      DOCUMENT_URI_REGEX: exactMaestroTextPattern(documentUri),
      NFV_CAPTURE_RUN_ID: officePartCaptureRunId,
    });
  }
}

for (const [file, format, requirement] of unencryptedMatrix) {
  if (!included(file, requirement)) continue;
  const isWordDocument = file === 'document.doc' || file === 'document.docx';
  const isOfficeRendered =
    requirement === 'office' ||
    ((scope === 'android-office-all' || androidReleaseAllScope) &&
      file === 'document.rtf');
  const isNativeRtfFullMatrix =
    file === 'document.rtf' && scope === 'ios-office-all';
  runFlow(
    isWordDocument
      ? 'word-document-rendering.yaml'
      : isOfficeRendered
        ? 'office-document-rendering.yaml'
        : isNativeRtfFullMatrix
          ? 'search-local-document.yaml'
          : 'open-local-document.yaml',
    `open-${file}`,
    {
      DOCUMENT_URI: fixtureUri(file),
      READY_TEXT: loadedText(format),
      ...(isOfficeRendered || isNativeRtfFullMatrix
        ? {
            SEARCH_QUERY: searchQuery(format),
            SEARCH_RESULT_TEXT: 'Search result 1 of 1',
          }
        : {}),
    }
  );
}

for (const [file, format, password, requirement] of passwordMatrix) {
  if (!included(file, requirement)) continue;
  const isWordDocument = file.endsWith('.doc') || file.endsWith('.docx');
  const environment = {
    DOCUMENT_PASSWORD: password,
    DOCUMENT_URI: fixtureUri(file),
    READY_TEXT: loadedText(format),
    ...(requirement === 'office'
      ? {
          SEARCH_QUERY: searchQuery(format),
          SEARCH_RESULT_TEXT: 'Search result 1 of 1',
        }
      : {}),
  };
  if (androidScope && /[^\x20-\x7e]/u.test(password)) {
    // Run the accessibility-instrumentation backend after every Maestro flow.
    // Android permits only one UiAutomation owner at a time, and keeping the
    // transport handoff at the matrix boundary removes an avoidable race.
    pendingAndroidUnicodePasswordFlows.push([`password-${file}`, environment]);
    continue;
  }
  runFlow(
    isWordDocument
      ? 'password-word-document-rendering.yaml'
      : requirement === 'office'
        ? 'password-office-document-rendering.yaml'
        : 'password-local-document.yaml',
    `password-${file}`,
    environment
  );
}

if (!officeDocumentScope && !officeAllScope && !officePartCaptureScope) {
  for (const [file, format, query, result] of [
    ['plain-text.txt', 'TXT', 'NFV-TEXT-PLAIN', 'Search result 1 of 1'],
    ['markdown.md', 'MARKDOWN', 'NFV-MARKDOWN-LOCAL', 'Search result 1 of 1'],
    ['document.pdf', 'PDF', 'Typography', 'Search result 1 of 1'],
  ]) {
    runFlow(
      androidScope
        ? format === 'PDF'
          ? 'search-pdf-local-document-android.yaml'
          : 'search-local-document-android.yaml'
        : format === 'PDF'
          ? 'search-pdf-local-document.yaml'
          : 'search-local-document.yaml',
      `search-${file}`,
      {
        DOCUMENT_URI: fixtureUri(file),
        READY_TEXT: `Ready · ${format}`,
        SEARCH_QUERY: query,
        SEARCH_RESULT_TEXT: result,
      }
    );
  }

  runFlow(
    androidScope ? 'pdf-navigation-android.yaml' : 'pdf-navigation.yaml',
    'pdf-navigation',
    {
      DOCUMENT_URI: fixtureUri('document.pdf'),
      READY_TEXT: 'Ready · PDF',
      ...(androidScope
        ? {
            SEARCH_QUERY: 'Typography',
            SEARCH_RESULT_TEXT: 'Search result 1 of 1',
          }
        : {}),
    }
  );
  runFlow('source-replacement.yaml', 'source-replacement', {
    FIRST_DOCUMENT_URI: fixtureUri('document.pdf'),
    FIRST_READY_TEXT: 'Ready · PDF',
    SECOND_DOCUMENT_URI: fixtureUri('plain-text.txt'),
    SECOND_READY_TEXT: 'Ready · TXT',
  });
  runFlow('theme-reload-cleanup.yaml', 'theme-reload-cleanup', {
    DOCUMENT_URI: fixtureUri('plain-text.txt'),
    READY_TEXT: 'Ready · TXT',
  });
}

if (scope === 'all' || officeAllScope || androidReleaseAllScope) {
  for (const [file, format] of [
    ['spreadsheet.xls', 'XLS'],
    ['spreadsheet.xlsx', 'XLSX'],
    ['spreadsheet.ods', 'ODS'],
  ]) {
    runFlow('spreadsheet-navigation.yaml', `navigate-${file}`, {
      DOCUMENT_URI: fixtureUri(file),
      SEARCH_QUERY: searchQuery(format),
      SEARCH_RESULT_TEXT: 'Search result 1 of 1',
    });
  }
  for (const [file, format] of [
    ['presentation.ppt', 'PPT'],
    ['presentation.pptx', 'PPTX'],
    ['presentation.pps', 'PPS'],
    ['presentation.ppsx', 'PPSX'],
    ['presentation.odp', 'ODP'],
  ]) {
    runFlow(
      format === 'PPS' || format === 'PPSX'
        ? 'presentation-show-navigation.yaml'
        : 'presentation-navigation.yaml',
      `navigate-${file}`,
      {
        DOCUMENT_URI: fixtureUri(file),
        SEARCH_QUERY: searchQuery(format),
        SEARCH_RESULT_TEXT: 'Search result 1 of 1',
      }
    );
  }
}

if (androidReleaseAllScope) {
  runFlow('pdf-capabilities-android.yaml', 'pdf-capabilities', {
    DOCUMENT_URI: fixtureUri('document-capabilities.pdf'),
    READY_TEXT: 'Ready · PDF',
  });
  runFlow('spreadsheet-hidden-navigation.yaml', 'navigate-spreadsheet-hidden', {
    DOCUMENT_URI: fixtureUri('spreadsheet-hidden.xlsx'),
  });
  runFlow(
    'presentation-hidden-navigation.yaml',
    'navigate-presentation-hidden',
    {
      DOCUMENT_URI: fixtureUri('presentation-hidden.pptx'),
    }
  );
}

if (androidReleaseAllScope) {
  const manifest = JSON.parse(
    readFileSync(
      join(projectRoot, 'fixtures', 'office', 'manifest.json'),
      'utf8'
    )
  );
  const expectedFixtures = new Set(manifest.files.map(({ file }) => file));
  const missingFixtures = [...expectedFixtures].filter(
    (file) => !openedFixtures.has(file)
  );
  const unexpectedFixtures = [...openedFixtures].filter(
    (file) => !expectedFixtures.has(file)
  );
  if (missingFixtures.length > 0 || unexpectedFixtures.length > 0) {
    throw new Error(
      `Android release matrix fixture coverage changed: missing=${JSON.stringify(missingFixtures)}, unexpected=${JSON.stringify(unexpectedFixtures)}.`
    );
  }
}

if (
  scope === 'all' ||
  officeDocumentScope ||
  officeAllScope ||
  androidReleaseAllScope
) {
  runFlow('fixture-source-integrity.yaml', 'fixture-source-integrity', {});
}

for (const [reportName, environment] of pendingAndroidUnicodePasswordFlows) {
  runAndroidUnicodePasswordFlow(reportName, environment);
}

if (expectedFlowCount !== undefined && passed !== expectedFlowCount) {
  throw new Error(
    `Maestro matrix ${dryRun ? 'planned' : 'executed'} ${passed} flows; expected ${expectedFlowCount}.`
  );
}

if (!dryRun) {
  if (attemptDiagnostics)
    writeAndroidAttemptEvidence(artifactRoot, scope, androidAttemptRecords);
  writeFlowEvidenceManifest();
  if (officePartCaptureScope) {
    const currentRun = {
      schemaVersion: 1, kind: 'NFV_OFFICE_PART_CAPTURE_CURRENT_RUN',
      scope, runId: officePartCaptureRunId, deviceId,
      appId: officePartCaptureBinding.appId, artifactRoot,
      entryBinding: officePartCaptureBinding.bindingPin,
      sources: officePartCaptureBinding.fixtures
        .filter(item => ['spreadsheet.xls', 'spreadsheet.xlsx', 'spreadsheet.ods'].includes(item.file))
        .map(item => ({ file: item.file, uri: item.uri, bytes: item.sourceBytes, sha256: item.sourceSha256 })),
      captures: flowEvidenceRecords.filter(item => item.kind === 'SCREENSHOT'),
    };
    writeFileSync(join(artifactRoot, 'office-part-current-run.json'),
      JSON.stringify(currentRun, null, 2) + '\n', { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    const worksheetReview = await reviewOfficePartCaptures(worksheetReviewRequestPin(), currentRun);
    writeFileSync(
      join(artifactRoot, 'office-part-capture-status.json'),
      JSON.stringify({
        ...officePartCaptureSummary(officePartCaptureBinding), worksheetReview,
        visualVerdict: worksheetReview.visualVerdict === 'REJECTED'
          ? 'REJECTED_WORKSHEET_VISUAL_REVIEW' : 'PENDING_INDEPENDENT_BODY_REVIEW',
      }, null, 2) + '\n',
      { encoding: 'utf8', flag: 'wx', mode: 0o600 }
    );
    process.exitCode = officePartReviewExitCode(worksheetReview);
  }
}

if (officePartCaptureScope && dryRun) {
  process.stdout.write(`Planned ${passed} Office capture flows for ${deviceId}; no Simulator interaction or visual result.\n`);
} else if (dryRun) {
  process.stdout.write(`Planned ${passed} flows on ${deviceId} with scope ${scope}; no device actions or results.\n`);
} else if (officePartCaptureScope) {
  const verdict = process.exitCode === 2 ? 'rejected' : 'pending independent body review';
  process.stdout.write(`Ran ${passed} Office capture flows on ${deviceId}; visual status: ${verdict}.\n`);
} else {
  process.stdout.write(`Maestro matrix passed ${passed} flows on ${deviceId} with scope ${scope}.\n`);
}

function requiredEnvironment(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required.`);
  return value;
}

function normalizeUriRoot(value) {
  if (!value.startsWith('file://') && !value.startsWith('content://')) {
    throw new Error(
      'NFV_MAESTRO_FIXTURE_URI_ROOT must be a local file:// or content:// URI.'
    );
  }
  return value.replace(/\/+$/u, '');
}

function parseDirectAndroidEndpoint(value) {
  const endpoint = value?.trim();
  if (!endpoint) return undefined;
  const match =
    /^(localhost|(?:[0-9]{1,3}\.){3}[0-9]{1,3}):([1-9][0-9]{0,4})$/u.exec(
      endpoint
    );
  if (!match) {
    throw new Error(
      'NFV_MAESTRO_ANDROID_ENDPOINT must be a localhost or numeric IPv4 TCP endpoint.'
    );
  }
  const host = match[1];
  if (
    host !== 'localhost' &&
    host.split('.').some((octet) => Number.parseInt(octet, 10) > 255)
  ) {
    throw new Error(
      'NFV_MAESTRO_ANDROID_ENDPOINT contains an invalid IPv4 address.'
    );
  }
  const port = Number.parseInt(match[2], 10);
  if (port > 65_535) {
    throw new Error('NFV_MAESTRO_ANDROID_ENDPOINT contains an invalid port.');
  }
  return { host, port, id: endpoint };
}

function fixtureUri(file) {
  if (!/^[A-Za-z0-9._-]+$/u.test(file)) {
    throw new Error(`Unsafe fixture file name: ${file}`);
  }
  openedFixtures.add(file);
  return `${fixtureUriRoot}/${encodeMaestroUriPathComponent(file)}`;
}

function loadedText(format) {
  return worksheetFormats.has(format)
    ? 'Worksheet · Sheet1'
    : `Ready · ${format}`;
}

function searchQuery(format) {
  if (worksheetFormats.has(format)) return 'NFV-SHEET-SUMMARY';
  if (['PPT', 'PPTX', 'PPS', 'PPSX', 'ODP'].includes(format)) {
    return 'NFV-SLIDE-TABLE';
  }
  return 'NFV-SECOND-PAGE';
}

function included(file, requirement) {
  if (officePartCaptureScope) return false;
  if (officeDocumentScope) {
    return (
      requirement === 'office' &&
      (file.endsWith('.doc') || file.endsWith('.docx'))
    );
  }
  if (officeAllScope) {
    return requirement === 'office' || file === 'document.rtf';
  }
  if (androidReleaseAllScope) return true;
  if (scope === 'all' || requirement === 'builtin') return true;
  return requirement === 'ios' && scope === 'ios-builtin';
}

function runFlow(flow, reportName, environment, countAsFlow = true) {
  const expectedScreenshots = expectedScreenshotsForMaestroFlow(flow, reportName, environment);
  if (dryRun) {
    process.stdout.write(`Dry run ${reportName}: ${flow} on ${deviceId}\n`);
    if (countAsFlow) passed += 1;
    return;
  }
  const output = join(artifactRoot, `${reportName}.xml`);
  const debugOutput = join(artifactRoot, 'debug', reportName);
  const testOutput = join(artifactRoot, 'screenshots', reportName);
  mkdirSync(debugOutput, { recursive: true });
  if (existsSync(output) || existsSync(testOutput)) {
    throw new Error(`Canonical flow evidence already exists: ${reportName}`);
  }
  const arguments_ = [
    ...(directAndroidEndpoint
      ? [
          '--host',
          directAndroidEndpoint.host,
          '--port',
          String(directAndroidEndpoint.port),
        ]
      : []),
    'test',
    ...(prestartedAndroidDriver ? ['--no-reinstall-driver'] : []),
    '--udid',
    directAndroidEndpoint?.id ?? deviceId,
    '--debug-output',
    debugOutput,
    '--flatten-debug-output',
    '--test-output-dir',
    testOutput,
    '--format',
    'JUNIT',
    '--output',
    output,
    '--test-suite-name',
    reportName,
  ];
  for (const [key, value] of Object.entries(environment)) {
    arguments_.push('-e', `${key}=${value}`);
  }
  arguments_.push(join(maestroRoot, flow));
  const maximumAttempts = officePartCaptureScope ? 1 : 5;
  for (let attempt = 1; attempt <= maximumAttempts; attempt += 1) {
    // Allocate before refresh so recovery failures cannot overwrite earlier attempts.
    const attemptRoot = mkdtempSync(join(debugOutput, `attempt-${attempt}-`));
    const attemptNonce = randomBytes(16).toString('hex');
    const snapshots = {};
    function captureSnapshot(phase, key, options = {}) {
      if (!attemptDiagnostics) return null;
      let snapshot;
      try {
        snapshot = captureAndroidAttemptDiagnostics({
          runSelectedAdb,
          phase,
          attempt,
          attemptNonce,
          ...options,
        });
      } catch {
        snapshot = {
          schemaVersion: 1,
          phase,
          attempt,
          captureComplete: false,
          collectorStatus: 'FAILED',
        };
      }
      const path = join(attemptRoot, `nfv-${phase}.json`);
      writeFileSync(path, `${JSON.stringify(snapshot, null, 2)}\n`, {
        flag: 'wx',
      });
      snapshots[key] = relative(artifactRoot, path);
      return snapshot;
    }
    function recordAttempt(outcome, maestro = null) {
      if (!attemptDiagnostics) return;
      const path = join(attemptRoot, 'nfv-attempt-outcome.json');
      writeFileSync(
        path,
        `${JSON.stringify({ schemaVersion: 1, flowName: reportName, attempt, outcome, maestro }, null, 2)}\n`,
        { flag: 'wx' }
      );
      androidAttemptRecords.push({
        flowName: reportName,
        attempt,
        outcome,
        snapshots: { ...snapshots },
        outcomePath: relative(artifactRoot, path),
      });
    }
    captureSnapshot('before-refresh', 'beforeRefresh');
    try {
      refreshPhysicalAndroidForwardWithRecovery();
    } catch (error) {
      recordAttempt('refresh-failed');
      if (
        !(error instanceof SelectedAndroidTransportError) ||
        attempt === maximumAttempts
      ) {
        throw error;
      }
      process.stderr.write(
        `Selected Android transport refresh failed: ${error instanceof Error ? error.message : String(error)}\n`
      );
      process.stdout.write(
        `Retrying ${reportName} after the selected Android transport was unavailable…\n`
      );
      pause(5_000);
      continue;
    }
    process.stdout.write(
      `Running ${reportName}${attempt === 1 ? '' : ` (attempt ${attempt})`}…\n`
    );
    // Keep every attempt independent, including failures before Maestro writes logs.
    // Archive failed diagnostics separately from the root-level canonical XML.
    const attemptOutput = join(attemptRoot, 'result.xml');
    const attemptTestOutput = join(attemptRoot, 'test-output');
    mkdirSync(attemptTestOutput);
    const attemptArguments = [...arguments_];
    for (const [flag, value] of [
      ['--debug-output', attemptRoot],
      ['--test-output-dir', attemptTestOutput],
      ['--output', attemptOutput],
    ]) {
      attemptArguments[attemptArguments.indexOf(flag) + 1] = value;
    }
    const beforeSnapshot = captureSnapshot('before-maestro', 'beforeMaestro');
    const maestroStarted = Date.now();
    const result = spawnSync(
      process.env.MAESTRO_BIN ?? 'maestro',
      attemptArguments,
      {
        cwd: projectRoot,
        encoding: 'utf8',
        stdio: ['inherit', 'pipe', 'pipe'],
        timeout: 180_000,
      }
    );
    const afterSnapshot = captureSnapshot('after-maestro', 'afterMaestro', {
      previousSnapshot: beforeSnapshot,
      maestroResult: { ...result, durationMs: Date.now() - maestroStarted },
    });
    // Retain observations before retries, driver resets, or canonical promotion.
    recordAttempt(
      result.status === 0 ? 'passed' : 'maestro-failed',
      afterSnapshot?.maestro ?? null
    );
    process.stdout.write(result.stdout ?? '');
    process.stderr.write(result.stderr ?? '');
    const timedOut = result.error?.code === 'ETIMEDOUT';
    if (result.error && !timedOut) throw result.error;
    if (result.status === 0) {
      if (
        attemptDiagnostics &&
        (!beforeSnapshot?.captureComplete || !afterSnapshot?.captureComplete)
      ) {
        throw new Error(
          `Required attempt diagnostics incomplete: ${reportName}`
        );
      }
      validateFlowEvidence(
        reportName,
        attemptOutput,
        attemptTestOutput,
        expectedScreenshots
      );
      // Publish only the successful attempt at the existing evidence locations.
      mkdirSync(dirname(testOutput), { recursive: true });
      renameSync(attemptOutput, output);
      renameSync(attemptTestOutput, testOutput);
      validateAndRecordFlowEvidence(
        reportName,
        output,
        testOutput,
        expectedScreenshots
      );
      break;
    }

    const failedAttemptOutput = join(attemptRoot, 'result.junit');
    if (existsSync(attemptOutput)) {
      renameSync(attemptOutput, failedAttemptOutput);
    }
    const report = existsSync(failedAttemptOutput)
      ? readFileSync(failedAttemptOutput, 'utf8')
      : '';
    const maestroLogPath = join(attemptRoot, 'maestro.log');
    const maestroLog = existsSync(maestroLogPath)
      ? readFileSync(maestroLogPath, 'utf8')
      : '';
    const diagnostics = `${result.stdout ?? ''}\n${result.stderr ?? ''}\n${String(result.error ?? '')}\n${report}\n${maestroLog}`;
    const failurePolicy = classifyMaestroFailure({ diagnostics, timedOut });
    if (!failurePolicy.retry || attempt === maximumAttempts) {
      throw new Error(`Maestro flow failed: ${reportName}`);
    }
    process.stdout.write(
      `Retrying ${reportName} after a transient Maestro transport failure…\n`
    );
    if (
      allowIsolatedAdbRestart &&
      directAndroidEndpoint &&
      failurePolicy.restartAdb
    ) {
      // Restart identity/contract failures are fatal; a later refresh cannot revalidate them.
      restartOwnedPhysicalAndroidAdbServer();
    }
    pause(5_000);
  }
  if (countAsFlow) passed += 1;
  pause(2_000);
}

function refreshPhysicalAndroidForwardWithRecovery() {
  if (normalOwnerBridge) {
    const waitResult = runSelectedAdb(['wait-for-device'], {
      timeout: 30_000,
    });
    if (
      waitResult.error?.code === 'ETIMEDOUT' ||
      waitResult.error ||
      waitResult.status !== 0
    ) {
      throw new SelectedAndroidTransportError(
        'The normal-owner Android bridge did not reconnect.'
      );
    }
    assertPhysicalAndroidUserZero();
    for (const packageName of [
      'dev.mobile.maestro',
      'dev.mobile.maestro.test',
    ]) {
      const stopDriverResult = runSelectedAdb([
        'shell',
        'am',
        'force-stop',
        '--user',
        '0',
        packageName,
      ]);
      if (stopDriverResult.error) throw stopDriverResult.error;
      if (stopDriverResult.status !== 0) {
        process.stderr.write(
          `${stopDriverResult.stdout ?? ''}\n${stopDriverResult.stderr ?? ''}`
        );
        throw new SelectedAndroidTransportError(
          'Could not reset Maestro on the normal-owner Android bridge.'
        );
      }
    }
    pause(1_000);
    return;
  }
  try {
    refreshPhysicalAndroidForward();
  } catch (error) {
    if (
      !allowIsolatedAdbRestart ||
      !(error instanceof SelectedAndroidTransportError)
    ) {
      throw error;
    }
    process.stderr.write(
      `Selected Android transport command failed: ${error.message}\n`
    );
    restartOwnedPhysicalAndroidAdbServer();
    refreshPhysicalAndroidForward();
  }
}

function refreshPhysicalAndroidForward() {
  if (
    !androidScope ||
    !directAndroidEndpoint ||
    directAndroidEndpoint.host !== 'localhost' ||
    deviceId.startsWith('emulator-')
  ) {
    return;
  }

  const waitResult = runSelectedAdb(['wait-for-device'], {
    timeout: 30_000,
  });
  if (waitResult.error?.code === 'ETIMEDOUT') {
    throw new SelectedAndroidTransportError(
      'The selected physical Android device did not reconnect.'
    );
  }
  if (waitResult.error) throw waitResult.error;
  if (waitResult.status !== 0) {
    process.stderr.write(
      `${waitResult.stdout ?? ''}\n${waitResult.stderr ?? ''}`
    );
    throw new SelectedAndroidTransportError(
      'Could not wait for the selected physical Android device.'
    );
  }
  assertPhysicalAndroidUserZero();
  const tcpPortResult = runSelectedAdb([
    'shell',
    'getprop',
    'service.adb.tcp.port',
  ]);
  if (tcpPortResult.error) throw tcpPortResult.error;
  if (tcpPortResult.status !== 0) {
    process.stderr.write(
      `${tcpPortResult.stdout ?? ''}\n${tcpPortResult.stderr ?? ''}`
    );
    throw new SelectedAndroidTransportError(
      'Could not read the selected physical Android device TCP mode.'
    );
  }
  const devicePort = (tcpPortResult.stdout ?? '').trim();
  const parsedDevicePort = Number.parseInt(devicePort, 10);
  if (!/^[1-9][0-9]{0,4}$/u.test(devicePort) || parsedDevicePort > 65_535) {
    process.stderr.write(
      `${tcpPortResult.stdout ?? ''}\n${tcpPortResult.stderr ?? ''}`
    );
    throw new Error(
      'The selected physical Android device is not in the required temporary TCP mode.'
    );
  }

  const localEndpoint = `tcp:${String(directAndroidEndpoint.port)}`;
  const remoteEndpoint = `tcp:${String(parsedDevicePort)}`;
  const forwardListResult = runSelectedAdb(['forward', '--list']);
  if (forwardListResult.error) throw forwardListResult.error;
  if (forwardListResult.status !== 0) {
    process.stderr.write(
      `${forwardListResult.stdout ?? ''}\n${forwardListResult.stderr ?? ''}`
    );
    throw new SelectedAndroidTransportError(
      'Could not inspect the isolated Android ADB forward table.'
    );
  }

  let exactForwardCount = 0;
  let conflictingForwardCount = 0;
  for (const line of (forwardListResult.stdout ?? '').split(/\r?\n/u)) {
    if (!line.trim()) continue;
    const fields = line.trim().split(/\s+/u);
    if (fields[1] !== localEndpoint) continue;
    if (
      fields.length === 3 &&
      fields[0] === deviceId &&
      fields[2] === remoteEndpoint
    ) {
      exactForwardCount += 1;
    } else {
      conflictingForwardCount += 1;
    }
  }
  if (conflictingForwardCount > 0 || exactForwardCount > 1) {
    throw new Error(
      'The isolated Android ADB forward table contains a conflicting localhost endpoint.'
    );
  }
  if (exactForwardCount === 0) {
    const forwardResult = runSelectedAdb([
      'forward',
      '--no-rebind',
      localEndpoint,
      remoteEndpoint,
    ]);
    if (forwardResult.error) throw forwardResult.error;
    if (forwardResult.status !== 0) {
      process.stderr.write(
        `${forwardResult.stdout ?? ''}\n${forwardResult.stderr ?? ''}`
      );
      throw new SelectedAndroidTransportError(
        'Could not create the selected physical Android device localhost forward.'
      );
    }
    physicalAndroidForwardCreated = true;
  }

  for (const packageName of ['dev.mobile.maestro', 'dev.mobile.maestro.test']) {
    const stopDriverResult = runSelectedAdb([
      'shell',
      'am',
      'force-stop',
      '--user',
      '0',
      packageName,
    ]);
    if (stopDriverResult.error) throw stopDriverResult.error;
    if (stopDriverResult.status !== 0) {
      process.stderr.write(
        `${stopDriverResult.stdout ?? ''}\n${stopDriverResult.stderr ?? ''}`
      );
      throw new SelectedAndroidTransportError(
        'Could not reset Maestro on the selected physical Android device.'
      );
    }
  }
  pause(1_000);
}

function restartOwnedPhysicalAndroidAdbServer() {
  if (
    !allowIsolatedAdbRestart ||
    adbServerPort !== requiredAdbServerPort ||
    process.env.ADB_SERVER_SOCKET !== requiredAdbServerSocket ||
    directAndroidEndpoint?.id !== requiredPhysicalAndroidEndpoint ||
    deviceId.startsWith('emulator-')
  ) {
    throw new Error(
      'The owned isolated ADB server restart contract is unavailable.'
    );
  }

  process.stdout.write(
    `Restarting the owned isolated ADB server on port ${requiredAdbServerPort}…\n`
  );
  const stopResult = runIsolatedAdbGlobal(['kill-server'], {
    timeout: 10_000,
  });
  if (stopResult.error?.code === 'ETIMEDOUT') {
    throw new Error('The owned isolated Android ADB server did not stop.');
  }
  if (stopResult.error) throw stopResult.error;
  if (stopResult.status !== 0) {
    process.stderr.write(
      `${stopResult.stdout ?? ''}\n${stopResult.stderr ?? ''}`
    );
    throw new Error('Could not stop the owned isolated Android ADB server.');
  }

  const startResult = runIsolatedAdbGlobal(['start-server'], {
    timeout: 30_000,
  });
  if (startResult.error?.code === 'ETIMEDOUT') {
    throw new Error('The owned isolated Android ADB server did not restart.');
  }
  if (startResult.error) throw startResult.error;
  if (startResult.status !== 0) {
    process.stderr.write(
      `${startResult.stdout ?? ''}\n${startResult.stderr ?? ''}`
    );
    throw new Error('Could not restart the owned isolated Android ADB server.');
  }

  if (normalOwnerBridge) {
    // A server restart forgets explicit TCP transports. The USB owner and its
    // forward remain outside this process; reconnect only the pinned endpoint.
    const connectResult = runIsolatedAdbGlobal(['connect', deviceId], {
      timeout: 10_000,
    });
    if (connectResult.error || connectResult.status !== 0) {
      throw new Error(
        'The normal-owner Android bridge could not reconnect after the isolated ADB restart.'
      );
    }
  }

  const waitResult = runSelectedAdb(['wait-for-device'], {
    timeout: 30_000,
  });
  if (
    waitResult.error?.code === 'ETIMEDOUT' ||
    waitResult.error ||
    waitResult.status !== 0
  ) {
    throw new Error(
      'The selected physical Android device did not reconnect after the isolated ADB restart.'
    );
  }

  const devicesResult = runIsolatedAdbGlobal(['devices', '-l']);
  if (devicesResult.error) throw devicesResult.error;
  const matchingDevices = (devicesResult.stdout ?? '')
    .split(/\r?\n/u)
    .map((line) => line.trim().split(/\s+/u))
    .filter((fields) => fields[0] === deviceId);
  const usbTransport = matchingDevices[0]
    ?.slice(2)
    .some((field) => field.startsWith('usb:'));
  if (
    devicesResult.status !== 0 ||
    matchingDevices.length !== 1 ||
    matchingDevices[0][1] !== 'device' ||
    (normalOwnerBridge ? usbTransport : !usbTransport)
  ) {
    process.stderr.write(
      `${devicesResult.stdout ?? ''}\n${devicesResult.stderr ?? ''}`
    );
    throw new Error(
      `The selected physical Android ${normalOwnerBridge ? 'bridge' : 'USB'} transport was not uniquely restored.`
    );
  }

  for (const property of ['ro.serialno', 'ro.boot.serialno']) {
    const identityResult = runSelectedAdb(['shell', 'getprop', property]);
    if (identityResult.error) throw identityResult.error;
    if (
      identityResult.status !== 0 ||
      (identityResult.stdout ?? '').trim() !== expectedPhysicalSerial
    ) {
      throw new Error(
        `The selected physical Android device changed ${property} after the isolated ADB restart.`
      );
    }
  }
  assertPhysicalAndroidUserZero();
}

function runAndroidUnicodePasswordFlow(reportName, environment) {
  if (dryRun) {
    process.stdout.write(
      `Dry run ${reportName}: Android Unicode accessibility E2E on ${deviceId}\n`
    );
    passed += 1;
    return;
  }
  if (process.env.NFV_ANDROID_UNICODE_INPUT_INSTALLED !== '1') {
    throw new Error(
      'NFV_ANDROID_UNICODE_INPUT_INSTALLED=1 is required for Android Unicode-password flows.'
    );
  }
  const encodedArgument = (value) =>
    Buffer.from(value, 'utf8').toString('base64');
  const caseId = reportName.replace(/[^A-Za-z0-9._-]/gu, '-');
  const instrumentationArguments = [
    'shell',
    'am',
    'instrument',
    '--user',
    '0',
    '-w',
    '-r',
    '-e',
    'password_base64',
    encodedArgument(environment.DOCUMENT_PASSWORD),
    '-e',
    'document_uri_base64',
    encodedArgument(environment.DOCUMENT_URI),
    '-e',
    'ready_text_base64',
    encodedArgument(environment.READY_TEXT),
    '-e',
    'search_query_base64',
    encodedArgument(environment.SEARCH_QUERY),
    '-e',
    'search_result_base64',
    encodedArgument(environment.SEARCH_RESULT_TEXT),
    '-e',
    'case_id',
    caseId,
    'nitrofileviewer.unicodeinput.test/nitrofileviewer.unicodeinput.UnicodePasswordInstrumentation',
  ];
  let diagnostics = '';
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    // Maestro owns Android's UiAutomation transport while its driver is alive.
    // Explicitly end that session before the Unicode-only instrumentation takes
    // ownership; otherwise Android can leave the new instrumentation stuck in
    // UiAutomation.CONNECTING after a long Maestro matrix.
    prepareAndroidUnicodeAccessibility();
    const result = runSelectedAdb(instrumentationArguments);
    if (result.error) throw result.error;
    diagnostics = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
    if (
      result.status === 0 &&
      diagnostics.includes('NFV_UNICODE_INPUT=PASSED')
    ) {
      break;
    }
    const transientAccessibilityFailure = diagnostics.includes(
      'The expected foreground accessibility node was not found.'
    );
    if (!transientAccessibilityFailure || attempt === 3) {
      process.stderr.write(diagnostics);
      throw new Error(`Android Unicode-password E2E failed: ${reportName}`);
    }
    process.stdout.write(
      `Retrying ${reportName} after an accessibility transport timeout (attempt ${String(attempt + 1)})…\n`
    );
    pause(2_000);
  }
  // Retain raw current evidence in the enclosing sealed tree, including parser failures.
  const diagnosticsPath = join(
    artifactRoot,
    `${reportName}-instrumentation.txt`
  );
  writeFileSync(diagnosticsPath, diagnostics, { encoding: 'utf8', flag: 'wx' });
  let evidence;
  try {
    evidence = parseAndroidUnicodeAccessibilityEvidence(diagnostics);
  } catch (error) {
    throw new Error(
      `Android Unicode-password E2E evidence is incomplete for ${reportName}: ${error instanceof Error ? error.message : String(error)}`
    );
  }
  const screenshotDirectory = join(artifactRoot, 'screenshots', reportName);
  mkdirSync(screenshotDirectory, { recursive: true });
  const preserveScreenshot = (remotePath, suffix) => {
    const pull = runSelectedAdb([
      'pull',
      remotePath,
      join(screenshotDirectory, `${caseId}-${suffix}.png`),
    ]);
    if (pull.error) throw pull.error;
    if (pull.status !== 0) {
      process.stderr.write(`${pull.stdout ?? ''}\n${pull.stderr ?? ''}`);
      throw new Error(
        `Could not preserve Android Unicode E2E ${suffix} screenshot: ${reportName}`
      );
    }
  };
  preserveScreenshot(evidence.passwordScreenshot, 'password-rejected');
  preserveScreenshot(evidence.renderedScreenshot, 'rendered');
  const renderedScreenshotPath = join(
    screenshotDirectory,
    `${caseId}-rendered.png`
  );
  requireRegularNonemptyFile(renderedScreenshotPath);
  const viewportScreenshotBinding = {
    schemaVersion: 1,
    remotePath: evidence.viewportReadiness.renderedScreenshotPath,
    relativePath: relative(artifactRoot, renderedScreenshotPath),
    sha256: createHash('sha256')
      .update(readFileSync(renderedScreenshotPath))
      .digest('hex'),
  };
  const escaped = (value) =>
    value
      .replaceAll('&', '&amp;')
      .replaceAll('"', '&quot;')
      .replaceAll('<', '&lt;');
  const output = join(artifactRoot, `${reportName}.xml`);
  const seconds = Math.max(
    0,
    Number.parseFloat(/Time: ([0-9.]+)/u.exec(diagnostics)?.[1] ?? '0')
  );
  const junit =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<testsuite name="${escaped(reportName)}" tests="1" failures="0" errors="0" time="${seconds}">` +
    `<properties>` +
    `<property name="milestones" value="${escaped(ANDROID_UNICODE_MILESTONES)}"/>` +
    `<property name="accessibility" value="${escaped(ANDROID_UNICODE_ACCESSIBILITY)}"/>` +
    `<property name="viewport-readiness-v1" value="${escaped(JSON.stringify(evidence.viewportReadiness))}"/>` +
    `<property name="viewport-screenshot-binding-v1" value="${escaped(JSON.stringify(viewportScreenshotBinding))}"/>` +
    `</properties>` +
    `<testcase classname="android.accessibility.UnicodePasswordInstrumentation" name="${escaped(reportName)}" time="${seconds}"/>` +
    `</testsuite>\n`;
  writeFileSync(output, junit, 'utf8');
  validateAndRecordFlowEvidence(reportName, output, screenshotDirectory, [
    `${caseId}-password-rejected.png`,
    `${caseId}-rendered.png`,
  ]);
  process.stdout.write(
    `Android Unicode-password accessibility E2E passed with exact milestones: ${reportName}.\n`
  );
  passed += 1;
  pause(2_000);
}

function expectedScreenshotsForMaestroFlow(flow, reportName, environment) {
  const yaml = readFileSync(join(maestroRoot, flow), 'utf8');
  return expectedScreenshotsForCaptureFlow({
    flow, reportName, yaml, required: officePartCaptureScope, environment, fixtureUriRoot,
  });
}

function listRegularFilesRecursively(root) {
  if (!existsSync(root)) return [];
  const files = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isSymbolicLink()) {
      throw new Error(`Flow evidence must not contain symbolic links: ${path}`);
    }
    if (entry.isDirectory()) {
      files.push(...listRegularFilesRecursively(path));
    } else if (entry.isFile()) {
      files.push(path);
    } else {
      throw new Error(`Flow evidence contains an unsupported entry: ${path}`);
    }
  }
  return files;
}

function requireRegularNonemptyFile(path) {
  const metadata = lstatSync(path);
  if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.size === 0) {
    throw new Error(`Flow evidence is not a non-empty regular file: ${path}`);
  }
}

function junitAttribute(attributes, name) {
  return new RegExp(`(?:^|\\s)${name}="([^"]*)"`, 'u').exec(attributes)?.[1];
}

function validateJunitReport(path, reportName) {
  requireRegularNonemptyFile(path);
  const xml = readFileSync(path, 'utf8');
  const suites = [...xml.matchAll(/<testsuite\b([^>]*)>/gu)];
  const testCases = [...xml.matchAll(/<testcase\b/gu)];
  if (suites.length !== 1 || testCases.length !== 1) {
    throw new Error(
      `JUnit evidence must contain exactly one suite and testcase: ${reportName}`
    );
  }
  const attributes = suites[0][1];
  const errors = junitAttribute(attributes, 'errors');
  if (
    junitAttribute(attributes, 'name') !== reportName ||
    junitAttribute(attributes, 'tests') !== '1' ||
    junitAttribute(attributes, 'failures') !== '0' ||
    (errors !== undefined && errors !== '0') ||
    /<(?:failure|error)\b/u.test(xml)
  ) {
    throw new Error(
      `JUnit evidence does not prove a one-test pass: ${reportName}`
    );
  }
}

function recordFlowEvidenceFile(path, kind, reportName) {
  requireRegularNonemptyFile(path);
  const relativePath = relative(artifactRoot, path);
  if (
    relativePath === '' ||
    relativePath === '..' ||
    relativePath.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) ||
    isAbsolute(relativePath) ||
    /[\r\n]/u.test(relativePath)
  ) {
    throw new Error(`Flow evidence escaped the artifact root: ${path}`);
  }
  const sha256 = createHash('sha256').update(readFileSync(path)).digest('hex');
  flowEvidenceRecords.push({ kind, reportName, relativePath, sha256 });
}

function validateFlowEvidence(
  reportName,
  junitPath,
  screenshotRoot,
  expectedScreenshotNames
) {
  if (validatedFlowNames.has(reportName)) {
    throw new Error(`Duplicate flow evidence was recorded: ${reportName}`);
  }
  validateJunitReport(junitPath, reportName);
  const screenshotFiles = listRegularFilesRecursively(screenshotRoot).filter(
    (path) => path.endsWith('.png')
  );
  const expected = [...expectedScreenshotNames].sort();
  const actual = screenshotFiles.map((path) => path.split('/').at(-1)).sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      `Screenshot evidence inventory mismatch for ${reportName}: expected=${JSON.stringify(expected)} actual=${JSON.stringify(actual)}`
    );
  }
  for (const screenshot of screenshotFiles) {
    requireRegularNonemptyFile(screenshot);
  }
  return screenshotFiles;
}

function validateAndRecordFlowEvidence(
  reportName,
  junitPath,
  screenshotRoot,
  expectedScreenshotNames
) {
  const screenshotFiles = validateFlowEvidence(
    reportName,
    junitPath,
    screenshotRoot,
    expectedScreenshotNames
  );
  validatedFlowNames.add(reportName);
  recordFlowEvidenceFile(junitPath, 'JUNIT', reportName);
  for (const screenshot of screenshotFiles.sort()) {
    recordFlowEvidenceFile(screenshot, 'SCREENSHOT', reportName);
  }
}

function writeFlowEvidenceManifest() {
  if (validatedFlowNames.size !== passed) {
    throw new Error(
      `Validated flow evidence count ${validatedFlowNames.size} does not match passed flow count ${passed}.`
    );
  }
  const records = [...flowEvidenceRecords].sort((left, right) =>
    left.relativePath.localeCompare(right.relativePath)
  );
  const lines = records.map(
    ({ sha256, relativePath }) => `${sha256}  ${relativePath}`
  );
  const manifest = `${lines.join('\n')}\n`;
  const manifestPath = join(artifactRoot, 'flow-evidence-sha256.txt');
  writeFileSync(manifestPath, manifest, { encoding: 'utf8', flag: 'wx' });
  const reportCount = records.filter(({ kind }) => kind === 'JUNIT').length;
  const screenshotCount = records.filter(
    ({ kind }) => kind === 'SCREENSHOT'
  ).length;
  const manifestSha256 = createHash('sha256').update(manifest).digest('hex');
  writeFileSync(
    join(artifactRoot, 'flow-evidence.env'),
    [
      'SCHEMA_VERSION=1',
      'FLOW_EVIDENCE_RESULT=PASS',
      `FLOW_COUNT=${String(validatedFlowNames.size)}`,
      `FLOW_REPORT_COUNT=${String(reportCount)}`,
      `FLOW_SCREENSHOT_COUNT=${String(screenshotCount)}`,
      `FLOW_EVIDENCE_FILE_COUNT=${String(records.length)}`,
      `FLOW_EVIDENCE_MANIFEST_SHA256=${manifestSha256}`,
      '',
    ].join('\n'),
    { encoding: 'utf8', flag: 'wx' }
  );
}

function prepareAndroidUnicodeAccessibility() {
  assertPhysicalAndroidUserZero();
  for (const packageName of ['dev.mobile.maestro', 'nitrofileviewer.example']) {
    const result = runSelectedAdb([
      'shell',
      'am',
      'force-stop',
      '--user',
      '0',
      packageName,
    ]);
    if (result.error) throw result.error;
    if (result.status !== 0) {
      process.stderr.write(`${result.stdout ?? ''}\n${result.stderr ?? ''}`);
      throw new Error(
        `Could not release Android accessibility ownership from ${packageName}.`
      );
    }
  }
  pause(3_000);
}

function assertPhysicalAndroidUserZero() {
  if (
    !androidScope ||
    !directAndroidEndpoint ||
    directAndroidEndpoint.host !== 'localhost' ||
    deviceId.startsWith('emulator-')
  ) {
    return;
  }
  const result = runSelectedAdb(['shell', 'am', 'get-current-user']);
  if (result.error) throw result.error;
  const activeUser = (result.stdout ?? '').trim();
  if (result.status !== 0) {
    process.stderr.write(`${result.stdout ?? ''}\n${result.stderr ?? ''}`);
    throw new SelectedAndroidTransportError(
      'Could not read the selected physical Android active user.'
    );
  }
  if (activeUser !== '0') {
    process.stderr.write(`${result.stdout ?? ''}\n${result.stderr ?? ''}`);
    throw new Error(
      'The selected physical Android device must remain on active user 0.'
    );
  }
}

function runSelectedAdb(arguments_, options = {}) {
  if (adbBinary === undefined || adbServerPort === undefined) {
    throw new Error('The isolated Android ADB contract is unavailable.');
  }
  return spawnSync(
    adbBinary,
    ['-P', adbServerPort, '-s', deviceId, ...arguments_],
    {
      cwd: projectRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      ...options,
    }
  );
}

function runIsolatedAdbGlobal(arguments_, options = {}) {
  if (adbBinary === undefined || adbServerPort === undefined) {
    throw new Error('The isolated Android ADB contract is unavailable.');
  }
  return spawnSync(adbBinary, ['-P', adbServerPort, ...arguments_], {
    cwd: projectRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options,
  });
}

function cleanupPhysicalAndroidForward() {
  if (
    normalOwnerBridge ||
    !physicalAndroidForwardCreated ||
    directAndroidEndpoint === undefined
  ) {
    return;
  }
  const result = runSelectedAdb([
    'forward',
    '--remove',
    `tcp:${String(directAndroidEndpoint.port)}`,
  ]);
  if (result.error || result.status !== 0) {
    process.stderr.write(`${result.stdout ?? ''}\n${result.stderr ?? ''}`);
    process.stderr.write(
      'Could not remove the selected physical Android device localhost forward.\n'
    );
    process.exitCode = 1;
    return;
  }
  physicalAndroidForwardCreated = false;
}

function pause(milliseconds) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
}

} // Normal capture/matrix path; offline review never enters this block.
