#include <android/bitmap.h>
#include <dlfcn.h>
#include <fcntl.h>
#include <jni.h>
#include <sys/stat.h>
#include <unistd.h>

#include <algorithm>
#include <cstddef>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <limits>
#include <memory>
#include <mutex>
#include <string>
#include <unordered_set>
#include <utility>
#include <vector>

namespace {

using PdfDocument = void*;
using PdfPage = void*;
using PdfTextPage = void*;
using PdfBitmap = void*;
using PdfBookmark = void*;
using PdfDestination = void*;
using PdfLink = void*;
using PdfAction = void*;
using PdfSearch = void*;

struct PdfFileAccess {
  unsigned long fileLength;
  int (*getBlock)(void*, unsigned long, unsigned char*, unsigned long);
  void* parameter;
};

struct PdfRect {
  float left;
  float bottom;
  float right;
  float top;
};

struct ViewerRect {
  float left;
  float top;
  float right;
  float bottom;
};

struct OutlineEntry {
  std::u16string title;
  int page;
  int depth;
};

struct LinkEntry {
  ViewerRect bounds;
  std::string uri;
  int destinationPage;
};

struct PdfiumApi {
  void* library = nullptr;
  void (*initLibrary)() = nullptr;
  PdfDocument (*loadCustomDocument)(PdfFileAccess*, const char*) = nullptr;
  unsigned long (*getLastError)() = nullptr;
  void (*closeDocument)(PdfDocument) = nullptr;
  int (*getPageCount)(PdfDocument) = nullptr;
  unsigned long (*getMetaText)(PdfDocument, const char*, void*, unsigned long) = nullptr;
  unsigned long (*getUserPermissions)(PdfDocument) = nullptr;
  int (*getSecurityRevision)(PdfDocument) = nullptr;

  PdfBookmark (*bookmarkFirstChild)(PdfDocument, PdfBookmark) = nullptr;
  PdfBookmark (*bookmarkNextSibling)(PdfDocument, PdfBookmark) = nullptr;
  unsigned long (*bookmarkTitle)(PdfBookmark, void*, unsigned long) = nullptr;
  PdfDestination (*bookmarkDestination)(PdfDocument, PdfBookmark) = nullptr;
  int (*destinationPageIndex)(PdfDocument, PdfDestination) = nullptr;

  PdfPage (*loadPage)(PdfDocument, int) = nullptr;
  void (*closePage)(PdfPage) = nullptr;
  float (*pageWidth)(PdfPage) = nullptr;
  float (*pageHeight)(PdfPage) = nullptr;
  int (*pageToDevice)(PdfPage, int, int, int, int, int, double, double, int*, int*) = nullptr;
  int (*deviceToPage)(PdfPage, int, int, int, int, int, int, int, double*, double*) = nullptr;

  PdfBitmap (*bitmapCreate)(int, int, int, void*, int) = nullptr;
  void (*bitmapDestroy)(PdfBitmap) = nullptr;
  void (*bitmapFill)(PdfBitmap, int, int, int, int, unsigned long) = nullptr;
  void (*renderPage)(PdfBitmap, PdfPage, int, int, int, int, int, int) = nullptr;

  int (*linkEnumerate)(PdfPage, int*, PdfLink*) = nullptr;
  int (*linkRect)(PdfLink, PdfRect*) = nullptr;
  PdfDestination (*linkDestination)(PdfDocument, PdfLink) = nullptr;
  PdfAction (*linkAction)(PdfLink) = nullptr;
  unsigned long (*actionType)(PdfAction) = nullptr;
  PdfDestination (*actionDestination)(PdfDocument, PdfAction) = nullptr;
  unsigned long (*actionUri)(PdfDocument, PdfAction, char*, unsigned long) = nullptr;

  PdfTextPage (*textLoadPage)(PdfPage) = nullptr;
  void (*textClosePage)(PdfTextPage) = nullptr;
  int (*textCountChars)(PdfTextPage) = nullptr;
  int (*textGetText)(PdfTextPage, int, int, unsigned short*) = nullptr;
  unsigned int (*textGetUnicode)(PdfTextPage, int) = nullptr;
  int (*textCharIndexAtPosition)(PdfTextPage, double, double, double, double) = nullptr;
  int (*textCountRects)(PdfTextPage, int, int) = nullptr;
  int (*textGetRect)(PdfTextPage, int, double*, double*, double*, double*) = nullptr;
  PdfSearch (*textFindStart)(PdfTextPage, const unsigned short*, unsigned long, int) = nullptr;
  int (*textFindNext)(PdfSearch) = nullptr;
  int (*textFindIndex)(PdfSearch) = nullptr;
  int (*textFindCount)(PdfSearch) = nullptr;
  void (*textFindClose)(PdfSearch) = nullptr;
};

struct Session {
  int descriptor = -1;
  std::uint64_t length = 0;
  PdfFileAccess access{};
  PdfDocument document = nullptr;
  std::mutex mutex;
  std::vector<OutlineEntry> outline;
  std::vector<LinkEntry> links;
  std::vector<std::vector<ViewerRect>> searchResults;
  std::u16string selectedText;
  std::vector<ViewerRect> selectionBounds;

