#!/usr/bin/env bash
# Source-only shared boundary; Native admission supplies canonical RO Git layout.
nfv_joined_git_bind() {
  local private_root=${NFV_JOINED_GIT_PRIVATE_ROOT:-}
  local git_dir=${NFV_JOINED_GIT_READONLY_GIT_DIR:-}
  local common_dir=${NFV_JOINED_GIT_READONLY_COMMON_DIR:-}
  local objects=${NFV_JOINED_GIT_READONLY_OBJECTS:-}
  local operation=${NFV_JOINED_GIT_OPERATION_ID:-}
  local budget=${NFV_JOINED_GIT_PRIVATE_BUDGET_BYTES:-}
  local readonly_pin=${NFV_JOINED_GIT_READONLY_BINDING_SHA256:-}
  local p git_name
  [[ "$operation" =~ ^[A-Za-z0-9_-]{8,80}$ &&
     "$readonly_pin" =~ ^[a-f0-9]{64}$ &&
     "$budget" =~ ^[1-9][0-9]{0,8}$ ]] || return 65
  (( budget <= 134217728 )) || return 65
  for p in "$private_root" "$git_dir" "$common_dir" "$objects" "$checkout_dir"; do
    [[ "$p" == /* && "$p" != *:* && "$p" != *$'\n'* &&
       "$p" != *$'\r'* && -d "$p" && ! -L "$p" &&
       "$(CDPATH= cd -- "$p" && pwd -P)" == "$p" ]] || return 65
  done
  [[ -O "$private_root" ]] || return 65
  for p in "$git_dir" "$common_dir" "$objects" "$checkout_dir"; do
    case "$private_root/" in "$p/"*) return 65 ;; esac
    case "$p/" in "$private_root/"*) return 65 ;; esac
  done
  # This bounded binding supports one admitted original store. A store with its
  # own alternates needs a separately admitted closure, never silent traversal.
  [[ ! -e "$objects/info/alternates" && ! -L "$objects/info/alternates" &&
     ! -e "$objects/info/http-alternates" && ! -L "$objects/info/http-alternates" ]] || return 65
  if [[ -e "$private_root/operation" || -L "$private_root/operation" ]]; then
    [[ "${NFV_JOINED_GIT_BOUND_OPERATION:-}" == "$operation" &&
       -f "$private_root/operation" && ! -L "$private_root/operation" &&
       "$(<"$private_root/operation")" == "$operation" ]] || return 65
  else
    [[ -z "${NFV_JOINED_GIT_BOUND_OPERATION:-}" &&
       ! -e "$private_root/objects" && ! -L "$private_root/objects" &&
       ! -e "$private_root/tmp" && ! -L "$private_root/tmp" ]] || return 65
    (umask 077; mkdir "$private_root/objects" "$private_root/tmp"
      printf '%s\n' "$operation" > "$private_root/operation") || return 65
  fi
  for p in "$private_root/objects" "$private_root/tmp"; do
    [[ -d "$p" && ! -L "$p" && -O "$p" &&
       "$(CDPATH= cd -- "$p" && pwd -P)" == "$p" ]] || return 65
  done
  # Drop every inherited Git routing/config variable before any Git/helper.
  for git_name in ${!GIT_@}; do unset "$git_name"; done
  export GIT_DIR="$git_dir" GIT_COMMON_DIR="$common_dir" GIT_WORK_TREE="$checkout_dir"
  export GIT_OBJECT_DIRECTORY="$private_root/objects"
  export GIT_ALTERNATE_OBJECT_DIRECTORIES="$objects"
  export GIT_INDEX_FILE="$private_root/shared.index" TMPDIR="$private_root/tmp"
  export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_SYSTEM=/dev/null GIT_CONFIG_GLOBAL=/dev/null
  export GIT_CONFIG_COUNT=7 GIT_OPTIONAL_LOCKS=0 GIT_NO_REPLACE_OBJECTS=1
  export GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=/dev/null
  export GIT_CONFIG_KEY_1=core.fsmonitor GIT_CONFIG_VALUE_1=false
  export GIT_CONFIG_KEY_2=gc.auto GIT_CONFIG_VALUE_2=0
  export GIT_CONFIG_KEY_3=maintenance.auto GIT_CONFIG_VALUE_3=false
  export GIT_CONFIG_KEY_4=core.attributesFile GIT_CONFIG_VALUE_4=/dev/null
  export GIT_CONFIG_KEY_5=protocol.allow GIT_CONFIG_VALUE_5=never
  export GIT_CONFIG_KEY_6=core.splitIndex GIT_CONFIG_VALUE_6=false
  export NFV_JOINED_GIT_BOUND_OPERATION="$operation"
  export NFV_JOINED_GIT_PRIVATE_ROUTE=private-v1
  # A usable global index is private too; helpers may override it only beneath
  # inherited TMPDIR. No refs/config/update-index operation targets the real repo.
  git -C "$checkout_dir" read-tree HEAD
}
nfv_joined_git_account() {
  local usage kib
  usage=$(du -sk "$NFV_JOINED_GIT_PRIVATE_ROOT") || return 65
  kib=${usage%%[[:space:]]*}
  [[ "$kib" =~ ^[0-9]{1,12}$ ]] || return 65
  # Reserve one block for the binding receipt.
  (( kib * 1024 + 4096 <= NFV_JOINED_GIT_PRIVATE_BUDGET_BYTES )) || return 65
  printf 'OPERATION=%s\nPRIVATE_OBJECTS=%s\nREADONLY_OBJECTS=%s\nPRIVATE_KIB=%s\nREADONLY_BINDING_SHA256=%s\nTREE_OBJECTS_REQUIRE_PRIVATE_STORE=1\n' \
    "$NFV_JOINED_GIT_OPERATION_ID" "$GIT_OBJECT_DIRECTORY" \
    "$NFV_JOINED_GIT_READONLY_OBJECTS" "$kib" \
    "$NFV_JOINED_GIT_READONLY_BINDING_SHA256" \
    > "$NFV_JOINED_GIT_PRIVATE_ROOT/private-git-binding.env"
  # Objects are retained for Native evidence/consumption. No resolvability in
  # the original repository or after later private-store retirement is claimed.
}
