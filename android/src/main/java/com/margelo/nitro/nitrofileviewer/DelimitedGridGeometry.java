package com.margelo.nitro.nitrofileviewer;

/** Pixel geometry consumed by native drawing, panning, hit tests and virtual accessibility. */
public final class DelimitedGridGeometry {
  public final float bodyLeft, bodyTop, bodyWidth, bodyHeight, cellWidth, rowHeight;
  public final boolean hasBody;

  public static float boundedZoom(float scale) { return Math.max(.5f, Math.min(4f, scale)); }
  public static float bodyFontSize(float systemSize, float zoom) { return systemSize * zoom; }
  public static float headerFontSize(float systemSize, float lineHeight, float availableHeight) {
    return systemSize * Math.min(1f, availableHeight / lineHeight);
  }

  public DelimitedGridGeometry(int width, int height, float density, float zoom, float scaledLineHeight) {
    float scale = zoom;
    bodyLeft = 64 * density; bodyTop = 44 * density;
    bodyWidth = Math.max(0, width - bodyLeft); bodyHeight = Math.max(0, height - bodyTop);
    hasBody = bodyWidth > 0 && bodyHeight > 0;
    cellWidth = 160 * density * scale;
    rowHeight = Math.max(44 * density * scale, scaledLineHeight + 10 * density * scale);
  }

  public double maximumX(int columns) { return hasBody ? Math.max(0, (double) columns * cellWidth - bodyWidth) : 0; }
  public double maximumY(int rows) { return hasBody ? Math.max(0, (double) rows * rowHeight - bodyHeight) : 0; }
  public float left(int column, double offset) { return (float) (bodyLeft + (double) column * cellWidth - offset); }
  public float top(int row, double offset) { return (float) (bodyTop + (double) row * rowHeight - offset); }
  public double focusOffsetX(DelimitedGridGeometry previous, double offset, float focus) {
    return (offset + focus - previous.bodyLeft) * ((double) cellWidth / previous.cellWidth) - (focus - bodyLeft);
  }
  public double focusOffsetY(DelimitedGridGeometry previous, double offset, float focus) {
    return (offset + focus - previous.bodyTop) * ((double) rowHeight / previous.rowHeight) - (focus - bodyTop);
  }

  public static final class Rect {
    public final float left, top, right, bottom;
    private Rect(float left, float top, float right, float bottom) {
      this.left = left; this.top = top; this.right = right; this.bottom = bottom;
    }
  }
  public Rect clippedCell(int row, int column, double x, double y) {
    if (!hasBody) return null;
    float left = Math.max(bodyLeft, left(column, x)), top = Math.max(bodyTop, top(row, y));
    float right = Math.min(bodyLeft + bodyWidth, left(column, x) + cellWidth);
    float bottom = Math.min(bodyTop + bodyHeight, top(row, y) + rowHeight);
    return left >= right || top >= bottom ? null : new Rect(left, top, right, bottom);
  }

  public static final class Window {
    public final int firstRow, lastRow, firstColumn, lastColumn;
    private Window(int firstRow, int lastRow, int firstColumn, int lastColumn) {
      this.firstRow = firstRow; this.lastRow = lastRow;
      this.firstColumn = firstColumn; this.lastColumn = lastColumn;
    }
  }
  public Window visibleWindow(int rows, int columns, double x, double y) {
    if (!hasBody || rows <= 0 || columns <= 0) return null;
    int firstRow = Math.max(0, (int) Math.floor(y / rowHeight));
    int firstColumn = Math.max(0, (int) Math.floor(x / cellWidth));
    int lastRow = Math.min(rows - 1, (int) Math.ceil(((double) y + bodyHeight) / rowHeight) - 1);
    int lastColumn = Math.min(columns - 1, (int) Math.ceil(((double) x + bodyWidth) / cellWidth) - 1);
    return firstRow > lastRow || firstColumn > lastColumn ? null : new Window(firstRow, lastRow, firstColumn, lastColumn);
  }
  public static final class Cell {
    public final int row, column;
    private Cell(int row, int column) { this.row = row; this.column = column; }
  }
  public Cell hit(float px, float py, int rows, int columns, double x, double y) {
    if (!hasBody || px < bodyLeft || py < bodyTop || px >= bodyLeft + bodyWidth || py >= bodyTop + bodyHeight) return null;
    int row = (int) Math.floor((py - bodyTop + y) / rowHeight);
    int column = (int) Math.floor((px - bodyLeft + x) / cellWidth);
    return row < 0 || column < 0 || row >= rows || column >= columns ? null : new Cell(row, column);
  }
}
