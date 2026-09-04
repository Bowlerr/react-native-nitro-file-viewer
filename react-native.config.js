'use strict';

// React Native's generated application CMake graph links every autolinked
// native target through a shared common_flags interface. Add the package's
// path-normalization helper to that graph without replacing the generated
// Nitro codegen CMakeLists.txt.
module.exports = {
  dependency: {
    platforms: {
      android: {
        cxxModuleCMakeListsPath:
          'cmake/nitro-file-viewer-path-normalization/CMakeLists.txt',
      },
      ios: {},
    },
  },
};