  ~Session();
};

constexpr unsigned long kPdfErrorPassword = 4;
constexpr unsigned long kPdfErrorSecurity = 5;
constexpr int kPdfBitmapBgra = 4;
constexpr int kPdfRenderAnnotations = 0x01;
constexpr int kPdfReverseByteOrder = 0x10;
constexpr unsigned long kPdfActionUri = 3;
constexpr int kMaximumMetadataCharacters = 4096;
constexpr int kMaximumUriBytes = 8192;
constexpr int kMaximumPasswordBytes = 65536;
constexpr size_t kMaximumReadBlockBytes = 1024 * 1024;

std::once_flag gLibraryOnce;
PdfiumApi gApi;
bool gApiAvailable = false;
std::mutex gSessionsMutex;
std::unordered_set<Session*> gSessions;
thread_local unsigned long gLastError = 0;

template <typename Function>
bool loadSymbol(Function& output, const char* name) {
  output = reinterpret_cast<Function>(dlsym(gApi.library, name));
  return output != nullptr;
}

void loadApi() {
  gApi.library = dlopen("libpdfium.so", RTLD_NOW | RTLD_LOCAL);
  if (gApi.library == nullptr) return;
  bool loaded = true;
#define NFV_PDFIUM_SYMBOL(field, name) loaded = loadSymbol(gApi.field, name) && loaded
  NFV_PDFIUM_SYMBOL(initLibrary, "FPDF_InitLibrary");
  NFV_PDFIUM_SYMBOL(loadCustomDocument, "FPDF_LoadCustomDocument");
  NFV_PDFIUM_SYMBOL(getLastError, "FPDF_GetLastError");
  NFV_PDFIUM_SYMBOL(closeDocument, "FPDF_CloseDocument");
  NFV_PDFIUM_SYMBOL(getPageCount, "FPDF_GetPageCount");
  NFV_PDFIUM_SYMBOL(getMetaText, "FPDF_GetMetaText");
  NFV_PDFIUM_SYMBOL(getUserPermissions, "FPDF_GetDocUserPermissions");
  NFV_PDFIUM_SYMBOL(getSecurityRevision, "FPDF_GetSecurityHandlerRevision");
  NFV_PDFIUM_SYMBOL(bookmarkFirstChild, "FPDFBookmark_GetFirstChild");
  NFV_PDFIUM_SYMBOL(bookmarkNextSibling, "FPDFBookmark_GetNextSibling");
  NFV_PDFIUM_SYMBOL(bookmarkTitle, "FPDFBookmark_GetTitle");
  NFV_PDFIUM_SYMBOL(bookmarkDestination, "FPDFBookmark_GetDest");
  NFV_PDFIUM_SYMBOL(destinationPageIndex, "FPDFDest_GetDestPageIndex");
  NFV_PDFIUM_SYMBOL(loadPage, "FPDF_LoadPage");
  NFV_PDFIUM_SYMBOL(closePage, "FPDF_ClosePage");
  NFV_PDFIUM_SYMBOL(pageWidth, "FPDF_GetPageWidthF");
  NFV_PDFIUM_SYMBOL(pageHeight, "FPDF_GetPageHeightF");
  NFV_PDFIUM_SYMBOL(pageToDevice, "FPDF_PageToDevice");
  NFV_PDFIUM_SYMBOL(deviceToPage, "FPDF_DeviceToPage");
  NFV_PDFIUM_SYMBOL(bitmapCreate, "FPDFBitmap_CreateEx");
  NFV_PDFIUM_SYMBOL(bitmapDestroy, "FPDFBitmap_Destroy");
  NFV_PDFIUM_SYMBOL(bitmapFill, "FPDFBitmap_FillRect");
  NFV_PDFIUM_SYMBOL(renderPage, "FPDF_RenderPageBitmap");
  NFV_PDFIUM_SYMBOL(linkEnumerate, "FPDFLink_Enumerate");
  NFV_PDFIUM_SYMBOL(linkRect, "FPDFLink_GetAnnotRect");
  NFV_PDFIUM_SYMBOL(linkDestination, "FPDFLink_GetDest");
  NFV_PDFIUM_SYMBOL(linkAction, "FPDFLink_GetAction");
  NFV_PDFIUM_SYMBOL(actionType, "FPDFAction_GetType");
  NFV_PDFIUM_SYMBOL(actionDestination, "FPDFAction_GetDest");
  NFV_PDFIUM_SYMBOL(actionUri, "FPDFAction_GetURIPath");
  NFV_PDFIUM_SYMBOL(textLoadPage, "FPDFText_LoadPage");
  NFV_PDFIUM_SYMBOL(textClosePage, "FPDFText_ClosePage");
  NFV_PDFIUM_SYMBOL(textCountChars, "FPDFText_CountChars");
  NFV_PDFIUM_SYMBOL(textGetText, "FPDFText_GetText");
  NFV_PDFIUM_SYMBOL(textGetUnicode, "FPDFText_GetUnicode");
  NFV_PDFIUM_SYMBOL(textCharIndexAtPosition, "FPDFText_GetCharIndexAtPos");
  NFV_PDFIUM_SYMBOL(textCountRects, "FPDFText_CountRects");
  NFV_PDFIUM_SYMBOL(textGetRect, "FPDFText_GetRect");
  NFV_PDFIUM_SYMBOL(textFindStart, "FPDFText_FindStart");
  NFV_PDFIUM_SYMBOL(textFindNext, "FPDFText_FindNext");
  NFV_PDFIUM_SYMBOL(textFindIndex, "FPDFText_GetSchResultIndex");
  NFV_PDFIUM_SYMBOL(textFindCount, "FPDFText_GetSchCount");
  NFV_PDFIUM_SYMBOL(textFindClose, "FPDFText_FindClose");
#undef NFV_PDFIUM_SYMBOL
  if (!loaded) return;
  gApi.initLibrary();
  gApiAvailable = true;
}

Session::~Session() {
  if (document != nullptr && gApi.closeDocument != nullptr) {
    gApi.closeDocument(document);
    document = nullptr;
  }
  if (descriptor >= 0) {
    ::close(descriptor);
    descriptor = -1;
  }
}

class ScopedPage {
 public:
  explicit ScopedPage(PdfPage value) : value_(value) {}
  ~ScopedPage() {
    if (value_ != nullptr) gApi.closePage(value_);
  }
  PdfPage get() const { return value_; }

