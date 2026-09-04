#include <jni.h>
#include "nitrofileviewerOnLoad.hpp"
#include "libreoffice/NitroLibreOfficeKitJni.hpp"

#include <fbjni/fbjni.h>


JNIEXPORT jint JNICALL JNI_OnLoad(JavaVM* vm, void*) {
  const jint version = facebook::jni::initialize(vm, []() {
    margelo::nitro::nitrofileviewer::registerAllNatives();
  });
  if (version == JNI_ERR) {
    return JNI_ERR;
  }
  JNIEnv* env = nullptr;
  if (vm->GetEnv(reinterpret_cast<void**>(&env), JNI_VERSION_1_6) != JNI_OK ||
      env == nullptr ||
      !margelo::nitro::fileviewer::libreoffice::registerLibreOfficeKitNatives(env)) {
    return JNI_ERR;
  }
  return version;
}
