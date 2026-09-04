#!/usr/bin/env node

import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  ANDROID_UNICODE_ACCESSIBILITY,
  ANDROID_UNICODE_MILESTONES,
  parseAndroidUnicodeAccessibilityEvidence,
} from './android-unicode-accessibility-evidence.mjs';

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(scriptDirectory, '../..');
const applicationId = 'nitrofileviewer.example';
const activity = `${applicationId}/.MainActivity`;
const unicodeHelperApplicationId = 'nitrofileviewer.unicodeinput.test';
const unicodeInstrumentation =
  `${unicodeHelperApplicationId}/` +
  'nitrofileviewer.unicodeinput.UnicodePasswordInstrumentation';
const maestroDriverApplicationIds = Object.freeze([
  'dev.mobile.maestro',
  'dev.mobile.maestro.test',
]);
const deviceHierarchyPath = '/sdcard/nfv-api24-window.xml';

export const API24_FIXTURES = Object.freeze([
  Object.freeze({
    file: 'document.pdf',
    format: 'PDF',
    surfaceDescription: /PDF page 1 of 2/u,
  }),
  Object.freeze({
    file: 'document.doc',
    format: 'DOC',
    surfaceDescription: /Rendered document viewport/u,
  }),
  Object.freeze({
    file: 'document.docx',
    format: 'DOCX',
    surfaceDescription: /Rendered document viewport/u,
  }),
]);

const officeSurfaceDescription = /Rendered document viewport/u;

export const API24_ORDINARY_FIXTURES = Object.freeze([
  Object.freeze({
    file: 'document.pdf',
    format: 'PDF',
    surfaceDescription: /PDF page 1 of 2/u,
  }),
  ...[
    ['document.doc', 'DOC'],
    ['document.docx', 'DOCX'],
    ['document.rtf', 'RTF'],
    ['document.odt', 'ODT'],
  ].map(([file, format]) =>
    Object.freeze({
      file,
      format,
      surfaceDescription: officeSurfaceDescription,
    })
  ),
  Object.freeze({ file: 'plain-text.txt', format: 'TXT', paginated: false }),
  Object.freeze({ file: 'markdown.md', format: 'MARKDOWN', paginated: false }),
  ...[
    ['spreadsheet.xls', 'XLS'],
    ['spreadsheet.xlsx', 'XLSX'],
    ['spreadsheet.ods', 'ODS'],
  ].map(([file, format]) =>
    Object.freeze({
      file,
      format,
      paginated: false,
      surfaceDescription: officeSurfaceDescription,
      worksheet: true,
    })
  ),
  Object.freeze({
    file: 'delimited.csv',
    format: 'CSV',
    paginated: false,
    surfaceDescription: /Read-only delimited spreadsheet/u,
    worksheet: true,
  }),
  Object.freeze({
    file: 'delimited.tsv',
    format: 'TSV',
    paginated: false,
    surfaceDescription: /Read-only delimited spreadsheet/u,
    worksheet: true,
  }),
  ...[
    ['presentation.ppt', 'PPT'],
    ['presentation.pptx', 'PPTX'],
    ['presentation.pps', 'PPS'],
    ['presentation.ppsx', 'PPSX'],
    ['presentation.odp', 'ODP'],
  ].map(([file, format]) =>
    Object.freeze({
      file,
      format,
      paginated: false,
      presentation: true,
      surfaceDescription: officeSurfaceDescription,
    })
  ),
]);

export const API24_ENCRYPTED_FIXTURES = Object.freeze([
  Object.freeze({
    file: 'document-password-aes256.pdf',
    format: 'PDF',
    password: 'nitro-viewer',
    surfaceDescription: /PDF page 1 of 2/u,
  }),
  Object.freeze({
    file: 'document-password-restricted-aes256.pdf',
    format: 'PDF',
    password: 'nitro-viewer',
    surfaceDescription: /PDF page 1 of 2/u,
  }),
  ...[
    ['document-password.doc', 'DOC'],
    ['document-password.docx', 'DOCX'],
    ['document-password.odt', 'ODT'],
  ].map(([file, format]) =>
    Object.freeze({
      file,
      format,
      password: 'nitro-viewer',
      surfaceDescription: officeSurfaceDescription,
    })
  ),
  ...[
    ['spreadsheet-password.xls', 'XLS'],
    ['spreadsheet-password.xlsx', 'XLSX'],
    ['spreadsheet-password.ods', 'ODS'],
  ].map(([file, format]) =>
    Object.freeze({
      file,
      format,
      paginated: false,
      password: 'nitro-viewer',
      surfaceDescription: officeSurfaceDescription,
      worksheet: true,
    })
  ),
  ...[
    ['presentation-password.pptx', 'PPTX'],
    ['presentation-password.ppsx', 'PPSX'],
    ['presentation-password.odp', 'ODP'],
  ].map(([file, format]) =>
    Object.freeze({
      file,
      format,
      paginated: false,
      password: 'nitro-viewer',
      presentation: true,
      surfaceDescription: officeSurfaceDescription,
    })
  ),
]);

function unicodeSearchQuery(format) {
  if (['XLS', 'XLSX', 'ODS'].includes(format)) return 'NFV-SHEET-SUMMARY';
  if (['PPTX', 'PPSX', 'ODP'].includes(format)) return 'NFV-SLIDE-TABLE';
  return 'NFV-SECOND-PAGE';
}

