// Host-only test of the bridge callback state. This deliberately supplies
// typed COKit callback symbols rather than claiming a real engine load.
// Reproduce on macOS with current COKit headers:
// c++ -std=c++20 -O1 -fsanitize=undefined -Wall -Wextra -Werror \
//   -DNITRO_FILE_VIEWER_ENABLE_LIBREOFFICEKIT \
//   -I .engine/collabora-ios/engine/include \
//   tests/libreoffice_password_callback_state_test.cpp \
//   cpp/libreoffice/NitroLegacyPptCrypto.cpp \
//   cpp/libreoffice/NitroLibreOfficeKitParsing.cpp \
//   -Wl,-undefined,dynamic_lookup -pthread -lz -o /private/tmp/nfv-password-state-test
// /private/tmp/nfv-password-state-test
#include <cstddef>

extern "C" void nfv_test_password_finish_wait_hook(std::size_t inFlight) noexcept;
#define NFV_TEST_PASSWORD_FINISH_WAIT_HOOK 1
#include "../cpp/libreoffice/NitroLibreOfficeKitBridge.cpp"

#include <atomic>
#include <chrono>
#include <csignal>
#include <condition_variable>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <future>
#include <iostream>
#include <mutex>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

#include <unistd.h>

static_assert(NFV_USE_COLLABORA_COKIT == 1,
              "Password callback state test requires COKit headers");

namespace {

thread_local std::uint64_t currentOpenId = 0;
std::atomic<bool> rejectReply{false};
struct Reply {
  std::uint64_t openId;
  std::string password;
  bool supplied;
};
std::mutex repliesMutex;
std::vector<Reply> replies;
std::atomic<int> finishWaitObserved{-1};

struct ReplyGate {
  std::mutex mutex;
  std::condition_variable condition;
  bool enabled = false;
  bool entered = false;
  bool released = false;
} replyGate;

void require(bool condition, const char* message) {
  if (!condition) throw std::runtime_error(message);
}

std::vector<char> password(std::string_view value) {
  std::vector<char> result(value.begin(), value.end());
  result.push_back('\0');
  return result;
}

Reply lastReply() {
  std::scoped_lock lock(repliesMutex);
  require(!replies.empty(), "expected a callback reply");
  return replies.back();
}

}  // namespace

extern "C" void nfv_test_password_finish_wait_hook(
    std::size_t inFlight) noexcept {
  finishWaitObserved.store(static_cast<int>(inFlight), std::memory_order_release);
  finishWaitObserved.notify_all();
}

extern "C" std::uint64_t cokit_current_password_request_open_id(COKit*) {
  return currentOpenId;
}

extern "C" bool cokit_reply_current_password_request(
    COKit*, std::uint64_t openId, const char* value) {
  {
    std::unique_lock lock(replyGate.mutex);
    if (replyGate.enabled) {
      replyGate.entered = true;
      replyGate.condition.notify_all();
      replyGate.condition.wait(lock, [] { return replyGate.released; });
    }
  }
  {
    std::scoped_lock lock(repliesMutex);
    replies.push_back({openId, value == nullptr ? "" : value, value != nullptr});
  }
  return !rejectReply.load(std::memory_order_relaxed);
}

// The import table takes the address of every tagged-import export when it
// is built, so this one must exist. No path in this test loads a document.
extern "C" COKitDocument* cokit_document_load_with_import_budget_for_open(
    COKit*, const char*, const char*, const COKitDocumentImportLimits*,
    std::uint64_t, COKitDocumentImportFailure*) {
  std::abort();
}

