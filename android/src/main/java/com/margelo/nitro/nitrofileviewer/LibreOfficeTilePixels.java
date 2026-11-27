package com.margelo.nitro.nitrofileviewer;

import java.nio.ByteBuffer;

/** Converts one owned, tightly packed native tile for Android's raw ARGB_8888 copy. */
public final class LibreOfficeTilePixels {
  private static final int RGBA_8888 = 0;
  private static final int BGRA_8888 = 1;

  private LibreOfficeTilePixels() {}

  /**
   * Android's supported little-endian targets store raw ARGB_8888 as R,G,B,A bytes,
   * unlike the Java Color integer convention. Only BGRA needs a red/blue swap.
   * The returned view aliases this tile, owns no pixel allocation, and must be consumed
   * before its native tile is closed. Alpha and premultiplication are unchanged.
   * JNI supplies width*height*4 packed bytes, without a row-stride parameter.
   */
  public static ByteBuffer rgbaForBitmap(ByteBuffer source, int width, int height, int format) {
    if (format != RGBA_8888 && format != BGRA_8888) {
      throw new IllegalArgumentException("Unknown LibreOffice tile pixel format: " + format);
    }
    long pixels = (long) width * height;
    if (width <= 0 || height <= 0 || pixels > Integer.MAX_VALUE / 4) {
      throw new IllegalArgumentException("Invalid LibreOffice tile dimensions.");
    }
    int bytes = (int) pixels * 4;
    if (source.remaining() < bytes || (format == BGRA_8888 && source.isReadOnly())) {
      throw new IllegalArgumentException("LibreOffice tile bytes are incomplete or not writable.");
    }
    ByteBuffer tile = source.slice();
    tile.limit(bytes);
    if (format == BGRA_8888) {
      for (int index = 0; index < bytes; index += 4) {
        byte blue = tile.get(index);
        tile.put(index, tile.get(index + 2));
        tile.put(index + 2, blue);
      }
    }
    return tile;
  }
}