 private:
  PdfPage value_;
};

class ScopedTextPage {
 public:
  explicit ScopedTextPage(PdfTextPage value) : value_(value) {}
  ~ScopedTextPage() {
    if (value_ != nullptr) gApi.textClosePage(value_);
  }
  PdfTextPage get() const { return value_; }

 private:
  PdfTextPage value_;
};

class ScopedBitmap {
 public:
  explicit ScopedBitmap(PdfBitmap value) : value_(value) {}
  ~ScopedBitmap() {
    if (value_ != nullptr) gApi.bitmapDestroy(value_);
  }
  PdfBitmap get() const { return value_; }

 private:
  PdfBitmap value_;
};

class ScopedSearch {
 public:
  explicit ScopedSearch(PdfSearch value) : value_(value) {}
  ~ScopedSearch() {
    if (value_ != nullptr) gApi.textFindClose(value_);
  }
  PdfSearch get() const { return value_; }

 private:
  PdfSearch value_;
};

void throwIllegalState(JNIEnv* env, const char* message) {
  jclass type = env->FindClass("java/lang/IllegalStateException");
  if (type != nullptr) env->ThrowNew(type, message);
}

Session* sessionFor(JNIEnv* env, jlong handle) {
  auto* session = reinterpret_cast<Session*>(handle);
  std::lock_guard<std::mutex> lock(gSessionsMutex);
  if (session == nullptr || gSessions.find(session) == gSessions.end()) {
    throwIllegalState(env, "The Pdfium session is closed.");
    return nullptr;
  }
  return session;
}

int readBlock(void* parameter, unsigned long position, unsigned char* output, unsigned long size) {
  auto* session = static_cast<Session*>(parameter);
  if (session == nullptr || output == nullptr) return 0;
  const std::uint64_t start = position;
  const std::uint64_t count = size;
  if (start > session->length || count > session->length - start) return 0;
  std::uint64_t offset = 0;
  while (offset < count) {
    const size_t chunk = static_cast<size_t>(std::min<std::uint64_t>(
        count - offset,
        kMaximumReadBlockBytes));
    const ssize_t read = pread(
        session->descriptor,
        output + static_cast<size_t>(offset),
        chunk,
        static_cast<off_t>(start + offset));
    if (read <= 0) return 0;
    offset += static_cast<std::uint64_t>(read);
  }
  return 1;
}

std::u16string metadata(Session& session, const char* key) {
  const unsigned long required = gApi.getMetaText(session.document, key, nullptr, 0);
  const unsigned long maximumBytes = static_cast<unsigned long>(kMaximumMetadataCharacters + 1) * 2;
  if (required <= 2 || required > maximumBytes || required % 2 != 0) return {};
  std::vector<unsigned short> buffer(required / 2);
  if (gApi.getMetaText(session.document, key, buffer.data(), required) != required) return {};
  while (!buffer.empty() && buffer.back() == 0) buffer.pop_back();
  if (!buffer.empty() && buffer.back() >= 0xD800 && buffer.back() <= 0xDBFF) buffer.pop_back();
  return std::u16string(buffer.begin(), buffer.end());
}

jstring toJavaString(JNIEnv* env, const std::u16string& value) {
  return env->NewString(
      reinterpret_cast<const jchar*>(value.data()),
      static_cast<jsize>(value.size()));
}

jstring toJavaString(JNIEnv* env, const std::string& value) {
  return env->NewStringUTF(value.c_str());
}

bool pageDimensions(PdfPage page, float& width, float& height) {
  width = gApi.pageWidth(page);
  height = gApi.pageHeight(page);
  return std::isfinite(width) && std::isfinite(height) && width > 0 && height > 0;
}

ViewerRect mapRect(PdfPage page, float pageWidth, float pageHeight, const PdfRect& rect) {
  const int width = std::max(1, static_cast<int>(std::ceil(pageWidth)));
  const int height = std::max(1, static_cast<int>(std::ceil(pageHeight)));
  int firstX = 0;
  int firstY = 0;
  int secondX = 0;
  int secondY = 0;
  gApi.pageToDevice(page, 0, 0, width, height, 0, rect.left, rect.top, &firstX, &firstY);
  gApi.pageToDevice(page, 0, 0, width, height, 0, rect.right, rect.bottom, &secondX, &secondY);
  return ViewerRect{
      static_cast<float>(std::min(firstX, secondX)),
      static_cast<float>(std::min(firstY, secondY)),
      static_cast<float>(std::max(firstX, secondX)),
      static_cast<float>(std::max(firstY, secondY))};
}

std::vector<ViewerRect> textRects(
    PdfPage page,
    PdfTextPage textPage,
    int start,
    int count,
    int maximumRectangles,
    float pageWidth,
    float pageHeight) {
  std::vector<ViewerRect> output;
  const int available = std::max(0, gApi.textCountRects(textPage, start, count));
  output.reserve(static_cast<size_t>(std::min(available, maximumRectangles)));
  for (int index = 0; index < available && index < maximumRectangles; ++index) {
    double left = 0;
    double top = 0;
    double right = 0;
    double bottom = 0;
    if (gApi.textGetRect(textPage, index, &left, &top, &right, &bottom) == 0) continue;
    output.push_back(mapRect(
        page,
        pageWidth,
        pageHeight,
        PdfRect{static_cast<float>(left), static_cast<float>(bottom),
                static_cast<float>(right), static_cast<float>(top)}));
  }
  return output;
}

std::u16string textRange(PdfTextPage textPage, int start, int count, int maximumCharacters) {
  const int bounded = std::clamp(count, 0, maximumCharacters);
  if (bounded == 0) return {};
  std::vector<unsigned short> buffer(static_cast<size_t>(bounded) + 1, 0);
  const int returned = gApi.textGetText(textPage, start, bounded, buffer.data());
  if (returned <= 0) return {};
  size_t length = static_cast<size_t>(std::min(returned, bounded));
  while (length > 0 && buffer[length - 1] == 0) --length;
  if (length > 0 && buffer[length - 1] >= 0xD800 && buffer[length - 1] <= 0xDBFF) --length;
  return std::u16string(buffer.begin(), buffer.begin() + static_cast<std::ptrdiff_t>(length));
}

bool isWordCharacter(unsigned int character) {
  if (character >= 0x80) {
    return character != 0x00A0 && character != 0x2000 && character != 0x2001 &&
        character != 0x2002 && character != 0x2003 && character != 0x2009 &&
        character != 0x2028 && character != 0x2029 && character != 0x3000;
  }
  return (character >= 'a' && character <= 'z') ||
      (character >= 'A' && character <= 'Z') ||
      (character >= '0' && character <= '9') || character == '_';
}

void collectBookmarks(
    Session& session,
    PdfBookmark bookmark,
    int depth,
    int maximumItems,
    int maximumDepth,
    int maximumTitleCharacters,
    int& remainingNodes,
    std::unordered_set<PdfBookmark>& visited) {
  PdfBookmark current = bookmark;
  while (
      current != nullptr &&
      remainingNodes > 0 &&
      static_cast<int>(session.outline.size()) < maximumItems) {
    if (!visited.insert(current).second) return;
    --remainingNodes;
    const unsigned long required = gApi.bookmarkTitle(current, nullptr, 0);
    std::u16string title;
    const unsigned long maximumBytes = static_cast<unsigned long>(maximumTitleCharacters + 1) * 2;
    if (required > 2 && required <= maximumBytes && required % 2 == 0) {
      std::vector<unsigned short> buffer(required / 2);
      if (gApi.bookmarkTitle(current, buffer.data(), required) == required) {
        while (!buffer.empty() && buffer.back() == 0) buffer.pop_back();
        if (!buffer.empty() && buffer.back() >= 0xD800 && buffer.back() <= 0xDBFF) buffer.pop_back();
        title.assign(buffer.begin(), buffer.end());
      }
    }
    PdfDestination destination = gApi.bookmarkDestination(session.document, current);
    const int page = destination == nullptr
        ? -1
        : gApi.destinationPageIndex(session.document, destination);
    if (!title.empty() && page >= 0 && page < gApi.getPageCount(session.document)) {
      session.outline.push_back(OutlineEntry{std::move(title), page, depth});
    }
    if (depth < maximumDepth && static_cast<int>(session.outline.size()) < maximumItems) {
      collectBookmarks(
          session,
          gApi.bookmarkFirstChild(session.document, current),
          depth + 1,
          maximumItems,
          maximumDepth,
          maximumTitleCharacters,
          remainingNodes,
          visited);
    }
    current = gApi.bookmarkNextSibling(session.document, current);
  }
}

jfloatArray rectArray(JNIEnv* env, const std::vector<ViewerRect>& rectangles) {
  jfloatArray output = env->NewFloatArray(static_cast<jsize>(rectangles.size() * 4));
  if (output == nullptr || rectangles.empty()) return output;
  std::vector<jfloat> values(rectangles.size() * 4);
  for (size_t index = 0; index < rectangles.size(); ++index) {
    values[index * 4] = rectangles[index].left;
    values[index * 4 + 1] = rectangles[index].top;
    values[index * 4 + 2] = rectangles[index].right;
    values[index * 4 + 3] = rectangles[index].bottom;
  }
  env->SetFloatArrayRegion(output, 0, static_cast<jsize>(values.size()), values.data());
  return output;
}

}  // namespace

