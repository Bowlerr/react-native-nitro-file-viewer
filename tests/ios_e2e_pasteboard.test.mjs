import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const appDelegate = readFileSync(
  new URL(
    '../example/ios/NitroFileViewerExample/AppDelegate.swift',
    import.meta.url
  ),
  'utf8'
);

test('physical-device E2E password seeding never reads the pasteboard at launch', () => {
  const seedFunction = appDelegate.match(
    /private func seedE2EPasswordPasteboardIfRequested\(\) \{[\s\S]*?\n  \}/
  )?.[0];

  assert.ok(seedFunction, 'expected the E2E pasteboard seed function');
  assert.match(seedFunction, /UIPasteboard\.general\.string = password/);
  assert.doesNotMatch(seedFunction, /\.items\b(?!\s*=)/);
  assert.doesNotMatch(appDelegate, /e2eOriginalPasteboardItems/);
});

test('physical-device E2E passwords are cleared when the app backgrounds', () => {
  assert.match(
    appDelegate,
    /func applicationDidEnterBackground[\s\S]*?clearE2EPasswordPasteboardIfNeeded\(\)/
  );
  assert.match(
    appDelegate,
    /private func clearE2EPasswordPasteboardIfNeeded\(\)[\s\S]*?UIPasteboard\.general\.items = \[\]/
  );
});
