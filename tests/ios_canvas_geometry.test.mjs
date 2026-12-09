import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const viewPath =
  process.env.NFV_IOS_CANVAS_VIEW_SOURCE ??
  path.join(root, 'ios/NitroLibreOfficeTiledDocumentView.swift');
const view = readFileSync(viewPath, 'utf8');
const geometryPath =
  process.env.NFV_IOS_CANVAS_GEOMETRY_SOURCE ??
  path.join(root, 'ios/NitroLibreOfficeCanvasGeometry.swift');

// Extract verbatim production method bodies, not a duplicate of the layout formula.
// The Foundation-only host double is not evidence of actual UIScrollView behavior.
function body(signature) {
  const start = view.indexOf(signature);
  assert.notEqual(start, -1, `Missing production method: ${signature}`);
  const opening = view.indexOf('{', start);
  let depth = 1;
  for (let i = opening + 1; i < view.length; i++) {
    if (view[i] === '{') depth++;
    if (view[i] === '}' && --depth === 0) return view.slice(opening + 1, i);
  }
  assert.fail(`Unclosed production method: ${signature}`);
}

test(
  'production canvas geometry/layout preserves aspect, zoom, resize and hit mapping',
  {
    skip: process.platform !== 'darwin',
    timeout: 120000,
  },
  () => {
    const scratch = mkdtempSync(
      path.join(
        process.env.NFV_IOS_CANVAS_TEST_ROOT ?? tmpdir(),
        'nfv-ios-canvas-'
      )
    );
    const harness = path.join(scratch, 'CanvasLayoutHarness.swift');
    const binary = path.join(scratch, 'geometry-tests');
    const geometryProperty = view.includes('private var canvasGeometry:')
      ? `var canvasGeometry: NitroLibreOfficeCanvasGeometry {${body('private var canvasGeometry:')}}`
      : '';
    writeFileSync(
      harness,
      `import Foundation
import CoreGraphics
struct NFVLibreOfficeDocumentInfo { let widthTwips: Int64; let heightTwips: Int64 }
class HostScrollView { func layoutSubviews() {} }
struct HostInsets { var left: CGFloat = 0, right: CGFloat = 0, top: CGFloat = 0, bottom: CGFloat = 0 }
enum UIAccessibility { static let isReduceMotionEnabled = false }
func shouldAnimateNativeDocumentNavigation(reduceMotionEnabled: Bool) -> Bool {
  !reduceMotionEnabled
}
final class HostTileLayer { func setNeedsDisplay() {} }
// Display-only doubles for the transition cover the production layout consults.
class HostCover {}
struct HostImage { let size: CGSize }
final class UIImageView: HostCover { var image: HostImage? }
final class HostTileCanvas {
  var bounds = CGRect.zero
  var center = CGPoint.zero
  var scale: CGFloat = 1
  let layer = HostTileLayer()
  var frame: CGRect {
    get { CGRect(x: center.x - bounds.width * scale / 2,
                 y: center.y - bounds.height * scale / 2,
                 width: bounds.width * scale, height: bounds.height * scale) }
    set {
      bounds.size = CGSize(width: newValue.width / scale, height: newValue.height / scale)
      center = CGPoint(x: newValue.midX, y: newValue.midY)
    }
  }
  func update(part: Int, info: NFVLibreOfficeDocumentInfo) {}
  func purge() {}
  func setNeedsLayout() {}
  func convert(_ point: CGPoint, from view: CanvasLayoutHarness) -> CGPoint {
    CGPoint(x: (point.x - frame.minX) / scale, y: (point.y - frame.minY) / scale)
  }
  func convert(_ point: CGPoint, to view: CanvasLayoutHarness) -> CGPoint {
    CGPoint(x: frame.minX + point.x * scale, y: frame.minY + point.y * scale)
  }
  func convert(_ rectangle: CGRect, to view: CanvasLayoutHarness) -> CGRect {
    CGRect(x: frame.minX + rectangle.minX * scale,
           y: frame.minY + rectangle.minY * scale,
           width: rectangle.width * scale, height: rectangle.height * scale)
  }
}
final class CanvasLayoutHarness: HostScrollView {
  var bounds: CGRect
  var info: NFVLibreOfficeDocumentInfo
  var contentSize = CGSize.zero
  var currentPart = 0
  var presentationMode = false
  var isTransitioning = false
  var adjustedContentInset = HostInsets()
  var onZoomChange: (() -> Void)?
  let supportsCellTaps: Bool
  let minimumZoomScale: CGFloat = 0.5
  let maximumZoomScale: CGFloat = 8
  var textSelection: [CGRect] = []
  let canvas = HostTileCanvas()
  var zoomScale: CGFloat = 1 {
    didSet {
      canvas.scale = zoomScale
      contentSize = CGSize(width: canvas.bounds.width * zoomScale,
                           height: canvas.bounds.height * zoomScale)
    }
  }
  var contentOffset = CGPoint.zero { didSet { bounds.origin = contentOffset } }
  init(document: CGSize, viewport: CGSize, spreadsheet: Bool = false) {
    supportsCellTaps = spreadsheet
    info = NFVLibreOfficeDocumentInfo(widthTwips: Int64(document.width), heightTwips: Int64(document.height))
    bounds = CGRect(origin: .zero, size: viewport)
  }
  ${geometryProperty}
  override func layoutSubviews() {${body('override func layoutSubviews()')}}
  func centerCanvasIfNeeded() {${body('private func centerCanvasIfNeeded()')}}
  func setPart(_ part: Int, info: NFVLibreOfficeDocumentInfo) {${body('func setPart(_ part: Int, info:')}}
  func scrollToTwips(x: CGFloat, y: CGFloat, animated: Bool) {${body('func scrollToTwips(x:')}}
  func setZoom(_ scale: CGFloat) {${body('func setZoom(_ scale:')}}
  func textSelectionSourceRect() -> CGRect? {${body('private func textSelectionSourceRect()')}}
  func layoutIfNeeded() { layoutSubviews() }
  func setNeedsLayout() {}
  // The host is always the current load and has no snapshot cover, kept-tile
  // scale or zoom placeholder: those are display chrome, not geometry.
  var isCurrentLoad: Bool { true }
  var transitionCover: HostCover?
  func prepareTransitionCover(keepingViewport: Bool) {}
  func endTransitionCover() { transitionCover = nil }
  func updateKeptTileScale() {}
  func installZoomPlaceholder() {}
  func setContentOffset(_ offset: CGPoint, animated: Bool) { contentOffset = offset }
  func setZoomScale(_ scale: CGFloat, animated: Bool) { zoomScale = scale }
}
`
    );
    const inputPins = [
      viewPath,
      geometryPath,
      harness,
      path.join(root, 'ios/tests/libreoffice_canvas_geometry.swift'),
    ].map((file) => ({
      path: file,
      sha256: createHash('sha256').update(readFileSync(file)).digest('hex'),
    }));
    const compile = spawnSync(
      '/usr/bin/xcrun',
      [
        '--sdk',
        'macosx',
        'swiftc',
        '-swift-version',
        '5',
        '-parse-as-library',
        '-module-cache-path',
        path.join(scratch, 'module-cache'),
        geometryPath,
        harness,
        path.join(root, 'ios/tests/libreoffice_canvas_geometry.swift'),
        '-o',
        binary,
      ],
      {
        cwd: root,
        encoding: 'utf8',
        timeout: 90000,
        maxBuffer: 4 * 1024 * 1024,
      }
    );
    writeFileSync(
      path.join(scratch, 'compile-result.json'),
      JSON.stringify(
        {
          status: compile.status,
          signal: compile.signal,
          error: compile.error?.message,
          stdout: compile.stdout,
          stderr: compile.stderr,
          inputPins,
        },
        null,
        2
      )
    );
    console.log(`Host geometry outputs: ${scratch}`);
    assert.ifError(compile.error);
    assert.equal(compile.status, 0, compile.stderr);
    for (const pin of inputPins) {
      assert.equal(
        createHash('sha256').update(readFileSync(pin.path)).digest('hex'),
        pin.sha256,
        `Compiler input changed: ${pin.path}`
      );
    }
    const run = spawnSync(binary, [], { encoding: 'utf8', timeout: 15000 });
    writeFileSync(
      path.join(scratch, 'run-result.json'),
      JSON.stringify(
        {
          status: run.status,
          signal: run.signal,
          error: run.error?.message,
          stdout: run.stdout,
          stderr: run.stderr,
        },
        null,
        2
      )
    );
    console.log(run.stdout);
    assert.ifError(run.error);
    assert.equal(run.status, 0, run.stderr || run.stdout);
  }
);

