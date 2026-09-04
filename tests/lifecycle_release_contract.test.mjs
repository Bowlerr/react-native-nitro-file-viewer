import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('desktop engine integration requires fifty cycles per renderer family', async () => {
  const source = await readFile(
    new URL(
      '../tests/libreoffice_bridge_integration_test.cpp',
      import.meta.url
    ),
    'utf8'
  );

  assert.match(source, /constexpr int kCyclesPerFamily = 50;/);
  assert.match(source, /for \(const auto& fixture : cycleFixtures\)/);
  assert.match(source, /cycle < kCyclesPerFamily/);
  assert.match(source, /result\.document\.reset\(\);/);
  assert.match(source, /alarm\(600\);/);
  assert.match(source, /scope != nullptr/u);
  assert.match(source, /"external-encrypted-ppt"/u);
  assert.match(source, /requireExternalEncryptedPresentations\(/u);
  assert.match(source, /verified == 6U/u);
});
