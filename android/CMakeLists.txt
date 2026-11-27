project(nitrofileviewer)
cmake_minimum_required(VERSION 3.9.0)

set(PACKAGE_NAME nitrofileviewer)
set(CMAKE_VERBOSE_MAKEFILE ON)
set(CMAKE_CXX_STANDARD 20)

# Define C++ library and add all sources. The LibreOfficeKit bridge compiles to
# a fail-closed engine-unavailable implementation unless an audited engine
# artifact explicitly enables the real backend.
add_library(
        ${PACKAGE_NAME}
        SHARED
        src/main/cpp/cpp-adapter.cpp
        ../cpp/libreoffice/NitroLegacyPptCrypto.cpp
        ../cpp/libreoffice/NitroLibreOfficeKitBridge.cpp
        ../cpp/libreoffice/NitroLibreOfficeKitParsing.cpp
        ../cpp/libreoffice/NitroLibreOfficeKitC.cpp
        ../cpp/libreoffice/NitroLibreOfficeKitJni.cpp)

# A deliberately small JNI surface for the bundled Pdfium C runtime. It has
# no React Native dependency and is loaded only by the isolated PDF worker.
add_library(
        nitrofileviewer_pdfium
        SHARED
        src/main/cpp/pdfium-adapter.cpp)

# Add Nitrogen specs :)
include(${CMAKE_SOURCE_DIR}/../nitrogen/generated/android/nitrofileviewer+autolinking.cmake)

# Set up local includes
include_directories("src/main/cpp" "../cpp")

if(DEFINED NITRO_FILE_VIEWER_LIBREOFFICE_RUNTIME_DIR AND
   NITRO_FILE_VIEWER_USE_LIBREOFFICE_PREFAB)
  message(FATAL_ERROR "Manual and Prefab LibreOffice runtimes cannot both be enabled")
endif()

if(DEFINED NITRO_FILE_VIEWER_LIBREOFFICE_RUNTIME_DIR)
  if(NOT EXISTS "${NITRO_FILE_VIEWER_LIBREOFFICE_RUNTIME_DIR}/include/COKit/COKit.hxx")
    message(FATAL_ERROR "LibreOfficeKit headers are missing from the assembled runtime")
  endif()
  target_compile_definitions(${PACKAGE_NAME} PRIVATE NITRO_FILE_VIEWER_ENABLE_LIBREOFFICEKIT=1)
  target_include_directories(
          ${PACKAGE_NAME}
          PRIVATE
          "${NITRO_FILE_VIEWER_LIBREOFFICE_RUNTIME_DIR}/include")
elseif(NITRO_FILE_VIEWER_USE_LIBREOFFICE_PREFAB)
  find_package(nitro_file_viewer_libreoffice_runtime REQUIRED CONFIG)
  target_compile_definitions(${PACKAGE_NAME} PRIVATE NITRO_FILE_VIEWER_ENABLE_LIBREOFFICEKIT=1)
  target_link_libraries(
          ${PACKAGE_NAME}
          nitro_file_viewer_libreoffice_runtime::cokit)
endif()

find_library(LOG_LIB log)
find_library(DL_LIB dl)
find_library(JNIGRAPHICS_LIB jnigraphics)
find_library(Z_LIB z)

# Link all libraries together
target_link_libraries(
        ${PACKAGE_NAME}
        ${LOG_LIB}
        ${DL_LIB}
        ${Z_LIB}
        android # <-- Android core
)

target_compile_options(nitrofileviewer_pdfium PRIVATE -Wall -Wextra -Werror -fstack-protector-all)
target_link_options(nitrofileviewer_pdfium PRIVATE -Wl,-z,relro,-z,now,-z,noexecstack)
target_link_libraries(
        nitrofileviewer_pdfium
        ${LOG_LIB}
        ${DL_LIB}
        ${JNIGRAPHICS_LIB})

# The app CMake graph receives the same policy automatically through React
# Native autolinking. This include covers this library module's independent
# external-native build and therefore both package-owned shared libraries.
set(NITRO_FILE_VIEWER_PACKAGE_NATIVE_TARGETS
    nitrofileviewer
    nitrofileviewer_pdfium)
include(cmake/nitro-file-viewer-path-normalization/CMakeLists.txt)
unset(NITRO_FILE_VIEWER_PACKAGE_NATIVE_TARGETS)
