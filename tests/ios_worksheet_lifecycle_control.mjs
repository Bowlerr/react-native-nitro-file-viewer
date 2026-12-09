import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
const source = readFileSync(
  process.argv[2] || join(root, 'ios/NitroLibreOfficeSpreadsheetView.swift'),
  'utf8'
);
const mode = process.argv[3] || 'after';
const scratch = mkdtempSync(
  join(process.env.NFV_PART_EVIDENCE_DIR || tmpdir(), 'nfv-sheet-life-')
);
function block(signature) {
  const start = source.indexOf(signature);
  assert.ok(start >= 0, signature);
  const open = source.indexOf('{', start);
  let depth = 1,
    end = open + 1;
  while (depth && end < source.length) {
    if (source[end] === '{') depth++;
    if (source[end] === '}') depth--;
    end++;
  }
  assert.equal(depth, 0);
  return source.slice(start, end).replace(/^  private /u, '  ');
}
const geometry = [
  '  static func rowHeight(',
  '  struct Frames:',
  '  static func frames(',
]
  .map(block)
  .join('\n');
const methods = [
  '  override func layoutSubviews()',
  '  private func suspendTabs()',
  '  private func updateDocumentMenuFallback(',
  '  func contextMenuInteraction(',
  '  private func worksheetMenuElements(',
  '  private func updatePickerAccessibilityValue()',
  '  func setParts(',
  '  func setSelectedPart(',
  '  private func position(',
  '  func close()',
  '  func collectionView(_: UICollectionView, didSelectItemAt',
]
  .map(block)
  .join('\n');
const rootStart = source.indexOf('    worksheetPickerButton.menu = UIMenu(');
const rootEnd = source.indexOf(
  '    updatePickerAccessibilityValue()',
  rootStart
);
assert.ok(rootStart > 0 && rootEnd > rootStart);
const installRoot = source.slice(rootStart, rootEnd);
const mocks = readFileSync(
  join(root, 'ios/tests/worksheet_lifecycle_mocks.swift'),
  'utf8'
);
const program = readFileSync(
  join(root, 'ios/tests/worksheet_lifecycle_assertions.swift'),
  'utf8'
);
const generated =
  mocks +
  '\n' +
  'enum NitroLibreOfficeWorksheetTabLayout { typealias Fonts = (normal: Font, selected: Font); static let verticalInset: CGFloat = 6; static let sectionInset: CGFloat = 4; static let pickerSide: CGFloat = 40; static func fonts(compatibleWith: UITraitCollection) -> Fonts { (Font(), Font()) }\n' +
  geometry +
  '\n}\n' +
  'final class Probe: UIView { var closed = false; var isCurrent: Bool { !closed }; var parts: [NitroLibreOfficePartDescriptor] = []; var selectedPart = 0; var partNames: [Int:String] = [:]; var onWorksheetSelected: ((Int)->Void)?; var tiledView = UIView(); var collectionView = UICollectionView(); var worksheetPickerButton = UIButton(); var tabFonts = (normal:Font(),selected:Font()); var tabMode = NitroLibreOfficeWorksheetTabLayout.Frames.Mode.hidden; var tabsVisible: Bool { tabMode == .tabs }; var needsTabReload = true; var documentMenuInteraction: UIContextMenuInteraction?; var savedDocumentAccessibilityHint: String?; static let pickerPageSize = 32; func installRoot() {\n' +
  installRoot +
  '\n}\n' +
  methods +
  '\n}\n' +
  program;
const file = join(scratch, 'main.swift'),
  binary = join(scratch, 'lifecycle');
writeFileSync(file, generated);
const compiler = spawnSync(
  '/usr/bin/xcrun',
  [
    '--sdk',
    'macosx',
    'swiftc',
    '-swift-version',
    '5',
    '-module-cache-path',
    join(process.env.NFV_PART_CACHE_DIR || scratch, 'swift-cache'),
    join(root, 'ios/NitroLibreOfficePartMetadata.swift'),
    file,
    '-o',
    binary,
  ],
  { encoding: 'utf8', timeout: 45000, maxBuffer: 1048576 }
);
console.log(
  JSON.stringify({
    phase: 'compile',
    status: compiler.status,
    stdout: compiler.stdout,
    stderr: compiler.stderr,
  })
);
assert.ifError(compiler.error);
assert.equal(compiler.status, 0, compiler.stderr);
const run = spawnSync(binary, [mode], {
  encoding: 'utf8',
  timeout: 10000,
  maxBuffer: 1048576,
});
console.log(
  JSON.stringify({
    phase: 'run',
    status: run.status,
    stdout: run.stdout,
    stderr: run.stderr,
    source: process.argv[2] || 'production',
    mode,
    generated: file,
  })
);
assert.ifError(run.error);
process.exitCode = run.status;
