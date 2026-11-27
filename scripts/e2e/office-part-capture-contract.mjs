import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const OFFICE_PART_CAPTURE_SCOPE = 'ios-office-part-capture';
export const OFFICE_QA_APP_ID = 'nitrofileviewer.example.sheetsqa20261103';
export const CANONICAL_RELEASE_APP_ID = 'nitrofileviewer.example';

// Fixed inventory is authoritative; YAML cannot reduce this obligation.
export const OFFICE_PART_CAPTURE_CASES = [
  {
    "key": "xlsx",
    "file": "spreadsheet.xlsx",
    "bytes": 5825,
    "sha256": "798cc573346c25253643f14bac514a07b6b4424110761d5d895d40685f456a0c",
    "flow": "qa-office-parts-xlsx.yaml",
    "reportName": "qa-office-parts-xlsx",
    "captures": [
      {
        "name": "qa-xlsx-summary-first-body.png",
        "partIndex": 0,
        "partName": "Summary",
        "visit": "first"
      },
      {
        "name": "qa-xlsx-data-2026-body.png",
        "partIndex": 1,
        "partName": "Data 2026",
        "visit": "second"
      },
      {
        "name": "qa-xlsx-summary-return-body.png",
        "partIndex": 0,
        "partName": "Summary",
        "visit": "return"
      }
    ],
    "readyText": "Worksheet · Summary"
  },
  {
    "key": "xls",
    "file": "spreadsheet.xls",
    "bytes": 8192,
    "sha256": "bf9515c110776f8430e20080b274c914a12b7b7ba8406236b49745c69f01c3c5",
    "flow": "qa-office-parts-xls.yaml",
    "reportName": "qa-office-parts-xls",
    "captures": [
      {
        "name": "qa-xls-summary-first-body.png",
        "partIndex": 0,
        "partName": "Summary",
        "visit": "first"
      },
      {
        "name": "qa-xls-data-2026-body.png",
        "partIndex": 1,
        "partName": "Data 2026",
        "visit": "second"
      },
      {
        "name": "qa-xls-summary-return-body.png",
        "partIndex": 0,
        "partName": "Summary",
        "visit": "return"
      }
    ],
    "readyText": "Worksheet · Summary"
  },
  {
    "key": "ods",
    "file": "spreadsheet.ods",
    "bytes": 18893,
    "sha256": "915c0dabf0380e3e1086612165e7851f47b4196b8b0b6ec975d832740e1f920b",
    "flow": "qa-office-parts-ods.yaml",
    "reportName": "qa-office-parts-ods",
    "captures": [
      {
        "name": "qa-ods-summary-first-body.png",
        "partIndex": 0,
        "partName": "Summary",
        "visit": "first"
      },
      {
        "name": "qa-ods-data-2026-body.png",
        "partIndex": 1,
        "partName": "Data 2026",
        "visit": "second"
      },
      {
        "name": "qa-ods-summary-return-body.png",
        "partIndex": 0,
        "partName": "Summary",
        "visit": "return"
      }
    ],
    "readyText": "Worksheet · Summary"
  },
  {
    "key": "pptx",
    "file": "presentation.pptx",
    "bytes": 14830,
    "sha256": "8048da6897e4d3d9c62f0022e659f0a08732a87fb2fc5ffbf4fe11fe000b9dfb",
    "flow": "qa-office-parts-pptx.yaml",
    "reportName": "qa-office-parts-pptx",
    "captures": [
      {
        "name": "qa-pptx-slide-01-cover-first-body.png",
        "partIndex": 0,
        "partName": "Cover",
        "visit": "first"
      },
      {
        "name": "qa-pptx-slide-02-table-body.png",
        "partIndex": 1,
        "partName": "Table",
        "visit": "second"
      },
      {
        "name": "qa-pptx-slide-01-cover-return-body.png",
        "partIndex": 0,
        "partName": "Cover",
        "visit": "return"
      }
    ],
    "readyText": "Ready · PPTX"
  }
];