extern "C" JNIEXPORT jlong JNICALL
Java_com_margelo_nitro_nitrofileviewer_PdfiumNative_open(
    JNIEnv* env,
    jobject,
    jint descriptor,
    jbyteArray password) {
  std::call_once(gLibraryOnce, loadApi);
  gLastError = 0;
  if (!gApiAvailable) return 0;
  auto session = std::make_unique<Session>();
  session->descriptor = dup(descriptor);
  if (session->descriptor < 0) return 0;
  struct stat information {};
  if (fstat(session->descriptor, &information) != 0 || information.st_size <= 0) return 0;
  session->length = static_cast<std::uint64_t>(information.st_size);
  if (session->length > static_cast<std::uint64_t>(std::numeric_limits<unsigned long>::max())) {
    return 0;
  }
  session->access.fileLength = static_cast<unsigned long>(session->length);
  session->access.getBlock = readBlock;
  session->access.parameter = session.get();
  std::vector<char> passwordBytes;
  const char* passwordPointer = nullptr;
  if (password != nullptr) {
    const jsize length = env->GetArrayLength(password);
    if (length < 0 || length > kMaximumPasswordBytes) {
      gLastError = kPdfErrorSecurity;
      return 0;
    }
    passwordBytes.resize(static_cast<size_t>(length) + 1, 0);
    env->GetByteArrayRegion(
        password,
        0,
        length,
        reinterpret_cast<jbyte*>(passwordBytes.data()));
    if (std::find(passwordBytes.begin(), passwordBytes.end() - 1, '\0') !=
        passwordBytes.end() - 1) {
      std::fill(passwordBytes.begin(), passwordBytes.end(), 0);
      gLastError = kPdfErrorSecurity;
      return 0;
    }
    passwordPointer = passwordBytes.data();
  }
  session->document = gApi.loadCustomDocument(&session->access, passwordPointer);
  std::fill(passwordBytes.begin(), passwordBytes.end(), 0);
  if (session->document == nullptr) {
    gLastError = gApi.getLastError();
    return 0;
  }
  if (gApi.getPageCount(session->document) <= 0) {
    gLastError = 3;
    return 0;
  }
  Session* handle = session.release();
  {
    std::lock_guard<std::mutex> lock(gSessionsMutex);
    gSessions.insert(handle);
  }
  return reinterpret_cast<jlong>(handle);
}

