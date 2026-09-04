#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 3 ]]; then
  echo "usage: $0 /absolute/path/to/soffice /absolute/base-fixture-dir /absolute/output-dir" >&2
  exit 64
fi

soffice_bin="$1"
base_dir="$2"
output_dir="$3"

for path in "$soffice_bin" "$base_dir/document.docx" "$base_dir/spreadsheet.xlsx" "$base_dir/presentation.pptx"; do
  if [[ ! -e "$path" ]]; then
    echo "missing fixture conversion input: $path" >&2
    exit 66
  fi
done

mkdir -p "$output_dir"
if [[ -n "$(find "$output_dir" -mindepth 1 -print -quit)" ]]; then
  echo "fixture output directory must be empty: $output_dir" >&2
  exit 73
fi

profile_dir="$(mktemp -d "${TMPDIR:-/tmp}/nfv-fixture-libreoffice.XXXXXX")"
trap 'rm -rf "$profile_dir"' EXIT
profile_url="file://$profile_dir"
mkdir -p "$profile_dir/cache"

cp "$base_dir/document.docx" "$output_dir/document.docx"
cp "$base_dir/spreadsheet.xlsx" "$output_dir/spreadsheet.xlsx"
cp "$base_dir/presentation.pptx" "$output_dir/presentation.pptx"

convert() {
  local source="$1"
  local format="$2"
  HOME="$profile_dir" XDG_CACHE_HOME="$profile_dir/cache" \
    "$soffice_bin" --headless "-env:UserInstallation=$profile_url" \
    --convert-to "$format" --outdir "$output_dir" "$source"
}

convert "$base_dir/document.docx" odt
convert "$base_dir/document.docx" doc
convert "$base_dir/document.docx" rtf
convert "$base_dir/document.docx" pdf
convert "$base_dir/spreadsheet.xlsx" ods
convert "$base_dir/spreadsheet.xlsx" xls
convert "$base_dir/presentation.pptx" odp
convert "$base_dir/presentation.pptx" ppt
convert "$base_dir/presentation.pptx" pps
convert "$base_dir/presentation.pptx" ppsx

echo "Converted fixture formats into $output_dir"