export const API24_UNICODE_ENCRYPTED_FIXTURES = Object.freeze(
  [
    ['document-unicode-password.doc', 'DOC'],
    ['document-unicode-password.docx', 'DOCX'],
    ['document-unicode-password.odt', 'ODT'],
    ['spreadsheet-unicode-password.xls', 'XLS'],
    ['spreadsheet-unicode-password.xlsx', 'XLSX'],
    ['spreadsheet-unicode-password.ods', 'ODS'],
    ['presentation-unicode-password.pptx', 'PPTX'],
    ['presentation-unicode-password.ppsx', 'PPSX'],
    ['presentation-unicode-password.odp', 'ODP'],
  ].map(([file, format]) => {
    const worksheet = ['XLS', 'XLSX', 'ODS'].includes(format);
    const presentation = ['PPTX', 'PPSX', 'ODP'].includes(format);
    return Object.freeze({
      file,
      format,
      paginated: !worksheet && !presentation,
      password: 'nitro-文書-🔐',
      presentation,
      readyText: worksheet ? 'Worksheet · Sheet1' : `Ready · ${format}`,
      searchQuery: unicodeSearchQuery(format),
      searchResultText: 'Search result 1 of 1',
      surfaceDescription: officeSurfaceDescription,
      worksheet,
    });
  })
);

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function escapeRegularExpression(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function decodeXmlAttribute(value) {
  return value
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

export function nodeAttributesByResourceId(xml, resourceId) {
  const pattern = new RegExp(
    `<node\\b[^>]*\\bresource-id="${escapeRegularExpression(resourceId)}"[^>]*>`,
    'u'
  );
  const node = xml.match(pattern)?.[0];
  if (node === undefined) return null;

  return Object.fromEntries(
    [...node.matchAll(/([A-Za-z-]+)="([^"]*)"/gu)].map((match) => [
      match[1],
      decodeXmlAttribute(match[2]),
    ])
  );
}

export function parseBounds(value) {
  const match = /^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/u.exec(value);
  if (match === null) throw new Error(`invalid Android UI bounds: ${value}`);
  const [left, top, right, bottom] = match.slice(1).map(Number);
  if (right <= left || bottom <= top) {
    throw new Error(`empty Android UI bounds: ${value}`);
  }
  return {
    bottom,
    centerX: Math.floor((left + right) / 2),
    centerY: Math.floor((top + bottom) / 2),
    left,
    right,
    top,
  };
}

export function packageFatalMarkers(logcat, packageName) {
  const lines = logcat.replaceAll('\r\n', '\n').split('\n');
  return lines.filter((line, index) => {
    if (line.includes(`ANR in ${packageName}`)) return true;
    if (line.includes('FATAL EXCEPTION')) {
      return lines
        .slice(index, index + 12)
        .some((candidate) => candidate.includes(`Process: ${packageName},`));
    }
    if (/Fatal signal \d+/u.test(line)) {
      return lines
        .slice(index, index + 5)
        .some((candidate) => candidate.includes(packageName));
    }
    return false;
  });
}

function encodeInstrumentationArgument(value) {
  return Buffer.from(value, 'utf8').toString('base64');
}

function unicodeCaseId(fixture) {
  return `password-${fixture.file}`.replace(/[^A-Za-z0-9._-]/gu, '-');
}

export function buildUnicodeInstrumentationArguments(fixture) {
  if (
    typeof fixture.password !== 'string' ||
    !/[^\x20-\x7e]/u.test(fixture.password)
  ) {
    throw new Error('Unicode instrumentation requires a non-ASCII password');
  }
  if (!/^[A-Za-z0-9._-]+$/u.test(fixture.file)) {
    throw new Error(`unsafe Unicode fixture file name: ${fixture.file}`);
  }
  for (const property of ['readyText', 'searchQuery', 'searchResultText']) {
    if (
      typeof fixture[property] !== 'string' ||
      fixture[property].length === 0
    ) {
      throw new Error(`Unicode fixture is missing ${property}`);
    }
  }
  return [
    'shell',
    'am',
    'instrument',
    '--user',
    '0',
    '-w',
    '-r',
    '-e',
    'password_base64',
    encodeInstrumentationArgument(fixture.password),
    '-e',
    'document_uri_base64',
    encodeInstrumentationArgument(`fixture://${fixture.file}`),
    '-e',
    'ready_text_base64',
    encodeInstrumentationArgument(fixture.readyText),
    '-e',
    'search_query_base64',
    encodeInstrumentationArgument(fixture.searchQuery),
    '-e',
    'search_result_base64',
    encodeInstrumentationArgument(fixture.searchResultText),
    '-e',
    'case_id',
    unicodeCaseId(fixture),
    unicodeInstrumentation,
  ];
}