extern "C" JNIEXPORT jint JNICALL
Java_com_margelo_nitro_nitrofileviewer_PdfiumNative_lastError(JNIEnv*, jobject) {
  return static_cast<jint>(gLastError);
}

extern "C" JNIEXPORT void JNICALL
Java_com_margelo_nitro_nitrofileviewer_PdfiumNative_close(
    JNIEnv*,
    jobject,
    jlong handle) {
  auto* session = reinterpret_cast<Session*>(handle);
  if (session == nullptr) return;
  {
    std::lock_guard<std::mutex> lock(gSessionsMutex);
    if (gSessions.erase(session) == 0) return;
  }
  delete session;
}

extern "C" JNIEXPORT jint JNICALL
Java_com_margelo_nitro_nitrofileviewer_PdfiumNative_pageCount(
    JNIEnv* env,
    jobject,
    jlong handle) {
  Session* session = sessionFor(env, handle);
  if (session == nullptr) return 0;
  std::lock_guard<std::mutex> lock(session->mutex);
  return gApi.getPageCount(session->document);
}

extern "C" JNIEXPORT jfloatArray JNICALL
Java_com_margelo_nitro_nitrofileviewer_PdfiumNative_pageSize(
    JNIEnv* env,
    jobject,
    jlong handle,
    jint pageIndex) {
  Session* session = sessionFor(env, handle);
  if (session == nullptr) return nullptr;
  std::lock_guard<std::mutex> lock(session->mutex);
  ScopedPage page(gApi.loadPage(session->document, pageIndex));
  float width = 0;
  float height = 0;
  if (page.get() == nullptr || !pageDimensions(page.get(), width, height)) return env->NewFloatArray(0);
  const jfloat values[] = {width, height};
  jfloatArray result = env->NewFloatArray(2);
  if (result != nullptr) env->SetFloatArrayRegion(result, 0, 2, values);
  return result;
}

extern "C" JNIEXPORT jboolean JNICALL
Java_com_margelo_nitro_nitrofileviewer_PdfiumNative_renderPage(
    JNIEnv* env,
    jobject,
    jlong handle,
    jint pageIndex,
    jobject bitmap) {
  Session* session = sessionFor(env, handle);
  if (session == nullptr || bitmap == nullptr) return JNI_FALSE;
  std::lock_guard<std::mutex> lock(session->mutex);
  ScopedPage page(gApi.loadPage(session->document, pageIndex));
  if (page.get() == nullptr) return JNI_FALSE;
  AndroidBitmapInfo information{};
  if (AndroidBitmap_getInfo(env, bitmap, &information) != ANDROID_BITMAP_RESULT_SUCCESS ||
      information.format != ANDROID_BITMAP_FORMAT_RGBA_8888 ||
      information.width == 0 || information.height == 0) {
    return JNI_FALSE;
  }
  void* pixels = nullptr;
  if (AndroidBitmap_lockPixels(env, bitmap, &pixels) != ANDROID_BITMAP_RESULT_SUCCESS) {
    return JNI_FALSE;
  }
  {
    ScopedBitmap pdfBitmap(gApi.bitmapCreate(
        static_cast<int>(information.width),
        static_cast<int>(information.height),
        kPdfBitmapBgra,
        pixels,
        static_cast<int>(information.stride)));
    if (pdfBitmap.get() == nullptr) {
      AndroidBitmap_unlockPixels(env, bitmap);
      return JNI_FALSE;
    }
    gApi.bitmapFill(
        pdfBitmap.get(),
        0,
        0,
        static_cast<int>(information.width),
        static_cast<int>(information.height),
        0xFFFFFFFFUL);
    gApi.renderPage(
        pdfBitmap.get(),
        page.get(),
        0,
        0,
        static_cast<int>(information.width),
        static_cast<int>(information.height),
        0,
        kPdfRenderAnnotations | kPdfReverseByteOrder);
  }
  AndroidBitmap_unlockPixels(env, bitmap);
  return JNI_TRUE;
}

extern "C" JNIEXPORT jstring JNICALL
Java_com_margelo_nitro_nitrofileviewer_PdfiumNative_title(
    JNIEnv* env,
    jobject,
    jlong handle) {
  Session* session = sessionFor(env, handle);
  if (session == nullptr) return nullptr;
  std::lock_guard<std::mutex> lock(session->mutex);
  return toJavaString(env, metadata(*session, "Title"));
}

extern "C" JNIEXPORT jstring JNICALL
Java_com_margelo_nitro_nitrofileviewer_PdfiumNative_author(
    JNIEnv* env,
    jobject,
    jlong handle) {
  Session* session = sessionFor(env, handle);
  if (session == nullptr) return nullptr;
  std::lock_guard<std::mutex> lock(session->mutex);
  return toJavaString(env, metadata(*session, "Author"));
}

extern "C" JNIEXPORT jlong JNICALL
Java_com_margelo_nitro_nitrofileviewer_PdfiumNative_userPermissions(
    JNIEnv* env,
    jobject,
    jlong handle) {
  Session* session = sessionFor(env, handle);
  if (session == nullptr) return 0;
  std::lock_guard<std::mutex> lock(session->mutex);
  return static_cast<jlong>(gApi.getUserPermissions(session->document));
}

