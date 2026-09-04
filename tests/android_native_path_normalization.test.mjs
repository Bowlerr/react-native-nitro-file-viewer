import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..'
);
const packageRequire = createRequire(path.join(repositoryRoot, 'package.json'));
const helperRelativePath =
  'cmake/nitro-file-viewer-path-normalization/CMakeLists.txt';
const helperPath = path.join(repositoryRoot, 'android', helperRelativePath);

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: repositoryRoot,
    encoding: 'utf8',
    ...options,
  });
  assert.equal(
    result.status,
    0,
    `${command} ${args.join(' ')} failed:\n${result.stdout}\n${result.stderr}`
  );
  return result;
}

test('React Native dependency config autolinks the path-normalization helper', () => {
  const packageConfig = packageRequire(
    path.join(repositoryRoot, 'react-native.config.js')
  );
  assert.equal(
    packageConfig.dependency.platforms.android.cxxModuleCMakeListsPath,
    helperRelativePath
  );

  assert.match(
    readFileSync(helperPath, 'utf8'),
    /target_compile_options\(common_flags INTERFACE/
  );

  const androidGradle = readFileSync(
    path.join(repositoryRoot, 'android', 'build.gradle'),
    'utf8'
  );
  assert.match(
    androidGradle,
    /rootProject\.findProject\(":react-native-nitro-modules"\)/
  );
  assert.match(
    androidGradle,
    /CMAKE_PROJECT_NitroModules_INCLUDE=\$\{nitroPathMapHook\}/
  );
  assert.match(
    androidGradle,
    /pluginManager\.withPlugin\("com\.android\.library"\)/
  );
  assert.match(androidGradle, /nitroModulesProject\.state\.executed/);
  assert.match(
    androidGradle,
    /NITRO_FILE_VIEWER_NITRO_MODULES_ROOT=\$\{nitroModulesRoot\}/
  );
});

test('native prefix maps reach app and transitive targets without leaking paths', () => {
  const probeRoot = mkdtempSync(
    path.join(tmpdir(), 'nitro file viewer prefix map ')
  );
  const consumerRoot = path.join(probeRoot, 'consumer');
  const androidRoot = path.join(consumerRoot, 'android');
  const gradleHome = path.join(probeRoot, 'isolated-gradle-home');
  const androidHome = path.join(probeRoot, 'isolated-android-sdk');
  const runtimeTemp = path.join(probeRoot, 'isolated-runtime-temp');
  const buildRoot = path.join(consumerRoot, 'native-build');

  try {
    for (const directory of [
      androidRoot,
      gradleHome,
      androidHome,
      runtimeTemp,
    ]) {
      mkdirSync(directory, { recursive: true });
    }

    writeFileSync(
      path.join(gradleHome, 'gradle-path.h'),
      'static const char* nfv_gradle_path = __FILE__;\n'
    );
    writeFileSync(
      path.join(androidHome, 'android-path.h'),
      'static const char* nfv_android_path = __FILE__;\n'
    );

    const sourceBody = `
#include "gradle-path.h"
#include "android-path.h"
extern "C" const char* nfv_probe() {
  return nfv_gradle_path[0] ? nfv_android_path : __FILE__;
}
`;
    for (const sourceName of ['app.cpp', 'before.cpp', 'after.cpp']) {
      writeFileSync(path.join(consumerRoot, sourceName), sourceBody);
    }

    const cmakePath = helperPath.replaceAll('\\', '/');
    const cmakeSource = `
cmake_minimum_required(VERSION 3.22.1)
project(nfv_path_normalization_probe LANGUAGES CXX)
set(CMAKE_CXX_STANDARD 17)
set(PROJECT_ROOT_DIR "${androidRoot.replaceAll('\\', '/')}")
set(PROJECT_BUILD_DIR "${buildRoot.replaceAll('\\', '/')}")
set(REACT_ANDROID_DIR "${path
      .join(consumerRoot, 'node_modules/react-native/ReactAndroid')
      .replaceAll('\\', '/')}")
add_library(common_flags INTERFACE)
add_library(nfv_path_normalization_probe STATIC ../app.cpp)
add_library(before STATIC ../before.cpp)
target_include_directories(before PRIVATE
  "${gradleHome.replaceAll('\\', '/')}"
  "${androidHome.replaceAll('\\', '/')}")
add_subdirectory("${path.dirname(cmakePath)}" nfv_path_normalization)
target_link_libraries(before PRIVATE common_flags)
add_library(after STATIC ../after.cpp)
target_include_directories(after PRIVATE
  "${gradleHome.replaceAll('\\', '/')}"
  "${androidHome.replaceAll('\\', '/')}")
target_link_libraries(after PRIVATE common_flags)
target_include_directories(nfv_path_normalization_probe PRIVATE
  "${gradleHome.replaceAll('\\', '/')}"
  "${androidHome.replaceAll('\\', '/')}")
`;
    writeFileSync(path.join(androidRoot, 'CMakeLists.txt'), cmakeSource);

    const probeEnvironment = {
      ...process.env,
      GRADLE_USER_HOME: gradleHome,
      ANDROID_HOME: androidHome,
      ANDROID_SDK_ROOT: androidHome,
      TMPDIR: runtimeTemp,
      TMP: runtimeTemp,
      TEMP: runtimeTemp,
    };
    run(
      'cmake',
      [
        '-S',
        androidRoot,
        '-B',
        buildRoot,
        '-DCMAKE_BUILD_TYPE=Debug',
        '-DCMAKE_EXPORT_COMPILE_COMMANDS=ON',
      ],
      { env: probeEnvironment }
    );
    run('cmake', ['--build', buildRoot, '--parallel', '2'], {
      env: probeEnvironment,
    });

    const compileCommands = JSON.parse(
      readFileSync(path.join(buildRoot, 'compile_commands.json'), 'utf8')
    );
    assert.equal(compileCommands.length, 3);
    for (const compileCommand of compileCommands) {
      for (const sourcePath of [
        consumerRoot,
        gradleHome,
        androidHome,
        runtimeTemp,
      ]) {
        for (const flagName of [
          '-ffile-prefix-map=',
          '-fmacro-prefix-map=',
          '-fdebug-prefix-map=',
        ]) {
          assert.ok(
            compileCommand.command.includes(`${flagName}${sourcePath}=`),
            `${path.basename(compileCommand.file)} is missing ${flagName} for ${sourcePath}`
          );
        }
      }
    }

    for (const archiveName of [
      'libnfv_path_normalization_probe.a',
      'libbefore.a',
      'libafter.a',
    ]) {
      const archive = readFileSync(path.join(buildRoot, archiveName));
      for (const privatePath of [consumerRoot, gradleHome, androidHome]) {
        const privatePathOffset = archive.indexOf(Buffer.from(privatePath));
        const nearbyBytes =
          privatePathOffset < 0
            ? ''
            : archive
                .subarray(
                  Math.max(0, privatePathOffset - 80),
                  Math.min(
                    archive.length,
                    privatePathOffset + privatePath.length + 160
                  )
                )
                .toString('latin1')
                .replaceAll(/[^\x20-\x7e]+/gu, ' ');
        assert.equal(
          privatePathOffset >= 0,
          false,
          `${archiveName} contains ${privatePath}: ${nearbyBytes}`
        );
      }
    }

    const externalPackageRoot = path.join(
      probeRoot,
      'hoisted react-native-nitro-modules'
    );
    const externalRoot = path.join(externalPackageRoot, 'android');
    const externalCppRoot = path.join(externalPackageRoot, 'cpp');
    const externalBuildRoot = path.join(externalRoot, 'native build');
    mkdirSync(externalRoot, { recursive: true });
    mkdirSync(externalCppRoot, { recursive: true });
    writeFileSync(path.join(externalCppRoot, 'nitro.cpp'), sourceBody);
    writeFileSync(
      path.join(externalRoot, 'CMakeLists.txt'),
      `
project(NitroModules)
cmake_minimum_required(VERSION 3.9.0)
add_library(NitroModules STATIC ../cpp/nitro.cpp)
target_include_directories(NitroModules PRIVATE
  "${gradleHome.replaceAll('\\', '/')}"
  "${androidHome.replaceAll('\\', '/')}")
`
    );
    run(
      'cmake',
      [
        '-S',
        externalRoot,
        '-B',
        externalBuildRoot,
        '-DCMAKE_BUILD_TYPE=Debug',
        '-DCMAKE_EXPORT_COMPILE_COMMANDS=ON',
        `-DCMAKE_PROJECT_NitroModules_INCLUDE=${cmakePath}`,
        '-DNITRO_FILE_VIEWER_EXTERNAL_NATIVE_TARGETS=NitroModules',
        `-DNITRO_FILE_VIEWER_CONSUMER_ROOT=${consumerRoot}`,
        `-DNITRO_FILE_VIEWER_GRADLE_HOME=${gradleHome}`,
        `-DNITRO_FILE_VIEWER_NITRO_MODULES_ROOT=${externalPackageRoot}`,
        '-DNITRO_FILE_VIEWER_PATH_MAP_POLICY_REVISION=1',
      ],
      { env: probeEnvironment }
    );
    run('cmake', ['--build', externalBuildRoot, '--parallel', '2'], {
      env: probeEnvironment,
    });
    const externalCompileCommands = JSON.parse(
      readFileSync(
        path.join(externalBuildRoot, 'compile_commands.json'),
        'utf8'
      )
    );
    assert.equal(externalCompileCommands.length, 1);
    for (const sourcePath of [
      consumerRoot,
      gradleHome,
      androidHome,
      externalPackageRoot,
    ]) {
      for (const flagName of [
        '-ffile-prefix-map=',
        '-fmacro-prefix-map=',
        '-fdebug-prefix-map=',
      ]) {
        assert.ok(
          externalCompileCommands[0].command.includes(
            `${flagName}${sourcePath}=`
          ),
          `external NitroModules target is missing ${flagName} for ${sourcePath}`
        );
      }
    }
    const externalArchive = readFileSync(
      path.join(externalBuildRoot, 'libNitroModules.a')
    );
    for (const privatePath of [
      consumerRoot,
      gradleHome,
      androidHome,
      externalPackageRoot,
    ]) {
      assert.equal(
        externalArchive.includes(Buffer.from(privatePath)),
        false,
        `external NitroModules archive contains ${privatePath}`
      );
    }

    const packageRoot = path.join(probeRoot, 'package native module');
    const packageAndroidRoot = path.join(packageRoot, 'android');
    const packageBuildRoot = path.join(packageRoot, 'native build');
    mkdirSync(packageAndroidRoot, { recursive: true });
    writeFileSync(path.join(packageRoot, 'viewer.cpp'), sourceBody);
    writeFileSync(path.join(packageRoot, 'pdfium.cpp'), sourceBody);
    writeFileSync(
      path.join(packageAndroidRoot, 'CMakeLists.txt'),
      `
cmake_minimum_required(VERSION 3.22.1)
project(nfv_package_native_probe LANGUAGES CXX)
set(PROJECT_ROOT_DIR "${packageAndroidRoot.replaceAll('\\', '/')}")
add_library(nitrofileviewer SHARED ../viewer.cpp)
add_library(nitrofileviewer_pdfium SHARED ../pdfium.cpp)
target_include_directories(nitrofileviewer PRIVATE
  "${gradleHome.replaceAll('\\', '/')}"
  "${androidHome.replaceAll('\\', '/')}")
target_include_directories(nitrofileviewer_pdfium PRIVATE
  "${gradleHome.replaceAll('\\', '/')}"
  "${androidHome.replaceAll('\\', '/')}")
set(NITRO_FILE_VIEWER_PACKAGE_NATIVE_TARGETS
  nitrofileviewer
  nitrofileviewer_pdfium)
include("${cmakePath}")
`
    );
    run(
      'cmake',
      [
        '-S',
        packageAndroidRoot,
        '-B',
        packageBuildRoot,
        '-DCMAKE_BUILD_TYPE=RelWithDebInfo',
        '-DCMAKE_EXPORT_COMPILE_COMMANDS=ON',
      ],
      { env: probeEnvironment }
    );
    const packageCompileCommands = JSON.parse(
      readFileSync(path.join(packageBuildRoot, 'compile_commands.json'), 'utf8')
    );
    assert.equal(packageCompileCommands.length, 2);
    for (const compileCommand of packageCompileCommands) {
      for (const sourcePath of [packageRoot, gradleHome, androidHome]) {
        for (const flagName of [
          '-ffile-prefix-map=',
          '-fmacro-prefix-map=',
          '-fdebug-prefix-map=',
        ]) {
          assert.ok(
            compileCommand.command.includes(`${flagName}${sourcePath}=`),
            `package ${path.basename(compileCommand.file)} is missing ${flagName} for ${sourcePath}`
          );
        }
      }
    }
  } finally {
    rmSync(probeRoot, { recursive: true, force: true });
  }
});
