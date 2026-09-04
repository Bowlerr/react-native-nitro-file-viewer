#!/usr/bin/env bash
set -euo pipefail

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
repository_root=$(CDPATH= cd -- "$script_dir/../.." && pwd -P)

if [[ "$(uname -s)" != Darwin ]]; then
  echo "this wrapper is for macOS; use build-android-engine.sh directly on Linux" >&2
  exit 69
fi

if [[ $# -ne 3 ]]; then
  echo "usage: $0 /absolute/pinned/collabora-checkout <arm64-v8a|armeabi-v7a|x86_64|x86> /absolute/output/runtime" >&2
  exit 64
fi

for required_command in colima docker docker-buildx; do
  if ! command -v "$required_command" >/dev/null; then
    echo "$required_command is required; install Colima, the Docker CLI, and Docker Buildx before running this script" >&2
    exit 69
  fi
done

profile=${NFV_COLIMA_PROFILE:-nfv}
colima_cpus=${NFV_COLIMA_CPUS:-6}
colima_memory_gib=${NFV_COLIMA_MEMORY_GIB:-12}
colima_disk_gib=${NFV_COLIMA_DISK_GIB:-220}
colima_root_disk_gib=${NFV_COLIMA_ROOT_DISK_GIB:-30}

if [[ ! "$profile" =~ ^[a-zA-Z0-9][a-zA-Z0-9_-]*$ ]]; then
  echo "NFV_COLIMA_PROFILE must contain only letters, numbers, underscores, and hyphens" >&2
  exit 64
fi
for numeric_setting in \
  "$colima_cpus" \
  "$colima_memory_gib" \
  "$colima_disk_gib" \
  "$colima_root_disk_gib"; do
  if [[ ! "$numeric_setting" =~ ^[1-9][0-9]*$ ]]; then
    echo "Colima CPU, memory, and disk settings must be positive integers" >&2
    exit 64
  fi
done
if (( colima_cpus < 2 || colima_cpus > 16 ||
      colima_memory_gib < 8 || colima_memory_gib > 64 ||
      colima_disk_gib < 180 || colima_disk_gib > 1024 ||
      colima_root_disk_gib < 20 || colima_root_disk_gib > 128 )); then
  echo "Colima requires 2-16 CPUs, 8-64 GiB RAM, 180-1024 GiB container disk, and 20-128 GiB root disk" >&2
  exit 64
fi

colima_home=${NFV_COLIMA_HOME:-$repository_root/.artifacts/c}
colima_cache=${NFV_COLIMA_CACHE_HOME:-$repository_root/.artifacts/colima-cache}
docker_config=${NFV_COLIMA_DOCKER_CONFIG:-$repository_root/.artifacts/dc}
for storage_path in "$colima_home" "$colima_cache" "$docker_config"; do
  if [[ "$storage_path" != /* || "$storage_path" != /Volumes/* ]]; then
    echo "Colima builder storage must use absolute paths under /Volumes: $storage_path" >&2
    exit 64
  fi
done

mkdir -p "$colima_home" "$colima_cache" "$docker_config"
colima_home=$(CDPATH= cd -- "$colima_home" && pwd -P)
colima_cache=$(CDPATH= cd -- "$colima_cache" && pwd -P)
docker_config=$(CDPATH= cd -- "$docker_config" && pwd -P)
for storage_path in "$colima_home" "$colima_cache" "$docker_config"; do
  if [[ "$storage_path" != /Volumes/* ]]; then
    echo "Colima builder storage resolves outside /Volumes: $storage_path" >&2
    exit 64
  fi
done

socket_path="$colima_home/$profile/docker.sock"
if (( ${#socket_path} > 100 )); then
  echo "Colima Docker socket path is too long; set NFV_COLIMA_HOME to a shorter SSD path" >&2
  exit 64
fi

if [[ ! -f "$docker_config/config.json" ]]; then
  plugin_directory=$(dirname -- "$(command -v docker-buildx)")
  if [[ "$plugin_directory" == *'"'* ]]; then
    echo "Docker Buildx plugin path cannot contain a double quote" >&2
    exit 64
  fi
  umask 077
  printf '{\n  "auths": {},\n  "cliPluginsExtraDirs": ["%s"]\n}\n' \
    "$plugin_directory" >"$docker_config/config.json"
fi

export COLIMA_HOME="$colima_home"
export COLIMA_CACHE_HOME="$colima_cache"
export DOCKER_CONFIG="$docker_config"

hard_floor_kib=${NFV_COLIMA_HARD_FLOOR_KIB:-20971520}
start_floor_kib=${NFV_COLIMA_START_FLOOR_KIB:-22020096}
internal_start_floor_kib=${NFV_INTERNAL_DATA_START_FLOOR_KIB:-2097152}
for floor_setting in \
  "$hard_floor_kib" \
  "$start_floor_kib" \
  "$internal_start_floor_kib"; do
  if [[ ! "$floor_setting" =~ ^[1-9][0-9]*$ ]]; then
    echo "builder free-space floors must be positive KiB integers" >&2
    exit 64
  fi
done
if (( start_floor_kib < hard_floor_kib )); then
  echo "NFV_COLIMA_START_FLOOR_KIB cannot be below NFV_COLIMA_HARD_FLOOR_KIB" >&2
  exit 64
fi

profile_running=0
if colima status --profile "$profile" >/dev/null 2>&1; then
  profile_running=1
fi

external_available_kib=$(df -Pk "$colima_home" | awk 'END { print $4 }')
if [[ ! "$external_available_kib" =~ ^[0-9]+$ ]]; then
  echo "could not measure free space for isolated Colima storage" >&2
  exit 69
fi
required_external_kib=$hard_floor_kib
if (( profile_running == 0 )); then
  required_external_kib=$start_floor_kib
fi
if (( external_available_kib < required_external_kib )); then
  echo "isolated Colima storage needs ${required_external_kib} KiB free; found ${external_available_kib} KiB" >&2
  exit 75
fi

if (( profile_running == 0 )); then
  internal_data_volume=/System/Volumes/Data
  if [[ ! -d "$internal_data_volume" ]]; then
    echo "macOS internal Data volume is unavailable: $internal_data_volume" >&2
    exit 69
  fi
  internal_available_kib=$(df -Pk "$internal_data_volume" | awk 'END { print $4 }')
  if [[ ! "$internal_available_kib" =~ ^[0-9]+$ ]]; then
    echo "could not measure free space for the macOS internal Data volume" >&2
    exit 69
  fi
  if (( internal_available_kib < internal_start_floor_kib )); then
    echo "refusing to start Colima with only ${internal_available_kib} KiB free on the internal Data volume; ${internal_start_floor_kib} KiB is required" >&2
    exit 75
  fi

  echo "Starting isolated Colima profile $profile on external SSD storage."
  colima start \
    --profile "$profile" \
    --runtime docker \
    --arch aarch64 \
    --vm-type vz \
    --vz-rosetta \
    --mount-type virtiofs \
    --mount "$repository_root:w" \
    --cpus "$colima_cpus" \
    --memory "$colima_memory_gib" \
    --disk "$colima_disk_gib" \
    --root-disk "$colima_root_disk_gib" \
    --ssh-config=false \
    --activate
fi

external_available_kib=$(df -Pk "$colima_home" | awk 'END { print $4 }')
if [[ ! "$external_available_kib" =~ ^[0-9]+$ ||
      "$external_available_kib" -lt "$hard_floor_kib" ]]; then
  echo "isolated Colima storage fell below the ${hard_floor_kib} KiB hard floor" >&2
  if (( profile_running == 0 )); then
    colima stop --profile "$profile" >/dev/null 2>&1 || true
  fi
  exit 75
fi

expected_context="colima-$profile"
active_context=$(docker context show)
if [[ "$active_context" != "$expected_context" ]]; then
  echo "isolated Docker config selected $active_context instead of $expected_context" >&2
  exit 69
fi
if ! docker info >/dev/null 2>&1; then
  echo "Colima started but its Docker engine is not accessible" >&2
  exit 69
fi
if ! docker buildx version >/dev/null 2>&1; then
  echo "Docker Buildx is not discoverable through $docker_config/config.json" >&2
  exit 69
fi

docker_endpoint=$(docker context inspect \
  --format '{{(index .Endpoints "docker").Host}}' \
  "$active_context")
if [[ "$docker_endpoint" != "unix://$colima_home/"* ]]; then
  echo "Colima Docker socket escaped the declared SSD storage root" >&2
  exit 64
fi

export NFV_REQUIRE_EXTERNAL_SSD=1
export NFV_DOCKER_STORAGE_ROOT="$colima_home"
minimum_free_gib_from_hard_floor=$((
  (hard_floor_kib + 1024 * 1024 - 1) / (1024 * 1024)
))
export NFV_MIN_FREE_GIB=${NFV_MIN_FREE_GIB:-$minimum_free_gib_from_hard_floor}

exec "$script_dir/build-android-engine-on-macos.sh" "$@"
