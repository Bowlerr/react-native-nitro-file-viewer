#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>
#include <sys/resource.h>
#include <unistd.h>

// Public interfaces supplied by LLVM's instrumentation-profile runtime when
// the target is linked with -profile-generate.
extern void __llvm_profile_reset_counters(void);
extern uint64_t *__llvm_profile_begin_counters(void);
extern uint64_t *__llvm_profile_end_counters(void);

static uint8_t *nfv_seen;
static size_t nfv_counter_count;
static size_t nfv_seen_count_value;

void nfv_fuzz_deadline_arm(void) {
  // A generated parser hang terminates the fuzz subprocess while its current
  // process-specific input remains available for reproduction.
  alarm(2);
}

void nfv_fuzz_deadline_disarm(void) {
  alarm(0);
}

size_t nfv_fuzz_max_rss_bytes(void) {
  struct rusage usage;
  if (getrusage(RUSAGE_SELF, &usage) != 0 || usage.ru_maxrss <= 0) {
    return 0;
  }
#if defined(__APPLE__)
  return (size_t)usage.ru_maxrss;
#else
  return (size_t)usage.ru_maxrss * 1024U;
#endif
}

static int nfv_prepare_seen(void) {
  const uint64_t *begin = __llvm_profile_begin_counters();
  const uint64_t *end = __llvm_profile_end_counters();
  if (begin == NULL || end == NULL || end < begin) {
    return 0;
  }
  const size_t count = (size_t)(end - begin);
  if (nfv_seen == NULL && count > 0) {
    nfv_seen = (uint8_t *)calloc(count, sizeof(uint8_t));
    if (nfv_seen == NULL) {
      return 0;
    }
    nfv_counter_count = count;
  }
  return count == nfv_counter_count;
}

void nfv_coverage_reset_current(void) {
  __llvm_profile_reset_counters();
}

size_t nfv_coverage_commit_current(void) {
  if (!nfv_prepare_seen()) {
    return 0;
  }
  const uint64_t *counters = __llvm_profile_begin_counters();
  size_t discovered = 0;
  for (size_t index = 0; index < nfv_counter_count; ++index) {
    if (counters[index] != 0 && nfv_seen[index] == 0) {
      nfv_seen[index] = 1;
      ++nfv_seen_count_value;
      ++discovered;
    }
  }
  return discovered;
}

size_t nfv_coverage_seen_count(void) {
  return nfv_seen_count_value;
}

size_t nfv_coverage_guard_count(void) {
  (void)nfv_prepare_seen();
  return nfv_counter_count;
}

void nfv_coverage_finalize_profile(void) {
  if (!nfv_prepare_seen()) {
    return;
  }
  uint64_t *counters = __llvm_profile_begin_counters();
  for (size_t index = 0; index < nfv_counter_count; ++index) {
    counters[index] = nfv_seen[index] != 0 ? 1 : 0;
  }
}
