# syntax=docker/dockerfile:1.7

# The source pin builds Android with linux-x86_64 host tools. Pin the exact
# amd64 image manifest so Apple Silicon hosts use Docker Desktop's Rosetta
# translation without silently changing the base filesystem.
FROM node:22.22.1-bookworm@sha256:7e666ec0738ec90cb03de9fa817b8d35c63f84544f35def65dafff79d6a0977e

ARG ANDROID_COMMAND_LINE_TOOLS_URL=https://dl.google.com/android/repository/commandlinetools-linux-15859902_latest.zip
ARG ANDROID_COMMAND_LINE_TOOLS_SHA256=4e4c464f145a7512b57d088ac6c278c03c9eea610886b35a5e0804e74eedf583
ARG ANDROID_NDK_ARCHIVE_NAME=android-ndk-r27b-linux.zip
ARG ANDROID_NDK_UNPACKED_DIRECTORY=android-ndk-r27b
ARG ANDROID_NDK_URL=https://dl.google.com/android/repository/android-ndk-r27b-linux.zip
ARG ANDROID_NDK_BYTES=663976775
ARG ANDROID_NDK_SHA1=6fc476b2e57d7c01ac0c95817746b927035b9749
ARG ANDROID_NDK_SHA256=33e16af1a6bbabe12cad54b2117085c07eab7e4fa67cdd831805f0e94fd826c1
ARG ANDROID_NDK_REVISION=27.1.12297006

ENV ANDROID_SDK_ROOT=/opt/android-sdk \
    ANDROID_HOME=/opt/android-sdk \
    ANDROID_NDK_ROOT=/opt/android-sdk/ndk/27.1.12297006 \
    JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64 \
    LANG=C.UTF-8 \
    LC_ALL=C.UTF-8 \
    PATH=/opt/android-sdk/cmdline-tools/latest/bin:/opt/android-sdk/build-tools/36.0.0:/usr/lib/jvm/java-17-openjdk-amd64/bin:${PATH}

SHELL ["/bin/bash", "-o", "pipefail", "-c"]

RUN apt-get update \
    && apt-get install --yes --no-install-recommends \
      ant \
      autoconf \
      automake \
      bison \
      build-essential \
      ccache \
      cmake \
      curl \
      file \
      flex \
      fontforge \
      gawk \
      gettext \
      gperf \
      libarchive-tools \
      libdigest-sha-perl \
      libfontconfig1-dev \
      libtool \
      libxml2-utils \
      libxslt1-dev \
      nasm \
      ninja-build \
      openjdk-17-jdk-headless \
      patch \
      perl \
      pkg-config \
      python3 \
      python3-dev \
      python3-lxml \
      python3-polib \
      ripgrep \
      rsync \
      unzip \
      wget \
      xsltproc \
      zip \
    && rm -rf /var/lib/apt/lists/*

RUN temporary_directory="$(mktemp -d)" \
    && curl --fail --location --retry 5 --retry-all-errors \
      --output "$temporary_directory/command-line-tools.zip" \
      "$ANDROID_COMMAND_LINE_TOOLS_URL" \
    && printf '%s  %s\n' \
      "$ANDROID_COMMAND_LINE_TOOLS_SHA256" \
      "$temporary_directory/command-line-tools.zip" \
      | sha256sum --check --strict \
    && unzip -q "$temporary_directory/command-line-tools.zip" \
      -d "$temporary_directory/unpacked" \
    && mkdir -p "$ANDROID_SDK_ROOT/cmdline-tools" \
    && mv "$temporary_directory/unpacked/cmdline-tools" \
      "$ANDROID_SDK_ROOT/cmdline-tools/latest" \
    && rm -rf "$temporary_directory"

# The secret is an already-accepted host android-sdk-license file. It is used
# only for this layer and removed before the image is committed; the runner
# never accepts new SDK terms on a developer's behalf.
RUN --mount=type=secret,id=android_sdk_license,required=true \
    mkdir -p "$ANDROID_SDK_ROOT/licenses" \
    && install -m 0644 /run/secrets/android_sdk_license \
      "$ANDROID_SDK_ROOT/licenses/android-sdk-license" \
    && sdkmanager --sdk_root="$ANDROID_SDK_ROOT" \
      "platforms;android-36" \
      "build-tools;36.0.0" \
    && rm -rf "$ANDROID_SDK_ROOT/licenses"

RUN temporary_directory="$(mktemp -d)" \
    && curl --fail --location --retry 5 --retry-all-errors \
      --output "$temporary_directory/android-ndk.zip" \
      "$ANDROID_NDK_URL" \
    && test "$(stat --format=%s "$temporary_directory/android-ndk.zip")" = \
      "$ANDROID_NDK_BYTES" \
    && printf '%s  %s\n' \
      "$ANDROID_NDK_SHA1" \
      "$temporary_directory/android-ndk.zip" \
      | sha1sum --check --strict \
    && printf '%s  %s\n' \
      "$ANDROID_NDK_SHA256" \
      "$temporary_directory/android-ndk.zip" \
      | sha256sum --check --strict \
    && unzip -q "$temporary_directory/android-ndk.zip" \
      -d "$temporary_directory/unpacked" \
    && mkdir -p "$ANDROID_SDK_ROOT/ndk" \
    && test -d "$temporary_directory/unpacked/$ANDROID_NDK_UNPACKED_DIRECTORY" \
    && mv "$temporary_directory/unpacked/$ANDROID_NDK_UNPACKED_DIRECTORY" \
      "$ANDROID_NDK_ROOT" \
    && grep -Fqx "Pkg.Revision = $ANDROID_NDK_REVISION" \
      "$ANDROID_NDK_ROOT/source.properties" \
    && printf '%s\n' \
      "ANDROID_NDK_ARCHIVE_NAME=$ANDROID_NDK_ARCHIVE_NAME" \
      "ANDROID_NDK_ARCHIVE_URL=$ANDROID_NDK_URL" \
      "ANDROID_NDK_ARCHIVE_BYTES=$ANDROID_NDK_BYTES" \
      "ANDROID_NDK_ARCHIVE_SHA1=$ANDROID_NDK_SHA1" \
      "ANDROID_NDK_ARCHIVE_SHA256=$ANDROID_NDK_SHA256" \
      "ANDROID_NDK_REVISION=$ANDROID_NDK_REVISION" \
      > "$ANDROID_NDK_ROOT/.nitro-file-viewer-archive.env" \
    && rm -rf "$temporary_directory"

RUN java -version \
    && node --version \
    && npm --version \
    && sdkmanager --version \
    && test "$(uname -m)" = x86_64

WORKDIR /work