export function parseArguments(argumentsList) {
  const values = new Map();
  for (let index = 0; index < argumentsList.length; index += 2) {
    const key = argumentsList[index];
    const value = argumentsList[index + 1];
    if (
      !key?.startsWith('--') ||
      value === undefined ||
      value.startsWith('--')
    ) {
      throw new Error(
        'usage: run-android-api24-smoke.mjs --serial <adb-serial> --apk /absolute/app.apk --output-dir /absolute/project/.artifacts/evidence [--adb /absolute/adb] [--scope smoke|ordinary-all|encrypted-all|unicode-encrypted-all] [--helper-apk /absolute/unicode-helper.apk]'
      );
    }
    if (values.has(key)) throw new Error(`duplicate argument: ${key}`);
    values.set(key, value);
  }
  for (const key of values.keys()) {
    if (
      ![
        '--adb',
        '--apk',
        '--helper-apk',
        '--output-dir',
        '--scope',
        '--serial',
      ].includes(key)
    ) {
      throw new Error(`unsupported argument: ${key}`);
    }
  }
  for (const required of ['--apk', '--output-dir', '--serial']) {
    if (!values.has(required))
      throw new Error(`missing required argument: ${required}`);
  }
  const options = Object.fromEntries(
    [...values].map(([key, value]) => [key.slice(2), value])
  );
  options.scope ??= 'smoke';
  if (
    ![
      'encrypted-all',
      'ordinary-all',
      'smoke',
      'unicode-encrypted-all',
    ].includes(options.scope)
  ) {
    throw new Error(
      '--scope must be smoke, ordinary-all, encrypted-all, or unicode-encrypted-all'
    );
  }
  if (
    options.scope === 'unicode-encrypted-all' &&
    options['helper-apk'] === undefined
  ) {
    throw new Error(
      '--helper-apk is required for the unicode-encrypted-all scope'
    );
  }
  if (
    options.scope !== 'unicode-encrypted-all' &&
    options['helper-apk'] !== undefined
  ) {
    throw new Error(
      '--helper-apk is supported only for the unicode-encrypted-all scope'
    );
  }
  return options;
}

function requireSafeOutputDirectory(outputDirectory) {
  if (!isAbsolute(outputDirectory)) {
    throw new Error('--output-dir must be absolute');
  }
  const artifactRoot = resolve(projectRoot, '.artifacts');
  const resolvedOutput = resolve(outputDirectory);
  const relativeOutput = relative(artifactRoot, resolvedOutput);
  if (
    relativeOutput === '' ||
    relativeOutput === '..' ||
    relativeOutput.startsWith(
      `..${process.platform === 'win32' ? '\\' : '/'}`
    ) ||
    isAbsolute(relativeOutput)
  ) {
    throw new Error(
      '--output-dir must be a new directory beneath project .artifacts'
    );
  }
  if (existsSync(resolvedOutput)) {
    throw new Error(`evidence output already exists: ${resolvedOutput}`);
  }
  return resolvedOutput;
}

function command(binary, argumentsList, options = {}) {
  const result = spawnSync(binary, argumentsList, {
    cwd: projectRoot,
    encoding: options.encoding ?? 'utf8',
    maxBuffer: options.maxBuffer ?? 32 * 1024 * 1024,
  });
  if (result.error !== undefined) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `${binary} ${argumentsList.join(' ')} failed (${String(result.status)}):\n${String(result.stderr ?? '')}${String(result.stdout ?? '')}`
    );
  }
  return result.stdout;
}

function adbCommand(adb, serial, argumentsList, options = {}) {
  return command(adb, ['-s', serial, ...argumentsList], options);
}

function readHierarchy(adb, serial) {
  adbCommand(adb, serial, [
    'shell',
    'uiautomator',
    'dump',
    deviceHierarchyPath,
  ]);
  return adbCommand(adb, serial, ['exec-out', 'cat', deviceHierarchyPath]);
}

function centerForResource(xml, resourceId) {
  const attributes = nodeAttributesByResourceId(xml, resourceId);
  if (attributes?.bounds === undefined) {
    throw new Error(`Android UI is missing ${resourceId}`);
  }
  return parseBounds(attributes.bounds);
}

function sleep(milliseconds) {
  return new Promise((resolvePromise) =>
    setTimeout(resolvePromise, milliseconds)
  );
}

async function waitForInitialUi(adb, serial, timeoutMilliseconds = 30_000) {
  const deadline = Date.now() + timeoutMilliseconds;
  let lastHierarchy = '';
  while (Date.now() < deadline) {
    lastHierarchy = readHierarchy(adb, serial);
    if (
      nodeAttributesByResourceId(lastHierarchy, 'source-uri-input') !== null &&
      nodeAttributesByResourceId(lastHierarchy, 'source-open-button') !== null
    ) {
      return lastHierarchy;
    }
    await sleep(500);
  }
  throw new Error(`example input UI did not appear:\n${lastHierarchy}`);
}

export function readyStatusMatches(status, fixture) {
  return (
    status === `Ready · ${fixture.format}` ||
    (fixture.worksheet === true && /^Worksheet · .+/u.test(status))
  );
}

async function waitForReady(
  adb,
  serial,
  fixture,
  timeoutMilliseconds = 60_000
) {
  const deadline = Date.now() + timeoutMilliseconds;
  let lastHierarchy = '';
  let lastStatus = '';
  while (Date.now() < deadline) {
    lastHierarchy = readHierarchy(adb, serial);
    lastStatus =
      nodeAttributesByResourceId(lastHierarchy, 'viewer-status')?.text ?? '';
    if (
      readyStatusMatches(lastStatus, fixture) &&
      nodeAttributesByResourceId(lastHierarchy, 'e2e-fixture-integrity') !==
        null &&
      nodeAttributesByResourceId(lastHierarchy, 'viewer-surface') !== null
    ) {
      return { hierarchy: lastHierarchy, status: lastStatus };
    }
    if (/^[A-Z][A-Z0-9_]+:/u.test(lastStatus)) {
      throw new Error(`viewer reported ${lastStatus}`);
    }
    await sleep(750);
  }
  throw new Error(
    `timed out waiting for a rendered ${fixture.format} state; last status: ${lastStatus}`
  );
}

