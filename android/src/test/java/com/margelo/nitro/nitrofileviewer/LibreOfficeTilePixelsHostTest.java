package com.margelo.nitro.nitrofileviewer;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.Arrays;

/** JVM checks of the actual production byte converter, not an Android Bitmap substitute. */
public final class LibreOfficeTilePixelsHostTest {
  private static int assertions;

  private static void check(boolean condition, String message) {
    assertions++;
    if (!condition) throw new AssertionError(message);
  }

  private static void invalid(Runnable action) {
    assertions++;
    try {
      action.run();
    } catch (IllegalArgumentException expected) {
      return;
    }
    throw new AssertionError("Invalid boundary was accepted");
  }

  public static void main(String[] args) {
    // Odd-width, two-row tightly packed tile: opaque red, blue, fixture navy,
    // asymmetric premultiplied partial alpha, transparent and neutral controls.
    int[][] rgba = {
      {255, 0, 0, 255}, {0, 0, 255, 255}, {11, 37, 69, 255},
      {128, 64, 32, 128}, {0, 0, 0, 0}, {106, 106, 106, 255}
    };
    for (int format = 0; format < 2; format++) {
      for (boolean direct : new boolean[] {false, true}) {
        for (ByteOrder order : new ByteOrder[] {ByteOrder.BIG_ENDIAN, ByteOrder.LITTLE_ENDIAN}) {
          int prefix = 5, bytes = 24, suffix = 7;
          ByteBuffer source = direct ? ByteBuffer.allocateDirect(prefix + bytes + suffix)
              : ByteBuffer.allocate(prefix + bytes + suffix);
          source.order(order);
          for (int i = 0; i < source.capacity(); i++) source.put(i, (byte) 0xa5);
          for (int pixel = 0; pixel < rgba.length; pixel++) {
            for (int channel = 0; channel < 4; channel++) {
              int producerChannel = format == 1 && channel < 3 ? 2 - channel : channel;
              source.put(prefix + pixel * 4 + channel, (byte) rgba[pixel][producerChannel]);
            }
          }
          source.position(prefix);
          source.limit(prefix + bytes + 3); // Valid extra bytes must never be copied or mutated.
          ByteBuffer result = LibreOfficeTilePixels.rgbaForBitmap(source, 3, 2, format);
          check(result.position() == 0 && result.remaining() == bytes, "bounded copy view");
          check(result.isDirect() == direct, "no replacement pixel allocation");
          check(source.position() == prefix && source.limit() == prefix + bytes + 3,
              "caller position and valid limit preserved");
          check(source.order() == order, "caller byte order preserved");
          for (int pixel = 0; pixel < rgba.length; pixel++) {
            for (int channel = 0; channel < 4; channel++) {
              check((result.get(pixel * 4 + channel) & 255) == rgba[pixel][channel],
                  "format=" + format + " pixel=" + pixel + " channel=" + channel);
            }
          }
          ByteBuffer all = source.duplicate();
          all.clear();
          for (int i = 0; i < prefix; i++) check(all.get(i) == (byte) 0xa5, "prefix sentinel");
          for (int i = prefix + bytes; i < all.capacity(); i++) {
            check(all.get(i) == (byte) 0xa5, "suffix sentinel");
          }
          // The production result aliases owned input; conversion allocated no full-tile copy.
          result.put(0, (byte) 7);
          check(all.get(prefix) == 7, "tile view aliases owned bytes");
        }
      }
    }

    ByteBuffer sliced = ByteBuffer.wrap(new byte[] {9, 9, 69, 37, 11, -1, 9, 9});
    sliced.position(2);
    sliced.limit(6);
    ByteBuffer rgbaSlice = LibreOfficeTilePixels.rgbaForBitmap(sliced.slice(), 1, 1, 1);
    check(rgbaSlice.get(0) == 11 && rgbaSlice.get(2) == 69, "sliced native range");

    ByteBuffer readOnly = ByteBuffer.wrap(new byte[] {1, 2, 3, 4}).asReadOnlyBuffer();
    check(LibreOfficeTilePixels.rgbaForBitmap(readOnly, 1, 1, 0).isReadOnly(),
        "RGBA does not require writes");
    invalid(() -> LibreOfficeTilePixels.rgbaForBitmap(readOnly, 1, 1, 1));
    ByteBuffer source = ByteBuffer.wrap(new byte[] {1, 2, 3, 4, 5, 6, 7, 8});
    byte[] original = source.array().clone();
    invalid(() -> LibreOfficeTilePixels.rgbaForBitmap(source, 1, 1, -1));
    invalid(() -> LibreOfficeTilePixels.rgbaForBitmap(source, 1, 1, 2));
    invalid(() -> LibreOfficeTilePixels.rgbaForBitmap(source, 0, 1, 0));
    invalid(() -> LibreOfficeTilePixels.rgbaForBitmap(source, 1, -1, 1));
    invalid(() -> LibreOfficeTilePixels.rgbaForBitmap(source, Integer.MAX_VALUE, Integer.MAX_VALUE, 0));
    invalid(() -> LibreOfficeTilePixels.rgbaForBitmap(source, 536870912, 1, 0));
    source.limit(3);
    invalid(() -> LibreOfficeTilePixels.rgbaForBitmap(source, 1, 1, 1));
    check(Arrays.equals(source.array(), original), "invalid requests never modify source bytes");
    check(source.position() == 0 && source.limit() == 3, "invalid caller range preserved");
    System.out.println("Production tile-byte assertions=" + assertions + " failures=0");
    System.out.println("Android Bitmap/getPixel, worker roundtrip and real rendered fixture NOT EXECUTED");
  }
}
