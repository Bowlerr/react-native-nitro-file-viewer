#!/usr/bin/env bash
set -euo pipefail

mode=${1:-}
package_root=${2:-}
if [[ $# -ne 2 || ( "$mode" != --check && "$mode" != --apply ) ||
      "$package_root" != /* || ! -d "$package_root" || -L "$package_root" ]]; then
  echo "usage: $0 --check|--apply /absolute/isolated-host/node_modules/react-native-nitro-file-viewer" >&2
  exit 64
fi
script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
repository_root=$(CDPATH= cd -- "$script_dir/../../../../.." && pwd -P)
canonical_root=$(CDPATH= cd -- "$package_root" && pwd -P)
if [[ "$canonical_root" != "$package_root" ||
      "$canonical_root" != "$repository_root"/.artifacts/*/node_modules/react-native-nitro-file-viewer ||
      ! -f "$package_root/package.json" ]]; then
  echo "Worker markers are restricted to an isolated diagnostic consumer under .artifacts." >&2
  exit 64
fi
node -e 'const fs=require("node:fs");const p=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));if(p.name!=="react-native-nitro-file-viewer")process.exit(65)' \
  "$package_root/package.json"
marker_patch="$script_dir/worker-exit-markers.patch"
patch --batch --forward --fuzz=0 --dry-run -p1 --directory "$package_root" \
  --input "$marker_patch"
if [[ "$mode" == --apply ]]; then
  patch --batch --forward --fuzz=0 -p1 --directory "$package_root" \
    --input "$marker_patch"
  shasum -a 256 "$marker_patch"
  for marker_file in LibreOfficeWorkerProtocol.kt LibreOfficeWorkerService.kt RemoteLibreOfficeDocumentBackend.kt; do
    shasum -a 256 "$package_root/android/src/main/java/com/margelo/nitro/nitrofileviewer/$marker_file"
  done
fi
