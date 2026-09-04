#!/usr/bin/env bash
set -euo pipefail

project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
artifact_path="${1:-$project_root/example/android/app/build/outputs/bundle/release/app-release.aab}"
mapping_path="${2:-$project_root/example/android/app/build/outputs/mapping/release/mapping.txt}"

if [[ ! -f "$artifact_path" ]]; then
  echo "Release artifact was not found: $artifact_path" >&2
  exit 1
fi

if ! command -v unzip >/dev/null 2>&1; then
  echo "unzip is required to inspect the Release artifact." >&2
  exit 1
fi

entries="$(unzip -Z1 "$artifact_path")"
for forbidden in \
  benchmark-text-5mb.txt \
  benchmark-csv-100k.csv \
  benchmark-pdf-10mb.pdf; do
  if grep -Eq "(^|/)${forbidden}$" <<<"$entries"; then
    echo "Release artifact contains a private test asset: $forbidden" >&2
    exit 1
  fi
done

if [[ ! -f "$mapping_path" ]]; then
  echo "R8 mapping was not found: $mapping_path" >&2
  exit 1
fi

pdfium_class="com.margelo.nitro.nitrofileviewer.PdfiumNative"
if ! grep -Fqx "$pdfium_class -> $pdfium_class:" "$mapping_path"; then
  echo "R8 did not preserve the name-bound PdfiumNative JNI class." >&2
  exit 1
fi

echo "Release artifact contains no private benchmark fixtures and preserves the Pdfium JNI class under R8."
