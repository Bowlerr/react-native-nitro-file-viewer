import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const scratch = mkdtempSync(
  join(process.env.NFV_DELIMITED_EVIDENCE_DIR || tmpdir(), 'nfv-delimited-')
);
function run(tool, args, timeout = 30000) {
  const r = spawnSync(tool, args, {
    encoding: 'utf8',
    timeout,
    maxBuffer: 1048576,
  });
  assert.ifError(r.error);
  console.log(r.stdout.trim());
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return r;
}
test('actual Swift geometry, native 4x4 fixture parser and AX helper', () => {
  const output = join(scratch, 'swift-grid');
  run(
    '/usr/bin/xcrun',
    [
      '--sdk',
      'macosx',
      'swiftc',
      '-swift-version',
      '5',
      '-module-cache-path',
      join(scratch, 'swift-cache'),
      join(root, 'ios/DelimitedGridGeometry.swift'),
      join(root, 'ios/DelimitedGridAccessibility.swift'),
      join(root, 'ios/DelimitedTextDocument.swift'),
      join(root, 'ios/tests/TestTypes.swift'),
      join(root, 'ios/tests/delimited_grid_geometry.swift'),
      '-o',
      output,
    ],
    45000
  );
  run(output, [join(root, 'fixtures/office'), join(scratch, 'rows')]);
});
test('actual Android JVM grid geometry and literal fixture controls', () => {
  assert.ok(process.env.JAVA_HOME);
  run(
    join(process.env.JAVA_HOME, 'bin/javac'),
    [
      '--release',
      '17',
      '-d',
      scratch,
      join(
        root,
        'android/src/main/java/com/margelo/nitro/nitrofileviewer/DelimitedGridGeometry.java'
      ),
      join(
        root,
        'android/src/test/java/com/margelo/nitro/nitrofileviewer/DelimitedGridGeometryHostTest.java'
      ),
    ],
    15000
  );
  run(
    join(process.env.JAVA_HOME, 'bin/java'),
    [
      '-cp',
      scratch,
      'com.margelo.nitro.nitrofileviewer.DelimitedGridGeometryHostTest',
      join(root, 'fixtures/office'),
    ],
    10000
  );
});
test('real drawing/public/pinch/system-font/opening paths consume the same geometry and chosen fonts', () => {
  const swift = readFileSync(join(root, 'ios/DelimitedGridView.swift'), 'utf8');
  const android = readFileSync(
    join(
      root,
      'android/src/main/java/com/margelo/nitro/nitrofileviewer/DelimitedGridView.kt'
    ),
    'utf8'
  );
  assert.match(swift, /preferredFont\(forTextStyle: \.body\)/u);
  assert.match(swift, /bodyFontSize\(preferred.pointSize, zoom: zoom\)/u);
  assert.match(swift, /scaledBodyLineHeight: bodyFont.lineHeight/u);
  assert.match(swift, /\.font: font/u);
  assert.match(swift, /context.clip\(to: grid.body\)/u);
  assert.match(swift, /clippedCellFrame\(/u);
  assert.match(swift, /traitCollectionDidChange/u);
  assert.match(android, /TypedValue.COMPLEX_UNIT_SP, 14f/u);
  assert.match(android, /textPaint.getFontMetrics\(bodyFontMetrics\)/u);
  assert.match(android, /bodyFontMetrics.bottom - bodyFontMetrics.top/u);
  assert.match(
    android,
    /canvas.drawText\(visible, rect.left \+ padding, baseline, font\)/u
  );
  assert.match(android, /grid.clippedCell\(/u);
  assert.match(android, /onConfigurationChanged/u);
  for (const route of [
    'ios/NitroFileViewer.swift',
    'android/src/main/java/com/margelo/nitro/nitrofileviewer/NitroFileViewer.kt',
  ]) {
    const file = readFileSync(join(root, route), 'utf8');
    const start = file.indexOf(
      route.endsWith('.swift')
        ? 'private func showDelimited('
        : 'private fun showDelimited('
    );
    const method = file.slice(start, start + 6000);
    assert.ok(
      method.indexOf('grid.setZoom(') > 0 &&
        method.indexOf('grid.setZoom(') <
          method.indexOf('container.show(grid)'),
      'initial zoom before display/readiness'
    );
  }
  assert.doesNotMatch(swift, /for row in firstRow\.\.\.lastRow/u);
  assert.match(swift, /guard let window = grid.visibleWindow/u);
});
