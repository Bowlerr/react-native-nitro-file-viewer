#include <COKit/COKit.hxx>

// A Simulator architecture without a supplied genuine LibreOffice engine
// receives this explicit unavailable slice so consumers still link while
// initialization fails closed. Production arm64 uses a real runtime when
// packaged; x86_64 remains unavailable. Stub slices never count as Office
// rendering support.
extern "C" COKit* cokit_hook_2(
    const char* installPath,
    const char* userProfilePath) {
  (void)installPath;
  (void)userProfilePath;
  return nullptr;
}
