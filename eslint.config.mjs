import { fixupConfigRules } from '@eslint/compat';
import { FlatCompat } from '@eslint/eslintrc';
import js from '@eslint/js';
import prettier from 'eslint-plugin-prettier';
import reactPerf from 'eslint-plugin-react-perf';
import { defineConfig } from 'eslint/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const compat = new FlatCompat({
  baseDirectory: __dirname,
  recommendedConfig: js.configs.recommended,
  allConfig: js.configs.all,
});

export default defineConfig([
  {
    extends: fixupConfigRules(compat.extends('@react-native', 'prettier')),
    plugins: { prettier, 'react-perf': reactPerf },
    rules: {
      'no-empty': ['error', { allowEmptyCatch: false }],
      'react-hooks/exhaustive-deps': 'error',
      'react-hooks/rules-of-hooks': 'error',
      'react/jsx-no-bind': 'error',
      'react/jsx-no-constructed-context-values': 'error',
      'react/no-array-index-key': 'error',
      'react/no-object-type-as-default-prop': 'error',
      'react/no-unstable-nested-components': 'error',
      'react/react-in-jsx-scope': 'off',
      'react-native/no-color-literals': 'error',
      'react-native/no-inline-styles': 'error',
      'react-native/no-single-element-style-arrays': 'error',
      'react-native/no-unused-styles': 'error',
      'react-perf/jsx-no-jsx-as-prop': 'error',
      'react-perf/jsx-no-new-array-as-prop': 'error',
      'react-perf/jsx-no-new-function-as-prop': 'error',
      'react-perf/jsx-no-new-object-as-prop': 'error',
      'prettier/prettier': 'error',
    },
  },
  {
    ignores: [
      'node_modules/',
      '.engine/',
      '.artifacts/',
      'lib/',
      'nitrogen/',
      'android/build/',
      'example/android/build/',
      'example/android/app/build/',
      'example/ios/build/',
      'example/ios/Pods/',
    ],
  },
]);
