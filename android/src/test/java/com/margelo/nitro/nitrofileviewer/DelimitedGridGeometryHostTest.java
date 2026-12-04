package com.margelo.nitro.nitrofileviewer;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;

public final class DelimitedGridGeometryHostTest {
  private static int assertions, failures;
  private static void check(boolean value, String label) {
    assertions++; if (!value) { failures++; System.err.println("FAIL " + label); }
  }
  public static void main(String[] args) throws Exception {
    for (float density : new float[] {1, 3}) for (float zoom : new float[] {.5f, 1, 2, 4})
      for (float fontScale : new float[] {1, 2, 3}) {
        float systemFont = 14 * density * fontScale;
        float bodyFont = DelimitedGridGeometry.bodyFontSize(systemFont, zoom);
        float fontBounds = bodyFont * 1.4f;
        DelimitedGridGeometry g = new DelimitedGridGeometry((int) (360*density), (int) (220*density), density, zoom, fontBounds);
        check(bodyFont == systemFont * zoom, "system-SP-resolved font zoomed once");
        check(g.cellWidth == 160 * density * zoom, "default160logical cell width");
        check(g.rowHeight >= fontBounds + 10 * density * zoom, "full measured font bounds fit vertically");
        if (fontScale == 1) check(g.rowHeight == 44 * density * zoom, "default44logical rows retained");
        float headerSize = DelimitedGridGeometry.headerFontSize(12*density, 16*density, 34*density);
        check(headerSize == 12*density, "header font remains independent of zoom");
        double x = Math.min(3d*g.cellWidth,g.maximumX(4)), y = Math.min(3d*g.rowHeight,g.maximumY(4));
        DelimitedGridGeometry.Rect r = g.clippedCell(3,3,x,y);
        check(r != null, "D4 reachable by go-to");
        if (r != null) {
          DelimitedGridGeometry.Cell hit = g.hit((r.left+r.right)/2,(r.top+r.bottom)/2,4,4,x,y);
          check(hit != null && hit.row == 3 && hit.column == 3, "body/selection/AX identify D4");
          check(r.left >= g.bodyLeft && r.top >= g.bodyTop && r.right <= g.bodyLeft+g.bodyWidth && r.bottom <= g.bodyTop+g.bodyHeight,
              "AX cell clipped to actual body, not header chrome");
        }
        DelimitedGridGeometry.Rect partial = g.clippedCell(0,0,20*density,10*density);
        check(partial == null || (partial.left >= g.bodyLeft && partial.top >= g.bodyTop), "partial cell excludes covered header");
        check(g.hit(63*density,60*density,4,4,0,0) == null, "header not a body cell hit");
      }
    for (int[] size : new int[][] {{64,200},{360,44},{4,4},{0,0}}) {
      DelimitedGridGeometry g = new DelimitedGridGeometry(size[0],size[1],1,1,20);
      check(!g.hasBody && g.maximumX(4)==0 && g.maximumY(4)==0, "no-body pan does not overscroll");
      check(g.visibleWindow(4,4,640,176)==null, "no inverted no-body window");
      check(g.hit(65,45,4,4,0,0)==null && g.clippedCell(0,0,0,0)==null, "no no-body hit/AX cells");
    }
    DelimitedGridGeometry restored = new DelimitedGridGeometry(360,220,1,2,40);
    check(restored.visibleWindow(4,4,Math.min(960,restored.maximumX(4)),Math.min(264,restored.maximumY(4)))!=null, "positive resize recovers");
    DelimitedGridGeometry previous = new DelimitedGridGeometry(360,220,1,1,44);
    DelimitedGridGeometry next = new DelimitedGridGeometry(360,220,1,2,89);
    double anchored = next.focusOffsetY(previous,45,120);
    check(Math.abs((45f+120-44)/previous.rowHeight-(anchored+120-44)/next.rowHeight)<.00001,
        "pinch retains focus using measured row height");
    check(DelimitedGridGeometry.boundedZoom(.1f)==.5f && DelimitedGridGeometry.boundedZoom(9)==4, "zoom clamp unchanged");
    DelimitedGridGeometry large = new DelimitedGridGeometry(1080,736,3,4,235);
    double end = large.maximumY(1048576);
    check(end==553647524d, "million-row exact world maxY");
    DelimitedGridGeometry.Cell last=large.hit(200,735,1048576,4,0,end);
    check(last!=null && last.row==1048575, "last in-body pixel hits final supported row");
    check(large.top(1048575,end)==208f, "last row translated to local208 before Float");
    DelimitedGridGeometry.Window visible=large.visibleWindow(1048576,4,0,end);
    check(visible!=null && visible.lastRow-visible.firstRow<=1, "million-row draw remains viewport bounded");
    for (String name : new String[] {"csv","tsv"}) {
      // Files.readString/Path.of are absent from android.jar on older compileSdk levels; this is
      // the same strict UTF-8 decode (malformed input still throws, as readString does).
      String raw = StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(Files.readAllBytes(Paths.get(args[0],"delimited."+name)))).toString();
      check(raw.contains("51.00") && raw.contains("=1+1") && raw.contains("@external"), "exact fixture literals retained:"+name);
    }
    System.out.println("Android delimited assertions="+assertions+" failures="+failures);
    if (failures>0) throw new AssertionError("delimited regression failures="+failures);
  }
}
