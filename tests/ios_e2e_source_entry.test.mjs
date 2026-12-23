import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const uiTestSource = readFileSync(
  new URL(
    '../example/ios/NitroFileViewerExampleUITests/OfficeDocumentRenderingUITests.swift',
    import.meta.url
  ),
  'utf8'
);

const mainFixtureNames = [
  'delimited.csv',
  'delimited.tsv',
  'document-capabilities.pdf',
  'document-password-aes256.pdf',
  'document-password-restricted-aes256.pdf',
  'document-password.doc',
  'document-password.docx',
  'document-password.odt',
  'document-unicode-password.doc',
  'document-unicode-password.docx',
  'document-unicode-password.odt',
  'document.doc',
  'document.docx',
  'document.odt',
  'document.pdf',
  'document.rtf',
  'markdown.md',
  'plain-text.txt',
  'presentation-hidden.pptx',
  'presentation-password.odp',
  'presentation-password.ppsx',
  'presentation-password.pptx',
  'presentation-unicode-password.odp',
  'presentation-unicode-password.ppsx',
  'presentation-unicode-password.pptx',
  'presentation.odp',
  'presentation.pps',
  'presentation.ppsx',
  'presentation.ppt',
  'presentation.pptx',
  'spreadsheet-hidden.xlsx',
  'spreadsheet-password.ods',
  'spreadsheet-password.xls',
  'spreadsheet-password.xlsx',
  'spreadsheet-unicode-password.ods',
  'spreadsheet-unicode-password.xls',
  'spreadsheet-unicode-password.xlsx',
  'spreadsheet.ods',
  'spreadsheet.xls',
  'spreadsheet.xlsx',
];

function uniqueMatch(source, pattern, label) {
  const flags = pattern.flags.includes('g')
    ? pattern.flags
    : `${pattern.flags}g`;
  const matches = [...source.matchAll(new RegExp(pattern.source, flags))];
  assert.equal(matches.length, 1, `expected exactly one ${label}`);
  return matches[0];
}

function matchingBrace(source, openingBrace, label) {
  let depth = 0;
  let blockCommentDepth = 0;
  let inLineComment = false;
  let inString = false;
  let escaped = false;

  for (let index = openingBrace; index < source.length; index += 1) {
    const character = source[index];
    const next = source[index + 1];

    if (inLineComment) {
      if (character === '\n') inLineComment = false;
      continue;
    }
    if (blockCommentDepth > 0) {
      if (character === '/' && next === '*') {
        blockCommentDepth += 1;
        index += 1;
      } else if (character === '*' && next === '/') {
        blockCommentDepth -= 1;
        index += 1;
      }
      continue;
    }
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (character === '\\') {
        escaped = true;
      } else if (character === '"') {
        inString = false;
      }
      continue;
    }
    if (character === '/' && next === '/') {
      inLineComment = true;
      index += 1;
      continue;
    }
    if (character === '/' && next === '*') {
      blockCommentDepth = 1;
      index += 1;
      continue;
    }
    if (character === '"') {
      inString = true;
      continue;
    }
    if (character === '{') {
      depth += 1;
    } else if (character === '}') {
      depth -= 1;
      if (depth === 0) return index;
    }
  }

  assert.fail(`unterminated ${label}`);
}

function declaration(source, pattern, label) {
  const match = uniqueMatch(source, pattern, label);
  const start = match.index;
  const openingBrace = source.indexOf('{', start);
  assert.notEqual(openingBrace, -1, `missing opening brace for ${label}`);
  return source.slice(start, matchingBrace(source, openingBrace, label) + 1);
}

