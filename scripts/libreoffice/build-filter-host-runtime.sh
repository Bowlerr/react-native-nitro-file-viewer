#!/usr/bin/env bash
set -euo pipefail

script_directory=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
repository_root=$(CDPATH= cd -- "$script_directory/../.." && pwd -P)

# shellcheck source=/dev/null
. "$repository_root/third_party/libreoffice/revision.env"

checkout_directory=${1:-}
build_jobs=${NITRO_BUILD_JOBS:-4}
minimum_free_gib=${NITRO_FILE_VIEWER_MIN_FREE_GIB:-50}

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "The pinned filter-host runtime builder currently requires macOS." >&2
  exit 69
fi
if [[ -z "$checkout_directory" || "$checkout_directory" != /* ]]; then
  echo "usage: $0 /absolute/path/to/clean-collabora-checkout" >&2
  exit 64
fi
if [[ ! "$build_jobs" =~ ^[1-9][0-9]*$ ]] || (( build_jobs > 32 )); then
  echo "NITRO_BUILD_JOBS must be an integer from 1 through 32" >&2
  exit 64
fi
if [[ ! "$minimum_free_gib" =~ ^[1-9][0-9]*$ ]] || (( minimum_free_gib > 1024 )); then
  echo "NITRO_FILE_VIEWER_MIN_FREE_GIB must be an integer from 1 through 1024" >&2
  exit 64
fi
if [[ ! -x "$checkout_directory/engine/autogen.sh" ]]; then
  echo "not a Collabora monorepo checkout: $checkout_directory" >&2
  exit 66
fi

actual_revision=$(git -C "$checkout_directory" rev-parse HEAD)
if [[ "$actual_revision" != "$ENGINE_REVISION" ]]; then
  echo "engine revision mismatch: expected $ENGINE_REVISION, got $actual_revision" >&2
  exit 65
fi

command -v xcodebuild >/dev/null || {
  echo "xcodebuild is required" >&2
  exit 69
}
command -v shasum >/dev/null || {
  echo "shasum is required" >&2
  exit 69
}

if command -v brew >/dev/null; then
  gnu_make_prefix=$(brew --prefix make 2>/dev/null || true)
  if [[ -n "$gnu_make_prefix" && -d "$gnu_make_prefix/libexec/gnubin" ]]; then
    PATH="$gnu_make_prefix/libexec/gnubin:$PATH"
    export PATH
  fi
fi

make_version=$(make --version 2>/dev/null | sed -n '1p')
if [[ "$make_version" != GNU\ Make\ * ]]; then
  echo "GNU Make 4.2 or newer is required; found: $make_version" >&2
  exit 69
fi

free_kib=$(df -Pk "$checkout_directory" | awk 'NR == 2 { print $4 }')
minimum_free_kib=$((minimum_free_gib * 1024 * 1024))
if [[ ! "$free_kib" =~ ^[0-9]+$ ]] || (( free_kib < minimum_free_kib )); then
  echo "Refusing to build below the ${minimum_free_gib} GiB free-space floor." >&2
  exit 75
fi

"$script_directory/apply-security-patches.sh" "$checkout_directory"
"$script_directory/apply-ios-compatibility-patches.sh" "$checkout_directory"

engine_directory="$checkout_directory/engine"
autogen_input="$engine_directory/autogen.input"
expected_autogen_input=$(printf '%s\n' \
  '--with-distro=CPMacOS-LOKit' \
  "--with-parallelism=$build_jobs" \
  "--with-load-limit=$build_jobs" \
  '--enable-werror' \
  '--with-myspell-dicts')
if [[ -e "$autogen_input" && "$(<"$autogen_input")" != "$expected_autogen_input" ]]; then
  echo "existing $autogen_input does not match the guarded filter-host configuration" >&2
  exit 73
fi
printf '%s\n' "$expected_autogen_input" > "$autogen_input"

echo "Building pinned macOS COKit filter-host runtime with $build_jobs jobs."
(
  cd "$engine_directory"
  export SOURCE_DATE_EPOCH="$ENGINE_SOURCE_DATE_EPOCH"
  ./autogen.sh
  make -j "$build_jobs"
)

bash "$repository_root/scripts/fixtures/compile_encrypted_office_fixture_generator.sh" \
  "$engine_directory"

runtime_library=
for candidate in \
  "$engine_directory/instdir/CollaboraOffice.app/Contents/Frameworks/libsofficeapp.dylib" \
  "$engine_directory/instdir/CollaboraOffice.app/Contents/Frameworks/libmergedlo.dylib"; do
  if [[ -f "$candidate" ]] && \
     nm -gU "$candidate" 2>/dev/null | \
       awk '$NF == "_cokit_hook_2" { found = 1 } END { exit(found ? 0 : 1) }'; then
    runtime_library=$candidate
    break
  fi
done
if [[ -z "$runtime_library" ]]; then
  echo "built runtime does not export cokit_hook_2" >&2
  exit 65
fi

"$script_directory/write-security-build-metadata.sh" \
  "$checkout_directory" "ios-filter-host-darwin-arm64"

runtime_install_path=${runtime_library%/Contents/Frameworks/*}
runtime_library_relative_path=${runtime_library#"$runtime_install_path"/}
metadata_directory="$engine_directory/workdir/NitroFileViewer"
metadata_path="$metadata_directory/filter-host-runtime.env"
runtime_sha256=$(shasum -a 256 "$runtime_library" | awk '{ print $1 }')
cokit_header_sha256=$(shasum -a 256 \
  "$engine_directory/include/COKit/COKit.hxx" | awk '{ print $1 }')
cokit_init_header_sha256=$(shasum -a 256 \
  "$engine_directory/include/COKit/COKitInit.h" | awk '{ print $1 }')
security_metadata_sha256=$(shasum -a 256 \
  "$metadata_directory/security-build.env" | awk '{ print $1 }')

printf '%s\n' \
  "ENGINE_REVISION=$ENGINE_REVISION" \
  "SECURITY_PATCH_SHA256=$SECURITY_PATCH_SHA256" \
  "IOS_COMPAT_PATCH_SHA256=$IOS_COMPAT_PATCH_SHA256" \
  "ENGINE_SOURCE_DATE_EPOCH=$ENGINE_SOURCE_DATE_EPOCH" \
  'PLATFORM=filter-host-darwin-arm64' \
  "RUNTIME_INSTALL_PATH=$runtime_install_path" \
  "RUNTIME_LIBRARY_RELATIVE_PATH=$runtime_library_relative_path" \
  "RUNTIME_LIBRARY_SHA256=$runtime_sha256" \
  "COKIT_HEADER_SHA256=$cokit_header_sha256" \
  "COKIT_INIT_HEADER_SHA256=$cokit_init_header_sha256" \
  "SECURITY_BUILD_METADATA_SHA256=$security_metadata_sha256" \
  "BUILD_JOBS=$build_jobs" \
  "MINIMUM_FREE_GIB=$minimum_free_gib" > "$metadata_path"

echo "Built exact pinned COKit host runtime: $runtime_install_path"
echo "Retained provenance: $metadata_path"
