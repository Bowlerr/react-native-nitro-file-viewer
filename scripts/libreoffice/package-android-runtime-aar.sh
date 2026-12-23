#!/usr/bin/env bash
set -euo pipefail

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
repository_root=$(CDPATH= cd -- "$script_dir/../.." && pwd -P)
runtime_dir=${1:-}
maven_repository=${2:-}
runtime_version=${3:-}

if [[ -z "$runtime_dir" || -z "$maven_repository" || -z "$runtime_version" ||
      "$runtime_dir" != /* || "$maven_repository" != /* ]]; then
  echo "usage: $0 /absolute/path/four-abi-runtime /absolute/path/maven-repository <version>" >&2
  exit 64
fi
if [[ ! "$runtime_version" =~ ^([0-9]+\.[0-9]+\.[0-9]+)([.-][0-9A-Za-z.-]+)?$ ]]; then
  echo "invalid runtime version: $runtime_version" >&2
  exit 64
fi
prefab_version=${BASH_REMATCH[1]}
if [[ ! -d "$runtime_dir" || -L "$runtime_dir" ]]; then
  echo "assembled Android runtime is missing or is a symlink: $runtime_dir" >&2
  exit 66
fi

# shellcheck source=/dev/null
. "$repository_root/third_party/libreoffice/revision.env"
# shellcheck source=/dev/null
. "$repository_root/third_party/libreoffice/distribution.env"

android_packaging_manifest="$repository_root/third_party/libreoffice/android-packaging-patches.sha256"
if [[ ! "$ANDROID_PACKAGING_PATCH_SET_SHA256" =~ ^[0-9a-f]{64}$ ||
      ! "$ANDROID_PACKAGING_NDK_REVISION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ||
      "$ANDROID_PACKAGING_NDK_REVISION" != "$ANDROID_NDK_REVISION" ]]; then
  echo "Android packaging identity is missing or inconsistent in revision.env" >&2
  exit 65
fi
if [[ ! -f "$android_packaging_manifest" || -L "$android_packaging_manifest" ]]; then
  echo "Android packaging patch manifest is missing or unsafe" >&2
  exit 66
fi
actual_android_packaging_manifest_sha=$(shasum -a 256 \
  "$android_packaging_manifest" | sed 's/[[:space:]].*$//')
if [[ "$actual_android_packaging_manifest_sha" != "$ANDROID_PACKAGING_PATCH_SET_SHA256" ]] ||
   ! (cd "$(dirname -- "$android_packaging_manifest")" &&
      shasum -a 256 -c "$(basename -- "$android_packaging_manifest")" >/dev/null); then
  echo "Android packaging patch manifest does not match revision.env" >&2
  exit 65
fi

expected_abis=(arm64-v8a armeabi-v7a x86_64 x86)
for abi in "${expected_abis[@]}"; do
  "$script_dir/verify-assembled-android-runtime.sh" "$runtime_dir" "$abi" >/dev/null
done
actual_abis=$(find "$runtime_dir/jniLibs" -mindepth 1 -maxdepth 1 -type d -print |
  sed 's#.*/##' | LC_ALL=C sort | tr '\n' ' ' | sed 's/[[:space:]]*$//')
if [[ "$actual_abis" != "arm64-v8a armeabi-v7a x86 x86_64" ]]; then
  echo "release AAR requires exactly four Android ABIs; found: $actual_abis" >&2
  exit 65
fi

runtime_sbom="${runtime_dir}.cdx.json"
if [[ ! -s "$runtime_sbom" || -L "$runtime_sbom" ]]; then
  echo "exact-file Android runtime SBOM is missing: $runtime_sbom" >&2
  exit 65
fi
node "$script_dir/verify-runtime-sbom.mjs" \
  --runtime "$runtime_dir" \
  --platform android \
  --sbom "$runtime_sbom" >/dev/null

group_path=${ANDROID_RUNTIME_GROUP//./\/}
artifact_directory="$maven_repository/$group_path/$ANDROID_RUNTIME_ARTIFACT/$runtime_version"
if [[ -e "$artifact_directory" || -L "$artifact_directory" ]]; then
  echo "Maven artifact directory already exists: $artifact_directory" >&2
  exit 73
fi

mkdir -p "$maven_repository"
temporary_root=$(mktemp -d "$maven_repository/.nitro-file-viewer-aar.XXXXXX")
cleanup() {
  case "$temporary_root" in
    "$maven_repository"/.nitro-file-viewer-aar.*) rm -rf -- "$temporary_root" ;;
  esac
}
trap cleanup EXIT

# Keep the runtime layout until the inventory covers the final payload.
staging="$temporary_root/aar"
mkdir -p "$staging"/{assets,abis,include,jniLibs,notices,source-link}
cp -R "$runtime_dir/assets/." "$staging/assets/"
cp -R "$runtime_dir/jniLibs/." "$staging/jniLibs/"
cp -R "$runtime_dir/include/COKit" "$staging/include/"
cp "$runtime_dir/abis/"*.env "$staging/abis/"
cp "$runtime_dir/notices/LibreOffice-"* "$staging/notices/"
cp "$runtime_dir/source-link/"*.cdx.json "$staging/source-link/"
cp "$runtime_dir/engine-metadata.env" "$staging/"

# LibreOffice ships a small number of Glade editor-only comments that can
# contain the original contributor's absolute resource path. They are not read
# at runtime and must not leak into the distributed AAR.
while IFS= read -r ui_file; do
  LC_ALL=C sed \
    '/<!--[[:space:]]*interface-local-resource-path[[:space:]]/d' \
    "$ui_file" > "$ui_file.sanitized"
  mv "$ui_file.sanitized" "$ui_file"
done < <(find "$staging/assets" -type f -name '*.ui' -print)

sbom_name="$ANDROID_RUNTIME_ARTIFACT-$runtime_version-sbom.cdx.json"
if [[ "$prefab_version" == 1.0.1 ]]; then
  # Maven recipients can obtain this AAR without the npm wrapper.
  supplements="$staging/notices/supplemental"
  mkdir "$supplements"
  cp "$repository_root/third_party/notices/SOURCE-AVAILABILITY.txt" "$staging/notices/"
  cp "$repository_root/third_party/notices/Android-NDK-r27b-libcxx-LICENSE.txt" "$supplements/"
  for component in CoinMP ICU PDFium-bundled-components additional-bundled-components libexttextcat libpng libtiff; do
    cp "$repository_root/third_party/libreoffice/notices/LibreOffice-$component-LICENSE.txt" "$supplements/"
  done
  SOURCE_DATE_EPOCH="$ENGINE_SOURCE_DATE_EPOCH" node "$script_dir/generate-runtime-sbom.mjs" \
    --runtime "$staging" --platform android --output "$temporary_root/$sbom_name" >/dev/null
else
  cp "$runtime_sbom" "$temporary_root/$sbom_name"
fi
runtime_sbom_sha256=$(shasum -a 256 "$temporary_root/$sbom_name" | sed 's/[[:space:]].*$//')

mkdir -p "$staging/prefab/modules/cokit" "$staging/assets/nitro-file-viewer"
mv "$staging/include" "$staging/prefab/modules/cokit/"
mv "$staging/jniLibs" "$staging/jni"
mv "$staging"/{abis,notices,source-link,engine-metadata.env} "$staging/assets/nitro-file-viewer/"

printf '%s\n' \
  '<?xml version="1.0" encoding="utf-8"?>' \
  '<manifest xmlns:android="http://schemas.android.com/apk/res/android"' \
  '    package="com.nitrofileviewer.libreoffice.runtime">' \
  "  <uses-sdk android:minSdkVersion=\"$ANDROID_MIN_API\" />" \
  '</manifest>' > "$staging/AndroidManifest.xml"
printf '%s\n' \
  '{' \
  '  "name": "nitro_file_viewer_libreoffice_runtime",' \
  '  "schema_version": 2,' \
  '  "dependencies": [],' \
  "  \"version\": \"$prefab_version\"" \
  '}' > "$staging/prefab/prefab.json"
printf '%s\n' \
  '{' \
  '  "export_libraries": [],' \
  '  "android": {}' \
  '}' > "$staging/prefab/modules/cokit/module.json"
printf '%s\n' \
  "RUNTIME_VERSION=$runtime_version" \
  "ANDROID_RUNTIME_GROUP=$ANDROID_RUNTIME_GROUP" \
  "ANDROID_RUNTIME_ARTIFACT=$ANDROID_RUNTIME_ARTIFACT" \
  "ANDROID_MIN_API=$ANDROID_MIN_API" \
  "ENGINE_REVISION=$ENGINE_REVISION" \
  "CURL_VERSION=$CURL_VERSION" \
  "SECURITY_PATCH_SHA256=$SECURITY_PATCH_SHA256" \
  "ANDROID_COMPAT_PATCH_SHA256=$ANDROID_COMPAT_PATCH_SHA256" \
  "ANDROID_PACKAGING_PATCH_SET_SHA256=$ANDROID_PACKAGING_PATCH_SET_SHA256" \
  "ANDROID_PACKAGING_NDK_REVISION=$ANDROID_PACKAGING_NDK_REVISION" \
  "RUNTIME_SBOM_SHA256=$runtime_sbom_sha256" > \
  "$staging/assets/nitro-file-viewer/distribution.env"

# ZIP stores DOS timestamps. A fixed epoch plus sorted input produces identical
# AAR bytes from identical runtime trees on macOS and Linux.
find "$staging" -type f -exec touch -t 202001010000 {} +
aar_name="$ANDROID_RUNTIME_ARTIFACT-$runtime_version.aar"
aar_path="$temporary_root/$aar_name"
(
  cd "$staging"
  LC_ALL=C find . -type f -print | sed 's#^./##' | LC_ALL=C sort | zip -X -9 -q "$aar_path" -@
)
"$script_dir/verify-android-runtime-aar.sh" "$aar_path" "$runtime_version" >/dev/null

pom_name="$ANDROID_RUNTIME_ARTIFACT-$runtime_version.pom"
printf '%s\n' \
  '<?xml version="1.0" encoding="UTF-8"?>' \
  '<project xmlns="http://maven.apache.org/POM/4.0.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 https://maven.apache.org/xsd/maven-4.0.0.xsd">' \
  '  <modelVersion>4.0.0</modelVersion>' \
  "  <groupId>$ANDROID_RUNTIME_GROUP</groupId>" \
  "  <artifactId>$ANDROID_RUNTIME_ARTIFACT</artifactId>" \
  "  <version>$runtime_version</version>" \
  '  <packaging>aar</packaging>' \
  '  <name>Nitro File Viewer LibreOffice Runtime</name>' \
  '  <description>Pinned offline LibreOffice runtime for react-native-nitro-file-viewer.</description>' \
  '  <url>https://github.com/Bowlerr/react-native-nitro-file-viewer</url>' \
  '  <licenses><license><name>Mozilla Public License 2.0 and bundled third-party licences</name><url>https://www.mozilla.org/MPL/2.0/</url><distribution>repo</distribution></license></licenses>' \
  '  <scm><url>https://github.com/Bowlerr/react-native-nitro-file-viewer</url><connection>scm:git:https://github.com/Bowlerr/react-native-nitro-file-viewer.git</connection></scm>' \
  '  <developers><developer><id>Bowlerr</id><name>Chris Bowler</name></developer></developers>' \
  '</project>' > "$temporary_root/$pom_name"

aar_sha256=$(shasum -a 256 "$aar_path" | sed 's/[[:space:]].*$//')
aar_sha512=$(shasum -a 512 "$aar_path" | sed 's/[[:space:]].*$//')
aar_sha1=$(shasum -a 1 "$aar_path" | sed 's/[[:space:]].*$//')
aar_size=$(wc -c < "$aar_path" | tr -d '[:space:]')
module_name="$ANDROID_RUNTIME_ARTIFACT-$runtime_version.module"
printf '%s\n' \
  '{' \
  '  "formatVersion": "1.1",' \
  "  \"component\": {\"group\": \"$ANDROID_RUNTIME_GROUP\", \"module\": \"$ANDROID_RUNTIME_ARTIFACT\", \"version\": \"$runtime_version\"}," \
  '  "createdBy": {"nitro-file-viewer": {"version": "1"}},' \
  '  "variants": [{' \
  '    "name": "releaseRuntimeElements",' \
  '    "attributes": {"org.gradle.category": "library", "org.gradle.libraryelements": "aar", "org.gradle.status": "release", "org.gradle.usage": "java-runtime"},' \
  "    \"files\": [{\"name\": \"$aar_name\", \"url\": \"$aar_name\", \"size\": $aar_size, \"sha512\": \"$aar_sha512\", \"sha256\": \"$aar_sha256\", \"sha1\": \"$aar_sha1\"}]" \
  '  }]' \
  '}' > "$temporary_root/$module_name"

provenance_name="$ANDROID_RUNTIME_ARTIFACT-$runtime_version-provenance.json"
ndk_revision=$(sed -n 's/^ANDROID_NDK_REVISION=//p' \
  "$runtime_dir/abis/arm64-v8a.env" | sed -n '1p')
ndk_archive_name=$(sed -n 's/^ANDROID_NDK_ARCHIVE_NAME=//p' \
  "$runtime_dir/abis/arm64-v8a.env" | sed -n '1p')
ndk_archive_url=$(sed -n 's/^ANDROID_NDK_ARCHIVE_URL=//p' \
  "$runtime_dir/abis/arm64-v8a.env" | sed -n '1p')
ndk_archive_bytes=$(sed -n 's/^ANDROID_NDK_ARCHIVE_BYTES=//p' \
  "$runtime_dir/abis/arm64-v8a.env" | sed -n '1p')
ndk_archive_sha1=$(sed -n 's/^ANDROID_NDK_ARCHIVE_SHA1=//p' \
  "$runtime_dir/abis/arm64-v8a.env" | sed -n '1p')
ndk_archive_sha256=$(sed -n 's/^ANDROID_NDK_ARCHIVE_SHA256=//p' \
  "$runtime_dir/abis/arm64-v8a.env" | sed -n '1p')
if [[ "$ndk_revision" != "$ANDROID_PACKAGING_NDK_REVISION" ]]; then
  echo "Android runtime NDK does not match the reviewed packaging NDK" >&2
  exit 65
fi
printf '%s\n' \
  '{' \
  '  "schemaVersion": 1,' \
  "  \"coordinate\": \"$ANDROID_RUNTIME_GROUP:$ANDROID_RUNTIME_ARTIFACT:$runtime_version\"," \
  "  \"aarSha256\": \"$aar_sha256\"," \
  "  \"engineRepository\": \"$ENGINE_REPOSITORY\"," \
  "  \"engineRevision\": \"$ENGINE_REVISION\"," \
  "  \"curlVersion\": \"$CURL_VERSION\"," \
  "  \"securityPatchSha256\": \"$SECURITY_PATCH_SHA256\"," \
  "  \"androidCompatPatchSha256\": \"$ANDROID_COMPAT_PATCH_SHA256\"," \
  "  \"androidPackagingPatchSetSha256\": \"$ANDROID_PACKAGING_PATCH_SET_SHA256\"," \
  "  \"androidPackagingNdkRevision\": \"$ANDROID_PACKAGING_NDK_REVISION\"," \
  "  \"runtimeSbomSha256\": \"$runtime_sbom_sha256\"," \
  "  \"androidNdkRevision\": \"$ndk_revision\"," \
  "  \"androidNdkArchiveName\": \"$ndk_archive_name\"," \
  "  \"androidNdkArchiveUrl\": \"$ndk_archive_url\"," \
  "  \"androidNdkArchiveBytes\": $ndk_archive_bytes," \
  "  \"androidNdkArchiveSha1\": \"$ndk_archive_sha1\"," \
  "  \"androidNdkArchiveSha256\": \"$ndk_archive_sha256\"," \
  "  \"minimumAndroidApi\": $ANDROID_MIN_API," \
  '  "abis": ["arm64-v8a", "armeabi-v7a", "x86_64", "x86"]' \
  '}' > "$temporary_root/$provenance_name"

for file in \
  "$aar_name" "$pom_name" "$module_name" "$sbom_name" "$provenance_name"; do
  digest=$(shasum -a 256 "$temporary_root/$file" | sed 's/[[:space:]].*$//')
  printf '%s\n' "$digest" > "$temporary_root/$file.sha256"
  printf '%s  %s\n' "$digest" "$file" >> "$temporary_root/checksums.sha256"
done

rm -rf -- "$staging"
node "$script_dir/verify-android-maven-attestation.mjs" \
  --aar "$temporary_root/$aar_name" \
  --sbom "$temporary_root/$sbom_name" \
  --provenance "$temporary_root/$provenance_name" \
  --version "$runtime_version" >/dev/null
mkdir -p "$(dirname -- "$artifact_directory")"
mv "$temporary_root" "$artifact_directory"
temporary_root=''
trap - EXIT
echo "Staged Android LibreOffice Maven artifact at $artifact_directory"
echo "AAR SHA-256: $aar_sha256"
