package com.margelo.nitro.nitrofileviewer;

/** Shared physical-pixel geometry; no Android objects, raster storage or sheet traversal. */
public final class LibreOfficeCanvasGeometry {
  private LibreOfficeCanvasGeometry() {}

  public static double widthPixels(boolean spreadsheet, long widthTwips,
      int viewportWidth, float density, float zoom) {
    if (!spreadsheet) return Math.max(1f, viewportWidth * zoom);
    return Math.max(1d, Math.max(1L, widthTwips) * (96d / 1440d) * density * zoom);
  }

  public static double heightPixels(boolean spreadsheet, long widthTwips,
      long heightTwips, double contentWidth) {
    if (!spreadsheet) {
      return Math.max(1f, (float) contentWidth * (float) heightTwips / (float) Math.max(1L, widthTwips));
    }
    return Math.max(1d, contentWidth * ((double) heightTwips / Math.max(1L, widthTwips)));
  }

  public static float zoomAfterPartChange(boolean spreadsheet, float zoom) {
    return spreadsheet ? zoom : 1f;
  }

  public static double offsetAfterZoom(boolean spreadsheet, double offset, float focus, float oldZoom, float newZoom) {
    if (!spreadsheet) return ((float) offset + focus) * (newZoom / oldZoom) - focus;
    return (offset + focus) * ((double) newZoom / oldZoom) - focus;
  }

  public static double offsetAfterCenteredZoom(double offset, double focus,
      double oldZoom, double newZoom, double oldOrigin, double newOrigin) {
    return newOrigin + (offset + focus - oldOrigin) * (newZoom / oldZoom) - focus;
  }

  public static double tilePosition(int index, int size) {
    return index * (double) size;
  }

  public static double panOffset(boolean spreadsheet, double offset, float distance) {
    return spreadsheet ? offset + distance : (float) offset + distance;
  }

  public static double offsetPixels(boolean spreadsheet, long twips, long documentTwips, double contentPixels) {
    double value = (double) Math.max(0L, twips) / Math.max(1L, documentTwips) * contentPixels;
    return spreadsheet ? value : (float) value;
  }

  public static double clampOffset(boolean spreadsheet, double offset, double contentPixels, int viewportPixels) {
    if (!spreadsheet) return Math.max(0f, Math.min((float) offset, Math.max(0f, (float) contentPixels - viewportPixels)));
    return Math.max(0d, Math.min(offset, Math.max(0d, contentPixels - viewportPixels)));
  }

  public static float localPixels(boolean spreadsheet, double pixel, double offset, float origin) {
    return spreadsheet ? (float) (pixel - offset + origin) : origin + (float) pixel - (float) offset;
  }

  public static float localTwips(boolean spreadsheet, double twips, long documentTwips,
      double pixels, double offset, float origin) {
    if (!spreadsheet) return origin + (float) twips / (float) Math.max(1L, documentTwips) * (float) pixels - (float) offset;
    return (float) (twips / Math.max(1L, documentTwips) * pixels - offset + origin);
  }

  public static final class Rect {
    public final double left, top, right, bottom;
    public Rect(double left, double top, double right, double bottom) {
      this.left = left; this.top = top; this.right = right; this.bottom = bottom;
    }
  }

  public static boolean containsPoint(double x, double y, double width, double height) {
    return x >= 0 && y >= 0 && x <= width && y <= height;
  }

  public static final class TileRange {
    public final int first, last;
    private TileRange(int first, int last) { this.first = first; this.last = last; }
  }

  public static TileRange visibleTiles(double offset, int viewportPixels, double contentPixels, int size) {
    double first = Math.max(0d, Math.floor((double) offset / size));
    double last = Math.min(Math.ceil((double) contentPixels / size) - 1,
        Math.ceil(((double) offset + viewportPixels) / size) - 1);
    if (last < first || last >= Integer.MAX_VALUE) return null;
    return new TileRange((int) first, (int) last);
  }

  /** The caller has already clipped the point to the document, not viewport blank space. */
  public static Integer coordinateTwips(double pixel, double extent, long documentTwips) {
    long value = (long) ((double) pixel / extent * documentTwips);
    return value >= 0 && value <= Math.min(documentTwips, Integer.MAX_VALUE) ? (int) value : null;
  }

  public static final class Tile {
    public final int xTwips, yTwips, widthTwips, heightTwips, pixelWidth, pixelHeight;

    private Tile(int x, int y, int width, int height, int pixelWidth, int pixelHeight) {
      this.xTwips = x;
      this.yTwips = y;
      this.widthTwips = width;
      this.heightTwips = height;
      this.pixelWidth = pixelWidth;
      this.pixelHeight = pixelHeight;
    }
  }

  /** Round only the raster footprint outward; keep the native interval inside source bounds. */
  public static Tile spreadsheetTile(long widthTwips, long heightTwips,
      double contentWidth, double contentHeight, int column, int row, int size) {
    double left = tilePosition(column, size), top = tilePosition(row, size);
    double right = Math.min(contentWidth, left + size);
    double bottom = Math.min(contentHeight, top + size);
    if (widthTwips <= 0 || heightTwips <= 0 || left < 0 || top < 0
        || right <= left || bottom <= top) return null;
    long x = (long) Math.floor(left / contentWidth * widthTwips);
    long y = (long) Math.floor(top / contentHeight * heightTwips);
    long endX = Math.min(widthTwips, (long) Math.ceil(right / contentWidth * widthTwips));
    long endY = Math.min(heightTwips, (long) Math.ceil(bottom / contentHeight * heightTwips));
    if (x < 0 || y < 0 || endX > Integer.MAX_VALUE || endY > Integer.MAX_VALUE
        || endX <= x || endY <= y) return null;
    return new Tile((int) x, (int) y, (int) (endX - x), (int) (endY - y),
        (int) Math.ceil(right - left), (int) Math.ceil(bottom - top));
  }
}