async function waitForPasswordDialog(
  adb,
  serial,
  rejected,
  timeoutMilliseconds = 90_000
) {
  const deadline = Date.now() + timeoutMilliseconds;
  const expectedMessage = rejected
    ? 'That password was not accepted.'
    : 'Enter the document password.';
  let lastHierarchy = '';
  while (Date.now() < deadline) {
    lastHierarchy = readHierarchy(adb, serial);
    const title = nodeAttributesByResourceId(
      lastHierarchy,
      'android:id/alertTitle'
    );
    const message = nodeAttributesByResourceId(
      lastHierarchy,
      'android:id/message'
    );
    const passwordContainer = nodeAttributesByResourceId(
      lastHierarchy,
      'android:id/custom'
    );
    const openButton = nodeAttributesByResourceId(
      lastHierarchy,
      'android:id/button1'
    );
    if (
      title?.text === 'Password required' &&
      message?.text === expectedMessage &&
      passwordContainer !== null &&
      openButton?.text?.toUpperCase() === 'OPEN' &&
      /class="android\.widget\.EditText"[^>]*password="true"/u.test(
        lastHierarchy
      )
    ) {
      return lastHierarchy;
    }
    await sleep(750);
  }
  throw new Error(
    `timed out waiting for ${rejected ? 'rejected' : 'initial'} password dialog:\n${lastHierarchy}`
  );
}

async function waitForKeyboardHidden(
  adb,
  serial,
  timeoutMilliseconds = 10_000
) {
  const deadline = Date.now() + timeoutMilliseconds;
  let inputMethod = '';
  while (Date.now() < deadline) {
    inputMethod = adbCommand(adb, serial, ['shell', 'dumpsys', 'input_method']);
    if (/\bmInputShown=false\b/u.test(inputMethod)) return inputMethod;
    await sleep(250);
  }
  throw new Error('software keyboard remained visible');
}

function tapResource(adb, serial, hierarchy, resourceId) {
  const target = centerForResource(hierarchy, resourceId);
  adbCommand(adb, serial, [
    'shell',
    'input',
    'tap',
    String(target.centerX),
    String(target.centerY),
  ]);
}

function enterPassword(adb, serial, hierarchy, password) {
  tapResource(adb, serial, hierarchy, 'android:id/custom');
  adbCommand(adb, serial, ['shell', 'input', 'text', password]);
  const keyboardAdjustedHierarchy = readHierarchy(adb, serial);
  tapResource(adb, serial, keyboardAdjustedHierarchy, 'android:id/button1');
}

function captureScreenshot(adb, serial, devicePath, localPath) {
  adbCommand(adb, serial, ['shell', 'screencap', '-p', devicePath]);
  adbCommand(adb, serial, ['pull', devicePath, localPath]);
  adbCommand(adb, serial, ['shell', 'rm', devicePath]);
}

function verifyFixtureUi(
  hierarchy,
  fixture,
  postSearch = false,
  renderedSurfaceEvidence = ''
) {
  const integrity = nodeAttributesByResourceId(
    hierarchy,
    'e2e-fixture-integrity'
  );
  if (integrity?.text !== 'E2E fixture integrity verified') {
    throw new Error(`${fixture.file} did not preserve fixture integrity`);
  }
  const page = nodeAttributesByResourceId(hierarchy, 'page-status');
  if (
    fixture.paginated !== false &&
    (page === null ||
      !(postSearch ? /^Page \d+ of \d+$/u : /^Page 1 of \d+$/u).test(
        page.text ?? ''
      ))
  ) {
    throw new Error(`${fixture.file} did not expose a valid page`);
  }
  const surface = nodeAttributesByResourceId(hierarchy, 'viewer-surface');
  if (surface === null)
    throw new Error(`${fixture.file} has no viewer surface`);
  if (
    fixture.surfaceDescription !== undefined &&
    !fixture.surfaceDescription.test(`${hierarchy}\n${renderedSurfaceEvidence}`)
  ) {
    throw new Error(`${fixture.file} has no rendered surface evidence`);
  }
  if (fixture.worksheet === true) {
    const status = nodeAttributesByResourceId(hierarchy, 'viewer-status');
    if (
      status === null ||
      (!postSearch && !/^Worksheet · .+/u.test(status.text ?? '')) ||
      (postSearch && status.text !== fixture.searchResultText) ||
      nodeAttributesByResourceId(hierarchy, 'worksheet-first-button') === null
    ) {
      throw new Error(`${fixture.file} has no stable worksheet evidence`);
    }
  }
  if (fixture.presentation === true) {
    const slide = nodeAttributesByResourceId(hierarchy, 'slide-status');
    if (
      slide === null ||
      !(postSearch ? /^Slide \d+ of \d+$/u : /^Slide 1 of \d+$/u).test(
        slide.text ?? ''
      )
    ) {
      throw new Error(`${fixture.file} has no stable slide evidence`);
    }
  }
  if (
    postSearch &&
    nodeAttributesByResourceId(hierarchy, 'viewer-status')?.text !==
      fixture.searchResultText
  ) {
    throw new Error(`${fixture.file} has no stable search-result evidence`);
  }
  return { integrity: integrity.text, page: page?.text ?? null };
}

