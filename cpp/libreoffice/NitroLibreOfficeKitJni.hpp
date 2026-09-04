#pragma once

#include <jni.h>

namespace margelo::nitro::fileviewer::libreoffice {

/** Registers the small Android-only JNI facade over NitroLibreOfficeKitC. */
bool registerLibreOfficeKitNatives(JNIEnv* env);

}  // namespace margelo::nitro::fileviewer::libreoffice
