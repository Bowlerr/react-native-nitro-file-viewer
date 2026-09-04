#!/usr/bin/env bash
set -euo pipefail

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
repository_root=$(CDPATH= cd -- "$script_dir/../.." && pwd -P)
upstream_dir=${1:-}
maven_repository=${2:-}
runtime_version=${3:-}

if [[ -z "$upstream_dir" || -z "$maven_repository" || -z "$runtime_version" ||
      "$upstream_dir" != /* || "$maven_repository" != /* ]]; then
  echo "usage: $0 /absolute/upstream-inputs /absolute/maven-repository <version>" >&2
  exit 64
fi
if [[ ! -d "$upstream_dir" || -L "$upstream_dir" ]]; then
  echo "Pdfium upstream input directory is missing or is a symlink: $upstream_dir" >&2
  exit 66
fi

# shellcheck source=/dev/null
. "$repository_root/third_party/pdfium-android/revision.env"
if [[ "$runtime_version" != "$ARTIFACT_VERSION" ]]; then
  echo "Pdfium runtime version must match $ARTIFACT_VERSION" >&2
  exit 65
fi

archive_names=(
  pdfium-android-arm64.tgz
  pdfium-android-arm.tgz
  pdfium-android-x64.tgz
  pdfium-android-x86.tgz
)
archive_hashes=(
  "$ARM64_ARCHIVE_SHA256"
  "$ARM_ARCHIVE_SHA256"
  "$X64_ARCHIVE_SHA256"
  "$X86_ARCHIVE_SHA256"
)
abis=(arm64-v8a armeabi-v7a x86_64 x86)
target_cpus=(arm64 arm x64 x86)

for index in "${!archive_names[@]}"; do
  archive="$upstream_dir/${archive_names[$index]}"
  if [[ ! -f "$archive" || -L "$archive" ]]; then
    echo "Pdfium upstream archive is missing or is a symlink: $archive" >&2
    exit 66
  fi
  actual=$(shasum -a 256 "$archive" | sed 's/[[:space:]].*$//')
  if [[ "$actual" != "${archive_hashes[$index]}" ]]; then
    echo "Pdfium upstream archive checksum mismatch: ${archive_names[$index]}" >&2
    exit 65
  fi
  while IFS= read -r entry; do
    case "$entry" in
      ''|/*|../*|*/../*|*/..|*'//'*)
        echo "unsafe Pdfium archive entry in ${archive_names[$index]}: $entry" >&2
        exit 65
        ;;
    esac
  done < <(tar -tzf "$archive")
  if tar -tvzf "$archive" | awk 'substr($1, 1, 1) != "-" && substr($1, 1, 1) != "d" { found=1 } END { exit(found ? 0 : 1) }'; then
    echo "Pdfium archive contains a symlink or special file: ${archive_names[$index]}" >&2
    exit 65
  fi
done

attestation="$upstream_dir/pdfium-attestation.json"
if [[ ! -f "$attestation" || -L "$attestation" ||
      "$(shasum -a 256 "$attestation" | sed 's/[[:space:]].*$//')" != \
        "$ATTESTATION_SHA256" ]]; then
  echo "Pdfium attestation is missing or has the wrong checksum" >&2
  exit 65
fi

group_path=${ARTIFACT_GROUP//./\/}
artifact_directory="$maven_repository/$group_path/$ARTIFACT_NAME/$runtime_version"
if [[ -e "$artifact_directory" || -L "$artifact_directory" ]]; then
  echo "Maven artifact directory already exists: $artifact_directory" >&2
  exit 73
fi

mkdir -p "$maven_repository"
temporary_root=$(mktemp -d "$maven_repository/.nitro-pdfium-aar.XXXXXX")
cleanup() {
  case "${temporary_root:-}" in
    "$maven_repository"/.nitro-pdfium-aar.*) rm -rf -- "$temporary_root" ;;
  esac
}
trap cleanup EXIT

for index in "${!archive_names[@]}"; do
  extracted="$temporary_root/extracted/${abis[$index]}"
  mkdir -p "$extracted"
  tar -xzf "$upstream_dir/${archive_names[$index]}" -C "$extracted"
  for required in LICENSE VERSION args.gn lib/libpdfium.so licenses/pdfium.txt; do
    if [[ ! -s "$extracted/$required" || -L "$extracted/$required" ]]; then
      echo "Pdfium archive ${archive_names[$index]} is missing $required" >&2
      exit 65
    fi
  done
  grep -Fqx 'default_min_sdk_version = 23' "$extracted/args.gn"
  grep -Fqx 'pdf_enable_v8 = false' "$extracted/args.gn"
  grep -Fqx 'pdf_enable_xfa = false' "$extracted/args.gn"
  grep -Fqx "target_cpu = \"${target_cpus[$index]}\"" "$extracted/args.gn"
  grep -Fqx 'target_os = "android"' "$extracted/args.gn"
  if [[ "$(sed -n 's/^MAJOR=//p' "$extracted/VERSION")" != "154" ||
        "$(sed -n 's/^BUILD=//p' "$extracted/VERSION")" != "8021" ]]; then
    echo "Pdfium archive ${archive_names[$index]} has an unexpected version" >&2
    exit 65
  fi
done

reference="$temporary_root/extracted/arm64-v8a"
for abi in armeabi-v7a x86_64 x86; do
  candidate="$temporary_root/extracted/$abi"
  diff -qr "$reference/include" "$candidate/include" >/dev/null || {
    echo "Pdfium public headers differ across ABIs" >&2
    exit 65
  }
  diff -qr "$reference/licenses" "$candidate/licenses" >/dev/null || {
    echo "Pdfium redistribution notices differ across ABIs" >&2
    exit 65
  }
  cmp -s "$reference/LICENSE" "$candidate/LICENSE" || {
    echo "Pdfium binary-distribution licence differs across ABIs" >&2
    exit 65
  }
  cmp -s "$reference/VERSION" "$candidate/VERSION" || {
    echo "Pdfium version metadata differs across ABIs" >&2
    exit 65
  }
done

staging="$temporary_root/aar"
mkdir -p \
  "$staging/assets/nitro-file-viewer/pdfium/abis" \
  "$staging/assets/nitro-file-viewer/pdfium/notices" \
  "$staging/jni"
for abi in "${abis[@]}"; do
  mkdir -p \
    "$staging/jni/$abi" \
    "$staging/assets/nitro-file-viewer/pdfium/abis/$abi"
  cp "$temporary_root/extracted/$abi/lib/libpdfium.so" "$staging/jni/$abi/libpdfium.so"
  cp "$temporary_root/extracted/$abi/args.gn" \
    "$staging/assets/nitro-file-viewer/pdfium/abis/$abi/args.gn"
done
cp "$reference/LICENSE" \
  "$staging/assets/nitro-file-viewer/pdfium/notices/bblanchon-pdfium-binaries-MIT.txt"
cp "$reference/licenses/"* "$staging/assets/nitro-file-viewer/pdfium/notices/"
cp "$reference/VERSION" "$staging/assets/nitro-file-viewer/pdfium/VERSION"
cp "$attestation" "$staging/assets/nitro-file-viewer/pdfium/pdfium-attestation.json"

printf '%s\n' \
  '<?xml version="1.0" encoding="utf-8"?>' \
  '<manifest xmlns:android="http://schemas.android.com/apk/res/android"' \
  '    package="com.nitrofileviewer.pdfium.runtime">' \
  '  <uses-sdk android:minSdkVersion="24" />' \
  '</manifest>' > "$staging/AndroidManifest.xml"
printf '%s\n' \
  "RUNTIME_VERSION=$runtime_version" \
  "PDFIUM_VERSION=$PDFIUM_VERSION" \
  "SOURCE_REPOSITORY=$SOURCE_REPOSITORY" \
  "SOURCE_BRANCH=$SOURCE_BRANCH" \
  "SOURCE_REVISION=$SOURCE_REVISION" \
  "BINARY_REPOSITORY=$BINARY_REPOSITORY" \
  "BINARY_RELEASE_TAG=$BINARY_RELEASE_TAG" \
  "BINARY_REVISION=$BINARY_REVISION" \
  "MIN_ANDROID_API=$MIN_ANDROID_API" \
  "ATTESTATION_SHA256=$ATTESTATION_SHA256" > \
  "$staging/assets/nitro-file-viewer/pdfium/distribution.env"

find "$staging" -type f -exec touch -t 202001010000 {} +
aar_name="$ARTIFACT_NAME-$runtime_version.aar"
aar_path="$temporary_root/$aar_name"
(
  cd "$staging"
  LC_ALL=C find . -type f -print | sed 's#^./##' | LC_ALL=C sort |
    zip -X -9 -q "$aar_path" -@
)
aar_sha256=$(shasum -a 256 "$aar_path" | sed 's/[[:space:]].*$//')
if [[ "$aar_sha256" != "$ARTIFACT_SHA256" ]]; then
  echo "Generated Pdfium AAR does not match the frozen artifact pin: expected $ARTIFACT_SHA256, found $aar_sha256" >&2
  exit 65
fi
"$script_dir/verify-pdfium-runtime-aar.sh" \
  "$aar_path" "$runtime_version" >/dev/null

pom_name="$ARTIFACT_NAME-$runtime_version.pom"
printf '%s\n' \
  '<?xml version="1.0" encoding="UTF-8"?>' \
  '<project xmlns="http://maven.apache.org/POM/4.0.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 https://maven.apache.org/xsd/maven-4.0.0.xsd">' \
  '  <modelVersion>4.0.0</modelVersion>' \
  "  <groupId>$ARTIFACT_GROUP</groupId>" \
  "  <artifactId>$ARTIFACT_NAME</artifactId>" \
  "  <version>$runtime_version</version>" \
  '  <packaging>aar</packaging>' \
  '  <name>Nitro File Viewer PDFium Runtime</name>' \
  '  <description>Pinned, API-24-compatible PDFium runtime for react-native-nitro-file-viewer.</description>' \
  '  <url>https://github.com/chrisbowler/react-native-nitro-file-viewer</url>' \
  '  <licenses><license><name>MIT, BSD-3-Clause, Apache-2.0 and bundled third-party licences</name><url>https://github.com/bblanchon/pdfium-binaries</url><distribution>repo</distribution></license></licenses>' \
  '  <scm><url>https://github.com/chrisbowler/react-native-nitro-file-viewer</url><connection>scm:git:https://github.com/chrisbowler/react-native-nitro-file-viewer.git</connection></scm>' \
  '  <developers><developer><id>chrisbowler</id><name>Chris Bowler</name></developer></developers>' \
  '</project>' > "$temporary_root/$pom_name"

aar_sha512=$(shasum -a 512 "$aar_path" | sed 's/[[:space:]].*$//')
aar_sha1=$(shasum -a 1 "$aar_path" | sed 's/[[:space:]].*$//')
aar_size=$(wc -c < "$aar_path" | tr -d '[:space:]')
module_name="$ARTIFACT_NAME-$runtime_version.module"
printf '%s\n' \
  '{' \
  '  "formatVersion": "1.1",' \
  "  \"component\": {\"group\": \"$ARTIFACT_GROUP\", \"module\": \"$ARTIFACT_NAME\", \"version\": \"$runtime_version\"}," \
  '  "createdBy": {"nitro-file-viewer": {"version": "1"}},' \
  '  "variants": [{' \
  '    "name": "releaseRuntimeElements",' \
  '    "attributes": {"org.gradle.category": "library", "org.gradle.libraryelements": "aar", "org.gradle.status": "release", "org.gradle.usage": "java-runtime"},' \
  "    \"files\": [{\"name\": \"$aar_name\", \"url\": \"$aar_name\", \"size\": $aar_size, \"sha512\": \"$aar_sha512\", \"sha256\": \"$aar_sha256\", \"sha1\": \"$aar_sha1\"}]" \
  '  }]' \
  '}' > "$temporary_root/$module_name"

library_hashes=()
for abi in "${abis[@]}"; do
  library_hashes+=("$(shasum -a 256 "$staging/jni/$abi/libpdfium.so" | sed 's/[[:space:]].*$//')")
done
sbom_name="$ARTIFACT_NAME-$runtime_version-sbom.cdx.json"
printf '%s\n' \
  '{' \
  '  "$schema": "http://cyclonedx.org/schema/bom-1.6.schema.json",' \
  '  "bomFormat": "CycloneDX",' \
  '  "specVersion": "1.6",' \
  '  "version": 1,' \
  "  \"metadata\": {\"component\": {\"type\": \"library\", \"group\": \"$ARTIFACT_GROUP\", \"name\": \"$ARTIFACT_NAME\", \"version\": \"$runtime_version\", \"hashes\": [{\"alg\": \"SHA-256\", \"content\": \"$aar_sha256\"}]}}," \
  '  "components": [' \
  "    {\"type\": \"library\", \"name\": \"pdfium\", \"version\": \"$PDFIUM_VERSION\", \"hashes\": [{\"alg\": \"SHA-256\", \"content\": \"${library_hashes[0]}\"}], \"licenses\": [{\"expression\": \"$LICENSE_EXPRESSION\"}], \"externalReferences\": [{\"type\": \"vcs\", \"url\": \"$SOURCE_REPOSITORY#$SOURCE_REVISION\"}]}," \
  "    {\"type\": \"file\", \"name\": \"libpdfium.so (armeabi-v7a)\", \"hashes\": [{\"alg\": \"SHA-256\", \"content\": \"${library_hashes[1]}\"}]}," \
  "    {\"type\": \"file\", \"name\": \"libpdfium.so (x86_64)\", \"hashes\": [{\"alg\": \"SHA-256\", \"content\": \"${library_hashes[2]}\"}]}," \
  "    {\"type\": \"file\", \"name\": \"libpdfium.so (x86)\", \"hashes\": [{\"alg\": \"SHA-256\", \"content\": \"${library_hashes[3]}\"}]}" \
  '  ]' \
  '}' > "$temporary_root/$sbom_name"

provenance_name="$ARTIFACT_NAME-$runtime_version-provenance.json"
printf '%s\n' \
  '{' \
  '  "schemaVersion": 1,' \
  "  \"coordinate\": \"$ARTIFACT_GROUP:$ARTIFACT_NAME:$runtime_version\"," \
  "  \"aarSha256\": \"$aar_sha256\"," \
  "  \"pdfiumVersion\": \"$PDFIUM_VERSION\"," \
  "  \"sourceRepository\": \"$SOURCE_REPOSITORY\"," \
  "  \"sourceBranch\": \"$SOURCE_BRANCH\"," \
  "  \"sourceRevision\": \"$SOURCE_REVISION\"," \
  "  \"binaryRepository\": \"$BINARY_REPOSITORY\"," \
  "  \"binaryReleaseTag\": \"$BINARY_RELEASE_TAG\"," \
  "  \"binaryRevision\": \"$BINARY_REVISION\"," \
  "  \"attestationSha256\": \"$ATTESTATION_SHA256\"," \
  "  \"minimumAndroidApi\": $MIN_ANDROID_API," \
  "  \"upstreamArchives\": {\"arm64-v8a\": \"$ARM64_ARCHIVE_SHA256\", \"armeabi-v7a\": \"$ARM_ARCHIVE_SHA256\", \"x86_64\": \"$X64_ARCHIVE_SHA256\", \"x86\": \"$X86_ARCHIVE_SHA256\"}," \
  "  \"nativeLibraries\": {\"arm64-v8a\": \"${library_hashes[0]}\", \"armeabi-v7a\": \"${library_hashes[1]}\", \"x86_64\": \"${library_hashes[2]}\", \"x86\": \"${library_hashes[3]}\"}" \
  '}' > "$temporary_root/$provenance_name"

for file in "$aar_name" "$pom_name" "$module_name" "$sbom_name" "$provenance_name"; do
  digest=$(shasum -a 256 "$temporary_root/$file" | sed 's/[[:space:]].*$//')
  printf '%s\n' "$digest" > "$temporary_root/$file.sha256"
  printf '%s  %s\n' "$digest" "$file" >> "$temporary_root/checksums.sha256"
done

rm -rf -- "$staging" "$temporary_root/extracted"
mkdir -p "$(dirname -- "$artifact_directory")"
mv "$temporary_root" "$artifact_directory"
temporary_root=''
trap - EXIT
echo "Staged Android Pdfium Maven artifact at $artifact_directory"
echo "AAR SHA-256: $aar_sha256"
