import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  ANDROID_UNICODE_ACCESSIBILITY,
  ANDROID_UNICODE_MILESTONES,
  parseAndroidUnicodeAccessibilityEvidence,
} from '../scripts/e2e/android-unicode-accessibility-evidence.mjs';

const helper = fileURLToPath(
  new URL(
    '../android/src/main/java/com/margelo/nitro/nitrofileviewer/LibreOfficeViewportReadiness.java',
    import.meta.url
  )
);
const harness =
  'package com.margelo.nitro.nitrofileviewer;\n\npublic final class ViewportReadinessHarness {\n  private static final String ID = "12345678-1234-4234-8234-123456789abc";\n  private static final LibreOfficeViewportReadiness.Rect FULL =\n      new LibreOfficeViewportReadiness.Rect(0, 0, 1024, 512);\n  private static LibreOfficeViewportReadiness.Viewport viewport(\n      int width, int height, float contentWidth, float contentHeight,\n      float offsetX, int generation, int part) {\n    return new LibreOfficeViewportReadiness.Viewport(generation, part, 100, width, height,\n        contentWidth, contentHeight, 0, 0, offsetX, 0, false,\n        new LibreOfficeViewportReadiness.Rect(0, 0, width, height));\n  }\n  private static void check(boolean result, String message) {\n    if (!result) throw new AssertionError(message);\n  }\n  private static void draw(LibreOfficeViewportReadiness r,\n      LibreOfficeViewportReadiness.DrawTicket ticket, int column, int width) {\n    r.tileDrawn(ticket, column, 0, width, 512);\n  }\n  private static void complete(LibreOfficeViewportReadiness r) {\n    LibreOfficeViewportReadiness.DrawTicket t =\n        r.beginDraw(viewport(1024, 512, 1024, 512, 0, 0, 0), FULL);\n    draw(r, t, 0, 512); draw(r, t, 1, 512);\n    check(r.finishDraw(t), "full current frame must complete");\n  }\n  private static String snapshotJson(LibreOfficeViewportReadiness.Snapshot s) {\n    return "{\\"schemaVersion\\":1,\\"instanceId\\":\\"" + s.instanceId\n        + "\\",\\"revision\\":\\"" + s.revision + "\\",\\"actionEpoch\\":\\"" + s.actionEpoch\n        + "\\",\\"signature\\":\\"" + s.signature + "\\",\\"pendingActions\\":" + s.pendingActions\n        + ",\\"complete\\":" + s.complete + ",\\"failed\\":" + s.failed + ",\\"closed\\":" + s.closed\n        + ",\\"requiredTiles\\":" + s.requiredTiles + ",\\"drawnTiles\\":" + s.drawnTiles + "}";\n  }\n  public static void main(String[] arguments) {\n    String scenario = arguments[0];\n    LibreOfficeViewportReadiness r = new LibreOfficeViewportReadiness(ID);\n    switch (scenario) {\n      case "delayed-visible": {\n        LibreOfficeViewportReadiness.DrawTicket t =\n            r.beginDraw(viewport(1024, 512, 1024, 512, 0, 0, 0), FULL);\n        draw(r, t, 0, 512);\n        check(!r.finishDraw(t), "first visible tile cannot qualify final viewport");\n        check(r.snapshot().requiredTiles == 2 && r.snapshot().drawnTiles == 1,\n            "missing final tile must remain required");\n        draw(r, t, 0, 512);\n        check(!r.finishDraw(t), "duplicate first tile cannot replace final tile");\n        draw(r, t, 1, 512);\n        check(r.finishDraw(t), "actual final tile draw completes frame");\n        break;\n      }\n      case "boundaries": {\n        LibreOfficeViewportReadiness.DrawTicket t =\n            r.beginDraw(viewport(512, 512, 1024, 512, 0, 0, 0), FULL);\n        draw(r, t, 1, 512);\n        draw(r, t, -1, 512);\n        check(r.snapshot().requiredTiles == 1 && r.snapshot().drawnTiles == 0,\n            "offscreen and zero-area overscan cannot be required or count as paint");\n        draw(r, t, 0, 512);\n        check(r.finishDraw(t), "boundary overscan must not block a fully drawn viewport");\n        break;\n      }\n      case "positive-edge": {\n        LibreOfficeViewportReadiness.DrawTicket t =\n            r.beginDraw(viewport(513, 512, 1024, 512, 0, 0, 0), FULL);\n        draw(r, t, 0, 512);\n        check(r.snapshot().requiredTiles == 2 && !r.finishDraw(t),\n            "one positive visible edge pixel requires second tile");\n        draw(r, t, 1, 1);\n        check(r.finishDraw(t), "actual visible edge footprint is sufficient");\n        break;\n      }\n      case "partial-clip": {\n        LibreOfficeViewportReadiness.DrawTicket t = r.beginDraw(\n            viewport(1024, 512, 1024, 512, 0, 0, 0),\n            new LibreOfficeViewportReadiness.Rect(0, 0, 512, 512));\n        draw(r, t, 0, 512); draw(r, t, 1, 512);\n        check(r.snapshot().requiredTiles == 2, "dirty clip must not shrink intended viewport");\n        check(!r.finishDraw(t), "clipped subset cannot certify whole visible viewport");\n        complete(r);\n        t = r.beginDraw(viewport(1024, 512, 1024, 512, 0, 0, 0),\n            new LibreOfficeViewportReadiness.Rect(0, 0, 512, 512));\n        draw(r, t, 0, 512);\n        check(!r.finishDraw(t), "previous full frame cannot certify a new clipped draw");\n        break;\n      }\n      case "visible-parent-clip": {\n        LibreOfficeViewportReadiness.Viewport v =\n            new LibreOfficeViewportReadiness.Viewport(0, 0, 100, 1024, 512,\n                1024, 512, 0, 0, 0, 0, false,\n                new LibreOfficeViewportReadiness.Rect(0, 0, 256, 512));\n        LibreOfficeViewportReadiness.DrawTicket t = r.beginDraw(v,\n            new LibreOfficeViewportReadiness.Rect(0, 0, 256, 512));\n        draw(r, t, 0, 512);\n        check(r.snapshot().requiredTiles == 1 && r.finishDraw(t),\n            "independently established actual visibility may be smaller than view bounds");\n        break;\n      }\n      case "undersized-raster": {\n        LibreOfficeViewportReadiness.DrawTicket t =\n            r.beginDraw(viewport(1024, 512, 1024, 512, 0, 0, 0), FULL);\n        draw(r, t, 0, 511); draw(r, t, 1, 512);\n        check(r.snapshot().drawnTiles == 2 && !r.finishDraw(t),\n            "present but undersized bitmap cannot certify unpainted visible pixels");\n        complete(r);\n        break;\n      }\n      case "fractional-raster-edge": {\n        LibreOfficeViewportReadiness.DrawTicket t =\n            r.beginDraw(viewport(514, 512, 513.25f, 512, 0, 0, 0), FULL);\n        draw(r, t, 0, 512); draw(r, t, 1, 1);\n        check(!r.finishDraw(t), "fractional positive-area content edge cannot be rounded away");\n        draw(r, t, 1, 2);\n        check(r.finishDraw(t), "actual raster covering the fractional edge qualifies");\n        break;\n      }\n      case "scroll-same-generation": {\n        complete(r);\n        String before = r.snapshot().revision;\n        LibreOfficeViewportReadiness.Viewport v = viewport(512, 512, 1536, 512, 512, 0, 0);\n        r.observeViewport(v);\n        check(!r.snapshot().complete && !before.equals(r.snapshot().revision),\n            "scroll must invalidate proof even with identical tile generation");\n        LibreOfficeViewportReadiness.DrawTicket t = r.beginDraw(v, FULL);\n        draw(r, t, 0, 512);\n        check(!r.finishDraw(t), "old visible tile cannot certify scrolled viewport");\n        draw(r, t, 1, 512);\n        check(r.finishDraw(t), "current scrolled viewport must be drawn");\n        break;\n      }\n      case "async-target-part": {\n        complete(r);\n        LibreOfficeViewportReadiness.ActionTicket action =\n            r.beginAction(LibreOfficeViewportReadiness.ActionKind.SEARCH);\n        LibreOfficeViewportReadiness.DrawTicket old =\n            r.beginDraw(viewport(1024, 512, 1024, 512, 0, 0, 0), FULL);\n        draw(r, old, 0, 512); draw(r, old, 1, 512);\n        check(!r.finishDraw(old) && r.snapshot().pendingActions == 1,\n            "search callback/old complete frame cannot settle asynchronous target part");\n        check(r.commitAction(action), "current target commit settles only its action");\n        check(!r.snapshot().complete && !r.finishDraw(old),\n            "part/scroll commit requires a subsequent current draw");\n        LibreOfficeViewportReadiness.DrawTicket t =\n            r.beginDraw(viewport(1024, 512, 1024, 512, 0, 1, 2), FULL);\n        draw(r, t, 0, 512); draw(r, t, 1, 512);\n        check(r.finishDraw(t), "committed target part may complete only after actual drawing");\n        break;\n      }\n      case "independent-actions": {\n        LibreOfficeViewportReadiness.ActionTicket search =\n            r.beginAction(LibreOfficeViewportReadiness.ActionKind.SEARCH);\n        LibreOfficeViewportReadiness.ActionTicket navigation =\n            r.beginAction(LibreOfficeViewportReadiness.ActionKind.NAVIGATION);\n        check(r.snapshot().pendingActions == 2, "independent pending slots must be retained");\n        r.commitAction(navigation);\n        LibreOfficeViewportReadiness.DrawTicket t =\n            r.beginDraw(viewport(1024, 512, 1024, 512, 0, 0, 0), FULL);\n        draw(r, t, 0, 512); draw(r, t, 1, 512);\n        check(!r.finishDraw(t) && r.snapshot().pendingActions == 1,\n            "navigation completion cannot erase pending search");\n        r.commitAction(search);\n        complete(r);\n        break;\n      }\n      case "stale-action": {\n        LibreOfficeViewportReadiness.ActionTicket old =\n            r.beginAction(LibreOfficeViewportReadiness.ActionKind.SEARCH);\n        LibreOfficeViewportReadiness.ActionTicket current =\n            r.beginAction(LibreOfficeViewportReadiness.ActionKind.SEARCH);\n        check(!r.commitAction(old) && !r.failAction(old) && !r.cancelAction(old),\n            "stale completion/error/cancel cannot unblock or fail newer action");\n        check(r.snapshot().pendingActions == 1 && !r.snapshot().failed,\n            "new action remains current and pending");\n        r.commitAction(current); complete(r);\n        break;\n      }\n      case "stale-draw-error": {\n        complete(r);\n        LibreOfficeViewportReadiness.StateTicket error = r.stateTicket();\n        LibreOfficeViewportReadiness.DrawTicket old =\n            r.beginDraw(viewport(1024, 512, 1024, 512, 0, 0, 0), FULL);\n        r.invalidateViewport();\n        check(!r.failState(error), "stale worker error cannot fail newer revision");\n        draw(r, old, 0, 512); draw(r, old, 1, 512);\n        check(!r.finishDraw(old) && r.snapshot().drawnTiles == 0,\n            "stale draw/publication ticket cannot certify newer revision");\n        complete(r);\n        LibreOfficeViewportReadiness other = new LibreOfficeViewportReadiness(\n            "12345678-1234-4234-8234-123456789abd");\n        check(!other.failState(r.stateTicket()), "foreign instance cannot attribute an error");\n        check(r.failState(r.stateTicket()) && r.snapshot().failed && !r.snapshot().complete,\n            "actual current failure must invalidate proof");\n        break;\n      }\n      case "close": {\n        LibreOfficeViewportReadiness.ActionTicket a =\n            r.beginAction(LibreOfficeViewportReadiness.ActionKind.SEARCH);\n        LibreOfficeViewportReadiness.DrawTicket t =\n            r.beginDraw(viewport(1024, 512, 1024, 512, 0, 0, 0), FULL);\n        r.close();\n        draw(r, t, 0, 512);\n        check(!r.finishDraw(t) && !r.commitAction(a) && !r.failAction(a),\n            "closed instance rejects retained tickets");\n        check(r.beginDraw(viewport(1024, 512, 1024, 512, 0, 0, 0), FULL) == null\n            && r.beginAction(LibreOfficeViewportReadiness.ActionKind.SEARCH) == null\n            && r.snapshot().closed && !r.snapshot().complete,\n            "closed instance cannot issue new readiness proof");\n        break;\n      }\n      case "invalid-bounded-geometry": {\n        check(r.beginDraw(viewport(0, 512, 1024, 512, 0, 0, 0), FULL) == null,\n            "zero-area viewport must not complete vacuously");\n        check(r.beginDraw(viewport(1024, 512, Float.NaN, 512, 0, 0, 0), FULL) == null,\n            "nonfinite geometry must not qualify");\n        check(r.beginDraw(viewport(2097664, 512, 2097664, 512, 0, 0, 0),\n            new LibreOfficeViewportReadiness.Rect(0, 0, 2097664, 512)) == null,\n            "required tile metadata must remain bounded");\n        check(!r.snapshot().complete && r.snapshot().requiredTiles == 0,\n            "invalid geometry cannot retain an earlier proof");\n        break;\n      }\n      case "raster-grid-gap-large": {\n        LibreOfficeViewportReadiness.Viewport v =\n            new LibreOfficeViewportReadiness.Viewport(0, 0, 100, 1024, 512,\n                16777728f, 512f, 3f, 0f, 16776704f, 0f, false, FULL);\n        LibreOfficeViewportReadiness.DrawTicket t = r.beginDraw(v, FULL);\n        draw(r, t, 32766, 512); draw(r, t, 32767, 512); draw(r, t, 32768, 512);\n        check(!r.finishDraw(t), "counted raster intervals leave a real logical viewport gap");\n        break;\n      }\n      case "float-rounded-closed-centered": {\n        LibreOfficeViewportReadiness.Viewport v =\n            new LibreOfficeViewportReadiness.Viewport(0, 0, 90, 1024, 512,\n                921.6001586914062f, 460.8000793457031f,\n                51.199920654296875f, 25.599960327148438f, 0f, 0f, true, FULL);\n        float left = v.originX;\n        float nextLeft = v.originX + 512;\n        float actualRight = left + 512;\n        check(actualRight == nextLeft && (double) left + 512 < nextLeft,\n            "float native endpoint closes a boundary that the double model falsely gaps");\n        LibreOfficeViewportReadiness.DrawTicket t = r.beginDraw(v, FULL);\n        r.tileDrawn(t, 0, 0, 512, 461);\n        r.tileDrawn(t, 1, 0, 410, 461);\n        check(r.finishDraw(t), "float-rounded native raster endpoints fully cover centered viewport");\n        break;\n      }\n      case "ordinary-centered": {\n        LibreOfficeViewportReadiness.Viewport v =\n            new LibreOfficeViewportReadiness.Viewport(0, 0, 90, 1024, 512,\n                921.5f, 460.75f, 51.25f, 25.625f, 0f, 0f, true, FULL);\n        LibreOfficeViewportReadiness.DrawTicket t = r.beginDraw(v, FULL);\n        r.tileDrawn(t, 0, 0, 512, 461); r.tileDrawn(t, 1, 0, 410, 461);\n        check(r.finishDraw(t), "fully covered ordinary centered viewport must still complete");\n        break;\n      }\n      case "snapshot-record": {\n        LibreOfficeViewportReadiness.Snapshot before = r.snapshot();\n        LibreOfficeViewportReadiness.ActionTicket action =\n            r.beginAction(LibreOfficeViewportReadiness.ActionKind.SEARCH);\n        r.commitAction(action);\n        complete(r);\n        System.out.println("{\\"preAction\\":{\\"instanceId\\":\\"" + before.instanceId\n            + "\\",\\"revision\\":\\"" + before.revision + "\\",\\"actionEpoch\\":\\""\n            + before.actionEpoch + "\\"},\\"snapshot\\":" + snapshotJson(r.snapshot()) + "}");\n        break;\n      }\n      case "centered-neighbor-overlap": {\n        LibreOfficeViewportReadiness.Viewport v =\n            new LibreOfficeViewportReadiness.Viewport(0, 0, 90, 2304, 512,\n                1100.2000732421875f, 460.75f, 601.89996337890625f, 25.625f,\n                0f, 0f, true, new LibreOfficeViewportReadiness.Rect(0, 0, 2304, 512));\n        LibreOfficeViewportReadiness.DrawTicket t = r.beginDraw(v,\n            new LibreOfficeViewportReadiness.Rect(0, 0, 2304, 512));\n        r.tileDrawn(t, 0, 0, 512, 461);\n        r.tileDrawn(t, 1, 0, 512, 461);\n        r.tileDrawn(t, 2, 0, 77, 461);\n        check(r.finishDraw(t), "neighbor overlap fully covers an ordinary centered viewport");\n        break;\n      }\n      case "vertical-raster-gap": {\n        LibreOfficeViewportReadiness.Viewport v = viewport(512, 1024, 512, 1024, 0, 0, 0);\n        LibreOfficeViewportReadiness.DrawTicket t = r.beginDraw(v,\n            new LibreOfficeViewportReadiness.Rect(0, 0, 512, 1024));\n        r.tileDrawn(t, 0, 0, 512, 511); r.tileDrawn(t, 0, 1, 512, 512);\n        check(!r.finishDraw(t), "a positive vertical raster gap must remain incomplete");\n        r.tileDrawn(t, 0, 0, 512, 512);\n        check(r.finishDraw(t), "actual complete vertical union must qualify");\n        break;\n      }\n      case "incomparable-raster-duplicates": {\n        LibreOfficeViewportReadiness.DrawTicket t =\n            r.beginDraw(viewport(512, 512, 512, 512, 0, 0, 0), FULL);\n        r.tileDrawn(t, 0, 0, 511, 512); r.tileDrawn(t, 0, 0, 512, 511);\n        check(!r.finishDraw(t), "duplicate raster bounding box must not invent a painted corner");\n        break;\n      }\n      case "current-action-failure": {\n        LibreOfficeViewportReadiness.ActionTicket failed =\n            r.beginAction(LibreOfficeViewportReadiness.ActionKind.LINK);\n        check(r.failAction(failed), "current activation failure must fail its captured ticket");\n        LibreOfficeViewportReadiness.DrawTicket t =\n            r.beginDraw(viewport(1024, 512, 1024, 512, 0, 0, 0), FULL);\n        draw(r, t, 0, 512); draw(r, t, 1, 512);\n        check(r.snapshot().failed && !r.finishDraw(t),\n            "successful metadata/raster cannot certify a failed link activation");\n        LibreOfficeViewportReadiness.ActionTicket noLink =\n            r.beginAction(LibreOfficeViewportReadiness.ActionKind.LINK);\n        r.commitAction(noLink);\n        complete(r);\n        break;\n      }\n      case "float-rounded-closed-vertical": {\n        LibreOfficeViewportReadiness.Rect visible =\n            new LibreOfficeViewportReadiness.Rect(0, 0, 512, 1024);\n        LibreOfficeViewportReadiness.Viewport v =\n            new LibreOfficeViewportReadiness.Viewport(0, 0, 90, 512, 1024,\n                460.8000793457031f, 921.6001586914062f,\n                25.599960327148438f, 51.199920654296875f, 0f, 0f, true, visible);\n        float top = v.originY;\n        float nextTop = v.originY + 512;\n        float actualBottom = top + 512;\n        check(actualBottom == nextTop && (double) top + 512 < nextTop,\n            "float native bottom closes a boundary falsely gapped by double addition");\n        LibreOfficeViewportReadiness.DrawTicket t = r.beginDraw(v, visible);\n        r.tileDrawn(t, 0, 0, 461, 512);\n        r.tileDrawn(t, 0, 1, 461, 410);\n        check(r.finishDraw(t), "float-rounded native bottoms fully cover centered viewport");\n        break;\n      }\n      case "capture-drift": {\n        complete(r);\n        LibreOfficeViewportReadiness.Snapshot before = r.snapshot();\n        r.invalidateViewport();\n        LibreOfficeViewportReadiness.Snapshot after = r.snapshot();\n        check(before.complete && !after.complete && !before.revision.equals(after.revision)\n            && !before.signature.equals(after.signature),\n            "capture bracket must observe revision/signature drift");\n        break;\n      }\n      default: throw new AssertionError("Unknown regression scenario: " + scenario);\n    }\n    System.out.println("PASS " + scenario);\n  }\n}\n';