// Exact source-reviewed command plans. A flow edit requires a new reviewed pin;
// these values must never be populated from the unreviewed flow at runtime.
export const REVIEWED_OFFICE_CAPTURE_FLOWS = Object.freeze(
  Object.fromEntries(Object.entries({
  "qa-office-parts-ods.yaml": {
    "bytes": 1706,
    "sha256": "76c249ddbfadc10de7dfe50061dac71956ac62338e70a8b4726486daf719ef40"
  },
  "qa-office-parts-pptx.yaml": {
    "bytes": 1712,
    "sha256": "38b1fc434b0b9ceac38405d0cfe1bffe83edb9c18d15191b9d15679ce0028a2a"
  },
  "qa-office-parts-xls.yaml": {
    "bytes": 1706,
    "sha256": "790012a04ff00ac3656cca004ffc5e499586e3a54da24a813f7c021d9524ff29"
  },
  "qa-office-parts-xlsx.yaml": {
    "bytes": 1710,
    "sha256": "5b4193e60b55052580d59ec522878feee0d02480ce172bf32d35733c0ccf4414"
  }
})
    .map(([flow, pin]) => [flow, Object.freeze(pin)]))
);

export function exactMaestroTextPattern(value) {
  return '^' + value.replace(/[.*+?^$(){}|[\]\\]/gu, '\\$&') + '$';
}

export function expectedScreenshotsForCaptureFlow({
  flow, reportName, yaml, required, environment, fixtureUriRoot,
}) {
  const declared = [...yaml.matchAll(
    /^\s*-\s*takeScreenshot:\s*['"]?([^'"\r\n]+?)['"]?\s*$/gmu
  )].map((match) => match[1] + '.png');
  if (!required) return declared;
  const item = OFFICE_PART_CAPTURE_CASES.find(
    (entry) => entry.flow === flow && entry.reportName === reportName
  );
  if (!item) throw new Error('Unknown required Office capture case.');
  if (!yaml.startsWith('appId: ' + OFFICE_QA_APP_ID + '\n')) {
    throw new Error('Required captures must target the exact corrected QA app.');
  }
  const expected = item.captures.map(({ name }) => name);
  if (new Set(declared).size !== declared.length ||
      JSON.stringify(declared) !== JSON.stringify(expected)) {
    throw new Error('Required captures missing, duplicated or unexpected: ' + reportName);
  }
  const expectedUri = fixtureUriRoot + '/' + item.file;
  if (environment.DOCUMENT_URI !== expectedUri ||
      environment.DOCUMENT_URI_REGEX !== exactMaestroTextPattern(expectedUri)) {
    throw new Error('Capture URI/extension does not match this fixture.');
  }
  const uriProof = "- assertVisible:\n    id: 'source-uri-input'\n    text: '" +
    '$' + "{DOCUMENT_URI_REGEX}'\n";
  const openTap = "- tapOn:\n    id: 'source-open-button'\n";
  const emptyProof = "- extendedWaitUntil:\n    visible: 'No document open'\n    timeout: 15000\n- assertNotVisible:\n    id: 'viewer-surface'\n";
  const readyProof = "- extendedWaitUntil:\n    visible:\n      id: 'viewer-status'\n      text: '^" + item.readyText + "$'\n    timeout: 90000\n";
  const firstCapture = "- takeScreenshot: '" + item.captures[0].name.slice(0, -4) + "'";
  const proofOrder = [
    yaml.indexOf(emptyProof), yaml.indexOf("- inputText: '" + '$' + "{DOCUMENT_URI}'"),
    yaml.indexOf(uriProof), yaml.indexOf(openTap),
    yaml.indexOf(readyProof), yaml.indexOf("- assertNotVisible: 'No document open'\n"), yaml.indexOf(firstCapture),
  ];
  if (yaml.split(openTap).length !== 2 ||
      proofOrder.some((index, n) => index < 0 || (n > 0 && index <= proofOrder[n - 1]))) {
    throw new Error('A verified empty start, exact input URI and fresh stable part state after Open are required.');
  }
  // Filename inventory and first-open checks do not bind the later visits.
  // Bind all commands, observations, conditions and ordering to reviewed bytes.
  const reviewed = REVIEWED_OFFICE_CAPTURE_FLOWS[flow];
  if (Buffer.byteLength(yaml, 'utf8') !== reviewed.bytes ||
      createHash('sha256').update(yaml, 'utf8').digest('hex') !== reviewed.sha256) {
    throw new Error('Capture flow differs from exact reviewed command contents; review the changed contents.');
  }
  return expected;
}

