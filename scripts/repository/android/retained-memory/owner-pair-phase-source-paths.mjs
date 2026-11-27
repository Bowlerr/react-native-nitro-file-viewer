// Minimum reviewed source closure for the excluded held-phase Android host.
// The frozen npm archive binds the ordinary package files; these additional
// files bind the app and its deliberately instrumented diagnostic overrides.
export const OWNER_PHASE_HOST_SOURCE_SUFFIXES = Object.freeze([
  'App.tsx',
  'owner-phase-protocol.mjs',
  'index.js',
  'app.json',
  'package.json',
  'package-lock.json',
  'babel.config.js',
  'metro.config.js',
  'tsconfig.json',
  'android/gradle.properties',
  'android/settings.gradle',
  'android/build.gradle',
  'android/gradle/wrapper/gradle-wrapper.properties',
  'android/gradle/wrapper/gradle-wrapper.jar',
  'android/app/build.gradle',
  'android/app/proguard-rules.pro',
  'android/app/src/main/AndroidManifest.xml',
  'android/app/src/release/AndroidManifest.xml',
  'android/app/src/main/java/nitrofileviewer/example/MainActivity.kt',
  'android/app/src/main/java/nitrofileviewer/example/MainApplication.kt',
  'android/app/src/main/java/nitrofileviewer/example/performance/PerformanceControlModule.kt',
  'node_modules/react-native-nitro-file-viewer/nitrogen/generated/shared/c++/views/HybridNitroFileViewerComponent.hpp',
  'node_modules/react-native-nitro-file-viewer/android/src/main/java/com/margelo/nitro/nitrofileviewer/LibreOfficeWorkerProtocol.kt',
  'node_modules/react-native-nitro-file-viewer/android/src/main/java/com/margelo/nitro/nitrofileviewer/LibreOfficeWorkerService.kt',
  'node_modules/react-native-nitro-file-viewer/android/src/main/java/com/margelo/nitro/nitrofileviewer/RemoteLibreOfficeDocumentBackend.kt',
  'node_modules/react-native-nitro-modules/cpp/core/HybridObject.cpp',
  'node_modules/react-native-nitro-modules/cpp/core/NFVOwnershipCounters.hpp',
  'node_modules/react-native-nitro-modules/cpp/core/NFVOwnershipCounters.cpp',
  'node_modules/react-native-nitro-modules/cpp/utils/JSCallback.hpp',
  'node_modules/react-native-nitro-modules/android/src/main/cpp/turbomodule/JNitroModules.hpp',
  'node_modules/react-native-nitro-modules/android/src/main/cpp/turbomodule/JNitroModules.cpp',
  'node_modules/react-native-nitro-modules/android/src/main/java/com/margelo/nitro/NitroModules.kt',
].sort());

export function ownerPhaseHostSourcePaths(hostRelative) {
  if (typeof hostRelative !== 'string' ||
    !/^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/u.test(hostRelative) ||
    hostRelative.split('/').some(part => part === '.' || part === '..')) {
    throw new Error('invalid canonical held-phase host root');
  }
  return OWNER_PHASE_HOST_SOURCE_SUFFIXES.map(suffix =>
    `${hostRelative}/${suffix}`).sort();
}