extern "C" JNIEXPORT jint JNICALL
Java_com_margelo_nitro_nitrofileviewer_PdfiumNative_securityRevision(
    JNIEnv* env,
    jobject,
    jlong handle) {
  Session* session = sessionFor(env, handle);
  if (session == nullptr) return -1;
  std::lock_guard<std::mutex> lock(session->mutex);
  return gApi.getSecurityRevision(session->document);
}

extern "C" JNIEXPORT jint JNICALL
Java_com_margelo_nitro_nitrofileviewer_PdfiumNative_loadOutline(
    JNIEnv* env,
    jobject,
    jlong handle,
    jint maximumItems,
    jint maximumDepth,
    jint maximumTitleCharacters) {
  Session* session = sessionFor(env, handle);
  if (session == nullptr) return 0;
  std::lock_guard<std::mutex> lock(session->mutex);
  session->outline.clear();
  const int itemLimit = std::clamp(maximumItems, 0, 4096);
  const int depthLimit = std::clamp(maximumDepth, 0, 32);
  const int titleLimit = std::clamp(maximumTitleCharacters, 1, 4096);
  if (itemLimit > 0 && depthLimit > 0) {
    int remainingNodes = itemLimit;
    std::unordered_set<PdfBookmark> visited;
    visited.reserve(static_cast<size_t>(itemLimit));
    collectBookmarks(
        *session,
        gApi.bookmarkFirstChild(session->document, nullptr),
        0,
        itemLimit,
        depthLimit,
        titleLimit,
        remainingNodes,
        visited);
  }
  return static_cast<jint>(session->outline.size());
}

extern "C" JNIEXPORT jobjectArray JNICALL
Java_com_margelo_nitro_nitrofileviewer_PdfiumNative_outlineTitles(
    JNIEnv* env,
    jobject,
    jlong handle) {
  Session* session = sessionFor(env, handle);
  if (session == nullptr) return nullptr;
  std::lock_guard<std::mutex> lock(session->mutex);
  jclass stringClass = env->FindClass("java/lang/String");
  jobjectArray output = env->NewObjectArray(
      static_cast<jsize>(session->outline.size()), stringClass, nullptr);
  for (size_t index = 0; output != nullptr && index < session->outline.size(); ++index) {
    jstring value = toJavaString(env, session->outline[index].title);
    env->SetObjectArrayElement(output, static_cast<jsize>(index), value);
    env->DeleteLocalRef(value);
  }
  return output;
}

extern "C" JNIEXPORT jintArray JNICALL
Java_com_margelo_nitro_nitrofileviewer_PdfiumNative_outlinePages(
    JNIEnv* env,
    jobject,
    jlong handle) {
  Session* session = sessionFor(env, handle);
  if (session == nullptr) return nullptr;
  std::lock_guard<std::mutex> lock(session->mutex);
  std::vector<jint> values;
  values.reserve(session->outline.size());
  for (const auto& entry : session->outline) values.push_back(entry.page);
  jintArray output = env->NewIntArray(static_cast<jsize>(values.size()));
  if (output != nullptr && !values.empty()) {
    env->SetIntArrayRegion(output, 0, static_cast<jsize>(values.size()), values.data());
  }
  return output;
}

extern "C" JNIEXPORT jintArray JNICALL
Java_com_margelo_nitro_nitrofileviewer_PdfiumNative_outlineDepths(
    JNIEnv* env,
    jobject,
    jlong handle) {
  Session* session = sessionFor(env, handle);
  if (session == nullptr) return nullptr;
  std::lock_guard<std::mutex> lock(session->mutex);
  std::vector<jint> values;
  values.reserve(session->outline.size());
  for (const auto& entry : session->outline) values.push_back(entry.depth);
  jintArray output = env->NewIntArray(static_cast<jsize>(values.size()));
  if (output != nullptr && !values.empty()) {
    env->SetIntArrayRegion(output, 0, static_cast<jsize>(values.size()), values.data());
  }
  return output;
}

extern "C" JNIEXPORT jint JNICALL
Java_com_margelo_nitro_nitrofileviewer_PdfiumNative_loadLinks(
    JNIEnv* env,
    jobject,
    jlong handle,
    jint pageIndex,
    jint maximumLinks) {
  Session* session = sessionFor(env, handle);
  if (session == nullptr) return 0;
  std::lock_guard<std::mutex> lock(session->mutex);
  session->links.clear();
  const int limit = std::clamp(maximumLinks, 0, 4096);
  ScopedPage page(gApi.loadPage(session->document, pageIndex));
  float pageWidth = 0;
  float pageHeight = 0;
  if (limit == 0 || page.get() == nullptr || !pageDimensions(page.get(), pageWidth, pageHeight)) {
    return 0;
  }
  int position = 0;
  PdfLink link = nullptr;
  while (static_cast<int>(session->links.size()) < limit &&
         gApi.linkEnumerate(page.get(), &position, &link) != 0 && link != nullptr) {
    PdfRect rect{};
    if (gApi.linkRect(link, &rect) == 0) continue;
    int destinationPage = -1;
    std::string uri;
    PdfDestination destination = gApi.linkDestination(session->document, link);
    if (destination != nullptr) {
      destinationPage = gApi.destinationPageIndex(session->document, destination);
    } else {
      PdfAction action = gApi.linkAction(link);
      if (action != nullptr && gApi.actionType(action) == kPdfActionUri) {
        const unsigned long required = gApi.actionUri(session->document, action, nullptr, 0);
        if (required > 1 && required <= static_cast<unsigned long>(kMaximumUriBytes + 1)) {
          std::vector<char> buffer(required, 0);
          const unsigned long written = gApi.actionUri(
              session->document,
              action,
              buffer.data(),
              static_cast<unsigned long>(buffer.size()));
          if (written > 0) uri.assign(buffer.data(), strnlen(buffer.data(), buffer.size()));
          if (std::any_of(uri.begin(), uri.end(), [](unsigned char character) {
                return character < 0x20 || character > 0x7E;
              })) {
            uri.clear();
          }
        }
      } else if (action != nullptr) {
        destination = gApi.actionDestination(session->document, action);
        if (destination != nullptr) {
          destinationPage = gApi.destinationPageIndex(session->document, destination);
        }
      }
    }
    const int pageCount = gApi.getPageCount(session->document);
    if (uri.empty() && (destinationPage < 0 || destinationPage >= pageCount)) continue;
    session->links.push_back(LinkEntry{
        mapRect(page.get(), pageWidth, pageHeight, rect),
        std::move(uri),
        destinationPage});
  }
  return static_cast<jint>(session->links.size());
}

