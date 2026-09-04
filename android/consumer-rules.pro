# PdfiumNative uses name-based JNI exports and must retain its package, class,
# and native method names when a consuming application enables shrinking.
-keep class com.margelo.nitro.nitrofileviewer.PdfiumNative {
  native <methods>;
}

# The LibreOffice bridge registers its methods and constructs its typed native
# exception through exact JNI binary names. These names are part of the native
# ABI and must survive a consuming application's R8/minification step.
-keep class com.margelo.nitro.nitrofileviewer.LibreOfficeNative {
  native <methods>;
}
-keep class com.margelo.nitro.nitrofileviewer.LibreOfficeNativeException {
  <init>(int, java.lang.String);
}
