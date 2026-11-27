#!/usr/bin/env bash

set -euo pipefail

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "Host bridge integration currently requires macOS and a LibreOffice app runtime." >&2
  exit 2
fi
if [[ ! -x /usr/bin/sandbox-exec ]]; then
  echo "Host bridge integration requires macOS sandbox-exec for its no-network boundary." >&2
  exit 2
fi

if [[ -z "${LIBREOFFICE_CONTENTS:-}" || -z "${LIBREOFFICE_INCLUDE_ROOT:-}" ]]; then
  cat >&2 <<'USAGE'
Set both environment variables before running:
  LIBREOFFICE_CONTENTS=/path/to/LibreOffice-or-CollaboraOffice.app/Contents
  LIBREOFFICE_INCLUDE_ROOT=/path/to/libreoffice/include
USAGE
  exit 2
fi
if [[ ! -d "${LIBREOFFICE_CONTENTS}" || ! -d "${LIBREOFFICE_INCLUDE_ROOT}" ]]; then
  echo "LibreOffice contents and include roots must both be directories." >&2
  exit 2
fi
LIBREOFFICE_CONTENTS="$(cd "${LIBREOFFICE_CONTENTS}" && pwd -P)"
LIBREOFFICE_INCLUDE_ROOT="$(cd "${LIBREOFFICE_INCLUDE_ROOT}" && pwd -P)"
NFV_HOST_OWNER_HOME="$(cd "${HOME:?HOME must identify the inherited owner home}" && pwd -P)"

HOST_BRIDGE_SCOPE="${NFV_HOST_BRIDGE_SCOPE:-}"
case "${HOST_BRIDGE_SCOPE}" in
  "" | external-encrypted-ppt | encrypted-cell-budget | password-isolation) ;;
  *)
    echo "Unsupported NFV_HOST_BRIDGE_SCOPE: ${HOST_BRIDGE_SCOPE}" >&2
    exit 2
    ;;
esac

SCRIPT_DIRECTORY="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPOSITORY_ROOT="$(cd "${SCRIPT_DIRECTORY}/../.." && pwd)"
FIXTURE_DIRECTORY="${1:-${REPOSITORY_ROOT}/fixtures/office}"
PROFILE_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/nfv-lok-profile.XXXXXX")"
BINARY_PATH="${PROFILE_ROOT}/libreoffice-bridge-integration"
ISOLATED_FIXTURE_DIRECTORY="${PROFILE_ROOT}/fixtures"
EXTERNAL_ENCRYPTED_PPT_SOURCE="${NFV_EXTERNAL_ENCRYPTED_PPT_DIRECTORY:-}"
ISOLATED_EXTERNAL_ENCRYPTED_PPT_DIRECTORY="${PROFILE_ROOT}/external-encrypted-ppt"
EXTERNAL_ENCRYPTED_PPT_ARGUMENT=""

if [[ "${HOST_BRIDGE_SCOPE}" == external-encrypted-ppt && \
      -z "${EXTERNAL_ENCRYPTED_PPT_SOURCE}" ]]; then
  echo "Focused encrypted-PPT scope requires NFV_EXTERNAL_ENCRYPTED_PPT_DIRECTORY." >&2
  exit 2
fi

if [[ -f "${LIBREOFFICE_INCLUDE_ROOT}/COKit/COKit.hxx" ]]; then
  COKIT_RUNTIME="${LIBREOFFICE_CONTENTS}/Frameworks/libsofficeapp.dylib"
  if [[ ! -s "${COKIT_RUNTIME}" ]] || [[ $(wc -c < "${COKIT_RUNTIME}") -le 1000 ]]; then
    COKIT_RUNTIME="${LIBREOFFICE_CONTENTS}/Frameworks/libmergedlo.dylib"
  fi
  if [[ ! -f "${COKIT_RUNTIME}" ]]; then
    echo "Collabora host runtime is missing." >&2
    exit 2
  fi
  if ! COKIT_SYMBOLS=$(nm -gU "${COKIT_RUNTIME}" 2>/dev/null); then
    echo "Collabora host runtime symbols could not be read." >&2
    exit 2
  fi
  for symbol in \
    _cokit_hook_2 \
    _cokit_document_load_with_import_budget_for_open \
    _cokit_current_password_request_open_id \
    _cokit_reply_current_password_request; do
    if ! awk -v required="$symbol" '$NF == required { found = 1 } END { exit(found ? 0 : 1) }' \
      <<< "$COKIT_SYMBOLS"; then
      echo "Collabora host runtime does not export $symbol." >&2
      exit 2
    fi
  done
