#!/usr/bin/env bash
set -euo pipefail

library=${1:-}
if [[ -z "$library" || "$library" != /* || ! -f "$library" || -L "$library" ]]; then
  echo "usage: $0 /absolute/path/to/liblo-native-code.so" >&2
  exit 64
fi

if [[ -n "${ANDROID_NDK_ROOT:-}" ]]; then
  host_tag=linux-x86_64
  if [[ "$(uname -s)" == Darwin ]]; then
    host_tag=darwin-x86_64
  fi
  nm="$ANDROID_NDK_ROOT/toolchains/llvm/prebuilt/$host_tag/bin/llvm-nm"
  if [[ ! -x "$nm" ]]; then
    echo "llvm-nm not found at $nm" >&2
    exit 69
  fi
elif command -v llvm-nm >/dev/null 2>&1; then
  nm=$(command -v llvm-nm)
else
  echo "llvm-nm is required; set ANDROID_NDK_ROOT or install an LLVM toolchain" >&2
  exit 69
fi

if ! symbols=$("$nm" -D --defined-only -P "$library"); then
  echo "could not read dynamic exports from $library" >&2
  exit 65
fi

for required in \
  cokit_hook_2 \
  cokit_document_load_with_import_budget \
  cokit_document_load_with_import_budget_for_open \
  cokit_current_password_request_open_id \
  cokit_reply_current_password_request; do
  if ! awk -v required="$required" '
    $2 == "T" {
      name = $1
      sub(/@.*/, "", name)
      if (name == required) found = 1
    }
    END { exit(found ? 0 : 1) }
  ' <<< "$symbols"; then
    echo "Android LibreOffice library is missing exported COKit symbol $required: $library" >&2
    exit 65
  fi
done

echo "Android LibreOffice COKit exports verified: $library"