function readPinnedMetadata(pin) {
  if (!pin || typeof pin !== 'object' || typeof pin.path !== 'string' ||
      !isAbsolute(pin.path) || !Number.isSafeInteger(pin.bytes) ||
      pin.bytes <= 0 || pin.bytes > 262144 ||
      typeof pin.sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(pin.sha256)) {
    throw new Error('A real bounded metadata receipt pin is required.');
  }
  const info = lstatSync(pin.path);
  if (!info.isFile() || info.isSymbolicLink() || info.size !== pin.bytes) {
    throw new Error('Receipt file identity mismatch.');
  }
  const bytes = readFileSync(pin.path);
  if (createHash('sha256').update(bytes).digest('hex') !== pin.sha256) {
    throw new Error('Receipt SHA-256 mismatch.');
  }
  return JSON.parse(bytes.toString('utf8'));
}

// Sole unknown-value boundary. Observed app/install/source-copy claims must be
// supplied by a separately reviewed entry receipt from the real accepted driver.
export function readOfficePartCaptureBinding(path, sha256, { deviceId, fixtureUriRoot, maestroBin }) {
  const info = lstatSync(path);
  const value = readPinnedMetadata({ path, bytes: info.size, sha256 });
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      value.schemaVersion !== 1 || value.kind !== 'NFV_IOS_QA_PART_CAPTURE_ENTRY' ||
      value.appId !== OFFICE_QA_APP_ID ||
      value.canonicalReleaseAppId !== CANONICAL_RELEASE_APP_ID ||
      value.identityScope !== 'LOCAL_WORKSHEET_QA_OVERLAY' ||
      value.deviceId !== deviceId || value.platform !== 'ios-simulator' ||
      !fixtureUriRoot.startsWith('file://')) {
    throw new Error('Entry must bind the selected device and corrected QA app.');
  }
  const { driver, app, fixtures } = value;
  if (!driver || driver.backend !== 'maestro' ||
      !isAbsolute(maestroBin) || driver.executable !== maestroBin ||
      typeof driver.observedVersion !== 'string' || !driver.observedVersion.trim() ||
      driver.existingRunnerCompatibilityReviewed !== true ||
      driver.exactFieldValueReadbackReviewed !== true ||
      driver.freshEmptyToPartTransitionReviewed !== true ||
      driver.readyObservationMode !== 'empty-to-stable-part') {
    throw new Error('A separately accepted local Maestro version/driver receipt is required; Argent evidence is not Maestro proof.');
  }
  readPinnedMetadata(driver.receipt);
  if (!app || app.finishedArtifact !== true || app.installedIdentityMatched !== true ||
      !Array.isArray(app.producedCore) || !Array.isArray(app.installedBeforeCore)) {
    throw new Error('A completed corrected artifact and matching observed installation are required.');
  }
  const install = readPinnedMetadata(app.receipt);
  if (install.kind !== 'NFV_QA_INSTALLED_SOURCE_BINDING' ||
      install.bundleId !== OFFICE_QA_APP_ID || install.udid !== deviceId ||
      typeof install.container !== 'string' || !isAbsolute(install.container) ||
      typeof install.stage !== 'string' || resolve(install.stage) !== install.stage ||
      !install.stage.startsWith(install.container + '/Documents/') ||
      pathToFileURL(install.stage).href !== fixtureUriRoot) {
    throw new Error('Install receipt must bind this QA app, Simulator and fixture directory.');
  }
  if (!Array.isArray(install.installed) || install.installed.length !== 3 ||
      !Array.isArray(install.fixtures) || install.fixtures.length !== OFFICE_PART_CAPTURE_CASES.length) {
    throw new Error('Install receipt lacks the observed app core or four fixture copies.');
  }
  const installedPaths = { executable: 'NitroFileViewerExample', infoPlist: 'Info.plist', jsBundle: 'main.jsbundle' };
  const kinds = ['executable', 'infoPlist', 'jsBundle'];
  for (const key of ['producedCore', 'installedBeforeCore']) {
    const pins = app[key];
    if (pins.length !== 3 || new Set(pins.map((pin) => pin?.kind)).size !== 3) {
      throw new Error('Exactly three app core observations are required.');
    }
    for (const kind of kinds) {
      const pin = pins.find((item) => item?.kind === kind);
      if (!pin || !Number.isSafeInteger(pin.bytes) || pin.bytes <= 0 ||
          typeof pin.sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(pin.sha256)) {
        throw new Error('App core identity observation is incomplete.');
      }
    }
  }
  for (const kind of kinds) {
    const a = app.producedCore.find((pin) => pin.kind === kind);
    const b = app.installedBeforeCore.find((pin) => pin.kind === kind);
    const observed = install.installed.find(item => item.path === installedPaths[kind]);
    if (a.bytes !== b.bytes || a.sha256 !== b.sha256 || !observed ||
        observed.actualBytes !== b.bytes || observed.actualSha256 !== b.sha256 ||
        observed.bytes !== a.bytes || observed.sha256 !== a.sha256 || observed.match !== true) {
      throw new Error('Installed QA core differs from the corrected produced app.');
    }
  }
  if (!Array.isArray(fixtures) || fixtures.length !== OFFICE_PART_CAPTURE_CASES.length ||
      new Set(fixtures.map((item) => item?.file)).size !== fixtures.length) {
    throw new Error('Exactly four fixture source/copy observations are required.');
  }
  readPinnedMetadata(value.fixtureBeforeReceipt);
  for (const expected of OFFICE_PART_CAPTURE_CASES) {
    const item = fixtures.find((fixture) => fixture?.file === expected.file);
    const copy = install.fixtures.find(record => record.name === expected.file);
    if (!copy || copy.destination !== install.stage + '/' + expected.file ||
        copy.bytes !== expected.bytes || copy.sha256 !== expected.sha256 ||
        !item || item.uri !== fixtureUriRoot + '/' + expected.file ||
        item.sourceBytes !== expected.bytes || item.copyBytes !== expected.bytes ||
        item.sourceSha256 !== expected.sha256 || item.copySha256 !== expected.sha256) {
      throw new Error('Fixture source/copy/URI mismatch: ' + expected.file);
    }
  }
  return { ...value, bindingPin: { path, bytes: info.size, sha256 } };
}

