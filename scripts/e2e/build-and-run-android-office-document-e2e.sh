#!/usr/bin/env bash
set -euo pipefail

device_id=${1:-}
expected_target=${2:-}
runtime_dir=${3:-}
maestro_scope=${4:-android-office-documents}
if [[ -z "$device_id" || -z "$expected_target" || -z "$runtime_dir" ||
      "$runtime_dir" != /* ||
      ! "$expected_target" =~ ^[A-Za-z0-9_.-]+$ ]]; then
  echo "usage: $0 <project-owned-android-serial> <expected-avd-name|physical> /absolute/path/to/assembled-android-runtime [android-office-documents|android-office-all|android-release-all]" >&2
  exit 64
fi
if [[ "$maestro_scope" != android-office-documents &&
      "$maestro_scope" != android-office-all &&
      "$maestro_scope" != android-release-all ]]; then
  echo "scope must be android-office-documents, android-office-all, or android-release-all" >&2
  exit 64
fi

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
repository_root=$(CDPATH= cd -- "$script_dir/../.." && pwd -P)
android_directory="$repository_root/example/android"
gradle_home=${NFV_ANDROID_GRADLE_HOME:-"$repository_root/.artifacts/android-gradle-home"}
if [[ "$gradle_home" != /* ]]; then
  echo "NFV_ANDROID_GRADLE_HOME must be an absolute path when provided" >&2
  exit 64
fi
apk_path="$android_directory/app/build/outputs/apk/release/app-release.apk"
android_sdk=${ANDROID_SDK_ROOT:-${ANDROID_HOME:-}}
aapt2_override=${NFV_ANDROID_AAPT2:-}
if [[ -z "$aapt2_override" && -n "$android_sdk" ]]; then
  aapt2_override="$android_sdk/build-tools/36.0.0/aapt2"
fi
if [[ -z "$aapt2_override" || "$aapt2_override" != /* ||
      ! -x "$aapt2_override" ]]; then
  echo "Set NFV_ANDROID_AAPT2 to the absolute executable aapt2 path for the offline build" >&2
  exit 69
fi

"$repository_root/scripts/libreoffice/verify-assembled-android-runtime.sh" \
  "$runtime_dir" arm64-v8a

mkdir -p "$gradle_home"
(
  cd "$android_directory"
  GRADLE_USER_HOME="$gradle_home" ./gradlew \
    :app:assembleRelease \
    :unicode-password-e2e:assembleRelease \
    --offline \
    --no-daemon \
    --console=plain \
    -PincludeViewerFixtures=true \
    -PnitroFileViewerLibreOfficeRuntimeDir="$runtime_dir" \
    -Pandroid.aapt2FromMavenOverride="$aapt2_override" \
    -PreactNativeArchitectures=arm64-v8a
)

"$repository_root/scripts/android/verify-release-offline-manifest.sh"
"$repository_root/scripts/android/verify-apk-16kb-alignment.sh" "$apk_path"
"$script_dir/run-office-document-e2e.sh" \
  "$device_id" "$apk_path" "$expected_target" "$maestro_scope"
