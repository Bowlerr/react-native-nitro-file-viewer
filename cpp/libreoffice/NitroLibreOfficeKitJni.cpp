#include "NitroLibreOfficeKitJni.hpp"

#include "NitroLibreOfficeKitC.h"
#include "NitroLibreOfficeKitParsing.hpp"

#include <algorithm>
#include <array>
#include <cstdio>
#include <cstdint>
#include <cstring>
#include <limits>
#include <string>
#include <vector>

namespace margelo::nitro::fileviewer::libreoffice {
namespace {

namespace parsing = margelo::nitro::fileviewer::libreoffice::detail;

constexpr const char* kNativeClass =
    "com/margelo/nitro/nitrofileviewer/LibreOfficeNative";
constexpr const char* kExceptionClass =
    "com/margelo/nitro/nitrofileviewer/LibreOfficeNativeException";

template <typename T>
T* fromHandle(jlong handle) {
  return reinterpret_cast<T*>(static_cast<std::uintptr_t>(handle));
}

template <typename T>
jlong toHandle(T* value) {
  return static_cast<jlong>(reinterpret_cast<std::uintptr_t>(value));
}

void throwNativeError(JNIEnv* env, const NFVLOError& error) {
  jclass exceptionClass = env->FindClass(kExceptionClass);
  if (exceptionClass == nullptr) {
    env->ExceptionClear();
    jclass fallback = env->FindClass("java/lang/IllegalStateException");
    env->ThrowNew(fallback, error.message);
    env->DeleteLocalRef(fallback);
    return;
  }
  jmethodID constructor = env->GetMethodID(
      exceptionClass, "<init>", "(ILjava/lang/String;)V");
  if (constructor == nullptr) {
    env->DeleteLocalRef(exceptionClass);
    return;
  }
  jstring message = env->NewStringUTF(
      error.message[0] == '\0' ? "LibreOfficeKit operation failed." : error.message);
  jobject exception = env->NewObject(
      exceptionClass, constructor, static_cast<jint>(error.code), message);
  env->Throw(static_cast<jthrowable>(exception));
  env->DeleteLocalRef(exception);
  env->DeleteLocalRef(message);
  env->DeleteLocalRef(exceptionClass);
}

std::string stringValue(JNIEnv* env, jstring value) {
  if (value == nullptr) {
    return {};
  }
  const char* bytes = env->GetStringUTFChars(value, nullptr);
  if (bytes == nullptr) {
    return {};
  }
  std::string result(bytes);
  env->ReleaseStringUTFChars(value, bytes);
  return result;
}

jboolean isCompiled(JNIEnv*, jclass) {
  return nfv_lok_is_compiled() == 0 ? JNI_FALSE : JNI_TRUE;
}

void preflightOfficeContainer(JNIEnv* env, jclass, jstring path,
                              jlongArray rawLimits) {
  constexpr jsize kLimitCount = 13;
  if (path == nullptr || rawLimits == nullptr ||
      env->GetArrayLength(rawLimits) != kLimitCount) {
    NFVLOError error{NFV_LOK_ERROR_INVALID_CONFIGURATION,
                     "Office preflight configuration is invalid."};
    throwNativeError(env, error);
    return;
  }
  std::array<jlong, kLimitCount> values{};
  env->GetLongArrayRegion(rawLimits, 0, kLimitCount, values.data());
  if (env->ExceptionCheck())
    return;
  const auto valid32 = [&values](std::size_t index) {
    return values[index] > 0 &&
           static_cast<unsigned long long>(values[index]) <=
               std::numeric_limits<std::uint32_t>::max();
  };
  if (values[0] <= 0 || values[9] <= 0 || values[11] <= 0 ||
      !valid32(1) || !valid32(2) || !valid32(3) || !valid32(4) ||
      !valid32(5) || !valid32(6) || !valid32(7) || !valid32(8) ||
      !valid32(10) || !valid32(12)) {
    NFVLOError error{NFV_LOK_ERROR_INVALID_CONFIGURATION,
                     "Office preflight limits are invalid."};
    throwNativeError(env, error);
    return;
  }
  const auto pathValue = stringValue(env, path);
  if (pathValue.empty()) {
    NFVLOError error{NFV_LOK_ERROR_INVALID_CONFIGURATION,
                     "Office preflight source is invalid."};
    throwNativeError(env, error);
    return;
  }
  const parsing::OfficePreflightLimits limits{
      static_cast<std::uint64_t>(values[0]),
      static_cast<std::uint32_t>(values[1]),
      static_cast<std::uint32_t>(values[2]),
      static_cast<std::uint32_t>(values[3]),
      static_cast<std::uint32_t>(values[4]),
      static_cast<std::uint32_t>(values[5]),
      static_cast<std::uint32_t>(values[6]),
      static_cast<std::uint32_t>(values[7]),
      static_cast<std::uint32_t>(values[8]),
      static_cast<std::uint64_t>(values[9]),
      static_cast<std::uint32_t>(values[10]),
      static_cast<std::uint64_t>(values[11]),
      static_cast<std::uint32_t>(values[12]),
  };
  const auto result = parsing::preflightOfficeContainer(pathValue, limits);
  if (result.allowed())
    return;
  NFVLOErrorCode code = NFV_LOK_ERROR_PREFLIGHT_SECURITY_LIMIT;
  if (result.code == parsing::OfficePreflightCode::corruptedContainer) {
    code = NFV_LOK_ERROR_PREFLIGHT_CORRUPTED;
  } else if (result.code == parsing::OfficePreflightCode::processingTimeout) {
    code = NFV_LOK_ERROR_PREFLIGHT_TIMEOUT;
  } else if (result.code == parsing::OfficePreflightCode::worksheetDimensionLimit ||
             result.code == parsing::OfficePreflightCode::populatedCellLimit) {
    code = NFV_LOK_ERROR_PREFLIGHT_CELL_LIMIT;
  }
  NFVLOError error{};
  error.code = code;
  std::snprintf(error.message, NFV_LOK_ERROR_MESSAGE_CAPACITY, "%s",
                parsing::officePreflightMessage(result.code));
  throwNativeError(env, error);
}

jlong createEngine(
    JNIEnv* env,
    jclass,
    jobject existingOfficeBuffer,
    jstring initializedRuntimeLibraryPath,
    jstring installPath,
    jstring userProfileUrl,
    jstring temporaryDirectoryPath,
    jlong maxTileBytes,
    jlong maxSourceBytes,
    jlong maxDecryptionTimeMilliseconds) {
  if (maxTileBytes <= 0 ||
      static_cast<unsigned long long>(maxTileBytes) >
          std::numeric_limits<std::size_t>::max() ||
      maxSourceBytes <= 0 ||
      maxDecryptionTimeMilliseconds <= 0 ||
      static_cast<unsigned long long>(maxDecryptionTimeMilliseconds) >
          std::numeric_limits<std::uint32_t>::max()) {
    NFVLOError error{NFV_LOK_ERROR_INVALID_CONFIGURATION, "Invalid native renderer limit."};
    throwNativeError(env, error);
    return 0;
  }
  const auto install = stringValue(env, installPath);
  const auto runtimeLibraryPath = stringValue(env, initializedRuntimeLibraryPath);
  const auto profile = stringValue(env, userProfileUrl);
  const auto temporaryDirectory = stringValue(env, temporaryDirectoryPath);
  if (temporaryDirectory.empty()) {
    NFVLOError error{NFV_LOK_ERROR_INVALID_CONFIGURATION, "A private temporary directory is required."};
    throwNativeError(env, error);
    return 0;
  }
  void* existingOffice = existingOfficeBuffer == nullptr
      ? nullptr
      : env->GetDirectBufferAddress(existingOfficeBuffer);
  NFVLOEngineConfig config{
      .install_path = install.empty() ? nullptr : install.c_str(),
      .user_profile_url = profile.empty() ? nullptr : profile.c_str(),
      .max_tile_bytes = static_cast<std::size_t>(maxTileBytes),
      .existing_office = existingOffice,
      .owns_existing_office = 0,
      .temporary_directory_path = temporaryDirectory.c_str(),
      .max_source_bytes = static_cast<std::uint64_t>(maxSourceBytes),
      .max_decryption_time_milliseconds =
          static_cast<std::uint32_t>(maxDecryptionTimeMilliseconds),
  };
  NFVLOError error{};
  auto* engine = nfv_lok_engine_create_android(
      &config, runtimeLibraryPath.c_str(), &error);
  if (engine == nullptr) {
    throwNativeError(env, error);
  }
  return toHandle(engine);
}

void destroyEngine(JNIEnv*, jclass, jlong handle) {
  nfv_lok_engine_destroy(fromHandle<NFVLOEngineHandle>(handle));
}

void trimMemory(JNIEnv*, jclass, jlong handle) {
  nfv_lok_engine_trim_memory(fromHandle<NFVLOEngineHandle>(handle));
}

jlong openDocument(
    JNIEnv* env,
    jclass,
    jlong engineHandle,
    jstring fileUrl,
    jbyteArray password,
    jboolean hasPassword,
    jint maxWorksheetCount,
    jint maxRowCount,
    jint maxColumnCount,
    jint maxPopulatedCells,
    jlong maxDecompressedSizeBytes,
    jint maxRelationshipCount,
    jlong maxProcessingTimeMilliseconds) {
  if (maxDecompressedSizeBytes <= 0 || maxRelationshipCount <= 0 ||
      maxProcessingTimeMilliseconds <= 0 ||
      static_cast<unsigned long long>(maxProcessingTimeMilliseconds) >
          std::numeric_limits<std::uint32_t>::max()) {
    NFVLOError error{NFV_LOK_ERROR_INVALID_CONFIGURATION, "Invalid native import limit."};
    throwNativeError(env, error);
    return 0;
  }
  const auto url = stringValue(env, fileUrl);
  std::vector<std::uint8_t> passwordBytes;
  if (password != nullptr) {
    const jsize length = env->GetArrayLength(password);
    passwordBytes.resize(static_cast<std::size_t>(length));
    if (length > 0) {
      env->GetByteArrayRegion(
          password, 0, length, reinterpret_cast<jbyte*>(passwordBytes.data()));
    }
  }

  NFVLOError error{};
  const NFVLOOpenLimits limits{
      static_cast<std::uint32_t>(std::max(0, maxWorksheetCount)),
      static_cast<std::uint32_t>(std::max(0, maxRowCount)),
      static_cast<std::uint32_t>(std::max(0, maxColumnCount)),
      static_cast<std::uint64_t>(std::max(0, maxPopulatedCells)),
      static_cast<std::uint64_t>(maxDecompressedSizeBytes),
      static_cast<std::uint32_t>(maxRelationshipCount),
      static_cast<std::uint32_t>(maxProcessingTimeMilliseconds),
  };
  auto* document = nfv_lok_engine_open(
      fromHandle<NFVLOEngineHandle>(engineHandle),
      url.c_str(),
      passwordBytes.empty() ? nullptr : passwordBytes.data(),
      passwordBytes.size(),
      hasPassword == JNI_TRUE ? 1 : 0,
      &limits,
      &error);
  std::fill(passwordBytes.begin(), passwordBytes.end(), 0);
  if (password != nullptr) {
    const jsize length = env->GetArrayLength(password);
    std::vector<jbyte> zeros(static_cast<std::size_t>(length), 0);
    if (length > 0) {
      env->SetByteArrayRegion(password, 0, length, zeros.data());
    }
  }
  if (document == nullptr) {
    throwNativeError(env, error);
  }
  return toHandle(document);
}

void destroyDocument(JNIEnv*, jclass, jlong handle) {
  nfv_lok_document_destroy(fromHandle<NFVLODocumentHandle>(handle));
}

jlongArray documentInfo(JNIEnv* env, jclass, jlong handle) {
  NFVLODocumentInfo info{};
  NFVLOError error{};
  if (nfv_lok_document_get_info(
          fromHandle<NFVLODocumentHandle>(handle), &info, &error) == 0) {
    throwNativeError(env, error);
    return nullptr;
  }
  const jlong values[] = {
      static_cast<jlong>(info.kind),
      info.part_count,
      info.page_count,
      info.current_part,
      info.width_twips,
      info.height_twips,
      static_cast<jlong>(info.pixel_format),
  };
  jlongArray result = env->NewLongArray(7);
  if (result != nullptr) {
    env->SetLongArrayRegion(result, 0, 7, values);
  }
  return result;
}

jlongArray pageRectangle(JNIEnv* env, jclass, jlong handle, jint page) {
  NFVLOPageRectangle rectangle{};
  NFVLOError error{};
  if (nfv_lok_document_get_page_rectangle(
          fromHandle<NFVLODocumentHandle>(handle), page, &rectangle, &error) == 0) {
    throwNativeError(env, error);
    return nullptr;
  }
  const jlong values[] = {
      rectangle.x_twips,
      rectangle.y_twips,
      rectangle.width_twips,
      rectangle.height_twips,
  };
  jlongArray result = env->NewLongArray(4);
  if (result != nullptr) {
    env->SetLongArrayRegion(result, 0, 4, values);
  }
  return result;
}

jstring partName(JNIEnv* env, jclass, jlong handle, jint part) {
  char output[NFV_LOK_PART_NAME_CAPACITY]{};
  NFVLOError error{};
  if (nfv_lok_document_get_part_name(
          fromHandle<NFVLODocumentHandle>(handle),
          part,
          output,
          sizeof(output),
          &error) == 0) {
    throwNativeError(env, error);
    return nullptr;
  }
  return env->NewStringUTF(output);
}

jlongArray partInfo(JNIEnv* env, jclass, jlong handle, jint part) {
  NFVLOPartInfo info{};
  NFVLOError error{};
  if (nfv_lok_document_get_part_info(
          fromHandle<NFVLODocumentHandle>(handle), part, &info, &error) == 0) {
    throwNativeError(env, error);
    return nullptr;
  }
  const jlong values[] = {
      info.visible,
      info.selected,
      info.right_to_left,
      info.master_page_count,
      info.mode,
  };
  jlongArray result = env->NewLongArray(5);
  if (result != nullptr) {
    env->SetLongArrayRegion(result, 0, 5, values);
  }
  return result;
}

void setPart(JNIEnv* env, jclass, jlong handle, jint part) {
  NFVLOError error{};
  if (nfv_lok_document_set_part(
          fromHandle<NFVLODocumentHandle>(handle), part, &error) == 0) {
    throwNativeError(env, error);
  }
}

void setPartMode(JNIEnv* env, jclass, jlong handle, jboolean notes) {
  NFVLOError error{};
  if (nfv_lok_document_set_part_mode(
          fromHandle<NFVLODocumentHandle>(handle),
          notes == JNI_TRUE ? NFV_LOK_PART_MODE_NOTES
                            : NFV_LOK_PART_MODE_SLIDES,
          &error) == 0) {
    throwNativeError(env, error);
  }
}

jbyteArray search(
    JNIEnv* env,
    jclass,
    jlong handle,
    jstring query,
    jboolean allTables) {
  const auto queryValue = stringValue(env, query);
  NFVLOError error{};
  auto* result = nfv_lok_document_search(
      fromHandle<NFVLODocumentHandle>(handle),
      queryValue.c_str(),
      allTables == JNI_TRUE ? 1 : 0,
      &error);
  if (result == nullptr) {
    throwNativeError(env, error);
    return nullptr;
  }
  const auto size = nfv_lok_search_result_size(result);
  const auto* bytes = nfv_lok_search_result_data(result);
  if (size > static_cast<std::size_t>(std::numeric_limits<jsize>::max())) {
    nfv_lok_search_result_destroy(result);
    NFVLOError limitError{
        NFV_LOK_ERROR_RENDER_FAILED,
        "LibreOfficeKit search results exceeded the JNI limit."};
    throwNativeError(env, limitError);
    return nullptr;
  }
  jbyteArray output = env->NewByteArray(static_cast<jsize>(size));
  if (output != nullptr && size > 0) {
    env->SetByteArrayRegion(
        output,
        0,
        static_cast<jsize>(size),
        reinterpret_cast<const jbyte*>(bytes));
  }
  nfv_lok_search_result_destroy(result);
  return output;
}

void clearSearch(JNIEnv* env, jclass, jlong handle) {
  NFVLOError error{};
  if (nfv_lok_document_clear_search(
          fromHandle<NFVLODocumentHandle>(handle), &error) == 0) {
    throwNativeError(env, error);
  }
}

jbyteArray cellSelectionBytes(
    JNIEnv* env,
    NFVLOCellSelectionHandle* result,
    const NFVLOError& error) {
  if (result == nullptr) {
    throwNativeError(env, error);
    return nullptr;
  }
  const auto size = nfv_lok_cell_selection_size(result);
  const auto* bytes = nfv_lok_cell_selection_data(result);
  if (size > static_cast<std::size_t>(std::numeric_limits<jsize>::max())) {
    nfv_lok_cell_selection_destroy(result);
    NFVLOError limitError{
        NFV_LOK_ERROR_RENDER_FAILED,
        "LibreOfficeKit cell selection exceeded the JNI limit."};
    throwNativeError(env, limitError);
    return nullptr;
  }
  jbyteArray output = env->NewByteArray(static_cast<jsize>(size));
  if (output != nullptr && size > 0) {
    env->SetByteArrayRegion(
        output,
        0,
        static_cast<jsize>(size),
        reinterpret_cast<const jbyte*>(bytes));
  }
  nfv_lok_cell_selection_destroy(result);
  return output;
}

jbyteArray selectCellReference(
    JNIEnv* env,
    jclass,
    jlong handle,
    jstring reference,
    jboolean allowRange) {
  const auto referenceValue = stringValue(env, reference);
  NFVLOError error{};
  return cellSelectionBytes(
      env,
      nfv_lok_document_select_cell_reference(
          fromHandle<NFVLODocumentHandle>(handle),
          referenceValue.c_str(),
          allowRange == JNI_TRUE ? 1 : 0,
          &error),
      error);
}

jbyteArray selectCellAt(
    JNIEnv* env,
    jclass,
    jlong handle,
    jint xTwips,
    jint yTwips) {
  NFVLOError error{};
  return cellSelectionBytes(
      env,
      nfv_lok_document_select_cell_at(
          fromHandle<NFVLODocumentHandle>(handle), xTwips, yTwips, &error),
      error);
}

jbyteArray selectTextAt(
    JNIEnv* env,
    jclass,
    jlong handle,
    jint xTwips,
    jint yTwips) {
  NFVLOError error{};
  auto* result = nfv_lok_document_select_text_at(
      fromHandle<NFVLODocumentHandle>(handle), xTwips, yTwips, &error);
  if (result == nullptr) {
    throwNativeError(env, error);
    return nullptr;
  }
  const auto size = nfv_lok_text_selection_size(result);
  const auto* bytes = nfv_lok_text_selection_data(result);
  if (size > static_cast<std::size_t>(std::numeric_limits<jsize>::max())) {
    nfv_lok_text_selection_destroy(result);
    NFVLOError limitError{
        NFV_LOK_ERROR_RENDER_FAILED,
        "LibreOfficeKit text selection exceeded the JNI limit."};
    throwNativeError(env, limitError);
    return nullptr;
  }
  jbyteArray output = env->NewByteArray(static_cast<jsize>(size));
  if (output != nullptr && size > 0) {
    env->SetByteArrayRegion(
        output,
        0,
        static_cast<jsize>(size),
        reinterpret_cast<const jbyte*>(bytes));
  }
  nfv_lok_text_selection_destroy(result);
  return output;
}

jbyteArray presentationPayload(JNIEnv* env, const NFVLOPresentationQueryResult& value) {
  const std::string payload = "{\"status\":" + std::to_string(value.status)
      + ",\"targetPart\":" + std::to_string(value.target_part)
      + ",\"nextPart\":" + std::to_string(value.next_part)
      + ",\"uri\":" + parsing::jsonString(std::string(value.uri, value.uri_size))
      + ",\"text\":" + parsing::jsonString(std::string(value.text, value.text_size)) + "}";
  jbyteArray output = env->NewByteArray(static_cast<jsize>(payload.size()));
  if (output != nullptr && !payload.empty())
    env->SetByteArrayRegion(output, 0, static_cast<jsize>(payload.size()),
                           reinterpret_cast<const jbyte*>(payload.data()));
  return output;
}

jbyteArray presentationPoint(JNIEnv* env, jclass, jlong handle, jint part,
                             jboolean notes, jint x, jint y) try {
  NFVLOPresentationQueryResult value{};
  NFVLOError error{};
  if (!nfv_lok_document_presentation_point(fromHandle<NFVLODocumentHandle>(handle), part,
        notes == JNI_TRUE ? 1 : 0, x, y, &value, &error)) {
    throwNativeError(env, error);
    return nullptr;
  }
  return presentationPayload(env, value);
} catch (...) {
  const NFVLOError error{NFV_LOK_ERROR_RENDER_FAILED, "Native presentation query failed."};
  throwNativeError(env, error);
  return nullptr;
}

jbyteArray presentationNotes(JNIEnv* env, jclass, jlong handle, jint part,
                             jint current, jboolean notes) try {
  NFVLOPresentationQueryResult value{};
  NFVLOError error{};
  if (!nfv_lok_document_presentation_notes(fromHandle<NFVLODocumentHandle>(handle), part, current,
        notes == JNI_TRUE ? 1 : 0, &value, &error)) {
    throwNativeError(env, error);
    return nullptr;
  }
  return presentationPayload(env, value);
} catch (...) {
  const NFVLOError error{NFV_LOK_ERROR_RENDER_FAILED, "Native Notes query failed."};
  throwNativeError(env, error);
  return nullptr;
}

jbyteArray activateLinkAt(
    JNIEnv* env,
    jclass,
    jlong handle,
    jint xTwips,
    jint yTwips) {
  char output[NFV_LOK_HYPERLINK_CAPACITY]{};
  NFVLOError error{};
  if (nfv_lok_document_activate_link_at(
          fromHandle<NFVLODocumentHandle>(handle),
          xTwips,
          yTwips,
          output,
          sizeof(output),
          &error) == 0) {
    throwNativeError(env, error);
    return nullptr;
  }
  const auto size = std::strlen(output);
  jbyteArray result = env->NewByteArray(static_cast<jsize>(size));
  if (result != nullptr && size > 0) {
    env->SetByteArrayRegion(
        result,
        0,
        static_cast<jsize>(size),
        reinterpret_cast<const jbyte*>(output));
  }
  return result;
}

void clearSelection(JNIEnv* env, jclass, jlong handle) {
  NFVLOError error{};
  if (nfv_lok_document_clear_selection(
          fromHandle<NFVLODocumentHandle>(handle), &error) == 0) {
    throwNativeError(env, error);
  }
}

jlong renderTile(
    JNIEnv* env,
    jclass,
    jlong handle,
    jint part,
    jint pixelWidth,
    jint pixelHeight,
    jint xTwips,
    jint yTwips,
    jint widthTwips,
    jint heightTwips) {
  const NFVLOTileRequest request{
      part,
      pixelWidth,
      pixelHeight,
      xTwips,
      yTwips,
      widthTwips,
      heightTwips,
  };
  NFVLOError error{};
  auto* tile = nfv_lok_document_render_tile(
      fromHandle<NFVLODocumentHandle>(handle), &request, &error);
  if (tile == nullptr) {
    throwNativeError(env, error);
  }
  return toHandle(tile);
}

jobject tileBuffer(JNIEnv* env, jclass, jlong handle) {
  auto* tile = fromHandle<NFVLOTileHandle>(handle);
  const auto* bytes = nfv_lok_tile_data(tile);
  const auto size = nfv_lok_tile_size(tile);
  if (bytes == nullptr || size > static_cast<std::size_t>(std::numeric_limits<jlong>::max())) {
    return nullptr;
  }
  return env->NewDirectByteBuffer(
      const_cast<std::uint8_t*>(bytes), static_cast<jlong>(size));
}

jint tileWidth(JNIEnv*, jclass, jlong handle) {
  return nfv_lok_tile_width(fromHandle<NFVLOTileHandle>(handle));
}

jint tileHeight(JNIEnv*, jclass, jlong handle) {
  return nfv_lok_tile_height(fromHandle<NFVLOTileHandle>(handle));
}

jint tilePixelFormat(JNIEnv*, jclass, jlong handle) {
  return static_cast<jint>(
      nfv_lok_tile_pixel_format(fromHandle<NFVLOTileHandle>(handle)));
}

void destroyTile(JNIEnv*, jclass, jlong handle) {
  nfv_lok_tile_destroy(fromHandle<NFVLOTileHandle>(handle));
}

const JNINativeMethod kMethods[] = {
    {const_cast<char*>("nativeIsCompiled"), const_cast<char*>("()Z"), reinterpret_cast<void*>(isCompiled)},
    {const_cast<char*>("nativePreflightOfficeContainer"), const_cast<char*>("(Ljava/lang/String;[J)V"), reinterpret_cast<void*>(preflightOfficeContainer)},
    {const_cast<char*>("nativeCreateEngine"), const_cast<char*>("(Ljava/nio/ByteBuffer;Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;JJJ)J"), reinterpret_cast<void*>(createEngine)},
    {const_cast<char*>("nativeDestroyEngine"), const_cast<char*>("(J)V"), reinterpret_cast<void*>(destroyEngine)},
    {const_cast<char*>("nativeTrimMemory"), const_cast<char*>("(J)V"), reinterpret_cast<void*>(trimMemory)},
    {const_cast<char*>("nativeOpenDocument"), const_cast<char*>("(JLjava/lang/String;[BZIIIIJIJ)J"), reinterpret_cast<void*>(openDocument)},
    {const_cast<char*>("nativeDestroyDocument"), const_cast<char*>("(J)V"), reinterpret_cast<void*>(destroyDocument)},
    {const_cast<char*>("nativeDocumentInfo"), const_cast<char*>("(J)[J"), reinterpret_cast<void*>(documentInfo)},
    {const_cast<char*>("nativePartName"), const_cast<char*>("(JI)Ljava/lang/String;"), reinterpret_cast<void*>(partName)},
    {const_cast<char*>("nativePartInfo"), const_cast<char*>("(JI)[J"), reinterpret_cast<void*>(partInfo)},
    {const_cast<char*>("nativePageRectangle"), const_cast<char*>("(JI)[J"), reinterpret_cast<void*>(pageRectangle)},
    {const_cast<char*>("nativeSetPart"), const_cast<char*>("(JI)V"), reinterpret_cast<void*>(setPart)},
    {const_cast<char*>("nativeSetPartMode"), const_cast<char*>("(JZ)V"), reinterpret_cast<void*>(setPartMode)},
    {const_cast<char*>("nativeSearch"), const_cast<char*>("(JLjava/lang/String;Z)[B"), reinterpret_cast<void*>(search)},
    {const_cast<char*>("nativeClearSearch"), const_cast<char*>("(J)V"), reinterpret_cast<void*>(clearSearch)},
    {const_cast<char*>("nativeSelectCellReference"), const_cast<char*>("(JLjava/lang/String;Z)[B"), reinterpret_cast<void*>(selectCellReference)},
    {const_cast<char*>("nativeSelectCellAt"), const_cast<char*>("(JII)[B"), reinterpret_cast<void*>(selectCellAt)},
    {const_cast<char*>("nativeSelectTextAt"), const_cast<char*>("(JII)[B"), reinterpret_cast<void*>(selectTextAt)},
    {const_cast<char*>("nativeActivateLinkAt"), const_cast<char*>("(JII)[B"), reinterpret_cast<void*>(activateLinkAt)},
    {const_cast<char*>("nativePresentationPoint"), const_cast<char*>("(JIZII)[B"), reinterpret_cast<void*>(presentationPoint)},
    {const_cast<char*>("nativePresentationNotes"), const_cast<char*>("(JIIZ)[B"), reinterpret_cast<void*>(presentationNotes)},
    {const_cast<char*>("nativeClearSelection"), const_cast<char*>("(J)V"), reinterpret_cast<void*>(clearSelection)},
    {const_cast<char*>("nativeRenderTile"), const_cast<char*>("(JIIIIIII)J"), reinterpret_cast<void*>(renderTile)},
    {const_cast<char*>("nativeTileBuffer"), const_cast<char*>("(J)Ljava/nio/ByteBuffer;"), reinterpret_cast<void*>(tileBuffer)},
    {const_cast<char*>("nativeTileWidth"), const_cast<char*>("(J)I"), reinterpret_cast<void*>(tileWidth)},
    {const_cast<char*>("nativeTileHeight"), const_cast<char*>("(J)I"), reinterpret_cast<void*>(tileHeight)},
    {const_cast<char*>("nativeTilePixelFormat"), const_cast<char*>("(J)I"), reinterpret_cast<void*>(tilePixelFormat)},
    {const_cast<char*>("nativeDestroyTile"), const_cast<char*>("(J)V"), reinterpret_cast<void*>(destroyTile)},
};

}  // namespace

bool registerLibreOfficeKitNatives(JNIEnv* env) {
  jclass nativeClass = env->FindClass(kNativeClass);
  if (nativeClass == nullptr) {
    return false;
  }
  const jint result = env->RegisterNatives(
      nativeClass,
      kMethods,
      static_cast<jint>(sizeof(kMethods) / sizeof(kMethods[0])));
  env->DeleteLocalRef(nativeClass);
  return result == JNI_OK;
}

}  // namespace margelo::nitro::fileviewer::libreoffice
