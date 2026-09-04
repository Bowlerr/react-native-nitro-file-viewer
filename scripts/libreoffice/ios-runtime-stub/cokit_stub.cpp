#include <COKit/COKit.hxx>

// The pinned upstream mobile build does not produce an iOS Simulator engine.
// Keep normal Simulator application builds linkable while making engine
// initialization fail explicitly. This stub is development-only evidence; it
// is never counted as Office-format runtime support.
extern "C" COKit* cokit_hook_2(
    const char* installPath,
    const char* userProfilePath) {
  (void)installPath;
  (void)userProfilePath;
  return nullptr;
}

