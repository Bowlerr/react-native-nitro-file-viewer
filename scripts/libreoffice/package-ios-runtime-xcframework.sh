#!/usr/bin/env bash
set -euo pipefail

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
repository_root=$(CDPATH= cd -- "$script_dir/../.." && pwd -P)
runtime_dir=${1:-}
output_dir=${2:-}
runtime_version=${3:-}

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "iOS runtime packaging requires macOS and Xcode." >&2
  exit 69
fi
if [[ -z "$runtime_dir" || -z "$output_dir" || -z "$runtime_version" ||
      "$runtime_dir" != /* || "$output_dir" != /* ]]; then
  echo "usage: $0 /absolute/path/ios-runtime /absolute/output/directory <version>" >&2
  exit 64
fi
if [[ ! "$runtime_version" =~ ^[0-9]+\.[0-9]+\.[0-9]+([.-][0-9A-Za-z.-]+)?$ ]]; then
  echo "invalid runtime version: $runtime_version" >&2
  exit 64
fi
if [[ -e "$output_dir" || -L "$output_dir" ]]; then
  echo "iOS runtime output already exists: $output_dir" >&2
  exit 73
fi

"$script_dir/verify-assembled-ios-runtime.sh" "$runtime_dir" >/dev/null
runtime_sbom="${runtime_dir}.cdx.json"
if [[ ! -s "$runtime_sbom" || -L "$runtime_sbom" ]]; then
  echo "exact-file iOS runtime SBOM is missing: $runtime_sbom" >&2
  exit 65
fi
source_link_sbom="$runtime_dir/source-link/ios-arm64.cdx.json"
if [[ ! -s "$source_link_sbom" || -L "$source_link_sbom" ]]; then
  echo "iOS source-link SBOM is missing: $source_link_sbom" >&2
  exit 65
fi

# shellcheck source=/dev/null
. "$repository_root/third_party/libreoffice/revision.env"
# shellcheck source=/dev/null
. "$repository_root/third_party/libreoffice/distribution.env"

# Apple libtool/ar otherwise preserve or synthesize archive-member timestamps,
# changing the XCFramework ZIP even when every input byte is identical.
export ZERO_AR_DATE=1
export LC_ALL=C

output_parent=$(dirname -- "$output_dir")
mkdir -p "$output_parent"
temporary_root=$(mktemp -d "$output_parent/.nitro-file-viewer-xcframework.XXXXXX")
cleanup() {
  case "$temporary_root" in
    "$output_parent"/.nitro-file-viewer-xcframework.*) rm -rf -- "$temporary_root" ;;
  esac
}
trap cleanup EXIT

payload="$temporary_root/payload"
mkdir -p "$payload"
device_library_dir="$temporary_root/device-library"
simulator_library_dir="$temporary_root/simulator-library"
mkdir -p "$device_library_dir" "$simulator_library_dir"
# CocoaPods derives a single -l flag from the vendored XCFramework. Every
# static-library slice therefore needs the same basename even though the files
# live under different XCFramework library identifiers.
runtime_library_name=libNitroFileViewerLibreOfficeRuntime.a
device_library="$device_library_dir/$runtime_library_name"
(
  cd "$runtime_dir"
  xcrun libtool -static -o "$device_library" -filelist ios-all-static-libs.list
)
if [[ "$(xcrun lipo -archs "$device_library")" != "arm64" ]]; then
  echo "merged iOS runtime library is not arm64-only" >&2
  exit 65
fi

simulator_libraries=()
for arch in arm64 x86_64; do
  object="$temporary_root/cokit-stub-$arch.o"
  library="$temporary_root/libNitroFileViewerLibreOfficeRuntime-simulator-$arch.a"
  xcrun --sdk iphonesimulator clang++ \
    -std=c++20 \
    -arch "$arch" \
    -mios-simulator-version-min=15.1 \
    -I "$runtime_dir/include" \
    -c "$script_dir/ios-runtime-stub/cokit_stub.cpp" \
    -o "$object"
  xcrun ar -rcs "$library" "$object"
  simulator_libraries+=("$library")
done
simulator_library="$simulator_library_dir/$runtime_library_name"
xcrun lipo -create "${simulator_libraries[@]}" -output "$simulator_library"

xcframework="$payload/NitroFileViewerLibreOfficeRuntime.xcframework"
xcodebuild -create-xcframework \
  -library "$device_library" -headers "$runtime_dir/include" \
  -library "$simulator_library" -headers "$runtime_dir/include" \
  -output "$xcframework"
# xcodebuild may emit AvailableLibraries in a nondeterministic order. The two
# validated identifiers and paths are fixed by this packaging contract, so
# canonicalize the plist before hashing the payload.
printf '%s\n' \
  '<?xml version="1.0" encoding="UTF-8"?>' \
  '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">' \
  '<plist version="1.0"><dict>' \
  '  <key>AvailableLibraries</key><array>' \
  '    <dict>' \
  "      <key>BinaryPath</key><string>$runtime_library_name</string>" \
  '      <key>HeadersPath</key><string>Headers</string>' \
  '      <key>LibraryIdentifier</key><string>ios-arm64</string>' \
  "      <key>LibraryPath</key><string>$runtime_library_name</string>" \
  '      <key>SupportedArchitectures</key><array><string>arm64</string></array>' \
  '      <key>SupportedPlatform</key><string>ios</string>' \
  '    </dict>' \
  '    <dict>' \
  "      <key>BinaryPath</key><string>$runtime_library_name</string>" \
  '      <key>HeadersPath</key><string>Headers</string>' \
  '      <key>LibraryIdentifier</key><string>ios-arm64_x86_64-simulator</string>' \
  "      <key>LibraryPath</key><string>$runtime_library_name</string>" \
  '      <key>SupportedArchitectures</key><array><string>arm64</string><string>x86_64</string></array>' \
  '      <key>SupportedPlatform</key><string>ios</string>' \
  '      <key>SupportedPlatformVariant</key><string>simulator</string>' \
  '    </dict>' \
  '  </array>' \
  '  <key>CFBundlePackageType</key><string>XFWK</string>' \
  '  <key>XCFrameworkFormatVersion</key><string>1.0</string>' \
  '</dict></plist>' > "$xcframework/Info.plist"
plutil -lint "$xcframework/Info.plist" >/dev/null

resources="$payload/NitroFileViewerLibreOfficeResources.bundle"
mkdir -p "$resources/notices"
cp -R "$runtime_dir/resources/." "$resources/"
cp "$runtime_dir/notices/LibreOffice-"* "$resources/notices/"
printf '%s\n' \
  '<?xml version="1.0" encoding="UTF-8"?>' \
  '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">' \
  '<plist version="1.0"><dict>' \
  '  <key>CFBundleDevelopmentRegion</key><string>en</string>' \
  '  <key>CFBundleIdentifier</key><string>io.github.chrisbowler.NitroFileViewerLibreOfficeResources</string>' \
  '  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>' \
  '  <key>CFBundleName</key><string>NitroFileViewerLibreOfficeResources</string>' \
  '  <key>CFBundlePackageType</key><string>BNDL</string>' \
  "  <key>CFBundleShortVersionString</key><string>$runtime_version</string>" \
  "  <key>CFBundleVersion</key><string>$runtime_version</string>" \
  '</dict></plist>' > "$resources/Info.plist"
printf '%s\n' \
  '<?xml version="1.0" encoding="UTF-8"?>' \
  '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">' \
  '<plist version="1.0"><dict>' \
  '  <key>NSPrivacyAccessedAPITypes</key><array/>' \
  '  <key>NSPrivacyCollectedDataTypes</key><array/>' \
  '  <key>NSPrivacyTracking</key><false/>' \
  '  <key>NSPrivacyTrackingDomains</key><array/>' \
  '</dict></plist>' > "$resources/PrivacyInfo.xcprivacy"

printf '%s\n' \
  "RUNTIME_VERSION=$runtime_version" \
  "IOS_RUNTIME_POD=$IOS_RUNTIME_POD" \
  "ENGINE_REPOSITORY=$ENGINE_REPOSITORY" \
  "ENGINE_REVISION=$ENGINE_REVISION" \
  "CURL_VERSION=$CURL_VERSION" \
  "SECURITY_PATCH_SHA256=$SECURITY_PATCH_SHA256" \
  "IOS_COMPAT_PATCH_SHA256=$IOS_COMPAT_PATCH_SHA256" \
  'DEVICE_SUPPORT=ios-arm64' \
  'SIMULATOR_SUPPORT=explicit-unavailable-stub' > "$payload/engine-metadata.env"

find "$payload" -type f -exec touch -t 202001010000 {} +
archive_name="$IOS_RUNTIME_POD-$runtime_version.zip"
archive_path="$temporary_root/$archive_name"
(
  cd "$payload"
  LC_ALL=C find . -type f -print | sed 's#^./##' | LC_ALL=C sort | zip -X -9 -q "$archive_path" -@
)
"$script_dir/verify-ios-runtime-xcframework.sh" "$archive_path" "$runtime_version" >/dev/null

archive_sha256=$(shasum -a 256 "$archive_path" | sed 's/[[:space:]].*$//')
archive_size=$(wc -c < "$archive_path" | tr -d '[:space:]')
podspec_name="$IOS_RUNTIME_POD.podspec"
archive_url="https://github.com/chrisbowler/react-native-nitro-file-viewer/releases/download/v$runtime_version/$archive_name"
printf '%s\n' \
  'Pod::Spec.new do |s|' \
  "  s.name = '$IOS_RUNTIME_POD'" \
  "  s.version = '$runtime_version'" \
  "  s.summary = 'Pinned offline LibreOffice runtime for Nitro File Viewer'" \
  "  s.homepage = 'https://github.com/chrisbowler/react-native-nitro-file-viewer'" \
  "  s.license = { :type => 'MPL-2.0', :file => 'NitroFileViewerLibreOfficeResources.bundle/notices/LibreOffice-LICENSE.txt' }" \
  "  s.author = 'Chris Bowler'" \
  "  s.source = { :http => '$archive_url', :sha256 => '$archive_sha256' }" \
  "  s.platform = :ios, '15.1'" \
  "  s.vendored_frameworks = 'NitroFileViewerLibreOfficeRuntime.xcframework'" \
  "  s.resources = 'NitroFileViewerLibreOfficeResources.bundle'" \
  "  s.preserve_paths = 'engine-metadata.env'" \
  "  s.frameworks = 'MobileCoreServices'" \
  "  s.libraries = 'z', 'iconv', 'sqlite3'" \
  'end' > "$temporary_root/$podspec_name"

sbom_name="$IOS_RUNTIME_POD-$runtime_version-sbom.cdx.json"
source_link_sbom_name="$IOS_RUNTIME_POD-$runtime_version-source-link-sbom.cdx.json"
provenance_name="$IOS_RUNTIME_POD-$runtime_version-provenance.json"
cp "$runtime_sbom" "$temporary_root/$sbom_name"
cp "$source_link_sbom" "$temporary_root/$source_link_sbom_name"
source_link_sbom_sha256=$(shasum -a 256 "$source_link_sbom" | sed 's/[[:space:]].*$//')
printf '%s\n' \
  '{' \
  '  "schemaVersion": 1,' \
  "  \"pod\": \"$IOS_RUNTIME_POD\"," \
  "  \"version\": \"$runtime_version\"," \
  "  \"archiveSha256\": \"$archive_sha256\"," \
  "  \"archiveSizeBytes\": $archive_size," \
  "  \"engineRepository\": \"$ENGINE_REPOSITORY\"," \
  "  \"engineRevision\": \"$ENGINE_REVISION\"," \
  "  \"curlVersion\": \"$CURL_VERSION\"," \
  "  \"securityPatchSha256\": \"$SECURITY_PATCH_SHA256\"," \
  "  \"iosCompatibilityPatchSha256\": \"$IOS_COMPAT_PATCH_SHA256\"," \
  "  \"sourceLinkSbomSha256\": \"$source_link_sbom_sha256\"," \
  '  "deviceSlices": ["ios-arm64"],' \
  '  "simulatorSlices": ["ios-arm64-stub", "ios-x86_64-stub"],' \
  '  "simulatorOfficeRendering": false' \
  '}' > "$temporary_root/$provenance_name"

rm -rf -- "$payload"
rm -f -- \
  "${simulator_libraries[@]}" \
  "$temporary_root"/cokit-stub-*.o
rm -rf -- "$device_library_dir" "$simulator_library_dir"
for file in \
  "$archive_name" "$podspec_name" "$sbom_name" "$source_link_sbom_name" "$provenance_name"; do
  digest=$(shasum -a 256 "$temporary_root/$file" | sed 's/[[:space:]].*$//')
  printf '%s\n' "$digest" > "$temporary_root/$file.sha256"
  printf '%s  %s\n' "$digest" "$file" >> "$temporary_root/checksums.sha256"
done

mv "$temporary_root" "$output_dir"
temporary_root=''
trap - EXIT
echo "Staged iOS LibreOffice runtime artifacts at $output_dir"
echo "Archive SHA-256: $archive_sha256"
