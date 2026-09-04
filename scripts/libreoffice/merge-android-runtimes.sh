#!/usr/bin/env bash
set -euo pipefail

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
repository_root=$(CDPATH= cd -- "$script_dir/../.." && pwd -P)
output_dir=${1:-}
if (( $# < 2 )) || [[ -z "$output_dir" || "$output_dir" != /* ]]; then
  echo "usage: $0 /absolute/output/runtime /absolute/partial-runtime [...]" >&2
  exit 64
fi
shift

# shellcheck source=/dev/null
. "$repository_root/third_party/libreoffice/revision.env"
if [[ ! "$ENGINE_SOURCE_DATE_EPOCH" =~ ^[0-9]+$ ]]; then
  echo "LibreOffice source-date epoch is invalid" >&2
  exit 65
fi
export SOURCE_DATE_EPOCH=$ENGINE_SOURCE_DATE_EPOCH

if [[ -e "$output_dir" || -L "$output_dir" || -e "${output_dir}.cdx.json" || -L "${output_dir}.cdx.json" ]]; then
  echo "output runtime or SBOM already exists: $output_dir" >&2
  exit 73
fi

output_parent=$(dirname -- "$output_dir")
output_name=$(basename -- "$output_dir")
mkdir -p "$output_parent"
temporary_runtime=$(mktemp -d "$output_parent/.${output_name}.merge.XXXXXX")
temporary_sbom=$(mktemp "$output_parent/.${output_name}.sbom.XXXXXX")
cleanup() {
  case "$temporary_runtime" in
    "$output_parent/.${output_name}.merge."*) rm -rf -- "$temporary_runtime" ;;
  esac
  case "$temporary_sbom" in
    "$output_parent/.${output_name}.sbom."*) rm -f -- "$temporary_sbom" ;;
  esac
}
trap cleanup EXIT

seen_abis='|'
merged_abis=()
first_runtime=''

for partial_dir in "$@"; do
  if [[ "$partial_dir" != /* || ! -d "$partial_dir" || -L "$partial_dir" ]]; then
    echo "partial runtime must be an absolute, non-symlink directory: $partial_dir" >&2
    exit 66
  fi

  invalid_entry=$(find "$partial_dir" ! -type f ! -type d -print -quit)
  if [[ -n "$invalid_entry" ]]; then
    echo "partial runtime contains a symlink or special filesystem entry: $invalid_entry" >&2
    exit 65
  fi

  if [[ ! -d "$partial_dir/abis" || ! -d "$partial_dir/jniLibs" ]]; then
    echo "partial runtime is missing ABI metadata or native libraries: $partial_dir" >&2
    exit 65
  fi

  shopt -s nullglob
  abi_files=("$partial_dir"/abis/*.env)
  native_entries=("$partial_dir"/jniLibs/*)
  shopt -u nullglob
  if (( ${#abi_files[@]} != 1 )); then
    echo "partial runtime must declare exactly one ABI: $partial_dir" >&2
    exit 65
  fi

  abi_file=${abi_files[0]}
  abi=$(basename -- "$abi_file" .env)
  case "$abi" in
    arm64-v8a|armeabi-v7a|x86_64|x86) ;;
    *)
      echo "partial runtime declares unsupported ABI: $abi" >&2
      exit 65
      ;;
  esac
  if (( ${#native_entries[@]} != 1 )) || [[ ! -d "$partial_dir/jniLibs/$abi" ]]; then
    echo "partial runtime must contain exactly the declared JNI ABI directory: $partial_dir" >&2
    exit 65
  fi
  if [[ "$seen_abis" == *"|$abi|"* ]]; then
    echo "duplicate Android ABI supplied to runtime merge: $abi" >&2
    exit 65
  fi

  "$script_dir/verify-assembled-android-runtime.sh" "$partial_dir" "$abi"

  if [[ -z "$first_runtime" ]]; then
    first_runtime=$partial_dir
    cp -R "$partial_dir/include" "$temporary_runtime/include"
    cp -R "$partial_dir/assets" "$temporary_runtime/assets"
    cp -R "$partial_dir/notices" "$temporary_runtime/notices"
    cp "$partial_dir/engine-metadata.env" "$temporary_runtime/engine-metadata.env"
    mkdir -p "$temporary_runtime/jniLibs" "$temporary_runtime/abis" "$temporary_runtime/source-link"
  else
    for shared_path in include notices; do
      if ! diff -qr -- "$first_runtime/$shared_path" "$partial_dir/$shared_path" >/dev/null; then
        echo "ABI runtimes contain different shared $shared_path trees: $first_runtime and $partial_dir" >&2
        exit 65
      fi
    done
    if ! node "$script_dir/compare-android-shared-assets.mjs" \
      "$first_runtime/assets" "$partial_dir/assets"; then
      echo "ABI runtimes contain different shared assets trees: $first_runtime and $partial_dir" >&2
      exit 65
    fi
    if ! cmp -s "$first_runtime/engine-metadata.env" "$partial_dir/engine-metadata.env"; then
      echo "ABI runtimes contain different engine metadata" >&2
      exit 65
    fi
  fi

  cp -R "$partial_dir/jniLibs/$abi" "$temporary_runtime/jniLibs/$abi"
  cp "$abi_file" "$temporary_runtime/abis/$abi.env"
  cp "$partial_dir/source-link/$abi.cdx.json" \
    "$temporary_runtime/source-link/$abi.cdx.json"
  seen_abis="${seen_abis}${abi}|"
  merged_abis+=("$abi")
done

for abi in "${merged_abis[@]}"; do
  "$script_dir/verify-assembled-android-runtime.sh" "$temporary_runtime" "$abi"
done

node "$script_dir/generate-runtime-sbom.mjs" \
  --runtime "$temporary_runtime" \
  --platform android \
  --output "$temporary_sbom"

mv "$temporary_runtime" "$output_dir"
temporary_runtime=''
mv "$temporary_sbom" "${output_dir}.cdx.json"
temporary_sbom=''
trap - EXIT

echo "Merged Android LibreOffice runtime for ${merged_abis[*]} at $output_dir"
