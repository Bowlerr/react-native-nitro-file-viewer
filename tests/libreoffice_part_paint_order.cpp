#include "NitroLibreOfficeKitBridge.hpp"
#include <algorithm>
#include <array>
#include <iostream>
#include <limits>
#include <map>
#include <mutex>
#include <stdexcept>
#include <utility>

#define NFV_USE_COLLABORA_COKIT 1
#define COKIT_POST_IMPORT_LIVE_CELL_LIMIT_ERROR "controlled-live-cell-budget"
enum class COKitPartMode { SLIDES, NOTES };
namespace margelo::nitro::fileviewer::libreoffice {
constexpr std::size_t kBytesPerPixel = 4;
struct FakeOffice {
  std::mutex operationMutex;
  std::string error;
  std::string lastError() { return error; }
};
struct FakeDocument {
  struct View { int part = 1002; int mode = 2; bool readOnly = true; bool selection = true; };
  FakeOffice* office;
  std::map<int, View> views{{7, {}}};
  int view = 7, created = 0, destroyed = 0, directPaints = 0, partPaints = 0, selections = 0;
  int requestedPart = -1, requestedMode = -1;
  bool failPaint = false, failCreate = false, mappingMissing = false;
  std::string paintMessage = COKIT_POST_IMPORT_LIVE_CELL_LIMIT_ERROR;
  bool drift = false;
  bool failRestore = false, failPermission = false, returnPrimary = false, throwDestroy = false;
  int nextViewId = 100;
  std::vector<int> callbackViews;
  int getView() { office->error.clear(); return view; }
  int getPart() { office->error.clear(); return views.at(view).part; }
  int getEditMode() { office->error.clear(); return views.at(view).mode; }
  int getViewsCount() { return static_cast<int>(views.size()); }
  bool getViewIds(int* ids, std::size_t count) {
    if (count < views.size()) return false;
    std::size_t i = 0; for (const auto& [id, unused] : views) ids[i++] = id;
    return true;
  }
  void registerCallback(void*, void*) { callbackViews.push_back(view); }
  void setPartMode(COKitPartMode mode) { views.at(view).mode = mode == COKitPartMode::NOTES ? 2 : 0; }
  void setView(int id) { if (!(failRestore && id == 7 && view != 7)) view = id; office->error.clear(); }
  void setPart(int part) {
    views.at(view).part = part;
    views.at(view).selection = false;
    selections++;
    office->error.clear();
  }
  int createView() {
    if (failCreate) return -1;
    if (returnPrimary) return 7;
    const int id = nextViewId + created++;
    views.emplace(id, View{0, getEditMode(), false, false});
    view = id;
    return id;
  }
  void destroyView(int id) { destroyed++; if (throwDestroy) throw std::runtime_error("destroy"); views.erase(id); }
  void setViewReadOnly(int id, bool value) {
    if (failPermission) { office->error = "permission"; return; }
    views.at(id).readOnly = value;
  }
  unsigned long long getPartUniqueId(int index, int mode) {
    requestedMode = mode;
    return mappingMissing ? 0 : static_cast<unsigned long long>(1000 + index);
  }
  void paintTile(unsigned char* bytes, int width, int height, int, int, int, int) {
    directPaints++;
    requestedPart = getPart(); requestedMode = getEditMode();
    if (failPaint) { office->error = paintMessage; return; }
    std::fill(bytes, bytes + width * height * 4, 0x5a);
  }
  void paintPartTile(unsigned char* bytes, int part, int mode, int width, int height,
                     int x, int y, int w, int h) {
    partPaints++;
    const int oldPart = getPart(), oldMode = getEditMode();
    setPart(part); views.at(view).mode = mode;
    paintTile(bytes, width, height, x, y, w, h);
    // Model the retained engine restoration that clears getError.
    if (!drift) { setPart(oldPart); views.at(view).mode = oldMode; }
  }
};
struct Probe {
  struct Impl {
    std::shared_ptr<FakeOffice> state = std::make_shared<FakeOffice>();
    FakeDocument native{state.get()};
    FakeDocument* document = &native;
    DocumentInfo cachedInfo{DocumentKind::presentation, 4, 0, 2, 1000, 1000, PixelFormat::rgba8888};
    std::size_t maxTileBytes = 1024;
    int viewId = 7, paintViewId = -1;
    bool paintViewAttempted = false, paintViewReady = false;
    Error paintViewFailure;
    bool cachedSelection = true;
    void activateView() { document->setView(viewId); }
    void clearCachedCellSelection() { cachedSelection = false; }
    void refreshInfo() {
      const int part = document->getPart();
      cachedInfo.currentPart = cachedInfo.kind == DocumentKind::presentation ||
          cachedInfo.kind == DocumentKind::drawing ? part - 1000 : part;
    }
    int partNumberForIndex(int index) {
      if (cachedInfo.kind == DocumentKind::presentation || cachedInfo.kind == DocumentKind::drawing) {
        const auto id = document->getPartUniqueId(index, document->getEditMode());
        return id == 0 || id > static_cast<unsigned long long>(std::numeric_limits<int>::max())
          ? -1 : static_cast<int>(id);
      }
      return index;
    }
    /* PRODUCTION_VIEW_METHODS */
  };
  std::unique_ptr<Impl> impl_ = std::make_unique<Impl>();
  Error renderTile(const TileRequest&, Tile&);
};
/* PRODUCTION_BYTE_COUNT */
/* PRODUCTION_RENDER_TILE */
}
using namespace margelo::nitro::fileviewer::libreoffice;
int assertions = 0, failures = 0;
void check(bool value, const char* message) {
  assertions++;
  if (!value) { failures++; std::cout << "FAIL " << message << '\n'; }
}
int main(int argc, char** argv) {
  const TileRequest off{1, 2, 2, 0, 0, 100, 100};
  {
    Probe p; Tile out; auto error = p.renderTile(off, out);
    check(p.impl_->native.getView() == 7, "off-part paint preserves primary view");
    check(p.impl_->native.views.at(7).part == 1002, "off-part paint preserves primary selected part");
    check(p.impl_->native.views.at(7).selection, "off-part paint preserves primary native selection");
    check(p.impl_->cachedSelection, "off-part paint preserves cached selection");
    check(p.impl_->cachedInfo.currentPart == 2, "off-part paint is not cached navigation");
    check(static_cast<bool>(error) || out.pixels.size() == 16, "explicit request succeeds only with actual result");
  }
  {
    Probe p; p.impl_->cachedInfo.kind = DocumentKind::spreadsheet;
    p.impl_->native.views.at(7).mode = 0;
    p.impl_->native.views.at(7).part = 2;
    p.impl_->native.failPaint = true; Tile out;
    const auto error = p.renderTile(off, out);
    check(static_cast<bool>(error), "off-part Calc paint cannot swallow a budget failure");
    check(out.pixels.empty(), "failed off-part Calc paint produces no tile");
    check(p.impl_->native.views.at(7).part == 2 && p.impl_->cachedSelection,
          "off-part Calc failure does not navigate or clear selection");
  }
#if NFV_VIEW_CONTROL_AFTER
  {
    Probe p; Tile out;
    const auto one = p.renderTile(off, out);
    TileRequest another = off; another.part = 3;
    const auto two = p.renderTile(another, out);
    check(!one && !two && p.impl_->native.created == 1, "one lazy view reused for multiple off-part tiles");
    check(p.impl_->native.requestedPart == 1003 && p.impl_->native.requestedMode == 2,
          "stable presentation identifier and notes edit mode 2 reach direct paint");
    check(p.impl_->native.views.at(p.impl_->paintViewId).readOnly, "secondary read-only enforced before paint");
    check(p.impl_->native.callbackViews == std::vector<int>{p.impl_->paintViewId}, "only owned secondary callback is suppressed");
    p.impl_->destroyPaintView(); p.impl_->destroyPaintView();
    check(p.impl_->native.destroyed == 1 && p.impl_->native.views.count(7) == 1,
          "secondary destroyed exactly once, never primary");
  }
  {
    Probe p; Tile out; p.impl_->native.nextViewId = 0;
    check(!p.renderTile(off, out) && p.impl_->paintViewId == 0, "distinct owned view zero is valid");
    p.impl_->destroyPaintView();
    check(p.impl_->native.views.count(7) == 1 && p.impl_->native.views.count(0) == 0, "owned zero destroyed safely");
  }
  {
    Probe p; Tile out; p.impl_->native.returnPrimary = true;
    check(static_cast<bool>(p.renderTile(off, out)), "creator cannot return primary as owned secondary");
    p.impl_->destroyPaintView();
    check(p.impl_->native.destroyed == 0, "unowned primary never destroyed");
  }
  {
    Probe p; Tile out; p.impl_->native.views.emplace(55, FakeDocument::View{});
    check(static_cast<bool>(p.renderTile(off, out)) && p.impl_->native.created == 0,
          "foreign pre-existing view prevents ambiguous ownership");
  }
  {
    Probe p; Tile out; p.impl_->native.failPermission = true;
    check(static_cast<bool>(p.renderTile(off, out)) && out.pixels.empty(), "failed read-only setup never paints");
    p.impl_->native.failPermission = false;
    check(static_cast<bool>(p.renderTile(off, out)) && p.impl_->native.created == 1,
          "setup failure latched, no per-tile new-view retry");
    p.impl_->destroyPaintView();
    check(p.impl_->native.destroyed == 1, "owned setup-failure view cleaned on close");
  }
  {
    Probe p; Tile out; p.impl_->native.failRestore = true;
    check(p.renderTile(off, out).code == ErrorCode::renderFailed && out.pixels.empty(),
          "failed primary restoration never publishes a tile");
  }
  {
    Probe p; Tile out; p.impl_->native.views.at(7).mode = 1;
    check(p.renderTile(off, out).code == ErrorCode::engineUnavailable && p.impl_->native.created == 0,
          "master mode 1 is explicit unavailable, never notes selector 1");
  }
  {
    Probe p; Tile out; p.impl_->native.failPaint = true;
    check(p.renderTile(off, out).code == ErrorCode::decryptedCellLimitExceeded,
          "direct off-part late budget error survives restoring primary");
    p.impl_->native.failPaint = false;
    check(p.renderTile(off, out).code == ErrorCode::decryptedCellLimitExceeded,
          "latched cell-limit error cannot become successful retry");
  }
  {
    Probe p; Tile out; p.impl_->native.failPaint = true;
    p.impl_->native.paintMessage = "ordinary paint exception";
    check(p.renderTile(off, out).code == ErrorCode::renderFailed && out.pixels.empty(),
          "ordinary off-part paint error survives every restore/query");
    check(p.impl_->native.getView() == 7 && p.impl_->native.views.at(7).selection,
          "ordinary paint error preserves primary focus and selection");
  }
  {
    Probe p; Tile out; check(!p.renderTile(off, out), "owned view established for failing close control");
    p.impl_->native.throwDestroy = true;
    p.impl_->destroyPaintView(); p.impl_->destroyPaintView();
    check(p.impl_->native.destroyed == 1 && p.impl_->paintViewId == -1,
          "throwing destroy is not retried or mislabeled as completed native cleanup");
  }
#endif
  {
    Probe p; p.impl_->native.failPaint = true; Tile out;
    const auto error = p.renderTile(off, out);
    check(static_cast<bool>(error), "off-part presentation paint cannot swallow a paint failure");
    check(out.pixels.empty(), "failed off-part presentation paint produces no tile");
  }
  {
    Probe p; Tile out;
    TileRequest same = off; same.part = 2;
    const auto error = p.renderTile(same, out);
    check(!error && p.impl_->native.directPaints == 1 && p.impl_->native.partPaints == 0,
          "same-part viewport retains direct paint path");
    check(p.impl_->native.created == 0, "same-part viewport allocates no secondary view");
    check(out.pixels == std::vector<std::uint8_t>(16, 0x5a) && out.pixelFormat == PixelFormat::rgba8888,
          "pixel bytes and format are not converted");
    p.impl_->native.failPaint = true;
    const auto failure = p.renderTile(same, out);
    check(failure.code == ErrorCode::decryptedCellLimitExceeded, "same-part late budget error retained");
  }
  {
    Probe p; Tile out; TileRequest invalid = off; invalid.part = -1;
    check(p.renderTile(invalid, out).code == ErrorCode::invalidTile, "negative part rejected at request boundary");
    invalid = off; invalid.part = 4;
    check(p.renderTile(invalid, out).code == ErrorCode::invalidTile, "out-of-range part rejected");
    invalid = off; invalid.pixelWidth = 10000;
    check(p.renderTile(invalid, out).code == ErrorCode::tileLimitExceeded, "native memory limit retained");
  }
  std::cout << "{\"assertions\":" << assertions << ",\"failures\":" << failures
            << ",\"seam\":\"actual renderTile with controlled native/office doubles\"}\n";
  return failures ? 1 : 0;
}
