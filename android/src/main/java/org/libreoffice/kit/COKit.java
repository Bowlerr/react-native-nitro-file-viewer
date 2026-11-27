package org.libreoffice.kit;

import android.content.Context;
import android.content.res.AssetManager;
import dalvik.system.BaseDexClassLoader;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;

/**
 * Minimal bootstrap for the pinned Collabora COKit runtime.
 *
 * <p>The upstream mobile engine exports JNI entry points for this exact class,
 * but its current Android source tree does not provide a Java wrapper. This
 * package deliberately implements only the initialization needed by the
 * read-only native renderer; it does not include the Collabora editor UI.</p>
 */
public final class COKit {
  private static final String ASSET_ROOT = "unpack";
  private static final String METADATA_ASSET =
      "nitro-file-viewer/engine-metadata.env";
  private static final String METADATA_MARKER =
      ".nitro-file-viewer-engine-metadata.env";
  private static final String FONT_CACHE_OPEN_TAG = "<cachedir>";
  private static final String FONT_CACHE_CLOSE_TAG = "</cachedir>";

  private static ByteBuffer officeHandle;
  private static final String runtimeLibraryPath;

  static {
    ClassLoader loader = COKit.class.getClassLoader();
    if (!(loader instanceof BaseDexClassLoader)) {
      throw new UnsatisfiedLinkError("COKit requires its Android native library loader.");
    }
    String path = ((BaseDexClassLoader) loader).findLibrary("lo-native-code");
    if (path == null || !new File(path).isAbsolute()) {
      throw new UnsatisfiedLinkError("COKit could not locate its native runtime.");
    }
    System.load(path);
    runtimeLibraryPath = path;
  }

  private COKit() {}

  /** Returns the DSO loaded by this bootstrap only for its initialized office. */
  public static synchronized String initializedRuntimeLibraryPath(
      ByteBuffer expectedOffice) throws IOException {
    if (officeHandle == null || expectedOffice != officeHandle) {
      throw new IOException("The supplied office does not belong to the initialized COKit runtime.");
    }
    return runtimeLibraryPath;
  }

  public static synchronized ByteBuffer initialize(Context context) throws IOException {
    if (officeHandle != null) {
      return officeHandle;
    }

    Context applicationContext = context.getApplicationContext();
    AssetManager assets = applicationContext.getAssets();
    File dataDirectory = new File(applicationContext.getApplicationInfo().dataDir);
    String metadata = readUtf8Asset(assets, METADATA_ASSET);
    ensureRuntimeExtracted(assets, dataDirectory, metadata);
    configurePrivateFontCache(dataDirectory);

    File userRegistry = new File(dataDirectory, "user/registrymodifications.xcu");
    putenv(
        "CONFIGURATION_LAYERS="
            + "xcsxcu:file:///assets/share/registry "
            + "res:file:///assets/share/registry "
            + "user:!"
            + userRegistry.toURI().toASCIIString());
    boolean initialized = initializeNative(
        dataDirectory.getAbsolutePath(),
        applicationContext.getCacheDir().getAbsolutePath(),
        applicationContext.getPackageResourcePath(),
        assets);
    if (!initialized) {
      throw new IOException("The offline COKit runtime could not be initialized.");
    }

    ByteBuffer handle = getCOKitHandle();
    if (handle == null || !handle.isDirect()) {
      throw new IOException("COKit did not return a direct native engine handle.");
    }
    officeHandle = handle;
    return handle;
  }

  private static void ensureRuntimeExtracted(
      AssetManager assets,
      File dataDirectory,
      String metadata) throws IOException {
    File marker = new File(dataDirectory, METADATA_MARKER);
    if (metadata.equals(readUtf8FileIfPresent(marker)) &&
        new File(dataDirectory, "program/offapi.rdb").isFile() &&
        new File(dataDirectory, "program/oovbaapi.rdb").isFile() &&
        new File(dataDirectory, "program/udkapi.rdb").isFile() &&
        new File(dataDirectory, "etc/fonts/fonts.conf").isFile()) {
      return;
    }

    copyAssetTree(assets, ASSET_ROOT, dataDirectory, dataDirectory);
    writeAtomically(marker, metadata.getBytes(StandardCharsets.UTF_8));
  }

  private static void configurePrivateFontCache(File dataDirectory) throws IOException {
    File cacheDirectory = new File(dataDirectory, "fontconfig");
    ensureContainedDirectory(cacheDirectory, dataDirectory);
    File configuration = new File(dataDirectory, "etc/fonts/fonts.conf");
    String contents = readUtf8FileIfPresent(configuration);
    int openingTag = contents.indexOf(FONT_CACHE_OPEN_TAG);
    int cachePathStart = openingTag + FONT_CACHE_OPEN_TAG.length();
    int closingTag = contents.indexOf(FONT_CACHE_CLOSE_TAG, cachePathStart);
    if (openingTag < 0 || closingTag < cachePathStart) {
      throw new IOException("The bundled font configuration has no cache directory.");
    }
    String privateCachePath = cacheDirectory.getCanonicalPath();
    if (contents.substring(cachePathStart, closingTag).equals(privateCachePath)) {
      return;
    }
    String updated = contents.substring(0, cachePathStart)
        + privateCachePath
        + contents.substring(closingTag);
    writeAtomically(configuration, updated.getBytes(StandardCharsets.UTF_8));
  }