function streamInstalledApk(adb, serial, packagePath) {
  return new Promise((resolvePromise, rejectPromise) => {
    const digest = createHash('sha256');
    const errors = [];
    let bytes = 0;
    const child = spawn(adb, ['-s', serial, 'exec-out', 'cat', packagePath], {
      cwd: projectRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', (chunk) => {
      bytes += chunk.length;
      digest.update(chunk);
    });
    child.stderr.on('data', (chunk) => {
      errors.push(chunk);
    });
    child.once('error', rejectPromise);
    child.once('close', (status) => {
      if (status !== 0) {
        rejectPromise(
          new Error(
            `failed to stream installed APK (${String(status)}): ${Buffer.concat(errors).toString('utf8')}`
          )
        );
        return;
      }
      resolvePromise({ bytes, sha256: digest.digest('hex') });
    });
  });
}

async function installedApkIdentity(adb, serial, packageName = applicationId) {
  const packagePathOutput = adbCommand(adb, serial, [
    'shell',
    'pm',
    'path',
    packageName,
  ]).trim();
  const packagePath = packagePathOutput.replace(/^package:/u, '');
  if (
    !packagePath.startsWith('/data/app/') ||
    !packagePath.endsWith('/base.apk')
  ) {
    throw new Error(`unexpected installed APK path: ${packagePathOutput}`);
  }
  return streamInstalledApk(adb, serial, packagePath);
}

function pullAndRemoveDeviceFile(adb, serial, devicePath, localPath) {
  adbCommand(adb, serial, ['pull', devicePath, localPath]);
  adbCommand(adb, serial, ['shell', 'rm', devicePath]);
}

async function runUnicodePasswordInstrumentation(adb, serial, fixture) {
  let diagnostics = '';
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    adbCommand(adb, serial, ['shell', 'am', 'force-stop', applicationId]);
    adbCommand(adb, serial, [
      'shell',
      'am',
      'force-stop',
      unicodeHelperApplicationId,
    ]);
    for (const packageName of maestroDriverApplicationIds) {
      adbCommand(adb, serial, ['shell', 'am', 'force-stop', packageName]);
    }
    adbCommand(adb, serial, ['logcat', '-c']);
    const result = spawnSync(
      adb,
      ['-s', serial, ...buildUnicodeInstrumentationArguments(fixture)],
      {
        cwd: projectRoot,
        encoding: 'utf8',
        maxBuffer: 32 * 1024 * 1024,
      }
    );
    if (result.error !== undefined) throw result.error;
    diagnostics = `${String(result.stdout ?? '')}\n${String(result.stderr ?? '')}`;
    if (result.status === 0 && unicodeInstrumentationPassed(diagnostics)) {
      return { attempts: attempt, diagnostics };
    }
    const transientAccessibilityFailure =
      unicodeInstrumentationRetryable(diagnostics);
    if (!transientAccessibilityFailure || attempt === 3) {
      throw new Error(
        `Unicode-password instrumentation failed for ${fixture.file} (${String(result.status)}):\n${diagnostics}`
      );
    }
    await sleep(2_000);
  }
  throw new Error(
    `Unicode-password instrumentation did not run: ${fixture.file}`
  );
}

export function unicodeInstrumentationPassed(diagnostics) {
  const normalized = diagnostics.replaceAll('\r\n', '\n');
  return (
    finalInstrumentationResultValue(normalized, 'NFV_UNICODE_INPUT') ===
      'PASSED' &&
    finalInstrumentationCode(normalized) === '-1' &&
    !/(?:^|\n)INSTRUMENTATION_RESULT: NFV_UNICODE_INPUT=FAILED(?:\n|$)/u.test(
      normalized
    ) &&
    !/(?:^|\n)INSTRUMENTATION_RESULT: shortMsg=Process crashed(?:\n|$)/u.test(
      normalized
    )
  );
}

export function unicodeInstrumentationRetryable(diagnostics) {
  const normalized = diagnostics.replaceAll('\r\n', '\n');
  return (
    finalInstrumentationResultValue(normalized, 'NFV_UNICODE_INPUT') ===
      'FAILED' &&
    finalInstrumentationResultValue(normalized, 'NFV_UNICODE_FAILURE_KIND') ===
      'accessibility-transport' &&
    finalInstrumentationResultValue(normalized, 'NFV_UNICODE_RETRYABLE') ===
      'true'
  );
}

function finalInstrumentationResultValue(diagnostics, key) {
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const matches = [
    ...diagnostics.matchAll(
      new RegExp(
        `(?:^|\\n)INSTRUMENTATION_RESULT: ${escapedKey}=([^\\r\\n]*)`,
        'gu'
      )
    ),
  ];
  return matches.at(-1)?.[1].trim();
}