extern "C" JNIEXPORT jfloatArray JNICALL
Java_com_margelo_nitro_nitrofileviewer_PdfiumNative_linkBounds(
    JNIEnv* env,
    jobject,
    jlong handle) {
  Session* session = sessionFor(env, handle);
  if (session == nullptr) return nullptr;
  std::lock_guard<std::mutex> lock(session->mutex);
  std::vector<ViewerRect> rectangles;
  rectangles.reserve(session->links.size());
  for (const auto& link : session->links) rectangles.push_back(link.bounds);
  return rectArray(env, rectangles);
}

extern "C" JNIEXPORT jobjectArray JNICALL
Java_com_margelo_nitro_nitrofileviewer_PdfiumNative_linkUris(
    JNIEnv* env,
    jobject,
    jlong handle) {
  Session* session = sessionFor(env, handle);
  if (session == nullptr) return nullptr;
  std::lock_guard<std::mutex> lock(session->mutex);
  jclass stringClass = env->FindClass("java/lang/String");
  jobjectArray output = env->NewObjectArray(
      static_cast<jsize>(session->links.size()), stringClass, nullptr);
  for (size_t index = 0; output != nullptr && index < session->links.size(); ++index) {
    jstring value = toJavaString(env, session->links[index].uri);
    env->SetObjectArrayElement(output, static_cast<jsize>(index), value);
    env->DeleteLocalRef(value);
  }
  return output;
}

extern "C" JNIEXPORT jintArray JNICALL
Java_com_margelo_nitro_nitrofileviewer_PdfiumNative_linkDestinations(
    JNIEnv* env,
    jobject,
    jlong handle) {
  Session* session = sessionFor(env, handle);
  if (session == nullptr) return nullptr;
  std::lock_guard<std::mutex> lock(session->mutex);
  std::vector<jint> values;
  values.reserve(session->links.size());
  for (const auto& link : session->links) values.push_back(link.destinationPage);
  jintArray output = env->NewIntArray(static_cast<jsize>(values.size()));
  if (output != nullptr && !values.empty()) {
    env->SetIntArrayRegion(output, 0, static_cast<jsize>(values.size()), values.data());
  }
  return output;
}

extern "C" JNIEXPORT jstring JNICALL
Java_com_margelo_nitro_nitrofileviewer_PdfiumNative_pageText(
    JNIEnv* env,
    jobject,
    jlong handle,
    jint pageIndex,
    jint maximumCharacters) {
  Session* session = sessionFor(env, handle);
  if (session == nullptr) return nullptr;
  std::lock_guard<std::mutex> lock(session->mutex);
  ScopedPage page(gApi.loadPage(session->document, pageIndex));
  if (page.get() == nullptr) return env->NewStringUTF("");
  ScopedTextPage textPage(gApi.textLoadPage(page.get()));
  if (textPage.get() == nullptr) return env->NewStringUTF("");
  const int count = std::max(0, gApi.textCountChars(textPage.get()));
  return toJavaString(
      env,
      textRange(textPage.get(), 0, count, std::clamp(maximumCharacters, 0, 16384)));
}

extern "C" JNIEXPORT jint JNICALL
Java_com_margelo_nitro_nitrofileviewer_PdfiumNative_searchPage(
    JNIEnv* env,
    jobject,
    jlong handle,
    jint pageIndex,
    jstring query,
    jint maximumMatches,
    jint maximumRectangles) {
  Session* session = sessionFor(env, handle);
  if (session == nullptr || query == nullptr) return 0;
  const jsize queryLength = env->GetStringLength(query);
  const jchar* queryCharacters = env->GetStringChars(query, nullptr);
  if (queryCharacters == nullptr) return 0;
  std::vector<unsigned short> queryBuffer(
      reinterpret_cast<const unsigned short*>(queryCharacters),
      reinterpret_cast<const unsigned short*>(queryCharacters) + queryLength);
  env->ReleaseStringChars(query, queryCharacters);
  queryBuffer.push_back(0);
  std::lock_guard<std::mutex> lock(session->mutex);
  session->searchResults.clear();
  ScopedPage page(gApi.loadPage(session->document, pageIndex));
  float pageWidth = 0;
  float pageHeight = 0;
  if (page.get() == nullptr || !pageDimensions(page.get(), pageWidth, pageHeight)) return 0;
  ScopedTextPage textPage(gApi.textLoadPage(page.get()));
  if (textPage.get() == nullptr) return 0;
  ScopedSearch search(gApi.textFindStart(textPage.get(), queryBuffer.data(), 0, 0));
  if (search.get() == nullptr) return 0;
  const int matchLimit = std::clamp(maximumMatches, 0, 4096);
  const int rectangleLimit = std::clamp(maximumRectangles, 0, 8192);
  int rectangleCount = 0;
  while (static_cast<int>(session->searchResults.size()) < matchLimit &&
         rectangleCount < rectangleLimit && gApi.textFindNext(search.get()) != 0) {
    const int start = gApi.textFindIndex(search.get());
    const int count = gApi.textFindCount(search.get());
    auto rectangles = textRects(
        page.get(),
        textPage.get(),
        start,
        count,
        rectangleLimit - rectangleCount,
        pageWidth,
        pageHeight);
    rectangleCount += static_cast<int>(rectangles.size());
    session->searchResults.push_back(std::move(rectangles));
  }
  return static_cast<jint>(session->searchResults.size());
}

