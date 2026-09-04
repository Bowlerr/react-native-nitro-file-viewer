#!/usr/bin/env bash
set -euo pipefail

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
repository_root=$(CDPATH= cd -- "$script_dir/../.." && pwd -P)
source_checkout=${1:-}
android_abi=${2:-}
requested_output=${3:-}

if [[ "$(uname -s)" != Darwin ]]; then
  echo "this wrapper is for macOS; use build-android-engine.sh directly on Linux" >&2
  exit 69
fi

if [[ -z "$source_checkout" || -z "$android_abi" || -z "$requested_output" ||
      "$source_checkout" != /* || "$requested_output" != /* ]]; then
  echo "usage: $0 /absolute/pinned/collabora-checkout <arm64-v8a|armeabi-v7a|x86_64|x86> /absolute/output/runtime" >&2
  exit 64
fi

case "$android_abi" in
  arm64-v8a|armeabi-v7a|x86_64|x86) ;;
  *)
    echo "unsupported ABI: $android_abi" >&2
    exit 64
    ;;
esac

if [[ ! -d "$source_checkout/.git" || ! -x "$source_checkout/engine/autogen.sh" ]]; then
  echo "not a Collabora monorepo checkout: $source_checkout" >&2
  exit 66
fi

# shellcheck source=/dev/null
. "$repository_root/third_party/libreoffice/revision.env"
if [[ ! "$ANDROID_PACKAGING_PATCH_SET_SHA256" =~ ^[0-9a-f]{64}$ ||
      "$ANDROID_PACKAGING_NDK_REVISION" != "$ANDROID_NDK_REVISION" ]]; then
  echo "Android packaging patch identity or NDK pin is invalid" >&2
  exit 65
fi
ndk_unpacked_directory=${ANDROID_NDK_ARCHIVE_NAME%-linux.zip}
if [[ "$ndk_unpacked_directory" == "$ANDROID_NDK_ARCHIVE_NAME" ||
      ! "$ndk_unpacked_directory" =~ ^android-ndk-r[0-9]+[a-z0-9]*$ ]]; then
  echo "ANDROID_NDK_ARCHIVE_NAME cannot derive a safe Linux archive directory" >&2
  exit 65
fi
actual_revision=$(git -C "$source_checkout" rev-parse HEAD)
if [[ "$actual_revision" != "$ENGINE_REVISION" ]]; then
  echo "host source must be at the pinned revision $ENGINE_REVISION; found $actual_revision" >&2
  exit 65
fi

if [[ -e "$requested_output" || -L "$requested_output" ||
      -e "${requested_output}.cdx.json" || -L "${requested_output}.cdx.json" ]]; then
  echo "output runtime or SBOM already exists: $requested_output" >&2
  exit 73
fi

for required_command in docker git mktemp plutil; do
  if ! command -v "$required_command" >/dev/null; then
    echo "$required_command is required" >&2
    exit 69
  fi
done

if ! docker info >/dev/null 2>&1; then
  echo "A Docker engine must be running and accessible" >&2
  exit 69
fi
if ! docker buildx version >/dev/null 2>&1; then
  echo "Docker Buildx is required for checksum-pinned secret-mounted image builds" >&2
  exit 69
fi

docker_os=$(docker info --format '{{.OSType}}')
if [[ "$docker_os" != linux ]]; then
  echo "the active Docker engine must run Linux containers" >&2
  exit 69
fi
active_docker_context=$(docker context show)
echo "Active Docker context: $active_docker_context"

output_parent=$(dirname -- "$requested_output")
output_name=$(basename -- "$requested_output")
mkdir -p "$output_parent"

minimum_free_gib=${NFV_MIN_FREE_GIB:-180}
if [[ ! "$minimum_free_gib" =~ ^[0-9]+$ || "$minimum_free_gib" -lt 1 ]]; then
  echo "NFV_MIN_FREE_GIB must be a positive integer" >&2
  exit 64
fi
available_kib=$(df -Pk "$output_parent" | awk 'END { print $4 }')
required_kib=$((minimum_free_gib * 1024 * 1024))
if (( available_kib < required_kib )); then
  echo "the output filesystem needs at least ${minimum_free_gib} GiB free; found $((available_kib / 1024 / 1024)) GiB" >&2
  exit 75
fi

if [[ "${NFV_REQUIRE_EXTERNAL_SSD:-0}" == 1 && "$requested_output" != /Volumes/* ]]; then
  echo "NFV_REQUIRE_EXTERNAL_SSD=1 requires output under /Volumes" >&2
  exit 64
fi

if [[ "${NFV_REQUIRE_EXTERNAL_SSD:-0}" == 1 ]]; then
  requested_docker_storage_root=${NFV_DOCKER_STORAGE_ROOT:-}
  if [[ -n "$requested_docker_storage_root" ]]; then
    if [[ "$requested_docker_storage_root" != /Volumes/* ||
          ! -d "$requested_docker_storage_root" ]]; then
      echo "NFV_DOCKER_STORAGE_ROOT must be an existing directory under /Volumes" >&2
      exit 64
    fi
    docker_storage_root=$(CDPATH= cd -- "$requested_docker_storage_root" && pwd -P)
    output_device=$(df -P "$output_parent" | awk 'END { print $1 }')
    docker_device=$(df -P "$docker_storage_root" | awk 'END { print $1 }')
    if [[ "$output_device" != "$docker_device" ]]; then
      echo "Docker storage and runtime output must use the same external filesystem" >&2
      exit 64
    fi
    echo "Docker storage root: $docker_storage_root"

    if [[ "$active_docker_context" != desktop-linux ]]; then
      docker_endpoint=$(docker context inspect \
        --format '{{(index .Endpoints "docker").Host}}' \
        "$active_docker_context")
      if [[ "$docker_endpoint" != "unix://$docker_storage_root/"* ]]; then
        echo "the active non-Desktop Docker socket must be under NFV_DOCKER_STORAGE_ROOT" >&2
        exit 64
      fi
    fi
  elif [[ "$active_docker_context" == desktop-linux ]]; then
    docker_settings="$HOME/Library/Group Containers/group.com.docker/settings-store.json"
    docker_data_folder=''
    if [[ -f "$docker_settings" ]]; then
      docker_data_folder=$(plutil -extract DataFolder raw -o - "$docker_settings" 2>/dev/null || true)
    fi
    if [[ -z "$docker_data_folder" || "$docker_data_folder" != /Volumes/* ||
          ! -d "$docker_data_folder" ]]; then
      echo "Docker Desktop must have an existing data folder under /Volumes" >&2
      exit 64
    fi
    output_device=$(df -P "$output_parent" | awk 'END { print $1 }')
    docker_device=$(df -P "$docker_data_folder" | awk 'END { print $1 }')
    if [[ "$output_device" != "$docker_device" ]]; then
      echo "Docker data and runtime output must use the same external filesystem" >&2
      exit 64
    fi
    echo "Docker Desktop data folder: $docker_data_folder"
  else
    echo "NFV_REQUIRE_EXTERNAL_SSD=1 requires NFV_DOCKER_STORAGE_ROOT for non-Desktop contexts" >&2
    exit 64
  fi
fi

host_android_sdk=${ANDROID_SDK_ROOT:-${ANDROID_HOME:-$HOME/Library/Android/sdk}}
license_file="$host_android_sdk/licenses/android-sdk-license"
if [[ ! -s "$license_file" ]]; then
  echo "missing an already-accepted Android SDK license: $license_file" >&2
  echo "Accept it in Android Studio first; this script will not accept new terms for you." >&2
  exit 66
fi

build_jobs=${NITRO_BUILD_JOBS:-2}
if [[ ! "$build_jobs" =~ ^[1-9][0-9]*$ || "$build_jobs" -gt 8 ]]; then
  echo "NITRO_BUILD_JOBS must be an integer from 1 through 8" >&2
  exit 64
fi

build_instance=${NFV_BUILD_INSTANCE:-}
if [[ -n "$build_instance" &&
      ! "$build_instance" =~ ^[a-z0-9][a-z0-9_-]{0,31}$ ]]; then
  echo "NFV_BUILD_INSTANCE must be 1-32 lowercase letters, digits, underscores, or hyphens" >&2
  exit 64
fi

disable_ccache=${NFV_DISABLE_CCACHE:-0}
if [[ "$disable_ccache" != 0 && "$disable_ccache" != 1 ]]; then
  echo "NFV_DISABLE_CCACHE must be 0 or 1" >&2
  exit 64
fi

dockerfile="$script_dir/docker/android-engine.Dockerfile"
image_name=${NFV_ANDROID_ENGINE_IMAGE:-nitro-file-viewer-libreoffice-android:node22-ndk27b-sdk36}
volume_abi=${android_abi//-/_}
volume_instance_suffix=''
gradle_instance_suffix=''
if [[ -n "$build_instance" ]]; then
  volume_instance_suffix="-$build_instance"
  gradle_instance_suffix="-$build_instance"
fi
volume_name="nitro-file-viewer-lo-${ENGINE_REVISION:0:12}-${SECURITY_PATCH_SHA256:0:12}-${ANDROID_COMPAT_PATCH_SHA256:0:12}-${ANDROID_NDK_ARCHIVE_SHA256:0:12}-$volume_abi$volume_instance_suffix"
cache_volume_name="nitro-file-viewer-lo-cache-${ENGINE_REVISION:0:12}-${SECURITY_PATCH_SHA256:0:12}-${ANDROID_COMPAT_PATCH_SHA256:0:12}-${ANDROID_NDK_ARCHIVE_SHA256:0:12}$volume_instance_suffix"
# The packaging patch is deliberately excluded from the existing native work
# and ccache names so this controlled r27b rebuild can retain completed native
# objects. build-android-engine.sh verifies the complete source tree before
# native execution and fails closed if a later packaging patch changes that
# retained checkout. A non-empty build instance isolates both volumes and adds
# an independent Gradle namespace while leaving the default names unchanged.
gradle_cache_root="/cache/gradle-home/$ANDROID_PACKAGING_PATCH_SET_SHA256-$ANDROID_PACKAGING_NDK_REVISION$gradle_instance_suffix"

echo "Building the pinned linux/amd64 toolchain image."
docker buildx build \
  --load \
  --platform linux/amd64 \
  --secret "id=android_sdk_license,src=$license_file" \
  --build-arg "ANDROID_NDK_ARCHIVE_NAME=$ANDROID_NDK_ARCHIVE_NAME" \
  --build-arg "ANDROID_NDK_UNPACKED_DIRECTORY=$ndk_unpacked_directory" \
  --build-arg "ANDROID_NDK_URL=$ANDROID_NDK_ARCHIVE_URL" \
  --build-arg "ANDROID_NDK_BYTES=$ANDROID_NDK_ARCHIVE_BYTES" \
  --build-arg "ANDROID_NDK_SHA1=$ANDROID_NDK_ARCHIVE_SHA1" \
  --build-arg "ANDROID_NDK_SHA256=$ANDROID_NDK_ARCHIVE_SHA256" \
  --build-arg "ANDROID_NDK_REVISION=$ANDROID_NDK_REVISION" \
  --file "$dockerfile" \
  --tag "$image_name" \
  "$script_dir/docker"

if docker volume inspect "$volume_name" >/dev/null 2>&1; then
  volume_managed=$(docker volume inspect \
    --format '{{index .Labels "org.react-native-nitro-file-viewer.managed"}}' \
    "$volume_name")
  volume_revision=$(docker volume inspect \
    --format '{{index .Labels "org.react-native-nitro-file-viewer.engine-revision"}}' \
    "$volume_name")
  volume_target_abi=$(docker volume inspect \
    --format '{{index .Labels "org.react-native-nitro-file-viewer.android-abi"}}' \
    "$volume_name")
  volume_compat_patch=$(docker volume inspect \
    --format '{{index .Labels "org.react-native-nitro-file-viewer.android-compat-patch-sha256"}}' \
    "$volume_name")
  volume_security_patch=$(docker volume inspect \
    --format '{{index .Labels "org.react-native-nitro-file-viewer.security-patch-sha256"}}' \
    "$volume_name")
  volume_ndk_archive=$(docker volume inspect \
    --format '{{index .Labels "org.react-native-nitro-file-viewer.android-ndk-archive-sha256"}}' \
    "$volume_name")
  if [[ -n "$build_instance" ]]; then
    volume_build_instance=$(docker volume inspect \
      --format '{{index .Labels "org.react-native-nitro-file-viewer.build-instance"}}' \
      "$volume_name")
  else
    volume_build_instance=''
  fi
  if [[ "$volume_managed" != true ||
        "$volume_revision" != "$ENGINE_REVISION" ||
        "$volume_target_abi" != "$android_abi" ||
        "$volume_security_patch" != "$SECURITY_PATCH_SHA256" ||
        "$volume_compat_patch" != "$ANDROID_COMPAT_PATCH_SHA256" ||
        "$volume_ndk_archive" != "$ANDROID_NDK_ARCHIVE_SHA256" ||
        "$volume_build_instance" != "$build_instance" ]]; then
    echo "managed Docker volume labels do not match the requested pinned build" >&2
    exit 65
  fi
else
  volume_create_args=(
    --label org.react-native-nitro-file-viewer.managed=true \
    --label "org.react-native-nitro-file-viewer.engine-revision=$ENGINE_REVISION" \
    --label "org.react-native-nitro-file-viewer.android-abi=$android_abi" \
    --label "org.react-native-nitro-file-viewer.security-patch-sha256=$SECURITY_PATCH_SHA256" \
    --label "org.react-native-nitro-file-viewer.android-compat-patch-sha256=$ANDROID_COMPAT_PATCH_SHA256" \
    --label "org.react-native-nitro-file-viewer.android-ndk-archive-sha256=$ANDROID_NDK_ARCHIVE_SHA256"
  )
  if [[ -n "$build_instance" ]]; then
    volume_create_args+=(
      --label "org.react-native-nitro-file-viewer.build-instance=$build_instance"
    )
  fi
  docker volume create "${volume_create_args[@]}" "$volume_name" >/dev/null
fi

if docker volume inspect "$cache_volume_name" >/dev/null 2>&1; then
  cache_managed=$(docker volume inspect \
    --format '{{index .Labels "org.react-native-nitro-file-viewer.managed"}}' \
    "$cache_volume_name")
  cache_revision=$(docker volume inspect \
    --format '{{index .Labels "org.react-native-nitro-file-viewer.engine-revision"}}' \
    "$cache_volume_name")
  cache_security_patch=$(docker volume inspect \
    --format '{{index .Labels "org.react-native-nitro-file-viewer.security-patch-sha256"}}' \
    "$cache_volume_name")
  cache_compat_patch=$(docker volume inspect \
    --format '{{index .Labels "org.react-native-nitro-file-viewer.android-compat-patch-sha256"}}' \
    "$cache_volume_name")
  cache_kind=$(docker volume inspect \
    --format '{{index .Labels "org.react-native-nitro-file-viewer.cache"}}' \
    "$cache_volume_name")
  cache_ndk_archive=$(docker volume inspect \
    --format '{{index .Labels "org.react-native-nitro-file-viewer.android-ndk-archive-sha256"}}' \
    "$cache_volume_name")
  if [[ -n "$build_instance" ]]; then
    cache_build_instance=$(docker volume inspect \
      --format '{{index .Labels "org.react-native-nitro-file-viewer.build-instance"}}' \
      "$cache_volume_name")
  else
    cache_build_instance=''
  fi
  if [[ "$cache_managed" != true ||
        "$cache_kind" != true ||
        "$cache_revision" != "$ENGINE_REVISION" ||
        "$cache_security_patch" != "$SECURITY_PATCH_SHA256" ||
        "$cache_compat_patch" != "$ANDROID_COMPAT_PATCH_SHA256" ||
        "$cache_ndk_archive" != "$ANDROID_NDK_ARCHIVE_SHA256" ||
        "$cache_build_instance" != "$build_instance" ]]; then
    echo "managed Docker cache volume labels do not match the requested pinned build" >&2
    exit 65
  fi
else
  cache_create_args=(
    --label org.react-native-nitro-file-viewer.managed=true \
    --label org.react-native-nitro-file-viewer.cache=true \
    --label "org.react-native-nitro-file-viewer.engine-revision=$ENGINE_REVISION" \
    --label "org.react-native-nitro-file-viewer.security-patch-sha256=$SECURITY_PATCH_SHA256" \
    --label "org.react-native-nitro-file-viewer.android-compat-patch-sha256=$ANDROID_COMPAT_PATCH_SHA256" \
    --label "org.react-native-nitro-file-viewer.android-ndk-archive-sha256=$ANDROID_NDK_ARCHIVE_SHA256"
  )
  if [[ -n "$build_instance" ]]; then
    cache_create_args+=(
      --label "org.react-native-nitro-file-viewer.build-instance=$build_instance"
    )
  fi
  docker volume create "${cache_create_args[@]}" "$cache_volume_name" >/dev/null
fi

# A narrow one-shot initializer makes the Linux volume writable by the host
# user. The actual networked source build then runs without root or capabilities.
docker run --rm \
  --platform linux/amd64 \
  --user 0:0 \
  --cap-drop ALL \
  --cap-add CHOWN \
  --cap-add DAC_OVERRIDE \
  --mount "type=volume,src=$volume_name,dst=/work" \
  --mount "type=volume,src=$cache_volume_name,dst=/cache" \
  "$image_name" \
  sh -c 'mkdir -p /work/build /work/home "$3" /cache/ccache && chown "$1:$2" /work/build /work/home "$3" /cache/ccache' \
  initialize-volume "$(id -u)" "$(id -g)" "$gradle_cache_root"

staging_dir=$(mktemp -d "$output_parent/.${output_name}.docker.XXXXXX")
cleanup() {
  if [[ -n "${staging_dir:-}" && "$staging_dir" == "$output_parent/.${output_name}.docker."* ]]; then
    rm -rf -- "$staging_dir"
  fi
}
trap cleanup EXIT

echo "Building in managed volume $volume_name with $build_jobs jobs."
docker_environment=(
  --env "NFV_ANDROID_ABI=$android_abi"
  --env "NFV_HOST_UID=$(id -u)"
  --env "NFV_HOST_GID=$(id -g)"
  --env "NITRO_BUILD_JOBS=$build_jobs"
  --env HOME=/work/home
  --env "GRADLE_USER_HOME=$gradle_cache_root"
  --env CCACHE_DIR=/cache/ccache
)
if [[ "$disable_ccache" == 1 ]]; then
  docker_environment+=(--env CCACHE_DISABLE=1)
  echo "Compiler cache disabled for this controlled build."
fi
docker run --rm \
  --platform linux/amd64 \
  --user "$(id -u):$(id -g)" \
  --cap-drop ALL \
  --security-opt no-new-privileges \
  --pids-limit 4096 \
  --mount "type=volume,src=$volume_name,dst=/work" \
  --mount "type=volume,src=$cache_volume_name,dst=/cache" \
  --mount "type=bind,src=$source_checkout,dst=/host-source,readonly" \
  --mount "type=bind,src=$repository_root,dst=/project,readonly" \
  --mount "type=bind,src=$staging_dir,dst=/output" \
  "${docker_environment[@]}" \
  "$image_name" \
  /project/scripts/libreoffice/docker/build-android-runtime.sh

if [[ ! -d "$staging_dir/runtime" || ! -s "$staging_dir/runtime.cdx.json" ]]; then
  echo "container exited without an assembled runtime and SBOM" >&2
  exit 65
fi

mv "$staging_dir/runtime" "$requested_output"
mv "$staging_dir/runtime.cdx.json" "${requested_output}.cdx.json"
rmdir "$staging_dir"
staging_dir=''
trap - EXIT

echo "macOS-hosted Android runtime build finished: $requested_output"