function finalInstrumentationCode(diagnostics) {
  const matches = [
    ...diagnostics.matchAll(/(?:^|\n)INSTRUMENTATION_CODE: ([^\r\n]*)/gu),
  ];
  return matches.at(-1)?.[1].trim();
}

async function runUnicodeFixture(adb, serial, fixture, outputDirectory) {
  const startedAt = Date.now();
  const instrumentation = await runUnicodePasswordInstrumentation(
    adb,
    serial,
    fixture
  );
  const unicodeEvidence = parseAndroidUnicodeAccessibilityEvidence(
    instrumentation.diagnostics
  );
  const evidenceStem = fixture.file.replaceAll('.', '-');
  const hierarchyPath = join(outputDirectory, `${evidenceStem}-ui.xml`);
  const inputMethodPath = join(
    outputDirectory,
    `${evidenceStem}-input-method.txt`
  );
  const instrumentationPath = join(
    outputDirectory,
    `${evidenceStem}-instrumentation.txt`
  );
  const logcatPath = join(outputDirectory, `${evidenceStem}-logcat.txt`);
  const rejectionScreenshotPath = join(
    outputDirectory,
    `${evidenceStem}-password-rejected.png`
  );
  const screenshotPath = join(outputDirectory, `${evidenceStem}.png`);

  writeFileSync(instrumentationPath, instrumentation.diagnostics);
  const logcat = adbCommand(adb, serial, ['logcat', '-d', '-v', 'threadtime']);
  writeFileSync(logcatPath, logcat);
  pullAndRemoveDeviceFile(
    adb,
    serial,
    unicodeEvidence.hierarchy,
    hierarchyPath
  );
  pullAndRemoveDeviceFile(
    adb,
    serial,
    unicodeEvidence.passwordScreenshot,
    rejectionScreenshotPath
  );
  pullAndRemoveDeviceFile(
    adb,
    serial,
    unicodeEvidence.renderedScreenshot,
    screenshotPath
  );

  const hierarchy = readFileSync(hierarchyPath, 'utf8');
  const ui = verifyFixtureUi(
    hierarchy,
    fixture,
    true,
    unicodeEvidence.renderedViewportDescription
  );
  const status =
    nodeAttributesByResourceId(hierarchy, 'viewer-status')?.text ?? '';
  const inputMethod = [
    'source=unicode-instrumentation-accessibility-windows',
    'keyboard-window-shown=' + String(unicodeEvidence.keyboardWindowShown),
    '',
  ].join('\n');
  writeFileSync(inputMethodPath, inputMethod);

  const fatalMarkers = [
    ...packageFatalMarkers(logcat, applicationId),
    ...packageFatalMarkers(logcat, unicodeHelperApplicationId),
  ];
  if (fatalMarkers.length > 0) {
    throw new Error(`${fixture.file} produced package-attributed fatal output`);
  }
  if (
    instrumentation.diagnostics.includes(fixture.password) ||
    logcat.includes(fixture.password) ||
    hierarchy.includes(fixture.password)
  ) {
    throw new Error(`${fixture.file} exposed the document password`);
  }
  const screenshotBytes = statSync(screenshotPath).size;
  if (screenshotBytes === 0) {
    throw new Error(`${fixture.file} produced an empty rendered screenshot`);
  }
  const rejectionScreenshotBytes = statSync(rejectionScreenshotPath).size;

  return {
    file: fixture.file,
    format: fixture.format,
    integrity: ui.integrity,
    inputMethodBytes: statSync(inputMethodPath).size,
    inputMethodSha256: sha256(readFileSync(inputMethodPath)),
    instrumentation: {
      accessibility: ANDROID_UNICODE_ACCESSIBILITY,
      attempts: instrumentation.attempts,
      bytes: statSync(instrumentationPath).size,
      milestones: ANDROID_UNICODE_MILESTONES,
      sha256: sha256(readFileSync(instrumentationPath)),
    },
    keyboardInputShown: unicodeEvidence.keyboardWindowShown,
    logcatBytes: statSync(logcatPath).size,
    logcatSha256: sha256(readFileSync(logcatPath)),
    openMilliseconds: Date.now() - startedAt,
    page: ui.page,
    password: {
      accepted: true,
      accessibility: unicodeEvidence.accessibility,
      milestones: unicodeEvidence.milestones,
      rejectedAttemptVerified: true,
      rejectionScreenshotBlockedBySecureWindow: rejectionScreenshotBytes === 0,
      rejectionScreenshotBytes,
      rejectionScreenshotSha256: sha256(readFileSync(rejectionScreenshotPath)),
      transport: 'android-accessibility-action-set-text',
      valueRecorded: false,
    },
    readyStateExpected: fixture.readyText,
    screenshotBytes,
    screenshotSha256: sha256(readFileSync(screenshotPath)),
    status,
    uiBytes: statSync(hierarchyPath).size,
    uiSha256: sha256(readFileSync(hierarchyPath)),
  };
}

