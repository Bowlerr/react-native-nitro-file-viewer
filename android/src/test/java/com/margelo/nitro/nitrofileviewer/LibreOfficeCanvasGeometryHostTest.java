package com.margelo.nitro.nitrofileviewer;

import java.lang.reflect.Constructor;
import java.lang.reflect.Field;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;

/** Standalone JDK host checks; no Android/LOK runtime or synthetic rendering claim. */
public final class LibreOfficeCanvasGeometryHostTest {
  private static int assertions, failures;
  private static void check(boolean value, String message) {
    assertions++;
    if (!value) { failures++; System.err.println("FAIL " + message); }
  }
  private static void near(double value, double expected, double tolerance, String message) {
    check(Math.abs(value - expected) <= tolerance, message + " actual=" + value + " expected=" + expected);
  }
  private static double width(long twips, int viewport, float density, float zoom) {
    return LibreOfficeCanvasGeometry.widthPixels(true, twips, viewport, density, zoom);
  }
  private static LibreOfficeViewportReadiness readiness() {
    return new LibreOfficeViewportReadiness("12345678-1234-4234-8234-123456789abc");
  }
  /**
   * part-startup drives ExtractedPartView, which tests/android_canvas_geometry.test.mjs
   * generates from the actual LibreOfficeTiledView.setPart body together with a
   * one-field LibreOfficeDocumentInfo stand-in. It is reached reflectively so this
   * file also compiles in Gradle's unit-test source set (real 7-field Kotlin
   * LibreOfficeDocumentInfo, no generated class). Gradle never runs main().
   */
  private static final class PartView {
    private final Object target;
    PartView() throws ReflectiveOperationException {
      Constructor<?> c = Class.forName("com.margelo.nitro.nitrofileviewer.ExtractedPartView").getDeclaredConstructor();
      c.setAccessible(true);
      target = c.newInstance();
    }
    private Field field(String name) throws ReflectiveOperationException {
      Field f = target.getClass().getDeclaredField(name);
      f.setAccessible(true);
      return f;
    }
    float zoom() throws ReflectiveOperationException { return field("zoom").getFloat(target); }
    void zoom(float value) throws ReflectiveOperationException { field("zoom").setFloat(target, value); }
    double real(String name) throws ReflectiveOperationException { return field(name).getDouble(target); }
    void real(String name, double value) throws ReflectiveOperationException { field(name).setDouble(target, value); }
    int integer(String name) throws ReflectiveOperationException { return field(name).getInt(target); }
    void setPart(int part, LibreOfficeDocumentKind kind) throws ReflectiveOperationException {
      Method m = target.getClass().getDeclaredMethod("setPart", int.class, LibreOfficeDocumentInfo.class);
      m.setAccessible(true);
      try {
        m.invoke(target, part, info(kind));
      } catch (InvocationTargetException e) {
        Throwable cause = e.getCause();
        if (cause instanceof RuntimeException) throw (RuntimeException) cause;
        if (cause instanceof Error) throw (Error) cause;
        throw e;
      }
    }
  }
  private static LibreOfficeDocumentInfo info(LibreOfficeDocumentKind kind) throws ReflectiveOperationException {
    for (Constructor<?> c : LibreOfficeDocumentInfo.class.getDeclaredConstructors()) {
      if (c.getParameterCount() == 1 && c.getParameterTypes()[0] == LibreOfficeDocumentKind.class) {
        c.setAccessible(true);
        return (LibreOfficeDocumentInfo) c.newInstance(kind);
      }
    }
    throw new AssertionError("part-startup requires the generated ExtractedPartView fixture");
  }
  public static void main(String[] arguments) throws Exception {
    String scenario = arguments[0];
    switch (scenario) {
      case "reading-scale": {
        for (int viewport : new int[] {320, 720}) for (float density : new float[] {1, 3})
          for (float zoom : new float[] {.5f, 1, 2}) for (long twips : new long[] {1440, 14400, 720000}) {
            double w = width(twips, (int) (viewport * density), density, zoom);
            double h = LibreOfficeCanvasGeometry.heightPixels(true, twips, 14400, w);
            near(480d / 14400 * h / density / zoom, 32, .0001, "24pt row remains32dp");
            near(220d / twips * w / density / zoom, 14.6666667, .0001, "11pt type nominal14.67dp");
            near(w / twips, h / 14400, .000001, "same twip scale on both axes");
          }
        break;
      }
      case "wide-pan": {
        for (float density : new float[] {1, 3}) {
          double w = width(720000, (int) (360 * density), density, 1);
          double offset = LibreOfficeCanvasGeometry.offsetPixels(true, 400000, 720000, w);
          double clamped = LibreOfficeCanvasGeometry.clampOffset(true, offset, w, (int) (360 * density));
          check(clamped > 360 * density && clamped == offset, "far column reachable at1x");
          Integer cell = LibreOfficeCanvasGeometry.coordinateTwips(clamped, w, 720000);
          check(cell != null && Math.abs(cell - 400000) <= 1, "scroll/hit inverse at far column");
          near(LibreOfficeCanvasGeometry.clampOffset(true, Float.MAX_VALUE, w, (int) (360 * density)),
              w - 360 * density, .01, "far edge clamp");
          check(LibreOfficeCanvasGeometry.coordinateTwips(w, w, 720000) == 720000, "far source edge not outside sheet");
        }
        break;
      }
      case "part-startup": {
        PartView view = new PartView();
        view.zoom(2); view.real("offsetX", 1000); view.real("offsetY", 200);
        view.setPart(2, LibreOfficeDocumentKind.SPREADSHEET);
        check(view.integer("currentPart") == 2 && view.zoom() == 2, "non-first startup keeps explicit2x");
        check(view.real("offsetX") == 0 && view.real("offsetY") == 0 && view.integer("resets") == 1
            && view.integer("invalidations") == 1,
            "part change resets position and invalidates tiles");
        view.setPart(1, LibreOfficeDocumentKind.SPREADSHEET);
        check(view.zoom() == 2 && view.integer("resets") == 2, "subsequent tab preserves2x");
        view.setPart(0, LibreOfficeDocumentKind.TEXT);
        check(view.zoom() == 1, "Writer page change retains old zoom reset");
        view.zoom(2);
        view.setPart(1, LibreOfficeDocumentKind.PRESENTATION);
        check(view.zoom() == 1, "Impress slide change retains old zoom reset");
        break;
      }
      case "large-overflow": {
        double w = width(2000000000L, 1080, 3, 8);
        int column = 6249997;
        double offset = LibreOfficeCanvasGeometry.tilePosition(column, 512);
        check(offset > Integer.MAX_VALUE, "tile position never uses overflowing int product");
        LibreOfficeViewportReadiness r = readiness();
        LibreOfficeViewportReadiness.Rect clip = new LibreOfficeViewportReadiness.Rect(0, 0, 1024, 96);
        LibreOfficeViewportReadiness.Viewport v = new LibreOfficeViewportReadiness.Viewport(
            0, 0, 800, 1024, 96, w, 96, 0, 0, offset, 0, false, clip);
        LibreOfficeViewportReadiness.DrawTicket t = r.beginDraw(v, clip);
        check(t != null && r.snapshot().requiredTiles == 2, "large sheet requires only2visible tiles");
        r.tileDrawn(t, column, 0, 512, 96); r.tileDrawn(t, column + 1, 0, 512, 96);
        check(r.finishDraw(t), "far actual raster footprint can complete without int wrap");
        check(LibreOfficeCanvasGeometry.coordinateTwips(w, w, 2000000000L) == 2000000000,
            "2billion twip source edge maps within native integer bounds");
        LibreOfficeCanvasGeometry.Tile edge = LibreOfficeCanvasGeometry.spreadsheetTile(
            2000000000L, 60, w, 96, column, 0, 512);
        check(edge != null && (long) edge.xTwips + edge.widthTwips <= 2000000000L,
            "far native tile stays inside source");
        break;
      }
      case "fractional-edges": {
        for (long twips : new long[] {7683, 7700}) {
          double w = width(twips, 720, 1, 1), h = 32;
          LibreOfficeCanvasGeometry.Tile tile = LibreOfficeCanvasGeometry.spreadsheetTile(twips, 480, w, h, 1, 0, 512);
          check(tile != null && tile.xTwips >= 0 && tile.widthTwips > 0 &&
              (long) tile.xTwips + tile.widthTwips == twips, "fractional native interval ends at source bound");
          check(tile != null && tile.pixelWidth == (int) Math.ceil(w - 512), "positive partial raster rounded outward");
          check(LibreOfficeCanvasGeometry.spreadsheetTile(twips, 480, w, h, 2, 0, 512) == null,
              "outside tile not manufactured with coerced1pixel");
          LibreOfficeViewportReadiness r = readiness();
          LibreOfficeViewportReadiness.Rect clip = new LibreOfficeViewportReadiness.Rect(0, 0, 720, 32);
          LibreOfficeViewportReadiness.DrawTicket t = r.beginDraw(new LibreOfficeViewportReadiness.Viewport(
              0, 0, 100, 720, 32, w, h, 0, 0, 0, 0, false, clip), clip);
          r.tileDrawn(t, 0, 0, 512, 32);
          r.tileDrawn(t, 1, 0, (int) Math.floor(w - 512), 32);
          check(!r.finishDraw(t), "undersized last raster cannot certify unpainted edge");
          if (tile != null) r.tileDrawn(t, 1, 0, tile.pixelWidth, tile.pixelHeight);
          check(r.finishDraw(t), "outward raster covers clipped fractional content edge");
        }
        break;
      }
      case "blank-space": {
        double w = width(1440, 1080, 3, 1), h = LibreOfficeCanvasGeometry.heightPixels(true, 1440, 480, w);
        near(w, 288, 0, "narrow sheet width288px"); near(h, 96, 0, "narrow sheet height96px");
        check(LibreOfficeCanvasGeometry.containsPoint(287, 95, w, h), "sheet body remains tappable");
        check(!LibreOfficeCanvasGeometry.containsPoint(289, 95, w, h), "horizontal blank space rejected");
        check(!LibreOfficeCanvasGeometry.containsPoint(100, 97, w, h), "vertical blank space rejected");
        check(!LibreOfficeCanvasGeometry.containsPoint(-1, 1, w, h), "outside origin rejected");
        break;
      }
      case "anchored-zoom": {
        double w = width(720000, 1080, 3, 1), offset = 9000;
        float focus = 400;
        Integer before = LibreOfficeCanvasGeometry.coordinateTwips(offset + focus, w, 720000);
        double next = LibreOfficeCanvasGeometry.offsetAfterZoom(true, offset, focus, 1, 2);
        next = LibreOfficeCanvasGeometry.clampOffset(true, next, w * 2, 1080);
        Integer after = LibreOfficeCanvasGeometry.coordinateTwips(next + focus, w * 2, 720000);
        check(before != null && before.equals(after), "panned double-tap keeps tapped cell");
        near(LibreOfficeCanvasGeometry.offsetAfterZoom(true, next, focus, 2, 1), offset, .01, "zoom-out anchor inverse");
        check(LibreOfficeCanvasGeometry.clampOffset(true, -10, w, 1080) == 0, "origin clamp remains required anchor exception");
        break;
      }
      case "large-visible-range": {
        double extent = 3200000000f, offset = 3199999488f;
        for (int viewport : new int[] {1, 100, 512, 1080}) {
          LibreOfficeCanvasGeometry.TileRange range = LibreOfficeCanvasGeometry.visibleTiles(offset, viewport, extent, 512);
          check(range != null && range.first == 6249999 && range.last >= range.first,
              "double addition keeps positive visible range for either axis");
        }
        double clamped = LibreOfficeCanvasGeometry.clampOffset(true, Float.MAX_VALUE, extent, 100);
        check(clamped < extent && (double) clamped + 100 <= extent, "narrow viewport pan never rounds offset to content end");
        check(LibreOfficeCanvasGeometry.visibleTiles(clamped, 100, extent, 512) != null,
            "far clamp still draws a positive visible tile");
        break;
      }
      case "non-sheet": {
        for (int viewport : new int[] {320, 720}) for (float density : new float[] {1, 3})
          for (float zoom : new float[] {.5f, 1, 2, 8}) {
            int pixels = (int) (viewport * density);
            double w = LibreOfficeCanvasGeometry.widthPixels(false, 14400, pixels, density, zoom);
            float expected = Math.max(1f, pixels * zoom);
            check(Float.floatToIntBits((float) w) == Float.floatToIntBits(expected), "Writer/Impress width-fit unchanged");
            double h = LibreOfficeCanvasGeometry.heightPixels(false, 14400, 28800, w);
            check(Float.floatToIntBits((float) h) == Float.floatToIntBits(Math.max(1f, (float) w * 28800f / 14400f)), "non-sheet aspect unchanged");
          }
        break;
      }
      case "finite-bounded": {
        for (long twips : new long[] {1, Integer.MAX_VALUE, Long.MAX_VALUE}) {
          double w = width(twips, 1080, 3, 8), h = LibreOfficeCanvasGeometry.heightPixels(true, twips, twips, w);
          check(Double.isFinite(w) && Double.isFinite(h) && w >= 1 && h >= 1, "finite large source extents");
        }
        check(LibreOfficeCanvasGeometry.spreadsheetTile(0, 480, 1, 32, 0, 0, 512) == null, "empty native extent not manufactured");
        check(LibreOfficeCanvasGeometry.coordinateTwips(100, 100, Long.MAX_VALUE) == null, "out-of-native-range hit rejected");
        LibreOfficeViewportReadiness r = readiness();
        LibreOfficeViewportReadiness.Rect clip = new LibreOfficeViewportReadiness.Rect(0, 0, 2097664, 512);
        check(r.beginDraw(new LibreOfficeViewportReadiness.Viewport(0, 0, 100, 2097664, 512,
            2097664, 512, 0, 0, 0, 0, false, clip), clip) == null, "4096visible tile cap retained");
        break;
      }
      default: throw new AssertionError("Unknown case " + scenario);
    }
    System.out.println("assertions=" + assertions + " failures=" + failures + " case=" + scenario);
    if (failures != 0) throw new AssertionError("Regression failures=" + failures);
  }
}
