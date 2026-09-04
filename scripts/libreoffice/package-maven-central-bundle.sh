#!/usr/bin/env bash
set -euo pipefail

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
shared_signer="$script_dir/../repository/maven/sign-prepared-central-bundle.mjs"

if [[ "${1:-}" == "--help" ]]; then
  printf '%s\n' \
    'RETIRED: this LibreOffice-only Maven signer is not an authorized 1.0.0 release path.' \
    'Prepare the exact unsigned coordinate packet first, then use:' \
    "  node $shared_signer --help"
  exit 0
fi

printf '%s\n' \
  'ERROR: the legacy LibreOffice-only Maven signer is retired and never signs.' \
  'It does not bind the frozen unsigned packet, legal/release approvals, or a separately pinned authorization digest.' \
  "Use the shared fail-closed path instead: node $shared_signer --help" >&2
exit 64
