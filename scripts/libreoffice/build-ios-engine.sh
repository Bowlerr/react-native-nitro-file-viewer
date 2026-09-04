#!/usr/bin/env bash
set -euo pipefail

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "Collabora's iOS engine build requires macOS and Xcode." >&2
  exit 69
fi

checkout_dir=${1:-}
if [[ -z "$checkout_dir" ]]; then
  echo "usage: $0 /absolute/path/to/collabora-office" >&2
  exit 64
fi

if [[ "$checkout_dir" != /* ]]; then
  echo "checkout path must be absolute" >&2
  exit 64
fi

command -v xcodebuild >/dev/null || {
  echo "xcodebuild is required" >&2
  exit 69
}

# Homebrew installs GNU Make as gmake and exposes an opt-in `make` shim. The
# engine's host-tools configure step requires GNU Make 4.2 or newer.
if command -v brew >/dev/null; then
  gnu_make_prefix=$(brew --prefix make 2>/dev/null || true)
  if [[ -n "$gnu_make_prefix" && -d "$gnu_make_prefix/libexec/gnubin" ]]; then
    PATH="$gnu_make_prefix/libexec/gnubin:$PATH"
    export PATH
  fi
fi

engine_dir="$checkout_dir/engine"
if [[ ! -x "$engine_dir/autogen.sh" ]]; then
  echo "not a Collabora monorepo checkout: $checkout_dir" >&2
  exit 66
fi

"$script_dir/apply-security-patches.sh" "$checkout_dir"
"$script_dir/apply-ios-compatibility-patches.sh" "$checkout_dir"

autogen_input="$engine_dir/autogen.input"
expected_autogen_input=$(printf '%s\n' \
  '--with-distro=CPiOS' \
  '--disable-scripting' \
  '--enable-werror' \
  '--with-myspell-dicts')
if [[ -e "$autogen_input" ]]; then
  if [[ "$(<"$autogen_input")" != "$expected_autogen_input" ]]; then
    echo "existing $autogen_input does not match the guarded iOS configuration" >&2
    exit 73
  fi
  echo "Reusing the matching guarded iOS configuration."
else
  printf '%s\n' "$expected_autogen_input" > "$autogen_input"
fi

build_jobs=${NITRO_BUILD_JOBS:-}
if [[ -z "$build_jobs" ]]; then
  build_jobs=$(sysctl -n hw.logicalcpu 2>/dev/null || echo 1)
fi

echo "Building the arm64 iOS engine. Upstream does not currently provide an iOS Simulator engine."
(
  cd "$engine_dir"
  ./autogen.sh
  make -j "$build_jobs"
)

static_list="$engine_dir/workdir/CustomTarget/ios/ios-all-static-libs.list"
if [[ ! -f "$static_list" ]]; then
  echo "build completed without the expected iOS static-library manifest: $static_list" >&2
  exit 65
fi

"$script_dir/write-security-build-metadata.sh" "$checkout_dir" "ios-arm64"

echo "Build finished. Static-library manifest: $static_list"
