#pragma once

#include <COKit/COKitImportBudget.h>

#include <memory>
#include <optional>
#include <string>
#include <utility>

#if defined(__ANDROID__)
#include <dlfcn.h>
#include <initializer_list>
#endif

namespace margelo::nitro::fileviewer::libreoffice {

// A complete tagged-import API is established before an office is adopted.
// The Android loader reference outlives every office/document using this table.
class COKitImportApi final {
 public:
  using CurrentPasswordOpenId = decltype(&cokit_current_password_request_open_id);
  using ReplyPassword = decltype(&cokit_reply_current_password_request);
  using LoadDocument = decltype(&cokit_document_load_with_import_budget_for_open);

#if defined(__ANDROID__)
 private:
  using RuntimeHandle = std::unique_ptr<void, decltype(&dlclose)>;
  RuntimeHandle runtime_;

  COKitImportApi(RuntimeHandle runtime, CurrentPasswordOpenId current,
                 ReplyPassword reply, LoadDocument load)
      : runtime_(std::move(runtime)),
        currentPasswordOpenId(current), replyPassword(reply), loadDocument(load) {}

 public:
  static std::optional<COKitImportApi> bindInitializedRuntime(
      const std::string& path, std::string& error) {
    if (path.empty() || path.front() != '/') {
      error = "The initialized COKit runtime path is missing.";
      return std::nullopt;
    }
    RuntimeHandle runtime(
        dlopen(path.c_str(), RTLD_NOW | RTLD_LOCAL | RTLD_NOLOAD), &dlclose);
    if (!runtime) {
      error = "The initialized COKit runtime is unavailable in this loader.";
      return std::nullopt;
    }

    void* current = dlsym(runtime.get(), "cokit_current_password_request_open_id");
    void* reply = dlsym(runtime.get(), "cokit_reply_current_password_request");
    void* load = dlsym(
        runtime.get(), "cokit_document_load_with_import_budget_for_open");
    if (current == nullptr || reply == nullptr || load == nullptr) {
      error = "The initialized COKit runtime lacks required tagged import APIs.";
      return std::nullopt;
    }
    // dlsym also searches dependencies. Never accept an export from a different
    // DSO, even when its name and apparent signature match.
    for (void* symbol : {current, reply, load}) {
      Dl_info owner{};
      if (dladdr(symbol, &owner) == 0 || owner.dli_fname == nullptr ||
          path != owner.dli_fname) {
        error = "A required COKit import API belongs to a different runtime.";
        return std::nullopt;
      }
    }
    return COKitImportApi(
        std::move(runtime), reinterpret_cast<CurrentPasswordOpenId>(current),
        reinterpret_cast<ReplyPassword>(reply),
        reinterpret_cast<LoadDocument>(load));
  }
#else
  // iOS continues to resolve the same exports through its static engine link.
  COKitImportApi()
      : currentPasswordOpenId(&cokit_current_password_request_open_id),
        replyPassword(&cokit_reply_current_password_request),
        loadDocument(&cokit_document_load_with_import_budget_for_open) {}
#endif

  const CurrentPasswordOpenId currentPasswordOpenId;
  const ReplyPassword replyPassword;
  const LoadDocument loadDocument;
};

}  // namespace margelo::nitro::fileviewer::libreoffice