extern "C" JNIEXPORT jintArray JNICALL
Java_com_margelo_nitro_nitrofileviewer_PdfiumNative_searchRectangleCounts(
    JNIEnv* env,
    jobject,
    jlong handle) {
  Session* session = sessionFor(env, handle);
  if (session == nullptr) return nullptr;
  std::lock_guard<std::mutex> lock(session->mutex);
  std::vector<jint> values;
  values.reserve(session->searchResults.size());
  for (const auto& result : session->searchResults) {
    values.push_back(static_cast<jint>(result.size()));
  }
  jintArray output = env->NewIntArray(static_cast<jsize>(values.size()));
  if (output != nullptr && !values.empty()) {
    env->SetIntArrayRegion(output, 0, static_cast<jsize>(values.size()), values.data());
  }
  return output;
}

extern "C" JNIEXPORT jfloatArray JNICALL
Java_com_margelo_nitro_nitrofileviewer_PdfiumNative_searchBounds(
    JNIEnv* env,
    jobject,
    jlong handle) {
  Session* session = sessionFor(env, handle);
  if (session == nullptr) return nullptr;
  std::lock_guard<std::mutex> lock(session->mutex);
  std::vector<ViewerRect> flattened;
  for (const auto& result : session->searchResults) {
    flattened.insert(flattened.end(), result.begin(), result.end());
  }
  return rectArray(env, flattened);
}

extern "C" JNIEXPORT jstring JNICALL
Java_com_margelo_nitro_nitrofileviewer_PdfiumNative_selectWord(
    JNIEnv* env,
    jobject,
    jlong handle,
    jint pageIndex,
    jfloat viewerX,
    jfloat viewerY,
    jint maximumCharacters,
    jint maximumRectangles) {
  Session* session = sessionFor(env, handle);
  if (session == nullptr) return nullptr;
  std::lock_guard<std::mutex> lock(session->mutex);
  session->selectedText.clear();
  session->selectionBounds.clear();
  ScopedPage page(gApi.loadPage(session->document, pageIndex));
  float pageWidth = 0;
  float pageHeight = 0;
  if (page.get() == nullptr || !pageDimensions(page.get(), pageWidth, pageHeight)) {
    return env->NewStringUTF("");
  }
  ScopedTextPage textPage(gApi.textLoadPage(page.get()));
  if (textPage.get() == nullptr) return env->NewStringUTF("");
  const int width = std::max(1, static_cast<int>(std::ceil(pageWidth)));
  const int height = std::max(1, static_cast<int>(std::ceil(pageHeight)));
  double pageX = 0;
  double pageY = 0;
  if (gApi.deviceToPage(
          page.get(),
          0,
          0,
          width,
          height,
          0,
          static_cast<int>(std::round(viewerX)),
          static_cast<int>(std::round(viewerY)),
          &pageX,
          &pageY) == 0) {
    return env->NewStringUTF("");
  }
  const int characterCount = std::max(0, gApi.textCountChars(textPage.get()));
  int character = gApi.textCharIndexAtPosition(textPage.get(), pageX, pageY, 4.0, 4.0);
  if (character < 0 || character >= characterCount ||
      !isWordCharacter(gApi.textGetUnicode(textPage.get(), character))) {
    return env->NewStringUTF("");
  }
  const int characterLimit = std::clamp(maximumCharacters, 1, 4096);
  int start = character;
  int end = character + 1;
  while (start > 0 && character - start < characterLimit &&
         isWordCharacter(gApi.textGetUnicode(textPage.get(), start - 1))) {
    --start;
  }
  while (end < characterCount && end - start < characterLimit &&
         isWordCharacter(gApi.textGetUnicode(textPage.get(), end))) {
    ++end;
  }
  session->selectedText = textRange(textPage.get(), start, end - start, characterLimit);
  session->selectionBounds = textRects(
      page.get(),
      textPage.get(),
      start,
      end - start,
      std::clamp(maximumRectangles, 0, 1024),
      pageWidth,
      pageHeight);
  return toJavaString(env, session->selectedText);
}

extern "C" JNIEXPORT jfloatArray JNICALL
Java_com_margelo_nitro_nitrofileviewer_PdfiumNative_selectionBounds(
    JNIEnv* env,
    jobject,
    jlong handle) {
  Session* session = sessionFor(env, handle);
  if (session == nullptr) return nullptr;
  std::lock_guard<std::mutex> lock(session->mutex);
  return rectArray(env, session->selectionBounds);
}

extern "C" JNIEXPORT jint JNICALL
Java_com_margelo_nitro_nitrofileviewer_PdfiumNative_passwordErrorCode(JNIEnv*, jobject) {
  return static_cast<jint>(kPdfErrorPassword);
}

extern "C" JNIEXPORT jint JNICALL
Java_com_margelo_nitro_nitrofileviewer_PdfiumNative_securityErrorCode(JNIEnv*, jobject) {
  return static_cast<jint>(kPdfErrorSecurity);
}
