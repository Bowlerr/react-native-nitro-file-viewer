package com.margelo.nitro.nitrofileviewer;

import java.util.Arrays;
import java.util.Comparator;

/** Internal draw proof. Contains no Android objects, document text, or retained raster data. */
public final class LibreOfficeViewportReadiness {
  public static final int MAX_REQUIRED_TILES = 4096;
  private static final int TILE_SIZE = 512;
  private static final Comparator<Rect> LEFT_ORDER = new Comparator<Rect>() {
    @Override public int compare(Rect first, Rect second) {
      return Double.compare(first.left, second.left);
    }
  };

  public enum ActionKind { SEARCH, NAVIGATION, SELECTION, SPEAKER_NOTES, LINK }

  public static final class Rect {
    public final double left, top, right, bottom;

    public Rect(double left, double top, double right, double bottom) {
      this.left = left;
      this.top = top;
      this.right = right;
      this.bottom = bottom;
    }

    private boolean valid() {
      return finite(left) && finite(top) && finite(right) && finite(bottom)
          && right > left && bottom > top;
    }

    private boolean contains(Rect other) {
      return valid() && other.valid() && left <= other.left && top <= other.top
          && right >= other.right && bottom >= other.bottom;
    }

    private Rect intersect(Rect other) {
      return new Rect(Math.max(left, other.left), Math.max(top, other.top),
          Math.min(right, other.right), Math.min(bottom, other.bottom));
    }
  }

  public static final class Viewport {
    public final int generation, part, zoomBucket, width, height;
    public final double contentWidth, contentHeight, offsetX, offsetY;
    public final float originX, originY;
    public final boolean presentationMode, spreadsheet;
    public final Rect visible;

    public Viewport(int generation, int part, int zoomBucket, int width, int height,
        double contentWidth, double contentHeight, float originX, float originY,
        double offsetX, double offsetY, boolean presentationMode, Rect visible) {
      this(generation, part, zoomBucket, width, height, contentWidth, contentHeight,
          originX, originY, offsetX, offsetY, presentationMode, visible, false);
    }

    public Viewport(int generation, int part, int zoomBucket, int width, int height,
        double contentWidth, double contentHeight, float originX, float originY,
        double offsetX, double offsetY, boolean presentationMode, Rect visible, boolean spreadsheet) {
      this.generation = generation;
      this.part = part;
      this.zoomBucket = zoomBucket;
      this.width = width;
      this.height = height;
      this.contentWidth = contentWidth;
      this.contentHeight = contentHeight;
      this.originX = originX;
      this.originY = originY;
      this.offsetX = offsetX;
      this.offsetY = offsetY;
      this.presentationMode = presentationMode;
      this.spreadsheet = spreadsheet;
      this.visible = visible;
    }

    private boolean valid() {
      return generation >= 0 && part >= 0 && zoomBucket > 0 && width > 0 && height > 0
          && finite(contentWidth) && contentWidth > 0 && finite(contentHeight)
          && contentHeight > 0 && finite(originX) && finite(originY)
          && finite(offsetX) && offsetX >= 0 && finite(offsetY) && offsetY >= 0
          && visible != null && visible.valid();
    }

    private String geometry() {
      if (visible == null) return "0";
      return generation + ":" + part + ":" + zoomBucket + ":" + width + ":" + height
          + ":" + bits(contentWidth) + ":" + bits(contentHeight) + ":" + bits(originX)
          + ":" + bits(originY) + ":" + bits(offsetX) + ":" + bits(offsetY)
          + ":" + (presentationMode ? "1" : "0") + ":" + (spreadsheet ? "1" : "0") + ":" + bits(visible.left)
          + ":" + bits(visible.top) + ":" + bits(visible.right) + ":" + bits(visible.bottom);
    }
  }

  public static final class ActionTicket {
    private final ActionKind kind;
    private final long epoch;

    private ActionTicket(ActionKind kind, long epoch) {
      this.kind = kind;
      this.epoch = epoch;
    }
  }

  public static final class StateTicket {
    private final LibreOfficeViewportReadiness owner;
    private final long revision;
    private final String signature;

    private StateTicket(LibreOfficeViewportReadiness owner, long revision, String signature) {
      this.owner = owner;
      this.revision = revision;
      this.signature = signature;
    }
  }

  public static final class DrawTicket {
    private final StateTicket state;
    private final Viewport viewport;
    private final Rect required, clip;
    private final int firstColumn, firstRow, columns, rows;
    private final Rect[] drawn;
    private int count;
    private boolean incompatibleDuplicate;

    private DrawTicket(StateTicket state, Viewport viewport, Rect required, Rect clip,
        int firstColumn, int firstRow, int columns, int rows) {
      this.state = state;
      this.viewport = viewport;
      this.required = required;
      this.clip = clip;
      this.firstColumn = firstColumn;
      this.firstRow = firstRow;
      this.columns = columns;
      this.rows = rows;
      this.drawn = new Rect[columns * rows];
    }
  }

  public static final class Snapshot {
    public final String instanceId, revision, actionEpoch, signature;
    public final int pendingActions, requiredTiles, drawnTiles;
    public final boolean complete, failed, closed;

