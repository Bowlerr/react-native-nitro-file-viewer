package com.margelo.nitro.nitrofileviewer;

import java.lang.reflect.*;
import java.nio.charset.StandardCharsets;
import java.util.List;

/** Calls actual predecessor/successor production classes, not a separate geometry implementation. */
public final class LibreOfficeWorldPrecisionHostTest {
  private static int assertions, failures;
  private static final Class<?> G = LibreOfficeCanvasGeometry.class;
  private static void check(boolean value, String message) {
    assertions++; if (!value) { failures++; System.err.println("FAIL " + message); }
  }
  private static Object[] adapt(Class<?>[] types, Object[] values) {
    Object[] result = values.clone();
    for (int i = 0; i < types.length; i++) if (values[i] instanceof Number) {
      Number n = (Number) values[i];
      if (types[i] == float.class) result[i] = n.floatValue();
      if (types[i] == double.class) result[i] = n.doubleValue();
      if (types[i] == int.class) result[i] = n.intValue();
      if (types[i] == long.class) result[i] = n.longValue();
    }
    return result;
  }
  private static Object call(Class<?> type, Object target, String name, Object... values) throws Exception {
    for (Method m : type.getMethods()) if (m.getName().equals(name) && m.getParameterCount() == values.length)
      return m.invoke(target, adapt(m.getParameterTypes(), values));
    return null;
  }
  private static double number(Object value) { return ((Number) value).doubleValue(); }
  private static double field(Object value, String name) throws Exception {
    return number(value.getClass().getField(name).get(value));
  }
  private static Object geometry(String name, Object... values) throws Exception { return call(G, null, name, values); }
  private static float local(double pixel, double offset) throws Exception {
    Object value = geometry("localPixels", true, pixel, offset, 0f);
    // Only the sealed predecessor lacks this method. Its actual Kotlin draw
    // expression is float tilePosition - float offset; no new model is substituted.
    return value == null ? (float) pixel - (float) offset : ((Number) value).floatValue();
  }
  public static void main(String[] args) throws Exception {
    double w = number(geometry("widthPixels", true, 2000000000L, 100, 3f, 8f));
    double h = number(geometry("heightPixels", true, 2000000000L, 2000000000L, w));
    double x = number(geometry("clampOffset", true, w, w, 100));
    double y = number(geometry("clampOffset", true, h, h, 100));
    check(w == 3200000000d && h == 3200000000d, "exact 3.2B square world extents");
    check(x == 3199999900d && y == 3199999900d, "BOTH final max offsets exactly3199999900, not156px short");
    double lastTile = number(geometry("tilePosition", 6249999, 512));
    check(local(lastTile, x) == -412f && local(lastTile, y) == -412f, "actual last tile local(-412,-412)");
    for (long twips : new long[] {1999999920L, 2000000000L, 2000000080L}) {
      double extent = number(geometry("widthPixels", true, twips, 100, 3f, 8f));
      double maximum = number(geometry("clampOffset", true, extent, extent, 100));
      check(maximum == extent - 100, "ULP-neighbor exact reachable endpoint");
      Object moved = geometry("panOffset", true, maximum - 2, 1f);
      check(moved != null && number(moved) == maximum - 1, "individual1px pan survives large world coordinates");
    }
    Object scroll = geometry("offsetPixels", true, 2000000000L, 2000000000L, w);
    check(scroll != null && number(geometry("clampOffset", true, scroll, w, 100)) == x, "production scroll reaches exact end");
    Object hit = geometry("coordinateTwips", x + 84, w, 2000000000L);
    check(hit != null && number(hit) == 1999999990d, "tap84 selects last20twip cell on either axis");
    Class<?> parser = null;
    try { parser = Class.forName("com.margelo.nitro.nitrofileviewer.LibreOfficeDocumentParsers"); }
    catch (ClassNotFoundException expectedPredecessor) { /* Old parser is Kotlin/RectF; preserved in source receipt. */ }
    check(parser != null, "real precise cell/search parser is directly host-testable production boundary");
    if (parser != null) {
      byte[] payload = "{\"rectangle\":[1999999980,1999999980,20,20],\"address\":\"A1\",\"displayValue\":\"last\",\"formula\":\"\",\"linkUri\":\"\"}".getBytes(StandardCharsets.UTF_8);
      Object selection = call(parser, null, "parseCellSelection", payload);
      Object rect = selection.getClass().getField("rectangle").get(selection);
      check(field(rect, "left") == 1999999980d && field(rect, "right") == 2000000000d, "real JSON cell bounds retain20twips");
      check("A1".equals(selection.getClass().getField("address").get(selection)), "callback metadata retained");
      for (String axis : new String[] {"left", "top"}) {
        Object px = geometry("localTwips", true, field(rect, axis), 2000000000L, w, x, 0f);
        check(px != null && number(px) == 68d, "source cell starts at viewport68 on both axes");
      }
      check(number(geometry("localTwips", true, field(rect, "right"), 2000000000L, w, x, 0f)) == 100,
          "last cell ends at viewport100");
      check(number(geometry("localTwips", true, field(rect, "bottom"), 2000000000L, h, y, 0f)) == 100,
          "last cell bottom at viewport100");
      byte[] search = "{\"searchResultSelection\":[{\"part\":\"0\",\"rectangles\":\"1999999980,1999999980,20,20\"}]}".getBytes(StandardCharsets.UTF_8);
      List<?> hits = (List<?>) call(parser, null, "parseSearchHits", search, true);
      Object searchRect = ((List<?>) hits.get(0).getClass().getField("rectangles").get(hits.get(0))).get(0);
      check(field(searchRect, "left") == 1999999980d && field(searchRect, "right") == 2000000000d,
          "actual search parser preserves last-cell source interval");
      check(number(geometry("localTwips", true, field(searchRect, "left"), 2000000000L, w, x, 0f)) == 68,
          "search overlay/navigation uses same precise local68");
      for (String bad : new String[] {"NaN,0,20,20", "Infinity,0,20,20", "0,0,Infinity,20", "-1,0,20,20"}) {
        byte[] input = ("{\"searchResultSelection\":[{\"part\":\"0\",\"rectangles\":\"" + bad + "\"}]}").getBytes(StandardCharsets.UTF_8);
        check(((List<?>) call(parser, null, "parseSearchHits", input, true)).isEmpty(), "invalid search coordinates rejected:" + bad);
      }
      List<?> legacy = (List<?>) call(parser, null, "parseSearchHits", search, false);
      Object legacyRect = ((List<?>) legacy.get(0).getClass().getField("rectangles").get(legacy.get(0))).get(0);
      check(field(legacyRect, "left") == (double) (float) 1999999980d &&
          field(legacyRect, "right") == (double) ((float) 1999999980d + 20f), "non-sheet search retains legacy Float bounds");
      StringBuilder many = new StringBuilder("{\"searchResultSelection\":[");
      for (int i = 0; i < 10001; i++) { if (i > 0) many.append(',');
        many.append("{\"part\":\"0\",\"rectangles\":\"0,0,20,20\"}"); }
      many.append("]}");
      check(((List<?>) call(parser, null, "parseSearchHits", many.toString().getBytes(StandardCharsets.UTF_8), true)).size() == 10000,
          "existing10000search-result limit retained");
    }
    LibreOfficeViewportReadiness r = new LibreOfficeViewportReadiness("12345678-1234-4234-8234-123456789abc");
    Class<?> vtype = LibreOfficeViewportReadiness.Viewport.class;
    LibreOfficeViewportReadiness.Rect clip = new LibreOfficeViewportReadiness.Rect(0, 0, 100, 100);
    Constructor<?> constructor = vtype.getConstructors()[0];
    for (Constructor<?> c : vtype.getConstructors()) if (c.getParameterCount() > constructor.getParameterCount()) constructor = c;
    Object[] values = constructor.getParameterCount() == 14 ?
      new Object[] {0,0,800,100,100,w,h,0f,0f,x,y,false,clip,true} :
      new Object[] {0,0,800,100,100,w,h,0f,0f,x,y,false,clip};
    Object viewport = constructor.newInstance(adapt(constructor.getParameterTypes(), values));
    Object ticket = call(r.getClass(), r, "beginDraw", viewport, clip);
    check(ticket != null && r.snapshot().requiredTiles == 1, "last100x100viewport needs ONEtile, not sheet traversal");
    call(r.getClass(), r, "tileDrawn", ticket, 6249999,6249999,512,512);
    check(Boolean.TRUE.equals(call(r.getClass(), r, "finishDraw", ticket)), "readiness matches actual viewport-local raster footprint");
    String revision = r.snapshot().revision;
    values[9] = x - 1;
    call(r.getClass(), r, "observeViewport", constructor.newInstance(adapt(constructor.getParameterTypes(), values)));
    check(!revision.equals(r.snapshot().revision), "readiness observes individual1px horizontal pan");
    revision = r.snapshot().revision;
    values[10] = y - 1;
    call(r.getClass(), r, "observeViewport", constructor.newInstance(adapt(constructor.getParameterTypes(), values)));
    check(!revision.equals(r.snapshot().revision), "readiness observes individual1px vertical pan");
    System.out.println("assertions=" + assertions + " failures=" + failures + " max=" + x + "," + y);
    if (failures > 0) throw new AssertionError("World precision failures=" + failures);
  }
}