test('native tile, overlay and interaction paths share document geometry', () => {
  assert.ok(
    view.includes('let geometry = NitroLibreOfficeCanvasGeometry('),
    'production geometry must drive the native view'
  );
  assert.match(view, /geometry\.twipsRect\(fromCanvas: rect\)/u);
  assert.equal(
    (view.match(/geometry\.canvasRect\(fromTwips:/gu) ?? []).length,
    4
  );
  assert.equal(
    (view.match(/canvasGeometry\.twipsPoint\(fromCanvas: location\)/gu) ?? [])
      .length,
    2
  );
  assert.match(view, /canvasGeometry\.canvasRect\(fromTwips: rectangle\)/u);
  assert.match(
    view,
    /canvas\.convert\(mapped, to: self\)\.intersection\(bounds\)/u
  );
  assert.match(view, /context\.stroke\(mapped\.insetBy\(dx: 1, dy: 1\)\)/u);
  assert.doesNotMatch(
    body('override func layoutSubviews()'),
    /canvas\.frame\s*=/u
  );
});

test('sheet sizing is selected by native document kind; cell navigation retains explicit zoom', () => {
  assert.match(view, /supportsCellTaps = info\.kind == \.spreadsheet/u);
  const provider = readFileSync(
    path.join(root, 'ios/NitroLibreOfficeRendererProvider.swift'),
    'utf8'
  );
  const selection = provider.slice(
    provider.indexOf('private func showCellSelection('),
    provider.indexOf(
      'private func',
      provider.indexOf('private func showCellSelection(') + 1
    )
  );
  assert.match(
    selection,
    /tiledView\.setCellSelection\(selection\.rectangle\)/u
  );
  assert.match(selection, /tiledView\.scrollToTwips\(/u);
  assert.doesNotMatch(selection, /setPart\(|setZoom\(/u);
});