    private Snapshot(String instanceId, long revision, long actionEpoch, String signature,
        int pendingActions, boolean complete, boolean failed, boolean closed,
        int requiredTiles, int drawnTiles) {
      this.instanceId = instanceId;
      this.revision = Long.toString(revision);
      this.actionEpoch = Long.toString(actionEpoch);
      this.signature = signature;
      this.pendingActions = pendingActions;
      this.complete = complete;
      this.failed = failed;
      this.closed = closed;
      this.requiredTiles = requiredTiles;
      this.drawnTiles = drawnTiles;
    }
  }

  private final String instanceId;
  private final ActionTicket[] pending = new ActionTicket[ActionKind.values().length];
  private long revision = 1, actionEpoch;
  private String geometry = "0";
  private DrawTicket activeDraw;
  private int requiredTiles, drawnTiles;
  private boolean complete, failed, closed;

  public LibreOfficeViewportReadiness(String instanceId) {
    if (instanceId == null || instanceId.length() == 0) {
      throw new IllegalArgumentException("A viewport instance identity is required.");
    }
    this.instanceId = instanceId;
  }

  public ActionTicket beginAction(ActionKind kind) {
    if (closed || kind == null) return null;
    if (actionEpoch == Long.MAX_VALUE) { close(); return null; }
    ActionTicket ticket = new ActionTicket(kind, ++actionEpoch);
    pending[kind.ordinal()] = ticket;
    failed = false;
    invalidateViewport();
    return ticket;
  }

  public boolean commitAction(ActionTicket ticket) {
    if (!current(ticket)) return false;
    pending[ticket.kind.ordinal()] = null;
    invalidateViewport();
    return true;
  }

  public boolean cancelAction(ActionTicket ticket) {
    return commitAction(ticket);
  }

  public boolean failAction(ActionTicket ticket) {
    if (!current(ticket)) return false;
    pending[ticket.kind.ordinal()] = null;
    invalidateViewport();
    failed = true;
    return true;
  }

  public void invalidateViewport() {
    if (closed) return;
    if (revision == Long.MAX_VALUE) { close(); return; }
    revision++;
    clearProof();
  }

  public StateTicket stateTicket() {
    return new StateTicket(this, revision, signature());
  }

  /** Non-mutating request check for delivery after pan/zoom/action changes. */
  public boolean isCurrentState(StateTicket ticket) {
    return current(ticket);
  }

  public boolean failState(StateTicket ticket) {
    if (!current(ticket)) return false;
    clearProof();
    failed = true;
    return true;
  }

  public void observeViewport(Viewport viewport) {
    if (closed) return;
    String nextGeometry = viewport == null ? "0" : viewport.geometry();
    if (!geometry.equals(nextGeometry)) {
      geometry = nextGeometry;
      invalidateViewport();
    }
  }

  public DrawTicket beginDraw(Viewport viewport, Rect drawClip) {
    if (closed) return null;
    observeViewport(viewport);
    clearProof();
    if (closed || viewport == null || !viewport.valid() || drawClip == null
        || !drawClip.valid()) return null;
    Rect visible = viewport.visible.intersect(new Rect(0, 0, viewport.width, viewport.height));
    Rect document = new Rect((double) viewport.originX - viewport.offsetX,
        (double) viewport.originY - viewport.offsetY,
        (double) viewport.originX - viewport.offsetX + viewport.contentWidth,
        (double) viewport.originY - viewport.offsetY + viewport.contentHeight);
    Rect required = visible.intersect(document);
    if (!visible.valid() || !required.valid()) return null;
    double startX = (required.left + viewport.offsetX - viewport.originX) / TILE_SIZE;
    double startY = (required.top + viewport.offsetY - viewport.originY) / TILE_SIZE;
    double endX = (required.right + viewport.offsetX - viewport.originX) / TILE_SIZE;
    double endY = (required.bottom + viewport.offsetY - viewport.originY) / TILE_SIZE;
    // Tile indices stay int; physical coordinates multiply in float, not overflowing int.
    double limit = Integer.MAX_VALUE;
    if (startX < 0 || startY < 0 || endX > limit || endY > limit) return null;
    int firstColumn = (int) Math.floor(startX), firstRow = (int) Math.floor(startY);
    int columns = (int) Math.ceil(endX) - firstColumn;
    int rows = (int) Math.ceil(endY) - firstRow;
    if (columns <= 0 || rows <= 0 || columns > MAX_REQUIRED_TILES
        || rows > MAX_REQUIRED_TILES || (long) columns * rows > MAX_REQUIRED_TILES) return null;
    requiredTiles = columns * rows;
    activeDraw = new DrawTicket(stateTicket(), viewport, required, drawClip,
        firstColumn, firstRow, columns, rows);
    return activeDraw;
  }

