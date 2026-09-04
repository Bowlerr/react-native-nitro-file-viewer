cmake_minimum_required(VERSION 3.19)

# React Native 0.82 through 0.87 creates common_flags before autolinking and
# later links it to every dependency and app-codegen target. The package's
# separate external-native build includes this file with an explicit target
# list so its own shared libraries receive the identical policy.
set(_nfv_package_native_mode FALSE)
set(_nfv_external_native_mode FALSE)
if(DEFINED NITRO_FILE_VIEWER_EXTERNAL_NATIVE_TARGETS AND
   NOT "${NITRO_FILE_VIEWER_EXTERNAL_NATIVE_TARGETS}" STREQUAL "")
  set(_nfv_external_native_mode TRUE)
  if(NOT "${NITRO_FILE_VIEWER_PATH_MAP_POLICY_REVISION}" STREQUAL "1")
    message(FATAL_ERROR
            "Nitro File Viewer received an unsupported native path-map policy revision.")
  endif()
  if(NOT "${PROJECT_NAME}" STREQUAL "NitroModules")
    message(FATAL_ERROR
            "Nitro File Viewer expected the injected native project to be NitroModules, found '${PROJECT_NAME}'.")
  endif()
elseif(DEFINED NITRO_FILE_VIEWER_PACKAGE_NATIVE_TARGETS AND
   NOT "${NITRO_FILE_VIEWER_PACKAGE_NATIVE_TARGETS}" STREQUAL "")
  set(_nfv_package_native_mode TRUE)
elseif(NOT TARGET common_flags)
  message(FATAL_ERROR
          "Nitro File Viewer requires React Native's common_flags native target. "
          "Use a supported React Native version (>=0.82.1 and <0.88.0).")
endif()

if(NOT _nfv_package_native_mode AND
   NOT _nfv_external_native_mode AND
   (NOT DEFINED PROJECT_ROOT_DIR OR
    NOT IS_ABSOLUTE "${PROJECT_ROOT_DIR}"))
  message(FATAL_ERROR
          "Nitro File Viewer could not determine the consuming Android project root.")
endif()

set(_nfv_path_map_sources)
set(_nfv_path_map_flags)

function(_nfv_add_path_map source replacement)
  if("${source}" STREQUAL "")
    return()
  endif()

  file(TO_CMAKE_PATH "${source}" logical_source)
  get_filename_component(logical_source "${logical_source}" ABSOLUTE)
  if(NOT IS_ABSOLUTE "${logical_source}")
    return()
  endif()

  set(candidate_sources "${logical_source}")
  if(EXISTS "${logical_source}")
    get_filename_component(real_source "${logical_source}" REALPATH)
    file(TO_CMAKE_PATH "${real_source}" real_source)
    list(APPEND candidate_sources "${real_source}")
  endif()

  set(updated_sources "${_nfv_path_map_sources}")
  set(updated_flags "${_nfv_path_map_flags}")
  foreach(normalized_source IN LISTS candidate_sources)
    string(FIND "${normalized_source}" "$<" generator_expression_start)
    if("${normalized_source}" MATCHES "[;=>\n\r]" OR
       generator_expression_start GREATER -1)
      message(FATAL_ERROR
              "Nitro File Viewer cannot normalize an unsafe build path.")
    endif()

    list(FIND updated_sources "${normalized_source}" existing_index)
    if(existing_index LESS 0)
      list(APPEND updated_sources "${normalized_source}")
      list(APPEND updated_flags
           "-ffile-prefix-map=${normalized_source}=${replacement}"
           "-fmacro-prefix-map=${normalized_source}=${replacement}"
           "-fdebug-prefix-map=${normalized_source}=${replacement}")
    endif()
  endforeach()

  set(_nfv_path_map_sources "${updated_sources}" PARENT_SCOPE)
  set(_nfv_path_map_flags "${updated_flags}" PARENT_SCOPE)
endfunction()

get_filename_component(_nfv_package_root "${CMAKE_CURRENT_LIST_DIR}/../../.." ABSOLUTE)

if(DEFINED NITRO_FILE_VIEWER_CONSUMER_ROOT AND
   IS_ABSOLUTE "${NITRO_FILE_VIEWER_CONSUMER_ROOT}")
  _nfv_add_path_map("${NITRO_FILE_VIEWER_CONSUMER_ROOT}"
                    "/nitro-file-viewer/consumer")