int main() {
  using namespace margelo::nitro::fileviewer::libreoffice;
  std::signal(SIGALRM, [](int) { std::_Exit(124); });
  alarm(15);
  try {
    std::byte officeToken{};
    // Off Android the import table binds the typed fake symbols above through
    // the static link, exactly as the iOS engine link does.
    OfficeState state{COKitImportApi{}};
    // The fake typed symbols above never dereference this token. Null it
    // before OfficeState destruction so no COKit method is invoked.
    state.office = reinterpret_cast<COKit*>(&officeToken);
    struct OfficeReset {
      OfficeState& state;
      ~OfficeReset() { state.office = nullptr; }
    } officeReset{state};
    constexpr const char* sameUrl = "file:///synthetic-same-url.docx";

    PasswordAttempt first;
    first.documentUrl = sameUrl;
    first.openId = 101;
    first.password = password("alpha");
    {
      ActivePasswordAttempt active(state, first);
      currentOpenId = first.openId;
      OfficeState::callback(kPasswordCallback, sameUrl, &state);
      active.finish();
    }
    require(lastReply().openId == 101 && lastReply().password == "alpha",
            "first callback did not receive its own password");
    require(!first.password, "first callback retained password storage");

    PasswordAttempt second;
    second.documentUrl = sameUrl;
    second.openId = 202;
    second.password = password("beta");
    {
      ActivePasswordAttempt active(state, second);
      currentOpenId = first.openId;
      OfficeState::callback(kPasswordCallback, sameUrl, &state);
      require(lastReply().openId == 101 && !lastReply().supplied,
              "stale same-URL callback received the next password");
      require(second.password && !second.submitted,
              "stale callback consumed the next attempt");
      currentOpenId = second.openId;
      OfficeState::callback(kPasswordCallback, sameUrl, &state);
      active.finish();
    }
    require(lastReply().openId == 202 && lastReply().password == "beta",
            "second callback did not receive its own password");
    require(!second.password, "second callback retained password storage");

    PasswordAttempt rejected;
    rejected.documentUrl = sameUrl;
    rejected.openId = 303;
    rejected.password = password("gamma");
    state.callbackFailed.store(false, std::memory_order_release);
    rejectReply.store(true, std::memory_order_release);
    {
      ActivePasswordAttempt active(state, rejected);
      currentOpenId = rejected.openId;
      OfficeState::callback(kPasswordCallback, sameUrl, &state);
      active.finish();
    }
    require(state.callbackFailed.load(std::memory_order_acquire),
            "failed responder did not fail closed");
    require(!rejected.password, "failed responder retained password storage");
    rejectReply.store(false, std::memory_order_release);

    PasswordAttempt isolated;
    isolated.documentUrl = sameUrl;
    isolated.openId = 505;
    isolated.password = password("epsilon");
    state.callbackFailed.store(false, std::memory_order_release);
    {
      ActivePasswordAttempt active(state, isolated);
      currentOpenId = 0;
      OfficeState::callback(kPasswordCallback, sameUrl, &state);
      require(!state.callbackFailed.load(std::memory_order_acquire) &&
                  isolated.password && !isolated.submitted,
              "unscoped callback poisoned the active open");
      currentOpenId = rejected.openId;
      rejectReply.store(true, std::memory_order_release);
      OfficeState::callback(kPasswordToModifyCallback, sameUrl, &state);
      rejectReply.store(false, std::memory_order_release);
      require(!state.callbackFailed.load(std::memory_order_acquire) &&
                  isolated.password && !isolated.submitted,
              "failed stale modify reply poisoned the active open");
      currentOpenId = isolated.openId;
      OfficeState::callback(kPasswordCallback, sameUrl, &state);
      active.finish();
    }
    require(lastReply().openId == 505 && lastReply().password == "epsilon" &&
                !state.callbackFailed.load(std::memory_order_acquire),
            "current callback did not survive unrelated failures");

    PasswordAttempt delayed;
    delayed.documentUrl = sameUrl;
    delayed.openId = 404;
    delayed.password = password("delta");
    state.callbackFailed.store(false, std::memory_order_release);
    ActivePasswordAttempt active(state, delayed);
    {
      std::scoped_lock lock(replyGate.mutex);
      replyGate.enabled = true;
      replyGate.entered = false;
      replyGate.released = false;
    }
    std::thread callback([&] {
      currentOpenId = delayed.openId;
      OfficeState::callback(kPasswordCallback, sameUrl, &state);
    });
    {
      std::unique_lock lock(replyGate.mutex);
      replyGate.condition.wait(lock, [] { return replyGate.entered; });
    }
    bool leaseHeld;
    {
      std::scoped_lock lock(state.callbackMutex);
      leaseHeld = state.callbacksInFlight == 1;
    }
    if (!leaseHeld) {
      {
        std::scoped_lock lock(replyGate.mutex);
        replyGate.released = true;
        replyGate.condition.notify_all();
      }
      callback.join();
      throw std::runtime_error("delayed callback did not hold its lease");
    }
    finishWaitObserved.store(-1, std::memory_order_release);
    std::promise<void> finishResult;
    auto finishFuture = finishResult.get_future();
    std::thread finisher([&] {
      active.finish();
      finishResult.set_value();
    });
    finishWaitObserved.wait(-1, std::memory_order_acquire);
    const bool finisherObservedCallback =
        finishWaitObserved.load(std::memory_order_acquire) == 1;
    bool attemptStillActive = false;
    {
      std::scoped_lock lock(state.callbackMutex);
      attemptStillActive = state.activePasswordAttempt == &delayed &&
                           state.callbacksInFlight == 1;
    }
    {
      std::scoped_lock lock(replyGate.mutex);
      replyGate.released = true;
      replyGate.condition.notify_all();
    }
    callback.join();
    finisher.join();
    require(finisherObservedCallback && attemptStillActive,
            "finish did not observe and retain the in-flight callback");
    require(finishFuture.wait_for(std::chrono::seconds(0)) ==
                std::future_status::ready && !delayed.password,
            "delayed callback did not finish and clear the attempt");
    require(lastReply().openId == 404 && lastReply().password == "delta",
            "delayed callback lost its own password");

    alarm(0);
    std::cout << "VERIFIED_BRIDGE_PASSWORD_CALLBACK_STATE|same_url_stale=1|"
                 "responder_failure=1|unscoped_isolation=1|"
                 "stale_modify_isolation=1|in_flight_finish=1\n";
    return 0;
  } catch (const std::exception& error) {
    std::cerr << "Password callback state test failed: " << error.what() << '\n';
    return 1;
  }
}
