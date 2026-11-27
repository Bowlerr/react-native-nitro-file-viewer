#!/usr/bin/env bash
set -euo pipefail

archive=${1:-}
architecture=${2:-}
platform=${3:-}
minimum_os=${4:-14.5}
sdk=${5:-26.0}
if [[ -z "$archive" || "$archive" != /* || ! -s "$archive" || -L "$archive" ||
      ( "$architecture" != arm64 && "$architecture" != x86_64 ) ||
      ( "$platform" != IOS && "$platform" != IOSSIMULATOR ) ]]; then
  echo "usage: $0 /absolute/path/to/thin.a arm64|x86_64 IOS|IOSSIMULATOR [minimum-os] [sdk]" >&2
  exit 64
fi
if [[ "$(xcrun lipo -archs "$archive")" != "$architecture" ]]; then
  echo "archive is not thin $architecture: $archive" >&2
  exit 65
fi

members=$(xcrun ar -t "$archive" | awk '$0 !~ /^__.SYMDEF/ { count++ } END { print count + 0 }')
if (( members == 0 )); then
  echo "archive has no Mach-O members: $archive" >&2
  exit 65
fi

# otool emits one LC_BUILD_VERSION for every object in a static archive. Match
# that count to the full member inventory, not a sampled subset. An old device
# object relabelled as a Simulator library is rejected even when lipo says arm64.
xcrun otool -l "$archive" | awk \
  -v members="$members" \
  -v expected_platform="$platform" \
  -v expected_minimum="$minimum_os" \
  -v expected_sdk="$sdk" '
  $1 == "cmd" && $2 == "LC_BUILD_VERSION" { builds++; in_build = 1; next }
  $1 == "cmd" && $2 ~ /^LC_VERSION_MIN_/ { legacy++ }
  in_build && $1 == "platform" {
    platforms++
    if (expected_platform == "IOS") {
      if ($2 != "IOS" && $2 != "2") wrong_platform++
    } else if ($2 != "IOSSIMULATOR" && $2 != "7") wrong_platform++
    next
  }
  in_build && $1 == "minos" {
    minimums++
    if ($2 != expected_minimum) wrong_minimum++
    next
  }
  in_build && $1 == "sdk" {
    sdks++
    if ($2 != expected_sdk && $2 != "n/a") wrong_sdk++
    in_build = 0
  }
  END {
    printf "members=%d build_versions=%d platforms=%d minimums=%d sdks=%d legacy=%d wrong_platform=%d wrong_minimum=%d wrong_sdk=%d\n", members, builds, platforms, minimums, sdks, legacy, wrong_platform, wrong_minimum, wrong_sdk
    if (builds != members || platforms != members || minimums != members ||
        sdks != members || legacy != 0 || wrong_platform != 0 ||
        wrong_minimum != 0 || wrong_sdk != 0) exit 65
  }'