elseif(DEFINED PROJECT_ROOT_DIR AND IS_ABSOLUTE "${PROJECT_ROOT_DIR}")
  get_filename_component(_nfv_consumer_root "${PROJECT_ROOT_DIR}/.." ABSOLUTE)
  _nfv_add_path_map("${_nfv_consumer_root}" "/nitro-file-viewer/consumer")
endif()
_nfv_add_path_map("${_nfv_package_root}" "/nitro-file-viewer/package")
if(_nfv_external_native_mode)
  if(NOT DEFINED NITRO_FILE_VIEWER_NITRO_MODULES_ROOT OR
     NOT IS_ABSOLUTE "${NITRO_FILE_VIEWER_NITRO_MODULES_ROOT}")
    message(FATAL_ERROR
            "Nitro File Viewer requires an absolute Nitro Modules package root.")
  endif()
  _nfv_add_path_map("${NITRO_FILE_VIEWER_NITRO_MODULES_ROOT}"
                    "/nitro-file-viewer/nitro-modules")
endif()

if(DEFINED PROJECT_BUILD_DIR)
  _nfv_add_path_map("${PROJECT_BUILD_DIR}" "/nitro-file-viewer/app-build")
endif()
_nfv_add_path_map("${CMAKE_BINARY_DIR}" "/nitro-file-viewer/native-build")
if(DEFINED REACT_ANDROID_DIR)
  _nfv_add_path_map("${REACT_ANDROID_DIR}" "/nitro-file-viewer/react-native")
endif()
if(DEFINED CMAKE_ANDROID_NDK)
  _nfv_add_path_map("${CMAKE_ANDROID_NDK}" "/nitro-file-viewer/android-ndk")

  # Android Gradle always passes the selected NDK to CMake, including when the
  # consumer declares only sdk.dir in local.properties. Modern SDKs place NDKs
  # in <sdk>/ndk/<version>; older installations may use <sdk>/ndk-bundle.
  get_filename_component(_nfv_ndk_parent "${CMAKE_ANDROID_NDK}" DIRECTORY)
  get_filename_component(_nfv_ndk_parent_name "${_nfv_ndk_parent}" NAME)
  if(_nfv_ndk_parent_name STREQUAL "ndk")
    get_filename_component(_nfv_sdk_from_ndk "${_nfv_ndk_parent}" DIRECTORY)
  else()
    set(_nfv_sdk_from_ndk "${_nfv_ndk_parent}")
  endif()
  _nfv_add_path_map("${_nfv_sdk_from_ndk}" "/nitro-file-viewer/android-sdk")
endif()
if(DEFINED CMAKE_SYSROOT)
  _nfv_add_path_map("${CMAKE_SYSROOT}" "/nitro-file-viewer/android-sysroot")
endif()

if(DEFINED NITRO_FILE_VIEWER_GRADLE_HOME AND
   IS_ABSOLUTE "${NITRO_FILE_VIEWER_GRADLE_HOME}")
  _nfv_add_path_map("${NITRO_FILE_VIEWER_GRADLE_HOME}"
                    "/nitro-file-viewer/gradle-home")
elseif(DEFINED ENV{GRADLE_USER_HOME} AND
   NOT "$ENV{GRADLE_USER_HOME}" STREQUAL "")
  _nfv_add_path_map("$ENV{GRADLE_USER_HOME}" "/nitro-file-viewer/gradle-home")
elseif(DEFINED ENV{HOME} AND NOT "$ENV{HOME}" STREQUAL "")
  _nfv_add_path_map("$ENV{HOME}/.gradle" "/nitro-file-viewer/gradle-home")
endif()

if(DEFINED ENV{ANDROID_HOME} AND NOT "$ENV{ANDROID_HOME}" STREQUAL "")
  _nfv_add_path_map("$ENV{ANDROID_HOME}" "/nitro-file-viewer/android-sdk")
endif()
if(DEFINED ENV{ANDROID_SDK_ROOT} AND
   NOT "$ENV{ANDROID_SDK_ROOT}" STREQUAL "")
  _nfv_add_path_map("$ENV{ANDROID_SDK_ROOT}" "/nitro-file-viewer/android-sdk")
endif()

foreach(temp_variable TMPDIR TMP TEMP)
  if(DEFINED ENV{${temp_variable}} AND
     NOT "$ENV{${temp_variable}}" STREQUAL "")
    _nfv_add_path_map("$ENV{${temp_variable}}" "/nitro-file-viewer/temp")
  endif()
endforeach()

