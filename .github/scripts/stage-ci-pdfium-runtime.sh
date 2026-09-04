#!/usr/bin/env bash
set -euo pipefail

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
repository_root=$(CDPATH= cd -- "$script_dir/../.." && pwd -P)
upstream_output=${1:-}
maven_output=${2:-}

if [[ -z "$upstream_output" || -z "$maven_output" ||
      "$upstream_output" != /* || "$maven_output" != /* ]]; then
  echo "usage: $0 /absolute/upstream-output /absolute/maven-output" >&2
  exit 64
fi
if [[ "$upstream_output" == "$maven_output" ]]; then
  echo "Pdfium upstream and Maven outputs must be different directories" >&2
  exit 64
fi
for output in "$upstream_output" "$maven_output"; do
  if [[ -e "$output" || -L "$output" ]]; then
    echo "Pdfium CI output already exists: $output" >&2
    exit 73
  fi
  output_parent=$(dirname -- "$output")
  if [[ -L "$output_parent" ]]; then
    echo "Pdfium CI output parent must not be a symlink: $output_parent" >&2
    exit 65
  fi
  mkdir -p "$output_parent"
done

for required_command in curl gh shasum tar unzip zipinfo strings; do
  if ! command -v "$required_command" >/dev/null 2>&1; then
    echo "required command is unavailable: $required_command" >&2
    exit 69
  fi
done

# shellcheck source=/dev/null
. "$repository_root/third_party/pdfium-android/revision.env"
if [[ "$BINARY_REPOSITORY" != "https://github.com/bblanchon/pdfium-binaries" ||
      "$BINARY_RELEASE_TAG" != "chromium/8021" ||
      ! "$BINARY_REVISION" =~ ^[0-9a-f]{40}$ ]]; then
  echo "Pdfium binary release identity is not the reviewed CI source" >&2
  exit 65
fi

attestation_source="$repository_root/.github/ci/pdfium-attestation.json"
attestation_bytes=$(wc -c < "$attestation_source" 2>/dev/null | tr -d '[:space:]' || true)
attestation_sha256=$(shasum -a 256 "$attestation_source" 2>/dev/null |
  sed 's/[[:space:]].*$//' || true)
if [[ ! -f "$attestation_source" || -L "$attestation_source" ||
      "$attestation_bytes" != "18168" ||
      "$attestation_sha256" != "$ATTESTATION_SHA256" ]]; then
  echo "committed Pdfium attestation does not match the reviewed pin" >&2
  exit 65
fi

temporary_parent=$(dirname -- "$maven_output")
temporary_root=$(mktemp -d "$temporary_parent/.nitro-file-viewer-pdfium-ci.XXXXXX")
cleanup() {
  case "${temporary_root:-}" in
    "$temporary_parent"/.nitro-file-viewer-pdfium-ci.*)
      rm -rf -- "$temporary_root"
      ;;
  esac
}
trap cleanup EXIT

upstream_stage="$temporary_root/upstream"
maven_stage="$temporary_root/maven"
mkdir -m 0700 -p "$upstream_stage" "$maven_stage"
cp "$attestation_source" "$upstream_stage/pdfium-attestation.json"

archive_names=(
  pdfium-android-arm.tgz
  pdfium-android-arm64.tgz
  pdfium-android-x64.tgz
  pdfium-android-x86.tgz
)
archive_hashes=(
  "$ARM_ARCHIVE_SHA256"
  "$ARM64_ARCHIVE_SHA256"
  "$X64_ARCHIVE_SHA256"
  "$X86_ARCHIVE_SHA256"
)
encoded_release_tag=${BINARY_RELEASE_TAG//\//%2F}
release_base="$BINARY_REPOSITORY/releases/download/$encoded_release_tag"
certificate_identity='https://github.com/bblanchon/pdfium-binaries/.github/workflows/build-all.yml@refs/heads/master'

for index in "${!archive_names[@]}"; do
  archive="$upstream_stage/${archive_names[$index]}"
  curl --fail --location --silent --show-error \
    --retry 3 --retry-all-errors \
    --proto '=https' --tlsv1.2 \
    --output "$archive" "$release_base/${archive_names[$index]}"
  actual_sha256=$(shasum -a 256 "$archive" | sed 's/[[:space:]].*$//')
  if [[ "$actual_sha256" != "${archive_hashes[$index]}" ]]; then
    echo "downloaded Pdfium archive checksum mismatch: ${archive_names[$index]}" >&2
    exit 65
  fi
  env -u GH_TOKEN -u GITHUB_TOKEN \
    gh attestation verify "$archive" \
      --bundle "$attestation_source" \
      --repo bblanchon/pdfium-binaries \
      --cert-identity "$certificate_identity" \
      --source-ref refs/heads/master \
      --source-digest "$BINARY_REVISION" \
      --predicate-type 'https://slsa.dev/provenance/v1' \
      --deny-self-hosted-runners >/dev/null
done

"$repository_root/scripts/android/package-pdfium-runtime-aar.sh" \
  "$upstream_stage" "$maven_stage" "$ARTIFACT_VERSION" >/dev/null
group_path=${ARTIFACT_GROUP//./\/}
artifact_directory="$maven_stage/$group_path/$ARTIFACT_NAME/$ARTIFACT_VERSION"
aar="$artifact_directory/$ARTIFACT_NAME-$ARTIFACT_VERSION.aar"
NFV_EXPECTED_PDFIUM_AAR_SHA256="$ARTIFACT_SHA256" \
  "$repository_root/scripts/android/verify-pdfium-runtime-aar.sh" \
  "$aar" "$ARTIFACT_VERSION" >/dev/null
(
  cd "$artifact_directory"
  shasum -a 256 -c checksums.sha256 >/dev/null
)
if find "$maven_stage" -type l -print -quit | grep -q .; then
  echo "staged Pdfium Maven repository contains a symlink" >&2
  exit 65
fi

mv "$upstream_stage" "$upstream_output"
mv "$maven_stage" "$maven_output"
rmdir "$temporary_root"
temporary_root=''
trap - EXIT

echo "Staged exact pinned Pdfium runtime for hosted CI at $maven_output"
echo "No LibreOffice runtime, signing operation, or upload was performed."
