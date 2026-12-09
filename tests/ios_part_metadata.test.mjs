import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = mkdtempSync(
  join(process.env.NFV_PART_EVIDENCE_DIR || tmpdir(), 'nfv-parts-')
);
const cache = process.env.NFV_PART_CACHE_DIR || out;
test('worksheet callbacks dequeue exactly once and use an inert registered stale cell', () => {
  const source = readFileSync(
    join(root, 'ios/NitroLibreOfficeSpreadsheetView.swift'),
    'utf8'
  );
  const start = source.indexOf('    cellForItemAt indexPath: IndexPath');
  const end = source.indexOf('\n  func collectionView(', start);
  const callback = source.slice(start, end);
  assert.ok(start > 0 && end > start);
  assert.equal(callback.match(/dequeueReusableCell\(/gu)?.length, 1);
  assert.doesNotMatch(callback, /UICollectionViewCell\(frame:/u);
  assert.match(
    source,
    /UICollectionViewCell.self,\s+forCellWithReuseIdentifier: Self.blankCellReuseIdentifier/u
  );
  assert.match(callback, /Self.blankCellReuseIdentifier/u);
  assert.match(callback, /cell.accessibilityLabel = nil/u);
  assert.match(callback, /cell.accessibilityElementsHidden = true/u);
  assert.match(callback, /worksheetCell.isHidden = false/u);
  assert.match(callback, /worksheetCell.contentView.isHidden = false/u);
  assert.match(callback, /worksheetCell.isAccessibilityElement = true/u);
  assert.match(callback, /worksheetCell.accessibilityElementsHidden = false/u);
  assert.match(callback, /worksheetCell.update\(/u);
});
function run(tool, args, timeout = 45000) {
  const result = spawnSync(tool, args, {
    encoding: 'utf8',
    timeout,
    maxBuffer: 1048576,
  });
  assert.ifError(result.error);
  console.log(result.stdout.trim());
  assert.equal(result.status, 0, result.stderr || result.stdout);
}

test('actual Swift metadata cache, retry, known-name and hidden navigation policy', () => {
  const binary = join(out, 'metadata');
  run('/usr/bin/xcrun', [
    '--sdk',
    'macosx',
    'swiftc',
    '-swift-version',
    '5',
    '-module-cache-path',
    join(cache, 'swift-cache'),
    join(root, 'ios/NitroLibreOfficePartMetadata.swift'),
    join(root, 'ios/tests/libreoffice_part_metadata.swift'),
    '-o',
    binary,
  ]);
  run(binary, [], 10000);
});

test('actual C++ parser requires worksheet visibility and retains non-sheet ABI/fallback', () => {
  const binary = join(out, 'part-info');
  run('/usr/bin/xcrun', [
    '--sdk',
    'macosx',
    'clang++',
    '-std=c++20',
    '-O0',
    '-I',
    join(root, 'cpp/libreoffice'),
    join(root, 'cpp/libreoffice/NitroLibreOfficeKitParsing.cpp'),
    join(root, 'tests/libreoffice_part_metadata_test.cpp'),
    '-lz',
    '-o',
    binary,
  ]);
  run(binary, [], 10000);
});

test('provider publishes actual names before events, keeps indexed navigation and guards stale sessions', () => {
  const provider = readFileSync(
    join(root, 'ios/NitroLibreOfficeRendererProvider.swift'),
    'utf8'
  );
  const bridge = readFileSync(
    join(root, 'cpp/libreoffice/NitroLibreOfficeKitBridge.cpp'),
    'utf8'
  );
  assert.doesNotMatch(provider, /info\?\.isVisible \?\? true/u);
  assert.match(provider, /worksheetNames\[part\] \?\? ""/u);
  assert.match(
    provider,
    /self\.publishPartMetadata\(snapshot\)\s+self\.emitPartChange\(self\.tiledView\.currentPart\)/u
  );
  assert.match(
    provider,
    /resolveLibreOfficeWorksheetTarget\(indexOrName, names: snapshot.names\)/u
  );
  assert.match(provider, /guard \(0\.\.<partCount\)\.contains\(index\)/u);
  assert.match(
    provider,
    /guard let self, self\.documentOperations\.isCurrentPartTransition\(generation\)/u
  );
  // Closure is folded into the coordinator: close cancels tiles, and a
  // cancelled coordinator rejects every part-transition generation.
  assert.match(provider, /closed = true\s+documentOperations\.cancelTiles\(\)/u);
  assert.match(
    readFileSync(
      join(root, 'ios/NitroLibreOfficeTiledDocumentView.swift'),
      'utf8'
    ),
    /func isCurrentPartTransition\(_ generation: Int\) -> Bool \{\s+guard isLoadCurrent\(\) else \{ return false \}[\s\S]{0,120}return !tilesCancelled && partTransition == generation/u
  );
  assert.match(provider, /executeDocumentOperation \{ \[weak self\] in/u);
  assert.match(
    bridge,
    /const bool worksheet = requireWorksheetVisibility &&\s+impl_->cachedInfo.kind == DocumentKind::spreadsheet/u
  );
  assert.match(bridge, /return partInfo\(part, output, false\)/u);
  assert.match(bridge, /if \(rawInfo == nullptr\) \{\s+return worksheet/u);
  assert.match(
    bridge,
    /parsePartInfo\(std::string_view\(rawInfo, length\), worksheet\)/u
  );
  const c = readFileSync(
    join(root, 'cpp/libreoffice/NitroLibreOfficeKitC.cpp'),
    'utf8'
  );
  const objc = readFileSync(
    join(root, 'ios/NitroLibreOfficeKitAdapter.mm'),
    'utf8'
  );
  const jni = readFileSync(
    join(root, 'cpp/libreoffice/NitroLibreOfficeKitJni.cpp'),
    'utf8'
  );
  assert.match(c, /return readPartInfo\(document, part, info, error, false\)/u);
  assert.match(c, /return readPartInfo\(document, part, info, error, true\)/u);
  assert.match(
    objc,
    /nfv_lok_document_get_part_info_for_worksheet_navigation\(/u
  );
  assert.match(jni, /if \(nfv_lok_document_get_part_info\(/u);
  assert.doesNotMatch(
    jni,
    /nfv_lok_document_get_part_info_for_worksheet_navigation/u
  );
});