  private static void copyAssetTree(
      AssetManager assets,
      String assetPath,
      File destination,
      File allowedRoot) throws IOException {
    String[] children = assets.list(assetPath);
    if (children == null) {
      throw new IOException("Unable to enumerate bundled runtime assets: " + assetPath);
    }
    if (children.length == 0) {
      copyAssetFile(assets, assetPath, destination, allowedRoot);
      return;
    }

    ensureContainedDirectory(destination, allowedRoot);
    for (String child : children) {
      if (child.isEmpty() || child.contains("/") || child.equals(".") || child.equals("..")) {
        throw new IOException("Invalid bundled runtime asset name.");
      }
      copyAssetTree(
          assets,
          assetPath + "/" + child,
          new File(destination, child),
          allowedRoot);
    }
  }

  private static void copyAssetFile(
      AssetManager assets,
      String assetPath,
      File destination,
      File allowedRoot) throws IOException {
    File parent = destination.getParentFile();
    if (parent == null) {
      throw new IOException("Bundled runtime asset has no destination directory.");
    }
    ensureContainedDirectory(parent, allowedRoot);
    try (InputStream input = assets.open(assetPath)) {
      File temporary = new File(parent, destination.getName() + ".nitro-tmp");
      try (FileOutputStream output = new FileOutputStream(temporary, false)) {
        byte[] buffer = new byte[16 * 1024];
        int count;
        while ((count = input.read(buffer)) != -1) {
          output.write(buffer, 0, count);
        }
        output.getFD().sync();
      } catch (IOException error) {
        //noinspection ResultOfMethodCallIgnored
        temporary.delete();
        throw error;
      }
      if (destination.exists() && !destination.delete()) {
        //noinspection ResultOfMethodCallIgnored
        temporary.delete();
        throw new IOException("Unable to replace a bundled runtime asset.");
      }
      if (!temporary.renameTo(destination)) {
        //noinspection ResultOfMethodCallIgnored
        temporary.delete();
        throw new IOException("Unable to install a bundled runtime asset.");
      }
    }
  }

  private static void ensureContainedDirectory(File directory, File allowedRoot)
      throws IOException {
    String rootPath = allowedRoot.getCanonicalPath();
    String directoryPath = directory.getCanonicalPath();
    if (!directoryPath.equals(rootPath) &&
        !directoryPath.startsWith(rootPath + File.separator)) {
      throw new IOException("Bundled runtime asset escaped app-private storage.");
    }
    if (!directory.isDirectory() && !directory.mkdirs() && !directory.isDirectory()) {
      throw new IOException("Unable to create an app-private runtime directory.");
    }
  }

  private static String readUtf8Asset(AssetManager assets, String path) throws IOException {
    try (InputStream input = assets.open(path);
         ByteArrayOutputStream output = new ByteArrayOutputStream()) {
      byte[] buffer = new byte[4096];
      int count;
      while ((count = input.read(buffer)) != -1) {
        output.write(buffer, 0, count);
      }
      return output.toString(StandardCharsets.UTF_8.name());
    }
  }

  private static String readUtf8FileIfPresent(File file) throws IOException {
    if (!file.isFile()) {
      return "";
    }
    try (InputStream input = new java.io.FileInputStream(file);
         ByteArrayOutputStream output = new ByteArrayOutputStream()) {
      byte[] buffer = new byte[4096];
      int count;
      while ((count = input.read(buffer)) != -1) {
        output.write(buffer, 0, count);
      }
      return output.toString(StandardCharsets.UTF_8.name());
    }
  }

  private static void writeAtomically(File destination, byte[] bytes) throws IOException {
    File parent = destination.getParentFile();
    if (parent == null) {
      throw new IOException("Runtime metadata has no destination directory.");
    }
    File temporary = new File(parent, destination.getName() + ".nitro-tmp");
    try (FileOutputStream output = new FileOutputStream(temporary, false)) {
      output.write(bytes);
      output.getFD().sync();
    }
    if (destination.exists() && !destination.delete()) {
      //noinspection ResultOfMethodCallIgnored
      temporary.delete();
      throw new IOException("Unable to replace runtime metadata.");
    }
    if (!temporary.renameTo(destination)) {
      //noinspection ResultOfMethodCallIgnored
      temporary.delete();
      throw new IOException("Unable to install runtime metadata.");
    }
  }

  private static native boolean initializeNative(
      String dataDir,
      String cacheDir,
      String apkFile,
      AssetManager assetManager);

  private static native ByteBuffer getCOKitHandle();

  private static native void putenv(String value);
}
