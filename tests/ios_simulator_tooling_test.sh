#!/usr/bin/env bash
set -euo pipefail

repository_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)
if [[ "$(uname -s)" != Darwin || "$(uname -m)" != arm64 ]]; then
  echo "iOS Simulator static-input fixture skipped outside Apple Silicon macOS"
  exit 0
fi
temporary_root=$(mktemp -d "${TMPDIR:-/private/tmp}/nfv-ios-simulator-tooling.XXXXXX")
temporary_root=$(CDPATH= cd -- "$temporary_root" && pwd -P)
cleanup() {
  case "$temporary_root" in
    */nfv-ios-simulator-tooling.*) rm -rf -- "$temporary_root" ;;
  esac
}
trap cleanup EXIT
build_dir="$temporary_root/build"
manifest_dir="$build_dir/workdir/CustomTarget/ios"
mkdir -p "$manifest_dir" "$temporary_root/evidence"

# Keep the fixture SDK constant so only the target platform differs.
fixture_sdk=(-Xclang -target-sdk-version=27.2)
xcrun --sdk iphonesimulator clang -target arm64-apple-ios15.0-simulator \
  "${fixture_sdk[@]}" \
  -x c -c -o "$build_dir/simulator.o" - <<<'int nfv_simulator_member(void) { return 1; }'
xcrun libtool -static -o "$build_dir/simulator.a" "$build_dir/simulator.o"
printf '%s\n' "$build_dir/simulator.a" "$build_dir/simulator.o" > \
  "$manifest_dir/ios-all-static-libs.list"
report="$temporary_root/evidence/valid.tsv"
"$repository_root/scripts/libreoffice/verify-ios-simulator-static-inputs.sh" \
  "$build_dir" "$report" > "$temporary_root/evidence/valid.log"
if [[ "$(wc -l < "$report" | tr -d '[:space:]')" != 3 ]] ||
   ! rg -Fq '2 arm64 IOSSIMULATOR Mach-O members' \
     "$temporary_root/evidence/valid.log"; then
  echo "Simulator static-input verifier lost archive or object members" >&2
  exit 1
fi

xcrun --sdk iphoneos clang -target arm64-apple-ios15.0 \
  "${fixture_sdk[@]}" \
  -x c -c -o "$build_dir/device.o" - <<<'int nfv_device_member(void) { return 1; }'
printf '%s\n' "$build_dir/simulator.a" "$build_dir/device.o" > \
  "$manifest_dir/ios-all-static-libs.list"
if "$repository_root/scripts/libreoffice/verify-ios-simulator-static-inputs.sh" \
  "$build_dir" "$temporary_root/evidence/device-rejected.tsv" \
  > "$temporary_root/evidence/device-rejected.log" 2>&1; then
  echo "Simulator static-input verifier accepted a device object" >&2
  exit 1
fi
if [[ -e "$temporary_root/evidence/device-rejected.tsv" ]] ||
   ! rg -Fq 'wrong_platform=1' \
     "$temporary_root/evidence/device-rejected.log"; then
  sed -n '1,16p' "$temporary_root/evidence/device-rejected.log" >&2
  echo "Simulator device-object rejection did not reach the member-platform gate" >&2
  exit 1
fi

cp "$build_dir/simulator.a" "$temporary_root/outside.a"
printf '%s\n' "$build_dir/../outside.a" > \
  "$manifest_dir/ios-all-static-libs.list"
if "$repository_root/scripts/libreoffice/verify-ios-simulator-static-inputs.sh" \
  "$build_dir" "$temporary_root/evidence/escaped-rejected.tsv" \
  > "$temporary_root/evidence/escaped-rejected.log" 2>&1; then
  echo "Simulator static-input verifier accepted a path escaping the build" >&2
  exit 1
else
  escaped_status=$?
fi
if (( escaped_status != 65 )) || [[ -e "$temporary_root/evidence/escaped-rejected.tsv" ]] ||
   ! rg -Fq 'Simulator static input is outside the build or missing:' \
     "$temporary_root/evidence/escaped-rejected.log"; then
  echo "Simulator static-input path escape lacked the exit-65 traversal rejection" >&2
  exit 1
fi

if "$repository_root/scripts/libreoffice/build-ios-simulator-engine.sh" \
  relative "$build_dir" >/dev/null 2>&1; then
  echo "Simulator builder accepted a relative checkout" >&2
  exit 1
fi
if "$repository_root/scripts/libreoffice/assemble-ios-runtime.sh" \
  "$temporary_root/checkout" "$temporary_root/runtime" \
  ios-simulator-arm64 relative >/dev/null 2>&1; then
  echo "Simulator assembler accepted a relative build path" >&2
  exit 1
fi
if "$repository_root/scripts/libreoffice/write-security-build-metadata.sh" \
  "$temporary_root/checkout" ios-simulator-arm64 relative >/dev/null 2>&1; then
  echo "build attestation accepted a relative out-of-tree root" >&2
  exit 1
fi
echo "iOS Simulator static-input and path guards passed"