function stringLiterals(source) {
  return [...source.matchAll(/"([^"\\]*(?:\\.[^"\\]*)*)"/gu)].map(
    (match) => match[1]
  );
}

function stringArrayArgument(source, name) {
  const match = source.match(new RegExp(`${name}:\\s*\\[([^\\]]*)\\]`, 'u'));
  assert.ok(match, `missing ${name} array`);
  return stringLiterals(match[1]);
}

const fieldKind = declaration(
  uiTestSource,
  /private enum FixtureField\s*\{/u,
  'fixture field kind'
);

const deliveryFunction = declaration(
  uiTestSource,
  /private func deliverExactFixtureText\(\s*_ expected: String,\s*for field: FixtureField,\s*read: \(\) -> String,\s*clear: \(Int\) -> Void,\s*type: \(String\) -> Void,\s*wait: \(String\) -> Bool,\s*reportMismatch: \(Int, String\) -> Void\s*\) -> Bool\s*\{/u,
  'deliverExactFixtureText function'
);

test('hidden worksheet completion follows the two bodies and same-app return', () => {
  const flow = declaration(
    uiTestSource,
    /func testHiddenWorksheetFixture\(\) throws/u,
    'hidden worksheet test'
  );
  const completed = uniqueMatch(
    flow,
    /markFixtureCompleted\("spreadsheet-hidden\.xlsx"\)/u,
    'hidden fixture completion'
  );
  assert.equal(
    flow.slice(completed.index + completed[0].length).trim(),
    '}',
    'completion must be the last action'
  );
  const ordered = [
    'let worksheetTabs = app.collectionViews["Worksheets"].cells',
    'let summaryTab = worksheetTabs["Summary, worksheet 1 of 1"]',
    'XCTAssertTrue(summaryTab.waitForExistence(timeout: 15))',
    'XCTAssertEqual(worksheetTabs.count, 1)',
    'try verifyBody("Nitro File Viewer spreadsheet fixture", visit: "summary-first")',
    'try navigate("worksheet-second-button", to: "Data 2026", direction: .left)',
    'try verifyBody("Date", visit: "data-hidden")',
    'try navigate("worksheet-first-button", to: "Summary", direction: .right)',
    'try verifyBody("Nitro File Viewer spreadsheet fixture", visit: "summary-return")',
    'XCTAssertTrue(summaryTab.isSelected)',
  ];
  let tail = flow.slice(0, completed.index);
  for (const step of ordered) {
    const at = tail.indexOf(step);
    assert.notEqual(at, -1, step);
    tail = tail.slice(at + step.length);
  }
  assert.match(flow, /cell-a1-button/u);
  assert.ok(flow.includes('try requireStatus("A1: \\(value)")'));
  assert.match(flow, /XCTAttachment\(screenshot: viewport\.screenshot\(\)\)/u);
  assert.ok(flow.includes('image.lifetime = .keepAlways'));
  assert.ok(
    flow.includes(
      'app.state != .runningForeground || renderFailure.exists || (match.exists && viewport.exists)'
    ),
    'a worksheet label can arrive before the first tile marks its viewport rendered'
  );
  assert.ok(
    flow.includes(
      'app.state == .runningForeground && viewport.exists && !renderFailure.exists'
    )
  );
  assert.match(
    flow,
    /try requireLiveViewport\(\)\s+try XCTUnwrap\(button\.isHittable && button\.isEnabled/u
  );
  assert.doesNotMatch(flow, /app\.(?:launch|activate)\(\)/u);
});

test('fixture URI delivery has bounded, fail-closed source semantics', () => {
  assert.match(
    deliveryFunction,
    /guard !expected\.isEmpty, expected\.utf16\.count <= 256,\s*field != \.uri \|\| expected\.hasPrefix\("fixture:\/\/"\) else/u
  );
  assert.match(deliveryFunction, /for attempt in 1\.\.\.3/u);
  assert.match(deliveryFunction, /guard current\.utf16\.count <= 512 else/u);
  assert.match(
    deliveryFunction,
    /clear\(current\.utf16\.count \+ expected\.utf16\.count\)/u
  );
  assert.match(deliveryFunction, /guard wait\(""\) && read\(\)\.isEmpty else/u);
  assert.match(deliveryFunction, /type\(expected\)/u);
  assert.match(
    deliveryFunction,
    /if wait\(expected\) && read\(\) == expected \{ return true \}/u
  );
  assert.equal(
    [...deliveryFunction.matchAll(/^\s+reportMismatch\(/gmu)].length,
    3,
    'all oversized-input, failed-clear, and retry mismatch reports must remain'
  );
});

test('all four fixture entry points verify the complete URI before Open', () => {
  const entryPoints = [
    ['replacement', /func testRepeatedSourceReplacementAndClose\s*\(/u],
    ['assertWordDocument', /private func assertWordDocument\s*\(/u],
    ['assertFixture', /private func assertFixture\s*\(/u],
    ['openFixture', /private func openFixture\s*\(/u],
  ];

  for (const [name, pattern] of entryPoints) {
    const body = declaration(uiTestSource, pattern, `${name} entry point`);
    const verification = body.search(
      /try enterVerifiedFixtureText\(\s*\.uri,/u
    );
    const open = body.indexOf('app.buttons["source-open-button"].tap()');
    assert.notEqual(verification, -1, `${name} must verify its fixture URI`);
    assert.notEqual(open, -1, `${name} must contain its Open action`);
    assert.ok(verification < open, `${name} must verify before Open`);
    assert.doesNotMatch(body, /sourceInput\.typeText\s*\(/u);
  }

  assert.doesNotMatch(uiTestSource, /\.typeText\s*\(\s*"fixture:\/\//u);
});

test('the XCTest adapter retains one focus, mismatch evidence, and a throwing failure', () => {
  const adapter = declaration(
    uiTestSource,
    /private func enterVerifiedFixtureText\s*\(/u,
    'enterVerifiedFixtureText adapter'
  );

  assert.equal([...adapter.matchAll(/field\.tap\(\)/gu)].length, 1);
  assert.match(adapter, /deliverExactFixtureText\(\s*expected,\s*for: kind,/u);
  assert.match(adapter, /attachment\.lifetime = \.keepAlways/u);
  assert.match(adapter, /guard delivered else/u);
  assert.match(adapter, /throw FixtureEntryFailure\.mismatch/u);
});

test('search confirms exact input before either Find action', () => {
  const calls = uiTestSource.split(
    'try enterVerifiedFixtureText(.search, query,'
  );
  assert.equal(calls.length, 3);
  for (const after of calls.slice(1)) {
    assert.match(
      after,
      /^[^\n]+\n\s+let (?:find|findButton) = app\.buttons\["search-find-button"\]/u
    );
  }
});

test('typed and pasted retry input must arrive before the test submits it', () => {
  const entry = declaration(
    uiTestSource,
    /private func enterPassword\s*\(/u,
    'secure input adapter'
  );
  const wait = declaration(
    entry,
    /func waitForSecureLength\s*\(/u,
    'secure input wait'
  );
  assert.match(
    wait,
    /app\.state == \.runningForeground, field\.exists, field\.isHittable/u
  );
  assert.match(
    wait,
    /guard let value = field\.value else \{ return expected == 0 \}/u
  );
  assert.match(wait, /\(value as\? String\)\?\.count == expected/u);
  assert.match(
    wait,
    /XCTWaiter\.wait\(for: \[ready\], timeout: 5\) == \.completed/u
  );

  let remaining = entry;
  for (const step of [
    'guard waitForSecureLength(0) else',
    'XCUIDevice.shared.press(.home)',
    'XCTFail(',
    'throw FixtureEntryFailure.mismatch',
    'field.tap()',
    'field.typeText(password)',
    'guard waitForSecureLength(password.utf16.count) else',
    'throw FixtureEntryFailure.mismatch',
    'return',
    'field.press(forDuration: 1.0)',
    'let pasteFrame = paste.frame',
    '.withOffset(CGVector(dx: pasteFrame.midX, dy: pasteFrame.midY))',
    '.tap()',
    'allowPaste.tap()',
    'let pasteCompleted = waitForSecureLength(password.utf16.count)',
    'XCUIDevice.shared.press(.home)',
    'app.state != .runningForeground',
    'app.activate()',
    'XCTAssertTrue(\n    pasteCompleted,',
    'field.waitForExistence(timeout: 5)',
    'XCTAssertTrue(\n    waitForSecureLength(password.utf16.count),',
    'XCTAssertEqual(\n    (field.value as? String)?.count,\n    password.utf16.count,',
  ]) {
    const offset = remaining.indexOf(step);
    assert.notEqual(
      offset,
      -1,
      `missing or misplaced secure input step: ${step}`
    );
    remaining = remaining.slice(offset + step.length);
  }
  assert.equal(
    [
      ...uiTestSource.matchAll(
        /try enterPassword\([^\n]+\n\s*retryAlert\.buttons\["Open"\]\.tap\(\)/gu
      ),
    ].length,
    2
  );
  assert.equal([...entry.matchAll(/field\.press\(/gu)].length, 1);
  assert.equal([...entry.matchAll(/\.withOffset\(/gu)].length, 1);
  assert.doesNotMatch(
    entry,
    /\.delete\b|\.doubleTap\(|\.typeText\(String|UIPasteboard/u
  );
});

test('the focused Unicode presentation class stays limited to PPSX and ODP', () => {
  const focusedClass = declaration(
    uiTestSource,
    /^final class UnicodePresentationRecoveryUITests: OfficeFormatMatrixUITests\s*\{/mu,
    'UnicodePresentationRecoveryUITests class'
  );
  const expectedNames = declaration(
    focusedClass,
    /override class var expectedFixtureNames: Set<String>\s*\{/u,
    'focused expectedFixtureNames property'
  );
  const focusedTest = declaration(
    focusedClass,
    /override func testEncryptedPresentationFormats\s*\(\) throws\s*\{/u,
    'focused encrypted-presentation test'
  );

  assert.deepEqual(stringLiterals(expectedNames).sort(), [
    'presentation-unicode-password.odp',
    'presentation-unicode-password.ppsx',
  ]);
  assert.deepEqual(stringArrayArgument(focusedTest, 'stems'), [
    'presentation-unicode-password',
  ]);
  assert.deepEqual(stringArrayArgument(focusedTest, 'extensions'), [
    'ppsx',
    'odp',
  ]);
  assert.match(focusedTest, /family: \.presentation/u);
  assert.deepEqual(
    [
      ...focusedClass.matchAll(/^\s*(?:override\s+)?func\s+(test\w+)\s*\(/gmu),
    ].map((match) => match[1]),
    ['testEncryptedPresentationFormats']
  );
});

test('the full format matrix retains its exact 40-fixture manifest', () => {
  const matrixClass = declaration(
    uiTestSource,
    /^class OfficeFormatMatrixUITests: XCTestCase\s*\{/mu,
    'OfficeFormatMatrixUITests class'
  );
  const expectedNames = declaration(
    matrixClass,
    /class var expectedFixtureNames: Set<String>\s*\{/u,
    'full-matrix expectedFixtureNames property'
  );
  const actual = stringLiterals(expectedNames).sort();

  assert.equal(mainFixtureNames.length, 40);
  assert.equal(new Set(actual).size, 40);
  assert.deepEqual(actual, [...mainFixtureNames].sort());
});

test(
  'the extracted Swift delivery function passes bounded behavioral cases',
  { skip: process.platform !== 'darwin' },
  (t) => {
    const root = mkdtempSync(join(tmpdir(), 'nfv-ios-source-entry-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const moduleCache = join(root, 'module-cache');
    const runtimeTemp = join(root, 'runtime-tmp');
    const probeSource = join(root, 'FixtureURIProbe.swift');
    const probeBinary = join(root, 'fixture-uri-probe');
    mkdirSync(moduleCache);
    mkdirSync(runtimeTemp);

    writeFileSync(
      probeSource,
      `import Foundation\n\n${fieldKind}\n\n${deliveryFunction}\n\n${String.raw`
private func check(
  _ condition: @autoclosure () -> Bool,
  _ message: String
) {
  if !condition() { fatalError(message) }
}

private final class FieldHarness {
  var value: String
  var clearCalls: [Int] = []
  var typeCalls: [String] = []
  var waitCalls: [String] = []
  var mismatches: [(attempt: Int, actual: String)] = []
  var clearSucceeds = true
  var firstDelivery: String?
  var typeReplacement: String?
  var waitOverride: Bool?

  init(_ value: String) {
    self.value = value
  }

  func deliver(_ expected: String, for field: FixtureField = .uri) -> Bool {
    deliverExactFixtureText(
      expected,
      for: field,
      read: { self.value },
      clear: { count in
        self.clearCalls.append(count)
        if self.clearSucceeds { self.value = "" }
      },
      type: { text in
        self.typeCalls.append(text)
        self.value = self.firstDelivery ?? self.typeReplacement ?? (self.value + text)
        self.firstDelivery = nil
      },
      wait: { candidate in
        self.waitCalls.append(candidate)
        if let waitOverride = self.waitOverride { return waitOverride }
        return self.value == candidate
      },
      reportMismatch: { attempt, actual in
        self.mismatches.append((attempt, actual))
      }
    )
  }
}

@main
private enum FixtureURIProbe {
  static func main() {
    let expected = "fixture://presentation-🔐.odp"

    do {
      let field = FieldHarness("")
      check(field.deliver(expected), "an empty field should accept the exact URI")
      check(field.clearCalls.isEmpty, "an empty field must not be cleared")
      check(field.typeCalls == [expected], "the expected URI must be bulk typed once")
    }

    do {
      let field = FieldHarness(expected)
      check(field.deliver(expected), "an already exact field should pass")
      check(field.clearCalls.isEmpty, "an exact field must not be cleared")
      check(field.typeCalls.isEmpty, "an exact field must not be typed again")
    }

    do {
      let actual = expected + "a"
      let field = FieldHarness(actual)
      check(field.deliver(expected), "a trailing character should be corrected")
      check(
        field.clearCalls == [actual.utf16.count + expected.utf16.count],
        "clear must use UTF-16 lengths"
      )
      check(field.typeCalls == [expected], "the corrected URI must be bulk typed")
    }

    do {
      let actual = String(expected.dropLast())
      let field = FieldHarness(actual)
      check(field.deliver(expected), "a truncated URI should be corrected")
      check(
        field.clearCalls == [actual.utf16.count + expected.utf16.count],
        "truncated input must use UTF-16 clear lengths"
      )
      check(field.typeCalls == [expected], "the complete URI must replace truncation")
    }

    do {
      let field = FieldHarness("")
      field.typeReplacement = "fixture://persistently-wrong"
      check(!field.deliver(expected), "persistent corruption must fail closed")
      check(field.typeCalls.count == 3, "delivery must stop after three attempts")
      check(
        field.mismatches.map { $0.attempt } == [1, 2, 3],
        "every failed attempt must retain a mismatch callback"
      )
    }

    do {
      let field = FieldHarness(expected + "a")
      field.clearSucceeds = false
      field.waitOverride = true
      check(!field.deliver(expected), "a lying clear wait must fail closed")
      check(field.clearCalls.count == 3, "clear may be attempted at most three times")
      check(field.typeCalls.isEmpty, "typing must wait for a confirmed empty field")
    }

    do {
      let field = FieldHarness("")
      field.typeReplacement = "fixture://wrong-after-type"
      field.waitOverride = true
      check(!field.deliver(expected), "a lying expected-value wait must be rejected")
      check(field.typeCalls.count == 3, "a lying wait must not exceed three attempts")
      check(field.value != expected, "the final read must remain independently wrong")
    }

    do {
      let field = FieldHarness("fixture://document.docx")
      let target = "fixture://spreadsheet.xlsx"
      field.firstDelivery = "fixture//spreadsheet.xlsx:"
      check(field.deliver(target), "repair the misplaced colon before opening")
      check(field.clearCalls.count == 2, "clear the old path and the reordered value")
      check(field.typeCalls == [target] + target.map { String($0) }, "pace the repair")
      check(field.value == target, "accept only the complete original target")
    }

    do {
      let field = FieldHarness("Alph ")
      check(field.deliver("Alpha", for: .search), "a partial search must be cleared")
      check(field.typeCalls == ["A", "l", "p", "h", "a"], "pace search input after clearing")
      check(field.waitCalls == ["", "Alpha"], "verify both empty and exact states")
    }

    do {
      let field = FieldHarness("")
      field.typeReplacement = "Alpha "
      check(!field.deliver("Alpha", for: .search), "an extra space must fail the search")
      check(field.typeCalls == ["A", "A", "A"], "stop each attempt on a wrong prefix")
      check(field.clearCalls.count == 2, "clear the partial entry before each repair")
    }

    do {
      let invalidPrefix = FieldHarness("")
      check(!invalidPrefix.deliver("https://example.invalid"), "invalid prefixes must fail")
      check(invalidPrefix.typeCalls.isEmpty, "invalid prefixes must never be typed")
      check(invalidPrefix.waitCalls.isEmpty, "invalid prefixes must never be waited on")

      let oversizedExpected = "fixture://" + String(repeating: "🔐", count: 124)
      check(oversizedExpected.utf16.count > 256, "expected-size fixture is invalid")
      let oversized = FieldHarness("")
      check(!oversized.deliver(oversizedExpected), "oversized expected URIs must fail")
      check(oversized.typeCalls.isEmpty, "oversized expected URIs must never be typed")
    }

    do {
      let actual = String(repeating: "🔐", count: 257)
      check(actual.utf16.count > 512, "actual-size fixture is invalid")
      let field = FieldHarness(actual)
      check(!field.deliver(expected), "oversized actual values must fail closed")
      check(field.clearCalls.isEmpty, "oversized actual values must not be cleared")
      check(field.typeCalls.isEmpty, "oversized actual values must not be typed over")
      check(
        field.mismatches.count == 1 && field.mismatches[0].actual == actual,
        "oversized actual values must retain mismatch evidence"
      )
    }

    print("PASS")
  }
}
`}\n`,
      { encoding: 'utf8', flag: 'wx' }
    );

    const environment = {
      PATH: '/usr/bin:/bin',
      TMPDIR: runtimeTemp,
      ...(process.env.DEVELOPER_DIR
        ? { DEVELOPER_DIR: process.env.DEVELOPER_DIR }
        : {}),
    };
    const compile = spawnSync(
      'xcrun',
      [
        '--sdk',
        'macosx',
        'swiftc',
        '-swift-version',
        '5',
        '-module-cache-path',
        moduleCache,
        '-parse-as-library',
        probeSource,
        '-o',
        probeBinary,
      ],
      {
        cwd: root,
        encoding: 'utf8',
        env: environment,
        killSignal: 'SIGKILL',
        maxBuffer: 4 * 1024 * 1024,
        timeout: 15_000,
      }
    );
    assert.ifError(compile.error);
    assert.equal(compile.signal, null, compile.stderr);
    assert.equal(compile.status, 0, compile.stderr);

    const run = spawnSync(probeBinary, [], {
      cwd: root,
      encoding: 'utf8',
      env: environment,
      killSignal: 'SIGKILL',
      maxBuffer: 1024 * 1024,
      timeout: 5_000,
    });
    assert.ifError(run.error);
    assert.equal(run.signal, null, run.stderr);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, 'PASS\n');
  }
);