fi

BRIDGE_LINK_FLAGS=()
if [[ -f "${LIBREOFFICE_INCLUDE_ROOT}/COKit/COKit.hxx" ]]; then
  # The typed COKit import entry is exported by the runtime loaded in main().
  BRIDGE_LINK_FLAGS+=(-Wl,-undefined,dynamic_lookup)
fi

cleanup() {
  chmod -R u+w "${PROFILE_ROOT}" 2>/dev/null || true
  rm -rf "${PROFILE_ROOT}"
}
trap cleanup EXIT

python3 "${SCRIPT_DIRECTORY}/verify_fixture_manifest.py" \
  "${FIXTURE_DIRECTORY}/manifest.json"

mkdir -p "${PROFILE_ROOT}/cache"
mkdir -p "${ISOLATED_FIXTURE_DIRECTORY}"
cp -R "${FIXTURE_DIRECTORY}/." "${ISOLATED_FIXTURE_DIRECTORY}"
chmod -R a-w "${ISOLATED_FIXTURE_DIRECTORY}"

if [[ -n "${EXTERNAL_ENCRYPTED_PPT_SOURCE}" ]]; then
  if [[ ! -d "${EXTERNAL_ENCRYPTED_PPT_SOURCE}" ]]; then
    echo "NFV_EXTERNAL_ENCRYPTED_PPT_DIRECTORY is not a directory." >&2
    exit 2
  fi
  mkdir -p "${ISOLATED_EXTERNAL_ENCRYPTED_PPT_DIRECTORY}"
  for fixture in \
    Password_Protected-56-hello.ppt \
    Password_Protected-hello.ppt \
    Password_Protected-np-hello.ppt \
    Password_Protected-56-hello.pps \
    Password_Protected-hello.pps \
    Password_Protected-np-hello.pps; do
    if [[ ! -f "${EXTERNAL_ENCRYPTED_PPT_SOURCE}/${fixture}" ]]; then
      echo "Missing external encrypted PPT/PPS fixture: ${fixture}" >&2
      exit 2
    fi
    cp "${EXTERNAL_ENCRYPTED_PPT_SOURCE}/${fixture}" \
      "${ISOLATED_EXTERNAL_ENCRYPTED_PPT_DIRECTORY}/${fixture}"
  done
  chmod -R a-w "${ISOLATED_EXTERNAL_ENCRYPTED_PPT_DIRECTORY}"
  EXTERNAL_ENCRYPTED_PPT_ARGUMENT="${ISOLATED_EXTERNAL_ENCRYPTED_PPT_DIRECTORY}"
fi

c++ \
  -std=c++20 \
  -O2 \
  -Wall \
  -Wextra \
  -Werror \
  -DNITRO_FILE_VIEWER_ENABLE_LIBREOFFICEKIT \
  -I"${LIBREOFFICE_INCLUDE_ROOT}" \
  "${REPOSITORY_ROOT}/cpp/libreoffice/NitroLegacyPptCrypto.cpp" \
  "${REPOSITORY_ROOT}/cpp/libreoffice/NitroLibreOfficeKitBridge.cpp" \
  "${REPOSITORY_ROOT}/cpp/libreoffice/NitroLibreOfficeKitParsing.cpp" \
  "${REPOSITORY_ROOT}/tests/libreoffice_bridge_integration_test.cpp" \
  "${BRIDGE_LINK_FLAGS[@]}" \
  -lz \
  -o "${BINARY_PATH}"

XDG_CACHE_HOME="${PROFILE_ROOT}/cache" \
TMPDIR="${PROFILE_ROOT}" \
SAL_USE_VCLPLUGIN=svp \
NFV_HOST_BRIDGE_SCOPE="${HOST_BRIDGE_SCOPE}" \
NFV_EXTERNAL_ENCRYPTED_PPT_DIRECTORY="${EXTERNAL_ENCRYPTED_PPT_ARGUMENT}" \
/usr/bin/sandbox-exec \
  -D "NFV_OWNER_HOME=${NFV_HOST_OWNER_HOME}" \
  -p '(version 1) (allow default) (deny network*) (deny file-write* (subpath (param "NFV_OWNER_HOME")))' \
  "${BINARY_PATH}" \
  "${LIBREOFFICE_CONTENTS}" \
  "file://${PROFILE_ROOT}/profile" \
  "${ISOLATED_FIXTURE_DIRECTORY}"
