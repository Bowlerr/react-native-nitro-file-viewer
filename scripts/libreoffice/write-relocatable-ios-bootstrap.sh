#!/usr/bin/env bash
set -euo pipefail

resource_dir=${1:-}
if [[ -z "$resource_dir" || "$resource_dir" != /* || ! -d "$resource_dir/program" ||
      -L "$resource_dir" || -L "$resource_dir/program" ]]; then
  echo "usage: $0 /absolute/path/to/new/ios-runtime/resources" >&2
  exit 64
fi

# COKit's generated iOS rc files use the application bundle root. The binary
# runtime is instead installed in a namespaced CocoaPods resource bundle.
# Bootstrap's ORIGIN is relative to the configuration file itself.
printf '%s\n' \
  '[Bootstrap]' \
  'URE_BOOTSTRAP=${ORIGIN}/fundamentalrc' \
  'HOME=$SYSUSERHOME' > "$resource_dir/rc"
printf '%s\n' \
  '[Bootstrap]' \
  'BRAND_BASE_DIR=${ORIGIN}' \
  'BRAND_INI_DIR=${ORIGIN}' \
  'BRAND_SHARE_SUBDIR=share' \
  'BRAND_SHARE_RESOURCE_SUBDIR=program/resource' \
  'CONFIGURATION_LAYERS=xcsxcu:${BRAND_BASE_DIR}/share/registry  res:${BRAND_BASE_DIR}/share/registry' \
  'LO_LIB_DIR=${ORIGIN}/lib/' \
  'UNO_TYPES=${ORIGIN}/udkapi.rdb  ${ORIGIN}/offapi.rdb' \
  'UNO_SERVICES=${ORIGIN}/services.rdb  ${ORIGIN}/services/services.rdb' \
  'OSL_SOCKET_PATH=$SYSUSERHOME' > "$resource_dir/fundamentalrc"
printf '%s\n' \
  '[Bootstrap]' \
  'URE_BOOTSTRAP=${ORIGIN}/fundamentalrc' \
  'HOME=$SYSUSERHOME' > "$resource_dir/program/rc"
printf '%s\n' \
  '[Bootstrap]' \
  'BRAND_BASE_DIR=${ORIGIN}/..' \
  'BRAND_INI_DIR=${ORIGIN}/..' \
  'BRAND_SHARE_SUBDIR=share' \
  'BRAND_SHARE_RESOURCE_SUBDIR=program/resource' \
  'CONFIGURATION_LAYERS=xcsxcu:${BRAND_BASE_DIR}/share/registry  res:${BRAND_BASE_DIR}/share/registry' \
  'LO_LIB_DIR=${ORIGIN}/../lib/' \
  'UNO_TYPES=${ORIGIN}/../udkapi.rdb  ${ORIGIN}/../offapi.rdb' \
  'UNO_SERVICES=${ORIGIN}/../services.rdb  ${ORIGIN}/../services/services.rdb' \
  'OSL_SOCKET_PATH=$SYSUSERHOME' > "$resource_dir/program/fundamentalrc"
