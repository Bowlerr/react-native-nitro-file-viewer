import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const native = fileURLToPath(
  new URL(
    '../android/src/main/java/com/margelo/nitro/nitrofileviewer/',
    import.meta.url
  )
);
const fixture = fileURLToPath(
  new URL(
    '../android/src/test/java/com/margelo/nitro/nitrofileviewer/LibreOfficeCanvasGeometryHostTest.java',
    import.meta.url
  )
);
const baseline = process.env.NFV_ANDROID_CANVAS_BASELINE_VIEW;
const view = readFileSync(
  baseline || join(native, 'LibreOfficeTiledView.kt'),
  'utf8'
);
let directory, java;

before(() => {
  assert.ok(
    process.env.JAVA_HOME,
    'Uses the configured project JDK17, not Gradle or Kotlin daemons.'
  );
  java = join(process.env.JAVA_HOME, 'bin/java');
  directory = mkdtempSync(
    join(process.env.NFV_ANDROID_CANVAS_EVIDENCE_DIR || tmpdir(), 'nfv-canvas-')
  );
  let helper = join(native, 'LibreOfficeCanvasGeometry.java');
  let readiness = join(native, 'LibreOfficeViewportReadiness.java');
  if (baseline) {
    // Before-witness only: translate the captured Kotlin arithmetic's explicit
    // toFloat/max syntax into Java. The after-run compiles the ACTUAL helper.
    const width = view
      .match(/private fun contentWidth\(\): Float = ([^\n]+)/u)[1]
      .replace('width.toFloat()', '((float) viewportWidth)')
      .replace('max(', 'Math.max(');
    const height = view
      .match(/private fun contentHeight\([^\n]+\): Float =\s*([^\n]+)/u)[1]
      .replace('info.heightTwips.toFloat()', '((float) heightTwips)')
      .replace(
        'max(1L, info.widthTwips).toFloat()',
        '((float) Math.max(1L, widthTwips))'
      )
      .replace('max(', 'Math.max(');
    assert.match(view, /val left = originX \+ column \* TILE_SIZE - offsetX/u);
    let source = readFileSync(helper, 'utf8');
    source = source.replace(
      /public static float widthPixels\([\s\S]*?\n  \}/u,
      `public static float widthPixels(boolean spreadsheet, long widthTwips, int viewportWidth, float density, float zoom) { return ${width};\n  }`
    );
    source = source.replace(
      /public static float heightPixels\([\s\S]*?\n  \}/u,
      `public static float heightPixels(boolean spreadsheet, long widthTwips, long heightTwips, float contentWidth) { return ${height};\n  }`
    );
    source = source.replace(
      'return index * (float) size;',
      'return index * size;'
    );
    helper = join(directory, 'LibreOfficeCanvasGeometry.java');
    writeFileSync(helper, source);
    readiness = join(
      baseline.slice(0, baseline.lastIndexOf('/')),
      'LibreOfficeViewportReadiness.java'
    );
  }
  const start = view.indexOf(
    '  fun setPart(part: Int, info: LibreOfficeDocumentInfo) {'
  );
  assert.ok(start >= 0);
  const body = view.slice(
    view.indexOf('{', start) + 1,
    view.indexOf('\n  }', start)
  );
  // Execute the actual assignment/call body in Java's shared syntax subset.
  // Only statement terminators are added; Android invalidation/cache calls are
  // bounded counting doubles. This does NOT establish Kotlin/Android compilation.
  const statements = body
    .split('\n')
    .map((line) => {
      const value = line.trim();
      if (value === 'onZoomChange?.invoke()') return 'if (onZoomChange != null) onZoomChange.run();';
      return value &&
        ((value.includes(' = ') && !value.endsWith('(')) ||
          value === ')' ||
          /^(resetTiles|invalidate)\(\)$/u.test(value) ||
          /^(paintEpoch\.incrementAndGet\(\)|renderingSuspended\.set\(false\))$/u.test(value))
        ? line + ';'
        : line;
    })
    .join('\n');
  const partFixture = join(directory, 'ExtractedPartView.java');
  writeFileSync(
    partFixture,
    `package com.margelo.nitro.nitrofileviewer;
enum LibreOfficeDocumentKind { TEXT, SPREADSHEET, PRESENTATION }
final class LibreOfficeDocumentInfo { final LibreOfficeDocumentKind kind; LibreOfficeDocumentInfo(LibreOfficeDocumentKind kind) { this.kind = kind; } }
final class ExtractedPartView { int currentPart, resets, invalidations; float zoom = 1; double offsetX, offsetY; LibreOfficeDocumentInfo info;
final java.util.concurrent.atomic.AtomicInteger paintEpoch = new java.util.concurrent.atomic.AtomicInteger();
final java.util.concurrent.atomic.AtomicBoolean renderingSuspended = new java.util.concurrent.atomic.AtomicBoolean();
Runnable onZoomChange;
void resetTiles() { resets++; } void invalidate() { invalidations++; }
void setPart(int part, LibreOfficeDocumentInfo info) { ${statements}\n} }
`
  );
  const result = spawnSync(
    join(process.env.JAVA_HOME, 'bin/javac'),
    [
      '--release',
      '17',
      '-encoding',
      'UTF-8',
      '-d',
      directory,
      helper,
      readiness,
      fixture,
      partFixture,
    ],
    { encoding: 'utf8', timeout: 15000, maxBuffer: 1048576 }
  );
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

const scenarios = baseline
  ? ['reading-scale', 'wide-pan', 'part-startup', 'large-overflow', 'non-sheet']
  : [
      'reading-scale',
      'wide-pan',
      'part-startup',
      'large-overflow',
      'fractional-edges',
      'blank-space',
      'anchored-zoom',
      'large-visible-range',
      'non-sheet',
      'finite-bounded',
    ];
for (const scenario of scenarios)
  test(`production JVM canvas: ${scenario}`, () => {
    const result = spawnSync(
      java,
      [
        '-cp',
        directory,
        'com.margelo.nitro.nitrofileviewer.LibreOfficeCanvasGeometryHostTest',
        scenario,
      ],
      { encoding: 'utf8', timeout: 5000, maxBuffer: 1048576 }
    );
    assert.ifError(result.error);
    console.log(result.stdout.trim());
    assert.equal(result.status, 0, result.stderr || result.stdout);
  });

if (!baseline)
  test('Kotlin connects the shared geometry to all existing canvas consumers and preserves readiness/startup order', () => {
    for (const call of [
      'widthPixels',
      'heightPixels',
      'zoomAfterPartChange',
      'offsetAfterZoom',
      'tilePosition',
      'spreadsheetTile',
      'offsetPixels',
      'clampOffset',
      'containsPoint',
      'coordinateTwips',
      'visibleTiles',
    ]) {
      assert.ok(
        view.includes(`LibreOfficeCanvasGeometry.${call}(`),
        `missing production call ${call}`
      );
    }
    const part = view.slice(
      view.indexOf('  fun setPart('),
      view.indexOf('  fun currentPart()')
    );
    assert.match(
      part,
      /info.kind == LibreOfficeDocumentKind.SPREADSHEET, zoom/u
    );
    assert.match(
      part,
      /offsetX = 0\.0\s+offsetY = 0\.0\s+resetTiles\(\)\s+invalidate\(\)/u
    );
    assert.match(view, /canvas\.clipRect\(/u);
    assert.match(view, /canvas\.restoreToCount\(sheetClip\)/u);
    assert.match(view, /LibreOfficeViewportReadiness.MAX_REQUIRED_TILES/u);
    assert.doesNotMatch(view, /originX \+ column \* TILE_SIZE - offsetX/u);
    const startup = readFileSync(join(native, 'NitroFileViewer.kt'), 'utf8');
    assert.ok(
      startup.indexOf('result.session.setZoom(pending.options.initialZoom)') <
        startup.indexOf('result.session.goToWorksheet(worksheet.toString())')
    );
    const reset = view.slice(
      view.indexOf('  private fun resetTiles()'),
      view.indexOf('  private fun newCache(')
    );
    assert.match(
      reset,
      /invalidateViewportReadiness\(\)[\s\S]*generation\.incrementAndGet\(\)[\s\S]*pending\.clear\(\)[\s\S]*cache\.evictAll\(\)/u
    );
  });