async function run() {
  const options = parseArguments(process.argv.slice(2));
  if (!/^[A-Za-z0-9_.:-]+$/u.test(options.serial)) {
    throw new Error('--serial contains unsupported characters');
  }
  if (!isAbsolute(options.apk) || !existsSync(options.apk)) {
    throw new Error('--apk must be an existing absolute file');
  }
  const unicodeScope = options.scope === 'unicode-encrypted-all';
  if (
    unicodeScope &&
    (!isAbsolute(options['helper-apk']) || !existsSync(options['helper-apk']))
  ) {
    throw new Error('--helper-apk must be an existing absolute file');
  }
  const adb = options.adb ?? process.env.ADB_BIN ?? 'adb';
  if (options.adb !== undefined && (!isAbsolute(adb) || !existsSync(adb))) {
    throw new Error('--adb must be an existing absolute executable');
  }
  const outputDirectory = requireSafeOutputDirectory(options['output-dir']);
  const fixtures =
    options.scope === 'ordinary-all'
      ? API24_ORDINARY_FIXTURES
      : options.scope === 'encrypted-all'
        ? API24_ENCRYPTED_FIXTURES
        : unicodeScope
          ? API24_UNICODE_ENCRYPTED_FIXTURES
          : API24_FIXTURES;
  mkdirSync(outputDirectory, { recursive: false });
  const localApk = readFileSync(options.apk);
  const localApkSha256 = sha256(localApk);
  const localHelperApk = unicodeScope
    ? readFileSync(options['helper-apk'])
    : null;
  const localHelperApkSha256 =
    localHelperApk === null ? null : sha256(localHelperApk);

  try {
    const connectedState = adbCommand(adb, options.serial, [
      'get-state',
    ]).trim();
    if (connectedState !== 'device') {
      throw new Error(`Android target is not connected: ${connectedState}`);
    }
    const apiLevel = adbCommand(adb, options.serial, [
      'shell',
      'getprop',
      'ro.build.version.sdk',
    ]).trim();
    if (apiLevel !== '24') {
      throw new Error(`API 24 is required; target reports API ${apiLevel}`);
    }
    const abiList = adbCommand(adb, options.serial, [
      'shell',
      'getprop',
      'ro.product.cpu.abilist',
    ]).trim();
    if (!abiList.split(',').includes('arm64-v8a')) {
      throw new Error(
        `arm64-v8a target is required; target reports ${abiList}`
      );
    }
    if (unicodeScope) {
      const activeUser = adbCommand(adb, options.serial, [
        'shell',
        'am',
        'get-current-user',
      ]).trim();
      if (activeUser !== '0') {
        throw new Error(
          `Android user 0 is required for Unicode instrumentation; target reports ${activeUser}`
        );
      }
    }

    adbCommand(adb, options.serial, ['install', '-r', options.apk]);
    const installedApk = await installedApkIdentity(adb, options.serial);
    if (
      installedApk.sha256 !== localApkSha256 ||
      installedApk.bytes !== localApk.length
    ) {
      throw new Error(
        'installed base APK does not match the local Release APK'
      );
    }
    let installedHelperApk = null;
    if (unicodeScope) {
      adbCommand(adb, options.serial, ['install', '-r', options['helper-apk']]);
      installedHelperApk = await installedApkIdentity(
        adb,
        options.serial,
        unicodeHelperApplicationId
      );
      if (
        installedHelperApk.sha256 !== localHelperApkSha256 ||
        installedHelperApk.bytes !== localHelperApk.length
      ) {
        throw new Error(
          'installed Unicode helper APK does not match the local helper APK'
        );
      }
      adbCommand(adb, options.serial, [
        'shell',
        'pm',
        'clear',
        unicodeHelperApplicationId,
      ]);
    }
    adbCommand(adb, options.serial, ['shell', 'pm', 'clear', applicationId]);

    const fixtureResults = [];
    for (const fixture of fixtures) {
      if (unicodeScope) {
        fixtureResults.push(
          await runUnicodeFixture(adb, options.serial, fixture, outputDirectory)
        );
        continue;
      }
      adbCommand(adb, options.serial, [
        'shell',
        'am',
        'force-stop',
        applicationId,
      ]);
      adbCommand(adb, options.serial, ['logcat', '-c']);
      adbCommand(adb, options.serial, [
        'shell',
        'am',
        'start',
        '-W',
        '-n',
        activity,
      ]);
      const initialHierarchy = await waitForInitialUi(adb, options.serial);
      const input = centerForResource(initialHierarchy, 'source-uri-input');
      const open = centerForResource(initialHierarchy, 'source-open-button');
      adbCommand(adb, options.serial, [
        'shell',
        'input',
        'tap',
        String(input.centerX),
        String(input.centerY),
      ]);
      adbCommand(adb, options.serial, [
        'shell',
        'input',
        'text',
        `fixture://${fixture.file}`,
      ]);

      const startedAt = Date.now();
      adbCommand(adb, options.serial, [
        'shell',
        'input',
        'tap',
        String(open.centerX),
        String(open.centerY),
      ]);
      let passwordEvidence = null;
      if (fixture.password !== undefined) {
        const initialPasswordHierarchy = await waitForPasswordDialog(
          adb,
          options.serial,
          false
        );
        enterPassword(
          adb,
          options.serial,
          initialPasswordHierarchy,
          'definitely-wrong-password'
        );
        const rejectedPasswordHierarchy = await waitForPasswordDialog(
          adb,
          options.serial,
          true
        );
        const evidenceStem = fixture.file.replaceAll('.', '-');
        const rejectionHierarchyPath = join(
          outputDirectory,
          `${evidenceStem}-password-rejected-ui.xml`
        );
        const rejectionScreenshotPath = join(
          outputDirectory,
          `${evidenceStem}-password-rejected.png`
        );
        writeFileSync(rejectionHierarchyPath, rejectedPasswordHierarchy);
        captureScreenshot(
          adb,
          options.serial,
          `/sdcard/nfv-api24-${evidenceStem}-password-rejected.png`,
          rejectionScreenshotPath
        );
        enterPassword(
          adb,
          options.serial,
          rejectedPasswordHierarchy,
          fixture.password
        );
        const rejectionScreenshotBytes = statSync(rejectionScreenshotPath).size;
        passwordEvidence = {
          accepted: true,
          rejectedAttemptVerified: true,
          rejectionScreenshotBlockedBySecureWindow:
            rejectionScreenshotBytes === 0,
          rejectionScreenshotBytes,
          rejectionScreenshotSha256: sha256(
            readFileSync(rejectionScreenshotPath)
          ),
          rejectionUiBytes: statSync(rejectionHierarchyPath).size,
          rejectionUiSha256: sha256(readFileSync(rejectionHierarchyPath)),
          valueRecorded: false,
        };
      }
      const ready = await waitForReady(adb, options.serial, fixture);
      const ui = verifyFixtureUi(ready.hierarchy, fixture);
      let inputMethod;
      try {
        inputMethod = await waitForKeyboardHidden(adb, options.serial);
      } catch {
        throw new Error(`${fixture.file} left the software keyboard visible`);
      }
      const logcat = adbCommand(adb, options.serial, [
        'logcat',
        '-d',
        '-v',
        'threadtime',
      ]);
      const fatalMarkers = packageFatalMarkers(logcat, applicationId);
      if (fatalMarkers.length > 0) {
        throw new Error(
          `${fixture.file} produced package-attributed fatal output`
        );
      }
      if (
        fixture.password !== undefined &&
        (logcat.includes(fixture.password) ||
          ready.hierarchy.includes(fixture.password))
      ) {
        throw new Error(`${fixture.file} exposed the document password`);
      }

      const evidenceStem = fixture.file.replaceAll('.', '-');
      const hierarchyPath = join(outputDirectory, `${evidenceStem}-ui.xml`);
      const inputMethodPath = join(
        outputDirectory,
        `${evidenceStem}-input-method.txt`
      );
      const logcatPath = join(outputDirectory, `${evidenceStem}-logcat.txt`);
      const screenshotDevicePath = `/sdcard/nfv-api24-${evidenceStem}.png`;
      const screenshotPath = join(outputDirectory, `${evidenceStem}.png`);
      writeFileSync(hierarchyPath, ready.hierarchy);
      writeFileSync(inputMethodPath, inputMethod);
      writeFileSync(logcatPath, logcat);
      captureScreenshot(
        adb,
        options.serial,
        screenshotDevicePath,
        screenshotPath
      );

      fixtureResults.push({
        file: fixture.file,
        format: fixture.format,
        integrity: ui.integrity,
        inputMethodBytes: statSync(inputMethodPath).size,
        inputMethodSha256: sha256(readFileSync(inputMethodPath)),
        keyboardInputShown: false,
        logcatBytes: statSync(logcatPath).size,
        logcatSha256: sha256(readFileSync(logcatPath)),
        openMilliseconds: Date.now() - startedAt,
        page: ui.page,
        password: passwordEvidence,
        screenshotBytes: statSync(screenshotPath).size,
        screenshotSha256: sha256(readFileSync(screenshotPath)),
        status: ready.status,
        uiBytes: statSync(hierarchyPath).size,
        uiSha256: sha256(readFileSync(hierarchyPath)),
      });
    }

    const evidence = {
      apiLevel,
      applicationId,
      architecture: abiList,
      buildFingerprint: adbCommand(adb, options.serial, [
        'shell',
        'getprop',
        'ro.build.fingerprint',
      ]).trim(),
      fixtures: fixtureResults,
      generatedAt: new Date().toISOString(),
      installedApkBytes: installedApk.bytes,
      installedApkSha256: installedApk.sha256,
      localApkBytes: localApk.length,
      localApkSha256,
      ...(installedHelperApk === null
        ? {}
        : {
            installedHelperApkBytes: installedHelperApk.bytes,
            installedHelperApkSha256: installedHelperApk.sha256,
            localHelperApkBytes: localHelperApk.length,
            localHelperApkSha256,
            unicodeHelperApplicationId,
            unicodeInstrumentation,
          }),
      passed: true,
      scope: options.scope,
      serial: options.serial,
    };
    writeFileSync(
      join(outputDirectory, 'manifest.json'),
      `${JSON.stringify(evidence, null, 2)}\n`
    );
    process.stdout.write(
      `PASS: ${String(fixtureResults.length)} API 24 ${options.scope} fixtures against ${localApkSha256}\n`
    );
  } catch (error) {
    writeFileSync(
      join(outputDirectory, 'failure.txt'),
      `${error instanceof Error ? error.stack : String(error)}\n`
    );
    throw error;
  }
}

const invokedPath =
  process.argv[1] === undefined
    ? ''
    : pathToFileURL(resolve(process.argv[1])).href;
if (invokedPath === import.meta.url) {
  await run();
}