if(DEFINED ENV{HOME} AND NOT "$ENV{HOME}" STREQUAL "")
  _nfv_add_path_map("$ENV{HOME}" "/nitro-file-viewer/user-home")
endif()

# Prefab include roots expose the effective Gradle transform cache even when
# GRADLE_USER_HOME is not present in the CMake environment.
foreach(prefab_target
        ReactAndroid::reactnative
        ReactAndroid::jsi
        fbjni::fbjni
        react-native-nitro-modules::NitroModules
        nitro_file_viewer_libreoffice_runtime::cokit)
  if(TARGET "${prefab_target}")
    get_target_property(prefab_include_roots
                        "${prefab_target}" INTERFACE_INCLUDE_DIRECTORIES)
    foreach(prefab_include_root IN LISTS prefab_include_roots)
      file(TO_CMAKE_PATH "${prefab_include_root}" prefab_include_root)
      string(FIND "${prefab_include_root}" "/caches/" caches_separator)
      if(caches_separator GREATER 0)
        string(SUBSTRING "${prefab_include_root}" 0 ${caches_separator}
                         prefab_gradle_home)
        _nfv_add_path_map("${prefab_gradle_home}"
                          "/nitro-file-viewer/gradle-home")
      endif()
    endforeach()
  endif()
endforeach()

if(DEFINED NITRO_FILE_VIEWER_LIBREOFFICE_RUNTIME_DIR)
  _nfv_add_path_map("${NITRO_FILE_VIEWER_LIBREOFFICE_RUNTIME_DIR}"
                    "/nitro-file-viewer/libreoffice-runtime")
endif()

if(NOT _nfv_path_map_flags)
  message(FATAL_ERROR
          "Nitro File Viewer did not discover any native paths to normalize.")
endif()

set(_nfv_c_and_cxx_path_map_flags)
foreach(path_map_flag IN LISTS _nfv_path_map_flags)
  list(APPEND _nfv_c_and_cxx_path_map_flags
       "$<$<COMPILE_LANGUAGE:C,CXX>:${path_map_flag}>")
endforeach()

function(_nfv_apply_path_maps_to_native_target native_target)
  if(NOT TARGET "${native_target}")
    message(FATAL_ERROR
            "Nitro File Viewer could not find native target '${native_target}'.")
  endif()
  get_target_property(native_target_type "${native_target}" TYPE)
  if(NOT native_target_type MATCHES
     "^(EXECUTABLE|STATIC_LIBRARY|SHARED_LIBRARY|MODULE_LIBRARY|OBJECT_LIBRARY)$")
    message(FATAL_ERROR
            "Nitro File Viewer cannot apply path maps to '${native_target}' (${native_target_type}).")
  endif()
  get_target_property(path_maps_applied "${native_target}"
                      NITRO_FILE_VIEWER_PATH_MAPS_APPLIED)
  if(NOT path_maps_applied)
    target_compile_options("${native_target}" PRIVATE
                           ${_nfv_c_and_cxx_path_map_flags})
    set_target_properties("${native_target}" PROPERTIES
                          NITRO_FILE_VIEWER_PATH_MAPS_APPLIED TRUE)
  endif()
endfunction()

if(_nfv_external_native_mode)
  function(_nfv_apply_external_native_path_maps)
    foreach(external_native_target IN LISTS
            NITRO_FILE_VIEWER_EXTERNAL_NATIVE_TARGETS)
      _nfv_apply_path_maps_to_native_target("${external_native_target}")
    endforeach()
  endfunction()
  cmake_language(
    DEFER
    DIRECTORY "${CMAKE_SOURCE_DIR}"
    ID nitro_file_viewer_apply_external_native_path_maps
    CALL _nfv_apply_external_native_path_maps)
elseif(_nfv_package_native_mode)
  foreach(package_native_target IN LISTS
          NITRO_FILE_VIEWER_PACKAGE_NATIVE_TARGETS)
    _nfv_apply_path_maps_to_native_target("${package_native_target}")
  endforeach()
else()
  target_compile_options(common_flags INTERFACE
                         ${_nfv_c_and_cxx_path_map_flags})

  # React Native links common_flags to generated dependencies, but not to the
  # application target itself. Cover that target explicitly.
  if(NOT DEFINED CMAKE_PROJECT_NAME OR NOT TARGET "${CMAKE_PROJECT_NAME}")
    message(FATAL_ERROR
            "Nitro File Viewer could not find the consuming React Native native target.")
  endif()
  _nfv_apply_path_maps_to_native_target("${CMAKE_PROJECT_NAME}")
endif()
