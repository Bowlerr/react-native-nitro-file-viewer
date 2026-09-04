#include <stdio.h>

int main(void) {
  return puts("NFV_ASAN_RUNTIME_READY") == EOF ? 1 : 0;
}
