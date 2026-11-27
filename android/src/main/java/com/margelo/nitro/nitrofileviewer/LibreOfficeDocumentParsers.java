package com.margelo.nitro.nitrofileviewer;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Owns unknown worker JSON; source-space bounds stay double until viewport translation. */
public final class LibreOfficeDocumentParsers {
  private LibreOfficeDocumentParsers() {}

  public static final class CellSelection {
    public final String address, displayValue, formula, linkUri;
    public final LibreOfficeCanvasGeometry.Rect rectangle;
    private CellSelection(JSONObject root, LibreOfficeCanvasGeometry.Rect rectangle) {
      this.address = root.optString("address"); this.displayValue = root.optString("displayValue");
      this.formula = root.optString("formula"); this.linkUri = root.optString("linkUri");
      this.rectangle = rectangle;
    }
  }

  public static final class SearchHit {
    public final int part;
    public final List<LibreOfficeCanvasGeometry.Rect> rectangles;
    private SearchHit(int part, List<LibreOfficeCanvasGeometry.Rect> rectangles) {
      this.part = part; this.rectangles = rectangles;
    }
  }

  private static LibreOfficeCanvasGeometry.Rect rectangle(double x, double y, double width,
      double height, boolean precise) {
    if (!precise) { x = (float) x; y = (float) y; width = (float) width; height = (float) height; }
    if (!Double.isFinite(x) || !Double.isFinite(y) || !Double.isFinite(width) || !Double.isFinite(height)
        || x < 0 || y < 0 || width <= 0 || height <= 0) return null;
    double right = precise ? x + width : (float) ((float) x + (float) width);
    double bottom = precise ? y + height : (float) ((float) y + (float) height);
    if (!Double.isFinite(right) || !Double.isFinite(bottom)) return null;
    return new LibreOfficeCanvasGeometry.Rect(x, y, right, bottom);
  }

  public static CellSelection parseCellSelection(byte[] payload) throws JSONException {
    if (payload.length == 0) return null;
    JSONObject root = new JSONObject(new String(payload, StandardCharsets.UTF_8));
    JSONArray values = root.optJSONArray("rectangle");
    if (values == null || values.length() != 4) return null;
    LibreOfficeCanvasGeometry.Rect rectangle = rectangle(values.optDouble(0, Double.NaN),
        values.optDouble(1, Double.NaN), values.optDouble(2, Double.NaN), values.optDouble(3, Double.NaN), true);
    return rectangle == null ? null : new CellSelection(root, rectangle);
  }

  public static List<SearchHit> parseSearchHits(byte[] payload, boolean precise) throws JSONException {
    if (payload.length == 0) return Collections.emptyList();
    JSONArray selections = new JSONObject(new String(payload, StandardCharsets.UTF_8))
        .optJSONArray("searchResultSelection");
    if (selections == null) return Collections.emptyList();
    List<SearchHit> hits = new ArrayList<>();
    for (int index = 0; index < Math.min(selections.length(), 10000); index++) {
      JSONObject selection = selections.optJSONObject(index);
      if (selection == null) continue;
      int part;
      try { part = Integer.parseInt(selection.optString("part")); }
      catch (NumberFormatException invalidPart) { continue; }
      if (part < 0) continue;
      List<LibreOfficeCanvasGeometry.Rect> rectangles = new ArrayList<>();
      for (String encoded : selection.optString("rectangles").split(";")) {
        String[] values = encoded.split(",", -1);
        if (values.length != 4) continue;
        LibreOfficeCanvasGeometry.Rect rect;
        try {
          rect = rectangle(Double.parseDouble(values[0].trim()), Double.parseDouble(values[1].trim()),
              Double.parseDouble(values[2].trim()), Double.parseDouble(values[3].trim()), precise);
        } catch (NumberFormatException invalidCoordinate) { continue; }
        if (rect != null) rectangles.add(rect);
      }
      if (!rectangles.isEmpty()) hits.add(new SearchHit(part, rectangles));
    }
    return hits;
  }
}