let directory;
let java;

before(() => {
  assert.ok(
    process.env.JAVA_HOME,
    'Viewport regression requires the configured project JDK 17.'
  );
  const javac = join(process.env.JAVA_HOME, 'bin', 'javac');
  java = join(process.env.JAVA_HOME, 'bin', 'java');
  directory = mkdtempSync(join(tmpdir(), 'nfv-viewport-readiness-'));
  const harnessPath = join(directory, 'ViewportReadinessHarness.java');
  writeFileSync(harnessPath, harness, 'utf8');
  const result = spawnSync(
    javac,
    [
      '--release',
      '17',
      '-encoding',
      'UTF-8',
      '-d',
      directory,
      helper,
      harnessPath,
    ],
    { encoding: 'utf8', timeout: 15_000, killSignal: 'SIGKILL' }
  );
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

after(() => {
  if (directory) rmSync(directory, { recursive: true, force: true });
});

for (const scenario of [
  'delayed-visible',
  'boundaries',
  'positive-edge',
  'partial-clip',
  'visible-parent-clip',
  'undersized-raster',
  'fractional-raster-edge',
  'scroll-same-generation',
  'async-target-part',
  'independent-actions',
  'stale-action',
  'stale-draw-error',
  'close',
  'invalid-bounded-geometry',
  'raster-grid-gap-large',
  'float-rounded-closed-centered',
  'float-rounded-closed-vertical',
  'ordinary-centered',
  'centered-neighbor-overlap',
  'vertical-raster-gap',
  'incomparable-raster-duplicates',
  'current-action-failure',
  'capture-drift',
]) {
  test(`actual production JVM viewport readiness: ${scenario}`, () => {
    const result = spawnSync(
      java,
      [
        '-cp',
        directory,
        'com.margelo.nitro.nitrofileviewer.ViewportReadinessHarness',
        scenario,
      ],
      { encoding: 'utf8', timeout: 5_000, killSignal: 'SIGKILL' }
    );
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.equal(result.stdout.trim(), `PASS ${scenario}`);
  });
}

test('native draw bridge retains legacy first-tile semantics and uses independent visibility and raster size', () => {
  const source = readFileSync(
    new URL(
      '../android/src/main/java/com/margelo/nitro/nitrofileviewer/LibreOfficeTiledView.kt',
      import.meta.url
    ),
    'utf8'
  );
  const publication = source.slice(
    source.indexOf('  private fun publishTile('),
    source.indexOf('  private fun contentWidth()')
  );
  assert.match(publication, /hasRenderedTile\.compareAndSet\(false, true\)/u);
  assert.match(
    publication,
    /contentDescription = "Rendered document viewport"/u
  );
  assert.doesNotMatch(
    publication,
    /(?:finishDraw|commitViewportAction|tileDrawn)/u
  );
  assert.match(source, /getLocalVisibleRect\(viewportVisibleRect\)/u);
  assert.match(source, /canvas\.getClipBounds\(viewportDrawClip\)/u);
  assert.match(
    source,
    /canvas\.drawBitmap\(bitmap, left, top, paint\)[\s\S]*?tileDrawn\(drawTicket, column, row, bitmap\.width, bitmap\.height\)/u
  );
  assert.match(
    source,
    /onInitializeAccessibilityNodeInfo\(node: AccessibilityNodeInfo\)/u
  );
  assert.match(
    source,
    /viewportReadiness\.observeViewport\(readinessViewport\(\)\)/u
  );
});

test('actual JVM helper snapshot satisfies the frozen current capture parser', () => {
  const result = spawnSync(
    java,
    [
      '-cp',
      directory,
      'com.margelo.nitro.nitrofileviewer.ViewportReadinessHarness',
      'snapshot-record',
    ],
    { encoding: 'utf8', timeout: 5_000, killSignal: 'SIGKILL' }
  );
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const { preAction, snapshot } = JSON.parse(result.stdout.split('\n')[0]);
  const record = {
    schemaVersion: 1,
    renderedScreenshotPath: '/actual-helper/rendered.png',
    renderedHierarchyPath: '/actual-helper/hierarchy.xml',
    preAction,
    beforeHierarchy: snapshot,
    afterHierarchy: snapshot,
    beforeScreenshot: snapshot,
    afterScreenshot: snapshot,
  };
  const diagnostics = [
    'NFV_UNICODE_INPUT=PASSED',
    `NFV_UNICODE_MILESTONES=${ANDROID_UNICODE_MILESTONES}`,
    `NFV_UNICODE_ACCESSIBILITY=${ANDROID_UNICODE_ACCESSIBILITY}`,
    'NFV_UNICODE_PASSWORD_SCREENSHOT=/actual-helper/password.png',
    'NFV_UNICODE_SCREENSHOT=/actual-helper/rendered.png',
    'NFV_UNICODE_HIERARCHY=/actual-helper/hierarchy.xml',
    'NFV_UNICODE_KEYBOARD_WINDOW_SHOWN=false',
    'NFV_UNICODE_RENDERED_VIEWPORT_DESCRIPTION=Rendered document viewport',
    `NFV_UNICODE_VIEWPORT_READINESS=${JSON.stringify(record)}`,
  ].join('\n');
  assert.deepEqual(
    parseAndroidUnicodeAccessibilityEvidence(diagnostics).viewportReadiness,
    record
  );
});

test('source contract carries pending search through asynchronous target-part commit', () => {
  const source = readFileSync(
    new URL(
      '../android/src/main/java/com/margelo/nitro/nitrofileviewer/LibreOfficeRendererProvider.kt',
      import.meta.url
    ),
    'utf8'
  );
  assert.match(source, /val readinessAction: ViewportActionTicket\?/u);
  const drain = source.slice(
    source.indexOf('  private fun drainLatestSearch('),
    source.indexOf('  override fun nextSearchResult()')
  );
  assert.match(drain, /showSearchHit\(0, request\.readinessAction\)/u);
  assert.ok(
    drain.indexOf('showSearchHit(0, request.readinessAction)') <
      drain.indexOf('events.onSearchResult('),
    'public callback remains before target worker commit'
  );
  const commit = source.slice(
    source.indexOf('  private fun changePartOnWorker('),
    source.indexOf('  private fun reportRenderingError(')
  );
  const setPart = commit.indexOf('tiledView.setPart(actualPart, nextInfo)');
  assert.ok(setPart >= 0 && setPart < commit.indexOf('afterChange()'));
  assert.ok(
    commit.indexOf('afterChange()') <
      commit.indexOf('commitViewportAction(readinessAction)'),
    'final scroll callback must finish before readiness action commits'
  );
  assert.match(
    commit,
    /navigationGeneration\.get\(\) != expectedGeneration[\s\S]*?cancelViewportAction/u
  );
  assert.match(
    commit,
    /if \(nextInfo == null\) \{\s*tiledView\.failViewportAction\(readinessAction\)[\s\S]*?return@post/u
  );
  assert.match(
    commit,
    /if \(actualPart != part\) \{\s*tiledView\.failViewportAction\(readinessAction\)[\s\S]*?return@post/u
  );
});

test('source contract brackets final hierarchy and PNG after complete search viewport', () => {
  const source = readFileSync(
    new URL(
      '../example/android/unicode-password-e2e/src/main/java/nitrofileviewer/unicodeinput/UnicodePasswordInstrumentation.java',
      import.meta.url
    ),
    'utf8'
  );
  const ordered = [
    'ViewportSnapshot preAction = waitForViewportSnapshot(null);',
    'click(findButton);',
    'waitForNode(node -> searchResultText.equals(textValue(node)));',
    'ViewportSnapshot beforeHierarchy = waitForViewportSnapshot(preAction);',
    'captureAccessibilityHierarchy(caseId + "-rendered.xml");',
    'ViewportSnapshot afterHierarchy = requireSameViewport(beforeHierarchy);',
    'ViewportSnapshot beforeScreenshot = requireSameViewport(beforeHierarchy);',
    'String renderedScreenshot = captureScreenshot(caseId + "-rendered.png", false);',
    'ViewportSnapshot afterScreenshot = requireSameViewport(beforeHierarchy);',
    'result.putString(VIEWPORT_READINESS_KEY, viewportReadiness);',
  ];
  let previous = -1;
  for (const step of ordered) {
    const current = source.indexOf(step);
    assert.ok(
      current > previous,
      `Missing or incorrectly ordered capture boundary: ${step}`
    );
    previous = current;
  }
  assert.match(source, /viewport\.refresh\(\)/u);
  assert.match(
    source,
    /snapshot\.revision > preAction\.revision[\s\S]*?snapshot\.actionEpoch > preAction\.actionEpoch/u
  );
});

test('source contract keeps asynchronous native selection clearing pending until current worker commit', () => {
  const source = readFileSync(
    new URL(
      '../android/src/main/java/com/margelo/nitro/nitrofileviewer/LibreOfficeRendererProvider.kt',
      import.meta.url
    ),
    'utf8'
  );
  const clearing = source.slice(
    source.indexOf('  private fun clearTextSelectionState('),
    source.indexOf('  private fun showCellSelection(')
  );
  assert.match(
    clearing,
    /beginViewportAction\(ViewportActionKind.SELECTION\)/u
  );
  assert.match(clearing, /executeDocumentOperation\(readinessAction\)/u);
  assert.ok(
    clearing.indexOf('document.clearSelection()') <
      clearing.indexOf('tiledView.commitViewportAction(readinessAction)')
  );
  assert.match(
    clearing,
    /selectionGeneration\.get\(\) != expectedGeneration[\s\S]*?cancelViewportAction/u
  );
  assert.match(
    clearing,
    /result\.isSuccess[\s\S]*?commitViewportAction[\s\S]*?else \{\s*tiledView\.failViewportAction/u
  );
});

test('source contract retains link activation failure independently of successful metadata', () => {
  const source = readFileSync(
    new URL(
      '../android/src/main/java/com/margelo/nitro/nitrofileviewer/LibreOfficeRendererProvider.kt',
      import.meta.url
    ),
    'utf8'
  );
  const activation = source.slice(
    source.indexOf('  private fun activateLinkAt('),
    source.indexOf('  private fun queryPresenterTap(')
  );
  assert.match(
    activation,
    /val activation = runCatching\s*\{\s*val result = document\.activateLinkOnPart\(xTwips, yTwips, displayedPart, displayedNotes\)\s*parseLibreOfficeHyperlink\(result\.payload\) to result\.info/u
  );
  assert.match(activation, /val uri = activation\.getOrNull\(\)\?\.first/u);
  assert.match(activation, /val nextInfo = activation\.getOrNull\(\)\?\.second/u);
  assert.match(
    activation,
    /activation\.isFailure \|\| nextInfo == null\) tiledView\.failViewportAction\(readinessAction\)/u
  );
  assert.match(
    activation,
    /else tiledView\.commitViewportAction\(readinessAction\)/u
  );
  assert.ok(
    activation.indexOf(
      'if (allowExternalLinks && uri != null) events.onLinkPress(uri)'
    ) < activation.indexOf('if (activation.isFailure || nextInfo == null)'),
    'public link callback behavior remains in its existing position'
  );
});