  /** Call only after drawBitmap; dimensions are the actual unscaled raster footprint. */
  public void tileDrawn(DrawTicket ticket, int column, int row,
      int bitmapWidth, int bitmapHeight) {
    if (!current(ticket) || bitmapWidth <= 0 || bitmapHeight <= 0
        || bitmapWidth > TILE_SIZE || bitmapHeight > TILE_SIZE) return;
    int x = column - ticket.firstColumn, y = row - ticket.firstRow;
    if (x < 0 || y < 0 || x >= ticket.columns || y >= ticket.rows) return;
    int index = y * ticket.columns + x;
    Viewport v = ticket.viewport;
    // Match the existing float drawBitmap coordinates, not an idealized tile rectangle.
    float left = v.spreadsheet ? (float) (v.originX + column * (double) TILE_SIZE - v.offsetX)
        : v.originX + column * (float) TILE_SIZE - (float) v.offsetX;
    float top = v.spreadsheet ? (float) (v.originY + row * (double) TILE_SIZE - v.offsetY)
        : v.originY + row * (float) TILE_SIZE - (float) v.offsetY;
    // SkRect::MakeXYWH stores float x + width and y + height before union comparisons.
    float right = left + bitmapWidth;
    float bottom = top + bitmapHeight;
    Rect raster = new Rect(left, top, right, bottom)
        .intersect(ticket.required).intersect(ticket.clip);
    if (!raster.valid()) return;
    Rect previous = ticket.drawn[index];
    if (previous != null) {
      if (previous.contains(raster)) return;
      // Native onDraw paints each key once. Do not turn incomparable duplicate
      // rectangles into a bounding box that could manufacture painted corners.
      if (!raster.contains(previous)) {
        ticket.incompatibleDuplicate = true;
        return;
      }
    } else {
      ticket.count++;
    }
    ticket.drawn[index] = raster;
    drawnTiles = ticket.count;
  }

  /** Call after all overlays; never called from cache publication or worker completion. */
  public boolean finishDraw(DrawTicket ticket) {
    if (!current(ticket)) return false;
    Rect visible = ticket.viewport.visible.intersect(
        new Rect(0, 0, ticket.viewport.width, ticket.viewport.height));
    complete = !failed && pendingCount() == 0 && ticket.clip.contains(visible)
        && !ticket.incompatibleDuplicate && ticket.drawn.length > 0
        && ticket.count == ticket.drawn.length && coversRequiredRegion(ticket);
    return complete;
  }

  /** Exact rectangular union coverage, without an epsilon or retained pixel data. */
  private static boolean coversRequiredRegion(DrawTicket ticket) {
    Rect required = ticket.required;
    double[] edges = new double[ticket.drawn.length * 2 + 2];
    int edgeCount = 0;
    edges[edgeCount++] = required.top;
    edges[edgeCount++] = required.bottom;
    for (Rect raster : ticket.drawn) {
      if (raster == null) return false;
      edges[edgeCount++] = raster.top;
      edges[edgeCount++] = raster.bottom;
    }
    Arrays.sort(edges, 0, edgeCount);
    Rect[] intervals = new Rect[ticket.drawn.length];
    for (int index = 1; index < edgeCount; index++) {
      double top = edges[index - 1], bottom = edges[index];
      if (bottom <= top) continue;
      int intervalCount = 0;
      for (Rect raster : ticket.drawn) {
        if (raster.top <= top && raster.bottom >= bottom) {
          intervals[intervalCount++] = raster;
        }
      }
      Arrays.sort(intervals, 0, intervalCount, LEFT_ORDER);
      double reached = required.left;
      for (int interval = 0; interval < intervalCount && reached < required.right; interval++) {
        Rect raster = intervals[interval];
        if (raster.left > reached) return false;
        reached = Math.max(reached, raster.right);
      }
      if (reached < required.right) return false;
    }
    return true;
  }

  public Snapshot snapshot() {
    return new Snapshot(instanceId, revision, actionEpoch, signature(), pendingCount(),
        complete && !closed && !failed && pendingCount() == 0, failed, closed,
        requiredTiles, drawnTiles);
  }

  public void close() {
    if (closed) return;
    closed = true;
    if (revision < Long.MAX_VALUE) revision++;
    Arrays.fill(pending, null);
    clearProof();
  }

  private boolean current(ActionTicket ticket) {
    return !closed && ticket != null && pending[ticket.kind.ordinal()] == ticket
        && ticket.epoch > 0;
  }

  private boolean current(StateTicket ticket) {
    return !closed && ticket != null && ticket.owner == this && ticket.revision == revision
        && ticket.signature.equals(signature());
  }

  private boolean current(DrawTicket ticket) {
    return ticket != null && ticket == activeDraw && current(ticket.state);
  }

  private int pendingCount() {
    int count = 0;
    for (ActionTicket ticket : pending) if (ticket != null) count++;
    return count;
  }

  private String signature() { return "v1:" + revision + ":" + actionEpoch + ":" + geometry; }

  private void clearProof() {
    activeDraw = null;
    complete = false;
    requiredTiles = 0;
    drawnTiles = 0;
  }

  private static boolean finite(double value) {
    return !Double.isNaN(value) && !Double.isInfinite(value);
  }

  private static String bits(float value) { return Integer.toHexString(Float.floatToIntBits(value)); }
  private static String bits(double value) { return Long.toHexString(Double.doubleToLongBits(value)); }
}