export function officePartCaptureSummary(binding) {
  return {
    schemaVersion: 1, kind: 'NFV_OFFICE_PART_CAPTURE_INVENTORY_ONLY',
    appId: OFFICE_QA_APP_ID, deviceId: binding.deviceId, entryBinding: binding.bindingPin,
    fixtureOpens: 4, requiredPngCount: 12, captureInventory: 'COMPLETE',
    unchangedAppAndFixtures: 'PENDING_POST_RUN_RECEIPTS',
    executedTransitions: 'PENDING_REAL_SESSION_RUN_EVIDENCE',
    installedLayoutResources: 'PENDING_EXACT_APPROVED_RESOURCE_INVENTORY',
    paintedBodyIdentity: 'PENDING_MANUAL_BODY_REVIEW',
    visualVerdict: 'PENDING_MANUAL_BODY_REVIEW',
    captures: OFFICE_PART_CAPTURE_CASES.flatMap((item) => item.captures.map((capture) => ({
      fixture: item.file, fixtureSha256: item.sha256,
      partIndex: capture.partIndex, partName: capture.partName, visit: capture.visit,
      relativePath: 'screenshots/' + item.reportName + '/' + capture.name,
    }))),
  };
}

// Called only after the accepted driver has produced real after observations.
// It reads metadata receipts; it never queries or controls an app/device.
export function readOfficePartCaptureClosure(path, sha256, entry) {
  const info = lstatSync(path);
  const value = readPinnedMetadata({ path, bytes: info.size, sha256 });
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      value.schemaVersion !== 1 || value.kind !== 'NFV_IOS_QA_PART_CAPTURE_CLOSURE' ||
      value.appId !== OFFICE_QA_APP_ID || value.deviceId !== entry.deviceId ||
      !Array.isArray(value.installedAfterCore) ||
      value.installedAfterCore.length !== entry.app.installedBeforeCore.length ||
      !Array.isArray(value.fixtures) || value.fixtures.length !== entry.fixtures.length) {
    throw new Error('Required post-run QA app/fixture closure observations are incomplete.');
  }
  readPinnedMetadata(value.appAfterReceipt);
  readPinnedMetadata(value.fixtureAfterReceipt);
  if (new Set(value.installedAfterCore.map((item) => item?.kind)).size !== 3 ||
      new Set(value.fixtures.map((item) => item?.file)).size !== entry.fixtures.length) {
    throw new Error('Duplicate post-run app or fixture observations.');
  }
  for (const before of entry.app.installedBeforeCore) {
    const after = value.installedAfterCore.find((item) => item?.kind === before.kind);
    if (!after || before.bytes !== after.bytes || before.sha256 !== after.sha256) {
      throw new Error('QA app identity changed during capture.');
    }
  }
  for (const before of entry.fixtures) {
    const after = value.fixtures.find((item) => item?.file === before.file);
    if (!after || after.uri !== before.uri ||
        after.sourceBytes !== before.sourceBytes || after.copyBytes !== before.copyBytes ||
        after.sourceSha256 !== before.sourceSha256 || after.copySha256 !== before.copySha256) {
      throw new Error('Fixture source/copy changed during capture: ' + before.file);
    }
  }
  return {
    schemaVersion: 1, kind: 'NFV_OFFICE_PART_CAPTURE_INPUT_CLOSURE',
    appId: OFFICE_QA_APP_ID, deviceId: entry.deviceId,
    closurePin: { path, bytes: info.size, sha256 },
    // These are matching normalized claims, not independent observations.
    // A pinned document alone proves neither its producer nor post-run phase.
    unchangedAppAndFixtures: 'CLAIMED_MATCH_PENDING_EXTERNAL_OBSERVATION_REVIEW',
    claimedCoreAndFixtureMatch: true,
    postRunObservationVerification: 'UNVERIFIED_PENDING_EXTERNAL_EVIDENCE_REVIEW',
    receiptReuse: {
      app: value.appAfterReceipt.sha256 === entry.app.receipt.sha256,
      fixtures: value.fixtureAfterReceipt.sha256 === entry.fixtureBeforeReceipt.sha256,
    },
    executedTransitions: 'PENDING_REAL_SESSION_RUN_EVIDENCE',
    installedLayoutResources: 'PENDING_EXACT_APPROVED_RESOURCE_INVENTORY',
    paintedBodyIdentity: 'PENDING_MANUAL_BODY_REVIEW',
    visualVerdict: 'PENDING_MANUAL_BODY_REVIEW',
  };
}
